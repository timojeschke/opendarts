#!/usr/bin/env python3
"""Ende-zu-Ende-Beleg: Emulator + x01.html im Browser (Playwright). Aufruf: e2e_seite.py <Ausgabeordner>"""
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HIER = Path(__file__).resolve().parent
REPO = HIER.parent.parent
EM_PORT, WEB_PORT = 31810, 38181


def post(pfad, daten=None):
    req = urllib.request.Request("http://127.0.0.1:%d%s" % (EM_PORT, pfad), method="POST",
                                 data=json.dumps(daten or {}).encode(), headers={"Content-Type": "application/json"})
    return urllib.request.urlopen(req, timeout=5).read()


def warten(url):
    for _ in range(50):
        try:
            urllib.request.urlopen(url, timeout=1)
            return
        except OSError:
            time.sleep(0.1)
    raise SystemExit("Dienst nicht erreichbar: " + url)


def main():
    from playwright.sync_api import sync_playwright
    aus = Path(sys.argv[1]); aus.mkdir(parents=True, exist_ok=True)
    prozesse = [subprocess.Popen([sys.executable, str(HIER / "emulator.py"), "--port", str(EM_PORT), "--takeout-ms", "800"]),
                subprocess.Popen([sys.executable, "-m", "http.server", str(WEB_PORT), "--bind", "127.0.0.1", "--directory", str(REPO)],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)]
    try:
        warten("http://127.0.0.1:%d/api/state" % EM_PORT)
        warten("http://127.0.0.1:%d/x01.html" % WEB_PORT)
        with sync_playwright() as p:
            b = p.chromium.launch()
            seite = b.new_page(viewport={"width": 1280, "height": 800})
            fehler = []
            seite.on("pageerror", lambda e: fehler.append(str(e)))
            seite.goto("http://127.0.0.1:%d/x01.html" % WEB_PORT)
            # EINST ist nicht in localStorage; die Seite liest die Adresse aus EINST.bm (Standard localhost:3180)
            seite.evaluate("EINST.bm='127.0.0.1:%d'; EINST.kam=1" % EM_PORT)
            seite.click("#sLos")
            seite.wait_for_timeout(300)
            seite.evaluate("boardDa=null; bmNeuVerbinden()")
            seite.wait_for_function("document.getElementById('kamTxt').textContent.startsWith('BEREIT')", timeout=8000)
            print("Rest vorher:", seite.inner_text("#rest"))
            for _ in range(3):
                post("/sim/wurf", {"segment": "T20"})
                seite.wait_for_timeout(400)
            seite.wait_for_timeout(500)
            rest_nach = seite.inner_text("#rest")
            print("Rest nach 3x T20:", rest_nach)
            seite.screenshot(path=str(aus / "x01-180.png"))
            post("/sim/ziehen")
            seite.wait_for_timeout(2500)
            print("Rest nach Ziehen:", seite.inner_text("#rest"))
            seite.screenshot(path=str(aus / "x01-nach-ziehen.png"))
            post("/sim/wurf", {"segment": "T20"}); post("/sim/wurf", {"segment": "S5"}); post("/sim/wurf", {"segment": "D16"})
            bild = urllib.request.urlopen("http://127.0.0.1:%d/api/img/cams/0" % EM_PORT).read()
            (aus / "cam0.jpg").write_bytes(bild)
            print("Seitenfehler:", fehler)
            b.close()
            if rest_nach.strip() != "321":
                raise SystemExit("FEHLER: erwartet Rest 321")
        print("E2E OK")
    finally:
        for pr in prozesse:
            pr.terminate()
        for pr in prozesse:
            try:
                pr.wait(5)
            except subprocess.TimeoutExpired:
                pr.kill()


if __name__ == "__main__":
    main()
