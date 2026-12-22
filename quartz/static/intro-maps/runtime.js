/* Shared runtime for all Brinedew Intro Grand Maps (B-1387):
   - Embedded-mode chrome deduplication & ResizeObserver height sync
   - Universal HGNC boxes toggle for maps lacking a native toggle
   - Double-click any portrait to open its Iconoplasm page without shifting header layout
   - Pure progressive element masking on one final master SVG per Intro family (0px shift). */
;(function () {
  var ICONOPLASM_GENE_BASE = "https://iconoplasm.brinedew.bio/gene/"
  var SVG_NS = "http://www.w3.org/2000/svg"
  var MASK_CONFIG_URL = "/static/intro-maps/fog-config.json"

  var isEmbedded = false
  try {
    isEmbedded = window.self !== window.top
  } catch (e) {
    isEmbedded = true
  }
  var params = new URLSearchParams(location.search)
  var isStage = isEmbedded && params.get("stage") === "1"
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

  /* ==========================================================================
     Pure Progressive Element Masking (no fake overlay cards — hides future
     proteins & incident edges directly inside the final master SVG)
     ========================================================================== */
  function normKey(raw) {
    return String(raw || "")
      .trim()
      .toLowerCase()
  }

  function parseChapterSpec(raw) {
    if (raw === null || raw === undefined || raw === "") return null
    var s = String(raw).trim()
    if (/^1\.(\d+)$/.test(s)) {
      return { raw: s, num: 1, ch1Step: parseInt(s.split(".")[1], 10), isCh1: true }
    }
    var n = parseFloat(s)
    if (!Number.isFinite(n)) return null
    if (n === 1) return { raw: "1", num: 1, ch1Step: 99, isCh1: true }
    return { raw: String(n), num: n, ch1Step: 99, isCh1: false }
  }

  function isNodeRevealedAt(nodeCh, spec) {
    if (nodeCh === undefined || nodeCh === null) return true
    if (spec.isCh1) {
      if (nodeCh >= 1 && nodeCh < 2) {
        var reqStep = nodeCh === 1 ? 1 : Math.round((nodeCh - 1) * 10)
        return spec.ch1Step >= reqStep
      }
      return false
    }
    return nodeCh <= spec.num
  }

  function isNodeNewAt(nodeCh, spec) {
    if (spec.isCh1) return false
    return Math.floor(nodeCh) === Math.floor(spec.num)
  }

  function buildMaskEngine(svg, familyCfg) {
    // Strip hardcoded "GRAND MAP V..." or count banners so masked chapters stay accurate
    svg.querySelectorAll("text").forEach(function (t) {
      var txt = (t.textContent || "").trim()
      if (
        /\bgrand\s+map\b/i.test(txt) ||
        /\ball\s+\d+\s+territories\s+unmasked\b/i.test(txt) ||
        /\b\d+\s+proteins\s*·/i.test(txt) ||
        /^plate\s+[ivx]+\b/i.test(txt)
      ) {
        t.style.display = "none"
      }
    })
    document.querySelectorAll("p, span, div, button").forEach(function (el) {
      if (el.children.length > 0) return
      var txt = el.textContent || ""
      if (/\ball\s+\d+\s+territories\s+unmasked\b/i.test(txt)) {
        el.textContent = txt.replace(/\s*[·—–-]\s*all\s+\d+\s+territories\s+unmasked/gi, "")
      } else if (/^chapter\s+\d+\s+focus\b/i.test(txt.trim())) {
        el.textContent = txt.replace(/chapter\s+\d+\s+focus/i, "Chapter focus")
      }
    })

    // 1. Index every node <g> in the master SVG by canonical key
    var nodeMap = new Map()
    var uniqueNodeEls = new Set()

    function registerNode(key, el) {
      var k = normKey(key)
      if (!k || !el) return
      if (!nodeMap.has(k)) {
        nodeMap.set(k, el)
        el.classList.add("intro-mask-node")
        uniqueNodeEls.add(el)
      }
    }

    svg.querySelectorAll("image[data-gene]").forEach(function (img) {
      var g = img.getAttribute("data-gene")
      var group =
        img.closest(
          "g.protein-node, g.map-node, g.actor-node, g.actor, g[data-id], g[data-node], g[data-actor], g[data-symbol], g[data-gene]",
        ) || img.parentElement
      if (group && group.tagName.toLowerCase() === "g") {
        registerNode(g, group)
        ;["data-id", "data-node", "data-actor", "data-symbol", "id"].forEach(function (attr) {
          var v = group.getAttribute(attr)
          if (v) registerNode(v, group)
        })
      }
    })

    svg
      .querySelectorAll(
        "g[data-gene], g[data-id], g[data-node], g[data-actor], g[data-symbol], g.entity-box, g.pill-node, g.badge-node, g.map-pill, g.pill, g[id^='node-']",
      )
      .forEach(function (el) {
        if (
          el.classList.contains("map-edge") ||
          el.classList.contains("edge-group") ||
          el.classList.contains("edge")
        ) {
          return
        }
        var keys = [
          el.getAttribute("data-gene"),
          el.getAttribute("data-id"),
          el.getAttribute("data-node"),
          el.getAttribute("data-actor"),
          el.getAttribute("data-symbol"),
          el.id,
        ]
        for (var i = 0; i < keys.length; i++) {
          if (keys[i]) registerNode(keys[i], el)
        }
      })

    var nodeChapterMap = new Map()
    Object.keys(familyCfg.nodeChapter || {}).forEach(function (k) {
      nodeChapterMap.set(normKey(k), familyCfg.nodeChapter[k])
    })

    // 2. Index every edge <g> with its two normalized endpoints
    var edgeEndpointOverrides = familyCfg.edgeEndpoints || {}
    var edges = []
    svg.querySelectorAll("g.map-edge, g.edge-group, g.edge").forEach(function (el) {
      var a = ""
      var b = ""
      var fromAttr = el.getAttribute("data-from")
      var toAttr = el.getAttribute("data-to")
      var nodesAttr = el.getAttribute("data-nodes") || el.getAttribute("data-connected")
      if (fromAttr && toAttr) {
        a = fromAttr
        b = toAttr
      } else if (nodesAttr) {
        var parts = nodesAttr.split(",").map(function (s) {
          return s.trim()
        })
        if (parts.length >= 2) {
          a = parts[0]
          b = parts[1]
        }
      } else if (el.id && edgeEndpointOverrides[el.id]) {
        a = edgeEndpointOverrides[el.id][0]
        b = edgeEndpointOverrides[el.id][1]
      }
      el.classList.add("intro-mask-edge")
      edges.push({
        el: el,
        a: normKey(a),
        b: normKey(b),
        id: el.id || el.getAttribute("data-edge") || el.getAttribute("data-edge-id") || "",
      })
    })

    // 3. Final-chapter-only numbered pips & late-chapter highlight washes
    var finalPips = Array.prototype.slice.call(
      svg.querySelectorAll("g.edge-pip, g.pip-group, g.pip-node, #layer-pips"),
    )
    var edgeChapterMap = familyCfg.edgeChapter || {}
    var chapterWashes = []
    Object.keys(familyCfg.chapterWashes || {}).forEach(function (id) {
      var el = svg.getElementById ? svg.getElementById(id) : document.getElementById(id)
      if (el) {
        el.classList.add("intro-mask-region")
        chapterWashes.push({ el: el, chapter: familyCfg.chapterWashes[id] })
      }
    })

    // 4. Native Chapter Focus toggle sync
    var focusEnabled = true
    var focusControl = document.querySelector(
      "#toggle-focus, #btn-focus-toggle, input[id*='focus']",
    )
    if (focusControl) {
      if (focusControl.type === "checkbox") {
        focusEnabled = Boolean(focusControl.checked)
        focusControl.addEventListener("change", function () {
          focusEnabled = Boolean(focusControl.checked)
          document.documentElement.classList.toggle("intro-mask-focus", focusEnabled)
        })
      } else {
        focusControl.addEventListener("click", function () {
          focusEnabled = !focusEnabled
          document.documentElement.classList.toggle("intro-mask-focus", focusEnabled)
          setTimeout(function () {
            if (/^chapter\s+\d+\s+focus\b/i.test((focusControl.textContent || "").trim())) {
              focusControl.textContent = focusControl.textContent.replace(
                /chapter\s+\d+\s+focus/i,
                "Chapter focus",
              )
            }
          }, 0)
        })
      }
    }

    var currentSpec = null

    function apply(rawChapter, opts) {
      opts = opts || {}
      var spec = parseChapterSpec(rawChapter)
      currentSpec = spec

      document.documentElement.classList.toggle("intro-mask-instant", Boolean(opts.instant))
      document.documentElement.classList.toggle("intro-force-hgnc", Boolean(opts.hgnc))

      // Final chapter: restore 100% native master map state
      if (!spec || (!spec.isCh1 && spec.num === familyCfg.maxChapter && !opts.forceAllBright)) {
        document.documentElement.classList.remove("intro-mask-active", "intro-mask-focus")
        uniqueNodeEls.forEach(function (el) {
          el.classList.remove(
            "intro-mask-hidden",
            "intro-mask-visible",
            "intro-mask-new",
            "intro-mask-settled",
          )
        })
        edges.forEach(function (e) {
          e.el.classList.remove(
            "intro-mask-hidden",
            "intro-mask-visible",
            "intro-mask-new",
            "intro-mask-settled",
          )
        })
        finalPips.forEach(function (p) {
          p.classList.remove("intro-mask-pip-hidden")
          p.style.display = ""
        })
        chapterWashes.forEach(function (w) {
          w.el.classList.remove("intro-mask-hidden")
        })
        return
      }

      // Chapter > maxChapter (e.g., G1-S Ch. 6 perturbation tracing): show all nodes & edges bright
      var showAllBright =
        !spec.isCh1 && (spec.num > familyCfg.maxChapter || Boolean(opts.forceAllBright))
      document.documentElement.classList.add("intro-mask-active")
      document.documentElement.classList.toggle(
        "intro-mask-focus",
        !spec.isCh1 && !showAllBright && focusEnabled,
      )

      finalPips.forEach(function (p) {
        p.classList.add("intro-mask-pip-hidden")
        p.style.display = "none"
      })

      chapterWashes.forEach(function (w) {
        var visible = showAllBright || (!spec.isCh1 && spec.num >= w.chapter)
        w.el.classList.toggle("intro-mask-hidden", !visible)
      })

      var revealedKeys = new Set()
      var newKeys = new Set()
      nodeMap.forEach(function (el, key) {
        var nodeCh = nodeChapterMap.get(key)
        var rev = showAllBright || isNodeRevealedAt(nodeCh, spec)
        if (rev) revealedKeys.add(key)
        if (!showAllBright && rev && isNodeNewAt(nodeCh, spec)) newKeys.add(key)
      })

      uniqueNodeEls.forEach(function (el) {
        var keys = [
          el.getAttribute("data-gene"),
          el.getAttribute("data-id"),
          el.getAttribute("data-node"),
          el.getAttribute("data-actor"),
          el.getAttribute("data-symbol"),
          el.id,
        ]
          .map(normKey)
          .filter(Boolean)
        var img = el.querySelector("image[data-gene]")
        if (img) keys.unshift(normKey(img.getAttribute("data-gene")))

        var matchedKey = keys.find(function (k) {
          return nodeChapterMap.has(k)
        })
        var rev = showAllBright || (matchedKey ? revealedKeys.has(matchedKey) : true)
        var isNew = matchedKey ? newKeys.has(matchedKey) : false

        el.classList.toggle("intro-mask-hidden", !rev)
        el.classList.toggle("intro-mask-visible", rev)
        el.classList.toggle("intro-mask-new", rev && isNew)
        el.classList.toggle("intro-mask-settled", rev && !isNew && !showAllBright)
      })

      // Show an edge strictly when BOTH endpoints are revealed (and any edge-specific chapter floor is met)
      edges.forEach(function (e) {
        var revA = showAllBright || !e.a || !nodeChapterMap.has(e.a) || revealedKeys.has(e.a)
        var revB = showAllBright || !e.b || !nodeChapterMap.has(e.b) || revealedKeys.has(e.b)
        var minEdgeCh = e.id && edgeChapterMap[e.id] ? edgeChapterMap[e.id] : 0
        var edgeAllowed = showAllBright || !minEdgeCh || (!spec.isCh1 && spec.num >= minEdgeCh)
        var vis = revA && revB && edgeAllowed
        var isNew =
          !showAllBright &&
          vis &&
          (newKeys.has(e.a) ||
            newKeys.has(e.b) ||
            (minEdgeCh > 0 && Math.floor(minEdgeCh) === Math.floor(spec.num)))

        e.el.classList.toggle("intro-mask-hidden", !vis)
        e.el.classList.toggle("intro-mask-visible", vis)
        e.el.classList.toggle("intro-mask-new", isNew)
        e.el.classList.toggle("intro-mask-settled", vis && !isNew && !showAllBright)
      })
    }

    return {
      apply: apply,
      getState: function () {
        return {
          current: currentSpec,
          edgeCount: edges.length,
          unresolvedEdges: edges
            .filter(function (e) {
              return !e.a || !e.b
            })
            .map(function (e) {
              return e.id
            }),
        }
      },
    }
  }

  function initMask(svg) {
    if (!svg) return
    var initialChapter = params.get("chapter")
    var pendingChapter = initialChapter
    var engine = null

    window.addEventListener("message", function (ev) {
      if (!ev || !ev.data || ev.data.type !== "intro-map-chapter") return
      if (ev.origin && ev.origin !== window.location.origin) return
      pendingChapter = ev.data.chapter
      if (engine) engine.apply(pendingChapter)
    })

    window.__introMaskReady = fetch(MASK_CONFIG_URL)
      .then(function (r) {
        return r.ok ? r.json() : null
      })
      .then(function (cfg) {
        if (!cfg || !cfg.families) return null
        var normPath = function (p) {
          return String(p || "")
            .replace(/\.html$/i, "")
            .replace(/\/+$/, "")
            .toLowerCase()
        }
        var pathNow = normPath(location.pathname)
        var familyCfg = null
        Object.keys(cfg.families).forEach(function (k) {
          if (normPath(cfg.families[k].masterHtml) === pathNow) familyCfg = cfg.families[k]
        })
        if (!familyCfg) return null
        engine = buildMaskEngine(svg, familyCfg)
        window.__introMaskApply = function (ch, opts) {
          engine.apply(ch, opts)
        }
        window.__introMaskState = function () {
          return engine.getState()
        }
        if (pendingChapter !== null && pendingChapter !== undefined && pendingChapter !== "") {
          engine.apply(pendingChapter, { instant: true })
        }
        return engine
      })
      .catch(function () {
        return null
      })
  }

  function init() {
    var svg = findMainSvg()
    if (svg) svg.classList.add("intro-main-svg")
    var headerInfo = classifyHeader()
    wireControlsAndIconoplasm(svg, headerInfo)
    initMask(svg)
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
