import assert from "node:assert/strict"
import test from "node:test"

await import("./content-matcher.js")
await import("./content-lifecycle.js")

const matcherApi = globalThis.IconoplasmContentMatcher

function sampleCatalog() {
  return {
    GZMK: { n: "granzyme K", a: ["TRYP2", "PRSS"] },
    GZMM: { n: "granzyme M", a: ["MET1", "LMET1"] },
    CCNH: { n: "cyclin H", a: ["CycH"] },
    CCNB1: { n: "cyclin B1", a: ["CCNB"] },
    FLNA: { n: "filamin A" },
    LMNB1: { n: "lamin B1" },
    VIM: { n: "vimentin" },
    CDK1: { n: "cyclin dependent kinase 1", a: ["CDC28A"] },
    CD1A: { n: "CD1a molecule" },
    CD3D: { n: "CD3 delta subunit of T-cell receptor complex", a: ["CD3DELTA", "CD3δ", "CD3-δ"] },
    ADAM10: { n: "ADAM metallopeptidase domain 10", a: ["CD156C"] },
    LILRA1: { n: "leukocyte immunoglobulin like receptor A1", a: ["CD85i"] },
    MKI67: { n: "marker of proliferation Ki-67", a: ["Ki-67"] },
    POU5F1: { n: "POU class 5 homeobox 1", a: ["Oct4", "OCT-4"] },
    CGAS: { n: "cyclic GMP-AMP synthase" },
    RHOA: { n: "ras homolog family member A" },
    EGR1: { n: "early growth response 1" },
    HTT: { n: "huntingtin" },
    RPRM: { n: "reprimo, TP53 dependent G2 arrest mediator homolog", a: ["REPRIMO"] },
    IL1B: { n: "interleukin 1 beta", a: ["IL-1B", "IL1-BETA", "IL1-β"] },
    TGFB1: { n: "transforming growth factor beta 1", a: ["TGFbeta", "TGFβ"] },
    TGFA: { n: "transforming growth factor alpha" },
    IFNG: { n: "interferon gamma" },
    GSK3B: { n: "glycogen synthase kinase 3 beta" },
    EIF2S1: {
      n: "eukaryotic translation initiation factor 2 subunit alpha",
      a: ["EIF-2alpha", "EIF-2α"],
    },
    EIF2A: { n: "eukaryotic translation initiation factor 2A" },
    CEBPB: { n: "CCAAT enhancer binding protein beta", a: ["C/EBP-beta", "C/EBP-β"] },
    CDH1: { n: "cadherin 1", a: ["E-cadherin", "uvomorulin"] },
    ESPL1: { n: "extra spindle pole bodies like 1, separase", a: ["Separase"] },
    RB1: { n: "RB transcriptional corepressor 1", a: ["pRb"] },
    ACHE: { n: "acetylcholinesterase (Yt blood group)" },
    AQP1: { n: "aquaporin 1 (Colton blood group)" },
    AARS2: { n: "alanyl-tRNA synthetase 2, mitochondrial" },
    AKT1: { n: "AKT serine/threonine kinase 1" },
    AKT1S1: { n: "AKT1 substrate 1" },
    TP53: { n: "tumor protein p53", a: ["p53"] },
    PGP: { n: "phosphoglycolate phosphatase" },
    ABCB1: { n: "ATP binding cassette subfamily B member 1", a: ["PGP", "P-gp"] },
    NOLC1: { n: "nucleolar and coiled-body phosphoprotein 1", a: ["P130"] },
    RBL2: { n: "RB transcriptional corepressor like 2", a: ["p130"] },
    WAS: { n: "WASP actin nucleation promoting factor" },
    MET: { n: "MET proto-oncogene, receptor tyrosine kinase" },
    REST: { n: "RE1 silencing transcription factor" },
    MAGEE1: { n: "MAGE family member E1", a: ["DAMAGE"] },
  }
}

test("official gene names highlight across case, hyphen, Greek, and qualifier variations", () => {
  const matcher = matcherApi.createGeneMatcher(sampleCatalog())

  const cases = [
    ["Granzyme K and Granzyme M both cleave substrates.", ["Granzyme K:GZMK", "Granzyme M:GZMM"]],
    ["granzyme-M and granzyme k in NK cells", ["granzyme-M:GZMM", "granzyme k:GZMK"]],
    [
      "Cyclin-H, cyclin B1, Filamin A, Lamin B1, and vimentin",
      ["Cyclin-H:CCNH", "cyclin B1:CCNB1", "Filamin A:FLNA", "Lamin B1:LMNB1", "vimentin:VIM"],
    ],
    ["Interleukin-1β and interferon gamma", ["Interleukin-1β:IL1B", "interferon gamma:IFNG"]],
    ["acetylcholinesterase and aquaporin 1", ["acetylcholinesterase:ACHE", "aquaporin 1:AQP1"]],
    [
      "Long IUPAC names like Ectonucleoside triphosphate diphosphohydrolase 1 (ENTPD1) or alanyl-tRNA synthetase 2 stay quiet.",
      [],
    ],
  ]

  for (const [text, expected] of cases) {
    assert.deepEqual(
      matcher.findMatches(text).map(({ text: t, symbol }) => `${t}:${symbol}`),
      expected,
      `mismatch for: ${text}`,
    )
  }
})

test("relaxed symbol and alias rules match minor case, hyphen, Greek, and plural variations", () => {
  const matcher = matcherApi.createGeneMatcher(sampleCatalog())

  const cases = [
    [
      "Cdk1, CD1a, CD3d, cGAS, GzmK, GzmM, RhoA, EGR-1, Htt",
      [
        "Cdk1:CDK1",
        "CD1a:CD1A",
        "CD3d:CD3D",
        "cGAS:CGAS",
        "GzmK:GZMK",
        "GzmM:GZMM",
        "RhoA:RHOA",
        "EGR-1:EGR1",
        "Htt:HTT",
      ],
    ],
    ["Cdk1-dependent and Egr-1-mediated transcription", ["Cdk1:CDK1", "Egr-1:EGR1"]],
    [
      "CD156c, CD85I, Ki67, OCT4, C/EBPβ, TGF-β, IL-1β, Reprimo, pRB",
      [
        "CD156c:ADAM10",
        "CD85I:LILRA1",
        "Ki67:MKI67",
        "OCT4:POU5F1",
        "C/EBPβ:CEBPB",
        "TGF-β:TGFB1",
        "IL-1β:IL1B",
        "Reprimo:RPRM",
        "pRB:RB1",
      ],
    ],
    ["GSK3β, GSK-3β, TGF-α, IFN-γ", ["GSK3β:GSK3B", "GSK-3β:GSK3B", "TGF-α:TGFA", "IFN-γ:IFNG"]],
    [
      "E-cadherin, E-Cadherin, E cadherin, E Cadherins, e-cadherins, separase, separases",
      [
        "E-cadherin:CDH1",
        "E-Cadherin:CDH1",
        "E cadherin:CDH1",
        "E Cadherins:CDH1",
        "e-cadherins:CDH1",
        "separase:ESPL1",
        "separases:ESPL1",
      ],
    ],
  ]

  for (const [text, expected] of cases) {
    assert.deepEqual(
      matcher.findMatches(text).map(({ text: t, symbol }) => `${t}:${symbol}`),
      expected,
      `mismatch for: ${text}`,
    )
  }
})

test("zero gene-gene collisions across Greek subunits, case-distinct aliases, and canonical symbols", () => {
  const matcher = matcherApi.createGeneMatcher({
    ...sampleCatalog(),
    GENE1: { n: "example factor one", a: ["DUP-1"] },
    GENE2: { n: "example factor two", a: ["dup1"] },
    PREF1: { n: "shared prefix protein, isoform A" },
    PREF2: { n: "shared prefix protein, isoform B" },
  })

  // eIF2α belongs to EIF2S1, while EIF2A stays EIF2A (no Greek-to-ASCII-letter collision).
  assert.deepEqual(
    matcher.findMatches("eIF2α and EIF2A").map(({ text, symbol }) => `${text}:${symbol}`),
    ["eIF2α:EIF2S1", "EIF2A:EIF2A"],
  )

  // Case-distinct aliases retain deterministic owners in Tier 2, and colliding relaxed form is dropped.
  assert.deepEqual(
    matcher.findMatches("P130 p130 P-130").map(({ text, symbol }) => `${text}:${symbol}`),
    ["P130:NOLC1", "p130:RBL2"],
  )

  // Canonical symbol PGP owns "pgp", while hyphenated P-gp stays distinct for ABCB1
  // (smart hyphen folding preserves letter-letter hyphens so P-gp does not collide with PGP).
  assert.deepEqual(
    matcher.findMatches("PGP and P-gp and Pgp").map(({ text, symbol }) => `${text}:${symbol}`),
    ["PGP:PGP", "P-gp:ABCB1", "Pgp:PGP"],
  )

  // Relaxed multi-gene alias collision ("DUP-1" vs "dup1") is dropped from relaxed matching.
  assert.deepEqual(matcher.findMatches("Dup-1 dup-1 Dup1"), [])

  // Ambiguous comma-stripped prefix shared by PREF1 and PREF2 is dropped cleanly.
  assert.deepEqual(matcher.findMatches("shared prefix protein"), [])
})

test("prose stopwords and blocklist suppression apply across all recognition tiers", () => {
  const matcher = matcherApi.createGeneMatcher(sampleCatalog(), {
    blocklist: ["GRANZYME M", "Cdk1"],
  })

  // Blocklist suppresses gene names and relaxed symbols.
  assert.deepEqual(matcher.findMatches("Granzyme M and Cdk1 and CDK1"), [])

  // Common English stopwords and all-caps acronym aliases stay quiet in lowercase prose,
  // while ALL-CAPS canonical symbols still highlight.
  assert.deepEqual(
    matcher
      .findMatches("It was met with rest and DNA damage, while WAS and MET and REST highlight.")
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["WAS:WAS", "MET:MET", "REST:REST"],
  )
})

test("cooperative matcher stays lexically identical to synchronous matcher across all 4 tiers", async () => {
  const genes = sampleCatalog()
  const sync = matcherApi.createGeneMatcher(genes)
  let clock = 0
  const callbacks = []
  const pending = matcherApi.createGeneMatcherCooperatively(
    genes,
    {},
    {
      performance: { now: () => clock++ },
      requestIdleCallback(cb) {
        callbacks.push(cb)
      },
    },
  )
  while (callbacks.length) {
    callbacks.shift()({ timeRemaining: () => 20 })
  }
  const asyncMatcher = await pending
  const sample =
    "Granzyme M, granzyme K, Cdk1, GSK3β, eIF2α, EIF2A, E-cadherins, Interleukin-1β, acetylcholinesterase, P130, p130"
  assert.deepEqual(asyncMatcher.findMatches(sample), sync.findMatches(sample))
})

test("B-1337 principled lexical and contextual guards prevent trigger-happy false positives", () => {
  const matcher = matcherApi.createGeneMatcher(
    {
      ...sampleCatalog(),
      TNF: { n: "tumor necrosis factor", a: ["TNF-alpha"] },
      NGF: { n: "nerve growth factor" },
      IZUMO1R: { n: "IZUMO1 receptor, JUNO", a: ["JUNO"] },
      CD22: { n: "CD22 molecule" },
      CARTPT: { n: "CART prepropeptide", a: ["CART"] },
      ENTPD1: { n: "ectonucleoside triphosphate diphosphohydrolase 1" },
      TF: { n: "transferrin" },
      TFRC: { n: "transferrin receptor", a: ["TfR1"] },
      CEACAM1: { n: "CEA cell adhesion molecule 1" },
      CADM1: { n: "cell adhesion molecule 1" },
      ITGB1: { n: "integrin subunit beta 1", a: ["CD29"] },
      ITGB3: { n: "integrin subunit beta 3", a: ["CD61"] },
      BHLHE22: { n: "basic helix-loop-helix family member e22", a: ["Beta3"] },
      PSMB5: { n: "proteasome 20S subunit beta 5", a: ["beta-5"] },
      PREB: { n: "prolactin regulatory element binding" },
      GFER: { n: "growth factor, augmenter of liver regeneration" },
      BMPR2: { n: "bone morphogenetic protein receptor type 2", a: ["T-ALK"] },
      APC: { n: "APC regulator of WNT signaling pathway" },
      CDC20: { n: "cell division cycle 20" },
      INS: { n: "insulin" },
      ADA: { n: "adenosine deaminase" },
      MYC: { n: "MYC proto-oncogene, bHLH transcription factor" },
      PTEN: { n: "phosphatase and tensin homolog" },
      SLC33A1: { n: "solute carrier family 33 member 1", a: ["AT-1"] },
      WDHD1: { n: "WD repeat and HMG-box DNA binding protein 1", a: ["AND-1"] },
      ERBB2: { n: "erb-b2 receptor tyrosine kinase 2", a: ["HER-2", "HER2"] },
      RHO: { n: "rhodopsin" },
      CHMP5: { n: "charged multivesicular body protein 5", a: ["Spike"] },
      CACFD1: { n: "calcium channel flower domain containing 1", a: ["Flower"] },
    },
    { blocklist: ["APC/C", "CART", "SPIKE", "FLOWER"] },
  )

  // 1. Smart hyphen folding preserves letter-letter hyphens (CAR-T, pre-B, T-ALK vs Talk)
  //    while Title Case biological symbols/aliases remain matched (blocklist handles words like JUNO).
  assert.deepEqual(
    matcher
      .findMatches("Currently Juno Therapeutics has an anti-CD22 CAR-T in development.")
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["Juno:IZUMO1R", "CD22:CD22"],
  )
  assert.deepEqual(matcher.findMatches("that facilitates pre-B-cell growth."), [])
  assert.deepEqual(matcher.findMatches("Article Talk Read Edit View history"), [])
  assert.deepEqual(
    matcher.findMatches("T-ALK signaling").map(({ text, symbol }) => `${text}:${symbol}`),
    ["T-ALK:BMPR2"],
  )
  assert.deepEqual(
    matcher
      .findMatches("Myc and Pten regulate proliferation.")
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["Myc:MYC", "Pten:PTEN"],
  )

  // 2. Bare Greek-subunit aliases (Beta3, beta-5) never hijack integrin subunits
  assert.deepEqual(
    matcher
      .findMatches("integrin β1 (CD29), β3 (CD61), β5, β6, or β8")
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["CD29:ITGB1", "CD61:ITGB3"],
  )

  // 3. No comma-truncated or 3+/4+-word gene.n sprawl or auto-pluralized gene.n families
  assert.deepEqual(matcher.findMatches("Growth Factors & Receptor Tyrosine Kinases"), [])
  assert.deepEqual(
    matcher
      .findMatches("Also known as Ectonucleoside triphosphate diphosphohydrolase 1 (ENTPD1).")
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["ENTPD1:ENTPD1"],
  )
  assert.deepEqual(
    matcher
      .findMatches("CEACAM1 (Carcinoembryonic antigen-related cell adhesion molecule 1)")
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["CEACAM1:CEACAM1"],
  )
  assert.deepEqual(
    matcher
      .findMatches(
        "The tumor necrosis factor receptor superfamily (TNFRSF) binds tumor necrosis factors (TNFs). Except nerve growth factor (NGF), all match TNF-alpha.",
      )
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["NGF:NGF", "TNF-alpha:TNF"],
  )

  // 4. Contextual ligand-before-receptor (including across inline links), compound head-noun,
  //    trailing isoform digit, and redundant appositive name deduplication
  assert.deepEqual(
    matcher.findMatches("Transferrin", {
      before: "CD71 | ",
      after: " receptor (Transferrin receptor protein 1 - TfR1)",
    }),
    [],
  )
  assert.deepEqual(
    matcher
      .findMatches(" receptor (Transferrin receptor protein 1 - TfR1)", {
        before: "CD71 | Transferrin",
        after: "",
      })
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["TfR1:TFRC"],
  )
  assert.deepEqual(
    matcher
      .findMatches(
        "Transferrin binds transferrin receptor, not transferrin receptor 2; insulin-like growth factor is not insulin; adenosine deaminase 2 differs from adenosine deaminase.",
      )
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["Transferrin:TF", "transferrin receptor:TFRC", "insulin:INS", "adenosine deaminase:ADA"],
  )

  // 5. Cross-tag blocklist union prevents adjacent <sup> text from hiding local APC/C block
  assert.deepEqual(matcher.findMatches("APC/C", { before: "by ", after: "Cdc20 inactivation" }), [])
  assert.deepEqual(
    matcher
      .findMatches("Cdc20", { before: "by APC/C", after: " inactivation" })
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["Cdc20:CDC20"],
  )

  // 6. Hyphenated ALL-CAPS acronym+digit aliases ("AT-1", "AND-1", "HER-2") do not leak into
  //    lowercase space-separated prose ("at 1", "and 1", "her 2") while keeping hyphen/compact hits.
  assert.deepEqual(matcher.findMatches("measured at 1 mM between 0 and 1 for her 2 mice"), [])
  assert.deepEqual(
    matcher
      .findMatches("AT-1, AND-1, HER-2, and HER2")
      .map(({ text, symbol }) => `${text}:${symbol}`),
    ["AT-1:SLC33A1", "AND-1:WDHD1", "HER-2:ERBB2", "HER2:ERBB2"],
  )

  // 7. Bare Greek characters ("ρ", "Ρ") never fold into canonical symbols like RHO,
  //    while "RHO" / "Rho" and prefixed Greek tokens ("TGF-β", "GSK3β") keep matching.
  assert.deepEqual(matcher.findMatches("Spearman ρ = 0.85 and Ρ > 0.5"), [])
  assert.deepEqual(
    matcher.findMatches("RHO and Rho").map(({ text, symbol }) => `${text}:${symbol}`),
    ["RHO:RHO", "Rho:RHO"],
  )

  // 8. Blocklisting a singular word alias ("SPIKE", "FLOWER") also suppresses its auto-pluralized forms.
  assert.deepEqual(matcher.findMatches("spikes, Spikes, SPIKES, flowers, and Flowers"), [])
})
