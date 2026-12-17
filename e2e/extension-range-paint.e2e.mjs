// B-837: the extension paints gene pills as background layers on an ancestor
// "surface". On Wikipedia's Chromosome 22 page the gene list is a CSS
// multi-column list: genes in the right column got the highlight text colour
// but no pill, so they read as near-white text on white.
//
// Ways this breaks, each asserted below in a real Chrome:
// 1. a word in the second column of a multi-column list gets no visible pill,
//    because the chosen surface is a box fragmented across columns and its
//    background is painted as one unbroken strip, off to the side;
// 2. a word in the first column loses its pill;
// 3. the painter picks a fragmented box as its surface at all;
// 4. a word in a captioned table gets its pill displaced by the caption
//    height, because the chosen surface is the captioned table itself; the
//    table's row group renders at the measured coordinates.
//    (Wikipedia's captioned gene tables.)
//
// The fixtures mirror Wikipedia's markup: div.div-col (column-width) > ul > li,
// and table.wikitable with a caption and tbody > tr > td.
// Screenshots land in artifacts/e2e/.
// E2E scope: iconoplasm-extension/
import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"

import { OUT, ROOT, launchChrome } from "./harness.mjs"

const GENES = Array.from({ length: 24 }, (_, index) => `GENE${String(index + 1).padStart(2, "0")}`)
const FIXTURE = `<!doctype html><html><head><style>
  body { font: 16px/1.6 sans-serif; margin: 24px; background: #fff; color: #202122; }
  .mw-parser-output { padding: 16px 24px; }
  .div-col { column-width: 18em; width: 44em; }
  .div-col ul { margin: 0.3em 0 0 1.6em; padding: 0; }
</style></head><body><main class="mw-parser-output"><h2>Genes</h2>
<p>The following are some of the genes located on this chromosome:</p>
<div class="div-col"><ul>${GENES.map(
  (gene) => `<li><a href="#">${gene}</a>: encoding protein</li>`,
).join("")}</ul></div><p>See also: other chromosomes.</p></main></body></html>`

const CAPTIONED_GENES = Array.from(
  { length: 6 },
  (_, index) => `GENE${String(index + 1).padStart(2, "0")}`,
)
const CAPTIONED_FIXTURE = `<!doctype html><html><head><style>
  body { font: 14px/1.6 sans-serif; margin: 24px; background: #fff; color: #202122; }
  .mw-parser-output { padding: 16px 24px; }
  table.wikitable { background: #f8f9fa; border-collapse: collapse; margin: 1em 0; }
  table.wikitable caption { font-weight: bold; padding: 6px; }
  table.wikitable th, table.wikitable td { border: 1px solid #a2a9b1; padding: 0.2em 0.4em; }
  table.wikitable a { color: #3366cc; }
</style></head><body><main class="mw-parser-output"><h2>Gene list</h2>
<table class="wikitable"><caption>Genes on the non-recombining portion</caption>
<thead><tr><th>Name</th><th>X paralog</th><th>Note</th></tr></thead>
<tbody>${CAPTIONED_GENES.map(
  (gene) =>
    `<tr><td><a href="#">${gene}</a></td><td><a href="#">X ${gene}</a></td><td>Note for ${gene}.</td></tr>`,
).join("")}</tbody></table></main></body></html>`

// Counts pill-red pixels inside a page-coordinate box of a PNG screenshot,
// decoded by the browser itself so the test needs no image library.
async function redPixels(page, png, box) {
  return page.evaluate(
    async ({ data, box }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement("canvas")
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext("2d")
      context.drawImage(image, 0, 0)
      const pixels = context.getImageData(box.x, box.y, box.width, box.height).data
      let count = 0
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index] > 200 && pixels[index + 1] < 80 && pixels[index + 2] < 80) count += 1
      }
      return count
    },
    { data: png.toString("base64"), box },
  )
}

// The red fill's pixel bounds inside a page-coordinate box of a PNG screenshot,
// decoded by the browser itself so the test needs no image library.
async function redBounds(page, png, box) {
  return page.evaluate(
    async ({ data, box }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement("canvas")
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext("2d")
      context.drawImage(image, 0, 0)
      const pixels = context.getImageData(box.x, box.y, box.width, box.height).data
      let count = 0
      let minX = box.width
      let minY = box.height
      let maxX = -1
      let maxY = -1
      for (let y = 0; y < box.height; y += 1) {
        for (let x = 0; x < box.width; x += 1) {
          const index = (y * box.width + x) * 4
          if (pixels[index] > 200 && pixels[index + 1] < 80 && pixels[index + 2] < 80) {
            count += 1
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
        }
      }
      return { count, minX, minY, maxX, maxY }
    },
    { data: png.toString("base64"), box },
  )
}

test("gene pills paint in every column of a multi-column list", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } })
  await page.setContent(FIXTURE)
  await page.addScriptTag({
    path: path.join(ROOT, "iconoplasm-extension", "content-range-paint.js"),
  })

  const painted = await page.evaluate((genes) => {
    const runtime = {
      getCanvasShape: () => ({
        kind: "pill",
        fillSpreadEm: 0.12,
        ringSpreadEm: 0.2,
        radiusEm: 0.45,
        fillAlpha: 1,
        ringColor: "rgb(120, 0, 0)",
      }),
    }
    const paint = globalThis.IconoplasmRangePaint.createRangePaint({
      documentRef: document,
      highlightRuntime: runtime,
    })
    const anchors = [...document.querySelectorAll(".div-col a")]
    const columnLeft = anchors[0].getBoundingClientRect().left
    // Middle rows, like the real page: not the list's first or last line.
    const first = anchors[4]
    const second = anchors.filter(
      (anchor) => anchor.getBoundingClientRect().left > columnLeft + 100,
    )[4]
    const results = []
    for (const anchor of [first, second]) {
      const range = document.createRange()
      range.selectNodeContents(anchor.firstChild)
      const item = { range }
      paint.paint(item, "rgb(255, 0, 0)", 7)
      paint.flush()
      const rect = range.getBoundingClientRect()
      results.push({
        gene: anchor.textContent,
        rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        surface: item.paintSurface?.element?.tagName || null,
        surfaceFragments: item.paintSurface?.element?.getClientRects().length ?? null,
      })
    }
    return { results, genes: genes.length }
  }, GENES)

  const [first, second] = painted.results
  assert.ok(second, "the fixture must put a gene in a second column")
  assert.ok(second.rect.x > first.rect.x + 100, "the second gene sits in the right column")

  mkdirSync(OUT, { recursive: true })
  const png = await page.screenshot()
  writeFileSync(path.join(OUT, "extension-range-paint-multicol.png"), png)
  const box = (rect) => ({
    x: Math.max(0, Math.floor(rect.x - 4)),
    y: Math.max(0, Math.floor(rect.y - 4)),
    width: Math.ceil(rect.width + 8),
    height: Math.ceil(rect.height + 8),
  })
  const firstRed = await redPixels(page, png, box(first.rect))
  const secondRed = await redPixels(page, png, box(second.rect))
  writeFileSync(
    path.join(OUT, "extension-range-paint-multicol.json"),
    JSON.stringify({ first, second, firstRed, secondRed }, null, 2),
  )

  // 3. never a fragmented surface
  assert.equal(first.surfaceFragments, 1, `first surface ${first.surface} is fragmented`)
  assert.equal(second.surfaceFragments, 1, `second surface ${second.surface} is fragmented`)
  // 2. and 1. a visible pill behind each word (a pill this size is hundreds of pixels)
  assert.ok(firstRed > 100, `first-column pill missing (${firstRed} red pixels)`)
  assert.ok(secondRed > 100, `second-column pill missing (${secondRed} red pixels)`)
})

// B-986: Zanagrams shows the word being spelled in `.forming`, a flex box as
// wide as the board with the word centred in it, and pops that whole box to
// 110% when a word is accepted (zanagrams-wordPop). The pill is painted into
// the box's background at offsets measured from the box's left edge; measured
// mid-pop, a centred word's offset is 10% too large (about 20 px here), and
// nothing re-measured it when the pop ended. The fixture copies the game's
// layout and holds the box at 110% long enough for the pill to be painted
// mid-animation, which is the case a quick pop makes intermittent.
const POP_FIXTURE = `<!doctype html><html><head><style>
  body { margin: 0; background: #151515; color: #fff; }
  .subtitle { width: 400px; height: 50px; margin: 60px auto 0; display: flex;
    align-items: center; justify-content: center; position: relative; }
  .forming { position: relative; flex: 1 1 auto; display: flex; align-items: center;
    justify-content: center; font: 700 27px/1 sans-serif; min-height: 34px; white-space: nowrap; }
  @keyframes held { from { transform: scale(1.1); } to { transform: scale(1.1); } }
  .forming.res-good { animation: held 1500ms linear 1; }
</style></head><body><div class="subtitle"><div class="forming">GENE07</div></div></body></html>`

test("a gene pill sits on its word after the word's pop animation ends", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 600, height: 300 } })
  await page.setContent(POP_FIXTURE)
  for (const file of [
    "content-lifecycle.js",
    "content-range-paint.js",
    "content-range-highlights.js",
  ])
    await page.addScriptTag({ path: path.join(ROOT, "iconoplasm-extension", file) })

  await page.evaluate(async () => {
    const highlights = globalThis.IconoplasmRangeHighlights.createRangeHighlights({
      documentRef: document,
      highlightRuntime: {
        getMode: () => "canvas",
        getCanvasShape: () => ({
          kind: "pill",
          fillSpreadEm: 0.12,
          ringSpreadEm: 0.2,
          radiusEm: 0.45,
          fillAlpha: 1,
          ringColor: "rgb(120, 0, 0)",
        }),
      },
      getGeneMap: () => ({ GENE07: { c: "rgb(255, 0, 0)" } }),
      registerGeneAnchor() {},
      placeholderColor: "rgb(255, 0, 0)",
    })
    const word = document.querySelector(".forming")
    word.classList.add("res-good")
    await new Promise((resolve) => setTimeout(resolve, 100))
    highlights.update(word.firstChild, [{ symbol: "GENE07", index: 0, length: 6 }])
    // The pill must be painted while the box is still scaled, or this test proves nothing.
    const deadline = performance.now() + 1200
    while (!word.style.backgroundImage.includes("svg") && performance.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 25))
    globalThis.paintedMidAnimation =
      word.style.backgroundImage.includes("svg") && word.getAnimations().length > 0
  })
  assert.equal(
    await page.evaluate(() => globalThis.paintedMidAnimation),
    true,
    "the pill was not painted while the word was scaled",
  )
  // The hold ends at 1500 ms; leave time for an idle-scheduled repaint.
  await page.waitForTimeout(2000)

  const rect = await page.evaluate(() => {
    const range = document.createRange()
    range.selectNodeContents(document.querySelector(".forming").firstChild)
    const box = range.getBoundingClientRect()
    return { x: box.left, y: box.top, width: box.width, height: box.height }
  })
  mkdirSync(OUT, { recursive: true })
  const png = await page.screenshot()
  writeFileSync(path.join(OUT, "extension-range-paint-pop.png"), png)
  const boundsBox = {
    x: Math.max(0, Math.floor(rect.x - 120)),
    y: Math.max(0, Math.floor(rect.y - 40)),
    width: Math.ceil(rect.width + 240),
    height: Math.ceil(rect.height + 80),
  }
  const bounds = await redBounds(page, png, boundsBox)
  writeFileSync(
    path.join(OUT, "extension-range-paint-pop.json"),
    JSON.stringify({ rect, boundsBox, bounds }, null, 2),
  )

  assert.ok(bounds.count > 100, `pill missing (${bounds.count} red pixels)`)
  const wordCenterX = rect.x + rect.width / 2 - boundsBox.x
  const centerX = (bounds.minX + bounds.maxX + 1) / 2
  const pillWidth = bounds.maxX - bounds.minX + 1
  assert.ok(Math.abs(centerX - wordCenterX) <= 4, `pill centre x off by ${centerX - wordCenterX}`)
  // At rest the fill is the word plus 0.12 em each side; measured mid-pop it is ~10% wider.
  assert.ok(
    pillWidth <= rect.width + 27 * 0.12 * 2 + 4,
    `pill ${pillWidth}px wide for a ${rect.width}px word`,
  )
})

test("gene pills paint on their word in a captioned table", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } })
  await page.setContent(CAPTIONED_FIXTURE)
  await page.addScriptTag({
    path: path.join(ROOT, "iconoplasm-extension", "content-range-paint.js"),
  })

  const painted = await page.evaluate(() => {
    const runtime = {
      getCanvasShape: () => ({
        kind: "pill",
        fillSpreadEm: 0.12,
        ringSpreadEm: 0.2,
        radiusEm: 0.45,
        fillAlpha: 1,
        ringColor: "rgb(120, 0, 0)",
      }),
    }
    const paint = globalThis.IconoplasmRangePaint.createRangePaint({
      documentRef: document,
      highlightRuntime: runtime,
    })
    const anchor = [...document.querySelectorAll("table.wikitable tbody a")].find(
      (candidate) => candidate.textContent === "GENE03",
    )
    const range = document.createRange()
    range.selectNodeContents(anchor)
    const item = { range }
    paint.paint(item, "rgb(255, 0, 0)", 7)
    paint.flush()
    const rect = range.getBoundingClientRect()
    const surface = item.paintSurface?.element
    return {
      rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      surface: surface?.tagName || null,
      surfaceFragments: surface?.getClientRects().length ?? null,
      surfaceIsCaptioned: Boolean(surface?.caption),
    }
  })

  mkdirSync(OUT, { recursive: true })
  const png = await page.screenshot()
  writeFileSync(path.join(OUT, "extension-range-paint-captioned-table.png"), png)
  const boundsBox = {
    x: Math.max(0, Math.floor(painted.rect.x - 60)),
    y: Math.max(0, Math.floor(painted.rect.y - 60)),
    width: Math.ceil(painted.rect.width + 120),
    height: Math.ceil(painted.rect.height + 120),
  }
  const bounds = await redBounds(page, png, boundsBox)
  writeFileSync(
    path.join(OUT, "extension-range-paint-captioned-table.json"),
    JSON.stringify({ painted, boundsBox, bounds }, null, 2),
  )

  // 4. never the captioned table itself: its local-attachment background
  // origin is displaced by the caption height.
  assert.equal(painted.surfaceIsCaptioned, false, `surface ${painted.surface} carries a caption`)
  assert.equal(painted.surfaceFragments, 1, `surface ${painted.surface} is fragmented`)
  // and the pill lands on the word, not one caption-height below it.
  assert.ok(bounds.count > 100, `captioned-table pill missing (${bounds.count} red pixels)`)
  const wordCenterX = painted.rect.x + painted.rect.width / 2 - boundsBox.x
  const wordCenterY = painted.rect.y + painted.rect.height / 2 - boundsBox.y
  const centerX = (bounds.minX + bounds.maxX + 1) / 2
  const centerY = (bounds.minY + bounds.maxY + 1) / 2
  assert.ok(Math.abs(centerX - wordCenterX) <= 6, `pill centre x off by ${centerX - wordCenterX}`)
  assert.ok(Math.abs(centerY - wordCenterY) <= 6, `pill centre y off by ${centerY - wordCenterY}`)
})

// B-1345: Wikipedia external citation links (<a class="external text">) carry a
// background-image icon and often begin mid-line and wrap onto a second line.
// When the painter chose that fragmented inline <a> as the surface, measuring
// against <a>.getBoundingClientRect() added the first line's indent to every
// line-1 pill (shifting it mid-word onto "spon", "nutl", "ound", "to the DNA")
// and pushed line-2 pills below the single-line slice strip so they vanished.
const WRAPPED_INLINE_FIXTURE = `<!doctype html><html><head><style>
  body { font: 14px/1.6 sans-serif; margin: 24px; background: #fff; color: #202122; }
  .reflist { width: 490px; }
  ol.references { margin: 0; padding-left: 2em; }
  li { margin-bottom: 10px; }
  a.external {
    color: #3366cc;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12'%3E%3Crect width='12' height='12' fill='%2336c'/%3E%3C/svg%3E");
    background-position: 100% 50%;
    background-repeat: no-repeat;
    background-size: 0.85em auto;
    padding-right: 1em;
  }
  mark.wrapped { background: #fff3a3; }
</style></head><body><div class="reflist"><ol class="references">
  <li id="r45">Cui R, Widlund HR, Feige E, Lin JY, Wilensky DL (March 2007).
    <a class="external text" href="#">"Central role of p53 in the suntan response and pathologic hyperpigmentation"</a>. Cell.
  </li>
  <li id="r177">Hansson LO, Friedler A, Freund S (2002).
    <a class="external text" href="#">"Two sequence motifs from HIF-1alpha bind to the DNA-binding site of p53"</a>. PNAS.
  </li>
  <li id="rmark">A sentence with a wrapped highlight:
    <mark class="wrapped">This long highlighted phrase mentions p53 on the first line and wraps onto a second line mentioning MDM2 here.</mark>
  </li>
</ol></div></body></html>`

test("gene pills stay on their words inside line-wrapped external links and marks (B-1345)", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 700, height: 500 } })
  await page.setContent(WRAPPED_INLINE_FIXTURE)
  await page.addScriptTag({
    path: path.join(ROOT, "iconoplasm-extension", "content-range-paint.js"),
  })

  const painted = await page.evaluate(() => {
    const runtime = {
      getCanvasShape: () => ({
        kind: "pill",
        fillSpreadEm: 0.12,
        ringSpreadEm: 0.2,
        radiusEm: 0.45,
        fillAlpha: 1,
        ringColor: "rgb(120, 0, 0)",
      }),
    }
    const paint = globalThis.IconoplasmRangePaint.createRangePaint({
      documentRef: document,
      highlightRuntime: runtime,
    })
    const measureWord = (selector, word) => {
      const el = document.querySelector(selector)
      const node = el.firstChild
      const idx = node.data.indexOf(word)
      const range = document.createRange()
      range.setStart(node, idx)
      range.setEnd(node, idx + word.length)
      const rect = range.getBoundingClientRect()
      return {
        range,
        rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      }
    }
    const targets = [
      { id: "r45-p53", sel: "#r45 a", word: "p53", decoy: "response" },
      { id: "r177-hif", sel: "#r177 a", word: "HIF-1alpha", decoy: "bind" },
      { id: "r177-p53", sel: "#r177 a", word: "p53", decoy: null },
      { id: "rmark-p53", sel: "#rmark mark", word: "p53", decoy: "second" },
      { id: "rmark-mdm2", sel: "#rmark mark", word: "MDM2", decoy: "mentioning" },
    ]
    const results = []
    for (const target of targets) {
      const host = document.querySelector(target.sel)
      const measured = measureWord(target.sel, target.word)
      const decoyRect = target.decoy ? measureWord(target.sel, target.decoy).rect : null
      const item = { range: measured.range }
      paint.paint(item, "rgb(255, 0, 0)", 7)
      results.push({
        id: target.id,
        rect: measured.rect,
        decoyRect,
        hostFragments: host.getClientRects().length,
        surface: item.paintSurface?.element?.tagName || null,
        surfaceFragments: item.paintSurface?.element?.getClientRects().length ?? null,
      })
    }
    paint.flush()
    return results
  })

  mkdirSync(OUT, { recursive: true })
  const png = await page.screenshot()
  writeFileSync(path.join(OUT, "extension-range-paint-wrapped-inline.png"), png)

  for (const entry of painted) {
    assert.ok(entry.hostFragments > 1, `${entry.id} fixture must wrap across multiple lines`)
    if (entry.id.startsWith("r45") || entry.id.startsWith("r177")) {
      assert.notEqual(entry.surface, "A", `${entry.id} must not paint on fragmented non-opaque <a>`)
      assert.equal(entry.surfaceFragments, 1, `${entry.id} surface must not be fragmented`)
    } else {
      assert.equal(entry.surface, "MARK", `${entry.id} must stay on opaque <mark> above its fill`)
    }
    const padBox = {
      x: Math.max(0, Math.floor(entry.rect.x - 10)),
      y: Math.max(0, Math.floor(entry.rect.y - 10)),
      width: Math.ceil(entry.rect.width + 20),
      height: Math.ceil(entry.rect.height + 20),
    }
    const bounds = await redBounds(page, png, padBox)
    assert.ok(bounds.count > 100, `${entry.id} pill missing (${bounds.count} red pixels)`)
    const wordCenterX = entry.rect.x + entry.rect.width / 2 - padBox.x
    const wordCenterY = entry.rect.y + entry.rect.height / 2 - padBox.y
    const centerX = (bounds.minX + bounds.maxX + 1) / 2
    const centerY = (bounds.minY + bounds.maxY + 1) / 2
    assert.ok(
      Math.abs(centerX - wordCenterX) <= 4,
      `${entry.id} pill centre x off by ${centerX - wordCenterX}`,
    )
    assert.ok(
      Math.abs(centerY - wordCenterY) <= 4,
      `${entry.id} pill centre y off by ${centerY - wordCenterY}`,
    )
    if (entry.decoyRect) {
      const decoyBox = {
        x: Math.max(0, Math.floor(entry.decoyRect.x)),
        y: Math.max(0, Math.floor(entry.decoyRect.y)),
        width: Math.ceil(entry.decoyRect.width),
        height: Math.ceil(entry.decoyRect.height),
      }
      const decoyRed = await redPixels(page, png, decoyBox)
      assert.equal(decoyRed, 0, `${entry.id} painted ${decoyRed} stray red pixels on decoy word`)
    }
  }
})

const HIGHLIGHT_MODULES = [
  "generated/rough.js",
  "highlight-runtime.js",
  "content-lifecycle.js",
  "content-range-paint.js",
  "content-range-highlights.js",
]
const COLORS = [
  "#d94b3d",
  "#2f7fd1",
  "#1a9a6c",
  "#c17a17",
  "#8a4fd3",
  "#d1438a",
  "#4b8f2f",
  "#2b9bb0",
  "#b8541f",
  "#5d6c8f",
]

async function addHighlightModules(page) {
  for (const file of HIGHLIGHT_MODULES) {
    await page.addScriptTag({ path: path.join(ROOT, "iconoplasm-extension", file) })
  }
}

// B-1383: the bundled tile painter must draw every style, not just pill.
test("all four highlight styles paint visible pixels inside bundled tiles (B-1383)", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  t.after(() => browser.close())
  const measurements = []
  for (const mode of ["pill", "pill-outline", "underline", "ellipse"]) {
    const page = await browser.newPage({ viewport: { width: 560, height: 240 } })
    await page.setContent(
      `<!doctype html><html><head><style>body{font:32px/1.6 Georgia,serif;margin:40px;background:#fff;color:#222}</style></head><body><p id="word">TP53 BRCA1</p></body></html>`,
    )
    await addHighlightModules(page)
    await page.evaluate(async (mode) => {
      const runtime = globalThis.IconoplasmHighlightRuntime.createHighlightRuntime({
        textColors: () => ({ primary: "rgb(24, 22, 20)" }),
      })
      runtime.setMode(mode)
      const highlights = globalThis.IconoplasmRangeHighlights.createRangeHighlights({
        documentRef: document,
        highlightRuntime: runtime,
        getGeneMap: () => ({ TP53: { c: "rgb(255, 0, 0)" } }),
        getVisibility: () => "always",
        isEligibleNode: () => true,
        placeholderColor: "#6B6B78",
        registerGeneAnchor() {},
        unregisterGeneAnchor() {},
        registerGeneSymbol() {},
      })
      const node = document.querySelector("#word").firstChild
      highlights.update(node, [{ symbol: "TP53", index: 0, length: 4 }])
      const deadline = performance.now() + 5000
      while (performance.now() < deadline) {
        if (
          [...document.querySelectorAll("[style]")].some((el) =>
            (el.style.backgroundImage || "").includes("data:image/svg+xml"),
          )
        )
          break
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }, mode)
    const rect = await page.evaluate(() => {
      const range = document.createRange()
      range.setStart(document.querySelector("#word").firstChild, 0)
      range.setEnd(document.querySelector("#word").firstChild, 4)
      const box = range.getBoundingClientRect()
      return { x: box.left, y: box.top, width: box.width, height: box.height }
    })
    const png = await page.screenshot()
    mkdirSync(OUT, { recursive: true })
    writeFileSync(path.join(OUT, `extension-range-paint-b1383-${mode}.png`), png)
    const padded = {
      x: Math.max(0, Math.floor(rect.x - 24)),
      y: Math.max(0, Math.floor(rect.y - 24)),
      width: Math.ceil(rect.width + 48),
      height: Math.ceil(rect.height + 48),
    }
    const bounds = await redBounds(page, png, padded)
    measurements.push({ mode, count: bounds.count, bounds })
    await page.close()
  }
  writeFileSync(
    path.join(OUT, "extension-range-paint-b1383-modes.json"),
    JSON.stringify(measurements, null, 2),
  )
  for (const measurement of measurements) {
    assert.ok(
      measurement.count > 15,
      `${measurement.mode} painted ${measurement.count} red pixels in its bundled tile`,
    )
  }
})

// B-1383: 100s of always-on words must become a handful of tile layers, not
// one image resource per word. The time guard is deliberately loose for CI.
test("hundreds of always-on marks paint as bounded tile layers, not one image per mark (B-1383)", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  t.after(() => browser.close())
  const cases = [
    { layout: "single-paragraph", count: 500, maxLayers: 60, maxMs: 2500 },
    { layout: "paragraphs", count: 250, maxLayers: 80, maxMs: 2500 },
  ]
  const measurements = []
  for (const testCase of cases) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
    const rows =
      testCase.layout === "paragraphs"
        ? Array.from(
            { length: testCase.count },
            (_, i) =>
              `<p>Paragraph ${i + 1}: this sentence mentions <span class="w">placeholder</span> while discussing biology.</p>`,
          ).join("")
        : ""
    await page.setContent(
      `<!doctype html><html><head><style>
        body{font:18px/1.8 Georgia,serif;margin:32px;max-width:1000px;color:#222;background:#fff}
        p{margin:0 0 14px}
        #single{margin:0;line-height:2.4}
      </style></head><body><main>${
        testCase.layout === "single-paragraph" ? `<p id="single"></p>` : rows
      }</main></body></html>`,
    )
    await addHighlightModules(page)
    const result = await page.evaluate(
      async ({ layout, count, colors }) => {
        window.__longTasks = []
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries())
              window.__longTasks.push(Math.round(entry.duration))
          }).observe({ entryTypes: ["longtask"] })
        } catch {}
        const wordAt = (i) => String.fromCharCode(65 + (i % 26)) + "x".repeat(2 + (i % 9))
        const geneMap = {}
        for (let i = 0; i < count; i += 1) geneMap[`S${i}`] = { c: colors[i % colors.length] }
        const runtime = globalThis.IconoplasmHighlightRuntime.createHighlightRuntime({
          textColors: () => ({ primary: "rgb(24, 22, 20)" }),
        })
        runtime.setMode("pill")
        const highlights = globalThis.IconoplasmRangeHighlights.createRangeHighlights({
          documentRef: document,
          highlightRuntime: runtime,
          getGeneMap: () => geneMap,
          getVisibility: () => "always",
          isEligibleNode: () => true,
          placeholderColor: "#6B6B78",
          registerGeneAnchor() {},
          unregisterGeneAnchor() {},
          registerGeneSymbol() {},
        })
        const t0 = performance.now()
        if (layout === "single-paragraph") {
          const node = document.createTextNode(
            Array.from({ length: count }, (_, i) => wordAt(i)).join(" "),
          )
          document.querySelector("#single").append(node)
          let offset = 0
          const matches = Array.from({ length: count }, (_, i) => {
            const word = wordAt(i)
            const match = { symbol: `S${i}`, index: offset, length: word.length }
            offset += word.length + 1
            return match
          })
          highlights.update(node, matches)
        } else {
          document.querySelectorAll("main p").forEach((row, i) => {
            const span = row.querySelector(".w")
            const word = wordAt(i)
            span.textContent = word
            highlights.update(span.firstChild, [{ symbol: `S${i}`, index: 0, length: word.length }])
          })
        }
        const deadline = performance.now() + 15000
        let items = []
        let committed = false
        while (performance.now() < deadline) {
          items = [...highlights.groups.values()].flatMap((group) => group.items)
          committed =
            items.length === count &&
            items.every((item) => {
              const surface = item.paintSurface
              if (!surface || !surface.tiles?.size) return false
              for (const tile of surface.tiles.values()) {
                if (tile.dirty || !tile.image) return false
              }
              return (surface.element.getAttribute("style") || "").includes("data:image/svg+xml")
            })
          if (committed) break
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        const paintWallMs = performance.now() - t0
        await new Promise((resolve) => setTimeout(resolve, 150))
        const surfaces = [...document.querySelectorAll("[style]")].filter((el) =>
          (el.style.backgroundImage || "").includes("data:image/svg+xml"),
        )
        let layers = 0
        let maxStyleBytes = 0
        for (const el of surfaces) {
          layers += (el.style.backgroundImage.match(/data:image\/svg\+xml/g) || []).length
          maxStyleBytes = Math.max(maxStyleBytes, (el.getAttribute("style") || "").length)
        }
        return {
          committed,
          itemCount: items.length,
          paintWallMs: Math.round(paintWallMs),
          surfaceCount: surfaces.length,
          layers,
          maxStyleBytes,
          longTasks: window.__longTasks,
        }
      },
      { layout: testCase.layout, count: testCase.count, colors: COLORS },
    )
    measurements.push({ case: testCase.layout, count: testCase.count, ...result })
    await page.close()
  }
  writeFileSync(
    path.join(OUT, "extension-range-paint-b1383-scale.json"),
    JSON.stringify(measurements, null, 2),
  )
  for (const measurement of measurements) {
    const maxLayers = measurement.case === "single-paragraph" ? 60 : 80
    assert.equal(measurement.committed, true, `${measurement.case}: all marks were not committed`)
    assert.equal(measurement.itemCount, measurement.count, `${measurement.case}: mark count`)
    assert.ok(
      measurement.layers > 0 && measurement.layers <= maxLayers,
      `${measurement.case}: expected at most ${maxLayers} tile layers, got ${measurement.layers} for ${measurement.count} marks`,
    )
    assert.ok(
      measurement.paintWallMs < 2500,
      `${measurement.case}: ${measurement.count} always-on marks took ${measurement.paintWallMs} ms`,
    )
    assert.ok(
      measurement.longTasks.every((duration) => duration < 1000),
      `${measurement.case}: unexpectedly long paint task ${JSON.stringify(measurement.longTasks)}`,
    )
  }
})

// B-1383: switching to hover must release always-on tile layers; hovering one
// anchor paints only that mark and leaving clears it again.
test("hover visibility clears bundled tiles and repaints only the hovered word (B-1383)", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 800, height: 360 } })
  await page.setContent(
    `<!doctype html><html><head><style>
      body{font:24px/1.8 Georgia,serif;margin:32px;background:#fff;color:#222}
      p{padding:24px;width:520px;line-height:2;background-color:rgb(240, 240, 240)}
    </style></head><body><main><p id="line">TP53 BRCA1 EGFR</p></main></body></html>`,
  )
  await addHighlightModules(page)
  const result = await page.evaluate(async () => {
    let visibility = "always"
    const runtime = globalThis.IconoplasmHighlightRuntime.createHighlightRuntime({
      textColors: () => ({ primary: "rgb(24, 22, 20)" }),
    })
    runtime.setMode("pill")
    const highlights = globalThis.IconoplasmRangeHighlights.createRangeHighlights({
      documentRef: document,
      highlightRuntime: runtime,
      getGeneMap: () => ({
        TP53: { c: "#d94b3d" },
        BRCA1: { c: "#2f7fd1" },
        EGFR: { c: "#1a9a6c" },
      }),
      getVisibility: () => visibility,
      isEligibleNode: () => true,
      placeholderColor: "#6B6B78",
      registerGeneAnchor() {},
      unregisterGeneAnchor() {},
      registerGeneSymbol() {},
    })
    const line = document.querySelector("#line")
    const node = line.firstChild
    highlights.update(node, [
      { symbol: "TP53", index: 0, length: 4 },
      { symbol: "BRCA1", index: 5, length: 5 },
      { symbol: "EGFR", index: 11, length: 4 },
    ])
    const paintedItems = () =>
      [...highlights.groups.values()]
        .flatMap((group) => group.items)
        .filter((item) => item.paintSurface)
    const hasTileStyle = () => (line.style.backgroundImage || "").includes("data:image/svg+xml")
    const waitFor = async (check, message) => {
      const deadline = performance.now() + 5000
      while (performance.now() < deadline) {
        if (check()) return
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      throw new Error(message)
    }
    await waitFor(
      () => paintedItems().length === 3 && hasTileStyle(),
      "always-on marks did not paint",
    )
    const always = {
      painted: paintedItems().length,
      layers: (line.style.backgroundImage.match(/data:image\/svg\+xml/g) || []).length,
      background: getComputedStyle(line).backgroundColor,
    }
    visibility = "hover"
    highlights.refresh()
    await waitFor(
      () => paintedItems().length === 0 && !hasTileStyle(),
      "hover switch did not clear tile layers",
    )
    const cleared = {
      painted: paintedItems().length,
      backgroundImage: line.style.backgroundImage,
      background: getComputedStyle(line).backgroundColor,
      inlineStyle: line.getAttribute("style"),
    }
    const anchor = highlights.groups
      .get(node)
      .items.find((item) => item.anchor.dataset.gene === "BRCA1").anchor
    highlights.hover(anchor)
    await waitFor(() => paintedItems().length === 1 && hasTileStyle(), "hovered word did not paint")
    const hovered = {
      painted: paintedItems().length,
      layers: (line.style.backgroundImage.match(/data:image\/svg\+xml/g) || []).length,
      hoveredSymbol: paintedItems()[0]?.anchor?.dataset?.gene || null,
    }
    highlights.hover(null)
    await waitFor(
      () => paintedItems().length === 0 && !hasTileStyle(),
      "leaving did not clear hovered tile",
    )
    return {
      always,
      cleared,
      hovered,
      leftPainted: paintedItems().length,
      leftRemainingStyle: line.getAttribute("style"),
    }
  })
  writeFileSync(
    path.join(OUT, "extension-range-paint-b1383-hover.json"),
    JSON.stringify(result, null, 2),
  )
  assert.equal(result.always.painted, 3)
  assert.ok(result.always.layers >= 1 && result.always.layers <= 3)
  assert.equal(result.cleared.painted, 0)
  assert.equal(result.cleared.backgroundImage, "")
  assert.equal(
    result.cleared.background,
    "rgb(240, 240, 240)",
    "host background changed on cleanup",
  )
  assert.ok(
    !(result.cleared.inlineStyle || "").includes("background"),
    `cleanup left background inline styles: ${result.cleared.inlineStyle}`,
  )
  assert.equal(result.hovered.painted, 1)
  assert.equal(result.hovered.hoveredSymbol, "BRCA1")
  assert.equal(result.hovered.layers, 1)
  assert.equal(result.leftPainted, 0)
  assert.ok(
    !result.leftRemainingStyle || result.leftRemainingStyle.trim() === "",
    `hover cleanup left inline styles: ${result.leftRemainingStyle}`,
  )
})

// B-1383: unrelated streaming/control mutations must not repaint a highlighted
// paragraph whose own surface did not move.
test("unrelated page mutations do not repaint a highlighted paragraph (B-1383)", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 900, height: 450 } })
  await page.setContent(
    `<!doctype html><html><head><style>
      body{font:18px/1.8 Georgia,serif;margin:32px;background:#fff;color:#222}
      #target{padding:32px;width:700px;line-height:2;background:#fff}
      #noise{margin-bottom:12px}
    </style></head><body><main><div id="noise">noise 0</div><p id="target"><span id="w">TP53 BRCA1 EGFR EZH2 DNMT3A</span></p></main></body></html>`,
  )
  await addHighlightModules(page)
  const result = await page.evaluate(async () => {
    const runtime = globalThis.IconoplasmHighlightRuntime.createHighlightRuntime({
      textColors: () => ({ primary: "rgb(24, 22, 20)" }),
    })
    runtime.setMode("pill")
    const highlights = globalThis.IconoplasmRangeHighlights.createRangeHighlights({
      documentRef: document,
      highlightRuntime: runtime,
      getGeneMap: () => ({
        TP53: { c: "#d94b3d" },
        BRCA1: { c: "#2f7fd1" },
        EGFR: { c: "#1a9a6c" },
        EZH2: { c: "#c17a17" },
        DNMT3A: { c: "#8a4fd3" },
      }),
      getVisibility: () => "always",
      isEligibleNode: () => true,
      placeholderColor: "#6B6B78",
      registerGeneAnchor() {},
      unregisterGeneAnchor() {},
      registerGeneSymbol() {},
    })
    const target = document.querySelector("#target")
    const node = document.querySelector("#w").firstChild
    highlights.update(node, [
      { symbol: "TP53", index: 0, length: 4 },
      { symbol: "BRCA1", index: 5, length: 5 },
      { symbol: "EGFR", index: 11, length: 4 },
      { symbol: "EZH2", index: 16, length: 4 },
      { symbol: "DNMT3A", index: 21, length: 6 },
    ])
    const deadline = performance.now() + 5000
    while (performance.now() < deadline) {
      if ((target.style.backgroundImage || "").includes("data:image/svg+xml")) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    // Let the one-time initial ResizeObserver/viewport refresh settle before
    // counting style writes caused by the unrelated noise mutations.
    const settleDeadline = performance.now() + 2000
    let lastStyle = target.getAttribute("style")
    let stableSince = performance.now()
    while (performance.now() < settleDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 30))
      const style = target.getAttribute("style")
      if (style !== lastStyle) {
        lastStyle = style
        stableSince = performance.now()
      } else if (performance.now() - stableSince > 200) break
    }
    let styleMutations = 0
    const observer = new MutationObserver((records) => {
      for (const record of records) if (record.attributeName === "style") styleMutations += 1
    })
    observer.observe(target, { attributes: true, attributeFilter: ["style"] })
    const noise = document.querySelector("#noise")
    for (let i = 0; i < 20; i += 1) {
      noise.textContent = `noise ${i}`
      noise.style.opacity = String(i % 2 ? 1 : 0.85)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
    observer.disconnect()
    return {
      styleMutations,
      surfaceTag:
        [...document.querySelectorAll("[style]")].find((el) =>
          (el.style.backgroundImage || "").includes("data:image/svg+xml"),
        )?.tagName || null,
    }
  })
  writeFileSync(
    path.join(OUT, "extension-range-paint-b1383-scoped-refresh.json"),
    JSON.stringify(result, null, 2),
  )
  assert.equal(result.surfaceTag, "P", "fixture must keep the paragraph as its own surface")
  assert.equal(result.styleMutations, 0, "unrelated mutations repainted the highlighted paragraph")
})
