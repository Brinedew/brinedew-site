import fs from "node:fs"
import path from "node:path"
import { Element, ElementContent, Parent, Root, Text } from "hast"
import { toHtml } from "hast-util-to-html"
import { FullSlug, resolveRelative } from "./path"

function hastToString(node: ElementContent | Root | Parent): string {
  if (node.type === "text") return (node as Text).value
  if ("children" in node && Array.isArray(node.children)) {
    return node.children.map((c) => hastToString(c as ElementContent)).join("")
  }
  return ""
}

export interface GlossaryEntry {
  id: string
  term: string
  aliases: string[]
  definition: string
  autoLink: boolean
}

export interface GlossaryPayloadEntry {
  id: string
  term: string
  html: string
  text: string
}

interface PatternSpec {
  entry: GlossaryEntry
  pattern: string
  caseSensitive: boolean
}

interface CompiledMatcher {
  regex: RegExp
  caseSensitiveLookup: Map<string, GlossaryEntry>
  caseInsensitiveLookup: Map<string, GlossaryEntry>
}

const AUTO_LINK_BLOCKLIST = new Set<string>([])

const IRREGULAR_DERIVATIONS: Record<string, string[]> = {
  soma: ["somatic"],
  progeria: ["progeroid"],
  lumen: ["luminal"],
  apical: ["apically"],
  basal: ["basally"],
  dorsal: ["dorsally"],
  ventral: ["ventrally"],
  caudal: ["caudally"],
  rostral: ["rostrally"],
  proximal: ["proximally"],
  distal: ["distally"],
  medial: ["medially"],
  lateral: ["laterally"],
}

const SKIP_SLUG_PREFIXES = ["apps/", "settings/"]
const SKIP_EXACT_SLUGS = new Set([
  "wiki/glossary",
  "wiki/index",
  "wiki/wiki-assessment",
  "index",
  "about",
])

const STOP_SECTION_HEADINGS = new Set([
  "references",
  "citations",
  "see also",
  "notes",
  "data and figures",
  "further reading",
])

const SKIP_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "a",
  "code",
  "pre",
  "kbd",
  "samp",
  "script",
  "style",
  "svg",
  "math",
  "figcaption",
  "button",
  "summary",
])

const SKIP_CLASSES = new Set([
  "katex",
  "katex-display",
  "glossary-term",
  "no-glossary",
  "footnotes",
])

const PLURALIZABLE_EXCLUSIONS = new Set([
  "ad libitum",
  "allosteric",
  "anoikis",
  "apoptosis",
  "autocrine signaling",
  "autophagy",
  "bistability",
  "catabolism",
  "cell-autonomous",
  "cis-regulatory",
  "constitutive",
  "contact inhibition",
  "cytosol",
  "cytotoxic",
  "dedifferentiation",
  "differentiation",
  "diploid",
  "dysplasia",
  "ectopic",
  "endocrine signaling",
  "endothelium",
  "epigenetics",
  "epistasis",
  "epithelium",
  "euchromatin",
  "fibrosis",
  "frailty",
  "frailty variance",
  "gene expression",
  "genome instability",
  "germline",
  "haploid",
  "haploinsufficiency",
  "hematopoietic",
  "hemizygous",
  "heterochromatin",
  "heterozygous",
  "histology",
  "homeostasis",
  "homozygous",
  "hyperplasia",
  "hypoxia",
  "hysteresis",
  "in situ",
  "in vitro",
  "in vivo",
  "inducible",
  "inflammaging",
  "iteroparity",
  "juxtacrine signaling",
  "kin selection",
  "kinase signaling",
  "lateral inhibition",
  "lentiviral",
  "lineage commitment",
  "lymphoid",
  "meiosis",
  "mesenchyme",
  "metastasis",
  "microsatellite instability",
  "mismatch repair",
  "mitosis",
  "mitotic catastrophe",
  "mortality plateau",
  "myeloid",
  "necrosis",
  "neoplasia",
  "non-cell-autonomous",
  "overdispersion",
  "oxidative stress",
  "paracrine signaling",
  "parenchyma",
  "phosphorylation",
  "pleiotropy",
  "polyploid",
  "proliferation",
  "proteostasis",
  "quiescence",
  "quorum sensing",
  "replicative senescence",
  "semelparity",
  "soma",
  "somatic mosaicism",
  "stochastic",
  "stroma",
  "syncytium",
  "transdifferentiation",
  "trophectoderm",
  "ubiquitination",
  "ultrasensitivity",
  "vasculature",
  "warburg effect",
  "whole-genome doubling",
  "wild-type",
  "anabolism",
  "aneuploidy",
  "angiogenesis",
  "acetylation",
])

export function slugifyGlossaryTerm(term: string): string {
  const cleaned = term
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/–/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return cleaned || "term"
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function addHyphenDashVariants(target: Set<string>, phrase: string): void {
  target.add(phrase)
  if (phrase.includes("–")) {
    target.add(phrase.replace(/–/g, "-"))
  }
  if (phrase.includes("-") && !phrase.includes("/")) {
    // Allow space variant for hyphenated compounds like wild-type / wild type
    target.add(phrase.replace(/-/g, " "))
  }
}

function addMorphologicalVariants(
  phrase: string,
  addSpec: (rawPhrase: string, caseSensitive: boolean) => void,
): void {
  const lower = phrase.toLowerCase()

  // US <-> UK spelling variants
  if (lower.includes("signaling")) {
    addSpec(phrase.replace(/signaling/gi, "signalling"), false)
  }
  if (lower.includes("tumor")) {
    addSpec(phrase.replace(/tumor/gi, "tumour"), false)
  }

  // Standalone adjective forms for paracrine/autocrine/juxtacrine/endocrine signaling
  const signalingModeMatch = lower.match(/^(autocrine|paracrine|juxtacrine|endocrine)\s+signaling$/)
  if (signalingModeMatch) {
    addSpec(signalingModeMatch[1], false)
  }

  // Only derive single non-acronym base words >= 4 chars
  if (/\s/.test(phrase) || isAcronymToken(phrase) || lower.length < 4) return

  const irregulars = IRREGULAR_DERIVATIONS[lower]
  if (irregulars) {
    for (const form of irregulars) addSpec(form, false)
  }

  if (lower.endsWith("ium") && lower.length >= 6) {
    addSpec(`${phrase.slice(0, -3)}ial`, false)
  } else if (lower.endsWith("sis") && lower.length >= 6) {
    addSpec(`${phrase.slice(0, -3)}tic`, false)
  } else if (lower.endsWith("ics") && lower.length >= 6) {
    addSpec(phrase.slice(0, -1), false)
  } else if (lower.endsWith("ity") && lower.length >= 7) {
    const stem = phrase.slice(0, -3)
    if (lower.endsWith("ability") || lower.endsWith("ibility")) {
      addSpec(`${phrase.slice(0, -5)}le`, false)
    } else if (lower.endsWith("tivity")) {
      addSpec(`${stem}ve`, false)
    } else if (lower.endsWith("parity")) {
      addSpec(`${stem}ous`, false)
    }
  } else if (lower.endsWith("logy") && lower.length >= 7) {
    addSpec(`${phrase}ical`.replace(/yical$/, "ical"), false)
  } else if (lower.endsWith("tropy") && lower.length >= 7) {
    addSpec(`${phrase.slice(0, -1)}ic`, false)
  } else if (lower.endsWith("ploidy") && lower.length >= 7) {
    addSpec(phrase.slice(0, -1), false)
  } else if (
    lower.endsWith("oma") &&
    lower.length >= 6 &&
    !lower.endsWith("carcinoma") &&
    !lower.endsWith("sarcoma") &&
    !lower.endsWith("lymphoma") &&
    !lower.endsWith("adenoma")
  ) {
    addSpec(`${phrase}l`, false)
  } else if (lower.endsWith("hyma") && lower.length >= 7) {
    addSpec(`${phrase}l`, false)
  } else if (lower.endsWith("ome") && lower.length >= 7) {
    addSpec(`${phrase.slice(0, -1)}al`, false)
  } else if (lower.endsWith("chyme") && lower.length >= 7) {
    addSpec(`${phrase.slice(0, -1)}al`, false)
  } else if (lower.endsWith("olog") && lower.length >= 6) {
    addSpec(`${phrase}ous`, false)
  } else if (lower.endsWith("ence") && lower.length >= 7) {
    addSpec(`${phrase.slice(0, -2)}t`, false)
  } else if (lower.endsWith("founder") && lower.length >= 8) {
    addSpec(`${phrase.slice(0, -2)}ing`, false)
  }
}

function isAcronymToken(token: string): boolean {
  if (token.length < 3 || token.length > 10) return false
  if (/\s/.test(token)) return false
  const upperCount = (token.match(/[A-Z]/g) || []).length
  return upperCount >= 2
}

function expandSurfaceVariants(entry: GlossaryEntry): PatternSpec[] {
  const specs: PatternSpec[] = []
  const seen = new Set<string>()

  const addSpec = (rawPhrase: string, caseSensitive: boolean) => {
    const phrase = rawPhrase.trim()
    if (phrase.length < 3) return
    const key = `${caseSensitive ? "CS" : "CI"}:${caseSensitive ? phrase : phrase.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    specs.push({ entry, pattern: phrase, caseSensitive })
  }

  const rawForms = new Set<string>()
  const parenMatch = entry.term.match(/^(.+?)\s*\(([^)]+)\)\s*$/)
  if (parenMatch) {
    const base = parenMatch[1].trim()
    const inner = parenMatch[2].trim()
    addHyphenDashVariants(rawForms, base)
    if (isAcronymToken(inner)) {
      addSpec(inner, true)
      if (!inner.endsWith("s")) {
        addSpec(`${inner}s`, true)
      }
    } else if (inner.length >= 6 && !isAcronymToken(base)) {
      addHyphenDashVariants(rawForms, inner)
    }
    if (isAcronymToken(base)) {
      addSpec(base, true)
    }
  } else if (isAcronymToken(entry.term)) {
    addSpec(entry.term, true)
  } else {
    addHyphenDashVariants(rawForms, entry.term)
  }

  for (const alias of entry.aliases) {
    const a = alias.trim()
    if (!a) continue
    if (isAcronymToken(a)) {
      addSpec(a, true)
    } else {
      addHyphenDashVariants(rawForms, a)
    }
  }

  for (const form of rawForms) {
    addSpec(form, isAcronymToken(form))
    addMorphologicalVariants(form, addSpec)
    const lower = form.toLowerCase()
    if (
      !isAcronymToken(form) &&
      !PLURALIZABLE_EXCLUSIONS.has(lower) &&
      !lower.endsWith("pathway") &&
      !lower.endsWith("models") &&
      !lower.endsWith("cell") &&
      !lower.endsWith("cells")
    ) {
      if (
        lower.endsWith("s") &&
        !lower.endsWith("ss") &&
        !lower.endsWith("sis") &&
        !lower.endsWith("us")
      ) {
        addSpec(form.slice(0, -1), false)
      } else if (
        /[a-z]$/i.test(lower) &&
        !lower.endsWith("s") &&
        !lower.endsWith("x") &&
        !lower.endsWith("z") &&
        !lower.endsWith("ic") &&
        !lower.endsWith("al") &&
        !lower.endsWith("ous") &&
        !lower.endsWith("ive")
      ) {
        addSpec(`${form}s`, false)
      }
    }
  }

  return specs
}

export function parseGlossaryMarkdown(raw: string): GlossaryEntry[] {
  const withoutFrontmatter = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
  const lines = withoutFrontmatter.split(/\r?\n/)
  const entries: GlossaryEntry[] = []
  const usedIds = new Set<string>()

  let i = 0
  while (i < lines.length) {
    const line = lines[i].trim()
    const headerMatch = line.match(/^\*\*(.+?)\*\*(?:\s+\*\(also:\s*([^)]+)\)\*)?\s*$/)
    if (!headerMatch) {
      i++
      continue
    }

    const term = headerMatch[1].trim()
    const aliases = headerMatch[2]
      ? headerMatch[2]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : []

    const defLines: string[] = []
    let j = i + 1
    while (j < lines.length) {
      const next = lines[j].trim()
      if (!next || /^#{1,6}\s+/.test(next) || /^\*\*(.+?)\*\*/.test(next)) break
      defLines.push(next)
      j++
    }

    const definition = defLines
      .join(" ")
      .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
      .replace(/\s{2,}/g, " ")
      .trim()
    if (definition) {
      let id = slugifyGlossaryTerm(term)
      if (usedIds.has(id)) {
        let suffix = 2
        while (usedIds.has(`${id}-${suffix}`)) suffix++
        id = `${id}-${suffix}`
      }
      usedIds.add(id)

      entries.push({
        id,
        term,
        aliases,
        definition,
        autoLink: !AUTO_LINK_BLOCKLIST.has(term.toLowerCase()),
      })
    }

    i = j
  }

  return entries
}

const matcherCache = new WeakMap<GlossaryEntry[], CompiledMatcher>()

export function buildGlossaryMatcher(entries: GlossaryEntry[]): CompiledMatcher {
  const cached = matcherCache.get(entries)
  if (cached) return cached

  const specs: PatternSpec[] = []
  for (const entry of entries) {
    if (!entry.autoLink) continue
    specs.push(...expandSurfaceVariants(entry))
  }

  // Longest surface patterns first so multi-word and compound terms win.
  specs.sort((a, b) => {
    if (b.pattern.length !== a.pattern.length) return b.pattern.length - a.pattern.length
    if (a.caseSensitive !== b.caseSensitive) return a.caseSensitive ? -1 : 1
    return a.pattern.localeCompare(b.pattern)
  })

  const caseSensitiveLookup = new Map<string, GlossaryEntry>()
  const caseInsensitiveLookup = new Map<string, GlossaryEntry>()
  const regexParts: string[] = []
  const seenRegexKeys = new Set<string>()

  for (const spec of specs) {
    if (spec.caseSensitive) {
      if (!caseSensitiveLookup.has(spec.pattern)) {
        caseSensitiveLookup.set(spec.pattern, spec.entry)
      }
    } else {
      const lower = spec.pattern.toLowerCase()
      if (!caseInsensitiveLookup.has(lower)) {
        caseInsensitiveLookup.set(lower, spec.entry)
      }
    }

    const rKey = spec.pattern.toLowerCase()
    if (!seenRegexKeys.has(rKey)) {
      seenRegexKeys.add(rKey)
      regexParts.push(escapeRegExp(spec.pattern))
    }
  }

  const union = regexParts.length > 0 ? regexParts.join("|") : "(?!x)x"
  // Guard with Unicode letter/number/underscore/hyphen/en-dash boundaries so
  // terms inside hyphenated words (e.g. anti-apoptotic) are never matched partially.
  const regex = new RegExp(`(?<![\\p{L}\\p{N}_\\-–])(?:${union})(?![\\p{L}\\p{N}_\\-–])`, "giu")

  const compiled: CompiledMatcher = {
    regex,
    caseSensitiveLookup,
    caseInsensitiveLookup,
  }
  matcherCache.set(entries, compiled)
  return compiled
}

function hasSkipClass(node: Element): boolean {
  const cls: unknown = node.properties?.className
  if (Array.isArray(cls)) {
    return cls.some((c) => SKIP_CLASSES.has(String(c)))
  }
  if (typeof cls === "string") {
    return cls.split(/\s+/).some((c: string) => SKIP_CLASSES.has(c))
  }
  return false
}

function shouldSkipSubtree(node: Element): boolean {
  if (SKIP_TAGS.has(node.tagName)) return true
  if (hasSkipClass(node)) return true
  if (node.tagName === "section" && node.properties?.dataFootnotes !== undefined) return true
  return false
}

function isStopHeading(node: Element): boolean {
  if (node.tagName !== "h2") return false
  const text = hastToString(node).trim().toLowerCase()
  return STOP_SECTION_HEADINGS.has(text)
}

function normalizeSkipTerms(skipTerms: string[]): Set<string> {
  const out = new Set<string>()
  for (const raw of skipTerms) {
    const t = raw.trim().toLowerCase()
    if (!t) continue
    out.add(t)
    out.add(slugifyGlossaryTerm(t))
  }
  return out
}

function entryMatchesSkipSet(entry: GlossaryEntry, skipSet: Set<string>): boolean {
  if (skipSet.size === 0) return false
  if (skipSet.has(entry.id) || skipSet.has(entry.term.toLowerCase())) return true
  const parenMatch = entry.term.match(/^(.+?)\s*\(([^)]+)\)\s*$/)
  if (parenMatch) {
    const base = parenMatch[1].trim().toLowerCase()
    if (skipSet.has(base) || skipSet.has(slugifyGlossaryTerm(base))) return true
  }
  return entry.aliases.some(
    (a) => skipSet.has(a.toLowerCase()) || skipSet.has(slugifyGlossaryTerm(a)),
  )
}

export function annotateGlossaryPage(tree: Root, entries: GlossaryEntry[]): void {
  const byTermLower = new Map<string, GlossaryEntry>()
  for (const entry of entries) {
    byTermLower.set(entry.term.toLowerCase(), entry)
  }

  for (const child of tree.children) {
    if (child.type !== "element" || child.tagName !== "p") continue
    const first = child.children[0]
    if (!first || first.type !== "element" || first.tagName !== "strong") continue

    const termText = hastToString(first).trim()
    const entry = byTermLower.get(termText.toLowerCase())
    if (!entry) continue

    const rawClassName: unknown = child.properties?.className
    const existingClasses = Array.isArray(rawClassName)
      ? rawClassName.map(String)
      : typeof rawClassName === "string"
        ? rawClassName.split(/\s+/).filter(Boolean)
        : []

    child.properties = {
      ...(child.properties ?? {}),
      id: entry.id,
      className: [...new Set([...existingClasses, "glossary-entry"])],
      "data-glossary-entry": entry.id,
      "data-glossary-term": entry.term,
      "data-glossary-search":
        `${entry.term} ${entry.aliases.join(" ")} ${entry.definition}`.toLowerCase(),
    }
  }
}

export function extractGlossaryPayloadFromTree(
  tree: Root,
  entries: GlossaryEntry[],
): Record<string, GlossaryPayloadEntry> {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const payload: Record<string, GlossaryPayloadEntry> = {}

  for (const child of tree.children) {
    if (child.type !== "element" || child.tagName !== "p") continue
    const id = child.properties?.["data-glossary-entry"]
    if (typeof id !== "string") continue
    const entry = byId.get(id)
    if (!entry) continue

    // Slice after the leading <strong>Term</strong> and optional <em>(also: ...)</em>
    let startIdx = 1
    while (startIdx < child.children.length) {
      const node = child.children[startIdx]
      if (node.type === "text" && !node.value.trim()) {
        startIdx++
        continue
      }
      if (
        node.type === "element" &&
        node.tagName === "em" &&
        hastToString(node).trim().toLowerCase().startsWith("(also:")
      ) {
        startIdx++
        continue
      }
      break
    }

    const clonedChildren: ElementContent[] = structuredClone(
      child.children.slice(startIdx) as ElementContent[],
    )
    if (clonedChildren[0]?.type === "text") {
      clonedChildren[0].value = clonedChildren[0].value.replace(/^\s+/, "")
      if (!clonedChildren[0].value) {
        clonedChildren.shift()
      }
    }

    const fragmentRoot: Root = { type: "root", children: clonedChildren }
    payload[entry.id] = {
      id: entry.id,
      term: entry.term,
      html: toHtml(fragmentRoot),
      text: entry.definition,
    }
  }

  return payload
}

export function buildFallbackGlossaryPayload(
  entries: GlossaryEntry[],
): Record<string, GlossaryPayloadEntry> {
  const payload: Record<string, GlossaryPayloadEntry> = {}
  for (const entry of entries) {
    payload[entry.id] = {
      id: entry.id,
      term: entry.term,
      html: entry.definition,
      text: entry.definition,
    }
  }
  return payload
}

export function annotateArticleWithGlossary(
  tree: Root,
  entries: GlossaryEntry[],
  options: { slug: string; skipTerms?: string[] },
): number {
  const { slug, skipTerms = [] } = options
  const slugLower = slug.toLowerCase()
  if (!slug || SKIP_EXACT_SLUGS.has(slugLower)) return 0
  if (SKIP_SLUG_PREFIXES.some((prefix) => slugLower.startsWith(prefix))) return 0
  if (!slugLower.startsWith("wiki/") && !slugLower.startsWith("posts/")) return 0
  if (entries.length === 0) return 0

  const matcher = buildGlossaryMatcher(entries)
  const seenIds = new Set<string>()
  const skipSet = normalizeSkipTerms(skipTerms)
  const glossaryHrefBase = resolveRelative(slug as FullSlug, "wiki/glossary" as FullSlug)
  let annotatedCount = 0

  function resolveEntry(matched: string): GlossaryEntry | undefined {
    const exactCS = matcher.caseSensitiveLookup.get(matched)
    if (exactCS) return exactCS
    return matcher.caseInsensitiveLookup.get(matched.toLowerCase())
  }

  function processTextNode(node: Text): ElementContent[] | null {
    const value = node.value
    if (!value || !value.trim()) return null

    matcher.regex.lastIndex = 0
    let match: RegExpExecArray | null
    let lastIndex = 0
    const out: ElementContent[] = []
    let changed = false

    while ((match = matcher.regex.exec(value)) !== null) {
      const matchedText = match[0]
      const entry = resolveEntry(matchedText)
      if (!entry) continue
      if (seenIds.has(entry.id)) continue
      if (entryMatchesSkipSet(entry, skipSet)) continue

      seenIds.add(entry.id)
      changed = true
      annotatedCount++

      if (match.index > lastIndex) {
        out.push({ type: "text", value: value.slice(lastIndex, match.index) })
      }
      out.push({
        type: "element",
        tagName: "a",
        properties: {
          href: `${glossaryHrefBase}#${entry.id}`,
          className: ["glossary-term"],
          "data-glossary-id": entry.id,
          "data-no-popover": "true",
        },
        children: [{ type: "text", value: matchedText }],
      })
      lastIndex = match.index + matchedText.length
    }

    if (!changed) return null
    if (lastIndex < value.length) {
      out.push({ type: "text", value: value.slice(lastIndex) })
    }
    return out
  }

  function walkChildren(parent: Parent, allowTopLevelStop: boolean): boolean {
    const nextChildren: ElementContent[] = []
    let modified = false

    for (let idx = 0; idx < parent.children.length; idx++) {
      const child = parent.children[idx]
      if (child.type === "element") {
        if (allowTopLevelStop && isStopHeading(child)) {
          nextChildren.push(...(parent.children.slice(idx) as ElementContent[]))
          break
        }
        if (!shouldSkipSubtree(child)) {
          walkChildren(child, false)
        }
        nextChildren.push(child)
      } else if (child.type === "text") {
        const replaced = processTextNode(child)
        if (replaced) {
          nextChildren.push(...replaced)
          modified = true
        } else {
          nextChildren.push(child)
        }
      } else {
        nextChildren.push(child as ElementContent)
      }
    }

    if (modified) {
      parent.children = nextChildren
    }
    return modified
  }

  walkChildren(tree, true)
  return annotatedCount
}

interface DiskCache {
  filePath: string
  mtimeMs: number
  entries: GlossaryEntry[]
}

let diskCache: DiskCache | null = null

export function loadGlossaryEntries(contentDir: string): GlossaryEntry[] {
  const glossaryPath = path.join(contentDir, "wiki", "Glossary.md")
  let stat: fs.Stats
  try {
    stat = fs.statSync(glossaryPath)
  } catch {
    return []
  }

  if (diskCache && diskCache.filePath === glossaryPath && diskCache.mtimeMs === stat.mtimeMs) {
    return diskCache.entries
  }

  const raw = fs.readFileSync(glossaryPath, "utf8")
  const entries = parseGlossaryMarkdown(raw)
  diskCache = {
    filePath: glossaryPath,
    mtimeMs: stat.mtimeMs,
    entries,
  }
  return entries
}
