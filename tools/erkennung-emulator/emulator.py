#!/usr/bin/env python3
"""Erkennungs-Emulator: spielt den lokalen externen Erkennungsdienst nach.

Nur Python-Standardbibliothek und Pillow. Alles hier ist synthetisches Testmaterial.
Formate: lesende Abfrage der echten externen Erkennung (siehe README). Protokoll, soweit die Seite es nutzt (x01.html): GET /api/state, WebSocket /api/events,
PUT /api/start, PUT /api/stop, POST /api/reset, POST /api/config/calibration/auto.
Koordinaten wie die Seite: coords.x/y normiert auf den Radius des Doppelrings (170 mm),
x nach rechts, y nach oben, Ursprung Bullseye.
"""
import argparse
import base64
import hashlib
import io
import json
import math
import os
import random
import socket
import struct
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

# Formate nach lesender Abfrage der echten externen Erkennung
#. Die JPEG-Qualität ist nicht belegt (Annahme).
KAMERAS = 3
BILD_GROESSE = (1280, 720)
WARP_GROESSE = (1000, 1000)
STATS_GROESSE = (320, 180)
BM_FPS = 15
STREAM_FPS = 5  # echt 15; der Emulator spart Rechenzeit
JPEG_QUALITAET = 85
MAX_BILDKANTE = 4096
CHUNK_GROESSE = 16 * 1024

# Scheibenmaße wie in x01.html (mm) und Feldreihenfolge von oben im Uhrzeigersinn
REIHENFOLGE = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]
R_BULL_INNEN, R_BULL_AUSSEN = 6.35, 15.9
R_TRIPLE_INNEN, R_TRIPLE_AUSSEN = 99.0, 107.0
R_DOPPEL_INNEN, R_DOPPEL_AUSSEN = 162.0, 170.0

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_KOERPER = 64 * 1024


# ---------- Feldlogik ----------
def feld_aus_mm(x, y):
    """(zahl, ring, bett) aus Millimetern; ring 0 = daneben, 1/2/3 = Single/Double/Triple."""
    r = math.hypot(x, y)
    if r > R_DOPPEL_AUSSEN:
        return 0, 0, "Outside"
    if r <= R_BULL_INNEN:
        return 25, 2, "DoubleBull"
    if r <= R_BULL_AUSSEN:
        return 25, 1, "SingleBull"
    winkel = (math.degrees(math.atan2(x, y)) + 9) % 360  # 0 Grad = oben, im Uhrzeigersinn
    zahl = REIHENFOLGE[int(winkel // 18) % 20]
    if r >= R_DOPPEL_INNEN:
        return zahl, 2, "Double"
    if R_TRIPLE_INNEN <= r <= R_TRIPLE_AUSSEN:
        return zahl, 3, "Triple"
    return zahl, 1, "SingleInner" if r < R_TRIPLE_INNEN else "SingleOuter"


def segment_dict(zahl, ring, bett):
    if zahl == 0:
        name = "M"
    elif zahl == 25:
        name = "D25" if ring == 2 else "S25"
    else:
        name = "SDT"[ring - 1] + str(zahl)
    return {"name": name, "number": zahl, "bed": bett, "multiplier": ring}


def segment_aus_text(text):
    """Text wie 'T20', 'D16', 'S5', 'BULL', '25', 'MISS' -> (zahl, ring) oder ValueError."""
    t = str(text).strip().upper()
    if t in ("MISS", "M", "OUT", "0"):
        return 0, 0
    if t in ("BULL", "DB", "D25", "50"):
        return 25, 2
    if t in ("25", "SB", "S25"):
        return 25, 1
    if len(t) >= 2 and t[0] in "SDT" and t[1:].isdigit() and 1 <= int(t[1:]) <= 20:
        return int(t[1:]), "SDT".index(t[0]) + 1
    if t.isdigit() and 1 <= int(t) <= 20:
        return int(t), 1
    raise ValueError("unbekanntes Segment: %r" % (text,))


def zufallspunkt(zahl, ring, zufall=random):
    """Zufälliger Punkt (x, y) in mm im Feld; y nach oben."""
    if zahl == 0:
        r = zufall.uniform(R_DOPPEL_AUSSEN + 12, R_DOPPEL_AUSSEN + 60)
        w = zufall.uniform(0, 360)
    elif zahl == 25:
        r = zufall.uniform(0, R_BULL_INNEN - 0.5) if ring == 2 else zufall.uniform(R_BULL_INNEN + 0.5, R_BULL_AUSSEN - 0.5)
        w = zufall.uniform(0, 360)
    else:
        if ring == 3:
            r = zufall.uniform(R_TRIPLE_INNEN + 1, R_TRIPLE_AUSSEN - 1)
        elif ring == 2:
            r = zufall.uniform(R_DOPPEL_INNEN + 1, R_DOPPEL_AUSSEN - 1)
        else:
            r = zufall.choice([zufall.uniform(R_BULL_AUSSEN + 2, R_TRIPLE_INNEN - 2),
                               zufall.uniform(R_TRIPLE_AUSSEN + 2, R_DOPPEL_INNEN - 2)])
        mitte = REIHENFOLGE.index(zahl) * 18
        w = mitte + zufall.uniform(-6, 6)
    a = math.radians(w)
    return r * math.sin(a), r * math.cos(a)


def wurf_aus(segment=None, x=None, y=None, zufall=random):
    """Baut einen Wurf im Format {segment:{...}, coords:{x,y}} (coords normiert, y oben).

    Ohne x/y wird ein Punkt im Feld gewürfelt; ohne segment folgt das Segment den Koordinaten."""
    hat_xy = x is not None and y is not None
    if segment is None and not hat_xy:
        raise ValueError("segment oder x und y nötig")
    if hat_xy:
        mx, my = float(x) * R_DOPPEL_AUSSEN, float(y) * R_DOPPEL_AUSSEN
    if segment is None:
        zahl, ring, bett = feld_aus_mm(mx, my)
    else:
        zahl, ring = segment_aus_text(segment)
        if not hat_xy:
            mx, my = zufallspunkt(zahl, ring, zufall)
        # Das Label folgt dem Wunsch; das Bett folgt dem gewünschten Ring
        punkt_bett = feld_aus_mm(mx, my)[2]
        if zahl == 0:
            bett = "Outside"
        elif zahl == 25:
            bett = "DoubleBull" if ring == 2 else "SingleBull"
        elif ring == 1:
            bett = punkt_bett if punkt_bett in ("SingleInner", "SingleOuter") else "SingleOuter"
        else:
            bett = "Double" if ring == 2 else "Triple"
    return {"segment": segment_dict(zahl, ring, bett),
            "coords": {"x": round(mx / R_DOPPEL_AUSSEN, 4), "y": round(my / R_DOPPEL_AUSSEN, 4)}}


# ---------- Zustand ----------
class Zustand:
    def __init__(self, takeout_ms=1500, takeout_status="Takeout started", haengt=False):
        self.takeout_status = takeout_status   # echtes Board: "Takeout in progress"
        self.haengt = haengt   # Takeout endet nie von selbst (Board); nur /api/reset beendet es
        self.sperre = threading.RLock()
        self.takeout_ms = takeout_ms
        self.running = True
        self.status = "Throw"
        self.event = "Started"  # Ruhewert belegt; die übrigen Werte sind ANNAHME
        self.wuerfe = []
        self.staende = []  # Wurfliste zum Zeitpunkt jedes Wurfs (Kamerabild je Wurf, ANNAHME)
        self.kalibrierungen = 0
        self.clients = []  # WebSocket-Clients
        self._takeout_id = 0

    def als_dict(self):
        with self.sperre:
            return {"connected": True, "running": self.running, "status": self.status,
                    "event": self.event, "numThrows": len(self.wuerfe), "throws": list(self.wuerfe)}

    def stand_nach_wurf(self, n):
        """Wurfliste, die das gemerkte Bild nach Wurf n zeigt (1-basiert, 0 zählt wie 1).

        Gibt es noch keinen Stand zu n, gilt der letzte; ohne Stände die aktuelle Liste."""
        with self.sperre:
            if not self.staende:
                return list(self.wuerfe)
            return list(self.staende[min(max(n, 1), len(self.staende)) - 1])

    def melden(self):
        nachricht = json.dumps({"type": "state", "data": self.als_dict()})
        with self.sperre:
            clients = list(self.clients)
        for c in clients:
            c.senden_text(nachricht)

    def start(self):
        with self.sperre:
            self.running = True
            self.event = "Started"
        self.melden()

    def stop(self):
        with self.sperre:
            self.running = False
            self.event = "Stopped"
        self.melden()

    def reset(self):
        with self.sperre:
            self._takeout_id += 1
            self.wuerfe = []
            self.staende = []
            self.status = "Throw"
            self.event = "Started"
        self.melden()

    def wurf(self, w):
        """Hängt einen Wurf an; False, wenn gerade gezogen wird oder die Erkennung steht."""
        with self.sperre:
            if not self.running or self.status == self.takeout_status:
                return False
            self.status = "Throw"
            self.event = "Throw detected"
            self.wuerfe.append(w)
            self.staende.append(list(self.wuerfe))
        self.melden()
        return True

    def ziehen(self):
        with self.sperre:
            if self.status == self.takeout_status:
                return False
            self.status = self.takeout_status
            self.event = "Takeout started"
            self._takeout_id += 1
            tid = self._takeout_id
        self.melden()
        if self.haengt:
            return True
        t = threading.Timer(self.takeout_ms / 1000.0, self._ziehen_fertig, args=(tid,))
        t.daemon = True
        t.start()
        return True

    def _ziehen_fertig(self, tid):
        with self.sperre:
            if tid != self._takeout_id:
                return
            self.status = "Takeout finished"
            self.event = "Takeout finished"
            self.wuerfe = []
            self.staende = []
        self.melden()

    def hand(self, an):
        """Hand oder Bewegung im Bild ohne Wurf: Takeout-Status bei unveränderten Würfen (an) bzw. zurück zu Throw."""
        with self.sperre:
            self._takeout_id += 1
            self.status = self.takeout_status if an else "Throw"
            self.event = "Takeout started" if an else "Started"
        self.melden()

    def zufall(self, anzahl, zufall=random):
        n = 0
        for _ in range(max(0, min(int(anzahl), 3))):
            text = zufall.choice(["S%d" % zufall.randint(1, 20), "T%d" % zufall.randint(1, 20),
                                  "D%d" % zufall.randint(1, 20), "25", "BULL", "MISS"])
            n += self.wurf(wurf_aus(text, zufall=zufall))
        return n


# ---------- Kamerabild ----------
def _scheibe_flach(wuerfe, groesse):
    from PIL import Image, ImageDraw
    breite, hoehe = groesse
    bild = Image.new("RGB", groesse, (38, 40, 44))
    d = ImageDraw.Draw(bild)
    mx, my = breite / 2, hoehe / 2
    s = (hoehe / 2 - 24) / 190.0  # Pixel je mm

    def scheibe(r, **kw):
        d.pieslice([mx - r * s, my - r * s, mx + r * s, my + r * s], **kw)

    def kreis(r, farbe):
        d.ellipse([mx - r * s, my - r * s, mx + r * s, my + r * s], fill=farbe)

    kreis(R_DOPPEL_AUSSEN + 20, (20, 20, 22))
    # Ringe von außen nach innen: erst Kreis in Grundfarbe, dann je Sektor ein Ausschnitt
    for r_aussen, r_innen, farbig in [(R_DOPPEL_AUSSEN, R_DOPPEL_INNEN, True), (R_DOPPEL_INNEN, R_TRIPLE_AUSSEN, False),
                                      (R_TRIPLE_AUSSEN, R_TRIPLE_INNEN, True), (R_TRIPLE_INNEN, R_BULL_AUSSEN, False)]:
        for i in range(20):
            hell = i % 2 == 0
            farbe = ((200, 40, 40) if hell else (40, 150, 70)) if farbig else ((232, 218, 178) if hell else (28, 28, 28))
            scheibe(r_aussen, start=i * 18 - 99, end=i * 18 - 81, fill=farbe)
        kreis(r_innen, (20, 20, 22))
    kreis(R_BULL_AUSSEN, (40, 150, 70))
    kreis(R_BULL_INNEN, (200, 40, 40))
    for i, zahl in enumerate(REIHENFOLGE):
        a = math.radians(i * 18)
        r = (R_DOPPEL_AUSSEN + 11) * s
        d.text((mx + r * math.sin(a) - 6, my - r * math.cos(a) - 6), str(zahl), fill=(240, 240, 240))
    for w in wuerfe:
        _pfeil(d, mx + w["coords"]["x"] * R_DOPPEL_AUSSEN * s, my - w["coords"]["y"] * R_DOPPEL_AUSSEN * s)
    return bild


def _pfeil(d, px, py):
    """Pfeil: Spitze an (px, py), Schaft schräg nach rechts oben, Flight am Ende."""
    ex, ey = px + 70, py - 90
    d.line([px, py, ex, ey], fill=(190, 190, 195), width=7)
    d.line([px, py, px + 12, py - 15], fill=(120, 120, 125), width=9)
    d.polygon([(ex, ey), (ex + 34, ey - 14), (ex + 22, ey + 26)], fill=(30, 110, 230))
    d.ellipse([px - 4, py - 4, px + 4, py + 4], fill=(255, 235, 60))


def kamerabild(n, wuerfe, groesse=BILD_GROESSE, qualitaet=JPEG_QUALITAET):
    """JPEG-Bytes der Scheibe aus Sicht der Kamera n (leichte perspektivische Verzerrung)."""
    from PIL import Image
    flach = _scheibe_flach(wuerfe, groesse)
    b, h = groesse
    # Je Kamera ein anderes Viereck: Quelle wird in das volle Bild gezogen (Kamera schaut schräg)
    versatz = [(0.08, 0.02), (-0.06, 0.05), (0.02, -0.07)][n % 3]
    dx, dy = b * versatz[0], h * versatz[1]
    quad = (dx, dy, -dx / 2, h - dy, b + dx / 2, h + dy, b - dx, -dy)
    bild = flach.transform(groesse, Image.QUAD, quad, resample=Image.BICUBIC, fillcolor=(38, 40, 44))
    puffer = io.BytesIO()
    bild.save(puffer, "JPEG", quality=qualitaet)
    return puffer.getvalue()


def warpbild(wuerfe, qualitaet=JPEG_QUALITAET):
    """Entzerrte Draufsicht (Scheibe frontal), 1000x1000, als JPEG."""
    puffer = io.BytesIO()
    _scheibe_flach(wuerfe, WARP_GROESSE).save(puffer, "JPEG", quality=qualitaet)
    return puffer.getvalue()


def livebild(wuerfe, kamera=None, warp=False):
    """/api/img/live: Kamera i (1280x720), entzerrt (1000x1000) oder alle drei nebeneinander (3840x720)."""
    from PIL import Image
    if kamera is not None:
        return warpbild(wuerfe) if warp else kamerabild(kamera, wuerfe)
    gesamt = Image.new("RGB", (BILD_GROESSE[0] * KAMERAS, BILD_GROESSE[1]))
    for n in range(KAMERAS):
        gesamt.paste(Image.open(io.BytesIO(kamerabild(n, wuerfe))), (n * BILD_GROESSE[0], 0))
    puffer = io.BytesIO()
    gesamt.save(puffer, "JPEG", quality=JPEG_QUALITAET)
    return puffer.getvalue()


def skaliert(jpeg, breite, hoehe):
    """Skaliert JPEG-Bytes; fehlt eine Kante, bleibt das Seitenverhältnis."""
    from PIL import Image
    bild = Image.open(io.BytesIO(jpeg))
    if breite is None:
        breite = max(1, round(bild.width * hoehe / bild.height))
    if hoehe is None:
        hoehe = max(1, round(bild.height * breite / bild.width))
    puffer = io.BytesIO()
    bild.resize((breite, hoehe), Image.BILINEAR).save(puffer, "JPEG", quality=JPEG_QUALITAET)
    return puffer.getvalue()


# ---------- WebSocket (RFC 6455) ----------
class WsClient:
    def __init__(self, sock):
        self.sock = sock
        self.sperre = threading.Lock()
        self.offen = True

    def _frame(self, opcode, daten):
        kopf = bytes([0x80 | opcode])
        n = len(daten)
        if n < 126:
            kopf += bytes([n])
        elif n < 65536:
            kopf += bytes([126]) + struct.pack(">H", n)
        else:
            kopf += bytes([127]) + struct.pack(">Q", n)
        return kopf + daten

    def senden(self, opcode, daten):
        with self.sperre:
            if not self.offen:
                return
            try:
                self.sock.sendall(self._frame(opcode, daten))
            except OSError:
                self.offen = False

    def senden_text(self, text):
        self.senden(0x1, text.encode("utf-8"))

    def _lesen(self, n):
        puffer = b""
        while len(puffer) < n:
            teil = self.sock.recv(n - len(puffer))
            if not teil:
                raise ConnectionError("geschlossen")
            puffer += teil
        return puffer

    def lesen_schleife(self):
        """Verarbeitet Client-Frames bis Close: Ping -> Pong, Close -> Close, Rest ignoriert."""
        try:
            while self.offen:
                b0, b1 = self._lesen(2)
                opcode, maskiert, laenge = b0 & 0x0F, b1 & 0x80, b1 & 0x7F
                if laenge == 126:
                    laenge = struct.unpack(">H", self._lesen(2))[0]
                elif laenge == 127:
                    laenge = struct.unpack(">Q", self._lesen(8))[0]
                if laenge > MAX_KOERPER:
                    break
                maske = self._lesen(4) if maskiert else b""
                daten = self._lesen(laenge) if laenge else b""
                if maskiert:
                    daten = bytes(c ^ maske[i % 4] for i, c in enumerate(daten))
                if opcode == 0x8:
                    self.senden(0x8, daten[:2])
                    break
                if opcode == 0x9:
                    self.senden(0xA, daten)
        except (OSError, ConnectionError):
            pass
        finally:
            self.offen = False


# ---------- HTTP ----------
STEUERSEITE = """<!doctype html>
<html lang="de"><meta charset="utf-8"><title>Erkennungs-Emulator</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:16px system-ui;margin:1.5rem;background:#16181c;color:#eee}
button{font:inherit;padding:.8rem 1.2rem;margin:.25rem;border-radius:8px;border:0;background:#2d6cdf;color:#fff;cursor:pointer}
button.z{background:#b8860b}button.m{background:#555}pre{background:#0c0d10;padding:1rem;border-radius:8px}</style>
<h1>Erkennungs-Emulator</h1>
<p>Synthetisches Testboard. Ein Klick wirft einen Pfeil an eine zufällige Stelle im Feld.</p>
<div>
<button data-s="S20">S20</button><button data-s="T20">T20</button><button data-s="D20">D20</button>
<button data-s="BULL">BULL</button><button class="m" data-s="MISS">MISS</button>
<button class="z" id="ziehen">ZIEHEN</button><button class="z" id="zufall">3 ZUFALL</button></div>
<pre id="z">…</pre>
<img id="b" width="480" alt="Kamera 0">
<script>
const post=(p,b)=>fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})}).then(zeigen);
const zeigen=()=>fetch('/api/state').then(r=>r.json()).then(z=>{document.getElementById('z').textContent=JSON.stringify({running:z.running,status:z.status,numThrows:z.numThrows,throws:z.throws.map(t=>t.segment.name)},null,1);document.getElementById('b').src='/api/img/cams/0?'+Date.now()});
document.querySelectorAll('[data-s]').forEach(b=>b.onclick=()=>post('/sim/wurf',{segment:b.dataset.s}));
document.getElementById('ziehen').onclick=()=>post('/sim/ziehen');
document.getElementById('zufall').onclick=()=>post('/sim/zufall',{anzahl:3});
setInterval(zeigen,1000);zeigen();
</script></html>
"""


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "BMEmulator/1.0"

    def log_message(self, fmt, *args):
        if getattr(self.server, "ausfuehrlich", False):
            super().log_message(fmt, *args)

    @property
    def z(self):
        return self.server.zustand

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        # Access-Control-Allow-Private-Network wird wie bei der echten externen Erkennung NICHT gesendet.

    def _preflight(self):
        self.send_response(204)
        self._cors()
        # Echt belegt: nur GET. PUT/POST sind für lokale Tests ergänzt (an der echten externen Erkennung nicht abgefragt).
        self.send_header("Access-Control-Allow-Methods", "GET, PUT, POST")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.end_headers()

    def _antwort(self, code, daten=b"", mime="application/json"):
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(daten)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(daten)

    def _json(self, obj, code=200):
        self._antwort(code, json.dumps(obj).encode("utf-8"))

    def _koerper(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_KOERPER:
            raise ValueError("Körper zu groß")
        roh = self.rfile.read(n) if n else b""
        if not roh.strip():
            return {}
        obj = json.loads(roh.decode("utf-8"))
        if not isinstance(obj, dict):
            raise ValueError("JSON-Objekt erwartet")
        return obj

    def do_OPTIONS(self):
        self._preflight()

    def _fehler400(self, text):
        self._antwort(400, text.encode("utf-8"), "text/plain; charset=utf-8")

    def _kamera(self, text):
        """Kameraindex 0..2 aus Text oder None."""
        if text is not None and text.isdigit() and int(text) < KAMERAS:
            return int(text)
        return None

    def _jpeg_chunked(self, daten):
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Transfer-Encoding", "chunked")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command == "HEAD":
            return
        for i in range(0, len(daten), CHUNK_GROESSE):
            teil = daten[i:i + CHUNK_GROESSE]
            self.wfile.write(b"%x\r\n%s\r\n" % (len(teil), teil))
        self.wfile.write(b"0\r\n\r\n")

    def _groesse(self, abfrage):
        """(breite, hoehe) aus width/height; None je fehlende Kante; ValueError bei Unsinn."""
        werte = []
        for name in ("width", "height"):
            roh = abfrage.get(name, [None])[0]
            if roh is None:
                werte.append(None)
                continue
            if not roh.isdigit() or not 1 <= int(roh) <= MAX_BILDKANTE:
                raise ValueError("%s ungültig" % name)
            werte.append(int(roh))
        return tuple(werte)

    def _bild(self, pfad, abfrage):
        """Bildrouten /api/img/*; True, wenn der Pfad dazugehört."""
        wuerfe = self.z.als_dict()["throws"]
        if pfad.startswith("/api/img/cams/"):
            n = self._kamera(pfad.rsplit("/", 1)[1])
            if n is None:
                self._fehler400("invalid camera index")
                return True
            roh = abfrage.get("throw", [None])[0]
            if roh is not None and roh.isdigit():
                wuerfe = self.z.stand_nach_wurf(int(roh))
            jpeg = kamerabild(n, wuerfe)
        elif pfad == "/api/img/live":
            roh = abfrage.get("cam", [None])[0]
            n = self._kamera(roh)
            if roh is not None and n is None:
                self._fehler400("invalid camera index")
                return True
            warp = abfrage.get("warp", ["false"])[0].lower() == "true"
            jpeg = livebild(wuerfe, n, warp)
        else:
            return False
        try:
            breite, hoehe = self._groesse(abfrage)
        except ValueError as e:
            self._fehler400(str(e))
            return True
        if breite is not None or hoehe is not None:
            jpeg = skaliert(jpeg, breite, hoehe)
        self._jpeg_chunked(jpeg)
        return True

    def _stream(self, pfad):
        """MJPEG (multipart/x-mixed-replace) bis der Client trennt; True, wenn der Pfad dazugehört."""
        if pfad == "/api/streams/live":
            n = None
        elif pfad.startswith("/api/streams/cams/"):
            n = self._kamera(pfad.rsplit("/", 1)[1])
            if n is None:
                self._fehler400("invalid camera index")
                return True
        else:
            return False
        grenze = os.urandom(16).hex()
        start = time.time()
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=" + grenze)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        try:
            while not getattr(self.server, "beendet", False):
                wuerfe = self.z.als_dict()["throws"]
                jpeg = kamerabild(n, wuerfe) if n is not None else livebild(wuerfe)
                kopf = ("--%s\r\nContent-Length: %d\r\nContent-Type: image/jpeg\r\n"
                        "X-Starttime: %d\r\nX-Timestamp: %d\r\n\r\n" % (grenze, len(jpeg), start, time.time()))
                self.wfile.write(kopf.encode("ascii") + jpeg + b"\r\n")
                self.wfile.flush()
                time.sleep(1.0 / STREAM_FPS)
        except OSError:
            pass  # Client hat getrennt
        return True

    def do_GET(self):
        teile = urlsplit(self.path)
        pfad, abfrage = teile.path, parse_qs(teile.query)
        if pfad == "/api/events":
            return self._websocket()
        if pfad == "/api/state":
            return self._json(self.z.als_dict())
        if pfad == "/api/cams/state":
            return self._json({"isOpened": True, "isRunning": True})
        if pfad == "/api/cams/stats":
            return self._json({"resolution": {"width": BILD_GROESSE[0], "height": BILD_GROESSE[1]},
                               "fps": [BM_FPS] * KAMERAS})
        if pfad == "/api/state/stats":
            return self._json({"resolution": {"width": STATS_GROESSE[0], "height": STATS_GROESSE[1]},
                               "fps": BM_FPS})
        if self._bild(pfad, abfrage) or self._stream(pfad):
            return
        if pfad in ("/sim", "/sim/"):
            return self._antwort(200, STEUERSEITE.encode("utf-8"), "text/html; charset=utf-8")
        self._json({"error": "nicht gefunden"}, 404)

    def do_PUT(self):
        pfad = urlsplit(self.path).path
        if pfad == "/api/start":
            self.z.start()
        elif pfad == "/api/stop":
            self.z.stop()
        else:
            return self._json({"error": "nicht gefunden"}, 404)
        self._json({"ok": True})

    def do_POST(self):
        pfad = urlsplit(self.path).path
        try:
            if pfad == "/api/reset":
                self.z.reset()
            elif pfad == "/api/config/calibration/auto":
                with self.z.sperre:
                    self.z.kalibrierungen += 1
            elif pfad == "/sim/wurf":
                k = self._koerper()
                w = wurf_aus(k.get("segment"), k.get("x"), k.get("y"))
                if not self.z.wurf(w):
                    return self._json({"error": "Board nimmt gerade keinen Wurf an"}, 409)
                return self._json(self.z.als_dict())
            elif pfad == "/sim/ziehen":
                if not self.z.ziehen():
                    return self._json({"error": "es wird schon gezogen"}, 409)
                return self._json(self.z.als_dict())
            elif pfad == "/sim/hand":
                self.z.hand(bool(self._koerper().get("an", True)))
                return self._json(self.z.als_dict())
            elif pfad == "/sim/zufall":
                k = self._koerper()
                self.z.zufall(k.get("anzahl", 3))
                return self._json(self.z.als_dict())
            else:
                return self._json({"error": "nicht gefunden"}, 404)
        except (ValueError, TypeError, json.JSONDecodeError) as e:
            return self._json({"error": str(e)}, 400)
        self._json({"ok": True})

    def _websocket(self):
        schluessel = self.headers.get("Sec-WebSocket-Key")
        if "websocket" not in (self.headers.get("Upgrade") or "").lower() or not schluessel:
            return self._json({"error": "WebSocket erwartet"}, 400)
        accept = base64.b64encode(hashlib.sha1((schluessel + WS_GUID).encode()).digest()).decode()
        self.wfile.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                          "Sec-WebSocket-Accept: %s\r\n\r\n" % accept).encode())
        self.wfile.flush()
        self.close_connection = True
        self.connection.settimeout(None)
        client = WsClient(self.connection)
        with self.z.sperre:
            self.z.clients.append(client)
        try:
            client.lesen_schleife()
        finally:
            with self.z.sperre:
                if client in self.z.clients:
                    self.z.clients.remove(client)


class Emulator(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, adresse, takeout_ms=1500, ausfuehrlich=False, takeout_status="Takeout started", haengt=False):
        super().__init__(adresse, Handler)
        self.zustand = Zustand(takeout_ms, takeout_status, haengt)
        self.ausfuehrlich = ausfuehrlich
        self.beendet = False

    def shutdown(self):
        self.beendet = True
        super().shutdown()


def auto_schleife(zustand, stop, intervall=2.0):
    """Spielt selbst: alle 2 s ein Wurf, nach 3 Würfen ziehen."""
    while not stop.wait(intervall):
        if zustand.status == zustand.takeout_status:
            continue
        if len(zustand.wuerfe) >= 3:
            zustand.ziehen()
        else:
            zustand.zufall(1)


def main(argv=None):
    p = argparse.ArgumentParser(description="Erkennungs-Emulator für die Darts-Seite")
    p.add_argument("--port", type=int, default=3180)
    p.add_argument("--bind", default="127.0.0.1", help="Standard 127.0.0.1; 0.0.0.0 nur bewusst")
    p.add_argument("--takeout-ms", type=int, default=1500)
    p.add_argument("--takeout-status", default="Takeout started", help='Status während des Ziehens; das echte Board meldet "Takeout in progress"')
    p.add_argument("--haengt", action="store_true", help="Takeout endet nie von selbst (nur POST /api/reset), wie der Hänger vom 16.12.2026")
    p.add_argument("--auto", action="store_true", help="spielt selbst alle 2 s Würfe und zieht nach 3")
    p.add_argument("--verbose", action="store_true")
    a = p.parse_args(argv)
    srv = Emulator((a.bind, a.port), a.takeout_ms, a.verbose, a.takeout_status, a.haengt)
    stop = threading.Event()
    if a.auto:
        threading.Thread(target=auto_schleife, args=(srv.zustand, stop), daemon=True).start()
    print("Erkennungs-Emulator auf http://%s:%d/ (Steuerseite /sim/)" % (a.bind, a.port), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        srv.server_close()


if __name__ == "__main__":
    main()
