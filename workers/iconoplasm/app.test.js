import assert from "node:assert/strict"
import test from "node:test"

import {
  publishIconoplasmGeneStableObject,
  refreshIconoplasmRegisteredGeneSummaries,
} from "../iconoplasm-stateful-runtime-inside-the-only-allowed-internal-worker-do-not-duplicate.js"
import { iconoplasmDatabase } from "../test-helpers/account-erasure-fixture.js"
import { MAX_GENES_PER_REQUEST, REGISTER_MAX_PORTRAITS, createIconoplasmApp } from "./app.js"
import { BATCH_PRICES } from "./batch-admission.js"
import { withErrorReporting } from "../lib/the-only-error-reporter.js"

// B-1063: the factory's portrait registration, through the real Hono app, Zod,
// Drizzle, the D1 schema of every production migration and the real gene object
// publisher. Failure modes written before the route:
// 1. a caller without the factory's token writes rows; or the router swallows
//    a request it doesn't own instead of handing it to the legacy handler;
// 2. new portraits don't reach the gene's live stable object, or arrive without the
//    `candidate_added` event the catalogue builder follows;
// 3. re-sending a registration rewrites rows (and their trigger-maintained
//    counters) or duplicates events;
// 4. a portrait of a gene the catalogue doesn't carry is stored as an orphan;
// 5. a malformed body, or more genes than one request can rebuild, writes
//    anything;
// 6. one gene's failed gene object build hides the others' success or loses rows;
// 7. the summaries the clans page, the admin pages and the request picker
//    still read (gene rollup, vision marks) miss the new portraits, because
//    only the old ingest refreshed them.
const TOKEN = "factory-token-0000000000000000000000001"
const sha = (char) => char.repeat(64)

function harness({
  failOn = null,
  usage = async () => ({ rows_read: 0, rows_written: 0 }),
  admin = true,
} = {}) {
  const db = iconoplasmDatabase()
  for (const [symbol, name] of [
    ["TP53", "tumor protein p53"],
    ["WEE1", "WEE1 G2 checkpoint kinase"],
  ])
    db.database
      .prepare("INSERT INTO icono_gene_catalog (gene_symbol, full_name) VALUES (?, ?)")
      .run(symbol, name)
  db.database.exec(`CREATE TEMP TABLE portrait_writes (n INTEGER);
    CREATE TEMP TRIGGER count_portrait_updates AFTER UPDATE ON icono_portrait_assets
    BEGIN INSERT INTO portrait_writes VALUES (1); END;`)
  const geneObjects = new Map()
  const legacyCalls = []
  const legacyBodies = []
  const app = createIconoplasmApp({
    isAdmin: async () => admin,
    legacy: async (request) => {
      legacyCalls.push(`${request.method} ${new URL(request.url).pathname}`)
      if (request.method === "POST") legacyBodies.push(await request.text())
      return new Response("legacy", { status: 299 })
    },
    publishGene: (env, symbol) => {
      if (failOn === symbol) throw new Error("Bunny Storage PUT failed (503)")
      return publishIconoplasmGeneStableObject(env, symbol, {
        readManifestation: async () => null,
        objects: {
          async writeStable(key, value) {
            geneObjects.set(key, value)
            return { key, hash: "e".repeat(64), size: 1 }
          },
        },
      })
    },
    refreshSummaries: refreshIconoplasmRegisteredGeneSummaries,
    accountUsage: usage,
  })
  const env = { ICONOPLASM_DB: db, ICONOPLASM_ADMIN_TOKEN: TOKEN }
  const register = async (body, { token = TOKEN } = {}) => {
    const response = await app.request(
      "/api/iconoplasm/admin/portraits/register",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      },
      env,
    )
    return { status: response.status, body: await response.json().catch(() => null) }
  }
  const rows = (sql, ...args) => db.database.prepare(sql).all(...args)
  return { app, env, db, geneObjects, legacyCalls, legacyBodies, register, rows }
}

const portrait = (symbol, char, extra = {}) => ({
  symbol,
  asset_sha256: sha(char),
  width: 768,
  height: 1024,
  vision_id: "anima-v1-23013",
  emulsion_id: "C9-23013",
  sample_label: `${symbol}-0`,
  sample_number: 0,
  ...extra,
})

test("only the factory's token registers, and every other request reaches the legacy handler", async () => {
  const h = harness()
  const refused = await h.register(
    { created_by: "drain:local", portraits: [portrait("TP53", "a")] },
    { token: "wrong" },
  )
  assert.equal(refused.status, 401)
  assert.equal(h.rows("SELECT * FROM icono_portrait_assets").length, 0)

  const legacy = await h.app.request("/api/iconoplasm/admin/ingest", { method: "POST" }, h.env)
  assert.equal(legacy.status, 299)
  const page = await h.app.request("/api/iconoplasm/genes/TP53", {}, h.env)
  assert.equal(page.status, 299)
  assert.deepEqual(h.legacyCalls, [
    "POST /api/iconoplasm/admin/ingest",
    "GET /api/iconoplasm/genes/TP53",
  ])

  // An error thrown behind the router reaches the Worker's error reporting as it is.
  const throwing = createIconoplasmApp({
    isAdmin: async () => true,
    legacy: async () => {
      throw new Error("legacy exploded")
    },
    publishGene: async () => null,
  })
  await assert.rejects(throwing.request("/anything", {}, h.env), /legacy exploded/)

  // Cloudflare's own daily read limit answers 503 with the reset, for the factory to wait out.
  const walled = createIconoplasmApp({
    isAdmin: async () => true,
    legacy: async () => {
      throw new Error("D1_ERROR: Exceeded D1's free tier daily row read limit")
    },
    publishGene: async () => null,
  })
  const wall = await walled.request("/anything", {}, h.env)
  assert.equal(wall.status, 503)
  const body = await wall.json()
  assert.equal(body.code, "D1_ACCOUNT_READ_LIMIT")
  assert.match(body.reset_at, /T00:00:0\d\.\d{3}Z$/, "the next 00:00 UTC, plus Cloudflare's slack")
  assert.equal(Number(wall.headers.get("Retry-After")), body.retry_after_seconds)

  // 2026-10-09: the write wall came back as a 500 and failed a publication.
  const writeWalled = createIconoplasmApp({
    isAdmin: async () => true,
    legacy: async () => {
      throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row write limit.")
    },
    publishGene: async () => null,
  })
  const writeWall = await writeWalled.request("/anything", {}, h.env)
  assert.equal(writeWall.status, 503)
  assert.equal((await writeWall.json()).code, "D1_ACCOUNT_WRITE_LIMIT")
})

test("new portraits land on the gene's stable object with one candidate_added event each", async () => {
  const h = harness()
  const result = await h.register({
    created_by: "drain:local",
    portraits: [portrait("TP53", "a"), portrait("TP53", "b", { sample_number: 1 })],
  })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  assert.equal(result.body.ok, true)
  assert.equal(result.body.added, 2)
  const stored = h.rows(
    "SELECT asset_sha256, r2_key_full, width, emulsion_id, status FROM icono_portrait_assets ORDER BY asset_sha256",
  )
  assert.deepEqual(
    stored.map((row) => [row.asset_sha256, row.r2_key_full, row.width, row.status]),
    [
      // Same second, no votes: the tie goes to the lower hash. Winning changes no
      // status: icono_publish_state and the gene object say which portrait won.
      [sha("a"), `portraits/v1/aa/${sha("a")}/full.webp`, 768, "draft"],
      [sha("b"), `portraits/v1/bb/${sha("b")}/full.webp`, 768, "draft"],
    ],
  )
  assert.deepEqual(
    h
      .rows(
        "SELECT action, to_asset_sha256 FROM icono_publish_events WHERE action = 'candidate_added' ORDER BY id",
      )
      .map((row) => row.to_asset_sha256),
    [sha("a"), sha("b")],
  )
  const geneObject = h.geneObjects.get("genes/v3/TP53.json")
  assert.equal(geneObject.candidate_count, 2)
  assert.equal(geneObject.portrait.status, "published")
  assert.equal(result.body.genes[0].winner_asset_sha256, geneObject.portrait.asset_sha256)
  assert.deepEqual(
    h.rows("SELECT vision_id FROM icono_vision_rollup_dirty").map((row) => row.vision_id),
    ["anima-v1-23013"],
  )
})

test("re-sending a registration rewrites no row and adds no event", async () => {
  const h = harness()
  const body = { created_by: "drain:local", portraits: [portrait("TP53", "a")] }
  await h.register(body)
  const events = h.rows("SELECT COUNT(*) AS n FROM icono_publish_events")[0].n
  h.db.database.exec("DELETE FROM portrait_writes")
  h.geneObjects.clear()
  const again = await h.register(body)
  assert.equal(again.body.ok, true)
  assert.equal(again.body.added, 0)
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM portrait_writes")[0].n, 0)
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM icono_publish_events")[0].n, events)
  assert.ok(h.geneObjects.has("genes/v3/TP53.json"), "the gene object is rebuilt again")

  // A changed factory value is written; the site's status stays.
  h.db.database.exec("UPDATE icono_portrait_assets SET status = 'approved'")
  await h.register({
    created_by: "drain:local",
    portraits: [portrait("TP53", "a", { is_stale: true })],
  })
  assert.deepEqual(
    { ...h.rows("SELECT is_stale, status FROM icono_portrait_assets")[0] },
    { is_stale: 1, status: "approved" },
  )
})

test("a portrait of a gene the catalogue doesn't carry is refused, and the rest register", async () => {
  const h = harness()
  const result = await h.register({
    created_by: "drain:local",
    portraits: [portrait("ADGRE4P", "c"), portrait("WEE1", "d")],
  })
  assert.equal(result.body.ok, false)
  assert.deepEqual(
    result.body.genes.map((gene) => [gene.symbol, gene.ok]),
    [
      ["ADGRE4P", false],
      ["WEE1", true],
    ],
  )
  assert.deepEqual(
    h.rows("SELECT gene_symbol FROM icono_portrait_assets").map((row) => row.gene_symbol),
    ["WEE1"],
  )
})

test("a malformed body, or more genes than one request can rebuild, writes nothing", async () => {
  const h = harness()
  const badSha = await h.register({
    created_by: "drain:local",
    portraits: [{ ...portrait("TP53", "a"), asset_sha256: "not-a-hash" }],
  })
  assert.equal(badSha.status, 400)
  const tooMany = await h.register({
    created_by: "drain:local",
    portraits: Array.from({ length: MAX_GENES_PER_REQUEST + 1 }, (_, index) =>
      portrait(`GENE${index}`, "a"),
    ),
  })
  assert.equal(tooMany.status, 400)
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM icono_portrait_assets")[0].n, 0)
})

test("one gene's failed gene object build is reported, and its rows and the other genes stand", async () => {
  const h = harness({ failOn: "TP53" })
  const result = await h.register({
    created_by: "drain:local",
    portraits: [portrait("TP53", "a"), portrait("WEE1", "d")],
  })
  assert.equal(result.body.ok, false)
  assert.deepEqual(
    result.body.genes.map((gene) => [gene.symbol, gene.ok]),
    [
      ["TP53", false],
      ["WEE1", true],
    ],
  )
  assert.match(result.body.genes[0].error, /PUT failed/)
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM icono_portrait_assets")[0].n, 2)
  assert.ok(h.geneObjects.has("genes/v3/WEE1.json"))
})

// 2026-10-09, 20:04 UTC: building one D1 statement per row cost a 96-portrait
// registration 60 ms of CPU, and Cloudflare killed the call. Whatever its size,
// a registration writes its rows with one statement per table.
test("a full registration writes all its rows with two statements", async () => {
  const h = harness()
  const batches = []
  const batch = h.db.batch.bind(h.db)
  h.db.batch = async (statements) => {
    batches.push(statements.length)
    return batch(statements)
  }
  const portraits = Array.from({ length: REGISTER_MAX_PORTRAITS }, (_, index) =>
    portrait(index % 2 ? "TP53" : "WEE1", "", {
      asset_sha256: index.toString(16).padStart(64, "0"),
      sample_number: index,
    }),
  )
  const result = await h.register({ created_by: "drain:local", portraits })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  assert.equal(result.body.added, REGISTER_MAX_PORTRAITS)
  assert.equal(batches[0], 2, "the portrait rows and their events, one statement each")
  assert.equal(
    h.rows("SELECT COUNT(*) AS n FROM icono_portrait_assets")[0].n,
    REGISTER_MAX_PORTRAITS,
  )
  assert.equal(
    h.rows("SELECT COUNT(*) AS n FROM icono_publish_events WHERE action = 'candidate_added'")[0].n,
    REGISTER_MAX_PORTRAITS,
  )
})

// B-1063 incident, 2026-10-09: the factory's backlog and a gene object sweep spent the
// whole D1 write wall. Batch work stops at the tier table's 85% of a wall,
// measured on Cloudflare's own meter; a reader's own request runs to the wall.
// What a lagging meter and an unreadable one do is batch-admission.test.js (B-1085).
test("batch registrations and rebuilds stop at 85% of a D1 wall, a reader's session does not", async () => {
  const spent = async () => ({ rows_read: 1_000_000, rows_written: 85_000 })
  const h = harness({ usage: spent })
  const body = { created_by: "drain:local", portraits: [portrait("TP53", "a")] }
  const refused = await h.register(body)
  assert.equal(refused.status, 503)
  assert.equal(refused.body.code, "D1_BATCH_SHARE_SPENT")
  assert.equal(refused.body.meter, "rows_written")
  assert.equal(refused.body.limit, 85_000)
  assert.match(refused.body.reset_at, /T00:00:0\d\.\d{3}Z$/)
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM icono_portrait_assets")[0].n, 0, "nothing written")

  const reader = await h.register({ ...body, criticality: "critical" })
  assert.equal(reader.status, 200, JSON.stringify(reader.body))
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM icono_portrait_assets")[0].n, 1)

  const rebuild = await h.app.request(
    "/api/iconoplasm/admin/publication/republish",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ symbols: ["TP53"] }),
    },
    h.env,
  )
  assert.equal(rebuild.status, 503)
  assert.equal((await rebuild.json()).code, "D1_BATCH_SHARE_SPENT")
})

test("the usage route reports what the shedding sees, and an unread meter as null", async () => {
  const read = async (h, token = TOKEN) => {
    const response = await h.app.request(
      "/api/iconoplasm/admin/d1-usage",
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      h.env,
    )
    return { status: response.status, body: response.ok ? await response.json() : null }
  }
  const h = harness({ usage: async () => ({ rows_read: 1_234_567, rows_written: 85_000 }) })
  assert.equal((await read(h, null)).status, 401)
  const { status, body } = await read(h)
  assert.equal(status, 200)
  // The sample doesn't say where the meter's knowledge ends, so every batch
  // minute of the day counts as unseen; there are none yet.
  assert.deepEqual(body.meters, {
    rows_read: {
      used: 1_234_567,
      unseen_batch: 0,
      projected: 1_234_567,
      wall: 5_000_000,
      batch_limit: 4_250_000,
    },
    rows_written: {
      used: 85_000,
      unseen_batch: 0,
      projected: 85_000,
      wall: 100_000,
      batch_limit: 85_000,
    },
  })
  assert.match(body.reset_at, /T00:00:0\d\.\d{3}Z$/)
  assert.deepEqual(body.prices, { portrait: BATCH_PRICES.portrait })
  assert.equal(h.legacyCalls.length, 0)

  const blind = await read(
    harness({
      usage: async () => {
        throw new Error("COST_ACCOUNT_USAGE_UNAVAILABLE")
      },
    }),
  )
  assert.equal(blind.body.ok, false)
  assert.equal(blind.body.meters.rows_written.used, null)
})

test("a usage meter that can't be read stops a batch registration, not a reader's", async () => {
  const h = harness({
    usage: async () => {
      throw new Error("COST_ACCOUNT_USAGE_UNAVAILABLE")
    },
  })
  const body = { created_by: "drain:local", portraits: [portrait("TP53", "a")] }
  const batch = await h.register(body)
  assert.equal(batch.status, 503)
  assert.equal(batch.body.code, "D1_METER_UNAVAILABLE")
  const reader = await h.register({ ...body, criticality: "critical" })
  assert.equal(reader.status, 200, JSON.stringify(reader.body))
})

// B-1067: the legacy gateway's admin and workstation routes are let in by their
// entry in batch-route-prices.js, through the real app and the real admission
// table. Failure modes written before the gate:
// 1. a priced route runs past the 85% stop because only Hono's routes are gated;
// 2. a per-item price ignores the body, so a 500-item ingest pays for one;
// 3. reading the body for its price leaves the handler an empty body;
// 4. an anonymous caller's request is priced (spending batch work's share) or its
//    body is read before its route turns it away;
// 5. the owner's own action, or a reader's route, is refused at 85%;
// 6. an unreadable meter lets batch work through.
test("legacy admin routes are let in by their price, read the body once, and never price an anonymous caller", async () => {
  const items = (n) =>
    Array.from({ length: n }, (_, i) => ({ symbol: "TP53", asset_sha256: sha(String(i % 10)) }))
  const ingest = (h, n) =>
    h.app.request(
      "/api/iconoplasm/admin/ingest",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ items: items(n) }),
      },
      h.env,
    )
  // 84,000 written: one portrait (60) fits under the 85,000 stop, 20 (1,200) don't.
  const near = harness({ usage: async () => ({ rows_read: 0, rows_written: 84_000 }) })
  const one = await ingest(near, 1)
  assert.equal(one.status, 299)
  assert.deepEqual(
    JSON.parse(near.legacyBodies[0]).items,
    items(1),
    "the handler reads the same body",
  )
  const twenty = await ingest(near, 20)
  assert.equal(twenty.status, 503)
  const refusal = await twenty.json()
  assert.equal(refusal.code, "D1_BATCH_SHARE_SPENT")
  assert.ok(Number(twenty.headers.get("Retry-After")) > 0)
  assert.equal(near.legacyCalls.length, 1, "the refused ingest never reached its handler")

  // The owner's own publish and a reader's page run at 99%.
  const full = harness({ usage: async () => ({ rows_read: 0, rows_written: 99_000 }) })
  const publish = await full.app.request(
    "/api/iconoplasm/admin/publish",
    { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` }, body: "{}" },
    full.env,
  )
  assert.equal(publish.status, 299)
  assert.equal((await full.app.request("/api/iconoplasm/genes/TP53", {}, full.env)).status, 299)

  // An anonymous caller reaches its handler (which turns it away) unpriced, its body untouched.
  let priced = 0
  const anonymous = harness({
    admin: false,
    usage: async () => {
      priced++
      return { rows_read: 0, rows_written: 99_000 }
    },
  })
  assert.equal((await ingest(anonymous, 20)).status, 299)
  assert.equal(priced, 0)
  assert.equal(JSON.parse(anonymous.legacyBodies[0]).items.length, 20)
  assert.equal(
    anonymous.rows("SELECT COUNT(*) AS n FROM icono_batch_admissions")[0].n,
    0,
    "nothing admitted",
  )

  // A meter that can't be read stops the batch route, not the owner's own action.
  const blind = harness({
    usage: async () => {
      throw new Error("COST_ACCOUNT_USAGE_UNAVAILABLE")
    },
  })
  const blindIngest = await ingest(blind, 1)
  assert.equal(blindIngest.status, 503)
  assert.equal((await blindIngest.json()).code, "D1_METER_UNAVAILABLE")
  const blindPublish = await blind.app.request(
    "/api/iconoplasm/admin/publish",
    { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` }, body: "{}" },
    blind.env,
  )
  assert.equal(blindPublish.status, 299)
})

test("expected D1 backoff 503s stay quiet in Sentry while broken-meter 503 and 500 still report", async () => {
  const sendWithSentry = async (app, env, path, init = {}) => {
    const envelopes = []
    const pending = []
    const ctx = { waitUntil: (promise) => pending.push(promise) }
    const req = new Request(`https://iconoplasm.brinedew.bio${path}`, init)
    const response = await withErrorReporting(
      { ...env, SENTRY_DSN: "https://publickey@o1.ingest.us.sentry.io/42" },
      ctx,
      req,
      "internal",
      () => app.fetch(req, env, ctx),
      {
        fetcher: async (_url, options) => {
          envelopes.push(String(options?.body || ""))
          return new Response(null, { status: 200 })
        },
      },
    )
    await Promise.all(pending)
    return { response, envelopes }
  }

  // 1. Cloudflare's own daily D1 read/write wall (503) is expected backoff: 0 Sentry alerts.
  const hWall = harness()
  const walledApp = createIconoplasmApp({
    isAdmin: async () => true,
    accountUsage: async () => ({ rows_read: 0, rows_written: 0 }),
    legacy: async () => {
      throw new Error("D1_ERROR: Exceeded D1's free tier daily row read limit")
    },
    publishGene: async () => null,
  })
  const wallRes = await sendWithSentry(walledApp, hWall.env, "/api/iconoplasm/admin/factory-recipe")
  assert.equal(wallRes.response.status, 503)
  assert.equal(wallRes.envelopes.length, 0)

  // 2. Our 85% batch-share stop (D1_BATCH_SHARE_SPENT, 503) is expected backoff: 0 Sentry alerts.
  const hFull = harness({ usage: async () => ({ rows_read: 0, rows_written: 90_000 }) })
  const fullRes = await sendWithSentry(
    hFull.app,
    hFull.env,
    "/api/iconoplasm/admin/publication/republish",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ symbols: ["TP53"] }),
    },
  )
  assert.equal(fullRes.response.status, 503)
  assert.equal((await fullRes.response.json()).code, "D1_BATCH_SHARE_SPENT")
  assert.equal(fullRes.envelopes.length, 0)

  // 3. An unreadable D1 usage meter (D1_METER_UNAVAILABLE, 503) is a real fault: 1 Sentry alert.
  const hBlind = harness({
    usage: async () => {
      throw new Error("COST_ACCOUNT_USAGE_UNAVAILABLE")
    },
  })
  const blindRes = await sendWithSentry(
    hBlind.app,
    hBlind.env,
    "/api/iconoplasm/admin/publication/republish",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ symbols: ["TP53"] }),
    },
  )
  assert.equal(blindRes.response.status, 503)
  assert.equal((await blindRes.response.json()).code, "D1_METER_UNAVAILABLE")
  assert.equal(blindRes.envelopes.length, 1)

  // 4. An unexpected 500 still reports to Sentry.
  const hBoom = harness()
  const boomApp = createIconoplasmApp({
    isAdmin: async () => true,
    accountUsage: async () => ({ rows_read: 0, rows_written: 0 }),
    legacy: async () => new Response(JSON.stringify({ error: "boom" }), { status: 500 }),
    publishGene: async () => null,
  })
  const boomRes = await sendWithSentry(boomApp, hBoom.env, "/api/iconoplasm/admin/factory-recipe")
  assert.equal(boomRes.response.status, 500)
  assert.equal(boomRes.envelopes.length, 1)
})

test("comfyui-edit portraits stage as edit_pending and never leak onto gene objects before approval", async () => {
  const h = harness()
  const editPortrait = (symbol, char, visionId = "comfyui-edit:qwen-image-2.1-turbo") =>
    portrait(symbol, char, {
      vision_id: visionId,
      emulsion_id: null,
      workflow_id: "D",
      prompt_version: "11",
    })

  // 1. Registering a lone free edit stages it privately without publishing the gene,
  // emitting candidate_added, or dirtying vision rollups.
  const lone = await h.register({
    created_by: "drain:local",
    portraits: [editPortrait("TP53", "e", " COMFYUI-EDIT:qwen-image-2.1-turbo ")],
  })
  assert.equal(lone.status, 200, JSON.stringify(lone.body))
  assert.equal(lone.body.ok, true)
  assert.equal(lone.body.added, 1)
  assert.deepEqual(lone.body.genes, [
    { symbol: "TP53", ok: true, winner_asset_sha256: null, staged_edit: true },
  ])
  assert.deepEqual(
    {
      ...h.rows(
        "SELECT status, autopick_eligible FROM icono_portrait_assets WHERE gene_symbol = 'TP53' AND asset_sha256 = ?",
        sha("e"),
      )[0],
    },
    { status: "edit_pending", autopick_eligible: 0 },
  )
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM icono_publish_events")[0].n, 0)
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM icono_vision_rollup_dirty")[0].n, 0)
  assert.equal(h.geneObjects.size, 0, "a lone staged edit must not rebuild the gene object")

  // 2. Re-registering the staged edit writes nothing and still does not publish it.
  h.db.database.exec("DELETE FROM portrait_writes")
  const retry = await h.register({
    created_by: "drain:local",
    portraits: [editPortrait("TP53", "e", " COMFYUI-EDIT:qwen-image-2.1-turbo ")],
  })
  assert.equal(retry.status, 200)
  assert.equal(retry.body.added, 0)
  assert.equal(h.rows("SELECT COUNT(*) AS n FROM portrait_writes")[0].n, 0)
  assert.equal(h.geneObjects.size, 0)
  assert.deepEqual(retry.body.genes, [
    { symbol: "TP53", ok: true, winner_asset_sha256: null, staged_edit: true },
  ])

  // 3. Registering a staged edit alongside a normal portrait publishes only the normal portrait.
  const mixed = await h.register({
    created_by: "drain:local",
    portraits: [editPortrait("TP53", "f"), portrait("TP53", "1")],
  })
  assert.equal(mixed.status, 200, JSON.stringify(mixed.body))
  assert.equal(mixed.body.ok, true)
  const tp53Object = h.geneObjects.get("genes/v3/TP53.json")
  assert.ok(tp53Object, "the normal portrait triggers a gene object rebuild")
  assert.equal(tp53Object.portrait.asset_sha256, sha("1"))
  assert.deepEqual(
    tp53Object.portrait_candidates.map((candidate) => candidate.asset_sha256),
    [sha("1")],
  )
  assert.deepEqual(
    h
      .rows("SELECT to_asset_sha256 FROM icono_publish_events WHERE action = 'candidate_added'")
      .map((row) => row.to_asset_sha256),
    [sha("1")],
  )
  assert.deepEqual(
    h.rows("SELECT vision_id FROM icono_vision_rollup_dirty").map((row) => row.vision_id),
    ["anima-v1-23013"],
  )

  // 4. Once an edit is approved by the user's Publish action, re-registering keeps it approved.
  h.db.database
    .prepare(
      "UPDATE icono_portrait_assets SET status = 'approved', autopick_eligible = 1 WHERE gene_symbol = 'TP53' AND asset_sha256 = ?",
    )
    .run(sha("e"))
  h.geneObjects.clear()
  const afterApprove = await h.register({
    created_by: "drain:local",
    portraits: [editPortrait("TP53", "e", " COMFYUI-EDIT:qwen-image-2.1-turbo ")],
  })
  assert.equal(afterApprove.status, 200)
  assert.deepEqual(
    {
      ...h.rows(
        "SELECT status, autopick_eligible FROM icono_portrait_assets WHERE gene_symbol = 'TP53' AND asset_sha256 = ?",
        sha("e"),
      )[0],
    },
    { status: "approved", autopick_eligible: 1 },
  )
  assert.ok(h.geneObjects.has("genes/v3/TP53.json"))
  assert.ok(
    h.geneObjects
      .get("genes/v3/TP53.json")
      .portrait_candidates.some((candidate) => candidate.asset_sha256 === sha("e")),
  )
})
