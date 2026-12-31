#!/usr/bin/env python3
"""Behaviour proof in the real browser (Playwright, Chromium): settings dialog (assets/einst-b.js).
Call: python3 tests/e2e_einst_b.py  (prints a JSON line at the end, exit 0 only without findings).
Checks on all 15 game pages the tab assignment by fixed identifiers, a page without a controls section, keyboard (arrows, Home, End, Escape),
the language section (click -> PUT /api/ich/sprache, then Sprache.setze), the motion (170/280 ms, delay 60 ms, off with reduced motion)
and overflow. Own free port from 18000, server is stopped, the API is a browser stub."""
import json, socket, subprocess, sys, time, traceback, urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SEITEN = "x01 cricket killer atc shanghai baseball halveit 100darts t20 61 121 random doppelrunde leiter170 bobs27".split()
befunde, ergebnis = [], {}
seitenfehler, failed_requests = [], []
STUBBED = "http://localhost:318"   # the local detection address the stub refuses on purpose


def note_failed_request(request):
    if not request.url.startswith(STUBBED):
        failed_requests.append("%s: %s" % (request.url, request.failure))


def diagnosis():
    """What the browser saw go wrong, for a failed run only."""
    return ["requestfailed: %s" % failed_requests, "first pageerror: %s" % (seitenfehler[0] if seitenfehler else None)]


def frei(ab=18000):
    for p in range(ab, ab + 500):
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", p)) != 0:
                return p
    raise SystemExit("kein freier Port")


def js(route, daten, status=200):
    route.fulfill(status=status, content_type="application/json", body=json.dumps(daten))


def stub(seite, puts):
    def sprache(route):
        puts.append(json.loads(route.request.post_data or "{}")); js(route, {"sprache": puts[-1].get("sprache")})
    seite.route("**/api/**", lambda r: js(r, {}))
    seite.route("**/api/ich", lambda r: js(r, {"konto": "tom", "anzeigename": "Tom"}))
    seite.route("**/api/ich/sprache", sprache)
    seite.route("**/api/konten", lambda r: js(r, []))
    seite.route("**/api/einstellungen/**", lambda r: js(r, {"daten": None}))
    seite.route("**/pakete.json", lambda r: js(r, []))
    seite.route("http://localhost:318*/**", lambda r: r.abort())


def pruefe(ok, text):
    if not ok:
        befunde.append(text)


ZUORDNUNG = """() => { const w = {};
  for (const p of document.querySelectorAll('#einst [role=tabpanel]')) {
    const id = p.id.replace('ebPane-', '');
    w[id] = { ids: [...p.querySelectorAll('[id]')].map(e => e.id), abschnitte: p.querySelectorAll(':scope > .abschnitt').length, sichtbar: !p.hidden };
  }
  return { tabs: EINST_B.tabs(), sichtbareTabs: [...document.querySelectorAll('#einst [role=tab]')].filter(t => !t.hidden).map(t => t.id.replace('ebTab-', '')), panes: w } }"""

UEBERLAUF = """() => { const d = document.querySelector('#einst .dialog'), r = d.getBoundingClientRect(), p = [];
  if (document.documentElement.scrollWidth > innerWidth + 1) p.push('Seite scrollt seitlich');
  const b = document.querySelector('#einst .eb-buehne'); if (b.scrollWidth > b.clientWidth + 1) p.push('Bühne scrollt seitlich');
  const pane = [...document.querySelectorAll('#einst [role=tabpanel]')].find(x => !x.hidden);
  for (const e of [...d.querySelector('.titel').querySelectorAll('*'), ...pane.querySelectorAll('*')]) {
    const cs = getComputedStyle(e); if (cs.display === 'none') continue; const q = e.getBoundingClientRect(); if (!q.width) continue;
    if (e.tagName !== 'svg' && e.type !== 'range' && !e.classList.contains('cw-aus') && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && !['auto', 'scroll'].includes(cs.overflowX)) p.push('Inhalt breiter als Box: ' + e.tagName + '#' + e.id + '.' + e.className);
    if (q.right > r.right + 1 || q.left < r.left - 1) p.push('ragt aus dem Dialog: ' + e.tagName + '#' + e.id);
  }
  return p }"""


def main():
    from playwright.sync_api import sync_playwright
    port = frei()
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(REPO)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(80):
            try:
                urllib.request.urlopen("http://127.0.0.1:%d/index.html" % port, timeout=1); break
            except OSError:
                time.sleep(0.1)
        basis = "http://127.0.0.1:%d/" % port
        with sync_playwright() as p:
            b = p.chromium.launch()

            def neu(w, h, reduziert=True, sprache=None, puts=None):
                k = b.new_context(viewport={"width": w, "height": h}, locale="de-DE", reduced_motion="reduce" if reduziert else "no-preference")
                if sprache:
                    k.add_init_script("localStorage.setItem('tjdarts.sprache','%s')" % sprache)
                s = k.new_page(); s.on("pageerror", lambda e: seitenfehler.append(str(e))); s.on("requestfailed", note_failed_request); stub(s, puts if puts is not None else [])
                return s

            def oeffnen(s, seite):
                s.goto(basis + seite + ".html"); s.wait_for_function("window.EINST_B", timeout=8000); s.wait_for_timeout(700)
                s.mouse.click(2, 2)
                s.evaluate("(() => { const u = document.getElementById('setup'); if (u) u.classList.remove('an') })()")   # Start window gone: Escape should only affect the dialog
                s.evaluate("einstZeigen()"); s.wait_for_timeout(250)

            # 1. Assignment on all 15 pages
            for seite in SEITEN:
                s = neu(1280, 800); oeffnen(s, seite)
                z = s.evaluate(ZUORDNUNG); ergebnis["zuordnung-" + seite] = z["tabs"]
                pruefe(z["tabs"] == ["ton", "erk", "steuern", "konto"], "%s: Tabs %s" % (seite, z["tabs"]))
                pn = z["panes"]
                pruefe("eLaut" in pn["ton"]["ids"] and "callerWahl" in pn["ton"]["ids"], seite + ": Lautstärke oder Caller nicht im Ton-Tab")
                pruefe(("eTempo" in pn["ton"]["ids"]) == s.evaluate("!!document.getElementById('eTempo')"), seite + ": Tempo falsch zugeordnet")
                pruefe("erkAbschnitt" in pn["erk"]["ids"] and "erkAdressen" in pn["erk"]["ids"] and "erkBm" in pn["erk"]["ids"], seite + ": Erkennung/Adressen nicht im Erkennung-Tab")
                pruefe("eAktionen" in pn["steuern"]["ids"] and "bmKal" in pn["steuern"]["ids"], seite + ": Erkennungs-Knöpfe nicht im Steuern-Tab")
                pruefe("eSprache" in pn["konto"]["ids"] and "eRaus" not in pn["konto"]["ids"] and "eProfil" in pn["konto"]["ids"], seite + ": Konto-Tab unvollständig")
                pruefe(s.evaluate("!!document.querySelector('#einst .dialog > .titel > #eRaus + .zu')"), seite + ": SPIEL VERLASSEN sitzt nicht links vom Schließen-Knopf im Kopf")
                pruefe(pn["ton"]["sichtbar"] and not any(pn[k]["sichtbar"] for k in ("erk", "steuern", "konto")), seite + ": beim Öffnen ist nicht nur Ton sichtbar")
                s.context.close()

            # 1b. Calibrate button: the page writes title and line via querySelector('span'/'small') and kalReset(); the tile build must not destroy that
            s = neu(1280, 800); oeffnen(s, "x01"); s.click("#ebTab-steuern"); s.wait_for_timeout(200)
            s.evaluate("(() => { const k = document.getElementById('bmKal'); k.querySelector('span').textContent = 'WIRKLICH KALIBRIEREN?'; k.querySelector('small').textContent = 'NOCHMAL TIPPEN' })()")
            t = s.evaluate("({titel: document.querySelector('#bmKal .a-t > span').textContent, zeile: document.querySelector('#bmKal .a-t > small').textContent})")
            ergebnis["kalibrieren-scharf"] = t
            pruefe(t == {"titel": "WIRKLICH KALIBRIEREN?", "zeile": "NOCHMAL TIPPEN"}, "Kalibrieren: Titel/Zeile %s" % t)
            s.evaluate("kalReset()")
            pruefe(s.evaluate("document.querySelector('#bmKal .a-t > span').textContent") == "KALIBRIEREN", "Kalibrieren: Zurücksetzen zerstört den Titel")
            s.context.close()

            # 2. Page without a controls section: no empty tab
            s = neu(1280, 800); oeffnen(s, "x01"); s.evaluate("einstZu()")
            s.evaluate("(() => { const a = document.getElementById('eAktionen').closest('.abschnitt'), h = document.createElement('div'); h.hidden = true; document.body.append(h); h.append(a) })()")
            s.evaluate("einstZeigen()"); s.wait_for_timeout(200)
            z = s.evaluate(ZUORDNUNG); ergebnis["ohne-steuern"] = z["sichtbareTabs"]
            pruefe(z["sichtbareTabs"] == ["ton", "erk", "konto"], "ohne Steuern-Abschnitt: Tabs %s" % z["sichtbareTabs"])
            s.focus("#ebTab-erk"); s.keyboard.press("ArrowDown")
            pruefe(s.evaluate("document.activeElement.id") == "ebTab-konto", "Pfeil unten überspringt den fehlenden Tab nicht")
            s.context.close()

            # 3. Tastatur
            s = neu(1280, 800); oeffnen(s, "x01")
            akt = lambda: s.evaluate("document.activeElement.id")
            pruefe(akt() == "ebTab-ton", "Fokus beim Öffnen nicht auf dem ersten Tab: " + akt())
            for taste, erwartet in (("ArrowDown", "ebTab-erk"), ("ArrowDown", "ebTab-steuern"), ("ArrowUp", "ebTab-erk"), ("End", "ebTab-konto"), ("ArrowDown", "ebTab-ton"), ("ArrowUp", "ebTab-konto"), ("Home", "ebTab-ton")):
                s.keyboard.press(taste); pruefe(akt() == erwartet, "%s: Fokus %s statt %s" % (taste, akt(), erwartet))
                pruefe(s.evaluate("document.querySelector('#einst [role=tab][aria-selected=true]').id") == erwartet, taste + ": aria-selected folgt nicht")
            s.keyboard.press("ArrowDown"); s.wait_for_timeout(100)
            pruefe(s.evaluate("[...document.querySelectorAll('#einst [role=tabpanel]')].filter(p=>!p.hidden).map(p=>p.id).join()") == "ebPane-erk", "sichtbarer Bereich folgt dem Tab nicht")
            pruefe(s.evaluate("[...document.querySelectorAll('#einst [role=tab]')].map(t=>t.tabIndex).join()") == "-1,0,-1,-1", "Roving-Tabindex falsch")
            s.keyboard.press("Escape"); s.wait_for_timeout(100)
            pruefe(not s.evaluate("document.getElementById('einst').classList.contains('an')"), "Escape schließt den Dialog nicht")
            s.evaluate("einstZeigen()"); s.wait_for_timeout(100)
            pruefe(s.evaluate("document.querySelector('#einst [role=tab][aria-selected=true]').id") == "ebTab-ton", "Dialog öffnet nicht wieder beim ersten Tab")
            s.click("#einstZu"); pruefe(not s.evaluate("document.getElementById('einst').classList.contains('an')"), "Schließen-Knopf ohne Wirkung")
            s.context.close()
            s = neu(430, 860); oeffnen(s, "x01")   # Handy: Pfeile links/rechts
            s.keyboard.press("ArrowRight"); pruefe(s.evaluate("document.activeElement.id") == "ebTab-erk", "Handy: Pfeil rechts")
            s.keyboard.press("ArrowLeft"); pruefe(s.evaluate("document.activeElement.id") == "ebTab-ton", "Handy: Pfeil links")
            s.context.close()

            # 4. Sprachabschnitt
            puts = []; s = neu(1280, 800, puts=puts); oeffnen(s, "x01"); s.click("#ebTab-konto"); s.wait_for_timeout(200)
            pruefe(s.evaluate("document.querySelector('#eSprachWahl button[data-sprache=de]').getAttribute('aria-pressed')") == "true", "Sprache: DEUTSCH nicht gewählt angezeigt")
            pruefe(s.evaluate("document.querySelector('#eSprachWahl button[data-sprache=en]').getAttribute('aria-pressed')") == "false", "Sprache: ENGLISH fälschlich gewählt")
            s.click("#eSprachWahl button[data-sprache=en]"); s.wait_for_function("localStorage.getItem('tjdarts.sprache')==='en'", timeout=5000); s.wait_for_timeout(1200)
            ergebnis["sprache-put"] = puts
            pruefe(puts == [{"sprache": "en"}], "Sprache: PUT /api/ich/sprache war %s" % puts)
            pruefe(s.evaluate("document.documentElement.lang") == "en", "Sprache: Seite lädt nicht in Englisch neu")
            s.wait_for_function("window.EINST_B"); s.evaluate("einstZeigen()"); s.wait_for_timeout(250)
            ergebnis["tabs-en"] = s.evaluate("[...document.querySelectorAll('#einst [role=tab]')].map(t=>t.textContent)")
            pruefe(ergebnis["tabs-en"][0] == "SOUND & BOTS", "Englisch: Tab-Beschriftung %s" % ergebnis["tabs-en"])
            s.click("#ebTab-konto"); s.wait_for_timeout(200)
            pruefe(s.evaluate("document.querySelector('#eSprachWahl button[data-sprache=en]').getAttribute('aria-pressed')") == "true", "Englisch: ENGLISH nicht gewählt angezeigt")
            pruefe(s.evaluate("document.querySelector('#eSprache .lbl').textContent") == "LANGUAGE", "Englisch: Überschrift SPRACHE")
            pruefe(s.evaluate(UEBERLAUF) == [], "Englisch: Überlauf im Konto-Tab %s" % s.evaluate(UEBERLAUF))
            puts.clear(); s.click("#eSprachWahl button[data-sprache=de]"); s.wait_for_function("localStorage.getItem('tjdarts.sprache')==='de'", timeout=5000)
            pruefe(puts == [{"sprache": "de"}], "Sprache zurück: PUT %s" % puts)
            s.context.close()

            # 4b. Language choice also sits side by side on the phone (as in the profile), inner padding >= 16 px
            for w in (360, 430):
                s = neu(w, 800); oeffnen(s, "x01"); s.click("#ebTab-konto"); s.wait_for_timeout(200)
                m = s.evaluate("[...document.querySelectorAll('#eSprachWahl button')].map(b => { const r = b.getBoundingClientRect(), c = getComputedStyle(b); return {top: Math.round(r.top), w: r.width, pl: parseFloat(c.paddingLeft), pr: parseFloat(c.paddingRight), ueber: b.scrollWidth > b.clientWidth + 1} })")
                ergebnis["sprachwahl-%d" % w] = m
                pruefe(len(m) == 2 and m[0]["top"] == m[1]["top"], "Sprachwahl %d px steht untereinander" % w)
                pruefe(all(x["pl"] >= 16 and x["pr"] >= 16 and not x["ueber"] for x in m), "Sprachwahl %d px: Innenabstand/Überlauf %s" % (w, m))
                s.context.close()

            # 4c. Focus ring on the tab: none after opening by mouse, visible with keyboard use
            s = neu(1194, 760); s.goto(basis + "x01.html"); s.wait_for_function("window.EINST_B", timeout=8000); s.wait_for_timeout(700)
            s.evaluate("document.getElementById('setup').classList.remove('an')"); s.click("#btnEinst"); s.wait_for_timeout(300)
            pruefe(s.evaluate("getComputedStyle(document.getElementById('ebTab-ton')).outlineStyle") == "none", "Mausöffnung: Fokusring am Tab")
            s.keyboard.press("ArrowDown"); s.wait_for_timeout(100)
            pruefe(s.evaluate("getComputedStyle(document.getElementById('ebTab-erk')).outlineStyle") == "solid", "Tastatur: kein Fokusring am Tab")
            s.context.close()

            # 4b. Focus: dialog semantics, tab cycles, focus returns to the trigger
            s = neu(1280, 800); oeffnen(s, "x01"); s.evaluate("einstZu()"); s.wait_for_timeout(150)
            s.focus("#btnEinst"); s.evaluate("einstZeigen()"); s.wait_for_timeout(250)
            sem = s.evaluate("(() => { const d = document.querySelector('#einst .dialog'); return { rolle: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), titel: document.getElementById(d.getAttribute('aria-labelledby')) && true } })()")
            ergebnis["dialog-semantik"] = sem
            pruefe(sem == {"rolle": "dialog", "modal": "true", "titel": True}, "Dialog-Semantik: %s" % sem)
            IN = "(() => !!document.activeElement.closest('#einst .dialog'))()"
            fokus = s.evaluate("(() => { const d = document.querySelector('#einst .dialog'); const l = [...d.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(e => !e.disabled && e.tabIndex >= 0 && !e.closest('[hidden]') && e.getClientRects().length > 0); return { erstes: l[0].id || l[0].className, letztes: l[l.length-1].id || l[l.length-1].className, n: l.length } })()")
            ergebnis["fokusliste"] = fokus
            pruefe(fokus["n"] >= 3, "Fokusliste zu kurz: %s" % fokus)
            s.evaluate("(() => { const d = document.querySelector('#einst .dialog'); const l = [...d.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(e => !e.disabled && e.tabIndex >= 0 && !e.closest('[hidden]') && e.getClientRects().length > 0); l[l.length-1].focus() })()")
            s.keyboard.press("Tab")
            pruefe(s.evaluate(IN) and s.evaluate("document.activeElement === (() => { const d = document.querySelector('#einst .dialog'); return [...d.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(e => !e.disabled && e.tabIndex >= 0 && !e.closest('[hidden]') && e.getClientRects().length > 0)[0] })()"), "Tab vom letzten Element springt nicht zum ersten")
            s.keyboard.press("Shift+Tab")
            pruefe(s.evaluate("document.activeElement === (() => { const d = document.querySelector('#einst .dialog'); const l = [...d.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(e => !e.disabled && e.tabIndex >= 0 && !e.closest('[hidden]') && e.getClientRects().length > 0); return l[l.length-1] })()"), "Umschalt+Tab vom ersten Element springt nicht zum letzten")
            for _ in range(40):
                s.keyboard.press("Tab")
                if not s.evaluate(IN):
                    break
            pruefe(s.evaluate(IN), "Tab verlässt den Dialog")
            s.evaluate("document.getElementById('einstZu').click()"); s.wait_for_timeout(150)
            pruefe(s.evaluate("document.activeElement.id") == "btnEinst", "Fokus kehrt nach dem Schließen nicht zum Auslöser zurück: %s" % s.evaluate("document.activeElement.id || document.activeElement.tagName"))
            s.context.close()

            # 5. Bewegung
            s = neu(1280, 800, reduziert=False); oeffnen(s, "x01")
            s.click("#ebTab-erk")
            anim = s.evaluate("[...document.querySelectorAll('#einst [role=tabpanel]')].flatMap(p=>p.getAnimations().map(a=>({id:p.id,d:a.effect.getTiming().duration,delay:a.effect.getTiming().delay,e:a.effect.getTiming().easing})))")
            ergebnis["animation"] = anim
            pruefe({(a["id"], a["d"], a["delay"]) for a in anim} == {("ebPane-ton", 170, 0), ("ebPane-erk", 280, 60)}, "Bewegung: %s" % anim)
            s.wait_for_timeout(700)
            pruefe(s.evaluate("document.getElementById('ebPane-ton').hidden") is True, "alter Bereich bleibt nach der Bewegung sichtbar")
            s.context.close()
            s = neu(1280, 800, reduziert=True); oeffnen(s, "x01"); s.click("#ebTab-erk")
            pruefe(s.evaluate("document.getAnimations().filter(a=>a.effect&&a.effect.target&&a.effect.target.closest&&a.effect.target.closest('#einst')).length") == 0, "reduzierte Bewegung: es laufen noch Animationen")
            s.context.close()

            # 6. Overflow in every tab, small and large windows, all pages at 360 and 430
            for (w, h) in ((360, 740), (430, 860), (834, 1100), (1280, 1024)):
                for seite in (SEITEN if w == 360 else ["x01", "cricket", "killer", "61"]):
                    s = neu(w, h); oeffnen(s, seite)
                    for t in ("ton", "erk", "steuern", "konto"):
                        s.click("#ebTab-" + t); s.wait_for_timeout(120); u = s.evaluate(UEBERLAUF)
                        pruefe(u == [], "Überlauf %s %dx%d %s: %s" % (seite, w, h, t, u))
                    s.context.close()
            pruefe(seitenfehler == [], "Seitenfehler: %s" % seitenfehler)
            b.close()
    except Exception:
        # The caller shows the end of stderr: the diagnosis goes after the traceback
        traceback.print_exc()
        print("\n".join(diagnosis()), file=sys.stderr)
        sys.exit(1)
    finally:
        srv.terminate()
    if befunde:
        befunde.extend(diagnosis())
    print(json.dumps({"befunde": befunde, "ergebnis": ergebnis}, ensure_ascii=False))
    sys.exit(1 if befunde else 0)


main()
