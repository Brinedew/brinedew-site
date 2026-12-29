;(() => {
  const MANIFEST_URL = "/static/intro-maps/manifest.json?v=3"
  const ICON_STYLE_COOKIE_KEY = "brinedew_intro_map_icon_style"
  const ICON_STYLE_STORAGE_KEY = "brinedew.introMap.iconStyle.v1"
  const SESSION_PRESENCE_COOKIE = "brinedew_session_present"
  let manifestPromise = null
  let accountIconStyleSyncPromise = null
  const framesByPath = new Map()
  const iconStyleListeners = new Set()

  function readCookie(name) {
    try {
      const parts = String(document.cookie || "").split(/;\s*/)
      for (const part of parts) {
        const idx = part.indexOf("=")
        if (idx >= 0 && part.slice(0, idx) === name) {
          return decodeURIComponent(part.slice(idx + 1))
        }
      }
    } catch {}
    return ""
  }

  function normalizeIconStyle(val) {
    return String(val || "")
      .trim()
      .toLowerCase() === "iconoplasm"
      ? "iconoplasm"
      : "hgnc"
  }

  function readSavedIconStyle() {
    const cookieVal = readCookie(ICON_STYLE_COOKIE_KEY)
    if (cookieVal) return normalizeIconStyle(cookieVal)
    try {
      const stored = window.localStorage.getItem(ICON_STYLE_STORAGE_KEY)
      if (stored) return normalizeIconStyle(stored)
    } catch {}
    return "hgnc"
  }

  function writeSavedIconStyle(style, source) {
    const next = normalizeIconStyle(style)
    try {
      window.localStorage.setItem(ICON_STYLE_STORAGE_KEY, next)
    } catch {}
    try {
      const host = String(window.location.hostname || "").toLowerCase()
      const base = `${ICON_STYLE_COOKIE_KEY}=${encodeURIComponent(next)}; Path=/; SameSite=Lax; Max-Age=31536000`
      document.cookie = base
      if (host === "brinedew.bio" || host.endsWith(".brinedew.bio")) {
        document.cookie = `${base}; Domain=.brinedew.bio`
      }
    } catch {}
    notifyIconStyleListeners(next, source || "local")
    return next
  }

  function notifyIconStyleListeners(style, source) {
    for (const cb of iconStyleListeners) {
      try {
        cb(style, source)
      } catch {}
    }
    for (const frame of framesByPath.values()) {
      try {
        frame.contentWindow?.postMessage(
          { type: "intro-map-options", hgnc: style === "hgnc" },
          window.location.origin,
        )
      } catch {}
    }
  }

  function hasSessionPresence() {
    return readCookie(SESSION_PRESENCE_COOKIE) === "1"
  }

  function persistAccountIconStyle(style) {
    if (!hasSessionPresence()) return
    fetch("/api/auth/preferences", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intro_map_icon_style: normalizeIconStyle(style) }),
    }).catch(() => {})
  }

  function syncAccountIconStyleOnce() {
    if (!hasSessionPresence()) return Promise.resolve(readSavedIconStyle())
    if (accountIconStyleSyncPromise) return accountIconStyleSyncPromise
    accountIconStyleSyncPromise = fetch("/api/auth/me", {
      credentials: "include",
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (!payload?.authenticated || !payload?.user?.intro_map_icon_style) {
          return readSavedIconStyle()
        }
        const serverStyle = normalizeIconStyle(payload.user.intro_map_icon_style)
        if (serverStyle !== readSavedIconStyle()) {
          writeSavedIconStyle(serverStyle, "account-sync")
        }
        return serverStyle
      })
      .catch(() => readSavedIconStyle())
    return accountIconStyleSyncPromise
  }

  function buildSwitchControl({ labelText, titleText, checked, onChange }) {
    const label = document.createElement("label")
    label.className = "brd-switch-control intro-stage-switch"
    if (titleText) label.title = titleText

    const text = document.createElement("span")
    text.className = "brd-switch-label"
    text.textContent = labelText

    const track = document.createElement("span")
    track.className = "brd-switch"

    const input = document.createElement("input")
    input.type = "checkbox"
    input.setAttribute("role", "switch")
    input.checked = Boolean(checked)
    input.addEventListener("change", () => onChange(Boolean(input.checked)))

    const slider = document.createElement("span")
    slider.className = "brd-switch-slider"
    slider.setAttribute("aria-hidden", "true")

    track.append(input, slider)
    label.append(text, track)
    return { label, input }
  }

  function appendQuery(baseUrl, paramsObj) {
    const pairs = Object.entries(paramsObj || {})
      .filter(([, v]) => v !== undefined && v !== null && v !== "")
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    if (!pairs.length) return baseUrl
    return baseUrl + (baseUrl.includes("?") ? "&" : "?") + pairs.join("&")
  }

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
    if (!data || typeof data !== "object") return
    if (data.type === "intro-map-icon-style" && typeof data.style === "string") {
      const next = writeSavedIconStyle(data.style, "iframe-toggle")
      persistAccountIconStyle(next)
      return
    }
    if (data.type !== "intro-map-height" || typeof data.height !== "number") return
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
    if (el.closest(".intro-stage-rail")) {
      el.dataset.introMapChecked = "1"
      return
    }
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

    const initialHgnc = readSavedIconStyle() === "hgnc"
    const frameUrl = appendQuery(entry.html, {
      chapter: entry.chapter,
      hgnc: initialHgnc ? "1" : "0",
    })

    const openLink = document.createElement("a")
    openLink.className = "intro-map-link"
    openLink.href = frameUrl
    openLink.target = "_blank"
    openLink.rel = "noopener"
    openLink.textContent = "Full screen \u2197"

    actions.append(toggle, openLink)
    bar.append(actions)

    const frame = document.createElement("iframe")
    frame.className = "intro-map-frame"
    frame.src = frameUrl
    frame.title = chapterTitle || entry.title
    frame.loading = "lazy"
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin")
    framesByPath.set(frameUrl, frame)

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

  let stageCleanup = null

  function cleanupStage() {
    if (typeof stageCleanup === "function") {
      stageCleanup()
      stageCleanup = null
    }
    document.body.classList.remove("intro-has-stage")
  }

  function cleanHeadingText(h) {
    if (!h) return ""
    const clone = h.cloneNode(true)
    clone.querySelectorAll('a[role="anchor"], .header-anchor').forEach((a) => a.remove())
    return (clone.textContent || "").replace(/\s+/g, " ").trim()
  }

  function extractMapFromNode(node, manifest) {
    const imgs = node.matches?.("img, object")
      ? [node]
      : Array.from(node.querySelectorAll?.("img, object") || [])
    for (const el of imgs) {
      const rawSrc = el.getAttribute("src") || el.getAttribute("data") || ""
      const m = rawSrc.match(/(?:^|\/)(?:attachments)\/(intro-[a-z0-9-]+-map-v\d+\.svg)(?:[?#]|$)/i)
      if (!m) continue
      const key = m[1].toLowerCase()
      const entry = manifest[key]
      if (entry && entry.interactive && entry.html) {
        return { kind: "iframe", key, html: entry.html, svgSrc: rawSrc, entry }
      }
    }
    return null
  }

  function setupIntroStage(manifest) {
    if (document.body.dataset.wikiClass !== "Intro") {
      cleanupStage()
      return
    }
    if (document.querySelector(".intro-stage")) return

    const quartzBody = document.getElementById("quartz-body")
    const center = quartzBody?.querySelector(":scope > .center")
    const article = center?.querySelector("article")
    if (!quartzBody || !center || !article) return

    // Locate "## Chapter 2..." heading
    const allH2s = Array.from(article.querySelectorAll("h2"))
    const ch2Heading = allH2s.find((h) => /^Chapter\s+2\b/i.test(cleanHeadingText(h)))
    if (!ch2Heading || !ch2Heading.parentElement) return

    const ch2Parent = ch2Heading.parentElement
    const isLockedContainer = ch2Parent.classList.contains("draft-locked")

    // Capture last Chapter 1 overview SVG as fallback if Chapter 2 has no Grand Map of its own (mTOR, G1-S)
    let ch1FallbackSvg = null
    const allBeforeSvgs = Array.from(article.querySelectorAll('img[src*=".svg"]')).filter(
      (img) => ch2Heading.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_PRECEDING,
    )
    if (allBeforeSvgs.length) {
      ch1FallbackSvg = allBeforeSvgs[allBeforeSvgs.length - 1].getAttribute("src")
    }

    // Collect every sibling from Chapter 2 onward and partition by <h2>
    const siblings = []
    let cursor = ch2Heading
    while (cursor) {
      const next = cursor.nextSibling
      siblings.push(cursor)
      cursor = next
    }

    const chapters = []
    let current = null
    for (const node of siblings) {
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === "H2") {
        const headingText = cleanHeadingText(node)
        const numMatch = headingText.match(/^Chapter\s+(\d+)\b/i)
        current = {
          id: node.id || "",
          headingText,
          chapterNum: numMatch ? numMatch[1] : null,
          nodes: [node],
          ownAsset: null,
          asset: null,
        }
        chapters.push(current)
      } else if (current) {
        current.nodes.push(node)
      }
    }
    if (!chapters.length) return

    let hasAnyInteractive = false
    for (const ch of chapters) {
      for (const n of ch.nodes) {
        if (n.nodeType !== Node.ELEMENT_NODE) continue
        const found = extractMapFromNode(n, manifest)
        if (found) {
          ch.ownAsset = found
          hasAnyInteractive = true
        }
      }
    }
    if (!hasAnyInteractive) return

    // Resolve each chapter's sticky stage asset (inherit nearest prior map, or Ch 1 overview SVG for Ch 2)
    let lastAsset = null
    for (const ch of chapters) {
      if (ch.ownAsset) {
        ch.asset = ch.ownAsset
        lastAsset = ch.ownAsset
      } else if (lastAsset) {
        ch.asset = lastAsset
      } else if (ch1FallbackSvg) {
        ch.asset = { kind: "svg", key: ch1FallbackSvg, svgSrc: ch1FallbackSvg }
      }
    }

    // Build Band 2: full-width 2-column sticky stage
    const stage = document.createElement("section")
    stage.className = isLockedContainer ? "intro-stage draft-locked" : "intro-stage"
    stage.setAttribute("aria-label", "Interactive chapter walkthrough")

    const grid = document.createElement("div")
    grid.className = "intro-stage-grid"

    const stageArticle = document.createElement("article")
    stageArticle.className = "intro-stage-article popover-hint"

    const prose = document.createElement("div")
    prose.className = "intro-stage-prose markdown-preview-view markdown-rendered"

    const sectionEls = chapters.map((ch, idx) => {
      const sec = document.createElement("section")
      sec.className = "intro-chapter-section"
      sec.dataset.chapterIdx = String(idx)
      for (const n of ch.nodes) sec.appendChild(n)
      prose.appendChild(sec)
      return sec
    })
    stageArticle.appendChild(prose)

    // Right sticky map rail
    const rail = document.createElement("aside")
    rail.className = "intro-stage-rail"
    rail.setAttribute("aria-label", "Chapter pathway map")

    const card = document.createElement("div")
    card.className = "intro-stage-card"

    const bar = document.createElement("div")
    bar.className = "intro-stage-bar"

    const stageTitle = document.createElement("span")
    stageTitle.className = "intro-stage-title"

    const controls = document.createElement("div")
    controls.className = "intro-stage-controls"

    const pillsWrap = document.createElement("div")
    pillsWrap.className = "intro-stage-pills"
    const pillButtons = []
    chapters.forEach((ch, idx) => {
      if (!ch.chapterNum) return
      const pill = document.createElement("button")
      pill.type = "button"
      pill.className = "intro-stage-pill"
      pill.textContent = ch.chapterNum
      pill.title = ch.headingText
      pill.addEventListener("click", () => {
        sectionEls[idx].scrollIntoView({ behavior: "smooth", block: "start" })
      })
      pillsWrap.appendChild(pill)
      pillButtons.push({ idx, el: pill })
    })

    const focusSwitch = buildSwitchControl({
      labelText: "Focus",
      titleText: "Dim earlier chapters to highlight newly introduced genes",
      checked: true,
      onChange: (checked) => {
        focusMode = checked
        const ch = chapters[activeIdx]
        const rec = ch && ch.asset ? panesByKey.get(paneKeyFor(ch.asset)) : null
        if (rec) sendOptionsToFrame(rec)
        if (rec && ch) applyStaticMode(rec, ch)
      },
    })

    const iconoplasmSwitch = buildSwitchControl({
      labelText: "Iconoplasm",
      titleText: "Off shows plain HGNC symbol boxes (default). On shows Iconoplasm portraits.",
      checked: readSavedIconStyle() === "iconoplasm",
      onChange: (checked) => {
        hgncMode = !checked
        const nextStyle = writeSavedIconStyle(hgncMode ? "hgnc" : "iconoplasm", "stage-toggle")
        persistAccountIconStyle(nextStyle)
        const ch = chapters[activeIdx]
        for (const rec of panesByKey.values()) {
          sendOptionsToFrame(rec)
        }
        const activeRec = ch && ch.asset ? panesByKey.get(paneKeyFor(ch.asset)) : null
        if (activeRec && ch) applyStaticMode(activeRec, ch)
      },
    })

    const staticBtn = document.createElement("button")
    staticBtn.type = "button"
    staticBtn.className = "intro-map-btn"
    staticBtn.textContent = "Static SVG"

    const fullLink = document.createElement("a")
    fullLink.className = "intro-map-link"
    fullLink.target = "_blank"
    fullLink.rel = "noopener"
    fullLink.textContent = "Full screen \u2197"

    if (pillButtons.length > 1) controls.appendChild(pillsWrap)
    controls.append(focusSwitch.label, iconoplasmSwitch.label, staticBtn, fullLink)
    bar.append(stageTitle, controls)

    const viewport = document.createElement("div")
    viewport.className = "intro-stage-viewport"

    card.append(bar, viewport)
    rail.appendChild(card)
    grid.append(stageArticle, rail)
    stage.appendChild(grid)

    // Move .center's trailing <hr> and .page-footer (Categories) into <footer> so they
    // never appear stranded between Chapter 1 and Chapter 2.
    const footerEl = quartzBody.querySelector(":scope > footer")
    const centerHr = center.querySelector(":scope > hr")
    const pageFooter = center.querySelector(":scope > .page-footer")
    if (footerEl && (centerHr || pageFooter)) {
      const afterWrap = document.createElement("div")
      afterWrap.className = "intro-stage-after"
      if (centerHr) afterWrap.appendChild(centerHr)
      if (pageFooter) afterWrap.appendChild(pageFooter)
      footerEl.insertBefore(afterWrap, footerEl.firstChild)
    }

    if (footerEl) {
      quartzBody.insertBefore(stage, footerEl)
    } else {
      quartzBody.appendChild(stage)
    }

    document.body.classList.add("intro-has-stage")

    // Pane cache keyed by master HTML path so one single live iframe unmasks
    // chapters in place via postMessage (0px shift, zero reload flicker).
    const panesByKey = new Map()
    let activeIdx = -1
    let staticMode = false
    let hgncMode = readSavedIconStyle() === "hgnc"
    let focusMode = true

    function paneKeyFor(asset) {
      return asset.kind === "iframe" ? asset.html : asset.key
    }

    function sendChapterToFrame(record, chapterVal) {
      if (!record || !record.iframe || !chapterVal) return
      record.desiredChapter = chapterVal
      try {
        record.iframe.contentWindow?.postMessage(
          { type: "intro-map-chapter", chapter: chapterVal },
          window.location.origin,
        )
      } catch {}
    }

    function sendOptionsToFrame(record) {
      if (!record || !record.iframe) return
      try {
        record.iframe.contentWindow?.postMessage(
          { type: "intro-map-options", hgnc: hgncMode, focus: focusMode },
          window.location.origin,
        )
      } catch {}
    }

    function ensurePane(asset, initialChapter) {
      if (!asset) return null
      const pKey = paneKeyFor(asset)
      if (panesByKey.has(pKey)) return panesByKey.get(pKey)

      const pane = document.createElement("div")
      pane.className = "intro-stage-pane"
      let iframe = null
      let img = null
      const record = {
        pane,
        iframe: null,
        img: null,
        asset,
        desiredChapter: initialChapter || asset.entry?.chapter || null,
      }

      if (asset.kind === "iframe") {
        iframe = document.createElement("iframe")
        iframe.src = appendQuery(asset.html, {
          stage: "1",
          chapter: record.desiredChapter,
          hgnc: hgncMode ? "1" : "0",
          focus: focusMode ? "1" : "0",
        })
        iframe.title = asset.entry?.title || "Pathway map"
        iframe.setAttribute("sandbox", "allow-scripts allow-same-origin")
        iframe.addEventListener("load", () => {
          if (record.desiredChapter) sendChapterToFrame(record, record.desiredChapter)
          sendOptionsToFrame(record)
        })
        pane.appendChild(iframe)

        img = document.createElement("img")
        img.dataset.introMapChecked = "1"
        img.src = asset.svgSrc
        img.alt = asset.entry?.title || "Pathway map"
        img.style.display = "none"
        pane.appendChild(img)
      } else {
        img = document.createElement("img")
        img.dataset.introMapChecked = "1"
        img.src = asset.svgSrc
        img.alt = "Pathway overview"
        pane.appendChild(img)
      }

      record.iframe = iframe
      record.img = img
      viewport.appendChild(pane)
      panesByKey.set(pKey, record)
      return record
    }

    function applyStaticMode(record, ch) {
      if (!record) return
      const asset = ch?.asset || record.asset
      if (asset.kind !== "iframe") {
        focusSwitch.label.style.display = "none"
        iconoplasmSwitch.label.style.display = "none"
        staticBtn.style.display = "none"
        fullLink.style.display = "none"
        return
      }
      const targetChapter = ch?.chapterNum ? Number(ch.chapterNum) : asset.entry?.chapter || null
      focusSwitch.label.style.display = staticMode ? "none" : ""
      iconoplasmSwitch.label.style.display = staticMode ? "none" : ""
      staticBtn.style.display = ""
      fullLink.style.display = ""
      fullLink.href = appendQuery(asset.html, {
        chapter: targetChapter,
        hgnc: hgncMode ? "1" : "0",
        focus: focusMode ? "1" : "0",
      })
      staticBtn.textContent = staticMode ? "Interactive" : "Static SVG"
      if (record.img && asset.svgSrc && record.img.getAttribute("src") !== asset.svgSrc) {
        record.img.src = asset.svgSrc
      }
      if (record.iframe) record.iframe.style.display = staticMode ? "none" : "block"
      if (record.img) record.img.style.display = staticMode ? "block" : "none"
    }

    function activateChapter(idx) {
      if (idx === activeIdx || idx < 0 || idx >= chapters.length) return
      activeIdx = idx
      const ch = chapters[idx]
      stageTitle.textContent = ch.headingText

      // Highlight matching chapter pill (or last numbered pill on "See also")
      let activePillIdx = idx
      if (!ch.chapterNum && pillButtons.length) {
        activePillIdx = pillButtons[pillButtons.length - 1].idx
      }
      for (const p of pillButtons) {
        p.el.setAttribute("aria-current", p.idx === activePillIdx ? "true" : "false")
      }

      const targetChapter = ch.chapterNum ? Number(ch.chapterNum) : ch.asset?.entry?.chapter || null
      const record = ensurePane(ch.asset, targetChapter)
      for (const rec of panesByKey.values()) {
        rec.pane.classList.toggle("is-active", rec === record)
      }
      if (record && ch.asset?.kind === "iframe" && targetChapter) {
        sendChapterToFrame(record, targetChapter)
        sendOptionsToFrame(record)
      }
      applyStaticMode(record, ch)
    }

    const onIconStyleChange = (nextStyle) => {
      hgncMode = normalizeIconStyle(nextStyle) === "hgnc"
      iconoplasmSwitch.input.checked = !hgncMode
      for (const rec of panesByKey.values()) {
        sendOptionsToFrame(rec)
      }
      const ch = chapters[activeIdx]
      const rec = ch && ch.asset ? panesByKey.get(paneKeyFor(ch.asset)) : null
      if (rec && ch) applyStaticMode(rec, ch)
    }
    iconStyleListeners.add(onIconStyleChange)
    const onExternalStyleEvent = (ev) => {
      if (ev?.detail?.style) onIconStyleChange(ev.detail.style)
    }
    document.addEventListener("intromapiconstylechange", onExternalStyleEvent)

    staticBtn.addEventListener("click", () => {
      staticMode = !staticMode
      const ch = chapters[activeIdx]
      if (ch && ch.asset) applyStaticMode(panesByKey.get(paneKeyFor(ch.asset)), ch)
    })

    // Deterministic scrollspy on a single viewport trigger line (35% from top) — zero flicker
    let rafPending = false
    function isStageVisible() {
      if (!stage.isConnected || window.innerWidth < 1200) return false
      if (isLockedContainer && !document.body.classList.contains("draft-unlocked")) return false
      return true
    }

    function updateActiveFromScroll() {
      rafPending = false
      if (!isStageVisible()) return
      const triggerY = window.innerHeight * 0.35
      let chosen = 0
      for (let i = 0; i < sectionEls.length; i++) {
        const top = sectionEls[i].getBoundingClientRect().top
        if (top <= triggerY) chosen = i
        else break
      }
      activateChapter(chosen)
    }

    function onScrollOrResize() {
      if (rafPending) return
      rafPending = true
      requestAnimationFrame(updateActiveFromScroll)
    }

    // Activate immediately when draftGate.inline.ts adds body.draft-unlocked
    const unlockObserver = new MutationObserver(() => {
      if (isStageVisible() && activeIdx < 0) updateActiveFromScroll()
    })
    unlockObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] })

    window.addEventListener("scroll", onScrollOrResize, { passive: true })
    window.addEventListener("resize", onScrollOrResize, { passive: true })
    stageCleanup = () => {
      unlockObserver.disconnect()
      iconStyleListeners.delete(onIconStyleChange)
      document.removeEventListener("intromapiconstylechange", onExternalStyleEvent)
      window.removeEventListener("scroll", onScrollOrResize)
      window.removeEventListener("resize", onScrollOrResize)
    }

    if (isStageVisible()) {
      updateActiveFromScroll()
    } else {
      stageTitle.textContent = chapters[0].headingText
    }
  }

  function scan() {
    const targets = document.querySelectorAll(
      'img[src*="intro-"][src*="-map-v"], object[data*="intro-"][data*="-map-v"]',
    )
    if (!targets.length) {
      if (document.body.dataset.wikiClass !== "Intro") cleanupStage()
      return
    }
    loadManifest().then((manifest) => {
      targets.forEach((el) => enhanceTarget(el, manifest))
      setupIntroStage(manifest)
      void syncAccountIconStyleOnce()
    })
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scan)
  } else {
    scan()
  }
  document.addEventListener("nav", () => {
    if (!document.querySelector(".intro-stage")) {
      cleanupStage()
    }
    scan()
  })
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true })
})()
