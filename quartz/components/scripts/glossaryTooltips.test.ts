import assert from "node:assert/strict"
import test from "node:test"
import {
  extractGlossaryIdFromHref,
  matchesGlossaryFilter,
  normalizeGlossaryFilterQuery,
  resolveGlossaryJsonUrl,
  shouldInterceptGlossaryClick,
  summarizeGlossaryFilterCounts,
} from "./glossaryTooltips.helpers"

test("resolveGlossaryJsonUrl handles root and nested page depths", () => {
  assert.equal(resolveGlossaryJsonUrl("."), "./static/glossary.json")
  assert.equal(resolveGlossaryJsonUrl(""), "./static/glossary.json")
  assert.equal(resolveGlossaryJsonUrl(".."), "../static/glossary.json")
  assert.equal(resolveGlossaryJsonUrl("../.."), "../../static/glossary.json")
  assert.equal(resolveGlossaryJsonUrl("../"), "../static/glossary.json")
})

test("extractGlossaryIdFromHref parses hash fragments safely", () => {
  assert.equal(extractGlossaryIdFromHref("./Glossary#wild-type"), "wild-type")
  assert.equal(extractGlossaryIdFromHref("/wiki/Glossary#s-phase"), "s-phase")
  assert.equal(extractGlossaryIdFromHref("/wiki/Glossary#cell%20cycle"), "cell cycle")
  assert.equal(extractGlossaryIdFromHref("/wiki/Glossary"), null)
  assert.equal(extractGlossaryIdFromHref("/wiki/Glossary#"), null)
  assert.equal(extractGlossaryIdFromHref(null), null)
})

test("shouldInterceptGlossaryClick preserves modifier clicks and non-primary buttons", () => {
  assert.equal(shouldInterceptGlossaryClick({ button: 0 }), true)
  assert.equal(shouldInterceptGlossaryClick({ button: 1 }), false)
  assert.equal(shouldInterceptGlossaryClick({ button: 0, ctrlKey: true }), false)
  assert.equal(shouldInterceptGlossaryClick({ button: 0, metaKey: true }), false)
  assert.equal(shouldInterceptGlossaryClick({ button: 0, shiftKey: true }), false)
  assert.equal(shouldInterceptGlossaryClick({ button: 0, altKey: true }), false)
  assert.equal(shouldInterceptGlossaryClick({ button: 0, defaultPrevented: true }), false)
})

test("glossary filter normalization and multi-token matching work across terms and definitions", () => {
  const query = normalizeGlossaryFilterQuery("  DNA   repair ")
  assert.equal(query, "dna repair")
  assert.equal(
    matchesGlossaryFilter("BER (base excision repair): fixes single-base DNA lesions.", query),
    true,
  )
  assert.equal(matchesGlossaryFilter("Apoptosis: programmed cell death.", query), false)
  assert.equal(matchesGlossaryFilter("Anything", ""), true)
  assert.equal(summarizeGlossaryFilterCounts(184, 184, ""), "184 terms")
  assert.equal(summarizeGlossaryFilterCounts(1, 1, "  "), "1 term")
  assert.equal(summarizeGlossaryFilterCounts(4, 184, "dna"), "4 of 184")
})
