import { useEffect, useState, type FormEvent } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Columns2,
  Eye,
  Folder,
  HardDrive,
  Hash,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { FolderRecord, NoteRecord, SyncStatus } from '../types/index';

export type EditorMode = 'edit' | 'split' | 'preview';

export interface MarkdownEditorProps {
  note: NoteRecord | null;
  folders: FolderRecord[];
  onChange: (
    noteId: string,
    patch: Partial<Pick<NoteRecord, 'folderId' | 'title' | 'content' | 'tags'>>
  ) => void;
  onDelete: (noteId: string) => void;
  onBackMobile?: () => void;
  onOpenSyncConflict?: (noteId: string) => void;
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mb-4 mt-2 border-b border-slate-200 pb-2 text-2xl font-bold tracking-tight text-slate-900">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-3 mt-5 text-xl font-semibold text-slate-900">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-2 mt-4 text-lg font-semibold text-slate-800">
      {children}
    </h3>
  ),
  p: ({ children }) => (
    <p className="mb-3 leading-7 text-slate-800">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="mb-3 list-disc space-y-1 pl-6 text-slate-800">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-3 list-decimal space-y-1 pl-6 text-slate-800">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="mb-3 border-l-4 border-slate-300 bg-slate-50 px-4 py-2 italic text-slate-700">
      {children}
    </blockquote>
  ),
  code: ({ className, children }) => {
    const isBlock = Boolean(className);
    if (isBlock) {
      return (
        <code className="block overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-sm text-slate-100">
          {children}
        </code>
      );
    }
    return (
      <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-sm text-slate-900">
        {children}
      </code>
    );
  },
  pre: ({ children }) => <pre className="mb-3">{children}</pre>,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
    >
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="mb-3 overflow-x-auto">
      <table className="min-w-full border-collapse border border-slate-200 text-sm">
        {children}
      </table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-slate-200 bg-slate-100 px-3 py-1.5 text-left font-semibold text-slate-900">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-slate-200 px-3 py-1.5 text-slate-800">
      {children}
    </td>
  ),
  hr: () => <hr className="my-4 border-slate-200" />,
};

const MODE_OPTIONS: Array<{
  mode: EditorMode;
  label: string;
  Icon: typeof Pencil;
}> = [
  { mode: 'edit', label: 'Sửa', Icon: Pencil },
  { mode: 'split', label: 'Chia đôi', Icon: Columns2 },
  { mode: 'preview', label: 'Xem trước', Icon: Eye },
];

function NoteSyncBadge({
  syncStatus,
  noteId,
  onOpenSyncConflict,
}: {
  syncStatus: SyncStatus;
  noteId: string;
  onOpenSyncConflict?: (noteId: string) => void;
}) {
  if (syncStatus === 'conflict') {
    return (
      <button
        type="button"
        onClick={() => onOpenSyncConflict?.(noteId)}
        className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100"
      >
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Xung đột phiên bản</span>
      </button>
    );
  }

  if (syncStatus === 'synced') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Đã đồng bộ</span>
      </span>
    );
  }

  if (syncStatus === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-800">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Đang chờ đồng bộ</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">
      <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Cục bộ</span>
    </span>
  );
}

export function MarkdownEditor({
  note,
  folders,
  onChange,
  onDelete,
  onBackMobile,
  onOpenSyncConflict,
}: MarkdownEditorProps) {
  const [mode, setMode] = useState<EditorMode>('edit');
  const [tagDraft, setTagDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setTagDraft('');
    setConfirmDelete(false);
  }, [note?.id]);

  if (!note) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-slate-50/60 p-8 text-center">
        <p className="text-base font-semibold text-slate-800">
          Chọn một ghi chú để xem hoặc chỉnh sửa
        </p>
        <p className="mt-1 max-w-sm text-sm text-slate-600">
          Mọi thay đổi được lưu cục bộ trên IndexedDB và sẵn sàng đồng bộ P2P
          khi thiết bị ghép đôi.
        </p>
      </div>
    );
  }

  const activeFolders = folders.filter((folder) => folder.deletedAt === null);
  const selectedFolderValue = activeFolders.some(
    (folder) => folder.id === note.folderId
  )
    ? (note.folderId ?? '')
    : '';

  const handleAddTag = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = tagDraft.trim().replace(/^#+/, '');
    if (!cleaned) {
      setTagDraft('');
      return;
    }
    if (!note.tags.includes(cleaned)) {
      onChange(note.id, { tags: [...note.tags, cleaned] });
    }
    setTagDraft('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    onChange(note.id, {
      tags: note.tags.filter((tag) => tag !== tagToRemove),
    });
  };

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5 sm:px-5">
        <div className="flex items-center gap-2">
          {onBackMobile && (
            <button
              type="button"
              onClick={onBackMobile}
              aria-label="Quay lại danh sách"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 md:hidden"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Danh sách</span>
            </button>
          )}

          <div
            role="group"
            aria-label="Chế độ trình soạn thảo"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5"
          >
            {MODE_OPTIONS.map(({ mode: itemMode, label, Icon }) => (
              <button
                key={itemMode}
                type="button"
                aria-pressed={mode === itemMode}
                onClick={() => setMode(itemMode)}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors sm:text-sm ${
                  mode === itemMode
                    ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <NoteSyncBadge
            syncStatus={note.syncStatus}
            noteId={note.id}
            onOpenSyncConflict={onOpenSyncConflict}
          />

          {confirmDelete ? (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1">
              <span className="text-xs font-medium text-rose-900">
                Xóa ghi chú?
              </span>
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(false);
                  onDelete(note.id);
                }}
                className="rounded bg-rose-600 px-2 py-0.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Xác nhận
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="Xóa ghi chú"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 transition-colors hover:border-rose-200 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Xóa ghi chú</span>
            </button>
          )}
        </div>
      </div>

      <div className="space-y-3 border-b border-slate-200 bg-slate-50/50 px-4 py-3 sm:px-6">
        <input
          type="text"
          value={note.title}
          onChange={(event) =>
            onChange(note.id, { title: event.target.value })
          }
          placeholder="Tiêu đề ghi chú..."
          aria-label="Tiêu đề ghi chú"
          className="w-full bg-transparent text-xl font-bold tracking-tight text-slate-900 placeholder:text-slate-400 focus:outline-none sm:text-2xl"
        />

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Folder className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <select
              aria-label="Thư mục"
              value={selectedFolderValue}
              onChange={(event) =>
                onChange(note.id, {
                  folderId: event.target.value || null,
                })
              }
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-slate-500 focus:outline-none"
            >
              <option value="">Không có thư mục</option>
              {activeFolders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {note.tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700"
              >
                <Hash className="h-3 w-3 text-slate-400" aria-hidden="true" />
                <span>{tag}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveTag(tag)}
                  aria-label={`Xóa thẻ ${tag}`}
                  className="ml-0.5 rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}

            <form onSubmit={handleAddTag} className="inline-flex items-center gap-1">
              <input
                type="text"
                value={tagDraft}
                onChange={(event) => setTagDraft(event.target.value)}
                placeholder="Thêm #tag..."
                aria-label="Thêm thẻ"
                className="w-28 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Gắn thẻ"
                className="inline-flex items-center rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
      </div>

      <div
        className={`min-h-0 flex-1 overflow-hidden ${
          mode === 'split'
            ? 'grid grid-cols-1 grid-rows-2 lg:grid-cols-2 lg:grid-rows-1'
            : 'flex flex-col'
        }`}
      >
        {(mode === 'edit' || mode === 'split') && (
          <div
            className={`flex min-h-0 flex-1 flex-col ${
              mode === 'split'
                ? 'border-b border-slate-200 lg:border-b-0 lg:border-r'
                : ''
            }`}
          >
            <textarea
              value={note.content}
              onChange={(event) =>
                onChange(note.id, { content: event.target.value })
              }
              placeholder="Viết ghi chú bằng Markdown... Hỗ trợ #tag và [[liên kết ghi chú]]."
              aria-label="Nội dung Markdown"
              className={`h-full w-full flex-1 resize-none bg-white p-4 font-mono text-sm leading-6 text-slate-900 placeholder:text-slate-400 focus:outline-none sm:p-6 ${
                mode === 'split' ? 'min-h-0' : 'min-h-[280px]'
              }`}
            />
          </div>
        )}

        {(mode === 'preview' || mode === 'split') && (
          <div className="min-h-0 flex-1 overflow-y-auto bg-white p-4 sm:p-6">
            {note.content.trim().length > 0 ? (
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={MARKDOWN_COMPONENTS}
              >
                {note.content}
              </ReactMarkdown>
            ) : (
              <p className="text-sm italic text-slate-400">
                Chưa có nội dung để xem trước.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
