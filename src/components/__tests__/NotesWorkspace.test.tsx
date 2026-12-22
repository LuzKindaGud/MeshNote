import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FolderRecord, NoteRecord } from '../../types/index';
import type { SyncCoordinatorState } from '../../sync/syncCoordinator';
import { MarkdownEditor } from '../MarkdownEditor';
import { MobileBottomNav } from '../MobileBottomNav';
import { NotesWorkspace } from '../NotesWorkspace';
import { SettingsModal } from '../SettingsModal';
import { TopBar } from '../TopBar';

function makeFolder(overrides: Partial<FolderRecord> = {}): FolderRecord {
  return {
    id: overrides.id ?? 'folder-1',
    name: overrides.name ?? 'Nghiên cứu',
    parentId: null,
    updatedAt: overrides.updatedAt ?? 1_700_000_000_000,
    updatedBy: 'dev-1',
    deletedAt: overrides.deletedAt ?? null,
    syncStatus: overrides.syncStatus ?? 'local',
    lastMailboxUpdatedAt: null,
  };
}

function makeNote(overrides: Partial<NoteRecord> = {}): NoteRecord {
  return {
    id: overrides.id ?? 'note-1',
    folderId: overrides.folderId ?? null,
    title: overrides.title ?? 'Ghi chú mẫu',
    content: overrides.content ?? 'Nội dung mặc định',
    tags: overrides.tags ?? [],
    version: overrides.version ?? 1,
    contentHash: overrides.contentHash ?? 'hash-1',
    baseHash: overrides.baseHash ?? null,
    ancestorHashes: overrides.ancestorHashes ?? [],
    lastMailboxHash: overrides.lastMailboxHash ?? null,
    updatedAt: overrides.updatedAt ?? 1_700_000_000_000,
    updatedBy: 'dev-1',
    deletedAt: overrides.deletedAt ?? null,
    syncStatus: overrides.syncStatus ?? 'local',
    purgedLocally: overrides.purgedLocally,
  };
}

function makeSyncState(
  overrides: Partial<SyncCoordinatorState> = {}
): SyncCoordinatorState {
  return {
    mode: 'local',
    pairing: null,
    peerOnline: false,
    peerName: null,
    pendingApproval: null,
    conflictCount: 0,
    logs: [],
    lastSyncAt: null,
    isSyncing: false,
    syncRevision: 0,
    ...overrides,
  };
}

describe('NotesWorkspace UI & Components', () => {
  it('renders_empty_state_with_sample_seed_button', async () => {
    const user = userEvent.setup();
    const onSeedSampleNotes = vi.fn().mockResolvedValue(undefined);

    render(
      <NotesWorkspace
        folders={[]}
        notes={[]}
        selectedNoteId={null}
        onSelectNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onRenameFolder={vi.fn()}
        onDeleteFolder={vi.fn()}
        onCreateNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onSeedSampleNotes={onSeedSampleNotes}
      />
    );

    const seedButton = screen.getByRole('button', {
      name: /Tạo 5 ghi chú mẫu/i,
    });
    expect(seedButton).toBeEnabled();

    await user.click(seedButton);
    expect(onSeedSampleNotes).toHaveBeenCalledTimes(1);
  });

  it('disables sample seed button while seeding is in progress', async () => {
    const user = userEvent.setup();
    let resolveSeed!: () => void;
    const onSeedSampleNotes = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSeed = resolve;
        })
    );

    const { rerender } = render(
      <NotesWorkspace
        folders={[]}
        notes={[]}
        selectedNoteId={null}
        onSelectNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onRenameFolder={vi.fn()}
        onDeleteFolder={vi.fn()}
        onCreateNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onSeedSampleNotes={onSeedSampleNotes}
      />
    );

    const seedButton = screen.getByRole('button', {
      name: /Tạo 5 ghi chú mẫu/i,
    });

    await user.click(seedButton);
    expect(onSeedSampleNotes).toHaveBeenCalledTimes(1);
    expect(seedButton).toBeDisabled();

    await user.click(seedButton);
    expect(onSeedSampleNotes).toHaveBeenCalledTimes(1);

    resolveSeed();
    await waitFor(() => {
      expect(seedButton).toBeEnabled();
    });

    rerender(
      <NotesWorkspace
        folders={[]}
        notes={[]}
        selectedNoteId={null}
        onSelectNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onRenameFolder={vi.fn()}
        onDeleteFolder={vi.fn()}
        onCreateNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onSeedSampleNotes={onSeedSampleNotes}
        isSeeding={true}
      />
    );
    expect(
      screen.getByRole('button', { name: /Tạo 5 ghi chú mẫu/i })
    ).toBeDisabled();
  });

  it('creates_folder_creates_note_edits_markdown_and_toggles_preview', async () => {
    const user = userEvent.setup();

    function StatefulHarness() {
      const [folders, setFolders] = useState<FolderRecord[]>([]);
      const [notes, setNotes] = useState<NoteRecord[]>([]);
      const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);

      return (
        <NotesWorkspace
          folders={folders}
          notes={notes}
          selectedNoteId={selectedNoteId}
          onSelectNote={setSelectedNoteId}
          onCreateFolder={(name) => {
            const created = makeFolder({
              id: `folder-${folders.length + 1}`,
              name,
            });
            setFolders((prev) => [...prev, created]);
          }}
          onRenameFolder={(folderId, name) => {
            setFolders((prev) =>
              prev.map((f) => (f.id === folderId ? { ...f, name } : f))
            );
          }}
          onDeleteFolder={(folderId) => {
            setFolders((prev) =>
              prev.map((f) =>
                f.id === folderId ? { ...f, deletedAt: Date.now() } : f
              )
            );
          }}
          onCreateNote={(folderId) => {
            const created = makeNote({
              id: `note-${notes.length + 1}`,
              folderId,
              title: '',
              content: '',
              tags: [],
            });
            setNotes((prev) => [created, ...prev]);
            setSelectedNoteId(created.id);
          }}
          onUpdateNote={(noteId, patch) => {
            setNotes((prev) =>
              prev.map((n) => (n.id === noteId ? { ...n, ...patch } : n))
            );
          }}
          onDeleteNote={(noteId) => {
            setNotes((prev) =>
              prev.map((n) =>
                n.id === noteId ? { ...n, deletedAt: Date.now() } : n
              )
            );
            setSelectedNoteId(null);
          }}
          onSeedSampleNotes={vi.fn()}
        />
      );
    }

    render(<StatefulHarness />);

    await user.click(screen.getByRole('button', { name: /Tạo thư mục/i }));
    const folderInput = screen.getByLabelText(/Tên thư mục mới/i);
    await user.type(folderInput, 'Kiến trúc P2P{enter}');

    const folderBtn = screen.getByRole('button', { name: 'Kiến trúc P2P' });
    await user.click(folderBtn);

    await user.click(screen.getByRole('button', { name: /Tạo ghi chú mới/i }));

    const markdownTextarea = screen.getByLabelText(/Nội dung Markdown/i);
    await user.type(markdownTextarea, '# Tiêu đề kiểm thử');

    await user.click(screen.getByRole('button', { name: 'Xem trước' }));
    const heading = screen.getByRole('heading', {
      level: 1,
      name: 'Tiêu đề kiểm thử',
    });
    expect(heading).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Chia đôi' }));
    expect(screen.getByLabelText(/Nội dung Markdown/i)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Tiêu đề kiểm thử' })
    ).toBeInTheDocument();

    const textarea = screen.getByLabelText(/Nội dung Markdown/i);
    expect(textarea.className).toContain('min-h-0');
    expect(textarea.className).not.toContain('min-h-[280px]');
    const splitGrid = textarea.parentElement?.parentElement;
    expect(splitGrid?.className).toContain('grid-rows-2');
    expect(splitGrid?.className).toContain('lg:grid-rows-1');
  });

  it('filters_notes_by_search_query_and_tags', async () => {
    const user = userEvent.setup();
    const folders = [
      makeFolder({ id: 'f-p2p', name: 'P2P' }),
      makeFolder({ id: 'f-ai', name: 'AI' }),
    ];
    const notes = [
      makeNote({
        id: 'n-1',
        folderId: 'f-p2p',
        title: 'WebRTC DataChannel',
        content: 'Truyền dữ liệu ngang hàng',
        tags: ['webrtc', 'sync'],
        updatedAt: 3000,
      }),
      makeNote({
        id: 'n-2',
        folderId: 'f-ai',
        title: 'Đồ thị tri thức',
        content: 'Phân tích ngữ nghĩa bằng Gemini',
        tags: ['ai', 'graph'],
        updatedAt: 2000,
      }),
      makeNote({
        id: 'n-3',
        folderId: 'f-ai',
        title: 'Ghi chú đã xóa',
        content: 'Không được hiển thị',
        tags: ['deleted'],
        deletedAt: 1000,
        updatedAt: 4000,
      }),
    ];

    render(
      <NotesWorkspace
        folders={folders}
        notes={notes}
        selectedNoteId="n-1"
        onSelectNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onRenameFolder={vi.fn()}
        onDeleteFolder={vi.fn()}
        onCreateNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onSeedSampleNotes={vi.fn()}
      />
    );

    expect(screen.queryByText('Ghi chú đã xóa')).not.toBeInTheDocument();
    expect(screen.getByText('WebRTC DataChannel')).toBeInTheDocument();
    expect(screen.getByText('Đồ thị tri thức')).toBeInTheDocument();

    const searchInput = screen.getByLabelText(/Tìm kiếm ghi chú/i);
    await user.type(searchInput, 'Gemini');
    expect(screen.queryByText('WebRTC DataChannel')).not.toBeInTheDocument();
    expect(screen.getByText('Đồ thị tri thức')).toBeInTheDocument();

    await user.clear(searchInput);
    expect(screen.getByText('WebRTC DataChannel')).toBeInTheDocument();

    const tagSection = screen.getByRole('region', { name: /Thẻ/i });
    await user.click(within(tagSection).getByRole('button', { name: '#webrtc' }));
    expect(screen.getByText('WebRTC DataChannel')).toBeInTheDocument();
    expect(screen.queryByText('Đồ thị tri thức')).not.toBeInTheDocument();
  });

  it('supports MarkdownEditor null state, tags, conflict action, and delete confirmation', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onDelete = vi.fn();
    const onOpenSyncConflict = vi.fn();

    const { rerender } = render(
      <MarkdownEditor
        note={null}
        folders={[]}
        onChange={onChange}
        onDelete={onDelete}
      />
    );
    expect(screen.getByText(/Chọn một ghi chú/i)).toBeInTheDocument();

    const note = makeNote({
      id: 'n-conflict',
      title: 'Bản xung đột',
      content: 'Nội dung',
      tags: ['e2ee'],
      syncStatus: 'conflict',
    });

    rerender(
      <MarkdownEditor
        note={note}
        folders={[makeFolder({ id: 'f-1', name: 'Bảo mật' })]}
        onChange={onChange}
        onDelete={onDelete}
        onOpenSyncConflict={onOpenSyncConflict}
      />
    );

    await user.click(screen.getByRole('button', { name: /Xung đột/i }));
    expect(onOpenSyncConflict).toHaveBeenCalledWith('n-conflict');

    const tagInput = screen.getByLabelText(/Thêm thẻ/i);
    await user.type(tagInput, '#sync{enter}');
    expect(onChange).toHaveBeenCalledWith('n-conflict', {
      tags: ['e2ee', 'sync'],
    });

    await user.click(screen.getByRole('button', { name: /Xóa thẻ e2ee/i }));
    expect(onChange).toHaveBeenCalledWith('n-conflict', { tags: [] });

    await user.click(screen.getByRole('button', { name: /Xóa ghi chú/i }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /Xác nhận/i }));
    expect(onDelete).toHaveBeenCalledWith('n-conflict');
  });

  it('renders TopBar tabs, all sync status badges, and triggers callbacks', async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();
    const onOpenSyncModal = vi.fn();
    const onOpenSettings = vi.fn();

    const { rerender } = render(
      <TopBar
        activeTab="notes"
        onTabChange={onTabChange}
        syncState={makeSyncState({ mode: 'local' })}
        onOpenSyncModal={onOpenSyncModal}
        onOpenSettings={onOpenSettings}
      />
    );

    expect(screen.getByText('MeshNote')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Chế độ Cục bộ/i })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Đồ thị tri thức/i }));
    expect(onTabChange).toHaveBeenCalledWith('graph');

    await user.click(screen.getByRole('button', { name: /Chế độ Cục bộ/i }));
    expect(onOpenSyncModal).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Cài đặt/i }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    rerender(
      <TopBar
        activeTab="graph"
        onTabChange={onTabChange}
        syncState={makeSyncState({ mode: 'waiting' })}
        onOpenSyncModal={onOpenSyncModal}
        onOpenSettings={onOpenSettings}
      />
    );
    expect(screen.getByRole('button', { name: /Đang chờ peer/i })).toBeInTheDocument();

    rerender(
      <TopBar
        activeTab="graph"
        onTabChange={onTabChange}
        syncState={makeSyncState({ mode: 'p2p', peerOnline: true })}
        onOpenSyncModal={onOpenSyncModal}
        onOpenSettings={onOpenSettings}
      />
    );
    expect(screen.getByRole('button', { name: /P2P Trực tiếp/i })).toBeInTheDocument();

    rerender(
      <TopBar
        activeTab="graph"
        onTabChange={onTabChange}
        syncState={makeSyncState({ mode: 'mailbox' })}
        onOpenSyncModal={onOpenSyncModal}
        onOpenSettings={onOpenSettings}
      />
    );
    expect(screen.getByRole('button', { name: /Hộp thư E2EE/i })).toBeInTheDocument();

    rerender(
      <TopBar
        activeTab="graph"
        onTabChange={onTabChange}
        syncState={makeSyncState({ mode: 'offline' })}
        onOpenSyncModal={onOpenSyncModal}
        onOpenSettings={onOpenSettings}
      />
    );
    expect(screen.getByRole('button', { name: /Offline/i })).toBeInTheDocument();

    rerender(
      <TopBar
        activeTab="graph"
        onTabChange={onTabChange}
        syncState={makeSyncState({ mode: 'p2p', conflictCount: 2 })}
        onOpenSyncModal={onOpenSyncModal}
        onOpenSettings={onOpenSettings}
      />
    );
    expect(screen.getByRole('button', { name: /Xung đột \(2\)/i })).toBeInTheDocument();
  });

  it('renders SettingsModal, saves settings, handles JSON backup, and disables seeding when busy', async () => {
    const user = userEvent.setup();
    const onSaveSettings = vi.fn().mockResolvedValue(undefined);
    const onExportJson = vi.fn().mockResolvedValue(undefined);
    const onImportJson = vi.fn().mockResolvedValue(undefined);
    const onSeedSampleNotes = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const { rerender } = render(
      <SettingsModal
        isOpen={true}
        onClose={onClose}
        deviceName="Laptop-A"
        customGeminiKey={null}
        onSaveSettings={onSaveSettings}
        onExportJson={onExportJson}
        onImportJson={onImportJson}
        onSeedSampleNotes={onSeedSampleNotes}
      />
    );

    const deviceInput = screen.getByLabelText(/Tên thiết bị/i);
    await user.clear(deviceInput);
    await user.type(deviceInput, 'ThinkPad-VKU');

    const keyInput = screen.getByLabelText(/Gemini API Key/i);
    await user.type(keyInput, 'AIzaTestKey123');

    await user.click(screen.getByRole('button', { name: /Lưu cài đặt/i }));
    expect(onSaveSettings).toHaveBeenCalledWith({
      deviceName: 'ThinkPad-VKU',
      customGeminiKey: 'AIzaTestKey123',
    });

    await user.click(screen.getByRole('button', { name: /Xuất JSON/i }));
    expect(onExportJson).toHaveBeenCalledTimes(1);

    const fileInput = screen.getByLabelText(/Nhập JSON/i);
    const jsonFile = new File(
      ['{"schema":"meshnote-workspace-v1","exportedAt":1,"folders":[],"notes":[]}'],
      'backup.json',
      { type: 'application/json' }
    );
    await user.upload(fileInput, jsonFile);
    await waitFor(() => {
      expect(onImportJson).toHaveBeenCalledTimes(1);
    });

    rerender(
      <SettingsModal
        isOpen={true}
        onClose={onClose}
        deviceName="ThinkPad-VKU"
        customGeminiKey="AIzaTestKey123"
        onSaveSettings={onSaveSettings}
        onExportJson={onExportJson}
        onImportJson={onImportJson}
        onSeedSampleNotes={onSeedSampleNotes}
        isSeeding={true}
      />
    );
    expect(
      screen.getByRole('button', { name: /Tạo 5 ghi chú mẫu/i })
    ).toBeDisabled();

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('max-h-[90vh]');
    expect(dialog.className).toContain('flex-col');
    expect(dialog.className).toContain('overflow-hidden');
    const scrollableBody = dialog.lastElementChild;
    expect(scrollableBody?.className).toContain('min-h-0');
    expect(scrollableBody?.className).toContain('flex-1');
    expect(scrollableBody?.className).toContain('overflow-y-auto');
  });

  it('supports Trash view with Restore and 2-step Purge confirmation', async () => {
    const user = userEvent.setup();
    const onRestoreNote = vi.fn();
    const onPurgeNote = vi.fn();

    const notes = [
      makeNote({
        id: 'n-active',
        title: 'Ghi chú hoạt động',
        content: 'Đang hoạt động',
      }),
      makeNote({
        id: 'n-trashed',
        title: 'Ghi chú trong thùng rác',
        content: 'Nội dung đã xóa mềm',
        deletedAt: 1_700_000_500_000,
      }),
      makeNote({
        id: 'n-purged',
        title: 'Ghi chú đã xóa hẳn',
        content: 'Không được hiện lại',
        deletedAt: 1_700_000_400_000,
        purgedLocally: true,
      }),
    ];

    render(
      <NotesWorkspace
        folders={[]}
        notes={notes}
        selectedNoteId="n-active"
        onSelectNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onRenameFolder={vi.fn()}
        onDeleteFolder={vi.fn()}
        onCreateNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onRestoreNote={onRestoreNote}
        onPurgeNote={onPurgeNote}
        onSeedSampleNotes={vi.fn()}
      />
    );

    expect(screen.queryByText('Ghi chú trong thùng rác')).not.toBeInTheDocument();
    expect(screen.queryByText('Ghi chú đã xóa hẳn')).not.toBeInTheDocument();
    const trashButton = screen.getByRole('button', { name: /Thùng rác/i });
    expect(within(trashButton.parentElement!).getByText('1')).toBeInTheDocument();

    await user.click(trashButton);

    expect(screen.getByText('Ghi chú trong thùng rác')).toBeInTheDocument();
    expect(screen.queryByText('Ghi chú đã xóa hẳn')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Khôi phục' }));
    expect(onRestoreNote).toHaveBeenCalledWith('n-trashed');

    await user.click(screen.getByRole('button', { name: 'Xóa hẳn' }));
    expect(onPurgeNote).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Xác nhận' }));
    expect(onPurgeNote).toHaveBeenCalledWith('n-trashed');
  });

  it('syncs inline #tags from note content into sidebar and tag filtering', async () => {
    const user = userEvent.setup();
    const notes = [
      makeNote({
        id: 'n-inline',
        title: 'Ghi chú bảo mật',
        content: 'Thiết kế mã hóa #e2ee và #p2p-sync (bỏ qua `#ignored`)',
        tags: [],
      }),
      makeNote({
        id: 'n-other',
        title: 'Ghi chú khác',
        content: 'Nội dung thường',
        tags: ['general'],
      }),
    ];

    render(
      <NotesWorkspace
        folders={[]}
        notes={notes}
        selectedNoteId="n-inline"
        onSelectNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onRenameFolder={vi.fn()}
        onDeleteFolder={vi.fn()}
        onCreateNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onSeedSampleNotes={vi.fn()}
      />
    );

    const tagSection = screen.getByRole('region', { name: /Thẻ/i });
    expect(within(tagSection).getByRole('button', { name: '#e2ee' })).toBeInTheDocument();
    expect(within(tagSection).getByRole('button', { name: '#p2p-sync' })).toBeInTheDocument();
    expect(within(tagSection).queryByRole('button', { name: '#ignored' })).not.toBeInTheDocument();

    await user.click(within(tagSection).getByRole('button', { name: '#e2ee' }));
    expect(screen.getByText('Ghi chú bảo mật')).toBeInTheDocument();
    expect(screen.queryByText('Ghi chú khác')).not.toBeInTheDocument();
  });

  it('inserts formatting via Markdown quick toolbar and shows E2EE mailbox badge', async () => {
    const user = userEvent.setup();

    function EditorHarness() {
      const [note, setNote] = useState<NoteRecord>(
        makeNote({
          id: 'n-fmt',
          title: 'Soạn thảo nhanh',
          content: 'hello',
          contentHash: 'hash-mailbox',
          lastMailboxHash: 'hash-mailbox',
          syncStatus: 'pending',
        })
      );

      return (
        <MarkdownEditor
          note={note}
          folders={[]}
          onChange={(_id, patch) => setNote((prev) => ({ ...prev, ...patch }))}
          onDelete={vi.fn()}
        />
      );
    }

    render(<EditorHarness />);

    expect(screen.getByText('Đã gửi Hộp thư E2EE')).toBeInTheDocument();

    const textarea = screen.getByLabelText(/Nội dung Markdown/i) as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(0, 5);

    await user.click(screen.getByRole('button', { name: 'In đậm' }));
    expect(textarea.value).toBe('**hello**');

    textarea.setSelectionRange(0, 0);
    await user.click(screen.getByRole('button', { name: 'Tiêu đề H2' }));
    expect(textarea.value).toBe('## **hello**');
  });

  it('supports [[wikilink]] autocomplete, clickable preview links, and Backlinks panel', async () => {
    const user = userEvent.setup();
    const onSelectNote = vi.fn();
    const onOpenOrCreateWikilink = vi.fn();

    const targetNote = makeNote({
      id: 'n-target',
      title: 'Kiến trúc WebRTC',
      content: 'Chi tiết DataChannel',
    });
    const linkingNote = makeNote({
      id: 'n-backlink',
      title: 'Tổng quan đồng bộ',
      content: 'Xem thêm [[Ghi chú chính]] để biết chi tiết.',
    });

    function WikilinkHarness() {
      const [note, setNote] = useState<NoteRecord>(
        makeNote({
          id: 'n-main',
          folderId: 'f-1',
          title: 'Ghi chú chính',
          content: '',
        })
      );

      return (
        <MarkdownEditor
          note={note}
          folders={[makeFolder({ id: 'f-1', name: 'Hệ thống' })]}
          allNotes={[note, targetNote, linkingNote]}
          onChange={(_id, patch) => setNote((prev) => ({ ...prev, ...patch }))}
          onDelete={vi.fn()}
          onSelectNote={onSelectNote}
          onOpenOrCreateWikilink={onOpenOrCreateWikilink}
        />
      );
    }

    render(<WikilinkHarness />);

    const textarea = screen.getByLabelText(/Nội dung Markdown/i) as HTMLTextAreaElement;
    await user.type(textarea, 'Tham khảo [[[[Web');

    const listbox = screen.getByRole('listbox', { name: /Gợi ý liên kết ghi chú/i });
    const option = within(listbox).getByRole('option', { name: 'Kiến trúc WebRTC' });
    await user.click(option);

    expect(textarea.value).toBe('Tham khảo [[Kiến trúc WebRTC]]');

    await user.type(textarea, ' và [[[[Ghi chú mới]]');
    await user.click(screen.getByRole('button', { name: 'Xem trước' }));

    const existingLink = screen.getByRole('link', { name: 'Kiến trúc WebRTC' });
    await user.click(existingLink);
    expect(onSelectNote).toHaveBeenCalledWith('n-target');

    const missingLink = screen.getByRole('link', { name: 'Ghi chú mới' });
    await user.click(missingLink);
    expect(onOpenOrCreateWikilink).toHaveBeenCalledWith('Ghi chú mới', 'f-1');

    const backlinksRegion = screen.getByRole('region', { name: /Liên kết ngược/i });
    expect(within(backlinksRegion).getByText(/Liên kết ngược \(1\)/i)).toBeInTheDocument();
    await user.click(within(backlinksRegion).getByRole('button', { name: 'Tổng quan đồng bộ' }));
    expect(onSelectNote).toHaveBeenCalledWith('n-backlink');
  });

  it('renders MobileBottomNav with active state, conflict badge, and hidden mode', async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();
    const onOpenSyncModal = vi.fn();

    const { rerender, container } = render(
      <MobileBottomNav
        activeTab="notes"
        onTabChange={onTabChange}
        syncState={makeSyncState({ mode: 'p2p', conflictCount: 3 })}
        onOpenSyncModal={onOpenSyncModal}
      />
    );

    expect(screen.getByRole('button', { name: 'Ghi chú' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(screen.getByText('3')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Đồ thị' }));
    expect(onTabChange).toHaveBeenCalledWith('graph');

    await user.click(screen.getByRole('button', { name: /Đồng bộ \(3 xung đột\)/i }));
    expect(onOpenSyncModal).toHaveBeenCalledTimes(1);

    rerender(
      <MobileBottomNav
        activeTab="notes"
        onTabChange={onTabChange}
        syncState={makeSyncState()}
        onOpenSyncModal={onOpenSyncModal}
        hidden={true}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('supports TopBar theme toggle and hiddenOnMobile prop', async () => {
    const user = userEvent.setup();
    const onToggleTheme = vi.fn();

    const { rerender } = render(
      <TopBar
        activeTab="notes"
        onTabChange={vi.fn()}
        syncState={makeSyncState()}
        onOpenSyncModal={vi.fn()}
        onOpenSettings={vi.fn()}
        theme="light"
        onToggleTheme={onToggleTheme}
        hiddenOnMobile={true}
      />
    );

    const header = screen.getByRole('banner');
    expect(header.className).toContain('hidden');
    expect(header.className).toContain('md:flex');

    const themeBtn = screen.getByRole('button', { name: 'Chuyển giao diện tối' });
    await user.click(themeBtn);
    expect(onToggleTheme).toHaveBeenCalledTimes(1);

    rerender(
      <TopBar
        activeTab="notes"
        onTabChange={vi.fn()}
        syncState={makeSyncState()}
        onOpenSyncModal={vi.fn()}
        onOpenSettings={vi.fn()}
        theme="dark"
        onToggleTheme={onToggleTheme}
        hiddenOnMobile={false}
      />
    );
    expect(
      screen.getByRole('button', { name: 'Chuyển giao diện sáng' })
    ).toBeInTheDocument();
  });

  it('shows neutral info feedback in SettingsModal when onSeedSampleNotes returns 0', async () => {
    const user = userEvent.setup();
    const onSeedZero = vi.fn().mockResolvedValue(0);

    render(
      <SettingsModal
        isOpen={true}
        onClose={vi.fn()}
        deviceName="Laptop-A"
        customGeminiKey={null}
        onSaveSettings={vi.fn()}
        onExportJson={vi.fn()}
        onImportJson={vi.fn()}
        onSeedSampleNotes={onSeedZero}
      />
    );

    await user.click(screen.getByRole('button', { name: /Tạo 5 ghi chú mẫu/i }));
    expect(onSeedZero).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText(
        /Đã có sẵn ghi chú trong không gian làm việc nên không tạo thêm ghi chú mẫu/i
      )
    ).toBeInTheDocument();
  });

  it('renders MeshNote SVG icon, Space Grotesk brand font, and responsive Settings button in TopBar', () => {
    const { rerender } = render(
      <TopBar
        activeTab="notes"
        onTabChange={vi.fn()}
        syncState={makeSyncState()}
        onOpenSyncModal={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );

    const header = screen.getByRole('banner');
    const logoImg = header.querySelector('img[src="/favicon.svg"]');
    expect(logoImg).not.toBeNull();
    expect(within(header).queryByText('M')).not.toBeInTheDocument();

    const brandText = screen.getByText('MeshNote');
    expect(brandText.className).toContain('font-brand');

    const settingsInNotes = screen.getByRole('button', { name: 'Cài đặt' });
    expect(settingsInNotes.className).toContain('md:hidden');

    rerender(
      <TopBar
        activeTab="graph"
        onTabChange={vi.fn()}
        syncState={makeSyncState()}
        onOpenSyncModal={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );
    const settingsInGraph = screen.getByRole('button', { name: 'Cài đặt' });
    expect(settingsInGraph.className).not.toContain('md:hidden');
  });

  it('renders Settings in Folder sidebar footer and applies fade/list motion classes', async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();

    render(
      <NotesWorkspace
        folders={[makeFolder({ id: 'f-1', name: 'Học tập' })]}
        notes={[
          makeNote({ id: 'n-1', folderId: 'f-1', title: 'Ghi chú chuyển động' }),
        ]}
        selectedNoteId="n-1"
        onSelectNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onRenameFolder={vi.fn()}
        onDeleteFolder={vi.fn()}
        onCreateNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onSeedSampleNotes={vi.fn()}
        onOpenSettings={onOpenSettings}
      />
    );

    const sidebar = screen.getByRole('complementary', {
      name: /Thư mục và thẻ/i,
    });
    const settingsBtn = within(sidebar).getByRole('button', {
      name: 'Cài đặt',
    });
    await user.click(settingsBtn);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    const listRegion = screen.getByRole('region', {
      name: /Danh sách ghi chú/i,
    });
    expect(listRegion.querySelector('.animate-content-fade')).not.toBeNull();
    expect(listRegion.querySelector('li.animate-list-item')).not.toBeNull();
  });
});
