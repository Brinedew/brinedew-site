# Judicial Opinion — Promotion Review: `Strehler–Mildvan theory` (`B` → `GA`)

**Decision:** **Denied — `VERDICT: MAJOR_REVISION`.**

**Date:** 2026-12-03. **Handling judge:** local agent, sitting alone.

**Procedural note.** The subagent runtime is unavailable, but the court's external counsels are not subagents: I ran `mode="prepare"` against the article, then both Google AI Studio counsels in parallel (Gemini 4 Neon, High thinking, Code Execution + Google Search + URL Context on). Advocate completed in 438 s with 16,766 characters; Alex completed in 613 s with 20,890 characters. Both briefs are saved verbatim. I judged them myself.

## 1. Where this article stands

This is a genuinely strong `B` article with real quantitative work: three clean Vega-Lite figures, fourteen citations, a correct derivation of the correlation geometry, and a willingness to state that a celebrated correlation lacks a fixed biological meaning. It is nowhere near AI slop. But it does not yet sit in the `GA` cluster. It has a concrete numerical error, a misattributed result, a circular null-model demonstration at the centre of its statistical argument, undisclosed original analysis presented as published evidence, and a scope that edits out half of the 1960 paper the page is named after. These are `S0` defects, and they need a structural fix plus a fresh external panel.

## 2. Independent audit of the briefs

### Advocate is right on most scope boundaries

Advocate's defences of the human-only empirical focus, the use of period tables, the delegation of reliability theory and critical-point material to canonical neighbours, and the exclusion of the supercentenarian plateau debate hold up. National life tables with roughly a million lives give far cleaner slope estimates than small laboratory cohorts, and the article's own `Estimation artefacts` section explains why. Demanding that this page absorb radiobiology, comparative gerontology, and the full Gompertz-plateau controversy would turn a theory page into four other pages. I adopt these as settled decisions below.

Advocate also concedes, correctly, that the unpublished three-era split of Dolejs's Table 1 and the 0.1-year mismatch on France (`117.8` against Dolejs's `117.7`) are real vulnerabilities. Its routine-evaluation defence of the null correlation and cohort standard-error scale check is partly right — the algebra is sound — but it does not answer Alex's conceptual objection to how the null is labelled.

### Alex's strongest hits are confirmed

**The Karin number is wrong and the result is misattributed.** I checked Karin et al. (2019) Fig. 4d directly: $\eta = 0.00135\,\mathrm{day}^{-1}\,\mathrm{yr}^{-1}$, $\beta = 0.15\,\mathrm{day}^{-1}$, giving $\beta/\eta = 111.1$ years, not the 107 years printed in `Interpretations`. Karin et al. did not derive the Strehler–Mildvan convergence interpretation; that analysis appeared in later Alon-group work. The sentence closes with `[^karin2019]`, which does not support its punchline. This is a primary-source error, not a wording nit.

**Figure 1's null model is labelled misleadingly.** The dashed "same spreads, no relation" curve is constructed by setting $\mathrm{Cov}(c_{60}, b) = 0$, which necessarily makes its correlation zero at age 60 and nonzero everywhere else. Calling it "no relation" without naming the reference age invites the exact circularity Alex describes: the demonstration shows that correlation depends on where you measure, which is the article's thesis, but the caption presents the age-60 zero as evidence against a relation rather than as a consequence of the construction. The algebra itself ($-60\sigma_b/\sqrt{\sigma_{60}^2 + 3600\sigma_b^2} = -0.858$) is correct and Advocate verified it.

**The undisclosed `WP:OR` is real.** Figure 3's three eras and the post-1985 convergence ages of 126–149 years are the article author's regressions on Dolejs's published Table 1, not Dolejs's published conclusions. Plotting them alongside peer-reviewed estimates with confidence intervals, without saying they are recomputations, crosses the line the court enforced in the sister case. Advocate did not rationalize this, and neither will I.

**The paper's own scope is missing.** The title of Strehler and Mildvan (1960) names physiologic decline and radiation. The article never mentions either, and it never mentions that compensation-effect tests exist outside humans. A reader cannot judge what the theory claimed from this page.

I reject Alex's Toyota Corollas analogy, its demand to absorb the full mortality-plateau controversy, and its claim that the entire article is a takedown. The article is a critical review, not a hit piece; its assessment is balanced and its central mathematical point survives.

## 3. Defects and required rewrites

`S0` defects must be fixed before a new external panel is empanelled. `S1` defects are bounded craft fixes that can ride with them.

### `D1` (`S0`, surgical) — Karin parameters and attribution

Replace "about 107 years for the human parameters of Karin and colleagues" with "about 111 years for the human Fig. 4d parameters of Karin and colleagues ($\beta/\eta = 0.15/0.00135$)". Remove `[^karin2019]` from the convergence-interpretation sentence and attribute that reading to the later Alon-group source that actually makes it, or state it as a direct algebraic consequence of the displayed leading-order formula without claiming Karin et al. derived it.

### `D2` (`S0`, section) — Figure 1 null model

Relabel the dashed series as "level and slope independent at age 60" rather than "no relation", and add one sentence to `Why the correlation coefficient means little`: "Independence at one reference age does not mean independence at every age: the dashed curve is zero at age 60 by construction and rises away from it, which is precisely why the reference age must be stated." Add that regressing slope on level instead of level on slope changes the implied convergence age for a given correlation, so the OLS choice is a convention rather than a fact about biology. Keep the verified $-0.858$ calculation.

### `D3` (`S0`, section) — disclose or remove the unpublished recomputation

Either drop the post-1985 `126–149` claim from Figure 2 and the prose, or label it explicitly as this article's recomputation of published data and remove it from panels that also display peer-reviewed confidence intervals. Correct `117.8` to Dolejs's printed `117.7` in `Data and figures`. Fix Figure 3's right panel: widen the x-domain to include the post-1985 convergence ages it reports, or add `"clip": true` so an out-of-range rule cannot fly off the chart; suppress the "lines meet at" label for the `1950–1984` era where slope spread is too small for a meaningful regression.

### `D4` (`S0`, section) — restore the paper's stated scope

Add a short opening subsection covering what Strehler and Mildvan actually set out to connect: linear decline in measured physiological function, radiation-induced life shortening, and the Gompertz hazard. One sentence should note that compensation-effect tests also exist in _Drosophila_, rodents, and other species, with the detailed comparative literature delegated to linked pages. Keep the human-demography focus; this is a framing correction, not a scope explosion.

### `D5` (`S1`, surgical) — broken sentences and prose cadence

Fix "The remaining −0.57 is the evidence of convergence, not a residue of it" — its pronoun has no antecedent and the sentence says the opposite of what is meant. Rewrite as: "The remaining −0.57 is evidence of convergence that survives the re-centering, not a residue of spurious correlation." Replace "0.011 a year" with "0.011 yr⁻¹". Reduce the five `rather than` constructions in the article's own voice to at most two. Paraphrase the mundane quoted phrases "95 to 100 years" and "approximately 1% per year", and add `[sic]` to "molecules energies" or paraphrase it.

### `D6` (`S1`, structural) — bullet catalogues and redundant sections

Convert `Problems with the derivation` and `Interpretations` from bold-lead bullet lists into connected prose. Fold `Assessment` into the lead or the theory section: it currently repeats the lead's verdict without adding a fact. Move `History` immediately after the opening framing paragraph so the chronology reads forward rather than backward.

### `D7` (`S1`, surgical) — cohort standard error method

State in `Data and figures` that `0.011 yr⁻¹` comes from unweighted ordinary least squares on annual log mortality rates with asymptotic Poisson variance, and note that a likelihood fit gives about `0.0086 yr⁻¹`; this is the honest range, and the tenfold contrast with national data survives either estimator.

### `D8` (`S1`, surgical) — bibliography

Correct the Gavrilov date claim: the compensation effect was introduced in the late 1970s, not 1991, and cite the primary source rather than the 2022 review secondhand. Correct the article number for `gavrilova2025` from `100004` to `4` (the DOI suffix is not the article number). Add a one-sentence acknowledgement that lower regional convergence ages were attributed by the authors to data quality, with the reader left to weigh that caveat.

VERDICT: MAJOR_REVISION

---

## Administrative docket

- **Round:** `1` | **Mode:** `prepare` + both external counsels + local judge | **Verdict:** `MAJOR_REVISION` | **Defects:** `S0=4`, `S1=4`.
- **Settled decisions (ADRs):** **ADR1** keep the human national life-table focus; **ADR2** delegate reliability theory, critical-point theory, and the mortality-plateau controversy to their canonical neighbour pages; **ADR3** period tables remain the primary corpus, with cohort caveats noted but no full demographic-method section.
- **Counsel artifacts:** `.quartz-cache/wiki-court/strehler-mildvan-theory/advocate_brief.md` (16,766 chars) and `alex_review.md` (20,890 chars).
- **Render preflight:** `status: ok`, 50 KaTeX blocks with zero errors, three Vega-Lite charts, zero console/page/HTTP errors, no horizontal scroll at 1280 px or 390 px.
- **Frontmatter:** `court_status` set to `major_revision`; `court_target` GA; `court_date` 2026-12-03; `court_ruling` points here. `class` stays `B` and `draft: true` is untouched.
