#!/usr/bin/env python3
"""Focus return of the shared dialog module in a real browser (Playwright, Chromium), profile page.
Usage: python3 tests/e2e_dialog_focus.py [repo-root]   (prints one JSON line at the end, exit 0 only without findings).
The password window is opened from its row on the settings tab; closing it must give the focus back to that row.
Static server on 127.0.0.1 (own free port, ended at the end), the API is a browser stub."""
import json, signal, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from e2e_mobil_layout import REPO, reply
from page_server import page_server

DEVICES = {"phone": (390, 844, True), "tablet": (820, 1180, True), "desktop": (1280, 1024, False)}
FOCUSED = "() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName"


def focus_after_password_dialog(page, touch):
    page.locator("#rowPasswort").tap() if touch else page.locator("#rowPasswort").click()
    page.wait_for_selector("#dlgPw.an")
    page.wait_for_timeout(500)
    page.locator("#dlgPw .zu").tap() if touch else page.locator("#dlgPw .zu").click()
    page.wait_for_timeout(500)
    return page.evaluate(FOCUSED)


def main():
    from playwright.sync_api import sync_playwright
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # `timeout` sends SIGTERM; without this the server cleanup is skipped
    findings = []
    with page_server(REPO) as base, sync_playwright() as p:
        br = p.chromium.launch()
        for device, (w, h, touch) in DEVICES.items():
            page = br.new_context(viewport={"width": w, "height": h}, locale="de-DE", has_touch=touch, is_mobile=touch).new_page()
            page.route("**/api/**", lambda r: reply(r, {}))
            page.route("**/api/ich", lambda r: reply(r, {"konto": "tom", "anzeigename": "Tom"}))
            page.goto(base + "profil.html#einstellungen")
            page.wait_for_timeout(2500)
            expected, got = "rowPasswort", focus_after_password_dialog(page, touch)
            if got != expected:
                findings.append("%s: focus on %s instead of %s after the password dialog" % (device, got, expected))
        br.close()
    print(json.dumps({"befunde": findings}, ensure_ascii=False))
    sys.exit(1 if findings else 0)


if __name__ == "__main__":
    main()
