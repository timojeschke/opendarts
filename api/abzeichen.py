# SPDX-License-Identifier: AGPL-3.0-or-later
"""Badges and collections for the darts API (own module, only mounted in darts_api.py). Standard library only.

Everything is computed read-only on request from the tables spiele, spiel_konten, wuerfe and aufnahmen.
There is no table of its own and no migration step, so all old games count retroactively too.

- Collections (own account only, from ALL game modes): score collection 0–180, finish collection 2–170.
- Badges (self, friend, admin; only from spiele.spiel = 'x01', online matches included): levels as in BADGES.
- Bust visits never count.

Visit assignment (one central function, assign_visits): If the sum of darts per player in the table
aufnahmen matches the number of his throws, the throws are assigned to the visits in order. Otherwise a
heuristic groups the throws of the whole game (player change, 3 darts, check-out, break in the remainder chain).

Endpoint: GET /api/abzeichen/<name> → 200 {'konto', 'abzeichen': [...], 'sammlungen': {...} (self only)}.
Missing, inactive, foreign and merely requested accounts answer the same with 404 "Nicht gefunden.".
"""
import json
import re
import threading

import profil  # Relationship between accounts (self, friend, …)

Fehler = None


def bind(error_class):
    """Called from darts_api.py: shared error class."""
    global Fehler
    Fehler = error_class


NAME_RE = re.compile(r'/abzeichen/([a-z0-9._-]{2,32})')
FETCHES_PER_MINUTE = 30             # Requests per account and minute (the calculation reads all throws of the account)
CALCULATIONS_CONCURRENT = 2       # Upper limit across all accounts: a request takes more time and memory as the game count grows
_calculations = threading.BoundedSemaphore(CALCULATIONS_CONCURRENT)
ONLINE_KENNUNG = 'online'         # = darts_api.ONLINE_MARKER: spiele.gesendet_von for online games scored by the server
SCORE_MAX = 180
FINISH_MIN, FINISH_MAX = 2, 170
# Not reachable with three darts (calculation: api/test_abzeichen.py checks both lists against all dart combinations)
SCORE_IMPOSSIBLE = (163, 166, 169, 172, 173, 175, 176, 178, 179)
FINISH_IMPOSSIBLE = (159, 162, 163, 165, 166, 168, 169)
SCORE_POSSIBLE = frozenset(set(range(0, SCORE_MAX + 1)) - set(SCORE_IMPOSSIBLE))
FINISH_POSSIBLE = frozenset(set(range(FINISH_MIN, FINISH_MAX + 1)) - set(FINISH_IMPOSSIBLE))
TON = 100                         # "Ton-plus": check-out from 100
LEVEL_RATE_MIN_ATTEMPTS = 30    # A double rate counts only from this many attempts
DOUBLE_MAX = 40                   # Double attempt: remainder up to 40 and even, or 50 (bull)
BULL_REMAINDER = 50
NINE_DARTER_START = 501
NINE_DARTER_DARTS = 9

# ONE place for all levels: (id, name, kind, levels). Kind 'zahl' = count, 'ja' = yes/no with count, 'quote' = percent.
BADGES = (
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


def dart_points(w):
    """Points of a dart (like WERT in assets/konto.js)."""
    n, m = w['n'] or 0, w['m'] or 0
    if n == 25:
        return 50 if m == 2 else 25 if m == 1 else 0
    return n * m


def _bust_from_chain(throw_list, out):
    """Bust from the remainder chain: final remainder below 0, final remainder 1 (except single-out) or 0 without check-out. Only with rest."""
    last = throw_list[-1]
    if last['rest'] is None:
        return False
    final_remainder = last['rest'] - dart_points(last)
    return final_remainder < 0 or (final_remainder == 1 and out != 'single') or (final_remainder == 0 and not any(w['gecheckt'] for w in throw_list))


def _heuristic(throws, settings):
    """Groups the throws of a game (all players), sorted by nr, into visits: [(spieler_idx, [wurf, …], bust)]."""
    out = settings.get('out')
    check_chain = settings.get('inn') != 'double'   # with double-in a dart does not change the remainder, so the chain says nothing
    groups, current = [], []
    for w in throws:
        if current:
            v = current[-1]
            is_new = (w['spieler_idx'] != v['spieler_idx'] or len(current) >= 3 or v['gecheckt']
                   or (check_chain and w['rest'] is not None and v['rest'] is not None and w['rest'] != v['rest'] - dart_points(v)))
            if is_new:
                groups.append(current)
                current = []
        current.append(w)
    if current:
        groups.append(current)
    return [(g[0]['spieler_idx'], g, _bust_from_chain(g, out)) for g in groups]


def assign_visits(throws, visits, settings):
    """The central assignment. throws: rows of a game, sorted by nr (spieler_idx, n, m, rest, gecheckt).
    visits: rows of the aufnahmen table for the game, sorted by nr (spieler_idx, darts, bust).
    Returns {spieler_idx: [(throws, bust), …]} in playing order."""
    by_player = {}
    for w in throws:
        by_player.setdefault(w['spieler_idx'], []).append(w)
    visits_by_player = {}
    for a in visits:
        visits_by_player.setdefault(a['spieler_idx'], []).append(a)
    result, heuristic_result = {}, None
    for idx, game_throws in by_player.items():
        visit_list = visits_by_player.get(idx)
        if visit_list and sum(a['darts'] for a in visit_list) == len(game_throws):
            pos, collected = 0, []
            for a in visit_list:
                collected.append((game_throws[pos:pos + a['darts']], bool(a['bust'])))
                pos += a['darts']
            result[idx] = [x for x in collected if x[0]]
            continue
        if heuristic_result is None:
            heuristic_result = _heuristic(throws, settings)
        result[idx] = [(g, b) for i, g, b in heuristic_result if i == idx]
    return result


def _settings(row):
    try:
        e = json.loads(row['einstellungen'])
    except (TypeError, ValueError):
        return {}
    return e if isinstance(e, dict) else {}


def _start(row, settings):
    s = settings.get('start')
    if isinstance(s, int) and not isinstance(s, bool):
        return s
    m = re.match(r'(\d+)', row['modus'] or '')
    return int(m.group(1)) if m else None


def _finish(g):
    """Finish of the check-out visit: remainder before the first dart, otherwise the sum of the darts."""
    first = g[0]['rest']
    f = first if first is not None else sum(dart_points(w) for w in g)
    return f if FINISH_MIN <= f <= FINISH_MAX else None


def _shanghai(g):
    if len(g) < 3:
        return False
    for counters in range(1, 21):
        if {w['m'] for w in g if w['n'] == counters} >= {1, 2, 3}:
            return True
    return False


def _nine_darter(throws, idx):
    """Leg start: first dart after the last check-out of any player. Exactly 9 own darts, sum = start, last one checks out."""
    count, leg = 0, []
    for w in throws:
        leg.append(w)
        if not w['gecheckt']:
            continue
        own = [x for x in leg if x['spieler_idx'] == idx]
        if w['spieler_idx'] == idx and len(own) == NINE_DARTER_DARTS and sum(dart_points(x) for x in own) == NINE_DARTER_START:
            count += 1
        leg = []
    return count


def _level(kind, value, levels, attempts=0, hits=0):
    """(level reached or None, next level or None)."""
    reached = None
    for s in levels:
        ok = (hits * 100 >= s * attempts and attempts >= LEVEL_RATE_MIN_ATTEMPTS) if kind == 'quote' else value >= s
        if ok:
            reached = s
    later = [s for s in levels if reached is None or s > reached]
    return reached, (later[0] if later else None)


def _load_games(db, account):
    """Per game of the account: header data, throws (all players, by nr) and visits. Read-only."""
    games = db.execute('''SELECT s.id, s.spiel, s.modus, s.einstellungen, s.gesendet_von, sk.spieler_idx, sk.sieg FROM spiel_konten sk
                           JOIN spiele s ON s.id=sk.spiel_id WHERE sk.konto=? ORDER BY s.start, s.id''', (account,)).fetchall()
    throws, visits = {}, {}
    for w in db.execute('''SELECT spiel_id, spieler_idx, nr, n, m, rest, gecheckt FROM wuerfe WHERE spiel_id IN
                           (SELECT spiel_id FROM spiel_konten WHERE konto=?) ORDER BY spiel_id, nr, rowid''', (account,)):
        throws.setdefault(w['spiel_id'], []).append(w)
    for a in db.execute('''SELECT spiel_id, spieler_idx, nr, darts, bust FROM aufnahmen WHERE spiel_id IN
                           (SELECT spiel_id FROM spiel_konten WHERE konto=?) ORDER BY spiel_id, nr, rowid''', (account,)):
        visits.setdefault(a['spiel_id'], []).append(a)
    return games, throws, visits


def compute(db, account):
    """Computes collections and counters of an account. Returns: (score_set, finish_set, zaehler)."""
    score, finish = set(), set()
    counters = dict.fromkeys(('180er', 'ton', 'finish170', 'bull', 'shanghai', 'neundarter', 'legs', 'siege', 'online'), 0)
    attempts = hits = 0
    games, throws, visits = _load_games(db, account)
    seen = set()
    for game in games:
        if game['id'] in seen:
            continue
        seen.add(game['id'])
        settings = _settings(game)
        game_throws = throws.get(game['id'], [])
        idx = game['spieler_idx']
        x01 = game['spiel'] == 'x01'
        assignment = assign_visits(game_throws, visits.get(game['id'], []), settings).get(idx, [])
        for g, bust in assignment:
            if bust:
                continue
            checked_out = any(w['gecheckt'] for w in g)
            total = sum(dart_points(w) for w in g)
            if (len(g) == 3 or checked_out) and total in SCORE_POSSIBLE:
                score.add(total)
            f = _finish(g) if checked_out else None
            if f is not None and f in FINISH_POSSIBLE:
                finish.add(f)
            if not x01:
                continue
            if total == SCORE_MAX:
                counters['180er'] += 1
            if f is not None and f >= TON:
                counters['ton'] += 1
            if f == FINISH_MAX:
                counters['finish170'] += 1
            if checked_out and any(w['gecheckt'] and w['n'] == 25 and w['m'] == 2 for w in g):
                counters['bull'] += 1
            if _shanghai(g):
                counters['shanghai'] += 1
        if not x01:
            continue
        own = [w for w in game_throws if w['spieler_idx'] == idx]
        counters['legs'] += sum(1 for w in own if w['gecheckt'])
        if _start(game, settings) == NINE_DARTER_START:
            counters['neundarter'] += _nine_darter(game_throws, idx)
        if settings.get('out') != 'single':
            for w in own:
                r = w['rest']
                if r is not None and (r == BULL_REMAINDER or (2 <= r <= DOUBLE_MAX and r % 2 == 0)):
                    attempts += 1
                    hits += 1 if w['gecheckt'] else 0
        if game['sieg']:
            counters['siege'] += 1
            if game['gesendet_von'] == ONLINE_KENNUNG:   # not modus: the client supplies it
                counters['online'] += 1
    counters['doppel'] = (attempts, hits)
    return score, finish, counters


def badge_list(counters):
    """Builds the output per badge from the counters and the level table BADGES."""
    collected = []
    attempts, hits = counters['doppel']
    for badge_id, name, kind, levels in BADGES:
        if kind == 'quote':
            rate = round(hits * 100 / attempts, 1) if attempts else 0.0
            stufe, next_level = _level(kind, rate, levels, attempts, hits)
            collected.append({'id': badge_id, 'name': name, 'art': kind, 'wert': rate, 'versuche': attempts, 'treffer': hits,
                        'min_versuche': LEVEL_RATE_MIN_ATTEMPTS, 'stufen': list(levels), 'stufe': stufe, 'naechste': next_level})
            continue
        count = counters[badge_id]
        stufe, next_level = _level(kind, count, levels)
        collected.append({'id': badge_id, 'name': name, 'art': kind, 'wert': count, 'stufen': list(levels),
                    'stufe': stufe, 'naechste': next_level, 'erreicht': count > 0})
    return collected


def collections_output(score, finish):
    return {'score': {'erreicht': sorted(score), 'moeglich': len(SCORE_POSSIBLE), 'von': 0, 'bis': SCORE_MAX,
                      'unmoeglich': list(SCORE_IMPOSSIBLE)},
            'finish': {'erreicht': sorted(finish), 'moeglich': len(FINISH_POSSIBLE), 'von': FINISH_MIN, 'bis': FINISH_MAX,
                       'unmoeglich': list(FINISH_IMPOSSIBLE)}}


def dispatch(h, db, me, admin, method, path, q):
    """Returns (status, data, header) or None if the path does not belong here."""
    if not path.startswith('/abzeichen/'):
        return None
    m = NAME_RE.fullmatch(path)
    if not m:
        raise Fehler(404, 'Nicht gefunden.')
    if method != 'GET':
        raise Fehler(405, 'Methode nicht erlaubt.')
    target, name = m.group(1), me['name']
    k = db.execute('SELECT name FROM konten WHERE name=? AND aktiv=1', (target,)).fetchone()
    relation = profil.relation(db, name, target)
    # Missing, inactive, foreign and merely requested (also "eingang") answer the same
    if not k or not (admin or relation in ('selbst', 'ja')):
        raise Fehler(404, 'Nicht gefunden.')
    if not h.app.limits_account.erlaubt('ab:' + name, 60, FETCHES_PER_MINUTE):
        raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
    if not _calculations.acquire(blocking=False):
        raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '5'})
    try:
        score, finish, counters = compute(db, target)
    finally:
        _calculations.release()
    data = {'konto': target, 'abzeichen': badge_list(counters)}
    if relation == 'selbst':
        data['sammlungen'] = collections_output(score, finish)
    return 200, data, None
