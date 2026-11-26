import { describe, it, expect, afterEach } from 'vitest';
import {
  MeshNoteDB,
  getOrInitDeviceInfo,
  setDeviceName,
  getPairing,
  setPairing,
  getCustomGeminiKey,
  setCustomGeminiKey,
  createFolder,
  renameFolder,
  softDeleteFolder,
  createNote,
  updateNote,
  softDeleteNote,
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
    }
  });
});
