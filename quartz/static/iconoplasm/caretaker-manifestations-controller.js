import {
  applyCaretakerTagSuggestion,
  mountCaretakerTagEditor,
  readTagFields,
} from "./caretaker-tag-editor.js?v=2a125dbb7104eb8e"
import { createCaretakerManifestationEventWiring } from "./caretaker-manifestations-events.js?v=aa43dc043a216c32"
import {
  allRevisions,
  commandId,
  defaultDraftStorage,
  normalizedDossier,
  normalizedSymbol,
  ownManifestation,
  revisionById,
} from "./caretaker-manifestations-model.js?v=3ff9ba0138db8b20"
import { openDialog } from "./dialog.js?v=a5c98f9ed0ae3eb6"
import { renderCaretakerManifestationPanel } from "./caretaker-manifestations-view.js?v=9bc977916ff2bc4b"

export function createCaretakerManifestationPanel({
  fetchJSON,
  escapeHtml,
  confirmAction = function (message) {
    return globalThis.confirm ? globalThis.confirm(message) : false
  },
  storage = defaultDraftStorage(),
  onDossierChanged = function () {},
  loginUrl = "",
} = {}) {
  if (typeof fetchJSON !== "function") throw new TypeError("fetchJSON is required")
  if (typeof escapeHtml !== "function") throw new TypeError("escapeHtml is required")
  const mounted = new WeakMap()
  const wiredHosts = new WeakSet()

  function apiPath(symbol, suffix = "") {
    return `/api/iconoplasm/caretaker/genes/${encodeURIComponent(symbol)}${suffix}`
  }

  function draftKey(state) {
    return `iconoplasm.caretakerDraft.v2:${state.dossier.assignment?.caretaker_assignment_id || "none"}`
  }

  function saveDraft(state, draft) {
    try {
      const value = {
        tags: String(draft?.tags || ""),
        fieldsJson:
          draft?.fieldsJson ||
          readTagFields(state.host.querySelector("[data-icono-caretaker-tags]")),
      }
      storage?.setItem(draftKey(state), JSON.stringify(value))
    } catch (_error) {
      // A storage-disabled browser still keeps the mounted editor intact.
    }
  }

  function clearDraft(state) {
    try {
      storage?.removeItem(draftKey(state))
    } catch (_error) {}
  }

  function restoreDraft(state) {
    try {
      const raw = String(storage?.getItem(draftKey(state)) || "")
      if (!raw) return null
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === "object" && typeof parsed.tags === "string") {
          return { tags: parsed.tags, fieldsJson: parsed.fieldsJson }
        }
      } catch (_error) {}
      return null
    } catch (_error) {
      return null
    }
  }

  function setStatus(state, message, tone = "") {
    const target = state.host.querySelector("[data-icono-caretaker-status]")
    if (!target) return
    target.hidden = !message
    target.textContent = String(message || "")
    target.dataset.tone = tone
  }

  function setBusy(state, busy) {
    state.busy = busy
    state.host.setAttribute("aria-busy", busy ? "true" : "false")
    state.host.querySelectorAll("button, textarea, input").forEach(function (control) {
      // B-874: an autosave never greys out the editor, the tabs or Close. Closing
      // mid-save is safe: the save finishes in the background and the draft is local.
      const editing =
        state.autosaving &&
        control.closest(
          "[data-icono-caretaker-editor], [data-icono-caretaker-tab], [data-icono-dialog-close]",
        )
      control.disabled = (busy && !editing) || control.hasAttribute("data-icono-caretaker-disabled")
    })
  }

  function render(state, { preserveDraft = false } = {}) {
    const existingForm = preserveDraft && state.host.querySelector("[data-icono-caretaker-editor]")
    const existingDialog = state.host.querySelector("[data-icono-caretaker-dialog]")
    const wasOpen = existingDialog?.open === true
    const markup = renderCaretakerManifestationPanel(state.dossier, escapeHtml, {
      selectedRevisionId: state.selectedRevisionId,
    })
    if (existingForm) {
      const next = state.host.ownerDocument.createElement("div")
      next.innerHTML = markup
      const nextTags = next.querySelector("[data-icono-caretaker-tags]")
      if (nextTags && !nextTags.disabled) {
        // Detaching an open dialog steals focus and fires blur on a half-written tag.
        // Keep the complete editing subtree attached while refreshing other sections.
        for (const tab of ["history", "settings"]) {
          const selector = `[data-icono-caretaker-tabpanel="${tab}"]`
          const replacement = next.querySelector(selector)
          if (replacement) state.host.querySelector(selector)?.replaceWith(replacement)
        }
        if (state.basedOnRevisionId) showBasis(state)
        activateTab(state, state.activeTab || "manifestation")
        return
      }
    }
    const draft = preserveDraft
      ? {
          tags: String(state.host.querySelector("[data-icono-caretaker-tags]")?.value || ""),
          fieldsJson: readTagFields(state.host.querySelector("[data-icono-caretaker-tags]")),
        }
      : null
    state.host.innerHTML = markup
    const tags = state.host.querySelector("[data-icono-caretaker-tags]")
    const restored = draft || restoreDraft(state)
    if (tags && restored) {
      tags.value = restored.tags
      if (restored.fieldsJson) tags.dataset.fieldsJson = JSON.stringify(restored.fieldsJson)
      tags.dispatchEvent(new Event("input", { bubbles: true }))
    }
    mountCaretakerTagEditor(state.host.querySelector("[data-icono-caretaker-editor]"))
    if (state.basedOnRevisionId) showBasis(state)
    activateTab(state, state.activeTab || "manifestation")
    const dialog = state.host.querySelector("[data-icono-caretaker-dialog]")
    if (wasOpen) openDialog(dialog)
  }

  function activateTab(state, tab) {
    const selectedTab = new Set(["manifestation", "history", "settings"]).has(tab)
      ? tab
      : "manifestation"
    state.activeTab = selectedTab
    state.host.querySelectorAll("[data-icono-caretaker-tab]").forEach(function (button) {
      const selected = button.getAttribute("data-icono-caretaker-tab") === selectedTab
      button.setAttribute("aria-selected", selected ? "true" : "false")
      button.tabIndex = selected ? 0 : -1
    })
    state.host.querySelectorAll("[data-icono-caretaker-tabpanel]").forEach(function (panel) {
      panel.hidden = panel.getAttribute("data-icono-caretaker-tabpanel") !== selectedTab
    })
  }

  function showBasis(state) {
    const target = state.host.querySelector("[data-icono-caretaker-basis]")
    if (!target) return
    const item = revisionById(state.dossier, state.basedOnRevisionId)
    target.hidden = !item
    target.textContent = item
      ? `Starting from version ${item.revision.revision_number || ""}. Saving creates a new version in this history.`
      : ""
  }

  function request(state, suffix, init) {
    return fetchJSON(apiPath(state.symbol, suffix), {
      credentials: "include",
      cache: "no-store",
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json; charset=utf-8" } : {}),
        ...(init?.headers || {}),
      },
    })
  }

  async function reload(state, options) {
    const payload = await request(state, "", { method: "GET" })
    // B-1190: when the server will accept the next save. The panel waits for
    // that time instead of sending a save the cooldown would refuse.
    state.saveCooldownSeconds = Number(payload?.save_cooldown_seconds) || 0
    const nextSaveAt = Date.parse(payload?.next_save_at || "")
    state.nextSaveAt = Number.isFinite(nextSaveAt) ? nextSaveAt : 0
    state.dossier = normalizedDossier(payload, state.symbol)
    const own = ownManifestation(state.dossier)
    const headRevision = own?.revisions?.find(function (revision) {
      return revision.manifestation_revision_id === own.manifestation_head_revision_id
    })
    const derivative = headRevision?.derivative
    if (derivative?.manifestation_derivative_id && derivative.body_available !== false) {
      try {
        const material = await request(
          state,
          `/derivatives/${encodeURIComponent(derivative.manifestation_derivative_id)}/body`,
          { method: "GET" },
        )
        own.head_tags = String(material?.tags?.tags_text || "")
        own.head_fields = material?.tags?.fields_json || {}
      } catch (_error) {
        own.head_tags = ""
        own.tags_body_unavailable = true
      }
    } else if (!own) {
      // Fresh caretaker: prefill from the canonical manifestation this gene
      // already shows, so the editor never opens on a misleading blank page.
      const canonical = allRevisions(state.dossier).find(function (item) {
        return (
          item.revision?.manifestation_revision_id ===
          String(state.dossier.head?.canonical_revision_id || "")
        )
      })
      const canonicalDerivative = canonical?.revision?.derivative
      if (
        canonical &&
        canonicalDerivative?.manifestation_derivative_id &&
        canonicalDerivative.body_available !== false
      ) {
        try {
          const material = await request(
            state,
            `/derivatives/${encodeURIComponent(canonicalDerivative.manifestation_derivative_id)}/body`,
            { method: "GET" },
          )
          state.dossier.prefill_tags_text = String(material?.tags?.tags_text || "")
          state.dossier.prefill_fields = material?.tags?.fields_json || {}
        } catch (_error) {
          state.dossier.prefill_tags_text = ""
          state.dossier.tags_body_unavailable = true
        }
      }
    }
    render(state, options)
    void Promise.resolve().then(function () {
      return onDossierChanged({
        host: state.host,
        symbol: state.symbol,
        dossier: state.dossier,
      })
    })
    return state.dossier
  }

  async function loadOlderHistory(state) {
    if (state.busy || !state.dossier.history.next_cursor) return
    setBusy(state, true)
    try {
      const payload = await request(
        state,
        `?history_cursor=${encodeURIComponent(state.dossier.history.next_cursor)}`,
        { method: "GET" },
      )
      const older = normalizedDossier(payload, state.symbol)
      const byManifestation = new Map(
        state.dossier.manifestations.map(function (item) {
          return [item.manifestation_id, item]
        }),
      )
      older.manifestations.forEach(function (item) {
        const existing = byManifestation.get(item.manifestation_id)
        if (!existing) {
          state.dossier.manifestations.push(item)
          return
        }
        const seen = new Set(
          (existing.revisions || []).map(function (revision) {
            return revision.manifestation_revision_id
          }),
        )
        existing.revisions = (existing.revisions || []).concat(
          (item.revisions || []).filter(function (revision) {
            return !seen.has(revision.manifestation_revision_id)
          }),
        )
      })
      state.dossier.history = older.history
      render(state, { preserveDraft: true })
    } catch (error) {
      setStatus(state, String(error?.message || "Older versions could not be loaded."), "error")
    } finally {
      setBusy(state, false)
    }
  }

  async function retryTags(state) {
    if (state.busy) return
    setBusy(state, true)
    try {
      await reload(state)
      if (ownManifestation(state.dossier)?.tags_body_unavailable) {
        setStatus(
          state,
          "Saved Tags are still temporarily unavailable. Editing remains paused so they cannot be replaced by blank text.",
          "error",
        )
        return
      }
      setStatus(state, "Saved Tags loaded. Editing is available again.", "success")
    } catch (error) {
      setStatus(
        state,
        String(error?.message || "Saved Tags could not be loaded. Editing remains paused."),
        "error",
      )
    } finally {
      setBusy(state, false)
    }
  }

  async function mutate(
    state,
    suffix,
    body,
    { method = "POST", success, preserveDraft = false } = {},
  ) {
    if (state.busy) return null
    const bodyJson = JSON.stringify(body)
    const fingerprint = `${method}\n${suffix}\n${bodyJson}`
    if (state.pendingMutation && state.pendingMutation.fingerprint !== fingerprint) {
      await reload(state, { preserveDraft: true }).catch(function () {})
      state.pendingMutation = null
      setStatus(
        state,
        "The previous command had an uncertain outcome. Authority state was refreshed; review it before trying a different change.",
        "warn",
      )
      return null
    }
    const pending =
      state.pendingMutation ||
      Object.freeze({
        fingerprint,
        commandId: commandId(),
      })
    state.pendingMutation = pending
    setBusy(state, true)
    try {
      const result = await request(state, suffix, {
        method,
        body: JSON.stringify({ ...body, command_id: pending.commandId }),
      })
      state.pendingMutation = null
      let reloadError = null
      try {
        await reload(state, { preserveDraft })
      } catch (error) {
        reloadError = error
      }
      if (reloadError) {
        setStatus(
          state,
          `The command was accepted, but the latest authority state could not be reloaded. Refresh before another change. ${String(reloadError?.message || "")}`.trim(),
          "warn",
        )
        return result
      }
      if (success) setStatus(state, success, "success")
      return result
    } catch (error) {
      const status = Number(error?.status || 0)
      if (status >= 400 && status < 500) state.pendingMutation = null
      if (status === 409) {
        await reload(state, { preserveDraft: true }).catch(function () {})
        setStatus(
          state,
          "The gene changed in another tab. Your Tags are safe; review the newest version and save again.",
          "warn",
        )
      } else {
        setStatus(
          state,
          String(error?.message || "The caretaker change could not be saved.") +
            (status === 0 || status >= 500
              ? " The outcome is uncertain. Retry this unchanged action to reuse the same command ID; a different action will refresh authority state first."
              : ""),
          "error",
        )
      }
      throw error
    } finally {
      setBusy(state, false)
    }
  }

  // The word is the state (WordPress's editor says "Saving" and "Saved"); CSS adds
  // a spinner or a check.
  const AUTOSAVE_LABELS = Object.freeze({
    saving: "Saving…",
    saved: "Saved",
    failed: "Not saved",
  })

  function autosaveIndicator(state, kind) {
    const target = state.host.querySelector("[data-icono-caretaker-autosave-state]")
    if (!target) return
    const label = AUTOSAVE_LABELS[kind]
    target.dataset.state = kind
    const text = target.querySelector("[data-icono-caretaker-autosave-label]")
    if (text) text.textContent = label
    else target.textContent = label
    const retry = state.host.querySelector("[data-icono-caretaker-retry-save]")
    if (retry) retry.hidden = kind !== "failed"
  }

  // B-874: a save whose outcome is uncertain (network drop, 5xx) retries by itself
  // with the same command ID, which the server deduplicates. A 4xx, a conflict or
  // a local refusal waits for a person. Four tries at most, then only Retry.
  const AUTOSAVE_RETRY_DELAYS = [2_000, 5_000, 15_000, 30_000]

  function uncertainFailure(error) {
    const status = Number(error?.status || 0)
    return status >= 500 || (!status && error?.name === "TypeError")
  }

  function retryAutosave(state) {
    globalThis.clearTimeout(state.autosaveRetryTimer)
    if (mounted.get(state.host) !== state) return null
    state.autosaveFailed = false
    return autosave(state)
  }

  function scheduleAutosaveRetry(state) {
    const delay = AUTOSAVE_RETRY_DELAYS[state.autosaveRetries || 0]
    if (delay == null) return
    state.autosaveRetries = (state.autosaveRetries || 0) + 1
    globalThis.clearTimeout(state.autosaveRetryTimer)
    state.autosaveRetryTimer = globalThis.setTimeout(function () {
      void retryAutosave(state)
    }, delay)
  }

  function scheduleAutosave(state) {
    globalThis.clearTimeout(state.autosaveTimer)
    if (state.autosaveFailed) return autosaveIndicator(state, "failed")
    // The save starts in 1.1 s; Google Docs also says "Saving…" from the keystroke.
    // B-1190: if the server will refuse a save until later, wait here and send the
    // newest text once. The spinner already says the save is pending.
    autosaveIndicator(state, "saving")
    const wait = Math.max(1100, Number(state.nextSaveAt || 0) - Date.now())
    state.autosaveTimer = globalThis.setTimeout(function () {
      void autosave(state)
    }, wait)
  }

  async function autosave(state) {
    if (state.autosaving) return
    if (state.busy) return scheduleAutosave(state)
    const tagsControl = state.host.querySelector("[data-icono-caretaker-tags]")
    if (!tagsControl) return
    const snapshot = state.autosaveJob?.snapshot || {
      fieldsJson: readTagFields(tagsControl),
      tags: String(tagsControl.value || "")
        .normalize("NFC")
        .replace(/\r\n?/g, "\n"),
    }
    if (
      new TextEncoder().encode(snapshot.tags + JSON.stringify(snapshot.fieldsJson)).byteLength >
      32 * 1024 - 1
    ) {
      autosaveIndicator(state, "failed")
      return setStatus(state, "Keep Tags below 32 KiB.", "error")
    }
    if (!snapshot.tags.trim()) {
      autosaveIndicator(state, "failed")
      return setStatus(state, "At least one generation tag is required to save.", "error")
    }
    const fingerprint = JSON.stringify([snapshot.tags, snapshot.fieldsJson])
    if (fingerprint === state.lastSavedFingerprint) {
      autosaveIndicator(state, "saved")
      return
    }
    // B-1190: the server would refuse a save until nextSaveAt. Wait and send the
    // newest text once instead of a request the cooldown refuses.
    if (Number(state.nextSaveAt || 0) > Date.now()) return scheduleAutosave(state)
    autosaveIndicator(state, "saving")
    setStatus(state, "")
    state.autosaving = true
    const job = (state.autosaveJob ||= { snapshot })
    try {
      const own = ownManifestation(state.dossier)
      const head = state.dossier.head
      // B-859/B-874: Tags and "draw new images from this" in one command; the
      // saved version is what new images are drawn from.
      const savedResult = (job.saved ||= await mutate(
        state,
        "/saves",
        {
          tags_text: snapshot.tags,
          fields_json: snapshot.fieldsJson,
          expected_assignment_version: Number(state.dossier.assignment?.assignment_version || 0),
          expected_manifestation_version: Number(own?.row_version || 0),
          based_on_revision_id: state.basedOnRevisionId || null,
          // B-1160: the working copy holds a day of editing in the caretaker's time zone.
          utc_offset_minutes: -new Date().getTimezoneOffset(),
          expected_head_version: head.head_version,
          expected_canonical_revision_id: head.canonical_revision_id || null,
        },
        { preserveDraft: true },
      ))
      if (!savedResult) throw new Error("Save needs an explicit retry")
      const nextSaveAt = Date.parse(savedResult?.next_save_at || "")
      if (Number.isFinite(nextSaveAt)) state.nextSaveAt = nextSaveAt
      state.lastSavedFingerprint = fingerprint
      state.autosaveJob = null
      state.autosaveRetries = 0
      state.autosaveRetryable = false
      state.basedOnRevisionId = null
      const current = {
        tags: String(state.host.querySelector("[data-icono-caretaker-tags]")?.value || ""),
        fieldsJson: readTagFields(state.host.querySelector("[data-icono-caretaker-tags]")),
      }
      if (JSON.stringify([current.tags, current.fieldsJson]) === fingerprint) {
        clearDraft(state)
        autosaveIndicator(state, "saved")
      } else scheduleAutosave(state)
    } catch (error) {
      globalThis.clearTimeout(state.autosaveTimer)
      const status = Number(error?.status || 0)
      // B-1190: the save cooldown refused this save before it landed. The draft
      // is safe; wait the server's time and try again, without showing "Not saved".
      if (status === 429) {
        const retryAfter = Number(
          error?.payload?.retry_after_seconds ?? error?.payload?.error?.retry_after_seconds ?? 0,
        )
        setStatus(state, "")
        autosaveIndicator(state, "saving")
        state.autosaveFailed = false
        state.autosaveRetryable = true
        // B-1190: the refused snapshot never reached the server. Drop it so the
        // retry saves the newest editor state: edits typed during the wait
        // coalesce into one write instead of saving the old text first.
        state.autosaveJob = null
        if (retryAfter > 0) state.nextSaveAt = Date.now() + retryAfter * 1000
        scheduleAutosave(state)
        return
      }
      state.autosaveFailed = true
      if (status >= 400 && status < 500) state.autosaveJob = null
      autosaveIndicator(state, "failed")
      state.autosaveRetryable = uncertainFailure(error)
      if (state.autosaveRetryable) scheduleAutosaveRetry(state)
    } finally {
      state.autosaving = false
    }
  }

  // B-1397: "Edit from here" loads that version's Tags into the editor and saves
  // them as a new version based on it (the old wording of a rollback, now over
  // Tags). Prose never enters the editor; the server inherits it from that base.
  async function forkFromRevision(state, revisionId) {
    if (state.busy) return null
    const selected = revisionById(state.dossier, revisionId)
    const derivativeId = selected?.revision?.derivative?.manifestation_derivative_id
    const form = state.host.querySelector("[data-icono-caretaker-editor]")
    if (!selected || !derivativeId || selected.revision.lifecycle !== "active" || !form) return null
    setBusy(state, true)
    try {
      const material = await request(
        state,
        `/derivatives/${encodeURIComponent(derivativeId)}/body`,
        { method: "GET" },
      )
      const fields = material?.tags?.fields_json || {}
      const tagsText = String(material?.tags?.tags_text || "")
      state.basedOnRevisionId = revisionId
      state.host.querySelector('[data-icono-caretaker-tab="manifestation"]')?.click()
      if (!applyCaretakerTagSuggestion(form, fields, tagsText)) {
        setStatus(state, "The Tags editor is not ready.", "error")
        return null
      }
      showBasis(state)
      return selected
    } catch (error) {
      setStatus(state, String(error?.message || "The version's Tags could not be loaded."), "error")
      return null
    } finally {
      setBusy(state, false)
    }
  }

  const wire = createCaretakerManifestationEventWiring({
    clearDraft,
    confirmAction,
    escapeHtml,
    forkFromRevision,
    loadOlderHistory,
    mounted,
    mutate,
    retryTags,
    retrySave: retryAutosave,
    retryAfterReconnect: (state) =>
      state.autosaveFailed && state.autosaveRetryable ? retryAutosave(state) : null,
    scheduleAutosave,
    saveDraft,
    setStatus,
    showBasis,
    wiredHosts,
  })

  async function mount(host, { symbol, currentUser, authResolved }) {
    if (!host) return null
    host.replaceChildren()
    host.hidden = true
    if (!authResolved || !currentUser) {
      mounted.delete(host)
      return null
    }
    const state = {
      host,
      symbol: normalizedSymbol(symbol),
      dossier: null,
      busy: false,
      basedOnRevisionId: null,
      pendingMutation: null,
      activeTab: "manifestation",
      autosaveTimer: null,
      lastSavedFingerprint: null,
      nextSaveAt: 0,
      saveCooldownSeconds: 0,
    }
    mounted.set(host, state)
    host.hidden = false
    host.innerHTML =
      '<section class="icono-caretaker-panel is-loading" aria-busy="true"><p>Loading caretaker record…</p></section>'
    wire(host)
    try {
      await reload(state)
      if (!state.dossier.enabled) {
        host.hidden = true
        host.replaceChildren()
        return null
      }
      return state.dossier
    } catch (error) {
      const needsSignIn = Number(error?.status) === 401
      const forbidden = Number(error?.status) === 403
      const message = needsSignIn
        ? "Your session expired. Sign in again to use caretaker tools."
        : forbidden
          ? "This account cannot use caretaker tools for this gene."
          : "Caretaker tools are temporarily unavailable."
      host.innerHTML =
        '<section class="icono-caretaker-unavailable" aria-label="Caretaker tools"><p role="status">' +
        message +
        "</p>" +
        (needsSignIn && loginUrl
          ? '<a class="icono-candidates-retry" href="' + escapeHtml(loginUrl) + '">Sign in</a>'
          : !forbidden
            ? '<button type="button" class="icono-candidates-retry" data-icono-caretaker-retry-load>Try again</button>'
            : "") +
        "</section>"
      host.querySelector("[data-icono-caretaker-retry-load]")?.addEventListener(
        "click",
        function () {
          void mount(host, { symbol, currentUser, authResolved })
        },
        { once: true },
      )
      return null
    }
  }

  function open(host) {
    const dialog = host?.querySelector?.("[data-icono-caretaker-dialog]")
    if (!dialog) return false
    return openDialog(dialog)
  }

  // B-724: take the caretaker to one saved version in History, from a candidate
  // image's "made from version N" link. An older version may sit beyond the loaded
  // page, so older pages load until it appears or History runs out.
  async function showVersion(host, revisionId) {
    const state = mounted.get(host)
    const wanted = String(revisionId || "")
    if (!state?.dossier?.enabled || !wanted) return false
    let cursor = state.dossier.history.next_cursor
    while (!revisionById(state.dossier, wanted) && cursor && !state.busy) {
      await loadOlderHistory(state)
      if (state.dossier.history.next_cursor === cursor) break
      cursor = state.dossier.history.next_cursor
    }
    const found = Boolean(revisionById(state.dossier, wanted))
    if (found) state.selectedRevisionId = wanted
    state.activeTab = "history"
    render(state, { preserveDraft: true })
    open(host)
    if (!found) {
      setStatus(state, "That version is no longer available in History.", "warn")
      return false
    }
    state.host
      .querySelector("[data-icono-caretaker-version][aria-current]")
      ?.scrollIntoView?.({ block: "nearest" })
    return true
  }

  return Object.freeze({ mount, open, showVersion })
}

export { normalizedDossier }
