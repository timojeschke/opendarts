# SPDX-License-Identifier: AGPL-3.0-or-later
"""Online matches (version 1: X01) for the darts API. Standard library only.

Two accounts play against each other on two PCs. The server is the source of truth:
every visit is recomputed here by X01 rules (double/master/single-out, double-in,
legs/sets, the throw-first player changes every leg). Events (invitation, start, live dart, visit,
correction, end) are fetched by the clients via long poll (GET …/ereignisse?seit=n, at most 25 s).

Mounted in darts_api.py via App.online = Online(app, Fehler, now) and
Handler.dispatch → app.online.dispatch(handler, db, me, method, path, q).
"""
import json
import math
import re
import secrets
import sys
import threading
import time
from collections import namedtuple

import profil  # Friendships: invitations go to friends only

INVITATION_MS = 10 * 60 * 1000          # Invitation expires after 10 minutes
INACTIVE_MS = 30 * 60 * 1000            # running match without activity: aborted
POLL_MAX_S = 25                         # Long poll at most 25 s
POLLS_PER_ACCOUNT = 4                      # simultaneous long polls per account
OPEN_INVITATIONS_MAX = 5                  # simultaneously open own invitations
ONLINE_MATCHES_MAX = 3                  # running matches (from or to) plus own fresh outgoing invitations per account; incoming invitations do not count
WRITES_PER_MINUTE = 240                # Throws/visits per account and minute
INVITES_PER_MINUTE = 10
VISITS_PER_LEG = 60                   # Protective limit per leg (memory/endless matches), not a game rule
MIN_VISITS = 1000                    # Lower bound of visits per match
SINCE_MAX = 2 ** 31                      # largest allowed event number in the long poll
CLEANUP_MS = 60 * 1000               # global cleanup at most once per minute
EVENT_RETENTION_MS = 24 * 3600 * 1000   # Events of finished matches: 24 h after the end
MATCH_RETENTION_MS = 30 * 24 * 3600 * 1000  # finished matches: 30 days (the statistics hang on "spiele", not on this)
DAMAGED_LOGGED_MAX = 1000              # remembered IDs of damaged matches; when full, further ones are closed without a log line
START_VALUES = (170, 301, 501, 701, 1001)
OUTS = ('double', 'master', 'single')
INS = ('straight', 'double')
SETTINGS_KEYS = {'start', 'out', 'inn', 'legs', 'sets'}
ID_RE = re.compile(r'^[a-f0-9]{32}$')
NAME_RE = re.compile(r'^[a-z0-9][a-z0-9._-]{1,31}$')
OPEN_STATUS = ('eingeladen',)
RUNNING_STATUS = ('laeuft',)
END_STATUS = ('beendet', 'aufgegeben', 'abgebrochen', 'abgelehnt', 'abgelaufen', 'zurueckgezogen')
# Rule version of a match: 1 = the first thrower of a leg alternates every leg, also across sets (old clients);
# 2 = the first leg of a new set starts with the seat after the first thrower of the previous set.
# A match gets version 2 only if both clients state that they know it; a missing statement means 1.
RULE_OLD, RULE_NEW = 1, 2
# Highest rule version new matches get, whatever the clients state. Still the old one: a server can be set back to the previous API
# version, and one that does not know the column `regel` cannot replay a match with rule 2. Raise it to RULE_NEW once the previously
# released API has the column, together with REGEL in assets/online.js. Stored matches always keep their version.
RULE_AGREED_MAX = RULE_OLD
BOARD = (20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5)   # Segments clockwise from the top


def _int(v, lo, hi):
    return isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi


def _number(v, lo, hi):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and lo <= v <= hi


# ---------- X01 rules (same as x01.html) ----------
def dart_points(d):
    return 50 if d['n'] == 25 and d['m'] == 2 else d['n'] * d['m']


def can_finish(d, out):
    if d['n'] == 0:
        return False
    if out == 'single':
        return True
    if out == 'master':
        return d['m'] in (2, 3)
    return d['m'] == 2


def min_finish(out):
    return 1 if out == 'single' else 2


def score_visit(remainder, is_in, darts, out, inn):
    """Computes a visit. Returns dict(summe, rest, drin, bust, check). Darts after a bust/check are invalid."""
    r, d = remainder, is_in
    for i, f in enumerate(darts):
        v = dart_points(f)
        if not d:
            if f['m'] == 2:
                d = True
            else:
                v = 0
        if v == 0:
            continue
        new_remainder = r - v
        is_last = i == len(darts) - 1
        if new_remainder < 0 or (new_remainder == 0 and not can_finish(f, out)) or 0 < new_remainder < min_finish(out):
            if not is_last:
                raise ValueError('Darts nach einem Bust')
            return {'summe': 0, 'rest': remainder, 'drin': is_in, 'bust': True, 'check': False}
        if new_remainder == 0:
            if not is_last:
                raise ValueError('Darts nach dem Check')
            return {'summe': remainder, 'rest': 0, 'drin': d, 'bust': False, 'check': True}
        r = new_remainder
    return {'summe': remainder - r, 'rest': r, 'drin': d, 'bust': False, 'check': False}


def new_state(e, first_thrower):
    s = e['start']
    return {'rest': [s, s], 'drin': [e['inn'] != 'double'] * 2, 'legs': [0, 0], 'sets': [0, 0], 'legs_gesamt': [0, 0],
            'leg': 1, 'starter': first_thrower, 'dran': first_thrower, 'ende': False, 'sieger': None}


def replay(e, first_thrower, visits, rule=RULE_NEW):
    """Replays all visits under the rule version of the match. Raises ValueError on an invalid sequence. Returns (stand, results)."""
    st, results = new_state(e, first_thrower), []
    for a in visits:
        if st['ende']:
            raise ValueError('Match ist beendet')
        p = a['spieler']
        if p != st['dran']:
            raise ValueError('Nicht am Zug')
        r = score_visit(st['rest'][p], st['drin'][p], a['darts'], e['out'], e['inn'])
        results.append(dict(r, spieler=p, leg=st['leg'], rest_vor=st['rest'][p], drin_vor=st['drin'][p]))
        if r['check']:
            st['legs'][p] += 1
            st['legs_gesamt'][p] += 1
            finished = False
            next_starter = 1 - st['starter']
            if e['sets']:
                if st['legs'][p] >= e['legs']:
                    if rule == RULE_NEW:
                        # The starter changes every leg, so the first starter of this set is the current one minus the earlier legs.
                        # A new set starts with the seat after it.
                        next_starter = (st['starter'] - sum(st['legs']) + 2) % 2
                    st['sets'][p] += 1
                    st['legs'] = [0, 0]
                    finished = st['sets'][p] >= e['sets']
            else:
                finished = st['legs'][p] >= e['legs']
            if finished:
                st['ende'], st['sieger'], st['rest'][p] = True, p, 0
                continue
            st['leg'] += 1
            st['starter'] = next_starter
            st['dran'] = st['starter']
            st['rest'] = [e['start'], e['start']]
            st['drin'] = [e['inn'] != 'double'] * 2
        else:
            st['rest'][p], st['drin'][p] = (st['rest'][p], st['drin'][p]) if r['bust'] else (r['rest'], r['drin'])
            st['dran'] = 1 - p
    return st, results


def validate_rule(v):
    """Rule version stated by a client, limited to RULE_AGREED_MAX: missing means the old rule; anything but a known integer is rejected."""
    if v is None:
        return RULE_OLD
    if not _int(v, RULE_OLD, RULE_NEW):
        raise ValueError
    return min(v, RULE_AGREED_MAX)


def validate_settings(v):
    if not isinstance(v, dict):
        raise ValueError
    e = {'start': v.get('start', 501), 'out': v.get('out', 'double'), 'inn': v.get('inn', 'straight'),
         'legs': v.get('legs', 3), 'sets': v.get('sets', 0)}
    if not _int(e['start'], 1, 10 ** 4) or e['start'] not in START_VALUES or e['out'] not in OUTS or e['inn'] not in INS \
            or not _int(e['legs'], 1, 9) or not _int(e['sets'], 0, 9):
        raise ValueError
    return e


def max_visits(e):
    """Visits per match, after which it is aborted: derived from the settings, so long matches do not fail."""
    legs = 2 * e['legs'] - 1
    if e['sets']:
        legs *= 2 * e['sets'] - 1
    return max(MIN_VISITS, legs * VISITS_PER_LEG)


def validate_dart(f):
    if not isinstance(f, dict):
        raise ValueError
    n, m, x, y = f.get('n'), f.get('m'), f.get('x'), f.get('y')
    if not (_int(n, 0, 25) and (n <= 20 or n == 25) and _int(m, 0, 3) and (n == 0) == (m == 0) and not (n == 25 and m == 3)):
        raise ValueError
    if (x is not None and not _number(x, -250, 250)) or (y is not None and not _number(y, -250, 250)):
        raise ValueError
    return {'n': n, 'm': m, 'x': None if x is None else round(float(x), 1), 'y': None if y is None else round(float(y), 1)}


def validate_darts(v):
    if not isinstance(v, list) or not 1 <= len(v) <= 3:
        raise ValueError
    return [validate_dart(f) for f in v]


def validate_complete(darts, r):
    """A visit has exactly 3 darts unless it ends with a bust or check-out."""
    if len(darts) != 3 and not (r['bust'] or r['check']):
        raise ValueError('Eine Aufnahme hat genau 3 Darts, außer bei Bust oder Check-out')


# ---------- Stored matches ----------
Played = namedtuple('Played', 'settings visits state results')


def select_matches(db, condition, params):
    """Stored matches for a condition written in this module; every value goes through params.
    The JSON columns come as bytes: invalid UTF-8 then fails in stored_json for this one match and not in the query for all of them."""
    query = f"""SELECT id, von, an, CAST(einstellungen AS BLOB) AS einstellungen, status, anwurf, CAST(aufnahmen AS BLOB) AS aufnahmen,
      sieger, erstellt, geaendert, regel FROM online_matches WHERE {condition}"""
    return db.execute(query, params)  # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query -- fixed conditions, values are bound


def stored_json(raw):
    """Parses stored JSON (bytes or text). Raises ValueError if it is damaged, also for invalid UTF-8 and too deep nesting."""
    try:
        return json.loads(raw)
    except RecursionError:
        raise ValueError


def stored_settings(m):
    """Settings of a stored match. Raises ValueError if they are damaged. Unknown keys are ignored (a newer version may add some)."""
    e = stored_json(m['einstellungen'])
    if not isinstance(e, dict) or not SETTINGS_KEYS <= e.keys():
        raise ValueError
    return validate_settings(e)


def stored_visits(m):
    """Visits of a stored match. Raises ValueError if their structure is damaged."""
    visits = stored_json(m['aufnahmen'])
    if not isinstance(visits, list) or not all(isinstance(a, dict) and _int(a.get('spieler'), 0, 1) for a in visits):
        raise ValueError
    return [dict(a, darts=validate_darts(a.get('darts'))) for a in visits]


def stored_visit_number(event):
    """Number of the visit a stored event belongs to. Raises ValueError if the event is damaged."""
    payload = stored_json(event['daten'])
    if not isinstance(payload, dict) or not _int(payload.get('nr'), 0, SINCE_MAX):
        raise ValueError
    return payload['nr']


def stored_match(m):
    """Loads and replays a stored match. Raises ValueError if it is damaged: broken JSON, wrong structure or an invalid sequence.
    The structure is checked first, so any other exception in here is a programming error and stays visible."""
    if not isinstance(m['erstellt'], int):   # SQLite keeps text in an integer column
        raise ValueError
    e, visits = stored_settings(m), stored_visits(m)
    return Played(e, visits, *replay(e, m['anwurf'], visits, m['regel']))


# ---------- Statistics record (same format as the client's X01 report, see konto.js melde) ----------
def distance_to_double(x, y, n):
    """Distance of a throw to the target double in mm (board as in x01.html: 20 on top, double ring 162–170 mm, bull double 6.35 mm)."""
    if x is None or y is None:
        return None
    r = math.hypot(x, y)
    if n == 25:
        return max(0.0, r - 6.35)
    centre = BOARD.index(n) * 18
    angle = (math.degrees(math.atan2(y, x)) + 90) % 360
    if abs((angle - centre + 540) % 360 - 180) <= 9:
        return max(0.0, 162 - r, r - 170)
    best = math.inf
    for edge in (centre - 9, centre + 9):
        w = math.radians(edge - 90)
        ux, uy = math.cos(w), math.sin(w)
        t = max(162, min(170, x * ux + y * uy))
        best = min(best, math.hypot(x - ux * t, y - uy * t))
    return best


def dart_progress(remainder, is_in, darts, out):
    """Per dart (remainder before, whether it is the check-out dart). Computes like score_visit, without validating."""
    r, d, result = remainder, is_in, []
    for f in darts:
        v = dart_points(f)
        if not d:
            if f['m'] == 2:
                d = True
            else:
                v = 0
        result.append((r, v != 0 and r - v == 0 and can_finish(f, out)))
        if v:
            r -= v
    return result


def statistics_record(mid, e, names, accounts, visit_list, results, st, winner, times, start, end):
    """Builds the game record (format of check_game) from the checked visits. There are no bots online."""
    y = [{'darts': 0, 'punkte': 0, 'first9_punkte': 0, 'first9_darts': 0, 'doppel_darts': 0, 'doppel_treffer': 0,
          'hoechstes_finish': 0} for _ in range(2)]
    throws, by_player, leg_visits = [], ([], []), {}
    for i, (a, r) in enumerate(zip(visit_list, results)):
        p, z = r['spieler'], times.get(i, end)
        n_darts = len(a['darts']) if r['check'] else 3   # Bust and missed throws count as a full visit (as in the client)
        leg_visits[(r['leg'], p)] = leg_visits.get((r['leg'], p), 0) + 1
        y[p]['darts'] += n_darts
        y[p]['punkte'] += r['summe']
        if leg_visits[(r['leg'], p)] <= 3:
            y[p]['first9_punkte'] += r['summe']
            y[p]['first9_darts'] += n_darts
        if r['check']:
            y[p]['hoechstes_finish'] = max(y[p]['hoechstes_finish'], r['summe'])
        by_player[p].append({'spieler': p, 'summe': r['summe'], 'darts': n_darts, 'bust': r['bust'], 'zeit': z})
        for f, (before_value, check) in zip(a['darts'], dart_progress(r['rest_vor'], r['drin_vor'], a['darts'], e['out'])):
            w = {'nr': len(throws), 'spieler': p, 'x': f['x'], 'y': f['y'], 'n': f['n'], 'm': f['m'], 'zeit': z,
                 'aufnahme': None, 'rest': before_value, 'check': check, 'ziel_n': None, 'ziel_m': None, 'abstand_mm': None}
            if e['out'] != 'single' and (before_value == 50 or (2 <= before_value <= 40 and before_value % 2 == 0)):   # straight onto a double
                target_n = 25 if before_value == 50 else before_value // 2
                hit = f['n'] == target_n and f['m'] == 2
                distance = 0.0 if hit else distance_to_double(f['x'], f['y'], target_n)
                w.update(ziel_n=target_n, ziel_m=2, abstand_mm=None if distance is None else round(min(500.0, distance), 1))
                y[p]['doppel_darts'] += 1
                y[p]['doppel_treffer'] += int(hit)
            throws.append(w)
    visits = [dict(a, nr=k) for k, a in enumerate(by_player[0] + by_player[1])]
    players = []
    for p in (0, 1):
        result_p = dict(y[p], legs_gewonnen=st['legs_gesamt'][p], sets_gewonnen=st['sets'][p], sieg=winner == p)
        players.append({'name': names[p][:40], 'konto': accounts[p], 'bot': False, 'stufe': None, 'ergebnis': result_p})
    settings = {k: e[k] for k in ('start', 'out', 'inn', 'legs', 'sets')}
    return {'id': mid, 'spiel': 'x01', 'modus': f"{e['start']} {e['out'].upper()}-OUT ONLINE", 'start': start, 'ende': end,
            'einstellungen': settings, 'ergebnis': {}, 'spieler': players, 'wuerfe': throws, 'aufnahmen': visits}


class Online:
    def __init__(self, app, error_class, now):
        self.app, self.F, self.now = app, error_class, now
        self.cond = threading.Condition()
        self.polls, self.poll_lock = {}, threading.Lock()
        self.last_run = 0
        self.damaged_logged, self.damaged_lock = set(), threading.Lock()

    # ----- Database -----
    def migriere(self, db):
        db.executescript('''
        CREATE TABLE IF NOT EXISTS online_matches(id TEXT PRIMARY KEY, von TEXT NOT NULL, an TEXT NOT NULL,
          einstellungen TEXT NOT NULL, status TEXT NOT NULL, anwurf INTEGER NOT NULL DEFAULT 0,
          aufnahmen TEXT NOT NULL DEFAULT '[]', sieger INTEGER, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL,
          regel INTEGER NOT NULL DEFAULT 1);
        CREATE INDEX IF NOT EXISTS online_an ON online_matches(an, status);
        CREATE INDEX IF NOT EXISTS online_von ON online_matches(von, status);
        CREATE INDEX IF NOT EXISTS online_status_erstellt ON online_matches(status, erstellt);
        CREATE INDEX IF NOT EXISTS online_status_geaendert ON online_matches(status, geaendert);
        CREATE TABLE IF NOT EXISTS online_ereignisse(match TEXT NOT NULL, nr INTEGER NOT NULL, konto TEXT, art TEXT NOT NULL,
          daten TEXT NOT NULL, zeit INTEGER NOT NULL, PRIMARY KEY(match, nr));''')
        db.execute('BEGIN IMMEDIATE')   # look and change under one lock: two simultaneous starts do not add the column twice
        try:
            if 'regel' not in [c['name'] for c in db.execute('PRAGMA table_info(online_matches)')]:   # database from before the rule version
                db.execute('ALTER TABLE online_matches ADD COLUMN regel INTEGER NOT NULL DEFAULT 1')
            db.execute('COMMIT')
        except BaseException:
            db.execute('ROLLBACK')
            raise

    def event(self, db, mid, account, event_type, payload):
        z = db.execute('SELECT COALESCE(MAX(nr), 0) AS n FROM online_ereignisse WHERE match=?', (mid,)).fetchone()
        nr = z['n'] + 1
        encoded = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
        db.execute('INSERT INTO online_ereignisse VALUES(?,?,?,?,?,?)', (mid, nr, account, event_type, encoded, self.now()))
        if account:
            self.app.count_new(db, account, len(encoded.encode()))
        return nr

    def wake(self):
        with self.cond:
            self.cond.notify_all()

    def cleanup(self, db, mid=None):
        """Close expired invitations and inactive matches, delete old data.
        Without mid at most once per minute for all matches; with mid at once for this one match only (primary key)."""
        t = self.now()
        if mid is None:
            if t - self.last_run < CLEANUP_MS:
                return
            self.last_run = t
        only_clause, only_params = ('AND id=?', (mid,)) if mid else ('', ())
        expired = db.execute(f"SELECT id FROM online_matches WHERE status='eingeladen' AND erstellt<? {only_clause}",
                          (t - INVITATION_MS, *only_params)).fetchall()
        inactive = select_matches(db, f"status='laeuft' AND geaendert<? {only_clause}", (t - INACTIVE_MS, *only_params)).fetchall()
        if expired or inactive:
            self._close(db, t, expired, inactive)
        if mid is None:
            self._delete(db, t)

    def _close(self, db, t, expired, inactive):
        db.execute('BEGIN IMMEDIATE')
        for r in expired:   # Repeat the condition in the UPDATE: the match may have changed between SELECT and lock
            if db.execute("UPDATE online_matches SET status='abgelaufen', geaendert=? WHERE id=? AND status='eingeladen' AND erstellt<?",
                          (t, r['id'], t - INVITATION_MS)).rowcount:
                self.event(db, r['id'], None, 'abgelaufen', {})
        for m in inactive:
            db.execute('SAVEPOINT one_match')
            try:
                self._abort_inactive(db, m, t)
            except ValueError:   # damage the readers did not skip: only this match stays as it was, the others are closed
                db.execute('ROLLBACK TO one_match')
                self.log_damaged(m['id'])
            db.execute('RELEASE one_match')
        db.execute('COMMIT')
        self.wake()

    def _abort_inactive(self, db, m, t):
        if db.execute("UPDATE online_matches SET status='abgebrochen', geaendert=? WHERE id=? AND status='laeuft' AND geaendert<?",
                      (t, m['id'], t - INACTIVE_MS)).rowcount:
            self.event(db, m['id'], None, 'abgebrochen', {'grund': 'inaktiv'})
            # `m` was read before the write lock: a player may have been renamed since (allowed once a match is abandoned)
            self.write_stored_statistics(db, select_matches(db, 'id=?', (m['id'],)).fetchone(), None, t)

    def _delete(self, db, t):
        """Delete events of finished matches after 24 h, the matches themselves after 30 days."""
        placeholders = ','.join('?' * len(END_STATUS))
        db.execute(f'DELETE FROM online_ereignisse WHERE match IN (SELECT id FROM online_matches WHERE status IN ({placeholders}) AND geaendert<?)',
                   (*END_STATUS, t - EVENT_RETENTION_MS))
        db.execute(f'DELETE FROM online_matches WHERE status IN ({placeholders}) AND geaendert<?', (*END_STATUS, t - MATCH_RETENTION_MS))

    def leave_all(self, db, account):
        """Inside a running transaction (account deletion): running matches end as given up with the opponent as winner (statistics as
        for a resignation), own open invitations are withdrawn, received ones declined. The caller commits and calls wake()."""
        t = self.now()
        for m in select_matches(db, "(von=? OR an=?) AND status IN ('laeuft', 'eingeladen')", (account, account)).fetchall():
            if m['status'] == 'laeuft':
                winner = 1 if account == m['von'] else 0
                db.execute("UPDATE online_matches SET status='aufgegeben', sieger=?, geaendert=? WHERE id=?", (winner, t, m['id']))
                self.event(db, m['id'], account, 'ende', {'grund': 'aufgegeben', 'sieger': winner})
                self.write_stored_statistics(db, m, winner, t)
            else:
                status = 'zurueckgezogen' if account == m['von'] else 'abgelehnt'
                db.execute('UPDATE online_matches SET status=?, geaendert=? WHERE id=?', (status, t, m['id']))
                self.event(db, m['id'], account, status, {})

    def log_damaged(self, mid):
        """One log line per match and process with nothing but the ID: clients poll, so a damaged match would otherwise fill the log."""
        with self.damaged_lock:
            if mid in self.damaged_logged or len(self.damaged_logged) >= DAMAGED_LOGGED_MAX:
                return
            self.damaged_logged.add(mid)
        print(f'online match {mid}: stored data is damaged', file=sys.stderr)

    def readable_settings(self, m):
        """Settings for display: the defaults if the stored ones are damaged."""
        try:
            return stored_settings(m)
        except ValueError:
            self.log_damaged(m['id'])
            return validate_settings({})

    def readable_match(self, m):
        """The match for display: without visits if its stored data is damaged, instead of failing for both players."""
        try:
            return stored_match(m)
        except ValueError:
            self.log_damaged(m['id'])
            e = self.readable_settings(m)
            return Played(e, [], new_state(e, m['anwurf']), [])

    def write_stored_statistics(self, db, m, winner, t):
        """Statistics of a match that ends with the stored visits. A damaged match ends without, so cleanup and account deletion go on."""
        try:
            played = stored_match(m)
        except ValueError:
            self.log_damaged(m['id'])
            return
        self.write_statistics(db, m, played, winner, t)

    def write_statistics(self, db, m, played, winner, t):
        """Writes the statistics record of both accounts from the checked visits (inside the running transaction).
        The game ID is the match ID; the client does not report online matches itself (the API rejects them)."""
        if not played.visits or db.execute('SELECT 1 FROM spiele WHERE id=?', (m['id'],)).fetchone():
            return
        times, start = {}, m['erstellt']
        for z in db.execute("SELECT art, CAST(daten AS BLOB) AS daten, zeit FROM online_ereignisse "
                            "WHERE match=? AND art IN ('start','aufnahme','korrektur') AND typeof(zeit)='integer' ORDER BY nr", (m['id'],)):
            if z['art'] == 'start':
                start = z['zeit']
                continue
            try:
                times[stored_visit_number(z)] = z['zeit']
            except ValueError:   # without its time the visit counts as thrown at the end
                self.log_damaged(m['id'])
        accounts = [m['von'], m['an']]
        s = statistics_record(m['id'], played.settings, [self.display_name(db, k) for k in accounts], accounts, played.visits, played.results,
                              played.state, winner, times, start, max(start, t))
        self.app.write_game(db, s, 'online')

    def display_name(self, db, account):
        z = db.execute('SELECT anzeigename FROM konten WHERE name=?', (account,)).fetchone()
        return z['anzeigename'] if z else account

    def load(self, db, mid, me):
        if not isinstance(mid, str) or not ID_RE.match(mid):
            raise self.F(404, 'Match nicht gefunden.')
        m = select_matches(db, 'id=?', (mid,)).fetchone()
        if not m:
            raise self.F(404, 'Match nicht gefunden.')
        if me['name'] not in (m['von'], m['an']):   # admins too only as participants: giving up/throwing need the own player index
            raise self.F(403, 'Nur Beteiligte.')
        return m

    def view(self, db, m, me):
        e, visit_list, st, results = self.readable_match(m)
        last_nr = db.execute('SELECT COALESCE(MAX(nr), 0) AS n FROM online_ereignisse WHERE match=?', (m['id'],)).fetchone()['n']
        accounts = [m['von'], m['an']]
        return {'id': m['id'], 'status': m['status'], 'ich': accounts.index(me['name']) if me['name'] in accounts else None,
                'spieler': [{'konto': k, 'anzeigename': self.display_name(db, k)} for k in accounts],
                'einstellungen': e, 'anwurf': m['anwurf'], 'regel': m['regel'], 'erstellt': m['erstellt'], 'geaendert': m['geaendert'],
                'aufnahmen': [dict(a, **{k: r[k] for k in ('summe', 'bust', 'check', 'rest', 'leg')}) for a, r in zip(visit_list, results)],
                'stand': st, 'sieger': m['sieger'], 'ereignis_nr': last_nr,
                'grund': 'limit' if m['status'] == 'abgebrochen' and len(visit_list) >= max_visits(e) else None}

    # ----- Dispatch -----
    def dispatch(self, h, db, me, method, path, q):
        F = self.F
        self.cleanup(db)
        if method in ('POST', 'PUT', 'DELETE'):
            if not self.app.limits_account.erlaubt('ow:' + me['name'], 60, WRITES_PER_MINUTE):
                raise F(429, 'Zu viele Anfragen.', {'Retry-After': '20'})
        if path == '/einladen' and method == 'POST':
            return self.invite(h, db, me)
        if path == '/offen' and method == 'GET':
            return self.list_open(db, me)
        m = re.fullmatch(r'/([a-f0-9]{32})(?:/([a-z]+))?', path)
        if not m:
            raise F(404, 'Nicht gefunden.')
        mid, action = m.group(1), m.group(2)
        self.cleanup(db, mid)
        if action is None and method == 'GET':
            return 200, self.view(db, self.load(db, mid, me), me), None
        if action == 'ereignisse' and method == 'GET':
            return self.events(db, me, mid, q)
        if method != 'POST':
            raise F(405, 'Methode nicht erlaubt.')
        b = h.body()
        if not isinstance(b, dict):
            raise F(400, 'Body muss ein Objekt sein.')
        fn = {'annehmen': self.accept, 'ablehnen': self.decline, 'aufgeben': self.resign, 'dart': self.dart,
              'aufnahme': self.visit, 'korrektur': self.correction}.get(action)
        if not fn:
            raise F(404, 'Nicht gefunden.')
        return fn(db, me, mid, b)

    # ----- Invitations -----
    def invite(self, h, db, me):
        F = self.F
        if not self.app.limits_account.erlaubt('oe:' + me['name'], 60, INVITES_PER_MINUTE):
            raise F(429, 'Zu viele Einladungen, bitte kurz warten.', {'Retry-After': '30'})
        self.app.check_storage(db)
        b = h.body()
        invitee = b.get('an') if isinstance(b, dict) else None
        if not isinstance(invitee, str) or not NAME_RE.match(invitee) or invitee == me['name']:
            raise F(400, 'Gegner ungültig.')
        try:
            e = validate_settings(b.get('einstellungen') or {})
        except ValueError:
            raise F(400, 'Einstellungen ungültig.')
        try:
            rule = validate_rule(b.get('regel'))
        except ValueError:
            raise F(400, 'Regel ungültig.')
        self.app.new_total.get(db)   # computed before the write lock, the quota check inside it takes the value from memory
        db.execute('BEGIN IMMEDIATE')
        # No account lookup: unknown, inactive and non-friend accounts answer the same
        if not (profil.are_friends(db, me['name'], invitee)
                and db.execute('SELECT 1 FROM konten WHERE name=? AND aktiv=1', (invitee,)).fetchone()):
            db.execute('ROLLBACK')
            raise F(404, 'Einladung nur an Freunde möglich.')
        self._check_quota(db, [me['name']])
        mid, t = secrets.token_hex(16), self.now()
        fresh_since = t - INVITATION_MS   # expired invitations do not count, even if the cleanup has not closed them yet
        if self.count_open_matches(db, me['name'], t) >= ONLINE_MATCHES_MAX:
            db.execute('ROLLBACK')
            raise F(429, 'Zu viele offene Online-Matches.')
        if self.count_open_matches(db, invitee, t) >= ONLINE_MATCHES_MAX:   # a friend: the information is harmless
            db.execute('ROLLBACK')
            raise F(409, 'Dein Freund hat gerade zu viele offene Matches.')
        n = db.execute("SELECT COUNT(*) AS n FROM online_matches WHERE von=? AND status='eingeladen' AND erstellt>=?",
                       (me['name'], fresh_since)).fetchone()['n']
        if n >= OPEN_INVITATIONS_MAX:
            db.execute('ROLLBACK')
            raise F(429, 'Zu viele offene Einladungen.')
        if db.execute("SELECT 1 FROM online_matches WHERE status='eingeladen' AND erstellt>=? AND ((von=? AND an=?) OR (von=? AND an=?))",
                      (fresh_since, me['name'], invitee, invitee, me['name'])).fetchone():
            db.execute('ROLLBACK')
            raise F(409, 'Zwischen euch gibt es schon eine offene Einladung.')
        db.execute('INSERT INTO online_matches(id, von, an, einstellungen, status, anwurf, aufnahmen, erstellt, geaendert, regel) '
                   "VALUES(?,?,?,?,'eingeladen',0,'[]',?,?,?)", (mid, me['name'], invitee, json.dumps(e), t, t, rule))
        self.event(db, mid, me['name'], 'einladung', {'von': me['name'], 'an': invitee})
        db.execute('COMMIT')
        self.wake()
        return 201, self.view(db, self.load(db, mid, me), me), None

    def count_open_matches(self, db, account, t):
        """Slots of the account: running matches (as inviter or invitee) and own, still fresh outgoing invitations.
        Incoming invitations occupy no slot, otherwise friends could block the account with invitations.
        Expired invitations do not count, even if the cleanup has not closed them yet."""
        return db.execute("SELECT COUNT(*) AS n FROM online_matches WHERE (status='laeuft' AND (von=? OR an=?)) "
                          "OR (status='eingeladen' AND von=? AND erstellt>=?)",
                          (account, account, account, t - INVITATION_MS)).fetchone()['n']

    def list_open(self, db, me):
        rows = select_matches(db, "(von=? OR an=?) AND (status='laeuft' OR (status='eingeladen' AND erstellt>=?)) "
                              'ORDER BY erstellt DESC LIMIT 20', (me['name'], me['name'], self.now() - INVITATION_MS)).fetchall()
        result = {'eingehend': [], 'ausgehend': [], 'laufend': []}
        for m in rows:
            brief = {'id': m['id'], 'von': {'konto': m['von'], 'anzeigename': self.display_name(db, m['von'])},
                    'an': {'konto': m['an'], 'anzeigename': self.display_name(db, m['an'])},
                    'einstellungen': self.readable_settings(m), 'erstellt': m['erstellt'],
                    'laeuft_ab': m['erstellt'] + INVITATION_MS if m['status'] == 'eingeladen' else None}
            if m['status'] == 'laeuft':
                result['laufend'].append(brief)
            elif m['an'] == me['name']:
                result['eingehend'].append(brief)
            else:
                result['ausgehend'].append(brief)
        return 200, result, None

    def change_status(self, db, mid, me, allowed, who, new_status, event_type, payload=None, extra_sql='', extra_values=(), after=None, before=None):
        db.execute('BEGIN IMMEDIATE')
        m = self.load(db, mid, me)
        if m['status'] not in allowed or (who and me['name'] != m[who]):
            db.execute('ROLLBACK')
            raise self.F(409, 'Das geht in diesem Zustand nicht.')
        if before:
            before(m)
        db.execute(f'UPDATE online_matches SET status=?, geaendert=?{extra_sql} WHERE id=?', (new_status, self.now(), *extra_values, mid))
        self.event(db, mid, me['name'], event_type, payload or {})
        if after:
            after(m)
        db.execute('COMMIT')
        self.wake()
        return 200, self.view(db, self.load(db, mid, me), me), None

    def accept(self, db, me, mid, b):
        first_thrower = secrets.randbelow(2)
        try:
            rule = validate_rule(b.get('regel'))
        except ValueError:
            raise self.F(400, 'Regel ungültig.')
        self.app.new_total.get(db)   # before the write lock, see invite()
        # The invitation holds the rule the inviter knows; the match keeps it only if the invitee knows it as well
        return self.change_status(db, mid, me, OPEN_STATUS, 'an', 'laeuft', 'start', {'anwurf': first_thrower},
                                   ', anwurf=?, regel=MIN(regel, ?)', (first_thrower, rule),
                                   before=lambda m: self._check_start(db, me['name'], m['von']))

    def _check_quota(self, db, accounts, inviter=None):
        try:
            self.app.check_match_start(db, accounts, inviter)
        except self.F:
            db.execute('ROLLBACK')
            raise

    def _check_start(self, db, account, inviter):
        self._check_slots(db, account)
        self._check_quota(db, [account, inviter], inviter)

    def _check_slots(self, db, account):
        """On accepting: the slots of the accepting player must not reach the limit (the accepted invitation is incoming and does not count)."""
        if self.count_open_matches(db, account, self.now()) >= ONLINE_MATCHES_MAX:
            db.execute('ROLLBACK')
            raise self.F(429, 'Zu viele offene Online-Matches.')

    def decline(self, db, me, mid, b):
        m = self.load(db, mid, me)
        if me['name'] == m['von']:   # withdraw own invitation
            return self.change_status(db, mid, me, OPEN_STATUS, 'von', 'zurueckgezogen', 'zurueckgezogen')
        return self.change_status(db, mid, me, OPEN_STATUS, 'an', 'abgelehnt', 'abgelehnt')

    def resign(self, db, me, mid, b):
        m = self.load(db, mid, me)
        winner = 1 if me['name'] == m['von'] else 0
        return self.change_status(db, mid, me, RUNNING_STATUS + OPEN_STATUS, None, 'aufgegeben', 'ende',
                                   {'grund': 'aufgegeben', 'sieger': winner}, ', sieger=?', (winner,),
                                   lambda old: self.write_stored_statistics(db, old, winner, self.now()))

    # ----- Moves -----
    def _running(self, db, mid, me):
        """The running match of a move, inside an open write transaction. The storage checks come first, without the write lock."""
        self.app.check_storage(db)
        m = self.load(db, mid, me)
        self.app.check_match_size(db, mid, (m['von'], m['an']))
        db.execute('BEGIN IMMEDIATE')
        m = self.load(db, mid, me)
        if m['status'] != 'laeuft':
            db.execute('ROLLBACK')
            raise self.F(409, 'Das Match läuft nicht.')
        try:
            played = stored_match(m)
        except ValueError:   # damaged: it can still be given up
            db.execute('ROLLBACK')
            self.log_damaged(mid)
            raise self.F(409, 'Das geht in diesem Zustand nicht.')
        return m, played, [m['von'], m['an']].index(me['name'])

    def dart(self, db, me, mid, b):
        """Live display: a single dart of the running visit (not binding, only for the opponent)."""
        F = self.F
        _, played, idx = self._running(db, mid, me)
        visit_list = played.visits
        try:
            d = validate_dart(b.get('dart'))
        except ValueError:
            db.execute('ROLLBACK')
            raise F(400, 'Dart ungültig.')
        if played.state['dran'] != idx or b.get('nr') != len(visit_list) or not _int(b.get('i'), 0, 2):
            db.execute('ROLLBACK')
            raise F(409, 'Nicht am Zug.')
        nr = self.event(db, mid, me['name'], 'dart', {'nr': len(visit_list), 'i': b['i'], 'spieler': idx, 'dart': d})
        db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (self.now(), mid))
        db.execute('COMMIT')
        self.wake()
        return 200, {'ok': True, 'ereignis': nr}, None

    def visit(self, db, me, mid, b):
        F = self.F
        m, played, idx = self._running(db, mid, me)
        e, visit_list = played.settings, played.visits
        try:
            darts = validate_darts(b.get('darts'))
        except ValueError:
            db.execute('ROLLBACK')
            raise F(400, 'Darts ungültig.')
        nr = b.get('nr')
        if nr == len(visit_list) - 1 and visit_list and visit_list[-1]['spieler'] == idx and visit_list[-1]['darts'] == darts:   # sent twice
            db.execute('ROLLBACK')
            return 200, self.view(db, m, me), None
        if nr != len(visit_list):
            db.execute('ROLLBACK')
            raise F(409, 'Aufnahme-Nummer passt nicht, bitte Stand neu laden.')
        new_visits = visit_list + [{'spieler': idx, 'darts': darts}]
        try:
            st, results = replay(e, m['anwurf'], new_visits, m['regel'])
        except ValueError as x:
            db.execute('ROLLBACK')
            raise F(409, f'Aufnahme ungültig: {x}.')
        self._three_darts(db, darts, results)
        return self._save(db, me, m, Played(e, new_visits, st, results), 'aufnahme')

    def correction(self, db, me, mid, b):
        """Replace the own last visit as long as the opponent has not thrown a dart yet."""
        F = self.F
        m, played, idx = self._running(db, mid, me)
        e, visit_list = played.settings, played.visits
        try:
            darts = validate_darts(b.get('darts'))
        except ValueError:
            db.execute('ROLLBACK')
            raise F(400, 'Darts ungültig.')
        if not visit_list or b.get('nr') != len(visit_list) - 1 or visit_list[-1]['spieler'] != idx:
            db.execute('ROLLBACK')
            raise F(409, 'Nur die eigene letzte Aufnahme ist korrigierbar.')
        opponent = db.execute("SELECT 1 FROM online_ereignisse WHERE match=? AND art='dart' AND konto<>? AND nr>("
                            "SELECT COALESCE(MAX(nr),0) FROM online_ereignisse WHERE match=? AND art IN ('aufnahme','korrektur'))",
                            (mid, me['name'], mid)).fetchone()
        if opponent:
            db.execute('ROLLBACK')
            raise F(409, 'Der Gegner hat schon geworfen.')
        new_visits = visit_list[:-1] + [{'spieler': idx, 'darts': darts}]
        try:
            st, results = replay(e, m['anwurf'], new_visits, m['regel'])
        except ValueError as x:
            db.execute('ROLLBACK')
            raise F(409, f'Korrektur ungültig: {x}.')
        self._three_darts(db, darts, results)
        return self._save(db, me, m, Played(e, new_visits, st, results), 'korrektur')

    def _three_darts(self, db, darts, results):
        try:
            validate_complete(darts, results[-1])
        except ValueError as x:
            db.execute('ROLLBACK')
            raise self.F(400, f'Darts ungültig: {x}.')

    def _save(self, db, me, m, played, event_type):
        mid, t = m['id'], self.now()
        e, new_visits, st, results = played
        limit = not st['ende'] and len(new_visits) >= max_visits(e)   # too many visits without a winner: abort the match
        status, winner = ('beendet', st['sieger']) if st['ende'] else (('abgebrochen', None) if limit else ('laeuft', None))
        db.execute('UPDATE online_matches SET aufnahmen=?, status=?, sieger=?, geaendert=? WHERE id=?',
                   (json.dumps(new_visits, separators=(',', ':')), status, winner, t, mid))
        a = dict(new_visits[-1], **{k: results[-1][k] for k in ('summe', 'bust', 'check', 'rest', 'leg')})
        nr = self.event(db, mid, me['name'], event_type, {'nr': len(new_visits) - 1, 'aufnahme': a, 'stand': st})
        db.execute("DELETE FROM online_ereignisse WHERE match=? AND art='dart' AND nr<?", (mid, nr))   # Live darts are outdated afterwards
        if st['ende']:
            self.event(db, mid, None, 'ende', {'grund': 'gewonnen', 'sieger': winner, 'stand': st})
        elif limit:
            self.event(db, mid, None, 'abgebrochen', {'grund': 'limit'})
        if st['ende'] or limit:
            self.write_statistics(db, m, played, winner, t)
        db.execute('COMMIT')
        self.wake()
        m2 = select_matches(db, 'id=?', (mid,)).fetchone()
        return 200, self.view(db, m2, me), None

    # ----- Long poll -----
    def events(self, db, me, mid, q):
        F = self.F
        self.load(db, mid, me)
        try:
            since = int(q.get('seit', '0'))
            wait_s = min(POLL_MAX_S, max(0, int(q.get('warte', str(POLL_MAX_S)))))
        except ValueError:
            raise F(400, 'Parameter ungültig.')
        if not 0 <= since <= SINCE_MAX:
            raise F(400, 'Parameter ungültig.')
        with self.poll_lock:
            n = self.polls.get(me['name'], 0)
            if n >= POLLS_PER_ACCOUNT:
                raise F(429, 'Zu viele offene Verbindungen.', {'Retry-After': '5'})
            self.polls[me['name']] = n + 1
        try:
            deadline = time.monotonic() + wait_s
            while True:
                rows = db.execute('SELECT nr, konto, art, daten, zeit FROM online_ereignisse WHERE match=? AND nr>? ORDER BY nr LIMIT 200',
                                  (mid, since)).fetchall()
                time_left = deadline - time.monotonic()
                if rows or time_left <= 0:
                    break
                with self.cond:
                    self.cond.wait(timeout=min(time_left, 5))
            return 200, {'ereignisse': [{'nr': r['nr'], 'konto': r['konto'], 'art': r['art'], 'daten': json.loads(r['daten']),
                                         'zeit': r['zeit']} for r in rows]}, None
        finally:
            with self.poll_lock:
                self.polls[me['name']] -= 1
                if not self.polls[me['name']]:
                    del self.polls[me['name']]
