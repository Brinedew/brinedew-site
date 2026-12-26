// Shared, browser-safe pathway core bridging Iconoplasm Diagram Studio and
// Brinedew's declarative Intro Grand Map pipeline (`scripts/build-intro-map.mjs`
// + `scripts/intro-map-specs/<id>.json`).
//
// Zero Node builtins: runs identically inside Studio (browser ESM) and Node tests.
// Preserves IPD-003: gene nodes always receive canonical Studio blot assets
// from the caller's resolver rather than inventing parallel image identities.
import {
  addCompartmentNode,
  addGeneNode,
  addMoleculeNode,
  addTextNode,
  connectGeneNodes,
  createDiagramDocument,
  normalizeGeneSymbol,
  relationshipKind,
} from "./diagram-document.js?v=128a1dcb637288b1"

export const DEFAULT_INTRO_PALETTE = Object.freeze({
  teal: { stroke: "#0f766e", tone: "#0f5e59" },
  rust: { stroke: "#c25934", tone: "#9a3412" },
  navy: { stroke: "#26507d", tone: "#1e4976" },
  ochre: { stroke: "#b4651e", tone: "#8a4b0f" },
  gold: { stroke: "#b3741b", tone: "#854d0e" },
  coral: { stroke: "#c44d5b", tone: "#9f1239" },
  slate: { stroke: "#64748b", tone: "#334155" },
})

const SIDE_SET = new Set(["top", "bottom", "left", "right"])

function slugId(value, fallback = "pathway") {
  const s = String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
  return s || fallback
}

function hexStroke(palette, key) {
  return (palette && palette[key] && palette[key].stroke) || DEFAULT_INTRO_PALETTE.slate.stroke
}

function nearestPaletteKey(hex, palette = DEFAULT_INTRO_PALETTE) {
  const target = String(hex || "").toLowerCase()
  if (!target) return ""
  for (const [key, entry] of Object.entries(palette)) {
    if (String(entry?.stroke || "").toLowerCase() === target) return key
    if (String(entry?.tone || "").toLowerCase() === target) return key
  }
  return ""
}

function validHex(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value).toLowerCase() : fallback
}

function segHitsBox(x1, y1, x2, y2, box) {
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  for (const [p, q] of [
    [-dx, x1 - box.x],
    [dx, box.x + box.width - x1],
    [-dy, y1 - box.y],
    [dy, box.y + box.height - y1],
  ]) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false
    } else {
      const t = q / p
      if (p < 0) {
        if (t > t1) return false
        if (t > t0) t0 = t
      } else {
        if (t < t0) return false
        if (t < t1) t1 = t
      }
    }
  }
  return t0 <= t1
}

function segIntersect(a, b) {
  const dx1 = a[2] - a[0]
  const dy1 = a[3] - a[1]
  const dx2 = b[2] - b[0]
  const dy2 = b[3] - b[1]
  const denom = dx1 * dy2 - dy1 * dx2
  if (Math.abs(denom) < 1e-6) return null
  const t = ((b[0] - a[0]) * dy2 - (b[1] - a[1]) * dx2) / denom
  const u = ((b[0] - a[0]) * dy1 - (b[1] - a[1]) * dx1) / denom
  if (t <= 0.04 || t >= 0.96 || u <= 0.04 || u >= 0.96) return null
  return { x: a[0] + t * dx1, y: a[1] + t * dy1 }
}

function edgePolyline(edge, nodeById) {
  const from = nodeById.get(edge.from)
  const to = nodeById.get(edge.to)
  if (!from || !to) return []
  const pts = [
    [from.x + from.width / 2, from.y + from.height / 2],
    ...(Array.isArray(edge.vertices) ? edge.vertices.map((v) => [Number(v.x), Number(v.y)]) : []),
    [to.x + to.width / 2, to.y + to.height / 2],
  ]
  return pts.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
}

function boxesOverlap(a, b, pad = 2) {
  return !(
    a.x + a.width - pad <= b.x ||
    b.x + b.width - pad <= a.x ||
    a.y + a.height - pad <= b.y ||
    b.y + b.height - pad <= a.y
  )
}

export function defaultIntroMapSpecId(doc) {
  return slugId(doc?.title || "pathway")
}

// Distinguishes a declarative `scripts/intro-map-specs/<id>.json` from a native
// Iconoplasm Studio workspace/document JSON.
export function isIntroMapSpec(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false
  if (raw.schema_version !== undefined || Array.isArray(raw.pages)) return false
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return false
  if (!raw.nodes.length) return false
  return raw.nodes.every(
    (node) =>
      node &&
      typeof node === "object" &&
      typeof node.id === "string" &&
      (node.kind === "gene" || node.kind === "concept"),
  )
}

export function introMapSpecSymbols(spec) {
  if (!spec || !Array.isArray(spec.nodes)) return []
  const seen = new Set()
  const out = []
  for (const node of spec.nodes) {
    if (node?.kind !== "gene") continue
    const symbol = normalizeGeneSymbol(node.id)
    if (symbol && !seen.has(symbol)) {
      seen.add(symbol)
      out.push(symbol)
    }
  }
  return out
}

// Converts a declarative Intro map spec into a Studio v5 diagram document plus
// sidecar metadata for lossless round-tripping back to `build-intro-map.mjs`.
export function introSpecToStudioDocument(spec, assetMap = new Map()) {
  if (!isIntroMapSpec(spec)) {
    throw new TypeError("Input is not a valid Intro map spec.")
  }
  const palette = { ...DEFAULT_INTRO_PALETTE, ...(spec.palette || {}) }
  const width = Math.max(400, Number(spec.width) || 1080)
  const height = Math.max(400, Number(spec.height) || 1360)

  let doc = createDiagramDocument({
    title: String(spec.title || spec.id || "Untitled pathway"),
    width,
    height,
    background: "white",
    lines: {
      routing: "orthogonal",
      source_side: "any",
      target_side: "any",
      spread: true,
      tbar: "square",
    },
  })

  const meta = {
    id: slugId(spec.id || spec.title),
    title: String(spec.title || spec.id || "Untitled pathway"),
    width,
    height,
    maxChapter: Number(spec.maxChapter) || 2,
    portraitSize: spec.portraitSize || { w: 102, h: 136 },
    palette,
    routing: spec.routing ? { ...spec.routing } : undefined,
    columns: Array.isArray(spec.columns) ? structuredClone(spec.columns) : [],
    territories: Array.isArray(spec.territories) ? structuredClone(spec.territories) : [],
    dividers: Array.isArray(spec.dividers) ? structuredClone(spec.dividers) : [],
    compartments: Array.isArray(spec.compartments) ? structuredClone(spec.compartments) : [],
    nodeMeta: {},
    edgeMeta: {},
  }

  // Paint columns and territories as borderless faction bins at the back.
  for (const col of meta.columns) {
    doc = addCompartmentNode(doc, {
      shape: "faction",
      label: col.label || "",
      x: col.x,
      y: col.y,
      width: col.w,
      height: col.h,
      color: validHex(col.labelFill || col.fill, "#64748b"),
    }).document
  }
  for (const terr of meta.territories) {
    doc = addCompartmentNode(doc, {
      shape: "faction",
      label: terr.label || "",
      x: terr.x,
      y: terr.y,
      width: terr.w,
      height: terr.h,
      color: validHex(terr.labelFill || terr.fill, "#64748b"),
    }).document
  }
  for (const div of meta.dividers) {
    const x1 = Number.isFinite(div.x1) ? div.x1 : 14
    const x2 = Number.isFinite(div.x2) ? div.x2 : width - 14
    doc = addCompartmentNode(doc, {
      shape: "membrane",
      label: "",
      x: x1,
      y: Math.max(0, (Number(div.y) || 0) - 6),
      width: Math.max(80, x2 - x1),
      height: 12,
      color: "#cbd5e1",
    }).document
  }
  for (const comp of meta.compartments) {
    doc = addTextNode(doc, {
      text: String(comp.label || ""),
      x: Number.isFinite(comp.x) ? comp.x : 24,
      y: Math.max(0, (Number(comp.y) || 0) - 12),
      width: Math.max(120, String(comp.label || "").length * 8 + 16),
      height: 22,
      font_size: 11,
      align: "left",
      color: "#64748b",
      bold: true,
      fill: "none",
    }).document
  }

  const studioIdBySpecId = new Map()
  const missingSymbols = []
  const pw = Number(meta.portraitSize?.w) || 102
  for (const node of spec.nodes) {
    if (node.kind === "gene") {
      const symbol = normalizeGeneSymbol(node.id)
      const asset = assetMap instanceof Map ? assetMap.get(symbol) : assetMap?.[symbol]
      if (!symbol || !asset) {
        if (symbol) missingSymbols.push(symbol)
        continue
      }
      const res = addGeneNode(doc, {
        id: `gene-${slugId(symbol)}`,
        symbol,
        label: node.label || symbol,
        x: node.x,
        y: node.y,
        width: Number(node.w) || pw,
        asset,
      })
      doc = res.document
      studioIdBySpecId.set(node.id, res.node.id)
      meta.nodeMeta[res.node.id] = {
        specId: node.id,
        kind: "gene",
        chapter: Number(node.chapter) || 2,
        color: node.color || "teal",
        tip: String(node.tip || ""),
      }
    } else {
      const res = addMoleculeNode(doc, {
        id: `concept-${slugId(node.id)}`,
        label: node.label || node.id,
        x: node.x,
        y: node.y,
        width: Number(node.w) || 144,
        height: Number(node.h) || 38,
        color: validHex(node.textFill, "#334155"),
      })
      doc = res.document
      studioIdBySpecId.set(node.id, res.node.id)
      meta.nodeMeta[res.node.id] = {
        specId: node.id,
        kind: "concept",
        chapter: Number(node.chapter) || 2,
        fill: node.fill || "#e3e9f0",
        textFill: node.textFill || "#334155",
        tip: String(node.tip || ""),
      }
    }
  }

  for (const edge of spec.edges) {
    const fromId = studioIdBySpecId.get(edge.from)
    const toId = studioIdBySpecId.get(edge.to)
    if (!fromId || !toId || fromId === toId) continue
    const fromMeta = meta.nodeMeta[fromId]
    const colorKey = edge.color || fromMeta?.color || "slate"
    const kind =
      edge.kind === "inhibit" ? "inhibition" : edge.dashed ? "indirect_effect" : "activation"
    const res = connectGeneNodes(doc, {
      from: fromId,
      to: toId,
      kind,
      pattern: edge.dashed ? "dashed" : "solid",
      routing: "orthogonal",
      jumps: "gap",
      color: hexStroke(palette, colorKey),
      source_side: SIDE_SET.has(edge.fromSide) ? edge.fromSide : "",
      target_side: SIDE_SET.has(edge.toSide) ? edge.toSide : "",
      evidence: { note: String(edge.tip || "") },
    })
    doc = res.document
    meta.edgeMeta[res.edge.id] = {
      fromFrac: edge.fromFrac ?? null,
      toFrac: edge.toFrac ?? null,
      color: edge.color || undefined,
      dashed: Boolean(edge.dashed),
      tip: String(edge.tip || ""),
    }
  }

  return { document: doc, meta, missingSymbols }
}

// Exports any Studio v5 document into a declarative spec consumable by
// `pnpm run build:intro-map -- <spec.json>`.
export function studioDocumentToIntroSpec(doc, priorMeta = null) {
  const palette = priorMeta?.palette
    ? structuredClone(priorMeta.palette)
    : structuredClone(DEFAULT_INTRO_PALETTE)
  const width = Number(doc?.width) || 1080
  const height = Number(doc?.height) || 1360
  const id = priorMeta?.id || defaultIntroMapSpecId(doc)
  const specNodes = []
  const specIdByStudioId = new Map()
  const usedIds = new Set()
  const uniqueId = (base) => {
    const clean = String(base || "node").trim() || "node"
    if (!usedIds.has(clean)) {
      usedIds.add(clean)
      return clean
    }
    let i = 2
    while (usedIds.has(`${clean}-${i}`)) i += 1
    usedIds.add(`${clean}-${i}`)
    return `${clean}-${i}`
  }

  let maxChapter = Number(priorMeta?.maxChapter) || 2
  const columns = priorMeta?.columns ? structuredClone(priorMeta.columns) : []
  const territories = priorMeta?.territories ? structuredClone(priorMeta.territories) : []
  const dividers = priorMeta?.dividers ? structuredClone(priorMeta.dividers) : []
  const compartments = priorMeta?.compartments ? structuredClone(priorMeta.compartments) : []

  const hasPriorLayout = Boolean(
    columns.length || territories.length || dividers.length || compartments.length,
  )

  for (const node of Array.isArray(doc?.nodes) ? doc.nodes : []) {
    if (node.type === "compartment") {
      if (hasPriorLayout) continue
      if (node.shape === "membrane") {
        dividers.push({
          y: Math.round(node.y + node.height / 2),
          x1: Math.round(node.x),
          x2: Math.round(node.x + node.width),
        })
      } else if (node.shape === "faction" && node.height >= height * 0.65) {
        columns.push({
          x: Math.round(node.x),
          y: Math.round(node.y),
          w: Math.round(node.width),
          h: Math.round(node.height),
          fill: "#f8fafc",
          label: node.label || "",
          labelFill: validHex(node.color, "#334155"),
        })
      } else {
        territories.push({
          x: Math.round(node.x),
          y: Math.round(node.y),
          w: Math.round(node.width),
          h: Math.round(node.height),
          fill: "#f1f5f9",
          label: node.label || "",
          labelFill: validHex(node.color, "#334155"),
        })
      }
      continue
    }
    if (node.type === "text") {
      if (!hasPriorLayout && node.text && node.text === node.text.toUpperCase()) {
        compartments.push({ y: Math.round(node.y + 12), label: node.text.trim() })
      }
      continue
    }

    const nm = priorMeta?.nodeMeta?.[node.id]
    if (node.type === "gene") {
      const sid = uniqueId(nm?.specId || node.symbol)
      specIdByStudioId.set(node.id, sid)
      const chapter = Number(nm?.chapter) || 2
      if (chapter > maxChapter) maxChapter = chapter
      specNodes.push({
        id: sid,
        kind: "gene",
        x: Math.round(node.x),
        y: Math.round(node.y),
        chapter,
        color: nm?.color || "teal",
        tip:
          nm?.tip ||
          `${node.symbol}: Add a concise one-sentence functional summary for this pathway node.`,
      })
    } else if (node.type === "molecule" || node.type === "gauge") {
      const sid = uniqueId(nm?.specId || slugId(node.label || node.id))
      specIdByStudioId.set(node.id, sid)
      const chapter = Number(nm?.chapter) || 2
      if (chapter > maxChapter) maxChapter = chapter
      specNodes.push({
        id: sid,
        kind: "concept",
        label: node.label || sid,
        x: Math.round(node.x),
        y: Math.round(node.y),
        w: Math.round(node.width),
        h: Math.round(node.height),
        chapter,
        fill: nm?.fill || "#e3e9f0",
        textFill: nm?.textFill || validHex(node.color, "#334155"),
        tip:
          nm?.tip ||
          `${node.label || sid}: Add a concise one-sentence functional summary for this node.`,
      })
    }
  }

  const nodeBySpecId = new Map(specNodes.map((n) => [n.id, n]))
  const specEdges = []
  for (const edge of Array.isArray(doc?.edges) ? doc.edges : []) {
    const from = specIdByStudioId.get(edge.from)
    const to = specIdByStudioId.get(edge.to)
    if (!from || !to) continue
    const em = priorMeta?.edgeMeta?.[edge.id]
    const head = relationshipKind(edge.kind).head
    const kind = head === "bar" ? "inhibit" : "activate"
    const dashed = em?.dashed ?? (edge.pattern === "dashed" || edge.kind === "indirect_effect")
    const out = {
      from,
      to,
      kind,
      ...(dashed ? { dashed: true } : {}),
      ...(SIDE_SET.has(edge.source_side) ? { fromSide: edge.source_side } : {}),
      ...(em?.fromFrac !== null && em?.fromFrac !== undefined ? { fromFrac: em.fromFrac } : {}),
      ...(SIDE_SET.has(edge.target_side) ? { toSide: edge.target_side } : {}),
      ...(em?.toFrac !== null && em?.toFrac !== undefined ? { toFrac: em.toFrac } : {}),
    }
    const edgeColorKey = em?.color || nearestPaletteKey(edge.color, palette)
    const fromNode = nodeBySpecId.get(from)
    if (
      edgeColorKey &&
      edgeColorKey !== (fromNode?.kind === "concept" ? "slate" : fromNode?.color)
    ) {
      out.color = edgeColorKey
    }
    out.tip =
      String(edge.evidence?.note || em?.tip || "").trim() ||
      `${from} ${kind === "inhibit" ? "inhibits" : "activates"} ${to} (add mechanism detail).`
    specEdges.push(out)
  }

  const spec = {
    id,
    title: String(doc?.title || id),
    width,
    height,
    maxChapter,
    portraitSize: priorMeta?.portraitSize || { w: 102, h: 136 },
    palette,
    columns,
    territories,
    dividers,
    compartments,
    ...(priorMeta?.routing ? { routing: priorMeta.routing } : {}),
    nodes: specNodes,
    edges: specEdges,
  }
  return spec
}

// Live pathway rule checker shared across Studio humans, WebMCP agents, and tests.
export function lintStudioDocument(doc, priorMeta = null) {
  const errors = []
  const warnings = []
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
  const edges = Array.isArray(doc?.edges) ? doc.edges : []
  const actors = nodes.filter(
    (n) => n.type === "gene" || n.type === "molecule" || n.type === "gauge",
  )
  const nodeById = new Map(actors.map((n) => [n.id, n]))
  const width = Number(doc?.width) || 0
  const height = Number(doc?.height) || 0
  const palette = priorMeta?.palette || DEFAULT_INTRO_PALETTE

  if (width > height && width > 0 && height > 0) {
    warnings.push(
      `Canvas is horizontal (${width}x${height}); Brinedew Intro maps must be square or vertical (width <= height).`,
    )
  }

  // Overlapping actor boxes
  for (let i = 0; i < actors.length; i++) {
    for (let j = i + 1; j < actors.length; j++) {
      if (boxesOverlap(actors[i], actors[j], 2)) {
        const aName = actors[i].symbol || actors[i].label || actors[i].id
        const bName = actors[j].symbol || actors[j].label || actors[j].id
        errors.push(`Overlapping nodes: ${aName} and ${bName}.`)
      }
    }
  }

  // Duplicate adjacent compartment/text headers without a membrane divider
  const dividersY = nodes
    .filter((n) => n.type === "compartment" && n.shape === "membrane")
    .map((n) => n.y + n.height / 2)
    .sort((a, b) => a - b)
  const headers = nodes
    .filter((n) => n.type === "text" && n.text && n.text === n.text.toUpperCase())
    .sort((a, b) => a.y - b.y)
  for (let i = 0; i < headers.length - 1; i++) {
    const a = headers[i]
    const b = headers[i + 1]
    const hasDivider = dividersY.some((dy) => dy > a.y && dy < b.y + b.height)
    if (!hasDivider && b.y - a.y < 60 && a.text.trim() === b.text.trim()) {
      errors.push(`Duplicate compartment label "${a.text.trim()}" without a divider between them.`)
    }
  }

  // Edge checks: tips, bends, faction colors, and straight-segment node hits
  const polylines = []
  for (const edge of edges) {
    const fromNode = nodeById.get(edge.from)
    const toNode = nodeById.get(edge.to)
    const fName = fromNode?.symbol || fromNode?.label || edge.from
    const tName = toNode?.symbol || toNode?.label || edge.to
    const tip = String(edge.evidence?.note || "").trim()
    if (tip.length < 12) {
      warnings.push(`Edge ${fName}->${tName} is missing a descriptive note (>=12 chars).`)
    }
    const bends = Array.isArray(edge.vertices) ? edge.vertices.length : 0
    if (bends >= 4) {
      warnings.push(`Edge ${fName}->${tName} has ${bends} manual bends (review topology).`)
    }
    const nm = priorMeta?.nodeMeta?.[edge.from]
    if (fromNode?.type === "gene" && nm?.color && edge.color) {
      const expected = hexStroke(palette, nm.color).toLowerCase()
      const actual = String(edge.color).toLowerCase()
      if (actual !== expected && actual !== DEFAULT_INTRO_PALETTE.slate.stroke) {
        warnings.push(
          `Edge ${fName}->${tName} color ${actual} differs from ${fName} faction (${expected}).`,
        )
      }
    }
    const pts = edgePolyline(edge, nodeById)
    polylines.push({ id: `${fName}->${tName}`, edge, pts })
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i]
      const [x2, y2] = pts[i + 1]
      for (const actor of actors) {
        if (actor.id === edge.from || actor.id === edge.to) continue
        if (segHitsBox(x1, y1, x2, y2, actor)) {
          errors.push(
            `Edge ${fName}->${tName} passes directly through ${actor.symbol || actor.label || actor.id}.`,
          )
          break
        }
      }
    }
  }

  // Approximate crossings between non-adjacent edges
  let crossings = 0
  let unhaloed = 0
  for (let i = 0; i < polylines.length; i++) {
    for (let j = i + 1; j < polylines.length; j++) {
      const pa = polylines[i]
      const pb = polylines[j]
      let hit = false
      for (let sa = 0; sa < pa.pts.length - 1 && !hit; sa++) {
        for (let sb = 0; sb < pb.pts.length - 1 && !hit; sb++) {
          const p = segIntersect(
            [pa.pts[sa][0], pa.pts[sa][1], pa.pts[sa + 1][0], pa.pts[sa + 1][1]],
            [pb.pts[sb][0], pb.pts[sb][1], pb.pts[sb + 1][0], pb.pts[sb + 1][1]],
          )
          if (p) hit = true
        }
      }
      if (!hit) continue
      crossings += 1
      if (
        (pa.edge.jumps === "none" || !pa.edge.jumps) &&
        (pb.edge.jumps === "none" || !pb.edge.jumps)
      ) {
        unhaloed += 1
      }
    }
  }
  if (unhaloed > 0) {
    warnings.push(
      `${unhaloed} edge crossing(s) have no gap/arc jump enabled (export to build:intro-map for wash-colored halos).`,
    )
  }

  return {
    errors,
    warnings,
    stats: {
      nodes: actors.length,
      edges: edges.length,
      crossings,
      unhaloed,
      width,
      height,
    },
  }
}
