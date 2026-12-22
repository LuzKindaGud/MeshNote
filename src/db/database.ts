import Dexie, { type Table } from 'dexie';
import { computeNoteContentHash } from '../crypto/e2ee';
import type { FolderWireRecord } from '../sync/protocol';
import type {
  ConflictRecord,
  FolderRecord,
  GraphCacheRecord,
  MetaEntry,
  MetaKey,
  NoteRecord,
  NoteSnapshot,
  PairingMeta,
} from '../types/index';

const MAX_ANCESTOR_HASHES = 30;
const WORKSPACE_BACKUP_SCHEMA = 'meshnote-workspace-v1';

const VALID_FOLDER_SYNC_STATUSES = new Set(['local', 'synced', 'pending']);
const VALID_NOTE_SYNC_STATUSES = new Set([
  'local',
  'synced',
  'pending',
  'conflict',
]);

export interface WorkspaceBackup {
  schema: typeof WORKSPACE_BACKUP_SCHEMA;
  exportedAt: number;
  folders: FolderRecord[];
  notes: NoteRecord[];
}

export class MeshNoteDB extends Dexie {
  folders!: Table<FolderRecord, string>;
  notes!: Table<NoteRecord, string>;
  conflicts!: Table<ConflictRecord, string>;
  graphCache!: Table<GraphCacheRecord, string>;
  meta!: Table<MetaEntry, MetaKey>;

  constructor(name = 'meshnote-db') {
    super(name);
    this.version(1).stores({
      folders: 'id, parentId, updatedAt, deletedAt, syncStatus',
      notes: 'id, folderId, updatedAt, deletedAt, syncStatus, *tags',
      conflicts: 'id, noteId, detectedAt',
      graphCache: 'id, analyzedAt',
      meta: 'key',
    });
  }
}

export const db = new MeshNoteDB();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}

function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const cleaned = raw.trim().replace(/^#+/, '');
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function appendAncestorHash(
  existingAncestors: string[],
  previousHash: string,
  nextHash: string
): string[] {
  if (!previousHash || previousHash === nextHash) {
    return existingAncestors.slice(-MAX_ANCESTOR_HASHES);
  }
  const deduped = existingAncestors.filter((hash) => hash !== previousHash);
  deduped.push(previousHash);
  return deduped.slice(-MAX_ANCESTOR_HASHES);
}

async function getPendingOrLocalStatus(
  database: MeshNoteDB
): Promise<'local' | 'pending'> {
  const pairing = await getPairing(database);
  return pairing !== null ? 'pending' : 'local';
}

export function validateFolderWireRecord(
  record: unknown,
  context = ''
): FolderWireRecord {
  if (!isPlainObject(record)) {
    throw new Error(`Invalid folder record${context}`);
  }
  if (!isNonEmptyString(record.id)) {
    throw new Error(`Invalid folder.id${context}`);
  }
  if (typeof record.name !== 'string') {
    throw new Error(`Invalid folder.name${context}`);
  }
  if (!isNullableString(record.parentId)) {
    throw new Error(`Invalid folder.parentId${context}`);
  }
  if (!isFiniteNumber(record.updatedAt)) {
    throw new Error(`Invalid folder.updatedAt${context}`);
  }
  if (typeof record.updatedBy !== 'string') {
    throw new Error(`Invalid folder.updatedBy${context}`);
  }
  if (!isNullableFiniteNumber(record.deletedAt)) {
    throw new Error(`Invalid folder.deletedAt${context}`);
  }

  return {
    id: record.id,
    name: record.name,
    parentId: record.parentId,
    updatedAt: record.updatedAt,
    updatedBy: record.updatedBy,
    deletedAt: record.deletedAt,
  };
}

export function validateNoteSnapshot(
  record: unknown,
  context = ''
): NoteSnapshot {
  if (!isPlainObject(record)) {
    throw new Error(`Invalid note record${context}`);
  }
  if (!isNonEmptyString(record.id)) {
    throw new Error(`Invalid note.id${context}`);
  }
  if (!isNullableString(record.folderId)) {
    throw new Error(`Invalid note.folderId${context}`);
  }
  if (typeof record.title !== 'string') {
    throw new Error(`Invalid note.title${context}`);
  }
  if (typeof record.content !== 'string') {
    throw new Error(`Invalid note.content${context}`);
  }
  if (!isStringArray(record.tags)) {
    throw new Error(`Invalid note.tags${context}`);
  }
  if (
    !isFiniteNumber(record.version) ||
    !Number.isInteger(record.version) ||
    record.version < 1
  ) {
    throw new Error(`Invalid note.version${context}`);
  }
  if (!isNonEmptyString(record.contentHash)) {
    throw new Error(`Invalid note.contentHash${context}`);
  }
  if (!isNullableString(record.baseHash)) {
    throw new Error(`Invalid note.baseHash${context}`);
  }
  if (!isStringArray(record.ancestorHashes)) {
    throw new Error(`Invalid note.ancestorHashes${context}`);
  }
  if (!isFiniteNumber(record.updatedAt)) {
    throw new Error(`Invalid note.updatedAt${context}`);
  }
  if (typeof record.updatedBy !== 'string') {
    throw new Error(`Invalid note.updatedBy${context}`);
  }
  if (!isNullableFiniteNumber(record.deletedAt)) {
    throw new Error(`Invalid note.deletedAt${context}`);
  }

  return {
    id: record.id,
    folderId: record.folderId,
    title: record.title,
    content: record.content,
    tags: [...record.tags],
    version: record.version,
    contentHash: record.contentHash,
    baseHash: record.baseHash,
    ancestorHashes: [...record.ancestorHashes],
    updatedAt: record.updatedAt,
    updatedBy: record.updatedBy,
    deletedAt: record.deletedAt,
  };
}

function validateFolderRecord(
  record: unknown,
  index: number
): FolderRecord {
  const context = ` at index ${index}`;
  const wire = validateFolderWireRecord(record, context);
  const raw = record as Record<string, unknown>;
  if (
    typeof raw.syncStatus !== 'string' ||
    !VALID_FOLDER_SYNC_STATUSES.has(raw.syncStatus)
  ) {
    throw new Error(`Invalid folder.syncStatus${context}`);
  }
  if (!isNullableFiniteNumber(raw.lastMailboxUpdatedAt)) {
    throw new Error(`Invalid folder.lastMailboxUpdatedAt${context}`);
  }

  return {
    ...wire,
    syncStatus: raw.syncStatus as FolderRecord['syncStatus'],
    lastMailboxUpdatedAt: raw.lastMailboxUpdatedAt,
  };
}

function validateNoteRecord(record: unknown, index: number): NoteRecord {
  const context = ` at index ${index}`;
  const snapshot = validateNoteSnapshot(record, context);
  const raw = record as Record<string, unknown>;
  if (!isNullableString(raw.lastMailboxHash)) {
    throw new Error(`Invalid note.lastMailboxHash${context}`);
  }
  if (
    typeof raw.syncStatus !== 'string' ||
    !VALID_NOTE_SYNC_STATUSES.has(raw.syncStatus)
  ) {
    throw new Error(`Invalid note.syncStatus${context}`);
  }
  if (
    raw.purgedLocally !== undefined &&
    typeof raw.purgedLocally !== 'boolean'
  ) {
    throw new Error(`Invalid note.purgedLocally${context}`);
  }

  return {
    ...snapshot,
    ancestorHashes: snapshot.ancestorHashes.slice(-MAX_ANCESTOR_HASHES),
    lastMailboxHash: raw.lastMailboxHash,
    syncStatus: raw.syncStatus as NoteRecord['syncStatus'],
    ...(raw.purgedLocally !== undefined
      ? { purgedLocally: raw.purgedLocally }
      : {}),
  };
}

function parseWorkspaceBackup(json: string): WorkspaceBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Malformed JSON';
    throw new Error(`Invalid workspace JSON: ${message}`);
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Invalid workspace backup: expected a JSON object');
  }
  if (parsed.schema !== WORKSPACE_BACKUP_SCHEMA) {
    throw new Error(
      `Unsupported workspace backup schema: ${String(parsed.schema)}`
    );
  }
  if (!isFiniteNumber(parsed.exportedAt)) {
    throw new Error('Invalid workspace backup: missing numeric exportedAt');
  }
  if (!Array.isArray(parsed.folders) || !Array.isArray(parsed.notes)) {
    throw new Error(
      'Invalid workspace backup: folders and notes must be arrays'
    );
  }

  const folders = parsed.folders.map((folder, index) =>
    validateFolderRecord(folder, index)
  );
  const notes = parsed.notes.map((note, index) =>
    validateNoteRecord(note, index)
  );

  return {
    schema: WORKSPACE_BACKUP_SCHEMA,
    exportedAt: parsed.exportedAt,
    folders,
    notes,
  };
}

/**
 * Reads or atomically initializes the persistent device identity in IndexedDB.
 */
export async function getOrInitDeviceInfo(
  database: MeshNoteDB = db
): Promise<{ deviceId: string; deviceName: string }> {
  return database.transaction('rw', database.meta, async () => {
    const idEntry = await database.meta.get('deviceId');
    const nameEntry = await database.meta.get('deviceName');

    const deviceId =
      idEntry && idEntry.key === 'deviceId' && idEntry.value
        ? idEntry.value
        : crypto.randomUUID();

    if (!idEntry || idEntry.key !== 'deviceId' || !idEntry.value) {
      await database.meta.put({ key: 'deviceId', value: deviceId });
    }

    const deviceName =
      nameEntry && nameEntry.key === 'deviceName' && nameEntry.value
        ? nameEntry.value
        : `MeshNote-${deviceId.slice(0, 4).toUpperCase()}`;

    if (!nameEntry || nameEntry.key !== 'deviceName' || !nameEntry.value) {
      await database.meta.put({ key: 'deviceName', value: deviceName });
    }

    return { deviceId, deviceName };
  });
}

/**
 * Updates the human-readable device name stored in workspace metadata.
 */
export async function setDeviceName(
  name: string,
  database: MeshNoteDB = db
): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Device name cannot be empty');
  }
  await database.meta.put({ key: 'deviceName', value: trimmed });
}

/**
 * Retrieves the current device pairing metadata, or null if unpaired.
 */
export async function getPairing(
  database: MeshNoteDB = db
): Promise<PairingMeta | null> {
  const entry = await database.meta.get('pairing');
  if (!entry || entry.key !== 'pairing') {
    return null;
  }
  return entry.value ?? null;
}

/**
 * Persists or clears the active pairing metadata.
 */
export async function setPairing(
  pairing: PairingMeta | null,
  database: MeshNoteDB = db
): Promise<void> {
  await database.meta.put({ key: 'pairing', value: pairing });
}

/**
 * Retrieves trusted peer device IDs grouped by roomHash.
 */
export async function getTrustedPeers(
  database: MeshNoteDB = db
): Promise<Record<string, string[]>> {
  const entry = await database.meta.get('trustedPeers');
  if (!entry || entry.key !== 'trustedPeers' || !entry.value) {
    return {};
  }
  return entry.value;
}

/**
 * Checks whether a remote deviceId has been explicitly approved for the given roomHash.
 */
export async function isPeerTrustedForRoom(
  roomHash: string,
  peerDeviceId: string,
  database: MeshNoteDB = db
): Promise<boolean> {
  const map = await getTrustedPeers(database);
  const list = map[roomHash];
  return Array.isArray(list) && list.includes(peerDeviceId);
}

/**
 * Marks a remote deviceId as explicitly approved for the given roomHash.
 */
export async function trustPeerForRoom(
  roomHash: string,
  peerDeviceId: string,
  database: MeshNoteDB = db
): Promise<void> {
  if (!roomHash || !peerDeviceId) {
    return;
  }
  await database.transaction('rw', database.meta, async () => {
    const entry = await database.meta.get('trustedPeers');
    const existing: Record<string, string[]> =
      entry && entry.key === 'trustedPeers' && entry.value
        ? { ...entry.value }
        : {};
    const currentList = Array.isArray(existing[roomHash])
      ? [...existing[roomHash]]
      : [];
    if (!currentList.includes(peerDeviceId)) {
      currentList.push(peerDeviceId);
    }
    existing[roomHash] = currentList;
    await database.meta.put({ key: 'trustedPeers', value: existing });
  });
}

/**
 * Clears trusted peer approvals for a specific roomHash.
 */
export async function clearTrustedPeersForRoom(
  roomHash: string,
  database: MeshNoteDB = db
): Promise<void> {
  if (!roomHash) {
    return;
  }
  await database.transaction('rw', database.meta, async () => {
    const entry = await database.meta.get('trustedPeers');
    if (!entry || entry.key !== 'trustedPeers' || !entry.value) {
      return;
    }
    if (!(roomHash in entry.value)) {
      return;
    }
    const next = { ...entry.value };
    delete next[roomHash];
    await database.meta.put({ key: 'trustedPeers', value: next });
  });
}

/**
 * Atomically resets this device back to a clean zero-note local workspace,
 * clearing folders, notes, conflicts, graphCache, pairing, and trustedPeers
 * while preserving deviceId, deviceName, theme, and customGeminiKey.
 */
export async function resetLocalWorkspace(
  database: MeshNoteDB = db
): Promise<void> {
  await database.transaction(
    'rw',
    [
      database.folders,
      database.notes,
      database.conflicts,
      database.graphCache,
      database.meta,
    ],
    async () => {
      await database.folders.clear();
      await database.notes.clear();
      await database.conflicts.clear();
      await database.graphCache.clear();
      await database.meta.put({ key: 'pairing', value: null });
      await database.meta.put({ key: 'trustedPeers', value: {} });
    }
  );
}

/**
 * Retrieves the user-supplied custom Gemini API key, or null if unset.
 */
export async function getCustomGeminiKey(
  database: MeshNoteDB = db
): Promise<string | null> {
  const entry = await database.meta.get('customGeminiKey');
  if (!entry || entry.key !== 'customGeminiKey') {
    return null;
  }
  return entry.value ?? null;
}

/**
 * Persists or clears the custom Gemini API key in IndexedDB metadata.
 */
export async function setCustomGeminiKey(
  key: string | null,
  database: MeshNoteDB = db
): Promise<void> {
  const trimmed = key?.trim() ?? '';
  await database.meta.put({
    key: 'customGeminiKey',
    value: trimmed.length > 0 ? trimmed : null,
  });
}

/**
 * Retrieves the persisted UI theme preference, defaulting to 'light'.
 */
export async function getTheme(
  database: MeshNoteDB = db
): Promise<'light' | 'dark'> {
  const entry = await database.meta.get('theme');
  if (!entry || entry.key !== 'theme') {
    return 'light';
  }
  return entry.value === 'dark' ? 'dark' : 'light';
}

/**
 * Persists the UI theme preference in IndexedDB metadata.
 */
export async function setTheme(
  theme: 'light' | 'dark',
  database: MeshNoteDB = db
): Promise<void> {
  await database.meta.put({ key: 'theme', value: theme });
}

/**
 * Creates a new local folder record.
 */
export async function createFolder(
  name: string,
  database: MeshNoteDB = db
): Promise<FolderRecord> {
  const { deviceId } = await getOrInitDeviceInfo(database);
  const syncStatus = await getPendingOrLocalStatus(database);
  const folder: FolderRecord = {
    id: crypto.randomUUID(),
    name: name.trim() || 'Untitled Folder',
    parentId: null,
    updatedAt: Date.now(),
    updatedBy: deviceId,
    deletedAt: null,
    syncStatus,
    lastMailboxUpdatedAt: null,
  };
  await database.folders.put(folder);
  return folder;
}

/**
 * Renames an existing folder and updates its sync metadata.
 */
export async function renameFolder(
  id: string,
  name: string,
  database: MeshNoteDB = db
): Promise<FolderRecord> {
  const existing = await database.folders.get(id);
  if (!existing) {
    throw new Error(`Folder not found: ${id}`);
  }
  const { deviceId } = await getOrInitDeviceInfo(database);
  const syncStatus = await getPendingOrLocalStatus(database);
  const updated: FolderRecord = {
    ...existing,
    name: name.trim() || existing.name,
    updatedAt: Date.now(),
    updatedBy: deviceId,
    syncStatus,
  };
  await database.folders.put(updated);
  return updated;
}

/**
 * Marks a folder as deleted with a tombstone timestamp while preserving note references.
 */
export async function softDeleteFolder(
  id: string,
  database: MeshNoteDB = db
): Promise<void> {
  const existing = await database.folders.get(id);
  if (!existing) {
    throw new Error(`Folder not found: ${id}`);
  }
  const { deviceId } = await getOrInitDeviceInfo(database);
  const syncStatus = await getPendingOrLocalStatus(database);
  const now = Date.now();
  const updated: FolderRecord = {
    ...existing,
    deletedAt: existing.deletedAt ?? now,
    updatedAt: now,
    updatedBy: deviceId,
    syncStatus,
  };
  await database.folders.put(updated);
}

/**
 * Creates a new note with initial version 1 and deterministic content hash.
 */
export async function createNote(
  input: {
    folderId?: string | null;
    title?: string;
    content?: string;
    tags?: string[];
  },
  database: MeshNoteDB = db
): Promise<NoteRecord> {
  const { deviceId } = await getOrInitDeviceInfo(database);
  const syncStatus = await getPendingOrLocalStatus(database);

  const folderId = input.folderId ?? null;
  const title = input.title ?? '';
  const content = input.content ?? '';
  const tags = normalizeTags(input.tags ?? []);
  const deletedAt = null;

  const contentHash = await computeNoteContentHash({
    folderId,
    title,
    content,
    tags,
    deletedAt,
  });

  const note: NoteRecord = {
    id: crypto.randomUUID(),
    folderId,
    title,
    content,
    tags,
    version: 1,
    contentHash,
    baseHash: null,
    ancestorHashes: [],
    lastMailboxHash: null,
    updatedAt: Date.now(),
    updatedBy: deviceId,
    deletedAt,
    syncStatus,
  };

  await database.notes.put(note);
  return note;
}

/**
 * Updates an existing note, appending the previous contentHash to ancestorHashes (max 30).
 */
export async function updateNote(
  id: string,
  patch: Partial<Pick<NoteRecord, 'folderId' | 'title' | 'content' | 'tags'>>,
  database: MeshNoteDB = db
): Promise<NoteRecord> {
  const existing = await database.notes.get(id);
  if (!existing) {
    throw new Error(`Note not found: ${id}`);
  }

  const { deviceId } = await getOrInitDeviceInfo(database);
  const syncStatus = await getPendingOrLocalStatus(database);

  const folderId =
    patch.folderId !== undefined ? patch.folderId : existing.folderId;
  const title = patch.title !== undefined ? patch.title : existing.title;
  const content =
    patch.content !== undefined ? patch.content : existing.content;
  const tags =
    patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags;

  const nextContentHash = await computeNoteContentHash({
    folderId,
    title,
    content,
    tags,
    deletedAt: existing.deletedAt,
  });

  const ancestorHashes = appendAncestorHash(
    existing.ancestorHashes,
    existing.contentHash,
    nextContentHash
  );

  const updated: NoteRecord = {
    ...existing,
    folderId,
    title,
    content,
    tags,
    version: existing.version + 1,
    contentHash: nextContentHash,
    ancestorHashes,
    updatedAt: Date.now(),
    updatedBy: deviceId,
    syncStatus,
  };

  await database.notes.put(updated);
  return updated;
}

/**
 * Marks a note as deleted with a tombstone timestamp and tracks the previous contentHash.
 */
export async function softDeleteNote(
  id: string,
  database: MeshNoteDB = db
): Promise<NoteRecord> {
  const existing = await database.notes.get(id);
  if (!existing) {
    throw new Error(`Note not found: ${id}`);
  }

  const { deviceId } = await getOrInitDeviceInfo(database);
  const syncStatus = await getPendingOrLocalStatus(database);
  const deletedAt = existing.deletedAt ?? Date.now();

  const nextContentHash = await computeNoteContentHash({
    folderId: existing.folderId,
    title: existing.title,
    content: existing.content,
    tags: existing.tags,
    deletedAt,
  });

  const ancestorHashes = appendAncestorHash(
    existing.ancestorHashes,
    existing.contentHash,
    nextContentHash
  );

  const updated: NoteRecord = {
    ...existing,
    version: existing.version + 1,
    contentHash: nextContentHash,
    ancestorHashes,
    updatedAt: Date.now(),
    updatedBy: deviceId,
    deletedAt,
    syncStatus,
  };

  await database.notes.put(updated);
  return updated;
}

/**
 * Restores a soft-deleted note from Trash, clearing its tombstone and falling back
 * to root folder (folderId = null) if its original folder is missing or soft-deleted.
 */
export async function restoreNote(
  id: string,
  database: MeshNoteDB = db
): Promise<NoteRecord> {
  const existing = await database.notes.get(id);
  if (!existing) {
    throw new Error(`Note not found: ${id}`);
  }

  const { deviceId } = await getOrInitDeviceInfo(database);
  const syncStatus = await getPendingOrLocalStatus(database);

  let folderId = existing.folderId;
  if (folderId !== null) {
    const folder = await database.folders.get(folderId);
    if (!folder || folder.deletedAt !== null) {
      folderId = null;
    }
  }

  const deletedAt = null;
  const nextContentHash = await computeNoteContentHash({
    folderId,
    title: existing.title,
    content: existing.content,
    tags: existing.tags,
    deletedAt,
  });

  const ancestorHashes = appendAncestorHash(
    existing.ancestorHashes,
    existing.contentHash,
    nextContentHash
  );

  const updated: NoteRecord = {
    ...existing,
    folderId,
    version: existing.version + 1,
    contentHash: nextContentHash,
    ancestorHashes,
    updatedAt: Date.now(),
    updatedBy: deviceId,
    deletedAt,
    purgedLocally: false,
    syncStatus,
  };

  await database.notes.put(updated);
  return updated;
}

/**
 * Permanently hides or deletes a note from Trash locally without causing peer resurrection.
 * Unpaired or never-synced notes are deleted outright; previously synced notes keep their
 * tombstone intact with `purgedLocally = true`. Associated conflicts are always removed.
 */
export async function purgeNoteLocally(
  id: string,
  database: MeshNoteDB = db
): Promise<void> {
  const pairing = await getPairing(database);
  const isPaired = pairing !== null;

  await database.transaction(
    'rw',
    [database.notes, database.conflicts],
    async () => {
      const existing = await database.notes.get(id);
      if (!existing) {
        throw new Error(`Note not found: ${id}`);
      }

      await database.conflicts.where('noteId').equals(id).delete();

      const neverSynced =
        existing.baseHash === null && existing.lastMailboxHash === null;

      if (!isPaired || neverSynced) {
        await database.notes.delete(id);
      } else {
        await database.notes.put({
          ...existing,
          purgedLocally: true,
        });
      }
    }
  );
}

/**
 * Exports all folders and notes as a schema-versioned JSON backup string.
 */
export async function exportWorkspaceJson(
  database: MeshNoteDB = db
): Promise<string> {
  const [folders, notes] = await Promise.all([
    database.folders.toArray(),
    database.notes.toArray(),
  ]);
  const backup: WorkspaceBackup = {
    schema: WORKSPACE_BACKUP_SCHEMA,
    exportedAt: Date.now(),
    folders,
    notes,
  };
  return JSON.stringify(backup, null, 2);
}

/**
 * Validates and restores folders and notes from a workspace backup JSON string.
 */
export async function importWorkspaceJson(
  json: string,
  database: MeshNoteDB = db
): Promise<{ foldersImported: number; notesImported: number }> {
  const backup = parseWorkspaceBackup(json);

  await database.transaction(
    'rw',
    [
      database.folders,
      database.notes,
      database.conflicts,
      database.graphCache,
      database.meta,
    ],
    async () => {
      const pairingEntry = await database.meta.get('pairing');
      const isPaired =
        pairingEntry?.key === 'pairing' && pairingEntry.value !== null;
      const syncStatus: 'pending' | 'local' = isPaired ? 'pending' : 'local';

      const normalizedFolders: FolderRecord[] = backup.folders.map((folder) => ({
        ...folder,
        syncStatus,
        lastMailboxUpdatedAt: null,
      }));
      const normalizedNotes: NoteRecord[] = backup.notes.map((note) => ({
        ...note,
        syncStatus,
        lastMailboxHash: null,
      }));

      await database.folders.clear();
      await database.notes.clear();
      await database.conflicts.clear();
      await database.graphCache.clear();

      if (normalizedFolders.length > 0) {
        await database.folders.bulkPut(normalizedFolders);
      }
      if (normalizedNotes.length > 0) {
        await database.notes.bulkPut(normalizedNotes);
      }
    }
  );

  return {
    foldersImported: backup.folders.length,
    notesImported: backup.notes.length,
  };
}
