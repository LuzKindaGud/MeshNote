import { getCustomGeminiKey, type MeshNoteDB } from '../db/database';
import type {
  GraphCacheRecord,
  GraphEdge,
  GraphFallbackReason,
  GraphNode,
  NoteRecord,
} from '../types/index';
import { createGraphAccumulator, extractLocalGraph } from './localExtractor';

interface GeminiApiConcept {
  id: string;
  label: string;
}

interface GeminiApiNoteLink {
  noteId: string;
  conceptId: string;
  relation: string;
}

interface GeminiApiConceptRelation {
  sourceConceptId: string;
  targetConceptId: string;
  relation: string;
}

interface GeminiApiGraphPayload {
  concepts: GeminiApiConcept[];
  noteLinks: GeminiApiNoteLink[];
  conceptRelations?: GeminiApiConceptRelation[];
  fallback?: boolean;
}

const textEncoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveFallbackReasonFromPayload(
  payload: unknown
): GraphFallbackReason | null {
  if (!isPlainObject(payload) || typeof payload.reason !== 'string') {
    return null;
  }
  switch (payload.reason) {
    case 'NO_API_KEY':
      return 'NO_API_KEY';
    case 'RATE_LIMITED':
      return 'RATE_LIMITED';
    case 'INVALID_GEMINI_RESPONSE':
    case 'INVALID_RESPONSE':
      return 'INVALID_RESPONSE';
    case 'OFFLINE':
      return 'OFFLINE';
    case 'GEMINI_ERROR':
    case 'GEMINI_FETCH_FAILED':
      return 'GEMINI_ERROR';
    default:
      return null;
  }
}

function resolveFallbackReasonFromErrorResponse(
  status: number,
  payload: unknown
): GraphFallbackReason {
  const payloadReason = resolveFallbackReasonFromPayload(payload);
  if (payloadReason) {
    return payloadReason;
  }
  if (status === 503) {
    return 'NO_API_KEY';
  }
  if (status === 429) {
    return 'RATE_LIMITED';
  }
  return 'GEMINI_ERROR';
}

function isValidGeminiApiGraphPayload(
  value: unknown
): value is GeminiApiGraphPayload {
  if (!isPlainObject(value)) {
    return false;
  }
  if (value.fallback === true) {
    return false;
  }
  if (!Array.isArray(value.concepts) || !Array.isArray(value.noteLinks)) {
    return false;
  }
  if (
    value.conceptRelations !== undefined &&
    !Array.isArray(value.conceptRelations)
  ) {
    return false;
  }
  return true;
}

function mapGeminiResponseToGraph(
  activeNotes: NoteRecord[],
  payload: GeminiApiGraphPayload
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const graph = createGraphAccumulator();

  for (const note of activeNotes) {
    graph.addNoteNode(note);
  }

  const conceptNodeIdByRawId = new Map<string, string>();

  for (const item of payload.concepts) {
    if (
      !isPlainObject(item) ||
      typeof item.id !== 'string' ||
      !item.id.trim() ||
      typeof item.label !== 'string' ||
      !item.label.trim()
    ) {
      continue;
    }
    const rawId = item.id.trim();
    if (conceptNodeIdByRawId.has(rawId)) {
      continue;
    }
    const nodeId = `concept:${rawId}`;
    conceptNodeIdByRawId.set(rawId, nodeId);
    graph.ensureConceptNode(nodeId, item.label.trim());
  }

  for (const link of payload.noteLinks) {
    if (
      !isPlainObject(link) ||
      typeof link.noteId !== 'string' ||
      typeof link.conceptId !== 'string' ||
      typeof link.relation !== 'string'
    ) {
      continue;
    }
    const noteId = link.noteId.trim();
    const conceptNodeId = conceptNodeIdByRawId.get(link.conceptId.trim());
    const relation = link.relation.trim();
    if (!graph.activeNoteIds.has(noteId) || !conceptNodeId || !relation) {
      continue;
    }
    graph.addEdge(`note:${noteId}`, conceptNodeId, relation);
  }

  for (const rel of payload.conceptRelations ?? []) {
    if (
      !isPlainObject(rel) ||
      typeof rel.sourceConceptId !== 'string' ||
      typeof rel.targetConceptId !== 'string' ||
      typeof rel.relation !== 'string'
    ) {
      continue;
    }
    const sourceNodeId = conceptNodeIdByRawId.get(rel.sourceConceptId.trim());
    const targetNodeId = conceptNodeIdByRawId.get(rel.targetConceptId.trim());
    const relation = rel.relation.trim();
    if (!sourceNodeId || !targetNodeId || !relation) {
      continue;
    }
    graph.addEdge(sourceNodeId, targetNodeId, relation);
  }

  return graph.finalize();
}

/**
 * Computes a deterministic SHA-256 fingerprint of active notes for graph cache staleness checks.
 */
export async function computeNotesFingerprint(
  notes: NoteRecord[]
): Promise<string> {
  const activeNotes = notes
    .filter((note) => note.deletedAt === null)
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const canonical = JSON.stringify(
    activeNotes.map((note) => ({
      id: note.id,
      folderId: note.folderId ?? null,
      title: note.title,
      content: note.content,
      tags: [...note.tags],
      contentHash: note.contentHash,
    }))
  );

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable');
  }

  const digest = await subtle.digest('SHA-256', textEncoder.encode(canonical));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Analyzes active workspace notes via `/api/analyze-graph`, falling back to `extractLocalGraph` on failure, and caches the result in IndexedDB.
 */
export async function analyzeWorkspaceGraph(
  database: MeshNoteDB,
  options?: { customApiKey?: string | null; fetchImpl?: typeof fetch }
): Promise<GraphCacheRecord> {
  const [allNotes, allFolders] = await Promise.all([
    database.notes.toArray(),
    database.folders.toArray(),
  ]);

  const activeNotes = allNotes
    .filter((note) => note.deletedAt === null)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const folderNamesById: Record<string, string> = {};
  for (const folder of allFolders) {
    if (folder.deletedAt === null) {
      folderNamesById[folder.id] = folder.name;
    }
  }

  const fingerprint = await computeNotesFingerprint(activeNotes);

  if (activeNotes.length === 0) {
    const emptyRecord: GraphCacheRecord = {
      id: 'workspace',
      nodes: [],
      edges: [],
      sourceMode: 'local-fallback',
      fallbackReason: null,
      analyzedAt: Date.now(),
      fingerprint,
    };
    await database.graphCache.put(emptyRecord);
    return emptyRecord;
  }

  const resolvedKey =
    options?.customApiKey !== undefined
      ? options.customApiKey?.trim() || null
      : await getCustomGeminiKey(database);

  const fetchFn = options?.fetchImpl ?? fetch;

  let nodes: GraphNode[] | null = null;
  let edges: GraphEdge[] | null = null;
  let sourceMode: GraphCacheRecord['sourceMode'] = 'local-fallback';
  let fallbackReason: GraphFallbackReason | null = null;

  try {
    const response = await fetchFn('/api/analyze-graph', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        notes: activeNotes.map((note) => ({
          id: note.id,
          title: note.title,
          content: note.content,
          tags: note.tags,
        })),
        ...(resolvedKey ? { apiKey: resolvedKey } : {}),
      }),
    });

    if (response.ok) {
      let payload: unknown;
      let parsedJsonOk = true;
      try {
        payload = await response.json();
      } catch {
        parsedJsonOk = false;
        fallbackReason = 'INVALID_RESPONSE';
      }

      if (parsedJsonOk) {
        if (isValidGeminiApiGraphPayload(payload)) {
          const mapped = mapGeminiResponseToGraph(activeNotes, payload);
          nodes = mapped.nodes;
          edges = mapped.edges;
          sourceMode = 'gemini';
          fallbackReason = null;
        } else {
          fallbackReason =
            resolveFallbackReasonFromPayload(payload) ?? 'INVALID_RESPONSE';
        }
      }
    } else {
      let errorPayload: unknown = null;
      try {
        errorPayload = await response.json();
      } catch {
        errorPayload = null;
      }
      fallbackReason = resolveFallbackReasonFromErrorResponse(
        response.status,
        errorPayload
      );
    }
  } catch {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      fallbackReason = 'OFFLINE';
    } else {
      fallbackReason = 'GEMINI_ERROR';
    }
  }

  if (nodes === null || edges === null) {
    const localGraph = extractLocalGraph(activeNotes, folderNamesById);
    nodes = localGraph.nodes;
    edges = localGraph.edges;
    sourceMode = 'local-fallback';
    fallbackReason = fallbackReason ?? 'GEMINI_ERROR';
  }

  const record: GraphCacheRecord = {
    id: 'workspace',
    nodes,
    edges,
    sourceMode,
    fallbackReason: sourceMode === 'gemini' ? null : fallbackReason,
    analyzedAt: Date.now(),
    fingerprint,
  };

  await database.graphCache.put(record);
  return record;
}
