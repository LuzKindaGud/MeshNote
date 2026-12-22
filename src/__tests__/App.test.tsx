import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { createNote, db, getPairing, setPairing } from '../db/database';
import { THEME_STORAGE_KEY } from '../hooks/useTheme';
import {
  SyncCoordinator,
  type SyncCoordinatorState,
} from '../sync/syncCoordinator';

describe('App integration', () => {
  beforeEach(async () => {
    window.history.replaceState(null, '', '/');
    window.localStorage.clear();
    document.documentElement.classList.remove('dark');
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

  it('prompts confirmation for pairing code from URL hash and clears hash immediately without auto-pairing', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/#pair=A3K9M-2P7QX');

    render(<App />);

    await waitFor(async () => {
      expect(window.location.hash).toBe('');
      expect(
        screen.getByText(/Xác nhận ghép nối từ liên kết QR\/URL/i)
      ).toBeInTheDocument();
      const pairingBeforeConfirm = await getPairing(db);
      expect(pairingBeforeConfirm).toBeNull();
    });

    await user.click(
      screen.getByRole('button', { name: /Xác nhận ghép nối/i })
    );

    await waitFor(async () => {
      const pairingAfterConfirm = await getPairing(db);
      expect(pairingAfterConfirm?.pairingCode).toBe('A3K9M-2P7QX');
      expect(pairingAfterConfirm?.mailboxEnabled).toBe(false);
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

  it('toggles Light/Dark theme via TopBar and persists preference', async () => {
    const user = userEvent.setup();
    render(<App />);

    const toDarkBtn = await screen.findByRole('button', {
      name: /Chuyển giao diện tối/i,
    });
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    await user.click(toDarkBtn);

    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    const toLightBtn = await screen.findByRole('button', {
      name: /Chuyển giao diện sáng/i,
    });
    await user.click(toLightBtn);

    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('supports MobileBottomNav tab switching and opening SyncModal', async () => {
    const user = userEvent.setup();
    render(<App />);

    const mobileNav = await screen.findByRole('navigation', {
      name: /Điều hướng di động/i,
    });

    await user.click(within(mobileNav).getByRole('button', { name: /Đồ thị/i }));
    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: /Phân tích Knowledge Graph \(AI\)/i,
        })
      ).toBeInTheDocument();
    });

    await user.click(within(mobileNav).getByRole('button', { name: /Đồng bộ/i }));
    await waitFor(() => {
      expect(
        screen.getByRole('dialog', { name: /Đồng bộ P2P/i })
      ).toBeInTheDocument();
    });
  });

  it('switches to notes tab and focuses search input on Ctrl+K', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(
      await screen.findByRole('tab', { name: /Đồ thị tri thức/i })
    );
    await waitFor(() => {
      expect(
        screen.getByRole('button', {
          name: /Phân tích Knowledge Graph \(AI\)/i,
        })
      ).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });

    await waitFor(() => {
      const searchInput = screen.getByRole('searchbox', {
        name: /Tìm kiếm ghi chú/i,
      });
      expect(searchInput).toHaveFocus();
    });
  });

  it('opens target note directly in mobile editor when clicking "Mở ghi chú" from Knowledge Graph', async () => {
    const user = userEvent.setup();
    const noteA = await createNote(
      { title: 'Alpha Note', content: 'Nội dung Alpha' },
      db
    );
    const noteB = await createNote(
      { title: 'Beta Graph Target', content: 'Nội dung Beta từ đồ thị' },
      db
    );
    await db.graphCache.put({
      id: 'workspace',
      nodes: [
        {
          id: `note:${noteA.id}`,
          label: noteA.title,
          type: 'note',
          noteId: noteA.id,
          weight: 2,
        },
        {
          id: `note:${noteB.id}`,
          label: noteB.title,
          type: 'note',
          noteId: noteB.id,
          weight: 3,
        },
      ],
      edges: [
        {
          id: 'edge-ab',
          source: `note:${noteA.id}`,
          target: `note:${noteB.id}`,
          label: 'liên kết',
        },
      ],
      sourceMode: 'local-fallback',
      fallbackReason: 'NO_API_KEY',
      analyzedAt: Date.now(),
      fingerprint: 'test-fp',
    });

    render(<App />);

    await user.click(
      await screen.findByRole('tab', { name: /Đồ thị tri thức/i })
    );

    const targetNodeButton = await screen.findByRole('button', {
      name: /Beta Graph Target/i,
    });
    await user.click(targetNodeButton);

    const openNoteButtons = await screen.findAllByRole('button', {
      name: /Mở ghi chú/i,
    });
    await user.click(openNoteButtons[0]);

    await waitFor(() => {
      expect(
        screen.getByDisplayValue('Beta Graph Target')
      ).toBeInTheDocument();
      // Mobile full-screen editor hides MobileBottomNav and collapses TopBar on < md
      expect(
        screen.queryByRole('navigation', { name: /Điều hướng di động/i })
      ).not.toBeInTheDocument();
    });

    const backButton = screen.getByRole('button', {
      name: /Quay lại/i,
    });
    await user.click(backButton);

    await waitFor(() => {
      expect(
        screen.getByRole('navigation', { name: /Điều hướng di động/i })
      ).toBeInTheDocument();
    });
  });
});
