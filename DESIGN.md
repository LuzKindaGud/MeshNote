# MeshNote v2 — Design System (`DESIGN.md`)

**Status:** Canonical UI & Interaction Contract for MeshNote v2  
**Visual North Star:** Obsidian-inspired restrained craft — quiet surfaces, razor-sharp typography, tactile writing focus, and an airy constellation-style Knowledge Graph.  
**Default Theme:** **Light Mode** (projector-safe for thesis defense & bright rooms), with first-class **Obsidian Dark Mode** persisted via `localStorage('meshnote-theme')` + IndexedDB `meta.theme`.

---

## 1. Surface Modes & Design Philosophy

MeshNote v2 spans exactly **two** Impeccable surface modes:

| Mode | Where It Applies | Success Criterion |
|---|---|---|
| **Operate** | App shell (`TopBar`, `MobileBottomNav`), 3-column `NotesWorkspace` (folder/tag/trash sidebar, note list), editor chrome & quick toolbar, `KnowledgeGraphView` overlays, `SyncModal`, `SettingsModal` | Scanability, zero-friction familiarity, predictable hierarchy, instant state feedback. The chrome recedes into the work. |
| **Read** | Markdown Preview pane (`ReactMarkdown`), `[[wikilink]]` navigation, Backlinks section, Conflict Diff reader | Effortless long-form comprehension (`65–72ch` measure, generous vertical rhythm, crisp heading hierarchy, zero visual noise). |

**Core Rule:** Accent Amethyst (`--accent`) is a precision signal reserved for **primary actions, active selection, keyboard focus rings, `[[wikilink]]` links, and 1-hop Knowledge Graph highlights**—never decorative fills or full-width noisy banners.

---

## 2. Color & Token Contract (`src/index.css`)

All CSS custom properties are defined on `:root` (Light Mode, default) and `.dark` (Obsidian Dark Mode, applied to `<html>` via `@custom-variant dark (&:where(.dark, .dark *));`). Components MUST consume semantic tokens (`var(--...)`) or exact corresponding Tailwind arbitrary values rather than inventing ad-hoc hex colors.

### 2.1 Surface, Border, Text & Accent Ladder

| Token | Light Mode (`:root`, Default) | Obsidian Dark (`.dark`) | Usage |
|---|---|---|---|
| `--bg-primary` | `#ffffff` | `#1e1e1e` | Primary canvas: Markdown editor, preview, note list, graph canvas, modal body |
| `--bg-secondary` | `#f6f6f7` | `#262626` | Chrome layer: Folder/Tag/Trash sidebar, TopBar, MobileBottomNav, metadata bar, tab strip |
| `--bg-tertiary` | `#edeef0` | `#2f2f2f` | Interactive hover fills, segmented control tracks, tag chips, input subtle fill |
| `--bg-elevated` | `#ffffff` | `#2a2a2e` | Floating overlays: `[[wikilink]]` popover, node list popover, floating graph controls |
| `--bg-overlay` | `rgba(255, 255, 255, 0.88)` | `rgba(34, 34, 38, 0.88)` | Translucent Obsidian-style graph Filter/Display panel (`backdrop-filter: blur(10px)`) |
| `--bg-scrim` | `rgba(18, 19, 24, 0.42)` | `rgba(0, 0, 0, 0.62)` | Backdrop scrim behind modals, mobile sidebar drawer, and mobile graph Bottom Sheet |
| `--bg-mobile-canvas` | `#f7f6fb` | `#18181d` | Mobile home canvas behind floating search, 2×2 quick action cards, and 2-column note cards |
| `--mobile-hero-pastel` | Soft lavender / warm peach / sky radial wash fading into `#f7f6fb` | Subtle amethyst / indigo / rose glow fading into `#18181d` | Ambient top wash for the mobile notes home hero |
| `--graph-bg-pastel` | Soft lavender / peach / sky / mint radial mesh over `#fcfbfe` | Deep obsidian `#19191f` with low-opacity amethyst / teal / rose radial glow | Ambient canvas background behind Knowledge Graph nodes & empty states |
| `--border-subtle` | `#e4e5e9` | `#333338` | 1px hairline pane dividers, docked cards, toolbar dividers, inputs at rest |
| `--border-strong` | `#cdd0d8` | `#46464f` | Hover/focused input borders, secondary button borders, divider emphasis |
| `--text-normal` | `#1e1f24` | `#dadada` | Primary prose, note titles, headings, active controls |
| `--text-muted` | `#5c606d` | `#9a9aa6` | Secondary metadata, note snippets, inactive nav labels, timestamps, helper copy |
| `--text-faint` | `#8b90a0` | `#6c6c78` | Decorative icons, disabled states, chevron glyphs, empty-state ornaments *(non-text UI >= 3:1; never use for essential body copy)* |
| `--accent` | `#7c3aed` | `#a78bfa` | Active tab/nav icon & text, `[[wikilink]]` links, focus rings, active graph edges, caret |
| `--accent-hover` | `#6d28d9` | `#c4b5fd` | Hover state for `--accent` links and interactive controls |
| `--accent-subtle` | `rgba(124, 58, 237, 0.10)` | `rgba(167, 139, 250, 0.14)` | Selected note/folder row tint, active autocomplete row |
| `--selection-bg` | `rgba(124, 58, 237, 0.20)` | `rgba(167, 139, 250, 0.28)` | Native `::selection` highlight (`12.18:1` Light / `7.26:1` Dark) |
| `--accent-fg` | `#ffffff` | `#181622` | Foreground text directly on `--accent` fill |
| `--accent-solid` | `#7c3aed` | `#7c3aed` | Primary solid CTA background (`Tạo ghi chú`, `Phân tích AI`, `Đồng bộ ngay`) |
| `--accent-solid-hover` | `#6d28d9` | `#6d28d9` | Hover state for primary solid CTA |
| `--accent-solid-fg` | `#ffffff` | `#ffffff` | Foreground text on `--accent-solid` (5.70:1 / 7.10:1 in both themes) |

> **Dark Mode CTA Warning:** Never place `#ffffff` text on `--accent` (`#a78bfa`) in Dark Mode (contrast is only `2.72:1`). Use either `--accent-solid` + `--accent-solid-fg` (`#ffffff` on `#7c3aed`, `5.70:1`) OR `--accent` + `--accent-fg` (`#181622` on `#a78bfa`, `6.56:1`).

### 2.2 Semantic Status Tokens (WCAG AA Verified >= 4.5:1)

| Semantic State | Light (`-fg` / `-bg` / `-border`) | Dark (`-fg` / `-bg` / `-border`) | Verified Contrast (`-fg` on `-bg` / on `--bg-primary`) | Usage |
|---|---|---|---|---|
| **Synced / P2P** (`--status-synced-*`) | `#047857` / `#ecfdf5` / `#a7f3d0` | `#6ee7b7` / `#132a23` / `#1f4e3f` | Light `5.21:1` / `5.48:1` · Dark `9.96:1` / `10.94:1` | `P2P Trực tiếp`, `Đã đồng bộ`, WebRTC log tag, success feedback |
| **Pending / Waiting** (`--status-pending-*`) | `#0369a1` / `#f0f9ff` / `#bae6fd` | `#7dd3fc` / `#122634` / `#1e4661` | Light `5.57:1` / `5.93:1` · Dark `9.31:1` / `10.00:1` | `Đang chờ đồng bộ`, `Đang chờ peer`, informational notices |
| **Mailbox E2EE** (`--status-mailbox-*`) | `#4338ca` / `#eef2ff` / `#c7d2fe` | `#a5b4fc` / `#1c1f3a` / `#343b70` | Light `7.07:1` / `7.90:1` · Dark `8.06:1` / `8.36:1` | `Hộp thư E2EE`, `Đã gửi Hộp thư E2EE`, Gemini AI badge, mailbox log tag |
| **Conflict / Outdated** (`--status-conflict-*`) | `#92400e` / `#fffbeb` / `#fde68a` | `#fcd34d` / `#2e2414` / `#59431d` | Light `6.84:1` / `7.09:1` · Dark `10.56:1` / `11.56:1` | `Xung đột`, outdated graph notice, warn log tag, fallback warning |
| **Danger / Destructive** (`--status-danger-*`) | `#be123c` / `#fff1f2` / `#fecdd3` | `#fda4af` / `#31171c` / `#642733` | Light `5.72:1` / `6.29:1` · Dark `8.75:1` / `8.82:1` | Delete / Purge confirm, Unpair, error alerts (`--status-danger-solid`: `#be123c` Light `6.29:1`, `#e11d48` Dark `4.70:1` with `#ffffff`) |

### 2.3 Verified Core Surface Contrast Matrix

| Pair | Light Ratio | Dark Ratio | WCAG Grade |
|---|---|---|---|
| `--text-normal` on `--bg-primary` | `16.45:1` | `11.93:1` | AAA |
| `--text-normal` on `--bg-secondary` | `15.23:1` | `10.83:1` | AAA |
| `--text-normal` on `--bg-tertiary` | `14.17:1` | `9.58:1` | AAA |
| `--text-muted` on `--bg-primary` | `6.27:1` | `5.99:1` | AA+ |
| `--text-muted` on `--bg-secondary` | `5.81:1` | `5.44:1` | AA+ |
| `--text-muted` on `--bg-tertiary` | `5.40:1` | `4.81:1` | AA |
| `--accent` on `--bg-primary` | `5.70:1` | `6.13:1` | AA+ |
| `--accent-solid-fg` on `--accent-solid` | `5.70:1` | `5.70:1` | AA+ |
| `--diff-add-fg` on `--diff-add-bg` | `7.29:1` | `10.12:1` | AAA |
| `--diff-del-fg` on `--diff-del-bg` | `7.30:1` | `8.89:1` | AAA |

### 2.4 Conflict Diff Tokens (`SyncModal.tsx`)

| Token | Light Mode | Obsidian Dark | Usage |
|---|---|---|---|
| `--diff-add-bg` | `#ecfdf5` | `#112920` | Added (`+`) line background |
| `--diff-add-fg` | `#065f46` | `#6ee7b7` | Added (`+`) line text & gutter sign |
| `--diff-add-border` | `#a7f3d0` | `#1d4d3a` | Added block subtle border |
| `--diff-del-bg` | `#fff1f2` | `#30151b` | Removed (`-`) line background |
| `--diff-del-fg` | `#9f1239` | `#fda4af` | Removed (`-`) line text & gutter sign |
| `--diff-del-border` | `#fecdd3` | `#5f2230` | Removed block subtle border |

### 2.4.1 Pastel Tag Pill Tokens (WCAG AA Verified >= 4.5:1)

Note cards and editorial tag headers cycle deterministically across 4 theme-aware pastel tag slots:

| Token Pair | Light Mode (`-bg` / `-fg`) | Dark Mode (`-bg` / `-fg`) | Verified Contrast (Light / Dark) | Tone |
|---|---|---|---|---|
| `--tag-pastel-1-*` | `#f3efff` / `#6d28d9` | `#2b2242` / `#d8c8ff` | `6.29:1` / `9.66:1` | Lavender / Amethyst |
| `--tag-pastel-2-*` | `#fff1ed` / `#b9382c` | `#362124` / `#fec2ba` | `5.20:1` / `9.74:1` | Warm Peach / Rose |
| `--tag-pastel-3-*` | `#ecfdf5` / `#047857` | `#142d26` / `#6ee7b7` | `5.21:1` / `9.61:1` | Mint / Emerald |
| `--tag-pastel-4-*` | `#edf7ff` / `#0369a1` | `#162838` / `#7dd3fc` | `5.47:1` / `9.03:1` | Sky Blue |

### 2.5 Elevation, Radius & Motion Tokens

| Token | Light Mode | Obsidian Dark | Rule |
|---|---|---|---|
| `--shadow-floating` | `0 4px 16px -2px rgba(18, 19, 24, 0.10), 0 1px 3px rgba(18, 19, 24, 0.06)` | `0 8px 24px -4px rgba(0, 0, 0, 0.45), 0 2px 6px rgba(0, 0, 0, 0.30)` | Floating pills, autocomplete popovers, floating graph Filter panel |
| `--shadow-modal` | `0 18px 48px -8px rgba(18, 19, 24, 0.18), 0 4px 12px rgba(18, 19, 24, 0.08)` | `0 24px 56px -8px rgba(0, 0, 0, 0.65), 0 4px 16px rgba(0, 0, 0, 0.40)` | Dialog modals & Bottom Sheets |
| `--radius-sm` / `-md` / `-lg` / `-xl` | `6px` / `8px` / `12px` / `16px` | Same | Inputs/buttons `8px`, panels/cards `12px`, modals/sheets `16px`, badges/pills `9999px` |
| `--duration-fast` / `-normal` | `150ms` / `200ms` | Same | Exit transitions `150ms`, state/enter `180–220ms` |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Same | Restrained exponential ease-out |

#### Reusable Tactile Motion Utilities (`src/index.css`)

All classes below are guarded by `@media (prefers-reduced-motion: reduce)` (clamping `animation: none` and `transform: none`) and gated behind `@media (hover: hover)` for lift transitions so touch devices never suffer stuck hover states:

| Utility Class | Behavior | Intended Target |
|---|---|---|
| `.btn-interactive` | Smooth color/border/shadow/transform transition, `-1px` hover lift (pointer devices), `scale(0.97)` press | Primary/secondary CTAs, status pills, action buttons |
| `.btn-press` | Smooth color/border/transform transition with crisp `scale(0.96)` press | Icon buttons, segmented tabs, nav items, close buttons |
| `.card-interactive` | Border/shadow/transform lift (`-2px` + `--shadow-floating`) on hover + `scale(0.985)` press | Quick action cards & mobile note cards |
| `.animate-modal-in` | `scale(0.96 -> 1)` + `translateY(8px -> 0)` + fade in (`200ms`) | Dialog modals (`SyncModal`, `SettingsModal`) |
| `.animate-scrim-in` | Opacity fade in (`160ms`) | Backdrop scrims |
| `.animate-popover-in` | `scale(0.96 -> 1)` + `translateY(-4px -> 0)` + fade in (`150ms`) | Autocomplete popovers, filter panels, node list popovers |
| `.animate-sheet-in` | `translateY(24px -> 0)` + fade in (`220ms`) | Mobile graph Bottom Sheet |
| `.animate-drawer-in` | `translateX(-16px -> 0)` + fade in (`200ms`) | Mobile folder sidebar drawer |
| `.animate-view-in` | `translateY(6px -> 0)` + fade in (`180ms`) | Workspace tab & modal tab view transitions |

---

## 3. Typography & Spacing Rhythm

### 3.1 Font Families
- **UI & Read Prose (`--font-sans`):** `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif` — full Vietnamese diacritic legibility, single family across Operate and Read surfaces.
- **Code, Markdown Source & Technical Data (`--font-mono`):** `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` — used **strictly** for the Markdown `<textarea>`, inline/fenced code blocks, pairing PIN (`XXXXX-XXXXX`), LCS diff lines, and protocol log timestamps/tags. Never apply monospace to decorative headings or standard UI buttons.

### 3.2 Fixed Type Scale (Operate + Read)
Do not use fluid `clamp()` headings in product UI; use fixed `rem` steps (1.125–1.2 ratio):

| Role | Size / Line-Height | Weight | Tracking | Notes |
|---|---|---|---|---|
| Note Title (`<input>` / Preview `h1`) | `1.375rem` (`22px`) mobile · `1.5rem` (`24px`) `sm+` / `1.3` | `700` | `-0.02em` | Never tighter than `-0.03em` |
| Preview `h2` / Modal Title | `1.125rem` (`18px`) / `1.35` | `650` (`font-semibold`) | `-0.015em` | More top margin (`mt-6`) than bottom (`mb-2.5`) |
| Preview `h3` / Section Heading | `1rem` (`16px`) / `1.4` | `600` | `-0.01em` | `mt-5 mb-2` |
| Prose Body (Preview `p`, `li`) | `0.9375rem` (`15px`) / `1.7` | `400` | `0` | Constrained to `65–72ch` (`.prose-measure` = `68ch`) |
| Markdown Editor `<textarea>` | `0.875rem` (`14px`) / `1.65` | `400` | `0` | `font-mono`, `caret-color: var(--accent)`, `16px` on iOS mobile if needed to prevent Safari auto-zoom (`text-base sm:text-sm`) |
| UI Control / List Title | `0.875rem` (`14px`) / `1.4` | `500–600` | `0` | Sidebar items, buttons, modal inputs |
| Metadata / Badges / Snippets | `0.75rem` (`12px`) / `1.45` | `500` | `0` | Minimum readable body label size (`>= 12px`) |
| Compact Tag Pill / Graph Legend | `0.6875rem` (`11px`) / `1.35` | `500` | `0.01em` | Strictly auxiliary badges & micro-legends |

### 3.3 Numeric Discipline & Spacing
- **`tabular-nums` MANDATORY** (`font-variant-numeric: tabular-nums`) on: folder/trash note counters, tag counts, graph stats (`N ghi chú · M khái niệm · K liên kết`), note timestamps, protocol log timestamps, conflict counts, diff line numbers, and byte/KB stats.
- **4 / 8px Spacing Grid:** All paddings, gaps, and section rhythms stay on multiples of `4px` (`4, 8, 12, 16, 20, 24`). Tight inner control groups (`4–8px`), clear structural separation (`12–16px`), generous prose paragraph/section breathing room (`20–24px`).

---

## 4. Explicit Anti-AI-Slop Rules (Hard Contract)

Every Wave 2 UI PR is audited against these mandatory prohibitions:

1. **Restrained Ambient Gradients Only:** No loud `bg-gradient-*` on buttons, headers, badges, empty states, or text (`bg-clip-text`). Hierarchy comes from surface step (`--bg-primary` → `--bg-secondary` → `--bg-tertiary`), type weight, and 1px hairlines. The sole approved ambient washes are `--graph-bg-pastel` (Knowledge Graph canvas) and `--mobile-hero-pastel` (mobile notes home top hero).
2. **Zero Ghost Cards & Zero Nested Cards:** Declare elevation **once**.
   - Docked panels, sidebar lists, and inline settings/sync sections use a `1px solid var(--border-subtle)` hairline border and **no drop shadow**.
   - Floating overlays (modals, popovers, Bottom Sheet, graph floating pills/panels) use `--shadow-floating` or `--shadow-modal` (plus at most a `1px` crisp edge in dark mode to separate dark-on-dark surfaces — never a thick muddy shadow on a bordered inline card).
   - Never nest bordered cards inside bordered cards inside modals.
3. **Zero Emoji Icons in UI Chrome:** Never use `📄`, `🗑`, `⚙️`, `✨`, `🔗`, `🔍`, etc. as UI icons. Use **`lucide-react`** exclusively with consistent stroke width (`1.75` or default `2`), standardized sizes (`h-3.5 w-3.5` in compact chips, `h-4 w-4` in controls, `h-5 w-5` in mobile nav/modal headers), and `aria-hidden="true"` whenever paired with visible text.
4. **Zero Eyebrow Kickers Above Headings:** Never place tiny uppercase micro-labels above section or modal headings (e.g., no `SYNC ENGINE` kicker above `Đồng bộ P2P`). The heading carries its own weight.
5. **Zero One-Sided Accent Bars on Rounded Boxes:** Never put a thick colored `border-l-4` bar on rounded notification cards or list rows (note: Markdown Preview `<blockquote>` is standard prose typography, not a UI card, and uses a subtle `2px` `--border-strong` left rule without box-shadow).
6. **Strict Prose Measure (`65–72ch`):** Markdown Preview wraps its rendered content in `.prose-measure` (`max-w-[68ch] mx-auto w-full`) so lines never span edge-to-edge on wide laptops.
7. **Strict Touch Targets (`44–48px` on Mobile `< md`):** Every interactive button, icon control, tab, and toolbar action on `< md` has a hit area of at least `44×44px` (`min-h-[44px] min-w-[44px]`, `48px` height for `MobileBottomNav`) with `>= 8px` spacing between adjacent destructive/action targets.
8. **Restrained Motion (`150–220ms`):** Transitions exist solely to clarify state change (hover, active tab, Bottom Sheet slide, popover reveal). Never animate `width`/`height` layout bounds on press, never add staggered entrance animations on initial app load, and obey `@media (prefers-reduced-motion: reduce)`.
9. **Complete Interaction States:** Every control ships `default`, `hover`, `focus-visible` (2px `--accent` outline), `active`, `disabled` (`opacity-50 cursor-not-allowed`), plus real `loading`, `error`, and actionable `empty` states.
10. **Browser Surface Polish:** `::selection`, `caret-color`, thin scrollbars, `focus-visible`, and `text-underline-offset` are globally themed in `src/index.css` so no unstyled browser default leaks through.

---

## 5. Obsidian-Style Knowledge Graph Specification (Cytoscape.js)

This replaces the legacy clunky blue rectangles and noisy always-visible edge labels in `KnowledgeGraphView.tsx` with an airy, Obsidian-inspired constellation graph.

### 5.1 Node Taxonomy & Visual Geometry

In `KnowledgeGraphView.tsx`, derive a lightweight Cytoscape `data.kind` attribute from each `GraphNode` (without altering `src/types/index.ts`):
- `node.type === 'note'` → `kind: 'note'`
- `node.id.startsWith('concept:folder:')` → `kind: 'folder'`
- `node.id.startsWith('concept:kw:')` → `kind: 'keyword'`
- `node.id.startsWith('concept:tag:')` or other `concept` → `kind: 'concept'`

| Node Kind | Cytoscape Shape | Degree-Scaled Size (`weight: 1..10`) | Light Mode Dot Color | Obsidian Dark Dot Color | Visual Role |
|---|---|---|---|---|---|
| **Note** (`kind = "note"`) | `ellipse` (circle) | `12px..28px` | Solid `#7c3aed` (Amethyst) · subtle border | Solid `#a78bfa` (Soft Amethyst) · subtle border | Primary constellation nodes; hub notes visibly larger with clean underlay halo when `.focal` / `.grabbed` |
| **Tag / Concept** (`kind = "concept"`) | `ellipse` (circle) | `8px..16px` | Solid `#10b981` (Crisp Emerald) | Solid `#34d399` (Soft Emerald) | Secondary semantic dots (`--graph-node-concept-bg` / `-border`) |
| **Folder Hub** (`kind = "folder"`) | `ellipse` (circle) | `11px..20px` | Solid `#64748b` (Cool Slate) | Solid `#cbd5e1` (Soft Slate) | Structural cluster dots (`--graph-node-folder-bg` / `-border`) |
| **Shared Keyword** (`kind = "keyword"`) | `ellipse` (circle) | `7px..13px` | Quiet `#94a3b8` | Quiet `#71717a` | Whisper-quiet neutral dots (`--graph-node-kw-bg` / `-border`); toggleable via *Hiện từ khóa chung* |

> **Forbidden:** Never use `round-rectangle` boxes (`110–165px` wide), rotated diamonds, thick rings, or labels centered inside nodes.

### 5.2 Node Labels (Positioned Below Nodes)

```ts
// Base node typography inside getCytoscapeStyles(theme)
{
  selector: 'node',
  style: {
    label: 'data(label)',
    'font-family': "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    'font-size': 11,
    'font-weight': 500,
    color: isDark ? '#c9c9d1' : '#353740',
    'text-valign': 'bottom',
    'text-halign': 'center',
    'text-margin-y': 6,
    'text-wrap': 'ellipsis',
    'text-max-width': '116px',
    'min-zoomed-font-size': 8, // Natural Obsidian zoom-out label fade
    'transition-property': 'opacity, background-color, border-color, border-width, color',
    'transition-duration': 160,
  },
}
```

### 5.3 Whisper-Quiet Hairline Edges & 1-Hop Glow

- **Default state (minimalist clean dot graph):**
  - `width: 0.95`
  - `line-color`: Light `#cbd5e1` · Dark `#3f3f4a`
  - `opacity`: Light `0.42` · Dark `0.38`
  - `curve-style: 'straight'`
  - `'target-arrow-shape': 'none'` at rest (zero visual clutter)
  - **Edge labels HIDDEN at rest:** `label: 'data(label)'`, **`'text-opacity': 0`**, `'font-size': 10`, `'text-rotation': 'autorotate'`.
- **Hover (`mouseover`) & Selection (`tap`) 1-Hop Neighborhood Highlight:**
  - Trigger: on `mouseover` (when no node is currently pinned via `selectedNodeId`, or previewing active hover cleanly) and whenever `selectedNodeId` is set:
    1. `const neighborhood = target.closedNeighborhood();`
    2. `cy.elements().not(neighborhood).addClass('dimmed');`
    3. `neighborhood.addClass('highlighted');`
    4. `target.addClass('focal');`
  - On `mouseout`: if `selectedNodeId` is `null`, clear `.highlighted`, `.dimmed`, `.focal`; if `selectedNodeId` is non-null, restore highlight strictly to `selectedNodeId`'s neighborhood.
  - **Styles:**
    - `.dimmed`: `opacity: 0.14`, `'text-opacity': 0.14`.
    - `node.highlighted`: `opacity: 1`, `'text-opacity': 1`, `color: isDark ? '#f4f4f6' : '#111216'`, `'font-weight': 600`, `'z-index': 10`.
    - `node.focal` / `node.grabbed`: clean subtle Amethyst underlay halo, `'z-index': 20`.
    - `edge.highlighted`: `opacity: 0.95`, `width: 1.8`, `'line-color': isDark ? '#a78bfa' : '#7c3aed'`, **`'text-opacity': 1`**, `color: isDark ? '#e4e4ec' : '#1e1f24'`, `'text-background-color': isDark ? '#1e1e1e' : '#ffffff'`, `'text-background-opacity': 0.92`, `'text-background-padding': '3px'`, `'text-background-shape': 'roundrectangle'`, `'z-index': 12`.

### 5.4 Organic `cose` Physics Tuning

```ts
const prefersReducedMotion =
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const coseOptions = headless
  ? {
      name: 'cose' as const,
      animate: false,
      fit: true,
      padding: 32,
    }
  : {
      name: 'cose' as const,
      animate: prefersReducedMotion ? false : ('end' as const),
      animationDuration: 420,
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
```

- **Canvas Background:** Theme-aware `--graph-bg-pastel` gradient applied to the graph stage wrapper while the Cytoscape container stays `bg-transparent`. Export PNG (`cy.png({ full: true, scale: 2, bg })`) continues passing the active `--graph-canvas` solid hex (`#ffffff` Light / `#1e1e1e` Dark) for clean, high-contrast exported images.
- **Live Hold/Drag Spring-Force Physics (`src/graph/graphPhysics.ts`):** Grabbing or dragging a node smoothly runs a `requestAnimationFrame` Hooke spring-and-damping loop over the 1-hop & 2-hop neighborhood (with bounded displacement and velocity clamping). On release, it settles gently (~650ms or until velocity < `0.08px`) and cancels `rAF` completely for zero idle CPU. Automatically disabled when `headless` or `prefers-reduced-motion: reduce` is active.

### 5.5 Floating Canvas Controls & Responsive Inspection

1. **Slim Graph Action Strip (top of Graph View):**
   - Single compact row (`bg-[var(--bg-secondary)] border-b border-[var(--border-subtle)] px-3 sm:px-5 py-2`):
     - Primary button: `Phân tích AI` (`bg-[var(--accent-solid)] text-[var(--accent-solid-fg)]`, `Sparkles` icon).
     - Source/Fallback badge: Gemini AI (`--status-mailbox-*`) or Local Fallback with explicit reason (`NO_API_KEY`, `RATE_LIMITED`, `OFFLINE`, `GEMINI_ERROR`, `INVALID_RESPONSE`) in `--status-conflict-*` / neutral badge.
     - `tabular-nums` inline metrics: `{noteNodeCount} ghi chú · {conceptNodeCount} khái niệm · {edges.length} liên kết` (hidden on very narrow mobile if needed, visible inside Filter panel).
     - Mobile (`< md`): compact `Bộ lọc` toggle button (`SlidersHorizontal` icon, `44px` hit target) right-aligned.
   - Outdated banner (`isOutdated`) appears directly beneath only when notes changed since `graphCache.analyzedAt`.

2. **Floating Obsidian-Style Filter & Display Panel (top-left of canvas):**
   - Positioned `absolute top-3 left-3 z-20` over the canvas.
   - Surface: `bg-[var(--bg-overlay)] backdrop-blur-md rounded-xl border border-[var(--border-subtle)] shadow-[var(--shadow-floating)] p-3 w-[264px]`.
   - On Mobile (`< md`), toggled via the `Bộ lọc` button using responsive CSS visibility (`hidden md:block` when closed, `block` when open) so DOM controls remain accessible and `jsdom` tests never break.
   - Contents:
     - Search input (`Tìm node trên đồ thị...`)
     - Checkboxes: *Hiện node khái niệm*, *Hiện từ khóa chung* (filters `concept:kw:*`)
     - Compact Legend: Amethyst circular dot (`Ghi chú`), Emerald circular dot (`Khái niệm / Tag`), Slate circular dot (`Thư mục`)
     - Collapsible **"Danh sách node ({N})"** trigger button that expands an inline scrollable node list popover (auto-expanded automatically when `renderError !== null` OR `headless === true` so keyboard/screen-reader users and Vitest `jsdom` suites always have full access)
     - Compact single-line privacy note (`ShieldAlert`, `text-[11px] text-[var(--text-muted)]`)

3. **Floating Canvas Action Pill (bottom-right of canvas):**
   - Positioned `absolute right-3 bottom-3 z-20` (with extra clearance above Mobile Bottom Sheet when open).
   - Single unified capsule: `inline-flex items-center rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-[var(--shadow-floating)] p-1 gap-0.5`.
   - 5 icon buttons (`min-h-[40px] min-w-[40px] md:min-h-[34px] md:min-w-[34px]`, crisp `lucide-react` icons, descriptive `aria-label` + `title`):
     1. `ZoomIn` (`Phóng to`, `zoom * 1.25`)
     2. `ZoomOut` (`Thu nhỏ`, `zoom / 1.25`)
     3. `Maximize2` (`Vừa màn hình`, `cy.fit(undefined, 40)`)
     4. `RefreshCw` (`Chạy lại bố cục`)
     5. `Download` (`Xuất PNG`, downloads `meshnote-graph-YYYY-MM-DD.png`)

4. **Node Detail Inspection:**
   - **Mobile (`< md`):** Swipeable **Bottom Sheet** (`fixed inset-x-0 bottom-0 z-40 max-h-[60vh] rounded-t-2xl bg-[var(--bg-primary)] shadow-[var(--shadow-modal)] pb-safe`) over a clickable scrim (`bg-[var(--bg-scrim)]`).
     - Top drag zone (`min-h-[36px] flex items-center justify-center touch-none cursor-grab`) with a centered `w-9 h-1 rounded-full bg-[var(--border-strong)]` handle.
     - Pointer Events track downward drag (`deltaY > 0`); release past `80px` dismisses (`setSelectedNodeId(null)`), otherwise springs back (`180ms var(--ease-out)`). Always keep an explicit `X` close button (`44×44px`) for keyboard & non-drag accessibility.
   - **Desktop (`md+`):** Clean docked **Side Drawer** (`w-80 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-primary)]`, zero floating shadow).

---

## 6. Laptop + Mobile App-Like Layout & Component Specs

### 6.1 Breakpoints & Shell Structure

| Breakpoint | Shell Layout |
|---|---|
| **Mobile (`< 768px`, `< md`)** | Single-row `h-12` `TopBar` + full-height active pane + fixed bottom `MobileBottomNav`. When editing a note (`activeTab === 'notes' && mobileView === 'editor' && selectedNote !== null`), **both `TopBar` and `MobileBottomNav` hide** for distraction-free editing above the virtual keyboard. |
| **Tablet / Laptop (`768px–1023px`, `md`)** | Single-row `TopBar` (`h-12`) + 3-column `NotesWorkspace` (Sidebar `w-56` + Note List `w-68` + Editor `flex-1`), Side Drawer on Graph. Editor supports `Sửa` and `Xem trước`. |
| **Desktop (`>= 1024px`, `lg+` / `1280px+`)** | Single-row `TopBar` (`h-12`) + 3-column `NotesWorkspace` (Sidebar `w-60` + Note List `w-76` + Editor `flex-1`), Editor unlocks `Chia đôi` (`edit | split | preview`), keyboard shortcuts `Ctrl/Cmd+K` (focus note search) & `Ctrl/Cmd+E` (cycle editor mode). |

### 6.2 `TopBar.tsx`
- Fixed single row: `h-12 shrink-0 flex flex-nowrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 sm:px-4`. Never wraps onto 2 lines on `375px` viewports.
- **Left:** Compact `M` monogram badge (`h-7 w-7 rounded-lg bg-[var(--accent-solid)] text-[var(--accent-solid-fg)] font-bold text-xs`) + `MeshNote` wordmark (`font-semibold text-[15px] tracking-[-0.015em]`). On `md+`, segmented mode tabs (`Ghi chú` | `Đồ thị tri thức`) inside `bg-[var(--bg-tertiary)] rounded-lg p-0.5`; active tab uses `bg-[var(--bg-primary)] text-[var(--text-normal)] border border-[var(--border-subtle)]` (no heavy drop shadow).
- **Right:**
  - Sync Status Pill (opens `SyncModal`): uses semantic `--status-*` tokens; on `< md`, concise label (`P2P`, `E2EE`, `Offline`, `Cục bộ`, `Xung đột (N)` with `tabular-nums`); on `md+`, full label.
  - Theme Toggle button (`Sun` in Dark / `Moon` in Light with smooth layered rotation + opacity cross-fade, `.btn-press`, `aria-label`, `min-h-[44px] min-w-[44px] md:min-h-[34px] md:min-w-[34px]`).
  - Settings button (`Settings` icon with subtle hover rotation, `.btn-interactive`; icon-only on `< sm` with `44px` hit target, icon + `Cài đặt` on `sm+`).

### 6.3 `MobileBottomNav.tsx`
- Visible strictly on `< md`, hidden when Mobile distraction-free editor is active.
- Fixed/docked bottom bar: `md:hidden shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] pb-safe`.
- 3 equal columns (`grid grid-cols-3`):
  1. **Ghi chú** (`FileText`)
  2. **Đồ thị** (`Network`)
  3. **Đồng bộ** (`Wifi` / `Inbox` / `AlertTriangle` depending on `syncState`; shows a compact `tabular-nums` badge pill in `--status-conflict-*` or `--status-danger-solid` whenever `conflictCount > 0`)
- Each item: `min-h-[54px]` (`>= 48px` tap area), `.btn-press`, stacked icon (`h-5 w-5`) inside a compact capsule (`rounded-full px-4 py-1`) + `text-[11px] font-medium` label. Active item uses `text-[var(--accent)]` with a soft `--accent-subtle` pill behind the icon and subtle `scale-105` icon pop; inactive uses `text-[var(--text-muted)]`.

### 6.4 `NotesWorkspace.tsx` (Sidebar, Note List & Trash)
- **Sidebar (`--bg-secondary`, `border-r border-[var(--border-subtle)]`):**
  - Clean navigation groups: `Tất cả ghi chú`, user folders (with inline rename/delete on hover/focus), **Thùng rác** (`Trash2` icon + `tabular-nums` count of soft-deleted non-purged notes), and `#Thẻ` section (merging manual `note.tags` + inline `#tag`s).
  - Active row: `bg-[var(--accent-subtle)] text-[var(--accent)] font-medium` (in Dark Mode use `text-[var(--text-normal)]` with `--accent` icon so contrast stays `> 10:1`!).
  - **Trash View:** Each deleted note row displays title, deletion timestamp (`tabular-nums`), and 2 clear actions: **Khôi phục** (secondary neutral button) and **Xóa hẳn** (triggers inline `Xác nhận` in `--status-danger-solid` + `Hủy` without blocking modal interruption). Desktop right pane shows a calm centered Trash banner with the same two buttons when a deleted note is selected.
- **Note List (`--bg-primary`, `border-r border-[var(--border-subtle)]`):**
  - Top search bar (`Ctrl/Cmd+K` target) + `+` New Note button (`--accent-solid`) + Mobile drawer toggle (`Menu`).
  - Selected note row: `bg-[var(--accent-subtle)]` with crisp title (`text-[var(--text-normal)]`), 2-line preview snippet (`text-[var(--text-muted)]`), optional conflict triangle (`--status-conflict-fg`), and up to 3 compact `#tag` chips (`bg-[var(--bg-tertiary)] text-[var(--text-muted)]`).

### 6.5 `MarkdownEditor.tsx` (Distraction-Free Writing + Read Preview)
- **Editor Header (`h-12`, single row, `border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]`):**
  - Mobile (`< md`): `[←]` back button (`44px` hit target) | `[Sửa | Xem]` segmented toggle (hide `Chia đôi` below `lg`) | compact `NoteSyncBadge` | `[🗑]` delete icon button.
  - Desktop (`md+`): `[Sửa | Chia đôi | Xem trước]` (`Chia đôi` `hidden lg:inline-flex`) | full `NoteSyncBadge` (including **`Đã gửi Hộp thư E2EE`** in `--status-mailbox-*` when `syncStatus === 'pending' && lastMailboxHash === contentHash`) | inline confirm Delete button.
- **Title + Collapsible Metadata Row (`bg-[var(--bg-primary)] border-b border-[var(--border-subtle)]`):**
  - Full-width borderless title `<input>` (`text-xl sm:text-2xl font-bold tracking-[-0.02em] text-[var(--text-normal)]`).
  - **Mobile (`< md`):** Metadata (`Thư mục` + `Thẻ`) defaults to collapsed single-line toggle button (`min-h-[40px]`): `▸ <Tên thư mục / Chưa phân loại> · <N> thẻ` (`tabular-nums`). Tapping expands folder `<select>`, manual `#tag` pills (removable), inline `#tag` read-only subtle chips, and `+ Thêm #tag` input.
  - **Desktop (`md+`):** Always expanded in a single clean wrap row.
- **Scrollable Markdown Quick Toolbar (Edit & Split modes only):**
  - Placed directly above `<textarea>`, `border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2 py-1`.
  - Single horizontal strip: `flex items-center gap-1 overflow-x-auto whitespace-nowrap no-scrollbar`.
  - Buttons: `H2`, `B`, `I`, `☐`, `<>`, `[[]]`, `#` — each `min-h-[38px] min-w-[38px] md:min-h-[30px] md:min-w-[32px] rounded-md px-2 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-normal)]`. No scale/jitter transform on tap.
- **`[[wikilink]]` Autocomplete Popover:**
  - Floating container (`bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl shadow-[var(--shadow-floating)] py-1 max-w-xs z-30`), up to 6 active note matches.
  - Active keyboard item (`ArrowUp`/`ArrowDown`): `bg-[var(--accent-subtle)] text-[var(--text-normal)]`. `Enter` inserts `[[Title]]`, `Escape` closes.
- **Read Mode Preview (`ReactMarkdown`):**
  - Wrapped in `.prose-measure mx-auto w-full` (`max-w-[68ch]`).
  - Wikilinks (`#meshnote-wiki:...`):
    - Existing target note: `text-[var(--accent)] hover:text-[var(--accent-hover)] underline decoration-[var(--accent)]/40 underline-offset-[3px] font-medium`.
    - Non-existent target note (creates on click): `text-[var(--accent)]/85 hover:text-[var(--accent)] border-b border-dashed border-[var(--accent)]/60 font-medium`.
  - **Backlinks Panel (`Liên kết ngược (N)`):** Placed below preview content (and as a collapsible footer bar `▸ Liên kết ngược (N)` at the bottom of Edit mode) separated by a `1px solid var(--border-subtle)` hairline, listing linking note titles as clickable rows.

### 6.6 Accessible Modals & Conflict Diff (`SyncModal.tsx`, `SettingsModal.tsx`)
- **Dialog Frame:** Fixed scrim `bg-[var(--bg-scrim)]` + centered surface `rounded-2xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] shadow-[var(--shadow-modal)] max-h-[90vh]`. `Escape` and scrim click close cleanly; focus stays legible via global `focus-visible` ring.
- **PIN Input & Pairing Card (`SyncModal`):**
  - Join PIN input auto-formats uppercase `XXXXX-XXXXX` in `font-mono tracking-[0.14em] text-base`.
  - Paired state displays the QR code on a dedicated pure-white quiet-zone mat (`bg-white p-3 rounded-xl` **even in Dark Mode**, ensuring mobile camera scanners always read the QR contrast reliably!).
  - Action row provides both **Chép mã PIN** and **Chép link QR**, with clear `Check` confirmation state (`--status-synced-fg`).
- **Conflict Diff Viewer (`SyncModal` → `Xử lý xung đột`):**
  - Local side displays `<localDeviceName> (máy này)` (never raw UUID).
  - Shows both titles side-by-side above the diff (flagging title divergence clearly if titles differ) and preserves soft-delete badges (`--status-danger-*`).
  - Default **So sánh khác biệt (Diff)** renders unified LCS lines in `font-mono text-xs leading-6` with a `tabular-nums` `+` / `-` / ` ` gutter:
    - Added (`+`): `bg-[var(--diff-add-bg)] text-[var(--diff-add-fg)]`
    - Removed (`-`): `bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]`
    - Unchanged: `text-[var(--text-muted)]`
  - Includes a segmented toggle to switch to **Xem 2 bản gốc song song** (and automatically falls back to side-by-side with an info note when either side exceeds 500 lines).
  - Resolution buttons: `Giữ bản máy này` (secondary), `Lấy bản thiết bị kia` (`--status-mailbox-*`), `Giữ cả hai bản` (`--accent-solid`).

---

## 7. Accessibility, Testing & Reduced Motion

- **Focus Not Obscured:** Global `:focus-visible` uses a crisp `2px solid var(--accent)` outline with `2px` offset (`src/index.css`). Never strip focus rings (`outline-none`) without providing an equivalent visible focus indicator.
- **Icon Semantics:** Decorative icons beside labels MUST have `aria-hidden="true"`. Standalone icon buttons MUST have Vietnamese `aria-label` (and `aria-pressed` / `aria-expanded` / `aria-selected` where stateful).
- **Drag Alternatives:** Mobile Bottom Sheet swipe-down ALWAYS pairs with a tappable `Đóng` (`X`) button and scrim tap.
- **Reduced Motion:** `src/index.css` clamps animation and transition durations under `@media (prefers-reduced-motion: reduce)`, and Cytoscape layout automatically sets `animate: false`.
- **Vitest / `jsdom` Parity:** Collapsible mobile filters use CSS responsive classes (`hidden md:block`) rather than unmounting accessible inputs where tests expect them, and Cytoscape gracefully falls back to `headless: true` + visible node list when 2D canvas is unavailable.
