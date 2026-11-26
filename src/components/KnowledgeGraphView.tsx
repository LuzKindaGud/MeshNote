import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, {
  type Core,
  type ElementDefinition,
  type Layouts,
  type StylesheetStyle,
} from 'cytoscape';
import {
  AlertTriangle,
  ExternalLink,
  Maximize2,
  Network,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { computeNotesFingerprint } from '../graph/graphService';
import type {
  FolderRecord,
  GraphCacheRecord,
  GraphEdge,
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
}

const CYTOSCAPE_STYLES: StylesheetStyle[] = [
  {
    selector: 'node',
    style: {
      label: 'data(label)',
      'font-size': 12,
      'font-weight': 600,
      'text-valign': 'center',
      'text-halign': 'center',
      'text-wrap': 'wrap',
      'text-max-width': '130px',
      'transition-property': 'opacity, border-width, border-color',
      'transition-duration': 150,
    },
  },
  {
    selector: 'node[type = "note"]',
    style: {
      shape: 'round-rectangle',
      'background-color': '#dbeafe',
      'border-color': '#2563eb',
      'border-width': 2,
      color: '#1e3a8a',
      width: 'mapData(weight, 1, 10, 110, 165)',
      height: 44,
      padding: '10px',
    },
  },
  {
    selector: 'node[type = "concept"]',
    style: {
      shape: 'ellipse',
      'background-color': '#f3e8ff',
      'border-color': '#9333ea',
      'border-width': 2,
      color: '#581c87',
      width: 'mapData(weight, 1, 10, 56, 96)',
      height: 'mapData(weight, 1, 10, 42, 72)',
      padding: '8px',
    },
  },
  {
    selector: 'edge',
    style: {
      width: 1.75,
      'line-color': '#cbd5e1',
      'target-arrow-color': '#94a3b8',
      'target-arrow-shape': 'triangle',
      'curve-style': 'bezier',
      label: 'data(label)',
      'font-size': 10,
      color: '#475569',
      'text-rotation': 'autorotate',
      'text-background-color': '#ffffff',
      'text-background-opacity': 0.9,
      'text-background-padding': '2px',
    },
  },
  {
    selector: '.dimmed',
    style: {
      opacity: 0.18,
    },
  },
  {
    selector: 'node.highlighted',
    style: {
      opacity: 1,
      'border-width': 3,
      'border-color': '#0f172a',
      'z-index': 10,
    },
  },
  {
    selector: 'edge.highlighted',
    style: {
      opacity: 1,
      width: 2.5,
      'line-color': '#2563eb',
      'target-arrow-color': '#2563eb',
      'z-index': 10,
    },
  },
];

function shouldUseHeadlessCytoscape(): boolean {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') {
    return true;
  }
  if (/jsdom/i.test(navigator.userAgent)) {
    return true;
  }
  try {
    const probe = document.createElement('canvas');
    return typeof probe.getContext !== 'function' || probe.getContext('2d') === null;
  } catch {
    return true;
  }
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
}: KnowledgeGraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const layoutRef = useRef<Layouts | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [showConcepts, setShowConcepts] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [currentFingerprint, setCurrentFingerprint] = useState<string | null>(
    null
  );
  const [renderError, setRenderError] = useState<string | null>(null);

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
  }, [graphCache, searchQuery, showConcepts]);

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

    const headless = shouldUseHeadlessCytoscape();
    const elements: ElementDefinition[] = [
      ...visibleGraph.nodes.map((node) => ({
        data: {
          id: node.id,
          label: node.label,
          type: node.type,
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
    try {
      setRenderError(null);
      cyInstance = cytoscape({
        ...(headless ? { headless: true } : { container }),
        elements,
        style: CYTOSCAPE_STYLES,
        minZoom: 0.25,
        maxZoom: 2.5,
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

      const layout = cyInstance.layout({
        name: 'cose',
        animate: false,
        fit: true,
        padding: 32,
      });
      layoutRef.current = layout;
      layout.run();

      cyRef.current = cyInstance;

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
  }, [visibleGraph]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    cy.elements().removeClass('highlighted dimmed');
    if (!selectedNodeId) {
      return;
    }
    const target = cy.getElementById(selectedNodeId);
    if (target.length === 0) {
      return;
    }
    const neighborhood = target.closedNeighborhood();
    cy.elements().not(neighborhood).addClass('dimmed');
    neighborhood.addClass('highlighted');
  }, [selectedNodeId, visibleGraph]);

  const handleRerunLayout = () => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    layoutRef.current?.stop();
    const layout = cy.layout({
      name: 'cose',
      animate: false,
      fit: true,
      padding: 32,
    });
    layoutRef.current = layout;
    layout.run();
  };

  const handleFitGraph = () => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    cy.fit(undefined, 32);
  };

  const selectedNode = selectedNodeId
    ? (visibleNodeById.get(selectedNodeId) ?? null)
    : null;

  const selectedNote =
    selectedNode?.noteId ? (activeNoteById.get(selectedNode.noteId) ?? null) : null;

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
          results.push({ edgeId: edge.id, relation: edge.label, otherNode: other });
        }
      } else if (edge.target === selectedNode.id) {
        const other = visibleNodeById.get(edge.source);
        if (other) {
          results.push({ edgeId: edge.id, relation: edge.label, otherNode: other });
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

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-50 text-slate-900">
      <div className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={() => {
                void onAnalyzeGraph();
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            >
              <Sparkles
                className={`h-4 w-4 ${isAnalyzing ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              <span>
                {isAnalyzing
                  ? 'Đang phân tích...'
                  : 'Phân tích Knowledge Graph (AI)'}
              </span>
            </button>

            {graphCache && (
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${
                  graphCache.sourceMode === 'gemini'
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                    : 'border-slate-300 bg-slate-100 text-slate-800'
                }`}
              >
                {graphCache.sourceMode === 'gemini'
                  ? 'Nguồn: Gemini AI'
                  : 'Nguồn: Phân tích cục bộ (Offline/Fallback)'}
              </span>
            )}

            {graphCache && (
              <span className="text-xs text-slate-600">
                {noteNodeCount} ghi chú • {conceptNodeCount} khái niệm •{' '}
                {visibleGraph.edges.length} liên kết
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Tìm node trên đồ thị..."
                aria-label="Tìm node trên đồ thị"
                className="w-48 rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:bg-white focus:outline-none sm:w-56"
              />
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
              <input
                type="checkbox"
                checked={showConcepts}
                onChange={(event) => setShowConcepts(event.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
              />
              <span>Hiện node khái niệm</span>
            </label>

            <button
              type="button"
              onClick={handleRerunLayout}
              disabled={visibleGraph.nodes.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chạy lại bố cục</span>
            </button>

            <button
              type="button"
              onClick={handleFitGraph}
              disabled={visibleGraph.nodes.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Vừa màn hình</span>
            </button>
          </div>
        </div>

        <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-600">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
          <span>
            Quyền riêng tư: Nội dung ghi chú chỉ được gửi tới AI khi bạn bấm nút
            phân tích. Khi ngoại tuyến hoặc chưa có API key, hệ thống tự trích
            xuất đồ thị cục bộ.
          </span>
        </p>

        {isOutdated && (
          <div
            role="status"
            className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Ghi chú đã thay đổi kể từ lần phân tích trước. Bấm &ldquo;Phân
                tích Knowledge Graph (AI)&rdquo; để cập nhật đồ thị mới nhất.
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative flex min-h-[300px] min-w-0 flex-1 flex-col bg-slate-50">
          {!graphCache ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-100 text-sky-700">
                <Network className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="text-base font-bold text-slate-900">
                Chưa có dữ liệu Đồ thị tri thức
              </h2>
              <p className="mt-1 max-w-md text-xs leading-5 text-slate-600">
                {activeNotes.length === 0
                  ? 'Hãy tạo ít nhất một ghi chú hoặc tạo 5 ghi chú mẫu trước, sau đó bấm nút phân tích ở trên.'
                  : 'Bấm "Phân tích Knowledge Graph (AI)" để trích xuất mạng lưới khái niệm, liên kết [[wikilink]] và thẻ #tag từ các ghi chú của bạn.'}
              </p>
            </div>
          ) : visibleGraph.nodes.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <p className="text-sm font-semibold text-slate-700">
                {graphCache.nodes.length === 0
                  ? 'Chưa có ghi chú nào để dựng đồ thị.'
                  : 'Không tìm thấy node nào khớp với bộ lọc hiện tại.'}
              </p>
            </div>
          ) : (
            <>
              <div
                ref={containerRef}
                aria-label="Bản đồ đồ thị tri thức Cytoscape"
                className="min-h-[280px] w-full flex-1 bg-white"
              />

              {renderError && (
                <div className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
                  Khung vẽ canvas tạm không khả dụng ({renderError}). Bạn vẫn có
                  thể duyệt danh sách node bên dưới.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/90 px-4 py-2 text-xs">
                <div className="flex items-center gap-3 text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-3 w-4 rounded border border-blue-600 bg-blue-100" />
                    <span>Ghi chú</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-3 w-3 rounded-full border border-purple-600 bg-purple-100" />
                    <span>Khái niệm / Tag</span>
                  </span>
                </div>

                <div className="flex max-h-24 max-w-full flex-wrap items-center gap-1.5 overflow-y-auto">
                  {visibleGraph.nodes.map((node) => {
                    const isSelected = node.id === selectedNodeId;
                    return (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => setSelectedNodeId(node.id)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                          isSelected
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : node.type === 'note'
                              ? 'border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100'
                              : 'border-purple-200 bg-purple-50 text-purple-900 hover:bg-purple-100'
                        }`}
                      >
                        {node.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        {selectedNode && (
          <aside
            aria-label="Chi tiết node đồ thị"
            className="flex max-h-72 w-full shrink-0 flex-col border-t border-slate-200 bg-white md:max-h-none md:w-80 md:border-l md:border-t-0"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div>
                <span
                  className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                    selectedNode.type === 'note'
                      ? 'border-blue-200 bg-blue-50 text-blue-900'
                      : 'border-purple-200 bg-purple-50 text-purple-900'
                  }`}
                >
                  {selectedNode.type === 'note' ? 'Ghi chú' : 'Khái niệm'}
                </span>
                <h3 className="mt-1.5 text-sm font-bold text-slate-900">
                  {selectedNode.label}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="Đóng chi tiết node"
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              {selectedNode.type === 'note' && selectedNote && (
                <div className="space-y-2.5">
                  {selectedNote.folderId &&
                    folderNameById.has(selectedNote.folderId) && (
                      <p className="text-slate-500">
                        Thư mục:{' '}
                        <span className="font-semibold text-slate-800">
                          {folderNameById.get(selectedNote.folderId)}
                        </span>
                      </p>
                    )}

                  <p className="leading-5 text-slate-700">
                    {getNoteSnippet(selectedNote.content)}
                  </p>

                  {selectedNote.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {selectedNote.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenNote(selectedNote.id)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Mở ghi chú</span>
                  </button>
                </div>
              )}

              <div>
                <h4 className="mb-2 font-semibold uppercase tracking-wider text-slate-500">
                  Liên kết ({selectedConnections.length})
                </h4>
                {selectedConnections.length === 0 ? (
                  <p className="text-slate-500">Chưa có liên kết hiển thị.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {selectedConnections.map(({ edgeId, relation, otherNode }) => (
                      <li
                        key={edgeId}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2"
                      >
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(otherNode.id)}
                            className="block truncate text-left font-semibold text-slate-900 hover:underline"
                          >
                            {otherNode.label}
                          </button>
                          <span className="text-[11px] text-slate-500">
                            {relation}
                          </span>
                        </div>

                        {otherNode.type === 'note' && otherNode.noteId && (
                          <button
                            type="button"
                            onClick={() => onOpenNote(otherNode.noteId!)}
                            className="shrink-0 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                          >
                            Mở ghi chú
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
