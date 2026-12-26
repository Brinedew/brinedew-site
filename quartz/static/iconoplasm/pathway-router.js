// Shared, browser-safe pathway routing, smoothing, and crossing-halo engine
// used by Iconoplasm Diagram Studio (live canvas + exports) and Node tooling.
// Zero Node builtins: runs identically in browser ESM (with libavoid.wasm) and Node.

export const ROUTING_PARAMS = Object.freeze({
  shapeBufferDistance: 13,
  idealNudgingDistance: 10,
  segmentPenalty: 260,
  anglePenalty: 25,
  crossingPenalty: 160,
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

export const HALO_PARAMS = Object.freeze({
  strokeWidth: 6.0,
  halfSpan: 7.0,
})

const round1 = (v) => Math.round(v * 10) / 10

export function approxLabelWidth(text, fontSize = 12.5, letterSpacing = 0) {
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

export function resolvePorts(nodes, rawEdges) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const resolved = rawEdges
    .map((edge, idx) => {
      const fn = byId.get(edge.from)
      const tn = byId.get(edge.to)
      if (!fn || !tn) return null
      const [autoFrom, autoTo] = chooseFacingSides(fn, tn)
      return {
        ...edge,
        _idx: idx,
        fromSide: edge.fromSide && edge.fromSide !== "any" ? edge.fromSide : autoFrom,
        toSide: edge.toSide && edge.toSide !== "any" ? edge.toSide : autoTo,
        fromFrac: edge.fromFrac ?? null,
        toFrac: edge.toFrac ?? null,
      }
    })
    .filter(Boolean)

  const lockedPins = new Set()
  const hasBlockerBetween = (fn, tn, horizontal) => {
    const x1 = Math.min(fn.x + fn.w / 2, tn.x + tn.w / 2)
    const x2 = Math.max(fn.x + fn.w / 2, tn.x + tn.w / 2)
    const y1 = Math.min(fn.y + fn.h / 2, tn.y + tn.h / 2)
    const y2 = Math.max(fn.y + fn.w / 2, tn.y + tn.h / 2)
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
      if (hasBlockerBetween(fn, tn, true)) {
        if (e.fromSide !== "bottom" && e.fromSide !== "top") e.fromSide = "bottom"
        if (e.toSide !== "bottom" && e.toSide !== "top") e.toSide = "bottom"
      } else {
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
    } else if (vertOpposite) {
      if (hasBlockerBetween(fn, tn, false)) {
        if (e.fromSide !== "left" && e.fromSide !== "right") e.fromSide = "right"
        if (e.toSide !== "left" && e.toSide !== "right") e.toSide = "right"
      } else {
        const hasGeneBottom =
          (e.fromSide === "bottom" && fn.kind === "gene") ||
          (e.toSide === "bottom" && tn.kind === "gene")
        const f = hasGeneBottom ? 0.06 : 0.5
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
    const isPillSide = node.kind === "concept" && !horizontal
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

    if (validSlots.length >= missing.length) {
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
      const frac = Number(((items.indexOf(it) + 1) / (items.length + 1)).toFixed(3))
      if (it.role === "from") it.edge.fromFrac = frac
      else it.edge.toFrac = frac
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
  const sAnchor = mk(pStart, outDir, 1, Math.min(firstLeg, FILLET_PARAMS.minStartStub + 4))
  const eAnchor = mk(pEnd, inDir, -1, Math.min(lastLeg, FILLET_PARAMS.minEndStub + 4))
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
  return lineClear(pStart, pulled[0], obstacles, new Set([fromId]))
    ? [pStart, ...pulled, pEnd]
    : pts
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

// Routes a native Studio v5 document using `libavoid-js`, applies open-air
// string-pulling + 45° outer chamfers + soft quadratic fillets, orders solid
// edges over dashed edges, and computes exact wash-colored crossing halos.
// Edges listed in `skipEdgeIds` (user-edited `manual_route` edges) are skipped
// so hand-tuned waypoints are never overwritten.
export function routeStudioDocument(
  doc,
  Avoid,
  fallbackBg = "#ffffff",
  { skipEdgeIds = null } = {},
) {
  const skipped = skipEdgeIds instanceof Set ? skipEdgeIds : new Set()
  const actors = (doc.nodes || [])
    .filter((n) => n.type === "gene" || n.type === "molecule" || n.type === "gauge")
    .map((n) => ({
      id: n.id,
      kind: n.type === "gene" ? "gene" : "concept",
      label: n.symbol || n.label || n.id,
      x: Number(n.x),
      y: Number(n.y),
      w: Number(n.width),
      h: Number(n.height),
    }))
  const byId = new Map(actors.map((n) => [n.id, n]))
  const bgRects = factionBgRects(doc, fallbackBg)
  const labelObstacles = (doc.nodes || [])
    .filter((n) => n.type === "text" && n.text)
    .map((n) => {
      const w = approxLabelWidth(n.text, n.font_size || 11, 0.8)
      return {
        owner: n.id,
        x1: n.x - 4,
        y1: n.y - 2,
        x2: n.x + w + 4,
        y2: n.y + (n.font_size || 11) + 6,
      }
    })
  const hasRightEdge = (n) => n.x + n.width >= (doc.width || 1000) - 40
  for (const n of doc.nodes || []) {
    if (n.type !== "compartment" || n.shape !== "faction" || !n.label) continue
    const isColumn = n.height >= (doc.height || 1000) * 0.65
    const w = approxLabelWidth(n.label, isColumn ? 13 : 12.5, isColumn ? 1.0 : 0)
    const align = n.label_align || "left"
    const lx =
      align === "right"
        ? n.x + n.width - 14 - w
        : align === "center"
          ? n.x + n.width / 2 - w / 2
          : n.x + 14
    labelObstacles.push({
      owner: n.id,
      x1: lx - 6,
      y1: n.y + 2,
      x2: lx + w + 6,
      y2: n.y + 32,
      align,
      rightEdge: hasRightEdge(n),
    })
  }
  const nodeObstacles = actors.map((n) => ({
    owner: n.id,
    x1: n.x - 8,
    y1: n.y - 8,
    x2: n.x + n.w + 8,
    y2: n.y + n.h + (n.kind === "gene" ? 22 : 8),
  }))
  const allObstacles = [...nodeObstacles, ...labelObstacles]

  const resolved = resolvePorts(
    actors,
    (doc.edges || []).map((e) => ({
      ...e,
      fromSide: e.source_side || "",
      toSide: e.target_side || "",
    })),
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
  router.setRoutingOption(Avoid.RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes, false)
  router.setRoutingOption(Avoid.RoutingOption.nudgeOrthogonalTouchingColinearSegments, true)
  router.setRoutingOption(Avoid.RoutingOption.nudgeSharedPathsWithCommonEndPoint, true)
  router.setRoutingOption(Avoid.RoutingOption.penaliseOrthogonalSharedPathsAtConnEnds, true)

  const shapes = new Map()
  for (const n of actors) {
    shapes.set(n.id, router.addShape({ x: n.x - 4, y: n.y - 4, width: n.w + 8, height: n.h + 8 }))
    if (n.kind === "gene") {
      const lw = Math.min(n.w, Math.max(24, n.label.length * 7.6)) + 10
      router.addShape({ x: n.x + n.w / 2 - lw / 2, y: n.y + n.h + 2, width: lw, height: 18 })
    }
  }
  for (const r of labelObstacles) {
    router.addShape({ x: r.x1, y: r.y1, width: r.x2 - r.x1, height: r.y2 - r.y1 })
  }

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
      sx: px + (side === "left" ? -2 : side === "right" ? 2 : 0),
      sy: py + (side === "top" ? -2 : side === "bottom" ? 2 : 0),
      dir,
    }
  }

  const pinCount = new Map()
  const routes = []
  for (const e of resolved) {
    if (skipped.has(e.id)) continue
    const fn = byId.get(e.from)
    const tn = byId.get(e.to)
    if (!fn || !tn) continue
    const p1 = pinOn(fn, e.fromSide, e.fromFrac)
    const p2 = pinOn(tn, e.toSide, e.toFrac)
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
      rec.pts = c.displayRoute().map((p) => [round1(p.x), round1(p.y)])
    })
    routes.push(rec)
  }
  router.processTransaction()
  router.delete()

  const built = routes.map((rec) => {
    const rawPts =
      rec.pts.length >= 2
        ? simplifyOrth([[rec.p1.sx, rec.p1.sy], ...rec.pts.slice(1, -1), [rec.p2.sx, rec.p2.sy]])
        : [
            [rec.p1.sx, rec.p1.sy],
            [rec.p2.sx, rec.p2.sy],
          ]
    const pulled = stringPullOpenAir(rawPts, allObstacles, rec.e.from, rec.e.to)
    const chamfered = chamferOuter90(pulled, allObstacles)
    const dChamfer = toRoundedPath(chamfered, 26, 38)
    const dOrig = toRoundedPath(rawPts, 20, 30)
    const hitsNode = (d) => {
      const segs = flattenSvgPath(d)
      for (const s of segs) {
        for (const o of nodeObstacles) {
          if (o.owner === rec.e.from || o.owner === rec.e.to) continue
          if (segHitsRect(s.x1, s.y1, s.x2, s.y2, o)) return true
        }
      }
      return false
    }
    const useD = !hitsNode(dChamfer) ? dChamfer : dOrig
    const usePts = useD === dChamfer ? chamfered : rawPts
    const dashed = rec.e.pattern === "dashed" || rec.e.kind === "indirect_effect"
    return {
      id: rec.e.id,
      from: rec.e.from,
      to: rec.e.to,
      d: useD,
      pts: usePts,
      p1: { x: round1(rec.p1.sx), y: round1(rec.p1.sy), side: rec.e.fromSide },
      p2: { x: round1(rec.p2.sx), y: round1(rec.p2.sy), side: rec.e.toSide },
      vertices: usePts.slice(1, -1).map(([x, y]) => ({ x: Math.round(x), y: Math.round(y) })),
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
  return { byEdgeId, orderedEdgeIds: ordered.map((b) => b.id) }
}
