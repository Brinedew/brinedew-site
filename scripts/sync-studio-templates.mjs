// Forward-only template sync: refreshes live gene envelopes and 960 px WebP
// previews from `quartz/static/iconoplasm/studio/templates/<id>.json` (the
// single source of truth). Never overwrites template JSONs from legacy
// `intro-maps/maps/*.svg` unless `--import-legacy-svgs` is passed explicitly.
//
// Usage:
//   node ./scripts/sync-studio-templates.mjs [--import-legacy-svgs] [--reroute]
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"
import { chromium } from "playwright-core"
import sharp from "sharp"
import {
  createDiagramDocument,
  normalizeGeneSymbol,
} from "../quartz/static/iconoplasm/diagram-document.js"
import {
  PATHWAY_TYPE_SCALE,
  routeStudioDocument,
} from "../quartz/static/iconoplasm/pathway-router.js"
import { buildIntroMapFromStudioDocument } from "./build-intro-map.mjs"
import {
  ICONOPLASM_BLOT_HEIGHT,
  ICONOPLASM_BLOT_WIDTH,
  iconoplasmBlotCdnUrl,
  iconoplasmBlotFilename,
  iconoplasmBlotFingerprint,
  iconoplasmBlotObjectKey,
} from "../quartz/static/iconoplasm/generated/blot-identity.js"
import { iconoplasmPublicationReader } from "../quartz/static/iconoplasm/publication-reader.js"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const MAPS_DIR = path.join(ROOT, "quartz", "static", "intro-maps", "maps")
const OUT_DIR = path.join(ROOT, "quartz", "static", "iconoplasm", "studio", "templates")
const API_ORIGIN = "https://iconoplasm.brinedew.bio"
const THUMB_WIDTH = 960

const INTRO_TEMPLATE_IDS = [
  "smad",
  "notch",
  "wnt",
  "mtor",
  "hedgehog",
  "dna-licensing",
  "g1s",
  "g2m",
  "anaphase",
  "nuclear-envelope",
  "ureteric-bud",
]

const CLASSIC_TEMPLATE_IDS = ["faction", "control-variable", "mechanism"]

function decodeXml(s) {
  return String(s || "")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
}

function parseAttrs(tag) {
  const attrs = {}
  for (const m of tag.matchAll(/([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*"([^"]*)"/g)) {
    attrs[m[1]] = decodeXml(m[2])
  }
  return attrs
}

function hexToRgb(hex) {
  const s = String(hex || "").trim()
  if (!/^#[0-9a-f]{6}$/i.test(s)) return null
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)]
}

function darkenHex(hex, factor = 0.72) {
  const rgb = hexToRgb(hex)
  if (!rgb) return "#334155"
  return (
    "#" +
    rgb
      .map((v) =>
        Math.max(0, Math.min(255, Math.round(v * factor)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  )
}

function textAlignFromAnchor(anchor) {
  if (anchor === "end") return "right"
  if (anchor === "middle") return "center"
  return "left"
}

function layerContent(svg, className) {
  const open = new RegExp(`<g\\s+class="${className}"[^>]*>`)
  const m = open.exec(svg)
  if (!m) return ""
  let depth = 1
  let i = m.index + m[0].length
  const start = i
  while (i < svg.length && depth > 0) {
    const nextOpen = svg.indexOf("<g", i)
    const nextClose = svg.indexOf("</g>", i)
    if (nextClose === -1) break
    if (nextOpen !== -1 && nextOpen < nextClose && /[\s>]/.test(svg[nextOpen + 2] || "")) {
      const selfEnd = svg.indexOf(">", nextOpen)
      if (selfEnd !== -1 && svg[selfEnd - 1] !== "/") depth += 1
      i = selfEnd === -1 ? nextOpen + 2 : selfEnd + 1
    } else {
      depth -= 1
      if (depth === 0) return svg.slice(start, nextClose)
      i = nextClose + 4
    }
  }
  return ""
}

function parseRectsAndLabels(groupXml) {
  const rects = [...groupXml.matchAll(/<rect\s+[^>]*?\/?>/g)].map((m) => {
    const a = parseAttrs(m[0])
    return {
      x: Number(a.x) || 0,
      y: Number(a.y) || 0,
      width: Number(a.width) || 0,
      height: Number(a.height) || 0,
      fill: /^#[0-9a-f]{6}$/i.test(a.fill || "") ? a.fill.toLowerCase() : "",
      label: "",
      color: "",
      label_align: "left",
      label_override: false,
    }
  })
  const texts = [...groupXml.matchAll(/<text\s+([^>]*?)>([\s\S]*?)<\/text>/g)].map((m) => {
    const a = parseAttrs(m[1])
    return {
      x: Number(a.x) || 0,
      y: Number(a.y) || 0,
      text: decodeXml(m[2].replace(/<[^>]+>/g, "")).trim(),
      fill: /^#[0-9a-f]{6}$/i.test(a.fill || "") ? a.fill.toLowerCase() : "",
      align: textAlignFromAnchor(a["text-anchor"]),
      override: a["data-label-override"] === "true",
    }
  })
  for (const t of texts) {
    // Match each text label to the smallest containing rect.
    let best = null
    let bestArea = Infinity
    for (const r of rects) {
      if (
        t.x >= r.x - 4 &&
        t.x <= r.x + r.width + 4 &&
        t.y >= r.y - 4 &&
        t.y <= r.y + r.height + 4
      ) {
        const area = r.width * r.height
        if (area < bestArea) {
          bestArea = area
          best = r
        }
      }
    }
    if (best && !best.label) {
      best.label = t.text
      best.color = t.fill
      best.label_align = t.align
      best.label_override = t.override
    }
  }
  return rects
}

function parseDividers(groupXml, compLabels) {
  const lines = [...groupXml.matchAll(/<line\s+[^>]*?\/?>/g)]
    .map((m) => {
      const a = parseAttrs(m[0])
      return {
        x1: Number(a.x1) || 0,
        x2: Number(a.x2) || 0,
        y: Number(a.y1) || 0,
        stroke: /^#[0-9a-f]{6}$/i.test(a.stroke || "") ? a.stroke.toLowerCase() : "#cbd5e1",
      }
    })
    .sort((a, b) => a.y - b.y)
  const clusters = []
  for (const line of lines) {
    const last = clusters[clusters.length - 1]
    if (last && Math.abs(line.y - last.yMax) <= 12) {
      last.yMax = Math.max(last.yMax, line.y)
      last.x1 = Math.min(last.x1, line.x1)
      last.x2 = Math.max(last.x2, line.x2)
      last.count += 1
    } else {
      clusters.push({
        yMin: line.y,
        yMax: line.y,
        x1: line.x1,
        x2: line.x2,
        stroke: line.stroke,
        count: 1,
      })
    }
  }
  return clusters.map((c) => {
    const midY = (c.yMin + c.yMax) / 2
    const nearNuclear = compLabels.some(
      (l) => /nuclear|nucleus/i.test(l.text) && Math.abs(l.y - midY) < 40,
    )
    const isDouble = c.count >= 2 || nearNuclear
    const h = isDouble ? 18 : 8
    return {
      x: Math.round(c.x1),
      y: Math.round(midY - h / 2),
      width: Math.max(40, Math.round(c.x2 - c.x1)),
      height: h,
      color: c.stroke,
      label: nearNuclear ? "Nuclear envelope" : "Plasma membrane",
    }
  })
}

async function fetchGeneEnvelopes(symbols) {
  const unique = [...new Set(symbols.map((s) => normalizeGeneSymbol(s)).filter(Boolean))]
  const map = new Map()
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(12, unique.length) }, async () => {
      while (cursor < unique.length) {
        const idx = cursor++
        const sym = unique[idx]
        try {
          const geneObject = await iconoplasmPublicationReader.gene(sym)
          const portrait = geneObject?.portrait
          const sha = String(portrait?.asset_sha256 || "")
            .trim()
            .toLowerCase()
          if (portrait?.status !== "published" || !/^[a-f0-9]{64}$/.test(sha)) continue
          const fingerprint = iconoplasmBlotFingerprint(geneObject)
          const objectKey = iconoplasmBlotObjectKey(sym, fingerprint)
          map.set(sym, {
            type: "gene_blot",
            symbol: sym,
            width: ICONOPLASM_BLOT_WIDTH,
            height: ICONOPLASM_BLOT_HEIGHT,
            canonical_url: `${API_ORIGIN}/blot/${encodeURIComponent(sym)}.webp`,
            immutable_url: objectKey ? `${API_ORIGIN}/${objectKey}` : "",
            cdn_url: objectKey ? iconoplasmBlotCdnUrl(null, objectKey) : "",
            portrait_url: `https://img.brinedew.bio/portraits/v1/${sha.slice(0, 2)}/${sha}/small.webp`,
            info_url: `${API_ORIGIN}/api/public/v1/media/${encodeURIComponent(sym)}`,
            blot_fingerprint: fingerprint,
            filename: iconoplasmBlotFilename(sym),
            rights: "CC0 1.0 Universal",
            license_url: "https://creativecommons.org/publicdomain/zero/1.0/",
            usage_url: `${API_ORIGIN}/license`,
          })
        } catch {
          // Skip transient errors; SVG portrait_url fallback covers intro maps.
        }
      }
    }),
  )
  return map
}

function parseIntroSvgToDocument(id, svg, geneEnvelopes) {
  const rootTag = svg.match(/<svg[^>]*>/)?.[0] || ""
  const rootAttrs = parseAttrs(rootTag)
  const vb = (rootAttrs.viewBox || "0 0 1080 1360").split(/\s+/).map(Number)
  const width = Math.round(vb[2] || 1080)
  const height = Math.round(vb[3] || 1360)
  const title = rootAttrs["data-title"] || rootAttrs["aria-label"] || id

  const bgXml = layerContent(svg, "im-bg-layer")
  const terrXml = layerContent(svg, "im-terr-layer")
  const divXml = layerContent(svg, "im-divider-layer")
  const edgeXml = layerContent(svg, "im-edge-layer")
  const nodeXml = layerContent(svg, "im-node-layer")

  const bgCols = parseRectsAndLabels(bgXml)
  const terrs = parseRectsAndLabels(terrXml)

  const compLabels = [
    ...edgeXml.matchAll(/<text\s+([^>]*class="im-comp-label"[^>]*)>([\s\S]*?)<\/text>/g),
  ].map((m) => {
    const a = parseAttrs(m[1])
    return {
      x: Math.round(Number(a.x) || 24),
      y: Math.round(Number(a.y) || 24),
      text: decodeXml(m[2].replace(/<[^>]+>/g, "")).trim(),
      align: textAlignFromAnchor(a["text-anchor"]),
    }
  })

  const dividers = parseDividers(divXml, compLabels)

  const nodes = []
  let compIdx = 0
  for (const r of bgCols) {
    compIdx += 1
    nodes.push({
      id: `comp-col-${compIdx}`,
      type: "compartment",
      shape: "faction",
      label: r.label,
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
      color: r.color || darkenHex(r.fill, 0.55),
      fill: r.fill,
      label_align: r.label_align,
      label_override: Boolean(r.label_override || r.label_align !== "left"),
    })
  }
  for (const r of terrs) {
    compIdx += 1
    nodes.push({
      id: `comp-terr-${compIdx}`,
      type: "compartment",
      shape: "faction",
      label: r.label,
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
      color: r.color || darkenHex(r.fill, 0.55),
      fill: r.fill,
      label_align: r.label_align,
      label_override: Boolean(r.label_override || r.label_align !== "left"),
    })
  }
  for (const d of dividers) {
    compIdx += 1
    nodes.push({
      id: `comp-div-${compIdx}`,
      type: "compartment",
      shape: "membrane",
      label: d.label,
      x: d.x,
      y: d.y,
      width: d.width,
      height: d.height,
      color: d.color,
    })
  }
  compLabels.forEach((l, idx) => {
    nodes.push({
      id: `text-comp-${idx + 1}`,
      type: "text",
      text: l.text,
      x: Math.max(0, l.align === "right" ? l.x - 180 : l.x),
      y: Math.max(0, l.y - 11),
      width: 220,
      height: 24,
      font_size: 11,
      bold: true,
      align: l.align,
      color: "#64748b",
      fill: "none",
    })
  })

  // Parse gene and concept nodes using balanced-ish chunk split on im-node openings.
  const idMap = new Map()
  const nodeBlocks = nodeXml
    .split(/(?=<g\s+class="im-node"\s)/g)
    .filter((s) => s.includes('class="im-node"'))
  for (const block of nodeBlocks) {
    const open = block.match(/<g\s+class="im-node"[^>]*>/)?.[0] || ""
    const a = parseAttrs(open)
    const rawId = a["data-id"] || ""
    const kind = a["data-kind"] || "gene"
    const label = a["data-label"] || rawId
    const step = Number(a["data-chapter"] || 0) || 0
    const note = a["data-tip"] || ""
    if (kind === "gene") {
      const sym = normalizeGeneSymbol(rawId)
      const imgTag = block.match(/<image\s+[^>]*?\/?>/)?.[0] || ""
      const ia = parseAttrs(imgTag)
      const svgPortrait = ia.href || ia["xlink:href"] || ""
      const env = geneEnvelopes.get(sym) || {}
      const nodeId = `gene-${sym.toLowerCase()}`
      idMap.set(rawId, nodeId)
      nodes.push({
        id: nodeId,
        type: "gene",
        symbol: sym,
        label,
        x: Math.round(Number(ia.x) || 0),
        y: Math.round(Number(ia.y) || 0),
        width: Math.round(Number(ia.width) || 102),
        step,
        note,
        asset: {
          ...env,
          type: "gene_blot",
          symbol: sym,
          portrait_url: svgPortrait || env.portrait_url || "",
          width: env.width || 768,
          height: env.height || 1024,
        },
      })
    } else {
      const rectTag = block.match(/<rect\s+[^>]*?\/?>/)?.[0] || ""
      const ra = parseAttrs(rectTag)
      const textTag = block.match(/<text\s+[^>]*>/)?.[0] || ""
      const ta = parseAttrs(textTag)
      const fill = /^#[0-9a-f]{6}$/i.test(ra.fill || "") ? ra.fill.toLowerCase() : "#eef2f7"
      const stroke = /^#[0-9a-f]{6}$/i.test(ta.fill || "")
        ? ta.fill.toLowerCase()
        : darkenHex(fill, 0.5)
      const safeConceptId = rawId.replace(/[^a-zA-Z0-9_-]/g, "-")
      const nodeId = `molecule-${safeConceptId}`
      idMap.set(rawId, nodeId)
      nodes.push({
        id: nodeId,
        type: "molecule",
        label,
        x: Math.round(Number(ra.x) || 0),
        y: Math.round(Number(ra.y) || 0),
        width: Math.round(Number(ra.width) || 144),
        height: Math.round(Number(ra.height) || 38),
        font_size: 13,
        fill,
        color: stroke,
        step,
        note,
      })
    }
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  const detectSide = (pt, box) => {
    if (!pt || !box) return ""
    const w = Number(box.width) || 102
    const h = Number(box.height) || (box.type === "gene" ? Math.round((w * 4) / 3) : 38)
    const dL = Math.abs(pt[0] - box.x)
    const dR = Math.abs(pt[0] - (box.x + w))
    const dT = Math.abs(pt[1] - box.y)
    const dB = Math.abs(pt[1] - (box.y + h))
    const best = Math.min(dL, dR, dT, dB)
    if (best === dL) return "left"
    if (best === dR) return "right"
    if (best === dT) return "top"
    return "bottom"
  }
  const pathEndpoints = (d) => {
    const nums = [...String(d || "").matchAll(/([MLQ])\s*([-\d.,\s]+)/g)]
    if (!nums.length) return [null, null]
    const first = nums[0][2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    const lastCmd = nums[nums.length - 1]
    const lastNums = lastCmd[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    const last =
      lastCmd[1] === "Q"
        ? [lastNums[2], lastNums[3]]
        : [lastNums[lastNums.length - 2], lastNums[lastNums.length - 1]]
    return [first.slice(0, 2), last]
  }
  const edges = []
  const edgeBlocks = edgeXml
    .split(/(?=<g\s+class="im-edge"\s)/g)
    .filter((s) => s.includes('class="im-edge"'))
  edgeBlocks.forEach((block, idx) => {
    const open = block.match(/<g\s+class="im-edge"[^>]*>/)?.[0] || ""
    const a = parseAttrs(open)
    const fromId = idMap.get(a["data-from"])
    const toId = idMap.get(a["data-to"])
    if (!fromId || !toId || fromId === toId) return
    const pathTag = block.match(/<path\s+class="im-edge-path"[^>]*?\/?>/)?.[0] || ""
    const pa = parseAttrs(pathTag)
    const dashed = Boolean(pa["stroke-dasharray"])
    const color = /^#[0-9a-f]{6}$/i.test(pa.stroke || "") ? pa.stroke.toLowerCase() : ""
    const [pStart, pEnd] = pathEndpoints(pa.d)
    const source_side = detectSide(pStart, nodeById.get(fromId))
    const target_side = detectSide(pEnd, nodeById.get(toId))
    edges.push({
      id: `edge-${idx + 1}`,
      type: "relationship",
      from: fromId,
      to: toId,
      kind: a["data-kind"] === "inhibit" ? "inhibition" : "activation",
      pattern: dashed ? "dashed" : "",
      source_side,
      target_side,
      color,
      width: 1.8,
      jumps: "none",
      label: "",
      evidence: { reference: "", note: a["data-tip"] || "" },
    })
  })

  return createDiagramDocument({
    id,
    title,
    width,
    height,
    background: "white",
    node_style: "portrait",
    smart_route: true,
    lines: {
      routing: "orthogonal",
      source_side: "any",
      target_side: "any",
      spread: true,
      tbar: "square",
    },
    nodes,
    edges,
  })
}

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

function renderClassicPreviewSvg(doc, routeRes) {
  const bg = doc.background === "white" ? "#ffffff" : "#f7f1e8"
  const defs = []
  const markerColors = new Set(["#20120b", "#1b7269", "#a24834", "#0f766e", "#c25934", "#64748b"])
  for (const e of doc.edges) if (e.color) markerColors.add(e.color)
  for (const hex of markerColors) {
    const key = hex.slice(1)
    defs.push(
      `<marker id="arr-${key}" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="5.2" markerHeight="5.2" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="${hex}"/></marker>`,
      `<marker id="bar-${key}" viewBox="0 0 10 14" refX="5" refY="7" markerWidth="5.2" markerHeight="7.8" orient="auto"><line x1="5" y1="1.2" x2="5" y2="12.8" stroke="${hex}" stroke-width="2.4" stroke-linecap="round"/></marker>`,
    )
  }

  const out = []
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${doc.width} ${doc.height}" width="${doc.width}" height="${doc.height}" style="font-family:system-ui,-apple-system,sans-serif;background:${bg}">`,
    `<defs>${defs.join("")}</defs>`,
    `<rect width="${doc.width}" height="${doc.height}" fill="${bg}"/>`,
  )

  for (const n of doc.nodes) {
    if (n.type !== "compartment") continue
    if (n.shape === "faction") {
      const col = n.color || "#1b7269"
      const fill = n.fill || (col === "#a24834" ? "#fdf5f3" : "#f3faf8")
      const align = n.label_align || "left"
      const lx =
        align === "right" ? n.x + n.width - 16 : align === "center" ? n.x + n.width / 2 : n.x + 16
      const anchor = align === "right" ? "end" : align === "center" ? "middle" : "start"
      out.push(
        `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="12" fill="${fill}"/>`,
      )
      if (n.label) {
        out.push(
          `<text x="${lx}" y="${n.y + PATHWAY_TYPE_SCALE.colLabelY}" fill="${col}" font-size="${PATHWAY_TYPE_SCALE.colLabel}" font-weight="700" letter-spacing="0.08em" text-anchor="${anchor}">${esc(n.label.toUpperCase())}</text>`,
        )
      }
    } else if (n.shape === "membrane") {
      const x1 = Math.round(n.x)
      const x2 = Math.round(n.x + n.width)
      const midY = Math.round(n.y + n.height / 2)
      const isDouble = /nuclear/i.test(n.label || "")
      const stroke = n.color && n.color.toLowerCase() !== "#cbd5e1" ? n.color : "#94a3b8"
      const h = isDouble ? 12 : 8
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
      out.push(
        `<g data-membrane-y="${midY}" data-membrane-double="${isDouble}">${dots.join("")}</g>`,
      )
      void h
    } else if (n.shape === "nucleus") {
      out.push(
        `<ellipse cx="${n.x + n.width / 2}" cy="${n.y + n.height / 2}" rx="${n.width / 2}" ry="${n.height / 2}" fill="rgba(27,114,105,0.07)" stroke="rgba(27,114,105,0.5)" stroke-width="1.5"/>`,
        `<text x="${n.x + n.width / 2}" y="${n.y + n.height - 14}" fill="#1b7269" font-size="${PATHWAY_TYPE_SCALE.colLabel}" font-weight="700" text-anchor="middle">${esc((n.label || "NUCLEUS").toUpperCase())}</text>`,
      )
    }
  }

  for (const n of doc.nodes) {
    if (n.type !== "text") continue
    out.push(
      `<text x="${n.x}" y="${n.y + PATHWAY_TYPE_SCALE.compLabelY}" fill="${n.color || "#64748b"}" font-size="${Math.max(PATHWAY_TYPE_SCALE.compLabel, n.font_size || PATHWAY_TYPE_SCALE.compLabel)}" font-weight="${n.bold ? 700 : 400}" letter-spacing="0.08em">${esc(n.text)}</text>`,
    )
  }

  const edgeById = new Map(doc.edges.map((e) => [e.id, e]))
  for (const eid of routeRes.orderedEdgeIds) {
    const info = routeRes.byEdgeId.get(eid)
    const e = edgeById.get(eid)
    if (!info || !e) continue
    const stroke = e.color || (e.kind === "inhibition" ? "#a24834" : "#20120b")
    const key = markerColors.has(stroke) ? stroke.slice(1) : "20120b"
    const marker = e.kind === "inhibition" ? `url(#bar-${key})` : `url(#arr-${key})`
    const dash = info.dashed ? ' stroke-dasharray="5 4"' : ""
    for (const h of info.halos) {
      out.push(
        `<path d="${h.d}" fill="none" stroke="${h.stroke}" stroke-width="6" stroke-linecap="butt"/>`,
      )
    }
    out.push(
      `<path d="${info.d}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${dash} marker-end="${marker}"/>`,
    )
    if (e.label && info.pts && info.pts.length >= 2) {
      const mid = Math.floor(info.pts.length / 2)
      const [ax, ay] = info.pts[mid - 1]
      const [bx, by] = info.pts[mid]
      const lx = (ax + bx) / 2
      const ly = e.label_position === "below" ? (ay + by) / 2 + 16 : (ay + by) / 2 - 8
      out.push(
        `<text x="${lx}" y="${ly}" fill="${stroke}" font-size="${PATHWAY_TYPE_SCALE.edgeLabel}" font-weight="600" text-anchor="middle" stroke="#ffffff" stroke-width="5" paint-order="stroke">${esc(e.label)}</text>`,
      )
    }
  }

  // Molecule pills
  for (const n of doc.nodes) {
    if (n.type !== "molecule") continue
    const fill = n.fill || "#eef2f7"
    const col = n.color || "#334155"
    out.push(
      `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="${Math.min(18, n.height / 2)}" fill="${fill}"/>`,
      `<text x="${n.x + n.width / 2}" y="${n.y + n.height / 2 + PATHWAY_TYPE_SCALE.conceptLabelOffsetY}" fill="${col}" font-size="${Math.max(PATHWAY_TYPE_SCALE.conceptLabel, n.font_size || PATHWAY_TYPE_SCALE.conceptLabel)}" font-weight="700" text-anchor="middle">${esc(n.label)}</text>`,
    )
  }

  // Gauge preview for control-variable chart
  for (const n of doc.nodes) {
    if (n.type !== "gauge") continue
    const cx = n.x + n.width / 2
    const cy = n.y + 82
    const r = 64
    let ticks = ""
    for (let i = 0; i < 31; i++) {
      const t = i / 30
      const ang = ((210 - 240 * t) * Math.PI) / 180
      const inner = r - (5 + 14 * t)
      ticks += `<line x1="${(cx + Math.cos(ang) * r).toFixed(1)}" y1="${(cy - Math.sin(ang) * r).toFixed(1)}" x2="${(cx + Math.cos(ang) * inner).toFixed(1)}" y2="${(cy - Math.sin(ang) * inner).toFixed(1)}" stroke="#20120b" stroke-width="${(1.1 + t * 1.4).toFixed(2)}" stroke-linecap="round"/>`
    }
    out.push(
      `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="12" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2"/>`,
      ticks,
      `<line x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - 38}" stroke="#20120b" stroke-width="2.6" stroke-linecap="round"/>`,
      `<circle cx="${cx}" cy="${cy}" r="5" fill="#ffffff" stroke="#20120b" stroke-width="2"/>`,
      `<text x="${cx - 56}" y="${cy + 48}" fill="#64748b" font-size="${PATHWAY_TYPE_SCALE.gaugeTickLabel}" font-weight="700" text-anchor="middle">${esc(n.low_label || "LOW")}</text>`,
      `<text x="${cx + 56}" y="${cy + 48}" fill="#64748b" font-size="${PATHWAY_TYPE_SCALE.gaugeTickLabel}" font-weight="700" text-anchor="middle">${esc(n.high_label || "HIGH")}</text>`,
      `<text x="${cx}" y="${n.y + n.height - 14}" fill="#20120b" font-size="${PATHWAY_TYPE_SCALE.gaugeLabel}" font-weight="700" text-anchor="middle">${esc(n.label)}</text>`,
    )
  }

  for (const n of doc.nodes) {
    if (n.type !== "gene") continue
    const imgUrl = n.asset?.portrait_url || n.asset?.cdn_url || ""
    out.push(
      `<clipPath id="clip-${esc(n.id)}"><rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="4"/></clipPath>`,
      `<image href="${esc(imgUrl)}" x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" preserveAspectRatio="xMidYMid meet" clip-path="url(#clip-${esc(n.id)})"/>`,
      `<text x="${n.x + n.width / 2}" y="${n.y + n.height + PATHWAY_TYPE_SCALE.geneLabelOffsetY}" fill="#0f172a" font-size="${PATHWAY_TYPE_SCALE.geneLabel}" font-weight="800" text-anchor="middle">${esc(n.symbol)}</text>`,
    )
  }

  out.push("</svg>")
  return out.join("\n")
}

async function renderSvgToWebp(page, svgText, viewW, viewH, outPath) {
  const scale = THUMB_WIDTH / viewW
  const targetH = Math.round(viewH * scale)
  await page.setViewportSize({ width: THUMB_WIDTH, height: Math.max(200, targetH) })
  await page.setContent(
    `<!doctype html><html><head><style>
      html,body{margin:0;padding:0;background:#fff;overflow:hidden}
      svg{display:block;width:${THUMB_WIDTH}px;height:${targetH}px}
      .im-col-label{font:800 ${PATHWAY_TYPE_SCALE.colLabel}px system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase}
      .im-comp-label{font:700 ${PATHWAY_TYPE_SCALE.compLabel}px system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;fill:#64748b}
      .im-terr-label{font:700 ${PATHWAY_TYPE_SCALE.terrLabel}px system-ui,sans-serif}
      .im-gene-label{font:800 ${PATHWAY_TYPE_SCALE.geneLabel}px system-ui,sans-serif;fill:#0f172a;text-anchor:middle}
      .im-concept-label{font:700 ${PATHWAY_TYPE_SCALE.conceptLabel}px system-ui,sans-serif;text-anchor:middle}
      .im-edge-hit,.im-hgnc-box{display:none}
      .im-edge-path{fill:none;opacity:.92;stroke-linecap:round;stroke-linejoin:round}
      .im-edge-halo{fill:none}
    </style></head><body>${svgText}</body></html>`,
    { waitUntil: "networkidle" },
  )
  await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll("image")]
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise((resolve) => {
            const href = img.getAttribute("href") || img.getAttribute("xlink:href")
            if (!href) return resolve()
            const probe = new Image()
            probe.onload = () => resolve()
            probe.onerror = () => resolve()
            probe.src = href
          }),
      ),
    )
    await document.fonts.ready
  })
  const pngBuf = await page.screenshot({ type: "png", fullPage: false })
  await sharp(pngBuf).webp({ quality: 86 }).toFile(outPath)
}

async function main() {
  const argv = process.argv.slice(2)
  const importLegacySvgs = argv.includes("--import-legacy-svgs")
  const reroute = argv.includes("--reroute")
  fs.mkdirSync(OUT_DIR, { recursive: true })

  // 1. Collect all gene symbols across all 12 templates.
  const introSvgs = new Map()
  const existingIntroDocs = new Map()
  const allSymbols = []
  for (const id of INTRO_TEMPLATE_IDS) {
    const jsonPath = path.join(OUT_DIR, `${id}.json`)
    if (!importLegacySvgs && fs.existsSync(jsonPath)) {
      const doc = createDiagramDocument(JSON.parse(fs.readFileSync(jsonPath, "utf8")))
      existingIntroDocs.set(id, doc)
      for (const n of doc.nodes) if (n.type === "gene") allSymbols.push(n.symbol || n.id)
    } else {
      const svg = fs.readFileSync(path.join(MAPS_DIR, `${id}.svg`), "utf8")
      introSvgs.set(id, svg)
      for (const m of svg.matchAll(/data-id="([^"]+)"\s+data-kind="gene"/g)) {
        allSymbols.push(m[1])
      }
    }
  }
  const existingClassicDocs = new Map()
  for (const id of CLASSIC_TEMPLATE_IDS) {
    const jsonPath = path.join(OUT_DIR, `${id}.json`)
    const doc = createDiagramDocument(JSON.parse(fs.readFileSync(jsonPath, "utf8")))
    existingClassicDocs.set(id, doc)
    for (const n of doc.nodes) if (n.type === "gene") allSymbols.push(n.symbol || n.id)
  }
  console.log(`Fetching Iconoplasm envelopes for ${new Set(allSymbols).size} unique genes…`)
  const envelopes = await fetchGeneEnvelopes(allSymbols)
  console.log(`Resolved ${envelopes.size} published gene envelopes.`)

  const libavoidMod = await import(
    pathToFileURL(path.join(ROOT, "node_modules", "libavoid-js", "dist", "index-node.mjs")).href
  )
  await libavoidMod.AvoidLib.load()
  const Avoid = libavoidMod.AvoidLib.getInstance()

  const browser = await chromium.launch({ channel: "chrome" })
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  try {
    // 2. Forward-only refresh of the 9 Intro templates (legacy SVG import only with --import-legacy-svgs).
    const portraitsMap = new Map()
    for (const [sym, env] of envelopes.entries()) {
      const url = env.portrait_url || env.cdn_url || env.canonical_url
      if (url) portraitsMap.set(sym, url)
    }
    const tmpSvgDir = path.join(OUT_DIR, ".tmp-render")
    fs.mkdirSync(tmpSvgDir, { recursive: true })
    try {
      for (const id of INTRO_TEMPLATE_IDS) {
        const jsonPath = path.join(OUT_DIR, `${id}.json`)
        let savedDoc
        let svg
        if (existingIntroDocs.has(id)) {
          const base = existingIntroDocs.get(id)
          const updatedNodes = base.nodes.map((n) => {
            if (n.type !== "gene") return n
            const env = envelopes.get(normalizeGeneSymbol(n.symbol || n.id))
            return env ? { ...n, asset: { ...n.asset, ...env } } : n
          })
          const doc = createDiagramDocument({ ...base, nodes: updatedNodes })
          const needsRoute =
            reroute ||
            doc.edges.some((e) => !e.manual_route && (!e.source_anchor || !e.target_anchor))
          if (needsRoute) {
            const routeRes = routeStudioDocument(doc, Avoid, "#ffffff")
            const nodeById = new Map(doc.nodes.map((n) => [n.id, n]))
            const enrichedEdges = doc.edges.map((e) => {
              const info = routeRes.byEdgeId.get(e.id)
              const fn = nodeById.get(e.from)
              const tn = nodeById.get(e.to)
              if (!info || !fn || !tn) return e
              return {
                ...e,
                source_anchor: {
                  dx: Math.round((info.p1.x - fn.x) * 10) / 10,
                  dy: Math.round((info.p1.y - fn.y) * 10) / 10,
                },
                target_anchor: {
                  dx: Math.round((info.p2.x - tn.x) * 10) / 10,
                  dy: Math.round((info.p2.y - tn.y) * 10) / 10,
                },
                vertices: info.vertices,
              }
            })
            savedDoc = createDiagramDocument({ ...doc, edges: enrichedEdges })
          } else {
            savedDoc = doc
          }
          fs.writeFileSync(jsonPath, JSON.stringify(savedDoc, null, 2) + "\n", "utf8")
          const rendered = await buildIntroMapFromStudioDocument(savedDoc, {
            outId: id,
            mapsDir: tmpSvgDir,
            portraitsMap,
            runLint: false,
          })
          svg = fs.readFileSync(rendered.outPath, "utf8")
        } else {
          svg = introSvgs.get(id)
          const doc = parseIntroSvgToDocument(id, svg, envelopes)
          const routeRes = routeStudioDocument(doc, Avoid, "#ffffff")
          const nodeById = new Map(doc.nodes.map((n) => [n.id, n]))
          const enrichedEdges = doc.edges.map((e) => {
            const info = routeRes.byEdgeId.get(e.id)
            const fn = nodeById.get(e.from)
            const tn = nodeById.get(e.to)
            if (!info || !fn || !tn) return e
            return {
              ...e,
              source_anchor: {
                dx: Math.round((info.p1.x - fn.x) * 10) / 10,
                dy: Math.round((info.p1.y - fn.y) * 10) / 10,
              },
              target_anchor: {
                dx: Math.round((info.p2.x - tn.x) * 10) / 10,
                dy: Math.round((info.p2.y - tn.y) * 10) / 10,
              },
              vertices: info.vertices,
            }
          })
          savedDoc = createDiagramDocument({ ...doc, edges: enrichedEdges })
          fs.writeFileSync(jsonPath, JSON.stringify(savedDoc, null, 2) + "\n", "utf8")
        }
        const vb = (
          svg.match(/viewBox="([^"]+)"/)?.[1] || `0 0 ${savedDoc.width} ${savedDoc.height}`
        )
          .split(/\s+/)
          .map(Number)
        const webpPath = path.join(OUT_DIR, `${id}.webp`)
        await renderSvgToWebp(page, svg, vb[2], vb[3], webpPath)
        console.log(
          `synced ${id}: ${savedDoc.nodes.length} nodes, ${savedDoc.edges.length} edges -> ${path.basename(webpPath)}`,
        )
      }
    } finally {
      fs.rmSync(tmpSvgDir, { recursive: true, force: true })
    }

    // 3. Forward-only refresh of the 3 classic templates directly from studio/templates/<id>.json.
    for (const id of CLASSIC_TEMPLATE_IDS) {
      const base = existingClassicDocs.get(id)
      const updatedNodes = base.nodes.map((n) => {
        if (n.type !== "gene") return n
        const env = envelopes.get(normalizeGeneSymbol(n.symbol || n.id))
        return env ? { ...n, asset: { ...n.asset, ...env } } : n
      })
      const doc = createDiagramDocument({ ...base, nodes: updatedNodes })
      const routeRes = routeStudioDocument(doc, Avoid, "#ffffff")
      const nodeById = new Map(doc.nodes.map((n) => [n.id, n]))
      const needsRoute =
        reroute || doc.edges.some((e) => !e.manual_route && (!e.source_anchor || !e.target_anchor))
      const enrichedEdges = needsRoute
        ? doc.edges.map((e) => {
            const info = routeRes.byEdgeId.get(e.id)
            const fn = nodeById.get(e.from)
            const tn = nodeById.get(e.to)
            if (!info || !fn || !tn) return e
            return {
              ...e,
              source_anchor: {
                dx: Math.round((info.p1.x - fn.x) * 10) / 10,
                dy: Math.round((info.p1.y - fn.y) * 10) / 10,
              },
              target_anchor: {
                dx: Math.round((info.p2.x - tn.x) * 10) / 10,
                dy: Math.round((info.p2.y - tn.y) * 10) / 10,
              },
              vertices: info.vertices,
            }
          })
        : doc.edges
      const savedDoc = createDiagramDocument({ ...doc, edges: enrichedEdges })
      const jsonPath = path.join(OUT_DIR, `${id}.json`)
      fs.writeFileSync(jsonPath, JSON.stringify(savedDoc, null, 2) + "\n", "utf8")
      const previewSvg = renderClassicPreviewSvg(savedDoc, routeRes)
      const webpPath = path.join(OUT_DIR, `${id}.webp`)
      await renderSvgToWebp(page, previewSvg, doc.width, doc.height, webpPath)
      console.log(
        `synced ${id}: ${doc.nodes.length} nodes, ${doc.edges.length} edges -> ${path.basename(webpPath)}`,
      )
    }
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
