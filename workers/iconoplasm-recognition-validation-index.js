import {
  buildIconoplasmPublishedAliasRecognitionContext,
  normalizePublicationAliasSymbol,
  publicationAliasCollisionKey,
  publishedAliasTermKey,
} from "./iconoplasm-publication-aliases.js"

// ARCHITECTURE FENCE [IPD-008]: admin recognition validation reads only the
// immutable lookup shards touched by a semantic change. It must never rebuild
// the 1.9 MiB scanner artifact inside a foreground Worker request.
// Schema v3 (B-1367) adds `x:` secondary entries: the derived label forms the
// extension matcher can highlight (separator-stripped, spaced, pluralized and
// gene-name forms) that the full-scanner checker already recognized. Without
// them, the publish route rejected terms such as CAB (from the alias "CAB-")
// that the full checker accepted and the extension highlighted.
export const ICONOPLASM_RECOGNITION_INDEX_SCHEMA_VERSION = 3
export const ICONOPLASM_RECOGNITION_INDEX_SHARD_COUNT = 64
export const ICONOPLASM_RECOGNITION_INDEX_MAX_SHARD_BYTES = 128 * 1024
export const ICONOPLASM_RECOGNITION_INDEX_MANIFEST_PREFIX =
  "iconoplasm:recognition-validation-index:v3:manifest:"
export const ICONOPLASM_RECOGNITION_INDEX_SHARD_PREFIX =
  "iconoplasm:recognition-validation-index:v3:shard:"

const textEncoder = new TextEncoder()

function normalizedScannerVersion(value) {
  const version = String(value || "").trim()
  if (!version || version.length > 200)
    throw new TypeError("Recognition index scanner version is invalid")
  return version
}

function safeJsonParse(raw) {
  if (typeof raw !== "string" || !raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function fnv1a32(value) {
  let hash = 0x811c9dc5
  const bytes = textEncoder.encode(value)
  for (const byte of bytes) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

export function iconoplasmRecognitionIndexManifestKey(scannerVersion) {
  return `${ICONOPLASM_RECOGNITION_INDEX_MANIFEST_PREFIX}${normalizedScannerVersion(scannerVersion)}`
}

export function iconoplasmRecognitionIndexShardKey(scannerVersion, shardIndex) {
  const version = normalizedScannerVersion(scannerVersion)
  const index = Number(shardIndex)
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= ICONOPLASM_RECOGNITION_INDEX_SHARD_COUNT
  ) {
    throw new TypeError("Recognition index shard is invalid")
  }
  return `${ICONOPLASM_RECOGNITION_INDEX_SHARD_PREFIX}${version}:${String(index).padStart(2, "0")}`
}

export function iconoplasmRecognitionIndexCanonicalKey(symbol) {
  const normalized = normalizePublicationAliasSymbol(symbol)
  return normalized ? `s:${normalized}` : ""
}

export function iconoplasmRecognitionIndexCollisionKey(alias) {
  const normalized = publicationAliasCollisionKey(alias)
  return normalized ? `c:${normalized}` : ""
}

export function iconoplasmRecognitionIndexPublishedKey(alias) {
  const normalized = publishedAliasTermKey(alias)
  return normalized ? `p:${normalized}` : ""
}

// Secondary (derived) label keys live in their own namespace (`x:`) on
// purpose: merging them into `p:` would make an exact unambiguous alias look
// ambiguous whenever another gene derived the same spelling, which the
// full-scanner checker does not do (B-1367).
export function iconoplasmRecognitionIndexSecondaryKey(term) {
  const normalized = publishedAliasTermKey(term)
  return normalized ? `x:${normalized}` : ""
}

export function iconoplasmRecognitionIndexShardForKey(key) {
  const normalized = String(key || "")
  if (!normalized) throw new TypeError("Recognition index lookup key is required")
  return fnv1a32(normalized) % ICONOPLASM_RECOGNITION_INDEX_SHARD_COUNT
}

function sortedObjectFromMap(map, project) {
  const result = {}
  for (const key of [...map.keys()].sort()) result[key] = project(map.get(key))
  return result
}

export function buildIconoplasmRecognitionValidationIndex(genes, { scannerVersion } = {}) {
  const version = normalizedScannerVersion(scannerVersion)
  if (!genes || typeof genes !== "object" || Array.isArray(genes)) {
    throw new TypeError("Recognition index requires a scanner genes object")
  }
  for (const rawSymbol of Object.keys(genes)) {
    const symbol = normalizePublicationAliasSymbol(rawSymbol)
    if (!symbol || symbol !== rawSymbol) {
      throw new TypeError(`Recognition index found invalid canonical symbol ${rawSymbol}`)
    }
  }
  // One derivation, two consumers (B-1367): the index stores exactly the
  // recognition context the full-scanner checker uses, including the
  // secondary (derived) label owners. Deriving a second, smaller map here
  // is what made the publish route reject labels the full checker accepted.
  const recognitionContext = buildIconoplasmPublishedAliasRecognitionContext(genes)
  const { canonicalSymbols, collisionOwners, publishedOwners, publishedKeysByCollisionOwner } =
    recognitionContext
  const secondaryOwners = recognitionContext.secondaryOwners || new Map()

  const shardEntries = Array.from({ length: ICONOPLASM_RECOGNITION_INDEX_SHARD_COUNT }, () => ({}))
  const addEntry = (key, value) => {
    shardEntries[iconoplasmRecognitionIndexShardForKey(key)][key] = value
  }
  for (const symbol of [...canonicalSymbols].sort()) {
    addEntry(iconoplasmRecognitionIndexCanonicalKey(symbol), 1)
  }
  for (const collisionKey of [...collisionOwners.keys()].sort()) {
    const byOwner = publishedKeysByCollisionOwner.get(collisionKey) || new Map()
    addEntry(`c:${collisionKey}`, {
      o: [...collisionOwners.get(collisionKey)].sort(),
      k: sortedObjectFromMap(byOwner, (keys) => [...keys].sort()),
    })
  }
  for (const publishedKey of [...publishedOwners.keys()].sort()) {
    addEntry(`p:${publishedKey}`, { o: [...publishedOwners.get(publishedKey)].sort() })
  }
  for (const secondaryKey of [...secondaryOwners.keys()].sort()) {
    addEntry(iconoplasmRecognitionIndexSecondaryKey(secondaryKey), {
      o: [...secondaryOwners.get(secondaryKey)].sort(),
    })
  }

  const shards = shardEntries.map((entries, index) => {
    const value = JSON.stringify({
      schema_version: ICONOPLASM_RECOGNITION_INDEX_SCHEMA_VERSION,
      scanner_version: version,
      shard_index: index,
      entries,
    })
    const byteSize = textEncoder.encode(value).byteLength
    if (byteSize > ICONOPLASM_RECOGNITION_INDEX_MAX_SHARD_BYTES) {
      throw new Error(
        `Recognition index shard ${index} is ${byteSize} bytes; budget is ${ICONOPLASM_RECOGNITION_INDEX_MAX_SHARD_BYTES}`,
      )
    }
    return Object.freeze({
      key: iconoplasmRecognitionIndexShardKey(version, index),
      value,
      byte_size: byteSize,
    })
  })
  const manifest = Object.freeze({
    schema_version: ICONOPLASM_RECOGNITION_INDEX_SCHEMA_VERSION,
    scanner_version: version,
    shard_count: ICONOPLASM_RECOGNITION_INDEX_SHARD_COUNT,
    canonical_count: canonicalSymbols.size,
    collision_key_count: collisionOwners.size,
    published_key_count: publishedOwners.size,
    secondary_key_count: secondaryOwners.size,
    shard_byte_sizes: shards.map((shard) => shard.byte_size),
  })
  return Object.freeze({
    recognitionContext,
    manifest,
    manifestKey: iconoplasmRecognitionIndexManifestKey(version),
    manifestValue: JSON.stringify(manifest),
    shards: Object.freeze(shards),
  })
}

function validManifest(raw, scannerVersion) {
  const manifest = safeJsonParse(raw)
  return manifest &&
    manifest.schema_version === ICONOPLASM_RECOGNITION_INDEX_SCHEMA_VERSION &&
    manifest.scanner_version === scannerVersion &&
    manifest.shard_count === ICONOPLASM_RECOGNITION_INDEX_SHARD_COUNT &&
    Number.isSafeInteger(manifest.canonical_count) &&
    Number.isSafeInteger(manifest.collision_key_count) &&
    Number.isSafeInteger(manifest.published_key_count) &&
    Number.isSafeInteger(manifest.secondary_key_count) &&
    manifest.secondary_key_count >= 0 &&
    Array.isArray(manifest.shard_byte_sizes) &&
    manifest.shard_byte_sizes.length === ICONOPLASM_RECOGNITION_INDEX_SHARD_COUNT
    ? manifest
    : null
}

function validShard(raw, scannerVersion, shardIndex) {
  const shard = safeJsonParse(raw)
  return shard &&
    shard.schema_version === ICONOPLASM_RECOGNITION_INDEX_SCHEMA_VERSION &&
    shard.scanner_version === scannerVersion &&
    shard.shard_index === shardIndex &&
    shard.entries &&
    typeof shard.entries === "object" &&
    !Array.isArray(shard.entries)
    ? shard
    : null
}

export async function readIconoplasmRecognitionValidationIndexRecords(
  kv,
  scannerVersion,
  lookupKeys,
) {
  if (!kv || typeof kv.get !== "function") throw new TypeError("KV binding is required")
  const version = normalizedScannerVersion(scannerVersion)
  const keys = [
    ...new Set(Array.from(lookupKeys || [], (key) => String(key || "")).filter(Boolean)),
  ]
  const manifest = validManifest(
    await kv.get(iconoplasmRecognitionIndexManifestKey(version)),
    version,
  )
  if (!manifest) {
    const error = new Error(
      "Published recognition validation index is unavailable; republish the catalog before editing recognition policy",
    )
    error.code = "published_recognition_index_unavailable"
    error.status = 503
    throw error
  }
  if (keys.length === 0) return new Map()
  const shardIndexes = [...new Set(keys.map(iconoplasmRecognitionIndexShardForKey))].sort(
    (left, right) => left - right,
  )
  const shards = await Promise.all(
    shardIndexes.map(async (shardIndex) => {
      const raw = await kv.get(iconoplasmRecognitionIndexShardKey(version, shardIndex))
      const expectedBytes = Number(manifest.shard_byte_sizes[shardIndex])
      if (
        !Number.isSafeInteger(expectedBytes) ||
        expectedBytes < 1 ||
        expectedBytes > ICONOPLASM_RECOGNITION_INDEX_MAX_SHARD_BYTES ||
        textEncoder.encode(String(raw || "")).byteLength !== expectedBytes
      ) {
        return null
      }
      return validShard(raw, version, shardIndex)
    }),
  )
  if (shards.some((shard) => !shard)) {
    const error = new Error(
      "Published recognition validation index is incomplete; republish the catalog before editing recognition policy",
    )
    error.code = "published_recognition_index_unavailable"
    error.status = 503
    throw error
  }
  const byIndex = new Map(shardIndexes.map((index, offset) => [index, shards[offset]]))
  return new Map(
    keys.map((key) => [
      key,
      byIndex.get(iconoplasmRecognitionIndexShardForKey(key))?.entries?.[key] ?? null,
    ]),
  )
}

export async function publishIconoplasmRecognitionValidationIndex(kv, index) {
  if (!kv || typeof kv.put !== "function") throw new TypeError("KV binding is required")
  for (const shard of index.shards) await kv.put(shard.key, shard.value)
  await kv.put(index.manifestKey, index.manifestValue)
  return index.manifest
}
