# Iconoplasm Studio & Intro Pathway Maps — Architecture and Decisions

Last updated: 2026-12-26 (Studio Wave 2 — `B-1390`, `B-1393`, `B-1054`, `B-1053`).
Linear counterpart: **`Iconoplasm decisions and lessons`** (project `P-B-12`) and **`Wiki, Court & Intro-Page Decisions`** (project `P-B-7`).

This document records the architecture, tradeoffs, and rejected alternatives for Iconoplasm Studio (`/studio`) and Brinedew's `class: Intro` pathway maps (`/static/intro-maps/`).

---

## 1. Single Source of Truth

- **`quartz/static/iconoplasm/studio/templates/<id>.json`** is the **sole authoring source of truth** for both Studio's 12 templates and the 9 Brinedew Intro pathway maps.
- **`quartz/static/intro-maps/maps/<id>.svg`** is a **compiled, read-only viewer artifact** for wiki articles, produced forward-only by `scripts/build-intro-map.mjs`.
- **Why keep a thin SVG viewer instead of embedding Studio in wiki pages:** Studio ships `x6-runtime.js` (`696.9 KB`) + `libavoid.wasm` (`464.9 KB`) + `libavoid.js` (`58.9 KB`) + editor code (`~261 KB`). Embedding `~1.2 MB` of editor + WASM in every wiki article is wasteful; compiling Studio v5 JSON down to static, interactive SVGs gives wiki readers instant load and zero layout shift while keeping one authoring tool.
- **Forward-only sync (`scripts/sync-studio-templates.mjs`):** Before `d5837ee6e`, `sync-studio-templates.mjs` read `maps/*.svg` and overwrote `studio/templates/*.json` while `build-intro-map.mjs` ran the opposite direction. That circular two-way loop is retired. Legacy SVG import now requires an explicit `--import-legacy-svgs` flag, and `--reroute` is opt-in.
- **Deleted duplicate local pipelines (`bc7aeb41d`):** `scripts/layout-intro-map-labels.mjs`, `scripts/smooth-intro-map-edges.mjs`, and `scripts/pathway-diagrams/smad.json` were deleted (`−3,075` net lines). All shared layout, routing, and lint logic lives in browser-safe ES modules under `quartz/static/iconoplasm/`.

---

## 2. Core Modules

| Module                       | Role                                                                                                                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `diagram-document.js`        | Studio v5 document schema, validation, `manual_route`, `source_anchor` / `target_anchor` (`topLeft` `{ dx, dy }`), `0.1 px` vertices, `label_override`, `step`, `note`                                   |
| `pathway-core.js`            | Shared `lintStudioDocument()` rules, `matchesFactionColour()`, `countTurns()` (`> 30°`)                                                                                                                  |
| `pathway-router.js`          | `libavoid-js` orthogonal router, 45° outer chamfers & soft fillets (`FILLET_PARAMS.softProfiles`), `hasSWobble()`, `layoutStudioLabels()`, caption obstacles (`__cap:<id>`), wash-colored crossing halos |
| `diagram-x6-editor.js`       | `@antv/x6` `3.1.8` canvas editor, live `PATHWAY_CONNECTOR`, per-edge `manual_route` drag handling, pure `refreshHalos()`, `setDocument()` skipping redundant `libavoid` when anchors exist               |
| `diagram-studio.js` / `.css` | Studio chrome, `cache: "no-cache"` template fetches, docked `.ics-step-bar`, `.ics-minibar` hidden while Format panel is open, WebMCP `layout_gene_labels`                                               |

---

## 3. Key Decisions & Rejected Alternatives

### Keep `@antv/x6` (`3.1.8`) + `libavoid-js` (`0.5.0`)

- **Decision:** Keep `@antv/x6` for canvas interaction and `libavoid-js` for obstacle-avoiding orthogonal routing; keep only our house visual layer (45° chamfers/fillets + wash-tinted crossing halos) custom.
- **Why not swap to `elkjs` today:** Verified against `elkjs` docs that even Eclipse ELK delegates fixed-node obstacle-avoiding orthogonal routing to `libavoid`. Replacing `libavoid-js` only pays off if we need pure-JS execution without Emscripten's `'unsafe-eval'` (`B-1389`).
- **Rejected glue architecture (`452602159`):** Earlier code baked static SVG `connector.args.d` strings and called `refreshLineEnds()` + `scheduleSmartRoute()` on every drag frame, wiping out user drags after 120 ms. Fixed by operating directly on live X6 `routePoints` + per-edge `manual_route` locking (draw.io / tldraw / xyflow direct-manipulation model) with an explicit **Auto-route this line** reset.
- **Persisted pins (`3d5d27a5a`):** `documentFromGraph()` persists `topLeft` `{ dx, dy }` anchors and `0.1 px` vertices so manual routes survive Undo/Redo, Save/Reload, and Export/Import identically.

### Routing parity & crossing penalties (`229f42803`)

- `crossingPenalty: 400` > `segmentPenalty: 120`, `shapeBufferDistance: 14` (previously inverted at `160 < 260`, causing needless crossings).
- Gene captions use dedicated obstacle ownership (`owner: "__cap:<id>"`) so `skipOwners([fromId])` never routes an edge through the originating gene's own HGNC label.
- Pin spacing enforces `>= 13.5 px` separation with face overflow and a relaxed actor+caption retry guard when `libavoid` silently collapses pinched exits to center-to-center lines.
- On `setDocument()` (`d5837ee6e`), `runSmartRoute()` is skipped whenever every non-manual edge already carries `source_anchor` and `target_anchor`, refreshing halos immediately without spinning up `libavoid.wasm`.

### Chrome: zero floating panels (`bc7aeb41d`, `d5837ee6e`)

- **Decision:** `.ics-step-bar` is docked flush-right inside the bottom `.ics-pagetabs` rail — never floating over the canvas.
- **Minibar:** `[data-studio-minibar]` stays hidden whenever the Format panel is open so controls never double up or overlap the diagram.
- **Reference lineage:** draw.io / BioRender tool anatomy, Munzner & Purchase graph-readability criteria, Cytoscape.js / Newt biological compartment conventions, tldraw / Excalidraw / xyflow direct manipulation.

### Label-beats-arrows priority (`bc7aeb41d`)

- Compartment headers and divider labels (`layoutStudioLabels()`) are placed first (outer-symmetric column alignment, paired labels flanking membrane dividers, `label_override` lock checkbox). Arrows route around labels — never the reverse.

### Menubar (`B-1054`), tour & toolbar (`B-1053`), and drag Undo coalescing

- **Why vanilla WAI-ARIA APG menubar instead of Radix/Ariakit:** Quartz uses Preact and `@floating-ui/dom` with zero React runtime, and `diagram-studio.js` is a standalone vanilla ES module. Installing Radix or Ariakit would bundle React + ReactDOM into `/studio` purely for 6 top-level triggers. Instead, `diagram-studio.js` implements the full WAI-ARIA APG Menubar pattern directly: single Tab stop via roving `tabindex`, `ArrowLeft`/`ArrowRight`/`Home`/`End` across triggers (open or closed), hover-switch across `.ics-menu-trigger` while a menu is open, `ArrowDown`/`ArrowUp`/`Home`/`End` + first-letter typeahead inside open menus, `Escape` focus restore, outside-click dismissal, visible shortcut labels, and disabled styling.
- **First-run tour & single gene input (`B-1053`):** Moved `Template…` to the semantic top-left of `.ics-toolbar`, deleted the duplicate `Add genes` textarea (`#icono-studio-gene-list`), upgraded `#icono-studio-gene-input` to normalize pasted newline/tab/comma/semicolon lists cleanly via `parseSymbols`, and rewrote all 6 `TOUR_STEPS` in plain, complete sentences covering what Studio is for and how browser autosave + Export work.
- **One drag = one Undo step:** Continuous pointer drags on the canvas defer `pushSnapshot()` until `pointerup`/`pointercancel`/`blur` via `onDragStart`/`onDragEnd` hooks in `diagram-x6-editor.js`, replacing the old 350 ms debounce that split an 8-step vertex drag into 4 Undo entries.
- **Gauge vs. molecule pin clamping (`B-1390`):** `pathway-router.js` previously mapped both `molecule` and `gauge` nodes to `kind: "concept"`, clamping `control-variable`'s `300×190` rounded-rectangle gauge pins to its center `[97, 203]` like a stadium pill and causing 4 crossings. Separating `kind: "gauge"` from `kind: "molecule"` returned `control-variable` to 0 crossings / 0 warnings.
- **E2E selector resilience:** Updated `e2e/studio-editor.e2e.mjs` to query `path:not(.im-edge-halo):not([stroke="transparent"])` instead of `path:nth-of-type(2)` so crossing halos never hijack stroke/path assertions.

### Scoped linter (`d5837ee6e`)

- `countTurns()` counts genuine directional turns (`> 30°`) and reports `"manual bends"` only when `manual_route === true` (else `"turns"`).
- Full-width horizontal bilayer bands (`width >= 80%`, `height <= 80 px`) are accepted without membrane warnings.
- Missing-note (`>= 12 chars`) and `< 18%` portrait coverage checks apply only to vertical multi-column posters (`factions >= 2 && height >= width * 0.9`); faction-colour drift still warns whenever a gene sits inside any colored faction (`factions >= 1`).

### Explicit tradeoffs accepted today

- **`'unsafe-eval'` CSP on `/studio` (`B-1389`):** Scoped strictly to `/studio` and `/studio/*` (not `/` or `/admin`) solely because `libavoid-js` `0.5.0` Emscripten `embind` emits two `new Function(...)` calls in `libavoid.js`.
- **Snapshot gene envelopes in templates (`B-1388`):** Templates store full portrait URL envelopes (`66–75 KB` for `smad.json`/`wnt.json`) for fast offline/E2E loads; live URL refresh on Insert is tracked in `B-1388`.
- **Template fetch caching (`d5837ee6e`):** Studio fetches template JSON with `{ cache: "no-cache" }` to bypass stale 24-hour browser caches after template updates.

---

## 4. Known Unfinished Work

Tracked in Linear under `P-B-12` (Iconoplasm) and `B-1391`:

- **`B-1388`** — Done (live portrait URL refresh on Studio template Insert, shipped in `f99fff728`).
- **`B-1392`** — Done (active page-tab clip fixed in `f99fff728`).
- **`B-1390`** — Forward-compiled all 9 `intro-maps/maps/*.svg` from `studio/templates/*.json` (`gauge` pin fix, E2E selector resilience, zero errors across all 9 SVGs and 49/49 sync entries).
- **`B-1054`** — Rebuilt Studio menubar to full WAI-ARIA APG rules (hover-switch, roving `tabindex`, typeahead, Playwright checks).
- **`B-1053`** — Moved `Template…` top-left, consolidated to one smart gene search/paste input, rewrote all 6 tour steps in plain English.
- **`B-1393`** — Template lint warning debt cut from **`114` → `45` warnings** (`0` errors, `1` remaining cosmetic edge-vs-label overlap on `ureteric-bud` `Bud genes->WNT11`; `control-variable`, `faction`, and `mechanism` are completely clean). Remaining warnings are mostly multi-bend routes, `<68px` S-wobbles, and intentional biological cross-faction colours (`SMAD1->Bud genes`, `DVL2->AXIN1`, `DVL2->formin-bridge`, `FZD8->ca2`).
- **`B-1389`** — External upstream blocker: eliminate `'unsafe-eval'` CSP requirement from `libavoid-js` embind (`0.5.0` latest on npm, no `emcc`/Docker locally). Scoped strictly to `/studio` and `/studio/*`.
- **`B-1391`** — Resolve `.agents/*` Prettier churn breaking local `run-prettier.mjs --check`.
- **`B-1394`** (`P-B-7`) — Resolve open Wiki Court `MAJOR_REVISION` defects (parked).

---

## 5. Verification & Restamp Rule

Always run in this exact order on touched Studio files (`restamp` updates import hashes and can shift line wrapping):

```powershell
pnpm exec prettier --write <touched-files>
node ./scripts/restamp-iconoplasm-modules.mjs
pnpm exec prettier --check <touched-and-restamped-files>
pnpm run check:stamps
pnpm exec tsc --noEmit
node --test quartz/static/iconoplasm/diagram-document.test.js quartz/static/iconoplasm/diagram-templates.test.js quartz/static/iconoplasm/pathway-core.test.js scripts/intro-maps.test.js
```
