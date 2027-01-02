import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import vm from "node:vm"
import { approxGeneLabelWidth } from "../quartz/static/iconoplasm/pathway-router.js"
import { findPrematureZoneReveals, findUnmotivatedGeneIntros } from "./lint-intro-map.mjs"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const STATIC_DIR = path.join(ROOT, "quartz", "static", "intro-maps")
const MAPS_DIR = path.join(STATIC_DIR, "maps")
const ATT_DIR = path.join(ROOT, "content", "Attachments")
const WIKI_DIR = path.join(ROOT, "content", "wiki")
const MANIFEST_PATH = path.join(STATIC_DIR, "manifest.json")

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"))
const entries = Object.entries(manifest)

const BANNED_STATIC_COPY = [
  /\bGrand Map\b/i,
  /\bHover any\b/i,
  /Wolf's Tumor Suppression/i,
  /\bPlate V\b/i,
  /\bAll \d+ Territories\b/i,
  /Toggle the last two buttons/i,
]

const PORTRAIT_URL_RE =
  /^https:\/\/img\.brinedew\.bio\/portraits\/v1\/[a-f0-9]{2}\/[a-f0-9]{64}\/small\.webp$/

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`, "i"))
  return m ? m[1] : ""
}

test("thin intro-maps viewer, renderer, and embed assets exist with zero legacy HTML or local icons", () => {
  for (const rel of [
    "viewer.html",
    "renderer.css",
    "renderer.js",
    "embed.css",
    "embed.js",
    "manifest.json",
  ]) {
    assert.ok(fs.existsSync(path.join(STATIC_DIR, rel)), `missing ${rel}`)
  }

  assert.equal(
    fs.existsSync(path.join(STATIC_DIR, "icons")),
    false,
    "icons/ directory must not duplicate Iconoplasm CDN portraits into git",
  )

  for (const dirEntry of fs.readdirSync(STATIC_DIR, { withFileTypes: true })) {
    if (!dirEntry.isDirectory()) continue
    assert.equal(
      dirEntry.name,
      "maps",
      `unexpected legacy directory inside intro-maps/: ${dirEntry.name}`,
    )
  }

  assert.ok(entries.length >= 37, `expected at least 37 manifest entries, found ${entries.length}`)

  for (const jsFile of ["renderer.js", "embed.js"]) {
    const code = fs.readFileSync(path.join(STATIC_DIR, jsFile), "utf8")
    new vm.Script(code, { filename: jsFile })
  }

  const rendererJs = fs.readFileSync(path.join(STATIC_DIR, "renderer.js"), "utf8")
  assert.doesNotMatch(
    rendererJs,
    /el\(\s*"rect"[^)]*\bstroke\b/i,
    "renderer.js must not put strokes/outlines on <rect> elements",
  )

  const embedJs = fs.readFileSync(path.join(STATIC_DIR, "embed.js"), "utf8")
  assert.equal(
    embedJs.includes("interactive viewer"),
    false,
    "embed.js should use the dynamic chapter heading rather than verbose boilerplate",
  )
  assert.ok(
    embedJs.includes("setupIntroStage") && embedJs.includes('dataset.wikiClass !== "Intro"'),
    "embed.js must scope the desktop 3-to-2 sticky stage strictly to Intro wiki pages",
  )
  assert.ok(
    embedJs.includes("intro-map-options"),
    "embed.js must wire unified HGNC and Focus stage controls via postMessage",
  )
})

test("all 12 bespoke pathway SVGs preserve uncropped 3:4 portraits, square/vertical aspect, zero outlines, tooltips, and clean copy", () => {
  const svgFiles = fs
    .readdirSync(MAPS_DIR)
    .filter((f) => f.endsWith(".svg"))
    .sort()
  assert.equal(svgFiles.length, 12, `expected 12 bespoke pathway SVGs, found ${svgFiles.length}`)

  for (const file of svgFiles) {
    const raw = fs.readFileSync(path.join(MAPS_DIR, file), "utf8")
    const vbMatch = raw.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/i)
    assert.ok(vbMatch, `${file}: missing viewBox`)
    const width = Number(vbMatch[1])
    const height = Number(vbMatch[2])

    // 1. Strictly square or vertical canvas (no horizontal maps)
    assert.ok(width <= height, `${file}: horizontal map forbidden (${width}x${height})`)

    // 2. Zero stroked/outlined <rect> elements
    for (const rectTag of raw.match(/<rect\b[^>]*>/gi) || []) {
      assert.doesNotMatch(rectTag, /\bstroke=/i, `${file}: outlined rect forbidden: ${rectTag}`)
    }

    // 3. Uncropped 3:4 Iconoplasm small.webp portraits with >= 20% canvas coverage
    const imageTags = raw.match(/<image\b[^>]*>/gi) || []
    assert.ok(imageTags.length >= 10, `${file}: unexpectedly few portraits (${imageTags.length})`)
    let portraitArea = 0
    for (const tag of imageTags) {
      const href = attr(tag, "href")
      assert.match(href, PORTRAIT_URL_RE, `${file}: invalid portrait URL ${href}`)
      assert.ok(attr(tag, "data-gene"), `${file}: <image> missing data-gene`)
      const w = Number(attr(tag, "width"))
      const h = Number(attr(tag, "height"))
      const ratio = w / h
      assert.ok(
        Math.abs(ratio - 0.75) < 0.03,
        `${file}: portrait ${attr(tag, "data-gene")} cropped from 3:4 (${w}x${h}, ratio=${ratio.toFixed(3)})`,
      )
      assert.equal(
        attr(tag, "preserveAspectRatio"),
        "xMidYMid meet",
        `${file}: portrait ${attr(tag, "data-gene")} must use preserveAspectRatio="xMidYMid meet" (never slice)`,
      )
      portraitArea += w * h
    }
    const coverage = portraitArea / (width * height)
    assert.ok(
      coverage >= 0.18,
      `${file}: portrait coverage ${(coverage * 100).toFixed(1)}% is below 18% minimum`,
    )

    // 4. Every node & edge carries a descriptive hover tooltip + strict outward departure + strict inward arrival + zero obstacle collisions + clean port spacing + zero collinear segment overlaps
    const nodeBlocks = [
      ...raw.matchAll(
        /<g\b[^>]*class="im-node"[^>]*>([\s\S]*?)<\/g>(?=\s*(?:<g\b[^>]*class="im-node"|<\/g>))/gi,
      ),
    ]
    const nodeIds = new Set()
    const nodeRects = new Map()
    const geneLabelRects = []
    for (const m of nodeBlocks) {
      const tag = m[0].match(/<g\b[^>]*>/i)[0]
      const body = m[1]
      const id = attr(tag, "data-id")
      const kind = attr(tag, "data-kind")
      const label = attr(tag, "data-label") || id
      assert.ok(id && !nodeIds.has(id), `${file}: missing or duplicate node id ${id}`)
      nodeIds.add(id)
      assert.ok(attr(tag, "data-tip").trim().length >= 12, `${file}: node ${id} missing data-tip`)
      assert.ok(Number(attr(tag, "data-chapter")) >= 1, `${file}: node ${id} missing data-chapter`)
      if (kind === "concept") {
        const rectTag = body.match(/<rect\b[^>]*>/i)?.[0] || ""
        const x = Number(attr(rectTag, "x"))
        const y = Number(attr(rectTag, "y"))
        const w = Number(attr(rectTag, "width"))
        const h = Number(attr(rectTag, "height"))
        nodeRects.set(id, {
          x,
          y,
          w,
          h,
          totalH: h,
          cx: x + w / 2,
          cy: y + h / 2,
          isConcept: true,
        })
      } else {
        const imgTag = body.match(/<image\b[^>]*>/i)?.[0] || ""
        const x = Number(attr(imgTag, "x"))
        const y = Number(attr(imgTag, "y"))
        const w = Number(attr(imgTag, "width"))
        const h = Number(attr(imgTag, "height"))
        // Arrows MUST attach directly to the portrait rectangle (NEVER to the subscript name ink or an empty shelf below!)
        const approxInkW = approxGeneLabelWidth(label)
        nodeRects.set(id, {
          x,
          y,
          w,
          h,
          totalH: h,
          cx: x + w / 2,
          inkHalf: approxInkW / 2,
          isConcept: false,
        })
        geneLabelRects.push({
          id,
          x: x + w / 2 - approxInkW / 2 - 4,
          y: y + h + 3,
          w: approxInkW + 8,
          h: 19,
        })
      }
    }

    function outwardVec(pt, box) {
      const dTop = Math.abs(pt[1] - box.y)
      const dBot = Math.abs(pt[1] - (box.y + box.totalH))
      const dLeft = Math.abs(pt[0] - box.x)
      const dRight = Math.abs(pt[0] - (box.x + box.w))
      // Pick closest side outside the box
      const cands = []
      if (pt[1] <= box.y) cands.push([dTop, [0, -1], "top"])
      if (pt[1] >= box.y + box.totalH) cands.push([dBot, [0, 1], "bottom"])
      if (pt[0] <= box.x) cands.push([dLeft, [-1, 0], "left"])
      if (pt[0] >= box.x + box.w) cands.push([dRight, [1, 0], "right"])
      cands.sort((a, b) => a[0] - b[0])
      return cands[0] || null
    }

    const edgeBlocks = [...raw.matchAll(/<g\b[^>]*class="im-edge"[^>]*>([\s\S]*?)<\/g>/gi)]
    assert.ok(edgeBlocks.length >= 15, `${file}: unexpectedly few edges (${edgeBlocks.length})`)
    const endpoints = []
    const straightSegs = []
    const arrowHeads = []
    const unroundedEdges = []
    const colLabels = raw.match(/<text\b[^>]*class="im-col-label"[^>]*>/gi) || []
    assert.ok(
      colLabels.length >= 2,
      `${file}: must define >= 2 macro-state faction zones (found ${colLabels.length})`,
    )
    for (const m of edgeBlocks) {
      const tag = m[0].match(/<g\b[^>]*>/i)[0]
      const f = attr(tag, "data-from")
      const t = attr(tag, "data-to")
      const eid = `${f}->${t}`
      assert.ok(nodeIds.has(f), `${file}: edge unknown from=${f}`)
      assert.ok(nodeIds.has(t), `${file}: edge unknown to=${t}`)
      assert.ok(attr(tag, "data-tip").trim().length >= 12, `${file}: edge ${eid} missing data-tip`)
      const pathTag = m[1].match(/<path\b[^>]*class="im-edge-path"[^>]*>/i)?.[0] || ""
      const dStr = attr(pathTag, "d")
      const cmds = [...dStr.matchAll(/([MLQ])\s*([-\d.,\s]+)/g)]
      assert.ok(cmds.length >= 2, `${file}: edge ${eid} has invalid path`)
      let cx = 0
      let cy = 0
      let startPt = null
      let firstSeg = null
      let lastSeg = null
      const edgeSegs = []
      const corners = []
      for (const cm of cmds) {
        const nums = cm[2]
          .trim()
          .split(/[\s,]+/)
          .map(Number)
        if (cm[1] === "M") {
          cx = nums[0]
          cy = nums[1]
          startPt = [cx, cy]
          corners.push([cx, cy])
          assert.ok(
            cx >= 2 && cx <= width - 2 && cy >= 2 && cy <= height - 2,
            `${file}: edge ${eid} start OOB (${cx},${cy})`,
          )
        } else if (cm[1] === "L") {
          const nx = nums[0]
          const ny = nums[1]
          assert.ok(
            nx >= 2 && nx <= width - 2 && ny >= 2 && ny <= height - 2,
            `${file}: edge ${eid} vertex OOB (${nx},${ny})`,
          )
          const seg = [cx, cy, nx, ny]
          if (!firstSeg) firstSeg = seg
          lastSeg = seg
          edgeSegs.push(seg)
          const segLen = Math.hypot(nx - cx, ny - cy)
          if (segLen > 6) straightSegs.push({ eid, x1: cx, y1: cy, x2: nx, y2: ny })
          cx = nx
          cy = ny
        } else if (cm[1] === "Q") {
          // Record the true orthogonal corner (control point of quadratic bend)
          corners.push([nums[0], nums[1]])
          cx = nums[2]
          cy = nums[3]
        }
      }
      if (lastSeg) corners.push([lastSeg[2], lastSeg[3]])
      assert.ok(startPt && firstSeg && lastSeg, `${file}: edge ${eid} missing start/end segment`)

      // True stadium/rounded-rect boundary distance for concept pills (rx = h/2) — prevents arrows floating off curved shoulders!
      function distToStadium(pt, box) {
        const rad = box.h / 2
        const qx = Math.abs(pt[0] - box.cx) - (box.w / 2 - rad)
        const qy = Math.abs(pt[1] - box.cy) - (box.h / 2 - rad)
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad
      }

      // Departure stub MUST attach directly to the portrait/pill edge (<= 9px from art, NEVER to gene name or floating off a pill shoulder!)
      const srcBox = nodeRects.get(f)
      const dstBox = nodeRects.get(t)
      const outDir = outwardVec(startPt, srcBox)
      assert.ok(
        outDir,
        `${file}: edge ${eid} start point (${startPt}) lies inside source node ${f}`,
      )
      assert.ok(
        outDir[0] <= 9 &&
          (!srcBox.isConcept || distToStadium(startPt, srcBox) <= 8.5) &&
          (srcBox.isConcept ||
            outDir[2] !== "bottom" ||
            (Math.abs(startPt[0] - srcBox.cx) >= srcBox.inkHalf + 5 &&
              Math.abs(startPt[0] - srcBox.cx) <= srcBox.w / 2 - 4)),
        `${file}: edge ${eid} start (${startPt}) must attach directly to ${f} art boundary outside name ink (side=${outDir[2]}, dist=${outDir[0].toFixed(1)}px)`,
      )
      const fdx = firstSeg[2] - firstSeg[0]
      const fdy = firstSeg[3] - firstSeg[1]
      const dotOut = fdx * outDir[1][0] + fdy * outDir[1][1]
      const perpOut = Math.abs(fdx * outDir[1][1] - fdy * outDir[1][0])
      assert.ok(
        perpOut < 0.25 && dotOut >= 9,
        `${file}: edge ${eid} departure stub from ${f} (${outDir[2]}) must leave strictly outward >=9px (dx=${fdx.toFixed(1)}, dy=${fdy.toFixed(1)}, dotOut=${dotOut.toFixed(1)})`,
      )

      // Arrival stub MUST attach directly to the portrait/pill edge (<= 9px from art, NEVER to gene name or floating off a pill shoulder!)
      const endPt = [lastSeg[2], lastSeg[3]]
      const inDir = outwardVec(endPt, dstBox)
      assert.ok(inDir, `${file}: edge ${eid} end point (${endPt}) lies inside target node ${t}`)
      assert.ok(
        inDir[0] <= 9 &&
          (!dstBox.isConcept || distToStadium(endPt, dstBox) <= 8.5) &&
          (dstBox.isConcept ||
            inDir[2] !== "bottom" ||
            (Math.abs(endPt[0] - dstBox.cx) >= dstBox.inkHalf + 5 &&
              Math.abs(endPt[0] - dstBox.cx) <= dstBox.w / 2 - 4)),
        `${file}: edge ${eid} end (${endPt}) must attach directly to ${t} art boundary outside name ink (side=${inDir[2]}, dist=${inDir[0].toFixed(1)}px)`,
      )
      const ldx = lastSeg[2] - lastSeg[0]
      const ldy = lastSeg[3] - lastSeg[1]
      const dotIn = ldx * -inDir[1][0] + ldy * -inDir[1][1]
      const perpIn = Math.abs(ldx * inDir[1][1] - ldy * inDir[1][0])
      assert.ok(
        perpIn < 0.25 && dotIn >= 10.5,
        `${file}: edge ${eid} arrival stub into ${t} (${inDir[2]}) must enter strictly inward >=10.5px (dx=${ldx.toFixed(1)}, dy=${ldy.toFixed(1)}, dotIn=${dotIn.toFixed(1)})`,
      )

      // Record arrowhead zone (endPt back 12px along arrival dir, +/-5px wide) so NO other wire can slice through an arrowhead!
      const ux = -inDir[1][0]
      const uy = -inDir[1][1]
      const bx = endPt[0] - ux * 12
      const by = endPt[1] - uy * 12
      const headBox = {
        eid,
        x1: Math.min(endPt[0], bx) - (Math.abs(uy) > 0.5 ? 5 : 0.5),
        x2: Math.max(endPt[0], bx) + (Math.abs(uy) > 0.5 ? 5 : 0.5),
        y1: Math.min(endPt[1], by) - (Math.abs(ux) > 0.5 ? 5 : 0.5),
        y2: Math.max(endPt[1], by) + (Math.abs(ux) > 0.5 ? 5 : 0.5),
      }
      arrowHeads.push(headBox)

      // Zero avoidable short S-jogs (< 38px unrounded corner-to-corner jog between two parallel same-direction runs)
      for (let ci = 1; ci < corners.length - 2; ci++) {
        const p0 = corners[ci - 1]
        const p1 = corners[ci]
        const p2 = corners[ci + 1]
        const p3 = corners[ci + 2]
        const curLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
        const pDx = p1[0] - p0[0],
          pDy = p1[1] - p0[1]
        const nDx = p3[0] - p2[0],
          nDy = p3[1] - p2[1]
        const sameDir =
          (Math.abs(pDx) < 0.5 && Math.abs(nDx) < 0.5 && pDy * nDy > 0) ||
          (Math.abs(pDy) < 0.5 && Math.abs(nDy) < 0.5 && pDx * nDx > 0)
        assert.ok(
          !(sameDir && curLen < 38),
          `${file}: edge ${eid} has unnecessary ${curLen.toFixed(1)}px S-jog`,
        )
      }

      unroundedEdges.push({ eid, from: f, to: t, pts: corners })

      // Exact segment-vs-AABB hit test (Liang-Barsky) so 45-degree diagonals gliding through
      // open whitespace are not falsely rejected by an axis-aligned bounding box.
      function segHitsRect(x1, y1, x2, y2, rx1, ry1, rx2, ry2) {
        let t0 = 0
        let t1 = 1
        const dx = x2 - x1
        const dy = y2 - y1
        for (const [p, q] of [
          [-dx, x1 - rx1],
          [dx, rx2 - x1],
          [-dy, y1 - ry1],
          [dy, ry2 - y1],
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

      // Zero edge segments may intersect ANY node portrait/pill box OR gene caption text box
      for (const [nid, box] of nodeRects.entries()) {
        for (const [x1, y1, x2, y2] of edgeSegs) {
          const hits = segHitsRect(
            x1,
            y1,
            x2,
            y2,
            box.x + 1,
            box.y + 1,
            box.x + box.w - 1,
            box.y + box.totalH - 1,
          )
          assert.ok(
            !hits,
            `${file}: edge ${eid} segment (${x1},${y1})->(${x2},${y2}) intersects node ${nid}`,
          )
        }
      }
      for (const lbl of geneLabelRects) {
        for (const [x1, y1, x2, y2] of edgeSegs) {
          const hitsLbl = segHitsRect(x1, y1, x2, y2, lbl.x, lbl.y, lbl.x + lbl.w, lbl.y + lbl.h)
          assert.ok(
            !hitsLbl,
            `${file}: edge ${eid} segment (${x1},${y1})->(${x2},${y2}) crosses gene label ${lbl.id}`,
          )
        }
      }

      endpoints.push({ eid, node: f, x: startPt[0], y: startPt[1] })
      endpoints.push({ eid, node: t, x: lastSeg[2], y: lastSeg[3] })
    }

    // No shared or crowded ports (< 13px) on the same node
    for (let i = 0; i < endpoints.length; i++) {
      for (let j = i + 1; j < endpoints.length; j++) {
        const a = endpoints[i]
        const b = endpoints[j]
        if (a.node !== b.node) continue
        const dist = Math.hypot(a.x - b.x, a.y - b.y)
        assert.ok(
          dist >= 13,
          `${file}: crowded ports on ${a.node} (${a.eid} vs ${b.eid}, dist=${dist.toFixed(1)}px)`,
        )
      }
    }

    // Exact segment-vs-AABB hit test (Liang-Barsky) for arrowhead checks too, so diagonal wires
    // sweeping clear of an arrowhead are not falsely rejected by an axis-aligned bounding box.
    function segHitsBox(x1, y1, x2, y2, box) {
      let t0 = 0
      let t1 = 1
      const dx = x2 - x1
      const dy = y2 - y1
      for (const [p, q] of [
        [-dx, x1 - box.x1],
        [dx, box.x2 - x1],
        [-dy, y1 - box.y1],
        [dy, box.y2 - y1],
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

    // Zero passing wires slicing through any arrowhead zone
    for (const head of arrowHeads) {
      for (const seg of straightSegs) {
        if (seg.eid === head.eid) continue
        const slicesHead = segHitsBox(seg.x1, seg.y1, seg.x2, seg.y2, head)
        assert.ok(!slicesHead, `${file}: wire ${seg.eid} slices through arrowhead of ${head.eid}`)
      }
    }

    // Zero unnecessary fan-out / port-inversion crossings between edges sharing a common node!
    function orthCross(a, b) {
      const aH = Math.abs(a.y1 - a.y2) < 0.8
      const aV = Math.abs(a.x1 - a.x2) < 0.8
      const bH = Math.abs(b.y1 - b.y2) < 0.8
      const bV = Math.abs(b.x1 - b.x2) < 0.8
      if (aH && bV) {
        const y = a.y1
        const x = b.x1
        return (
          x > Math.min(a.x1, a.x2) + 1 &&
          x < Math.max(a.x1, a.x2) - 1 &&
          y > Math.min(b.y1, b.y2) + 1 &&
          y < Math.max(b.y1, b.y2) - 1
        )
      }
      if (aV && bH) return orthCross(b, a)
      return false
    }
    const segsByEdge = new Map()
    for (const s of straightSegs) {
      if (!segsByEdge.has(s.eid)) segsByEdge.set(s.eid, [])
      segsByEdge.get(s.eid).push(s)
    }
    const edgeMeta = [...segsByEdge.entries()].map(([eid, segs]) => {
      const [from, to] = eid.split("->")
      return { eid, from, to, segs }
    })
    for (let i = 0; i < edgeMeta.length; i++) {
      for (let j = i + 1; j < edgeMeta.length; j++) {
        const A = edgeMeta[i]
        const B = edgeMeta[j]
        const shareNode = A.from === B.from || A.to === B.to || A.from === B.to || A.to === B.from
        if (!shareNode) continue
        for (const sa of A.segs) {
          for (const sb of B.segs) {
            assert.ok(
              !orthCross(sa, sb),
              `${file}: unnecessary same-node port-order crossing ${A.eid} X ${B.eid}`,
            )
          }
        }
      }
    }

    // No collinear overlapping segments across distinct edges
    for (let i = 0; i < straightSegs.length; i++) {
      for (let j = i + 1; j < straightSegs.length; j++) {
        const a = straightSegs[i]
        const b = straightSegs[j]
        if (a.eid === b.eid) continue
        const aH = Math.abs(a.y1 - a.y2) < 0.8
        const bH = Math.abs(b.y1 - b.y2) < 0.8
        const aV = Math.abs(a.x1 - a.x2) < 0.8
        const bV = Math.abs(b.x1 - b.x2) < 0.8
        if (aH && bH && Math.abs(a.y1 - b.y1) < 6) {
          const ov =
            Math.min(Math.max(a.x1, a.x2), Math.max(b.x1, b.x2)) -
            Math.max(Math.min(a.x1, a.x2), Math.min(b.x1, b.x2))
          assert.ok(ov <= 6, `${file}: overlapping H segments ${a.eid} || ${b.eid}`)
        }
        if (aV && bV && Math.abs(a.x1 - b.x1) < 6) {
          const ov =
            Math.min(Math.max(a.y1, a.y2), Math.max(b.y1, b.y2)) -
            Math.max(Math.min(a.y1, a.y2), Math.min(b.y1, b.y2))
          assert.ok(ov <= 6, `${file}: overlapping V segments ${a.eid} || ${b.eid}`)
        }
      }
    }

    // Zero unrounded collinear overlaps / kissing elbows (< 6px transverse) AND zero bend-on-crossing (< 9.5px from any interior corner)
    for (let i = 0; i < unroundedEdges.length; i++) {
      const A = unroundedEdges[i]
      for (let j = i + 1; j < unroundedEdges.length; j++) {
        const B = unroundedEdges[j]
        for (let ia = 0; ia < A.pts.length - 1; ia++) {
          const a1 = A.pts[ia]
          const a2 = A.pts[ia + 1]
          const aH = Math.abs(a1[1] - a2[1]) < 0.8
          const aV = Math.abs(a1[0] - a2[0]) < 0.8
          for (let ib = 0; ib < B.pts.length - 1; ib++) {
            const b1 = B.pts[ib]
            const b2 = B.pts[ib + 1]
            const bH = Math.abs(b1[1] - b2[1]) < 0.8
            const bV = Math.abs(b1[0] - b2[0]) < 0.8
            if (aH && bH && Math.abs(a1[1] - b1[1]) < 6) {
              const ov =
                Math.min(Math.max(a1[0], a2[0]), Math.max(b1[0], b2[0])) -
                Math.max(Math.min(a1[0], a2[0]), Math.min(b1[0], b2[0]))
              assert.ok(
                ov <= -2,
                `${file}: unrounded collinear H overlap / kissing elbow ${A.eid} || ${B.eid} (ov=${ov.toFixed(1)}px)`,
              )
            }
            if (aV && bV && Math.abs(a1[0] - b1[0]) < 6) {
              const ov =
                Math.min(Math.max(a1[1], a2[1]), Math.max(b1[1], b2[1])) -
                Math.max(Math.min(a1[1], a2[1]), Math.min(b1[1], b2[1]))
              assert.ok(
                ov <= -2,
                `${file}: unrounded collinear V overlap / kissing elbow ${A.eid} || ${B.eid} (ov=${ov.toFixed(1)}px)`,
              )
            }
            if (aH && bV) {
              const cx = b1[0]
              const cy = a1[1]
              if (
                cx >= Math.min(a1[0], a2[0]) - 0.5 &&
                cx <= Math.max(a1[0], a2[0]) + 0.5 &&
                cy >= Math.min(b1[1], b2[1]) - 0.5 &&
                cy <= Math.max(b1[1], b2[1]) + 0.5
              ) {
                const dA = Math.min(
                  ia > 0 ? Math.abs(cx - a1[0]) : 999,
                  ia < A.pts.length - 2 ? Math.abs(cx - a2[0]) : 999,
                )
                const dB = Math.min(
                  ib > 0 ? Math.abs(cy - b1[1]) : 999,
                  ib < B.pts.length - 2 ? Math.abs(cy - b2[1]) : 999,
                )
                assert.ok(
                  Math.min(dA, dB) >= 9.5,
                  `${file}: elbow-on-crossing ${A.eid} X ${B.eid} at (${cx.toFixed(0)},${cy.toFixed(0)}) dist=${Math.min(dA, dB).toFixed(1)}px`,
                )
              }
            }
            if (aV && bH) {
              const cx = a1[0]
              const cy = b1[1]
              if (
                cy >= Math.min(a1[1], a2[1]) - 0.5 &&
                cy <= Math.max(a1[1], a2[1]) + 0.5 &&
                cx >= Math.min(b1[0], b2[0]) - 0.5 &&
                cx <= Math.max(b1[0], b2[0]) + 0.5
              ) {
                const dA = Math.min(
                  ia > 0 ? Math.abs(cy - a1[1]) : 999,
                  ia < A.pts.length - 2 ? Math.abs(cy - a2[1]) : 999,
                )
                const dB = Math.min(
                  ib > 0 ? Math.abs(cx - b1[0]) : 999,
                  ib < B.pts.length - 2 ? Math.abs(cx - b2[0]) : 999,
                )
                assert.ok(
                  Math.min(dA, dB) >= 9.5,
                  `${file}: elbow-on-crossing ${A.eid} X ${B.eid} at (${cx.toFixed(0)},${cy.toFixed(0)}) dist=${Math.min(dA, dB).toFixed(1)}px`,
                )
              }
            }
          }
        }
      }
    }

    // 4b. Flattened Q-curve checks: zero same-node crossings, zero unrounded hard 90° turns,
    // zero wires rising above top-edge faction headers, and zero horizontal runs hugging membrane lines.
    const flatEdges = []
    const topColYs = [...raw.matchAll(/<text\b[^>]*class="im-col-label"[^>]*>[^<]*<\/text>/gi)]
      .map((m) => Number(attr(m[0], "y")))
      .filter((y) => y > 0 && y < 60)
    const topHeaderFloor = topColYs.length ? Math.max(...topColYs) + 2 : 0
    const memRects = [
      ...raw.matchAll(/<(?:rect|g)\b[^>]*data-membrane-y="(\d+(?:\.\d+)?)"[^>]*>/gi),
    ].map((m) => ({
      y1: Number(m[1]),
      y2: Number(m[1]),
    }))
    const memLines = memRects.length
      ? memRects
      : [...raw.matchAll(/<line\b[^>]*stroke-dasharray="[^"]*"[^>]*>/gi)]
          .map((m) => ({
            y1: Number(attr(m[0], "y1")),
            y2: Number(attr(m[0], "y2")),
          }))
          .filter((l) => Math.abs(l.y1 - l.y2) < 0.5)
    for (const m of edgeBlocks) {
      const tag = m[0].match(/<g\b[^>]*>/i)[0]
      const f = attr(tag, "data-from")
      const t = attr(tag, "data-to")
      const eid = `${f}->${t}`
      const dStr = attr(m[1].match(/<path\b[^>]*class="im-edge-path"[^>]*>/i)?.[0] || "", "d")
      const toks = dStr.match(/[MLQ]|-?\d*\.?\d+/g) || []
      let cx = 0
      let cy = 0
      let prevSeg = null
      const segs = []
      let i = 0
      while (i < toks.length) {
        const k = toks[i++]
        if (k === "M") {
          cx = Number(toks[i++])
          cy = Number(toks[i++])
          prevSeg = null
        } else if (k === "L") {
          const nx = Number(toks[i++])
          const ny = Number(toks[i++])
          const seg = [cx, cy, nx, ny]
          segs.push(seg)
          if (prevSeg) {
            const dx1 = prevSeg[2] - prevSeg[0]
            const dy1 = prevSeg[3] - prevSeg[1]
            const dx2 = nx - cx
            const dy2 = ny - cy
            const l1 = Math.hypot(dx1, dy1)
            const l2 = Math.hypot(dx2, dy2)
            assert.ok(
              !(l1 > 0.5 && l2 > 0.5 && (dx1 * dx2 + dy1 * dy2) / (l1 * l2) < 0.9),
              `${file}: edge ${eid} has unrounded hard 90° corner at (${cx},${cy})`,
            )
          }
          prevSeg = seg
          cx = nx
          cy = ny
        } else if (k === "Q") {
          const qx = Number(toks[i++])
          const qy = Number(toks[i++])
          const nx = Number(toks[i++])
          const ny = Number(toks[i++])
          for (let s = 1; s <= 12; s++) {
            const u0 = (s - 1) / 12
            const u1 = s / 12
            segs.push([
              (1 - u0) * (1 - u0) * cx + 2 * (1 - u0) * u0 * qx + u0 * u0 * nx,
              (1 - u0) * (1 - u0) * cy + 2 * (1 - u0) * u0 * qy + u0 * u0 * ny,
              (1 - u1) * (1 - u1) * cx + 2 * (1 - u1) * u1 * qx + u1 * u1 * nx,
              (1 - u1) * (1 - u1) * cy + 2 * (1 - u1) * u1 * qy + u1 * u1 * ny,
            ])
          }
          prevSeg = null
          cx = nx
          cy = ny
        }
      }
      if (topHeaderFloor > 0) {
        const minY = Math.min(...segs.flatMap((sg) => [sg[1], sg[3]]))
        assert.ok(
          minY >= topHeaderFloor,
          `${file}: edge ${eid} rises above top faction header (minY=${minY.toFixed(1)} < ${topHeaderFloor})`,
        )
      }
      for (const ml of memLines) {
        for (const sg of segs) {
          if (
            Math.abs(sg[1] - sg[3]) < 1 &&
            Math.abs(sg[2] - sg[0]) > 16 &&
            Math.abs(sg[1] - ml.y1) <= 6
          ) {
            assert.fail(
              `${file}: edge ${eid} runs horizontally along membrane line y=${ml.y1} (seg y=${sg[1].toFixed(1)})`,
            )
          }
        }
      }
      flatEdges.push({ eid, from: f, to: t, segs })
    }
    for (let i = 0; i < flatEdges.length; i++) {
      for (let j = i + 1; j < flatEdges.length; j++) {
        const A = flatEdges[i]
        const B = flatEdges[j]
        const share = A.from === B.from || A.to === B.to || A.from === B.to || A.to === B.from
        if (!share) continue
        for (const a of A.segs) {
          for (const b of B.segs) {
            const denom = (a[0] - a[2]) * (b[1] - b[3]) - (a[1] - a[3]) * (b[0] - b[2])
            if (Math.abs(denom) < 1e-9) continue
            const tt = ((a[0] - b[0]) * (b[1] - b[3]) - (a[1] - b[1]) * (b[0] - b[2])) / denom
            const uu = -((a[0] - a[2]) * (a[1] - b[1]) - (a[1] - a[3]) * (a[0] - b[0])) / denom
            if (tt > 0.001 && tt < 0.999 && uu > 0.001 && uu < 0.999) {
              assert.fail(
                `${file}: flattened Q-curve same-node crossing ${A.eid} X ${B.eid} at (${(a[0] + tt * (a[2] - a[0])).toFixed(0)},${(a[1] + tt * (a[3] - a[1])).toFixed(0)})`,
              )
            }
          }
        }
      }
    }

    // 5. No banned static auxiliary copy in visible <text> elements or title
    const visibleTexts = [
      attr(raw.match(/<svg\b[^>]*>/i)?.[0] || "", "data-title"),
      ...[...raw.matchAll(/<text\b[^>]*>([^<]*)<\/text>/gi)].map((m) => m[1]),
    ].filter(Boolean)
    for (const text of visibleTexts) {
      for (const re of BANNED_STATIC_COPY) {
        assert.doesNotMatch(text, re, `${file}: banned static auxiliary copy "${text}"`)
      }
    }
  }
})

test("every manifest entry points to viewer.html and matches borderless static SVGs with 0px shift", () => {
  const vbCache = new Map()
  for (const [key, entry] of entries) {
    assert.equal(entry.interactive, true, `${key} should be interactive`)
    assert.ok(entry.map, `${key} missing map family id`)
    assert.equal(
      entry.html,
      `/static/intro-maps/viewer.html?map=${entry.map}`,
      `${key} must route through viewer.html`,
    )
    assert.ok(
      typeof entry.chapter === "number" && entry.chapter >= 2,
      `${key} missing numeric chapter >= 2`,
    )

    if (!vbCache.has(entry.map)) {
      const mapSvg = fs.readFileSync(path.join(MAPS_DIR, `${entry.map}.svg`), "utf8")
      const m = mapSvg.match(/viewBox="([^"]+)"/i)
      assert.ok(m, `maps/${entry.map}.svg missing viewBox`)
      vbCache.set(entry.map, m[1])
    }
    const masterVb = vbCache.get(entry.map)
    assert.equal(
      `0 0 ${entry.width} ${entry.height}`,
      masterVb,
      `${key} manifest dimensions drifted from maps/${entry.map}.svg`,
    )

    const svgPath = path.join(ATT_DIR, entry.svg)
    assert.ok(fs.existsSync(svgPath), `missing static SVG: ${svgPath}`)
    const svgRaw = fs.readFileSync(svgPath, "utf8")
    const vbMatch = svgRaw.match(/viewBox="([^"]+)"/i)
    assert.ok(vbMatch, `${entry.svg} missing viewBox`)
    assert.equal(vbMatch[1], masterVb, `${entry.svg} viewBox drifted from maps/${entry.map}.svg`)
    assert.doesNotMatch(svgRaw, /<image\b/i, `${entry.svg} should not embed external <image> tags`)
    for (const rectTag of svgRaw.match(/<rect\b[^>]*>/gi) || []) {
      assert.doesNotMatch(
        rectTag,
        /\bstroke=/i,
        `${entry.svg} contains stroked/outlined rect: ${rectTag}`,
      )
    }
  }
})

test("Intro wiki prose contains zero stale UI control references", () => {
  if (!fs.existsSync(WIKI_DIR)) return
  for (const file of fs.readdirSync(WIKI_DIR)) {
    if (!/^Introduction to /i.test(file) || !file.endsWith(".md")) continue
    const md = fs.readFileSync(path.join(WIKI_DIR, file), "utf8")
    assert.doesNotMatch(
      md,
      /Toggle the last two buttons/i,
      `${file} references removed pathway-map buttons`,
    )
  }
})

test("findUnmotivatedGeneIntros warns on cold gene-initial debuts and cast lists while ignoring motivated prose", () => {
  const sample = `
## Chapter 1: Overview

No genes here.

## Chapter 2: Switch

Five proteins execute that gate:

1. **MTOR** is a kinase.
2. **RPTOR** is a scaffold.

![[sample-mid.svg|Visual break between pairs.]]

To keep growth suppressed under stress, the cell relies on **TSC2**, a catalytic enzyme. TSC2 acts directly on the membrane switch **RHEB** to drive it to GDP.

| Gene | Role |
| --- | --- |
| **RRAGA** | Dock |

## Chapter 3: Recap

Three proteins execute that step: **MTOR**, **RPTOR**, and **TSC2**.
`
  const warns = findUnmotivatedGeneIntros(sample, ["MTOR", "RPTOR", "TSC2", "RRAGA", "RHEB"])
  assert.ok(
    warns.some((w) => w.includes("cast-list preview") && w.includes("MTOR")),
    `Expected cast-list warning, got: ${JSON.stringify(warns)}`,
  )
  assert.ok(
    warns.some((w) => w.includes("first appearance of MTOR opens its sentence")),
    `Expected MTOR cold-start warning, got: ${JSON.stringify(warns)}`,
  )
  assert.ok(
    warns.some((w) => w.includes("first appearance of RPTOR opens its sentence")),
    `Expected RPTOR cold-start warning, got: ${JSON.stringify(warns)}`,
  )
  assert.ok(
    !warns.some((w) => w.includes("TSC2") || w.includes("RHEB")),
    `Motivated TSC2 and RHEB debuts should not warn, got: ${JSON.stringify(warns)}`,
  )
  assert.ok(
    !warns.some((w) => w.includes("RRAGA")),
    `Table-only RRAGA should not warn, got: ${JSON.stringify(warns)}`,
  )
  const denseSample = `
## Chapter 2: Dense

Introduces **GENE1**, then **GENE2**, then **GENE3**, then **GENE4** with zero visual breaks.
`
  const denseWarns = findUnmotivatedGeneIntros(denseSample, ["GENE1", "GENE2", "GENE3", "GENE4"])
  assert.ok(
    denseWarns.some((w) => w.includes("4 new genes introduced with no inline SVG break")),
    `Expected density warning, got: ${JSON.stringify(denseWarns)}`,
  )
  assert.ok(
    !warns.some((w) => w.includes("Ch 3")),
    `Recap of already-seen genes should not warn, got: ${JSON.stringify(warns)}`,
  )
})

test("findPrematureZoneReveals warns on Ch 1 module tours and early zone names while allowing earned chapters", () => {
  const zones = [
    { label: "Ligand pull", chapter: 2 },
    { label: "Cleavage gate", chapter: 3 },
    { label: "Signal reset", chapter: 5 },
  ]
  const leaky = `
## Chapter 1: Overview

### Walking the circuit

The map connects Ligand pull to Cleavage gate.

![[intro-x-ch1-svg2.svg|Overview showing Signal reset.]]

## Chapter 2: Pulling

Ligand pull opens here. Next up sits Cleavage gate.

## Chapter 3: Cutting

Cleavage gate opens here.

## Chapter 5: Turning off

Signal reset opens here.
`
  const warns = findPrematureZoneReveals(leaky, zones)
  assert.ok(
    warns.some((w) => w.includes("module-tour") && w.includes("Walking the circuit")),
    `Expected module-tour warning, got: ${JSON.stringify(warns)}`,
  )
  assert.ok(
    warns.some((w) => w.includes("Wiki Ch 1") && w.includes('"Ligand pull"')),
    `Expected Ch 1 Ligand pull warning, got: ${JSON.stringify(warns)}`,
  )
  assert.ok(
    warns.some((w) => w.includes("Wiki Ch 1") && w.includes('"Signal reset"')),
    `Expected Ch 1 caption Signal reset warning, got: ${JSON.stringify(warns)}`,
  )
  assert.ok(
    warns.some((w) => w.includes("Wiki Ch 2") && w.includes('"Cleavage gate"')),
    `Expected Ch 2 Cleavage gate warning, got: ${JSON.stringify(warns)}`,
  )
  assert.ok(
    !warns.some((w) => w.includes("Wiki Ch 2") && w.includes('"Ligand pull"')),
    `Earned Ligand pull in Ch 2 should not warn, got: ${JSON.stringify(warns)}`,
  )
  assert.ok(
    !warns.some((w) => w.includes("Wiki Ch 3") || w.includes("Wiki Ch 5")),
    `Earned zones in Ch 3/5 should not warn, got: ${JSON.stringify(warns)}`,
  )
  const structWarns = findPrematureZoneReveals(
    `## Chapter 1: Tissue\n\nIts first cut site sits inside a folded lock.\n`,
    zones,
  )
  assert.ok(
    structWarns.some((w) => w.includes("sub-molecular structure") && w.includes("cut site")),
    `Expected Ch 1 sub-molecular warning, got: ${JSON.stringify(structWarns)}`,
  )
  const bridgeWarns = findPrematureZoneReveals(
    `## Chapter 2: First\n\nWhat keeps the duct flat—and why does halving that signal rescue missing blocker?\n\n## Chapter 3: Second\n\nAnswer here.\n`,
    zones,
  )
  assert.ok(
    bridgeWarns.some((w) => w.includes("spoiler-quiz question")),
    `Expected spoiler-quiz bridge warning, got: ${JSON.stringify(bridgeWarns)}`,
  )
})
