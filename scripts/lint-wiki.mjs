#!/usr/bin/env node
/**
 * Deterministic wiki editorial linter for content/wiki/*.md.
 *
 * Catches mechanical failure modes before they ship:
 *   1. ocr-callout-not-in-footnote: Top-level (non-indented) `> [!info]` primary-source
 *      excerpt callouts with embedded images — catches both mid-page OCR inserts and
 *      floating OCR callouts separated from their `[^key]:` footnote definition.
 *   2. ocr-pipeline-leak: Raw Occurock locators (`doc:.../page:...`) or internal
 *      OCR tooling labels (`OCR excerpt:`, `OCR unavailable`, `OCR packaging`).
 *   3. raw-svg-codeblock: Raw ```svg blocks in wiki markdown (breaks dark mode).
 *   4. chat-residue: Unstripped LLM Q&A chatter or bolted-on meta-scaffolding headers.
 *
 * Usage:
 *   node ./scripts/lint-wiki.mjs                     # lint all content/wiki/*.md
 *   node ./scripts/lint-wiki.mjs content/wiki/foo.md # lint specific file(s)
 */

import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { findRedundantGlossesInLine, parseGlossaryKeys } from "./lib/redundant-gloss.mjs"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const WIKI_DIR = path.join(REPO_ROOT, "content", "wiki")
const POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const ATTACHMENTS_DIR = path.join(REPO_ROOT, "content", "Attachments")

function listMarkdownStems(dir) {
  if (!fs.existsSync(dir)) return new Set()
  return new Set(
    fs
      .readdirSync(dir)
      .filter((n) => n.endsWith(".md"))
      .map((n) => n.slice(0, -3).toLowerCase()),
  )
}

const WIKI_STEMS = listMarkdownStems(WIKI_DIR)
const POST_STEMS = listMarkdownStems(POSTS_DIR)

const PIPELINE_LEAK_RE =
  /\bdoc:[A-Za-z0-9_-]+\/page:\d+|\*\*OCR excerpt:\*\*|\bOCR packaging\b|\bOCR unavailable\b/i

const CHAT_RESIDUE_RE =
  /^\s*(?:You are completely right|The short answer:|Sanity-check verdict:|In your framing\b)|^#{1,4}\s+(?:Editorial synthesis|Wiki adjudication)\b/i

const PRE_BUNKING_RE =
  /(?:^#{1,4}\s+Beyond\b|\b(?:(?:directly )?refutes any (?:strong|naive|simple)|contrary to (?:popular|naive|common) (?:belief|views?|readings?|wisdom)|far from being (?:an? )?(?:passive|static|mere|simple)|(?:framing|treating|viewing) .{1,60} (?:solely|merely|simply|only) as .{1,60} is (?:incomplete|misleading|wrong|insufficient)|does not merely\b|(?:is|are|was|were) not (?:merely|simply|just|automatic|absolute|static|passive|a literal|an? (?:automatic|passive|simple|mere|static|peripheral|minor|trivial|secondary|side))\b|rather than (?:absolute|static|passive|automatic|merely|simply|just|solely|assuming\b|a [a-z-]+ quirk|a restart of\b|an? (?:absolute|literal|simple|passive|static)\b))\b)/i

const META_DEF_LEAD_RE =
  /\b(?:refers\s+to\s+the\s+(?:observation|claim|idea|concept|phenomenon|fact)\s+that|is\s+the\s+(?:claim|observation|inference\s+trap|idea)\s+that|describes\s+how\b|asks\s+when\b)/i

const STYLE_ENGINE_PATH = path.join(REPO_ROOT, "scripts", "lib", "_wiki-style-engine.py")

const HTML_AVAILABLE_SOURCE_RE =
  /(?:doi[:/]?\s*|doi\.org\/)(?:10\.1371\/|10\.7554\/|10\.1038\/(?:ncomms|s41467|s41598)|10\.1098\/rsos|10\.3389\/|10\.1186\/|10\.3390\/|10\.1101\/)|pmc\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov\/pmc|journals\.plos\.org|elifesciences\.org|frontiersin\.org|biomedcentral\.com/i

const PDF_CROP_FILENAME_RE = /-p\d+-b\d+(?:-[a-f0-9]+)?\.png$/i

const CANONICAL_WIKI_CATEGORIES = new Set([
  "category/aging",
  "category/cancer",
  "category/clonal-governance",
  "category/evolution",
  "category/cell-biology",
  "category/development",
  "category/proteins",
  "category/models",
  "category/experiments",
  "category/researchers",
  "category/fiction",
  "category/reference",
])

function readPngDimensions(filePath) {
  try {
    const fd = fs.openSync(filePath, "r")
    const buf = Buffer.alloc(24)
    fs.readSync(fd, buf, 0, 24, 0)
    fs.closeSync(fd)
    if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  } catch {
    return null
  }
}

function readPngTextChunks(filePath) {
  try {
    const buf = fs.readFileSync(filePath)
    if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50) return {}
    const out = {}
    let offset = 8
    while (offset + 8 <= buf.length) {
      const len = buf.readUInt32BE(offset)
      const type = buf.toString("ascii", offset + 4, offset + 8)
      if (type === "tEXt" && offset + 8 + len <= buf.length) {
        const chunk = buf.subarray(offset + 8, offset + 8 + len)
        const nul = chunk.indexOf(0)
        if (nul > 0) {
          out[chunk.toString("latin1", 0, nul)] = chunk.toString("latin1", nul + 1)
        }
      }
      offset += 12 + len
    }
    return out
  } catch {
    return {}
  }
}

const STOP_WORDS_GLOSSARY = new Set(["glossary.md", "index.md", "wiki assessment.md"])

function normalizeGlossaryKey(text) {
  return text
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toLowerCase()
}

function singularizeGlossaryKey(key) {
  if (key.endsWith("ies") && key.length > 4) return `${key.slice(0, -3)}y`
  if (
    key.endsWith("s") &&
    !key.endsWith("ss") &&
    !key.endsWith("sis") &&
    !key.endsWith("us") &&
    !key.endsWith("ics") &&
    key.length > 3
  ) {
    return key.slice(0, -1)
  }
  return key
}

function loadNonFictionWikiKeys() {
  const index = new Map()
  if (!fs.existsSync(WIKI_DIR)) return index

  for (const name of fs.readdirSync(WIKI_DIR)) {
    if (!name.endsWith(".md") || STOP_WORDS_GLOSSARY.has(name.toLowerCase())) continue
    const raw = fs.readFileSync(path.join(WIKI_DIR, name), "utf8")
    const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
    const fm = fmMatch ? fmMatch[1] : ""
    if (/^\s*-\s*category\/fiction\b/m.test(fm)) continue

    const candidates = [name.slice(0, -3)]
    const titleMatch = fm.match(/^title:\s*(.+)$/m)
    if (titleMatch) candidates.push(titleMatch[1].replace(/^["']|["']$/g, "").trim())

    const aliasesMatch = fm.match(/^aliases:\s*\r?\n((?:\s+-\s+.+\r?\n?)*)/m)
    if (aliasesMatch) {
      for (const line of aliasesMatch[1].split(/\r?\n/)) {
        const item = line.match(/^\s+-\s+(.+)$/)
        if (item) candidates.push(item[1].replace(/^["']|["']$/g, "").trim())
      }
    }

    for (const c of candidates) {
      const k = normalizeGlossaryKey(c)
      if (!k) continue
      if (!index.has(k)) index.set(k, name)
      const s = singularizeGlossaryKey(k)
      if (s && !index.has(s)) index.set(s, name)
    }
  }
  return index
}

function isObviousGlossaryVariant(term, alias) {
  const norm = (s) =>
    s
      .toLowerCase()
      .replace(/\([^)]*\)/g, "")
      .replace(/signalling/g, "signaling")
      .replace(/tumour/g, "tumor")
      .replace(/ageing/g, "aging")
      .replace(/[^a-z0-9]+/g, "")
      .trim()

  const a = norm(term)
  const b = norm(alias)
  if (!a || !b) return false
  if (a === b || singularizeGlossaryKey(a) === singularizeGlossaryKey(b)) return true

  // Shared 5+ char stem on single-word morphological inflections (e.g. Epigenetics / epigenetic)
  let shared = 0
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared++
  if (shared >= 5) return true

  return false
}

const GLOSSARY_OR_WHITELIST = new Map([
  // Add rare unavoidable term -> justification entries here only if needed.
])

const WHITELISTED_OR_IDIOMS = [
  /\b(?:two|three|four|\d+)\s+or\s+more\b/gi,
  /(?:\b|")(?:on|off)(?:\b|")\s+or\s+(?:\b|")(?:off|on)(?:\b|")/gi,
  /\bgaining\s+or\s+(?:losing|dropping)\b/gi,
  /\(\s*or\s+\$[^$]+\$\s*\)/gi,
]

function findUnwhitelistedOrs(term, defText) {
  if (GLOSSARY_OR_WHITELIST.has(term)) return 0
  let scrubbed = defText
  for (const re of WHITELISTED_OR_IDIOMS) {
    scrubbed = scrubbed.replace(re, " ")
  }
  return (scrubbed.match(/\bor\b/gi) || []).length
}

let CACHED_WIKI_KEYS = null
let CACHED_GLOSSARY_KEYS = null

function getCachedTermKeys() {
  if (!CACHED_WIKI_KEYS) {
    CACHED_WIKI_KEYS = loadNonFictionWikiKeys()
  }
  if (!CACHED_GLOSSARY_KEYS) {
    const gPath = path.join(WIKI_DIR, "Glossary.md")
    const gRaw = fs.existsSync(gPath) ? fs.readFileSync(gPath, "utf8") : ""
    CACHED_GLOSSARY_KEYS = parseGlossaryKeys(gRaw, normalizeGlossaryKey, singularizeGlossaryKey)
  }
  return { wikiKeys: CACHED_WIKI_KEYS, glossaryKeys: CACHED_GLOSSARY_KEYS }
}

function lintGlossaryFile(raw, relPath, findings) {
  const { wikiKeys } = getCachedTermKeys()
  const lines = raw.split(/\r?\n/)

  let i = 0
  while (i < lines.length) {
    const line = lines[i].trim()
    const header = line.match(/^\*\*(.+?)\*\*(?:\s+\*\(also:\s*([^)]+)\)\*)?\s*$/)
    if (!header) {
      i++
      continue
    }

    const entryLine = i + 1
    const term = header[1].trim()
    const aliases = header[2]
      ? header[2]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : []

    // Collect definition body lines
    const defLines = []
    let j = i + 1
    while (j < lines.length) {
      const next = lines[j].trim()
      if (!next || /^#{1,6}\s+/.test(next) || /^\*\*(.+?)\*\*/.test(next)) break
      defLines.push(next)
      j++
    }
    const defText = defLines
      .join(" ")
      .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")

    // Rule 1: Do not duplicate an existing wiki article
    for (const candidate of [term, ...aliases]) {
      const k = normalizeGlossaryKey(candidate)
      const conflict = wikiKeys.get(k) ?? wikiKeys.get(singularizeGlossaryKey(k))
      if (conflict) {
        findings.push({
          file: relPath,
          line: entryLine,
          rule: "glossary-duplicates-wiki-page",
          message: `Glossary entry \`${term}\` duplicates existing wiki article \`${conflict}\`. Remove it or link directly to the article instead.`,
        })
        break
      }
    }

    // Rule 2: Drop obvious `(also: ...)` variations handled automatically
    for (const alias of aliases) {
      if (isObviousGlossaryVariant(term, alias)) {
        findings.push({
          file: relPath,
          line: entryLine,
          rule: "glossary-redundant-also",
          message: `Obvious \`(also: ${alias})\` on \`${term}\`. The auto-linker handles inflections/punctuation automatically; keep \`also:\` only for non-obvious abbreviations or synonyms.`,
        })
      }
    }

    // Rule 3: Strictly ban unwhitelisted `or` (prevents single-`or` CYA hedges)
    const unwhitelistedOrCount = findUnwhitelistedOrs(term, defText)
    if (unwhitelistedOrCount > 0) {
      findings.push({
        file: relPath,
        line: entryLine,
        rule: "glossary-unwhitelisted-or",
        message: `Entry \`${term}\` uses an unwhitelisted \`or\`; commit to concrete direct phrasing unless it matches a narrow idiom (e.g. \`on or off\`, \`three or more\`, \`gaining or losing\`) or is explicitly justified in GLOSSARY_OR_WHITELIST.`,
      })
    }

    // Rule 4: Keep glossary definitions crisp and scannable (<= 18 words)
    const wordCount = defText.trim().split(/\s+/).filter(Boolean).length
    if (wordCount > 18) {
      findings.push({
        file: relPath,
        line: entryLine,
        rule: "glossary-too-long",
        message: `Entry \`${term}\` is ${wordCount} words; tighten to a crisp 5–15 word phrase (max 18 words).`,
      })
    }

    i = j
  }
}

function lintFile(filePath) {
  const relPath = path.relative(REPO_ROOT, filePath).replaceAll("\\", "/")
  const baseName = path.basename(filePath)
  const raw = fs.readFileSync(filePath, "utf8")
  const lines = raw.split(/\r?\n/)
  const findings = []

  // Category taxonomy check (every wiki article except index.md must have >= 1 canonical category/... tag)
  let catTags = []
  if (baseName !== "index.md") {
    const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
    const fm = fmMatch ? fmMatch[1] : ""
    catTags = [...fm.matchAll(/^\s*-\s*(category\/[^\s#]+)\s*$/gm)].map((m) => m[1].trim())
    if (catTags.length === 0) {
      findings.push({
        file: relPath,
        line: 1,
        rule: "missing-wiki-category",
        message:
          "Wiki article has no `category/...` tag in frontmatter. Add 1–3 canonical categories from CANONICAL_WIKI_CATEGORIES in scripts/lint-wiki.mjs.",
      })
    } else {
      for (const cat of catTags) {
        if (!CANONICAL_WIKI_CATEGORIES.has(cat)) {
          findings.push({
            file: relPath,
            line: 1,
            rule: "unknown-wiki-category",
            message: `Unknown wiki category \`${cat}\`. Use an existing category or register it in CANONICAL_WIKI_CATEGORIES in scripts/lint-wiki.mjs.`,
          })
        }
      }
    }
  }

  const classMatch = raw.match(/^class:\s*([A-Za-z]+)/m)
  const articleClass = classMatch ? classMatch[1].toUpperCase() : ""
  const isCOrAbove = ["C", "B", "GA", "A", "FA"].includes(articleClass)
  const isBOrAbove = ["B", "GA", "A", "FA"].includes(articleClass)
  const isFiction = catTags.includes("category/fiction")
  // Count distinct cited sources (deduplicating passage-specific footnotes from the same paper,
  // e.g. `[^harrison1987-record]` and `[^harrison1987-b6]` sharing a DOI or base `authorYYYY` key).
  const footnoteDefLines = [...raw.matchAll(/^(\[\^([^\]]+)\]:.*)$/gm)]
  const distinctSources = new Set()
  for (const [, fullLine, rawKey] of footnoteDefLines) {
    const doiMatch = fullLine.match(/\b(10\.\d{4,9}\/[^\s)\]>]+)/i)
    if (doiMatch) {
      distinctSources.add("doi:" + doiMatch[1].toLowerCase().replace(/[.,;)\]]+$/, ""))
      continue
    }
    const pmidMatch = fullLine.match(/\bPMID\s*:?\s*(\d+)/i)
    if (pmidMatch) {
      distinctSources.add("pmid:" + pmidMatch[1])
      continue
    }
    const baseKey = rawKey
      .toLowerCase()
      .replace(/^([a-z0-9_]+?(?:1[6-9]\d\d|20\d\d)[a-z]?)[-_].+$/, "$1")
    distinctSources.add("key:" + baseKey)
  }
  const distinctSourceCount = distinctSources.size
  if (isCOrAbove && !isFiction && distinctSourceCount < 5) {
    findings.push({
      file: relPath,
      line: 1,
      rule: "c-class-missing-citations",
      message: `Article is marked \`class: ${articleClass}\` but cites only ${distinctSourceCount} distinct source(s) (${footnoteDefLines.length} footnote definition(s); Wiki Assessment requires >= 5 distinct verified \`[^key]\` sources for \`C\` and above; downgrade to \`Start\` or add primary sources).`,
    })
  }
  if (footnoteDefLines.length > 0 && !/^##\s+References\b/im.test(raw)) {
    const firstFnLine = lines.findIndex((l) => /^\[\^[^\]]+\]:/.test(l)) + 1
    findings.push({
      file: relPath,
      line: firstFnLine || 1,
      rule: "missing-references-heading",
      message:
        "Article contains footnote definitions (`[^key]:`) without a `## References` heading above them, which merges footnotes into the preceding section and exposes bibliography titles to body-prose linting.",
    })
  }

  // Count lead paragraphs & lead words (prose paragraphs between `# Title` and first `##` heading)
  // and high-effort body visuals (excluding References and > [!info]- excerpt callouts)
  let inFrontmatter = false
  let seenH1 = false
  let seenH2 = false
  let leadParas = 0
  let leadWords = 0
  let inLeadPara = false
  let bodyVisuals = 0
  let inBodyCode = false
  let inBodyRefs = false
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (i === 0 && l.trim() === "---") {
      inFrontmatter = true
      continue
    }
    if (inFrontmatter) {
      if (l.trim() === "---") inFrontmatter = false
      continue
    }
    if (/^##\s+References\b/i.test(l)) inBodyRefs = true
    if (/^```/.test(l.trim())) {
      if (!inBodyCode && !inBodyRefs && /^```vega-lite\b/i.test(l.trim())) {
        bodyVisuals++
      }
      inBodyCode = !inBodyCode
      continue
    }
    if (inBodyCode) continue
    if (!seenH1 && /^#\s+/.test(l)) {
      seenH1 = true
      continue
    }
    if (seenH1 && !seenH2) {
      if (/^##\s+/.test(l)) {
        seenH2 = true
      } else if (
        l.trim() &&
        !/^\*(?!\*)(?:For |Part of |Main article:|Further information:)/i.test(l.trim()) &&
        !/^>/.test(l.trim()) &&
        !/^```/.test(l.trim()) &&
        !/^!\[\[/.test(l.trim())
      ) {
        if (!inLeadPara) {
          leadParas++
          inLeadPara = true
        }
        const cleanLeadLine = l
          .replace(/\[\^[^\]]+\]/g, "")
          .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, "$1")
        leadWords += (cleanLeadLine.match(/\b\w+\b/g) || []).length
      } else if (!l.trim()) {
        inLeadPara = false
      }
    }
    if (
      !inBodyRefs &&
      !/^\s*>/.test(l) &&
      /!\[\[[^\]|]+\.(?:png|jpe?g|webp|svg)(?:\|[^\]]+)?\]\]/i.test(l)
    ) {
      bodyVisuals++
    }
  }
  const evidenceExcerptCount = (
    raw.match(
      /^[ \t]+>[ \t]*\[!info\]-[^\n]*\n(?:[ \t]*>[^\n]*\n)*?[ \t]*>[ \t]*!\[\[[^\]|]+\.(?:png|jpe?g|webp)\]\]/gim,
    ) || []
  ).length
  if (isBOrAbove) {
    if (leadParas < 2) {
      findings.push({
        file: relPath,
        line: 1,
        rule: "b-class-lead-too-short",
        message: `Article is marked \`class: ${articleClass}\` but has only ${leadParas} lead paragraph(s) before the first \`##\` heading (B-class requires 2–3 cohesive lead paragraphs per Wiki Assessment).`,
      })
    }
    if (bodyVisuals < 2) {
      findings.push({
        file: relPath,
        line: 1,
        rule: "b-class-missing-visuals",
        message: `Article is marked \`class: ${articleClass}\` but has only ${bodyVisuals} body figure/vega-lite visual(s) (B-class requires >= 2 high-craft visuals/interactives; excerpt callouts and lone Mermaid flowcharts do not satisfy this gate).`,
      })
    }
    // B+ excerpt floor scales with page depth (2 minimum, 1 per 15 footnote definitions, capped at 6)
    // so long citation-dense articles cannot sit at a token two screenshots.
    const requiredEvidenceExcerpts = Math.max(
      2,
      Math.min(6, Math.ceil(footnoteDefLines.length / 15)),
    )
    if (evidenceExcerptCount < requiredEvidenceExcerpts) {
      findings.push({
        file: relPath,
        line: 1,
        rule: "b-class-missing-excerpts",
        message: `Article is marked \`class: ${articleClass}\` but has only ${evidenceExcerptCount} primary-source excerpt callout(s) with embedded screenshots (Wiki Assessment requires at least ${requiredEvidenceExcerpts} clean \`> [!info]-\` cropped-evidence callouts nested inside its footnotes for \`B\` and above, scaling with ${footnoteDefLines.length} footnote definitions as max(2, ceil(footnotes / 15), capped at 6)).`,
      })
    }
  }

  // Macro / Meso / Micro Wikipedia FA structural hallmarks (calibrated against 10 non-bio FAs
  // + 8 bio FAs + 11 Brinedew B-class articles; skipped for List, FL, Intro, FI, NA, Stub, and fiction).
  if (seenH1 && !["LIST", "FL", "INTRO", "FI", "NA", "STUB"].includes(articleClass) && !isFiction) {
    const fmStrip = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
    const bodyBeforeEnd = fmStrip.split(/^##\s+(?:See also|References|Data and figures)\b/im)[0]
    const bodyNoCode = bodyBeforeEnd.replace(/```[\s\S]*?```/g, "")
    const bodyWordsTotal = (
      bodyNoCode
        .replace(/\[\^[^\]]+\]/g, "")
        .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, "$1")
        .match(/\b\w+\b/g) || []
    ).length
    const bodyNoMath = bodyNoCode.replace(/\$\$[\s\S]*?\$\$/g, "\n__MATH__\n")
    const h2Idx = bodyNoMath.search(/^##\s+/m)
    const restAfterLead = h2Idx >= 0 ? bodyNoMath.slice(h2Idx) : ""
    const blocks = restAfterLead
      .split(/\r?\n\s*\r?\n/)
      .map((b) => b.trim())
      .filter(Boolean)

    let inTerminology = false
    let midBodyBoldCount = 0
    let boldBulletCount = 0
    let boldBulletWords = 0
    const bodyProseParas = []
    for (let idx = 0; idx < blocks.length; idx++) {
      const b = blocks[idx]
      if (/^##\s+/.test(b)) {
        inTerminology = /^##\s+(?:Terminology|Definitions|Glossary)\b/i.test(b)
        continue
      }
      if (/^(?:#|\||>|!\[\[|__MATH__|---+$)/.test(b)) continue
      if (/^\*(?!\*)(?:For |Part of |Main article:|Further information:)/i.test(b)) continue
      if (/^(?:[-*]|\d+\.)\s+/.test(b)) {
        if (!inTerminology) {
          for (const bl of b.split(/\r?\n/)) {
            if (/^\s*(?:[-*]|\d+\.)\s+\*\*[^*]+\*\*/.test(bl)) {
              boldBulletCount++
              boldBulletWords += (bl.match(/\b\w+\b/g) || []).length
            }
          }
        }
        continue
      }
      if (!inTerminology) {
        const bNoLinks = b.replace(/\[\^[^\]]+\]/g, "")
        midBodyBoldCount += (bNoLinks.match(/\*\*[^*\n]{2,60}\*\*/g) || []).length
      }
      const nextBlock = blocks[idx + 1] || ""
      if (/^(?:__MATH__|\|)/.test(nextBlock) && b.split(/\s+/).length < 35) continue
      bodyProseParas.push(b)
    }

    // 1. Macro: underdeveloped lead on substantial articles
    if (!isBOrAbove && isCOrAbove && bodyWordsTotal >= 1000 && leadParas < 2 && leadWords < 110) {
      findings.push({
        file: relPath,
        line: 1,
        rule: "macro-underdeveloped-lead",
        message: `Substantial article (${bodyWordsTotal} words) opens with only ${leadParas} lead paragraph (${leadWords} words). Wikipedia FAs open with a 2–4 paragraph standalone lead previewing every major section.`,
      })
    } else if (isBOrAbove && leadParas >= 2 && bodyWordsTotal >= 1500 && leadWords < 150) {
      findings.push({
        file: relPath,
        line: 1,
        rule: "macro-underdeveloped-lead",
        message: `Long B+ article (${bodyWordsTotal} words) has only ${leadWords} words in its lead. Expand the lead to preview origins, mechanism, evidence, and consequences.`,
      })
    }

    // 2. Meso: didactic "Therefore / Thus / Consequently" paragraph-ending wrap-up morals
    const MORAL_CLOSER_RE =
      /\b(?:therefore|thus|consequently|hence|taken together|in short|in summary)\b|(?:^|[,;]\s*)overall\b/i
    if (bodyProseParas.length >= 5) {
      let moralEnds = 0
      let shortParas = 0
      const paraWordLens = []
      for (const b of bodyProseParas) {
        const clean = b
          .replace(/\[\^[^\]]+\]/g, "")
          .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, "$1")
          .replace(/"[^"\n]{2,}"/g, "QUOTE")
          .replace(/“[^”\n]{2,}”/g, "QUOTE")
          .replace(/[*_`]/g, "")
        const sents = clean
          .split(/(?<=[.!?])\s+/)
          .map((s) => s.trim())
          .filter((s) => s.split(/\s+/).length >= 3)
        paraWordLens.push((clean.match(/\b\w+\b/g) || []).length)
        if (sents.length <= 2) shortParas++
        if (sents.length > 0 && MORAL_CLOSER_RE.test(sents[sents.length - 1])) {
          moralEnds++
        }
      }
      const moralRate = moralEnds / bodyProseParas.length
      if ((moralEnds >= 2 && moralRate >= 0.25) || (moralEnds >= 3 && moralRate >= 0.2)) {
        findings.push({
          file: relPath,
          line: 1,
          rule: "meso-moral-closer",
          message: `${moralEnds}/${bodyProseParas.length} body paragraphs (${Math.round(moralRate * 100)}%) end on a didactic summary-moral connector (\`therefore/thus/consequently/hence\`; 10 Wikipedia FAs <= 3.3%). End on the last concrete fact or qualification instead.`,
        })
      }
      // 3. Meso: choppy 1–2 sentence slogan paragraphs instead of connected FA paragraphs
      const sortedLens = [...paraWordLens].sort((a, b) => a - b)
      const medianParaWords = sortedLens[Math.floor(sortedLens.length / 2)] || 0
      const shortRatio = shortParas / bodyProseParas.length
      if (bodyProseParas.length >= 6 && medianParaWords < 52 && shortRatio >= 0.75) {
        findings.push({
          file: relPath,
          line: 1,
          rule: "meso-choppy-paragraphs",
          message: `Choppy outline paragraphs (median ${medianParaWords} words; ${shortParas}/${bodyProseParas.length} paragraphs <= 2 sentences; Wikipedia FAs median 77–126 words). Develop ideas into flowing 4–7 sentence paragraphs.`,
        })
      }
    }

    // 4. Meso: executive-briefing `- **Bold label.**` bullet catalogs dominating body prose
    const boldBulletRate = (boldBulletCount * 1000) / Math.max(1, bodyWordsTotal)
    const boldBulletWordShare = boldBulletWords / Math.max(1, bodyWordsTotal)
    if (boldBulletCount >= 5 && (boldBulletWordShare >= 0.35 || boldBulletRate >= 7.0)) {
      findings.push({
        file: relPath,
        line: 1,
        rule: "meso-bullet-catalog",
        message: `Body prose relies heavily on bold-lead bullet catalogs (${boldBulletCount} items, ${Math.round(boldBulletWordShare * 100)}% of body words, ${boldBulletRate.toFixed(1)}/1k). Convert body sections into connected encyclopedic prose (reserve bullet catalogs for Terminology/List pages).`,
      })
    }

    // 5. Micro: AI study-guide mid-body `**bold buzzword**` clutter
    const midBoldRate = (midBodyBoldCount * 1000) / Math.max(1, bodyWordsTotal)
    if (isCOrAbove && midBodyBoldCount >= 6 && midBoldRate >= 4.0) {
      findings.push({
        file: relPath,
        line: 1,
        rule: "micro-mid-body-bold",
        message: `AI study-guide bolding clutter (${midBodyBoldCount} inline \`**bold**\` terms in body paragraphs, ${midBoldRate.toFixed(1)}/1k; Wikipedia FAs reserve bold for the lead title and table/glossary headers). Use plain text, wikilinks, or *italics* on first use.`,
      })
    }
  }

  let inMainFrontmatter = false
  let inCodeFence = false
  let inDisplayMath = false
  let inMermaid = false
  let mermaidStartLine = 0
  let mermaidLines = []
  let inExcerptCallout = false
  let inInfoCallout = false
  let inReferences = false
  let currentFootnoteLine = ""
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const lineNum = i + 1

    if (i === 0 && line.trim() === "---") {
      inMainFrontmatter = true
      continue
    }
    if (inMainFrontmatter) {
      if (line.trim() === "---") inMainFrontmatter = false
      continue
    }

    if (/^##\s+References\b/i.test(line)) {
      inReferences = true
    } else if (/^##\s+/.test(line) && inReferences) {
      inReferences = false
    }

    if (/^\[\^[^\]]+\]:/.test(line)) {
      currentFootnoteLine = line
    } else if (/^\S/.test(line) && !/^\s*$/.test(line)) {
      currentFootnoteLine = ""
    }

    if (/^```/.test(line.trim())) {
      if (!inCodeFence) {
        if (/^```svg\b/i.test(line.trim())) {
          findings.push({
            file: relPath,
            line: lineNum,
            rule: "raw-svg-codeblock",
            message:
              "Raw ```svg code block in wiki markdown breaks dark mode; use theme-aware vega-lite or an Attachment.",
          })
        } else if (/^```mermaid\b/i.test(line.trim())) {
          inMermaid = true
          mermaidStartLine = lineNum
          mermaidLines = []
        }
      } else if (inMermaid) {
        // Lint Mermaid block for wall-of-text / obscured flowchart anti-patterns
        const labels = []
        let hasInlineArrow = false
        for (const ml of mermaidLines) {
          for (const m of ml.matchAll(/"([^"]+)"/g)) {
            const txt = m[1].trim()
            if (!txt) continue
            labels.push(txt)
            if (/\s(?:->|-->|→)\s/.test(txt)) hasInlineArrow = true
          }
          for (const m of ml.matchAll(/\|([^|"]+)\|/g)) {
            const txt = m[1].trim()
            if (!txt) continue
            labels.push(txt)
            if (/\s(?:->|-->|→)\s/.test(txt)) hasInlineArrow = true
          }
        }
        const longLabels = labels.filter((t) => t.split(/\s+/).length > 6)
        if (hasInlineArrow) {
          findings.push({
            file: relPath,
            line: mermaidStartLine,
            rule: "mermaid-inline-arrow",
            message:
              "Mermaid diagram stuffs ASCII arrows (`->`) inside box labels instead of drawing proper nodes/edges. Keep labels to 2–4 words.",
          })
        }
        if (longLabels.length > 0) {
          findings.push({
            file: relPath,
            line: mermaidStartLine,
            rule: "mermaid-wall-of-text",
            message: `Mermaid diagram has ${longLabels.length} verbose label(s) > 6 words (e.g. \`${longLabels[0].slice(0, 50)}\`). Good diagrams use 2–4 word labels and visual grouping, not sentences in boxes.`,
          })
        }
        inMermaid = false
        mermaidLines = []
      }
      inCodeFence = !inCodeFence
      continue
    }
    if (inCodeFence) {
      if (inMermaid) mermaidLines.push(line)
      continue
    }
    if (line.trim() === "$$") {
      inDisplayMath = !inDisplayMath
      continue
    }
    if (inDisplayMath) continue

    // Track whether we are inside any info callout or primary-source/OCR excerpt callout
    if (/^\s*>\s*\[!info\]-?/i.test(line)) {
      inInfoCallout = true
      if (/(?:excerpt|ocr|primary source|source passage)/i.test(line)) {
        inExcerptCallout = true
      }
    } else if ((inInfoCallout || inExcerptCallout) && !/^\s*>/.test(line)) {
      inInfoCallout = false
      inExcerptCallout = false
    }

    // Check embedded PNG screenshots inside evidence callouts for aspect ratio & PDF-when-HTML-available
    if (inInfoCallout) {
      const imgMatch = line.match(/!\[\[([^\]|]+\.png)(?:\|[^\]]+)?\]\]/i)
      if (imgMatch) {
        const imgName = imgMatch[1].trim()
        const imgPath = path.join(ATTACHMENTS_DIR, imgName)
        const dims = readPngDimensions(imgPath)
        if (dims && dims.height > 0) {
          const aspect = dims.width / dims.height
          if (dims.height < 140 || aspect > 4.5 || aspect < 0.55) {
            findings.push({
              file: relPath,
              line: lineNum,
              rule: "evidence-bad-aspect-ratio",
              message: `Evidence screenshot \`${imgName}\` is ${dims.width}x${dims.height} (aspect ${aspect.toFixed(2)}:1). Capture a readable paragraph-level HTML screenshot (height >= 140px, aspect 0.55–4.5:1) instead of a thin sliver.`,
            })
          }
        }
        if (
          PDF_CROP_FILENAME_RE.test(imgName) &&
          HTML_AVAILABLE_SOURCE_RE.test(currentFootnoteLine)
        ) {
          findings.push({
            file: relPath,
            line: lineNum,
            rule: "evidence-pdf-when-html-available",
            message: `PDF crop \`${imgName}\` used for a footnote whose publisher/PMC provides HTML full text. Prefer a crisp HTML paragraph screenshot (~700px wide, clean aspect ratio) over a PDF crop.`,
          })
        }
        const pngMeta = readPngTextChunks(imgPath)
        if (
          pngMeta.Source &&
          /(?:pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov\/pubmed|europepmc\.org\/abstract\/|semanticscholar\.org|scholar\.google\.)/i.test(
            pngMeta.Source,
          )
        ) {
          findings.push({
            file: relPath,
            line: lineNum,
            rule: "evidence-abstract-only",
            message: `Evidence screenshot \`${imgName}\` was captured from an abstract-only page (${pngMeta.Source}), not the paper's full-text body. Per Wiki Assessment, abstract-only crops are disqualified for primary evidence; crop from PMC/publisher full-text HTML or an OCR-parsed full-text PDF.`,
          })
        }
      }
    }

    // 1. Top-level (not indented inside a footnote) > [!info] primary-source / OCR excerpt callout
    if (/^>\s*\[!info\]-?.*(?:excerpt|ocr|primary source|source passage)/i.test(line)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: "ocr-callout-not-in-footnote",
        message:
          "OCR/primary-source screenshot callout is at top level (mid-page or detached from its footnote). Indent it 4 spaces directly inside its `[^key]:` footnote under `## References`.",
      })
    }

    // 2. Descriptive |caption alias on OCR screenshot embed inside an excerpt callout
    if (inExcerptCallout && /!\[\[[^\]|]+\.(?:png|jpe?g|webp|svg)\|[^\]]+\]\]/i.test(line)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: "ocr-image-caption-description",
        message:
          "OCR screenshot embed has a `|description` alias (which renders a description under the screenshot). Use a bare `![[filename.png]]` embed followed only by the verbatim OCR text.",
      })
    }

    // 2. Leaked Occurock locators or OCR pipeline text
    if (PIPELINE_LEAK_RE.test(line)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: "ocr-pipeline-leak",
        message: "Internal OCR locator or tooling label leaked into reader-facing prose.",
      })
    }

    // 3. Chat residue / meta-scaffolding
    if (CHAT_RESIDUE_RE.test(line)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: "chat-residue",
        message: "Unstripped chat residue or meta-scaffolding header found.",
      })
    }

    // Single prose-eligibility gate for all prose style rules:
    // skip quotes/callouts, References/footnotes, figure embeds, tables, headings, and rules.
    const isBodyProse =
      !inInfoCallout &&
      !inReferences &&
      !/^\[\^[^\]]+\]:/.test(line) &&
      !/^\s*>/.test(line) &&
      !/^\s*!\[\[/.test(line) &&
      !/^\s*!\[/.test(line) &&
      !/^\s*\|/.test(line) &&
      !/^\s*\$\$/.test(line) &&
      !/^#{1,6}\s/.test(line) &&
      !/^\s*---+\s*$/.test(line)

    if (isBodyProse) {
      // Strip verbatim quoted text, inline code, and display/inline math once for all prose rules
      const proseText = line
        .replace(/`[^`]*`/g, "")
        .replace(/\$\$[^]*?\$\$/g, "")
        .replace(/\$[^$\n]*\$/g, "")
        .replace(/"[^"\n]{2,}"/g, "")
        .replace(/“[^”\n]{2,}”/g, "")
        .replace(/\[\^[^\]]+\]/g, "")
        .replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2")

      // 3b. Pre-bunking / strawman-debunking prose (wording rules live in Vale: styles/Brinedew/)
      if (PRE_BUNKING_RE.test(proseText)) {
        findings.push({
          file: relPath,
          line: lineNum,
          rule: "pre-bunking",
          message:
            "Pre-bunking / strawman-debunking phrasing (`not merely/automatic`, `rather than assuming`, `refutes any strong reading`, `framing X solely as ... is incomplete`). State the mechanism directly without lecturing an imaginary naive reader.",
        })
      }

      // 3d. Semicolon-chained run-on sentences (>= 55 words with a semicolon, excluding compact code-enum lists)
      if (proseText.includes(";") && (line.match(/`[^`]+`/g) || []).length < 3) {
        for (const sentence of proseText.split(/(?<=[.!?])\s+/)) {
          const semis = (sentence.match(/;/g) || []).length
          const words = sentence.trim().split(/\s+/).filter(Boolean).length
          if (semis >= 1 && words >= 55) {
            findings.push({
              file: relPath,
              line: lineNum,
              rule: "academese-runon",
              message: `Long semicolon-chained sentence (${words} words, ${semis} semicolon(s)). Break into direct, sequential sentences.`,
            })
            break
          }
        }
      }

      // 3g. Mid-paragraph bolded mini-thesis (`**Sentence:**` after a prior sentence in the same block)
      const withoutListPrefix = proseText.replace(/^\s*(?:\d+\.|[-*+])\s+/, "")
      if (/[.!?]\s+\*\*[^*\n]{8,90}:\*\*/.test(withoutListPrefix)) {
        findings.push({
          file: relPath,
          line: lineNum,
          rule: "mid-paragraph-bold-leadin",
          message:
            "Mid-paragraph bolded colon lead-in (`**...:**`) reads like LLM/blog emphasis rather than encyclopedic prose. State the point in plain prose or start a separate paragraph/item.",
        })
      }

      // 3f. Overuse of parentheticals (>= 3 substantive (...) in one paragraph/line)
      const strippedForParen = proseText
        .replace(/\[[^\]]*\]\([^)]*\)/g, "") // drop markdown links
        .replace(/\(\s*(?:1[6-9]\d\d|20\d\d)(?:[–-](?:1[6-9]\d\d|20\d\d|\d\d))?\s*\)/g, "") // drop bare year citations like (1957)
      const parens = [...strippedForParen.matchAll(/\([^()]{4,}\)/g)]
      if (parens.length >= 3) {
        findings.push({
          file: relPath,
          line: lineNum,
          severity: "warning",
          rule: "parenthetical-overuse",
          message: `Paragraph packs ${parens.length} parentheticals in one block. Break them into a bullet or numbered list instead.`,
        })
      }

      // 3h. Redundant parenthetical gloss for a term with an existing wiki page or Glossary.md entry
      if (
        articleClass !== "INTRO" &&
        !STOP_WORDS_GLOSSARY.has(baseName.toLowerCase()) &&
        !/^>\s*/.test(line)
      ) {
        const { wikiKeys, glossaryKeys } = getCachedTermKeys()
        findings.push(
          ...findRedundantGlossesInLine({
            line,
            lineNum,
            relPath,
            currentFileName: baseName,
            wikiKeys,
            glossaryKeys,
            normalizeKey: normalizeGlossaryKey,
            singularizeKey: singularizeGlossaryKey,
          }),
        )
      }
    }

    // 4. Bare lowercase-hyphenated filename wikilinks without a readable |display label
    const bareSlugRe = /(?<!!)\[\[([a-z0-9]+(?:-[a-z0-9]+)+(?:#[^|\]]+)?)\]\]/g
    for (const match of line.matchAll(bareSlugRe)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: "bare-slug-wikilink",
        message: `Wikilink \`[[${match[1]}]]\` exposes a lowercase hyphenated filename to readers; add a readable display title (e.g. \`[[${match[1]}|Article Title]]\`).`,
      })
    }

    // 5. Linking to Brinedew blog posts (`content/posts/`) as if they were wiki articles
    const wikilinkRe = /(?<!!)\[\[([^\]|#]+)(?:#[^|\]]+)?(?:\|[^\]]+)?\]\]/g
    for (const match of line.matchAll(wikilinkRe)) {
      const rawTarget = match[1].trim().replaceAll("\\", "/")
      const lowerTarget = rawTarget.toLowerCase().replace(/\.md$/, "")
      const isExplicitPost = /^(?:\.\.\/)?posts\//.test(lowerTarget)
      const stem = lowerTarget.split("/").pop()
      if (isExplicitPost || (POST_STEMS.has(stem) && !WIKI_STEMS.has(stem))) {
        findings.push({
          file: relPath,
          line: lineNum,
          rule: "wiki-links-to-blog-post",
          message: `Wikilink \`[[${rawTarget}]]\` points to a Brinedew blog post (\`content/posts/\`), not a wiki article. Blog posts are separate from the wiki.`,
        })
      }
    }
    const mdPostLinkRe = /\[[^\]]+\]\(((?!https?:\/\/)[^)]*posts\/[^)]+)\)/gi
    for (const match of line.matchAll(mdPostLinkRe)) {
      findings.push({
        file: relPath,
        line: lineNum,
        rule: "wiki-links-to-blog-post",
        message: `Markdown link \`(${match[1]})\` points to a Brinedew blog post (\`content/posts/\`), not a wiki article. Blog posts are separate from the wiki.`,
      })
    }
  }

  // Lead meta-definition check (List/FL leads are prose paragraphs, so this
  // check applies; their table cells are covered by the List-mode pass in
  // the Python style engine).
  if (seenH1 && !["NA"].includes(articleClass)) {
    let inFm = false
    let pastH1 = false
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      if (i === 0 && l.trim() === "---") {
        inFm = true
        continue
      }
      if (inFm) {
        if (l.trim() === "---") inFm = false
        continue
      }
      if (!pastH1) {
        if (/^#\s+/.test(l)) pastH1 = true
        continue
      }
      if (/^##\s+/.test(l)) break
      if (l.trim() && !/^\*/.test(l.trim()) && META_DEF_LEAD_RE.test(l)) {
        findings.push({
          file: relPath,
          line: i + 1,
          rule: "stylometry-meta-definition",
          message: `Bloated meta-definition opener in lead ("${l.match(META_DEF_LEAD_RE)[0]}"). Define the phenomenon directly.`,
        })
        break
      }
    }
  }

  // Flag obligatory `*See also:*` hatnotes sitting between `# Title` and first `##` heading
  // (See also belongs at the bottom; top hatnotes are strictly for real disambiguation or Main article links).
  if (seenH1 && articleClass !== "NA") {
    let inFmSa = false
    let pastH1Sa = false
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      if (i === 0 && l.trim() === "---") {
        inFmSa = true
        continue
      }
      if (inFmSa) {
        if (l.trim() === "---") inFmSa = false
        continue
      }
      if (!pastH1Sa) {
        if (/^#\s+/.test(l)) pastH1Sa = true
        continue
      }
      if (/^##\s+/.test(l)) break
      if (/^\*?\s*See also\s*:/i.test(l.trim())) {
        findings.push({
          file: relPath,
          line: i + 1,
          rule: "top-see-also-hatnote",
          message:
            "Obligatory `See also:` line placed at the top of the article. Top hatnotes are only for real disambiguation or `*Main article:*` delegation; move `See also` to the bottom or remove it.",
        })
      }
    }
  }

  // Intro / FI archetype checks (guided "Introduction to ..." companion pages).
  if (["INTRO", "FI"].includes(articleClass)) {
    const chapterHeadings = [...raw.matchAll(/^##\s+Chapter\s+\d+\b/gim)]
    if (chapterHeadings.length < 3) {
      findings.push({
        file: relPath,
        line: 1,
        rule: "intro-missing-chapters",
        message: `Article is marked \`class: ${articleClass}\` but has only ${chapterHeadings.length} \`## Chapter N\` section(s) (Intro/FI archetype requires >= 3 sequential chapters).`,
      })
    }
    const introChatRe =
      /(?:\bReply next\b|\bReady for Chapter\b|\bsay ["']?next["']?\b|\bI will now (?:generate|build|create)\b|\bI have (?:generated|created|built)\b|\bcall:web_code_canvas\b|\bWant me to write Chapter\b|\bPoke at anything on\b|\bYou have asked for\b|\bblithering (?:idiot|amateur|optimist|enthusiast|simpleton|novice)s?\b|\bordinary mind\b|\bfog[- ]of[- ]war\b|\b(?:under|behind) fog\b|\bstill-unmapped\b|\bunmask(?:ed|ing)?\b|\b(?:left|right) wing\b|\bcenter spine\b|\b(?:the|this|our|whole|entire|completed) board\b|\bthis chapter (?:examines|introduces|opens|builds|explains)\b|\b(?:in|across) this chapter\b|\bbefore moving on\b|\btest your intuition\b|\bstress-test your grasp\b|\bwork out a precise prediction\b|\bwe shall\b|\blet us\b|\bI am placing\b|\byou will meet\b|\b[a-z0-9_-]+-map\.html\b|\bgrand_map_[a-z0-9_]*\.html\b)/i
    const introMetaLeadRe =
      /(?:\*\*Introduction to [^*]+\*\*\s+(?:builds|constructs|explains|traces|maps|walks|introduces)\b|\bChapter\s+1\s+(?:lays out|frames|builds|develops|outlines|introduces)\b|\bChapters?\s+\d+\s+(?:through|to|–|-)\s+\d+\b|\b(?:Use|Read|Pair) this (?:page|guide) (?:as|with)\b)/i
    const hasEmbeddedMap = /!\[\[[^\]|]+\.(?:png|jpe?g|webp|svg)(?:\|[^\]]+)?\]\]/i.test(raw)
    // Require visual maps/SVGs across chapters (not text-only stripped dumps).
    const chapterStarts = []
    for (let i = 0; i < lines.length; i++) {
      if (/^##\s+Chapter\s+\d+\b/i.test(lines[i])) chapterStarts.push(i)
    }
    if (chapterStarts.length > 0) {
      let missingVisualChapters = 0
      for (let ci = 0; ci < chapterStarts.length; ci++) {
        const s = chapterStarts[ci]
        const e = ci + 1 < chapterStarts.length ? chapterStarts[ci + 1] : lines.length
        const chText = lines.slice(s, e).join("\n")
        if (!/!\[\[[^\]|]+\.(?:svg|png|jpe?g|webp)(?:\|[^\]]+)?\]\]/i.test(chText)) {
          missingVisualChapters++
          findings.push({
            file: relPath,
            line: s + 1,
            rule: "intro-chapter-missing-visual",
            message: `Chapter section \`${lines[s].trim()}\` has no embedded map or SVG diagram. Intro pages carry their persistent Grand Map and chapter SVGs alongside the prose.`,
          })
        }
      }
      if (missingVisualChapters === chapterStarts.length && bodyVisuals === 0) {
        findings.push({
          file: relPath,
          line: 1,
          rule: "intro-missing-visuals",
          message: `Article is marked \`class: ${articleClass}\` with 0 embedded SVGs or maps across ${chapterStarts.length} chapters.`,
        })
      }
    }
    let inFmIntro = false
    let inCodeIntro = false
    let seenH1Intro = false
    let seenH2Intro = false
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      if (i === 0 && l.trim() === "---") {
        inFmIntro = true
        continue
      }
      if (inFmIntro) {
        if (l.trim() === "---") inFmIntro = false
        continue
      }
      if (/^```/.test(l.trim())) {
        inCodeIntro = !inCodeIntro
        continue
      }
      if (inCodeIntro) continue
      if (!seenH1Intro && /^#\s+/.test(l)) {
        seenH1Intro = true
        continue
      }
      if (seenH1Intro && !seenH2Intro && /^##\s+/.test(l)) {
        seenH2Intro = true
      }
      if (
        articleClass === "INTRO" &&
        seenH1Intro &&
        !seenH2Intro &&
        l.trim() &&
        !/^\*(?:For |Part of |Main article:|Further information:)/i.test(l.trim())
      ) {
        findings.push({
          file: relPath,
          line: i + 1,
          rule: "intro-spoiler-lead",
          message:
            "Remove Wikipedia-style summary lead before `## Chapter 1:`. Intro pathway walkthroughs go straight from the H1 title into Chapter 1 instead of infodumping what the chapters are about to teach.",
        })
      }
      if (seenH1Intro && !seenH2Intro && introMetaLeadRe.test(l)) {
        findings.push({
          file: relPath,
          line: i + 1,
          rule: "intro-meta-lead",
          message: `Meta-waffling roadmap lead (\`${l.match(introMetaLeadRe)[0]}\`). Teach the phenomenon directly instead of announcing what the page and its chapters do.`,
        })
      }
      if (introChatRe.test(l)) {
        findings.push({
          file: relPath,
          line: i + 1,
          rule: "intro-chat-scaffolding",
          message: `Chat residue or meta-scaffolding in Intro page (\`${l.match(introChatRe)[0]}\`). Replace turn-taking prompts, map/board meta-talk, and "fog of war / unmasked" narration with direct biological prose.`,
        })
      }
      // Gene/protein symbols in Intro prose must be plain text, not backticked code spans
      const backtickGeneRe = /`([A-Z][A-Z0-9-]{1,10})`/g
      for (const gm of l.matchAll(backtickGeneRe)) {
        if (
          [
            "HTML",
            "SVG",
            "DNA",
            "RNA",
            "ATP",
            "ADP",
            "GTP",
            "GDP",
            "CAMP",
            "AMP",
            "PDF",
            "DOI",
            "RNA",
            "MAPK",
            "WNT",
            "HH",
            "SHH",
            "MET",
            "AND",
            "OR",
            "NOT",
            "ON",
            "OFF",
          ].includes(gm[1])
        ) {
          // Only flag likely HGNC-style gene symbols, excluding generic acronyms/states
          if (!["SHH", "MET", "WNT"].includes(gm[1])) continue
        }
        findings.push({
          file: relPath,
          line: i + 1,
          rule: "intro-backtick-gene",
          message: `Gene/protein symbol \`${gm[1]}\` is wrapped in backticks; write gene symbols as plain prose in Intro pages.`,
        })
      }
      if (!hasEmbeddedMap && /\bGrand Map V\d+\b/i.test(l)) {
        findings.push({
          file: relPath,
          line: i + 1,
          rule: "intro-orphan-map-ref",
          message: `References \`${l.match(/\bGrand Map V\d+\b/i)[0]}\`, but no visual diagram is embedded in the article.`,
        })
      }
    }
  }

  if (baseName.toLowerCase() === "glossary.md") {
    lintGlossaryFile(raw, relPath, findings)
  }

  return findings
}

function collectTargets(args) {
  if (args.length > 0) {
    return args.map((arg) => path.resolve(REPO_ROOT, arg)).filter((p) => fs.existsSync(p))
  }
  return fs
    .readdirSync(WIKI_DIR)
    .filter((name) => name.endsWith(".md") && name !== "Wiki Assessment.md")
    .sort()
    .map((name) => path.join(WIKI_DIR, name))
}

const rawArgs = process.argv.slice(2)
const metricsOnly = rawArgs.includes("--metrics-only")
const jevOnly = rawArgs.includes("--jev-only")
if (metricsOnly && jevOnly) {
  console.error("lint-wiki: pass at most one of --metrics-only or --jev-only.")
  process.exit(2)
}
const mode = metricsOnly ? "metrics" : jevOnly ? "jev" : "all"
const pathArgs = rawArgs.filter((a) => a !== "--metrics-only" && a !== "--jev-only")
const targets = collectTargets(pathArgs)

const allFindings =
  mode === "jev" ? [] : targets.flatMap(lintFile).map((f) => ({ ...f, stage: "metrics" }))

// Surface open Court remands automatically so editors discover them without relying on memory
const courtNotes = []
for (const filePath of targets) {
  const raw = fs.readFileSync(filePath, "utf8")
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!fmMatch) continue
  const fm = fmMatch[1]
  const statusMatch = fm.match(/^court_status:\s*(.+)$/m)
  const statusVal = statusMatch?.[1]?.trim().toLowerCase() || ""
  if (!["remanded", "minor_revision", "major_revision"].includes(statusVal)) continue
  const targetMatch = fm.match(/^court_target:\s*(.+)$/m)
  const dateMatch = fm.match(/^court_date:\s*(.+)$/m)
  const rulingMatch = fm.match(/^court_ruling:\s*(.+)$/m)
  const relPath = path.relative(REPO_ROOT, filePath).replaceAll("\\", "/")
  const statusLabel = statusVal.replaceAll("_", "-")
  courtNotes.push(
    `NOTE [court-${statusLabel}] ${relPath}: open ${targetMatch?.[1]?.trim() || "Court"} ${statusLabel} (${dateMatch?.[1]?.trim() || "undated"}) -> read ${rulingMatch?.[1]?.trim() || ".agents/wiki-court-rulings/"}`,
  )
}

// Phase 2: Internal spaCy stylometry / crash-blossom engine and/or JEV reading-level linter
const styleRun = spawnSync("python", [STYLE_ENGINE_PATH, ...targets], {
  cwd: REPO_ROOT,
  env: { ...process.env, BRINEDEW_LINT_WIKI_INTERNAL: "1", BRINEDEW_LINT_MODE: mode },
  encoding: "utf8",
  maxBuffer: 20 * 1024 * 1024,
})
if (styleRun.error?.code === "ENOENT") {
  console.error("lint-wiki: `python` binary not found on PATH; cannot run spaCy stylometry engine.")
  process.exit(1)
}
if (styleRun.status !== 0) {
  console.error(styleRun.stderr || "lint-wiki: internal spaCy stylometry engine failed.")
  process.exit(1)
}
try {
  const parsed = JSON.parse(styleRun.stdout || "{}")
  if (Array.isArray(parsed.findings)) {
    allFindings.push(
      ...parsed.findings.map((f) => ({
        ...f,
        stage: f.stage || (mode === "jev" ? "jev" : "metrics"),
      })),
    )
  }
  if (Array.isArray(parsed.warnings)) {
    for (const w of parsed.warnings) {
      console.warn(`lint-wiki: WARNING: ${w}`)
    }
  }
} catch (err) {
  console.error(`lint-wiki: failed to parse stylometry engine output: ${err.message}`)
  process.exit(1)
}

// Phase 3: Vale prose linter (Pass 1 mechanical check; skipped under --jev-only)
let valeFailed = false
if (mode !== "jev") {
  const valeTargets = pathArgs.length > 0 ? pathArgs : ["content/wiki"]
  const valeRun = spawnSync("vale", ["--output=JSON", ...valeTargets], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  })
  if (valeRun.error?.code === "ENOENT") {
    console.error(
      "lint-wiki: `vale` binary not found on PATH. Install it (e.g. `winget install errata-ai.Vale` or `brew install vale`).",
    )
    process.exit(1)
  }
  let valeErrors = 0
  if ((valeRun.stdout || "").trim()) {
    try {
      const valeJson = JSON.parse(valeRun.stdout)
      for (const [rawFile, items] of Object.entries(valeJson)) {
        const rel = path.relative(REPO_ROOT, path.resolve(REPO_ROOT, rawFile)).replaceAll("\\", "/")
        for (const item of items) {
          const sev = String(item.Severity || "warning").toLowerCase()
          if (sev === "error") valeErrors++
          allFindings.push({
            file: rel,
            line: item.Line || 1,
            col: Array.isArray(item.Span) ? item.Span[0] : undefined,
            severity: sev,
            rule: item.Check || "vale",
            message: item.Message || "",
            stage: "metrics",
          })
        }
      }
    } catch (err) {
      console.error(`lint-wiki: failed to parse Vale JSON output: ${err.message}`)
      process.exit(1)
    }
  }
  valeFailed = valeErrors > 0 || (valeRun.status !== null && valeRun.status >= 2)
}

if (courtNotes.length > 0) {
  for (const note of courtNotes) console.log(note)
}

const isBlocking = (f) => f.severity !== "warning" && f.severity !== "suggestion"
const sortFindings = (arr) =>
  arr.sort((a, b) => a.file.localeCompare(b.file) || (a.line || 0) - (b.line || 0))
const printFinding = (f) => {
  const loc = f.col ? `${f.file}:${f.line}:${f.col}` : `${f.file}:${f.line}`
  const tag = f.severity === "warning" || f.severity === "suggestion" ? `${f.severity} ` : ""
  console.error(`${loc} ${tag}[${f.rule}] ${f.message}`)
}

const metricFindings = sortFindings(allFindings.filter((f) => f.stage !== "jev"))
const jevFindings = sortFindings(allFindings.filter((f) => f.stage === "jev"))
const blockingFindings = allFindings.filter(isBlocking)

if (allFindings.length === 0 && !valeFailed) {
  const label = mode === "metrics" ? " (metrics only)" : mode === "jev" ? " (jev only)" : ""
  console.log(`lint-wiki${label}: ${targets.length} file(s) checked, 0 issues found.`)
  process.exit(0)
}

if (mode === "all") {
  console.error("=== Pass 1: Hard Metrics & Mechanical Checks (--metrics-only) ===")
  if (metricFindings.length === 0) console.error("(none)")
  else metricFindings.forEach(printFinding)
  console.error("\n=== Pass 2 (Final): Intuitive JEV Decision-Model Checks (--jev-only) ===")
  if (jevFindings.length === 0) console.error("(none)")
  else jevFindings.forEach(printFinding)
  const mBlock = metricFindings.filter(isBlocking).length
  const mWarn = metricFindings.length - mBlock
  const jBlock = jevFindings.filter(isBlocking).length
  const jWarn = jevFindings.length - jBlock
  console.error(
    `\nlint-wiki: ${mBlock} Pass-1 blocking / ${mWarn} warning(s), ${jBlock} Pass-2 (JEV) blocking / ${jWarn} warning(s) across ${targets.length} file(s).`,
  )
} else {
  const shown = mode === "jev" ? jevFindings : metricFindings
  shown.forEach(printFinding)
  const nonBlockingCount = shown.length - blockingFindings.length
  const label = mode === "jev" ? " (jev only)" : " (metrics only)"
  console.error(
    `\nlint-wiki${label}: ${blockingFindings.length} blocking issue(s)${nonBlockingCount > 0 ? `, ${nonBlockingCount} warning(s)/suggestion(s)` : ""} across ${targets.length} file(s).`,
  )
}
process.exit(blockingFindings.length > 0 || valeFailed ? 1 : 0)
