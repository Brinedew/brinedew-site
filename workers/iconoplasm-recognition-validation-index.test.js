import assert from "node:assert/strict"
import test from "node:test"

// ARCHITECTURE FENCE [IPD-008]: a foreground recognition mutation reads only
// immutable lookup shards touched by the change, never the full scanner.
import {
  buildIconoplasmRecognitionValidationIndex,
  iconoplasmRecognitionIndexCanonicalKey,
  iconoplasmRecognitionIndexCollisionKey,
  iconoplasmRecognitionIndexSecondaryKey,
  readIconoplasmRecognitionValidationIndexRecords,
} from "./iconoplasm-recognition-validation-index.js"
import {
  invalidIconoplasmRequiredAliasTermsAgainstScannerContext,
  validateIconoplasmPublicationAliasesAgainstPublishedScanner,
  validateIconoplasmPublicationAliasesIncrementallyAgainstPublishedIndex,
  validateIconoplasmRequiredAliasTermsAgainstPublishedIndex,
} from "./iconoplasm-publication-alias-policy.js"
import { buildIconoplasmPublishedAliasRecognitionContext } from "./iconoplasm-publication-aliases.js"

await import("../iconoplasm-extension/publication-alias-overlay.js")
await import("../iconoplasm-extension/content-matcher.js")

class FakeKv {
  constructor(entries) {
    this.entries = new Map(Object.entries(entries))
    this.gets = []
  }

  async get(key) {
    this.gets.push(key)
    return this.entries.get(key) ?? null
  }
}

function fixture() {
  const scannerVersion = "scanner-v1"
  const genes = {
    APC: {},
    CCNP: {},
    CDH17: { a: ["cadherin"] },
    OTHER: { a: ["cyclin Q"] },
  }
  const index = buildIconoplasmRecognitionValidationIndex(genes, { scannerVersion })
  const entries = Object.fromEntries(index.shards.map((shard) => [shard.key, shard.value]))
  entries[index.manifestKey] = index.manifestValue
  return { scannerVersion, index, kv: new FakeKv(entries) }
}

test("recognition index targets only the shards touched by a lookup", async () => {
  const { scannerVersion, kv } = fixture()
  const keys = [
    iconoplasmRecognitionIndexCanonicalKey("CCNP"),
    iconoplasmRecognitionIndexCollisionKey("cyclin P"),
  ]
  const records = await readIconoplasmRecognitionValidationIndexRecords(kv, scannerVersion, keys)
  assert.equal(records.get(keys[0]), 1)
  assert.equal(records.get(keys[1]), null)
  assert.ok(kv.gets.length <= 3, `expected manifest plus at most two shards, got ${kv.gets.length}`)
  assert.equal(
    kv.gets.some((key) => key.startsWith("iconoplasm:scanner-catalog:")),
    false,
  )
})

test("cyclin P to CCNP validates from bounded lookup shards without a scanner read", async () => {
  const { scannerVersion, kv } = fixture()
  const baselinePolicy = {
    schema_version: 1,
    alias_count: 0,
    removal_count: 0,
    version: "v1-empty",
    by_symbol: {},
    remove_by_symbol: {},
  }
  const candidate = {
    by_symbol: { CCNP: ["cyclin P"] },
    remove_by_symbol: {},
  }
  const validated = await validateIconoplasmPublicationAliasesIncrementallyAgainstPublishedIndex(
    kv,
    candidate,
    { baselinePolicy, requiredAliasTerms: ["APC/C"], scannerVersion },
  )
  assert.deepEqual(validated.by_symbol, { CCNP: ["cyclin P"] })
  assert.equal(
    kv.gets.some((key) => key.startsWith("iconoplasm:scanner-catalog:")),
    false,
  )
  assert.ok(
    kv.gets.length <= 4,
    `expected one manifest and at most three shards, got ${kv.gets.length}`,
  )
})

test("targeted validation rejects generated collisions and preserves protected phrases", async () => {
  const { scannerVersion, kv } = fixture()
  await assert.rejects(
    validateIconoplasmPublicationAliasesIncrementallyAgainstPublishedIndex(
      kv,
      { by_symbol: { CCNP: ["cyclin Q"] }, remove_by_symbol: {} },
      {
        baselinePolicy: { by_symbol: {}, remove_by_symbol: {} },
        requiredAliasTerms: [],
        scannerVersion,
      },
    ),
    (error) =>
      error.status === 422 && error.details.invalid_operations[0].reason === "owned_by_other_gene",
  )
  assert.deepEqual(
    await validateIconoplasmRequiredAliasTermsAgainstPublishedIndex(
      kv,
      { by_symbol: {}, remove_by_symbol: {} },
      ["APC/C"],
      { scannerVersion },
    ),
    ["APC/C"],
  )
})

test("missing or incomplete recognition index fails loud instead of rebuilding the scanner", async () => {
  const kv = new FakeKv({})
  await assert.rejects(
    readIconoplasmRecognitionValidationIndexRecords(kv, "scanner-v1", ["s:CCNP"]),
    (error) => error.code === "published_recognition_index_unavailable" && error.status === 503,
  )
  assert.equal(
    kv.gets.some((key) => key.startsWith("iconoplasm:scanner-catalog:")),
    false,
  )
})

test("incremental alias validation agrees with full validation and the matcher on casing", async (t) => {
  const scannerVersion = "case-sensitive-scanner"
  const genes = {
    CDK1: { a: ["Cdc2"] },
    OTHER: {},
    NOLC1: { a: ["P130"] },
    RBL2: {},
  }
  const index = buildIconoplasmRecognitionValidationIndex(genes, { scannerVersion })
  const entries = Object.fromEntries(index.shards.map((shard) => [shard.key, shard.value]))
  entries[index.manifestKey] = index.manifestValue
  const scannerContext = {
    scanner_version: scannerVersion,
    ...buildIconoplasmPublishedAliasRecognitionContext(genes),
  }
  const baselinePolicy = { by_symbol: { CDK1: ["Cdk1"] }, remove_by_symbol: {} }
  const cases = [
    { alias: "cdk1", symbol: "CDK1", valid: true },
    { alias: "cdK1", symbol: "CDK1", valid: true },
    { alias: "cdk1", symbol: "OTHER", valid: true },
    { alias: "cdc2", symbol: "CDK1", valid: true },
    { alias: "cdc2", symbol: "OTHER", valid: true },
    { alias: "p130", symbol: "RBL2", valid: true },
    { alias: "CDK1", symbol: "OTHER", valid: false },
    { alias: "Cdc2", symbol: "OTHER", valid: false },
    { alias: "Cdc2", symbol: "CDK1", valid: false },
    { alias: "P130", symbol: "RBL2", valid: false },
  ]
  for (const { alias, symbol, valid } of cases) {
    await t.test(`${alias} to ${symbol}: ${valid ? "accepted" : "rejected"}`, async () => {
      const kv = new FakeKv(entries)
      const candidate = {
        by_symbol: {
          ...baselinePolicy.by_symbol,
          [symbol]: [...(baselinePolicy.by_symbol[symbol] || []), alias],
        },
        remove_by_symbol: {},
      }
      const full = validateIconoplasmPublicationAliasesAgainstPublishedScanner(
        kv,
        candidate.by_symbol,
        candidate.remove_by_symbol,
        { baselinePolicy, requiredAliasTerms: [], scannerContext },
      )
      const incremental = validateIconoplasmPublicationAliasesIncrementallyAgainstPublishedIndex(
        kv,
        candidate,
        { baselinePolicy, requiredAliasTerms: [], scannerVersion },
      )
      const results = await Promise.allSettled([full, incremental])
      assert.equal(results[0].status, valid ? "fulfilled" : "rejected", "full validator")
      assert.equal(results[1].status, results[0].status, "incremental must match full validator")
      assert.ok(kv.gets.length <= 4, `bounded index reads: ${kv.gets.length}`)
      assert.equal(
        kv.gets.some((key) => key.startsWith("iconoplasm:scanner-catalog:")),
        false,
      )
      if (valid) {
        assert.deepEqual(results[1].value.by_symbol, results[0].value.by_symbol)
        const overlay = globalThis.IconoplasmPublicationAliasOverlay.normalizePublishedAliasOverlay(
          results[1].value,
        )
        const applied = globalThis.IconoplasmPublicationAliasOverlay.applyPublishedAliasOverlay(
          structuredClone(genes),
          overlay,
        )
        assert.deepEqual(applied.errors, [])
        const matcher = globalThis.IconoplasmContentMatcher.createGeneMatcher(applied.genes)
        assert.deepEqual(
          matcher.findMatches(`before ${alias} after`).map((match) => match.symbol),
          [symbol],
        )
        assert.deepEqual(
          matcher.findMatches("before CDK1 after").map((match) => match.symbol),
          ["CDK1"],
        )
        assert.deepEqual(
          matcher.findMatches("before Cdk1 after").map((match) => match.symbol),
          ["CDK1"],
        )
      }
    })
  }
})

// B-1367: derived (secondary) label forms must validate identically in the
// full-scanner checker and in the sharded index the publish route actually
// reads. Failure modes, written before the fix:
// 1. CAB (separator-stripped from the alias "CAB-") is rejected at publish
//    while the extension highlights it as NPDC1.
// 2. Merging secondary owners into the exact-alias namespace makes an exact
//    unambiguous alias ambiguous when another gene derives the same form.
// 3. A derived form with two owners becomes acceptable.
// 4. Terms with no gene label at all (PIPELINE) or a canonical symbol (PIP)
//    become acceptable.
// B-1368 (same test): the term-side fold. The alias "CATCH22" highlights the
// surface "Catch-22", but both validators rejected the exact surface term
// because the folded form is not a substring of it. Folded term variants
// must validate identically in both validators, and CATCH22 as a blocklist
// term must not be treated as a substitute (blocklist matching is exact
// normalized text, which the matcher assertions below pin).
test("derived label forms validate identically in full and indexed validation (B-1367)", async (t) => {
  const scannerVersion = "derived-label-scanner"
  const genes = {
    PIP: {},
    NPDC1: {
      n: "neural proliferation, differentiation and control 1",
      a: ["DKFZp586J0523", "CAB-", "CAB1"],
    },
    OXCT2: { n: "3-oxoacid CoA-transferase 2", a: ["SCOT-T"] },
    BMPR2: { n: "bone morphogenetic protein receptor type 2", a: ["T-ALK"] },
    GZMM: { n: "granzyme M" },
    SLC33A1: { n: "solute carrier family 33 member 1", a: ["AT-1"] },
    CHMP5: { n: "charged multivesicular body protein 5", a: ["Spike"] },
    TBX1: { n: "T-box transcription factor 1", a: ["CATCH22"] },
    AAA: { a: ["X-1"] },
    BBB: { a: ["X1-"] },
    CCC: { a: ["X1"] },
    DDD: { a: ["Y-1"] },
    EEE: { a: ["Y1-"] },
  }
  const index = buildIconoplasmRecognitionValidationIndex(genes, { scannerVersion })
  const entries = Object.fromEntries(index.shards.map((shard) => [shard.key, shard.value]))
  entries[index.manifestKey] = index.manifestValue
  const scannerContext = {
    scanner_version: scannerVersion,
    ...buildIconoplasmPublishedAliasRecognitionContext(genes),
  }
  const emptyPolicy = { by_symbol: {}, remove_by_symbol: {} }

  // The derived form is indexed under its own namespace, next to the exact
  // alias that produced it.
  const kvProbe = new FakeKv(entries)
  const probe = await readIconoplasmRecognitionValidationIndexRecords(kvProbe, scannerVersion, [
    iconoplasmRecognitionIndexSecondaryKey("CAB"),
  ])
  assert.deepEqual(probe.get("x:CAB"), { o: ["NPDC1"] })

  const accepted = [
    "CAB",
    "SCOTT",
    "TALK",
    "AT 1",
    "SPIKES",
    "GRANZYME M",
    "PIP3",
    "X1",
    "CATCH-22",
    "CATCH 22",
    "THE CATCH-22 SYNDROME",
  ]
  const rejected = [
    { term: "PIPELINE", reason: "not_recognition_target" },
    { term: "CO2", reason: "not_recognition_target" },
    { term: "Y1", reason: "not_recognition_target" },
    { term: "PIP", reason: "canonical_symbol" },
  ]
  for (const term of accepted) {
    await t.test(`${term}: accepted by full and indexed validation`, async () => {
      assert.deepEqual(
        invalidIconoplasmRequiredAliasTermsAgainstScannerContext(scannerContext, emptyPolicy, [
          term,
        ]),
        [],
      )
      const kv = new FakeKv(entries)
      assert.deepEqual(
        await validateIconoplasmRequiredAliasTermsAgainstPublishedIndex(kv, emptyPolicy, [term], {
          scannerVersion,
        }),
        [term],
      )
    })
  }
  for (const { term, reason } of rejected) {
    await t.test(`${term}: rejected identically (${reason})`, async () => {
      assert.deepEqual(
        invalidIconoplasmRequiredAliasTermsAgainstScannerContext(scannerContext, emptyPolicy, [
          term,
        ]),
        [{ term, reason }],
      )
      const kv = new FakeKv(entries)
      await assert.rejects(
        validateIconoplasmRequiredAliasTermsAgainstPublishedIndex(kv, emptyPolicy, [term], {
          scannerVersion,
        }),
        (error) => {
          assert.deepEqual(error.details.invalid_terms, [{ term, reason }])
          return true
        },
      )
    })
  }

  // The form the owner actually hit: the matcher highlights CAB as NPDC1,
  // and a published CAB blocklist term suppresses exactly that highlight.
  const matcher = globalThis.IconoplasmContentMatcher.createGeneMatcher(genes)
  assert.deepEqual(
    matcher.findMatches("CAB IV OP").map((match) => match.symbol),
    ["NPDC1"],
  )
  const blocked = globalThis.IconoplasmContentMatcher.createGeneMatcher(genes, {
    blocklist: new Set(["CAB"]),
  })
  assert.deepEqual(blocked.findMatches("CAB IV OP"), [])
  assert.deepEqual(
    blocked.findMatches("NPDC1 is here").map((match) => match.symbol),
    ["NPDC1"],
  )

  // B-1368: the surface the owner hit. The matcher folds "Catch-22" to the
  // TBX1 alias "CATCH22"; only the exact surface term suppresses it.
  assert.deepEqual(
    matcher.findMatches("and Its Catch-22 syndrome").map((match) => match.symbol),
    ["TBX1"],
  )
  const catchBlocked = globalThis.IconoplasmContentMatcher.createGeneMatcher(genes, {
    blocklist: new Set(["CATCH-22"]),
  })
  assert.deepEqual(catchBlocked.findMatches("and Its Catch-22 syndrome"), [])
  const catchUnblocked = globalThis.IconoplasmContentMatcher.createGeneMatcher(genes, {
    blocklist: new Set(["CATCH22"]),
  })
  assert.deepEqual(
    catchUnblocked.findMatches("and Its Catch-22 syndrome").map((match) => match.symbol),
    ["TBX1"],
  )
})
