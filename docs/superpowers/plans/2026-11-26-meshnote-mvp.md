# MeshNote MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Working Directory:** All file paths, commands, and git commits in this plan execute inside the isolated worktree `D:\For Studying\VKU\HK5 26-27\DOANCOSO4\.worktrees\feat-meshnote-mvp` (branch `feat/meshnote-mvp`).

**Goal:** Build and verify MeshNote — a local-first Markdown note-taking web app with optional WebRTC P2P sync, E2EE Supabase async mailbox, 3-way conflict resolution, and Gemini AI + Cytoscape.js Knowledge Graph ready for 2-device demo on Vercel.

**Architecture:** Vite + React (TypeScript) + Tailwind CSS SPA storing all user data locally in IndexedDB (`Dexie.js`), pairing devices via `#pair=XXXXX-XXXXX` QR/code with Web Crypto (`SHA-256` room hash + `PBKDF2`/`AES-GCM` 256-bit key), syncing directly over native `RTCPeerConnection`/`RTCDataChannel` signaled via Supabase Realtime Broadcast/Presence, falling back to an E2EE `sync_mailbox` table on Supabase for offline/NAT-blocked peers, and calling Gemini via a single Vercel Serverless Function (`api/analyze-graph.ts`) with a deterministic local graph extractor fallback.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind CSS v4, Dexie.js, `@supabase/supabase-js`, Cytoscape.js, `qrcode.react`, `react-markdown`, `remark-gfm`, `lucide-react`, Vitest, `@testing-library/react`, `fake-indexeddb`, `@vercel/node`.

**Spec:** `docs/superpowers/specs/2026-11-26-p2p-notes-knowledge-graph-design.md`

---

## Global Constraints

- **Runtime & Deploy:** Node.js v22+, npm, Git; deploy target is Vercel HTTPS (SPA + `/api/*` serverless function; no SSR).
- **Zero Plaintext on Server:** Supabase never receives raw pairing codes or unencrypted note content; QR/pairing URL MUST use hash fragment `#pair=XXXXX-XXXXX` (never query string).
- **Crypto & Pairing Format:** 10-char code `XXXXX-XXXXX` from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`; `roomHash = hex(SHA-256("meshnote-room-v1:" + normalizedCode))` (64 hex chars); `aesKey = PBKDF2(normalizedCode, salt="meshnote-e2ee-v1", iterations=100_000, hash="SHA-256") -> AES-GCM 256-bit`; fresh 12-byte random IV per encryption.
- **WebRTC DataChannel:** Channel `"meshnote-sync"` (`ordered: true`); glare rule `localDeviceId < remoteDeviceId` is Offerer; UTF-8 byte chunk threshold `16384` bytes (16 KB); STUN `stun:stun.l.google.com:19302` and `stun:stun1.l.google.com:19302` plus optional TURN env vars (`VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL`).
- **E2EE Mailbox (`sync_mailbox`):** RLS bounds `char_length(room_hash) = 64`, `char_length(ciphertext) <= 500000`, `char_length(iv) <= 64`; batch plaintext <= 200 KB; debounce 800ms live P2P / 1500ms E2EE mailbox; WebRTC NAT fallback timeout **8 seconds**; `ancestorHashes` capped at **30** hashes; delete rows from `sync_mailbox` only after successful decrypt & merge.
- **AI Graph API (`/api/analyze-graph`):** Max **50 notes** and **40,000 chars**; Gemini model `gemini-2.5-flash` with `responseMimeType: "application/json"`; invoked ONLY on explicit user click; returns HTTP `503 { fallback: true, reason: 'NO_API_KEY' }` when no key is available.
- **UI & UX:** Vietnamese UI copy, Light theme default, responsive Desktop (`>= 768px` 3-column) and Mobile (`< 768px` single-pane + drawer), app name `MeshNote`.

## Review Focus

1. **Tampered/corrupted E2EE ciphertext or wrong pairing code** in `sync_mailbox`: `decryptJson` rejects cleanly and `MailboxClient` skips the invalid row without crashing or deleting unprocessed rows *(pinned in Tasks 2 & 5)*.
2. **Multi-edit offline & async ping-pong via E2EE Mailbox** (`A` edits `H1 -> H2` while `B` is closed, or `A -> B -> A -> B` alternately): `ancestorHashes` + `lastMailboxHash` suppress duplicate uploads and fast-forward without false conflicts, while real concurrent edits or delete-vs-edit still trigger conflicts *(pinned in Tasks 4 & 5)*.
3. **Large Vietnamese UTF-8 note (> 16 KB) over WebRTC DataChannel**: `encodeMessageChunks` / `MessageReassembler` splits and reassembles multi-byte UTF-8 payloads without corrupting characters or exceeding 16 KB per frame *(pinned in Task 4)*.
4. **Missing Supabase env vars or strict NAT blocking WebRTC**: app runs cleanly in standalone local-first mode with no Supabase config; when paired and WebRTC fails to open within 8 seconds, `SyncCoordinator` falls back automatically to E2EE Mailbox and logs `[FALLBACK]` *(pinned in Task 5)*.
5. **Gemini API 429/network failure/invalid JSON or empty workspace (0–1 notes)**: `analyzeWorkspaceGraph` falls back seamlessly to `sourceMode: 'local-fallback'` and renders a valid graph without crashing *(pinned in Task 6)*.

---

## File Map

| File | Responsibility | Task |
|---|---|---|
| `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/index.css` | Vite + React + TS + Tailwind v4 + Vitest config | Task 1 |
| `vercel.json`, `.env.example`, `supabase/schema.sql` | Vercel SPA/API routing, env template, `sync_mailbox` SQL + RLS | Task 1 |
| `src/types/index.ts`, `src/test/setup.ts` | Canonical TypeScript models & test environment (`fake-indexeddb`) | Task 1 |
| `src/crypto/pairingCode.ts`, `src/crypto/e2ee.ts` | Pairing code generation/QR hash URL, SHA-256/PBKDF2/AES-GCM | Task 2 |
| `src/db/database.ts`, `src/db/sampleNotes.ts` | Dexie `MeshNoteDB`, CRUD/tombstones, export/import, 5 sample notes | Task 3 |
| `src/sync/protocol.ts`, `src/sync/mergeEngine.ts` | Wire messages, 16 KB UTF-8 chunking, 3-way causal merge & conflicts | Task 4 |
| `src/sync/supabaseClient.ts`, `src/sync/webrtcManager.ts` | Nullable Supabase client, `RTCPeerConnection` + `RTCDataChannel` | Task 5 |
| `src/sync/mailboxClient.ts`, `src/sync/syncCoordinator.ts` | E2EE `sync_mailbox` push/pull/delete & WebRTC/NAT fallback orchestrator | Task 5 |
| `api/analyze-graph.ts`, `src/graph/localExtractor.ts`, `src/graph/graphService.ts` | Vercel Gemini proxy, offline `[[wikilink]]`/`#tag`/keyword extractor, cache | Task 6 |
| `src/components/TopBar.tsx`, `MarkdownEditor.tsx`, `NotesWorkspace.tsx`, `SettingsModal.tsx` | Navigation bar, 3-column/mobile note workspace, Markdown editor, settings | Task 7 |
| `src/components/SyncModal.tsx`, `KnowledgeGraphView.tsx`, `src/App.tsx`, `src/main.tsx`, `README.md` | 3-tab Sync modal, Cytoscape.js graph view, full app wiring, docs | Task 8 |

---

### Task 1: Project Scaffold, Tooling, Shared Types & Config

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/index.css`, `src/main.tsx`, `src/App.tsx`, `src/types/index.ts`, `src/test/setup.ts`, `src/types/__tests__/smoke.test.ts`, `supabase/schema.sql`, `vercel.json`, `.env.example`

**Interfaces:**
- Produces in `src/types/index.ts`:
  - `SyncStatus = 'local' | 'synced' | 'pending' | 'conflict'`
  - `FolderRecord { id: string; name: string; parentId: string | null; updatedAt: number; updatedBy: string; deletedAt: number | null; syncStatus: 'local' | 'synced' | 'pending'; lastMailboxUpdatedAt: number | null }`
  - `NoteRecord { id: string; folderId: string | null; title: string; content: string; tags: string[]; version: number; contentHash: string; baseHash: string | null; ancestorHashes: string[]; lastMailboxHash: string | null; updatedAt: number; updatedBy: string; deletedAt: number | null; syncStatus: SyncStatus }`
  - `NoteSnapshot { id: string; folderId: string | null; title: string; content: string; tags: string[]; version: number; contentHash: string; baseHash: string | null; ancestorHashes: string[]; updatedAt: number; updatedBy: string; deletedAt: number | null }`
  - `ConflictRecord { id: string; noteId: string; localSnapshot: NoteSnapshot; remoteSnapshot: NoteSnapshot; remoteDeviceName: string; detectedAt: number }`
  - `GraphNode { id: string; label: string; type: 'note' | 'concept'; noteId?: string; weight: number }`
  - `GraphEdge { id: string; source: string; target: string; label: string }`
  - `GraphCacheRecord { id: 'workspace'; nodes: GraphNode[]; edges: GraphEdge[]; sourceMode: 'gemini' | 'local-fallback'; analyzedAt: number; fingerprint: string }`
  - `PairingMeta { pairingCode: string; roomHash: string; pairedAt: number; autoSync: boolean }`
  - `MetaEntry` union / helper record types for `deviceId`, `deviceName`, `pairing`, `customGeminiKey`
  - `ProtocolLogEntry { id: string; timestamp: number; level: 'info' | 'webrtc' | 'mailbox' | 'warn' | 'error'; tag: string; message: string }`
  - `ConflictResolution = 'keep-local' | 'keep-remote' | 'keep-both'`

- [ ] **Step 1: Create `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/index.css`, and `src/test/setup.ts`**

  Include runtime deps (`react`, `react-dom`, `dexie`, `@supabase/supabase-js`, `cytoscape`, `qrcode.react`, `react-markdown`, `remark-gfm`, `lucide-react`) and dev deps (`typescript`, `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `tailwindcss`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `fake-indexeddb`, `@vercel/node`, `@types/react`, `@types/react-dom`, `@types/cytoscape`). Configure Vitest in `vite.config.ts` with `environment: 'jsdom'`, `setupFiles: ['src/test/setup.ts']`, `globals: true`, and import `fake-indexeddb/auto` + `@testing-library/jest-dom/vitest` in `src/test/setup.ts`.

- [ ] **Step 2: Write `src/types/index.ts`, minimal `src/App.tsx` + `src/main.tsx`, `vercel.json`, `.env.example`, and `supabase/schema.sql`**

  - `supabase/schema.sql`: copy the exact `public.sync_mailbox` table, `idx_sync_mailbox_room_created` index, `enable row level security`, and the 3 `anon` RLS policies (`char_length(room_hash) = 64`, `char_length(ciphertext) <= 500000`, `char_length(iv) <= 64`) from Spec Section 6.5.
  - `vercel.json`: `{ "rewrites": [{ "source": "/((?!api/).*)", "destination": "/index.html" }] }`.
  - `.env.example`: `VITE_SUPABASE_URL=`, `VITE_SUPABASE_ANON_KEY=`, `GEMINI_API_KEY=`, `VITE_TURN_URL=`, `VITE_TURN_USERNAME=`, `VITE_TURN_CREDENTIAL=`.

- [ ] **Step 3: Write failing smoke test `src/types/__tests__/smoke.test.ts` and install dependencies**

  Test `crypto.subtle` availability in Vitest/jsdom and valid export of `ConflictResolution` / `NoteRecord` shape. Run `npm install` (on Windows, retry up to twice if transient `EPERM` on `mkdir` occurs).

- [ ] **Step 4: Verify tests, TypeScript check, and production build**

  Run: `npm test -- --run && npx tsc --noEmit && npm run build`
  Expected: `smoke.test.ts` PASS, 0 TypeScript errors, `dist/` built cleanly.

- [ ] **Step 5: Commit**

  ```bash
  git add package.json package-lock.json vite.config.ts tsconfig.json index.html src/ vercel.json .env.example supabase/schema.sql
  git commit -m "chore: scaffold MeshNote project, shared types, and Supabase schema"
  ```

---

### Task 2: Pairing Code & E2EE Web Crypto (`src/crypto/`)

**Files:**
- Create: `src/crypto/pairingCode.ts`, `src/crypto/e2ee.ts`
- Test: `src/crypto/__tests__/crypto.test.ts`

**Interfaces:**
- Consumes: `NoteSnapshot` from `src/types/index.ts`
- Produces in `src/crypto/pairingCode.ts`:
  - `export const PAIRING_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'`
  - `export function generatePairingCode(): string` *(returns `XXXXX-XXXXX`)*
  - `export function normalizePairingCode(code: string): string` *(strips non-alphanumeric, uppercases)*
  - `export function isValidPairingCode(code: string): boolean` *(10 chars all in `PAIRING_ALPHABET`)*
  - `export function buildPairingUrl(origin: string, code: string): string` *(returns `${origin}/#pair=${formatted}` — never query params)*
  - `export function parsePairingCodeFromHash(hash: string): string | null`
- Produces in `src/crypto/e2ee.ts`:
  - `export interface EncryptedEnvelope { iv: string; ciphertext: string }`
  - `export async function deriveRoomHash(pairingCode: string): Promise<string>` *(hex SHA-256 of `"meshnote-room-v1:" + normalizedCode`)*
  - `export async function deriveAesKey(pairingCode: string): Promise<CryptoKey>` *(PBKDF2 salt `"meshnote-e2ee-v1"`, 100,000 iterations, SHA-256 -> AES-GCM 256)*
  - `export async function encryptJson(key: CryptoKey, data: unknown): Promise<EncryptedEnvelope>` *(random 12-byte IV, base64 output)*
  - `export async function decryptJson<T>(key: CryptoKey, envelope: EncryptedEnvelope): Promise<T>`
  - `export async function computeNoteContentHash(fields: { folderId: string | null; title: string; content: string; tags: string[]; deletedAt: number | null }): Promise<string>` *(canonical JSON SHA-256 hex)*

- [ ] **Step 1: Write failing tests in `src/crypto/__tests__/crypto.test.ts`**

  Include tests:
  - `generates_valid_pairing_code_and_parses_hash_url`: verifies `/^[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/`, `buildPairingUrl('https://mesh.app', code)` contains `#pair=` and no `?`, `parsePairingCodeFromHash` extracts normalized formatted code and rejects invalid hashes.
  - `derives_deterministic_64_char_room_hash`: same code with/without dash or lowercase produces identical 64-char hex string; different code produces different hash.
  - `encrypts_and_decrypts_vietnamese_json_with_unique_iv`: round-trips Unicode payload; two calls produce distinct `iv` and `ciphertext`.
  - `rejects_wrong_key_and_tampered_ciphertext` *(Review Focus #1)*: decrypting with another pairing code's `CryptoKey` or flipped base64 character rejects with an Error.
  - `computes_deterministic_note_content_hash`: identical fields (regardless of tag array copy) produce identical SHA-256 hex; changing `deletedAt` or `content` changes hash.

- [ ] **Step 2: Run test to verify it fails**

  Run: `npx vitest run src/crypto/__tests__/crypto.test.ts`
  Expected: FAIL with module not found.

- [ ] **Step 3: Implement `src/crypto/pairingCode.ts` and `src/crypto/e2ee.ts`**

  Use Web Crypto (`globalThis.crypto.subtle` and `crypto.getRandomValues`) and `TextEncoder`/`TextDecoder` with chunk-safe base64 helpers (no `String.fromCharCode(...largeUint8Array)` spread overflow on > 64 KB buffers).

- [ ] **Step 4: Run tests to verify pass**

  Run: `npx vitest run src/crypto/__tests__/crypto.test.ts`
  Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

  ```bash
  git add src/crypto/
  git commit -m "feat: add pairing code utilities and Web Crypto AES-GCM E2EE"
  ```

---

### Task 3: Local IndexedDB Repository & Sample Notes (`src/db/`)

**Files:**
- Create: `src/db/database.ts`, `src/db/sampleNotes.ts`
- Test: `src/db/__tests__/database.test.ts`

**Interfaces:**
- Consumes: types from `src/types/index.ts`, `computeNoteContentHash` from `src/crypto/e2ee.ts`
- Produces in `src/db/database.ts`:
  - `export class MeshNoteDB extends Dexie` (tables: `folders`, `notes`, `conflicts`, `graphCache`, `meta`)
  - `export const db: MeshNoteDB`
  - `export async function getOrInitDeviceInfo(database?: MeshNoteDB): Promise<{ deviceId: string; deviceName: string }>`
  - `export async function setDeviceName(name: string, database?: MeshNoteDB): Promise<void>`
  - `export async function getPairing(database?: MeshNoteDB): Promise<PairingMeta | null>`
  - `export async function setPairing(pairing: PairingMeta | null, database?: MeshNoteDB): Promise<void>`
  - `export async function getCustomGeminiKey(database?: MeshNoteDB): Promise<string | null>`
  - `export async function setCustomGeminiKey(key: string | null, database?: MeshNoteDB): Promise<void>`
  - `export async function createFolder(name: string, database?: MeshNoteDB): Promise<FolderRecord>`
  - `export async function renameFolder(id: string, name: string, database?: MeshNoteDB): Promise<FolderRecord>`
  - `export async function softDeleteFolder(id: string, database?: MeshNoteDB): Promise<void>`
  - `export async function createNote(input: { folderId?: string | null; title?: string; content?: string; tags?: string[] }, database?: MeshNoteDB): Promise<NoteRecord>`
  - `export async function updateNote(id: string, patch: Partial<Pick<NoteRecord, 'folderId' | 'title' | 'content' | 'tags'>>, database?: MeshNoteDB): Promise<NoteRecord>`
  - `export async function softDeleteNote(id: string, database?: MeshNoteDB): Promise<NoteRecord>`
  - `export async function exportWorkspaceJson(database?: MeshNoteDB): Promise<string>`
  - `export async function importWorkspaceJson(json: string, database?: MeshNoteDB): Promise<{ foldersImported: number; notesImported: number }>`
- Produces in `src/db/sampleNotes.ts`:
  - `export async function seedSampleNotes(database?: MeshNoteDB): Promise<number>` *(creates 2 folders and 5 interlinked Vietnamese notes with `[[wikilinks]]` and `#tags` covering WebRTC, E2EE, Knowledge Graph, IndexedDB, and Conflict Resolution)*

- [ ] **Step 1: Write failing tests in `src/db/__tests__/database.test.ts`**

  Use an isolated `new MeshNoteDB('test-' + crypto.randomUUID())` per test (backed by `fake-indexeddb`):
  - `initializes_persistent_device_id_and_pairing_meta`: verifies UUID `deviceId` persists across calls, `setPairing` stores/clears pairing.
  - `creates_updates_and_tracks_ancestor_hashes_capped_at_30`: creates note (`version: 1`, `ancestorHashes: []`), updates it 35 times, asserts `version === 36`, `ancestorHashes.length === 30`, previous `contentHash` is appended before updating `contentHash`, and `syncStatus` becomes `'pending'` when paired (`'local'` when unpaired).
  - `soft_deletes_folder_and_moves_notes_or_marks_tombstone`: soft-deleting folder sets `deletedAt` tombstone and does not physically drop the folder row; notes remain intact with valid `folderId` reference (UI displays uncategorized when folder `deletedAt !== null`).
  - `exports_and_imports_workspace_and_rejects_malformed_json`: export + import into fresh DB restores folders/notes cleanly; invalid JSON or wrong schema rejects without wiping existing DB rows.
  - `seeds_5_sample_notes_with_wikilinks_and_tags`: `seedSampleNotes` returns `5` and creates 5 active notes containing `[[` links and tags.

- [ ] **Step 2: Run test to verify it fails**

  Run: `npx vitest run src/db/__tests__/database.test.ts`
  Expected: FAIL with module not found.

- [ ] **Step 3: Implement `src/db/database.ts` and `src/db/sampleNotes.ts`**

  On `updateNote` and `softDeleteNote`: only append the old `contentHash` to `ancestorHashes` if the new `contentHash !== existing.contentHash` (deduplicated, keeping the newest 30 entries). Set `syncStatus = pairing ? 'pending' : 'local'`.

- [ ] **Step 4: Run tests to verify pass**

  Run: `npx vitest run src/db/__tests__/database.test.ts`
  Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

  ```bash
  git add src/db/
  git commit -m "feat: add Dexie IndexedDB schema, CRUD helpers, backup, and sample notes"
  ```

---

### Task 4: Wire Protocol (16 KB UTF-8 Chunking) & 3-Way Causal Merge Engine (`src/sync/protocol.ts`, `src/sync/mergeEngine.ts`)

**Files:**
- Create: `src/sync/protocol.ts`, `src/sync/mergeEngine.ts`
- Test: `src/sync/__tests__/protocol.test.ts`, `src/sync/__tests__/mergeEngine.test.ts`

**Interfaces:**
- Consumes: `FolderRecord`, `NoteRecord`, `NoteSnapshot`, `ConflictRecord`, `ConflictResolution` from `src/types/index.ts`; `MeshNoteDB` from `src/db/database.ts`; `computeNoteContentHash` from `src/crypto/e2ee.ts`
- Produces in `src/sync/protocol.ts`:
  - `export const CHUNK_SIZE_BYTES = 16384`
  - `export interface FolderWireRecord { id: string; name: string; parentId: string | null; updatedAt: number; updatedBy: string; deletedAt: number | null }`
  - `export interface NoteSummary { id: string; updatedAt: number; contentHash: string; baseHash: string | null; ancestorHashes: string[]; deletedAt: number | null }`
  - `export type SyncWireMessage = { type: 'SYNC_MANIFEST'; deviceId: string; deviceName: string; folders: FolderWireRecord[]; notes: NoteSummary[] } | { type: 'SYNC_REQUEST'; noteIds: string[] } | { type: 'SYNC_PAYLOAD'; deviceId: string; deviceName: string; folders: FolderWireRecord[]; notes: NoteSnapshot[] } | { type: 'SYNC_ACK'; syncedNoteHashes: Record<string, string> }`
  - `export interface WireChunkFrame { type: 'CHUNK'; msgId: string; index: number; total: number; data: string }`
  - `export function encodeMessageChunks(msg: SyncWireMessage, chunkSizeBytes?: number): WireChunkFrame[]` *(UTF-8 byte-safe base64 or UTF-8 slicing so each serialized `WireChunkFrame` is `<= chunkSizeBytes`)*
  - `export class MessageReassembler { push(frame: WireChunkFrame): SyncWireMessage | null }`
  - `export function diffManifest(localNotes: NoteRecord[], remoteNotes: NoteSummary[]): string[]` *(returns `noteId`s needed from peer)*
- Produces in `src/sync/mergeEngine.ts`:
  - `export interface MergeResult { appliedNoteIds: string[]; syncedHashes: Record<string, string>; newConflictIds: string[]; skippedStaleIds: string[] }`
  - `export async function mergeIncomingRecords(database: MeshNoteDB, payload: { remoteDeviceName: string; folders: FolderWireRecord[]; notes: NoteSnapshot[] }): Promise<MergeResult>`
  - `export async function resolveConflict(database: MeshNoteDB, conflictId: string, resolution: ConflictResolution): Promise<void>`

- [ ] **Step 1: Write failing tests in `src/sync/__tests__/protocol.test.ts` and `src/sync/__tests__/mergeEngine.test.ts`**

  In `protocol.test.ts`:
  - `chunks_and_reassembles_large_vietnamese_utf8_payload_under_16kb` *(Review Focus #3)*: 45 KB Vietnamese Markdown payload with diacritics/emojis encodes into frames where every `new TextEncoder().encode(JSON.stringify(frame)).length <= 16384` and reassembles out-of-order to deep-equal original message.
  - `diff_manifest_requests_missing_and_diverged_notes`: requests notes missing locally or whose `contentHash !== local.contentHash` (unless remote `contentHash` is already in `local.ancestorHashes`).

  In `mergeEngine.test.ts`:
  - `inserts_new_remote_note_and_fast_forwards_unchanged_local`: covers branches 1, 2, and 3.
  - `fast_forwards_multiple_offline_edits_and_async_ping_pong_without_false_conflict` *(Review Focus #2)*: (a) Device A pushes `H1` (`baseHash=null`) then `H2` (`baseHash=null, ancestorHashes=[H1]`); Device B merges `H1` then `H2` -> ends at `H2`, 0 conflicts. (b) Async ping-pong `A(H1) -> B(pulls H1) -> A(edits H2, ancestor=[H1], baseHash=null) -> B(pulls H2)` -> ends at `H2`, 0 conflicts.
  - `ignores_older_stale_remote_version`: if `R.contentHash` is in `L.ancestorHashes`, keeps `L` untouched and returns `R.id` in `skippedStaleIds`.
  - `detects_concurrent_edit_and_delete_vs_edit_conflicts`: both edit differently from common ancestor -> creates `ConflictRecord` and sets `syncStatus: 'conflict'`; also tests 1-side soft-delete vs 1-side edit -> conflict.
  - `resolves_conflict_with_keep_local_keep_remote_and_keep_both`: tests all 3 `ConflictResolution` modes (`keep-both` creates new UUID note `"<title> (Bản máy này)"` with `syncStatus: 'pending'` and updates original note to remote).
  - `merges_folders_with_lww_and_updatedBy_tiebreaker`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run src/sync/__tests__/protocol.test.ts src/sync/__tests__/mergeEngine.test.ts`
  Expected: FAIL with modules not found.

- [ ] **Step 3: Implement `src/sync/protocol.ts` and `src/sync/mergeEngine.ts`**

  - In `encodeMessageChunks`: encode `JSON.stringify(msg)` to UTF-8 bytes -> base64 string, then slice base64 characters into ASCII chunks sized so `JSON.stringify(frame)` stays `<= CHUNK_SIZE_BYTES` (16384 bytes). That guarantees zero split multi-byte UTF-8 sequences and exact byte budgets.
  - In `mergeEngine.ts`: wrap note/folder/conflict DB updates in `database.transaction('rw', database.folders, database.notes, database.conflicts, ...)` for atomicity. Merge `ancestorHashes` deduplicated up to 30 entries.

- [ ] **Step 4: Run tests to verify pass**

  Run: `npx vitest run src/sync/__tests__/protocol.test.ts src/sync/__tests__/mergeEngine.test.ts`
  Expected: PASS (all tests in both suites).

- [ ] **Step 5: Commit**

  ```bash
  git add src/sync/protocol.ts src/sync/mergeEngine.ts src/sync/__tests__/protocol.test.ts src/sync/__tests__/mergeEngine.test.ts
  git commit -m "feat: add 16KB UTF-8 wire protocol and 3-way causal merge engine"
  ```

---

### Task 5: WebRTC Manager, E2EE Supabase Mailbox & Sync Coordinator (`src/sync/`)

**Files:**
- Create: `src/sync/supabaseClient.ts`, `src/sync/webrtcManager.ts`, `src/sync/mailboxClient.ts`, `src/sync/syncCoordinator.ts`
- Test: `src/sync/__tests__/mailboxClient.test.ts`, `src/sync/__tests__/syncCoordinator.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 3, 4
- Produces in `src/sync/supabaseClient.ts`:
  - `export function getSupabaseClient(): SupabaseClient | null` *(returns `null` if `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` missing)*
- Produces in `src/sync/mailboxClient.ts`:
  - `export const MAX_MAILBOX_BATCH_BYTES = 200_000`
  - `export class MailboxClient`:
    - `constructor(deps: { supabase: SupabaseClient; db: MeshNoteDB; deviceId: string; deviceName: string; roomHash: string; aesKey: CryptoKey; log: (level, tag, message) => void })`
    - `pushPending(): Promise<{ pushedNotes: number; pushedFolders: number; rowCount: number }>` *(pushes only `syncStatus === 'pending' && contentHash !== lastMailboxHash`, splits batches <= 200 KB plaintext, updates `lastMailboxHash`/`lastMailboxUpdatedAt` after insert)*
    - `pullAndDelete(): Promise<{ processedRows: number; skippedCorruptRows: number; appliedNoteIds: string[]; newConflictIds: string[] }>` *(selects `room_hash = myRoomHash AND sender_id != myDeviceId`, decrypts, runs `mergeIncomingRecords`, deletes ONLY successfully processed row IDs)*
- Produces in `src/sync/webrtcManager.ts`:
  - `export interface SignalingTransport` *(thin abstraction over Supabase Realtime channel for Presence + Broadcast, easy to mock in unit tests)*
  - `export class WebRTCManager`: handles offerer selection (`localDeviceId < remoteDeviceId`), `RTCPeerConnection` with Google STUN + optional TURN env vars, `RTCDataChannel("meshnote-sync", { ordered: true })`, 16 KB chunked send via `encodeMessageChunks` + `MessageReassembler`, and `SYNC_MANIFEST` -> `SYNC_REQUEST` -> `SYNC_PAYLOAD` -> `SYNC_ACK` handshake.
- Produces in `src/sync/syncCoordinator.ts`:
  - `export type ConnectionMode = 'local' | 'waiting' | 'p2p' | 'mailbox' | 'offline'`
  - `export interface SyncCoordinatorState { mode: ConnectionMode; pairing: PairingMeta | null; peerOnline: boolean; peerName: string | null; conflictCount: number; logs: ProtocolLogEntry[]; lastSyncAt: number | null; isSyncing: boolean }`
  - `export class SyncCoordinator`:
    - `start(): Promise<void>`, `stop(): Promise<void>`
    - `pairWithCode(code: string): Promise<PairingMeta>`, `unpair(): Promise<void>`
    - `notifyLocalChange(): void` *(debounced: 800ms over open DataChannel, 1500ms fallback to E2EE Mailbox)*
    - `syncNow(): Promise<void>`
    - `subscribe(listener: (state: SyncCoordinatorState) => void): () => void`
    - Handles **8-second NAT fallback timer** when peer is present or WebRTC fails to reach `open`, plus `window.online` listener.

- [ ] **Step 1: Write failing tests in `src/sync/__tests__/mailboxClient.test.ts` and `src/sync/__tests__/syncCoordinator.test.ts`**

  In `mailboxClient.test.ts` (mocked Supabase query builder + real `MeshNoteDB` + real `e2ee.ts`):
  - `pushes_delta_once_and_updates_lastMailboxHash`: calling `pushPending()` twice without edits sends 1 insert on first call and 0 on second call *(Review Focus #2)*.
  - `pulls_decrypts_merges_and_deletes_processed_rows` *(Review Focus #2)*.
  - `skips_corrupted_ciphertext_without_crashing_or_deleting_bad_row` *(Review Focus #1)*: row 1 is corrupted base64/wrong key, row 2 is valid note -> row 2 is merged and deleted, row 1 is skipped (`skippedCorruptRows === 1`) and NOT deleted.

  In `syncCoordinator.test.ts`:
  - `runs_in_local_mode_without_supabase_config` *(Review Focus #4)*: with `supabase = null`, `start()` sets `mode: 'local'` without throwing.
  - `enforces_lexicographical_offerer_glare_rule`: asserts `isOfferer` is true only when `localDeviceId < remoteDeviceId`.
  - `falls_back_to_e2ee_mailbox_after_8s_nat_timeout` *(Review Focus #4)*: using `vi.useFakeTimers()`, peer joins Presence, WebRTC does not open within 8,000 ms -> coordinator triggers `mailbox.pushPending()` and logs `[FALLBACK]`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run src/sync/__tests__/mailboxClient.test.ts src/sync/__tests__/syncCoordinator.test.ts`
  Expected: FAIL with modules not found.

- [ ] **Step 3: Implement `supabaseClient.ts`, `mailboxClient.ts`, `webrtcManager.ts`, and `syncCoordinator.ts`**

  Keep signaling & peer connection lifecycle clean with explicit `destroy()` cleanup on `unpair()` / unmount so React StrictMode double-mounts never leak channels or connections.

- [ ] **Step 4: Run tests to verify pass**

  Run: `npx vitest run src/sync/__tests__/mailboxClient.test.ts src/sync/__tests__/syncCoordinator.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add src/sync/supabaseClient.ts src/sync/mailboxClient.ts src/sync/webrtcManager.ts src/sync/syncCoordinator.ts src/sync/__tests__/
  git commit -m "feat: add WebRTC manager, E2EE Supabase mailbox client, and sync coordinator"
  ```

---

### Task 6: AI Knowledge Graph Serverless Function & Local Extractor (`api/analyze-graph.ts`, `src/graph/`)

**Files:**
- Create: `api/analyze-graph.ts`, `src/graph/localExtractor.ts`, `src/graph/graphService.ts`
- Test: `src/graph/__tests__/localExtractor.test.ts`, `src/graph/__tests__/graphService.test.ts`

**Interfaces:**
- Consumes: `NoteRecord`, `GraphNode`, `GraphEdge`, `GraphCacheRecord` from `src/types/index.ts`; `MeshNoteDB` from `src/db/database.ts`
- Produces in `api/analyze-graph.ts`:
  - Default Vercel Serverless handler `(req: VercelRequest, res: VercelResponse) => Promise<void>`
  - Enforces `POST`, max **50 notes**, **40,000 chars** payload cap, `apiKey || process.env.GEMINI_API_KEY`, returns `503 { fallback: true, reason: 'NO_API_KEY' }` if absent, calls `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent` with `responseMimeType: "application/json"`.
- Produces in `src/graph/localExtractor.ts`:
  - `export function extractLocalGraph(notes: NoteRecord[], folderNamesById?: Record<string, string>): { nodes: GraphNode[]; edges: GraphEdge[] }`
- Produces in `src/graph/graphService.ts`:
  - `export async function computeNotesFingerprint(notes: NoteRecord[]): Promise<string>`
  - `export async function analyzeWorkspaceGraph(database: MeshNoteDB, options?: { customApiKey?: string | null; fetchImpl?: typeof fetch }): Promise<GraphCacheRecord>`

- [ ] **Step 1: Write failing tests in `src/graph/__tests__/localExtractor.test.ts` and `src/graph/__tests__/graphService.test.ts`**

  In `localExtractor.test.ts`:
  - `extracts_wikilinks_tags_and_shared_keywords_with_stopword_filtering`: 2+ notes sharing `#webrtc` and keyword `datachannel` and `[[Note B]]` produce note nodes, concept nodes, and edges while filtering Vietnamese/English stopwords (`và`, `của`, `the`, `and`).
  - `handles_empty_and_single_note_gracefully` *(Review Focus #5)*: 0 notes -> `{ nodes: [], edges: [] }`; 1 note -> 1 note node + any tags, no errors.

  In `graphService.test.ts`:
  - `parses_gemini_api_response_and_caches_in_indexeddb`: mocked `/api/analyze-graph` 200 JSON stores `sourceMode: 'gemini'` in `db.graphCache` with matching `fingerprint`.
  - `falls_back_to_local_extractor_on_503_429_network_error_or_bad_json` *(Review Focus #5)*: tests HTTP 503 `NO_API_KEY`, HTTP 429, rejected fetch, and malformed JSON -> returns `sourceMode: 'local-fallback'` and caches valid graph without throwing.
  - `api_handler_enforces_503_no_key_and_truncates_50_notes_40k_chars`: calls default export from `api/analyze-graph.ts` directly with mock `req`/`res` and stubbed `fetch`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `npx vitest run src/graph/__tests__/`
  Expected: FAIL with modules not found.

- [ ] **Step 3: Implement `api/analyze-graph.ts`, `src/graph/localExtractor.ts`, and `src/graph/graphService.ts`**

- [ ] **Step 4: Run tests to verify pass**

  Run: `npx vitest run src/graph/__tests__/`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add api/analyze-graph.ts src/graph/
  git commit -m "feat: add Gemini knowledge graph API endpoint and local fallback extractor"
  ```

---

### Task 7: Notes Workspace UI, Markdown Editor, TopBar & Settings Modal (`src/components/`)

**Files:**
- Create: `src/components/TopBar.tsx`, `src/components/MarkdownEditor.tsx`, `src/components/NotesWorkspace.tsx`, `src/components/SettingsModal.tsx`
- Test: `src/components/__tests__/NotesWorkspace.test.tsx`

**Interfaces:**
- Consumes: `src/db/database.ts`, `src/db/sampleNotes.ts`, `SyncCoordinatorState` & record types from `src/types/index.ts`
- Produces:
  - `TopBar({ activeTab, onTabChange, syncState, onOpenSyncModal, onOpenSettings }: TopBarProps)`
  - `MarkdownEditor({ note, folders, onChange, onDelete, onBackMobile, onOpenSyncConflict }: MarkdownEditorProps)` *(modes: `'edit' | 'split' | 'preview'`, tag chips add/remove, folder selector, per-note sync badge)*
  - `NotesWorkspace({ folders, notes, selectedNoteId, onSelectNote, onCreateFolder, onRenameFolder, onDeleteFolder, onCreateNote, onUpdateNote, onDeleteNote, onSeedSampleNotes, onOpenConflictModal }: NotesWorkspaceProps)` *(3-column desktop `>= 768px`, mobile view switcher + drawer `< 768px`)*
  - `SettingsModal({ isOpen, onClose, deviceName, customGeminiKey, onSaveSettings, onExportJson, onImportJson, onSeedSampleNotes }: SettingsModalProps)`

- [ ] **Step 1: Write failing component tests in `src/components/__tests__/NotesWorkspace.test.tsx`**

  - `renders_empty_state_with_sample_seed_button`: clicking `"Tạo 5 ghi chú mẫu"` invokes `onSeedSampleNotes`.
  - `creates_folder_creates_note_edits_markdown_and_toggles_preview`: uses `@testing-library/user-event` to type `# Tiêu đề kiểm thử`, switches to `"Xem trước"` (`Preview`), verifies rendered `<h1>`.
  - `filters_notes_by_search_query_and_tags`.

- [ ] **Step 2: Run test to verify it fails**

  Run: `npx vitest run src/components/__tests__/NotesWorkspace.test.tsx`
  Expected: FAIL with modules not found.

- [ ] **Step 3: Implement `TopBar.tsx`, `MarkdownEditor.tsx`, `NotesWorkspace.tsx`, and `SettingsModal.tsx`**

  All UI labels in Vietnamese, clean high-contrast Light theme, responsive Tailwind classes (`md:grid` / mobile drawer).

- [ ] **Step 4: Run tests to verify pass**

  Run: `npx vitest run src/components/__tests__/NotesWorkspace.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add src/components/TopBar.tsx src/components/MarkdownEditor.tsx src/components/NotesWorkspace.tsx src/components/SettingsModal.tsx src/components/__tests__/NotesWorkspace.test.tsx
  git commit -m "feat: add TopBar, 3-column NotesWorkspace, MarkdownEditor, and SettingsModal"
  ```

---

### Task 8: Sync Modal, Cytoscape Knowledge Graph View, App Wiring & README (`src/components/`, `src/App.tsx`, `README.md`)

**Files:**
- Create: `src/components/SyncModal.tsx`, `src/components/KnowledgeGraphView.tsx`, `README.md`, `src/components/__tests__/SyncModal.test.tsx`
- Modify: `src/App.tsx`, `src/main.tsx`

**Interfaces:**
- Consumes: Tasks 1–7 (`SyncCoordinator`, `analyzeWorkspaceGraph`, `db`, `TopBar`, `NotesWorkspace`, `SettingsModal`, `parsePairingCodeFromHash`, `buildPairingUrl`)
- Produces:
  - `SyncModal({ isOpen, onClose, syncState, conflicts, onCreatePair, onJoinPair, onUnpair, onSyncNow, onResolveConflict }: SyncModalProps)` *(3 tabs: `Ghép nối & QR`, `Nhật ký mạng`, `Xử lý xung đột`)*
  - `KnowledgeGraphView({ notes, folders, graphCache, isAnalyzing, onAnalyzeGraph, onOpenNote }: KnowledgeGraphViewProps)` *(Cytoscape `cose` layout, privacy notice near button, `Gemini AI` vs `Phân tích cục bộ` badge, outdated fingerprint banner, search & filter concept nodes, node detail drawer with `"Mở ghi chú"`)*
  - Full `src/App.tsx` connecting `MeshNoteDB`, `SyncCoordinator` (including auto-joining `#pair=XXXXX-XXXXX` from `window.location.hash` and clearing the hash safely via `history.replaceState`), `graphCache`, and all modals.
  - `README.md`: project overview, local setup, `supabase/schema.sql` setup steps, Vercel deployment env vars, and 5-step 2-device demo script.

- [ ] **Step 1: Write failing tests in `src/components/__tests__/SyncModal.test.tsx`**

  - `renders_pairing_tab_with_qr_and_join_controls`: verifies creating/displaying pairing code and joining via code input.
  - `renders_protocol_logs_and_resolves_conflicts`: switches to `"Nhật ký mạng"` to see log entries, switches to `"Xử lý xung đột"` to see side-by-side local vs remote snapshots and click `"Giữ cả hai bản"` -> calls `onResolveConflict(id, 'keep-both')`.

- [ ] **Step 2: Run test to verify it fails**

  Run: `npx vitest run src/components/__tests__/SyncModal.test.tsx`
  Expected: FAIL with module not found.

- [ ] **Step 3: Implement `SyncModal.tsx`, `KnowledgeGraphView.tsx`, `App.tsx`, `main.tsx`, and `README.md`**

  In `KnowledgeGraphView.tsx`, initialize Cytoscape safely inside `useEffect` with cleanup `cy.destroy()`, wrap in try/catch fallback in case headless test/WebGL isn't used (Cytoscape renders onto Canvas 2D cleanly).

- [ ] **Step 4: Run full verification suite**

  Run: `npm test -- --run && npx tsc --noEmit && npm run build`
  Expected: All unit & component tests across all 8 tasks PASS, 0 TypeScript errors, Vite production bundle succeeds cleanly.

- [ ] **Step 5: Commit**

  ```bash
  git add src/ README.md
  git commit -m "feat: add SyncModal, Cytoscape KnowledgeGraphView, App wiring, and README"
  ```
