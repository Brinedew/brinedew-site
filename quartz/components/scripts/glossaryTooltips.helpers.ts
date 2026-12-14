export interface GlossaryPayloadEntry {
  id: string
  term: string
  html: string
  text: string
}

export interface GlossaryEntryLike {
  text: string
  id?: string
}

export function resolveGlossaryJsonUrl(pathToRootValue: string): string {
  const base =
    pathToRootValue === "." || pathToRootValue === "" ? "." : pathToRootValue.replace(/\/+$/, "")
  return `${base}/static/glossary.json`
}

export function extractGlossaryIdFromHref(href: string | null): string | null {
  if (!href) return null
  const hashIndex = href.indexOf("#")
  if (hashIndex === -1 || hashIndex === href.length - 1) return null
  const raw = href.slice(hashIndex + 1)
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function shouldInterceptGlossaryClick(event: {
  button?: number
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  defaultPrevented?: boolean
}): boolean {
  if (event.defaultPrevented) return false
  if (typeof event.button === "number" && event.button !== 0) return false
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false
  return true
}

export function normalizeGlossaryFilterQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ")
}

export function matchesGlossaryFilter(entryText: string, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true
  const haystack = entryText.toLowerCase().replace(/\s+/g, " ")
  const tokens = normalizedQuery.split(" ")
  return tokens.every((token) => haystack.includes(token))
}

export function summarizeGlossaryFilterCounts(
  visible: number,
  total: number,
  query: string,
): string {
  const normalized = normalizeGlossaryFilterQuery(query)
  if (!normalized) {
    return `${total} ${total === 1 ? "term" : "terms"}`
  }
  return `${visible} of ${total}`
}
