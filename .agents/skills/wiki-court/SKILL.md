---
name: wiki-court
description: >-
  Run the standardized hybrid adversarial three-role LLM Court (external Google
  AI Studio Advocate + Alex Devil's Advocate with live Google Search and Code
  Execution, followed by the local repo-aware Judge) for promoting any wiki
  article above B (GA, A, or FA). Always use this fixed workflow so the article
  name is the sole caller variable rather than improvising bespoke Court prompts.
---

# Standardized Wiki Promotion Court (AI Studio Counsels + Local Judge)

Evaluating an article with ad-hoc, hand-authored prompts introduces coordinator bias and prompt drift, while running Advocate and Devil's Advocate inside an offline sandbox cripples primary-paper forensics and quantitative verification. All `B -> GA`, `GA -> A`, and `A -> FA` promotion reviews MUST follow this single three-phase pipeline using `scripts/run_court.py`, where the article name is the sole caller variable.

## Architecture

1. **External Advocate (Trade-Off Defense Counsel — Google AI Studio):** NOT a hype man. Proactively hunts the same weak points, simplifications, and omissions that Devil's Advocate will likely attack, uses **Google Search + Code Execution + URL Context** to ground its arguments, and justifies concretely why "fixing" those apparent weak points would degrade the article, bloat scope, duplicate a sibling page, or be an unwise trade-off.
2. **External Alex (Devil's Advocate — Google AI Studio):** Abrasive first-principles prosecutor armed with live **Google Search** (PubPeer, retractions, replications, Bik/Sholto David forensics, omitted counter-evidence), **Code Execution** (verifying equations, units, Data Colada / GRIM stats), and **URL Context** (reading cited DOIs/pages directly), reviewing section-by-section against Wikipedia Featured Article clarity and level-indexed rigor.
3. **Internal Local Judge (Local `self` Agent with Shared Exemplar Library + Live Web + Repo Access):** Stays 100% pure and cold (never burdened with ledger schemas or clerical bookkeeping). Has full local access to `content/wiki/`, `content/Attachments/`, sibling pages, headless Quartz renders (`top`, all Vega charts, figures, tables, dark mode, slider/dropdown checks, `390px` mobile — automatically unlocking `.draft-locked` so `draft: true` pages are verified identically), and the **shared persistent exemplar library** at `.agents/wiki-court-exemplars/` (`GA/`, `FL/`, `B/`, `List/`, `ai-slop/`, `metrics/`). Defaults to calibrating against already-cached exemplars (plus local Brinedew pages already holding `class: TARGET_CLASS`) rather than burning cycles scraping fresh exemplars every session, while retaining live web access for primary-paper verification or genuinely missing exemplar tiers (saving any new reusable exemplars back into `.agents/wiki-court-exemplars/`). Hears prior precedent organically when Advocate cites settled ADRs, weighs both external briefs skeptically, and issues a free-flowing opinion ending in `VERDICT: PROMOTE`, `VERDICT: MINOR_REVISION`, or `VERDICT: MAJOR_REVISION`.
4. **Court Clerk & IT Administrator (Post-Ruling Administrative Agent — `self` + `flash` + `CLERK_OUTPUT_SCHEMA`):** Runs automatically inside `mode="judge"` and `mode="verify"` _after_ the Judge issues an opinion. Reconciles the Judge's findings against `.agents/wiki-court-rulings/<slug>/case_ledger.json`, classifies `S0`/`S1`/`S2` defects (`rounds_open`), triggers `INTEGRAL ESCALATION` / `CIRCUIT BREAKER` / `LAW OF THE CASE HOLD` flags, updates settled ADRs, and appends `## Clerk's Docket & PID Mandate` cleanly beneath the Judge's opinion without polluting the Judge's prose. Also moonlights as **Court IT Admin**: curates any newly fetched reusable exemplars from per-slug scratch into `.agents/wiki-court-exemplars/` (refreshing `index.json`) and fixes concrete script/tooling hiccups inside `.agents/skills/wiki-court/scripts/` so the next Judge session runs smoother (strictly never editing `content/` or `judge_prompt.md`).

## Definition of Done — What a "Full Court Cycle" Means

**A verdict alone NEVER finishes a full court cycle.** A full court cycle is complete ONLY after all five phases finish in order:

1. **Prepare (`mode="prepare"`)** — build render preflight and external counsel packets.
2. **External counsels (Google AI Studio via Playwright MCP)** — run Advocate and Alex in parallel and save both verbatim briefs.
3. **Local Judge + Clerk (`mode="judge"`)** — adjudicate cold, archive the ruling, stamp frontmatter, and reconcile `case_ledger.json` (including `skill_feedback_items`).
4. **Apply the Judge's ruling & suggestions into the article** — map every actionable defect (`D1`, `D2`, ...) and drop-in suggestion into actual edits inside `content/wiki/<slug>.md` (and any broken SVG/CSV/Vega-Lite asset), rebuild Quartz, run `node ./scripts/lint-wiki.mjs --metrics-only <file>` **first**, then finish with `node ./scripts/lint-wiki.mjs --jev-only <file>` plus a read-aloud edit **last** (never tweaking natural phrasing afterward to clear numeric cutoffs), and re-verify rendered light/dark/mobile screenshots with `verify_article_render.mjs` (plus `mode="verify"` on `MINOR_REVISION`, or update `class:` on `PROMOTE`). Stop before Phase 4 **only** if an `S0` defect hits the circuit breaker (`rounds_open >= 3`) or a change genuinely needs owner approval (money, taste/vision, or removing reader capability).
5. **Existing writing-skill feedback (`macro.md` / `meso.md` / `micro.md` / `intro.md`)** — review every Judge-validated `skill_feedback_items` entry from Alex or the Judge in the Clerk's Docket / `case_ledger.json`. When a criticism exposes a genuine gap or backfiring rule for that page type, tighten the exact owning section inside `C:\Users\Admin\.agents\skills\brinedew-wiki-writing\` (`macro.md`, `meso.md`, `micro.md`, or `intro.md`) in its existing voice and structure. Do not create a separate lessons file, do not copy article-specific trivia, do not duplicate existing rules, and skip rendering/tooling bugs (those go in `it_admin_actions`).

## Procedure

### Phase 1 — Prepare Self-Contained Dossier (`mode="prepare"`)

1. Ensure the latest Quartz static build exists (`node ./quartz/bootstrap-cli.mjs build -d content` inside `D:\Coding\Website`) if prose, formulas, or Vega-Lite charts changed.
2. Call `run_workflow` with:
   - `ScriptPath`: `D:\Coding\Website\.agents\skills\wiki-court\scripts\run_court.py`
   - `Args`: `{"article": "<Article Name>", "mode": "prepare"}` (optional: `"target_class": "GA" | "A" | "FA" | "FL" | "FI"`, default `"GA"`; use `"FL"` for `class: List` reference artifacts and `"FI"` for `class: Intro` guided pathway introductions)
   - `Cwd`: `D:\Coding\Website`
   - `Description`: `Prepare Wiki Court dossier for <Article Name>`
3. Never inject per-article hints or author framing. The script deterministically builds the render preflight and writes self-contained external prompt packets (inlining the article Markdown, a compact standards & forensics digest, and a neighborhood digest of outbound/inbound/unlinked wiki pages):
   - `.quartz-cache/wiki-court/<slug>/advocate_prompt_ready.md`
   - `.quartz-cache/wiki-court/<slug>/alex_prompt_ready.md`

### Phase 2 — Run Both Counsels in Parallel on Google AI Studio (Deterministic Playwright MCP)

`mode="prepare"` generates two self-contained Playwright MCP scripts (`aistudio_start.js` and `aistudio_poll.js`) from [`aistudio_mcp_template.js`](file:///D:/Coding/Website/.agents/skills/wiki-court/scripts/aistudio_mcp_template.js). Execute them via **Playwright MCP** `browser_run_code_unsafe({ filename })` — reusing the already-authenticated Playwright MCP Chrome session (never an LLM browser subagent and never a hidden headless-session `run_command` Chrome):

1. **Launch both counsels in parallel (~15s):** call `playwright` MCP `browser_run_code_unsafe` with `filename: "D:\\Coding\\.playwright-mcp\\workspace\\wiki-court\\<slug>\\aistudio_start.js"`:
   - Opens **two isolated tabs in parallel** at `https://aistudio.google.com/prompts/new_chat` (never bare `https://aistudio.google.com/`, which opens the app maker).
   - Configures exact Run Settings on **each** tab: **Gemini 4 Neon** (`gemini-4-neon`), **`High`** thinking (avoiding `Extra High`'s ~600s server-side timeout wall when all 3 tools are enabled), and **all three tools ON**: `Code execution`, `Grounding with Google Search`, and **`URL context`** (`Browse the url context`).
   - Fills the full untruncated `advocate_prompt_ready.md` and `alex_prompt_ready.md` via `.fill()` and submits both concurrently, and registers a lightweight `job.poll` handler on `context.__wikiCourtJobs`.
2. **Poll & collect verbatim Markdown in bounded ~45s slices (lightweight ~8-line script, zero MCP timeout risk):** call `playwright` MCP `browser_run_code_unsafe` with `filename: "D:\\Coding\\.playwright-mcp\\workspace\\wiki-court\\<slug>\\aistudio_poll.js"` until `status === "done"`:
   - Ignores transient mid-stream `"Model isn't available right now"` banners while the Stop button is active or output is growing, **but fails and rescues** if an error banner is still visible when streaming stops, if output is `< 1,500` chars, or if the extracted Markdown ends mid-sentence without terminal punctuation.
   - If a specific tab stalls or aborts, automatically retries **only that tab** in a fresh chat downgraded to **`Medium`**.
   - Once finished (3 consecutive idle polls = 15s stable), hovers directly over the response body → clicks triple-dots (`Open options`) → clicks **`Copy as markdown`** (captured via per-page clipboard hook — zero textbox pasting, zero modal hacks) and returns `{ advocate_markdown, alex_markdown }`.
3. Save `advocate_markdown` and `alex_markdown` directly to:
   - `D:\Coding\Website\.quartz-cache\wiki-court\<slug>\advocate_brief.md`
   - `D:\Coding\Website\.quartz-cache\wiki-court\<slug>\alex_review.md`

### Phase 3 — Convene Local Internal Judge & Close the Loop (`mode="judge"` → Apply → Skill Update)

1. Call `run_workflow` with:
   - `ScriptPath`: `D:\Coding\Website\.agents\skills\wiki-court\scripts\run_court.py`
   - `Args`: `{"article": "<Article Name>", "mode": "judge"}` (matching `"target_class"`)
   - `Cwd`: `D:\Coding\Website`
   - `Description`: `Convene local Wiki Court Judge for <Article Name>`
2. `mode="judge"` automatically archives the full ruling to `.agents/wiki-court-rulings/<slug>/<YYYY-MM-DD>-<TARGET_CLASS>-<verdict>.md` (git-tracked) AND stamps `court_status`, `court_target`, `court_date`, and `court_ruling` directly into the article's YAML frontmatter so future editors, `pnpm run lint:wiki`, and subsequent Court sessions discover past rulings automatically without relying on memory.
3. Read `.agents/wiki-court-rulings/<slug>/<YYYY-MM-DD>-<TARGET_CLASS>-<verdict>.md` (and inspect `.agents/wiki-court-rulings/<slug>/case_ledger.json`), acting strictly under the **Closed-Loop PID Convergence Protocol** (preventing Basin 1 surgical stalls, Basin 2 flip-flopping, and Basin 3 rigid round schedules). **Execute Phase 4 immediately in the same session — do not stop at the verdict:**
   - **Editor's Mandate Rule (Phase 4 — Apply Suggestions to Article):** Map every structural edit explicitly to an open defect ID (`D1`, `D2`, ...). If a defect triggers `INTEGRAL ESCALATION` (`rounds_open >= 2`), rewrite the architecture/section rather than applying another surgical tweak. Do **not** undo sections governed by active `settled_decisions` (ADRs) unless resolving a concrete primary-source error or downstream contradiction. If an `S0` defect trips the **circuit breaker** (`rounds_open >= 3`), stop looping and ask the owner for an architectural decision.
   - `VERDICT: MAJOR_REVISION` _(any `S0` defect present, regardless of round)_: structural, architectural, ontological, or severe forensic defects remain (`S2` nits suppressed) — **implement all `S0`/`S1` fixes in the article right now**, rebuild Quartz, run `pnpm run lint:wiki` and `verify_article_render.mjs` (inspecting light, dark, and mobile PNGs), then **park the fresh external Round `N+1` AI Studio re-submission for a later session** (see Session Pacing below) unless the owner explicitly asks to push straight into another panel.
   - `VERDICT: MINOR_REVISION` _(`S0 = 0`, bounded `S1`/`S2` checklist)_: core architecture, coverage, and craft are sound; apply ONLY the closed `Essential Revisions` checklist, rebuild Quartz, verify renders, and run `run_court.py` with `mode="verify"` (local Judge verification only — NO fresh AI Studio panel and NO goalpost-moving).
   - `VERDICT: PROMOTE` _(`S0 = 0, S1 = 0`, within exemplar deadband)_: update `class:` in frontmatter to `target_class` (leaving `draft:` untouched unless the user explicitly asks to publish/unpublish), then run a final Quartz build, `pnpm run lint:wiki`, `pnpm run check`, and `pnpm run test`.
4. **Phase 5 — Update Existing Writing Skills (`brinedew-wiki-writing`):** Inspect `### Writing-Skill Feedback` in the Clerk's Docket (`skill_feedback_items` in `case_ledger.json`). For each valid, generalizable gap surfaced by Alex or the Judge for that page type (excluding rejected Alex overreaches, already-covered rules, article-specific trivia, and tooling bugs), edit the owning section of `macro.md`, `meso.md`, `micro.md`, or `intro.md` directly — matching its existing distinctions and prose style rather than creating a new sidecar file.

## Session Pacing & Anti-Tunnel-Vision Rule

- **At most ONE full external AI Studio panel (`prepare` → counsels → `judge`) per article per working session.** Repeatedly cycling the same article through consecutive external Court panels in one session hits steep diminishing returns and starves the rest of the wiki.
- **Do NOT confuse "one external panel per session" with "stop at the verdict."** Always finish **Phase 4** (applying the Judge's suggestions to the article, rebuilding Quartz, checking `pnpm run lint:wiki`, and visually verifying rendered light/dark/mobile screenshots) AND **Phase 5** (tightening any genuinely missing/flawed clause in `macro.md`, `meso.md`, `micro.md`, or `intro.md`) in the same session before moving on or reporting completion. Only the _next_ fresh external AI Studio panel waits for a future session (unless the owner explicitly asks to rerun it immediately).
- Exception: a fast local `MINOR_REVISION` → `mode="verify"` check (no external AI Studio run) may be completed in the same session.

## Recorded judge failures

The judge prompt carries a binding failure case at `references/judge_prompt.md` → "Recorded judge failure — convergence bias". A fresh panel that surfaces a new `S0` forensic defect requires `MAJOR_REVISION` however many rounds have already run. Never trade the tier standard for a shorter cycle, and never let the judge edit the article it is adjudicating.
