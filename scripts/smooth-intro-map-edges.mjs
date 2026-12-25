// Smooths pathway arrows across `quartz/static/intro-maps/maps/*.svg` using two
// decoupled stages plus localized background-colored crossing halos:
//   1. ROUTING_PARAMS — open-air geometry (greedy line-of-sight string-pulling
//      + optional single outer 45° bevels on spacious perimeter 90° corners),
//      strictly gated against node/label/arrowhead hits, new or double crossings,
//      shallow (< 35°) crossings, elbow-on-crossings, wire bunching (< 12 px),
//      and short opposite-sign S-wobbles.
//   2. FILLET_PARAMS  — independent corner curvature (reserved perpendicular end
//      stubs + generous quadratic Bézier fillets with dot < -0.999 so no
//      visible straight-to-straight kinks remain).
//   3. HALO_PARAMS    — exact localized background-colored casing segments
//      (`.im-edge-halo`) directly beneath upper edges at unavoidable crossings,
//      sampling the topmost territory/column wash fill (or #ffffff canvas) so
//      solid/dashed overlaps never visually fuse.
//
// Idempotent: existing `.im-edge-halo` paths are stripped before recomputing.
//
// Usage:
//   node ./scripts/smooth-intro-map-edges.mjs [--check] [mapId ...]
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const MAPS_DIR = path.join(ROOT, "quartz", "static", "intro-maps", "maps")

const args = process.argv.slice(2)
const CHECK_ONLY = args.includes("--check")
const FILTER = new Set(
  args.filter((a) => !a.startsWith("--")).map((s) => s.replace(/\.svg$/i, "").toLowerCase()),
)

export const ROUTING_PARAMS = {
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
}

export const FILLET_PARAMS = {
  minStartStub: 10.2, // satisfies intro-maps.test.js dotOut >= 9 after 1-dp rounding
  minEndStub: 11.7, // satisfies intro-maps.test.js dotIn >= 10.5 after 1-dp rounding
  collinearDotSkip: -0.999, // tighter than -0.985 so slight bends always get rounded Q arcs
  maxLegFraction: 0.48,
  softProfiles: [
    { radius90: 30, radiusObtuse: 44 },
    { radius90: 22, radiusObtuse: 34 },
    { radius90: 16, radiusObtuse: 26 },
  ],
}

export const HALO_PARAMS = {
  strokeWidth: 6.0,
  halfSpan: 7.0,
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`, "i"))
  return m ? m[1] : ""
}

function unescapeXml(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function round1(v) {
  return Math.round(v * 10) / 10
}

function unitVec(a, b) {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1])
  return d < 1e-6 ? [0, 0] : [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
}

function snapOrtho(vec) {
  if (Math.abs(vec[0]) >= Math.abs(vec[1])) return [vec[0] >= 0 ? 1 : -1, 0]
  return [0, vec[1] >= 0 ? 1 : -1]
}

function segHitsRect(x1, y1, x2, y2, r) {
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
  // Ignore near-zero shared vertex tangents
  const la = Math.hypot(dax, day)
  const lb = Math.hypot(dbx, dby)
  if (la < 1e-6 || lb < 1e-6) return null
  const cosAng = Math.min(1, Math.abs((dax * dbx + day * dby) / (la * lb)))
  const angleDeg = (Math.acos(cosAng) * 180) / Math.PI
  return {
    x: a.x1 + ta * dax,
    y: a.y1 + ta * day,
    ta,
    tb,
    tx: dax / la,
    ty: day / la,
    angleDeg,
  }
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

function parseCorners(dStr) {
  const cmds = [...dStr.matchAll(/([MLQ])\s*([-\d.,\s]+)/g)]
  const pts = []
  let lastEnd = null
  for (let i = 0; i < cmds.length; i++) {
    const type = cmds[i][1]
    const nums = cmds[i][2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (type === "M") {
      pts.push([nums[0], nums[1]])
      lastEnd = [nums[0], nums[1]]
    } else if (type === "Q") {
      pts.push([nums[0], nums[1]])
      lastEnd = [nums[2], nums[3]]
    } else if (type === "L") {
      lastEnd = [nums[0], nums[1]]
      const nextType = cmds[i + 1]?.[1]
      if (nextType !== "Q") {
        pts.push([nums[0], nums[1]])
      }
    }
  }
  if (
    lastEnd &&
    pts.length &&
    Math.hypot(lastEnd[0] - pts[pts.length - 1][0], lastEnd[1] - pts[pts.length - 1][1]) > 0.5
  ) {
    pts.push(lastEnd)
  }
  const clean = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    if (
      Math.hypot(pts[i][0] - clean[clean.length - 1][0], pts[i][1] - clean[clean.length - 1][1]) >
      0.8
    ) {
      clean.push(pts[i])
    }
  }
  // Collapse exact collinear intermediate vertices
  if (clean.length <= 2) return clean
  const out = [clean[0]]
  for (let i = 1; i < clean.length - 1; i++) {
    const a = out[out.length - 1]
    const b = clean[i]
    const c = clean[i + 1]
    const v1 = unitVec(a, b)
    const v2 = unitVec(b, c)
    if (v1[0] * v2[0] + v1[1] * v2[1] > 0.9999) continue
    out.push(b)
  }
  out.push(clean[clean.length - 1])
  return out
}

function flattenPath(dStr) {
  const segs = []
  let cx = 0
  let cy = 0
  let totalLen = 0
  for (const cm of dStr.matchAll(/([MLQ])\s*([-\d.,\s]+)/g)) {
    const nums = cm[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (cm[1] === "M") {
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "L") {
      const len = Math.hypot(nums[0] - cx, nums[1] - cy)
      if (len > 0.2) {
        segs.push({ x1: cx, y1: cy, x2: nums[0], y2: nums[1], len, s0: totalLen, isQ: false })
        totalLen += len
      }
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "Q") {
      const qx = nums[0]
      const qy = nums[1]
      const ex = nums[2]
      const ey = nums[3]
      const steps = 16
      let px = cx
      let py = cy
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        const mt = 1 - t
        const nx = mt * mt * cx + 2 * mt * t * qx + t * t * ex
        const ny = mt * mt * cy + 2 * mt * t * qy + t * t * ey
        const len = Math.hypot(nx - px, ny - py)
        if (len > 0.1) {
          segs.push({ x1: px, y1: py, x2: nx, y2: ny, len, s0: totalLen, isQ: true })
          totalLen += len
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

function findCrossings(segsA, segsB) {
  const hits = []
  for (const a of segsA) {
    for (const b of segsB) {
      const hit = segIntersect(a, b)
      if (!hit) continue
      // Deduplicate hits within 3.5px (e.g., dense Q subdivision near a crossing)
      if (hits.some((h) => Math.hypot(h.x - hit.x, h.y - hit.y) < 3.5)) continue
      hits.push({ ...hit, sA: a.s0 + hit.ta * a.len, sB: b.s0 + hit.tb * b.len })
    }
  }
  return hits
}

function parseHex(hex) {
  const h = (hex || "").trim().replace(/^#/, "")
  if (h.length === 3) {
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]
  }
  if (h.length === 6) {
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
  }
  return null
}

function parseBgRects(raw) {
  // Strip <defs>...</defs> and <g class="im-node">...</g> blocks so only wash/backdrop rects remain
  const stripped = raw
    .replace(/<defs\b[\s\S]*?<\/defs>/gi, "")
    .replace(
      /<g\b[^>]*class="im-node"[^>]*>[\s\S]*?<\/g>(?=\s*(?:<g\b[^>]*class="im-node"|<\/g>))/gi,
      "",
    )
  const rects = []
  for (const m of stripped.matchAll(/<rect\b[^>]*>/gi)) {
    const tag = m[0]
    const fill = attr(tag, "fill")
    if (!fill || fill === "none" || fill.startsWith("url(")) continue
    const rgb = parseHex(fill)
    if (!rgb) continue
    const x = Number(attr(tag, "x"))
    const y = Number(attr(tag, "y"))
    const w = Number(attr(tag, "width"))
    const h = Number(attr(tag, "height"))
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 20 || h < 20) continue
    const fop = attr(tag, "fill-opacity")
    const op = attr(tag, "opacity")
    const alpha = (fop ? Number(fop) : 1) * (op ? Number(op) : 1)
    rects.push({ x1: x, y1: y, x2: x + w, y2: y + h, rgb, alpha })
  }
  return rects
}

function sampleBgColor(x, y, bgRects) {
  let r = 255
  let g = 255
  let b = 255
  for (const rc of bgRects) {
    if (x >= rc.x1 && x <= rc.x2 && y >= rc.y1 && y <= rc.y2) {
      const a = Math.max(0, Math.min(1, rc.alpha))
      r = rc.rgb[0] * a + r * (1 - a)
      g = rc.rgb[1] * a + g * (1 - a)
      b = rc.rgb[2] * a + b * (1 - a)
    }
  }
  const hx = (v) => Math.round(v).toString(16).padStart(2, "0")
  return `#${hx(r)}${hx(g)}${hx(b)}`
}

function parseNodesAndObstacles(raw) {
  const nodeBlocks = [
    ...raw.matchAll(
      /<g\b[^>]*class="im-node"[^>]*>([\s\S]*?)<\/g>(?=\s*(?:<g\b[^>]*class="im-node"|<\/g>))/gi,
    ),
  ]
  const nodeRects = new Map()
  const obstacles = []
  const labelObstacles = []
  for (const m of nodeBlocks) {
    const tag = m[0].match(/<g\b[^>]*>/i)[0]
    const body = m[1]
    const id = attr(tag, "data-id")
    const kind = attr(tag, "data-kind")
    const label = attr(tag, "data-label") || id
    if (kind === "concept") {
      const rectTag = body.match(/<rect\b[^>]*>/i)?.[0] || ""
      const x = Number(attr(rectTag, "x"))
      const y = Number(attr(rectTag, "y"))
      const w = Number(attr(rectTag, "width"))
      const h = Number(attr(rectTag, "height"))
      nodeRects.set(id, { x, y, w, h, kind })
      obstacles.push({
        owner: id,
        x1: x - ROUTING_PARAMS.nodeClearance,
        y1: y - ROUTING_PARAMS.nodeClearance,
        x2: x + w + ROUTING_PARAMS.nodeClearance,
        y2: y + h + ROUTING_PARAMS.nodeClearance,
      })
    } else {
      const imgTag = body.match(/<image\b[^>]*>/i)?.[0] || ""
      const x = Number(attr(imgTag, "x"))
      const y = Number(attr(imgTag, "y"))
      const w = Number(attr(imgTag, "width"))
      const h = Number(attr(imgTag, "height"))
      nodeRects.set(id, { x, y, w, h, kind })
      obstacles.push({
        owner: id,
        x1: x - ROUTING_PARAMS.nodeClearance,
        y1: y - ROUTING_PARAMS.nodeClearance,
        x2: x + w + ROUTING_PARAMS.nodeClearance,
        y2: y + h + ROUTING_PARAMS.nodeClearance,
      })
      const approxInkW = Math.min(w, Math.max(24, label.length * 7.6))
      const lw = approxInkW + 8 + ROUTING_PARAMS.labelClearance
      const cx = x + w / 2
      obstacles.push({
        owner: id,
        x1: cx - lw / 2,
        y1: y + h + 1,
        x2: cx + lw / 2,
        y2: y + h + 18 + ROUTING_PARAMS.labelClearance * 0.6,
      })
    }
  }

  // Structural SVG labels (`.im-col-label`, `.im-comp-label`, `.im-terr-label`)
  for (const m of raw.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/gi)) {
    const attrs = m[1]
    const cls = attr(`<text ${attrs}>`, "class")
    if (!/\bim-(col|comp|terr)-label\b/.test(cls)) continue
    const text = unescapeXml(m[2]).trim()
    if (!text) continue
    const x = Number(attr(`<text ${attrs}>`, "x"))
    const y = Number(attr(`<text ${attrs}>`, "y"))
    const anchor = attr(`<text ${attrs}>`, "text-anchor") || "start"
    const isCol = cls.includes("im-col-label")
    const isComp = cls.includes("im-comp-label")
    const fontSize = isCol ? 12.5 : isComp ? 10.5 : 12.0
    // Conservative width matching system-ui bold (with letter-spacing on uppercase labels)
    const charW = isCol ? 8.8 : isComp ? 7.4 : 6.7
    const estW = Math.max(20, text.length * charW)
    const x1 = anchor === "end" ? x - estW : anchor === "middle" ? x - estW / 2 : x
    const x2 = x1 + estW
    const box = {
      owner: `__lbl:${text}`,
      text,
      x1: x1 - 3,
      y1: y - fontSize + 1,
      x2: x2 + 3,
      y2: y + 2,
    }
    labelObstacles.push(box)
    obstacles.push({
      owner: box.owner,
      x1: box.x1 - 3,
      y1: box.y1 - 3,
      x2: box.x2 + 3,
      y2: box.y2 + 3,
    })
  }

  return { nodeRects, obstacles, labelObstacles }
}

function lineClear(a, b, obstacles, extraObs, skipOwners) {
  for (const o of obstacles) {
    if (skipOwners && skipOwners.has(o.owner)) continue
    if (segHitsRect(a[0], a[1], b[0], b[1], o)) return false
  }
  for (const o of extraObs) {
    if (segHitsRect(a[0], a[1], b[0], b[1], o)) return false
  }
  return true
}

function stringPullOpenAir(pts, obstacles, extraObs, fromId, toId) {
  if (!ROUTING_PARAMS.enableStringPull || pts.length < 3) return pts
  const pStart = pts[0]
  const pEnd = pts[pts.length - 1]
  const outDir = snapOrtho(unitVec(pts[0], pts[1]))
  const inDir = snapOrtho(unitVec(pts[pts.length - 2], pts[pts.length - 1]))
  const firstLegLen = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1])
  const lastLegLen = Math.hypot(
    pts[pts.length - 1][0] - pts[pts.length - 2][0],
    pts[pts.length - 1][1] - pts[pts.length - 2][1],
  )

  const mk = (p, dir, sgn, len) => [
    round1(p[0] + dir[0] * sgn * len),
    round1(p[1] + dir[1] * sgn * len),
  ]

  const sWant = Math.min(firstLegLen, FILLET_PARAMS.minStartStub + 24)
  const eWant = Math.min(lastLegLen, FILLET_PARAMS.minEndStub + 24)
  const sCands = [
    sWant,
    Math.min(firstLegLen, FILLET_PARAMS.minStartStub + 14),
    Math.min(firstLegLen, FILLET_PARAMS.minStartStub + 4),
  ].filter((v, idx, arr) => v >= FILLET_PARAMS.minStartStub && arr.indexOf(v) === idx)
  const eCands = [
    eWant,
    Math.min(lastLegLen, FILLET_PARAMS.minEndStub + 14),
    Math.min(lastLegLen, FILLET_PARAMS.minEndStub + 4),
  ].filter((v, idx, arr) => v >= FILLET_PARAMS.minEndStub && arr.indexOf(v) === idx)

  let sAnchor = mk(pStart, outDir, 1, Math.min(firstLegLen, FILLET_PARAMS.minStartStub + 2))
  for (const len of sCands) {
    const c = mk(pStart, outDir, 1, len)
    if (lineClear(pStart, c, obstacles, extraObs, new Set([fromId]))) {
      sAnchor = c
      break
    }
  }
  let eAnchor = mk(pEnd, inDir, -1, Math.min(lastLegLen, FILLET_PARAMS.minEndStub + 2))
  for (const len of eCands) {
    const c = mk(pEnd, inDir, -1, len)
    if (lineClear(c, pEnd, obstacles, extraObs, new Set([toId]))) {
      eAnchor = c
      break
    }
  }

  const interior = [sAnchor, ...pts.slice(1, -1), eAnchor]
  const pulled = [interior[0]]
  let i = 0
  while (i < interior.length - 1) {
    let best = i + 1
    for (let j = interior.length - 1; j > i + 1; j--) {
      if (lineClear(interior[i], interior[j], obstacles, extraObs, null)) {
        best = j
        break
      }
    }
    pulled.push(interior[best])
    i = best
  }
  return [pStart, ...pulled, pEnd]
}

function chamferOuter90(pts, obstacles, extraObs) {
  if (!ROUTING_PARAMS.enableOuterChamfer45 || pts.length < 3) return pts
  const n = pts.length
  const segLen = []
  for (let i = 0; i < n - 1; i++) {
    segLen.push(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]))
  }
  const cut = new Array(n).fill(0)
  for (let i = 2; i < n - 2; i++) {
    const a = pts[i - 1],
      b = pts[i],
      c = pts[i + 1]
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
      if (lineClear(p1, p2, obstacles, extraObs, null)) {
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
  const clean = [out[0]]
  for (let i = 1; i < out.length; i++) {
    if (
      Math.hypot(out[i][0] - clean[clean.length - 1][0], out[i][1] - clean[clean.length - 1][1]) >
      1.5
    ) {
      clean.push(out[i])
    }
  }
  return clean
}

function hasSWobble(pts) {
  if (pts.length < 4) return false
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

function toRoundedPath(pts, radius90 = 30, radiusObtuse = 44) {
  if (pts.length === 2) {
    return `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)} L ${pts[1][0].toFixed(1)} ${pts[1][1].toFixed(1)}`
  }
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1],
      b = pts[i],
      c = pts[i + 1]
    const d1 = Math.hypot(b[0] - a[0], b[1] - a[1])
    const d2 = Math.hypot(c[0] - b[0], c[1] - b[1])
    if (d1 < 1 || d2 < 1) continue
    const dot = ((a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1])) / (d1 * d2)
    if (dot < FILLET_PARAMS.collinearDotSkip) {
      d += ` L ${b[0].toFixed(1)} ${b[1].toFixed(1)}`
      continue
    }
    const targetR = dot < -0.25 ? radiusObtuse : radius90
    const maxStart =
      i === 1 ? Math.max(2, d1 - FILLET_PARAMS.minStartStub) : d1 * FILLET_PARAMS.maxLegFraction
    const maxEnd =
      i === pts.length - 2
        ? Math.max(2, d2 - FILLET_PARAMS.minEndStub)
        : d2 * FILLET_PARAMS.maxLegFraction
    const r = Math.min(targetR, maxStart, maxEnd)
    const p1x = b[0] - ((b[0] - a[0]) / d1) * r
    const p1y = b[1] - ((b[1] - a[1]) / d1) * r
    const p2x = b[0] + ((c[0] - b[0]) / d2) * r
    const p2y = b[1] + ((c[1] - b[1]) / d2) * r
    d += ` L ${p1x.toFixed(1)} ${p1y.toFixed(1)} Q ${b[0].toFixed(1)} ${b[1].toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`
  }
  const last = pts[pts.length - 1]
  d += ` L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`
  return d
}

function minCornerRadius(dStr) {
  let gMin = Infinity
  let x = 0,
    y = 0
  for (const c of dStr.matchAll(/([MLQ])\s*([-\d.,\s]+)/g)) {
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

function extractStraightSegs(dStr) {
  const segs = []
  let cx = 0,
    cy = 0
  for (const cm of dStr.matchAll(/([MLQ])\s*([-\d.,\s]+)/g)) {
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

function validateBasic(dStr, ptsOrig, nodeRects, labelObstacles, checkLabels) {
  const cmds = [...dStr.matchAll(/([MLQ])\s*([-\d.,\s]+)/g)]
  if (cmds.length < 2) return false
  let cx = 0,
    cy = 0,
    firstSeg = null,
    lastSeg = null
  const segs = []
  for (const cm of cmds) {
    const nums = cm[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (cm[1] === "M") {
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "L") {
      const s = [cx, cy, nums[0], nums[1]]
      if (!firstSeg) firstSeg = s
      lastSeg = s
      segs.push(s)
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "Q") {
      cx = nums[2]
      cy = nums[3]
    }
  }
  if (!firstSeg || !lastSeg) return false
  const outDir = snapOrtho(unitVec(ptsOrig[0], ptsOrig[1]))
  const inDir = snapOrtho(unitVec(ptsOrig[ptsOrig.length - 2], ptsOrig[ptsOrig.length - 1]))
  const fdx = firstSeg[2] - firstSeg[0],
    fdy = firstSeg[3] - firstSeg[1]
  if (
    Math.abs(fdx * outDir[1] - fdy * outDir[0]) >= 0.25 ||
    fdx * outDir[0] + fdy * outDir[1] < 9.2
  ) {
    return false
  }
  const ldx = lastSeg[2] - lastSeg[0],
    ldy = lastSeg[3] - lastSeg[1]
  if (Math.abs(ldx * inDir[1] - ldy * inDir[0]) >= 0.25 || ldx * inDir[0] + ldy * inDir[1] < 10.7) {
    return false
  }
  // Check exact flattened segments against every node box (and labels when requested)
  const flat = flattenPath(dStr)
  for (const [, box] of nodeRects.entries()) {
    const r = { x1: box.x + 1, y1: box.y + 1, x2: box.x + box.w - 1, y2: box.y + box.h - 1 }
    for (const s of flat) {
      if (segHitsRect(s.x1, s.y1, s.x2, s.y2, r)) return false
    }
  }
  if (checkLabels) {
    for (const lbl of labelObstacles) {
      for (const s of flat) {
        if (segHitsRect(s.x1, s.y1, s.x2, s.y2, lbl)) return false
      }
    }
  }
  return true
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

function validateAgainstMap(
  candD,
  candPts,
  e,
  currentFlatByEid,
  origFlatByEid,
  allHeads,
  isAggressive,
) {
  const candFlat = flattenPath(candD)
  const candStraight = extractStraightSegs(candD)
  const otherHeads = allHeads.filter((h) => h.eid !== e.eid)
  for (const h of otherHeads) {
    for (const s of candFlat) {
      if (segHitsRect(s.x1, s.y1, s.x2, s.y2, h)) return false
    }
  }

  const origFlatE = origFlatByEid.get(e.eid)
  const candPorts = [candPts[0], candPts[candPts.length - 1]]
  const candCorners = candPts.slice(1, -1)

  for (const [oeid, oFlat] of currentFlatByEid.entries()) {
    if (oeid === e.eid) continue
    const [of, ot] = oeid.split("->")
    const shareNode = e.f === of || e.t === ot || e.f === ot || e.t === of
    const oPorts = [
      [oFlat[0].x1, oFlat[0].y1],
      [oFlat[oFlat.length - 1].x2, oFlat[oFlat.length - 1].y2],
    ]
    const origOther = origFlatByEid.get(oeid)
    const origCross = findCrossings(origFlatE, origOther)
    const candCross = findCrossings(candFlat, oFlat)

    // Never introduce a new crossing pair, double crossing, or same-node crossing
    if (shareNode && candCross.length > origCross.length) return false
    if (candCross.length > origCross.length) return false

    // Keep crossings clean: near-perpendicular (>= 35°) and clear of corners (>= 14 px)
    for (const hit of candCross) {
      if (isAggressive && hit.angleDeg < ROUTING_PARAMS.minCrossingAngleDeg) return false
      for (const c of candCorners) {
        if (Math.hypot(hit.x - c[0], hit.y - c[1]) < ROUTING_PARAMS.minCornerCrossDist) {
          if (isAggressive) return false
          // For softOrig fallback, still honor intro-maps.test.js >= 9.5px elbow-on-crossing guard
          if (Math.hypot(hit.x - c[0], hit.y - c[1]) < 10.5) return false
        }
      }
      // Also check that the crossing isn't sitting directly on top of the other wire's sharp corner
      const oPts = currentFlatByEid.__pts.get(oeid) || []
      for (let k = 1; k < oPts.length - 1; k++) {
        const oc = oPts[k]
        const dist = Math.hypot(hit.x - oc[0], hit.y - oc[1])
        if (isAggressive && dist < ROUTING_PARAMS.minCornerCrossDist) return false
        if (!isAggressive && dist < 10.5) return false
      }
    }

    // Check straight-segment orthogonal rules matching intro-maps.test.js
    const oStraight = currentFlatByEid.__straight.get(oeid) || []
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

    // Prevent bunching distinct wires closer than 12px along non-crossing spans
    if (isAggressive && candCross.length === 0) {
      const origMin = minNonIncidentWireDist(origFlatE, origOther, shareNode, candPorts, oPorts)
      const candMin = minNonIncidentWireDist(candFlat, oFlat, shareNode, candPorts, oPorts)
      if (candMin < ROUTING_PARAMS.minWireClearance && candMin < origMin - 0.5) return false
    }
  }
  return true
}

function stripHalos(raw) {
  return raw.replace(/\s*<path\b[^>]*class="im-edge-halo"[^>]*\/>/gi, "")
}

function buildHaloPaths(edgeMetas, bgRects) {
  const flatByIdx = edgeMetas.map((e) => flattenPath(e.finalD))
  const halosByIdx = edgeMetas.map(() => [])

  for (let i = 0; i < edgeMetas.length; i++) {
    const ei = edgeMetas[i]
    for (let j = i + 1; j < edgeMetas.length; j++) {
      const ej = edgeMetas[j]
      // ej is painted later (on top) than ei.
      // Because solid edges are ordered after dashed edges below, ej is never dashed over solid.
      const hits = findCrossings(flatByIdx[j], flatByIdx[i])
      for (const h of hits) {
        // Skip crossings that land inside a blank gap of a dashed upper edge
        if (ej.dashPattern && ej.dashPattern.length >= 2) {
          const period = ej.dashPattern.reduce((a, b) => a + b, 0)
          const phase = ((h.sA % period) + period) % period
          if (phase > ej.dashPattern[0]) continue
        }
        const bg = sampleBgColor(h.x, h.y, bgRects)
        const span = HALO_PARAMS.halfSpan
        const x1 = round1(h.x - h.tx * span)
        const y1 = round1(h.y - h.ty * span)
        const x2 = round1(h.x + h.tx * span)
        const y2 = round1(h.y + h.ty * span)
        halosByIdx[j].push(
          `<path class="im-edge-halo" d="M ${x1} ${y1} L ${x2} ${y2}" stroke="${bg}" stroke-width="${HALO_PARAMS.strokeWidth}" stroke-linecap="butt" fill="none" pointer-events="none"/>`,
        )
      }
    }
  }
  return halosByIdx
}

function parseDash(pathTag) {
  const s = attr(pathTag, "stroke-dasharray")
  if (!s) return null
  const vals = s
    .trim()
    .split(/[\s,]+/)
    .map(Number)
    .filter((v) => Number.isFinite(v) && v > 0)
  return vals.length ? vals : null
}

function processMap(filePath) {
  const rawOrigFile = fs.readFileSync(filePath, "utf8")
  const raw = stripHalos(rawOrigFile)
  const { nodeRects, obstacles, labelObstacles } = parseNodesAndObstacles(raw)
  const bgRects = parseBgRects(raw)

  const edgeMatches = [...raw.matchAll(/<g\b[^>]*class="im-edge"[^>]*>[\s\S]*?<\/g>/gi)]
  const meta = edgeMatches.map((m) => {
    const tag = m[0].match(/<g\b[^>]*>/i)[0]
    const f = attr(tag, "data-from")
    const t = attr(tag, "data-to")
    const pathTag = m[0].match(/<path\b[^>]*class="im-edge-path"[^>]*>/i)?.[0] || ""
    const origD = attr(pathTag, "d")
    const dashPattern = parseDash(pathTag)
    const pts = parseCorners(origD)
    const pEnd = pts[pts.length - 1]
    const inDir = snapOrtho(unitVec(pts[pts.length - 2], pEnd))
    const bx = pEnd[0] - inDir[0] * 14
    const by = pEnd[1] - inDir[1] * 14
    const headZone = {
      eid: `${f}->${t}`,
      x1: Math.min(pEnd[0], bx) - (Math.abs(inDir[1]) > 0.5 ? ROUTING_PARAMS.headPad : 2),
      x2: Math.max(pEnd[0], bx) + (Math.abs(inDir[1]) > 0.5 ? ROUTING_PARAMS.headPad : 2),
      y1: Math.min(pEnd[1], by) - (Math.abs(inDir[0]) > 0.5 ? ROUTING_PARAMS.headPad : 2),
      y2: Math.max(pEnd[1], by) + (Math.abs(inDir[0]) > 0.5 ? ROUTING_PARAMS.headPad : 2),
    }
    return {
      fullMatch: m[0],
      f,
      t,
      eid: `${f}->${t}`,
      origD,
      finalD: origD,
      dashPattern,
      pts,
      finalPts: pts,
      headZone,
    }
  })

  // Check if any original edges already hit structural labels
  const labelHits = []
  for (const e of meta) {
    const flat = flattenPath(e.origD)
    for (const lbl of labelObstacles) {
      if (flat.some((s) => segHitsRect(s.x1, s.y1, s.x2, s.y2, lbl))) {
        labelHits.push(`${e.eid} x "${lbl.text}"`)
      }
    }
  }

  const allHeads = meta.map((e) => e.headZone)
  const origFlatByEid = new Map(meta.map((e) => [e.eid, flattenPath(e.origD)]))
  const currentFlatByEid = new Map(meta.map((e) => [e.eid, flattenPath(e.origD)]))
  currentFlatByEid.__pts = new Map(meta.map((e) => [e.eid, e.pts]))
  currentFlatByEid.__straight = new Map(meta.map((e) => [e.eid, extractStraightSegs(e.origD)]))

  let changed = 0
  let kept = 0
  let minR = Infinity
  let origBends = 0
  let newBends = 0

  for (const e of meta) {
    const ob = (e.origD.match(/\bQ\b/g) || []).length
    origBends += ob
    if (e.pts.length < 3) {
      newBends += ob
      continue
    }
    const otherHeads = allHeads.filter((h) => h.eid !== e.eid)
    const origMinR = minCornerRadius(e.origD)
    const pulled = stringPullOpenAir(e.pts, obstacles, otherHeads, e.f, e.t)
    const chamfered = chamferOuter90(pulled, obstacles, otherHeads)

    const attempts = []
    if (!hasSWobble(chamfered)) {
      const dC = toRoundedPath(chamfered, 30, 44)
      const qC = (dC.match(/\bQ\b/g) || []).length
      if (qC <= ob + 1) attempts.push({ pts: chamfered, d: dC, aggressive: true })
    }
    if (!hasSWobble(pulled)) {
      const dP = toRoundedPath(pulled, 30, 44)
      const qP = (dP.match(/\bQ\b/g) || []).length
      if (qP <= ob) attempts.push({ pts: pulled, d: dP, aggressive: true })
    }
    for (const prof of FILLET_PARAMS.softProfiles) {
      attempts.push({
        pts: e.pts,
        d: toRoundedPath(e.pts, prof.radius90, prof.radiusObtuse),
        aggressive: false,
      })
    }

    let chosen = null
    for (const a of attempts) {
      const minAllowR = a.aggressive ? Math.max(12, Math.min(origMinR, 8)) : Math.min(origMinR, 8)
      if (
        validateBasic(a.d, e.pts, nodeRects, labelObstacles, a.aggressive) &&
        validateAgainstMap(
          a.d,
          a.pts,
          e,
          currentFlatByEid,
          origFlatByEid,
          allHeads,
          a.aggressive,
        ) &&
        minCornerRadius(a.d) >= minAllowR
      ) {
        chosen = a
        break
      }
    }
    if (!chosen) {
      kept++
      newBends += ob
      continue
    }
    const cr = minCornerRadius(chosen.d)
    if (cr < minR) minR = cr
    newBends += (chosen.d.match(/\bQ\b/g) || []).length
    e.finalD = chosen.d
    e.finalPts = chosen.pts
    currentFlatByEid.set(e.eid, flattenPath(chosen.d))
    currentFlatByEid.__pts.set(e.eid, chosen.pts)
    currentFlatByEid.__straight.set(e.eid, extractStraightSegs(chosen.d))
    if (chosen.d !== e.origD) changed++
  }

  // Paint dashed edges first and solid edges on top so solid wires always bridge cleanly over dashed wires
  const orderedMeta = [
    ...meta.filter((e) => Boolean(e.dashPattern)),
    ...meta.filter((e) => !e.dashPattern),
  ]
  const halosByIdx = buildHaloPaths(orderedMeta, bgRects)
  const totalHalos = halosByIdx.reduce((sum, arr) => sum + arr.length, 0)

  const newBlocks = orderedMeta.map((e, idx) => {
    let block = e.fullMatch
      .replace(/(<path\b[^>]*class="im-edge-hit"[^>]*\bd=")[^"]*(")/i, `$1${e.finalD}$2`)
      .replace(/(<path\b[^>]*class="im-edge-path"[^>]*\bd=")[^"]*(")/i, `$1${e.finalD}$2`)
    if (halosByIdx[idx].length > 0) {
      const haloMarkup = halosByIdx[idx].join("\n    ")
      block = block.replace(/(<path\b[^>]*class="im-edge-path")/i, `${haloMarkup}\n    $1`)
    }
    return block
  })

  // Replace the contiguous edge-layer contents cleanly while leaving all other SVG layers untouched
  const firstEdgeIdx = raw.indexOf(edgeMatches[0][0])
  const lastMatch = edgeMatches[edgeMatches.length - 1]
  const lastEdgeEnd = raw.lastIndexOf(lastMatch[0]) + lastMatch[0].length
  const updated = raw.slice(0, firstEdgeIdx) + newBlocks.join("\n  ") + raw.slice(lastEdgeEnd)

  if (!CHECK_ONLY && updated !== rawOrigFile) {
    fs.writeFileSync(filePath, updated, "utf8")
  }
  return {
    file: path.basename(filePath),
    edges: meta.length,
    changed,
    kept,
    halos: totalHalos,
    origBends,
    newBends,
    minR: Number.isFinite(minR) ? Math.round(minR * 10) / 10 : null,
    labelHits,
  }
}

const files = fs
  .readdirSync(MAPS_DIR)
  .filter((f) => f.endsWith(".svg"))
  .filter((f) => FILTER.size === 0 || FILTER.has(f.replace(/\.svg$/i, "").toLowerCase()))
  .sort()

for (const f of files) {
  const rep = processMap(path.join(MAPS_DIR, f))
  console.log(
    `${rep.file}: edges=${rep.edges} changed=${rep.changed} fallback=${rep.kept} halos=${rep.halos} bends=${rep.origBends}->${rep.newBends} minR=${rep.minR ?? "-"}px${rep.labelHits.length ? ` LABEL_HITS=[${rep.labelHits.join("; ")}]` : ""}`,
  )
}
