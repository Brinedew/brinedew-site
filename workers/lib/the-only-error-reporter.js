// B-832: the one production error reporter for both Workers.
//
// A hand-rolled Sentry envelope instead of @sentry/cloudflare: the Free plan
// gives a Worker 10 ms of CPU and a 3 MB bundle, and the SDK would wrap every
// request. This costs nothing on the success path; only a thrown error or a
// 5xx sends one event, after the response, through ctx.waitUntil. The DSN's
// key is rate-limited in Sentry (300 events/hour) so a storm cannot exhaust
// the free quota. Nothing identifying leaves the Worker: no query string, no
// cookies, tokens or client IPs. A scheduled job that throws is reported the same
// way, by its cron expression, and rethrown so Cloudflare records the invocation as
// failed (B-918).
import { AsyncLocalStorage } from "node:async_hooks"

const reportedErrors = new AsyncLocalStorage()

export function noteReportedError(error) {
  const store = reportedErrors.getStore()
  if (store && error != null) store.error = error
}

// Expected backpressure responses (Cloudflare's daily D1 wall and our 85% batch
// stop) intentionally return 503 + Retry-After so callers sleep until 00:00 UTC.
// Marking them here stops Sentry from paging on normal backoff while keeping
// unexpected 503s (broken meter, storage outage) and all 500/502s loud.
export function suppressExpectedBackoff() {
  const store = reportedErrors.getStore()
  if (store) store.suppressed = true
}

const DROPPED_HEADERS =
  /^(authorization|cookie|set-cookie|x-iconoplasm-|cf-connecting-ip|x-forwarded-for|x-real-ip|true-client-ip)/i
const KEPT_HEADERS = new Set(["user-agent", "referer", "origin", "content-type", "accept"])

function parseDsn(dsn) {
  try {
    const url = new URL(dsn)
    const projectId = url.pathname.replace(/^\/+/, "")
    if (!url.username || !projectId) return null
    return { key: url.username, origin: `${url.protocol}//${url.host}`, projectId }
  } catch {
    return null
  }
}

// Per-gene and per-id paths group into one issue: any segment with a digit or
// an uppercase letter, or longer than 24 characters, becomes ":x".
export function routeFingerprint(pathname) {
  return String(pathname || "/")
    .split("/")
    .map((segment) => (/[0-9A-Z]/.test(segment) || segment.length > 24 ? ":x" : segment))
    .join("/")
}

function eventId() {
  return crypto.randomUUID().replaceAll("-", "")
}

function scrubbedHeaders(request) {
  const out = {}
  for (const [name, value] of request.headers) {
    const lower = name.toLowerCase()
    if (DROPPED_HEADERS.test(lower) || !KEPT_HEADERS.has(lower)) continue
    out[lower] = String(value).slice(0, 256)
  }
  return out
}

function buildEvent({ env, request, worker, error, status, job }) {
  const url = request ? new URL(request.url) : null
  const route = url ? routeFingerprint(url.pathname) : `cron ${job}`
  const title = error
    ? String(error?.message || error).slice(0, 500)
    : `HTTP ${status} ${request.method} ${route}`
  return {
    event_id: eventId(),
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    logger: worker,
    server_name: worker,
    release: env.SENTRY_RELEASE || undefined,
    environment: env.SENTRY_ENVIRONMENT || "production",
    transaction: request ? `${request.method} ${route}` : route,
    fingerprint: error ? ["{{ default }}", route] : [worker, String(status), request.method, route],
    tags: request
      ? { worker, status: String(status || 500), host: url.host }
      : { worker, cron: job },
    ...(request
      ? {
          request: {
            method: request.method,
            url: `${url.origin}${url.pathname}`,
            headers: scrubbedHeaders(request),
          },
        }
      : {}),
    ...(error
      ? {
          exception: {
            values: [
              {
                type: String(error?.name || "Error"),
                value: title,
                ...(error?.stack
                  ? {
                      stacktrace: {
                        frames: [
                          { filename: worker, function: String(error.stack).slice(0, 2000) },
                        ],
                      },
                    }
                  : {}),
              },
            ],
          },
        }
      : { message: { formatted: title } }),
  }
}

function send(env, ctx, details, fetcher) {
  const dsn = parseDsn(env?.SENTRY_DSN)
  if (!dsn || typeof ctx?.waitUntil !== "function") return
  try {
    const event = buildEvent({ env, ...details })
    const body = [
      JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() }),
      JSON.stringify({ type: "event" }),
      JSON.stringify(event),
    ].join("\n")
    ctx.waitUntil(
      Promise.resolve()
        .then(() =>
          fetcher(`${dsn.origin}/api/${dsn.projectId}/envelope/`, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-sentry-envelope",
              "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.key}, sentry_client=brinedew-worker/1`,
            },
            body,
          }),
        )
        .catch(() => {}),
    )
  } catch {
    // Reporting must never change what the reader receives.
  }
}

export async function withErrorReporting(env, ctx, request, worker, run, { fetcher = fetch } = {}) {
  const box = { error: null, suppressed: false }
  let response
  try {
    response = await reportedErrors.run(box, run)
  } catch (error) {
    send(env, ctx, { request, worker, error, status: 500 }, fetcher)
    throw error
  }
  if (response && response.status >= 500 && !box.suppressed) {
    send(
      env,
      ctx,
      { request, worker, ...(box.error ? { error: box.error } : {}), status: response.status },
      fetcher,
    )
  }
  return response
}

// A scheduled job has no request. The job's failure is reported once, in the
// background, and thrown again so the invocation's status says it failed.
export async function withScheduledErrorReporting(
  env,
  ctx,
  worker,
  job,
  run,
  { fetcher = fetch } = {},
) {
  try {
    return await run()
  } catch (error) {
    send(env, ctx, { worker, job, error }, fetcher)
    throw error
  }
}
