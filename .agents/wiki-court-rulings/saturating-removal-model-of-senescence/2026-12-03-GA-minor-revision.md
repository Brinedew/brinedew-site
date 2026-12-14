# Judicial Opinion — Promotion Review, Round 2: `Saturating-removal model of senescence` (`B` → `GA`)

**Decision:** **`VERDICT: MINOR_REVISION`.** The article now sits in the `GA` cluster in scope, coverage, and overall craft. A bounded set of local defects remains — two of them substantivephysics errors that the Advocate did not answer — and every one is fixable without a new external panel.

**Date:** 2026-12-03. **Handling judge:** local agent, sitting alone.

**Procedural note.** This is a fresh round, not a re-review of the round-1 opinion. Round 1 issued `MAJOR_REVISION`; the article was rewritten; I then ran `mode="prepare"` against the revised file, regenerated both self-contained counsel packets, and ran both external counsels in parallel on Google AI Studio (Gemini 4 Neon, High thinking, Code Execution + Grounding with Google Search + URL Context on both). Advocate completed in 255 s with 16,188 characters; Alex completed in 505 s with 21,118 characters. The subagent runtime is broken in this session, so I exercised the court's stated fallback and judged those fresh briefs myself. I also verified Alex's two load-bearing numerical claims myself rather than taking his Code Execution output on trust.

---

## 1. Where the round-1 mandate stands

The ten `D` defects from the binding round-1 opinion are closed. I re-checked them against the revised article and against a fresh Quartz build: the reflecting wall, initial condition, units table, Kramers potential, Fokker–Planck mouse reconciliation, hazard-scale Figure 2, corrected doubling times, Figure 1 collision handling, Burd/Hall/Grosse confounds, the Kowald bystander term, Fig. 4d parameters, the 2021–2026 literature, and the removal of the `P = 0.19` `WP:OR` reanalysis and both mangled quotations are all present. The five settled ADRs are undisturbed. I am not reopening them.

## 2. Independent audit of the two fresh briefs

### Advocate is right about the scope choices, and it documents them well

Advocate's six defenses hold up on the questions the court actually has to decide. The article's decision to define the model before giving its history is sound for a page whose subject is one four-parameter stochastic differential equation; the historical grounding already lives in the three-paragraph lead. Its refusal to dump Karin et al.'s sixteen-model BIC matrix, Kowald et al.'s two-compartment ODEs, or the derivations of the linked Strehler–Mildvan and critical-point pages is correct graph factoring, and ADR2 settled that question. Its exclusion of unreviewed 2025–2026 bioRxiv preprints is the right stability call. Its point that the retained numerical values are zero-degree-of-freedom evaluations of an equation printed on the page, not a discretionary reanalysis of empirical data, correctly distinguishes `WP:CALC` from the rejected `WP:OR`. Its in-text author attribution is justified by a real epistemic pattern: every positive extension comes from one laboratory's program, while the main competing fit comes from an independent group. Advocate verified the primary figures with Code Execution and reported them precisely.

Advocate's verification is useful, but it is an advocate's brief. It did not engage the two quantitative objections that matter, and it did not notice the craft defects Alex found.

### Alex is right about three defects that Advocate left untouched

**The zero-production artifact is real.** I reproduced it independently. For the mouse mortality fit ($\beta = 0.15$, $\kappa = 0.5$, $\varepsilon = 0.16\,\mathrm{day}^{-1}$), the stationary distribution of the reflected additive-noise process with production switched off has mean $X = 1.373$. For the human Fig. 4d parameters it is $X = 1.245$, and for the mouse reporter fit it is $X = 0.950$. The article tells readers that $X = 1$ is the mean burden in young adult mice and that $X(0) = 0$, but it never says that the reported noise intensity alone, with no age-dependent production, equilibrates the burden above that normalization. A quantitative reader will find this. The article does not need to become a critique of the model, but it must state the property.

**The Kramers deceleration sentence is wrong about the model's own dynamics.** The article says late-life deceleration happens "because high-burden individuals die off while survivors remain near the lower well." I recomputed the barrier height $\Delta U / \varepsilon$ from the potential printed on the page at Karin et al.'s human parameters: it falls from 6.51 at age 60 to 3.44 at 80, 1.98 at 90, and 0.66 at 100. There is no high barrier left at those ages, so survivors cannot be sitting in a lower well behind it. The sentence imports a heterogeneous-frailty explanation into a homogeneous Markov diffusion, where it does not apply. The correct account is that the potential flattens as $t$ approaches $\beta/\eta$, so escape stops being activated barrier crossing and becomes drift; the article's own mouse paragraph already says exactly that. This is a factual error in the mechanism, and it is `S1` because the surrounding derivation and the Fokker–Planck reconciliation are sound.

**The flagship equation has an unstated unit convention.** The article defines $\eta$ in per day per year and $\beta$ and $\varepsilon$ in per day while writing one time variable $t$. A reader who integrates the equation literally with a single unit gets runaway in days rather than months. Karin et al.'s published notation has the same elision, but an explanatory article owes the reader the convention. This is a one-sentence fix.

**Figure 1 still has a placement bug.** In the fresh 1280 px light render, the `removal` label sits at $r = 0.03$ in empty space while the removal curve at $X = 9$ is at $r = 0.142$. Alex is right about this. The other round-1 collisions are fixed, so this is local. The right-panel marker vanishes past the 21.4-month runaway; the `no equilibrium: burden grows` label does appear there, so the panel is not blank, but a persistent marker would be better. I treat this as one bounded `S1` figure fix.

### Where Alex overreaches, I reject the demand

Alex's opening demand — throw out the senescence frame and rename the article around a congested M/M/1 queue — is foreclosed by ADR1 and is wrong on the merits: the article's title is the canonical bibliographic entry point, and the tollbooth analogy is a teaching device, not encyclopedic content. The demand to cover negligible senescence, semelparous collapse, NK/CD8 clearance biology, clinical senolytic trial failures, and the full Shenhar methodological controversy would turn a model page into four other articles; ADR2 and Advocate's canonical-neighbor argument settle those boundaries. The dimensional-analysis critique of Raz et al.'s seven orders of magnitude is clever and may be right, but it is a critique of a cited paper's framing, not an error in what this article says about that paper; I park it as an `S2` for an `A`-tier review. The claim that the old-mouse confidence interval "crosses zero" is not a contradiction of the article, which only says the interval spans values near zero.

The prose complaints have more merit. Eight uses of `rather than` in the article's own voice, `Crucially,`, `Most diagnostically,`, the undefined `sickspan`, the tautological `X = TBL/9.63` gloss, and the 63-word referee-anecdote sentence are real GA craft defects. `## History` recites Kowald, Omori, Grosse, Hall, and Raz a fourth time after the lead, the tests, and the assessment; it needs a genuine intellectual lineage rather than a chronological index. These are bounded rewrites, not a structural rebuild.

## 3. Verdict and essential revisions

The core architecture, coverage, source base, and rendering are sound. The remaining defects are local, closed, and verifiable without a fresh external panel. Apply **only** the following checklist, rebuild Quartz, and return through `mode="verify"`.

1. **Correct the Kramers deceleration mechanism.** Replace the clause "with deceleration at advanced ages because high-burden individuals die off while survivors remain near the lower well" with: "—with deceleration at advanced ages because the potential flattens as $t$ approaches $\beta/\eta$, so escape shifts from activated barrier crossing to drift; the barrier height $\Delta U/\varepsilon$ falls below 2 by age 90 and below 1 by age 100 under the human parameters, and survivors' mean burden keeps rising rather than staying near the lower well.[^karin2019]" Keep the rest of the paragraph.

2. **State the unit convention explicitly.** After the sentence defining $\eta$, $\beta$, $\kappa$, and $\varepsilon$, add: "Age $t$ in the production term is measured in years, whereas the integration time step and the rates $\beta$ and $\varepsilon$ are per day; the product $\eta t$ therefore carries units of day$^{−1}$, and an explanatory rewrite that uses a single time variable must insert the corresponding 1/365 factor." This is a clarification, not a new claim.

3. **Add the zero-production property.** At the end of `## The model`, add one sentence: "Because the noise is additive rather than proportional to $X$, the reflecting wall alone produces a nonzero equilibrium burden even when production is set to zero: the stationary mean is about 1.37 in the mouse mortality fit and 1.25 in the human fit, both above the $X = 1$ young-adult normalization." Attribute the calculation as a direct evaluation of the displayed SDE.

4. **Fix Figure 1's `removal` label** by moving it onto the curve, for example `"x": 9, "r": 0.142, "t": "removal"`, and keep a visible marker past runaway by replacing the right-panel `datum.p < beta` point filter with a two-layer treatment that retains the triangle-up indicator already defined for $X^* > 18$.

5. **Rewrite `## History`** so it contributes facts the earlier sections do not: connect the 1960 Strehler–Mildvan vitality model and first-passage reliability theory to Karin and Alon's 2019 synthesis, then give the 2009–2026 chronology in one compact paragraph. Do not recite the five confound papers a fourth time.

6. **Prose pass.** Reduce `rather than` to at most two occurrences in the article's own voice; delete `Crucially,` and `Most diagnostically,`; replace `sickspan` with `late-life morbidity` or define it at first use; replace `mouse/human survival fits` with `mouse and human survival fits` and `paracrine/two-pool model` with `two-pool bystander model`; replace the `X = TBL/9.63` parenthetical with "normalized by dividing raw total-body luminescence by 9.63, the mean young-adult value"; and shorten the referee-anecdote sentence to the substantive dual framing.

7. **Link `p14ARF`** on its first prose occurrence to the existing `[[p14ARF]]` page.

Parked `S2` items for a later `A`-tier review, not conditions here: the Raz et al. dimensional-scaling critique, the Kowald–Kirkwood 2021 senolytic-compression paper, and the 2026 challenges to Shenhar et al.'s heritability estimate.

VERDICT: MINOR_REVISION

---

## Administrative docket

This section is clerical and sits below the judge's prose. No separate clerk agent was available in this session, so the handling agent completed the minimal docket.

- **Round:** `2` | **Mode:** fresh `prepare` + both external counsels + local judge | **Judge verdict:** `MINOR_REVISION` | **Residual defects:** `S0=0`, `S1=5`, `S2=3` parked.
- **Counsel artifacts:** `.quartz-cache/wiki-court/saturating-removal-model-of-senescence/advocate_brief.md` (16,188 chars) and `alex_review.md` (21,118 chars), both saved verbatim before this opinion.
- **Judge's independent checks:** stationary means recomputed by numerical integration of the displayed SDE (1.373 / 1.245 / 0.950); barrier heights recomputed from the printed potential (6.51 / 3.44 / 1.98 / 0.66 at ages 60 / 80 / 90 / 100). Script: `D:\Coding\artifacts\wiki-court-20261203\check_physics.py`.
- **ADRs:** `ADR1`–`ADR5` remain active and unchanged. ADR1 was applied to reject Alex's title demand; ADR2 was applied to reject the scope-expansion demands.
- **Escalation flags:** none. `INTEGRAL ESCALATION` not triggered; `CIRCUIT BREAKER` not triggered; `LAW OF THE CASE HOLD` applied to Alex's title and scope demands only.
- **Frontmatter:** `court_status` set to `minor_revision`; `court_target` stays `GA`; `court_date` and `court_ruling` point to this opinion. `class` stays `B` until `mode="verify"` passes. `draft: true` untouched.
