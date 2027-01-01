// B-1065 B2b: the gene page's caretaker role routes, through the real Hono app
// into the real main schema (every migration). Failure modes written before the
// code:
//  1. two people end up caring for one gene, or one person for two;
//  2. a retried claim makes a second role;
//  3. a switch or a new claim lands inside the cooldown, or a switch leaves the
//     old role open;
//  4. a caretaker who leaves keeps their supervote in the election, or a retry
//     of the leave runs the election twice;
//  5. an offer is accepted by someone else, or without the current terms;
//  6. a new caretaker is told about every old comment as unread;
//  7. a cross-site page claims a gene for a signed-in person.
import assert from "node:assert/strict"
import test from "node:test"

import { accountsDatabase, iconoplasmDatabase } from "../test-helpers/account-erasure-fixture.js"
import { createIconoplasmApp } from "./app.js"
import { caretakerTerms, CARETAKER_ENTITLEMENT_POLICY_VERSION } from "./caretaker-roles.js"

const ORIGIN = "https://iconoplasm.test"
// Noon UTC: twelve hours before Cloudflare's daily reset.
const NOW = "2026-10-04T12:00:00.000Z"
const ALICE = "account_role_alice_01"
const BOB = "account_role_bob_0002"

function harness(t, { env: extra = {} } = {}) {
  // A second harness in the same test shares the first one's clock.
  try {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(NOW) })
  } catch {}
  const db = iconoplasmDatabase()
  t.after(() => db.database.close())
  const text = db.database.prepare(
    `INSERT INTO icono_gene_texts (gene_symbol, gene_id, text_id, version, text_sha256)
     VALUES (?, ?, ?, 1, ?)`,
  )
  for (const symbol of ["MFNG", "WEE1", "TP53"])
    text.run(symbol, `gene_${symbol.toLowerCase()}`, `text_${symbol.toLowerCase()}`, "0".repeat(64))
  const settled = []
  const env = {
    ICONOPLASM_DB: db,
    ...extra,
  }
  const app = createIconoplasmApp({
    isAdmin: async () => true,
    legacy: async () => new Response("legacy", { status: 299 }),
    publishGene: async () => ({}),
    refreshSummaries: async () => {},
    accountUsage: async () => ({ rows_read: 0, rows_written: 0 }),
    caretakerSession: async (request) => ({
      account_id: request.headers.get("x-test-account"),
      user_id: `discord_${request.headers.get("x-test-account")}`,
    }),
    settleGene: async (_env, _ctx, symbol) => settled.push(symbol),
  })
  const call = async (method, path, body, { as = ALICE, crossSite = false } = {}) => {
    const response = await app.request(
      `${ORIGIN}/api/iconoplasm/caretaker/genes/${path}`,
      {
        method,
        headers: {
          "x-test-account": as,
          ...(body
            ? {
                "content-type": "application/json",
                ...(crossSite
                  ? { origin: "https://elsewhere.test", "sec-fetch-site": "cross-site" }
                  : { origin: ORIGIN, "sec-fetch-site": "same-origin" }),
              }
            : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      },
      env,
    )
    return {
      status: response.status,
      headers: response.headers,
      body: await response.json().catch(() => null),
    }
  }
  const claim = (symbol, commandId, { as = ALICE, previous = null, crossSite } = {}) =>
    call(
      "POST",
      `${symbol}/claim`,
      {
        command_id: commandId,
        terms_accepted: true,
        terms_version_id: caretakerTerms().terms_version_id,
        entitlement_policy_version: CARETAKER_ENTITLEMENT_POLICY_VERSION,
        previous_assignment_id: previous,
      },
      { as, crossSite },
    )
  const roles = () =>
    db.database
      .prepare(
        `SELECT gene_symbol, account_id, status, end_reason, comments_read_through_id
           FROM icono_caretaker_assignments ORDER BY created_at, gene_symbol`,
      )
      .all()
      .map((row) => ({ ...row }))
  return { db, call, claim, roles, settled }
}

test("1, 2, 3, 6: one caretaker per gene and per person, a retry claims once, a switch waits out the cooldown", async (t) => {
  const h = harness(t)
  const comment = h.db.database.prepare(
    `INSERT INTO icono_gene_comments (gene_symbol, user_id, body) VALUES (?, 'reader', 'Hi.')`,
  )
  comment.run("MFNG")
  comment.run("MFNG")

  const offered = await h.call("GET", "MFNG/claim")
  assert.equal(offered.body.claim.available, true)
  assert.equal(offered.body.claim.mode, "claim")
  const first = await h.claim("MFNG", "claim_alice_mfng_0001")
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.equal(first.body.status, "active")
  const retry = await h.claim("MFNG", "claim_alice_mfng_0001")
  assert.equal(retry.body.replayed, true)
  assert.equal(retry.body.caretaker_assignment_id, first.body.caretaker_assignment_id)
  assert.equal(h.roles().length, 1, "a retry makes no second role")
  assert.equal(h.roles()[0].comments_read_through_id, 2, "old comments start out read")

  assert.equal(
    (await h.call("GET", "MFNG/claim", null, { as: BOB })).body.claim.reason,
    "gene_taken",
  )
  assert.equal((await h.claim("MFNG", "claim_bob_mfng_00001", { as: BOB })).status, 409)

  // Fifteen minutes (the default) from the last gene taken.
  const early = await h.call("GET", "WEE1/claim")
  assert.equal(early.body.claim.reason, "switch_cooldown")
  assert.equal(early.body.claim.available_at, "2026-10-04T12:15:00.000Z")
  const refused = await h.claim("WEE1", "claim_alice_wee1_0001", {
    previous: first.body.caretaker_assignment_id,
  })
  assert.equal(refused.status, 429)

  t.mock.timers.tick(16 * 60 * 1000)
  const later = await h.call("GET", "WEE1/claim")
  assert.equal(later.body.claim.mode, "switch")
  assert.equal(later.body.claim.switch_from.canonical_symbol, "MFNG")
  assert.equal(later.body.claim.switch_from.has_supervote, false)
  // The switch dialog pre-checks its terms box from this.
  assert.equal(
    later.body.claim.switch_from.terms_version_id,
    later.body.claim.terms.terms_version_id,
  )
  const stale = await h.claim("WEE1", "claim_alice_wee1_0002")
  assert.equal(stale.status, 409, "a page that does not name the role it leaves is refused")
  const switched = await h.claim("WEE1", "claim_alice_wee1_0003", {
    previous: first.body.caretaker_assignment_id,
  })
  assert.equal(switched.status, 200, JSON.stringify(switched.body))
  assert.deepEqual(
    h.roles().map((role) => [role.gene_symbol, role.status, role.end_reason]),
    [
      ["MFNG", "ended", "caretaker_switched_gene"],
      ["WEE1", "active", null],
    ],
  )
  assert.equal((await h.claim("MFNG", "claim_bob_mfng_00002", { as: BOB })).status, 200)
  // Each claim rewrites the gene page it puts a new caretaker on (and a switch
  // the page it left); a retried claim changes nothing.
  assert.deepEqual(h.settled, ["MFNG", "WEE1", "MFNG", "MFNG"])
})

test("4: leaving with a supervote takes it out of the election once", async (t) => {
  const h = harness(t)
  const claimed = await h.claim("MFNG", "claim_alice_mfng_0001")
  h.settled.length = 0
  h.db.database.exec(
    `UPDATE icono_caretaker_assignments
        SET supervote_asset_sha256 = '${"a".repeat(64)}', supervote_direction = 1,
            supervote_version = 1`,
  )
  // B-1104: the switch dialog lists the supervote among what ends.
  assert.equal((await h.call("GET", "WEE1/claim")).body.claim.switch_from.has_supervote, true)
  const path = `MFNG/assignments/${claimed.body.caretaker_assignment_id}/end`
  const left = await h.call("POST", path, { expected_assignment_version: 1 })
  assert.equal(left.status, 200, JSON.stringify(left.body))
  assert.equal(left.body.status, "ended")
  assert.deepEqual(h.settled, ["MFNG"])
  const retry = await h.call("POST", path, { expected_assignment_version: 1 })
  assert.equal(retry.body.replayed, true)
  assert.deepEqual(h.settled, ["MFNG"], "a retry runs no second election")
  assert.equal(
    (await h.call("POST", path, { expected_assignment_version: 1 }, { as: BOB })).status,
    404,
  )
  const row = h.db.database
    .prepare(`SELECT end_reason, relinquish_policy FROM icono_caretaker_assignments`)
    .get()
  assert.deepEqual({ ...row }, { end_reason: "caretaker_resigned", relinquish_policy: "retain" })
})

test("5, 6: an offer is answered only by its person, and accepted only under the current terms", async (t) => {
  const h = harness(t)
  const offer = h.db.database.prepare(
    `INSERT INTO icono_caretaker_assignments
       (caretaker_assignment_id, gene_symbol, account_id, status, invited_by_account_id)
     VALUES (?, ?, ?, 'pending_acceptance', 'account_role_admin_1')`,
  )
  offer.run("assignment_offer_alice", "TP53", ALICE)
  offer.run("assignment_offer_bob01", "WEE1", BOB)
  h.db.database
    .prepare(
      `INSERT INTO icono_gene_comments (gene_symbol, user_id, body) VALUES ('TP53', 'r', 'Hi.')`,
    )
    .run()
  const accept = "TP53/assignments/assignment_offer_alice/accept"
  const terms = {
    expected_assignment_version: 1,
    terms_accepted: true,
    terms_version_id: caretakerTerms().terms_version_id,
  }
  assert.equal((await h.call("POST", accept, terms, { as: BOB })).status, 404)
  const unconfirmed = await h.call("POST", accept, { ...terms, terms_accepted: false })
  assert.equal(unconfirmed.body.error.code, "TERMS_ACCEPTANCE_REQUIRED")
  const oldTerms = await h.call("POST", accept, { ...terms, terms_version_id: "terms_old" })
  assert.equal(oldTerms.body.error.code, "TERMS_VERSION_MISMATCH")
  const accepted = await h.call("POST", accept, terms)
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body))
  assert.equal(accepted.body.status, "active")
  const declined = await h.call(
    "POST",
    "WEE1/assignments/assignment_offer_bob01/decline",
    { expected_assignment_version: 1 },
    { as: BOB },
  )
  assert.equal(declined.body.status, "ended")
  assert.deepEqual(
    h
      .roles()
      .map((role) => [
        role.gene_symbol,
        role.status,
        role.end_reason,
        role.comments_read_through_id,
      ]),
    [
      ["TP53", "active", null, 1],
      ["WEE1", "ended", "caretaker_declined", 0],
    ],
  )
})

test("7: a cross-site page claims nothing", async (t) => {
  const h = harness(t)
  const response = await h.claim("MFNG", "claim_alice_mfng_0001", { crossSite: true })
  assert.equal(response.status, 403)
  assert.equal(h.roles().length, 0)
})

test("9: the emergency account-age gate keeps a new account from claiming, and is off by default", async (t) => {
  const accounts = await accountsDatabase()
  t.after(() => accounts.database.close())
  const newAccount = `acct_${"a".repeat(32)}`
  const createdAt = Date.parse(NOW) - 24 * 60 * 60 * 1000
  accounts.database
    .prepare(
      `INSERT INTO brinedew_accounts (account_id, status, created_at, updated_at)
       VALUES (?, 'active', ?, ?)`,
    )
    .run(newAccount, createdAt, createdAt)
  const kv = {
    map: new Map([
      ["iconoplasm:caretaker-account-age-gate:v1", JSON.stringify({ enabled: true, min_days: 7 })],
    ]),
    async get(key) {
      const raw = this.map.get(key)
      return raw == null ? null : JSON.parse(raw)
    },
    async put(key, value) {
      this.map.set(key, String(value))
    },
  }
  const h = harness(t, { env: { KV: kv, DB: accounts } })
  const availability = await h.call("GET", "MFNG/claim", null, { as: newAccount })
  assert.equal(availability.body.claim.available, false)
  assert.equal(availability.body.claim.reason, "account_too_new")
  assert.equal(
    availability.body.claim.available_at,
    new Date(createdAt + 7 * 24 * 60 * 60 * 1000).toISOString(),
  )
  const refused = await h.claim("MFNG", "claim_new_account_0001", { as: newAccount })
  assert.equal(refused.status, 403)
  assert.equal(refused.body.error.code, "CARETAKER_ACCOUNT_TOO_NEW")
  accounts.database
    .prepare("UPDATE brinedew_accounts SET created_at = ? WHERE account_id = ?")
    .run(Date.parse(NOW) - 8 * 24 * 60 * 60 * 1000, newAccount)
  const allowed = await h.claim("MFNG", "claim_new_account_0002", { as: newAccount })
  assert.equal(allowed.status, 200)
})
