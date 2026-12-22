import {
  AlertTriangle,
  FileText,
  HardDrive,
  Inbox,
  Moon,
  Network,
  Radio,
  Settings,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { SyncCoordinatorState } from '../sync/syncCoordinator';

export type WorkspaceTab = 'notes' | 'graph';

export interface TopBarProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  syncState: SyncCoordinatorState;
  onOpenSyncModal: () => void;
  onOpenSettings: () => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  hiddenOnMobile?: boolean;
}

interface BadgeAppearance {
  label: string;
  shortLabel: string;
  classes: string;
  Icon: typeof HardDrive;
}

function getSyncBadgeAppearance(
  syncState: SyncCoordinatorState
): BadgeAppearance {
  if (syncState.conflictCount > 0) {
    return {
      label: `Xung đột (${syncState.conflictCount})`,
      shortLabel: `Xung đột (${syncState.conflictCount})`,
      classes:
        'border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] text-[var(--status-conflict-fg)] hover:brightness-95 dark:hover:brightness-110',
      Icon: AlertTriangle,
    };
  }

  switch (syncState.mode) {
    case 'p2p':
      return {
        label: 'P2P Trực tiếp',
        shortLabel: 'P2P',
        classes:
          'border-[var(--status-synced-border)] bg-[var(--status-synced-bg)] text-[var(--status-synced-fg)] hover:brightness-95 dark:hover:brightness-110',
        Icon: Wifi,
      };
    case 'mailbox':
      return {
        label: 'Hộp thư E2EE',
        shortLabel: 'E2EE',
        classes:
          'border-[var(--status-mailbox-border)] bg-[var(--status-mailbox-bg)] text-[var(--status-mailbox-fg)] hover:brightness-95 dark:hover:brightness-110',
        Icon: Inbox,
      };
    case 'waiting':
      return {
        label: 'Đang chờ peer',
        shortLabel: 'Chờ peer',
        classes:
          'border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] text-[var(--status-pending-fg)] hover:brightness-95 dark:hover:brightness-110',
        Icon: Radio,
      };
    case 'offline':
      return {
        label: 'Offline',
        shortLabel: 'Offline',
        classes:
          'border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-normal)]',
        Icon: WifiOff,
      };
    case 'local':
    default:
      return {
        label: 'Chế độ Cục bộ',
        shortLabel: 'Cục bộ',
        classes:
          'border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-normal)]',
        Icon: HardDrive,
      };
  }
}

export function TopBar({
  activeTab,
  onTabChange,
  syncState,
  onOpenSyncModal,
  onOpenSettings,
  theme = 'light',
  onToggleTheme,
  hiddenOnMobile = false,
}: TopBarProps) {
  const badge = getSyncBadgeAppearance(syncState);
  const BadgeIcon = badge.Icon;
  const isDark = theme === 'dark';
  const themeLabel = isDark ? 'Chuyển giao diện sáng' : 'Chuyển giao diện tối';

  return (
    <header
      className={`${
        hiddenOnMobile ? 'hidden md:flex' : 'flex'
      } h-12 shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 text-[var(--text-normal)] sm:px-4`}
    >
      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
        <div className="group flex shrink-0 items-center gap-2.5">
          <img
            src="/favicon.svg"
            alt=""
            aria-hidden="true"
            width={28}
            height={28}
            className="h-7 w-7 shrink-0 rounded-lg shadow-[0_1px_3px_rgba(18,19,24,0.18)] ring-1 ring-black/10 transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-105 dark:ring-white/10"
          />
          <span className="font-brand whitespace-nowrap text-[16px] font-bold tracking-[-0.025em] text-[var(--text-normal)]">
            MeshNote
          </span>
        </div>

        <nav
          role="tablist"
          aria-label="Chế độ làm việc"
          className="hidden items-center gap-0.5 rounded-lg bg-[var(--bg-tertiary)] p-0.5 md:flex"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'notes'}
            onClick={() => onTabChange('notes')}
            className={`btn-press inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-[var(--ease-out)] ${
              activeTab === 'notes'
                ? 'border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-normal)] shadow-[0_1px_2px_rgba(18,19,24,0.06)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-normal)]'
            }`}
          >
            <FileText
              className={`h-4 w-4 transition-transform duration-150 ${
                activeTab === 'notes' ? 'scale-105 text-[var(--accent)]' : ''
              }`}
              aria-hidden="true"
            />
            <span>Ghi chú</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'graph'}
            onClick={() => onTabChange('graph')}
            className={`btn-press inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-[var(--ease-out)] ${
              activeTab === 'graph'
                ? 'border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-normal)] shadow-[0_1px_2px_rgba(18,19,24,0.06)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-normal)]'
            }`}
          >
            <Network
              className={`h-4 w-4 transition-transform duration-150 ${
                activeTab === 'graph' ? 'scale-105 text-[var(--accent)]' : ''
              }`}
              aria-hidden="true"
            />
            <span>Đồ thị tri thức</span>
          </button>
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={onOpenSyncModal}
          aria-label={badge.label}
          title="Mở bảng đồng bộ P2P & Hộp thư E2EE"
          className={`btn-interactive inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold md:min-h-[32px] md:px-3 ${badge.classes}`}
        >
          <BadgeIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span aria-hidden="true" className="tabular-nums md:hidden">
            {badge.shortLabel}
          </span>
          <span aria-hidden="true" className="hidden tabular-nums md:inline">
            {badge.label}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onToggleTheme?.()}
          aria-label={themeLabel}
          title={themeLabel}
          className="btn-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[34px] md:min-w-[34px]"
        >
          <span className="relative flex h-4 w-4 items-center justify-center">
            <Sun
              aria-hidden="true"
              className={`absolute h-4 w-4 transition-[transform,opacity] duration-200 ease-[var(--ease-out)] ${
                isDark
                  ? 'rotate-0 scale-100 opacity-100'
                  : '-rotate-90 scale-75 opacity-0'
              }`}
            />
            <Moon
              aria-hidden="true"
              className={`absolute h-4 w-4 transition-[transform,opacity] duration-200 ease-[var(--ease-out)] ${
                isDark
                  ? 'rotate-90 scale-75 opacity-0'
                  : 'rotate-0 scale-100 opacity-100'
              }`}
            />
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Cài đặt"
          title="Cài đặt"
          className={`btn-interactive group inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2 text-sm font-medium text-[var(--text-normal)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-tertiary)] sm:min-w-0 sm:px-2.5 md:min-h-[34px] ${
            activeTab === 'notes' ? 'md:hidden' : ''
          }`}
        >
          <Settings
            className="h-4 w-4 shrink-0 transition-transform duration-200 ease-[var(--ease-out)] group-hover:rotate-45"
            aria-hidden="true"
          />
          <span className="hidden sm:inline">Cài đặt</span>
        </button>
      </div>
    </header>
  );
}
