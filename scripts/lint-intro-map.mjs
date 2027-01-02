// Unified linter for Intro Grand Maps (`quartz/static/intro-maps/maps/*.svg`).
// Audits every layout, routing, color, label, and prose-sync failure mode:
//   Errors: horizontal canvas, stroked <rect>, invalid/low portrait coverage,
//           missing/short data-tip, edge-vs-node/caption hits, duplicate pins,
//           duplicate adjacent compartment labels, unhaloed wire crossings,
//           and unmapped drive-by genes in matching wiki prose (incl. Ch 1).
//   Warnings: originating-faction arrow color mismatch, high-bend edges (>= 3),
//             shallow crossings (< 35 deg), label hits, unpaired dividers,
//             coverage between 18% and 20%, wiki prose jargon-dump cues
//             (first mention of a mapped gene opening its sentence, an opening
//             cast-list preview introducing unmotivated genes, or >= 4 newly
//             introduced mapped genes with no inline SVG break between them),
//             and premature functional-zone reveals or Chapter 1 org-chart tours.
//
// Usage:
//   node ./scripts/lint-intro-map.mjs [--all] [--strict] [--json] [--wiki <file>] [mapId ...]
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { TONE_TO_STROKES } from "../quartz/static/iconoplasm/pathway-core.js"
import {
  PATHWAY_TYPE_SCALE,
  approxGeneLabelWidth,
  flattenSvgPath,
  hasSWobble,
  segHitsRect as routerSegHitsRect,
} from "../quartz/static/iconoplasm/pathway-router.js"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const MAPS_DIR = path.join(ROOT, "quartz", "static", "intro-maps", "maps")
const MANIFEST_PATH = path.join(ROOT, "quartz", "static", "intro-maps", "manifest.json")
const WIKI_DIR = path.join(ROOT, "content", "wiki")

const PORTRAIT_URL_RE =
  /^https:\/\/img\.brinedew\.bio\/portraits\/v1\/[a-f0-9]{2}\/[a-f0-9]{64}\/small\.webp$/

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
  const rawSegs = flattenSvgPath(d)
  const pts = []
  const segs = []
  for (const s of rawSegs) {
    if (!pts.length) pts.push([s.x1, s.y1])
    pts.push([s.x2, s.y2])
    if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 0.25) {
      segs.push([s.x1, s.y1, s.x2, s.y2])
    }
  }
  return { pts, segs }
}

function segHitsRect(x1, y1, x2, y2, r) {
  return routerSegHitsRect(x1, y1, x2, y2, {
    x1: r.x,
    y1: r.y,
    x2: r.x + r.w,
    y2: r.y + r.h,
  })
}

function segOverlapLen(x1, y1, x2, y2, r) {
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
      if (q < 0) return 0
    } else {
      const t = q / p
      if (p < 0) {
        if (t > t1) return 0
        if (t > t0) t0 = t
      } else {
        if (t < t0) return 0
        if (t < t1) t1 = t
      }
    }
  }
  return Math.max(0, t1 - t0) * Math.hypot(dx, dy)
}

function parseCorners(d) {
  const pts = []
  for (const cm of String(d || "").matchAll(/([MLQ])\s*([-\d.,\s]+)/g)) {
    const n = cm[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (cm[1] === "M") pts.push([n[0], n[1]])
    else if (cm[1] === "Q") pts.push([n[0], n[1]])
    else if (cm[1] === "L") {
      const p = pts[pts.length - 1]
      if (!p || Math.hypot(n[0] - p[0], n[1] - p[1]) > 8) pts.push([n[0], n[1]])
    }
  }
  return pts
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
  const fsPx = cls.includes("im-col-label")
    ? PATHWAY_TYPE_SCALE.colLabel
    : cls.includes("im-comp-label")
      ? PATHWAY_TYPE_SCALE.compLabel
      : PATHWAY_TYPE_SCALE.terrLabel
  const ls = cls.includes("im-col-label")
    ? PATHWAY_TYPE_SCALE.colLetterSpacing
    : cls.includes("im-comp-label")
      ? PATHWAY_TYPE_SCALE.compLetterSpacing
      : 0
  const w = Math.max(24, text.length * (fsPx * 0.56 + ls))
  const left = anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x
  return { x: left, y: y - fsPx * 0.85, w, h: fsPx * 1.05, text, cls, rawY: y, anchor }
}

const ROSTER_PREVIEW_RE =
  /\b(?:two|three|four|five|six|seven|eight)\s+(?:[a-z-]+\s+){0,2}(?:proteins|regulators|actors|sensors|genes|members|components)\b[^.]*:/i

export function findUnmotivatedGeneIntros(md, geneSymbols) {
  const warnings = []
  const uniqueGenes = [...new Set(geneSymbols)].filter(Boolean)
  if (!uniqueGenes.length) return warnings
  const geneRes = uniqueGenes.map((sym) => ({
    sym,
    re: new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`),
  }))
  const seen = new Set()
  const chMatches = [...md.matchAll(/^##\s+Chapter\s+(\d+)\b.*$/gm)]
  for (let i = 0; i < chMatches.length; i++) {
    const chNum = Number(chMatches[i][1])
    if (chNum < 2) continue
    const start = chMatches[i].index + chMatches[i][0].length
    const seeAlsoIdx = md.indexOf("\n## See also", start)
    const end =
      i + 1 < chMatches.length
        ? chMatches[i + 1].index
        : seeAlsoIdx > start
          ? seeAlsoIdx
          : md.length
    const chBody = md.slice(start, end)
    // Check pacing density: warn if >= 4 newly introduced genes occur between consecutive SVGs.
    const svgSegs = chBody.split(/!\[\[[^\]]+\]\]/)
    const paceSeen = new Set(seen)
    for (const seg of svgSegs) {
      const segLines = seg.split(/\r?\n/).filter((l) => l.trim() && !/^#|^\|/.test(l))
      const debutedHere = []
      for (const l of segLines) {
        for (const { sym, re } of geneRes) {
          if (!paceSeen.has(sym) && re.test(l)) {
            paceSeen.add(sym)
            debutedHere.push(sym)
          }
        }
      }
      if (debutedHere.length >= 4) {
        warnings.push(
          `Wiki Ch ${chNum}: ${debutedHere.length} new genes introduced with no inline SVG break (${debutedHere.join(", ")}) — consider splitting with a mid-chapter diagram`,
        )
      }
    }
    const lines = chBody.split(/\r?\n/)
    for (let li = 0; li < lines.length; li++) {
      const ln = lines[li]
      if (!ln.trim() || /^---|^#|^\s*!\[\[|^\s*\|/.test(ln)) continue
      if (ROSTER_PREVIEW_RE.test(ln)) {
        const probeLines = [ln]
        for (let k = li + 1; k < lines.length && probeLines.length < 3; k++) {
          if (!lines[k].trim()) continue
          if (/^\s*(?:[-*]|\d+\.)\s+/.test(lines[k])) probeLines.push(lines[k])
          else break
        }
        const probe = probeLines.join(" ")
        const unseen = geneRes.filter(({ sym, re }) => !seen.has(sym) && re.test(probe))
        if (unseen.length) {
          const preview = ln.replace(/\*\*/g, "").trim().slice(0, 80)
          warnings.push(
            `Wiki Ch ${chNum}: cast-list preview introduces unmotivated gene(s) (${unseen.map((g) => g.sym).join(", ")}) — double-check for an infodump: "${preview}"`,
          )
        }
      }
      const stripped = ln.replace(/^\s*(?:[-*]|\d+\.)\s+/, "")
      for (const rawSent of stripped.split(/(?<=[.!?])\s+/)) {
        const clean = rawSent.replace(/\*\*|\*/g, "").replace(/^[^A-Za-z0-9]+/, "")
        for (const { sym, re } of geneRes) {
          if (seen.has(sym) || !re.test(clean)) continue
          seen.add(sym)
          const pos = clean.search(re)
          const before = pos > 0 ? clean.slice(0, pos).trim() : ""
          const wordsBefore = before ? before.split(/\s+/).length : 0
          if (wordsBefore <= 2) {
            warnings.push(
              `Wiki Ch ${chNum}: first appearance of ${sym} opens its sentence (word ${wordsBefore + 1}) — double-check it isn't an unmotivated jargon dump: "${clean.slice(0, 80)}"`,
            )
          }
        }
      }
    }
  }
  return warnings
}

const CH1_ZONE_TOUR_RE =
  /(?:^###\s+Walking the circuit\b|\b(?:\d+|four|five|six|seven|eight|nine|ten)[- ]module\s+(?:layout|overview|map|circuit)\b|\bmodule\s+layout\b)/im

const CH1_SUBMOLECULAR_RE =
  /\b(?:cut sites?|cleavage sites?|intracellular tails?|cytoplasmic tails?|extracellular locks?|folded locks?|transmembrane segments?|transmembrane helic?e?s?|catalytic pockets?|binding pockets?|active sites?|hydrophobic grooves?|lipid tails?|vesicle budding|phosphorylat\w*|ubiquitinat\w*|proteases?)\b/i

const SPOILER_BRIDGE_RE =
  /(?:(?:\u2014|—|--)\s*and\s+(?:why|how|what|if)\b|\btwo\s+(?:mechanical\s+)?(?:questions|puzzles)\s+(?:follow|remain|open)\b|\b(?:and\s+)?why\s+does\s+[^?]*\brescue\b)/i

export function findPrematureZoneReveals(md, zones = []) {
  const warnings = []
  const uniqueZones = []
  const seenLabels = new Set()
  for (const z of zones) {
    const label = String(z?.label || "").trim()
    const chapter = Number(z?.chapter || 0)
    if (!label || chapter < 2) continue
    const key = label.toLowerCase()
    if (seenLabels.has(key)) continue
    seenLabels.add(key)
    uniqueZones.push({
      label,
      chapter,
      // Case-sensitive match so ordinary lowercase biology terms ("cell death", "recycling", "firing")
      // do not false-positive when they are not being invoked as a named territory module.
      re: new RegExp(`\\b${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`),
    })
  }

  const chMatches = [...md.matchAll(/^##\s+Chapter\s+(\d+)\b.*$/gm)]
  for (let i = 0; i < chMatches.length; i++) {
    const chNum = Number(chMatches[i][1])
    const start = chMatches[i].index + chMatches[i][0].length
    const seeAlsoIdx = md.indexOf("\n## See also", start)
    const end =
      i + 1 < chMatches.length
        ? chMatches[i + 1].index
        : seeAlsoIdx > start
          ? seeAlsoIdx
          : md.length
    const rawSlice = md.slice(start, end)
    // Strip attachment filenames inside ![[file.svg|caption]] while keeping captions/alt text.
    const checkSlice = rawSlice.replace(/!\[\[[^\]|]+\|?([^\]]*)\]\]/g, (_, alt) => alt || "")
    if (chNum === 1 && CH1_ZONE_TOUR_RE.test(checkSlice)) {
      warnings.push(
        `Wiki Ch 1: contains module-tour / org-chart framing ("${checkSlice.match(CH1_ZONE_TOUR_RE)[0].trim()}") — keep Chapter 1 as factions, inputs, and outputs around a closed black box`,
      )
    }
    if (chNum === 1 && CH1_SUBMOLECULAR_RE.test(checkSlice)) {
      const m = checkSlice.match(CH1_SUBMOLECULAR_RE)
      warnings.push(
        `Wiki Ch 1: describes sub-molecular structure before naming an actor ("${m[0]}") — keep Chapter 1 at the tissue, histology, embryology, or cell-behavior scale`,
      )
    }
    if (i + 1 < chMatches.length) {
      const paras = rawSlice
        .split(/\r?\n\r?\n/)
        .map((p) => p.trim())
        .filter((p) => p && !/^!\[\[/.test(p) && !/^#/.test(p))
      const tail = paras[paras.length - 1] || ""
      if (tail.includes("?") && SPOILER_BRIDGE_RE.test(tail)) {
        warnings.push(
          `Wiki Ch ${chNum}: closing bridge stacks a second or spoiler-quiz question ("${tail.match(SPOILER_BRIDGE_RE)[0].trim()}") — ask one earned question and save rescue/knockout payoffs until after the next chapter names its actors`,
        )
      }
    }
    for (const z of uniqueZones) {
      if (z.chapter > chNum && z.re.test(checkSlice)) {
        warnings.push(
          `Wiki Ch ${chNum}: names functional zone "${z.label}" before it opens on the map (Ch ${z.chapter}) — keep unopened groupings closed until their chapter`,
        )
      }
    }
  }
  return warnings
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
      const lw = approxGeneLabelWidth(label)
      geneLabelBoxes.push({ id, x: x + w / 2 - lw / 2 - 4, y: y + h + 3, w: lw + 8, h: 19 })
    }
  }

  // Parse structural labels & dividers
  const labelBoxes = []
  const compLabels = []
  const terrZones = []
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
    if (cls.includes("im-terr-label")) {
      const ch = Number(attr(open, "data-chapter") || 0)
      if (ch > 0) terrZones.push({ label: text, chapter: ch })
    }
  }

  const memRects = [
    ...raw.matchAll(/<(?:rect|g)\b[^>]*data-membrane-y="(\d+(?:\.\d+)?)"[^>]*>/g),
  ].map((m) => ({
    y: Number(m[1]),
    isDouble: attr(m[0], "data-membrane-double") === "true",
  }))
  const dividers = memRects.length
    ? memRects.sort((a, b) => a.y - b.y)
    : [...raw.matchAll(/<line\b[^>]*y1="(\d+(?:\.\d+)?)"[^>]*y2="(\d+(?:\.\d+)?)"[^>]*>/g)]
        .filter((m) => Math.abs(Number(m[1]) - Number(m[2])) < 1)
        .map((m) => ({ y: Number(m[1]), isDouble: false }))
        .sort((a, b) => a.y - b.y)
  // Collapse double-line nuclear envelope dividers (< 10 px apart) into one logical boundary
  const logicalDividers = []
  for (const d of dividers) {
    const prev = logicalDividers[logicalDividers.length - 1]
    if (!prev || d.y - prev.y > 10) {
      logicalDividers.push({ ...d })
    } else {
      prev.y = (prev.y + d.y) / 2
      prev.isDouble = true
    }
  }

  // Check duplicate stacked compartment labels (same text < 60px apart with no divider;
  // paired start/end labels bracketing a wide compartment band are intentional).
  const sortedComps = [...compLabels].sort((a, b) => a.rawY - b.rawY)
  for (let i = 0; i < sortedComps.length - 1; i++) {
    const a = sortedComps[i]
    const b = sortedComps[i + 1]
    const hasDividerBetween = logicalDividers.some((d) => d.y > a.rawY && d.y < b.rawY)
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
  // Enforce paired, x-aligned, vertically symmetric compartment labels around every membrane divider
  for (const d of logicalDividers) {
    const dy = d.y
    const above = compLabels
      .filter((c) => c.rawY < dy && dy - c.rawY < 32)
      .sort((a, b) => b.rawY - a.rawY)[0]
    const below = compLabels
      .filter((c) => c.rawY > dy && c.rawY - dy < 32)
      .sort((a, b) => a.rawY - b.rawY)[0]
    if (compLabels.length && (!above || !below)) {
      errors.push(
        `Divider at y=${dy} missing paired compartment label (${above ? "" : "above"}${!above && !below ? " & " : ""}${below ? "" : "below"})`,
      )
    } else if (above && below) {
      const sameAnchor =
        above.anchor === below.anchor &&
        (above.anchor === "end"
          ? Math.abs(above.x + above.w - (below.x + below.w)) <= 2
          : above.anchor === "middle"
            ? Math.abs(above.x + above.w / 2 - (below.x + below.w / 2)) <= 2
            : Math.abs(above.x - below.x) <= 2)
      if (!sameAnchor) {
        errors.push(
          `Divider at y=${dy} compartment labels misaligned horizontally (${above.text} x=${above.x} vs ${below.text} x=${below.x})`,
        )
      }
      const halfThick = d.isDouble ? 5 : 2
      const gapAbove = dy - halfThick - above.rawY
      const gapBelow = below.rawY - PATHWAY_TYPE_SCALE.compCapHeight - (dy + halfThick)
      if (gapAbove < 4.5 || gapBelow < 4.5 || Math.abs(gapAbove - gapBelow) > 2.5) {
        errors.push(
          `Divider at y=${dy} compartment labels asymmetric/tight (gapAbove=${gapAbove.toFixed(1)}, gapBelow=${gapBelow.toFixed(1)})`,
        )
      }
    }
  }

  // Enforce uniform horizontal alignment across ALL compartment divider labels on the map
  if (compLabels.length > 1) {
    const refEdge = (c) =>
      c.anchor === "end" ? c.x + c.w : c.anchor === "middle" ? c.x + c.w / 2 : c.x
    const ref = compLabels[0]
    const rx = refEdge(ref)
    for (const c of compLabels.slice(1)) {
      const cx = refEdge(c)
      if (c.anchor !== ref.anchor || Math.abs(cx - rx) > 2) {
        errors.push(
          `Non-uniform compartment label alignment ("${c.text}" ${c.anchor}@${cx.toFixed(0)} vs "${ref.text}" ${ref.anchor}@${rx.toFixed(0)})`,
        )
      }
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
    const kind = attr(open, "data-kind")
    const tip = attr(open, "data-tip")
    if (!tip || tip.length < 12) errors.push(`Edge ${from}->${to}: missing or short data-tip`)
    const pathTag = (body.match(/<path class="im-edge-path"[^>]*>/i) || [""])[0]
    const d = attr(pathTag, "d")
    const stroke = attr(pathTag, "stroke").toLowerCase()
    const dashed = Boolean(attr(pathTag, "stroke-dasharray"))
    const { pts, segs } = flattenPath(d)
    const bends = countBends(d)
    edges.push({ id: `${from}->${to}`, from, to, kind, stroke, dashed, tip, d, pts, segs, bends })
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
          errors.push(`Edge ${e.id} crosses/crowds gene caption ${gl.id}`)
          break
        }
      }
      for (const lb of labelBoxes) {
        if (segHitsRect(seg[0], seg[1], seg[2], seg[3], lb)) {
          const isComp = lb.cls.includes("im-comp-label")
          const horizRun = Math.abs(seg[3] - seg[1]) < 4
          const ovLen = segOverlapLen(seg[0], seg[1], seg[2], seg[3], lb)
          if (isComp && ((horizRun && ovLen >= 14) || ovLen >= 22)) {
            errors.push(
              `Edge ${e.id} runs across/obscures compartment label "${lb.text}" (${ovLen.toFixed(0)}px)`,
            )
          } else {
            warnings.push(`Edge ${e.id} overlaps label "${lb.text}"`)
          }
          break
        }
      }
    }
    // Check unnecessary extra membrane crossings and wrong-side exits
    const srcNode = nodeById.get(e.from)
    const dstNode = nodeById.get(e.to)
    if (srcNode && dstNode && e.pts.length >= 2) {
      if (logicalDividers.length) {
        const srcBand = logicalDividers.filter((d) => srcNode.y + srcNode.h / 2 > d.y).length
        const dstBand = logicalDividers.filter((d) => dstNode.y + dstNode.h / 2 > d.y).length
        const expected = Math.abs(srcBand - dstBand)
        let memCross = 0
        for (const seg of e.segs) {
          for (const d of logicalDividers) {
            if ((seg[1] < d.y && seg[3] > d.y) || (seg[1] > d.y && seg[3] < d.y)) memCross++
          }
        }
        if (memCross > expected) {
          warnings.push(`Edge ${e.id} crosses membranes ${memCross}x (expected ${expected})`)
        }
      }
      const s0 = e.pts[0]
      const s1 = e.pts[1]
      const sdx = s1[0] - s0[0]
      const sdy = s1[1] - s0[1]
      if (Math.abs(sdx) >= Math.abs(sdy)) {
        if (sdx < -4 && dstNode.x > srcNode.x + srcNode.w + 10) {
          warnings.push(`Edge ${e.id} exits left toward a target fully to its right`)
        } else if (sdx > 4 && dstNode.x + dstNode.w < srcNode.x - 10) {
          warnings.push(`Edge ${e.id} exits right toward a target fully to its left`)
        }
      } else {
        if (sdy < -4 && dstNode.y > srcNode.y + srcNode.h + 10) {
          warnings.push(`Edge ${e.id} exits top toward a target fully below`)
        } else if (sdy > 4 && dstNode.y + dstNode.h < srcNode.y - 10) {
          warnings.push(`Edge ${e.id} exits bottom toward a target fully above`)
        }
      }
    }
    // Arrowhead / T-bar marker box MUST sit in open air — never masked behind any label or gene caption.
    if (e.pts.length >= 2) {
      const tip = e.pts[e.pts.length - 1]
      const mBox = { x: tip[0] - 3.5, y: tip[1] - 3.5, w: 7, h: 7 }
      for (const lb of labelBoxes) {
        if (
          mBox.x < lb.x + lb.w &&
          mBox.x + mBox.w > lb.x &&
          mBox.y < lb.y + lb.h &&
          mBox.y + mBox.h > lb.y
        ) {
          errors.push(`Marker-end of ${e.id} hidden/masked behind label "${lb.text}"`)
          break
        }
      }
      for (const gl of geneLabelBoxes) {
        if (
          mBox.x < gl.x + gl.w &&
          mBox.x + mBox.w > gl.x &&
          mBox.y < gl.y + gl.h &&
          mBox.y + mBox.h > gl.y
        ) {
          errors.push(`Marker-end of ${e.id} overlaps gene caption ${gl.id}`)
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
    if (hasSWobble(parseCorners(e.d))) {
      warnings.push(`Edge ${e.id} contains a short S-wobble (<68px opposite turns)`)
    }
  }

  // Parse macro faction columns from the background layer for detour / enemy-space
  // and polarity checks (using macro columns rather than sub-territory wash tints so
  // nested washes like Vesicle polarity inside RESTRAINT & NEPHRON stay in one faction).
  const bgLayer = (raw.match(/<g class="im-bg-layer">([\s\S]*?)<\/g>/i) || [])[1] || ""
  const colLabelBoxes = labelBoxes.filter((lb) => lb.cls.includes("im-col-label"))
  const SHARED_COL_RE = /\b(?:shared|supply|neutral|bridge|hub|cofactor)\b/i
  const macroCols = [
    ...bgLayer.matchAll(
      /<rect\b[^>]*x="([-\d.]+)"[^>]*y="([-\d.]+)"[^>]*width="([-\d.]+)"[^>]*height="([-\d.]+)"/gi,
    ),
  ].map((m, idx) => {
    const x = Number(m[1])
    const y = Number(m[2])
    const w = Number(m[3])
    const h = Number(m[4])
    const lbl = colLabelBoxes.find((lb) => {
      const cx = lb.x + lb.w / 2
      return cx >= x && cx <= x + w
    })
    const labelText = lbl?.text || ""
    return { idx, x, y, w, h, label: labelText, isShared: SHARED_COL_RE.test(labelText) }
  })
  const colOfPoint = (px, py) =>
    macroCols.findIndex((c) => px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h)

  // Check semantic faction misfit:
  //   1. Legacy check: driven exclusively from another faction and only inhibits its own.
  //   2. Polarity check (macro-column level, skipping shared/neutral center columns):
  //      same-faction gene activations and cross-faction gene inhibitions support a
  //      node's column assignment; cross-faction activations and same-faction inhibitions
  //      contradict it (catches cases like PARP1 sitting in DAMAGE ARREST or EIF4EBP1
  //      sitting in PROLIFERATION DRIVE).
  for (const n of nodes) {
    if (n.kind !== "gene") continue
    const nColIdx = colOfPoint(n.x + n.w / 2, n.y + n.h / 2)
    const nCol = nColIdx >= 0 ? macroCols[nColIdx] : null
    if (!nCol || nCol.isShared) continue
    const inc = edges.filter((e) => e.to === n.id)
    const out = edges.filter((e) => e.from === n.id)
    const inFromSame = inc.filter((e) => {
      const fn = nodeById.get(e.from)
      return fn && colOfPoint(fn.x + fn.w / 2, fn.y + fn.h / 2) === nColIdx
    })
    const inFromOther = inc.filter((e) => {
      const fn = nodeById.get(e.from)
      if (!fn || fn.kind !== "gene") return false
      const fi = colOfPoint(fn.x + fn.w / 2, fn.y + fn.h / 2)
      return fi >= 0 && fi !== nColIdx && !macroCols[fi].isShared
    })
    const outSame = out.filter((e) => {
      const tn = nodeById.get(e.to)
      return tn && tn.kind === "gene" && colOfPoint(tn.x + tn.w / 2, tn.y + tn.h / 2) === nColIdx
    })
    if (inFromOther.length > 0 && inFromSame.length === 0 && outSame.length > 0) {
      const allOutSameInhib = outSame.every((e) => e.kind === "inhibit")
      if (allOutSameInhib) {
        warnings.push(
          `Gene ${n.id} sits in faction "${nCol.label}" but is driven from another faction and only inhibits its own`,
        )
      }
    }
    let support = 0
    let contra = 0
    const contraLabels = []
    for (const e of [...inc, ...out]) {
      const otherId = e.from === n.id ? e.to : e.from
      const other = nodeById.get(otherId)
      if (!other || other.kind !== "gene") continue
      const oi = colOfPoint(other.x + other.w / 2, other.y + other.h / 2)
      if (oi < 0 || macroCols[oi].isShared) continue
      const sameFaction = oi === nColIdx
      const isInhib = e.kind === "inhibit"
      if ((sameFaction && !isInhib) || (!sameFaction && isInhib)) support++
      else {
        contra++
        contraLabels.push(`${e.from}${isInhib ? "-|" : "->"}${e.to}`)
      }
    }
    // Induced negative-feedback self-brakes (e.g., SMAD6 induced by same-column
    // Pattern genes and solely inhibiting same-column partners) are real biology,
    // not misplaced opposing-faction genes. Keep them advisory (WARN), not ERROR.
    const inducedSameColIn = inc.some((e) => {
      if (e.kind === "inhibit") return false
      const fn = nodeById.get(e.from)
      if (!fn || fn.kind === "gene") return false
      return colOfPoint(fn.x + fn.w / 2, fn.y + fn.h / 2) === nColIdx
    })
    const allContraAreOutgoingSameInhib =
      contra > 0 &&
      [...inc, ...out].every((e) => {
        const otherId = e.from === n.id ? e.to : e.from
        const other = nodeById.get(otherId)
        if (!other || other.kind !== "gene") return true
        const oi = colOfPoint(other.x + other.w / 2, other.y + other.h / 2)
        if (oi < 0 || macroCols[oi].isShared) return true
        const isContra = (oi === nColIdx) === (e.kind === "inhibit")
        return !isContra || (e.from === n.id && e.kind === "inhibit" && oi === nColIdx)
      })
    const isInducedSelfBrake = inducedSameColIn && allContraAreOutgoingSameInhib
    if (contra >= 2 && support === 0 && !isInducedSelfBrake) {
      errors.push(
        `Gene ${n.id} sits in the wrong faction ("${nCol.label}"): ${contra} contradicting gene edge(s) and 0 supporting (${contraLabels.join(", ")})`,
      )
    } else if (contra > support) {
      warnings.push(
        `Gene ${n.id} faction "${nCol.label}" looks inverted (${contra} contradicting vs ${support} supporting${isInducedSelfBrake ? "; induced negative-feedback brake" : ""}: ${contraLabels.join(", ")})`,
      )
    }
  }

  // Check singleton sub-territories (boxes wrapping 0-1 genes, especially paired with concept pills)
  const terrLabelById = new Map()
  for (const m of raw.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const open = `<text${m[1]}>`
    if (!attr(open, "class").includes("im-terr-label")) continue
    const tid = attr(open, "data-terr-id")
    if (tid) terrLabelById.set(tid, unesc(m[2].replace(/<[^>]+>/g, "").trim()))
  }
  const terrRects = []
  for (const m of raw.matchAll(/<rect\b([^>]*)>/g)) {
    const open = `<rect${m[1]}>`
    if (!attr(open, "class").includes("im-terr-rect")) continue
    terrRects.push({
      id: attr(open, "data-terr-id"),
      x: Number(attr(open, "x")),
      y: Number(attr(open, "y")),
      w: Number(attr(open, "width")),
      h: Number(attr(open, "height")),
    })
  }
  for (const tr of terrRects) {
    const insideGenes = nodes.filter(
      (n) =>
        n.kind === "gene" &&
        n.x + n.w / 2 >= tr.x &&
        n.x + n.w / 2 <= tr.x + tr.w &&
        n.y + n.h / 2 >= tr.y &&
        n.y + n.h / 2 <= tr.y + tr.h,
    )
    if (insideGenes.length > 1) continue
    const insidePills = nodes.filter(
      (n) =>
        n.kind !== "gene" &&
        n.x + n.w / 2 >= tr.x &&
        n.x + n.w / 2 <= tr.x + tr.w &&
        n.y + n.h / 2 >= tr.y &&
        n.y + n.h / 2 <= tr.y + tr.h,
    )
    const label = terrLabelById.get(tr.id) || tr.id
    const detail = insideGenes.length === 1 ? `only gene ${insideGenes[0].id}` : `0 genes`
    const pillNote = insidePills.length
      ? ` alongside pill(s) [${insidePills.map((p) => p.label || p.id).join(", ")}] (synonym risk)`
      : ""
    warnings.push(
      `Sub-territory "${label}" wraps ${detail}${pillNote} — remove the box or group with partners under a real biological complex/pathway name`,
    )
  }

  // Check consistent solid (direct step) vs dashed (skipped intermediate step) line style.
  // Explicit TF -> [X genes] and [X genes] -> protein links are direct steps (keep SOLID);
  // TF -> protein shortcuts skipping the gene/mRNA step, or indirect feedback, use DASHED.
  const GENE_PILL_RE = /\bgenes?\b|\benhancer\b/i
  const isGenePill = (n) => n && n.kind !== "gene" && GENE_PILL_RE.test(n.label || n.id || "")
  const TX_EDGE_RE =
    /\b(?:transcribes?|transcribing|drives?\s+(?:canonical\s+\w+\s+)?transcription|induces?\s+(?:transcription|expression)|produces?\s+(?:the\s+)?\w+.*\btranscription|binds?\s+.*\benhancers?\s+to\s+activate\s+transcription|switches?\s+.*\bto\s+active\s+transcription)\b/i
  for (const e of edges) {
    const fn = nodeById.get(e.from)
    const tn = nodeById.get(e.to)
    const explicitGeneStep = isGenePill(fn) || isGenePill(tn)
    if (e.dashed && explicitGeneStep) {
      warnings.push(
        `Edge ${e.id} touches an explicit gene/enhancer pill but is drawn dashed — keep direct TF->gene-pill and gene-pill->protein steps solid`,
      )
    } else if (
      !e.dashed &&
      !explicitGeneStep &&
      e.kind === "activate" &&
      TX_EDGE_RE.test(e.tip || "")
    ) {
      warnings.push(
        `Edge ${e.id} skips the gene/mRNA step (transcription described directly onto a protein/outcome) but is drawn solid — use pattern="dashed"`,
      )
    }
  }

  // Check long backtracking detours and unnecessary traversal through unrelated faction columns.
  for (const e of edges) {
    const srcNode = nodeById.get(e.from)
    const dstNode = nodeById.get(e.to)
    if (!srcNode || !dstNode || !e.segs.length) continue
    const len = e.segs.reduce((sum, s) => sum + Math.hypot(s[2] - s[0], s[3] - s[1]), 0)
    const p0 = [e.segs[0][0], e.segs[0][1]]
    const p1 = [e.segs[e.segs.length - 1][2], e.segs[e.segs.length - 1][3]]
    const man = Math.abs(p1[0] - p0[0]) + Math.abs(p1[1] - p0[1])
    const minX = Math.min(p0[0], p1[0])
    const maxX = Math.max(p0[0], p1[0])
    let btX = 0
    for (const s of e.segs) {
      if (Math.abs(s[2] - s[0]) > Math.abs(s[3] - s[1])) {
        const s0 = Math.min(s[0], s[2])
        const s1 = Math.max(s[0], s[2])
        const inside = Math.max(0, Math.min(s1, maxX) - Math.max(s0, minX))
        btX += Math.max(0, Math.abs(s[2] - s[0]) - inside)
      }
    }
    const fc = colOfPoint(srcNode.x + srcNode.w / 2, srcNode.y + srcNode.h / 2)
    const tc = colOfPoint(dstNode.x + dstNode.w / 2, dstNode.y + dstNode.h / 2)
    let enemyVert = 0
    let enemyTot = 0
    for (const s of e.segs) {
      const mx = (s[0] + s[2]) / 2
      const my = (s[1] + s[3]) / 2
      const mc = colOfPoint(mx, my)
      if (mc >= 0 && mc !== fc && mc !== tc) {
        const sl = Math.hypot(s[2] - s[0], s[3] - s[1])
        enemyTot += sl
        if (Math.abs(s[3] - s[1]) > Math.abs(s[2] - s[0])) enemyVert += sl
      }
    }
    if (btX >= 250 && enemyTot >= 250) {
      errors.push(
        `Edge ${e.id} makes an egregious detour through unrelated faction space (${Math.round(btX)}px horizontal backtrack, ${Math.round(enemyTot)}px inside third-party column, ${(len / Math.max(1, man)).toFixed(2)}x Manhattan)`,
      )
    } else if ((man >= 200 && len / man > 1.5 && len - man > 250) || enemyVert >= 200) {
      warnings.push(
        `Edge ${e.id} takes a detour (${(len / Math.max(1, man)).toFixed(2)}x Manhattan, ${Math.round(btX)}px backtrack, ${Math.round(enemyVert)}px vertical inside third-party column)`,
      )
    }
  }

  // Check adjacent unblocked reciprocal pairs use anti-parallel straight arrows (never U-loops)
  const pairSeen = new Set()
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i]
      const b = edges[j]
      if (a.from !== b.to || a.to !== b.from) continue
      const pk = a.from < a.to ? `${a.from}|${a.to}` : `${a.to}|${a.from}`
      if (pairSeen.has(pk)) continue
      pairSeen.add(pk)
      const nA = nodeById.get(a.from)
      const nB = nodeById.get(a.to)
      if (!nA || !nB) continue
      const hAligned = Math.abs(nA.y + nA.h / 2 - (nB.y + nB.h / 2)) < 4
      const vAligned = Math.abs(nA.x + nA.w / 2 - (nB.x + nB.w / 2)) < 4
      if (!hAligned && !vAligned) continue
      const x1 = Math.min(nA.x + nA.w / 2, nB.x + nB.w / 2)
      const x2 = Math.max(nA.x + nA.w / 2, nB.x + nB.w / 2)
      const y1 = Math.min(nA.y + nA.h / 2, nB.y + nB.h / 2)
      const y2 = Math.max(nA.y + nA.h / 2, nB.y + nB.h / 2)
      const blocked = nodes.some((o) => {
        if (o.id === nA.id || o.id === nB.id) return false
        return hAligned
          ? o.x + o.w > x1 && o.x < x2 && o.y < y2 + 4 && o.y + o.h > y1 - 4
          : o.y + o.h > y1 && o.y < y2 && o.x < x2 + 4 && o.x + o.w > x1 - 4
      })
      if (blocked) continue
      if (a.bends > 0 || b.bends > 0) {
        warnings.push(
          `Reciprocal pair ${a.from} <-> ${a.to} bends instead of two straight anti-parallel arrows (bends=${a.bends}/${b.bends})`,
        )
      }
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
    warnings.push(...findUnmotivatedGeneIntros(md, [...geneChapters.keys()]))
    warnings.push(...findPrematureZoneReveals(md, terrZones))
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
