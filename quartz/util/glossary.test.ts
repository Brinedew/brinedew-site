import test, { describe } from "node:test"
import assert from "node:assert/strict"
import { unified } from "unified"
import remarkParse from "remark-parse"
import remarkRehype from "remark-rehype"
import { Element, Root } from "hast"
import { visit } from "unist-util-visit"
import {
  annotateArticleWithGlossary,
  annotateGlossaryPage,
  extractGlossaryPayloadFromTree,
  parseGlossaryMarkdown,
} from "./glossary"

function findGlossaryLinks(tree: Root): Element[] {
  const out: Element[] = []
  visit(tree, "element", (node) => {
    const cls = node.properties?.className
    const hasCls = Array.isArray(cls) ? cls.includes("glossary-term") : cls === "glossary-term"
    if (node.tagName === "a" && hasCls) out.push(node)
  })
  return out
}

function mdToHast(markdown: string): Root {
  const processor = unified().use(remarkParse).use(remarkRehype, { allowDangerousHtml: true })
  const mdAst = processor.parse(markdown)
  return processor.runSync(mdAst) as Root
}

const SAMPLE_GLOSSARY = `---
title: Glossary
---
# Glossary

Intro line.

## A

**Allele**
One of the alternative variants of a gene.

**Apoptosis** *(also: apoptotic)*
Regulated self-destruction of a cell.

## C

**Cell-autonomous**
An effect acting inside a single cell.

## M

**MET (mesenchymal-to-epithelial transition)**
Conversion of mesenchymal cells into epithelial sheets.

## N

**Non-cell-autonomous** *(also: cell non-autonomous, cell-non-autonomous)*
An effect driven by neighboring cells or tissue stroma.

## W

**Wild-type** *(also: wild type)*
The normal, unmutated baseline reference form.
`

describe("parseGlossaryMarkdown", () => {
  test("parses terms, aliases, and definitions cleanly", () => {
    const entries = parseGlossaryMarkdown(SAMPLE_GLOSSARY)
    assert.equal(entries.length, 6)
    assert.deepEqual(entries[1], {
      id: "apoptosis",
      term: "Apoptosis",
      aliases: ["apoptotic"],
      definition: "Regulated self-destruction of a cell.",
      autoLink: true,
    })
    assert.equal(entries[4].id, "non-cell-autonomous")
    assert.deepEqual(entries[4].aliases, ["cell non-autonomous", "cell-non-autonomous"])
  })
})

describe("annotateArticleWithGlossary", () => {
  test("links only the first mention, picks longest match, and guards case-sensitive acronyms", () => {
    const entries = parseGlossaryMarkdown(SAMPLE_GLOSSARY)
    const tree = mdToHast(`# Test page

In non-cell-autonomous signaling, wild type neighbors rescue mutant alleles while wild-type controls carry a second allele.

They met yesterday, then underwent MET and apoptotic loss; anti-apoptotic proteins block apoptosis.
`)

    const count = annotateArticleWithGlossary(tree, entries, {
      slug: "wiki/test-page",
      skipTerms: ["Test page"],
    })

    const links = findGlossaryLinks(tree)
    const matchedIds = links.map(
      (el) => el.properties?.["dataGlossaryId"] ?? el.properties?.["data-glossary-id"],
    )
    const matchedTexts = links.map((el) =>
      el.children.map((c) => (c.type === "text" ? c.value : "")).join(""),
    )

    assert.equal(count, 5)
    assert.deepEqual(matchedIds, [
      "non-cell-autonomous",
      "wild-type",
      "allele",
      "met-mesenchymal-to-epithelial-transition",
      "apoptosis",
    ])
    assert.deepEqual(matchedTexts, [
      "non-cell-autonomous",
      "wild type",
      "alleles",
      "MET",
      "apoptotic",
    ])

    for (const el of links) {
      assert.equal(el.properties?.["dataNoPopover"] ?? el.properties?.["data-no-popover"], "true")
      assert.ok(String(el.properties?.href).startsWith("../wiki/glossary#"))
    }
  })

  test("skips headings, existing links, code, katex, footnotes, own page title, and References section", () => {
    const entries = parseGlossaryMarkdown(SAMPLE_GLOSSARY)
    const tree = mdToHast(`# Allele

## Wild-type alleles in code

Do not touch [wild-type](other.md) or \`wild-type\`. An allele is skipped when it is the page title. Real apoptotic death appears once.

## References

Wild-type controls in references should stay untouched.
`)

    // Simulate KaTeX, figcaption, and footnotes HAST nodes produced by Quartz transformers
    tree.children.splice(
      3,
      0,
      {
        type: "element",
        tagName: "span",
        properties: { className: ["katex"] },
        children: [{ type: "text", value: "wild-type" }],
      },
      {
        type: "element",
        tagName: "figcaption",
        properties: {},
        children: [{ type: "text", value: "wild-type caption" }],
      },
      {
        type: "element",
        tagName: "section",
        properties: { dataFootnotes: true },
        children: [{ type: "text", value: "wild-type footnote" }],
      },
    )

    annotateArticleWithGlossary(tree, entries, {
      slug: "wiki/allele",
      skipTerms: ["Allele"],
    })

    const links = findGlossaryLinks(tree)
    assert.equal(links.length, 1)
    assert.equal(
      links[0].properties?.["dataGlossaryId"] ?? links[0].properties?.["data-glossary-id"],
      "apoptosis",
    )
  })
})

describe("annotateGlossaryPage and extractGlossaryPayloadFromTree", () => {
  test("tags glossary paragraphs with IDs and extracts clean HTML definitions", () => {
    const entries = parseGlossaryMarkdown(SAMPLE_GLOSSARY)
    const tree = mdToHast(SAMPLE_GLOSSARY)

    annotateGlossaryPage(tree, entries)
    const payload = extractGlossaryPayloadFromTree(tree, entries)

    assert.ok(payload["wild-type"])
    assert.equal(payload["wild-type"].term, "Wild-type")
    assert.equal(payload["wild-type"].html, "The normal, unmutated baseline reference form.")
    assert.equal(payload["apoptosis"].html, "Regulated self-destruction of a cell.")
  })

  test("derives common biological inflections and UK/US variants without explicit also callouts", () => {
    const entries = parseGlossaryMarkdown(`---
title: Glossary
---
**Apical**
The lumen-facing top surface of a cell.

**Epigenetics**
Reversible chemical marks on DNA and histones.

**Epithelium**
Sheet of tightly joined cells lining surfaces.

**Fibrosis**
Excess stiff collagen scarring.

**Paracrine signaling**
Short-range secreted signals between nearby cells.

**Soma**
All non-reproductive body cells.

**Stroma**
Supportive connective tissue bed beneath an epithelium.
`)

    const tree = mdToHast(
      "Apically oriented epithelial sheets undergo fibrotic scarring with stromal paracrine signalling, somatic mutations, and epigenetic shifts.",
    )
    const count = annotateArticleWithGlossary(tree, entries, { slug: "wiki/test-morphology" })
    const links = findGlossaryLinks(tree)
    const matchedIds = links.map(
      (el) => el.properties?.["dataGlossaryId"] ?? el.properties?.["data-glossary-id"],
    )

    assert.equal(count, 7)
    assert.deepEqual(matchedIds, [
      "apical",
      "epithelium",
      "fibrosis",
      "stroma",
      "paracrine-signaling",
      "soma",
      "epigenetics",
    ])
  })
})
