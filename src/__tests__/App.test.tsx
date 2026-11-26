import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import App from '../App';
import { db, getPairing } from '../db/database';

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
});
