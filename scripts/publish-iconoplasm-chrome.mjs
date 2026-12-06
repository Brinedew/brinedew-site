import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { GoogleAuth } from "google-auth-library"

const CHROME_WEB_STORE_API_ROOT = "https://chromewebstore.googleapis.com"
const CHROME_WEB_STORE_SCOPE = "https://www.googleapis.com/auth/chromewebstore"
const DEFAULT_POLL_ATTEMPTS = 60
const DEFAULT_POLL_INTERVAL_MS = 5_000

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

function parseJsonResponse(rawText, label) {
  const text = String(rawText || "").trim()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${label} returned invalid JSON: ${error.message}\n${text.slice(0, 500)}`)
  }
}

function formatApiError(label, status, body) {
  const detail =
    typeof body === "string" ? body.slice(0, 800) : JSON.stringify(body, null, 2).slice(0, 800)
  return `${label} failed with HTTP ${status}: ${detail}`
}

function isInReviewUploadConflict(status, body) {
  if (status !== 400 || !body || typeof body !== "object") return false
  const err = body.error && typeof body.error === "object" ? body.error : {}
  const details = Array.isArray(err.details) ? err.details : []
  if (details.some((entry) => entry && entry.reason === "NOT_UPDATEABLE")) return true
  return /in review/i.test(String(err.message || ""))
}

export function parseServiceAccountCredentials(rawJson) {
  const trimmed = String(rawJson || "").trim()
  if (!trimmed) {
    throw new Error(
      "Missing CHROME_WEB_STORE_SERVICE_ACCOUNT_JSON secret. Create a Google Cloud service account key, link its email in Chrome Web Store Developer Dashboard -> Account, and store the JSON key in GitHub Secrets.",
    )
  }
  let credentials
  try {
    credentials = JSON.parse(trimmed)
  } catch (error) {
    throw new Error(`CHROME_WEB_STORE_SERVICE_ACCOUNT_JSON is not valid JSON: ${error.message}`)
  }
  if (
    !credentials ||
    typeof credentials !== "object" ||
    typeof credentials.client_email !== "string" ||
    !credentials.client_email.includes("@") ||
    typeof credentials.private_key !== "string" ||
    !credentials.private_key.includes("BEGIN")
  ) {
    throw new Error(
      "CHROME_WEB_STORE_SERVICE_ACCOUNT_JSON must be a Google Cloud service account JSON key containing client_email and private_key.",
    )
  }
  return credentials
}

export async function getChromeWebStoreAccessToken(credentials) {
  const auth = new GoogleAuth({
    credentials,
    scopes: [CHROME_WEB_STORE_SCOPE],
  })
  const client = await auth.getClient()
  const tokenResponse = await client.getAccessToken()
  const token =
    typeof tokenResponse === "string" ? tokenResponse : String(tokenResponse?.token || "")
  if (!token) {
    throw new Error(
      "Could not obtain an OAuth2 access token from the Chrome Web Store service account.",
    )
  }
  return token
}

export async function publishToChromeWebStore({
  publisherId,
  itemId,
  zipBytes,
  accessToken,
  apiRoot = CHROME_WEB_STORE_API_ROOT,
  publishType = "DEFAULT_PUBLISH",
  pollAttempts = DEFAULT_POLL_ATTEMPTS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  fetchImpl = globalThis.fetch,
  sleepImpl = sleep,
  log = console.log,
}) {
  const cleanPublisherId = String(publisherId || "").trim()
  const cleanItemId = String(itemId || "").trim()
  const cleanToken = String(accessToken || "").trim()
  if (!cleanPublisherId) throw new Error("Missing CHROME_WEB_STORE_PUBLISHER_ID.")
  if (!cleanItemId) throw new Error("Missing CHROME_WEB_STORE_ITEM_ID.")
  if (!cleanToken) throw new Error("Missing Chrome Web Store OAuth2 access token.")
  if (!(zipBytes instanceof Uint8Array) || zipBytes.byteLength === 0) {
    throw new Error("Chrome Web Store package ZIP is empty or missing.")
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch is required to call the Chrome Web Store API v2.")
  }

  const baseRoot = String(apiRoot || CHROME_WEB_STORE_API_ROOT).replace(/\/+$/, "")
  const resourceName = `publishers/${encodeURIComponent(cleanPublisherId)}/items/${encodeURIComponent(cleanItemId)}`
  const sha256 = createHash("sha256").update(zipBytes).digest("hex")
  log(
    `[chrome-web-store] Uploading package for ${cleanItemId} (${zipBytes.byteLength} bytes, sha256 ${sha256})`,
  )

  // 1. Upload the sealed ZIP to Chrome Web Store API v2. If an older submission is still
  // pending review (HTTP 400 NOT_UPDATEABLE), cancel it automatically and retry upload once.
  const uploadUrl = `${baseRoot}/upload/v2/${resourceName}:upload`
  const attemptUpload = async () => {
    const response = await fetchImpl(uploadUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        "Content-Type": "application/zip",
      },
      body: zipBytes,
    })
    const body = parseJsonResponse(await response.text(), "Chrome Web Store upload")
    return { response, body }
  }

  let { response: uploadResponse, body: uploadBody } = await attemptUpload()
  if (!uploadResponse.ok && isInReviewUploadConflict(uploadResponse.status, uploadBody)) {
    log(
      `[chrome-web-store] Item ${cleanItemId} has an older submission in review; calling :cancelSubmission before retrying upload.`,
    )
    const cancelUrl = `${baseRoot}/v2/${resourceName}:cancelSubmission`
    const cancelResponse = await fetchImpl(cancelUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cleanToken}`,
      },
    })
    const cancelBody = parseJsonResponse(
      await cancelResponse.text(),
      "Chrome Web Store cancelSubmission",
    )
    if (!cancelResponse.ok) {
      throw new Error(
        formatApiError("Chrome Web Store cancelSubmission", cancelResponse.status, cancelBody),
      )
    }
    log(`[chrome-web-store] Pending submission cancelled; retrying package upload.`)
    await sleepImpl(Math.min(pollIntervalMs, 2_000))
    ;({ response: uploadResponse, body: uploadBody } = await attemptUpload())
  }
  if (!uploadResponse.ok) {
    throw new Error(formatApiError("Chrome Web Store upload", uploadResponse.status, uploadBody))
  }

  let uploadState = String(uploadBody.uploadState || "")
    .trim()
    .toUpperCase()
  log(
    `[chrome-web-store] Upload response: state=${uploadState || "UNKNOWN"} crxVersion=${uploadBody.crxVersion || "unknown"}`,
  )

  if (uploadState === "FAILED" || uploadState === "NOT_FOUND") {
    throw new Error(
      `Chrome Web Store package upload failed (${uploadState}): ${JSON.stringify(uploadBody)}`,
    )
  }

  // 2. Poll :fetchStatus when Google processes the upload asynchronously.
  if (uploadState === "IN_PROGRESS" || uploadState === "UPLOAD_IN_PROGRESS") {
    const statusUrl = `${baseRoot}/v2/${resourceName}:fetchStatus`
    let finished = false
    for (let attempt = 1; attempt <= pollAttempts; attempt += 1) {
      await sleepImpl(pollIntervalMs)
      const statusResponse = await fetchImpl(statusUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${cleanToken}`,
        },
      })
      const statusBody = parseJsonResponse(
        await statusResponse.text(),
        "Chrome Web Store fetchStatus",
      )
      if (!statusResponse.ok) {
        throw new Error(
          formatApiError("Chrome Web Store fetchStatus", statusResponse.status, statusBody),
        )
      }
      uploadState = String(statusBody.lastAsyncUploadState || statusBody.uploadState || "")
        .trim()
        .toUpperCase()
      log(
        `[chrome-web-store] Async upload poll ${attempt}/${pollAttempts}: lastAsyncUploadState=${uploadState || "UNKNOWN"}`,
      )
      if (uploadState === "SUCCEEDED") {
        finished = true
        break
      }
      if (uploadState === "FAILED" || uploadState === "NOT_FOUND") {
        throw new Error(
          `Chrome Web Store async package validation failed (${uploadState}): ${JSON.stringify(statusBody)}`,
        )
      }
    }
    if (!finished) {
      throw new Error(
        `Timed out waiting for Chrome Web Store async upload validation after ${pollAttempts} polls.`,
      )
    }
  } else if (uploadState && uploadState !== "SUCCEEDED") {
    throw new Error(
      `Chrome Web Store upload returned unexpected state ${uploadState}: ${JSON.stringify(uploadBody)}`,
    )
  }

  // 3. Submit the uploaded package for Chrome Web Store review and publishing.
  const publishUrl = `${baseRoot}/v2/${resourceName}:publish`
  const publishResponse = await fetchImpl(publishUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cleanToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ publishType }),
  })
  const publishBody = parseJsonResponse(await publishResponse.text(), "Chrome Web Store publish")
  if (!publishResponse.ok) {
    throw new Error(formatApiError("Chrome Web Store publish", publishResponse.status, publishBody))
  }

  log(
    `[chrome-web-store] Publish submitted for ${cleanItemId}: state=${publishBody.state || "SUBMITTED"}`,
  )
  return {
    upload: uploadBody,
    publish: publishBody,
    sha256,
  }
}

async function main() {
  const publisherId = String(process.env.CHROME_WEB_STORE_PUBLISHER_ID || "").trim()
  const itemId = String(process.env.CHROME_WEB_STORE_ITEM_ID || "").trim()
  const zipPath = resolve(String(process.env.CHROME_ZIP_PATH || "").trim())
  if (!process.env.CHROME_ZIP_PATH || !existsSync(zipPath)) {
    throw new Error(
      `Expected Chrome package ZIP does not exist: ${process.env.CHROME_ZIP_PATH || "(missing)"}`,
    )
  }
  const credentials = parseServiceAccountCredentials(
    process.env.CHROME_WEB_STORE_SERVICE_ACCOUNT_JSON,
  )
  const accessToken = await getChromeWebStoreAccessToken(credentials)
  const zipBytes = readFileSync(zipPath)
  await publishToChromeWebStore({
    publisherId,
    itemId,
    zipBytes,
    accessToken,
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[chrome-web-store] ${error?.message || error}`)
    process.exit(1)
  })
}
