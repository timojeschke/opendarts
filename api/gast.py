# SPDX-License-Identifier: AGPL-3.0-or-later
"""Mitspieler mit Konto (QR) für die Darts-API. Nur Standardbibliothek.

Der Gastgeber (Konto am Board-Gerät) erzeugt einen kurzlebigen 9-stelligen Code, der als QR-Code erscheint. Der Gast scannt ihn mit
seinem eigenen Handy und nimmt in seiner eigenen Anmeldung an. Daraus entsteht eine Freigabe (12 h): Solange sie gilt, darf der
Gastgeber Spiele mit dem Konto des Gastes speichern (spiel_speichern in darts_api.py) und sieht ihn in GET /api/konten.
Nach Ablauf kann kein neues Spiel mehr mit ihm starten (GET /api/konten), ein laufendes Spiel speichert der Server aber noch
GAST_KULANZ lang fürs Gastkonto, sofern es vor Ablauf begann und die Freigabe nicht beendet wurde (BEENDEN löscht die Zeile sofort).

Eingebunden in darts_api.py über App.gast = Gast(app, Fehler, jetzt) und
Handler.verteile → app.gast.verteile(handler, db, ich, methode, pfad, q). Alle Zeiten in der DB sind Millisekunden (wie überall).
"""
import hashlib
import hmac
import math
import re
import secrets

GAST_CODE_DAUER = 180 * 1000          # Code gilt höchstens 3 Minuten, einmal annehmbar
GAST_CODE_LESBAR = 10 * 60 * 1000     # Der Gastgeber sieht den Gast noch so lange nach der Annahme (GET /code)
GAST_FREIGABE_DAUER = 12 * 3600 * 1000
GAST_KULANZ = 3 * 3600 * 1000         # Läuft die Freigabe mitten im Spiel ab, speichert der Server das Spiel noch so lange fürs Gastkonto
GAST_STELLEN = 9                      # 10^9 mögliche Codes, Anzeige in Dreiergruppen
GAST_IP_FENSTER = 15 * 60             # Annehmen je IP: höchstens GAST_IP_MAX je Fenster
GAST_IP_MAX = 10
GAST_ERZEUGEN_MAX = 20                # neue Codes je Konto und 15 Minuten
# Globales Budget nur für FEHLversuche (richtige Annahmen verbrauchen nichts). Ein Code lebt 3 Minuten; in dieser Zeit passen
# höchstens 3 * 600 = 1800 Fehlversuche ins Budget: Ratechance für einen bestimmten offenen Code höchstens 1800 / 10^9 = 1,8 * 10^-6.
GAST_FEHL_FENSTER = 60
GAST_FEHL_MAX = 600
GAST_FEHL_SCHLUESSEL = 'gpf:*'
NAME_RE = re.compile(r'[a-z0-9][a-z0-9._-]{1,31}')


class Gast:
    def __init__(self, app, fehler, jetzt):
        self.app, self.F, self.jetzt = app, fehler, jetzt
        self.pfeffer = b''

    # ----- Datenbank -----
    def migriere(self, db):
        db.executescript('''
        CREATE TABLE IF NOT EXISTS gastcodes(gastgeber TEXT PRIMARY KEY REFERENCES konten(name) ON DELETE CASCADE,
          code_hash TEXT NOT NULL UNIQUE, laeuft_ab INTEGER NOT NULL,
          gast TEXT REFERENCES konten(name) ON DELETE CASCADE, angenommen INTEGER);
        CREATE TABLE IF NOT EXISTS gastfreigaben(gastgeber TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
          gast TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE, bis INTEGER NOT NULL, PRIMARY KEY(gastgeber, gast));''')
        db.execute("INSERT OR IGNORE INTO meta VALUES('gast_pfeffer', ?)", (secrets.token_hex(32),))
        self.pfeffer = bytes.fromhex(db.execute("SELECT wert FROM meta WHERE schluessel='gast_pfeffer'").fetchone()['wert'])

    def gast_hash(self, code):
        """HMAC-SHA256 des Codes mit dem Gast-Pfeffer: in der DB steht nie der Code selbst."""
        return hmac.new(self.pfeffer, code.encode(), hashlib.sha256).hexdigest()

    # ----- Hilfen für darts_api.py -----
    def freigegeben(self, db, gastgeber, gast, start=None):
        """Darf der Gastgeber ein Spiel mit dem Konto des Gastes speichern? Ja, solange die Freigabezeile existiert und höchstens
        GAST_KULANZ nach `bis` vergangen ist (ein Spiel läuft über den Ablauf hinaus weiter). Mit `start` (Spielstart in ms) zusätzlich:
        Das Spiel muss vor `bis` begonnen haben. Beenden löscht die Zeile, dann gilt nichts mehr."""
        z = db.execute('SELECT f.bis FROM gastfreigaben f JOIN konten k ON k.name=f.gast WHERE f.gastgeber=? AND f.gast=? AND f.bis>? AND k.aktiv=1',
                       (gastgeber, gast, self.jetzt() - GAST_KULANZ)).fetchone()
        return z is not None and (start is None or start < z['bis'])

    def gaeste(self, db, gastgeber):
        """Konten (name, anzeigename), die dem Gastgeber gerade eine aktive Freigabe haben."""
        return db.execute('''SELECT k.name, k.anzeigename FROM gastfreigaben f JOIN konten k ON k.name=f.gast
                             WHERE f.gastgeber=? AND f.bis>? AND k.aktiv=1 ORDER BY k.anzeigename''', (gastgeber, self.jetzt())).fetchall()

    def widerrufen(self, db, name):
        """Löscht alle Freigaben (als Gast und als Gastgeber) und offenen Gast-Codes eines Kontos. Aufrufer: Passwortwechsel, Reset,
        Deaktivieren, Sitzungen beenden. Eine Freigabe darf diese Ereignisse nicht überleben: Sonst schriebe ein fremdes Gerät oder ein
        Angreifer mit altem Zugang weiter in fremde Statistik. Nicht beim normalen Abmelden (dort bleiben bestehende Freigaben)."""
        db.execute('DELETE FROM gastfreigaben WHERE gast=? OR gastgeber=?', (name, name))
        db.execute('DELETE FROM gastcodes WHERE gastgeber=? OR gast=?', (name, name))

    # ----- Verteilung -----
    def verteile(self, h, db, ich, methode, pfad, q):
        F = self.F
        if pfad == '/code':
            if methode == 'POST':
                return self.code_erzeugen(h, db, ich)
            if methode == 'GET':
                return self.code_status(db, ich)
            raise F(405, 'Methode nicht erlaubt.')
        if pfad == '/annehmen':
            if methode != 'POST':
                raise F(405, 'Methode nicht erlaubt.')
            h.nur_login(ich)
            return self.annehmen(h, db, ich)
        if pfad == '/freigaben':
            if methode != 'GET':
                raise F(405, 'Methode nicht erlaubt.')
            return self.freigaben(db, ich)
        m = re.fullmatch(r'/freigaben/([^/]+)', pfad)
        if m:
            if methode != 'DELETE':
                raise F(405, 'Methode nicht erlaubt.')
            return self.beenden(db, ich, m.group(1))
        raise F(404, 'Nicht gefunden.')

    # ----- Gastgeber -----
    def code_erzeugen(self, h, db, ich):
        """Neuer 9-stelliger Code für den Gastgeber. Ein neuer Code macht den alten ungültig (höchstens ein Code je Gastgeber)."""
        F = self.F
        if not self.app.limits.erlaubt('gc:' + ich['name'], GAST_IP_FENSTER, GAST_ERZEUGEN_MAX):
            raise F(429, 'Zu viele neue Codes, bitte etwas warten.', {'Retry-After': '300'})
        self.app.speicher_pruefen(db)
        db.execute('BEGIN IMMEDIATE')
        t = self.jetzt()
        # Eigenen alten Code sowie abgelaufene und nicht mehr lesbare Codes entfernen
        db.execute('DELETE FROM gastcodes WHERE gastgeber=? OR (gast IS NULL AND laeuft_ab<=?) OR (gast IS NOT NULL AND angenommen<=?)',
                   (ich['name'], t, t - GAST_CODE_LESBAR))
        for _ in range(50):
            code = f'{secrets.randbelow(10 ** GAST_STELLEN):0{GAST_STELLEN}d}'
            hash_ = self.gast_hash(code)
            if not db.execute('SELECT 1 FROM gastcodes WHERE code_hash=?', (hash_,)).fetchone():   # eindeutig unter allen gespeicherten Codes
                db.execute('INSERT INTO gastcodes(gastgeber, code_hash, laeuft_ab) VALUES(?,?,?)', (ich['name'], hash_, t + GAST_CODE_DAUER))
                db.execute('COMMIT')
                h.protokoll(f"gastcode erzeugt konto={ich['name']}")
                return 200, {'code': code, 'gueltig_s': GAST_CODE_DAUER // 1000}, None
        db.execute('ROLLBACK')
        raise F(500, 'Kein freier Code gefunden.')

    def code_status(self, db, ich):
        """Offen: {gast: null, gueltig_s: Rest}. Angenommen: {gast: {name, anzeigename}, gueltig_s: 0}, lesbar bis 10 Minuten danach."""
        t = self.jetzt()
        z = db.execute('''SELECT c.laeuft_ab, c.angenommen, g.name AS gast_name, g.anzeigename AS gast_anzeige
                          FROM gastcodes c LEFT JOIN konten g ON g.name=c.gast WHERE c.gastgeber=?''', (ich['name'],)).fetchone()
        if z and z['gast_name'] is None and z['laeuft_ab'] > t:
            return 200, {'gast': None, 'gueltig_s': max(1, math.ceil((z['laeuft_ab'] - t) / 1000))}, None
        if z and z['gast_name'] is not None and z['angenommen'] + GAST_CODE_LESBAR > t:
            return 200, {'gast': {'name': z['gast_name'], 'anzeigename': z['gast_anzeige']}, 'gueltig_s': 0}, None
        raise self.F(404, 'Kein offener Code.')

    # ----- Gast -----
    def annehmen(self, h, db, ich):
        """Code annehmen (nur Login-Sitzung des Gastes). Schutz wie beim Koppeln: globales Budget nur für Fehlversuche (greift es,
        zählt auch das IP-Limit nicht mit), Limit je IP, Annahme atomar (BEGIN IMMEDIATE und UPDATE … WHERE gast IS NULL mit rowcount)."""
        F = self.F
        if self.app.limits_global.voll(GAST_FEHL_SCHLUESSEL, GAST_FEHL_FENSTER, GAST_FEHL_MAX):
            raise F(429, 'Gerade zu viele Versuche, bitte kurz warten.', {'Retry-After': str(GAST_FEHL_FENSTER)})
        if not self.app.limits.erlaubt('gp:' + h.ip(), GAST_IP_FENSTER, GAST_IP_MAX):
            raise F(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': str(GAST_IP_FENSTER)})
        roh = h.body_objekt().get('code')
        code = re.sub(r'[\s-]+', '', roh) if isinstance(roh, str) and len(roh) <= 30 else ''   # Leerzeichen und Bindestriche stören nicht
        if not re.fullmatch(r'[0-9]{%d}' % GAST_STELLEN, code):
            raise F(400, f'Bitte den {GAST_STELLEN}-stelligen Code eingeben.')
        hash_ = self.gast_hash(code)
        self.app.speicher_pruefen(db)
        db.execute('BEGIN IMMEDIATE')
        t = self.jetzt()
        z = db.execute('''SELECT c.gastgeber, k.anzeigename FROM gastcodes c JOIN konten k ON k.name=c.gastgeber
                          WHERE c.code_hash=? AND c.gast IS NULL AND c.laeuft_ab>? AND k.aktiv=1''', (hash_, t)).fetchone()
        if z and z['gastgeber'] == ich['name']:
            db.execute('COMMIT')
            raise F(400, 'Das ist dein eigener Code.')
        if z and db.execute('UPDATE gastcodes SET gast=?, angenommen=? WHERE code_hash=? AND gast IS NULL AND laeuft_ab>?',
                            (ich['name'], t, hash_, t)).rowcount == 1:
            bis = t + GAST_FREIGABE_DAUER
            db.execute('DELETE FROM gastfreigaben WHERE bis<=?', (t - GAST_KULANZ,))   # Zeilen in der Kulanz bleiben: Laufende Spiele anderer Gastgeber brauchen sie noch
            db.execute('INSERT OR REPLACE INTO gastfreigaben(gastgeber, gast, bis) VALUES(?,?,?)', (z['gastgeber'], ich['name'], bis))
            db.execute('COMMIT')
            h.protokoll(f"gast angenommen gastgeber={z['gastgeber']} gast={ich['name']} ip={h.ip()}")
            return 200, {'gastgeber': {'name': z['gastgeber'], 'anzeigename': z['anzeigename']}, 'bis': bis}, None
        db.execute('COMMIT')
        self.app.limits_global.erlaubt(GAST_FEHL_SCHLUESSEL, GAST_FEHL_FENSTER, GAST_FEHL_MAX)   # nur Fehlversuche verbrauchen das globale Budget
        h.protokoll(f'gast fehl ip={h.ip()}')
        raise F(401, 'Code falsch oder abgelaufen.')

    def freigaben(self, db, ich):
        """Auch Freigaben in der Kulanz: Der Gast soll sie sehen und beenden können, solange der Gastgeber noch speichern darf."""
        rows = db.execute('''SELECT f.gastgeber, k.anzeigename, f.bis FROM gastfreigaben f JOIN konten k ON k.name=f.gastgeber
                             WHERE f.gast=? AND f.bis>? AND k.aktiv=1 ORDER BY f.bis DESC''', (ich['name'], self.jetzt() - GAST_KULANZ)).fetchall()
        return 200, {'freigaben': [{'gastgeber': r['gastgeber'], 'anzeigename': r['anzeigename'], 'bis': r['bis']} for r in rows]}, None

    def beenden(self, db, ich, gastgeber):
        """Beendet die Freigabe sofort. Gibt es keine, ist das Ergebnis dasselbe (204)."""
        if NAME_RE.fullmatch(gastgeber):
            db.execute('DELETE FROM gastfreigaben WHERE gastgeber=? AND gast=?', (gastgeber, ich['name']))
        return 204, None, None
