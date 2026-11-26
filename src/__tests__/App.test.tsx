import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { createNote, db, getPairing, setPairing } from '../db/database';
import {
  SyncCoordinator,
  type SyncCoordinatorState,
} from '../sync/syncCoordinator';

describe('App integration', () => {
  beforeEach(async () => {
    window.history.replaceState(null, '', '/');
    await Promise.all([
      db.folders.clear(),
      db.notes.clear(),
      db.conflicts.clear(),
      db.graphCache.clear(),
      db.meta.clear(),
    ]);
  });

  it('boots in local mode, seeds 5 sample notes, and switches to graph tab', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('MeshNote')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /Chế độ Cục bộ/i })
      ).toBeInTheDocument();
    });

    const seedButton = screen.getByRole('button', {
      name: /Tạo 5 ghi chú mẫu/i,
    });
    await user.click(seedButton);

    await waitFor(() => {
      expect(
        screen.getAllByText('Đồng bộ WebRTC P2P').length
      ).toBeGreaterThanOrEqual(1);
    });

    await user.click(screen.getByRole('tab', { name: /Đồ thị tri thức/i }));
    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: /Phân tích Knowledge Graph \(AI\)/i,
        })
      ).toBeInTheDocument();
    });
  });

  it('auto-joins pairing code from URL hash and clears hash via replaceState', async () => {
    window.history.replaceState(null, '', '/#pair=A3K9M-2P7QX');

    render(<App />);

    await waitFor(async () => {
      const pairing = await getPairing(db);
      expect(pairing?.pairingCode).toBe('A3K9M-2P7QX');
      expect(window.location.hash).toBe('');
    });
  });

  it('refreshes workspace UI when syncRevision increments on P2P SYNC_ACK without changing lastSyncAt', async () => {
    await setPairing(
      {
        pairingCode: 'A3K9M-2P7QX',
        roomHash: 'a'.repeat(64),
        pairedAt: 1000,
        autoSync: true,
      },
      db
    );
    const note = await createNote(
      { title: 'Pending Sync Note', content: 'Body' },
      db
    );
    expect(note.syncStatus).toBe('pending');

    let capturedListener: ((state: SyncCoordinatorState) => void) | null = null;
    let latestState: SyncCoordinatorState | null = null;
    const origSubscribe = SyncCoordinator.prototype.subscribe;
    const spy = vi
      .spyOn(SyncCoordinator.prototype, 'subscribe')
      .mockImplementation(function (this: SyncCoordinator, listener) {
        const wrapped = (state: SyncCoordinatorState) => {
          latestState = state;
          listener(state);
        };
        capturedListener = wrapped;
        return origSubscribe.call(this, wrapped);
      });

    try {
      const { unmount } = render(<App />);

      await waitFor(() => {
        expect(screen.getByText('Đang chờ đồng bộ')).toBeInTheDocument();
        expect(latestState?.pairing?.pairingCode).toBe('A3K9M-2P7QX');
      });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
        await db.notes.update(note.id, {
          baseHash: note.contentHash,
          syncStatus: 'synced',
        });
        capturedListener?.({
          ...latestState!,
          syncRevision: (latestState?.syncRevision ?? 0) + 1,
        });
      });

      await waitFor(() => {
        expect(screen.getByText('Đã đồng bộ')).toBeInTheDocument();
      });

      unmount();
    } finally {
      spy.mockRestore();
    }
  });
});
