// Refreshes every `<image data-gene="...">` portrait URL across
// `quartz/static/intro-maps/*/*.html` against Iconoplasm's live published
// catalog (`https://img.brinedew.bio/catalog/v3/index.json`).
//
// Usage: node ./scripts/sync-intro-map-portraits.mjs [--check]
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const STATIC_DIR = path.join(ROOT, "quartz", "static", "intro-maps")
export const ICONOPLASM_CDN_ORIGIN = "https://img.brinedew.bio"
const CHECK_ONLY = process.argv.includes("--check")

export async function fetchPublishedSmallPortraits(fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`${ICONOPLASM_CDN_ORIGIN}/catalog/v3/index.json`)
  if (!res.ok) {
    throw new Error(`Failed to fetch Iconoplasm catalog: HTTP ${res.status}`)
  }
  const catalog = await res.json()
  const byGene = new Map()
  for (const row of catalog.genes || []) {
    const sym = String(row[0] || "")
      .trim()
      .toUpperCase()
    const sha = String(row[2] || "")
      .trim()
      .toLowerCase()
    if (sym && /^[a-f0-9]{64}$/.test(sha)) {
      byGene.set(sym, `${ICONOPLASM_CDN_ORIGIN}/portraits/v1/${sha.slice(0, 2)}/${sha}/small.webp`)
    }
  }
  return byGene
}

export async function syncIntroMapPortraits({
  staticDir = STATIC_DIR,
  checkOnly = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const byGene = await fetchPublishedSmallPortraits(fetchImpl)
  let filesChecked = 0
  let filesChanged = 0
  let urlsUpdated = 0
  const missingGenes = new Set()

  for (const entry of fs.readdirSync(staticDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const subDir = path.join(staticDir, entry.name)
    for (const file of fs.readdirSync(subDir).sort()) {
      if (!file.endsWith(".html")) continue
      const fullPath = path.join(subDir, file)
      const before = fs.readFileSync(fullPath, "utf8")
      filesChecked++
      let fileUpdates = 0

      const after = before.replace(/<image\b[^>]*>/gis, (tag) => {
        const gm = tag.match(/\bdata-gene="([A-Z0-9-]+)"/i)
        if (!gm) return tag
        const gene = gm[1].toUpperCase()
        const latest = byGene.get(gene)
        if (!latest) {
          missingGenes.add(gene)
          return tag
        }
        const curHref = (tag.match(/\bhref="([^"]+)"/i) || [])[1] || ""
        if (curHref === latest) return tag
        fileUpdates++
        let updated = tag.replace(/\s+(?:xlink:)?href="[^"]*"/gi, "")
        updated = updated.replace(/(\s*\/?>)$/, ` href="${latest}" xlink:href="${latest}"$1`)
        return updated
      })

      if (after !== before) {
        filesChanged++
        urlsUpdated += fileUpdates
        if (!checkOnly) {
          fs.writeFileSync(fullPath, after, "utf8")
        }
      }
    }
  }

  return { filesChecked, filesChanged, urlsUpdated, missingGenes: [...missingGenes].sort() }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await syncIntroMapPortraits({ checkOnly: CHECK_ONLY })
  console.log(
    `sync-intro-map-portraits: checked ${report.filesChecked} maps, ${report.filesChanged} changed (${report.urlsUpdated} portrait URLs), missing=${report.missingGenes.length}`,
  )
  if (report.missingGenes.length) {
    console.error("Missing published Iconoplasm genes:", report.missingGenes.join(", "))
    process.exit(1)
  }
  if (CHECK_ONLY && report.filesChanged > 0) {
    console.error(
      "Portrait URLs are out of sync with img.brinedew.bio. Run: pnpm run sync:intro-map-portraits",
    )
    process.exit(1)
  }
}
