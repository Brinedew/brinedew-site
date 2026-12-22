// Imports pristine Gemini Canvas Grand Map HTML exports into brinedew.bio:
//   - strips CSP-blocked cdn.tailwindcss.com, inline tailwind.config, and Google Fonts
//   - links shared /static/intro-maps/{tailwind.css,host.css,runtime.js}
//   - binds canonical Iconoplasm `small.webp` portraits from https://img.brinedew.bio
//   - renders crisp bare Gemini-style HGNC subscripts beneath portraits on older maps
//   - emits clean static SVG snapshots to content/Attachments/intro-<slug>-map-v<N>.svg
//   - writes quartz/static/intro-maps/manifest.json and recompiles tailwind.css
//
// Usage: node ./scripts/import-intro-maps.mjs [--source <dir>] [--skip-tailwind]
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import vm from "node:vm"
import { ICONOPLASM_CDN_ORIGIN, fetchPublishedSmallPortraits } from "./sync-intro-map-portraits.mjs"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const ATT_DIR = path.join(ROOT, "content", "Attachments")
const STATIC_DIR = path.join(ROOT, "quartz", "static", "intro-maps")
const DEFAULT_SOURCE = "D:/Coding/.playwright-mcp/workspace/gemini-intro-assets"

function parseArgs(argv) {
  let sourceDir = DEFAULT_SOURCE
  let skipTailwind = false
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--source" && argv[i + 1]) {
      sourceDir = path.resolve(argv[++i])
    } else if (argv[i] === "--skip-tailwind") {
      skipTailwind = true
    }
  }
  return { sourceDir, skipTailwind }
}

function fixMojibake(s) {
  if (/(?:Â·|â€”|â€“|â†’|âŠ£|â‘|Ã|â€)/.test(s)) {
    const pairs = [
      ["Â·", "·"],
      ["â€”", "—"],
      ["â€“", "–"],
      ["â†’", "→"],
      ["âŠ£", "⊣"],
      ["â€¢", "•"],
      ["â€˜", "‘"],
      ["â€™", "’"],
      ["â€œ", "“"],
      ["â€\x9d", "”"],
      ["â‘ ", "①"],
      ["â‘¡", "②"],
      ["â‘¢", "③"],
      ["â‘£", "④"],
      ["â‘¤", "⑤"],
      ["â‘¥", "⑥"],
      ["â‘¦", "⑦"],
      ["â‘§", "⑧"],
      ["â‘¨", "⑨"],
      ["â‘©", "⑩"],
      ["Ã—", "×"],
    ]
    for (const [bad, good] of pairs) s = s.split(bad).join(good)
  }
  return s
}

function selectPristineMaps(sourceRoot) {
  const best = new Map()
  function scanDir(dir, pwOverride) {
    if (!fs.existsSync(dir)) return
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith(".html")) continue
      const full = path.join(dir, f)
      const h = fs.readFileSync(full, "utf8")
      if (!h.trim().toLowerCase().endsWith("</html>")) continue
      const tm = h.match(/<title>(.*?)<\/title>/is)
      if (!tm) continue
      const title = fixMojibake(tm[1].replace(/&amp;/g, "&").trim())
      const vmMatch =
        title.match(/\bGrand\s*Map\s*V(\d+)\b/i) ||
        title.match(/\bChapter\s+(\d+)\b/i) ||
        f.match(/clean-v(\d+)\.html$/i)
      if (!vmMatch) continue
      const ver = Number(vmMatch[1])
      const pw = pwOverride || path.basename(dir)
      const key = `${pw}:v${ver}`
      const isClean = f.startsWith("clean-")
      const prev = best.get(key)
      if (
        !prev ||
        (isClean && !prev.isClean) ||
        (isClean === prev.isClean && h.length > prev.len)
      ) {
        best.set(key, { pw, ver, full, title, len: h.length, isClean, html: h })
      }
    }
  }
  for (const entry of fs.readdirSync(sourceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const name = entry.name
    if (name === "g1s-part1" || name === "g1s-part2") {
      scanDir(path.join(sourceRoot, name), "g1s")
    } else if (!name.startsWith("recovered")) {
      scanDir(path.join(sourceRoot, name), name)
    }
  }
  return best
}

function applyVisualFixes(pw, ver, html) {
  let out = html
  // Strip invalid SVG attributes (`height="auto"` / `width="auto"` on <svg>)
  out = out.replace(/(<svg\b[^>]*?)\s+(?:width|height)=["']auto["']/gi, "$1")
  out = out.replace(/(<svg\b[^>]*?)\s+(?:width|height)=["']auto["']/gi, "$1")

  // wnt V6: center NICHE RECEPTOR / RECEPTOR CLEARANCE cleanly clear of the x=176 seam
  if (pw === "wnt" && ver === 6) {
    out = out.replace(
      /<text x="56" y="231" font-size="8\.5" font-weight="700" fill="#1b5951" text-anchor="start" letter-spacing="0\.6" opacity="0\.74">\s*NICHE RECEPTOR\s*<\/text>/,
      `<text x="112" y="231" font-size="7.8" font-weight="700" fill="#1b5951" text-anchor="middle" letter-spacing="0.35" opacity="0.78">\n            NICHE RECEPTOR\n          </text>`,
    )
    out = out.replace(
      /<text x="290" y="231" font-size="8\.5" font-weight="700" fill="#7a2929" text-anchor="end" letter-spacing="0\.55" opacity="0\.74">\s*RECEPTOR CLEARANCE\s*<\/text>/,
      `<text x="237" y="231" font-size="7.8" font-weight="700" fill="#7a2929" text-anchor="middle" letter-spacing="0.3" opacity="0.78">\n            RECEPTOR CLEARANCE\n          </text>`,
    )
  }

  // hedgehog V5/V7: move/halo Sterol pump clear of vertical SHH<->PTCH1 arrows
  if (pw === "hedgehog" && (ver === 5 || ver === 7)) {
    out = out.replace(
      /<text\s+x="874"\s+y="234"\s+text-anchor="middle"\s+font-size="11"\s+font-weight="700"\s+fill="#be3a2b"\s+opacity="0\.7">Sterol pump<\/text>/,
      `<text x="942" y="234" text-anchor="end" font-size="11" font-weight="700" fill="#be3a2b" opacity="0.82" paint-order="stroke" stroke="#fdf1ef" stroke-width="3.5" stroke-linejoin="round">Sterol pump</text>`,
    )
    out = out.replace(/(<text\b[^>]*>)Sterol pump(<\/text>)/, (m, open, close) =>
      open.includes("paint-order")
        ? m
        : `${open.slice(0, -1)} paint-order="stroke" stroke="#fdf1ef" stroke-width="3.5" stroke-linejoin="round">Sterol pump${close}`,
    )
  }

  // nuclear-envelope V6: separate NUCLEAR ENVELOPE compartment label from Lineage dock
  if (pw === "nuclear-envelope" && ver === 6) {
    out = out.replace(
      /<text x="28" y="254" font-size="10\.5" font-weight="700" letter-spacing="1" fill="#527976">NUCLEAR ENVELOPE<\/text>/,
      `<text x="28" y="229" font-size="10.5" font-weight="700" letter-spacing="1" fill="#527976">NUCLEAR ENVELOPE</text>`,
    )
    out = out.replace(
      /<text x="160" y="254" text-anchor="end" font-size="11\.5" font-weight="700" fill="#134e4a" opacity="0\.62">Lineage dock<\/text>/,
      `<text x="93" y="254" text-anchor="middle" font-size="11.5" font-weight="700" fill="#134e4a" opacity="0.72">Lineage dock</text>`,
    )
  }

  return out
}

function getLargestSvg(html) {
  const matches = [...html.matchAll(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi)]
  if (!matches.length) return null
  matches.sort((a, b) => b[0].length - a[0].length)
  return matches[0][0]
}

function rewriteInteractiveHtml(pw, ver, rawHtml, portraitByGene) {
  let html = applyVisualFixes(pw, ver, fixMojibake(rawHtml))

  html = html.replace(
    /<script[^>]*src=["']https:\/\/cdn\.tailwindcss\.com["'][^>]*><\/script>\s*/gi,
    "",
  )
  html = html.replace(/<script>\s*tailwind\.config\s*=\s*\{[\s\S]*?\};\s*<\/script>\s*/gi, "")
  html = html.replace(
    /<link[^>]*href=["']https:\/\/fonts\.google(?:apis)?\.com[^"']*["'][^>]*>\s*/gi,
    "",
  )
  html = html.replace(/<link[^>]*href=["']https:\/\/fonts\.gstatic\.com[^"']*["'][^>]*>\s*/gi, "")

  // Link shared self-hosted Tailwind CSS right after <title> (before map inline <style>)
  const twLink = '  <link rel="stylesheet" href="/static/intro-maps/tailwind.css" />\n'
  if (/<\/title>/i.test(html)) {
    html = html.replace(/<\/title>\s*/i, (m) => m + twLink)
  } else if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (m) => m + "\n" + twLink)
  }

  // Link shared host overrides stylesheet right before </head>
  html = html.replace(
    /<\/head>/i,
    '  <link rel="stylesheet" href="/static/intro-maps/host.css?v=5" />\n</head>',
  )

  const hasNativeSubscripts = /class="[^"]*portrait-view[^"]*"/i.test(html)

  if (hasNativeSubscripts) {
    const usedGenes = {}
    html = html.replace(
      /(<g\b[^>]*class="[^"]*map-node[^"]*"[^>]*data-gene="([A-Z0-9-]+)"[^>]*>[\s\S]*?)(<image\b[^>]*>)/gi,
      (m, before, gene, imgTag) => {
        const g = gene.toUpperCase()
        if (/\bdata-gene=/.test(imgTag)) return m
        return before + imgTag.replace(/^<image\b/i, `<image data-gene="${g}"`)
      },
    )
    html = html.replace(/<image\b[^>]*>/gis, (tag) => {
      const gm = tag.match(/\bdata-gene="([A-Z0-9-]+)"/i)
      if (!gm) return tag
      const g = gm[1].toUpperCase()
      const cdnUrl = portraitByGene.get(g)
      if (!cdnUrl) {
        throw new Error(`Gene ${g} not published on ${ICONOPLASM_CDN_ORIGIN} (${pw}:v${ver})`)
      }
      usedGenes[g] = cdnUrl
      let updated = tag.replace(/\s+(?:xlink:)?href="[^"]*"/gi, "")
      updated = updated.replace(/(\s*\/?>)$/, ` href="${cdnUrl}" xlink:href="${cdnUrl}"$1`)
      return updated
    })
    html = html.replace(
      /\/\/\s*1\.[^\n]*[\s\S]*?(?=\/\/\s*2\.\s*Global Header Toggles)/,
      `// 1. Canonical Iconoplasm Portraits (img.brinedew.bio small.webp — pre-bound in markup)\n      const ICON_FALLBACK = ${JSON.stringify(usedGenes)};\n      svg.querySelectorAll("image[data-gene]").forEach((el) => {\n        const g = (el.getAttribute("data-gene") || "").toUpperCase();\n        const url = ICON_FALLBACK[g];\n        if (url && !el.getAttribute("href")) {\n          el.setAttribute("href", url);\n          el.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", url);\n        }\n        el.addEventListener("error", () => {\n          const parentNode = el.closest(".map-node");\n          if (parentNode) parentNode.classList.add("img-fallback");\n        });\n      });\n\n      `,
    )
  } else {
    html = html.replace(/<image\b[^>]*(?:\/>|><\/image>)/gis, (tag) => {
      const gm = tag.match(
        /https:\/\/raw\.githubusercontent\.com\/Brinedew\/iconoplasm-(?:blots\/main\/blot|icons\/main\/portrait)\/[A-Z]\/([A-Z0-9-]+)\.webp/i,
      )
      if (!gm) return tag
      const gene = gm[1].toUpperCase()
      const cdnUrl = portraitByGene.get(gene)
      if (!cdnUrl) {
        throw new Error(`Gene ${gene} not published on ${ICONOPLASM_CDN_ORIGIN} (${pw}:v${ver})`)
      }
      let updated = tag.replace(
        /https:\/\/raw\.githubusercontent\.com\/Brinedew\/iconoplasm-(?:blots\/main\/blot|icons\/main\/portrait)\/[A-Z]\/[A-Z0-9-]+\.webp/gi,
        cdnUrl,
      )
      if (!/\bdata-gene=/.test(updated)) {
        updated = updated.replace(/^<image\b/i, `<image data-gene="${gene}"`)
      }

      const xm = updated.match(/\bx="([^"]+)"/)
      const ym = updated.match(/\by="([^"]+)"/)
      const wm = updated.match(/\bwidth="([^"]+)"/)
      const hm = updated.match(/\bheight="([^"]+)"/)
      if (xm && ym && wm && hm) {
        const x = parseFloat(xm[1])
        const y = parseFloat(ym[1])
        const w = parseFloat(wm[1])
        const h = parseFloat(hm[1])
        const subReserve = h >= 110 ? 17 : 15
        const newH = Math.max(36, h - subReserve)
        const newW = w * (newH / h)
        const newX = x + (w - newW) / 2
        const cx = x + w / 2
        const textY = y + h - 2
        const fontSize = Math.min(12.2, Math.max(9.8, (w + 8) / Math.max(gene.length * 0.66, 5.2)))

        updated = updated
          .replace(/\bx="[^"]+"/, `x="${newX.toFixed(1)}"`)
          .replace(/\by="[^"]+"/, `y="${y.toFixed(1)}"`)
          .replace(/\bwidth="[^"]+"/, `width="${newW.toFixed(1)}"`)
          .replace(/\bheight="[^"]+"/, `height="${newH.toFixed(1)}"`)

        const subText = `<text class="intro-hgnc-sub" x="${cx.toFixed(1)}" y="${textY.toFixed(1)}" text-anchor="middle" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="${fontSize.toFixed(1)}" font-weight="800" fill="#0f172a" letter-spacing="0.02em" pointer-events="none">${gene}</text>`
        return `${updated}\n            ${subText}`
      }
      return updated
    })
  }

  // Reference shared runtime once before </body>
  html = html.replace(
    /<\/body>/i,
    '  <script defer src="/static/intro-maps/runtime.js?v=5"></script>\n</body>',
  )

  const leftover = (html.match(/https?:\/\/[^"'\s<>`)]+/g) || []).filter(
    (u) =>
      !u.startsWith("http://www.w3.org/") &&
      !u.startsWith(`${ICONOPLASM_CDN_ORIGIN}/portraits/v1/`),
  )
  if (leftover.length) {
    throw new Error(`Leftover external URLs in ${pw}:v${ver}: ${leftover.join(", ")}`)
  }

  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const code = m[1].trim()
    if (!code) continue
    new vm.Script(code, { filename: `${pw}/map-v${ver}.html` })
  }

  return html
}

function makeStaticSvg(pw, ver, rawHtml) {
  const fixedHtml = applyVisualFixes(pw, ver, fixMojibake(rawHtml))
  let svg = getLargestSvg(fixedHtml)
  if (!svg) throw new Error(`No <svg> in ${pw}:v${ver}`)

  if (!/xmlns=/.test(svg.slice(0, 220))) {
    svg = svg.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ')
  }
  if (/xlink:/.test(svg) && !/xmlns:xlink=/.test(svg.slice(0, 280))) {
    svg = svg.replace("<svg ", '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ')
  }

  const vb = svg.match(/viewBox="([^"]+)"/i)
  let wAttr = 1100
  let hAttr = 700
  if (vb) {
    const parts = vb[1].trim().split(/\s+/).map(Number)
    if (parts.length === 4) {
      wAttr = parts[2]
      hAttr = parts[3]
      if (
        !/<rect[^>]*x="0"[^>]*y="0"[^>]*fill="#(?:fff|ffffff|fbfaf7|f8fafc|faf8f4|f4f6f9)/i.test(
          svg.slice(0, 700),
        )
      ) {
        svg = svg.replace(
          /(<svg\b[^>]*>)/i,
          `$1\n  <rect x="${parts[0]}" y="${parts[1]}" width="${parts[2]}" height="${parts[3]}" fill="#ffffff"/>`,
        )
      }
    }
  }

  svg = svg.replace(/\s*[•·|—–-]\s*Hover any[^<\n]*/gi, "")
  svg = svg.replace(/\s*[•·|—–-]\s*Click any[^<\n]*/gi, "")
  svg = svg.replace(/Hover any icon or (?:wire|arrow) to trace/gi, "")

  if (/class="[^"]*portrait-view[^"]*"/i.test(svg) && /class="[^"]*hgnc-view[^"]*"/i.test(svg)) {
    svg = svg.replace(/<g[^>]*class="[^"]*portrait-view[^"]*"[^>]*>[\s\S]*?<\/g>/gi, "")
    svg = svg.replace(/class="([^"]*hgnc-view[^"]*)"/gi, 'class="$1" style="display:block"')
    return { svg, width: wAttr, height: hAttr }
  }

  svg = svg.replace(/<g[^>]*class="[^"]*(?:hgnc-box|icon-fallback)[^"]*"[^>]*>[\s\S]*?<\/g>/gi, "")

  svg = svg.replace(/<image\b[^>]*(?:\/>|><\/image>)/gis, (tag) => {
    const xm = tag.match(/\bx="([^"]+)"/)
    const ym = tag.match(/\by="([^"]+)"/)
    const wm = tag.match(/\bwidth="([^"]+)"/)
    const hm = tag.match(/\bheight="([^"]+)"/)
    const hrefm = tag.match(/(?:xlink:)?href="([^"]+)"/)
    let gene = null
    if (hrefm) {
      const gm = hrefm[1].match(/\/([A-Z0-9-]+)\.webp/i)
      if (gm) gene = gm[1].toUpperCase()
    }
    if (!gene) {
      const gm2 = tag.match(/data-(?:gene|id|symbol)="([A-Z0-9-]+)"/i)
      if (gm2) gene = gm2[1].toUpperCase()
    }
    if (xm && ym && wm && hm && gene) {
      const x = parseFloat(xm[1])
      const y = parseFloat(ym[1])
      const w = parseFloat(wm[1])
      const h = parseFloat(hm[1])
      const cx = x + w / 2
      const cy = y + h / 2 + 4
      const fs = Math.min(13, Math.max(9.5, w / Math.max(gene.length * 0.72, 4.5)))
      return (
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="8" fill="#f8fafc" stroke="#475569" stroke-width="1.5"/>` +
        `<text x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="${fs.toFixed(1)}" font-weight="700" fill="#0f172a">${gene}</text>`
      )
    }
    return ""
  })

  return { svg, width: wAttr, height: hAttr }
}

const { sourceDir, skipTailwind } = parseArgs(process.argv.slice(2))
const portraitByGene = await fetchPublishedSmallPortraits()
const maps = selectPristineMaps(sourceDir)
console.log(
  `import-intro-maps: ${maps.size} maps from ${sourceDir} (${portraitByGene.size} published Iconoplasm portraits)`,
)

const manifest = {}
for (const [, item] of [...maps.entries()].sort()) {
  const { pw, ver, title, html } = item
  const svgName = `intro-${pw}-map-v${ver}.svg`
  const htmlName = `map-v${ver}.html`

  const cleanHtml = rewriteInteractiveHtml(pw, ver, html, portraitByGene)
  const outDir = path.join(STATIC_DIR, pw)
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, htmlName), cleanHtml, "utf8")

  const { svg, width, height } = makeStaticSvg(pw, ver, html)
  fs.writeFileSync(path.join(ATT_DIR, svgName), svg, "utf8")

  manifest[svgName.toLowerCase()] = {
    title,
    svg: svgName,
    width,
    height,
    interactive: true,
    html: `/static/intro-maps/${pw}/${htmlName}`,
  }
}

fs.writeFileSync(
  path.join(STATIC_DIR, "manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
  "utf8",
)
console.log(`Wrote manifest.json (${Object.keys(manifest).length} interactive Grand Maps).`)

if (!skipTailwind) {
  const twArgs = [
    "dlx",
    "tailwindcss@3.4.17",
    "-c",
    path.join(ROOT, "scripts", "tailwind.intro-maps.config.cjs"),
    "-i",
    path.join(ROOT, "scripts", "tailwind.intro-maps.input.css"),
    "-o",
    path.join(STATIC_DIR, "tailwind.css"),
    "--minify",
  ]
  if (process.platform === "win32") {
    execFileSync("cmd.exe", ["/d", "/s", "/c", "pnpm.cmd", ...twArgs], {
      cwd: ROOT,
      stdio: "inherit",
    })
  } else {
    execFileSync("pnpm", twArgs, { cwd: ROOT, stdio: "inherit" })
  }
}
