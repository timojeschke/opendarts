# SPDX-License-Identifier: AGPL-3.0-or-later
"""Trainingsdaten spenden für die Darts-API: Kamerabilder vom Board (bis zu 3 JPEG) mit dem Wurf-Ergebnis. Nur Standardbibliothek.

Zweck: später eine eigene Dart-Erkennung trainieren. Es gibt nur Daten mit ausdrücklicher Einwilligung je Konto (td_einwilligung,
an eine Textfassung gebunden: TD_FASSUNG). Hochladen darf das Konto am Board (Uploader) für sich selbst oder für einen Gast mit aktiver
Freigabe (gast.py), sofern auch der Werfer eingewilligt hat. Bilder liegen als Dateien im Ordner DARTS_TD_DIR (Standard: neben der DB), nie
in SQLite; in der Tabelle td_aufnahmen stehen nur Etiketten. Pfade entstehen nur aus Server-Werten (Datum, id, Kameranummer).
Widerruf der Einwilligung und Löschen der eigenen Aufnahmen sind getrennte Schritte (DELETE /ich/trainingsdaten).
Bilder werden nie roh gespeichert: Der Server dekodiert jedes Bild mit Pillow (Pixelgrenze, höchstens TD_DEKODIER_PARALLEL gleichzeitig) und
kodiert es als JPEG ohne EXIF, XMP, ICC und Kommentare neu; gespeichert und gezählt werden nur diese neu kodierten Bytes.
Die Gesamtbelegung führt die Tabelle td_summe mit (eine Zeile); die Aufnahme rechnet damit statt mit SUM(bytes) über alle Zeilen.

Eingebunden in darts_api.py über App.trainingsdaten = Trainingsdaten(app, Fehler, jetzt, wurf_form_ok) und
Handler.verteile → app.trainingsdaten.verteile(handler, db, ich, methode, pfad, q). Alle Zeiten in der DB sind Millisekunden.
Export für das Training: `darts_api.py trainingsdaten-export <zielordner>` (ohne Konto- und Spielernamen).
"""
import base64
import binascii
import datetime
import io
import json
import os
import re
import shutil
import threading

try:  # Pillow ist ein Debian-Paket (wie in api/profil.py); ohne Pillow nimmt der Server keine Trainingsbilder an
    from PIL import Image
except Exception:  # noqa: BLE001
    Image = None

TD_PFAD = '/trainingsdaten'
TD_FASSUNG = 1                        # Version des Einwilligungstextes; eine neue Fassung braucht eine neue Zustimmung
TD_BILD_MAX = 1536 * 1024             # je Bild (decodiert) höchstens 1,5 MB
TD_BILDER_MAX = 3                     # Kameras am Board
TD_MAX_BODY = 6 * 1024 * 1024 + 16 * 1024   # nur für POST /trainingsdaten: 3 Bilder als Base64 (3 * 2 MB) plus JSON-Rahmen
TD_TAG_MAX = 3000                     # Aufnahmen je Uploader in rollierenden 24 h
TD_TAG_DAUER = 24 * 3600 * 1000
TD_PLATZ_MAX = 20 * 1024 ** 3         # Summe aller Bilder; darüber 507
TD_TAG_BYTES = 500 * 1024 ** 2        # Bildbytes je Uploader in rollierenden 24 h; darüber 429
TD_NEU_TAGE = 7                       # so lange nach der Registrierung gilt das kleinere Tageskontingent
TD_TAG_BYTES_NEU = 50 * 1024 ** 2     # Bildbytes je Uploader und 24 h in den ersten TD_NEU_TAGE Tagen (ein Wegwerfkonto füllt so kaum Platz)
TD_PIXEL_MAX = 1920 * 1080            # Pixel je Bild, aus dem Header geprüft, bevor etwas dekodiert wird. Die Seite fordert 1280 x 720 an
                                      # (assets/trainingsdaten.js, 0,9 MP); Full HD lässt Luft für andere Kameras, bleibt aber bei etwa 6 MB je Bild im Speicher.
TD_SEITE_MIN = 16                     # kleinste Kantenlänge
TD_JPEG_QUALITAET = 92                # Neu kodieren: Die Quelle ist schon JPEG (Qualität der externen Erkennung unbekannt). Bei 92 bleibt der Zusatzfehler der
                                      # zweiten Kodierung klein gegen das Kamerarauschen, Dartschaft und Ringkanten bleiben scharf; darunter wird es
                                      # weicher, darüber (95+) wächst die Datei stark ohne sichtbaren Gewinn.
TD_DEKODIER_PARALLEL = 2              # gleichzeitige Dekodier-/Kodierläufe (ein Full-HD-Bild belegt dekodiert rund 6 MB, mit Kopien mehr)
TD_BILD_NEU_MAX = 2 * 1024 * 1024    # Obergrenze je Bild nach dem Neukodieren (ein Full-HD-JPEG mit Qualität 92 hat 0,3 bis 1 MB)
TD_QUALITAETEN = (TD_JPEG_QUALITAET, 80, 65)   # wird das Ergebnis zu groß, geht es stufenweise tiefer; passt auch die letzte nicht: 413
TD_DEKODIER_WARTE = 2.0               # Sekunden Wartezeit auf einen freien Platz, danach 429
TD_GLEICHZEITIG = 3                   # gleichzeitige Uploads insgesamt (Speicher: je bis zu 6 MB Body); weitere bekommen 503
TD_FEHL_FENSTER = 3600               # Sekunden: Fenster des Fehlschlag-Zählers (Grenze: App.td_fehl_max, TD_FEHL_MAX in darts_api.py)
TD_PRO_MINUTE = 30                    # Aufnahmen je Konto und Minute; darüber 429
TD_FREI_MIN = 5 * 1024 ** 3           # freier Plattenplatz, der nach einer Aufnahme bleiben muss; sonst 507
TD_DATEI_RECHTE = 0o640
TD_ORDNER_RECHTE = 0o750
SPIEL_RE = re.compile(r'[a-z0-9]{1,20}')
JPEG_ANFANG = b'\xff\xd8\xff'
JPEG_ENDE = b'\xff\xd9'


class Trainingsdaten:
    def __init__(self, app, fehler, jetzt, wurf_form_ok):
        self.app, self.F, self.jetzt, self.wurf_form_ok = app, fehler, jetzt, wurf_form_ok
        self.plaetze = threading.BoundedSemaphore(TD_GLEICHZEITIG)
        self.dekodier_plaetze = threading.BoundedSemaphore(TD_DEKODIER_PARALLEL)
        self.dekodierende = set()   # Konten mit laufender Dekodierung: höchstens ein Platz je Konto
        self.dekodier_sperre = threading.Lock()

    # ----- Datenbank und Dateien -----
    def migriere(self, db):
        db.executescript('''
        CREATE TABLE IF NOT EXISTS td_einwilligung(konto TEXT PRIMARY KEY REFERENCES konten(name) ON DELETE CASCADE,
          seit INTEGER NOT NULL, fassung INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS td_aufnahmen(id INTEGER PRIMARY KEY, konto TEXT NOT NULL, spieler TEXT NOT NULL, zeit INTEGER NOT NULL,
          spiel TEXT NOT NULL, wurf_nr INTEGER NOT NULL, bm TEXT NOT NULL, final TEXT NOT NULL, korrigiert INTEGER NOT NULL, bytes INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS td_aufnahmen_spieler ON td_aufnahmen(spieler);
        CREATE TABLE IF NOT EXISTS td_summe(id INTEGER PRIMARY KEY CHECK(id=1), bytes INTEGER NOT NULL);
        DROP INDEX IF EXISTS td_aufnahmen_konto_zeit;
        CREATE INDEX IF NOT EXISTS td_aufnahmen_konto_zeit_bytes ON td_aufnahmen(konto, zeit, bytes);''')
        # Beim Start einmal aus den Zeilen nachrechnen: heilt jede Abweichung (Absturz zwischen Löschen und Zählerstand). Nie im Anfragepfad.
        db.execute('INSERT INTO td_summe(id, bytes) VALUES(1, (SELECT COALESCE(SUM(bytes), 0) FROM td_aufnahmen)) '
                   'ON CONFLICT(id) DO UPDATE SET bytes=excluded.bytes')

    def ordner(self):
        return os.environ.get('DARTS_TD_DIR') or os.path.join(os.path.dirname(os.path.abspath(self.app.db_pfad)), 'trainingsdaten')

    @staticmethod
    def datum(zeit):
        return datetime.datetime.fromtimestamp(zeit / 1000, datetime.timezone.utc).strftime('%Y-%m-%d')

    @staticmethod
    def rel_pfad(zeit, id_, kamera):
        """Relativer Pfad im Ablageordner; nur aus Zahlen, die der Server selbst erzeugt hat."""
        return f'{Trainingsdaten.datum(zeit)}/{int(id_)}_cam{int(kamera)}.jpg'

    def datei_schreiben(self, pfad, daten):
        os.makedirs(os.path.dirname(pfad), mode=TD_ORDNER_RECHTE, exist_ok=True)
        fd = os.open(pfad, os.O_WRONLY | os.O_CREAT | os.O_EXCL, TD_DATEI_RECHTE)
        with os.fdopen(fd, 'wb') as f:
            f.write(daten)
        os.chmod(pfad, TD_DATEI_RECHTE)

    def dateien_entfernen(self, zeilen):
        """Löscht die Bilddateien der Zeilen (id, zeit) und leere Tagesordner. Fehlende Dateien sind kein Fehler."""
        basis = self.ordner()
        tage = set()
        for z in zeilen:
            for kamera in range(1, TD_BILDER_MAX + 1):
                try:
                    os.remove(os.path.join(basis, self.rel_pfad(z['zeit'], z['id'], kamera)))
                except FileNotFoundError:
                    pass
            tage.add(os.path.join(basis, self.datum(z['zeit'])))
        for tag in tage:
            try:
                os.rmdir(tag)
            except OSError:   # nicht leer oder schon weg
                pass

    def loesche_aufnahmen(self, db, name):
        """Alle Aufnahmen, bei denen das Konto Werfer oder Uploader ist, samt Dateien. Gibt die Anzahl zurück."""
        zeilen = self.aufnahmen_aus_db(db, name)
        self.dateien_entfernen(zeilen)
        return len(zeilen)

    @staticmethod
    def aufnahmen_aus_db(db, name):
        """Entfernt die Zeilen der Aufnahmen des Kontos (Werfer oder Uploader), zieht ihre Bytes vom Zähler td_summe ab und gibt
        (id, zeit, bytes) zurück; die Dateien bleiben."""
        zeilen = db.execute('SELECT id, zeit, bytes FROM td_aufnahmen WHERE spieler=? OR konto=?', (name, name)).fetchall()
        db.execute('DELETE FROM td_aufnahmen WHERE spieler=? OR konto=?', (name, name))
        db.execute('UPDATE td_summe SET bytes=MAX(0, bytes-?) WHERE id=1', (sum(z['bytes'] for z in zeilen),))   # Zähler der Gesamtbelegung mitführen
        return zeilen

    def konto_loeschen(self, db, name):
        """Für das Löschen eines Kontos: Aufnahmen, Dateien und Einwilligung des Kontos weg."""
        self.loesche_aufnahmen(db, name)
        db.execute('DELETE FROM td_einwilligung WHERE konto=?', (name,))

    def hat_einwilligung(self, db, name):
        z = db.execute('SELECT 1 FROM td_einwilligung WHERE konto=? AND fassung=?', (name, TD_FASSUNG)).fetchone()
        return z is not None

    # ----- Verteilung -----
    def verteile(self, h, db, ich, methode, pfad, q):
        F = self.F
        if pfad == '/ich/trainingsdaten':
            if methode == 'GET':
                return self.status(db, ich)
            if methode == 'PUT':
                h.nur_login(ich)   # die Zustimmung gibt die Person selbst, kein gekoppeltes Gerät
                return self.einwilligung_setzen(h, db, ich)
            if methode == 'DELETE':
                h.nur_login(ich)
                return self.loeschen(h, db, ich)
            raise F(405, 'Methode nicht erlaubt.')
        if pfad == TD_PFAD:
            if methode != 'POST':
                raise F(405, 'Methode nicht erlaubt.')
            return self.aufnehmen(h, db, ich)
        raise F(404, 'Nicht gefunden.')

    # ----- Einwilligung -----
    def status(self, db, ich):
        z = db.execute('SELECT seit, fassung FROM td_einwilligung WHERE konto=?', (ich['name'],)).fetchone()
        anzahl = db.execute('SELECT COUNT(*) FROM td_aufnahmen WHERE spieler=?', (ich['name'],)).fetchone()[0]
        an = z is not None and z['fassung'] == TD_FASSUNG   # eine ältere Fassung gilt nicht mehr
        return 200, {'an': an, 'seit': z['seit'] if z else None, 'fassung': z['fassung'] if z else None, 'anzahl': anzahl}, None

    def einwilligung_setzen(self, h, db, ich):
        F = self.F
        b = h.body_objekt()
        an, fassung = b.get('an'), b.get('fassung')
        if not isinstance(an, bool):
            raise F(400, 'Feld an ungültig.')
        if an:
            if isinstance(fassung, bool) or not isinstance(fassung, int):
                raise F(400, 'Feld fassung ungültig.')
            if fassung != TD_FASSUNG:
                raise F(409, 'Der Einwilligungstext hat sich geändert, bitte die aktuelle Fassung lesen und neu zustimmen.')
            db.execute('''INSERT INTO td_einwilligung(konto, seit, fassung) VALUES(?,?,?)
                          ON CONFLICT(konto) DO UPDATE SET seit=excluded.seit, fassung=excluded.fassung WHERE fassung<>excluded.fassung''',
                       (ich['name'], self.jetzt(), TD_FASSUNG))
            h.protokoll(f"trainingsdaten einwilligung an konto={ich['name']}")
        else:
            db.execute('DELETE FROM td_einwilligung WHERE konto=?', (ich['name'],))
            h.protokoll(f"trainingsdaten einwilligung aus konto={ich['name']}")
        return self.status(db, ich)

    def loeschen(self, h, db, ich):
        db.execute('BEGIN IMMEDIATE')
        zeilen = self.aufnahmen_aus_db(db, ich['name'])
        db.execute('COMMIT')   # erst die Zeilen festschreiben, dann die Dateien: schlägt COMMIT fehl, bleiben Zeilen und Bilder beieinander
        self.dateien_entfernen(zeilen)
        n = len(zeilen)
        h.protokoll(f"trainingsdaten geloescht konto={ich['name']} anzahl={n}")
        return 200, {'geloescht': n}, None

    # ----- Aufnahme -----
    def wuerfe_pruefen(self, liste, feld):
        """Liste mit höchstens 3 Würfen {n, m, x, y} (Form wie in POST /spiele); gibt die bereinigte Liste als JSON-Text zurück."""
        F = self.F
        if not isinstance(liste, list) or len(liste) > 3:
            raise F(400, f'Feld {feld} ungültig (höchstens 3 Würfe).')
        sauber = []
        for i, w in enumerate(liste):
            if not isinstance(w, dict):
                raise F(400, f'{feld}[{i}] ungültig.')
            x, y, n, m = w.get('x'), w.get('y'), w.get('n'), w.get('m')
            if not self.wurf_form_ok(x, y, n, m):
                raise F(400, f'{feld}[{i}] ungültig.')
            sauber.append({'n': n, 'm': m, 'x': x, 'y': y})
        return json.dumps(sauber, separators=(',', ':'))

    def bilder_pruefen(self, liste, konto):
        """Base64-Bilder dekodieren, als JPEG prüfen (Anfang FF D8 FF, Ende FF D9, höchstens TD_BILD_MAX) und mit Pillow neu kodieren.
        Gibt die neu kodierten Bytes zurück; die Rohdaten werden nie gespeichert. Reihenfolge: Größe und Format aus dem Header (billig,
        ohne Dekodieren), dann unter einem Dekodierplatz je Bild verify(), neu öffnen, load() und neu kodieren."""
        F = self.F
        if not isinstance(liste, list) or not 1 <= len(liste) <= TD_BILDER_MAX:
            raise F(400, f'Feld bilder ungültig (1 bis {TD_BILDER_MAX} Bilder).')
        roh = []
        for i, b64 in enumerate(liste):
            if not isinstance(b64, str) or len(b64) > TD_BILD_MAX // 3 * 4 + 4:   # vor dem Dekodieren, damit nichts Großes im Speicher entsteht
                raise F(400, f'bilder[{i}] ungültig oder zu groß (höchstens {TD_BILD_MAX // 1024} KB).')
            try:
                daten = base64.b64decode(b64, validate=True)
            except (binascii.Error, ValueError):
                raise F(400, f'bilder[{i}] ist kein gültiges Base64.')
            if len(daten) > TD_BILD_MAX:
                raise F(400, f'bilder[{i}] zu groß (höchstens {TD_BILD_MAX // 1024} KB).')
            if len(daten) < len(JPEG_ANFANG) + len(JPEG_ENDE) or not daten.startswith(JPEG_ANFANG) or not daten.endswith(JPEG_ENDE):
                raise F(400, f'bilder[{i}] ist kein JPEG.')
            roh.append(daten)
        if Image is None:
            raise F(503, 'Bildverarbeitung ist auf diesem Server nicht verfügbar.')
        for i, daten in enumerate(roh):
            self.kopf_pruefen(daten, i)
        with self.dekodier_sperre:   # höchstens ein Platz je Konto: ein Konto belegt nie beide Plätze
            if konto in self.dekodierende:
                raise F(429, 'Das vorige Bild dieses Kontos wird noch verarbeitet, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
            self.dekodierende.add(konto)
        try:
            if not self.dekodier_plaetze.acquire(timeout=TD_DEKODIER_WARTE):
                raise F(429, 'Gerade zu viele Bilder in Bearbeitung, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
            try:
                return [self.neu_kodieren(daten, i) for i, daten in enumerate(roh)]
            except F as e:
                if e.status in (400, 413):   # erst das Dekodieren scheiterte: kostet Rechenzeit, zählt je Konto (Kopffehler nicht)
                    self.app.limits.erlaubt('tdf:' + konto, TD_FEHL_FENSTER, self.app.td_fehl_max + 1)
                raise
            finally:
                self.dekodier_plaetze.release()
        finally:
            with self.dekodier_sperre:
                self.dekodierende.discard(konto)

    def kopf_pruefen(self, daten, i):
        """Liest nur den Header: Format JPEG (kein MPO, PNG usw.) und Pixelzahl. Sonst 400."""
        F = self.F
        try:
            breite, hoehe = Image.open(io.BytesIO(daten), formats=['JPEG']).size
        except Image.DecompressionBombError:   # Pillows eigene Grenze (global von profil.py gesetzt) greift schon beim Öffnen
            raise F(400, f'bilder[{i}] hat zu viele Pixel (höchstens {TD_PIXEL_MAX // 1000000} Megapixel).')
        except Exception:  # noqa: BLE001  (defekter Kopf, fremdes Format)
            raise F(400, f'bilder[{i}] ist kein JPEG.')
        if breite < TD_SEITE_MIN or hoehe < TD_SEITE_MIN:
            raise F(400, f'bilder[{i}] ist kein JPEG.')
        if breite * hoehe > TD_PIXEL_MAX:
            raise F(400, f'bilder[{i}] hat zu viele Pixel (höchstens {TD_PIXEL_MAX // 1000000} Megapixel).')

    def neu_kodieren(self, daten, i):
        """verify(), danach neu öffnen (verify macht das Objekt unbrauchbar) und load(): erst das Dekodieren findet abgeschnittene oder
        beschädigte Daten. Ergebnis: JPEG mit TD_JPEG_QUALITAET ohne EXIF, XMP, ICC und Kommentar. Die Ausrichtung bleibt, wie die Kamera sie
        lieferte (kein exif_transpose: die Labels gelten für die Pixel, die die externe Erkennung sendet). Jeder Fehler gibt dieselbe 400 ohne Interna."""
        try:
            Image.open(io.BytesIO(daten), formats=['JPEG']).verify()
            im = Image.open(io.BytesIO(daten), formats=['JPEG'])
            im.load()
            if im.mode not in ('RGB', 'L'):   # CMYK u. a.
                im = im.convert('RGB')
            im.info = {}   # Pillow übernimmt sonst den Kommentar (COM) aus dem Eingabebild; EXIF, ICC und XMP nur auf Wunsch
            # Keine Parameter exif, icc_profile, comment, xmp. 4:2:0 ist, was Kamera-JPEG ohnehin liefern.
            for qualitaet in TD_QUALITAETEN:
                aus = io.BytesIO()
                im.save(aus, 'JPEG', quality=qualitaet, optimize=True, subsampling=2)
                if aus.tell() <= TD_BILD_NEU_MAX:
                    return aus.getvalue()
        except Exception:  # noqa: BLE001
            raise self.F(400, f'bilder[{i}] ist kein JPEG.')
        raise self.F(413, f'bilder[{i}] ist nach der Verarbeitung zu groß (höchstens {TD_BILD_NEU_MAX // 1024 // 1024} MB).')

    def aufnehmen(self, h, db, ich):
        """Vor dem Lesen des Bodys (bis 6 MB): Einwilligung, Rate-Limit, Fehlschlag-Zähler, Tageskontingent, Plattenplatz, freier Upload-Platz. Die Verbindung gilt nur für diese Anfrage
        (HTTP/1.0), ungelesene Body-Bytes werden daher mit dem Schließen verworfen."""
        F = self.F
        if not self.hat_einwilligung(db, ich['name']):
            raise F(403, 'Keine Einwilligung für Trainingsdaten.')
        if not self.app.limits.erlaubt('td:' + ich['name'], 60, TD_PRO_MINUTE):
            raise F(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
        self.kontingent_vorab(db, ich['name'])   # Fehlschlag-Zähler, Tageskontingent, Platz: alles, was ohne den Body geht, vor dem Lesen des Bodys
        if not self.plaetze.acquire(blocking=False):
            raise F(503, 'Gerade zu viele Uploads, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
        try:
            return self.aufnehmen_frei(h, db, ich)
        finally:
            self.plaetze.release()

    @staticmethod
    def tages_bytes(db, name, t):
        """Tageskontingent des Uploaders: in den ersten TD_NEU_TAGE Tagen nach der Registrierung TD_TAG_BYTES_NEU, danach TD_TAG_BYTES."""
        z = db.execute('SELECT erstellt FROM konten WHERE name=?', (name,)).fetchone()
        neu = z is not None and z['erstellt'] > t - TD_NEU_TAGE * TD_TAG_DAUER
        return TD_TAG_BYTES_NEU if neu else TD_TAG_BYTES

    def freier_platz(self):
        """Freie Bytes auf dem Datenträger des Ablageordners (der Ordner selbst kann noch fehlen: nächster vorhandener Elternordner)."""
        pfad = os.path.abspath(self.ordner())
        while not os.path.isdir(pfad) and os.path.dirname(pfad) != pfad:
            pfad = os.path.dirname(pfad)
        return shutil.disk_usage(pfad).free

    def kontingent_vorab(self, db, konto):
        """Ohne Sperre gelesen, vor dem teuren Dekodieren: ist das Tageskontingent schon voll, gibt es sofort 429, sind Gesamtgrenze oder
        freier Plattenplatz erreicht 507. Die verbindliche Prüfung (mit den Bytes der neuen Bilder) bleibt unter BEGIN IMMEDIATE."""
        if self.app.limits.voll('tdf:' + konto, TD_FEHL_FENSTER, self.app.td_fehl_max):   # zu viele kaputte Bilder: gar nicht erst dekodieren
            raise self.F(429, 'Zu viele fehlgeschlagene Bilder, bitte später erneut versuchen.', {'Retry-After': str(TD_FEHL_FENSTER)})
        t = self.jetzt()
        anzahl, bytes_ = db.execute('SELECT COUNT(*), COALESCE(SUM(bytes), 0) FROM td_aufnahmen WHERE konto=? AND zeit>?',
                                    (konto, t - TD_TAG_DAUER)).fetchone()
        if anzahl >= TD_TAG_MAX:
            raise self.F(429, 'Tageslimit für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        if bytes_ >= self.tages_bytes(db, konto, t):
            raise self.F(429, 'Tagesmenge für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        belegt = db.execute('SELECT bytes FROM td_summe WHERE id=1').fetchone()   # Gesamtgrenze und Plattenplatz: voll heißt kein Bild mehr, also nichts dekodieren
        if (belegt[0] if belegt else 0) >= TD_PLATZ_MAX or self.freier_platz() < TD_FREI_MIN:
            raise self.F(507, 'Speicher für Trainingsdaten voll, bitte Admin informieren.')

    def aufnehmen_frei(self, h, db, ich):
        F = self.F
        b = h.body_objekt()
        spiel, spieler, wurf_nr, korrigiert = b.get('spiel'), b.get('spieler'), b.get('wurf_nr'), b.get('korrigiert')
        if not isinstance(spiel, str) or not SPIEL_RE.fullmatch(spiel):
            raise F(400, 'Feld spiel ungültig.')
        if not isinstance(spieler, str) or len(spieler) > 64:
            raise F(400, 'Feld spieler ungültig.')
        if isinstance(wurf_nr, bool) or not isinstance(wurf_nr, int) or not 1 <= wurf_nr <= 3:
            raise F(400, 'Feld wurf_nr ungültig (1 bis 3).')
        if not isinstance(korrigiert, bool) and korrigiert not in (0, 1):
            raise F(400, 'Feld korrigiert ungültig.')
        bm = self.wuerfe_pruefen(b.get('bm'), 'bm')
        final = self.wuerfe_pruefen(b.get('final'), 'final')
        # Freigabe des Werfers vor dem Dekodieren der Bilder (die Einwilligung des Uploaders ist schon geprüft)
        if spieler != ich['name'] and not (self.app.gast.freigegeben(db, ich['name'], spieler) and self.hat_einwilligung(db, spieler)):
            raise F(403, 'Für diesen Spieler sind keine Trainingsdaten erlaubt.')
        bilder = self.bilder_pruefen(b.get('bilder'), ich['name'])
        gesamt = sum(len(x) for x in bilder)
        db.execute('BEGIN IMMEDIATE')
        t = self.jetzt()
        # Beide Summen je Konto laufen über den Index (konto, zeit, bytes), ohne die Tabelle zu lesen (höchstens TD_TAG_MAX Einträge);
        # die Gesamtbelegung steht im Zähler td_summe (eine Zeile), nie als SUM über alle Aufnahmen unter der Schreibsperre.
        if db.execute('SELECT COUNT(*) FROM td_aufnahmen WHERE konto=? AND zeit>?', (ich['name'], t - TD_TAG_DAUER)).fetchone()[0] >= TD_TAG_MAX:
            db.execute('ROLLBACK')
            raise F(429, 'Tageslimit für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        if db.execute('SELECT COALESCE(SUM(bytes), 0) FROM td_aufnahmen WHERE konto=? AND zeit>?',
                      (ich['name'], t - TD_TAG_DAUER)).fetchone()[0] + gesamt > self.tages_bytes(db, ich['name'], t):
            db.execute('ROLLBACK')
            raise F(429, 'Tagesmenge für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        belegt = db.execute('SELECT bytes FROM td_summe WHERE id=1').fetchone()
        if ((belegt[0] if belegt else 0) + gesamt) > TD_PLATZ_MAX or self.freier_platz() - gesamt < TD_FREI_MIN:
            db.execute('ROLLBACK')
            raise F(507, 'Speicher für Trainingsdaten voll, bitte Admin informieren.')
        id_ = db.execute('INSERT INTO td_aufnahmen(konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes) VALUES(?,?,?,?,?,?,?,?,?)',
                         (ich['name'], spieler, t, spiel, wurf_nr, bm, final, int(korrigiert), gesamt)).lastrowid
        db.execute('UPDATE td_summe SET bytes=bytes+? WHERE id=1', (gesamt,))
        basis = self.ordner()
        try:
            for kamera, daten in enumerate(bilder, 1):
                self.datei_schreiben(os.path.join(basis, self.rel_pfad(t, id_, kamera)), daten)
            db.execute('COMMIT')
        except Exception:
            db.execute('ROLLBACK')
            self.dateien_entfernen([{'id': id_, 'zeit': t}])
            raise
        h.protokoll(f"trainingsdaten aufnahme id={id_} bilder={len(bilder)} bytes={gesamt}")   # nie Bildinhalt oder Spielername
        return 201, {'id': id_}, None

    # ----- Export (Kommandozeile, nur Admin auf dem Server) -----
    def exportiere(self, db, ziel):
        """Schreibt <ziel>/labels.jsonl und kopiert die Bilder nach <ziel>/bilder/ (Dateien 0640). Spieler erscheinen nur als laufende Nummer
        (Pseudonym); Konto, Uploader und Anzeigenamen werden nicht ausgegeben, `zeit` nur als Tag (UTC), `spiel` gar nicht. Gibt die Zahl der Aufnahmen zurück."""
        os.makedirs(os.path.join(ziel, 'bilder'), mode=TD_ORDNER_RECHTE, exist_ok=True)
        basis, nummern, n = self.ordner(), {}, 0
        fd = os.open(os.path.join(ziel, 'labels.jsonl'), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, TD_DATEI_RECHTE)
        os.chmod(fd, TD_DATEI_RECHTE)
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            # Nur Werfer mit gültiger Einwilligung: Wer widerruft, ohne zu löschen, darf nicht mehr ins Training.
            for z in db.execute('SELECT a.* FROM td_aufnahmen a JOIN td_einwilligung e ON e.konto = a.spieler AND e.fassung = ? '
                                'ORDER BY a.id', (TD_FASSUNG,)):
                bilder = []
                for kamera in range(1, TD_BILDER_MAX + 1):
                    quelle = os.path.join(basis, self.rel_pfad(z['zeit'], z['id'], kamera))
                    if os.path.isfile(quelle):
                        name = f"{z['id']}_cam{kamera}.jpg"
                        kopie = os.path.join(ziel, 'bilder', name)
                        shutil.copyfile(quelle, kopie)
                        os.chmod(kopie, TD_DATEI_RECHTE)
                        bilder.append('bilder/' + name)
                nr = nummern.setdefault(z['spieler'], len(nummern) + 1)
                f.write(json.dumps({'id': z['id'], 'zeit': self.datum(z['zeit']), 'spieler': nr, 'wurf_nr': z['wurf_nr'],
                                    'bm': json.loads(z['bm']), 'final': json.loads(z['final']), 'korrigiert': bool(z['korrigiert']),
                                    'bilder': bilder}, ensure_ascii=False) + '\n')
                n += 1
        return n
