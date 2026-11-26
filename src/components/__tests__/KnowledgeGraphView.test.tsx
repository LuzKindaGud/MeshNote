import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { computeNotesFingerprint } from '../../graph/graphService';
import type {
  FolderRecord,
  GraphCacheRecord,
  NoteRecord,
} from '../../types/index';
import { KnowledgeGraphView } from '../KnowledgeGraphView';

function makeNote(overrides: Partial<NoteRecord> = {}): NoteRecord {
  return {
    id: overrides.id ?? 'note-1',
    folderId: overrides.folderId ?? null,
    title: overrides.title ?? 'Đồng bộ WebRTC',
    content: overrides.content ?? 'Truyền dữ liệu qua #webrtc',
    tags: overrides.tags ?? ['webrtc'],
    version: 1,
    contentHash: overrides.contentHash ?? 'hash-1',
    baseHash: null,
    ancestorHashes: [],
    lastMailboxHash: null,
    updatedAt: 1_700_000_000_000,
    updatedBy: 'dev-1',
    deletedAt: null,
    syncStatus: 'local',
  };
}

function makeFolder(overrides: Partial<FolderRecord> = {}): FolderRecord {
  return {
    id: overrides.id ?? 'folder-1',
    name: overrides.name ?? 'Mạng P2P',
    parentId: null,
    updatedAt: 1_700_000_000_000,
    updatedBy: 'dev-1',
    deletedAt: null,
    syncStatus: 'local',
    lastMailboxUpdatedAt: null,
  };
}

describe('KnowledgeGraphView', () => {
  it('renders privacy notice, triggers analysis, and displays source badges & staleness banner', async () => {
    const user = userEvent.setup();
    const onAnalyzeGraph = vi.fn().mockResolvedValue(undefined);
    const onOpenNote = vi.fn();

    const notes = [
      makeNote({ id: 'note-1', title: 'Đồng bộ WebRTC', contentHash: 'h1' }),
      makeNote({
        id: 'note-2',
        title: 'Mã hóa E2EE',
        tags: ['e2ee'],
        contentHash: 'h2',
      }),
    ];
    const currentFingerprint = await computeNotesFingerprint(notes);

    const freshCache: GraphCacheRecord = {
      id: 'workspace',
      sourceMode: 'gemini',
      analyzedAt: 1_700_000_000_000,
      fingerprint: currentFingerprint,
      nodes: [
        {
          id: 'note:note-1',
          label: 'Đồng bộ WebRTC',
          type: 'note',
          noteId: 'note-1',
          weight: 2,
        },
        {
          id: 'note:note-2',
          label: 'Mã hóa E2EE',
          type: 'note',
          noteId: 'note-2',
          weight: 2,
        },
        {
          id: 'concept:c1',
          label: 'P2P Security',
          type: 'concept',
          weight: 2,
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'note:note-1',
          target: 'concept:c1',
          label: 'sử dụng',
        },
        {
          id: 'e2',
          source: 'note:note-2',
          target: 'concept:c1',
          label: 'bảo vệ',
        },
      ],
    };

    const { rerender, unmount } = render(
      <KnowledgeGraphView
        notes={notes}
        folders={[makeFolder()]}
        graphCache={freshCache}
        isAnalyzing={false}
        onAnalyzeGraph={onAnalyzeGraph}
        onOpenNote={onOpenNote}
      />
    );

    expect(screen.getByText(/Nguồn: Gemini AI/i)).toBeInTheDocument();
    expect(
      screen.getByText(/chỉ được gửi tới AI khi bạn bấm nút/i)
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /Phân tích Knowledge Graph \(AI\)/i })
    );
    expect(onAnalyzeGraph).toHaveBeenCalledTimes(1);

    const staleCache: GraphCacheRecord = {
      ...freshCache,
      sourceMode: 'local-fallback',
      fingerprint: 'outdated-fingerprint',
    };

    rerender(
      <KnowledgeGraphView
        notes={notes}
        folders={[makeFolder()]}
        graphCache={staleCache}
        isAnalyzing={false}
        onAnalyzeGraph={onAnalyzeGraph}
        onOpenNote={onOpenNote}
      />
    );

    expect(
      screen.getByText(/Nguồn: Phân tích cục bộ \(Offline\/Fallback\)/i)
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(
        screen.getByText(/Ghi chú đã thay đổi kể từ lần phân tích trước/i)
      ).toBeInTheDocument();
    });

    // Select a note node from accessible quick list or search and open it
    await user.click(screen.getByRole('button', { name: /Đồng bộ WebRTC/i }));
    const openBtn = await screen.findByRole('button', { name: /Mở ghi chú/i });
    await user.click(openBtn);
    expect(onOpenNote).toHaveBeenCalledWith('note-1');

    // Toggle concepts filter off
    const toggleConcepts = screen.getByLabelText(/Hiện node khái niệm/i);
    await user.click(toggleConcepts);
    expect(screen.queryByText('P2P Security')).not.toBeInTheDocument();

    unmount();
  });

  it('observes container resize with ResizeObserver and disconnects on unmount', () => {
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();
    let resizeCallback: ResizeObserverCallback | null = null;

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }

    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    try {
      const cache: GraphCacheRecord = {
        id: 'workspace',
        sourceMode: 'local-fallback',
        analyzedAt: 1_700_000_000_000,
        fingerprint: 'fp',
        nodes: [
          {
            id: 'note:n1',
            label: 'Note 1',
            type: 'note',
            noteId: 'n1',
            weight: 1,
          },
        ],
        edges: [],
      };

      const { unmount } = render(
        <KnowledgeGraphView
          notes={[makeNote({ id: 'n1', title: 'Note 1' })]}
          folders={[]}
          graphCache={cache}
          isAnalyzing={false}
          onAnalyzeGraph={vi.fn()}
          onOpenNote={vi.fn()}
        />
      );

      expect(observeSpy).toHaveBeenCalledTimes(1);
      expect(() => {
        resizeCallback?.([], {} as ResizeObserver);
      }).not.toThrow();

      unmount();
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
