import assert from "node:assert/strict"
import test from "node:test"
import { DatabaseSync } from "node:sqlite"
import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { migrationStatements } from "./test-helpers/migration-sql-statements.js"
import {
  STYLE_CARDS_SQL,
  attachStylePublishedPortraits,
  styleCardBlots,
} from "./iconoplasm/style-published-portraits.js"

const MIGRATIONS = new URL("../migrations-iconoplasm/", import.meta.url)
const MIGRATION = "0144_style_cards.sql"
// 0145 gives each card picture its placeholder (a ThumbHash) and refreshes the
// card that shows a portrait whose placeholder arrives late.
const PLACEHOLDER_MIGRATION = "0145_portrait_placeholders.sql"
const require = createRequire(import.meta.url)

// The production schema just before 0144, with every trigger it carries.
function schemaBefore0144() {
  const db = new DatabaseSync(":memory:")
  for (const name of readdirSync(MIGRATIONS)
    .filter((n) => n.endsWith(".sql") && parseInt(n) < 144)
    .sort())
    db.exec(readFileSync(new URL(name, MIGRATIONS), "utf8"))
  return db
    .prepare(
      "SELECT sql, type FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, rowid",
    )
    .all()
}

// What every card must equal: the style's whole set of blots, and its four
// most upvoted with their placeholders, worked out from scratch the way the
// worker did before 0144.
async function truth(db) {
  const rows = (
    await db
      .prepare(
        `SELECT m.style_slot, m.gene_symbol, m.asset_sha256, COALESCE(v.upvotes, 0) AS upvotes,
           a.placeholder
         FROM icono_style_published_portraits m
         LEFT JOIN icono_vote_asset_summary v
           ON v.gene_symbol = m.gene_symbol AND v.asset_sha256 = m.asset_sha256
         LEFT JOIN icono_portrait_assets a
           ON a.gene_symbol = m.gene_symbol AND a.asset_sha256 = m.asset_sha256`,
      )
      .all()
  ).results
  const bySlot = new Map()
  for (const row of rows) {
    if (!bySlot.has(row.style_slot)) bySlot.set(row.style_slot, [])
    bySlot.get(row.style_slot).push(row)
  }
  const cards = new Map()
  for (const [slot, blots] of bySlot) {
    const shown = [...blots]
      .sort(
        (a, b) =>
          b.upvotes - a.upvotes ||
          (a.asset_sha256 < b.asset_sha256 ? -1 : a.asset_sha256 > b.asset_sha256 ? 1 : 0),
      )
      .slice(0, 4)
      .map(({ gene_symbol, asset_sha256, upvotes, placeholder }) => ({
        gene_symbol,
        asset_sha256,
        upvotes,
        placeholder: placeholder || null,
      }))
    cards.set(slot, { count: blots.length, shown })
  }
  return cards
}

// A style that lost its last blot keeps a card of count 0, which reads the
// same as no card.
async function assertCards(db, label, { ignoreVotes = false } = {}) {
  const expected = await truth(db)
  const stored = (
    await db.prepare("SELECT style_slot, blot_count, portraits_json FROM icono_style_cards").all()
  ).results
  const seen = new Set()
  for (const row of stored) {
    const card = styleCardBlots(row)
    const want = expected.get(row.style_slot) || { count: 0, shown: [] }
    seen.add(row.style_slot)
    assert.equal(card.count, want.count, `${label}: style ${row.style_slot} count`)
    if (ignoreVotes) continue
    assert.deepEqual(card.shown, want.shown, `${label}: style ${row.style_slot} pictures`)
  }
  for (const slot of expected.keys())
    assert.ok(seen.has(slot), `${label}: style ${slot} has no card`)
}

const sha = (n) => `printf('%064x', ${n})`

// A gene's other drawing, looked up first: a caretaker's switch names the
// asset it picks, so the switch's receipt must not include finding it.
let secondDrawing

function priceOf(results) {
  return results.reduce(
    (sum, result) => ({
      rows_read: sum.rows_read + (result.meta.rows_read || 0),
      rows_written: sum.rows_written + (result.meta.rows_written || 0),
    }),
    { rows_read: 0, rows_written: 0 },
  )
}

test("stored style cards equal their blots through every write that moves a portrait, at a measured price", async () => {
  const { Miniflare, convertV4MiniflareOptions } = createRequire(
    require.resolve("wrangler/package.json"),
  )("miniflare")
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default {fetch(){return new Response('local')}}",
      compatibilityDate: "2026-08-01",
      d1Databases: ["DB"],
    }),
  )
  try {
    const db = await runtime.getD1Database("DB")
    const definitions = schemaBefore0144()
    const structure = definitions.filter((x) => x.type !== "trigger")
    for (let i = 0; i < structure.length; i += 20)
      await db.batch(structure.slice(i, i + 20).map((x) => db.prepare(x.sql)))
    const triggers = definitions.filter((x) => x.type === "trigger")
    for (let i = 0; i < triggers.length; i += 20)
      await db.batch(triggers.slice(i, i + 20).map((x) => db.prepare(x.sql)))

    // Production's shape (2026-10-26 copy): 19,380 published portraits in
    // 13,084 styles, at most 42 blots in one style, 59,023 vote summaries.
    // Two drawings per gene, so a gene's other drawing is a real switch
    // target, and style 777 holds 42 blots, the largest style's size.
    await db
      .prepare(
        `WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<19340)
         INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id)
         SELECT 'G'||x, printf('%064x', x), 'full', 'thumb',
           CASE WHEN x <= 5 THEN NULL
                WHEN x % 9 = 0 THEN 'C9-' || (x % 13000 + 1)
                WHEN x % 97 = 0 THEN '0-' || (x % 13000 + 1) || '-e'
                ELSE '0-' || (x % 13000 + 1) END
         FROM n`,
      )
      .run()
    await db
      .prepare(
        `WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<40)
         INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id)
         SELECT 'BIG'||x, printf('%064x', 700000 + x), 'full', 'thumb', '0-777' FROM n`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id)
         SELECT gene_symbol, printf('%064x', 100000 + rowid), 'full', 'thumb', 'A9-255'
         FROM icono_portrait_assets`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_publish_state(gene_symbol, current_asset_sha256)
         SELECT gene_symbol, asset_sha256 FROM icono_portrait_assets WHERE rowid <= 19380`,
      )
      .run()
    // Three vote summaries per published portrait's gene, as on production.
    await db
      .prepare(
        `INSERT INTO icono_vote_asset_summary(gene_symbol, asset_sha256, candidate_ref, upvotes)
         SELECT gene_symbol, asset_sha256, 'c' || rowid, abs(random()) % 9
         FROM icono_portrait_assets`,
      )
      .run()
    await db
      .prepare(
        `UPDATE icono_vote_asset_summary SET upvotes = 0 WHERE gene_symbol = 'BIG40' AND asset_sha256 = ${sha(700040)}`,
      )
      .run()

    secondDrawing = async (gene) =>
      (
        await db
          .prepare(
            "SELECT asset_sha256 FROM icono_portrait_assets WHERE gene_symbol = ? AND emulsion_id = 'A9-255'",
          )
          .bind(gene)
          .first()
      ).asset_sha256

    // The same caretaker switch on production's schema before 0144, so the
    // test can say exactly what 0144's triggers add to it.
    const switchBefore = await db
      .prepare("UPDATE icono_publish_state SET current_asset_sha256 = ? WHERE gene_symbol = ?")
      .bind(await secondDrawing("G3000"), "G3000")
      .run()

    const applied = await db.batch(
      migrationStatements(MIGRATIONS, MIGRATION).map((sql) => db.prepare(sql)),
    )
    const price = priceOf(applied)
    const placeholderMigration = priceOf(
      await db.batch(
        migrationStatements(MIGRATIONS, PLACEHOLDER_MIGRATION).map((sql) => db.prepare(sql)),
      ),
    )
    await assertCards(db, "backfill")
    const blots = await db
      .prepare(
        "SELECT COUNT(*) n, COUNT(DISTINCT style_slot) styles FROM icono_style_published_portraits",
      )
      .first()
    const largest = await db
      .prepare(
        "SELECT MAX(n) n FROM (SELECT COUNT(*) n FROM icono_style_published_portraits WHERE style_slot <> 255 GROUP BY style_slot)",
      )
      .first()
    assert.equal(largest.n, 42)
    // The plan's prediction (cloudflare/operation-cost-migration-plan.json)
    // must cover what D1 measures here; the deploy admits it at twice that.
    const plan = JSON.parse(
      readFileSync(new URL("../cloudflare/operation-cost-migration-plan.json", import.meta.url)),
    )
    const prediction = plan.migrations[`iconoplasm/${MIGRATION}`]?.prediction
    if (prediction) {
      assert.ok(price.rows_read <= prediction.rows_read, `backfill read ${price.rows_read}`)
      assert.ok(
        price.rows_written <= prediction.rows_written,
        `backfill wrote ${price.rows_written}`,
      )
    }
    const placeholderPrediction = plan.migrations[`iconoplasm/${PLACEHOLDER_MIGRATION}`]?.prediction
    if (placeholderPrediction) {
      assert.ok(
        placeholderMigration.rows_read <= placeholderPrediction.rows_read,
        `0145 read ${placeholderMigration.rows_read}`,
      )
      assert.ok(
        placeholderMigration.rows_written <= placeholderPrediction.rows_written,
        `0145 wrote ${placeholderMigration.rows_written}`,
      )
    }

    // A caretaker picks another drawing: the gene leaves its style for 255.
    const switched = await db
      .prepare("UPDATE icono_publish_state SET current_asset_sha256 = ? WHERE gene_symbol = ?")
      .bind(await secondDrawing("G4000"), "G4000")
      .run()
    await assertCards(db, "publish switch")
    // The largest style loses a blot and gets it back.
    const bigLeaves = await db
      .prepare("UPDATE icono_publish_state SET current_asset_sha256 = ? WHERE gene_symbol = ?")
      .bind(await secondDrawing("BIG7"), "BIG7")
      .run()
    await assertCards(db, "largest style loses a blot")
    await db
      .prepare(
        `UPDATE icono_publish_state SET current_asset_sha256 = ${sha(700007)} WHERE gene_symbol = 'BIG7'`,
      )
      .run()
    await assertCards(db, "largest style gets it back")

    // A gene published for the first time, one whose publish row goes, one
    // whose portrait is cleared, and a style emptied to nothing.
    await db
      .prepare(
        `INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id) VALUES ('NEW1', ${sha(900001)}, 'f', 't', 'H9-31261')`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_publish_state(gene_symbol, current_asset_sha256) VALUES ('NEW1', ${sha(900001)})`,
      )
      .run()
    await assertCards(db, "first publish, a new style")
    await db.prepare("DELETE FROM icono_publish_state WHERE gene_symbol = 'G4001'").run()
    await assertCards(db, "publish row deleted")
    await db
      .prepare(
        "UPDATE icono_publish_state SET current_asset_sha256 = '' WHERE gene_symbol = 'G4002'",
      )
      .run()
    await assertCards(db, "portrait cleared")
    await db.prepare("DELETE FROM icono_publish_state WHERE gene_symbol = 'NEW1'").run()
    await assertCards(db, "a style emptied")
    assert.equal(
      (
        await db
          .prepare("SELECT blot_count FROM icono_style_cards WHERE style_slot = 31261")
          .first()
      ).blot_count,
      (await truth(db)).get(31261)?.count || 0,
    )

    // The publish row can land before the asset row it names, and an account
    // erasure or an upsert can rewrite a published asset's code.
    await db
      .prepare(
        `INSERT INTO icono_publish_state(gene_symbol, current_asset_sha256) VALUES ('NEW2', ${sha(900002)})`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id) VALUES ('NEW2', ${sha(900002)}, 'f', 't', '0-777')`,
      )
      .run()
    await assertCards(db, "asset after publish")
    await db
      .prepare(
        `UPDATE icono_portrait_assets SET emulsion_id = '0-1' WHERE gene_symbol = 'BIG9' AND asset_sha256 = ${sha(700009)}`,
      )
      .run()
    await assertCards(db, "erasure rewrites the code")
    await db
      .prepare(
        `DELETE FROM icono_portrait_assets WHERE gene_symbol = 'BIG10' AND asset_sha256 = ${sha(700010)}`,
      )
      .run()
    await assertCards(db, "published asset deleted")
    // A drawing nobody publishes touches no card.
    const cardsBefore = await db
      .prepare("SELECT * FROM icono_style_cards WHERE style_slot = 777")
      .first()
    await db
      .prepare(
        `INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id) VALUES ('G6000', ${sha(900003)}, 'f', 't', '0-777')`,
      )
      .run()
    assert.deepEqual(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 777").first(),
      cardsBefore,
    )

    // Votes alone leave cards as they were (0144 says why): the count holds,
    // the pictures keep their old ranking until the style next changes.
    await db
      .prepare(
        `UPDATE icono_vote_asset_summary SET upvotes = 1000 WHERE gene_symbol = 'BIG40' AND asset_sha256 = ${sha(700040)}`,
      )
      .run()
    await assertCards(db, "after a vote", { ignoreVotes: true })
    const beforeChange = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 777").first(),
    )
    assert.notEqual(beforeChange.shown[0].gene_symbol, "BIG40", "a vote alone re-ranks nothing")
    await db
      .prepare("UPDATE icono_publish_state SET current_asset_sha256 = ? WHERE gene_symbol = ?")
      .bind(await secondDrawing("BIG11"), "BIG11")
      .run()
    await assertCards(db, "the style's next change takes the votes in")
    const afterChange = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 777").first(),
    )
    assert.equal(afterChange.shown[0].gene_symbol, "BIG40")

    // A placeholder that arrives after its portrait refreshes the card that
    // shows it, for one card row; one for a portrait no card shows writes
    // only the asset row.
    const shownOn777 = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 777").first(),
    ).shown[0]
    const late = await db
      .prepare(
        "UPDATE icono_portrait_assets SET placeholder = 'k0cNHYKZiHeIeHiId3h3h4eH' WHERE gene_symbol = ? AND asset_sha256 = ?",
      )
      .bind(shownOn777.gene_symbol, shownOn777.asset_sha256)
      .run()
    await assertCards(db, "a late placeholder")
    assert.equal(
      styleCardBlots(
        await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 777").first(),
      ).shown.find((p) => p.asset_sha256 === shownOn777.asset_sha256).placeholder,
      "k0cNHYKZiHeIeHiId3h3h4eH",
    )
    assert.equal(late.meta.rows_written, 2, `a late placeholder wrote ${late.meta.rows_written}`)
    const unseen = await db
      .prepare(
        `UPDATE icono_portrait_assets SET placeholder = 'k0cNHYKZiHeIeHiId3h3h4eH' WHERE gene_symbol = 'G6000' AND asset_sha256 = ${sha(900003)}`,
      )
      .run()
    assert.equal(unseen.meta.rows_written, 1, "a drawing no card shows writes only itself")

    // The worker's attach: one card per style number, a style with no blots
    // gets none, and the pictures carry their portrait URLs.
    const cards = await attachStylePublishedPortraits(
      db,
      [
        { emulsion_family_id: "0-777" },
        { emulsion_family_id: "C9-777" },
        { emulsion_family_id: "0-31261" },
        { emulsion_family_id: "0-99999" },
      ],
      (asset, rendition) => `https://portraits.test/${asset}/${rendition}.webp`,
    )
    assert.equal(cards.length, 3, "a style shows once")
    assert.equal(cards[0].canonical_count, (await truth(db)).get(777).count)
    assert.equal(cards[0].preview_assets.length, 4)
    assert.equal(cards[0].preview_assets[0].gene_symbol, "BIG40")
    assert.equal(cards[0].preview_assets[0].is_current, true)
    assert.ok(
      cards[0].preview_assets[0].medium_url.endsWith(`${(700040).toString(16)}/medium.webp`),
    )
    assert.ok(cards[0].preview_assets[0].small_url.endsWith(`${(700040).toString(16)}/small.webp`))
    assert.equal(cards[1].canonical_count, 0)
    assert.deepEqual(cards[1].preview_assets, [])
    assert.equal(cards[2].canonical_count, 0)

    // The picker job's read for its 120 styles and a reader's 26 favourites:
    // one json_each value and one card per style, whatever the styles' size.
    const slots = [777, ...Array.from({ length: 119 }, (_, i) => i * 109 + 1)]
    const page = await db.prepare(STYLE_CARDS_SQL).bind(JSON.stringify(slots)).all()
    assert.ok(page.meta.rows_read <= 2 * slots.length, `page read ${page.meta.rows_read} rows`)
    const favorites = await db
      .prepare(STYLE_CARDS_SQL)
      .bind(JSON.stringify(slots.slice(0, 26)))
      .all()
    assert.ok(favorites.meta.rows_read <= 52, `favourites read ${favorites.meta.rows_read} rows`)

    // 0144 adds the two cards a switch touches (the style it leaves and the
    // style it joins), and reads at most about two rows per blot of each.
    assert.equal(
      switched.meta.rows_written - switchBefore.meta.rows_written,
      2,
      `switch wrote ${switched.meta.rows_written}, ${switchBefore.meta.rows_written} before 0144`,
    )

    console.log(
      "style cards receipts",
      JSON.stringify({
        migration: price,
        placeholderMigration,
        latePlaceholder: late.meta,
        blots,
        switch: [switchBefore.meta, switched.meta],
        bigLeaves: bigLeaves.meta,
        page: page.meta,
        favorites: favorites.meta,
      }),
    )
  } finally {
    await runtime.dispose()
  }
})

test("0154 excludes edited canonical portraits from style card thumbnails without falling back to drafts", async () => {
  const { Miniflare, convertV4MiniflareOptions } = createRequire(
    require.resolve("wrangler/package.json"),
  )("miniflare")
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default {fetch(){return new Response('local')}}",
      compatibilityDate: "2026-08-01",
      d1Databases: ["DB"],
    }),
  )
  try {
    const db = await runtime.getD1Database("DB")
    const pre0154 = new DatabaseSync(":memory:")
    for (const name of readdirSync(MIGRATIONS)
      .filter((n) => n.endsWith(".sql") && parseInt(n) < 154)
      .sort())
      pre0154.exec(readFileSync(new URL(name, MIGRATIONS), "utf8"))
    const definitions = pre0154
      .prepare(
        "SELECT sql, type FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, rowid",
      )
      .all()
    const structure = definitions.filter((x) => x.type !== "trigger")
    for (let i = 0; i < structure.length; i += 20)
      await db.batch(structure.slice(i, i + 20).map((x) => db.prepare(x.sql)))
    const triggers = definitions.filter((x) => x.type === "trigger")
    for (let i = 0; i < triggers.length; i += 20)
      await db.batch(triggers.slice(i, i + 20).map((x) => db.prepare(x.sql)))

    // Style 18: one unedited canonical portrait (G1), one edited via `-e` +
    // `image-edit:` (G2) with higher votes, one edited via `-e` only (G3).
    // Style 222: only an edited canonical portrait (G4), plus an unedited
    // non-canonical draft (G5) in the same style.
    await db
      .prepare(
        `INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id, vision_id)
         VALUES
           ('G1', ${sha(1)}, 'f', 't', '0-18', 'anima-v1-18'),
           ('G2', ${sha(2)}, 'f', 't', '0-18-e', 'image-edit:job-2'),
           ('G3', ${sha(3)}, 'f', 't', '0-18-E', 'anima-v1-18'),
           ('G4', ${sha(4)}, 'f', 't', '0-222-e', 'image-edit:job-4'),
           ('G5', ${sha(5)}, 'f', 't', '0-222', 'anima-v1-222'),
           ('G6', ${sha(6)}, 'f', 't', 'A9-18', 'anima-v2-18')`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_vote_asset_summary(gene_symbol, asset_sha256, candidate_ref, upvotes)
         VALUES
           ('G1', ${sha(1)}, 'c1', 1),
           ('G2', ${sha(2)}, 'c2', 50),
           ('G3', ${sha(3)}, 'c3', 40),
           ('G4', ${sha(4)}, 'c4', 99),
           ('G5', ${sha(5)}, 'c5', 80)`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_publish_state(gene_symbol, current_asset_sha256)
         VALUES
           ('G1', ${sha(1)}),
           ('G2', ${sha(2)}),
           ('G3', ${sha(3)}),
           ('G4', ${sha(4)})`,
      )
      .run()

    // Before 0154, edited portraits appeared in portraits_json.
    const before18 = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 18").first(),
    )
    assert.equal(before18.shown.length, 3)

    // Apply 0154 and verify backfill + cost plan bounds.
    const migration0154 = priceOf(
      await db.batch(
        migrationStatements(MIGRATIONS, "0154_style_cards_exclude_edited.sql").map((sql) =>
          db.prepare(sql),
        ),
      ),
    )
    const plan = JSON.parse(
      readFileSync(new URL("../cloudflare/operation-cost-migration-plan.json", import.meta.url)),
    )
    const prediction = plan.migrations["iconoplasm/0154_style_cards_exclude_edited.sql"]?.prediction
    if (prediction) {
      assert.ok(
        migration0154.rows_read <= prediction.rows_read,
        `0154 read ${migration0154.rows_read}`,
      )
      assert.ok(
        migration0154.rows_written <= prediction.rows_written,
        `0154 wrote ${migration0154.rows_written}`,
      )
    }

    const card18 = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 18").first(),
    )
    assert.equal(card18.count, 3, "blot_count still counts edited canonical portraits")
    assert.deepEqual(
      card18.shown.map((p) => p.gene_symbol),
      ["G1"],
    )

    const card222 = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 222").first(),
    )
    assert.equal(card222.count, 1)
    assert.deepEqual(card222.shown, [], "edited-only style shows no thumbnail and no draft")

    // Trigger paths: INSERT unedited canonical, UPDATE to edited, placeholder
    // update on edited vs unedited, DELETE canonical.
    await db
      .prepare(
        `INSERT INTO icono_publish_state(gene_symbol, current_asset_sha256) VALUES ('G6', ${sha(6)})`,
      )
      .run()
    let updated18 = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 18").first(),
    )
    assert.equal(updated18.count, 4)
    assert.deepEqual(updated18.shown.map((p) => p.gene_symbol).sort(), ["G1", "G6"])

    // Inserting a new edited canonical portrait on style 222 leaves thumbnails empty.
    await db
      .prepare(
        `INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id, vision_id)
         VALUES ('G7', ${sha(7)}, 'f', 't', 'A9-222', 'image-edit:job-7')`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_publish_state(gene_symbol, current_asset_sha256) VALUES ('G7', ${sha(7)})`,
      )
      .run()
    const afterInsert222 = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 222").first(),
    )
    assert.equal(afterInsert222.count, 2)
    assert.deepEqual(afterInsert222.shown, [])

    // Switching G6 to an edited portrait removes G6 from style 18 thumbnails.
    await db
      .prepare(
        `INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id, vision_id)
         VALUES ('G6', ${sha(60)}, 'f', 't', '0-18-e', 'image-edit:job-60')`,
      )
      .run()
    await db
      .prepare(
        `UPDATE icono_publish_state SET current_asset_sha256 = ${sha(60)} WHERE gene_symbol = 'G6'`,
      )
      .run()
    updated18 = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 18").first(),
    )
    assert.equal(updated18.count, 4)
    assert.deepEqual(
      updated18.shown.map((p) => p.gene_symbol),
      ["G1"],
    )

    // Placeholder updates on unedited vs edited portraits keep exclusion intact.
    await db
      .prepare(
        `UPDATE icono_portrait_assets SET placeholder = 'k0cNHYKZiHeIeHiId3h3h4eH' WHERE gene_symbol = 'G1' AND asset_sha256 = ${sha(1)}`,
      )
      .run()
    await db
      .prepare(
        `UPDATE icono_portrait_assets SET placeholder = 'k0cNHYKZiHeIeHiId3h3h4eH' WHERE gene_symbol = 'G2' AND asset_sha256 = ${sha(2)}`,
      )
      .run()
    updated18 = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 18").first(),
    )
    assert.deepEqual(
      updated18.shown.map((p) => p.gene_symbol),
      ["G1"],
    )
    assert.equal(updated18.shown[0].placeholder, "k0cNHYKZiHeIeHiId3h3h4eH")

    // Deleting G1 leaves style 18 with only edited canonical portraits -> empty thumbnails.
    await db.prepare("DELETE FROM icono_publish_state WHERE gene_symbol = 'G1'").run()
    updated18 = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 18").first(),
    )
    assert.equal(updated18.count, 3)
    assert.deepEqual(updated18.shown, [])

    const cards = await attachStylePublishedPortraits(
      db,
      [{ emulsion_family_id: "0-18" }, { emulsion_family_id: "0-222" }],
      (asset, rendition) => `https://portraits.test/${asset}/${rendition}.webp`,
    )
    assert.equal(cards[0].canonical_count, 3)
    assert.deepEqual(cards[0].preview_assets, [])
    assert.equal(cards[1].canonical_count, 2)
    assert.deepEqual(cards[1].preview_assets, [])
  } finally {
    await runtime.dispose()
  }
})

test("0158 excludes comfyui-edit canonical portraits even without a -e emulsion suffix", async () => {
  const { Miniflare, convertV4MiniflareOptions } = createRequire(
    require.resolve("wrangler/package.json"),
  )("miniflare")
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default {fetch(){return new Response('local')}}",
      compatibilityDate: "2026-08-01",
      d1Databases: ["DB"],
    }),
  )
  try {
    const db = await runtime.getD1Database("DB")
    const pre0158 = new DatabaseSync(":memory:")
    for (const name of readdirSync(MIGRATIONS)
      .filter((n) => n.endsWith(".sql") && parseInt(n) < 158)
      .sort())
      pre0158.exec(readFileSync(new URL(name, MIGRATIONS), "utf8"))
    const definitions = pre0158
      .prepare(
        "SELECT sql, type FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, rowid",
      )
      .all()
    const structure = definitions.filter((x) => x.type !== "trigger")
    for (let i = 0; i < structure.length; i += 20)
      await db.batch(structure.slice(i, i + 20).map((x) => db.prepare(x.sql)))
    const triggers = definitions.filter((x) => x.type === "trigger")
    for (let i = 0; i < triggers.length; i += 20)
      await db.batch(triggers.slice(i, i + 20).map((x) => db.prepare(x.sql)))

    await db
      .prepare(
        `INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id, vision_id)
         VALUES
           ('G1', ${sha(1)}, 'f', 't', '0-18', 'anima-v1-18'),
           ('G2', ${sha(2)}, 'f', 't', 'D11-18', 'comfyui-edit:qwen-image-2.1-turbo')`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_vote_asset_summary(gene_symbol, asset_sha256, candidate_ref, upvotes)
         VALUES ('G1', ${sha(1)}, 'c1', 1), ('G2', ${sha(2)}, 'c2', 50)`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_publish_state(gene_symbol, current_asset_sha256)
         VALUES ('G1', ${sha(1)}), ('G2', ${sha(2)})`,
      )
      .run()

    // Before 0158, the suffix-less comfyui-edit: portrait leaked into portraits_json.
    const before = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 18").first(),
    )
    assert.equal(before.shown.length, 2)

    const migration0158 = priceOf(
      await db.batch(
        migrationStatements(MIGRATIONS, "0158_style_cards_exclude_comfyui_edit.sql").map((sql) =>
          db.prepare(sql),
        ),
      ),
    )
    const plan = JSON.parse(
      readFileSync(new URL("../cloudflare/operation-cost-migration-plan.json", import.meta.url)),
    )
    const prediction =
      plan.migrations["iconoplasm/0158_style_cards_exclude_comfyui_edit.sql"]?.prediction
    if (prediction) {
      assert.ok(
        migration0158.rows_read <= prediction.rows_read,
        `0158 read ${migration0158.rows_read}`,
      )
      assert.ok(
        migration0158.rows_written <= prediction.rows_written,
        `0158 wrote ${migration0158.rows_written}`,
      )
    }

    const after = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 18").first(),
    )
    assert.equal(after.count, 2, "blot_count still counts edited canonical portraits")
    assert.deepEqual(
      after.shown.map((p) => p.gene_symbol),
      ["G1"],
    )

    // Trigger path: inserting a new suffix-less comfyui-edit: canonical portrait stays excluded.
    await db
      .prepare(
        `INSERT INTO icono_portrait_assets(gene_symbol, asset_sha256, r2_key_full, r2_key_thumb, emulsion_id, vision_id)
         VALUES ('G3', ${sha(3)}, 'f', 't', 'D11-18', 'COMFYUI-EDIT:flux-3-klein')`,
      )
      .run()
    await db
      .prepare(
        `INSERT INTO icono_publish_state(gene_symbol, current_asset_sha256) VALUES ('G3', ${sha(3)})`,
      )
      .run()
    const afterInsert = styleCardBlots(
      await db.prepare("SELECT * FROM icono_style_cards WHERE style_slot = 18").first(),
    )
    assert.equal(afterInsert.count, 3)
    assert.deepEqual(
      afterInsert.shown.map((p) => p.gene_symbol),
      ["G1"],
    )
  } finally {
    await runtime.dispose()
  }
})
