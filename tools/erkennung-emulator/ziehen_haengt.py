#!/usr/bin/env python3
"""Browserprobe Board: Ziehen hängt und Hand im Bild, x01.html bei 1280x1024 mit dem Emulator.

Aufruf: python3 tools/erkennung-emulator/ziehen_haengt.py <Ausgabeordner>

Der Emulator meldet "Takeout in progress" und beendet das Ziehen nie (--haengt). Erwartung: Nach drei Darts und Ziehen steht der Kopf
PFEILE ZIEHEN; nach 5 s macht die Seite selbst weiter (Rest sinkt, nächster Spieler/Aufnahme), der nächste Wurf zählt genau einmal.
Hand im Bild (/sim/hand) ohne Würfe zeigt KURZ WARTEN. Teststand wie zustaende.py (tools/abnahme/start.py, Testkonten, nur 127.0.0.1);
alle Server werden per PID beendet. Bilder und bericht.txt liegen im Ausgabeordner.
"""
import json
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

HIER = Path(__file__).resolve().parent
REPO = HIER.parent.parent
EM_PORT = 32012
ANSICHT = {"width": 1280, "height": 1024}
LAST_MAX = 20.0
HAENGT_MS = 5000


def post(pfad, daten=None):
    req = urllib.request.Request("http://127.0.0.1:%d%s" % (EM_PORT, pfad), method="POST",
                                 data=json.dumps(daten or {}).encode(), headers={"Content-Type": "application/json"})
    return urllib.request.urlopen(req, timeout=5).read()


def zustand():
    return json.load(urllib.request.urlopen("http://127.0.0.1:%d/api/state" % EM_PORT, timeout=5))


def warten(url):
    for _ in range(100):
        try:
            urllib.request.urlopen(url, timeout=1)
            return
        except OSError:
            time.sleep(0.2)
    raise SystemExit("Dienst nicht erreichbar: " + url)


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Aufruf: ziehen_haengt.py <Ausgabeordner>")
    if float(open("/proc/loadavg").read().split()[0]) >= LAST_MAX:
        raise SystemExit("Last über %d: kein Start" % LAST_MAX)
    from playwright.sync_api import sync_playwright
    aus = Path(sys.argv[1]); aus.mkdir(parents=True, exist_ok=True)
    zeilen, fehler = [], []
    arbeit = tempfile.mkdtemp(prefix="haengt-")
    prozesse = []

    def log(t):
        print(t, flush=True); zeilen.append(t)

    def pruefe(bed, text):
        log(("OK     " if bed else "FEHLER ") + text)
        if not bed:
            fehler.append(text)

    try:
        prozesse.append(subprocess.Popen([sys.executable, str(HIER / "emulator.py"), "--port", str(EM_PORT), "--takeout-status", "Takeout in progress", "--haengt"],
                                         stdout=subprocess.DEVNULL))
        prozesse.append(subprocess.Popen([sys.executable, "-I", str(REPO / "tools/abnahme/start.py"), str(REPO), arbeit], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        bereit = Path(arbeit) / "bereit.json"
        for _ in range(150):
            if bereit.exists():
                break
            time.sleep(0.3)
        else:
            raise SystemExit("Teststand nicht bereit")
        b = json.loads(bereit.read_text())
        warten("http://127.0.0.1:%d/api/state" % EM_PORT)
        with sync_playwright() as p:
            br = p.chromium.launch()
            ctx = br.new_context(viewport=ANSICHT, locale="de-DE", storage_state=b["state_spieler"])
            s = ctx.new_page()
            s.on("pageerror", lambda e: fehler.append("pageerror: " + str(e)))
            s.add_init_script("localStorage.setItem('tjdarts.erkennung', JSON.stringify({modus:'bm', bm:'127.0.0.1:%d'}))" % EM_PORT)
            s.goto(b["url"] + "/x01.html")
            s.wait_for_function("document.getElementById('kamTxt').textContent.startsWith('BEREIT')", timeout=10000)
            s.click("#sNeu"); s.wait_for_timeout(500)
            s.get_by_text("OHNE KONTO", exact=False).first.click(); s.wait_for_timeout(500)
            s.fill('input[data-name="1"]', "Gast"); s.keyboard.press("Enter")
            s.click("#sLos"); s.wait_for_timeout(2500)
            kopf = lambda: s.inner_text("#kamTxt").split(" · ")[0].strip()
            rest = lambda: s.inner_text("#rest").strip()
            bild = lambda n: s.screenshot(path=str(aus / n))
            # 1) Hand im Bild
            post("/sim/hand", {"an": True}); s.wait_for_timeout(600)
            bild("1-hand-kurz-warten.png")
            pruefe(kopf() == "KURZ WARTEN", "Hand ohne Würfe: Kopf '%s' (erwartet KURZ WARTEN)" % kopf())
            s.wait_for_timeout(HAENGT_MS + 1500)
            pruefe(zustand()["status"] == "Takeout in progress", "Hand löst kein Eigenweiterschalten und keinen Reset aus (Board bleibt im Takeout)")
            post("/sim/hand", {"an": False}); s.wait_for_timeout(600)
            pruefe(kopf() == "BEREIT", "nach der Hand: Kopf '%s' (erwartet BEREIT)" % kopf())
            # 2) Ziehen hängt
            r0 = rest()
            for sg in ("T20", "T20", "T20"):
                post("/sim/wurf", {"segment": sg}); s.wait_for_timeout(450)
            s.wait_for_timeout(700)
            post("/sim/ziehen"); s.wait_for_timeout(1500)
            bild("2-vorher-takeout-haengt-1-5s.png")
            pruefe(kopf() == "PFEILE ZIEHEN", "Takeout hängt, 1,5 s: Kopf '%s'" % kopf())
            pruefe(zustand()["status"] == "Takeout in progress", "Board steht im Takeout in progress")
            s.wait_for_timeout(HAENGT_MS - 1500 + 1800)
            bild("3-nachher-seite-macht-weiter.png")
            pruefe(zustand()["status"] == "Throw", "Seite hat die Erkennung per POST /api/reset zurückgesetzt (Status %s)" % zustand()["status"])
            pruefe(kopf() == "BEREIT", "nach 5 s: Kopf '%s' (erwartet BEREIT)" % kopf())
            r1 = rest(); log("Rest vorher %s, des nächsten Spielers nach drei T20 und Weiterschalten %s" % (r0, r1))
            pruefe("321" in s.inner_text("body") and r1 == "501", "die drei Darts (180) sind verbucht, der Gast ist dran")
            # 3) Nächster Wurf zählt genau einmal
            post("/sim/wurf", {"segment": "S20"}); s.wait_for_timeout(900)
            bild("4-naechster-wurf-zaehlt.png")
            r2 = rest(); log("Rest nach S20: %s" % r2)
            pruefe(int(r1) - int(r2) == 20, "nächster Wurf zählt einmal (-20)")
            br.close()
    finally:
        log("Seitenfehler: " + (json.dumps(fehler, ensure_ascii=False) if fehler else "keine"))
        (aus / "bericht.txt").write_text("\n".join(zeilen) + "\n", encoding="utf-8")
        for pr in prozesse:
            pr.terminate()
        for pr in prozesse:
            try:
                pr.wait(5)
            except subprocess.TimeoutExpired:
                pr.kill()
        shutil.rmtree(arbeit, ignore_errors=True)
    sys.exit(1 if fehler else 0)


main()
