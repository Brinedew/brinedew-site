import {
  addCompartmentNode,
  addGaugeNode,
  addGeneNode,
  addMoleculeNode,
  addTextNode,
  connectGeneNodes,
  createDiagramDocument,
} from "./diagram-document.js?v=660203c08375075e"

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
  // [text, y, x?]
  ["EXTRACELLULAR", 52, 66],
  ["CYTOPLASM", 132, 66],
  ["NUCLEUS", 424, 66],
  ["CYTOPLASM", 880, 66],
  ["EXTRACELLULAR", 1180, 66],
]

export const DIAGRAM_TEMPLATES = Object.freeze([
  Object.freeze({
    id: "faction",
    name: "Faction chart",
    category: "Faction charts",
    subject: "Oncogene-induced apoptosis",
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
    name: "Two-arm faction chart",
    category: "Faction charts",
    subject: "SMAD signaling",
    page: { width: 1080, height: 1360 },
    background: "white",
    lines: {
      routing: "orthogonal",
      source_side: "any",
      target_side: "any",
      spread: true,
      tbar: "square",
    },
    bins: [
      ["GROWTH-ARREST ARM", 14, 14, 342, 1332, "#0f766e", "#f3faf8"],
      ["SHARED SUPPLY & BRAKES", 372, 14, 336, 1332, "#9a3412", "#fdf5f3"],
      ["PATTERNING ARM", 752, 14, 314, 1332, "#1e4976", "#f3f7fd"],
      ["Arrest signal", 24, 62, 322, 186, "#0f5e59", "#e3f3ef"],
      ["Pattern signal", 762, 62, 294, 186, "#1e4976", "#e4eefb"],
      ["Arrest receptor", 24, 294, 322, 400, "#0f5e59", "#e3f3ef"],
      ["Receptor brake", 384, 294, 312, 400, "#9a3412", "#fae8e3"],
      ["Pattern receptor", 762, 294, 294, 190, "#1e4976", "#e4eefb"],
      ["Arrest messenger", 24, 706, 322, 200, "#0f5e59", "#e3f3ef"],
      ["Shared partner", 384, 706, 312, 200, "#334155", "#eef2f7"],
      ["Pattern messenger", 762, 706, 294, 200, "#1e4976", "#e4eefb"],
      ["Arrest genes", 24, 942, 322, 394, "#0f5e59", "#e3f3ef"],
      ["Nuclear reset", 384, 942, 312, 194, "#9a3412", "#fae8e3"],
      ["Nuclear cofactors", 384, 1148, 312, 188, "#9a3412", "#fae8e3"],
      ["Pattern genes", 762, 942, 294, 394, "#1e4976", "#e4eefb"],
    ],
    bands: [
      ["membrane", "", 252, 24, "#cbd5e1"],
      ["membrane", "", 484, 24, "#cbd5e1"],
      ["membrane", "Nuclear envelope", 900, 24, "#cbd5e1"],
    ],
    regions: [
      ["EXTRACELLULAR", 42, 28],
      ["EXTRACELLULAR", 232, 28],
      ["PLASMA MEMBRANE", 268, 28],
      ["PLASMA MEMBRANE", 466, 28],
      ["ENDOSOMES & CYTOSOL", 502, 28],
      ["ENDOSOMES & CYTOSOL", 878, 28],
      ["NUCLEUS", 918, 28],
    ],
    geneWidth: 102,
    molecules: [
      ["arrest-genes", "Arrest genes", 98, 1018, 144, 38, "#d5ebe6", "#0f5e59", 3],
      ["pattern-genes", "Pattern genes", 838, 1018, 144, 38, "#d8e4f7", "#1e4976", 3],
    ],
    genes: [
      ["TGFB1", 38, 88, 6],
      ["DCN", 228, 88, 8],
      ["BMP2", 780, 88, 6],
      ["NOG", 940, 88, 8],
      ["TGFBR2", 38, 322, 2],
      ["TGFBR1", 228, 322, 2],
      ["SMAD7", 402, 322, 5],
      ["SMURF1", 576, 322, 5],
      ["BMPR1A", 780, 322, 2],
      ["BMPR2", 940, 322, 2],
      ["ZFYVE9", 228, 538, 7],
      ["FKBP1A", 489, 538, 7],
      ["SMAD3", 228, 734, 3],
      ["SMAD4", 489, 734, 3],
      ["SMAD1", 780, 734, 3],
      ["SMAD6", 940, 734, 7],
      ["PPM1A", 398, 968, 4],
      ["CDK8", 580, 968, 4],
      ["CDKN1A", 119, 1178, 6],
      ["EP300", 398, 1178, 8],
      ["SKI", 580, 1178, 8],
      ["ID1", 859, 1178, 6],
    ],
    edges: [
      ["TGFBR2", "TGFBR1", "activation", "", [], "#0f766e"],
      ["BMPR2", "BMPR1A", "activation", "", [], "#26507d"],
      [
        "TGFBR1",
        "SMAD3",
        "activation",
        "",
        [
          { x: 210, y: 447 },
          { x: 210, y: 745 },
        ],
        "#0f766e",
      ],
      ["BMPR1A", "SMAD1", "activation", "", [], "#26507d"],
      ["SMAD3", "SMAD4", "activation", "", [], "#0f766e"],
      ["SMAD1", "SMAD4", "activation", "", [], "#26507d"],
      ["SMAD3", "arrest-genes", "activation", "", [{ x: 234, y: 944 }], "#0f766e"],
      [
        "SMAD1",
        "pattern-genes",
        "activation",
        "",
        [
          { x: 876, y: 910 },
          { x: 878, y: 990 },
          { x: 850, y: 990 },
        ],
        "#26507d",
      ],
      [
        "PPM1A",
        "SMAD3",
        "inhibition",
        "",
        [
          { x: 354, y: 979 },
          { x: 324, y: 979 },
        ],
        "#c25934",
      ],
      [
        "PPM1A",
        "SMAD1",
        "inhibition",
        "",
        [
          { x: 492, y: 918 },
          { x: 724, y: 918 },
          { x: 724, y: 859 },
        ],
        "#c25934",
      ],
      [
        "CDK8",
        "SMAD3",
        "inhibition",
        "",
        [
          { x: 588, y: 911 },
          { x: 368, y: 911 },
          { x: 368, y: 859 },
        ],
        "#c25934",
      ],
      [
        "CDK8",
        "SMAD1",
        "inhibition",
        "",
        [
          { x: 674, y: 952 },
          { x: 674, y: 925 },
          { x: 786, y: 925 },
        ],
        "#c25934",
      ],
      [
        "arrest-genes",
        "SMAD7",
        "indirect_effect",
        "",
        [
          { x: 378, y: 1026 },
          { x: 378, y: 586 },
          { x: 408, y: 586 },
        ],
        "#64748b",
        "dashed",
      ],
      [
        "pattern-genes",
        "SMAD7",
        "indirect_effect",
        "",
        [
          { x: 714, y: 1026 },
          { x: 714, y: 503 },
          { x: 498, y: 503 },
        ],
        "#64748b",
        "dashed",
      ],
      ["SMAD7", "TGFBR1", "inhibition", "", [], "#c25934"],
      [
        "SMAD7",
        "BMPR1A",
        "inhibition",
        "",
        [
          { x: 496, y: 306 },
          { x: 496, y: 284 },
          { x: 729, y: 284 },
          { x: 729, y: 371 },
        ],
        "#c25934",
      ],
      ["SMAD7", "SMURF1", "activation", "", [], "#c25934"],
      ["SMURF1", "BMPR1A", "inhibition", "", [], "#c25934"],
      [
        "SMURF1",
        "TGFBR1",
        "inhibition",
        "",
        [
          { x: 582, y: 492 },
          { x: 371, y: 492 },
          { x: 371, y: 371 },
        ],
        "#c25934",
      ],
      [
        "TGFB1",
        "TGFBR2",
        "activation",
        "",
        [
          { x: 10, y: 213 },
          { x: 10, y: 333 },
        ],
        "#0f766e",
      ],
      [
        "BMP2",
        "BMPR1A",
        "activation",
        "",
        [
          { x: 762, y: 213 },
          { x: 762, y: 333 },
        ],
        "#26507d",
      ],
      ["arrest-genes", "CDKN1A", "indirect_effect", "", [], "#64748b", "dashed"],
      ["pattern-genes", "ID1", "indirect_effect", "", [], "#64748b", "dashed"],
      [
        "FKBP1A",
        "TGFBR1",
        "inhibition",
        "",
        [
          { x: 361, y: 543 },
          { x: 361, y: 428 },
        ],
        "#c25934",
      ],
      [
        "FKBP1A",
        "BMPR1A",
        "inhibition",
        "",
        [
          { x: 729, y: 543 },
          { x: 729, y: 447 },
        ],
        "#c25934",
      ],
      [
        "ZFYVE9",
        "TGFBR1",
        "activation",
        "",
        [
          { x: 348, y: 543 },
          { x: 348, y: 447 },
        ],
        "#0f766e",
      ],
      [
        "ZFYVE9",
        "SMAD3",
        "activation",
        "",
        [
          { x: 348, y: 657 },
          { x: 348, y: 745 },
        ],
        "#0f766e",
      ],
      [
        "pattern-genes",
        "SMAD6",
        "indirect_effect",
        "",
        [
          { x: 1000, y: 1026 },
          { x: 1000, y: 952 },
          { x: 946, y: 952 },
        ],
        "#64748b",
        "dashed",
      ],
      [
        "SMAD6",
        "BMPR1A",
        "inhibition",
        "",
        [
          { x: 906, y: 745 },
          { x: 906, y: 447 },
        ],
        "#26507d",
      ],
      ["SMAD6", "SMAD1", "inhibition", "", [], "#26507d"],
      ["DCN", "TGFB1", "inhibition", "", [], "#0f766e"],
      ["NOG", "BMP2", "inhibition", "", [], "#26507d"],
      ["SMAD3", "EP300", "activation", "", [{ x: 310, y: 1189 }], "#0f766e"],
      [
        "SMAD1",
        "EP300",
        "activation",
        "",
        [
          { x: 800, y: 932 },
          { x: 704, y: 932 },
          { x: 704, y: 1146 },
          { x: 538, y: 1146 },
          { x: 538, y: 1189 },
        ],
        "#26507d",
      ],
      [
        "EP300",
        "arrest-genes",
        "activation",
        "",
        [
          { x: 320, y: 1208 },
          { x: 320, y: 1048 },
        ],
        "#64748b",
      ],
      [
        "EP300",
        "pattern-genes",
        "activation",
        "",
        [
          { x: 548, y: 1208 },
          { x: 548, y: 1156 },
          { x: 760, y: 1156 },
          { x: 760, y: 1048 },
        ],
        "#64748b",
      ],
      [
        "SKI",
        "SMAD4",
        "inhibition",
        "",
        [
          { x: 588, y: 1136 },
          { x: 562, y: 1136 },
          { x: 562, y: 904 },
          { x: 585, y: 904 },
        ],
        "#c25934",
      ],
    ],
  }),
  Object.freeze({
    id: "control-variable",
    name: "Control variable chart",
    category: "Control variable charts",
    subject: "PIP₃ : PIP₂",
    page: { width: 1400, height: 1000 },
    // B-1051: upstream arrows come in at the variable's top and downstream
    // ones leave from its bottom, each at its own point (the owner's example).
    lines: "top-to-bottom",
    bins: [
      ["Upstream: lowers PIP₃", 40, 40, 640, 350, OFF],
      ["Upstream: raises PIP₃", 720, 40, 640, 350, ON],
      ["Downstream: runs when PIP₃ is low", 40, 610, 640, 350, OFF],
      ["Downstream: runs when PIP₃ is high", 720, 610, 640, 350, ON],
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
      ["PTEN", "variable", "inhibition", ""],
      ["INPP5D", "variable", "inhibition", ""],
      ["PIK3CA", "variable", "activation", ""],
      ["PIK3R1", "variable", "activation", ""],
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

// The template library shows a picture of each template, as draw.io's does:
// the PNG export of the built page, scaled to 960 px wide (sharp in the magnifier)
// (studio/templates/<id>.webp). Regenerate it when a template's layout moves.
export function templateThumbnail(id) {
  return new URL(`./studio/templates/${id}.webp`, import.meta.url).href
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
  for (const [label, x, y, binWidth, binHeight, color, fill = ""] of template.bins) {
    document = addCompartmentNode(document, {
      shape: "faction",
      label,
      x,
      y,
      width: binWidth,
      height: binHeight,
      color,
      fill,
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
    document = connectGeneNodes(document, {
      from: ids.get(from),
      to: ids.get(to),
      kind,
      label,
      color,
      pattern,
      jumps: template.category === "Faction charts" ? "gap" : "none",
      label_position: vertices.length ? "below" : "above",
      vertices,
    }).document
  }
  return document
}
