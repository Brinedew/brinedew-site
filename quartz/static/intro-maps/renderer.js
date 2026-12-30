/* Thin interactive shell for bespoke Brinedew Intro pathway SVGs.
   Owns ZERO layout, ZERO sizing, ZERO arrow routing — each map in
   /static/intro-maps/maps/<family>.svg owns its own artistic composition.
   This script only loads the SVG and wires:
   - progressive chapter masking (0px shift)
   - unified dark hover tooltips + connected subgraph spotlight
   - borderless HGNC box toggle (matching each portrait's exact rect)
   - double-click portrait -> Iconoplasm gene page
   - postMessage sync with embed.js */
;(function () {
  var SVG_NS = "http://www.w3.org/2000/svg"
  var ICONOPLASM_GENE_BASE = "https://iconoplasm.brinedew.bio/gene/"
  var ICON_STYLE_COOKIE_KEY = "brinedew_intro_map_icon_style"
  var ICON_STYLE_STORAGE_KEY = "brinedew.introMap.iconStyle.v1"

  function readCookie(name) {
    try {
      var parts = String(document.cookie || "").split(/;\s*/)
      for (var i = 0; i < parts.length; i++) {
        var idx = parts[i].indexOf("=")
        if (idx >= 0 && parts[i].slice(0, idx) === name) {
          return decodeURIComponent(parts[i].slice(idx + 1))
        }
      }
    } catch (e) {}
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
    var cookieVal = readCookie(ICON_STYLE_COOKIE_KEY)
    if (cookieVal) return normalizeIconStyle(cookieVal)
    try {
      var stored = localStorage.getItem(ICON_STYLE_STORAGE_KEY)
      if (stored) return normalizeIconStyle(stored)
    } catch (e) {}
    return "hgnc"
  }

  function writeSavedIconStyle(style) {
    var next = normalizeIconStyle(style)
    try {
      localStorage.setItem(ICON_STYLE_STORAGE_KEY, next)
    } catch (e) {}
    try {
      var host = String(location.hostname || "").toLowerCase()
      var base =
        ICON_STYLE_COOKIE_KEY +
        "=" +
        encodeURIComponent(next) +
        "; Path=/; SameSite=Lax; Max-Age=31536000"
      document.cookie = base
      if (host === "brinedew.bio" || host.endsWith(".brinedew.bio")) {
        document.cookie = base + "; Domain=.brinedew.bio"
      }
    } catch (e) {}
    return next
  }

  var isEmbedded = false
  try {
    isEmbedded = window.self !== window.top
  } catch (e) {
    isEmbedded = true
  }
  var params = new URLSearchParams(location.search)
  var isStage = isEmbedded && params.get("stage") === "1"
  if (isEmbedded) document.documentElement.classList.add("is-embedded")
  if (isStage) document.documentElement.classList.add("is-stage")

  function el(tag, attrs, parent) {
    var node = document.createElementNS(SVG_NS, tag)
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (attrs[k] !== undefined && attrs[k] !== null) node.setAttribute(k, String(attrs[k]))
      })
    }
    if (parent) parent.appendChild(node)
    return node
  }

  function wireSvg(svg, mapId) {
    var tooltip = document.getElementById("im-tooltip")
    var topTitle = document.getElementById("im-topbar-title")
    var inputIconoplasm = document.getElementById("im-btn-iconoplasm")
    var inputFocus = document.getElementById("im-btn-focus")

    var title = svg.getAttribute("data-title") || svg.getAttribute("aria-label") || "Pathway Map"
    var maxChapter = Number(svg.getAttribute("data-max-chapter") || "99")
    if (topTitle) topTitle.textContent = title
    document.title = title

    svg.classList.add("im-svg", "intro-main-svg")

    var nodesById = new Map()
    var nodeList = Array.from(svg.querySelectorAll(".im-node[data-id]"))
    var edgeList = Array.from(svg.querySelectorAll(".im-edge[data-from][data-to]"))
    var terrList = Array.from(
      svg.querySelectorAll(".im-terr-rect[data-chapter], .im-terr-label[data-chapter]"),
    )

    // Ensure every gene node has a clean borderless HGNC fallback box matching its exact portrait rect
    nodeList.forEach(function (g) {
      var id = g.getAttribute("data-id")
      var kind = g.getAttribute("data-kind") || "gene"
      nodesById.set(id, { el: g, id: id, kind: kind })

      if (kind === "gene") {
        var img = g.querySelector("image")
        if (img && !g.querySelector(".im-hgnc-box")) {
          var x = parseFloat(img.getAttribute("x") || "0")
          var y = parseFloat(img.getAttribute("y") || "0")
          var w = parseFloat(img.getAttribute("width") || "90")
          var h = parseFloat(img.getAttribute("height") || "120")
          var toneColor = g.getAttribute("data-tone-color") || "#0f172a"
          var labelText = g.getAttribute("data-label") || id
          var hg = el("g", { class: "im-hgnc-box" }, g)
          el("rect", { x: x, y: y, width: w, height: h, rx: 4, fill: "#ffffff" }, hg)
          var maxByWidth = (w * 0.9) / Math.max(1, labelText.length * 0.66)
          var fontSize = Math.max(14, Math.min(24, Math.round(Math.min(w * 0.2175, maxByWidth))))
          var ht = el(
            "text",
            {
              x: x + w / 2,
              y: y + h / 2 + fontSize * 0.36,
              class: "im-hgnc-text",
              fill: toneColor,
              "font-size": fontSize,
            },
            hg,
          )
          ht.textContent = labelText
        }

        g.addEventListener("dblclick", function (ev) {
          ev.stopPropagation()
          window.open(ICONOPLASM_GENE_BASE + encodeURIComponent(id), "_blank", "noopener")
        })
      }
    })

    // Ensure every edge has a wide invisible hit path for effortless hovering
    edgeList.forEach(function (g) {
      var mainPath = g.querySelector(".im-edge-path")
      if (mainPath && !g.querySelector(".im-edge-hit")) {
        var hit = el("path", { class: "im-edge-hit", d: mainPath.getAttribute("d") || "" })
        g.insertBefore(hit, mainPath)
      }
    })

    // Unified dark slate hover tooltip + connected subgraph spotlight
    function showTip(head, body, clientX, clientY) {
      if (!tooltip) return
      tooltip.innerHTML = ""
      if (head) {
        var hEl = document.createElement("div")
        hEl.className = "im-tooltip-head"
        hEl.textContent = head
        tooltip.appendChild(hEl)
      }
      var bEl = document.createElement("div")
      bEl.textContent = body || ""
      tooltip.appendChild(bEl)
      tooltip.classList.add("is-visible")
      tooltip.setAttribute("aria-hidden", "false")
      positionTip(clientX, clientY)
    }

    function positionTip(clientX, clientY) {
      if (!tooltip) return
      var pad = 12
      var rect = tooltip.getBoundingClientRect()
      var left = clientX + 14
      var top = clientY + 14
      if (left + rect.width + pad > window.innerWidth)
        left = Math.max(pad, clientX - rect.width - 14)
      if (top + rect.height + pad > window.innerHeight)
        top = Math.max(pad, clientY - rect.height - 14)
      tooltip.style.left = left + "px"
      tooltip.style.top = top + "px"
    }

    function clearHover() {
      svg.classList.remove("im-hovering")
      nodeList.forEach(function (elNode) {
        elNode.classList.remove("im-hl")
      })
      edgeList.forEach(function (elEdge) {
        elEdge.classList.remove("im-hl")
      })
      if (tooltip) {
        tooltip.classList.remove("is-visible")
        tooltip.setAttribute("aria-hidden", "true")
      }
    }

    nodeList.forEach(function (g) {
      var id = g.getAttribute("data-id")
      g.addEventListener("mouseenter", function (ev) {
        if (g.classList.contains("im-hidden")) return
        svg.classList.add("im-hovering")
        g.classList.add("im-hl")
        edgeList.forEach(function (eg) {
          if (eg.classList.contains("im-hidden")) return
          var f = eg.getAttribute("data-from")
          var t = eg.getAttribute("data-to")
          if (f === id || t === id) {
            eg.classList.add("im-hl")
            var other = nodesById.get(f === id ? t : f)
            if (other) other.el.classList.add("im-hl")
          }
        })
        showTip(
          g.getAttribute("data-label") || id,
          g.getAttribute("data-tip") || "",
          ev.clientX,
          ev.clientY,
        )
      })
      g.addEventListener("mousemove", function (ev) {
        positionTip(ev.clientX, ev.clientY)
      })
      g.addEventListener("mouseleave", clearHover)
    })

    edgeList.forEach(function (eg) {
      eg.addEventListener("mouseenter", function (ev) {
        if (eg.classList.contains("im-hidden")) return
        svg.classList.add("im-hovering")
        eg.classList.add("im-hl")
        var f = eg.getAttribute("data-from")
        var t = eg.getAttribute("data-to")
        var a = nodesById.get(f)
        var b = nodesById.get(t)
        if (a) a.el.classList.add("im-hl")
        if (b) b.el.classList.add("im-hl")
        var sym = eg.getAttribute("data-kind") === "inhibit" ? " \u22A3 " : " \u2192 "
        var head =
          (a?.el.getAttribute("data-label") || f) + sym + (b?.el.getAttribute("data-label") || t)
        showTip(head, eg.getAttribute("data-tip") || "", ev.clientX, ev.clientY)
      })
      eg.addEventListener("mousemove", function (ev) {
        positionTip(ev.clientX, ev.clientY)
      })
      eg.addEventListener("mouseleave", clearHover)
    })

    // Progressive chapter masking (0px shift); default is HGNC symbol icons
    var currentChapter = maxChapter
    var hgncMode = true
    var focusMode = true

    function syncOptionClasses() {
      document.documentElement.classList.toggle("im-hgnc", hgncMode)
      var showFocus = focusMode && currentChapter <= maxChapter
      document.documentElement.classList.toggle("im-focus", showFocus)
      if (inputIconoplasm) inputIconoplasm.checked = !hgncMode
      if (inputFocus) inputFocus.checked = focusMode
    }

    function applyChapter(ch, opts) {
      opts = opts || {}
      var n = Number(ch)
      if (!Number.isFinite(n)) n = maxChapter
      currentChapter = n
      if (typeof opts.hgnc === "boolean") hgncMode = opts.hgnc
      if (typeof opts.focus === "boolean") focusMode = opts.focus
      document.documentElement.classList.toggle("im-instant", Boolean(opts.instant))

      var allBright = n > maxChapter
      var revealed = new Set()
      var newNodes = new Set()

      nodeList.forEach(function (g) {
        var id = g.getAttribute("data-id")
        var nCh = Number(g.getAttribute("data-chapter") || "1")
        var vis = allBright || nCh <= n
        var isNew = !allBright && Math.floor(nCh) === Math.floor(n)
        if (vis) revealed.add(id)
        if (vis && isNew) newNodes.add(id)
        g.classList.toggle("im-hidden", !vis)
        g.classList.toggle("im-settled", vis && !isNew && !allBright)
      })

      edgeList.forEach(function (eg) {
        var f = eg.getAttribute("data-from")
        var t = eg.getAttribute("data-to")
        var minCh = Number(eg.getAttribute("data-chapter") || "0")
        var vis = allBright || (revealed.has(f) && revealed.has(t) && (!minCh || n >= minCh))
        var isNew =
          !allBright &&
          vis &&
          (newNodes.has(f) || newNodes.has(t) || (minCh > 0 && Math.floor(minCh) === Math.floor(n)))
        eg.classList.toggle("im-hidden", !vis)
        eg.classList.toggle("im-settled", vis && !isNew && !allBright)
      })

      terrList.forEach(function (te) {
        var tCh = Number(te.getAttribute("data-chapter") || "1")
        var vis = allBright || tCh <= n
        te.classList.toggle("im-hidden", !vis)
        if (te.classList.contains("im-terr-label")) {
          te.classList.toggle("im-terr-settled", vis && !allBright && tCh < Math.floor(n))
        }
      })

      clearHover()
      syncOptionClasses()
    }

    if (inputIconoplasm) {
      inputIconoplasm.addEventListener("change", function () {
        hgncMode = !inputIconoplasm.checked
        var savedStyle = writeSavedIconStyle(hgncMode ? "hgnc" : "iconoplasm")
        syncOptionClasses()
        if (isEmbedded) {
          try {
            window.parent.postMessage(
              { type: "intro-map-icon-style", style: savedStyle },
              window.location.origin,
            )
          } catch (e) {}
        } else if (readCookie("brinedew_session_present") === "1") {
          fetch("/api/auth/preferences", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ intro_map_icon_style: savedStyle }),
          }).catch(function () {})
        }
      })
    }
    if (inputFocus) {
      inputFocus.addEventListener("change", function () {
        focusMode = Boolean(inputFocus.checked)
        syncOptionClasses()
      })
    }

    window.addEventListener("message", function (ev) {
      if (!ev || !ev.data) return
      if (ev.origin && ev.origin !== window.location.origin) return
      if (ev.data.type === "intro-map-chapter") {
        applyChapter(ev.data.chapter)
      } else if (ev.data.type === "intro-map-options") {
        if (typeof ev.data.hgnc === "boolean") hgncMode = ev.data.hgnc
        if (typeof ev.data.focus === "boolean") focusMode = ev.data.focus
        syncOptionClasses()
      }
    })

    var initCh = params.get("chapter")
    var initHgncParam = params.get("hgnc")
    var initHgnc =
      initHgncParam === "1" ? true : initHgncParam === "0" ? false : readSavedIconStyle() === "hgnc"
    applyChapter(initCh ? Number(initCh) : maxChapter, {
      instant: true,
      hgnc: initHgnc,
      focus: params.get("focus") !== "0",
    })

    var vb = (svg.getAttribute("viewBox") || "0 0 960 1080").split(/\s+/).map(Number)
    window.__introMapApply = applyChapter
    window.__introMapState = function () {
      return {
        map: mapId,
        chapter: currentChapter,
        hgnc: hgncMode,
        focus: focusMode,
        width: vb[2],
        height: vb[3],
        visibleGenes: nodeList.filter(function (g) {
          return g.getAttribute("data-kind") === "gene" && !g.classList.contains("im-hidden")
        }).length,
        totalGenes: nodeList.filter(function (g) {
          return g.getAttribute("data-kind") === "gene"
        }).length,
      }
    }

    function postHeight() {
      if (!isEmbedded || isStage) return
      var h = Math.max(
        Math.ceil(document.body.getBoundingClientRect().height),
        Math.ceil(document.body.scrollHeight),
      )
      if (h > 100) {
        try {
          window.parent.postMessage(
            { type: "intro-map-height", href: location.pathname + location.search, height: h },
            window.location.origin,
          )
        } catch (e) {}
      }
    }
    postHeight()
    if (isEmbedded && !isStage && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(postHeight).observe(document.body)
    }
    setTimeout(postHeight, 120)
  }

  function boot() {
    var mapId = (params.get("map") || "").replace(/[^a-z0-9-]/gi, "").toLowerCase()
    if (!mapId) return
    var wrap = document.getElementById("im-canvas-wrap")
    window.__introMapReady = fetch("/static/intro-maps/maps/" + mapId + ".svg?v=4")
      .then(function (r) {
        if (!r.ok) throw new Error("Failed to load SVG map: " + mapId)
        return r.text()
      })
      .then(function (svgText) {
        wrap.innerHTML = svgText
        var svg = wrap.querySelector("svg")
        if (!svg) throw new Error("No <svg> in map: " + mapId)
        wireSvg(svg, mapId)
        return svg
      })
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot)
  } else {
    boot()
  }
})()
