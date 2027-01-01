#!/usr/bin/env python3
"""Start dialog (#setup) of all 15 game pages in a real browser (Playwright, Chromium).
Usage: python3 tests/e2e_startdialog.py [repo-root]   (prints one JSON line at the end, exit 0 only without findings).
Checks at every scroll position: the start button is fully visible and can be hit, and the footer bar covers the options above it.
With a mouse also: the hover fill covers the whole button and the lifted button uncovers nothing below it.
Reason: a shared stylesheet can undo position:sticky and the ::after footer bar without any other check failing.
Static server on 127.0.0.1 (own free port, ended at the end), the API is a browser stub."""
import io, json, signal, sys

from e2e_mobil_layout import PAGES, REPO, stub
from page_server import page_server

DEVICES = {"pc": (1280, 720, False), "phone": (390, 844, True), "landscape": (844, 390, True)}
SCROLL_SHARES = (0, 0.25, 0.5, 0.75, 1)
MOUSE_SCROLL_STEPS = [i * 9 for i in range(8)]   # text lines pass below the lifted button at some of these positions
BAR_HEIGHT = 16
findings = []

SCROLL_TO = """(share) => {
  let e = document.getElementById('sLos').parentElement;
  while (e && !(e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement;
  if (!e || !document.getElementById('setup').contains(e)) return 0;
  e.scrollTop = share <= 1 ? share * (e.scrollHeight - e.clientHeight) : share;
  return e.scrollHeight - e.clientHeight }"""

STATE = """() => {
  const b = document.getElementById('sLos'), r = b.getBoundingClientRect(), d = b.closest('.dialog').getBoundingClientRect(), bar = getComputedStyle(b, '::after'), fill = getComputedStyle(b, '::before');
  const hit = y => { const e = document.elementFromPoint(r.left + r.width / 2, y); return !!e && (e === b || b.contains(e)) };
  return { top: r.top, bottom: r.bottom, left: r.left, width: r.width, height: r.height, limit: Math.min(innerHeight, d.bottom), hit: hit(r.top + 3) && hit(r.bottom - 5),
    barHeight: parseFloat(bar.height) || 0, barColor: bar.backgroundColor, fillHeight: parseFloat(fill.height) || 0, fillShift: fill.transform, fillOpacity: fill.opacity, fillColor: fill.backgroundColor, color: getComputedStyle(b).backgroundColor } }"""


def check_scrolling(s, where):
    """Returns how far the dialog scrolls (0 = everything fits)."""
    way = 0
    for share in SCROLL_SHARES:
        way = s.evaluate(SCROLL_TO, share)
        s.wait_for_timeout(60)
        m = s.evaluate(STATE)
        if m["top"] < 0 or m["bottom"] > m["limit"] + 1 or not m["hit"]:
            findings.append("%s: start button not fully visible at scroll %d %% (%d to %d of %d)" % (where, share * 100, m["top"], m["bottom"], m["limit"]))
            break
    if m["barHeight"] < BAR_HEIGHT or m["barColor"] in ("transparent", "rgba(0, 0, 0, 0)"):
        findings.append("%s: footer bar above the start button missing (%s px, %s)" % (where, m["barHeight"], m["barColor"]))
    return way


def strip_is_plain(s, m):
    from PIL import Image
    height = m["limit"] - 1 - m["bottom"]   # 1 px dialog border
    if height < 1:
        return True
    clip = {"x": m["left"] + 2, "y": m["bottom"], "width": m["width"] - 4, "height": int(height)}
    img = Image.open(io.BytesIO(s.screenshot(clip=clip))).convert("L")
    low, high = img.getextrema()
    return high - low <= 12


def check_hover(s, where):
    s.evaluate(SCROLL_TO, 0)
    s.hover("#sLos")
    s.wait_for_timeout(300)
    s.wait_for_function("document.getElementById('sLos').getAnimations({ subtree: true }).every(a => a.playState !== 'running')", timeout=8000)   # no fixed time: slow under load
    m = s.evaluate(STATE)
    if m["fillHeight"] < m["height"] - 2 or m["fillShift"] not in ("none", "matrix(1, 0, 0, 1, 0, 0)") or m["fillOpacity"] != "1" or m["fillColor"] == m["color"]:
        findings.append("%s: hover fill does not cover the start button (%s of %s px, %s, opacity %s, %s)" % (where, m["fillHeight"], m["height"], m["fillShift"], m["fillOpacity"], m["fillColor"]))
    if not s.evaluate(SCROLL_TO, 0):
        return   # the dialog fits: nothing is lifted, what follows below the button is regular content
    for px in MOUSE_SCROLL_STEPS:
        s.evaluate(SCROLL_TO, px + 2)
        s.wait_for_timeout(60)
        now = s.evaluate(STATE)
        if now["bottom"] < m["bottom"] - 0.5:
            return   # near the end the button leaves the edge, regular content follows below it
        if not strip_is_plain(s, now):
            findings.append("%s: options show through below the lifted start button (scrolled %d px)" % (where, px + 2))
            return


def main():
    from playwright.sync_api import sync_playwright
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # `timeout` sends SIGTERM; without this the finally block and the server cleanup are skipped
    scrolling = {name: 0 for name in PAGES}
    with page_server(REPO) as base, sync_playwright() as p:
        br = p.chromium.launch()
        for device, (w, h, touch) in DEVICES.items():
            for name in PAGES:
                ctx = br.new_context(viewport={"width": w, "height": h}, locale="de-DE", has_touch=touch, is_mobile=touch)
                s = ctx.new_page(); stub(s)
                s.goto(base + name + ".html")
                s.wait_for_function("window.EINST_B && document.getElementById('sLos').getBoundingClientRect().width > 0", timeout=15000)
                s.wait_for_timeout(600)
                where = "%s %s" % (name, device)
                scrolling[name] += check_scrolling(s, where) > 0
                if not touch:
                    check_hover(s, where)
                ctx.close()
        br.close()
    findings.extend("%s: start dialog scrolls on no device, stickiness is unproven" % name for name, count in scrolling.items() if not count)
    print(json.dumps({"befunde": findings, "scrolling": sum(scrolling.values()), "checked": len(DEVICES) * len(PAGES)}, ensure_ascii=False))
    sys.exit(1 if findings else 0)


if __name__ == "__main__":
    main()
