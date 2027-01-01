#!/usr/bin/env python3
"""Hostile player names on the screens listed below, in real browsers (Playwright) against a real API and the real pages.
Usage: python3 tests/e2e_names.py [repo-root] [--browser chromium|webkit] [--only SURFACE,...] [--planted]
(prints one JSON line at the end, exit 0 only without findings).
Setup: API and pages on 127.0.0.1 at free ports, the database in a temporary folder, both removed at the end.
Surfaces, each in German and English: the 15 game pages, the profile (with games another account recorded), the account
administration, the invitation windows and a whole online match.
A finding is an element that a name created, or a script it started. JavaScript errors and unreachable states are findings too.
--planted runs the same probe against a throwaway copy with escaping switched off and succeeds only if every surface
then shows a foreign element or script: a probe that cannot turn red proves nothing."""
import contextlib, json, re, shutil, signal, subprocess, sys, tempfile, time
from pathlib import Path

ARGS = sys.argv[1:]
PLANTED = "--planted" in ARGS
ONLY = ARGS[ARGS.index("--only") + 1].split(",") if "--only" in ARGS else None
if PLANTED:
    ARGS.remove("--planted")
if ONLY:
    del ARGS[ARGS.index("--only"):ARGS.index("--only") + 2]
sys.argv[1:] = ARGS   # e2e_online reads the repository root and --browser from the command line
sys.path.insert(0, str(Path(__file__).resolve().parent))
import e2e_online as online  # noqa: E402

GAMES = ["100darts", "121", "61", "atc", "baseball", "bobs27", "cricket", "doppelrunde", "halveit", "killer",
         "leiter170", "random", "shanghai", "t20", "x01"]
LANGUAGES = ["de", "en"]
PAGES_PER_BROWSER = 5   # more open pages in one browser process exceed the memory limit of a test run
ELEMENT_NAME = "<img src=x onerror=Z()>"   # at most 24 characters: local profiles cut longer names
QUOTE_NAME = "\"'><b zz=1>"                 # leaves a quoted attribute
HOSTILE_ACCOUNTS = [("player1", ELEMENT_NAME), ("player2", QUOTE_NAME)]
FOREIGN = "[zz], img[src='x' i]"
# Records every foreign element that ever entered the document: windows are replaced again quickly.
DETECT = """window.__hits = new Set(); window.Z = () => window.__hits.add('script');
  new MutationObserver(records => { for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1)
    for (const e of [n, ...n.querySelectorAll('*')]) if (e.matches(%s)) window.__hits.add('element ' + e.tagName.toLowerCase())
  }).observe(document, { childList: true, subtree: true });""" % json.dumps(FOREIGN)
VISITS = 4
# How each page reaches its end with a winner. A match cannot be played out in a few throws, so the page is put there.
# 121 and 61 have no end.
END = {"100darts": "spielEnde(true)", "halveit": "spielEnde(true)", "t20": "spielEnde(true)",
       "bobs27": "spielEnde()", "doppelrunde": "spielEnde()", "leiter170": "spielEnde()", "random": "spielEnde()",
       "x01": "spielEnde(runde[0])", "cricket": "siegSetzen(runde[0], '')",
       "atc": "runde[0].s.fertig = 9; pruefeSieg()", "baseball": "GS.ende = true; pruefeSieg()",
       "shanghai": "runde[0].s.shanghai = true; pruefeSieg()", "killer": "runde.slice(1).forEach(p => p.raus = true); pruefeSieg()"}
# killer draws the numbers at random; with 20 and 18 the visits below (20, 19, 18, 17) end the game, which then stays locked
START = {"killer": "runde[0].zahl = 1; runde[1].zahl = 2"}
# every guard between a hostile name and the page: pattern and the replacement that switches it off. The administration has two,
# the server passes on nothing but a start score and the page writes plain text.
PLANT = [("assets/seite-*.js", r"const esc=s=>String\(s==null\?'':s\)\.replace\(.*?\);(?=\r?\n)", "const esc=s=>String(s==null?'':s);"),
         ("assets/online.js", r"const esc = s => String\(s == null \? '' : s\)\.replace\(.*?\);(?=\r?\n)", "const esc = s => String(s == null ? '' : s);"),
         ("assets/seite-profil-basis.js", r"if\(text!=null\) e\.textContent=String\(text\);", "if(text!=null) e.innerHTML=String(text);"),
         ("assets/seite-verwaltung.js", r"if\(text!=null\) e\.textContent=text;", "if(text!=null) e.innerHTML=text;"),
         ("api/key_figures.py", r"start_score\.group\(1\) if start_score else ''", "start_score.group(1) if start_score else row['modus']")]


def context_for(browser, env, account, lang):
    ctx, page = online.new_player(browser, env, account, "%s %s" % (account, lang))
    ctx.add_init_script("localStorage.setItem('tjdarts.sprache', %s)" % json.dumps(lang))
    ctx.add_init_script(DETECT)
    return ctx, page


def collect(hits, *pages):
    """Read the recorder of each page; call before a page navigates away, the record lives in the document."""
    for page in pages:
        hits.update(page.evaluate("Array.from(window.__hits || [])"))


# ---------- surfaces: each takes (env, browser, lang, hits) and adds what it found to hits ----------
def game_surface(name):
    def run(env, browser, lang, hits):
        ctx, page = context_for(browser, env, "player1", lang)
        try:
            # reloading while the account list is still on its way makes WebKit report a failed request
            with page.expect_response(lambda r: r.url.endswith("/api/konten"), timeout=online.TIMEOUT_MS):
                page.goto(env.origin + "/" + name + "?kamera=0")
            key = page.evaluate("KEY")
            page.evaluate("([k, names]) => localStorage.setItem(k, JSON.stringify({ mit: [0, 1], profile: names.map(n => ({ name: n })) }))",
                          [key, [ELEMENT_NAME, QUOTE_NAME]])
            page.reload()
            page.wait_for_function("document.getElementById('sLos').getBoundingClientRect().width > 0", timeout=online.TIMEOUT_MS)
            page.click("#sLos")
            if name in START:
                page.evaluate("() => { %s }" % START[name])
            for visit in range(VISITS):
                page.wait_for_function("!gesperrt", timeout=online.TIMEOUT_MS)
                page.evaluate("v => { for (let i = 0; i < 3; i++) dart({ n: 20 - v, m: 1 }); const b = document.getElementById('btnNext'); if (b) b.click() }", visit)
            collect(hits, page)
            page.evaluate("statistikZeigen()")
            if name in END:
                page.evaluate("() => { %s }" % END[name])   # the end banner names the winner
                page.wait_for_selector("#ergBand:is(.band)", timeout=online.TIMEOUT_MS)
                page.wait_for_timeout(2000)   # the banner appears after a short delay
                if page.evaluate("typeof SIEGWARTET !== 'undefined' && !!SIEGWARTET"):   # the winning dart waits for OK and names the winner too
                    collect(hits, page)
                    page.evaluate("siegBestaetigen()")
                    page.wait_for_timeout(2000)
            collect(hits, page)
            if not page.evaluate("n => document.body.textContent.toUpperCase().includes(n)", ELEMENT_NAME.upper()) and \
               not page.evaluate("n => document.body.textContent.includes(n)", QUOTE_NAME):
                online.findings.append("neither name is on the screen")
        finally:
            ctx.close()
    return run


def record_games(env):
    """Games that the admin records into the statistics of player1, with hostile text in mode, names and results."""
    now = int(time.time() * 1000)
    for number in range(2):
        players = [{"name": ELEMENT_NAME, "konto": "player1", "ergebnis": {"sieg": True, "legs_gewonnen": QUOTE_NAME, "punkte": 100, "darts": 9}},
                   {"name": QUOTE_NAME, "konto": None, "ergebnis": {"score": ELEMENT_NAME}}]
        game = {"id": "names-probe-%d" % number, "spiel": "x01", "modus": ELEMENT_NAME if number else QUOTE_NAME, "start": now - 60000, "ende": now,
                "spieler": players, "wuerfe": [{"nr": 0, "spieler": 0, "x": None, "y": None, "n": 20, "m": 1, "rest": 481}]}
        status, answer, _ = env.call("POST", "/api/spiele", game, "admin")
        if status != 201:
            raise RuntimeError("recording a game answered %s %s" % (status, answer))


def open_every_game(page, hits):
    page.wait_for_selector("#spiele button[data-id]", timeout=online.TIMEOUT_MS)
    for button in page.query_selector_all("#spiele button[data-id]"):
        button.click()
        page.wait_for_selector("#spInhalt .detail-sp", timeout=online.TIMEOUT_MS)
        collect(hits, page)
        page.keyboard.press("Escape")
        page.wait_for_selector("#dlgSpiel:is(.an)", state="detached", timeout=online.TIMEOUT_MS)


def profile_surface(env, browser, lang, hits):
    record_games(env)
    ctx, page = context_for(browser, env, "player1", lang)
    try:
        page.add_init_script("localStorage.setItem('tjkonto.statwahl', JSON.stringify({ modus: '', zeitraum: 'alles' }))")   # every game, not only 501
        page.goto(env.origin + "/profil")
        open_every_game(page, hits)
    finally:
        ctx.close()


def admin_surface(env, browser, lang, hits):
    record_games(env)
    ctx, page = context_for(browser, env, "admin", lang)
    try:
        page.goto(env.origin + "/verwaltung")
        page.wait_for_selector("#zahlen:not([hidden])", timeout=online.TIMEOUT_MS)
        shown = page.inner_text("body")
        for account in ("player1", "player2"):
            assert account not in shown, "the key figures must not name an account"
        collect(hits, page)
    finally:
        ctx.close()


@contextlib.contextmanager
def invited_pair(env, browser, lang):
    """Two signed-in players on x01; player1 has invited player2 through the list of the start window."""
    contexts = []
    try:
        for account, _ in HOSTILE_ACCOUNTS:
            contexts.append(context_for(browser, env, account, lang))
        one, two = contexts[0][1], contexts[1][1]
        for page in (one, two):
            page.goto(env.origin + "/x01")
        one.wait_for_selector('#sOnlineListe button[data-k="player2"]', timeout=online.TIMEOUT_MS)
        # the match script of e2e_online plays exactly these settings; with another start score its check-out does not finish a leg
        for choice in ('#sStart button[data-v="170"]', '#sLegs button[data-v="%d"]' % online.LEGS_PER_SET, "#sMitSets",
                       '#sSets button[data-v="%d"]' % online.SETS_TO_WIN, '#sOnlineListe button[data-k="player2"]'):
            one.click(choice)
        two.wait_for_selector("#onlDlg .o-ja", timeout=online.TIMEOUT_MS)
        yield one, two
    finally:
        for ctx, _ in contexts:
            ctx.close()


def invitation_surface(env, browser, lang, hits):
    with invited_pair(env, browser, lang) as (one, two):
        collect(hits, one, two)   # waiting window and invitation window
        two.click("#onlDlg .o-nein")
        one.wait_for_selector("#onlDlg .o-ok", timeout=online.TIMEOUT_MS)   # "... is not playing"
        collect(hits, one, two)


def online_surface(env, browser, lang, hits):
    with invited_pair(env, browser, lang) as (one, two):
        two.click("#onlDlg .o-ja")
        for page in (one, two):
            page.wait_for_url(re.compile(r"/x01\?online=[a-f0-9]{32}$"), timeout=online.TIMEOUT_MS)
        mid = one.url.split("online=")[1]
        try:
            online.play_match(env, {"player1": one, "player2": two}, mid, 1, "online " + lang)
            for page in (one, two):
                page.evaluate("statistikZeigen()")
        finally:
            collect(hits, one, two)   # a match that breaks off must not lose what the pages already recorded


def surfaces():
    table = {"game-%s" % name: game_surface(name) for name in GAMES}
    table.update(profile=profile_surface, admin=admin_surface, invitation=invitation_surface, online=online_surface)
    return {"%s:%s" % (name, lang): (run, lang) for name, run in table.items() for lang in LANGUAGES}


def chunks(items, size):
    return [items[i:i + size] for i in range(0, len(items), size)]


def probe(selected):
    """Run the selected surfaces; returns ({surface: sorted hits}, problems that are not hits)."""
    from playwright.sync_api import sync_playwright
    table, found, problems = surfaces(), {}, []
    with sync_playwright() as p:
        for group in chunks(selected, PAGES_PER_BROWSER):
            browser = getattr(p, online.BROWSER).launch()
            try:
                for surface in group:
                    run, lang = table[surface]
                    hits = set()
                    tmp = tempfile.mkdtemp(prefix="darts-e2e-names-")
                    env = None
                    try:
                        env = online.Env(tmp, HOSTILE_ACCOUNTS)
                        env.add_account("admin", "Admin", "admin")
                        run(env, browser, lang, hits)
                    except Exception as error:   # one broken surface must not hide the others; it is reported
                        for cause in filter(None, (error.__context__, error)):   # an error while collecting must not hide the first one
                            problems.append("%s: %s" % (surface, str(cause).split("\n")[0][:200]))
                    finally:
                        if env:
                            env.close()
                        shutil.rmtree(tmp, ignore_errors=True)
                    found[surface] = sorted(hits)
                    for text in online.console_errors + online.api_errors + online.findings:
                        problems.append("%s: %s" % (surface, text))
                    del online.console_errors[:], online.api_errors[:], online.findings[:]
                    print(surface, found[surface], file=sys.stderr, flush=True)
            finally:
                browser.close()
    return found, problems


def planted_copy(target):
    """Copy of the repository with every name-escaping helper switched off."""
    shutil.copytree(online.REPO, target, ignore=shutil.ignore_patterns(".git", "node_modules", "dist", "*-out"))
    for pattern, search, replacement in PLANT:
        files = sorted(target.glob(pattern))
        changed = 0
        for path in files:
            text, count = re.subn(search, lambda _: replacement, path.read_text(encoding="utf-8"))
            path.write_text(text, encoding="utf-8")
            changed += count
        if not changed:
            raise RuntimeError("nothing to switch off in %s: the planted error would not be planted" % pattern)


def run_planted(selected):
    """Run the probe against the planted copy; every selected surface must show at least one hit."""
    with tempfile.TemporaryDirectory(prefix="darts-e2e-names-planted-") as tmp:
        copy = Path(tmp) / "repo"
        planted_copy(copy)
        command = [sys.executable, str(Path(__file__).resolve()), str(copy), "--browser", online.BROWSER, "--only", ",".join(selected)]
        result = subprocess.run(command, stdout=subprocess.PIPE, text=True)
    report = json.loads(result.stdout.strip().splitlines()[-1])
    green = [s for s in selected if not report["hits"].get(s)]
    reasons = [text for text in report["befunde"] if text.split(": ")[0] in green]   # why the probe did not get as far as the name
    return report["hits"], ["%s: stays green with escaping switched off" % s for s in green] + reasons


def main():
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # `timeout` sends SIGTERM; without this the cleanup is skipped
    selected = ONLY or list(surfaces())
    unknown = [s for s in selected if s not in surfaces()]
    if unknown:
        sys.exit("unknown surfaces: %s" % ", ".join(unknown))
    if PLANTED:
        hits, befunde = run_planted(selected)
    else:
        hits, problems = probe(selected)
        befunde = ["%s: %s" % (s, ", ".join(found)) for s, found in hits.items() if found] + problems
    print(json.dumps({"befunde": befunde, "hits": hits, "checked": len(selected)}, ensure_ascii=False))
    sys.exit(1 if befunde else 0)


if __name__ == "__main__":
    main()
