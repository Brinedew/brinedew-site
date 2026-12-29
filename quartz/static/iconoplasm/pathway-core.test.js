import assert from "node:assert/strict"
import test from "node:test"
import { lintStudioDocument } from "./pathway-core.js"
import { hasSWobble, layoutStudioLabels, routeStudioDocument } from "./pathway-router.js"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  addCompartmentNode,
  addGeneNode,
  addTextNode,
  connectGeneNodes,
  createDiagramDocument,
  updateDiagramItem,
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
  assert.equal(
    report.warnings.some((w) => /missing a descriptive note/i.test(w)),
    false,
    "non-poster 1-faction charts skip missing-note spam",
  )
  assert.ok(report.warnings.some((w) => /differs from originating faction/i.test(w)))
  // Horizontal canvases are completely valid in Studio — never scold for aspect.
  assert.equal(
    report.warnings.some((w) => /horizontal|intro/i.test(w)),
    false,
  )
})

test("diagram-document preserves manual_route, pinned anchors, and fractional vertices", () => {
  let doc = createDiagramDocument({ title: "Route test", width: 1200, height: 800 })
  doc = addGeneNode(doc, {
    id: "g1",
    symbol: "TP53",
    x: 100,
    y: 100,
    asset: fakeAsset("TP53"),
  }).document
  doc = addGeneNode(doc, {
    id: "g2",
    symbol: "MDM2",
    x: 400,
    y: 100,
    asset: fakeAsset("MDM2"),
  }).document
  doc = connectGeneNodes(doc, { id: "e1", from: "g1", to: "g2", kind: "activation" }).document
  doc = updateDiagramItem(doc, "e1", {
    manual_route: true,
    source_anchor: { dx: 102.44, dy: 45.16 },
    target_anchor: { dx: 0, dy: 72.81 },
    vertices: [
      { x: 245.34, y: 145.16 },
      { x: 245.34, y: 172.81 },
    ],
  })
  const reloaded = createDiagramDocument(JSON.parse(JSON.stringify(doc)))
  assert.equal(reloaded.edges[0].manual_route, true)
  assert.deepEqual(reloaded.edges[0].source_anchor, { dx: 102.4, dy: 45.2 })
  assert.deepEqual(reloaded.edges[0].target_anchor, { dx: 0, dy: 72.8 })
  assert.deepEqual(reloaded.edges[0].vertices, [
    { x: 245.3, y: 145.2 },
    { x: 245.3, y: 172.8 },
  ])
  const cleared = updateDiagramItem(reloaded, "e1", {
    manual_route: false,
    source_anchor: null,
    target_anchor: null,
    vertices: [],
  })
  assert.equal(cleared.edges[0].manual_route, false)
  assert.equal(cleared.edges[0].source_anchor, null)
  assert.equal(cleared.edges[0].target_anchor, null)
  assert.deepEqual(cleared.edges[0].vertices, [])
})

test("layoutStudioLabels centers tall columns, pairs divider labels, honors label_override, and ignores arrows", () => {
  let doc = createDiagramDocument({ title: "Label test", width: 1080, height: 1200 })
  doc = addCompartmentNode(doc, {
    id: "col-l",
    shape: "faction",
    label: "Left arm",
    x: 20,
    y: 20,
    width: 320,
    height: 1000,
    color: "#0f766e",
    label_align: "right",
  }).document
  doc = addCompartmentNode(doc, {
    id: "col-r",
    shape: "faction",
    label: "Right arm",
    x: 720,
    y: 20,
    width: 340,
    height: 1000,
    color: "#26507d",
    label_align: "left",
  }).document
  doc = addCompartmentNode(doc, {
    id: "col-m",
    shape: "faction",
    label: "Pinned",
    x: 360,
    y: 20,
    width: 340,
    height: 1000,
    color: "#c25934",
    label_align: "center",
    label_override: true,
  }).document
  doc = addCompartmentNode(doc, {
    id: "mem-1",
    shape: "membrane",
    label: "Plasma membrane",
    x: 16,
    y: 300,
    width: 1048,
    height: 8,
    color: "#cbd5e1",
  }).document
  doc = addTextNode(doc, {
    id: "h1",
    text: "EXTRACELLULAR",
    x: 500,
    y: 274,
    width: 220,
    font_size: 11,
  }).document
  doc = addTextNode(doc, {
    id: "h2",
    text: "CYTOPLASM",
    x: 500,
    y: 310,
    width: 220,
    font_size: 11,
  }).document
  doc = addGeneNode(doc, {
    id: "g1",
    symbol: "TGFB1",
    x: 60,
    y: 60,
    width: 102,
    asset: fakeAsset("TGFB1"),
  }).document
  doc = addGeneNode(doc, {
    id: "g2",
    symbol: "BMP2",
    x: 800,
    y: 60,
    width: 102,
    asset: fakeAsset("BMP2"),
  }).document
  // Deliberately route an edge straight through the left column header slot;
  // labels take strict priority over arrows so Left arm stays centered.
  doc = connectGeneNodes(doc, {
    id: "e1",
    from: "g1",
    to: "g2",
    vertices: [
      { x: 40, y: 30 },
      { x: 200, y: 30 },
    ],
  }).document

  const res = layoutStudioLabels(doc)
  const byId = new Map(res.document.nodes.map((n) => [n.id, n]))
  assert.equal(byId.get("col-l").label_align, "center")
  assert.equal(byId.get("col-r").label_align, "center")
  assert.equal(byId.get("col-m").label_align, "center")
  assert.equal(byId.get("h1").x, 28)
  assert.equal(byId.get("h2").x, 28)
  assert.equal(res.locked, 1)
})

test("lintStudioDocument catches caption hits, crowded pins, unpaired dividers, bad membranes, empty faction colors, and skips bogus halo warning on smart_route", () => {
  let doc = createDiagramDocument({
    title: "Unified lint",
    width: 1080,
    height: 1200,
    smart_route: true,
  })
  doc = addCompartmentNode(doc, {
    id: "f1",
    shape: "faction",
    label: "Left",
    x: 0,
    y: 0,
    width: 500,
    height: 1000,
    color: "#0f766e",
  }).document
  doc = addCompartmentNode(doc, {
    id: "f2",
    shape: "faction",
    label: "Right",
    x: 540,
    y: 0,
    width: 500,
    height: 1000,
    color: "#26507d",
  }).document
  doc = addCompartmentNode(doc, {
    id: "bad-mem",
    shape: "membrane",
    label: "Not a membrane",
    x: 20,
    y: 400,
    width: 220,
    height: 120,
    color: "#cbd5e1",
  }).document
  doc = addTextNode(doc, { id: "h-top", text: "OUTSIDE", x: 28, y: 360 }).document
  doc = addGeneNode(doc, {
    id: "a",
    symbol: "SMAD2",
    x: 100,
    y: 100,
    width: 102,
    asset: fakeAsset("SMAD2"),
  }).document
  doc = addGeneNode(doc, {
    id: "b",
    symbol: "SMAD3",
    x: 300,
    y: 100,
    width: 102,
    asset: fakeAsset("SMAD3"),
  }).document
  doc = addGeneNode(doc, {
    id: "c",
    symbol: "SMAD4",
    x: 100,
    y: 320,
    width: 102,
    asset: fakeAsset("SMAD4"),
  }).document
  doc = connectGeneNodes(doc, { id: "e1", from: "a", to: "b" }).document
  doc = updateDiagramItem(doc, "e1", {
    source_anchor: { dx: 102, dy: 50 },
    target_anchor: { dx: 0, dy: 50 },
  })
  doc = connectGeneNodes(doc, { id: "e2", from: "a", to: "c" }).document
  doc = updateDiagramItem(doc, "e2", {
    source_anchor: { dx: 102, dy: 55 },
    target_anchor: { dx: 51, dy: 0 },
    vertices: [{ x: 151, y: 244 }], // crosses SMAD2 caption area
  })

  const report = lintStudioDocument(doc)
  assert.ok(report.errors.some((e) => /Colliding port pins/i.test(e)))
  assert.ok(report.errors.some((e) => /crosses gene caption SMAD2/i.test(e)))
  assert.ok(report.warnings.some((w) => /Membrane "Not a membrane"/i.test(w)))
  assert.ok(report.warnings.some((w) => /missing a paired compartment label/i.test(w)))
  assert.ok(report.warnings.some((w) => /has no color set/i.test(w)))
  assert.ok(report.warnings.some((w) => /Node SMAD2 is missing a descriptive note/i.test(w)))
  assert.equal(
    report.warnings.some((w) => /gap\/arc jump/i.test(w)),
    false,
    "smart_route documents render crossing halos live",
  )
  assert.equal(
    hasSWobble([
      [0, 0],
      [20, 0],
      [20, 25],
      [60, 25],
    ]),
    true,
  )
})

test("routeStudioDocument routes SMAD template with crossing halos and respects manual_route skips", async () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const smad = JSON.parse(
    fs.readFileSync(path.join(here, "studio", "templates", "smad.json"), "utf8"),
  )
  const libavoidMod = await import(
    pathToFileURL(
      path.join(here, "..", "..", "..", "node_modules", "libavoid-js", "dist", "index-node.mjs"),
    ).href
  )
  await libavoidMod.AvoidLib.load()
  const Avoid = libavoidMod.AvoidLib.getInstance()
  const res = routeStudioDocument(smad, Avoid, "#ffffff", {
    skipEdgeIds: new Set(["edge-1"]),
    applyLabels: true,
  })
  assert.equal(res.byEdgeId.has("edge-1"), false)
  assert.ok(res.orderedEdgeIds.length >= 30)
  const totalHalos = [...res.byEdgeId.values()].reduce((s, v) => s + v.halos.length, 0)
  assert.ok(totalHalos > 0, "expected wash-colored crossing halos on SMAD template")
})

test("lintStudioDocument distinguishes auto turns from manual bends, allows full-width bilayer bands, and scopes poster warnings", () => {
  let doc = createDiagramDocument({
    title: "Horizontal mechanism",
    width: 1400,
    height: 700,
    smart_route: true,
  })
  doc = addCompartmentNode(doc, {
    id: "band",
    shape: "membrane",
    label: "Plasma membrane",
    x: 0,
    y: 200,
    width: 1400,
    height: 60,
    color: "#cbd5e1",
  }).document
  doc = addGeneNode(doc, {
    id: "a",
    symbol: "EGFR",
    x: 100,
    y: 120,
    width: 102,
    asset: fakeAsset("EGFR"),
  }).document
  doc = addGeneNode(doc, {
    id: "b",
    symbol: "KRAS",
    x: 600,
    y: 360,
    width: 102,
    asset: fakeAsset("KRAS"),
  }).document
  doc = connectGeneNodes(doc, { id: "e-auto", from: "a", to: "b" }).document
  doc = updateDiagramItem(doc, "e-auto", {
    source_anchor: { dx: 102, dy: 50 },
    target_anchor: { dx: 0, dy: 50 },
    vertices: [
      { x: 260, y: 170 },
      { x: 260, y: 260 },
      { x: 420, y: 260 },
      { x: 420, y: 410 },
    ],
  })
  const autoReport = lintStudioDocument(doc)
  assert.equal(
    autoReport.warnings.some((w) => /Membrane "Plasma membrane"/i.test(w)),
    false,
    "full-width bilayer band <= 80px tall should not warn",
  )
  assert.equal(
    autoReport.warnings.some((w) => /missing a descriptive note/i.test(w)),
    false,
    "horizontal mechanism canvases skip vertical-poster note warnings",
  )
  assert.ok(autoReport.warnings.some((w) => /has 4 turns \(review topology\)/i.test(w)))
  assert.equal(
    autoReport.warnings.some((w) => /manual bends/i.test(w)),
    false,
  )

  const manualDoc = updateDiagramItem(doc, "e-auto", { manual_route: true })
  const manualReport = lintStudioDocument(manualDoc)
  assert.ok(manualReport.warnings.some((w) => /has 4 manual bends \(review topology\)/i.test(w)))
})
