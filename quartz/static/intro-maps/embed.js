;(() => {
  const MANIFEST_URL = "/static/intro-maps/manifest.json"
  let manifestPromise = null
  const framesByPath = new Map()

  function loadManifest() {
    if (!manifestPromise) {
      manifestPromise = fetch(MANIFEST_URL)
        .then((res) => (res.ok ? res.json() : {}))
        .catch(() => ({}))
    }
    return manifestPromise
  }

  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin) return
    const data = event.data
    if (!data || data.type !== "intro-map-height" || typeof data.height !== "number") return
    const reported = Math.max(360, Math.ceil(data.height) + 4)
    for (const frame of framesByPath.values()) {
      if (frame.contentWindow === event.source) {
        frame.dataset.measuredHeight = String(reported)
        frame.style.height = `${reported}px`
        return
      }
    }
    if (typeof data.href === "string" && framesByPath.has(data.href)) {
      const frame = framesByPath.get(data.href)
      frame.dataset.measuredHeight = String(reported)
      frame.style.height = `${reported}px`
    }
  })

  function findChapterHeading(el) {
    const scope = el.closest("article") || document.body
    const headings = Array.from(scope.querySelectorAll("h2, h3"))
    let nearestH2 = null
    let nearestH3 = null
    for (const h of headings) {
      if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
        if (h.tagName === "H2") nearestH2 = h
        else nearestH3 = h
      }
    }
    const chosen = nearestH2 || nearestH3
    if (!chosen) return ""
    const clone = chosen.cloneNode(true)
    clone.querySelectorAll('a[role="anchor"], .header-anchor').forEach((a) => a.remove())
    return (clone.textContent || "").replace(/\s+/g, " ").trim()
  }

  function enhanceTarget(el, manifest) {
    if (!el || el.dataset.introMapChecked === "1") return
    el.dataset.introMapChecked = "1"
    const rawSrc = el.getAttribute("src") || el.getAttribute("data") || ""
    const m = rawSrc.match(/(?:^|\/)(?:attachments)\/(intro-[a-z0-9-]+-map-v\d+\.svg)(?:[?#]|$)/i)
    if (!m) return
    const key = m[1].toLowerCase()
    const entry = manifest[key]
    if (!entry || !entry.interactive || !entry.html) return

    const chapterTitle = findChapterHeading(el)

    const wrap = document.createElement("div")
    wrap.className = "intro-map-wrap"

    const bar = document.createElement("div")
    bar.className = "intro-map-bar"

    if (chapterTitle) {
      const title = document.createElement("span")
      title.className = "intro-map-title"
      title.textContent = chapterTitle
      bar.append(title)
    }

    const actions = document.createElement("div")
    actions.className = "intro-map-actions"

    const toggle = document.createElement("button")
    toggle.type = "button"
    toggle.className = "intro-map-btn"
    toggle.textContent = "Static SVG"

    const openLink = document.createElement("a")
    openLink.className = "intro-map-link"
    openLink.href = entry.html
    openLink.target = "_blank"
    openLink.rel = "noopener"
    openLink.textContent = "Full screen \u2197"

    actions.append(toggle, openLink)
    bar.append(actions)

    const frame = document.createElement("iframe")
    frame.className = "intro-map-frame"
    frame.src = entry.html
    frame.title = chapterTitle || entry.title
    frame.loading = "lazy"
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin")
    framesByPath.set(entry.html, frame)

    const aspect = entry.width && entry.height ? entry.height / entry.width : 0.72
    const syncFallbackHeight = () => {
      if (frame.dataset.measuredHeight) return
      const w = wrap.clientWidth || 960
      frame.style.height = `${Math.max(420, Math.round(w * aspect) + 76)}px`
    }

    const parent = el.parentElement
    if (!parent) return
    parent.insertBefore(wrap, el)
    wrap.append(bar, frame, el)
    el.style.display = "none"
    el.style.width = "100%"
    syncFallbackHeight()

    const onResize = () => {
      if (!wrap.isConnected) {
        window.removeEventListener("resize", onResize)
        return
      }
      syncFallbackHeight()
    }
    window.addEventListener("resize", onResize, { passive: true })

    let interactive = true
    toggle.addEventListener("click", () => {
      interactive = !interactive
      frame.style.display = interactive ? "block" : "none"
      el.style.display = interactive ? "none" : "block"
      toggle.textContent = interactive ? "Static SVG" : "Interactive"
    })
  }

  function scan() {
    const targets = document.querySelectorAll(
      'img[src*="intro-"][src*="-map-v"], object[data*="intro-"][data*="-map-v"]',
    )
    if (!targets.length) return
    loadManifest().then((manifest) => {
      targets.forEach((el) => enhanceTarget(el, manifest))
    })
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scan)
  } else {
    scan()
  }
  document.addEventListener("nav", scan)
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true })
})()
