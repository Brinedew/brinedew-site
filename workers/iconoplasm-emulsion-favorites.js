function cleanUserId(raw) {
  return String(raw || "")
    .trim()
    .slice(0, 255)
}

export function normalizeFavoriteEmulsionFamilyId(raw) {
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
// never representative of the underlying style and must never be stored or
// returned as a style picker cover.
export function isEditedPortraitRef(emulsionId, visionId) {
  var emulsion = String(emulsionId || "").trim()
  var vision = String(visionId || "").trim()
  return /-e$/i.test(emulsion) || /^image-edit:/i.test(vision)
}

// B-1347 / B-1395: the exact unedited portrait a reader starred, kept beside
// the family ID so the Favorites view can show that portrait instead of the
// style's top preview. Edited (-e / image-edit:) and malformed refs return
// null so the favorite still saves without showing an edited cover.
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

export function parseFavoritePortraitRefJson(raw) {
  var text = String(raw || "").trim()
  if (!text) return null
  try {
    return normalizeFavoritePortraitRef(JSON.parse(text))
  } catch {
    return null
  }
}

export async function listFavoriteEmulsionRows(db, userId) {
  var normalizedUserId = cleanUserId(userId)
  if (!db || !normalizedUserId) return []
  var response
  try {
    response = await db
      .prepare(
        `SELECT emulsion_family_id, created_at, portrait_ref_json
         FROM icono_user_emulsion_favorites
         WHERE user_id = ?
         ORDER BY created_at DESC, emulsion_family_id ASC`,
      )
      .bind(normalizedUserId)
      .all()
  } catch {
    // Pre-0157 schemas (older test fixtures) have no portrait_ref_json yet.
    response = await db
      .prepare(
        `SELECT emulsion_family_id, created_at
         FROM icono_user_emulsion_favorites
         WHERE user_id = ?
         ORDER BY created_at DESC, emulsion_family_id ASC`,
      )
      .bind(normalizedUserId)
      .all()
  }
  var normalizedRows = (Array.isArray(response?.results) ? response.results : [])
    .map(function (row) {
      var emulsionFamilyId = normalizeFavoriteEmulsionFamilyId(row?.emulsion_family_id || "")
      return emulsionFamilyId
        ? {
            emulsion_family_id: emulsionFamilyId,
            created_at: String(row?.created_at || ""),
            portrait_ref: parseFavoritePortraitRefJson(row?.portrait_ref_json),
          }
        : null
    })
    .filter(Boolean)
  var seen = new Set()
  return normalizedRows.filter(function (row) {
    if (seen.has(row.emulsion_family_id)) return false
    seen.add(row.emulsion_family_id)
    return true
  })
}

export async function addFavoriteEmulsion(db, { userId, emulsionFamilyId, portraitRef }) {
  var normalizedUserId = cleanUserId(userId)
  var normalizedEmulsionId = normalizeFavoriteEmulsionFamilyId(emulsionFamilyId)
  if (!db || !normalizedUserId || !normalizedEmulsionId) return false
  var ref = normalizeFavoritePortraitRef(portraitRef)
  try {
    await db
      .prepare(
        `INSERT INTO icono_user_emulsion_favorites (
           user_id,
           emulsion_family_id,
           created_at,
           portrait_ref_json
         ) VALUES (?, ?, CURRENT_TIMESTAMP, ?)
         ON CONFLICT(user_id, emulsion_family_id) DO UPDATE SET
           portrait_ref_json = CASE
             WHEN excluded.portrait_ref_json <> ''
             THEN excluded.portrait_ref_json
             ELSE icono_user_emulsion_favorites.portrait_ref_json
           END`,
      )
      .bind(normalizedUserId, normalizedEmulsionId, ref ? JSON.stringify(ref) : "")
      .run()
  } catch {
    // Pre-0157 schemas: favorites still work, the portrait ref just is not kept.
    await db
      .prepare(
        `INSERT OR IGNORE INTO icono_user_emulsion_favorites (
           user_id,
           emulsion_family_id,
           created_at
         ) VALUES (?, ?, CURRENT_TIMESTAMP)`,
      )
      .bind(normalizedUserId, normalizedEmulsionId)
      .run()
  }
  return true
}

export async function removeFavoriteEmulsion(db, { userId, emulsionFamilyId }) {
  var normalizedUserId = cleanUserId(userId)
  var normalizedEmulsionId = normalizeFavoriteEmulsionFamilyId(emulsionFamilyId)
  if (!db || !normalizedUserId || !normalizedEmulsionId) return false
  await db
    .prepare(
      `DELETE FROM icono_user_emulsion_favorites
       WHERE user_id = ? AND emulsion_family_id = ?`,
    )
    .bind(normalizedUserId, normalizedEmulsionId)
    .run()
  return true
}
