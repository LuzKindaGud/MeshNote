import type { VercelRequest, VercelResponse } from '@vercel/node';

const MAX_NOTES = 50;
const MAX_TOTAL_CHARS = 40_000;
const MAX_TITLE_CHARS = 200;
const GEMINI_API_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

interface IncomingNote {
  id: string;
  title: string;
  content: string;
  tags: string[];
}

export interface GeminiConcept {
  id: string;
  label: string;
}

export interface GeminiNoteLink {
  noteId: string;
  conceptId: string;
  relation: string;
}

export interface GeminiConceptRelation {
  sourceConceptId: string;
  targetConceptId: string;
  relation: string;
}

export interface GeminiGraphResponse {
  concepts: GeminiConcept[];
  noteLinks: GeminiNoteLink[];
  conceptRelations: GeminiConceptRelation[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeIncomingNotes(rawNotes: unknown[]): IncomingNote[] {
  const sanitized: IncomingNote[] = [];

  for (const raw of rawNotes.slice(0, MAX_NOTES)) {
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || !raw.id.trim()) {
      continue;
    }
    const title = typeof raw.title === 'string' ? raw.title : '';
    const content = typeof raw.content === 'string' ? raw.content : '';
    const tags = Array.isArray(raw.tags)
      ? raw.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim())
      : [];

    sanitized.push({
      id: raw.id.trim(),
      title,
      content,
      tags,
    });
  }

  return sanitized;
}

function safeSliceUtf16(text: string, maxLength: number): string {
  if (maxLength <= 0) {
    return '';
  }
  if (text.length <= maxLength) {
    return text;
  }
  let end = maxLength;
  const lastCode = text.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

function fitContentToJsonBudget(
  note: Omit<IncomingNote, 'content'>,
  content: string,
  budget: number
): string {
  const emptyLength = JSON.stringify({ ...note, content: '' }).length;
  if (emptyLength >= budget || content.length === 0) {
    return '';
  }

  const fullLength = JSON.stringify({ ...note, content }).length;
  if (fullLength <= budget) {
    return content;
  }

  let low = 0;
  let high = Math.min(content.length, budget - emptyLength);
  let best = '';

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = safeSliceUtf16(content, mid);
    const serializedLength = JSON.stringify({ ...note, content: candidate }).length;
    if (serializedLength <= budget) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return best;
}

function capNotesToCharBudget(notes: IncomingNote[]): IncomingNote[] {
  if (notes.length === 0) {
    return [];
  }

  if (JSON.stringify(notes).length <= MAX_TOTAL_CHARS) {
    return notes;
  }

  let usedChars = 2; // '[' and ']'
  const capped: IncomingNote[] = [];

  for (let i = 0; i < notes.length; i += 1) {
    const note = notes[i];
    const remainingNotesCount = notes.length - i;
    const comma = capped.length > 0 ? 1 : 0;
    const totalRemaining = MAX_TOTAL_CHARS - usedChars - comma;
    if (totalRemaining <= 0) {
      break;
    }

    const fairBudget = Math.max(
      1,
      Math.floor(totalRemaining / remainingNotesCount)
    );
    const noteBudget = Math.min(totalRemaining, fairBudget);

    let title = safeSliceUtf16(note.title, MAX_TITLE_CHARS);
    while (
      title.length > 0 &&
      JSON.stringify({ id: note.id, title, content: '', tags: [] }).length > noteBudget
    ) {
      title = safeSliceUtf16(title, Math.floor(title.length / 2));
    }

    const baseCandidate = { id: note.id, title, content: '', tags: [] as string[] };
    if (JSON.stringify(baseCandidate).length > noteBudget) {
      continue;
    }

    const tags: string[] = [];
    for (const tag of note.tags) {
      const nextTags = [...tags, tag];
      if (
        JSON.stringify({ id: note.id, title, content: '', tags: nextTags }).length <=
        noteBudget
      ) {
        tags.push(tag);
      }
    }

    const content = fitContentToJsonBudget(
      { id: note.id, title, tags },
      note.content,
      noteBudget
    );

    const finalized: IncomingNote = {
      id: note.id,
      title,
      content,
      tags,
    };
    const serializedLength = JSON.stringify(finalized).length;
    if (usedChars + comma + serializedLength > MAX_TOTAL_CHARS) {
      break;
    }

    capped.push(finalized);
    usedChars += comma + serializedLength;
  }

  return capped;
}

function buildGeminiPrompt(notes: IncomingNote[]): string {
  return [
    'Phân tích danh sách ghi chú Markdown (có thể song ngữ Việt-Anh) để trích xuất đồ thị tri thức (Knowledge Graph).',
    'Yêu cầu:',
    '- Gộp các khái niệm đồng nghĩa song ngữ Việt-Anh thành 1 concept thống nhất (ví dụ: "Mã hóa đầu cuối" và "E2EE" -> 1 concept).',
    '- Chỉ dùng đúng noteId có trong danh sách đầu vào.',
    '- Nhãn relation ngắn gọn bằng tiếng Việt (2-4 từ).',
    '- Trả về DUY NHẤT JSON hợp lệ theo schema:',
    '{"concepts":[{"id":"c1","label":"..."}],"noteLinks":[{"noteId":"...","conceptId":"c1","relation":"..."}],"conceptRelations":[{"sourceConceptId":"c1","targetConceptId":"c2","relation":"..."}]}',
    '',
    `Notes JSON: ${JSON.stringify(notes)}`,
  ].join('\n');
}

function parseGeminiGraphJson(rawText: string): GeminiGraphResponse | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed) || !Array.isArray(parsed.concepts) || !Array.isArray(parsed.noteLinks)) {
    return null;
  }

  const concepts: GeminiConcept[] = [];
  for (const item of parsed.concepts) {
    if (
      isPlainObject(item) &&
      typeof item.id === 'string' &&
      item.id.trim().length > 0 &&
      typeof item.label === 'string' &&
      item.label.trim().length > 0
    ) {
      concepts.push({ id: item.id.trim(), label: item.label.trim() });
    }
  }

  const noteLinks: GeminiNoteLink[] = [];
  for (const item of parsed.noteLinks) {
    if (
      isPlainObject(item) &&
      typeof item.noteId === 'string' &&
      item.noteId.trim().length > 0 &&
      typeof item.conceptId === 'string' &&
      item.conceptId.trim().length > 0 &&
      typeof item.relation === 'string' &&
      item.relation.trim().length > 0
    ) {
      noteLinks.push({
        noteId: item.noteId.trim(),
        conceptId: item.conceptId.trim(),
        relation: item.relation.trim(),
      });
    }
  }

  const conceptRelations: GeminiConceptRelation[] = [];
  if (Array.isArray(parsed.conceptRelations)) {
    for (const item of parsed.conceptRelations) {
      if (
        isPlainObject(item) &&
        typeof item.sourceConceptId === 'string' &&
        item.sourceConceptId.trim().length > 0 &&
        typeof item.targetConceptId === 'string' &&
        item.targetConceptId.trim().length > 0 &&
        typeof item.relation === 'string' &&
        item.relation.trim().length > 0
      ) {
        conceptRelations.push({
          sourceConceptId: item.sourceConceptId.trim(),
          targetConceptId: item.targetConceptId.trim(),
          relation: item.relation.trim(),
        });
      }
    }
  }

  return { concepts, noteLinks, conceptRelations };
}

function parseRequestBody(rawBody: unknown): Record<string, unknown> | null {
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody);
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return isPlainObject(rawBody) ? rawBody : null;
}

/**
 * Vercel Serverless handler that extracts a Knowledge Graph from notes via Gemini 2.5 Flash.
 */
export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const originHeader = req.headers?.origin;
  if (typeof originHeader === 'string' && originHeader.trim().length > 0) {
    try {
      const originHost = new URL(originHeader).hostname.toLowerCase();
      const rawHost = Array.isArray(req.headers.host)
        ? req.headers.host[0]
        : req.headers.host;
      const requestHost = (rawHost ?? '').split(':')[0].toLowerCase();
      const isLocal =
        originHost === 'localhost' || originHost === '127.0.0.1';
      if (!isLocal && requestHost && originHost !== requestHost) {
        res.status(403).json({ error: 'Forbidden: cross-origin request rejected' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Forbidden: invalid Origin header' });
      return;
    }
  }

  const body = parseRequestBody(req.body);
  if (!body || !Array.isArray(body.notes)) {
    res.status(400).json({ error: 'Invalid request body: expected notes array' });
    return;
  }

  const customKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const envKey =
    typeof process !== 'undefined' && typeof process.env?.GEMINI_API_KEY === 'string'
      ? process.env.GEMINI_API_KEY.trim()
      : '';
  const apiKey = customKey || envKey;

  if (!apiKey) {
    res.status(503).json({ fallback: true, reason: 'NO_API_KEY' });
    return;
  }

  const cappedNotes = capNotesToCharBudget(sanitizeIncomingNotes(body.notes));
  if (cappedNotes.length === 0) {
    res.status(200).json({ concepts: [], noteLinks: [], conceptRelations: [] });
    return;
  }

  const prompt = buildGeminiPrompt(cappedNotes);

  try {
    const geminiResponse = await fetch(GEMINI_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      }),
    });

    if (!geminiResponse.ok) {
      if (geminiResponse.status === 429) {
        res.status(429).json({ fallback: true, reason: 'RATE_LIMITED' });
        return;
      }
      res.status(502).json({
        fallback: true,
        reason: 'GEMINI_ERROR',
        upstreamStatus: geminiResponse.status,
      });
      return;
    }

    const geminiJson = (await geminiResponse.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText =
      geminiJson.candidates?.[0]?.content?.parts
        ?.map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('') ?? '';

    const graph = parseGeminiGraphJson(rawText);
    if (!graph) {
      res.status(502).json({ fallback: true, reason: 'INVALID_GEMINI_RESPONSE' });
      return;
    }

    res.status(200).json(graph);
  } catch {
    res.status(502).json({ fallback: true, reason: 'GEMINI_FETCH_FAILED' });
  }
}
