;(function (root) {
  "use strict"

  // ARCHITECTURE FENCE [IPD-008]: bounded recognition leaves host Text objects
  // intact. Range decorations paint without replacing framework content.

  const CODE_CONTAINER_TAGS = new Set(["CODE", "PRE"])
  const CODE_SYNTAX_RE = /[={}[\]<>\\"'`$|&*~!^?@#%_]|\(\)|->|=>|::|\/\/|\/\*|\*\/|--|\.\p{L}/u
  const LIST_LINE_MARKER_RE = /^(?:\s*(?:[-*\u2022+]|\d+[.)])\s+)/
  const WORD_TOKEN_RE = /[\p{L}\p{N}]+/gu
  const LIST_CONNECTORS = new Set(["and", "or", "vs", "via", "etc", "with", "plus", "not", "only"])

  function findOutermostCodeContainer(element) {
    let outermost = null
    for (let current = element; current && current.tagName; current = current.parentElement) {
      if (CODE_CONTAINER_TAGS.has(String(current.tagName).toUpperCase())) {
        outermost = current
      }
    }
    return outermost
  }

  function isLikelyGeneListText(rawText, matcher) {
    if (!matcher || typeof matcher.findMatches !== "function") return false
    const source = String(rawText || "").trim()
    if (!source) return false

    // Strip leading bullet/numbering markers per line so plain lists inside
    // <pre> (e.g. "- ADAM10\n- ADAM17" or "1. PSEN1\n2. PSEN2") are judged by
    // their actual content rather than list punctuation.
    const lines = source.split(/\r?\n/)
    const cleanedText = lines
      .map((line) => line.replace(LIST_LINE_MARKER_RE, ""))
      .join("\n")
      .trim()
    if (!cleanedText) return false

    if (CODE_SYNTAX_RE.test(cleanedText)) return false

    const matches = matcher.findMatches(cleanedText)
    if (!Array.isArray(matches) || !matches.length) return false
    if (matches.length === 1 && cleanedText.endsWith(";")) return false

    let matchedTokenCount = 0
    let matchIdx = 0
    WORD_TOKEN_RE.lastIndex = 0
    let token
    while ((token = WORD_TOKEN_RE.exec(cleanedText)) !== null) {
      const start = token.index
      const end = start + token[0].length
      while (
        matchIdx < matches.length &&
        matches[matchIdx].index + matches[matchIdx].length <= start
      ) {
        matchIdx += 1
      }
      const overlapsMatch =
        matchIdx < matches.length &&
        matches[matchIdx].index < end &&
        matches[matchIdx].index + matches[matchIdx].length > start
      if (overlapsMatch) {
        matchedTokenCount += 1
        continue
      }
      if (LIST_CONNECTORS.has(token[0].toLowerCase())) continue
      return false
    }
    return matchedTokenCount > 0
  }

  function createPageScanner(options = {}) {
    const documentRef = options.documentRef || root.document
    const windowRef = options.windowRef || documentRef?.defaultView || root
    const nodeFilter = options.nodeFilter || root.NodeFilter
    const skipTags = options.skipTags || new Set()
    const getMatcher = typeof options.getMatcher === "function" ? options.getMatcher : () => null
    const annotations = options.annotations

    function isEditableTextSurface(element) {
      if (!element || typeof element.closest !== "function") return false
      return !!element.closest(
        "[contenteditable], textarea, input, select, [role='textbox'], [role=\"textbox\"]",
      )
    }

    const codeDecisionCache = new WeakMap()

    function isAllowedCodeContainer(container, matcher) {
      const text = String(container?.textContent || "")
      const cached = codeDecisionCache.get(container)
      if (cached && cached.text === text && cached.matcher === matcher) {
        return cached.allowed
      }
      const allowed = isLikelyGeneListText(text, matcher)
      codeDecisionCache.set(container, { text, matcher, allowed })
      return allowed
    }

    function hasSkippedTag(element) {
      for (let current = element; current && current.tagName; current = current.parentElement) {
        if (skipTags.has(String(current.tagName).toUpperCase())) return true
      }
      return false
    }

    function isElementEligible(element) {
      if (!element) return false
      if (isEditableTextSurface(element)) return false
      if (element.closest && element.closest(".iconoplasm-tooltip")) return false
      if (hasSkippedTag(element)) return false
      const codeContainer = findOutermostCodeContainer(element)
      if (codeContainer && !isAllowedCodeContainer(codeContainer, getMatcher())) return false
      return true
    }

    function isNodeEligible(node) {
      const parent = node?.nodeType === 3 ? node.parentElement : node
      return isElementEligible(parent)
    }

    function acceptScanNode(node) {
      const parent = node && node.parentElement
      if (!parent) return nodeFilter.FILTER_REJECT
      if (!isElementEligible(parent)) return nodeFilter.FILTER_REJECT
      if (String(node.textContent || "").trim().length < 2) return nodeFilter.FILTER_REJECT
      return nodeFilter.FILTER_ACCEPT
    }

    function processTextNode(textNode) {
      // A queued node can move into an extension/editable surface between slices.
      if (acceptScanNode(textNode) !== nodeFilter.FILTER_ACCEPT) {
        annotations.remove(textNode)
        return 0
      }
      const text = String((textNode && textNode.textContent) || "")
      const matcher = getMatcher()
      if (!text || !matcher || typeof matcher.findMatches !== "function") return 0

      const surroundings = {
        before: visibleText(textNode, false),
        after: visibleText(textNode, true),
      }
      const matches = matcher.findMatches(text, surroundings)
      return annotations.update(textNode, matches)
    }

    // B-1005: the text a reader sees just before or after this node on the same
    // line, so a protected phrase split by markup (PIP<sub>3</sub>) still matches.
    // It walks only through inline elements and stops at a block edge, after
    // SURROUNDING_CHARACTERS characters, or after SURROUNDING_STEPS nodes.
    const INLINE_TAGS = new Set([
      "A",
      "ABBR",
      "B",
      "BDI",
      "BDO",
      "CITE",
      "CODE",
      "DFN",
      "EM",
      "FONT",
      "I",
      "KBD",
      "MARK",
      "Q",
      "S",
      "SAMP",
      "SMALL",
      "SPAN",
      "STRONG",
      "SUB",
      "SUP",
      "TIME",
      "U",
      "VAR",
    ])
    const SURROUNDING_CHARACTERS = 48
    const SURROUNDING_STEPS = 16

    function isInlineElement(node) {
      return node?.nodeType === 1 && INLINE_TAGS.has(String(node.tagName).toUpperCase())
    }

    function visibleText(textNode, forward) {
      let collected = ""
      let current = textNode
      for (let steps = 0; steps < SURROUNDING_STEPS; steps += 1) {
        if (collected.length >= SURROUNDING_CHARACTERS) break
        let next = forward ? current.nextSibling : current.previousSibling
        while (!next) {
          current = current.parentNode
          if (!isInlineElement(current)) return collected
          next = forward ? current.nextSibling : current.previousSibling
        }
        if (next.nodeType === 1 && !isInlineElement(next)) return collected
        const data = String(next.textContent || "")
        collected = forward ? collected + data : data + collected
        current = next
      }
      return forward
        ? collected.slice(0, SURROUNDING_CHARACTERS)
        : collected.slice(-SURROUNDING_CHARACTERS)
    }

    function scanPage(rootNode) {
      if (!rootNode || typeof rootNode.nodeType !== "number") return 0
      if (rootNode.nodeType === 3) {
        return acceptScanNode(rootNode) === nodeFilter.FILTER_ACCEPT ? processTextNode(rootNode) : 0
      }
      const walker = documentRef.createTreeWalker(rootNode, nodeFilter.SHOW_TEXT, {
        acceptNode: acceptScanNode,
      })
      const textNodes = []
      while (walker.nextNode()) textNodes.push(walker.currentNode)
      let wrappedCount = 0
      for (const textNode of textNodes) {
        wrappedCount += processTextNode(textNode)
      }
      return wrappedCount
    }

    function scanPageCooperatively(rootNode, cooperativeOptions = {}) {
      if (!rootNode || typeof rootNode.nodeType !== "number") return Promise.resolve(0)

      const maxNodesPerSlice = Math.max(1, Number(cooperativeOptions.maxNodesPerSlice || 64))
      const minTimeRemainingMs = Math.max(0, Number(cooperativeOptions.minTimeRemainingMs ?? 2))
      const requestIdle =
        cooperativeOptions.requestIdleCallback ||
        (typeof windowRef?.requestIdleCallback === "function"
          ? windowRef.requestIdleCallback.bind(windowRef)
          : null)
      const setTimeoutFn =
        cooperativeOptions.setTimeoutFn || windowRef?.setTimeout?.bind(windowRef) || root.setTimeout
      const walker =
        rootNode.nodeType === 3
          ? { nextNode: () => null }
          : documentRef.createTreeWalker(rootNode, nodeFilter.SHOW_TEXT, {
              acceptNode: acceptScanNode,
            })
      let nextNode =
        rootNode.nodeType === 3
          ? acceptScanNode(rootNode) === nodeFilter.FILTER_ACCEPT
            ? rootNode
            : null
          : walker.nextNode()
      let wrappedCount = 0

      return new Promise((resolve) => {
        const scheduleSlice = () => {
          root.IconoplasmContentLifecycle.scheduleRecognitionWork(runSlice, {
            documentRef,
            windowRef,
            requestIdleCallback: requestIdle,
            setTimeoutFn,
          })
        }
        const runSlice = (deadline) => {
          let processed = 0
          const now = () => windowRef.performance?.now?.() ?? Date.now()
          const startedAt = now()
          if (
            documentRef.readyState !== "complete" &&
            deadline?.timeRemaining?.() <= minTimeRemainingMs
          ) {
            scheduleSlice()
            return
          }
          while (
            nextNode &&
            processed < maxNodesPerSlice &&
            // Every slice wraps at least one node, so a slow host turn (GC,
            // a busy page) can't make an idle callback that does nothing.
            (now() - startedAt < 4 || processed === 0) &&
            (documentRef.readyState === "complete" ||
              processed === 0 ||
              !deadline ||
              typeof deadline.timeRemaining !== "function" ||
              deadline.timeRemaining() > minTimeRemainingMs)
          ) {
            const textNode = nextNode
            // Keep traversal state local to this slice; painting is separately queued.
            nextNode = walker.nextNode()
            wrappedCount += processTextNode(textNode)
            processed += 1
          }
          if (nextNode) {
            scheduleSlice()
            return
          }
          resolve(wrappedCount)
        }
        scheduleSlice()
      })
    }

    async function scanDocumentCooperatively() {
      // The article comes before navigation/footer chrome in reading priority.
      // This changes traversal order only: the same matcher and whole-body pass
      // still cover every eligible node, without another prediction mechanism.
      const roots = Array.from(documentRef.querySelectorAll("main, article, [role='main']"))
        .filter((element) => !element.parentElement?.closest("main, article, [role='main']"))
        .slice(0, 4)
      let count = 0
      for (const element of roots) count += await scanPageCooperatively(element)
      return count + (await scanPageCooperatively(documentRef.body))
    }

    return {
      scanPage,
      scanPageCooperatively,
      scanDocumentCooperatively,
      processTextNode,
      isNodeEligible,
    }
  }

  root.IconoplasmContentScanner = {
    createPageScanner,
    isLikelyGeneListText,
  }
})(typeof globalThis !== "undefined" ? globalThis : this)
