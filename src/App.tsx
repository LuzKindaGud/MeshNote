import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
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
    pendingHashPairingCode,
    handleCreatePair,
    handleJoinPair,
    handleUnpair,
    handleSyncNow,
    handleResolveConflict,
    handleConfirmHashPair,
    handleDismissHashPair,
    handleApprovePeer,
    handleRejectPeer,
    handleToggleMailboxEnabled,
    handleResetDevice,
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

      {syncState.pendingApproval && (
        <div
          role="alert"
          aria-live="assertive"
          className="animate-view-in shrink-0 border-b border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] px-3 py-2.5 text-[var(--status-conflict-fg)] sm:px-5"
        >
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2 text-xs sm:text-sm">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0">
                Thiết bị{' '}
                <strong className="font-semibold">
                  {syncState.pendingApproval.deviceName}
                </strong>{' '}
                yêu cầu đồng bộ ghi chú. Mã đối chiếu:{' '}
                <code className="rounded border border-[var(--status-conflict-border)] bg-[var(--bg-primary)] px-1.5 py-0.5 font-mono font-bold tracking-[0.08em] tabular-nums text-[var(--text-normal)]">
                  {syncState.pendingApproval.sasCode}
                </code>
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void handleApprovePeer();
                }}
                className="btn-interactive inline-flex min-h-[38px] items-center justify-center rounded-lg bg-[var(--accent-solid)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] md:min-h-[32px]"
              >
                Chấp nhận
              </button>
              <button
                type="button"
                onClick={handleRejectPeer}
                className="btn-interactive inline-flex min-h-[38px] items-center justify-center rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--status-danger-fg)] hover:opacity-90 md:min-h-[32px]"
              >
                Từ chối
              </button>
            </div>
          </div>
        </div>
      )}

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
            onOpenSettings={() => setIsSettingsModalOpen(true)}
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
        pendingHashPairingCode={pendingHashPairingCode}
        onConfirmHashPair={handleConfirmHashPair}
        onDismissHashPair={handleDismissHashPair}
        onApprovePeer={handleApprovePeer}
        onRejectPeer={handleRejectPeer}
        onToggleMailboxEnabled={handleToggleMailboxEnabled}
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
        onResetWorkspace={handleResetDevice}
        isSeeding={isSeeding}
      />
    </div>
  );
}

export default App;
