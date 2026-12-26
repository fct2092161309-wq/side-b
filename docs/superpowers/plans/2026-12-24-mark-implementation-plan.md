# Mark（今日印记）Implementation Plan

> **For agentic workers:** Implemented via TriBody Executor (`tribody dispatch --exec dsh`) across two focused, verified tasks, followed by Hub browser visual & interactive verification.

**Goal:** Build **Mark（今日印记）**, an editorial-minimalist, tactile, local-first daily/mood/song journal web app ready for static hosting on GitHub Pages.

**Architecture:** Pure client-side SPA (`Vite + React 19 + TypeScript + Tailwind CSS v4`) storing entries and compressed image blobs in browser `IndexedDB` via `Dexie`. Clean separation between pure domain logic (`src/lib/*`, tested in Vitest with `fake-indexeddb`) and tactile, low-noise React UI components (`src/components/*`).

**Tech Stack:** Vite, React 19, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), Dexie, Lucide React, Vitest, `fake-indexeddb`.

**Spec:** [2026-12-24-mark-design.md](../specs/2026-12-24-mark-design.md)

## Global Constraints

- **Zero backend / static GitHub Pages**: `vite.config.ts` MUST set `base: './'`; no external API calls for music or storage.
- **Data store**: IndexedDB `mark_journal_db` v1 with separate `entries` and `images` tables (never store images in `localStorage`).
- **Moods (exact 6 Morandi definitions)**:
  - `calm`: `平静`, `#7C9082`
  - `bright`: `开心`, `#C89B54`
  - `tender`: `治愈`, `#B88482`
  - `reflective`: `思绪`, `#6E8299`
  - `weary`: `疲惫`, `#9A8E85`
  - `blue`: `低落`, `#7A7D9C`
- **Palette**: Light canvas `#F7F6F2` / surface `#FFFFFF` / hairline `#E8E4DC` / ink `#1C1B19`; Dark canvas `#121211` / surface `#1A1918` / hairline `#2B2926` / ink `#EDEBE6`.
- **Restraint**: No heavy markdown toolbar, no left sidebar, no rainbow gradients, no loud cartoon emojis; honor `prefers-reduced-motion`.
- **Executor safety**: No network requests or package installations inside TriBody tasks (Hub pre-installs `node_modules`).

## Review Focus

1. **URL anchors mistaken for `#tags`**: e.g. `https://example.com/page#section` MUST be parsed as a clickable URL, NOT extracted as `#section` tag.
2. **Unsafe URL schemes**: `javascript:alert(1)` or `data:text/html,...` pasted in song URL or text MUST never render as an executable link; only `http:` / `https:` allowed.
3. **Corrupt or duplicate JSON backup imports**: malformed JSON, wrong `version`, or re-importing already existing entry IDs MUST reject cleanly (on invalid schema) or skip duplicates without overwriting existing data.
4. **Object URL memory leaks & deferred delete race**: image thumbnails MUST revoke `URL.createObjectURL` on unmount, and pending 5-second undo deletes MUST cancel cleanly on Undo or flush safely if another delete starts.
5. **Empty-content entries with only song or image**: saving an entry with empty `content` but valid `song.title` or `images` MUST be allowed, searchable (by song title/artist), and cleanly exported to Markdown/JSON.

---

### Task 1: Project Config, Data Layer, Pure Domain Logic & Unit Tests

**Files:**
- Create: `vite.config.ts`, `tsconfig.json`, `index.html`, `.github/workflows/deploy.yml`
- Create: `src/types/journal.ts`
- Create: `src/lib/text.ts`
- Create: `src/lib/date.ts`
- Create: `src/lib/filter.ts`
- Create: `src/lib/image.ts`
- Create: `src/lib/db.ts`
- Create: `src/lib/backup.ts`
- Test: `tests/text.test.ts`, `tests/date-filter.test.ts`, `tests/db-backup.test.ts`

**Interfaces Produced:**
- `src/types/journal.ts`: `MoodId`, `MoodMeta`, `MOODS`, `MOOD_MAP`, `SongAttachment`, `JournalEntry`, `StoredImage`, `FilterState`, `ViewMode`, `BackupPayload`, `ImportResult`, `DayMoodDot`.
- `src/lib/text.ts`: `extractTags(content: string): string[]`, `normalizeExternalUrl(raw?: string): string | undefined`, `tokenizeContent(content: string): ContentToken[]`.
- `src/lib/date.ts`: `getDayKey(ts: number): string`, `formatDayGroupLabel(dayKey: string, now?: Date): string`, `formatTime(ts: number): string`, `formatCompactDateTime(ts: number, now?: Date): string`, `groupEntriesByDate(entries: JournalEntry[], now?: Date): { pinned: JournalEntry[]; groups: DayGroup[] }`, `buildMonthlyMoodDots(entries: JournalEntry[], year: number, monthIndex: number, now?: Date): DayMoodDot[]`.
- `src/lib/filter.ts`: `filterEntries(entries: JournalEntry[], filter: FilterState, query: string): JournalEntry[]`, `getAvailableFacets(entries: JournalEntry[]): { moods: MoodId[]; tags: string[] }`, `pickRandomEntry(entries: JournalEntry[], excludeId?: string): JournalEntry | null`.
- `src/lib/image.ts`: `compressImageFile(file: File, maxDim?: number, quality?: number): Promise<{ blob: Blob; width: number; height: number; mimeType: string }>`, `blobToDataUrl(blob: Blob): Promise<string>`, `dataUrlToBlob(dataUrl: string): Blob`.
- `src/lib/db.ts`: `db`, `listEntries()`, `createEntry(input)`, `updateEntry(id, patch)`, `deleteEntryPermanent(id)`, `toggleEntryPin(id)`, `getImageBlob(id)`, `getStorageStats()`.
- `src/lib/backup.ts`: `exportBackupPayload()`, `importBackupPayload(raw: unknown): Promise<ImportResult>`, `exportEntriesToMarkdown(entries: JournalEntry[]): string`.

- [ ] Configure Vite (`base: './'`), TypeScript strict mode, Tailwind v4, Vitest, HTML shell, and GitHub Pages workflow.
- [ ] Implement domain types and pure utilities (`text.ts`, `date.ts`, `filter.ts`, `image.ts`).
- [ ] Implement Dexie database (`db.ts`) and backup/export/import (`backup.ts`).
- [ ] Write Vitest suites covering all 5 Review Focus edge cases + core CRUD/filter/date logic.
- [ ] Verify: `npx tsc --noEmit` and `npx vitest run` both PASS.

---

### Task 2: Editorial Minimalist Design System & Interactive UI

**Files:**
- Create: `src/styles/tokens.css`, `src/index.css`
- Create: `src/hooks/useTheme.ts`, `src/hooks/useObjectUrl.ts`
- Create: `src/components/Header.tsx`, `src/components/Composer.tsx`, `src/components/MonthlyMoodRibbon.tsx`, `src/components/FilterStrip.tsx`, `src/components/SongPill.tsx`, `src/components/EntryCard.tsx`, `src/components/ImageLightbox.tsx`, `src/components/SerendipityModal.tsx`, `src/components/EditModal.tsx`, `src/components/EmptyState.tsx`, `src/components/UndoToast.tsx`
- Create: `src/App.tsx`, `src/main.tsx`

**Interfaces Consumed:** All exports from Task 1 (`src/types/journal.ts`, `src/lib/*`).

- [ ] Implement warm paper / deep charcoal CSS variables, typography stack, and tactile micro-interaction keyframes (`vinyl-spin`, `soundwave`, `card-enter`, `day-pulse`, `prefers-reduced-motion`).
- [ ] Implement all UI components with exact interactive behaviors from Spec §4 & §5:
  - Composer ambient mood border/halo, inline mood & song trays, image upload/drag/paste (max 4).
  - Monthly Mood Ribbon with hover tooltips & click smooth-scroll + `600ms` highlight pulse.
  - Interactive `SongPill` (single global active vinyl spin + 3-bar soundwave + safe external link).
  - Single-column date-grouped stream (`680px`) & continuous 2-column masonry gallery (`920px`).
  - `✦ 拾光` random memory overlay, image lightbox (`←`/`→`/`Esc`), Edit modal, 5s Undo delete toast, JSON/MD export & JSON import menu.
  - Global keyboard shortcuts (`N`, `/`, `Esc`, `Ctrl/⌘+Enter`).
- [ ] Verify: `npx tsc --noEmit`, `npx vitest run`, and `npm run build` all PASS.

---

### Task 3: Hub Visual, Interactive & Responsive Verification

- [ ] Start local production preview (`npm run preview`) and inspect live site in browser across Desktop (`1440×900`) and Mobile (`390×844`), Light and Dark themes.
- [ ] Test full end-to-end interactive flow (create entry with mood/song/image, vinyl spin, monthly ribbon click, filter/search, gallery view, serendipity modal, edit, delete + undo, reload persistence, backup export).
- [ ] Fix any visual or interaction defects via targeted follow-up before handing over to user and requesting GitHub repo publish confirmation.
