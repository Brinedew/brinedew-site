// Reusable pathway SVG renderer for Iconoplasm Studio Faction charts.
// Accepts a standard Studio v5 diagram/workspace JSON (`diagram-document.js`)
// and compiles it to an optimized, label-aligned, smoothed, haloed SVG under
// `quartz/static/intro-maps/maps/<id>.svg` using:
//   1. Live Iconoplasm CDN portraits (`fetchPublishedSmallPortraits`)
//   2. Automatic non-colliding port assignment (avoiding gene captions)
//   3. `libavoid-js` orthogonal routing with all label boxes as obstacles
//   4. `scripts/layout-intro-map-labels.mjs` (labels take priority over arrows)
//   5. `scripts/smooth-intro-map-edges.mjs` (45° chamfers, fillets, crossing halos)
//   6. `scripts/lint-intro-map.mjs` (full geometry, color, and prose-sync audit)
//
// Usage:
//   node ./scripts/build-intro-map.mjs <studio-diagram.json> [--page <id>] [--no-lint] [--portraits <cache.json>]
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"
import { lintIntroMap, printLintReport } from "./lint-intro-map.mjs"
import { fetchPublishedSmallPortraits } from "./sync-intro-map-portraits.mjs"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const DEFAULT_MAPS_DIR = path.join(ROOT, "quartz", "static", "intro-maps", "maps")

const DEFAULT_PALETTE = {
  teal: { stroke: "#0f766e", tone: "#0f5e59" },
  rust: { stroke: "#c25934", tone: "#9a3412" },
  navy: { stroke: "#26507d", tone: "#1e4976" },
  ochre: { stroke: "#b4651e", tone: "#8a4b0f" },
  gold: { stroke: "#b3741b", tone: "#854d0e" },
  coral: { stroke: "#c44d5b", tone: "#9f1239" },
  slate: { stroke: "#64748b", tone: "#334155" },
}

const DEFAULT_ROUTING = {
  shapeBufferDistance: 14,
  idealNudgingDistance: 10,
  segmentPenalty: 120,
  anglePenalty: 25,
  crossingPenalty: 260,
}

const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

function approxLabelWidth(text, fontSize = 12.5, letterSpacing = 0) {
  let units = 0
  for (const ch of String(text)) {
    if ("iljtI1!|.,:;' ".includes(ch)) units += 0.34
    else if ("fr()[]-".includes(ch)) units += 0.4
    else if ("mwMW".includes(ch)) units += 0.84
    else if (ch >= "A" && ch <= "Z") units += 0.66
    else units += 0.54
  }
  return Math.max(24, units * fontSize + Math.max(0, String(text).length - 1) * letterSpacing + 6)
}

function chooseFacingSides(fn, tn) {
  const fcx = fn.x + fn.w / 2
  const fcy = fn.y + fn.h / 2
  const tcx = tn.x + tn.w / 2
  const tcy = tn.y + tn.h / 2
  const dx = tcx - fcx
  const dy = tcy - fcy
  // Prefer horizontal faces when nodes share a row or lean horizontal; vertical otherwise.
  if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
    return dx >= 0 ? ["right", "left"] : ["left", "right"]
  }
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"]
}

function spreadFractions(count, avoidCenterCaption) {
  if (count === 1) return [avoidCenterCaption ? 0.1 : 0.5]
  if (avoidCenterCaption) {
    // Keep bottom/top portrait pins outside the centered HGNC caption footprint.
    const slots = []
    const leftCount = Math.ceil(count / 2)
    const rightCount = count - leftCount
    for (let i = 0; i < leftCount; i++) {
      slots.push(leftCount === 1 ? 0.1 : 0.08 + (i / (leftCount - 1)) * 0.1)
    }
    for (let i = 0; i < rightCount; i++) {
      slots.push(rightCount === 1 ? 0.9 : 0.82 + (i / (rightCount - 1)) * 0.1)
    }
    return slots
  }
  const out = []
  const lo = count <= 2 ? 0.28 : 0.14
  const hi = count <= 2 ? 0.72 : 0.86
  for (let i = 0; i < count; i++) {
    out.push(Number((lo + (i / (count - 1)) * (hi - lo)).toFixed(3)))
  }
  return out
}

function resolvePorts(nodes, rawEdges) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const resolved = rawEdges.map((edge, idx) => {
    const fn = byId.get(edge.from)
    const tn = byId.get(edge.to)
    if (!fn) throw new Error(`Edge ${idx} (${edge.from}->${edge.to}): unknown source node`)
    if (!tn) throw new Error(`Edge ${idx} (${edge.from}->${edge.to}): unknown target node`)
    const [autoFrom, autoTo] = chooseFacingSides(fn, tn)
    return {
      ...edge,
      _idx: idx,
      fromSide: edge.fromSide || autoFrom,
      toSide: edge.toSide || autoTo,
      fromFrac: edge.fromFrac ?? null,
      toFrac: edge.toFrac ?? null,
    }
  })

  // First pass: for edges between directly aligned facing neighbors with no explicit
  // fraction, lock both pins to 0.5 so opposite neighbors produce 0-bend straight lines
  // instead of S-jogs caused by spreading against an unrelated edge on the same face.
  const fixedEdges = new Set()
  for (const e of resolved) {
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
      if (e.fromFrac === null) {
        e.fromFrac = 0.5
        fixedEdges.add(`${e._idx}:from`)
      }
      if (e.toFrac === null) {
        e.toFrac = 0.5
        fixedEdges.add(`${e._idx}:to`)
      }
    } else if (vertOpposite) {
      // For aligned gene->gene pairs, pin both ends to the same outer corner (0.06)
      // so the edge drops straight down with 0 bends while clearing the centered caption.
      const hasGeneBottom =
        (e.fromSide === "bottom" && fn.kind === "gene") ||
        (e.toSide === "bottom" && tn.kind === "gene")
      const f = hasGeneBottom ? 0.06 : 0.5
      if (e.fromFrac === null) {
        e.fromFrac = f
        fixedEdges.add(`${e._idx}:from`)
      }
      if (e.toFrac === null) {
        e.toFrac = f
        fixedEdges.add(`${e._idx}:to`)
      }
    }
  }

  // Group every endpoint by (nodeId, side) to auto-assign missing fractions and
  // eliminate duplicate pins deterministically.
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
    // Sort by opposite endpoint along the face tangent to minimize crossings.
    // When two edges on a horizontal face head to the same side (both left or
    // both right of the node), nest L-bends by vertical distance so the closer
    // wire hugs the outer corner above/below the deeper wire instead of crossing.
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
        if (ax < ncx && bx < ncx && Math.abs(ay - by) > 60) {
          return Math.abs(ay - ncy) - Math.abs(by - ncy)
        }
        if (ax > ncx && bx > ncx && Math.abs(ay - by) > 60) {
          return Math.abs(by - ncy) - Math.abs(ay - ncy)
        }
        return ax - bx || a.edge._idx - b.edge._idx
      }
      if (ay < ncy && by < ncy && Math.abs(ax - bx) > 60) {
        return Math.abs(ax - ncx) - Math.abs(bx - ncx)
      }
      if (ay > ncy && by > ncy && Math.abs(ax - bx) > 60) {
        return Math.abs(bx - ncx) - Math.abs(ax - ncx)
      }
      return ay - by || a.edge._idx - b.edge._idx
    })

    // Assign any still-missing fractions to free slots well clear of already-fixed pins.
    const usedPos = items
      .filter((it) => (it.role === "from" ? it.edge.fromFrac !== null : it.edge.toFrac !== null))
      .map((it) => {
        const f = it.role === "from" ? it.edge.fromFrac : it.edge.toFrac
        return f * (it.side === "top" || it.side === "bottom" ? it.node.w : it.node.h)
      })
    const missing = items.filter((it) =>
      it.role === "from" ? it.edge.fromFrac === null : it.edge.toFrac === null,
    )
    if (missing.length) {
      const node = items[0].node
      const side = items[0].side
      const horizontal = side === "top" || side === "bottom"
      const isPillSide = node.kind === "concept" && (side === "left" || side === "right")
      const avoidCaption = node.kind === "gene" && side === "bottom"
      const candidates = avoidCaption
        ? [0.06, 0.94, 0.2, 0.8]
        : isPillSide
          ? [0.22, 0.78, 0.36, 0.64, 0.5]
          : [0.22, 0.78, 0.08, 0.92, 0.36, 0.64, 0.5]
      const span = horizontal ? node.w : node.h
      const base = horizontal ? node.x : node.y
      const validSlots = candidates
        .filter((c) => usedPos.every((u) => Math.abs(c * span - u) >= 13.5))
        .sort((a, b) => a - b)
      if (validSlots.length >= missing.length && missing.length > 0) {
        // Choose a strictly increasing subset of valid slots matching the sorted
        // opposite-node order so sibling edges on the same face never invert.
        const targets = missing.map((it) => {
          const other = byId.get(it.role === "from" ? it.edge.to : it.edge.from)
          return horizontal ? other.x + other.w / 2 : other.y + other.h / 2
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
            const d = Math.abs(base + c * span - targets[mi])
            pick.push(c)
            search(mi + 1, j + 1, cost + d)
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
        const other = byId.get(it.role === "from" ? it.edge.to : it.edge.from)
        const targetCoord = horizontal ? other.x + other.w / 2 : other.y + other.h / 2
        const free = candidates
          .filter((c) => usedPos.every((u) => Math.abs(c * span - u) >= 13.5))
          .sort(
            (a, b) =>
              Math.abs(base + a * span - targetCoord) - Math.abs(base + b * span - targetCoord),
          )
        const chosen =
          free[0] ?? spreadFractions(items.length, avoidCaption)[items.indexOf(it)] ?? 0.5
        if (it.role === "from") it.edge.fromFrac = chosen
        else it.edge.toFrac = chosen
        usedPos.push(chosen * span)
      }
    }

    // Hard check: reject or report duplicate pin coordinates on the same face.
    const seen = []
    for (const it of items) {
      const f = it.role === "from" ? it.edge.fromFrac : it.edge.toFrac
      const span = it.side === "top" || it.side === "bottom" ? it.node.w : it.node.h
      const pos = f * span
      const clash = seen.find((s) => Math.abs(s.pos - pos) < 13.5)
      if (clash) {
        throw new Error(
          `Duplicate/crowded pin on ${it.node.id}:${it.side} (${f.toFixed(2)}, <13.5px) between ${clash.label} and ${it.edge.from}->${it.edge.to}. Omit explicit frac to auto-spread or adjust pins.`,
        )
      }
      seen.push({ pos, label: `${it.edge.from}->${it.edge.to}` })
    }
  }

  return resolved
}

function pinOnBox(Avoid, n, side, frac) {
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
    sx: px + (side === "left" ? -2 : side === "right" ? 2 : 0),
    sy: py + (side === "top" ? -2 : side === "bottom" ? 2 : 0),
    dir,
  }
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

function ptsToD(pts) {
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`
  for (let i = 1; i < pts.length; i++) d += ` L ${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`
  return d
}

function segHitsBox(x1, y1, x2, y2, box) {
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  for (const [p, q] of [
    [-dx, x1 - box.x],
    [dx, box.x + box.w - x1],
    [-dy, y1 - box.y],
    [dy, box.y + box.h - y1],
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

function computeLabelBoxes(spec) {
  const boxes = []
  const columns = spec.columns || []
  const rightmostX = columns.length ? Math.max(...columns.map((c) => c.x + c.w)) : 0
  for (const col of columns) {
    if (!col.label) continue
    const w = approxLabelWidth(col.label, 13, 1.0)
    const isBand = col.w >= spec.width * 0.7
    const align = col.labelAlign || (!isBand && col.x + col.w === rightmostX ? "end" : "start")
    const lx = align === "end" ? col.x + col.w - 14 - w : col.x + 14
    boxes.push({ x: lx - 4, y: col.y + 6, w: w + 8, h: 24 })
  }
  for (const t of spec.territories || []) {
    if (!t.label) continue
    const w = approxLabelWidth(t.label, 12.5, 0)
    const lx = t.labelAlign === "end" ? t.x + t.w - 12 - w : t.x + 12
    const ly = t.y + 4
    boxes.push({ x: lx - 4, y: ly, w: w + 8, h: 20 })
  }
  for (const c of spec.compartments || []) {
    if (!c.label) continue
    const w = approxLabelWidth(c.label, 11, 0.9)
    boxes.push({ x: 24, y: c.y - 14, w: w + 8, h: 19 })
  }
  return boxes
}

export async function buildIntroMapFromSpec(
  spec,
  { mapsDir = DEFAULT_MAPS_DIR, portraitsMap = null, runPostPasses = true, runLint = true } = {},
) {
  const palette = { ...DEFAULT_PALETTE, ...(spec.palette || {}) }
  const routing = { ...DEFAULT_ROUTING, ...(spec.routing || {}) }
  const pw = spec.portraitSize?.w ?? 102
  const ph = spec.portraitSize?.h ?? 136

  const nodes = (spec.nodes || []).map((n) => ({
    ...n,
    label: n.label || n.id,
    w: n.w ?? (n.kind === "gene" ? pw : 144),
    h: n.h ?? (n.kind === "gene" ? ph : 38),
    color: n.color || (n.kind === "gene" ? "teal" : "slate"),
  }))
  const byId = new Map(nodes.map((n) => [n.id, n]))

  let portraits = portraitsMap
  if (!portraits) {
    portraits = await fetchPublishedSmallPortraits()
  }
  for (const n of nodes) {
    if (n.kind === "gene" && !portraits.has(n.id.toUpperCase())) {
      throw new Error(`Missing published Iconoplasm portrait for ${n.id}`)
    }
  }

  const edges = resolvePorts(nodes, spec.edges || []).map((e) => {
    const fn = byId.get(e.from)
    // Default arrow color to originating node's faction (slate for concept pills).
    const colorKey =
      e.color || (fn.kind === "concept" ? "slate" : palette[fn.color] ? fn.color : "slate")
    if (!palette[colorKey])
      throw new Error(`Unknown palette key "${colorKey}" on ${e.from}->${e.to}`)
    return {
      ...e,
      colorKey,
      stroke: palette[colorKey].stroke,
    }
  })

  const libavoidMod = await import(
    pathToFileURL(path.join(ROOT, "node_modules", "libavoid-js", "dist", "index-node.mjs")).href
  )
  const { AvoidLib } = libavoidMod
  await AvoidLib.load()
  const Avoid = AvoidLib.getInstance()

  const router = new Avoid.Router(Avoid.RouterFlag.OrthogonalRouting)
  router.setRoutingParameter(
    Avoid.RoutingParameter.shapeBufferDistance,
    routing.shapeBufferDistance,
  )
  router.setRoutingParameter(
    Avoid.RoutingParameter.idealNudgingDistance,
    routing.idealNudgingDistance,
  )
  router.setRoutingParameter(Avoid.RoutingParameter.segmentPenalty, routing.segmentPenalty)
  router.setRoutingParameter(Avoid.RoutingParameter.anglePenalty, routing.anglePenalty)
  router.setRoutingParameter(Avoid.RoutingParameter.crossingPenalty, routing.crossingPenalty)
  router.setRoutingOption(Avoid.RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes, false)
  router.setRoutingOption(Avoid.RoutingOption.nudgeOrthogonalTouchingColinearSegments, true)
  router.setRoutingOption(Avoid.RoutingOption.nudgeSharedPathsWithCommonEndPoint, true)
  router.setRoutingOption(Avoid.RoutingOption.penaliseOrthogonalSharedPathsAtConnEnds, true)

  const shapes = new Map()
  for (const n of nodes) {
    shapes.set(n.id, router.addShape({ x: n.x - 4, y: n.y - 4, width: n.w + 8, height: n.h + 8 }))
    if (n.kind === "gene") {
      const lw = Math.min(n.w, Math.max(24, n.label.length * 7.6)) + 10
      router.addShape({ x: n.x + n.w / 2 - lw / 2, y: n.y + n.h + 2, width: lw, height: 18 })
    }
  }
  for (const r of computeLabelBoxes(spec)) {
    router.addShape({ x: r.x, y: r.y, width: r.w, height: r.h })
  }

  const pinCount = new Map()
  const routes = []
  for (const e of edges) {
    const fn = byId.get(e.from)
    const tn = byId.get(e.to)
    const p1 = pinOnBox(Avoid, fn, e.fromSide, e.fromFrac)
    const p2 = pinOnBox(Avoid, tn, e.toSide, e.toFrac)
    const fsh = shapes.get(e.from)
    const tsh = shapes.get(e.to)
    const id1 = (pinCount.get(e.from) || 0) + 1
    pinCount.set(e.from, id1)
    const id2 = (pinCount.get(e.to) || 0) + 1
    pinCount.set(e.to, id2)
    fsh.addPin({ classId: id1, x: p1.fx, y: p1.fy, directions: p1.dir })
    tsh.addPin({ classId: id2, x: p2.fx, y: p2.fy, directions: p2.dir })
    const conn = router.addConnector({ shape: fsh, pin: id1 }, { shape: tsh, pin: id2 })
    const rec = { e, p1, p2, pts: [] }
    conn.setCallback((c) => {
      rec.pts = c.displayRoute().map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10])
    })
    routes.push(rec)
  }

  router.processTransaction()
  router.delete()

  // Fail loudly if libavoid failed to route or returned a diagonal piercing any node.
  const edgeEls = routes.map((rec) => {
    const e = rec.e
    if (rec.pts.length < 2) {
      throw new Error(`libavoid-js failed to route ${e.from}->${e.to} (pts=${rec.pts.length})`)
    }
    const pts = simplifyOrth([
      [rec.p1.sx, rec.p1.sy],
      ...rec.pts.slice(1, -1),
      [rec.p2.sx, rec.p2.sy],
    ])
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i]
      const [x2, y2] = pts[i + 1]
      for (const n of nodes) {
        if (segHitsBox(x1, y1, x2, y2, { x: n.x + 1, y: n.y + 1, w: n.w - 2, h: n.h - 2 })) {
          throw new Error(
            `libavoid-js routed ${e.from}->${e.to} through node ${n.id} ((${x1},${y1})->(${x2},${y2})). Check port pin spacing or node layout.`,
          )
        }
      }
    }
    const d = ptsToD(pts)
    const marker =
      e.kind === "inhibit" ? `url(#im-bar-${e.colorKey})` : `url(#im-arr-${e.colorKey})`
    const dashAttr = e.dashed ? ` stroke-dasharray="5 4"` : ""
    return `    <g class="im-edge" data-from="${esc(e.from)}" data-to="${esc(e.to)}" data-kind="${esc(e.kind)}" data-tip="${esc(e.tip)}">
      <path class="im-edge-hit" d="${d}"/>
      <path class="im-edge-path" d="${d}" stroke="${e.stroke}" stroke-width="2"${dashAttr} marker-end="${marker}"/>
    </g>`
  })

  const markerDefs = Object.entries(palette)
    .map(
      ([k, v]) =>
        `    <marker id="im-arr-${k}" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="4.8" markerHeight="4.8" orient="auto-start-reverse"><path d="M 0 1.3 L 8.8 5 L 0 8.7 z" fill="${v.stroke}"/></marker>
    <marker id="im-bar-${k}" viewBox="0 0 10 14" refX="5" refY="7" markerWidth="5.0" markerHeight="7.6" orient="auto"><line x1="5" y1="1.2" x2="5" y2="12.8" stroke="${v.stroke}" stroke-width="2.4" stroke-linecap="round"/></marker>`,
    )
    .join("\n")

  const clips = nodes
    .filter((n) => n.kind === "gene")
    .map(
      (n, i) =>
        `    <clipPath id="im-clip-${i}"><rect x="${n.x.toFixed(1)}" y="${n.y.toFixed(1)}" width="${n.w}" height="${n.h}" rx="3"/></clipPath>`,
    )
    .join("\n")

  const columns = spec.columns || []
  const rightmostX = columns.length ? Math.max(...columns.map((c) => c.x + c.w)) : 0
  const bgEls = columns
    .map((c) => {
      const rx = c.rx ?? 12
      const isBand = c.w >= spec.width * 0.7
      const align = c.labelAlign || (!isBand && c.x + c.w === rightmostX ? "end" : "start")
      const lx = align === "end" ? c.x + c.w - 14 : c.x + 14
      const override = c.labelOverride ? ' data-label-override="true"' : ""
      return `    <rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="${rx}" fill="${c.fill}"/>
    <text${override} x="${lx}" y="${c.y + 23}" class="im-col-label" fill="${c.labelFill}" text-anchor="${align}">${esc(c.label)}</text>`
    })
    .join("\n")

  const terrEls = (spec.territories || [])
    .map((t) => {
      const rx = t.rx ?? 10
      const align = t.labelAlign || "start"
      const lx = align === "end" ? t.x + t.w - 12 : t.x + 12
      const override = t.labelOverride ? ' data-label-override="true"' : ""
      return `    <rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="${rx}" fill="${t.fill}"/>
    <text${override} x="${lx}" y="${t.y + 17}" class="im-terr-label" fill="${t.labelFill}" text-anchor="${align}">${esc(t.label)}</text>`
    })
    .join("\n")

  const dividerEls = (spec.dividers || [])
    .map((d) => {
      const x1 = d.x1 ?? 14
      const x2 = d.x2 ?? spec.width - 14
      if (d.double) {
        return `    <line x1="${x1}" y1="${d.y}" x2="${x2}" y2="${d.y}" stroke="#cbd5e1" stroke-width="1.2" stroke-dasharray="6 5"/>
    <line x1="${x1}" y1="${d.y + 4}" x2="${x2}" y2="${d.y + 4}" stroke="#cbd5e1" stroke-width="1.2" stroke-dasharray="6 5"/>`
      }
      return `    <line x1="${x1}" y1="${d.y}" x2="${x2}" y2="${d.y}" stroke="#cbd5e1" stroke-width="1.3" stroke-dasharray="6 5"/>`
    })
    .join("\n")

  const compEls = (spec.compartments || [])
    .map((c) => {
      const override = c.labelOverride ? ' data-label-override="true"' : ""
      return `    <text${override} x="${c.x ?? 28}" y="${c.y}" class="im-comp-label" text-anchor="start">${esc(c.label)}</text>`
    })
    .join("\n")

  let clipIdx = 0
  const nodeEls = nodes
    .map((n) => {
      if (n.kind === "gene") {
        const idx = clipIdx++
        const cx = (n.x + n.w / 2).toFixed(1)
        const ly = (n.y + n.h + 15.5).toFixed(1)
        const tone = n.tone || palette[n.color]?.tone || "#0f5e59"
        return `    <g class="im-node" data-id="${esc(n.id)}" data-kind="gene" data-label="${esc(n.label)}" data-tone-color="${tone}" data-chapter="${n.chapter}" data-tip="${esc(n.tip)}">
      <g class="im-portrait-wrap">
        <image href="${portraits.get(n.id.toUpperCase())}" x="${n.x.toFixed(1)}" y="${n.y.toFixed(1)}" width="${n.w}" height="${n.h}" preserveAspectRatio="xMidYMid meet" clip-path="url(#im-clip-${idx})" data-gene="${esc(n.id)}"/>
      </g>
      <text x="${cx}" y="${ly}" class="im-gene-label">${esc(n.label)}</text>
    </g>`
      }
      const cx = (n.x + n.w / 2).toFixed(1)
      const cy = (n.y + n.h / 2 + 4.5).toFixed(1)
      return `    <g class="im-node" data-id="${esc(n.id)}" data-kind="concept" data-label="${esc(n.label)}" data-chapter="${n.chapter}" data-tip="${esc(n.tip)}">
      <rect x="${n.x.toFixed(1)}" y="${n.y.toFixed(1)}" width="${n.w}" height="${n.h}" rx="${(n.h / 2).toFixed(1)}" fill="${n.fill || "#e3e9f0"}"/>
      <text x="${cx}" y="${cy}" class="im-concept-label" fill="${n.textFill || "#334155"}">${esc(n.label)}</text>
    </g>`
    })
    .join("\n")

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${spec.width} ${spec.height}" role="img" aria-label="${esc(spec.title)}" data-title="${esc(spec.title)}" data-max-chapter="${spec.maxChapter}">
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
${compEls}
${edgeEls.join("\n")}
  </g>
  <g class="im-node-layer">
${nodeEls}
  </g>
</svg>
`

  fs.mkdirSync(mapsDir, { recursive: true })
  const outPath = path.join(mapsDir, `${spec.id}.svg`)
  fs.writeFileSync(outPath, svg, "utf8")

  if (runPostPasses) {
    execFileSync(
      process.execPath,
      [path.join(ROOT, "scripts", "layout-intro-map-labels.mjs"), spec.id],
      {
        stdio: "inherit",
      },
    )
    execFileSync(
      process.execPath,
      [path.join(ROOT, "scripts", "smooth-intro-map-edges.mjs"), spec.id],
      {
        stdio: "inherit",
      },
    )
  }

  let lintResult = null
  if (runLint) {
    lintResult = lintIntroMap({ mapId: spec.id, mapsDir })
  }
  return { outPath, nodes: nodes.length, edges: edges.length, lintResult }
}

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

function nearestPaletteKey(hex, palette = DEFAULT_PALETTE) {
  const target = hexToRgb(hex)
  if (!target) return "slate"
  let bestKey = "slate"
  let bestDist = Infinity
  for (const [k, v] of Object.entries(palette)) {
    for (const candidate of [v.stroke, v.tone]) {
      const rgb = hexToRgb(candidate)
      if (!rgb) continue
      const d = Math.hypot(target[0] - rgb[0], target[1] - rgb[1], target[2] - rgb[2])
      if (d < bestDist) {
        bestDist = d
        bestKey = k
      }
    }
  }
  return bestKey
}

function enclosingFaction(node, factions) {
  const cx = node.x + node.width / 2
  const cy = node.y + node.height / 2
  let best = null
  let bestArea = Infinity
  for (const f of factions) {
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

// Normalizes a native Iconoplasm Studio v5 diagram/workspace JSON into the
// internal render geometry consumed by `buildIntroMapFromSpec`.
export function studioDiagramToRenderSpec(raw, { pageId = "", outId = "" } = {}) {
  const doc = Array.isArray(raw.pages)
    ? raw.pages.find((p) => p.id === (pageId || raw.active)) || raw.pages[0]
    : raw
  if (!doc || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges)) {
    throw new TypeError("Input JSON is not a valid Studio diagram document.")
  }
  const width = Number(doc.width) || 1080
  const height = Number(doc.height) || 1360
  const palette = { ...DEFAULT_PALETTE }

  const rawNodes = doc.nodes
  const factionNodes = rawNodes.filter((n) => n.type === "compartment" && n.shape === "faction")
  const columns = []
  const territories = []
  const dividers = []
  const compartments = []

  for (const n of rawNodes) {
    if (n.type === "compartment") {
      if (n.shape === "membrane") {
        dividers.push({
          y: Math.round(n.y + n.height / 2),
          x1: Math.round(n.x),
          x2: Math.round(n.x + n.width),
          double: n.height >= 18 || /nuclear/i.test(n.label || ""),
        })
      } else if (n.shape === "faction" && n.height >= height * 0.65) {
        const stroke = n.color || "#64748b"
        columns.push({
          x: Math.round(n.x),
          y: Math.round(n.y),
          w: Math.round(n.width),
          h: Math.round(n.height),
          fill: n.fill || mixWithWhite(stroke, 0.06),
          label: n.label || "",
          labelFill: stroke,
        })
      } else {
        const stroke = n.color || "#64748b"
        territories.push({
          x: Math.round(n.x),
          y: Math.round(n.y),
          w: Math.round(n.width),
          h: Math.round(n.height),
          fill: n.fill || mixWithWhite(stroke, 0.12),
          label: n.label || "",
          labelFill: stroke,
        })
      }
    } else if (n.type === "text" && n.text && n.text === n.text.toUpperCase()) {
      compartments.push({
        x: Math.round(n.x),
        y: Math.round(n.y + 12),
        label: n.text.trim(),
      })
    }
  }

  const nodes = []
  const specIdByStudioId = new Map()
  let maxChapter = 1
  for (const n of rawNodes) {
    if (n.type === "gene") {
      const sid = n.symbol || n.id
      specIdByStudioId.set(n.id, sid)
      const ch = Number(n.step) || 1
      if (ch > maxChapter) maxChapter = ch
      const fac = enclosingFaction(n, factionNodes)
      nodes.push({
        id: sid,
        kind: "gene",
        x: Math.round(n.x),
        y: Math.round(n.y),
        w: Math.round(n.width),
        h: Math.round(n.height),
        chapter: ch,
        color: nearestPaletteKey(fac?.color, palette),
        tip: n.note || n.label || sid,
      })
    } else if (n.type === "molecule" || n.type === "gauge") {
      specIdByStudioId.set(n.id, n.id)
      const ch = Number(n.step) || 1
      if (ch > maxChapter) maxChapter = ch
      nodes.push({
        id: n.id,
        kind: "concept",
        label: n.label || n.id,
        x: Math.round(n.x),
        y: Math.round(n.y),
        w: Math.round(n.width),
        h: Math.round(n.height),
        chapter: ch,
        fill: n.fill || mixWithWhite(n.color || "#64748b", 0.14),
        textFill: n.color || "#334155",
        tip: n.note || n.label || n.id,
      })
    }
  }

  const edges = []
  for (const e of doc.edges) {
    const from = specIdByStudioId.get(e.from)
    const to = specIdByStudioId.get(e.to)
    if (!from || !to) continue
    const isInhibit = e.kind === "inhibition" || e.kind === "repression"
    const isDashed = e.pattern === "dashed" || e.kind === "indirect_effect"
    edges.push({
      from,
      to,
      kind: isInhibit ? "inhibit" : "activate",
      ...(isDashed ? { dashed: true } : {}),
      ...(e.source_side && e.source_side !== "any" ? { fromSide: e.source_side } : {}),
      ...(e.target_side && e.target_side !== "any" ? { toSide: e.target_side } : {}),
      ...(e.color ? { color: nearestPaletteKey(e.color, palette) } : {}),
      tip: (e.evidence && e.evidence.note) || `${from} -> ${to}`,
    })
  }

  // For any territory whose top-left label sits directly under an incoming
  // vertical gene->gene edge from above, align that territory label to top-right
  // when the right corner is free so neither label nor edge needs to dodge.
  for (const t of territories) {
    if (!t.label || t.labelAlign) continue
    const lw = approxLabelWidth(t.label, 12.5, 0)
    const blockedLeft = nodes.some((n) => {
      if (n.kind !== "gene") return false
      if (!(n.x >= t.x && n.x <= t.x + t.w && n.y >= t.y && n.y <= t.y + t.h)) return false
      const hasVerticalIn = edges.some((e) => {
        if (e.to !== n.id) return false
        const src = nodes.find((s) => s.id === e.from)
        return src && Math.abs(src.x - n.x) < 4 && src.y < n.y
      })
      return hasVerticalIn && n.x + 6 <= t.x + 12 + lw
    })
    if (blockedLeft) {
      t.labelAlign = "end"
      t.labelOverride = true
    }
  }

  return {
    id: outId || doc.id || "pathway",
    title: doc.title || doc.id || "Pathway",
    width,
    height,
    maxChapter,
    portraitSize: { w: 102, h: 136 },
    palette,
    columns,
    territories,
    dividers,
    compartments,
    nodes,
    edges,
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  const noLint = argv.includes("--no-lint")
  const pIdx = argv.indexOf("--portraits")
  const pgIdx = argv.indexOf("--page")
  const idIdx = argv.indexOf("--id")
  let portraitsMap = null
  if (pIdx >= 0 && argv[pIdx + 1]) {
    portraitsMap = new Map(Object.entries(JSON.parse(fs.readFileSync(argv[pIdx + 1], "utf8"))))
  }
  const skip = new Set()
  for (const idx of [pIdx, pgIdx, idIdx]) {
    if (idx >= 0) {
      skip.add(idx)
      skip.add(idx + 1)
    }
  }
  const specArg = argv.find((a, i) => !a.startsWith("--") && !skip.has(i))
  if (!specArg) {
    console.error(
      "Usage: node ./scripts/build-intro-map.mjs <studio-diagram.json> [--page <id>] [--id <out>] [--no-lint] [--portraits cache.json]",
    )
    process.exit(1)
  }
  const raw = JSON.parse(fs.readFileSync(path.resolve(specArg), "utf8"))
  const isStudioDoc = raw.schema_version !== undefined || Array.isArray(raw.pages)
  const spec = isStudioDoc
    ? studioDiagramToRenderSpec(raw, {
        pageId: pgIdx >= 0 ? argv[pgIdx + 1] : "",
        outId: idIdx >= 0 ? argv[idIdx + 1] : "",
      })
    : raw
  const result = await buildIntroMapFromSpec(spec, { portraitsMap, runLint: !noLint })
  console.log(
    `build-intro-map: wrote ${result.outPath} (${result.nodes} nodes, ${result.edges} edges)`,
  )
  if (result.lintResult) {
    printLintReport([result.lintResult])
    if (result.lintResult.errors.length) process.exit(1)
  }
}
