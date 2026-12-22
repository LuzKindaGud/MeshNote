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
          className={`btn-press flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-[11px] font-medium ${
            activeTab === 'notes'
              ? 'text-[var(--accent)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-normal)]'
          }`}
        >
          <span
            className={`inline-flex items-center justify-center rounded-full px-4 py-1 transition-[background-color,transform] duration-200 ease-[var(--ease-out)] ${
              activeTab === 'notes'
                ? 'bg-[var(--accent-subtle)]'
                : 'bg-transparent'
            }`}
          >
            <FileText
              className={`h-5 w-5 transition-transform duration-200 ease-[var(--ease-out)] ${
                activeTab === 'notes' ? 'scale-105' : 'scale-100'
              }`}
              aria-hidden="true"
            />
          </span>
          <span>Ghi chú</span>
        </button>

        <button
          type="button"
          onClick={() => onTabChange('graph')}
          aria-current={activeTab === 'graph' ? 'page' : undefined}
          className={`btn-press flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-[11px] font-medium ${
            activeTab === 'graph'
              ? 'text-[var(--accent)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-normal)]'
          }`}
        >
          <span
            className={`inline-flex items-center justify-center rounded-full px-4 py-1 transition-[background-color,transform] duration-200 ease-[var(--ease-out)] ${
              activeTab === 'graph'
                ? 'bg-[var(--accent-subtle)]'
                : 'bg-transparent'
            }`}
          >
            <Network
              className={`h-5 w-5 transition-transform duration-200 ease-[var(--ease-out)] ${
                activeTab === 'graph' ? 'scale-105' : 'scale-100'
              }`}
              aria-hidden="true"
            />
          </span>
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
          className={`btn-press relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-[11px] font-medium ${
            hasConflicts
              ? 'text-[var(--status-conflict-fg)]'
              : syncState.mode === 'p2p'
                ? 'text-[var(--status-synced-fg)]'
                : syncState.mode === 'mailbox'
                  ? 'text-[var(--status-mailbox-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-normal)]'
          }`}
        >
          <span className="relative inline-flex items-center justify-center rounded-full px-4 py-1">
            <SyncIcon className="h-5 w-5" aria-hidden="true" />
            {hasConflicts && (
              <span
                aria-hidden="true"
                className="absolute right-1.5 top-0 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--status-danger-solid)] px-1 text-[10px] font-bold leading-none text-white tabular-nums"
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
