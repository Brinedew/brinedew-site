// Typed exporter that renders Brinedew's unified Iconoplasm Studio pathway maps
// straight into Anki's collection.media as crisp WebPs with fresh Iconoplasm portraits.
//
// Zero spin-off layout/routing engine: every map flows through
//   fetchPublishedSmallPortraits() -> buildIntroMapFromStudioDocument() -> sharp raster + portrait composite
// so Anki always matches the Website wiki & Iconoplasm Studio.
//
// Usage:
//   pnpm run sync:anki-maps                        # fetch fresh portraits, rebuild unified SVGs, export WebPs to Anki
//   node ./scripts/sync-anki-maps.mjs --skip-build # rasterize existing maps/*.svg without re-running libavoid
//   node ./scripts/sync-anki-maps.mjs --out-dir X  # export WebPs to directory X instead of Anki collection.media
//   node ./scripts/sync-anki-maps.mjs --only wnt,hedgehog
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import sharp from "sharp"
import { buildIntroMapFromStudioDocument } from "./build-intro-map.mjs"
import { printLintReport } from "./lint-intro-map.mjs"
import { fetchPublishedSmallPortraits } from "./sync-intro-map-portraits.mjs"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const TEMPLATES_DIR = path.join(ROOT, "quartz", "static", "iconoplasm", "studio", "templates")
const MAPS_DIR = path.join(ROOT, "quartz", "static", "intro-maps", "maps")

export const ANKI_PATHWAY_MAPS = Object.freeze([
  Object.freeze({ mapId: "wnt", mediaFile: "wiki_wnt_map.webp", template: "wnt.json" }),
  Object.freeze({
    mapId: "hedgehog",
    mediaFile: "wiki_hedgehog_map.webp",
    template: "hedgehog.json",
  }),
  Object.freeze({ mapId: "notch", mediaFile: "wiki_notch_map.webp", template: "notch.json" }),
  Object.freeze({ mapId: "smad", mediaFile: "wiki_smad_map.webp", template: "smad.json" }),
  Object.freeze({ mapId: "mtor", mediaFile: "wiki_mtor_map.webp", template: "mtor.json" }),
  Object.freeze({ mapId: "g1s", mediaFile: "wiki_g1s_map.webp", template: "g1s.json" }),
  Object.freeze({ mapId: "g2m", mediaFile: "wiki_g2m_map.webp", template: "g2m.json" }),
  Object.freeze({
    mapId: "anaphase",
    mediaFile: "wiki_anaphase_map.webp",
    template: "anaphase.json",
  }),
  Object.freeze({
    mapId: "dna-licensing",
    mediaFile: "wiki_dna_licensing_map.webp",
    template: "dna-licensing.json",
  }),
])

export function defaultAnkiMediaDir() {
  if (process.env.ANKI_MEDIA_DIR) return process.env.ANKI_MEDIA_DIR
  const appData = process.env.APPDATA
  if (appData) {
    const p = path.join(appData, "Anki2", "biokozlov", "collection.media")
    if (fs.existsSync(p)) return p
  }
  throw new Error(
    "Could not locate Anki collection.media directory. Pass --media-dir <path> or set ANKI_MEDIA_DIR.",
  )
}

async function fetchAsPngBuffer(url, cache) {
  if (cache.has(url)) return cache.get(url)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching Iconoplasm portrait ${url}`)
  const raw = Buffer.from(await res.arrayBuffer())
  const png = await sharp(raw).png().toBuffer()
  cache.set(url, png)
  return png
}

export async function renderUnifiedSvgToWebp(
  svgPath,
  { scale = 1.5, quality = 86, portraitCache = new Map() } = {},
) {
  let svg = fs.readFileSync(svgPath, "utf8")
  const vbMatch = svg.match(/viewBox="([^"]+)"/)
  if (!vbMatch) throw new Error(`Missing viewBox in ${svgPath}`)
  const [vx, vy, vw, vh] = vbMatch[1].split(/\s+/).map(Number)
  svg = svg.replace(
    /(<svg[^>]*>)/,
    `$1<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#ffffff"/>`,
  )

  const overlays = []
  for (const m of svg.matchAll(/<image\b([^>]*)>/gi)) {
    const attrs = m[1]
    const href = (attrs.match(/\bhref="([^"]+)"/i) || [])[1]
    const x = parseFloat((attrs.match(/\bx="([^"]+)"/i) || [])[1])
    const y = parseFloat((attrs.match(/\by="([^"]+)"/i) || [])[1])
    const w = parseFloat((attrs.match(/\bwidth="([^"]+)"/i) || [])[1])
    const h = parseFloat((attrs.match(/\bheight="([^"]+)"/i) || [])[1])
    if (
      href &&
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Number.isFinite(w) &&
      Number.isFinite(h)
    ) {
      overlays.push({ href, x, y, w, h })
    }
  }

  // librsvg inside sharp skips embedded WebP data URIs, so rasterize base vectors
  // first and composite each PNG-decoded Iconoplasm portrait at its exact SVG box.
  const baseSvg = svg.replace(/<image\b[^>]*>/gi, "")
  const basePng = await sharp(Buffer.from(baseSvg), { density: 72 * scale })
    .resize(Math.round(vw * scale), Math.round(vh * scale))
    .flatten({ background: "#ffffff" })
    .png()
    .toBuffer()

  const comps = []
  for (const o of overlays) {
    const pbuf = await fetchAsPngBuffer(o.href, portraitCache)
    const pw = Math.round(o.w * scale)
    const ph = Math.round(o.h * scale)
    const r = Math.round(3 * scale)
    const mask = Buffer.from(
      `<svg width="${pw}" height="${ph}"><rect x="0" y="0" width="${pw}" height="${ph}" rx="${r}" ry="${r}" fill="#fff"/></svg>`,
    )
    const resized = await sharp(pbuf)
      .resize(pw, ph, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .composite([{ input: mask, blend: "dest-in" }])
      .png()
      .toBuffer()
    comps.push({
      input: resized,
      left: Math.round((o.x - vx) * scale),
      top: Math.round((o.y - vy) * scale),
    })
  }

  const webp = await sharp(basePng)
    .composite(comps)
    .flatten({ background: "#ffffff" })
    .webp({ quality, effort: 5 })
    .toBuffer()

  return {
    webp,
    portraits: overlays.length,
    width: Math.round(vw * scale),
    height: Math.round(vh * scale),
    sha256: crypto.createHash("sha256").update(webp).digest("hex"),
  }
}

export async function syncAnkiMaps({
  only = null,
  skipBuild = false,
  outDir = null,
  scale = 1.5,
  quality = 86,
  strict = true,
} = {}) {
  const destDir = outDir ? path.resolve(outDir) : defaultAnkiMediaDir()
  fs.mkdirSync(destDir, { recursive: true })

  const selected = only?.length
    ? ANKI_PATHWAY_MAPS.filter((m) => only.includes(m.mapId))
    : ANKI_PATHWAY_MAPS
  if (!selected.length) throw new Error(`No pathway maps matched --only=${only?.join(",")}`)

  const portraitsMap = skipBuild ? null : await fetchPublishedSmallPortraits()
  const portraitCache = new Map()
  const report = []

  for (const entry of selected) {
    const svgPath = path.join(MAPS_DIR, `${entry.mapId}.svg`)
    if (!skipBuild) {
      const templatePath = path.join(TEMPLATES_DIR, entry.template)
      const raw = JSON.parse(fs.readFileSync(templatePath, "utf8"))
      const built = await buildIntroMapFromStudioDocument(raw, {
        outId: entry.mapId,
        mapsDir: MAPS_DIR,
        portraitsMap,
        runLint: true,
      })
      if (built.lintResult) {
        printLintReport([built.lintResult])
        if (strict && built.lintResult.errors.length > 0) {
          throw new Error(
            `Lint failed for ${entry.mapId} (${built.lintResult.errors.length} error(s))`,
          )
        }
      }
    }

    const rendered = await renderUnifiedSvgToWebp(svgPath, { scale, quality, portraitCache })
    const destPath = path.join(destDir, entry.mediaFile)
    const prevHash = fs.existsSync(destPath)
      ? crypto.createHash("sha256").update(fs.readFileSync(destPath)).digest("hex")
      : null
    const changed = prevHash !== rendered.sha256
    if (changed) fs.writeFileSync(destPath, rendered.webp)
    report.push({
      mapId: entry.mapId,
      mediaFile: entry.mediaFile,
      destPath,
      portraits: rendered.portraits,
      width: rendered.width,
      height: rendered.height,
      kb: Math.round(rendered.webp.length / 1024),
      sha12: rendered.sha256.slice(0, 12),
      status: prevHash === null ? "created" : changed ? "updated" : "unchanged",
    })
  }
  return { destDir, report }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  const skipBuild = argv.includes("--skip-build")
  const noStrict = argv.includes("--no-strict")
  const getOpt = (flag) => {
    const i = argv.indexOf(flag)
    return i >= 0 && argv[i + 1] ? argv[i + 1] : null
  }
  const onlyArg = getOpt("--only")
  const only = onlyArg
    ? onlyArg
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : null
  const outDir = getOpt("--out-dir") || getOpt("--media-dir")
  const scale = Number(getOpt("--scale") || 1.5)
  const quality = Number(getOpt("--quality") || 86)

  const { destDir, report } = await syncAnkiMaps({
    only,
    skipBuild,
    outDir,
    scale,
    quality,
    strict: !noStrict,
  })
  console.log(`\nsync-anki-maps -> ${destDir}`)
  for (const r of report) {
    console.log(
      `  [${r.status.padEnd(9)}] ${r.mediaFile.padEnd(28)} ${r.width}x${r.height} portraits=${r.portraits} ${r.kb}KB sha256:${r.sha12}`,
    )
  }
}
