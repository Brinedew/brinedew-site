/* GENERATED FILE. Edit shared/iconoplasm-emulsion-favorites.js and rerun node scripts/sync-iconoplasm-shared.mjs. */

// B-1396: single source of truth for Iconoplasm favorite style family IDs,
// edited-portrait exclusion (B-1278), and Favorites cover portrait resolution
// (B-1347 / B-1395). Imported directly by the Worker and synced to
// quartz/static/iconoplasm/generated/emulsion-favorites-contract.js for the browser.

export function normalizeEmulsionFamilyId(raw) {
  var value = String(raw || "")
    .trim()
    .toUpperCase()
    .slice(0, 64)
  while (value.endsWith("-E")) value = value.slice(0, -2)
  var factoryEmulsion = /^[A-Z][1-9][0-9]*-([1-9][0-9]*)$/.exec(value)
  if (factoryEmulsion) value = "0-" + factoryEmulsion[1]
  return /^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(value) ? value : ""
}

// Free ComfyUI edits (`comfyui-edit:<model>`) start as `edit_pending` until
// the requester inspects before/after and clicks Publish.
export function isStagedImageEditVisionId(visionId) {
  return /^comfyui-edit:/i.test(String(visionId || "").trim())
}

// Any edited-portrait vision ID (paid `image-edit:` or free `comfyui-edit:`).
export function isImageEditVisionId(visionId) {
  return /^image-edit:/i.test(String(visionId || "").trim()) || isStagedImageEditVisionId(visionId)
}

// B-1278 / B-1395: edited portraits (-e suffix, image-edit:, or comfyui-edit:
// vision ID) are never representative of the underlying style and must never
// get a favorite bookmark or appear in any style picker, including Bookmarked styles.
export function isEditedPortraitRef(emulsionId, visionId) {
  var emulsion = String(emulsionId || "").trim()
  return /-e$/i.test(emulsion) || isImageEditVisionId(visionId)
}

export function normalizeFavoritePortraitRef(raw) {
  if (!raw || typeof raw !== "object") return null
  var symbol = String(raw.symbol || "")
    .trim()
    .toUpperCase()
    .slice(0, 64)
  var assetSha256 = String(raw.asset_sha256 || "")
    .trim()
    .toLowerCase()
    .slice(0, 64)
  var emulsionId = String(raw.emulsion_id || "")
    .trim()
    .slice(0, 64)
  if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(symbol)) return null
  if (!/^[a-f0-9]{64}$/.test(assetSha256)) return null
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(emulsionId)) return null
  if (isEditedPortraitRef(emulsionId, raw.vision_id)) return null
  return { symbol, asset_sha256: assetSha256, emulsion_id: emulsionId }
}

// Derive the style family ID of an icono_portrait_assets row from either its
// emulsion_id or its numeric factory vision_id slot (e.g. anima-v1-19 -> 0-19).
export function favoriteAssetRowFamilyId(assetRow) {
  var fromEmulsion = normalizeEmulsionFamilyId(assetRow && assetRow.emulsion_id)
  if (fromEmulsion) return fromEmulsion
  var visionSlot = /-([1-9][0-9]*)$/.exec(String((assetRow && assetRow.vision_id) || "").trim())
  return visionSlot ? "0-" + visionSlot[1] : ""
}

// B-1347 / B-1395: pick the single portrait shown for a favorited style.
// When the reader starred an unedited portrait, show that exact portrait —
// reusing its preview_assets entry (with its ThumbHash placeholder) when it
// happens to be in the style's top 4, and otherwise addressing its immutable
// /portraits/v1/<prefix>/<sha>/{small,medium}.webp renditions directly (with
// the style's top preview kept as a fallback if that portrait is ever deleted).
export function resolveFavoritePreviewAsset(previewAssets, starredRef, imageOrigin) {
  var list = Array.isArray(previewAssets) ? previewAssets.filter(Boolean) : []
  var topPreview = list[0] || null
  var ref = normalizeFavoritePortraitRef(starredRef)
  if (!ref) return { asset: topPreview, fallback: null }
  var matched =
    list.find(function (asset) {
      return (
        asset &&
        String(asset.asset_sha256 || "")
          .trim()
          .toLowerCase() === ref.asset_sha256
      )
    }) || null
  if (matched) return { asset: matched, fallback: null }
  var origin = String(imageOrigin || "https://img.brinedew.bio").replace(/\/+$/, "")
  var prefix = origin + "/portraits/v1/" + ref.asset_sha256.slice(0, 2) + "/" + ref.asset_sha256
  return {
    asset: {
      asset_sha256: ref.asset_sha256,
      gene_symbol: ref.symbol,
      emulsion_id: ref.emulsion_id,
      medium_url: prefix + "/medium.webp",
      small_url: prefix + "/small.webp",
    },
    fallback: topPreview,
  }
}
