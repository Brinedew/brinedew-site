// B-722 / B-1397: a caretaker can roll back to an older look's Tags without losing
// the newer one. Real browser, real built site; only the caretaker API is a fake
// server that keeps state like the authority does (every save of another look is
// a new version; the image source is a pointer). B-1397: the panel edits Tags
// only; prose stays the workstation's intermediate and never enters the editor.
//
// Ways the journey could fail, each asserted below:
// 1. "Edit from here" does not load the old Tags in the editor;
// 2. the autosave does not create a new version (nothing saved), or overwrites
//    the newer version instead of appending;
// 3. the new version does not record which version it started from;
// 4. the image source does not move to the restored Tags;
// 5. afterwards History loses the newer Tags, or cannot show them;
// 6. the panel never sends or edits prose.
//
// Needs `pnpm run build` (public-iconoplasm-edge) and an installed Chrome.
// Screenshots and the request log land in artifacts/e2e/.
// E2E scope: quartz shared/ content/apps/ scripts/prepare-iconoplasm-edge-assets.mjs !quartz/static/geneguessr/ !quartz/static/iconoplasm/admin !quartz/static/iconoplasm/caretaker-admin !workers/iconoplasm-admin !workers/iconoplasm-caretaker-admin
import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"

import { HOST, OUT, launchChrome, routeProduction, startSite } from "./harness.mjs"

const OLD_TAGS = "plain coat"
const OLD_FIELDS = { outfit: ["plain coat"] }
const NEWER_TAGS = "lab coat, shouting"
const NEWER_FIELDS = { outfit: ["lab coat"], action: ["shouting"] }
const ADA_TAGS = "lab coat, guardian stance"
const ADA_FIELDS = { outfit: ["lab coat"], pose: ["guardian stance"] }
const DAY = 24 * 60 * 60 * 1000

function savedVersion(id, sequence, msAgo, tagsText, fields) {
  return {
    manifestation_revision_id: id,
    revision_number: sequence,
    event_sequence: sequence,
    lifecycle: "active",
    created_at: new Date(Date.now() - msAgo).toISOString(),
    tags_text: tagsText,
    fields,
    derivative: {
      manifestation_derivative_id: id,
      status: "accepted",
      tags_sha256: String(sequence % 10).repeat(64),
    },
  }
}

// `revisions` are the viewer's own lineage, newest first. `predecessor` is an
// optional earlier caretaker's lineage, which the current caretaker manages
// (B-860) but did not write.
function fakeAuthority({
  revisions = [
    savedVersion("revision_2", 2, DAY, NEWER_TAGS, NEWER_FIELDS),
    savedVersion("revision_1", 1, 2 * DAY, OLD_TAGS, OLD_FIELDS),
  ],
  predecessor = null,
  canonical = revisions[0].manifestation_revision_id,
} = {}) {
  const state = {
    head: { head_version: 4, gene_revision: 9, canonical_revision_id: canonical },
    posts: [],
  }
  const tagsById = new Map(
    [...revisions, ...(predecessor?.revisions || [])].map((item) => [
      item.manifestation_revision_id,
      item,
    ]),
  )
  let sequence = Math.max(
    ...[...revisions, ...(predecessor?.revisions || [])].map((item) => item.event_sequence),
  )
  const own = () => ({
    manifestation_id: "manifestation_current",
    author_label: "Bob",
    author_is_viewer: true,
    belongs_to_current_assignment: true,
    can_withdraw: true,
    status: "active",
    row_version: revisions.length,
    manifestation_head_revision_id: revisions[0].manifestation_revision_id,
    revisions: revisions.map((revision) => ({ ...revision })),
  })
  function dossier() {
    return {
      gene: { gene_id: "gene_tp53", symbol: "TP53" },
      viewer: { is_caretaker: true, can_edit: true, can_accept: false, suspended: false },
      assignment: {
        caretaker_assignment_id: "assignment_tp53",
        assignment_version: 3,
        status: "active",
      },
      head: { ...state.head },
      manifestations: predecessor ? [own(), predecessor] : [own()],
    }
  }
  function handle(pathname, request) {
    const base = "/api/iconoplasm/caretaker/genes/TP53"
    if (!pathname.startsWith(base)) return pathname.startsWith("/api/iconoplasm/") ? {} : undefined
    if (request.method() === "GET") {
      const derivative = pathname.match(/\/derivatives\/([^/]+)\/body$/)
      if (derivative) {
        const row = tagsById.get(decodeURIComponent(derivative[1]))
        return row ? { tags: { tags_text: row.tags_text, fields_json: row.fields } } : {}
      }
      return pathname === base ? dossier() : {}
    }
    const suffix = pathname.slice(base.length)
    const body = JSON.parse(request.postData() || "{}")
    state.posts.push({ suffix, body })
    // B-859/B-874: a save with Tags is one command: the version, its Tags and
    // the image source. B-1397: it carries no prose.
    if (suffix === "/saves") {
      const number = revisions.length + 1
      sequence++
      const id = `revision_${number}`
      const version = {
        manifestation_revision_id: id,
        revision_number: number,
        event_sequence: sequence,
        lifecycle: "active",
        created_at: new Date().toISOString(),
        tags_text: body.tags_text,
        fields: body.fields_json,
        based_on_revision_id: body.based_on_revision_id,
        derivative: {
          manifestation_derivative_id: id,
          status: "accepted",
          tags_sha256: "c".repeat(64),
        },
      }
      revisions.unshift(version)
      tagsById.set(id, version)
      state.head.canonical_revision_id = id
      state.head.head_version++
      return {
        manifestation_id: "manifestation_current",
        manifestation_revision_id: id,
        manifestation_derivative_id: id,
        canonical_revision_id: id,
      }
    }
    return { ok: true }
  }
  return { handle, state, revisions }
}

// B-860, B-874 and B-1160: the nightmare handover. Ada cared for TP53 for weeks;
// Bob took over and replaced her Tags. Bob (or the next caretaker) must be able
// to see where Ada's work ends, bring it back in one move, and still manage
// Ada's lineage, which he did not write.
test("after a bad handover, the previous caretaker's Tags are one row away and come back in one move", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  const { server, origin } = await startSite()
  mkdirSync(OUT, { recursive: true })
  const minute = 60 * 1000
  const authority = fakeAuthority({
    revisions: [
      savedVersion("bob_3", 5, 50 * minute, "lab coat, shouting, fist raised", {
        outfit: ["lab coat"],
        action: ["shouting", "fist raised"],
      }),
      savedVersion("bob_2", 4, 55 * minute, "lab coat, shouting", NEWER_FIELDS),
      savedVersion("bob_1", 3, 60 * minute, "lab coat", { outfit: ["lab coat"] }),
    ],
    predecessor: {
      manifestation_id: "manifestation_ada",
      author_label: "Ada",
      author_is_viewer: false,
      belongs_to_current_assignment: false,
      can_withdraw: true,
      status: "active",
      row_version: 2,
      revisions: [
        savedVersion("ada_2", 2, 3 * DAY, ADA_TAGS, ADA_FIELDS),
        savedVersion("ada_1", 1, 3 * DAY + 5 * minute, "plain coat", OLD_FIELDS),
      ],
    },
  })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    await routeProduction(context, origin, authority.handle)
    const page = await context.newPage()
    await page.goto(`${HOST}/gene/TP53?caretaker=open`)
    await page.waitForSelector(".icono-caretaker-dialog[open]", { timeout: 30_000 })
    await page.click('[data-icono-caretaker-tab="history"]')

    // B-1160: one row per look, newest first; Ada's last look sits right under Bob's.
    const looks = await page.$$eval("[data-icono-caretaker-version]", (items) =>
      items.map((item) => ({
        id: item.getAttribute("data-icono-caretaker-version"),
        text: item.textContent,
      })),
    )
    assert.deepEqual(
      looks.map((look) => look.id).slice(0, 5),
      ["bob_3", "bob_2", "bob_1", "ada_2", "ada_1"],
      "one row per look",
    )
    assert.equal(looks[3].text.includes("Ada"), true, looks[3].text)
    await page.screenshot({ path: path.join(OUT, "caretaker-handover-1-history.png") })

    // One move: select Ada's last version, edit from it, let autosave run.
    await page.click('[data-icono-caretaker-version="ada_2"]')
    await page.click("[data-icono-caretaker-fork]")
    await page.waitForFunction(
      (expected) => document.querySelector("[data-icono-caretaker-tags]")?.value === expected,
      ADA_TAGS,
      { timeout: 10_000 },
    )
    assert.equal(await page.locator("[data-icono-caretaker-tags]").inputValue(), ADA_TAGS)
    assert.equal(await page.locator("[data-icono-caretaker-prose]").count(), 0)
    await page.waitForFunction(
      () =>
        document.querySelector("[data-icono-caretaker-autosave-state]")?.dataset.state === "saved",
      null,
      { timeout: 20_000 },
    )
    const saved = authority.state.posts.find((post) => post.suffix === "/saves").body
    assert.equal(saved.tags_text, ADA_TAGS, "Ada's Tags are saved as the newest version")
    assert.equal(saved.based_on_revision_id, "ada_2", "and records that it came from Ada's")
    assert.equal("prose" in saved, false, "the panel never sends prose")
    assert.equal(authority.state.head.canonical_revision_id, "revision_4", "images use it")

    // Bob's run is still in History, and Ada's lineage is still Bob's to manage.
    await page.click('[data-icono-caretaker-tab="history"]')
    const rows = await page.$$eval("[data-icono-caretaker-version]", (items) =>
      items.map((item) => item.getAttribute("data-icono-caretaker-version")),
    )
    for (const id of ["revision_4", "bob_3", "ada_2"]) {
      assert.equal(rows.includes(id), true, `${id} is listed (${rows.join(", ")})`)
    }
    await page.screenshot({ path: path.join(OUT, "caretaker-handover-2-after.png") })
    await page.click('[data-icono-caretaker-tab="settings"]')
    // History is kept, as in Google Docs or Wikipedia: no caretaker deletes a version.
    assert.equal(
      await page.$('[data-icono-caretaker-tabpanel="settings"] [data-icono-caretaker-withdraw]'),
      null,
      "the current caretaker cannot delete the predecessor's versions",
    )
    await context.close()
  } finally {
    server.close()
    await browser.close()
  }
})

test("a caretaker restores an older look's Tags and the newer one stays in History", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  const { server, origin } = await startSite()
  mkdirSync(OUT, { recursive: true })
  const authority = fakeAuthority()
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    await routeProduction(context, origin, authority.handle)
    const page = await context.newPage()
    await page.goto(`${HOST}/gene/TP53?caretaker=open`)
    await page.waitForSelector(".icono-caretaker-dialog[open]", { timeout: 30_000 })

    // Pick the old look in History and edit from it.
    await page.click('[data-icono-caretaker-tab="history"]')
    await page.click('[data-icono-caretaker-version="revision_1"]')
    await page.screenshot({ path: path.join(OUT, "caretaker-restore-1-history.png") })
    await page.click("[data-icono-caretaker-fork]")
    await page.waitForFunction(
      (expected) => document.querySelector("[data-icono-caretaker-tags]")?.value === expected,
      OLD_TAGS,
      { timeout: 10_000 },
    )
    const editor = page.locator("[data-icono-caretaker-tags]")
    assert.equal(await editor.inputValue(), OLD_TAGS, "1: the old Tags are in the editor")

    // Autosave runs after 1.1 s of quiet: one authority call, then Saved.
    await page.waitForFunction(
      () =>
        document.querySelector("[data-icono-caretaker-autosave-state]")?.dataset.state === "saved",
      null,
      { timeout: 20_000 },
    )
    const suffixes = authority.state.posts.map((post) => post.suffix)
    assert.deepEqual(suffixes, ["/saves"], "2: one save appends one version")
    const saved = authority.state.posts[0].body
    assert.equal(saved.tags_text, OLD_TAGS, "2: the saved Tags are the old look")
    assert.equal("prose" in saved, false, "6: prose never reaches the editor or the save")
    assert.equal(saved.based_on_revision_id, "revision_1", "3: it records where it started")
    assert.equal(authority.revisions.length, 3, "2: appended, nothing overwritten")
    assert.equal(
      authority.state.head.canonical_revision_id,
      "revision_3",
      "4: new images are drawn from the restored Tags",
    )

    // History still holds the newer look, readable as tag chips in the preview.
    await page.click('[data-icono-caretaker-tab="history"]')
    const rows = await page.$$eval("[data-icono-caretaker-version]", (items) =>
      items.map((item) => item.getAttribute("data-icono-caretaker-version")),
    )
    for (const id of ["revision_3", "revision_2", "revision_1"]) {
      assert.equal(rows.includes(id), true, `5: ${id} is listed (${rows.join(", ")})`)
    }
    await page.click('[data-icono-caretaker-version="revision_2"]')
    const preview = await page.textContent("[data-icono-caretaker-preview]")
    assert.equal(preview.includes("shouting"), true, "5: the newer Tags still read")
    assert.equal(preview.includes("prose"), false, "6: no prose in History")
    await page.screenshot({ path: path.join(OUT, "caretaker-restore-2-after.png") })
    await context.close()
  } finally {
    writeFileSync(
      path.join(OUT, "caretaker-restore-journey.json"),
      JSON.stringify({ posts: authority.state.posts, head: authority.state.head }, null, 2),
    )
    server.close()
    await browser.close()
  }
})
