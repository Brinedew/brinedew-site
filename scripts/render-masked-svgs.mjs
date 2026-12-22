// Renders all Chapter 2..N static fallback SVGs directly from each Intro family's
// single final master HTML map (pure element masking, 0px layout shift, vector HGNC mode).
import { createRequire } from "node:module"
import { createServer } from "node:http"
import { readFileSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"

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

const cfg = JSON.parse(readFileSync("quartz/static/intro-maps/fog-config.json", "utf8"))
const browser = await chromium.launch({ channel: "chrome" })
const ctx = await browser.newContext({
  viewport: { width: 1400, height: 1000 },
  deviceScaleFactor: 1,
})
const page = await ctx.newPage()

let rendered = 0

for (const [fam, fcfg] of Object.entries(cfg.families)) {
  await page.goto(`${origin}${fcfg.masterHtml}?stage=1&chapter=2`, { waitUntil: "load" })
  await page.evaluate(() => window.__introMaskReady)

  for (const [chStr, outFile] of Object.entries(fcfg.chapterSvgs || {})) {
    const svgText = await page.evaluate((ch) => {
      window.__introMaskApply(ch, { instant: true, hgnc: true })
      const liveSvg = document.querySelector("svg.intro-main-svg")
      const clone = liveSvg.cloneNode(true)
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg")
      clone.removeAttribute("style")

      // Collect inlined page + host CSS relevant to SVG elements
      let cssText = ""
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules || [])) {
            const t = rule.cssText
            if (
              /@import|@font-face|body|html\.is-stage/.test(t) &&
              !/intro-mask|intro-force-hgnc|intro-hgnc/.test(t)
            ) {
              continue
            }
            cssText += t + "\n"
          }
        } catch {}
      }

      // Sync computed opacity/display onto clone nodes & edges, and prune hidden elements & external images
      const liveEls = liveSvg.querySelectorAll("*")
      const cloneEls = clone.querySelectorAll("*")
      const toRemove = []
      for (let i = 0; i < liveEls.length && i < cloneEls.length; i++) {
        const le = liveEls[i]
        const ce = cloneEls[i]
        const cs = getComputedStyle(le)
        if (
          le.tagName.toLowerCase() === "image" ||
          cs.display === "none" ||
          parseFloat(cs.opacity) < 0.01 ||
          le.classList.contains("intro-mask-hidden") ||
          le.classList.contains("intro-mask-pip-hidden") ||
          le.classList.contains("portrait-view") ||
          le.classList.contains("icon-fallback")
        ) {
          toRemove.push(ce)
          continue
        }
        // Bake settled/new opacity cleanly onto visible nodes/edges
        if (le.classList.contains("intro-mask-node") || le.classList.contains("intro-mask-edge")) {
          const op = parseFloat(cs.opacity)
          if (op < 0.99) ce.setAttribute("opacity", op.toFixed(2))
          else ce.removeAttribute("opacity")
        }
        if (
          le.classList.contains("hgnc-box") ||
          le.classList.contains("hgnc-view") ||
          le.classList.contains("intro-hgnc-box")
        ) {
          ce.setAttribute("style", "display:inline;opacity:1;")
        }
      }
      for (const el of toRemove) el.remove()

      // Inject a clean <style> inside the SVG so standalone rendering matches host styling
      const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style")
      styleEl.textContent = cssText
      clone.insertBefore(styleEl, clone.firstChild)

      // Strip class hooks that reference html.* selectors no longer present in standalone SVG
      clone.setAttribute("class", "")
      return new XMLSerializer().serializeToString(clone)
    }, chStr)

    const dest = path.join(ATTACH, outFile)
    writeFileSync(dest, svgText, "utf8")
    rendered++
    console.log(`  wrote ${outFile} (${Math.round(svgText.length / 1024)} KB)`)
  }
}

console.log(`\nRendered ${rendered} zero-shift static SVGs.`)
await browser.close()
server.close()
