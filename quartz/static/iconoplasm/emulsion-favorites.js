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

// B-1347: the exact portrait behind a star. Mirrors the server mirror in
// workers/iconoplasm-emulsion-favorites.js; anything malformed is dropped
// and the favorite simply keeps the top-preview fallback.
export function normalizeFavoritePortraitRef(raw) {
  if (!raw || typeof raw !== "object") return null
  var symbol = String(raw.symbol || "")
    .trim()
    .toUpperCase()
    .slice(0, 32)
  var assetSha256 = String(raw.asset_sha256 || "")
    .trim()
    .toLowerCase()
    .slice(0, 64)
  var emulsionId = String(raw.emulsion_id || "")
    .trim()
    .slice(0, 64)
  if (!/^[A-Z0-9]{1,32}$/.test(symbol)) return null
  if (!/^[a-f0-9]{64}$/.test(assetSha256)) return null
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(emulsionId)) return null
  return { symbol, asset_sha256: assetSha256, emulsion_id: emulsionId }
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
