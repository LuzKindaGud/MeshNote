import { useCallback, useEffect, useRef, useState } from 'react';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { NotesWorkspace } from './components/NotesWorkspace';
import { SettingsModal } from './components/SettingsModal';
import { SyncModal, type SyncModalTab } from './components/SyncModal';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { generatePairingCode, parsePairingCodeFromHash } from './crypto/pairingCode';
import {
  createFolder,
  createNote,
  db,
  exportWorkspaceJson,
  getCustomGeminiKey,
  getOrInitDeviceInfo,
  importWorkspaceJson,
  renameFolder,
  setCustomGeminiKey,
  setDeviceName,
  softDeleteFolder,
  softDeleteNote,
  updateNote,
} from './db/database';
import { seedSampleNotes } from './db/sampleNotes';
import { analyzeWorkspaceGraph } from './graph/graphService';
import { resolveConflict } from './sync/mergeEngine';
import {
  SyncCoordinator,
  type SyncCoordinatorState,
} from './sync/syncCoordinator';
import type {
  ConflictRecord,
  ConflictResolution,
  FolderRecord,
  GraphCacheRecord,
  NoteRecord,
} from './types/index';

const INITIAL_SYNC_STATE: SyncCoordinatorState = {
  mode: 'local',
  pairing: null,
  peerOnline: false,
  peerName: null,
  conflictCount: 0,
  logs: [],
  lastSyncAt: null,
  isSyncing: false,
  syncRevision: 0,
};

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

export function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('notes');
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [conflicts, setConflicts] = useState<ConflictRecord[]>([]);
  const [graphCache, setGraphCache] = useState<GraphCacheRecord | null>(null);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);

  const [deviceName, setDeviceNameState] = useState('MeshNote');
  const [customGeminiKey, setCustomGeminiKeyState] = useState<string | null>(
    null
  );
  const [syncState, setSyncState] =
    useState<SyncCoordinatorState>(INITIAL_SYNC_STATE);

  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [syncModalInitialTab, setSyncModalInitialTab] =
    useState<SyncModalTab>('pair');
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [isAnalyzingGraph, setIsAnalyzingGraph] = useState(false);

  const coordinatorRef = useRef<SyncCoordinator | null>(null);
  const isMountedRef = useRef(true);
  const isSeedingRef = useRef(false);
  const noteWriteQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const noteEditSeqRef = useRef<Map<string, number>>(new Map());
  const inFlightNoteWritesRef = useRef<Set<string>>(new Set());
  const lastSyncMarkerRef = useRef<string>('');

  const refreshWorkspace = useCallback(async () => {
    const [nextFolders, nextNotes, nextConflicts, nextGraphCache] =
      await Promise.all([
        db.folders.toArray(),
        db.notes.toArray(),
        db.conflicts.toArray(),
        db.graphCache.get('workspace'),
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
    setGraphCache(nextGraphCache ?? null);
    setSelectedNoteId((currentId) =>
      pickFallbackSelectedNoteId(nextNotes, currentId)
    );
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    let cancelled = false;

    if (!coordinatorRef.current) {
      coordinatorRef.current = new SyncCoordinator({ db });
    }
    const coordinator = coordinatorRef.current;

    const unsubscribe = coordinator.subscribe((nextState) => {
      if (!cancelled) {
        setSyncState(nextState);
      }
    });

    const handleHashPairing = async () => {
      if (typeof window === 'undefined') {
        return;
      }
      const hashCode = parsePairingCodeFromHash(window.location.hash);
      if (!hashCode || cancelled) {
        return;
      }
      const currentCode = coordinator.getState().pairing?.pairingCode ?? null;
      if (currentCode !== hashCode) {
        await coordinator.pairWithCode(hashCode);
      }
      if (!cancelled) {
        window.history.replaceState(
          null,
          '',
          window.location.pathname + window.location.search
        );
        await refreshWorkspace();
        setSyncModalInitialTab('pair');
        setIsSyncModalOpen(true);
      }
    };

    const initialize = async () => {
      const [deviceInfo, savedKey] = await Promise.all([
        getOrInitDeviceInfo(db),
        getCustomGeminiKey(db),
        refreshWorkspace(),
      ]);

      if (cancelled) {
        return;
      }
      setDeviceNameState(deviceInfo.deviceName);
      setCustomGeminiKeyState(savedKey);

      await coordinator.start();
      if (!cancelled) {
        await handleHashPairing();
        await refreshWorkspace();
      }
    };

    void initialize();

    const onHashChange = () => {
      void handleHashPairing();
    };
    window.addEventListener('hashchange', onHashChange);

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      window.removeEventListener('hashchange', onHashChange);
      unsubscribe();
      void coordinator.stop();
    };
  }, [refreshWorkspace]);

  useEffect(() => {
    const latestSyncLog = [...syncState.logs]
      .reverse()
      .find(
        (entry) =>
          entry.tag === 'WEBRTC' ||
          entry.tag === 'MAILBOX' ||
          entry.tag === 'PAIRING'
      );

    const marker = [
      syncState.syncRevision,
      syncState.lastSyncAt ?? 'none',
      syncState.conflictCount,
      syncState.mode,
      syncState.pairing?.pairingCode ?? 'none',
      latestSyncLog?.id ?? 'none',
    ].join('|');

    if (!lastSyncMarkerRef.current) {
      lastSyncMarkerRef.current = marker;
      return;
    }

    if (lastSyncMarkerRef.current !== marker) {
      lastSyncMarkerRef.current = marker;
      void refreshWorkspace();
    }
  }, [
    syncState.syncRevision,
    syncState.lastSyncAt,
    syncState.conflictCount,
    syncState.mode,
    syncState.pairing,
    syncState.logs,
    refreshWorkspace,
  ]);

  const handleCreateFolder = useCallback(
    async (name: string) => {
      await createFolder(name, db);
      await refreshWorkspace();
      coordinatorRef.current?.notifyLocalChange();
    },
    [refreshWorkspace]
  );

  const handleRenameFolder = useCallback(
    async (folderId: string, name: string) => {
      await renameFolder(folderId, name, db);
      await refreshWorkspace();
      coordinatorRef.current?.notifyLocalChange();
    },
    [refreshWorkspace]
  );

  const handleDeleteFolder = useCallback(
    async (folderId: string) => {
      await softDeleteFolder(folderId, db);
      await refreshWorkspace();
      coordinatorRef.current?.notifyLocalChange();
    },
    [refreshWorkspace]
  );

  const handleCreateNote = useCallback(
    async (folderId: string | null) => {
      const created = await createNote({ folderId }, db);
      await refreshWorkspace();
      setSelectedNoteId(created.id);
      coordinatorRef.current?.notifyLocalChange();
    },
    [refreshWorkspace]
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
            const persisted = await updateNote(noteId, patch, db);
            if (noteEditSeqRef.current.get(noteId) === nextSeq) {
              inFlightNoteWritesRef.current.delete(noteId);
              if (isMountedRef.current) {
                setNotes((prev) =>
                  prev.map((note) => (note.id === noteId ? persisted : note))
                );
              }
            }
            coordinatorRef.current?.notifyLocalChange();
          } catch {
            if (noteEditSeqRef.current.get(noteId) === nextSeq) {
              inFlightNoteWritesRef.current.delete(noteId);
            }
          }
        });

      noteWriteQueueRef.current.set(noteId, nextWrite);
    },
    []
  );

  const handleDeleteNote = useCallback(
    async (noteId: string) => {
      const pendingWrite = noteWriteQueueRef.current.get(noteId);
      if (pendingWrite) {
        await pendingWrite.catch(() => undefined);
      }
      await softDeleteNote(noteId, db);
      await refreshWorkspace();
      coordinatorRef.current?.notifyLocalChange();
    },
    [refreshWorkspace]
  );

  const handleSeedSampleNotes = useCallback(async () => {
    if (isSeedingRef.current) {
      return;
    }
    isSeedingRef.current = true;
    setIsSeeding(true);
    try {
      await seedSampleNotes(db);
      await refreshWorkspace();
      coordinatorRef.current?.notifyLocalChange();
    } finally {
      isSeedingRef.current = false;
      if (isMountedRef.current) {
        setIsSeeding(false);
      }
    }
  }, [refreshWorkspace]);

  const handleCreatePair = useCallback(async () => {
    const code = generatePairingCode();
    await coordinatorRef.current?.pairWithCode(code);
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const handleJoinPair = useCallback(
    async (code: string) => {
      await coordinatorRef.current?.pairWithCode(code);
      await refreshWorkspace();
    },
    [refreshWorkspace]
  );

  const handleUnpair = useCallback(async () => {
    await coordinatorRef.current?.unpair();
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const handleSyncNow = useCallback(async () => {
    await coordinatorRef.current?.syncNow();
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const handleResolveConflict = useCallback(
    async (conflictId: string, resolution: ConflictResolution) => {
      await resolveConflict(db, conflictId, resolution);
      await refreshWorkspace();
      await coordinatorRef.current?.refreshConflictCount();
      coordinatorRef.current?.notifyLocalChange();
    },
    [refreshWorkspace]
  );

  const handleSaveSettings = useCallback(
    async (settings: {
      deviceName: string;
      customGeminiKey: string | null;
    }) => {
      const prevName = deviceName;
      await setDeviceName(settings.deviceName, db);
      await setCustomGeminiKey(settings.customGeminiKey, db);
      setDeviceNameState(settings.deviceName);
      setCustomGeminiKeyState(settings.customGeminiKey);

      if (settings.deviceName !== prevName && coordinatorRef.current) {
        await coordinatorRef.current.stop();
        await coordinatorRef.current.start();
      }
    },
    [deviceName]
  );

  const handleExportJson = useCallback(async () => {
    const json = await exportWorkspaceJson(db);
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
  }, []);

  const handleImportJson = useCallback(
    async (jsonText: string) => {
      await importWorkspaceJson(jsonText, db);
      await refreshWorkspace();
      await coordinatorRef.current?.refreshConflictCount();
      coordinatorRef.current?.notifyLocalChange();
    },
    [refreshWorkspace]
  );

  const handleAnalyzeGraph = useCallback(async () => {
    if (isAnalyzingGraph) {
      return;
    }
    setIsAnalyzingGraph(true);
    try {
      const nextCache = await analyzeWorkspaceGraph(db, {
        customApiKey: customGeminiKey,
      });
      if (isMountedRef.current) {
        setGraphCache(nextCache);
      }
    } finally {
      if (isMountedRef.current) {
        setIsAnalyzingGraph(false);
      }
    }
  }, [customGeminiKey, isAnalyzingGraph]);

  const handleOpenNoteFromGraph = useCallback((noteId: string) => {
    setSelectedNoteId(noteId);
    setActiveTab('notes');
  }, []);

  const openSyncModal = useCallback((tab: SyncModalTab = 'pair') => {
    setSyncModalInitialTab(tab);
    setIsSyncModalOpen(true);
  }, []);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-slate-50 text-slate-900">
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        syncState={syncState}
        onOpenSyncModal={() =>
          openSyncModal(syncState.conflictCount > 0 ? 'conflicts' : 'pair')
        }
        onOpenSettings={() => setIsSettingsModalOpen(true)}
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'notes' ? (
          <NotesWorkspace
            folders={folders}
            notes={notes}
            selectedNoteId={selectedNoteId}
            onSelectNote={setSelectedNoteId}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            onCreateNote={handleCreateNote}
            onUpdateNote={handleUpdateNote}
            onDeleteNote={handleDeleteNote}
            onSeedSampleNotes={handleSeedSampleNotes}
            onOpenConflictModal={() => openSyncModal('conflicts')}
            isSeeding={isSeeding}
          />
        ) : (
          <KnowledgeGraphView
            notes={notes}
            folders={folders}
            graphCache={graphCache}
            isAnalyzing={isAnalyzingGraph}
            onAnalyzeGraph={handleAnalyzeGraph}
            onOpenNote={handleOpenNoteFromGraph}
          />
        )}
      </div>

      <SyncModal
        isOpen={isSyncModalOpen}
        onClose={() => setIsSyncModalOpen(false)}
        syncState={syncState}
        conflicts={conflicts}
        onCreatePair={handleCreatePair}
        onJoinPair={handleJoinPair}
        onUnpair={handleUnpair}
        onSyncNow={handleSyncNow}
        onResolveConflict={handleResolveConflict}
        initialTab={syncModalInitialTab}
      />

      <SettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        deviceName={deviceName}
        customGeminiKey={customGeminiKey}
        onSaveSettings={handleSaveSettings}
        onExportJson={handleExportJson}
        onImportJson={handleImportJson}
        onSeedSampleNotes={handleSeedSampleNotes}
        isSeeding={isSeeding}
      />
    </div>
  );
}

export default App;
