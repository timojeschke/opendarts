# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fellow players with an account (QR) for the darts API. Standard library only.

The host (account on the board device) creates a short-lived 9-digit code, shown as a QR code. The guest scans it with
their own phone and accepts in their own sign-in. This creates an approval (12 h): as long as it applies, the
host may store games with the guest's account (save_game in darts_api.py) and sees them in GET /api/konten.
After expiry no new game can start with them (GET /api/konten), but a running game is still stored by the server for
GUEST_GRACE for the guest account, provided it began before expiry and the approval was not ended (BEENDEN deletes the row at once).

Mounted in darts_api.py via App.gast = Guest(app, Fehler, now) and
Handler.dispatch → app.gast.dispatch(handler, db, me, method, path, q). All times in the DB are milliseconds (as everywhere).
"""
import hashlib
import hmac
import math
import re
import secrets

import rename  # a host named in the path may have been renamed

GUEST_CODE_DURATION = 180 * 1000          # Code is valid for at most 3 minutes, acceptable once
GUEST_CODE_READABLE = 10 * 60 * 1000     # The host still sees the guest this long after acceptance (GET /code)
GUEST_APPROVAL_DURATION = 12 * 3600 * 1000
GUEST_GRACE = 3 * 3600 * 1000         # If the approval expires in the middle of a game, the server still stores the game for the guest account this long
GUEST_CODE_DIGITS = 9                      # 10^9 possible codes, shown in groups of three
GUEST_IP_WINDOW = 15 * 60             # Accepting per IP: at most GUEST_IP_MAX per window
GUEST_IP_MAX = 10
GUEST_CREATE_MAX = 20                # new codes per account and 15 minutes
# Global budget for FAILED attempts only (correct acceptances use nothing). A code lives 3 minutes; in that time
# at most 3 * 600 = 1800 failed attempts fit the budget: guess chance for a specific open code at most 1800 / 10^9 = 1.8 * 10^-6.
GUEST_FAIL_WINDOW = 60
GUEST_FAIL_MAX = 600
GUEST_FAIL_KEY = 'gpf:*'
NAME_RE = re.compile(r'[a-z0-9][a-z0-9._-]{1,31}')


class Guest:
    def __init__(self, app, error_class, now):
        self.app, self.F, self.now = app, error_class, now
        self.pepper = b''

    # ----- Database -----
    def migriere(self, db):
        db.executescript('''
        CREATE TABLE IF NOT EXISTS gastcodes(gastgeber TEXT PRIMARY KEY REFERENCES konten(name) ON DELETE CASCADE,
          code_hash TEXT NOT NULL UNIQUE, laeuft_ab INTEGER NOT NULL,
          gast TEXT REFERENCES konten(name) ON DELETE CASCADE, angenommen INTEGER);
        CREATE TABLE IF NOT EXISTS gastfreigaben(gastgeber TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
          gast TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE, bis INTEGER NOT NULL, PRIMARY KEY(gastgeber, gast));''')
        db.execute("INSERT OR IGNORE INTO meta VALUES('gast_pfeffer', ?)", (secrets.token_hex(32),))
        self.pepper = bytes.fromhex(db.execute("SELECT wert FROM meta WHERE schluessel='gast_pfeffer'").fetchone()['wert'])

    def guest_hash(self, code):
        """HMAC-SHA256 of the code with the guest pepper: the DB never holds the code itself."""
        return hmac.new(self.pepper, code.encode(), hashlib.sha256).hexdigest()

    # ----- Helpers for darts_api.py -----
    def approved(self, db, host, guest, start=None):
        """May the host store a game with the guest's account? Yes, as long as the approval row exists and at most
        GUEST_GRACE have passed after `bis` (a game keeps running beyond the expiry). With `start` (game start in ms) additionally:
        the game must have begun before `bis`. Ending deletes the row, then nothing applies any more."""
        z = db.execute('SELECT f.bis FROM gastfreigaben f JOIN konten k ON k.name=f.gast WHERE f.gastgeber=? AND f.gast=? AND f.bis>? AND k.aktiv=1',
                       (host, guest, self.now() - GUEST_GRACE)).fetchone()
        return z is not None and (start is None or start < z['bis'])

    def guests(self, db, host):
        """Accounts (name, anzeigename) that currently have an active approval for the host."""
        return db.execute('''SELECT k.name, k.anzeigename FROM gastfreigaben f JOIN konten k ON k.name=f.gast
                             WHERE f.gastgeber=? AND f.bis>? AND k.aktiv=1 ORDER BY k.anzeigename''', (host, self.now())).fetchall()

    def approval_starts(self, db, host):
        """{guest: time the approval began} for the active approvals of the host."""
        return {z['gast']: z['bis'] - GUEST_APPROVAL_DURATION
                for z in db.execute('SELECT gast, bis FROM gastfreigaben WHERE gastgeber=? AND bis>?', (host, self.now()))}

    def revoke(self, db, name):
        """Deletes all approvals (as guest and as host) and open guest codes of an account. Callers: password change, reset,
        deactivate, end sessions. An approval must not survive these events: otherwise a foreign device or an
        attacker with old access would keep writing into foreign statistics. Not on a normal sign-out (existing approvals stay there)."""
        db.execute('DELETE FROM gastfreigaben WHERE gast=? OR gastgeber=?', (name, name))
        db.execute('DELETE FROM gastcodes WHERE gastgeber=? OR gast=?', (name, name))

    # ----- Dispatch -----
    def dispatch(self, h, db, me, method, path, q):
        F = self.F
        if path == '/code':
            if method == 'POST':
                return self.create_code(h, db, me)
            if method == 'GET':
                return self.code_status(db, me)
            raise F(405, 'Methode nicht erlaubt.')
        if path == '/annehmen':
            if method != 'POST':
                raise F(405, 'Methode nicht erlaubt.')
            h.login_only(me)
            return self.accept(h, db, me)
        if path == '/freigaben':
            if method != 'GET':
                raise F(405, 'Methode nicht erlaubt.')
            return self.approvals(db, me)
        m = re.fullmatch(r'/freigaben/([^/]+)', path)
        if m:
            if method != 'DELETE':
                raise F(405, 'Methode nicht erlaubt.')
            return self.end_approval(db, me, m.group(1))
        raise F(404, 'Nicht gefunden.')

    # ----- Host -----
    def create_code(self, h, db, me):
        """New 9-digit code for the host. A new code invalidates the old one (at most one code per host)."""
        F = self.F
        if not self.app.limits_account.erlaubt('gc:' + me['name'], GUEST_IP_WINDOW, GUEST_CREATE_MAX):
            raise F(429, 'Zu viele neue Codes, bitte etwas warten.', {'Retry-After': '300'})
        self.app.check_storage(db)
        db.execute('BEGIN IMMEDIATE')
        self.app.require_account(db, me['name'])
        t = self.now()
        # Remove own old code as well as expired and unreadable codes
        db.execute('DELETE FROM gastcodes WHERE gastgeber=? OR (gast IS NULL AND laeuft_ab<=?) OR (gast IS NOT NULL AND angenommen<=?)',
                   (me['name'], t, t - GUEST_CODE_READABLE))
        for _ in range(50):
            code = f'{secrets.randbelow(10 ** GUEST_CODE_DIGITS):0{GUEST_CODE_DIGITS}d}'
            hash_ = self.guest_hash(code)
            if not db.execute('SELECT 1 FROM gastcodes WHERE code_hash=?', (hash_,)).fetchone():   # unique among all stored codes
                db.execute('INSERT INTO gastcodes(gastgeber, code_hash, laeuft_ab) VALUES(?,?,?)', (me['name'], hash_, t + GUEST_CODE_DURATION))
                db.execute('COMMIT')
                h.protokoll(f"gastcode erzeugt konto={h.app.account_hash(me['name'])}")
                return 200, {'code': code, 'gueltig_s': GUEST_CODE_DURATION // 1000}, None
        db.execute('ROLLBACK')
        raise F(500, 'Kein freier Code gefunden.')

    def code_status(self, db, me):
        """Open: {gast: null, gueltig_s: remainder}. Accepted: {gast: {name, anzeigename}, gueltig_s: 0}, readable up to 10 minutes afterwards."""
        t = self.now()
        z = db.execute('''SELECT c.laeuft_ab, c.angenommen, g.name AS gast_name, g.anzeigename AS gast_anzeige
                          FROM gastcodes c LEFT JOIN konten g ON g.name=c.gast WHERE c.gastgeber=?''', (me['name'],)).fetchone()
        if z and z['gast_name'] is None and z['laeuft_ab'] > t:
            return 200, {'gast': None, 'gueltig_s': max(1, math.ceil((z['laeuft_ab'] - t) / 1000))}, None
        if z and z['gast_name'] is not None and z['angenommen'] + GUEST_CODE_READABLE > t:
            return 200, {'gast': {'name': z['gast_name'], 'anzeigename': z['gast_anzeige']}, 'gueltig_s': 0}, None
        raise self.F(404, 'Kein offener Code.')

    # ----- Guest -----
    def accept(self, h, db, me):
        """Accept code (login session of the guest only). Protection as with pairing: global budget for failed attempts only (when it applies,
        the IP limit does not count either), limit per IP, acceptance atomic (BEGIN IMMEDIATE and UPDATE … WHERE gast IS NULL with rowcount)."""
        F = self.F
        if self.app.limits_global.full(GUEST_FAIL_KEY, GUEST_FAIL_WINDOW, GUEST_FAIL_MAX):
            raise F(429, 'Gerade zu viele Versuche, bitte kurz warten.', {'Retry-After': str(GUEST_FAIL_WINDOW)})
        if not self.app.limits.erlaubt('gp:' + h.ip(), GUEST_IP_WINDOW, GUEST_IP_MAX):
            raise F(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': str(GUEST_IP_WINDOW)})
        raw = h.body_object().get('code')
        code = re.sub(r'[\s-]+', '', raw) if isinstance(raw, str) and len(raw) <= 30 else ''   # Spaces and hyphens do not matter
        if not re.fullmatch(r'[0-9]{%d}' % GUEST_CODE_DIGITS, code):
            raise F(400, f'Bitte den {GUEST_CODE_DIGITS}-stelligen Code eingeben.')
        hash_ = self.guest_hash(code)
        self.app.check_storage(db)
        db.execute('BEGIN IMMEDIATE')
        h.app.require_account(db, me['name'])
        t = self.now()
        z = db.execute('''SELECT c.gastgeber, k.anzeigename FROM gastcodes c JOIN konten k ON k.name=c.gastgeber
                          WHERE c.code_hash=? AND c.gast IS NULL AND c.laeuft_ab>? AND k.aktiv=1''', (hash_, t)).fetchone()
        if z and z['gastgeber'] == me['name']:
            db.execute('COMMIT')
            raise F(400, 'Das ist dein eigener Code.')
        if z and db.execute('UPDATE gastcodes SET gast=?, angenommen=? WHERE code_hash=? AND gast IS NULL AND laeuft_ab>?',
                            (me['name'], t, hash_, t)).rowcount == 1:
            valid_until = t + GUEST_APPROVAL_DURATION
            db.execute('DELETE FROM gastfreigaben WHERE bis<=?', (t - GUEST_GRACE,))   # Rows in the grace period stay: running games of other hosts still need them
            db.execute('INSERT OR REPLACE INTO gastfreigaben(gastgeber, gast, bis) VALUES(?,?,?)', (z['gastgeber'], me['name'], valid_until))
            db.execute('COMMIT')
            h.protokoll(f"gast angenommen gastgeber={h.app.account_hash(z['gastgeber'])} gast={h.app.account_hash(me['name'])} gruppe={h.network_hash()}")
            return 200, {'gastgeber': {'name': z['gastgeber'], 'anzeigename': z['anzeigename']}, 'bis': valid_until}, None
        db.execute('COMMIT')
        self.app.limits_global.erlaubt(GUEST_FAIL_KEY, GUEST_FAIL_WINDOW, GUEST_FAIL_MAX)   # only failed attempts use up the global budget
        h.protokoll(f'gast fehl gruppe={h.network_hash()}')
        raise F(401, 'Code falsch oder abgelaufen.')

    def approvals(self, db, me):
        """Also approvals in the grace period: the guest should see and end them as long as the host may still store."""
        rows = db.execute('''SELECT f.gastgeber, k.anzeigename, f.bis FROM gastfreigaben f JOIN konten k ON k.name=f.gastgeber
                             WHERE f.gast=? AND f.bis>? AND k.aktiv=1 ORDER BY f.bis DESC''', (me['name'], self.now() - GUEST_GRACE)).fetchall()
        return 200, {'freigaben': [{'gastgeber': r['gastgeber'], 'anzeigename': r['anzeigename'], 'bis': r['bis']} for r in rows]}, None

    def end_approval(self, db, me, host):
        """Ends the approval at once. If there is none, the result is the same (204)."""
        if NAME_RE.fullmatch(host):
            db.execute('BEGIN IMMEDIATE')   # the host cannot be renamed between the lookup and the deletion
            account, limit = rename.named_in_path(db, host)
            db.execute('DELETE FROM gastfreigaben WHERE gastgeber=? AND gast=? AND bis<?',   # began at bis - duration
                       (account, me['name'], limit + GUEST_APPROVAL_DURATION))
            db.execute('COMMIT')
        return 204, None, None
