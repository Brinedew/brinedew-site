// B-839: the caretaker dialog is checked in a real browser, by computed geometry
// and fonts, instead of regexes over CSS and markup. Those regexes failed a pure
// refactor and passed while Close was clipped by 19 px.
//
// Ways the dialog has broken before, each asserted below at 400 and 1280 px, in
// light and dark:
// 1. the dialog is wider than the viewport;
// 2. the footer overflows horizontally;
// 3. a button sits outside the dialog (the clipped Close);
// 4. a button falls back from IBM Plex Mono;
// 5. the title renders in the blog serif;
// 6. the title and the Close button overlap;
// 7. a button label wraps onto a second line.
// B-1398: the Tags pane must fill the modal width (no dead right column from the
// retired two-pane editor grid), render all 12 categories, never scroll sideways,
// and fit without a vertical scroll at desktop 1280x860 for a full tag set.
// The sidebar's caretaker film, before it, is checked for:
// 8. painting part by part: ladder bands with no film behind them, the
//    portrait or the marker hand arriving after the rest, or the panel
//    jumping when the film lands (owner, 2026-10-29).
//
// Needs `pnpm run build` (public-iconoplasm-edge) and an installed Chrome.
// Screenshots and the measured geometry land in artifacts/e2e/.
// E2E scope: quartz shared/ content/apps/ scripts/prepare-iconoplasm-edge-assets.mjs !quartz/static/geneguessr/ !quartz/static/iconoplasm/admin !quartz/static/iconoplasm/caretaker-admin !workers/iconoplasm-admin !workers/iconoplasm-caretaker-admin
import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"

import { HOST, OUT, VIEWPORTS, launchChrome, routeProduction, startSite } from "./harness.mjs"

// TP53's live 12-category tag set (835 characters, 49 tags), the exact set in
// the B-1398 owner screenshot, so the geometry test measures the real height.
const TAG_FIELDS = {
  archetype: ["female_sovereign", "final_arbiter", "dark_fantasy_ruler", "war_weary_ruler"],
  body: ["black_skin"],
  face: [
    "aristocratic_face",
    "sharp_bone_structure",
    "facial_scars",
    "glowing_ember_red_eyes",
    "tired_eyes",
  ],
  hair: ["long_hair", "sleek_hair", "obsidian_hair", "midnight_black_hair", "swept_back_hair"],
  outfit: [
    "napoleonic_hussar_dress_uniform",
    "braided_frogging",
    "gold_fringed_epaulets",
    "striped_military_trousers",
    "black_cavalry_boots",
    "black_gloves",
  ],
  accessories: ["crown", "medals", "duty_belt", "unsheathed_saber", "scabbards"],
  fantastical: ["dark_fantasy_realm", "doomsday_judgment", "dying_world", "oppressive_aura"],
  action: [
    "seated",
    "reclining",
    "deliberating",
    "looking_down",
    "resting_saber_on_lap",
    "weighing_fate",
  ],
  pose: [
    "weary_regal_dominance",
    "cold_weary_gravity",
    "quiet_fateful_contemplation",
    "intimidating_presence",
    "chiaroscuro_lighting",
    "shadowy_atmosphere",
  ],
  signature: [
    "vallary_crown",
    "shearwater_black_skin",
    "doomsday_judge",
    "hussar_sovereign",
    "crooked_crown",
    "surrendered_sabers",
  ],
  background: [],
  composition: [],
}
const TAGS_TEXT = Object.values(TAG_FIELDS).flat().join(", ")

const DOSSIER = {
  gene: { gene_id: "gene_tp53", symbol: "TP53" },
  viewer: { is_caretaker: true, can_edit: true, can_accept: false, suspended: false },
  assignment: {
    caretaker_assignment_id: "assignment_tp53",
    assignment_version: 3,
    status: "active",
    leave_policy: "retain",
  },
  head: {
    head_version: 4,
    gene_revision: 9,
    canonical_selection_id: "selection_4",
    canonical_revision_id: "revision_2",
  },
  manifestations: [
    {
      manifestation_id: "manifestation_current",
      author_is_viewer: true,
      belongs_to_current_assignment: true,
      can_withdraw: true,
      status: "active",
      row_version: 2,
      manifestation_head_revision_id: "revision_2",
      revisions: [
        {
          manifestation_revision_id: "revision_2",
          revision_number: 2,
          lifecycle: "active",
          fields: TAG_FIELDS,
          derivative: { manifestation_derivative_id: "revision_2", body_available: true },
        },
        {
          manifestation_revision_id: "revision_1",
          revision_number: 1,
          lifecycle: "active",
          fields: { archetype: ["guardian"], outfit: ["lab coat"] },
          derivative: { manifestation_derivative_id: "revision_1", body_available: true },
        },
      ],
    },
    {
      manifestation_id: "manifestation_seed",
      origin: "system_seed",
      author_is_viewer: false,
      can_withdraw: false,
      status: "active",
      revisions: [],
    },
  ],
}

function measure() {
  const rect = (el) => el && el.getBoundingClientRect()
  const dialog = document.querySelector(".icono-caretaker-dialog[open]")
  const footer = document.querySelector(".icono-caretaker-dialog .icono-dialog__footer")
  const title = document.querySelector(".icono-caretaker-dialog .icono-dialog__title")
  const close = document.querySelector(".icono-caretaker-dialog .icono-dialog__close")
  const d = rect(dialog)
  const buttons = [...dialog.querySelectorAll("button, .icono-button")]
    .filter((el) => el.offsetParent)
    .map((el) => {
      const r = rect(el)
      const range = document.createRange()
      range.selectNodeContents(el)
      const lineTops = new Set([...range.getClientRects()].map((line) => Math.round(line.top)))
      return {
        lines: lineTops.size,
        text: el.textContent.trim().slice(0, 24),
        font: getComputedStyle(el).fontFamily,
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        icon: el === close,
        // Tag chip labels are content: a long tag name may wrap on a phone.
        tagChip: Boolean(el.closest(".icono-caretaker-tag")),
      }
    })
  const t = rect(title)
  const c = rect(close)
  // B-1398: the Tags pane fills the modal body width, not the old grid's first
  // 1.1fr column. Measure against the body's content box (inside its gutters).
  const body = document.querySelector(".icono-caretaker-dialog .icono-dialog__body")
  const tagsPane = document.querySelector(
    '[data-icono-caretaker-tabpanel="manifestation"] .icono-caretaker-pane--tags',
  )
  const tagScroll = document.querySelector(".icono-caretaker-tag-scroll")
  const bodyStyle = body ? getComputedStyle(body) : null
  const bodyRect = rect(body)
  const paneRect = rect(tagsPane)
  const scrollRect = rect(tagScroll)
  const bodyContentWidth = bodyRect
    ? bodyRect.width - parseFloat(bodyStyle.paddingLeft) - parseFloat(bodyStyle.paddingRight)
    : 0
  return {
    viewport: innerWidth,
    theme: document.documentElement.getAttribute("saved-theme"),
    dialog: { left: d.left, right: d.right, top: d.top, bottom: d.bottom },
    footerOverflow: footer ? footer.scrollWidth - footer.clientWidth : 0,
    titleFont: title ? getComputedStyle(title).fontFamily : null,
    // Headless Chrome hides scrollbars, so geometry cannot see this one: on
    // Windows the tab bar drew an empty scrollbar track under the tabs.
    tabsScrollbar: getComputedStyle(document.querySelector(".icono-caretaker-tabs")).scrollbarWidth,
    // The tag panel scrolls vertically only; overflow-x:auto drew an empty bar.
    tagScrollOverflowX: (() => {
      const tags = document.querySelector(".icono-caretaker-tag-scroll")
      return tags ? getComputedStyle(tags).overflowX : "hidden"
    })(),
    tagPaneWidth: paneRect ? paneRect.width : 0,
    bodyContentWidth,
    tagPaneFill: bodyContentWidth && paneRect ? paneRect.width / bodyContentWidth : 0,
    tagCategories: tagScroll ? tagScroll.querySelectorAll(".icono-caretaker-tag-row").length : 0,
    tagListSidewaysOverflow: tagScroll ? tagScroll.scrollWidth - tagScroll.clientWidth : 0,
    tagScrollOverflowY: tagScroll ? tagScroll.scrollHeight - tagScroll.clientHeight : 0,
    tagScrollInsideBody: tagScroll && bodyRect ? scrollRect.bottom <= bodyRect.bottom + 1 : false,
    titleCloseOverlap:
      t && c
        ? !(t.right <= c.left || c.right <= t.left || t.bottom <= c.top || c.bottom <= t.top)
        : false,
    buttons,
  }
}

// B-862: a caretaker reaches their tools by clicking their own badge in the gene
// toolbar, not by reading a sentence that says where to go. Fails if the chip is
// not a button, lacks the Caretaker badge, or clicking it does not open the panel.
test("the caretaker's own toolbar badge opens the caretaker panel", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  const { server, origin } = await startSite()
  mkdirSync(OUT, { recursive: true })
  try {
    for (const [width, height, name] of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width, height } })
      await routeProduction(context, origin, (pathname, request) => {
        if (pathname === "/api/auth/me") {
          return {
            authenticated: true,
            user: {
              id: "u1",
              user_id: "u1",
              account_id: "u1",
              username: "e2e",
              avatar_url: "/api/avatar?src=e2e",
            },
          }
        }
        if (pathname === "/api/iconoplasm/caretaker/me") {
          return {
            ok: true,
            caretaker: {
              caretaker_assignment_id: "assignment_tp53",
              canonical_symbol: "TP53",
              assignment_status: "active",
              href: "/gene/TP53",
              unread_comment_count: 2,
              supervote_active: false,
            },
          }
        }
        if (pathname.startsWith("/api/iconoplasm/caretaker/")) {
          return request.method() === "GET" ? DOSSIER : { ok: true }
        }
        return undefined
      })
      // The film is one object, so it appears whole (owner, 2026-10-29). The
      // portrait comes late here, and every film the sidebar puts on the page
      // is recorded as it lands: an empty place first, then the finished film
      // with its print and its marker hand already there.
      await context.route(
        (url) => url.pathname.startsWith("/portraits/"),
        async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 1_500))
          return route.fallback()
        },
      )
      await context.addInitScript(() => {
        window.__films = []
        new MutationObserver(() => {
          for (const film of document.querySelectorAll(
            "[data-icono-caretaker-assignment] .icono-film",
          )) {
            if (film.__seen) continue
            film.__seen = true
            const photo = film.querySelector(".icono-film__photo")
            const box = film.getBoundingClientRect()
            window.__films.push({
              pending: film.classList.contains("icono-film--pending"),
              photo: photo ? photo.complete && photo.naturalWidth > 0 : null,
              marker: document.fonts.check('22px "Permanent Marker"'),
              size: [Math.round(box.width), Math.round(box.height)],
            })
          }
        }).observe(document, { childList: true, subtree: true })
      })
      const page = await context.newPage()
      await page.goto(`${HOST}/gene/TP53`)
      if (name === "desktop") {
        // B-996: the sidebar shows the gene's own caretaker film: the period ladder's
        // nine bands, the gene's lane, and the symbol in wax marker. No chips, no
        // instruction sentence.
        await page.waitForSelector(
          "[data-icono-caretaker-assignment] .icono-film:not(.icono-film--pending)",
          { timeout: 30_000 },
        )
        const films = await page.evaluate(() => window.__films)
        const whole = films.filter((film) => !film.pending)
        assert.ok(
          films[0]?.pending,
          `sidebar: the film's place came first: ${JSON.stringify(films)}`,
        )
        assert.ok(
          whole.every((film) => film.photo === true && film.marker),
          `sidebar: every film landed with its print and marker hand: ${JSON.stringify(films)}`,
        )
        assert.deepEqual(
          films[0].size,
          whole[0].size,
          "sidebar: the empty place is the film's size",
        )
        const symbol = await page.textContent(".icono-film__symbol")
        assert.equal(symbol.replace(/\s+/g, ""), "TP53", "sidebar: symbol written on the print")
        // The lanes are exposed film: each is a rendered mask over the ink, so count the
        // ladder's bands in the mask itself, as a reader would see them, not in the DOM.
        const ladder = await page.$eval(".icono-film__lane--marker", async (lane) => {
          const style = getComputedStyle(lane)
          const url = (style.maskImage || style.webkitMaskImage || "").match(/url\("?(.*?)"?\)/)
          if (!url) return { peaks: 0, maxDensity: 0, ink: style.backgroundColor }
          const image = new Image()
          image.src = url[1]
          await image.decode()
          const canvas = document.createElement("canvas")
          canvas.width = image.width
          canvas.height = image.height
          const ctx = canvas.getContext("2d")
          ctx.drawImage(image, 0, 0)
          const column = ctx.getImageData(Math.floor(image.width / 2), 0, 1, image.height).data
          let peaks = 0
          let inside = false
          let maxDensity = 0
          for (let y = 0; y < image.height; y++) {
            const density = column[y * 4 + 3] / 255
            maxDensity = Math.max(maxDensity, density)
            if (!inside && density > 0.5) peaks++
            inside = inside ? density > 0.3 : density > 0.5
          }
          return { peaks, maxDensity, ink: style.backgroundColor }
        })
        assert.equal(ladder.peaks, 9, "sidebar: Broad Range ladder has nine bands")
        // A malformed colour once dropped the bands' paint while they stayed in the DOM;
        // here the bands must be dense in the mask and the ink must be an opaque colour.
        assert.ok(ladder.maxDensity > 0.8, `sidebar: ladder bands paint (${ladder.maxDensity})`)
        assert.match(ladder.ink, /^rgb\(\d+, \d+, \d+\)$/, "sidebar: lane ink is opaque")
        const print = await page.textContent("[data-icono-caretaker-assignment] .icono-film")
        assert.doesNotMatch(
          print,
          /10×|long-press|Your gene/i,
          "sidebar: nothing written on the print",
        )
        // Owner, 2026-10-21: an unused supervote shows as its own row under the print,
        // which tells the caretaker how to give it.
        const hint = await page.textContent("[data-icono-caretaker-supervote-hint]")
        assert.match(
          hint,
          /Super vote\s*Long-press a vote on TP53/,
          "sidebar: unused supervote row",
        )
      }
      const badge = await page.waitForSelector("button[data-icono-caretaker-open]", {
        timeout: 30_000,
      })
      assert.match(await badge.textContent(), /Caretaker/, `${name}: badge text`)
      assert.equal(
        await page.$(".icono-caretaker-dialog[open]"),
        null,
        `${name}: panel opened by itself`,
      )
      await page.screenshot({ path: path.join(OUT, `caretaker-entry-${name}.png`) })
      await badge.click()
      await page.waitForSelector(".icono-caretaker-dialog[open]", { timeout: 10_000 })
      await page.screenshot({ path: path.join(OUT, `caretaker-badge-${name}.png`) })
      await context.close()
    }
  } finally {
    server.close()
    await browser.close()
  }
})

test("the caretaker dialog fits, uses the UI fonts and never clips its buttons", async (t) => {
  const browser = await launchChrome(t)
  if (!browser) return
  const { server, origin } = await startSite()
  mkdirSync(OUT, { recursive: true })
  const report = []
  try {
    for (const [width, height, name] of VIEWPORTS) {
      for (const theme of ["light", "dark"]) {
        const context = await browser.newContext({ viewport: { width, height } })
        await context.addInitScript((value) => localStorage.setItem("theme", value), theme)
        await routeProduction(context, origin, (pathname, request) => {
          if (!pathname.startsWith("/api/iconoplasm/caretaker/")) return undefined
          if (request.method() !== "GET") return { ok: true }
          if (/\/derivatives\/[^/]+\/body$/.test(pathname)) {
            return { tags: { tags_text: TAGS_TEXT, fields_json: TAG_FIELDS } }
          }
          return DOSSIER
        })
        const page = await context.newPage()
        await page.goto(`${HOST}/gene/TP53?caretaker=open`)
        await page.waitForSelector(".icono-caretaker-dialog[open]", { timeout: 30_000 })
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({ path: path.join(OUT, `caretaker-${name}-${theme}.png`) })
        const m = await page.evaluate(measure)
        report.push({ name, theme, ...m })
        const where = `${name}/${theme}`
        assert.ok(m.dialog.left >= 0 && m.dialog.right <= m.viewport + 0.5, `${where}: dialog fits`)
        assert.ok(m.footerOverflow <= 1, `${where}: footer overflows by ${m.footerOverflow}px`)
        for (const button of m.buttons) {
          assert.ok(
            button.left >= m.dialog.left - 0.5 && button.right <= m.dialog.right + 0.5,
            `${where}: "${button.text}" sits outside the dialog`,
          )
          if (!button.icon) {
            assert.match(button.font, /IBM Plex Mono/, `${where}: "${button.text}" font`)
          }
          if (!button.icon && !button.tagChip) {
            assert.ok(
              button.lines <= 1,
              `${where}: "${button.text}" wraps onto ${button.lines} lines`,
            )
          }
        }
        assert.doesNotMatch(String(m.titleFont), /Crimson/, `${where}: title in blog serif`)
        assert.equal(m.titleCloseOverlap, false, `${where}: title overlaps Close`)
        assert.equal(m.tabsScrollbar, "none", `${where}: the tab bar draws a scrollbar`)
        // Desktop scrolls vertically (overflow-x hidden); phones don't scroll the
        // panel at all (visible). Either way, no sideways scrollbar.
        assert.equal(
          ["hidden", "visible", "clip"].includes(m.tagScrollOverflowX),
          true,
          `${where}: the tag panel scrolls sideways (${m.tagScrollOverflowX})`,
        )
        // B-1398: the Tags pane fills the modal body width at every size — no
        // dead right column from the old two-pane grid — and all 12 categories render.
        assert.ok(
          m.tagPaneFill >= 0.98,
          `${where}: Tags pane fills ${(m.tagPaneFill * 100).toFixed(1)}% of the body width (${m.tagPaneWidth} of ${m.bodyContentWidth}px)`,
        )
        assert.equal(m.tagCategories, 12, `${where}: all 12 tag categories render`)
        assert.ok(
          m.tagListSidewaysOverflow <= 1,
          `${where}: the tag list overflows sideways by ${m.tagListSidewaysOverflow}px`,
        )
        if (name === "desktop") {
          // Desktop uses the fixed frame with the tag list scrolling inside the
          // body only when it overflows; TP53's 835-character tag set fits whole.
          assert.equal(
            m.tagScrollInsideBody,
            true,
            `${where}: the tag list scroll area extends past the dialog body`,
          )
          assert.ok(
            m.tagScrollOverflowY <= 1,
            `${where}: a full tag set scrolls vertically on desktop by ${m.tagScrollOverflowY}px`,
          )
        }
        await context.close()
      }
    }
  } finally {
    writeFileSync(path.join(OUT, "caretaker-dialog-geometry.json"), JSON.stringify(report, null, 2))
    server.close()
    await browser.close()
  }
})
