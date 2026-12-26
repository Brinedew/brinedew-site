import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  introMapSpecSymbols,
  introSpecToStudioDocument,
  isIntroMapSpec,
  lintStudioDocument,
  studioDocumentToIntroSpec,
} from "./pathway-core.js"
import { createDiagramDocument, addGeneNode, connectGeneNodes } from "./diagram-document.js"

const ROOT = fileURLToPath(new URL("../../..", import.meta.url))

function fakeAsset(symbol) {
  return {
    symbol,
    canonical_url: `https://img.brinedew.bio/blots/v1/00/${"a".repeat(64)}.webp`,
    width: 640,
    height: 480,
  }
}

test("isIntroMapSpec separates declarative Intro specs from Studio v5 documents", () => {
  const smad = JSON.parse(
    fs.readFileSync(path.join(ROOT, "scripts", "intro-map-specs", "smad.json"), "utf8"),
  )
  assert.equal(isIntroMapSpec(smad), true)
  assert.equal(isIntroMapSpec(createDiagramDocument({ title: "Studio doc" })), false)
  assert.equal(isIntroMapSpec({ pages: [] }), false)
})

test("SMAD Intro spec round-trips cleanly through Studio v5 document and back", () => {
  const smad = JSON.parse(
    fs.readFileSync(path.join(ROOT, "scripts", "intro-map-specs", "smad.json"), "utf8"),
  )
  const symbols = introMapSpecSymbols(smad)
  assert.equal(symbols.length, 22)
  const assets = new Map(symbols.map((s) => [s, fakeAsset(s)]))

  const { document: studioDoc, meta, missingSymbols } = introSpecToStudioDocument(smad, assets)
  assert.deepEqual(missingSymbols, [])
  assert.equal(studioDoc.width, 1080)
  assert.equal(studioDoc.height, 1360)
  assert.equal(studioDoc.nodes.filter((n) => n.type === "gene").length, 22)
  assert.equal(studioDoc.nodes.filter((n) => n.type === "molecule").length, 2)
  assert.equal(studioDoc.edges.length, 37)

  const exported = studioDocumentToIntroSpec(studioDoc, meta)
  assert.equal(exported.id, "smad")
  assert.equal(exported.nodes.length, 24)
  assert.equal(exported.edges.length, 37)
  assert.equal(exported.columns.length, 3)
  assert.equal(exported.territories.length, 12)
  assert.equal(exported.dividers.length, 3)
  assert.equal(exported.compartments.length, 7)

  const report = lintStudioDocument(studioDoc, meta)
  assert.equal(report.stats.nodes, 24)
  assert.equal(report.stats.edges, 37)
  assert.ok(Array.isArray(report.errors) && Array.isArray(report.warnings))
})

test("lintStudioDocument catches overlapping nodes, missing notes, and horizontal aspect", () => {
  let doc = createDiagramDocument({ title: "Overlap test", width: 1200, height: 800 })
  doc = addGeneNode(doc, {
    id: "g1",
    symbol: "TP53",
    x: 100,
    y: 100,
    width: 120,
    asset: fakeAsset("TP53"),
  }).document
  doc = addGeneNode(doc, {
    id: "g2",
    symbol: "MDM2",
    x: 140,
    y: 120,
    width: 120,
    asset: fakeAsset("MDM2"),
  }).document
  doc = connectGeneNodes(doc, { from: "g1", to: "g2", kind: "activation", jumps: "none" }).document

  const report = lintStudioDocument(doc)
  assert.ok(report.errors.some((e) => /Overlapping nodes: TP53 and MDM2/i.test(e)))
  assert.ok(report.warnings.some((w) => /horizontal/i.test(w)))
  assert.ok(report.warnings.some((w) => /missing a descriptive note/i.test(w)))
})
