# Verification Opinion — Conditional Acceptance: `Saturating-removal model of senescence` (`B` → `GA`)

**Decision:** **`VERDICT: PROMOTE`.**

**Date:** 2026-12-03. **Handling judge:** local agent, sitting alone. **Mode:** `verify` (no fresh external panel, no goalpost-moving).

**Procedural note.** This is the conditional-accept verification mandated by the round-2 `MINOR_REVISION` opinion at `.agents/wiki-court-rulings/saturating-removal-model-of-senescence/2026-12-03-GA-minor-revision.md`. I did not convene new counsel and did not add scope demands. I checked each of the seven closed `Essential Revisions` items against the current article, checked for new regressions, and inspected fresh Quartz renders rebuilt after the edits. The subagent runtime is unavailable, so I acted as the handling judge myself.

## 1. Checklist verification

| Item                                           | Finding                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E1` — Kramers deceleration mechanism          | **Pass.** `## The model` now attributes late-life deceleration to the flattening potential as $t \to \beta/\eta$, gives the recomputed barrier collapse (below 2 by age 90, below 1 by 100), and states that survivors' mean burden keeps rising. The heterogeneous-frailty wording is gone and no contradiction remains with the mouse ballistic-regime paragraph that follows. |
| `E2` — Unit convention                         | **Pass.** The sentence after the parameter definitions states that age $t$ in the production term is in years while the rates and integration step are per day, so $\eta t$ carries day$^{−1}$. No new equation was introduced.                                                                                                                                                  |
| `E3` — Zero-production additive-noise property | **Pass.** `## The model` now gives the stationary means 1.37 (mouse mortality) and 1.25 (human), attributed to direct evaluation of the displayed equation. This matches my own independent calculation exactly.                                                                                                                                                                 |
| `E4` — Figure 1                                | **Pass.** Fresh light render places the `removal` label on the curve at $X \approx 9$, $r \approx 0.142$. Fresh dark slider render at $age = 30$ shows a triangle marker labelled `no equilibrium` in the right panel and `no equilibrium: burden grows` in the left. No label collision remains.                                                                                |
| `E5` — `## History`                            | **Pass.** The section now opens with the Strehler–Mildvan vitality model and first-passage reliability theory, then gives one compact chronology. It no longer recites the five confound papers a fourth time. Both new citations (`sm1960`, `pyrkov2021`) exist in the reference list.                                                                                          |
| `E6` — Prose pass                              | **Pass.** `Crucially,`, `Most diagnostically,`, `sickspan`, `mouse/human`, `paracrine/two-pool`, and the tautological `TBL/9.63` gloss are gone. The referee anecdote is reduced to the substantive dual framing. Exactly two first-person-voice uses of `rather than` remain, both carrying distinct meaning; the third is inside a direct quote from Raz et al.                |
| `E7` — `p14ARF` link                           | **Pass.** The first prose occurrence is now `[[p14ARF                                                                                                                                                                                                                                                                                                                            | _p14ARF_]]`, and the Quartz build reports no broken link for it. |

## 2. Regression check

I rebuilt Quartz from the revised article and ran the render preflight. It reports 103 KaTeX blocks with zero errors, two Vega-Lite charts, one table, zero broken images, zero console errors, zero page errors, zero failed requests, and zero HTTP errors. Neither desktop (1280 px) nor mobile (390 px) has horizontal page scroll, and the slider check passed. The parameter table still overflows its scrolling container by design; that was explicitly parked as `S2` in the round-2 opinion and is not a new regression.

I re-read the revised sections for claims the edits might have disturbed. The new unit sentence describes a convention rather than asserting a new result. The zero-production sentence is labelled as direct evaluation, the same `WP:CALC` category Advocate defended in round 2, so it does not reintroduce the excluded `WP:OR` reanalysis. The History rewrite adds lineage rather than new empirical claims. No settled ADR was disturbed, and no parked `S2` item was silently promoted into a new requirement.

## 3. Verdict

All seven items pass. No new defect was introduced. The article now satisfies the `GA` cluster on the checks that mattered: scientific truthfulness, conceptual coherence, source coverage, craft, and rendering. Promotion is allowed.

VERDICT: PROMOTE

---

## Administrative docket

This section is clerical and sits below the judge's prose. No separate clerk agent was available, so the handling agent completed the minimal docket.

- **Round:** `3` | **Mode:** `verify` | **Judge verdict:** `PROMOTE` | **Residual defects:** `S0=0`, `S1=0`, `S2=3` parked (table scroll, Raz dimensional-scaling critique, 2026 heritability critiques).
- **Closed defects:** `E1`–`E7`. All ten round-1 defects and all seven round-2 defects are now closed.
- **ADRs:** `ADR1`–`ADR6` remain active and unchanged.
- **Escalation flags:** none. `CIRCUIT BREAKER` and `INTEGRAL ESCALATION` not triggered.
- **Frontmatter:** `class` advanced from `B` to `GA`; `court_status` set to `promoted`; `court_date` and `court_ruling` point to this opinion. `draft: true` left untouched.
- **Verification artifacts:** `.quartz-cache/wiki-court/saturating-removal-model-of-senescence/render_report.json` and the six screenshots, regenerated after the edits and before this opinion.
