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

// B-1278 / B-1395: edited portraits (-e suffix or image-edit: vision ID) are
// never representative of the underlying style and must never appear in any
// style picker, including Favorites.
export function isEditedPortraitRef(emulsionId, visionId) {
  var emulsion = String(emulsionId || "").trim()
  var vision = String(visionId || "").trim()
  return /-e$/i.test(emulsion) || /^image-edit:/i.test(vision)
}

// B-1347 / B-1395: the exact unedited portrait behind a star. Mirrors the
// server helper in workers/iconoplasm-emulsion-favorites.js; edited or
// malformed refs are dropped so the style still favorites cleanly while
// keeping an unedited cover.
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

// B-1347 / B-1395: pick the single portrait shown for a favorited style.
// When the reader starred a specific portrait, show that exact portrait —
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

export function createEmulsionFavoriteStore(options) {
  var config = options || {}
  var readFavorites = config.readFavorites
  var writeFavorite = config.writeFavorite
  var favoriteIds = new Set()
  var favoriteRefs = new Map()
  var pendingIds = new Set()
  var listeners = new Set()
  var loaded = false
  var loading = null

  function snapshot(extra) {
    return Object.assign(
      {
        favoriteIds: Array.from(favoriteIds),
        portraitRefs: Object.fromEntries(favoriteRefs),
        pendingIds: Array.from(pendingIds),
        loaded: loaded,
      },
      extra || {},
    )
  }

  function notify(extra) {
    var state = snapshot(extra)
    listeners.forEach(function (listener) {
      listener(state)
    })
    return state
  }

  function replace(ids, portraitRefs) {
    favoriteIds = new Set(
      (Array.isArray(ids) ? ids : []).map(normalizeEmulsionFamilyId).filter(Boolean),
    )
    favoriteRefs = new Map()
    if (portraitRefs && typeof portraitRefs === "object") {
      Object.keys(portraitRefs).forEach(function (key) {
        var familyId = normalizeEmulsionFamilyId(key)
        var ref = normalizeFavoritePortraitRef(portraitRefs[key])
        if (familyId && ref && favoriteIds.has(familyId)) favoriteRefs.set(familyId, ref)
      })
    }
    loaded = true
    return notify()
  }

  function load(force) {
    if (loaded && !force) return Promise.resolve(snapshot())
    if (loading) return loading
    loading = Promise.resolve()
      .then(function () {
        return readFavorites()
      })
      .then(function (payload) {
        loading = null
        return replace(
          payload && payload.favorite_emulsion_ids,
          payload && payload.favorite_portrait_refs,
        )
      })
      .catch(function (error) {
        loading = null
        notify({ error: error })
        throw error
      })
    return loading
  }

  function toggle(rawId, portraitRef) {
    var emulsionId = normalizeEmulsionFamilyId(rawId)
    if (!emulsionId) return Promise.reject(new Error("Invalid emulsion ID."))
    if (pendingIds.has(emulsionId)) return Promise.resolve(snapshot())
    var previous = favoriteIds.has(emulsionId)
    var previousRef = favoriteRefs.get(emulsionId) || null
    var next = !previous
    var ref = next ? normalizeFavoritePortraitRef(portraitRef) : null
    if (next) {
      favoriteIds.add(emulsionId)
      if (ref) favoriteRefs.set(emulsionId, ref)
    } else {
      favoriteIds.delete(emulsionId)
      favoriteRefs.delete(emulsionId)
    }
    pendingIds.add(emulsionId)
    notify({ changedId: emulsionId, optimistic: true })
    return Promise.resolve()
      .then(function () {
        return writeFavorite(emulsionId, next, ref)
      })
      .then(function () {
        pendingIds.delete(emulsionId)
        return notify({ changedId: emulsionId })
      })
      .catch(function (error) {
        pendingIds.delete(emulsionId)
        if (previous) {
          favoriteIds.add(emulsionId)
          if (previousRef) favoriteRefs.set(emulsionId, previousRef)
        } else {
          favoriteIds.delete(emulsionId)
          favoriteRefs.delete(emulsionId)
        }
        notify({ changedId: emulsionId, error: error, rolledBack: true })
        throw error
      })
  }

  return {
    has: function (rawId) {
      return favoriteIds.has(normalizeEmulsionFamilyId(rawId))
    },
    portraitRef: function (rawId) {
      return favoriteRefs.get(normalizeEmulsionFamilyId(rawId)) || null
    },
    isPending: function (rawId) {
      return pendingIds.has(normalizeEmulsionFamilyId(rawId))
    },
    isLoaded: function () {
      return loaded
    },
    ids: function () {
      return Array.from(favoriteIds)
    },
    load: load,
    replace: replace,
    reset: function () {
      favoriteIds.clear()
      favoriteRefs.clear()
      pendingIds.clear()
      loaded = false
      loading = null
      return notify()
    },
    subscribe: function (listener) {
      listeners.add(listener)
      var subscribed = true
      return function () {
        if (!subscribed) return
        subscribed = false
        listeners.delete(listener)
      }
    },
    toggle: toggle,
  }
}
