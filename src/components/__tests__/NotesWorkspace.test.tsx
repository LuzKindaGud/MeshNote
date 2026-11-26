import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FolderRecord, NoteRecord } from '../../types/index';
import type { SyncCoordinatorState } from '../../sync/syncCoordinator';
import { MarkdownEditor } from '../MarkdownEditor';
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
    baseHash: null,
    ancestorHashes: [],
    lastMailboxHash: null,
    updatedAt: overrides.updatedAt ?? 1_700_000_000_000,
    updatedBy: 'dev-1',
    deletedAt: overrides.deletedAt ?? null,
    syncStatus: overrides.syncStatus ?? 'local',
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
});
