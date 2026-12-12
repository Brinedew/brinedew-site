import assert from "node:assert/strict"
import test from "node:test"

import {
  createEmulsionFavoriteStore,
  normalizeEmulsionFamilyId,
  normalizeFavoritePortraitRef,
} from "./emulsion-favorites.js"

test("favorite IDs normalize edited and qualified IDs to their reusable family", () => {
  assert.equal(normalizeEmulsionFamilyId(" a1-255-e-e "), "0-255")
  assert.equal(normalizeEmulsionFamilyId("A9-55908"), "0-55908")
  assert.equal(normalizeEmulsionFamilyId("LOWEREN-2"), "LOWEREN-2")
  assert.equal(normalizeEmulsionFamilyId("A1-93-19"), "A1-93-19")
  assert.equal(normalizeEmulsionFamilyId("../../bad"), "")
})

test("favorite store updates optimistically and persists the final state", async () => {
  var writes = []
  var store = createEmulsionFavoriteStore({
    readFavorites: async function () {
      return { favorite_emulsion_ids: ["A1-255"] }
    },
    writeFavorite: async function (id, favorite) {
      writes.push([id, favorite])
    },
  })
  await store.load()
  assert.equal(store.has("A1-255-e"), true)
  var promise = store.toggle("A1-306")
  assert.equal(store.has("A1-306"), true)
  assert.equal(store.isPending("A1-306"), true)
  await promise
  assert.deepEqual(writes, [["0-306", true]])
  assert.equal(store.isPending("A1-306"), false)
})

test("favorite store rolls back a failed optimistic write", async () => {
  var store = createEmulsionFavoriteStore({
    readFavorites: async function () {
      return { favorite_emulsion_ids: ["A1-255"] }
    },
    writeFavorite: async function () {
      throw new Error("network down")
    },
  })
  await store.load()
  await assert.rejects(store.toggle("A1-255"), /network down/)
  assert.equal(store.has("A1-255"), true)
  assert.equal(store.isPending("A1-255"), false)
})

test("favorite store keeps the starred portrait ref beside the family ID (B-1347)", async () => {
  var sha = "a".repeat(64)
  var ref = { symbol: "TP53", asset_sha256: sha, emulsion_id: "A1-255-e" }
  assert.deepEqual(normalizeFavoritePortraitRef({ ...ref, symbol: "tp53" }), ref)
  assert.equal(normalizeFavoritePortraitRef({ symbol: "TP53" }), null)

  var writes = []
  var store = createEmulsionFavoriteStore({
    readFavorites: async function () {
      return {
        favorite_emulsion_ids: ["A1-255"],
        favorite_portrait_refs: { "0-255": ref, "0-404": { symbol: "NOPE" } },
      }
    },
    writeFavorite: async function (id, favorite, portraitRef) {
      writes.push([id, favorite, portraitRef])
    },
  })
  await store.load()
  assert.deepEqual(store.portraitRef("A1-255"), ref)
  assert.equal(store.portraitRef("A1-404"), null)

  var ref2 = { symbol: "EGFR", asset_sha256: "b".repeat(64), emulsion_id: "A1-306" }
  await store.toggle("A1-306", ref2)
  assert.deepEqual(writes, [["0-306", true, ref2]])
  assert.deepEqual(store.portraitRef("0-306"), ref2)

  await store.toggle("A1-306")
  assert.deepEqual(writes[1], ["0-306", false, null])
  assert.equal(store.portraitRef("0-306"), null)

  // A malformed ref is dropped before it ever reaches the wire.
  await store.toggle("A1-306", { symbol: "BAD SYMBOL" })
  assert.deepEqual(writes[2], ["0-306", true, null])
  assert.equal(store.portraitRef("0-306"), null)
})

test("favorite store rollback restores the starred portrait ref (B-1347)", async () => {
  var ref = { symbol: "TP53", asset_sha256: "a".repeat(64), emulsion_id: "A1-255" }
  var store = createEmulsionFavoriteStore({
    readFavorites: async function () {
      return { favorite_emulsion_ids: ["A1-255"], favorite_portrait_refs: { "0-255": ref } }
    },
    writeFavorite: async function () {
      throw new Error("network down")
    },
  })
  await store.load()
  await assert.rejects(store.toggle("A1-255"), /network down/)
  assert.equal(store.has("A1-255"), true)
  assert.deepEqual(store.portraitRef("A1-255"), ref)
})
