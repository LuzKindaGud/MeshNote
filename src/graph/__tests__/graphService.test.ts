import type { VercelRequest, VercelResponse } from '@vercel/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import handler from '../../../api/analyze-graph';
import { createNote, MeshNoteDB, setCustomGeminiKey, softDeleteNote } from '../../db/database';
import { analyzeWorkspaceGraph, computeNotesFingerprint } from '../graphService';

function createMockVercelResponse() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, unknown>,
    setHeader(name: string, value: unknown) {
      this.headers[name] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    send(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as VercelResponse & {
    statusCode: number;
    body: unknown;
  };
}

describe('graphService & analyze-graph API handler', () => {
  const openDbs: MeshNoteDB[] = [];
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalFetch = globalThis.fetch;

  async function createTestDb(): Promise<MeshNoteDB> {
    const database = new MeshNoteDB(`test-graph-${crypto.randomUUID()}`);
    await database.open();
    openDbs.push(database);
    return database;
  }

  afterEach(async () => {
    for (const database of openDbs.splice(0)) {
      database.close();
      await database.delete();
    }
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('parses_gemini_api_response_and_caches_in_indexeddb', async () => {
    const database = await createTestDb();
    const note1 = await createNote(
      {
        title: 'Đồng bộ WebRTC',
        content: 'Sử dụng [[Mã hóa E2EE]] qua DataChannel.',
        tags: ['webrtc'],
      },
      database
    );
    const note2 = await createNote(
      {
        title: 'Mã hóa E2EE',
        content: 'Dùng AES-GCM 256-bit.',
        tags: ['crypto'],
      },
      database
    );
    const deleted = await createNote(
      {
        title: 'Ghi chú đã xóa',
        content: 'Không được gửi lên AI',
        tags: ['deleted'],
      },
      database
    );
    await softDeleteNote(deleted.id, database);
    await setCustomGeminiKey('user-custom-key-123', database);

    const expectedFingerprint = await computeNotesFingerprint([note1, note2]);

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          concepts: [
            { id: 'c1', label: 'WebRTC P2P' },
            { id: 'c2', label: 'Mã hóa AES-GCM' },
          ],
          noteLinks: [
            { noteId: note1.id, conceptId: 'c1', relation: 'sử dụng' },
            { noteId: note2.id, conceptId: 'c2', relation: 'triển khai' },
          ],
          conceptRelations: [
            {
              sourceConceptId: 'c1',
              targetConceptId: 'c2',
              relation: 'bảo mật bởi',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const result = await analyzeWorkspaceGraph(database, {
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/analyze-graph');
    expect(init?.method).toBe('POST');
    const sentBody = JSON.parse(init?.body as string);
    expect(sentBody.apiKey).toBe('user-custom-key-123');
    expect(sentBody.notes.map((n: { id: string }) => n.id).sort()).toEqual(
      [note1.id, note2.id].sort()
    );

    expect(result.id).toBe('workspace');
    expect(result.sourceMode).toBe('gemini');
    expect(result.fallbackReason).toBeNull();
    expect(result.fingerprint).toBe(expectedFingerprint);
    expect(result.nodes.filter((n) => n.type === 'note')).toHaveLength(2);
    expect(result.nodes.filter((n) => n.type === 'concept')).toHaveLength(2);
    expect(result.edges).toHaveLength(3);

    const cached = await database.graphCache.get('workspace');
    expect(cached).toEqual(result);
  });

  it('falls_back_to_local_extractor_on_503_429_network_error_or_bad_json', async () => {
    const database = await createTestDb();
    const noteA = await createNote(
      {
        title: 'WebRTC Sync',
        content: 'DataChannel sync connects [[IndexedDB Storage]] #webrtc',
        tags: ['webrtc'],
      },
      database
    );
    const noteB = await createNote(
      {
        title: 'IndexedDB Storage',
        content: 'Local storage for DataChannel sync #webrtc',
        tags: ['webrtc'],
      },
      database
    );
    const expectedFingerprint = await computeNotesFingerprint([noteA, noteB]);

    const failureScenarios: Array<() => Promise<Response>> = [
      async () =>
        new Response(
          JSON.stringify({ fallback: true, reason: 'NO_API_KEY' }),
          { status: 503 }
        ),
      async () =>
        new Response(
          JSON.stringify({ fallback: true, reason: 'RATE_LIMITED' }),
          { status: 429 }
        ),
      async () => {
        throw new Error('Network offline');
      },
      async () => new Response('{not-valid-json', { status: 200 }),
      async () =>
        new Response(JSON.stringify({ wrongShape: true }), { status: 200 }),
    ];

    for (const makeFetchResponse of failureScenarios) {
      const fetchMock = vi.fn<typeof fetch>(makeFetchResponse);
      const result = await analyzeWorkspaceGraph(database, {
        fetchImpl: fetchMock,
      });

      expect(result.id).toBe('workspace');
      expect(result.sourceMode).toBe('local-fallback');
      expect(result.fingerprint).toBe(expectedFingerprint);
      expect(result.nodes.filter((n) => n.type === 'note')).toHaveLength(2);
      expect(result.edges.length).toBeGreaterThanOrEqual(2);

      const cached = await database.graphCache.get('workspace');
      expect(cached).toEqual(result);
    }
  });

  it('api_handler_enforces_503_no_key_and_truncates_50_notes_40k_chars', async () => {
    delete process.env.GEMINI_API_KEY;

    // 1. Rejects non-POST with 405
    const res405 = createMockVercelResponse();
    await handler(
      { method: 'GET', body: {} } as unknown as VercelRequest,
      res405
    );
    expect(res405.statusCode).toBe(405);

    // 2. Returns 503 NO_API_KEY when neither req.body.apiKey nor env key exists
    const res503 = createMockVercelResponse();
    await handler(
      {
        method: 'POST',
        body: { notes: [{ id: '1', title: 'A', content: 'B', tags: [] }] },
      } as unknown as VercelRequest,
      res503
    );
    expect(res503.statusCode).toBe(503);
    expect(res503.body).toEqual({ fallback: true, reason: 'NO_API_KEY' });

    // 3. Caps input at 50 notes and 40,000 chars, calls Gemini 2.5 Flash JSON mode
    const manyLongNotes = Array.from({ length: 60 }, (_, idx) => ({
      id: `note-${idx}`,
      title: `Title ${idx}`,
      content: 'x'.repeat(1500),
      tags: ['tag1'],
    }));

    const geminiFetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      concepts: [{ id: 'c1', label: 'Khái niệm' }],
                      noteLinks: [
                        {
                          noteId: 'note-0',
                          conceptId: 'c1',
                          relation: 'thuộc về',
                        },
                      ],
                      conceptRelations: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    globalThis.fetch = geminiFetchMock;

    const res200 = createMockVercelResponse();
    await handler(
      {
        method: 'POST',
        body: {
          notes: manyLongNotes,
          apiKey: '  direct-api-key  ',
        },
      } as unknown as VercelRequest,
      res200
    );

    expect(res200.statusCode).toBe(200);
    expect(res200.body).toEqual({
      concepts: [{ id: 'c1', label: 'Khái niệm' }],
      noteLinks: [{ noteId: 'note-0', conceptId: 'c1', relation: 'thuộc về' }],
      conceptRelations: [],
    });

    expect(geminiFetchMock).toHaveBeenCalledTimes(1);
    const [geminiUrl, geminiInit] = geminiFetchMock.mock.calls[0];
    expect(String(geminiUrl)).toContain(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
    );
    const headers = new Headers(geminiInit?.headers);
    expect(headers.get('x-goog-api-key')).toBe('direct-api-key');

    const geminiPayload = JSON.parse(geminiInit?.body as string);
    expect(geminiPayload.generationConfig?.responseMimeType).toBe(
      'application/json'
    );
    const promptText: string = geminiPayload.contents[0].parts[0].text;
    // Must not include note-50..note-59
    expect(promptText).toContain('note-0');
    expect(promptText).not.toContain('note-50');
    const jsonMarker = 'Notes JSON: ';
    const markerIndex = promptText.indexOf(jsonMarker);
    expect(markerIndex).toBeGreaterThan(-1);
    const forwardedNotesJson = promptText.slice(markerIndex + jsonMarker.length);
    const forwardedNotes = JSON.parse(forwardedNotesJson) as Array<{
      id: string;
      title: string;
      content: string;
      tags: string[];
    }>;
    expect(forwardedNotes.length).toBeLessThanOrEqual(50);
    expect(forwardedNotesJson.length).toBeLessThanOrEqual(40_000);
    // Total char count across prompt wrapper + capped notes
    expect(promptText.length).toBeLessThanOrEqual(42_500);

    // 4. Uses process.env.GEMINI_API_KEY when req.body.apiKey is omitted and surfaces upstream 429
    process.env.GEMINI_API_KEY = 'env-gemini-key';
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('rate limited', { status: 429 })
    );
    const res429 = createMockVercelResponse();
    await handler(
      {
        method: 'POST',
        body: { notes: [{ id: '1', title: 'T', content: 'C', tags: [] }] },
      } as unknown as VercelRequest,
      res429
    );
    expect(res429.statusCode).toBe(429);
    expect(res429.body).toEqual({ fallback: true, reason: 'RATE_LIMITED' });
  });

  it('returns_empty_graph_for_empty_workspace_without_calling_api', async () => {
    const database = await createTestDb();
    const fetchMock = vi.fn<typeof fetch>();

    const result = await analyzeWorkspaceGraph(database, {
      fetchImpl: fetchMock,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.id).toBe('workspace');
    expect(result.sourceMode).toBe('local-fallback');
    expect(result.fallbackReason).toBeNull();
    expect(result.nodes).toEqual([]);
    expect(result.edges).toEqual([]);
    expect(result.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('maps_fallback_reasons_accurately_for_all_failure_modes', async () => {
    const database = await createTestDb();
    await createNote(
      {
        title: 'Ghi chú A',
        content: 'Nội dung kiểm thử #meshnote',
        tags: ['meshnote'],
      },
      database
    );

    const scenarios: Array<{
      name: string;
      onLine?: boolean;
      makeFetch: () => Promise<Response>;
      expectedReason:
        | 'NO_API_KEY'
        | 'RATE_LIMITED'
        | 'INVALID_RESPONSE'
        | 'OFFLINE'
        | 'GEMINI_ERROR';
    }> = [
      {
        name: 'HTTP 503 NO_API_KEY',
        makeFetch: async () =>
          new Response(JSON.stringify({ fallback: true, reason: 'NO_API_KEY' }), {
            status: 503,
          }),
        expectedReason: 'NO_API_KEY',
      },
      {
        name: 'HTTP 503 without JSON body',
        makeFetch: async () => new Response('Service Unavailable', { status: 503 }),
        expectedReason: 'NO_API_KEY',
      },
      {
        name: 'HTTP 429 RATE_LIMITED',
        makeFetch: async () =>
          new Response(JSON.stringify({ fallback: true, reason: 'RATE_LIMITED' }), {
            status: 429,
          }),
        expectedReason: 'RATE_LIMITED',
      },
      {
        name: 'HTTP 502 INVALID_GEMINI_RESPONSE',
        makeFetch: async () =>
          new Response(
            JSON.stringify({ fallback: true, reason: 'INVALID_GEMINI_RESPONSE' }),
            { status: 502 }
          ),
        expectedReason: 'INVALID_RESPONSE',
      },
      {
        name: 'HTTP 200 malformed JSON',
        makeFetch: async () => new Response('{bad-json', { status: 200 }),
        expectedReason: 'INVALID_RESPONSE',
      },
      {
        name: 'HTTP 200 invalid schema',
        makeFetch: async () =>
          new Response(JSON.stringify({ unexpected: true }), { status: 200 }),
        expectedReason: 'INVALID_RESPONSE',
      },
      {
        name: 'Network error while offline',
        onLine: false,
        makeFetch: async () => {
          throw new TypeError('Failed to fetch');
        },
        expectedReason: 'OFFLINE',
      },
      {
        name: 'Network error while online',
        onLine: true,
        makeFetch: async () => {
          throw new TypeError('Failed to fetch');
        },
        expectedReason: 'GEMINI_ERROR',
      },
      {
        name: 'HTTP 502 GEMINI_ERROR',
        makeFetch: async () =>
          new Response(JSON.stringify({ fallback: true, reason: 'GEMINI_ERROR' }), {
            status: 502,
          }),
        expectedReason: 'GEMINI_ERROR',
      },
    ];

    const originalOnLineDescriptor = Object.getOwnPropertyDescriptor(
      navigator,
      'onLine'
    );

    try {
      for (const scenario of scenarios) {
        if (scenario.onLine !== undefined) {
          Object.defineProperty(navigator, 'onLine', {
            configurable: true,
            get: () => scenario.onLine,
          });
        } else if (originalOnLineDescriptor) {
          Object.defineProperty(navigator, 'onLine', originalOnLineDescriptor);
        }

        const result = await analyzeWorkspaceGraph(database, {
          fetchImpl: vi.fn<typeof fetch>(scenario.makeFetch),
        });

        expect(result.sourceMode, scenario.name).toBe('local-fallback');
        expect(result.fallbackReason, scenario.name).toBe(
          scenario.expectedReason
        );
      }
    } finally {
      if (originalOnLineDescriptor) {
        Object.defineProperty(navigator, 'onLine', originalOnLineDescriptor);
      }
    }
  });
});
