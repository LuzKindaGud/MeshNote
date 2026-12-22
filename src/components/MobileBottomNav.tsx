import {
  AlertTriangle,
  FileText,
  HardDrive,
  Inbox,
  Network,
  Radio,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { SyncCoordinatorState } from '../sync/syncCoordinator';
import type { WorkspaceTab } from './TopBar';

export interface MobileBottomNavProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  syncState: SyncCoordinatorState;
  onOpenSyncModal: () => void;
  hidden?: boolean;
}

function getSyncNavIcon(syncState: SyncCoordinatorState) {
  if (syncState.conflictCount > 0) {
    return AlertTriangle;
  }
  switch (syncState.mode) {
    case 'p2p':
      return Wifi;
    case 'mailbox':
      return Inbox;
    case 'waiting':
      return Radio;
    case 'offline':
      return WifiOff;
    case 'local':
    default:
      return HardDrive;
  }
}

export function MobileBottomNav({
  activeTab,
  onTabChange,
  syncState,
  onOpenSyncModal,
  hidden = false,
}: MobileBottomNavProps) {
  if (hidden) {
    return null;
  }

  const SyncIcon = getSyncNavIcon(syncState);
  const hasConflicts = syncState.conflictCount > 0;

  return (
    <nav
      aria-label="Điều hướng di động"
      className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] pb-safe md:hidden"
    >
      <div className="grid grid-cols-3">
        <button
          type="button"
          onClick={() => onTabChange('notes')}
          aria-current={activeTab === 'notes' ? 'page' : undefined}
          className={`flex min-h-[52px] flex-col items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium transition-colors duration-150 ${
            activeTab === 'notes'
              ? 'text-[var(--accent)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-normal)]'
          }`}
        >
          <FileText className="h-5 w-5" aria-hidden="true" />
          <span>Ghi chú</span>
        </button>

        <button
          type="button"
          onClick={() => onTabChange('graph')}
          aria-current={activeTab === 'graph' ? 'page' : undefined}
          className={`flex min-h-[52px] flex-col items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium transition-colors duration-150 ${
            activeTab === 'graph'
              ? 'text-[var(--accent)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-normal)]'
          }`}
        >
          <Network className="h-5 w-5" aria-hidden="true" />
          <span>Đồ thị</span>
        </button>

        <button
          type="button"
          onClick={onOpenSyncModal}
          aria-label={
            hasConflicts
              ? `Đồng bộ (${syncState.conflictCount} xung đột)`
              : 'Đồng bộ'
          }
          className={`relative flex min-h-[52px] flex-col items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium transition-colors duration-150 ${
            hasConflicts
              ? 'text-[var(--status-conflict-fg)]'
              : syncState.mode === 'p2p'
                ? 'text-[var(--status-synced-fg)]'
                : syncState.mode === 'mailbox'
                  ? 'text-[var(--status-mailbox-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-normal)]'
          }`}
        >
          <span className="relative inline-flex items-center justify-center">
            <SyncIcon className="h-5 w-5" aria-hidden="true" />
            {hasConflicts && (
              <span
                aria-hidden="true"
                className="absolute -right-2.5 -top-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--status-danger-solid)] px-1 text-[10px] font-bold leading-none text-white tabular-nums"
              >
                {syncState.conflictCount}
              </span>
            )}
          </span>
          <span>Đồng bộ</span>
        </button>
      </div>
    </nav>
  );
}
