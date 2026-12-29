import assert from "node:assert/strict"
import test from "node:test"

import {
  favoriteAssetRowFamilyId,
  isEditedPortraitRef,
  isImageEditVisionId,
  isStagedImageEditVisionId,
  normalizeEmulsionFamilyId,
  normalizeFavoritePortraitRef,
  resolveFavoritePreviewAsset,
} from "./iconoplasm-emulsion-favorites.js"

test("favorite family IDs normalize edited and factory codes to one reusable family", () => {
  assert.equal(normalizeEmulsionFamilyId(" a1-255-e-e "), "0-255")
  assert.equal(normalizeEmulsionFamilyId("A9-55908"), "0-55908")
  assert.equal(normalizeEmulsionFamilyId("LOWEREN-2"), "LOWEREN-2")
  assert.equal(normalizeEmulsionFamilyId("A1-93-19"), "A1-93-19")
  assert.equal(normalizeEmulsionFamilyId("../../bad"), "")
  assert.equal(normalizeEmulsionFamilyId("invalid/id"), "")
})

test("favoriteAssetRowFamilyId derives style family from emulsion_id or vision_id slot", () => {
  assert.equal(favoriteAssetRowFamilyId({ emulsion_id: "D11-27939", vision_id: "" }), "0-27939")
  assert.equal(favoriteAssetRowFamilyId({ emulsion_id: "", vision_id: "anima-v1-19" }), "0-19")
  assert.equal(favoriteAssetRowFamilyId({ emulsion_id: "LOWEREN-2", vision_id: "" }), "LOWEREN-2")
  assert.equal(favoriteAssetRowFamilyId(null), "")
})

test("normalizeFavoritePortraitRef accepts unedited HGNC refs and rejects edited or malformed ones", () => {
  var sha = "a".repeat(64)
  assert.deepEqual(
    normalizeFavoritePortraitRef({
      symbol: " tp53 ",
      asset_sha256: sha.toUpperCase(),
      emulsion_id: "A1-255",
    }),
    { symbol: "TP53", asset_sha256: sha, emulsion_id: "A1-255" },
  )
  assert.deepEqual(
    normalizeFavoritePortraitRef({
      symbol: " hla-drb1 ",
      asset_sha256: sha,
      emulsion_id: "D11-27939",
    }),
    { symbol: "HLA-DRB1", asset_sha256: sha, emulsion_id: "D11-27939" },
  )
  assert.equal(isStagedImageEditVisionId(" comfyui-edit:qwen-image-2.1-turbo "), true)
  assert.equal(isStagedImageEditVisionId("COMFYUI-EDIT:flux-3-klein"), true)
  assert.equal(isStagedImageEditVisionId("image-edit:job-9"), false)
  assert.equal(isImageEditVisionId("image-edit:job-9"), true)
  assert.equal(isImageEditVisionId(" COMFYUI-EDIT:qwen-image-2.1-turbo "), true)
  assert.equal(isImageEditVisionId("anima-v1-27939"), false)
  assert.equal(isEditedPortraitRef("D11-27939-e", ""), true)
  assert.equal(isEditedPortraitRef("D11-27939-E", ""), true)
  assert.equal(isEditedPortraitRef("D11-27939", "image-edit:job-9"), true)
  assert.equal(isEditedPortraitRef("D11-27939", "comfyui-edit:qwen-image-2.1-turbo"), true)
  assert.equal(isEditedPortraitRef("D11-27939", "anima-v1-27939"), false)

  for (const bad of [
    null,
    "TP53",
    { symbol: "TP53", emulsion_id: "A1-255" },
    { symbol: "BAD SYMBOL", asset_sha256: sha, emulsion_id: "A1-255" },
    { symbol: "-HLA", asset_sha256: sha, emulsion_id: "D11-27939" },
    { symbol: "TP53", asset_sha256: "xyz", emulsion_id: "A1-255" },
    { symbol: "TP53", asset_sha256: sha, emulsion_id: "A1-255-e" },
    { symbol: "TP53", asset_sha256: sha, emulsion_id: "A1-255", vision_id: "image-edit:job-1" },
    {
      symbol: "TP53",
      asset_sha256: sha,
      emulsion_id: "D11-27939",
      vision_id: "comfyui-edit:qwen-image-2.1-turbo",
    },
  ]) {
    assert.equal(normalizeFavoritePortraitRef(bad), null)
  }
})

test("resolveFavoritePreviewAsset shows starred unedited portraits outside top-4 and blocks edited ones", () => {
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

  assert.deepEqual(resolveFavoritePreviewAsset(previewAssets, null, "https://img.brinedew.bio"), {
    asset: previewAssets[0],
    fallback: null,
  })
  assert.deepEqual(
    resolveFavoritePreviewAsset(
      previewAssets,
      { symbol: "LILRB3", asset_sha256: secondSha, emulsion_id: "D11-27939" },
      "https://img.brinedew.bio",
    ),
    { asset: previewAssets[1], fallback: null },
  )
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
  assert.deepEqual(
    resolveFavoritePreviewAsset(
      previewAssets,
      { symbol: "LILRB3", asset_sha256: starredSha, emulsion_id: "D11-27939-e" },
      "https://img.brinedew.bio",
    ),
    { asset: previewAssets[0], fallback: null },
  )
})
