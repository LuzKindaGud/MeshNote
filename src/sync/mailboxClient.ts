import type { SupabaseClient } from '@supabase/supabase-js';
import { decryptJson, encryptJson } from '../crypto/e2ee';
import {
  validateFolderWireRecord,
  validateNoteSnapshot,
  type MeshNoteDB,
} from '../db/database';
import type {
  FolderRecord,
  NoteRecord,
  NoteSnapshot,
  ProtocolLogEntry,
} from '../types/index';
import { mergeIncomingRecords } from './mergeEngine';
import type { FolderWireRecord } from './protocol';

export const MAX_MAILBOX_BATCH_BYTES = 200_000;
const MAX_MAILBOX_CIPHERTEXT_CHARS = 500_000;

const textEncoder = new TextEncoder();

export type SyncLogFn = (
  level: ProtocolLogEntry['level'],
  tag: string,
  message: string
) => void;

export interface MailboxSupabaseLike {
  rpc(
    fn: string,
    params?: Record<string, unknown>
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export interface MailboxPayload {
  type?: 'SYNC_PAYLOAD';
  deviceId: string;
  deviceName: string;
  folders: FolderWireRecord[];
  notes: NoteSnapshot[];
}

export interface MailboxClientDeps {
  supabase: SupabaseClient | MailboxSupabaseLike;
  db: MeshNoteDB;
  deviceId: string;
  deviceName: string;
  roomHash: string;
  authToken: string;
  aesKey: CryptoKey;
  log: SyncLogFn;
  isStale?: () => boolean;
}

interface MailboxRow {
  id: string;
  room_hash?: string;
  sender_id?: string;
  iv: string;
  ciphertext: string;
  created_at?: string;
}

interface PendingBatch {
  folders: FolderRecord[];
  notes: NoteRecord[];
}

export function toFolderWireRecord(folder: FolderRecord): FolderWireRecord {
  return {
    id: folder.id,
    name: folder.name,
    parentId: folder.parentId,
    updatedAt: folder.updatedAt,
    updatedBy: folder.updatedBy,
    deletedAt: folder.deletedAt,
  };
}

export function toNoteSnapshot(note: NoteRecord): NoteSnapshot {
  return {
    id: note.id,
    folderId: note.folderId,
    title: note.title,
    content: note.content,
    tags: [...note.tags],
    version: note.version,
    contentHash: note.contentHash,
    baseHash: note.baseHash,
    ancestorHashes: [...note.ancestorHashes],
    updatedAt: note.updatedAt,
    updatedBy: note.updatedBy,
    deletedAt: note.deletedAt,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateDecryptedPayload(value: unknown): MailboxPayload {
  if (!isPlainObject(value)) {
    throw new Error('Decrypted mailbox payload is not an object');
  }
  if (!Array.isArray(value.folders) || !Array.isArray(value.notes)) {
    throw new Error('Decrypted mailbox payload is missing folders or notes');
  }
  const folders = value.folders.map((folder) =>
    validateFolderWireRecord(folder, ' in decrypted mailbox payload')
  );
  const notes = value.notes.map((note) =>
    validateNoteSnapshot(note, ' in decrypted mailbox payload')
  );
  const deviceName =
    typeof value.deviceName === 'string' && value.deviceName.trim().length > 0
      ? value.deviceName
      : 'Thiết bị từ xa';
  const deviceId = typeof value.deviceId === 'string' ? value.deviceId : '';

  return {
    type: 'SYNC_PAYLOAD',
    deviceId,
    deviceName,
    folders,
    notes,
  };
}

/**
 * E2EE async mailbox client backed by Supabase `sync_mailbox`.
 * Encrypts delta updates locally before insert and only deletes rows after
 * successful decryption and causal 3-way merge.
 */
export class MailboxClient {
  private readonly supabase: SupabaseClient | MailboxSupabaseLike;
  private readonly db: MeshNoteDB;
  private readonly deviceId: string;
  private readonly deviceName: string;
  private readonly roomHash: string;
  private readonly authToken: string;
  private readonly aesKey: CryptoKey;
  private readonly log: SyncLogFn;
  private readonly isStale: () => boolean;

  private pushLock: Promise<unknown> = Promise.resolve();
  private pullLock: Promise<unknown> = Promise.resolve();

  constructor(deps: MailboxClientDeps) {
    this.supabase = deps.supabase;
    this.db = deps.db;
    this.deviceId = deps.deviceId;
    this.deviceName = deps.deviceName;
    this.roomHash = deps.roomHash;
    this.authToken = deps.authToken;
    this.aesKey = deps.aesKey;
    this.log = deps.log;
    this.isStale = deps.isStale ?? (() => false);
  }

  private buildPayload(
    folders: FolderRecord[],
    notes: NoteRecord[]
  ): MailboxPayload {
    return {
      type: 'SYNC_PAYLOAD',
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      folders: folders.map(toFolderWireRecord),
      notes: notes.map(toNoteSnapshot),
    };
  }

  private measurePayloadBytes(
    folders: FolderRecord[],
    notes: NoteRecord[]
  ): number {
    const payload = this.buildPayload(folders, notes);
    return textEncoder.encode(JSON.stringify(payload)).length;
  }

  private partitionIntoBatches(
    folders: FolderRecord[],
    notes: NoteRecord[]
  ): PendingBatch[] {
    const batches: PendingBatch[] = [];
    let currentFolders: FolderRecord[] = [];
    let currentNotes: NoteRecord[] = [];
    const baseBytes = this.measurePayloadBytes([], []);
    let estimatedBytes = baseBytes;

    const flushCurrent = () => {
      if (currentFolders.length > 0 || currentNotes.length > 0) {
        batches.push({
          folders: [...currentFolders],
          notes: [...currentNotes],
        });
        currentFolders.length = 0;
        currentNotes.length = 0;
        estimatedBytes = baseBytes;
      }
    };

    const appendItem = <T>(
      item: T,
      wireItem: unknown,
      target: T[],
      tryMeasure: () => number
    ) => {
      const itemBytes = textEncoder.encode(JSON.stringify(wireItem)).length + 1;
      const hasItems = currentFolders.length > 0 || currentNotes.length > 0;
      if (hasItems && estimatedBytes + itemBytes > MAX_MAILBOX_BATCH_BYTES) {
        if (tryMeasure() > MAX_MAILBOX_BATCH_BYTES) {
          flushCurrent();
        }
      }
      target.push(item);
      estimatedBytes += itemBytes;
    };

    for (const folder of folders) {
      appendItem(folder, toFolderWireRecord(folder), currentFolders, () =>
        this.measurePayloadBytes([...currentFolders, folder], currentNotes)
      );
    }

    for (const note of notes) {
      appendItem(note, toNoteSnapshot(note), currentNotes, () =>
        this.measurePayloadBytes(currentFolders, [...currentNotes, note])
      );
    }

    flushCurrent();
    return batches;
  }

  /**
   * Pushes pending delta notes and folders encrypted with AES-GCM into `sync_mailbox`.
   */
  async pushPending(): Promise<{
    pushedNotes: number;
    pushedFolders: number;
    rowCount: number;
  }> {
    const run = this.pushLock.then(() => this.executePushPending());
    this.pushLock = run.catch(() => undefined);
    return run;
  }

  private async executePushPending(): Promise<{
    pushedNotes: number;
    pushedFolders: number;
    rowCount: number;
  }> {
    if (this.isStale()) {
      return { pushedNotes: 0, pushedFolders: 0, rowCount: 0 };
    }

    const [allFolders, allNotes] = await Promise.all([
      this.db.folders.where('syncStatus').equals('pending').toArray(),
      this.db.notes.where('syncStatus').equals('pending').toArray(),
    ]);

    if (this.isStale()) {
      return { pushedNotes: 0, pushedFolders: 0, rowCount: 0 };
    }

    const pendingFolders = allFolders.filter(
      (f) => f.updatedAt !== f.lastMailboxUpdatedAt
    );
    const pendingNotes = allNotes.filter(
      (n) => n.contentHash !== n.lastMailboxHash
    );

    if (pendingFolders.length === 0 && pendingNotes.length === 0) {
      return { pushedNotes: 0, pushedFolders: 0, rowCount: 0 };
    }

    const batches = this.partitionIntoBatches(pendingFolders, pendingNotes);
    let pushedNotes = 0;
    let pushedFolders = 0;
    let rowCount = 0;

    for (const batch of batches) {
      if (this.isStale()) {
        break;
      }

      const payload = this.buildPayload(batch.folders, batch.notes);
      const plaintextBytes = textEncoder.encode(JSON.stringify(payload)).length;
      if (plaintextBytes > MAX_MAILBOX_BATCH_BYTES) {
        this.log(
          'warn',
          'MAILBOX',
          `Bản ghi đơn lẻ lớn (${plaintextBytes} bytes > ${MAX_MAILBOX_BATCH_BYTES} bytes), kiểm tra giới hạn RLS.`
        );
      }

      const envelope = await encryptJson(this.aesKey, payload);
      if (envelope.ciphertext.length > MAX_MAILBOX_CIPHERTEXT_CHARS) {
        const errMsg = `Gói mã hóa (${envelope.ciphertext.length} ký tự) vượt quá giới hạn RLS ${MAX_MAILBOX_CIPHERTEXT_CHARS} ký tự.`;
        this.log('error', 'MAILBOX', errMsg);
        throw new Error(errMsg);
      }

      if (this.isStale()) {
        break;
      }

      const { error } = await this.supabase.rpc('mailbox_push', {
        p_room_hash: this.roomHash,
        p_auth_token: this.authToken,
        p_sender_id: this.deviceId,
        p_iv: envelope.iv,
        p_ciphertext: envelope.ciphertext,
      });

      if (error) {
        this.log(
          'error',
          'MAILBOX',
          `Không thể đẩy gói tin lên hộp thư E2EE: ${error.message}`
        );
        throw new Error(error.message);
      }

      if (this.isStale()) {
        return { pushedNotes, pushedFolders, rowCount };
      }

      await this.db.transaction(
        'rw',
        [this.db.folders, this.db.notes],
        async () => {
          if (this.isStale()) {
            return;
          }
          for (const folder of batch.folders) {
            const current = await this.db.folders.get(folder.id);
            if (current && current.updatedAt === folder.updatedAt) {
              await this.db.folders.update(folder.id, {
                lastMailboxUpdatedAt: folder.updatedAt,
              });
            }
          }
          for (const note of batch.notes) {
            const current = await this.db.notes.get(note.id);
            if (current && current.contentHash === note.contentHash) {
              await this.db.notes.update(note.id, {
                lastMailboxHash: note.contentHash,
              });
            }
          }
        }
      );

      pushedFolders += batch.folders.length;
      pushedNotes += batch.notes.length;
      rowCount += 1;
    }

    if (rowCount > 0) {
      this.log(
        'mailbox',
        'MAILBOX',
        `Đã đẩy ${pushedNotes} ghi chú, ${pushedFolders} thư mục vào hộp thư E2EE (${rowCount} gói).`
      );
    }

    return { pushedNotes, pushedFolders, rowCount };
  }

  /**
   * Pulls unread mailbox rows from peers, decrypts & merges them locally,
   * and deletes ONLY rows that decrypted and merged cleanly.
   */
  async pullAndDelete(): Promise<{
    processedRows: number;
    skippedCorruptRows: number;
    appliedNoteIds: string[];
    appliedFolderIds: string[];
    newConflictIds: string[];
  }> {
    const run = this.pullLock.then(() => this.executePullAndDelete());
    this.pullLock = run.catch(() => undefined);
    return run;
  }

  private async executePullAndDelete(): Promise<{
    processedRows: number;
    skippedCorruptRows: number;
    appliedNoteIds: string[];
    appliedFolderIds: string[];
    newConflictIds: string[];
  }> {
    if (this.isStale()) {
      return {
        processedRows: 0,
        skippedCorruptRows: 0,
        appliedNoteIds: [],
        appliedFolderIds: [],
        newConflictIds: [],
      };
    }

    const { data, error } = await this.supabase.rpc('mailbox_pull', {
      p_room_hash: this.roomHash,
      p_auth_token: this.authToken,
      p_receiver_id: this.deviceId,
    });

    if (error) {
      this.log(
        'error',
        'MAILBOX',
        `Lỗi truy vấn hộp thư E2EE: ${error.message}`
      );
      throw new Error(error.message);
    }

    if (this.isStale()) {
      return {
        processedRows: 0,
        skippedCorruptRows: 0,
        appliedNoteIds: [],
        appliedFolderIds: [],
        newConflictIds: [],
      };
    }

    const rows = Array.isArray(data) ? (data as MailboxRow[]) : [];
    if (rows.length === 0) {
      return {
        processedRows: 0,
        skippedCorruptRows: 0,
        appliedNoteIds: [],
        appliedFolderIds: [],
        newConflictIds: [],
      };
    }

    const processedRowIds: string[] = [];
    const appliedNoteSet = new Set<string>();
    const appliedFolderSet = new Set<string>();
    const newConflictSet = new Set<string>();
    let skippedCorruptRows = 0;

    const buildResult = () => ({
      processedRows: processedRowIds.length,
      skippedCorruptRows,
      appliedNoteIds: Array.from(appliedNoteSet),
      appliedFolderIds: Array.from(appliedFolderSet),
      newConflictIds: Array.from(newConflictSet),
    });

    for (const row of rows) {
      if (this.isStale()) {
        return buildResult();
      }
      if (
        !row ||
        typeof row.id !== 'string' ||
        typeof row.iv !== 'string' ||
        typeof row.ciphertext !== 'string'
      ) {
        skippedCorruptRows += 1;
        this.log(
          'warn',
          'MAILBOX',
          `Bỏ qua bản ghi hộp thư thiếu trường mã hóa (${String(row?.id)}).`
        );
        continue;
      }

      let payload: MailboxPayload;
      try {
        const raw = await decryptJson<unknown>(this.aesKey, {
          iv: row.iv,
          ciphertext: row.ciphertext,
        });
        payload = validateDecryptedPayload(raw);
      } catch (err) {
        skippedCorruptRows += 1;
        const msg = err instanceof Error ? err.message : 'Unknown error';
        this.log(
          'warn',
          'MAILBOX',
          `Bỏ qua bản ghi hộp thư ${row.id} không giải mã được (${msg}).`
        );
        continue;
      }

      if (this.isStale()) {
        return buildResult();
      }

      const mergeResult = await mergeIncomingRecords(this.db, {
        remoteDeviceName: payload.deviceName,
        folders: payload.folders,
        notes: payload.notes,
      });

      processedRowIds.push(row.id);
      for (const id of mergeResult.appliedNoteIds) {
        appliedNoteSet.add(id);
      }
      for (const id of mergeResult.appliedFolderIds) {
        appliedFolderSet.add(id);
      }
      for (const id of mergeResult.newConflictIds) {
        newConflictSet.add(id);
      }
    }

    if (this.isStale()) {
      return buildResult();
    }

    if (processedRowIds.length > 0) {
      const { error: deleteError } = await this.supabase.rpc(
        'mailbox_ack_delete',
        {
          p_room_hash: this.roomHash,
          p_auth_token: this.authToken,
          p_row_ids: processedRowIds,
        }
      );

      if (deleteError) {
        this.log(
          'error',
          'MAILBOX',
          `Không thể xóa ${processedRowIds.length} gói hộp thư đã xử lý: ${deleteError.message}`
        );
        throw new Error(deleteError.message);
      }

      this.log(
        'mailbox',
        'MAILBOX',
        `Đã kéo & giải mã ${processedRowIds.length} gói từ hộp thư E2EE (${appliedNoteSet.size} ghi chú cập nhật, ${newConflictSet.size} xung đột).`
      );
    }

    return buildResult();
  }
}
