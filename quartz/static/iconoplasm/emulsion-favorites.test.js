import assert from "node:assert/strict"
import test from "node:test"

import { createEmulsionFavoriteStore } from "./emulsion-favorites.js"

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

test("favorite store keeps starred portrait refs, drops malformed ones, and updates across unfavorite + re-favorite", async () => {
  var ref = { symbol: "TP53", asset_sha256: "a".repeat(64), emulsion_id: "A1-255" }
  var ref2 = { symbol: "LILRB3", asset_sha256: "b".repeat(64), emulsion_id: "D11-27939" }
  var writes = []
  var store = createEmulsionFavoriteStore({
    readFavorites: async function () {
      return {
        favorite_emulsion_ids: ["A1-255", "0-27939"],
        favorite_portrait_refs: {
          "0-255": ref,
          "0-27939": ref,
          "0-404": { symbol: "NOPE" },
        },
      }
    },
    writeFavorite: async function (id, favorite, portraitRef) {
      writes.push([id, favorite, portraitRef])
    },
  })
  await store.load()
  assert.deepEqual(store.portraitRef("A1-255"), ref)
  assert.equal(store.portraitRef("A1-404"), null)

  // Unfavorite then re-favorite on a new portrait replaces the ref.
  await store.toggle("D11-27939", ref2)
  assert.equal(store.has("0-27939"), false)
  assert.equal(store.portraitRef("0-27939"), null)

  await store.toggle("D11-27939", ref2)
  assert.equal(store.has("0-27939"), true)
  assert.deepEqual(store.portraitRef("0-27939"), ref2)

  // Malformed or edited refs are dropped before hitting the wire.
  await store.toggle("A1-306", { symbol: "BAD SYMBOL" })
  assert.deepEqual(writes, [
    ["0-27939", false, null],
    ["0-27939", true, ref2],
    ["0-306", true, null],
  ])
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
