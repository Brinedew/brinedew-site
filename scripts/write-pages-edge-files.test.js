import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import assert from "node:assert/strict"

import test from "node:test"

import { checkIntroMapsSync } from "./check-intro-maps-sync.mjs"
import {
  INDEXNOW_KEY,
  INDEXNOW_KEY_FILENAME,
  pagesHeadersFile,
  pagesIndexNowKeyFile,
  pagesRedirectsFile,
  pagesRobotsFile,
  stampIntroMapsAssetVersions,
} from "./write-pages-edge-files.mjs"

// B-834: brinedew.bio and geneguessr.brinedew.bio documents and assets are
// served by Pages directly. These files replace what the edge Worker did on
// every request, so a missing header or redirect is a real regression.

test("every static response carries the security headers and the default CSP", () => {
  const headers = pagesHeadersFile()
  const global = headers.slice(headers.indexOf("/*\n"), headers.indexOf("/apps/geneguessr/*"))
  for (const name of [
    "X-Content-Type-Options: nosniff",
    "X-Frame-Options: DENY",
    "Strict-Transport-Security:",
    "Cross-Origin-Opener-Policy: same-origin",
    "Content-Security-Policy: default-src 'self'",
  ]) {
    assert.ok(global.includes(name), name)
  }
  assert.doesNotMatch(global, /unsafe-eval/)
})

test("only the GeneGuessr game document gets the Mol* CSP", () => {
  const headers = pagesHeadersFile()
  const game = headers.slice(
    headers.indexOf("/apps/geneguessr/*"),
    headers.indexOf("/static/intro-maps/*"),
  )
  assert.match(game, /! Content-Security-Policy/)
  assert.match(game, /script-src [^;]*'unsafe-eval'/)
  assert.match(game, /connect-src 'self' data: blob:/)
  assert.match(game, /frame-ancestors 'none'/)
})

test("only /static/intro-maps/* allows same-origin iframe embedding", () => {
  const headers = pagesHeadersFile()
  const global = headers.slice(headers.indexOf("/*\n"), headers.indexOf("/apps/geneguessr/*"))
  assert.match(global, /X-Frame-Options: DENY/)
  assert.match(global, /frame-ancestors 'none'/)

  const maps = headers.slice(
    headers.indexOf("/static/intro-maps/*"),
    headers.indexOf("/static/vendor/*"),
  )
  assert.match(maps, /! X-Frame-Options/)
  assert.match(maps, /X-Frame-Options: SAMEORIGIN/)
  assert.match(maps, /! Content-Security-Policy/)
  assert.match(maps, /frame-ancestors 'self'/)
  assert.doesNotMatch(maps, /unsafe-eval/)
})

test("no redirect is issued for the GeneGuessr game document path", () => {
  // A redirect for the GeneGuessr document path would loop with the zone
  // rewrite that maps geneguessr.brinedew.bio/ onto it.
  assert.doesNotMatch(pagesRedirectsFile(), /^\/apps\/geneguessr/m)
})

test("robots.txt allows root, disallows /api/, blocks SEO scrapers, and points to sitemap", () => {
  const robots = pagesRobotsFile()
  assert.match(robots, /^User-agent: \*\nAllow: \/\nDisallow: \/api\//m)
  assert.match(robots, /^User-agent: AhrefsBot\nDisallow: \//m)
  assert.match(robots, /^Sitemap: https:\/\/brinedew\.bio\/sitemap\.xml$/m)
})

test("IndexNow key file matches a 32-hex key and its filename", () => {
  assert.match(INDEXNOW_KEY, /^[0-9a-f]{32}$/)
  assert.equal(INDEXNOW_KEY_FILENAME, `${INDEXNOW_KEY}.txt`)
  assert.equal(pagesIndexNowKeyFile(), `${INDEXNOW_KEY}\n`)
})

test("stampIntroMapsAssetVersions writes a deterministic content hash into built intro-maps files", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "intro-maps-stamp-"))
  try {
    const mapsRoot = path.join(dir, "static", "intro-maps")
    mkdirSync(path.join(mapsRoot, "maps"), { recursive: true })
    writeFileSync(path.join(mapsRoot, "manifest.json"), '{"a":1}\n')
    writeFileSync(path.join(mapsRoot, "renderer.css"), ".x{}\n")
    writeFileSync(path.join(mapsRoot, "embed.css"), ".y{}\n")
    writeFileSync(
      path.join(mapsRoot, "embed.js"),
      'const U = "/static/intro-maps/manifest.json?v=3"\n',
    )
    writeFileSync(
      path.join(mapsRoot, "renderer.js"),
      'fetch("/static/intro-maps/maps/" + id + ".svg?v=3")\n',
    )
    writeFileSync(
      path.join(mapsRoot, "viewer.html"),
      '<link href="/static/intro-maps/renderer.css?v=3" /><script src="/static/intro-maps/renderer.js?v=3"></script>\n',
    )
    writeFileSync(path.join(mapsRoot, "maps", "demo.svg"), "<svg></svg>\n")

    const v1 = await stampIntroMapsAssetVersions({ publicRoot: dir })
    const v2 = await stampIntroMapsAssetVersions({ publicRoot: dir })
    assert.match(v1, /^[a-f0-9]{12}$/)
    assert.equal(v1, v2)
    assert.match(
      readFileSync(path.join(mapsRoot, "embed.js"), "utf8"),
      new RegExp(`manifest\\.json\\?v=${v1}`),
    )
    assert.match(
      readFileSync(path.join(mapsRoot, "renderer.js"), "utf8"),
      new RegExp(`\\.svg\\?v=${v1}`),
    )
    assert.match(
      readFileSync(path.join(mapsRoot, "viewer.html"), "utf8"),
      new RegExp(`renderer\\.css\\?v=${v1}.*renderer\\.js\\?v=${v1}`),
    )

    writeFileSync(path.join(mapsRoot, "maps", "demo.svg"), "<svg><g/></svg>\n")
    const v3 = await stampIntroMapsAssetVersions({ publicRoot: dir })
    assert.notEqual(v3, v1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("checkIntroMapsSync errors on missing master SVGs and warns on unmanifested wiki embeds", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "intro-maps-sync-"))
  try {
    const mapsDir = path.join(dir, "maps")
    const wikiDir = path.join(dir, "wiki")
    mkdirSync(mapsDir, { recursive: true })
    mkdirSync(wikiDir, { recursive: true })
    const manifestPath = path.join(dir, "manifest.json")
    writeFileSync(
      manifestPath,
      JSON.stringify({
        "intro-ok-map-v2.svg": { map: "ok" },
        "intro-broken-map-v2.svg": { map: "missing" },
      }),
    )
    writeFileSync(path.join(mapsDir, "ok.svg"), "<svg></svg>")
    writeFileSync(
      path.join(wikiDir, "Introduction to Test.md"),
      "![[intro-ok-map-v2.svg]]\n![[intro-orphan-map-v2.svg]]\n",
    )

    const result = checkIntroMapsSync({ manifestPath, mapsDir, wikiDir })
    assert.equal(result.errors.length, 1)
    assert.match(result.errors[0], /missing\.svg/)
    assert.equal(result.warnings.length, 1)
    assert.match(result.warnings[0], /intro-orphan-map-v2\.svg/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
