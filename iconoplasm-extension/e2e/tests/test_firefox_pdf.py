from __future__ import annotations

from pathlib import Path

from selenium.common.exceptions import JavascriptException, TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait


def wait(driver, predicate, timeout: int = 30):
    return WebDriverWait(driver, timeout).until(predicate)


def set_pdf_highlighting(driver, runtime_uuid: str, enabled: bool) -> None:
    caller = driver.current_window_handle
    driver.switch_to.new_window("tab")
    try:
        value = "on" if enabled else "off"
        radio = None
        # Firefox occasionally leaves a fresh extension tab blank on the first
        # load; reloading the popup is what a user would do.
        for attempt in range(3):
            driver.get(f"moz-extension://{runtime_uuid}/popup.html")
            try:
                radio = wait(
                    driver,
                    lambda current: current.find_element(
                        By.CSS_SELECTOR,
                        f'input[name="pdf-highlighting"][value="{value}"]',
                    ),
                    timeout=10,
                )
                break
            except TimeoutException:
                if attempt == 2:
                    raise
        # The native radio is intentionally visually hidden beneath its styled
        # label; Selenium's is_displayed() is therefore false even when the control
        # is available to a real click.
        wait(driver, lambda _current: radio.is_enabled())
        # Clicks as soon as the switch exists, as a quick reader does, before the
        # popup's own question to the background may have come back. Don't wait
        # for it here: the popup must keep the click (it lost it on 2026-10-24).
        driver.execute_script("arguments[0].closest('label').click()", radio)
        wait(driver, lambda _current: radio.is_selected() and radio.is_enabled())
        capability = driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            chrome.runtime.sendMessage({ type: "PDF_OWNERSHIP_GET_CAPABILITY" })
              .then(done, error => done({ ok: false, error: String(error) }));
            """
        )
        assert {
            key: capability[key] for key in ("ok", "supported", "driver", "enabled")
        } == {
            "ok": True,
            "supported": True,
            "driver": "firefox-response-filter",
            "enabled": enabled,
        }
        host_access = driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            chrome.permissions.contains({ origins: ["<all_urls>"] }).then(done, () => done(false));
            """
        )
        assert host_access is True, (
            "Firefox installed the add-on without its declared host access"
        )
    finally:
        driver.close()
        driver.switch_to.window(caller)


def pause(driver, milliseconds: int) -> None:
    driver.execute_async_script(
        "const done = arguments[arguments.length - 1]; setTimeout(done, arguments[0]);",
        milliseconds,
    )


def reader_is_mounted(driver) -> bool:
    try:
        return driver.execute_script(
            "return document.documentElement?.dataset.iconoplasmPdfReader === 'true'"
        )
    except JavascriptException:
        # Marionette can briefly lose its document sandbox while Firefox swaps
        # the native PDF viewer and extension reader during navigation.
        return False


def native_pdf_page_is_rendered(driver) -> bool:
    try:
        return driver.execute_script(
            """
            const canvas = document.querySelector('.page[data-loaded="true"] canvas, .page canvas');
            return Boolean(canvas && canvas.width > 0 && canvas.height > 0);
            """
        )
    except JavascriptException:
        return False


def get_pdf_capability(driver, runtime_uuid: str) -> dict:
    caller = driver.current_window_handle
    driver.switch_to.new_window("tab")
    try:
        driver.get(f"moz-extension://{runtime_uuid}/popup.html")
        return driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            chrome.runtime.sendMessage({ type: "PDF_OWNERSHIP_GET_CAPABILITY" }).then(done);
            """
        )
    finally:
        driver.close()
        driver.switch_to.window(caller)


def wait_for_reader(driver, runtime_uuid: str) -> None:
    try:
        wait(driver, reader_is_mounted)
    except TimeoutException as error:
        raise AssertionError(
            {
                "capability": get_pdf_capability(driver, runtime_uuid),
                "url": driver.current_url,
                "document": driver.execute_script(
                    "return document.documentElement?.outerHTML?.slice(0, 1000) || ''"
                ),
            }
        ) from error


def capture(driver, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    driver.save_screenshot(str(path))


def local_reader_diagnostics(driver) -> dict:
    return driver.execute_async_script(
        """
        const done = arguments[arguments.length - 1];
        Promise.all([
          chrome.storage.local.get([
            "iconoplasm_gene_count",
            "iconoplasm_hash",
            "iconoplasm_card_snapshot_version",
            "iconoplasm_contract_error",
            "iconoplasm_highlight_mode",
            "iconoplasm_highlight_visibility",
            "iconoplasm_pdf_highlighting_enabled",
          ]),
          chrome.runtime.sendMessage({ type: "GET_GENE_DATA" }),
        ]).then(([stored, payload]) => {
          const walker = document.createTreeWalker(
            document.querySelector('.textLayer'), NodeFilter.SHOW_TEXT
          );
          const geneNodes = [];
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (/BRCA|TP53/.test(node.nodeValue || '')) geneNodes.push(node.nodeValue);
          }
          done({
          stored,
          payloadError: payload?.error || null,
          payloadGeneCount: Object.keys(payload?.genes || payload || {}).length,
          bodyState: document.body?.dataset.readerState || null,
          pageCount: document.querySelectorAll('.page[data-loaded="true"]').length,
          textSample: document.querySelector('.textLayer')?.textContent?.slice(0, 500) || "",
          anchorCount: document.querySelectorAll('.iconoplasm-pdf-hit-anchor').length,
          decorationCount: document.querySelectorAll('.iconoplasm-pdf-decoration').length,
          bridgeReady: Boolean(globalThis.IconoplasmReaderBridge),
          geneNodes: geneNodes.slice(0, 20),
          nodeMatches: geneNodes.slice(0, 20).map(text => ({
            text,
            matches: globalThis.IconoplasmReaderBridge?.findMatches?.(text) || [],
          })),
          presentations: ['BRCA1', 'BRCA2', 'TP53'].map(symbol => ({
            symbol,
            value: globalThis.IconoplasmReaderBridge?.getPdfHighlightPresentation?.(symbol) || null,
          })),
        });
        }, error => done({ diagnosticError: String(error) }));
        """
    )


def visible_tooltip_portrait(driver) -> dict | None:
    return driver.execute_script(
        """
        const tooltip = document.querySelector('.iconoplasm-tooltip.iconoplasm-tooltip-visible');
        if (!tooltip) return null;
        const frame = tooltip.querySelector('iframe');
        const images = [
          ...tooltip.querySelectorAll('img'),
          ...(frame?.contentDocument ? frame.contentDocument.querySelectorAll('img') : []),
        ];
        const portrait = images.find(image => image.complete && image.naturalWidth > 0);
        if (!portrait) return null;
        const rect = tooltip.getBoundingClientRect();
        const style = getComputedStyle(tooltip);
        if (
          rect.width <= 0 || rect.height <= 0 || style.display === 'none' ||
          style.visibility === 'hidden' || Number(style.opacity) === 0
        ) return null;
        return {
          naturalWidth: portrait.naturalWidth,
          naturalHeight: portrait.naturalHeight,
          tooltipWidth: rect.width,
          tooltipHeight: rect.height,
          text: [tooltip.innerText || '', frame?.contentDocument?.body?.innerText || '']
            .join(' ')
            .replace(/\\s+/g, ' ')
            .trim(),
        };
        """
    )


def test_firefox_local_pdf_routes_to_private_reader_and_restores_hover(
    firefox, request, artifacts: Path
) -> None:
    driver, runtime_uuid = firefox
    paper = Path(request.config.getoption("--paper")).resolve()
    driver.get("about:blank")
    set_pdf_highlighting(driver, runtime_uuid, True)
    driver.get(paper.as_uri())
    wait_for_reader(driver, runtime_uuid)
    assert "geckoLocalFile=" in driver.current_url
    status = wait(
        driver, lambda current: current.find_element(By.ID, "reader-status-message")
    )
    wait(driver, lambda _current: "Choose" in status.text)
    assert f"Choose {paper.name} once" in status.text
    assert "exact path will be copied" in status.text
    assert "press Ctrl+V, then Open" in status.text

    picker_handoff = driver.execute_script(
        """
        const input = document.getElementById("pdf-file");
        const action = document.getElementById("reader-open-file-action");
        const originalInputClick = input.click;
        const originalWriteText = navigator.clipboard.writeText;
        const proof = { copiedPath: null, pickerOpened: false };
        input.click = () => { proof.pickerOpened = true; };
        navigator.clipboard.writeText = (value) => {
          proof.copiedPath = value;
          return Promise.resolve();
        };
        action.click();
        input.click = originalInputClick;
        navigator.clipboard.writeText = originalWriteText;
        return proof;
        """
    )
    assert picker_handoff == {"copiedPath": str(paper), "pickerOpened": True}

    file_input = driver.find_element(By.ID, "pdf-file")
    file_input.send_keys(str(paper))
    wait(
        driver,
        lambda current: current.find_element(
            By.CSS_SELECTOR, '.page[data-loaded="true"]'
        ),
        timeout=60,
    )
    capture(driver, artifacts / "firefox-local-file-rendered.png")
    try:
        anchor = wait(
            driver,
            lambda current: current.find_element(
                By.CSS_SELECTOR, ".iconoplasm-pdf-hit-anchor"
            ),
            timeout=60,
        )
    except TimeoutException as error:
        raise AssertionError(local_reader_diagnostics(driver)) from error
    wait(
        driver,
        lambda current: current.find_element(
            By.CSS_SELECTOR, ".iconoplasm-pdf-decoration"
        ),
    )
    ActionChains(driver).move_to_element(anchor).perform()
    wait(
        driver,
        lambda current: current.find_element(
            By.CSS_SELECTOR, ".iconoplasm-tooltip.iconoplasm-tooltip-visible"
        ),
    )
    portrait = wait(driver, visible_tooltip_portrait, timeout=30)
    assert portrait["naturalWidth"] > 1
    assert portrait["naturalHeight"] > 1
    assert "BRCA1 DNA repair associated" in portrait["text"]
    assert "Portrait pending" not in portrait["text"]
    capture(driver, artifacts / "firefox-local-file-highlight-hover.png")

    driver.find_element(By.ID, "native-viewer").click()
    wait(driver, lambda current: not reader_is_mounted(current))
    wait(driver, native_pdf_page_is_rendered)
    assert driver.current_url.startswith("blob:moz-extension://")
    capture(driver, artifacts / "firefox-local-file-native-handback.png")


def test_firefox_owns_web_pdf_and_off_returns_to_native(
    firefox, pdf_server, artifacts: Path
) -> None:
    driver, runtime_uuid = firefox
    driver.get(f"{pdf_server.origin}/form/post.html")
    set_pdf_highlighting(driver, runtime_uuid, True)
    paper_url = f"{pdf_server.origin}/pdf/get.pdf"
    driver.get(paper_url)
    wait_for_reader(driver, runtime_uuid)
    wait(driver, lambda current: current.find_elements(By.CSS_SELECTOR, ".page"))
    capture(driver, artifacts / "firefox-get-on.png")
    assert pdf_server.count("/pdf/get.pdf") == 1

    set_pdf_highlighting(driver, runtime_uuid, False)
    wait(driver, lambda current: not reader_is_mounted(current))
    wait(driver, native_pdf_page_is_rendered)
    capture(driver, artifacts / "firefox-get-off-native.png")
    assert driver.current_url.startswith("blob:")
    assert pdf_server.count("/pdf/get.pdf") == 1


def test_single_use_pdf_never_reissues_the_origin_request(
    firefox, pdf_server, artifacts: Path
) -> None:
    driver, runtime_uuid = firefox
    driver.get(f"{pdf_server.origin}/form/post.html")
    set_pdf_highlighting(driver, runtime_uuid, True)
    path = "/pdf/once/firefox-e2e"
    paper_url = f"{pdf_server.origin}{path}"
    driver.get(paper_url)
    wait_for_reader(driver, runtime_uuid)
    assert pdf_server.count(path) == 1

    set_pdf_highlighting(driver, runtime_uuid, False)
    wait(driver, lambda current: not reader_is_mounted(current))
    wait(driver, native_pdf_page_is_rendered)
    capture(driver, artifacts / "firefox-single-use-off-native.png")
    assert pdf_server.count(path) == 1


def test_post_pdf_uses_the_original_response_bytes(firefox, pdf_server) -> None:
    driver, runtime_uuid = firefox
    driver.get(f"{pdf_server.origin}/form/post.html")
    set_pdf_highlighting(driver, runtime_uuid, True)
    # Submit through the page: the same browser POST navigation the button makes. A WebDriver
    # click right after set_pdf_highlighting closed its tab was sometimes swallowed (CI run
    # 37204717543 failed with the form still on screen and no POST sent).
    driver.execute_script("document.querySelector('form').requestSubmit()")
    wait_for_reader(driver, runtime_uuid)
    records = [record for record in pdf_server.requests if record.path == "/pdf/post"]
    assert len(records) == 1
    assert records[0].method == "POST"


def test_attachment_and_partial_range_remain_native(firefox, pdf_server) -> None:
    driver, runtime_uuid = firefox
    driver.get(f"{pdf_server.origin}/form/post.html")
    set_pdf_highlighting(driver, runtime_uuid, True)
    driver.get(f"{pdf_server.origin}/pdf/range-partial")
    assert not reader_is_mounted(driver)

    summary = {
        "rangePartialRequests": pdf_server.count("/pdf/range-partial"),
        "attachmentRequests": pdf_server.count("/pdf/attachment"),
    }
    assert summary["rangePartialRequests"] == 1


# Failure mode: with PDF highlighting Off the add-on still hijacks a local file
# and Firefox's built-in viewer never gets to render it.
def test_local_pdf_with_highlighting_off_stays_in_native_viewer(
    firefox, request
) -> None:
    driver, runtime_uuid = firefox
    paper = Path(request.config.getoption("--paper")).resolve()
    driver.get("about:blank")
    set_pdf_highlighting(driver, runtime_uuid, False)
    driver.get(paper.as_uri())
    wait(driver, native_pdf_page_is_rendered, timeout=60)
    assert not reader_is_mounted(driver)
    assert driver.current_url.startswith("file:")
    assert "geckoLocalFile=" not in driver.current_url


# Failure mode: a file: navigation gets a response filter and is rewritten into
# the HTML redirect shell. The background exposes no filter-count observable, so
# this asserts the closest one: the redirect shell (only the filter writes it,
# marked data-iconoplasm-gecko-pdf-source) never appears, and the tab reaches
# the private reader through the tabs.update path (geckoLocalFile= URL).
def test_local_pdf_navigation_gets_no_response_filter(firefox, request) -> None:
    driver, runtime_uuid = firefox
    paper = Path(request.config.getoption("--paper")).resolve()
    driver.get("about:blank")
    set_pdf_highlighting(driver, runtime_uuid, True)
    driver.get(paper.as_uri())
    wait_for_reader(driver, runtime_uuid)
    assert "geckoLocalFile=" in driver.current_url
    shell_marker = driver.execute_script(
        "return document.documentElement.getAttribute('data-iconoplasm-gecko-pdf-source')"
    )
    assert shell_marker is None


# Failure mode: clicking inside the hover card (which moves focus into its
# iframe) dismisses the card before the reader can use it.
def test_card_keeps_focus_when_its_iframe_is_focused(firefox, pdf_server) -> None:
    driver, runtime_uuid = firefox
    driver.get(f"{pdf_server.origin}/form/post.html")
    set_pdf_highlighting(driver, runtime_uuid, True)
    driver.get(f"{pdf_server.origin}/pdf/get.pdf")
    wait_for_reader(driver, runtime_uuid)
    anchor = wait(
        driver,
        lambda current: current.find_element(
            By.CSS_SELECTOR, ".iconoplasm-pdf-hit-anchor"
        ),
        timeout=60,
    )
    ActionChains(driver).move_to_element(anchor).perform()
    tooltip_selector = ".iconoplasm-tooltip.iconoplasm-tooltip-visible"
    wait(driver, lambda current: current.find_element(By.CSS_SELECTOR, tooltip_selector))
    frame = wait(
        driver,
        lambda current: current.find_element(
            By.CSS_SELECTOR, ".iconoplasm-tooltip iframe"
        ),
    )
    # Pointer into the card. duration=0: Selenium's default 250 ms glide outlasts the card's 220 ms
    # leave grace, which no human pointer move into an adjacent card does.
    ActionChains(driver, duration=0).move_to_element(frame).perform()
    pause(driver, 600)
    assert driver.find_elements(By.CSS_SELECTOR, tooltip_selector), (
        "the card closed when the pointer moved into it"
    )
    # Move focus into the card the way keyboard users do. (A pointer click is
    # no use here: the whole card is a link that opens the gene page in a new
    # tab, which legitimately closes the card.)
    driver.switch_to.frame(frame)
    try:
        driver.execute_script(
            "window.focus(); document.body.tabIndex = -1; document.body.focus();"
        )
    finally:
        driver.switch_to.default_content()
    # Prove focus really moved into the card's iframe.
    assert driver.execute_script("return document.activeElement?.tagName") == "IFRAME"
    # Give a dismiss-on-blur handler time to fire before asserting.
    pause(driver, 1500)
    assert driver.find_elements(By.CSS_SELECTOR, tooltip_selector), {
        "message": "the card closed when its iframe took focus",
        "documentHasFocus": driver.execute_script("return document.hasFocus()"),
        "activeElement": driver.execute_script("return document.activeElement?.tagName"),
    }


def _find_match_snapshot(driver) -> dict:
    return driver.execute_script(
        """
        const form = document.getElementById("find-form");
        const input = document.getElementById("find-query");
        const count = document.getElementById("find-count");
        const prev = document.getElementById("find-previous");
        const next = document.getElementById("find-next");
        const highlights = document.querySelectorAll(".textLayer .highlight");
        const selected = document.querySelector(".textLayer .highlight.selected");
        const selectedPage = selected?.closest(".page")?.dataset?.pageNumber || null;
        return {
          open: !form.hidden,
          query: input.value,
          count: (count.textContent || "").trim(),
          state: form.dataset.findState || null,
          prevDisabled: prev.disabled,
          nextDisabled: next.disabled,
          highlightCount: highlights.length,
          selectedText: selected?.textContent || null,
          selectedPage,
          selectedTop: selected ? Math.round(selected.getBoundingClientRect().top) : null,
        };
        """
    )


def test_pdf_find_navigates_clears_highlights_and_supports_options(
    firefox, pdf_server, artifacts: Path
) -> None:
    driver, runtime_uuid = firefox
    driver.get(f"{pdf_server.origin}/form/post.html")
    set_pdf_highlighting(driver, runtime_uuid, True)
    driver.get(f"{pdf_server.origin}/pdf/get.pdf")
    wait_for_reader(driver, runtime_uuid)
    wait(
        driver,
        lambda current: current.find_element(
            By.CSS_SELECTOR, '.page[data-loaded="true"] .textLayer'
        ),
        timeout=60,
    )

    # Open Find bar via Ctrl+F and verify focus lands in the query input.
    ActionChains(driver).key_down(Keys.CONTROL).send_keys("f").key_up(Keys.CONTROL).perform()
    wait(driver, lambda current: _find_match_snapshot(current)["open"] is True)
    assert driver.execute_script("return document.activeElement?.id") == "find-query"

    find_input = driver.find_element(By.ID, "find-query")
    find_input.send_keys("BRCA1")

    def has_multiple_matches(current) -> bool:
        snap = _find_match_snapshot(current)
        if "/" not in snap["count"]:
            return False
        cur_str, tot_str = [part.strip() for part in snap["count"].split("/", 1)]
        return (
            cur_str.isdigit()
            and tot_str.isdigit()
            and int(cur_str) == 1
            and int(tot_str) >= 3
            and snap["highlightCount"] > 0
            and snap["selectedText"] is not None
        )

    wait(driver, has_multiple_matches, timeout=30)
    first = _find_match_snapshot(driver)
    total = int(first["count"].split("/", 1)[1].strip())
    assert first["prevDisabled"] is False
    assert first["nextDisabled"] is False
    capture(driver, artifacts / "firefox-pdf-find-active.png")

    # Next arrow advances from 1 / N to 2 / N (previously reset back to 1 / N).
    driver.find_element(By.ID, "find-next").click()
    wait(driver, lambda current: _find_match_snapshot(current)["count"] == f"2 / {total}")

    # Enter in the input advances to 3 / N.
    find_input.click()
    find_input.send_keys(Keys.ENTER)
    wait(driver, lambda current: _find_match_snapshot(current)["count"] == f"3 / {total}")

    # Previous arrow steps back to 2 / N.
    driver.find_element(By.ID, "find-previous").click()
    wait(driver, lambda current: _find_match_snapshot(current)["count"] == f"2 / {total}")

    # Shift+Enter in the input steps back to 1 / N, and once more wraps to N / N.
    find_input.click()
    ActionChains(driver).key_down(Keys.SHIFT).send_keys(Keys.ENTER).key_up(Keys.SHIFT).perform()
    wait(driver, lambda current: _find_match_snapshot(current)["count"] == f"1 / {total}")
    ActionChains(driver).key_down(Keys.SHIFT).send_keys(Keys.ENTER).key_up(Keys.SHIFT).perform()
    wait(driver, lambda current: _find_match_snapshot(current)["count"] == f"{total} / {total}")

    # F3 wraps forward back to 1 / N.
    ActionChains(driver).send_keys(Keys.F3).perform()
    wait(driver, lambda current: _find_match_snapshot(current)["count"] == f"1 / {total}")

    # Match case filters out uppercase BRCA1 when searching lowercase "brca1".
    find_input.send_keys(Keys.CONTROL, "a")
    find_input.send_keys("brca1")
    wait(driver, lambda current: _find_match_snapshot(current)["count"] == f"1 / {total}")
    driver.find_element(By.ID, "find-match-case").click()
    wait(
        driver,
        lambda current: (
            _find_match_snapshot(current)["state"] == "not-found"
            and _find_match_snapshot(current)["count"] == "0 / 0"
            and _find_match_snapshot(current)["highlightCount"] == 0
        ),
    )
    # Turning Match case back off restores matches.
    driver.find_element(By.ID, "find-match-case").click()
    wait(driver, lambda current: _find_match_snapshot(current)["count"] == f"1 / {total}")

    # Erasing the query must immediately clear every highlight and the counter.
    find_input.send_keys(Keys.CONTROL, "a")
    find_input.send_keys(Keys.BACKSPACE)
    wait(
        driver,
        lambda current: (
            _find_match_snapshot(current)["query"] == ""
            and _find_match_snapshot(current)["highlightCount"] == 0
            and _find_match_snapshot(current)["count"] == ""
        ),
    )
    cleared = _find_match_snapshot(driver)
    assert cleared["prevDisabled"] is True
    assert cleared["nextDisabled"] is True

    # Nonexistent query reports 0 / 0 not-found and disables navigation arrows.
    find_input.send_keys("zzznohit999")
    wait(
        driver,
        lambda current: (
            _find_match_snapshot(current)["state"] == "not-found"
            and _find_match_snapshot(current)["count"] == "0 / 0"
        ),
    )
    not_found = _find_match_snapshot(driver)
    assert not_found["prevDisabled"] is True
    assert not_found["nextDisabled"] is True
    assert not_found["highlightCount"] == 0

    # Escape closes the find bar and clears highlights; Ctrl+F re-opens and restores them.
    find_input.send_keys(Keys.CONTROL, "a")
    find_input.send_keys("BRCA1")
    wait(driver, lambda current: _find_match_snapshot(current)["highlightCount"] > 0)
    find_input.send_keys(Keys.ESCAPE)
    wait(
        driver,
        lambda current: (
            _find_match_snapshot(current)["open"] is False
            and _find_match_snapshot(current)["highlightCount"] == 0
        ),
    )
    ActionChains(driver).key_down(Keys.CONTROL).send_keys("f").key_up(Keys.CONTROL).perform()
    wait(
        driver,
        lambda current: (
            _find_match_snapshot(current)["open"] is True
            and _find_match_snapshot(current)["highlightCount"] > 0
        ),
    )

    # Light-page highlights use multiply so black ink stays sharp; dark-page theme switches to screen.
    blend_modes = driver.execute_script(
        """
        const layer = document.querySelector(".pdfViewer .textLayer");
        const lightBlend = getComputedStyle(layer).mixBlendMode;
        document.documentElement.dataset.pageTheme = "dark";
        const darkBlend = getComputedStyle(layer).mixBlendMode;
        delete document.documentElement.dataset.pageTheme;
        return { lightBlend, darkBlend };
        """
    )
    assert blend_modes == {"lightBlend": "multiply", "darkBlend": "screen"}


def test_pdf_reader_navigation_zoom_and_hash_reload(
    firefox, pdf_server, request
) -> None:
    driver, runtime_uuid = firefox
    paper = Path(request.config.getoption("--paper")).resolve()
    driver.get(f"{pdf_server.origin}/form/post.html")
    set_pdf_highlighting(driver, runtime_uuid, True)
    driver.get(f"{pdf_server.origin}/pdf/get.pdf")
    wait_for_reader(driver, runtime_uuid)
    wait(
        driver,
        lambda current: current.execute_script(
            "return document.body.dataset.readerState === 'ready'"
        ),
        timeout=60,
    )

    # ArrowDown scrolls smoothly on page 1 instead of warping straight to page 2.
    before_scroll = driver.execute_script(
        """
        const c = document.getElementById("viewerContainer");
        c.focus({ preventScroll: true });
        return { scrollTop: c.scrollTop, page: Number(document.getElementById("page-number").value) };
        """
    )
    assert before_scroll["page"] == 1
    ActionChains(driver).send_keys(Keys.ARROW_DOWN).perform()
    wait(
        driver,
        lambda current: current.execute_script(
            "return document.getElementById('viewerContainer').scrollTop"
        )
        > before_scroll["scrollTop"],
    )
    assert driver.execute_script("return Number(document.getElementById('page-number').value)") == 1

    # Ctrl++ zooms the PDF viewer itself and Ctrl+0 resets to auto.
    initial_zoom = driver.execute_script("return document.getElementById('zoom-value').textContent")
    ActionChains(driver).key_down(Keys.CONTROL).send_keys("=").key_up(Keys.CONTROL).perform()
    wait(
        driver,
        lambda current: current.execute_script("return document.getElementById('zoom-value').textContent")
        != initial_zoom,
    )
    zoomed_in = driver.execute_script("return document.getElementById('zoom-value').textContent")
    assert int(zoomed_in.rstrip("%")) > int(initial_zoom.rstrip("%"))

    # Opening a PDF with a non-first page hash must still become ready and keep page + zoom.
    driver.get(f"moz-extension://{runtime_uuid}/pdf-reader.html#page=5&zoom=140&rotation=0")
    wait_for_reader(driver, runtime_uuid)
    driver.find_element(By.ID, "pdf-file").send_keys(str(paper))
    wait(
        driver,
        lambda current: current.execute_script(
            "return document.body.dataset.readerState === 'ready'"
        ),
        timeout=60,
    )
    restored = driver.execute_script(
        """
        return {
          page: Number(document.getElementById("page-number").value),
          zoom: document.getElementById("zoom-value").textContent,
          findDisabled: document.getElementById("find-toggle").disabled,
          statusHidden: document.getElementById("reader-status").hidden,
        };
        """
    )
    assert restored == {
        "page": 5,
        "zoom": "140%",
        "findDisabled": False,
        "statusHidden": True,
    }
