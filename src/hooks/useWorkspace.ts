import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createFolder,
  createNote,
  db,
  exportWorkspaceJson,
  importWorkspaceJson,
  purgeNoteLocally,
  renameFolder,
  restoreNote,
  softDeleteFolder,
  softDeleteNote,
  updateNote,
  type MeshNoteDB,
} from '../db/database';
import { seedSampleNotes } from '../db/sampleNotes';
import type {
  ConflictRecord,
  FolderRecord,
  GraphCacheRecord,
  NoteRecord,
} from '../types/index';

function pickFallbackSelectedNoteId(
  notes: NoteRecord[],
  currentId: string | null
): string | null {
  const activeNotes = notes
    .filter((note) => note.deletedAt === null)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  if (currentId && activeNotes.some((note) => note.id === currentId)) {
    return currentId;
  }
  return activeNotes[0]?.id ?? null;
}

export interface UseWorkspaceOptions {
  database?: MeshNoteDB;
  onLocalMutation?: () => void;
  onConflictsChanged?: () => void | Promise<void>;
  onGraphCacheLoaded?: (cache: GraphCacheRecord | null) => void;
}

export function useWorkspace(options: UseWorkspaceOptions = {}) {
  const database = options.database ?? db;

  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [conflicts, setConflicts] = useState<ConflictRecord[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [isSeeding, setIsSeeding] = useState(false);

  const isMountedRef = useRef(true);
  const isSeedingRef = useRef(false);
  const noteWriteQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const noteEditSeqRef = useRef<Map<string, number>>(new Map());
  const inFlightNoteWritesRef = useRef<Set<string>>(new Set());

  const onLocalMutationRef = useRef(options.onLocalMutation);
  const onConflictsChangedRef = useRef(options.onConflictsChanged);
  const onGraphCacheLoadedRef = useRef(options.onGraphCacheLoaded);

  onLocalMutationRef.current = options.onLocalMutation;
  onConflictsChangedRef.current = options.onConflictsChanged;
  onGraphCacheLoadedRef.current = options.onGraphCacheLoaded;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const refreshWorkspace = useCallback(async () => {
    const [nextFolders, nextNotes, nextConflicts, nextGraphCache] =
      await Promise.all([
        database.folders.toArray(),
        database.notes.toArray(),
        database.conflicts.toArray(),
        database.graphCache.get('workspace'),
      ]);

    if (!isMountedRef.current) {
      return;
    }

    setFolders(nextFolders);
    setNotes((prevNotes) => {
      if (inFlightNoteWritesRef.current.size === 0) {
        return nextNotes;
      }
      const prevById = new Map(prevNotes.map((note) => [note.id, note]));
      return nextNotes.map((dbNote) => {
        if (inFlightNoteWritesRef.current.has(dbNote.id)) {
          return prevById.get(dbNote.id) ?? dbNote;
        }
        return dbNote;
      });
    });
    setConflicts(nextConflicts);
    onGraphCacheLoadedRef.current?.(nextGraphCache ?? null);
    setSelectedNoteId((currentId) =>
      pickFallbackSelectedNoteId(nextNotes, currentId)
    );
  }, [database]);

  const handleCreateFolder = useCallback(
    async (name: string) => {
      await createFolder(name, database);
      await refreshWorkspace();
      onLocalMutationRef.current?.();
    },
    [database, refreshWorkspace]
  );

  const handleRenameFolder = useCallback(
    async (folderId: string, name: string) => {
      await renameFolder(folderId, name, database);
      await refreshWorkspace();
      onLocalMutationRef.current?.();
    },
    [database, refreshWorkspace]
  );

  const handleDeleteFolder = useCallback(
    async (folderId: string) => {
      await softDeleteFolder(folderId, database);
      await refreshWorkspace();
      onLocalMutationRef.current?.();
    },
    [database, refreshWorkspace]
  );

  const handleCreateNote = useCallback(
    async (
      folderId: string | null,
      template?: { title?: string; content?: string; tags?: string[] }
    ) => {
      const created = await createNote({ folderId, ...template }, database);
      await refreshWorkspace();
      if (isMountedRef.current) {
        setSelectedNoteId(created.id);
      }
      onLocalMutationRef.current?.();
      return created;
    },
    [database, refreshWorkspace]
  );

  const handleUpdateNote = useCallback(
    (
      noteId: string,
      patch: Partial<Pick<NoteRecord, 'folderId' | 'title' | 'content' | 'tags'>>
    ) => {
      const nextSeq = (noteEditSeqRef.current.get(noteId) ?? 0) + 1;
      noteEditSeqRef.current.set(noteId, nextSeq);
      inFlightNoteWritesRef.current.add(noteId);

      // Optimistic synchronous state update prevents controlled input lag/cursor jumps
      setNotes((prev) =>
        prev.map((note) =>
          note.id === noteId
            ? {
                ...note,
                ...patch,
                updatedAt: Date.now(),
              }
            : note
        )
      );

      const previousWrite =
        noteWriteQueueRef.current.get(noteId) ?? Promise.resolve();

      const nextWrite = previousWrite
        .catch(() => undefined)
        .then(async () => {
          try {
            const persisted = await updateNote(noteId, patch, database);
            if (noteEditSeqRef.current.get(noteId) === nextSeq) {
              inFlightNoteWritesRef.current.delete(noteId);
              if (isMountedRef.current) {
                setNotes((prev) =>
                  prev.map((note) => (note.id === noteId ? persisted : note))
                );
              }
            }
            onLocalMutationRef.current?.();
          } catch {
            if (noteEditSeqRef.current.get(noteId) === nextSeq) {
              inFlightNoteWritesRef.current.delete(noteId);
            }
          }
        });

      noteWriteQueueRef.current.set(noteId, nextWrite);
    },
    [database]
  );

  const handleDeleteNote = useCallback(
    async (noteId: string) => {
      const pendingWrite = noteWriteQueueRef.current.get(noteId);
      if (pendingWrite) {
        await pendingWrite.catch(() => undefined);
      }
      await softDeleteNote(noteId, database);
      await refreshWorkspace();
      onLocalMutationRef.current?.();
    },
    [database, refreshWorkspace]
  );

  const handleRestoreNote = useCallback(
    async (noteId: string) => {
      const pendingWrite = noteWriteQueueRef.current.get(noteId);
      if (pendingWrite) {
        await pendingWrite.catch(() => undefined);
      }
      const restored = await restoreNote(noteId, database);
      await refreshWorkspace();
      onLocalMutationRef.current?.();
      return restored;
    },
    [database, refreshWorkspace]
  );

  const handlePurgeNote = useCallback(
    async (noteId: string) => {
      const pendingWrite = noteWriteQueueRef.current.get(noteId);
      if (pendingWrite) {
        await pendingWrite.catch(() => undefined);
      }
      await purgeNoteLocally(noteId, database);
      await refreshWorkspace();
      await onConflictsChangedRef.current?.();
      onLocalMutationRef.current?.();
    },
    [database, refreshWorkspace]
  );

  const handleOpenOrCreateWikilink = useCallback(
    async (
      targetTitle: string,
      currentFolderId: string | null
    ): Promise<NoteRecord | null> => {
      const trimmed = targetTitle.trim();
      if (!trimmed) {
        return null;
      }

      const normalized = trimmed.toLowerCase();
      const allNotes = await database.notes.toArray();
      const existing = allNotes.find(
        (note) =>
          note.deletedAt === null &&
          note.title.trim().toLowerCase() === normalized
      );

      if (existing) {
        if (isMountedRef.current) {
          setSelectedNoteId(existing.id);
        }
        return existing;
      }

      const created = await createNote(
        { folderId: currentFolderId, title: trimmed },
        database
      );
      await refreshWorkspace();
      if (isMountedRef.current) {
        setSelectedNoteId(created.id);
      }
      onLocalMutationRef.current?.();
      return created;
    },
    [database, refreshWorkspace]
  );

  const handleSeedSampleNotes = useCallback(async (): Promise<number> => {
    if (isSeedingRef.current) {
      return 0;
    }
    isSeedingRef.current = true;
    setIsSeeding(true);
    try {
      const createdCount = await seedSampleNotes(database);
      if (createdCount > 0) {
        await refreshWorkspace();
        onLocalMutationRef.current?.();
      }
      return createdCount;
    } finally {
      isSeedingRef.current = false;
      if (isMountedRef.current) {
        setIsSeeding(false);
      }
    }
  }, [database, refreshWorkspace]);

  const handleExportJson = useCallback(async () => {
    const json = await exportWorkspaceJson(database);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      const dateStr = new Date().toISOString().slice(0, 10);
      anchor.download = `meshnote-backup-${dateStr}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      URL.revokeObjectURL(url);
    }
  }, [database]);

  const handleImportJson = useCallback(
    async (jsonText: string) => {
      await importWorkspaceJson(jsonText, database);
      await refreshWorkspace();
      await onConflictsChangedRef.current?.();
      onLocalMutationRef.current?.();
    },
    [database, refreshWorkspace]
  );

  return {
    folders,
    notes,
    conflicts,
    selectedNoteId,
    setSelectedNoteId,
    isSeeding,
    refreshWorkspace,
    handleCreateFolder,
    handleRenameFolder,
    handleDeleteFolder,
    handleCreateNote,
    handleUpdateNote,
    handleDeleteNote,
    handleRestoreNote,
    handlePurgeNote,
    handleOpenOrCreateWikilink,
    handleSeedSampleNotes,
    handleExportJson,
    handleImportJson,
  };
}
