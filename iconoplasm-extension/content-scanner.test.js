import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { parseHTML } from "linkedom"

await import("./content-matcher.js")
await import("./content-scanner.js")

const nodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }

function readSkipTagsFromContentScript() {
  const source = readFileSync(new URL("./content.js", import.meta.url), "utf8")
  const match = source.match(/const SKIP_TAGS = new Set\((\[[^\]]+\])\)/)
  assert.ok(match, "content.js must define SKIP_TAGS")
  return new Set(JSON.parse(match[1]))
}

function scanLabels(html, genes, skipTags) {
  const { document } = parseHTML(`<html><body>${html}</body></html>`)
  const matcher = globalThis.IconoplasmContentMatcher.createGeneMatcher(genes)
  const labels = []
  const scanner = globalThis.IconoplasmContentScanner.createPageScanner({
    documentRef: document,
    windowRef: {},
    nodeFilter,
    skipTags,
    getMatcher: () => matcher,
    annotations: {
      update(node, matches) {
        for (const match of matches) {
          labels.push(node.data.slice(match.index, match.index + match.length))
        }
        return matches.length
      },
      remove() {},
    },
  })
  scanner.scanPage(document.body)
  return labels
}

const GENES = {
  ADAM10: {},
  ADAM17: {},
  PSEN1: {},
  PSEN2: {},
  NCSTN: {},
  APH1A: {},
  APH1B: {},
  PSENEN: {},
  RBPJ: {},
  RBPJL: {},
  HES1: {},
  NOTCH1: {},
  MAX: {},
  SET: {},
  BAD: {},
  CAT: {},
  MAP: {},
  TGFB1: { n: "transforming growth factor beta 1", a: ["TGF-β1"] },
  IFNG: { n: "interferon gamma" },
}

test("inline <code> gene names and gene lists are highlighted while actual code stays skipped", () => {
  const skipTags = readSkipTagsFromContentScript()
  assert.equal(skipTags.has("CODE"), false, "CODE is filtered dynamically by content-scanner.js")
  assert.equal(skipTags.has("PRE"), false, "PRE is filtered dynamically by content-scanner.js")

  const html = `
    <ul>
      <li>S2 cleavage: <code>ADAM10</code>, <code>ADAM17</code></li>
      <li>γ-secretase: <code>PSEN1</code>, <code>PSEN2</code>, <code>NCSTN</code>, <code>APH1A</code> (and <code>APH1B</code>), <code>PSENEN</code></li>
      <li>DNA-binding hub: <code>RBPJ</code> (and <code>RBPJL</code>)</li>
      <li>List inside one tag: <code>ADAM10, ADAM17, PSEN1</code></li>
      <li>Slash list: <code>RBPJ / RBPJL</code></li>
      <li>Semicolon list: <code>PSEN1; PSEN2; NCSTN</code></li>
      <li>And list: <code>RBPJ and RBPJL</code></li>
      <li>Arrow pathway: <code>NOTCH1 → RBPJ → HES1</code></li>
      <li>Greek symbol: <code>TGF-β1</code>, <code>IFN-γ</code></li>
    </ul>
    <p>Code to skip:
      <code>const MAX = 3;</code>
      <code>MAX_RETRIES</code>
      <code>obj.SET()</code>
      <code>return CAT;</code>
      <code>BAD request</code>
      <code>src/core/MAP</code>
      <code>git SET</code>
      <code>className="MAP"</code>
      <code>ADAM10;</code>
      <code>--flag=MAX</code>
    </p>
  `
  assert.deepEqual(scanLabels(html, GENES, skipTags), [
    "ADAM10",
    "ADAM17",
    "PSEN1",
    "PSEN2",
    "NCSTN",
    "APH1A",
    "APH1B",
    "PSENEN",
    "RBPJ",
    "RBPJL",
    "ADAM10",
    "ADAM17",
    "PSEN1",
    "RBPJ",
    "RBPJL",
    "PSEN1",
    "PSEN2",
    "NCSTN",
    "RBPJ",
    "RBPJL",
    "NOTCH1",
    "RBPJ",
    "HES1",
    "TGF-β1",
    "IFN-γ",
  ])
})

test("<pre> gene lists are highlighted while <pre> code blocks stay skipped", () => {
  const skipTags = readSkipTagsFromContentScript()
  const html = `
    <pre><code>ADAM10
ADAM17
PSEN1, PSEN2</code></pre>
    <pre><code>- RBPJ
- RBPJL
- HES1</code></pre>
    <pre><code>1. NOTCH1
2. PSENEN</code></pre>
    <pre><code>const gene = ADAM10;</code></pre>
    <pre><code><span class="hljs-variable">PSEN1</span> = true;</code></pre>
    <pre><code>function run() {
  return MAX;
}</code></pre>
    <pre><code># Notch genes
ADAM10, ADAM17</code></pre>
  `
  assert.deepEqual(scanLabels(html, GENES, skipTags), [
    "ADAM10",
    "ADAM17",
    "PSEN1",
    "PSEN2",
    "RBPJ",
    "RBPJL",
    "HES1",
    "NOTCH1",
    "PSENEN",
  ])
})

test("streaming code transition invalidates cached eligibility", () => {
  const skipTags = readSkipTagsFromContentScript()
  const { document } = parseHTML(`<html><body><pre><code>ADAM10</code></pre></body></html>`)
  const matcher = globalThis.IconoplasmContentMatcher.createGeneMatcher(GENES)
  const scanner = globalThis.IconoplasmContentScanner.createPageScanner({
    documentRef: document,
    windowRef: {},
    nodeFilter,
    skipTags,
    getMatcher: () => matcher,
    annotations: { update: (_node, matches) => matches.length, remove() {} },
  })
  const textNode = document.querySelector("code").firstChild
  assert.equal(scanner.isNodeEligible(textNode), true)
  textNode.data = "ADAM10 = 1"
  assert.equal(scanner.isNodeEligible(textNode), false)
})

test("skipped container ancestors suppress nested spans", () => {
  const skipTags = readSkipTagsFromContentScript()
  const html = `
    <p>Prose mentions <code>ADAM10</code>.</p>
    <svg><g><text>PSEN1</text></g></svg>
    <math><mi>RBPJ</mi></math>
  `
  assert.deepEqual(scanLabels(html, GENES, skipTags), ["ADAM10"])
})

test("content.js wires dynamic node eligibility into rangeHighlights", () => {
  const source = readFileSync(new URL("./content.js", import.meta.url), "utf8")
  assert.match(source, /function hasSkippedTag\(el\)/)
  assert.match(source, /pageScanner\.isNodeEligible\(node\)/)
})
