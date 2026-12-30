// Thin SVG exporter for Iconoplasm Studio Faction charts.
// Consumes a standard Studio v5 diagram/workspace JSON (`diagram-document.js` /
// `quartz/static/iconoplasm/studio/templates/<id>.json`) and compiles it to an
// interactive `quartz/static/intro-maps/maps/<id>.svg` using the EXACT same
// browser-safe engine that powers Iconoplasm Studio:
//   - `layoutStudioLabels()`  (pathway-router.js — labels beat arrows; override lock)
//   - `routeStudioDocument()` (pathway-router.js — libavoid-js, 45° chamfers, fillets,
//                              crossing/wobble/bunching gates, wash-colored halos)
//   - `lintIntroMap()`        (scripts/lint-intro-map.mjs — SVG + wiki prose-sync audit)
//
// Usage:
//   node ./scripts/build-intro-map.mjs <studio-diagram.json> [--page <id>] [--id <out>] [--out-dir <dir>] [--no-lint] [--portraits <cache.json>]
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  HALO_PARAMS,
  PATHWAY_TYPE_SCALE,
  enclosingFaction,
  layoutStudioLabels,
  routeStudioDocument,
} from "../quartz/static/iconoplasm/pathway-router.js"
import { lintIntroMap, printLintReport } from "./lint-intro-map.mjs"
import { fetchPublishedSmallPortraits } from "./sync-intro-map-portraits.mjs"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const DEFAULT_MAPS_DIR = path.join(ROOT, "quartz", "static", "intro-maps", "maps")

const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

function hexToRgb(hex) {
  const s = String(hex || "").trim()
  if (!/^#[0-9a-f]{6}$/i.test(s)) return null
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)]
}

function mixWithWhite(hex, alpha = 0.08) {
  const rgb = hexToRgb(hex)
  if (!rgb) return "#f8fafc"
  const ch = (v) =>
    Math.round(v * alpha + 255 * (1 - alpha))
      .toString(16)
      .padStart(2, "0")
  return `#${ch(rgb[0])}${ch(rgb[1])}${ch(rgb[2])}`
}

function markerKey(hex) {
  return String(hex || "#64748b")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
}

export async function buildIntroMapFromStudioDocument(
  raw,
  { pageId = "", outId = "", mapsDir = DEFAULT_MAPS_DIR, portraitsMap = null, runLint = true } = {},
) {
  const baseDoc = Array.isArray(raw?.pages)
    ? raw.pages.find((p) => p.id === (pageId || raw.active)) || raw.pages[0]
    : raw
  if (!baseDoc || !Array.isArray(baseDoc.nodes) || !Array.isArray(baseDoc.edges)) {
    throw new TypeError("Input JSON is not a valid Studio v5 diagram document.")
  }

  const id = outId || baseDoc.id || "pathway"
  const width = Math.round(Number(baseDoc.width) || 1080)
  const height = Math.round(Number(baseDoc.height) || 1360)
  const title = baseDoc.title || id

  const { document: doc } = layoutStudioLabels(baseDoc)

  let portraits = portraitsMap
  if (!portraits) portraits = await fetchPublishedSmallPortraits()

  const genes = doc.nodes.filter((n) => n.type === "gene")
  for (const g of genes) {
    const sym = String(g.symbol || g.id).toUpperCase()
    if (!portraits.has(sym) && !g.asset?.portrait_url) {
      throw new Error(`Missing published Iconoplasm portrait for ${sym}`)
    }
  }

  const libavoidMod = await import(
    pathToFileURL(path.join(ROOT, "node_modules", "libavoid-js", "dist", "index-node.mjs")).href
  )
  const { AvoidLib } = libavoidMod
  await AvoidLib.load()
  const Avoid = AvoidLib.getInstance()

  const routeRes = routeStudioDocument(doc, Avoid, "#ffffff")

  const factions = doc.nodes.filter((n) => n.type === "compartment" && n.shape === "faction")
  const columns = factions.filter(
    (n) => String(n.id || "").startsWith("comp-col-") || Number(n.height) >= height * 0.65,
  )
  const colIds = new Set(columns.map((n) => n.id))
  const territories = factions.filter((n) => !colIds.has(n.id))
  const dividers = doc.nodes.filter((n) => n.type === "compartment" && n.shape === "membrane")
  const compHeaders = doc.nodes.filter(
    (n) =>
      n.type === "text" && n.text && String(n.text).trim() === String(n.text).trim().toUpperCase(),
  )
  const actors = doc.nodes.filter(
    (n) => n.type === "gene" || n.type === "molecule" || n.type === "gauge",
  )
  const actorById = new Map(actors.map((n) => [n.id, n]))
  const edgeById = new Map(doc.edges.map((e) => [e.id, e]))

  const maxChapter = Math.max(1, ...actors.map((n) => Number(n.step) || 1))
  const edgeColors = new Set()
  const edgeEls = routeRes.orderedEdgeIds.map((eid) => {
    const e = edgeById.get(eid)
    const info = routeRes.byEdgeId.get(eid)
    const src = actorById.get(e.from)
    const dst = actorById.get(e.to)
    const fromLabel = src?.symbol || e.from
    const toLabel = dst?.symbol || e.to
    const originFac = src?.type === "gene" ? enclosingFaction(src, factions) : null
    const stroke = String(e.color || originFac?.color || "#64748b").toLowerCase()
    edgeColors.add(stroke)
    const mk = markerKey(stroke)
    const isInhibit = e.kind === "inhibition" || e.kind === "repression"
    const kind = isInhibit ? "inhibit" : "activate"
    const marker = isInhibit ? `url(#im-bar-${mk})` : `url(#im-arr-${mk})`
    const dashAttr = info.dashed ? ` stroke-dasharray="5 4"` : ""
    const tip = e.evidence?.note || `${fromLabel} -> ${toLabel}`
    const halos = (info.halos || [])
      .map(
        (h) =>
          `<path class="im-edge-halo" d="${h.d}" stroke="${h.stroke}" stroke-width="${HALO_PARAMS.strokeWidth}" stroke-linecap="butt" fill="none" pointer-events="none"/>`,
      )
      .join("\n      ")
    return `    <g class="im-edge" data-from="${esc(fromLabel)}" data-to="${esc(toLabel)}" data-kind="${kind}" data-tip="${esc(tip)}">
      <path class="im-edge-hit" d="${info.d}" fill="none" stroke="transparent" stroke-width="18"/>
      ${halos ? `${halos}\n      ` : ""}<path class="im-edge-path" d="${info.d}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="butt" stroke-linejoin="round" opacity="0.9"${dashAttr} marker-end="${marker}"/>
    </g>`
  })

  const markerDefs = [...edgeColors]
    .sort()
    .map((stroke) => {
      const mk = markerKey(stroke)
      return `    <marker id="im-arr-${mk}" viewBox="0 0 10 10" refX="7.8" refY="5" markerWidth="4.8" markerHeight="4.8" orient="auto-start-reverse"><path d="M 0 1.2 L 9.0 5 L 0 8.8 z" fill="${stroke}"/></marker>
    <marker id="im-bar-${mk}" viewBox="0 0 10 14" refX="5" refY="7" markerWidth="5.0" markerHeight="7.6" orient="auto"><line x1="5" y1="1.2" x2="5" y2="12.8" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"/></marker>`
    })
    .join("\n")

  const clips = genes
    .map(
      (n, i) =>
        `    <clipPath id="im-clip-${i}"><rect x="${Number(n.x).toFixed(1)}" y="${Number(n.y).toFixed(1)}" width="${Number(n.width)}" height="${Number(n.height)}" rx="3"/></clipPath>`,
    )
    .join("\n")

  const anchorFor = (align) => (align === "right" ? "end" : align === "center" ? "middle" : "start")
  const flatEdgeSegs = []
  for (const eid of routeRes.orderedEdgeIds) {
    const info = routeRes.byEdgeId.get(eid)
    if (!info?.d) continue
    const pts = []
    let cx = 0
    let cy = 0
    for (const cm of String(info.d).matchAll(/([MLQ])\s*([-\d.,\s]+)/g)) {
      const nums = cm[2]
        .trim()
        .split(/[\s,]+/)
        .map(Number)
      if (cm[1] === "M") {
        cx = nums[0]
        cy = nums[1]
      } else if (cm[1] === "L") {
        pts.push([cx, cy, nums[0], nums[1]])
        cx = nums[0]
        cy = nums[1]
      } else if (cm[1] === "Q") {
        const [qx, qy, ex, ey] = nums
        pts.push([cx, cy, qx, qy], [qx, qy, ex, ey])
        cx = ex
        cy = ey
      }
    }
    flatEdgeSegs.push(...pts)
  }
  const labelHitsAnyEdge = (bx, by, bw, bh) => {
    const rx1 = bx - 3
    const ry1 = by - 3
    const rx2 = bx + bw + 3
    const ry2 = by + bh + 3
    for (const [x1, y1, x2, y2] of flatEdgeSegs) {
      let t0 = 0
      let t1 = 1
      const dx = x2 - x1
      const dy = y2 - y1
      let ok = true
      for (const [p, q] of [
        [-dx, x1 - rx1],
        [dx, rx2 - x1],
        [-dy, y1 - ry1],
        [dy, ry2 - y1],
      ]) {
        if (Math.abs(p) < 1e-9) {
          if (q < 0) {
            ok = false
            break
          }
        } else {
          const t = q / p
          if (p < 0) {
            if (t > t1) {
              ok = false
              break
            }
            if (t > t0) t0 = t
          } else {
            if (t < t0) {
              ok = false
              break
            }
            if (t < t1) t1 = t
          }
        }
      }
      if (ok && t0 <= t1) return true
    }
    return false
  }
  const strokeHaloAttr = (x, y, w, h, haloColor, sw = 4) =>
    labelHitsAnyEdge(x, y, w, h)
      ? ` stroke="${haloColor}" stroke-width="${sw}" stroke-linejoin="round" paint-order="stroke"`
      : ""

  const renderWash = (n, cls, rx, padX, labelY, extraAttrs = "") => {
    const stroke = n.color || "#64748b"
    const fill = n.fill || mixWithWhite(stroke, cls === "im-col-label" ? 0.06 : 0.12)
    const align = n.label_align || "left"
    const lx =
      align === "right"
        ? Number(n.x) + Number(n.width) - padX
        : align === "center"
          ? Number(n.x) + Number(n.width) / 2
          : Number(n.x) + padX
    const ly = Number(n.y) + labelY
    const fsPx = cls === "im-col-label" ? PATHWAY_TYPE_SCALE.colLabel : PATHWAY_TYPE_SCALE.terrLabel
    const lw = Math.max(24, String(n.label || "").length * (fsPx * 0.62))
    const bx = align === "right" ? lx - lw : align === "center" ? lx - lw / 2 : lx
    const rectCls = cls === "im-terr-label" ? ` class="im-terr-rect"` : ""
    return {
      rect: `    <rect${rectCls}${extraAttrs} x="${Math.round(n.x)}" y="${Math.round(n.y)}" width="${Math.round(n.width)}" height="${Math.round(n.height)}" rx="${rx}" fill="${fill}"/>`,
      label: n.label
        ? `    <text${extraAttrs}${n.label_override ? ' data-label-override="true"' : ""} x="${lx}" y="${ly}" class="${cls}" fill="${stroke}"${strokeHaloAttr(bx, ly - fsPx * 0.85, lw, fsPx, fill, 4)} text-anchor="${anchorFor(align)}">${esc(n.label)}</text>`
        : "",
    }
  }

  const colRendered = columns.map((c) =>
    renderWash(c, "im-col-label", 12, 14, PATHWAY_TYPE_SCALE.colLabelY),
  )
  const terrRendered = territories.map((t) => {
    const enclosed = actors.filter((a) => enclosingFaction(a, territories)?.id === t.id)
    const terrChapter =
      Number(t.step) ||
      (enclosed.length ? Math.min(...enclosed.map((a) => Number(a.step) || 1)) : 1)
    const attrs = ` data-terr-id="${esc(t.id)}" data-chapter="${terrChapter}"`
    return renderWash(t, "im-terr-label", 10, 12, PATHWAY_TYPE_SCALE.terrLabelY, attrs)
  })
  const bgEls = colRendered.map((r) => r.rect).join("\n")
  const terrEls = terrRendered.map((r) => r.rect).join("\n")
  const topLabelEls = [...colRendered.map((r) => r.label), ...terrRendered.map((r) => r.label)]
    .filter(Boolean)
    .join("\n")

  const dividerEls = dividers
    .map((d) => {
      const x1 = Math.round(d.x)
      const x2 = Math.round(Number(d.x) + Number(d.width))
      const midY = Math.round(Number(d.y) + Number(d.height) / 2)
      const stroke = d.color && d.color.toLowerCase() !== "#cbd5e1" ? d.color : "#94a3b8"
      const isDouble = Number(d.height) >= 18 || /nuclear/i.test(d.label || "")
      const step = 9
      const dots = []
      for (let cx = x1 + step / 2; cx < x2 - 2; cx += step) {
        if (isDouble) {
          dots.push(
            `<circle cx="${cx}" cy="${midY - 3.4}" r="1.65" fill="${stroke}"/>`,
            `<circle cx="${cx}" cy="${midY + 3.4}" r="1.65" fill="${stroke}"/>`,
          )
        } else {
          dots.push(`<circle cx="${cx}" cy="${midY}" r="1.9" fill="${stroke}"/>`)
        }
      }
      return `    <g class="im-membrane" data-membrane-y="${midY}" data-membrane-double="${isDouble}">${dots.join("")}</g>`
    })
    .join("\n")

  const compEls = compHeaders
    .map((h) => {
      const override = h.label_override ? ' data-label-override="true"' : ""
      const align = h.align || "left"
      const txt = String(h.text).trim()
      const lx =
        align === "right"
          ? Math.round(Number(h.x) + Number(h.width || 220))
          : align === "center"
            ? Math.round(Number(h.x) + Number(h.width || 220) / 2)
            : Math.round(Number(h.x))
      const ly = Math.round(Number(h.y) + PATHWAY_TYPE_SCALE.compLabelY)
      const lw = Math.max(
        24,
        txt.length * (PATHWAY_TYPE_SCALE.compLabel * 0.62 + PATHWAY_TYPE_SCALE.compLetterSpacing),
      )
      const bx = align === "right" ? lx - lw : align === "center" ? lx - lw / 2 : lx
      const probeNode = {
        x: bx,
        y: ly - PATHWAY_TYPE_SCALE.compCapHeight,
        width: lw,
        height: PATHWAY_TYPE_SCALE.compCapHeight,
      }
      const enc = enclosingFaction(probeNode, [...territories, ...columns])
      const haloFill = enc?.fill || (enc?.color ? mixWithWhite(enc.color, 0.06) : "#ffffff")
      return `    <text${override} x="${lx}" y="${ly}" class="im-comp-label"${strokeHaloAttr(bx, ly - PATHWAY_TYPE_SCALE.compCapHeight, lw, PATHWAY_TYPE_SCALE.compCapHeight, haloFill, 3.5)} text-anchor="${anchorFor(align)}">${esc(txt)}</text>`
    })
    .join("\n")

  let clipIdx = 0
  const nodeEls = actors
    .map((n) => {
      if (n.type === "gene") {
        const idx = clipIdx++
        const sym = n.symbol || n.id
        const href = portraits.get(sym.toUpperCase()) || n.asset?.portrait_url
        const cx = (Number(n.x) + Number(n.width) / 2).toFixed(1)
        const ly = (Number(n.y) + Number(n.height) + PATHWAY_TYPE_SCALE.geneLabelOffsetY).toFixed(1)
        const tone = enclosingFaction(n, factions)?.color || "#0f5e59"
        return `    <g class="im-node" data-id="${esc(sym)}" data-kind="gene" data-label="${esc(n.label || sym)}" data-tone-color="${tone}" data-chapter="${Number(n.step) || 1}" data-tip="${esc(n.note || sym)}">
      <g class="im-portrait-wrap">
        <image href="${href}" x="${Number(n.x).toFixed(1)}" y="${Number(n.y).toFixed(1)}" width="${Number(n.width)}" height="${Number(n.height)}" preserveAspectRatio="xMidYMid meet" clip-path="url(#im-clip-${idx})" data-gene="${esc(sym)}"/>
      </g>
      <text x="${cx}" y="${ly}" class="im-gene-label">${esc(n.label || sym)}</text>
    </g>`
      }
      const cx = (Number(n.x) + Number(n.width) / 2).toFixed(1)
      const cy = (
        Number(n.y) +
        Number(n.height) / 2 +
        PATHWAY_TYPE_SCALE.conceptLabelOffsetY
      ).toFixed(1)
      return `    <g class="im-node" data-id="${esc(n.id)}" data-kind="concept" data-label="${esc(n.label || n.id)}" data-chapter="${Number(n.step) || 1}" data-tip="${esc(n.note || n.label || n.id)}">
      <rect x="${Number(n.x).toFixed(1)}" y="${Number(n.y).toFixed(1)}" width="${Number(n.width)}" height="${Number(n.height)}" rx="${(Number(n.height) / 2).toFixed(1)}" fill="${n.fill || mixWithWhite(n.color || "#64748b", 0.14)}"/>
      <text x="${cx}" y="${cy}" class="im-concept-label" fill="${n.color || "#334155"}">${esc(n.label || n.id)}</text>
    </g>`
    })
    .join("\n")

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}" data-title="${esc(title)}" data-max-chapter="${maxChapter}">
  <style>
    text{font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
    .im-col-label{font-size:${PATHWAY_TYPE_SCALE.colLabel}px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}
    .im-comp-label{font-size:${PATHWAY_TYPE_SCALE.compLabel}px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;fill:#64748b}
    .im-terr-label{font-size:${PATHWAY_TYPE_SCALE.terrLabel}px;font-weight:700}
    .im-gene-label{font-size:${PATHWAY_TYPE_SCALE.geneLabel}px;font-weight:800;fill:#0f172a;text-anchor:middle}
    .im-concept-label{font-size:${PATHWAY_TYPE_SCALE.conceptLabel}px;font-weight:700;text-anchor:middle}
  </style>
  <defs>
${markerDefs}
${clips}
  </defs>
  <g class="im-bg-layer">
${bgEls}
  </g>
  <g class="im-terr-layer">
${terrEls}
  </g>
  <g class="im-divider-layer">
${dividerEls}
  </g>
  <g class="im-edge-layer">
${edgeEls.join("\n")}
  </g>
  <g class="im-label-layer">
${topLabelEls}
${compEls}
  </g>
  <g class="im-node-layer">
${nodeEls}
  </g>
</svg>
`

  fs.mkdirSync(mapsDir, { recursive: true })
  const outPath = path.join(mapsDir, `${id}.svg`)
  fs.writeFileSync(outPath, svg, "utf8")

  const lintResult = runLint ? lintIntroMap({ mapId: id, mapsDir }) : null
  return { outPath, nodes: actors.length, edges: doc.edges.length, lintResult }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  const noLint = argv.includes("--no-lint")
  const pIdx = argv.indexOf("--portraits")
  const pgIdx = argv.indexOf("--page")
  const idIdx = argv.indexOf("--id")
  const oIdx = argv.indexOf("--out-dir")
  let portraitsMap = null
  if (pIdx >= 0 && argv[pIdx + 1]) {
    portraitsMap = new Map(Object.entries(JSON.parse(fs.readFileSync(argv[pIdx + 1], "utf8"))))
  }
  const skip = new Set()
  for (const idx of [pIdx, pgIdx, idIdx, oIdx]) {
    if (idx >= 0) {
      skip.add(idx)
      skip.add(idx + 1)
    }
  }
  const specArg = argv.find((a, i) => !a.startsWith("--") && !skip.has(i))
  if (!specArg) {
    console.error(
      "Usage: node ./scripts/build-intro-map.mjs <studio-diagram.json> [--page <id>] [--id <out>] [--out-dir <dir>] [--no-lint] [--portraits cache.json]",
    )
    process.exit(1)
  }
  const raw = JSON.parse(fs.readFileSync(path.resolve(specArg), "utf8"))
  const result = await buildIntroMapFromStudioDocument(raw, {
    pageId: pgIdx >= 0 ? argv[pgIdx + 1] : "",
    outId: idIdx >= 0 ? argv[idIdx + 1] : "",
    mapsDir: oIdx >= 0 ? path.resolve(argv[oIdx + 1]) : DEFAULT_MAPS_DIR,
    portraitsMap,
    runLint: !noLint,
  })
  console.log(
    `build-intro-map: wrote ${result.outPath} (${result.nodes} nodes, ${result.edges} edges)`,
  )
  if (result.lintResult) {
    printLintReport([result.lintResult])
    if (result.lintResult.errors.length) process.exit(1)
  }
}
