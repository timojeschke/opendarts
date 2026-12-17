#!/usr/bin/env python3
"""Wiedergabe-Modus: spielt aufgezeichnete Würfe als externe Erkennung ab (Leerbild, Würfe, Ziehen).

Bildquelle ist ein Messordner (`labels.jsonl` mit `final` und `bilder`, Form wie bei dem Erkennungsdienst/messen.py). Der Server
antwortet wie der Emulator, liefert aber auf `GET /api/img/cams/{0,1,2}` die gerade gesetzten Aufnahmen und auf
`GET /api/state` die gebuchten Würfe. So kann `dem Erkennungsdienst/dienst.py` ohne Board gegen echte Bilder laufen.

Drehbuch je Aufnahme: Leerbild (Median ähnlicher Nachbarbilder, `leerbild.py`; echte Leerbilder gibt es in den Daten nicht),
je Wurf das gespeicherte Bild danach, zum Schluss das Leerbild der nächsten Aufnahme (= Ziehen). Nur Aufnahmen, deren Würfe
lückenlos aufeinander folgen. Die Daten bleiben, wo sie sind: nichts wird kopiert oder geloggt.

Aufruf: python3 -I wiedergabe.py <ordner> [--port 3180] [--bind 127.0.0.1] [--halten 3.0]
(spielt in Echtzeit: Leerbild, je Wurf `halten` Sekunden, dann Ziehen; Strg+C beendet)
"""
import argparse
import io
import os
import sys
import threading
import time

import numpy as np
from PIL import Image

HIER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HIER)
sys.path.insert(0, os.path.join(HIER, "..", "erkennung"))
import emulator  # noqa: E402
import leerbild  # noqa: E402
import messen  # noqa: E402

KAMERAS = (0, 1, 2)
R_MM = 170.0
JPEG_QUALITAET = 92


def wurf_zustand(w):
    """Gebuchter Wurf im Format der externen Erkennung (coords normiert, y nach OBEN; die Daten haben y nach unten)."""
    f = w["final"][0]
    x, y = f["x"] / R_MM, -f["y"] / R_MM
    bett = "Outside" if not f["n"] else {3: "Triple", 2: "Double"}.get(f["m"], "SingleOuter")
    if f["n"] == 25:
        bett = "DoubleBull" if f["m"] == 2 else "SingleBull"
    seg = emulator.segment_dict(f["n"], f["m"], bett)
    return {"segment": seg, "coords": {"x": round(x, 4), "y": round(y, 4)}}


def jpeg(array):
    puffer = io.BytesIO()
    Image.fromarray(array).save(puffer, "JPEG", quality=JPEG_QUALITAET)
    return puffer.getvalue()


def drehbuecher(ordner, wuerfe=None):
    """Aufnahmen mit lückenlosen Würfen, sortiert nach id: [{"id", "wuerfe": [w, …]}]."""
    wuerfe = wuerfe if wuerfe is not None else messen.lesen(ordner)
    nach_id = {w["id"]: w for w in wuerfe}
    aufnahmen = []
    for w in sorted(wuerfe, key=lambda x: x["id"]):
        if w["wurf_nr"] != 1:
            continue
        folge = [w]
        while len(folge) < 3:
            nxt = nach_id.get(folge[-1]["id"] + 1)
            if nxt is None or messen.vorgaenger(nxt, nach_id) is not folge[-1]:
                break
            folge.append(nxt)
        aufnahmen.append({"id": w["id"], "zeit": w["zeit"], "wuerfe": folge})
    return aufnahmen


class Quelle:
    """Liest Bilder und Leerbilder aus dem Messordner."""

    def __init__(self, ordner, wuerfe=None):
        self.ordner = ordner
        self.wurzel = os.path.realpath(ordner)
        self.wuerfe = wuerfe if wuerfe is not None else messen.lesen(ordner)
        self.nach_id = {w["id"]: w for w in self.wuerfe}
        self.erste = sorted((w for w in self.wuerfe if w["wurf_nr"] == 1), key=lambda w: w["id"])
        self.kleine = {(w["id"], k): leerbild.klein(self.pfad(w["bilder"][k]))
                       for w in self.erste for k in KAMERAS}

    def pfad(self, name):
        """Bildpfad im Messordner; ein Name aus labels.jsonl, der aus dem Ordner herausführt (.., absolute Pfade, Verknüpfungen), ist ein Fehler."""
        voll = os.path.realpath(os.path.join(self.wurzel, name))
        if os.path.commonpath([self.wurzel, voll]) != self.wurzel:
            raise ValueError("Bildpfad liegt außerhalb des Messordners: %r" % (name,))
        return voll

    def wurfbild(self, w):
        """{kamera: JPEG-Bytes} unverändert wie gespeichert."""
        satz = {}
        for k in KAMERAS:
            with open(self.pfad(w["bilder"][k]), "rb") as datei:
                satz[k] = datei.read()
        return satz

    def leerbild(self, w):
        """{kamera: JPEG-Bytes}: Median der ähnlichsten Wurf-1-Bilder desselben Tages (±FENSTER Aufnahmen)."""
        gleicher_tag = [x["id"] for x in self.erste if x["zeit"] == w["zeit"]]
        pos = gleicher_tag.index(w["id"])
        kand = [i for i in gleicher_tag[max(0, pos - leerbild.FENSTER):pos + leerbild.FENSTER + 1] if i != w["id"]]
        satz = {}
        for k in KAMERAS:
            wahl = leerbild.aehnlichste(self.kleine[(w["id"], k)], {i: self.kleine[(i, k)] for i in kand})
            satz[k] = jpeg(leerbild.median_bild([self.pfad(self.nach_id[i]["bilder"][k])
                                                 for i in wahl]))
        return satz


class WiedergabeHandler(emulator.Handler):
    server_version = "Wiedergabe/1.0"

    def _cors(self):
        """Kein CORS: Die Wiedergabe liefert Trainingsbilder, keine fremde Webseite soll sie im Browser lesen (der Dienst holt sie ohne Browser)."""

    def _preflight(self):
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _bild(self, pfad, abfrage):
        if not pfad.startswith("/api/img/cams/"):
            return super()._bild(pfad, abfrage)
        n = self._kamera(pfad.rsplit("/", 1)[1])
        if n is None:
            self._fehler400("invalid camera index")
            return True
        daten = self.server.bild(n)
        if daten is None:
            self._antwort(503, b"kein Bild", "text/plain")
            return True
        self._jpeg_chunked(daten)
        return True


class WiedergabeServer(emulator.Emulator):
    """Emulator, dessen Kamerabilder und Wurfliste von außen gesetzt werden (`setzen`)."""

    def __init__(self, adresse):
        emulator.ThreadingHTTPServer.__init__(self, adresse, WiedergabeHandler)
        self.zustand = emulator.Zustand(0)
        self.ausfuehrlich = False
        self.beendet = False
        self.satz = None
        self.abrufe = 0                      # volle Abrufrunden (gezählt an Kamera 0)
        self.sperre = threading.Lock()

    def bild(self, kamera):
        with self.sperre:
            if kamera == KAMERAS[0]:
                self.abrufe += 1
            return None if self.satz is None else self.satz[kamera]

    def setzen(self, satz, wuerfe=None, status=None):
        """Neue Kamerabilder ({kamera: JPEG-Bytes}); wuerfe: gebuchte Würfe für /api/state."""
        with self.sperre:
            self.satz = satz
        if wuerfe is not None:
            with self.zustand.sperre:
                self.zustand.wuerfe = list(wuerfe)
                self.zustand.status = status or ("Takeout finished" if not wuerfe else "Throw")
                self.zustand.event = "Throw detected" if wuerfe else "Takeout finished"
            self.zustand.melden()


def abspielen(quelle, server, halten=3.0, stopp=None):
    """Spielt alle Aufnahmen der Reihe nach in Echtzeit ab."""
    stopp = stopp or threading.Event()
    aufnahmen = drehbuecher(quelle.ordner, quelle.wuerfe)
    for i, a in enumerate(aufnahmen):
        server.setzen(quelle.leerbild(a["wuerfe"][0]), [])
        if stopp.wait(halten):
            return
        gebucht = []
        for w in a["wuerfe"]:
            gebucht.append(wurf_zustand(w))
            server.setzen(quelle.wurfbild(w), gebucht)
            if stopp.wait(halten):
                return
        if i + 1 < len(aufnahmen):
            server.setzen(quelle.leerbild(aufnahmen[i + 1]["wuerfe"][0]), [])
            if stopp.wait(halten):
                return


def main(argv=None):
    p = argparse.ArgumentParser(description="Wiedergabe aufgezeichneter Würfe als externe Erkennung")
    p.add_argument("ordner")
    p.add_argument("--port", type=int, default=3180)
    p.add_argument("--bind", default="127.0.0.1")
    p.add_argument("--halten", type=float, default=3.0, help="Sekunden je Bild")
    a = p.parse_args(argv)
    server = WiedergabeServer((a.bind, a.port))
    quelle = Quelle(a.ordner)
    stopp = threading.Event()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print("Wiedergabe auf http://%s:%d/ (%d Aufnahmen)" % (a.bind, a.port, len(drehbuecher(a.ordner, quelle.wuerfe))),
          flush=True)
    try:
        abspielen(quelle, server, a.halten, stopp)
    except KeyboardInterrupt:
        pass
    finally:
        stopp.set()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
