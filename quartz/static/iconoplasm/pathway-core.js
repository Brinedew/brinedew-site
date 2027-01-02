// Universal pathway lint checks shared by Iconoplasm Diagram Studio (browser
// UI + WebMCP agents) and Node tooling. Operates directly on standard Studio v5
// diagram documents (`diagram-document.js`) — no parallel file format.
import {
  PATHWAY_TYPE_SCALE,
  approxGeneLabelWidth,
  approxLabelWidth,
  enclosingFaction,
  hasSWobble,
  segHitsRect,
} from "./pathway-router.js?v=b7860a27d150d90a"

// Maps tone-color hexes (node) -> accepted matching faction edge stroke hexes.
export const TONE_TO_STROKES = new Map([
  ["#0f5e59", new Set(["#0f766e", "#0f5e59"])],
  ["#9a3412", new Set(["#c25934", "#9a3412", "#a63d40", "#b92b3a", "#c44d5b"])],
  ["#9f1239", new Set(["#c44d5b", "#9f1239", "#b92b3a", "#a63d40", "#c25934"])],
  ["#1e4976", new Set(["#26507d", "#1e4976", "#2858a8"])],
  ["#8a4b0f", new Set(["#b4651e", "#b3741b", "#8a4b0f", "#854d0e"])],
  ["#854d0e", new Set(["#b3741b", "#b4651e", "#854d0e", "#8a4b0f"])],
  ["#5b21b6", new Set(["#6d28d9", "#5b21b6"])],
  ["#6d28d9", new Set(["#6d28d9", "#5b21b6"])],
  ["#334155", new Set(["#64748b", "#334155", "#475569"])],
])

function segIntersectWithAngle(a, b) {
  const dx1 = a[2] - a[0]
  const dy1 = a[3] - a[1]
  const dx2 = b[2] - b[0]
  const dy2 = b[3] - b[1]
  const denom = dx1 * dy2 - dy1 * dx2
  if (Math.abs(denom) < 1e-6) return null
  const t = ((b[0] - a[0]) * dy2 - (b[1] - a[1]) * dx2) / denom
  const u = ((b[0] - a[0]) * dy1 - (b[1] - a[1]) * dx1) / denom
  if (t <= 0.04 || t >= 0.96 || u <= 0.04 || u >= 0.96) return null
  const l1 = Math.hypot(dx1, dy1)
  const l2 = Math.hypot(dx2, dy2)
  if (l1 < 1e-6 || l2 < 1e-6) return null
  const cos = Math.min(1, Math.abs((dx1 * dx2 + dy1 * dy2) / (l1 * l2)))
  return { x: a[0] + t * dx1, y: a[1] + t * dy1, angleDeg: (Math.acos(cos) * 180) / Math.PI }
}

function edgeEndpoint(node, anchor) {
  if (anchor && Number.isFinite(anchor.dx) && Number.isFinite(anchor.dy)) {
    return [Number(node.x) + Number(anchor.dx), Number(node.y) + Number(anchor.dy)]
  }
  return [Number(node.x) + Number(node.width) / 2, Number(node.y) + Number(node.height) / 2]
}

function edgePolyline(edge, nodeById) {
  const from = nodeById.get(edge.from)
  const to = nodeById.get(edge.to)
  if (!from || !to) return []
  const pts = [
    edgeEndpoint(from, edge.source_anchor),
    ...(Array.isArray(edge.vertices) ? edge.vertices.map((v) => [Number(v.x), Number(v.y)]) : []),
    edgeEndpoint(to, edge.target_anchor),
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

function hexRgb(hex) {
  const s = String(hex || "").trim()
  if (!/^#[0-9a-f]{6}$/i.test(s)) return null
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)]
}

function colourDist(a, b) {
  const ra = hexRgb(a)
  const rb = hexRgb(b)
  if (!ra || !rb) return Infinity
  return Math.hypot(ra[0] - rb[0], ra[1] - rb[1], ra[2] - rb[2])
}

function countTurns(pts) {
  if (!Array.isArray(pts) || pts.length < 3) return 0
  let turns = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const dx1 = pts[i][0] - pts[i - 1][0]
    const dy1 = pts[i][1] - pts[i - 1][1]
    const dx2 = pts[i + 1][0] - pts[i][0]
    const dy2 = pts[i + 1][1] - pts[i][1]
    const l1 = Math.hypot(dx1, dy1)
    const l2 = Math.hypot(dx2, dy2)
    if (l1 < 6 || l2 < 6) continue
    const cos = Math.max(-1, Math.min(1, (dx1 * dx2 + dy1 * dy2) / (l1 * l2)))
    if ((Math.acos(cos) * 180) / Math.PI > 30) turns += 1
  }
  return turns
}

export function matchesFactionColour(edgeColor, factionColor) {
  const ec = String(edgeColor || "")
    .trim()
    .toLowerCase()
  const fc = String(factionColor || "")
    .trim()
    .toLowerCase()
  if (!ec || !fc) return false
  if (colourDist(ec, "#64748b") < 32) return true // neutral slate
  if (colourDist(ec, fc) <= 95) return true
  const accepted = TONE_TO_STROKES.get(fc)
  return Boolean(accepted && accepted.has(ec))
}

export function lintStudioDocument(doc) {
  const errors = []
  const warnings = []
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
  const edges = Array.isArray(doc?.edges) ? doc.edges : []
  const actors = nodes.filter(
    (n) => n.type === "gene" || n.type === "molecule" || n.type === "gauge",
  )
  const genes = actors.filter((n) => n.type === "gene")
  const factions = nodes.filter((n) => n.type === "compartment" && n.shape === "faction")
  const membranes = nodes.filter((n) => n.type === "compartment" && n.shape === "membrane")
  const nodeById = new Map(actors.map((n) => [n.id, n]))
  const width = Number(doc?.width) || 0
  const height = Number(doc?.height) || 0

  // 1. Overlapping actor boxes
  for (let i = 0; i < actors.length; i++) {
    for (let j = i + 1; j < actors.length; j++) {
      if (boxesOverlap(actors[i], actors[j], 2)) {
        const aName = actors[i].symbol || actors[i].label || actors[i].id
        const bName = actors[j].symbol || actors[j].label || actors[j].id
        errors.push(`Overlapping nodes: ${aName} and ${bName}.`)
      }
    }
  }

  const isVerticalPoster = factions.length >= 2 && width > 0 && height >= width * 0.9

  // 2. Actor tooltip notes & portrait aspect/coverage checks
  let portraitArea = 0
  for (const actor of actors) {
    const name = actor.symbol || actor.label || actor.id
    if (String(actor.note || "").trim().length < 12 && isVerticalPoster) {
      warnings.push(`Node ${name} is missing a descriptive note (>=12 chars).`)
    }
    if (actor.type === "gene") {
      portraitArea += Number(actor.width || 0) * Number(actor.height || 0)
      if (actor.height > 0) {
        const ratio = Number(actor.width) / Number(actor.height)
        if (Math.abs(ratio - 0.75) > 0.05) {
          warnings.push(
            `Portrait ${name} deviates from 3:4 aspect (${actor.width}x${actor.height}, ratio ${ratio.toFixed(2)}).`,
          )
        }
      }
    }
  }
  const coveragePct =
    width > 0 && height > 0 ? Number(((portraitArea / (width * height)) * 100).toFixed(1)) : 0
  if (isVerticalPoster && genes.length >= 10 && coveragePct < 18) {
    warnings.push(`Portrait coverage ${coveragePct}% is below 18% of canvas area.`)
  }

  // 3. Suspicious membrane compartments (allow full-width horizontal bilayer bands <= 80px tall)
  for (const m of membranes) {
    const isFullBand = width > 0 && Number(m.width) >= width * 0.8 && Number(m.height) <= 80
    if (!isFullBand && (Number(m.height) > 36 || (width > 0 && Number(m.width) < width * 0.5))) {
      warnings.push(
        `Membrane "${m.label || m.id}" is ${Math.round(m.width)}x${Math.round(m.height)}px (membranes should be thin full-width dividers; use a region wash for compartments).`,
      )
    }
  }

  // 4. Duplicate adjacent compartment/region headers & unpaired dividers
  const rawDividers = membranes.map((n) => Number(n.y) + Number(n.height) / 2).sort((a, b) => a - b)
  const dividersY = []
  for (const dy of rawDividers) {
    if (!dividersY.length || dy - dividersY[dividersY.length - 1] > 10) dividersY.push(dy)
  }
  const headers = nodes
    .filter(
      (n) =>
        n.type === "text" &&
        n.text &&
        String(n.text).trim() === String(n.text).trim().toUpperCase(),
    )
    .sort((a, b) => Number(a.y) - Number(b.y))
  for (let i = 0; i < headers.length - 1; i++) {
    const a = headers[i]
    const b = headers[i + 1]
    const aMid = Number(a.y) + 6
    const bMid = Number(b.y) + 6
    const hasDivider = dividersY.some((dy) => dy > aMid && dy < bMid)
    if (
      !hasDivider &&
      Number(b.y) - Number(a.y) < 60 &&
      String(a.text).trim().toUpperCase() === String(b.text).trim().toUpperCase()
    ) {
      errors.push(
        `Duplicate compartment label "${String(a.text).trim()}" without a divider between them.`,
      )
    }
  }
  if (headers.length) {
    for (const dy of dividersY) {
      const above = headers.some((h) => {
        const hy = Number(h.y) + 12
        return hy < dy && dy - hy < 32
      })
      const below = headers.some((h) => {
        const hy = Number(h.y) + 12
        return hy > dy && hy - dy < 32
      })
      if (!above || !below) {
        warnings.push(
          `Divider at y=${Math.round(dy)} is missing a paired compartment label (${above ? "" : "above"}${!above && !below ? " & " : ""}${below ? "" : "below"}).`,
        )
      }
    }
  }

  // Structural & gene caption obstacle boxes for edge collision audits
  const captionBoxes = genes.map((g) => {
    const sym = g.symbol || g.label || g.id
    const lw = approxGeneLabelWidth(sym)
    const cx = Number(g.x) + Number(g.width) / 2
    return {
      id: sym,
      x1: cx - lw / 2 - 4,
      y1: Number(g.y) + Number(g.height) + 2,
      x2: cx + lw / 2 + 4,
      y2: Number(g.y) + Number(g.height) + 2 + PATHWAY_TYPE_SCALE.geneLabelHeight,
    }
  })
  const structLabelBoxes = []
  for (const h of headers) {
    const fs = Math.max(
      PATHWAY_TYPE_SCALE.compLabel,
      Number(h.font_size) || PATHWAY_TYPE_SCALE.compLabel,
    )
    const w = approxLabelWidth(h.text, fs, PATHWAY_TYPE_SCALE.compLetterSpacing)
    const x1 =
      h.align === "right"
        ? Number(h.x) + Number(h.width || 220) - w
        : h.align === "center"
          ? Number(h.x) + (Number(h.width || 220) - w) / 2
          : Number(h.x)
    structLabelBoxes.push({
      text: String(h.text).trim(),
      x1,
      y1: Number(h.y) + PATHWAY_TYPE_SCALE.compLabelY - PATHWAY_TYPE_SCALE.compCapHeight,
      x2: x1 + w,
      y2: Number(h.y) + PATHWAY_TYPE_SCALE.compLabelY + 2,
    })
  }
  for (const f of factions) {
    if (!f.label) continue
    const isCol = Number(f.height) >= height * 0.65
    const fs = isCol ? PATHWAY_TYPE_SCALE.colLabel : PATHWAY_TYPE_SCALE.terrLabel
    const w = approxLabelWidth(f.label, fs, isCol ? PATHWAY_TYPE_SCALE.colLetterSpacing : 0.1)
    const align = f.label_align || "left"
    const x1 =
      align === "right"
        ? Number(f.x) + Number(f.width) - 14 - w
        : align === "center"
          ? Number(f.x) + Number(f.width) / 2 - w / 2
          : Number(f.x) + 14
    const baseY =
      Number(f.y) + (isCol ? PATHWAY_TYPE_SCALE.colLabelY : PATHWAY_TYPE_SCALE.terrLabelY)
    structLabelBoxes.push({
      text: String(f.label).trim(),
      x1,
      y1: baseY - fs * 0.85,
      x2: x1 + w,
      y2: baseY + 2,
    })
  }

  // 5. Edge checks: notes, bends, S-wobbles, originating-faction colour, pins, hits
  const polylines = []
  const pinnedEndpoints = []
  for (const edge of edges) {
    const fromNode = nodeById.get(edge.from)
    const toNode = nodeById.get(edge.to)
    const fName = fromNode?.symbol || fromNode?.label || edge.from
    const tName = toNode?.symbol || toNode?.label || edge.to
    const note = String(edge.evidence?.note || "").trim()
    if (note.length < 12 && isVerticalPoster) {
      warnings.push(`Edge ${fName}->${tName} is missing a descriptive note (>=12 chars).`)
    }
    const pts = edgePolyline(edge, nodeById)
    const turns = countTurns(pts)
    if (turns >= 4) {
      warnings.push(
        `Edge ${fName}->${tName} has ${turns} ${edge.manual_route ? "manual bends" : "turns"} (review topology).`,
      )
    }
    if (fromNode && fromNode.type === "gene" && factions.length) {
      const origin = enclosingFaction(fromNode, factions)
      if (origin && origin.color) {
        if (!edge.color) {
          warnings.push(
            `Edge ${fName}->${tName} has no color set (expected originating faction "${origin.label || origin.id}" ${origin.color}).`,
          )
        } else if (!matchesFactionColour(edge.color, origin.color)) {
          warnings.push(
            `Edge ${fName}->${tName} color ${edge.color} differs from originating faction "${origin.label || origin.id}" (${origin.color}).`,
          )
        }
      }
    }
    polylines.push({ id: `${fName}->${tName}`, edge, pts })
    if (pts.length >= 2) {
      if (edge.source_anchor) {
        pinnedEndpoints.push({ edgeId: `${fName}->${tName}`, nodeId: edge.from, p: pts[0] })
      }
      if (edge.target_anchor) {
        pinnedEndpoints.push({
          edgeId: `${fName}->${tName}`,
          nodeId: edge.to,
          p: pts[pts.length - 1],
        })
      }
    }
    if (hasSWobble(pts)) {
      warnings.push(`Edge ${fName}->${tName} contains a short S-wobble (<68px opposite turns).`)
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i]
      const [x2, y2] = pts[i + 1]
      for (const actor of actors) {
        if (actor.id === edge.from || actor.id === edge.to) continue
        if (
          segHitsRect(x1, y1, x2, y2, {
            x1: Number(actor.x) + 1,
            y1: Number(actor.y) + 1,
            x2: Number(actor.x) + Number(actor.width) - 1,
            y2: Number(actor.y) + Number(actor.height) - 1,
          })
        ) {
          errors.push(
            `Edge ${fName}->${tName} passes directly through ${actor.symbol || actor.label || actor.id}.`,
          )
          break
        }
      }
      for (const cap of captionBoxes) {
        if (segHitsRect(x1, y1, x2, y2, cap)) {
          errors.push(`Edge ${fName}->${tName} crosses gene caption ${cap.id}.`)
          break
        }
      }
      for (const lb of structLabelBoxes) {
        if (segHitsRect(x1, y1, x2, y2, lb)) {
          warnings.push(`Edge ${fName}->${tName} overlaps label "${lb.text}".`)
          break
        }
      }
    }
  }

  // 6. Colliding / crowded port pins (< 13px apart on the same node)
  let crowdedPins = 0
  for (let i = 0; i < pinnedEndpoints.length; i++) {
    for (let j = i + 1; j < pinnedEndpoints.length; j++) {
      const a = pinnedEndpoints[i]
      const b = pinnedEndpoints[j]
      if (a.nodeId !== b.nodeId) continue
      const dist = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1])
      if (dist < 13) {
        crowdedPins += 1
        errors.push(
          `Colliding port pins on ${a.nodeId} (${dist.toFixed(1)}px < 13px): ${a.edgeId} vs ${b.edgeId}.`,
        )
      }
    }
  }

  // 7. Crossings between edges (shallow angle check + halo check only when !smart_route)
  let crossings = 0
  let shallowCrossings = 0
  let unhaloed = 0
  for (let i = 0; i < polylines.length; i++) {
    for (let j = i + 1; j < polylines.length; j++) {
      const pa = polylines[i]
      const pb = polylines[j]
      let hit = null
      for (let sa = 0; sa < pa.pts.length - 1 && !hit; sa++) {
        for (let sb = 0; sb < pb.pts.length - 1 && !hit; sb++) {
          hit = segIntersectWithAngle(
            [pa.pts[sa][0], pa.pts[sa][1], pa.pts[sa + 1][0], pa.pts[sa + 1][1]],
            [pb.pts[sb][0], pb.pts[sb][1], pb.pts[sb + 1][0], pb.pts[sb + 1][1]],
          )
        }
      }
      if (!hit) continue
      crossings += 1
      if (hit.angleDeg < 35) {
        shallowCrossings += 1
        warnings.push(`Shallow crossing (${hit.angleDeg.toFixed(0)}°): ${pa.id} x ${pb.id}.`)
      }
      if (
        !doc?.smart_route &&
        (pa.edge.jumps === "none" || !pa.edge.jumps) &&
        (pb.edge.jumps === "none" || !pb.edge.jumps)
      ) {
        unhaloed += 1
      }
    }
  }
  if (unhaloed > 0) {
    warnings.push(
      `${unhaloed} edge crossing(s) have no gap/arc jump enabled for visual separation.`,
    )
  }

  return {
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)],
    stats: {
      nodes: actors.length,
      edges: edges.length,
      crossings,
      shallowCrossings,
      crowdedPins,
      unhaloed,
      coveragePct,
      width,
      height,
    },
  }
}
