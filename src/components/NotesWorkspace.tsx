import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import {
  AlertTriangle,
  Check,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  ListChecks,
  Menu,
  Network,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { FolderRecord, NoteRecord } from '../types/index';
import { extractInlineTags } from '../utils/markdownHelpers';
import { MarkdownEditor } from './MarkdownEditor';

export interface NoteTemplate {
  title?: string;
  content?: string;
  tags?: string[];
}

export interface ChecklistPreviewItem {
  text: string;
  checked: boolean;
}

export interface NotesWorkspaceProps {
  folders: FolderRecord[];
  notes: NoteRecord[];
  selectedNoteId: string | null;
  onSelectNote: (noteId: string | null) => void;
  onCreateFolder: (name: string) => void | Promise<unknown>;
  onRenameFolder: (folderId: string, name: string) => void | Promise<unknown>;
  onDeleteFolder: (folderId: string) => void | Promise<unknown>;
  onCreateNote: (
    folderId: string | null,
    template?: NoteTemplate
  ) => void | Promise<unknown>;
  onUpdateNote: (
    noteId: string,
    patch: Partial<Pick<NoteRecord, 'folderId' | 'title' | 'content' | 'tags'>>
  ) => void | Promise<unknown>;
  onDeleteNote: (noteId: string) => void | Promise<unknown>;
  onRestoreNote?: (noteId: string) => void | Promise<unknown>;
  onPurgeNote?: (noteId: string) => void | Promise<unknown>;
  onOpenOrCreateWikilink?: (
    targetTitle: string,
    currentFolderId: string | null
  ) => void | Promise<unknown>;
  initialMobileView?: 'list' | 'editor';
  onMobileEditorChange?: (isOpen: boolean) => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  onSeedSampleNotes: () => void | number | Promise<unknown>;
  onOpenConflictModal?: (noteId: string) => void;
  onOpenGraphTab?: () => void;
  onOpenSettings?: () => void;
  isSeeding?: boolean;
}

const PASTEL_TAG_PALETTES = [
  { bg: 'var(--tag-pastel-1-bg)', fg: 'var(--tag-pastel-1-fg)' },
  { bg: 'var(--tag-pastel-2-bg)', fg: 'var(--tag-pastel-2-fg)' },
  { bg: 'var(--tag-pastel-3-bg)', fg: 'var(--tag-pastel-3-fg)' },
  { bg: 'var(--tag-pastel-4-bg)', fg: 'var(--tag-pastel-4-fg)' },
] as const;

function getPastelTagStyle(tag: string) {
  let hash = 0;
  const key = tag.trim().toLowerCase();
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  const palette = PASTEL_TAG_PALETTES[hash % PASTEL_TAG_PALETTES.length];
  return {
    backgroundColor: palette.bg,
    color: palette.fg,
  };
}

/**
 * Extracts up to 2 GFM task list items (`- [ ]` / `- [x]`) for card preview,
 * ignoring fenced code blocks (` ``` ` and `~~~`).
 */
export function extractChecklistPreview(
  content: string
): ChecklistPreviewItem[] {
  const items: ChecklistPreviewItem[] = [];
  const lines = content.split(/\r?\n/);
  let openFenceChar: string | null = null;
  let openFenceLen = 0;

  for (const rawLine of lines) {
    const fenceMatch = rawLine.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!openFenceChar) {
        openFenceChar = marker[0];
        openFenceLen = marker.length;
      } else if (
        marker[0] === openFenceChar &&
        marker.length >= openFenceLen &&
        rawLine.slice(fenceMatch[0].length).trim().length === 0
      ) {
        openFenceChar = null;
        openFenceLen = 0;
      }
      continue;
    }

    if (openFenceChar) {
      continue;
    }

    const taskMatch = rawLine.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (taskMatch) {
      const text = taskMatch[2].trim();
      if (text) {
        items.push({
          checked: taskMatch[1].toLowerCase() === 'x',
          text,
        });
        if (items.length >= 2) {
          break;
        }
      }
    }
  }

  return items;
}

function getPreviewSnippet(content: string): string {
  const plain = content
    .replace(/^#+\s*/gm, '')
    .replace(/[*_`~>\-[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) {
    return 'Ghi chú trống';
  }
  return plain.length > 90 ? `${plain.slice(0, 90)}…` : plain;
}

function getCombinedNoteTags(note: NoteRecord): string[] {
  const seen = new Set<string>();
  const combined: string[] = [];

  for (const tag of note.tags) {
    const cleaned = tag.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      combined.push(cleaned);
    }
  }

  for (const inlineTag of extractInlineTags(note.content)) {
    const key = inlineTag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      combined.push(inlineTag);
    }
  }

  return combined;
}

function formatDeletedTimestamp(timestamp: number | null): string {
  if (!timestamp) {
    return '';
  }
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleDateString();
  }
}

export function NotesWorkspace({
  folders,
  notes,
  selectedNoteId,
  onSelectNote,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onRestoreNote,
  onPurgeNote,
  onOpenOrCreateWikilink,
  initialMobileView = 'list',
  onMobileEditorChange,
  searchInputRef,
  onSeedSampleNotes,
  onOpenConflictModal,
  onOpenGraphTab,
  onOpenSettings,
  isSeeding = false,
}: NotesWorkspaceProps) {
  const [viewMode, setViewMode] = useState<'notes' | 'trash'>('notes');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [selectedTrashedNoteId, setSelectedTrashedNoteId] = useState<
    string | null
  >(null);
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileView, setMobileView] = useState<'list' | 'editor'>(() =>
    initialMobileView === 'editor' && selectedNoteId !== null
      ? 'editor'
      : 'list'
  );
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [internalSeeding, setInternalSeeding] = useState(false);

  const seedingBusy = isSeeding || internalSeeding;

  const activeFolders = useMemo(
    () =>
      folders
        .filter((folder) => folder.deletedAt === null)
        .sort((a, b) => a.name.localeCompare(b.name, 'vi')),
    [folders]
  );

  const activeNotes = useMemo(
    () =>
      notes
        .filter((note) => note.deletedAt === null)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [notes]
  );

  const trashedNotes = useMemo(
    () =>
      notes
        .filter((note) => note.deletedAt !== null && !note.purgedLocally)
        .sort(
          (a, b) =>
            (b.deletedAt ?? b.updatedAt) - (a.deletedAt ?? a.updatedAt)
        ),
    [notes]
  );

  const noteTagsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const note of activeNotes) {
      map.set(note.id, getCombinedNoteTags(note));
    }
    return map;
  }, [activeNotes]);

  const allTags = useMemo(() => {
    const tagMap = new Map<string, string>();
    for (const note of activeNotes) {
      const tags = noteTagsMap.get(note.id) ?? [];
      for (const tag of tags) {
        const key = tag.toLowerCase();
        if (!tagMap.has(key)) {
          tagMap.set(key, tag);
        }
      }
    }
    return Array.from(tagMap.values()).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [activeNotes, noteTagsMap]);

  const folderNoteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of activeNotes) {
      if (note.folderId) {
        counts.set(note.folderId, (counts.get(note.folderId) ?? 0) + 1);
      }
    }
    return counts;
  }, [activeNotes]);

  const filteredNotes = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const selectedTagKey = selectedTag?.toLowerCase() ?? null;
    return activeNotes.filter((note) => {
      if (selectedFolderId !== null && note.folderId !== selectedFolderId) {
        return false;
      }
      const combinedTags = noteTagsMap.get(note.id) ?? note.tags;
      if (
        selectedTagKey !== null &&
        !combinedTags.some((tag) => tag.toLowerCase() === selectedTagKey)
      ) {
        return false;
      }
      if (query.length > 0) {
        const matchesTitle = note.title.toLowerCase().includes(query);
        const matchesContent = note.content.toLowerCase().includes(query);
        const matchesTag = combinedTags.some((tag) =>
          tag.toLowerCase().includes(query)
        );
        if (!matchesTitle && !matchesContent && !matchesTag) {
          return false;
        }
      }
      return true;
    });
  }, [activeNotes, noteTagsMap, searchQuery, selectedFolderId, selectedTag]);

  const filteredTrashedNotes = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return trashedNotes;
    }
    return trashedNotes.filter((note) => {
      return (
        note.title.toLowerCase().includes(query) ||
        note.content.toLowerCase().includes(query)
      );
    });
  }, [searchQuery, trashedNotes]);

  const selectedNote = useMemo(
    () => activeNotes.find((note) => note.id === selectedNoteId) ?? null,
    [activeNotes, selectedNoteId]
  );

  const selectedTrashedNote = useMemo(
    () =>
      trashedNotes.find((note) => note.id === selectedTrashedNoteId) ?? null,
    [trashedNotes, selectedTrashedNoteId]
  );

  const showEditorOnMobile =
    viewMode === 'notes' && mobileView === 'editor' && selectedNote !== null;

  const onMobileEditorChangeRef = useRef(onMobileEditorChange);
  onMobileEditorChangeRef.current = onMobileEditorChange;

  useEffect(() => {
    onMobileEditorChangeRef.current?.(showEditorOnMobile);
  }, [showEditorOnMobile]);

  useEffect(() => {
    return () => {
      onMobileEditorChangeRef.current?.(false);
    };
  }, []);

  const handleSeedClick = async () => {
    if (seedingBusy) {
      return;
    }
    setInternalSeeding(true);
    try {
      await onSeedSampleNotes();
    } finally {
      setInternalSeeding(false);
    }
  };

  const handleCreateFolderSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      return;
    }
    await onCreateFolder(trimmed);
    setNewFolderName('');
    setIsCreatingFolder(false);
  };

  const handleRenameFolderSubmit = async (
    event: FormEvent,
    folderId: string
  ) => {
    event.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenamingFolderId(null);
      return;
    }
    await onRenameFolder(folderId, trimmed);
    setRenamingFolderId(null);
    setRenameDraft('');
  };

  const selectedFolder = useMemo(
    () =>
      selectedFolderId
        ? (activeFolders.find((folder) => folder.id === selectedFolderId) ??
          null)
        : null,
    [activeFolders, selectedFolderId]
  );

  const handleCreateNoteClick = async () => {
    setViewMode('notes');
    await onCreateNote(selectedFolderId);
    setMobileView('editor');
  };

  const handleCreateChecklistClick = async () => {
    setViewMode('notes');
    await onCreateNote(selectedFolderId, {
      title: 'Danh sách công việc',
      content:
        '- [ ] Việc cần làm 1\n- [ ] Việc cần làm 2\n- [ ] Việc cần làm 3\n',
      tags: ['checklist'],
    });
    setMobileView('editor');
  };

  const handleSelectNoteItem = (noteId: string) => {
    setViewMode('notes');
    onSelectNote(noteId);
    setMobileView('editor');
  };

  const handleRestoreTrashedNote = (noteId: string) => {
    setConfirmPurgeId(null);
    if (selectedTrashedNoteId === noteId) {
      setSelectedTrashedNoteId(null);
    }
    void onRestoreNote?.(noteId);
  };

  const handleConfirmPurgeNote = (noteId: string) => {
    setConfirmPurgeId(null);
    if (selectedTrashedNoteId === noteId) {
      setSelectedTrashedNoteId(null);
    }
    void onPurgeNote?.(noteId);
  };

  return (
    <div className="relative flex min-h-0 flex-1 bg-[var(--bg-primary)] text-[var(--text-normal)]">
      {mobileDrawerOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileDrawerOpen(false)}
          className="animate-scrim-in fixed inset-0 z-30 bg-[var(--bg-scrim)] md:hidden"
        />
      )}

      {/* Left Sidebar: Folders, Trash & Tags */}
      <aside
        aria-label="Thư mục và thẻ"
        className={
          mobileDrawerOpen
            ? 'animate-drawer-in fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-secondary)] shadow-[var(--shadow-modal)] md:static md:z-auto md:w-56 md:animate-none md:shadow-none lg:w-60'
            : 'hidden md:flex md:w-56 md:shrink-0 md:flex-col md:border-r md:border-[var(--border-subtle)] md:bg-[var(--bg-secondary)] lg:w-60'
        }
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3">
          <span className="text-xs font-semibold text-[var(--text-muted)]">
            Thư mục
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIsCreatingFolder((prev) => !prev)}
              aria-label="Tạo thư mục"
              className="btn-interactive inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2 py-1 text-xs font-medium text-[var(--text-normal)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-tertiary)] md:min-h-[28px]"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tạo thư mục</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(false)}
              aria-label="Đóng ngăn thư mục"
              className="btn-press inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:hidden"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-2.5">
          {isCreatingFolder && (
            <form
              onSubmit={handleCreateFolderSubmit}
              className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] p-1.5 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/30"
            >
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(event) => setNewFolderName(event.target.value)}
                placeholder="Tên thư mục mới..."
                aria-label="Tên thư mục mới"
                className="min-w-0 flex-1 bg-transparent px-1.5 py-0.5 text-sm text-[var(--text-normal)] placeholder:text-[var(--text-faint)] focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Lưu thư mục mới"
                className="btn-press inline-flex min-h-[28px] min-w-[28px] items-center justify-center rounded-md bg-[var(--accent-solid)] p-1 text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)]"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          )}

          <ul className="space-y-0.5">
            <li
              className={`sidebar-row-interactive flex items-center justify-between rounded-lg ${
                viewMode === 'notes' && selectedFolderId === null
                  ? 'bg-[var(--accent-subtle)] text-[var(--text-normal)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setViewMode('notes');
                  setSelectedFolderId(null);
                  setMobileDrawerOpen(false);
                }}
                className="flex min-h-[40px] flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium md:min-h-[34px]"
              >
                <FileText
                  className={`h-4 w-4 shrink-0 ${
                    viewMode === 'notes' && selectedFolderId === null
                      ? 'text-[var(--accent)]'
                      : ''
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">Tất cả ghi chú</span>
              </button>
              <span className="px-2.5 text-xs font-medium text-[var(--text-muted)] tabular-nums">
                {activeNotes.length}
              </span>
            </li>

            {activeFolders.map((folder) => {
              const isSelected =
                viewMode === 'notes' && selectedFolderId === folder.id;
              const isRenaming = renamingFolderId === folder.id;

              if (isRenaming) {
                return (
                  <li key={folder.id}>
                    <form
                      onSubmit={(event) =>
                        handleRenameFolderSubmit(event, folder.id)
                      }
                      className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] p-1 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/30"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        aria-label={`Đổi tên ${folder.name}`}
                        className="min-w-0 flex-1 bg-transparent px-1.5 py-0.5 text-sm text-[var(--text-normal)] focus:outline-none"
                      />
                      <button
                        type="submit"
                        aria-label="Lưu tên thư mục"
                        className="rounded-md bg-[var(--accent-solid)] p-1 text-[var(--accent-solid-fg)]"
                      >
                        <Check className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </form>
                  </li>
                );
              }

              return (
                <li
                  key={folder.id}
                  className={`sidebar-row-interactive group flex items-center gap-1 rounded-lg pr-1 ${
                    isSelected
                      ? 'bg-[var(--accent-subtle)] text-[var(--text-normal)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('notes');
                      setSelectedFolderId(folder.id);
                      setMobileDrawerOpen(false);
                    }}
                    className="flex min-h-[40px] min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left text-sm font-medium md:min-h-[34px]"
                  >
                    <Folder
                      className={`h-4 w-4 shrink-0 ${
                        isSelected ? 'text-[var(--accent)]' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{folder.name}</span>
                  </button>

                  <span className="text-xs text-[var(--text-muted)] tabular-nums">
                    {folderNoteCounts.get(folder.id) ?? 0}
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      setRenamingFolderId(folder.id);
                      setRenameDraft(folder.name);
                    }}
                    aria-label={`Đổi tên thư mục ${folder.name}`}
                    className="btn-press rounded p-1.5 text-[var(--text-muted)] opacity-75 hover:bg-[var(--bg-primary)] hover:text-[var(--text-normal)] hover:opacity-100"
                  >
                    <Pencil className="h-3 w-3" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (selectedFolderId === folder.id) {
                        setSelectedFolderId(null);
                      }
                      void onDeleteFolder(folder.id);
                    }}
                    aria-label={`Xóa thư mục ${folder.name}`}
                    className="btn-press rounded p-1.5 text-[var(--text-muted)] opacity-75 hover:bg-[var(--status-danger-bg)] hover:text-[var(--status-danger-fg)] hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </li>
              );
            })}

            {/* Trash navigation item */}
            <li
              className={`sidebar-row-interactive mt-1 flex items-center justify-between rounded-lg ${
                viewMode === 'trash'
                  ? 'bg-[var(--accent-subtle)] text-[var(--text-normal)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setViewMode('trash');
                  setSelectedFolderId(null);
                  setSelectedTag(null);
                  setConfirmPurgeId(null);
                  setMobileView('list');
                  setMobileDrawerOpen(false);
                }}
                className="flex min-h-[40px] flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium md:min-h-[34px]"
              >
                <Trash2
                  className={`h-4 w-4 shrink-0 ${
                    viewMode === 'trash' ? 'text-[var(--accent)]' : ''
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">Thùng rác</span>
              </button>
              <span
                aria-label={`${trashedNotes.length} ghi chú trong thùng rác`}
                className="px-2.5 text-xs font-medium text-[var(--text-muted)] tabular-nums"
              >
                {trashedNotes.length}
              </span>
            </li>
          </ul>

          <section
            aria-label="Thẻ"
            className="border-t border-[var(--border-subtle)] pt-3"
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)]">
                <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Thẻ</span>
              </span>
              {selectedTag && (
                <button
                  type="button"
                  onClick={() => setSelectedTag(null)}
                  className="text-xs font-medium text-[var(--accent)] hover:text-[var(--accent-hover)] hover:underline"
                >
                  Bỏ lọc
                </button>
              )}
            </div>

            {allTags.length === 0 ? (
              <p className="px-1 text-xs text-[var(--text-muted)]">
                Chưa có thẻ nào
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5 px-1">
                {allTags.map((tag) => {
                  const active =
                    viewMode === 'notes' &&
                    selectedTag !== null &&
                    selectedTag.toLowerCase() === tag.toLowerCase();
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        setViewMode('notes');
                        setSelectedTag(active ? null : tag);
                        setMobileDrawerOpen(false);
                      }}
                      className={`btn-press min-h-[30px] rounded-full border px-2.5 py-0.5 text-xs font-medium transition-[color,background-color,border-color,transform] duration-200 ease-[var(--ease-out)] md:min-h-0 ${
                        active
                          ? 'border-[var(--accent-solid)] bg-[var(--accent-solid)] text-[var(--accent-solid-fg)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)]'
                      }`}
                    >
                      #{tag}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {onOpenSettings && (
          <div className="shrink-0 border-t border-[var(--border-subtle)] p-2">
            <button
              type="button"
              onClick={() => {
                setMobileDrawerOpen(false);
                onOpenSettings();
              }}
              aria-label="Cài đặt"
              title="Cài đặt"
              className="sidebar-row-interactive group flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[36px]"
            >
              <Settings
                className="h-4 w-4 shrink-0 transition-transform duration-200 ease-[var(--ease-out)] group-hover:rotate-45"
                aria-hidden="true"
              />
              <span className="truncate">Cài đặt</span>
            </button>
          </div>
        )}
      </aside>

      {/* Middle Column: Mobile Pastel Home / Desktop Note List or Trash List */}
      <section
        aria-label={
          viewMode === 'trash' ? 'Danh sách thùng rác' : 'Danh sách ghi chú'
        }
        className={`${
          showEditorOnMobile ? 'hidden md:flex' : 'flex'
        } relative min-h-0 w-full shrink-0 flex-col overflow-y-auto border-r border-[var(--border-subtle)] bg-[var(--bg-mobile-canvas)] md:w-68 md:overflow-hidden md:bg-[var(--bg-primary)] lg:w-76`}
      >
        {viewMode === 'notes' && (
          <div
            aria-hidden="true"
            style={{ backgroundImage: 'var(--mobile-hero-pastel)' }}
            className="pointer-events-none absolute inset-x-0 top-0 z-0 h-64 md:hidden"
          />
        )}

        {/* Top Hero (mobile notes) + Unified Search Bar */}
        <div
          className={`relative z-10 shrink-0 ${
            viewMode === 'notes'
              ? 'px-3.5 pt-5 pb-3 md:border-b md:border-[var(--border-subtle)] md:p-3'
              : 'border-b border-[var(--border-subtle)] p-2.5 sm:p-3'
          }`}
        >
          {viewMode === 'notes' && (
            <h1 className="mb-3.5 text-[22px] leading-tight font-bold tracking-tight text-[var(--text-normal)] md:hidden">
              Hôm nay bạn muốn ghi chú gì?
            </h1>
          )}

          <div className="flex items-center gap-2">
            <div className="relative flex flex-1 items-center rounded-2xl border border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)] shadow-[var(--shadow-floating)] transition-[border-color,box-shadow,background-color] duration-150 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/30 md:rounded-lg md:border-[var(--border-subtle)] md:bg-[var(--bg-secondary)] md:shadow-none md:focus-within:bg-[var(--bg-primary)]">
              <Search
                className="pointer-events-none absolute left-3.5 h-4 w-4 text-[var(--text-faint)] md:left-2.5"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={
                  viewMode === 'trash'
                    ? 'Tìm trong thùng rác...'
                    : 'Tìm kiếm ghi chú...'
                }
                aria-label="Tìm kiếm ghi chú"
                className="min-h-[48px] w-full rounded-2xl bg-transparent py-2 pl-10 pr-12 text-sm text-[var(--text-normal)] placeholder:text-[var(--text-faint)] focus:outline-none md:min-h-[36px] md:rounded-lg md:py-1.5 md:pl-8 md:pr-3"
              />
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Mở thư mục"
                className="btn-press absolute right-1.5 inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:hidden"
              >
                <Menu className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            </div>

            {viewMode === 'notes' && (
              <button
                type="button"
                onClick={handleCreateNoteClick}
                aria-label="Tạo ghi chú mới"
                className="btn-interactive hidden min-h-[36px] shrink-0 items-center justify-center gap-1 rounded-lg bg-[var(--accent-solid)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] md:inline-flex"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Ghi chú</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile 2x2 Quick Action Grid */}
        {viewMode === 'notes' && (
          <div className="relative z-10 grid shrink-0 grid-cols-2 gap-2.5 px-3.5 pt-1 pb-3.5 md:hidden">
            <button
              type="button"
              onClick={handleCreateNoteClick}
              aria-label="Ghi chú mới nhanh"
              className="card-interactive flex min-h-[70px] items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)] p-3 text-left shadow-[0_2px_10px_-3px_rgba(18,19,24,0.07)]"
            >
              <span
                style={{
                  backgroundColor: 'var(--tag-pastel-1-bg)',
                  color: 'var(--tag-pastel-1-fg)',
                }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              >
                <FilePlus2 className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-[var(--text-normal)]">
                  Ghi chú mới
                </span>
                <span className="block truncate text-[11px] text-[var(--text-muted)]">
                  Trang trắng
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={handleCreateChecklistClick}
              aria-label="Tạo checklist nhanh"
              className="card-interactive flex min-h-[70px] items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)] p-3 text-left shadow-[0_2px_10px_-3px_rgba(18,19,24,0.07)]"
            >
              <span
                style={{
                  backgroundColor: 'var(--tag-pastel-2-bg)',
                  color: 'var(--tag-pastel-2-fg)',
                }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              >
                <ListChecks className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-[var(--text-normal)]">
                  Checklist
                </span>
                <span className="block truncate text-[11px] text-[var(--text-muted)]">
                  Việc cần làm
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Mở ngăn thư mục nhanh"
              className="card-interactive flex min-h-[70px] items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)] p-3 text-left shadow-[0_2px_10px_-3px_rgba(18,19,24,0.07)]"
            >
              <span
                style={{
                  backgroundColor: 'var(--tag-pastel-3-bg)',
                  color: 'var(--tag-pastel-3-fg)',
                }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              >
                <FolderOpen className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-[var(--text-normal)]">
                  Thư mục
                </span>
                <span className="block truncate text-[11px] text-[var(--text-muted)] tabular-nums">
                  {activeFolders.length > 0
                    ? `${activeFolders.length} thư mục`
                    : 'Quản lý mục'}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => onOpenGraphTab?.()}
              aria-label="Mở Đồ thị tri thức"
              className="card-interactive flex min-h-[70px] items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)] p-3 text-left shadow-[0_2px_10px_-3px_rgba(18,19,24,0.07)]"
            >
              <span
                style={{
                  backgroundColor: 'var(--tag-pastel-4-bg)',
                  color: 'var(--tag-pastel-4-fg)',
                }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              >
                <Network className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-[var(--text-normal)]">
                  Đồ thị AI
                </span>
                <span className="block truncate text-[11px] text-[var(--text-muted)]">
                  Liên kết ý tưởng
                </span>
              </span>
            </button>
          </div>
        )}

        {/* Mobile "Ghi chú của bạn" Section Header & Active Filters */}
        {viewMode === 'notes' && (
          <div className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 px-3.5 pb-2.5 md:hidden">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <h2 className="text-sm font-semibold text-[var(--text-normal)]">
                Ghi chú của bạn
              </h2>
              {selectedFolder && (
                <button
                  type="button"
                  onClick={() => setSelectedFolderId(null)}
                  aria-label={`Bỏ lọc thư mục ${selectedFolder.name}`}
                  className="btn-press inline-flex items-center gap-1 rounded-full bg-[var(--accent-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]"
                >
                  <span className="max-w-[100px] truncate">
                    {selectedFolder.name}
                  </span>
                  <X className="h-3 w-3 shrink-0" aria-hidden="true" />
                </button>
              )}
              {selectedTag && (
                <button
                  type="button"
                  onClick={() => setSelectedTag(null)}
                  aria-label={`Bỏ lọc thẻ ${selectedTag}`}
                  style={getPastelTagStyle(selectedTag)}
                  className="btn-press inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                >
                  <span>#{selectedTag}</span>
                  <X className="h-3 w-3 shrink-0" aria-hidden="true" />
                </button>
              )}
            </div>
            <span className="text-xs font-medium text-[var(--text-muted)] tabular-nums">
              {filteredNotes.length} ghi chú
            </span>
          </div>
        )}

        <div className="relative z-10 flex-1 md:min-h-0 md:overflow-y-auto">
          <div
            key={`${viewMode}:${selectedFolderId ?? 'all'}:${selectedTag ?? 'none'}`}
            className="animate-content-fade h-full"
          >
          {viewMode === 'trash' ? (
            trashedNotes.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--bg-secondary)] text-[var(--text-faint)]">
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="text-base font-semibold text-[var(--text-normal)]">
                  Thùng rác trống
                </h2>
                <p className="mt-1 max-w-[240px] text-xs leading-5 text-[var(--text-muted)]">
                  Các ghi chú đã xóa sẽ xuất hiện tại đây để bạn khôi phục hoặc
                  xóa hẳn khỏi máy này.
                </p>
              </div>
            ) : filteredTrashedNotes.length === 0 ? (
              <div className="p-6 text-center">
                <p className="text-sm font-medium text-[var(--text-muted)]">
                  Không tìm thấy ghi chú đã xóa phù hợp.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {filteredTrashedNotes.map((note, index) => {
                  const isSelected = selectedTrashedNoteId === note.id;
                  const isConfirmingPurge = confirmPurgeId === note.id;

                  return (
                    <li
                      key={note.id}
                      style={{
                        animationDelay: `${Math.min(index, 8) * 18}ms`,
                      }}
                      className={`animate-list-item px-3.5 py-3 transition-colors duration-150 ${
                        isSelected
                          ? 'bg-[var(--accent-subtle)]'
                          : 'hover:bg-[var(--bg-secondary)]/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedTrashedNoteId(note.id)}
                        className="w-full text-left"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-1 text-sm font-semibold text-[var(--text-normal)]">
                            {note.title.trim() || 'Ghi chú không tiêu đề'}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                          Đã xóa: {formatDeletedTimestamp(note.deletedAt)}
                        </p>
                        <p className="mt-1 line-clamp-2 text-xs text-[var(--text-muted)]">
                          {getPreviewSnippet(note.content)}
                        </p>
                      </button>

                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleRestoreTrashedNote(note.id)}
                          className="btn-press inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-2.5 py-1 text-xs font-medium text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] md:min-h-[30px]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Khôi phục</span>
                        </button>

                        {isConfirmingPurge ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleConfirmPurgeNote(note.id)}
                              className="btn-press inline-flex min-h-[36px] items-center rounded-lg bg-[var(--status-danger-solid)] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[var(--status-danger-solid-hover)] md:min-h-[30px]"
                            >
                              Xác nhận
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmPurgeId(null)}
                              className="btn-press inline-flex min-h-[36px] items-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[30px]"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmPurgeId(note.id)}
                            className="btn-press inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2.5 py-1 text-xs font-medium text-[var(--status-danger-fg)] hover:brightness-95 md:min-h-[30px]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Xóa hẳn</span>
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          ) : activeNotes.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--bg-secondary)] text-[var(--accent)]">
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-base font-semibold text-[var(--text-normal)]">
                Chưa có ghi chú nào
              </h2>
              <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
                Bắt đầu với một ghi chú mới hoặc tạo sẵn 5 ghi chú mẫu về kiến
                trúc MeshNote.
              </p>
              <div className="mt-4 flex w-full max-w-[230px] flex-col gap-2">
                <button
                  type="button"
                  disabled={seedingBusy}
                  aria-label="Tạo 5 ghi chú mẫu"
                  onClick={handleSeedClick}
                  className="btn-interactive inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-solid)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-solid-fg)] hover:bg-[var(--accent-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {seedingBusy
                      ? 'Đang tạo ghi chú mẫu...'
                      : 'Tạo 5 ghi chú mẫu'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleCreateNoteClick}
                  className="btn-interactive inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)] md:min-h-[36px] md:bg-[var(--bg-primary)]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tạo ghi chú đầu tiên</span>
                </button>
              </div>
            </div>
          ) : filteredNotes.length === 0 ? (
            <div className="p-6 text-center">
              <p className="text-sm font-medium text-[var(--text-muted)]">
                Không tìm thấy ghi chú phù hợp.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedTag(null);
                  setSelectedFolderId(null);
                }}
                className="mt-2 text-xs font-semibold text-[var(--accent)] hover:text-[var(--accent-hover)] hover:underline"
              >
                Xóa bộ lọc
              </button>
            </div>
          ) : (
            <ul className="grid grid-cols-2 gap-2.5 px-3 pb-4 md:block md:divide-y md:divide-[var(--border-subtle)] md:p-0">
              {filteredNotes.map((note, index) => {
                const isSelected = note.id === selectedNoteId;
                const combinedTags = noteTagsMap.get(note.id) ?? note.tags;
                const checklistItems = extractChecklistPreview(note.content);
                return (
                  <li
                    key={note.id}
                    style={{ animationDelay: `${Math.min(index, 8) * 18}ms` }}
                    className="animate-list-item min-w-0"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectNoteItem(note.id)}
                      className={`card-interactive group flex h-full w-full flex-col justify-between rounded-2xl border p-3.5 text-left shadow-[0_2px_10px_-3px_rgba(18,19,24,0.07)] transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-[var(--ease-out)] md:block md:h-auto md:rounded-none md:border-0 md:border-l-2 md:px-3.5 md:py-3 md:shadow-none md:hover:translate-y-0 md:active:scale-[0.995] ${
                        isSelected
                          ? 'border-[var(--accent)]/40 bg-[var(--accent-subtle)] md:border-l-[var(--accent)] md:bg-[var(--accent-subtle)]'
                          : 'border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)] md:border-l-transparent md:bg-transparent md:hover:bg-[var(--bg-secondary)]'
                      }`}
                    >
                      <div className="min-w-0 transition-transform duration-200 ease-[var(--ease-out)] md:group-hover:translate-x-0.5">
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-2 text-sm font-semibold text-[var(--text-normal)] md:line-clamp-1">
                            {note.title.trim() || 'Ghi chú không tiêu đề'}
                          </span>
                          {note.syncStatus === 'conflict' && (
                            <AlertTriangle
                              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-conflict-fg)]"
                              aria-label="Có xung đột phiên bản"
                            />
                          )}
                        </div>

                        {checklistItems.length > 0 ? (
                          <div className="mt-2 space-y-1.5">
                            {checklistItems.map((item, idx) => (
                              <div
                                key={`${note.id}-chk-${idx}`}
                                className="flex items-start gap-1.5 text-xs leading-snug"
                              >
                                <span
                                  aria-hidden="true"
                                  className={`mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border ${
                                    item.checked
                                      ? 'border-[var(--accent-solid)] bg-[var(--accent-solid)] text-[var(--accent-solid-fg)]'
                                      : 'border-[var(--border-strong)] bg-transparent'
                                  }`}
                                >
                                  {item.checked && (
                                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                                  )}
                                </span>
                                <span
                                  className={`line-clamp-1 ${
                                    item.checked
                                      ? 'text-[var(--text-faint)] line-through'
                                      : 'text-[var(--text-muted)]'
                                  }`}
                                >
                                  {item.text}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-[var(--text-muted)] md:mt-1 md:line-clamp-2">
                            {getPreviewSnippet(note.content)}
                          </p>
                        )}
                      </div>

                      {combinedTags.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1 md:mt-2">
                          {combinedTags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              style={getPastelTagStyle(tag)}
                              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          </div>
        </div>
      </section>

      {/* Right Column: Markdown Editor or Trash Preview */}
      <main
        aria-label="Trình soạn thảo ghi chú"
        className={`${
          showEditorOnMobile ? 'flex' : 'hidden md:flex'
        } min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-primary)]`}
      >
        {viewMode === 'trash' ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--bg-secondary)] text-[var(--text-muted)]">
              <Trash2 className="h-5 w-5" aria-hidden="true" />
            </div>
            {selectedTrashedNote ? (
              <div
                key={selectedTrashedNote.id}
                className="animate-content-fade w-full max-w-md space-y-4"
              >
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text-normal)]">
                    Ghi chú này đang ở trong Thùng rác
                  </h2>
                  <p className="mt-1 text-sm font-medium text-[var(--text-normal)]">
                    {selectedTrashedNote.title.trim() ||
                      'Ghi chú không tiêu đề'}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                    Đã xóa: {formatDeletedTimestamp(selectedTrashedNote.deletedAt)}
                  </p>
                </div>

                <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3.5 text-left text-xs leading-relaxed text-[var(--text-muted)]">
                  {getPreviewSnippet(selectedTrashedNote.content)}
                </p>

                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      handleRestoreTrashedNote(selectedTrashedNote.id)
                    }
                    className="btn-interactive inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Khôi phục ghi chú</span>
                  </button>

                  {confirmPurgeId === `pane-${selectedTrashedNote.id}` ? (
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleConfirmPurgeNote(selectedTrashedNote.id)
                        }
                        className="btn-interactive inline-flex min-h-[38px] items-center rounded-lg bg-[var(--status-danger-solid)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--status-danger-solid-hover)]"
                      >
                        Xác nhận xóa hẳn
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmPurgeId(null)}
                        className="btn-press inline-flex min-h-[38px] items-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)]"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmPurgeId(`pane-${selectedTrashedNote.id}`)
                      }
                      className="btn-interactive inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-1.5 text-xs font-semibold text-[var(--status-danger-fg)] hover:brightness-95"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Xóa hẳn khỏi máy</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div key="trash-empty" className="animate-content-fade max-w-sm">
                <h2 className="text-base font-semibold text-[var(--text-normal)]">
                  Thùng rác (<span className="tabular-nums">{trashedNotes.length}</span>)
                </h2>
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                  Chọn một ghi chú đã xóa để khôi phục về không gian làm việc
                  hoặc xóa hẳn khỏi thiết bị này.
                </p>
              </div>
            )}
          </div>
        ) : (
          <MarkdownEditor
            note={selectedNote}
            folders={activeFolders}
            allNotes={activeNotes}
            onChange={(noteId, patch) => {
              void onUpdateNote(noteId, patch);
            }}
            onDelete={(noteId) => {
              void onDeleteNote(noteId);
              setMobileView('list');
            }}
            onBackMobile={() => setMobileView('list')}
            onOpenSyncConflict={onOpenConflictModal}
            onSelectNote={handleSelectNoteItem}
            onOpenOrCreateWikilink={onOpenOrCreateWikilink}
          />
        )}
      </main>
    </div>
  );
}
