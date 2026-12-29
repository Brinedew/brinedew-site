# Chief Editor & Judge Ruling — `Four-parameter logistic model` (`B` → `GA`)

**Target:** [Four-parameter logistic model.md](file:///D:/Coding/Website/content/wiki/Four-parameter%20logistic%20model.md) (`class: B`, `vital_level: 4`, 3,893 body words, 29 footnotes, 14 bullets / 7 bold-lead items, 4 tables, 3 Vega-Lite figures, 1 SigCurve hero PNG)
**Final line:** `VERDICT: MAJOR_REVISION`

---

## Executive Assessment

This article has the skeleton of a genuinely strong quantitative reference page, and it is nowhere near the Grokipedia AI-slop cluster. Unlike the wild AI-slop baseline, its core `drc::ryegrass` parameter estimates are real and reproducible to three decimal places, its cross-software parameter table solves a genuine bench-level failure mode, and spotting the published negative-cooperativity error in Fallahi-Sichani et al. (2013) is sharp scientific auditing.

Nevertheless, **it fails promotion to `GA` — cleanly and decisively.** Not because of cosmetic nitpicks, and not because it omits niche statistical subfields, but because it still carries multiple **substantive mathematical, ontological, historical, and visual defects** that a `GA` reference page cannot ship with:

1. **An ontological mistake in sentence one** (conflating the *log-logistic* dose-response curve `LL.4` with the *linear-axis* logistic model `L.4`, omitting any disambiguation for Barton & Lord's 1981 4PL Item Response Theory model, and hardcoding descending curves while omitting ascending curves in both the zero-dose claim and Figure 1).
2. **A genuine quantitative error in inverse calibration** (`y = 0.50 cm` sits only `0.0185 cm` above the fitted floor `A = 0.481 cm`, yet the text treats the infinitesimal derivative `1/(|B|p(1-p)) = 132.6%` as the error from a finite `0.073 cm` shift that actually drops below `A`!).
3. **Corrupted hardcoded residuals in Figure 2** (`1.88 mM` shifted `−0.027 cm`, `7.5 mM` shifted `+0.029 cm`, giving `RSS = 5.417` vs. `5.400`/`5.401` and nonzero residual sum `+0.007`).
4. **An uncited, notation-broken thermodynamic rebuttal** of Fallahi-Sichani et al. (2013) that writes macroscopic sequential Adair notation (`K_2 > K_1`) while plugging in the *microscopic* intrinsic-site formula `2/(1 + √(k₂/k₁))`.
5. **A ten-year historical misdating** (`drc` published in **2005** in *JSS* 12(5), not 2015), a misattributed Verhulst coinage (*logistique* was coined in **1845**, not 1838), an uncited Clark/Gaddum claim, and a chronological `.bib`-dump paragraph masquerading as history.
6. **A house-wiki biological slip** implying `[[senolytics]]` are tested on dividing cells (*"anticancer compounds and [[senolytics]] tested on proliferating lines"* — senescent cells do not divide; proliferating lines are non-senescent counter-screen/bystander controls).
7. **Severe rendered visual defects caught only by opening Quartz screenshots** — defects that *neither* external counsel saw:
   - **Table 2 and Table 3 clip entire rightmost columns off-screen on a 1280px desktop** (Table 2: `scrollWidth 741 > 630`, slicing off the entire slope-sign column; Table 3: `scrollWidth 863 > 630`, slicing off both `AICc` and `Comparison vs. OLS 4PL`).
   - **Table 1 renders double norm bars `‖B‖` instead of absolute value `|B|`** because Markdown-escaped `\|B\|` leaked into KaTeX.
   - **Figure 3's `min at p = 0.5: 1.34%` label collides directly with the `0.5` x-axis tick** in both light and dark mode.
   - **Figure 1 displays `rel x50 = 0.00`** on a logarithmic axis when slid to `log10(C) = -2, g = 3` (true value `0.00407`), collides three labels directly onto curves, and omits the inflection-point marker `x_infl = C(1/g)^(1/B)`.
   - **The lead PNG** (`four-pl-ryegrass-sigcurve.png`) plots on a **linear** x-axis (`0–40 mM`, leaving 25% empty space past `30 mM` while crushing `0–3.75 mM`) yet labels the marker at `(3.06 mM, 4.14 cm)` as *"the relative inflection concentration"* — both invented chimera jargon and visually wrong on a linear plot (the linear-axis inflection sits at `2.42 mM, 5.36 cm`).

8. **Tonal whiplash and pop-science baby-talk** (`"slope number"`, `"plant acid"`, `"color signal"`, `"continuous blood-test assays"`, `"when one bend is sharper than the other"`) colliding abruptly with `Box–Cox TBS`, `RSDR`, and profile-likelihood intervals.

This article sits solidly at **`class: B`**: quantitatively ambitious, structurally repairable, far stronger than AI slop, and clearly below `GA`.

---

## Calibration Against Exemplar Clusters

### 1. Local Brinedew `GA` & Wikipedia `GA`/`FA` Cluster
- **Local Brinedew `GA`:** [saturating-removal-model-of-senescence.md](file:///D:/Coding/Website/content/wiki/saturating-removal-model-of-senescence.md) (3,273 words, **0 bullets**, **0 bold-lead items**, 1 clean table, 2 Vega-Lite figures). Its voice is calm, exact, and authoritative from sentence one: every equation arrives only after the biological entity is named, primary claims are verified and pushed back on with surgical precision (no uncited algebra, no coined phrases), history reads as causal intellectual narrative rather than a date list, and tables fit cleanly inside the column.
- **Wikipedia `GA`/`FA` exemplars inspected** (`D:\Coding\Website\.agents\wiki-court-exemplars\GA\`):
  - `ga_Enzyme_kinetics_top.png` (FA): immediate plain-language definition with real scientific nouns, crisp single lead visual, zero baby-talk, zero bullet catalogs.
  - `ga_Maximum_spacing_estimation_top.png` & `ga_Maximum_spacing_estimation_fig.png` (GA): worked mathematical example paired with a compact, unclipped table and clean figure; explanatory prose flows seamlessly around the table.
  - `ga_Theil_Sen_estimator_fig.png` (GA): models exact scope discipline right at line 1 via a disambiguation hatnote (*"For broader coverage of this topic, see Robust regression."*), paired with a clean regression plot showing ground truth vs. OLS vs. robust fit.
  - `ga_Hidden_Markov_model_clean_fig.png` (GA): clean self-contained diagram with a clear visual legend and accessible running example.

**Where the candidate lands:** It resembles `ga_Maximum_spacing_estimation` in intent (pairing formal equations with a worked empirical benchmark), yet falls short of every single `GA`/`FA` exemplar in **definitional precision** (no hatnote/disambiguation, `LL.4` vs `L.4` conflation), **narrative prose cohesion** (14 bullets / 7 bold-lead mini-theses, `.bib`-dump History, abrupt register shifts), and **visual craftsmanship** (two clipped tables, colliding labels, `rel x50 = 0.00`, `‖B‖` norm-bar bug, mismatched linear-axis inflection caption).

### 2. Wikipedia `B` Cluster
- **Inspected** (`D:\Coding\Website\.agents\wiki-court-exemplars\B\`):
  - `b_Michaelis_Menten_clean_top.png`: solid core equations and plots, uneven pedagogical pacing (jumps straight into the historical misnomer of the "Michaelis–Menten plot").
  - `b_Lotka_Volterra_clean_top.png`: explicit disambiguation hatnote (better than our candidate!), classic bulleted variable-glossary tic under the equations.
  - `b_Hodgkin_Huxley_model_fig.png`: solid quantitative body marred by an uncited mathematical section (the exact same class of flaw as our candidate's uncited thermodynamic rebuttal of Fallahi-Sichani 2013 and uncited Clark/Gaddum sentence).

**Where the candidate lands:** Squarely inside the upper half of `B`. Its quantitative verification beats typical Wikipedia `B` math sections, its cross-software convention table is genuinely great, and its Vega-Lite ambition outstrips static `B` plots — yet its uncited counter-derivation, misdated history, clipped tables, and tonal swings keep it pinned in `B`.

### 3. Wild AI-Slop Cluster
- **Inspected** (`D:\Coding\Website\.agents\wiki-court-exemplars\ai-slop\`):
  - `ai_grok_gompertz_top.png` & `ai_grok_gompertz_mid.png` (5,494 words, 0 tables, 0 figures, 55 bullets, leaked raw LaTeX `$ y(t) = ... $`).
  - `ai_grok_logistic_map_top.png` (leaked raw LaTeX, dense hype framing).
  - *(Note: `ai_grok_michaelis_top.png` is an unwritten 404 stub in the cache — flagged under Tool/Environment Hiccups below.)*

**Where the candidate lands:** Clear miles above AI slop. KaTeX renders cleanly (301 nodes, 0 `.katex-error`), data and fits are genuinely computed rather than fabricated, and prose avoids Grokipedia's 55–248-bullet walls and raw LaTeX leakage. The only faint AI-slop fingerprints remaining are `"Three quantitative patterns stand out in that comparison:"`, the three bold-lead mini-thesis bullets right beneath it, and the `.bib`-dump History paragraph.

---

## Independent Audit of Both Counsels

Neither brief was reliable end-to-end. Here is where each got it right — and where each misled or missed:

### Advocate — strong defenses vs. indefensible rationalizations
- **Right:** Defending `drc::ryegrass` as reproducible `WP:CALC` benchmarking rather than `WP:OR` is correct; having a standardized, 24-point public dataset beats pulling an opaque plate-reader sheet out of nowhere. Defending `hTERT` staying unlinked inside the cell-line reagent name (`hTERT-immortalized RPE`) is also correct — jumping to [telomerase-tert.md](file:///D:/Coding/Website/content/wiki/telomerase-tert.md) (`class: C`, protein card) adds zero value to understanding `GR50`. And Advocate rightly pushes back against expanding into a full binomial-GLM / Weibull / Richards / hierarchical-MCMC manual.
- **Wrong / evasive:**
  - Dismissing the `y = 0.50 cm` pole blunder and Figure 2's corrupted hardcoded residuals as *"trivial copyedits"* is classic defense-attorney minimization. Misapplying a tangent derivative across a `1/p` pole where `Δp/p = 3.94` — and hardcoding residuals that fail to sum to zero and contradict your own table's RSS — are `S0` quantitative integrity failures.
  - Missed the **microscopic-vs-macroscopic Adair error** in the Fallahi-Sichani rebuttal (re-attaching `[^weiss1997]` alone does *not* fix a false formula for macroscopic `K_1, K_2`!).
  - Completely missed the **10-year `drc` misdating (2015 vs. 2005)** and Verhulst's 1845 coinage.
  - Defended `"[[senolytics]] tested on proliferating lines"` by silently inventing the missing noun ("proliferating *nonsenescent control* populations") that the article itself never wrote.
  - Claimed adding a paragraph on ICH M10 (2022) or Morrison/Cheng–Prusoff would turn the entry into a textbook. Nonsense — three crisp sentences on each solve real practitioner pitfalls without bloating scope.
  - Completely blind to the rendered Quartz failures (clipped Tables 2 & 3, `‖B‖` norm bars, Figure 3 tick collision, Figure 1 `rel x50 = 0.00`, and linear-vs-log inflection mismatch).

### Alex (Devil's Advocate) — sharp hits vs. overreaches
- **Right:** Alex nailed every major forensic catch we independently verified: `LL.4` vs `L.4` and IRT 4PL disambiguation; ascending curves (`B < 0`) and Figure 1's `[0.4, 5.0]` lock; the `y = 0.50 cm` pole blunder (confirmed: `y − A = 0.0185 cm`, `Δy = 0.0731 cm`, downward shift drops below `A`, upward shift gives `−41.7%`); Figure 2's corrupted residuals (confirmed: `-0.027 cm` at `1.88 mM`, `+0.029 cm` at `7.5 mM`, `RSS = 5.417`, sum `+0.007`); the microscopic-vs-macroscopic Adair constant error (confirmed via SymPy: `K_2/K_1 = 4` gives `n_H = 1` under `4/(2 + √(K_2/K_1))`, `2/3` under the article's formula!); `AICc` constant-dropped convention (`-22.46` vs. full Gaussian `+45.65` matching R); `drc` misdated 2015 instead of 2005; Verhulst 1838 vs. 1845 (p. 38); ICH M10 / FDA 2018 omission; `[[senolytics]]` phrasing error; and the baby-talk prose (`"slope number"`, `"plant acid"`, `"color signal"`, `"continuous blood-test assays"`).
- **Overreaches / errors:**
  - Calling `drc::ryegrass` *"streetlight-effect laziness"* goes too far. Using `ryegrass` for the nonlinear regression table (OLS vs 3PL vs 5PL vs TBS vs `1/y²`) is *good* reproducible science — the mistake is pretending ryegrass root length is an ELISA when demonstrating inverse-calibration LLOQ/ULOQ!
  - *"You spend paragraphs explaining Black–Leff operational efficacy τ"* exaggerates: Black–Leff gets exactly **one** three-sentence paragraph.
  - Slightly overstated `hTERT` unlinking (Advocate is right here: reagent-name overlinking to a protein-card stub hurts readability).
  - Also missed the **rendered Quartz disasters** that only local inspection caught: clipped Tables 2 & 3, KaTeX `‖B‖` norm bars, Figure 3 tick collision, and the **linear-axis** mismatch of the hero PNG's open circle (`3.06 mM` vs. true linear inflection `2.42 mM`).
  - Overstates Table 1 rounding (`81^(1/2.9822) = 4.365` vs `81^(1/2.98) = 4.370`) — that's minor rounding consistency (`4.37` matches the displayed `2.98`, or display `2.982`!), not a major scandal.

---

## Independent Verification Ledger

Verified locally with Python/SymPy and live web search:
- **OLS 4PL on Figure 2 data** (`n = 24`): `A = 0.48146 ± 0.20953`, `D = 7.79311 ± 0.18976`, `C = 3.05782 ± 0.18585`, `B = 2.98191 ± 0.45840`, `RSS = 5.40122`, `R² = 0.97825`, LOF `F(3, 17) = 0.241, p = 0.866`. Matches R `drc::LL.4()` (`0.48141, 7.79296, 3.05795, 2.98222`). *(Minor precision note: rounding the input `y` values in Figure 2 shifts `RSS` by `+0.001`, from `5.400` to `5.401`.)*
- **Figure 2 hardcoded residuals:** True residuals sum to `−2 × 10⁻⁸`; hardcoded `r` values sum to `+0.007` with `RSS = 5.417`. At `1.88 mM`, true `[+0.467, +0.046, −0.482]` vs. hardcoded `[+0.440, +0.019, −0.509]` (`diff = −0.027 cm`, implying `ŷ = 6.431` instead of `6.405`). At `7.5 mM`, true `[+0.235, −0.096, +0.104]` vs. hardcoded `[+0.264, −0.066, +0.134]` (`diff = +0.029 cm`, implying `ŷ = 0.923` instead of `0.953`).
- **`AICc` convention:** Constant-dropped `n ln(RSS/n) + 2k + 2k(k+1)/(n−k−1)` gives `−22.46, −20.79, −19.41`; standard full Gaussian log-likelihood `n(ln(2π RSS/n) + 1) + 2k + 2k(k+1)/(n−k−1)` (matching R `AIC()` / `drc` / `MuMIn`) gives **`+45.65, +47.32, +48.70`** (same differences: `Δ = +1.67` and `+3.05`).
- **Inverse calibration:** At `y = 0.50 cm` (`p = 0.00254`, `y − A = 0.0185 cm`, `1%` full-scale `Δy = 0.0731 cm`): `x̂ = 22.68 mM`; `y + Δy = 0.573 cm` → `13.22 mM` (`−41.7%`); `y − Δy = 0.427 cm < A` (undefined!). Local derivative multiplier is `132.6%`. By contrast, inside the working range (`p = 0.10`, `y = 1.213 cm`, `x̂ = 6.389 mM`), finite `−1%` and `+1%` shifts yield `+3.98%` and `−3.51%`, close to the local elasticity `3.73%`; at `p = 0.50` (`y = 4.137 cm`), `+1.35%` and `−1.33%` vs. `1.34%`. At `|B| = 1, p = 0.02`, finite `Δp = −0.01` gives **`+102.0%`** while the derivative reads `51.0%`.
- **Linear- vs. log-axis inflection point:** On log concentration `u = ln x`, 4PL inflects at `x = C = 3.058 mM` (`y = 4.137 cm`); on linear concentration `x`, it inflects at `C((B − 1)/(B + 1))^(1/B) = 2.420 mM` (`y = 5.363 cm`). 5PL on `u = ln x` inflects at `exp(B(u − u₀)) = 1/g`, i.e., `x_infl = C(1/g)^(1/B)` (verified in SymPy).
- **Adair dimer Hill slope (SymPy):**
  - Microscopic (intrinsic site) constants `k₁, k₂`: `n_H = 2 / (1 + √(k₂/k₁))` (`0.182` at `k₂/k₁ = 100`, **`0.667`** at `k₂/k₁ = 4`).
  - Macroscopic (stepwise Adair) constants `K₁, K₂`: `n_H = 4 / (2 + √(K₂/K₁))` (`0.333` at `K₂/K₁ = 100`, **`1.000`** at the non-cooperative ratio `K₂/K₁ = 4`).
  - Two independent non-identical sites (`K₂/K₁ = 100`): `n_H = 0.331` (correct).
- **Primary-source checks (live search):**
  - Ritz C, Streibig JC (2005), *"Bioassay Analysis Using R"*, *J. Stat. Softw.* 12(5): 1–22, `doi:10.18637/jss.v012.i05` — **proves `drc` arrived in 2005, not 2015.**
  - Verhulst PF (1845), *"Recherches mathématiques sur la loi d'accroissement de la population"*, *Nouveaux Mémoires...* 18: 1–41, p. 38 — **coins *logistique* (not 1838).**
  - Healy MJR (1972), *"Statistical analysis of radioimmunoassay data"*, *Biochem. J.* 130(1): 207–210.
  - Barton MA, Lord FM (1981), *An Upper Asymptote for the Three-Parameter Logistic Item-Response Model*, ETS RR-81-20.
  - **ICH M10 (2022)** bioanalytical validation guideline: 4PL/5PL standard for LBAs; anchor points outside LLOQ/ULOQ; back-calculated accuracy/precision within `±25%` at LLOQ/ULOQ and `±20%` at all other levels; `≥75%` of standards and `≥6` concentration levels must pass.
  - **Sebaugh (2011)** exact rules (`5%` control-mean error threshold; ≥2 concentrations beyond upper/lower bend points for relative, ≥2 on each side of 50% for absolute) — **verified accurate** in the candidate.
  - **Fallahi-Sichani et al. (2013)** screenshot [fallahi2013-hs.png](file:///D:/Coding/Website/content/Attachments/fallahi2013-hs.png) verbatim includes citation `[22]` after the claim *"neither sequential nor independent binding schemes with negative cooperativity result in HS < 1"*, and **Hafner et al. (2016)** screenshot [hafner2016-gr50.png](file:///D:/Coding/Website/content/Attachments/hafner2016-gr50.png) matches the candidate's etoposide/BRAF^V600E numbers verbatim.

---

## Verbatim Drop-In Rewrites (`GA`-Standard Model Prose)

Below are concrete, drop-in replacements for every weak passage. Citations tagged `*[add to References]*` must be added with verified bibliography entries before the next Court round.

### 1. Hatnote + Lead (replaces current lines 14–22)

> *This article covers the four-parameter log-logistic dose-response model (`LL.4`) widely called the "4PL" model in pharmacology and bioassays. For the logistic function symmetric on an arithmetic axis, see [[Glossary|four-parameter logistic function (`L.4`)]] (or add a dedicated note); for the psychometric model with guessing and carelessness asymptotes, see Barton and Lord's (1981) four-parameter logistic item-response model.[^barton1981]*
>
> The **four-parameter logistic (4PL) model**—more strictly a **four-parameter log-logistic model**—is a symmetric S-shaped regression function that relates a continuous experimental readout to the logarithm of analyte or compound concentration.[^ritz2015-ll4] It transitions smoothly between a lower asymptote ($A$) and an upper asymptote ($D$), centered on a midpoint concentration ($C$) with a dimensionless Hill slope parameter ($B$) that governs the steepness of the transition.[^ritz2015-ll4][^delean1978] Because the equation is symmetric only after transforming concentration to $\ln x$ (or $\log_{10} x$), software packages such as R's `drc` distinguish the log-logistic model (`LL.4`) from the linear-axis logistic model (`L.4`).[^ritz2015-ll4]
>
> The model serves two roles across experimental biology and bioanalysis. In pharmacology, toxicology, and cell-viability assays, it fits sigmoidal inhibition curves ($B > 0$, descending from $D$ to $A$) or agonist activation curves ($B < 0$, ascending from $A$ to $D$) across serial dilutions. In ligand-binding assays such as enzyme-linked immunosorbent assays (ELISAs)—whether colorimetric, chemiluminescent, or fluorescent—laboratories fit the same curve to calibration standards and invert it to infer unknown sample concentrations from measured signals.[^findlay2007][^ichm10] Because the four parameters describe only the macroscopic shape of the curve, they must not be equated directly with ligand-binding stoichiometry, intrinsic affinity ($K_d$), or receptor occupancy.[^weiss1997][^black1983][^colquhoun1998]
>
> Two interpretive traps account for most reporting errors. First, parameter $C$ (the relative $\mathrm{EC}_{50}$ or $\mathrm{IC}_{50}$) locates the midpoint halfway between the curve's own plateaus, whereas an absolute $\mathrm{EC}_{50}$ or $\mathrm{IC}_{50}$ solves for a fixed assay benchmark such as 50% of the untreated control mean.[^ritz2015-ed][^sebaugh2011] Second, symmetric 4PL curves break down when upper and lower shoulders differ in curvature, when low doses stimulate growth (hormesis), when tight-binding inhibitors deplete free ligand, or when differences in cell-division rate confound endpoint viability counts.[^gottschalk2005][^cedergreen2005][^hafner2016]

*(Also update the zero-dose paragraph in `Binding origin and derivation` to cover both signs cleanly: for $B > 0$, $x^B \to 0$ gives $f(0) = D$; for ascending curves with $B < 0$, $x^B \to +\infty$ gives $f(0) = A$, and implementations using $\exp(B(\ln x - \ln C))$ must branch explicitly at $x = 0$ to avoid $\ln 0$.)*

### 2. History (replaces the entire `## History` section, killing the `.bib` dump and fixing 2005 vs. 2015 & 1845 vs. 1838)

> The algebra of the 4PL dose-response model draws on three distinct traditions: population ecology, equilibrium binding chemistry, and immunoassay statistics. In 1838, Pierre-François Verhulst derived the differential equation for resource-limited population growth toward a carrying capacity;[^verhulst1838] in his 1845 memoir, he named its S-shaped integral the *logistique*.[^verhulst1845] Independently, Archibald V. Hill (1910) fitted the power-law binding equation $x^n / (K^n + x^n)$ to oxygen uptake by hemoglobin,[^hill1910] and Irving Langmuir (1918) derived the $n = 1$ hyperbolic isotherm from reversible gas adsorption on glass, mica, and platinum.[^langmuir1918] During the 1920s and 1930s, A. J. Clark and John H. Gaddum adapted these occupancy curves to quantitative pharmacology on isolated tissues *(add primary Clark/Gaddum citations)*, and in 1944 Joseph Berkson introduced the logit transform as a computationally tractable alternative to probit analysis for quantal bioassays.[^berkson1944]
>
> The modern continuous four-parameter formulation emerged at the National Institutes of Health to process radioimmunoassays, which generate continuous quantitative readouts rather than binary survival counts. Beginning with logit–log linearization and quality-control rules in 1968,[^rodbard1968] and parallel work by M. J. R. Healy (1972) on logistic immunoassay regression,[^healy1972] David Rodbard and Donna Hutt (1974) published the generalized weighted iterative least-squares algorithm for fitting the 4PL curve directly on its untransformed response scale.[^rodbardhutt1974][^rodbard1974] In 1978, De Lean, Munson, and Rodbard introduced ALLFIT, extending nonlinear least squares to families of curves with shared asymptotes or slopes and popularizing the $(a, b, c, d)$ notation.[^delean1978] Shortly afterward, Black and Leff (1983) formulated the operational model of agonism to separate affinity from efficacy,[^black1983] and Dudley et al. (1985) codified immunoassay calibration standards.[^dudley1985]
>
> Later work shifted from adopting the 4PL equation to characterizing its failure modes and standardizing statistical software. Non-monotonic extensions for hormesis appeared with Brain and Cousens (1989) and were stabilized by Cedergreen, Ritz, and Streibig (2005).[^brain1989][^cedergreen2005] Weiss (1997) cataloged common misinterpretations of the Hill coefficient,[^weiss1997] and IUPHAR updated receptor pharmacology nomenclature in 2003.[^neubig2003] Between 2005 and 2007, Gottschalk and Dunn characterized the asymmetric five-parameter logistic (5PL) model,[^gottschalk2005] Motulsky and Brown introduced the ROUT outlier-detection procedure (implemented alongside 4PL fitting in GraphPad Prism),[^motulsky2006] and Findlay and Dillard reviewed ligand-binding calibration standards.[^findlay2007] Open-source R infrastructure arrived with Pinheiro and Bates's `nlme` framework (`SSfpl`) in 2000 *(add citation)* and Ritz and Streibig's `drc` package in 2005,[^ritz2005] later consolidated in Ritz et al. (2015).[^ritz2015-ll4] Reporting standards for bracketing $\mathrm{EC}_{50}$ estimates followed in 2011,[^sebaugh2011] cancer-screen analyses between 2013 and 2016 examined slope variation, cross-lab reproducibility, and proliferation-rate confounding ($\mathrm{GR}_{50}$),[^fallahi2013][^haibe2013][^haverty2016][^hafner2016] and global regulators harmonized 4PL/5PL ligand-binding assay acceptance criteria in the ICH M10 guideline (2022).[^ichm10]

*(`*[add to References]*`: `barton1981`, `verhulst1845`, `healy1972`, `ritz2005` (`doi:10.18637/jss.v012.i05`), `ichm10`, plus Clark/Gaddum and `Pinheiro & Bates 2000`.)*

### 3. Rewritten Tables (fitting cleanly inside 630px, fixing `‖B‖` and `AICc`)

**Table 1 header fix:** replace `\|B\|` with `\lvert B \rvert`, and change row 5 from `2.98 | 4.36-fold` to `2.982 | 4.37-fold` (wait: `81^(1/2.982) = 4.366 → 4.37-fold`; exact `2.9819` gives `4.365` — write `2.982 | 4.37-fold` or `2.98 | 4.37-fold`).

**Table 2 (4 compact columns — no horizontal clipping):**

| Implementation | Model equation | Asymptotes & midpoint | Slope sign (desc.) |
| --- | --- | --- | --- |
| Canonical form (used here) | $A + \dfrac{D - A}{1 + (x/C)^B}$ | $A, D$; $C$ | $B > 0$ |
| ALLFIT (Rodbard)[^delean1978] | $d + \dfrac{a - d}{1 + (x/c)^b}$ | $d, a$; $c$ | $b > 0$ |
| R `drc::LL.4()`[^ritz2015-ll4] | $c + \dfrac{d - c}{1 + e^{b(\ln x - \ln e)}}$ | $c, d$; $e$ (or $\tilde{e}=\ln e$) | $b > 0$ |
| R `nlme::SSfpl()` | $A + \dfrac{B - A}{1 + e^{(x_{\text{mid}} - u)/\text{scal}}}$ | $A, B$; $e^{x_{\text{mid}}}$ | $\text{scal} < 0$ |
| GraphPad Prism (`log(agonist)`) | $\mathrm{Bot} + \dfrac{\mathrm{Top}-\mathrm{Bot}}{1 + 10^{(\log_{10}\mathrm{EC}_{50}-X)h}}$ | $\mathrm{Bot}, \mathrm{Top}$; $10^{\log_{10}\mathrm{EC}_{50}}$ | $h < 0$ |

*(Verify `nlme::SSfpl` parameter letters before adding: yes, `Asym`, `xmid`, `scal`, `B` = lower/upper `A, B` on input `u = ln x` — double-check `SSfpl` exact doc signature when adding.)*

**Table 3 (6 compact columns fitting inside 630px, full Gaussian log-likelihood `AICc` matching R `AIC()`/`drc`/`MuMIn`):**

| Model & weighting | $A$ (cm) | $D$ (cm) | $C$ (mM) | $B$ | RSS / $\mathrm{AIC}_c$ |
| --- | --- | --- | --- | --- | --- |
| 4PL, OLS (baseline) | $0.481 \pm 0.210$ | $7.793 \pm 0.190$ | $3.058 \pm 0.186$ | $2.982 \pm 0.458$ | $5.401$ / $45.65$ |
| 3PL ($A = 0$), OLS | $0$ (fixed) | $7.856 \pm 0.208$ | $3.263 \pm 0.202$ | $2.470 \pm 0.319$ | $6.624$ / $47.32$ |
| 5PL ($g = 0.468$), OLS | $0.322$ | $7.761$ | $2.215$ | $3.930$ | $5.278$ / $48.70$ |
| 4PL, $\sqrt{y}$ TBS ($\lambda = 0.5$) | $0.391$ | $7.867$ | $3.017$ | $2.618$ | — |
| 4PL, $\ln y$ TBS ($\lambda = 0$) | $0.246$ | $8.173$ | $2.714$ | $1.936$ | — |
| 4PL, $1/y^2$ WLS | $0.210 \pm 0.059$ | $8.108 \pm 0.682$ | $2.523 \pm 0.382$ | $1.907 \pm 0.289$ | $11.600$ (raw) |

*(Add a table note: $\mathrm{AIC}_c = n[\ln(2\pi\,\mathrm{RSS}/n)+1] + 2k + 2k(k+1)/(n-k-1)$ matches R's full Gaussian log-likelihood `AIC()` / `MuMIn::AICc()` with $k$ counting the residual variance parameter ($k = 4, 5, 6$ for 3PL, 4PL, 5PL). Nested $F$-tests vs. OLS 4PL: 3PL $F(1,20) = 4.53, p = 0.046$ ($\Delta\mathrm{AIC}_c = +1.67$); 5PL $F(1,19) = 0.44, p = 0.514$ ($\Delta\mathrm{AIC}_c = +3.05$); 4PL lack-of-fit $F(3,17) = 0.241, p = 0.866$, $R^2 = 0.978$.)*

### 4. Replacing the bold-lead bullet catalog under `Empirical fit`

> Comparing these six fits highlights three practical properties of nonlinear 4PL regression. First, parameter uncertainty is asymmetric on the native scale. Under unweighted OLS, symmetric Wald 95% confidence intervals give $[2.670, 3.446]\text{ mM}$ for $C$ and $[2.026, 3.939]$ for $B$; exact profile-likelihood intervals shift to $[2.691, 3.475]\text{ mM}$ for $C$ (matching back-transformed $\log_{10} C$ fitting, $[2.694, 3.471]\text{ mM}$) and stretch to $[2.182, 4.233]$ for $B$, roughly 56% wider above the estimate than below it. Second, even a modest nonzero floor separates relative and absolute potency: the six untreated controls average $7.750\text{ cm}$, placing 50% of control at $3.875\text{ cm}$ and lifting the absolute $\mathrm{IC}_{50}$ to $3.209\text{ mM}$—4.9% above the relative midpoint $C = 3.058\text{ mM}$. Third, blind $1/y^2$ weighting distorts mixed-noise data. Residual standard deviation peaks near the midpoint ($1.16\text{ cm}$ at $3.75\text{ mM}$) before falling to $0.12\text{ cm}$ at $30\text{ mM}$, even as the coefficient of variation climbs from 5.4% at $0\text{ mM}$ to 39.3% at $30\text{ mM}$. Because $\mathrm{Var}(\ln y) \approx \mathrm{Var}(y)/y^2$, both log-TBS ($\lambda = 0$) and $1/y^2$ weighting place heavy leverage on the small $30\text{ mM}$ roots, pulling $C$ down by 11–18% (to $2.52\text{–}2.71\text{ mM}$) and flattening $B$ from $2.98$ to $1.91\text{–}1.94$.

### 5. Inverse calibration (fixes the `y = 0.50 cm` pole blunder and integrates ICH M10)

> In ligand-binding assays such as ELISAs, analysts invert the fitted 4PL calibration curve to map an unknown sample signal $y$ onto a back-calculated concentration $\hat{x}$:
>
> $$
> \hat{x}(y) = C \left(\frac{D - A}{y - A} - 1\right)^{1/B}, \qquad A < y < D.
> $$
>
> Expressing the signal as a normalized fraction $p = (y - A)/(D - A)$ yields the *local* relative concentration sensitivity (elasticity) to an infinitesimal change in normalized signal:
>
> $$
> \left|\frac{\mathrm{d}\ln\hat{x}}{\mathrm{d}p}\right| = \frac{1}{|B|\,p(1 - p)}.
> $$
>
> Precision is highest at the midpoint $p = 0.5$, where the local multiplier reaches its minimum $4/|B|$ (1.34% per 1% full-scale shift at $B = 2.982$, versus 4.0% at $B = 1.0$). For small shifts well inside the transition region, this tangent approximation matches exact inversion closely: in the ryegrass curve ($D - A = 7.312\text{ cm}$, 1% full scale $= 0.0731\text{ cm}$), shifting $y$ down or up by $0.0731\text{ cm}$ at $p = 0.50$ ($y = 4.137\text{ cm}$) moves $\hat{x}$ by $+1.35\%$ or $-1.33\%$; at $p = 0.10$ ($y = 1.213\text{ cm}$, $\hat{x} = 6.389\text{ mM}$), the same shift moves $\hat{x}$ by $+3.98\%$ or $-3.51\%$, compared with the local sensitivity of 3.73%.
>
> Near either plateau, however, the linear derivative breaks down entirely because finite assay noise becomes comparable to the distance to the asymptote. At $y = 0.50\text{ cm}$ ($p = 0.0025$), the signal sits only $0.0185\text{ cm}$ above the fitted floor $A = 0.481\text{ cm}$, so a downward shift of $0.0731\text{ cm}$ drops to $0.427\text{ cm} < A$, where the inverse concentration is undefined, while an upward shift of $0.0731\text{ cm}$ reduces $\hat{x}$ from $22.68\text{ mM}$ to $13.22\text{ mM}$ ($-41.7\%$). The local sensitivity figure at $p = 0.0025$ (132.6%) merely flags proximity to this singularity rather than measuring a finite 1% error. In regulated ligand-binding bioanalysis, this asymptotic divergence governs the lower and upper limits of quantification (LLOQ and ULOQ). The harmonized ICH M10 guideline (2022) specifies 4PL or 5PL models as standard calibration functions, permits anchor points outside the quantifiable range to stabilize the asymptotes, and requires at least 75% of calibration standards (minimum six concentration levels, including LLOQ and ULOQ) to back-calculate within $\pm 20\%$ of nominal concentration ($\pm 25\%$ at the LLOQ and ULOQ).[^ichm10]

### 6. Fallahi-Sichani rebuttal (microscopic vs. macroscopic Adair notation + citation), `[[senolytics]]` fix, and tight-binding / bounded-fit bridge

> Shallow population slopes ($B < 1$) cannot be assigned to a single molecular cause. Across 64 anticancer compounds in 53 breast cancer cell lines, mTOR inhibitors exhibited a median Hill slope of $0.41$ (median absolute deviation $0.11$), and single-cell immunofluorescence tied that flattening to wide cell-to-cell variability in p-4EBP1 inhibition that reset after drug washout and re-challenge.[^fallahi2013] Although that study stated that neither sequential nor independent binding schemes with negative cooperativity produce Hill slopes below $1$ (citing an internal reference), classical equilibrium thermodynamics shows otherwise.[^weiss1997] For a symmetric dimer parameterized by *microscopic* (intrinsic site) dissociation constants $k_1, k_2$, the midpoint Hill slope is $n_H = 2 / (1 + \sqrt{k_2/k_1})$, which falls below $1$ whenever $k_2 > k_1$ (for example, $n_H = 0.182$ at $k_2/k_1 = 100$). Written in *macroscopic* (stepwise Adair) constants incorporating statistical factors ($K_1 = k_1/2$, $K_2 = 2k_2$), the equivalent expression is $n_H = 4 / (2 + \sqrt{K_2/K_1})$, which equals $1.0$ at the non-cooperative ratio $K_2/K_1 = 4$ and drops to $0.333$ at $K_2/K_1 = 100$. Two independent non-identical sites with a 100-fold affinity gap similarly yield $n_H = 0.331$. A shallow empirical slope therefore permits molecular negative cooperativity, heterogeneous binding sites, or cell-to-cell variability in signaling sensitivity.
>
> *(Replacing the `[[senolytics]]` sentence:)* In viability screens of proliferating cells—including anticancer compounds and the proliferating, non-senescent counter-screen lines used to evaluate selectivity of [[senolytics]] (senescent cells themselves do not divide)—endpoint measurements normalized to untreated controls conflate intrinsic drug sensitivity with division rate.
>
> *(Add concise paragraph under `Extensions and failure modes` for depletion and convergence:)* Two experimental and numerical assumptions also fail routinely in practice. First, standard 4PL equations treat total added concentration as free ligand; when receptor or enzyme concentration approaches or exceeds $K_i$ (tight-binding inhibition), ligand depletion lowers free drug concentration and artificially steepens apparent Hill slopes, requiring the Morrison quadratic equation or Cheng–Prusoff adjustments to recover true $K_i$ from competitive $\mathrm{IC}_{50}$ values *(add Morrison/Cheng–Prusoff citations)*. Second, on partial or inactive high-throughput screening curves lacking clear plateaus, unconstrained nonlinear least squares frequently diverges or pushes asymptotes and slopes to extreme values; applied pipelines prevent boundary collapse through box constraints, penalized likelihood, or hierarchical nonlinear mixed-effects and Bayesian pooling across plates and donors *(add citation)*.

---

## Required Visual & Chart Engineering Fixes (Next Round)

1. **Lead hero figure** (`four-pl-ryegrass-sigcurve.png`): Re-export from SigCurve with a **$\log_{10}$ concentration axis** (plus broken `0` control) and label the open marker **`Relative EC50 (3.06 mM, 4.14 cm)`** — deleting the coined *"relative inflection concentration"* — or if keeping linear x-axis, move the inflection label to **`(2.42 mM, 5.36 cm)`**. Add a subtle border or theme-matched card treatment so dark mode doesn't show a glaring white slab.
2. **Figure 1** (`vega-lite`): Expand `B` to support ascending curves (e.g., `[-5, 5]` excluding `0`, or add an ascending/descending toggle with proper `f(0) = A` vs `D` labeling); plot and label the 5PL inflection point $x_{\text{infl}} = C(1/g)^{1/B}$; change numeric formatting from `.2f` to `.3g` so `logC = -2, g = 3` prints `0.00407` instead of **`rel x50 = 0.00`**; label the `A` and `D` guide rules; offset `abs IC50`, `rel x50`, and `absolute y = 50` text to stop curve collisions.
3. **Figure 2** (`vega-lite`): Replace hardcoded `r` values with computed residuals `datum.y - (0.4814 + (7.7930 - 0.4814) / (1 + pow(datum.conc / 3.0580, 2.9822)))` (zero possibility of transcription drift!); change ticks from `[-0.35, 0, 0.5, 1.0, 1.5]` (`0, 1.0, 3.2, 10, 32`) to clean dose ticks (e.g., `0, 1, 2, 4, 8, 15, 30` or `0, 1, 3, 10, 30`); add a legend for solid (`OLS 4PL`) vs. dashed comparison curve; remove `(lx = -0.35)` from prose caption.
4. **Figure 3** (`vega-lite`): Shift `min at p = 0.5: 1.34%` **above** the curve (`dy: -12`) so it stops crashing into the `0.5` x-axis tick; relabel y-axis to **`Local sensitivity |d ln x̂ / dp| (%)`** (or plot exact finite `±1%` error curves); add a legend distinguishing selectable `|B|` (solid) from `|B| = 1.0` (dashed).
5. **Tables 2 & 3:** Replace with the compact column structures above so neither overflows `630px` on desktop (`scrollWidth <= clientWidth`).

---

### Tool/Environment Hiccups

- **`verify_article_render.mjs` timeout at line 254:** [verify_article_render.mjs](file:///D:/Coding/Website/.agents/skills/wiki-court/scripts/verify_article_render.mjs#L252-L259) selects `article p > img`, which matches hidden evidence-quote PNGs (`ritz2015-ll4.png`, etc.) inside collapsed `> [!info]-` callouts. Calling `scrollIntoViewIfNeeded()` on a collapsed image times out after 30s (`element is not visible`). Fix by filtering out hidden/callout images (e.g., `article figure:not(.vega-figure), article > p > img, article object[type='image/svg+xml']` and checking `await fig.isVisible()` before scrolling). I worked around this read-only via a scratch Playwright script against the built `public/wiki/four-parameter-logistic-model.html` so all Vega-Lite charts (light, dark, slid), all 4 tables, and mobile views were visually inspected directly.
- **Exemplar cache cleanup:** `D:\Coding\Website\.agents\wiki-court-exemplars\ai-slop\ai_grok_michaelis_top.png` (and `_mid.png`) captures Grokipedia's *"Not yet written"* 404 page rather than an actual AI-slop article; consider pruning it from `index.json`.

---

VERDICT: MAJOR_REVISION

---

## Clerk's Docket & PID Mandate

- **Round:** `1` | **Judge Verdict:** `MAJOR_REVISION` | **Residual Defects:** `S0=5`, `S1=6`, `S2=0`

### Open Defects (`case_ledger.json`)
- **`D1` (`S0`, `rounds_open=1`, remedy=`structural`):** Ontological conflation in lead and zero-dose derivation: sentence one conflates the log-logistic model (LL.4) with the linear-axis logistic function (L.4), omits disambiguation for L.4 and Barton & Lord (1981) 4PL IRT, and hardcodes descending curves (B > 0) while omitting ascending agonist curves (B < 0, f(0) = A, explicit x = 0 branching for ln 0).
- **`D2` (`S0`, `rounds_open=1`, remedy=`section`):** Inverse-calibration mathematical error and missing ICH M10 framing: treats local infinitesimal elasticity 1/(|B|p(1-p)) = 132.6% at y = 0.50 cm (p = 0.0025, only 0.0185 cm above floor A = 0.481 cm) as the error of a finite 0.0731 cm shift (where downward shifts drop below A and are undefined, and upward shifts give -41.7%); also omits ICH M10 (2022) LBA calibration criteria (+/-20% nominal, +/-25% at LLOQ/ULOQ, >=75% of standards, >=6 levels).
- **`D3` (`S0`, `rounds_open=1`, remedy=`surgical`):** Corrupted hardcoded residuals in Figure 2: hardcoded r values sum to +0.007 and yield RSS = 5.417 instead of 5.400/5.401 (1.88 mM shifted -0.027 cm, 7.5 mM shifted +0.029 cm); residuals must be computed dynamically from the fitted OLS 4PL equation, with clean dose ticks, curve legend, and '(lx = -0.35)' removed from caption.
- **`D4` (`S0`, `rounds_open=1`, remedy=`section`):** Uncited and notation-broken thermodynamic rebuttal of Fallahi-Sichani et al. (2013): inserts macroscopic sequential Adair notation (K_2 > K_1) into the microscopic intrinsic-site formula 2/(1 + sqrt(k_2/k_1)) (under macroscopic constants n_H = 4/(2 + sqrt(K_2/K_1)), which equals 1.0 at K_2/K_1 = 4 rather than 2/3) and lacks a primary citation ([^weiss1997]).
- **`D5` (`S0`, `rounds_open=1`, remedy=`section`):** Historical misdating, uncited claims, and .bib-dump History: misdates drc by 10 years (2015 instead of Ritz & Streibig 2005, JSS 12(5)), misattributes Verhulst's coinage of 'logistique' to 1838 instead of 1845 (p. 38), lacks citations for Clark/Gaddum, Healy (1972), and Pinheiro & Bates (2000) nlme::SSfpl, and reads as a chronological .bib dump instead of causal narrative.
- **`D6` (`S1`, `rounds_open=1`, remedy=`surgical`):** House-wiki biological slip on [[senolytics]]: writes 'anticancer compounds and [[senolytics]] tested on proliferating lines', falsely implying senescent cells divide instead of identifying proliferating lines as non-senescent counter-screen controls.
- **`D7` (`S1`, `rounds_open=1`, remedy=`section`):** Missing practical failure-mode coverage under Extensions and failure modes: omits concise treatment of tight-binding ligand depletion (Morrison quadratic / Cheng-Prusoff adjustments) and boundary-collapse remedies (box constraints, penalized likelihood, hierarchical pooling) for partial/inactive HTS curves lacking plateaus.
- **`D8` (`S1`, `rounds_open=1`, remedy=`section`):** Prose craft and tonal whiplash: 14 bullets / 7 bold-lead mini-theses (including the 'Three quantitative patterns stand out in that comparison:' catalog under Empirical fit) and pop-science phrasing ('slope number', 'plant acid', 'color signal', 'continuous blood-test assays', 'when one bend is sharper than the other') clashing with technical terminology.
- **`D9` (`S1`, `rounds_open=1`, remedy=`section`):** Rendered table overflow, KaTeX norm-bar leak, and AICc convention: Table 2 (scrollWidth 741 > 630) and Table 3 (scrollWidth 863 > 630) clip rightmost columns on 1280px desktop; Table 1 renders ||B|| instead of |B| from escaped \|B\|; Table 3 uses constant-dropped AICc (-22.46, -20.79, -19.41) rather than full Gaussian log-likelihood AICc (+45.65, +47.32, +48.70) matching R AIC()/MuMIn.
- **`D10` (`S1`, `rounds_open=1`, remedy=`section`):** Lead hero PNG (four-pl-ryegrass-sigcurve.png) axis and inflection mismatch: plots on a linear 0-40 mM x-axis (leaving 25% empty space and compressing 0-3.75 mM) while labeling (3.06 mM, 4.14 cm) as 'the relative inflection concentration' (coined jargon; true linear-axis inflection is 2.42 mM, 5.36 cm); needs log10 axis re-export labeled 'Relative EC50 (3.06 mM, 4.14 cm)' (or corrected linear marker) and dark-mode card styling.
- **`D11` (`S1`, `rounds_open=1`, remedy=`section`):** Figure 1 and Figure 3 Vega-Lite visual defects: Figure 1 restricts B to [0.4, 5.0] (omitting ascending curves), omits the 5PL inflection point x_infl = C(1/g)^(1/B), prints 'rel x50 = 0.00' at log10(C) = -2, g = 3 instead of .3g (0.00407), leaves A/D rules unlabeled, and collides three text labels with curves; Figure 3's 'min at p = 0.5: 1.34%' label collides with the 0.5 x-axis tick in light/dark mode, needs clearer y-axis labeling, and lacks a curve legend.

### Non-Blocking `S2` Nits Parked Until `S0` Clears
- Table 1 row 5 rounding consistency: 81^(1/2.9822) = 4.365 (displayed '2.98 | 4.36-fold'; align displayed precision as '2.982 | 4.37-fold' or '2.98 | 4.37-fold').
- Figure 2 input y-value rounding shifts computed RSS by +0.001 (from 5.400 to 5.401).

### Active Settled Decisions (Law of the Case ADRs)
- **`ADR1` (Empirical benchmark dataset (drc::ryegrass), Round 1):** Retain the 24-point public drc::ryegrass dataset for the nonlinear regression comparison table (OLS 4PL vs 3PL vs 5PL vs Box-Cox TBS vs 1/y^2 WLS) as reproducible WP:CALC benchmarking, while keeping ELISA inverse-calibration LLOQ/ULOQ examples distinct from ryegrass root-length data.
- **`ADR2` (Wikilinking hTERT in reagent names, Round 1):** Keep hTERT unlinked inside the compound cell-line reagent name ('hTERT-immortalized RPE') rather than wikilinking to telomerase-tert.md.
- **`ADR3` (Article scope and adjacent-model depth, Round 1):** Keep scope centered on the continuous four-parameter log-logistic model (LL.4), immediate 3PL/5PL/hormetic comparisons, and concise one-paragraph treatments of Black-Leff operational efficacy, Morrison/Cheng-Prusoff ligand depletion, and ICH M10 bioanalytical criteria.

### IT Admin Maintenance (Clerk)
- Fixed Playwright 30s TimeoutError in D:\\Coding\\Website\\.agents\\skills\\wiki-court\\scripts\\verify_article_render.mjs by excluding code blocks ([data-rehype-pretty-code-figure]) and collapsed callout elements (.callout.is-collapsed) from embeddedFigures, guarding scrollIntoViewIfNeeded() with isVisible() checks across charts, tables, and figures, and reusing visibleFigIndices in both dark-mode loops.
- Verified verify_article_render.mjs against public/wiki/four-parameter-logistic-model.html (exit code 0 in 14s, 13 screenshots captured, zero console/page/HTTP errors, confirming Table 2 (741 > 630) and Table 3 (863 > 630) container overflow).
- Checked D:\\Coding\\Website\\.quartz-cache\\wiki-court\\four-parameter-logistic-model\\judge-exemplars (empty; no new reusable exemplars to import).
- Inspected and deleted two Grokipedia 'Not yet written' 404 stub PNGs (ai-slop/ai_grok_michaelis_top.png and ai-slop/ai_grok_michaelis_mid.png) from D:\\Coding\\Website\\.agents\\wiki-court-exemplars and refreshed index.json (139 total files, 41,395,151 bytes).
