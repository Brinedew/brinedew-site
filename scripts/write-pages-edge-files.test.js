import assert from "node:assert/strict"

import test from "node:test"

import {
  INDEXNOW_KEY,
  INDEXNOW_KEY_FILENAME,
  pagesHeadersFile,
  pagesIndexNowKeyFile,
  pagesRedirectsFile,
  pagesRobotsFile,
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
