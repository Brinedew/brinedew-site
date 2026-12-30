import assert from "node:assert/strict"
import fs from "node:fs"
import test from "node:test"
import { resolveAnkiMcpConfig, syncMediaViaAnkiMcp } from "./sync-anki-maps.mjs"

test("resolveAnkiMcpConfig reads env override, addon config.json, and defaults", () => {
  assert.deepEqual(
    resolveAnkiMcpConfig({
      env: { ANKI_MCP_URL: "http://127.0.0.1:9999/mcp/", ANKI_MCP_API_KEY: "k" },
    }),
    { url: "http://127.0.0.1:9999/mcp/", apiKey: "k", source: "env" },
  )

  const fromCfg = resolveAnkiMcpConfig({
    env: { APPDATA: "C:\\FakeAppData" },
    readFile: () =>
      JSON.stringify({
        http_enabled: true,
        http_host: "127.0.0.1",
        http_port: 3145,
        http_path: "anki",
        http_api_key: "secret",
      }),
  })
  assert.equal(fromCfg.url, "http://127.0.0.1:3145/anki/")
  assert.equal(fromCfg.apiKey, "secret")

  assert.throws(
    () =>
      resolveAnkiMcpConfig({
        env: { APPDATA: "C:\\FakeAppData" },
        readFile: () => JSON.stringify({ http_enabled: false }),
      }),
    /disabled/i,
  )

  const missing = Object.assign(new Error("missing"), { code: "ENOENT" })
  assert.deepEqual(
    resolveAnkiMcpConfig({
      env: { APPDATA: "C:\\FakeAppData" },
      readFile: () => {
        throw missing
      },
    }),
    { url: "http://127.0.0.1:3141/", apiKey: "", source: "default" },
  )
})

test("syncMediaViaAnkiMcp stages files, stores via store_media_file, polls sync, and cleans up", async () => {
  const calls = []
  let stagedPath = null
  let closed = false

  const res = await syncMediaViaAnkiMcp({
    files: [{ mediaFile: "wiki_wnt_map.webp", webp: Buffer.from("webp-bytes") }],
    shouldSync: true,
    config: { url: "http://127.0.0.1:3141/", apiKey: "" },
    sleep: async () => {},
    connectClient: async () => ({
      async callTool(name, args) {
        calls.push({ name, args })
        if (name === "store_media_file") {
          stagedPath = args.path
          assert.equal(fs.readFileSync(stagedPath, "utf8"), "webp-bytes")
          return {
            filename: args.filename,
            size: 10,
            details: { actual_filename: args.filename },
          }
        }
        if (name === "sync" && !args.job_id) {
          return { job_id: "job-1", status: "running" }
        }
        if (name === "sync" && args.job_id === "job-1") {
          const pollCount = calls.filter((c) => c.name === "sync" && c.args.job_id).length
          return pollCount === 1
            ? { job_id: "job-1", status: "running", phase: "media" }
            : {
                job_id: "job-1",
                status: "success",
                result: { outcome: "NORMAL_SYNC", media_error: null },
              }
        }
        throw new Error(`unexpected call ${name}`)
      },
      async close() {
        closed = true
      },
    }),
  })

  assert.equal(closed, true)
  assert.ok(stagedPath && !fs.existsSync(stagedPath), "staged temp file must be removed")
  assert.equal(res.stored.length, 1)
  assert.deepEqual(res.syncResult, { status: "success", outcome: "NORMAL_SYNC", mediaError: null })
  assert.deepEqual(
    calls.map((c) => c.name),
    ["store_media_file", "sync", "sync", "sync"],
  )
})

test("syncMediaViaAnkiMcp rejects renamed files, media_error, and cancels conflicts without auto-resolving", async () => {
  await assert.rejects(
    syncMediaViaAnkiMcp({
      files: [{ mediaFile: "wiki_wnt_map.webp", webp: Buffer.from("x") }],
      shouldSync: false,
      config: { url: "http://127.0.0.1:3141/", apiKey: "" },
      connectClient: async () => ({
        async callTool() {
          return {
            filename: "wiki_wnt_map (1).webp",
            details: { actual_filename: "wiki_wnt_map (1).webp" },
          }
        },
        async close() {},
      }),
    }),
    /renamed/i,
  )

  await assert.rejects(
    syncMediaViaAnkiMcp({
      files: [],
      shouldSync: true,
      config: { url: "http://127.0.0.1:3141/", apiKey: "" },
      sleep: async () => {},
      connectClient: async () => ({
        async callTool(name, args) {
          if (!args.job_id) return { job_id: "j-err", status: "running" }
          return {
            job_id: "j-err",
            status: "success",
            result: { outcome: "NO_CHANGES", media_error: { message: "boom" } },
          }
        },
        async close() {},
      }),
    }),
    /media sync failed/i,
  )

  const conflictCalls = []
  await assert.rejects(
    syncMediaViaAnkiMcp({
      files: [],
      shouldSync: true,
      config: { url: "http://127.0.0.1:3141/", apiKey: "" },
      sleep: async () => {},
      connectClient: async () => ({
        async callTool(name, args) {
          conflictCalls.push({ name, args })
          if (!args.job_id) return { job_id: "j-c", status: "running" }
          if (args.resolve) return { job_id: "j-c", status: "cancelled" }
          return {
            job_id: "j-c",
            status: "conflict",
            required: "FULL_SYNC",
            legal_directions: ["upload", "download", "cancel"],
          }
        },
        async close() {},
      }),
    }),
    /conflict/i,
  )
  assert.deepEqual(conflictCalls.at(-1), {
    name: "sync",
    args: { job_id: "j-c", resolve: "cancel" },
  })
})
