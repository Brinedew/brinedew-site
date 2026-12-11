#!/usr/bin/env node
// B-898 Stage 1: THE ONLY builder of catalog/v3/index.json, the one stable
// catalog object the home, gallery and search pages read from the free CDN.
//
//   node scripts/publish-iconoplasm-catalog.mjs            # incremental
//   node scripts/publish-iconoplasm-catalog.mjs --full     # every gene
//   node scripts/publish-iconoplasm-catalog.mjs --dry-run  # build, no upload
//
// Runs in GitHub Actions (.github/workflows/publish-iconoplasm-catalog.yml).
// Each row is read from the gene's stable gene object, genes/v3/<SYMBOL>.json, on
// Bunny Storage's origin (B-1064): a gene object rewritten seconds ago is read as
// written, where the CDN's edge keeps its copy for 60 s and ignores query
// strings. A gene is listed exactly when its gene object exists. D1 only says which
// genes changed: incremental runs read the previous object from the CDN and the
// genes with a publication-affecting event since its watermark, republish
// those, then read their gene objects.
//
// Column 5, the Uniqueness order's rank, is not on any gene object. It compares a
// gene's description with every other gene's, so the workstation, which holds
// the descriptions' tags, computes it for the whole catalogue at once and
// uploads one file, catalog/v3/uniqueness.json; every run applies that file to
// every row. Stored per gene, one recompute rewrote ~19k gene objects and Essence rows,
// so nobody ran it, and from March to October 2026 the order sorted by a
// number for texts that had all been rewritten (B-1064).
//
// Object shape (schema 3):
//   { schema, generated_at, watermark_event_id, uniqueness_generated_at, genes }
// where each gene row is
//   [symbol, full_name (the gene's HGNC name, iconoplasmGeneName), portrait_sha256 | "", color_hex | "", image_score,
//    uniqueness_rank | null, weight_kg | null, age_years | null,
//    first_publication_year | null, published_at | ""]
import { mkdirSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { PUBLICATION_AFFECTING_ACTIONS } from "../workers/iconoplasm-catalog-dispatch.js"
import { iconoplasmGeneName } from "../workers/lib/iconoplasm-gene-name.js"
import { releaseCatalog } from "./release-iconoplasm-catalog.mjs"

const CDN = "https://iconoplasmportraits.b-cdn.net"
const ORIGIN = "https://iconoplasm.brinedew.bio"
const KEY = "catalog/v3/index.json"
const UNIQUENESS_KEY = "catalog/v3/uniqueness.json"
const D1_DATABASE_ID = "e7b2e2ca-8fa4-4a0a-bae1-9917912aa7ff" // production ICONOPLASM_DB (wrangler.the-only-allowed-internal-stateful-worker-do-not-duplicate.toml)
const MAX_INCREMENTAL_SYMBOLS = 2000
const STORAGE = "https://storage.bunnycdn.com/iconoplasm-portraits"
const GENE_OBJECT_READ_CONCURRENCY = 16

const args = new Set(process.argv.slice(2))
const FULL = args.has("--full")
const DRY_RUN = args.has("--dry-run")
// Release the public catalogue even when no gene's recognition changed (B-1090).
const FORCE_RELEASE = args.has("--release")

function need(name) {
  const value = String(process.env[name] || "").trim()
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

async function d1(sql, params = []) {
  const account = need("CLOUDFLARE_ACCOUNT_ID")
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${D1_DATABASE_ID}/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${need("CLOUDFLARE_API_TOKEN")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sql, params }),
    },
  )
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.success !== true) {
    throw new Error(`D1 query failed (${response.status}): ${JSON.stringify(body?.errors || body)}`)
  }
  const first = Array.isArray(body.result) ? body.result[0] : null
  return { rows: first?.results || [], meta: first?.meta || {} }
}

function nullableNumber(value) {
  const number = Number(value)
  return value === null || value === undefined || value === "" || !Number.isFinite(number)
    ? null
    : number
}

// The catalogue row of one gene object (schema 3). The winner's score and date come from
// the candidate the gene object marks current. The rank (column 5) is applied from the
// uniqueness file afterwards, by withRanks.
export function rowFromGeneObject(geneObject) {
  const symbol = String(geneObject?.symbol || "").toUpperCase()
  const portrait =
    geneObject?.portrait?.status === "published"
      ? String(geneObject.portrait.asset_sha256 || "")
      : ""
  const winner = (
    Array.isArray(geneObject?.portrait_candidates) ? geneObject.portrait_candidates : []
  ).find((candidate) => candidate?.is_current)
  return [
    symbol,
    iconoplasmGeneName(geneObject?.full_name, symbol),
    /^[a-f0-9]{64}$/i.test(portrait) ? portrait.toLowerCase() : "",
    String(geneObject?.color || ""),
    Number(winner?.image_score || 0),
    null,
    nullableNumber(geneObject?.weight_kg),
    nullableNumber(geneObject?.essence?.age_years),
    nullableNumber(geneObject?.first_publication_year),
    String(winner?.created_at || ""),
  ]
}

async function storage(pathname) {
  const response = await fetch(`${STORAGE}/${pathname}`, {
    headers: {
      AccessKey: need("ICONOPLASM_EXTERNAL_PORTRAIT_STORAGE_PASSWORD"),
      Accept: "application/json",
    },
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Bunny Storage GET ${pathname} failed (${response.status})`)
  return response.json()
}

// The named genes' gene objects, null where a gene has none.
async function readGeneObjects(symbols) {
  const geneObjects = new Map()
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(GENE_OBJECT_READ_CONCURRENCY, symbols.length) }, async () => {
      while (next < symbols.length) {
        const symbol = symbols[next]
        next += 1
        geneObjects.set(symbol, await storage(`genes/v3/${encodeURIComponent(symbol)}.json`))
      }
    }),
  )
  return geneObjects
}

// The workstation's uniqueness file: { schema: 1, generated_at, ranks: { SYMBOL: rank } }.
// No file yet reads as no ranks, so the catalogue still lists every gene.
async function readUniqueness() {
  const file = await storage(UNIQUENESS_KEY)
  if (file?.schema !== 1 || !file.ranks || typeof file.ranks !== "object") {
    return { generatedAt: "", ranks: new Map() }
  }
  return {
    generatedAt: String(file.generated_at || ""),
    ranks: new Map(
      Object.entries(file.ranks).map(([symbol, rank]) => [symbol.toUpperCase(), rank]),
    ),
  }
}

// Every row ranked from the file; a gene the file doesn't name has no rank.
export function withRanks(rows, ranks) {
  for (const row of rows) row[5] = nullableNumber(ranks.get(row[0]))
  return rows
}

// The rows of the named genes whose gene object exists.
async function geneObjectRows(symbols) {
  return [...(await readGeneObjects(symbols)).values()].filter(Boolean).map(rowFromGeneObject)
}

// B-1063: whoever writes a publication event (a registration, a vote, an
// election) rebuilds the gene object in the same request. A gene object at least as new
// as the gene's latest event is current; only an older or missing one means that
// rebuild failed (a CPU-killed request, a Bunny error), and only those are
// republished here. Republishing every changed gene redid hundreds of finished
// rebuilds and ran the job past its 15 minutes twice on 2026-10-09.
export function staleSymbols(geneObjects, changedAt) {
  return [...changedAt.keys()].filter((symbol) => {
    const geneObject = geneObjects.get(symbol)
    const published = Date.parse(geneObject?.published_at || "")
    const changed = Date.parse(`${String(changedAt.get(symbol)).replace(" ", "T")}Z`)
    return !geneObject || !Number.isFinite(published) || !(published >= changed)
  })
}

// Every gene with a gene object: Bunny Storage's own listing of genes/v3/.
async function allGeneObjectSymbols() {
  const listing = await storage("genes/v3/")
  return (Array.isArray(listing) ? listing : [])
    .filter((entry) => !entry.IsDirectory && String(entry.ObjectName || "").endsWith(".json"))
    .map((entry) => String(entry.ObjectName).slice(0, -".json".length).toUpperCase())
}

async function readAllRows() {
  return { rows: await geneObjectRows(await allGeneObjectSymbols()), reads: 0 }
}

async function highWater() {
  const { rows } = await d1(
    `SELECT COALESCE(MAX(id), 0) AS id FROM icono_publish_events WHERE action IN (${PUBLICATION_AFFECTING_ACTIONS.map(() => "?").join(",")})`,
    PUBLICATION_AFFECTING_ACTIONS,
  )
  return Number(rows[0]?.id || 0)
}

async function dirtySymbolsSince(watermark) {
  const { rows, meta } = await d1(
    `SELECT gene_symbol, MAX(created_at) AS changed_at FROM icono_publish_events
      WHERE id > ? AND action IN (${PUBLICATION_AFFECTING_ACTIONS.map(() => "?").join(",")})
      GROUP BY gene_symbol
      LIMIT ${MAX_INCREMENTAL_SYMBOLS + 1}`,
    [watermark, ...PUBLICATION_AFFECTING_ACTIONS],
  )
  const changedAt = new Map(
    rows.map((row) => [String(row.gene_symbol || "").toUpperCase(), String(row.changed_at || "")]),
  )
  return { symbols: [...changedAt.keys()], changedAt, reads: Number(meta.rows_read || 0) }
}

async function previousObject() {
  const response = await fetch(`${CDN}/${KEY}?cb=${Date.now()}`, { cache: "no-store" })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Previous catalog object GET failed (${response.status})`)
  const value = await response.json()
  if (value?.schema !== 3 || !Array.isArray(value.genes)) return null
  return value
}

function canonicalBytes(value) {
  return Buffer.from(JSON.stringify(value), "utf8")
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

// B-898 (deletion stage): before the catalog is rebuilt, every changed gene
// gets its stable object rewritten by the Worker, which alone can read the
// authoring store. A gene that fails is reported, never silently skipped, so the
// catalog row and the gene object are rebuilt from the same D1 state.
//
// B-1055: one catalogue delivery dirties a thousand genes at once (613 removed and
// 604 added on 2026-10-09). At eight genes a call about one call in five dies at
// the free plan's 10 ms CPU cap (3,521 of 16,979 on 2026-10-03), so two tries per
// batch made a 150-call run all but certain to throw, and with its watermark held
// every later run would retry the same genes and throw again, freezing the catalog.
// The operator sweep's policy came through 17k genes that night: four genes a call,
// two retries with backoff, then one gene a call. Only a gene that fails all of that
// fails the run, which then repeats on the next dispatch.
export const REPUBLISH_BATCH_SYMBOLS = 4
export const REPUBLISH_RETRY_DELAYS_MS = Object.freeze([2000, 5000])

// B-1090: the extension and the developers' bulk file read a separate release
// (the scanner artifact and catalog JSONL behind /api/public/v1/metadata). Its
// recognition data is each gene's symbol, name and colour (plus UniProt and
// aliases, which change with them), so it is rebuilt when those change, not on
// every portrait vote: portraits reach the extension from each gene object on hover.
export function recognitionChanged(previousRows, rows) {
  if (!previousRows) return true
  const key = (row) => JSON.stringify([row[0], row[1], row[3]])
  if (previousRows.length !== rows.length) return true
  const before = new Set(previousRows.map(key))
  return rows.some((row) => !before.has(key(row)))
}

async function postRepublish(symbols) {
  const response = await fetch(`${ORIGIN}/api/iconoplasm/admin/publication/republish`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${need("ICONOPLASM_ADMIN_TOKEN")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ symbols }),
  })
  const body = await response.json().catch(() => null)
  return { ok: response.ok && body?.ok === true, status: response.status, body }
}

export async function republishGenes(
  symbols,
  {
    post = postRepublish,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    batchSize = REPUBLISH_BATCH_SYMBOLS,
    retryDelaysMs = REPUBLISH_RETRY_DELAYS_MS,
  } = {},
) {
  const failed = []
  let published = 0
  let calls = 0
  async function attempt(batch) {
    let last = null
    for (let tryIndex = 0; tryIndex <= retryDelaysMs.length; tryIndex += 1) {
      if (tryIndex > 0) await sleep(retryDelaysMs[tryIndex - 1])
      calls += 1
      last = await post(batch).catch((error) => ({ ok: false, status: 0, body: String(error) }))
      if (last.ok) return { reply: last.body, last }
    }
    return { reply: null, last }
  }
  for (let index = 0; index < symbols.length; index += batchSize) {
    const batch = symbols.slice(index, index + batchSize)
    const replies = []
    const whole = await attempt(batch)
    if (whole.reply) replies.push(whole.reply)
    else {
      for (const symbol of batch) {
        const single = batch.length > 1 ? await attempt([symbol]) : whole
        if (!single.reply)
          throw new Error(
            `Republish of ${symbol} failed after retries (${single.last?.status}): ${JSON.stringify(single.last?.body)}`,
          )
        replies.push(single.reply)
      }
    }
    for (const reply of replies) {
      published += Number(reply.published || 0)
      for (const result of reply.results || []) if (result.ok !== true) failed.push(result)
    }
  }
  return { published, failed, calls }
}

async function upload(bytes) {
  const response = await fetch(`${ORIGIN}/api/iconoplasm/admin/publication/catalog-object`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${need("ICONOPLASM_ADMIN_TOKEN")}`,
      "Content-Type": "application/json",
      "Content-Length": String(bytes.byteLength),
    },
    body: bytes,
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.ok !== true) {
    throw new Error(`Catalog upload failed (${response.status}): ${JSON.stringify(body)}`)
  }
  return body
}

// The purge is asynchronous on Bunny's side; poll the public URL until the
// exact bytes are served, bounded, so the receipt states what readers get.
async function verifyOnCdn(expectedHash, { attempts = 18, delayMs = 5000 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const response = await fetch(`${CDN}/${KEY}`, { cache: "no-store" })
    if (response.ok) {
      const hash = sha256(Buffer.from(await response.arrayBuffer()))
      if (hash === expectedHash) return { verified: true, attempt }
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
  return { verified: false, attempt: attempts }
}

// The public API's gene count, read from the same metadata route the extension
// reads (one Worker request per run). It is behind when its count differs from
// the index's and its release is over a day old. The age bound caps a lasting
// mismatch (a catalogue gene without a gene object, say) at one release a day, 71 KV
// writes, instead of one every run: about 30 runs a day would spend 2,100 of
// the free plan's 1,000 daily KV writes. An unreadable route releases nothing.
export const PUBLIC_RELEASE_STALE_MS = 24 * 60 * 60 * 1000

export function publicReleaseIsBehind(live, geneCount, now = Date.now()) {
  const liveCount = Number(live?.gene_count)
  const releasedAt = Date.parse(String(live?.released_at || ""))
  if (!Number.isFinite(liveCount) || !Number.isFinite(releasedAt)) return false
  return liveCount !== geneCount && now - releasedAt > PUBLIC_RELEASE_STALE_MS
}

async function publicReleaseBehind(geneCount, receipt) {
  const live = await fetch(`${ORIGIN}/api/public/v1/metadata`, { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null)
  receipt.public_release = {
    gene_count: live?.gene_count ?? null,
    released_at: live?.released_at ?? null,
  }
  return publicReleaseIsBehind(live, geneCount)
}

// Runs the release here, not in the Worker: it rebuilds all 19k genes, which a
// free-plan request's 10 ms of CPU can't finish (B-1090). A release that
// refuses fails the run, so it can't sit frozen behind a green job again.
async function release(receipt) {
  const released = await releaseCatalog().catch((error) => ({
    ok: false,
    error: String(error?.message || error).slice(0, 300),
  }))
  receipt.extension_release = {
    ok: released.ok === true,
    gene_count: released.gene_count ?? null,
    current_hash: released.current_hash ?? null,
    error: released.ok ? null : released.error,
    details: released.ok ? null : (released.details ?? null),
    d1: released.d1 ?? null,
    kv: released.kv ?? null,
  }
  if (released.ok !== true) process.exitCode = 1
}

async function main() {
  const startedAt = new Date()
  const receipt = { started_at: startedAt.toISOString(), mode: FULL ? "full" : "incremental" }
  const watermark = await highWater()
  receipt.watermark_event_id = watermark
  const uniqueness = await readUniqueness()
  receipt.uniqueness_generated_at = uniqueness.generatedAt
  receipt.ranked_genes = uniqueness.ranks.size
  const previous = FULL ? null : await previousObject()
  let genes
  let reads = 0
  if (!previous) {
    receipt.mode = previous === null && !FULL ? "full (no previous object)" : receipt.mode
    const all = await readAllRows()
    genes = all.rows
    reads += all.reads
  } else {
    const dirty = await dirtySymbolsSince(Number(previous.watermark_event_id || 0))
    reads += dirty.reads
    receipt.previous_watermark_event_id = Number(previous.watermark_event_id || 0)
    receipt.dirty_symbols = dirty.symbols.length
    if (
      !dirty.symbols.length &&
      Number(previous.watermark_event_id || 0) === watermark &&
      String(previous.uniqueness_generated_at || "") === uniqueness.generatedAt
    ) {
      receipt.result = "unchanged"
      receipt.d1_rows_read = reads
      // An unchanged index can still sit on a frozen public release: the
      // release that failed last run never retries otherwise, and the job
      // went green over a stale API for eleven weeks (B-1090). A forced
      // release (--release, B-1367) must also run here: the index shards are
      // rebuilt from scanner genes even when no gene changed, and ignoring
      // the flag in this branch left a v3 index unpublished behind a green job.
      if (FORCE_RELEASE || (await publicReleaseBehind(previous.genes.length, receipt))) {
        await release(receipt)
      }
      finish(receipt)
      return
    }
    if (dirty.symbols.length > MAX_INCREMENTAL_SYMBOLS) {
      receipt.mode = `full (${dirty.symbols.length} dirty symbols)`
      const all = await readAllRows()
      genes = all.rows
      reads += all.reads
    } else {
      const geneObjects = await readGeneObjects(dirty.symbols)
      const stale = staleSymbols(geneObjects, dirty.changedAt)
      receipt.stale_symbols = stale.length
      if (!DRY_RUN && stale.length) {
        receipt.republish = await republishGenes(stale)
        for (const [symbol, geneObject] of await readGeneObjects(stale))
          geneObjects.set(symbol, geneObject)
      }
      const changed = { rows: [...geneObjects.values()].filter(Boolean).map(rowFromGeneObject) }
      const bySymbol = new Map(previous.genes.map((row) => [row[0], row]))
      for (const symbol of dirty.symbols) bySymbol.delete(symbol) // a deleted gene disappears
      for (const row of changed.rows) bySymbol.set(row[0], row)
      genes = [...bySymbol.values()]
    }
  }
  withRanks(genes, uniqueness.ranks)
  genes.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const object = {
    schema: 3,
    generated_at: new Date().toISOString(),
    watermark_event_id: watermark,
    uniqueness_generated_at: uniqueness.generatedAt,
    genes,
  }
  const bytes = canonicalBytes(object)
  const hash = sha256(bytes)
  Object.assign(receipt, {
    d1_rows_read: reads,
    gene_count: genes.length,
    with_portrait: genes.filter((row) => row[2]).length,
    with_rank: genes.filter((row) => row[5] !== null).length,
    bytes: bytes.byteLength,
    sha256: hash,
  })
  if (DRY_RUN) {
    receipt.result = "dry-run"
    finish(receipt, bytes)
    return
  }
  const uploaded = await upload(bytes)
  receipt.upload = uploaded
  receipt.cdn = await verifyOnCdn(hash)
  receipt.result = receipt.cdn.verified
    ? "published"
    : "uploaded, CDN not yet serving the new bytes"
  if (
    FORCE_RELEASE ||
    recognitionChanged(previous?.genes || null, genes) ||
    (await publicReleaseBehind(genes.length, receipt))
  ) {
    await release(receipt)
  }
  finish(receipt)
  if (!receipt.cdn.verified) process.exitCode = 1
}

function finish(receipt, bytes = null) {
  receipt.finished_at = new Date().toISOString()
  const dir = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "artifacts",
    "iconoplasm-catalog",
  )
  mkdirSync(dir, { recursive: true })
  const stamp = receipt.started_at.replace(/[:.]/g, "-")
  writeFileSync(path.join(dir, `${stamp}.json`), JSON.stringify(receipt, null, 2))
  if (bytes) writeFileSync(path.join(dir, `${stamp}.index.json`), bytes)
  console.log(JSON.stringify(receipt, null, 2))
}

// Importable by the tests that prove the row shape; only a direct run publishes.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error?.stack || String(error))
    process.exit(1)
  })
}
