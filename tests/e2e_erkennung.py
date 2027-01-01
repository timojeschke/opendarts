#!/usr/bin/env python3
"""End-to-end proof in the real browser (Playwright, Chromium): recognition source and training-data question.
Call: python3 tests/e2e_erkennung.py <output folder>
Setup: two recognition emulators (external recognition :3180, OpenDarts :3200, whose /api/info is a browser stub), the pages via http.server,
the account API as a browser stub (no real server, no real data). Checks function AND measurements (nothing overflows, button content >= 16 px from the edge)
on phone 390x844, tablet 820x1180 and desktop 1920x1080, plus phone 360x740 and 430x932. Writes screenshots and messung.json.
Exit 0 only if everything is right."""
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HIER = Path(__file__).resolve().parent
REPO = HIER.parent
AD_PORT, OD_PORT, WEB_PORT = 3180, 3200, 38182
ANSICHTEN = {"handy": (390, 844), "tablet": (820, 1180), "desktop": (1920, 1080), "handy360": (360, 740), "handy430": (430, 932)}
MIN_RAND = 16

MESSEN = """
() => {
  const probleme = [], vw = innerWidth, vh = innerHeight;
  const name = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '');
  const wurzeln = [...document.querySelectorAll('#tdfSchleier, #einst.an')];
  if (!wurzeln.length) return { fehler: 'kein Dialog sichtbar' };
  for (const w of wurzeln) for (const e of w.querySelectorAll('*')) {
    const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = e.getBoundingClientRect(); if (!r.width && !r.height) continue;
    if (e.type === 'file' && cs.opacity === '0') continue;   // invisible file picker behind its button
    if (r.right > vw + 0.5 || r.left < -0.5) probleme.push('ausserhalb rechts/links: ' + name(e));
    const schraeg = e.tagName === 'H3' ? 8 : 1;   // Überschriften sind um 9,4° geneigt (skewX): das ragt bis ca. 6 px über die Box, ohne Text zu verlieren
    if (e.type === 'range') continue;
    if (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + schraeg && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') probleme.push('Text läuft über: ' + name(e) + ' ' + e.scrollWidth + '>' + e.clientWidth);
    if (e.tagName === 'BUTTON' || (e.tagName === 'A' && e.closest('.aktionen'))) {
      const t = (e.textContent || '').trim(); if (!t || t.length < 2) continue;
      const rg = document.createRange(); rg.selectNodeContents(e); const tr = [...rg.getClientRects()].reduce((a, x) => ({ l: Math.min(a.l, x.left), r: Math.max(a.r, x.right) }), { l: 1e9, r: -1e9 });
      const kasten = e.classList.contains('cw-wahl') ? e.parentElement.getBoundingClientRect() : r;   // the row is the visible box of a voice choice
      const links = tr.l - kasten.left, rechts = kasten.right - tr.r;
      if (e.id !== 'tdfZu' && (links < %(rand)d - 0.5 || rechts < %(rand)d - 0.5) && !e.closest('.aktionen')) probleme.push('Knopfinhalt zu nah am Rand (' + Math.round(links) + '/' + Math.round(rechts) + ' px): ' + name(e) + ' "' + t.slice(0, 24) + '"');
    }
  }
  for (const d of document.querySelectorAll('#tdfSchleier .dialog, #einst.an .dialog')) {
    const r = d.getBoundingClientRect();
    const randlos = r.left > -0.5 && r.left < 0.5 && Math.abs(r.right - vw) < 0.5;   // sheet or full screen on a phone
    if ((!randlos && (r.left < 7.5 || r.right > vw - 7.5)) || r.top < 0 || r.bottom > vh) probleme.push('Dialog ragt über den Bildschirm: ' + [r.left, r.top, r.right, r.bottom].map(Math.round));
  }
  return { probleme };
}
""" % {"rand": MIN_RAND}


def warten(url):
    for _ in range(80):
        try:
            urllib.request.urlopen(url, timeout=1)
            return
        except OSError:
            time.sleep(0.1)
    raise SystemExit("Dienst nicht erreichbar: " + url)


def json_antwort(route, daten, status=200):
    route.fulfill(status=status, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(daten))


def konto_stub(seite, zustand):
    """Account API as a browser stub. zustand: ich (dict|None), an (bool), puts (list, gets filled)"""
    def ich(route):
        if zustand["ich"] is None:
            return json_antwort(route, {"fehler": "nicht angemeldet"}, 401)
        return json_antwort(route, zustand["ich"])

    def td(route):
        r = route.request
        if r.method == "PUT":
            d = json.loads(r.post_data or "{}"); zustand["puts"].append(d); zustand["an"] = bool(d.get("an"))
            return json_antwort(route, {"an": zustand["an"], "anzahl": 0})
        return json_antwort(route, {"an": zustand["an"], "fassung": 2, "anzahl": 0})
    seite.route("**/api/ich", ich)
    seite.route("**/api/ich/trainingsdaten", td)
    seite.route("**/api/konten", lambda r: json_antwort(r, []))
    seite.route("**/api/einstellungen/**", lambda r: json_antwort(r, {"daten": None}))
    seite.route("**/api/profil/**", lambda r: json_antwort(r, {"daten": None}))


def main():
    from playwright.sync_api import sync_playwright
    aus = Path(sys.argv[1]); aus.mkdir(parents=True, exist_ok=True)
    em = HIER.parent / "tools/erkennung-emulator/emulator.py"
    prozesse = [subprocess.Popen([sys.executable, "-I", str(em), "--port", str(AD_PORT)]),
                subprocess.Popen([sys.executable, "-I", str(em), "--port", str(OD_PORT)]),
                subprocess.Popen([sys.executable, "-m", "http.server", str(WEB_PORT), "--bind", "127.0.0.1", "--directory", str(REPO)],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)]
    ergebnis, fehler = {}, []
    try:
        warten("http://127.0.0.1:%d/api/state" % AD_PORT); warten("http://127.0.0.1:%d/api/state" % OD_PORT); warten("http://127.0.0.1:%d/index.html" % WEB_PORT)
        basis = "http://127.0.0.1:%d/" % WEB_PORT
        with sync_playwright() as p:
            b = p.chromium.launch()

            def neue_seite(ansicht, zustand=None, od=True):
                kontext = b.new_context(viewport={"width": ansicht[0], "height": ansicht[1]}, reduced_motion="reduce", locale="de-DE")
                # nothing chosen means external detection only; these scenarios cover the automatic choice
                kontext.add_init_script("if(!localStorage.getItem('tjdarts.erkennung'))localStorage.setItem('tjdarts.erkennung',JSON.stringify({modus:'auto'}))")
                s = kontext.new_page(); s.on("pageerror", lambda e: fehler.append(str(e)))
                if zustand is not None:
                    konto_stub(s, zustand)
                if od:   # OpenDarts stub: emulator on :3200 plus /api/info
                    s.route("http://localhost:%d/api/info" % OD_PORT, lambda r: json_antwort(r, {"name": "OpenDarts Erkennung", "api": 1, "version": "0.1", "connected": True}))
                else:
                    s.route("http://localhost:%d/api/info" % OD_PORT, lambda r: r.abort())
                return s

            # ---------- Question about the training data ----------
            for name, ansicht in ANSICHTEN.items():
                z = {"ich": {"konto": "tom", "anzeigename": "Tom"}, "an": False, "puts": []}
                s = neue_seite(ansicht, z); s.goto(basis + "index.html")
                s.wait_for_selector("#tdfSchleier:not([hidden])", timeout=6000)
                s.wait_for_timeout(200)
                m = s.evaluate(MESSEN); ergebnis["frage-" + name] = m
                s.screenshot(path=str(aus / ("frage-dialog-%s.png" % name)))
                fehler += ["frage-%s: %s" % (name, x) for x in m.get("probleme", [])] + (["frage-%s: %s" % (name, m["fehler"])] if "fehler" in m else [])
                if name == "handy":
                    s.click("#tdfSpaeter"); s.wait_for_selector("#tdfSchleier", state="hidden")
                    bis = json.loads(s.evaluate("localStorage.getItem('tjdarts.tdfrage.tom')"))
                    ergebnis["frage-spaeter"] = bis
                    s.reload(); s.wait_for_timeout(2000)
                    if s.is_visible("#tdfSchleier"):
                        fehler.append("Frage kam nach „Später“ beim nächsten Aufruf wieder")
                s.context.close()
            for antwort, knopf in (("ja", "#tdfJa"), ("nein", "#tdfNein")):
                z = {"ich": {"konto": "tom", "anzeigename": "Tom"}, "an": False, "puts": []}
                s = neue_seite(ANSICHTEN["desktop"], z); s.goto(basis + "index.html")
                s.wait_for_selector("#tdfSchleier:not([hidden])", timeout=6000)
                if antwort == "ja":
                    s.click("#tdfAlter")
                s.click(knopf); s.wait_for_selector("#tdfSchleier", state="hidden")
                ergebnis["puts-" + antwort] = z["puts"]
                if z["puts"] != [{"an": antwort == "ja", "fassung": 2, "fuer_konto": "tom", **({"age_confirmed": True} if antwort == "ja" else {})}]:
                    fehler.append("PUT bei %s falsch: %s" % (antwort, z["puts"]))
                s.reload(); s.wait_for_timeout(2000)
                if s.is_visible("#tdfSchleier"):
                    fehler.append("Frage kam nach „%s“ wieder" % antwort)
                s.context.close()
            for grund, ich in (("gast", None), ("geraet", {"konto": "tom", "anzeigename": "Tom", "geraet": True})):
                z = {"ich": ich, "an": False, "puts": []}
                s = neue_seite(ANSICHTEN["desktop"], z); s.goto(basis + "index.html"); s.wait_for_timeout(2200)
                if s.is_visible("#tdfSchleier"):
                    fehler.append("Dialog für %s sichtbar" % grund)
                s.context.close()
            s = neue_seite(ANSICHTEN["desktop"], {"ich": {"konto": "tom", "anzeigename": "Tom"}, "an": False, "puts": []}); s.goto(basis + "x01.html"); s.wait_for_timeout(2200)
            if s.is_visible("#tdfSchleier") or s.evaluate("!!document.getElementById('tdfSchleier')"):
                fehler.append("Dialog auf der Spielseite x01")
            s.context.close()

            # ---------- Status line and settings ----------
            for quelle, od_da, erwartet in (("opendarts", True, "BEREIT · OpenDarts"), ("bm", False, "BEREIT · Externe Erkennung")):
                for name, ansicht in ANSICHTEN.items():
                    s = neue_seite(ansicht, {"ich": None, "an": False, "puts": []}, od=od_da); s.goto(basis + "x01.html")
                    s.wait_for_function("document.getElementById('kamTxt').textContent.startsWith('BEREIT')", timeout=9000)
                    text = s.inner_text("#kamTxt") if s.is_visible("#kamTxt") else s.evaluate("document.getElementById('kamTxt').textContent")
                    tag = s.evaluate("document.querySelector('.status').getAttribute('data-erk')")
                    sichtbar_text = s.is_visible("#kamTxt")
                    kopf = s.evaluate("""() => { const k = document.querySelector('.kopfleiste'); const st = document.querySelector('.status').getBoundingClientRect(); const z = document.querySelector('#btnEinst').getBoundingClientRect();
                      const t = document.getElementById('kamTxt'); return { kopfBreite: k.scrollWidth, fenster: innerWidth, statusRechts: Math.round(st.right), statusLinks: Math.round(st.left), zahnradLinks: Math.round(z.left), textBreite: t.scrollWidth, textSicht: t.clientWidth,
                        nachher: getComputedStyle(document.querySelector('.status'), '::after').content } }""")
                    ergebnis["status-%s-%s" % (quelle, name)] = {"text": text, "tag": tag, "textSichtbar": sichtbar_text, **kopf}
                    if text != erwartet:
                        fehler.append("status-%s-%s: Text %r statt %r" % (quelle, name, text, erwartet))
                    if kopf["kopfBreite"] > kopf["fenster"] + 1:
                        fehler.append("status-%s-%s: Kopf läuft über (%s > %s)" % (quelle, name, kopf["kopfBreite"], kopf["fenster"]))
                    if sichtbar_text and kopf["textBreite"] > kopf["textSicht"] + 1:
                        fehler.append("status-%s-%s: Statustext abgeschnitten (%s > %s)" % (quelle, name, kopf["textBreite"], kopf["textSicht"]))
                    if not sichtbar_text and kopf["nachher"] in ("none", "normal", ""):
                        fehler.append("status-%s-%s: Quelle am Handy nicht sichtbar" % (quelle, name))
                    if kopf["statusRechts"] > kopf["zahnradLinks"] + 1 and kopf["statusLinks"] < kopf["zahnradLinks"]:
                        fehler.append("status-%s-%s: Status überlappt das Zahnrad" % (quelle, name))
                    s.click("#sLos"); s.wait_for_timeout(500)   # Start game: the setup dialog would otherwise cover the header
                    s.screenshot(path=str(aus / ("status-%s-%s.png" % (quelle, name))), clip={"x": 0, "y": 0, "width": ansicht[0], "height": min(120, ansicht[1])})
                    if quelle == "opendarts":
                        s.evaluate("einstZeigen()"); s.wait_for_timeout(250)
                        m = s.evaluate(MESSEN); ergebnis["einst-" + name] = m
                        fehler += ["einst-%s: %s" % (name, x) for x in m.get("probleme", [])] + (["einst-%s: %s" % (name, m["fehler"])] if "fehler" in m else [])
                        s.screenshot(path=str(aus / ("einstellungen-%s.png" % name)))
                    s.context.close()

            # ---------- Change setting: switch in the browser ----------
            s = neue_seite(ANSICHTEN["desktop"], {"ich": None, "an": False, "puts": []}); s.goto(basis + "x01.html")
            s.wait_for_function("document.getElementById('kamTxt').textContent==='BEREIT · OpenDarts'", timeout=9000)
            s.evaluate("einstZeigen()"); s.click("#ebTab-erk"); s.click("#erkModus button[data-m=bm]")
            s.wait_for_function("ERK.einstellung().modus==='bm'")
            s.evaluate("einstZu()")
            s.wait_for_function("document.getElementById('kamTxt').textContent==='BEREIT · Externe Erkennung'", timeout=15000)
            ergebnis["wechsel"] = "Setup offen, Einstellung externe Erkennung: Kamerastatus wechselte auf externe Erkennung"
            s.evaluate("ERK.setze({modus:'auto'})")
            s.wait_for_function("document.getElementById('kamTxt').textContent==='BEREIT · OpenDarts'", timeout=15000)
            ergebnis["wechsel-zurueck"] = "Automatisch: zurück auf OpenDarts"
            s.context.close()
            b.close()
    finally:
        for pr in prozesse:
            pr.terminate()
        for pr in prozesse:
            try:
                pr.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pr.kill()
    (aus / "messung.json").write_text(json.dumps({"ergebnis": ergebnis, "fehler": fehler}, indent=1, ensure_ascii=False))
    print("FEHLER:" if fehler else "ALLES OK", *fehler, sep="\n")
    return 1 if fehler else 0


if __name__ == "__main__":
    sys.exit(main())
