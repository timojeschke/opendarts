#!/usr/bin/env python3
"""Ende-zu-Ende-Beleg im echten Browser (Playwright, ein Browser): eigene Caller (assets/caller-*.js) im Einstellungsdialog von x01.html.
Aufruf: python3 tests/e2e_caller.py <Ausgabeordner> [chromium|webkit] [--vorlage <Ordner mit variante-a-*.png und .html>]
Aufbau: die Seiten per http.server mit der Produktions-CSP, aber ERZWUNGEN (Produktion meldet nur); die Server-Pakete (pakete.json, MP3) als Browser-Stub.
Das Testmaterial (Töne, ZIP-Dateien, bösartige ZIP-Dateien) erzeugt das Skript selbst. Prüft:
Hochladen (ZIP, Ordner, Mehrfachauswahl), Prüfergebnis, Auswahl, Probehören (Web Audio), Neuladen, Löschen mit Rückfrage, keine Anfrage mit den Daten, keine CSP-Verletzung,
Namen nur als Text, Maße (kein Überlauf, Knopfinhalt >= 16 px vom Rand) in 360/390/430/768/1024/1920. Mit --vorlage: Bild neben der Vorlage plus Differenzbild.
Exit 0 nur, wenn alles stimmt."""
import os
import re
import functools
import http.server
import io
import json
import math
import shutil
import struct
import sys
import tempfile
import threading
import wave
import zipfile
from pathlib import Path

REPO = Path(os.environ["DARTS_WURZEL"]).resolve() if os.environ.get("DARTS_WURZEL") else Path(__file__).resolve().parent.parent   # DARTS_WURZEL=dist testet die minifizierte Fassung
PORT = 38183
CSP = ("default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; "
       "connect-src 'self' ws://localhost:3180 http://localhost:3180 ws://localhost:3200 http://localhost:3200; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")
BREITEN = [360, 390, 430, 768, 1024, 1920]
FEHLER = []


def pruefe(bedingung, text):
    print(("ok     " if bedingung else "FEHLER ") + text, flush=True)
    if not bedingung:
        FEHLER.append(text)


# ---- Testmaterial ----
def wav(sek, rate=22050, breite=2, freq=440):
    puffer = io.BytesIO()
    with wave.open(puffer, "wb") as w:
        w.setnchannels(1); w.setsampwidth(breite); w.setframerate(rate)
        n = int(sek * rate)
        if breite == 2:
            w.writeframes(b"".join(struct.pack("<h", int(6000 * math.sin(i * 2 * math.pi * freq / rate))) for i in range(n)))
        else:
            w.writeframes(bytes(128 + int(40 * math.sin(i * 2 * math.pi * freq / rate)) for i in range(n)))
    return puffer.getvalue()


def zip_schreiben(pfad, dateien, stored=False):
    with zipfile.ZipFile(pfad, "w", zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED) as z:
        for name, daten in dateien:
            z.writestr(name, daten)


PFLICHT = [str(i) for i in range(181)] + ["gameon", "gameshot", "matchshot", "busted", "you_require"]
LEGS = list(range(1, 16))
OPTIONAL = ["bulling_start", "first_to_throw"] + ["leg_%d" % n for n in LEGS] + ["gameshot_l%d_n" % n for n in LEGS]


def material(ordner):
    ton = wav(0.446); ton2 = wav(0.65)
    zip_schreiben(ordner / "Testcaller-Zwei.zip", [("caller/%s.wav" % k, ton2) for k in PFLICHT])
    fehlt = {"13", "47", "61", "94", "121", "133", "167", "171", "179", "180", "gameshot", "matchshot", "busted", "you_require"}
    optional = ["leg_1", "leg_2", "leg_3", "leg_4", "leg_5", "first_to_throw", "gameshot_l1_n", "gameshot_l2_n", "gameshot_l3_n"]
    mein = [("%s.wav" % k, ton) for k in PFLICHT if k not in fehlt] + [("%s.wav" % k, ton) for k in optional]
    mein += [("180.mp3", b"Das ist kein Audio, nur Text mit genug Bytes fuer den Kopf."), ("bulling_start.wav", wav(41, rate=8000, breite=1))]
    zip_schreiben(ordner / "Mein Caller.zip", mein)
    # Mehrfachauswahl und Ordner
    (ordner / "mehrfach").mkdir(); (ordner / "Ordner-Caller").mkdir(); (ordner / "Ordner-Caller" / "unter").mkdir()
    for k in ("60", "100", "180"):
        (ordner / "mehrfach" / ("%s.wav" % k)).write_bytes(ton)
    for k in ("1", "2", "gameon"):
        (ordner / "Ordner-Caller" / "unter" / ("%s.wav" % k)).write_bytes(ton)
    # bösartig
    zip_schreiben(ordner / "viele.zip", [("%d.wav" % i, b"x") for i in range(401)], stored=True)
    zip_schreiben(ordner / "boese.zip", [("../../../tmp/60.wav", ton), ("..\\..\\Windows\\61.wav", ton), ("/etc/cron.d/62.wav", ton), ("x.exe", b"MZ" + b"\0" * 50),
                                          ("63.svg", b"<svg onload=alert(1) xmlns='http://www.w3.org/2000/svg'/>"), ("64.wav", wav(30, rate=44100)), ("<img src=x onerror=window.__xss=1>.wav", ton)])
    zip_schreiben(ordner / "lang.zip", [("80.wav", wav(237, rate=8000, breite=1)), ("81.wav", ton)])   # unter 2 MB, aber 237 s lang
    zip_schreiben(ordner / "bombe.zip", [("70.wav", b"\0" * (100 * 1024 * 1024)), ("71.wav", ton)])
    zip_schreiben(ordner / ("<img src=x onerror=window.__xss=1>%s.zip" % ("A" * 80)), [("1.wav", ton)])
    (ordner / "kaputt.zip").write_bytes(b"PK\x03\x04" + b"\xff" * 300)
    (ordner / "kein-zip.zip").write_bytes(b"<html><script>alert(1)</script></html>" * 20)


# ---- Server mit erzwungener CSP ----
class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Content-Security-Policy", CSP)
        super().end_headers()

    def log_message(self, *a):
        pass


def server_starten():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Handler, directory=str(REPO)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


PAKETE = [
    {"id": "de-DE-thorsten", "sprache": "de-DE", "stimme": "Thorsten", "anbieter": "Piper-Stimme", "lizenz": "CC0", "ansagen": 186, "varianten": {"gameon": 1}},
    {"id": "en-GB-beispiel", "sprache": "en-GB", "stimme": "Beispiel", "anbieter": "Piper-Stimme", "lizenz": "CC BY 4.0", "ansagen": 186, "varianten": {"gameon": 1}},
]

INIT = """
window.__starts = []; window.__csp = []; window.__xss = undefined; window.__t = 0; window.__halt = null; window.__dek = 0; window.__frei = null;
const _s = AudioBufferSourceNode.prototype.start;
AudioBufferSourceNode.prototype.start = function (...a) { window.__starts.push(this.buffer ? this.buffer.duration : -1); return _s.apply(this, a) };
const _d = OfflineAudioContext.prototype.decodeAudioData;
OfflineAudioContext.prototype.decodeAudioData = async function (...a) {
  const n = window.__dek++;
  if (window.__halt !== null && n === window.__halt) await window.__frei;
  return _d.apply(this, a);
};
window.__haltBei = (h) => { window.__dek = 0; window.__halt = h; window.__frei = new Promise((r) => { window.__loese = r }) };
const _n = Date.now; Date.now = () => (window.__t || _n());
document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
"""

MESSEN = """
() => {
  const probleme = [], vw = innerWidth, box = document.querySelector('#einst .caller-wahl') || document.querySelector('#stimmeWahl .caller-wahl');
  const dialog = document.querySelector('#einst .dialog') || document.querySelector('#stimmeWahl');
  if (!box || !dialog) return { fehler: 'Dialog nicht sichtbar' };
  const name = (e) => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '');
  const d = dialog.getBoundingClientRect();
  if (d.left < 7.5 || d.right > vw - 7.5) probleme.push('Dialog ragt seitlich über den Bildschirm: ' + Math.round(d.left) + '/' + Math.round(d.right));
  if (document.documentElement.scrollWidth > vw) probleme.push('Seite scrollt seitlich: ' + document.documentElement.scrollWidth + '>' + vw);
  const lb = box.getBoundingClientRect();
  for (const e of box.querySelectorAll('*')) {
    const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || e.classList.contains('cw-aus')) continue;
    const r = e.getBoundingClientRect(); if (!r.width && !r.height) continue;
    if (e.closest('svg') && e.tagName !== 'svg') continue;
    if (r.right > lb.right + 0.5 || r.left < lb.left - 0.5) probleme.push('ragt aus dem Abschnitt: ' + name(e) + ' ' + Math.round(r.left - lb.left) + '/' + Math.round(r.right - lb.right));
    if (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') probleme.push('Text läuft über: ' + name(e) + ' ' + e.scrollWidth + '>' + e.clientWidth);
    if (cs.overflowX === 'hidden' && e.scrollHeight > e.clientHeight + 1) probleme.push('Inhalt abgeschnitten (Höhe): ' + name(e));
    if (e.classList.contains('cw-zeile') && !e.classList.contains('cw-frage')) {
      const k = e.firstElementChild.getBoundingClientRect(); if (k.left - r.left < 15.5) probleme.push('Auswahlpunkt zu nah am Rand: ' + Math.round(k.left - r.left) + ' px');
    }
    if (e.tagName === 'BUTTON' && !e.classList.contains('cw-wahl')) {
      const t = (e.textContent || '').trim(), h = r.height, b = r.width;
      if (h < 43.5 || b < 43.5) probleme.push('Ziel kleiner als 44 px: ' + name(e) + ' ' + Math.round(b) + 'x' + Math.round(h));
      if (!t) continue;
      const rg = document.createRange(); rg.selectNodeContents(e);
      const tr = [...rg.getClientRects()].reduce((a, x) => ({ l: Math.min(a.l, x.left), r: Math.max(a.r, x.right) }), { l: 1e9, r: -1e9 });
      const links = tr.l - r.left, rechts = r.right - tr.r;
      if (links < 15.5 || rechts < 15.5) probleme.push('Knopfinhalt zu nah am Rand (' + Math.round(links) + '/' + Math.round(rechts) + ' px): ' + name(e) + ' "' + t.slice(0, 24) + '"');
    }
  }
  const zeilen = [...box.querySelectorAll('.cw-zeile')].map((z) => z.getBoundingClientRect());
  zeilen.forEach((z, i) => { if (i && zeilen[i - 1].bottom - 0.5 > z.top && zeilen[i - 1].left === z.left) probleme.push('Zeilen überlappen') });
  return { probleme };
}
"""


def messen(seite, marke):
    alt = seite.viewport_size
    for b in BREITEN:
        seite.set_viewport_size({"width": b, "height": 2600}); seite.wait_for_timeout(120)
        erg = seite.evaluate(MESSEN)
        pruefe(not erg.get("fehler") and not erg.get("probleme"), "Maße %s bei %d px: %s" % (marke, b, erg.get("fehler") or erg.get("probleme") or "kein Überlauf, Knopfinhalt >= 16 px"))
    seite.set_viewport_size(alt)


# ---- Hilfen ----
def dialog_oeffnen(seite):
    seite.click("#btnEinst"); seite.wait_for_selector("#einst.an .cw-zeile")


def hochladen(seite, pfad, eingabe="zip"):
    """Wählt eine Datei über den echten Dateidialog (Desktop: erst Wahl ZIP ODER DATEIEN)"""
    seite.click(".cw-hoch")
    with seite.expect_file_chooser() as fc:
        if seite.locator(".caller-wahl .cw-aktion button:has-text('ZIP ODER DATEIEN')").count():
            seite.click(".caller-wahl .cw-aktion button:has-text('ZIP ODER DATEIEN')")
    fc.value.set_files(pfad)


def warte_bis(seite, bedingung, timeout=40000):
    """Fragt die Bedingung (JS-Funktion) alle 150 ms ab; wait_for_function nutzt eval und scheitert an der erzwungenen CSP"""
    for _ in range(timeout // 150):
        if seite.evaluate(bedingung):
            return
        seite.wait_for_timeout(150)
    raise TimeoutError("Bedingung nicht erfüllt: " + bedingung)


def fertig(seite, timeout=40000):
    warte_bis(seite, "() => { const h = document.querySelector('.caller-wahl .cw-erg h3'); return !!h && !/^PRÜFE/i.test(h.textContent) && !document.querySelector('.cw-hoch').disabled }", timeout)


def panel(seite):
    return seite.inner_text(".caller-wahl .cw-erg") if seite.locator(".caller-wahl .cw-erg").count() else ""


def zeilen_namen(seite):
    return seite.eval_on_selector_all(".caller-wahl .cw-zeile .cw-name", "e => e.map(x => x.textContent)")


def vergleich(seite, ausgabe, vorlage, zustand, breite):
    """Dialog neben der Vorlage und Differenzbild. Die Vorlage zeigt nur Lautstärke und Caller; die echten Einstellungen haben mehr Abschnitte,
    verglichen wird deshalb bis zum Ende des Caller-Abschnitts. Gibt (Anteil abweichender Pixel, Höhe Abschnitt Vorlage, Höhe Abschnitt Ergebnis) zurück."""
    from PIL import Image, ImageChops
    png = vorlage / ("variante-a-%s-%d.png" % (zustand, breite))
    vb = Image.open(png).convert("RGB")
    seite.set_viewport_size({"width": breite, "height": vb.height + 1400}); seite.wait_for_timeout(250)
    gesamt = seite.evaluate("document.querySelector('#einst .dialog').offsetHeight")
    seite.set_viewport_size({"width": breite, "height": gesamt + 32}); seite.wait_for_timeout(250)   # Dialog sitzt auf ganzen Pixeln, wie in der Vorlage bei 16 px Rand
    ist_pfad = ausgabe / ("%s-%d-ist.png" % (zustand, breite))
    seite.locator("#einst .dialog").screenshot(path=str(ist_pfad), animations="disabled")
    ist = Image.open(ist_pfad).convert("RGB")
    br = min(560, breite - 32); x0 = (breite - br) // 2
    vk = vb.crop((x0, 16, x0 + br, vb.height - 16 if zustand != "x" else vb.height))
    vk.save(ausgabe / ("%s-%d-vorlage.png" % (zustand, breite)))
    w, h = min(ist.width, vk.width), min(ist.height, vk.height)
    d = ImageChops.difference(ist.crop((0, 0, w, h)), vk.crop((0, 0, w, h)))
    maske = d.convert("L").point(lambda v: 255 if v > 24 else 0)
    maske.save(ausgabe / ("%s-%d-diff.png" % (zustand, breite)))
    n = sum(1 for q in maske.getdata() if q)
    bild = Image.new("RGB", (w * 3 + 40, h), (30, 30, 30))
    bild.paste(vk.crop((0, 0, w, h)), (0, 0)); bild.paste(ist.crop((0, 0, w, h)), (w + 20, 0)); bild.paste(d.point(lambda v: min(255, v * 4)), (2 * w + 40, 0))
    bild.save(ausgabe / ("%s-%d-vergleich.png" % (zustand, breite)))
    # Höhe des Caller-Abschnitts: Ergebnis aus der Seite, Vorlage aus dem Mockup-HTML, falls neben den Bildern vorhanden
    ist_h = seite.evaluate("document.querySelector('#einst .caller-wahl').getBoundingClientRect().height")
    html = vorlage / ("variante-a-%s.html" % zustand)
    if html.exists():
        t = seite.context.new_page(); t.set_viewport_size({"width": breite, "height": vb.height})
        t.goto(html.as_uri()); t.wait_for_timeout(400)
        vor_h = t.evaluate("document.querySelectorAll('.dialog .inhalt .abschnitt')[1].getBoundingClientRect().height"); t.close()
    else:
        vor_h = ist_h
    print("%s %d: Bild Vorlage %dx%d, Ergebnis %dx%d, Abschnitt Vorlage %.0f px, Ergebnis %.0f px, abweichende Pixel %.2f %%" % (zustand, breite, vk.width, vk.height, ist.width, ist.height, vor_h, ist_h, 100.0 * n / (w * h)), flush=True)
    return 100.0 * n / (w * h), vor_h, ist_h


def main():
    from playwright.sync_api import sync_playwright
    ausgabe = Path(sys.argv[1]); ausgabe.mkdir(parents=True, exist_ok=True)
    engine = next((a for a in sys.argv[2:] if a in ("chromium", "webkit")), "chromium")
    vorlage = Path(sys.argv[sys.argv.index("--vorlage") + 1]) if "--vorlage" in sys.argv else None
    tmp = Path(tempfile.mkdtemp(prefix="caller-e2e-"))
    srv = server_starten()
    try:
        material(tmp)
        anfragen = []
        with sync_playwright() as p:
            browser = getattr(p, engine).launch()
            kontext = browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=False)
            kontext.add_init_script(INIT)
            seite = kontext.new_page()
            seite.on("pageerror", lambda e: FEHLER.append("Seitenfehler: " + str(e)))
            seite.on("console", lambda m: m.type == "error" and "Content Security" in m.text and FEHLER.append("CSP: " + m.text))
            seite.on("request", lambda r: anfragen.append((r.method, r.url, r.post_data is not None)))
            kontext.route("**/assets/stimmen/pakete.json", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(PAKETE)))
            kontext.route("**/assets/stimmen/*/*.mp3", lambda r: r.fulfill(status=200, content_type="audio/wav", body=wav(0.2)))
            url = "http://127.0.0.1:%d/x01.html" % PORT
            seite.goto(url); seite.click("#sLos"); seite.wait_for_timeout(300)
            dialog_oeffnen(seite)
            seite.evaluate("(() => { const e = document.getElementById('eLaut'); e.value = 80; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })) })()")

            # Liste, Lizenz, Probehören eines Server-Pakets
            namen = zeilen_namen(seite)
            pruefe(namen == ["AUS", "Thorsten · DEUTSCH", "Beispiel · ENGLISCH (UK)"], "Liste mitgeliefert: %s" % namen)
            pruefe("CC0" in seite.inner_text(".cw-zeile:nth-child(2)") and "CC BY 4.0" in seite.inner_text(".cw-zeile:nth-child(3)"), "Lizenz aus pakete.json je Zeile")
            pruefe(seite.locator(".caller-wahl select").count() == 0, "kein <select> mehr")
            pruefe(seite.locator(".cw-zeile:nth-child(1) .cw-ikon").is_disabled(), "AUS hat nichts zum Probehören")
            n0 = len(anfragen)
            seite.click(".cw-zeile:nth-child(2) .cw-ikon"); seite.wait_for_timeout(600)
            pruefe(any("stimmen/de-DE-thorsten/180.mp3" in a[1] for a in anfragen[n0:]), "Probehören eines Server-Pakets lädt 180.mp3 aus seinem Ordner")
            seite.click(".cw-zeile:nth-child(2) .cw-wahl")
            pruefe(seite.evaluate("localStorage.getItem('tjdarts.stimme')") == "de-DE-thorsten" and seite.get_attribute(".cw-zeile:nth-child(2) .cw-wahl", "aria-checked") == "true", "Auswahl eines Server-Pakets gespeichert")
            n0 = len(anfragen)
            seite.evaluate("window.__starts = []"); seite.evaluate("CALLER.sage('60', 1)"); seite.wait_for_timeout(500)
            pruefe(any("stimmen/de-DE-thorsten/60.mp3" in a[1] for a in anfragen[n0:]) and seite.evaluate("window.__starts.length") == 0, "Server-Weg spielt weiter über Audio-Datei, nicht über Web Audio")

            # Auswahlpanel Desktop und Ordner/ZIP-Wahl
            seite.click(".cw-hoch")
            pruefe(seite.locator(".caller-wahl .cw-aktion button").count() == 3, "Desktop: Wahl ZIP ODER DATEIEN / ORDNER / ABBRECHEN")
            messen(seite, "Wahl")
            seite.click(".caller-wahl .cw-aktion button:has-text('ABBRECHEN')")

            # 1. Testcaller-Zwei.zip (vollständig), 2. Mein Caller.zip (172 von 186)
            n0 = len(anfragen)
            seite.evaluate("window.__t = 2000"); hochladen(seite, str(tmp / "Testcaller-Zwei.zip")); fertig(seite)
            t = panel(seite)
            pruefe("186 VON 186 ANSAGEN GEFUNDEN" in t.upper() and "Fehlend" not in t, "Testcaller-Zwei: 186 von 186, nichts fehlt (%s)" % t.split("\n")[0])
            seite.evaluate("window.__t = 1000"); hochladen(seite, str(tmp / "Mein Caller.zip")); fertig(seite); seite.evaluate("window.__t = 0")
            t = panel(seite)
            pruefe("172 VON 186 ANSAGEN GEFUNDEN" in t.upper(), "Mein Caller: 172 von 186 (%s)" % t.split("\n")[0])
            pruefe("Fehlend (14):" in t and "13 47 61 94 121 133 167 171 179 180 gameshot und 3 weitere" in re.sub(r"\s+", " ", t.replace("180gameshot", "180 gameshot")), "Fehlende Ansagen genannt, der Rest als Zahl: %s" % t.replace("\n", " ")[:260])
            pruefe("180.mp3 ist kein Audio (Dateikopf passt nicht)" in t.replace("\n", " ") and "bulling_start.wav ist 41 s lang (Höchstwert 10 s)" in t.replace("\n", " "), "Abgelehnt mit Grund: Dateikopf, 41 s")
            pruefe("Optional gefunden: 9 von 32" in t.replace("\n", " "), "Optional gefunden: 9 von 32")
            pruefe("Fehlende Ansagen bleiben still" in t, "Fehlende Ansagen bleiben still")
            neu = [a for a in anfragen[n0:] if ":318" not in a[1]]   # die Seite fragt selbst die externe Erkennung auf localhost:3180 ab, das hat mit dem Hochladen nichts zu tun
            pruefe(not neu, "Beim Hochladen und Prüfen ging keine einzige Anfrage raus: %s" % neu)
            pruefe(not any(a[0] != "GET" or a[2] for a in anfragen), "Keine Anfrage mit Daten (kein POST, PUT, kein Body)")
            namen = zeilen_namen(seite)
            pruefe(namen == ["AUS", "Thorsten · DEUTSCH", "Beispiel · ENGLISCH (UK)", "Mein Caller", "Testcaller-Zwei"], "Eigene Caller in der Liste: %s" % namen)
            eig = seite.eval_on_selector_all(".cw-liste[aria-label='Eigene Caller'] .cw-sub", "e => e.map(x => x.textContent)")
            pruefe(eig == ["Eigene · 172 von 186 · 3,4 MB", "Eigene · 186 von 186 · 5,1 MB"], "Zeilen zeigen Zahl und Größe wie die Vorlage: %s" % eig)
            seite.click(".cw-liste[aria-label='Eigene Caller'] .cw-zeile:nth-child(1) .cw-wahl")
            pruefe(seite.evaluate("localStorage.getItem('tjdarts.stimme')").startswith("eigen-"), "Auswahl eines eigenen Callers gespeichert")
            messen(seite, "Ergebnis")
            ergebnis_abw = [vergleich(seite, ausgabe, vorlage, "ergebnis", b) for b in (390, 1024, 1920)] if vorlage else []

            # Probehören eigener Caller (Web Audio), Spiel-Ansage
            seite.evaluate("window.__starts = []")
            seite.click(".cw-liste[aria-label='Eigene Caller'] .cw-zeile:nth-child(1) .cw-ikon:not(.loesch)"); seite.wait_for_timeout(700)
            starts = seite.evaluate("window.__starts")
            pruefe(len(starts) == 1 and abs(starts[0] - 0.47) < 0.05, "Probehören spielt „180“ per Web Audio: %s" % starts)
            seite.evaluate("window.__starts = []"); seite.evaluate("CALLER.sage('Tom, you require 40', 1)"); seite.wait_for_timeout(500)
            pruefe(seite.evaluate("window.__starts.length") == 0, "you_require fehlt beim Caller: Ansage bleibt ganz still")
            seite.evaluate("CALLER.sage('Game on!', 1)"); seite.wait_for_timeout(800)
            pruefe(seite.evaluate("window.__starts.length") == 1, "Spielansage „Game on!“ aus dem eigenen Caller")
            seite.evaluate("window.__starts = []"); seite.evaluate("CALLER.sage('Game shot, and the 3rd leg!', 1)"); seite.wait_for_timeout(1800)
            pruefe(len(seite.evaluate("window.__starts")) == 1, "Leg-Ansage: gameshot_l3_n („Game shot, and the third leg“ in einer Datei) hat Vorrang: %s" % seite.evaluate("window.__starts"))

            # Lauf: Testcaller-Zwei.zip noch einmal, Prüfung bei 113 von 186 anhalten
            seite.evaluate("window.__haltBei(113)"); hochladen(seite, str(tmp / "Testcaller-Zwei.zip"))
            warte_bis(seite, "() => /113 VON 186 DATEIEN GEPRÜFT/.test(document.querySelector('.caller-wahl .cw-erg')?.textContent || '')")
            pruefe("PRÜFE „TESTCALLER-ZWEI.ZIP“" in panel(seite).upper() and "Nichts geht an den Server" in panel(seite), "Lauf: Titel mit Dateiname, Hinweis, 113 von 186")
            messen(seite, "Lauf")
            lauf_abw = [vergleich(seite, ausgabe, vorlage, "lauf", b) for b in (390, 1024, 1920)] if vorlage else []
            seite.click(".caller-wahl .cw-erg button:has-text('ABBRECHEN')")
            seite.evaluate("window.__halt = null; window.__loese()"); seite.wait_for_timeout(600)
            pruefe(panel(seite) == "" and zeilen_namen(seite).count("Testcaller-Zwei") == 1, "Abbrechen: nichts gespeichert, Panel weg")

            # Neuladen: Caller bleibt gewählt und spricht
            seite.reload(); seite.click("#sLos"); seite.wait_for_timeout(300); dialog_oeffnen(seite)
            pruefe(zeilen_namen(seite)[-2:] == ["Mein Caller", "Testcaller-Zwei"] and seite.get_attribute(".cw-liste[aria-label='Eigene Caller'] .cw-zeile:nth-child(1) .cw-wahl", "aria-checked") == "true", "Nach dem Neuladen ist Mein Caller gewählt")
            seite.wait_for_timeout(1200); seite.evaluate("window.__starts = []")   # der Spielstart sagt selbst „Game on“
            seite.evaluate("CALLER.sage('60', 1)"); seite.wait_for_timeout(800)
            pruefe(seite.evaluate("window.__starts.length") == 1, "Nach dem Neuladen spricht der eigene Caller")

            # Löschen mit Rückfrage
            seite.click(".cw-liste[aria-label='Eigene Caller'] .cw-zeile:nth-child(2) .cw-ikon.loesch")
            pruefe("„Testcaller-Zwei“ löschen?" in seite.inner_text(".cw-frage").replace("LÖSCHEN?", "löschen?").replace("„TESTCALLER-ZWEI“", "„Testcaller-Zwei“"), "Rückfrage zeigt den Namen")
            messen(seite, "Löschen-Rückfrage")
            loesch_abw = [vergleich(seite, ausgabe, vorlage, "loeschen", b) for b in (390, 1024, 1920)] if vorlage else []
            seite.click(".cw-frage button:has-text('ABBRECHEN')")
            pruefe(zeilen_namen(seite)[-1] == "Testcaller-Zwei", "Abbrechen lässt den Caller stehen")

            # Mehrfachauswahl, Ordner, bösartige ZIP-Dateien
            seite.click(".cw-hoch")
            with seite.expect_file_chooser() as fc:
                seite.click(".caller-wahl .cw-aktion button:has-text('ZIP ODER DATEIEN')")
            fc.value.set_files([str(f) for f in sorted((tmp / "mehrfach").iterdir())]); fertig(seite)
            pruefe("3 VON 186" in panel(seite).upper() and "Eigener Caller" in zeilen_namen(seite), "Mehrfachauswahl: 3 Dateien, Name „Eigener Caller“")
            seite.click(".cw-hoch")
            with seite.expect_file_chooser() as fc:
                seite.click(".caller-wahl .cw-aktion button:has-text('ORDNER')")
            fc.value.set_files(str(tmp / "Ordner-Caller")); fertig(seite)
            pruefe("3 VON 186" in panel(seite).upper() and "Ordner-Caller" in zeilen_namen(seite), "Ordner mit Unterordner: Name = Ordnername, Zuordnung über Basisnamen")

            def boese(datei, erwartung, titel):
                hochladen(seite, str(tmp / datei)); fertig(seite)
                t = panel(seite).replace("\n", " ")
                pruefe(all(x in t for x in erwartung), "%s: %s" % (titel, t[:230]))
                return t
            boese("viele.zip", ["NICHT GEPRÜFT", "Mehr als 400 Dateien"], "401 Einträge")
            messen(seite, "Fehler")
            boese("kaputt.zip", ["NICHT GEPRÜFT", "keine gültige ZIP"], "kaputte ZIP")
            boese("kein-zip.zip", ["NICHT GEPRÜFT", "keine gültige ZIP"], "HTML als .zip")
            n_vorher = len(zeilen_namen(seite))
            t = boese("boese.zip", ["Abgelehnt", "x.exe ist kein MP3", "63.svg ist kein MP3", "64.wav ist größer als 2 MB"], "bösartige ZIP: Pfad-Traversal, exe, svg, groß")
            pruefe("3 VON 186" in t.upper() or "4 VON 186" in t.upper(), "Pfad-Traversal-Namen zählen über den Basisnamen: %s" % t.split(" Fehlend")[0][:40])
            messen(seite, "Ergebnis-abgelehnt")
            t = boese("bombe.zip", ["70.wav ist größer als 2 MB", "1 VON 186"], "Zip-Bombe (100 MB entpackt, wenige KB gepackt)")
            hochladen(seite, str([f for f in tmp.iterdir() if f.name.startswith("<img")][0])); fertig(seite)
            namen = zeilen_namen(seite)
            pruefe(seite.evaluate("window.__xss") is None and seite.locator(".caller-wahl img").count() == 0, "HTML im Dateinamen bleibt Text, es läuft nichts")
            pruefe(any(n.startswith("<img src=x") and len(n) == 40 for n in namen), "Name auf 40 Zeichen gekürzt: %s" % [len(n) for n in namen if n.startswith("<img")])
            pruefe(seite.locator(".caller-wahl .cw-name", has_text="<img").count() == 1, "Name erscheint wörtlich als Text")

            # Niedrige Rate: lang, aber unter 2 MB, wird nach dem Dateikopf abgelehnt
            pruefe((tmp / "lang.zip").stat().st_size < 2 * 1024 * 1024 and len(wav(237, rate=8000, breite=1)) < 2 * 1024 * 1024, "Testdatei lang.zip: unter 2 MB, 237 s")
            boese("lang.zip", ["80.wav ist 237 s lang (Höchstwert 10 s)", "1 VON 186"], "Lange Datei mit niedriger Rate")

            # Kaputter Datensatz in IndexedDB: erscheint als nur löschbar, die anderen Caller bleiben
            anzahl = len(zeilen_namen(seite)) - 3
            seite.evaluate("""() => new Promise((ok) => { const r = indexedDB.open('tjdarts-caller'); r.onsuccess = () => { const t = r.result.transaction('caller', 'readwrite');
              t.objectStore('caller').put({ id: 'eigen-deadbeef0000', name: 'Falsch', angelegt: 1, pflicht: 1, optional: 0, bytes: 5, ansagen: { evil: [0] } }); t.oncomplete = () => ok() } })""")
            seite.reload(); seite.click("#sLos"); seite.wait_for_timeout(300); dialog_oeffnen(seite)
            namen = zeilen_namen(seite)
            pruefe(namen.count("Beschädigter Caller") == 1 and len(namen) - 3 == anzahl + 1, "Kaputter Datensatz erscheint als „Beschädigter Caller“, die anderen bleiben (%d)" % anzahl)
            kz = seite.locator(".cw-zeile", has=seite.locator(".cw-name", has_text="Beschädigter Caller"))
            pruefe(kz.locator(".cw-wahl").is_disabled() and "Beschädigt, nur löschbar" in kz.inner_text() and kz.locator(".cw-ikon:not(.loesch)").is_disabled(), "Beschädigter Caller: nicht wählbar, kein Probehören, nur löschbar")
            messen(seite, "Beschädigter-Caller")
            kz.locator(".cw-ikon.loesch").click(); seite.click(".cw-frage button:has-text('LÖSCHEN')"); seite.wait_for_timeout(400)
            pruefe("Beschädigter Caller" not in zeilen_namen(seite) and len(zeilen_namen(seite)) - 3 == anzahl, "Beschädigter Caller gelöscht, keine Leiche in der Liste")

            # Aufräumen über die Oberfläche: alle eigenen löschen
            for _ in range(10):
                if not seite.locator(".caller-wahl .cw-ikon.loesch").count():
                    break
                seite.locator(".caller-wahl .cw-ikon.loesch").first.click(); seite.click(".cw-frage button:has-text('LÖSCHEN')"); seite.wait_for_timeout(300)
            pruefe(seite.locator(".caller-wahl .cw-ikon.loesch").count() == 0 and "NUR AUF DIESEM GERÄT" not in seite.inner_text(".caller-wahl"), "Alle eigenen gelöscht, Abschnitt EIGENE verschwindet")
            pruefe(seite.evaluate("localStorage.getItem('tjdarts.stimme')") == "", "Gelöschter, gewählter Caller: Auswahl fällt auf AUS")
            reste = seite.evaluate("""() => new Promise((ok) => { const r = indexedDB.open('tjdarts-caller'); r.onsuccess = () => { const d = r.result, t = d.transaction(['caller', 'ansagen']);
              const a = t.objectStore('caller').count(), b = t.objectStore('ansagen').count(); t.oncomplete = () => ok([a.result, b.result]) } })""")
            pruefe(reste == [0, 0], "IndexedDB nach dem Löschen leer: %s" % reste)
            pruefe(not seite.evaluate("window.__csp").__len__(), "Keine CSP-Verletzung mit erzwungener Produktions-CSP: %s" % seite.evaluate("window.__csp"))
            pruefe(not any(a[0] != "GET" or a[2] for a in anfragen), "Über den ganzen Lauf kein POST/PUT und kein Body")
            fremd = [a[1] for a in anfragen if not (a[1].startswith("http://127.0.0.1:%d/" % PORT) or a[1].startswith("data:") or ":318" in a[1])]
            pruefe(not fremd, "Über den ganzen Lauf nur Anfragen an die eigene Seite (und die externe Erkennung der Seite): %s" % fremd)

            # Handy: kein Wahlpanel, der Dateidialog öffnet direkt
            if engine == "chromium":
                ktx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
                ktx.add_init_script(INIT)
                h = ktx.new_page(); ktx.route("**/assets/stimmen/pakete.json", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(PAKETE)))
                h.goto(url); h.click("#sLos"); h.wait_for_timeout(300); dialog_oeffnen(h)
                with h.expect_file_chooser(timeout=5000) as fc:
                    h.tap(".cw-hoch")
                fc.value.set_files(str(tmp / "Mein Caller.zip")); fertig(h)
                pruefe("172 VON 186" in panel(h).upper(), "Handy (Touch): Tippen öffnet direkt den Dateidialog, Prüfung läuft")
                messen(h, "Handy")
                ktx.close()
            # Profilseite: gleiche Liste in der Seitenspalte, eigene Farben/Knopf-Grundstile der Seite
            kontext.route("**/api/ich*", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"konto": "test", "anzeigename": "Test", "admin": False})))
            kontext.route("**/api/konten*", lambda r: r.fulfill(status=200, content_type="application/json", body="[]"))
            seite.goto("http://127.0.0.1:%d/profil.html" % PORT); seite.wait_for_selector("#stimmeWahl .cw-zeile")
            hintergruende = seite.eval_on_selector_all("#stimmeWahl .cw-wahl", "e => e.map(x => getComputedStyle(x).backgroundColor)")
            pruefe(set(hintergruende) == {"rgba(0, 0, 0, 0)"}, "Profilseite: Auswahlknöpfe ohne eigenen Hintergrund (Seiten-Grundstil greift nicht): %s" % set(hintergruende))
            messen(seite, "Profil")
            browser.close()

        if vorlage:
            for nm, liste in (("ergebnis", ergebnis_abw), ("lauf", lauf_abw), ("löschen", loesch_abw)):
                for (proz, hv, hi), b in zip(liste, (390, 1024, 1920)):
                    pruefe(abs(hv - hi) <= 1.5, "Höhe des Caller-Abschnitts gleich der Vorlage, %s %d: Vorlage %.0f px, Ergebnis %.0f px" % (nm, b, hv, hi))
    finally:
        srv.shutdown()
        shutil.rmtree(tmp, ignore_errors=True)
    print("\nFehler: %d" % len(FEHLER))
    for f in FEHLER:
        print(" -", f)
    sys.exit(1 if FEHLER else 0)


if __name__ == "__main__":
    main()
