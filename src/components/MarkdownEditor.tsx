import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  Eye,
  FileText,
  Folder,
  HardDrive,
  Hash,
  Inbox,
  Link2,
  Pencil,
  Plus,
  Quote,
  Trash2,
  X,
} from 'lucide-react';
import type { FolderRecord, NoteRecord } from '../types/index';
import {
  WIKILINK_HREF_PREFIX,
  applyMarkdownFormat,
  detectWikilinkQueryAtCaret,
  extractInlineTags,
  extractWikilinkTargets,
  preprocessWikilinksForPreview,
  type MarkdownFormatAction,
  type WikilinkCaretQuery,
} from '../utils/markdownHelpers';

export type EditorMode = 'edit' | 'split' | 'preview';

export interface MarkdownEditorProps {
  note: NoteRecord | null;
  folders: FolderRecord[];
  allNotes?: NoteRecord[];
  onChange: (
    noteId: string,
    patch: Partial<Pick<NoteRecord, 'folderId' | 'title' | 'content' | 'tags'>>
  ) => void;
  onDelete: (noteId: string) => void;
  onBackMobile?: () => void;
  onOpenSyncConflict?: (noteId: string) => void;
  onSelectNote?: (noteId: string) => void;
  onOpenOrCreateWikilink?: (
    targetTitle: string,
    currentFolderId: string | null
  ) => void | Promise<unknown>;
}

const MODE_OPTIONS: Array<{
  mode: EditorMode;
  label: string;
  shortLabel: string;
  Icon: typeof Pencil;
  desktopOnly?: boolean;
}> = [
  { mode: 'edit', label: 'Sửa', shortLabel: 'Sửa', Icon: Pencil },
  {
    mode: 'split',
    label: 'Chia đôi',
    shortLabel: 'Chia đôi',
    Icon: Columns2,
    desktopOnly: true,
  },
  { mode: 'preview', label: 'Xem trước', shortLabel: 'Xem', Icon: Eye },
];

const TOOLBAR_ACTIONS: Array<{
  action: MarkdownFormatAction;
  ariaLabel: string;
  title: string;
  renderContent: () => ReactNode;
}> = [
  {
    action: 'h2',
    ariaLabel: 'Tiêu đề H2',
    title: 'Tiêu đề H2 (## )',
    renderContent: () => 'H2',
  },
  {
    action: 'bold',
    ariaLabel: 'In đậm',
    title: 'In đậm (**văn bản**)',
    renderContent: () => <span className="font-bold">B</span>,
  },
  {
    action: 'italic',
    ariaLabel: 'In nghiêng',
    title: 'In nghiêng (*văn bản*)',
    renderContent: () => <span className="italic">I</span>,
  },
  {
    action: 'checkbox',
    ariaLabel: 'Danh sách kiểm tra',
    title: 'Danh sách kiểm tra (- [ ] )',
    renderContent: () => (
      <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
    ),
  },
  {
    action: 'code',
    ariaLabel: 'Mã nguồn',
    title: 'Mã nguồn (`code`)',
    renderContent: () => <span className="font-mono text-[11px]">&lt;&gt;</span>,
  },
  {
    action: 'wikilink',
    ariaLabel: 'Liên kết ghi chú',
    title: 'Liên kết ghi chú ([[Tiêu đề]])',
    renderContent: () => <span className="font-mono text-[11px]">[[]]</span>,
  },
  {
    action: 'tag',
    ariaLabel: 'Gắn thẻ inline',
    title: 'Gắn thẻ inline (#tag)',
    renderContent: () => '#',
  },
];

const PASTEL_TAG_STYLES = [
  {
    backgroundColor: 'var(--tag-pastel-1-bg)',
    color: 'var(--tag-pastel-1-fg)',
  },
  {
    backgroundColor: 'var(--tag-pastel-2-bg)',
    color: 'var(--tag-pastel-2-fg)',
  },
  {
    backgroundColor: 'var(--tag-pastel-3-bg)',
    color: 'var(--tag-pastel-3-fg)',
  },
  {
    backgroundColor: 'var(--tag-pastel-4-bg)',
    color: 'var(--tag-pastel-4-fg)',
  },
] as const;

function getTagPastelStyle(tag: string) {
  const normalized = tag.trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return PASTEL_TAG_STYLES[hash % PASTEL_TAG_STYLES.length];
}

function formatShortDate(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
}

const CHECKBOX_CHECKMARK_STYLE = {
  backgroundImage:
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='white' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 8.5 6.5 11.5 12.5 4.5'/%3E%3C/svg%3E\")",
  backgroundPosition: 'center',
  backgroundRepeat: 'no-repeat',
  backgroundSize: '11px 11px',
} as const;

const FENCE_OPEN_REGEX = /^\s*(?:>\s*)*(`{3,}|~{3,})/;
const TASK_LIST_ITEM_REGEX = /^(\s*(?:>\s*)*[-*+][ \t]+\[)([ xX])(\])(?=[ \t]|$)/;

/**
 * Toggles the Nth (0-based) GFM task list item in a Markdown string,
 * ignoring fenced code blocks (``` / ~~~) and preserving spacing and line endings.
 */
export function toggleMarkdownChecklistItem(
  content: string,
  targetIndex: number
): string {
  if (!Number.isInteger(targetIndex) || targetIndex < 0) {
    return content;
  }

  const lines = content.split(/(\r?\n)/);
  let fenceChar: string | null = null;
  let fenceLength = 0;
  let currentIndex = 0;
  let changed = false;

  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];

    if (fenceChar !== null) {
      const closeMatch = /^\s*(?:>\s*)*(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLength
      ) {
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }

    const openMatch = FENCE_OPEN_REGEX.exec(line);
    if (openMatch) {
      fenceChar = openMatch[1][0];
      fenceLength = openMatch[1].length;
      continue;
    }

    const taskMatch = TASK_LIST_ITEM_REGEX.exec(line);
    if (!taskMatch) {
      continue;
    }

    if (currentIndex === targetIndex) {
      const nextMark = taskMatch[2] === ' ' ? 'x' : ' ';
      lines[i] =
        taskMatch[1] + nextMark + taskMatch[3] + line.slice(taskMatch[0].length);
      changed = true;
      break;
    }

    currentIndex += 1;
  }

  return changed ? lines.join('') : content;
}

function NoteSyncBadge({
  note,
  onOpenSyncConflict,
}: {
  note: NoteRecord;
  onOpenSyncConflict?: (noteId: string) => void;
}) {
  if (note.syncStatus === 'conflict') {
    return (
      <button
        type="button"
        onClick={() => onOpenSyncConflict?.(note.id)}
        aria-label="Xung đột phiên bản"
        title="Xung đột phiên bản — nhấn để xử lý"
        className="btn-press inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full border border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--status-conflict-fg)] hover:brightness-95 md:min-h-[28px]"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Xung đột phiên bản</span>
      </button>
    );
  }

  if (note.syncStatus === 'synced') {
    return (
      <span
        aria-label="Đã đồng bộ"
        title="Đã đồng bộ"
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--status-synced-border)] bg-[var(--status-synced-bg)] px-2.5 py-1 text-xs font-medium text-[var(--status-synced-fg)]"
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Đã đồng bộ</span>
      </span>
    );
  }

  if (
    note.syncStatus === 'pending' &&
    note.lastMailboxHash !== null &&
    note.lastMailboxHash === note.contentHash
  ) {
    return (
      <span
        aria-label="Đã gửi Hộp thư E2EE"
        title="Đã gửi Hộp thư E2EE"
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--status-mailbox-border)] bg-[var(--status-mailbox-bg)] px-2.5 py-1 text-xs font-medium text-[var(--status-mailbox-fg)]"
      >
        <Inbox className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Đã gửi Hộp thư E2EE</span>
      </span>
    );
  }

  if (note.syncStatus === 'pending') {
    return (
      <span
        aria-label="Đang chờ đồng bộ"
        title="Đang chờ đồng bộ"
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--status-pending-border)] bg-[var(--status-pending-bg)] px-2.5 py-1 text-xs font-medium text-[var(--status-pending-fg)]"
      >
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Đang chờ đồng bộ</span>
      </span>
    );
  }

  return (
    <span
      aria-label="Cục bộ"
      title="Cục bộ"
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)]"
    >
      <HardDrive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline">Cục bộ</span>
    </span>
  );
}

export function MarkdownEditor({
  note,
  folders,
  allNotes = [],
  onChange,
  onDelete,
  onBackMobile,
  onOpenSyncConflict,
  onSelectNote,
  onOpenOrCreateWikilink,
}: MarkdownEditorProps) {
  const [mode, setMode] = useState<EditorMode>('edit');
  const [tagDraft, setTagDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [backlinksExpanded, setBacklinksExpanded] = useState(false);
  const [previewBacklinksExpanded, setPreviewBacklinksExpanded] =
    useState(true);
  const [isLgViewport, setIsLgViewport] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1024
  );

  const [wikilinkQuery, setWikilinkQuery] =
    useState<WikilinkCaretQuery | null>(null);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(
    null
  );
  const checkboxCounterRef = useRef(0);
  const latestNoteRef = useRef<NoteRecord | null>(note);
  const onChangeRef = useRef(onChange);

  latestNoteRef.current = note;
  onChangeRef.current = onChange;

  useEffect(() => {
    setTagDraft('');
    setConfirmDelete(false);
    setBacklinksExpanded(false);
    setWikilinkQuery(null);
    setActiveSuggestionIndex(0);
  }, [note?.id]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handleResize = () => {
      setIsLgViewport(window.innerWidth >= 1024);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const pending = pendingSelectionRef.current;
    const textarea = textareaRef.current;
    if (!pending || !textarea) {
      return;
    }
    pendingSelectionRef.current = null;
    textarea.focus();
    textarea.setSelectionRange(pending.start, pending.end);
  }, [note?.content]);

  useEffect(() => {
    if (!note || typeof window === 'undefined') {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === 'e'
      ) {
        event.preventDefault();
        setMode((prev) => {
          if (isLgViewport) {
            if (prev === 'edit') return 'split';
            if (prev === 'split') return 'preview';
            return 'edit';
          }
          return prev === 'edit' ? 'preview' : 'edit';
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [note, isLgViewport]);

  const activeNotes = useMemo(
    () => allNotes.filter((candidate) => candidate.deletedAt === null),
    [allNotes]
  );

  const notesByNormalizedTitle = useMemo(() => {
    const map = new Map<string, NoteRecord>();
    for (const candidate of activeNotes) {
      const normalized = candidate.title.trim().toLowerCase();
      if (normalized && !map.has(normalized)) {
        map.set(normalized, candidate);
      }
    }
    return map;
  }, [activeNotes]);

  const wikilinkSuggestions = useMemo(() => {
    if (!note || !wikilinkQuery) {
      return [];
    }
    const needle = wikilinkQuery.query.trim().toLowerCase();
    return activeNotes
      .filter((candidate) => {
        if (candidate.id === note.id) {
          return false;
        }
        const title = candidate.title.trim();
        if (!title) {
          return false;
        }
        return needle.length === 0 || title.toLowerCase().includes(needle);
      })
      .slice(0, 6);
  }, [activeNotes, note, wikilinkQuery]);

  const clampedSuggestionIndex =
    wikilinkSuggestions.length > 0
      ? Math.min(activeSuggestionIndex, wikilinkSuggestions.length - 1)
      : 0;

  const backlinks = useMemo(() => {
    if (!note) {
      return [];
    }
    const currentTitleKey = note.title.trim().toLowerCase();
    if (!currentTitleKey) {
      return [];
    }
    return activeNotes.filter((candidate) => {
      if (candidate.id === note.id) {
        return false;
      }
      const targets = extractWikilinkTargets(candidate.content);
      return targets.some(
        (target) => target.trim().toLowerCase() === currentTitleKey
      );
    });
  }, [activeNotes, note]);

  const inlineOnlyTags = useMemo(() => {
    if (!note) {
      return [];
    }
    const manualSet = new Set(note.tags.map((tag) => tag.toLowerCase()));
    return extractInlineTags(note.content).filter(
      (tag) => !manualSet.has(tag.toLowerCase())
    );
  }, [note]);

  const previewMarkdown = useMemo(() => {
    if (!note) {
      return '';
    }
    return preprocessWikilinksForPreview(note.content);
  }, [note]);

  const handleWikilinkClick = useCallback(
    (rawEncoded: string) => {
      let targetTitle = rawEncoded;
      try {
        targetTitle = decodeURIComponent(rawEncoded);
      } catch {
        targetTitle = rawEncoded;
      }
      const trimmed = targetTitle.trim();
      if (!trimmed) {
        return;
      }
      const existing = notesByNormalizedTitle.get(trimmed.toLowerCase());
      if (existing && onSelectNote) {
        onSelectNote(existing.id);
        return;
      }
      if (onOpenOrCreateWikilink) {
        void onOpenOrCreateWikilink(trimmed, note?.folderId ?? null);
      }
    },
    [note?.folderId, notesByNormalizedTitle, onOpenOrCreateWikilink, onSelectNote]
  );

  const markdownComponents = useMemo<Components>(
    () => ({
      h1: ({ children }) => (
        <h1 className="mb-3 mt-2 border-b border-[var(--border-subtle)] pb-2 text-[1.375rem] font-bold leading-[1.3] tracking-[-0.02em] text-[var(--text-normal)] sm:text-2xl">
          {children}
        </h1>
      ),
      h2: ({ children }) => (
        <h2 className="mb-2.5 mt-6 text-lg font-semibold leading-[1.35] tracking-[-0.015em] text-[var(--text-normal)]">
          {children}
        </h2>
      ),
      h3: ({ children }) => (
        <h3 className="mb-2 mt-5 text-base font-semibold leading-[1.4] tracking-[-0.01em] text-[var(--text-normal)]">
          {children}
        </h3>
      ),
      p: ({ children }) => (
        <p className="mb-3.5 text-[0.9375rem] leading-[1.7] text-[var(--text-normal)]">
          {children}
        </p>
      ),
      ul: ({ className, children }) => {
        const isTaskList = Boolean(className?.includes('contains-task-list'));
        return (
          <ul
            className={
              isTaskList
                ? 'mb-4 list-none space-y-2 pl-0 text-[0.9375rem] text-[var(--text-normal)]'
                : 'mb-3.5 list-disc space-y-1.5 pl-6 text-[0.9375rem] text-[var(--text-normal)]'
            }
          >
            {children}
          </ul>
        );
      },
      ol: ({ children }) => (
        <ol className="mb-3.5 list-decimal space-y-1.5 pl-6 text-[0.9375rem] text-[var(--text-normal)]">
          {children}
        </ol>
      ),
      li: ({ className, children }) => {
        const isTaskItem = Boolean(className?.includes('task-list-item'));
        if (isTaskItem) {
          return (
            <li className="flex flex-wrap items-start gap-x-2.5 gap-y-1 leading-[1.6] transition-colors duration-150 [&:has(>input:checked)]:text-[var(--text-muted)] [&:has(>input:checked)]:line-through [&:has(>input:checked)]:decoration-[var(--text-faint)] [&:has(>p>input:checked)]:text-[var(--text-muted)] [&:has(>p>input:checked)]:line-through [&:has(>p>input:checked)]:decoration-[var(--text-faint)] [&>p]:mb-0 [&>p]:flex [&>p]:items-start [&>p]:gap-2.5 [&>ul]:w-full [&>ul]:pl-7">
              {children}
            </li>
          );
        }
        return <li className="leading-[1.65]">{children}</li>;
      },
      input: ({ type, checked }) => {
        if (type !== 'checkbox') {
          return <input type={type} defaultChecked={checked} />;
        }
        const itemIndex = checkboxCounterRef.current;
        checkboxCounterRef.current += 1;
        const isChecked = Boolean(checked);
        return (
          <input
            type="checkbox"
            checked={isChecked}
            onChange={() => {
              const currentNote = latestNoteRef.current;
              if (!currentNote) {
                return;
              }
              const nextContent = toggleMarkdownChecklistItem(
                currentNote.content,
                itemIndex
              );
              if (nextContent !== currentNote.content) {
                onChangeRef.current(currentNote.id, { content: nextContent });
              }
            }}
            aria-label={
              isChecked
                ? 'Bỏ đánh dấu công việc'
                : 'Đánh dấu hoàn thành công việc'
            }
            style={isChecked ? CHECKBOX_CHECKMARK_STYLE : undefined}
            className="btn-press mt-[0.2rem] h-[18px] w-[18px] shrink-0 cursor-pointer appearance-none rounded-[6px] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-primary)] transition-all duration-150 hover:border-[var(--accent)] checked:border-[var(--accent-solid)] checked:bg-[var(--accent-solid)] checked:hover:border-[var(--accent-solid-hover)] checked:hover:bg-[var(--accent-solid-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          />
        );
      },
      blockquote: ({ children }) => (
        <blockquote className="mb-4 rounded-r-xl border-l-[3px] border-[var(--accent)] bg-[var(--accent-subtle)]/45 px-4 py-3 italic text-[var(--text-normal)]/90 [&>p:last-child]:mb-0">
          {children}
        </blockquote>
      ),
      code: ({ className, children }) => {
        const isBlock = Boolean(className);
        if (isBlock) {
          return (
            <code className="block overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3.5 font-mono text-[0.8125rem] leading-relaxed text-[var(--text-normal)]">
              {children}
            </code>
          );
        }
        return (
          <code className="rounded bg-[var(--bg-tertiary)] px-1.5 py-0.5 font-mono text-[0.8125rem] text-[var(--text-normal)]">
            {children}
          </code>
        );
      },
      pre: ({ children }) => <pre className="mb-3.5">{children}</pre>,
      a: ({ href, children }) => {
        if (href && href.startsWith(WIKILINK_HREF_PREFIX)) {
          const encodedTarget = href.slice(WIKILINK_HREF_PREFIX.length);
          let decodedTarget = encodedTarget;
          try {
            decodedTarget = decodeURIComponent(encodedTarget);
          } catch {
            decodedTarget = encodedTarget;
          }
          const exists = notesByNormalizedTitle.has(
            decodedTarget.trim().toLowerCase()
          );

          return (
            <a
              href={href}
              onClick={(event) => {
                event.preventDefault();
                handleWikilinkClick(encodedTarget);
              }}
              title={
                exists
                  ? `Mở ghi chú "${decodedTarget}"`
                  : `Tạo ghi chú mới "${decodedTarget}"`
              }
              className={
                exists
                  ? 'cursor-pointer font-medium text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-[3px] transition-colors duration-150 hover:text-[var(--accent-hover)]'
                  : 'cursor-pointer border-b border-dashed border-[var(--accent)]/60 font-medium text-[var(--accent)]/85 no-underline transition-colors duration-150 hover:text-[var(--accent)]'
              }
            >
              {children}
            </a>
          );
        }

        return (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-[3px] transition-colors duration-150 hover:text-[var(--accent-hover)]"
          >
            {children}
          </a>
        );
      },
      table: ({ children }) => (
        <div className="mb-4 overflow-x-auto">
          <table className="min-w-full border-collapse border border-[var(--border-subtle)] text-sm">
            {children}
          </table>
        </div>
      ),
      th: ({ children }) => (
        <th className="border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5 text-left font-semibold text-[var(--text-normal)]">
          {children}
        </th>
      ),
      td: ({ children }) => (
        <td className="border border-[var(--border-subtle)] px-3 py-1.5 text-[var(--text-normal)]">
          {children}
        </td>
      ),
      hr: () => <hr className="my-5 border-[var(--border-subtle)]" />,
    }),
    [handleWikilinkClick, notesByNormalizedTitle]
  );

  if (!note) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[var(--bg-primary)] p-8 text-center">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--bg-secondary)] text-[var(--text-faint)]">
          <FileText className="h-5 w-5" aria-hidden="true" />
        </div>
        <p className="text-base font-semibold text-[var(--text-normal)]">
          Chọn một ghi chú để xem hoặc chỉnh sửa
        </p>
        <p className="mt-1 max-w-sm text-sm text-[var(--text-muted)]">
          Mọi thay đổi được lưu cục bộ trên IndexedDB và sẵn sàng đồng bộ P2P
          khi thiết bị ghép đôi.
        </p>
      </div>
    );
  }

  const effectiveMode: EditorMode =
    mode === 'split' && !isLgViewport ? 'edit' : mode;

  const activeFolders = folders.filter((folder) => folder.deletedAt === null);
  const selectedFolderObj = activeFolders.find(
    (folder) => folder.id === note.folderId
  );
  const selectedFolderValue = selectedFolderObj ? selectedFolderObj.id : '';
  const formattedUpdatedDate = formatShortDate(note.updatedAt);

  const handleQuickBlockInsert = (prefix: '## ' | '- [ ] ' | '> ') => {
    const needsLeadingNewline =
      note.content.length > 0 && !note.content.endsWith('\n');
    const insertion = `${needsLeadingNewline ? '\n' : ''}${prefix}`;
    const nextValue = `${note.content}${insertion}`;
    const nextCaret = nextValue.length;
    pendingSelectionRef.current = { start: nextCaret, end: nextCaret };
    onChange(note.id, { content: nextValue });
    if (effectiveMode === 'preview') {
      setMode('edit');
    }
  };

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

  const syncWikilinkAtCaret = (value: string, caret: number) => {
    const query = detectWikilinkQueryAtCaret(value, caret);
    setWikilinkQuery(query);
    if (!query) {
      setActiveSuggestionIndex(0);
    }
  };

  const handleToolbarAction = (action: MarkdownFormatAction) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? note.content.length;
    const end = textarea?.selectionEnd ?? note.content.length;
    const result = applyMarkdownFormat(note.content, start, end, action);

    pendingSelectionRef.current = {
      start: result.selectionStart,
      end: result.selectionEnd,
    };
    onChange(note.id, { content: result.value });
    syncWikilinkAtCaret(result.value, result.selectionEnd);
  };

  const insertWikilinkSuggestion = (targetTitle: string) => {
    if (!wikilinkQuery) {
      return;
    }
    const before = note.content.slice(0, wikilinkQuery.startIndex);
    const hasClosingBrackets =
      note.content.slice(wikilinkQuery.endIndex, wikilinkQuery.endIndex + 2) ===
      ']]';
    const after = note.content.slice(
      wikilinkQuery.endIndex + (hasClosingBrackets ? 2 : 0)
    );
    const inserted = `[[${targetTitle}]]`;
    const nextValue = `${before}${inserted}${after}`;
    const nextCaret = before.length + inserted.length;

    pendingSelectionRef.current = { start: nextCaret, end: nextCaret };
    setWikilinkQuery(null);
    setActiveSuggestionIndex(0);
    onChange(note.id, { content: nextValue });
  };

  const handleTextareaKeyDown = (
    event: ReactKeyboardEvent<HTMLTextAreaElement>
  ) => {
    if (!wikilinkQuery || wikilinkSuggestions.length === 0) {
      if (wikilinkQuery && event.key === 'Escape') {
        event.preventDefault();
        setWikilinkQuery(null);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveSuggestionIndex(
        (prev) => (prev + 1) % wikilinkSuggestions.length
      );
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveSuggestionIndex(
        (prev) =>
          (prev - 1 + wikilinkSuggestions.length) % wikilinkSuggestions.length
      );
      return;
    }

    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      const chosen = wikilinkSuggestions[clampedSuggestionIndex];
      if (chosen) {
        insertWikilinkSuggestion(chosen.title.trim());
      }
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      setWikilinkQuery(null);
    }
  };

  const showWikilinkPopup =
    wikilinkQuery !== null && wikilinkSuggestions.length > 0;

  return (
    <div className="flex h-full flex-col bg-[var(--bg-primary)] text-[var(--text-normal)]">
      {/* Minimalist Mobile / Compact Desktop Editor Header */}
      <div className="flex h-13 shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 sm:px-4 md:h-12 md:bg-[var(--bg-secondary)]">
        <div className="flex min-w-0 items-center gap-2">
          {onBackMobile && (
            <button
              type="button"
              onClick={onBackMobile}
              aria-label="Quay lại danh sách"
              className="btn-press group inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)] text-[var(--text-muted)] shadow-sm hover:border-[var(--border-strong)] hover:text-[var(--text-normal)] md:hidden"
            >
              <ArrowLeft
                className="h-[18px] w-[18px] transition-transform duration-150 group-hover:-translate-x-0.5"
                aria-hidden="true"
              />
            </button>
          )}

          <div
            role="group"
            aria-label="Chế độ trình soạn thảo"
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--bg-tertiary)] p-0.5 md:rounded-lg"
          >
            {MODE_OPTIONS.map(
              ({ mode: itemMode, label, shortLabel, Icon, desktopOnly }) => {
                const isActive = effectiveMode === itemMode;
                return (
                  <button
                    key={itemMode}
                    type="button"
                    aria-pressed={isActive}
                    aria-label={label}
                    onClick={() => setMode(itemMode)}
                    className={`${
                      desktopOnly ? 'hidden lg:inline-flex' : 'inline-flex'
                    } btn-press min-h-[34px] items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-[var(--ease-out)] md:min-h-[28px] md:rounded-md md:px-2.5 sm:text-sm ${
                      isActive
                        ? 'border-[var(--border-subtle)]/80 bg-[var(--bg-primary)] text-[var(--text-normal)] shadow-xs'
                        : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-normal)]'
                    }`}
                  >
                    <Icon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isActive ? 'text-[var(--accent)]' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <span aria-hidden="true" className="sm:hidden">
                      {shortLabel}
                    </span>
                    <span aria-hidden="true" className="hidden sm:inline">
                      {label}
                    </span>
                  </button>
                );
              }
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <NoteSyncBadge note={note} onOpenSyncConflict={onOpenSyncConflict} />

          {confirmDelete ? (
            <div className="animate-popover-in inline-flex items-center gap-1.5 rounded-full border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2 py-1 md:rounded-lg">
              <span className="hidden text-xs font-medium text-[var(--status-danger-fg)] sm:inline">
                Xóa ghi chú?
              </span>
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(false);
                  onDelete(note.id);
                }}
                className="btn-press min-h-[30px] rounded-full bg-[var(--status-danger-solid)] px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-[var(--status-danger-solid-hover)] md:min-h-[24px] md:rounded-md"
              >
                Xác nhận
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="btn-press min-h-[30px] rounded-full border border-[var(--border-strong)] bg-[var(--bg-primary)] px-2 py-0.5 text-xs font-medium text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] md:min-h-[24px] md:rounded-md"
              >
                Hủy
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="Xóa ghi chú"
              title="Xóa ghi chú"
              className="btn-press inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-xs font-medium text-[var(--status-danger-fg)] shadow-xs hover:border-[var(--status-danger-border)] hover:bg-[var(--status-danger-bg)] sm:min-w-0 sm:px-2.5 md:min-h-[30px] md:rounded-lg md:bg-[var(--bg-primary)] md:shadow-none"
            >
              <Trash2
                className="h-4 w-4 shrink-0 md:h-3.5 md:w-3.5"
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Xóa ghi chú</span>
            </button>
          )}
        </div>
      </div>

      {/* Editorial Title & Metadata Block + Main Canvas (fade softly per note) */}
      <div
        key={note.id}
        className="animate-content-fade flex min-h-0 flex-1 flex-col"
      >
      <div className="shrink-0 space-y-2.5 border-b border-[var(--border-subtle)]/80 bg-[var(--bg-primary)] px-4 pb-3.5 pt-4 sm:px-6 md:py-3">
        <input
          type="text"
          value={note.title}
          onChange={(event) =>
            onChange(note.id, { title: event.target.value })
          }
          placeholder="Tiêu đề ghi chú..."
          aria-label="Tiêu đề ghi chú"
          className="w-full bg-transparent text-center text-[1.5rem] font-bold leading-[1.25] tracking-[-0.025em] text-[var(--text-normal)] placeholder:text-[var(--text-faint)] focus:outline-none md:text-left md:text-2xl"
        />

        {/* Compact Date + Folder Metadata Strip */}
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5 text-xs text-[var(--text-muted)] md:justify-start">
          {formattedUpdatedDate && (
            <>
              <span className="inline-flex items-center gap-1.5 font-medium tabular-nums">
                <Calendar
                  className="h-3.5 w-3.5 shrink-0 text-[var(--text-faint)]"
                  aria-hidden="true"
                />
                <span>{formattedUpdatedDate}</span>
              </span>
              <span aria-hidden="true" className="text-[var(--text-faint)]">
                ·
              </span>
            </>
          )}

          <div className="inline-flex items-center gap-1.5">
            <Folder
              className="h-3.5 w-3.5 shrink-0 text-[var(--text-faint)]"
              aria-hidden="true"
            />
            <select
              aria-label="Thư mục"
              value={selectedFolderValue}
              onChange={(event) =>
                onChange(note.id, {
                  folderId: event.target.value || null,
                })
              }
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-normal)] transition-colors duration-150 focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/30 md:rounded-lg md:py-1"
            >
              <option value="">Không có thư mục</option>
              {activeFolders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Inline Pastel Tag Pills + Add Tag Pill */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 md:justify-start">
          {note.tags.map((tag) => (
            <span
              key={tag}
              style={getTagPastelStyle(tag)}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium transition-opacity duration-150"
            >
              <Hash className="h-3 w-3 opacity-75" aria-hidden="true" />
              <span>{tag}</span>
              <button
                type="button"
                onClick={() => handleRemoveTag(tag)}
                aria-label={`Xóa thẻ ${tag}`}
                className="btn-press ml-0.5 rounded-full p-0.5 opacity-75 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}

          {inlineOnlyTags.map((tag) => (
            <span
              key={`inline-${tag}`}
              title="Từ nội dung"
              style={getTagPastelStyle(tag)}
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-current/35 px-2.5 py-0.5 text-[11px] font-medium opacity-90"
            >
              <Hash className="h-2.5 w-2.5 opacity-75" aria-hidden="true" />
              <span>{tag}</span>
            </span>
          ))}

          <form
            onSubmit={handleAddTag}
            className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-[var(--border-strong)] bg-[var(--bg-secondary)]/80 py-0.5 pl-2.5 pr-1 transition-colors duration-150 focus-within:border-[var(--accent)] focus-within:bg-[var(--bg-primary)] focus-within:ring-2 focus-within:ring-[var(--accent)]/25"
          >
            <input
              type="text"
              value={tagDraft}
              onChange={(event) => setTagDraft(event.target.value)}
              placeholder="+ Thêm thẻ"
              aria-label="Thêm thẻ"
              className="w-24 bg-transparent py-0.5 text-xs text-[var(--text-normal)] placeholder:text-[var(--text-faint)] focus:outline-none"
            />
            <button
              type="submit"
              aria-label="Gắn thẻ"
              className="btn-press inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-tertiary)] text-[var(--text-muted)] hover:bg-[var(--accent-subtle)] hover:text-[var(--accent)]"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
            </button>
          </form>
        </div>
      </div>

      {/* Main Editor / Preview Split Canvas */}
      <div
        className={`min-h-0 flex-1 overflow-hidden ${
          effectiveMode === 'split'
            ? 'grid grid-cols-1 grid-rows-2 lg:grid-cols-2 lg:grid-rows-1'
            : 'flex flex-col'
        }`}
      >
        {(effectiveMode === 'edit' || effectiveMode === 'split') && (
          <div
            className={`relative flex min-h-0 flex-1 flex-col ${
              effectiveMode === 'split'
                ? 'border-b border-[var(--border-subtle)] lg:border-b-0 lg:border-r'
                : ''
            }`}
          >
            {/* Quick Markdown Formatting Toolbar */}
            <div
              role="toolbar"
              aria-label="Thanh định dạng Markdown"
              className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2 py-1"
            >
              {TOOLBAR_ACTIONS.map((item) => (
                <button
                  key={item.action}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleToolbarAction(item.action)}
                  aria-label={item.ariaLabel}
                  title={item.title}
                  className="btn-press inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-md px-2 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[30px] md:min-w-[32px]"
                >
                  {item.renderContent()}
                </button>
              ))}
            </div>

            {/* [[wikilink]] Autocomplete Floating Popover */}
            {showWikilinkPopup && (
              <div
                role="listbox"
                aria-label="Gợi ý liên kết ghi chú"
                className="animate-popover-in absolute left-3 top-12 z-30 w-72 max-w-[calc(100%-1.5rem)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-1 shadow-[var(--shadow-floating)] sm:left-6"
              >
                {wikilinkSuggestions.map((candidate, index) => {
                  const isActive = index === clampedSuggestionIndex;
                  return (
                    <button
                      key={candidate.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        insertWikilinkSuggestion(candidate.title.trim())
                      }
                      className={`btn-press flex min-h-[38px] w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
                        isActive
                          ? 'bg-[var(--accent-subtle)] font-medium text-[var(--text-normal)]'
                          : 'text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)]'
                      }`}
                    >
                      <Link2
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isActive
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--text-faint)]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{candidate.title.trim()}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <textarea
              ref={textareaRef}
              value={note.content}
              onChange={(event) => {
                const nextValue = event.target.value;
                const caret = event.target.selectionStart ?? nextValue.length;
                onChange(note.id, { content: nextValue });
                syncWikilinkAtCaret(nextValue, caret);
              }}
              onKeyDown={handleTextareaKeyDown}
              onKeyUp={(event) => {
                if (
                  event.key === 'Escape' ||
                  event.key === 'ArrowDown' ||
                  event.key === 'ArrowUp' ||
                  event.key === 'Enter'
                ) {
                  return;
                }
                const target = event.currentTarget;
                syncWikilinkAtCaret(
                  target.value,
                  target.selectionStart ?? target.value.length
                );
              }}
              onClick={(event) => {
                const target = event.currentTarget;
                syncWikilinkAtCaret(
                  target.value,
                  target.selectionStart ?? target.value.length
                );
              }}
              placeholder="Viết ghi chú bằng Markdown... Hỗ trợ #tag và [[liên kết ghi chú]]."
              aria-label="Nội dung Markdown"
              className={`h-full w-full flex-1 resize-none bg-[var(--bg-primary)] p-4 font-mono text-base leading-[1.65] text-[var(--text-normal)] placeholder:text-[var(--text-faint)] focus:outline-none sm:p-6 sm:text-sm ${
                effectiveMode === 'split' ? 'min-h-0' : 'min-h-[280px]'
              }`}
            />
          </div>
        )}

        {(effectiveMode === 'preview' || effectiveMode === 'split') && (() => {
          checkboxCounterRef.current = 0;
          return (
          <div
            className={`min-h-0 flex-1 overflow-y-auto bg-[var(--bg-primary)] p-4 sm:p-6 ${
              effectiveMode === 'preview' ? 'animate-content-fade' : ''
            }`}
          >
            <div className="prose-measure mx-auto w-full">
              {note.content.trim().length > 0 ? (
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={markdownComponents}
                >
                  {previewMarkdown}
                </ReactMarkdown>
              ) : (
                <p className="text-sm italic text-[var(--text-faint)]">
                  Chưa có nội dung để xem trước.
                </p>
              )}

              {/* Backlinks Section inside Preview */}
              <section
                aria-label="Liên kết ngược"
                className="mt-8 border-t border-[var(--border-subtle)] pt-4"
              >
                <button
                  type="button"
                  onClick={() => setPreviewBacklinksExpanded((prev) => !prev)}
                  aria-expanded={previewBacklinksExpanded}
                  className="btn-press inline-flex min-h-[36px] items-center gap-1.5 rounded-md text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-normal)]"
                >
                  {previewBacklinksExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="tabular-nums">
                    Liên kết ngược ({backlinks.length})
                  </span>
                </button>

                {previewBacklinksExpanded && (
                  <div className="mt-2">
                    {backlinks.length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">
                        Chưa có ghi chú nào liên kết tới ghi chú này.
                      </p>
                    ) : (
                      <ul className="space-y-1">
                        {backlinks.map((linkNote) => (
                          <li key={linkNote.id}>
                            <button
                              type="button"
                              onClick={() => onSelectNote?.(linkNote.id)}
                              className="btn-press flex min-h-[36px] w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium text-[var(--accent)] hover:bg-[var(--accent-subtle)] hover:text-[var(--accent-hover)]"
                            >
                              <FileText
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              <span className="truncate">
                                {linkNote.title.trim() ||
                                  'Ghi chú không tiêu đề'}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
          );
        })()}
      </div>
      </div>

      {/* Mobile Quick Block Insert Bar (Phone 2 inspired) */}
      <div
        role="group"
        aria-label="Chèn khối nhanh"
        className="shrink-0 bg-[var(--bg-primary)] px-3 pb-2.5 pt-1.5 md:hidden"
      >
        <div className="flex items-center justify-center gap-1 rounded-full border border-dashed border-[var(--border-strong)] bg-[var(--bg-secondary)]/70 px-2 py-1">
          <Plus
            className="mr-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-faint)]"
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={() => handleQuickBlockInsert('## ')}
            aria-label="Chèn văn bản tiêu đề"
            className="btn-press inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-normal)]"
          >
            <span>Văn bản</span>
          </button>
          <span aria-hidden="true" className="text-[var(--text-faint)]">
            ·
          </span>
          <button
            type="button"
            onClick={() => handleQuickBlockInsert('- [ ] ')}
            aria-label="Chèn checklist"
            className="btn-press inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-normal)]"
          >
            <CheckSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Checklist</span>
          </button>
          <span aria-hidden="true" className="text-[var(--text-faint)]">
            ·
          </span>
          <button
            type="button"
            onClick={() => handleQuickBlockInsert('> ')}
            aria-label="Chèn trích dẫn"
            className="btn-press inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-normal)]"
          >
            <Quote className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Trích dẫn</span>
          </button>
        </div>
      </div>

      {/* Collapsible Backlinks Footer Bar in Edit-Only Mode */}
      {effectiveMode === 'edit' && (
        <section
          aria-label="Liên kết ngược"
          className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 py-1.5 sm:px-6"
        >
          <button
            type="button"
            onClick={() => setBacklinksExpanded((prev) => !prev)}
            aria-expanded={backlinksExpanded}
            className="btn-press inline-flex min-h-[36px] items-center gap-1.5 rounded-md text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-normal)]"
          >
            {backlinksExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="tabular-nums">
              Liên kết ngược ({backlinks.length})
            </span>
          </button>

          {backlinksExpanded && (
            <div className="max-h-36 overflow-y-auto pb-2 pt-1">
              {backlinks.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Chưa có ghi chú nào liên kết tới ghi chú này.
                </p>
              ) : (
                <ul className="space-y-1">
                  {backlinks.map((linkNote) => (
                    <li key={linkNote.id}>
                      <button
                        type="button"
                        onClick={() => onSelectNote?.(linkNote.id)}
                        className="btn-press flex min-h-[36px] w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-subtle)] hover:text-[var(--accent-hover)]"
                      >
                        <FileText
                          className="h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {linkNote.title.trim() || 'Ghi chú không tiêu đề'}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
