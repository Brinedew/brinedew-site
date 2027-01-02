// Shared, browser-safe pathway routing, smoothing, and crossing-halo engine
// used by Iconoplasm Diagram Studio (live canvas + exports) and Node tooling.
// Zero Node builtins: runs identically in browser ESM (with libavoid.wasm) and Node.

export const ROUTING_PARAMS = Object.freeze({
  shapeBufferDistance: 14,
  idealNudgingDistance: 10,
  segmentPenalty: 120,
  anglePenalty: 25,
  crossingPenalty: 400,
  reverseDirectionPenalty: 200,
  enableStringPull: true,
  enableOuterChamfer45: true,
  chamferMinLeg: 72,
  chamferMinCut: 34,
  chamferMaxCut: 96,
  nodeClearance: 10,
  labelClearance: 6,
  headPad: 7,
  minCrossingAngleDeg: 35,
  minCornerCrossDist: 14,
  minWireClearance: 12,
  wobbleMaxSegLen: 68,
})

export const FILLET_PARAMS = Object.freeze({
  minStartStub: 10.2,
  minEndStub: 11.7,
  collinearDotSkip: -0.999,
  maxLegFraction: 0.48,
  softProfiles: Object.freeze([
    Object.freeze({ radius90: 30, radiusObtuse: 44 }),
    Object.freeze({ radius90: 22, radiusObtuse: 34 }),
    Object.freeze({ radius90: 16, radiusObtuse: 26 }),
  ]),
})

export const DEFAULT_FILLET_RADII = FILLET_PARAMS.softProfiles[0]

export const HALO_PARAMS = Object.freeze({
  strokeWidth: 6.0,
  halfSpan: 7.0,
})

// Single source of truth for pathway map typography (1.5x bump over original
// 12.5/10.5/12/13.5/13/10.5/14 px defaults), shared by Studio, SVG builder,
// masked wiki renderer, linter, and test geometry checks.
export const PATHWAY_TYPE_SCALE = Object.freeze({
  colLabel: 19,
  colLetterSpacing: 1.52,
  colLabelY: 26,
  compLabel: 16,
  compLetterSpacing: 1.28,
  compLabelY: 14,
  compCapHeight: 11.4,
  terrLabel: 18,
  terrLabelY: 21,
  geneLabel: 20,
  geneCharWidth: 11.3,
  geneInkGap: 8,
  geneLabelOffsetY: 20,
  geneLabelHeight: 22,
  conceptLabel: 19.5,
  conceptLabelOffsetY: 6.8,
  edgeLabel: 16,
  hgncDefault: 21,
  hgncMin: 18,
  hgncMax: 24,
  hgncRatio: 0.2175,
  gaugeLabel: 27,
  gaugeTickLabel: 16.5,
})

const round1 = (v) => Math.round(v * 10) / 10

// Per-character advance widths (in em) measured against bold 20px uppercase
// system-ui/Segoe UI rasterized by librsvg/sharp (worst error <= 0px across all symbols).
export const GENE_CHAR_WIDTHS = Object.freeze({
  0: 0.575,
  1: 0.512,
  2: 0.563,
  3: 0.55,
  4: 0.575,
  5: 0.55,
  6: 0.563,
  7: 0.575,
  8: 0.575,
  9: 0.575,
  A: 0.7,
  B: 0.613,
  C: 0.6,
  D: 0.713,
  E: 0.512,
  F: 0.512,
  G: 0.7,
  H: 0.725,
  I: 0.3,
  J: 0.412,
  K: 0.637,
  L: 0.5,
  M: 0.925,
  N: 0.75,
  O: 0.75,
  P: 0.6,
  Q: 0.762,
  R: 0.65,
  S: 0.55,
  T: 0.6,
  U: 0.7,
  V: 0.675,
  W: 1.0,
  X: 0.65,
  Y: 0.625,
  Z: 0.6,
})

export function approxGeneLabelWidth(text, fontSize = PATHWAY_TYPE_SCALE.geneLabel) {
  const s = String(text || "").toUpperCase()
  let units = 0
  for (const ch of s) {
    units += GENE_CHAR_WIDTHS[ch] ?? (ch === " " ? 0.34 : 0.72)
  }
  return Math.max(24, Math.ceil(units * fontSize + 4))
}

export function approxLabelWidth(text, fontSize = PATHWAY_TYPE_SCALE.terrLabel, letterSpacing = 0) {
  let units = 0
  for (const ch of String(text || "")) {
    if ("iljtI1!|.,:;' ".includes(ch)) units += 0.34
    else if ("fr()[]-".includes(ch)) units += 0.4
    else if ("mwMW".includes(ch)) units += 0.84
    else if (ch >= "A" && ch <= "Z") units += 0.66
    else units += 0.54
  }
  return Math.max(
    24,
    units * fontSize + Math.max(0, String(text || "").length - 1) * letterSpacing + 6,
  )
}

function unitVec(a, b) {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1])
  return d < 1e-6 ? [0, 0] : [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
}

function snapOrtho(vec) {
  if (Math.abs(vec[0]) >= Math.abs(vec[1])) return [vec[0] >= 0 ? 1 : -1, 0]
  return [0, vec[1] >= 0 ? 1 : -1]
}

export function segHitsRect(x1, y1, x2, y2, r) {
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  for (const [p, q] of [
    [-dx, x1 - r.x1],
    [dx, r.x2 - x1],
    [-dy, y1 - r.y1],
    [dy, r.y2 - y1],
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
  const dax = a.x2 - a.x1
  const day = a.y2 - a.y1
  const dbx = b.x2 - b.x1
  const dby = b.y2 - b.y1
  const denom = dax * dby - day * dbx
  if (Math.abs(denom) < 1e-7) return null
  const dx = b.x1 - a.x1
  const dy = b.y1 - a.y1
  const ta = (dx * dby - dy * dbx) / denom
  const tb = (dx * day - dy * dax) / denom
  if (ta < 0 || ta > 1 || tb < 0 || tb > 1) return null
  const la = Math.hypot(dax, day)
  const lb = Math.hypot(dbx, dby)
  if (la < 1e-6 || lb < 1e-6) return null
  const cosAng = Math.min(1, Math.abs((dax * dbx + day * dby) / (la * lb)))
  return {
    x: a.x1 + ta * dax,
    y: a.y1 + ta * day,
    tx: dax / la,
    ty: day / la,
    angleDeg: (Math.acos(cosAng) * 180) / Math.PI,
  }
}

export function flattenSvgPath(dStr) {
  const segs = []
  let cx = 0
  let cy = 0
  for (const cm of String(dStr || "").matchAll(/([MLQ])\s*([-\d.,\s]+)/g)) {
    const nums = cm[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (cm[1] === "M") {
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "L") {
      if (Math.hypot(nums[0] - cx, nums[1] - cy) > 0.2) {
        segs.push({ x1: cx, y1: cy, x2: nums[0], y2: nums[1] })
      }
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "Q") {
      const [qx, qy, ex, ey] = nums
      let px = cx
      let py = cy
      for (let i = 1; i <= 14; i++) {
        const t = i / 14
        const mt = 1 - t
        const nx = mt * mt * cx + 2 * mt * t * qx + t * t * ex
        const ny = mt * mt * cy + 2 * mt * t * qy + t * t * ey
        if (Math.hypot(nx - px, ny - py) > 0.1) {
          segs.push({ x1: px, y1: py, x2: nx, y2: ny })
        }
        px = nx
        py = ny
      }
      cx = ex
      cy = ey
    }
  }
  return segs
}

function pointToSegDist(px, py, s) {
  const dx = s.x2 - s.x1
  const dy = s.y2 - s.y1
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-9) return Math.hypot(px - s.x1, py - s.y1)
  const t = Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / len2))
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy))
}

function segDist(a, b) {
  if (segIntersect(a, b)) return 0
  return Math.min(
    pointToSegDist(a.x1, a.y1, b),
    pointToSegDist(a.x2, a.y2, b),
    pointToSegDist(b.x1, b.y1, a),
    pointToSegDist(b.x2, b.y2, a),
  )
}

export function hasSWobble(pts) {
  if (!Array.isArray(pts) || pts.length < 4) return false
  for (let i = 1; i < pts.length - 2; i++) {
    const p0 = pts[i - 1]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2]
    const cross1 = (p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0])
    const cross2 = (p2[0] - p1[0]) * (p3[1] - p2[1]) - (p2[1] - p1[1]) * (p3[0] - p2[0])
    if (cross1 * cross2 < 0) {
      const midLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
      if (midLen < ROUTING_PARAMS.wobbleMaxSegLen) return true
    }
  }
  return false
}

export function minCornerRadius(dStr) {
  let gMin = Infinity
  let x = 0
  let y = 0
  for (const c of String(dStr || "").matchAll(/([MLQ])\s*([-\d.,\s]+)/g)) {
    const n = c[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (c[1] === "M" || c[1] === "L") {
      x = n[0]
      y = n[1]
    } else {
      const r = Math.hypot(n[0] - x, n[1] - y)
      if (r < gMin) gMin = r
      x = n[2]
      y = n[3]
    }
  }
  return gMin
}

export function extractStraightSegs(dStr) {
  const segs = []
  let cx = 0
  let cy = 0
  for (const cm of String(dStr || "").matchAll(/([MLQ])\s*([-\d.,\s]+)/g)) {
    const nums = cm[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (cm[1] === "M") {
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "L") {
      if (Math.hypot(nums[0] - cx, nums[1] - cy) > 6) segs.push([cx, cy, nums[0], nums[1]])
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "Q") {
      cx = nums[2]
      cy = nums[3]
    }
  }
  return segs
}

export function enclosingFaction(node, factions) {
  const cx = Number(node.x) + Number(node.width || node.w || 0) / 2
  const cy = Number(node.y) + Number(node.height || node.h || 0) / 2
  let best = null
  let bestArea = Infinity
  for (const f of factions || []) {
    if (!f.color) continue
    if (cx >= f.x && cx <= f.x + f.width && cy >= f.y && cy <= f.y + f.height) {
      const area = f.width * f.height
      if (area < bestArea) {
        best = f
        bestArea = area
      }
    }
  }
  return best
}

function rectsOverlap(a, b) {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1
}

function labelSlotBlockers(box, nodeBoxes, placedBoxes, docWidth) {
  if (box.x1 < 6 || box.x2 > docWidth - 6) return ["oob"]
  const blockers = []
  for (const nb of nodeBoxes) {
    if (rectsOverlap(box, nb)) blockers.push(nb)
  }
  for (const lb of placedBoxes) {
    if (rectsOverlap(box, lb)) blockers.push(lb)
  }
  return blockers
}

function buildFactionLabelBox(n, align, docHeight) {
  const isColumn = Number(n.height) >= docHeight * 0.65
  const fontSize = isColumn ? PATHWAY_TYPE_SCALE.colLabel : PATHWAY_TYPE_SCALE.terrLabel
  const letterSpacing = isColumn ? PATHWAY_TYPE_SCALE.colLetterSpacing : 0.1
  const w = approxLabelWidth(n.label, fontSize, letterSpacing)
  const x =
    align === "right"
      ? Number(n.x) + Number(n.width) - 14 - w
      : align === "center"
        ? Number(n.x) + Number(n.width) / 2 - w / 2
        : Number(n.x) + 14
  const y = Number(n.y) + (isColumn ? 7 : 4)
  return { x1: x - 4, y1: y - 1, x2: x + w + 4, y2: y + fontSize + 1, w }
}

function buildTextLabelBox(n, x, align) {
  const fs = Math.max(
    PATHWAY_TYPE_SCALE.compLabel,
    Number(n.font_size) || PATHWAY_TYPE_SCALE.compLabel,
  )
  const w = approxLabelWidth(n.text, fs, PATHWAY_TYPE_SCALE.compLetterSpacing)
  const boxW = Math.max(Number(n.width) || 220, w + 12)
  const x1 = align === "right" ? x + boxW - w : align === "center" ? x + (boxW - w) / 2 : x
  return { x1: x1 - 4, y1: Number(n.y) - 2, x2: x1 + w + 4, y2: Number(n.y) + fs + 6, w, boxW }
}

// Deterministic label placement for native Studio v5 documents.
// Labels take strict priority over arrows (never dodges arrows; arrows reroute
// around placed label boxes). Honours `label_override === true` verbatim.
export function layoutStudioLabels(doc) {
  const docWidth = Number(doc?.width) || 1080
  const docHeight = Number(doc?.height) || 1360
  const nodes = (doc?.nodes || []).map((n) => ({ ...n }))
  const nodeBoxes = []
  for (const n of nodes) {
    if (n.type !== "gene" && n.type !== "molecule" && n.type !== "gauge") continue
    const x = Number(n.x)
    const y = Number(n.y)
    const w = Number(n.width)
    const h = Number(n.height)
    nodeBoxes.push({ x1: x - 2, y1: y - 2, x2: x + w + 2, y2: y + h + 2 })
    if (n.type === "gene") {
      const sym = n.symbol || n.label || n.id
      const lw = approxGeneLabelWidth(sym) + 6
      const cx = x + w / 2
      nodeBoxes.push({
        x1: cx - lw / 2,
        y1: y + h + 2,
        x2: cx + lw / 2,
        y2: y + h + 2 + PATHWAY_TYPE_SCALE.geneLabelHeight,
      })
    }
  }

  const placedBoxes = []
  let moved = 0
  let fallbacks = 0
  let locked = 0

  const factions = nodes.filter((n) => n.type === "compartment" && n.shape === "faction" && n.label)
  const headers = nodes.filter(
    (n) =>
      n.type === "text" && n.text && String(n.text).trim() === String(n.text).trim().toUpperCase(),
  )

  for (const n of factions) {
    if (!n.label_override) continue
    locked += 1
    placedBoxes.push(buildFactionLabelBox(n, n.label_align || "left", docHeight))
  }
  for (const n of headers) {
    if (!n.label_override) continue
    locked += 1
    placedBoxes.push(buildTextLabelBox(n, Number(n.x), n.align || "left"))
  }

  // 1. Tall faction columns & full-width bands: center-justified default.
  const columns = factions.filter((n) => !n.label_override && Number(n.height) >= docHeight * 0.65)
  for (const n of columns) {
    const order = ["center", "left", "right"]
    let chosen = order[0]
    for (let i = 0; i < order.length; i++) {
      const box = buildFactionLabelBox(n, order[i], docHeight)
      if (labelSlotBlockers(box, nodeBoxes, placedBoxes, docWidth).length === 0) {
        chosen = order[i]
        if (i > 0) fallbacks += 1
        break
      }
    }
    if ((n.label_align || "left") !== chosen) {
      n.label_align = chosen
      moved += 1
    }
    placedBoxes.push(buildFactionLabelBox(n, chosen, docHeight))
  }

  // 2. Compartment headers grouped around horizontal membrane dividers.
  const dividers = nodes
    .filter((n) => n.type === "compartment" && n.shape === "membrane" && Number(n.width) > 200)
    .map((n) => ({
      y: Number(n.y) + Number(n.height) / 2,
      isDouble: Number(n.height) >= 18 || /nuclear/i.test(n.label || ""),
    }))
    .sort((a, b) => a.y - b.y)
  const mergedDivs = []
  for (const div of dividers) {
    if (mergedDivs.length && div.y - mergedDivs[mergedDivs.length - 1].y2 <= 10) {
      mergedDivs[mergedDivs.length - 1].y2 = div.y
      mergedDivs[mergedDivs.length - 1].isDouble = true
    } else {
      mergedDivs.push({ y1: div.y, y2: div.y, isDouble: div.isDouble })
    }
  }
  const openHeaders = headers
    .filter((n) => !n.label_override)
    .sort((a, b) => Number(a.y) - Number(b.y))
  const used = new Set()
  const groups = []
  for (const d of mergedDivs) {
    const members = openHeaders.filter(
      (h) => !used.has(h.id) && Number(h.y) + 12 >= d.y1 - 24 && Number(h.y) + 12 <= d.y2 + 32,
    )
    if (members.length) {
      members.forEach((m) => used.add(m.id))
      // Snap paired headers symmetrically around the filled-circle membrane's outer edges.
      const baseOff = PATHWAY_TYPE_SCALE.compLabelY
      const capH = PATHWAY_TYPE_SCALE.compCapHeight
      const midY = (d.y1 + d.y2) / 2
      const halfThick = d.isDouble ? 5 : 2
      const gap = 6
      for (const m of members) {
        const isAbove = Number(m.y) + baseOff < midY
        const targetY = isAbove
          ? midY - halfThick - gap - baseOff
          : midY + halfThick + gap + capH - baseOff
        if (Math.abs(Number(m.y) - targetY) > 0.5) {
          m._symY = targetY
        }
      }
      groups.push(members)
    }
  }
  for (const h of openHeaders) {
    if (!used.has(h.id)) groups.push([h])
  }

  const headerCands = (group) => {
    const maxW = Math.max(...group.map((h) => buildTextLabelBox(h, Number(h.x), "left").w))
    const boxW = Math.max(...group.map((h) => Number(h.width) || 220))
    const blockers = []
    for (const h of group) {
      const band = { x1: 0, y1: Number(h.y) - 2, x2: docWidth, y2: Number(h.y) + 17 }
      for (const b of labelSlotBlockers(band, nodeBoxes, placedBoxes, docWidth)) {
        if (typeof b === "object") blockers.push(b)
      }
    }
    const cands = [{ x: 28, align: "left" }]
    const leftJumps = [...new Set(blockers.map((b) => Math.ceil(b.x2 + 10)))]
      .filter((x) => x > 28 && x + maxW <= docWidth * 0.52)
      .sort((a, b) => a - b)
    for (const x of leftJumps) cands.push({ x, align: "left" })
    cands.push({ x: 22, align: "left" })
    cands.push({ x: Math.max(0, docWidth - 28 - boxW), align: "right" })
    return cands
  }

  const allGroupHeaders = groups.flat()
  const sharedCands = headerCands(allGroupHeaders)
  let sharedChosen = sharedCands[0]
  let bestScore = Infinity
  for (let i = 0; i < sharedCands.length; i++) {
    const c = sharedCands[i]
    let blockerCount = 0
    for (const h of allGroupHeaders) {
      const hx = c.align === "right" ? Math.max(0, docWidth - 28 - (Number(h.width) || 220)) : c.x
      blockerCount += labelSlotBlockers(
        buildTextLabelBox(h, hx, c.align),
        nodeBoxes,
        placedBoxes,
        docWidth,
      ).length
    }
    if (blockerCount === 0) {
      sharedChosen = { ...c, fallback: i > 0 }
      bestScore = 0
      break
    }
    if (blockerCount < bestScore) {
      bestScore = blockerCount
      sharedChosen = { ...c, fallback: i > 0 }
    }
  }
  for (const group of groups) {
    for (const h of group) {
      if (typeof h._symY === "number") {
        h.y = h._symY
        delete h._symY
      }
    }
    if (sharedChosen.fallback) fallbacks += group.length
    for (const h of group) {
      const hx =
        sharedChosen.align === "right"
          ? Math.max(0, docWidth - 28 - (Number(h.width) || 220))
          : sharedChosen.x
      if (Math.abs(Number(h.x) - hx) > 0.5 || (h.align || "left") !== sharedChosen.align) {
        h.x = hx
        h.align = sharedChosen.align
        moved += 1
      }
      placedBoxes.push(buildTextLabelBox(h, h.x, h.align))
    }
  }

  // 3. Sub-region washes / territories: left default, pick slot with zero node blockers
  //    and fewest wire crossings (never flip right just to cross extra arrows).
  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const edgeSegs = []
  for (const e of doc?.edges || []) {
    const src = nodeById.get(e.from)
    const dst = nodeById.get(e.to)
    if (!src || !dst) continue
    const pts = [
      {
        x: Number(src.x) + Number(e.source_anchor?.dx ?? Number(src.width) / 2),
        y: Number(src.y) + Number(e.source_anchor?.dy ?? Number(src.height) / 2),
      },
      ...(Array.isArray(e.vertices)
        ? e.vertices.map((v) => ({ x: Number(v.x), y: Number(v.y) }))
        : []),
      {
        x: Number(dst.x) + Number(e.target_anchor?.dx ?? Number(dst.width) / 2),
        y: Number(dst.y) + Number(e.target_anchor?.dy ?? Number(dst.height) / 2),
      },
    ]
    for (let i = 0; i < pts.length - 1; i++) {
      if (Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) > 2) {
        edgeSegs.push([pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y])
      }
    }
  }
  const territories = factions.filter(
    (n) => !n.label_override && Number(n.height) < docHeight * 0.65,
  )
  for (const n of territories) {
    const order = ["left", "right", "center"]
    const scored = order.map((align, idx) => {
      const box = buildFactionLabelBox(n, align, docHeight)
      const blockers = labelSlotBlockers(box, nodeBoxes, placedBoxes, docWidth).length
      const edgeHits = edgeSegs.filter((s) => segHitsRect(s[0], s[1], s[2], s[3], box)).length
      return { align, idx, blockers, edgeHits, box }
    })
    scored.sort(
      (a, b) => (a.blockers > 0) - (b.blockers > 0) || a.edgeHits - b.edgeHits || a.idx - b.idx,
    )
    const best = scored[0]
    const chosen = best.align
    if (best.idx > 0) fallbacks += 1
    if ((n.label_align || "left") !== chosen) {
      n.label_align = chosen
      moved += 1
    }
    placedBoxes.push(best.box)
  }

  return { document: { ...doc, nodes }, moved, fallbacks, locked }
}

function findCrossings(segsA, segsB) {
  const hits = []
  for (const a of segsA) {
    for (const b of segsB) {
      const hit = segIntersect(a, b)
      if (!hit) continue
      if (hits.some((h) => Math.hypot(h.x - hit.x, h.y - hit.y) < 3.5)) continue
      hits.push(hit)
    }
  }
  return hits
}

function chooseFacingSides(fn, tn) {
  const dx = tn.x + tn.w / 2 - (fn.x + fn.w / 2)
  const dy = tn.y + tn.h / 2 - (fn.y + fn.h / 2)
  if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
    return dx >= 0 ? ["right", "left"] : ["left", "right"]
  }
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"]
}

export function resolvePorts(nodes, rawEdges, labelObstacles = []) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const resolved = rawEdges
    .map((edge, idx) => {
      const fn = byId.get(edge.from)
      const tn = byId.get(edge.to)
      if (!fn || !tn) return null
      const [autoFrom, autoTo] = chooseFacingSides(fn, tn)
      const manualRoute = edge.manualRoute === true
      const rawFrom = edge.fromSide && edge.fromSide !== "any" ? edge.fromSide : autoFrom
      const rawTo = edge.toSide && edge.toSide !== "any" ? edge.toSide : autoTo
      return {
        ...edge,
        _idx: idx,
        manualRoute,
        fromSide: rawFrom,
        toSide: rawTo,
        fromFrac: edge.fromFrac ?? null,
        toFrac: edge.toFrac ?? null,
      }
    })
    .filter(Boolean)

  // General rule: any adjacent, unblocked reciprocal pair (A -> B and B -> A)
  // uses facing straight sides (two anti-parallel arrows) instead of a U-loop.
  const hasBlockerBetween = (fn, tn, horizontal) => {
    const x1 = Math.min(fn.x + fn.w / 2, tn.x + tn.w / 2)
    const x2 = Math.max(fn.x + fn.w / 2, tn.x + tn.w / 2)
    const y1 = Math.min(fn.y + fn.h / 2, tn.y + tn.h / 2)
    const y2 = Math.max(fn.y + fn.h / 2, tn.y + tn.h / 2)
    for (const o of nodes) {
      if (o.id === fn.id || o.id === tn.id) continue
      if (horizontal) {
        if (o.x + o.w > x1 && o.x < x2 && o.y < y2 + 4 && o.y + o.h > y1 - 4) return true
      } else {
        if (o.y + o.h > y1 && o.y < y2 && o.x < x2 + 4 && o.x + o.w > x1 - 4) return true
      }
    }
    return false
  }
  const edgePairBuckets = new Map()
  for (const e of resolved) {
    const key = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`
    if (!edgePairBuckets.has(key)) edgePairBuckets.set(key, [])
    edgePairBuckets.get(key).push(e)
  }
  for (const bucket of edgePairBuckets.values()) {
    if (bucket.length < 2) continue
    const dirs = new Set(bucket.map((e) => e.from))
    if (dirs.size < 2 || bucket.some((e) => e.manualRoute)) continue
    const nA = byId.get(bucket[0].from)
    const nB = byId.get(bucket[0].to)
    if (!nA || !nB) continue
    const hAligned = Math.abs(nA.y + nA.h / 2 - (nB.y + nB.h / 2)) < 4
    const vAligned = Math.abs(nA.x + nA.w / 2 - (nB.x + nB.w / 2)) < 4
    if (hAligned && !hasBlockerBetween(nA, nB, true)) {
      const capA = Math.max(1, Math.floor((nA.h - 8) / 14) + 1)
      const capB = Math.max(1, Math.floor((nB.h - 8) / 14) + 1)
      if (capA >= bucket.length && capB >= bucket.length) {
        for (const e of bucket) {
          const fn = byId.get(e.from)
          const tn = byId.get(e.to)
          const wantFrom = fn.x < tn.x ? "right" : "left"
          const wantTo = fn.x < tn.x ? "left" : "right"
          if (e.fromSide !== wantFrom) {
            e.fromSide = wantFrom
            e.fromFrac = null
          }
          if (e.toSide !== wantTo) {
            e.toSide = wantTo
            e.toFrac = null
          }
        }
      }
    } else if (vAligned && !hasBlockerBetween(nA, nB, false)) {
      const capA = Math.max(1, Math.floor((nA.w - 8) / 14) + 1)
      const capB = Math.max(1, Math.floor((nB.w - 8) / 14) + 1)
      if (capA >= bucket.length && capB >= bucket.length) {
        for (const e of bucket) {
          const fn = byId.get(e.from)
          const tn = byId.get(e.to)
          const wantFrom = fn.y < tn.y ? "bottom" : "top"
          const wantTo = fn.y < tn.y ? "top" : "bottom"
          if (e.fromSide !== wantFrom) {
            e.fromSide = wantFrom
            e.fromFrac = null
          }
          if (e.toSide !== wantTo) {
            e.toSide = wantTo
            e.toFrac = null
          }
        }
      }
    }
  }

  const lockedPins = new Set()
  for (const e of resolved) {
    if (e.manualRoute) continue
    const fn = byId.get(e.from)
    const tn = byId.get(e.to)
    const horizOpposite =
      ((e.fromSide === "right" && e.toSide === "left") ||
        (e.fromSide === "left" && e.toSide === "right")) &&
      Math.abs(fn.y + fn.h / 2 - (tn.y + tn.h / 2)) < 4
    const vertOpposite =
      ((e.fromSide === "bottom" && e.toSide === "top") ||
        (e.fromSide === "top" && e.toSide === "bottom")) &&
      Math.abs(fn.x + fn.w / 2 - (tn.x + tn.w / 2)) < 4
    if (horizOpposite) {
      if (hasBlockerBetween(fn, tn, true)) {
        const minX = Math.min(fn.x + fn.w / 2, tn.x + tn.w / 2)
        const maxX = Math.max(fn.x + fn.w / 2, tn.x + tn.w / 2)
        const minY = Math.min(fn.y, tn.y)
        const maxY = Math.max(fn.y + fn.h, tn.y + tn.h)
        // Prefer top corridor when the bottom corridor is tighter/blocked (e.g. captions/dividers).
        const topHits = nodes.filter(
          (o) =>
            o.id !== fn.id &&
            o.id !== tn.id &&
            o.x + o.w > minX &&
            o.x < maxX &&
            o.y < minY - 4 &&
            o.y + o.h > minY - 40,
        ).length
        const botHits = nodes.filter(
          (o) =>
            o.id !== fn.id &&
            o.id !== tn.id &&
            o.x + o.w > minX &&
            o.x < maxX &&
            o.y < maxY + 48 &&
            o.y + o.h > maxY + 4,
        ).length
        const topEdgeCrowd = resolved.filter(
          (o) =>
            o !== e &&
            ((o.from === fn.id && o.fromSide === "top") ||
              (o.to === fn.id && o.toSide === "top") ||
              (o.from === tn.id && o.fromSide === "top") ||
              (o.to === tn.id && o.toSide === "top") ||
              ((o.from === fn.id || o.to === fn.id || o.from === tn.id || o.to === tn.id) &&
                byId.get(o.from === fn.id || o.from === tn.id ? o.to : o.from).y < minY - 20)),
        ).length
        const botEdgeCrowd = resolved.filter(
          (o) =>
            o !== e &&
            ((o.from === fn.id && o.fromSide === "bottom") ||
              (o.to === fn.id && o.toSide === "bottom") ||
              (o.from === tn.id && o.fromSide === "bottom") ||
              (o.to === tn.id && o.toSide === "bottom") ||
              ((o.from === fn.id || o.to === fn.id || o.from === tn.id || o.to === tn.id) &&
                byId.get(o.from === fn.id || o.from === tn.id ? o.to : o.from).y > maxY + 20)),
        ).length
        const side =
          topHits < botHits
            ? "top"
            : botHits < topHits
              ? "bottom"
              : topEdgeCrowd < botEdgeCrowd
                ? "top"
                : botEdgeCrowd < topEdgeCrowd
                  ? "bottom"
                  : minY > 90
                    ? "top"
                    : "bottom"
        if (e.fromSide !== "bottom" && e.fromSide !== "top") e.fromSide = side
        if (e.toSide !== "bottom" && e.toSide !== "top") e.toSide = side
      } else {
        const pillSideShared = (node, side) =>
          node.kind === "molecule" &&
          node.h <= 48 &&
          (side === "left" || side === "right") &&
          resolved.filter(
            (o) =>
              (o.from === node.id && o.fromSide === side) ||
              (o.to === node.id && o.toSide === side),
          ).length >= 2
        if (!pillSideShared(fn, e.fromSide) && !pillSideShared(tn, e.toSide)) {
          const k1 = `${e.from}:${e.fromSide}:0.5`
          const k2 = `${e.to}:${e.toSide}:0.5`
          if (!lockedPins.has(k1) && !lockedPins.has(k2)) {
            if (e.fromFrac === null) {
              e.fromFrac = 0.5
              lockedPins.add(k1)
            }
            if (e.toFrac === null) {
              e.toFrac = 0.5
              lockedPins.add(k2)
            }
          }
        }
      }
    } else if (vertOpposite) {
      if (hasBlockerBetween(fn, tn, false)) {
        if (e.fromSide !== "left" && e.fromSide !== "right") e.fromSide = "right"
        if (e.toSide !== "left" && e.toSide !== "right") e.toSide = "right"
      } else {
        const hasGeneBottom =
          (e.fromSide === "bottom" && fn.kind === "gene") ||
          (e.toSide === "bottom" && tn.kind === "gene")
        let f = 0.5
        if (hasGeneBottom) {
          const checkNode = e.fromSide === "bottom" && fn.kind === "gene" ? fn : tn
          const ncx = checkNode.x + checkNode.w / 2
          const checkNodes = [
            [fn, e.fromSide],
            [tn, e.toSide],
          ]
          let leftSib = false
          let rightSib = false
          for (const [cn, cs] of checkNodes) {
            const cncx = cn.x + cn.w / 2
            for (const o of resolved) {
              if (o === e) continue
              if (o.from === cn.id && o.fromSide === cs) {
                const other = byId.get(o.to)
                if (other && other.x + other.w / 2 < cncx - 10) leftSib = true
                if (other && other.x + other.w / 2 > cncx + 10) rightSib = true
              }
              if (o.to === cn.id && o.toSide === cs) {
                const other = byId.get(o.from)
                if (other && other.x + other.w / 2 < cncx - 10) leftSib = true
                if (other && other.x + other.w / 2 > cncx + 10) rightSib = true
              }
            }
          }
          // Only pre-lock when one side is uncontested; when both sides pull,
          // leave it unlocked for the exact slot permutation search below.
          // If the extreme edge slot (0.06 / 0.94) would slice across a text
          // label box, try clean off-caption slots (0.78 / 0.22 / opposite edge)
          // before falling back to center (0.5).
          const preferred = leftSib && !rightSib ? 0.94 : !leftSib && rightSib ? 0.06 : null
          const hitsAnyBox = (candFrac) => {
            const x = checkNode.x + checkNode.w * candFrac
            const y1 = Math.min(fn.y + fn.h, tn.y + tn.h)
            const y2 = Math.max(fn.y, tn.y)
            if (y2 <= y1) return false
            if (labelObstacles.some((ob) => segHitsRect(x, y1, x, y2, ob))) return true
            // Never cut through a gene's own caption sitting just below its bottom edge.
            for (const gn of [fn, tn]) {
              if (gn.kind !== "gene") continue
              const lw = approxGeneLabelWidth(gn.label || gn.id) + PATHWAY_TYPE_SCALE.geneInkGap * 2
              const cx = gn.x + gn.w / 2
              if (x >= cx - lw / 2 && x <= cx + lw / 2) {
                if (y1 <= gn.y + gn.h + 22 && y2 >= gn.y + gn.h + 2) return true
              }
            }
            return false
          }
          if (preferred !== null) {
            // Only shift within the same side of center so we never flip across a sibling pin.
            const cands = preferred === 0.06 ? [0.05, 0.14] : [0.95, 0.86]
            f = cands.find((cand) => !hitsAnyBox(cand)) ?? null
          } else if (!leftSib && !rightSib) {
            // Lone vertically aligned gene-to-gene edge: align both pins on the same caption-clear rail.
            f = [0.05, 0.95, 0.14, 0.86].find((cand) => !hitsAnyBox(cand)) ?? null
          } else {
            f = null
          }
        }
        if (f !== null) {
          const k1 = `${e.from}:${e.fromSide}:${f}`
          const k2 = `${e.to}:${e.toSide}:${f}`
          if (!lockedPins.has(k1) && !lockedPins.has(k2)) {
            if (e.fromFrac === null) {
              e.fromFrac = f
              lockedPins.add(k1)
            }
            if (e.toFrac === null) {
              e.toFrac = f
              lockedPins.add(k2)
            }
          }
        }
      }
    }
  }

  // Overflow any face that physically cannot fit all endpoints >= 13.5px apart
  // (e.g., 3 edges hitting the 38px left/right edge of a concept pill) onto the
  // nearest perpendicular face so pins never crowd or collide.
  const maxPinsForSide = (node, side) => {
    const span = side === "top" || side === "bottom" ? node.w : node.h
    return Math.max(1, Math.floor((span - 8) / 14) + 1)
  }
  const initialGroups = new Map()
  for (const e of resolved) {
    for (const role of ["from", "to"]) {
      const nid = role === "from" ? e.from : e.to
      const side = role === "from" ? e.fromSide : e.toSide
      const key = `${nid}:${side}`
      if (!initialGroups.has(key)) initialGroups.set(key, [])
      initialGroups.get(key).push({ edge: e, role, node: byId.get(nid), side })
    }
  }
  for (const items of initialGroups.values()) {
    const node = items[0].node
    const side = items[0].side
    const cap = maxPinsForSide(node, side)
    if (items.length <= cap) continue
    const horizontal = side === "top" || side === "bottom"
    const sorted = [...items].sort((a, b) => {
      const oa = byId.get(a.role === "from" ? a.edge.to : a.edge.from)
      const ob = byId.get(b.role === "from" ? b.edge.to : b.edge.from)
      const da = horizontal
        ? Math.abs(oa.x + oa.w / 2 - (node.x + node.w / 2))
        : Math.abs(oa.y + oa.h / 2 - (node.y + node.h / 2))
      const db = horizontal
        ? Math.abs(ob.x + ob.w / 2 - (node.x + node.w / 2))
        : Math.abs(ob.y + ob.h / 2 - (node.y + node.h / 2))
      return db - da
    })
    for (const it of sorted.slice(0, items.length - cap)) {
      if (it.edge.manualRoute) continue
      const other = byId.get(it.role === "from" ? it.edge.to : it.edge.from)
      const alt = horizontal
        ? other.x + other.w / 2 >= node.x + node.w / 2
          ? "right"
          : "left"
        : other.y + other.h / 2 >= node.y + node.h / 2
          ? "bottom"
          : "top"
      if (it.role === "from") {
        it.edge.fromSide = alt
        it.edge.fromFrac = null
      } else {
        it.edge.toSide = alt
        it.edge.toFrac = null
      }
    }
  }

  // Overflow non-manual edges attached to a gene's bottom edge when the bold
  // 20px caption leaves fewer vertical slots (>= geneInkGap from ink, plus
  // extra marker clearance on arriving arrowheads/T-bars, and >= 13.5px apart)
  // than the edges assigned to that side.
  const bottomSlotsFor = (node, needMarkerPad = false) => {
    const span = node.w
    const capHalf = approxGeneLabelWidth(node.label || node.id) / 2
    const gap = PATHWAY_TYPE_SCALE.geneInkGap + (needMarkerPad ? 2 : 0)
    const minPx = span * 0.05
    const maxPx = span * 0.95
    const leftEnd = span / 2 - capHalf - gap
    const rightStart = span / 2 + capHalf + gap
    const left = []
    if (leftEnd >= minPx) {
      for (let px = minPx; px <= leftEnd + 0.01; px += 13.5) left.push(px / span)
    }
    const right = []
    if (rightStart <= maxPx) {
      for (let px = maxPx; px >= rightStart - 0.01; px -= 13.5) right.push(px / span)
    }
    return { left, right }
  }
  const bottomBuckets = new Map()
  for (const e of resolved) {
    if (e.manualRoute) continue
    for (const role of ["from", "to"]) {
      const side = role === "from" ? e.fromSide : e.toSide
      const nid = role === "from" ? e.from : e.to
      const node = byId.get(nid)
      if (side !== "bottom" || node.kind !== "gene") continue
      if (!bottomBuckets.has(nid)) bottomBuckets.set(nid, [])
      bottomBuckets.get(nid).push({ edge: e, role, node })
    }
  }
  for (const items of bottomBuckets.values()) {
    const node = items[0].node
    const needMarker = items.some((it) => it.role === "to")
    const { left: leftSlots, right: rightSlots } = bottomSlotsFor(node, needMarker)
    const leftCap = leftSlots.length
    const rightCap = rightSlots.length
    const ncx = node.x + node.w / 2
    const leftItems = []
    const rightItems = []
    for (const it of items) {
      const other = byId.get(it.role === "from" ? it.edge.to : it.edge.from)
      if (other.x + other.w / 2 >= ncx) rightItems.push(it)
      else leftItems.push(it)
    }
    const moveSide = (it, newSide) => {
      if (it.role === "from") {
        it.edge.fromSide = newSide
        it.edge.fromFrac = null
      } else {
        it.edge.toSide = newSide
        it.edge.toFrac = null
      }
    }
    const sortByVertDist = (arr) =>
      arr.sort((a, b) => {
        const oa = byId.get(a.role === "from" ? a.edge.to : a.edge.from)
        const ob = byId.get(b.role === "from" ? b.edge.to : b.edge.from)
        return Math.abs(oa.y - node.y) - Math.abs(ob.y - node.y)
      })
    if (leftCap === 0 && rightCap === 0) {
      for (const it of leftItems) moveSide(it, "left")
      for (const it of rightItems) moveSide(it, "right")
      continue
    }
    if (leftItems.length > leftCap) {
      const excess = sortByVertDist(leftItems).splice(leftCap)
      for (const it of excess) {
        if (rightItems.length < rightCap) rightItems.push(it)
        else moveSide(it, "left")
      }
    }
    if (rightItems.length > rightCap) {
      const excess = sortByVertDist(rightItems).splice(rightCap)
      for (const it of excess) {
        if (leftItems.length < leftCap) leftItems.push(it)
        else moveSide(it, "right")
      }
    }
  }

  const groups = new Map()
  for (const e of resolved) {
    for (const role of ["from", "to"]) {
      const nid = role === "from" ? e.from : e.to
      const side = role === "from" ? e.fromSide : e.toSide
      const key = `${nid}:${side}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push({ edge: e, role, node: byId.get(nid), side })
    }
  }

  for (const items of groups.values()) {
    items.sort((a, b) => {
      const node = a.node
      const horizontal = a.side === "top" || a.side === "bottom"
      const otherA = byId.get(a.role === "from" ? a.edge.to : a.edge.from)
      const otherB = byId.get(b.role === "from" ? b.edge.to : b.edge.from)
      const ncx = node.x + node.w / 2
      const ncy = node.y + node.h / 2
      const ax = otherA.x + otherA.w / 2
      const ay = otherA.y + otherA.h / 2
      const bx = otherB.x + otherB.w / 2
      const by = otherB.y + otherB.h / 2
      if (horizontal) {
        if (ax < ncx && bx < ncx) {
          if (Math.abs(ay - by) > 60) return Math.abs(ay - ncy) - Math.abs(by - ncy)
          if (Math.abs(ay - ncy) <= 60 && Math.abs(by - ncy) <= 60 && Math.abs(ax - bx) > 40) {
            return bx - ax
          }
        }
        if (ax > ncx && bx > ncx) {
          if (Math.abs(ay - by) > 60) return Math.abs(by - ncy) - Math.abs(ay - ncy)
          if (Math.abs(ay - ncy) <= 60 && Math.abs(by - ncy) <= 60 && Math.abs(ax - bx) > 40) {
            return bx - ax
          }
        }
        return ax - bx || a.edge._idx - b.edge._idx
      }
      if (ay < ncy && by < ncy && Math.abs(ay - by) <= 60 && Math.abs(ax - bx) > 60) {
        // Wrapping around the right side from left-of-node sources puts the farthest-left
        // source on the outer (top) pin; entering the left face keeps the closest on top.
        if (a.side === "right" && ax < ncx && bx < ncx) return ax - bx
        return Math.abs(ax - ncx) - Math.abs(bx - ncx)
      }
      if (ay > ncy && by > ncy && Math.abs(ay - by) <= 60 && Math.abs(ax - bx) > 60) {
        return Math.abs(bx - ncx) - Math.abs(ax - ncx)
      }
      return ay - by || a.edge._idx - b.edge._idx
    })

    const usedPos = items
      .filter((it) => (it.role === "from" ? it.edge.fromFrac !== null : it.edge.toFrac !== null))
      .map((it) => {
        const f = it.role === "from" ? it.edge.fromFrac : it.edge.toFrac
        return f * (it.side === "top" || it.side === "bottom" ? it.node.w : it.node.h)
      })
    const missing = items.filter((it) =>
      it.role === "from" ? it.edge.fromFrac === null : it.edge.toFrac === null,
    )
    if (!missing.length) continue
    const node = items[0].node
    const side = items[0].side
    const horizontal = side === "top" || side === "bottom"
    const isPillSide = node.kind === "molecule" && !horizontal
    const isPillHoriz = node.kind === "molecule" && horizontal
    const span = horizontal ? node.w : node.h
    const base = horizontal ? node.x : node.y
    const avoidCaption = node.kind === "gene" && side === "bottom"
    let candidates
    if (avoidCaption) {
      const needMarker = items.some((it) => it.role === "to")
      const { left, right } = bottomSlotsFor(node, needMarker)
      const outer = [...left, ...right]
      candidates = outer.length ? outer : [0.05, 0.95]
    } else if (isPillSide) {
      candidates = [0.32, 0.68, 0.22, 0.78, 0.5]
    } else if (isPillHoriz) {
      // Keep top/bottom pins on the flat roof of stadium molecule pills (not gauges/genes).
      const rad = Math.min(node.h / 2, node.w / 2)
      const minFlat = Math.min(0.48, (rad + 2) / node.w)
      const maxFlat = Math.max(0.52, 1 - minFlat)
      const flat = [0.22, 0.78, 0.08, 0.92, 0.36, 0.64, 0.5].filter(
        (c) => c >= minFlat && c <= maxFlat,
      )
      candidates = flat.length ? flat : [0.5]
    } else {
      candidates = [0.22, 0.78, 0.08, 0.92, 0.36, 0.64, 0.5]
    }
    const validSlots = candidates
      .filter((c) => usedPos.every((u) => Math.abs(c * span - u) >= 13.5))
      .sort((a, b) => a - b)

    if (validSlots.length >= missing.length) {
      const targets = missing.map((it) => {
        const other = byId.get(it.role === "from" ? it.edge.to : it.edge.from)
        const otherSide = it.role === "from" ? it.edge.toSide : it.edge.fromSide
        if (horizontal) {
          if (otherSide === "left") return other.x
          if (otherSide === "right") return other.x + other.w
          return other.x + other.w / 2
        }
        if (otherSide === "top") return other.y
        if (otherSide === "bottom") return other.y + other.h
        return other.y + other.h / 2
      })
      let bestCost = Infinity
      let bestPick = null
      const pick = []
      const search = (mi, si, cost) => {
        if (mi === missing.length) {
          if (cost < bestCost) {
            bestCost = cost
            bestPick = [...pick]
          }
          return
        }
        const remain = missing.length - mi
        for (let j = si; j <= validSlots.length - remain; j++) {
          const c = validSlots[j]
          if (pick.length && Math.abs(c * span - pick[pick.length - 1] * span) < 13.5) continue
          pick.push(c)
          search(mi + 1, j + 1, cost + Math.abs(base + c * span - targets[mi]))
          pick.pop()
        }
      }
      search(0, 0, 0)
      if (bestPick) {
        for (let i = 0; i < missing.length; i++) {
          const it = missing[i]
          if (it.role === "from") it.edge.fromFrac = bestPick[i]
          else it.edge.toFrac = bestPick[i]
          usedPos.push(bestPick[i] * span)
        }
      }
    }
    for (const it of missing) {
      if (it.role === "from" ? it.edge.fromFrac !== null : it.edge.toFrac !== null) continue
      const grid = avoidCaption
        ? [0.05, 0.95, 0.08, 0.92, 0.14, 0.86]
        : [0.08, 0.24, 0.4, 0.56, 0.72, 0.88]
      const spaced = grid.filter((c) => usedPos.every((u) => Math.abs(c * span - u) >= 13.5))
      const pool = spaced.length
        ? spaced
        : avoidCaption
          ? [0.05, 0.95, 0.08, 0.92]
          : [0.04, 0.96, 0.22, 0.78, 0.5]
      const best = pool.reduce(
        (acc, c) => {
          const minD = usedPos.length
            ? Math.min(...usedPos.map((u) => Math.abs(c * span - u)))
            : Infinity
          return minD > acc.minD ? { c, minD } : acc
        },
        { c: pool[0], minD: -1 },
      )
      if (it.role === "from") it.edge.fromFrac = best.c
      else it.edge.toFrac = best.c
      usedPos.push(best.c * span)
    }
  }
  // Uncross reciprocal / parallel L-nested edge pairs sharing the same two nodes
  // on perpendicular faces (e.g. SMO->GRK2 right->top and GRK2->SMO top->right)
  // so outer-pairs-with-outer and inner-pairs-with-inner.
  const isHorizSide = (s) => s === "top" || s === "bottom"
  const pairPinCoord = (edge, role) => {
    const node = byId.get(role === "from" ? edge.from : edge.to)
    const side = role === "from" ? edge.fromSide : edge.toSide
    const frac = role === "from" ? edge.fromFrac : edge.toFrac
    const h = isHorizSide(side)
    return (h ? node.x : node.y) + frac * (h ? node.w : node.h)
  }
  const roleOn = (edge, nid) => (edge.from === nid ? "from" : edge.to === nid ? "to" : null)
  const sideOf = (edge, role) => (role === "from" ? edge.fromSide : edge.toSide)
  const setFrac = (edge, role, frac) => {
    if (role === "from") edge.fromFrac = frac
    else edge.toFrac = frac
  }
  const getFrac = (edge, role) => (role === "from" ? edge.fromFrac : edge.toFrac)
  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      const A = resolved[i]
      const B = resolved[j]
      if (!((A.from === B.from && A.to === B.to) || (A.from === B.to && A.to === B.from))) continue
      const uId = A.from
      const vId = A.to
      const rAu = roleOn(A, uId)
      const rAv = roleOn(A, vId)
      const rBu = roleOn(B, uId)
      const rBv = roleOn(B, vId)
      const sAu = sideOf(A, rAu)
      const sBu = sideOf(B, rBu)
      const sAv = sideOf(A, rAv)
      const sBv = sideOf(B, rBv)
      if (sAu !== sBu || sAv !== sBv) continue
      if (isHorizSide(sAu) === isHorizSide(sAv)) continue
      // Normalize so VNode owns the vertical face (left/right) and HNode owns the horizontal face (top/bottom).
      const [vnId, hnId, rAvn, rBvn, rAhn, rBhn] = isHorizSide(sAv)
        ? [uId, vId, rAu, rBu, rAv, rBv]
        : [vId, uId, rAv, rBv, rAu, rBu]
      const vn = byId.get(vnId)
      const hn = byId.get(hnId)
      const dx = hn.x + hn.w / 2 >= vn.x + vn.w / 2 ? 1 : -1
      const dy = hn.y + hn.h / 2 >= vn.y + vn.h / 2 ? 1 : -1
      const ya = pairPinCoord(A, rAvn)
      const yb = pairPinCoord(B, rBvn)
      const xa = pairPinCoord(A, rAhn)
      const xb = pairPinCoord(B, rBhn)
      if (Math.abs(ya - yb) < 0.5 || Math.abs(xa - xb) < 0.5) continue
      // Nested (crossing-free) iff outer-y (-dy) matches outer-x (+dx).
      if ((ya - yb) * -dy * (xa - xb) * dx < 0) {
        const fA = getFrac(A, rAvn)
        const fB = getFrac(B, rBvn)
        setFrac(A, rAvn, fB)
        setFrac(B, rBvn, fA)
      }
    }
  }
  // Same-side U-loop nesting: on a left/right face, a same-column U-loop heading
  // back inward (e.g. FZR1->DBF4 left->left) must take the inner pin closer to the
  // target so a passing edge going farther down/up wraps cleanly around the outside.
  for (const items of groups.values()) {
    if (items.length !== 2) continue
    const [itA, itB] = items
    const side = itA.side
    if (side !== "left" && side !== "right") continue
    const node = itA.node
    const otherOf = (it) => byId.get(it.role === "from" ? it.edge.to : it.edge.from)
    const otherSideOf = (it) => (it.role === "from" ? it.edge.toSide : it.edge.fromSide)
    const oA = otherOf(itA)
    const oB = otherOf(itB)
    const sameColA = Math.abs(oA.x - node.x) < 20 && otherSideOf(itA) === side
    const sameColB = Math.abs(oB.x - node.x) < 20 && otherSideOf(itB) === side
    if (sameColA === sameColB) continue
    const loop = sameColA ? itA : itB
    const pass = sameColA ? itB : itA
    const loopO = sameColA ? oA : oB
    const passO = sameColA ? oB : oA
    const ncy = node.y + node.h / 2
    const below = loopO.y + loopO.h / 2 > ncy && passO.y + passO.h / 2 > ncy
    const above = loopO.y + loopO.h / 2 < ncy && passO.y + passO.h / 2 < ncy
    if (!below && !above) continue
    const fLoop = getFrac(loop.edge, loop.role)
    const fPass = getFrac(pass.edge, pass.role)
    if ((below && fLoop < fPass) || (above && fLoop > fPass)) {
      setFrac(loop.edge, loop.role, fPass)
      setFrac(pass.edge, pass.role, fLoop)
    }
  }
  // Snap opposite-facing unobstructed pairs whose pins fall within <= 42px
  // onto one shared exact coordinate so libavoid draws dead-straight lines
  // instead of < 38px S-jogs (including 0.5px center mismatches).
  const safeRanges = (node, side) => {
    const horizontal = side === "top" || side === "bottom"
    const span = horizontal ? node.w : node.h
    const base = horizontal ? node.x : node.y
    if (node.kind === "gene" && side === "bottom") {
      const lbl = String(node.label || node.id)
      const capHalf = approxGeneLabelWidth(lbl) / 2
      const gap = PATHWAY_TYPE_SCALE.geneInkGap
      return [
        [base + 4, base + span / 2 - capHalf - gap],
        [base + span / 2 + capHalf + gap, base + span - 4],
      ].filter(([lo, hi]) => hi >= lo)
    }
    if (node.kind === "molecule" && horizontal) {
      const rad = Math.min(node.h / 2, node.w / 2)
      const pad = Math.min(span / 2 - 1, rad + 1)
      return [[base + pad, base + span - pad]]
    }
    if (node.kind === "molecule" && !horizontal) {
      const rad = Math.min(node.h / 2, node.w / 2)
      const maxDy = Math.sqrt(Math.max(0, (rad + 8.0) ** 2 - (rad + 6) ** 2))
      const pad = Math.max(6, span / 2 - maxDy)
      return [[base + pad, base + span - pad]]
    }
    return [[base + 6, base + span - 6]]
  }
  const pinCoord = (edge, role) => {
    const node = byId.get(role === "from" ? edge.from : edge.to)
    const side = role === "from" ? edge.fromSide : edge.toSide
    const frac = role === "from" ? edge.fromFrac : edge.toFrac
    const horizontal = side === "top" || side === "bottom"
    return (horizontal ? node.x : node.y) + frac * (horizontal ? node.w : node.h)
  }
  const pinClearOnFace = (edge, role, coord) => {
    const nid = role === "from" ? edge.from : edge.to
    const side = role === "from" ? edge.fromSide : edge.toSide
    for (const o of resolved) {
      if (o === edge) continue
      if (o.from === nid && o.fromSide === side && Math.abs(pinCoord(o, "from") - coord) < 13.5) {
        return false
      }
      if (o.to === nid && o.toSide === side && Math.abs(pinCoord(o, "to") - coord) < 13.5) {
        return false
      }
    }
    return true
  }
  const straightLineClear = (fn, tn, horizontal, coord) => {
    if (horizontal) {
      const minX = Math.min(fn.x + fn.w, tn.x + tn.w)
      const maxX = Math.max(fn.x, tn.x)
      if (maxX <= minX) return true
      for (const o of nodes) {
        if (o.id === fn.id || o.id === tn.id) continue
        if (o.x + o.w > minX - 2 && o.x < maxX + 2 && coord >= o.y - 6 && coord <= o.y + o.h + 6) {
          return false
        }
      }
      return true
    }
    const minY = Math.min(fn.y + fn.h, tn.y + tn.h)
    const maxY = Math.max(fn.y, tn.y)
    if (maxY <= minY) return true
    for (const o of nodes) {
      if (o.id === fn.id || o.id === tn.id) continue
      const bottomPad = o.kind === "gene" ? 20 : 6
      if (
        o.y + o.h + bottomPad > minY - 2 &&
        o.y < maxY + 2 &&
        coord >= o.x - 6 &&
        coord <= o.x + o.w + 6
      ) {
        return false
      }
    }
    return true
  }
  for (const e of resolved) {
    const fn = byId.get(e.from)
    const tn = byId.get(e.to)
    const isH =
      (e.fromSide === "right" && e.toSide === "left") ||
      (e.fromSide === "left" && e.toSide === "right")
    const isV =
      (e.fromSide === "bottom" && e.toSide === "top") ||
      (e.fromSide === "top" && e.toSide === "bottom")
    if (!isH && !isV) continue
    const c1 = pinCoord(e, "from")
    const c2 = pinCoord(e, "to")
    const diff = Math.abs(c1 - c2)
    if (diff < 0.05 || diff > 42) continue
    const r1 = safeRanges(fn, e.fromSide)
    const r2 = safeRanges(tn, e.toSide)
    const overlaps = []
    for (const [a1, a2] of r1) {
      for (const [b1, b2] of r2) {
        const lo = Math.max(a1, b1)
        const hi = Math.min(a2, b2)
        if (hi >= lo) overlaps.push([lo, hi])
      }
    }
    if (!overlaps.length) continue
    const target = (c1 + c2) / 2
    const cands = []
    for (const [lo, hi] of overlaps) {
      cands.push(Math.max(lo, Math.min(hi, target)))
      cands.push(Math.max(lo, Math.min(hi, c1)))
      cands.push(Math.max(lo, Math.min(hi, c2)))
    }
    cands.sort((a, b) => Math.abs(a - target) - Math.abs(b - target))
    for (const coord of cands) {
      if (
        straightLineClear(fn, tn, isH, coord) &&
        pinClearOnFace(e, "from", coord) &&
        pinClearOnFace(e, "to", coord)
      ) {
        const base1 = isH ? fn.y : fn.x
        const span1 = isH ? fn.h : fn.w
        const base2 = isH ? tn.y : tn.x
        const span2 = isH ? tn.h : tn.w
        e.fromFrac = (coord - base1) / span1
        e.toFrac = (coord - base2) / span2
        break
      }
    }
  }
  return resolved
}

function simplifyOrth(rawPts) {
  if (rawPts.length < 2) return rawPts
  const pts = [rawPts[0]]
  for (let i = 1; i < rawPts.length; i++) {
    const prev = pts[pts.length - 1]
    const cur = rawPts[i]
    if (Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) < 0.5) continue
    if (pts.length >= 2) {
      const pp = pts[pts.length - 2]
      const colH = Math.abs(pp[1] - prev[1]) < 0.5 && Math.abs(prev[1] - cur[1]) < 0.5
      const colV = Math.abs(pp[0] - prev[0]) < 0.5 && Math.abs(prev[0] - cur[0]) < 0.5
      if (colH || colV) {
        pts[pts.length - 1] = cur
        continue
      }
    }
    pts.push(cur)
  }
  return pts
}

function lineClear(a, b, obstacles, skipOwners) {
  for (const o of obstacles) {
    if (skipOwners && skipOwners.has(o.owner)) continue
    if (segHitsRect(a[0], a[1], b[0], b[1], o)) return false
  }
  return true
}

function stringPullOpenAir(pts, obstacles, fromId, toId) {
  if (!ROUTING_PARAMS.enableStringPull || pts.length < 3) return pts
  const pStart = pts[0]
  const pEnd = pts[pts.length - 1]
  const outDir = snapOrtho(unitVec(pts[0], pts[1]))
  const inDir = snapOrtho(unitVec(pts[pts.length - 2], pts[pts.length - 1]))
  const firstLeg = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1])
  const lastLeg = Math.hypot(
    pts[pts.length - 1][0] - pts[pts.length - 2][0],
    pts[pts.length - 1][1] - pts[pts.length - 2][1],
  )
  const mk = (p, d, sgn, len) => [round1(p[0] + d[0] * sgn * len), round1(p[1] + d[1] * sgn * len)]
  const pickAnchor = (origin, dir, sgn, leg, minStub, skipId, reverse) => {
    const cands = [minStub + 30, minStub + 22]
      .map((v) => Math.min(leg, v))
      .filter((v, idx, arr) => v >= minStub + 18 && arr.indexOf(v) === idx)
    for (const len of cands) {
      const c = mk(origin, dir, sgn, len)
      const ok = reverse
        ? lineClear(c, origin, obstacles, new Set([skipId]))
        : lineClear(origin, c, obstacles, new Set([skipId]))
      if (ok) return c
    }
    return null
  }
  const sAnchor = pickAnchor(pStart, outDir, 1, firstLeg, FILLET_PARAMS.minStartStub, fromId, false)
  const eAnchor = pickAnchor(pEnd, inDir, -1, lastLeg, FILLET_PARAMS.minEndStub, toId, true)
  if (!sAnchor || !eAnchor) return pts
  const interior = [sAnchor, ...pts.slice(1, -1), eAnchor]
  const pulled = [interior[0]]
  let i = 0
  while (i < interior.length - 1) {
    let best = i + 1
    for (let j = interior.length - 1; j > i + 1; j--) {
      if (lineClear(interior[i], interior[j], obstacles, null)) {
        best = j
        break
      }
    }
    pulled.push(interior[best])
    i = best
  }
  const res = [pStart, ...pulled, pEnd]
  // Reject acute whip-in or overshoot turns adjacent to start/end stubs (< 90 deg).
  for (const idx of [1, res.length - 2]) {
    if (idx <= 0 || idx >= res.length - 1) continue
    const a = res[idx - 1]
    const b = res[idx]
    const c = res[idx + 1]
    const d1 = Math.hypot(b[0] - a[0], b[1] - a[1])
    const d2 = Math.hypot(c[0] - b[0], c[1] - b[1])
    if (d1 < 1 || d2 < 1) return pts
    const dot = ((a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1])) / (d1 * d2)
    if (dot > 0) return pts
  }
  return lineClear(pStart, pulled[0], obstacles, new Set([fromId])) ? res : pts
}

function chamferOuter90(pts, obstacles) {
  if (!ROUTING_PARAMS.enableOuterChamfer45 || pts.length < 3) return pts
  const n = pts.length
  const segLen = []
  for (let i = 0; i < n - 1; i++) {
    segLen.push(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]))
  }
  const cut = new Array(n).fill(0)
  for (let i = 2; i < n - 2; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const c = pts[i + 1]
    const v1 = unitVec(b, a)
    const v2 = unitVec(b, c)
    if (Math.abs(v1[0] * v2[0] + v1[1] * v2[1]) > 0.25) continue
    if (segLen[i - 1] < ROUTING_PARAMS.chamferMinLeg || segLen[i] < ROUTING_PARAMS.chamferMinLeg) {
      continue
    }
    const maxC = Math.min(segLen[i - 1] * 0.42, segLen[i] * 0.42, ROUTING_PARAMS.chamferMaxCut)
    for (let cand = Math.floor(maxC); cand >= ROUTING_PARAMS.chamferMinCut; cand -= 4) {
      const p1 = [b[0] + v1[0] * cand, b[1] + v1[1] * cand]
      const p2 = [b[0] + v2[0] * cand, b[1] + v2[1] * cand]
      if (lineClear(p1, p2, obstacles, null)) {
        cut[i] = cand
        break
      }
    }
  }
  const out = [pts[0]]
  for (let i = 1; i < n - 1; i++) {
    const d = cut[i]
    if (d <= 0) {
      out.push(pts[i])
      continue
    }
    const v1 = unitVec(pts[i], pts[i - 1])
    const v2 = unitVec(pts[i], pts[i + 1])
    out.push(
      [round1(pts[i][0] + v1[0] * d), round1(pts[i][1] + v1[1] * d)],
      [round1(pts[i][0] + v2[0] * d), round1(pts[i][1] + v2[1] * d)],
    )
  }
  out.push(pts[n - 1])
  return out.filter(
    (p, idx, arr) => idx === 0 || Math.hypot(p[0] - arr[idx - 1][0], p[1] - arr[idx - 1][1]) > 1.5,
  )
}

export function toRoundedPath(pts, radius90 = 26, radiusObtuse = 38) {
  if (!pts || pts.length < 2) return ""
  if (pts.length === 2) {
    return `M ${round1(pts[0][0])} ${round1(pts[0][1])} L ${round1(pts[1][0])} ${round1(pts[1][1])}`
  }
  let d = `M ${round1(pts[0][0])} ${round1(pts[0][1])}`
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const c = pts[i + 1]
    const d1 = Math.hypot(b[0] - a[0], b[1] - a[1])
    const d2 = Math.hypot(c[0] - b[0], c[1] - b[1])
    if (d1 < 1 || d2 < 1) continue
    const dot = ((a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1])) / (d1 * d2)
    if (dot < FILLET_PARAMS.collinearDotSkip) {
      d += ` L ${round1(b[0])} ${round1(b[1])}`
      continue
    }
    const targetR = dot < -0.25 ? radiusObtuse : radius90
    const maxStart =
      i === 1 ? Math.max(0, d1 - FILLET_PARAMS.minStartStub) : d1 * FILLET_PARAMS.maxLegFraction
    const maxEnd =
      i === pts.length - 2
        ? Math.max(0, d2 - FILLET_PARAMS.minEndStub)
        : d2 * FILLET_PARAMS.maxLegFraction
    const r = Math.min(targetR, maxStart, maxEnd)
    if (r < 0.5) {
      d += ` L ${round1(b[0])} ${round1(b[1])}`
      continue
    }
    const p1x = b[0] - ((b[0] - a[0]) / d1) * r
    const p1y = b[1] - ((b[1] - a[1]) / d1) * r
    const p2x = b[0] + ((c[0] - b[0]) / d2) * r
    const p2y = b[1] + ((c[1] - b[1]) / d2) * r
    d += ` L ${round1(p1x)} ${round1(p1y)} Q ${round1(b[0])} ${round1(b[1])} ${round1(p2x)} ${round1(p2y)}`
  }
  const last = pts[pts.length - 1]
  d += ` L ${round1(last[0])} ${round1(last[1])}`
  return d
}

function sampleBg(x, y, bgRects, fallbackBg = "#ffffff") {
  let color = fallbackBg
  let bestArea = Infinity
  for (const r of bgRects) {
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      const area = r.w * r.h
      if (area < bestArea) {
        bestArea = area
        color = r.fill
      }
    }
  }
  return color
}

export function buildCrossingHalos(orderedEdges, bgRects, fallbackBg = "#ffffff") {
  const flatByIdx = orderedEdges.map((e) => flattenSvgPath(e.d))
  const halosById = new Map()
  for (const e of orderedEdges) halosById.set(e.id, [])

  for (let i = 0; i < orderedEdges.length; i++) {
    for (let j = i + 1; j < orderedEdges.length; j++) {
      const topEdge = orderedEdges[j]
      const hits = findCrossings(flatByIdx[j], flatByIdx[i])
      for (const h of hits) {
        const bg = sampleBg(h.x, h.y, bgRects, fallbackBg)
        const span = HALO_PARAMS.halfSpan
        halosById.get(topEdge.id).push({
          d: `M ${round1(h.x - h.tx * span)} ${round1(h.y - h.ty * span)} L ${round1(h.x + h.tx * span)} ${round1(h.y + h.ty * span)}`,
          stroke: bg,
        })
      }
    }
  }
  return halosById
}

export function factionBgRects(doc, fallbackBg = "#ffffff") {
  return (doc.nodes || [])
    .filter((n) => n.type === "compartment" && n.shape === "faction")
    .map((n) => ({
      x: Number(n.x),
      y: Number(n.y),
      w: Number(n.width),
      h: Number(n.height),
      fill: n.fill || fallbackBg,
    }))
}

function minNonIncidentWireDist(segsA, segsB, shareNode, portPtsA, portPtsB) {
  let minD = Infinity
  for (const a of segsA) {
    const ax = (a.x1 + a.x2) / 2
    const ay = (a.y1 + a.y2) / 2
    for (const b of segsB) {
      if (shareNode) {
        const bx = (b.x1 + b.x2) / 2
        const by = (b.y1 + b.y2) / 2
        let nearPort = false
        for (const pa of portPtsA) {
          for (const pb of portPtsB) {
            if (
              Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) < 48 &&
              (Math.hypot(ax - pa[0], ay - pa[1]) < 24 || Math.hypot(bx - pb[0], by - pb[1]) < 24)
            ) {
              nearPort = true
            }
          }
        }
        if (nearPort) continue
      }
      const d = segDist(a, b)
      if (d < minD) minD = d
    }
  }
  return minD
}

function buildHeadZone(id, pts) {
  const pEnd = pts[pts.length - 1]
  const inDir = snapOrtho(unitVec(pts[pts.length - 2], pEnd))
  const bx = pEnd[0] - inDir[0] * 14
  const by = pEnd[1] - inDir[1] * 14
  return {
    id,
    x1: Math.min(pEnd[0], bx) - (Math.abs(inDir[1]) > 0.5 ? ROUTING_PARAMS.headPad : 2),
    x2: Math.max(pEnd[0], bx) + (Math.abs(inDir[1]) > 0.5 ? ROUTING_PARAMS.headPad : 2),
    y1: Math.min(pEnd[1], by) - (Math.abs(inDir[0]) > 0.5 ? ROUTING_PARAMS.headPad : 2),
    y2: Math.max(pEnd[1], by) + (Math.abs(inDir[0]) > 0.5 ? ROUTING_PARAMS.headPad : 2),
  }
}

function validateRouteCandidate(
  candD,
  candPts,
  rec,
  actors,
  labelObstacles,
  headZones,
  currentFlat,
  currentPts,
  currentStraight,
  origFlat,
  aggressive,
) {
  const candFlat = flattenSvgPath(candD)
  if (!candFlat.length) return false
  for (const n of actors) {
    const r = { x1: n.x + 1, y1: n.y + 1, x2: n.x + n.w - 1, y2: n.y + n.h - 1 }
    if (candFlat.some((s) => segHitsRect(s.x1, s.y1, s.x2, s.y2, r))) return false
  }
  if (aggressive) {
    for (const lbl of labelObstacles) {
      if (candFlat.some((s) => segHitsRect(s.x1, s.y1, s.x2, s.y2, lbl))) return false
    }
  }
  for (const hz of headZones) {
    if (hz.id === rec.e.id) continue
    if (candFlat.some((s) => segHitsRect(s.x1, s.y1, s.x2, s.y2, hz))) return false
  }
  const candStraight = extractStraightSegs(candD)
  const candPorts = [candPts[0], candPts[candPts.length - 1]]
  const candCorners = candPts.slice(1, -1)
  const origSelf = origFlat.get(rec.e.id) || []
  for (const [oeid, oFlat] of currentFlat.entries()) {
    if (oeid === rec.e.id) continue
    const oMeta = currentPts.get(oeid)
    if (!oMeta) continue
    const shareNode =
      rec.e.from === oMeta.from ||
      rec.e.to === oMeta.to ||
      rec.e.from === oMeta.to ||
      rec.e.to === oMeta.from
    const origOther = origFlat.get(oeid) || []
    const origCross = findCrossings(origSelf, origOther)
    const candCross = findCrossings(candFlat, oFlat)
    if (candCross.length > origCross.length) return false
    for (const hit of candCross) {
      if (aggressive && hit.angleDeg < ROUTING_PARAMS.minCrossingAngleDeg) return false
      const minDist = aggressive ? ROUTING_PARAMS.minCornerCrossDist : 10.5
      if (candCorners.some((c) => Math.hypot(hit.x - c[0], hit.y - c[1]) < minDist)) return false
      const oCorners = oMeta.pts.slice(1, -1)
      if (oCorners.some((oc) => Math.hypot(hit.x - oc[0], hit.y - oc[1]) < minDist)) return false
    }
    const oStraight = currentStraight.get(oeid) || []
    for (const cs of candStraight) {
      for (const os of oStraight) {
        const cH = Math.abs(cs[1] - cs[3]) < 0.8
        const oH = Math.abs(os[1] - os[3]) < 0.8
        const cV = Math.abs(cs[0] - cs[2]) < 0.8
        const oV = Math.abs(os[0] - os[2]) < 0.8
        if (cH && oH && Math.abs(cs[1] - os[1]) < 6) {
          const ov =
            Math.min(Math.max(cs[0], cs[2]), Math.max(os[0], os[2])) -
            Math.max(Math.min(cs[0], cs[2]), Math.min(os[0], os[2]))
          if (ov > 6) return false
        }
        if (cV && oV && Math.abs(cs[0] - os[0]) < 6) {
          const ov =
            Math.min(Math.max(cs[1], cs[3]), Math.max(os[1], os[3])) -
            Math.max(Math.min(cs[1], cs[3]), Math.min(os[1], os[3]))
          if (ov > 6) return false
        }
      }
    }
    if (aggressive && candCross.length === 0 && oFlat.length) {
      const oPorts = [
        [oFlat[0].x1, oFlat[0].y1],
        [oFlat[oFlat.length - 1].x2, oFlat[oFlat.length - 1].y2],
      ]
      const origMin = minNonIncidentWireDist(origSelf, origOther, shareNode, candPorts, oPorts)
      const candMin = minNonIncidentWireDist(candFlat, oFlat, shareNode, candPorts, oPorts)
      if (candMin < ROUTING_PARAMS.minWireClearance && candMin < origMin - 0.5) return false
    }
  }
  return true
}

// Routes a native Studio v5 document using `libavoid-js`, applies open-air
// string-pulling + 45° outer chamfers + decoupled soft quadratic fillets
// gated against node/label/arrowhead hits, wobble, double/shallow crossings,
// collinear overlaps, and wire bunching, orders solid edges over dashed edges,
// and computes exact wash-colored crossing halos.
// Edges listed in `skipEdgeIds` (user-edited `manual_route` edges) are skipped
// so hand-tuned waypoints are never overwritten.
export function routeStudioDocument(
  doc,
  Avoid,
  fallbackBg = "#ffffff",
  { skipEdgeIds = null, applyLabels = false } = {},
) {
  const labelsResult = applyLabels ? layoutStudioLabels(doc) : null
  const workDoc = labelsResult ? labelsResult.document : doc
  const skipped = skipEdgeIds instanceof Set ? skipEdgeIds : new Set()
  const actors = (workDoc.nodes || [])
    .filter((n) => n.type === "gene" || n.type === "molecule" || n.type === "gauge")
    .map((n) => ({
      id: n.id,
      kind: n.type === "gene" ? "gene" : n.type === "molecule" ? "molecule" : "gauge",
      label: n.symbol || n.label || n.id,
      x: Number(n.x),
      y: Number(n.y),
      w: Number(n.width),
      h: Number(n.height),
    }))
  const byId = new Map(actors.map((n) => [n.id, n]))
  const bgRects = factionBgRects(workDoc, fallbackBg)
  const labelObstacles = (workDoc.nodes || [])
    .filter((n) => n.type === "text" && n.text)
    .map((n) => {
      const box = buildTextLabelBox(n, Number(n.x), n.align || "left")
      return { owner: n.id, x1: box.x1, y1: box.y1, x2: box.x2, y2: box.y2 }
    })
  const docWidth = Number(workDoc.width) || 1000
  const docHeight = Number(workDoc.height) || 1000
  for (const n of workDoc.nodes || []) {
    if (n.type !== "compartment" || n.shape !== "faction" || !n.label) continue
    const box = buildFactionLabelBox(n, n.label_align || "left", docHeight)
    labelObstacles.push({
      owner: n.id,
      x1: box.x1 - 2,
      y1: box.y1 - 2,
      x2: box.x2 + 2,
      y2: box.y2 + 6,
    })
  }
  const topFactionBoxes = (workDoc.nodes || [])
    .filter((n) => n.type === "compartment" && n.shape === "faction" && n.label && Number(n.y) < 40)
    .map((n) => buildFactionLabelBox(n, n.label_align || "left", docHeight))
  const topWallY = topFactionBoxes.length
    ? Math.min(docHeight - 100, Math.max(...topFactionBoxes.map((b) => b.y2)) + 6)
    : 2
  const nodeObstacles = []
  const captionObstacles = []
  for (const n of actors) {
    nodeObstacles.push({
      owner: n.id,
      x1: n.x - 8,
      y1: n.y - 8,
      x2: n.x + n.w + 8,
      y2: n.y + n.h + 8,
    })
    if (n.kind === "gene") {
      const lw = approxGeneLabelWidth(n.label || n.id) + PATHWAY_TYPE_SCALE.geneInkGap * 2
      const cx = n.x + n.w / 2
      // Dedicated owner so skipOwners([fromId]) never disables collision checks on a gene's own caption.
      captionObstacles.push({
        owner: `__cap:${n.id}`,
        x1: cx - lw / 2,
        y1: n.y + n.h + 2,
        x2: cx + lw / 2,
        y2: n.y + n.h + 2 + PATHWAY_TYPE_SCALE.geneLabelHeight,
      })
    }
  }
  const allObstacles = [...nodeObstacles, ...captionObstacles, ...labelObstacles]

  const clampFrac = (v) => Math.max(0.05, Math.min(0.95, Number.isFinite(v) ? v : 0.5))
  const manualVertexFrac = (node, side, pt) => {
    if (!node || !pt) return 0.5
    if (side === "left" || side === "right") return clampFrac((Number(pt.y) - node.y) / node.h)
    return clampFrac((Number(pt.x) - node.x) / node.w)
  }
  const resolved = resolvePorts(
    actors,
    (workDoc.edges || []).map((e) => {
      const isManual =
        e.manual_route === true &&
        Array.isArray(e.vertices) &&
        e.vertices.length > 0 &&
        !skipped.has(e.id)
      const fn = byId.get(e.from)
      const tn = byId.get(e.to)
      const autoPair = fn && tn ? chooseFacingSides(fn, tn) : ["right", "left"]
      const fromSide = e.source_side && e.source_side !== "any" ? e.source_side : autoPair[0]
      const toSide = e.target_side && e.target_side !== "any" ? e.target_side : autoPair[1]
      if (isManual) {
        return {
          ...e,
          manualRoute: true,
          fromSide,
          toSide,
          fromFrac: manualVertexFrac(fn, fromSide, e.vertices[0]),
          toFrac: manualVertexFrac(tn, toSide, e.vertices[e.vertices.length - 1]),
        }
      }
      return {
        ...e,
        fromSide: e.source_side || "",
        toSide: e.target_side || "",
      }
    }),
    labelObstacles,
  )

  const router = new Avoid.Router(Avoid.RouterFlag.OrthogonalRouting)
  router.setRoutingParameter(
    Avoid.RoutingParameter.shapeBufferDistance,
    ROUTING_PARAMS.shapeBufferDistance,
  )
  router.setRoutingParameter(
    Avoid.RoutingParameter.idealNudgingDistance,
    ROUTING_PARAMS.idealNudgingDistance,
  )
  router.setRoutingParameter(Avoid.RoutingParameter.segmentPenalty, ROUTING_PARAMS.segmentPenalty)
  router.setRoutingParameter(Avoid.RoutingParameter.anglePenalty, ROUTING_PARAMS.anglePenalty)
  router.setRoutingParameter(Avoid.RoutingParameter.crossingPenalty, ROUTING_PARAMS.crossingPenalty)
  router.setRoutingParameter(
    Avoid.RoutingParameter.reverseDirectionPenalty,
    ROUTING_PARAMS.reverseDirectionPenalty,
  )
  router.setRoutingParameter(Avoid.RoutingParameter.fixedSharedPathPenalty, 300)
  router.setRoutingOption(Avoid.RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes, false)
  router.setRoutingOption(Avoid.RoutingOption.nudgeOrthogonalTouchingColinearSegments, true)
  router.setRoutingOption(Avoid.RoutingOption.nudgeSharedPathsWithCommonEndPoint, true)
  router.setRoutingOption(Avoid.RoutingOption.penaliseOrthogonalSharedPathsAtConnEnds, true)
  router.setRoutingOption(Avoid.RoutingOption.performUnifyingNudgingPreprocessingStep, true)

  const shapes = new Map()
  for (const n of actors) {
    shapes.set(n.id, router.addShape({ x: n.x - 4, y: n.y - 4, width: n.w + 8, height: n.h + 8 }))
    if (n.kind === "gene") {
      const lw = approxGeneLabelWidth(n.label || n.id) + 12
      router.addShape({ x: n.x + n.w / 2 - lw / 2, y: n.y + n.h + 2, width: lw, height: 20 })
    }
  }
  for (const r of labelObstacles) {
    router.addShape({ x: r.x1, y: r.y1, width: r.x2 - r.x1, height: r.y2 - r.y1 })
  }
  // Keep auto-routed corridors inside the visible canvas margins (prevents negative OOB elbows)
  // and strictly below top-edge faction header bands so faction names always sit above every wire.
  const wallPad = 40
  router.addShape({
    x: -wallPad,
    y: -wallPad,
    width: docWidth + wallPad * 2,
    height: topWallY + wallPad,
  })
  router.addShape({
    x: -wallPad,
    y: docHeight - 2,
    width: docWidth + wallPad * 2,
    height: wallPad + 2,
  })
  router.addShape({ x: -wallPad, y: -wallPad, width: wallPad + 2, height: docHeight + wallPad * 2 })
  router.addShape({
    x: docWidth - 2,
    y: -wallPad,
    width: wallPad + 2,
    height: docHeight + wallPad * 2,
  })

  const pinOn = (n, side, frac) => {
    const pad = 4
    const bx = n.x - pad
    const by = n.y - pad
    const bw = n.w + pad * 2
    const bh = n.h + pad * 2
    const px = side === "left" ? bx : side === "right" ? bx + bw : n.x + n.w * frac
    const py = side === "top" ? by : side === "bottom" ? by + bh : n.y + n.h * frac
    const dir =
      side === "left"
        ? Avoid.ConnDirFlag.ConnDirLeft
        : side === "right"
          ? Avoid.ConnDirFlag.ConnDirRight
          : side === "top"
            ? Avoid.ConnDirFlag.ConnDirUp
            : Avoid.ConnDirFlag.ConnDirDown
    return {
      fx: (px - bx) / bw,
      fy: (py - by) / bh,
      sx: round1(px + (side === "left" ? -2 : side === "right" ? 2 : 0)),
      sy: round1(py + (side === "top" ? -2 : side === "bottom" ? 2 : 0)),
      dir,
    }
  }

  const pinCount = new Map()
  const routes = []
  const manualRoutes = []
  for (const e of resolved) {
    if (skipped.has(e.id)) continue
    const fn = byId.get(e.from)
    const tn = byId.get(e.to)
    if (!fn || !tn) continue
    const p1 = pinOn(fn, e.fromSide, e.fromFrac)
    const p2 = pinOn(tn, e.toSide, e.toFrac)
    if (e.manualRoute) {
      const rawPts = simplifyOrth([
        [p1.sx, p1.sy],
        ...e.vertices.map((v) => [round1(Number(v.x)), round1(Number(v.y))]),
        [p2.sx, p2.sy],
      ])
      manualRoutes.push({ e, p1, p2, pts: rawPts, rawPts, manualRoute: true })
      continue
    }
    const fsh = shapes.get(e.from)
    const tsh = shapes.get(e.to)
    const id1 = (pinCount.get(e.from) || 0) + 1
    pinCount.set(e.from, id1)
    const id2 = (pinCount.get(e.to) || 0) + 1
    pinCount.set(e.to, id2)
    fsh.addPin({ classId: id1, x: p1.fx, y: p1.fy, directions: p1.dir })
    tsh.addPin({ classId: id2, x: p2.fx, y: p2.fy, directions: p2.dir })
    const conn = router.addConnector({ shape: fsh, pin: id1 }, { shape: tsh, pin: id2 })
    const rec = { e, p1, p2, pts: [], rawPts: [] }
    conn.setCallback((c) => {
      rec.pts = c.displayRoute().map((p) => [round1(p.x), round1(p.y)])
    })
    routes.push(rec)
  }
  router.processTransaction()
  router.delete()

  // Guard against libavoid silently abandoning a connector (returning a straight
  // center-to-center line) when a label shape or 14px buffer pinches a pin exit.
  // Retry only affected connectors with tighter actor+caption-only routing.
  const isFailedRoute = (rec) => {
    if (rec.pts.length < 2) return true
    const dStart = Math.hypot(rec.pts[0][0] - rec.p1.sx, rec.pts[0][1] - rec.p1.sy)
    const dEnd = Math.hypot(
      rec.pts[rec.pts.length - 1][0] - rec.p2.sx,
      rec.pts[rec.pts.length - 1][1] - rec.p2.sy,
    )
    return dStart > 12 || dEnd > 12
  }
  const failed = routes.filter(isFailedRoute)
  if (failed.length) {
    const runRetry = (pending, bufDist, nudgeDist, includeLabels = false) => {
      const r2 = new Avoid.Router(Avoid.RouterFlag.OrthogonalRouting)
      r2.setRoutingParameter(Avoid.RoutingParameter.shapeBufferDistance, bufDist)
      r2.setRoutingParameter(Avoid.RoutingParameter.idealNudgingDistance, nudgeDist)
      r2.setRoutingParameter(Avoid.RoutingParameter.segmentPenalty, ROUTING_PARAMS.segmentPenalty)
      r2.setRoutingParameter(Avoid.RoutingParameter.anglePenalty, ROUTING_PARAMS.anglePenalty)
      r2.setRoutingParameter(Avoid.RoutingParameter.crossingPenalty, ROUTING_PARAMS.crossingPenalty)
      r2.setRoutingParameter(
        Avoid.RoutingParameter.reverseDirectionPenalty,
        ROUTING_PARAMS.reverseDirectionPenalty,
      )
      r2.setRoutingParameter(Avoid.RoutingParameter.fixedSharedPathPenalty, 300)
      r2.setRoutingOption(Avoid.RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes, false)
      r2.setRoutingOption(Avoid.RoutingOption.nudgeOrthogonalTouchingColinearSegments, true)
      r2.setRoutingOption(Avoid.RoutingOption.nudgeSharedPathsWithCommonEndPoint, true)
      r2.setRoutingOption(Avoid.RoutingOption.penaliseOrthogonalSharedPathsAtConnEnds, true)
      r2.setRoutingOption(Avoid.RoutingOption.performUnifyingNudgingPreprocessingStep, true)
      r2.addShape({
        x: -wallPad,
        y: -wallPad,
        width: docWidth + wallPad * 2,
        height: topWallY + wallPad,
      })
      r2.addShape({
        x: -wallPad,
        y: docHeight - 2,
        width: docWidth + wallPad * 2,
        height: wallPad + 2,
      })
      r2.addShape({ x: -wallPad, y: -wallPad, width: wallPad + 2, height: docHeight + wallPad * 2 })
      r2.addShape({
        x: docWidth - 2,
        y: -wallPad,
        width: wallPad + 2,
        height: docHeight + wallPad * 2,
      })
      const s2 = new Map()
      for (const n of actors) {
        s2.set(n.id, r2.addShape({ x: n.x - 4, y: n.y - 4, width: n.w + 8, height: n.h + 8 }))
        if (n.kind === "gene") {
          const lw = approxGeneLabelWidth(n.label || n.id) + 12
          r2.addShape({ x: n.x + n.w / 2 - lw / 2, y: n.y + n.h + 2, width: lw, height: 20 })
        }
      }
      if (includeLabels) {
        for (const r of labelObstacles) {
          r2.addShape({ x: r.x1, y: r.y1, width: r.x2 - r.x1, height: r.y2 - r.y1 })
        }
      }
      const pc2 = new Map()
      for (const rec of pending) {
        const fsh = s2.get(rec.e.from)
        const tsh = s2.get(rec.e.to)
        const id1 = (pc2.get(rec.e.from) || 0) + 1
        pc2.set(rec.e.from, id1)
        const id2 = (pc2.get(rec.e.to) || 0) + 1
        pc2.set(rec.e.to, id2)
        fsh.addPin({ classId: id1, x: rec.p1.fx, y: rec.p1.fy, directions: rec.p1.dir })
        tsh.addPin({ classId: id2, x: rec.p2.fx, y: rec.p2.fy, directions: rec.p2.dir })
        const conn = r2.addConnector({ shape: fsh, pin: id1 }, { shape: tsh, pin: id2 })
        rec.pts = []
        conn.setCallback((c) => {
          rec.pts = c.displayRoute().map((p) => [round1(p.x), round1(p.y)])
        })
      }
      r2.processTransaction()
      r2.delete()
    }
    // Retry ALL connectors together — keep label obstacles while stepping down
    // buffer (13 -> 12.5) so wires don't drift across territory/header labels.
    runRetry(routes, 13, 10, true)
    if (routes.some(isFailedRoute)) runRetry(routes, 12.5, 9, true)
    if (routes.some(isFailedRoute)) runRetry(routes, 13, 10, false)
    if (routes.some(isFailedRoute)) runRetry(routes, 12.5, 9, false)
    if (routes.some(isFailedRoute)) runRetry(routes, 6, 6, false)
  }

  const headZones = []
  const origFlat = new Map()
  const currentFlat = new Map()
  const currentPts = new Map()
  const currentStraight = new Map()
  for (const rec of routes) {
    const rawPts =
      rec.pts.length >= 2
        ? simplifyOrth([[rec.p1.sx, rec.p1.sy], ...rec.pts.slice(1, -1), [rec.p2.sx, rec.p2.sy]])
        : [
            [rec.p1.sx, rec.p1.sy],
            [rec.p2.sx, rec.p2.sy],
          ]
    rec.rawPts = rawPts
    if (rawPts.length >= 2) headZones.push(buildHeadZone(rec.e.id, rawPts))
  }
  for (const rec of manualRoutes) {
    if (rec.rawPts.length >= 2) headZones.push(buildHeadZone(rec.e.id, rec.rawPts))
  }

  // Nudge interior orthogonal segments that graze another wire's arrowhead zone
  // out of the 12px arrowhead box when an obstacle- and overlap-free parallel track exists.
  const segClearAll = (a, b, skipId, includeHeads) => {
    for (const o of nodeObstacles) {
      if (o.owner !== skipId && segHitsRect(a[0], a[1], b[0], b[1], o)) return false
    }
    for (const o of captionObstacles) {
      if (segHitsRect(a[0], a[1], b[0], b[1], o)) return false
    }
    if (includeHeads) {
      for (const hz of headZones) {
        if (hz.id === skipId) continue
        if (segHitsRect(a[0], a[1], b[0], b[1], hz)) return false
      }
    }
    return true
  }
  const hasSegOverlap = (pts, ownId) => {
    const checkRoutes = manualRoutes.length ? [...routes, ...manualRoutes] : routes
    for (let i = 0; i < pts.length - 1; i++) {
      const a1 = pts[i]
      const a2 = pts[i + 1]
      const aH = Math.abs(a1[1] - a2[1]) < 0.8
      const aV = Math.abs(a1[0] - a2[0]) < 0.8
      if (!aH && !aV) continue
      for (const other of checkRoutes) {
        if (other.e.id === ownId) continue
        const op = other.rawPts
        for (let j = 0; j < op.length - 1; j++) {
          const b1 = op[j]
          const b2 = op[j + 1]
          const bH = Math.abs(b1[1] - b2[1]) < 0.8
          const bV = Math.abs(b1[0] - b2[0]) < 0.8
          if (aH && bH && Math.abs(a1[1] - b1[1]) < 6) {
            const ov =
              Math.min(Math.max(a1[0], a2[0]), Math.max(b1[0], b2[0])) -
              Math.max(Math.min(a1[0], a2[0]), Math.min(b1[0], b2[0]))
            if (ov > -2) return true
          }
          if (aV && bV && Math.abs(a1[0] - b1[0]) < 6) {
            const ov =
              Math.min(Math.max(a1[1], a2[1]), Math.max(b1[1], b2[1])) -
              Math.max(Math.min(a1[1], a2[1]), Math.min(b1[1], b2[1]))
            if (ov > -2) return true
          }
          if (aH && bV) {
            const cx = b1[0]
            const cy = a1[1]
            if (
              cx >= Math.min(a1[0], a2[0]) - 0.5 &&
              cx <= Math.max(a1[0], a2[0]) + 0.5 &&
              cy >= Math.min(b1[1], b2[1]) - 0.5 &&
              cy <= Math.max(b1[1], b2[1]) + 0.5
            ) {
              const dA = Math.min(
                i > 0 ? Math.abs(cx - a1[0]) : 999,
                i < pts.length - 2 ? Math.abs(cx - a2[0]) : 999,
              )
              const dB = Math.min(
                j > 0 ? Math.abs(cy - b1[1]) : 999,
                j < op.length - 2 ? Math.abs(cy - b2[1]) : 999,
              )
              if (Math.min(dA, dB) < 9.5) return true
            }
          }
          if (aV && bH) {
            const cx = a1[0]
            const cy = b1[1]
            if (
              cy >= Math.min(a1[1], a2[1]) - 0.5 &&
              cy <= Math.max(a1[1], a2[1]) + 0.5 &&
              cx >= Math.min(b1[0], b2[0]) - 0.5 &&
              cx <= Math.max(b1[0], b2[0]) + 0.5
            ) {
              const dA = Math.min(
                i > 0 ? Math.abs(cy - a1[1]) : 999,
                i < pts.length - 2 ? Math.abs(cy - a2[1]) : 999,
              )
              const dB = Math.min(
                j > 0 ? Math.abs(cx - b1[0]) : 999,
                j < op.length - 2 ? Math.abs(cx - b2[0]) : 999,
              )
              if (Math.min(dA, dB) < 9.5) return true
            }
          }
        }
      }
    }
    return false
  }
  const hasSegHeadHit = (pts, ownId) =>
    pts
      .slice(0, -1)
      .some((a, i) =>
        headZones.some(
          (hz) => hz.id !== ownId && segHitsRect(a[0], a[1], pts[i + 1][0], pts[i + 1][1], hz),
        ),
      )
  const hasSegNodePortCross = (pts, rec) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a1 = pts[i]
      const a2 = pts[i + 1]
      const aH = Math.abs(a1[1] - a2[1]) < 0.8
      const aV = Math.abs(a1[0] - a2[0]) < 0.8
      if (!aH && !aV) continue
      for (const other of routes) {
        if (other.e.id === rec.e.id) continue
        const share =
          rec.e.from === other.e.from ||
          rec.e.to === other.e.to ||
          rec.e.from === other.e.to ||
          rec.e.to === other.e.from
        if (!share) continue
        const op = other.rawPts
        for (let j = 0; j < op.length - 1; j++) {
          const b1 = op[j]
          const b2 = op[j + 1]
          const bH = Math.abs(b1[1] - b2[1]) < 0.8
          const bV = Math.abs(b1[0] - b2[0]) < 0.8
          if (aH && bV) {
            if (
              b1[0] > Math.min(a1[0], a2[0]) + 1 &&
              b1[0] < Math.max(a1[0], a2[0]) - 1 &&
              a1[1] > Math.min(b1[1], b2[1]) + 1 &&
              a1[1] < Math.max(b1[1], b2[1]) - 1
            )
              return true
          }
          if (aV && bH) {
            if (
              a1[0] > Math.min(b1[0], b2[0]) + 1 &&
              a1[0] < Math.max(b1[0], b2[0]) - 1 &&
              b1[1] > Math.min(a1[1], a2[1]) + 1 &&
              b1[1] < Math.max(a1[1], a2[1]) - 1
            )
              return true
          }
        }
      }
    }
    return false
  }
  const tryShiftInteriorSeg = (rec, i, offs) => {
    const pts = rec.rawPts
    const a = pts[i]
    const b = pts[i + 1]
    const isH = Math.abs(a[1] - b[1]) < 0.8
    const isV = Math.abs(a[0] - b[0]) < 0.8
    if (!isH && !isV) return false
    for (const off of offs) {
      const cand = pts.map((p) => [p[0], p[1]])
      if (isH) {
        cand[i][1] = round1(cand[i][1] + off)
        cand[i + 1][1] = round1(cand[i + 1][1] + off)
      } else {
        cand[i][0] = round1(cand[i][0] + off)
        cand[i + 1][0] = round1(cand[i + 1][0] + off)
      }
      const dPrev = Math.hypot(cand[i][0] - cand[i - 1][0], cand[i][1] - cand[i - 1][1])
      const dNext = Math.hypot(cand[i + 2][0] - cand[i + 1][0], cand[i + 2][1] - cand[i + 1][1])
      if (i === 1 && dPrev < 10.5) continue
      if (i === cand.length - 3 && dNext < 11.5) continue
      if (dPrev < 2 || dNext < 2) continue
      if (
        cand[i][0] < 4 ||
        cand[i][0] > docWidth - 4 ||
        cand[i][1] < Math.max(4, topWallY) ||
        cand[i][1] > docHeight - 4 ||
        cand[i + 1][0] < 4 ||
        cand[i + 1][0] > docWidth - 4 ||
        cand[i + 1][1] < Math.max(4, topWallY) ||
        cand[i + 1][1] > docHeight - 4
      ) {
        continue
      }
      const ok =
        segClearAll(cand[i - 1], cand[i], rec.e.from, false) &&
        segClearAll(cand[i], cand[i + 1], rec.e.id, true) &&
        segClearAll(cand[i + 1], cand[i + 2], rec.e.to, false) &&
        !hasSegHeadHit(cand, rec.e.id) &&
        !hasSegOverlap(cand, rec.e.id) &&
        !hasSegNodePortCross(cand, rec)
      if (ok) {
        rec.rawPts = simplifyOrth(cand)
        return true
      }
    }
    return false
  }
  const offs = [5, -5, 9, -9, 13, -13, 18, -18, 24, -24, 30, -30]
  for (const rec of routes) {
    if (rec.rawPts.length < 4) continue
    for (let i = 1; i <= rec.rawPts.length - 3; i++) {
      const a = rec.rawPts[i]
      const b = rec.rawPts[i + 1]
      const hitsHead = headZones.some(
        (hz) => hz.id !== rec.e.id && segHitsRect(a[0], a[1], b[0], b[1], hz),
      )
      if (!hitsHead) continue
      if (tryShiftInteriorSeg(rec, i, offs)) continue
      // Fallback: shift even if a pre-existing elbow/port-cross stays, as long as head hit clears.
      for (const off of offs) {
        const cand = rec.rawPts.map((p) => [p[0], p[1]])
        const isH = Math.abs(a[1] - b[1]) < 0.8
        if (isH) {
          cand[i][1] = round1(cand[i][1] + off)
          cand[i + 1][1] = round1(cand[i + 1][1] + off)
        } else {
          cand[i][0] = round1(cand[i][0] + off)
          cand[i + 1][0] = round1(cand[i + 1][0] + off)
        }
        const dPrev = Math.hypot(cand[i][0] - cand[i - 1][0], cand[i][1] - cand[i - 1][1])
        const dNext = Math.hypot(cand[i + 2][0] - cand[i + 1][0], cand[i + 2][1] - cand[i + 1][1])
        if (i === 1 && dPrev < 10.5) continue
        if (i === cand.length - 3 && dNext < 11.5) continue
        if (
          cand[i][0] < 4 ||
          cand[i][0] > docWidth - 4 ||
          cand[i][1] < 4 ||
          cand[i][1] > docHeight - 4 ||
          cand[i + 1][0] < 4 ||
          cand[i + 1][0] > docWidth - 4 ||
          cand[i + 1][1] < 4 ||
          cand[i + 1][1] > docHeight - 4
        )
          continue
        if (
          segClearAll(cand[i - 1], cand[i], rec.e.from, false) &&
          segClearAll(cand[i], cand[i + 1], rec.e.id, true) &&
          segClearAll(cand[i + 1], cand[i + 2], rec.e.to, false) &&
          !hasSegHeadHit(cand, rec.e.id) &&
          !hasSegOverlap(cand, rec.e.id)
        ) {
          rec.rawPts = simplifyOrth(cand)
          break
        }
      }
    }
  }
  // Nudge residual corner-on-crossing (< 9.5px) and kissing parallel segments.
  const tryShiftInteriorAllowPortCross = (rec, i, shiftOffs) => {
    const pts = rec.rawPts
    const a = pts[i]
    const b = pts[i + 1]
    const isH = Math.abs(a[1] - b[1]) < 0.8
    const isV = Math.abs(a[0] - b[0]) < 0.8
    if (!isH && !isV) return false
    for (const off of shiftOffs) {
      const cand = pts.map((p) => [p[0], p[1]])
      if (isH) {
        cand[i][1] = round1(cand[i][1] + off)
        cand[i + 1][1] = round1(cand[i + 1][1] + off)
      } else {
        cand[i][0] = round1(cand[i][0] + off)
        cand[i + 1][0] = round1(cand[i + 1][0] + off)
      }
      const dPrev = Math.hypot(cand[i][0] - cand[i - 1][0], cand[i][1] - cand[i - 1][1])
      const dNext = Math.hypot(cand[i + 2][0] - cand[i + 1][0], cand[i + 2][1] - cand[i + 1][1])
      if (i === 1 && dPrev < 10.5) continue
      if (i === cand.length - 3 && dNext < 11.5) continue
      if (dPrev < 2 || dNext < 2) continue
      if (
        cand[i][0] < 4 ||
        cand[i][0] > docWidth - 4 ||
        cand[i][1] < Math.max(4, topWallY) ||
        cand[i][1] > docHeight - 4 ||
        cand[i + 1][0] < 4 ||
        cand[i + 1][0] > docWidth - 4 ||
        cand[i + 1][1] < Math.max(4, topWallY) ||
        cand[i + 1][1] > docHeight - 4
      ) {
        continue
      }
      if (
        segClearAll(cand[i - 1], cand[i], rec.e.from, false) &&
        segClearAll(cand[i], cand[i + 1], rec.e.id, true) &&
        segClearAll(cand[i + 1], cand[i + 2], rec.e.to, false) &&
        !hasSegHeadHit(cand, rec.e.id) &&
        !hasSegOverlap(cand, rec.e.id)
      ) {
        rec.rawPts = simplifyOrth(cand)
        return true
      }
    }
    return false
  }
  for (const rec of routes) {
    if (rec.rawPts.length < 4) continue
    if (!hasSegOverlap(rec.rawPts, rec.e.id)) continue
    let shifted = false
    for (let i = 1; i <= rec.rawPts.length - 3; i++) {
      if (tryShiftInteriorSeg(rec, i, [4, -4, 7, -7, 11, -11, 15, -15, 20, -20])) {
        shifted = true
        break
      }
    }
    if (!shifted && manualRoutes.length) {
      for (let i = 1; i <= rec.rawPts.length - 3; i++) {
        if (tryShiftInteriorAllowPortCross(rec, i, [16, -16, 20, -20, 24, -24, 28, -28])) break
      }
    }
  }
  // Widen cramped start/end stubs (< 26px) so corners keep smooth >= 14px fillets
  // without introducing any < 38px same-direction S-jog.
  const hasShortSJog = (pts) => {
    for (let ci = 1; ci < pts.length - 2; ci++) {
      const p0 = pts[ci - 1]
      const p1 = pts[ci]
      const p2 = pts[ci + 1]
      const p3 = pts[ci + 2]
      const curLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
      const sameDir =
        (Math.abs(p1[0] - p0[0]) < 0.5 &&
          Math.abs(p3[0] - p2[0]) < 0.5 &&
          (p1[1] - p0[1]) * (p3[1] - p2[1]) > 0) ||
        (Math.abs(p1[1] - p0[1]) < 0.5 &&
          Math.abs(p3[1] - p2[1]) < 0.5 &&
          (p1[0] - p0[0]) * (p3[0] - p2[0]) > 0)
      if (sameDir && curLen < 38) return true
    }
    return false
  }
  const tryShiftNoJog = (rec, i, offs) => {
    const pts = rec.rawPts
    const a = pts[i]
    const b = pts[i + 1]
    const isH = Math.abs(a[1] - b[1]) < 0.8
    const isV = Math.abs(a[0] - b[0]) < 0.8
    if (!isH && !isV) return false
    const origPrev = Math.hypot(a[0] - pts[i - 1][0], a[1] - pts[i - 1][1])
    const origNext = Math.hypot(pts[i + 2][0] - b[0], pts[i + 2][1] - b[1])
    const origMin = Math.min(origPrev, origNext)
    let bestCand = null
    let bestMin = origMin + 0.5
    for (const off of offs) {
      const cand = pts.map((p) => [p[0], p[1]])
      if (isH) {
        cand[i][1] = round1(cand[i][1] + off)
        cand[i + 1][1] = round1(cand[i + 1][1] + off)
      } else {
        cand[i][0] = round1(cand[i][0] + off)
        cand[i + 1][0] = round1(cand[i + 1][0] + off)
      }
      const dPrev = Math.hypot(cand[i][0] - cand[i - 1][0], cand[i][1] - cand[i - 1][1])
      const dNext = Math.hypot(cand[i + 2][0] - cand[i + 1][0], cand[i + 2][1] - cand[i + 1][1])
      if (i === 1 && dPrev < 10.5) continue
      if (i === cand.length - 3 && dNext < 11.5) continue
      if (Math.min(dPrev, dNext) <= bestMin) continue
      if (
        cand[i][0] < 4 ||
        cand[i][0] > docWidth - 4 ||
        cand[i][1] < Math.max(4, topWallY) ||
        cand[i][1] > docHeight - 4 ||
        cand[i + 1][0] < 4 ||
        cand[i + 1][0] > docWidth - 4 ||
        cand[i + 1][1] < Math.max(4, topWallY) ||
        cand[i + 1][1] > docHeight - 4
      ) {
        continue
      }
      const simp = simplifyOrth(cand)
      if (hasShortSJog(simp)) continue
      if (
        segClearAll(cand[i - 1], cand[i], rec.e.from, false) &&
        segClearAll(cand[i], cand[i + 1], rec.e.id, true) &&
        segClearAll(cand[i + 1], cand[i + 2], rec.e.to, false) &&
        !hasSegHeadHit(cand, rec.e.id) &&
        !hasSegOverlap(cand, rec.e.id) &&
        !hasSegNodePortCross(cand, rec)
      ) {
        bestMin = Math.min(dPrev, dNext)
        bestCand = simp
      }
    }
    if (bestCand) {
      rec.rawPts = bestCand
      return true
    }
    return false
  }
  const widenOffs = [
    2, -2, 4, -4, 6, -6, 8, -8, 10, -10, 12, -12, 14, -14, 16, -16, 18, -18, 20, -20, 24, -24, 28,
    -28, 32, -32, 36, -36,
  ]
  for (const rec of routes) {
    if (rec.rawPts.length < 4) continue
    const firstLen = Math.hypot(
      rec.rawPts[1][0] - rec.rawPts[0][0],
      rec.rawPts[1][1] - rec.rawPts[0][1],
    )
    if (firstLen < 26) {
      tryShiftNoJog(rec, 1, widenOffs)
    }
    const lastIdx = rec.rawPts.length - 2
    const lastLen = Math.hypot(
      rec.rawPts[lastIdx + 1][0] - rec.rawPts[lastIdx][0],
      rec.rawPts[lastIdx + 1][1] - rec.rawPts[lastIdx][1],
    )
    if (lastLen < 26 && rec.rawPts.length >= 4) {
      tryShiftNoJog(rec, rec.rawPts.length - 3, widenOffs)
    }
  }
  // Nudge interior segments that cross over faction/territory/header labels
  // (when libavoid's label-free retry pushed a corridor onto a label strip).
  for (const rec of routes) {
    if (rec.rawPts.length < 4) continue
    for (let i = 1; i <= rec.rawPts.length - 3; i++) {
      const a = rec.rawPts[i]
      const b = rec.rawPts[i + 1]
      const hitsLabel = labelObstacles.some((lbl) => segHitsRect(a[0], a[1], b[0], b[1], lbl))
      if (!hitsLabel) continue
      const isH = Math.abs(a[1] - b[1]) < 0.8
      const isV = Math.abs(a[0] - b[0]) < 0.8
      if (!isH && !isV) continue
      for (const off of [-18, 18, -22, 22, -14, 14, -26, 26, -30, 30]) {
        const cand = rec.rawPts.map((p) => [p[0], p[1]])
        if (isH) {
          cand[i][1] = round1(cand[i][1] + off)
          cand[i + 1][1] = round1(cand[i + 1][1] + off)
        } else {
          cand[i][0] = round1(cand[i][0] + off)
          cand[i + 1][0] = round1(cand[i + 1][0] + off)
        }
        const dPrev = Math.hypot(cand[i][0] - cand[i - 1][0], cand[i][1] - cand[i - 1][1])
        const dNext = Math.hypot(cand[i + 2][0] - cand[i + 1][0], cand[i + 2][1] - cand[i + 1][1])
        if (i === 1 && dPrev < 10.5) continue
        if (i === cand.length - 3 && dNext < 11.5) continue
        if (dPrev < 2 || dNext < 2) continue
        if (
          cand[i][0] < 4 ||
          cand[i][0] > docWidth - 4 ||
          cand[i][1] < 4 ||
          cand[i][1] > docHeight - 4 ||
          cand[i + 1][0] < 4 ||
          cand[i + 1][0] > docWidth - 4 ||
          cand[i + 1][1] < 4 ||
          cand[i + 1][1] > docHeight - 4
        ) {
          continue
        }
        if (
          labelObstacles.some((lbl) =>
            segHitsRect(cand[i][0], cand[i][1], cand[i + 1][0], cand[i + 1][1], lbl),
          )
        ) {
          continue
        }
        if (
          segClearAll(cand[i - 1], cand[i], rec.e.from, false) &&
          segClearAll(cand[i], cand[i + 1], rec.e.id, true) &&
          segClearAll(cand[i + 1], cand[i + 2], rec.e.to, false) &&
          !hasSegHeadHit(cand, rec.e.id) &&
          !hasSegOverlap(cand, rec.e.id) &&
          !hasSegNodePortCross(cand, rec)
        ) {
          rec.rawPts = simplifyOrth(cand)
          break
        }
      }
    }
  }

  // Keep horizontal interior segments off double-dashed membrane divider lines
  // (edges may still cross membranes vertically, just not ride inside the bilayer).
  const membraneBands = (workDoc.nodes || [])
    .filter((n) => n.type === "compartment" && n.shape === "membrane")
    .map((n) => {
      const midY = Number(n.y) + Number(n.height) / 2
      return { y1: midY - 8, y2: midY + 8, midY }
    })
  const inMembraneBand = (y) => membraneBands.some((b) => y >= b.y1 && y <= b.y2)
  for (const rec of routes) {
    if (rec.rawPts.length < 4) continue
    for (let i = 1; i <= rec.rawPts.length - 3; i++) {
      const a = rec.rawPts[i]
      const b = rec.rawPts[i + 1]
      if (Math.abs(a[1] - b[1]) >= 0.8 || Math.abs(a[0] - b[0]) < 16) continue
      const band = membraneBands.find((mb) => a[1] >= mb.y1 && a[1] <= mb.y2)
      if (!band) continue
      const targetsY = [
        band.midY - 14,
        band.midY + 14,
        band.midY - 18,
        band.midY + 18,
        band.midY - 22,
        band.midY + 22,
        band.midY - 26,
        band.midY + 26,
      ]
      for (const ty of targetsY) {
        if (inMembraneBand(ty)) continue
        const cand = rec.rawPts.map((p) => [p[0], p[1]])
        cand[i][1] = round1(ty)
        cand[i + 1][1] = round1(ty)
        const dPrev = Math.hypot(cand[i][0] - cand[i - 1][0], cand[i][1] - cand[i - 1][1])
        const dNext = Math.hypot(cand[i + 2][0] - cand[i + 1][0], cand[i + 2][1] - cand[i + 1][1])
        if (i === 1 && dPrev < 10.5) continue
        if (i === cand.length - 3 && dNext < 11.5) continue
        if (dPrev < 2 || dNext < 2) continue
        if (ty < Math.max(6, topWallY) || ty > docHeight - 6) continue
        if (
          labelObstacles.some((lbl) =>
            segHitsRect(cand[i][0], cand[i][1], cand[i + 1][0], cand[i + 1][1], lbl),
          )
        ) {
          continue
        }
        if (
          segClearAll(cand[i - 1], cand[i], rec.e.from, false) &&
          segClearAll(cand[i], cand[i + 1], rec.e.id, true) &&
          segClearAll(cand[i + 1], cand[i + 2], rec.e.to, false) &&
          !hasSegHeadHit(cand, rec.e.id) &&
          !hasSegOverlap(cand, rec.e.id) &&
          !hasSegNodePortCross(cand, rec)
        ) {
          rec.rawPts = simplifyOrth(cand)
          break
        }
      }
    }
  }

  // Collapse avoidable short S-jogs (< 38px) by sliding the start/end pin along
  // its safe face interval when unobstructed and >= 13.5px from sibling pins.
  const safeRangeFor = (node, side) => {
    const horiz = side === "top" || side === "bottom"
    const span = horiz ? node.w : node.h
    const base = horiz ? node.x : node.y
    if (node.kind === "gene" && side === "bottom") {
      const lbl = String(node.label || node.id)
      const capHalf = approxGeneLabelWidth(lbl) / 2
      const gap = PATHWAY_TYPE_SCALE.geneInkGap
      return [
        [base + 4, base + span / 2 - capHalf - gap],
        [base + span / 2 + capHalf + gap, base + span - 4],
      ].filter(([lo, hi]) => hi >= lo)
    }
    if (node.kind === "molecule" && horiz) {
      const rad = Math.min(node.h / 2, node.w / 2)
      const pad = Math.min(span / 2 - 1, rad + 1)
      return [[base + pad, base + span - pad]]
    }
    if (node.kind === "molecule" && !horiz) {
      const rad = Math.min(node.h / 2, node.w / 2)
      const maxDy = Math.sqrt(Math.max(0, (rad + 8.0) ** 2 - (rad + 6) ** 2))
      const pad = Math.max(6, span / 2 - maxDy)
      return [[base + pad, base + span - pad]]
    }
    return [[base + 6, base + span - 6]]
  }
  const pinFreeAt = (rec, role, x, y) => {
    const nid = role === "from" ? rec.e.from : rec.e.to
    for (const o of routes) {
      if (o.e.from === nid && !(o === rec && role === "from")) {
        if (Math.hypot(o.p1.sx - x, o.p1.sy - y) < 13.5) return false
      }
      if (o.e.to === nid && !(o === rec && role === "to")) {
        if (Math.hypot(o.p2.sx - x, o.p2.sy - y) < 13.5) return false
      }
    }
    return true
  }
  for (const rec of routes) {
    const pts = rec.rawPts
    if (pts.length < 4) continue
    const fn = byId.get(rec.e.from)
    const tn = byId.get(rec.e.to)
    for (let i = 1; i < pts.length - 2; i++) {
      const p0 = pts[i - 1]
      const p1 = pts[i]
      const p2 = pts[i + 1]
      const p3 = pts[i + 2]
      const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
      const sameDir =
        (Math.abs(p1[0] - p0[0]) < 0.5 &&
          Math.abs(p3[0] - p2[0]) < 0.5 &&
          (p1[1] - p0[1]) * (p3[1] - p2[1]) > 0) ||
        (Math.abs(p1[1] - p0[1]) < 0.5 &&
          Math.abs(p3[1] - p2[1]) < 0.5 &&
          (p1[0] - p0[0]) * (p3[0] - p2[0]) > 0)
      if (!sameDir || len >= 38) continue
      // Try sliding target pin onto p1 axis.
      if (i === pts.length - 3) {
        const horiz = rec.e.toSide === "top" || rec.e.toSide === "bottom"
        const targetCoord = horiz ? p1[0] : p1[1]
        const nx = horiz ? round1(targetCoord) : rec.p2.sx
        const ny = horiz ? rec.p2.sy : round1(targetCoord)
        const inSafe = safeRangeFor(tn, rec.e.toSide).some(
          ([lo, hi]) => targetCoord >= lo && targetCoord <= hi,
        )
        const stubLen = Math.hypot(nx - p1[0], ny - p1[1])
        if (
          inSafe &&
          stubLen >= 11.5 &&
          pinFreeAt(rec, "to", nx, ny) &&
          segClearAll(p1, [nx, ny], rec.e.to, false)
        ) {
          const cand = simplifyOrth([...pts.slice(0, i + 1), [nx, ny]])
          if (!hasSegOverlap(cand, rec.e.id) && !hasSegHeadHit(cand, rec.e.id)) {
            rec.p2 = { ...rec.p2, x: nx, y: ny, sx: nx, sy: ny }
            rec.rawPts = cand
            break
          }
        }
      }
      // Try sliding source pin onto p2 axis.
      if (i === 1) {
        const horiz = rec.e.fromSide === "top" || rec.e.fromSide === "bottom"
        const targetCoord = horiz ? p2[0] : p2[1]
        const nx = horiz ? round1(targetCoord) : rec.p1.sx
        const ny = horiz ? rec.p1.sy : round1(targetCoord)
        const inSafe = safeRangeFor(fn, rec.e.fromSide).some(
          ([lo, hi]) => targetCoord >= lo && targetCoord <= hi,
        )
        const stubLen = Math.hypot(p2[0] - nx, p2[1] - ny)
        if (
          inSafe &&
          stubLen >= 10.5 &&
          pinFreeAt(rec, "from", nx, ny) &&
          segClearAll([nx, ny], p2, rec.e.from, false)
        ) {
          const cand = simplifyOrth([[nx, ny], ...pts.slice(i + 1)])
          if (!hasSegOverlap(cand, rec.e.id) && !hasSegHeadHit(cand, rec.e.id)) {
            rec.p1 = { ...rec.p1, x: nx, y: ny, sx: nx, sy: ny }
            rec.rawPts = cand
            break
          }
        }
      }
    }
  }

  // Uncross sibling parallel vertical tracks leaving the same left/right face
  // when swapping their X coordinates removes the crossing (e.g. FZR1->PLK1 vs FZR1->DBF4).
  let didTrackSwap = false
  for (let i = 0; i < routes.length; i++) {
    const A = routes[i]
    if (A.rawPts.length < 4 || (A.e.fromSide !== "left" && A.e.fromSide !== "right")) continue
    if (Math.abs(A.rawPts[1][0] - A.rawPts[2][0]) >= 0.8) continue
    for (let j = i + 1; j < routes.length; j++) {
      const B = routes[j]
      if (B.e.from !== A.e.from || B.e.fromSide !== A.e.fromSide) continue
      if (B.rawPts.length < 4 || Math.abs(B.rawPts[1][0] - B.rawPts[2][0]) >= 0.8) continue
      const xA = A.rawPts[1][0]
      const xB = B.rawPts[1][0]
      if (Math.abs(xA - xB) < 2) continue
      const yA = A.rawPts[0][1]
      const yB = B.rawPts[0][1]
      const crossesBefore =
        (yA > Math.min(B.rawPts[1][1], B.rawPts[2][1]) &&
          yA < Math.max(B.rawPts[1][1], B.rawPts[2][1]) &&
          xB > Math.min(A.rawPts[0][0], xA) &&
          xB < Math.max(A.rawPts[0][0], xA)) ||
        (yB > Math.min(A.rawPts[1][1], A.rawPts[2][1]) &&
          yB < Math.max(A.rawPts[1][1], A.rawPts[2][1]) &&
          xA > Math.min(B.rawPts[0][0], xB) &&
          xA < Math.max(B.rawPts[0][0], xB))
      if (!crossesBefore) continue
      const cA = A.rawPts.map((p) => [p[0], p[1]])
      const cB = B.rawPts.map((p) => [p[0], p[1]])
      cA[1][0] = cA[2][0] = xB
      cB[1][0] = cB[2][0] = xA
      const crossesAfter =
        (yA > Math.min(cB[1][1], cB[2][1]) &&
          yA < Math.max(cB[1][1], cB[2][1]) &&
          xA > Math.min(cA[0][0], xB) &&
          xA < Math.max(cA[0][0], xB)) ||
        (yB > Math.min(cA[1][1], cA[2][1]) &&
          yB < Math.max(cA[1][1], cA[2][1]) &&
          xB > Math.min(cB[0][0], xA) &&
          xB < Math.max(cB[0][0], xA))
      if (crossesAfter) continue
      const okA =
        segClearAll(cA[0], cA[1], A.e.from, false) &&
        segClearAll(cA[1], cA[2], A.e.id, true) &&
        segClearAll(cA[2], cA[3], cA.length === 4 ? A.e.to : A.e.id, cA.length > 4)
      const okB =
        segClearAll(cB[0], cB[1], B.e.from, false) &&
        segClearAll(cB[1], cB[2], B.e.id, true) &&
        segClearAll(cB[2], cB[3], cB.length === 4 ? B.e.to : B.e.id, cB.length > 4)
      if (okA && okB) {
        A.rawPts = simplifyOrth(cA)
        B.rawPts = simplifyOrth(cB)
        didTrackSwap = true
      }
    }
  }
  if (didTrackSwap) {
    for (const rec of routes) {
      if (rec.rawPts.length < 4 || !hasSegOverlap(rec.rawPts, rec.e.id)) continue
      for (let i = 1; i <= rec.rawPts.length - 3; i++) {
        const prev = rec.rawPts
        if (tryShiftInteriorSeg(rec, i, [4, -4, 7, -7, 11, -11, 15, -15, 20, -20])) {
          if (hasShortSJog(rec.rawPts)) {
            rec.rawPts = prev
            continue
          }
          break
        }
      }
    }
  }

  // Widen cramped 1-bend L-paths (d1 < 21 or d2 < 22) by sliding the opposite endpoint
  // pin inside its safe interval so fillets stay smooth (>= 9-10px) instead of hard 90s.
  for (const rec of routes) {
    if (rec.rawPts.length !== 3) continue
    const [p0, p1, p2] = rec.rawPts
    const fn = byId.get(rec.e.from)
    const tn = byId.get(rec.e.to)
    const trySlidePin = (role, minTargetLeg) => {
      const isFrom = role === "from"
      const curStub = isFrom
        ? Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
        : Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
      if (curStub >= minTargetLeg) return false
      const node = isFrom ? fn : tn
      const side = isFrom ? rec.e.fromSide : rec.e.toSide
      const pin = isFrom ? rec.p1 : rec.p2
      const otherPt = isFrom ? p2 : p0
      const horiz = side === "top" || side === "bottom"
      const curCoord = horiz ? pin.sx : pin.sy
      // Move pin away from the fixed axis of the other endpoint to lengthen the cramped leg.
      const awayDir = (horiz ? p1[0] - otherPt[0] : p1[1] - otherPt[1]) >= 0 ? 1 : -1
      const cands = []
      const need = Math.ceil(minTargetLeg - curStub)
      for (const delta of [need, need + 3, need + 6, need + 10, need + 14, need + 20, need + 26]) {
        cands.push(round1(curCoord + awayDir * delta))
      }
      for (const c of cands) {
        if (!safeRangeFor(node, side).some(([lo, hi]) => c >= lo && c <= hi)) continue
        const nx = horiz ? c : pin.sx
        const ny = horiz ? pin.sy : c
        const nc = horiz ? [c, p1[1]] : [p1[0], c]
        if (nc[1] < topWallY) continue
        if (!pinFreeAt(rec, role, nx, ny)) continue
        const cand = isFrom ? [[nx, ny], nc, p2] : [p0, nc, [nx, ny]]
        const d01 = Math.hypot(cand[1][0] - cand[0][0], cand[1][1] - cand[0][1])
        const d12 = Math.hypot(cand[2][0] - cand[1][0], cand[2][1] - cand[1][1])
        if (d01 < 20 || d12 < 21.5) continue
        if (
          !segClearAll(cand[0], cand[1], rec.e.from, false) ||
          !segClearAll(cand[1], cand[2], rec.e.to, false) ||
          labelObstacles.some(
            (lbl) =>
              segHitsRect(cand[0][0], cand[0][1], cand[1][0], cand[1][1], lbl) ||
              segHitsRect(cand[1][0], cand[1][1], cand[2][0], cand[2][1], lbl),
          ) ||
          hasSegHeadHit(cand, rec.e.id) ||
          hasSegOverlap(cand, rec.e.id) ||
          hasSegNodePortCross(cand, rec)
        ) {
          continue
        }
        if (isFrom) rec.p1 = { ...rec.p1, x: nx, y: ny, sx: nx, sy: ny }
        else rec.p2 = { ...rec.p2, x: nx, y: ny, sx: nx, sy: ny }
        rec.rawPts = cand
        return true
      }
      return false
    }
    const d1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    const d2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    if (d1 < 20.5) trySlidePin("to", 20.5)
    else if (d2 < 22) trySlidePin("from", 22)
  }

  for (const rec of manualRoutes) routes.push(rec)

  for (const rec of routes) {
    const rawPts = rec.rawPts
    const origD = toRoundedPath(rawPts, 20, 30)
    const flat = flattenSvgPath(origD)
    origFlat.set(rec.e.id, flat)
    currentFlat.set(rec.e.id, flat)
    currentPts.set(rec.e.id, { from: rec.e.from, to: rec.e.to, pts: rawPts })
    currentStraight.set(rec.e.id, extractStraightSegs(origD))
  }

  const built = routes.map((rec) => {
    const rawPts = rec.rawPts
    let usePts = rawPts
    let useR90 = rec.manualRoute ? 12 : DEFAULT_FILLET_RADII.radius90
    let useRObt = DEFAULT_FILLET_RADII.radiusObtuse
    let useD = toRoundedPath(rawPts, useR90, useRObt)

    if (!rec.manualRoute && rawPts.length >= 3) {
      const otherHeads = headZones.filter((h) => h.id !== rec.e.id)
      const obsWithHeads = [...allObstacles, ...otherHeads]
      const origQ = (toRoundedPath(rawPts, 20, 30).match(/\bQ\b/g) || []).length
      const origMinR = minCornerRadius(toRoundedPath(rawPts, 20, 30))
      const pulled = stringPullOpenAir(rawPts, obsWithHeads, rec.e.from, rec.e.to)
      const chamfered = chamferOuter90(pulled, obsWithHeads)

      const attempts = []
      if (!hasSWobble(chamfered)) {
        const dC = toRoundedPath(
          chamfered,
          DEFAULT_FILLET_RADII.radius90,
          DEFAULT_FILLET_RADII.radiusObtuse,
        )
        if ((dC.match(/\bQ\b/g) || []).length <= origQ + 1) {
          attempts.push({
            pts: chamfered,
            d: dC,
            radius90: DEFAULT_FILLET_RADII.radius90,
            radiusObtuse: DEFAULT_FILLET_RADII.radiusObtuse,
            aggressive: true,
          })
        }
      }
      if (!hasSWobble(pulled)) {
        const dP = toRoundedPath(
          pulled,
          DEFAULT_FILLET_RADII.radius90,
          DEFAULT_FILLET_RADII.radiusObtuse,
        )
        if ((dP.match(/\bQ\b/g) || []).length <= origQ) {
          attempts.push({
            pts: pulled,
            d: dP,
            radius90: DEFAULT_FILLET_RADII.radius90,
            radiusObtuse: DEFAULT_FILLET_RADII.radiusObtuse,
            aggressive: true,
          })
        }
      }
      for (const prof of FILLET_PARAMS.softProfiles) {
        attempts.push({
          pts: rawPts,
          d: toRoundedPath(rawPts, prof.radius90, prof.radiusObtuse),
          radius90: prof.radius90,
          radiusObtuse: prof.radiusObtuse,
          aggressive: false,
        })
      }

      for (const a of attempts) {
        const minAllowR = a.aggressive ? Math.max(12, Math.min(origMinR, 8)) : Math.min(origMinR, 8)
        if (
          minCornerRadius(a.d) >= minAllowR &&
          validateRouteCandidate(
            a.d,
            a.pts,
            rec,
            actors,
            labelObstacles,
            headZones,
            currentFlat,
            currentPts,
            currentStraight,
            origFlat,
            a.aggressive,
          )
        ) {
          usePts = a.pts
          useD = a.d
          useR90 = a.radius90
          useRObt = a.radiusObtuse
          break
        }
      }
      currentFlat.set(rec.e.id, flattenSvgPath(useD))
      currentPts.set(rec.e.id, { from: rec.e.from, to: rec.e.to, pts: usePts })
      currentStraight.set(rec.e.id, extractStraightSegs(useD))
    }

    const dashed = rec.e.pattern === "dashed" || rec.e.kind === "indirect_effect"
    return {
      id: rec.e.id,
      from: rec.e.from,
      to: rec.e.to,
      d: useD,
      pts: usePts,
      radius90: useR90,
      radiusObtuse: useRObt,
      p1: { x: round1(rec.p1.sx), y: round1(rec.p1.sy), side: rec.e.fromSide },
      p2: { x: round1(rec.p2.sx), y: round1(rec.p2.sy), side: rec.e.toSide },
      vertices: usePts.slice(1, -1).map(([x, y]) => ({ x: round1(x), y: round1(y) })),
      fromSide: rec.e.fromSide,
      toSide: rec.e.toSide,
      dashed,
    }
  })

  // Solid edges paint on top of dashed edges so solid always bridges cleanly.
  const ordered = [...built.filter((b) => b.dashed), ...built.filter((b) => !b.dashed)]
  const halosById = buildCrossingHalos(ordered, bgRects, fallbackBg)
  const byEdgeId = new Map()
  for (const b of ordered) {
    byEdgeId.set(b.id, { ...b, halos: halosById.get(b.id) || [] })
  }
  return { byEdgeId, orderedEdgeIds: ordered.map((b) => b.id), labelsResult }
}
