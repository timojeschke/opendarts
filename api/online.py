# SPDX-License-Identifier: AGPL-3.0-or-later
"""Online-Matches (Version 1: X01) für die Darts-API. Nur Standardbibliothek.

Zwei Konten spielen an zwei PCs gegeneinander. Der Server ist die Quelle der Wahrheit:
jede Aufnahme wird hier nach X01-Regeln nachgerechnet (Double/Master/Single-Out, Double-In,
Legs/Sets, Anwurf wechselt jedes Leg). Ereignisse (Einladung, Start, Dart live, Aufnahme,
Korrektur, Ende) holen die Clients per Long-Poll (GET …/ereignisse?seit=n, höchstens 25 s).

Eingebunden in darts_api.py über App.online = Online(app, Fehler, jetzt) und
Handler.verteile → app.online.verteile(handler, db, ich, methode, pfad, q).
"""
import json
import math
import re
import secrets
import threading
import time

import profil  # Freundschaften: Einladungen gehen nur an Freunde

EINLADUNG_MS = 10 * 60 * 1000          # Einladung läuft nach 10 Minuten ab
INAKTIV_MS = 30 * 60 * 1000            # laufendes Match ohne Aktivität: abgebrochen
POLL_MAX_S = 25                         # Long-Poll höchstens 25 s
POLLS_JE_KONTO = 4                      # gleichzeitige Long-Polls je Konto
OFFENE_EINLADUNGEN = 5                  # gleichzeitig offene eigene Einladungen
ONLINE_MATCHES_MAX = 3                  # laufende Matches (von oder an) plus eigene frische ausgehende Einladungen je Konto; eingehende Einladungen zählen nicht
SCHREIB_PRO_MINUTE = 240                # Würfe/Aufnahmen je Konto und Minute
EINLADEN_PRO_MINUTE = 10
AUFNAHMEN_JE_LEG = 60                   # Schutzgrenze je Leg (Speicher/Endlos-Matches), keine Spielregel
MIN_AUFNAHMEN = 1000                    # Untergrenze der Aufnahmen je Match
SEIT_MAX = 2 ** 31                      # größte erlaubte Ereignisnummer im Long-Poll
AUFRAEUMEN_MS = 60 * 1000               # globales Aufräumen höchstens einmal je Minute
EREIGNIS_BEHALT_MS = 24 * 3600 * 1000   # Ereignisse beendeter Matches: 24 h nach Ende
MATCH_BEHALT_MS = 30 * 24 * 3600 * 1000  # beendete Matches: 30 Tage (die Statistik hängt an „spiele“, nicht hieran)
STARTWERTE = (170, 301, 501, 701, 1001)
OUTS = ('double', 'master', 'single')
INS = ('straight', 'double')
ID_RE = re.compile(r'^[a-f0-9]{32}$')
NAME_RE = re.compile(r'^[a-z0-9][a-z0-9._-]{1,31}$')
OFFEN = ('eingeladen',)
LAUFEND = ('laeuft',)
ENDSTATUS = ('beendet', 'aufgegeben', 'abgebrochen', 'abgelehnt', 'abgelaufen', 'zurueckgezogen')
BRETT = (20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5)   # Segmente im Uhrzeigersinn ab oben


def _int(v, lo, hi):
    return isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi


def _zahl(v, lo, hi):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and lo <= v <= hi


# ---------- X01-Regeln (gleich wie x01.html) ----------
def wert(d):
    return 50 if d['n'] == 25 and d['m'] == 2 else d['n'] * d['m']


def kann_beenden(d, out):
    if d['n'] == 0:
        return False
    if out == 'single':
        return True
    if out == 'master':
        return d['m'] in (2, 3)
    return d['m'] == 2


def min_finish(out):
    return 1 if out == 'single' else 2


def aufnahme_werten(rest, drin, darts, out, inn):
    """Rechnet eine Aufnahme. Rückgabe dict(summe, rest, drin, bust, check). Darts nach Bust/Check sind ungültig."""
    r, d = rest, drin
    for i, f in enumerate(darts):
        v = wert(f)
        if not d:
            if f['m'] == 2:
                d = True
            else:
                v = 0
        if v == 0:
            continue
        neu = r - v
        letzter = i == len(darts) - 1
        if neu < 0 or (neu == 0 and not kann_beenden(f, out)) or 0 < neu < min_finish(out):
            if not letzter:
                raise ValueError('Darts nach einem Bust')
            return {'summe': 0, 'rest': rest, 'drin': drin, 'bust': True, 'check': False}
        if neu == 0:
            if not letzter:
                raise ValueError('Darts nach dem Check')
            return {'summe': rest, 'rest': 0, 'drin': d, 'bust': False, 'check': True}
        r = neu
    return {'summe': rest - r, 'rest': r, 'drin': d, 'bust': False, 'check': False}


def neuer_stand(e, anwurf):
    s = e['start']
    return {'rest': [s, s], 'drin': [e['inn'] != 'double'] * 2, 'legs': [0, 0], 'sets': [0, 0], 'legs_gesamt': [0, 0],
            'leg': 1, 'starter': anwurf, 'dran': anwurf, 'ende': False, 'sieger': None}


def nachrechnen(e, anwurf, aufnahmen):
    """Spielt alle Aufnahmen nach. Wirft ValueError bei ungültiger Folge. Rückgabe (stand, ergebnisse)."""
    st, erg = neuer_stand(e, anwurf), []
    for a in aufnahmen:
        if st['ende']:
            raise ValueError('Match ist beendet')
        p = a['spieler']
        if p != st['dran']:
            raise ValueError('Nicht am Zug')
        r = aufnahme_werten(st['rest'][p], st['drin'][p], a['darts'], e['out'], e['inn'])
        erg.append(dict(r, spieler=p, leg=st['leg'], rest_vor=st['rest'][p], drin_vor=st['drin'][p]))
        if r['check']:
            st['legs'][p] += 1
            st['legs_gesamt'][p] += 1
            fertig = False
            if e['sets']:
                if st['legs'][p] >= e['legs']:
                    st['sets'][p] += 1
                    st['legs'] = [0, 0]
                    fertig = st['sets'][p] >= e['sets']
            else:
                fertig = st['legs'][p] >= e['legs']
            if fertig:
                st['ende'], st['sieger'], st['rest'][p] = True, p, 0
                continue
            st['leg'] += 1
            st['starter'] = 1 - st['starter']
            st['dran'] = st['starter']
            st['rest'] = [e['start'], e['start']]
            st['drin'] = [e['inn'] != 'double'] * 2
        else:
            st['rest'][p], st['drin'][p] = (st['rest'][p], st['drin'][p]) if r['bust'] else (r['rest'], r['drin'])
            st['dran'] = 1 - p
    return st, erg


def pruefe_einstellungen(v):
    if not isinstance(v, dict):
        raise ValueError
    e = {'start': v.get('start', 501), 'out': v.get('out', 'double'), 'inn': v.get('inn', 'straight'),
         'legs': v.get('legs', 3), 'sets': v.get('sets', 0)}
    if not _int(e['start'], 1, 10 ** 4) or e['start'] not in STARTWERTE or e['out'] not in OUTS or e['inn'] not in INS \
            or not _int(e['legs'], 1, 9) or not _int(e['sets'], 0, 9):
        raise ValueError
    return e


def max_aufnahmen(e):
    """Aufnahmen je Match, danach wird es abgebrochen: aus den Einstellungen abgeleitet, damit lange Matches nicht scheitern."""
    legs = 2 * e['legs'] - 1
    if e['sets']:
        legs *= 2 * e['sets'] - 1
    return max(MIN_AUFNAHMEN, legs * AUFNAHMEN_JE_LEG)


def pruefe_dart(f):
    if not isinstance(f, dict):
        raise ValueError
    n, m, x, y = f.get('n'), f.get('m'), f.get('x'), f.get('y')
    if not (_int(n, 0, 25) and (n <= 20 or n == 25) and _int(m, 0, 3) and (n == 0) == (m == 0) and not (n == 25 and m == 3)):
        raise ValueError
    if (x is not None and not _zahl(x, -250, 250)) or (y is not None and not _zahl(y, -250, 250)):
        raise ValueError
    return {'n': n, 'm': m, 'x': None if x is None else round(float(x), 1), 'y': None if y is None else round(float(y), 1)}


def pruefe_darts(v):
    if not isinstance(v, list) or not 1 <= len(v) <= 3:
        raise ValueError
    return [pruefe_dart(f) for f in v]


def pruefe_vollstaendig(darts, r):
    """Eine Aufnahme hat genau 3 Darts, außer sie endet mit Bust oder Check-out."""
    if len(darts) != 3 and not (r['bust'] or r['check']):
        raise ValueError('Eine Aufnahme hat genau 3 Darts, außer bei Bust oder Check-out')


# ---------- Statistik-Datensatz (gleiches Format wie die X01-Meldung des Clients, siehe konto.js melde) ----------
def abstand_zum_doppel(x, y, n):
    """Abstand eines Wurfs zum Ziel-Doppel in mm (Brett wie x01.html: 20 oben, Doppelring 162–170 mm, Bull-Doppel 6,35 mm)."""
    if x is None or y is None:
        return None
    r = math.hypot(x, y)
    if n == 25:
        return max(0.0, r - 6.35)
    mitte = BRETT.index(n) * 18
    grad = (math.degrees(math.atan2(y, x)) + 90) % 360
    if abs((grad - mitte + 540) % 360 - 180) <= 9:
        return max(0.0, 162 - r, r - 170)
    beste = math.inf
    for kante in (mitte - 9, mitte + 9):
        w = math.radians(kante - 90)
        ux, uy = math.cos(w), math.sin(w)
        t = max(162, min(170, x * ux + y * uy))
        beste = min(beste, math.hypot(x - ux * t, y - uy * t))
    return beste


def dart_verlauf(rest, drin, darts, out):
    """Je Dart (Rest davor, ist es der Check-out-Dart). Rechnet wie aufnahme_werten, ohne zu prüfen."""
    r, d, aus = rest, drin, []
    for f in darts:
        v = wert(f)
        if not d:
            if f['m'] == 2:
                d = True
            else:
                v = 0
        aus.append((r, v != 0 and r - v == 0 and kann_beenden(f, out)))
        if v:
            r -= v
    return aus


def statistik_datensatz(mid, e, namen, konten, auf, erg, st, sieger, zeiten, start, ende):
    """Baut den Spiel-Datensatz (Format von pruefe_spiel) aus den geprüften Aufnahmen. Bots gibt es online nicht."""
    y = [{'darts': 0, 'punkte': 0, 'first9_punkte': 0, 'first9_darts': 0, 'doppel_darts': 0, 'doppel_treffer': 0,
          'hoechstes_finish': 0} for _ in range(2)]
    wuerfe, je_spieler, legaufn = [], ([], []), {}
    for i, (a, r) in enumerate(zip(auf, erg)):
        p, z = r['spieler'], zeiten.get(i, ende)
        n_darts = len(a['darts']) if r['check'] else 3   # Bust und Fehlwürfe zählen als volle Aufnahme (wie im Client)
        legaufn[(r['leg'], p)] = legaufn.get((r['leg'], p), 0) + 1
        y[p]['darts'] += n_darts
        y[p]['punkte'] += r['summe']
        if legaufn[(r['leg'], p)] <= 3:
            y[p]['first9_punkte'] += r['summe']
            y[p]['first9_darts'] += n_darts
        if r['check']:
            y[p]['hoechstes_finish'] = max(y[p]['hoechstes_finish'], r['summe'])
        je_spieler[p].append({'spieler': p, 'summe': r['summe'], 'darts': n_darts, 'bust': r['bust'], 'zeit': z})
        for f, (vor, check) in zip(a['darts'], dart_verlauf(r['rest_vor'], r['drin_vor'], a['darts'], e['out'])):
            w = {'nr': len(wuerfe), 'spieler': p, 'x': f['x'], 'y': f['y'], 'n': f['n'], 'm': f['m'], 'zeit': z,
                 'aufnahme': None, 'rest': vor, 'check': check, 'ziel_n': None, 'ziel_m': None, 'abstand_mm': None}
            if e['out'] != 'single' and (vor == 50 or (2 <= vor <= 40 and vor % 2 == 0)):   # direkt auf ein Doppel
                zn = 25 if vor == 50 else vor // 2
                treffer = f['n'] == zn and f['m'] == 2
                ab = 0.0 if treffer else abstand_zum_doppel(f['x'], f['y'], zn)
                w.update(ziel_n=zn, ziel_m=2, abstand_mm=None if ab is None else round(min(500.0, ab), 1))
                y[p]['doppel_darts'] += 1
                y[p]['doppel_treffer'] += int(treffer)
            wuerfe.append(w)
    aufnahmen = [dict(a, nr=k) for k, a in enumerate(je_spieler[0] + je_spieler[1])]
    spieler = []
    for p in (0, 1):
        erg_p = dict(y[p], legs_gewonnen=st['legs_gesamt'][p], sets_gewonnen=st['sets'][p], sieg=sieger == p)
        spieler.append({'name': namen[p][:40], 'konto': konten[p], 'bot': False, 'stufe': None, 'ergebnis': erg_p})
    einst = {k: e[k] for k in ('start', 'out', 'inn', 'legs', 'sets')}
    return {'id': mid, 'spiel': 'x01', 'modus': f"{e['start']} {e['out'].upper()}-OUT ONLINE", 'start': start, 'ende': ende,
            'einstellungen': einst, 'ergebnis': {}, 'spieler': spieler, 'wuerfe': wuerfe, 'aufnahmen': aufnahmen}


class Online:
    def __init__(self, app, fehler, jetzt):
        self.app, self.F, self.jetzt = app, fehler, jetzt
        self.cond = threading.Condition()
        self.polls, self.plock = {}, threading.Lock()
        self.letzter_lauf = 0

    # ----- Datenbank -----
    def migriere(self, db):
        db.executescript('''
        CREATE TABLE IF NOT EXISTS online_matches(id TEXT PRIMARY KEY, von TEXT NOT NULL, an TEXT NOT NULL,
          einstellungen TEXT NOT NULL, status TEXT NOT NULL, anwurf INTEGER NOT NULL DEFAULT 0,
          aufnahmen TEXT NOT NULL DEFAULT '[]', sieger INTEGER, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS online_an ON online_matches(an, status);
        CREATE INDEX IF NOT EXISTS online_von ON online_matches(von, status);
        CREATE INDEX IF NOT EXISTS online_status_erstellt ON online_matches(status, erstellt);
        CREATE INDEX IF NOT EXISTS online_status_geaendert ON online_matches(status, geaendert);
        CREATE TABLE IF NOT EXISTS online_ereignisse(match TEXT NOT NULL, nr INTEGER NOT NULL, konto TEXT, art TEXT NOT NULL,
          daten TEXT NOT NULL, zeit INTEGER NOT NULL, PRIMARY KEY(match, nr));''')

    def ereignis(self, db, mid, konto, art, daten):
        z = db.execute('SELECT COALESCE(MAX(nr), 0) AS n FROM online_ereignisse WHERE match=?', (mid,)).fetchone()
        nr = z['n'] + 1
        db.execute('INSERT INTO online_ereignisse VALUES(?,?,?,?,?,?)',
                   (mid, nr, konto, art, json.dumps(daten, ensure_ascii=False, separators=(',', ':')), self.jetzt()))
        return nr

    def wecken(self):
        with self.cond:
            self.cond.notify_all()

    def aufraeumen(self, db, mid=None):
        """Abgelaufene Einladungen und inaktive Matches schließen, alte Daten löschen.
        Ohne mid höchstens einmal je Minute für alle Matches; mit mid sofort nur für dieses eine Match (Primärschlüssel)."""
        t = self.jetzt()
        if mid is None:
            if t - self.letzter_lauf < AUFRAEUMEN_MS:
                return
            self.letzter_lauf = t
        nur, par = ('AND id=?', (mid,)) if mid else ('', ())
        alte = db.execute(f"SELECT id FROM online_matches WHERE status='eingeladen' AND erstellt<? {nur}",
                          (t - EINLADUNG_MS, *par)).fetchall()
        tote = db.execute(f"SELECT * FROM online_matches WHERE status='laeuft' AND geaendert<? {nur}",
                          (t - INAKTIV_MS, *par)).fetchall()
        if alte or tote:
            self._schliessen(db, t, alte, tote)
        if mid is None:
            self._loeschen(db, t)

    def _schliessen(self, db, t, alte, tote):
        db.execute('BEGIN IMMEDIATE')
        for r in alte:   # Bedingung im UPDATE wiederholen: zwischen SELECT und Sperre kann sich das Match geändert haben
            if db.execute("UPDATE online_matches SET status='abgelaufen', geaendert=? WHERE id=? AND status='eingeladen' AND erstellt<?",
                          (t, r['id'], t - EINLADUNG_MS)).rowcount:
                self.ereignis(db, r['id'], None, 'abgelaufen', {})
        for m in tote:
            if db.execute("UPDATE online_matches SET status='abgebrochen', geaendert=? WHERE id=? AND status='laeuft' AND geaendert<?",
                          (t, m['id'], t - INAKTIV_MS)).rowcount:
                self.ereignis(db, m['id'], None, 'abgebrochen', {'grund': 'inaktiv'})
                self.statistik_schreiben(db, m, json.loads(m['aufnahmen']), None, t)
        db.execute('COMMIT')
        self.wecken()

    def _loeschen(self, db, t):
        """Ereignisse beendeter Matches nach 24 h, die Matches selbst nach 30 Tagen löschen."""
        ende = ','.join('?' * len(ENDSTATUS))
        db.execute(f'DELETE FROM online_ereignisse WHERE match IN (SELECT id FROM online_matches WHERE status IN ({ende}) AND geaendert<?)',
                   (*ENDSTATUS, t - EREIGNIS_BEHALT_MS))
        db.execute(f'DELETE FROM online_matches WHERE status IN ({ende}) AND geaendert<?', (*ENDSTATUS, t - MATCH_BEHALT_MS))

    def statistik_schreiben(self, db, m, auf, sieger, t):
        """Schreibt den Statistik-Datensatz beider Konten aus den geprüften Aufnahmen (innerhalb der laufenden Transaktion).
        Die Spiel-ID ist die Match-ID; der Client meldet Online-Matches nicht selbst (die API weist sie ab)."""
        if not auf or db.execute('SELECT 1 FROM spiele WHERE id=?', (m['id'],)).fetchone():
            return
        e = json.loads(m['einstellungen'])
        st, erg = nachrechnen(e, m['anwurf'], auf)
        zeiten, start = {}, m['erstellt']
        for z in db.execute("SELECT art, daten, zeit FROM online_ereignisse WHERE match=? AND art IN ('start','aufnahme','korrektur') ORDER BY nr",
                            (m['id'],)):
            if z['art'] == 'start':
                start = z['zeit']
            else:
                zeiten[json.loads(z['daten'])['nr']] = z['zeit']
        konten = [m['von'], m['an']]
        s = statistik_datensatz(m['id'], e, [self.anzeigename(db, k) for k in konten], konten, auf, erg, st, sieger, zeiten,
                                start, max(start, t))
        self.app.spiel_einfuegen(db, s, 'online')

    def anzeigename(self, db, konto):
        z = db.execute('SELECT anzeigename FROM konten WHERE name=?', (konto,)).fetchone()
        return z['anzeigename'] if z else konto

    def laden(self, db, mid, ich):
        if not isinstance(mid, str) or not ID_RE.match(mid):
            raise self.F(404, 'Match nicht gefunden.')
        m = db.execute('SELECT * FROM online_matches WHERE id=?', (mid,)).fetchone()
        if not m:
            raise self.F(404, 'Match nicht gefunden.')
        if ich['name'] not in (m['von'], m['an']):   # auch Admins nur als Beteiligte: aufgeben/werfen brauchen den eigenen Spielerindex
            raise self.F(403, 'Nur Beteiligte.')
        return m

    def ansicht(self, db, m, ich):
        e, auf = json.loads(m['einstellungen']), json.loads(m['aufnahmen'])
        st, erg = nachrechnen(e, m['anwurf'], auf) if m['status'] != 'eingeladen' else (neuer_stand(e, 0), [])
        letzt = db.execute('SELECT COALESCE(MAX(nr), 0) AS n FROM online_ereignisse WHERE match=?', (m['id'],)).fetchone()['n']
        konten = [m['von'], m['an']]
        return {'id': m['id'], 'status': m['status'], 'ich': konten.index(ich['name']) if ich['name'] in konten else None,
                'spieler': [{'konto': k, 'anzeigename': self.anzeigename(db, k)} for k in konten],
                'einstellungen': e, 'anwurf': m['anwurf'], 'erstellt': m['erstellt'], 'geaendert': m['geaendert'],
                'aufnahmen': [dict(a, **{k: r[k] for k in ('summe', 'bust', 'check', 'rest', 'leg')}) for a, r in zip(auf, erg)],
                'stand': st, 'sieger': m['sieger'], 'ereignis_nr': letzt,
                'grund': 'limit' if m['status'] == 'abgebrochen' and len(auf) >= max_aufnahmen(e) else None}

    # ----- Verteilung -----
    def verteile(self, h, db, ich, methode, pfad, q):
        F = self.F
        self.aufraeumen(db)
        if methode in ('POST', 'PUT', 'DELETE'):
            if not self.app.limits.erlaubt('ow:' + ich['name'], 60, SCHREIB_PRO_MINUTE):
                raise F(429, 'Zu viele Anfragen.', {'Retry-After': '20'})
        if pfad == '/einladen' and methode == 'POST':
            return self.einladen(h, db, ich)
        if pfad == '/offen' and methode == 'GET':
            return self.offen(db, ich)
        m = re.fullmatch(r'/([a-f0-9]{32})(?:/([a-z]+))?', pfad)
        if not m:
            raise F(404, 'Nicht gefunden.')
        mid, aktion = m.group(1), m.group(2)
        self.aufraeumen(db, mid)
        if aktion is None and methode == 'GET':
            return 200, self.ansicht(db, self.laden(db, mid, ich), ich), None
        if aktion == 'ereignisse' and methode == 'GET':
            return self.ereignisse(db, ich, mid, q)
        if methode != 'POST':
            raise F(405, 'Methode nicht erlaubt.')
        b = h.body()
        if not isinstance(b, dict):
            raise F(400, 'Body muss ein Objekt sein.')
        fn = {'annehmen': self.annehmen, 'ablehnen': self.ablehnen, 'aufgeben': self.aufgeben, 'dart': self.dart,
              'aufnahme': self.aufnahme, 'korrektur': self.korrektur}.get(aktion)
        if not fn:
            raise F(404, 'Nicht gefunden.')
        return fn(db, ich, mid, b)

    # ----- Einladungen -----
    def einladen(self, h, db, ich):
        F = self.F
        if not self.app.limits.erlaubt('oe:' + ich['name'], 60, EINLADEN_PRO_MINUTE):
            raise F(429, 'Zu viele Einladungen, bitte kurz warten.', {'Retry-After': '30'})
        self.app.speicher_pruefen(db)
        b = h.body()
        an = b.get('an') if isinstance(b, dict) else None
        if not isinstance(an, str) or not NAME_RE.match(an) or an == ich['name']:
            raise F(400, 'Gegner ungültig.')
        try:
            e = pruefe_einstellungen(b.get('einstellungen') or {})
        except ValueError:
            raise F(400, 'Einstellungen ungültig.')
        db.execute('BEGIN IMMEDIATE')
        # Keine Kontoabfrage: unbekanntes, inaktives und nicht befreundetes Konto antworten gleich
        if not (profil.sind_freunde(db, ich['name'], an)
                and db.execute('SELECT 1 FROM konten WHERE name=? AND aktiv=1', (an,)).fetchone()):
            db.execute('ROLLBACK')
            raise F(404, 'Einladung nur an Freunde möglich.')
        mid, t = secrets.token_hex(16), self.jetzt()
        frisch = t - EINLADUNG_MS   # abgelaufene Einladungen zählen nicht, auch wenn das Aufräumen sie noch nicht geschlossen hat
        if self.offene_matches(db, ich['name'], t) >= ONLINE_MATCHES_MAX:
            db.execute('ROLLBACK')
            raise F(429, 'Zu viele offene Online-Matches.')
        if self.offene_matches(db, an, t) >= ONLINE_MATCHES_MAX:   # ein Freund: die Auskunft ist harmlos
            db.execute('ROLLBACK')
            raise F(409, 'Dein Freund hat gerade zu viele offene Matches.')
        n = db.execute("SELECT COUNT(*) AS n FROM online_matches WHERE von=? AND status='eingeladen' AND erstellt>=?",
                       (ich['name'], frisch)).fetchone()['n']
        if n >= OFFENE_EINLADUNGEN:
            db.execute('ROLLBACK')
            raise F(429, 'Zu viele offene Einladungen.')
        if db.execute("SELECT 1 FROM online_matches WHERE status='eingeladen' AND erstellt>=? AND ((von=? AND an=?) OR (von=? AND an=?))",
                      (frisch, ich['name'], an, an, ich['name'])).fetchone():
            db.execute('ROLLBACK')
            raise F(409, 'Zwischen euch gibt es schon eine offene Einladung.')
        db.execute('INSERT INTO online_matches(id, von, an, einstellungen, status, anwurf, aufnahmen, erstellt, geaendert) '
                   "VALUES(?,?,?,?,'eingeladen',0,'[]',?,?)", (mid, ich['name'], an, json.dumps(e), t, t))
        self.ereignis(db, mid, ich['name'], 'einladung', {'von': ich['name'], 'an': an})
        db.execute('COMMIT')
        self.wecken()
        return 201, self.ansicht(db, self.laden(db, mid, ich), ich), None

    def offene_matches(self, db, konto, t):
        """Plätze des Kontos: laufende Matches (als Einladender oder Eingeladener) und eigene, noch frische ausgehende Einladungen.
        Eingehende Einladungen belegen keinen Platz, sonst könnten Freunde das Konto mit Einladungen blockieren.
        Abgelaufene Einladungen zählen nicht, auch wenn das Aufräumen sie noch nicht geschlossen hat."""
        return db.execute("SELECT COUNT(*) AS n FROM online_matches WHERE (status='laeuft' AND (von=? OR an=?)) "
                          "OR (status='eingeladen' AND von=? AND erstellt>=?)",
                          (konto, konto, konto, t - EINLADUNG_MS)).fetchone()['n']

    def offen(self, db, ich):
        rows = db.execute("SELECT * FROM online_matches WHERE (von=? OR an=?) AND (status='laeuft' OR (status='eingeladen' AND erstellt>=?)) "
                          'ORDER BY erstellt DESC LIMIT 20', (ich['name'], ich['name'], self.jetzt() - EINLADUNG_MS)).fetchall()
        aus = {'eingehend': [], 'ausgehend': [], 'laufend': []}
        for m in rows:
            kurz = {'id': m['id'], 'von': {'konto': m['von'], 'anzeigename': self.anzeigename(db, m['von'])},
                    'an': {'konto': m['an'], 'anzeigename': self.anzeigename(db, m['an'])},
                    'einstellungen': json.loads(m['einstellungen']), 'erstellt': m['erstellt'],
                    'laeuft_ab': m['erstellt'] + EINLADUNG_MS if m['status'] == 'eingeladen' else None}
            if m['status'] == 'laeuft':
                aus['laufend'].append(kurz)
            elif m['an'] == ich['name']:
                aus['eingehend'].append(kurz)
            else:
                aus['ausgehend'].append(kurz)
        return 200, aus, None

    def status_wechsel(self, db, mid, ich, erlaubt, wer, neu, art, daten=None, extra_sql='', extra=(), nachher=None, vorher=None):
        db.execute('BEGIN IMMEDIATE')
        m = self.laden(db, mid, ich)
        if m['status'] not in erlaubt or (wer and ich['name'] != m[wer]):
            db.execute('ROLLBACK')
            raise self.F(409, 'Das geht in diesem Zustand nicht.')
        if vorher:
            vorher(m)
        db.execute(f'UPDATE online_matches SET status=?, geaendert=?{extra_sql} WHERE id=?', (neu, self.jetzt(), *extra, mid))
        self.ereignis(db, mid, ich['name'], art, daten or {})
        if nachher:
            nachher(m)
        db.execute('COMMIT')
        self.wecken()
        return 200, self.ansicht(db, self.laden(db, mid, ich), ich), None

    def annehmen(self, db, ich, mid, b):
        anwurf = secrets.randbelow(2)
        return self.status_wechsel(db, mid, ich, OFFEN, 'an', 'laeuft', 'start', {'anwurf': anwurf}, ', anwurf=?', (anwurf,),
                                   vorher=lambda m: self._platz_pruefen(db, ich['name']))

    def _platz_pruefen(self, db, konto):
        """Beim Annehmen: die Plätze des Annehmenden dürfen die Grenze nicht erreichen (die angenommene Einladung ist eingehend und zählt nicht mit)."""
        if self.offene_matches(db, konto, self.jetzt()) >= ONLINE_MATCHES_MAX:
            db.execute('ROLLBACK')
            raise self.F(429, 'Zu viele offene Online-Matches.')

    def ablehnen(self, db, ich, mid, b):
        m = self.laden(db, mid, ich)
        if ich['name'] == m['von']:   # eigene Einladung zurückziehen
            return self.status_wechsel(db, mid, ich, OFFEN, 'von', 'zurueckgezogen', 'zurueckgezogen')
        return self.status_wechsel(db, mid, ich, OFFEN, 'an', 'abgelehnt', 'abgelehnt')

    def aufgeben(self, db, ich, mid, b):
        m = self.laden(db, mid, ich)
        sieger = 1 if ich['name'] == m['von'] else 0
        return self.status_wechsel(db, mid, ich, LAUFEND + OFFEN, None, 'aufgegeben', 'ende',
                                   {'grund': 'aufgegeben', 'sieger': sieger}, ', sieger=?', (sieger,),
                                   lambda alt: self.statistik_schreiben(db, alt, json.loads(alt['aufnahmen']), sieger, self.jetzt()))

    # ----- Spielzüge -----
    def _laufend(self, db, mid, ich):
        db.execute('BEGIN IMMEDIATE')
        m = self.laden(db, mid, ich)
        if m['status'] != 'laeuft':
            db.execute('ROLLBACK')
            raise self.F(409, 'Das Match läuft nicht.')
        e, auf = json.loads(m['einstellungen']), json.loads(m['aufnahmen'])
        idx = [m['von'], m['an']].index(ich['name'])
        return m, e, auf, idx

    def dart(self, db, ich, mid, b):
        """Live-Anzeige: ein einzelner Dart der laufenden Aufnahme (nicht verbindlich, nur für den Gegner)."""
        F = self.F
        m, e, auf, idx = self._laufend(db, mid, ich)
        st, _ = nachrechnen(e, m['anwurf'], auf)
        try:
            d = pruefe_dart(b.get('dart'))
        except ValueError:
            db.execute('ROLLBACK')
            raise F(400, 'Dart ungültig.')
        if st['dran'] != idx or b.get('nr') != len(auf) or not _int(b.get('i'), 0, 2):
            db.execute('ROLLBACK')
            raise F(409, 'Nicht am Zug.')
        nr = self.ereignis(db, mid, ich['name'], 'dart', {'nr': len(auf), 'i': b['i'], 'spieler': idx, 'dart': d})
        db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (self.jetzt(), mid))
        db.execute('COMMIT')
        self.wecken()
        return 200, {'ok': True, 'ereignis': nr}, None

    def aufnahme(self, db, ich, mid, b):
        F = self.F
        m, e, auf, idx = self._laufend(db, mid, ich)
        try:
            darts = pruefe_darts(b.get('darts'))
        except ValueError:
            db.execute('ROLLBACK')
            raise F(400, 'Darts ungültig.')
        nr = b.get('nr')
        if nr == len(auf) - 1 and auf and auf[-1]['spieler'] == idx and auf[-1]['darts'] == darts:   # doppelt gesendet
            db.execute('ROLLBACK')
            return 200, self.ansicht(db, m, ich), None
        if nr != len(auf):
            db.execute('ROLLBACK')
            raise F(409, 'Aufnahme-Nummer passt nicht, bitte Stand neu laden.')
        neu = auf + [{'spieler': idx, 'darts': darts}]
        try:
            st, erg = nachrechnen(e, m['anwurf'], neu)
        except ValueError as x:
            db.execute('ROLLBACK')
            raise F(409, f'Aufnahme ungültig: {x}.')
        self._drei_darts(db, darts, erg)
        return self._speichern(db, ich, mid, m, neu, st, erg, 'aufnahme')

    def korrektur(self, db, ich, mid, b):
        """Eigene letzte Aufnahme ersetzen, solange der Gegner noch keinen Dart geworfen hat."""
        F = self.F
        m, e, auf, idx = self._laufend(db, mid, ich)
        try:
            darts = pruefe_darts(b.get('darts'))
        except ValueError:
            db.execute('ROLLBACK')
            raise F(400, 'Darts ungültig.')
        if not auf or b.get('nr') != len(auf) - 1 or auf[-1]['spieler'] != idx:
            db.execute('ROLLBACK')
            raise F(409, 'Nur die eigene letzte Aufnahme ist korrigierbar.')
        gegner = db.execute("SELECT 1 FROM online_ereignisse WHERE match=? AND art='dart' AND konto<>? AND nr>("
                            "SELECT COALESCE(MAX(nr),0) FROM online_ereignisse WHERE match=? AND art IN ('aufnahme','korrektur'))",
                            (mid, ich['name'], mid)).fetchone()
        if gegner:
            db.execute('ROLLBACK')
            raise F(409, 'Der Gegner hat schon geworfen.')
        neu = auf[:-1] + [{'spieler': idx, 'darts': darts}]
        try:
            st, erg = nachrechnen(e, m['anwurf'], neu)
        except ValueError as x:
            db.execute('ROLLBACK')
            raise F(409, f'Korrektur ungültig: {x}.')
        self._drei_darts(db, darts, erg)
        return self._speichern(db, ich, mid, m, neu, st, erg, 'korrektur')

    def _drei_darts(self, db, darts, erg):
        try:
            pruefe_vollstaendig(darts, erg[-1])
        except ValueError as x:
            db.execute('ROLLBACK')
            raise self.F(400, f'Darts ungültig: {x}.')

    def _speichern(self, db, ich, mid, m, neu, st, erg, art):
        t = self.jetzt()
        limit = not st['ende'] and len(neu) >= max_aufnahmen(json.loads(m['einstellungen']))   # zu viele Aufnahmen ohne Sieger: Match abbrechen
        status, sieger = ('beendet', st['sieger']) if st['ende'] else (('abgebrochen', None) if limit else ('laeuft', None))
        db.execute('UPDATE online_matches SET aufnahmen=?, status=?, sieger=?, geaendert=? WHERE id=?',
                   (json.dumps(neu, separators=(',', ':')), status, sieger, t, mid))
        a = dict(neu[-1], **{k: erg[-1][k] for k in ('summe', 'bust', 'check', 'rest', 'leg')})
        nr = self.ereignis(db, mid, ich['name'], art, {'nr': len(neu) - 1, 'aufnahme': a, 'stand': st})
        db.execute("DELETE FROM online_ereignisse WHERE match=? AND art='dart' AND nr<?", (mid, nr))   # Live-Darts sind danach überholt
        if st['ende']:
            self.ereignis(db, mid, None, 'ende', {'grund': 'gewonnen', 'sieger': sieger, 'stand': st})
        elif limit:
            self.ereignis(db, mid, None, 'abgebrochen', {'grund': 'limit'})
        if st['ende'] or limit:
            self.statistik_schreiben(db, m, neu, sieger, t)
        db.execute('COMMIT')
        self.wecken()
        m2 = db.execute('SELECT * FROM online_matches WHERE id=?', (mid,)).fetchone()
        return 200, self.ansicht(db, m2, ich), None

    # ----- Long-Poll -----
    def ereignisse(self, db, ich, mid, q):
        F = self.F
        self.laden(db, mid, ich)
        try:
            seit = int(q.get('seit', '0'))
            warte = min(POLL_MAX_S, max(0, int(q.get('warte', str(POLL_MAX_S)))))
        except ValueError:
            raise F(400, 'Parameter ungültig.')
        if not 0 <= seit <= SEIT_MAX:
            raise F(400, 'Parameter ungültig.')
        with self.plock:
            n = self.polls.get(ich['name'], 0)
            if n >= POLLS_JE_KONTO:
                raise F(429, 'Zu viele offene Verbindungen.', {'Retry-After': '5'})
            self.polls[ich['name']] = n + 1
        try:
            ende = time.monotonic() + warte
            while True:
                rows = db.execute('SELECT nr, konto, art, daten, zeit FROM online_ereignisse WHERE match=? AND nr>? ORDER BY nr LIMIT 200',
                                  (mid, seit)).fetchall()
                rest = ende - time.monotonic()
                if rows or rest <= 0:
                    break
                with self.cond:
                    self.cond.wait(timeout=min(rest, 5))
            return 200, {'ereignisse': [{'nr': r['nr'], 'konto': r['konto'], 'art': r['art'], 'daten': json.loads(r['daten']),
                                         'zeit': r['zeit']} for r in rows]}, None
        finally:
            with self.plock:
                self.polls[ich['name']] -= 1
                if not self.polls[ich['name']]:
                    del self.polls[ich['name']]
