import { i18n } from "../i18n"
import { FullSlug, getFileExtension, joinSegments, pathToRoot } from "../util/path"
import {
  CSSResourceToStyleElement,
  isKatexCssResource,
  isKatexJsResource,
  JSResourceToScriptElement,
} from "../util/resources"
import { googleFontHref, googleFontSubsetHref } from "../util/theme"
import { QuartzComponent, QuartzComponentConstructor, QuartzComponentProps } from "./types"
import { unescapeHTML } from "../util/escape"
import { getPublicUrlForSlug, isNoIndexFile } from "../util/crawlability"
import { iconoplasmModulePreloads } from "../util/iconoplasmModuleGraph"
import { buildAiSearchJsonLd, serializeJsonLd } from "../util/aiSearchMetadata"
import iconoplasmFontContract from "../../shared/iconoplasm-card/font-contract.json"
import { ICONOPLASM_HOME_TITLE, iconoplasmPageTitle } from "../static/iconoplasm/page-title.js"

// Build-time cache buster - always include a fresh timestamp so production HTML
// points at the latest static assets even when environment-level cache vars linger.
const CACHE_BUST = `${Date.now()}-${
  (typeof process !== "undefined" && process.env?.CACHE_BUST) ||
  (typeof process !== "undefined" && process.env?.VERCEL_GIT_COMMIT_SHA) ||
  "build"
}`

const siteNetworkFontFaces = `
@font-face {
  font-family: "Crimson Pro";
  src: url("/static/fonts/CrimsonPro-VariableFont_wght.woff2") format("woff2");
  font-weight: 300 900;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Crimson Pro";
  src: url("/static/fonts/CrimsonPro-Italic-VariableFont_wght.woff2") format("woff2");
  font-weight: 300 900;
  font-style: italic;
  font-display: swap;
}`

// B-836: the label fonts used to ship as ~300 KB of base64 inside every
// Iconoplasm HTML response, so no page view could reuse them from cache and the
// gene-page boot fetched them twice. They are now ordinary cacheable files,
// preloaded from <head>; the reveal contract (body hidden until the faces are
// ready, capped at revealTimeoutMs) is unchanged, so first paint still never
// swaps fonts under the reader.
// B-1161: only faces a page draws before the reader scrolls hold the reveal.
// Crimson Pro italic (50 KB) appears on no gene page, yet a phone's first visit
// waited for it alongside the app; it is an ordinary swap face, fetched when a
// page first sets italic text.
const iconoplasmFontFaces = [
  ...iconoplasmFontContract.shellFonts.filter((font) => font.style !== "italic"),
  ...iconoplasmFontContract.fonts.map((font) => ({ ...font, style: "normal" })),
].map((font) => ({
  family: font.family,
  weight: String(font.weight),
  style: font.style,
  url: font.url,
}))
const iconoplasmLazyFontFaces = iconoplasmFontContract.shellFonts
  .filter((font) => font.style === "italic")
  .map(
    (font) => `@font-face {
  font-family: "${font.family}";
  src: url("${font.url}") format("woff2");
  font-weight: ${font.weight};
  font-style: ${font.style};
  font-display: swap;
}`,
  )
  .join("\n")

function renderIconoplasmFontBootstrap(): string {
  return `(() => {
  var root = document.documentElement
  root.classList.add("icono-fonts-loading")
  // A gene route stays hidden until the app has placed its final-geometry
  // skeleton, so the reader never sees the empty shell in between (B-836).
  if (location.pathname.indexOf("/gene/") === 0) {
    root.classList.add("icono-route-pending")
    // Safety cap only for an app that never boots; a slow network should still
    // go straight from blank to the final-geometry skeleton.
    window.setTimeout(function () { root.classList.remove("icono-route-pending") }, 6000)
  }
  var startedAt = window.performance && typeof window.performance.now === "function"
    ? window.performance.now()
    : Date.now()
  var settled = false
  var reveal = function (state) {
    var finishedAt = window.performance && typeof window.performance.now === "function"
      ? window.performance.now()
      : Date.now()
    root.classList.remove("icono-fonts-loading")
    root.setAttribute("data-icono-fonts", state)
    root.setAttribute("data-icono-fonts-duration-ms", String(Math.max(0, Math.round(finishedAt - startedAt))))
  }
  var timer = window.setTimeout(function () {
    if (settled) return
    settled = true
    reveal("fallback")
  }, ${iconoplasmFontContract.websiteDelivery.revealTimeoutMs})
  try {
    if (!("FontFace" in window) || !document.fonts || typeof document.fonts.add !== "function") {
      throw new Error("CSS Font Loading API unavailable")
    }
    var definitions = ${JSON.stringify(iconoplasmFontFaces)}
    var faces = definitions.map(function (definition) {
      return new FontFace(definition.family, 'url("' + definition.url + '") format("woff2")', {
        weight: definition.weight,
        style: definition.style,
      })
    })
    Promise.all(faces.map(function (face) { return face.load() })).then(function (loadedFaces) {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      loadedFaces.forEach(function (face) { document.fonts.add(face) })
      reveal("ready")
    }, function () {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      reveal("fallback")
    })
  } catch (_fontBootstrapError) {
    if (!settled) {
      settled = true
      window.clearTimeout(timer)
      reveal("fallback")
    }
  }
})()`
}

const iconoplasmFontBootstrap = renderIconoplasmFontBootstrap()

export default (() => {
  const Head: QuartzComponent = ({
    cfg,
    fileData,
    externalResources,
    ctx,
  }: QuartzComponentProps) => {
    const slugValue = typeof fileData.slug === "string" ? fileData.slug : undefined
    const normalizedSlug = slugValue?.replace(/\/index(?:\.html)?$/, "")
    // B-816: every Iconoplasm page (app and legal pages) unfurls as Iconoplasm.
    const isIconoplasmSite = normalizedSlug?.startsWith("apps/iconoplasm") === true
    const pageTitle = fileData.frontmatter?.title ?? i18n(cfg.locale).propertyDefaults.title
    // B-818: Iconoplasm pages take the one Iconoplasm title template; their
    // frontmatter names the page only.
    const title = isIconoplasmSite
      ? normalizedSlug === "apps/iconoplasm"
        ? ICONOPLASM_HOME_TITLE
        : iconoplasmPageTitle(pageTitle)
      : pageTitle + (cfg.pageTitleSuffix ?? "")
    const description =
      fileData.frontmatter?.socialDescription ??
      fileData.frontmatter?.description ??
      unescapeHTML(fileData.description?.trim() ?? i18n(cfg.locale).propertyDefaults.description)

    const { css, js, additionalHead } = externalResources
    const isIconoplasm =
      normalizedSlug === "apps/iconoplasm" ||
      fileData.frontmatter?.title === "Iconoplasm - Visual Mnemonics for Molecular Cell Biology"
    const isGeneguessr =
      normalizedSlug === "apps/geneguessr" || fileData.frontmatter?.title === "Geneguessr"
    const isSettings = normalizedSlug === "settings" || fileData.frontmatter?.title === "Settings"
    const usesIconoplasmLabelFonts =
      isIconoplasm || normalizedSlug === "settings" || fileData.frontmatter?.title === "Settings"
    const iconoplasmBootstrapScript = isIconoplasm
      ? `(() => {
  if (typeof window === "undefined" || window.__iconoplasmBootstrap) return
  if (window.history && "scrollRestoration" in window.history) {
    window.history.scrollRestoration = "manual"
  }
  var iconoplasmStartupPath = window.location && window.location.pathname ? window.location.pathname : "/"
  var iconoplasmNavigationEntries =
    window.performance && typeof window.performance.getEntriesByType === "function"
      ? window.performance.getEntriesByType("navigation")
      : []
  var iconoplasmIsBrowserHistoryTraversal = !!(
    iconoplasmNavigationEntries &&
    iconoplasmNavigationEntries[0] &&
    iconoplasmNavigationEntries[0].type === "back_forward"
  )
  if (
    (iconoplasmStartupPath === "/" || iconoplasmStartupPath === "") &&
    window.history &&
    !iconoplasmIsBrowserHistoryTraversal
  ) {
    var iconoplasmFreshState =
      window.history.state && typeof window.history.state === "object"
        ? Object.assign({}, window.history.state)
        : {}
    iconoplasmFreshState.iconoplasmHome = null
    window.history.replaceState(iconoplasmFreshState, "", window.location.href)
    try {
      window.scrollTo({ left: 0, top: 0, behavior: "instant" })
    } catch (_iconoFreshScrollError) {
      window.scrollTo(0, 0)
    }
    document.documentElement.scrollTop = 0
    if (document.body) document.body.scrollTop = 0
  }
  window.__iconoSiteOwnsSharedRuntime = true
  if (
    window.IconoplasmCardShared &&
    (!window.IconoplasmCardShared.__meta || window.IconoplasmCardShared.__meta.owner !== "site")
  ) {
    try {
      if (typeof window.IconoplasmCardShared.__dispose === "function") {
        window.IconoplasmCardShared.__dispose()
      }
    } catch (_iconoDisposeError) {}
    try {
      delete window.IconoplasmCardShared
    } catch (_iconoDeleteError) {
      window.IconoplasmCardShared = null
    }
  }
  var host = String(window.location.hostname || "").toLowerCase()
  var origin = window.location.origin
  if (
    host !== "iconoplasm.brinedew.bio" &&
    host !== "staging.brinedew.bio" &&
    host !== "geneguessr-api-staging.decap.workers.dev"
  ) {
    origin = "https://iconoplasm.brinedew.bio"
  }
  var bootstrap = {
    authPromise: null,
    authUsed: false,
    homeGalleryData: null,
    homeGalleryUsed: false,
    homeGalleryPromise: null,
    accountGalleryWindowData: null,
    accountGalleryWindowPromise: null,
    accountGalleryWindowUsed: false,
  }
  if ((iconoplasmStartupPath === "/" || iconoplasmStartupPath === "") && window.fetch) {
    bootstrap.accountGalleryWindowLimit = 4
    var hasSharedSessionPresence = String(document.cookie || "")
      .split(";")
      .some(function (segment) {
        return segment.trim() === "brinedew_session_present=1"
      })
    bootstrap.authPromise = hasSharedSessionPresence
      ? fetch(origin + "/api/auth/me", {
          credentials: "include", cache: "no-store", signal: AbortSignal.timeout(10000),
        })
          .then(function (response) {
            if (response.status === 401) return null
              if (!response.ok) throw new Error("Session verification unavailable")
            return response.json().catch(function () {
              return null
            })
          })
          .catch(function () {
            return null
          })
      : Promise.resolve(null)
    bootstrap.accountGalleryWindowPromise = bootstrap.authPromise
      .then(function (payload) {
        if (!payload || !payload.authenticated || !payload.user) return null
        return fetch(
          origin +
            "/api/iconoplasm/account-gallery-window?order=newest&limit=" +
            encodeURIComponent(String(bootstrap.accountGalleryWindowLimit || 48)) +
            "&view=image-only",
          {
            credentials: "include",
            cache: "no-store",
            headers: {
              "Cache-Control": "no-store",
            },
          },
        )
          .then(function (response) {
            if (!response.ok) return null
            return response.json().catch(function () {
              return null
            })
          })
          .then(function (data) {
            bootstrap.accountGalleryWindowData = data || null
            return data || null
          })
          .catch(function () {
            return null
          })
      })
      .catch(function () {
        return null
      })
  }
  window.__iconoplasmBootstrap = bootstrap
})()`
      : null
    const pageCss = isIconoplasm ? css.filter((resource) => !isKatexCssResource(resource)) : css
    const pageJs = isIconoplasm ? js.filter((resource) => !isKatexJsResource(resource)) : js

    const url = new URL(`https://${cfg.baseUrl ?? "example.com"}`)
    const path = url.pathname as FullSlug
    const baseDir = fileData.slug === "404" ? path : pathToRoot(fileData.slug!)

    // Url of current page
    const socialUrl =
      fileData.slug === "404"
        ? url.toString()
        : getPublicUrlForSlug(cfg.baseUrl ?? "example.com", fileData.slug!)
    const canonicalUrl =
      typeof fileData.frontmatter?.canonicalUrl === "string"
        ? fileData.frontmatter.canonicalUrl
        : socialUrl
    const robotsDirective = isNoIndexFile(fileData) ? "noindex,nofollow,noarchive" : "index,follow"
    const aiSearchJsonLd = !isNoIndexFile(fileData)
      ? serializeJsonLd(
          buildAiSearchJsonLd({
            baseUrl: cfg.baseUrl ?? "example.com",
            pageTitle: cfg.pageTitle,
            locale: cfg.locale,
            fileData,
          }),
        )
      : null

    const usesCustomOgImage = ctx.cfg.plugins.emitters.some((e) => e.name === "CustomOgImages")
    // B-816/B-833: Iconoplasm pages unfurl with one stable social card, not a
    // gene whose canonical portrait can change under the preview cache.
    const siteName = isIconoplasmSite ? "Iconoplasm" : cfg.pageTitle
    const ogImageDefaultPath = isIconoplasmSite
      ? "https://iconoplasm.brinedew.bio/static/iconoplasm/og/iconoplasm-social-2026-11-06.jpg"
      : `https://${cfg.baseUrl}/static/og-image.png?v=${CACHE_BUST}`
    const ogImageAlt = isIconoplasmSite
      ? "TP53, BRCA1 and INS drawn as Iconoplasm anthropomorphic gene characters on a cream lab-card background"
      : description
    const ogImageDefaultExtension = getFileExtension(ogImageDefaultPath)?.slice(1) ?? "png"
    const ogImageMimeType = ogImageDefaultExtension === "jpg" ? "jpeg" : ogImageDefaultExtension

    const coreStylesheet = css[0]?.content
    const coreScript = js.find(
      (r) => r.loadTime === "beforeDOMReady" && r.contentType === "external",
    )

    return (
      <head>
        <title>{title}</title>
        <meta charSet="utf-8" />
        {/* B-836: paint the theme background before any stylesheet arrives, so a
            document rewritten by the gene-page boot (or a slow CSS load) never
            flashes white. The theme attribute is set by the inline theme script. */}
        <style>{`html{background:${cfg.theme.colors.lightMode.light}}html[saved-theme=dark]{background:${cfg.theme.colors.darkMode.light}}`}</style>
        {coreStylesheet && <link rel="preload" href={coreStylesheet} as="style" />}
        {coreScript && coreScript.contentType === "external" && (
          <link rel="preload" href={coreScript.src} as="script" />
        )}
        {cfg.theme.cdnCaching && cfg.theme.fontOrigin === "googleFonts" && (
          <>
            <link rel="preconnect" href="https://fonts.googleapis.com" />
            <link rel="preconnect" href="https://fonts.gstatic.com" />
            <link rel="stylesheet" href={googleFontHref(cfg.theme)} />
            {cfg.theme.typography.title && (
              <link rel="stylesheet" href={googleFontSubsetHref(cfg.theme, cfg.pageTitle)} />
            )}
          </>
        )}
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />

        <meta property="og:site_name" content={siteName}></meta>
        <meta property="og:title" content={title} />
        <meta property="og:type" content="website" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={title} />
        <meta name="twitter:description" content={description} />
        <meta property="og:description" content={description} />
        <meta property="og:image:alt" content={ogImageAlt} />

        {!usesCustomOgImage && (
          <>
            <meta property="og:image" content={ogImageDefaultPath} />
            <meta property="og:image:url" content={ogImageDefaultPath} />
            <meta name="twitter:image" content={ogImageDefaultPath} />
            <meta property="og:image:type" content={`image/${ogImageMimeType}`} />
          </>
        )}

        {cfg.baseUrl && (
          <>
            <meta property="twitter:domain" content={cfg.baseUrl}></meta>
            <meta property="og:url" content={socialUrl}></meta>
            <meta property="twitter:url" content={socialUrl}></meta>
            <link rel="canonical" href={canonicalUrl} />
          </>
        )}

        <link rel="shortcut icon" href={joinSegments(baseDir, "favicon.ico")} />
        {isIconoplasm && (
          <>
            <link rel="preconnect" href="https://brinedew.bio" />
            <link rel="preconnect" href="https://img.brinedew.bio" />
          </>
        )}
        <link
          rel="icon"
          type="image/png"
          sizes="48x48"
          href={joinSegments(baseDir, "static/icon-48.png")}
        />
        <link
          rel="icon"
          type="image/png"
          sizes="192x192"
          href={joinSegments(baseDir, "static/icon.png")}
        />
        <link
          rel="apple-touch-icon"
          sizes="180x180"
          href={joinSegments(baseDir, "static/apple-touch-icon.png")}
        />
        <meta name="description" content={description} />
        <meta name="robots" content={robotsDirective} />
        {usesIconoplasmLabelFonts ? (
          <>
            {iconoplasmFontFaces.map((font) => (
              <link
                rel="preload"
                as="font"
                type="font/woff2"
                crossOrigin="anonymous"
                href={font.url}
              />
            ))}
            <style>{`html.icono-fonts-loading body, html.icono-route-pending body { visibility: hidden !important; }`}</style>
            {/* Preact escapes quotes in a text child, and a browser reads <style> as raw
                text, so `<style>{css}</style>` shipped `font-family: &quot;Crimson Pro&quot;`
                and the whole @font-face was dropped (B-1162). */}
            <style dangerouslySetInnerHTML={{ __html: iconoplasmLazyFontFaces }} />
            <script dangerouslySetInnerHTML={{ __html: iconoplasmFontBootstrap }} />
          </>
        ) : (
          <style>{siteNetworkFontFaces}</style>
        )}
        {isIconoplasm && (
          <style
            dangerouslySetInnerHTML={{
              __html: `
.icono-card--variant-lab-label,
.iconoplasm-tooltip--variant-lab-label {
  --icono-label-paper: color-mix(in srgb, var(--light, #f4ede5) 92%, #d4cab8 8%);
  --icono-label-paper-2: color-mix(in srgb, var(--light, #f4ede5) 88%, #d7cfbf 12%);
  --icono-label-ink: color-mix(in srgb, var(--dark, #20120b) 94%, #3b2a20 6%);
  --icono-label-muted: color-mix(in srgb, var(--icono-label-ink) 42%, transparent);
  --icono-label-rule: color-mix(in srgb, var(--icono-label-ink) 16%, transparent);
  --icono-label-rule-strong: color-mix(in srgb, var(--icono-label-ink) 26%, transparent);
  --icono-label-stamp: #a24834;
  --icono-label-pen: var(--accent, #1b7269);
  --icono-label-type: "IBM Plex Mono";
  --icono-label-hand: "Delicious Handrawn";
  --icono-label-portrait-fr: 29.1%;
  --icono-label-form-fr: 70.9%;
  --icono-label-header-title-fr: 56.2%;
  --icono-label-header-meta-fr: 29.8%;
  --icono-label-header-qc-fr: 14%;
  --icono-label-row-label-fr: clamp(3.15rem, 9.2%, 7rem);
  --icono-label-row-body-fr: minmax(0, 1fr);
  --icono-label-band-category-fr: 50%;
  --icono-label-band-noted-fr: 21%;
  --icono-label-band-mass-fr: 29%;
  --icono-label-footer-main-fr: 54.568528%;
  --icono-label-footer-side-fr: 45.431472%;
  --icono-label-specimen-metric-col: calc(110 / 1220 * 100cqw);
  --icono-label-specimen-value-col: calc(52 / 1220 * 100cqw);
  --icono-label-specimen-column-gap: calc(8 / 1220 * 100cqw);
  --icono-label-specimen-row-gap: calc(3 / 1220 * 100cqw);
  --icono-label-hand-size: calc(36 / 1220 * 100cqw);
  font-family: var(--icono-label-type), monospace;
}
.icono-gene-lead-card.icono-card--variant-lab-label.icono-card--brick,
.icono-gene-lead--static-shell .icono-gene-lead-card {
  width: min(100%, 800px);
  container-type: inline-size;
  inline-size: min(100%, 1220px);
  max-inline-size: 100%;
  aspect-ratio: 1220 / 634;
  display: grid;
  grid-template-columns: var(--icono-label-portrait-fr) var(--icono-label-form-fr);
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--icono-label-rule-strong) 92%, transparent);
  border-radius: 0;
  background: var(--icono-label-paper);
  color: var(--icono-label-ink);
  overflow: hidden;
  box-shadow: 0 10px 24px rgba(53, 38, 27, 0.1);
}
.icono-gene-lead-card.icono-card--variant-lab-label.icono-card--brick .iconoplasm-tooltip-portrait,
.icono-gene-lead-card.icono-card--variant-lab-label.icono-card--brick .iconoplasm-tooltip-body,
.icono-gene-lead--static-shell .iconoplasm-tooltip-portrait,
.icono-gene-lead--static-shell .iconoplasm-tooltip-body {
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
}
body[data-slug^="apps/iconoplasm"] #iconoplasm-root {
  /* Critical-path twin of the styles.css root rule: keep a definite border-box
     width so the auto horizontal margins inside the column-flex article cannot
     shrink-wrap the root around slim content (see styles.css #iconoplasm-root). */
  width: 100%;
  box-sizing: border-box;
  max-width: 1180px;
  margin: 0 auto;
  padding: 0 1rem 2rem;
}
.icono-gene-lead,
.icono-gene-lead--static-shell {
  width: min(100%, 800px);
  margin: 0 auto 1.75rem;
}
.icono-gene-lead--static-shell .iconoplasm-tooltip-portrait {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: calc(12 / 1220 * 100cqw);
  padding: calc(18 / 1220 * 100cqw) calc(18 / 1220 * 100cqw) calc(16 / 1220 * 100cqw);
  background: linear-gradient(
    180deg,
    var(--icono-label-paper-2) 0%,
    color-mix(in srgb, var(--icono-label-paper-2) 94%, #c8bcaa 6%) 100%
  );
}
.icono-gene-lead--static-shell .iconoplasm-tooltip-body {
  padding: 0;
  border-left: 1px solid var(--icono-label-rule);
  background: var(--icono-label-paper);
  color: var(--icono-label-ink);
}
.icono-gene-lead--static-shell .iconoplasm-tooltip-portrait-status,
.icono-gene-lead--static-shell .icono-label-caption,
.icono-gene-lead--static-shell .icono-label-row-label,
.icono-gene-lead--static-shell .icono-label-footer-line {
  font-family: "IBM Plex Mono";
}
.icono-gene-lead--static-shell .icono-label-symbol {
  font-family: "League Spartan", "Bahnschrift", "Arial Narrow", sans-serif;
  font-size: calc(60 / 1220 * 100cqw);
  line-height: 0.9;
  font-weight: 800;
  letter-spacing: -0.05em;
}
.icono-gene-lead--static-shell .icono-label-name,
.icono-gene-lead--static-shell .icono-label-serial,
.icono-gene-lead--static-shell .icono-label-family,
.icono-gene-lead--static-shell .icono-label-option-copy,
.icono-gene-lead--static-shell .icono-label-typed-value,
.icono-gene-lead--static-shell .icono-label-specimen-metric-value {
  font-family: "Special Elite";
}
.icono-gene-lead--static-shell .icono-label-specimen-note,
.icono-gene-lead--static-shell .icono-label-specimen-hand-analysis,
.icono-gene-lead--static-shell .icono-label-hand-note,
.icono-gene-lead--static-shell .icono-label-qc-note {
  font-family: "Delicious Handrawn";
}
.icono-gene-lead--static-shell .icono-label-sheet-body {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: 29.97% 10.09% 43.85% 8.2% 7.89%;
}
@media (max-width: 720px) {
  .icono-gene-lead-card.icono-card--variant-lab-label.icono-card--brick,
  .icono-gene-lead--static-shell .icono-gene-lead-card {
    width: min(100%, 390px);
    grid-template-columns: 1fr;
  }
}
@media (min-width: 407px) and (max-width: 720px) {
  .icono-gene-lead-card.icono-card--variant-lab-label.icono-card--brick .iconoplasm-tooltip-portrait,
  .icono-gene-lead-card.icono-card--variant-lab-label.icono-card--brick .iconoplasm-tooltip-body,
  .icono-gene-lead--static-shell .iconoplasm-tooltip-portrait,
  .icono-gene-lead--static-shell .iconoplasm-tooltip-body {
    height: auto;
  }
}
`,
            }}
          />
        )}
        {aiSearchJsonLd && (
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: aiSearchJsonLd }} />
        )}

        {/* Early theme attribute to avoid flash: apply saved theme before CSS */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var c=function(n){var s=document.cookie||'';var p=s.split(/;\\s*/);for(var i=0;i<p.length;i++){var x=p[i];var k=x.indexOf('=');if(k<0)continue;if(x.slice(0,k)===n)return decodeURIComponent(x.slice(k+1))}return''};var t=c('brinedew_theme')||localStorage.getItem('theme');var h=(location.hostname||'').toLowerCase();var ip=h==='iconoplasm.brinedew.bio'||h==='localhost'||h==='127.0.0.1'?document.querySelector('meta[name="twitter:domain"][content="iconoplasm.brinedew.bio"]'):null;var e=t||(ip?'light':(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'));document.documentElement.setAttribute('data-theme',e);document.documentElement.setAttribute('saved-theme',e);var r=c('brinedew_reader_mode')||(localStorage.getItem('readerMode')==='on'?'on':'off');document.documentElement.setAttribute('reader-mode',r==='on'?'on':'off')}catch(e){}`,
          }}
        />

        {/* Load Quartz CSS first */}
        {pageCss.map((resource) => CSSResourceToStyleElement(resource, true))}

        {/* Preload critical assets to reduce flash (fonts, logo mask). GeneGuessr
            renders neither Crimson Pro nor the logo mask at load (B-858). */}
        {!isIconoplasm && !isGeneguessr && (
          <link
            rel="preload"
            as="font"
            type="font/woff2"
            href="/static/fonts/CrimsonPro-VariableFont_wght.woff2"
            crossOrigin="anonymous"
          />
        )}
        {!isIconoplasm && (
          <link
            rel="preload"
            as="font"
            type="font/woff2"
            href="/static/fonts/xenon/MonaspaceXenon-Var.woff2"
            crossOrigin="anonymous"
          />
        )}
        {!isIconoplasm && !isGeneguessr && (
          <link
            rel="preload"
            as="image"
            href="/static/logo-mask.png"
            fetchpriority="high"
            crossOrigin="anonymous"
          />
        )}

        {/* Custom CSS last. Use the build cache key; a hand-bumped version left
            browsers running old sidebar CSS after the request inbox shipped. */}
        <link href={`/static/custom.css?v=${CACHE_BUST}`} rel="stylesheet" type="text/css" />
        {!slugValue?.startsWith("apps/") && (
          <>
            <link
              href={`/static/intro-maps/embed.css?v=${CACHE_BUST}`}
              rel="stylesheet"
              type="text/css"
            />
            <script defer src={`/static/intro-maps/embed.js?v=${CACHE_BUST}`}></script>
          </>
        )}
        {iconoplasmBootstrapScript && (
          <script dangerouslySetInnerHTML={{ __html: iconoplasmBootstrapScript }} />
        )}

        {/* Fix logo link to always point to main site (page-title plugin uses relative paths) */}
        <script
          dangerouslySetInnerHTML={{
            __html: `document.addEventListener('DOMContentLoaded',function(){var l=document.querySelector('h2.page-title a');if(l)l.href='https://brinedew.bio'})`,
          }}
        />

        {/* Account chrome lives only on apps (GeneGuessr / Iconoplasm) and
            Settings, each of which mounts its own sidebar stack. Essay/wiki
            reading pages must not load Guest/Discord Login chrome (B-693). */}

        {/* Conditional app assets - computed outside JSX for SSR reliability */}
        {(() => {
          if (!slugValue) {
            return null
          }

          const root = pathToRoot(slugValue as FullSlug)
          if (!isGeneguessr && !isIconoplasm && !isSettings) {
            return null
          }

          return (
            <>
              {isGeneguessr && (
                <>
                  <link
                    rel="stylesheet"
                    href={joinSegments(root, "static", `geneguessr/styles.css?v=${CACHE_BUST}`)}
                  />
                  <script
                    defer
                    src={joinSegments(root, "static", `geneguessr/credits.js?v=${CACHE_BUST}`)}
                  ></script>
                  <script
                    src={joinSegments(root, "static", `geneguessr/tutorial.js?v=${CACHE_BUST}`)}
                  ></script>
                  <script
                    defer
                    src={joinSegments(
                      root,
                      "static",
                      `geneguessr/molstar-shared.js?v=${CACHE_BUST}`,
                    )}
                  ></script>
                  <script>{`document.addEventListener('DOMContentLoaded',function(){var s=document.createElement('script');s.type='module';s.src='${joinSegments(root, "static", `geneguessr/app.js?v=${CACHE_BUST}`)}';document.body.appendChild(s)})`}</script>
                </>
              )}
              {isIconoplasm && (
                <>
                  <link
                    rel="stylesheet"
                    href={joinSegments(
                      root,
                      "static",
                      `iconoplasm/generated/shared-card-vote.css?v=${CACHE_BUST}`,
                    )}
                  />
                  <link
                    rel="stylesheet"
                    href={joinSegments(
                      root,
                      "static",
                      `iconoplasm/generated/shared-card-label.css?v=${CACHE_BUST}`,
                    )}
                  />
                  <script
                    defer
                    src={joinSegments(
                      root,
                      "static",
                      `iconoplasm/generated/rough.js?v=${CACHE_BUST}`,
                    )}
                  ></script>
                  <script
                    defer
                    src={joinSegments(
                      root,
                      "static",
                      `iconoplasm/generated/shared-card-runtime.js?v=${CACHE_BUST}`,
                    )}
                  ></script>
                  <link
                    rel="stylesheet"
                    media="print"
                    href={joinSegments(
                      root,
                      "static",
                      `iconoplasm/vendor/shoelace/cdn/themes/light.css?v=${CACHE_BUST}`,
                    )}
                    data-icono-async-style="true"
                  />
                  <noscript>
                    <link
                      rel="stylesheet"
                      href={joinSegments(
                        root,
                        "static",
                        `iconoplasm/vendor/shoelace/cdn/themes/light.css?v=${CACHE_BUST}`,
                      )}
                    />
                  </noscript>
                  <link
                    rel="stylesheet"
                    href={joinSegments(root, "static", `iconoplasm/styles.css?v=${CACHE_BUST}`)}
                  />
                  <script
                    dangerouslySetInnerHTML={{
                      __html: `document.querySelectorAll('link[data-icono-async-style]').forEach(function(l){function a(){l.media='all';l.removeAttribute('data-icono-async-style')}if(l.sheet){a()}else{l.addEventListener('load',a,{once:true})}})`,
                    }}
                  />
                  <link
                    rel="modulepreload"
                    href={joinSegments(root, "static", `iconoplasm/app.js?v=${CACHE_BUST}`)}
                  />
                  {iconoplasmModulePreloads().map((module) => (
                    <link rel="modulepreload" href={joinSegments(root, "static", module)} />
                  ))}
                  {/* The edge bundle names every script by its hash
                  (scripts/lib/iconoplasm-hashed-modules.mjs), so a script this
                  page needs can be missing, never stale: the page was opened
                  before a release removed it, or the release hasn't reached
                  this reader's edge yet. Then the page reloads by itself, once a
                  minute at most. A miss answers 404 under the year-long cache
                  rule, so each failed script is fetched again past the browser
                  cache first; browsers that don't report a response's status
                  fetch every script the page loaded. */}
                  <script
                    dangerouslySetInnerHTML={{
                      __html: `window.__iconoplasmReloadForRelease=function(reason){var failed="",guard="iconoplasm-release-reload";if(reason&&typeof reason==="object"){var m=String(reason.message||"");if(!/dynamically imported module|Importing a module script failed/i.test(m))return false;failed=(m.match(/https?:\\/\\/\\S+/)||[""])[0]}else failed=String(reason||"");try{if(Date.now()-Number(sessionStorage.getItem(guard)||0)<60000)return false;sessionStorage.setItem(guard,String(Date.now()))}catch(e){return false}var urls=failed?[failed]:[];try{performance.getEntriesByType("resource").forEach(function(e){if(e.name.indexOf(location.origin+"/static/")===0&&/\\.(?:js|css|mjs)(?:[?#]|$)/.test(e.name)&&!(e.responseStatus>=200&&e.responseStatus<400))urls.push(e.name)})}catch(e){}Promise.all(urls.map(function(u){return fetch(u,{cache:"reload"}).catch(function(){})})).then(function(){location.reload()});return true}`,
                    }}
                  />
                  <script>{`document.addEventListener('DOMContentLoaded',function(){var s=document.createElement('script');s.type='module';s.onerror=function(){window.__iconoplasmReloadForRelease(s.src)};s.src='${joinSegments(root, "static", `iconoplasm/app.js?v=${CACHE_BUST}`)}';document.body.appendChild(s)})`}</script>
                  <script>{`var ss=document.createElement('script');ss.type='module';ss.setAttribute('data-shoelace','/static/iconoplasm/vendor/shoelace/cdn');ss.src='${joinSegments(root, "static", `iconoplasm/vendor/shoelace/cdn/shoelace-autoloader.js?v=${CACHE_BUST}`)}';document.addEventListener('DOMContentLoaded',function(){document.body.appendChild(ss)})`}</script>
                </>
              )}
              {isSettings && (
                <>
                  <link
                    rel="stylesheet"
                    href={joinSegments(root, "static", `site-settings/styles.css?v=${CACHE_BUST}`)}
                  />
                  <script>{`document.addEventListener('DOMContentLoaded',function(){var s=document.createElement('script');s.type='module';s.src='${joinSegments(root, "static", `site-settings/app.js?v=${CACHE_BUST}`)}';document.body.appendChild(s)})`}</script>
                </>
              )}
            </>
          )
        })()}

        {/* Performance optimizations. Iconoplasm pages live on their own host,
            where the blog index is another site. */}
        {!isIconoplasmSite && <link rel="prefetch" href="/posts" as="document" />}
        {pageJs
          .filter((resource) => resource.loadTime === "beforeDOMReady")
          .map((res) => JSResourceToScriptElement(res, true))}
        <script
          dangerouslySetInnerHTML={{
            __html: `(() => {
  // B-1147: cookieless Cloudflare Web Analytics on every visit, so a busy day
  // is counted in full; it stores nothing on the device. Until 2026-10-22
  // visitors from the EU, EEA and UK saw a consent prompt first (B-834, B-883)
  // and were counted only after "Allow", which hid most of them. A visitor who
  // already answered "No thanks" keeps that answer.
  const BEACON_TOKEN = "381c356e1ba64a2bbd4924e73d532992"
  const hosts = new Set(["brinedew.bio", "www.brinedew.bio", "iconoplasm.brinedew.bio", "geneguessr.brinedew.bio"])
  if (!hosts.has(String(location.hostname || "").toLowerCase())) return
  if ((document.cookie || "").split(";").some((c) => c.trim() === "brinedew_analytics_consent=declined")) return
  if (document.querySelector("script[data-cf-beacon]")) return
  const script = document.createElement("script")
  script.defer = true
  script.src = "https://static.cloudflareinsights.com/beacon.min.js"
  script.setAttribute("data-cf-beacon", JSON.stringify({ token: BEACON_TOKEN, spa: true }))
  document.head.appendChild(script)
})()`,
          }}
        />
        {additionalHead.map((resource) => {
          if (typeof resource === "function") {
            return resource(fileData)
          } else {
            return resource
          }
        })}
      </head>
    )
  }

  return Head
}) satisfies QuartzComponentConstructor
