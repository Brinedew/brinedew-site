import { classifyTableScrollState, resolveTableScrollLabel } from "./tableScroll.helpers"

function nearestHeadingText(container: HTMLElement): string | null {
  let cursor: Element | null = container
  while (cursor) {
    let sibling = cursor.previousElementSibling
    while (sibling) {
      if (/^H[1-6]$/.test(sibling.tagName)) return sibling.textContent
      const nestedHeading = sibling.querySelector("h1, h2, h3, h4, h5, h6")
      if (nestedHeading) return nestedHeading.textContent
      sibling = sibling.previousElementSibling
    }
    cursor = cursor.parentElement
    if (!cursor || cursor.tagName === "ARTICLE" || cursor.tagName === "BODY") break
  }
  return null
}

function syncTableScrollClasses(container: HTMLElement): void {
  const state = classifyTableScrollState({
    scrollWidth: container.scrollWidth,
    clientWidth: container.clientWidth,
    scrollLeft: container.scrollLeft,
  })
  container.classList.toggle("is-scrollable", state.isScrollable)
  container.classList.toggle("is-scrolled-x", state.isScrolledX)
  container.classList.toggle("is-scrolled-end", state.isScrolledEnd)

  if (state.isScrollable) {
    if (!container.hasAttribute("tabindex")) {
      container.setAttribute("tabindex", "0")
      container.dataset.scrollTabindex = "true"
      container.setAttribute("role", "region")
      container.setAttribute("aria-label", resolveTableScrollLabel(nearestHeadingText(container)))
    }
  } else if (container.dataset.scrollTabindex === "true") {
    container.removeAttribute("tabindex")
    container.removeAttribute("data-scroll-tabindex")
    container.removeAttribute("role")
    container.removeAttribute("aria-label")
  }
}

document.addEventListener("nav", () => {
  const containers = Array.from(document.querySelectorAll<HTMLElement>(".table-container"))
  if (containers.length === 0) return

  const cleanups: Array<() => void> = []
  const scheduled = new WeakMap<HTMLElement, number>()

  const scheduleSync = (container: HTMLElement) => {
    if (scheduled.has(container)) return
    const raf = window.requestAnimationFrame(() => {
      scheduled.delete(container)
      syncTableScrollClasses(container)
    })
    scheduled.set(container, raf)
  }

  const resizeObserver =
    typeof ResizeObserver === "function"
      ? new ResizeObserver((entries) => {
          for (const entry of entries) {
            const container = entry.target.closest(".table-container") as HTMLElement | null
            if (container) scheduleSync(container)
          }
        })
      : null

  for (const container of containers) {
    syncTableScrollClasses(container)
    const onScroll = () => scheduleSync(container)
    container.addEventListener("scroll", onScroll, { passive: true })
    resizeObserver?.observe(container)
    const table = container.querySelector("table")
    if (table) resizeObserver?.observe(table)
    cleanups.push(() => {
      const pending = scheduled.get(container)
      if (pending !== undefined) {
        window.cancelAnimationFrame(pending)
        scheduled.delete(container)
      }
      container.removeEventListener("scroll", onScroll)
    })
  }

  const onWindowResize = () => {
    for (const container of containers) scheduleSync(container)
  }
  window.addEventListener("resize", onWindowResize, { passive: true })

  window.addCleanup(() => {
    resizeObserver?.disconnect()
    window.removeEventListener("resize", onWindowResize)
    for (const cleanup of cleanups) cleanup()
  })
})
