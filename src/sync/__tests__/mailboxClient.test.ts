import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decryptJson,
  deriveAesKey,
  deriveRoomHash,
  encryptJson,
} from '../../crypto/e2ee';
import {
  MeshNoteDB,
  createFolder,
  createNote,
  setPairing,
  updateNote,
} from '../../db/database';
import type { NoteSnapshot } from '../../types/index';
import {
  MAX_MAILBOX_BATCH_BYTES,
  MailboxClient,
  type MailboxPayload,
  type MailboxSupabaseLike,
} from '../mailboxClient';
import type { ProtocolLogEntry } from '../../types/index';

interface StoredMailboxRow {
  id: string;
  room_hash: string;
  sender_id: string;
  iv: string;
  ciphertext: string;
  created_at: string;
}

function createMockMailboxSupabase(initialRows: StoredMailboxRow[] = []) {
  const rows: StoredMailboxRow[] = [...initialRows];
  const insertCalls: Array<Record<string, unknown>> = [];
  const deleteCalls: Array<{ column: string; values: string[] }> = [];
  const selectQueries: Array<{
    roomHash?: string;
    excludedSenderId?: string;
    orderColumn?: string;
    ascending?: boolean;
  }> = [];

  const supabase: MailboxSupabaseLike = {
    from(table: string) {
      expect(table).toBe('sync_mailbox');
      return {
        insert: vi.fn(async (payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
          const items = Array.isArray(payload) ? payload : [payload];
          for (const item of items) {
            insertCalls.push(item);
            rows.push({
              id: `row-${rows.length + 1}`,
              room_hash: String(item.room_hash),
              sender_id: String(item.sender_id),
              iv: String(item.iv),
              ciphertext: String(item.ciphertext),
              created_at: new Date(1700000000000 + rows.length * 1000).toISOString(),
            });
          }
          return { data: null, error: null };
        }),
        select: vi.fn((_columns?: string) => {
          const queryState: {
            roomHash?: string;
            excludedSenderId?: string;
            orderColumn?: string;
            ascending?: boolean;
          } = {};

          const builder = {
            eq(col: string, val: string) {
              if (col === 'room_hash') {
                queryState.roomHash = val;
              }
              return builder;
            },
            neq(col: string, val: string) {
              if (col === 'sender_id') {
                queryState.excludedSenderId = val;
              }
              return builder;
            },
            order(col: string, opts?: { ascending?: boolean }) {
              queryState.orderColumn = col;
              queryState.ascending = opts?.ascending ?? true;
              selectQueries.push(queryState);

              const matched = rows
                .filter(
                  (r) =>
                    r.room_hash === queryState.roomHash &&
                    r.sender_id !== queryState.excludedSenderId
                )
                .sort((a, b) =>
                  queryState.ascending
                    ? a.created_at.localeCompare(b.created_at)
                    : b.created_at.localeCompare(a.created_at)
                );

              return Promise.resolve({ data: matched, error: null });
            },
          };
          return builder;
        }),
        delete: vi.fn(() => {
          return {
            in: vi.fn(async (col: string, ids: string[]) => {
              deleteCalls.push({ column: col, values: [...ids] });
              if (col === 'id') {
                const idSet = new Set(ids);
                for (let i = rows.length - 1; i >= 0; i--) {
                  if (idSet.has(rows[i].id)) {
                    rows.splice(i, 1);
                  }
                }
              }
              return { data: null, error: null };
            }),
          };
        }),
      };
    },
  };

  return {
    supabase,
    rows,
    insertCalls,
    deleteCalls,
    selectQueries,
  };
}

const createdDbs: MeshNoteDB[] = [];

function createTestDb(): MeshNoteDB {
  const testDb = new MeshNoteDB(`test-mailbox-${crypto.randomUUID()}`);
  createdDbs.push(testDb);
  return testDb;
}

afterEach(async () => {
  while (createdDbs.length > 0) {
    const testDb = createdDbs.pop();
    if (testDb) {
      await testDb.delete();
    }
  }
});

describe('MailboxClient', () => {
  it('pushes_delta_once_and_updates_lastMailboxHash', async () => {
    const db = createTestDb();
    const pairingCode = '23456-789AB';
    const roomHash = await deriveRoomHash(pairingCode);
    const aesKey = await deriveAesKey(pairingCode);

    await setPairing(
      {
        pairingCode,
        roomHash,
        pairedAt: Date.now(),
        autoSync: true,
      },
      db
    );

    const folder = await createFolder('Mạng máy tính', db);
    const note = await createNote(
      {
        folderId: folder.id,
        title: 'WebRTC & Mailbox',
        content: 'Nội dung thử nghiệm E2EE Mailbox tiếng Việt',
        tags: ['e2ee', 'sync'],
      },
      db
    );

    const mock = createMockMailboxSupabase();
    const logs: Array<{
      level: ProtocolLogEntry['level'];
      tag: string;
      message: string;
    }> = [];

    const client = new MailboxClient({
      supabase: mock.supabase,
      db,
      deviceId: 'device-a',
      deviceName: 'Laptop A',
      roomHash,
      aesKey,
      log: (level, tag, message) => logs.push({ level, tag, message }),
    });

    // First push sends 1 encrypted row and stamps lastMailboxHash / lastMailboxUpdatedAt
    const firstPush = await client.pushPending();
    expect(firstPush).toEqual({
      pushedNotes: 1,
      pushedFolders: 1,
      rowCount: 1,
    });
    expect(mock.insertCalls).toHaveLength(1);
    expect(mock.rows).toHaveLength(1);
    expect(mock.rows[0].room_hash).toBe(roomHash);
    expect(mock.rows[0].sender_id).toBe('device-a');
    expect(mock.rows[0].ciphertext).not.toContain('Nội dung thử nghiệm');

    const storedNote = await db.notes.get(note.id);
    const storedFolder = await db.folders.get(folder.id);
    expect(storedNote?.lastMailboxHash).toBe(note.contentHash);
    expect(storedNote?.syncStatus).toBe('pending');
    expect(storedFolder?.lastMailboxUpdatedAt).toBe(folder.updatedAt);

    // Second push without edits must send 0 rows
    const secondPush = await client.pushPending();
    expect(secondPush).toEqual({
      pushedNotes: 0,
      pushedFolders: 0,
      rowCount: 0,
    });
    expect(mock.insertCalls).toHaveLength(1);

    // Subsequent edit changes contentHash, so third push sends only the note delta
    const updatedNote = await updateNote(
      note.id,
      { content: 'Nội dung đã chỉnh sửa lần 2' },
      db
    );
    const thirdPush = await client.pushPending();
    expect(thirdPush).toEqual({
      pushedNotes: 1,
      pushedFolders: 0,
      rowCount: 1,
    });
    expect(mock.insertCalls).toHaveLength(2);
    expect((await db.notes.get(note.id))?.lastMailboxHash).toBe(
      updatedNote.contentHash
    );
  });

  it('splits_large_batches_under_200kb_plaintext_limit', async () => {
    const db = createTestDb();
    const pairingCode = '23456-789AC';
    const roomHash = await deriveRoomHash(pairingCode);
    const aesKey = await deriveAesKey(pairingCode);

    await setPairing(
      {
        pairingCode,
        roomHash,
        pairedAt: Date.now(),
        autoSync: true,
      },
      db
    );

    // Create 3 notes ~90 KB each -> exceeds MAX_MAILBOX_BATCH_BYTES (200_000) combined
    const bigText = 'A'.repeat(90_000);
    await createNote({ title: 'Large 1', content: bigText }, db);
    await createNote({ title: 'Large 2', content: bigText }, db);
    await createNote({ title: 'Large 3', content: bigText }, db);

    const mock = createMockMailboxSupabase();
    const client = new MailboxClient({
      supabase: mock.supabase,
      db,
      deviceId: 'device-a',
      deviceName: 'Laptop A',
      roomHash,
      aesKey,
      log: () => {},
    });

    const result = await client.pushPending();
    expect(MAX_MAILBOX_BATCH_BYTES).toBe(200_000);
    expect(result.pushedNotes).toBe(3);
    expect(result.rowCount).toBe(2);
    expect(mock.insertCalls).toHaveLength(2);

    const encoder = new TextEncoder();
    for (const row of mock.rows) {
      const decrypted = await decryptJson<MailboxPayload>(aesKey, {
        iv: row.iv,
        ciphertext: row.ciphertext,
      });
      expect(encoder.encode(JSON.stringify(decrypted)).length).toBeLessThanOrEqual(
        MAX_MAILBOX_BATCH_BYTES
      );
    }
  });

  it('pulls_decrypts_merges_and_deletes_processed_rows', async () => {
    const db = createTestDb();
    const pairingCode = '34567-89ABC';
    const roomHash = await deriveRoomHash(pairingCode);
    const aesKey = await deriveAesKey(pairingCode);

    // Seed sender-side DB to generate realistic H1 -> H2 offline edits
    const senderDb = createTestDb();
    await setPairing(
      {
        pairingCode,
        roomHash,
        pairedAt: Date.now(),
        autoSync: true,
      },
      senderDb
    );
    const n1 = await createNote(
      { title: 'Ghi chú từ xa', content: 'Phiên bản H1', tags: ['p2p'] },
      senderDb
    );
    const n2 = await updateNote(n1.id, { content: 'Phiên bản H2' }, senderDb);

    const snap1: NoteSnapshot = {
      id: n1.id,
      folderId: n1.folderId,
      title: n1.title,
      content: n1.content,
      tags: n1.tags,
      version: n1.version,
      contentHash: n1.contentHash,
      baseHash: n1.baseHash,
      ancestorHashes: n1.ancestorHashes,
      updatedAt: n1.updatedAt,
      updatedBy: n1.updatedBy,
      deletedAt: n1.deletedAt,
    };
    const snap2: NoteSnapshot = {
      id: n2.id,
      folderId: n2.folderId,
      title: n2.title,
      content: n2.content,
      tags: n2.tags,
      version: n2.version,
      contentHash: n2.contentHash,
      baseHash: n2.baseHash,
      ancestorHashes: n2.ancestorHashes,
      updatedAt: n2.updatedAt,
      updatedBy: n2.updatedBy,
      deletedAt: n2.deletedAt,
    };

    const env1 = await encryptJson(aesKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-b',
      deviceName: 'iPhone Safari',
      folders: [
        {
          id: 'folder-remote',
          name: 'Từ iPhone',
          parentId: null,
          updatedAt: 1700000005000,
          updatedBy: 'device-b',
          deletedAt: null,
        },
      ],
      notes: [snap1],
    } satisfies MailboxPayload);

    const env2 = await encryptJson(aesKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-b',
      deviceName: 'iPhone Safari',
      folders: [],
      notes: [snap2],
    } satisfies MailboxPayload);

    // Also include a row from our own deviceId that must NOT be selected or deleted
    const selfEnv = await encryptJson(aesKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-a',
      deviceName: 'Laptop A',
      folders: [],
      notes: [],
    } satisfies MailboxPayload);

    const mock = createMockMailboxSupabase([
      {
        id: 'row-remote-1',
        room_hash: roomHash,
        sender_id: 'device-b',
        iv: env1.iv,
        ciphertext: env1.ciphertext,
        created_at: '2026-11-26T10:00:00.000Z',
      },
      {
        id: 'row-remote-2',
        room_hash: roomHash,
        sender_id: 'device-b',
        iv: env2.iv,
        ciphertext: env2.ciphertext,
        created_at: '2026-11-26T10:00:05.000Z',
      },
      {
        id: 'row-own-self',
        room_hash: roomHash,
        sender_id: 'device-a',
        iv: selfEnv.iv,
        ciphertext: selfEnv.ciphertext,
        created_at: '2026-11-26T10:00:10.000Z',
      },
    ]);

    const client = new MailboxClient({
      supabase: mock.supabase,
      db,
      deviceId: 'device-a',
      deviceName: 'Laptop A',
      roomHash,
      aesKey,
      log: () => {},
    });

    const pullRes = await client.pullAndDelete();
    expect(pullRes.processedRows).toBe(2);
    expect(pullRes.skippedCorruptRows).toBe(0);
    expect(pullRes.appliedNoteIds).toEqual([n1.id]);
    expect(pullRes.newConflictIds).toEqual([]);

    expect(mock.selectQueries[0]).toEqual({
      roomHash,
      excludedSenderId: 'device-a',
      orderColumn: 'created_at',
      ascending: true,
    });
    expect(mock.deleteCalls).toEqual([
      { column: 'id', values: ['row-remote-1', 'row-remote-2'] },
    ]);
    // Own row stays untouched
    expect(mock.rows.map((r) => r.id)).toEqual(['row-own-self']);

    const mergedFolder = await db.folders.get('folder-remote');
    expect(mergedFolder?.name).toBe('Từ iPhone');
    const mergedNote = await db.notes.get(n1.id);
    expect(mergedNote?.content).toBe('Phiên bản H2');
    expect(mergedNote?.syncStatus).toBe('synced');
    expect(await db.conflicts.count()).toBe(0);
  });

  it('skips_corrupted_ciphertext_without_crashing_or_deleting_bad_row', async () => {
    const db = createTestDb();
    const pairingCode = '45678-9ABCD';
    const wrongCode = 'ZZZZZ-ZZZZZ';
    const roomHash = await deriveRoomHash(pairingCode);
    const aesKey = await deriveAesKey(pairingCode);
    const wrongKey = await deriveAesKey(wrongCode);

    // Row 1: encrypted with wrong key / tampered base64
    const wrongKeyEnv = await encryptJson(wrongKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-b',
      deviceName: 'Rogue Peer',
      folders: [],
      notes: [],
    } satisfies MailboxPayload);

    // Row 2: valid encrypted note
    const senderDb = createTestDb();
    const validNote = await createNote(
      { title: 'Hợp lệ', content: 'Dữ liệu sạch' },
      senderDb
    );
    const validEnv = await encryptJson(aesKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-b',
      deviceName: 'Peer B',
      folders: [],
      notes: [
        {
          id: validNote.id,
          folderId: validNote.folderId,
          title: validNote.title,
          content: validNote.content,
          tags: validNote.tags,
          version: validNote.version,
          contentHash: validNote.contentHash,
          baseHash: validNote.baseHash,
          ancestorHashes: validNote.ancestorHashes,
          updatedAt: validNote.updatedAt,
          updatedBy: validNote.updatedBy,
          deletedAt: validNote.deletedAt,
        },
      ],
    } satisfies MailboxPayload);

    const mock = createMockMailboxSupabase([
      {
        id: 'row-corrupt-1',
        room_hash: roomHash,
        sender_id: 'device-b',
        iv: wrongKeyEnv.iv,
        ciphertext: wrongKeyEnv.ciphertext,
        created_at: '2026-11-26T10:00:00.000Z',
      },
      {
        id: 'row-corrupt-base64',
        room_hash: roomHash,
        sender_id: 'device-b',
        iv: '!!!not-base64!!!',
        ciphertext: 'corrupted@@@',
        created_at: '2026-11-26T10:00:01.000Z',
      },
      {
        id: 'row-valid-2',
        room_hash: roomHash,
        sender_id: 'device-b',
        iv: validEnv.iv,
        ciphertext: validEnv.ciphertext,
        created_at: '2026-11-26T10:00:02.000Z',
      },
    ]);

    const logs: Array<{
      level: ProtocolLogEntry['level'];
      tag: string;
      message: string;
    }> = [];
    const client = new MailboxClient({
      supabase: mock.supabase,
      db,
      deviceId: 'device-a',
      deviceName: 'Laptop A',
      roomHash,
      aesKey,
      log: (level, tag, message) => logs.push({ level, tag, message }),
    });

    const pullRes = await client.pullAndDelete();
    expect(pullRes.processedRows).toBe(1);
    expect(pullRes.skippedCorruptRows).toBe(2);
    expect(pullRes.appliedNoteIds).toEqual([validNote.id]);
    expect(mock.deleteCalls).toEqual([
      { column: 'id', values: ['row-valid-2'] },
    ]);
    // Both corrupt rows remain in sync_mailbox and are not deleted
    expect(mock.rows.map((r) => r.id)).toEqual([
      'row-corrupt-1',
      'row-corrupt-base64',
    ]);
    expect((await db.notes.get(validNote.id))?.content).toBe('Dữ liệu sạch');
    expect(logs.some((l) => l.level === 'warn')).toBe(true);
  });

  it('skips_malformed_decrypted_payloads_missing_tags_or_fields_while_merging_valid_rows', async () => {
    const db = createTestDb();
    const pairingCode = '56789-ABCDE';
    const roomHash = await deriveRoomHash(pairingCode);
    const aesKey = await deriveAesKey(pairingCode);

    const senderDb = createTestDb();
    const validNote = await createNote(
      { title: 'Valid Row', content: 'Clean content', tags: ['ok'] },
      senderDb
    );

    const badTagsEnv = await encryptJson(aesKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-b',
      deviceName: 'Peer B',
      folders: [],
      notes: [
        {
          id: 'bad-note-tags',
          folderId: null,
          title: 'Bad',
          content: 'Bad',
          tags: 'not-an-array',
          version: 1,
          contentHash: 'hash-bad',
          baseHash: null,
          ancestorHashes: [],
          updatedAt: 1000,
          updatedBy: 'device-b',
          deletedAt: null,
        },
      ],
    });

    const badFolderEnv = await encryptJson(aesKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-b',
      deviceName: 'Peer B',
      folders: [
        {
          id: 'bad-folder',
          name: 'Broken',
          parentId: null,
          updatedAt: 'not-a-number',
          updatedBy: 'device-b',
          deletedAt: null,
        },
      ],
      notes: [],
    });

    const badAncestorsEnv = await encryptJson(aesKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-b',
      deviceName: 'Peer B',
      folders: [],
      notes: [
        {
          id: 'bad-note-ancestors',
          folderId: null,
          title: 'Bad Anc',
          content: 'Bad',
          tags: [],
          version: 1,
          contentHash: 'hash-bad-2',
          baseHash: null,
          ancestorHashes: [123],
          updatedAt: 1000,
          updatedBy: 'device-b',
          deletedAt: null,
        },
      ],
    });

    const validEnv = await encryptJson(aesKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-b',
      deviceName: 'Peer B',
      folders: [],
      notes: [
        {
          id: validNote.id,
          folderId: validNote.folderId,
          title: validNote.title,
          content: validNote.content,
          tags: validNote.tags,
          version: validNote.version,
          contentHash: validNote.contentHash,
          baseHash: validNote.baseHash,
          ancestorHashes: validNote.ancestorHashes,
          updatedAt: validNote.updatedAt,
          updatedBy: validNote.updatedBy,
          deletedAt: validNote.deletedAt,
        },
      ],
    } satisfies MailboxPayload);

    const mock = createMockMailboxSupabase([
      {
        id: 'row-bad-tags',
        room_hash: roomHash,
        sender_id: 'device-b',
        iv: badTagsEnv.iv,
        ciphertext: badTagsEnv.ciphertext,
        created_at: '2026-11-26T10:00:00.000Z',
      },
      {
        id: 'row-bad-folder',
        room_hash: roomHash,
        sender_id: 'device-b',
        iv: badFolderEnv.iv,
        ciphertext: badFolderEnv.ciphertext,
        created_at: '2026-11-26T10:00:01.000Z',
      },
      {
        id: 'row-bad-ancestors',
        room_hash: roomHash,
        sender_id: 'device-b',
        iv: badAncestorsEnv.iv,
        ciphertext: badAncestorsEnv.ciphertext,
        created_at: '2026-11-26T10:00:02.000Z',
      },
      {
        id: 'row-valid',
        room_hash: roomHash,
        sender_id: 'device-b',
        iv: validEnv.iv,
        ciphertext: validEnv.ciphertext,
        created_at: '2026-11-26T10:00:03.000Z',
      },
    ]);

    const client = new MailboxClient({
      supabase: mock.supabase,
      db,
      deviceId: 'device-a',
      deviceName: 'Laptop A',
      roomHash,
      aesKey,
      log: () => {},
    });

    const pullRes = await client.pullAndDelete();
    expect(pullRes.processedRows).toBe(1);
    expect(pullRes.skippedCorruptRows).toBe(3);
    expect(pullRes.appliedNoteIds).toEqual([validNote.id]);
    expect(mock.deleteCalls).toEqual([{ column: 'id', values: ['row-valid'] }]);
    expect(mock.rows.map((r) => r.id)).toEqual([
      'row-bad-tags',
      'row-bad-folder',
      'row-bad-ancestors',
    ]);
    expect((await db.notes.get(validNote.id))?.title).toBe('Valid Row');
  });

  it('aborts_pullAndDelete_and_pushPending_cleanly_when_isStale_flips_mid_flight', async () => {
    const db = createTestDb();
    const pairingCode = '6789A-BCDEF';
    const roomHash = await deriveRoomHash(pairingCode);
    const aesKey = await deriveAesKey(pairingCode);

    const senderDb = createTestDb();
    const remoteNote = await createNote(
      { title: 'Remote Stale', content: 'Should not merge' },
      senderDb
    );
    const remoteEnv = await encryptJson(aesKey, {
      type: 'SYNC_PAYLOAD',
      deviceId: 'device-b',
      deviceName: 'Peer B',
      folders: [],
      notes: [
        {
          id: remoteNote.id,
          folderId: remoteNote.folderId,
          title: remoteNote.title,
          content: remoteNote.content,
          tags: remoteNote.tags,
          version: remoteNote.version,
          contentHash: remoteNote.contentHash,
          baseHash: remoteNote.baseHash,
          ancestorHashes: remoteNote.ancestorHashes,
          updatedAt: remoteNote.updatedAt,
          updatedBy: remoteNote.updatedBy,
          deletedAt: remoteNote.deletedAt,
        },
      ],
    } satisfies MailboxPayload);

    let stale = false;
    let deleteCalled = false;
    const mockSupabase: MailboxSupabaseLike = {
      from() {
        return {
          select: () => {
            const builder = {
              eq: () => builder,
              neq: () => builder,
              order: async () => {
                // Flip stale after select completes (before decrypt/merge)
                stale = true;
                return {
                  data: [
                    {
                      id: 'row-stale-1',
                      room_hash: roomHash,
                      sender_id: 'device-b',
                      iv: remoteEnv.iv,
                      ciphertext: remoteEnv.ciphertext,
                      created_at: '2026-11-26T10:00:00.000Z',
                    },
                  ],
                  error: null,
                };
              },
            };
            return builder;
          },
          delete: () => ({
            in: async () => {
              deleteCalled = true;
              return { data: null, error: null };
            },
          }),
          insert: async () => {
            // Flip stale during insert before stamping lastMailboxHash
            stale = true;
            return { data: null, error: null };
          },
        };
      },
    };

    const client = new MailboxClient({
      supabase: mockSupabase,
      db,
      deviceId: 'device-a',
      deviceName: 'Laptop A',
      roomHash,
      aesKey,
      log: () => {},
      isStale: () => stale,
    });

    const pullRes = await client.pullAndDelete();
    expect(pullRes.processedRows).toBe(0);
    expect(pullRes.appliedNoteIds).toEqual([]);
    expect(await db.notes.get(remoteNote.id)).toBeUndefined();
    expect(deleteCalled).toBe(false);

    // Also test pushPending flipping stale during insert -> must not stamp lastMailboxHash
    stale = false;
    await setPairing(
      { pairingCode, roomHash, pairedAt: 1000, autoSync: true },
      db
    );
    const localNote = await createNote(
      { title: 'Pending', content: 'Wait' },
      db
    );
    await client.pushPending();
    expect((await db.notes.get(localNote.id))?.lastMailboxHash).toBeNull();
  });
});
