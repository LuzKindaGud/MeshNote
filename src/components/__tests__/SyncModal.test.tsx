import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SyncCoordinatorState } from '../../sync/syncCoordinator';
import type { ConflictRecord } from '../../types/index';
import { SyncModal } from '../SyncModal';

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
});
