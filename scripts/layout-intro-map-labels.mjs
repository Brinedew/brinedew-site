// Deterministically aligns `.im-col-label`, `.im-comp-label`, and `.im-terr-label`
// elements across `quartz/static/intro-maps/maps/*.svg` while letting manual authors
// lock any specific label with `data-label-override="true"`.
//
// Default rules (labels take strict priority over arrows; arrows reroute around labels!
// Only node portraits, pills, and other labels trigger a label fallback slot.):
//   - `.im-col-label`:
//       * Stacked full-width bands (w >= 70% canvas): top-left (`start`), fallback top-right.
//       * Side-by-side columns: outer symmetric (`start` except rightmost column `end`).
//   - `.im-comp-label`:
//       * Fixed left margin (`x = 28`, `start`) strictly inside its compartment's side
//         of each divider line. Slides past solid portraits/labels only, never arrows.
//   - `.im-terr-label`:
//       * Fixed `top-left` (`rect.x + 12`, `rect.y + 17`, `start`) inside its smallest
//         containing territory wash rect. Fallback priority (only for portrait/label
//         collisions, never arrows):
//         top-left -> top-right -> bottom-left -> bottom-right -> top-center -> bottom-center.
//
// Pass `--respect-edges` only if you explicitly want legacy arrow-dodging behavior.
// Labels carrying `data-label-override="true"` (or `"1"` / `"manual"`) are never moved
// and their bounding boxes are reserved as obstacles so auto-placed labels avoid them.
//
// Usage:
//   node ./scripts/layout-intro-map-labels.mjs [--check] [--respect-edges] [mapId ...]
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const MAPS_DIR = path.join(ROOT, "quartz", "static", "intro-maps", "maps")

const args = process.argv.slice(2)
const CHECK_ONLY = args.includes("--check")
const RESPECT_EDGES = args.includes("--respect-edges")
const FILTER = new Set(
  args.filter((a) => !a.startsWith("--")).map((s) => s.replace(/\.svg$/i, "").toLowerCase()),
)

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`, "i"))
  return m ? m[1] : ""
}

function setAttr(tag, name, val) {
  const re = new RegExp(`\\b${name}="[^"]*"`, "i")
  if (re.test(tag)) return tag.replace(re, `${name}="${val}"`)
  return tag.replace(/^<text\b/i, `<text ${name}="${val}"`)
}

function unescapeXml(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function isOverridden(tag) {
  const v = attr(tag, "data-label-override").trim().toLowerCase()
  return v === "true" || v === "1" || v === "manual" || v === "yes"
}

function estimateLabelBox(cls, text, x, y, anchor, padX = 2, padY = 1) {
  const isCol = cls.includes("im-col-label")
  const isComp = cls.includes("im-comp-label")
  const fontSize = isCol ? 12.5 : isComp ? 10.5 : 12.0
  // Calibrated to Chrome system-ui bold rendering (with 0.08em uppercase tracking)
  const charW = isCol ? 8.6 : isComp ? 7.45 : 6.65
  const w = Math.max(20, unescapeXml(text).trim().length * charW)
  const x1 = anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x
  const x2 = x1 + w
  return { x1: x1 - padX, y1: y - fontSize + 1.5 - padY, x2: x2 + padX, y2: y + 1.5 + padY, w }
}

function boxesOverlap(a, b) {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1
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

function flattenPath(dStr) {
  const segs = []
  let cx = 0
  let cy = 0
  for (const cm of dStr.matchAll(/([MLQ])\s*([-\d.,\s]+)/g)) {
    const nums = cm[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (cm[1] === "M") {
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "L") {
      segs.push([cx, cy, nums[0], nums[1]])
      cx = nums[0]
      cy = nums[1]
    } else if (cm[1] === "Q") {
      const qx = nums[0],
        qy = nums[1],
        ex = nums[2],
        ey = nums[3]
      let px = cx,
        py = cy
      for (let i = 1; i <= 12; i++) {
        const t = i / 12
        const mt = 1 - t
        const nx = mt * mt * cx + 2 * mt * t * qx + t * t * ex
        const ny = mt * mt * cy + 2 * mt * t * qy + t * t * ey
        segs.push([px, py, nx, ny])
        px = nx
        py = ny
      }
      cx = ex
      cy = ey
    }
  }
  return segs
}

function parseGeometry(raw) {
  const vb = (raw.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/i) || [0, 1040, 1200]).map(
    Number,
  )
  const svgW = vb[1]
  const svgH = vb[2]

  // Wash / column rects (excluding defs and node blocks)
  const stripped = raw
    .replace(/<defs\b[\s\S]*?<\/defs>/gi, "")
    .replace(
      /<g\b[^>]*class="im-node"[^>]*>[\s\S]*?<\/g>(?=\s*(?:<g\b[^>]*class="im-node"|<\/g>))/gi,
      "",
    )
  const washRects = [...stripped.matchAll(/<rect\b[^>]*>/gi)]
    .map((m) => ({
      x: Number(attr(m[0], "x")),
      y: Number(attr(m[0], "y")),
      w: Number(attr(m[0], "width")),
      h: Number(attr(m[0], "height")),
      fill: attr(m[0], "fill"),
    }))
    .filter((r) => r.fill && r.fill !== "none" && r.w >= 90 && r.h >= 90)

  // Node portrait / pill + gene-label boxes
  const nodeBoxes = []
  for (const m of raw.matchAll(
    /<g\b[^>]*class="im-node"[^>]*>([\s\S]*?)<\/g>(?=\s*(?:<g\b[^>]*class="im-node"|<\/g>))/gi,
  )) {
    const tag = m[0].match(/<g\b[^>]*>/i)[0]
    const kind = attr(tag, "data-kind")
    const label = attr(tag, "data-label") || attr(tag, "data-id")
    const sh = (
      kind === "concept" ? m[1].match(/<rect\b[^>]*>/i) : m[1].match(/<image\b[^>]*>/i)
    )?.[0]
    if (!sh) continue
    const x = Number(attr(sh, "x")),
      y = Number(attr(sh, "y")),
      w = Number(attr(sh, "width")),
      h = Number(attr(sh, "height"))
    nodeBoxes.push(
      kind === "concept"
        ? { x1: x - 2, y1: y, x2: x + w + 2, y2: y + h }
        : { x1: x - 2, y1: y - 2, x2: x + w + 2, y2: y + h + 2 },
    )
    if (kind !== "concept") {
      const lw = Math.min(w, Math.max(24, label.length * 7.6)) + 4
      const cx = x + w / 2
      nodeBoxes.push({ x1: cx - lw / 2, y1: y + h + 2, x2: cx + lw / 2, y2: y + h + 17 })
    }
  }

  // Labels take strict priority over arrows unless --respect-edges is explicitly passed.
  const edgeSegs = []
  if (RESPECT_EDGES) {
    for (const m of raw.matchAll(/<path\b[^>]*class="im-edge-path"[^>]*>/gi)) {
      edgeSegs.push(...flattenPath(attr(m[0], "d")))
    }
  }

  return { svgW, svgH, washRects, nodeBoxes, edgeSegs }
}

function slotBlockers(box, nodeBoxes, edgeSegs, placedLabelBoxes, svgW) {
  if (box.x1 < 6 || box.x2 > svgW - 6) return ["oob"]
  const blockers = []
  for (const nb of nodeBoxes) {
    if (boxesOverlap(box, nb)) blockers.push(nb)
  }
  for (const lb of placedLabelBoxes) {
    if (boxesOverlap(box, lb)) blockers.push(lb)
  }
  for (const s of edgeSegs) {
    if (segHitsRect(s[0], s[1], s[2], s[3], box)) {
      blockers.push({
        x1: Math.min(s[0], s[2]) - 1,
        x2: Math.max(s[0], s[2]) + 1,
        y1: Math.min(s[1], s[3]) - 1,
        y2: Math.max(s[1], s[3]) + 1,
      })
    }
  }
  return blockers
}

function isClear(box, nodeBoxes, edgeSegs, placedLabelBoxes, svgW) {
  return slotBlockers(box, nodeBoxes, edgeSegs, placedLabelBoxes, svgW).length === 0
}

function smallestContainingRect(x, y, washRects) {
  const hits = washRects
    .filter((r) => x >= r.x - 2 && x <= r.x + r.w + 2 && y >= r.y - 2 && y <= r.y + r.h + 2)
    .sort((a, b) => a.w * a.h - b.w * b.h)
  return hits[0] || null
}

function processMap(filePath) {
  const raw = fs.readFileSync(filePath, "utf8")
  const { svgW, svgH, washRects, nodeBoxes, edgeSegs } = parseGeometry(raw)
  void svgH

  const allLabels = [...raw.matchAll(/<text\b[^>]*>[^<]*<\/text>/gi)]
    .map((m) => {
      const openTag = m[0].match(/<text\b[^>]*>/i)[0]
      const text = m[0].replace(/^<text\b[^>]*>|<\/text>$/gi, "")
      const cls = attr(openTag, "class")
      if (!/\bim-(col|comp|terr)-label\b/.test(cls)) return null
      return {
        full: m[0],
        openTag,
        text,
        cls,
        x: Number(attr(openTag, "x")),
        y: Number(attr(openTag, "y")),
        anchor: attr(openTag, "text-anchor") || "start",
        override: isOverridden(openTag),
      }
    })
    .filter(Boolean)

  // Register overridden labels first as immovable obstacles
  const placedBoxes = []
  const updates = new Map()
  let moved = 0
  let locked = 0
  let fallbacks = 0
  const log = []

  for (const l of allLabels) {
    if (!l.override) continue
    locked++
    placedBoxes.push(estimateLabelBox(l.cls, l.text, l.x, l.y, l.anchor))
    const nextTag = setAttr(l.openTag, "data-auto-slot", "override")
    updates.set(l.full, `${nextTag}${l.text}</text>`)
  }

  function applyChoice(l, x, y, anchor, slot) {
    const roundedX = Math.round(x * 10) / 10
    const roundedY = Math.round(y * 10) / 10
    const changed =
      Math.abs(roundedX - l.x) > 0.4 || Math.abs(roundedY - l.y) > 0.4 || anchor !== l.anchor
    if (changed) {
      moved++
      log.push(
        `  ${l.cls.replace("im-", "").replace("-label", "")} "${unescapeXml(l.text)}": (${l.x},${l.y},${l.anchor}) -> (${roundedX},${roundedY},${anchor}) [${slot}]`,
      )
    }
    let nextTag = setAttr(l.openTag, "x", String(roundedX))
    nextTag = setAttr(nextTag, "y", String(roundedY))
    nextTag = setAttr(nextTag, "text-anchor", anchor)
    nextTag = setAttr(nextTag, "data-auto-slot", slot)
    updates.set(l.full, `${nextTag}${l.text}</text>`)
    placedBoxes.push(estimateLabelBox(l.cls, l.text, roundedX, roundedY, anchor))
  }

  // 1. Place `.im-col-label` first (outer symmetric for vertical columns; top-left for stacked bands)
  const colLabels = allLabels.filter((l) => l.cls.includes("im-col-label") && !l.override)
  for (const l of colLabels) {
    const owner = smallestContainingRect(l.x, l.y, washRects)
    if (!owner) {
      placedBoxes.push(estimateLabelBox(l.cls, l.text, l.x, l.y, l.anchor))
      continue
    }
    const isBand = owner.w >= svgW * 0.7
    const isRightmostCol = !isBand && owner.x + owner.w >= svgW - 40 && owner.x > svgW * 0.35
    const leftCand = {
      x: owner.x + (isBand ? 18 : 14),
      y: owner.y + 23,
      anchor: "start",
      slot: "top-left",
    }
    const rightCand = {
      x: owner.x + owner.w - (isBand ? 18 : 14),
      y: owner.y + 23,
      anchor: "end",
      slot: "top-right",
    }
    const cands = isRightmostCol ? [rightCand, leftCand] : [leftCand, rightCand]
    let chosen = cands[0]
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i]
      if (
        isClear(
          estimateLabelBox(l.cls, l.text, c.x, c.y, c.anchor),
          nodeBoxes,
          edgeSegs,
          placedBoxes,
          svgW,
        )
      ) {
        chosen = c
        if (i > 0) fallbacks++
        break
      }
    }
    applyChoice(l, chosen.x, chosen.y, chosen.anchor, chosen.slot)
  }

  // 2. Place `.im-comp-label` in divider-paired groups so both sides of a dividing line
  //    share the same alignment (`left` margin by default; slide right along left half;
  //    then `right` margin) whenever both fit cleanly.
  const compLabels = allLabels
    .filter((l) => l.cls.includes("im-comp-label") && !l.override)
    .sort((a, b) => a.y - b.y)

  // Parse horizontal compartment dividers (length > 200)
  const dividers = [...raw.matchAll(/<line\b[^>]*>/gi)]
    .map((m) => ({
      y1: Number(attr(m[0], "y1")),
      y2: Number(attr(m[0], "y2")),
      x1: Number(attr(m[0], "x1")),
      x2: Number(attr(m[0], "x2")),
    }))
    .filter((l) => Math.abs(l.y1 - l.y2) < 1 && l.x2 - l.x1 > 200)
    .map((l) => l.y1)
    .sort((a, b) => a - b)

  // Merge double-line dividers (like nuclear envelope y=72/76 or y=840/844)
  const mergedDivs = []
  for (const d of dividers) {
    if (mergedDivs.length && d - mergedDivs[mergedDivs.length - 1].y2 <= 10) {
      mergedDivs[mergedDivs.length - 1].y2 = d
    } else {
      mergedDivs.push({ y1: d, y2: d })
    }
  }

  const compGroups = []
  const usedComp = new Set()
  for (const d of mergedDivs) {
    const members = compLabels.filter(
      (l) => !usedComp.has(l) && l.y >= d.y1 - 20 && l.y <= d.y2 + 28,
    )
    if (members.length) {
      members.forEach((m) => usedComp.add(m))
      compGroups.push(members)
    }
  }
  for (const l of compLabels) {
    if (!usedComp.has(l)) compGroups.push([l])
  }

  function buildCompCandidates(group) {
    const maxW = Math.max(...group.map((l) => estimateLabelBox(l.cls, l.text, 0, l.y, "start").w))
    const blockXs = []
    for (const l of group) {
      const bandBox = { x1: 0, y1: l.y - 10.5, x2: svgW, y2: l.y + 3 }
      for (const b of slotBlockers(bandBox, nodeBoxes, edgeSegs, placedBoxes, svgW)) {
        if (typeof b === "object") blockXs.push(b)
      }
    }
    const cands = [{ x: 28, anchor: "start", slot: "left" }]
    const leftJumps = [...new Set(blockXs.map((b) => Math.ceil(b.x2 + 10)))]
      .filter((x) => x > 28 && x + maxW <= svgW * 0.52)
      .sort((a, b) => a - b)
    for (const x of leftJumps) cands.push({ x, anchor: "start", slot: `left-slide(${x})` })
    cands.push({ x: 22, anchor: "start", slot: "left-tight" })
    cands.push({ x: svgW - 28, anchor: "end", slot: "right-fallback" })
    const rightJumps = [...new Set(blockXs.map((b) => Math.floor(b.x1 - 10)))]
      .filter((x) => x < svgW - 28 && x - maxW >= svgW * 0.48)
      .sort((a, b) => b - a)
    for (const x of rightJumps) cands.push({ x, anchor: "end", slot: `right-slide(${x})` })
    for (let x = 28; x + maxW <= svgW - 28; x += 12) {
      cands.push({ x, anchor: "start", slot: `scan(${x})` })
    }
    return cands
  }

  for (const group of compGroups) {
    const cands = buildCompCandidates(group)
    let chosenGroup = null
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i]
      if (
        group.every((l) =>
          isClear(
            estimateLabelBox(l.cls, l.text, c.x, l.y, c.anchor),
            nodeBoxes,
            edgeSegs,
            placedBoxes,
            svgW,
          ),
        )
      ) {
        chosenGroup = { ...c, fallback: i > 0 }
        break
      }
    }
    if (chosenGroup) {
      if (chosenGroup.fallback) fallbacks += group.length
      for (const l of group)
        applyChoice(l, chosenGroup.x, l.y, chosenGroup.anchor, chosenGroup.slot)
      continue
    }
    // Fall back to placing each member independently if no shared x fits the whole pair
    for (const l of group) {
      const singleCands = buildCompCandidates([l])
      let chosen = null
      for (let i = 0; i < singleCands.length; i++) {
        const c = singleCands[i]
        if (
          isClear(
            estimateLabelBox(l.cls, l.text, c.x, l.y, c.anchor),
            nodeBoxes,
            edgeSegs,
            placedBoxes,
            svgW,
          )
        ) {
          chosen = c
          if (i > 0) fallbacks++
          break
        }
      }
      if (!chosen) {
        log.push(
          `  WARN no clear slot for comp "${unescapeXml(l.text)}" y=${l.y}; keeping (${l.x},${l.y},${l.anchor})`,
        )
        placedBoxes.push(estimateLabelBox(l.cls, l.text, l.x, l.y, l.anchor))
        continue
      }
      applyChoice(l, chosen.x, l.y, chosen.anchor, chosen.slot)
    }
  }

  // 3. Place `.im-terr-label` (default top-left inside smallest containing wash rect)
  const terrLabels = allLabels.filter((l) => l.cls.includes("im-terr-label") && !l.override)
  for (const l of terrLabels) {
    const owner = smallestContainingRect(l.x, l.y, washRects)
    if (!owner) {
      placedBoxes.push(estimateLabelBox(l.cls, l.text, l.x, l.y, l.anchor))
      continue
    }
    const cands = [
      { x: owner.x + 12, y: owner.y + 17, anchor: "start", slot: "top-left" },
      { x: owner.x + owner.w - 12, y: owner.y + 17, anchor: "end", slot: "top-right" },
      { x: owner.x + 12, y: owner.y + owner.h - 10, anchor: "start", slot: "bottom-left" },
      { x: owner.x + owner.w - 12, y: owner.y + owner.h - 10, anchor: "end", slot: "bottom-right" },
      { x: owner.x + owner.w / 2, y: owner.y + 17, anchor: "middle", slot: "top-center" },
      {
        x: owner.x + owner.w / 2,
        y: owner.y + owner.h - 10,
        anchor: "middle",
        slot: "bottom-center",
      },
    ]
    let chosen = null
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i]
      if (
        isClear(
          estimateLabelBox(l.cls, l.text, c.x, c.y, c.anchor),
          nodeBoxes,
          edgeSegs,
          placedBoxes,
          svgW,
        )
      ) {
        chosen = c
        if (i > 0) fallbacks++
        break
      }
    }
    if (!chosen) {
      log.push(
        `  WARN no clear wash slot for terr "${unescapeXml(l.text)}"; keeping (${l.x},${l.y},${l.anchor})`,
      )
      placedBoxes.push(estimateLabelBox(l.cls, l.text, l.x, l.y, l.anchor))
      continue
    }
    applyChoice(l, chosen.x, chosen.y, chosen.anchor, chosen.slot)
  }

  let updated = raw
  for (const [oldTag, newTag] of updates.entries()) {
    updated = updated.replace(oldTag, newTag)
  }
  if (!CHECK_ONLY && updated !== raw) {
    fs.writeFileSync(filePath, updated, "utf8")
  }
  return { file: path.basename(filePath), total: allLabels.length, moved, fallbacks, locked, log }
}

const files = fs
  .readdirSync(MAPS_DIR)
  .filter((f) => f.endsWith(".svg"))
  .filter((f) => FILTER.size === 0 || FILTER.has(f.replace(/\.svg$/i, "").toLowerCase()))
  .sort()

for (const f of files) {
  const rep = processMap(path.join(MAPS_DIR, f))
  console.log(
    `${rep.file}: labels=${rep.total} moved=${rep.moved} fallbacks=${rep.fallbacks} locked=${rep.locked}`,
  )
  for (const line of rep.log) console.log(line)
}
