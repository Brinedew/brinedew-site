import assert from "node:assert/strict"
import test from "node:test"
import {
  parseServiceAccountCredentials,
  publishToChromeWebStore,
} from "./publish-iconoplasm-chrome.mjs"

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(body)
    },
  }
}

test("parseServiceAccountCredentials rejects missing or malformed service account JSON", () => {
  assert.throws(() => parseServiceAccountCredentials(""), /CHROME_WEB_STORE_SERVICE_ACCOUNT_JSON/)
  assert.throws(() => parseServiceAccountCredentials("{not-json"), /not valid JSON/)
  assert.throws(() => parseServiceAccountCredentials('{"client_email":"nope"}'), /private_key/)

  const parsed = parseServiceAccountCredentials(
    JSON.stringify({
      client_email: "cws-publisher@brinedew.iam.gserviceaccount.com",
      private_key: "-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----\n",
    }),
  )
  assert.equal(parsed.client_email, "cws-publisher@brinedew.iam.gserviceaccount.com")
})

test("publishToChromeWebStore uploads ZIP and publishes immediately on synchronous SUCCEEDED", async () => {
  const requests = []
  const result = await publishToChromeWebStore({
    publisherId: "pub-123",
    itemId: "hphoofaocpclmdnhknicfpfjleifpppj",
    zipBytes: new Uint8Array([80, 75, 3, 4]),
    accessToken: "test-token",
    log() {},
    async fetchImpl(url, init) {
      requests.push({ url, method: init.method, headers: init.headers, body: init.body })
      if (url.endsWith(":upload")) {
        return jsonResponse(200, {
          name: "publishers/pub-123/items/hphoofaocpclmdnhknicfpfjleifpppj",
          itemId: "hphoofaocpclmdnhknicfpfjleifpppj",
          crxVersion: "0.5.12",
          uploadState: "SUCCEEDED",
        })
      }
      if (url.endsWith(":publish")) {
        return jsonResponse(200, {
          name: "publishers/pub-123/items/hphoofaocpclmdnhknicfpfjleifpppj",
          itemId: "hphoofaocpclmdnhknicfpfjleifpppj",
          state: "PENDING_REVIEW",
        })
      }
      throw new Error(`Unexpected URL: ${url}`)
    },
  })

  assert.equal(requests.length, 2)
  assert.equal(
    requests[0].url,
    "https://chromewebstore.googleapis.com/upload/v2/publishers/pub-123/items/hphoofaocpclmdnhknicfpfjleifpppj:upload",
  )
  assert.equal(requests[0].method, "POST")
  assert.equal(requests[0].headers.Authorization, "Bearer test-token")
  assert.equal(requests[0].headers["Content-Type"], "application/zip")
  assert.equal(
    requests[1].url,
    "https://chromewebstore.googleapis.com/v2/publishers/pub-123/items/hphoofaocpclmdnhknicfpfjleifpppj:publish",
  )
  assert.deepEqual(JSON.parse(requests[1].body), { publishType: "DEFAULT_PUBLISH" })
  assert.equal(result.publish.state, "PENDING_REVIEW")
})

test("publishToChromeWebStore polls fetchStatus when upload processes asynchronously", async () => {
  let statusPolls = 0
  let sleeps = 0
  const result = await publishToChromeWebStore({
    publisherId: "pub-123",
    itemId: "hphoofaocpclmdnhknicfpfjleifpppj",
    zipBytes: new Uint8Array([80, 75, 3, 4]),
    accessToken: "test-token",
    pollIntervalMs: 1,
    log() {},
    async sleepImpl() {
      sleeps += 1
    },
    async fetchImpl(url) {
      if (url.endsWith(":upload")) {
        return jsonResponse(200, { uploadState: "IN_PROGRESS" })
      }
      if (url.endsWith(":fetchStatus")) {
        statusPolls += 1
        return jsonResponse(200, {
          lastAsyncUploadState: statusPolls < 2 ? "IN_PROGRESS" : "SUCCEEDED",
        })
      }
      if (url.endsWith(":publish")) {
        return jsonResponse(200, { state: "PENDING_REVIEW" })
      }
      throw new Error(`Unexpected URL: ${url}`)
    },
  })

  assert.equal(statusPolls, 2)
  assert.equal(sleeps, 2)
  assert.equal(result.publish.state, "PENDING_REVIEW")
})

test("publishToChromeWebStore cancels a pending in-review submission and retries upload once", async () => {
  const requests = []
  let uploads = 0
  let sleeps = 0
  const result = await publishToChromeWebStore({
    publisherId: "pub-123",
    itemId: "hphoofaocpclmdnhknicfpfjleifpppj",
    zipBytes: new Uint8Array([80, 75, 3, 4]),
    accessToken: "test-token",
    pollIntervalMs: 1,
    log() {},
    async sleepImpl() {
      sleeps += 1
    },
    async fetchImpl(url, init) {
      requests.push({ url, method: init.method })
      if (url.endsWith(":upload")) {
        uploads += 1
        if (uploads === 1) {
          return jsonResponse(400, {
            error: {
              code: 400,
              message: "You may not edit or publish an item that is in review.",
              status: "FAILED_PRECONDITION",
              details: [{ reason: "NOT_UPDATEABLE" }],
            },
          })
        }
        return jsonResponse(200, { crxVersion: "0.5.14", uploadState: "SUCCEEDED" })
      }
      if (url.endsWith(":cancelSubmission")) {
        return jsonResponse(200, {})
      }
      if (url.endsWith(":publish")) {
        return jsonResponse(200, { state: "PENDING_REVIEW" })
      }
      throw new Error(`Unexpected URL: ${url}`)
    },
  })

  assert.equal(uploads, 2)
  assert.equal(sleeps, 1)
  assert.deepEqual(
    requests.map((r) => r.url.split(":").pop()),
    ["upload", "cancelSubmission", "upload", "publish"],
  )
  assert.equal(result.upload.crxVersion, "0.5.14")
  assert.equal(result.publish.state, "PENDING_REVIEW")
})

test("publishToChromeWebStore surfaces API upload and publish failures cleanly", async () => {
  await assert.rejects(
    publishToChromeWebStore({
      publisherId: "pub-123",
      itemId: "hphoofaocpclmdnhknicfpfjleifpppj",
      zipBytes: new Uint8Array([1, 2, 3]),
      accessToken: "test-token",
      log() {},
      async fetchImpl() {
        return jsonResponse(400, { error: { message: "Invalid manifest version" } })
      },
    }),
    /Chrome Web Store upload failed with HTTP 400/,
  )

  await assert.rejects(
    publishToChromeWebStore({
      publisherId: "pub-123",
      itemId: "hphoofaocpclmdnhknicfpfjleifpppj",
      zipBytes: new Uint8Array([1, 2, 3]),
      accessToken: "test-token",
      pollIntervalMs: 1,
      log() {},
      async sleepImpl() {},
      async fetchImpl(url) {
        if (url.endsWith(":upload")) return jsonResponse(200, { uploadState: "IN_PROGRESS" })
        if (url.endsWith(":fetchStatus")) {
          return jsonResponse(200, { lastAsyncUploadState: "FAILED" })
        }
        throw new Error(`Unexpected URL: ${url}`)
      },
    }),
    /async package validation failed/,
  )
})
