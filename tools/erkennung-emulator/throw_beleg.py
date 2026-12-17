#!/usr/bin/env python3
"""Belegt an der echten externen Erkennung, ob /api/img/cams/{i}?throw=n ein gespeichertes Bild zum Wurf n liefert.

Nur lesende GET-Abrufe auf /api/state und /api/img/cams/{i}. Nie /api/cams/calibrate abrufen.

Messung (zwei Darts nötig):
  1. Wartet auf Dart 1 (numThrows >= 1) und holt sofort Livebild und throw=1 je Kamera.
  2. Wartet auf Dart 2 (numThrows >= 2) und holt Livebild und throw=1 erneut.
Auswertung: Ist throw=1 nach Dart 2 dem Bild nach Dart 1 näher als dem Livebild mit beiden Darts,
speichert die externe Erkennung das Bild je Wurf. Sonst liefert er nur das Livebild.

Aufruf: python3 -I throw_beleg.py <bm-adresse:port> <ausgabeordner> [max_sekunden]
"""
import json
import os
import sys
import time
import urllib.request

from PIL import Image, ImageChops, ImageStat

KAMERAS = (0, 1, 2)
TAKT_S = 0.3
ABRUF_TIMEOUT_S = 8


def holen(url):
    with urllib.request.urlopen(url, timeout=ABRUF_TIMEOUT_S) as antwort:
        return antwort.read()


def zustand(bm):
    return json.loads(holen(f"http://{bm}/api/state"))


def bilder_sichern(bm, ordner, schritt):
    for kamera in KAMERAS:
        for name, abfrage in (("live", ""), ("throw1", "?throw=1")):
            pfad = os.path.join(ordner, f"{schritt}-{name}-c{kamera}.jpg")
            with open(pfad, "wb") as datei:
                datei.write(holen(f"http://{bm}/api/img/cams/{kamera}{abfrage}"))


def abstand(ordner, a, b):
    bild_a = Image.open(os.path.join(ordner, a)).convert("L")
    bild_b = Image.open(os.path.join(ordner, b)).convert("L")
    return round(ImageStat.Stat(ImageChops.difference(bild_a, bild_b)).mean[0], 3)


def warten_bis(bm, bedingung, frist):
    while time.time() < frist:
        try:
            stand = zustand(bm)
        except OSError as fehler:   # über eine Stunde Wartezeit darf ein einzelner Netzaussetzer die Messung nicht beenden
            print("Externe Erkennung nicht erreichbar:", fehler, flush=True)
            time.sleep(TAKT_S * 10)
            continue
        if bedingung(stand):
            return stand
        time.sleep(TAKT_S)
    return None


def auswerten(ordner):
    ergebnis = {}
    for kamera in KAMERAS:
        throw1_spaeter = f"dart2-throw1-c{kamera}.jpg"
        ergebnis[kamera] = {
            "throw1_nach_dart2_zu_bild_nach_dart1": abstand(ordner, throw1_spaeter, f"dart1-live-c{kamera}.jpg"),
            "throw1_nach_dart2_zu_live_nach_dart2": abstand(ordner, throw1_spaeter, f"dart2-live-c{kamera}.jpg"),
            "live_dart1_zu_live_dart2": abstand(ordner, f"dart1-live-c{kamera}.jpg", f"dart2-live-c{kamera}.jpg"),
        }
    gespeichert = all(w["throw1_nach_dart2_zu_bild_nach_dart1"] < w["throw1_nach_dart2_zu_live_nach_dart2"] for w in ergebnis.values())
    return {"kameras": ergebnis, "throw_n_ist_gespeichertes_bild": gespeichert}


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    bm, ordner = sys.argv[1], sys.argv[2]
    frist = time.time() + (int(sys.argv[3]) if len(sys.argv) > 3 else 3600)
    os.makedirs(ordner, exist_ok=True)
    for dart in (1, 2):
        print(f"warte auf Dart {dart} …", flush=True)
        stand = warten_bis(bm, lambda s, d=dart: s.get("numThrows", 0) >= d, frist)
        if not stand:
            sys.exit(f"Dart {dart} kam nicht bis zur Frist")
        bilder_sichern(bm, ordner, f"dart{dart}")
        print(f"Dart {dart} gesehen:", stand, flush=True)
    befund = auswerten(ordner)
    with open(os.path.join(ordner, "befund.json"), "w", encoding="utf-8") as datei:
        json.dump(befund, datei, indent=2)
    print(json.dumps(befund, indent=2), flush=True)


if __name__ == "__main__":
    main()
