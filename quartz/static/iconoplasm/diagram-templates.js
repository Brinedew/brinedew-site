import {
  addCompartmentNode,
  addGaugeNode,
  addGeneNode,
  addMoleculeNode,
  addTextNode,
  connectGeneNodes,
  createDiagramDocument,
} from "./diagram-document.js?v=6bebf5bfb03a67ae"

// B-1050: the canvas templates. Each one is a kind of chart from the owner's
// own writing, so the names are the owner's:
//
// - Faction chart: genes as agents in factions, one bin per pathway state
//   (left "off", right "on"), compartments mirrored top to bottom, inputs near
//   the top and outputs near the bottom, two arrow kinds only. The cast is the
//   owner's "oncogene-induced apoptosis" from "Mnemonic portraits for 19,023
//   human genes" (What next?).
// - Control variable chart: one abstract variable (a gauge) in the middle and four
//   quadrants around it: upstream that lowers it, upstream that raises it,
//   downstream that runs when it is low, and when it is high. PIP3 : PIP2 is the
//   owner's own example (2026-10-08).
// - Mechanism chart: parts and activities joined into one causal chain from
//   input to output ("Types of explanations in biology"), on EGFR-MAPK.
//
// Every layout is placed by hand and checked by diagram-templates.test.js: no
// two shapes overlap, no arrow runs along another, and no arrow crosses a
// portrait it does not join.

const GENE_WIDTH = 128
const ON = "#1b7269"
const OFF = "#a24834"
const ENVELOPE = "#1b7269"

const MIRRORED_BANDS = [
  // [shape, label, y, height, colour]
  ["membrane", "Plasma membrane", 104, 24, "#cbd5e1"],
  ["membrane", "Nuclear envelope", 392, 24, "#cbd5e1"],
  ["membrane", "Nuclear envelope", 848, 24, "#cbd5e1"],
  ["membrane", "Plasma membrane", 1148, 24, "#cbd5e1"],
]

const REGION_LABELS = [
  // [text, y, x?] — paired tightly above & below each divider (mid-y: 116, 404, 860, 1160)
  // with >=12px box clearance between stacked labels.
  ["EXTRACELLULAR", 80, 66],
  ["CYTOPLASM", 120, 66],
  ["CYTOPLASM", 368, 66],
  ["NUCLEUS", 408, 66],
  ["NUCLEUS", 824, 66],
  ["CYTOPLASM", 864, 66],
  ["CYTOPLASM", 1124, 66],
  ["EXTRACELLULAR", 1164, 66],
]

export const DIAGRAM_TEMPLATES = Object.freeze([
  Object.freeze({
    id: "faction",
    name: "Faction chart",
    category: "Faction charts",
    subject: "Oncogene-induced apoptosis",
    json: true,
    page: { width: 1600, height: 1280 },
    background: "white",
    bins: [
      ["Restart the cycle", 50, 24, 740, 1232, OFF, "#fdf5f3"],
      ["Collapse the world", 810, 24, 740, 1232, ON, "#f3faf8"],
    ],
    bands: MIRRORED_BANDS,
    regions: REGION_LABELS,
    genes: [
      ["HRAS", 560, 72],
      ["MYC", 200, 480],
      ["MDM2", 520, 650],
      ["BCL2", 520, 920],
      ["TP53", 1000, 540],
      ["BBC3", 940, 920],
      ["BAX", 1240, 920],
    ],
    molecules: [],
    edges: [
      ["HRAS", "MYC", "activation", "", [], OFF],
      ["MYC", "TP53", "activation", "oncogenic stress", [], OFF],
      ["MDM2", "TP53", "inhibition", "", [], OFF],
      [
        "TP53",
        "MDM2",
        "activation",
        "",
        [
          { x: 1064, y: 830 },
          { x: 616, y: 830 },
        ],
        ON,
      ],
      ["TP53", "BBC3", "activation", "", [], ON],
      ["TP53", "BAX", "activation", "", [], ON],
      ["BBC3", "BCL2", "inhibition", "", [], ON],
      [
        "BCL2",
        "BAX",
        "inhibition",
        "",
        [
          { x: 584, y: 1112 },
          { x: 1304, y: 1112 },
        ],
        OFF,
      ],
    ],
  }),
  Object.freeze({
    id: "smad",
    name: "Faction chart",
    category: "Faction charts",
    subject: "SMAD signaling",
    json: true,
    page: { width: 1080, height: 1360 },
  }),
  Object.freeze({
    id: "notch",
    name: "Faction chart",
    category: "Faction charts",
    subject: "Notch signaling",
    json: true,
    page: { width: 1040, height: 1240 },
  }),
  Object.freeze({
    id: "wnt",
    name: "Faction chart",
    category: "Faction charts",
    subject: "Wnt signaling",
    json: true,
    page: { width: 1286, height: 1304 },
  }),
  Object.freeze({
    id: "mtor",
    name: "Faction chart",
    category: "Faction charts",
    subject: "mTOR signaling",
    json: true,
    page: { width: 1040, height: 1310 },
  }),
  Object.freeze({
    id: "hedgehog",
    name: "Faction chart",
    category: "Faction charts",
    subject: "Hedgehog signaling",
    json: true,
    page: { width: 1040, height: 1350 },
  }),
  Object.freeze({
    id: "dna-licensing",
    name: "Faction chart",
    category: "Faction charts",
    subject: "DNA replication licensing",
    json: true,
    page: { width: 1020, height: 1380 },
  }),
  Object.freeze({
    id: "g1s",
    name: "Faction chart",
    category: "Faction charts",
    subject: "G1–S checkpoint",
    json: true,
    page: { width: 1020, height: 1268 },
  }),
  Object.freeze({
    id: "nuclear-envelope",
    name: "Faction chart",
    category: "Faction charts",
    subject: "Nuclear envelope & progeria",
    json: true,
    page: { width: 1040, height: 1080 },
  }),
  Object.freeze({
    id: "ureteric-bud",
    name: "Faction chart",
    category: "Faction charts",
    subject: "Ureteric bud development",
    json: true,
    page: { width: 1060, height: 1436 },
  }),
  Object.freeze({
    id: "control-variable",
    name: "Control variable chart",
    category: "Control variable charts",
    subject: "PIP₃ : PIP₂",
    json: true,
    page: { width: 1400, height: 1000 },
    // B-1051: upstream arrows come in at the variable's top and downstream
    // ones leave from its bottom, each at its own point (the owner's example).
    lines: "top-to-bottom",
    bins: [
      ["Upstream: lowers PIP₃", 40, 40, 640, 350, OFF, "", "left"],
      ["Upstream: raises PIP₃", 720, 40, 640, 350, ON, "", "right"],
      ["Downstream: runs when PIP₃ is low", 40, 610, 640, 350, OFF, "", "left"],
      ["Downstream: runs when PIP₃ is high", 720, 610, 640, 350, ON, "", "right"],
    ],
    bands: [],
    regions: [],
    genes: [
      ["PTEN", 170, 170],
      ["INPP5D", 420, 170],
      ["PIK3CA", 850, 170],
      ["PIK3R1", 1100, 170],
      ["FOXO3", 170, 730],
      ["GSK3B", 420, 730],
      ["PDPK1", 850, 730],
      ["AKT1", 1100, 730],
    ],
    molecules: [],
    // The variable is a gauge (B-1051): lowering inputs land on the left of
    // its top, raising ones on the right, and what runs when it is low or
    // high leaves from the matching half of its bottom.
    gauges: [["variable", "PIP₃ : PIP₂", 550, 405, 300, 190]],
    edges: [
      ["PTEN", "variable", "inhibition", "", [], OFF],
      ["INPP5D", "variable", "inhibition", "", [], OFF],
      ["PIK3CA", "variable", "activation", "", [], ON],
      ["PIK3R1", "variable", "activation", "", [], ON],
      ["variable", "FOXO3", "inhibition", ""],
      ["variable", "GSK3B", "inhibition", ""],
      ["variable", "PDPK1", "activation", ""],
      ["variable", "AKT1", "activation", ""],
    ],
  }),
  Object.freeze({
    id: "mechanism",
    name: "Mechanism chart",
    category: "Mechanism charts",
    subject: "EGFR–MAPK signaling",
    json: true,
    page: { width: 1400, height: 900 },
    bins: [],
    bands: [["membrane", "Plasma membrane", 170, 60, ""]],
    nucleus: [640, 600, 700, 270],
    regions: [],
    genes: [
      ["EGFR", 100, 130],
      ["KRAS", 520, 130],
      ["GRB2", 180, 360],
      ["SOS1", 350, 360],
      ["BRAF", 680, 360],
      ["MAP2K1", 860, 360],
      ["MAPK1", 1040, 360],
      ["DUSP6", 1220, 360],
      ["ELK1", 820, 690],
      ["FOS", 1040, 690],
    ],
    geneWidth: 104,
    molecules: [],
    edges: [
      ["EGFR", "GRB2", "association", ""],
      ["GRB2", "SOS1", "association", ""],
      ["SOS1", "KRAS", "activation", "GEF"],
      ["KRAS", "BRAF", "activation", ""],
      ["BRAF", "MAP2K1", "phosphorylation", ""],
      ["MAP2K1", "MAPK1", "phosphorylation", ""],
      ["MAPK1", "ELK1", "phosphorylation", ""],
      ["ELK1", "FOS", "expression", ""],
      ["DUSP6", "MAPK1", "dephosphorylation", ""],
      [
        "MAPK1",
        "SOS1",
        "inhibition",
        "negative feedback",
        [
          { x: 1092, y: 560 },
          { x: 402, y: 560 },
        ],
      ],
    ],
  }),
])

// The template library shows a crisp 960 px wide WebP picture of each
// template (studio/templates/<id>.webp) and lazy-loads its full Studio v5 JSON
// (studio/templates/<id>.json) on Insert. Regenerate via sync-studio-templates.mjs.
export function templateThumbnail(id) {
  return new URL(`./studio/templates/${id}.webp`, import.meta.url).href
}

export function templateDocumentUrl(id) {
  return new URL(`./studio/templates/${id}.json`, import.meta.url).href
}

export function diagramTemplate(id) {
  return DIAGRAM_TEMPLATES.find((template) => template.id === id) || null
}

export function templateSymbols(id) {
  return (diagramTemplate(id)?.genes || []).map(([symbol]) => symbol)
}

// Builds the page. `assets` maps a symbol to its resolved blot; a gene the
// resolver could not find is left out together with its relationships.
export function buildTemplateDocument(id, assets, { documentId } = {}) {
  const template = diagramTemplate(id)
  if (!template) throw new RangeError(`Unknown template: ${id}`)
  if (!Array.isArray(template.genes)) {
    throw new RangeError(`Template ${id} is JSON-backed; load it via templateDocumentUrl(${id}).`)
  }
  const width = template.geneWidth || GENE_WIDTH
  let document = createDiagramDocument({
    id: documentId,
    title: template.subject,
    width: template.page.width,
    height: template.page.height,
    background: template.background || "paper",
    lines: template.lines || "free",
  })
  // Background to foreground: faction bins and sub-region washes first, then
  // membrane dividers, region names, molecules and portraits; arrows draw last.
  for (const [
    label,
    x,
    y,
    binWidth,
    binHeight,
    color,
    fill = "",
    label_align = "",
  ] of template.bins) {
    document = addCompartmentNode(document, {
      shape: "faction",
      label,
      x,
      y,
      width: binWidth,
      height: binHeight,
      color,
      fill,
      label_align,
    }).document
  }
  for (const [shape, label, y, height, color] of template.bands) {
    document = addCompartmentNode(document, {
      shape,
      label,
      x: 0,
      y,
      width: template.page.width,
      height,
      color,
    }).document
  }
  if (template.nucleus) {
    const [x, y, nucleusWidth, nucleusHeight] = template.nucleus
    document = addCompartmentNode(document, {
      id: "compartment-nucleus",
      shape: "nucleus",
      x,
      y,
      width: nucleusWidth,
      height: nucleusHeight,
    }).document
  }
  for (const [text, y, x = 66] of template.regions) {
    document = addTextNode(document, {
      text,
      x,
      y,
      width: 180,
      height: 28,
      font_size: 11,
      bold: true,
      color: "#64748b",
    }).document
  }
  const ids = new Map()
  for (const [
    key,
    label,
    x,
    y,
    moleculeWidth,
    moleculeHeight,
    fill = "",
    color = "",
    step = 0,
  ] of template.molecules) {
    const added = addMoleculeNode(document, {
      id: `molecule-${key}`,
      label,
      x,
      y,
      width: moleculeWidth,
      height: moleculeHeight,
      font_size: fill ? 13 : 22,
      fill,
      color,
      step,
    })
    document = added.document
    ids.set(key, added.node.id)
  }
  for (const [key, label, x, y, gaugeWidth, gaugeHeight] of template.gauges || []) {
    const added = addGaugeNode(document, {
      id: `gauge-${key}`,
      label,
      x,
      y,
      width: gaugeWidth,
      height: gaugeHeight,
    })
    document = added.document
    ids.set(key, added.node.id)
  }
  for (const [symbol, x, y, step = 0] of template.genes) {
    const asset = assets.get(symbol)
    if (!asset) continue
    const added = addGeneNode(document, {
      id: `gene-${symbol.toLowerCase()}`,
      symbol,
      asset,
      x,
      y,
      width,
      step,
    })
    document = added.document
    ids.set(symbol, added.node.id)
  }
  for (const [from, to, kind, label, vertices = [], color = "", pattern = ""] of template.edges) {
    if (!ids.has(from) || !ids.has(to)) continue
    const isTopToBottom = template.lines === "top-to-bottom"
    document = connectGeneNodes(document, {
      from: ids.get(from),
      to: ids.get(to),
      kind,
      label,
      color,
      pattern,
      source_side: isTopToBottom ? "bottom" : "",
      target_side: isTopToBottom ? "top" : "",
      jumps: template.category === "Faction charts" ? "gap" : "none",
      label_position: vertices.length ? "below" : "above",
      vertices,
    }).document
  }
  return document
}
