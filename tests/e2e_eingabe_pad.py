#!/usr/bin/env python3
"""Phone input B in a real browser (Playwright, Chromium): tab row, number pad, action bar, on all 15 game pages.
Usage: python3 tests/e2e_eingabe_pad.py [repo-root] [--bilder <folder>]   (prints one JSON line at the end, exit 0 only without findings).
Checks per page at 360, 390, 430 (phone) and 768, 820, 1024x1366 (tablet), all with touch:
- tab row visible, third tab named SPIELER / MARKS / STATISTIK as the page needs, switching shows board / pad / list;
- the pad books the same field as a board click for S/D/T 1-20, 25 and BULL (compared through a stub of dart()), TRIPLE blocks 25 and BULL,
  DOUBLE + 25 is the bull, the factor falls back to SINGLE after each dart;
- real darts T20, 25, D16 through the pad on x01 / cricket / atc (display and x01 remainder);
- the action bar MISS / ZURÜCK / AUFNAHME FERTIG is visible at the bottom without scrolling, in every tab;
- no horizontal overflow, no text cut off, all buttons >= 44 x 44 px, pad keys >= 67 x 54 px on 390;
- board width measured. Wide screen (1280x1024): no tabs, no pad;
- behaviour on x01 / cricket: correction through the pad, ZURÜCK after a pad dart, no booking on a bot turn, a BUST band on the
  STATISTIK tab returns to the board, rotation 390x844 -> 844x390 on the ZAHLEN tab; a pad dart carries no position (x and y null).
Static server on 127.0.0.1 (own free port, ended at the end), the API is a browser stub."""
import json, os, socket, subprocess, sys, time, urllib.request
from pathlib import Path

ARGS = [a for a in sys.argv[1:]]
BILDER = Path(ARGS[ARGS.index("--bilder") + 1]) if "--bilder" in ARGS else None
if "--bilder" in ARGS:
    del ARGS[ARGS.index("--bilder"):ARGS.index("--bilder") + 2]
REPO = Path(ARGS[0]).resolve() if ARGS else Path(__file__).resolve().parent.parent
PAGES = "x01 cricket killer atc shanghai baseball halveit 100darts t20 61 121 random doppelrunde leiter170 bobs27".split()
DRITTER = {"cricket": "MARKS", "atc": "SPIELER", "killer": "SPIELER", "shanghai": "SPIELER", "baseball": "SPIELER"}   # all others: STATISTIK
SIZES = [(360, 740), (390, 844), (430, 932), (768, 1024), (820, 1180), (1024, 1366)]
MIN_TARGET, MIN_KEY_W, MIN_KEY_H = 44, 67, 54
KEY_H_54 = ("x01", "cricket")   # panel leaves room for 54 px keys on a 390 phone; all other pages (taller panel) keep at least 44 px
if os.environ.get("PAD_SEITEN"):
    PAGES = os.environ["PAD_SEITEN"].split(",")
findings, messung = [], []


def check(ok, text):
    if not ok:
        findings.append(text)


def free_port(start=18900):
    for p in range(start, start + 500):
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", p)) != 0:
                return p
    raise SystemExit("no free port")


def reply(route, data):
    route.fulfill(status=200, content_type="application/json", body=json.dumps(data))


def stub(page):
    page.route("**/api/**", lambda r: reply(r, {}))
    page.route("**/api/ich", lambda r: reply(r, {"konto": "tom", "anzeigename": "Tom"}))
    page.route("**/api/konten", lambda r: reply(r, []))
    page.route("**/api/einstellungen/**", lambda r: reply(r, {"daten": None}))
    page.route("**/pakete.json", lambda r: reply(r, []))
    page.route("http://localhost:318*/**", lambda r: r.abort())


BOARD_PX = """([n, m]) => { const svg = document.getElementById('board'), i = ORDER.indexOf(n); let x, y;
  if (n === 25) { x = 0; y = m === 2 ? 0 : -11 } else { const r = m === 3 ? 103 : m === 2 ? 166 : 135, a = (i * 18 - 90) * Math.PI / 180; x = r * Math.cos(a); y = r * Math.sin(a) }
  const pt = svg.createSVGPoint(); pt.x = x; pt.y = y; const q = pt.matrixTransform(svg.getScreenCTM()); return [q.x, q.y] }"""
VISIBLE = "(e) => !!e && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && e.getBoundingClientRect().width > 0"
BUTTONS = """(min) => { const bad = [];
  for (const b of document.querySelectorAll('button, [role=button]')) {
    if (!b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const r = b.getBoundingClientRect(); if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx >= 0 && cy >= 0 && cx <= innerWidth && cy <= innerHeight) { const top = document.elementFromPoint(cx, cy); if (top && top !== b && !b.contains(top)) continue }
    const name = (b.id || b.className || b.tagName) + ' "' + b.textContent.replace(/\\s+/g, ' ').trim().slice(0, 24) + '"';
    if (r.width < min || r.height < min) bad.push(name + ' is ' + Math.round(r.width) + 'x' + Math.round(r.height));
    const cut = [b, ...b.querySelectorAll('*')].find(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline');
    if (cut) bad.push(name + ' text cut off (' + cut.scrollWidth + '/' + cut.clientWidth + ')');
    const kids = [...b.querySelectorAll('*')].filter(e => e.children.length === 0 && e.textContent.trim() && e.getBoundingClientRect().width > 0);
    if (kids.some(e => e.getBoundingClientRect().right > r.right + 1 || e.getBoundingClientRect().left < r.left - 1)) bad.push(name + ' text outside the button');
  } return bad }"""
CLIPPED = """() => { const bad = [], seen = new Set();
  for (const e of document.querySelectorAll('body *')) {
    if (e.children.length || !e.textContent.trim() || e.closest('svg, script, style, #erg') || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const r = e.getBoundingClientRect(); if (r.width < 1) continue;
    let clip = r.right > innerWidth + 1 || r.left < -1 ? 'the view' : '';
    for (let a = e.parentElement; a && !clip && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a), box = a.getBoundingClientRect();
      if ((s.overflowX === 'hidden' || s.overflowX === 'clip') && (r.right > box.right + 1 || r.left < box.left - 1)) clip = (a.id || a.className || a.tagName) }
    const name = (e.id || e.className || e.tagName) + ' "' + e.textContent.trim().slice(0, 20) + '"'; if (clip && !seen.has(name)) { seen.add(name); bad.push('text cut off by ' + clip + ': ' + name) } }
  return bad }"""
OVERFLOW = "(w) => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > w + 1 ? 'horizontal overflow ' + Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) + ' in ' + w : ''"
BAR = """() => { const r = id => document.getElementById(id).getBoundingClientRect(), n = r('btnNext'), m = r('btnMiss'), u = r('btnUndo');
  return { bottom: Math.round(n.bottom), top: Math.round(n.top), h: Math.round(n.height), vh: innerHeight, ok: m.bottom <= innerHeight + 0.5 && u.bottom <= innerHeight + 0.5 && n.bottom <= innerHeight + 0.5 && m.top >= 0, scroll: document.documentElement.scrollHeight > innerHeight + 1 } }"""
PADKEYS = """() => [...document.querySelectorAll('.b-num button, .b-mult button')].map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10] })"""
BOARD_W = "() => Math.round(document.getElementById('board').getBoundingClientRect().width * 10) / 10"
TABS = "() => [...document.querySelectorAll('.b-tabs button')].map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), b.getAttribute('aria-selected'), Math.round(r.width), Math.round(r.height)] })"
STUB_DART = "() => { window.__f = []; window.__dart = window.dart; window.__pos = []; window.dart = f => { window.__f.push({ n: f.n, m: f.m }); window.__pos.push([f.x, f.y]) }; window.__korr = window.korrigieren }"
UNSTUB = "() => { window.dart = window.__dart }"
DARTS = "() => [...document.querySelectorAll('#wuerfe .wurf b')].map(b => b.innerText.trim())"
REST = "() => parseInt(document.getElementById('rest').innerText, 10)"


LOAD_WAIT_BUDGET_S = 300   # all waits of one run together: a busy machine slows the run down, it must not stretch it to hours
LOAD_POLL_S = 5
_load_waited = 0


def load1():
    return float(open("/proc/loadavg").read().split()[0])


def wait_load(limit=16):
    """Load rule: wait while load1 > limit, but at most LOAD_WAIT_BUDGET_S in total over the whole run (one budget, not one per page and size).
    A run that already holds a slot of the shared queue does not wait again."""
    global _load_waited
    if os.environ.get("SCHWER_LAUF_PLATZ"):
        return
    while _load_waited < LOAD_WAIT_BUDGET_S and load1() > limit:
        time.sleep(LOAD_POLL_S); _load_waited += LOAD_POLL_S


def progress(text):
    """One line per page to stderr: when the run is cut off, the caller sees how far it got."""
    print(text, file=sys.stderr, flush=True)


def open_page(br, base, name, w, h, touch=True):
    ctx = br.new_context(viewport={"width": w, "height": h}, locale="de-DE", has_touch=touch, is_mobile=touch, reduced_motion="reduce")
    s = ctx.new_page(); stub(s); s.set_default_timeout(5000)
    s.goto(base + name + ".html"); s.wait_for_function("window.EINST_B", timeout=8000); s.wait_for_timeout(400)
    return ctx, s


def start_game(s, touch=True):
    (s.tap if touch else s.click)("#sLos"); s.wait_for_timeout(700)
    for _ in range(20):   # a start band may cover the stage for a moment; one that waits for OK is dismissed
        cls = s.evaluate("document.getElementById('erg').className").split()
        if "an" not in cls:
            break
        if "haelt" in cls:
            s.tap("#ergBand button")
        s.wait_for_timeout(250)


def tab(s, k):
    s.tap('.b-tabs button[data-k="%s"]' % k); s.wait_for_timeout(250)


def field_checks(s, tag):
    """Pad against board: every key gives the same field as a click on the board."""
    s.evaluate(STUB_DART)
    expect = []
    for mult in (1, 2, 3):
        for n in list(range(1, 21)) + [25, 50]:
            expect.append((n, mult))
    # board reference: click on the field centre
    tab(s, "scheibe")
    ref = {}
    for n in range(1, 21):
        for m in (1, 2, 3):
            s.evaluate("window.__f.length = 0"); x, y = s.evaluate(BOARD_PX, [n, m]); s.mouse.click(x, y); s.wait_for_timeout(15)
            ref[(n, m)] = s.evaluate("window.__f.slice()")
    for m in (1, 2):
        s.evaluate("window.__f.length = 0"); x, y = s.evaluate(BOARD_PX, [25, m]); s.mouse.click(x, y); s.wait_for_timeout(15)
        ref[(25, m)] = s.evaluate("window.__f.slice()")
    tab(s, "zahlen")
    bad = []
    for n, mult in expect:
        s.evaluate("window.__f.length = 0")
        s.tap('.b-mult button[data-m="%d"]' % mult) if mult > 1 else None
        if n in (25, 50) and mult == 3:   # a disabled key takes no tap: click it by script
            s.evaluate("document.querySelector('.b-num button[data-n=\"%d\"]').click()" % n)
        else:
            s.tap('.b-num button[data-n="%d"]' % n)
        got = s.evaluate("window.__f.slice()")
        if n in (25, 50) and mult == 3:
            if got:
                bad.append("TRIPLE + %s was booked %s" % (n, got))
            if not s.evaluate("document.querySelector('.b-num button[data-n=\"%d\"]').disabled" % n):
                bad.append("TRIPLE does not disable key %s" % n)
            s.tap('.b-mult button[data-m="1"]')
            continue
        want = {(50, 1): (25, 2), (50, 2): (25, 2), (25, 1): (25, 1), (25, 2): (25, 2)}.get((n, mult), (n, mult)) if n in (25, 50) else (n, mult)
        if got != [{"n": want[0], "m": want[1]}]:
            bad.append("key %s x%d gave %s, expected %s" % (n, mult, got, want))
        elif ref.get(want) != got:
            bad.append("key %s x%d gave %s but the board gives %s" % (n, mult, got, ref.get(want)))
        if s.evaluate("document.querySelector('.b-mult .an').dataset.m") != "1":
            bad.append("factor not back to SINGLE after key %s x%d" % (n, mult))
        pos = s.evaluate("window.__pos[window.__pos.length - 1]")
        if pos != [None, None]:
            bad.append("key %s x%d carries a position %s, expected none" % (n, mult, pos))
    check(not bad, "%s: pad vs board: %s" % (tag, bad[:5]))
    s.evaluate(UNSTUB)

HELP_BOARD = "() => document.getElementById('board').getBoundingClientRect().width > 0"
SLOTS = "() => [...document.querySelectorAll('#wuerfe .wurf')].map(w => w.innerText.trim().replace(/\\s+/g, ' '))"


def pad_dart(s, n, mult=1):
    if mult > 1:
        s.tap('.b-mult button[data-m="%d"]' % mult)
    s.tap('.b-num button[data-n="%d"]' % n)


def behaviour(br, base, name, tag_size=(390, 844)):
    """Correction, undo, bot turn, BUST band on the third tab, rotation. One page, phone size."""
    w, h = tag_size
    tag = "%s %dx%d behaviour" % (name, w, h)
    # correction through the pad: T20, 5, 1 -> correct dart 2 to 19
    ctx, s = open_page(br, base, name, w, h); start_game(s); tab(s, "zahlen")
    start = s.evaluate(REST) if name == "x01" else None
    for n, mult in ((20, 3), (5, 1), (1, 1)):
        pad_dart(s, n, mult)
    s.tap("#wuerfe .wurf:nth-child(2)"); s.wait_for_timeout(200)
    check(s.evaluate("document.body.classList.contains('korrektur')"), tag + ": tapping a dart does not start the correction")
    pad_dart(s, 19); s.wait_for_timeout(300)
    shown = s.evaluate(DARTS)
    check([x.upper() for x in shown[:3]] == ["T20", "19", "1"], "%s: correction through the pad shows %s" % (tag, shown))
    if name == "x01":
        got = s.evaluate(REST)
        check(got == start - 60 - 19 - 1, "%s: remainder after the correction %s, expected %s" % (tag, got, start - 80))
    check(s.evaluate("(() => { const i = document.querySelector('.b-mult .an'); return i && i.dataset.m })()") == "1", tag + ": factor not SINGLE after the correction")
    ctx.close()
    # ZURÜCK after a pad dart
    ctx, s = open_page(br, base, name, w, h); start_game(s); tab(s, "zahlen")
    start = s.evaluate(REST) if name == "x01" else None
    pad_dart(s, 20, 3)
    check([x.upper() for x in s.evaluate(DARTS)[:1]] == ["T20"], tag + ": the pad dart is not shown")
    s.tap("#btnUndo"); s.wait_for_timeout(300)
    shown = [x for x in s.evaluate(DARTS) if x]
    check(not shown, "%s: ZURÜCK left darts %s" % (tag, shown))
    if name == "x01":
        check(s.evaluate(REST) == start, "%s: remainder %s after ZURÜCK, expected %s" % (tag, s.evaluate(REST), start))
    check(s.evaluate("document.querySelectorAll('#board .pin').length") == 0, tag + ": a pin is left on the board")
    ctx.close()
    # a pad dart draws no pin
    ctx, s = open_page(br, base, name, w, h); start_game(s); tab(s, "zahlen"); pad_dart(s, 7, 3); tab(s, "scheibe")
    check(s.evaluate("document.querySelectorAll('#board .pin').length") == 0, tag + ": a pad dart drew a pin")
    if name == "x01":   # stored without a position, heat map draws nothing and does not fail (no NaN)
        errors = []
        s.on("pageerror", lambda e: errors.append(str(e)))
        rec = s.evaluate("sitzung().wuerfe.map(w => [w.n, w.m, w.x, w.y])")
        check(rec == [[7, 3, None, None]], "%s: stored throw %s, expected one without x/y" % (tag, rec))
        s.evaluate("heatmap(sitzung().wuerfe)")
        pix = s.evaluate("(() => { const c = document.getElementById('heatC'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n })()")
        check(pix == 0, "%s: heat map drew %s pixels for a pad dart" % (tag, pix))
        check(not errors, "%s: page error %s" % (tag, errors[:2]))
    ctx.close()


def behaviour_x01(br, base, w=390, h=844):
    tag = "x01 %dx%d behaviour" % (w, h)
    # no booking on a bot turn
    ctx, s = open_page(br, base, "x01", w, h)
    s.tap("#sBot"); s.wait_for_timeout(200); start_game(s); tab(s, "zahlen")
    for n, mult in ((20, 1), (20, 1), (20, 1)):
        pad_dart(s, n, mult)
    s.tap("#btnNext"); s.wait_for_timeout(100)
    try:
        s.wait_for_function("P().bot", timeout=4000)
        before_after = s.evaluate("(() => { const k = document.querySelector('.b-num button[data-n=\"19\"]'), a = G.aufnahme.length, w = botWirft; k.click(); return [a, G.aufnahme.length, w] })()")
        check(before_after[2] or before_after[0] == before_after[1], "%s: a pad key booked a dart on the bot turn %s" % (tag, before_after))
    except Exception as e:   # the bot never became the player to move: the test setup is wrong
        check(False, "%s: bot turn not reached (%s)" % (tag, str(e)[:80]))
    ctx.close()
    # BUST band on the third tab returns to the board
    ctx, s = open_page(br, base, "x01", w, h); start_game(s)
    s.evaluate("(() => { const ps = pStat(P()); ps.rest = 40; G.rest = 40; G.startRest = 40; zeigen() })()")
    tab(s, "stat")
    check(s.evaluate("document.body.classList.contains('b-stat')"), tag + ": third tab not shown")
    s.evaluate("dart({ n: 20, m: 3 })"); s.wait_for_timeout(700)
    check(s.evaluate("document.getElementById('erg').classList.contains('an')"), tag + ": no result band after the bust")
    check(not s.evaluate("document.body.classList.contains('b-stat')"), tag + ": still on the third tab under the BUST band")
    check(s.evaluate(HELP_BOARD), tag + ": board not shown under the BUST band")
    ctx.close()


def rotation(br, base, name):
    tag = "%s rotation" % name
    ctx, s = open_page(br, base, name, 390, 844); start_game(s); tab(s, "zahlen")
    pad_dart(s, 20, 3)
    s.set_viewport_size({"width": 844, "height": 390}); s.wait_for_timeout(500)
    check(s.evaluate(HELP_BOARD), tag + ": board hidden in landscape")
    check(not s.evaluate("() => [...document.querySelectorAll('.b-tabs, .b-pad')].some(e => e.checkVisibility())"), tag + ": tabs or pad visible in landscape")
    o = s.evaluate(OVERFLOW, 844)
    check(not o, "%s: landscape %s" % (tag, o))
    b = s.evaluate(BAR)
    check(b["ok"], "%s: action bar not visible in landscape %s" % (tag, b))
    s.set_viewport_size({"width": 390, "height": 844}); s.wait_for_timeout(500)
    check(s.evaluate("document.body.classList.contains('b-zahlen')") and s.evaluate("() => document.querySelector('.b-pad').checkVisibility()"), tag + ": ZAHLEN not restored in portrait")
    check(not s.evaluate(HELP_BOARD), tag + ": board visible in ZAHLEN after the rotation")
    pad_dart(s, 5)
    check([x.upper() for x in s.evaluate(DARTS)[:2]] == ["T20", "5"], "%s: pad dart after the rotation: %s" % (tag, s.evaluate(DARTS)))
    ctx.close()


def common_checks(s, w, tag):
    for t in s.evaluate(BUTTONS, MIN_TARGET):
        check(False, "%s: %s" % (tag, t))
    for t in s.evaluate(CLIPPED):
        check(False, "%s: %s" % (tag, t))
    o = s.evaluate(OVERFLOW, w)
    check(not o, "%s: %s" % (tag, o))
    b = s.evaluate(BAR)
    check(b["ok"] and not b["scroll"], "%s: action bar not fully visible or page scrolls %s" % (tag, b))


def main():
    from playwright.sync_api import sync_playwright
    port = free_port()
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(REPO)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(80):
            try:
                urllib.request.urlopen("http://127.0.0.1:%d/index.html" % port, timeout=1)
                break
            except OSError:
                time.sleep(0.1)
        base = "http://127.0.0.1:%d/" % port
        with sync_playwright() as p:
            br = p.chromium.launch()
            for name in PAGES:
                for w, h in SIZES:
                    wait_load()
                    tag = "%s %dx%d" % (name, w, h)
                    progress(tag)
                    ctx, s = open_page(br, base, name, w, h)
                    errors = []
                    s.on("pageerror", lambda e: errors.append(str(e)))
                    start_game(s)
                    check(s.evaluate("document.getElementById('board').getBoundingClientRect().width > 0"), tag + ": game did not start")
                    tabs = s.evaluate(TABS)
                    check(len(tabs) == 3 and tabs[0][1] == "true", "%s: tab row wrong %s" % (tag, tabs))
                    if len(tabs) == 3:
                        want = DRITTER.get(name, "STATISTIK")
                        check(tabs[2][0] == want, "%s: third tab %s, expected %s" % (tag, tabs[2][0], want))
                        check(all(t[3] >= 48 and t[2] >= MIN_TARGET for t in tabs), "%s: tab too small %s" % (tag, tabs))
                    bw = s.evaluate(BOARD_W)
                    row = {"page": name, "size": "%dx%d" % (w, h), "board": bw, "tabs": [t[3] for t in tabs]}
                    common_checks(s, w, tag + " scheibe")
                    tab(s, "zahlen")
                    check(not s.evaluate("(() => { const b = document.getElementById('board'); return b.getBoundingClientRect().width > 0 })()"), tag + ": board still visible in ZAHLEN")
                    keys = s.evaluate(PADKEYS)
                    row["key_min"] = [min(k[1] for k in keys), min(k[2] for k in keys)]
                    check(len(keys) == 25, "%s: %d keys" % (tag, len(keys)))
                    if w >= 390:
                        small = [k for k in keys if k[0].isdigit() and (k[1] < MIN_KEY_W or k[2] < (MIN_KEY_H if name in KEY_H_54 else MIN_TARGET))]
                        check(not small, "%s: keys smaller than %dx%d: %s" % (tag, MIN_KEY_W, MIN_KEY_H, small[:3]))
                    pb = s.evaluate("(() => { const r = document.querySelector('.b-pad').getBoundingClientRect(), l = document.querySelector('.leiste').getBoundingClientRect(); return [Math.round(r.bottom), Math.round(l.top)] })()")
                    check(pb[0] <= pb[1] + 1, "%s: pad %s overlaps the action bar" % (tag, pb))
                    common_checks(s, w, tag + " zahlen")
                    tab(s, "stat")
                    shown = s.evaluate("""() => [...document.querySelectorAll('.links > .werte, .links > .rangliste, .links > .kl-liste, .links > .pl-liste, .links > .ck-tafel')].filter(e => e.checkVisibility()).map(e => e.className)""")
                    check(len(shown) >= 1, "%s: nothing shown in the third tab" % tag)
                    check(not s.evaluate("document.getElementById('board').getBoundingClientRect().width > 0"), tag + ": board visible in the third tab")
                    common_checks(s, w, tag + " " + tabs[2][0] if len(tabs) == 3 else tag)
                    tab(s, "scheibe")
                    check(s.evaluate("document.getElementById('board').getBoundingClientRect().width > 0"), tag + ": board gone after SCHEIBE")
                    if (w, h) in ((390, 844), (820, 1180)):
                        field_checks(s, tag)
                    check(not errors, "%s: page error %s" % (tag, errors[:2]))
                    messung.append(row)
                    ctx.close()
            # real darts through the pad: T20, 25, D16
            for name in [n for n in ("x01", "cricket", "atc") if n in PAGES]:
                for w, h in SIZES:
                    wait_load()
                    tag = "%s %dx%d flow" % (name, w, h)
                    progress(tag)
                    ctx, s = open_page(br, base, name, w, h)
                    start_game(s)
                    tab(s, "zahlen")
                    start = s.evaluate(REST) if name == "x01" else None
                    for mult, n in ((3, 20), (1, 25), (2, 16)):
                        if mult > 1:
                            s.tap('.b-mult button[data-m="%d"]' % mult)
                        s.tap('.b-num button[data-n="%d"]' % n)
                    shown = s.evaluate(DARTS)
                    labels = ["T20", "25", "D16"]
                    check([x.upper() for x in shown[:3]] == labels, "%s: darts shown %s, expected %s" % (tag, shown, labels))
                    if name == "x01":
                        got = s.evaluate(REST)
                        check(got == start - 60 - 25 - 32, "%s: remainder %s, expected %s" % (tag, got, start - 117))
                    check(s.evaluate("document.querySelector('.b-mult .an').dataset.m") == "1", tag + ": factor not SINGLE after the darts")
                    common_checks(s, w, tag)
                    ctx.close()
            for name in [n for n in ("x01", "cricket") if n in PAGES]:
                wait_load()
                behaviour(br, base, name)
                rotation(br, base, name)
            if "x01" in PAGES:
                wait_load()
                behaviour_x01(br, base)
            # wide screen: no tabs, no pad, board as before
            for w, h in ((1280, 1024), (1920, 1080)):
                for name in ("x01", "cricket", "atc"):
                    ctx, s = open_page(br, base, name, w, h, touch=False)
                    start_game(s, touch=False)
                    vis = s.evaluate("() => [...document.querySelectorAll('.b-tabs, .b-pad')].some(e => e.checkVisibility())")
                    check(not vis, "%s %dx%d: tabs or pad visible on the wide screen" % (name, w, h))
                    check(s.evaluate("document.getElementById('board').getBoundingClientRect().width > 0"), "%s %dx%d: board not visible" % (name, w, h))
                    ctx.close()
            # phone landscape keeps the old layout
            ctx, s = open_page(br, base, "x01", 844, 390)
            start_game(s)
            check(not s.evaluate("() => [...document.querySelectorAll('.b-tabs, .b-pad')].some(e => e.checkVisibility())"), "phone landscape: tabs visible")
            ctx.close()
            br.close()
    finally:
        srv.terminate()
        try:
            srv.wait(timeout=5)
        except subprocess.TimeoutExpired:
            srv.kill()
    print(json.dumps({"befunde": findings, "messung": messung}))
    sys.exit(1 if findings else 0)


if __name__ == "__main__":
    main()
