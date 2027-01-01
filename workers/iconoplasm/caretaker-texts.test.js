import assert from "node:assert/strict"
import test from "node:test"

import { iconoplasmDatabase } from "../test-helpers/account-erasure-fixture.js"
import { createIconoplasmApp } from "./app.js"
import { withdrawCaretakerTextStatements } from "./caretaker-texts.js"
import { CARETAKER_SAVE_COOLDOWN_KV_KEY } from "./caretaker/caretaker-save-cooldown.js"
import { writeFactoryGeneText } from "./gene-text-write.js"
import { fakeBunnyStorage } from "../test-helpers/fake-bunny-storage.js"
import { readGeneText, withProse } from "../lib/iconoplasm-gene-text.js"

// B-1065 / B-1397: the caretaker panel's Tags routes, through the real Hono app
// into the real main schema (every migration). Failure modes written before the
// code:
// 1. a save lands in the wrong line, numbers its version wrongly, or a save does
//    not become the text new images are drawn from;
// 2. an autosave retried with the same command ID saves twice;
// 3. a save without Tags is accepted (it has nothing to draw from);
// 4. someone who never cared for the gene reads its panel, or a past caretaker
//    writes to it;
// 5. a cross-site form or a non-JSON body writes;
// 7. a save rebuilds the public gene object, or the dossier hands out prose,
//    the retired prose-only routes answer, or prose-only edits come back;
// 8. the panel loses the chosen Tags beyond History's first page, or the Tags
//    route hands out another gene's Tags;
// 9. ending a role with "withdraw" (admin) or erasing a "withdraw" account
//    leaves its plain versions in use;
// 10. (B-724) a candidate made from version 1 is shown as made from a later
//    version, a legacy image gets an invented source, the sources reach a
//    stranger, or the lookup reads another gene's pool;
// 11. History names a caretaker by their account, or two caretakers alike, or
//    a removed account by its old name;
// 13. (B-1160) a pause in typing stores a new version instead of updating the
//    working copy; a save overwrites tags a portrait was ordered or drawn from;
//    the first save on a new day (in the caretaker's time zone) overwrites
//    yesterday's look; "Edit from here" overwrites the look it replaces; or one
//    caretaker's save touches another's working copy.
// 16. (B-1397) a Tags save keeps the prose of its base version (factory text on
//    the first save, the role's newest version afterwards, the named based-on
//    version for "Edit from here") and its exact sha256, so generation
//    provenance keeps naming the same words.

const ORIGIN = "https://iconoplasm.test"
const CARETAKER = "account_caretaker_0001"
const OTHER = "account_caretaker_0002"
const STRANGER = "account_stranger_0003"
const NOW = "2026-10-11T08:00:00.000Z"
const FACTORY_PROSE = "The factory's MFNG."

function assignment(db, { id, accountId, status = "active" }) {
  const ended = status === "ended"
  db.raw
    .prepare(
      `INSERT INTO icono_caretaker_assignments
         (caretaker_assignment_id, gene_symbol, account_id, status, terms_accepted_at,
          relinquish_policy, invited_by_account_id, started_at, ended_at, end_reason, created_at)
       VALUES (?, 'MFNG', ?, ?, ?, 'retain', ?, ?, ?, ?, ?)`,
    )
    .run(id, accountId, status, NOW, accountId, NOW, ended ? NOW : null, ended ? "test" : null, NOW)
}

async function harness(t, { accounts = null, saveCooldownSeconds = 0 } = {}) {
  const db = iconoplasmDatabase()
  db.raw = db.database
  // Every statement the routes prepare, for the read-cost checks.
  db.statements = []
  const prepare = db.prepare.bind(db)
  db.prepare = (sql) => {
    db.statements.push(sql)
    return prepare(sql)
  }
  t.after(() => db.database.close())
  const published = []
  // The admin's save cooldown is a KV setting; the harness starts it at 0 so a
  // test that is not about the cooldown never waits.
  const kv = {
    map: new Map([
      [CARETAKER_SAVE_COOLDOWN_KV_KEY, JSON.stringify({ seconds: saveCooldownSeconds })],
    ]),
    async get(key) {
      const raw = this.map.get(key)
      return raw == null ? null : JSON.parse(raw)
    },
    async put(key, value) {
      this.map.set(key, String(value))
    },
  }
  const env = {
    ICONOPLASM_DB: db,
    KV: kv,
    ...(accounts ? { DB: accounts } : {}),
    ...fakeBunnyStorage(t).env,
  }
  const app = createIconoplasmApp({
    isAdmin: async () => true,
    legacy: async () => new Response("legacy", { status: 299 }),
    publishGene: async (_env, symbol) => {
      published.push(symbol)
      return {}
    },
    refreshSummaries: async () => {},
    accountUsage: async () => ({ rows_read: 0, rows_written: 0 }),
    caretakerSession: async (request) => ({ account_id: request.headers.get("x-test-account") }),
  })
  await writeFactoryGeneText(env, {
    symbol: "MFNG",
    text: FACTORY_PROSE,
    tags: "factory, tag",
    fields: { mood: ["calm"] },
  })
  assignment(db, { id: "assignment_old_0002", accountId: OTHER, status: "ended" })
  assignment(db, { id: "assignment_now_0001", accountId: CARETAKER })

  let commands = 0
  const call = async (method, suffix, body, { as = CARETAKER, headers = {} } = {}) => {
    const response = await app.request(
      `${ORIGIN}/api/iconoplasm/caretaker/genes/MFNG${suffix}`,
      {
        method,
        headers: {
          "x-test-account": as,
          ...(body
            ? {
                "content-type": "application/json",
                origin: ORIGIN,
                "sec-fetch-site": "same-origin",
              }
            : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      },
      env,
    )
    return { status: response.status, body: await response.json().catch(() => null) }
  }
  const save = (
    tags,
    {
      fields = { mood: ["warm"] },
      commandId = `cmd_${String(++commands).padStart(32, "0")}`,
      as,
      extra = {},
    } = {},
  ) =>
    call(
      "POST",
      "/saves",
      {
        ...(tags == null ? {} : { tags_text: tags }),
        fields_json: fields,
        command_id: commandId,
        ...extra,
      },
      { as },
    )
  const versions = () =>
    db.raw
      .prepare(
        `SELECT version_id, line_id, version, text, text_sha256, tags, withdrawn_at
           FROM icono_caretaker_text_versions ORDER BY created_at, line_id, version`,
      )
      .all()
  const chosen = async () => (await withProse(env, await readGeneText(db, "MFNG"))).text
  // Moves every saved version a day back, so the next save starts a new day.
  const nextDay = () =>
    db.raw.exec(
      `UPDATE icono_caretaker_text_versions
          SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '-1 day')`,
    )
  return { db, env, call, save, versions, chosen, published, nextDay, kv }
}

const hex = (character) => character.repeat(64)

test("1, 2, 3: saves number within one line, a retry saves once, and a save needs Tags", async (t) => {
  const h = await harness(t)
  const first = await h.save("a tag", { commandId: "cmd_retry_000000000000000000000001" })
  assert.equal(first.status, 200)
  assert.equal(await h.chosen(), FACTORY_PROSE)
  const retry = await h.save("a tag", { commandId: "cmd_retry_000000000000000000000001" })
  assert.equal(retry.status, 200)
  assert.equal(retry.body.replayed, true)
  assert.equal(retry.body.manifestation_revision_id, first.body.manifestation_revision_id)
  h.nextDay()
  await h.save("a tag, another")
  const rows = h.versions()
  assert.deepEqual(
    rows.map((row) => [row.version, row.text, row.tags]),
    [
      [1, FACTORY_PROSE, "a tag"],
      [2, FACTORY_PROSE, "a tag, another"],
    ],
  )
  assert.equal(new Set(rows.map((row) => row.line_id)).size, 1)
  const missingTags = await h.save(null)
  assert.equal(missingTags.status, 400)
  assert.equal(missingTags.body.error.code, "TAGS_REQUIRED")
  assert.equal(h.versions().length, 2)
})

test("4, 5: strangers see no panel, past caretakers cannot write, and cross-site writes are refused", async (t) => {
  const h = await harness(t)
  assert.deepEqual((await h.call("GET", "", null, { as: STRANGER })).body, { enabled: false })
  const past = await h.call("GET", "", null, { as: OTHER })
  assert.equal(past.body.enabled, true)
  assert.equal(past.body.viewer.can_edit, false)
  assert.equal((await h.save("a tag", { as: OTHER })).status, 404)
  assert.equal((await h.save("a tag", { as: STRANGER })).status, 404)
  const crossSite = await h.call(
    "POST",
    "/saves",
    { tags_text: "y", command_id: "cmd_cross_000000000000000000000001" },
    { headers: { "sec-fetch-site": "cross-site" } },
  )
  assert.equal(crossSite.status, 403)
  const notJson = await h.call(
    "POST",
    "/saves",
    { tags_text: "y", command_id: "cmd_plain_000000000000000000000001" },
    { headers: { "content-type": "text/plain" } },
  )
  assert.equal(notJson.status, 415)
  assert.equal(h.versions().length, 0)
})

test("7: a save never rebuilds the public gene object, and the dossier and retired routes carry no prose", async (t) => {
  const h = await harness(t)
  const first = await h.save("one")
  assert.equal(first.status, 200)
  assert.equal("public_text_changed" in first.body, false)
  assert.equal((await h.save("one, two")).status, 200)
  assert.deepEqual(h.published, [])
  const line = first.body.manifestation_id
  // B-1397: the prose-only save and the page-visibility switch are gone.
  const revisions = await h.call("POST", "/revisions", {
    command_id: "cmd_revisions_00000000000000000000001",
  })
  assert.notEqual(revisions.status, 200, "prose-only saves no longer exist")
  const shown = await h.call("POST", `/manifestations/${line}/page-visibility`, {
    visible: true,
    command_id: "cmd_visible_00000000000000000000001",
  })
  assert.notEqual(shown.status, 200)
  const dossier = await h.call("GET", "")
  assert.equal(dossier.status, 200)
  assert.equal("taggerizer_enabled" in dossier.body, false)
  assert.equal("public_page_visible" in dossier.body.head, false)
  const lines = [...dossier.body.manifestations, ...dossier.body.pinned_revisions]
  for (const entry of lines) {
    assert.equal("body" in entry, false, "no prose crosses the caretaker wire")
    assert.equal("public_page_visible" in entry, false)
  }
  for (const revision of dossier.body.pinned_revisions) {
    assert.equal("body" in revision, false)
  }
})

test("8: the panel keeps the chosen Tags beyond History's first page, and Tags stay per gene", async (t) => {
  const h = await harness(t)
  const chosenSave = await h.save("chosen tag", { fields: { mood: ["warm"] } })
  for (let index = 0; index < 22; index += 1) {
    h.nextDay()
    await h.save(`tag ${index}`, { fields: { mood: [`warm ${index}`] } })
  }
  const page = await h.call("GET", "")
  assert.equal(page.status, 200)
  const dossier = page.body
  assert.equal(dossier.history.total_count, 23)
  assert.ok(dossier.history.next_cursor)
  const lines = dossier.manifestations.map((line) => line.manifestation_id)
  assert.deepEqual(lines, ["factory", chosenSave.body.manifestation_id])
  assert.equal(dossier.manifestations[1].revisions.length, 20)
  const pinned = dossier.pinned_revisions
  // The newest look and the Original are pinned beside the History page.
  assert.equal(
    dossier.head.canonical_revision_id,
    dossier.manifestations[1].revisions[0].manifestation_revision_id,
  )
  assert.deepEqual(dossier.manifestations[1].revisions[0].fields, { mood: ["warm 21"] })
  assert.equal("body" in dossier.manifestations[1].revisions[0], false)
  const factoryView = pinned.find((revision) => revision.manifestation_id === "factory")
  assert.deepEqual(factoryView.fields, { mood: ["calm"] })
  assert.equal("body" in factoryView, false)
  assert.ok(pinned.some((revision) => revision.manifestation_id === "factory"))
  assert.equal(dossier.manifestations[1].author_label, "You")
  assert.equal(dossier.viewer.can_edit, true)
  // Saves in one test share milliseconds, so only the split is checked: every
  // version once, across the two pages. The first save sits on the older page.
  const older = await h.call(
    "GET",
    `?history_cursor=${encodeURIComponent(dossier.history.next_cursor)}`,
  )
  const olderRevisions = older.body.manifestations[1].revisions
  const chosenView = olderRevisions.find(
    (revision) => revision.manifestation_revision_id === chosenSave.body.manifestation_revision_id,
  )
  assert.ok(chosenView)
  assert.deepEqual(chosenView.fields, { mood: ["warm"] })
  assert.equal("body" in chosenView, false)
  const pages = [dossier, older.body].flatMap((body) =>
    body.manifestations[1].revisions.map((revision) => revision.revision_number),
  )
  assert.equal(older.body.history.next_cursor, null)
  assert.deepEqual(
    pages.sort((a, b) => a - b),
    Array.from({ length: 23 }, (_, index) => index + 1),
  )
  const tags = await h.call("GET", `/derivatives/${chosenSave.body.manifestation_revision_id}/body`)
  assert.deepEqual(tags.body.tags.fields_json, { mood: ["warm"] })
  assert.equal(tags.body.tags.tags_text, "chosen tag")
  const factoryTags = await h.call(
    "GET",
    `/derivatives/${dossier.manifestations[0].manifestation_head_revision_id}/body`,
  )
  assert.equal(factoryTags.body.tags.tags_text, "factory, tag")
  assert.equal(
    (
      await h.call("GET", `/derivatives/${chosenSave.body.manifestation_revision_id}/body`, null, {
        as: STRANGER,
      })
    ).status,
    403,
  )
})

test("9: a role's withdrawal takes all its versions out of use and the gene falls back", async (t) => {
  const h = await harness(t)
  await h.save("mine, chosen")
  assert.equal(await h.chosen(), FACTORY_PROSE)
  await h.db.batch(
    withdrawCaretakerTextStatements(h.db, {
      symbol: "MFNG",
      assignmentId: "assignment_now_0001",
      at: NOW,
    }),
  )
  assert.equal(await h.chosen(), FACTORY_PROSE)
  assert.ok(h.versions().every((row) => row.withdrawn_at === NOW))
})

// Seeded the way production writes them: the factory's register route leaves
// every Drain portrait's asset row legacy_unbound, and the request fulfilment
// writes the source into a receipt (persistPortraitGenerationReceipt). An
// earlier seed bound the asset row itself, which production never does, so
// this test passed while every live candidate showed no link.
function candidate(db, symbol, assetSha, sourceVersionId) {
  db.raw
    .prepare(
      `INSERT INTO icono_portrait_assets
         (gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, status)
       VALUES (?, ?, 'hero', 'thumb', 'draft')`,
    )
    .run(symbol, assetSha)
  if (sourceVersionId == null) return
  db.raw
    .prepare(
      `INSERT INTO icono_portrait_generation_provenance (
         generation_request_id, generation_attempt_id, gene_symbol, asset_sha256,
         source_gene_id, source_manifestation_id, source_manifestation_revision_id,
         source_manifestation_body_sha256, source_canonical_selection_id,
         source_canonical_head_version, source_gene_revision, source_snapshot_sha256,
         provider_id, model_id, prompt_sha256, generation_config_sha256
       ) VALUES (?, ?, ?, ?, 'gene_for_test', 'line_for_test', ?, ?, 'selection_for_test',
                 1, 1, ?, 'provider', 'model', ?, ?)`,
    )
    .run(
      `request_${assetSha.slice(0, 12)}`,
      `attempt_${assetSha.slice(0, 12)}`,
      symbol,
      assetSha,
      sourceVersionId,
      hex("3"),
      hex("4"),
      hex("1"),
      hex("2"),
    )
}

test("10: a candidate keeps pointing at the version that made it, for its caretaker only", async (t) => {
  const h = await harness(t)
  const first = await h.save("first")
  candidate(h.db, "MFNG", hex("a"), first.body.manifestation_revision_id)
  candidate(h.db, "MFNG", hex("c"), null)
  candidate(h.db, "OTHER1", hex("d"), "revision_belongs_to_another_gene")
  const second = await h.save("second, after another edit")
  assert.notEqual(second.body.manifestation_revision_id, first.body.manifestation_revision_id)
  candidate(h.db, "MFNG", hex("b"), second.body.manifestation_revision_id)

  h.db.statements.length = 0
  const dossier = (await h.call("GET", "")).body
  const sources = new Map(
    dossier.candidate_sources.map((entry) => [
      entry.asset_sha256,
      entry.source_manifestation_revision_id,
    ]),
  )
  assert.equal(sources.get(hex("a")), first.body.manifestation_revision_id, "still version 1")
  assert.equal(sources.get(hex("b")), second.body.manifestation_revision_id)
  assert.equal(sources.size, 2, "no invented source for a legacy image, none from another gene")
  const history = dossier.manifestations
    .flatMap((line) => line.revisions)
    .find((revision) => revision.manifestation_revision_id === first.body.manifestation_revision_id)
  assert.equal("body" in history, false)
  assert.deepEqual(history.fields, { mood: ["warm"] })
  const pool = h.db.statements.filter((sql) => /icono_portrait_generation_provenance/.test(sql))
  assert.equal(pool.length, 1, "one receipt read per panel")
  const plan = h.db.raw
    .prepare(`EXPLAIN QUERY PLAN ${pool[0]}`)
    .all("MFNG")
    .map((row) => row.detail)
    .join(" | ")
  assert.match(plan, /idx_icono_portrait_generation_provenance_gene/, `no table scan: ${plan}`)
  assert.match(pool[0], /WHERE gene_symbol = \?/)
  assert.doesNotMatch(pool[0], /upper\(|lower\(/i)

  h.db.statements.length = 0
  assert.deepEqual((await h.call("GET", "", null, { as: STRANGER })).body, { enabled: false })
  assert.equal(
    h.db.statements.filter((sql) => /icono_portrait_generation_provenance/.test(sql)).length,
    0,
    "a stranger's request never reads the receipts",
  )
})

test("11: History names each caretaker by a pseudonym of their own, and a removed account as removed", async (t) => {
  const accounts = iconoplasmDatabase()
  t.after(() => accounts.database.close())
  accounts.database.exec(
    `CREATE TABLE brinedew_accounts (account_id TEXT PRIMARY KEY, status TEXT NOT NULL)`,
  )
  accounts.database
    .prepare(`INSERT INTO brinedew_accounts VALUES (?, 'erased')`)
    .run("account_removed_0004")
  const h = await harness(t, { accounts })
  for (const [id, account] of [
    ["revision_other_0001", OTHER],
    ["revision_removed_0001", "account_removed_0004"],
  ])
    h.db.raw
      .prepare(
        `INSERT INTO icono_caretaker_text_versions
           (version_id, gene_symbol, line_id, version, account_id, caretaker_assignment_id,
            text, text_sha256, tags, created_at)
         VALUES (?, 'MFNG', ?, 1, ?, 'assignment_old_0002', 'Words.', ?, 'old tag', '2026-09-01T00:00:00.000Z')`,
      )
      .run(id, `line_${id}`, account, "0".repeat(64))
  await h.save("mine")
  const labels = Object.fromEntries(
    (await h.call("GET", "")).body.manifestations.map((line) => [
      line.manifestation_id,
      line.author_label,
    ]),
  )
  assert.match(labels.line_revision_other_0001, /^Caretaker [0-9A-F]{8}$/)
  assert.equal(labels.line_revision_removed_0001, "Removed account")
  assert.ok(Object.values(labels).includes("You"))
  // The same account keeps its pseudonym; another account gets another.
  const again = (await h.call("GET", "")).body.manifestations.find(
    (line) => line.manifestation_id === "line_revision_other_0001",
  )
  assert.equal(again.author_label, labels.line_revision_other_0001)
  assert.notEqual(labels.line_revision_other_0001, "Caretaker " + "0".repeat(8))
})

test("16: a Tags save inherits prose from its base version, and Edit from here uses the named older version", async (t) => {
  const h = await harness(t)
  const first = await h.save("one")
  assert.equal(first.status, 200)
  const firstRow = h.versions()[0]
  assert.equal(firstRow.text, FACTORY_PROSE)
  const enc = new TextEncoder()
  const digest = async (value) =>
    [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value)))]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")
  assert.equal(firstRow.text_sha256, await digest(FACTORY_PROSE))

  h.nextDay()
  const second = await h.save("one, two")
  assert.equal(second.status, 200)
  assert.notEqual(second.body.manifestation_revision_id, first.body.manifestation_revision_id)

  // Simulate archived caretaker prose from before B-1397 where the newer look
  // holds different words than version 1.
  const newer = "Newer caretaker prose."
  h.db.raw
    .prepare(
      `UPDATE icono_caretaker_text_versions SET text = ?, text_sha256 = ? WHERE version_id = ?`,
    )
    .run(newer, await digest(newer), second.body.manifestation_revision_id)

  // A plain new-day save continues the role's newest version prose.
  h.nextDay()
  const continued = await h.save("one, two, three")
  assert.equal(continued.status, 200)
  assert.equal(h.versions()[2].text, newer)
  assert.equal(h.versions()[2].text_sha256, await digest(newer))

  // "Edit from here" on version 1 inherits version 1's prose, not the newest's.
  h.nextDay()
  const restored = await h.save("one", {
    extra: { based_on_revision_id: first.body.manifestation_revision_id },
  })
  assert.equal(restored.status, 200)
  assert.notEqual(restored.body.manifestation_revision_id, first.body.manifestation_revision_id)
  assert.equal(h.versions()[3].text, FACTORY_PROSE)
  assert.equal(h.versions()[3].text_sha256, await digest(FACTORY_PROSE))
  assert.equal(await h.chosen(), FACTORY_PROSE)
})

test("16: a fresh caretaker's first Tags save inherits the factory prose from Bunny", async (t) => {
  const h = await harness(t)
  h.nextDay()
  const updated = "Updated factory MFNG prose."
  await writeFactoryGeneText(h.env, {
    symbol: "MFNG",
    text: updated,
    tags: "factory_new",
    fields: { mood: ["bright"] },
  })
  const saved = await h.save("caretaker one")
  assert.equal(saved.status, 200)
  assert.equal(h.versions()[0].text, updated)
  assert.equal(await h.chosen(), updated)
})

test("13: a day of editing is one working copy; an order, a new day or Edit from here keeps the look", async (t) => {
  const h = await harness(t)
  const first = await h.save("one")
  const typed = await h.save("one, two")
  assert.equal(typed.body.manifestation_revision_id, first.body.manifestation_revision_id)
  assert.deepEqual(
    h.versions().map((row) => [row.version, row.tags]),
    [[1, "one, two"]],
    "the pause overwrote the working copy",
  )

  // A portrait drawn from version 1 freezes it: the next save is version 2.
  candidate(h.db, "MFNG", hex("a"), first.body.manifestation_revision_id)
  const after = await h.save("one, two, three")
  assert.notEqual(after.body.manifestation_revision_id, first.body.manifestation_revision_id)
  await h.save("one, two, three, four")
  assert.deepEqual(
    h.versions().map((row) => [row.version, row.tags]),
    [
      [1, "one, two"],
      [2, "one, two, three, four"],
    ],
  )

  // The first save on a new day keeps yesterday's look.
  h.nextDay()
  const today = await h.save("four")
  assert.notEqual(today.body.manifestation_revision_id, after.body.manifestation_revision_id)
  assert.equal(h.versions().length, 3)

  // "Edit from here" on version 1 starts a new look and leaves today's alone.
  const restored = await h.save("one, two", {
    extra: { based_on_revision_id: first.body.manifestation_revision_id },
  })
  assert.equal(h.versions().length, 4)
  assert.equal(h.versions()[2].tags, "four")
  assert.equal(h.versions()[3].tags, "one, two")
  await h.save("one, two", {
    extra: { based_on_revision_id: restored.body.manifestation_revision_id },
  })
  assert.equal(h.versions().length, 4, "editing the restored look keeps overwriting it")

  // Another caretaker's save never touches this caretaker's working copy.
  h.db.raw
    .prepare(
      `UPDATE icono_caretaker_assignments SET status = 'ended', ended_at = ?, end_reason = 'test' WHERE account_id = ?`,
    )
    .run(NOW, CARETAKER)
  h.db.raw
    .prepare(
      `UPDATE icono_caretaker_assignments SET status = 'active', ended_at = NULL, end_reason = NULL
        WHERE account_id = ?`,
    )
    .run(OTHER)
  const handover = await h.save("five", { as: OTHER })
  assert.equal(handover.status, 200, JSON.stringify(handover.body))
  assert.equal(h.versions().length, 5)
  assert.equal(h.versions()[3].tags, "one, two")
})

test("13: the caretaker's own day counts, not UTC's", async (t) => {
  const h = await harness(t)
  // Saved at 23:30 UTC on the 10th, which is 06:30 on the 11th in Bangkok (+7).
  await h.save("late tag", { extra: { utc_offset_minutes: 420 } })
  h.db.raw.exec(`UPDATE icono_caretaker_text_versions SET created_at = '2026-10-10T23:30:00.000Z'`)
  const realNow = Date.now
  t.after(() => {
    Date.now = realNow
  })
  const RealDate = Date
  // 01:00 UTC on the 11th: a new day in UTC, the same morning in Bangkok.
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : ["2026-10-11T01:00:00.000Z"]))
    }
    static now() {
      return new RealDate("2026-10-11T01:00:00.000Z").getTime()
    }
  }
  t.after(() => {
    globalThis.Date = RealDate
  })
  await h.save("late tag, the next morning", { extra: { utc_offset_minutes: 420 } })
  assert.equal(h.versions().length, 1, "same day in Bangkok")
  await h.save("a UTC reader's day", { extra: { utc_offset_minutes: 0 } })
  assert.equal(h.versions().length, 2, "a new day in UTC")
})

test("14: a save inside the autosave cooldown is refused without losing the Tags, and a retry still answers", async (t) => {
  const h = await harness(t, { saveCooldownSeconds: 60 })
  const commandId = "cmd_cooldown_000000000000000000000001"
  const first = await h.save("version one", { commandId })
  assert.equal(first.status, 200)
  assert.equal(first.body.save_cooldown_seconds, 60)
  assert.ok(Date.parse(first.body.next_save_at) > Date.now(), "the panel is told when to save")
  const dossier = await h.call("GET", "")
  assert.equal(dossier.body.save_cooldown_seconds, 60)
  assert.equal(dossier.body.next_save_at, first.body.next_save_at)
  const replay = await h.save("version one", { commandId })
  assert.equal(replay.status, 200)
  assert.equal(replay.body.replayed, true, "a retried autosave is answered, not throttled")
  const refused = await h.save("version two", {
    commandId: "cmd_cooldown_000000000000000000000002",
  })
  assert.equal(refused.status, 429)
  assert.equal(refused.body.error.code, "CARETAKER_SAVE_COOLDOWN")
  assert.ok(refused.body.retry_after_seconds >= 1 && refused.body.retry_after_seconds <= 60)
  assert.equal(h.versions().length, 1, "a refused save writes no version")
  assert.equal(h.versions()[0].tags, "version one", "the refused Tags never landed")
  h.db.raw
    .prepare("UPDATE icono_caretaker_save_throttle SET last_save_at = ?")
    .run("2020-01-01T00:00:00.000Z")
  const later = await h.save("version two", {
    commandId: "cmd_cooldown_000000000000000000000002",
  })
  assert.equal(later.status, 200)
  assert.equal(h.versions()[0].tags, "version two", "the same working copy took the later save")
})

test("15: factory updates preserve active caretaker choice, signal the update, and do not stamp factory updated_at on caretaker saves", async (t) => {
  const h = await harness(t)
  const firstSave = await h.save("caretaker_one")
  assert.equal(firstSave.status, 200)
  h.db.raw
    .prepare(
      `UPDATE icono_caretaker_text_versions
          SET created_at = '2026-10-10T08:00:00.000Z'
        WHERE version_id = ?`,
    )
    .run(firstSave.body.manifestation_revision_id)

  const factoryUpdate = await writeFactoryGeneText(h.env, {
    symbol: "MFNG",
    text: "Updated factory MFNG with fantastical feature.",
    tags: "factory_new",
    fields: { mood: ["bright"] },
  })
  assert.equal(factoryUpdate.changed, true)
  assert.equal(factoryUpdate.caretaker_override_preserved, true)

  const afterFactory = await h.call("GET", "")
  assert.equal(afterFactory.status, 200)
  assert.equal(
    afterFactory.body.head.canonical_revision_id,
    firstSave.body.manifestation_revision_id,
  )
  assert.equal(afterFactory.body.head.origin, "caretaker")
  assert.equal(afterFactory.body.head.factory_updated_since_choice, true)
  assert.equal(await h.chosen(), FACTORY_PROSE, "the caretaker version keeps its exact prose")

  const factoryRowBefore = h.db.raw
    .prepare("SELECT updated_at FROM icono_gene_texts WHERE gene_symbol = 'MFNG'")
    .get()
  h.db.raw
    .prepare(
      "UPDATE icono_gene_texts SET updated_at = '2026-10-11 08:00:00' WHERE gene_symbol = 'MFNG'",
    )
    .run()
  const stableFactoryUpdatedAt = "2026-10-11 08:00:00"
  assert.ok(factoryRowBefore.updated_at)

  h.nextDay()
  const secondSave = await h.save("caretaker_two")
  assert.equal(secondSave.status, 200)
  assert.notEqual(
    secondSave.body.manifestation_revision_id,
    firstSave.body.manifestation_revision_id,
  )
  assert.equal(h.versions()[1].text, FACTORY_PROSE)

  const afterCaretakerSave = await h.call("GET", "")
  assert.equal(afterCaretakerSave.status, 200)
  assert.equal(
    afterCaretakerSave.body.head.canonical_revision_id,
    secondSave.body.manifestation_revision_id,
  )
  assert.equal(afterCaretakerSave.body.head.factory_updated_since_choice, false)
  const factoryRowAfter = h.db.raw
    .prepare("SELECT updated_at FROM icono_gene_texts WHERE gene_symbol = 'MFNG'")
    .get()
  assert.equal(factoryRowAfter.updated_at, stableFactoryUpdatedAt)
})
