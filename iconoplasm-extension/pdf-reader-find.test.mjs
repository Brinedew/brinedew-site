import assert from "node:assert/strict"
import test from "node:test"
import { FIND_STATE, createPdfFindBar } from "./pdf-reader-controls.mjs"

function createFakeEventBus() {
  const listeners = new Map()
  const dispatched = []
  return {
    dispatched,
    on(name, handler) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(handler)
    },
    dispatch(name, payload) {
      dispatched.push({ name, payload })
      for (const handler of listeners.get(name) || []) handler(payload)
    },
  }
}

function createFakeElement(tagName, doc, { id = "", value = "", hidden = false } = {}) {
  const listeners = new Map()
  const attributes = new Map()
  const children = new Set()
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    value,
    hidden,
    disabled: false,
    textContent: "",
    dataset: {},
    selected: false,
    focusCalls: [],
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(handler)
    },
    dispatchEvent(type, event = {}) {
      const normalized = {
        type,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true
        },
        ...event,
      }
      for (const handler of listeners.get(type) || []) handler(normalized)
      return normalized
    },
    setAttribute(name, val) {
      attributes.set(name, String(val))
    },
    getAttribute(name) {
      return attributes.get(name) ?? null
    },
    focus(options) {
      this.focusCalls.push(options ?? null)
      doc.activeElement = this
    },
    select() {
      this.selected = true
    },
    appendChild(child) {
      children.add(child)
      return child
    },
    contains(node) {
      if (node === this) return true
      for (const child of children) {
        if (child === node || child.contains?.(node)) return true
      }
      return false
    },
  }
  if (id) doc.byId.set(id, el)
  return el
}

function createHarness({ selectionText = "", selectionInsideContainer = true } = {}) {
  const listeners = new Map()
  const doc = {
    activeElement: null,
    byId: new Map(),
    getElementById(id) {
      return this.byId.get(id) || null
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(handler)
    },
    dispatchKeydown(event) {
      const normalized = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true
        },
        ...event,
      }
      for (const handler of listeners.get("keydown") || []) handler(normalized)
      return normalized
    },
  }

  const container = createFakeElement("div", doc, { id: "viewerContainer" })
  const pageTextNode = createFakeElement("span", doc)
  container.appendChild(pageTextNode)
  const outsideNode = createFakeElement("div", doc)

  const findForm = createFakeElement("form", doc, { id: "find-form", hidden: true })
  const findInput = createFakeElement("input", doc, { id: "find-query", value: "" })
  const findCount = createFakeElement("output", doc, { id: "find-count" })
  const findMatchCaseButton = createFakeElement("button", doc, { id: "find-match-case" })
  const findEntireWordButton = createFakeElement("button", doc, { id: "find-entire-word" })
  const findPreviousButton = createFakeElement("button", doc, { id: "find-previous" })
  const findNextButton = createFakeElement("button", doc, { id: "find-next" })
  const findCloseButton = createFakeElement("button", doc, { id: "find-close" })
  const findToggleButton = createFakeElement("button", doc, { id: "find-toggle" })
  for (const child of [
    findInput,
    findCount,
    findMatchCaseButton,
    findEntireWordButton,
    findPreviousButton,
    findNextButton,
    findCloseButton,
  ]) {
    findForm.appendChild(child)
  }

  let currentSelection = selectionText
  let currentSelectionInside = selectionInsideContainer
  const eventBus = createFakeEventBus()
  const findBar = createPdfFindBar({
    container,
    eventBus,
    doc,
    getSelection: () =>
      currentSelection
        ? {
            isCollapsed: false,
            anchorNode: currentSelectionInside ? pageTextNode : outsideNode,
            toString: () => currentSelection,
          }
        : { isCollapsed: true, anchorNode: null, toString: () => "" },
  })
  findBar.setEnabled(true)

  return {
    doc,
    container,
    eventBus,
    findBar,
    findForm,
    findInput,
    findCount,
    findMatchCaseButton,
    findEntireWordButton,
    findPreviousButton,
    findNextButton,
    findCloseButton,
    findToggleButton,
    setSelection(text, inside = true) {
      currentSelection = text
      currentSelectionInside = inside
    },
  }
}

test("typing dispatches debounced find and erasing immediately clears highlights", () => {
  const h = createHarness()
  h.findBar.open()

  h.findInput.value = "BRCA1"
  h.findInput.dispatchEvent("input")
  const searchEvent = h.eventBus.dispatched.at(-1)
  assert.equal(searchEvent.name, "find")
  assert.equal(searchEvent.payload.type, "")
  assert.equal(searchEvent.payload.query, "BRCA1")
  assert.equal(searchEvent.payload.highlightAll, true)
  assert.equal(searchEvent.payload.findPrevious, false)

  h.eventBus.dispatch("updatefindcontrolstate", {
    state: FIND_STATE.FOUND,
    matchesCount: { current: 1, total: 4 },
    rawQuery: "BRCA1",
  })
  assert.equal(h.findCount.textContent, "1 / 4")
  assert.equal(h.findNextButton.disabled, false)
  assert.equal(h.findPreviousButton.disabled, false)

  // Erasing the string must immediately dispatch a clear find command, not return early.
  h.findInput.value = ""
  h.findInput.dispatchEvent("input")
  const clearEvent = h.eventBus.dispatched.at(-1)
  assert.equal(clearEvent.name, "find")
  assert.equal(clearEvent.payload.type, "clear")
  assert.equal(clearEvent.payload.query, "")
  assert.equal(h.findCount.textContent, "")
  assert.equal(h.findForm.dataset.findState, undefined)
  assert.equal(h.findNextButton.disabled, true)
  assert.equal(h.findPreviousButton.disabled, true)

  // Controller acknowledging the clear with FOUND + empty query keeps count blank.
  h.eventBus.dispatch("updatefindcontrolstate", {
    state: FIND_STATE.FOUND,
    matchesCount: { current: 0, total: 0 },
    rawQuery: "",
  })
  assert.equal(h.findCount.textContent, "")
})

test("arrows, Enter/Shift+Enter, F3, and Ctrl+G dispatch type 'again' with exact direction", () => {
  const h = createHarness()
  h.findBar.open()
  h.findInput.value = "TP53"
  h.findInput.dispatchEvent("input")
  h.eventBus.dispatched.length = 0

  h.findNextButton.dispatchEvent("click")
  h.findPreviousButton.dispatchEvent("click")
  h.findInput.dispatchEvent("keydown", { key: "Enter", shiftKey: false })
  h.findInput.dispatchEvent("keydown", { key: "Enter", shiftKey: true })
  h.doc.dispatchKeydown({ key: "F3", shiftKey: false })
  h.doc.dispatchKeydown({ key: "F3", shiftKey: true })
  h.doc.dispatchKeydown({ key: "g", ctrlKey: true, shiftKey: false })
  h.doc.dispatchKeydown({ key: "G", ctrlKey: true, shiftKey: true })

  assert.deepEqual(
    h.eventBus.dispatched.map((e) => [e.name, e.payload.type, e.payload.findPrevious]),
    [
      ["find", "again", false],
      ["find", "again", true],
      ["find", "again", false],
      ["find", "again", true],
      ["find", "again", false],
      ["find", "again", true],
      ["find", "again", false],
      ["find", "again", true],
    ],
  )
})

test("Escape and close dispatch findbarclose, restore focus, and reopening restores highlights", () => {
  const h = createHarness()
  h.doc.dispatchKeydown({ key: "f", ctrlKey: true })
  assert.equal(h.findForm.hidden, false)
  assert.equal(h.findToggleButton.getAttribute("aria-expanded"), "true")
  assert.equal(h.doc.activeElement, h.findInput)

  h.findInput.value = "BRCA2"
  h.findInput.dispatchEvent("input")
  h.eventBus.dispatch("updatefindcontrolstate", {
    state: FIND_STATE.FOUND,
    matchesCount: { current: 2, total: 5 },
    rawQuery: "BRCA2",
  })
  h.eventBus.dispatched.length = 0

  const esc = h.doc.dispatchKeydown({ key: "Escape" })
  assert.equal(esc.defaultPrevented, true)
  assert.equal(h.findForm.hidden, true)
  assert.equal(h.findToggleButton.getAttribute("aria-expanded"), "false")
  assert.equal(h.doc.activeElement, h.container)
  assert.deepEqual(h.container.focusCalls.at(-1), { preventScroll: true })
  assert.equal(h.eventBus.dispatched.at(-1).name, "findbarclose")

  // Re-opening restores highlights without jumping to the next match.
  h.eventBus.dispatched.length = 0
  h.doc.dispatchKeydown({ key: "f", ctrlKey: true })
  assert.equal(h.findForm.hidden, false)
  assert.equal(h.findInput.selected, true)
  assert.equal(h.eventBus.dispatched.at(-1).name, "find")
  assert.equal(h.eventBus.dispatched.at(-1).payload.type, "highlightallchange")
  assert.equal(h.eventBus.dispatched.at(-1).payload.query, "BRCA2")
})

test("Ctrl+F pre-fills from PDF text selection and searches immediately", () => {
  const h = createHarness({ selectionText: "  BRCA1\nvariant  ", selectionInsideContainer: true })
  const evt = h.doc.dispatchKeydown({ key: "f", ctrlKey: true })
  assert.equal(evt.defaultPrevented, true)
  assert.equal(h.findInput.value, "BRCA1 variant")
  const dispatched = h.eventBus.dispatched.at(-1)
  assert.equal(dispatched.name, "find")
  assert.equal(dispatched.payload.type, "again")
  assert.equal(dispatched.payload.query, "BRCA1 variant")
})

test("PENDING does not flash 0 / 0, NOT_FOUND disables navigation, and close ignores findbarclose reset", () => {
  const h = createHarness()
  h.findBar.open()
  h.findInput.value = "nonexistent"
  h.findInput.dispatchEvent("input")

  h.eventBus.dispatch("updatefindcontrolstate", {
    state: FIND_STATE.PENDING,
    matchesCount: { current: 0, total: 0 },
    rawQuery: "nonexistent",
  })
  assert.equal(h.findCount.textContent, "…")
  assert.equal(h.findForm.dataset.findState, "pending")
  assert.equal(h.findNextButton.disabled, true)

  h.eventBus.dispatch("updatefindcontrolstate", {
    state: FIND_STATE.NOT_FOUND,
    matchesCount: { current: 0, total: 0 },
    rawQuery: "nonexistent",
  })
  assert.equal(h.findCount.textContent, "0 / 0")
  assert.equal(h.findForm.dataset.findState, "not-found")
  assert.equal(h.findNextButton.disabled, true)
  assert.equal(h.findPreviousButton.disabled, true)

  // Closing emits findbarclose, which causes PDFFindController to emit FOUND + 0/0.
  // Because the bar is closed, that synthetic event must not erase the not-found state.
  h.findBar.close()
  h.eventBus.dispatch("updatefindcontrolstate", {
    state: FIND_STATE.FOUND,
    matchesCount: { current: 0, total: 0 },
    rawQuery: "nonexistent",
  })
  assert.equal(h.findCount.textContent, "0 / 0")
  assert.equal(h.findForm.dataset.findState, "not-found")
})

test("Match case and Whole words toggle flags and re-run search immediately", () => {
  const h = createHarness()
  h.findBar.open()
  h.findInput.value = "met"
  h.findInput.dispatchEvent("input")
  h.eventBus.dispatched.length = 0

  h.findMatchCaseButton.dispatchEvent("click")
  assert.equal(h.findMatchCaseButton.getAttribute("aria-pressed"), "true")
  assert.equal(h.eventBus.dispatched.at(-1).payload.type, "casesensitivitychange")
  assert.equal(h.eventBus.dispatched.at(-1).payload.caseSensitive, true)
  assert.equal(h.eventBus.dispatched.at(-1).payload.entireWord, false)

  h.findEntireWordButton.dispatchEvent("click")
  assert.equal(h.findEntireWordButton.getAttribute("aria-pressed"), "true")
  assert.equal(h.eventBus.dispatched.at(-1).payload.type, "entirewordchange")
  assert.equal(h.eventBus.dispatched.at(-1).payload.caseSensitive, true)
  assert.equal(h.eventBus.dispatched.at(-1).payload.entireWord, true)
})

test("IME composition defers search until compositionend and ignores Enter while composing", () => {
  const h = createHarness()
  h.findBar.open()
  h.eventBus.dispatched.length = 0

  h.findInput.dispatchEvent("compositionstart")
  h.findInput.value = "がん"
  h.findInput.dispatchEvent("input", { isComposing: true })
  h.findInput.dispatchEvent("keydown", { key: "Enter", isComposing: true })
  assert.equal(h.eventBus.dispatched.length, 0)

  h.findInput.dispatchEvent("compositionend")
  assert.equal(h.eventBus.dispatched.length, 1)
  assert.equal(h.eventBus.dispatched[0].payload.query, "がん")
})

test("resetDocument and setEnabled(false) close and clear find state", () => {
  const h = createHarness()
  h.findBar.open()
  h.findInput.value = "BRCA1"
  h.findInput.dispatchEvent("input")
  h.eventBus.dispatch("updatefindcontrolstate", {
    state: FIND_STATE.FOUND,
    matchesCount: { current: 1, total: 3 },
    rawQuery: "BRCA1",
  })

  h.findBar.resetDocument()
  assert.equal(h.findForm.hidden, true)
  assert.equal(h.findInput.value, "")
  assert.equal(h.findCount.textContent, "")
  assert.equal(h.findNextButton.disabled, true)

  h.findBar.setEnabled(false)
  const evt = h.doc.dispatchKeydown({ key: "f", ctrlKey: true })
  assert.equal(evt.defaultPrevented, false)
  assert.equal(h.findForm.hidden, true)
})
