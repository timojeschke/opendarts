#!/usr/bin/env python3
"""Loading of the game pages in a real browser (Playwright, Chromium): nothing moves while the page builds (CLS), nothing
unseen can be tapped, and the page shows even when its page script is missing or slow.
Usage: python3 tests/e2e_ladebild.py (prints one JSON line at the end, exit 0 only without findings).
Static server on 127.0.0.1 (own free port, ended at the end)."""
import json, signal, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from e2e_mobil_layout import REPO
from page_server import page_server
from playwright.sync_api import Error as PlaywrightError, sync_playwright

PAGES = "x01 cricket killer atc shanghai baseball halveit 100darts t20 61 121 random doppelrunde leiter170 bobs27".split()
SIZES = {"tablet": (768, 1024, True), "landscape": (1024, 768, True), "desktop": (1440, 900, False)}
CLS_LIMIT = 0.001
NEVER_SHOWN_AFTER_MS = 3000
SHIFTS = """window.__cls = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })
  .observe({type: 'layout-shift', buffered: true});"""
VISIBLE = "document.body && getComputedStyle(document.body).opacity === '1' && getComputedStyle(document.body).visibility === 'visible'"

START_TAKES_TAP = """(() => { const r = document.getElementById('sLos').getBoundingClientRect();
  return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('#sLos'); })()"""


def open_page(browser, size):
    width, height, touch = SIZES[size]
    context = browser.new_context(viewport={"width": width, "height": height}, locale="de-DE", has_touch=touch)
    context.add_init_script(SHIFTS)
    return context, context.new_page()


def check_shifts(browser, base, findings):
    for size in SIZES:
        for name in PAGES:
            context, page = open_page(browser, size)
            page.goto(base + name + ".html")
            page.wait_for_timeout(1500)
            shift = page.evaluate("window.__cls")
            if shift > CLS_LIMIT:
                findings.append("%s %s: layout shift %.4f" % (name, size, shift))
            if not page.evaluate(VISIBLE):
                findings.append("%s %s: page not visible" % (name, size))
            context.close()


def check_unseen_taps(browser, base, findings):
    """The start button takes a tap when the page is shown, and none while the page is still hidden."""
    for name in PAGES:
        context, page = open_page(browser, "tablet")
        page.goto(base + name + ".html")
        page.wait_for_function(VISIBLE, timeout=NEVER_SHOWN_AFTER_MS)
        page.wait_for_timeout(500)   # the setup window slides in
        shown = page.evaluate(START_TAKES_TAP)
        page.evaluate("document.documentElement.classList.add('ladebild')")
        hidden = page.evaluate(START_TAKES_TAP)
        if (shown, hidden) != (True, False):
            findings.append("%s: start button takes a tap: shown %s, hidden %s" % (name, shown, hidden))
        context.close()


def check_page_script(browser, base, findings, case, answer):
    context, page = open_page(browser, "tablet")
    page.route("**/assets/seite-atc.js", answer)
    page.goto(base + "atc.html", wait_until="commit")
    try:
        page.wait_for_function(VISIBLE, timeout=NEVER_SHOWN_AFTER_MS)
    except PlaywrightError:
        findings.append("atc with a %s page script: still hidden" % case)
    context.close()


def main():
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # `timeout` sends SIGTERM; without this the server cleanup is skipped
    findings = []
    with page_server(REPO) as base, sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            check_shifts(browser, base, findings)
            check_unseen_taps(browser, base, findings)
            check_page_script(browser, base, findings, "missing", lambda route: route.abort())
            check_page_script(browser, base, findings, "slow", lambda route: None)   # never answered: the page is not built in time
        finally:
            browser.close()
    print(json.dumps({"befunde": findings}, ensure_ascii=False))
    sys.exit(1 if findings else 0)


if __name__ == "__main__":
    main()
