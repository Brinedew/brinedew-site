;(function (root) {
  "use strict"

  // Matcher architecture (B-1333, tightened in B-1337):
  // All recognition derives strictly from published catalog data (canonical symbols,
  // HGNC + curated aliases, and short official gene names `gene.n`) with zero extra payload:
  //   Tier 1: exact uppercase canonical symbols (highest priority on equal span)
  //   Tier 2: exact case-sensitive aliases (preserves case-distinct owners like P130 vs p130;
  //           drops bare Greek-subunit aliases like Beta3/beta-5 that hijack protein complexes)
  //   Tier 3: relaxed unambiguous single-token symbols, aliases, Greek-backed symbols, and
  //           single-word gene names (smart digit/Greek hyphen folding that preserves letter-letter
  //           hyphens like CAR-T/pre-B/T-ALK; collisions dropped)
  //   Tier 4: short (1-2 word, plus digit+Greek cytokine names) official gene names (`gene.n`,
  //           parenthetical-stripped only — never comma-truncated or auto-pluralized) and
  //           multi-word aliases via a fast word-level trie.
  // Any relaxed/name key claimed by >=2 different genes is dropped, and contextual guards
  // suppress ligand-before-receptor, compound-head-noun, and redundant appositive name pills.

  const LETTER_OR_NUMBER_RE = /[\p{L}\p{N}]/u
  const DASH_RE = /[\u2010-\u2015\u2212]/g
  const SEPARATOR_ONLY_RE = /^[\s\-\u2010-\u2015\u2212]+$/
  const TRAILING_PARENS_RE = /(?:\s*\([^()]*\))+\s*$/
  const ASCII_UPPER_RE = /[A-Z]/
  const ASCII_LOWER_RE = /[a-z]/
  const DIGIT_RE = /[0-9]/
  const GREEK_CHAR_RE = /[\u0370-\u03ff]/u
  const PURE_ASCII_LETTERS_RE = /^[A-Za-z]+$/
  const PLURALIZABLE_WORD_RE = /^[a-z]{4,}$/

  const GREEK_TO_WORD = Object.freeze({
    "\u03b1": "alpha",
    "\u03b2": "beta",
    "\u03b3": "gamma",
    "\u03b4": "delta",
    "\u03b5": "epsilon",
    "\u03b6": "zeta",
    "\u03b7": "eta",
    "\u03b8": "theta",
    "\u03b9": "iota",
    "\u03ba": "kappa",
    "\u03bb": "lambda",
    "\u03bc": "mu",
    "\u03bd": "nu",
    "\u03be": "xi",
    "\u03bf": "omicron",
    "\u03c0": "pi",
    "\u03c1": "rho",
    "\u03c3": "sigma",
    "\u03c2": "sigma",
    "\u03c4": "tau",
    "\u03c5": "upsilon",
    "\u03c6": "phi",
    "\u03c7": "chi",
    "\u03c8": "psi",
    "\u03c9": "omega",
    "\u0391": "alpha",
    "\u0392": "beta",
    "\u0393": "gamma",
    "\u0394": "delta",
    "\u0395": "epsilon",
    "\u0396": "zeta",
    "\u0397": "eta",
    "\u0398": "theta",
    "\u0399": "iota",
    "\u039a": "kappa",
    "\u039b": "lambda",
    "\u039c": "mu",
    "\u039d": "nu",
    "\u039e": "xi",
    "\u039f": "omicron",
    "\u03a0": "pi",
    "\u03a1": "rho",
    "\u03a3": "sigma",
    "\u03a4": "tau",
    "\u03a5": "upsilon",
    "\u03a6": "phi",
    "\u03a7": "chi",
    "\u03a8": "psi",
    "\u03a9": "omega",
  })

  // Canonical symbols whose trailing ASCII letter corresponds to a Greek subunit
  // word at the end of `gene.n` (e.g., GSK3B "glycogen synthase kinase 3 beta" ->
  // GSK3β, TGFA -> TGF-α, IFNG -> IFN-γ). Gating on `gene.n` avoids collisions like
  // EIF2S1 (eIF2α) vs EIF2A.
  const GREEK_NAME_SUFFIX_TO_SYMBOL_LETTER = Object.freeze({
    alpha: "A",
    beta: "B",
    gamma: "G",
    delta: "D",
    epsilon: "E",
    zeta: "Z",
    kappa: "K",
    lambda: "L",
    mu: "M",
  })

  const GREEK_WORDS = new Set(Object.values(GREEK_TO_WORD))

  // Bare Greek letters or Greek+digit subunit aliases (e.g. "Beta3", "beta-5", "Delta1",
  // "MU-4", "sigma1C") refer to generic complex subunits across many protein families
  // (integrins, proteasomes, adaptor complexes) and cause severe cross-gene collisions.
  const BARE_GREEK_SUBUNIT_RE =
    /^(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|omicron|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)(?:-?[0-9]+[a-z]?)?$/

  const MAX_INDEXED_GENE_NAME_LENGTH = 32
  const PURE_DIGIT_ISOFORM_RE = /^[0-9]+[a-z]?$/

  // Contextual post-filter patterns: prevent highlighting a ligand inside its receptor
  // ("Transferrin receptor", "TNF receptor"), a gene inside a derived compound ("insulin-like",
  // "adenosine deaminase 2"), or a redundant verbose name right next to its own symbol.
  const TRAILING_RECEPTOR_RE = /^[\s\-\u2010-\u2015\u2212]+receptors?(?![\p{L}\p{N}])/iu
  const TRAILING_LIGAND_RE = /^[\s\-\u2010-\u2015\u2212]+ligands?(?![\p{L}\p{N}])/iu
  const TRAILING_NAME_MODIFIER_RE =
    /^[\s\-\u2010-\u2015\u2212]+(?:binding|like|family|superfamily|subfamily|domain|motif|related|associated|interacting|kinase|kinases|phosphatase|phosphatases|synthase|synthases|synthetase|synthetases|transferase|transferases|transporter|transporters|channel|channels|subunit|subunits|complex|complexes|pathway|pathways|inhibitor|inhibitors|activator|activators|regulator|regulators|modulator|modulators|homolog|homologue|ortholog|paralog|pseudogene|precursor|precursors)(?![\p{L}\p{N}])/iu
  const TRAILING_ISOFORM_DIGIT_RE = /^[\s\-\u2010-\u2015\u2212]+[0-9]+(?![\p{L}\p{N}])/u
  const ENDS_WITH_DIGIT_RE = /[0-9]$/
  const GENE_NAME_HAS_RECEPTOR_RE = /\breceptor\b/i
  const GENE_NAME_HAS_LIGAND_RE = /\bligand\b/i
  const APPOSITIVE_SEPARATOR_RE = /[(\-\u2010-\u2015]/
  const SENTENCE_BREAK_RE = /[.!?;\n]/

  // Common English words that happen to be canonical human gene symbols.
  // They still match in ALL-CAPS via Tier 1, but are suppressed when written as
  // ordinary Title Case prose words in Tier 3.
  const RELAXED_PROSE_STOPWORDS = new Set([
    "bad",
    "camp",
    "cast",
    "cat",
    "chat",
    "cope",
    "max",
    "met",
    "palm",
    "poll",
    "rest",
    "sell",
    "set",
    "she",
    "ski",
    "son",
    "star",
    "tank",
    "was",
  ])

  const AMBIGUOUS_OWNER = Symbol("ambiguous")

  function normalizeSymbol(rawSymbol) {
    return String(rawSymbol || "")
      .trim()
      .toUpperCase()
  }

  function normalizeBlocklistTerm(rawTerm) {
    return String(rawTerm || "")
      .trim()
      .replace(DASH_RE, "-")
      .toUpperCase()
  }

  function normalizeBlocklist(rawBlocklist) {
    const values =
      Array.isArray(rawBlocklist) || rawBlocklist instanceof Set
        ? [...rawBlocklist]
        : rawBlocklist && typeof rawBlocklist[Symbol.iterator] === "function"
          ? Array.from(rawBlocklist)
          : []
    return new Set(values.map(normalizeBlocklistTerm).filter(Boolean))
  }

  function normalizeAliasKey(rawAlias) {
    return String(rawAlias || "")
      .trim()
      .replace(DASH_RE, "-")
  }

  function foldAliasTextForScan(rawText) {
    return String(rawText || "").replace(DASH_RE, "-")
  }

  function isFoldSeparatorChar(ch) {
    if (ch === "-" || ch === " " || ch === "\t" || ch === "\n" || ch === "\r") return true
    const code = ch.charCodeAt(0)
    return (code >= 0x2010 && code <= 0x2015) || code === 0x2212
  }

  // Smart separator folding: strip hyphens/spaces only when adjacent to a digit or a Greek
  // letter/word ("IL-6" -> "il6", "Egr-1" -> "egr1", "TGF-β1" -> "tgfbeta1", "TNF-alpha" ->
  // "tnfalpha"). Preserve "-" between ordinary ASCII letters so distinct compounds like
  // "CAR-T", "pre-B", "T-ALK", and "P-gp" never collapse into "cart", "preb", "talk", "pgp".
  function foldCompactKey(rawValue) {
    const source = String(rawValue || "").trim()
    if (!source) return ""
    const segments = []
    let i = 0
    while (i < source.length) {
      if (isFoldSeparatorChar(source.charAt(i))) {
        while (i < source.length && isFoldSeparatorChar(source.charAt(i))) i += 1
        continue
      }
      let text = ""
      let hasGreekStart = false
      let hasGreekEnd = false
      const segStart = i
      while (i < source.length && !isFoldSeparatorChar(source.charAt(i))) {
        const ch = source.charAt(i)
        const greek = GREEK_TO_WORD[ch]
        if (greek) {
          if (i === segStart) hasGreekStart = true
          hasGreekEnd = true
          text += greek
        } else {
          hasGreekEnd = false
          text += ch.toLowerCase()
        }
        i += 1
      }
      if (!text) continue
      const isGreekWord = GREEK_WORDS.has(text)
      segments.push({
        text,
        startsDigitOrGreek: hasGreekStart || isGreekWord || isDigitCode(text.charCodeAt(0)),
        endsDigitOrGreek:
          hasGreekEnd || isGreekWord || isDigitCode(text.charCodeAt(text.length - 1)),
      })
    }
    if (!segments.length) return ""
    let out = segments[0].text
    for (let s = 1; s < segments.length; s += 1) {
      const prev = segments[s - 1]
      const cur = segments[s]
      if (!prev.endsDigitOrGreek && !cur.startsDigitOrGreek) {
        out += "-"
      }
      out += cur.text
    }
    return out
  }

  function isBareGreekSubunitAlias(rawAlias) {
    const compact = foldCompactKey(rawAlias)
    return !!compact && BARE_GREEK_SUBUNIT_RE.test(compact)
  }

  function isPluralizableWord(word) {
    if (!PLURALIZABLE_WORD_RE.test(word)) return false
    const last = word.charAt(word.length - 1)
    return last !== "s" && last !== "x" && last !== "z"
  }

  function isUppercaseLetterCode(code) {
    return code >= 65 && code <= 90
  }

  function isDigitCode(code) {
    return code >= 48 && code <= 57
  }

  function isCoreGeneCharCode(code) {
    return isUppercaseLetterCode(code) || isDigitCode(code)
  }

  function isGeneTokenChar(text, index) {
    if (index < 0 || index >= text.length) return false
    const code = text.charCodeAt(index)
    if (isCoreGeneCharCode(code)) return true
    if (code !== 45) return false
    if (index <= 0 || index >= text.length - 1) return false
    return (
      isCoreGeneCharCode(text.charCodeAt(index - 1)) &&
      isCoreGeneCharCode(text.charCodeAt(index + 1))
    )
  }

  function isLetterOrNumber(text, index) {
    if (index < 0 || index >= text.length) return false
    return LETTER_OR_NUMBER_RE.test(text.charAt(index))
  }

  function isDashChar(ch) {
    if (ch === "-") return true
    const code = ch.charCodeAt(0)
    return (code >= 0x2010 && code <= 0x2015) || code === 0x2212
  }

  function isRelaxedTokenChar(text, index) {
    if (index < 0 || index >= text.length) return false
    const ch = text.charAt(index)
    if (LETTER_OR_NUMBER_RE.test(ch)) return true
    if (isDashChar(ch) || ch === "/") {
      if (index <= 0 || index >= text.length - 1) return false
      return isLetterOrNumber(text, index - 1) && isLetterOrNumber(text, index + 1)
    }
    return false
  }

  function hasLeftBoundary(text, index) {
    if (index <= 0) return true
    return !isLetterOrNumber(text, index - 1)
  }

  function hasRightBoundary(text, index) {
    if (index >= text.length) return true
    return !isLetterOrNumber(text, index)
  }

  function hasAliasLeftBoundary(text, index) {
    if (index <= 0) return true
    return !isLetterOrNumber(text, index - 1)
  }

  function hasAliasRightBoundary(text, index) {
    if (index >= text.length) return true
    return !isLetterOrNumber(text, index)
  }

  function finishSteps(steps) {
    let step
    do {
      step = steps.next()
    } while (!step.done)
    return step.value
  }

  function buildTrie(symbols, normalizeToken) {
    return finishSteps(buildTrieSteps(symbols, normalizeToken))
  }

  function* buildTrieSteps(symbols, normalizeToken) {
    const rootNode = { children: Object.create(null), terminal: "" }
    const normalizer = typeof normalizeToken === "function" ? normalizeToken : normalizeSymbol
    for (const rawSymbol of Array.isArray(symbols) ? symbols : []) {
      const symbol = normalizer(rawSymbol)
      if (!symbol) continue
      let node = rootNode
      for (let i = 0; i < symbol.length; i += 1) {
        const ch = symbol.charAt(i)
        if (!node.children[ch]) {
          node.children[ch] = { children: Object.create(null), terminal: "" }
        }
        node = node.children[ch]
      }
      node.terminal = symbol
      yield
    }
    return rootNode
  }

  function buildAliasLookup(geneMap) {
    return finishSteps(buildAliasLookupSteps(geneMap))
  }

  function* buildAliasLookupSteps(geneMap) {
    const lookup = Object.create(null)
    const duplicates = new Set()
    const safeGeneMap = geneMap && typeof geneMap === "object" ? geneMap : {}
    for (const symbol of Object.keys(safeGeneMap)) {
      const aliases = Array.isArray(safeGeneMap[symbol] && safeGeneMap[symbol].a)
        ? safeGeneMap[symbol].a
        : []
      for (const rawAlias of aliases) {
        const aliasKey = normalizeAliasKey(rawAlias)
        if (!aliasKey || aliasKey === symbol || safeGeneMap[aliasKey]) continue
        if (isBareGreekSubunitAlias(aliasKey)) continue
        if (duplicates.has(aliasKey)) continue
        if (lookup[aliasKey] && lookup[aliasKey] !== symbol) {
          delete lookup[aliasKey]
          duplicates.add(aliasKey)
          continue
        }
        lookup[aliasKey] = symbol
      }
      yield
    }
    return lookup
  }

  function isFastAsciiAlnumCode(code) {
    return (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || (code >= 48 && code <= 57)
  }

  function isWordCharAt(source, index) {
    if (index < 0 || index >= source.length) return false
    const code = source.charCodeAt(index)
    if (code < 128) return isFastAsciiAlnumCode(code)
    return LETTER_OR_NUMBER_RE.test(source.charAt(index))
  }

  function isJoinableGap(source, from, to) {
    if (from >= to) return true
    for (let k = from; k < to; k += 1) {
      const c = source.charCodeAt(k)
      if (
        c === 32 ||
        c === 45 ||
        c === 9 ||
        c === 10 ||
        c === 13 ||
        (c >= 0x2010 && c <= 0x2015) ||
        c === 0x2212
      ) {
        continue
      }
      return false
    }
    return true
  }

  // Tokenize text or a phrase into lowercase atomic words with exact UTF-16 offsets.
  // Greek letters split into standalone word tokens ("interleukin-1β" -> ["interleukin","1","beta"],
  // "transforming growth factor-β1" -> ["transforming","growth","factor","beta","1"]) so
  // Greek-symbol and spelled-out forms share one normalized representation.
  function tokenizePhraseWithOffsets(rawText) {
    const source = String(rawText || "")
    const len = source.length
    const tokens = []
    let i = 0
    while (i < len) {
      const code = source.charCodeAt(i)
      if (code >= 0x0370 && code <= 0x03ff) {
        const greek = GREEK_TO_WORD[source.charAt(i)]
        if (greek) {
          const prev = tokens.length ? tokens[tokens.length - 1] : null
          tokens.push({
            word: greek,
            start: i,
            end: i + 1,
            joinableFromPrev: !!prev && isJoinableGap(source, prev.end, i),
          })
          i += 1
          continue
        }
      }
      if (!isWordCharAt(source, i)) {
        i += 1
        continue
      }
      const start = i
      while (i < len) {
        const curCode = source.charCodeAt(i)
        if (curCode < 128) {
          if (isFastAsciiAlnumCode(curCode)) {
            i += 1
            continue
          }
          // Keep internal slash/plus/comma/apostrophe inside biological tokens like "a/c", "h+/k+", "1,4", "5'"
          if (
            (curCode === 47 || curCode === 43 || curCode === 44) &&
            i > start &&
            i + 1 < len &&
            isWordCharAt(source, i + 1) &&
            !(source.charCodeAt(i + 1) >= 0x0370 && source.charCodeAt(i + 1) <= 0x03ff)
          ) {
            i += 1
            continue
          }
          break
        }
        if (curCode >= 0x0370 && curCode <= 0x03ff && GREEK_TO_WORD[source.charAt(i)]) break
        if (LETTER_OR_NUMBER_RE.test(source.charAt(i))) {
          i += 1
          continue
        }
        break
      }
      const prev = tokens.length ? tokens[tokens.length - 1] : null
      tokens.push({
        word: source.slice(start, i).toLowerCase(),
        start,
        end: i,
        joinableFromPrev: !!prev && isJoinableGap(source, prev.end, start),
      })
    }
    return tokens
  }

  function tokenizePhraseWords(rawText) {
    const tokens = tokenizePhraseWithOffsets(rawText)
    const words = new Array(tokens.length)
    for (let i = 0; i < tokens.length; i += 1) {
      words[i] = tokens[i].word
    }
    return words
  }

  function registerRelaxedToken(map, canonicalKeyOwners, key, symbol, kind, baseBlocklistKey = "") {
    if (!key) return
    const canonicalOwner = canonicalKeyOwners.get(key)
    if (canonicalOwner && canonicalOwner !== symbol) return
    const existing = map.get(key)
    if (existing === AMBIGUOUS_OWNER) return
    if (existing) {
      if (existing.symbol !== symbol) {
        map.set(key, AMBIGUOUS_OWNER)
        return
      }
      // Same gene: upgrade kind if a more permissive classification arrives (name > word_alias > symbol/alias)
      if (kind === "name" || (kind === "word_alias" && existing.kind !== "name")) {
        existing.kind = kind
      }
      if (!baseBlocklistKey) {
        existing.baseBlocklistKey = ""
      }
      return
    }
    map.set(key, { symbol, kind, baseBlocklistKey })
  }

  function insertPhraseWords(rootNode, words, symbol, matchedBy, baseBlocklistKey = "") {
    if (!Array.isArray(words) || words.length < 2) return
    let node = rootNode
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i]
      let next = node.children.get(w)
      if (!next) {
        next = { children: new Map(), terminal: null }
        node.children.set(w, next)
      }
      node = next
    }
    if (node.terminal === AMBIGUOUS_OWNER) return
    if (node.terminal) {
      if (node.terminal.symbol !== symbol) {
        node.terminal = AMBIGUOUS_OWNER
      } else if (!baseBlocklistKey) {
        node.terminal.baseBlocklistKey = ""
      }
      return
    }
    node.terminal = { symbol, matchedBy, baseBlocklistKey }
  }

  function isPhraseIndexableAlias(cleanAlias) {
    if (!cleanAlias) return false
    // Explicit space-separated aliases ("E cadherin", "Granzyme K", "Cyclin H")
    if (/\s/.test(cleanAlias)) return true
    // Hyphenated prose aliases with a real lowercase word ("E-cadherin", "Cyclin-H", "β-catenin");
    // keep ALL-CAPS acronym+digit aliases ("AT-1", "AND-1", "ALL-1", "HER-2") out of the
    // case-insensitive space-separated phrase trie so they never match "at 1" or "and 1".
    return /[a-z]{4,}/.test(cleanAlias)
  }

  function extractGreekBackedSymbolKey(symbol, geneName) {
    if (!symbol || symbol.length < 3 || !geneName) return ""
    const nameWords = tokenizePhraseWords(geneName)
    if (nameWords.length < 2) return ""
    const lastWord = nameWords[nameWords.length - 1]
    const expectedLetter = GREEK_NAME_SUFFIX_TO_SYMBOL_LETTER[lastWord]
    if (!expectedLetter) return ""
    if (!symbol.endsWith(expectedLetter)) return ""
    return foldCompactKey(symbol.slice(0, -1) + lastWord)
  }

  function collectNameVariants(rawName) {
    const clean = String(rawName || "").trim()
    if (!clean) return []
    const variants = [clean]
    if (clean.endsWith(")") && clean.includes("(")) {
      const stripped = clean.replace(TRAILING_PARENS_RE, "").trim()
      if (stripped && stripped.length >= 4 && stripped !== clean) {
        variants.push(stripped)
      }
    }
    return variants
  }

  function isCompactMultiWordGeneName(nameVariant, words) {
    if (!nameVariant || nameVariant.length > MAX_INDEXED_GENE_NAME_LENGTH) return false
    if (words.length === 2) return true
    // Allow 2-unit cytokine/enzyme names whose digit+Greek subunit splits into 2 tokens
    // (e.g. "interleukin 1 beta" -> "Interleukin-1β").
    return words.length === 3 && PURE_DIGIT_ISOFORM_RE.test(words[1]) && GREEK_WORDS.has(words[2])
  }

  function* buildRelaxedIndexesSteps(geneMap) {
    const safeGeneMap = geneMap && typeof geneMap === "object" ? geneMap : {}
    const symbols = Object.keys(safeGeneMap)
    const canonicalKeyOwners = new Map()
    const relaxedTokenLookup = new Map()
    const phraseTrieRoot = { children: new Map(), terminal: null }

    // Pass 1: register canonical symbols so no alias of another gene can ever steal a canonical key.
    for (let idx = 0; idx < symbols.length; idx += 1) {
      const symbol = normalizeSymbol(symbols[idx])
      if (!symbol) continue
      const key = foldCompactKey(symbol)
      if (key) {
        if (!canonicalKeyOwners.has(key)) {
          canonicalKeyOwners.set(key, symbol)
        } else if (canonicalKeyOwners.get(key) !== symbol) {
          canonicalKeyOwners.set(key, AMBIGUOUS_OWNER)
        }
        registerRelaxedToken(relaxedTokenLookup, canonicalKeyOwners, key, symbol, "symbol")
      }
      if ((idx & 7) === 7) yield
    }

    // Pass 2: register Greek-backed canonical symbols, official gene names (`gene.n`),
    // and relaxed HGNC + curated aliases (`gene.a`) with strict multi-gene collision dropping.
    for (let idx = 0; idx < symbols.length; idx += 1) {
      const rawSymbol = symbols[idx]
      const symbol = normalizeSymbol(rawSymbol)
      const entry = safeGeneMap[rawSymbol]
      if (!symbol || !entry || typeof entry !== "object") continue

      const rawName = typeof entry.n === "string" ? entry.n.trim() : ""
      if (rawName) {
        const greekKey = extractGreekBackedSymbolKey(symbol, rawName)
        if (greekKey && greekKey !== foldCompactKey(symbol)) {
          registerRelaxedToken(relaxedTokenLookup, canonicalKeyOwners, greekKey, symbol, "symbol")
        }

        for (const nameVariant of collectNameVariants(rawName)) {
          const words = tokenizePhraseWords(nameVariant)
          if (words.length === 1) {
            const singleWord = words[0]
            if (singleWord.length >= 4 && singleWord !== foldCompactKey(symbol)) {
              registerRelaxedToken(
                relaxedTokenLookup,
                canonicalKeyOwners,
                singleWord,
                symbol,
                "name",
              )
            }
          } else if (isCompactMultiWordGeneName(nameVariant, words)) {
            insertPhraseWords(phraseTrieRoot, words, symbol, "name")
          }
        }
      }

      const aliases = Array.isArray(entry.a) ? entry.a : []
      for (const rawAlias of aliases) {
        const cleanAlias = normalizeAliasKey(rawAlias)
        if (!cleanAlias || isBareGreekSubunitAlias(cleanAlias)) continue
        // Register compact form first so cross-gene collisions between hyphenated and
        // unhyphenated spellings (e.g. "DUP-1" vs "dup1") are tracked uniformly before
        // inserting into the relaxed phrase trie.
        const compact = foldCompactKey(cleanAlias)
        const isWordAlias =
          !/\s/.test(cleanAlias) &&
          cleanAlias.length >= 5 &&
          PURE_ASCII_LETTERS_RE.test(cleanAlias) &&
          ASCII_LOWER_RE.test(cleanAlias)
        if (!/\s/.test(cleanAlias) && compact && compact.length >= 2) {
          registerRelaxedToken(
            relaxedTokenLookup,
            canonicalKeyOwners,
            compact,
            symbol,
            isWordAlias ? "word_alias" : "alias",
          )
          if (isWordAlias && isPluralizableWord(compact)) {
            registerRelaxedToken(
              relaxedTokenLookup,
              canonicalKeyOwners,
              `${compact}s`,
              symbol,
              "word_alias",
              normalizeBlocklistTerm(cleanAlias),
            )
          }
        }
      }

      if ((idx & 1) === 1) yield
    }

    // Pass 3: register multi-word/hyphenated prose aliases into phraseTrieRoot only when their
    // compact key is uniquely owned by this gene (never leaking ALL-CAPS "AT-1" -> "at 1").
    for (let idx = 0; idx < symbols.length; idx += 1) {
      const rawSymbol = symbols[idx]
      const symbol = normalizeSymbol(rawSymbol)
      const entry = safeGeneMap[rawSymbol]
      if (!symbol || !entry || typeof entry !== "object") continue
      const aliases = Array.isArray(entry.a) ? entry.a : []
      for (const rawAlias of aliases) {
        const cleanAlias = normalizeAliasKey(rawAlias)
        if (!cleanAlias || isBareGreekSubunitAlias(cleanAlias)) continue
        if (!isPhraseIndexableAlias(cleanAlias)) continue
        const words = tokenizePhraseWords(cleanAlias)
        if (words.length < 2) continue
        const compact = foldCompactKey(cleanAlias)
        const canonicalOwner = compact ? canonicalKeyOwners.get(compact) : null
        if (canonicalOwner && canonicalOwner !== symbol) continue
        const tokenOwner = compact ? relaxedTokenLookup.get(compact) : null
        if (tokenOwner === AMBIGUOUS_OWNER) continue
        if (tokenOwner && tokenOwner.symbol !== symbol) continue
        insertPhraseWords(phraseTrieRoot, words, symbol, "alias")
        const lastWord = words[words.length - 1]
        if (isPluralizableWord(lastWord)) {
          const pluralWords = words.slice(0, -1)
          pluralWords.push(`${lastWord}s`)
          insertPhraseWords(
            phraseTrieRoot,
            pluralWords,
            symbol,
            "alias",
            normalizeBlocklistTerm(cleanAlias),
          )
        }
      }
      if ((idx & 7) === 7) yield
    }

    return { relaxedTokenLookup, phraseTrieRoot }
  }

  function isEligibleRelaxedTokenSurface(surfaceText, entryKind) {
    if (entryKind === "name" || entryKind === "word_alias") return true
    if (!surfaceText) return false
    if (DIGIT_RE.test(surfaceText)) return true
    if (GREEK_CHAR_RE.test(surfaceText)) return true
    if (surfaceText.includes("-") || surfaceText.includes("/")) return true
    if (DASH_RE.test(surfaceText)) {
      DASH_RE.lastIndex = 0
      return true
    }
    const hasUpper = ASCII_UPPER_RE.test(surfaceText)
    const hasLower = ASCII_LOWER_RE.test(surfaceText)
    // All-uppercase token (e.g. OCT4, CD85I, REPRIMO)
    if (hasUpper && !hasLower) return true
    // Internal uppercase letter (CamelCase/mixed-case like cGAS, GzmK, RhoA, pRb, mTOR)
    if (hasUpper && hasLower && ASCII_UPPER_RE.test(surfaceText.slice(1))) return true
    // Pure Title Case or lowercase ASCII word
    const lowered = surfaceText.toLowerCase()
    if (RELAXED_PROSE_STOPWORDS.has(lowered)) return false
    // Title Case biological tokens (e.g. Htt, Myc, Fos, Akt, Bax, Pten, Nanog, Gzmk, Reprimo).
    // Common English or brand-name collisions are handled via the shared blocklist rather than
    // disabling Title Case across the genome.
    if (hasUpper && hasLower && surfaceText.length >= 3) return true
    // All-lowercase pure-letter tokens: require no uppercase-only acronym collision noise
    // (names and lowercase/mixed-case word aliases already returned true above).
    return false
  }

  function compareCandidateLists(left, right) {
    const leftList = Array.isArray(left) ? left : []
    const rightList = Array.isArray(right) ? right : []
    const leftScore = leftList.reduce((sum, item) => sum + (Number(item && item.length) || 0), 0)
    const rightScore = rightList.reduce((sum, item) => sum + (Number(item && item.length) || 0), 0)
    if (leftScore !== rightScore) return leftScore - rightScore
    if (leftList.length !== rightList.length) return rightList.length - leftList.length
    for (let i = 0; i < Math.min(leftList.length, rightList.length); i += 1) {
      const byStart =
        (Number(rightList[i] && rightList[i].index) || 0) -
        (Number(leftList[i] && leftList[i].index) || 0)
      if (byStart !== 0) return byStart
      const byLength =
        (Number(leftList[i] && leftList[i].length) || 0) -
        (Number(rightList[i] && rightList[i].length) || 0)
      if (byLength !== 0) return byLength
    }
    return 0
  }

  function selectBestRunCandidates(candidates) {
    const sorted = sortCandidates(candidates)
    const memo = new Map()

    function solve(index) {
      if (index >= sorted.length) return []
      if (memo.has(index)) return memo.get(index)

      const skipped = solve(index + 1)
      const current = sorted[index]
      const currentEnd =
        (Number(current && current.index) || 0) + (Number(current && current.length) || 0)
      let nextIndex = index + 1
      while (nextIndex < sorted.length) {
        const nextStart = Number(sorted[nextIndex] && sorted[nextIndex].index) || 0
        if (nextStart >= currentEnd) break
        nextIndex += 1
      }
      const taken = [current].concat(solve(nextIndex))
      const best = compareCandidateLists(taken, skipped) >= 0 ? taken : skipped
      memo.set(index, best)
      return best
    }

    return solve(0)
  }

  function collectRunCandidates(tokenText, runOffset, trieRoot) {
    const source = String(tokenText || "")
    if (!source || !trieRoot) return []
    const candidates = []

    for (let start = 0; start < source.length; start += 1) {
      if (start > 0 && source.charAt(start - 1) !== "-") continue
      let node = trieRoot
      let cursor = start
      while (cursor < source.length) {
        const ch = source.charAt(cursor)
        node = node.children[ch]
        if (!node) break
        cursor += 1
        if (node.terminal && (cursor === source.length || source.charAt(cursor) === "-")) {
          candidates.push({
            symbol: node.terminal,
            index: runOffset + start,
            length: cursor - start,
            text: source.slice(start, cursor),
            matchedBy: "symbol",
            priority: 1,
          })
        }
      }
    }

    return selectBestRunCandidates(candidates)
  }

  function collectCandidates(text, trieRoot) {
    const source = String(text || "")
    if (!source || !trieRoot) return []

    const matches = []
    let index = 0
    while (index < source.length) {
      const firstCode = source.charCodeAt(index)
      if (!isUppercaseLetterCode(firstCode) || !hasLeftBoundary(source, index)) {
        index += 1
        continue
      }

      let runEnd = index
      while (runEnd < source.length && isGeneTokenChar(source, runEnd)) {
        runEnd += 1
      }
      if (!hasRightBoundary(source, runEnd)) {
        index = Math.max(runEnd, index + 1)
        continue
      }
      const runText = source.slice(index, runEnd)
      const runMatches = collectRunCandidates(runText, index, trieRoot)
      if (runMatches.length) {
        matches.push(...runMatches)
      }
      index = Math.max(runEnd, index + 1)
    }

    return matches
  }

  function collectAliasCandidates(text, trieRoot, aliasLookup) {
    const source = String(text || "")
    if (!source || !trieRoot || !aliasLookup) return []
    const folded = foldAliasTextForScan(source)
    const matches = []
    let index = 0

    while (index < folded.length) {
      if (!hasAliasLeftBoundary(source, index)) {
        index += 1
        continue
      }

      let node = trieRoot
      let cursor = index
      let bestCandidate = null

      while (cursor < folded.length) {
        const ch = folded.charAt(cursor)
        node = node.children[ch]
        if (!node) break
        cursor += 1

        if (node.terminal && hasAliasRightBoundary(source, cursor)) {
          const symbol = aliasLookup[node.terminal]
          if (symbol) {
            bestCandidate = {
              symbol,
              index,
              length: cursor - index,
              text: source.slice(index, cursor),
              matchedBy: "alias",
              priority: 2,
            }
          }
        }
      }

      if (bestCandidate) {
        matches.push(bestCandidate)
        index = bestCandidate.index + bestCandidate.length
        continue
      }

      index += 1
    }

    return matches
  }

  function lookupRelaxedRunSegment(segment, offset, relaxedTokenLookup) {
    const key = foldCompactKey(segment)
    if (!key) return null
    // Bare Greek characters or Greek+digit tokens (e.g. mathematical "ρ", "Ρ", "β3", "Δ")
    // must never fold into canonical symbols or aliases like RHO.
    if (GREEK_CHAR_RE.test(segment) && BARE_GREEK_SUBUNIT_RE.test(key)) return null
    const entry = relaxedTokenLookup.get(key)
    if (!entry || entry === AMBIGUOUS_OWNER) return null
    if (!isEligibleRelaxedTokenSurface(segment, entry.kind)) return null
    return {
      symbol: entry.symbol,
      index: offset,
      length: segment.length,
      text: segment,
      matchedBy: entry.kind === "name" ? "name" : entry.kind === "symbol" ? "symbol" : "alias",
      priority: 3,
      baseBlocklistKey: entry.baseBlocklistKey || "",
    }
  }

  function collectRelaxedRunCandidates(runText, runOffset, relaxedTokenLookup) {
    const whole = lookupRelaxedRunSegment(runText, runOffset, relaxedTokenLookup)
    if (whole) return [whole]
    // If the run contains dashes (e.g. "Cdk1-dependent" or "Egr-1-mediated"), check
    // dash-bounded sub-spans so biological prefixes still highlight cleanly.
    const boundaries = [0]
    for (let i = 0; i < runText.length; i += 1) {
      if (isDashChar(runText.charAt(i))) {
        boundaries.push(i)
        boundaries.push(i + 1)
      }
    }
    if (boundaries.length === 1) return []
    boundaries.push(runText.length)

    const candidates = []
    for (let a = 0; a < boundaries.length; a += 2) {
      const start = boundaries[a]
      // Never strip a 1-character dash neighbor (e.g. "CAR-T", "pre-B", "T-ALK", "B-ALL");
      // real biological modifier compounds ("Cdk1-dependent", "Egr-1-mediated", "anti-CD22")
      // always have >=2-character modifier segments.
      if (a > 0 && boundaries[a - 1] - boundaries[a - 2] < 2) continue
      for (let b = a + 1; b < boundaries.length; b += 2) {
        const end = boundaries[b]
        if (start === 0 && end === runText.length) continue
        if (end <= start) continue
        if (b + 2 < boundaries.length && boundaries[b + 2] - boundaries[b + 1] < 2) continue
        const sub = runText.slice(start, end)
        const hit = lookupRelaxedRunSegment(sub, runOffset + start, relaxedTokenLookup)
        if (hit) candidates.push(hit)
      }
    }
    return selectBestRunCandidates(candidates)
  }

  function collectRelaxedTokenCandidates(text, relaxedTokenLookup) {
    const source = String(text || "")
    if (!source || !relaxedTokenLookup || relaxedTokenLookup.size === 0) return []
    const matches = []
    let index = 0
    while (index < source.length) {
      if (!isLetterOrNumber(source, index) || !hasLeftBoundary(source, index)) {
        index += 1
        continue
      }
      let runEnd = index
      while (runEnd < source.length && isRelaxedTokenChar(source, runEnd)) {
        runEnd += 1
      }
      if (!hasRightBoundary(source, runEnd)) {
        index = Math.max(runEnd, index + 1)
        continue
      }
      const runText = source.slice(index, runEnd)
      const runMatches = collectRelaxedRunCandidates(runText, index, relaxedTokenLookup)
      if (runMatches.length) {
        matches.push(...runMatches)
      }
      index = Math.max(runEnd, index + 1)
    }
    return matches
  }

  function collectPhraseCandidates(text, phraseTrieRoot) {
    const source = String(text || "")
    if (!source || !phraseTrieRoot || phraseTrieRoot.children.size === 0) return []
    const tokens = tokenizePhraseWithOffsets(source)
    if (tokens.length < 2) return []
    const matches = []

    for (let startIdx = 0; startIdx < tokens.length; startIdx += 1) {
      let node = phraseTrieRoot.children.get(tokens[startIdx].word)
      if (!node) continue
      let best = null
      for (let endIdx = startIdx + 1; endIdx < tokens.length; endIdx += 1) {
        if (!tokens[endIdx].joinableFromPrev) break
        node = node.children.get(tokens[endIdx].word)
        if (!node) break
        if (node.terminal && node.terminal !== AMBIGUOUS_OWNER) {
          const spanStart = tokens[startIdx].start
          const spanEnd = tokens[endIdx].end
          if (hasAliasLeftBoundary(source, spanStart) && hasAliasRightBoundary(source, spanEnd)) {
            best = {
              symbol: node.terminal.symbol,
              index: spanStart,
              length: spanEnd - spanStart,
              text: source.slice(spanStart, spanEnd),
              matchedBy: node.terminal.matchedBy,
              priority: 4,
              baseBlocklistKey: node.terminal.baseBlocklistKey || "",
            }
          }
        }
      }
      if (best) {
        matches.push(best)
      }
    }
    return matches
  }

  function foldBlocklistTextForScan(rawText) {
    const source = String(rawText || "")
    let folded = ""
    const originalStarts = []
    const originalEnds = []

    for (let index = 0; index < source.length;) {
      const codePoint = source.codePointAt(index)
      const character = String.fromCodePoint(codePoint)
      const characterEnd = index + character.length
      const normalized = character.replace(DASH_RE, "-").toUpperCase()
      folded += normalized
      for (let offset = 0; offset < normalized.length; offset += 1) {
        originalStarts.push(index)
        originalEnds.push(characterEnd)
      }
      index = characterEnd
    }

    return { folded, originalStarts, originalEnds }
  }

  function collectBlockedSpans(text, trieRoot) {
    const source = String(text || "")
    if (!source || !trieRoot) return []
    const { folded, originalStarts, originalEnds } = foldBlocklistTextForScan(source)
    const spans = []

    for (let start = 0; start < folded.length; start += 1) {
      // Unicode uppercase expansion can produce multiple folded code units for one
      // source character. A blocklisted phrase may start only at a real source
      // character boundary so reported spans always map back to the DOM exactly.
      if (start > 0 && originalStarts[start] === originalStarts[start - 1]) continue
      const originalStart = originalStarts[start]
      if (!hasAliasLeftBoundary(source, originalStart)) continue

      let node = trieRoot
      let cursor = start
      while (cursor < folded.length) {
        node = node.children[folded.charAt(cursor)]
        if (!node) break
        cursor += 1
        const endsAtSourceBoundary =
          cursor === folded.length || originalStarts[cursor] !== originalStarts[cursor - 1]
        if (!node.terminal || !endsAtSourceBoundary) continue
        const originalEnd = originalEnds[cursor - 1]
        if (!hasAliasRightBoundary(source, originalEnd)) continue
        spans.push({
          index: originalStart,
          length: originalEnd - originalStart,
          text: source.slice(originalStart, originalEnd),
          term: node.terminal,
        })
      }
    }

    return spans
  }

  function overlapsBlockedSpan(candidate, blockedSpans) {
    const start = Number(candidate && candidate.index) || 0
    const end = start + (Number(candidate && candidate.length) || 0)
    for (const span of Array.isArray(blockedSpans) ? blockedSpans : []) {
      const left = Number(span && span.index) || 0
      const right = left + (Number(span && span.length) || 0)
      if (start < right && end > left) return true
    }
    return false
  }

  function filterCandidates(candidates, options) {
    const opts = options && typeof options === "object" ? options : {}
    const geneMap = opts.geneMap && typeof opts.geneMap === "object" ? opts.geneMap : null
    // Single blocklist Set — the caller (content.js) merges defaults + user choices
    // into one set, so the matcher just blocks whatever it's told to block.
    const blocklist =
      opts.blocklist instanceof Set ? opts.blocklist : normalizeBlocklist(opts.blocklist)
    const accepted = []

    for (const candidate of Array.isArray(candidates) ? candidates : []) {
      const symbol = normalizeSymbol(candidate && candidate.symbol)
      if (!symbol) continue
      if (geneMap && !geneMap[symbol]) continue
      const candidateText = String(candidate.text || symbol)
      const candidateKey = normalizeBlocklistTerm(candidateText)
      const baseBlocklistKey = candidate.baseBlocklistKey
        ? normalizeBlocklistTerm(candidate.baseBlocklistKey)
        : ""
      if (
        blocklist.has(candidateKey) ||
        blocklist.has(symbol) ||
        (baseBlocklistKey && blocklist.has(baseBlocklistKey))
      ) {
        continue
      }
      const out = {
        symbol,
        index: Number(candidate.index || 0),
        length: Number(candidate.length || symbol.length),
        text: candidateText,
        matchedBy: String(candidate.matchedBy || "symbol"),
      }
      if (typeof candidate.priority === "number") {
        out.priority = candidate.priority
      }
      accepted.push(out)
    }

    return accepted
  }

  function sortCandidates(candidates) {
    return [...(Array.isArray(candidates) ? candidates : [])].sort((left, right) => {
      const leftIndex = Number(left && left.index) || 0
      const rightIndex = Number(right && right.index) || 0
      if (leftIndex !== rightIndex) return leftIndex - rightIndex
      const leftLength = Number(left && left.length) || 0
      const rightLength = Number(right && right.length) || 0
      if (leftLength !== rightLength) return rightLength - leftLength
      const leftPriority = Number(left && left.priority) || 99
      const rightPriority = Number(right && right.priority) || 99
      return leftPriority - rightPriority
    })
  }

  function overlapsAccepted(candidate, accepted) {
    const start = Number(candidate && candidate.index) || 0
    const end = start + (Number(candidate && candidate.length) || 0)
    for (const match of Array.isArray(accepted) ? accepted : []) {
      const left = Number(match && match.index) || 0
      const right = left + (Number(match && match.length) || 0)
      if (start < right && end > left) return true
    }
    return false
  }

  function resolveLayeredMatches(candidates) {
    // Longest span wins so full gene names like "AKT1 substrate 1" (AKT1S1) beat
    // embedded shorter symbols ("AKT1"). On equal length, lower tier priority wins
    // (Tier 1 exact symbol > Tier 2 exact alias > Tier 3 relaxed token > Tier 4 phrase).
    const ranked = [...candidates].sort((left, right) => {
      const lenDiff = (Number(right.length) || 0) - (Number(left.length) || 0)
      if (lenDiff !== 0) return lenDiff
      const prioDiff = (Number(left.priority) || 99) - (Number(right.priority) || 99)
      if (prioDiff !== 0) return prioDiff
      return (Number(left.index) || 0) - (Number(right.index) || 0)
    })
    const accepted = []
    for (const candidate of ranked) {
      if (overlapsAccepted(candidate, accepted)) continue
      accepted.push({
        symbol: candidate.symbol,
        index: candidate.index,
        length: candidate.length,
        text: candidate.text,
        matchedBy: candidate.matchedBy,
      })
    }
    return sortCandidates(accepted)
  }

  function filterContextualMatches(matches, text, after, geneMap) {
    if (!Array.isArray(matches) || !matches.length) return []
    const safeGeneMap = geneMap && typeof geneMap === "object" ? geneMap : {}
    const safeAfter = String(after || "")
    const kept = []

    for (const match of matches) {
      const end = (Number(match.index) || 0) + (Number(match.length) || 0)
      const trailingContext = text.slice(end) + safeAfter
      const geneName = String((safeGeneMap[match.symbol] && safeGeneMap[match.symbol].n) || "")

      if (
        TRAILING_RECEPTOR_RE.test(trailingContext) &&
        !GENE_NAME_HAS_RECEPTOR_RE.test(geneName) &&
        !GENE_NAME_HAS_RECEPTOR_RE.test(match.text)
      ) {
        continue
      }
      if (
        TRAILING_LIGAND_RE.test(trailingContext) &&
        !GENE_NAME_HAS_LIGAND_RE.test(geneName) &&
        !GENE_NAME_HAS_LIGAND_RE.test(match.text)
      ) {
        continue
      }
      if (match.matchedBy === "name") {
        if (TRAILING_NAME_MODIFIER_RE.test(trailingContext)) continue
        if (
          !ENDS_WITH_DIGIT_RE.test(match.text) &&
          TRAILING_ISOFORM_DIGIT_RE.test(trailingContext)
        ) {
          continue
        }
      }
      kept.push(match)
    }

    // Suppress redundant verbose `name` pill when immediately followed by an appositive or
    // parenthetical symbol/alias for the exact same gene (e.g. "Transferrin receptor (TfR1)",
    // "Transferrin receptor protein 1 - TfR1", "vimentin (VIM)").
    const deduped = []
    for (let i = 0; i < kept.length; i += 1) {
      const cur = kept[i]
      if (cur.matchedBy === "name") {
        const curEnd = cur.index + cur.length
        let shadowed = false
        for (let j = i + 1; j < kept.length; j += 1) {
          const next = kept[j]
          const gapLen = next.index - curEnd
          if (gapLen > 24) break
          if (next.symbol !== cur.symbol || next.matchedBy === "name") continue
          const gap = text.slice(curEnd, next.index)
          if (!SENTENCE_BREAK_RE.test(gap) && APPOSITIVE_SEPARATOR_RE.test(gap)) {
            shadowed = true
            break
          }
        }
        if (shadowed) continue
      }
      deduped.push(cur)
    }
    return deduped
  }

  function createGeneMatcher(geneMap, options) {
    return finishSteps(createGeneMatcherSteps(geneMap, options))
  }

  // One lexical implementation, two schedulers. Cached recognition must not
  // turn building the 19k-gene indexes into a long host-rendering task.
  function createGeneMatcherCooperatively(geneMap, options, windowRef = root) {
    const steps = createGeneMatcherSteps(geneMap, options)
    return new Promise((resolve, reject) => {
      const schedule = () => {
        root.IconoplasmContentLifecycle.scheduleRecognitionWork(run, { windowRef })
      }
      const run = (deadline) => {
        try {
          const now = () => windowRef.performance?.now?.() ?? Date.now()
          const start = now()
          let count = 0
          const loaded = windowRef.document?.readyState === "complete"
          const sliceBudgetMs = loaded ? 4 : 8
          while (
            now() - start < sliceBudgetMs &&
            (loaded || !deadline || deadline.timeRemaining() > 2)
          ) {
            do {
              const step = steps.next()
              if (step.done) {
                resolve(step.value)
                return
              }
              count++
            } while (count % 32 !== 0)
          }
          schedule()
        } catch (error) {
          reject(error)
        }
      }
      schedule()
    })
  }

  function* createGeneMatcherSteps(geneMap, options) {
    const safeGeneMap = geneMap && typeof geneMap === "object" ? geneMap : {}
    const exactTrie = yield* buildTrieSteps(Object.keys(safeGeneMap))
    const aliasLookup = yield* buildAliasLookupSteps(safeGeneMap)
    const aliasTrie = yield* buildTrieSteps(Object.keys(aliasLookup), normalizeAliasKey)
    const { relaxedTokenLookup, phraseTrieRoot } = yield* buildRelaxedIndexesSteps(safeGeneMap)
    const blocklist = normalizeBlocklist(options && options.blocklist)
    const blocklistTrie = blocklist.size
      ? yield* buildTrieSteps([...blocklist], normalizeBlocklistTerm)
      : null
    const matcherOptions = Object.assign({}, options || {}, {
      geneMap: safeGeneMap,
      blocklist,
    })
    return {
      collectCandidates(text) {
        return collectCandidates(text, exactTrie).map(({ symbol, index, length, text: t }) => ({
          symbol,
          index,
          length,
          text: t,
        }))
      },
      collectAliasCandidates(text) {
        return collectAliasCandidates(text, aliasTrie, aliasLookup).map(
          ({ symbol, index, length, text: t, matchedBy }) => ({
            symbol,
            index,
            length,
            text: t,
            matchedBy,
          }),
        )
      },
      filterCandidates(candidates) {
        return filterCandidates(candidates, matcherOptions).map(
          ({ symbol, index, length, text: t, matchedBy }) => ({
            symbol,
            index,
            length,
            text: t,
            matchedBy,
          }),
        )
      },
      hasBlocklist() {
        return !!blocklistTrie
      },
      findMatches(text, surroundings = null) {
        const before = String(surroundings?.before || "")
        const after = String(surroundings?.after || "")
        const localBlockedSpans = collectBlockedSpans(text, blocklistTrie)
        const crossTagBlockedSpans =
          before || after
            ? collectBlockedSpans(before + text + after, blocklistTrie).map((span) =>
                Object.assign({}, span, { index: span.index - before.length }),
              )
            : []
        const blockedSpans = crossTagBlockedSpans.length
          ? localBlockedSpans.concat(crossTagBlockedSpans)
          : localBlockedSpans
        const allCandidates = [
          ...collectCandidates(text, exactTrie),
          ...collectAliasCandidates(text, aliasTrie, aliasLookup),
          ...collectRelaxedTokenCandidates(text, relaxedTokenLookup),
          ...collectPhraseCandidates(text, phraseTrieRoot),
        ]
        const surviving = filterCandidates(allCandidates, matcherOptions).filter(
          (candidate) => !overlapsBlockedSpan(candidate, blockedSpans),
        )
        return filterContextualMatches(resolveLayeredMatches(surviving), text, after, safeGeneMap)
      },
    }
  }

  const api = {
    buildTrie,
    buildAliasLookup,
    collectCandidates,
    collectAliasCandidates,
    filterCandidates,
    foldCompactKey,
    tokenizePhraseWords,
    createGeneMatcher,
    createGeneMatcherCooperatively,
  }

  root.IconoplasmContentMatcher = api
})(typeof globalThis !== "undefined" ? globalThis : this)
