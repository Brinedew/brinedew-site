import assert from "node:assert/strict"
import test from "node:test"
import { lintStudioDocument } from "./pathway-core.js"
import {
  addCompartmentNode,
  addGeneNode,
  addTextNode,
  connectGeneNodes,
  createDiagramDocument,
} from "./diagram-document.js"

function fakeAsset(symbol) {
  return {
    symbol,
    canonical_url: `https://img.brinedew.bio/blots/v1/00/${"a".repeat(64)}.webp`,
    width: 640,
    height: 480,
  }
}

test("diagram-document retains optional step, note, and compartment fill fields", () => {
  let doc = createDiagramDocument({ title: "Faction test", width: 1200, height: 900 })
  doc = addCompartmentNode(doc, {
    shape: "faction",
    label: "On",
    x: 20,
    y: 20,
    width: 500,
    height: 800,
    color: "#0f766e",
    fill: "#e3f3ef",
  }).document
  doc = addGeneNode(doc, {
    symbol: "TP53",
    x: 100,
    y: 120,
    width: 102,
    step: 3,
    note: "Stress sensor that triggers cell-cycle arrest.",
    asset: fakeAsset("TP53"),
  }).document
  assert.equal(doc.nodes[0].fill, "#e3f3ef")
  assert.equal(doc.nodes[1].step, 3)
  assert.equal(doc.nodes[1].note, "Stress sensor that triggers cell-cycle arrest.")
})

test("lintStudioDocument catches overlaps, missing notes, duplicate headers, and faction colour drift", () => {
  let doc = createDiagramDocument({ title: "Lint test", width: 1200, height: 800 })
  doc = addCompartmentNode(doc, {
    shape: "faction",
    label: "Arrest",
    x: 0,
    y: 0,
    width: 600,
    height: 800,
    color: "#0f766e",
  }).document
  doc = addTextNode(doc, { text: "CYTOPLASM", x: 20, y: 100 }).document
  doc = addTextNode(doc, { text: "CYTOPLASM", x: 20, y: 130 }).document
  doc = addGeneNode(doc, {
    id: "g1",
    symbol: "TP53",
    x: 100,
    y: 200,
    width: 120,
    asset: fakeAsset("TP53"),
  }).document
  doc = addGeneNode(doc, {
    id: "g2",
    symbol: "MDM2",
    x: 140,
    y: 220,
    width: 120,
    asset: fakeAsset("MDM2"),
  }).document
  doc = connectGeneNodes(doc, {
    from: "g1",
    to: "g2",
    kind: "activation",
    color: "#c25934",
    jumps: "none",
  }).document

  const report = lintStudioDocument(doc)
  assert.ok(report.errors.some((e) => /Overlapping nodes: TP53 and MDM2/i.test(e)))
  assert.ok(report.errors.some((e) => /Duplicate compartment label "CYTOPLASM"/i.test(e)))
  assert.ok(report.warnings.some((w) => /missing a descriptive note/i.test(w)))
  assert.ok(report.warnings.some((w) => /differs from originating faction/i.test(w)))
  // Horizontal canvases are completely valid in Studio — never scold for aspect.
  assert.equal(
    report.warnings.some((w) => /horizontal|intro/i.test(w)),
    false,
  )
})
