// Typed exporter that renders Brinedew's unified Iconoplasm Studio pathway maps
// into Anki via AnkiMCP (store_media_file + AnkiWeb sync) with fresh portraits.
//
// Zero spin-off layout/routing engine: every map flows through
//   fetchPublishedSmallPortraits() -> buildIntroMapFromStudioDocument() -> sharp raster + portrait composite
// so Anki always matches the Website wiki & Iconoplasm Studio.
//
// Never writes directly into collection.media behind Anki's back (raw writes
// leave collection.media.db2 stale at dirty=0 so AnkiWeb/mobile never update).
//
// Usage:
//   pnpm run sync:anki-maps                        # fetch portraits, rebuild SVGs, store via AnkiMCP, sync AnkiWeb
//   node ./scripts/sync-anki-maps.mjs --skip-build # rasterize existing maps/*.svg without re-running libavoid
//   node ./scripts/sync-anki-maps.mjs --force      # re-upload selected maps even if bytes match collection.media
//   node ./scripts/sync-anki-maps.mjs --no-sync    # store into local Anki media DB without calling AnkiWeb sync
//   node ./scripts/sync-anki-maps.mjs --out-dir X  # export WebPs to staging dir X (skips AnkiMCP & AnkiWeb)
//   node ./scripts/sync-anki-maps.mjs --only wnt,hedgehog
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import sharp from "sharp"
import { buildIntroMapFromStudioDocument } from "./build-intro-map.mjs"
import { printLintReport } from "./lint-intro-map.mjs"
import { fetchPublishedSmallPortraits } from "./sync-intro-map-portraits.mjs"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const TEMPLATES_DIR = path.join(ROOT, "quartz", "static", "iconoplasm", "studio", "templates")
const MAPS_DIR = path.join(ROOT, "quartz", "static", "intro-maps", "maps")

export const ANKI_PATHWAY_MAPS = Object.freeze([
  Object.freeze({ mapId: "wnt", mediaFile: "wiki_wnt_map.webp", template: "wnt.json" }),
  Object.freeze({
    mapId: "hedgehog",
    mediaFile: "wiki_hedgehog_map.webp",
    template: "hedgehog.json",
  }),
  Object.freeze({ mapId: "notch", mediaFile: "wiki_notch_map.webp", template: "notch.json" }),
  Object.freeze({ mapId: "smad", mediaFile: "wiki_smad_map.webp", template: "smad.json" }),
  Object.freeze({ mapId: "mtor", mediaFile: "wiki_mtor_map.webp", template: "mtor.json" }),
  Object.freeze({ mapId: "g1s", mediaFile: "wiki_g1s_map.webp", template: "g1s.json" }),
  Object.freeze({ mapId: "g2m", mediaFile: "wiki_g2m_map.webp", template: "g2m.json" }),
  Object.freeze({
    mapId: "anaphase",
    mediaFile: "wiki_anaphase_map.webp",
    template: "anaphase.json",
  }),
  Object.freeze({
    mapId: "dna-licensing",
    mediaFile: "wiki_dna_licensing_map.webp",
    template: "dna-licensing.json",
  }),
])

const ANKI_MCP_ADDON_ID = "124672614"

export function defaultAnkiMediaDir() {
  if (process.env.ANKI_MEDIA_DIR) return process.env.ANKI_MEDIA_DIR
  const appData = process.env.APPDATA
  if (appData) {
    const p = path.join(appData, "Anki2", "biokozlov", "collection.media")
    if (fs.existsSync(p)) return p
  }
  throw new Error(
    "Could not locate Anki collection.media directory. Pass --media-dir <path> or set ANKI_MEDIA_DIR.",
  )
}

export function resolveAnkiMcpConfig({ env = process.env, readFile = fs.readFileSync } = {}) {
  if (env.ANKI_MCP_URL) {
    return {
      url: env.ANKI_MCP_URL,
      apiKey: env.ANKI_MCP_API_KEY || "",
      source: "env",
    }
  }
  const appData = env.APPDATA
  if (appData) {
    const cfgPath = path.join(appData, "Anki2", "addons21", ANKI_MCP_ADDON_ID, "config.json")
    try {
      const cfg = JSON.parse(readFile(cfgPath, "utf8"))
      if (cfg.http_enabled === false) {
        throw new Error(
          `Anki MCP Server HTTP transport is disabled in ${cfgPath}. Enable http_enabled or pass --out-dir.`,
        )
      }
      const host = cfg.http_host || "127.0.0.1"
      const port = cfg.http_port || 3141
      const cleanPath = cfg.http_path ? `/${String(cfg.http_path).replace(/^\/+|\/+$/g, "")}/` : "/"
      return {
        url: `http://${host}:${port}${cleanPath}`,
        apiKey: env.ANKI_MCP_API_KEY || cfg.http_api_key || "",
        source: cfgPath,
      }
    } catch (err) {
      if (err?.code !== "ENOENT") throw err
    }
  }
  return {
    url: "http://127.0.0.1:3141/",
    apiKey: env.ANKI_MCP_API_KEY || "",
    source: "default",
  }
}

function parseMcpToolPayload(result, toolName) {
  const textPart = Array.isArray(result?.content)
    ? result.content.find((item) => item?.type === "text" && typeof item.text === "string")?.text
    : null
  if (result?.isError) {
    throw new Error(`AnkiMCP ${toolName} failed: ${textPart || JSON.stringify(result)}`)
  }
  if (result?.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent
  }
  if (textPart) {
    try {
      return JSON.parse(textPart)
    } catch {
      return { message: textPart }
    }
  }
  return {}
}

async function defaultConnectAnkiMcp(config) {
  const headers = config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : undefined
  const transport = new StreamableHTTPClientTransport(new URL(config.url), {
    requestInit: headers ? { headers } : undefined,
  })
  const client = new Client({ name: "brinedew-sync-anki-maps", version: "1.0.0" })
  try {
    await client.connect(transport)
  } catch (err) {
    throw new Error(
      `AnkiMCP is unreachable at ${config.url} (${err?.message || err}). ` +
        `Open Anki Desktop with the Anki MCP Server add-on enabled, or pass --out-dir <path> to export without syncing.`,
    )
  }
  return {
    async callTool(name, args = {}) {
      const result = await client.callTool({ name, arguments: args })
      return parseMcpToolPayload(result, name)
    },
    async close() {
      await client.close().catch(() => {})
      await transport.close().catch(() => {})
    },
  }
}

export async function syncMediaViaAnkiMcp({
  files = [],
  shouldSync = true,
  config = resolveAnkiMcpConfig(),
  connectClient = defaultConnectAnkiMcp,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollIntervalMs = 750,
  maxPollMs = 60_000,
} = {}) {
  if (files.length === 0 && !shouldSync) {
    return { stored: [], syncResult: null }
  }

  const stageDir =
    files.length > 0 ? fs.mkdtempSync(path.join(os.tmpdir(), "brinedew-anki-maps-")) : null
  const session = await connectClient(config)
  const stored = []

  try {
    for (const file of files) {
      const stagedPath = path.join(stageDir, file.mediaFile)
      fs.writeFileSync(stagedPath, file.webp)
      const res = await session.callTool("store_media_file", {
        filename: file.mediaFile,
        path: stagedPath,
      })
      const actualFilename = res?.details?.actual_filename || res?.filename
      if (actualFilename && actualFilename !== file.mediaFile) {
        throw new Error(
          `AnkiMCP store_media_file renamed "${file.mediaFile}" to "${actualFilename}" instead of replacing it.`,
        )
      }
      stored.push({
        mediaFile: file.mediaFile,
        size: res?.size ?? file.webp.length,
        filepath: res?.filepath || null,
      })
    }

    let syncResult = null
    if (shouldSync) {
      let snapshot = await session.callTool("sync", {})
      const jobId = snapshot?.job_id
      if (!jobId) {
        throw new Error(`AnkiMCP sync() did not return a job_id: ${JSON.stringify(snapshot)}`)
      }
      const deadline = Date.now() + maxPollMs
      while (snapshot.status === "running") {
        if (Date.now() >= deadline) {
          throw new Error(`AnkiWeb sync job ${jobId} timed out after ${maxPollMs}ms`)
        }
        await sleep(pollIntervalMs)
        snapshot = await session.callTool("sync", { job_id: jobId })
      }
      if (snapshot.status === "conflict") {
        await session.callTool("sync", { job_id: jobId, resolve: "cancel" }).catch(() => {})
        const dirs = Array.isArray(snapshot.legal_directions)
          ? snapshot.legal_directions.join(", ")
          : "unknown"
        throw new Error(
          `AnkiWeb sync hit a full-sync conflict (${snapshot.required || "unspecified"}; options: ${dirs}). ` +
            `Cancelled automatically — resolve it directly in Anki Desktop.`,
        )
      }
      if (snapshot.status !== "success") {
        const err = snapshot.error || {}
        const detail = [err.code, err.message, err.hint].filter(Boolean).join(" — ")
        throw new Error(
          `AnkiWeb sync ended with status "${snapshot.status}"${detail ? `: ${detail}` : ""}`,
        )
      }
      if (snapshot.result?.media_error) {
        throw new Error(
          `AnkiWeb collection synced, but media sync failed: ${JSON.stringify(snapshot.result.media_error)}`,
        )
      }
      syncResult = {
        status: snapshot.status,
        outcome: snapshot.result?.outcome || "unknown",
        mediaError: null,
      }
    }

    return { stored, syncResult }
  } finally {
    await session.close()
    if (stageDir) fs.rmSync(stageDir, { recursive: true, force: true })
  }
}

async function fetchAsPngBuffer(url, cache) {
  if (cache.has(url)) return cache.get(url)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching Iconoplasm portrait ${url}`)
  const raw = Buffer.from(await res.arrayBuffer())
  const png = await sharp(raw).png().toBuffer()
  cache.set(url, png)
  return png
}

export async function renderUnifiedSvgToWebp(
  svgPath,
  { scale = 1.5, quality = 86, portraitCache = new Map() } = {},
) {
  let svg = fs.readFileSync(svgPath, "utf8")
  const vbMatch = svg.match(/viewBox="([^"]+)"/)
  if (!vbMatch) throw new Error(`Missing viewBox in ${svgPath}`)
  const [vx, vy, vw, vh] = vbMatch[1].split(/\s+/).map(Number)
  svg = svg.replace(
    /(<svg[^>]*>)/,
    `$1<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#ffffff"/>`,
  )

  const overlays = []
  for (const m of svg.matchAll(/<image\b([^>]*)>/gi)) {
    const attrs = m[1]
    const href = (attrs.match(/\bhref="([^"]+)"/i) || [])[1]
    const x = parseFloat((attrs.match(/\bx="([^"]+)"/i) || [])[1])
    const y = parseFloat((attrs.match(/\by="([^"]+)"/i) || [])[1])
    const w = parseFloat((attrs.match(/\bwidth="([^"]+)"/i) || [])[1])
    const h = parseFloat((attrs.match(/\bheight="([^"]+)"/i) || [])[1])
    if (
      href &&
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Number.isFinite(w) &&
      Number.isFinite(h)
    ) {
      overlays.push({ href, x, y, w, h })
    }
  }

  // librsvg inside sharp skips embedded WebP data URIs, so rasterize base vectors
  // first and composite each PNG-decoded Iconoplasm portrait at its exact SVG box.
  const baseSvg = svg.replace(/<image\b[^>]*>/gi, "")
  const basePng = await sharp(Buffer.from(baseSvg), { density: 72 * scale })
    .resize(Math.round(vw * scale), Math.round(vh * scale))
    .flatten({ background: "#ffffff" })
    .png()
    .toBuffer()

  const comps = []
  for (const o of overlays) {
    const pbuf = await fetchAsPngBuffer(o.href, portraitCache)
    const pw = Math.round(o.w * scale)
    const ph = Math.round(o.h * scale)
    const r = Math.round(3 * scale)
    const mask = Buffer.from(
      `<svg width="${pw}" height="${ph}"><rect x="0" y="0" width="${pw}" height="${ph}" rx="${r}" ry="${r}" fill="#fff"/></svg>`,
    )
    const resized = await sharp(pbuf)
      .resize(pw, ph, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .composite([{ input: mask, blend: "dest-in" }])
      .png()
      .toBuffer()
    comps.push({
      input: resized,
      left: Math.round((o.x - vx) * scale),
      top: Math.round((o.y - vy) * scale),
    })
  }

  const webp = await sharp(basePng)
    .composite(comps)
    .flatten({ background: "#ffffff" })
    .webp({ quality, effort: 5 })
    .toBuffer()

  return {
    webp,
    portraits: overlays.length,
    width: Math.round(vw * scale),
    height: Math.round(vh * scale),
    sha256: crypto.createHash("sha256").update(webp).digest("hex"),
  }
}

export async function syncAnkiMaps({
  only = null,
  skipBuild = false,
  outDir = null,
  mediaDir = null,
  force = false,
  syncWeb = true,
  scale = 1.5,
  quality = 86,
  strict = true,
  mcpConfig = null,
  connectClient = defaultConnectAnkiMcp,
} = {}) {
  const isOfflineExport = Boolean(outDir)
  const destDir = isOfflineExport
    ? path.resolve(outDir)
    : mediaDir
      ? path.resolve(mediaDir)
      : defaultAnkiMediaDir()
  if (isOfflineExport) fs.mkdirSync(destDir, { recursive: true })

  const selected = only?.length
    ? ANKI_PATHWAY_MAPS.filter((m) => only.includes(m.mapId))
    : ANKI_PATHWAY_MAPS
  if (!selected.length) throw new Error(`No pathway maps matched --only=${only?.join(",")}`)

  const portraitsMap = skipBuild ? null : await fetchPublishedSmallPortraits()
  const portraitCache = new Map()
  const report = []
  const toUpload = []

  for (const entry of selected) {
    const svgPath = path.join(MAPS_DIR, `${entry.mapId}.svg`)
    if (!skipBuild) {
      const templatePath = path.join(TEMPLATES_DIR, entry.template)
      const raw = JSON.parse(fs.readFileSync(templatePath, "utf8"))
      const built = await buildIntroMapFromStudioDocument(raw, {
        outId: entry.mapId,
        mapsDir: MAPS_DIR,
        portraitsMap,
        runLint: true,
      })
      if (built.lintResult) {
        printLintReport([built.lintResult])
        if (strict && built.lintResult.errors.length > 0) {
          throw new Error(
            `Lint failed for ${entry.mapId} (${built.lintResult.errors.length} error(s))`,
          )
        }
      }
    }

    const rendered = await renderUnifiedSvgToWebp(svgPath, { scale, quality, portraitCache })
    const destPath = path.join(destDir, entry.mediaFile)
    const prevHash = fs.existsSync(destPath)
      ? crypto.createHash("sha256").update(fs.readFileSync(destPath)).digest("hex")
      : null
    const changed = prevHash !== rendered.sha256
    const shouldWrite = changed || (!isOfflineExport && force)
    if (shouldWrite) {
      if (isOfflineExport) {
        fs.writeFileSync(destPath, rendered.webp)
      } else {
        toUpload.push({ mediaFile: entry.mediaFile, webp: rendered.webp })
      }
    }
    report.push({
      mapId: entry.mapId,
      mediaFile: entry.mediaFile,
      destPath,
      portraits: rendered.portraits,
      width: rendered.width,
      height: rendered.height,
      kb: Math.round(rendered.webp.length / 1024),
      sha12: rendered.sha256.slice(0, 12),
      status:
        prevHash === null
          ? isOfflineExport
            ? "created"
            : "queued-new"
          : shouldWrite
            ? isOfflineExport
              ? "updated"
              : changed
                ? "queued"
                : "forced"
            : "unchanged",
    })
  }

  let syncResult = null
  if (!isOfflineExport) {
    const mcp = await syncMediaViaAnkiMcp({
      files: toUpload,
      shouldSync: syncWeb,
      config: mcpConfig || resolveAnkiMcpConfig(),
      connectClient,
    })
    syncResult = mcp.syncResult
    const storedNames = new Set(mcp.stored.map((s) => s.mediaFile))
    for (const r of report) {
      if (storedNames.has(r.mediaFile)) {
        r.status =
          r.status === "queued-new" ? "created" : r.status === "forced" ? "re-stored" : "updated"
      }
    }
  }

  return { destDir, mode: isOfflineExport ? "offline" : "ankimcp", report, syncResult }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  const skipBuild = argv.includes("--skip-build")
  const noStrict = argv.includes("--no-strict")
  const force = argv.includes("--force")
  const noSync = argv.includes("--no-sync")
  const getOpt = (flag) => {
    const i = argv.indexOf(flag)
    return i >= 0 && argv[i + 1] ? argv[i + 1] : null
  }
  const onlyArg = getOpt("--only")
  const only = onlyArg
    ? onlyArg
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : null
  const outDir = getOpt("--out-dir")
  const mediaDir = getOpt("--media-dir")
  const scale = Number(getOpt("--scale") || 1.5)
  const quality = Number(getOpt("--quality") || 86)

  const { destDir, mode, report, syncResult } = await syncAnkiMaps({
    only,
    skipBuild,
    outDir,
    mediaDir,
    force,
    syncWeb: !noSync,
    scale,
    quality,
    strict: !noStrict,
  })
  console.log(`\nsync-anki-maps (${mode}) -> ${destDir}`)
  for (const r of report) {
    console.log(
      `  [${r.status.padEnd(9)}] ${r.mediaFile.padEnd(28)} ${r.width}x${r.height} portraits=${r.portraits} ${r.kb}KB sha256:${r.sha12}`,
    )
  }
  if (mode === "offline") {
    console.log("  offline export only; Anki collection.media.db2 and AnkiWeb were not touched.")
  } else if (syncResult) {
    console.log(`  AnkiWeb sync: ${syncResult.status} (${syncResult.outcome}, media_error=null)`)
  } else {
    console.log("  AnkiWeb sync skipped (--no-sync); run Sync in Anki to push to mobile.")
  }
  if (mode === "ankimcp" && report.some((r) => r.status === "unchanged")) {
    console.log(
      "  note: unchanged files matched disk bytes; pass --force to re-store them in Anki's media DB.",
    )
  }
}
