/**
 * Generic headless Playwright render verifier for any built Quartz wiki article.
 *
 * Usage:
 *   node verify_article_render.mjs --slug <slug> --out <dir> [--public <public_dir>]
 */
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { pathToFileURL } from "node:url"

function parseArgs(argv) {
  const opts = { publicDir: path.resolve(process.cwd(), "public") }
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i]
    const val = argv[i + 1]
    if (key === "--slug" && val) {
      opts.slug = val
      i += 1
    } else if (key === "--out" && val) {
      opts.outDir = path.resolve(val)
      i += 1
    } else if (key === "--public" && val) {
      opts.publicDir = path.resolve(val)
      i += 1
    }
  }
  if (!opts.slug || !opts.outDir) {
    throw new Error(
      "Usage: node verify_article_render.mjs --slug <slug> --out <dir> [--public <dir>]",
    )
  }
  return opts
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".csv": "text/csv; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
}

function findBrowserExecutable() {
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ]
  const found = candidates.find((p) => fs.existsSync(p))
  if (!found) throw new Error("No Chromium/Edge executable found for Playwright render check")
  return found
}

function createStaticServer(publicDir) {
  return http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || "/").split("?")[0])
    let filePath = path.join(publicDir, urlPath === "/" ? "index.html" : urlPath)
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html")
    }
    if (!fs.existsSync(filePath) && fs.existsSync(`${filePath}.html`)) {
      filePath = `${filePath}.html`
    }
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404)
      res.end(`Not found: ${urlPath}`)
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" })
    fs.createReadStream(filePath).pipe(res)
  })
}

async function scrollToTopAndSettle(page) {
  await page.evaluate(async () => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" })
    if (document.fonts && document.fonts.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ])
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    window.scrollTo({ top: 0, left: 0, behavior: "instant" })
  })
  await page.waitForFunction(() => window.scrollY === 0, { timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(150)
}

async function setTheme(page, mode) {
  await page.evaluate((m) => {
    document.documentElement.setAttribute("saved-theme", m)
    localStorage.setItem("theme", m)
    document.dispatchEvent(new CustomEvent("themechange", { detail: { theme: m } }))
  }, mode)
  await page.waitForTimeout(450)
}

/** Capture SVG geometry/transforms/text and canvas pixels within a Vega figure for interaction checks. */
async function captureVegaVisualState(figLoc, page) {
  const root = (await figLoc.count()) > 0 ? figLoc : page.locator("body")
  return root.evaluate((el) => {
    const embeds = [...el.querySelectorAll(".vega-embed")]
    const scope = embeds.length > 0 ? embeds : [el]
    const svgTokens = scope.flatMap((embed) =>
      [...embed.querySelectorAll("path, circle, rect, line, text, g[transform]")].map((node) => {
        const tag = node.tagName.toLowerCase()
        if (tag === "text") {
          return `${tag}:${node.getAttribute("transform") || ""}:${node.getAttribute("x") || ""},${node.getAttribute("y") || ""}:${node.textContent || ""}`
        }
        return [
          tag,
          node.getAttribute("transform") || "",
          node.getAttribute("d") || "",
          node.getAttribute("x") || "",
          node.getAttribute("y") || "",
          node.getAttribute("cx") || "",
          node.getAttribute("cy") || "",
          node.getAttribute("r") || "",
          node.getAttribute("width") || "",
          node.getAttribute("height") || "",
          node.getAttribute("x1") || "",
          node.getAttribute("y1") || "",
          node.getAttribute("x2") || "",
          node.getAttribute("y2") || "",
        ].join("|")
      }),
    )
    const canvasTokens = scope.flatMap((embed) =>
      [...embed.querySelectorAll("canvas")].map((c) => {
        try {
          return c.toDataURL()
        } catch {
          return `${c.width}x${c.height}`
        }
      }),
    )
    return JSON.stringify({ svgTokens, canvasTokens })
  })
}

/**
 * Inspect rendered Vega-Lite SVGs and `.vega-bindings` inside `rootLoc` for
 * mark overflows (including line marks and per-panel concat/facet frames),
 * colliding text labels, and stretched/detached radio or checkbox bindings.
 */
async function inspectVegaContainer(rootLoc) {
  return rootLoc.evaluate((rootEl) => {
    const embeds = rootEl.classList?.contains("vega-embed")
      ? [rootEl]
      : [...rootEl.querySelectorAll(".vega-embed")]
    const overflows = []
    const labelCollisions = []
    const bindingIssues = []

    const getPanelRect = (el, svg, fallbackRect) => {
      let cur = el.parentElement
      while (cur && cur !== svg) {
        if (cur.classList?.contains("role-scope") || cur.classList?.contains("role-frame")) {
          const bg = cur.querySelector(":scope > g > path.background, :scope > path.background")
          if (bg) {
            const br = bg.getBoundingClientRect()
            if (br.width > 10 && br.height > 10) return br
          }
        }
        cur = cur.parentElement
      }
      return fallbackRect
    }

    embeds.forEach((embed, idx) => {
      const svg = embed.querySelector("svg")
      if (svg) {
        const svgRect = svg.getBoundingClientRect()
        if (svgRect.width > 0 && svgRect.height > 0) {
          const validFrames = [...svg.querySelectorAll("g.mark-group.role-frame > path.background")]
            .map((p) => p.getBoundingClientRect())
            .filter((r) => r.width > 10 && r.height > 10)
          const fallbackFrameRect = validFrames.length === 1 ? validFrames[0] : svgRect
          const hAxisLines =
            validFrames.length === 1
              ? [...svg.querySelectorAll("g.role-axis-domain line, g.role-axis-domain path")]
                  .map((ln) => ln.getBoundingClientRect())
                  .filter((r) => r.width > 20 && r.height <= 4)
              : []
          const hAxisRect = hAxisLines.length === 1 ? hAxisLines[0] : null

          const markShapes = [
            ...svg.querySelectorAll(
              "g.mark-rect.role-mark path, g.mark-rect.role-mark rect, g.mark-area.role-mark path, g.mark-line.role-mark path, g.mark-symbol.role-mark path",
            ),
          ]
          let overflowed = false
          for (const el of markShapes) {
            const r = el.getBoundingClientRect()
            if (r.width <= 0 && r.height <= 0) continue
            const panelRect = getPanelRect(el, svg, fallbackFrameRect)
            if (
              r.left < Math.min(panelRect.left, svgRect.left) - 4 ||
              r.right > Math.max(panelRect.right, svgRect.right) + 4 ||
              (hAxisRect && (r.right > hAxisRect.right + 4 || r.left < hAxisRect.left - 4)) ||
              r.top < panelRect.top - 4 ||
              r.top < svgRect.top - 4 ||
              r.bottom > panelRect.bottom + 4 ||
              r.bottom > svgRect.bottom + 4
            ) {
              overflowed = true
              break
            }
          }
          if (overflowed) overflows.push(idx)

          const labelRects = [...svg.querySelectorAll("g.mark-text.role-mark text")]
            .map((t) => ({ text: (t.textContent || "").trim(), rect: t.getBoundingClientRect() }))
            .filter((item) => item.text && item.rect.width > 0 && item.rect.height > 0)
          let collided = false
          for (let a = 0; a < labelRects.length && !collided; a += 1) {
            for (let b = a + 1; b < labelRects.length; b += 1) {
              const r1 = labelRects[a].rect
              const r2 = labelRects[b].rect
              const overlapW = Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left)
              const overlapH = Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top)
              if (overlapW > 6 && overlapH > 4) {
                collided = true
                break
              }
            }
          }
          if (collided) labelCollisions.push(idx)
        }
      }

      const fig = embed.closest("figure") || embed
      const figRect = fig.getBoundingClientRect()
      for (const bind of embed.querySelectorAll(".vega-bindings .vega-bind")) {
        const bindName =
          bind.querySelector(".vega-bind-name")?.textContent?.trim() || `chart[${idx}]`
        const bindRect = bind.getBoundingClientRect()
        if (
          figRect.width > 0 &&
          (bindRect.right > figRect.right + 4 || bindRect.left < figRect.left - 4)
        ) {
          bindingIssues.push(`chart[${idx}] "${bindName}" overflows container`)
        }
        for (const inp of bind.querySelectorAll("input[type='radio'], input[type='checkbox']")) {
          const ir = inp.getBoundingClientRect()
          if (ir.width > 32) {
            bindingIssues.push(
              `chart[${idx}] "${bindName}" stretched ${inp.type} input (${Math.round(ir.width)}px)`,
            )
            break
          }
          const lbl = inp.closest("label")
          if (lbl) {
            const walker = document.createTreeWalker(lbl, NodeFilter.SHOW_TEXT)
            let tNode
            let textLeft = Infinity
            while ((tNode = walker.nextNode())) {
              if (!tNode.textContent || !tNode.textContent.trim()) continue
              const rng = document.createRange()
              rng.selectNodeContents(tNode)
              const tr = rng.getBoundingClientRect()
              if (tr.width > 0) textLeft = Math.min(textLeft, tr.left)
            }
            if (Number.isFinite(textLeft) && textLeft - ir.right > 36) {
              bindingIssues.push(
                `chart[${idx}] "${bindName}" detached ${inp.type} label (${Math.round(textLeft - ir.right)}px gap)`,
              )
              break
            }
          }
        }
      }
    })

    return { overflows, labelCollisions, bindingIssues }
  })
}

async function main() {
  const { slug, outDir, publicDir } = parseArgs(process.argv)
  fs.mkdirSync(outDir, { recursive: true })

  const playwrightEntry = path.resolve(
    publicDir,
    "..",
    "node_modules",
    "playwright-core",
    "index.mjs",
  )
  const { chromium } = await import(pathToFileURL(playwrightEntry).href)

  const server = createStaticServer(publicDir)
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = server.address().port
  const targetUrl = `http://127.0.0.1:${port}/wiki/${encodeURIComponent(slug)}`
  const browser = await chromium.launch({
    channel: "chrome",
    chromiumSandbox: true,
    headless: true,
    args: ["--disable-gpu"],
  })

  const consoleErrors = []
  const consoleWarnings = []
  const pageErrors = []
  const failedRequests = []
  const httpErrors = []
  const screenshots = []

  const unlockDraftCurtain = async (targetPage) => {
    await targetPage.evaluate(() => {
      document.body.classList.add("draft-unlocked")
    })
    await targetPage.waitForTimeout(150)
  }

  try {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 920 },
      deviceScaleFactor: 2,
    })
    const page = await ctx.newPage()
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text())
      else if (msg.type() === "warning") consoleWarnings.push(msg.text())
    })
    page.on("pageerror", (err) => pageErrors.push(String(err)))
    page.on("requestfailed", (req) =>
      failedRequests.push(`${req.url()} :: ${req.failure()?.errorText}`),
    )
    page.on("response", (res) => {
      if (res.status() >= 400) {
        httpErrors.push(`${res.status()} ${res.url()}`)
      }
    })

    await page.goto(targetUrl, { waitUntil: "networkidle" })
    // `draft: true` is an independent publishing flag, not a quality gate —
    // unlock `.draft-locked` in headless verification so charts and body render.
    await unlockDraftCurtain(page)
    await setTheme(page, "light")

    const chartFigs = page.locator("figure.vega-figure")
    const chartCount = await chartFigs.count()
    if (chartCount > 0) {
      for (let i = 0; i < chartCount; i += 1) {
        const chartFig = chartFigs.nth(i)
        if (await chartFig.isVisible()) {
          await chartFig.scrollIntoViewIfNeeded()
        }
      }
      await page.waitForSelector(
        ".vega-chart svg, .vega-embed svg, .vega-chart canvas, .vega-embed canvas",
        {
          timeout: 15000,
        },
      )
      await page.waitForTimeout(600)
    }

    // Force lazy-loaded body images outside collapsed callouts to load before diagnostics.
    await page.evaluate(async () => {
      const imgs = [...document.querySelectorAll("article img")]
      for (const img of imgs) {
        if (img.closest(".callout.is-collapsed")) continue
        img.loading = "eager"
        img.scrollIntoView({ behavior: "instant", block: "center" })
        if (!img.complete) {
          await new Promise((resolve) => {
            img.addEventListener("load", resolve, { once: true })
            img.addEventListener("error", resolve, { once: true })
            setTimeout(resolve, 4000)
          })
        }
      }
      window.scrollTo({ top: 0, left: 0, behavior: "instant" })
    })
    await scrollToTopAndSettle(page)

    const diagLight = await page.evaluate(async () => {
      const imgs = [...document.querySelectorAll("article img")].map((img) => {
        const rect = img.getBoundingClientRect()
        const container = img.closest("figure, .callout, article") || img.parentElement
        const containerRect = container ? container.getBoundingClientRect() : rect
        const visible = rect.width > 0 && rect.height > 0
        const collapsed_drawer = Boolean(img.closest(".callout.is-collapsed"))
        const clipped =
          visible &&
          (rect.left < containerRect.left - 2 ||
            rect.right > containerRect.right + 2 ||
            img.scrollWidth > img.clientWidth + 2)
        return {
          src: img.getAttribute("src"),
          ok: img.complete && img.naturalWidth > 0,
          w: img.naturalWidth,
          h: img.naturalHeight,
          renderedW: Math.round(rect.width),
          renderedH: Math.round(rect.height),
          clipped,
          collapsed_drawer,
        }
      })

      // Check standalone .svg files loaded via visible <img> for `currentColor`, which falls back to #000 in dark mode
      const svgCurrentColorImgs = []
      for (const imgEl of document.querySelectorAll("article img")) {
        if (imgEl.closest(".callout.is-collapsed")) continue
        const rawSrc = imgEl.getAttribute("src") || ""
        const cleanSrc = rawSrc.split(/[?#]/)[0].toLowerCase()
        if (!cleanSrc.endsWith(".svg")) continue
        try {
          const resp = await fetch(imgEl.currentSrc || imgEl.src)
          if (resp.ok) {
            const svgText = await resp.text()
            if (/\bcurrentColor\b/i.test(svgText)) {
              svgCurrentColorImgs.push(rawSrc)
            }
          }
        } catch {
          // Ignore fetch failures; brokenImages already reports failed loads
        }
      }

      // Inspect raw Vega-Lite specs in the built HTML for `row`/`column` nested inside a `layer` spec without `facet`
      const vegaInvalidFacetSpecs = []
      try {
        const htmlResp = await fetch(location.href)
        if (htmlResp.ok) {
          const doc = new DOMParser().parseFromString(await htmlResp.text(), "text/html")
          const blocks = [...doc.querySelectorAll('code[data-language="vega-lite"]')]
          const findBadLayerFacet = (node) => {
            if (!node || typeof node !== "object") return false
            if (Array.isArray(node)) return node.some(findBadLayerFacet)
            if (
              Array.isArray(node.layer) &&
              node.encoding &&
              typeof node.encoding === "object" &&
              ("row" in node.encoding || "column" in node.encoding) &&
              !("facet" in node)
            ) {
              return true
            }
            return Object.values(node).some(findBadLayerFacet)
          }
          blocks.forEach((code, idx) => {
            try {
              const spec = JSON.parse(code.textContent || "")
              if (findBadLayerFacet(spec)) {
                vegaInvalidFacetSpecs.push(idx)
              }
            } catch {
              // Ignore unparseable spec blocks
            }
          })
        }
      } catch {
        // Ignore raw HTML fetch issues
      }

      const vegaOverflows = []
      const vegaLabelCollisions = []
      const vegaBindingIssues = []

      const katexCount = document.querySelectorAll(".katex").length
      const katexErrors = [...document.querySelectorAll(".katex-error")].map((e) => e.textContent)
      const articleText = document.querySelector("article")?.textContent || ""
      const rawLatexMatches = [
        ...new Set(
          (articleText.match(/\\(?:gamma|mu|alpha|beta|text\{|frac\{|times|mid\b)/g) || []).slice(
            0,
            10,
          ),
        ),
      ]
      const vegaCount = document.querySelectorAll(".vega-embed").length
      const nonVegaEls = [
        ...document.querySelectorAll(
          "article img, article figure:not(.vega-figure):not([data-rehype-pretty-code-figure]) svg, article object[type='image/svg+xml']",
        ),
      ]
      const nonVegaImgCount = nonVegaEls.length
      const collapsedDrawerImgCount = nonVegaEls.filter((el) =>
        Boolean(el.closest(".callout.is-collapsed")),
      ).length
      const visibleBodyNonVegaImgCount = nonVegaImgCount - collapsedDrawerImgCount
      const tableMetrics = [...document.querySelectorAll("article table")].map((t, idx) => {
        const container = t.closest(".table-container") || t.parentElement
        return {
          idx,
          rows: t.querySelectorAll("tr").length,
          tableW: Math.round(t.scrollWidth),
          containerW: Math.round(container ? container.clientWidth : t.clientWidth),
          overflowsContainer: container ? t.scrollWidth > container.clientWidth + 2 : false,
        }
      })
      const escapedHtmlTags = [
        ...new Set(
          (articleText.match(/<\/?(?:sup|sub|em|strong|br|span)\b[^>]*>/gi) || []).slice(0, 10),
        ),
      ]
      const hScroll = document.documentElement.scrollWidth > document.documentElement.clientWidth
      const bindings = [...document.querySelectorAll(".vega-bindings input[type='range']")].map(
        (el) => ({
          name:
            el.getAttribute("name") ||
            el.closest(".vega-bind")?.querySelector(".vega-bind-name")?.textContent?.trim() ||
            "",
          val: el.value,
          min: el.min,
          max: el.max,
        }),
      )
      return {
        title: document.title,
        imgs,
        brokenImages: imgs.filter((i) => !i.ok).length,
        svgCurrentColorImgs,
        vegaInvalidFacetSpecs,
        vegaOverflows,
        vegaLabelCollisions,
        vegaBindingIssues,
        katexCount,
        katexErrors,
        rawLatexMatches,
        escapedHtmlTags,
        vegaCount,
        nonVegaImgCount,
        visibleBodyNonVegaImgCount,
        collapsedDrawerImgCount,
        tableCount: tableMetrics.length,
        tableMetrics,
        hScroll,
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        bindings,
      }
    })

    const vegaInitialDiag = await inspectVegaContainer(page.locator("article").first())
    diagLight.vegaOverflows = vegaInitialDiag.overflows
    diagLight.vegaLabelCollisions = vegaInitialDiag.labelCollisions
    diagLight.vegaBindingIssues = vegaInitialDiag.bindingIssues

    // Remove stale figure/chart PNGs from previous runs so reordered/renumbered figures never leave ghosts
    for (const fname of fs.readdirSync(outDir)) {
      if (
        /^(?:figure_\d+_(?:light|dark)|chart(?:_\d+)?_(?:light|dark)|chart_slider(?:_\d+_(?:min|max))?|chart_select|top_(?:light|dark)|table_light|mobile)\.png$/.test(
          fname,
        )
      ) {
        fs.unlinkSync(path.join(outDir, fname))
      }
    }

    await scrollToTopAndSettle(page)
    const topLightPath = path.join(outDir, "top_light.png")
    await page.screenshot({ path: topLightPath })
    screenshots.push(topLightPath)

    // Capture visible embedded figures / charts / SVG objects in true document order so
    // non-Vega `figure_<N>_*.png` filenames match the article's actual Figure 1..N numbering
    // even when interactive `.vega-figure` charts (`chart_*.png`) appear in between.
    const orderedFigures = page.locator(
      "article figure.vega-figure, article figure:not(.vega-figure):not([data-rehype-pretty-code-figure]):not(.callout.is-collapsed figure), article p > img:not(.callout.is-collapsed img), article object[type='image/svg+xml']",
    )
    const rawFigCount = await orderedFigures.count()
    const visibleNonVega = []
    const figureMap = []
    let docFigNumber = 0
    let vegaOrdinal = 0
    for (let i = 0; i < rawFigCount && docFigNumber < 16; i += 1) {
      const fig = orderedFigures.nth(i)
      if (!(await fig.isVisible())) continue
      docFigNumber += 1
      const isVega = await fig.evaluate((el) => el.classList.contains("vega-figure"))
      if (isVega) {
        vegaOrdinal += 1
        const chartLightName =
          vegaOrdinal === 1 ? "chart_light.png" : `chart_${vegaOrdinal}_light.png`
        const chartDarkName = vegaOrdinal === 1 ? "chart_dark.png" : `chart_${vegaOrdinal}_dark.png`
        figureMap.push({
          figureNumber: docFigNumber,
          kind: "vega-chart",
          light: path.join(outDir, chartLightName),
          dark: path.join(outDir, chartDarkName),
        })
        continue
      }
      await fig.scrollIntoViewIfNeeded()
      await page.waitForTimeout(250)
      const figLightPath = path.join(outDir, `figure_${docFigNumber}_light.png`)
      await fig.screenshot({ path: figLightPath })
      screenshots.push(figLightPath)
      visibleNonVega.push({ index: i, figureNumber: docFigNumber })
      figureMap.push({
        figureNumber: docFigNumber,
        kind: "figure",
        light: figLightPath,
        dark: path.join(outDir, `figure_${docFigNumber}_dark.png`),
      })
    }

    // Capture the largest data/conversion table container on the page (if present)
    const tables = page.locator("article table")
    const tblCount = await tables.count()
    let largestTableIdx = -1
    if (tblCount > 0) {
      largestTableIdx = await page.evaluate(() => {
        const tbls = [...document.querySelectorAll("article table")]
        let bestIdx = 0
        let bestRows = -1
        tbls.forEach((t, idx) => {
          const rows = t.querySelectorAll("tr").length
          if (rows > bestRows) {
            bestRows = rows
            bestIdx = idx
          }
        })
        return bestIdx
      })
      const mainTable = tables.nth(largestTableIdx)
      if (await mainTable.isVisible()) {
        await mainTable.scrollIntoViewIfNeeded()
        await page.waitForTimeout(250)
        const tableLightPath = path.join(outDir, "table_light.png")
        await mainTable.screenshot({ path: tableLightPath })
        screenshots.push(tableLightPath)
      }
    }

    const sliderChecks = []
    const selectChecks = []
    if (diagLight.vegaCount > 0) {
      const vegaFigs = page.locator(".vega-figure")
      const vegaFigCount = Math.min(await vegaFigs.count(), 8)
      for (let i = 0; i < vegaFigCount; i += 1) {
        const chartBox = vegaFigs.nth(i)
        if (!(await chartBox.isVisible())) continue
        await chartBox.scrollIntoViewIfNeeded()
        await page.waitForTimeout(300)
        const chartLightName = i === 0 ? "chart_light.png" : `chart_${i + 1}_light.png`
        const chartLightPath = path.join(outDir, chartLightName)
        await chartBox.screenshot({ path: chartLightPath })
        screenshots.push(chartLightPath)
      }

      await setTheme(page, "dark")
      for (let i = 0; i < vegaFigCount; i += 1) {
        const chartBox = vegaFigs.nth(i)
        if (!(await chartBox.isVisible())) continue
        await chartBox.scrollIntoViewIfNeeded()
        await page.waitForTimeout(300)
        const chartDarkName = i === 0 ? "chart_dark.png" : `chart_${i + 1}_dark.png`
        const chartDarkPath = path.join(outDir, chartDarkName)
        await chartBox.screenshot({ path: chartDarkPath })
        screenshots.push(chartDarkPath)
      }

      for (const entry of visibleNonVega) {
        const fig = orderedFigures.nth(entry.index)
        if (!(await fig.isVisible())) continue
        await fig.scrollIntoViewIfNeeded()
        await page.waitForTimeout(250)
        const figDarkPath = path.join(outDir, `figure_${entry.figureNumber}_dark.png`)
        await fig.screenshot({ path: figDarkPath })
        screenshots.push(figDarkPath)
      }

      await setTheme(page, "light")
      const rangeSliders = page.locator(".vega-bindings input[type='range']")
      const sliderCount = Math.min(await rangeSliders.count(), 8)
      let wrotePrimarySliderPng = false
      for (let sIdx = 0; sIdx < sliderCount; sIdx += 1) {
        const sliderLoc = rangeSliders.nth(sIdx)
        const sliderFig = sliderLoc
          .locator("xpath=ancestor::figure[contains(@class,'vega-figure')]")
          .first()
        const meta = await sliderLoc.evaluate((el) => ({
          name:
            el.getAttribute("name") ||
            el.closest(".vega-bind")?.querySelector(".vega-bind-name")?.textContent?.trim() ||
            "",
          initial: el.value,
          min: el.min,
          max: el.max,
        }))
        const beforeState = await captureVegaVisualState(sliderFig, page)
        const extremes = []
        if (meta.min !== "" && meta.min !== meta.initial) {
          extremes.push({ extreme: "min", target: meta.min })
        }
        if (meta.max !== "" && meta.max !== meta.initial) {
          extremes.push({ extreme: "max", target: meta.max })
        }
        if (extremes.length === 0 && meta.max !== "") {
          extremes.push({ extreme: "max", target: meta.max })
        }
        for (const { extreme, target } of extremes) {
          await sliderLoc.evaluate((el, val) => {
            el.value = String(val)
            el.dispatchEvent(new Event("input", { bubbles: true }))
            el.dispatchEvent(new Event("change", { bubbles: true }))
          }, target)
          await page.waitForTimeout(400)
          const afterState = await captureVegaVisualState(sliderFig, page)
          const sliderDiag = await inspectVegaContainer(
            (await sliderFig.count()) > 0 ? sliderFig : page.locator("article").first(),
          )
          const fname = !wrotePrimarySliderPng
            ? "chart_slider.png"
            : `chart_slider_${sIdx + 1}_${extreme}.png`
          wrotePrimarySliderPng = true
          const sliderPath = path.join(outDir, fname)
          await ((await sliderFig.count()) > 0 ? sliderFig : vegaFigs.first()).screenshot({
            path: sliderPath,
          })
          screenshots.push(sliderPath)
          sliderChecks.push({
            index: sIdx,
            name: meta.name,
            extreme,
            value: target,
            changed: beforeState !== afterState,
            overflows: sliderDiag.overflows,
            labelCollisions: sliderDiag.labelCollisions,
            screenshot: sliderPath,
          })
        }
        // Reset slider to initial value so subsequent sliders sweep independently
        await sliderLoc.evaluate((el, val) => {
          el.value = String(val)
          el.dispatchEvent(new Event("input", { bubbles: true }))
          el.dispatchEvent(new Event("change", { bubbles: true }))
        }, meta.initial)
        await page.waitForTimeout(250)
      }

      const firstSelect = page.locator(".vega-bindings select").first()
      if ((await firstSelect.count()) > 0) {
        const currentVal = await firstSelect.inputValue()
        const optVals = await firstSelect
          .locator("option")
          .evaluateAll((opts) => opts.map((o) => o.value))
        const targetVal = optVals.find((v) => v !== currentVal)
        if (targetVal !== undefined) {
          const selectFig = firstSelect
            .locator("xpath=ancestor::figure[contains(@class,'vega-figure')]")
            .first()
          const beforeState = await captureVegaVisualState(selectFig, page)
          await firstSelect.selectOption(targetVal)
          await page.waitForTimeout(450)
          const afterState = await captureVegaVisualState(selectFig, page)
          const selectDiag = await inspectVegaContainer(
            (await selectFig.count()) > 0 ? selectFig : page.locator("article").first(),
          )
          selectChecks.push({
            selected: targetVal,
            changed: beforeState !== afterState,
            overflows: selectDiag.overflows,
            labelCollisions: selectDiag.labelCollisions,
          })
          const selectPath = path.join(outDir, "chart_select.png")
          await ((await selectFig.count()) > 0 ? selectFig : vegaFigs.first()).screenshot({
            path: selectPath,
          })
          screenshots.push(selectPath)
        }
      }
    } else {
      await setTheme(page, "dark")
      await scrollToTopAndSettle(page)
      const topDarkPath = path.join(outDir, "top_dark.png")
      await page.screenshot({ path: topDarkPath })
      screenshots.push(topDarkPath)
      for (const entry of visibleNonVega) {
        const fig = orderedFigures.nth(entry.index)
        if (!(await fig.isVisible())) continue
        await fig.scrollIntoViewIfNeeded()
        await page.waitForTimeout(250)
        const figDarkPath = path.join(outDir, `figure_${entry.figureNumber}_dark.png`)
        await fig.screenshot({ path: figDarkPath })
        screenshots.push(figDarkPath)
      }
    }

    const mctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    })
    const mpage = await mctx.newPage()
    await mpage.goto(targetUrl, { waitUntil: "networkidle" })
    await unlockDraftCurtain(mpage)
    const mFigs = mpage.locator("figure.vega-figure")
    if ((await mFigs.count()) > 0) {
      await mFigs.first().scrollIntoViewIfNeeded()
      await mpage.waitForSelector(".vega-embed svg, .vega-embed canvas", { timeout: 15000 })
      await mpage.waitForTimeout(600)
      await mFigs.first().scrollIntoViewIfNeeded()
    }
    const diagMobile = await mpage.evaluate(() => ({
      hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }))
    const mobileVegaDiag = await inspectVegaContainer(mpage.locator("article").first())
    diagMobile.vegaBindingIssues = mobileVegaDiag.bindingIssues
    const mobilePath = path.join(outDir, "mobile.png")
    await mpage.screenshot({ path: mobilePath })
    screenshots.push(mobilePath)

    const layoutWarnings = []
    if (diagLight.brokenImages > 0) {
      layoutWarnings.push(`${diagLight.brokenImages} broken image(s)`)
    }
    if (diagLight.svgCurrentColorImgs.length > 0) {
      layoutWarnings.push(
        `SVG <img> uses currentColor (renders black in dark mode): ${diagLight.svgCurrentColorImgs.join(", ")}`,
      )
    }
    if (diagLight.vegaInvalidFacetSpecs.length > 0) {
      layoutWarnings.push(
        `Vega-Lite spec has row/column inside layer without facet: chart[${diagLight.vegaInvalidFacetSpecs.join(", ")}]`,
      )
    }
    if (diagLight.vegaOverflows.length > 0) {
      layoutWarnings.push(
        `Vega-Lite mark extends outside plot/SVG bounds: chart[${diagLight.vegaOverflows.join(", ")}]`,
      )
    }
    if (diagLight.vegaLabelCollisions.length > 0) {
      layoutWarnings.push(
        `Vega-Lite text labels collide: chart[${diagLight.vegaLabelCollisions.join(", ")}]`,
      )
    }
    if (diagLight.vegaBindingIssues.length > 0) {
      layoutWarnings.push(
        `Vega-Lite binding layout issue: ${diagLight.vegaBindingIssues.join("; ")}`,
      )
    }
    if ((diagMobile.vegaBindingIssues || []).length > 0) {
      layoutWarnings.push(
        `mobile Vega-Lite binding layout issue: ${diagMobile.vegaBindingIssues.join("; ")}`,
      )
    }
    const sliderOverflowChecks = sliderChecks.filter((c) => (c.overflows || []).length > 0)
    if (sliderOverflowChecks.length > 0) {
      layoutWarnings.push(
        `Vega-Lite mark extends outside plot/SVG bounds during slider sweep (${sliderOverflowChecks.map((c) => `${c.name}=${c.value}`).join(", ")})`,
      )
    }
    const sliderCollisionChecks = sliderChecks.filter((c) => (c.labelCollisions || []).length > 0)
    if (sliderCollisionChecks.length > 0) {
      layoutWarnings.push(
        `Vega-Lite text labels collide during slider sweep (${sliderCollisionChecks.map((c) => `${c.name}=${c.value}`).join(", ")})`,
      )
    }
    const selectOverflowChecks = selectChecks.filter((c) => (c.overflows || []).length > 0)
    if (selectOverflowChecks.length > 0) {
      layoutWarnings.push(
        `Vega-Lite mark extends outside plot/SVG bounds on select (${selectOverflowChecks.map((c) => c.selected).join(", ")})`,
      )
    }
    const vegaConsoleWarnings = [...new Set(consoleWarnings.filter((w) => /^WARN\b/i.test(w)))]
    if (vegaConsoleWarnings.length > 0) {
      layoutWarnings.push(`Vega-Lite console warning(s): ${vegaConsoleWarnings.join(" | ")}`)
    }
    const clippedImgs = diagLight.imgs.filter((i) => i.clipped)
    if (clippedImgs.length > 0) {
      layoutWarnings.push(
        `clipped image(s): ${clippedImgs.map((i) => `${i.src} (${i.renderedW}px/${i.w}px)`).join(", ")}`,
      )
    }
    const overflowingTables = diagLight.tableMetrics.filter((t) => t.overflowsContainer)
    if (overflowingTables.length > 0) {
      layoutWarnings.push(
        `table container overflow: ${overflowingTables.map((t) => `table[${t.idx}] ${t.tableW}>${t.containerW}px`).join(", ")}`,
      )
    }
    if (diagLight.hScroll) {
      layoutWarnings.push(`desktop horizontal scroll (${diagLight.scrollW}>${diagLight.clientW}px)`)
    }
    if (diagMobile.hScroll) {
      layoutWarnings.push(
        `mobile horizontal scroll (${diagMobile.scrollW}>${diagMobile.clientW}px)`,
      )
    }
    if (diagLight.katexErrors.length > 0) {
      layoutWarnings.push(`${diagLight.katexErrors.length} KaTeX error(s)`)
    }
    if (diagLight.rawLatexMatches.length > 0) {
      layoutWarnings.push(`raw LaTeX in article text: ${diagLight.rawLatexMatches.join(", ")}`)
    }
    if (diagLight.escapedHtmlTags.length > 0) {
      layoutWarnings.push(
        `escaped HTML tags in article text: ${diagLight.escapedHtmlTags.join(", ")}`,
      )
    }
    if (consoleErrors.length > 0 || pageErrors.length > 0 || httpErrors.length > 0) {
      layoutWarnings.push(
        `runtime errors (console=${consoleErrors.length}, page=${pageErrors.length}, http=${httpErrors.length})`,
      )
    }

    const report = {
      slug,
      url: targetUrl,
      status: layoutWarnings.length > 0 ? "warn" : "ok",
      layoutWarnings,
      diagLight,
      diagMobile,
      sliderChecks,
      selectChecks,
      figureMap,
      screenshots,
      consoleErrors,
      consoleWarnings,
      pageErrors,
      failedRequests,
      httpErrors,
    }
    fs.writeFileSync(
      path.join(outDir, "render_report.json"),
      `${JSON.stringify(report, null, 2)}\n`,
      "utf8",
    )
    console.log(JSON.stringify(report, null, 2))
  } finally {
    await browser.close()
    server.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
