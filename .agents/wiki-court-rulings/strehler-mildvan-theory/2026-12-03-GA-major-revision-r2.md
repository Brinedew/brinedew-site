# Judicial Opinion — Promotion Review, Round 2 (corrected): `Strehler–Mildvan theory` (`B` → `GA`)

**Decision:** **`VERDICT: MAJOR_REVISION`.**

**Date:** 2026-12-03. **Handling judge:** local agent, sitting alone.

**Correction notice.** This opinion supersedes `2026-12-03-GA-minor-revision.md`, which was issued earlier the same day and then withdrawn. The withdrawn opinion treated new `S0` forensic findings from a fresh external panel as a bounded `S1` checklist because the cycle was already long. That was a failure of judgment, now recorded in `references/judge_prompt.md` under "Recorded judge failure — convergence bias". The verdict below is the one the evidence required when the fresh panel closed.

## 1. State at judgment

Round 1 issued `MAJOR_REVISION` with eight defects. Those eight were fixed, Quartz was rebuilt, `mode="prepare"` regenerated the dossier, and a fresh pair of Google AI Studio counsels ran in parallel (Advocate 19,701 chars in 257 s; Alex 22,233 chars in 335 s). Both briefs are saved verbatim. I judged them myself because the subagent runtime is unavailable. The judgment is made against the article as it stood when the fresh panel finished, before any post-opinion edits.

## 2. The eight round-1 defects are closed

I verified the corrected Karin ratio (111.1 years), the relabelled Figure 1 null with its reference-age caveat, the disclosed recomputation and corrected France value, the restored scope section, the prose and citation fixes, and the cohort standard-error disclosure. ADR1–ADR3 remain active and the fresh Advocate cited them under Law of the Case.

## 3. New `S0` defects from the fresh panel

**`D9` — source misrepresentation.** The article described Gavrilova and Gavrilov (2025) as finding 96 years "in Europe, North America and Oceania" and attributed lower regional values to "age misreporting". I opened the paper at PMC12721371. It states verbatim that "Countries of Oceania were excluded from the analysis due to their small populations"; the 96.22-year group is Europe, Northern America, Australia and New Zealand; the paper offers two hypotheses (lower data quality or less favourable living conditions) and never mentions age misreporting; and it reports Eastern and South-Eastern Asia at 98.86 years, which the article omitted. This is a primary-source error, not a framing dispute.

**`D10` — unpublished derivation presented as established science.** `Interpretations` carried a full saturating-removal derivation with parameter ratios and claims about how $\beta$ and $\varepsilon$ move the convergence point. Karin et al. never analysed the Strehler–Mildvan correlation, and the fresh Devil's Advocate reproduced the adiabatic first-passage calculation showing that varying $\beta$ changes the fitted slope by about 29% rather than shifting lines in parallel, and that the logarithmic barrier shifts the $\varepsilon$-driven convergence to about 101 years rather than 111. An encyclopedia must not publish the editor's own wrong derivation as a third interpretation.

**`D11` — misleading figures.** Figure 2 encoded no visual distinction between published estimates and the article's recomputed era values; `group` existed only in a hover tooltip, so identical circles laundered in-house numbers into a forest of published results. Figure 3 generated trajectories with `sequence(30, 141, 5)` on an axis reaching 155, so lines stopped before the convergence ages its caption named; the shaded rectangle and trajectory layer declared conflicting x-domains; and the weak-regression filter applied only to the text label, not to the regression line or convergence rule.

## 4. `S1` defects from the fresh panel

`F4` "tenfold" versus "hundredfold"; `F7` the lead's "circular" characterisation and "three empirical features"; `F8` ADR3's unwritten cohort caveat; `F9` the garbled parameter count $(K, b, B)$; `F10` self-referential "this article" phrasing, the `X, not Y` cadence, quote splices, and code font around ordinary numbers.

I reject the fresh Devil's Advocate's demands to delete the Scope section, add Moorad (2025), absorb the Medawar–Williams literature and experimental gerontology, or rewrite the article as a broad history of biogerontology. ADR1 and ADR2 settled those boundaries and neither fresh counsel produced a primary-source contradiction that would reopen them.

## 5. Required action

Fix `D9`, `D10`, and `D11` at section level with verbatim rewrites, apply the bounded `S1` list, rebuild Quartz, then repeat Phases 1–3 with a fresh external panel. Do not run `mode="verify"`: verification is only for a `MINOR_REVISION` with zero `S0` defects.

VERDICT: MAJOR_REVISION

---

## Administrative docket

- **Round:** `2` | **Mode:** fresh `prepare` + both external counsels + local judge | **Verdict:** `MAJOR_REVISION` | **Defects:** `S0=3`, `S1=5`.
- **Superseded opinion:** `2026-12-03-GA-minor-revision.md` (withdrawn; convergence bias).
- **ADRs:** `ADR1`–`ADR3` active and unchanged.
- **Judge's independent check:** PMC12721371, read directly for the Oceania exclusion, the two hypotheses, and the East/SE Asia value.
- **Frontmatter:** `court_status` set to `major_revision`; `court_ruling` points here. `class` stays `B`, `draft: true` untouched.
