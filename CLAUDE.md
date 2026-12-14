## Cybersecurity

Use `pnpm` instead of `npm` or `yarn` for JavaScript dependency management wherever practical.

Configure pnpm with `minimumReleaseAge: 1440` so newly published package versions cannot be installed until they are at least 24 hours old.

# brinedew.bio setup notes

_For Claude Code and anyone else working on this site_

---

## what this thing is

Personal longevity research blog built with Quartz 5. This is a modern static site generator optimized for Obsidian integration, with features like graph view, backlinks, full-text search, and proper digital garden functionality.

The basic flow: write markdown in `content/`, push to `main`, and `.github/workflows/deploy-quartz.yml` builds the site with Quartz and ships it to Cloudflare Pages, which serves `brinedew.bio` and `geneguessr.brinedew.bio` directly as free static requests. Only `/api/*` and GeneGuessr `/admin*` run the public-edge Worker (B-834; the zone rules live in `cloudflare/the-only-brinedew-static-edge-policy.json`, reconciled by `scripts/reconcile-brinedew-static-edge-policy.mjs`). Never put a Worker route back on `brinedew.bio/*` or `geneguessr.brinedew.bio/*`: Workers run before the cache, so every file would become a metered request. A deploy takes about 7-9 minutes. See "the deployment pipeline" below.

## Design Context

### Users

Primary readers combine intellectually ambitious non-biologists (similar to audiences for LessWrong, Gwern, and Slate Star Codex: smart programmers, physicists, and rationalist generalists in their late teens to 20s) alongside field and organismal biologists reading across subfields.

They come here to learn non-obvious mechanisms in molecular cell biology, clonal governance, senescence/oncogenesis tradeoffs, and quantitative demography through careful reasoning. Articles must bridge both halves of that audience without talking down or dumbing anything down: never drop formulas without brick-by-brick setup for field biologists, never compress molecular mechanisms into unsetup PhD shorthand for non-biologists, and let readers follow rabbit holes without fighting the interface.

### Brand Personality

Quiet, non-commercial, nerdy.

The site should feel like an independent researcher's notebook rather than an institution or a company. The emotional target is calm concentration, trust, and intellectual companionship.

### Aesthetic Direction

Use a warm editorial digital-garden feel: warm cream in light mode, deep brown-black in dark mode, teal as the single accent, readable serif-forward typography, and restrained interface chrome. Dark mode is important, but both light and dark should feel intentional and equally usable.

The visual world should support long reading sessions and exploratory browsing. It should feel handcrafted, reflective, and serious without becoming stiff or academic.

Explicit anti-references:

- Not a startup
- Not a government lab page
- Not a designer portfolio
- Not a backend developer's default utilitarian page

### Design Principles

1. Reading comes first. Optimize typography, rhythm, contrast, and navigation for deep reading and note exploration.
2. Keep the tone independent and human. The site should feel like a personal research notebook with care behind it, not a polished funnel or institutional brochure.
3. Use teal as a precise accent, not decoration. Accent should guide attention and interaction, not dominate the page.
4. Stay quiet by default. Let the writing carry the energy; interfaces and apps can be richer, but the baseline should remain calm and low-friction.
5. Avoid generic tech aesthetics. No SaaS gradients, no corporate blues, no portfolio theatrics, and no cold default developer minimalism.
6. Never use diffusion image generators for text. Diffusion generators are appropriate only for small monochrome icons, illustrations, or vignettes; all diagram typography, labels, equations, hairlines, and annotations must be generated programmatically (e.g., HTML/CSS/SVG + local Crimson Pro rendered at 2× DPI, or Vega-Lite) with native light/dark mode support.

## how to actually use it

**Local development (PC only):**

```bash
npx quartz build    # builds static site to public/
```

**Content workflow (mobile-first):**

1. Write markdown in Obsidian on any device (phone, tablet, PC)
2. Syncthing syncs content automatically across all devices
3. When ready to publish: Git commit and push from PC
4. A push to `main` deploys by itself: the `Deploy Production (Cloudflare Pages + Worker)` workflow runs on every push (except `docs/**` and `plans/**` changes).
5. Wait for that run to finish (about 7-9 minutes, measured September 2026), then check `https://brinedew.bio/`

**Device setup:**

- **All devices**: Single shared Obsidian vault in `content/` folder
- **Mobile devices**: Full Obsidian functionality, git plugin folder ignored by Syncthing
- **PC**: Same vault plus git plugin for commits/pushes
- **Syncthing ignores**: `.git` folder, git plugin folder, and build outputs via `.stignore`

Don't overthink it. Edit anywhere, publish from PC, CI does the rest.

## file structure that matters

- `content/` - **main Obsidian vault** with all markdown content
- `content/.obsidian/` - Obsidian vault settings and plugins (shared across devices)
- `content/posts/` - blog posts with `content/post` tags
- `content/wiki/` - **flat structure** with tag-based organization
- `content/Attachments/` - images and Excalidraw drawings
- `content/Templates/` - QuickAdd templates for posts, wiki pages, proteins
- `quartz.config.yaml` - site config (theme, plugins, nav)
- `public/` - build output (ignored by git and Syncthing)

## navigation works automatically

Quartz generates navigation from your file structure:

- **New markdown files show up in navigation automatically**
- **Explorer sidebar** shows entire site structure as a tree
- **Breadcrumbs** show your current location in the hierarchy
- **Backlinks** automatically generated for pages that reference each other
- Files appear in alphabetical order by default
- Put `index.md` in folders to create section landing pages

**No manual navigation configuration needed.** Just create the markdown files and folders you want.

## styling notes

Using Quartz's default theme with custom CSS in `quartz/static/custom.css`. Dark mode is the default.

**Don't append CSS to .scss files** - it breaks the Sass compiler. Use static CSS files only.

**Custom CSS is included via Head component** - see the `custom.css` link in `quartz/components/Head.tsx`.

### Site Color System (CSS Custom Properties)

**CRITICAL: Always use CSS variables for colors** - never hardcode hex values. The site defines color variables that automatically switch between light and dark modes.

**Brand colors (from BrinedewStyle/Visual/BrinedewVisualStyleGuide.md):**

- **Accent (teal)**: `oklch(50% 0.08 185)` light, `oklch(68% 0.08 185)` dark
- **Background**: Warm cream in light mode, deep brown-black in dark
- **Text**: Rich brown in light mode, warm white in dark
- **Secondary text**: Muted brown/warm gray

**Defined CSS variables (from quartz/util/theme.ts):**

```css
--light       /* Page background */
--lightgray   /* Secondary backgrounds, input fields */
--gray        /* Borders, disabled elements */
--darkgray    /* Body text, default button/icon color */
--dark        /* Headings, emphasized text */

--highlight   /* Subtle backgrounds */
--textHighlight /* Text selection */
```

**Standard UI color patterns (from base.scss):**

- **Default text**: `color: var(--darkgray)`
- **Headings**: `color: var(--dark)`
- **Links**: `color: var(--secondary)` with `hover: var(--accent)`
- **Interactive elements (buttons)**: `color: var(--darkgray)` with `hover: var(--accent)` (`--accent` is defined in `quartz/static/custom.css`)
- **Borders**: Use `var(--gray)`
- **Backgrounds**: `var(--light)` for cards/surfaces, `var(--lightgray)` for input fields

**Where colors are defined:**

- Values: `quartz.config.yaml` (`colors.lightMode` and `colors.darkMode`)
- Variables: `quartz/util/theme.ts`; `--accent` (teal) is set in `quartz/static/custom.css`
- Style guide: `BrinedewStyle/Visual/BrinedewVisualStyleGuide.md` - authoritative source

**Testing color changes:**

1. Check both light and dark modes (toggle in top-right)
2. Verify text remains readable (contrast ratios)
3. Ensure interactive states are visible (hover, focus, disabled)
4. Confirm teal accent color appears, not blue or black

## when things break

**Site not updating?** First check the GitHub Actions tab on this repo for the `Deploy Production (Cloudflare Pages + Worker)` workflow run. Then check `docs/ICONOPLASM_PORTRAIT_DELIVERY_RUNBOOK.md` and `docs/ICONOPLASM_OPERATIONS.md` (and the "Site is broken" runbook in `AGENTS.md`) before doing anything else.

- Green checkmark = Pages + Worker deploy succeeded; changes are live on `brinedew.bio`
- Grey (cancelled) = a newer push superseded this run; not a failure
- Red X = build failed or one of the deploy steps failed; check the failing step's log
- Yellow circle = in progress or waiting in the `production-deploy` concurrency queue

**Build failing?** Check that:

- All markdown files have proper frontmatter (title and date)
- No spaces in filenames (use hyphens instead)
- No raw HTML in markdown files

**Interactive web apps disappeared?** Check if migration scripts removed embedded HTML:

- Look in `scripts/` for content conversion scripts that strip HTML
- Check git history: `git log --oneline --grep="app\|html\|frontend"`
- Embedded HTML gets nuked during static site migrations - use external JS/CSS files instead

**Excalidraw drawings showing as text links instead of images?** Current settings have PNG auto-export **disabled** but SVG export enabled. Drawings appear as embedded SVG images on the website. If you want PNG export instead:

1. Open Obsidian → Settings → Community plugins → Excalidraw
2. ✅ Enable "Auto export PNG"
3. Note: PNG files are ignored by git via `.gitignore` but SVG files are committed

**Git corruption (fatal: loose object is corrupt)?** This happens when Syncthing and Git conflict:

1. Back up your `content/` directory to a safe location
2. Delete the corrupted Website folder
3. `git clone https://github.com/Brinedew/brinedew-site.git Website`
4. Restore your content from backup
5. Verify `.stignore` file exists with `.git` and `public` entries
6. **Critical**: Never sync the `.git` folder via Syncthing again

**Merge conflicts?** The nuclear option that works:

```bash
git fetch origin
git reset --hard origin/main
```

**Everything's on fire?** Check if you accidentally committed `.obsidian/workspace.json` (which is gitignored for a reason).

## the deployment pipeline

Production is **Cloudflare Pages + Cloudflare Workers**.

- **A push to `main` deploys.** `.github/workflows/deploy-quartz.yml` runs on every push (`paths-ignore: docs/**, plans/**`). It builds Quartz, deploys the stateful Worker, the public edge Worker and Pages, then runs post-deploy acceptance. It takes about 7-9 minutes.
- **Notes deploy fast.** A push that changes only `content/` (not `content/apps/`), on top of a commit whose `Build and Test` passed (waiting up to 25 minutes for that run if it is still going), skips the repository and browser test suites but still type-checks and builds the site (`ci.yaml`, "Decide whether this change touches only notes"). Obsidian saves reach the live site in about 8 minutes instead of about 20. Don't add tests that read individual notes: they would only run on the next code change, against someone else's edit.
- **Back-to-back merges are safe.** Runs share the `production-deploy` concurrency group (`cancel-in-progress: false`). A run whose commit is no longer `main`'s head cancels itself and ends grey. Grey is not a failure (B-857).
- **Merging needs a green `build-and-test`, not an up-to-date branch.** Branch protection on `main` requires the `build-and-test` check with `strict=false` (owner decision), because a strict rule forces one extra CI run per PR, in series. `Build and Test` runs again on `main` after every merge, and the deploy's post-deploy acceptance is the second net. To change the rule: `gh api -X PATCH repos/Brinedew/brinedew-site/branches/main/protection/required_status_checks -F strict=<bool>`.
- **A merged PR's branch is deleted by GitHub** (`delete_branch_on_merge`, on since 2026-10-29, when 515 leftover branches had piled up). Remove the PR's worktree and local branch in the same turn.
- **Online D1 migrations apply on a normal push (B-847).** Mark a reviewed migration `"online": true` in `cloudflare/operation-cost-migration-plan.json`, with its `prediction` and any size `guards`. The push then applies it with `wrangler d1 migrations apply` before the Worker deploy, with the app live (`scripts/apply-online-d1-migrations.mjs`). "Online" means both the installed code and the new code work against the migrated schema: dropping objects nothing reads, adding defaulted columns, backfilling a version-checked accelerator, `CREATE INDEX IF NOT EXISTS`. The step refuses before touching anything if a pending migration is unreviewed, not online, out of order, over its guard, or if twice its prediction doesn't fit today's live headroom. Every migration ships this way; there is no paused release. A change that no single migration can make online ships as several: add the new shape, move readers and writers to it, then drop the old one. A push with a migration that isn't reviewed online fails with `MIGRATION_NOT_ONLINE` before anything changes. A migration's plan entry exists only while it is pending in production. The deploy log shows it applied (`"applied":[...]` from the online step, or `"pending":[]` on the next push), and the next change deletes the entry; the `.sql` file stays.
- **Durable Object class changes and Cron triggers** reach production only through `wrangler deploy`; a Worker version upload changes neither. The release asks `scripts/stateful-worker-deploy-mode.mjs` first and runs `wrangler deploy` instead of a version upload when the config's migration tag is ahead of the deployed one, or when the config's `[triggers] crons` differ from the schedules Cloudflare has installed (compared as sets). After the last Worker deploy the same script, run with `--verify`, fails the release if the installed triggers are not the config's. The toml owns the trigger set, so a trigger trimmed by hand is put back by the next release: change triggers in the toml and ship them (B-922).
- **Cloudflare zone settings** (Pages domains, redirect rules, Web Analytics injection) are owned by `cloudflare/the-only-brinedew-static-edge-policy.json` and its reconciler. Never change them in the dashboard.
- Never run `wrangler deploy` or `wrangler pages deploy` for production by hand.

Deeper mechanics and recovery live in `docs/ICONOPLASM_OPERATIONS.md` and `docs/ICONOPLASM_CAPACITY_AND_BACKGROUND_WORK_RUNBOOK.md`. Read them rather than trusting a summary here.

## quartz features we're using

- **Graph View** - interactive visualization of content connections
- **Full-text Search** - search across all content
- **Backlinks** - automatic cross-references between pages
- **Explorer** - hierarchical navigation sidebar
- **SPA Routing** - fast page transitions
- **Obsidian Compatibility** - handles wikilinks and basic Obsidian syntax
- **Dark Mode** - enabled by default with toggle available

All features built into Quartz, no additional plugins needed.

## interactive web apps

**How to add working frontends to static sites:**

Instead of embedding 600-line HTML/CSS/JavaScript blobs in markdown (migration scripts will strip them), use clean architecture:

1. **Minimal markdown shell** with data attributes:

```markdown
<div id="app-root" data-api-origin="https://api.example.com"></div>
```

2. **External assets** in `quartz/static/apps/appname/`:
   - `app.css` - themed styles using Quartz CSS variables
   - `app.js` - SPA-safe JavaScript with MutationObserver initialization

3. **Load globally** in `quartz/components/Head.tsx`:

```tsx
<link rel="stylesheet" href="/static/apps/appname/app.css?v=1" />
<script defer src="/static/apps/appname/app.js?v=1"></script>
```

**SPA compatibility:** Use MutationObserver to reinitialize when DOM changes:

```js
function tryInit() {
  /* initialize app */
}
tryInit() // run now
new MutationObserver(tryInit).observe(document.documentElement, { childList: true, subtree: true })
```

This survives Quartz's dynamic navigation and won't get nuked by migration scripts.

## interactive charts in notes

A ` ```vega-lite ` code block in a note becomes an interactive chart on the site, while Obsidian shows its source. Write the chart as a [Vega-Lite](https://vega.github.io/vega-lite/) spec. Sliders are `params` bound to `{"input": "range"}`. Data is a CSV in `content/Attachments/`, fetched as `/attachments/<lowercased name>`. The top-level `description` becomes the figure caption. Colour comes from the theme through mark styles (`observed`, `model`, `alt`, `guide` and their `-label` and `-point` forms, plus `label` in body-text colour for annotations on shaded areas), never hex values. Side-by-side panels (`hconcat`) stack on phones. A chart with wide row labels (an effect direction plot, a labelled dot plot) declares the room its left axis needs as `usermeta.axisAllowance` (default 78 px) and fixes the axis with `minExtent`/`maxExtent`. `quartz/static/charts/vega-charts.js` does the work, and loads the vendored Vega builds in `quartz/static/vendor/vega/` only on pages that have a chart. The first charts are in `wiki/Mortality rate models.md`. The site's Content-Security-Policy has no `unsafe-eval`, so the module runs Vega with its expression interpreter and parses CSV itself; anything else in Vega that compiles code with `Function()` fails only in production, because a local static server sends no CSP. Test a chart change against the live page (route the module to your local copy) before calling it done.

## things to not touch

- `quartz.config.yaml` core configuration (themes, plugins)
- Don't append CSS to .scss files (breaks Sass compilation)

## current wiki folder structure (flattened)

`content/wiki/` uses **flat organization with tags** instead of folder hierarchy. All 65+ wiki entries live directly in `/wiki/` root.

**Current tag taxonomy:**

- `content/wiki` - all wiki content
- `content/post` - blog posts
- `content/apps` - interactive pages
- `meta` - technical, infrastructure and maintenance pages
- `protein` tag for protein pages (AKT, p53, etc.)

**To add new wiki content:**

1. Create markdown file directly in `wiki/` folder
2. Add proper tags instead of using subfolders
3. Use QuickAdd (Ctrl+N → Wiki Page) for automated setup
4. Cross-reference with wikilinks: `[[cellular-senescence]]`

### wiki quality classes and promotion

`content/wiki/Wiki Assessment.md` is the canonical rubric for `class` (`Stub`, `Start`, `C`, `B`, `GA`, `A`, `FA`, `FL`, `List`, `NA`) and `vital_level` (`1`–`5`) tracked in `content/Content Status Base.base`. Criteria up through `B` (including archetype-matched visual/interactive standards, summary-style scope hygiene with earned hatnotes only, level-indexed baseline terms, leads written cleanly with complexity rising monotonically by roughly one broad reading level from the lead through each body section to the final section—achieved by placing simpler sections such as History earlier rather than inflating prose, without condescending baby-talk analogies or ambiguous pronoun references—checked automatically by `pnpm run lint:wiki` via System One judgments—crisp sequential prose with bibliographic clutter in `[^footnotes]`, and full-text primary sourcing with clean `> [!info]-` cropped passage callouts from OCR-parsed PDFs via `occurock` or publisher full-text HTML when cleaner, such as quotes spanning a PDF page break) may be verified mechanically and promoted by checklist. Keep reader-facing callouts clean (cropped PNG + verbatim quote + page/section/DOI) and never surface pipeline excuses (`"OCR unavailable"`), raw tool locators, meta-scaffolding (`"Editorial synthesis"`, `"Wiki adjudication:"`), or CLI names to readers; track any missing paywalled full texts in the work queue or Court review notes instead. **Never insert OCR screenshot callouts mid-page in body prose, never separate OCR screenshots from their footnote references, and never add a `|description` caption alias under an OCR screenshot**—always nest the `> [!info]-` cropped-screenshot callout (indented 4 spaces) directly inside its `[^key]:` footnote definition under `## References` using a bare `![[filename.png]]` embed followed only by the verbatim OCR text. **Multiple passage-specific excerpts from the same paper are encouraged:** when different sentences rely on distinct passages, tables, or figures from one paper, give each claim its own passage-specific footnote key (e.g., `[^harrison1987-record]` and `[^harrison1987-b6]`) with its own nested `> [!info]-` crop so clicking the footnote guides the reader straight to the relevant screenshot (`scripts/lint-wiki.mjs` deduplicates by DOI/PMID/base key when counting distinct sources). Promotions above `B` (`GA`, `A`, `FA`) MUST run the standardized `wiki-court` workflow (`D:\Coding\Website\.agents\skills\wiki-court\scripts\run_court.py` via `run_workflow` with `Args: {"article": "<Article Name>"}` as the sole required variable—never improvise bespoke per-article Court prompts). The workflow deterministically assembles the graph neighborhood, attachments, and headless Playwright render check (capturing all Vega charts, figures, tables, dark mode, and mobile) before convening isolated agents (`Advocate`, an Alex-style black-swan-hunting `Devil's Advocate`, local `Judge`, and post-ruling `Clerk & IT Admin`). **Session pacing:** run at most ONE full external AI Studio Court cycle per article per working session—after applying a `MAJOR_REVISION` rebuild and verifying `lint:wiki` + Quartz renders, park the next Court round for a future session and rotate to other high-leverage wiki maintenance rather than tunnel-visioning on one page (local `MINOR_REVISION` → `mode="verify"` checks are fine in the same session). Judges default to the persistent shared exemplar library at `.agents/wiki-court-exemplars/` instead of re-scraping external exemplars every session, and the Clerk curates newly fetched exemplars into that library while fixing any local Court script hiccups in `.agents/skills/wiki-court/scripts/`. Alongside graph factoring, provenance, Bik/Data Colada/Sholto David paper forensics, unsmoothed conflict mapping, integrated lens-backed judgment, level-indexed terms, and brick-by-brick dual-audience setup, Devil's Advocate must actively prosecute unanticipated structural, stylistic, and conceptual failures (pointless defensive hatnotes, CYA semicolon-packed academese, inline `Author (Year)` clutter, and fake `"both-sides + bolted-on adjudication"` endings).

## excalidraw integration (current setup)

**How drawings work now:**

1. Create drawings using Excalidraw plugin: `![[drawing.excalidraw]]`
2. Drawings stored as `.excalidraw.md` files in `Attachments/` folder
3. **SVG auto-export enabled**, PNG auto-export disabled
4. Both .excalidraw.md and .svg files sync via Syncthing
5. Website displays embedded SVG images (vector graphics, scalable)

**Current settings:**

- Auto-export SVG: ✅ Enabled (committed to git)
- Auto-export PNG: ❌ Disabled (ignored by git anyway)
- Folder: `Excalidraw/` (but drawings can be anywhere)

**Result:** Draw on any device, SVG versions appear on website as crisp vector graphics.

## debugging css problems properly

**Don't guess at CSS selectors based on React/TSX components** - the actual DOM might have extra wrapper divs. Always check DevTools Elements panel first.

**For click blocking issues on mobile:**

```js
// In browser console at mobile viewport, find what's actually catching clicks:
document.elementFromPoint(10, 10) // returns the topmost element at that coordinate
```

**For CSS custom property cascade issues:**

```js
// Check if attribute is set correctly:
document.documentElement.getAttribute("saved-theme")

// Check what value actually wins the cascade:
getComputedStyle(document.documentElement).getPropertyValue("--light").trim()
```

**In DevTools:**

- Elements panel → select :root → Computed tab → filter for custom property name to see which rule wins
- Layers panel (More tools → Layers) to visualize z-index stacking
- Check for `@media (prefers-color-scheme)` blocks that might override theme variables later in cascade

## current obsidian plugin setup

**Active plugins in content vault:**

- **obsidian-excalidraw-plugin** - drawing integration with SVG export
- **quickadd** - automated note creation (Ctrl+N → Post/Wiki/Protein templates)
- **obsidian-git** - PC only, ignored on mobile via Syncthing
- **dataview** - dynamic content queries
- **templater-obsidian** - advanced templating
- **tag-wrangler** - tag management tools
- **obsidian-admonition** - callout blocks
- **brinedew-pinterest-embeds** - a Pinterest pin link alone on its own line shows as the pin. Source in `obsidian/pinterest-embeds/` (copy both files into `content/.obsidian/plugins/brinedew-pinterest-embeds/`); the site does the same at build time with the `pinterest-embeds` Quartz plugin
- Plus: editing-toolbar, table-editor, multi-column-markdown, etc.

**Plugin configuration notes:**

- QuickAdd has working multi-choice setup: "Create New Note" → Post/Wiki Page/Protein Page
- Git plugin auto-pulls every 4 minutes, auto-commits after file changes
- All plugin settings sync between devices except git plugin (Syncthing ignores it)

## gemini analysis templates

Use these prompts with the `gemini -p "prompt" @file.md` command to get structural analysis of documents:

### structural analysis template

```
I am trying to improve the structure and flow of this article. The goal is to create a document that builds logically from first principles, introduces problems before solutions, and maintains consistent voice throughout. The intended audience is intelligent readers familiar with rationalist concepts who do not need dumbed-down explanations but appreciate clear progression of ideas.

What structural problems do you notice in this article? Are there issues with redundancy, flow, logical progression, or sections that feel disconnected? Does the article successfully motivate each concept before explaining it, or does it jump to solutions without properly setting up the problems? Please be specific about which sections have issues and suggest concrete improvements.
```

### voice consistency template

```
Analyze this document for voice and tone consistency. The target audience is LessWrong veterans and researchers who prefer precise, substantive content. Look for: patronizing language, inconsistent formality levels, sections that sound like different authors, unclear transitions between concepts. Point out specific examples of voice problems and suggest how to fix them.
```

## writing for intelligent readers

This site's audience pairs LessWrong-style rationalists and programmers with biologists across specialties. Write without patronizing, omitting substance, or hiding behind exclusionary shorthand:

- **Don't use condescending phrases** ("Think of it as...", "This is essentially...", "How do you...") or explain trivial common knowledge.
- **Keep jargon—earn it first:** Technical jargon is great when it names and closes a conceptual gap you already built; name-dropping unmotivated jargon instead of setting up the concept is bad nonfiction. Introduce the physical mechanism, control problem, or naive-model failure first, then stamp the exact canonical term or formula onto it.
- **Avoid CYA academese, inline citation clutter, and meta-scaffolding:** Never stack experimental setup, genotypes, controls, and rescue results into one 60-word semicolon-chained cover-your-ass sentence. Unpack complex mechanisms across sequential LessWrong-style sentences, push `Author (Year)` and journal titles into `[^footnotes]` unless attribution is conceptually needed, omit meta-headers (`"Editorial synthesis"`, `"Wiki adjudication:"`), and weave decisive judgment directly into the prose instead of presenting two "neutral" sides followed by a bolted-on referee conclusion.
- **Avoid both extremes of register skew:**
  - _Not too math-brained:_ Never drop equations without brick-by-brick construction showing the biological puzzle and why naive formulations fail (a field biologist must be able to follow why each term exists, keeping literature symbols identical across text, math, and plots, with long derivations in collapsible `> [!note]-` callouts).
  - _Not too biologist-brained:_ Never ship compressed wet-lab journal academese assuming a molecular biology PhD. Never drop molecular stoichiometry or assay nuances for brevity—chew causal steps and experimental controls thoroughly so a sharp programmer or generalist can trace what physically happens before meeting the acronym.
- **Use level-indexed precision** (see `content/wiki/Non-technical language in longevity.md` and `content/wiki/Glossary.md`) instead of vague multi-level umbrella words like bare _"aging"_ or _"damage"_ in mechanistic claims.

Wrong: "Think of it as evolution turning against itself to stop cells from competing"
Right: "Multicellular organisms suppress intra-organismal evolution through..."

**LLM-voice anti-patterns to reject on sight (2026-11-25 & 2026-11-26 wiki audits):**

- **Metronomic "Not X. It is Y." epistemic-cop kickers:** Clipping every paragraph into short SVO punches capped with _"The data support a smaller claim."_, _"It does not prove..."_, or _"Calling X by name labels it. It does not test it."_ Write with varied sentence length and causal subordination (_because_, _while_, _yet_) and trust the reader.
- **Shadow-boxing invisible chat strawmen:** Arguing against a loose claim from a daily note the reader never saw (e.g., reminding readers of a pension-economics page that _"asset ratios say nothing about the biology of aging"_, or repeating _"the future does not cause the past"_ five times in one article). State a distinction once, cleanly.
- **Cookie-cutter `## Boundary` / `## Where the claim stops` templates & leaked pipeline notes:** Never bolt a generic disclaimer section onto the end of every article, and never write reader-facing sentences like _"Four examples from the source note are not covered here; they stay as leads"_ or laundry lists of topics _"not treated here."_
- **"X and colleagues found that…" book-report paragraphs:** Lead with the mechanism, equation, or experimental test; move routine researcher names into `[^footnotes]`. (Historical discovery sections—such as Muller 1938 → McClintock 1941 → Blackburn 1978 in `telomeres.md`, or Payen → Pasteur → Buchner in Wikipedia's _Enzyme_—are the earned exception where naming the discoverer carries narrative and priority weight.)

**Encyclopedic FA voice vs. "executive-briefing / essayist" prose (2026-11-26 audits of biological FAs _Evolution_, _Enzyme_, _Virus_, _Archaea_, _Immune system_, _DNA_ and full non-biological FAs _General relativity_, _Supernova_, _Apollo 8_, _Great Fire of London_, _Song dynasty_, and _Afroyim v. Rusk_, contrasted against Brinedew's `B`-class pillars):**

Passing stylometric numbers alone does not produce Wikipedia Featured Article voice—an LLM can hit every numerical target while still sounding like a Substack summary, slide deck, or prosecutor's brief. Match real FA craft across **macro**, **meso**, and **micro** levels:

- **Macro (article architecture, lead scope, and fair framing):**
  1. _Full-article lead (3–4 paragraphs for substantial articles):_ A real FA lead is a standalone mini-article that previews every major section—definition, origin/history, core mechanism, empirical evidence or disputes, and downstream impact—not a 1–2 paragraph teaser.
  2. _Context and observables before abstract taxonomy:_ Open the body with historical background, structural preconditions, or observable phenomena (and a conceptual bridge from familiar ground, like _General relativity_ starting from Newtonian free fall or _Supernova_ classifying spectra before core-collapse physics) rather than jumping straight into a disembodied framework or burying `## History` as a compressed footnote at the bottom.
  3. _Let competing schools state their strongest concrete case:_ When evidence or interpretation is contested (like casualty estimates in _Great Fire of London_, social mobility in _Song dynasty_, or majority vs. dissent in _Afroyim v. Rusk_), give each side's exact numbers, reasoning, and primary evidence calmly before showing where they conflict, rather than summarizing opponents in a dismissive half-clause.
- **Meso (sections, paragraphs, transitions, and texture):** 4. _Section orientation bridges:_ When a major `##` section divides into `###` subsections, open it with 2–3 calm orienting sentences explaining how the parts fit together instead of stacking bare headings. 5. _Continuous 4–7 sentence paragraphs (80–180 words) with given-to-new chaining—NO `"therefore [moral]"` closers:_ Real FAs almost never end paragraphs with aphoristic bumper-sticker kickers (_"Rigid PAYG hits fiscal deadlock first."_) or didactic `"Therefore X..."` wrap-up morals (_"Favourable shifts in an ageing biomarker therefore do not ensure..."_). End on the last concrete fact, measurement, or qualification, and open the next paragraph by picking up that thread. 6. _Anchor abstractions in concrete physical, historical, and numerical texture:_ Never settle for high-level summaries when exact scales, dates, assays, or mechanisms make the phenomenon visible (e.g., _£40 carts_ and Wren's wooden scaffolding in _Great Fire of London_; _+200 °C vs. −100 °C_ and barbecue roll in _Apollo 8_; exact sample sizes, allele fractions, and clone densities in somatic genomics). 7. _Real prose over bold-lead bullet catalogs & premature summary tables:_ Reserve bullet lists for explicit `## Terminology` glossaries or formal classifications; avoid `"N patterns"` throat-clearing and avoid dropping comparison tables right under the lead before the prose introduces the concepts.
- **Micro (sentence rhythm, emphasis, and register):** 8. _Stop sprinkling mid-body `**bold buzzwords**`:_ Across Wikipedia FAs, **bold** appears only on the article title/aliases in the first sentence (and table/glossary headers). Bolded keywords every two sentences scream "AI study guide." Use plain text, `[[wikilinks]]`, or _italics_ on first use instead. 9. _Calm, ordinary English verbs and natural sentence-length variety:_ Prefer unhurried plain verbs (_is, occurs, rises, falls, remains, depends on, differs, led to, consisted of_) over punchy essayist shorthand (_hits deadlock_, _wipes out_, _flips sign_, _exposes sharp divergence_). Let sentences vary naturally between crisp 10-word statements and 25–30 word complex explanations stitched by shared nouns rather than repetitive `"therefore"` / `"consequently"` crutches. 10. _Unhurried epistemic modesty:_ State uncertainty calmly in half a clause (_"although the dominant mechanism remains unclear"_, _"is still debated"_) as part of describing the state of knowledge, rather than stopping to lecture the reader as an epistemic cop.

## current workflow (single vault)

**Working publishing workflow:**

1. Write/edit content in shared Obsidian vault (`content/`) on any device
2. Syncthing syncs vault automatically across all devices
3. Git operations happen from PC only (git plugin ignored on mobile)
4. Push commits → GitHub Actions builds and deploys via Quartz 5

**Device synchronization:**

- **All devices**: Share same `content/` vault via Syncthing
- **PC**: Git plugin active, handles commits/pushes automatically
- **Mobile**: Git plugin folder ignored, no git operations
- **Syncthing**: `.stignore` prevents git conflicts and build output sync

**Content creation workflow:**

- **PC or Mobile**: Ctrl+N → Choose Post/Wiki/Protein template
- **PC or Mobile**: Edit with full Obsidian features (tags, links, drawings)
- **PC only**: Git commits happen automatically after changes
- **All devices**: See updates via Syncthing within seconds

**Build commands (PC only):**

```bash
npx quartz build    # local build to public/
npx quartz build --serve   # build + serve locally at localhost:8080
```

## Quartz Component Architecture Patterns

**CRITICAL: Don't reinvent Quartz components with inline hacks**

When creating or modifying Quartz components, ALWAYS follow the established patterns:

### How Quartz components actually work

**External files pattern (the right way):**

- `ComponentName.tsx` - Clean JSX template with proper TypeScript types
- `styles/componentName.scss` - External SCSS file for all styling
- `scripts/componentName.inline.ts` - External TypeScript for interaction logic
- Import external files: `import style from "./styles/componentName.scss"`

**DON'T do inline hacks:**

```typescript
// WRONG - inline CSS strings
ComponentName.css = `
  .some-class { color: red; }
`

// WRONG - inline JavaScript strings
ComponentName.afterDOMLoaded = `
  document.querySelector('.thing').addEventListener('click', ...);
`
```

### Study existing components before coding

Before implementing any new component functionality, study how existing components handle it:

- **Collapsible behavior**: Check `Explorer.tsx` and `TableOfContents.tsx`
- **Grid animations**: Use `grid-template-rows: 0fr` to `1fr`, not max-height hacks
- **Mobile responsive**: Check Explorer's mobile patterns with proper breakpoint handling
- **State persistence**: Look at how Explorer saves/restores state in localStorage
- **Accessibility**: Copy ARIA patterns from existing components

### Component checklist before submitting

- [ ] External SCSS file with proper imports and variables
- [ ] External TypeScript file for interactions (no inline strings)
- [ ] Clean JSX template without inline styles/scripts
- [ ] Follows existing component patterns (Explorer, TOC, etc.)
- [ ] Uses established animation patterns (CSS Grid, not hacks)
- [ ] Proper TypeScript types and error handling
- [ ] ARIA attributes copied from similar components

### Red flags that indicate you're doing it wrong

- Writing CSS in template literal strings
- Writing JavaScript in template literal strings
- Trying to "fix" animation with `max-height` transitions
- Reinventing interaction patterns that already exist
- Not studying how similar components work first

### When you see bad patterns in the codebase

If you encounter components with inline CSS/JS (legacy code), don't copy those patterns. Always check the newest, cleanest components like Explorer and TableOfContents for the right way to structure things.

**The rule**: If Explorer or TOC doesn't do it that way, you probably shouldn't either.

## quickadd workflow automation

**Current working setup:**

- **Ctrl+N** opens multi-choice dialog: Post, Wiki Page, Protein Page
- **Post template** creates in `posts/` with `content/post` tag and draft: true
- **Wiki template** creates in `wiki/` with `content/wiki` tag
- **Protein template** creates structured protein pages with UniProt fields
- All templates use proper frontmatter with title, date, tags

**Template locations:**

- `content/Templates/Post Template.md`
- `content/Templates/Wiki Template QuickAdd.md`
- `content/Templates/Protein Template QuickAdd.md`

**QuickAdd configuration stored in:** `content/.obsidian/plugins/quickadd/data.json`

## quartz draft system patterns

**Drafts are published with a curtain.** A `draft: true` page is built and served like any other, with an "Unpublished draft" badge. The build (`renderPage.tsx`) wraps everything after the preview in `.draft-locked`, which CSS hides; the preview ends at the first top-level `---`, else at the end of the lead (first `##` after some text) or after three blocks of text, whichever comes first; headings and the date line are not text. `quartz/components/scripts/draftGate.inline.ts` asks `/api/auth/me` (only when the session-presence cookie exists) and adds `body.draft-unlocked` for the admin and Discord guild members; signed-in non-supporters get the "become a supporter" card. The curtain is soft: pages are static, so the hidden text is in the HTML source.

**Draft property vs status tags:** Use frontmatter `draft: true/false` instead of `status/published` tags. Integrates with Quartz's built-in filtering and follows static site conventions.

**Bulk content property changes:** When switching systems (tags → properties), use PowerShell scripts with regex frontmatter parsing instead of YAML libraries to avoid dependency issues.

**Content organization during migrations:** Always check for referenced files before deletion. `grep` for filenames/paths to avoid breaking image links or important data files disguised as "test" content.

**Put scripts in scripts/ folder:** Don't create PowerShell or Python scripts in the project root. Always use `scripts/` directory to keep tools organized and separate from content.

## Draft gating lives in the build and the page, never the Worker

Pages serve the HTML directly, so the Worker never sees a wiki or post page. The CTA card is rendered by the Quartz template (`DefaultFrame.tsx`), outside the `<article>`; the curtain is the build-time `.draft-locked` wrapper; the reveal is `draftGate.inline.ts`. See "quartz draft system patterns" above.

## deploy-quartz.yml: public edge worker route wiring

Every push uploads and activates a new public edge Worker version ("Deploy the compatible public edge Worker"); a version upload leaves the installed routes alone. Keep the `routes` key in `wrangler.toml` anyway: `wrangler deploy` with a config that has no `routes` key can clear the existing routes.

Every release then runs "Reassign production routes to the public edge worker" and "Reassign Iconoplasm route to the stateful worker" as final-state checks, in this order: the internal stateful worker first, the public edge worker second, the route reassignment third. Each pattern logs "Route already points at..." when it is right and is moved back to its owner when it isn't. The release's post-deploy acceptance checks the live result.

## Iconoplasm cost barriers and budget guards

- Treat Iconoplasm's Cloudflare free-plan protection as a multi-budget system, not a D1-only rule. The live admin cost cockpit at `/admin#costs` tracks D1 read/write/storage, Workers requests/CPU/log events, Durable Object requests/writes, KV reads/writes/deletes/lists/storage, Queue operations, Pages Functions, and R2 storage/Class A/Class B. Before changing hot paths, publication, or repair flows, identify which of those meters the path can burn.
- D1 row-read blowups are still one catastrophic failure mode, especially for full-inventory reads, but they are not the only budget fence.
- If you touch `workers/iconoplasm-stateful-runtime-inside-the-only-allowed-internal-worker-do-not-duplicate.js` or any worker path it calls, assume that any full-table read reachable from public or first-party traffic can bankrupt the project if it is only cached in module memory.
- Do not rely on per-isolate JS object TTL caches as a billing barrier. Cloudflare can run many isolates at once, so the same "cached" 20k-row read can multiply globally.
- Full-inventory public/runtime snapshots must use the shared versioned KV snapshot pattern keyed by a version a background job writes (the public gallery feed's published rows are keyed by the catalog dispatch watermark `iconoplasm:catalog-dispatch-watermark`, written by the quarter-hour cron) rather than raw D1 reads on cold isolate startup. Per-gene reads are one Bunny Storage read of `genes/v3/<SYMBOL>.json` per symbol, bounded by each handler's symbol limit (40 for the public gene batch).
- Batch admission (`workers/iconoplasm/batch-admission.js`, ARCHITECTURE FENCE IPD-013) is a mutation and publication barrier, not a hot-read dependency. Hot public and first-party reads must stay off it entirely. Every admin and workstation route names its D1 price (beside the route in `workers/iconoplasm/app.js`, or in `workers/iconoplasm/batch-route-prices.js` for the legacy gateway) and is let in by that price before it runs.
- Two sources, two questions. Cloudflare's GraphQL analytics answer "how close is the account to each daily wall" (the cockpit's live meters). The per-request record (`workers/lib/the-only-request-record.js`, B-1147) answers "who did what and what it cost": one log line per request (and an Analytics Engine data point once the account can enable it), with route, D1 rows read and written, a daily-rotating actor hash and the page's `?ref=` channel. Extend that record; don't build a second one. How to query it is in `docs/ICONOPLASM_CAPACITY_AND_BACKGROUND_WORK_RUNBOOK.md`.
- Do not wrap canonical indexed keys like `gene_symbol` and normalized `asset_sha256` in `upper(...)` / `lower(...)` on hot paths unless you have proved it does not destroy index use.
- If you change any Iconoplasm cost barrier, keep the cold-isolate and budget regression tests passing. `workers/iconoplasm.d1-cost-barrier.test.js` runs the real SQL and counts the rows it reads; do not weaken it just to make a change fit. A guard test proves something only while production calls the code it tests; check reachability (`scripts/report-unreachable-code.mjs`) before trusting one.
- Guard a cost by measuring it: run the code against a real D1 or Miniflare and assert rows read, rows written or requests made. Do not add tests that match source, docs or workflow text. They fail on unrelated edits and catch nothing that a measurement would miss (B-1187).
- Do not delete or neuter the Iconoplasm D1 guard tests just because they fail. They are one part of the larger cost-barrier system: the D1 tests guard catastrophic full-inventory row reads, and the batch-admission tests guard mutation and publication admission.
- If one of those tests fails, your default assumption should be "the code or guardrail drifted," not "the test is annoying." Fix the code, or replace the guard in the same change with something stricter and leave a comment explaining why.
- If a change makes you wonder whether a public route is doing an O(N) read, stop and audit before shipping. Guessing wrong here is not acceptable because this exact failure mode can take down the whole project financially.
