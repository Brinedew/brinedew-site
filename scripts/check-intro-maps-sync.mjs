// Detects split-repo drift between Brinedew/brinedew-content and
// Brinedew/brinedew-site's intro-maps registry.
//
// - Hard error (exit 1): manifest.json references a maps/<id>.svg that does not
//   exist in brinedew-site (same-repo broken asset).
// - Warning (exit 0, GitHub Actions ::warning::): a wiki page in content/wiki/
//   embeds an intro-*-map-v*.svg that is missing from manifest.json. Warning
//   instead of failing avoids blocking unrelated Obsidian edits while a new
//   Intro page's master SVG is still being built.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const MAP_EMBED_RE = /intro-[a-z0-9-]+-map-v\d+\.svg/gi

export function checkIntroMapsSync({
  manifestPath = path.join(root, "quartz", "static", "intro-maps", "manifest.json"),
  mapsDir = path.join(root, "quartz", "static", "intro-maps", "maps"),
  wikiDir = path.join(root, "content", "wiki"),
} = {}) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  const errors = []
  const warnings = []

  for (const [key, entry] of Object.entries(manifest)) {
    if (!entry?.map) {
      errors.push(`manifest.json entry "${key}" is missing "map" id`)
      continue
    }
    const svgPath = path.join(mapsDir, `${entry.map}.svg`)
    if (!existsSync(svgPath)) {
      errors.push(`manifest.json entry "${key}" points to missing maps/${entry.map}.svg`)
    }
  }

  if (existsSync(wikiDir)) {
    const missingByFile = new Map()
    for (const name of readdirSync(wikiDir).sort()) {
      if (!name.endsWith(".md")) continue
      const text = readFileSync(path.join(wikiDir, name), "utf8")
      const matches = new Set((text.match(MAP_EMBED_RE) || []).map((m) => m.toLowerCase()))
      const missing = [...matches].filter((key) => !manifest[key]).sort()
      if (missing.length) missingByFile.set(name, missing)
    }
    for (const [name, missing] of missingByFile) {
      warnings.push(
        `content/wiki/${name} references ${missing.join(", ")} missing from quartz/static/intro-maps/manifest.json (interactive stage will stay disabled until brinedew-site ships the map)`,
      )
    }
  }

  return { errors, warnings, manifestCount: Object.keys(manifest).length }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { errors, warnings, manifestCount } = checkIntroMapsSync()
  for (const warning of warnings) {
    console.warn(`::warning title=Intro map drift::${warning}`)
  }
  for (const error of errors) {
    console.error(`::error title=Intro map manifest error::${error}`)
  }
  if (errors.length) {
    process.exitCode = 1
  } else {
    console.log(
      `intro-maps-sync: checked ${manifestCount} manifest entries, 0 errors, ${warnings.length} warning(s)`,
    )
  }
}
