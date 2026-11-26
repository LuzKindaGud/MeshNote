import {
  AlertTriangle,
  FileText,
  HardDrive,
  Inbox,
  Network,
  Radio,
  Settings,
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
}

interface BadgeAppearance {
  label: string;
  classes: string;
  Icon: typeof HardDrive;
}

function getSyncBadgeAppearance(syncState: SyncCoordinatorState): BadgeAppearance {
  if (syncState.conflictCount > 0) {
    return {
      label: `Xung đột (${syncState.conflictCount})`,
      classes:
        'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100',
      Icon: AlertTriangle,
    };
  }

  switch (syncState.mode) {
    case 'p2p':
      return {
        label: 'P2P Trực tiếp',
        classes:
          'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
        Icon: Wifi,
      };
    case 'mailbox':
      return {
        label: 'Hộp thư E2EE',
        classes:
          'border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100',
        Icon: Inbox,
      };
    case 'waiting':
      return {
        label: 'Đang chờ peer',
        classes: 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100',
        Icon: Radio,
      };
    case 'offline':
      return {
        label: 'Offline',
        classes:
          'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200',
        Icon: WifiOff,
      };
    case 'local':
    default:
      return {
        label: 'Chế độ Cục bộ',
        classes:
          'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100',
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
}: TopBarProps) {
  const badge = getSyncBadgeAppearance(syncState);
  const BadgeIcon = badge.Icon;

  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5 text-slate-900 sm:px-5">
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white shadow-xs">
            M
          </span>
          <span className="text-lg font-bold tracking-tight text-slate-900">
            MeshNote
          </span>
        </div>

        <nav
          role="tablist"
          aria-label="Chế độ làm việc"
          className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'notes'}
            onClick={() => onTabChange('notes')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              activeTab === 'notes'
                ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span>Ghi chú</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'graph'}
            onClick={() => onTabChange('graph')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              activeTab === 'graph'
                ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Network className="h-4 w-4" aria-hidden="true" />
            <span>Đồ thị tri thức</span>
          </button>
        </nav>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenSyncModal}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${badge.classes}`}
          title="Mở bảng đồng bộ P2P & Hộp thư E2EE"
        >
          <BadgeIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{badge.label}</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Cài đặt"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Cài đặt</span>
        </button>
      </div>
    </header>
  );
}
