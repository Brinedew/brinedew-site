import assert from "node:assert/strict"
import test from "node:test"

import {
  createEmulsionFavoriteStore,
  isEditedPortraitRef,
  normalizeEmulsionFamilyId,
  normalizeFavoritePortraitRef,
  resolveFavoritePreviewAsset,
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
  var ref = { symbol: "TP53", asset_sha256: sha, emulsion_id: "A1-255" }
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

test("favorite portrait refs allow hyphenated HGNC gene symbols (B-1395)", () => {
  var sha = "c".repeat(64)
  assert.deepEqual(
    normalizeFavoritePortraitRef({
      symbol: " hla-drb1 ",
      asset_sha256: sha,
      emulsion_id: "D11-27939",
    }),
    { symbol: "HLA-DRB1", asset_sha256: sha, emulsion_id: "D11-27939" },
  )
  assert.equal(
    normalizeFavoritePortraitRef({
      symbol: "-HLA",
      asset_sha256: sha,
      emulsion_id: "D11-27939",
    }),
    null,
  )
})

test("resolveFavoritePreviewAsset renders starred portraits outside top-4 preview_assets (B-1395)", () => {
  var topSha = "1".repeat(64)
  var secondSha = "2".repeat(64)
  var starredSha = "f1832dd517f47ec651a38d23f8bccb4f81efb651609dfe0ff2afcf5a71e9d26e"
  var previewAssets = [
    {
      gene_symbol: "TP53",
      asset_sha256: topSha,
      medium_url: "https://img.brinedew.bio/portraits/v1/11/" + topSha + "/medium.webp",
      small_url: "https://img.brinedew.bio/portraits/v1/11/" + topSha + "/small.webp",
      placeholder: "top-hash",
    },
    {
      gene_symbol: "LILRB3",
      asset_sha256: secondSha,
      medium_url: "https://img.brinedew.bio/portraits/v1/22/" + secondSha + "/medium.webp",
      small_url: "https://img.brinedew.bio/portraits/v1/22/" + secondSha + "/small.webp",
      placeholder: "second-hash",
    },
  ]

  // 1. No starred ref -> falls back to top preview with no extra fallback.
  assert.deepEqual(resolveFavoritePreviewAsset(previewAssets, null, "https://img.brinedew.bio"), {
    asset: previewAssets[0],
    fallback: null,
  })

  // 2. Starred portrait already in top-4 preview_assets -> reuses it (keeping its ThumbHash).
  assert.deepEqual(
    resolveFavoritePreviewAsset(
      previewAssets,
      { symbol: "LILRB3", asset_sha256: secondSha, emulsion_id: "D11-27939" },
      "https://img.brinedew.bio",
    ),
    { asset: previewAssets[1], fallback: null },
  )

  // 3. Starred portrait NOT in top-4 preview_assets (candidate, edited, or 5th+ gene,
  // even when another portrait of the same symbol is in preview_assets) -> resolves
  // directly to the exact starred asset_sha256 and keeps top preview as error fallback.
  assert.deepEqual(
    resolveFavoritePreviewAsset(
      previewAssets,
      { symbol: "LILRB3", asset_sha256: starredSha, emulsion_id: "D11-27939" },
      "https://img.brinedew.bio",
    ),
    {
      asset: {
        asset_sha256: starredSha,
        gene_symbol: "LILRB3",
        emulsion_id: "D11-27939",
        medium_url: "https://img.brinedew.bio/portraits/v1/f1/" + starredSha + "/medium.webp",
        small_url: "https://img.brinedew.bio/portraits/v1/f1/" + starredSha + "/small.webp",
      },
      fallback: previewAssets[0],
    },
  )

  // 4. Candidate-only style with empty preview_assets still renders the starred portrait.
  assert.deepEqual(
    resolveFavoritePreviewAsset(
      [],
      { symbol: "LILRB3", asset_sha256: starredSha, emulsion_id: "D11-27939" },
      "https://img.brinedew.bio",
    ),
    {
      asset: {
        asset_sha256: starredSha,
        gene_symbol: "LILRB3",
        emulsion_id: "D11-27939",
        medium_url: "https://img.brinedew.bio/portraits/v1/f1/" + starredSha + "/medium.webp",
        small_url: "https://img.brinedew.bio/portraits/v1/f1/" + starredSha + "/small.webp",
      },
      fallback: null,
    },
  )

  // 5. Edited portraits (-e / -E / image-edit:) are never allowed in the style picker,
  // falling back to the top unedited preview instead of rendering the edited image.
  assert.equal(isEditedPortraitRef("D11-27939-e", ""), true)
  assert.equal(isEditedPortraitRef("D11-27939-E", ""), true)
  assert.equal(isEditedPortraitRef("D11-27939", "image-edit:job-9"), true)
  assert.equal(isEditedPortraitRef("D11-27939", "anima-v1-27939"), false)
  assert.equal(
    normalizeFavoritePortraitRef({
      symbol: "LILRB3",
      asset_sha256: starredSha,
      emulsion_id: "D11-27939-e",
    }),
    null,
  )
  assert.deepEqual(
    resolveFavoritePreviewAsset(
      previewAssets,
      { symbol: "LILRB3", asset_sha256: starredSha, emulsion_id: "D11-27939-e" },
      "https://img.brinedew.bio",
    ),
    { asset: previewAssets[0], fallback: null },
  )
})

test("unfavoriting and re-favoriting on a different portrait updates the stored ref (B-1395)", async () => {
  var ref1 = { symbol: "TP53", asset_sha256: "a".repeat(64), emulsion_id: "D11-27939" }
  var ref2 = { symbol: "LILRB3", asset_sha256: "b".repeat(64), emulsion_id: "D11-27939" }
  var writes = []
  var store = createEmulsionFavoriteStore({
    readFavorites: async function () {
      return {
        favorite_emulsion_ids: ["0-27939"],
        favorite_portrait_refs: { "0-27939": ref1 },
      }
    },
    writeFavorite: async function (id, favorite, portraitRef) {
      writes.push([id, favorite, portraitRef])
    },
  })
  await store.load()
  assert.deepEqual(store.portraitRef("D11-27939"), ref1)

  await store.toggle("D11-27939", ref2)
  assert.equal(store.has("0-27939"), false)
  assert.equal(store.portraitRef("0-27939"), null)

  await store.toggle("D11-27939", ref2)
  assert.equal(store.has("0-27939"), true)
  assert.deepEqual(store.portraitRef("0-27939"), ref2)
  assert.deepEqual(writes, [
    ["0-27939", false, null],
    ["0-27939", true, ref2],
  ])
})
