# SPDX-License-Identifier: AGPL-3.0-or-later
"""Renaming the own account (POST /api/ich/name). The handler with the sign-in checks sits in darts_api.py; here are the table of
former names and the statements that move an account to its new name.

A former name stays reserved while the account exists: nobody else gets it, the owner may return to it, and games a device saved
under it are booked on the renamed account. It does not sign anybody in. Purging the account removes the rows (ON DELETE CASCADE).

Every table that stores account names has to be listed in `rename_account`; test_rename.py fails for a table it does not know.
"""
import json
import time

import online

COOLDOWN_MS = 30 * 24 * 3600 * 1000
DAY_MS = 24 * 3600 * 1000

# Columns that hold an account name and need nothing but the new value (old name and new name are bound in this order: new, old)
MOVE = (
    'UPDATE konten SET name=? WHERE name=?',
    'UPDATE einstellungen SET konto=? WHERE konto=?',
    'UPDATE profile SET konto=? WHERE konto=?',
    'UPDATE spiele SET gesendet_von=? WHERE gesendet_von=?',
    'UPDATE spiel_konten SET konto=? WHERE konto=?',
    'UPDATE wuerfe SET konto=? WHERE konto=?',
    'UPDATE aufnahmen SET konto=? WHERE konto=?',
    'UPDATE online_matches SET von=? WHERE von=?',
    'UPDATE online_matches SET an=? WHERE an=?',
    'UPDATE einladungen SET konto=?, benutzt=1 WHERE konto=?',   # open links must not set a password any more
    'UPDATE gastcodes SET gast=? WHERE gast=?',
    'UPDATE gastfreigaben SET gastgeber=? WHERE gastgeber=?',
    'UPDATE gastfreigaben SET gast=? WHERE gast=?',
    'UPDATE profilbilder SET konto=? WHERE konto=?',
    'UPDATE freund_ablehnungen SET von=? WHERE von=?',
    'UPDATE freund_ablehnungen SET ziel=? WHERE ziel=?',
    'UPDATE td_einwilligung SET konto=? WHERE konto=?',
    'UPDATE td_aufnahmen SET konto=? WHERE konto=?',
    'UPDATE td_aufnahmen SET spieler=? WHERE spieler=?',
    'UPDATE fruehere_namen SET konto=? WHERE konto=?',
)
# Rows that end with the old name: sessions, open codes and invitations, counters of failed sign-ins
DROP = (
    'DELETE FROM sitzungen WHERE konto=?',
    'DELETE FROM koppelcodes WHERE konto=?',
    'DELETE FROM gastcodes WHERE gastgeber=?',
    'DELETE FROM freund_einladungen WHERE konto=?',
    'DELETE FROM fehlversuche WHERE name=?',
)

INVITATION_EVENTS = ("SELECT match, nr, daten FROM online_ereignisse WHERE art='einladung' "
                     'AND match IN (SELECT id FROM online_matches WHERE von=? OR an=?)')

Fehler = None
now = None
js = None


def bind(error_class, now_fn, js_fn):
    """Called from darts_api.py: shared error class, clock and JSON writer."""
    global Fehler, now, js
    Fehler, now, js = error_class, now_fn, js_fn


def migriere(db):
    """Additive: the previous version of the service ignores the table and keeps running on the same database."""
    db.executescript('''
        CREATE TABLE IF NOT EXISTS fruehere_namen(alt TEXT PRIMARY KEY, konto TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
          seit INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS fruehere_namen_konto ON fruehere_namen(konto);''')


def name_taken(db, name, owner=None):
    """Whether `name` belongs to an account now or is reserved as a former name of an account other than `owner`."""
    return db.execute('SELECT 1 FROM konten WHERE name=? UNION ALL SELECT 1 FROM fruehere_namen WHERE alt=? AND konto IS NOT ?',
                      (name, name, owner)).fetchone() is not None


def current_names(db, names):
    """{name as sent: name of the account today}. A name that an account has now is never redirected."""
    result = {}
    for name in names:
        row = db.execute('SELECT konto FROM fruehere_namen WHERE alt=? AND NOT EXISTS(SELECT 1 FROM konten WHERE name=?)',
                         (name, name)).fetchone()
        result[name] = row['konto'] if row else name
    return result


def named_in_path(db, name):
    """(account, limit) for an account named in a path. A former name reaches only what began before `limit`, the moment it was given
    up: what began later never showed that name, and reaching it would confirm a guess. Today's names have no limit."""
    account = current_names(db, [name])[name]
    if account == name:
        return account, float('inf')
    return account, db.execute('SELECT seit FROM fruehere_namen WHERE alt=?', (name,)).fetchone()['seit']


def former_names(db, not_before):
    """{account: [former names]} without names that an account has again. For the accounts in `not_before` ({account: time}) only the
    names given up from that time on."""
    result = {}
    for row in db.execute('SELECT alt, konto, seit FROM fruehere_namen WHERE alt NOT IN (SELECT name FROM konten) ORDER BY seit'):
        if row['seit'] >= not_before.get(row['konto'], 0):
            result.setdefault(row['konto'], []).append(row['alt'])
    return result


def unused_former_names(db, account):
    """The former names of `account` that no account has today: what is still stored under them belongs to `account`."""
    return [row['alt'] for row in db.execute('SELECT alt FROM fruehere_namen WHERE konto=? AND alt NOT IN (SELECT name FROM konten)',
                                             (account,))]


def check_allowed(db, old, new):
    """Refuses with a reason. The caller holds the write lock, so the answer is still true when the names are moved."""
    if new == old:
        raise Fehler(400, 'Das ist schon dein Benutzername.')
    last = db.execute('SELECT MAX(seit) FROM fruehere_namen WHERE konto=?', (old,)).fetchone()[0]
    if last is not None and now() < last + COOLDOWN_MS:
        # One day added: the date is in UTC and must not lie before the moment the change is possible anywhere
        day = time.strftime('%d.%m.%Y', time.gmtime((last + COOLDOWN_MS + DAY_MS) // 1000))
        raise Fehler(429, f'Du hast deinen Benutzernamen vor Kurzem geändert. Das geht wieder ab dem {day}.',
                     {'Retry-After': str((last + COOLDOWN_MS - now() + 999) // 1000)})
    # Before the name check: during a match no name can be chosen at all, so none has to be tried
    # An expired invitation or abandoned match that the cleanup has not closed yet does not block
    if db.execute("SELECT 1 FROM online_matches WHERE (von=? OR an=?) AND ((status='laeuft' AND geaendert>=?) OR (status='eingeladen' AND erstellt>=?))",
                  (old, old, now() - online.INACTIVE_MS, now() - online.INVITATION_MS)).fetchone():
        raise Fehler(409, 'Solange ein Online-Match läuft oder angeboten ist, kann der Benutzername nicht geändert werden.')
    if name_taken(db, new, old):
        raise Fehler(409, 'Diesen Namen gibt es schon. Bitte wähle einen anderen.')


def rename_account(db, old, new):
    """Moves everything that carries the name `old` to `new`, inside the caller's transaction."""
    db.execute('PRAGMA defer_foreign_keys=ON')   # parent and children change one after another; checked at COMMIT
    for statement in DROP:
        db.execute(statement, (old,))
    # Returning to a former name: the row goes, and so do settings a late request may have left under it
    db.execute('DELETE FROM fruehere_namen WHERE alt=?', (new,))
    db.execute('DELETE FROM einstellungen WHERE konto=?', (new,))
    db.execute('DELETE FROM profile WHERE konto=?', (new,))
    _move_json(db, old, new)        # first: these rows are found by the old name
    _move_friendships(db, old, new)
    for statement in MOVE:
        db.execute(statement, (new, old))
    # REPLACE: after a step back to a version without reservations, `old` may still be reserved for the account that had it before;
    # whoever carries the name now becomes the owner of the reservation
    db.execute('INSERT OR REPLACE INTO fruehere_namen(alt, konto, seit) VALUES(?,?,?)', (old, new, now()))


def _move_json(db, old, new):
    """Account names inside JSON columns: player lists of games, online invitation events and open password reset codes."""
    for row in db.execute('SELECT id, spieler FROM spiele WHERE id IN (SELECT spiel_id FROM spiel_konten WHERE konto=?)', (old,)).fetchall():
        players = [dict(p, konto=new) if p.get('konto') == old else p for p in json.loads(row['spieler'])]
        db.execute('UPDATE spiele SET spieler=? WHERE id=?', (js(players), row['id']))
    for row in db.execute(INVITATION_EVENTS, (old, old)).fetchall():
        data = {key: new if value == old else value for key, value in json.loads(row['daten']).items()}
        db.execute('UPDATE online_ereignisse SET daten=? WHERE match=? AND nr=?', (js(data), row['match'], row['nr']))
    db.execute('UPDATE online_ereignisse SET konto=? WHERE konto=? AND match IN (SELECT id FROM online_matches WHERE von=? OR an=?)',
               (new, old, old, old))
    for row in db.execute("SELECT mail, daten FROM mailcodes WHERE zweck='passwort' AND mail=(SELECT mail FROM konten WHERE name=?)", (old,)).fetchall():
        db.execute("UPDATE mailcodes SET daten=? WHERE zweck='passwort' AND mail=?", (js(dict(json.loads(row['daten']), konto=new)), row['mail']))


def _move_friendships(db, old, new):
    """The pair is stored sorted (CHECK a < b), so a row is written again rather than updated."""
    rows = db.execute('SELECT a, b, status, von, zeit FROM freundschaften WHERE a=? OR b=?', (old, old)).fetchall()
    db.execute('DELETE FROM freundschaften WHERE a=? OR b=?', (old, old))
    for row in rows:
        other = row['b'] if row['a'] == old else row['a']
        a, b = sorted((new, other))
        db.execute('INSERT INTO freundschaften(a, b, status, von, zeit) VALUES(?,?,?,?,?)',
                   (a, b, row['status'], new if row['von'] == old else row['von'], row['zeit']))
