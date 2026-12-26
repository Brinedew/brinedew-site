// Unified linter for Intro Grand Maps (`quartz/static/intro-maps/maps/*.svg`).
// Audits every layout, routing, color, label, and prose-sync failure mode:
//   Errors: horizontal canvas, stroked <rect>, invalid/low portrait coverage,
//           missing/short data-tip, edge-vs-node/caption hits, duplicate pins,
//           duplicate adjacent compartment labels, unhaloed wire crossings,
//           and unmapped drive-by genes in matching wiki prose (incl. Ch 1).
//   Warnings: originating-faction arrow color mismatch, high-bend edges (>= 3),
//             shallow crossings (< 35 deg), label hits, unpaired dividers,
//             and coverage between 18% and 20%.
//
// Usage:
//   node ./scripts/lint-intro-map.mjs [--all] [--strict] [--json] [--wiki <file>] [mapId ...]
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const MAPS_DIR = path.join(ROOT, "quartz", "static", "intro-maps", "maps")
const MANIFEST_PATH = path.join(ROOT, "quartz", "static", "intro-maps", "manifest.json")
const WIKI_DIR = path.join(ROOT, "content", "wiki")

const PORTRAIT_URL_RE =
  /^https:\/\/img\.brinedew\.bio\/portraits\/v1\/[a-f0-9]{2}\/[a-f0-9]{64}\/small\.webp$/

// Maps tone-color hexes (node) -> accepted matching faction edge stroke hexes
const TONE_TO_STROKES = new Map([
  ["#0f5e59", new Set(["#0f766e", "#0f5e59"])], // teal
  ["#9a3412", new Set(["#c25934", "#9a3412", "#a63d40", "#b92b3a", "#c44d5b"])], // rust/crimson/coral brake family
  ["#9f1239", new Set(["#c44d5b", "#9f1239", "#b92b3a", "#a63d40", "#c25934"])], // coral/crimson family
  ["#1e4976", new Set(["#26507d", "#1e4976", "#2858a8"])], // navy/blue family
  ["#8a4b0f", new Set(["#b4651e", "#b3741b", "#8a4b0f", "#854d0e"])], // ochre/gold family
  ["#854d0e", new Set(["#b3741b", "#b4651e", "#854d0e", "#8a4b0f"])], // gold/ochre family
  ["#334155", new Set(["#64748b", "#334155", "#475569"])], // slate / neutral hub
])

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`, "i"))
  return m ? m[1] : ""
}

function unesc(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function flattenPath(d) {
  const tokens = d.match(/[MLQ]|-?\d+(?:\.\d+)?/gi) || []
  const pts = []
  let i = 0
  let cx = 0
  let cy = 0
  let cmd = ""
  while (i < tokens.length) {
    if (/^[MLQ]$/i.test(tokens[i])) {
      cmd = tokens[i++].toUpperCase()
    }
    if (cmd === "M") {
      cx = Number(tokens[i++])
      cy = Number(tokens[i++])
      pts.push([cx, cy])
      cmd = "L"
    } else if (cmd === "L") {
      cx = Number(tokens[i++])
      cy = Number(tokens[i++])
      pts.push([cx, cy])
    } else if (cmd === "Q") {
      const qx = Number(tokens[i++])
      const qy = Number(tokens[i++])
      const ex = Number(tokens[i++])
      const ey = Number(tokens[i++])
      const steps = 10
      for (let s = 1; s <= steps; s++) {
        const t = s / steps
        const u = 1 - t
        pts.push([
          u * u * cx + 2 * u * t * qx + t * t * ex,
          u * u * cy + 2 * u * t * qy + t * t * ey,
        ])
      }
      cx = ex
      cy = ey
    } else {
      i++
    }
  }
  const segs = []
  for (let k = 0; k < pts.length - 1; k++) {
    if (Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]) > 0.25) {
      segs.push([pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]])
    }
  }
  return { pts, segs }
}

function countBends(d) {
  const { pts } = flattenPath(d)
  if (pts.length < 3) return 0
  let bends = 0
  let lastAng = null
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0]
    const dy = pts[i + 1][1] - pts[i][1]
    if (Math.hypot(dx, dy) < 6) continue
    const ang = Math.atan2(dy, dx)
    if (lastAng !== null) {
      let diff = Math.abs(ang - lastAng)
      if (diff > Math.PI) diff = 2 * Math.PI - diff
      if (diff > 0.35) bends++
    }
    lastAng = ang
  }
  return bends
}

function segHitsRect(x1, y1, x2, y2, r) {
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  for (const [p, q] of [
    [-dx, x1 - r.x],
    [dx, r.x + r.w - x1],
    [-dy, y1 - r.y],
    [dy, r.y + r.h - y1],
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
  const [x1, y1, x2, y2] = a
  const [x3, y3, x4, y4] = b
  const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
  if (Math.abs(denom) < 1e-9) return null
  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom
  const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom
  if (t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98) {
    const ang1 = Math.atan2(y2 - y1, x2 - x1)
    const ang2 = Math.atan2(y4 - y3, x4 - x3)
    let diff = Math.abs(ang1 - ang2) % Math.PI
    if (diff > Math.PI / 2) diff = Math.PI - diff
    return { x: x1 + t * (x2 - x1), y: y1 + t * (y2 - y1), angleDeg: (diff * 180) / Math.PI }
  }
  return null
}

function findMatchingWiki(mapId) {
  if (!fs.existsSync(WIKI_DIR) || !fs.existsSync(MANIFEST_PATH)) return null
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"))
  const keys = Object.entries(manifest)
    .filter(([, v]) => v?.map === mapId)
    .map(([k]) => k.toLowerCase())
  if (!keys.length) return null
  for (const name of fs.readdirSync(WIKI_DIR)) {
    if (!name.endsWith(".md")) continue
    const text = fs.readFileSync(path.join(WIKI_DIR, name), "utf8").toLowerCase()
    if (keys.some((k) => text.includes(k))) return path.join(WIKI_DIR, name)
  }
  return null
}

function textBoxFromTag(tag, text) {
  const x = Number(attr(tag, "x") || 0)
  const y = Number(attr(tag, "y") || 0)
  const cls = attr(tag, "class")
  const anchor = attr(tag, "text-anchor") || "start"
  const fsPx = cls.includes("im-col-label") ? 13 : cls.includes("im-comp-label") ? 11 : 12.5
  const ls = cls.includes("im-col-label") || cls.includes("im-comp-label") ? 0.9 : 0
  const w = Math.max(20, text.length * (fsPx * 0.56 + ls))
  const left = anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x
  return { x: left, y: y - fsPx * 0.85, w, h: fsPx * 1.05, text, cls, rawY: y }
}

export function lintIntroMap({ mapId, mapsDir = MAPS_DIR, wikiPath = null } = {}) {
  const filePath = path.join(mapsDir, `${mapId}.svg`)
  const raw = fs.readFileSync(filePath, "utf8")
  const errors = []
  const warnings = []

  const vbMatch = raw.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/i)
  if (!vbMatch) {
    return { mapId, errors: ["Missing numeric viewBox"], warnings, stats: {} }
  }
  const width = Number(vbMatch[1])
  const height = Number(vbMatch[2])
  if (width > height)
    errors.push(`Horizontal canvas (${width}x${height}); must be vertical or square`)

  // Stroked rects forbidden
  for (const r of raw.match(/<rect\b[^>]*>/gi) || []) {
    if (/\bstroke=/i.test(r)) errors.push(`Stroked <rect> forbidden: ${r.slice(0, 80)}`)
  }

  // Parse portraits & coverage
  const imageTags = raw.match(/<image\b[^>]*>/gi) || []
  if (imageTags.length < 10) errors.push(`Only ${imageTags.length} portraits (expected >= 10)`)
  let portraitArea = 0
  for (const tag of imageTags) {
    const href = attr(tag, "href")
    if (!PORTRAIT_URL_RE.test(href)) errors.push(`Invalid portrait URL: ${href}`)
    portraitArea += Number(attr(tag, "width") || 0) * Number(attr(tag, "height") || 0)
  }
  const coverage = portraitArea / (width * height)
  if (coverage < 0.18) errors.push(`Portrait coverage ${(coverage * 100).toFixed(1)}% < 18%`)
  else if (coverage < 0.2) warnings.push(`Portrait coverage ${(coverage * 100).toFixed(1)}% < 20%`)

  // Parse nodes
  const nodes = []
  const nodeById = new Map()
  const geneLabelBoxes = []
  for (const m of raw.matchAll(/<g class="im-node"([^>]*)>([\s\S]*?)<\/g>/g)) {
    const open = m[1]
    const body = m[2]
    const id = attr(open, "data-id")
    const kind = attr(open, "data-kind")
    const label = unesc(attr(open, "data-label") || id)
    const chapter = Number(attr(open, "data-chapter") || 0)
    const tone = attr(open, "data-tone-color").toLowerCase()
    const tip = attr(open, "data-tip")
    if (!tip || tip.length < 12) errors.push(`Node ${id}: missing or short data-tip`)
    const shapeTag = (body.match(/<(?:image|rect)\b[^>]*>/i) || [""])[0]
    const x = Number(attr(shapeTag, "x") || 0)
    const y = Number(attr(shapeTag, "y") || 0)
    const w = Number(attr(shapeTag, "width") || 0)
    const h = Number(attr(shapeTag, "height") || 0)
    const rec = { id, kind, label, chapter, tone, x, y, w, h }
    nodes.push(rec)
    nodeById.set(id, rec)
    if (kind === "gene") {
      const lw = Math.min(w, Math.max(24, label.length * 7.4))
      geneLabelBoxes.push({ id, x: x + w / 2 - lw / 2, y: y + h + 4, w: lw, h: 14 })
    }
  }

  // Parse structural labels & dividers
  const labelBoxes = []
  const compLabels = []
  for (const m of raw.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const open = `<text${m[1]}>`
    const cls = attr(open, "class")
    if (
      !cls.includes("im-col-label") &&
      !cls.includes("im-comp-label") &&
      !cls.includes("im-terr-label")
    ) {
      continue
    }
    const text = unesc(m[2].trim())
    const box = textBoxFromTag(open, text)
    labelBoxes.push(box)
    if (cls.includes("im-comp-label")) compLabels.push(box)
  }

  const dividers = [
    ...raw.matchAll(/<line\b[^>]*y1="(\d+(?:\.\d+)?)"[^>]*y2="(\d+(?:\.\d+)?)"[^>]*>/g),
  ]
    .filter((m) => Math.abs(Number(m[1]) - Number(m[2])) < 1)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b)
  // Collapse double-line nuclear envelope dividers (< 10 px apart) into one logical boundary
  const logicalDividers = []
  for (const y of dividers) {
    if (!logicalDividers.length || y - logicalDividers[logicalDividers.length - 1] > 10) {
      logicalDividers.push(y)
    }
  }

  // Check duplicate stacked compartment labels (same text < 60px apart with no divider;
  // paired start/end labels bracketing a wide compartment band are intentional).
  const sortedComps = [...compLabels].sort((a, b) => a.rawY - b.rawY)
  for (let i = 0; i < sortedComps.length - 1; i++) {
    const a = sortedComps[i]
    const b = sortedComps[i + 1]
    const hasDividerBetween = logicalDividers.some((dy) => dy > a.rawY && dy < b.rawY)
    if (
      !hasDividerBetween &&
      b.rawY - a.rawY < 60 &&
      a.text.toUpperCase() === b.text.toUpperCase()
    ) {
      errors.push(
        `Duplicate compartment label "${a.text}" without divider (y=${a.rawY}, ${b.rawY})`,
      )
    }
  }
  // Warn if a divider lacks a paired compartment label immediately above or below
  for (const dy of logicalDividers) {
    const above = compLabels.some((c) => c.rawY < dy && dy - c.rawY < 32)
    const below = compLabels.some((c) => c.rawY > dy && c.rawY - dy < 32)
    if (compLabels.length && (!above || !below)) {
      warnings.push(
        `Divider at y=${dy} missing paired compartment label (${above ? "" : "above"}${!above && !below ? " & " : ""}${below ? "" : "below"})`,
      )
    }
  }

  // Parse edges + halos
  const edges = []
  const halos = []
  for (const m of raw.matchAll(/<g class="im-edge"([^>]*)>([\s\S]*?)<\/g>/g)) {
    const open = m[1]
    const body = m[2]
    const from = attr(open, "data-from")
    const to = attr(open, "data-to")
    const tip = attr(open, "data-tip")
    if (!tip || tip.length < 12) errors.push(`Edge ${from}->${to}: missing or short data-tip`)
    const pathTag = (body.match(/<path class="im-edge-path"[^>]*>/i) || [""])[0]
    const d = attr(pathTag, "d")
    const stroke = attr(pathTag, "stroke").toLowerCase()
    const { pts, segs } = flattenPath(d)
    const bends = countBends(d)
    edges.push({ id: `${from}->${to}`, from, to, stroke, d, pts, segs, bends })
    for (const hm of body.matchAll(/<path class="im-edge-halo"[^>]*d="([^"]+)"/gi)) {
      const hp = flattenPath(hm[1])
      if (hp.pts.length >= 2) {
        halos.push({
          edgeId: `${from}->${to}`,
          pts: hp.pts,
        })
      }
    }
  }

  // Duplicate / colliding port endpoints
  const endpoints = []
  for (const e of edges) {
    if (e.pts.length < 2) continue
    endpoints.push({ edgeId: e.id, nodeId: e.from, p: e.pts[0], role: "start" })
    endpoints.push({ edgeId: e.id, nodeId: e.to, p: e.pts[e.pts.length - 1], role: "end" })
  }
  for (let i = 0; i < endpoints.length; i++) {
    for (let j = i + 1; j < endpoints.length; j++) {
      const a = endpoints[i]
      const b = endpoints[j]
      if (a.nodeId !== b.nodeId) continue
      const dist = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1])
      if (dist < 13) {
        errors.push(
          `Colliding/crowded port pins on ${a.nodeId} (${dist.toFixed(1)}px < 13px): ${a.edgeId} vs ${b.edgeId}`,
        )
      }
    }
  }

  // Edge vs node, caption, label collisions + faction color + high bend checks
  for (const e of edges) {
    for (const seg of e.segs) {
      for (const n of nodes) {
        if (
          segHitsRect(seg[0], seg[1], seg[2], seg[3], {
            x: n.x + 1,
            y: n.y + 1,
            w: n.w - 2,
            h: n.h - 2,
          })
        ) {
          errors.push(`Edge ${e.id} crosses node ${n.id}`)
          break
        }
      }
      for (const gl of geneLabelBoxes) {
        if (segHitsRect(seg[0], seg[1], seg[2], seg[3], gl)) {
          errors.push(`Edge ${e.id} crosses gene caption ${gl.id}`)
          break
        }
      }
      for (const lb of labelBoxes) {
        if (segHitsRect(seg[0], seg[1], seg[2], seg[3], lb)) {
          warnings.push(`Edge ${e.id} overlaps label "${lb.text}"`)
          break
        }
      }
    }

    const src = nodeById.get(e.from)
    if (src && src.kind === "gene" && src.tone && TONE_TO_STROKES.has(src.tone)) {
      const accepted = TONE_TO_STROKES.get(src.tone)
      if (e.stroke && !accepted.has(e.stroke) && e.stroke !== "#64748b") {
        warnings.push(
          `Edge ${e.id} color ${e.stroke} differs from ${src.id} faction (${[...accepted][0]})`,
        )
      }
    }
    if (e.bends >= 4) {
      warnings.push(`Edge ${e.id} has ${e.bends} bends (review topology/pins)`)
    }
  }

  // Wire crossings + halo check
  let crossings = 0
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i]
      const b = edges[j]
      for (const sa of a.segs) {
        for (const sb of b.segs) {
          const hit = segIntersect(sa, sb)
          if (!hit) continue
          crossings++
          if (hit.angleDeg < 35) {
            warnings.push(`Shallow crossing (${hit.angleDeg.toFixed(0)}°): ${a.id} x ${b.id}`)
          }
          const covered = halos.some(
            (h) =>
              (h.edgeId === a.id || h.edgeId === b.id) &&
              h.pts.some((hp) => Math.hypot(hp[0] - hit.x, hp[1] - hit.y) <= 10),
          )
          if (!covered) {
            errors.push(
              `Missing .im-edge-halo at crossing (${hit.x.toFixed(0)},${hit.y.toFixed(0)}): ${a.id} x ${b.id}`,
            )
          }
        }
      }
    }
  }

  // Prose-to-map chapter sync check (zero gene names in Ch 1; zero unmapped Ch K drive-bys)
  const resolvedWiki = wikiPath || findMatchingWiki(mapId)
  if (resolvedWiki && fs.existsSync(resolvedWiki)) {
    const geneChapters = new Map(
      nodes.filter((n) => n.kind === "gene").map((n) => [n.id, n.chapter]),
    )
    const md = fs.readFileSync(resolvedWiki, "utf8")
    const chMatches = [...md.matchAll(/^##\s+Chapter\s+(\d+)\b.*$/gm)]
    for (let i = 0; i < chMatches.length; i++) {
      const chNum = Number(chMatches[i][1])
      const start = chMatches[i].index
      const end = i + 1 < chMatches.length ? chMatches[i + 1].index : md.indexOf("\n## See also")
      const slice = md.slice(start, end > start ? end : md.length)
      for (const [sym, mapCh] of geneChapters.entries()) {
        if (new RegExp(`\\b${sym}\\b`).test(slice)) {
          if (chNum === 1) errors.push(`Wiki Chapter 1 names gene ${sym} (must contain zero genes)`)
          else if (mapCh > chNum) {
            errors.push(`Wiki Chapter ${chNum} names ${sym} before it appears on map (Ch ${mapCh})`)
          }
        }
      }
    }
  }

  return {
    mapId,
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)],
    stats: {
      size: `${width}x${height}`,
      portraits: imageTags.length,
      coveragePct: Number((coverage * 100).toFixed(1)),
      edges: edges.length,
      crossings,
      halos: halos.length,
      wikiChecked: resolvedWiki ? path.basename(resolvedWiki) : null,
    },
  }
}

export function printLintReport(results) {
  for (const r of results) {
    const s = r.stats
    console.log(
      `${r.mapId}: ${s.size} portraits=${s.portraits} (${s.coveragePct}%) edges=${s.edges} crossings=${s.crossings} halos=${s.halos} | errors=${r.errors.length} warnings=${r.warnings.length}${s.wikiChecked ? ` wiki="${s.wikiChecked}"` : ""}`,
    )
    for (const e of r.errors) console.error(`  ERROR: ${e}`)
    for (const w of r.warnings) console.warn(`  WARN:  ${w}`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  const asJson = argv.includes("--json")
  const strict = argv.includes("--strict")
  const all = argv.includes("--all")
  const wIdx = argv.indexOf("--wiki")
  const wikiPath = wIdx >= 0 ? path.resolve(argv[wIdx + 1]) : null
  let ids = argv
    .filter((a, i) => !a.startsWith("--") && (wIdx < 0 || i !== wIdx + 1))
    .map((s) => s.replace(/\.svg$/i, ""))
  if (all || !ids.length) {
    ids = fs
      .readdirSync(MAPS_DIR)
      .filter((f) => f.endsWith(".svg"))
      .map((f) => f.replace(/\.svg$/i, ""))
      .sort()
  }
  const results = ids.map((mapId) =>
    lintIntroMap({ mapId, wikiPath: ids.length === 1 ? wikiPath : null }),
  )
  if (asJson) {
    console.log(JSON.stringify(results, null, 2))
  } else {
    printLintReport(results)
  }
  if (strict && results.some((r) => r.errors.length > 0)) process.exit(1)
}
