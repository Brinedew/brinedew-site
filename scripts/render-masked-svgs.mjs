// Renders all 37 Chapter 2..N static fallback SVGs directly from the centralized
// borderless viewer (/static/intro-maps/viewer.html?map=<fam>) in HGNC vector mode.
// Zero outlines, exact master viewBox per family (0px shift), zero external images.
import { createRequire } from "node:module"
import { createServer } from "node:http"
import { readFileSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { PATHWAY_TYPE_SCALE } from "../quartz/static/iconoplasm/pathway-router.js"

const require = createRequire(path.join(process.cwd(), "package.json"))
const { chromium } = require("playwright-core")

const ROOT = path.resolve("quartz")
const ATTACH = path.resolve("content/Attachments")
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
}

const server = createServer((req, res) => {
  const clean = decodeURIComponent(new URL(req.url, "http://local").pathname).replace(/^\/+/, "")
  const f = path.join(ROOT, clean)
  try {
    if (statSync(f).isFile()) {
      res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" })
      return res.end(readFileSync(f))
    }
  } catch {}
  res.writeHead(404)
  res.end()
})
await new Promise((r) => server.listen(0, "127.0.0.1", r))
const origin = `http://127.0.0.1:${server.address().port}`

const manifest = JSON.parse(readFileSync("quartz/static/intro-maps/manifest.json", "utf8"))
const mapArgIdx = process.argv.indexOf("--map")
const onlyMap = mapArgIdx >= 0 ? process.argv[mapArgIdx + 1] : null
const byMap = new Map()
for (const entry of Object.values(manifest)) {
  if (!entry.map) continue
  if (onlyMap && entry.map !== onlyMap) continue
  if (!byMap.has(entry.map)) byMap.set(entry.map, [])
  byMap.get(entry.map).push(entry)
}

const STANDALONE_SVG_CSS = `
svg { font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #ffffff; }
.im-edge-halo { fill: none; }
.im-edge-path { fill: none; opacity: 0.9; stroke-linecap: round; stroke-linejoin: round; }
.im-col-label { font-size: ${PATHWAY_TYPE_SCALE.colLabel}px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; }
.im-comp-label { font-size: ${PATHWAY_TYPE_SCALE.compLabel}px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; fill: #64748b; }
.im-terr-label { font-size: ${PATHWAY_TYPE_SCALE.terrLabel}px; font-weight: 700; }
.im-concept-label { font-size: ${PATHWAY_TYPE_SCALE.conceptLabel}px; font-weight: 700; text-anchor: middle; }
.im-hgnc-text { font-weight: 800; text-anchor: middle; }
`.trim()

const browser = await chromium.launch({ channel: "chrome" })
const ctx = await browser.newContext({
  viewport: { width: 1200, height: 1400 },
  deviceScaleFactor: 1,
})
const page = await ctx.newPage()

let rendered = 0

for (const [fam, entries] of byMap.entries()) {
  entries.sort((a, b) => a.chapter - b.chapter)
  await page.goto(`${origin}/static/intro-maps/viewer.html?map=${fam}&chapter=2&hgnc=1`, {
    waitUntil: "load",
  })
  await page.evaluate(() => window.__introMapReady)

  for (const entry of entries) {
    const svgText = await page.evaluate(
      ({ ch, css }) => {
        window.__introMapApply(ch, { instant: true, hgnc: true, focus: true })
        const liveSvg = document.querySelector("svg.im-svg")
        const clone = liveSvg.cloneNode(true)
        clone.setAttribute("xmlns", "http://www.w3.org/2000/svg")
        clone.removeAttribute("style")
        clone.removeAttribute("class")

        // Prune hidden elements, external portrait images, portrait wrappers, hit paths, and clipPaths
        const liveEls = liveSvg.querySelectorAll("*")
        const cloneEls = clone.querySelectorAll("*")
        const toRemove = []
        for (let i = 0; i < liveEls.length && i < cloneEls.length; i++) {
          const le = liveEls[i]
          const ce = cloneEls[i]
          const tag = le.tagName.toLowerCase()
          if (
            tag === "image" ||
            tag === "clippath" ||
            le.classList.contains("im-hidden") ||
            le.classList.contains("im-portrait-wrap") ||
            le.classList.contains("im-gene-label") ||
            le.classList.contains("im-edge-hit")
          ) {
            toRemove.push(ce)
            continue
          }
          if (
            le.classList.contains("im-node") ||
            le.classList.contains("im-edge") ||
            le.classList.contains("im-terr-label")
          ) {
            const op = parseFloat(getComputedStyle(le).opacity)
            if (op < 0.99) ce.setAttribute("opacity", op.toFixed(2))
            else ce.removeAttribute("opacity")
          }
          if (le.classList.contains("im-hgnc-box")) {
            ce.removeAttribute("style")
          }
        }
        for (const el of toRemove) el.remove()

        // Add crisp white canvas background behind everything so standalone SVG never turns transparent on dark backgrounds
        const vb = (clone.getAttribute("viewBox") || "0 0 960 1020").split(/\s+/)
        const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect")
        bgRect.setAttribute("x", "0")
        bgRect.setAttribute("y", "0")
        bgRect.setAttribute("width", vb[2])
        bgRect.setAttribute("height", vb[3])
        bgRect.setAttribute("fill", "#ffffff")

        const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style")
        styleEl.textContent = css
        clone.insertBefore(bgRect, clone.firstChild)
        clone.insertBefore(styleEl, clone.firstChild)

        return new XMLSerializer().serializeToString(clone)
      },
      { ch: entry.chapter, css: STANDALONE_SVG_CSS },
    )

    const dest = path.join(ATTACH, entry.svg)
    writeFileSync(dest, svgText, "utf8")
    rendered++
    console.log(`  wrote ${entry.svg} (${Math.round(svgText.length / 1024)} KB)`)
  }
}

console.log(`\nRendered ${rendered} borderless square/vertical static SVGs.`)
await browser.close()
server.close()
