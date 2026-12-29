import {
  favoriteAssetRowFamilyId,
  isEditedPortraitRef,
  isImageEditVisionId,
  isStagedImageEditVisionId,
  normalizeEmulsionFamilyId as normalizeFavoriteEmulsionFamilyId,
  normalizeFavoritePortraitRef,
} from "../shared/iconoplasm-emulsion-favorites.js"

export {
  favoriteAssetRowFamilyId,
  isEditedPortraitRef,
  isImageEditVisionId,
  isStagedImageEditVisionId,
  normalizeFavoriteEmulsionFamilyId,
  normalizeFavoritePortraitRef,
}

function cleanUserId(raw) {
  return String(raw || "")
    .trim()
    .slice(0, 255)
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
