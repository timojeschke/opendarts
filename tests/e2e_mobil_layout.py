#!/usr/bin/env python3
"""Mobile layout checks in a real browser (Playwright, Chromium) on all 15 game pages.
Usage: python3 tests/e2e_mobil_layout.py [repo-root]   (prints one JSON line at the end, exit 0 only without findings).
Checks: settings dialog tabs inside the view (360, 390, 430 px portrait), the dialog head stays put in phone landscape,
touch targets of at least 44 x 44 px, the result band keeps clear of AUFNAHME FERTIG and the settings button, and
cut-off text in the green strip (checkout route, targets, scoring) in portrait, tablet landscape and on the board screen,
complete rows with matching divider lines in the key figures, and all seven rows of the Cricket table.
Static server on 127.0.0.1 (own free port, ended at the end), the API is a browser stub."""
import itertools, json, signal, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from page_server import page_server

REPO = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
PAGES = "x01 cricket killer atc shanghai baseball halveit 100darts t20 61 121 random doppelrunde leiter170 bobs27".split()
PORTRAIT = [(360, 740), (390, 844), (430, 932)]
LANDSCAPE = (844, 390)
WIDE = [(1180, 820), (1024, 768), (1280, 1024)]   # tablet landscape (two sizes) and the board screen
LAPTOP = [(1280, 900), (1366, 768)]
NEAR_SQUARE = (1000, 1024)   # a desktop window that is slightly upright but keeps the wide layout
TABLET_PORTRAIT = [(768, 1024), (820, 1180), (1024, 1366)]
MIN_TARGET = 44
findings = []


def check(ok, text):
    if not ok:
        findings.append(text)


def reply(route, data):
    route.fulfill(status=200, content_type="application/json", body=json.dumps(data))


def stub(page):
    page.route("**/api/**", lambda r: reply(r, {}))
    page.route("**/api/ich", lambda r: reply(r, {"konto": "tom", "anzeigename": "Tom"}))
    page.route("**/api/konten", lambda r: reply(r, []))
    page.route("**/api/einstellungen/**", lambda r: reply(r, {"daten": None}))
    page.route("**/pakete.json", lambda r: reply(r, []))
    page.route("http://localhost:318*/**", lambda r: r.abort())


TABS = """() => [...document.querySelectorAll('#einst [role=tab]')].filter(t => !t.hidden).map(t => {
  const r = t.getBoundingClientRect(), l = t.querySelector('span') || t;
  return { id: t.id, left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), clipped: l.scrollWidth > l.clientWidth + 1, pad: Math.round(Math.min(l.getBoundingClientRect().left - r.left, r.right - l.getBoundingClientRect().right)) } })"""

HEAD = """() => { const d = document.querySelector('#einst .dialog'); d.scrollTop = 99999;
  const t = document.querySelector('#einst .dialog > .titel').getBoundingClientRect(), z = document.getElementById('einstZu').getBoundingClientRect();
  return { titleTop: Math.round(t.top), closeTop: Math.round(z.top), closeBottom: Math.round(z.bottom), vh: innerHeight } }"""

TARGETS = """() => {
  const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;display:flex;z-index:1'; document.body.append(host); const made = [];
  for (const c of ['bot-weg', 'ich-weg', 'sp-weg', 'frueh']) { const b = document.createElement('button'); b.className = c; b.textContent = '×'; host.append(b); made.push(b) }
  const out = made.map(b => { const r = b.getBoundingClientRect(); return [b.className, Math.round(r.width), Math.round(r.height)] });
  const e = document.getElementById('btnEinst').getBoundingClientRect(); out.push(['btnEinst', Math.round(e.width), Math.round(e.height)]);
  for (const b of document.querySelectorAll('.leiste button')) { const r = b.getBoundingClientRect(); if (r.width) out.push(['leiste ' + b.id, Math.round(r.width), Math.round(r.height)]) }
  return out }"""

BAND = """() => { window.meldung('ok', '<span>BUST.</span>', 'OK ZUM WEITERMACHEN', 0);
  const layer = document.getElementById('erg').getBoundingClientRect(), hit = {};   // the layer swallows taps while the band waits for OK, so it must not touch the buttons
  for (const [name, el] of [['btnNext', document.getElementById('btnNext')], ['btnEinst', document.getElementById('btnEinst')]]) {
    const r = el.getBoundingClientRect();
    hit[name] = !(r.right > layer.left && r.left < layer.right && r.bottom > layer.top && r.top < layer.bottom) }
  return hit }"""

RANK = """() => { const rows = [...document.querySelectorAll('.rl-zeile')]; if (!rows.length) return ['no ranking rows'];
  const last = rows[rows.length - 1].getBoundingClientRect(); return last.bottom > innerHeight + 1 ? ['last ranking row ends at ' + Math.round(last.bottom) + ' of ' + innerHeight] : [] }"""

# worst case texts per page, written into the strip the way the page does it
CHECKOUT_WITH_ALTERNATIVE = "<span>T20</span><span>T15</span><span>D8</span><i class=\"oder\">ODER</i><b>T20</b><b>25</b><b>D18</b>"
STRIP = {
    "x01": CHECKOUT_WITH_ALTERNATIVE,
    "121": CHECKOUT_WITH_ALTERNATIVE,
    "cricket": "<span>T20</span><em>GAST 1, GAST 2, SPIELER 4 NOCH OFFEN</em>",
    "100darts": "<span>100 %</span><span>100 VON 100 DARTS</span>",
    "bobs27": "".join('<span class="fd%s">%s</span>' % (' ok' if i < 5 else '', z) for i, z in enumerate([str(n) for n in range(1, 21)] + ["B"])),
    "doppelrunde": "".join('<span class="fd%s">%s</span>' % (' ok' if i < 5 else '', z) for i, z in enumerate([str(n) for n in range(1, 21)] + ["B"])),
    "t20": "<span>T20 3</span><span>20 1</span><span>5 · 1 0</span><span>SONST −1</span>",
    "halveit": "".join('<span class="hz%s">%s<small>%s</small></span>' % (' fertig' if i < 4 else '', z, '+120' if i < 4 else '') for i, z in enumerate(["20", "16", "D", "17", "18", "T", "19", "BULL"])),
}
STRIP_FIT = """async (html) => { const co = document.getElementById('co'), weg = co.closest('.weg'); weg.classList.remove('leer'); if (html) co.innerHTML = html; await new Promise(requestAnimationFrame);
  const w = weg.getBoundingClientRect(), bad = [];
  const tafel = weg.closest('.tafel') || weg.parentElement, last = [...co.children].pop();
  if (last && last.getBoundingClientRect().bottom > tafel.getBoundingClientRect().bottom + 1) bad.push('last item below the tally (clipped): ' + last.textContent);
  const box = co.getBoundingClientRect();   // by element boxes: scrollHeight also counts glyphs that reach out of a single row
  if (co.scrollWidth > co.clientWidth + 1) bad.push('strip content wider than its box ' + [co.scrollWidth, co.clientWidth]);
  for (const e of co.children) if (e.getBoundingClientRect().bottom > box.bottom + 1) bad.push('cut off by the strip: ' + e.textContent);
  for (const e of co.querySelectorAll('span,b,small,em')) { const r = e.getBoundingClientRect(); if (r.bottom > w.bottom + 1 || r.top < w.top - 1 || r.right > w.right + 1) bad.push('outside strip: ' + e.textContent) }
  return bad }"""
# in portrait the strip grows with its text and moves the board, so the fitting must leave it alone
STRIP_UNTOUCHED = """async (html) => { const co = document.getElementById('co'), strip = co.closest('.weg'); strip.classList.remove('leer'); co.innerHTML = html; await new Promise(requestAnimationFrame);
  const fitted = strip.offsetHeight; co.removeAttribute('style'); return fitted === strip.offsetHeight ? [] : ['strip height ' + fitted + ' instead of ' + strip.offsetHeight] }"""
REST_FIT = """() => { if (typeof grossSetzen !== 'function') return []; grossSetzen('BULL'); const r = document.getElementById('rest').getBoundingClientRect(), t = document.getElementById('tafel').getBoundingClientRect();
  return r.right > t.right + 1 || r.left < t.left - 1 || document.getElementById('rest').scrollWidth > document.getElementById('rest').clientWidth + 1 ? ['rest outside the tally ' + [r.left, r.right, t.left, t.right]] : [] }"""

FIGURES = """() => { const cells = [...document.querySelectorAll('.werte .wert')].filter(c => c.checkVisibility()); if (!cells.length) return ['no key figures visible'];
  const bad = [], rows = Map.groupBy(cells, c => Math.round(c.getBoundingClientRect().top)), widths = new Set([...rows.values()].map(r => r.length));
  if (widths.size > 1) bad.push('key figure rows of different length: ' + [...widths]);
  for (const c of cells) if (c.scrollWidth > c.clientWidth + 1) bad.push('key figure wider than its column: ' + c.textContent.trim());
  for (const row of rows.values()) row.forEach((c, i) => { if ((parseFloat(getComputedStyle(c).borderLeftWidth) > 0) !== (i > 0)) bad.push('divider line wrong at: ' + c.textContent.trim()) });
  return bad }"""
CRICKET_ROWS = """() => { const table = document.getElementById('ckTafel'), box = table.getBoundingClientRect(), rows = [...table.children].filter(r => r.getBoundingClientRect().height > 0);
  if (rows.length < 8) return ['Cricket table shows ' + rows.length + ' rows instead of header plus 7'];
  const brokenWord = name => { const range = document.createRange(), text = name.firstChild; let at = 0;
    return text.data.split(' ').some(word => { range.setStart(text, at); range.setEnd(text, at + word.length); at += word.length + 1; return range.getClientRects().length > 1 }) };
  return [...rows.filter(r => r.getBoundingClientRect().bottom > Math.min(box.bottom, innerHeight) + 1).map(r => 'Cricket row cut off: ' + r.textContent.trim().slice(0, 12)),
    ...[...table.querySelectorAll('.ck-n')].filter(brokenWord).map(n => 'name broken inside a word: ' + n.textContent)] }"""


def start_with_guests(s, count=1):
    """Set up a game with guests through the start dialog, the way a player does."""
    s.evaluate("(() => { const u = document.getElementById('setup'); if (u) u.classList.add('an') })()")
    for seat in range(1, count + 1):
        s.tap("#sNeu"); s.wait_for_timeout(500)
        s.get_by_text("OHNE KONTO", exact=False).first.tap(); s.wait_for_timeout(500)
        s.fill('input[data-name="%d"]' % seat, "Gast %d" % seat); s.keyboard.press("Enter"); s.wait_for_timeout(300)
    s.tap("#sLos")


def main():
    from playwright.sync_api import sync_playwright
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # `timeout` sends SIGTERM; without this the finally block and the server cleanup are skipped
    with page_server(REPO) as base, sync_playwright() as p:
        br = p.chromium.launch()

        def open_page(name, w, h):
            ctx = br.new_context(viewport={"width": w, "height": h}, locale="de-DE", has_touch=True, is_mobile=True, reduced_motion="reduce")
            s = ctx.new_page(); stub(s)
            s.goto(base + name + ".html"); s.wait_for_function("window.EINST_B", timeout=8000); s.wait_for_timeout(500)
            s.evaluate("(() => { const u = document.getElementById('setup'); if (u) u.classList.remove('an') })()")
            return ctx, s

        for name in PAGES:
            for w, h in PORTRAIT:
                ctx, s = open_page(name, w, h)
                s.evaluate("einstZeigen()"); s.wait_for_function("document.querySelector('#einst [role=tab]').getBoundingClientRect().width > 0", timeout=8000); s.wait_for_timeout(300)
                for t in s.evaluate(TABS):
                    check(0 <= t["left"] and t["right"] <= w, "%s %dx%d: tab %s outside the view (%d to %d)" % (name, w, h, t["id"], t["left"], t["right"]))
                    check(not t["clipped"], "%s %dx%d: tab text %s cut off" % (name, w, h, t["id"]))
                    check(t["pad"] >= 16, "%s %dx%d: tab %s keeps only %d px to the edge" % (name, w, h, t["id"], t["pad"]))
                s.evaluate("einstZu()")
                if w == 390:
                    for cls, bw, bh in s.evaluate(TARGETS):
                        check(bw >= MIN_TARGET and bh >= MIN_TARGET, "%s %dx%d: touch target %s is %dx%d" % (name, w, h, cls, bw, bh))
                    hit = s.evaluate(BAND)
                    check(hit["btnNext"] and hit["btnEinst"], "%s %dx%d: result band covers AUFNAHME FERTIG or the settings button %s" % (name, w, h, hit))
                ctx.close()
            ctx, s = open_page(name, *LANDSCAPE)
            s.evaluate("einstZeigen()"); s.wait_for_function("document.querySelector('#einst [role=tab]').getBoundingClientRect().width > 0", timeout=8000); s.wait_for_timeout(300)
            for t in s.evaluate(TABS):
                check(t["top"] >= 0 and t["bottom"] <= LANDSCAPE[1], "%s landscape: tab %s outside the view (%d to %d)" % (name, t["id"], t["top"], t["bottom"]))
            head = s.evaluate(HEAD)
            check(head["titleTop"] >= 0 and head["closeTop"] >= 0, "%s landscape: head with close button scrolls out of the view (%s)" % (name, head))
            s.evaluate("einstZu()")
            for cls, bw, bh in s.evaluate(TARGETS):
                check(bw >= MIN_TARGET and bh >= MIN_TARGET, "%s landscape: touch target %s is %dx%d" % (name, cls, bw, bh))
            hit = s.evaluate(BAND)
            check(hit["btnNext"] and hit["btnEinst"], "%s landscape: result band covers AUFNAHME FERTIG or the settings button %s" % (name, hit))
            ctx.close()
        for name in ("x01",):   # the ranking must be reachable in phone landscape (one player: header plus row inside the view)
            ctx, s = open_page(name, *LANDSCAPE)
            start_with_guests(s); s.wait_for_function("document.querySelectorAll('.rl-zeile').length >= 2", timeout=15000); s.wait_for_timeout(1500)
            for bad in s.evaluate(RANK):
                findings.append("%s landscape: %s" % (name, bad))
            ctx.close()
        for name in ("x01", "121", "halveit"):   # six figures (x01) and four figures with long labels
            for w, h in WIDE:
                ctx, s = open_page(name, w, h)
                for bad in s.evaluate(FIGURES):
                    findings.append("%s %dx%d: %s" % (name, w, h, bad))
                ctx.close()
        for (w, h), guests in itertools.product(WIDE + LAPTOP, (1, 5)):
            ctx, s = open_page("cricket", w, h)
            start_with_guests(s, guests); s.wait_for_function("document.getElementById('ckTafel').children.length >= 8", timeout=15000); s.wait_for_timeout(1500)
            for bad in s.evaluate(CRICKET_ROWS):
                findings.append("cricket %dx%d with %d guests: %s" % (w, h, guests, bad))
            ctx.close()
        for name, html in STRIP.items():
            for w, h in PORTRAIT + WIDE + [NEAR_SQUARE]:
                ctx, s = open_page(name, w, h)
                for bad in s.evaluate(STRIP_FIT, html):
                    findings.append("%s %dx%d: %s" % (name, w, h, bad))
                if name == "halveit":
                    for bad in s.evaluate(REST_FIT):
                        findings.append("%s %dx%d: %s" % (name, w, h, bad))
                ctx.close()
        for name in ("121", "t20"):   # from slightly upright to landscape the strip keeps its size, so nothing triggers a new fit
            ctx, s = open_page(name, 1280, 1300)
            s.evaluate(STRIP_FIT, STRIP[name]); s.set_viewport_size({"width": 1280, "height": 1024}); s.wait_for_timeout(300)
            for bad in s.evaluate(STRIP_FIT, None):
                findings.append("%s after resizing to 1280x1024: %s" % (name, bad))
            ctx.close()
        for name, (w, h) in itertools.product(("x01", "121", "halveit"), TABLET_PORTRAIT):
            ctx, s = open_page(name, w, h)
            for bad in s.evaluate(STRIP_UNTOUCHED, "<span>T20</span><span>D20</span>"):
                findings.append("%s %dx%d: %s" % (name, w, h, bad))
            ctx.close()
        br.close()
    print(json.dumps({"befunde": findings}, ensure_ascii=False))
    sys.exit(1 if findings else 0)


if __name__ == "__main__":
    main()
