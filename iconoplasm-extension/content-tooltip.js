;(function (root) {
  "use strict"

  function createTooltipShell(options = {}) {
    const documentRef = options.documentRef || root.document
    const windowRef = options.windowRef || root
    const tooltip = documentRef.createElement("div")
    tooltip.className = "iconoplasm-tooltip"
    tooltip.setAttribute("role", "tooltip")

    const portrait = documentRef.createElement("div")
    portrait.className = "iconoplasm-tooltip-portrait"
    const body = documentRef.createElement("div")
    body.className = "iconoplasm-tooltip-body"
    tooltip.append(portrait, body)
    documentRef.body.appendChild(tooltip)

    if (typeof options.applyTooltipTheme === "function") options.applyTooltipTheme()
    windowRef.addEventListener("message", options.onFrameMessage)
    // Some host pages stop click propagation before it reaches an injected
    // tooltip. Capture at the document, where the real click still arrives.
    documentRef.addEventListener(
      "click",
      (event) => {
        if (tooltip.contains(event.target) && typeof options.onTooltipClick === "function") {
          options.onTooltipClick(event)
        }
      },
      true,
    )
    tooltip.addEventListener("keydown", options.onTooltipKeyDown)
    tooltip.addEventListener("mouseenter", options.cancelHideTimer)
    tooltip.addEventListener("mouseleave", options.onTooltipMouseLeave)
    tooltip.tabIndex = 0
    return tooltip
  }

  function createAuthToast(documentRef) {
    const toast = documentRef.createElement("div")
    toast.className = "iconoplasm-auth-toast"
    toast.setAttribute("role", "status")
    toast.setAttribute("aria-live", "polite")
    documentRef.body.appendChild(toast)
    return toast
  }

  const TOAST_TEXT_MAX = 300

  // B-1329: "Large" matches the current 100%-zoom card size (never larger),
  // "Medium" is 2x smaller per linear side (0.5x), and "Small" is 4x smaller
  // per linear side (0.25x). "Auto" follows browser page zoom as before.
  const CARD_SIZE_SIDE_FACTORS = Object.freeze({
    auto: null,
    small: 0.25,
    medium: 0.5,
    large: 1,
  })

  const STATIC_CARD_NATURAL_WIDTHS = Object.freeze({
    simple: 500,
    "lit-archival": 860,
    "image-only": 380,
  })

  function normalizePositiveZoom(rawZoom, min = 0.2, max = 8) {
    const value = Number(rawZoom)
    if (!Number.isFinite(value) || value <= 0) return 1
    return Math.min(max, Math.max(min, value))
  }

  function computeTooltipScale(options = {}) {
    const rawSize = String(options.cardSize || "auto")
      .trim()
      .toLowerCase()
    const normalizedSize = rawSize === "mid" ? "medium" : rawSize
    const targetSideFactor =
      normalizedSize in CARD_SIZE_SIDE_FACTORS ? CARD_SIZE_SIDE_FACTORS[normalizedSize] : null
    const variant = String(options.cardVariant || "image-only")
      .trim()
      .toLowerCase()
    const fallbackWidth =
      STATIC_CARD_NATURAL_WIDTHS[variant] || STATIC_CARD_NATURAL_WIDTHS["image-only"]
    const measuredWidth = Number(options.naturalWidth)
    const naturalWidth =
      Number.isFinite(measuredWidth) && measuredWidth > 0 ? measuredWidth : fallbackWidth

    if (targetSideFactor == null) {
      return Object.freeze({
        isStatic: false,
        targetSideFactor: 1,
        effectiveZoom: 1,
        scale: 1,
        naturalWidth,
      })
    }

    const tabZoom = normalizePositiveZoom(options.tabZoom)
    const visualViewportScale = normalizePositiveZoom(options.visualViewportScale, 0.5, 8)
    const effectiveZoom = tabZoom * visualViewportScale
    let scale = targetSideFactor / effectiveZoom

    const viewportWidth = Number(options.viewportWidth)
    const marginPx = Number.isFinite(Number(options.marginPx))
      ? Math.max(0, Number(options.marginPx))
      : 8
    if (Number.isFinite(viewportWidth) && viewportWidth > 0 && naturalWidth > 0) {
      const maxVisualWidth = Math.max(1, viewportWidth - marginPx * 2)
      if (naturalWidth * scale > maxVisualWidth) {
        scale = maxVisualWidth / naturalWidth
      }
    }

    return Object.freeze({
      isStatic: true,
      targetSideFactor,
      effectiveZoom,
      scale,
      naturalWidth,
    })
  }

  function chooseTooltipViewportPosition(rect, tooltipWidth, tooltipHeight, options = {}) {
    const viewportWidth = Number(options.viewportWidth) || 0
    const viewportHeight = Number(options.viewportHeight) || 0
    const marginPx = Number.isFinite(Number(options.marginPx)) ? Number(options.marginPx) : 8
    const gapPx = Number.isFinite(Number(options.gapPx)) ? Number(options.gapPx) : 8

    const maxLeft = Math.max(marginPx, viewportWidth - tooltipWidth - marginPx)
    let left = rect.left + rect.width / 2 - tooltipWidth / 2
    left = Math.max(marginPx, Math.min(left, maxLeft))

    const availableAbove = Math.max(0, rect.top - marginPx)
    const availableBelow = Math.max(0, viewportHeight - rect.bottom - marginPx)
    const belowFits = availableBelow >= tooltipHeight + gapPx
    const aboveFits = availableAbove >= tooltipHeight + gapPx
    const showBelow = belowFits || (!aboveFits && availableBelow >= availableAbove)
    const rawTop = showBelow ? rect.bottom + gapPx : rect.top - tooltipHeight - gapPx
    const maxTop = Math.max(marginPx, viewportHeight - tooltipHeight - marginPx)
    const top = Math.max(marginPx, Math.min(rawTop, maxTop))

    return { left, top, showBelow }
  }

  // The one writer of the page's transient notice: the login prompt and a refused vote's
  // sentence both come through here, so the element has one timer and a newer notice is never
  // cut short by an older one's. The text is set as text (a refusal's sentence comes from the
  // server's JSON), bounded, and a message that is not text opens no notice at all.
  function showToast(toast, message, options = {}) {
    if (!toast || typeof message !== "string" || !message.trim()) return
    const windowRef = options.windowRef || root
    const durationMs = Math.max(0, Number(options.durationMs) || 2600)
    toast.textContent = message.length > TOAST_TEXT_MAX ? message.slice(0, TOAST_TEXT_MAX) : message
    toast.classList.add("iconoplasm-auth-toast-visible")
    windowRef.clearTimeout(Number(toast.dataset.hideTimer || 0))
    const hideTimerId = windowRef.setTimeout(() => {
      toast.classList.remove("iconoplasm-auth-toast-visible")
      toast.dataset.hideTimer = ""
    }, durationMs)
    toast.dataset.hideTimer = String(hideTimerId)
  }

  function postBackgroundTask(task, options = {}) {
    const windowRef = options.windowRef || root
    const signal = options.signal || null
    const delay = Math.max(0, Number(options.delay) || 0)
    const timeout = Math.max(0, Number(options.timeout) || 1000)
    if (signal && signal.aborted) return Promise.resolve(false)

    if (windowRef.scheduler && typeof windowRef.scheduler.postTask === "function") {
      return windowRef.scheduler
        .postTask(
          () => {
            if (signal && signal.aborted) return false
            task()
            return true
          },
          { priority: "background", delay, ...(signal ? { signal } : {}) },
        )
        .catch((error) => {
          if ((signal && signal.aborted) || (error && error.name === "AbortError")) return false
          throw error
        })
    }

    return new Promise((resolve) => {
      let timeoutId = 0
      let idleId = 0
      let settled = false
      const finish = (ran) => {
        if (settled) return
        settled = true
        if (signal) signal.removeEventListener("abort", onAbort)
        resolve(ran)
      }
      const onAbort = () => {
        if (timeoutId) windowRef.clearTimeout(timeoutId)
        if (idleId && typeof windowRef.cancelIdleCallback === "function") {
          windowRef.cancelIdleCallback(idleId)
        }
        finish(false)
      }
      const run = () => {
        if (signal && signal.aborted) {
          finish(false)
          return
        }
        task()
        finish(true)
      }
      const queueIdle = () => {
        timeoutId = 0
        if (typeof windowRef.requestIdleCallback === "function") {
          idleId = windowRef.requestIdleCallback(run, { timeout })
          return
        }
        run()
      }
      if (signal) signal.addEventListener("abort", onAbort, { once: true })
      timeoutId = windowRef.setTimeout(queueIdle, delay)
    })
  }

  function isFrameRequestCurrent(iframe, requestId) {
    if (!iframe || !iframe.isConnected) return false
    const normalizedRequestId = String(requestId || "")
    if (!normalizedRequestId) return false
    if (!iframe.dataset || iframe.dataset.iconoFrameReady !== "true") {
      return (
        String((iframe.__iconoPendingPayload && iframe.__iconoPendingPayload.requestId) || "") ===
        normalizedRequestId
      )
    }
    return String(iframe.dataset.iconoFrameActiveRequest || "") === normalizedRequestId
  }

  function createAdapterOwnedPortraitState(rawPortraitSrc, cachedPortraitSrc) {
    return Object.freeze({
      requestSrc: String(rawPortraitSrc || "").trim(),
      frameSrc: String(cachedPortraitSrc || "").trim(),
    })
  }

  // ARCHITECTURE FENCE [IPD-008]: the rich hover surface has one permanent browsing
  // context. Pending renders, exact request ownership, and adapter-only hydration live
  // together so initialization retries and A -> B -> A movement cannot revive stale work.
  function createPersistentFrameController(options = {}) {
    const windowRef = options.windowRef || root
    const documentRef = options.documentRef || root.document
    const getHost = typeof options.getHost === "function" ? options.getHost : () => null
    const frameUrl = String(options.frameUrl || "")
    const frameOrigin = String(options.frameOrigin || "")
    const prewarmClass = String(options.prewarmClass || "iconoplasm-tooltip-lit-frame--prewarm")
    const onPostError = typeof options.onPostError === "function" ? options.onPostError : () => {}
    let frame = null
    let imageSerial = 0
    const imageRequests = new Map()

    function sendImageRequest(entry) {
      if (entry.sent || entry.frame !== frame || frame?.dataset.iconoFrameReady !== "true") return
      entry.sent = true
      try {
        frame.contentWindow.postMessage(
          {
            type: "ICONOPLASM_FRAME_LOAD_IMAGE",
            requestId: entry.id,
            url: entry.url,
            timeoutMs: entry.timeoutMs,
          },
          frameOrigin,
        )
      } catch (error) {
        entry.finish(error)
      }
    }

    // Image preparation must happen in the displaying frame's cache partition.
    // The parent still owns source policy/hedging; this RPC only loads/decodes
    // that exact URL, with source identity, deadline and cancellation ownership.
    function loadImage(url, timeoutMs, signal) {
      const activeFrame = ensure()
      if (!activeFrame || imageRequests.size >= 8)
        return Promise.reject(new Error("Card image loader unavailable"))
      return new Promise((resolve, reject) => {
        const id = `image-${++imageSerial}`
        const entry = { id, url, timeoutMs, frame: activeFrame, sent: false, finish }
        const abort = () => {
          const error = new Error("Card image load aborted")
          error.name = "AbortError"
          finish(error)
        }
        const timer = windowRef.setTimeout(
          () => finish(new Error("Card image load timed out")),
          Math.max(250, Number(timeoutMs) || 2500) + 500,
        )
        function finish(error) {
          if (!imageRequests.delete(id)) return
          windowRef.clearTimeout(timer)
          signal?.removeEventListener?.("abort", abort)
          if (error && entry.sent) {
            try {
              entry.frame.contentWindow?.postMessage(
                { type: "ICONOPLASM_FRAME_CANCEL_IMAGE", requestId: id },
                frameOrigin,
              )
            } catch (postError) {
              onPostError(postError)
            }
          }
          if (error) reject(error)
          else resolve(url)
        }
        imageRequests.set(id, entry)
        if (signal?.aborted) return abort()
        signal?.addEventListener?.("abort", abort, { once: true })
        sendImageRequest(entry)
      })
    }

    function acceptImageResult(source, data) {
      if (data?.type !== "ICONOPLASM_FRAME_IMAGE_RESULT") return false
      const entry = imageRequests.get(data.requestId)
      if (!entry || source !== entry.frame.contentWindow || data.url !== entry.url) return false
      entry.finish(data.ok === true ? null : new Error("Card image source failed"))
      return true
    }

    function cancelImages() {
      for (const entry of imageRequests.values())
        entry.finish(new Error("Card image loader disposed"))
    }

    function ensure() {
      if (frame && frame.isConnected) return frame
      cancelImages()
      const host = getHost()
      if (!host || typeof host.appendChild !== "function") return null
      const nextFrame = documentRef.createElement("iframe")
      nextFrame.className = `iconoplasm-tooltip-lit-frame ${prewarmClass}`.trim()
      nextFrame.dataset.iconoFrameReady = "false"
      nextFrame.src = frameUrl
      nextFrame.title = "Iconoplasm hover card preloader"
      nextFrame.scrolling = "no"
      nextFrame.tabIndex = -1
      nextFrame.setAttribute("aria-hidden", "true")
      host.appendChild(nextFrame)
      frame = nextFrame
      return frame
    }

    function park() {
      if (!frame) return null
      frame.classList.add(prewarmClass)
      frame.setAttribute("aria-hidden", "true")
      frame.title = "Iconoplasm hover card preloader"
      return frame
    }

    function show(title) {
      const activeFrame = ensure()
      if (!activeFrame) return null
      activeFrame.classList.remove(prewarmClass)
      activeFrame.removeAttribute("aria-hidden")
      activeFrame.title = String(title || "Gene hover card")
      return activeFrame
    }

    function post(payload) {
      const activeFrame = ensure()
      if (!activeFrame || !activeFrame.isConnected || !activeFrame.contentWindow) return false
      const requestId = String((payload && payload.requestId) || "")
      const symbol = String((payload && payload.symbol) || "")
        .trim()
        .toUpperCase()
      if (!activeFrame.dataset || activeFrame.dataset.iconoFrameReady !== "true") {
        activeFrame.__iconoPendingPayload = payload
        return false
      }
      const previousSymbol = String(activeFrame.dataset.iconoFrameSymbol || "")
        .trim()
        .toUpperCase()
      activeFrame.dataset.iconoFrameActiveRequest = requestId
      if (previousSymbol && symbol && previousSymbol !== symbol) {
        activeFrame.dataset.iconoFrameRenderState = "pending"
      }
      try {
        activeFrame.contentWindow.postMessage(payload, frameOrigin)
        return true
      } catch (error) {
        onPostError(error)
        return false
      }
    }

    function markReady(source) {
      if (!frame || (source && source !== frame.contentWindow)) return false
      frame.dataset.iconoFrameReady = "true"
      const pendingPayload = frame.__iconoPendingPayload
      frame.__iconoPendingPayload = null
      if (pendingPayload) post(pendingPayload)
      for (const entry of imageRequests.values()) sendImageRequest(entry)
      return true
    }

    function isCurrent(requestId) {
      return isFrameRequestCurrent(frame, requestId)
    }

    async function postHydrated(requestId, sourcePromise, createPayload) {
      let source = ""
      try {
        source = String((await sourcePromise) || "").trim()
      } catch (_) {
        return false
      }
      if (!source || !isCurrent(requestId)) return false
      const payload = typeof createPayload === "function" ? createPayload(source) : null
      if (!payload || !isCurrent(requestId)) return false
      post(payload)
      return true
    }

    return Object.freeze({
      ensure,
      park,
      show,
      post,
      markReady,
      isCurrent,
      postHydrated,
      loadImage,
      acceptImageResult,
      cancelImages,
      getFrame: () => frame,
    })
  }

  root.IconoplasmContentTooltip = {
    CARD_SIZE_SIDE_FACTORS,
    STATIC_CARD_NATURAL_WIDTHS,
    computeTooltipScale,
    chooseTooltipViewportPosition,
    createTooltipShell,
    createAuthToast,
    showToast,
    postBackgroundTask,
    isFrameRequestCurrent,
    createAdapterOwnedPortraitState,
    createPersistentFrameController,
  }
})(typeof globalThis !== "undefined" ? globalThis : this)
