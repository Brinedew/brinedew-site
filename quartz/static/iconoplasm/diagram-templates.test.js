import assert from "node:assert/strict"
import { readFileSync, statSync } from "node:fs"
import test from "node:test"

import { createDiagramDocument } from "./diagram-document.js"
import { DIAGRAM_TEMPLATES, templateDocumentUrl, templateThumbnail } from "./diagram-templates.js"
import { lintStudioDocument } from "./pathway-core.js"

const loadDoc = (id) =>
  createDiagramDocument(JSON.parse(readFileSync(new URL(templateDocumentUrl(id)), "utf8")))

test("every template has a unique pathway name, category, picture, and valid Studio v5 JSON", () => {
  const names = new Set()
  for (const template of DIAGRAM_TEMPLATES) {
    assert.ok(template.name && template.name.trim().length > 2, `${template.id} missing name`)
    assert.ok(!names.has(template.name), `duplicate template name: ${template.name}`)
    names.add(template.name)
    assert.equal(
      "subject" in template,
      false,
      `${template.id} should not carry a separate subtitle field`,
    )
    assert.ok(template.category, `${template.id} missing library category`)
    const file = new URL(templateThumbnail(template.id))
    assert.ok(statSync(file).size > 8_000, `${template.id} has no real picture`)

    const raw = JSON.parse(readFileSync(new URL(templateDocumentUrl(template.id)), "utf8"))
    const doc = createDiagramDocument(raw)
    assert.equal(doc.node_style, "portrait", `${template.id} should default to clean portraits`)
    assert.equal(doc.smart_route, true, `${template.id} should enable smart routing`)
    assert.equal(doc.nodes.length, raw.nodes.length, `${template.id} lost nodes on normalize`)
    assert.equal(doc.edges.length, raw.edges.length, `${template.id} lost edges on normalize`)
    const genes = doc.nodes.filter((node) => node.type === "gene")
    assert.ok(
      genes.length >= 14,
      `${template.id} should be a fleshed-out pathway (>=14 genes), got ${genes.length}`,
    )
    for (const gene of genes) {
      assert.match(
        gene.asset.portrait_url,
        /^https:\/\/img\.brinedew\.bio\/portraits\/v1\//,
        `${template.id}:${gene.symbol} missing clean portrait_url`,
      )
    }
  }
})

test("every template passes lintStudioDocument with zero errors and stays on the page", () => {
  for (const template of DIAGRAM_TEMPLATES) {
    const doc = loadDoc(template.id)
    const actors = doc.nodes.filter((n) => ["gene", "molecule", "gauge"].includes(n.type))
    for (const node of actors) {
      assert.ok(node.x >= 0 && node.y >= 0, `${template.id}:${node.id} starts off the page`)
      assert.ok(
        node.x + node.width <= doc.width,
        `${template.id}:${node.id} runs past the right edge`,
      )
      assert.ok(
        node.y + node.height <= doc.height,
        `${template.id}:${node.id} runs past the bottom`,
      )
    }
    const { errors } = lintStudioDocument(doc)
    assert.deepEqual(errors, [], `${template.id} lint errors: ${errors.join("; ")}`)
  }
})

test("PI3K–AKT keeps a central gauge with four balanced quadrants around it", () => {
  const doc = loadDoc("control-variable")
  const variable = doc.nodes.find((node) => node.type === "gauge")
  assert.ok(variable, "control-variable must include a gauge")
  const bins = doc.nodes.filter((node) => node.shape === "faction")
  assert.equal(bins.length, 4)
  const midX = variable.x + variable.width / 2
  const midY = variable.y + variable.height / 2
  const quadrants = bins.map((bin) => {
    const cx = bin.x + bin.width / 2
    const cy = bin.y + bin.height / 2
    return `${cy < midY ? "upstream" : "downstream"}-${cx < midX ? "left" : "right"}`
  })
  assert.deepEqual(quadrants.sort(), [
    "downstream-left",
    "downstream-right",
    "upstream-left",
    "upstream-right",
  ])
})
