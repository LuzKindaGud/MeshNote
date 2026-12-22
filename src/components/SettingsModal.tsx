import {
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Info,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  deviceName: string;
  customGeminiKey: string | null;
  onSaveSettings: (settings: {
    deviceName: string;
    customGeminiKey: string | null;
  }) => void | Promise<unknown>;
  onExportJson: () => void | Promise<unknown>;
  onImportJson: (jsonText: string) => void | Promise<unknown>;
  onSeedSampleNotes: () => void | number | Promise<unknown>;
  onResetWorkspace?: () => void | Promise<unknown>;
  isSeeding?: boolean;
}

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () =>
      reject(reader.error ?? new Error('Không thể đọc tệp JSON.'));
    reader.readAsText(file);
  });
}

export function SettingsModal({
  isOpen,
  onClose,
  deviceName,
  customGeminiKey,
  onSaveSettings,
  onExportJson,
  onImportJson,
  onSeedSampleNotes,
  onResetWorkspace,
  isSeeding = false,
}: SettingsModalProps) {
  const [draftDeviceName, setDraftDeviceName] = useState(deviceName);
  const [draftGeminiKey, setDraftGeminiKey] = useState(customGeminiKey ?? '');
  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [internalSeeding, setInternalSeeding] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraftDeviceName(deviceName);
      setDraftGeminiKey(customGeminiKey ?? '');
      setFeedback(null);
      setConfirmReset(false);
    }
  }, [isOpen, deviceName, customGeminiKey]);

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

  const seedingBusy = isSeeding || internalSeeding;

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = draftDeviceName.trim();
    if (!trimmedName) {
      setFeedback({
        type: 'error',
        message: 'Tên thiết bị không được để trống.',
      });
      return;
    }

    const trimmedKey = draftGeminiKey.trim();
    setIsSaving(true);
    setFeedback(null);
    try {
      await onSaveSettings({
        deviceName: trimmedName,
        customGeminiKey: trimmedKey.length > 0 ? trimmedKey : null,
      });
      setFeedback({
        type: 'success',
        message: 'Đã lưu cài đặt thiết bị.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Không thể lưu cài đặt.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleFileImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    setFeedback(null);
    try {
      const text = await readFileAsText(file);
      await onImportJson(text);
      setFeedback({
        type: 'success',
        message: 'Đã nhập dữ liệu JSON thành công.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Tệp JSON sao lưu không hợp lệ.',
      });
    }
  };

  const handleSeedClick = async () => {
    if (seedingBusy) {
      return;
    }
    setInternalSeeding(true);
    setFeedback(null);
    try {
      const createdCount = await onSeedSampleNotes();
      if (createdCount === 0) {
        setFeedback({
          type: 'info',
          message:
            'Đã có sẵn ghi chú trong không gian làm việc nên không tạo thêm ghi chú mẫu.',
        });
      } else {
        const countLabel =
          typeof createdCount === 'number' && createdCount > 0
            ? createdCount
            : 5;
        setFeedback({
          type: 'success',
          message: `Đã tạo ${countLabel} ghi chú mẫu.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Không thể tạo ghi chú mẫu.',
      });
    } finally {
      setInternalSeeding(false);
    }
  };

  const feedbackStyleClasses =
    feedback?.type === 'success'
      ? 'border-[var(--status-synced-border)] bg-[var(--status-synced-bg)] text-[var(--status-synced-fg)]'
      : feedback?.type === 'info'
        ? 'border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] text-[var(--status-pending-fg)]'
        : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]';

  return (
    <div
      className="animate-scrim-in fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-scrim)] p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        className="animate-modal-in flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-normal)] shadow-[var(--shadow-modal)]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Settings
              className="h-5 w-5 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <h2
              id="settings-modal-title"
              className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-normal)]"
            >
              Cài đặt MeshNote
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt"
            className="btn-press inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[34px] md:min-w-[34px]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
          {feedback && (
            <div
              role="status"
              className={`animate-view-in flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${feedbackStyleClasses}`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2
                  className="h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              ) : feedback.type === 'info' ? (
                <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label
                htmlFor="settings-device-name"
                className="mb-1.5 block text-sm font-semibold text-[var(--text-normal)]"
              >
                Tên thiết bị
              </label>
              <input
                id="settings-device-name"
                type="text"
                value={draftDeviceName}
                onChange={(event) => setDraftDeviceName(event.target.value)}
                placeholder="Ví dụ: Laptop-VKU"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2 text-sm text-[var(--text-normal)] placeholder:text-[var(--text-faint)] transition-colors duration-150 focus:border-[var(--accent)] focus:bg-[var(--bg-primary)] focus:ring-2 focus:ring-[var(--accent)]/30"
              />
            </div>

            <div>
              <label
                htmlFor="settings-gemini-key"
                className="mb-1.5 block text-sm font-semibold text-[var(--text-normal)]"
              >
                Gemini API Key (tùy chọn)
              </label>
              <div className="relative flex items-center">
                <input
                  id="settings-gemini-key"
                  type={showKey ? 'text' : 'password'}
                  value={draftGeminiKey}
                  onChange={(event) => setDraftGeminiKey(event.target.value)}
                  placeholder="AIza..."
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] py-2 pl-3 pr-11 text-sm text-[var(--text-normal)] placeholder:text-[var(--text-faint)] transition-colors duration-150 focus:border-[var(--accent)] focus:bg-[var(--bg-primary)] focus:ring-2 focus:ring-[var(--accent)]/30"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? 'Ẩn API Key' : 'Hiện API Key'}
                  className="btn-press absolute right-1.5 inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)]"
                >
                  {showKey ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                Chỉ lưu cục bộ trên trình duyệt. Nếu để trống, đồ thị tri thức
                dùng proxy mặc định hoặc bộ phân tích offline.
              </p>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSaving}
                className="btn-interactive min-h-[44px] rounded-lg bg-[var(--accent-solid)] px-4 py-2 text-sm font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[38px]"
              >
                {isSaving ? 'Đang lưu...' : 'Lưu cài đặt'}
              </button>
            </div>
          </form>

          <div className="border-t border-[var(--border-subtle)] pt-4">
            <h3 className="text-sm font-semibold text-[var(--text-normal)]">
              Sao lưu &amp; Dữ liệu mẫu
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
              Xuất hoặc khôi phục toàn bộ thư mục và ghi chú dưới dạng tệp JSON.
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void onExportJson();
                }}
                className="btn-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-semibold text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] md:min-h-[36px]"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Xuất JSON</span>
              </button>

              <label className="btn-interactive inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-semibold text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] md:min-h-[36px]">
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Nhập JSON</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileImport}
                  className="sr-only"
                />
              </label>

              <button
                type="button"
                disabled={seedingBusy}
                aria-label="Tạo 5 ghi chú mẫu"
                onClick={handleSeedClick}
                className="btn-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-secondary)] px-3 py-2 text-xs font-semibold text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>
                  {seedingBusy ? 'Đang tạo ghi chú mẫu...' : 'Tạo 5 ghi chú mẫu'}
                </span>
              </button>
            </div>
          </div>

          {onResetWorkspace && (
            <div className="border-t border-[var(--border-subtle)] pt-4">
              <h3 className="text-sm font-semibold text-[var(--text-normal)]">
                Bảo mật &amp; Đặt lại thiết bị
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                Xóa toàn bộ ghi chú, thư mục, liên kết ghép nối và danh sách
                thiết bị tin cậy trên trình duyệt này để bắt đầu lại từ trống.
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="btn-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--status-danger-fg)] hover:opacity-90 md:min-h-[36px]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Đặt lại về trống (0 ghi chú)</span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isResetting}
                      onClick={() => {
                        setIsResetting(true);
                        setFeedback(null);
                        void Promise.resolve(onResetWorkspace())
                          .then(() => {
                            setConfirmReset(false);
                            setFeedback({
                              type: 'success',
                              message:
                                'Đã đặt lại thiết bị về trạng thái trống (0 ghi chú).',
                            });
                          })
                          .catch((err) => {
                            setFeedback({
                              type: 'error',
                              message:
                                err instanceof Error
                                  ? err.message
                                  : 'Không thể đặt lại thiết bị.',
                            });
                          })
                          .finally(() => setIsResetting(false));
                      }}
                      className="btn-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--status-danger-solid)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--status-danger-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {isResetting
                          ? 'Đang đặt lại...'
                          : 'Xác nhận xóa sạch máy này'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isResetting}
                      onClick={() => setConfirmReset(false)}
                      className="btn-interactive inline-flex min-h-[44px] items-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-medium text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                    >
                      Hủy
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
