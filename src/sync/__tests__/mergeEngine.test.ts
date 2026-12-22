import { describe, it, expect, afterEach } from 'vitest';
import { computeNoteContentHash } from '../../crypto/e2ee';
import {
  MeshNoteDB,
  createNote,
  setPairing,
  updateNote,
} from '../../db/database';
import type {
  FolderRecord,
  NoteRecord,
  NoteSnapshot,
} from '../../types/index';
import type { FolderWireRecord } from '../protocol';
import { mergeIncomingRecords, resolveConflict } from '../mergeEngine';

const createdDbs: MeshNoteDB[] = [];

function createTestDb(): MeshNoteDB {
  const testDb = new MeshNoteDB(`test-merge-${crypto.randomUUID()}`);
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

async function makeSnapshot(
  overrides: Partial<NoteSnapshot> & { id: string }
): Promise<NoteSnapshot> {
  const folderId = overrides.folderId ?? null;
  const title = overrides.title ?? 'Tiêu đề mặc định';
  const content = overrides.content ?? 'Nội dung mặc định';
  const tags = overrides.tags ?? [];
  const deletedAt = overrides.deletedAt ?? null;
  const contentHash =
    overrides.contentHash ??
    (await computeNoteContentHash({
      folderId,
      title,
      content,
      tags,
      deletedAt,
    }));

  return {
    id: overrides.id,
    folderId,
    title,
    content,
    tags,
    version: overrides.version ?? 1,
    contentHash,
    baseHash: overrides.baseHash ?? null,
    ancestorHashes: overrides.ancestorHashes ?? [],
    updatedAt: overrides.updatedAt ?? 1700000000000,
    updatedBy: overrides.updatedBy ?? 'remote-device',
    deletedAt,
  };
}

describe('3-way causal merge engine', () => {
  it('inserts_new_remote_note_and_fast_forwards_unchanged_local', async () => {
    const db = createTestDb();

    // Branch 1: new remote note
    const remoteNew = await makeSnapshot({
      id: 'note-new',
      title: 'Ghi chú mới từ máy B',
      content: 'Nội dung đồng bộ P2P',
      tags: ['p2p'],
      ancestorHashes: ['prev-0'],
    });

    // Branch 2: identical contentHash & deletedAt, local was pending with different ancestor tail
    const sharedHash = await computeNoteContentHash({
      folderId: null,
      title: 'Ghi chú trùng nội dung',
      content: 'Giống nhau hoàn toàn',
      tags: ['sync'],
      deletedAt: null,
    });
    const localIdentical: NoteRecord = {
      id: 'note-identical',
      folderId: null,
      title: 'Ghi chú trùng nội dung',
      content: 'Giống nhau hoàn toàn',
      tags: ['sync'],
      version: 2,
      contentHash: sharedHash,
      baseHash: null,
      ancestorHashes: ['anc-a'],
      lastMailboxHash: sharedHash,
      updatedAt: 1000,
      updatedBy: 'local-device',
      deletedAt: null,
      syncStatus: 'pending',
    };
    await db.notes.put(localIdentical);

    const remoteIdentical = await makeSnapshot({
      id: 'note-identical',
      title: 'Ghi chú trùng nội dung',
      content: 'Giống nhau hoàn toàn',
      tags: ['sync'],
      version: 2,
      contentHash: sharedHash,
      baseHash: null,
      ancestorHashes: ['anc-a', 'anc-b'],
      updatedAt: 1200,
    });

    // Branch 3: unchanged local at H1, remote fast-forwards to H2 (baseHash = H1)
    const v1Hash = await computeNoteContentHash({
      folderId: null,
      title: 'Bản v1',
      content: 'Nội dung v1',
      tags: [],
      deletedAt: null,
    });
    const localUnchanged: NoteRecord = {
      id: 'note-ff',
      folderId: null,
      title: 'Bản v1',
      content: 'Nội dung v1',
      tags: [],
      version: 1,
      contentHash: v1Hash,
      baseHash: v1Hash,
      ancestorHashes: [],
      lastMailboxHash: null,
      updatedAt: 1000,
      updatedBy: 'local-device',
      deletedAt: null,
      syncStatus: 'synced',
    };
    await db.notes.put(localUnchanged);

    const remoteFf = await makeSnapshot({
      id: 'note-ff',
      title: 'Bản v2',
      content: 'Nội dung v2 từ máy kia',
      tags: ['updated'],
      version: 2,
      baseHash: v1Hash,
      ancestorHashes: [v1Hash],
      updatedAt: 2000,
    });

    const result = await mergeIncomingRecords(db, {
      remoteDeviceName: 'iPhone Safari',
      folders: [],
      notes: [remoteNew, remoteIdentical, remoteFf],
    });

    expect(result.newConflictIds).toEqual([]);
    expect(result.skippedStaleIds).toEqual([]);
    expect(result.appliedNoteIds).toEqual([
      'note-new',
      'note-identical',
      'note-ff',
    ]);
    expect(result.syncedHashes).toEqual({
      'note-new': remoteNew.contentHash,
      'note-identical': sharedHash,
      'note-ff': remoteFf.contentHash,
    });

    const storedNew = await db.notes.get('note-new');
    expect(storedNew).toMatchObject({
      title: 'Ghi chú mới từ máy B',
      baseHash: remoteNew.contentHash,
      ancestorHashes: ['prev-0'],
      syncStatus: 'synced',
    });

    const storedIdentical = await db.notes.get('note-identical');
    expect(storedIdentical).toMatchObject({
      baseHash: sharedHash,
      ancestorHashes: ['anc-a', 'anc-b'],
      syncStatus: 'synced',
    });

    const storedFf = await db.notes.get('note-ff');
    expect(storedFf).toMatchObject({
      title: 'Bản v2',
      content: 'Nội dung v2 từ máy kia',
      tags: ['updated'],
      version: 2,
      contentHash: remoteFf.contentHash,
      baseHash: remoteFf.contentHash,
      ancestorHashes: [v1Hash],
      syncStatus: 'synced',
    });
  });

  it('fast_forwards_multiple_offline_edits_and_async_ping_pong_without_false_conflict', async () => {
    // Part (a): Device A creates H1 (baseHash=null) -> edits offline to H2 (baseHash=null, ancestorHashes=[H1])
    // Device B receives H1 then H2 via mailbox -> ends at H2 with 0 conflicts
    const dbA = createTestDb();
    const dbB = createTestDb();

    await setPairing(
      {
        pairingCode: 'MESH-1234-5678',
        roomHash: 'r'.repeat(64),
        pairedAt: 1000,
        autoSync: true,
      },
      dbA
    );

    const a1 = await createNote(
      { title: 'Ping Pong', content: 'v1 trên máy A' },
      dbA
    );
    expect(a1.baseHash).toBeNull();

    const a2 = await updateNote(a1.id, { content: 'v2 trên máy A' }, dbA);
    expect(a2.baseHash).toBeNull();
    expect(a2.ancestorHashes).toEqual([a1.contentHash]);

    const resB1 = await mergeIncomingRecords(dbB, {
      remoteDeviceName: 'Device A',
      folders: [],
      notes: [a1],
    });
    expect(resB1.newConflictIds).toEqual([]);

    const resB2 = await mergeIncomingRecords(dbB, {
      remoteDeviceName: 'Device A',
      folders: [],
      notes: [a2],
    });
    expect(resB2.newConflictIds).toEqual([]);
    expect(resB2.appliedNoteIds).toEqual([a1.id]);

    const bAfterA2 = await dbB.notes.get(a1.id);
    expect(bAfterA2).toMatchObject({
      content: 'v2 trên máy A',
      contentHash: a2.contentHash,
      baseHash: a2.contentHash,
      ancestorHashes: [a1.contentHash],
      syncStatus: 'synced',
    });

    // Part (b): Async ping-pong: A creates H1 -> B pulls H1 -> A edits H2 (baseHash=null, ancestor=[H1]) -> B pulls H2 -> B edits H3 -> A pulls H3
    const dbA2 = createTestDb();
    const dbB2 = createTestDb();

    const p1 = await createNote(
      { title: 'Async', content: 'H1' },
      dbA2
    );
    await mergeIncomingRecords(dbB2, {
      remoteDeviceName: 'Device A',
      folders: [],
      notes: [p1],
    });

    // A edits offline before getting any mailbox ACK (baseHash remains null)
    const p2 = await updateNote(p1.id, { content: 'H2' }, dbA2);
    expect(p2.baseHash).toBeNull();
    expect(p2.ancestorHashes).toEqual([p1.contentHash]);

    const pullP2 = await mergeIncomingRecords(dbB2, {
      remoteDeviceName: 'Device A',
      folders: [],
      notes: [p2],
    });
    expect(pullP2.newConflictIds).toEqual([]);
    expect((await dbB2.notes.get(p1.id))?.contentHash).toBe(p2.contentHash);

    // Now B edits H2 -> H3 and sends back to A
    const p3 = await updateNote(p1.id, { content: 'H3 từ máy B' }, dbB2);
    const pullP3 = await mergeIncomingRecords(dbA2, {
      remoteDeviceName: 'Device B',
      folders: [],
      notes: [p3],
    });
    expect(pullP3.newConflictIds).toEqual([]);

    const aFinal = await dbA2.notes.get(p1.id);
    expect(aFinal).toMatchObject({
      content: 'H3 từ máy B',
      contentHash: p3.contentHash,
      baseHash: p3.contentHash,
      syncStatus: 'synced',
    });
  });

  it('ignores_older_stale_remote_version', async () => {
    const db = createTestDb();

    const h1 = await computeNoteContentHash({
      folderId: null,
      title: 'Note',
      content: 'v1',
      tags: [],
      deletedAt: null,
    });
    const h2 = await computeNoteContentHash({
      folderId: null,
      title: 'Note',
      content: 'v2',
      tags: [],
      deletedAt: null,
    });
    const h3 = await computeNoteContentHash({
      folderId: null,
      title: 'Note',
      content: 'v3',
      tags: [],
      deletedAt: null,
    });

    const localAhead: NoteRecord = {
      id: 'note-stale-ancestor',
      folderId: null,
      title: 'Note',
      content: 'v3',
      tags: [],
      version: 3,
      contentHash: h3,
      baseHash: h2,
      ancestorHashes: [h1, h2],
      lastMailboxHash: null,
      updatedAt: 3000,
      updatedBy: 'local-device',
      deletedAt: null,
      syncStatus: 'pending',
    };
    await db.notes.put(localAhead);

    const staleRemote = await makeSnapshot({
      id: 'note-stale-ancestor',
      title: 'Note',
      content: 'v1',
      version: 1,
      contentHash: h1,
      baseHash: null,
      ancestorHashes: [],
      updatedAt: 1000,
    });

    // Also test stale remote where R.contentHash === L.baseHash (even if ancestorHashes was empty)
    const localViaBase: NoteRecord = {
      id: 'note-stale-base',
      folderId: null,
      title: 'Note',
      content: 'v3',
      tags: [],
      version: 3,
      contentHash: h3,
      baseHash: h2,
      ancestorHashes: [],
      lastMailboxHash: null,
      updatedAt: 3000,
      updatedBy: 'local-device',
      deletedAt: null,
      syncStatus: 'pending',
    };
    await db.notes.put(localViaBase);

    const staleRemoteByBase = await makeSnapshot({
      id: 'note-stale-base',
      title: 'Note',
      content: 'v2',
      version: 2,
      contentHash: h2,
      baseHash: null,
      ancestorHashes: [],
      updatedAt: 2000,
    });

    const result = await mergeIncomingRecords(db, {
      remoteDeviceName: 'Old Device',
      folders: [],
      notes: [staleRemote, staleRemoteByBase],
    });

    expect(result.skippedStaleIds).toEqual([
      'note-stale-ancestor',
      'note-stale-base',
    ]);
    expect(result.appliedNoteIds).toEqual([]);
    expect(result.newConflictIds).toEqual([]);
    expect(result.syncedHashes).toEqual({});

    expect(await db.notes.get('note-stale-ancestor')).toEqual(localAhead);
    expect(await db.notes.get('note-stale-base')).toEqual(localViaBase);
    expect(await db.conflicts.count()).toBe(0);
  });

  it('detects_concurrent_edit_and_delete_vs_edit_conflicts', async () => {
    const db = createTestDb();

    const commonHash = await computeNoteContentHash({
      folderId: null,
      title: 'Chung',
      content: 'Bản gốc',
      tags: [],
      deletedAt: null,
    });

    // 1. Concurrent edits from common ancestor
    const localEditHash = await computeNoteContentHash({
      folderId: null,
      title: 'Chung',
      content: 'Sửa trên máy này',
      tags: [],
      deletedAt: null,
    });
    await db.notes.put({
      id: 'note-concurrent',
      folderId: null,
      title: 'Chung',
      content: 'Sửa trên máy này',
      tags: [],
      version: 2,
      contentHash: localEditHash,
      baseHash: commonHash,
      ancestorHashes: [commonHash],
      lastMailboxHash: null,
      updatedAt: 2000,
      updatedBy: 'local-device',
      deletedAt: null,
      syncStatus: 'pending',
    });

    const remoteEdit = await makeSnapshot({
      id: 'note-concurrent',
      title: 'Chung',
      content: 'Sửa trên máy kia',
      version: 2,
      baseHash: commonHash,
      ancestorHashes: [commonHash],
      updatedAt: 2100,
    });

    // 2. Delete vs Edit conflict (local soft-deleted, remote edited)
    const deletedAt = 2500;
    const localDeleteHash = await computeNoteContentHash({
      folderId: null,
      title: 'Xóa hay sửa',
      content: 'Bản gốc',
      tags: [],
      deletedAt,
    });
    await db.notes.put({
      id: 'note-delete-vs-edit',
      folderId: null,
      title: 'Xóa hay sửa',
      content: 'Bản gốc',
      tags: [],
      version: 2,
      contentHash: localDeleteHash,
      baseHash: commonHash,
      ancestorHashes: [commonHash],
      lastMailboxHash: null,
      updatedAt: 2500,
      updatedBy: 'local-device',
      deletedAt,
      syncStatus: 'pending',
    });

    const remoteEditOnDeleted = await makeSnapshot({
      id: 'note-delete-vs-edit',
      title: 'Xóa hay sửa',
      content: 'Máy kia vẫn sửa tiếp',
      version: 2,
      baseHash: commonHash,
      ancestorHashes: [commonHash],
      updatedAt: 2600,
      deletedAt: null,
    });

    const result = await mergeIncomingRecords(db, {
      remoteDeviceName: 'Pixel 8',
      folders: [],
      notes: [remoteEdit, remoteEditOnDeleted],
    });

    expect(result.appliedNoteIds).toEqual([]);
    expect(result.syncedHashes).toEqual({});
    expect(result.newConflictIds).toHaveLength(2);

    const conflicts = await db.conflicts.toArray();
    expect(conflicts).toHaveLength(2);

    const c1 = conflicts.find((c) => c.noteId === 'note-concurrent');
    expect(c1).toBeDefined();
    expect(c1?.remoteDeviceName).toBe('Pixel 8');
    expect(c1?.localSnapshot.content).toBe('Sửa trên máy này');
    expect(c1?.remoteSnapshot.content).toBe('Sửa trên máy kia');

    const c2 = conflicts.find((c) => c.noteId === 'note-delete-vs-edit');
    expect(c2).toBeDefined();
    expect(c2?.localSnapshot.deletedAt).toBe(deletedAt);
    expect(c2?.remoteSnapshot.deletedAt).toBeNull();

    expect((await db.notes.get('note-concurrent'))?.syncStatus).toBe(
      'conflict'
    );
    expect((await db.notes.get('note-delete-vs-edit'))?.syncStatus).toBe(
      'conflict'
    );

    // Sending another divergent update replaces/updates existing conflict rather than duplicating
    const remoteEdit2 = await makeSnapshot({
      id: 'note-concurrent',
      title: 'Chung',
      content: 'Sửa lần 2 trên máy kia',
      version: 3,
      baseHash: commonHash,
      ancestorHashes: [commonHash, remoteEdit.contentHash],
      updatedAt: 2900,
    });

    await mergeIncomingRecords(db, {
      remoteDeviceName: 'Pixel 8',
      folders: [],
      notes: [remoteEdit2],
    });

    const conflictsForConcurrent = await db.conflicts
      .where('noteId')
      .equals('note-concurrent')
      .toArray();
    expect(conflictsForConcurrent).toHaveLength(1);
    expect(conflictsForConcurrent[0].remoteSnapshot.content).toBe(
      'Sửa lần 2 trên máy kia'
    );

    // 3. Colliding note IDs created independently without common ancestor
    const localColliding = await makeSnapshot({
      id: 'note-colliding-id',
      title: 'Đụng độ ID',
      content: 'Tạo cục bộ không có tổ tiên chung',
      baseHash: null,
      ancestorHashes: [],
      updatedBy: 'local-device',
    });
    await db.notes.put({
      ...localColliding,
      lastMailboxHash: null,
      syncStatus: 'pending',
    });
    const remoteColliding = await makeSnapshot({
      id: 'note-colliding-id',
      title: 'Đụng độ ID',
      content: 'Tạo từ xa không có tổ tiên chung',
      baseHash: null,
      ancestorHashes: [],
      updatedBy: 'remote-device',
    });

    const collideRes = await mergeIncomingRecords(db, {
      remoteDeviceName: 'Pixel 8',
      folders: [],
      notes: [remoteColliding],
    });
    expect(collideRes.newConflictIds).toHaveLength(1);
    expect((await db.notes.get('note-colliding-id'))?.syncStatus).toBe(
      'conflict'
    );
  });

  it('resolves_conflict_with_keep_local_keep_remote_and_keep_both', async () => {
    const db = createTestDb();
    const baseHash = await computeNoteContentHash({
      folderId: null,
      title: 'Gốc',
      content: 'Gốc',
      tags: [],
      deletedAt: null,
    });

    const setupConflict = async (id: string, title: string) => {
      const localSnap = await makeSnapshot({
        id,
        title,
        content: `Nội dung cục bộ (${id})`,
        tags: ['local'],
        version: 2,
        baseHash,
        ancestorHashes: [baseHash],
        updatedBy: 'local-device',
      });
      await db.notes.put({
        ...localSnap,
        lastMailboxHash: localSnap.contentHash,
        syncStatus: 'conflict',
      });

      const remoteSnap = await makeSnapshot({
        id,
        title,
        content: `Nội dung từ xa (${id})`,
        tags: ['remote'],
        version: 2,
        baseHash,
        ancestorHashes: [baseHash],
        updatedBy: 'remote-device',
      });

      const res = await mergeIncomingRecords(db, {
        remoteDeviceName: 'MacBook Pro',
        folders: [],
        notes: [remoteSnap],
      });
      expect(res.newConflictIds).toHaveLength(1);
      return {
        conflictId: res.newConflictIds[0],
        localSnap,
        remoteSnap,
      };
    };

    // 1. keep-local
    const cLocal = await setupConflict('n-keep-local', 'Ghi chú giữ cục bộ');
    await resolveConflict(db, cLocal.conflictId, 'keep-local');

    expect(await db.conflicts.get(cLocal.conflictId)).toBeUndefined();
    const afterKeepLocal = await db.notes.get('n-keep-local');
    expect(afterKeepLocal).toBeDefined();
    expect(afterKeepLocal?.content).toBe('Nội dung cục bộ (n-keep-local)');
    expect(afterKeepLocal?.syncStatus).toBe('pending');
    expect(afterKeepLocal?.lastMailboxHash).toBeNull();
    expect(afterKeepLocal?.baseHash).toBe(cLocal.remoteSnap.contentHash);
    expect(afterKeepLocal?.version).toBeGreaterThan(cLocal.localSnap.version);
    expect(afterKeepLocal?.ancestorHashes).toContain(
      cLocal.remoteSnap.contentHash
    );
    expect(afterKeepLocal?.ancestorHashes).toContain(
      cLocal.localSnap.contentHash
    );

    // Peer holding remoteSnap should fast-forward cleanly to afterKeepLocal
    const peerDb = createTestDb();
    await peerDb.notes.put({
      ...cLocal.remoteSnap,
      baseHash: cLocal.remoteSnap.contentHash,
      lastMailboxHash: null,
      syncStatus: 'synced',
    });
    const peerMerge = await mergeIncomingRecords(peerDb, {
      remoteDeviceName: 'Local Device',
      folders: [],
      notes: [afterKeepLocal!],
    });
    expect(peerMerge.newConflictIds).toEqual([]);
    expect((await peerDb.notes.get('n-keep-local'))?.content).toBe(
      'Nội dung cục bộ (n-keep-local)'
    );

    // 2. keep-remote
    const cRemote = await setupConflict('n-keep-remote', 'Ghi chú lấy từ xa');
    await resolveConflict(db, cRemote.conflictId, 'keep-remote');

    expect(await db.conflicts.get(cRemote.conflictId)).toBeUndefined();
    const afterKeepRemote = await db.notes.get('n-keep-remote');
    expect(afterKeepRemote).toMatchObject({
      content: 'Nội dung từ xa (n-keep-remote)',
      tags: ['remote'],
      contentHash: cRemote.remoteSnap.contentHash,
      baseHash: cRemote.remoteSnap.contentHash,
      ancestorHashes: cRemote.remoteSnap.ancestorHashes,
      syncStatus: 'synced',
    });

    // 3. keep-both
    const cBoth = await setupConflict('n-keep-both', 'Ghi chú giữ hai bản');
    await resolveConflict(db, cBoth.conflictId, 'keep-both');

    expect(await db.conflicts.get(cBoth.conflictId)).toBeUndefined();
    const originalUpdated = await db.notes.get('n-keep-both');
    expect(originalUpdated).toMatchObject({
      title: 'Ghi chú giữ hai bản',
      content: 'Nội dung từ xa (n-keep-both)',
      tags: ['remote'],
      contentHash: cBoth.remoteSnap.contentHash,
      baseHash: cBoth.remoteSnap.contentHash,
      syncStatus: 'synced',
    });

    const allNotes = await db.notes.toArray();
    const localCopy = allNotes.find(
      (n) => n.title === 'Ghi chú giữ hai bản (Bản máy này)'
    );
    expect(localCopy).toBeDefined();
    expect(localCopy?.id).not.toBe('n-keep-both');
    expect(localCopy?.content).toBe('Nội dung cục bộ (n-keep-both)');
    expect(localCopy?.tags).toEqual(['local']);
    expect(localCopy?.baseHash).toBeNull();
    expect(localCopy?.ancestorHashes).toEqual([]);
    expect(localCopy?.syncStatus).toBe('pending');
    expect(localCopy?.contentHash).toBe(
      await computeNoteContentHash({
        folderId: localCopy!.folderId,
        title: localCopy!.title,
        content: localCopy!.content,
        tags: localCopy!.tags,
        deletedAt: localCopy!.deletedAt,
      })
    );
  });

  it('merges_folders_with_lww_and_updatedBy_tiebreaker', async () => {
    const db = createTestDb();

    const localFolders: FolderRecord[] = [
      {
        id: 'f-local-newer',
        name: 'Local Newer',
        parentId: null,
        updatedAt: 5000,
        updatedBy: 'dev-a',
        deletedAt: null,
        syncStatus: 'pending',
        lastMailboxUpdatedAt: null,
      },
      {
        id: 'f-remote-newer',
        name: 'Old Name',
        parentId: null,
        updatedAt: 1000,
        updatedBy: 'dev-z',
        deletedAt: null,
        syncStatus: 'pending',
        lastMailboxUpdatedAt: null,
      },
      {
        id: 'f-tie-remote-wins',
        name: 'Local Tie Loser',
        parentId: null,
        updatedAt: 3000,
        updatedBy: 'dev-a',
        deletedAt: null,
        syncStatus: 'pending',
        lastMailboxUpdatedAt: null,
      },
      {
        id: 'f-tie-local-wins',
        name: 'Local Tie Winner',
        parentId: null,
        updatedAt: 3000,
        updatedBy: 'dev-z',
        deletedAt: null,
        syncStatus: 'pending',
        lastMailboxUpdatedAt: null,
      },
    ];
    await db.folders.bulkPut(localFolders);

    const incomingFolders: FolderWireRecord[] = [
      {
        id: 'f-brand-new',
        name: 'New Folder',
        parentId: null,
        updatedAt: 2000,
        updatedBy: 'dev-b',
        deletedAt: null,
      },
      {
        id: 'f-local-newer',
        name: 'Remote Older',
        parentId: null,
        updatedAt: 4000,
        updatedBy: 'dev-z',
        deletedAt: null,
      },
      {
        id: 'f-remote-newer',
        name: 'Remote Deleted',
        parentId: null,
        updatedAt: 2000,
        updatedBy: 'dev-a',
        deletedAt: 2000,
      },
      {
        id: 'f-tie-remote-wins',
        name: 'Remote Tie Winner',
        parentId: null,
        updatedAt: 3000,
        updatedBy: 'dev-b',
        deletedAt: null,
      },
      {
        id: 'f-tie-local-wins',
        name: 'Remote Tie Loser',
        parentId: null,
        updatedAt: 3000,
        updatedBy: 'dev-a',
        deletedAt: null,
      },
    ];

    await mergeIncomingRecords(db, {
      remoteDeviceName: 'Peer',
      folders: incomingFolders,
      notes: [],
    });

    expect(await db.folders.get('f-brand-new')).toMatchObject({
      name: 'New Folder',
      syncStatus: 'synced',
    });
    expect(await db.folders.get('f-local-newer')).toMatchObject({
      name: 'Local Newer',
      syncStatus: 'pending',
    });
    expect(await db.folders.get('f-remote-newer')).toMatchObject({
      name: 'Remote Deleted',
      deletedAt: 2000,
      syncStatus: 'synced',
    });
    expect(await db.folders.get('f-tie-remote-wins')).toMatchObject({
      name: 'Remote Tie Winner',
      updatedBy: 'dev-b',
      syncStatus: 'synced',
    });
    expect(await db.folders.get('f-tie-local-wins')).toMatchObject({
      name: 'Local Tie Winner',
      updatedBy: 'dev-z',
      syncStatus: 'pending',
    });
  });

  it('caps_merged_ancestor_hashes_at_30', async () => {
    const db = createTestDb();
    const sharedHash = await computeNoteContentHash({
      folderId: null,
      title: 'Cap 30',
      content: 'Same',
      tags: [],
      deletedAt: null,
    });

    const localAncestors = Array.from({ length: 25 }, (_, i) => `local-${i}`);
    const remoteAncestors = Array.from(
      { length: 25 },
      (_, i) => `remote-${i}`
    );

    await db.notes.put({
      id: 'note-cap-30',
      folderId: null,
      title: 'Cap 30',
      content: 'Same',
      tags: [],
      version: 26,
      contentHash: sharedHash,
      baseHash: null,
      ancestorHashes: localAncestors,
      lastMailboxHash: null,
      updatedAt: 1000,
      updatedBy: 'local-dev',
      deletedAt: null,
      syncStatus: 'pending',
    });

    const remoteSnap = await makeSnapshot({
      id: 'note-cap-30',
      title: 'Cap 30',
      content: 'Same',
      version: 26,
      contentHash: sharedHash,
      baseHash: null,
      ancestorHashes: remoteAncestors,
      updatedAt: 1000,
    });

    await mergeIncomingRecords(db, {
      remoteDeviceName: 'Peer',
      folders: [],
      notes: [remoteSnap],
    });

    const updated = await db.notes.get('note-cap-30');
    expect(updated?.ancestorHashes).toHaveLength(30);
    expect(new Set(updated?.ancestorHashes).size).toBe(30);

    await expect(
      resolveConflict(db, 'non-existent-conflict', 'keep-local')
    ).rejects.toThrow('Conflict not found');
  });

  it('handles_purgedLocally_across_branch1_branch3_tombstone_restore_and_branch5_conflict', async () => {
    const db = createTestDb();

    // 1. Branch 1 (new remote note) sets purgedLocally: false
    const newRemote = await makeSnapshot({
      id: 'note-purged-b1',
      title: 'Ghi chú mới',
      content: 'Nội dung từ máy B',
      deletedAt: null,
    });
    await mergeIncomingRecords(db, {
      remoteDeviceName: 'Phone',
      folders: [],
      notes: [newRemote],
    });
    expect((await db.notes.get('note-purged-b1'))?.purgedLocally).toBe(false);

    // 2. Branch 3 (fast-forward with newer tombstone) preserves purgedLocally: true
    const v1DeletedHash = await computeNoteContentHash({
      folderId: null,
      title: 'Đã xóa hẳn',
      content: 'Nội dung cũ',
      tags: [],
      deletedAt: 1000,
    });
    await db.notes.put({
      id: 'note-purged-tombstone',
      folderId: null,
      title: 'Đã xóa hẳn',
      content: 'Nội dung cũ',
      tags: [],
      version: 2,
      contentHash: v1DeletedHash,
      baseHash: v1DeletedHash,
      ancestorHashes: [],
      lastMailboxHash: null,
      updatedAt: 1000,
      updatedBy: 'local-device',
      deletedAt: 1000,
      syncStatus: 'synced',
      purgedLocally: true,
    });

    const remoteNewerTombstone = await makeSnapshot({
      id: 'note-purged-tombstone',
      title: 'Đã xóa hẳn',
      content: 'Nội dung cũ',
      version: 3,
      baseHash: v1DeletedHash,
      ancestorHashes: [v1DeletedHash],
      updatedAt: 2000,
      deletedAt: 2000,
    });
    const ffTombstoneRes = await mergeIncomingRecords(db, {
      remoteDeviceName: 'Phone',
      folders: [],
      notes: [remoteNewerTombstone],
    });
    expect(ffTombstoneRes.newConflictIds).toEqual([]);
    const storedTombstone = await db.notes.get('note-purged-tombstone');
    expect(storedTombstone?.deletedAt).toBe(2000);
    expect(storedTombstone?.purgedLocally).toBe(true);

    // 3. Branch 3 (fast-forward where remote restores note with deletedAt === null) clears purgedLocally to false
    const remoteRestored = await makeSnapshot({
      id: 'note-purged-tombstone',
      title: 'Đã khôi phục từ máy kia',
      content: 'Nội dung cũ',
      version: 4,
      baseHash: remoteNewerTombstone.contentHash,
      ancestorHashes: [v1DeletedHash, remoteNewerTombstone.contentHash],
      updatedAt: 3000,
      deletedAt: null,
    });
    const ffRestoreRes = await mergeIncomingRecords(db, {
      remoteDeviceName: 'Phone',
      folders: [],
      notes: [remoteRestored],
    });
    expect(ffRestoreRes.newConflictIds).toEqual([]);
    const storedRestored = await db.notes.get('note-purged-tombstone');
    expect(storedRestored?.deletedAt).toBeNull();
    expect(storedRestored?.purgedLocally).toBe(false);

    // 4. Branch 5 (local purged tombstone vs concurrent remote edit) creates ConflictRecord and keep-remote clears purgedLocally
    const baseCommonHash = await computeNoteContentHash({
      folderId: null,
      title: 'Bản gốc',
      content: 'Trước khi offline',
      tags: [],
      deletedAt: null,
    });
    const localPurgedHash = await computeNoteContentHash({
      folderId: null,
      title: 'Bản gốc',
      content: 'Trước khi offline',
      tags: [],
      deletedAt: 4000,
    });
    await db.notes.put({
      id: 'note-purged-conflict',
      folderId: null,
      title: 'Bản gốc',
      content: 'Trước khi offline',
      tags: [],
      version: 2,
      contentHash: localPurgedHash,
      baseHash: baseCommonHash,
      ancestorHashes: [baseCommonHash],
      lastMailboxHash: null,
      updatedAt: 4000,
      updatedBy: 'local-device',
      deletedAt: 4000,
      syncStatus: 'pending',
      purgedLocally: true,
    });

    const remoteOfflineEdit = await makeSnapshot({
      id: 'note-purged-conflict',
      title: 'Bản gốc',
      content: 'Máy kia sửa khi offline',
      version: 2,
      baseHash: baseCommonHash,
      ancestorHashes: [baseCommonHash],
      updatedAt: 4100,
      deletedAt: null,
    });

    const conflictRes = await mergeIncomingRecords(db, {
      remoteDeviceName: 'iPad',
      folders: [],
      notes: [remoteOfflineEdit],
    });
    expect(conflictRes.newConflictIds).toHaveLength(1);
    expect((await db.notes.get('note-purged-conflict'))?.syncStatus).toBe(
      'conflict'
    );

    await resolveConflict(db, conflictRes.newConflictIds[0], 'keep-remote');
    const resolvedRemote = await db.notes.get('note-purged-conflict');
    expect(resolvedRemote?.content).toBe('Máy kia sửa khi offline');
    expect(resolvedRemote?.deletedAt).toBeNull();
    expect(resolvedRemote?.purgedLocally).toBe(false);
    expect(resolvedRemote?.syncStatus).toBe('synced');
  });
});
