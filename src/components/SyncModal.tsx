import { useEffect, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  HardDrive,
  Inbox,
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

export type SyncModalTab = 'pair' | 'logs' | 'conflicts';

export interface SyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  syncState: SyncCoordinatorState;
  conflicts: ConflictRecord[];
  onCreatePair: () => void | Promise<unknown>;
  onJoinPair: (code: string) => void | Promise<unknown>;
  onUnpair: () => void | Promise<unknown>;
  onSyncNow: () => void | Promise<unknown>;
  onResolveConflict: (
    conflictId: string,
    resolution: ConflictResolution
  ) => void | Promise<unknown>;
  initialTab?: SyncModalTab;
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
        classes: 'border-emerald-200 bg-emerald-50 text-emerald-800',
        Icon: Wifi,
      };
    case 'mailbox':
      return {
        label: 'Hộp thư E2EE (AES-256-GCM)',
        classes: 'border-indigo-200 bg-indigo-50 text-indigo-800',
        Icon: Inbox,
      };
    case 'waiting':
      return {
        label: 'Đang chờ thiết bị kia (Signaling)',
        classes: 'border-sky-200 bg-sky-50 text-sky-800',
        Icon: Radio,
      };
    case 'offline':
      return {
        label: 'Đang ngoại tuyến (Offline)',
        classes: 'border-slate-300 bg-slate-100 text-slate-700',
        Icon: WifiOff,
      };
    case 'local':
    default:
      return {
        label: 'Chế độ Cục bộ (Chưa ghép nối)',
        classes: 'border-slate-200 bg-slate-50 text-slate-700',
        Icon: HardDrive,
      };
  }
}

function getLogLevelClasses(level: ProtocolLogEntry['level']): string {
  switch (level) {
    case 'webrtc':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'mailbox':
      return 'border-indigo-200 bg-indigo-50 text-indigo-800';
    case 'warn':
      return 'border-amber-200 bg-amber-50 text-amber-900';
    case 'error':
      return 'border-rose-200 bg-rose-50 text-rose-800';
    case 'info':
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700';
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
  onCreatePair,
  onJoinPair,
  onUnpair,
  onSyncNow,
  onResolveConflict,
  initialTab = 'pair',
}: SyncModalProps) {
  const [activeTab, setActiveTab] = useState<SyncModalTab>(initialTab);
  const [joinCode, setJoinCode] = useState('');
  const [showCode, setShowCode] = useState(true);
  const [copiedType, setCopiedType] = useState<'code' | 'url' | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
      setTimeout(() => setCopiedType(null), 2000);
    } catch {
      // Clipboard may be unavailable in non-HTTPS or test environments
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-3 sm:p-4"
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
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-slate-800" aria-hidden="true" />
            <h2
              id="sync-modal-title"
              className="text-base font-bold text-slate-900 sm:text-lg"
            >
              Đồng bộ P2P &amp; Hộp thư E2EE
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${modeInfo.classes}`}
            >
              <ModeIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{modeInfo.label}</span>
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng đồng bộ"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <nav
          role="tablist"
          aria-label="Tùy chọn đồng bộ"
          className="flex border-b border-slate-200 bg-slate-50 px-4 sm:px-6"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pair'}
            onClick={() => setActiveTab('pair')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
              activeTab === 'pair'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Link2 className="h-4 w-4" aria-hidden="true" />
            <span>Ghép nối &amp; QR</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'logs'}
            onClick={() => setActiveTab('logs')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
              activeTab === 'logs'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <ScrollText className="h-4 w-4" aria-hidden="true" />
            <span>Nhật ký mạng</span>
            {syncState.logs.length > 0 && (
              <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">
                {syncState.logs.length}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'conflicts'}
            onClick={() => setActiveTab('conflicts')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
              activeTab === 'conflicts'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>Xử lý xung đột</span>
            {conflicts.length > 0 && (
              <span className="rounded-full bg-amber-200 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">
                {conflicts.length}
              </span>
            )}
          </button>
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {errorMessage && (
            <div
              role="alert"
              className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {activeTab === 'pair' && (
            <div className="space-y-5">
              {!syncState.pairing ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Thiết bị thứ 1 — Tạo phòng mới
                      </h3>
                      <p className="mt-1 text-xs leading-5 text-slate-600">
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
                      className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Link2 className="h-4 w-4" aria-hidden="true" />
                      <span>Tạo mã ghép nối &amp; QR</span>
                    </button>
                  </div>

                  <form
                    onSubmit={handleJoinSubmit}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4"
                  >
                    <div>
                      <label
                        htmlFor="sync-join-code"
                        className="block text-sm font-bold text-slate-900"
                      >
                        Mã ghép nối
                      </label>
                      <p className="mt-1 text-xs leading-5 text-slate-600">
                        Nhập mã 10 ký tự từ thiết bị kia để tham gia cùng phòng
                        đồng bộ E2EE.
                      </p>
                      <input
                        id="sync-join-code"
                        type="text"
                        value={joinCode}
                        onChange={(event) => setJoinCode(event.target.value)}
                        placeholder="Ví dụ: A3K9M-2P7QX"
                        className="mt-3 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm uppercase tracking-wider text-slate-900 placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isBusy}
                      className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
                    >
                      <span>Tham gia</span>
                    </button>
                  </form>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-[auto_1fr]">
                  <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-4">
                    {pairingUrl ? (
                      <QRCodeSVG
                        value={pairingUrl}
                        size={176}
                        level="M"
                        marginSize={2}
                        title={`Mã QR ghép nối ${syncState.pairing.pairingCode}`}
                      />
                    ) : null}
                    <p className="mt-2 max-w-[200px] break-all text-center font-mono text-[11px] text-slate-500">
                      {showCode ? pairingUrl : maskedPairingUrl}
                    </p>
                  </div>

                  <div className="flex flex-col justify-between space-y-4">
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Mã ghép nối hiện tại
                        </span>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setShowCode((prev) => !prev)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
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
                              void handleCopyText(pairingUrl, 'url');
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            {copiedType === 'url' ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                                <span>Đã chép link</span>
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

                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-center font-mono text-lg font-bold tracking-widest text-slate-900">
                        {showCode ? syncState.pairing.pairingCode : '•••••-•••••'}
                      </div>

                      <div className="space-y-1 text-xs text-slate-700">
                        <p>
                          <span className="font-semibold">Thiết bị đối tác:</span>{' '}
                          {syncState.peerOnline
                            ? `Đang trực tuyến (${syncState.peerName ?? 'Thiết bị kia'})`
                            : 'Chưa thấy trực tuyến (tự dùng Hộp thư E2EE khi ngoại tuyến hoặc NAT chặn sau 8 giây)'}
                        </p>
                        {syncState.lastSyncAt && (
                          <p>
                            <span className="font-semibold">Đồng bộ gần nhất:</span>{' '}
                            {formatTimeOnly(syncState.lastSyncAt)}
                          </p>
                        )}
                      </div>

                      {syncState.mode === 'local' && (
                        <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                          Chưa cấu hình biến môi trường Supabase
                          (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) nên ứng
                          dụng đang chạy độc lập cục bộ.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy || syncState.isSyncing}
                        onClick={() => {
                          void handleSyncNowClick();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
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
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50"
                      >
                        <Link2Off className="h-4 w-4" aria-hidden="true" />
                        <span>Ngắt ghép nối</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-5 text-slate-600">
                <span className="font-semibold text-slate-800">
                  Bảo mật E2EE:
                </span>{' '}
                Liên kết QR dùng hash fragment <code>#pair=XXXXX-XXXXX</code> để
                trình duyệt không gửi mã phòng lên log máy chủ. Khóa AES-256-GCM
                và <code>roomHash</code> được dẫn xuất hoàn toàn cục bộ bằng Web
                Crypto.
              </div>
            </div>
          )}

          {activeTab === 'logs' && (
            <div className="space-y-2">
              {syncState.logs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    Chưa có nhật ký mạng nào.
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Các mốc Signaling Presence, SDP Offer/Answer, ICE Candidate,
                    DataChannel và Hộp thư E2EE sẽ hiển thị tại đây theo thời
                    gian thực.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {syncState.logs.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-start gap-2 px-3 py-2.5 text-xs sm:flex-nowrap"
                    >
                      <span className="shrink-0 font-mono text-[11px] text-slate-500">
                        {formatTimeOnly(entry.timestamp)}
                      </span>
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${getLogLevelClasses(
                          entry.level
                        )}`}
                      >
                        {entry.tag}
                      </span>
                      <span className="min-w-0 flex-1 leading-5 text-slate-800">
                        {entry.message}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'conflicts' && (
            <div className="space-y-4">
              {conflicts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    Không có xung đột dữ liệu nào.
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Khi hai thiết bị chỉnh sửa cùng một ghi chú ngoại tuyến
                    theo hai nhánh khác nhau, bản so sánh song song sẽ xuất hiện
                    tại đây.
                  </p>
                </div>
              ) : (
                conflicts.map((conflict) => {
                  const isResolving = resolvingId === conflict.id;
                  const noteHeading =
                    conflict.localSnapshot.title.trim() ||
                    conflict.remoteSnapshot.title.trim() ||
                    'Ghi chú không tiêu đề';

                  return (
                    <section
                      key={conflict.id}
                      aria-label={`Xung đột ${noteHeading}`}
                      className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <AlertTriangle
                            className="h-4 w-4 text-amber-600"
                            aria-hidden="true"
                          />
                          <h3 className="text-sm font-bold text-slate-900">
                            {noteHeading}
                          </h3>
                        </div>
                        <span className="text-xs text-slate-600">
                          Phát hiện lúc {formatDateTime(conflict.detectedAt)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div className="rounded-lg border border-slate-200 bg-white p-3">
                          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                            <span className="text-xs font-bold uppercase tracking-wide text-sky-800">
                              Bản máy này
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {formatDateTime(conflict.localSnapshot.updatedAt)}
                            </span>
                          </div>
                          <p className="mt-2 text-sm font-semibold text-slate-900">
                            {conflict.localSnapshot.title.trim() ||
                              'Không tiêu đề'}
                          </p>
                          {conflict.localSnapshot.deletedAt !== null && (
                            <span className="mt-1 inline-block rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-semibold text-rose-800">
                              Đã xóa mềm trên máy này
                            </span>
                          )}
                          <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded bg-slate-50 p-2 font-mono text-xs text-slate-700">
                            {conflict.localSnapshot.content || '(Nội dung trống)'}
                          </pre>
                          <p className="mt-2 text-[11px] text-slate-500">
                            Thiết bị: {conflict.localSnapshot.updatedBy}
                          </p>
                        </div>

                        <div className="rounded-lg border border-slate-200 bg-white p-3">
                          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                            <span className="text-xs font-bold uppercase tracking-wide text-indigo-800">
                              Bản thiết bị kia ({conflict.remoteDeviceName})
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {formatDateTime(conflict.remoteSnapshot.updatedAt)}
                            </span>
                          </div>
                          <p className="mt-2 text-sm font-semibold text-slate-900">
                            {conflict.remoteSnapshot.title.trim() ||
                              'Không tiêu đề'}
                          </p>
                          {conflict.remoteSnapshot.deletedAt !== null && (
                            <span className="mt-1 inline-block rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-semibold text-rose-800">
                              Đã xóa mềm trên thiết bị kia
                            </span>
                          )}
                          <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded bg-slate-50 p-2 font-mono text-xs text-slate-700">
                            {conflict.remoteSnapshot.content || '(Nội dung trống)'}
                          </pre>
                          <p className="mt-2 text-[11px] text-slate-500">
                            Thiết bị: {conflict.remoteDeviceName} (
                            {conflict.remoteSnapshot.updatedBy})
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => {
                            void handleResolveClick(conflict.id, 'keep-local');
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                        >
                          Giữ bản máy này
                        </button>
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => {
                            void handleResolveClick(conflict.id, 'keep-remote');
                          }}
                          className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100 disabled:opacity-50"
                        >
                          Lấy bản thiết bị kia
                        </button>
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => {
                            void handleResolveClick(conflict.id, 'keep-both');
                          }}
                          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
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
