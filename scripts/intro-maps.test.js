import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import vm from "node:vm"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const STATIC_DIR = path.join(ROOT, "quartz", "static", "intro-maps")
const ATT_DIR = path.join(ROOT, "content", "Attachments")
const MANIFEST_PATH = path.join(STATIC_DIR, "manifest.json")

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"))
const entries = Object.entries(manifest)

test("intro-maps shared runtime, stylesheets, and manifest exist with zero local icon copies", () => {
  for (const rel of [
    "tailwind.css",
    "host.css",
    "runtime.js",
    "embed.css",
    "embed.js",
    "fog-config.json",
  ]) {
    assert.ok(fs.existsSync(path.join(STATIC_DIR, rel)), `missing ${rel}`)
  }
  assert.equal(
    fs.existsSync(path.join(STATIC_DIR, "icons")),
    false,
    "icons/ directory must not duplicate Iconoplasm CDN portraits into git",
  )
  assert.ok(entries.length >= 37, `expected at least 37 manifest entries, found ${entries.length}`)

  const fogCfg = JSON.parse(fs.readFileSync(path.join(STATIC_DIR, "fog-config.json"), "utf8"))
  assert.equal(
    Object.keys(fogCfg.families || {}).length,
    7,
    "fog-config must define all 7 Intro families",
  )

  // Every static SVG in a family must share the exact viewBox of its single master HTML (0px shift invariant)
  const masterViewBoxes = new Map()
  for (const [key, entry] of entries) {
    assert.ok(
      typeof entry.chapter === "number" && entry.chapter >= 2,
      `${key} missing numeric chapter`,
    )
    const svgPath = path.join(ATT_DIR, entry.svg)
    const svgRaw = fs.readFileSync(svgPath, "utf8")
    const vbMatch = svgRaw.match(/viewBox="([^"]+)"/i)
    assert.ok(vbMatch, `${entry.svg} missing viewBox`)
    if (!masterViewBoxes.has(entry.html)) {
      masterViewBoxes.set(entry.html, vbMatch[1])
    } else {
      assert.equal(
        vbMatch[1],
        masterViewBoxes.get(entry.html),
        `${entry.svg} viewBox drifted from master ${entry.html}`,
      )
    }
  }

  const runtimeJs = fs.readFileSync(path.join(STATIC_DIR, "runtime.js"), "utf8")
  assert.equal(
    runtimeJs.includes("intro-icono-link"),
    false,
    "runtime.js must not inject a hover-mutating top-left link that shifts map headers",
  )
  assert.ok(
    runtimeJs.includes('replace(/\\.html$/i, "")'),
    "runtime.js must strip .html when matching masterHtml for Cloudflare Pages clean URLs",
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
})

test("every manifest entry has valid interactive HTML, static SVG, small.webp CDN portraits, and zero syntax errors", () => {
  for (const [key, entry] of entries) {
    assert.equal(entry.interactive, true, `${key} should be interactive`)
    assert.ok(entry.html?.startsWith("/static/intro-maps/"), `${key} bad html path`)

    const htmlPath = path.join(ROOT, "quartz", entry.html.replace(/^\//, ""))
    const svgPath = path.join(ATT_DIR, entry.svg)
    assert.ok(fs.existsSync(htmlPath), `missing interactive HTML: ${htmlPath}`)
    assert.ok(fs.existsSync(svgPath), `missing static SVG: ${svgPath}`)

    const html = fs.readFileSync(htmlPath, "utf8")
    assert.ok(
      html.includes('href="/static/intro-maps/tailwind.css"'),
      `${entry.html} missing tailwind.css`,
    )
    assert.match(
      html,
      /href="\/static\/intro-maps\/host\.css(?:\?v=\d+)?"/,
      `${entry.html} missing host.css`,
    )
    assert.match(
      html,
      /src="\/static\/intro-maps\/runtime\.js(?:\?v=\d+)?"/,
      `${entry.html} missing runtime.js`,
    )

    // No external CDN/GitHub/Google Fonts URLs; only img.brinedew.bio small.webp portraits and W3C XML namespaces
    const urls = (html.match(/https?:\/\/[^"'\s<>`)]+/g) || []).filter(
      (u) => !u.startsWith("http://www.w3.org/"),
    )
    for (const u of urls) {
      assert.match(
        u,
        /^https:\/\/img\.brinedew\.bio\/portraits\/v1\/[a-f0-9]{2}\/[a-f0-9]{64}\/small\.webp$/,
        `disallowed external URL in ${entry.html}: ${u}`,
      )
    }

    // Every <image> carries data-gene and uses small.webp
    const images = html.match(/<image\b[^>]*>/gis) || []
    assert.ok(images.length > 0, `${entry.html} has zero <image> portraits`)
    for (const tag of images) {
      assert.match(tag, /\bdata-gene="[A-Z0-9-]+"/, `${entry.html} <image> missing data-gene`)
      assert.match(tag, /\/small\.webp"/, `${entry.html} <image> not using small.webp`)
    }

    // No invalid <svg height="auto"> or <svg width="auto">
    assert.doesNotMatch(
      html,
      /<svg\b[^>]*\b(?:width|height)=["']auto["']/i,
      `${entry.html} has invalid SVG auto length attribute`,
    )

    // Every inline <script> parses cleanly
    for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      const code = m[1].trim()
      if (!code) continue
      new vm.Script(code, { filename: entry.html })
    }
  }
})
