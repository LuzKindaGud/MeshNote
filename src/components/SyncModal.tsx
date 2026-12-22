import { useEffect, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Columns2,
  Copy,
  Eye,
  EyeOff,
  FileDiff,
  HardDrive,
  Inbox,
  KeyRound,
  Link2,
  Link2Off,
  Radio,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  PAIRING_ALPHABET,
  buildPairingUrl,
  isValidPairingCode,
} from '../crypto/pairingCode';
import type {
  ConnectionMode,
  SyncCoordinatorState,
} from '../sync/syncCoordinator';
import type {
  ConflictRecord,
  ConflictResolution,
  ProtocolLogEntry,
} from '../types/index';
import { MAX_DIFF_LINES, computeLineDiff } from '../utils/diff';

export type SyncModalTab = 'pair' | 'logs' | 'conflicts';

export interface SyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  syncState: SyncCoordinatorState;
  conflicts: ConflictRecord[];
  localDeviceName?: string;
  onCreatePair: () => void | Promise<unknown>;
  onJoinPair: (code: string) => void | Promise<unknown>;
  onUnpair: () => void | Promise<unknown>;
  onSyncNow: () => void | Promise<unknown>;
  onResolveConflict: (
    conflictId: string,
    resolution: ConflictResolution
  ) => void | Promise<unknown>;
  pendingHashPairingCode?: string | null;
  onConfirmHashPair?: () => void | Promise<unknown>;
  onDismissHashPair?: () => void;
  onApprovePeer?: () => void | Promise<unknown>;
  onRejectPeer?: () => void;
  onToggleMailboxEnabled?: (enabled: boolean) => void | Promise<unknown>;
  initialTab?: SyncModalTab;
}

const VALID_PAIRING_CHARS = new Set(PAIRING_ALPHABET);

/**
 * Formats user input for the pairing PIN field: uppercases, strips characters
 * outside PAIRING_ALPHABET, caps at 10 chars, and inserts `-` after char 5.
 */
export function formatPairingPinInput(raw: string): string {
  const upper = raw.toUpperCase();
  let clean = '';
  for (const ch of upper) {
    if (VALID_PAIRING_CHARS.has(ch)) {
      clean += ch;
      if (clean.length === 10) {
        break;
      }
    }
  }
  if (clean.length > 5) {
    return `${clean.slice(0, 5)}-${clean.slice(5)}`;
  }
  return clean;
}

function getModeStatusInfo(mode: ConnectionMode): {
  label: string;
  classes: string;
  Icon: typeof HardDrive;
} {
  switch (mode) {
    case 'p2p':
      return {
        label: 'P2P Trực tiếp (WebRTC DataChannel)',
        classes:
          'border-[var(--status-synced-border)] bg-[var(--status-synced-bg)] text-[var(--status-synced-fg)]',
        Icon: Wifi,
      };
    case 'mailbox':
      return {
        label: 'Hộp thư E2EE (AES-256-GCM)',
        classes:
          'border-[var(--status-mailbox-border)] bg-[var(--status-mailbox-bg)] text-[var(--status-mailbox-fg)]',
        Icon: Inbox,
      };
    case 'waiting':
      return {
        label: 'Đang chờ thiết bị kia (Signaling)',
        classes:
          'border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] text-[var(--status-pending-fg)]',
        Icon: Radio,
      };
    case 'offline':
      return {
        label: 'Đang ngoại tuyến (Offline)',
        classes:
          'border-[var(--border-strong)] bg-[var(--bg-tertiary)] text-[var(--text-muted)]',
        Icon: WifiOff,
      };
    case 'local':
    default:
      return {
        label: 'Chế độ Cục bộ (Chưa ghép nối)',
        classes:
          'border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-muted)]',
        Icon: HardDrive,
      };
  }
}

function getLogLevelClasses(level: ProtocolLogEntry['level']): string {
  switch (level) {
    case 'webrtc':
      return 'border-[var(--status-synced-border)] bg-[var(--status-synced-bg)] text-[var(--status-synced-fg)]';
    case 'mailbox':
      return 'border-[var(--status-mailbox-border)] bg-[var(--status-mailbox-bg)] text-[var(--status-mailbox-fg)]';
    case 'warn':
      return 'border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] text-[var(--status-conflict-fg)]';
    case 'error':
      return 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]';
    case 'info':
    default:
      return 'border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-muted)]';
  }
}

function formatTimeOnly(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('vi-VN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatDateTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('vi-VN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function SyncModal({
  isOpen,
  onClose,
  syncState,
  conflicts,
  localDeviceName,
  onCreatePair,
  onJoinPair,
  onUnpair,
  onSyncNow,
  onResolveConflict,
  pendingHashPairingCode = null,
  onConfirmHashPair,
  onDismissHashPair,
  onApprovePeer,
  onRejectPeer,
  onToggleMailboxEnabled,
  initialTab = 'pair',
}: SyncModalProps) {
  const [activeTab, setActiveTab] = useState<SyncModalTab>(initialTab);
  const [joinCode, setJoinCode] = useState('');
  const [showCode, setShowCode] = useState(true);
  const [copiedType, setCopiedType] = useState<'code' | 'url' | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflictViewModes, setConflictViewModes] = useState<
    Record<string, 'diff' | 'side-by-side'>
  >({});

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setErrorMessage(null);
      setCopiedType(null);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://meshnote.app';

  let pairingUrl = '';
  if (syncState.pairing) {
    try {
      pairingUrl = buildPairingUrl(origin, syncState.pairing.pairingCode);
    } catch {
      pairingUrl = '';
    }
  }

  const maskedPairingUrl = `${origin.replace(/\/+$/, '')}/#pair=•••••-•••••`;
  const modeInfo = getModeStatusInfo(syncState.mode);
  const ModeIcon = modeInfo.Icon;

  const handleCreatePairClick = async () => {
    if (isBusy) {
      return;
    }
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await onCreatePair();
      setShowCode(true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Không thể tạo mã ghép nối.'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleJoinSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isBusy) {
      return;
    }
    const trimmed = joinCode.trim();
    if (!isValidPairingCode(trimmed)) {
      setErrorMessage(
        'Mã ghép nối không hợp lệ (cần đúng 10 ký tự dạng XXXXX-XXXXX).'
      );
      return;
    }

    setIsBusy(true);
    setErrorMessage(null);
    try {
      await onJoinPair(trimmed);
      setJoinCode('');
      setShowCode(true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Không thể tham gia phòng ghép nối.'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleUnpairClick = async () => {
    if (isBusy) {
      return;
    }
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await onUnpair();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Không thể ngắt ghép nối.'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleSyncNowClick = async () => {
    if (isBusy || syncState.isSyncing) {
      return;
    }
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await onSyncNow();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Đồng bộ thất bại.'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleResolveClick = async (
    conflictId: string,
    resolution: ConflictResolution
  ) => {
    if (resolvingId) {
      return;
    }
    setResolvingId(conflictId);
    setErrorMessage(null);
    try {
      await onResolveConflict(conflictId, resolution);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Không thể xử lý xung đột.'
      );
    } finally {
      setResolvingId(null);
    }
  };

  const handleCopyText = async (text: string, type: 'code' | 'url') => {
    if (!text) {
      return;
    }
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedType(type);
      setTimeout(() => {
        setCopiedType((current) => (current === type ? null : current));
      }, 2000);
    } catch {
      // Clipboard may be unavailable in non-HTTPS or test environments
    }
  };

  return (
    <div
      className="animate-scrim-in fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-scrim)] p-3 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sync-modal-title"
        className="animate-modal-in flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-normal)] shadow-[var(--shadow-modal)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3 sm:px-6 sm:py-3.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <ShieldCheck
              className="h-5 w-5 shrink-0 text-[var(--accent)]"
              aria-hidden="true"
            />
            <h2
              id="sync-modal-title"
              className="text-base font-semibold tracking-[-0.015em] text-[var(--text-normal)] sm:text-lg"
            >
              Đồng bộ P2P &amp; Hộp thư E2EE
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${modeInfo.classes}`}
            >
              <ModeIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{modeInfo.label}</span>
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng đồng bộ"
            className="btn-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[36px] md:min-w-[36px]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <nav
          role="tablist"
          aria-label="Tùy chọn đồng bộ"
          className="flex overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 sm:px-6 no-scrollbar"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pair'}
            onClick={() => setActiveTab('pair')}
            className={`btn-press inline-flex min-h-[44px] shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold sm:text-sm ${
              activeTab === 'pair'
                ? 'border-[var(--accent)] text-[var(--text-normal)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-normal)]'
            }`}
          >
            <Link2
              className={`h-4 w-4 ${activeTab === 'pair' ? 'text-[var(--accent)]' : ''}`}
              aria-hidden="true"
            />
            <span>Ghép nối &amp; QR</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'logs'}
            onClick={() => setActiveTab('logs')}
            className={`btn-press inline-flex min-h-[44px] shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold sm:text-sm ${
              activeTab === 'logs'
                ? 'border-[var(--accent)] text-[var(--text-normal)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-normal)]'
            }`}
          >
            <ScrollText
              className={`h-4 w-4 ${activeTab === 'logs' ? 'text-[var(--accent)]' : ''}`}
              aria-hidden="true"
            />
            <span>Nhật ký mạng</span>
            {syncState.logs.length > 0 && (
              <span className="rounded-full bg-[var(--bg-tertiary)] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--text-muted)]">
                {syncState.logs.length}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'conflicts'}
            onClick={() => setActiveTab('conflicts')}
            className={`btn-press inline-flex min-h-[44px] shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold sm:text-sm ${
              activeTab === 'conflicts'
                ? 'border-[var(--accent)] text-[var(--text-normal)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-normal)]'
            }`}
          >
            <AlertTriangle
              className={`h-4 w-4 ${activeTab === 'conflicts' ? 'text-[var(--accent)]' : ''}`}
              aria-hidden="true"
            />
            <span>Xử lý xung đột</span>
            {conflicts.length > 0 && (
              <span className="rounded-full border border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--status-conflict-fg)]">
                {conflicts.length}
              </span>
            )}
          </button>
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {errorMessage && (
            <div
              role="alert"
              className="animate-view-in mb-4 flex items-center gap-2 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2.5 text-xs font-medium text-[var(--status-danger-fg)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {activeTab === 'pair' && (
            <div key="pair" className="animate-view-in space-y-4">
              {pendingHashPairingCode && (
                <div
                  role="alert"
                  className="space-y-3 rounded-xl border border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] p-4 text-[var(--status-conflict-fg)]"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="mt-0.5 h-5 w-5 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="space-y-1 text-xs leading-5">
                      <h3 className="text-sm font-semibold">
                        Xác nhận ghép nối từ liên kết QR/URL
                      </h3>
                      <p>
                        Bạn vừa mở một liên kết ghép nối với mã phòng{' '}
                        <code className="rounded border border-[var(--status-conflict-border)] bg-[var(--bg-primary)] px-1.5 py-0.5 font-mono font-bold tracking-[0.1em] text-[var(--text-normal)]">
                          {pendingHashPairingCode}
                        </code>
                        . Chỉ xác nhận nếu đây là thiết bị của bạn — sau khi kết
                        nối, cả hai máy vẫn cần đối chiếu mã SAS và bấm chấp
                        nhận trước khi đồng bộ ghi chú.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        if (!onConfirmHashPair) return;
                        setIsBusy(true);
                        setErrorMessage(null);
                        void Promise.resolve(onConfirmHashPair())
                          .catch((err) => {
                            setErrorMessage(
                              err instanceof Error
                                ? err.message
                                : 'Không thể xác nhận ghép nối.'
                            );
                          })
                          .finally(() => setIsBusy(false));
                      }}
                      className="btn-interactive inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--accent-solid)] px-4 py-2 text-xs font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                    >
                      Xác nhận ghép nối
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onDismissHashPair?.()}
                      className="btn-interactive inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-4 py-2 text-xs font-semibold text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                    >
                      Từ chối
                    </button>
                  </div>
                </div>
              )}

              {syncState.pendingApproval && (
                <div
                  role="alert"
                  className="space-y-3 rounded-xl border border-[var(--status-mailbox-border)] bg-[var(--status-mailbox-bg)] p-4 text-[var(--status-mailbox-fg)]"
                >
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck
                      className="mt-0.5 h-5 w-5 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="space-y-1 text-xs leading-5">
                      <h3 className="text-sm font-semibold">
                        Chấp thuận thiết bị mới trước khi đồng bộ
                      </h3>
                      <p>
                        Thiết bị{' '}
                        <strong className="font-semibold">
                          {syncState.pendingApproval.deviceName}
                        </strong>{' '}
                        đang chờ bạn phê duyệt. Đối chiếu mã SAS giống nhau trên
                        cả hai màn hình:{' '}
                        <code className="rounded border border-[var(--status-mailbox-border)] bg-[var(--bg-primary)] px-2 py-0.5 font-mono text-sm font-bold tracking-[0.12em] tabular-nums text-[var(--text-normal)]">
                          {syncState.pendingApproval.sasCode}
                        </code>
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        void onApprovePeer?.();
                      }}
                      className="btn-interactive inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--accent-solid)] px-4 py-2 text-xs font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                    >
                      Chấp nhận đồng bộ
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onRejectPeer?.()}
                      className="btn-interactive inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-2 text-xs font-semibold text-[var(--status-danger-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                    >
                      Từ chối
                    </button>
                  </div>
                </div>
              )}

              {!syncState.pairing ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4">
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--text-normal)]">
                        Thiết bị thứ 1 — Tạo phòng mới
                      </h3>
                      <p className="mt-1.5 text-xs leading-5 text-[var(--text-muted)]">
                        Tạo mã ghép nối 10 ký tự ngẫu nhiên kèm mã QR để quét
                        nhanh trên điện thoại hoặc trình duyệt khác.
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        void handleCreatePairClick();
                      }}
                      className="btn-interactive mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[var(--accent-solid)] px-4 py-2.5 text-sm font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[40px]"
                    >
                      <Link2 className="h-4 w-4" aria-hidden="true" />
                      <span>Tạo mã ghép nối &amp; QR</span>
                    </button>
                  </div>

                  <form
                    onSubmit={handleJoinSubmit}
                    className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4"
                  >
                    <div>
                      <label
                        htmlFor="sync-join-code"
                        className="block text-sm font-semibold text-[var(--text-normal)]"
                      >
                        Mã ghép nối
                      </label>
                      <p className="mt-1.5 text-xs leading-5 text-[var(--text-muted)]">
                        Nhập mã 10 ký tự từ thiết bị kia để tham gia cùng phòng
                        đồng bộ E2EE (tự động chèn dấu gạch nối).
                      </p>
                      <input
                        id="sync-join-code"
                        type="text"
                        inputMode="text"
                        autoCapitalize="characters"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={11}
                        value={joinCode}
                        onChange={(event) =>
                          setJoinCode(formatPairingPinInput(event.target.value))
                        }
                        placeholder="Ví dụ: A3K9M-2P7QX"
                        className="mt-3 min-h-[44px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 font-mono text-base tracking-[0.14em] text-[var(--text-normal)] placeholder:font-sans placeholder:text-sm placeholder:tracking-normal placeholder:text-[var(--text-faint)] md:min-h-[40px]"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isBusy}
                      className="btn-interactive mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[var(--accent-solid)] px-4 py-2.5 text-sm font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[40px]"
                    >
                      <span>Tham gia</span>
                    </button>
                  </form>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 md:grid-cols-[auto_1fr] md:gap-5">
                  <div className="flex flex-col items-center justify-center">
                    {pairingUrl ? (
                      <div className="rounded-lg bg-white p-3">
                        <QRCodeSVG
                          value={pairingUrl}
                          size={176}
                          level="M"
                          marginSize={2}
                          title={`Mã QR ghép nối ${syncState.pairing.pairingCode}`}
                        />
                      </div>
                    ) : null}
                    <p className="mt-2.5 max-w-[208px] break-all text-center font-mono text-[11px] leading-4 text-[var(--text-muted)]">
                      {showCode ? pairingUrl : maskedPairingUrl}
                    </p>
                  </div>

                  <div className="flex min-w-0 flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[var(--text-normal)]">
                          Mã PIN ghép nối
                        </span>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowCode((prev) => !prev)}
                            className="btn-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] md:min-h-[34px]"
                          >
                            {showCode ? (
                              <>
                                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Ẩn mã</span>
                              </>
                            ) : (
                              <>
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Hiện mã</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (syncState.pairing) {
                                void handleCopyText(
                                  syncState.pairing.pairingCode,
                                  'code'
                                );
                              }
                            }}
                            className="btn-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] md:min-h-[34px]"
                          >
                            {copiedType === 'code' ? (
                              <>
                                <Check
                                  className="h-3.5 w-3.5 text-[var(--status-synced-fg)]"
                                  aria-hidden="true"
                                />
                                <span className="text-[var(--status-synced-fg)]">
                                  Đã chép mã PIN
                                </span>
                              </>
                            ) : (
                              <>
                                <KeyRound
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span>Chép mã PIN</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              void handleCopyText(pairingUrl, 'url');
                            }}
                            className="btn-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] md:min-h-[34px]"
                          >
                            {copiedType === 'url' ? (
                              <>
                                <Check
                                  className="h-3.5 w-3.5 text-[var(--status-synced-fg)]"
                                  aria-hidden="true"
                                />
                                <span className="text-[var(--status-synced-fg)]">
                                  Đã chép link
                                </span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Chép link QR</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="rounded-lg bg-[var(--bg-primary)] px-3 py-2.5 text-center font-mono text-lg font-bold tracking-[0.14em] text-[var(--text-normal)]">
                        {showCode ? syncState.pairing.pairingCode : '•••••-•••••'}
                      </div>

                      <div className="space-y-1 text-xs leading-5 text-[var(--text-muted)]">
                        <p>
                          <span className="font-semibold text-[var(--text-normal)]">
                            Thiết bị đối tác:
                          </span>{' '}
                          {syncState.peerOnline
                            ? `Đang trực tuyến (${syncState.peerName ?? 'Thiết bị kia'})`
                            : syncState.pairing.mailboxEnabled
                              ? 'Chưa thấy trực tuyến (sẽ dùng Hộp thư E2EE khi ngoại tuyến hoặc NAT chặn sau 8 giây)'
                              : 'Chưa thấy trực tuyến (chế độ P2P trực tiếp — không gửi dữ liệu lên máy chủ)'}
                        </p>
                        {syncState.lastSyncAt && (
                          <p className="tabular-nums">
                            <span className="font-semibold text-[var(--text-normal)]">
                              Đồng bộ gần nhất:
                            </span>{' '}
                            {formatTimeOnly(syncState.lastSyncAt)}
                          </p>
                        )}
                      </div>

                      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2.5 text-xs">
                        <input
                          type="checkbox"
                          checked={syncState.pairing.mailboxEnabled === true}
                          onChange={(event) => {
                            const next = event.target.checked;
                            setErrorMessage(null);
                            void Promise.resolve(
                              onToggleMailboxEnabled?.(next)
                            ).catch((err) => {
                              setErrorMessage(
                                err instanceof Error
                                  ? err.message
                                  : 'Không thể cập nhật chế độ Hộp thư E2EE.'
                              );
                            });
                          }}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent-solid)]"
                        />
                        <span className="leading-5 text-[var(--text-muted)]">
                          <span className="block font-semibold text-[var(--text-normal)]">
                            {syncState.pairing.mailboxEnabled
                              ? 'Bật Hộp thư E2EE ngoại tuyến (Supabase RPC có xác thực)'
                              : 'Chế độ P2P trực tiếp (không lưu dữ liệu trên máy chủ)'}
                          </span>
                          Mặc định tắt để giữ 0 dữ liệu trên đám mây. Chỉ bật khi
                          muốn đồng bộ bất đồng bộ lúc hai thiết bị không cùng
                          online.
                        </span>
                      </label>

                      {syncState.mode === 'local' && (
                        <p className="rounded-lg border border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] px-3 py-2 text-xs text-[var(--status-conflict-fg)]">
                          Chưa cấu hình biến môi trường Supabase (
                          <code className="font-mono">VITE_SUPABASE_URL</code>,{' '}
                          <code className="font-mono">
                            VITE_SUPABASE_ANON_KEY
                          </code>
                          ) nên ứng dụng đang chạy độc lập cục bộ.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
                      <button
                        type="button"
                        disabled={isBusy || syncState.isSyncing}
                        onClick={() => {
                          void handleSyncNowClick();
                        }}
                        className="btn-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--accent-solid)] px-4 py-2 text-sm font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[38px]"
                      >
                        <RefreshCw
                          className={`h-4 w-4 ${syncState.isSyncing ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>
                          {syncState.isSyncing ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          void handleUnpairClick();
                        }}
                        className="btn-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-4 py-2 text-sm font-semibold text-[var(--status-danger-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[38px]"
                      >
                        <Link2Off className="h-4 w-4" aria-hidden="true" />
                        <span>Ngắt ghép nối</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3.5 py-2.5 text-xs leading-5 text-[var(--text-muted)]">
                <span className="font-semibold text-[var(--text-normal)]">
                  Bảo mật E2EE:
                </span>{' '}
                Liên kết QR dùng hash fragment{' '}
                <code className="font-mono text-[var(--text-normal)]">
                  #pair=XXXXX-XXXXX
                </code>{' '}
                để trình duyệt không gửi mã phòng lên máy chủ. Cả tín hiệu
                Signaling (SDP/ICE) lẫn Hộp thư dự phòng đều được mã hóa đầu cuối
                AES-256-GCM bằng khóa dẫn xuất cục bộ qua Web Crypto.
              </div>
            </div>
          )}

          {activeTab === 'logs' && (
            <div key="logs" className="animate-view-in space-y-2">
              {syncState.logs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-secondary)] p-8 text-center">
                  <p className="text-sm font-medium text-[var(--text-normal)]">
                    Chưa có nhật ký mạng nào.
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Các mốc Signaling Presence, E2EE SDP Offer/Answer, ICE
                    Candidate, DataChannel và Hộp thư E2EE sẽ hiển thị tại đây
                    theo thời gian thực.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
                  {syncState.logs.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-start gap-2 px-3 py-2.5 text-xs sm:flex-nowrap"
                    >
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                        {formatTimeOnly(entry.timestamp)}
                      </span>
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${getLogLevelClasses(
                          entry.level
                        )}`}
                      >
                        {entry.tag}
                      </span>
                      <span className="min-w-0 flex-1 leading-5 text-[var(--text-normal)]">
                        {entry.message}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'conflicts' && (
            <div key="conflicts" className="animate-view-in space-y-4">
              {conflicts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-secondary)] p-8 text-center">
                  <p className="text-sm font-medium text-[var(--text-normal)]">
                    Không có xung đột dữ liệu nào.
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Khi hai thiết bị chỉnh sửa cùng một ghi chú ngoại tuyến theo
                    hai nhánh khác nhau, bản so sánh khác biệt sẽ xuất hiện tại
                    đây.
                  </p>
                </div>
              ) : (
                conflicts.map((conflict) => {
                  const isResolving = resolvingId === conflict.id;
                  const localTitle =
                    conflict.localSnapshot.title.trim() || 'Không tiêu đề';
                  const remoteTitle =
                    conflict.remoteSnapshot.title.trim() || 'Không tiêu đề';
                  const titlesDiffer = localTitle !== remoteTitle;
                  const noteHeading =
                    conflict.localSnapshot.title.trim() ||
                    conflict.remoteSnapshot.title.trim() ||
                    'Ghi chú không tiêu đề';

                  const resolvedLocalDevice =
                    localDeviceName?.trim() || conflict.localSnapshot.updatedBy;
                  const localDeviceLabel = `${resolvedLocalDevice} (máy này)`;
                  const remoteDeviceLabel =
                    conflict.remoteDeviceName ||
                    conflict.remoteSnapshot.updatedBy;

                  const diffResult = computeLineDiff(
                    conflict.localSnapshot.content,
                    conflict.remoteSnapshot.content
                  );
                  const requestedMode = conflictViewModes[conflict.id] ?? 'diff';
                  const effectiveMode: 'diff' | 'side-by-side' =
                    diffResult.tooLarge ? 'side-by-side' : requestedMode;

                  let addedCount = 0;
                  let removedCount = 0;
                  for (const line of diffResult.lines) {
                    if (line.type === 'added') addedCount += 1;
                    else if (line.type === 'removed') removedCount += 1;
                  }

                  return (
                    <section
                      key={conflict.id}
                      aria-label={`Xung đột ${noteHeading}`}
                      className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <AlertTriangle
                            className="h-4 w-4 shrink-0 text-[var(--status-conflict-fg)]"
                            aria-hidden="true"
                          />
                          <h3 className="truncate text-sm font-semibold text-[var(--text-normal)]">
                            {noteHeading}
                          </h3>
                          {titlesDiffer && (
                            <span className="shrink-0 rounded-full border border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--status-conflict-fg)]">
                              Tiêu đề khác nhau
                            </span>
                          )}
                        </div>
                        <span className="text-xs tabular-nums text-[var(--text-muted)]">
                          Phát hiện lúc {formatDateTime(conflict.detectedAt)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div className="rounded-lg bg-[var(--bg-primary)] p-3">
                          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] pb-2">
                            <span className="text-xs font-semibold text-[var(--status-pending-fg)]">
                              Bản máy này
                            </span>
                            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                              {formatDateTime(conflict.localSnapshot.updatedAt)}
                            </span>
                          </div>
                          <p className="mt-2 text-sm font-semibold text-[var(--text-normal)]">
                            {localTitle}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                            Thiết bị: {localDeviceLabel}
                          </p>
                          {conflict.localSnapshot.deletedAt !== null && (
                            <span className="mt-1.5 inline-block rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-danger-fg)]">
                              Đã xóa mềm trên máy này
                            </span>
                          )}
                        </div>

                        <div className="rounded-lg bg-[var(--bg-primary)] p-3">
                          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] pb-2">
                            <span className="text-xs font-semibold text-[var(--status-mailbox-fg)]">
                              Bản thiết bị kia ({remoteDeviceLabel})
                            </span>
                            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                              {formatDateTime(
                                conflict.remoteSnapshot.updatedAt
                              )}
                            </span>
                          </div>
                          <p className="mt-2 text-sm font-semibold text-[var(--text-normal)]">
                            {remoteTitle}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                            Thiết bị: {remoteDeviceLabel}
                          </p>
                          {conflict.remoteSnapshot.deletedAt !== null && (
                            <span className="mt-1.5 inline-block rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-danger-fg)]">
                              Đã xóa mềm trên thiết bị kia
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div
                          role="group"
                          aria-label="Chế độ xem xung đột"
                          className="inline-flex rounded-lg bg-[var(--bg-tertiary)] p-0.5"
                        >
                          <button
                            type="button"
                            disabled={diffResult.tooLarge}
                            aria-pressed={effectiveMode === 'diff'}
                            onClick={() =>
                              setConflictViewModes((prev) => ({
                                ...prev,
                                [conflict.id]: 'diff',
                              }))
                            }
                            className={`btn-press inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[32px] ${
                              effectiveMode === 'diff'
                                ? 'bg-[var(--bg-primary)] text-[var(--text-normal)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-normal)]'
                            }`}
                          >
                            <FileDiff className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>So sánh khác biệt (Diff)</span>
                          </button>

                          <button
                            type="button"
                            aria-pressed={effectiveMode === 'side-by-side'}
                            onClick={() =>
                              setConflictViewModes((prev) => ({
                                ...prev,
                                [conflict.id]: 'side-by-side',
                              }))
                            }
                            className={`btn-press inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium md:min-h-[32px] ${
                              effectiveMode === 'side-by-side'
                                ? 'bg-[var(--bg-primary)] text-[var(--text-normal)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-normal)]'
                            }`}
                          >
                            <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Xem 2 bản gốc song song</span>
                          </button>
                        </div>

                        {!diffResult.tooLarge && (
                          <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums">
                            <span className="rounded border border-[var(--diff-del-border)] bg-[var(--diff-del-bg)] px-1.5 py-0.5 text-[var(--diff-del-fg)]">
                              -{removedCount}
                            </span>
                            <span className="rounded border border-[var(--diff-add-border)] bg-[var(--diff-add-bg)] px-1.5 py-0.5 text-[var(--diff-add-fg)]">
                              +{addedCount}
                            </span>
                          </div>
                        )}
                      </div>

                      {diffResult.tooLarge && (
                        <p className="rounded-lg border border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] px-3 py-2 text-xs text-[var(--status-pending-fg)]">
                          Nội dung vượt quá {MAX_DIFF_LINES} dòng mỗi phía nên
                          tự động chuyển sang chế độ Xem 2 bản gốc song song để
                          đảm bảo mượt mà.
                        </p>
                      )}

                      {effectiveMode === 'diff' ? (
                        <div className="max-h-60 overflow-y-auto rounded-lg bg-[var(--bg-primary)] py-1.5 font-mono text-xs leading-6">
                          {diffResult.lines.length === 0 ? (
                            <p className="px-3 py-2 text-[var(--text-muted)]">
                              (Cả hai bản đều có nội dung trống)
                            </p>
                          ) : (
                            diffResult.lines.map((line, index) => {
                              const prefix =
                                line.type === 'removed'
                                  ? '-'
                                  : line.type === 'added'
                                    ? '+'
                                    : ' ';
                              const rowClass =
                                line.type === 'removed'
                                  ? 'bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]'
                                  : line.type === 'added'
                                    ? 'bg-[var(--diff-add-bg)] text-[var(--diff-add-fg)]'
                                    : 'text-[var(--text-muted)]';

                              return (
                                <div
                                  key={index}
                                  data-diff-type={line.type}
                                  className={`flex items-start gap-2 px-3 py-0.5 ${rowClass}`}
                                >
                                  <span
                                    aria-hidden="true"
                                    className="w-4 shrink-0 select-none text-center font-semibold tabular-nums"
                                  >
                                    {prefix}
                                  </span>
                                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                                    {line.text.length > 0 ? line.text : '\u00A0'}
                                  </span>
                                </div>
                              );
                            })
                          )}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--bg-primary)] p-3 font-mono text-xs leading-6 text-[var(--text-normal)]">
                            {conflict.localSnapshot.content || '(Nội dung trống)'}
                          </pre>
                          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--bg-primary)] p-3 font-mono text-xs leading-6 text-[var(--text-normal)]">
                            {conflict.remoteSnapshot.content ||
                              '(Nội dung trống)'}
                          </pre>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => {
                            void handleResolveClick(conflict.id, 'keep-local');
                          }}
                          className="btn-interactive inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3.5 py-2 text-xs font-semibold text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                        >
                          Giữ bản máy này
                        </button>
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => {
                            void handleResolveClick(conflict.id, 'keep-remote');
                          }}
                          className="btn-interactive inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--status-mailbox-border)] bg-[var(--status-mailbox-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--status-mailbox-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                        >
                          Lấy bản thiết bị kia
                        </button>
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => {
                            void handleResolveClick(conflict.id, 'keep-both');
                          }}
                          className="btn-interactive inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--accent-solid)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                        >
                          Giữ cả hai bản
                        </button>
                      </div>
                    </section>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
