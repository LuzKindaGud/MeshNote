import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  FileText,
  Folder,
  FolderPlus,
  Menu,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { FolderRecord, NoteRecord } from '../types/index';
import { MarkdownEditor } from './MarkdownEditor';

export interface NotesWorkspaceProps {
  folders: FolderRecord[];
  notes: NoteRecord[];
  selectedNoteId: string | null;
  onSelectNote: (noteId: string | null) => void;
  onCreateFolder: (name: string) => void | Promise<unknown>;
  onRenameFolder: (folderId: string, name: string) => void | Promise<unknown>;
  onDeleteFolder: (folderId: string) => void | Promise<unknown>;
  onCreateNote: (folderId: string | null) => void | Promise<unknown>;
  onUpdateNote: (
    noteId: string,
    patch: Partial<Pick<NoteRecord, 'folderId' | 'title' | 'content' | 'tags'>>
  ) => void | Promise<unknown>;
  onDeleteNote: (noteId: string) => void | Promise<unknown>;
  onSeedSampleNotes: () => void | Promise<unknown>;
  onOpenConflictModal?: (noteId: string) => void;
  isSeeding?: boolean;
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
  onSeedSampleNotes,
  onOpenConflictModal,
  isSeeding = false,
}: NotesWorkspaceProps) {
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileView, setMobileView] = useState<'list' | 'editor'>('list');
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

  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const note of activeNotes) {
      for (const tag of note.tags) {
        tagSet.add(tag);
      }
    }
    return Array.from(tagSet).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [activeNotes]);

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
    return activeNotes.filter((note) => {
      if (selectedFolderId !== null && note.folderId !== selectedFolderId) {
        return false;
      }
      if (selectedTag !== null && !note.tags.includes(selectedTag)) {
        return false;
      }
      if (query.length > 0) {
        const matchesTitle = note.title.toLowerCase().includes(query);
        const matchesContent = note.content.toLowerCase().includes(query);
        const matchesTag = note.tags.some((tag) =>
          tag.toLowerCase().includes(query)
        );
        if (!matchesTitle && !matchesContent && !matchesTag) {
          return false;
        }
      }
      return true;
    });
  }, [activeNotes, searchQuery, selectedFolderId, selectedTag]);

  const selectedNote = useMemo(
    () => activeNotes.find((note) => note.id === selectedNoteId) ?? null,
    [activeNotes, selectedNoteId]
  );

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

  const handleCreateNoteClick = async () => {
    await onCreateNote(selectedFolderId);
    setMobileView('editor');
  };

  const handleSelectNoteItem = (noteId: string) => {
    onSelectNote(noteId);
    setMobileView('editor');
  };

  const showEditorOnMobile = mobileView === 'editor' && selectedNote !== null;

  return (
    <div className="relative flex min-h-0 flex-1 bg-slate-50 text-slate-900">
      {mobileDrawerOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileDrawerOpen(false)}
          className="fixed inset-0 z-30 bg-slate-900/30 md:hidden"
        />
      )}

      <aside
        aria-label="Thư mục và thẻ"
        className={
          mobileDrawerOpen
            ? 'fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-slate-200 bg-white shadow-xl md:static md:z-auto md:w-64 md:bg-slate-50/80 md:shadow-none'
            : 'hidden md:flex md:w-64 md:shrink-0 md:flex-col md:border-r md:border-slate-200 md:bg-slate-50/80'
        }
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Thư mục
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIsCreatingFolder((prev) => !prev)}
              aria-label="Tạo thư mục"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tạo thư mục</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(false)}
              aria-label="Đóng ngăn thư mục"
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 md:hidden"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2.5 space-y-4">
          {isCreatingFolder && (
            <form
              onSubmit={handleCreateFolderSubmit}
              className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white p-1.5"
            >
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(event) => setNewFolderName(event.target.value)}
                placeholder="Tên thư mục mới..."
                aria-label="Tên thư mục mới"
                className="min-w-0 flex-1 bg-transparent px-1.5 py-0.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Lưu thư mục mới"
                className="rounded bg-slate-900 p-1 text-white hover:bg-slate-800"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          )}

          <ul className="space-y-1">
            <li className="flex items-center justify-between rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setSelectedFolderId(null);
                  setMobileDrawerOpen(false);
                }}
                className={`flex flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium transition-colors ${
                  selectedFolderId === null
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Tất cả ghi chú</span>
              </button>
              <span className="px-2 text-xs font-medium text-slate-500">
                {activeNotes.length}
              </span>
            </li>

            {activeFolders.map((folder) => {
              const isSelected = selectedFolderId === folder.id;
              const isRenaming = renamingFolderId === folder.id;

              if (isRenaming) {
                return (
                  <li key={folder.id}>
                    <form
                      onSubmit={(event) =>
                        handleRenameFolderSubmit(event, folder.id)
                      }
                      className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white p-1"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        aria-label={`Đổi tên ${folder.name}`}
                        className="min-w-0 flex-1 px-1.5 py-0.5 text-sm text-slate-900 focus:outline-none"
                      />
                      <button
                        type="submit"
                        aria-label="Lưu tên thư mục"
                        className="rounded bg-slate-900 p-1 text-white"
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
                  className={`group flex items-center gap-1 rounded-lg pr-1 transition-colors ${
                    isSelected
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFolderId(folder.id);
                      setMobileDrawerOpen(false);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left text-sm font-medium"
                  >
                    <Folder className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{folder.name}</span>
                  </button>

                  <span
                    className={`text-xs ${
                      isSelected ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {folderNoteCounts.get(folder.id) ?? 0}
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      setRenamingFolderId(folder.id);
                      setRenameDraft(folder.name);
                    }}
                    aria-label={`Đổi tên thư mục ${folder.name}`}
                    className={`rounded p-1 opacity-70 hover:opacity-100 ${
                      isSelected ? 'hover:bg-slate-800' : 'hover:bg-slate-300/60'
                    }`}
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
                    className={`rounded p-1 opacity-70 hover:opacity-100 ${
                      isSelected
                        ? 'hover:bg-slate-800 hover:text-rose-300'
                        : 'hover:bg-rose-100 hover:text-rose-700'
                    }`}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>

          <section aria-label="Thẻ" className="border-t border-slate-200 pt-3">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Thẻ</span>
              </span>
              {selectedTag && (
                <button
                  type="button"
                  onClick={() => setSelectedTag(null)}
                  className="text-xs font-medium text-sky-700 hover:underline"
                >
                  Bỏ lọc
                </button>
              )}
            </div>

            {allTags.length === 0 ? (
              <p className="px-1 text-xs text-slate-500">Chưa có thẻ nào</p>
            ) : (
              <div className="flex flex-wrap gap-1.5 px-1">
                {allTags.map((tag) => {
                  const active = selectedTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        setSelectedTag(active ? null : tag);
                        setMobileDrawerOpen(false);
                      }}
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-100'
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
      </aside>

      <section
        aria-label="Danh sách ghi chú"
        className={`${
          showEditorOnMobile ? 'hidden md:flex' : 'flex'
        } min-h-0 w-full shrink-0 flex-col border-r border-slate-200 bg-white md:w-80`}
      >
        <div className="space-y-2 border-b border-slate-200 p-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Mở thư mục"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 md:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
              <span>Thư mục</span>
            </button>

            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Tìm kiếm ghi chú..."
                aria-label="Tìm kiếm ghi chú"
                className="w-full rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={handleCreateNoteClick}
              aria-label="Tạo ghi chú mới"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Ghi chú</span>
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {activeNotes.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                Chưa có ghi chú nào
              </h2>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                Bắt đầu với một ghi chú mới hoặc tạo sẵn 5 ghi chú mẫu về kiến
                trúc MeshNote.
              </p>
              <div className="mt-4 flex flex-col gap-2 w-full max-w-[230px]">
                <button
                  type="button"
                  disabled={seedingBusy}
                  aria-label="Tạo 5 ghi chú mẫu"
                  onClick={handleSeedClick}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {seedingBusy ? 'Đang tạo ghi chú mẫu...' : 'Tạo 5 ghi chú mẫu'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleCreateNoteClick}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tạo ghi chú đầu tiên</span>
                </button>
              </div>
            </div>
          ) : filteredNotes.length === 0 ? (
            <div className="p-6 text-center">
              <p className="text-sm font-medium text-slate-700">
                Không tìm thấy ghi chú phù hợp.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedTag(null);
                  setSelectedFolderId(null);
                }}
                className="mt-2 text-xs font-semibold text-sky-700 hover:underline"
              >
                Xóa bộ lọc
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {filteredNotes.map((note) => {
                const isSelected = note.id === selectedNoteId;
                return (
                  <li key={note.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectNoteItem(note.id)}
                      className={`w-full px-4 py-3 text-left transition-colors ${
                        isSelected
                          ? 'bg-sky-50/80 ring-1 ring-inset ring-sky-200'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-1 text-sm font-semibold text-slate-900">
                          {note.title.trim() || 'Ghi chú không tiêu đề'}
                        </span>
                        {note.syncStatus === 'conflict' && (
                          <AlertTriangle
                            className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                            aria-label="Có xung đột phiên bản"
                          />
                        )}
                      </div>

                      <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                        {getPreviewSnippet(note.content)}
                      </p>

                      {note.tags.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {note.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600"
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
      </section>

      <main
        aria-label="Trình soạn thảo ghi chú"
        className={`${
          showEditorOnMobile ? 'flex' : 'hidden md:flex'
        } min-h-0 min-w-0 flex-1 flex-col bg-white`}
      >
        <MarkdownEditor
          note={selectedNote}
          folders={activeFolders}
          onChange={(noteId, patch) => {
            void onUpdateNote(noteId, patch);
          }}
          onDelete={(noteId) => {
            void onDeleteNote(noteId);
            setMobileView('list');
          }}
          onBackMobile={() => setMobileView('list')}
          onOpenSyncConflict={onOpenConflictModal}
        />
      </main>
    </div>
  );
}
