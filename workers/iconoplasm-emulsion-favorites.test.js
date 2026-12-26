import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"

import {
  addFavoriteEmulsion,
  listFavoriteEmulsionRows,
  normalizeFavoriteEmulsionFamilyId,
  normalizeFavoritePortraitRef,
  removeFavoriteEmulsion,
} from "./iconoplasm-emulsion-favorites.js"

class FavoriteDb {
  constructor() {
    this.rows = new Map()
  }

  prepare(sql) {
    var db = this
    var statement = {
      args: [],
      bind(...args) {
        this.args = args
        return this
      },
      async all() {
        var userId = String(this.args[0] || "")
        return {
          results: Array.from(db.rows.values())
            .filter((row) => row.user_id === userId)
            .sort(function (left, right) {
              return right.created_at.localeCompare(left.created_at)
            }),
        }
      },
      async run() {
        var userId = String(this.args[0] || "")
        var emulsionId = String(this.args[1] || "")
        var key = userId + ":" + emulsionId
        if (String(sql).includes("ON CONFLICT")) {
          var existing = db.rows.get(key)
          var refJson = String(this.args[2] || "")
          db.rows.set(key, {
            user_id: userId,
            emulsion_family_id: emulsionId,
            created_at: existing ? existing.created_at : "2026-07-20T10:00:00Z",
            portrait_ref_json: refJson || (existing && existing.portrait_ref_json) || "",
          })
        }
        if (String(sql).includes("INSERT OR IGNORE") && !db.rows.has(key)) {
          db.rows.set(key, {
            user_id: userId,
            emulsion_family_id: emulsionId,
            created_at: "2026-07-20T10:00:00Z",
            portrait_ref_json: "",
          })
        }
        if (String(sql).includes("DELETE FROM")) db.rows.delete(key)
        return { success: true }
      },
    }
    return statement
  }
}

test("server favorite normalization uses the reusable emulsion family ID", () => {
  assert.equal(normalizeFavoriteEmulsionFamilyId("A1-255-e-e"), "0-255")
  assert.equal(normalizeFavoriteEmulsionFamilyId("A9-55908"), "0-55908")
  assert.equal(normalizeFavoriteEmulsionFamilyId("LOWEREN-2"), "LOWEREN-2")
  assert.equal(normalizeFavoriteEmulsionFamilyId("A1-93-19"), "A1-93-19")
  assert.equal(normalizeFavoriteEmulsionFamilyId("invalid/id"), "")
})

test("favorite persistence is isolated by user and idempotent", async () => {
  var db = new FavoriteDb()
  await addFavoriteEmulsion(db, { userId: "user-1", emulsionFamilyId: "A1-255-e" })
  await addFavoriteEmulsion(db, { userId: "user-1", emulsionFamilyId: "A1-255" })
  await addFavoriteEmulsion(db, { userId: "user-2", emulsionFamilyId: "A1-306" })
  assert.deepEqual(await listFavoriteEmulsionRows(db, "user-1"), [
    { emulsion_family_id: "0-255", created_at: "2026-07-20T10:00:00Z", portrait_ref: null },
  ])
  await removeFavoriteEmulsion(db, { userId: "user-1", emulsionFamilyId: "A1-255" })
  await removeFavoriteEmulsion(db, { userId: "user-1", emulsionFamilyId: "A1-255" })
  assert.deepEqual(await listFavoriteEmulsionRows(db, "user-1"), [])
  assert.equal((await listFavoriteEmulsionRows(db, "user-2")).length, 1)
})

test("favorite migration adds account storage and an indexed family projection", () => {
  var migration = readFileSync(
    new URL("../migrations-iconoplasm/0054_user_emulsion_favorites.sql", import.meta.url),
    "utf8",
  )
  assert.match(migration, /PRIMARY KEY \(user_id, emulsion_family_id\)/)
  assert.match(migration, /ADD COLUMN emulsion_family_id/)
  assert.match(migration, /WITH RECURSIVE normalized/)
  assert.match(migration, /idx_icono_generation_request_options_family/)
})

test("factory favorite repair migration converges qualified aliases on one family", () => {
  var migration = readFileSync(
    new URL(
      "../migrations-iconoplasm/0082_canonicalize_factory_favorite_families.sql",
      import.meta.url,
    ),
    "utf8",
  )
  var db = new DatabaseSync(":memory:")
  try {
    db.exec(`
      CREATE TABLE icono_user_emulsion_favorites (
        user_id TEXT NOT NULL,
        emulsion_family_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, emulsion_family_id)
      );
      INSERT INTO icono_user_emulsion_favorites VALUES
        ('user-1', 'A9-55908', '2026-08-29T12:43:49Z'),
        ('user-1', 'C9-55908', '2026-08-29T12:44:49Z'),
        ('user-1', 'A1-93-19', '2026-08-29T12:45:49Z'),
        ('user-1', 'LOWEREN-2', '2026-08-29T12:46:49Z');
    `)
    db.exec(migration)
    assert.deepEqual(
      db
        .prepare(
          "SELECT emulsion_family_id FROM icono_user_emulsion_favorites ORDER BY emulsion_family_id",
        )
        .all()
        .map((row) => row.emulsion_family_id),
      ["0-55908", "A1-93-19", "LOWEREN-2"],
    )
  } finally {
    db.close()
  }
})

test("favorite portrait refs normalize strictly and survive ref-less re-adds (B-1347)", async () => {
  var sha = "a".repeat(64)
  assert.deepEqual(
    normalizeFavoritePortraitRef({
      symbol: " tp53 ",
      asset_sha256: sha.toUpperCase(),
      emulsion_id: "A1-255",
    }),
    { symbol: "TP53", asset_sha256: sha, emulsion_id: "A1-255" },
  )
  assert.equal(
    normalizeFavoritePortraitRef({
      symbol: "TP53",
      asset_sha256: sha,
      emulsion_id: "A1-255-e",
    }),
    null,
  )
  assert.equal(
    normalizeFavoritePortraitRef({
      symbol: "TP53",
      asset_sha256: sha,
      emulsion_id: "A1-255",
      vision_id: "image-edit:job-1",
    }),
    null,
  )
  assert.equal(normalizeFavoritePortraitRef(null), null)
  assert.equal(normalizeFavoritePortraitRef("TP53"), null)
  assert.equal(normalizeFavoritePortraitRef({ symbol: "TP53", emulsion_id: "A1-255" }), null)
  assert.equal(
    normalizeFavoritePortraitRef({
      symbol: "BAD SYMBOL",
      asset_sha256: sha,
      emulsion_id: "A1-255",
    }),
    null,
  )
  assert.equal(
    normalizeFavoritePortraitRef({ symbol: "TP53", asset_sha256: "xyz", emulsion_id: "A1-255" }),
    null,
  )

  var db = new FavoriteDb()
  var ref = { symbol: "TP53", asset_sha256: sha, emulsion_id: "A1-255" }
  await addFavoriteEmulsion(db, { userId: "user-1", emulsionFamilyId: "A1-255", portraitRef: ref })
  assert.deepEqual((await listFavoriteEmulsionRows(db, "user-1"))[0].portrait_ref, ref)
  // A re-add without a ref (picker-card star) or from an edited portrait must not wipe the unedited cover.
  await addFavoriteEmulsion(db, { userId: "user-1", emulsionFamilyId: "A1-255" })
  assert.deepEqual((await listFavoriteEmulsionRows(db, "user-1"))[0].portrait_ref, ref)
  await addFavoriteEmulsion(db, {
    userId: "user-1",
    emulsionFamilyId: "A1-255-e",
    portraitRef: { symbol: "TP53", asset_sha256: "d".repeat(64), emulsion_id: "A1-255-e" },
  })
  assert.deepEqual((await listFavoriteEmulsionRows(db, "user-1"))[0].portrait_ref, ref)
  // A new ref replaces the old one.
  var ref2 = { symbol: "EGFR", asset_sha256: "b".repeat(64), emulsion_id: "A1-255" }
  await addFavoriteEmulsion(db, { userId: "user-1", emulsionFamilyId: "A1-255", portraitRef: ref2 })
  assert.deepEqual((await listFavoriteEmulsionRows(db, "user-1"))[0].portrait_ref, ref2)
  // B-1395: hyphenated HGNC symbols are accepted and unfavorite + re-favorite replaces the ref.
  var ref3 = { symbol: "HLA-A", asset_sha256: "c".repeat(64), emulsion_id: "D11-255" }
  assert.deepEqual(normalizeFavoritePortraitRef({ ...ref3, symbol: " hla-a " }), ref3)
  assert.equal(normalizeFavoritePortraitRef({ ...ref3, symbol: "-HLA" }), null)
  await removeFavoriteEmulsion(db, { userId: "user-1", emulsionFamilyId: "D11-255" })
  await addFavoriteEmulsion(db, {
    userId: "user-1",
    emulsionFamilyId: "D11-255",
    portraitRef: ref3,
  })
  assert.deepEqual((await listFavoriteEmulsionRows(db, "user-1"))[0].portrait_ref, ref3)
})

test("favorite portrait ref migration adds one nullable column (0157)", () => {
  var migration = readFileSync(
    new URL(
      "../migrations-iconoplasm/0157_user_emulsion_favorite_portrait_ref.sql",
      import.meta.url,
    ),
    "utf8",
  )
  assert.match(migration, /ADD COLUMN portrait_ref_json TEXT NOT NULL DEFAULT ''/)
})
