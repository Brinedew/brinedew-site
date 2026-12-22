import { render } from "preact-render-to-string"
import { QuartzComponent, QuartzComponentProps } from "./types"
import BodyConstructor from "./Body"
import {
  CSSResource,
  isKatexJsResource,
  JSResource,
  JSResourceToScriptElement,
  StaticResources,
} from "../util/resources"
import { FullSlug, RelativeURL, joinSegments, normalizeHastElement } from "../util/path"
import { clone } from "../util/clone"
import { Root, Element, ElementContent } from "hast"
import { GlobalConfiguration, SidebarModes } from "../cfg"
import { i18n } from "../i18n"
import { styleText } from "util"
import { resolveFrame } from "./frames"
import type { PageTreeTransforms, TreeTransform } from "../plugins/types"
import { createIdScopes, scopeTranscludedIds, sliceWithFootnotes } from "./transcludeScope"
import type { BuildCtx } from "../util/ctx"

interface RenderComponents {
  head: QuartzComponent
  header: QuartzComponent[]
  beforeBody: QuartzComponent[]
  pageBody: QuartzComponent
  afterBody: QuartzComponent[]
  left: QuartzComponent[]
  right: QuartzComponent[]
  footer: QuartzComponent[]
  frame?: string
  sidebars?: SidebarModes
}

const headerRegex = new RegExp(/h[1-6]/)

/**
 * Whether a heading answers to `id`: its own id, or the id of a `span.heading-alias` inside it.
 * GitHubFlavoredMarkdown adds that alias when the anchor Obsidian writes for a heading (`:`, `|`,
 * `^`, `#` and `\` become spaces) slugs differently, e.g. `![[note#Colon unspaced]]` for
 * `## Colon:unspaced`.
 */
function headingHasId(heading: Element, id: string): boolean {
  if (heading.properties?.id === id) return true
  const hasAlias = (el: Element): boolean =>
    el.children.some(
      (child) =>
        child.type === "element" &&
        ((child.properties?.id === id &&
          ([] as unknown[]).concat(child.properties?.className ?? []).includes("heading-alias")) ||
          hasAlias(child)),
    )
  return hasAlias(heading)
}
export function pageResources(
  baseDir: FullSlug | RelativeURL,
  staticResources: StaticResources,
  ctx?: BuildCtx,
): StaticResources {
  const hashedNames = ctx?.hashedResourceNames
  const cssFile = hashedNames?.["index.css"] ?? "index.css"
  const prescriptFile = hashedNames?.["prescript.js"] ?? "prescript.js"
  const postscriptFile = hashedNames?.["postscript.js"] ?? "postscript.js"

  const componentCssResources: CSSResource[] = []
  if (ctx?.componentCssMap) {
    const seen = new Set<string>()
    for (const filename of ctx.componentCssMap.values()) {
      if (seen.has(filename)) continue
      seen.add(filename)
      componentCssResources.push({ content: joinSegments(baseDir, filename) })
    }
  }

  const extracted = ctx?.extractedInlineResources
  const resolvedCss: CSSResource[] = staticResources.css.map((resource) => {
    if (!(resource.inline ?? false) || !extracted) return resource
    const filename = extracted.get(resource.content)
    if (!filename) return resource
    return { content: joinSegments(baseDir, filename) }
  })

  const resolvedJs: JSResource[] = staticResources.js.map((resource) => {
    if (resource.contentType !== "inline" || !extracted) return resource
    const filename = extracted.get(resource.script)
    if (!filename) return resource
    return {
      src: joinSegments(baseDir, filename),
      loadTime: resource.loadTime,
      contentType: "external" as const,
      moduleType: resource.moduleType,
      spaPreserve: resource.spaPreserve,
    }
  })

  const contentIndexPath = joinSegments(baseDir, "static/contentIndex.json")
  // B-1161: the search index is about 580 KB. Fetched as soon as the page
  // parsed, it shared a phone's bandwidth with the stylesheets, the app and the
  // portrait, and on an Iconoplasm gene page it took about a third of a first
  // visit's bytes. It now starts once the page has loaded and no download has
  // finished for 2 s (the Iconoplasm app asks for the gene and its portrait
  // after the load event), or at once when the reader reaches for search.
  const contentIndexScript =
    `const fetchData = new Promise(function (resolve) {
  var started = false
  function go() {
    if (started) return
    started = true
    resolve(fetch("${contentIndexPath}").then(function (data) { return data.json() }))
  }
  function quiet() {
    var last = performance.now()
    var observer = window.PerformanceObserver
      ? new PerformanceObserver(function () { last = performance.now() })
      : null
    try { if (observer) observer.observe({ type: "resource" }) } catch (error) {}
    ;(function check() {
      if (started) return observer && observer.disconnect()
      if (performance.now() - last < 2000) return setTimeout(check, 500)
      if (observer) observer.disconnect()
      go()
    })()
  }
  if (document.readyState === "complete") quiet()
  else window.addEventListener("load", quiet, { once: true })
  document.addEventListener("pointerdown", function (event) {
    if (event.target && event.target.closest && event.target.closest(".search")) go()
  }, true)
  document.addEventListener("keydown", function (event) {
    if ((event.ctrlKey || event.metaKey) && (event.key === "k" || event.key === "K")) go()
  }, true)
})` +
    ";window.quartzStaticUrl = new URL(" +
    JSON.stringify(joinSegments(baseDir, "static") + "/") +
    ", location.href).href"

  const resources: StaticResources = {
    css: [
      {
        content: joinSegments(baseDir, cssFile),
      },
      ...componentCssResources,
      ...resolvedCss,
    ],
    js: [
      {
        src: joinSegments(baseDir, prescriptFile),
        loadTime: "beforeDOMReady",
        contentType: "external",
      },
      {
        loadTime: "beforeDOMReady",
        contentType: "inline",
        spaPreserve: true,
        script: contentIndexScript,
      },
      ...resolvedJs,
    ],
    additionalHead: staticResources.additionalHead,
  }

  resources.js.push({
    src: joinSegments(baseDir, postscriptFile),
    loadTime: "afterDOMReady",
    moduleType: "module",
    contentType: "external",
  })

  return resources
}

/** @internal Exported for testing only. */
export function renderTranscludes(
  root: Root,
  cfg: GlobalConfiguration,
  slug: FullSlug,
  componentData: QuartzComponentProps,
  visited: Set<FullSlug>,
) {
  // a prefix per transclusion, unique on the page, for the ids inside it
  const scopeFor = createIdScopes()

  // Walk the tree manually instead of using visit() so we can track the
  // ancestor chain for cycle detection. visit() runs the callback before
  // descending into replaced children, so a Set-based guard there falsely
  // rejects sibling transclusions of the same target.
  function walk(node: Element | Root) {
    const children = (node as Root).children ?? []
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (child?.type !== "element") continue
      const el = child as Element

      // Transclusions are <div class="transclude"> (Quartz 5.2+; <blockquote> before).
      const classNames = (el.properties?.className ?? []) as string[]
      if (
        (el.tagName !== "div" && el.tagName !== "blockquote") ||
        !classNames.includes("transclude")
      ) {
        walk(el)
        continue
      }

      const inner = el.children[0] as Element
      const transcludeTarget = (inner.properties["data-slug"] ?? slug) as FullSlug
      if (visited.has(transcludeTarget)) {
        console.warn(
          styleText(
            "yellow",
            `Warning: Skipping circular transclusion: ${slug} -> ${transcludeTarget}`,
          ),
        )
        el.children = [
          {
            type: "element",
            tagName: "p",
            properties: { style: "color: var(--secondary);" },
            children: [
              {
                type: "text",
                value: `Circular transclusion detected: ${transcludeTarget}`,
              },
            ],
          },
        ]
        continue
      }

      visited.add(transcludeTarget)

      let page = componentData.allFiles.find((f) => f.slug === transcludeTarget)
      if (!page) {
        const dotIdx = transcludeTarget.lastIndexOf(".")
        const slashIdx = transcludeTarget.lastIndexOf("/")
        if (dotIdx > slashIdx + 1) {
          const stripped = transcludeTarget.slice(0, dotIdx) as FullSlug
          page = componentData.allFiles.findLast((f) => f.slug === stripped)
        }
      }
      if (!page) {
        visited.delete(transcludeTarget)
        continue
      }

      let blockRef = el.properties.dataBlock as string | undefined
      if (blockRef?.startsWith("#^")) {
        // block transclude
        blockRef = blockRef.slice("#^".length)
        let blockNode = page.blocks?.[blockRef]
        if (blockNode) {
          if (blockNode.tagName === "li") {
            blockNode = {
              type: "element",
              tagName: "ul",
              properties: {},
              children: [blockNode],
            }
          }

          el.children = [
            normalizeHastElement(blockNode, slug, transcludeTarget),
            {
              type: "element",
              tagName: "a",
              properties: {
                href: inner.properties?.href,
                class: ["internal", "internal-link", "transclude-src"],
              },
              children: [
                { type: "text", value: i18n(cfg.locale).components.transcludes.linkToOriginal },
              ],
            },
          ]
        }
      } else if (blockRef?.startsWith("#") && page.htmlAst) {
        // header transclude
        blockRef = blockRef.slice(1)
        let startIdx = undefined
        let startDepth = undefined
        let endIdx = undefined
        for (const [i, htmlEl] of page.htmlAst.children.entries()) {
          if (!(htmlEl.type === "element" && htmlEl.tagName.match(headerRegex))) continue
          const depth = Number(htmlEl.tagName.substring(1))

          if (startIdx === undefined || startDepth === undefined) {
            if (headingHasId(htmlEl, blockRef)) {
              startIdx = i
              startDepth = depth
            }
          } else if (depth <= startDepth) {
            endIdx = i
            break
          }
        }

        if (startIdx === undefined) {
          visited.delete(transcludeTarget)
          continue
        }

        el.children = [
          ...sliceWithFootnotes(page.htmlAst.children as ElementContent[], startIdx, endIdx).map(
            (c) => normalizeHastElement(c as Element, slug, transcludeTarget),
          ),
          {
            type: "element",
            tagName: "a",
            properties: {
              href: inner.properties?.href,
              class: ["internal", "internal-link", "transclude-src"],
            },
            children: [
              { type: "text", value: i18n(cfg.locale).components.transcludes.linkToOriginal },
            ],
          },
        ]
      } else if (page.htmlAst) {
        // page transclude
        el.children = [
          {
            type: "element",
            tagName: "h1",
            properties: {},
            children: [
              {
                type: "text",
                value:
                  page.frontmatter?.title ??
                  i18n(cfg.locale).components.transcludes.transcludeOf({
                    targetSlug: page.slug!,
                  }),
              },
            ],
          },
          ...(page.htmlAst.children as ElementContent[]).map((c) =>
            normalizeHastElement(c as Element, slug, transcludeTarget),
          ),
          {
            type: "element",
            tagName: "a",
            properties: {
              href: inner.properties?.href,
              class: ["internal", "internal-link", "transclude-src"],
            },
            children: [
              { type: "text", value: i18n(cfg.locale).components.transcludes.linkToOriginal },
            ],
          },
        ]
      }

      // Recurse into the replaced children to resolve nested transclusions,
      // then remove from visited so sibling embeds of the same target work.
      walk(el)
      // its ids (headings, footnotes) are unique on the page, and links inside it go to them
      scopeTranscludedIds(el, scopeFor(transcludeTarget), inner.properties?.href as string)
      visited.delete(transcludeTarget)
    }
  }

  walk(root)
}

/**
 * A page's content as it is rendered: a copy of its tree with the transformers' `before`
 * transforms applied, transclusions inlined, then the page types' `treeTransforms` and the
 * transformers' `after` transforms applied.
 */
export function transformPageContent(
  cfg: GlobalConfiguration,
  slug: FullSlug,
  componentData: QuartzComponentProps,
  transforms?: TreeTransform[] | PageTreeTransforms,
): Root {
  const { before, treeTransforms, after } = Array.isArray(transforms)
    ? { before: [], treeTransforms: transforms, after: [] }
    : (transforms ?? { before: [], treeTransforms: [], after: [] })

  // make a deep copy of the tree so we don't remove the transclusion references
  // for the file cached in contentMap in build.ts
  const root = clone(componentData.tree) as Root

  // transformers' render-time transforms that need the content before it is filled in
  for (const transform of before) transform(root, slug, componentData)

  const visited = new Set<FullSlug>([slug])
  renderTranscludes(root, cfg, slug, componentData, visited)

  // Run plugin-provided tree transforms (e.g. resolving inline bases codeblocks)
  for (const transform of treeTransforms) transform(root, slug, componentData)

  // transformers' render-time transforms of the finished content (e.g. encrypting it)
  for (const transform of after) transform(root, slug, componentData)

  // brinedew.bio enforces `Content-Security-Policy: object-src 'none'`, which
  // blocks `<object type="image/svg+xml">` emitted by ObsidianFlavoredMarkdown
  // for `![[file.svg]]` embeds. Convert SVG `<object>` embeds to `<img>` so
  // static diagrams render cleanly without weakening `object-src` (B-1387).
  const convertSvgObjectsToImg = (node: Root | Element): void => {
    if (!("children" in node) || !Array.isArray(node.children)) return
    for (const child of node.children) {
      if (child.type !== "element") continue
      if (
        child.tagName === "object" &&
        child.properties?.type === "image/svg+xml" &&
        typeof child.properties?.data === "string"
      ) {
        const src = child.properties.data
        const alt =
          typeof child.properties.ariaLabel === "string"
            ? child.properties.ariaLabel
            : typeof child.properties["aria-label"] === "string"
              ? child.properties["aria-label"]
              : ""
        child.tagName = "img"
        child.properties = {
          src,
          alt,
          loading: "lazy",
        }
        child.children = []
      } else {
        convertSvgObjectsToImg(child)
      }
    }
  }
  convertSvgObjectsToImg(root)
  return root
}

export function renderPage(
  cfg: GlobalConfiguration,
  slug: FullSlug,
  componentData: QuartzComponentProps,
  components: RenderComponents,
  pageResources: StaticResources,
  transforms?: TreeTransform[] | PageTreeTransforms,
): string {
  const root = transformPageContent(cfg, slug, componentData, transforms)

  // set componentData.tree to the edited html that has transclusions rendered
  componentData.tree = root

  const {
    head: Head,
    header,
    beforeBody,
    pageBody: Content,
    afterBody,
    left,
    right,
    footer,
    frame: frameName,
    sidebars,
  } = components
  const Body = BodyConstructor()
  const frame = resolveFrame(frameName)

  // Draft handling: everything after the preview goes in .draft-locked, which
  // stays hidden until draftGate.inline.ts opens it for a supporter or the admin.
  // The preview ends at the author's first top-level <hr>; without one, at the end
  // of the lead (the first <h2> that follows some text) or after three blocks of
  // text, whichever comes first. Headings and the page's own date line
  // (p.content-meta) are not text: a draft that opens with "## 1." would
  // otherwise preview nothing but its title.
  function draftPreviewEnd(draftRoot: Root): number {
    const blocks = draftRoot.children.flatMap((child, index) => {
      if (child.type !== "element") return []
      const className = child.properties?.className
      const classes = Array.isArray(className) ? className.map(String) : [String(className ?? "")]
      const isText = !/^h[1-6]$/.test(child.tagName) && !classes.includes("content-meta")
      return [{ tag: child.tagName, index, isText }]
    })
    const hr = blocks.find((block) => block.tag === "hr")
    if (hr) return hr.index

    const textBlocks = blocks.filter((block) => block.isText)
    const firstText = textBlocks[0]
    const leadEnd = firstText
      ? blocks.find((block) => block.tag === "h2" && block.index > firstText.index)
      : undefined
    const fourthText = textBlocks[3]
    const ends = [leadEnd?.index, fourthText?.index].filter(
      (end): end is number => end !== undefined,
    )
    return ends.length > 0 ? Math.min(...ends) : -1
  }

  function transformDraftTree(draftRoot: Root): void {
    const previewEnd = draftPreviewEnd(draftRoot)
    if (previewEnd < 0) return

    const locked = draftRoot.children.slice(previewEnd)
    const lockedWrapper: Element = {
      type: "element",
      tagName: "div",
      properties: { className: ["draft-locked"] },
      children: locked as ElementContent[],
    }
    draftRoot.children = [...draftRoot.children.slice(0, previewEnd), lockedWrapper]
  }

  const isDraftPage =
    componentData.fileData.frontmatter?.draft === true ||
    componentData.fileData.frontmatter?.draft === "true"

  if (isDraftPage) {
    transformDraftTree(root)
  }

  const lang = componentData.fileData.frontmatter?.lang ?? cfg.locale?.split("-")[0] ?? "en"
  const isIconoplasmPage =
    slug.replace(/\/index(?:\.html)?$/, "") === "apps/iconoplasm" ||
    componentData.fileData.frontmatter?.title ===
      "Iconoplasm - Visual Mnemonics for Molecular Cell Biology"
  const direction = i18n(cfg.locale).direction ?? "ltr"
  // During local dev (--serve), the dev server serves from root without the
  // baseUrl subpath, so basePath must be empty to avoid broken links.
  const basePath =
    componentData.ctx.argv.serve || !cfg.baseUrl
      ? ""
      : new URL(`https://${cfg.baseUrl}`).pathname.replace(/\/$/, "")
  const wikiClass =
    typeof componentData.fileData.frontmatter?.class === "string"
      ? componentData.fileData.frontmatter.class.trim()
      : undefined
  const doc = (
    <html lang={lang} dir={direction}>
      <Head {...componentData} />
      <body
        data-slug={slug}
        data-basepath={basePath}
        data-page-draft={isDraftPage ? "true" : undefined}
        data-wiki-class={wikiClass || undefined}
      >
        {frame.css && <style dangerouslySetInnerHTML={{ __html: frame.css }} />}
        <div id="quartz-root" class="page" data-frame={frame.name}>
          <Body {...componentData}>
            {[
              frame.render({
                componentData,
                head: Head,
                header,
                beforeBody,
                pageBody: Content,
                afterBody,
                left,
                right,
                footer,
                sidebars: { left: sidebars?.left ?? "fit", right: sidebars?.right ?? "fit" },
              }),
            ]}
          </Body>
        </div>
      </body>
      {pageResources.js
        .filter((resource) => resource.loadTime === "afterDOMReady")
        .filter((resource) => !isIconoplasmPage || !isKatexJsResource(resource))
        .map((res) => JSResourceToScriptElement(res, true))}
    </html>
  )

  return "<!DOCTYPE html>\n" + render(doc)
}
