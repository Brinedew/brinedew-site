// Universal pathway lint checks shared by Iconoplasm Diagram Studio (browser
// UI + WebMCP agents) and Node tests. Operates directly on standard Studio v5
// diagram documents (`diagram-document.js`) — no parallel file format.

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

// Finds the smallest faction bin containing an actor's center so faction-chart
// arrows can be checked against their originating faction directly from the
// native Studio document with zero sidecar metadata.
function enclosingFaction(node, factions) {
  const cx = node.x + node.width / 2
  const cy = node.y + node.height / 2
  let best = null
  let bestArea = Infinity
  for (const f of factions) {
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

export function lintStudioDocument(doc) {
  const errors = []
  const warnings = []
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
  const edges = Array.isArray(doc?.edges) ? doc.edges : []
  const actors = nodes.filter(
    (n) => n.type === "gene" || n.type === "molecule" || n.type === "gauge",
  )
  const factions = nodes.filter((n) => n.type === "compartment" && n.shape === "faction")
  const nodeById = new Map(actors.map((n) => [n.id, n]))
  const width = Number(doc?.width) || 0
  const height = Number(doc?.height) || 0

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

  // Duplicate adjacent compartment/region headers without a membrane divider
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

  // Edge checks: notes, bends, originating-faction colour, and node hits
  const polylines = []
  for (const edge of edges) {
    const fromNode = nodeById.get(edge.from)
    const toNode = nodeById.get(edge.to)
    const fName = fromNode?.symbol || fromNode?.label || edge.from
    const tName = toNode?.symbol || toNode?.label || edge.to
    const note = String(edge.evidence?.note || "").trim()
    if (note.length < 12) {
      warnings.push(`Edge ${fName}->${tName} is missing a descriptive note (>=12 chars).`)
    }
    const bends = Array.isArray(edge.vertices) ? edge.vertices.length : 0
    if (bends >= 4) {
      warnings.push(`Edge ${fName}->${tName} has ${bends} manual bends (review topology).`)
    }
    if (fromNode && fromNode.type === "gene" && edge.color && factions.length) {
      const origin = enclosingFaction(fromNode, factions)
      const isNeutralSlate = colourDist(edge.color, "#64748b") < 32
      if (origin && !isNeutralSlate && colourDist(edge.color, origin.color) > 95) {
        warnings.push(
          `Edge ${fName}->${tName} color ${edge.color} differs from originating faction "${origin.label || origin.id}" (${origin.color}).`,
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

  // Crossings between edges
  let crossings = 0
  let unhaloed = 0
  for (let i = 0; i < polylines.length; i++) {
    for (let j = i + 1; j < polylines.length; j++) {
      const pa = polylines[i]
      const pb = polylines[j]
      let hit = false
      for (let sa = 0; sa < pa.pts.length - 1 && !hit; sa++) {
        for (let sb = 0; sb < pb.pts.length - 1 && !hit; sb++) {
          if (
            segIntersect(
              [pa.pts[sa][0], pa.pts[sa][1], pa.pts[sa + 1][0], pa.pts[sa + 1][1]],
              [pb.pts[sb][0], pb.pts[sb][1], pb.pts[sb + 1][0], pb.pts[sb + 1][1]],
            )
          ) {
            hit = true
          }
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
      `${unhaloed} edge crossing(s) have no gap/arc jump enabled for visual separation.`,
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
