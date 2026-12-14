# Wiki Court Shared Exemplar Library

Persistent, reusable calibration library shared across all Brinedew Wiki Court sessions.

## Layout

- `GA/`, `A/`, `FA/`, `FL/`, `B/`, `C/`, `List/`: screenshots of live external Wikipedia exemplars by quality tier.
- `ai-slop/`: screenshots of wild AI-written wiki/encyclopedia negative exemplars (e.g., Grokipedia, SVGBench).
- `metrics/`: structured JSON metric dumps from prior multi-article exemplar audits.
- `index.json`: machine-readable catalog read automatically by `.agents/skills/wiki-court/scripts/run_court.py` and passed into each Judge session.

## Policy

- Judges default to inspecting already-cached exemplars here (alongside local Brinedew pages holding `class: TARGET_CLASS`) instead of burning cycles scraping redundant pages every session.
- Judges retain full live internet access whenever verifying primary literature or filling a genuinely missing exemplar category (e.g., `FA`, `A`, or a new domain). Any new reusable exemplar saved here persists for future sessions.
- Heavy `.png` files are gitignored so they persist locally without bloating repository history; `index.json`, `README.md`, and `metrics/*.json` remain lightweight.
- After each ruling, the Court Clerk (moonlighting as IT Admin) curates any newly fetched reusable exemplars from per-slug scratch into this directory and refreshes `index.json`.
