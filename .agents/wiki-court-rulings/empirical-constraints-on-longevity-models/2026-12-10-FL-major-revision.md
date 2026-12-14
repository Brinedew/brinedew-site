# Judge Opinion — Empirical constraints on longevity models (List → FL, Round 1)

I inspected the candidate Markdown in full, the fresh Quartz renders (`top_light.png`, `top_dark.png`, `table_light.png`, `mobile.png`; `render_report.json` reports no console or page errors and no desktop table overflow), the outbound/inbound neighborhood digest (8 resolved outbound links, 0 broken; 9 inbound pages), and the shared FL exemplar library in `.agents/wiki-court-exemplars/FL/` (for example `fl_codon_tables.png`, `fl_who_essential_medicines.png`). I also spot-checked the load-bearing forensic claims against primary sources myself: Baez-Ortega et al. 2019 (_Science_ 365:eaau9923, origin ~6,220 years ago, 95% HPDI ~4,148–8,508), Wakayama et al. 2026 (_Nature Communications_ 17:2495, doi:10.1038/s41467-026-69765-7, decline from generation 27, generation 58 last), Schriner et al. 2005 (_Science_ 308:1909–1911, mitochondria-targeted catalase extending mouse lifespan), Butler et al. 2025 (_PNAS_ 122:e2422861122, disputing Peto's paradox in terrestrial vertebrates), Zhang et al. 2023 (_Nature Aging_ 3:948–964, +6 weeks median and +2 weeks maximum lifespan versus isochronic controls), and Simpson 1986 / the subsequent literature establishing that _Caenorhabditis elegans_ DNA contains no detectable 5-methylcytosine.

Both counsels agree on the three worst forensic facts, and I verified all three independently. That agreement settles them. Where they disagree — structure, scope, and whether the “naive” framing is precision or strawmanning — Alex is mostly right about the page as it stands, and the Advocate is mostly right about what the page should become. The Advocate's strongest argument (a falsification matrix must stay a matrix) is a reason to repair this page, not to promote it.

## What I verified, and who was right

**The two citation backfires are real, and both sides found them.** Row 3 states that CTVT “has persisted for over 10,000 years” and cites Baez-Ortega et al. 2019. That paper placed the origin at roughly 6,220 years ago with an upper HPDI bound near 8,500 years; it revised the older ~11,000-year estimate _downward_. The cited paper refutes the number printed next to it. Row 6 states that cloning efficiency “declined from generation 27, and ended at generation 58” and cites Wakayama et al. 2013 (_Cell Stem Cell_, doi:10.1016/j.stem.2013.01.005). The 2013 paper stopped at generation 25 and reported no such decline; the generation-27 decline and generation-58 collapse come from Wakayama et al. 2026 (_Nature Communications_ 17:2495). The prose was updated with 2026 results and the DOI was never updated. Under the recorded convergence-bias rule, fresh-panel primary-source errors of exactly this kind are S0 defects however surgical the fix looks. “One-line fix” describes the remedy size, not the severity: a featured list that prints a number its own footnote contradicts has failed the first duty of a reference page.

**The antioxidant row is false as stated, and the counter-evidence is canonical.** “Overexpression of antioxidant enzymes fails to extend mammalian lifespan” ignores Schriner et al. 2005, in which catalase targeted to mitochondria (mCAT) extended mouse lifespan by roughly a fifth, while peroxisomal and nuclear targeting did not. Pérez et al. 2009 supports the narrower claim about overexpressing the major endogenous enzymes. The row needs the qualifier and the citation, not a paragraph on mitohormesis.

**The Peto row presents a contested claim as uncited dogma.** Butler et al. 2025 (_PNAS_) reported a positive association between body size and cancer prevalence across terrestrial vertebrates and argued that the data do not support Peto's paradox as usually stated; Compton et al. 2025 replied in the same journal. The defensible constraint is sub-linear scaling — cancer mortality rises far more slowly than cell count × lifespan would predict — with the dispute named. As printed, the row has no citation at all and no hint that the premise is contested.

**Alex's counterexamples to Row 7 land.** “Common traits of long-living species” (low predation, eusocial, intelligent, large, K-strategist) is uncited, grammatically broken (“a species cannot _be_ low predation risk”), and falsified by the obvious non-mammalian long-livers: ocean quahogs (~500 years, brainless, solitary, broadcast-spawning), red sea urchins, rougheye rockfish, hydra, bristlecone pines. The trait that does the work across taxa is low age-specific extrinsic mortality, with indeterminate or modular growth in several clades. The Advocate's defense of this row (“orthogonality”) does not survive contact with a clam.

**The frailty row has its logic inverted, as Alex says.** Nussey et al. 2013 documented widespread senescence in wild populations, which buried the old empirical guess that wild animals rarely survive long enough to senesce. That does not falsify the selection shadow: Hamilton's result is that the force of selection declines with age after maturity _even when_ many individuals survive to frail old age. Visible frailty in nature is compatible with — indeed expected under — a declining force of selection. Row 1 must be rewritten to constrain the “wild animals die before aging” premise, not Hamilton's equations.

**The social-insect row overstates its genetics and its target.** Queens and workers do not uniformly “share the same genome” (haplodiploidy in Hymenoptera, genetically determined castes in some ants); the defensible point is developmental polyphenism under near-zero extrinsic mortality and worker subsidy, which constrains a rigid _individual_ energy-budget version of disposable soma without refuting the colony-level allocation problem. Alex's billionaire counterexample is glib, but the underlying point — the system boundary moves to the colony — is correct and the row must say so.

**The Methodological notes section is disproportionate and partly mismatched.** One hundred percent of the article's prose and references [^7]–[^10] (40% of the reference list) serve a single table row, while eleven of seventeen rows carry no citation at all. Worse, [^10] (Volkova et al. 2020) sequenced _C. elegans_ germline DNA for sequence mutations. _C. elegans_ has no detectable 5-methylcytosine DNA methylation (Simpson 1986 and successors), so a worm mutational-spectra paper cannot partition claims about mammalian DNA _methylation_ clocks. It may support the narrower point that lesion class and repair pathway determine mutational outcome; as deployed, inside a paragraph about methylation drift, it is keyword-matching. The November 2026 _bioRxiv_ preprint [^7] is flagged as a preprint, which is to its credit, but a five-week-old unreviewed result carrying a precise 24.3% figure into an FL candidate is not acceptable as load-bearing evidence; the row's negative claim must rest on the peer-reviewed Kabacik et al. 2022 null result, with the preprint named as preliminary or removed.

**The caloric-restriction row welds two unrelated observations together.** “No published rodent curve has passed the 1961 rat or 1986–1987 mouse records” is a [[Longevity winter]] claim, documented there (Ross 1961, 1,638 days; Weindruch et al. 1986, 1,660 days; Harrison & Archer 1987, 1,742 days; Schmauck-Medina et al. 2026). It does not, by itself, falsify disposable soma. The falsifiable proposition is the first clause: severe restriction records coincide with the longest recorded lifespans, which contradicts a model in which reduced intake must uniformly shorten somatic maintenance window — with the strain-dependence caveat that Harrison & Archer themselves reported (the same regimen shortened mean lifespan in inbred C57BL/6J males). Split or rewrite; do not leave the non sequitur.

**Row 17 must lose its joke.** “Extra-organismal ‘cosmic death date ledger’ theories” is the only lowercase, only punctuated entry in a column otherwise mechanically prefixed “Falsifies,” and the row's three factual claims (vitrified rabbit embryos, mouse embryos stored ~3× past maximum lifespan, nematodes revived after ~46,000 years) carry no citations whatsoever. The underlying constraint is real and worth keeping: metabolic arrest decouples biological state from calendar time. Shatilovich et al. 2023 reported _Panagrolaimus kolymaensis_ revived from Siberian permafrost radiocarbon-dated to roughly 46,000 years, I note the dating is of the surrounding deposit and has drawn skepticism, which the row should acknowledge in half a clause. Rewrite the row soberly, cite it, or cut it.

**Prose craft fails FL standards independently of the science.** There is no lead paragraph, no statement of inclusion criteria, and no explanation of how this page differs from [[Tier list of aging theories by falsifiability]] — an automatic FL failure under the exemplar calibration (Wikipedia FLs open with a scope-and-criteria lead before the table; see the codon-table and essential-medicines exemplars in the shared library). The table cells use contractions (“couldn't,” “doesn't,” “who don't”), slash-stuffing (“accumulation/depletion,” “Constant-hazard / pure extrinsic-mortality”), verbless fragments (Row 17), and the capitalized-fragment-plus-“Falsifies” template that never got proofread. Reference formatting is inconsistent: [^8]–[^10] carry full volume/pages/PMID/PMCID while [^2], [^3], and [^5] omit volume and pages.

**A defect neither counsel found:** the 390px mobile render (`mobile.png`) cuts the third column off at the right edge — “Which models are ruled out” is truncated mid-word and unreadable — even though `render_report.json` reports no horizontal page scroll. The preflight measured page scroll width, not table overflow inside its container. A reference list that cannot be read on a phone is not an FL, whatever its desktop rendering.

## Where Alex overreaches (settled — do not chase these)

Alex's demand to strip every “naive” qualifier would make the page _false_: wild frailty does not falsify Hamilton's declining force of selection, and queen longevity does not falsify disposable soma. The Advocate is right that naming the exact naive proposition is Popperian precision. The defect is not the word “naive”; it is rows that never spell out the proposition being excluded, and one row (17) that invents a target nobody holds. Keep the qualifier where the proposition is stated; delete the invented target.

Alex's omission list (negligible senescence, late-life mortality plateaus, rapamycin, progeroid DNA-repair syndromes, _daf-2_) mixes real gaps with other pages' jobs. Mortality plateaus belong primarily to [[Mortality rate models]] and [[Rectangularization and triangularization]]; an FL matrix earns its place by orthogonality of excluded model classes, not by becoming the AnAge database. I do require one addition to scope discipline: negligible/negative senescence directly bounds Row 2's unqualified “most vertebrates” Gompertz claim, so Row 2 must be qualified (mammals and birds broadly; many ectotherms show negligible senescence) rather than the table acquiring a new row. Rapamycin, progeroids, and _daf-2_ are legitimate future rows only if the lead's inclusion criteria are written to admit them; the editor may add at most the ones that exclude a model class no current row excludes, with citations. I am not ordering table growth for its own sake.

Alex's tone (“insects are not overclocked GPUs,” “LessWrong shitpost”) proves nothing by itself, but the sentences he quotes are genuinely below encyclopedic standard and must be rewritten, which the rewrites below do.

## Essential Revisions (verbatim rewrites — drop-in)

**Lead (currently absent; insert before the table):**

> **Empirical constraints on longevity models** is a reference list of observations that restrict what theories of aging may claim. Each row names one observation and the model class that the observation excludes. A row is included only when a peer-reviewed primary source documents the observation and the excluded proposition can be stated without reference to any single species' idiosyncrasies. Mechanistic detail for each observation lives on the linked canonical pages (for example [[Peto's paradox]] and [[Mortality rate models]]); this list deliberately does not reproduce it. The list complements [[Tier list of aging theories by falsifiability]], which ranks theories, by recording the boundary conditions that any ranked theory must survive.

**Row 1 — Frailty in nature (rewrite):**

> Senescence — declining survival and reproduction with age — is documented across wild vertebrate populations, not only in protected laboratory colonies.[^nussey2013] | Excludes the premise that extrinsic mortality usually kills wild animals before senescence can be expressed; it does not exclude Hamilton's result that the force of selection declines with age after maturity.

**Row 2 — Gompertz law (qualify):**

> In humans and most mammals and birds, adult mortality hazard rises roughly exponentially with age after maturity, with late-life deceleration at extreme ages in some datasets. Many ectotherms instead show negligible senescence. | Excludes age-invariant (constant-hazard) adult mortality models for the taxa named; the ectotherm exception excludes a universal Gompertz law.

**Row 3 — CTVT (fix the number):**

> A dog transmissible cancer cell line (CTVT) has persisted for roughly 6,200 years (95% HPDI approximately 4,100–8,500 years).[^1] | Excludes naive intracellular accumulation/depletion models in which every cell lineage necessarily degrades monotonically over the host's lifespan, because a transmissible somatic lineage has persisted for hundreds of dog generations under cell-level selection.

**Row 6 — Serial cloning (fix the DOI):**

> In a mouse line maintained exclusively by serial somatic-cell nuclear transfer, breeding efficiency was stable for about 25 generations, declined from generation 27, and the line ended at generation 58, with roughly threefold elevated mutation accumulation in late generations.[^2][^wakayama2026] | Excludes models in which asexual nuclear reprogramming alone can purge accumulated mutations indefinitely without meiotic recombination or sexual reproduction.

**Row 7 — Common traits (rewrite or cut):**

> Long-lived vertebrate species tend to combine low age-specific extrinsic mortality (for example flight, arboreality, fossoriality, or chemical defense) with large body size and slow life history. The pattern does not hold across all taxa: several of the longest-lived animals are small, solitary broadcast spawners. | Excludes single-factor wear-and-tear and raw mass-only scaling; low extrinsic hazard shifts selection toward somatic maintenance.

**Row 8 — Social insects (fix genetics and boundary):**

> In many social insects, a queen and a sterile worker can develop from the same larval genotype, yet the queen, which does not forage and is provisioned by workers, lives 10–30 times longer. | Excludes a rigid individual-level disposable-soma model in which reproduction must trade off against lifespan within a closed personal energy budget; the trade-off reappears at colony level, where workers bear the foraging mortality.

**Row 11 — Octopus (scope the claim):**

> Semelparous octopuses die shortly after reproducing; removing the optic gland halts post-brooding starvation and extends life by months.[^4][^5] | Excludes purely passive stochastic-damage accounts as a _universal_ mechanism of post-reproductive death; an evolved endocrine program can schedule death in semelparous species. The row does not by itself exclude stochastic damage accumulation in iteroparous species.

**Row 12 — Antioxidants (qualify and cite):**

> Overexpressing the major endogenous antioxidant enzymes (CuZnSOD, MnSOD, peroxisomal catalase, and combinations) does not extend mouse lifespan.[^perez2009] Catalase targeted to mitochondria is an exception and extended lifespan in one transgenic line.[^schriner2005] | Excludes the strong free-radical theory in which raising endogenous antioxidant enzyme levels is sufficient to extend lifespan.

**Row 13 — Caloric restriction (split the weld):**

> The longest published rodent survival curves remain the severe-restriction benchmarks of 1961 (rat) and 1986–1987 (mice); see [[Longevity winter]]. | Excludes naive disposable-soma models in which reduced food intake must uniformly reduce somatic maintenance and shorten life. The direction of dietary-restriction effects is strain-dependent.

**Row 15 — Parabiosis (state the size):**

> Three months of heterochronic parabiosis followed by detachment extended median lifespan by six weeks and maximum lifespan by two weeks in old mice relative to isochronic surgical controls, with multi-omic age signatures reversed at detachment.[^6] | Excludes strictly cell-autonomous, irreversible intracellular clock models. Parabiosis shares organs as well as blood, so the result does not isolate circulating factors.

**Row 17 — Vitrification (rewrite soberly, cite, or cut):**

> Mammalian embryos vitrified for years resume development after thawing, and the nematode _Panagrolaimus kolymaensis_ was revived from Siberian permafrost dated to roughly 46,000 years ago (the date is for the surrounding deposit).[^shatilovich2023] | Excludes models in which biological aging advances with calendar time independently of metabolic activity; arrested metabolism arrests the biological trajectory.

**Methodological notes (reduce to the methylation partition; remove [^10] or reframe it strictly as sequence-mutation evidence in an organism without DNA methylation; demote [^7] to preliminary or delete):**

> Tests of DNA-damage-driven epigenetic aging depend on the lesion assayed and on the clock used. Acute 20 Gy X-ray exposure and chronic low-dose gamma irradiation did not change Skin & Blood epigenetic clock age in primary human fibroblasts,[^8] whereas inducible I-PpoI double-strand breaks accelerated methylation clocks in mouse tissues.[^9] The two results constrain different damage regimes and do not directly contradict each other.

## Tool/Environment Hiccups

1. `verify_article_render.mjs` mobile preflight checks page scroll width only; it passed a page whose third table column is cut off at 390px. Add a container-overflow check for tables at the mobile width or capture the table element specifically.
2. The `run_court.py` workflow assumes a `run_workflow` runtime (`args`, `phase`, `agent`) that this harness does not expose; the dossier was produced by running the same script under a thin stub wrapper. That worked, but the next Judge session should not need to reverse-engineer it.

VERDICT: MAJOR_REVISION

---

## Clerk's Docket & PID Mandate

- **Round:** `1` | **Judge Verdict:** `MAJOR_REVISION` | **Residual Defects:** `S0=4`, `S1=2`, `S2=0`

### Open Defects (`case_ledger.json`)

- **`D1` (`S0`, `rounds_open=1`, remedy=`structural`):** No lead, scope, or inclusion criteria; page does not distinguish itself from Tier list of aging theories by falsifiability; opens directly with the table
- **`D2` (`S0`, `rounds_open=1`, remedy=`section`):** Primary-source backfires: CTVT age >10,000 years contradicts cited Baez-Ortega 2019 (approx 6,220 years, HPDI to approx 8,500); serial-cloning generation 27-58 claim cited to Wakayama 2013 which stopped at generation 25, correct source is Wakayama 2026 Nat Commun 17:2495
- **`D3` (`S0`, `rounds_open=1`, remedy=`structural`):** Eleven of 17 rows uncited and several overbroad or false as stated: antioxidant blanket ignores Schriner 2005 mCAT; Peto row uncited and contested by Butler 2025; Gompertz 'most vertebrates' unqualified; common-traits row vague with clade counterexamples; frailty row inverts Hamilton selection-shadow logic; social-insect same-genome claim overbroad; caloric-restriction row welds Longevity winter records to an unrelated conclusion; vitrification row uncited with invented 'cosmic death date ledger' target
- **`D4` (`S0`, `rounds_open=1`, remedy=`structural`):** Methodological notes disproportionate (all prose and refs 7-10 for one row) and mismatched: Volkova 2020 C. elegans study cannot support mammalian methylation partition because C. elegans lacks 5mC DNA methylation; Nov 2026 bioRxiv preprint carries precise 24.3 percent figure as load-bearing evidence
- **`D5` (`S1`, `rounds_open=1`, remedy=`section`):** Prose craft below FL standard: contractions, slash-stuffing, mechanical 'Falsifies' capitalization template, verbless fragments in row 17, inconsistent reference formatting (volumes/pages/PMID present in refs 8-10, absent in 2, 3, 5)
- **`D6` (`S1`, `rounds_open=1`, remedy=`section`):** Mobile rendering: 390px screenshot cuts off third table column at right edge despite preflight reporting no page scroll; table needs responsive overflow handling and preflight needs a container-overflow check

### Non-Blocking `S2` Nits Parked Until `S0` Clears

- Reference formatting consistency (volumes/pages) is tracked inside D5 rather than as a separate S2 list because S0 defects are present.

### Active Settled Decisions (Law of the Case ADRs)

- **`ADR1` (Canonical-home factoring, Round 1):** Page remains a single falsification matrix; mechanisms stay on linked neighbors (Peto's paradox, Mortality rate models, Disposable soma theory, Longevity winter, CTVT, IGF-1). Rows stay one observation plus excluded proposition.
- **`ADR2` (Naive-model qualifier, Round 1):** 'Naive' qualifier retained only where the exact excluded proposition is spelled out in the cell. Invented targets with no holders (cosmic death date ledger) are deleted; the vitrification constraint is restated against calendar-time-independent aging models.
- **`ADR3` (Citation floor and contested rows, Round 1):** Every row carries at least one peer-reviewed primary citation for FL. Contested rows (Peto, antioxidants, parabiosis) state effect size and name the counter-evidence (Butler 2025, Schriner 2005 mCAT exception, shared-organ confound) inside the cell.
- **`ADR4` (Methodological notes scope, Round 1):** Notes shrink to the methylation-clock partition (Kabacik 2022 vs Yang 2023). Volkova 2020 is removed from the methylation argument (C. elegans has no 5mC); the Nov 2026 preprint is demoted to preliminary/non-load-bearing or removed; the negative row claim rests on Kabacik 2022.

### IT Admin Maintenance (Clerk)

- Recorded in Judge opinion Tool/Environment Hiccups: (1) verify_article_render.mjs mobile preflight must check table container overflow at 390px, not page scroll width only - not fixed in this ruling to avoid scope creep into tooling during the edit round; (2) run_court.py requires a run_workflow runtime stub in this harness - dossier produced via thin wrapper, documented for Court IT follow-up. No exemplar curation needed: FL exemplars already cached in .agents/wiki-court-exemplars/FL/.
