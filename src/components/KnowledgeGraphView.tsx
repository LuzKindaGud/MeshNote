import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import cytoscape, {
  type Core,
  type CoseLayoutOptions,
  type ElementDefinition,
  type Layouts,
  type StylesheetStyle,
} from 'cytoscape';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  List,
  Maximize2,
  Network,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { attachGraphDragPhysics } from '../graph/graphPhysics';
import { computeNotesFingerprint } from '../graph/graphService';
import type {
  FolderRecord,
  GraphCacheRecord,
  GraphEdge,
  GraphFallbackReason,
  GraphNode,
  NoteRecord,
} from '../types/index';

export interface KnowledgeGraphViewProps {
  notes: NoteRecord[];
  folders: FolderRecord[];
  graphCache: GraphCacheRecord | null;
  isAnalyzing: boolean;
  onAnalyzeGraph: () => void | Promise<unknown>;
  onOpenNote: (noteId: string) => void;
  theme?: 'light' | 'dark';
}

type GraphNodeKind = 'note' | 'concept' | 'folder' | 'keyword';

function getGraphNodeKind(node: GraphNode): GraphNodeKind {
  if (node.type === 'note') {
    return 'note';
  }
  if (node.id.startsWith('concept:folder:')) {
    return 'folder';
  }
  if (node.id.startsWith('concept:kw:')) {
    return 'keyword';
  }
  return 'concept';
}

function getNodeKindLabel(kind: GraphNodeKind): string {
  switch (kind) {
    case 'note':
      return 'Ghi chú';
    case 'folder':
      return 'Thư mục';
    case 'keyword':
      return 'Từ khóa';
    case 'concept':
      return 'Khái niệm';
  }
}

export function getFallbackReasonText(
  reason: GraphFallbackReason | null | undefined
): string | null {
  switch (reason) {
    case 'NO_API_KEY':
      return 'Chưa cấu hình Gemini API Key';
    case 'RATE_LIMITED':
      return 'Hết lượt gọi Gemini (429)';
    case 'OFFLINE':
      return 'Đang ngoại tuyến';
    case 'INVALID_RESPONSE':
      return 'Phản hồi Gemini không hợp lệ';
    case 'GEMINI_ERROR':
      return 'Lỗi kết nối Gemini API';
    default:
      return null;
  }
}

export function getCytoscapeStyles(
  theme: 'light' | 'dark',
  showEdgeLabels: boolean
): StylesheetStyle[] {
  const isDark = theme === 'dark';
  const nodeBorderColor = isDark ? '#19191f' : '#ffffff';
  const accentColor = isDark ? '#a78bfa' : '#7c3aed';
  const edgeBaseColor = isDark ? '#5a5a6e' : '#a9a9be';

  return [
    {
      selector: 'node',
      style: {
        label: 'data(label)',
        'font-family':
          'Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif',
        'font-size': 11,
        'font-weight': 500,
        color: isDark ? '#c9c9d1' : '#353740',
        'text-valign': 'bottom',
        'text-halign': 'center',
        'text-margin-y': 6,
        'text-wrap': 'ellipsis',
        'text-max-width': '116px',
        'min-zoomed-font-size': 8,
        'transition-property':
          'opacity, background-color, border-color, border-width, color, underlay-opacity',
        'transition-duration': 160,
      },
    },
    {
      selector: 'node[kind = "note"]',
      style: {
        shape: 'ellipse',
        width: 'mapData(weight, 1, 10, 12, 28)',
        height: 'mapData(weight, 1, 10, 12, 28)',
        'background-color': accentColor,
        'border-color': nodeBorderColor,
        'border-width': 1.25,
      },
    },
    {
      selector: 'node[kind = "concept"]',
      style: {
        shape: 'ellipse',
        width: 'mapData(weight, 1, 10, 8, 16)',
        height: 'mapData(weight, 1, 10, 8, 16)',
        'background-color': isDark ? '#34d399' : '#10b981',
        'border-color': nodeBorderColor,
        'border-width': 1,
      },
    },
    {
      selector: 'node[kind = "folder"]',
      style: {
        shape: 'ellipse',
        width: 'mapData(weight, 1, 10, 11, 20)',
        height: 'mapData(weight, 1, 10, 11, 20)',
        'background-color': isDark ? '#cbd5e1' : '#64748b',
        'border-color': nodeBorderColor,
        'border-width': 1.1,
      },
    },
    {
      selector: 'node[kind = "keyword"]',
      style: {
        shape: 'ellipse',
        width: 'mapData(weight, 1, 10, 7, 13)',
        height: 'mapData(weight, 1, 10, 7, 13)',
        'background-color': isDark ? '#71717a' : '#94a3b8',
        'border-color': nodeBorderColor,
        'border-width': 0.8,
      },
    },
    {
      selector: 'edge',
      style: {
        width: 0.95,
        'line-color': edgeBaseColor,
        opacity: isDark ? 0.38 : 0.42,
        'curve-style': 'straight',
        'target-arrow-shape': 'none',
        label: 'data(label)',
        'font-family':
          'Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif',
        'font-size': 10,
        color: isDark ? '#a1a1aa' : '#52525b',
        'text-rotation': 'autorotate',
        'text-opacity': showEdgeLabels ? 0.85 : 0,
        'text-background-color': isDark ? '#19191f' : '#fcfbfe',
        'text-background-opacity': showEdgeLabels ? 0.82 : 0,
        'text-background-padding': '2px',
        'text-background-shape': 'roundrectangle',
        'transition-property': 'opacity, line-color, width, text-opacity',
        'transition-duration': 160,
      },
    },
    {
      selector: '.dimmed',
      style: {
        opacity: 0.14,
        'text-opacity': 0.14,
      },
    },
    {
      selector: 'edge.dimmed',
      style: {
        opacity: 0.12,
        'text-opacity': 0,
      },
    },
    {
      selector: 'node.highlighted',
      style: {
        opacity: 1,
        'text-opacity': 1,
        color: isDark ? '#f4f4f6' : '#111216',
        'font-weight': 600,
        'z-index': 10,
      },
    },
    {
      selector: 'node.focal',
      style: {
        'border-width': 2,
        'border-color': isDark ? '#ede9fe' : '#4c1d95',
        'underlay-color': accentColor,
        'underlay-padding': 6,
        'underlay-opacity': isDark ? 0.24 : 0.18,
        'underlay-shape': 'ellipse',
        'z-index': 20,
      },
    },
    {
      selector: 'node.grabbed',
      style: {
        opacity: 1,
        'text-opacity': 1,
        color: isDark ? '#f4f4f6' : '#111216',
        'font-weight': 600,
        'underlay-color': accentColor,
        'underlay-padding': 8,
        'underlay-opacity': isDark ? 0.28 : 0.22,
        'underlay-shape': 'ellipse',
        'z-index': 30,
      },
    },
    {
      selector: 'edge.highlighted',
      style: {
        opacity: 0.95,
        width: 1.8,
        'line-color': accentColor,
        'target-arrow-color': accentColor,
        'text-opacity': 1,
        color: isDark ? '#e4e4ec' : '#1e1f24',
        'text-background-color': isDark ? '#19191f' : '#fcfbfe',
        'text-background-opacity': 0.92,
        'text-background-padding': '3px',
        'text-background-shape': 'roundrectangle',
        'z-index': 12,
      },
    },
  ];
}

function shouldUseHeadlessCytoscape(): boolean {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') {
    return true;
  }
  if (/jsdom/i.test(navigator.userAgent)) {
    return true;
  }
  try {
    const probe = document.createElement('canvas');
    return (
      typeof probe.getContext !== 'function' || probe.getContext('2d') === null
    );
  } catch {
    return true;
  }
}

function prefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getCoseLayoutOptions(headless: boolean): CoseLayoutOptions {
  if (headless) {
    return {
      name: 'cose',
      animate: false,
      fit: true,
      padding: 32,
    };
  }
  return {
    name: 'cose',
    animate: !prefersReducedMotion(),
    animationDuration: 450,
    animationEasing: 'ease-out',
    fit: true,
    padding: 44,
    nodeRepulsion: () => 8500,
    idealEdgeLength: () => 92,
    edgeElasticity: () => 120,
    gravity: 0.25,
    numIter: 600,
    nodeOverlap: 18,
    randomize: false,
  };
}

function applyNeighborhoodFocus(cy: Core, focusNodeId: string | null): void {
  cy.elements().removeClass('highlighted dimmed focal');
  if (!focusNodeId) {
    return;
  }
  const target = cy.getElementById(focusNodeId);
  if (target.length === 0) {
    return;
  }
  const neighborhood = target.closedNeighborhood();
  cy.elements().not(neighborhood).addClass('dimmed');
  neighborhood.addClass('highlighted');
  target.addClass('focal');
}

function getNoteSnippet(content: string): string {
  const plain = content
    .replace(/^#+\s*/gm, '')
    .replace(/[*_`~>\-[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) {
    return 'Ghi chú chưa có nội dung.';
  }
  return plain.length > 180 ? `${plain.slice(0, 180)}…` : plain;
}

export function KnowledgeGraphView({
  notes,
  folders,
  graphCache,
  isAnalyzing,
  onAnalyzeGraph,
  onOpenNote,
  theme = 'light',
}: KnowledgeGraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const layoutRef = useRef<Layouts | null>(null);
  const selectedNodeIdRef = useRef<string | null>(null);
  const themeRef = useRef(theme);
  const showEdgeLabelsRef = useRef(false);

  const sheetDragStartYRef = useRef<number | null>(null);
  const sheetPointerIdRef = useRef<number | null>(null);
  const hasDraggedSheetRef = useRef(false);
  const isGrabbingNodeRef = useRef(false);

  const isHeadless = useMemo(() => shouldUseHeadlessCytoscape(), []);

  const [searchQuery, setSearchQuery] = useState('');
  const [showConcepts, setShowConcepts] = useState(true);
  const [showKeywords, setShowKeywords] = useState(true);
  const [showEdgeLabels, setShowEdgeLabels] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isNodeListOpen, setIsNodeListOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [currentFingerprint, setCurrentFingerprint] = useState<string | null>(
    null
  );
  const [renderError, setRenderError] = useState<string | null>(null);
  const [sheetDragOffset, setSheetDragOffset] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);

  selectedNodeIdRef.current = selectedNodeId;
  themeRef.current = theme;
  showEdgeLabelsRef.current = showEdgeLabels;

  const activeNotes = useMemo(
    () => notes.filter((note) => note.deletedAt === null),
    [notes]
  );

  const activeNoteById = useMemo(() => {
    const map = new Map<string, NoteRecord>();
    for (const note of activeNotes) {
      map.set(note.id, note);
    }
    return map;
  }, [activeNotes]);

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of folders) {
      if (folder.deletedAt === null) {
        map.set(folder.id, folder.name);
      }
    }
    return map;
  }, [folders]);

  useEffect(() => {
    let cancelled = false;
    void computeNotesFingerprint(activeNotes)
      .then((fp) => {
        if (!cancelled) {
          setCurrentFingerprint(fp);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCurrentFingerprint(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeNotes]);

  const isOutdated =
    graphCache !== null &&
    currentFingerprint !== null &&
    graphCache.fingerprint !== currentFingerprint;

  const visibleGraph = useMemo(() => {
    if (!graphCache) {
      return { nodes: [] as GraphNode[], edges: [] as GraphEdge[] };
    }

    const query = searchQuery.trim().toLowerCase();
    const visibleNodes = graphCache.nodes.filter((node) => {
      if (!showConcepts && node.type === 'concept') {
        return false;
      }
      if (!showKeywords && node.id.startsWith('concept:kw:')) {
        return false;
      }
      if (query.length > 0 && !node.label.toLowerCase().includes(query)) {
        return false;
      }
      return true;
    });

    const visibleNodeIds = new Set(visibleNodes.map((node) => node.id));
    const visibleEdges = graphCache.edges.filter(
      (edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)
    );

    return { nodes: visibleNodes, edges: visibleEdges };
  }, [graphCache, searchQuery, showConcepts, showKeywords]);

  const visibleNodeById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const node of visibleGraph.nodes) {
      map.set(node.id, node);
    }
    return map;
  }, [visibleGraph.nodes]);

  useEffect(() => {
    if (selectedNodeId && !visibleNodeById.has(selectedNodeId)) {
      setSelectedNodeId(null);
    }
  }, [selectedNodeId, visibleNodeById]);

  useEffect(() => {
    setSheetDragOffset(0);
    setIsDraggingSheet(false);
    sheetDragStartYRef.current = null;
    sheetPointerIdRef.current = null;
    hasDraggedSheetRef.current = false;
  }, [selectedNodeId]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || visibleGraph.nodes.length === 0) {
      layoutRef.current?.stop();
      layoutRef.current = null;
      if (cyRef.current) {
        try {
          cyRef.current.destroy();
        } catch {
          // Ignore cleanup errors
        }
        cyRef.current = null;
      }
      return;
    }

    const elements: ElementDefinition[] = [
      ...visibleGraph.nodes.map((node) => ({
        data: {
          id: node.id,
          label: node.label,
          type: node.type,
          kind: getGraphNodeKind(node),
          noteId: node.noteId ?? '',
          weight: node.weight,
        },
      })),
      ...visibleGraph.edges.map((edge) => ({
        data: {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          label: edge.label,
        },
      })),
    ];

    let cyInstance: Core | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let detachPhysics: (() => void) | null = null;
    try {
      setRenderError(null);
      cyInstance = cytoscape({
        ...(isHeadless ? { headless: true } : { container }),
        elements,
        style: getCytoscapeStyles(themeRef.current, showEdgeLabelsRef.current),
        minZoom: 0.25,
        maxZoom: 2.5,
      });

      cyInstance.on('mouseover', 'node', (event) => {
        if (cyInstance && !isGrabbingNodeRef.current) {
          applyNeighborhoodFocus(cyInstance, event.target.id());
        }
      });

      cyInstance.on('mouseout', 'node', () => {
        if (cyInstance && !isGrabbingNodeRef.current) {
          applyNeighborhoodFocus(cyInstance, selectedNodeIdRef.current);
        }
      });

      cyInstance.on('tap', 'node', (event) => {
        const tappedId = event.target.id();
        setSelectedNodeId(tappedId);
      });

      cyInstance.on('tap', (event) => {
        if (event.target === cyInstance) {
          setSelectedNodeId(null);
        }
      });

      detachPhysics = attachGraphDragPhysics(cyInstance, {
        headless: isHeadless,
        reducedMotion: prefersReducedMotion(),
        onGrabFocus: (nodeId) => {
          isGrabbingNodeRef.current = true;
          layoutRef.current?.stop();
          if (cyInstance) {
            applyNeighborhoodFocus(cyInstance, nodeId);
          }
        },
        onReleaseFocus: () => {
          isGrabbingNodeRef.current = false;
          if (cyInstance) {
            applyNeighborhoodFocus(cyInstance, selectedNodeIdRef.current);
          }
        },
      });

      const layout = cyInstance.layout(getCoseLayoutOptions(isHeadless));
      layoutRef.current = layout;
      layout.run();

      cyRef.current = cyInstance;
      applyNeighborhoodFocus(cyInstance, selectedNodeIdRef.current);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (cyInstance && cyRef.current === cyInstance) {
            cyInstance.resize();
          }
        });
        resizeObserver.observe(container);
      }
    } catch (err) {
      setRenderError(
        err instanceof Error
          ? err.message
          : 'Không thể khởi tạo khung vẽ đồ thị.'
      );
      cyRef.current = null;
    }

    return () => {
      isGrabbingNodeRef.current = false;
      detachPhysics?.();
      detachPhysics = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      layoutRef.current?.stop();
      layoutRef.current = null;
      if (cyInstance) {
        try {
          cyInstance.destroy();
        } catch {
          // Ignore cleanup errors during teardown
        }
      }
      if (cyRef.current === cyInstance) {
        cyRef.current = null;
      }
    };
  }, [visibleGraph, isHeadless]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    cy.style(getCytoscapeStyles(theme, showEdgeLabels));
  }, [theme, showEdgeLabels]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    applyNeighborhoodFocus(cy, selectedNodeId);
  }, [selectedNodeId, visibleGraph]);

  const handleRerunLayout = () => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    layoutRef.current?.stop();
    const layout = cy.layout(getCoseLayoutOptions(isHeadless));
    layoutRef.current = layout;
    layout.run();
  };

  const handleFitGraph = () => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    cy.fit(undefined, 40);
  };

  const handleZoomIn = () => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    const nextZoom = Math.min(cy.maxZoom(), cy.zoom() * 1.25);
    const container = containerRef.current;
    if (container && container.clientWidth > 0 && container.clientHeight > 0) {
      cy.zoom({
        level: nextZoom,
        renderedPosition: {
          x: container.clientWidth / 2,
          y: container.clientHeight / 2,
        },
      });
    } else {
      cy.zoom(nextZoom);
    }
  };

  const handleZoomOut = () => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    const nextZoom = Math.max(cy.minZoom(), cy.zoom() / 1.25);
    const container = containerRef.current;
    if (container && container.clientWidth > 0 && container.clientHeight > 0) {
      cy.zoom({
        level: nextZoom,
        renderedPosition: {
          x: container.clientWidth / 2,
          y: container.clientHeight / 2,
        },
      });
    } else {
      cy.zoom(nextZoom);
    }
  };

  const handleExportPng = () => {
    const cy = cyRef.current;
    if (!cy || visibleGraph.nodes.length === 0) {
      return;
    }
    try {
      const bg = theme === 'dark' ? '#1e1e1e' : '#ffffff';
      const dataUrl = cy.png({ full: true, scale: 2, bg });
      const dateStamp = new Date().toISOString().slice(0, 10);
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `meshnote-graph-${dateStamp}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      // Headless / canvas-less environment cannot rasterize PNG
    }
  };

  const handleSheetPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    sheetDragStartYRef.current = event.clientY;
    sheetPointerIdRef.current =
      typeof event.pointerId === 'number' ? event.pointerId : null;
    hasDraggedSheetRef.current = true;
    setIsDraggingSheet(true);
    setSheetDragOffset(0);
    if (typeof event.pointerId === 'number') {
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore synthetic PointerEvent capture errors
      }
    }
  };

  const handleSheetPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointerId =
      typeof event.pointerId === 'number' ? event.pointerId : null;
    if (
      sheetDragStartYRef.current === null ||
      sheetPointerIdRef.current !== pointerId
    ) {
      return;
    }
    const deltaY = Math.max(0, event.clientY - sheetDragStartYRef.current);
    setSheetDragOffset(deltaY);
  };

  const handleSheetPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointerId =
      typeof event.pointerId === 'number' ? event.pointerId : null;
    if (
      sheetDragStartYRef.current === null ||
      sheetPointerIdRef.current !== pointerId
    ) {
      return;
    }
    const deltaY = Math.max(0, event.clientY - sheetDragStartYRef.current);
    sheetDragStartYRef.current = null;
    sheetPointerIdRef.current = null;
    setIsDraggingSheet(false);
    setSheetDragOffset(0);
    if (typeof event.pointerId === 'number') {
      try {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      } catch {
        // Ignore synthetic PointerEvent release errors
      }
    }
    if (deltaY > 80) {
      setSelectedNodeId(null);
    }
  };

  const handleSheetPointerCancel = () => {
    sheetDragStartYRef.current = null;
    sheetPointerIdRef.current = null;
    setIsDraggingSheet(false);
    setSheetDragOffset(0);
  };

  const selectedNode = selectedNodeId
    ? (visibleNodeById.get(selectedNodeId) ?? null)
    : null;

  const selectedNodeKind = selectedNode ? getGraphNodeKind(selectedNode) : null;

  const selectedNote =
    selectedNode?.noteId
      ? (activeNoteById.get(selectedNode.noteId) ?? null)
      : null;

  const selectedConnections = useMemo(() => {
    if (!selectedNode) {
      return [];
    }
    const results: Array<{
      edgeId: string;
      relation: string;
      otherNode: GraphNode;
    }> = [];

    for (const edge of visibleGraph.edges) {
      if (edge.source === selectedNode.id) {
        const other = visibleNodeById.get(edge.target);
        if (other) {
          results.push({
            edgeId: edge.id,
            relation: edge.label,
            otherNode: other,
          });
        }
      } else if (edge.target === selectedNode.id) {
        const other = visibleNodeById.get(edge.source);
        if (other) {
          results.push({
            edgeId: edge.id,
            relation: edge.label,
            otherNode: other,
          });
        }
      }
    }
    return results;
  }, [selectedNode, visibleGraph.edges, visibleNodeById]);

  const noteNodeCount = visibleGraph.nodes.filter(
    (node) => node.type === 'note'
  ).length;
  const conceptNodeCount = visibleGraph.nodes.filter(
    (node) => node.type === 'concept'
  ).length;

  const fallbackReasonText =
    graphCache?.sourceMode === 'local-fallback'
      ? getFallbackReasonText(graphCache.fallbackReason)
      : null;

  const isNodeListVisible = isNodeListOpen || isHeadless || renderError !== null;
  const hasVisibleNodes = visibleGraph.nodes.length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-primary)] text-[var(--text-normal)]">
      {/* Compact single-row Graph Action Strip */}
      <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2 sm:px-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isAnalyzing}
              aria-label={
                isAnalyzing
                  ? 'Đang phân tích...'
                  : 'Phân tích Knowledge Graph (AI)'
              }
              onClick={() => {
                void onAnalyzeGraph();
              }}
              className="btn-interactive inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[var(--accent-solid)] px-3 py-2 text-xs font-semibold text-[var(--accent-solid-fg)] transition-colors duration-150 hover:bg-[var(--accent-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[34px] md:px-3.5 md:py-1.5"
            >
              <Sparkles
                className={`h-4 w-4 shrink-0 ${isAnalyzing ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              <span className="sm:hidden">
                {isAnalyzing ? 'Đang phân tích...' : 'Phân tích AI'}
              </span>
              <span className="hidden sm:inline">
                {isAnalyzing
                  ? 'Đang phân tích...'
                  : 'Phân tích Knowledge Graph (AI)'}
              </span>
            </button>

            {graphCache && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    graphCache.sourceMode === 'gemini'
                      ? 'border-[var(--status-mailbox-border)] bg-[var(--status-mailbox-bg)] text-[var(--status-mailbox-fg)]'
                      : fallbackReasonText
                        ? 'border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] text-[var(--status-conflict-fg)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-muted)]'
                  }`}
                >
                  {graphCache.sourceMode === 'gemini'
                    ? 'Nguồn: Gemini AI'
                    : 'Nguồn: Phân tích cục bộ (Offline/Fallback)'}
                </span>

                {fallbackReasonText && (
                  <span className="text-xs font-medium text-[var(--status-conflict-fg)]">
                    {fallbackReasonText}
                  </span>
                )}
              </div>
            )}

            {graphCache && (
              <span className="hidden text-xs tabular-nums text-[var(--text-muted)] lg:inline">
                {noteNodeCount} ghi chú · {conceptNodeCount} khái niệm ·{' '}
                {visibleGraph.edges.length} liên kết
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsFilterOpen((prev) => !prev)}
            aria-expanded={isFilterOpen}
            aria-controls="graph-filter-panel"
            className={`btn-interactive inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors duration-150 md:hidden ${
              isFilterOpen
                ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-normal)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)]'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>Bộ lọc</span>
          </button>
        </div>

        {isOutdated && (
          <div
            role="status"
            className="mt-2 flex items-center gap-2 rounded-lg border border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] px-3 py-2 text-xs font-medium text-[var(--status-conflict-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Ghi chú đã thay đổi kể từ lần phân tích trước. Bấm &ldquo;Phân
              tích Knowledge Graph (AI)&rdquo; để cập nhật đồ thị mới nhất.
            </span>
          </div>
        )}
      </div>

      {/* Main Graph Canvas + Responsive Inspection Panel */}
      <div className="relative flex min-h-0 flex-1 flex-col md:flex-row">
        <div
          className="relative flex min-h-[300px] min-w-0 flex-1 flex-col bg-[var(--graph-canvas)]"
          style={{ backgroundImage: 'var(--graph-bg-pastel)' }}
        >
          {/* Top-left floating Legend + Obsidian Filter Panel */}
          <div className="pointer-events-none absolute top-3 left-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-col items-start gap-2">
            {/* Minimal Legend */}
            {graphCache && hasVisibleNodes && (
              <div
                aria-label="Chú giải đồ thị"
                className="pointer-events-auto inline-flex flex-wrap items-center gap-x-3 gap-y-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-overlay)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-muted)] shadow-[var(--shadow-floating)] backdrop-blur-md"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--graph-node-note)]"
                    aria-hidden="true"
                  />
                  <span>Ghi chú</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full border border-[var(--graph-node-concept-border)] bg-[var(--graph-node-concept-bg)]"
                    aria-hidden="true"
                  />
                  <span>Khái niệm / Tag</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full border border-[var(--graph-node-folder-border)] bg-[var(--graph-node-folder-bg)]"
                    aria-hidden="true"
                  />
                  <span>Thư mục</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-2 rounded-full border border-[var(--graph-node-kw-border)] bg-[var(--graph-node-kw-bg)]"
                    aria-hidden="true"
                  />
                  <span>Từ khóa</span>
                </span>
              </div>
            )}

            {/* Floating Translucent Filter Panel */}
            <div
              id="graph-filter-panel"
              className={`${
                isFilterOpen ? 'flex animate-popover-in' : 'hidden md:flex'
              } pointer-events-auto w-[264px] max-w-full flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] p-3 shadow-[var(--shadow-floating)] backdrop-blur-md`}
            >
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-faint)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Tìm node trên đồ thị..."
                  aria-label="Tìm node trên đồ thị"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-normal)] placeholder:text-[var(--text-faint)] transition-colors focus:border-[var(--accent)]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-normal)]">
                  <input
                    type="checkbox"
                    checked={showConcepts}
                    onChange={(event) => setShowConcepts(event.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                  />
                  <span>Hiện node khái niệm</span>
                </label>

                <label
                  className={`inline-flex items-center gap-2 text-xs font-medium ${
                    showConcepts
                      ? 'cursor-pointer text-[var(--text-normal)]'
                      : 'cursor-not-allowed text-[var(--text-faint)] opacity-60'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={showKeywords}
                    disabled={!showConcepts}
                    onChange={(event) => setShowKeywords(event.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[var(--border-strong)] accent-[var(--accent)] disabled:cursor-not-allowed"
                  />
                  <span>Hiện từ khóa chung</span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-normal)]">
                  <input
                    type="checkbox"
                    checked={showEdgeLabels}
                    onChange={(event) =>
                      setShowEdgeLabels(event.target.checked)
                    }
                    className="h-3.5 w-3.5 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                  />
                  <span>Hiện nhãn cạnh</span>
                </label>
              </div>

              {graphCache && (
                <p className="text-[11px] tabular-nums text-[var(--text-muted)] lg:hidden">
                  {noteNodeCount} ghi chú · {conceptNodeCount} khái niệm ·{' '}
                  {visibleGraph.edges.length} liên kết
                </p>
              )}

              <p className="flex items-start gap-1.5 border-t border-[var(--border-subtle)] pt-2 text-[11px] leading-4 text-[var(--text-muted)]">
                <ShieldAlert
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-faint)]"
                  aria-hidden="true"
                />
                <span>
                  Nội dung ghi chú chỉ được gửi tới AI khi bạn bấm nút phân tích;
                  ngoại tuyến sẽ tự dựng cục bộ.
                </span>
              </p>
            </div>
          </div>

          {!graphCache ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-subtle)] text-[var(--accent)]">
                <Network className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="text-base font-semibold text-[var(--text-normal)]">
                Chưa có dữ liệu Đồ thị tri thức
              </h2>
              <p className="mt-1.5 max-w-md text-xs leading-5 text-[var(--text-muted)]">
                {activeNotes.length === 0
                  ? 'Hãy tạo ít nhất một ghi chú hoặc tạo 5 ghi chú mẫu trước, sau đó bấm nút phân tích ở trên.'
                  : 'Bấm "Phân tích Knowledge Graph (AI)" để trích xuất mạng lưới khái niệm, liên kết [[wikilink]] và thẻ #tag từ các ghi chú của bạn.'}
              </p>
            </div>
          ) : !hasVisibleNodes ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <p className="text-sm font-semibold text-[var(--text-normal)]">
                {graphCache.nodes.length === 0
                  ? 'Chưa có ghi chú nào để dựng đồ thị.'
                  : 'Không tìm thấy node nào khớp với bộ lọc hiện tại.'}
              </p>
              {graphCache.nodes.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setShowConcepts(true);
                    setShowKeywords(true);
                  }}
                  className="btn-interactive mt-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-normal)] hover:bg-[var(--bg-tertiary)]"
                >
                  Đặt lại bộ lọc
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                ref={containerRef}
                aria-label="Bản đồ đồ thị tri thức Cytoscape"
                className="min-h-[280px] w-full flex-1 bg-transparent"
              />

              {renderError && (
                <div
                  role="alert"
                  className="border-t border-[var(--status-conflict-border)] bg-[var(--status-conflict-bg)] px-4 py-2 text-xs text-[var(--status-conflict-fg)]"
                >
                  Khung vẽ canvas tạm không khả dụng ({renderError}). Bạn vẫn có
                  thể duyệt danh sách node bên dưới.
                </div>
              )}

              {/* Bottom-left collapsible Node List popover (auto-expanded in headless / error mode) */}
              <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex max-w-[min(20rem,calc(100%-14rem))] flex-col items-start gap-2">
                {isNodeListVisible && (
                  <div
                    id="graph-node-list-popover"
                    role="region"
                    aria-label="Danh sách node trên đồ thị"
                    className="animate-popover-in pointer-events-auto max-h-44 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 shadow-[var(--shadow-floating)]"
                  >
                    <div className="flex flex-wrap gap-1.5">
                      {visibleGraph.nodes.map((node) => {
                        const isSelected = node.id === selectedNodeId;
                        const kind = getGraphNodeKind(node);
                        return (
                          <button
                            key={node.id}
                            type="button"
                            onClick={() => setSelectedNodeId(node.id)}
                            className={`btn-press inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 ${
                              isSelected
                                ? 'border-[var(--accent-solid)] bg-[var(--accent-solid)] text-[var(--accent-solid-fg)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-normal)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-tertiary)]'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`inline-block shrink-0 rounded-full ${
                                kind === 'note'
                                  ? 'h-2 w-2 bg-[var(--graph-node-note)]'
                                  : kind === 'folder'
                                    ? 'h-2 w-2 border border-[var(--graph-node-folder-border)] bg-[var(--graph-node-folder-bg)]'
                                    : kind === 'keyword'
                                      ? 'h-2 w-2 border border-[var(--graph-node-kw-border)] bg-[var(--graph-node-kw-bg)]'
                                      : 'h-2 w-2 border border-[var(--graph-node-concept-border)] bg-[var(--graph-node-concept-bg)]'
                              } ${isSelected ? 'ring-1 ring-white/80' : ''}`}
                            />
                            <span className="max-w-[140px] truncate">
                              {node.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setIsNodeListOpen((prev) => !prev)}
                  aria-expanded={isNodeListVisible}
                  aria-controls="graph-node-list-popover"
                  className="btn-interactive pointer-events-auto inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium tabular-nums text-[var(--text-normal)] shadow-[var(--shadow-floating)] transition-colors duration-150 hover:bg-[var(--bg-tertiary)] md:min-h-[34px]"
                >
                  <List className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                  <span>Danh sách node ({visibleGraph.nodes.length})</span>
                  {isNodeListVisible ? (
                    <ChevronDown className="h-3.5 w-3.5 text-[var(--text-faint)]" aria-hidden="true" />
                  ) : (
                    <ChevronUp className="h-3.5 w-3.5 text-[var(--text-faint)]" aria-hidden="true" />
                  )}
                </button>
              </div>

              {/* Bottom-right Floating Minimal Control Pill */}
              <div
                role="toolbar"
                aria-label="Điều khiển đồ thị"
                className="absolute right-3 bottom-3 z-20 inline-flex items-center gap-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 shadow-[var(--shadow-floating)]"
              >
                <button
                  type="button"
                  onClick={handleZoomIn}
                  aria-label="Phóng to"
                  title="Phóng to"
                  className="btn-press inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[34px] md:min-w-[34px]"
                >
                  <ZoomIn className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={handleZoomOut}
                  aria-label="Thu nhỏ"
                  title="Thu nhỏ"
                  className="btn-press inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[34px] md:min-w-[34px]"
                >
                  <ZoomOut className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={handleFitGraph}
                  aria-label="Vừa màn hình"
                  title="Vừa màn hình"
                  className="btn-press inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[34px] md:min-w-[34px]"
                >
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={handleRerunLayout}
                  aria-label="Chạy lại bố cục"
                  title="Chạy lại bố cục"
                  className="btn-press inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[34px] md:min-w-[34px]"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={handleExportPng}
                  aria-label="Xuất PNG"
                  title="Xuất PNG"
                  className="btn-press inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[34px] md:min-w-[34px]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Swipeable Bottom Sheet (< md) / Docked Side Drawer (md+) */}
        {selectedNode && selectedNodeKind && (
          <>
            <div
              data-testid="graph-sheet-scrim"
              aria-hidden="true"
              onClick={() => setSelectedNodeId(null)}
              className="animate-scrim-in fixed inset-0 z-30 bg-[var(--bg-scrim)] transition-opacity duration-150 md:hidden"
            />

            <aside
              aria-label="Chi tiết node đồ thị"
              data-testid="graph-node-detail"
              style={
                sheetDragOffset > 0
                  ? { transform: `translateY(${sheetDragOffset}px)` }
                  : undefined
              }
              className={`fixed inset-x-0 bottom-0 z-40 flex max-h-[60vh] w-full flex-col rounded-t-2xl bg-[var(--bg-primary)] shadow-[var(--shadow-modal)] pb-safe md:static md:z-auto md:max-h-none md:w-80 md:shrink-0 md:rounded-none md:border-l md:border-[var(--border-subtle)] md:shadow-none md:pb-0 ${
                !isDraggingSheet &&
                sheetDragOffset === 0 &&
                !hasDraggedSheetRef.current
                  ? 'animate-sheet-in md:animate-none'
                  : ''
              } ${
                isDraggingSheet
                  ? ''
                  : 'transition-transform duration-200 ease-[var(--ease-out)]'
              }`}
            >
              {/* Mobile swipe-to-dismiss handle */}
              <div
                data-testid="graph-sheet-handle"
                onPointerDown={handleSheetPointerDown}
                onPointerMove={handleSheetPointerMove}
                onPointerUp={handleSheetPointerUp}
                onPointerCancel={handleSheetPointerCancel}
                aria-hidden="true"
                className="flex min-h-[36px] shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing md:hidden"
              >
                <span className="h-1 w-9 rounded-full bg-[var(--border-strong)]" />
              </div>

              <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] px-4 pb-3 md:pt-3">
                <div className="min-w-0">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                      selectedNodeKind === 'note'
                        ? 'border-[var(--status-mailbox-border)] bg-[var(--status-mailbox-bg)] text-[var(--status-mailbox-fg)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-[var(--text-muted)]'
                    }`}
                  >
                    {getNodeKindLabel(selectedNodeKind)}
                  </span>
                  <h3 className="mt-1.5 break-words text-sm font-semibold text-[var(--text-normal)]">
                    {selectedNode.label}
                  </h3>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedNodeId(null)}
                  aria-label="Đóng chi tiết node"
                  className="btn-press inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)] md:min-h-[32px] md:min-w-[32px]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
                {selectedNode.type === 'note' && selectedNote && (
                  <div className="space-y-3">
                    {selectedNote.folderId &&
                      folderNameById.has(selectedNote.folderId) && (
                        <p className="text-[var(--text-muted)]">
                          Thư mục:{' '}
                          <span className="font-medium text-[var(--text-normal)]">
                            {folderNameById.get(selectedNote.folderId)}
                          </span>
                        </p>
                      )}

                    <p className="leading-5 text-[var(--text-muted)]">
                      {getNoteSnippet(selectedNote.content)}
                    </p>

                    {selectedNote.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedNote.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md bg-[var(--bg-tertiary)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenNote(selectedNote.id)}
                      className="btn-interactive inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-solid)] px-3 py-2 text-xs font-semibold text-[var(--accent-solid-fg)] transition-colors duration-150 hover:bg-[var(--accent-solid-hover)] md:min-h-[36px]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Mở ghi chú</span>
                    </button>
                  </div>
                )}

                <div>
                  <h4 className="mb-2 text-xs font-semibold tabular-nums text-[var(--text-muted)]">
                    Liên kết ({selectedConnections.length})
                  </h4>
                  {selectedConnections.length === 0 ? (
                    <p className="text-[var(--text-muted)]">
                      Chưa có liên kết hiển thị.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {selectedConnections.map(
                        ({ edgeId, relation, otherNode }) => (
                          <li
                            key={edgeId}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2.5 py-2"
                          >
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => setSelectedNodeId(otherNode.id)}
                                className="block max-w-full truncate text-left font-medium text-[var(--text-normal)] hover:text-[var(--accent)] hover:underline"
                              >
                                {otherNode.label}
                              </button>
                              <span className="text-[11px] text-[var(--text-muted)]">
                                {relation}
                              </span>
                            </div>

                            {otherNode.type === 'note' && otherNode.noteId && (
                              <button
                                type="button"
                                onClick={() => onOpenNote(otherNode.noteId!)}
                                className="btn-interactive shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-primary)] px-2 py-1 text-[11px] font-medium text-[var(--text-normal)] transition-colors duration-150 hover:bg-[var(--bg-tertiary)]"
                              >
                                Mở ghi chú
                              </button>
                            )}
                          </li>
                        )
                      )}
                    </ul>
                  )}
                </div>
              </div>
            </aside>
          </>
        )}
      </div>
    </div>
  );
}
