import assert from "node:assert/strict"

import test, { afterEach, beforeEach } from "node:test"
import { Event as DOMEvent, parseHTML } from "linkedom"

import {
  createCaretakerManifestationPanel,
  normalizedDossier,
  renderCaretakerManifestationPanel,
} from "./caretaker-manifestations.js"

let originalGlobals
beforeEach(() => {
  originalGlobals = Object.fromEntries(
    ["document", "Event"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  )
  // The controller dispatches browser Events. Use the same DOM implementation
  // as the document instead of Node's native, read-only Event objects.
  globalThis.Event = DOMEvent
})
afterEach(() => {
  for (const key of ["document", "Event"]) {
    if (originalGlobals[key]) Object.defineProperty(globalThis, key, originalGlobals[key])
    else delete globalThis[key]
  }
})

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

const DERIVATIVES = {
  revision_1: {
    tags_text: "cream camisole",
    fields_json: { outfit: ["cream camisole"], hair: ["short"] },
  },
  revision_2: {
    tags_text: "red coat, short",
    fields_json: { outfit: ["red coat"], hair: ["short"] },
  },
}

// B-1397: the panel edits Tags only. A revision carries its tag fields and the
// derivative that names them; no prose body exists on the wire.
function dossier() {
  return {
    gene: { gene_id: "gene_tp53", symbol: "TP53" },
    viewer: { is_caretaker: true, can_edit: true, can_accept: false, suspended: false },
    assignment: {
      caretaker_assignment_id: "assignment_tp53",
      assignment_version: 3,
      status: "active",
      leave_policy: "retain",
    },
    head: {
      head_version: 4,
      gene_revision: 9,
      canonical_selection_id: "selection_4",
      canonical_revision_id: "revision_1",
    },
    manifestations: [
      {
        manifestation_id: "manifestation_own",
        author_is_viewer: true,
        belongs_to_current_assignment: true,
        can_withdraw: true,
        status: "active",
        row_version: 2,
        manifestation_head_revision_id: "revision_2",
        revisions: [
          {
            manifestation_revision_id: "revision_2",
            revision_number: 2,
            lifecycle: "active",
            fields: { outfit: ["red coat"] },
            derivative: { manifestation_derivative_id: "revision_2", body_available: true },
          },
          {
            manifestation_revision_id: "revision_1",
            revision_number: 1,
            lifecycle: "active",
            fields: { outfit: ["cream camisole"] },
            derivative: { manifestation_derivative_id: "revision_1", body_available: true },
          },
        ],
      },
      {
        manifestation_id: "manifestation_seed",
        origin: "system_seed",
        author_is_viewer: false,
        can_withdraw: false,
        status: "active",
        manifestation_head_revision_id: "factory_text",
        revisions: [],
      },
    ],
  }
}

function derivativeReply(path) {
  const id = path.match(/\/derivatives\/([^/]+)\/body$/)?.[1]
  if (!id || !DERIVATIVES[id]) return null
  return {
    tags: {
      tags_text: DERIVATIVES[id].tags_text,
      fields_json: DERIVATIVES[id].fields_json,
    },
  }
}

test("pending invitations pin visible terms and ask no departure question (B-860)", () => {
  const pending = dossier()
  pending.assignment.status = "pending_acceptance"
  pending.assignment.terms = {
    terms_version_id: "terms_2026_08_30",
    document_url: "https://brinedew.bio/iconoplasm/caretaker-terms/",
    display_label: "Caretaker terms - 30 August 2026",
    content_sha256: "a".repeat(64),
  }
  pending.viewer = {
    is_caretaker: false,
    can_edit: false,
    can_accept: true,
    can_decline: true,
    suspended: false,
  }
  const html = renderCaretakerManifestationPanel(pending, escapeHtml)
  assert.match(html, /Accept caretaker role/)
  assert.match(html, /Decline invitation/)
  assert.match(html, /Caretaker terms - 30 August 2026/)
  assert.match(html, /data-icono-caretaker-terms-accepted/)
  assert.doesNotMatch(html, /caretaker-invitation-policy/, "text always stays with the gene")
  assert.match(html, /data-icono-caretaker-accept disabled/)
})

test("an invitation without a displayable terms version fails closed", () => {
  const pending = dossier()
  pending.assignment.status = "pending_acceptance"
  pending.viewer = {
    is_caretaker: true,
    can_edit: false,
    can_accept: true,
    can_decline: true,
    suspended: false,
  }
  const html = renderCaretakerManifestationPanel(pending, escapeHtml)
  assert.match(html, /terms are temporarily unavailable/)
  assert.doesNotMatch(html, /data-icono-caretaker-accept/)
})

test("canonical and current heads remain usable when history pagination moves them off-page", () => {
  const paged = dossier()
  paged.manifestations[0].manifestation_head_revision_id = "revision_1"
  paged.manifestations[0].revisions = [paged.manifestations[0].revisions[0]]
  paged.pinned_revisions = [
    {
      manifestation_revision_id: "revision_1",
      manifestation_id: "manifestation_own",
      revision_number: 1,
      lifecycle: "active",
      fields: { outfit: ["cream camisole"] },
      derivative: { manifestation_derivative_id: "revision_1", body_available: true },
    },
  ]
  const normalized = normalizedDossier(paged, "TP53")
  const own = normalized.manifestations[0]
  assert.equal(own.revisions.length, 2)
  const html = renderCaretakerManifestationPanel(normalized, escapeHtml, {
    selectedRevisionId: "revision_1",
  })
  assert.match(html, /data-icono-caretaker-version="revision_1"/)
  assert.match(html, /data-icono-caretaker-source-mark/, "the image source stays marked")
  assert.equal(html.includes("data-icono-caretaker-prose"), false)
})

test("a failed Tags body read pauses editing until an explicit retry restores the exact Tags", async () => {
  const { document, Event } = parseHTML('<div id="host"></div>')
  globalThis.document = document
  let bodyReads = 0
  const panel = createCaretakerManifestationPanel({
    fetchJSON: async function (path) {
      if (!path.endsWith("/body")) return dossier()
      bodyReads += 1
      if (bodyReads === 1) {
        const error = new Error("Tags storage is temporarily unavailable")
        error.status = 500
        throw error
      }
      return { tags: { tags_text: "rose seal, archive plate" } }
    },
    escapeHtml,
    storage: null,
  })
  const host = document.getElementById("host")

  await panel.mount(host, { symbol: "TP53", currentUser: { id: "account_1" }, authResolved: true })

  assert.equal(host.querySelector("[data-icono-caretaker-tags]").disabled, true)
  assert.match(host.textContent, /Editing is paused so they cannot be replaced by blank text/)

  host
    .querySelector("[data-icono-caretaker-retry-tags]")
    .dispatchEvent(new Event("click", { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 10))

  assert.equal(bodyReads, 2)
  assert.equal(host.querySelector("[data-icono-caretaker-tags]").disabled, false)
  assert.equal(host.querySelector("[data-icono-caretaker-tags]").value, "rose seal, archive plate")
  assert.equal(host.querySelector("[data-icono-caretaker-retry-tags]") === null, true)
})

test("a suspended caretaker sees the record without an editor or prose draft recovery", async () => {
  const { document } = parseHTML('<div id="host"></div>')
  globalThis.document = document
  const suspended = dossier()
  suspended.assignment.status = "suspended"
  suspended.viewer.can_edit = false
  suspended.viewer.suspended = true
  const panel = createCaretakerManifestationPanel({
    fetchJSON: async function () {
      return suspended
    },
    escapeHtml,
    storage: null,
  })
  const host = document.getElementById("host")
  await panel.mount(host, {
    symbol: "TP53",
    currentUser: { account_id: "acct_1" },
    authResolved: true,
  })
  assert.equal(host.querySelector("[data-icono-caretaker-editor]") === null, true)
  assert.equal(host.querySelector(".icono-caretaker-draft-recovery") === null, true)
  assert.match(host.textContent, /Caretaker panel: TP53/)
})

test("category rows add, edit and remove tags without flattening their fields", async () => {
  const { document, Event } = parseHTML('<div id="host"></div>')
  globalThis.document = document
  const withFields = dossier()
  withFields.prefill_fields = { outfit: ["red coat"], hair: ["short"], bespoke: [] }
  withFields.prefill_tags_text = "red coat, short"
  const panel = createCaretakerManifestationPanel({
    fetchJSON: async (path) => derivativeReply(path) || withFields,
    escapeHtml,
    storage: null,
  })
  const host = document.getElementById("host")
  await panel.mount(host, {
    symbol: "TP53",
    currentUser: { account_id: "acct_1" },
    authResolved: true,
  })
  const source = host.querySelector("[data-icono-caretaker-tags]")
  function key(input, value) {
    const event = new Event("keydown", { bubbles: true })
    event.key = value
    input.dispatchEvent(event)
  }
  host.querySelector('[data-tag-category="outfit"] [data-add-tag]').click()
  let input = host.querySelector('input[aria-label="Add outfit tag"]')
  input.value = "embroidered coat"
  key(input, "Enter")
  assert.deepEqual(JSON.parse(source.dataset.fieldsJson).outfit, ["red coat", "embroidered coat"])
  assert.ok(host.querySelector('input[aria-label="Add outfit tag"]'))
  key(host.querySelector('input[aria-label="Add outfit tag"]'), "Escape")
  host.querySelector('[aria-label="Remove embroidered coat"]').click()
  assert.deepEqual(JSON.parse(source.dataset.fieldsJson).outfit, ["red coat"])
  assert.equal(host.querySelector("[data-icono-caretaker-prose]") === null, true)
  assert.ok(host.querySelector('[data-tag-category="hair"]'))
  // B-873: caretakers edit tag values; the category skeleton comes from the
  // generation prompt and is not theirs to extend.
  assert.equal(host.querySelector('[aria-label="Add category"]') === null, true)
  assert.equal(host.querySelector(".icono-caretaker-add-category") === null, true)
  await new Promise((resolve) => setTimeout(resolve, 1200))
})

test("autosave persists Tags and fields only, never prose (B-1397)", async () => {
  const { document, Event } = parseHTML('<div id="host"></div>')
  globalThis.document = document
  const calls = []
  const panel = createCaretakerManifestationPanel({
    fetchJSON: async function (path, init) {
      calls.push({ path, init })
      if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
      return {
        ok: true,
        manifestation_id: "manifestation_own",
        manifestation_revision_id: "revision_3",
        manifestation_derivative_id: "derivative_3",
        canonical_revision_id: "revision_3",
      }
    },
    escapeHtml,
    storage: null,
  })
  const host = document.getElementById("host")
  await panel.mount(host, {
    symbol: "TP53",
    currentUser: { account_id: "acct_1" },
    authResolved: true,
  })
  const tags = host.querySelector("[data-icono-caretaker-tags]")
  tags.value = "red coat, careful gaze"
  tags.dataset.fieldsJson = JSON.stringify({
    outfit: ["red coat"],
    face: ["careful gaze"],
    bespoke: [],
  })
  tags.dispatchEvent(new Event("input", { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 1200))

  // B-859: one command, not four. B-874: no second "Use my version" step; the
  // saved version is the image source.
  const mutations = calls.filter((call) => (call.init?.method || "GET") !== "GET")
  assert.deepEqual(
    mutations.map((call) => call.path.split("/").pop()),
    ["saves"],
  )
  const body = JSON.parse(mutations[0].init.body)
  assert.equal("prose" in body, false, "the panel never sends prose")
  assert.equal(body.tags_text, "red coat, careful gaze")
  assert.deepEqual(body.fields_json, {
    outfit: ["red coat"],
    face: ["careful gaze"],
    bespoke: [],
  })
  assert.equal(body.expected_canonical_revision_id, "revision_1")
  assert.equal(body.expected_head_version, 4)
  assert.equal(body.expected_assignment_version, 3)
  assert.match(body.command_id, /^cmd_/)
  assert.equal(host.querySelector("[data-icono-caretaker-autosave-state]").textContent, "Saved")
})

test("Retry resends the identical save, so a dropped connection cannot make a second version", async () => {
  const { document, Event } = parseHTML('<div id="host"></div>')
  globalThis.document = document
  const calls = []
  let attempts = 0
  const panel = createCaretakerManifestationPanel({
    fetchJSON: async (path, init) => {
      if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
      calls.push({ path, body: JSON.parse(init.body) })
      if (++attempts === 1) throw new TypeError("connection reset")
      return { manifestation_revision_id: "revision_retry", manifestation_derivative_id: "d" }
    },
    escapeHtml,
    storage: null,
  })
  const host = document.getElementById("host")
  await panel.mount(host, {
    symbol: "TP53",
    currentUser: { account_id: "acct_1" },
    authResolved: true,
  })
  const form = host.querySelector("[data-icono-caretaker-editor]")
  const tags = form.querySelector("[data-icono-caretaker-tags]")
  tags.value = "linen coat"
  tags.dataset.fieldsJson = JSON.stringify({ outfit: ["linen coat"] })
  tags.dispatchEvent(new Event("input", { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 1250))
  assert.equal(host.querySelector("[data-icono-caretaker-editor]") === form, true)
  assert.equal(host.querySelector("[data-icono-caretaker-autosave-state]").textContent, "Not saved")
  await new Promise((resolve) => setTimeout(resolve, 1200))
  assert.equal(attempts, 1, "the first automatic retry waits 2 seconds (B-874)")
  host.querySelector("[data-icono-caretaker-retry-save]").click()
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(calls.length, 2)
  assert.equal(
    calls.every((call) => call.path.endsWith("/saves")),
    true,
  )
  // The same command ID: the server replays the first commit instead of adding one.
  assert.deepEqual(calls[0].body, calls[1].body)
  assert.equal(host.querySelector("[data-icono-caretaker-autosave-state]").textContent, "Saved")
})

async function mountForAutosave(fetchJSON) {
  const { document, Event } = parseHTML('<div id="host"></div>')
  globalThis.document = document
  const panel = createCaretakerManifestationPanel({ fetchJSON, escapeHtml, storage: null })
  const host = document.getElementById("host")
  await panel.mount(host, {
    symbol: "TP53",
    currentUser: { account_id: "acct_1" },
    authResolved: true,
  })
  const tags = host.querySelector("[data-icono-caretaker-tags]")
  tags.value = "red coat"
  tags.dataset.fieldsJson = JSON.stringify({ outfit: ["red coat"] })
  tags.dispatchEvent(new Event("input", { bubbles: true }))
  const setTags = (value, fields = { outfit: [value] }) => {
    tags.value = value
    tags.dataset.fieldsJson = JSON.stringify(fields)
    tags.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const autosaveState = () =>
    host.querySelector("[data-icono-caretaker-autosave-state]").textContent
  return { document, Event, host, tags, setTags, autosaveState }
}

test("an uncertain autosave failure retries by itself when the browser reconnects (B-874)", async () => {
  const saves = []
  const { document, Event, autosaveState } = await mountForAutosave(async (path, init) => {
    if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
    saves.push(JSON.parse(init.body))
    if (saves.length === 1) throw new TypeError("Failed to fetch")
    return { manifestation_revision_id: "revision_3" }
  })
  await new Promise((resolve) => setTimeout(resolve, 1250))
  assert.equal(autosaveState(), "Not saved")
  document.defaultView.dispatchEvent(new Event("online"))
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(saves.length, 2)
  assert.equal(saves[0].command_id, saves[1].command_id, "the retry reuses the command")
  assert.equal(autosaveState(), "Saved")
})

test("an uncertain autosave failure retries by itself after 2 seconds (B-874)", async () => {
  let attempts = 0
  const { autosaveState } = await mountForAutosave(async (path, init) => {
    if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
    if (++attempts === 1) throw Object.assign(new Error("Bad gateway"), { status: 502 })
    return { manifestation_revision_id: "revision_3" }
  })
  await new Promise((resolve) => setTimeout(resolve, 1250))
  assert.equal(autosaveState(), "Not saved")
  await new Promise((resolve) => setTimeout(resolve, 2100))
  assert.equal(attempts, 2)
  assert.equal(autosaveState(), "Saved")
})

test("a rejected autosave waits for a person, even after reconnecting (B-874)", async () => {
  let attempts = 0
  const { document, Event, autosaveState } = await mountForAutosave(async (path, init) => {
    if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
    attempts += 1
    throw Object.assign(new Error("Assignment is not active"), { status: 403 })
  })
  await new Promise((resolve) => setTimeout(resolve, 1250))
  document.defaultView.dispatchEvent(new Event("online"))
  await new Promise((resolve) => setTimeout(resolve, 2100))
  assert.equal(attempts, 1)
  assert.equal(autosaveState(), "Not saved")
})

test("an uncertain save retry reuses the same command ID", async () => {
  const { document, Event } = parseHTML('<div id="host"></div>')
  globalThis.document = document
  const mutations = []
  let attempts = 0
  const panel = createCaretakerManifestationPanel({
    fetchJSON: async function (path, init) {
      if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
      mutations.push({ path, init })
      attempts += 1
      if (attempts === 1) throw new TypeError("connection reset")
      return { ok: true }
    },
    escapeHtml,
    storage: null,
  })
  const host = document.getElementById("host")
  await panel.mount(host, {
    symbol: "TP53",
    currentUser: { account_id: "acct_1" },
    authResolved: true,
  })

  function editSameTags() {
    const form = host.querySelector("[data-icono-caretaker-editor]")
    const tags = form.querySelector("[data-icono-caretaker-tags]")
    tags.value = "linen coat"
    tags.dataset.fieldsJson = JSON.stringify({ outfit: ["linen coat"] })
    tags.dispatchEvent(new Event("input", { bubbles: true }))
  }

  editSameTags()
  await new Promise((resolve) => setTimeout(resolve, 1200))
  assert.match(host.querySelector("[data-icono-caretaker-status]").textContent, /uncertain/i)
  host.querySelector("[data-icono-caretaker-retry-save]").click()
  await new Promise((resolve) => setTimeout(resolve, 1200))

  assert.equal(mutations.length, 2)
  const first = JSON.parse(mutations[0].init.body)
  const second = JSON.parse(mutations[1].init.body)
  assert.equal(first.command_id, second.command_id)
  assert.equal(first.tags_text, "linen coat")
  assert.equal(second.tags_text, "linen coat")
})

test("accepting sends the exact displayed terms and no departure choice (B-860)", async () => {
  const { document, Event } = parseHTML('<div id="host"></div>')
  globalThis.document = document
  const pending = dossier()
  pending.assignment.status = "pending_acceptance"
  pending.assignment.terms = {
    terms_version_id: "terms_2026_08_30",
    document_url: "https://brinedew.bio/iconoplasm/caretaker-terms/",
    display_label: "Caretaker terms - 30 August 2026",
    content_sha256: "b".repeat(64),
  }
  pending.viewer = {
    is_caretaker: true,
    can_edit: false,
    can_accept: true,
    can_decline: true,
    suspended: false,
  }
  const active = dossier()
  const calls = []
  let reads = 0
  const panel = createCaretakerManifestationPanel({
    fetchJSON: async function (path, init) {
      calls.push({ path, init })
      if ((init?.method || "GET") === "GET") {
        reads += 1
        return reads === 1 ? pending : derivativeReply(path) || active
      }
      return { ok: true }
    },
    escapeHtml,
    storage: null,
  })
  const host = document.getElementById("host")
  await panel.mount(host, {
    symbol: "TP53",
    currentUser: { account_id: "acct_1" },
    authResolved: true,
  })
  const accepted = host.querySelector("[data-icono-caretaker-terms-accepted]")
  accepted.checked = true
  accepted.dispatchEvent(new Event("input", { bubbles: true }))
  const acceptButton = host.querySelector("[data-icono-caretaker-accept]")
  assert.equal(acceptButton.disabled, false, "terms consent is the only choice")
  acceptButton.dispatchEvent(new Event("click", { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const mutation = calls.find(function (call) {
    return call.path.endsWith("/accept")
  })
  assert.ok(mutation)
  const body = JSON.parse(mutation.init.body)
  assert.equal(body.terms_version_id, "terms_2026_08_30")
  assert.equal(body.terms_accepted, true)
  assert.equal(body.default_leave_policy, undefined)
  assert.equal(body.expected_assignment_version, 3)
})

test("B-740 saved tag fields stay parseable under a text-only attribute escaper", async () => {
  // The live iconoplasm app passes its div-based `esc`, which escapes &, < and
  // > but leaves raw quotes. A JSON attribute must survive that escaper: a
  // truncated data-fields-json made readTagFields throw and rendered the whole
  // caretaker island as temporarily unavailable on production.
  function textOnlyEscapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
  }
  const { readTagFields } = await import("./caretaker-tag-editor.js")
  const withFields = dossier()
  withFields.prefill_fields = {
    accessories: ["empty_brass_tortoiseshell_gauntlet", "no_headgear"],
    colors: ["baby_pink_skin", "medical_white_garment"],
    note: 'quote " and ampersand & stay intact',
  }
  const html = renderCaretakerManifestationPanel(withFields, textOnlyEscapeHtml)
  const { document } = parseHTML('<html><body><div id="host"></div></body></html>')
  const host = document.getElementById("host")
  host.innerHTML = html
  const source = host.querySelector("[data-icono-caretaker-tags]")
  assert.ok(source, "the tag source textarea must render")
  assert.deepEqual(readTagFields(source), withFields.prefill_fields)
})

test("Edit from here loads that version's Tags and autosaves a new version based on it", async () => {
  const { document, Event } = parseHTML('<div id="host"></div>')
  globalThis.document = document
  const calls = []
  const panel = createCaretakerManifestationPanel({
    fetchJSON: async function (path, init) {
      calls.push({ path, init })
      if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
      return {
        ok: true,
        manifestation_id: "manifestation_own",
        manifestation_revision_id: "revision_3",
        manifestation_derivative_id: "revision_3",
      }
    },
    escapeHtml,
    storage: null,
  })
  const host = document.getElementById("host")
  await panel.mount(host, {
    symbol: "TP53",
    currentUser: { account_id: "acct_1" },
    authResolved: true,
  })
  const tags = host.querySelector("[data-icono-caretaker-tags]")
  assert.equal(tags.value, "red coat, short")
  host
    .querySelector('[data-icono-caretaker-tab="history"]')
    .dispatchEvent(new Event("click", { bubbles: true }))
  host
    .querySelector('[data-icono-caretaker-version="revision_1"]')
    .dispatchEvent(new Event("click", { bubbles: true }))
  const fork = host.querySelector('[data-icono-caretaker-fork="revision_1"]')
  assert.ok(fork, "the selected active version offers Edit from here")
  fork.dispatchEvent(new Event("click", { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(tags.value, "cream camisole")
  const appliedFields = JSON.parse(tags.dataset.fieldsJson)
  assert.deepEqual(appliedFields.outfit, ["cream camisole"])
  assert.deepEqual(appliedFields.hair, ["short"])
  assert.match(
    host.querySelector("[data-icono-caretaker-basis]").textContent,
    /Starting from version 1/,
  )
  await new Promise((resolve) => setTimeout(resolve, 1200))
  const mutation = calls.find(
    (call) => (call.init?.method || "GET") !== "GET" && call.path.endsWith("/saves"),
  )
  assert.ok(mutation, "forking autosaves through the Tags save route")
  const body = JSON.parse(mutation.init.body)
  assert.equal(body.based_on_revision_id, "revision_1")
  assert.equal(body.tags_text, "cream camisole")
  assert.equal("prose" in body, false)
})

// Owner, 2026-10-05: a save in flight shows "Saving…" beside Close; the editor stays usable.
test("while a save is in flight the state says Saving… and Close stays enabled", async () => {
  let finishSave
  const { host, autosaveState } = await mountForAutosave(async (path, init) => {
    if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
    await new Promise((resolve) => (finishSave = resolve))
    return { manifestation_revision_id: "revision_3" }
  })
  assert.equal(autosaveState(), "Saving…")
  await new Promise((resolve) => setTimeout(resolve, 1200))
  assert.equal(typeof finishSave, "function")
  assert.equal(autosaveState(), "Saving…")
  assert.equal(host.querySelector("[data-icono-caretaker-tags]").disabled, false)
  assert.equal(host.querySelector("[data-icono-dialog-close]").disabled, false)
  finishSave()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(autosaveState(), "Saved")
})

test("empty Tags are refused locally instead of saving", async () => {
  let saves = 0
  const { host, setTags, autosaveState } = await mountForAutosave(async (path, init) => {
    if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
    saves += 1
    return { ok: true }
  })
  setTags("", { outfit: [] })
  await new Promise((resolve) => setTimeout(resolve, 1200))
  assert.equal(saves, 0)
  assert.equal(autosaveState(), "Not saved")
  assert.match(
    host.querySelector("[data-icono-caretaker-status]").textContent,
    /At least one generation tag/,
  )
})

test("a save refused by the autosave cooldown keeps the draft and retries with the newest Tags (B-1190)", async () => {
  let attempts = 0
  const bodies = []
  const { setTags, autosaveState } = await mountForAutosave(async (path, init) => {
    if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
    bodies.push(JSON.parse(init.body))
    attempts += 1
    if (attempts === 1)
      throw Object.assign(new Error("Saving too quickly"), {
        status: 429,
        payload: { retry_after_seconds: 1 },
      })
    return { manifestation_revision_id: "revision_3" }
  })
  await new Promise((resolve) => setTimeout(resolve, 1250))
  assert.equal(autosaveState(), "Saving…", "a throttled save is a wait, not a failure")
  // Editing during the wait must not be lost, and must not force a second write:
  // the refused snapshot is dropped and the retry sends the newest Tags.
  setTags("linen coat")
  await new Promise((resolve) => setTimeout(resolve, 1150))
  assert.equal(attempts, 2)
  assert.equal(bodies[1].tags_text, "linen coat")
  assert.equal(autosaveState(), "Saved")
})

test("the editor waits for the save cooldown and sends the newest Tags once (B-1190)", async () => {
  let attempts = 0
  const bodies = []
  const { setTags, autosaveState } = await mountForAutosave(async (path, init) => {
    if ((init?.method || "GET") === "GET") return derivativeReply(path) || dossier()
    bodies.push(JSON.parse(init.body))
    attempts += 1
    return {
      manifestation_revision_id: "revision_3",
      save_cooldown_seconds: 2,
      next_save_at: new Date(Date.now() + 2000).toISOString(),
    }
  })
  await new Promise((resolve) => setTimeout(resolve, 1250))
  assert.equal(attempts, 1, "the first save lands")
  assert.equal(autosaveState(), "Saved")
  setTags("linen coat")
  await new Promise((resolve) => setTimeout(resolve, 1300))
  assert.equal(attempts, 1, "inside the cooldown the editor waits instead of sending")
  assert.equal(autosaveState(), "Saving…")
  await new Promise((resolve) => setTimeout(resolve, 1000))
  assert.equal(attempts, 2)
  assert.equal(bodies[1].tags_text, "linen coat")
  assert.equal(autosaveState(), "Saved")
})
