import type { NoteRecord, NoteSnapshot } from '../types/index';

export const CHUNK_SIZE_BYTES = 16384;

const BASE64_SLICE_BYTES = 8192;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export interface FolderWireRecord {
  id: string;
  name: string;
  parentId: string | null;
  updatedAt: number;
  updatedBy: string;
  deletedAt: number | null;
}

export interface NoteSummary {
  id: string;
  updatedAt: number;
  contentHash: string;
  baseHash: string | null;
  ancestorHashes: string[];
  deletedAt: number | null;
}

export type SyncWireMessage =
  | {
      type: 'PEER_HELLO';
      deviceId: string;
      deviceName: string;
    }
  | {
      type: 'PEER_APPROVED';
      deviceId: string;
    }
  | {
      type: 'PEER_REJECTED';
      deviceId: string;
    }
  | {
      type: 'SYNC_MANIFEST';
      deviceId: string;
      deviceName: string;
      folders: FolderWireRecord[];
      notes: NoteSummary[];
    }
  | {
      type: 'SYNC_REQUEST';
      noteIds: string[];
    }
  | {
      type: 'SYNC_PAYLOAD';
      deviceId: string;
      deviceName: string;
      folders: FolderWireRecord[];
      notes: NoteSnapshot[];
    }
  | {
      type: 'SYNC_ACK';
      syncedNoteHashes: Record<string, string>;
      syncedFolderVersions?: Record<string, number>;
    };

export interface WireChunkFrame {
  type: 'CHUNK';
  msgId: string;
  index: number;
  total: number;
  data: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_SLICE_BYTES) {
    const slice = bytes.subarray(i, i + BASE64_SLICE_BYTES);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Serializes a sync message as UTF-8 JSON, base64-encodes it to avoid splitting
 * multi-byte UTF-8 sequences, and slices it into WireChunkFrames each fitting
 * within `chunkSizeBytes` serialized bytes.
 */
export function encodeMessageChunks(
  msg: SyncWireMessage,
  chunkSizeBytes: number = CHUNK_SIZE_BYTES
): WireChunkFrame[] {
  if (!Number.isInteger(chunkSizeBytes) || chunkSizeBytes <= 0) {
    throw new Error(`Invalid chunkSizeBytes: ${chunkSizeBytes}`);
  }

  const utf8Bytes = textEncoder.encode(JSON.stringify(msg));
  const base64Payload = bytesToBase64(utf8Bytes);
  const msgId = crypto.randomUUID();

  if (base64Payload.length === 0) {
    const frame: WireChunkFrame = {
      type: 'CHUNK',
      msgId,
      index: 0,
      total: 1,
      data: '',
    };
    const byteLength = textEncoder.encode(JSON.stringify(frame)).length;
    if (byteLength > chunkSizeBytes) {
      throw new Error(
        `chunkSizeBytes (${chunkSizeBytes}) is smaller than frame overhead (${byteLength})`
      );
    }
    return [frame];
  }

  let estimatedTotal = 1;
  let maxDataBytes = 0;

  for (let attempt = 0; attempt < 16; attempt++) {
    const worstCaseOverhead = textEncoder.encode(
      JSON.stringify({
        type: 'CHUNK',
        msgId,
        index: Math.max(0, estimatedTotal - 1),
        total: estimatedTotal,
        data: '',
      } satisfies WireChunkFrame)
    ).length;

    maxDataBytes = chunkSizeBytes - worstCaseOverhead;
    if (maxDataBytes <= 0) {
      throw new Error(
        `chunkSizeBytes (${chunkSizeBytes}) is too small for frame overhead (${worstCaseOverhead})`
      );
    }

    const nextTotal = Math.ceil(base64Payload.length / maxDataBytes);
    if (nextTotal === estimatedTotal) {
      break;
    }
    estimatedTotal = nextTotal;
  }

  const total = Math.ceil(base64Payload.length / maxDataBytes);
  const frames: WireChunkFrame[] = [];

  for (let index = 0; index < total; index++) {
    const start = index * maxDataBytes;
    const frame: WireChunkFrame = {
      type: 'CHUNK',
      msgId,
      index,
      total,
      data: base64Payload.slice(start, start + maxDataBytes),
    };
    const byteLength = textEncoder.encode(JSON.stringify(frame)).length;
    if (byteLength > chunkSizeBytes) {
      throw new Error(
        `Encoded frame ${index} (${byteLength} bytes) exceeds chunkSizeBytes (${chunkSizeBytes})`
      );
    }
    frames.push(frame);
  }

  return frames;
}

interface PendingChunks {
  total: number;
  chunks: Map<number, string>;
}

/**
 * Buffers incoming WireChunkFrames per msgId (handling out-of-order and duplicate
 * delivery) and returns the decoded SyncWireMessage once all chunks arrive.
 */
export class MessageReassembler {
  private readonly pending = new Map<string, PendingChunks>();

  push(frame: WireChunkFrame): SyncWireMessage | null {
    if (
      frame.type !== 'CHUNK' ||
      typeof frame.msgId !== 'string' ||
      frame.msgId.length === 0 ||
      !Number.isInteger(frame.total) ||
      frame.total <= 0 ||
      !Number.isInteger(frame.index) ||
      frame.index < 0 ||
      frame.index >= frame.total ||
      typeof frame.data !== 'string'
    ) {
      throw new Error('Invalid WireChunkFrame');
    }

    let entry = this.pending.get(frame.msgId);
    if (!entry) {
      entry = { total: frame.total, chunks: new Map<number, string>() };
      this.pending.set(frame.msgId, entry);
    } else if (entry.total !== frame.total) {
      this.pending.delete(frame.msgId);
      throw new Error(`Mismatched total chunk count for msgId ${frame.msgId}`);
    }

    if (!entry.chunks.has(frame.index)) {
      entry.chunks.set(frame.index, frame.data);
    }

    if (entry.chunks.size < entry.total) {
      return null;
    }

    this.pending.delete(frame.msgId);

    const orderedData: string[] = [];
    for (let i = 0; i < entry.total; i++) {
      const part = entry.chunks.get(i);
      if (part === undefined) {
        throw new Error(`Missing chunk ${i} for msgId ${frame.msgId}`);
      }
      orderedData.push(part);
    }

    const utf8Bytes = base64ToBytes(orderedData.join(''));
    const json = textDecoder.decode(utf8Bytes);
    return JSON.parse(json) as SyncWireMessage;
  }
}

/**
 * Compares remote note summaries against local notes and returns the list of
 * note IDs that must be requested from the peer.
 */
export function diffManifest(
  localNotes: NoteRecord[],
  remoteNotes: NoteSummary[]
): string[] {
  const localById = new Map<string, NoteRecord>();
  for (const note of localNotes) {
    localById.set(note.id, note);
  }

  const neededIds: string[] = [];
  const requestedSet = new Set<string>();

  for (const remote of remoteNotes) {
    if (requestedSet.has(remote.id)) {
      continue;
    }

    const local = localById.get(remote.id);
    if (!local) {
      requestedSet.add(remote.id);
      neededIds.push(remote.id);
      continue;
    }

    const isIdentical =
      local.contentHash === remote.contentHash &&
      local.deletedAt === remote.deletedAt;
    const isStaleRemote =
      remote.contentHash === local.baseHash ||
      local.ancestorHashes.includes(remote.contentHash);

    if (!isIdentical && !isStaleRemote) {
      requestedSet.add(remote.id);
      neededIds.push(remote.id);
    }
  }

  return neededIds;
}
