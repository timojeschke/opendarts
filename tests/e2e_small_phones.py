#!/usr/bin/env python3
"""Small phones in a real browser (Playwright, Chromium): the settings close button and the statistics headings stay inside the view.
The number cards of the statistics screen keep a percentage on one line, at phone to desktop sizes.
On small phones every game page gives the board the width: the card keeps name, remainder or target and the three darts.
Usage: python3 tests/e2e_small_phones.py [repo-root]   (prints one JSON line at the end, exit 0 only without findings).
Static server on 127.0.0.1 (own free port, ended at the end), the API is a browser stub."""
import json, signal, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from e2e_mobil_layout import PAGES, stub
from page_server import page_server

REPO = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
PHONES = [(320, 568), (360, 780), (375, 667)]
MIN_TARGET = 44
MIN_LABEL_EDGE = 9.5   # px between a label and the side edges of its button; Firefox sets the same text wider than Chromium
findings = []

CLOSE = """() => { const b = document.getElementById('einstZu'), r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { left: r.left, right: r.right, width: r.width, height: r.height, tappable: hit === b || b.contains(hit) } }"""
# Text of the statistics screen that reaches over a side edge of the view, and shortened column heads of the inning table.
OUTSIDE = """() => [...document.querySelectorAll('#stat *')].filter(e => !e.children.length && e.textContent.trim() && !e.closest('svg')
    && e.checkVisibility({ checkVisibilityCSS: true })).filter(e => { const r = e.getBoundingClientRect();
    return r.right > innerWidth + 1 || r.left < -1 || (!!e.closest('.bb-zeile.kopf') && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1) })
  .map(e => (e.id || e.className || e.tagName) + ' ' + e.textContent.trim().slice(0, 20))"""


# Free space between the visible content of a button and its nearer side edge.
LABEL_EDGE = """selector => [...document.querySelectorAll(selector)].filter(b => b.checkVisibility()).map(b => {
  const range = document.createRange(), hidden = [...b.children].find(c => !c.checkVisibility()); range.selectNodeContents(b);
  if (hidden) range.setEndBefore(hidden);
  const parts = [...range.getClientRects()].filter(r => r.width), box = b.getBoundingClientRect();
  return { id: b.id, edge: Math.min(Math.min(...parts.map(r => r.left)) - box.left, box.right - Math.max(...parts.map(r => r.right))) } })"""


def check(ok, text):
    if not ok:
        findings.append(text)


def open_game(br, base, game, w, h, locale="de-DE"):
    ctx = br.new_context(viewport={"width": w, "height": h}, locale=locale, has_touch=True, is_mobile=True, reduced_motion="reduce")
    page = ctx.new_page(); stub(page)
    page.goto(base + game + ".html"); page.wait_for_function("window.EINST_B", timeout=8000)
    page.tap("#sLos"); page.wait_for_function("!document.getElementById('setup').classList.contains('an')", timeout=8000)
    return ctx, page


def check_close_button(br, base):
    for w, h in PHONES:
        ctx, page = open_game(br, base, "x01", w, h)
        page.tap("#btnEinst"); page.wait_for_function("document.getElementById('einst').classList.contains('an')"); page.wait_for_timeout(400)
        c = page.evaluate(CLOSE)
        check(c["left"] >= 0 and c["right"] <= w, "%dx%d: close button from %.0f to %.0f leaves the view" % (w, h, c["left"], c["right"]))
        check(min(c["width"], c["height"]) >= MIN_TARGET, "%dx%d: close button %.0fx%.0f too small" % (w, h, c["width"], c["height"]))
        check(c["tappable"], "%dx%d: close button is covered" % (w, h))
        ctx.close()


def check_labels(br, base):
    for locale, w, h in (("de-DE", 320, 568), ("en-GB", 320, 568), ("en-GB", 360, 780), ("en-GB", 380, 780), ("en-GB", 390, 844)):
        ctx, page = open_game(br, base, "x01", w, h, locale)
        labels = page.evaluate(LABEL_EDGE, "#btnNext")
        page.tap("#btnEinst"); page.wait_for_function("document.getElementById('einst').classList.contains('an')"); page.wait_for_timeout(400)
        labels += page.evaluate(LABEL_EDGE, "#einst .eb-tabs [role=tab]")
        check(len(labels) >= 5, "%dx%d %s: only %d labels measured" % (w, h, locale, len(labels)))
        for label in labels:
            check(label["edge"] >= MIN_LABEL_EDGE, "%dx%d %s: label of %s only %.1f px from the button edge" % (w, h, locale, label["id"], label["edge"]))
        ctx.close()


def check_statistics(br, base):
    for game in ("atc", "baseball"):
        ctx, page = open_game(br, base, game, 320, 568)
        page.evaluate("statistikZeigen()"); page.wait_for_function("!document.getElementById('stat').hidden"); page.wait_for_timeout(600)
        outside = page.evaluate(OUTSIDE)
        check(not outside, "%s 320x568: statistics text outside the view or shortened: %s" % (game, outside[:6]))
        ctx.close()


# The number cards under the end screen figures: every percentage is set to 100, the widest it gets. A card value stays on one line
# and inside its card, the row of cards stays inside the view.
CARDS = """() => { const grid = document.getElementById('stZahlen'), bad = []; let percent = 0;
  for (const card of grid.children) { const v = card.querySelector('b'), r = document.createRange();
    if (/%$/.test(v.textContent)) { v.textContent = v.textContent.replace(/^\\d+/, '100'); percent++ }
    r.selectNodeContents(v); const lines = new Set([...r.getClientRects()].map(x => Math.round(x.top)));
    if (lines.size > 1) bad.push('wraps: ' + v.textContent);
    if (r.getBoundingClientRect().right > card.getBoundingClientRect().right + 1) bad.push('leaves its card: ' + v.textContent) }
  if (grid.scrollWidth > grid.clientWidth + 1 || grid.getBoundingClientRect().right > innerWidth + 1) bad.push('row of cards too wide');
  return { bad, percent } }"""
CARD_PAGES = ("x01", "cricket", "halveit", "100darts", "t20", "121", "random", "doppelrunde", "leiter170", "bobs27")
ALL_SIZES = PHONES + [(390, 844), (430, 932), (844, 390), (744, 1133), (820, 1180), (1024, 768), (1180, 820), (1366, 768), (1366, 1024), (1440, 900), (1920, 1080)]


def check_number_cards(br, base):
    percent_cards = 0
    for game in CARD_PAGES:
        ctx, page = open_game(br, base, game, 390, 844)
        page.evaluate("document.getElementById('btnMiss').click()"); page.wait_for_timeout(300)   # without a dart the statistics lead back to the game list
        page.evaluate("statistikZeigen()"); page.wait_for_function("!document.getElementById('stat').hidden"); page.wait_for_timeout(600)
        for w, h in ALL_SIZES:
            page.set_viewport_size({"width": w, "height": h}); page.wait_for_timeout(50)
            c = page.evaluate(CARDS)
            percent_cards += c["percent"]
            check(not c["bad"], "%s %dx%d: %s" % (game, w, h, c["bad"][:4]))
        ctx.close()
    check(percent_cards >= len(ALL_SIZES) * 5, "too few percentage cards seen: %d" % percent_cards)


# Board, card and bars of a game page. A throw box spills when its figures leave the box or lie under the red stripe of the card (10 px).
BOARD_FIRST = """() => { const q = s => document.querySelector(s), shown = e => !!e && e.checkVisibility({ checkVisibilityCSS: true });
  const card = q('#tafel').getBoundingClientRect(), bar = q('.leiste').getBoundingClientRect();
  const spill = [...document.querySelectorAll('#wuerfe .wurf')].filter(w => w.querySelector('b').textContent).filter(w => { const box = w.getBoundingClientRect();
    return [...w.querySelectorAll('b, small')].filter(shown).map(t => { const range = document.createRange(); range.selectNodeContents(t); return range.getBoundingClientRect() })
      .some(r => r.width && (r.left < Math.max(box.left, card.left + 10) || r.right > box.right || r.top < box.top || r.bottom > box.bottom)) }).map(w => w.textContent);
  return { board: q('svg#board').getBoundingClientRect().width, barBottom: bar.bottom, view: innerHeight, spill,
    small: [...document.querySelectorAll('.leiste button, .b-tabs button')].filter(shown).filter(b => Math.min(b.clientWidth, b.clientHeight) < 43.5).map(b => b.textContent.trim()),
    extras: ['#pSub', '.tafel .kennzahlen', '#tafel .weg', '#pfeile'].filter(s => shown(q(s))) } }"""
# Number keys that another element covers, and how far a name of the longest allowed length reaches into the remainder.
KEYS_COVERED = """() => { const keys = [...document.querySelectorAll('main button')].filter(b => b.checkVisibility({ checkVisibilityCSS: true }) && !b.closest('.leiste, .b-tabs, #tafel'));
  return { keys: keys.length, covered: keys.filter(b => { const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(hit === b || b.contains(hit)) }).length } }"""
LONG_NAME = """() => { const name = document.getElementById('pName'); name.textContent = 'W'.repeat(24);
  const range = document.createRange(); range.selectNodeContents(name); const text = range.getBoundingClientRect(), value = document.querySelector('#tafel .stand').getBoundingClientRect();
  return { over: Math.round(text.right - value.left), bar: document.querySelector('.leiste').getBoundingClientRect().bottom - innerHeight } }"""
BOARD_MIN_SHARE = 0.75   # of the screen width on small phones; before, the board reached 5 to 77 percent


def aim_and_throw(page):
    """Tap the triple and the single of the 20 on the board."""
    b = page.locator("svg#board").bounding_box()
    for radius in (0.47, 0.33):
        page.touchscreen.tap(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2 - b["width"] / 2 * radius)
        page.wait_for_timeout(150)


def check_board_first(br, base):
    for game in PAGES:
        for w, h in ((320, 568), (375, 667)):
            ctx, page = open_game(br, base, game, w, h)
            aim_and_throw(page)
            m = page.evaluate(BOARD_FIRST)
            where = "%s %dx%d" % (game, w, h)
            check(m["board"] >= BOARD_MIN_SHARE * w, "%s: board only %.0f px wide" % (where, m["board"]))
            check(m["barBottom"] <= m["view"], "%s: action bar ends at %.0f of %d" % (where, m["barBottom"], m["view"]))
            check(not m["small"], "%s: buttons under 44 px: %s" % (where, m["small"]))
            check(not m["spill"], "%s: darts leave their box: %s" % (where, m["spill"]))
            check(not m["extras"], "%s: card still shows %s" % (where, m["extras"]))
            ctx.close()
    for game in ("x01", "cricket", "121"):
        for w, h in ((320, 568), (375, 553)):
            ctx, page = open_game(br, base, game, w, h)
            name = page.evaluate(LONG_NAME)
            check(name["over"] <= 0 and name["bar"] <= 0, "%s %dx%d: long name reaches %d px into the remainder, action bar %d px out" % (game, w, h, name["over"], name["bar"]))
            page.tap("#bTab-zahlen"); page.wait_for_timeout(300)
            pad = page.evaluate(KEYS_COVERED)
            check(pad["keys"] >= 20 and not pad["covered"], "%s %dx%d: number keys %d, covered %d" % (game, w, h, pad["keys"], pad["covered"]))
            ctx.close()
    ctx, page = open_game(br, base, "x01", 320, 568)
    page.tap("#bTab-stat"); page.wait_for_timeout(200)
    check(page.locator("#tafel .kennzahlen").is_visible(), "x01 320x568: third tab does not show the whole card")
    ctx.close()
    ctx, page = open_game(br, base, "x01", 390, 844)
    check(page.locator("#tafel .kennzahlen").is_visible(), "x01 390x844: card changed on a larger phone")
    ctx.close()


def main():
    from playwright.sync_api import sync_playwright
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # `timeout` sends SIGTERM; without this the server cleanup is skipped
    with page_server(REPO) as base, sync_playwright() as p:
        br = p.chromium.launch()
        check_close_button(br, base)
        check_labels(br, base)
        check_statistics(br, base)
        check_number_cards(br, base)
        check_board_first(br, base)
        br.close()
    print(json.dumps({"befunde": findings}, ensure_ascii=False))
    sys.exit(1 if findings else 0)


if __name__ == "__main__":
    main()
