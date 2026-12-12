# SPDX-License-Identifier: AGPL-3.0-or-later
"""Abzeichen und Sammlungen für die Darts-API (eigenes Modul, in darts_api.py nur eingehängt). Nur Standardbibliothek.

Alles wird beim Abruf rein lesend aus den Tabellen spiele, spiel_konten, wuerfe und aufnahmen berechnet.
Es gibt keine eigene Tabelle und keinen Migrationsschritt, darum zählen auch alle alten Spiele rückwirkend.

- Sammlungen (nur das eigene Konto, aus ALLEN Spielmodi): Score-Sammlung 0–180, Finish-Sammlung 2–170.
- Abzeichen (selbst, Freund, Admin; nur aus spiele.spiel = 'x01', Online-Matches eingeschlossen): Stufen laut ABZEICHEN.
- Bust-Aufnahmen zählen nirgends.

Aufnahmen-Zuordnung (eine zentrale Funktion, aufnahmen_zuordnen): Passt die Summe der Darts je Spieler in der Tabelle
aufnahmen zur Zahl seiner Würfe, werden die Würfe der Reihe nach den Aufnahmen zugeordnet. Sonst gruppiert eine
Heuristik die Würfe des ganzen Spiels (Spielerwechsel, 3 Darts, Check-out, Bruch in der Restkette).

Endpunkt: GET /api/abzeichen/<name> → 200 {'konto', 'abzeichen': [...], 'sammlungen': {...} (nur selbst)}.
Fehlendes, inaktives, fremdes und nur angefragtes Konto antworten gleich mit 404 „Nicht gefunden.“.
"""
import json
import re
import threading

import profil  # Beziehung zwischen Konten (selbst, Freund, …)

Fehler = None


def binde(fehler_klasse):
    """Von darts_api.py aufgerufen: gemeinsame Fehlerklasse."""
    global Fehler
    Fehler = fehler_klasse


NAME_RE = re.compile(r'/abzeichen/([a-z0-9._-]{2,32})')
ABRUF_PRO_MINUTE = 30             # Abrufe je Konto und Minute (die Berechnung liest alle Würfe des Kontos)
RECHNUNGEN_GLEICHZEITIG = 2       # Obergrenze über alle Konten: ein Abruf kostet mit der Spielzahl wachsend Zeit und Speicher
_rechnungen = threading.BoundedSemaphore(RECHNUNGEN_GLEICHZEITIG)
ONLINE_KENNUNG = 'online'         # = darts_api.ONLINE_KENNUNG: spiele.gesendet_von bei vom Server gewerteten Online-Spielen
SCORE_MAX = 180
FINISH_MIN, FINISH_MAX = 2, 170
# Mit drei Darts nicht erreichbar (Rechnung: api/test_abzeichen.py prüft beide Listen gegen alle Dart-Kombinationen)
SCORE_UNMOEGLICH = (163, 166, 169, 172, 173, 175, 176, 178, 179)
FINISH_UNMOEGLICH = (159, 162, 163, 165, 166, 168, 169)
SCORE_MOEGLICH = frozenset(set(range(0, SCORE_MAX + 1)) - set(SCORE_UNMOEGLICH))
FINISH_MOEGLICH = frozenset(set(range(FINISH_MIN, FINISH_MAX + 1)) - set(FINISH_UNMOEGLICH))
TON = 100                         # „Ton-plus“: Check-out ab 100
STUFEN_QUOTE_MIN_VERSUCHE = 30    # Doppelquote zählt erst ab so vielen Versuchen
DOPPEL_MAX = 40                   # Doppelversuch: Rest bis 40 und gerade, oder 50 (Bull)
BULL_REST = 50
NEUN_DARTER_START = 501
NEUN_DARTER_DARTS = 9

# EINE Stelle für alle Stufen: (id, Name, Art, Stufen). Art 'zahl' = Anzahl, 'ja' = ja/nein mit Anzahl, 'quote' = Prozent.
ABZEICHEN = (
    ('180er', '180er', 'zahl', (1, 10, 50, 100)),
    ('ton', 'Ton-plus-Checkouts', 'zahl', (1, 10, 50, 100)),
    ('finish170', '170er-Finish', 'ja', ()),
    ('bull', 'Bull-Finish', 'ja', ()),
    ('shanghai', 'Shanghai', 'ja', ()),
    ('neundarter', '9-Darter', 'ja', ()),
    ('legs', 'Legs gewonnen', 'zahl', (10, 50, 100, 500)),
    ('siege', 'Spiele gewonnen', 'zahl', (1, 10, 50, 100)),
    ('doppelquote', 'Doppelquote', 'quote', (25, 33, 40, 50)),
    ('online', 'Online-Siege', 'zahl', (1, 10, 50, 100)),
)


def wert(w):
    """Punkte eines Darts (wie WERT in assets/konto.js)."""
    n, m = w['n'] or 0, w['m'] or 0
    if n == 25:
        return 50 if m == 2 else 25 if m == 1 else 0
    return n * m


def _bust_ende(w_liste, out):
    """Bust aus der Restkette: Endrest unter 0, Endrest 1 (außer Single-Out) oder 0 ohne Check-out. Nur mit rest."""
    letzter = w_liste[-1]
    if letzter['rest'] is None:
        return False
    ende = letzter['rest'] - wert(letzter)
    return ende < 0 or (ende == 1 and out != 'single') or (ende == 0 and not any(w['gecheckt'] for w in w_liste))


def _heuristik(wuerfe, einst):
    """Gruppiert die nach nr sortierten Würfe eines Spiels (alle Spieler) in Aufnahmen: [(spieler_idx, [wurf, …], bust)]."""
    out = einst.get('out')
    kette_pruefen = einst.get('inn') != 'double'   # bei Double-In ändert ein Dart den Rest nicht, die Kette sagt dann nichts
    gruppen, aktuell = [], []
    for w in wuerfe:
        if aktuell:
            v = aktuell[-1]
            neu = (w['spieler_idx'] != v['spieler_idx'] or len(aktuell) >= 3 or v['gecheckt']
                   or (kette_pruefen and w['rest'] is not None and v['rest'] is not None and w['rest'] != v['rest'] - wert(v)))
            if neu:
                gruppen.append(aktuell)
                aktuell = []
        aktuell.append(w)
    if aktuell:
        gruppen.append(aktuell)
    return [(g[0]['spieler_idx'], g, _bust_ende(g, out)) for g in gruppen]


def aufnahmen_zuordnen(wuerfe, aufnahmen, einst):
    """Die zentrale Zuordnung. wuerfe: Zeilen eines Spiels, nach nr sortiert (spieler_idx, n, m, rest, gecheckt).
    aufnahmen: Zeilen der Tabelle aufnahmen des Spiels, nach nr sortiert (spieler_idx, darts, bust).
    Liefert {spieler_idx: [(würfe, bust), …]} in Spielreihenfolge."""
    je_spieler = {}
    for w in wuerfe:
        je_spieler.setdefault(w['spieler_idx'], []).append(w)
    auf_je = {}
    for a in aufnahmen:
        auf_je.setdefault(a['spieler_idx'], []).append(a)
    ergebnis, heuristisch = {}, None
    for idx, ws in je_spieler.items():
        liste = auf_je.get(idx)
        if liste and sum(a['darts'] for a in liste) == len(ws):
            pos, aus = 0, []
            for a in liste:
                aus.append((ws[pos:pos + a['darts']], bool(a['bust'])))
                pos += a['darts']
            ergebnis[idx] = [x for x in aus if x[0]]
            continue
        if heuristisch is None:
            heuristisch = _heuristik(wuerfe, einst)
        ergebnis[idx] = [(g, b) for i, g, b in heuristisch if i == idx]
    return ergebnis


def _einstellungen(zeile):
    try:
        e = json.loads(zeile['einstellungen'])
    except (TypeError, ValueError):
        return {}
    return e if isinstance(e, dict) else {}


def _start(zeile, einst):
    s = einst.get('start')
    if isinstance(s, int) and not isinstance(s, bool):
        return s
    m = re.match(r'(\d+)', zeile['modus'] or '')
    return int(m.group(1)) if m else None


def _finish(g):
    """Finish der Check-out-Aufnahme: Rest vor dem ersten Dart, sonst die Summe der Darts."""
    erster = g[0]['rest']
    f = erster if erster is not None else sum(wert(w) for w in g)
    return f if FINISH_MIN <= f <= FINISH_MAX else None


def _shanghai(g):
    if len(g) < 3:
        return False
    for z in range(1, 21):
        if {w['m'] for w in g if w['n'] == z} >= {1, 2, 3}:
            return True
    return False


def _neun_darter(wuerfe, idx):
    """Leg-Beginn: erster Dart nach dem letzten Check-out irgendeines Spielers. Genau 9 eigene Darts, Summe = Start, letzter checkt."""
    anzahl, leg = 0, []
    for w in wuerfe:
        leg.append(w)
        if not w['gecheckt']:
            continue
        eigene = [x for x in leg if x['spieler_idx'] == idx]
        if w['spieler_idx'] == idx and len(eigene) == NEUN_DARTER_DARTS and sum(wert(x) for x in eigene) == NEUN_DARTER_START:
            anzahl += 1
        leg = []
    return anzahl


def _stufe(art, wert_, stufen, versuche=0, treffer=0):
    """(erreichte Stufe oder None, nächste Stufe oder None)."""
    erreicht = None
    for s in stufen:
        ok = (treffer * 100 >= s * versuche and versuche >= STUFEN_QUOTE_MIN_VERSUCHE) if art == 'quote' else wert_ >= s
        if ok:
            erreicht = s
    spaeter = [s for s in stufen if erreicht is None or s > erreicht]
    return erreicht, (spaeter[0] if spaeter else None)


def _spiele_laden(db, konto):
    """Je Spiel des Kontos: Kopfdaten, Würfe (alle Spieler, nach nr) und Aufnahmen. Liest nur."""
    spiele = db.execute('''SELECT s.id, s.spiel, s.modus, s.einstellungen, s.gesendet_von, sk.spieler_idx, sk.sieg FROM spiel_konten sk
                           JOIN spiele s ON s.id=sk.spiel_id WHERE sk.konto=? ORDER BY s.start, s.id''', (konto,)).fetchall()
    wuerfe, aufnahmen = {}, {}
    for w in db.execute('''SELECT spiel_id, spieler_idx, nr, n, m, rest, gecheckt FROM wuerfe WHERE spiel_id IN
                           (SELECT spiel_id FROM spiel_konten WHERE konto=?) ORDER BY spiel_id, nr, rowid''', (konto,)):
        wuerfe.setdefault(w['spiel_id'], []).append(w)
    for a in db.execute('''SELECT spiel_id, spieler_idx, nr, darts, bust FROM aufnahmen WHERE spiel_id IN
                           (SELECT spiel_id FROM spiel_konten WHERE konto=?) ORDER BY spiel_id, nr, rowid''', (konto,)):
        aufnahmen.setdefault(a['spiel_id'], []).append(a)
    return spiele, wuerfe, aufnahmen


def berechne(db, konto):
    """Rechnet Sammlungen und Zähler eines Kontos. Rückgabe: (score_set, finish_set, zaehler)."""
    score, finish = set(), set()
    z = dict.fromkeys(('180er', 'ton', 'finish170', 'bull', 'shanghai', 'neundarter', 'legs', 'siege', 'online'), 0)
    versuche = treffer = 0
    spiele, wuerfe, aufnahmen = _spiele_laden(db, konto)
    gesehen = set()
    for sp in spiele:
        if sp['id'] in gesehen:
            continue
        gesehen.add(sp['id'])
        einst = _einstellungen(sp)
        ws = wuerfe.get(sp['id'], [])
        idx = sp['spieler_idx']
        x01 = sp['spiel'] == 'x01'
        zuordnung = aufnahmen_zuordnen(ws, aufnahmen.get(sp['id'], []), einst).get(idx, [])
        for g, bust in zuordnung:
            if bust:
                continue
            checkt = any(w['gecheckt'] for w in g)
            summe = sum(wert(w) for w in g)
            if (len(g) == 3 or checkt) and summe in SCORE_MOEGLICH:
                score.add(summe)
            f = _finish(g) if checkt else None
            if f is not None and f in FINISH_MOEGLICH:
                finish.add(f)
            if not x01:
                continue
            if summe == SCORE_MAX:
                z['180er'] += 1
            if f is not None and f >= TON:
                z['ton'] += 1
            if f == FINISH_MAX:
                z['finish170'] += 1
            if checkt and any(w['gecheckt'] and w['n'] == 25 and w['m'] == 2 for w in g):
                z['bull'] += 1
            if _shanghai(g):
                z['shanghai'] += 1
        if not x01:
            continue
        eigene = [w for w in ws if w['spieler_idx'] == idx]
        z['legs'] += sum(1 for w in eigene if w['gecheckt'])
        if _start(sp, einst) == NEUN_DARTER_START:
            z['neundarter'] += _neun_darter(ws, idx)
        if einst.get('out') != 'single':
            for w in eigene:
                r = w['rest']
                if r is not None and (r == BULL_REST or (2 <= r <= DOPPEL_MAX and r % 2 == 0)):
                    versuche += 1
                    treffer += 1 if w['gecheckt'] else 0
        if sp['sieg']:
            z['siege'] += 1
            if sp['gesendet_von'] == ONLINE_KENNUNG:   # nicht modus: den liefert der Client
                z['online'] += 1
    z['doppel'] = (versuche, treffer)
    return score, finish, z


def abzeichen_liste(z):
    """Baut die Ausgabe je Abzeichen aus den Zählern und der Stufen-Tabelle ABZEICHEN."""
    aus = []
    versuche, treffer = z['doppel']
    for kennung, name, art, stufen in ABZEICHEN:
        if art == 'quote':
            quote = round(treffer * 100 / versuche, 1) if versuche else 0.0
            stufe, naechste = _stufe(art, quote, stufen, versuche, treffer)
            aus.append({'id': kennung, 'name': name, 'art': art, 'wert': quote, 'versuche': versuche, 'treffer': treffer,
                        'min_versuche': STUFEN_QUOTE_MIN_VERSUCHE, 'stufen': list(stufen), 'stufe': stufe, 'naechste': naechste})
            continue
        anzahl = z[kennung]
        stufe, naechste = _stufe(art, anzahl, stufen)
        aus.append({'id': kennung, 'name': name, 'art': art, 'wert': anzahl, 'stufen': list(stufen),
                    'stufe': stufe, 'naechste': naechste, 'erreicht': anzahl > 0})
    return aus


def sammlungen_ausgabe(score, finish):
    return {'score': {'erreicht': sorted(score), 'moeglich': len(SCORE_MOEGLICH), 'von': 0, 'bis': SCORE_MAX,
                      'unmoeglich': list(SCORE_UNMOEGLICH)},
            'finish': {'erreicht': sorted(finish), 'moeglich': len(FINISH_MOEGLICH), 'von': FINISH_MIN, 'bis': FINISH_MAX,
                       'unmoeglich': list(FINISH_UNMOEGLICH)}}


def verteile(h, db, ich, admin, methode, pfad, q):
    """Gibt (status, daten, kopf) zurück oder None, wenn der Pfad nicht hierher gehört."""
    if not pfad.startswith('/abzeichen/'):
        return None
    m = NAME_RE.fullmatch(pfad)
    if not m:
        raise Fehler(404, 'Nicht gefunden.')
    if methode != 'GET':
        raise Fehler(405, 'Methode nicht erlaubt.')
    ziel, name = m.group(1), ich['name']
    k = db.execute('SELECT name FROM konten WHERE name=? AND aktiv=1', (ziel,)).fetchone()
    freund = profil.beziehung(db, name, ziel)
    # Fehlend, inaktiv, fremd und nur angefragt (auch „eingang“) antworten gleich
    if not k or not (admin or freund in ('selbst', 'ja')):
        raise Fehler(404, 'Nicht gefunden.')
    if not h.app.limits.erlaubt('ab:' + name, 60, ABRUF_PRO_MINUTE):
        raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
    if not _rechnungen.acquire(blocking=False):
        raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '5'})
    try:
        score, finish, z = berechne(db, ziel)
    finally:
        _rechnungen.release()
    daten = {'konto': ziel, 'abzeichen': abzeichen_liste(z)}
    if freund == 'selbst':
        daten['sammlungen'] = sammlungen_ausgabe(score, finish)
    return 200, daten, None
