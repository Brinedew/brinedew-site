import test from "node:test"
import assert from "node:assert/strict"
import { findRedundantGlossesInLine, parseGlossaryKeys } from "./redundant-gloss.mjs"

function normalizeKey(text) {
  return text
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toLowerCase()
}

function singularizeKey(key) {
  if (key.endsWith("ies") && key.length > 4) return `${key.slice(0, -3)}y`
  if (
    key.endsWith("s") &&
    !key.endsWith("ss") &&
    !key.endsWith("sis") &&
    !key.endsWith("us") &&
    !key.endsWith("ics") &&
    key.length > 3
  ) {
    return key.slice(0, -1)
  }
  return key
}

const wikiKeys = new Map([
  ["senolytics", "senolytics.md"],
  ["senolytic", "senolytics.md"],
  ["telomerase", "telomerase-tert.md"],
  ["vegfa", "vegf-vegfa.md"],
  ["mtor", "mtor-mtor-p42345.md"],
  ["apoptosis", "apoptosis.md"],
])

const glossaryKeys = parseGlossaryKeys(
  [
    "**Fibrosis**",
    "Excess scar tissue deposited inside a damaged organ.",
    "",
    "**Oncogene**",
    "Mutated growth-promoting gene that drives unchecked division.",
    "",
    "**Isoform** *(also: splice variant)*",
    "One of several protein forms produced from one gene.",
    "",
    "**Cyclins**",
    "Oscillating proteins that activate CDK enzymes.",
  ].join("\n"),
  normalizeKey,
  singularizeKey,
)

function check(line, currentFileName = "cellular-senescence.md") {
  return findRedundantGlossesInLine({
    line,
    lineNum: 12,
    relPath: `content/wiki/${currentFileName}`,
    currentFileName,
    wikiKeys,
    glossaryKeys,
    normalizeKey,
    singularizeKey,
  })
}

test("flags redundant glosses for wikilinked pages, plain wiki titles, and glossary terms", () => {
  const f1 = check("Do [[senolytics|senolytics]] (drugs designed to kill senescent cells) help?")
  assert.equal(f1.length, 1)
  assert.equal(f1[0].rule, "redundant-parenthetical-gloss")
  assert.match(f1[0].message, /senolytics\.md/)

  const f2 = check("Silencing telomerase (the enzyme that lengthens chromosome ends) stops growth.")
  assert.equal(f2.length, 1)
  assert.match(f2[0].message, /telomerase-tert\.md/)

  const f3 = check(
    "Activated oncogenes (cancer-promoting genes) and fibrosis (tissue scarring) follow.",
  )
  assert.equal(f3.length, 2)
  assert.match(f3[0].message, /Glossary\.md.*Oncogene/)
  assert.match(f3[1].message, /Glossary\.md.*Fibrosis/)
})

test("skips acronyms, self-page full names, allele lists, quotes, and non-definitional notes", () => {
  assert.equal(
    check("The [[sasp|senescence-associated secretory phenotype]] (SASP) rises.").length,
    0,
  )
  assert.equal(
    check("mTOR (mechanistic target of rapamycin) senses nutrients.", "mtor-mtor-p42345.md").length,
    0,
  )
  assert.equal(check("VEGFA (vascular endothelial growth factor) drives angiogenesis.").length, 0)
  assert.equal(check("Different isoforms (*hFWE2* and *hFWE4*) act as winners.").length, 0)
  assert.equal(check("Several cyclins (*cdc13*, *cig1*, *cig2*, *puc1*) cycle.").length, 0)
  assert.equal(check("Apoptosis (such as in lymphocytes) clears damaged cells.").length, 0)
  assert.equal(check("Fibrosis (in aged mouse liver) increases stiffness.").length, 0)
  assert.equal(check("A cohort (33 mice) was followed for 80 weeks.").length, 0)
  assert.equal(check("[[myc|MYC]] (*dMyc* in *Drosophila*) drives competition.").length, 0)
})
