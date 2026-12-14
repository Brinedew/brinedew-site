import { autoUpdate, computePosition, flip, inline, offset, shift } from "@floating-ui/dom"
import { getFullSlug, pathToRoot } from "../../util/path"
import {
  GlossaryPayloadEntry,
  extractGlossaryIdFromHref,
  matchesGlossaryFilter,
  normalizeGlossaryFilterQuery,
  resolveGlossaryJsonUrl,
  shouldInterceptGlossaryClick,
  summarizeGlossaryFilterCounts,
} from "./glossaryTooltips.helpers"

const OPEN_DELAY_MS = 120
const CLOSE_DELAY_MS = 150
const TOOLTIP_ID = "glossary-tooltip"

let glossaryDataPromise: Promise<Record<string, GlossaryPayloadEntry>> | null = null

function fetchGlossaryData(): Promise<Record<string, GlossaryPayloadEntry>> {
  if (glossaryDataPromise) return glossaryDataPromise
  const slug = getFullSlug(window)
  const url = resolveGlossaryJsonUrl(pathToRoot(slug))
  glossaryDataPromise = fetch(url)
    .then((res) => {
      if (!res.ok) {
        throw new Error(`Failed to fetch glossary (${res.status})`)
      }
      return res.json() as Promise<Record<string, GlossaryPayloadEntry>>
    })
    .catch((err) => {
      glossaryDataPromise = null
      throw err
    })
  return glossaryDataPromise
}

function getOrCreateTooltip(): {
  root: HTMLElement
  termEl: HTMLElement
  bodyEl: HTMLElement
  linkEl: HTMLAnchorElement
  closeBtn: HTMLButtonElement
} {
  let existing = document.getElementById(TOOLTIP_ID)
  if (existing) {
    return {
      root: existing,
      termEl: existing.querySelector(".glossary-tooltip-term") as HTMLElement,
      bodyEl: existing.querySelector(".glossary-tooltip-body") as HTMLElement,
      linkEl: existing.querySelector(".glossary-tooltip-link") as HTMLAnchorElement,
      closeBtn: existing.querySelector(".glossary-tooltip-close") as HTMLButtonElement,
    }
  }

  existing = document.createElement("div")
  existing.id = TOOLTIP_ID
  existing.className = "glossary-tooltip"
  existing.setAttribute("role", "tooltip")
  existing.setAttribute("aria-hidden", "true")

  const head = document.createElement("div")
  head.className = "glossary-tooltip-head"

  const termEl = document.createElement("span")
  termEl.className = "glossary-tooltip-term"

  const actions = document.createElement("div")
  actions.className = "glossary-tooltip-actions"

  const linkEl = document.createElement("a")
  linkEl.className = "glossary-tooltip-link"
  linkEl.textContent = "Glossary ↗"

  const closeBtn = document.createElement("button")
  closeBtn.type = "button"
  closeBtn.className = "glossary-tooltip-close"
  closeBtn.setAttribute("aria-label", "Close definition")
  closeBtn.textContent = "×"

  actions.append(linkEl, closeBtn)
  head.append(termEl, actions)

  const bodyEl = document.createElement("div")
  bodyEl.className = "glossary-tooltip-body"

  existing.append(head, bodyEl)
  document.body.appendChild(existing)

  return { root: existing, termEl, bodyEl, linkEl, closeBtn }
}

function setupGlossaryPageFilter() {
  if (getFullSlug(window).toLowerCase() !== "wiki/glossary") return
  const article = document.querySelector("article")
  if (!article) return
  if (article.querySelector(".glossary-filter")) return

  const entries = Array.from(article.querySelectorAll<HTMLElement>(".glossary-entry"))
  if (entries.length === 0) return

  const headings = Array.from(article.querySelectorAll<HTMLHeadingElement>("h2[id]"))
  const firstHeading = headings[0]
  if (!firstHeading) return

  const filterBar = document.createElement("div")
  filterBar.className = "glossary-filter"

  const input = document.createElement("input")
  input.id = "glossary-filter-input"
  input.type = "search"
  input.className = "glossary-filter-input"
  input.placeholder = "Filter terms or definitions…"
  input.setAttribute("aria-label", "Filter glossary terms")
  input.autocomplete = "off"

  const countEl = document.createElement("span")
  countEl.className = "glossary-filter-count"
  countEl.textContent = summarizeGlossaryFilterCounts(entries.length, entries.length, "")

  const emptyEl = document.createElement("p")
  emptyEl.className = "glossary-filter-empty"
  emptyEl.textContent = "No matching terms."
  emptyEl.hidden = true

  filterBar.append(input, countEl)
  firstHeading.parentNode?.insertBefore(filterBar, firstHeading)
  article.appendChild(emptyEl)

  if (window.location.hash.length > 1) {
    try {
      const targetId = decodeURIComponent(window.location.hash.slice(1))
      document.getElementById(targetId)?.scrollIntoView()
    } catch {
      // ignore malformed URI fragments
    }
  }

  // Map each letter heading to the glossary entries immediately following it until the next h2
  const sectionGroups: Array<{ heading: HTMLHeadingElement; items: HTMLElement[] }> = []
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i]
    const nextH = headings[i + 1]
    const items: HTMLElement[] = []
    let cursor: Element | null = h.nextElementSibling
    while (cursor && cursor !== nextH) {
      if (cursor.classList.contains("glossary-entry")) {
        items.push(cursor as HTMLElement)
      }
      cursor = cursor.nextElementSibling
    }
    sectionGroups.push({ heading: h, items })
  }

  const applyFilter = () => {
    const normalized = normalizeGlossaryFilterQuery(input.value)
    let visibleCount = 0
    for (const entry of entries) {
      const matches = matchesGlossaryFilter(entry.textContent ?? "", normalized)
      entry.hidden = !matches
      if (matches) visibleCount++
    }
    for (const group of sectionGroups) {
      const anyVisible = group.items.some((item) => !item.hidden)
      group.heading.hidden = group.items.length > 0 && !anyVisible
    }
    countEl.textContent = summarizeGlossaryFilterCounts(visibleCount, entries.length, input.value)
    emptyEl.hidden = visibleCount > 0 || entries.length === 0
  }

  const onInput = () => applyFilter()
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && input.value !== "") {
      e.preventDefault()
      input.value = ""
      applyFilter()
    }
  }

  input.addEventListener("input", onInput)
  input.addEventListener("keydown", onKeyDown)
  window.addCleanup(() => {
    input.removeEventListener("input", onInput)
    input.removeEventListener("keydown", onKeyDown)
  })
}

document.addEventListener("nav", () => {
  setupGlossaryPageFilter()

  const termLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>("a.glossary-term"))
  if (termLinks.length === 0) {
    const stale = document.getElementById(TOOLTIP_ID)
    if (stale) {
      stale.classList.remove("active", "pinned")
      stale.setAttribute("aria-hidden", "true")
    }
    return
  }

  const tooltip = getOrCreateTooltip()
  let openTimer: number | null = null
  let closeTimer: number | null = null
  let stopAutoUpdate: (() => void) | null = null
  let activeTrigger: HTMLAnchorElement | null = null
  let pinned = false
  let requestToken = 0

  const clearTimers = () => {
    if (openTimer !== null) {
      window.clearTimeout(openTimer)
      openTimer = null
    }
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer)
      closeTimer = null
    }
  }

  const hideTooltip = () => {
    clearTimers()
    stopAutoUpdate?.()
    stopAutoUpdate = null
    requestToken++
    if (activeTrigger) {
      activeTrigger.removeAttribute("aria-describedby")
      activeTrigger.classList.remove("glossary-term-active")
    }
    activeTrigger = null
    pinned = false
    tooltip.root.classList.remove("active", "pinned")
    tooltip.root.setAttribute("aria-hidden", "true")
  }

  const scheduleClose = () => {
    if (pinned) return
    if (closeTimer !== null) window.clearTimeout(closeTimer)
    closeTimer = window.setTimeout(() => {
      closeTimer = null
      hideTooltip()
    }, CLOSE_DELAY_MS)
  }

  const showForTrigger = async (trigger: HTMLAnchorElement, shouldPin: boolean) => {
    clearTimers()
    stopAutoUpdate?.()
    stopAutoUpdate = null
    const id = trigger.dataset.glossaryId ?? extractGlossaryIdFromHref(trigger.getAttribute("href"))
    if (!id) return

    const token = ++requestToken
    let entries: Record<string, GlossaryPayloadEntry>
    try {
      entries = await fetchGlossaryData()
    } catch {
      return
    }
    if (token !== requestToken || !document.body.contains(trigger)) return

    const entry = entries[id]
    if (!entry) return

    if (activeTrigger && activeTrigger !== trigger) {
      activeTrigger.removeAttribute("aria-describedby")
      activeTrigger.classList.remove("glossary-term-active")
    }

    activeTrigger = trigger
    pinned = shouldPin
    trigger.setAttribute("aria-describedby", TOOLTIP_ID)
    trigger.classList.add("glossary-term-active")

    tooltip.termEl.textContent = entry.term
    tooltip.bodyEl.innerHTML = entry.html
    tooltip.linkEl.href = trigger.href
    tooltip.root.classList.toggle("pinned", shouldPin)
    tooltip.root.classList.add("active")
    tooltip.root.setAttribute("aria-hidden", "false")

    const updatePosition = async () => {
      if (token !== requestToken || !document.body.contains(trigger)) return
      const { x, y, placement } = await computePosition(trigger, tooltip.root, {
        strategy: "fixed",
        placement: "top",
        middleware: [inline(), offset(8), flip({ padding: 12 }), shift({ padding: 12 })],
      })
      if (token !== requestToken) return

      Object.assign(tooltip.root.style, {
        transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`,
      })
      tooltip.root.dataset.placement = placement
    }

    await updatePosition()
    if (token !== requestToken) return
    stopAutoUpdate = autoUpdate(trigger, tooltip.root, () => {
      void updatePosition()
    })
  }

  const onTooltipMouseEnter = () => {
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer)
      closeTimer = null
    }
  }

  const onTooltipMouseLeave = () => {
    scheduleClose()
  }

  const onCloseClick = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const prev = activeTrigger
    hideTooltip()
    if (prev && document.activeElement && tooltip.root.contains(document.activeElement)) {
      prev.focus()
    }
  }

  const onDocumentKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && activeTrigger) {
      const prev = activeTrigger
      const focusInside = tooltip.root.contains(document.activeElement)
      hideTooltip()
      if (focusInside) prev.focus()
    }
  }

  const onDocumentPointerDown = (e: Event) => {
    if (!activeTrigger) return
    const target = e.target as Node | null
    if (!target) return
    if (tooltip.root.contains(target)) return
    if (target instanceof Element && target.closest("a.glossary-term")) return
    hideTooltip()
  }

  const onPreNav = () => hideTooltip()

  tooltip.root.addEventListener("mouseenter", onTooltipMouseEnter)
  tooltip.root.addEventListener("mouseleave", onTooltipMouseLeave)
  tooltip.closeBtn.addEventListener("click", onCloseClick)
  document.addEventListener("keydown", onDocumentKeyDown)
  document.addEventListener("pointerdown", onDocumentPointerDown)
  document.addEventListener("prenav", onPreNav)

  const linkCleanups: Array<() => void> = []
  for (const link of termLinks) {
    const onMouseEnter = () => {
      if (pinned && activeTrigger !== link) return
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer)
        closeTimer = null
      }
      if (activeTrigger === link) return
      if (openTimer !== null) window.clearTimeout(openTimer)
      openTimer = window.setTimeout(() => {
        openTimer = null
        void showForTrigger(link, false)
      }, OPEN_DELAY_MS)
    }

    const onMouseLeave = () => {
      if (openTimer !== null) {
        window.clearTimeout(openTimer)
        openTimer = null
      }
      scheduleClose()
    }

    const onFocusIn = () => {
      if (pinned && activeTrigger !== link) return
      void showForTrigger(link, pinned && activeTrigger === link)
    }

    const onFocusOut = (e: FocusEvent) => {
      if (pinned) return
      const nextTarget = e.relatedTarget as Node | null
      if (nextTarget && tooltip.root.contains(nextTarget)) return
      scheduleClose()
    }

    const onClick = (e: MouseEvent) => {
      if (!shouldInterceptGlossaryClick(e)) return
      e.preventDefault()
      if (activeTrigger === link && pinned) {
        hideTooltip()
      } else {
        void showForTrigger(link, true)
      }
    }

    link.addEventListener("mouseenter", onMouseEnter)
    link.addEventListener("mouseleave", onMouseLeave)
    link.addEventListener("focusin", onFocusIn)
    link.addEventListener("focusout", onFocusOut)
    link.addEventListener("click", onClick)
    linkCleanups.push(() => {
      link.removeEventListener("mouseenter", onMouseEnter)
      link.removeEventListener("mouseleave", onMouseLeave)
      link.removeEventListener("focusin", onFocusIn)
      link.removeEventListener("focusout", onFocusOut)
      link.removeEventListener("click", onClick)
    })
  }

  window.addCleanup(() => {
    hideTooltip()
    tooltip.root.removeEventListener("mouseenter", onTooltipMouseEnter)
    tooltip.root.removeEventListener("mouseleave", onTooltipMouseLeave)
    tooltip.closeBtn.removeEventListener("click", onCloseClick)
    document.removeEventListener("keydown", onDocumentKeyDown)
    document.removeEventListener("pointerdown", onDocumentPointerDown)
    document.removeEventListener("prenav", onPreNav)
    for (const cleanup of linkCleanups) cleanup()
  })
})
