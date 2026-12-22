import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import cytoscape from 'cytoscape';
import { describe, expect, it, vi } from 'vitest';
import {
  attachGraphDragPhysics,
  stepSpringPhysics,
} from '../../graph/graphPhysics';
import { computeNotesFingerprint } from '../../graph/graphService';
import type {
  FolderRecord,
  GraphCacheRecord,
  NoteRecord,
} from '../../types/index';
import {
  getCytoscapeStyles,
  KnowledgeGraphView,
} from '../KnowledgeGraphView';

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

  it('displays fallback reason hint and filters shared keywords independently', async () => {
    const user = userEvent.setup();
    const notes = [
      makeNote({ id: 'n1', title: 'Ghi chú WebRTC', folderId: 'f1' }),
      makeNote({ id: 'n2', title: 'Ghi chú Bảo mật', folderId: 'f1' }),
    ];

    const cache: GraphCacheRecord = {
      id: 'workspace',
      sourceMode: 'local-fallback',
      fallbackReason: 'NO_API_KEY',
      analyzedAt: 1_700_000_000_000,
      fingerprint: 'fp-1',
      nodes: [
        {
          id: 'note:n1',
          label: 'Ghi chú WebRTC',
          type: 'note',
          noteId: 'n1',
          weight: 3,
        },
        {
          id: 'note:n2',
          label: 'Ghi chú Bảo mật',
          type: 'note',
          noteId: 'n2',
          weight: 2,
        },
        {
          id: 'concept:tag:webrtc',
          label: '#webrtc',
          type: 'concept',
          weight: 2,
        },
        {
          id: 'concept:folder:f1',
          label: 'Mạng P2P',
          type: 'concept',
          weight: 2,
        },
        {
          id: 'concept:kw:datachannel',
          label: 'datachannel',
          type: 'concept',
          weight: 2,
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'note:n1',
          target: 'concept:kw:datachannel',
          label: 'từ khóa',
        },
        {
          id: 'e2',
          source: 'note:n1',
          target: 'concept:tag:webrtc',
          label: 'gắn thẻ',
        },
      ],
    };

    const { rerender, unmount } = render(
      <KnowledgeGraphView
        notes={notes}
        folders={[makeFolder({ id: 'f1', name: 'Mạng P2P' })]}
        graphCache={cache}
        isAnalyzing={false}
        onAnalyzeGraph={vi.fn()}
        onOpenNote={vi.fn()}
        theme="dark"
      />
    );

    expect(
      screen.getByText(/Nguồn: Phân tích cục bộ \(Offline\/Fallback\)/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Chưa cấu hình Gemini API Key/i)
    ).toBeInTheDocument();

    // Shared keyword node is visible initially
    expect(
      screen.getByRole('button', { name: 'datachannel' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '#webrtc' })).toBeInTheDocument();

    // Unchecking "Hiện từ khóa chung" removes concept:kw:* nodes but keeps tags & folders
    const kwCheckbox = screen.getByLabelText(/Hiện từ khóa chung/i);
    await user.click(kwCheckbox);

    expect(
      screen.queryByRole('button', { name: 'datachannel' })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '#webrtc' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Mạng P2P' })
    ).toBeInTheDocument();

    // Verify edge label toggle defaults to false and toggles cleanly
    const edgeLabelCheckbox = screen.getByLabelText(/Hiện nhãn cạnh/i);
    expect(edgeLabelCheckbox).not.toBeChecked();
    await user.click(edgeLabelCheckbox);
    expect(edgeLabelCheckbox).toBeChecked();

    // Verify OFFLINE fallback reason text
    rerender(
      <KnowledgeGraphView
        notes={notes}
        folders={[makeFolder({ id: 'f1', name: 'Mạng P2P' })]}
        graphCache={{ ...cache, fallbackReason: 'OFFLINE' }}
        isAnalyzing={false}
        onAnalyzeGraph={vi.fn()}
        onOpenNote={vi.fn()}
        theme="light"
      />
    );
    expect(screen.getByText(/Đang ngoại tuyến/i)).toBeInTheDocument();

    // Verify Obsidian Cytoscape style grammar (ellipse note dots, hidden edge labels at rest, dark mode colors)
    const lightDefaultStyles = getCytoscapeStyles('light', false);
    const noteStyle = lightDefaultStyles.find(
      (s) => s.selector === 'node[kind = "note"]'
    )?.style as Record<string, unknown>;
    const edgeStyle = lightDefaultStyles.find((s) => s.selector === 'edge')
      ?.style as Record<string, unknown>;
    expect(noteStyle.shape).toBe('ellipse');
    expect(edgeStyle['text-opacity']).toBe(0);

    const darkEdgeLabelsStyles = getCytoscapeStyles('dark', true);
    const darkNoteStyle = darkEdgeLabelsStyles.find(
      (s) => s.selector === 'node[kind = "note"]'
    )?.style as Record<string, unknown>;
    const darkEdgeStyle = darkEdgeLabelsStyles.find(
      (s) => s.selector === 'edge'
    )?.style as Record<string, unknown>;
    expect(darkNoteStyle['background-color']).toBe('#a78bfa');
    expect(darkEdgeStyle['text-opacity']).toBeGreaterThan(0);

    unmount();
  });

  it('supports zoom controls, fit, relayout, and PNG export from floating control pill', async () => {
    const user = userEvent.setup();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const probeCy = cytoscape({ headless: true });
    const cyProto = Object.getPrototypeOf(probeCy) as {
      png: (options?: unknown) => string;
      zoom: (...args: unknown[]) => number;
      fit: (...args: unknown[]) => unknown;
    };
    probeCy.destroy();

    const pngSpy = vi
      .spyOn(cyProto, 'png')
      .mockReturnValue('data:image/png;base64,AAAA');
    const zoomSpy = vi.spyOn(cyProto, 'zoom');
    const fitSpy = vi.spyOn(cyProto, 'fit');

    try {
      const cache: GraphCacheRecord = {
        id: 'workspace',
        sourceMode: 'gemini',
        fallbackReason: null,
        analyzedAt: 1_700_000_000_000,
        fingerprint: 'fp',
        nodes: [
          {
            id: 'note:n1',
            label: 'Note Alpha',
            type: 'note',
            noteId: 'n1',
            weight: 2,
          },
          {
            id: 'concept:c1',
            label: 'Concept Beta',
            type: 'concept',
            weight: 1,
          },
        ],
        edges: [
          {
            id: 'e1',
            source: 'note:n1',
            target: 'concept:c1',
            label: 'liên quan',
          },
        ],
      };

      const { unmount } = render(
        <KnowledgeGraphView
          notes={[makeNote({ id: 'n1', title: 'Note Alpha' })]}
          folders={[]}
          graphCache={cache}
          isAnalyzing={false}
          onAnalyzeGraph={vi.fn()}
          onOpenNote={vi.fn()}
          theme="dark"
        />
      );

      const zoomInBtn = screen.getByRole('button', { name: /Phóng to/i });
      const zoomOutBtn = screen.getByRole('button', { name: /Thu nhỏ/i });
      const fitBtn = screen.getByRole('button', { name: /Vừa màn hình/i });
      const relayoutBtn = screen.getByRole('button', {
        name: /Chạy lại bố cục/i,
      });
      const exportBtn = screen.getByRole('button', { name: /Xuất PNG/i });

      await user.click(zoomInBtn);
      await user.click(zoomOutBtn);
      await user.click(fitBtn);
      await user.click(relayoutBtn);
      await user.click(exportBtn);

      expect(zoomSpy).toHaveBeenCalled();
      expect(fitSpy).toHaveBeenCalled();
      expect(pngSpy).toHaveBeenCalledWith({
        full: true,
        scale: 2,
        bg: '#1e1e1e',
      });
      expect(clickSpy).toHaveBeenCalledTimes(1);

      unmount();
    } finally {
      pngSpy.mockRestore();
      zoomSpy.mockRestore();
      fitSpy.mockRestore();
      clickSpy.mockRestore();
    }
  });

  it('supports Mobile Bottom Sheet swipe-to-dismiss and scrim close', async () => {
    const user = userEvent.setup();

    class MockPointerEvent extends MouseEvent {
      pointerId: number;
      constructor(
        type: string,
        params: MouseEventInit & { pointerId?: number } = {}
      ) {
        super(type, params);
        this.pointerId = params.pointerId ?? 0;
      }
    }
    const originalPointerEvent = window.PointerEvent;
    vi.stubGlobal('PointerEvent', MockPointerEvent);

    try {
      const cache: GraphCacheRecord = {
        id: 'workspace',
        sourceMode: 'local-fallback',
        fallbackReason: null,
        analyzedAt: 1_700_000_000_000,
        fingerprint: 'fp',
        nodes: [
          {
            id: 'note:n1',
            label: 'Mobile Note',
            type: 'note',
            noteId: 'n1',
            weight: 2,
          },
        ],
        edges: [],
      };

      const { unmount } = render(
        <KnowledgeGraphView
          notes={[makeNote({ id: 'n1', title: 'Mobile Note' })]}
          folders={[]}
          graphCache={cache}
          isAnalyzing={false}
          onAnalyzeGraph={vi.fn()}
          onOpenNote={vi.fn()}
        />
      );

      // Open node detail sheet
      await user.click(screen.getByRole('button', { name: 'Mobile Note' }));
      const sheet = screen.getByTestId('graph-node-detail');
      const handle = screen.getByTestId('graph-sheet-handle');
      expect(sheet).toBeInTheDocument();

      // Small downward drag (<= 80px) snaps back without closing
      fireEvent(
        handle,
        new MockPointerEvent('pointerdown', {
          bubbles: true,
          clientY: 100,
          pointerId: 1,
        })
      );
      fireEvent(
        handle,
        new MockPointerEvent('pointermove', {
          bubbles: true,
          clientY: 150,
          pointerId: 1,
        })
      );
      expect(sheet.style.transform).toBe('translateY(50px)');
      fireEvent(
        handle,
        new MockPointerEvent('pointerup', {
          bubbles: true,
          clientY: 150,
          pointerId: 1,
        })
      );
      expect(screen.getByTestId('graph-node-detail')).toBeInTheDocument();
      expect(sheet.style.transform).toBe('');

      // Large downward drag (> 80px) dismisses the sheet
      fireEvent(
        handle,
        new MockPointerEvent('pointerdown', {
          bubbles: true,
          clientY: 100,
          pointerId: 2,
        })
      );
      fireEvent(
        handle,
        new MockPointerEvent('pointermove', {
          bubbles: true,
          clientY: 220,
          pointerId: 2,
        })
      );
      expect(sheet.style.transform).toBe('translateY(120px)');
      fireEvent(
        handle,
        new MockPointerEvent('pointerup', {
          bubbles: true,
          clientY: 220,
          pointerId: 2,
        })
      );
      expect(screen.queryByTestId('graph-node-detail')).not.toBeInTheDocument();

      // Re-open and close via backdrop scrim click
      await user.click(screen.getByRole('button', { name: 'Mobile Note' }));
      const scrim = screen.getByTestId('graph-sheet-scrim');
      await user.click(scrim);
      expect(screen.queryByTestId('graph-node-detail')).not.toBeInTheDocument();

      unmount();
    } finally {
      if (originalPointerEvent) {
        vi.stubGlobal('PointerEvent', originalPointerEvent);
      } else {
        vi.unstubAllGlobals();
      }
    }
  });

  it('uses clean circular ellipse nodes, minimalist straight arrowless edges, and pastel stage background', () => {
    const lightStyles = getCytoscapeStyles('light', false);
    const darkStyles = getCytoscapeStyles('dark', false);

    const findStyle = (
      styles: ReturnType<typeof getCytoscapeStyles>,
      selector: string
    ) =>
      styles.find((s) => s.selector === selector)?.style as Record<
        string,
        unknown
      >;

    // All 4 node kinds are clean circular dots in both themes
    for (const kind of ['note', 'concept', 'folder', 'keyword']) {
      expect(findStyle(lightStyles, `node[kind = "${kind}"]`).shape).toBe(
        'ellipse'
      );
      expect(findStyle(darkStyles, `node[kind = "${kind}"]`).shape).toBe(
        'ellipse'
      );
    }

    expect(findStyle(lightStyles, 'node[kind = "note"]')['background-color']).toBe(
      '#7c3aed'
    );
    expect(findStyle(darkStyles, 'node[kind = "note"]')['background-color']).toBe(
      '#a78bfa'
    );
    expect(
      findStyle(lightStyles, 'node[kind = "concept"]')['background-color']
    ).toBe('#10b981');
    expect(
      findStyle(darkStyles, 'node[kind = "concept"]')['background-color']
    ).toBe('#34d399');
    expect(
      findStyle(lightStyles, 'node[kind = "folder"]')['background-color']
    ).toBe('#64748b');
    expect(
      findStyle(darkStyles, 'node[kind = "folder"]')['background-color']
    ).toBe('#cbd5e1');
    expect(
      findStyle(lightStyles, 'node[kind = "keyword"]')['background-color']
    ).toBe('#94a3b8');
    expect(
      findStyle(darkStyles, 'node[kind = "keyword"]')['background-color']
    ).toBe('#71717a');

    // Minimalist straight arrowless edges at rest
    const lightEdge = findStyle(lightStyles, 'edge');
    const darkEdge = findStyle(darkStyles, 'edge');
    expect(lightEdge['curve-style']).toBe('straight');
    expect(lightEdge['target-arrow-shape']).toBe('none');
    expect(lightEdge.width).toBe(0.95);
    expect(lightEdge.opacity).toBe(0.42);
    expect(darkEdge['curve-style']).toBe('straight');
    expect(darkEdge['target-arrow-shape']).toBe('none');
    expect(darkEdge.opacity).toBe(0.38);

    // Highlighted edges use crisp Amethyst
    const lightEdgeActive = findStyle(lightStyles, 'edge.highlighted');
    const darkEdgeActive = findStyle(darkStyles, 'edge.highlighted');
    expect(lightEdgeActive['line-color']).toBe('#7c3aed');
    expect(darkEdgeActive['line-color']).toBe('#a78bfa');
    expect(lightEdgeActive.width).toBe(1.8);
    expect(lightEdgeActive.opacity).toBe(0.95);

    // Grabbed and focal halos
    expect(findStyle(lightStyles, 'node.focal')['underlay-opacity']).toBeGreaterThan(
      0
    );
    expect(findStyle(darkStyles, 'node.grabbed')['underlay-opacity']).toBeGreaterThan(
      0
    );

    // Pastel gradient on stage wrapper and transparent canvas container
    const cache: GraphCacheRecord = {
      id: 'workspace',
      sourceMode: 'gemini',
      fallbackReason: null,
      analyzedAt: 1_700_000_000_000,
      fingerprint: 'fp',
      nodes: [
        {
          id: 'note:n1',
          label: 'Pastel Node',
          type: 'note',
          noteId: 'n1',
          weight: 2,
        },
      ],
      edges: [],
    };
    const { unmount } = render(
      <KnowledgeGraphView
        notes={[makeNote({ id: 'n1', title: 'Pastel Node' })]}
        folders={[]}
        graphCache={cache}
        isAnalyzing={false}
        onAnalyzeGraph={vi.fn()}
        onOpenNote={vi.fn()}
      />
    );
    const canvas = screen.getByLabelText('Bản đồ đồ thị tri thức Cytoscape');
    expect(canvas.className).toContain('bg-transparent');
    expect(canvas.parentElement?.style.backgroundImage).toBe(
      'var(--graph-bg-pastel)'
    );
    unmount();
  });

  it('pulls 1-hop and 2-hop neighbors smoothly toward dragged node and stays bounded', () => {
    const initialNodes = [
      { id: 'dragged', x: 300, y: 0, vx: 0, vy: 0, pinned: true, hop: 0 as const },
      { id: 'hop1', x: 80, y: 0, vx: 0, vy: 0, hop: 1 as const },
      { id: 'hop2', x: 0, y: 0, vx: 0, vy: 0, hop: 2 as const },
    ];
    const edges = [
      { source: 'dragged', target: 'hop1', restLength: 80 },
      { source: 'hop1', target: 'hop2', restLength: 80 },
    ];

    const step1 = stepSpringPhysics({
      nodes: initialNodes,
      edges,
      dt: 1 / 60,
      maxVelocity: 16,
      maxStepDisplacement: 14,
    });

    // Pure function must not mutate input
    expect(initialNodes[1].x).toBe(80);
    expect(initialNodes[2].x).toBe(0);

    const draggedAfter = step1.nodes.find((n) => n.id === 'dragged')!;
    const hop1After = step1.nodes.find((n) => n.id === 'hop1')!;
    const hop2After = step1.nodes.find((n) => n.id === 'hop2')!;

    // Pinned node stays fixed; 1-hop pulls noticeably toward it
    expect(draggedAfter.x).toBe(300);
    expect(draggedAfter.y).toBe(0);
    expect(hop1After.x).toBeGreaterThan(80);
    expect(step1.maxVelocity).toBeLessThanOrEqual(16);
    expect(step1.maxDisplacement).toBeLessThanOrEqual(14);

    // Run several frames so 2-hop follows smoothly with attenuated movement
    let state = step1.nodes;
    for (let i = 0; i < 12; i += 1) {
      const next = stepSpringPhysics({
        nodes: state,
        edges,
        dt: 1 / 60,
        maxVelocity: 16,
        maxStepDisplacement: 14,
      });
      expect(next.maxVelocity).toBeLessThanOrEqual(16 + 1e-6);
      expect(next.maxDisplacement).toBeLessThanOrEqual(14 + 1e-6);
      state = next.nodes;
    }

    const hop1Final = state.find((n) => n.id === 'hop1')!;
    const hop2Final = state.find((n) => n.id === 'hop2')!;
    expect(hop1Final.x - 80).toBeGreaterThan(hop2Final.x - 0);
    expect(hop2Final.x).toBeGreaterThan(hop2After.x);
    expect(Number.isFinite(hop1Final.x)).toBe(true);
    expect(Number.isFinite(hop2Final.x)).toBe(true);

    // Repulsion safely separates exactly overlapping nodes without NaN
    const overlapStep = stepSpringPhysics({
      nodes: [
        { id: 'a', x: 50, y: 50, vx: 0, vy: 0, hop: 1 },
        { id: 'b', x: 50, y: 50, vx: 0, vy: 0, hop: 1 },
      ],
      edges: [],
      dt: 1 / 60,
    });
    const dist = Math.hypot(
      overlapStep.nodes[0].x - overlapStep.nodes[1].x,
      overlapStep.nodes[0].y - overlapStep.nodes[1].y
    );
    expect(Number.isFinite(dist)).toBe(true);
    expect(dist).toBeGreaterThan(0);

    // attachGraphDragPhysics cleanly no-ops in headless / reducedMotion mode
    const cy = cytoscape({
      headless: true,
      elements: [{ data: { id: 'a' }, position: { x: 0, y: 0 } }],
    });
    const detachHeadless = attachGraphDragPhysics(cy, { headless: true });
    const detachReduced = attachGraphDragPhysics(cy, { reducedMotion: true });
    expect(() => {
      detachHeadless();
      detachReduced();
    }).not.toThrow();
    cy.destroy();
  });
});
