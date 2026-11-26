import type { GraphEdge, GraphNode, NoteRecord } from '../types/index';

const MAX_SHARED_KEYWORDS = 20;
const MIN_KEYWORD_LENGTH = 3;

const STOPWORDS = new Set<string>([
  // Vietnamese stopwords
  'và',
  'của',
  'các',
  'những',
  'trong',
  'với',
  'cho',
  'từ',
  'này',
  'được',
  'khi',
  'nếu',
  'một',
  'hai',
  'ba',
  'không',
  'là',
  'có',
  'để',
  'trên',
  'dưới',
  'về',
  'như',
  'hoặc',
  'nhưng',
  'thì',
  'mà',
  'bằng',
  'theo',
  'tại',
  'qua',
  'đến',
  'sau',
  'trước',
  'đã',
  'sẽ',
  'đang',
  'cũng',
  'rất',
  'lại',
  'còn',
  'vào',
  'nên',
  'vì',
  'do',
  'tuy',
  'nào',
  'gì',
  'đây',
  'đó',
  'kia',
  'tôi',
  'bạn',
  'mình',
  'chúng',
  'mọi',
  'mỗi',
  'tất',
  'cả',
  'hơn',
  'nhất',
  'cùng',
  'khác',
  'mới',
  'nữa',
  'thêm',
  'chỉ',
  'ngay',
  'luôn',
  'bên',
  'giữa',
  'ngoài',
  'nhiều',
  'quá',
  'thế',
  'vậy',
  'sao',
  'bao',
  'nhiêu',
  'lần',
  'lúc',
  'nơi',
  'chỗ',
  'việc',
  'cách',
  'phần',
  'loại',
  'người',
  'nhằm',
  'giúp',
  'cần',
  'phải',
  'thể',
  'bất',
  'kỳ',
  'hay',
  'vẫn',
  'hầu',
  'hết',
  'đều',
  'từng',
  'cạnh',
  'gần',
  'bởi',
  'dù',
  'ấy',
  'nọ',
  'vừa',
  'xong',
  'rồi',
  'chưa',
  'đừng',
  'hãy',
  'cứ',
  'thôi',
  'nhé',
  'nha',
  'vâng',
  // English stopwords
  'the',
  'and',
  'for',
  'are',
  'but',
  'not',
  'you',
  'all',
  'can',
  'had',
  'her',
  'was',
  'one',
  'our',
  'out',
  'day',
  'get',
  'has',
  'him',
  'his',
  'how',
  'its',
  'may',
  'new',
  'now',
  'old',
  'see',
  'two',
  'way',
  'who',
  'did',
  'let',
  'put',
  'say',
  'she',
  'too',
  'use',
  'with',
  'that',
  'this',
  'from',
  'they',
  'will',
  'have',
  'been',
  'more',
  'when',
  'what',
  'were',
  'your',
  'them',
  'then',
  'than',
  'into',
  'only',
  'some',
  'such',
  'time',
  'very',
  'just',
  'know',
  'take',
  'also',
  'back',
  'most',
  'each',
  'make',
  'like',
  'over',
  'well',
  'here',
  'both',
  'need',
  'used',
  'using',
  'between',
  'through',
  'about',
  'after',
  'before',
  'while',
  'where',
  'which',
  'their',
  'there',
  'these',
  'those',
  'would',
  'could',
  'should',
  'other',
  'being',
  'under',
  'above',
  'below',
  'same',
  'does',
  'done',
  'still',
  'even',
  'much',
  'many',
  'every',
  'must',
  'without',
  'within',
  'across',
  'against',
  'during',
  'because',
  'since',
  'until',
  'either',
  'neither',
  'though',
  'although',
  'unless',
  'whether',
  'however',
  'therefore',
  'thus',
  'hence',
  'note',
  'notes',
]);

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function stripMarkdownCodeSpans(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\r\n]*`/g, ' ');
}

function stripUrls(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, ' ');
}

function extractInlineTags(proseWithoutCodeAndUrls: string): string[] {
  const tags: string[] = [];
  const regex = /(?:^|[\s(])#([\p{L}][\p{L}\p{N}_-]{0,63})/gu;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(proseWithoutCodeAndUrls)) !== null) {
    tags.push(match[1]);
  }
  return tags;
}

function extractWikilinkTargets(proseWithoutCode: string): string[] {
  const targets: string[] = [];
  const regex = /\[\[([^[\]\r\n]+?)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(proseWithoutCode)) !== null) {
    const raw = match[1].split('|')[0].split('#')[0].trim();
    if (raw.length > 0) {
      targets.push(raw);
    }
  }
  return targets;
}

function tokenizeKeywords(text: string, excludedTags: Set<string>): string[] {
  const cleaned = stripUrls(text)
    .replace(/\[\[|\]\]/g, ' ')
    .replace(/`/g, ' ');
  const matches = cleaned.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return matches.filter(
    (token) =>
      token.length >= MIN_KEYWORD_LENGTH &&
      !/^\d+$/.test(token) &&
      !STOPWORDS.has(token) &&
      !excludedTags.has(token)
  );
}

export interface GraphAccumulator {
  activeNoteIds: Set<string>;
  addNoteNode: (note: NoteRecord) => string;
  ensureConceptNode: (id: string, label: string) => void;
  addEdge: (source: string, target: string, label: string) => void;
  finalize: () => { nodes: GraphNode[]; edges: GraphEdge[] };
}

/**
 * Creates a deduplicating accumulator for graph nodes, edges, and incident-degree weights.
 */
export function createGraphAccumulator(): GraphAccumulator {
  const noteNodes = new Map<string, GraphNode>();
  const conceptNodes = new Map<string, GraphNode>();
  const edgesByKey = new Map<string, GraphEdge>();
  const activeNoteIds = new Set<string>();

  function addNoteNode(note: NoteRecord): string {
    activeNoteIds.add(note.id);
    const noteNodeId = `note:${note.id}`;
    if (!noteNodes.has(noteNodeId)) {
      noteNodes.set(noteNodeId, {
        id: noteNodeId,
        label: note.title.trim() || 'Không tiêu đề',
        type: 'note',
        noteId: note.id,
        weight: 1,
      });
    }
    return noteNodeId;
  }

  function ensureConceptNode(id: string, label: string): void {
    if (!conceptNodes.has(id)) {
      conceptNodes.set(id, {
        id,
        label,
        type: 'concept',
        weight: 1,
      });
    }
  }

  function addEdge(source: string, target: string, label: string): void {
    if (source === target) {
      return;
    }
    const key = `${source}-->${target}::${label}`;
    if (!edgesByKey.has(key)) {
      edgesByKey.set(key, {
        id: `edge:${source}__${target}__${edgesByKey.size + 1}`,
        source,
        target,
        label,
      });
    }
  }

  function finalize(): { nodes: GraphNode[]; edges: GraphEdge[] } {
    const edges = Array.from(edgesByKey.values());
    const degreeByNodeId = new Map<string, number>();
    for (const edge of edges) {
      degreeByNodeId.set(edge.source, (degreeByNodeId.get(edge.source) ?? 0) + 1);
      degreeByNodeId.set(edge.target, (degreeByNodeId.get(edge.target) ?? 0) + 1);
    }

    const nodes: GraphNode[] = [
      ...Array.from(noteNodes.values()),
      ...Array.from(conceptNodes.values()),
    ].map((node) => ({
      ...node,
      weight: Math.max(1, degreeByNodeId.get(node.id) ?? 0),
    }));

    return { nodes, edges };
  }

  return {
    activeNoteIds,
    addNoteNode,
    ensureConceptNode,
    addEdge,
    finalize,
  };
}

/**
 * Deterministically builds a local Knowledge Graph from active notes' [[wikilinks]], #tags, shared folders, and shared keywords.
 */
export function extractLocalGraph(
  notes: NoteRecord[],
  folderNamesById?: Record<string, string>
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const activeNotes = notes.filter((note) => note.deletedAt === null);
  if (activeNotes.length === 0) {
    return { nodes: [], edges: [] };
  }

  const graph = createGraphAccumulator();
  const noteIdsByTitle = new Map<string, string[]>();

  for (const note of activeNotes) {
    graph.addNoteNode(note);

    const normTitle = normalizeTitle(note.title);
    if (normTitle.length > 0) {
      const existing = noteIdsByTitle.get(normTitle) ?? [];
      existing.push(note.id);
      noteIdsByTitle.set(normTitle, existing);
    }
  }

  const allTagNames = new Set<string>();
  const folderGroups = new Map<string, string[]>();

  for (const note of activeNotes) {
    const sourceNodeId = `note:${note.id}`;
    const proseWithoutCode = stripMarkdownCodeSpans(note.content);
    const proseWithoutCodeAndUrls = stripUrls(proseWithoutCode);

    // 1. Explicit [[wikilinks]] between active notes
    for (const rawTarget of extractWikilinkTargets(proseWithoutCode)) {
      const normalizedTarget = normalizeTitle(rawTarget);
      const matchedIds = noteIdsByTitle.get(normalizedTarget);
      if (matchedIds) {
        for (const targetNoteId of matchedIds) {
          graph.addEdge(sourceNodeId, `note:${targetNoteId}`, 'liên kết');
        }
      } else if (graph.activeNoteIds.has(rawTarget)) {
        graph.addEdge(sourceNodeId, `note:${rawTarget}`, 'liên kết');
      }
    }

    // 2. #tags (note.tags + inline #tags)
    const combinedTags = [...note.tags, ...extractInlineTags(proseWithoutCodeAndUrls)];
    for (const rawTag of combinedTags) {
      const normalizedTag = rawTag.trim().replace(/^#+/, '').toLowerCase();
      if (!normalizedTag) {
        continue;
      }
      allTagNames.add(normalizedTag);
      const conceptId = `concept:tag:${normalizedTag}`;
      graph.ensureConceptNode(conceptId, `#${normalizedTag}`);
      graph.addEdge(sourceNodeId, conceptId, 'gắn thẻ');
    }

    // Group active notes by folder for shared-folder concepts
    if (note.folderId && folderNamesById?.[note.folderId]?.trim()) {
      const group = folderGroups.get(note.folderId) ?? [];
      group.push(note.id);
      folderGroups.set(note.folderId, group);
    }
  }

  // 3. Shared folders (>= 2 active notes in the same named folder)
  for (const [folderId, noteIds] of folderGroups.entries()) {
    if (noteIds.length < 2) {
      continue;
    }
    const folderName = folderNamesById?.[folderId]?.trim();
    if (!folderName) {
      continue;
    }
    const conceptId = `concept:folder:${folderId}`;
    graph.ensureConceptNode(conceptId, folderName);
    for (const noteId of noteIds) {
      graph.addEdge(`note:${noteId}`, conceptId, 'thư mục');
    }
  }

  // 4. Shared Vietnamese/English keywords (>= 2 active notes, stopwords filtered)
  if (activeNotes.length >= 2) {
    const keywordStats = new Map<
      string,
      { noteIds: Set<string>; totalOccurrences: number }
    >();

    for (const note of activeNotes) {
      const tokens = tokenizeKeywords(`${note.title}\n${note.content}`, allTagNames);
      for (const token of tokens) {
        let entry = keywordStats.get(token);
        if (!entry) {
          entry = { noteIds: new Set<string>(), totalOccurrences: 0 };
          keywordStats.set(token, entry);
        }
        entry.noteIds.add(note.id);
        entry.totalOccurrences += 1;
      }
    }

    const sharedKeywords = Array.from(keywordStats.entries())
      .filter(([, entry]) => entry.noteIds.size >= 2)
      .sort((a, b) => {
        if (b[1].noteIds.size !== a[1].noteIds.size) {
          return b[1].noteIds.size - a[1].noteIds.size;
        }
        if (b[1].totalOccurrences !== a[1].totalOccurrences) {
          return b[1].totalOccurrences - a[1].totalOccurrences;
        }
        return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
      })
      .slice(0, MAX_SHARED_KEYWORDS);

    for (const [keyword, entry] of sharedKeywords) {
      const conceptId = `concept:kw:${keyword}`;
      graph.ensureConceptNode(conceptId, keyword);
      for (const noteId of entry.noteIds) {
        graph.addEdge(`note:${noteId}`, conceptId, 'từ khóa');
      }
    }
  }

  return graph.finalize();
}
