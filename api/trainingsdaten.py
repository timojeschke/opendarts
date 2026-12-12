# SPDX-License-Identifier: AGPL-3.0-or-later
"""Trainingsdaten spenden für die Darts-API: Kamerabilder vom Board (bis zu 3 JPEG) mit dem Wurf-Ergebnis. Nur Standardbibliothek.

Zweck: später eine eigene Dart-Erkennung trainieren. Es gibt nur Daten mit ausdrücklicher Einwilligung je Konto (td_einwilligung,
an eine Textfassung gebunden: TD_FASSUNG). Hochladen darf das Konto am Board (Uploader) für sich selbst oder für einen Gast mit aktiver
Freigabe (gast.py), sofern auch der Werfer eingewilligt hat. Bilder liegen als Dateien im Ordner DARTS_TD_DIR (Standard: neben der DB), nie
in SQLite; in der Tabelle td_aufnahmen stehen nur Etiketten. Pfade entstehen nur aus Server-Werten (Datum, id, Kameranummer).
Widerruf der Einwilligung und Löschen der eigenen Aufnahmen sind getrennte Schritte (DELETE /ich/trainingsdaten).

Eingebunden in darts_api.py über App.trainingsdaten = Trainingsdaten(app, Fehler, jetzt, wurf_form_ok) und
Handler.verteile → app.trainingsdaten.verteile(handler, db, ich, methode, pfad, q). Alle Zeiten in der DB sind Millisekunden.
Export für das Training: `darts_api.py trainingsdaten-export <zielordner>` (ohne Konto- und Spielernamen).
"""
import base64
import binascii
import datetime
import json
import os
import re
import shutil
import threading

TD_PFAD = '/trainingsdaten'
TD_FASSUNG = 1                        # Version des Einwilligungstextes; eine neue Fassung braucht eine neue Zustimmung
TD_BILD_MAX = 1536 * 1024             # je Bild (decodiert) höchstens 1,5 MB
TD_BILDER_MAX = 3                     # Kameras am Board
TD_MAX_BODY = 6 * 1024 * 1024 + 16 * 1024   # nur für POST /trainingsdaten: 3 Bilder als Base64 (3 * 2 MB) plus JSON-Rahmen
TD_TAG_MAX = 3000                     # Aufnahmen je Uploader in rollierenden 24 h
TD_TAG_DAUER = 24 * 3600 * 1000
TD_PLATZ_MAX = 20 * 1024 ** 3         # Summe aller Bilder; darüber 507
TD_TAG_BYTES = 500 * 1024 ** 2        # Bildbytes je Uploader in rollierenden 24 h; darüber 429
TD_GLEICHZEITIG = 3                   # gleichzeitige Uploads insgesamt (Speicher: je bis zu 6 MB Body); weitere bekommen 503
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

    # ----- Datenbank und Dateien -----
    def migriere(self, db):
        db.executescript('''
        CREATE TABLE IF NOT EXISTS td_einwilligung(konto TEXT PRIMARY KEY REFERENCES konten(name) ON DELETE CASCADE,
          seit INTEGER NOT NULL, fassung INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS td_aufnahmen(id INTEGER PRIMARY KEY, konto TEXT NOT NULL, spieler TEXT NOT NULL, zeit INTEGER NOT NULL,
          spiel TEXT NOT NULL, wurf_nr INTEGER NOT NULL, bm TEXT NOT NULL, final TEXT NOT NULL, korrigiert INTEGER NOT NULL, bytes INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS td_aufnahmen_konto_zeit ON td_aufnahmen(konto, zeit);
        CREATE INDEX IF NOT EXISTS td_aufnahmen_spieler ON td_aufnahmen(spieler);''')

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
        """Entfernt die Zeilen der Aufnahmen des Kontos (Werfer oder Uploader) und gibt (id, zeit) zurück; die Dateien bleiben."""
        zeilen = db.execute('SELECT id, zeit FROM td_aufnahmen WHERE spieler=? OR konto=?', (name, name)).fetchall()
        db.execute('DELETE FROM td_aufnahmen WHERE spieler=? OR konto=?', (name, name))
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

    def bilder_pruefen(self, liste):
        """Base64-Bilder dekodieren und als JPEG prüfen (Anfang FF D8 FF, Ende FF D9, höchstens TD_BILD_MAX). Gibt die Rohdaten zurück."""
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
        return roh

    def aufnehmen(self, h, db, ich):
        """Vor dem Lesen des Bodys (bis 6 MB): Einwilligung, Rate-Limit, freier Upload-Platz. Die Verbindung gilt nur für diese Anfrage
        (HTTP/1.0), ungelesene Body-Bytes werden daher mit dem Schließen verworfen."""
        F = self.F
        if not self.hat_einwilligung(db, ich['name']):
            raise F(403, 'Keine Einwilligung für Trainingsdaten.')
        if not self.app.limits.erlaubt('td:' + ich['name'], 60, TD_PRO_MINUTE):
            raise F(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
        if not self.plaetze.acquire(blocking=False):
            raise F(503, 'Gerade zu viele Uploads, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
        try:
            return self.aufnehmen_frei(h, db, ich)
        finally:
            self.plaetze.release()

    def freier_platz(self):
        """Freie Bytes auf dem Datenträger des Ablageordners (der Ordner selbst kann noch fehlen: nächster vorhandener Elternordner)."""
        pfad = os.path.abspath(self.ordner())
        while not os.path.isdir(pfad) and os.path.dirname(pfad) != pfad:
            pfad = os.path.dirname(pfad)
        return shutil.disk_usage(pfad).free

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
        bilder = self.bilder_pruefen(b.get('bilder'))
        gesamt = sum(len(x) for x in bilder)
        db.execute('BEGIN IMMEDIATE')
        t = self.jetzt()
        if db.execute('SELECT COUNT(*) FROM td_aufnahmen WHERE konto=? AND zeit>?', (ich['name'], t - TD_TAG_DAUER)).fetchone()[0] >= TD_TAG_MAX:
            db.execute('ROLLBACK')
            raise F(429, 'Tageslimit für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        if db.execute('SELECT COALESCE(SUM(bytes), 0) FROM td_aufnahmen WHERE konto=? AND zeit>?',
                      (ich['name'], t - TD_TAG_DAUER)).fetchone()[0] + gesamt > TD_TAG_BYTES:
            db.execute('ROLLBACK')
            raise F(429, 'Tagesmenge für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        if (db.execute('SELECT COALESCE(SUM(bytes), 0) FROM td_aufnahmen').fetchone()[0] + gesamt) > TD_PLATZ_MAX \
                or self.freier_platz() - gesamt < TD_FREI_MIN:
            db.execute('ROLLBACK')
            raise F(507, 'Speicher für Trainingsdaten voll, bitte Admin informieren.')
        id_ = db.execute('INSERT INTO td_aufnahmen(konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes) VALUES(?,?,?,?,?,?,?,?,?)',
                         (ich['name'], spieler, t, spiel, wurf_nr, bm, final, int(korrigiert), gesamt)).lastrowid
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
