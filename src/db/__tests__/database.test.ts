import { describe, it, expect, afterEach } from 'vitest';
import {
  MeshNoteDB,
  getOrInitDeviceInfo,
  setDeviceName,
  getPairing,
  setPairing,
  getCustomGeminiKey,
  setCustomGeminiKey,
  getTheme,
  setTheme,
  createFolder,
  renameFolder,
  softDeleteFolder,
  createNote,
  updateNote,
  softDeleteNote,
  restoreNote,
  purgeNoteLocally,
  exportWorkspaceJson,
  importWorkspaceJson,
} from '../database';
import { seedSampleNotes } from '../sampleNotes';

const createdDbs: MeshNoteDB[] = [];

function createTestDb(): MeshNoteDB {
  const testDb = new MeshNoteDB(`test-${crypto.randomUUID()}`);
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

describe('MeshNoteDB repository', () => {
  it('initializes_persistent_device_id_and_pairing_meta', async () => {
    const testDb = createTestDb();

    const first = await getOrInitDeviceInfo(testDb);
    expect(first.deviceId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    expect(first.deviceName.length).toBeGreaterThan(0);

    await setDeviceName('Laptop Văn Sáng', testDb);
    const second = await getOrInitDeviceInfo(testDb);
    expect(second.deviceId).toBe(first.deviceId);
    expect(second.deviceName).toBe('Laptop Văn Sáng');

    expect(await getPairing(testDb)).toBeNull();
    const pairing = {
      pairingCode: 'MESH-9X2K-7P4M',
      roomHash: 'a'.repeat(64),
      pairedAt: 1700000000000,
      autoSync: true,
    };
    await setPairing(pairing, testDb);
    expect(await getPairing(testDb)).toEqual(pairing);

    await setPairing(null, testDb);
    expect(await getPairing(testDb)).toBeNull();

    expect(await getCustomGeminiKey(testDb)).toBeNull();
    await setCustomGeminiKey('AIzaSyTestKey123', testDb);
    expect(await getCustomGeminiKey(testDb)).toBe('AIzaSyTestKey123');
    await setCustomGeminiKey(null, testDb);
    expect(await getCustomGeminiKey(testDb)).toBeNull();
  });

  it('creates_updates_and_tracks_ancestor_hashes_capped_at_30', async () => {
    const testDb = createTestDb();

    const created = await createNote(
      {
        title: 'Ghi chú ban đầu',
        content: 'Nội dung v1',
        tags: ['local', 'test'],
      },
      testDb
    );

    expect(created.version).toBe(1);
    expect(created.ancestorHashes).toEqual([]);
    expect(created.syncStatus).toBe('local');
    expect(created.deletedAt).toBeNull();

    let latest = created;
    const expectedPreviousHashes: string[] = [];

    for (let i = 2; i <= 36; i++) {
      expectedPreviousHashes.push(latest.contentHash);
      latest = await updateNote(
        created.id,
        { content: `Nội dung v${i}` },
        testDb
      );
    }

    expect(latest.version).toBe(36);
    expect(latest.ancestorHashes).toHaveLength(30);
    expect(latest.ancestorHashes).toEqual(expectedPreviousHashes.slice(-30));
    expect(latest.syncStatus).toBe('local');

    // When paired, updates and soft deletes should mark syncStatus as 'pending'
    await setPairing(
      {
        pairingCode: 'MESH-1111-2222',
        roomHash: 'b'.repeat(64),
        pairedAt: Date.now(),
        autoSync: true,
      },
      testDb
    );

    const hashBeforePairedUpdate = latest.contentHash;
    const pairedUpdate = await updateNote(
      created.id,
      { title: 'Tiêu đề đã ghép đôi' },
      testDb
    );
    expect(pairedUpdate.syncStatus).toBe('pending');
    expect(pairedUpdate.version).toBe(37);
    expect(pairedUpdate.ancestorHashes).toHaveLength(30);
    expect(pairedUpdate.ancestorHashes[29]).toBe(hashBeforePairedUpdate);

    const deleted = await softDeleteNote(created.id, testDb);
    expect(deleted.deletedAt).not.toBeNull();
    expect(deleted.syncStatus).toBe('pending');
    expect(deleted.version).toBe(38);
    expect(deleted.ancestorHashes).toHaveLength(30);
    expect(deleted.ancestorHashes[29]).toBe(pairedUpdate.contentHash);
  });

  it('soft_deletes_folder_and_moves_notes_or_marks_tombstone', async () => {
    const testDb = createTestDb();

    const folder = await createFolder('Dự án MeshNote', testDb);
    const renamed = await renameFolder(folder.id, 'Dự án MeshNote v2', testDb);
    expect(renamed.name).toBe('Dự án MeshNote v2');

    const note = await createNote(
      {
        folderId: folder.id,
        title: 'Ghi chú trong thư mục',
        content: 'Nội dung',
      },
      testDb
    );

    await softDeleteFolder(folder.id, testDb);

    const storedFolder = await testDb.folders.get(folder.id);
    expect(storedFolder).toBeDefined();
    expect(storedFolder?.deletedAt).not.toBeNull();
    expect(storedFolder?.syncStatus).toBe('local');

    const storedNote = await testDb.notes.get(note.id);
    expect(storedNote).toBeDefined();
    expect(storedNote?.folderId).toBe(folder.id);
    expect(storedNote?.deletedAt).toBeNull();
  });

  it('exports_and_imports_workspace_and_rejects_malformed_json', async () => {
    const sourceDb = createTestDb();
    const folder = await createFolder('Thư mục Backup', sourceDb);
    const note = await createNote(
      {
        folderId: folder.id,
        title: 'Ghi chú Backup',
        content: 'Dữ liệu quan trọng',
        tags: ['backup'],
      },
      sourceDb
    );

    const exportedJson = await exportWorkspaceJson(sourceDb);

    const targetDb = createTestDb();
    const existingFolder = await createFolder('Dữ liệu hiện tại', targetDb);
    const existingNote = await createNote(
      {
        folderId: existingFolder.id,
        title: 'Không được mất',
        content: 'Giữ nguyên khi import lỗi',
      },
      targetDb
    );

    await expect(
      importWorkspaceJson('{ invalid json', targetDb)
    ).rejects.toThrow();
    await expect(
      importWorkspaceJson(
        JSON.stringify({ schema: 'wrong-schema', folders: [], notes: [] }),
        targetDb
      )
    ).rejects.toThrow();
    await expect(
      importWorkspaceJson(
        JSON.stringify({
          schema: 'meshnote-workspace-v1',
          exportedAt: Date.now(),
          folders: [{ id: 123 }],
          notes: [],
        }),
        targetDb
      )
    ).rejects.toThrow();

    // Existing data must remain intact after rejected imports
    expect(await targetDb.folders.get(existingFolder.id)).toBeDefined();
    expect(await targetDb.notes.get(existingNote.id)).toBeDefined();

    // Valid import restores folders and notes cleanly
    const result = await importWorkspaceJson(exportedJson, targetDb);
    expect(result).toEqual({ foldersImported: 1, notesImported: 1 });

    const restoredFolders = await targetDb.folders.toArray();
    const restoredNotes = await targetDb.notes.toArray();
    expect(restoredFolders).toHaveLength(1);
    expect(restoredFolders[0].id).toBe(folder.id);
    expect(restoredNotes).toHaveLength(1);
    expect(restoredNotes[0].id).toBe(note.id);
    expect(restoredNotes[0].title).toBe('Ghi chú Backup');
  });

  it('normalizes_conflict_and_mailbox_watermarks_on_importWorkspaceJson', async () => {
    const sourceDb = createTestDb();
    await setPairing(
      {
        pairingCode: '23456-789AB',
        roomHash: 'a'.repeat(64),
        pairedAt: 1000,
        autoSync: true,
      },
      sourceDb
    );
    const folder = await createFolder('Backup Folder', sourceDb);
    const note = await createNote(
      { folderId: folder.id, title: 'Conflict Backup', content: 'Body' },
      sourceDb
    );
    await sourceDb.folders.update(folder.id, {
      syncStatus: 'synced',
      lastMailboxUpdatedAt: folder.updatedAt,
    });
    await sourceDb.notes.update(note.id, {
      syncStatus: 'conflict',
      lastMailboxHash: note.contentHash,
    });
    const backupJson = await exportWorkspaceJson(sourceDb);

    // Case 1: Importing into a paired DB resets orphaned 'conflict' -> 'pending' and clears mailbox watermarks
    const pairedTargetDb = createTestDb();
    await setPairing(
      {
        pairingCode: '34567-89ABC',
        roomHash: 'b'.repeat(64),
        pairedAt: 2000,
        autoSync: true,
      },
      pairedTargetDb
    );
    await pairedTargetDb.conflicts.put({
      id: 'old-conflict',
      noteId: 'old-note',
      remoteDeviceName: 'Peer',
      detectedAt: 1000,
      localSnapshot: {
        id: 'old-note',
        folderId: null,
        title: 'Old',
        content: 'Old',
        tags: [],
        version: 1,
        contentHash: 'h1',
        baseHash: null,
        ancestorHashes: [],
        updatedAt: 1000,
        updatedBy: 'dev',
        deletedAt: null,
      },
      remoteSnapshot: {
        id: 'old-note',
        folderId: null,
        title: 'Old R',
        content: 'Old R',
        tags: [],
        version: 1,
        contentHash: 'h2',
        baseHash: null,
        ancestorHashes: [],
        updatedAt: 1000,
        updatedBy: 'dev2',
        deletedAt: null,
      },
    });

    await importWorkspaceJson(backupJson, pairedTargetDb);
    expect(await pairedTargetDb.conflicts.count()).toBe(0);
    expect(await pairedTargetDb.folders.get(folder.id)).toMatchObject({
      syncStatus: 'pending',
      lastMailboxUpdatedAt: null,
    });
    expect(await pairedTargetDb.notes.get(note.id)).toMatchObject({
      syncStatus: 'pending',
      lastMailboxHash: null,
    });

    // Case 2: Importing into an unpaired DB normalizes everything to 'local'
    const unpairedTargetDb = createTestDb();
    await importWorkspaceJson(backupJson, unpairedTargetDb);
    expect(await unpairedTargetDb.folders.get(folder.id)).toMatchObject({
      syncStatus: 'local',
      lastMailboxUpdatedAt: null,
    });
    expect(await unpairedTargetDb.notes.get(note.id)).toMatchObject({
      syncStatus: 'local',
      lastMailboxHash: null,
    });
  });

  it('seeds_5_sample_notes_with_wikilinks_and_tags', async () => {
    const testDb = createTestDb();

    const seededCount = await seedSampleNotes(testDb);
    expect(seededCount).toBe(5);

    const folders = await testDb.folders.filter((f) => f.deletedAt === null).toArray();
    const notes = await testDb.notes.filter((n) => n.deletedAt === null).toArray();

    expect(folders).toHaveLength(2);
    expect(notes).toHaveLength(5);

    for (const note of notes) {
      expect(note.content).toContain('[[');
      expect(note.content).toContain('#');
      expect(note.tags.length).toBeGreaterThan(0);
      expect(note.folderId).not.toBeNull();
      expect(note.content).not.toContain('MESH-XXXX-XXXX');
    }

    const e2eeNote = notes.find((n) => n.title.includes('E2EE'));
    expect(e2eeNote?.content).toContain('XXXXX-XXXXX');
  });

  it('persists_and_defaults_theme_to_light', async () => {
    const testDb = createTestDb();

    expect(await getTheme(testDb)).toBe('light');
    await setTheme('dark', testDb);
    expect(await getTheme(testDb)).toBe('dark');
    await setTheme('light', testDb);
    expect(await getTheme(testDb)).toBe('light');
  });

  it('restores_soft_deleted_note_and_clears_missing_or_deleted_folder', async () => {
    const testDb = createTestDb();
    const activeFolder = await createFolder('Active Folder', testDb);
    const doomedFolder = await createFolder('Doomed Folder', testDb);

    // 1. Restore note whose folder is still active (unpaired -> syncStatus 'local')
    const noteInActive = await createNote(
      {
        folderId: activeFolder.id,
        title: 'Active Folder Note',
        content: 'Body',
      },
      testDb
    );
    const deleted1 = await softDeleteNote(noteInActive.id, testDb);
    await testDb.notes.update(noteInActive.id, { purgedLocally: true });

    const restored1 = await restoreNote(noteInActive.id, testDb);
    expect(restored1.deletedAt).toBeNull();
    expect(restored1.purgedLocally).toBe(false);
    expect(restored1.folderId).toBe(activeFolder.id);
    expect(restored1.version).toBe(deleted1.version + 1);
    expect(restored1.contentHash).not.toBe(deleted1.contentHash);
    expect(restored1.ancestorHashes).toContain(deleted1.contentHash);
    expect(restored1.syncStatus).toBe('local');

    // 2. Restore note whose folder was soft-deleted while paired -> folderId becomes null & syncStatus 'pending'
    await setPairing(
      {
        pairingCode: '23456-789AB',
        roomHash: 'c'.repeat(64),
        pairedAt: Date.now(),
        autoSync: true,
      },
      testDb
    );

    const noteInDoomed = await createNote(
      {
        folderId: doomedFolder.id,
        title: 'Doomed Folder Note',
        content: 'Content',
      },
      testDb
    );
    await softDeleteFolder(doomedFolder.id, testDb);
    const deleted2 = await softDeleteNote(noteInDoomed.id, testDb);

    const restored2 = await restoreNote(noteInDoomed.id, testDb);
    expect(restored2.deletedAt).toBeNull();
    expect(restored2.purgedLocally).toBe(false);
    expect(restored2.folderId).toBeNull();
    expect(restored2.version).toBe(deleted2.version + 1);
    expect(restored2.ancestorHashes).toContain(deleted2.contentHash);
    expect(restored2.syncStatus).toBe('pending');

    // 3. Restore note whose folder is completely missing from DB -> folderId becomes null
    const noteWithMissingFolder = await createNote(
      {
        folderId: 'non-existent-folder-id',
        title: 'Orphan Note',
        content: 'Body',
      },
      testDb
    );
    await softDeleteNote(noteWithMissingFolder.id, testDb);
    const restored3 = await restoreNote(noteWithMissingFolder.id, testDb);
    expect(restored3.folderId).toBeNull();

    // 4. Throws when note does not exist
    await expect(restoreNote('missing-note-id', testDb)).rejects.toThrow();
  });

  it('purges_unpaired_or_never_synced_notes_and_keeps_tombstone_for_synced_notes', async () => {
    const testDb = createTestDb();

    const makeConflict = (noteId: string) => ({
      id: `conflict-${noteId}`,
      noteId,
      remoteDeviceName: 'Peer',
      detectedAt: Date.now(),
      localSnapshot: {
        id: noteId,
        folderId: null,
        title: 'Local',
        content: 'Local',
        tags: [],
        version: 1,
        contentHash: 'h-local',
        baseHash: null,
        ancestorHashes: [],
        updatedAt: Date.now(),
        updatedBy: 'dev-a',
        deletedAt: null,
      },
      remoteSnapshot: {
        id: noteId,
        folderId: null,
        title: 'Remote',
        content: 'Remote',
        tags: [],
        version: 1,
        contentHash: 'h-remote',
        baseHash: null,
        ancestorHashes: [],
        updatedAt: Date.now(),
        updatedBy: 'dev-b',
        deletedAt: null,
      },
    });

    // Case 1: Unpaired (even if baseHash is set) -> physically deletes note & conflicts
    const unpairedNote = await createNote({ title: 'Unpaired', content: 'A' }, testDb);
    await testDb.notes.update(unpairedNote.id, { baseHash: 'prev-hash' });
    await softDeleteNote(unpairedNote.id, testDb);
    await testDb.conflicts.put(makeConflict(unpairedNote.id));

    await purgeNoteLocally(unpairedNote.id, testDb);
    expect(await testDb.notes.get(unpairedNote.id)).toBeUndefined();
    expect(
      await testDb.conflicts.where('noteId').equals(unpairedNote.id).count()
    ).toBe(0);

    // Pair device for subsequent cases
    await setPairing(
      {
        pairingCode: '23456-789AB',
        roomHash: 'd'.repeat(64),
        pairedAt: Date.now(),
        autoSync: true,
      },
      testDb
    );

    // Case 2: Paired but never synced (baseHash === null && lastMailboxHash === null) -> physically deletes
    const neverSyncedNote = await createNote({ title: 'Never Synced', content: 'B' }, testDb);
    await softDeleteNote(neverSyncedNote.id, testDb);
    await testDb.conflicts.put(makeConflict(neverSyncedNote.id));

    await purgeNoteLocally(neverSyncedNote.id, testDb);
    expect(await testDb.notes.get(neverSyncedNote.id)).toBeUndefined();
    expect(
      await testDb.conflicts.where('noteId').equals(neverSyncedNote.id).count()
    ).toBe(0);

    // Case 3: Paired & previously synced via baseHash -> keeps tombstone & contentHash, sets purgedLocally=true, deletes conflicts
    const syncedNote = await createNote({ title: 'Synced', content: 'C' }, testDb);
    await testDb.notes.update(syncedNote.id, { baseHash: syncedNote.contentHash });
    const deletedSynced = await softDeleteNote(syncedNote.id, testDb);
    await testDb.conflicts.put(makeConflict(syncedNote.id));

    await purgeNoteLocally(syncedNote.id, testDb);
    const keptSynced = await testDb.notes.get(syncedNote.id);
    expect(keptSynced).toBeDefined();
    expect(keptSynced?.purgedLocally).toBe(true);
    expect(keptSynced?.deletedAt).toBe(deletedSynced.deletedAt);
    expect(keptSynced?.contentHash).toBe(deletedSynced.contentHash);
    expect(
      await testDb.conflicts.where('noteId').equals(syncedNote.id).count()
    ).toBe(0);

    // Case 4: Paired & previously pushed to mailbox (lastMailboxHash !== null) -> keeps tombstone with purgedLocally=true
    const mailboxNote = await createNote({ title: 'Mailbox', content: 'D' }, testDb);
    const deletedMailbox = await softDeleteNote(mailboxNote.id, testDb);
    await testDb.notes.update(mailboxNote.id, {
      lastMailboxHash: deletedMailbox.contentHash,
    });

    await purgeNoteLocally(mailboxNote.id, testDb);
    const keptMailbox = await testDb.notes.get(mailboxNote.id);
    expect(keptMailbox).toBeDefined();
    expect(keptMailbox?.purgedLocally).toBe(true);
    expect(keptMailbox?.deletedAt).toBe(deletedMailbox.deletedAt);
    expect(keptMailbox?.contentHash).toBe(deletedMailbox.contentHash);

    // Case 5: Missing note throws
    await expect(purgeNoteLocally('missing-id', testDb)).rejects.toThrow();
  });
});
