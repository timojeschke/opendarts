# SPDX-License-Identifier: AGPL-3.0-or-later
"""Key figures for the admin page (own module, only mounted in darts_api.py). Standard library only.

Totals only: the reply never contains an account name, a display name or an account id.

- Matches and darts are counted by the start time of the game, in days of TIME_ZONE.
- Users: konten.letzter_tag holds the last active day of an account, nutzer_tage only the number of
  active accounts per day. No history per account is kept, so an earlier day cannot be traced to a person.

Endpoint: GET /api/verwaltung/zahlen?zeitraum=heute|7|30|alles (admin only, checked by the caller).
"""
import datetime
import re
from zoneinfo import ZoneInfo

Fehler = None
now = None

TIME_ZONE = ZoneInfo('Europe/Berlin')
PERIOD_DAYS = {'heute': 1, '7': 7, '30': 30, 'alles': None}
CHART_DAYS_TODAY = 14             # a single day says nothing as a chart, so today is shown within two weeks
CHART_MONTHS_MAX = 24
X01_MODE_RE = re.compile(r'([0-9]{3,4})(?: .*)?')   # "501 DOUBLE-OUT": the start score, then the way to finish

SCHEMA_7 = '''
BEGIN;
ALTER TABLE konten ADD COLUMN letzter_tag TEXT;
CREATE TABLE nutzer_tage(tag TEXT PRIMARY KEY, anzahl INTEGER NOT NULL);
CREATE INDEX spiele_zeit ON spiele(start);
INSERT OR REPLACE INTO meta VALUES('schema', '7');
COMMIT;'''


def bind(error_class, now_fn):
    """Called from darts_api.py: shared error class and clock."""
    global Fehler, now
    Fehler = error_class
    now = now_fn


def day_of(time_ms):
    return datetime.datetime.fromtimestamp(time_ms / 1000, TIME_ZONE).date()


def day_start(day):
    """First millisecond of a local day (days with a clock change have 23 or 25 hours)."""
    return int(datetime.datetime.combine(day, datetime.time(), TIME_ZONE).timestamp() * 1000)


def mark_active(db, name, time_ms):
    """Counts an account once per day. Called on every authenticated request, writes only on the first one of the day."""
    day = day_of(time_ms).isoformat()
    db.execute('BEGIN IMMEDIATE')
    try:
        changed = db.execute('UPDATE konten SET letzter_tag=? WHERE name=? AND letzter_tag IS NOT ?', (day, name, day)).rowcount
        if changed:
            db.execute('INSERT INTO nutzer_tage(tag, anzahl) VALUES(?, 1) ON CONFLICT(tag) DO UPDATE SET anzahl=anzahl+1', (day,))
        db.execute('COMMIT')
    except BaseException:
        db.execute('ROLLBACK')
        raise


def _count(db, sql, args=()):
    return db.execute(sql, args).fetchone()[0]


def _played(db, first_day, end_day):
    """Matches and darts of the games started from first_day up to, but not including, end_day."""
    span = (day_start(first_day), day_start(end_day))
    return (_count(db, 'SELECT COUNT(*) FROM spiele WHERE start>=? AND start<?', span),
            _count(db, 'SELECT COUNT(*) FROM spiele s JOIN wuerfe w ON w.spiel_id=s.id WHERE s.start>=? AND s.start<?', span))


def _first_game(db, end_day):
    """Day of the oldest game, None without games."""
    first = db.execute('SELECT MIN(start) FROM spiele WHERE start<?', (day_start(end_day),)).fetchone()[0]
    return None if first is None else day_of(first)


def _add_months(month, count):
    index = month.year * 12 + month.month - 1 + count
    return datetime.date(index // 12, index % 12 + 1, 1)


def _chart_bounds(today, days, first_day):
    """Unit and the bar borders (one more border than bars)."""
    if days is not None:
        bars = CHART_DAYS_TODAY if days == 1 else days
        return 'tag', [today + datetime.timedelta(days=n + 1 - bars) for n in range(bars + 1)]
    this_month = today.replace(day=1)
    earliest = max((first_day or today).replace(day=1), _add_months(this_month, 1 - CHART_MONTHS_MAX))
    borders = [earliest]
    while borders[-1] <= this_month:
        borders.append(_add_months(borders[-1], 1))
    return 'monat', borders


def _modes(db, first_day, end_day):
    """Matches per mode, most played first. Only x01 is split by its start score."""
    rows = db.execute("""SELECT spiel, CASE WHEN spiel='x01' THEN modus ELSE '' END AS modus, COUNT(*) AS anzahl FROM spiele
                         WHERE start>=? AND start<? GROUP BY 1, 2""", (day_start(first_day), day_start(end_day))).fetchall()
    counts = {}
    for row in rows:
        start_score = X01_MODE_RE.fullmatch(row['modus'])
        mode = start_score.group(1) if start_score else ''   # the client sends the mode, so free text never gets through
        counts[row['spiel'], mode] = counts.get((row['spiel'], mode), 0) + row['anzahl']
    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return [{'spiel': game, 'modus': mode, 'anzahl': count} for (game, mode), count in ranked]


def _users(db, days, first_day, today):
    """Active accounts of the period plus a comparison: yesterday for today, otherwise the average per counted day."""
    if days is None:
        online = _count(db, 'SELECT COUNT(*) FROM konten WHERE letzter_tag IS NOT NULL')
        rows = db.execute('SELECT anzahl FROM nutzer_tage').fetchall()
    else:
        online = _count(db, 'SELECT COUNT(*) FROM konten WHERE letzter_tag>=?', (first_day.isoformat(),))
        rows = db.execute('SELECT anzahl FROM nutzer_tage WHERE tag>=?', (first_day.isoformat(),)).fetchall()
    yesterday = db.execute('SELECT anzahl FROM nutzer_tage WHERE tag=?', ((today - datetime.timedelta(days=1)).isoformat(),)).fetchone()
    counting_since = db.execute('SELECT MIN(tag) FROM nutzer_tage').fetchone()[0]
    if days == 1:
        # Before the first counted day nothing is known; a later day without a row really had no users
        known = counting_since is not None and counting_since < today.isoformat()
        return {'anzahl': online, 'vorher': (yesterday['anzahl'] if yesterday else 0) if known else None}
    return {'anzahl': online, 'schnitt': round(sum(r['anzahl'] for r in rows) / len(rows), 1) if rows else None}


def figures(db, period):
    if period not in PERIOD_DAYS:
        raise Fehler(400, 'Zeitraum ungültig.')
    days = PERIOD_DAYS[period]
    today = day_of(now())
    end = today + datetime.timedelta(days=1)
    oldest = _first_game(db, end)
    start = (oldest or today) if days is None else end - datetime.timedelta(days=days)
    matches, darts = _played(db, start, end)
    before = (None, None) if days is None else _played(db, start - datetime.timedelta(days=days), start)
    unit, borders = _chart_bounds(today, days, oldest)
    return {
        'zeitraum': period,
        'seit': oldest.isoformat() if oldest else None,
        'spiele': {'anzahl': matches, 'vorher': before[0]},
        'darts': {'anzahl': darts, 'vorher': before[1]},
        'online': _users(db, days, start, today),
        'nutzer': {'anzahl': _count(db, 'SELECT COUNT(*) FROM konten WHERE aktiv=1'),
                   'neu': None if days is None else _count(db, 'SELECT COUNT(*) FROM konten WHERE aktiv=1 AND erstellt>=?', (day_start(start),))},
        'einheit': unit,
        'verlauf': [{'ab': a.isoformat(), 'anzahl': _count(db, 'SELECT COUNT(*) FROM spiele WHERE start>=? AND start<?', (day_start(a), day_start(b)))}
                    for a, b in zip(borders, borders[1:])],
        'modi': _modes(db, start, end),
    }
