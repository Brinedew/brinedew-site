import {
  isEditedPortraitRef,
  normalizeEmulsionFamilyId,
  normalizeFavoritePortraitRef,
  resolveFavoritePreviewAsset,
} from "./generated/emulsion-favorites-contract.js?v=a895058c99bbde0a"

export {
  isEditedPortraitRef,
  normalizeEmulsionFamilyId,
  normalizeFavoritePortraitRef,
  resolveFavoritePreviewAsset,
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
