#!/usr/bin/env python3
"""Online x01 match in two real browsers (Playwright): two signed-in accounts in two separate browser contexts play
through a set end against a real API and the real pages.
Usage: python3 tests/e2e_online.py [repo-root] [--browser chromium|webkit]   (prints one JSON line at the end, exit 0 only without findings).
Setup: API and pages on 127.0.0.1 at free ports, the database in a temporary folder, both removed at the end.
Accounts "Player One" (player1) and "Player Two" (player2) are friends.
Cases (each with first to 2 sets and first to 2 legs per set, start value 170, so every visit is short):
  rule 1: invitation and acceptance through the dialogs of the pages, the client states rule 1. After every visit both
          browsers show the same state and the same player to throw as the server and as the rules; after each set
          the first thrower follows rule 1 (alternates every leg); the stored match says rule 1; the match ends with
          the same winner in both browsers and on the server.
  rule 2: a match whose stored rule is set to 2 in the database runs on the same pages by rule 2 (first thrower of a new set is the seat
          after the first thrower of the previous set).
  reload: reloading both pages in the middle of a running match keeps the state and the player to throw.
Over the whole run: no 409 and no 500 answer of the API, no JavaScript error and no failed request in the browser console.
Waiting happens only on states (with an upper bound), never for a fixed time."""
import http.client, json, os, re, shutil, signal, sqlite3, sys, tempfile, threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from page_server import PageServer, QuietHandler

ARGS = sys.argv[1:]
BROWSER = ARGS[ARGS.index("--browser") + 1] if "--browser" in ARGS else "chromium"
if "--browser" in ARGS:
    del ARGS[ARGS.index("--browser"):ARGS.index("--browser") + 2]
REPO = Path(ARGS[0]).resolve() if ARGS else Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "api"))
import darts_api as api  # noqa: E402

VIEWPORT = {"width": 1280, "height": 1024}   # board screen: the board is clickable, no tabs
PHONE = {"width": 360, "height": 780}
TIMEOUT_MS = 15000
PASSWORD = "test-password-1"
ACCOUNTS = [("player1", "Player One"), ("player2", "Player Two")]
LOSER_VISIT = [{"n": 20, "m": 3}, {"n": 20, "m": 1}, {"n": 5, "m": 1}]      # 85 points, no check-out
CHECKOUT_170 = [{"n": 20, "m": 3}, {"n": 20, "m": 3}, {"n": 25, "m": 2}]   # T20 T20 bull
LEGS_PER_SET, SETS_TO_WIN = 2, 2
# winner of each leg: set 1 seat 0, set 2 seat 1, set 3 seat 0 (the deciding set)
LEG_WINNERS = [0, 0, 1, 1, 0, 0]
findings, api_errors, console_errors = [], [], []
lock = threading.Lock()


def check(ok, text):
    if not ok:
        findings.append(text)


# ---------- servers ----------
class Web(QuietHandler):
    """Static pages plus a proxy of /api/ to the API: the pages and the API share one origin, as behind the real web server."""
    api_port = 0

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(REPO), **kwargs)

    def _proxy(self, method):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        conn = http.client.HTTPConnection("127.0.0.1", self.api_port, timeout=40)
        headers = {k: v for k, v in self.headers.items() if k.lower() in ("cookie", "content-type", "origin", "accept", "x-sprache")}
        headers["X-Real-IP"] = "198.18.2.2"
        conn.request(method, self.path, body=body, headers=headers)
        r = conn.getresponse(); data = r.read(); conn.close()
        if r.status in (409, 500):
            with lock:
                api_errors.append("%s %s -> %d" % (method, self.path.split("?")[0], r.status))
        self.send_response(r.status)
        for k, v in r.getheaders():
            if k.lower() in ("content-type", "set-cookie", "cache-control"):
                self.send_header(k, v)
        self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError):
            pass   # the browser closed a waiting request (long poll) when its page ended

    def do_GET(self):
        if self.path.startswith("/api/"):
            return self._proxy("GET")
        path, _, query = self.path.partition("?")
        if path == "/":
            path = "/index.html"
        if not (REPO / path.lstrip("/")).exists() and (REPO / (path.lstrip("/") + ".html")).exists():
            path += ".html"
        self.path = path + ("?" + query if query else "")
        return super().do_GET()

    def do_POST(self):
        if self.path.startswith("/api/"):
            return self._proxy("POST")
        self.send_error(405)

    def do_PUT(self):
        if self.path.startswith("/api/"):
            return self._proxy("PUT")
        self.send_error(405)


def http_json(port, method, path, body=None, cookie=None, origin=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=40)
    headers = {"X-Real-IP": "198.18.1.1"}
    if method != "GET":
        headers["Content-Type"] = "application/json"; headers["Origin"] = origin
    if cookie:
        headers["Cookie"] = "darts_sitzung=" + cookie
    conn.request(method, path, body=None if method == "GET" else json.dumps(body or {}).encode(), headers=headers)
    r = conn.getresponse(); data = r.read(); cookie_header = r.getheader("Set-Cookie"); conn.close()
    return r.status, (json.loads(data) if data else None), cookie_header


class Env:
    """The running API and web server plus the signed-in accounts, the first two of them friends."""

    def __init__(self, tmp, accounts=ACCOUNTS):
        self.web = PageServer(("127.0.0.1", 0), Web)
        self.origin = "http://127.0.0.1:%d" % self.web.server_address[1]
        self.app = api.App(os.path.join(tmp, "darts.db"), [self.origin], self.origin, cookie_secure=False)
        self.api_server = api.server(self.app, "127.0.0.1", 0)
        self.api_server.RequestHandlerClass.log_message = lambda *args: None
        self.api_port = self.api_server.server_address[1]
        Web.api_port = self.api_port
        for server in (self.web, self.api_server):
            threading.Thread(target=server.serve_forever, daemon=True).start()
        self.cookies = {}
        for name, display in accounts:
            self.add_account(name, display)
        for me, other in (accounts[0][0], accounts[1][0]), (accounts[1][0], accounts[0][0]):
            self.call("POST", "/api/freunde", {"name": other}, me)

    def add_account(self, name, display, role="spieler"):
        """Create an account, redeem its invitation and keep the session cookie."""
        link = self.app.create_account(name, role, display)
        _, _, cookie_header = self.call("POST", "/api/einladung", {"token": link.split("einladung=")[1], "passwort": PASSWORD})
        self.cookies[name] = cookie_header.split(";")[0].split("=", 1)[1]

    def call(self, method, path, body=None, account=None):
        return http_json(self.api_port, method, path, body, self.cookies.get(account), self.origin)

    def close(self):
        for server in (self.web, self.api_server):
            server.shutdown(); server.server_close()


# ---------- browser ----------
DETECTION_SERVICE = "http://localhost:3180/"   # the pages look for a local detection service; there is none and its request is cut off below
# WebKit now and then reports the same cut-off request as a page error, with the start of the address missing
CUT_OFF_PAGE_ERROR = re.compile(r"(?:http:/)?/localhost:3180/\S* due to access control checks\.")


def watch(page, label):
    """Collect JavaScript errors, console errors and failed requests; only the cut-off detection service is no finding."""
    def console(m):
        if m.type == "error" and not m.location.get("url", "").startswith(DETECTION_SERVICE):
            console_errors.append("%s: console %s %s %s" % (label, m.type, m.text[:160], m.location.get("url", "")))

    def failed(r):   # WebKit also reports the waiting event request that a reload cancels
        if not r.url.startswith(DETECTION_SERVICE) and not r.url.split("?")[0].endswith("/ereignisse"):
            console_errors.append("%s: request failed %s" % (label, r.url.split("?")[0]))

    def page_error(e):
        if not CUT_OFF_PAGE_ERROR.fullmatch(str(e)):
            console_errors.append("%s: page error %s" % (label, str(e)[:200]))
    page.on("pageerror", page_error)
    page.on("console", console)
    page.on("requestfailed", failed)


def new_player(browser, env, account, display):
    ctx = browser.new_context(viewport=VIEWPORT, locale="de-DE", reduced_motion="reduce")
    ctx.add_cookies([{"name": "darts_sitzung", "value": env.cookies[account], "url": env.origin}])
    page = ctx.new_page(); watch(page, display)
    # anything but the own origin is blocked: no analytics, no fonts, and no way to leave the machine
    page.route(re.compile(r"^(?!http://127\.0\.0\.1:%d/)" % env.web.server_address[1]), lambda route: route.abort())
    page.route("**/assets/stimmen/pakete.json", lambda route: route.fulfill(status=200, content_type="application/json", body="[]"))   # the list of voice packs is built at release time
    return ctx, page


STATE = """() => ({ dran: dranIdx, leg: legNr, starter: legStarter, over: !!spielVorbei,
  rest: runde.map(p => pStat(p).rest), legs: runde.map(p => pStat(p).legs), sets: runde.map(p => pStat(p).sets),
  names: runde.map(p => p.name), winner: matchSieger ? matchSieger.name : null })"""
BOARD_PX = """([n, m]) => { const svg = document.getElementById('board'), i = ORDER.indexOf(n); let x, y;
  if (n === 25) { x = 0; y = m === 2 ? 0 : -11 } else { const r = m === 3 ? 103 : m === 2 ? 166 : 135, a = (i * 18 - 90) * Math.PI / 180; x = r * Math.cos(a); y = r * Math.sin(a) }
  const pt = svg.createSVGPoint(); pt.x = x; pt.y = y; const q = pt.matrixTransform(svg.getScreenCTM()); return [q.x, q.y] }"""


def server_view(env, account, mid):
    st, j, _ = env.call("GET", "/api/online/" + mid, account=account)
    check(st == 200, "server view of %s answered %s" % (mid[:6], st))
    return j


def page_state(page):
    return page.evaluate(STATE)


def wait_ready(page):
    """Wait until the match is loaded into the page (both seats known, the start window closed) and the loading screen is gone: it swallows clicks."""
    page.wait_for_function("typeof runde !== 'undefined' && runde.length === 2 && !document.getElementById('setup').classList.contains('an') && !document.documentElement.classList.contains('ladebild')", timeout=TIMEOUT_MS)


def throw_dart(page, dart):
    x, y = page.evaluate(BOARD_PX, [dart["n"], dart["m"]])
    page.mouse.click(x, y)


def play_visit(page, darts):
    """Throw the darts on the board; a visit of three darts is closed with AUFNAHME FERTIG, a check-out with OK in the result band."""
    for dart in darts:
        # the page sends each dart without waiting; a visit that overtakes its last dart makes the server refuse that dart
        with page.expect_response(lambda response: response.url.endswith("/dart"), timeout=TIMEOUT_MS):
            if dart["n"] == 0:
                page.click("#btnMiss")
            else:
                throw_dart(page, dart)
    page.click("#fOk" if darts is CHECKOUT_170 else "#btnNext")


# ---------- plan: every leg is won by one visit of 170, the opening thrower of a leg that the winner does not open throws 85 first ----------
def build_plan(first, rule, start):
    """List of (seat, darts, expected state) for the whole match under the given rule version."""
    starter, leg, set_first = first, 1, first
    legs, sets, rest = [0, 0], [0, 0], [start, start]
    plan = []

    def want(dran, over):
        return {"dran": dran, "leg": leg, "starter": starter, "rest": list(rest), "legs": list(legs), "sets": list(sets), "over": over}

    for winner in LEG_WINNERS:
        if starter != winner:
            rest[starter] = start - 85
            plan.append((starter, LOSER_VISIT, want(winner, False)))
        legs[winner] += 1
        next_starter = 1 - starter
        set_won = legs[winner] >= LEGS_PER_SET
        if set_won:
            sets[winner] += 1
            legs = [0, 0]
            if rule == 2:
                next_starter = 1 - set_first
            set_first = next_starter
        if set_won and sets[winner] >= SETS_TO_WIN:
            rest[winner] = 0
            plan.append((winner, CHECKOUT_170, want(winner, True)))
            return plan
        leg, starter, rest = leg + 1, next_starter, [start, start]
        plan.append((winner, CHECKOUT_170, want(starter, False)))
    raise AssertionError("the plan does not end the match")


def wait_state(pages, want, text):
    """Both pages show the expected state; the failure names the page and what it shows."""
    expected = json.dumps([want["dran"], want["leg"], want["starter"], want["rest"], want["legs"], want["sets"], want["over"]], separators=(",", ":"))   # the page compares with JSON.stringify
    probe = "(e => JSON.stringify([dranIdx, legNr, legStarter, runde.map(p => pStat(p).rest), runde.map(p => pStat(p).legs), runde.map(p => pStat(p).sets), !!spielVorbei]) === e)"
    for label, page in pages.items():
        try:
            page.wait_for_function(probe + "(%s)" % json.dumps(expected), timeout=TIMEOUT_MS)
        except Exception:
            findings.append("%s: %s did not reach %s, shows %s" % (text, label, expected, json.dumps(page_state(page))))
            return False
    return True


def check_server(env, mid, want, rule, text):
    """The stored state equals the expected one and keeps the rule version."""
    view = server_view(env, "player1", mid)
    st = view["stand"]
    got = {"dran": st["dran"], "leg": st["leg"], "starter": st["starter"], "rest": st["rest"], "legs": st["legs"], "sets": st["sets"], "over": bool(st["ende"])}
    check(got == want, "%s: server state %s instead of %s" % (text, json.dumps(got), json.dumps(want)))
    check(view["regel"] == rule, "%s: stored rule %s instead of %s" % (text, view["regel"], rule))


def reload_pages(pages, mid, want, text):
    for page in pages.values():
        page.reload()
        wait_ready(page)
    wait_state(pages, want, text + " after reload")


def play_match(env, pages, mid, rule, label, reload_after=()):
    """Play the whole match, compare both browsers, the server and the rules after each visit, then check the end."""
    view = server_view(env, "player1", mid)
    seats = [s["konto"] for s in view["spieler"]]
    start = view["einstellungen"]["start"]
    plan = build_plan(view["anwurf"], rule, start)
    check(view["regel"] == rule, "%s: stored rule %s instead of %s before the first visit" % (label, view["regel"], rule))
    for page in pages.values():
        wait_ready(page)
    wait_state(pages, {"dran": view["anwurf"], "leg": 1, "starter": view["anwurf"], "rest": [start, start], "legs": [0, 0], "sets": [0, 0], "over": False}, label + " start")
    for number, (seat, darts, want) in enumerate(plan, 1):
        text = "%s visit %d (leg %d)" % (label, number, want["leg"])
        page = pages[seats[seat]]
        page.wait_for_function("() => dranIdx === %d && !P().fern && !gesperrt && !document.getElementById('erg').classList.contains('an')" % seat, timeout=TIMEOUT_MS)   # the planned thrower is up in his own browser
        play_visit(page, darts)
        if not wait_state(pages, want, text):
            return
        check_server(env, mid, want, rule, text)
        if number in reload_after:
            reload_pages(pages, mid, want, text)
    final = server_view(env, "player1", mid)
    check(final["status"] == "beendet", "%s: server status %s instead of beendet" % (label, final["status"]))
    winner = plan[-1][0]
    check(final["sieger"] == winner, "%s: server winner %s instead of seat %d" % (label, final["sieger"], winner))
    names = [s["anzeigename"] for s in final["spieler"]]
    for who, page in pages.items():
        state = page_state(page)
        check(state["winner"] == names[winner], "%s: %s shows winner %s instead of %s" % (label, who, state["winner"], names[winner]))
    check(final["regel"] == rule, "%s: stored rule %s at the end" % (label, final["regel"]))


# ---------- cases ----------
def check_phone_header(page):
    """The connection display once pushed the gear off the screen of a phone, so the settings were out of reach during a match."""
    wait_ready(page)
    page.set_viewport_size(PHONE)
    for state in ("ok", "offline", "offline lang"):
        right, bottom, hit = page.evaluate("""(state) => { document.getElementById('onlStatus').className = state;
          const gear = document.getElementById('btnEinst'), box = gear.getBoundingClientRect();
          return [box.right, box.bottom, gear.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))] }""", state)
        check(right <= PHONE["width"] and bottom <= PHONE["height"] and hit, "phone header, connection '%s': gear not reachable, right edge %s" % (state, right))
    page.evaluate("document.getElementById('onlStatus').className = 'ok'")
    page.set_viewport_size(VIEWPORT)


def match_through_dialogs(env, browser):
    """Rule 1: the inviter sets up the match in the start window and invites, the other accepts in the invitation window."""
    ctx1, one = new_player(browser, env, ACCOUNTS[0][0], ACCOUNTS[0][1])
    ctx2, two = new_player(browser, env, ACCOUNTS[1][0], ACCOUNTS[1][1])
    try:
        one.goto(env.origin + "/x01")
        two.goto(env.origin + "/x01")
        one.wait_for_selector("#sOnlineListe button", timeout=TIMEOUT_MS)
        one.click('#sStart button[data-v="170"]')
        one.click('#sLegs button[data-v="%d"]' % LEGS_PER_SET)
        one.click("#sMitSets")
        one.click('#sSets button[data-v="%d"]' % SETS_TO_WIN)
        one.click('#sOnlineListe button[data-k="player2"]')
        two.wait_for_selector("#onlDlg .o-ja", timeout=2 * TIMEOUT_MS)   # the page asks for invitations after 1.5 s and then every 15 s
        two.click("#onlDlg .o-ja")
        for page in (one, two):
            page.wait_for_url(re.compile(r"/x01\?online=[a-f0-9]{32}$"), timeout=TIMEOUT_MS)
        mid = one.url.split("online=")[1]
        play_match(env, {"player1": one, "player2": two}, mid, 1, "rule 1 (dialogs)")
        return mid
    finally:
        ctx1.close(); ctx2.close()


def match_through_api(env, browser, rule, label, reload_after=()):
    """A match invited and accepted through the API (no rule stated, so the server stores rule 1). For rule 2 the stored rule is
    set in the test database before the first visit: the server of this release keeps rule 1 even if both clients state 2."""
    settings = {"start": 170, "out": "double", "inn": "straight", "legs": LEGS_PER_SET, "sets": SETS_TO_WIN}
    st, j, _ = env.call("POST", "/api/online/einladen", {"an": "player2", "einstellungen": settings}, "player1")
    check(st == 201, "%s: invitation answered %s" % (label, st))
    mid = j["id"]
    st, _, _ = env.call("POST", "/api/online/%s/annehmen" % mid, {}, "player2")
    check(st == 200, "%s: acceptance answered %s" % (label, st))
    if rule == 2:
        db = sqlite3.connect(env.app.db_path)
        try:
            with db:
                db.execute("UPDATE online_matches SET regel=? WHERE id=?", (rule, mid))
        finally:
            db.close()
    ctx1, one = new_player(browser, env, ACCOUNTS[0][0], ACCOUNTS[0][1])
    ctx2, two = new_player(browser, env, ACCOUNTS[1][0], ACCOUNTS[1][1])
    try:
        one.goto(env.origin + "/x01?online=" + mid)
        two.goto(env.origin + "/x01?online=" + mid)
        if not reload_after:
            check_phone_header(two)
        play_match(env, {"player1": one, "player2": two}, mid, rule, label, reload_after)
    finally:
        ctx1.close(); ctx2.close()


def main():
    from playwright.sync_api import sync_playwright
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # `timeout` sends SIGTERM; without this the finally blocks are skipped
    tmp = tempfile.mkdtemp(prefix="darts-e2e-online-")
    env = None
    try:
        env = Env(tmp)
        with sync_playwright() as p:
            browser = getattr(p, BROWSER).launch()
            try:
                match_through_dialogs(env, browser)
                match_through_api(env, browser, 2, "rule 2 (API)")
                match_through_api(env, browser, 1, "reload", reload_after=(1, 3, 5))
            finally:
                browser.close()
    finally:
        if env:
            env.close()
        shutil.rmtree(tmp, ignore_errors=True)
    for text in api_errors:
        findings.append("API answer: " + text)
    for text in console_errors:
        findings.append("browser: " + text)
    print(json.dumps({"befunde": findings}, ensure_ascii=False))
    sys.exit(1 if findings else 0)


if __name__ == "__main__":
    main()
