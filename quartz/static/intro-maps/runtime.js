/* Shared runtime for all Brinedew Intro Grand Maps (B-1387):
   - Embedded-mode chrome deduplication & ResizeObserver height sync
   - Universal HGNC boxes toggle for older maps lacking a native toggle
   - Double-click any portrait to open its Iconoplasm page without shifting header layout. */
;(function () {
  var ICONOPLASM_GENE_BASE = "https://iconoplasm.brinedew.bio/gene/"
  var SVG_NS = "http://www.w3.org/2000/svg"
  var isEmbedded = false
  try {
    isEmbedded = window.self !== window.top
  } catch (e) {
    isEmbedded = true
  }
  var isStage = isEmbedded && /[?&]stage=1(?:&|$)/.test(location.search)
  if (isEmbedded) {
    document.documentElement.classList.add("is-embedded")
  }
  if (isStage) {
    document.documentElement.classList.add("is-stage")
  }

  function findMainSvg() {
    var svgs = Array.prototype.slice.call(document.querySelectorAll("svg"))
    if (!svgs.length) return null
    svgs.sort(function (a, b) {
      return b.outerHTML.length - a.outerHTML.length
    })
    return svgs[0]
  }

  function classifyHeader() {
    var header = document.querySelector("header")
    if (!header) return null
    var h1 = header.querySelector("h1")
    if (h1) {
      var cleanTitle = (h1.textContent || "")
        .replace(/^\s*grand\s+map(?:\s+v\d+)?\s*[—–·:-]\s*/i, "")
        .replace(/\s*[—–·:-]\s*grand\s+map(?:\s+v\d+)?\s*$/i, "")
        .trim()
      if (cleanTitle) h1.textContent = cleanTitle
    }
    var hasControls = Boolean(
      header.querySelector("button, input[type='checkbox'], [role='tablist'], [role='tab']"),
    )
    if (!hasControls) {
      header.classList.add("intro-header-title-only")
      return { header: header, hasControls: false }
    }
    header.classList.add("intro-header-has-controls")
    if (h1) {
      var titleGroup = h1.parentElement
      // Hide only the title wrapper (never a parent that also wraps interactive controls)
      if (
        titleGroup &&
        titleGroup !== header &&
        !titleGroup.querySelector("button, input, [role='tablist']")
      ) {
        titleGroup.classList.add("intro-header-title-group")
      } else {
        h1.classList.add("intro-header-title-group")
      }
    }
    return { header: header, hasControls: true }
  }

  function buildUniversalHgncBoxes(svg) {
    var images = svg.querySelectorAll("image[data-gene]")
    images.forEach(function (img) {
      var parent = img.parentNode
      if (!parent || parent.querySelector(".intro-hgnc-box")) return
      var gene = (img.getAttribute("data-gene") || "").trim().toUpperCase()
      if (!gene) return
      var x = parseFloat(img.getAttribute("x") || "0")
      var y = parseFloat(img.getAttribute("y") || "0")
      var w = parseFloat(img.getAttribute("width") || "0")
      var h = parseFloat(img.getAttribute("height") || "0")
      if (!w || !h) return

      // Expand height slightly to encompass the reserved subscript strip underneath
      var boxW = Math.max(w, 54)
      var boxX = x + (w - boxW) / 2
      var boxH = h + 15
      var g = document.createElementNS(SVG_NS, "g")
      g.setAttribute("class", "intro-hgnc-box")

      var rect = document.createElementNS(SVG_NS, "rect")
      rect.setAttribute("x", boxX.toFixed(1))
      rect.setAttribute("y", y.toFixed(1))
      rect.setAttribute("width", boxW.toFixed(1))
      rect.setAttribute("height", boxH.toFixed(1))
      rect.setAttribute("rx", "8")
      rect.setAttribute("fill", "#ffffff")
      rect.setAttribute("stroke", "#475569")
      rect.setAttribute("stroke-width", "1.6")

      var text = document.createElementNS(SVG_NS, "text")
      text.setAttribute("x", (boxX + boxW / 2).toFixed(1))
      text.setAttribute("y", (y + boxH / 2 + 4).toFixed(1))
      text.setAttribute("text-anchor", "middle")
      text.setAttribute(
        "font-family",
        'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      )
      var fs = Math.min(13.5, Math.max(9.5, boxW / Math.max(gene.length * 0.72, 4.4)))
      text.setAttribute("font-size", fs.toFixed(1))
      text.setAttribute("font-weight", "800")
      text.setAttribute("fill", "#0f172a")
      text.textContent = gene

      g.appendChild(rect)
      g.appendChild(text)
      parent.insertBefore(g, img.nextSibling)
    })
  }

  function wireControlsAndIconoplasm(svg, headerInfo) {
    if (!svg) return
    var hasNativeHgnc = Boolean(
      document.querySelector("#btn-mode-toggle, #toggle-hgnc") ||
      svg.querySelector(".hgnc-box, .hgnc-view"),
    )

    if (!hasNativeHgnc) {
      buildUniversalHgncBoxes(svg)
      var hgncBtn = document.createElement("button")
      hgncBtn.type = "button"
      hgncBtn.className = "intro-runtime-btn"
      hgncBtn.id = "intro-universal-hgnc-toggle"
      hgncBtn.setAttribute("aria-pressed", "false")
      hgncBtn.textContent = "HGNC boxes"
      hgncBtn.addEventListener("click", function () {
        var on = svg.classList.toggle("intro-hgnc-universal")
        hgncBtn.setAttribute("aria-pressed", on ? "true" : "false")
      })

      var bar = document.createElement("div")
      bar.className = "intro-map-subbar"
      var right = document.createElement("div")
      right.className = "intro-map-subbar-right"
      right.appendChild(hgncBtn)
      bar.appendChild(right)

      document.body.classList.add("intro-has-subbar")
      if (headerInfo && headerInfo.hasControls && headerInfo.header) {
        headerInfo.header.insertAdjacentElement("afterend", bar)
      } else {
        document.body.insertBefore(bar, document.body.firstChild)
      }
    }

    svg.querySelectorAll("image[data-gene]").forEach(function (img) {
      var gene = (img.getAttribute("data-gene") || "").trim().toUpperCase()
      if (!gene) return
      var nodeGroup =
        img.closest(
          "g.protein-node, g.map-node, g.actor-node, g[data-id], g[data-node], g[data-actor], g[data-gene]",
        ) || img.parentElement
      if (!nodeGroup || nodeGroup.dataset.iconoWired === "1") return
      nodeGroup.dataset.iconoWired = "1"
      nodeGroup.addEventListener("dblclick", function (ev) {
        ev.stopPropagation()
        window.open(ICONOPLASM_GENE_BASE + encodeURIComponent(gene), "_blank", "noopener")
      })
    })
  }

  function postHeight() {
    if (!isEmbedded || isStage) return
    var body = document.body
    if (!body) return
    var rectH = Math.ceil(body.getBoundingClientRect().height)
    var scrollH = Math.ceil(body.scrollHeight)
    var h = Math.max(rectH, scrollH)
    if (h > 100) {
      try {
        window.parent.postMessage(
          { type: "intro-map-height", href: location.pathname, height: h },
          window.location.origin,
        )
      } catch (e) {}
    }
  }

  function init() {
    var svg = findMainSvg()
    if (svg) svg.classList.add("intro-main-svg")
    var headerInfo = classifyHeader()
    wireControlsAndIconoplasm(svg, headerInfo)
    postHeight()
    if (isEmbedded && typeof ResizeObserver !== "undefined" && document.body) {
      new ResizeObserver(postHeight).observe(document.body)
    }
    window.addEventListener("load", postHeight)
    setTimeout(postHeight, 120)
    setTimeout(postHeight, 450)
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init)
  } else {
    init()
  }
})()
