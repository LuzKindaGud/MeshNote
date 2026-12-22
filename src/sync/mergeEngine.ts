import { computeNoteContentHash } from '../crypto/e2ee';
import { MeshNoteDB, getOrInitDeviceInfo } from '../db/database';
import type {
  ConflictRecord,
  ConflictResolution,
  FolderRecord,
  NoteRecord,
  NoteSnapshot,
} from '../types/index';
import type { FolderWireRecord } from './protocol';

const MAX_ANCESTOR_HASHES = 30;

export interface MergeResult {
  appliedNoteIds: string[];
  appliedFolderIds: string[];
  syncedHashes: Record<string, string>;
  syncedFolderVersions: Record<string, number>;
  newConflictIds: string[];
  skippedStaleIds: string[];
}

function dedupeAndCapAncestors(hashes: string[]): string[] {
  const seen = new Set<string>();
  const reversedUnique: string[] = [];
  for (let i = hashes.length - 1; i >= 0; i--) {
    const hash = hashes[i];
    if (hash && !seen.has(hash)) {
      seen.add(hash);
      reversedUnique.push(hash);
    }
  }
  reversedUnique.reverse();
  return reversedUnique.slice(-MAX_ANCESTOR_HASHES);
}

function mergeAncestorHashes(
  localAncestors: string[],
  remoteAncestors: string[]
): string[] {
  const cleanLocal = dedupeAndCapAncestors(localAncestors);
  const cleanRemote = dedupeAndCapAncestors(remoteAncestors);

  const localSet = new Set(cleanLocal);
  const remoteSet = new Set(cleanRemote);

  if (cleanRemote.every((hash) => localSet.has(hash))) {
    return cleanLocal;
  }
  if (cleanLocal.every((hash) => remoteSet.has(hash))) {
    return cleanRemote;
  }

  const combined = [...cleanLocal];
  for (const hash of cleanRemote) {
    if (!localSet.has(hash)) {
      localSet.add(hash);
      combined.push(hash);
    }
  }
  return combined.slice(-MAX_ANCESTOR_HASHES);
}

function toNoteSnapshot(note: NoteRecord | NoteSnapshot): NoteSnapshot {
  return {
    id: note.id,
    folderId: note.folderId,
    title: note.title,
    content: note.content,
    tags: [...note.tags],
    version: note.version,
    contentHash: note.contentHash,
    baseHash: note.baseHash,
    ancestorHashes: dedupeAndCapAncestors(note.ancestorHashes),
    updatedAt: note.updatedAt,
    updatedBy: note.updatedBy,
    deletedAt: note.deletedAt,
  };
}

function buildSyncedNoteFromSnapshot(
  remote: NoteSnapshot,
  purgedLocally = false
): NoteRecord {
  return {
    id: remote.id,
    folderId: remote.folderId,
    title: remote.title,
    content: remote.content,
    tags: [...remote.tags],
    version: remote.version,
    contentHash: remote.contentHash,
    baseHash: remote.contentHash,
    ancestorHashes: dedupeAndCapAncestors(remote.ancestorHashes),
    lastMailboxHash: null,
    updatedAt: remote.updatedAt,
    updatedBy: remote.updatedBy,
    deletedAt: remote.deletedAt,
    syncStatus: 'synced',
    purgedLocally,
  };
}

function shouldRemoteFolderWin(
  local: FolderRecord,
  remote: FolderWireRecord
): boolean {
  if (remote.updatedAt !== local.updatedAt) {
    return remote.updatedAt > local.updatedAt;
  }
  return remote.updatedBy > local.updatedBy;
}

async function mergeFolder(
  database: MeshNoteDB,
  remote: FolderWireRecord
): Promise<{ applied: boolean; syncedUpdatedAt: number | null }> {
  const local = await database.folders.get(remote.id);

  if (!local) {
    await database.folders.put({
      id: remote.id,
      name: remote.name,
      parentId: remote.parentId,
      updatedAt: remote.updatedAt,
      updatedBy: remote.updatedBy,
      deletedAt: remote.deletedAt,
      syncStatus: 'synced',
      lastMailboxUpdatedAt: null,
    });
    return { applied: true, syncedUpdatedAt: remote.updatedAt };
  }

  if (shouldRemoteFolderWin(local, remote)) {
    await database.folders.put({
      id: remote.id,
      name: remote.name,
      parentId: remote.parentId,
      updatedAt: remote.updatedAt,
      updatedBy: remote.updatedBy,
      deletedAt: remote.deletedAt,
      syncStatus: 'synced',
      lastMailboxUpdatedAt: local.lastMailboxUpdatedAt,
    });
    return { applied: true, syncedUpdatedAt: remote.updatedAt };
  }

  const isExactDuplicate =
    remote.updatedAt === local.updatedAt &&
    remote.updatedBy === local.updatedBy &&
    remote.name === local.name &&
    remote.parentId === local.parentId &&
    remote.deletedAt === local.deletedAt;

  if (isExactDuplicate) {
    if (local.syncStatus !== 'synced') {
      await database.folders.put({
        ...local,
        syncStatus: 'synced',
      });
      return { applied: true, syncedUpdatedAt: remote.updatedAt };
    }
    return { applied: false, syncedUpdatedAt: remote.updatedAt };
  }

  return { applied: false, syncedUpdatedAt: null };
}

/**
 * Merges incoming remote folders (LWW with updatedBy tie-breaker) and notes
 * (5-branch 3-way causal merge) atomically into IndexedDB.
 */
export async function mergeIncomingRecords(
  database: MeshNoteDB,
  payload: {
    remoteDeviceName: string;
    folders: FolderWireRecord[];
    notes: NoteSnapshot[];
  }
): Promise<MergeResult> {
  const appliedNoteIds = new Set<string>();
  const appliedFolderIds = new Set<string>();
  const skippedStaleIds = new Set<string>();
  const newConflictIds = new Set<string>();
  const syncedHashes: Record<string, string> = {};
  const syncedFolderVersions: Record<string, number> = {};

  await database.transaction(
    'rw',
    [database.folders, database.notes, database.conflicts],
    async () => {
      for (const remoteFolder of payload.folders) {
        const folderRes = await mergeFolder(database, remoteFolder);
        if (folderRes.applied) {
          appliedFolderIds.add(remoteFolder.id);
        }
        if (folderRes.syncedUpdatedAt !== null) {
          syncedFolderVersions[remoteFolder.id] = folderRes.syncedUpdatedAt;
        }
      }

      for (const remote of payload.notes) {
        const local = await database.notes.get(remote.id);

        // Branch 1: New remote note
        if (!local) {
          await database.notes.put(buildSyncedNoteFromSnapshot(remote, false));
          appliedNoteIds.add(remote.id);
          syncedHashes[remote.id] = remote.contentHash;
          continue;
        }

        // Branch 2: Identical contentHash and deletion state
        if (
          local.contentHash === remote.contentHash &&
          local.deletedAt === remote.deletedAt
        ) {
          const mergedAncestors = mergeAncestorHashes(
            local.ancestorHashes,
            remote.ancestorHashes
          );
          await database.notes.put({
            ...local,
            baseHash: local.contentHash,
            ancestorHashes: mergedAncestors,
            syncStatus: 'synced',
            purgedLocally:
              remote.deletedAt === null ? false : Boolean(local.purgedLocally),
          });
          await database.conflicts.where('noteId').equals(remote.id).delete();
          appliedNoteIds.add(remote.id);
          syncedHashes[remote.id] = local.contentHash;
          continue;
        }

        // Branch 3: Fast-forward when local has not conflicted and is an ancestor of remote
        if (
          local.syncStatus !== 'conflict' &&
          (local.contentHash === remote.baseHash ||
            remote.ancestorHashes.includes(local.contentHash))
        ) {
          const nextPurgedLocally =
            remote.deletedAt === null ? false : Boolean(local.purgedLocally);
          await database.notes.put(
            buildSyncedNoteFromSnapshot(remote, nextPurgedLocally)
          );
          appliedNoteIds.add(remote.id);
          syncedHashes[remote.id] = remote.contentHash;
          continue;
        }

        // Branch 4: Stale remote version that local already superseded
        if (
          remote.contentHash === local.baseHash ||
          local.ancestorHashes.includes(remote.contentHash)
        ) {
          skippedStaleIds.add(remote.id);
          continue;
        }

        // Branch 5: True conflict (concurrent edits, delete-vs-edit, or colliding IDs)
        const existingConflicts = await database.conflicts
          .where('noteId')
          .equals(remote.id)
          .toArray();
        const conflictId = existingConflicts[0]?.id ?? crypto.randomUUID();
        if (existingConflicts.length > 1) {
          await database.conflicts.bulkDelete(
            existingConflicts.slice(1).map((c) => c.id)
          );
        }

        const conflictRecord: ConflictRecord = {
          id: conflictId,
          noteId: remote.id,
          localSnapshot: toNoteSnapshot(local),
          remoteSnapshot: toNoteSnapshot(remote),
          remoteDeviceName: payload.remoteDeviceName,
          detectedAt: Date.now(),
        };
        await database.conflicts.put(conflictRecord);

        if (local.syncStatus !== 'conflict') {
          await database.notes.put({
            ...local,
            syncStatus: 'conflict',
          });
        }

        newConflictIds.add(conflictId);
      }
    }
  );

  return {
    appliedNoteIds: Array.from(appliedNoteIds),
    appliedFolderIds: Array.from(appliedFolderIds),
    syncedHashes,
    syncedFolderVersions,
    newConflictIds: Array.from(newConflictIds),
    skippedStaleIds: Array.from(skippedStaleIds),
  };
}

/**
 * Resolves a stored sync conflict using keep-local, keep-remote, or keep-both
 * and removes the ConflictRecord atomically.
 */
export async function resolveConflict(
  database: MeshNoteDB,
  conflictId: string,
  resolution: ConflictResolution
): Promise<void> {
  const initialConflict = await database.conflicts.get(conflictId);
  if (!initialConflict) {
    throw new Error(`Conflict not found: ${conflictId}`);
  }

  const currentLocal = await database.notes.get(initialConflict.noteId);
  const localSource: NoteRecord = currentLocal ?? {
    ...toNoteSnapshot(initialConflict.localSnapshot),
    lastMailboxHash: null,
    syncStatus: 'conflict',
  };
  const remote = initialConflict.remoteSnapshot;
  const { deviceId } = await getOrInitDeviceInfo(database);

  // Precompute SHA-256 hashes outside the Dexie rw transaction because
  // crypto.subtle awaits can auto-commit IndexedDB transactions in browsers.
  let recomputedLocalHash: string | null = null;
  let copyTitle = '';
  let copyContentHash = '';

  if (resolution === 'keep-local') {
    recomputedLocalHash = await computeNoteContentHash({
      folderId: localSource.folderId,
      title: localSource.title,
      content: localSource.content,
      tags: localSource.tags,
      deletedAt: localSource.deletedAt,
    });
  } else if (resolution === 'keep-both') {
    copyTitle = `${localSource.title} (Bản máy này)`;
    copyContentHash = await computeNoteContentHash({
      folderId: localSource.folderId,
      title: copyTitle,
      content: localSource.content,
      tags: localSource.tags,
      deletedAt: localSource.deletedAt,
    });
  }

  const now = Date.now();

  await database.transaction(
    'rw',
    [database.notes, database.conflicts],
    async () => {
      const conflict = await database.conflicts.get(conflictId);
      if (!conflict) {
        throw new Error(`Conflict not found: ${conflictId}`);
      }

      if (resolution === 'keep-local') {
        const ancestorHashes = dedupeAndCapAncestors([
          ...localSource.ancestorHashes,
          ...remote.ancestorHashes,
          localSource.contentHash,
          remote.contentHash,
        ]);

        await database.notes.put({
          ...localSource,
          version: Math.max(localSource.version, remote.version) + 1,
          contentHash: recomputedLocalHash ?? localSource.contentHash,
          baseHash: remote.contentHash,
          ancestorHashes,
          lastMailboxHash: null,
          updatedAt: now,
          updatedBy: deviceId,
          syncStatus: 'pending',
        });
      } else if (resolution === 'keep-remote') {
        await database.notes.put(
          buildSyncedNoteFromSnapshot(
            remote,
            remote.deletedAt === null
              ? false
              : Boolean(localSource.purgedLocally)
          )
        );
      } else {
        await database.notes.put({
          id: crypto.randomUUID(),
          folderId: localSource.folderId,
          title: copyTitle,
          content: localSource.content,
          tags: [...localSource.tags],
          version: 1,
          contentHash: copyContentHash,
          baseHash: null,
          ancestorHashes: [],
          lastMailboxHash: null,
          updatedAt: now,
          updatedBy: deviceId,
          deletedAt: localSource.deletedAt,
          syncStatus: 'pending',
          purgedLocally:
            localSource.deletedAt === null
              ? false
              : Boolean(localSource.purgedLocally),
        });

        await database.notes.put(
          buildSyncedNoteFromSnapshot(
            remote,
            remote.deletedAt === null
              ? false
              : Boolean(localSource.purgedLocally)
          )
        );
      }

      await database.conflicts.delete(conflictId);
    }
  );
}
