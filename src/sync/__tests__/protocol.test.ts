import { describe, it, expect } from 'vitest';
import type { NoteRecord } from '../../types/index';
import {
  CHUNK_SIZE_BYTES,
  MessageReassembler,
  diffManifest,
  encodeMessageChunks,
  type NoteSummary,
  type SyncWireMessage,
} from '../protocol';

const textEncoder = new TextEncoder();

describe('wire protocol', () => {
  it('chunks_and_reassembles_large_vietnamese_utf8_payload_under_16kb', () => {
    const paragraph =
      '## Ghi chú Kiến trúc Hệ thống MeshNote 🔐🧠\n' +
      'Đồng bộ ngang hàng (P2P) qua WebRTC DataChannel kết hợp Hộp thư mã hóa đầu-cuối AES-GCM 256-bit ' +
      'giúp bảo vệ dữ liệu tiếng Việt có dấu đầy đủ: ă, â, đ, ê, ô, ơ, ư, ắ, ằ, ẳ, ẵ, ặ, ệ, ộ, ứ, ự 🚀🇻🇳.\n\n';
    const largeContent = paragraph.repeat(260);
    expect(textEncoder.encode(largeContent).length).toBeGreaterThan(45_000);

    const original: SyncWireMessage = {
      type: 'SYNC_PAYLOAD',
      deviceId: '11111111-1111-4111-8111-111111111111',
      deviceName: 'Laptop Văn Sáng',
      folders: [
        {
          id: 'folder-1',
          name: 'Đồ án Cơ sở 4 — Mạng & AI',
          parentId: null,
          updatedAt: 1700000001000,
          updatedBy: '11111111-1111-4111-8111-111111111111',
          deletedAt: null,
        },
      ],
      notes: [
        {
          id: 'note-vn-large',
          folderId: 'folder-1',
          title: 'Tổng hợp tài liệu đồng bộ P2P và Knowledge Graph',
          content: largeContent,
          tags: ['webrtc', 'tiếng-việt', 'e2ee'],
          version: 7,
          contentHash: 'a'.repeat(64),
          baseHash: 'b'.repeat(64),
          ancestorHashes: ['b'.repeat(64), 'c'.repeat(64)],
          updatedAt: 1700000002000,
          updatedBy: '11111111-1111-4111-8111-111111111111',
          deletedAt: null,
        },
      ],
    };

    const frames = encodeMessageChunks(original);
    expect(frames.length).toBeGreaterThanOrEqual(4);

    for (const frame of frames) {
      expect(frame.type).toBe('CHUNK');
      expect(frame.total).toBe(frames.length);
      const serializedBytes = textEncoder.encode(JSON.stringify(frame)).length;
      expect(serializedBytes).toBeLessThanOrEqual(CHUNK_SIZE_BYTES);
    }

    // Reassemble in deterministic out-of-order sequence: odd indices backwards, then even indices
    const reordered = [
      ...frames.filter((_, idx) => idx % 2 === 1).reverse(),
      ...frames.filter((_, idx) => idx % 2 === 0),
    ];

    const reassembler = new MessageReassembler();
    let reassembled: SyncWireMessage | null = null;

    for (let i = 0; i < reordered.length; i++) {
      const result = reassembler.push(reordered[i]);
      if (i < reordered.length - 1) {
        expect(result).toBeNull();
      } else {
        reassembled = result;
      }
    }

    expect(reassembled).toEqual(original);
  });

  it('diff_manifest_requests_missing_and_diverged_notes', () => {
    const localNotes: NoteRecord[] = [
      {
        id: 'note-same',
        folderId: null,
        title: 'Same',
        content: 'Same',
        tags: [],
        version: 1,
        contentHash: 'hash-same',
        baseHash: 'hash-same',
        ancestorHashes: [],
        lastMailboxHash: null,
        updatedAt: 1000,
        updatedBy: 'dev-a',
        deletedAt: null,
        syncStatus: 'synced',
      },
      {
        id: 'note-ahead',
        folderId: null,
        title: 'Ahead',
        content: 'Local newer',
        tags: [],
        version: 2,
        contentHash: 'hash-ahead-v2',
        baseHash: 'hash-ahead-v1',
        ancestorHashes: ['hash-ahead-v1'],
        lastMailboxHash: null,
        updatedAt: 2000,
        updatedBy: 'dev-a',
        deletedAt: null,
        syncStatus: 'pending',
      },
      {
        id: 'note-diverged',
        folderId: null,
        title: 'Diverged',
        content: 'Local edit',
        tags: [],
        version: 2,
        contentHash: 'hash-diverged-local',
        baseHash: 'hash-diverged-base',
        ancestorHashes: ['hash-diverged-base'],
        lastMailboxHash: null,
        updatedAt: 2000,
        updatedBy: 'dev-a',
        deletedAt: null,
        syncStatus: 'pending',
      },
      {
        id: 'note-local-only',
        folderId: null,
        title: 'Local only',
        content: 'Only here',
        tags: [],
        version: 1,
        contentHash: 'hash-local-only',
        baseHash: null,
        ancestorHashes: [],
        lastMailboxHash: null,
        updatedAt: 1500,
        updatedBy: 'dev-a',
        deletedAt: null,
        syncStatus: 'pending',
      },
    ];

    const remoteNotes: NoteSummary[] = [
      {
        id: 'note-same',
        updatedAt: 1000,
        contentHash: 'hash-same',
        baseHash: 'hash-same',
        ancestorHashes: [],
        deletedAt: null,
      },
      {
        id: 'note-ahead',
        updatedAt: 1000,
        contentHash: 'hash-ahead-v1',
        baseHash: null,
        ancestorHashes: [],
        deletedAt: null,
      },
      {
        id: 'note-diverged',
        updatedAt: 2500,
        contentHash: 'hash-diverged-remote',
        baseHash: 'hash-diverged-base',
        ancestorHashes: ['hash-diverged-base'],
        deletedAt: null,
      },
      {
        id: 'note-missing',
        updatedAt: 3000,
        contentHash: 'hash-missing-remote',
        baseHash: null,
        ancestorHashes: [],
        deletedAt: null,
      },
    ];

    expect(diffManifest(localNotes, remoteNotes)).toEqual([
      'note-diverged',
      'note-missing',
    ]);
  });

  it('reassembles_interleaved_messages_and_ignores_duplicate_frames', () => {
    const msg1: SyncWireMessage = {
      type: 'SYNC_MANIFEST',
      deviceId: 'dev-1',
      deviceName: 'Máy A',
      folders: [],
      notes: Array.from({ length: 12 }, (_, idx) => ({
        id: `note-${idx}`,
        updatedAt: 1000 + idx,
        contentHash: `${idx}`.repeat(64).slice(0, 64),
        baseHash: null,
        ancestorHashes: [],
        deletedAt: null,
      })),
    };
    const msg2: SyncWireMessage = {
      type: 'SYNC_ACK',
      syncedNoteHashes: {
        'note-1': '1'.repeat(64),
        'note-2': '2'.repeat(64),
      },
    };

    const frames1 = encodeMessageChunks(msg1, 256);
    const frames2 = encodeMessageChunks(msg2, 256);
    expect(frames1.length).toBeGreaterThan(2);
    for (const frame of [...frames1, ...frames2]) {
      expect(textEncoder.encode(JSON.stringify(frame)).length).toBeLessThanOrEqual(
        256
      );
    }

    const reassembler = new MessageReassembler();
    // Push first chunk of msg1, duplicate it, push msg2 completely, then rest of msg1
    expect(reassembler.push(frames1[0])).toBeNull();
    expect(reassembler.push(frames1[0])).toBeNull();

    let completedMsg2: SyncWireMessage | null = null;
    for (const frame of frames2) {
      const res = reassembler.push(frame);
      if (res) {
        completedMsg2 = res;
      }
    }
    expect(completedMsg2).toEqual(msg2);

    let completedMsg1: SyncWireMessage | null = null;
    for (let i = 1; i < frames1.length; i++) {
      const res = reassembler.push(frames1[i]);
      if (res) {
        completedMsg1 = res;
      }
    }
    expect(completedMsg1).toEqual(msg1);
  });

  it('rejects_invalid_chunk_size_and_malformed_frames', () => {
    const msg: SyncWireMessage = {
      type: 'SYNC_REQUEST',
      noteIds: ['note-1'],
    };

    expect(() => encodeMessageChunks(msg, 32)).toThrow();
    expect(() => encodeMessageChunks(msg, 0)).toThrow();

    const reassembler = new MessageReassembler();
    expect(() =>
      reassembler.push({
        type: 'CHUNK',
        msgId: 'bad',
        index: 1,
        total: 1,
        data: 'e30=',
      })
    ).toThrow();
  });
});
