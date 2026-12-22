import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SyncCoordinatorState } from '../../sync/syncCoordinator';
import type { ConflictRecord } from '../../types/index';
import { SyncModal, formatPairingPinInput } from '../SyncModal';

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

function makeConflict(overrides: Partial<ConflictRecord> = {}): ConflictRecord {
  return {
    id: overrides.id ?? 'conflict-1',
    noteId: overrides.noteId ?? 'note-1',
    remoteDeviceName: overrides.remoteDeviceName ?? 'iPhone-Safari',
    detectedAt: overrides.detectedAt ?? 1_700_000_005_000,
    localSnapshot: overrides.localSnapshot ?? {
      id: 'note-1',
      folderId: null,
      title: 'Ghi chú cục bộ',
      content: 'Nội dung sửa trên Laptop',
      tags: ['webrtc'],
      version: 2,
      contentHash: 'local-hash-1',
      baseHash: 'base-hash-0',
      ancestorHashes: ['base-hash-0'],
      updatedAt: 1_700_000_002_000,
      updatedBy: 'Laptop-VKU',
      deletedAt: null,
    },
    remoteSnapshot: overrides.remoteSnapshot ?? {
      id: 'note-1',
      folderId: null,
      title: 'Ghi chú từ xa',
      content: 'Nội dung sửa trên Điện thoại',
      tags: ['p2p'],
      version: 2,
      contentHash: 'remote-hash-1',
      baseHash: 'base-hash-0',
      ancestorHashes: ['base-hash-0'],
      updatedAt: 1_700_000_003_000,
      updatedBy: 'device-remote-id',
      deletedAt: null,
    },
  };
}

describe('SyncModal', () => {
  it('renders_pairing_tab_with_qr_and_join_controls', async () => {
    const user = userEvent.setup();
    const onCreatePair = vi.fn().mockResolvedValue(undefined);
    const onJoinPair = vi.fn().mockResolvedValue(undefined);
    const onUnpair = vi.fn().mockResolvedValue(undefined);
    const onSyncNow = vi.fn().mockResolvedValue(undefined);
    const onResolveConflict = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <SyncModal
        isOpen={true}
        onClose={vi.fn()}
        syncState={makeSyncState({ mode: 'local', pairing: null })}
        conflicts={[]}
        onCreatePair={onCreatePair}
        onJoinPair={onJoinPair}
        onUnpair={onUnpair}
        onSyncNow={onSyncNow}
        onResolveConflict={onResolveConflict}
      />
    );

    const createBtn = screen.getByRole('button', {
      name: /Tạo mã ghép nối & QR/i,
    });
    await user.click(createBtn);
    expect(onCreatePair).toHaveBeenCalledTimes(1);

    const codeInput = screen.getByLabelText(/Mã ghép nối/i);
    await user.type(codeInput, 'BAD');
    await user.click(screen.getByRole('button', { name: /Tham gia/i }));
    expect(onJoinPair).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/không hợp lệ/i);

    await user.clear(codeInput);
    await user.type(codeInput, 'A3K9M-2P7QX');
    await user.click(screen.getByRole('button', { name: /Tham gia/i }));
    await waitFor(() => {
      expect(onJoinPair).toHaveBeenCalledWith('A3K9M-2P7QX');
    });

    rerender(
      <SyncModal
        isOpen={true}
        onClose={vi.fn()}
        syncState={makeSyncState({
          mode: 'p2p',
          peerOnline: true,
          peerName: 'iPhone-Safari',
          lastSyncAt: 1_700_000_000_000,
          pairing: {
            pairingCode: 'A3K9M-2P7QX',
            roomHash: 'a'.repeat(64),
            pairedAt: 1_700_000_000_000,
            autoSync: true,
          },
        })}
        conflicts={[]}
        onCreatePair={onCreatePair}
        onJoinPair={onJoinPair}
        onUnpair={onUnpair}
        onSyncNow={onSyncNow}
        onResolveConflict={onResolveConflict}
      />
    );

    expect(screen.getByText('A3K9M-2P7QX')).toBeInTheDocument();
    expect(screen.getByText(/#pair=A3K9M-2P7QX/)).toBeInTheDocument();
    expect(screen.getByText(/iPhone-Safari/)).toBeInTheDocument();

    const qrTitle = screen.getByTitle(/A3K9M-2P7QX/i);
    expect(qrTitle).toBeInTheDocument();

    const toggleCodeBtn = screen.getByRole('button', { name: /Ẩn mã/i });
    await user.click(toggleCodeBtn);
    expect(screen.queryByText('A3K9M-2P7QX')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Hiện mã/i }));
    expect(screen.getByText('A3K9M-2P7QX')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Đồng bộ ngay/i }));
    expect(onSyncNow).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Ngắt ghép nối/i }));
    expect(onUnpair).toHaveBeenCalledTimes(1);
  });

  it('renders_protocol_logs_and_resolves_conflicts', async () => {
    const user = userEvent.setup();
    const onResolveConflict = vi.fn().mockResolvedValue(undefined);
    const conflict = makeConflict({ id: 'conflict-xyz' });

    render(
      <SyncModal
        isOpen={true}
        onClose={vi.fn()}
        syncState={makeSyncState({
          mode: 'mailbox',
          conflictCount: 1,
          logs: [
            {
              id: 'log-1',
              timestamp: 1_700_000_001_000,
              level: 'webrtc',
              tag: 'WEBRTC',
              message: 'DataChannel meshnote-sync đã mở.',
            },
            {
              id: 'log-2',
              timestamp: 1_700_000_002_000,
              level: 'mailbox',
              tag: 'MAILBOX',
              message: 'Đã đẩy 2 ghi chú vào hộp thư E2EE.',
            },
          ],
        })}
        conflicts={[conflict]}
        onCreatePair={vi.fn()}
        onJoinPair={vi.fn()}
        onUnpair={vi.fn()}
        onSyncNow={vi.fn()}
        onResolveConflict={onResolveConflict}
      />
    );

    await user.click(screen.getByRole('tab', { name: /Nhật ký mạng/i }));
    expect(
      screen.getByText(/DataChannel meshnote-sync đã mở/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Đã đẩy 2 ghi chú vào hộp thư E2EE/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Xử lý xung đột/i }));
    expect(screen.getAllByText('Ghi chú cục bộ').length).toBeGreaterThanOrEqual(
      1
    );
    expect(screen.getByText('Nội dung sửa trên Laptop')).toBeInTheDocument();
    expect(screen.getByText('Ghi chú từ xa')).toBeInTheDocument();
    expect(
      screen.getByText('Nội dung sửa trên Điện thoại')
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Giữ cả hai bản/i }));
    await waitFor(() => {
      expect(onResolveConflict).toHaveBeenCalledWith(
        'conflict-xyz',
        'keep-both'
      );
    });

    await user.click(screen.getByRole('button', { name: /Giữ bản máy này/i }));
    await waitFor(() => {
      expect(onResolveConflict).toHaveBeenCalledWith(
        'conflict-xyz',
        'keep-local'
      );
    });

    await user.click(
      screen.getByRole('button', { name: /Lấy bản thiết bị kia/i })
    );
    await waitFor(() => {
      expect(onResolveConflict).toHaveBeenCalledWith(
        'conflict-xyz',
        'keep-remote'
      );
    });
  });

  it('auto_formats_pairing_pin_and_copies_pin_and_qr_link', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    expect(formatPairingPinInput('a3k9m!01io2p7qx99')).toBe('A3K9M-2P7QX');

    const onJoinPair = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <SyncModal
        isOpen={true}
        onClose={vi.fn()}
        syncState={makeSyncState({ mode: 'local', pairing: null })}
        conflicts={[]}
        onCreatePair={vi.fn()}
        onJoinPair={onJoinPair}
        onUnpair={vi.fn()}
        onSyncNow={vi.fn()}
        onResolveConflict={vi.fn()}
      />
    );

    const codeInput = screen.getByLabelText(/Mã ghép nối/i);
    await user.type(codeInput, 'a3k9m2p7qx');
    expect(codeInput).toHaveValue('A3K9M-2P7QX');

    await user.click(screen.getByRole('button', { name: /Tham gia/i }));
    await waitFor(() => {
      expect(onJoinPair).toHaveBeenCalledWith('A3K9M-2P7QX');
    });

    rerender(
      <SyncModal
        isOpen={true}
        onClose={vi.fn()}
        syncState={makeSyncState({
          mode: 'waiting',
          pairing: {
            pairingCode: 'A3K9M-2P7QX',
            roomHash: 'b'.repeat(64),
            pairedAt: 1_700_000_000_000,
            autoSync: true,
          },
        })}
        conflicts={[]}
        onCreatePair={vi.fn()}
        onJoinPair={onJoinPair}
        onUnpair={vi.fn()}
        onSyncNow={vi.fn()}
        onResolveConflict={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /Chép mã PIN/i }));
    expect(writeText).toHaveBeenCalledWith('A3K9M-2P7QX');
    expect(screen.getByText(/Đã chép mã PIN/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Chép link QR/i }));
    expect(writeText).toHaveBeenLastCalledWith(
      expect.stringContaining('#pair=A3K9M-2P7QX')
    );
    expect(screen.getByText(/Đã chép link/i)).toBeInTheDocument();
  });

  it('renders_line_diff_localDeviceName_dual_titles_side_by_side_toggle_and_large_fallback', async () => {
    const user = userEvent.setup();
    const conflict = makeConflict({
      id: 'conflict-diff',
      remoteDeviceName: 'iPhone 15',
      localSnapshot: {
        id: 'note-1',
        folderId: null,
        title: 'Tiêu đề bản Laptop',
        content: 'Dòng chung 1\nDòng cũ trên Laptop\nDòng chung 2',
        tags: [],
        version: 2,
        contentHash: 'lh',
        baseHash: 'bh',
        ancestorHashes: ['bh'],
        updatedAt: 1_700_000_002_000,
        updatedBy: 'uuid-raw-1111-2222-3333',
        deletedAt: 1_700_000_002_500,
      },
      remoteSnapshot: {
        id: 'note-1',
        folderId: null,
        title: 'Tiêu đề bản Điện thoại',
        content: 'Dòng chung 1\nDòng mới trên Điện thoại\nDòng chung 2',
        tags: [],
        version: 2,
        contentHash: 'rh',
        baseHash: 'bh',
        ancestorHashes: ['bh'],
        updatedAt: 1_700_000_003_000,
        updatedBy: 'uuid-remote-9999',
        deletedAt: null,
      },
    });

    const { rerender } = render(
      <SyncModal
        isOpen={true}
        onClose={vi.fn()}
        syncState={makeSyncState({ mode: 'p2p', conflictCount: 1 })}
        conflicts={[conflict]}
        localDeviceName="MacBook Air"
        initialTab="conflicts"
        onCreatePair={vi.fn()}
        onJoinPair={vi.fn()}
        onUnpair={vi.fn()}
        onSyncNow={vi.fn()}
        onResolveConflict={vi.fn()}
      />
    );

    // Displays localDeviceName (máy này) instead of raw UUID
    expect(screen.getByText(/MacBook Air \(máy này\)/)).toBeInTheDocument();
    expect(
      screen.queryByText(/uuid-raw-1111-2222-3333/)
    ).not.toBeInTheDocument();

    // Both titles visible above diff + divergence badge + soft-delete badge
    expect(
      screen.getAllByText('Tiêu đề bản Laptop').length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Tiêu đề bản Điện thoại')).toBeInTheDocument();
    expect(screen.getByText(/Tiêu đề khác nhau/i)).toBeInTheDocument();
    expect(screen.getByText(/Đã xóa mềm trên máy này/i)).toBeInTheDocument();

    // Default Diff view renders removed and added lines with data-diff-type
    const removedRow = screen
      .getByText('Dòng cũ trên Laptop')
      .closest('[data-diff-type]');
    const addedRow = screen
      .getByText('Dòng mới trên Điện thoại')
      .closest('[data-diff-type]');
    expect(removedRow).toHaveAttribute('data-diff-type', 'removed');
    expect(addedRow).toHaveAttribute('data-diff-type', 'added');

    // Toggle to side-by-side original view
    await user.click(
      screen.getByRole('button', { name: /Xem 2 bản gốc song song/i })
    );
    expect(screen.queryByText('Dòng cũ trên Laptop')).not.toBeInTheDocument();
    expect(screen.getByText(/Dòng cũ trên Laptop/)).toBeInTheDocument();
    expect(screen.getByText(/Dòng mới trên Điện thoại/)).toBeInTheDocument();

    // Large content (> 500 lines) auto-falls back to side-by-side with clear note
    const bigContent = Array.from({ length: 505 }, (_, i) => `Line ${i}`).join(
      '\n'
    );
    const largeConflict = makeConflict({
      id: 'conflict-large',
      localSnapshot: {
        ...conflict.localSnapshot,
        content: bigContent,
        deletedAt: null,
      },
      remoteSnapshot: {
        ...conflict.remoteSnapshot,
        content: `${bigContent}\nExtra remote line`,
      },
    });

    rerender(
      <SyncModal
        isOpen={true}
        onClose={vi.fn()}
        syncState={makeSyncState({ mode: 'p2p', conflictCount: 1 })}
        conflicts={[largeConflict]}
        localDeviceName="MacBook Air"
        initialTab="conflicts"
        onCreatePair={vi.fn()}
        onJoinPair={vi.fn()}
        onUnpair={vi.fn()}
        onSyncNow={vi.fn()}
        onResolveConflict={vi.fn()}
      />
    );

    expect(screen.getByText(/vượt quá 500 dòng/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /So sánh khác biệt \(Diff\)/i })
    ).toBeDisabled();
  });

  it('renders hash confirmation, peer approval SAS banner, and cloud mailbox opt-in toggle', async () => {
    const user = userEvent.setup();
    const onConfirmHashPair = vi.fn().mockResolvedValue(undefined);
    const onDismissHashPair = vi.fn();
    const onApprovePeer = vi.fn().mockResolvedValue(undefined);
    const onRejectPeer = vi.fn();
    const onToggleMailboxEnabled = vi.fn().mockResolvedValue(undefined);

    render(
      <SyncModal
        isOpen={true}
        onClose={vi.fn()}
        syncState={makeSyncState({
          mode: 'waiting',
          peerOnline: true,
          peerName: 'Phone-X',
          pendingApproval: {
            deviceId: 'dev-phone',
            deviceName: 'Phone-X',
            sasCode: 'A3K-9M2',
          },
          pairing: {
            pairingCode: 'A3K9M-2P7QX',
            roomHash: 'a'.repeat(64),
            pairedAt: 1_700_000_000_000,
            autoSync: true,
            mailboxEnabled: false,
          },
        })}
        conflicts={[]}
        pendingHashPairingCode="B4L8N-3Q6RW"
        onConfirmHashPair={onConfirmHashPair}
        onDismissHashPair={onDismissHashPair}
        onApprovePeer={onApprovePeer}
        onRejectPeer={onRejectPeer}
        onToggleMailboxEnabled={onToggleMailboxEnabled}
        onCreatePair={vi.fn()}
        onJoinPair={vi.fn()}
        onUnpair={vi.fn()}
        onSyncNow={vi.fn()}
        onResolveConflict={vi.fn()}
      />
    );

    expect(screen.getByText('B4L8N-3Q6RW')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: /Xác nhận ghép nối/i })
    );
    expect(onConfirmHashPair).toHaveBeenCalledTimes(1);

    expect(screen.getByText('A3K-9M2')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: /Chấp nhận đồng bộ/i })
    );
    expect(onApprovePeer).toHaveBeenCalledTimes(1);

    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    expect(onToggleMailboxEnabled).toHaveBeenCalledWith(true);
  });
});
