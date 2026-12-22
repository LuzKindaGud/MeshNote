import { useCallback, useEffect, useRef, useState } from 'react';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { MobileBottomNav } from './components/MobileBottomNav';
import { NotesWorkspace } from './components/NotesWorkspace';
import { SettingsModal } from './components/SettingsModal';
import { SyncModal, type SyncModalTab } from './components/SyncModal';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { useGraph } from './hooks/useGraph';
import { useSync } from './hooks/useSync';
import { useTheme } from './hooks/useTheme';
import { useWorkspace } from './hooks/useWorkspace';
import type { GraphCacheRecord } from './types/index';

export function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('notes');
  const [notesInitialMobileView, setNotesInitialMobileView] = useState<
    'list' | 'editor'
  >('list');
  const [isMobileEditorOpen, setIsMobileEditorOpen] = useState(false);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [syncModalInitialTab, setSyncModalInitialTab] =
    useState<SyncModalTab>('pair');
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSearchFocusRef = useRef(false);

  const notifyLocalChangeRef = useRef<() => void>(() => {});
  const refreshConflictCountRef = useRef<() => Promise<void>>(async () => {});
  const setGraphCacheRef = useRef<(cache: GraphCacheRecord | null) => void>(
    () => {}
  );

  const openSyncModal = useCallback((tab: SyncModalTab = 'pair') => {
    setSyncModalInitialTab(tab);
    setIsSyncModalOpen(true);
  }, []);

  const { theme, toggleTheme } = useTheme();

  const {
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
  } = useWorkspace({
    onLocalMutation: () => notifyLocalChangeRef.current(),
    onConflictsChanged: () => refreshConflictCountRef.current(),
    onGraphCacheLoaded: (cache) => setGraphCacheRef.current(cache),
  });

  const {
    syncState,
    deviceName,
    customGeminiKey,
    handleCreatePair,
    handleJoinPair,
    handleUnpair,
    handleSyncNow,
    handleResolveConflict,
    handleSaveSettings,
    notifyLocalChange,
    refreshConflictCount,
  } = useSync({
    onWorkspaceUpdated: refreshWorkspace,
    onHashPaired: () => openSyncModal('pair'),
  });

  const { graphCache, setGraphCache, isAnalyzingGraph, handleAnalyzeGraph } =
    useGraph({ customGeminiKey });

  notifyLocalChangeRef.current = notifyLocalChange;
  refreshConflictCountRef.current = refreshConflictCount;
  setGraphCacheRef.current = setGraphCache;

  const handleTabChange = useCallback((tab: WorkspaceTab) => {
    setNotesInitialMobileView('list');
    setActiveTab(tab);
    if (tab !== 'notes') {
      setIsMobileEditorOpen(false);
    }
  }, []);

  const handleOpenNoteFromGraph = useCallback(
    (noteId: string) => {
      setSelectedNoteId(noteId);
      setNotesInitialMobileView('editor');
      setActiveTab('notes');
    },
    [setSelectedNoteId]
  );

  useEffect(() => {
    if (activeTab !== 'notes') {
      setIsMobileEditorOpen(false);
      return;
    }
    if (pendingSearchFocusRef.current) {
      pendingSearchFocusRef.current = false;
      searchInputRef.current?.focus();
      searchInputRef.current?.select?.();
    }
  }, [activeTab]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault();
        if (activeTab !== 'notes') {
          pendingSearchFocusRef.current = true;
          setNotesInitialMobileView('list');
          setActiveTab('notes');
        } else {
          searchInputRef.current?.focus();
          searchInputRef.current?.select?.();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab]);

  const isMobileChromeHidden = activeTab === 'notes' && isMobileEditorOpen;
  const openSyncDefault = () =>
    openSyncModal(syncState.conflictCount > 0 ? 'conflicts' : 'pair');

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--bg-primary)] text-[var(--text-normal)]">
      <TopBar
        activeTab={activeTab}
        onTabChange={handleTabChange}
        syncState={syncState}
        onOpenSyncModal={openSyncDefault}
        onOpenSettings={() => setIsSettingsModalOpen(true)}
        theme={theme}
        onToggleTheme={toggleTheme}
        hiddenOnMobile={isMobileChromeHidden}
      />

      <div
        key={activeTab}
        className="animate-view-in flex min-h-0 flex-1 flex-col overflow-hidden"
      >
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
            onRestoreNote={handleRestoreNote}
            onPurgeNote={handlePurgeNote}
            onOpenOrCreateWikilink={handleOpenOrCreateWikilink}
            initialMobileView={notesInitialMobileView}
            onMobileEditorChange={setIsMobileEditorOpen}
            searchInputRef={searchInputRef}
            onSeedSampleNotes={handleSeedSampleNotes}
            onOpenConflictModal={() => openSyncModal('conflicts')}
            onOpenGraphTab={() => handleTabChange('graph')}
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
            theme={theme}
          />
        )}
      </div>

      <MobileBottomNav
        activeTab={activeTab}
        onTabChange={handleTabChange}
        syncState={syncState}
        onOpenSyncModal={openSyncDefault}
        hidden={isMobileChromeHidden}
      />

      <SyncModal
        isOpen={isSyncModalOpen}
        onClose={() => setIsSyncModalOpen(false)}
        syncState={syncState}
        conflicts={conflicts}
        localDeviceName={deviceName}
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
