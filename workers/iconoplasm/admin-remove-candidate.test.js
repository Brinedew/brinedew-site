import assert from "node:assert/strict"
import test from "node:test"

import worker from "../the-only-allowed-internal-stateful-worker-runtime-do-not-duplicate.js"
import { iconoplasmDatabase } from "../test-helpers/account-erasure-fixture.js"
import { fakeBunnyStorage } from "../test-helpers/fake-bunny-storage.js"

// B-1323: deleting a candidate portrait through POST /api/iconoplasm/admin/remove-candidate
// (and purging a legacy candidate through POST /api/iconoplasm/admin/purge-legacy) against
// the real Worker, Hono router, Bunny storage adapter, and real SQLite schema with all
// production migrations and PRAGMA foreign_keys = ON.
//
// Failure modes written before the code:
// 1. Deleting a reader-requested candidate that has an icono_portrait_generation_provenance
//    receipt fails with FOREIGN KEY constraint failed while factory-batch deletes pass.
// 2. Deleting the currently published candidate leaves icono_publish_state pointing at a
//    deleted sha or leaves the gene unpublished even when an eligible replacement exists.
// 3. A D1 failure during delete commits partial rows (especially icono_local_removal_requests,
//    which tells the workstation to delete the local image while claiming "Nothing changed").
// 4. A Bunny storage DELETE failure turns a committed D1 delete into HTTP 500 or skips
//    auto-promotion and stable gene object republication.
// 5. Purging a legacy candidate with a provenance receipt fails the same foreign key check.
// 6. An unhandled error caught by the legacy monolith reaches Sentry as an empty HTTP 500
//    without exception details or stack trace.

const ADMIN_TOKEN = "admin-token-0000000000000000000000000001"
const hex = (char) => char.repeat(64)

function seedGene(db, symbol = "DSG4") {
  db.database
    .prepare("INSERT INTO icono_gene_catalog (gene_symbol, full_name) VALUES (?, ?)")
    .run(symbol, `${symbol} test gene`)
}

function seedCandidate(
  db,
  {
    symbol = "DSG4",
    assetSha,
    visionId = "anima-v1-2769",
    emulsionId = "D11-2769",
    candidateImageId = 82991,
    isLegacy = 0,
    withProvenance = false,
  },
) {
  const prefix = assetSha.slice(0, 2)
  db.database
    .prepare(
      `INSERT INTO icono_portrait_assets (
         gene_symbol, asset_sha256, r2_key_full, r2_key_medium, r2_key_thumb,
         width, height, status, autopick_eligible, is_legacy, vision_id,
         emulsion_id, candidate_image_id
       ) VALUES (?, ?, ?, ?, ?, 768, 1024, 'draft', 1, ?, ?, ?, ?)`,
    )
    .run(
      symbol,
      assetSha,
      `portraits/v1/${prefix}/${assetSha}/full.webp`,
      `portraits/v1/${prefix}/${assetSha}/medium.webp`,
      `portraits/v1/${prefix}/${assetSha}/small.webp`,
      isLegacy,
      visionId,
      emulsionId,
      candidateImageId,
    )

  if (withProvenance) {
    db.database
      .prepare(
        `INSERT INTO icono_portrait_generation_provenance (
           generation_request_id, generation_attempt_id, gene_symbol, asset_sha256,
           source_gene_id, source_manifestation_id, source_manifestation_revision_id,
           source_manifestation_body_sha256, source_canonical_selection_id,
           source_canonical_head_version, source_gene_revision, source_snapshot_sha256,
           provider_id, model_id, prompt_sha256, generation_config_sha256
         ) VALUES (?, ?, ?, ?, 'gene_1', 'line_1', 'rev_1', ?, 'sel_1', 1, 1, ?,
                   'comfy', 'anima', ?, ?)`,
      )
      .run(
        `req_${assetSha.slice(0, 12)}`,
        `att_${assetSha.slice(0, 12)}`,
        symbol,
        assetSha,
        hex("3"),
        hex("4"),
        hex("1"),
        hex("2"),
      )
  }
}

function seedVoteAndSupervote(db, { symbol = "DSG4", assetSha, userId = "voter_1" }) {
  db.database
    .prepare(
      `INSERT INTO icono_image_votes (gene_symbol, asset_sha256, candidate_ref, user_id, vote_value)
       VALUES (?, ?, ?, ?, 1)`,
    )
    .run(symbol, assetSha, `a:${symbol}|${assetSha}`, userId)
  db.database
    .prepare(
      `INSERT INTO icono_vote_asset_summary (
         gene_symbol, asset_sha256, candidate_ref, upvotes, downvotes, score, vote_count
       ) VALUES (?, ?, ?, 1, 0, 1, 1)`,
    )
    .run(symbol, assetSha, `a:${symbol}|${assetSha}`)
  db.database
    .prepare(
      `INSERT INTO icono_caretaker_assignments (
         caretaker_assignment_id, gene_symbol, account_id, status,
         terms_accepted_at, relinquish_policy, invited_by_account_id, started_at,
         supervote_asset_sha256, supervote_direction, supervote_version
       ) VALUES ('assign_1', ?, 'acct_1', 'active', CURRENT_TIMESTAMP, 'retain',
                 'acct_1', CURRENT_TIMESTAMP, ?, 1, 1)`,
    )
    .run(symbol, assetSha)
}

function setupHarness(t) {
  const db = iconoplasmDatabase()
  t.after(() => db.database.close())
  const bunny = fakeBunnyStorage(t)
  const env = {
    ICONOPLASM_DB: db,
    ICONOPLASM_ADMIN_TOKEN: ADMIN_TOKEN,
    ICONOPLASM_PORTRAIT_STORAGE_RETRY_BASE_MS: "0",
    ...bunny.env,
  }

  const callAdmin = (path, body, extraEnv = {}) =>
    worker.fetch(
      new Request(`https://iconoplasm.brinedew.bio${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      { ...env, ...extraEnv },
      { waitUntil() {} },
    )

  return { db, bunny, env, callAdmin }
}

test("1 & 2: removing a reader-requested current candidate deletes provenance, clears supervote, promotes replacement, and republishes", async (t) => {
  const h = setupHarness(t)
  const requestedSha = hex("a")
  const fallbackSha = hex("b")
  seedGene(h.db, "DSG4")
  seedCandidate(h.db, {
    symbol: "DSG4",
    assetSha: requestedSha,
    visionId: "anima-v1-2769",
    emulsionId: "D11-2769",
    candidateImageId: 82991,
    withProvenance: true,
  })
  seedCandidate(h.db, {
    symbol: "DSG4",
    assetSha: fallbackSha,
    visionId: "anima-v1-25054",
    emulsionId: "0-25054",
    candidateImageId: 34587,
    withProvenance: false,
  })
  h.db.database
    .prepare("INSERT INTO icono_publish_state (gene_symbol, current_asset_sha256) VALUES (?, ?)")
    .run("DSG4", requestedSha)
  seedVoteAndSupervote(h.db, { symbol: "DSG4", assetSha: requestedSha })

  for (const rendition of ["full", "medium", "small"]) {
    h.bunny.objects.set(
      `portraits/v1/${requestedSha.slice(0, 2)}/${requestedSha}/${rendition}.webp`,
      new Uint8Array([1, 2, 3]),
    )
  }

  const response = await h.callAdmin("/api/iconoplasm/admin/remove-candidate", {
    symbol: "DSG4",
    asset_sha256: requestedSha,
    candidate_image_id: 82991,
  })
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.unpublished_current, true)
  assert.equal(payload.deleted_r2_keys, 3)
  assert.equal(payload.republished, true)
  assert.equal(payload.auto_promote?.to_asset_sha256, fallbackSha)

  assert.equal(
    h.db.database
      .prepare("SELECT COUNT(*) AS n FROM icono_portrait_assets WHERE asset_sha256 = ?")
      .get(requestedSha).n,
    0,
  )
  assert.equal(
    h.db.database
      .prepare(
        "SELECT COUNT(*) AS n FROM icono_portrait_generation_provenance WHERE asset_sha256 = ?",
      )
      .get(requestedSha).n,
    0,
  )
  assert.equal(
    h.db.database
      .prepare("SELECT COUNT(*) AS n FROM icono_image_votes WHERE asset_sha256 = ?")
      .get(requestedSha).n,
    0,
  )
  assert.equal(
    h.db.database
      .prepare(
        "SELECT supervote_asset_sha256 FROM icono_caretaker_assignments WHERE gene_symbol = 'DSG4'",
      )
      .get().supervote_asset_sha256,
    null,
  )
  assert.equal(
    h.db.database
      .prepare("SELECT current_asset_sha256 FROM icono_publish_state WHERE gene_symbol = 'DSG4'")
      .get().current_asset_sha256,
    fallbackSha,
  )
  assert.equal(
    h.db.database
      .prepare(
        "SELECT COUNT(*) AS n FROM icono_local_removal_requests WHERE gene_symbol = 'DSG4' AND asset_sha256 = ?",
      )
      .get(requestedSha).n,
    1,
  )

  const stableBytes = h.bunny.objects.get("genes/v3/DSG4.json")
  assert.ok(stableBytes, "genes/v3/DSG4.json must be republished")
  const stable = JSON.parse(new TextDecoder().decode(stableBytes))
  assert.equal(stable.portrait?.asset_sha256, fallbackSha)
  assert.deepEqual(
    stable.portrait_candidates.map((c) => c.asset_sha256),
    [fallbackSha],
  )
})

test("3: D1 delete failure rolls back the entire batch and leaves no local-removal request behind", async (t) => {
  const h = setupHarness(t)
  const targetSha = hex("c")
  seedGene(h.db, "DSG4")
  seedCandidate(h.db, {
    symbol: "DSG4",
    assetSha: targetSha,
    withProvenance: true,
  })
  h.db.database
    .prepare("INSERT INTO icono_publish_state (gene_symbol, current_asset_sha256) VALUES (?, ?)")
    .run("DSG4", targetSha)
  seedVoteAndSupervote(h.db, { symbol: "DSG4", assetSha: targetSha })

  h.db.database.exec(`
    CREATE TEMP TRIGGER abort_portrait_delete
    BEFORE DELETE ON icono_portrait_assets
    BEGIN
      SELECT RAISE(ABORT, 'synthetic_delete_failure');
    END;
  `)

  const originalFetch = globalThis.fetch
  const sentryEnvelopes = []
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/envelope/")) {
      sentryEnvelopes.push(String(init?.body || ""))
      return new Response(null, { status: 200 })
    }
    return originalFetch(url, init)
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const pending = []
  await assert.rejects(
    () =>
      worker.fetch(
        new Request("https://iconoplasm.brinedew.bio/api/iconoplasm/admin/remove-candidate", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${ADMIN_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ symbol: "DSG4", asset_sha256: targetSha }),
        }),
        { ...h.env, SENTRY_DSN: "https://publickey@o1.ingest.us.sentry.io/42" },
        { waitUntil: (promise) => pending.push(promise) },
      ),
    /synthetic_delete_failure/,
  )
  await Promise.all(pending)

  assert.equal(sentryEnvelopes.length, 1)
  assert.match(sentryEnvelopes[0], /synthetic_delete_failure/)
  assert.equal(
    h.db.database.prepare("SELECT COUNT(*) AS n FROM icono_local_removal_requests").get().n,
    0,
    "failed delete must never queue a local deletion on the workstation",
  )
  assert.equal(h.db.database.prepare("SELECT COUNT(*) AS n FROM icono_portrait_assets").get().n, 1)
  assert.equal(
    h.db.database.prepare("SELECT COUNT(*) AS n FROM icono_portrait_generation_provenance").get().n,
    1,
  )
  assert.equal(h.db.database.prepare("SELECT COUNT(*) AS n FROM icono_image_votes").get().n, 1)
  assert.equal(
    h.db.database
      .prepare("SELECT current_asset_sha256 FROM icono_publish_state WHERE gene_symbol = 'DSG4'")
      .get().current_asset_sha256,
    targetSha,
  )
  assert.equal(
    h.db.database
      .prepare(
        "SELECT supervote_asset_sha256 FROM icono_caretaker_assignments WHERE gene_symbol = 'DSG4'",
      )
      .get().supervote_asset_sha256,
    targetSha,
  )
})

test("4: Bunny storage DELETE errors after D1 commit do not fail the request or block republication", async (t) => {
  const h = setupHarness(t)
  const targetSha = hex("d")
  const fallbackSha = hex("e")
  seedGene(h.db, "RHEB")
  seedCandidate(h.db, { symbol: "RHEB", assetSha: targetSha, withProvenance: true })
  seedCandidate(h.db, { symbol: "RHEB", assetSha: fallbackSha, withProvenance: false })
  h.db.database
    .prepare("INSERT INTO icono_publish_state (gene_symbol, current_asset_sha256) VALUES (?, ?)")
    .run("RHEB", targetSha)

  const bunnyFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    if (String(init.method || "GET").toUpperCase() === "DELETE") {
      return new Response("upstream timeout", { status: 500 })
    }
    return bunnyFetch(url, init)
  }

  const response = await h.callAdmin("/api/iconoplasm/admin/remove-candidate", {
    symbol: "RHEB",
    asset_sha256: targetSha,
  })
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.deleted_r2_keys, 0)
  assert.equal(payload.republished, true)
  assert.equal(payload.auto_promote?.to_asset_sha256, fallbackSha)
  assert.ok(h.bunny.objects.get("genes/v3/RHEB.json"))
})

test("5: /purge-legacy removes provenance receipts cleanly without hitting the foreign key wall", async (t) => {
  const h = setupHarness(t)
  const legacySha = hex("f")
  seedGene(h.db, "CTCF")
  seedCandidate(h.db, {
    symbol: "CTCF",
    assetSha: legacySha,
    isLegacy: 1,
    withProvenance: true,
  })

  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url) === "https://api.cloudflare.com/client/v4/graphql") {
      return Response.json({
        data: {
          viewer: {
            accounts: [
              {
                workersInvocationsAdaptive: [],
                d1AnalyticsAdaptiveGroups: [],
                recent: [],
              },
            ],
          },
        },
      })
    }
    return prevFetch(url, init)
  }
  t.after(() => {
    globalThis.fetch = prevFetch
  })

  const response = await h.callAdmin(
    "/api/iconoplasm/admin/purge-legacy",
    {
      symbol: "CTCF",
      asset_sha256: legacySha,
      reason: "legacy cleanup",
    },
    {
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
      CLOUDFLARE_BUDGET_ANALYTICS_TOKEN: "test-token",
    },
  )
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(
    h.db.database
      .prepare("SELECT COUNT(*) AS n FROM icono_portrait_assets WHERE asset_sha256 = ?")
      .get(legacySha).n,
    0,
  )
  assert.equal(
    h.db.database
      .prepare(
        "SELECT COUNT(*) AS n FROM icono_portrait_generation_provenance WHERE asset_sha256 = ?",
      )
      .get(legacySha).n,
    0,
  )
})

test("6: caught 500s inside the legacy monolith report full exception and stacktrace to Sentry", async (t) => {
  const h = setupHarness(t)
  const originalFetch = globalThis.fetch
  const sentryEnvelopes = []
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/envelope/")) {
      sentryEnvelopes.push(String(init?.body || ""))
      return new Response(null, { status: 200 })
    }
    return originalFetch(url, init)
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const failingDb = {
    prepare() {
      throw new Error("D1_ERROR: synthetic legacy monolith failure")
    },
  }
  const pending = []
  const response = await worker.fetch(
    new Request("https://iconoplasm.brinedew.bio/api/iconoplasm/admin/reject", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ADMIN_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ symbol: "DSG4", asset_sha256: hex("a") }),
    }),
    {
      ...h.env,
      ICONOPLASM_DB: failingDb,
      SENTRY_DSN: "https://publickey@o1.ingest.us.sentry.io/42",
    },
    { waitUntil: (promise) => pending.push(promise) },
  )
  assert.equal(response.status, 500)
  await Promise.all(pending)
  assert.equal(sentryEnvelopes.length, 1)
  const event = JSON.parse(sentryEnvelopes[0].split("\n")[2])
  assert.match(event.exception?.values?.[0]?.value || "", /synthetic legacy monolith failure/)
  assert.ok(
    event.exception?.values?.[0]?.stacktrace?.frames?.[0]?.function,
    "Sentry event must include stacktrace frames instead of an empty HTTP 500",
  )
})
