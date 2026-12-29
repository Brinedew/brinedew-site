/**
 * Detects redundant explanatory parenthetical glosses for terms that already
 * have a standalone non-fiction wiki article or a Glossary.md hover entry.
 *
 * Designed for low false positives: skips acronyms, stats/units, citations,
 * proper nouns, Latin binomials, self-referential gene-name expansions on a
 * term's own article, gene/allele lists, and non-definitional qualifiers.
 */

const NON_GLOSS_PREFIX_RE =
  /^(?:e\.g\.|i\.e\.|see |cf\.|vs\.?|versus |such as |including |especially |notably |specifically |typically |often |usually |mostly |mainly |chiefly |largely |only |or |and |both |either |neither |about |roughly |around |approximately |over |under |above |below |between |from |after |before |during |since |until |within |without |across |per |in |on |at |for |to |by |with |as |like |than |not |no |here |then |now |still |also |even |via |named |encoded |derived |driving |which |who |where |when |among |directly |figure|fig\.|table|chapter|ch\.|box |section|pp?\.|vol\.|et al)/i

const GENERIC_SINGLE_TERMS = new Set([
  "model",
  "models",
  "theory",
  "data",
  "test",
  "tests",
  "rate",
  "rates",
  "cell",
  "cells",
  "gene",
  "genes",
  "time",
  "age",
  "form",
  "type",
  "line",
  "lines",
  "group",
  "body",
  "human",
  "humans",
  "mouse",
  "mice",
  "animal",
  "animals",
  "adult",
  "adults",
  "tissue",
  "tissues",
  "organ",
  "organs",
  "state",
  "layer",
  "level",
  "cycle",
  "death",
  "study",
  "paper",
  "index",
  "aging",
  "ageing",
  "cancer",
  "tumor",
  "tumour",
  "control",
  "cohort",
  "series",
  "score",
  "curve",
  "scale",
  "slope",
  "drift",
  "limit",
  "space",
  "panel",
  "array",
  "stage",
  "phase",
  "order",
  "class",
  "value",
  "range",
  "error",
  "trend",
  "shift",
  "ratio",
  "count",
  "force",
  "speed",
  "power",
  "noise",
  "pool",
  "load",
  "risk",
  "cost",
  "gain",
  "loss",
  "size",
  "mass",
  "area",
  "edge",
  "node",
  "link",
  "path",
  "rule",
  "step",
  "unit",
  "part",
  "seed",
  "mark",
  "site",
  "dose",
  "drug",
  "wave",
  "band",
  "axis",
  "grid",
  "plot",
  "mean",
  "mode",
  "term",
  "word",
  "name",
  "list",
  "book",
  "view",
])

/**
 * Extract normalized glossary keys from `content/wiki/Glossary.md` text.
 */
export function parseGlossaryKeys(glossaryRaw, normalizeKey, singularizeKey) {
  const index = new Map()
  for (const line of glossaryRaw.split(/\r?\n/)) {
    const header = line.trim().match(/^\*\*(.+?)\*\*(?:\s+\*\(also:\s*([^)]+)\)\*)?\s*$/)
    if (!header) continue
    const term = header[1].trim()
    const aliases = header[2]
      ? header[2]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : []
    for (const candidate of [term, ...aliases]) {
      const k = normalizeKey(candidate)
      if (!k || k.length < 4) continue
      if (!index.has(k)) index.set(k, term)
      const s = singularizeKey(k)
      if (s && s.length >= 4 && !index.has(s)) index.set(s, term)
    }
  }
  return index
}

function looksLikeExplanatoryGloss(gloss) {
  const t = gloss.trim()
  if (t.length < 4 || t.length > 90) return false
  if (NON_GLOSS_PREFIX_RE.test(t)) return false
  // Drop numbers, stats, units, years, and HTML sub/superscripts
  if (
    /^\d/.test(t) ||
    /[=<>±×÷%$]|^n\s*=|^p\s*[<=]|^r\s*=|\b(?:1[89]|20)\d\d\b|\b(?:mg|kg|µm|nm|mm|cm|mL|MDa|kDa|bp|kb|Mb|yr|yrs|years?|months?|weeks?|days?|hours?|minutes?|seconds?|fold|percent)\b/i.test(
      t,
    ) ||
    /<sup>|<sub>/i.test(t)
  ) {
    return false
  }
  // Drop short acronyms/gene symbols like (SASP), (HMW-HA), (scRNA-seq), (**iCAF**)
  const bare = t.replace(/[*_`]/g, "").trim()
  if (/^[A-Za-z0-9/–-]{1,14}$/.test(bare) && (bare.match(/[A-Z]/g) || []).length >= 2) {
    return false
  }
  // Drop Latin binomials and proper-noun phrases
  if (/^\*?[A-Z][a-z]{2,}\s+[a-z]{2,}\*?$/.test(t)) return false
  if (/^(?:[A-Z][a-z]+(?:,?\s+[A-Z][a-z]+)*)$/.test(bare)) return false
  // Drop species/cohort qualifiers (<= 3 words)
  if (
    /\b(?:mice|mouse|rats?|rodents?|yeast|flies|worms|humans?|primates?|elephants?|whales?|dogs?|cats?|men|women|patients?|donors?|controls?)\b/i.test(
      bare,
    ) &&
    bare.split(/\s+/).length <= 3
  ) {
    return false
  }
  // Drop species-ortholog parentheticals like `(*dMyc* in *Drosophila*)`
  if (/\bin\s+\*[A-Z][a-z]+\*/.test(t)) return false
  // Drop parentheticals listing italic gene/allele symbols or 3+ comma items (example lists)
  if (
    /\*[A-Za-z0-9/-]+\*/.test(t) &&
    (/,|\band\b|\bor\b/.test(t) || bare.split(/\s+/).length <= 2)
  ) {
    return false
  }
  if ((t.match(/,/g) || []).length >= 2) return false
  // Explanatory glosses start lowercase (optionally after quotes/emphasis)
  if (!/^[a-z]/.test(t.replace(/^[*_"“']+/, ""))) return false
  return true
}

function isAcronymExpansion(term, gloss) {
  // e.g., `VEGFA (vascular endothelial growth factor)` or `mTOR (mechanistic target of rapamycin)`
  const bareTerm = term.replace(/[*_`]/g, "").trim()
  if (!/[A-Z]/.test(bareTerm)) return false
  const hasGeneShape =
    /^[A-Za-z][A-Za-z0-9-]{1,10}$/.test(bareTerm) && (bareTerm.match(/[A-Z]/g) || []).length >= 2
  if (!hasGeneShape) return false
  const glossWords = gloss
    .replace(/[*_`"'“”]/g, "")
    .split(/[\s-]+/)
    .filter(Boolean)
  if (glossWords.length < 2) return false
  const initials = glossWords.map((w) => w[0].toLowerCase()).join("")
  const letters = bareTerm.toLowerCase().replace(/[^a-z]/g, "")
  return letters.length >= 2 && initials.includes(letters.slice(0, 2))
}

/**
 * Find redundant parenthetical glosses on one reader-facing prose line.
 */
export function findRedundantGlossesInLine({
  line,
  lineNum,
  relPath,
  currentFileName,
  wikiKeys,
  glossaryKeys,
  normalizeKey,
  singularizeKey,
}) {
  const findings = []
  const stripped = line
    .replace(/`[^`]*`/g, "")
    .replace(/\$[^$\n]*\$/g, "")
    .replace(/\[[^\]]*\]\([^)]*\)/g, "")

  for (const match of stripped.matchAll(/\(([^()]{4,95})\)/g)) {
    const gloss = match[1].trim()
    if (!looksLikeExplanatoryGloss(gloss)) continue

    const before = stripped.slice(0, match.index).trimEnd()
    // Case A: Immediately preceded by a wikilink to an existing wiki page
    const wl = before.match(/\[\[([^\]|#]+)(?:#[^|\]]+)?(?:\|([^\]]+))?\]\][*_]*$/)
    if (wl) {
      const targetKey = normalizeKey(wl[1])
      const wikiFile = wikiKeys.get(targetKey) ?? wikiKeys.get(singularizeKey(targetKey))
      const displayTerm = (wl[2] || wl[1]).trim()
      if (wikiFile && wikiFile !== currentFileName && !isAcronymExpansion(displayTerm, gloss)) {
        findings.push({
          file: relPath,
          line: lineNum,
          rule: "redundant-parenthetical-gloss",
          message: `Redundant parenthetical gloss \`(${gloss})\` for linked term \`${displayTerm}\` (already explained at \`${wikiFile}\`). Remove the gloss and let the wiki link carry the definition.`,
        })
        continue
      }
    }

    // Case B: Plain text term (1–4 words) matching Glossary.md or a standalone wiki article
    const cleanBefore = before
      .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, "$1")
      .replace(/[*_]+$/g, "")
    const words = cleanBefore.match(/[A-Za-z][A-Za-z0-9'-]*/g) || []

    for (let len = Math.min(4, words.length); len >= 1; len--) {
      const candidate = words.slice(-len).join(" ")
      const k = normalizeKey(candidate)
      if (!k || k.length < 4) continue
      if (len === 1 && GENERIC_SINGLE_TERMS.has(k)) continue
      if (isAcronymExpansion(candidate, gloss)) break

      const gHit = glossaryKeys.get(k) ?? glossaryKeys.get(singularizeKey(k))
      if (gHit) {
        findings.push({
          file: relPath,
          line: lineNum,
          rule: "redundant-parenthetical-gloss",
          message: `Redundant parenthetical gloss \`(${gloss})\` for \`${candidate}\` (already defined in \`Glossary.md\` under **${gHit}**). Remove the gloss so the glossary hover card carries the definition.`,
        })
        break
      }

      const wHit = wikiKeys.get(k) ?? wikiKeys.get(singularizeKey(k))
      if (wHit) {
        if (wHit === currentFileName) break
        findings.push({
          file: relPath,
          line: lineNum,
          rule: "redundant-parenthetical-gloss",
          message: `Redundant parenthetical gloss \`(${gloss})\` for \`${candidate}\` (already has wiki page \`${wHit}\`). Link \`${candidate}\` instead of adding a parenthetical gloss.`,
        })
        break
      }
    }
  }
  return findings
}
