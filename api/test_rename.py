# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for renaming the own account (POST /api/ich/name, api/rename.py).

  python3 -m unittest discover -s api
"""
import contextlib
import io
import json
import re
import sqlite3
import unittest
from unittest import mock

from test_darts_api import Basis, api
from test_registrierung import PW as MAIL_PW, MailBase
from test_profil import png
import online
import rename
from trainingsdaten import TD_VERSION

PW = 'geheim123'
OLD, NEW = 'max.muster', 'moritz.beispiel'
NEW_TYPED = 'Moritz Beispiel'
THIRD_TYPED = 'Dritter Name'
DAY = 24 * 3600 * 1000
APPROVAL = 12 * 3600 * 1000   # how long the permission of a host for a guest lasts
# Tables that never hold an account name. Every other table must be filled by `populate`, so a new table fails the guard below
# until it is either listed here or filled there (and then found unmoved, unless rename.py handles it).
TABLES_WITHOUT_ACCOUNT = {'meta', 'captcha_benutzt', 'nutzer_tage', 'uebergaben', 'td_summe', 'td_loeschungen'}
FORMER_NAMES_TABLE = 'fruehere_namen'


class RenameBase(Basis):
    def setUp(self):
        super().setUp()
        self.player = self.konto(OLD, anzeige='Anzeige Spieler')
        self.other = self.konto('erika.beispiel', anzeige='Anzeige Erika')

    # ----- Helpers -----
    def sql(self, statement, *values):
        db = sqlite3.connect(self.db, isolation_level=None)
        db.row_factory = sqlite3.Row
        try:
            return db.execute(statement, values).fetchall()
        finally:
            db.close()

    def write_attempt_is_locked_out(self):
        db = sqlite3.connect(self.db, timeout=0, isolation_level=None)
        try:
            db.execute('BEGIN IMMEDIATE')
            return False
        except sqlite3.OperationalError:
            return True
        finally:
            db.close()

    def rename(self, name=NEW_TYPED, pw=PW, cookie=None, **kw):
        return self.req('POST', '/api/ich/name', {'name': name, 'passwort': pw}, cookie=cookie or self.player, **kw)

    def renamed(self, name=NEW_TYPED, cookie=None):
        st, j, set_cookie = self.rename(name, cookie=cookie)
        self.assertEqual(st, 200, j)
        return self.token_aus(set_cookie)

    def account_names(self):
        return sorted(r['name'] for r in self.sql('SELECT name FROM konten'))

    def fill_account_limit(self, account):
        for _ in range(api.ACCOUNT_FAIL_MAX):
            self.app.limits_fail.erlaubt('kf:' + account, api.ACCOUNT_FAIL_WINDOW, api.ACCOUNT_FAIL_MAX)

    def later(self, milliseconds):
        self.sql('UPDATE sitzungen SET laeuft_ab=laeuft_ab+?, zuletzt=zuletzt+?', 40 * DAY, milliseconds)   # sessions must outlive the jump
        return mock.patch.object(api, 'jetzt', return_value=api.jetzt() + milliseconds)

    def send_game(self, players, cookie, **extra):
        body = self.game(players, **extra)
        st, j, _ = self.req('POST', '/api/spiele', body, cookie=cookie)
        return st, j, body['id']

    def players(self, *accounts):
        return [{'name': f'Spieler {i}', 'konto': account} for i, account in enumerate(accounts)]

    def snapshot(self):
        """All rows of all tables, to prove that a refused or failed request changed nothing."""
        tables = [r['name'] for r in self.sql("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
        return {t: sorted(repr(tuple(r)) for r in self.sql(f'SELECT * FROM "{t}"')) for t in tables if t not in ('meta', 'nutzer_tage')}


def populate(case):
    """One account with data in every table that can hold its name: through the API where a request creates the row, else directly."""
    player, other = case.player, case.other
    case.make_friends(player, OLD, other, 'erika.beispiel')
    case.konto('dritte.person', anzeige='Anzeige Dritte')
    # Sorts between the old and the new name, so the stored pair changes its order
    case.make_friends(case.konto('mia.beispiel', anzeige='Anzeige Mia'), 'mia.beispiel', player, OLD)
    case.assertEqual(case.req('PUT', '/api/einstellungen/x01', {'start': 501}, cookie=player)[0], 200)
    case.assertEqual(case.req('PUT', '/api/profil/x01', {'liste': []}, cookie=player)[0], 200)
    st, j, _ = case.send_game(case.players(OLD, 'erika.beispiel'), player,
                              wuerfe=[{'nr': 0, 'spieler': 0, 'x': 0, 'y': 0, 'n': 20, 'm': 3}],
                              aufnahmen=[{'spieler': 0, 'nr': 0, 'summe': 60, 'darts': 3}])
    case.assertEqual(st, 201, j)
    case.assertEqual(case.req('POST', '/api/ich/koppelcode', {}, cookie=player)[0], 200)
    case.assertEqual(case.req('POST', '/api/gast/code', {}, cookie=player)[0], 200)
    for inviter, invited, name in ((player, other, 'erika.beispiel'), (other, player, OLD)):
        st, j, _ = case.req('POST', '/api/online/einladen', {'an': name, 'einstellungen': {'start': 170}}, cookie=inviter)
        case.assertEqual(st, 201, j)
        case.assertEqual(case.req('POST', f"/api/online/{j['id']}/ablehnen", {}, cookie=invited)[0], 200)
    far = api.jetzt() + 30 * DAY
    rows = (
        ('UPDATE konten SET mail=? WHERE name=?', 'spieler@beispiel.test', OLD),
        ('INSERT INTO einladungen VALUES(?,?,?,?,0)', 'hash-einladung', OLD, 1, far),
        ('INSERT INTO mailcodes VALUES(?,?,?,0,?,?)', 'passwort', 'spieler@beispiel.test', 'hash', far, json.dumps({'konto': OLD})),
        ('INSERT INTO fehlversuche VALUES(?,?,1,0,?)', OLD, '198.51.100.7', 1),
        ('INSERT INTO profilbilder VALUES(?,?,?,?,1)', OLD, 'image/jpeg', b'x', 'h'),
        ('INSERT INTO freund_einladungen VALUES(?,?,1,?)', 'hash-freund', OLD, far),
        ('INSERT INTO freund_ablehnungen VALUES(?,?,1)', OLD, 'dritte.person'),
        ('INSERT INTO freund_ablehnungen VALUES(?,?,1)', 'dritte.person', OLD),
        ('INSERT INTO gastcodes VALUES(?,?,?,?,1)', 'dritte.person', 'hash-gast', far, OLD),
        ('INSERT INTO gastfreigaben VALUES(?,?,?)', OLD, 'dritte.person', far),
        ('INSERT INTO gastfreigaben VALUES(?,?,?)', 'dritte.person', OLD, far),
        ('INSERT INTO td_einwilligung VALUES(?,1,1)', OLD),
        ('INSERT INTO td_aufnahmen VALUES(?,?,?,1,?,0,?,?,0,1,?,?)', 1, OLD, OLD, 'x01', '[]', '[]', 'quelle', 'hash'),
    )
    for statement, *values in rows:
        case.sql(statement, *values)


class TestEveryColumn(RenameBase):
    def tables(self):
        return [r['name'] for r in self.sql("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]

    def cells_with(self, name):
        """(table, column) of every value that contains the account name, JSON columns included."""
        found = set()
        for table in self.tables():
            for column in [r['name'] for r in self.sql(f'PRAGMA table_info("{table}")')]:
                if self.sql(f'SELECT 1 FROM "{table}" WHERE instr(CAST("{column}" AS TEXT), ?) > 0 LIMIT 1', name):
                    found.add((table, column))
        return found

    def test_no_column_keeps_the_old_name(self):
        populate(self)
        before = self.cells_with(OLD)
        unfilled = set(self.tables()) - {table for table, _ in before} - TABLES_WITHOUT_ACCOUNT - {FORMER_NAMES_TABLE}
        self.assertEqual(unfilled, set(), 'fill these tables in populate() or list them as holding no account name')
        references = {(table, r['from']) for table in self.tables() for r in self.sql(f'PRAGMA foreign_key_list("{table}")')
                      if r['table'] == 'konten' and table != FORMER_NAMES_TABLE}
        self.assertEqual(references - before, set(), 'every column that references konten needs test data')
        self.renamed()
        self.assertEqual({cell for cell in self.cells_with(OLD) if cell[0] != FORMER_NAMES_TABLE}, set())
        self.assertEqual(self.sql('PRAGMA foreign_key_check'), [])
        self.assertEqual([(r['alt'], r['konto']) for r in self.sql('SELECT alt, konto FROM fruehere_namen')], [(OLD, NEW)])

    def test_statistics_games_and_friends_stay(self):
        populate(self)
        statistics = self.req('GET', '/api/statistik', cookie=self.player)[1]
        games = self.req('GET', '/api/spiele', cookie=self.player)[1]['spiele']
        friends = self.req('GET', '/api/freunde', cookie=self.player)[1]
        cookie = self.renamed()
        self.assertEqual(self.req('GET', '/api/statistik', cookie=cookie)[1], dict(statistics, konto=NEW))
        after = self.req('GET', '/api/spiele', cookie=cookie)[1]['spiele']
        self.assertEqual([g['id'] for g in after], [g['id'] for g in games])
        self.assertEqual([p['konto'] for p in after[0]['spieler']], [NEW, None])
        self.assertEqual(self.req('GET', '/api/freunde', cookie=cookie)[1], friends)
        seen_by_friend = self.req('GET', '/api/freunde', cookie=self.other)[1]
        self.assertIn(NEW, json.dumps(seen_by_friend))
        self.assertNotIn(OLD, json.dumps(seen_by_friend))


class TestWhoMayRename(RenameBase):
    def assert_refused(self, status, **kw):
        sessions = self.sql('SELECT token_hash FROM sitzungen')
        st, j, _ = self.rename(**kw)
        self.assertEqual(st, status, j)
        self.assertEqual([r[0] for r in self.sql('SELECT token_hash FROM sitzungen')], [r[0] for r in sessions])
        self.assertEqual(self.sql('SELECT COUNT(*) FROM fruehere_namen')[0][0], 0)
        self.assertEqual(self.account_names(), ['erika.beispiel', OLD])
        return j

    def test_wrong_password(self):
        self.assert_refused(403, pw='falsch123')

    def test_malformed_input(self):
        for name, pw in ((NEW_TYPED, None), (NEW_TYPED, ''), (NEW_TYPED, 'x' * 201), (None, PW), (7, PW), ('x' * 121, PW)):
            with self.subTest(name=name, pw=pw and pw[:5]):
                self.assert_refused(400, name=name, pw=pw)

    def test_name_rule_is_the_one_of_the_registration(self):
        for name in ('Einwort', 'Moritz\x00 Beispiel', '!!! ???'):
            with self.subTest(name=name):
                self.assert_refused(400, name=name)

    def test_reserved_name(self):
        for name in ('Admin Beispiel', '0penDarts Team'):
            with self.subTest(name=name):
                self.assert_refused(400, name=name)

    def test_line_break_at_the_end_is_not_stored(self):
        self.renamed(NEW_TYPED + '\n')
        self.assertIn(NEW, self.account_names())

    def test_display_name_stays(self):
        self.renamed()
        self.assertEqual(self.sql('SELECT anzeigename FROM konten WHERE name=?', NEW)[0]['anzeigename'], 'Anzeige Spieler')

    def test_same_name_again(self):
        self.assert_refused(400, name='Max Muster')

    def test_name_of_another_account(self):
        self.assert_refused(409, name='Erika Beispiel')

    def test_csrf(self):
        for extra in ({'origin': None}, {'origin': 'https://fremd.example'}, {'typ': 'text/plain'}):
            with self.subTest(**extra):
                st, _, _ = self.rename(**extra)
                self.assertEqual(st, 403)
        self.assertIn(OLD, self.account_names())

    def test_without_session(self):
        st, _, _ = self.req('POST', '/api/ich/name', {'name': NEW_TYPED, 'passwort': PW})
        self.assertEqual(st, 401)

    def test_paired_device(self):
        code = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.player)[1]['code']
        device = self.token_aus(self.req('POST', '/api/koppeln', {'code': code})[2])
        st, j, _ = self.rename(cookie=device)
        self.assertEqual(st, 403, j)
        self.assertIn(OLD, self.account_names())

    def test_admin(self):
        self.sql("UPDATE konten SET rolle='admin' WHERE name=?", OLD)
        j = self.assert_refused(403)
        self.assertIn('Admin', j['fehler'])

    def test_lock_after_wrong_passwords_spares_the_neighbor_address(self):
        stranger = {'X-Real-IP': '198.51.100.20'}
        answers = [self.rename(pw='falsch123', kopf=stranger)[0] for _ in range(api.LOCK_ATTEMPTS + 1)]
        self.assertEqual(answers[-1], 429, answers)
        self.assertEqual(self.rename(kopf=stranger)[0], 429)
        self.assertEqual(self.rename(kopf={'X-Real-IP': '198.51.100.21'})[0], 200)

    def test_full_limit_of_the_account_spares_the_known_browser(self):
        set_cookie = self.req('POST', '/api/login', {'name': OLD, 'passwort': PW})[2]
        known = re.search(r'darts_bekannt=[^;]+', set_cookie).group()
        self.fill_account_limit(OLD)
        self.assertEqual(self.rename()[0], 429)
        st, j, _ = self.req('POST', '/api/ich/name', {'name': NEW_TYPED, 'passwort': PW}, kopf={'Cookie': f'darts_sitzung={self.player}; {known}'})
        self.assertEqual(st, 200, j)

    def test_limit_per_address(self):
        address = {'X-Real-IP': '198.51.100.30'}
        for _ in range(api.IP_MAX):
            self.rename(name='Einwort', kopf=address)
        self.assertEqual(self.rename(kopf=address)[0], 429)
        self.assertEqual(self.rename(kopf={'X-Real-IP': '203.0.113.30'})[0], 200)


class TestAtomic(RenameBase):
    def test_failure_in_the_middle_changes_nothing(self):
        populate(self)
        self.sql("CREATE TRIGGER fail_late BEFORE UPDATE ON td_aufnahmen BEGIN SELECT RAISE(ABORT, 'test'); END")
        before = self.snapshot()
        with contextlib.redirect_stderr(io.StringIO()):
            st, _, _ = self.rename()
        self.assertEqual(st, 500)
        after = self.snapshot()
        self.assertEqual(after, before)
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.player)[0], 200, 'the session survives')

    def change_during_password_check(self, statement, *values):
        """Runs `statement` after the password check and before the write lock, as a parallel request would."""
        real = api.Handler.password_with_lock

        def check_then_change(handler, *args, **kwargs):
            ok = real(handler, *args, **kwargs)
            self.sql(statement, *values)
            return ok
        with mock.patch.object(api.Handler, 'password_with_lock', check_then_change):
            st, j, _ = self.rename()
        self.assertEqual(st, 401, j)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM fruehere_namen')[0][0], 0)

    def test_password_changed_in_parallel(self):
        self.change_during_password_check('UPDATE konten SET passwort_hash=? WHERE name=?', 'other', OLD)

    def test_deactivated_in_parallel(self):
        self.change_during_password_check('UPDATE konten SET aktiv=0 WHERE name=?', OLD)

    def test_made_admin_in_parallel(self):
        self.change_during_password_check("UPDATE konten SET rolle='admin' WHERE name=?", OLD)

    def test_renamed_in_parallel(self):
        real = api.Handler.password_with_lock
        nested = []

        def check_after_another_rename(handler, *args, **kwargs):
            ok = real(handler, *args, **kwargs)
            if not nested:
                nested.append(None)
                nested[0] = self.rename('Zweiter Name')[0]
            return ok
        with mock.patch.object(api.Handler, 'password_with_lock', check_after_another_rename):
            st, j, _ = self.rename()
        self.assertEqual((nested, st), ([200], 401), j)
        self.assertIn('zweiter.name', self.account_names())
        self.assertNotIn(NEW, self.account_names())


class TestRenamedAfterTheSessionCheck(RenameBase):
    """The account is renamed between the session check of a request and its work: signed out, no server error, nothing stored."""

    REQUESTS = (
        ('POST', '/api/ich/name',
         dict(name=THIRD_TYPED, passwort=PW)),
        ('PUT', '/api/ich/passwort',
         dict(alt=PW, neu=MAIL_PW)),
        ('POST', '/api/ich/loeschen',
         dict(name=OLD, passwort=PW)),
        ('PUT', '/api/einstellungen/x01', {'start': 501}),
        ('POST', '/api/ich/koppelcode', {}),
        ('POST', '/api/gast/code', {}),
        ('POST', '/api/freund-einladung', {}),
        ('POST', '/api/freunde', {'name': 'dritte.person'}),
        ('PUT', '/api/ich/trainingsdaten', {'an': True, 'fassung': TD_VERSION, 'age_confirmed': True, 'fuer_konto': OLD}),
        ('PUT', '/api/ich/trainingsdaten', {'an': False}),
        ('DELETE', '/api/ich/trainingsdaten', {}),
        ('PUT', '/api/ich/profil', {'spitzname': 'Neu'}),
    )

    def answer_and_changes(self, method, path, body=None, **request):
        real = api.Handler.session
        moved = []

        def session_then_rename(handler, db):
            me = real(handler, db)
            if not moved:
                moved.append(None)
                self.player = self.renamed()
                moved[0] = self.snapshot()
            return me
        with mock.patch.object(api.Handler, 'session', session_then_rename):
            st, j, _ = self.req(method, path, body, cookie=self.player, **request)
        after = self.snapshot()
        return st, j, {t for t in after if after[t] != moved[0][t]}

    def back_to_the_first_name(self):
        self.sql(f'DELETE FROM {FORMER_NAMES_TABLE}')   # no waiting time
        self.player = self.renamed('Max Muster')
        self.sql(f'DELETE FROM {FORMER_NAMES_TABLE}')

    def test_requests_for_the_own_account_answer_signed_out(self):
        third = self.konto('dritte.person', anzeige='Anzeige Dritte')
        guest = self.req('POST', '/api/gast/code', {}, third)[1]
        friend = self.req('POST', '/api/freund-einladung', {}, third)[1]
        self.req('PUT', '/api/ich/trainingsdaten', {'an': True, 'fassung': TD_VERSION, 'age_confirmed': True, 'fuer_konto': OLD}, self.player)
        link = dict(token=friend['token'])
        accepting = (('POST', '/api/gast/annehmen', {'code': guest['code']}),
                     ('POST', '/api/freund-einladung/annehmen', link))
        for method, path, body in self.REQUESTS + accepting:
            with self.subTest(path=path, body=sorted(body)):
                st, j, changed = self.answer_and_changes(method, path, body)
                self.assertEqual((st, changed), (401, set()), j)
            self.back_to_the_first_name()

    def test_answering_a_friend_request_reads_it_under_the_write_lock(self):
        """Otherwise a rename of either account fits between the look at the request and the answer to it."""
        connect, locked_out = self.app.db, []

        def traced_connection():
            db = connect()
            db.set_trace_callback(lambda statement: statement.startswith('SELECT status, von, zeit FROM freundschaften')
                                  and locked_out.append(self.write_attempt_is_locked_out()))
            return db
        for action in ('ablehnen', 'annehmen'):
            with self.subTest(action):
                self.sql('DELETE FROM freund_ablehnungen')
                self.req('POST', '/api/freunde', {'name': OLD}, self.other)
                locked_out.clear()
                with mock.patch.object(self.app, 'db', traced_connection):
                    st, j, _ = self.req('POST', f'/api/freunde/erika.beispiel/{action}', {}, self.player)
                self.assertEqual((st, locked_out), (200, [True]), j)

    def test_uploaded_picture_answers_signed_out(self):
        st, j, changed = self.answer_and_changes('PUT', '/api/ich/bild', roh=png(), typ='application/octet-stream')
        self.assertEqual((st, changed), (401, set()), j)

    def test_deletion_of_an_account_renamed_during_the_password_check(self):
        real = api.Handler.password_with_lock
        nested = []

        def check_then_rename(handler, *args, **kwargs):
            ok = real(handler, *args, **kwargs)
            if not nested:
                nested.append(None)
                nested[0] = self.rename()[0]
            return ok
        with mock.patch.object(api.Handler, 'password_with_lock', check_then_rename):
            path = '/api/ich/loeschen'
            st, j, _ = self.req('POST', path, dict(name=OLD, passwort=PW), self.player)
        self.assertEqual((nested, st), ([200], 401), j)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM konten WHERE loeschen_ab IS NOT NULL')[0][0], 0)


class TestLateWrites(RenameBase):
    """PUT of settings and profile whose body arrives after the account was renamed."""

    def put_with_rename_before_the_body_is_read(self, kind):
        real = api.Handler.body
        renamed = []

        def late_body(handler):
            data = real(handler)
            if handler.command == 'PUT':
                renamed.append(self.rename()[0])
            return data
        with mock.patch.object(api.Handler, 'body', late_body):
            st, j, _ = self.req('PUT', f'/api/{kind}/x01', {'start': 501}, cookie=self.player)
        self.assertEqual(renamed, [200])
        return st, j

    def assert_nothing_stored(self, kind, table):
        st, j = self.put_with_rename_before_the_body_is_read(kind)
        self.assertEqual(st, 401, j)
        self.assertEqual(self.sql(f'SELECT * FROM {table}'), [])

    def test_late_settings_are_not_stored_under_the_old_name(self):
        self.assert_nothing_stored('einstellungen', 'einstellungen')

    def test_late_profile_is_not_stored_under_the_old_name(self):
        self.assert_nothing_stored('profil', 'profile')

    def test_rename_right_before_the_write_lock_stores_nothing(self):
        real = api.Handler.settings_store
        renamed = []

        class RenamesBeforeTheLock:
            def __init__(self, db):
                self.db = db

            def execute(self, statement, *values):
                if statement == 'BEGIN IMMEDIATE':
                    renamed.append(case.rename()[0])
                return self.db.execute(statement, *values)

        case = self
        with mock.patch.object(api.Handler, 'settings_store', lambda handler, db, *args: real(handler, RenamesBeforeTheLock(db), *args)):
            st, j, _ = self.req('PUT', '/api/einstellungen/x01', {'start': 501}, cookie=self.player)
        self.assertEqual(renamed, [200])
        self.assertEqual(st, 401, j)
        self.assertEqual(self.sql('SELECT * FROM einstellungen'), [])

    def write_attempt_is_locked_out(self):
        other = sqlite3.connect(self.db, timeout=0, isolation_level=None)
        try:
            other.execute('BEGIN IMMEDIATE')
            other.execute('ROLLBACK')
            return False
        except sqlite3.OperationalError:
            return True
        finally:
            other.close()

    def test_settings_are_checked_and_written_under_the_write_lock(self):
        real = api.jetzt
        locked = []

        def clock():
            locked.append(self.write_attempt_is_locked_out())
            return real()
        with mock.patch.object(api, 'jetzt', clock):
            self.assertEqual(self.req('PUT', '/api/einstellungen/x01', {'start': 501}, cookie=self.player)[0], 200)
        self.assertTrue(locked[-1], 'the time of the entry is taken between the check and the write')

    def test_renaming_holds_the_write_lock_from_the_checks_on(self):
        real = rename.check_allowed
        locked = []

        def check_then_try(*args):
            real(*args)
            locked.append(self.write_attempt_is_locked_out())
        with mock.patch.object(rename, 'check_allowed', check_then_try):
            self.renamed()
        self.assertEqual(locked, [True])


class TestFormerName(RenameBase):
    def setUp(self):
        super().setUp()
        self.player = self.renamed()

    def test_owner_returns_after_the_waiting_time(self):
        with self.later(rename.COOLDOWN_MS):
            st, j, _ = self.rename('Max Muster')
        self.assertEqual(st, 200, j)
        self.assertIn(OLD, self.account_names())
        self.assertEqual([r['alt'] for r in self.sql('SELECT alt FROM fruehere_namen')], [NEW])

    def test_one_change_in_30_days(self):
        with self.later(30 * DAY - 1000):
            st, j, _ = self.rename('Dritter Name')
        self.assertEqual(st, 429, j)
        self.assertRegex(j['fehler'], r'ab dem \d\d\.\d\d\.\d{4}')
        with self.later(30 * DAY):
            self.assertEqual(self.rename('Dritter Name')[0], 200)

    def test_others_cannot_take_it(self):
        st, j, _ = self.rename('Max Muster', cookie=self.other)
        self.assertEqual(st, 409, j)
        with self.assertRaises(api.Fehler) as refused:
            self.app.create_account(OLD, 'spieler', 'Anzeige Neu')
        self.assertEqual(refused.exception.status, 409)

    def test_login_answers_like_an_unknown_name(self):
        real, calls = api.scrypt_compute, []

        def counted(*args, **kwargs):
            calls.append(args)
            return real(*args, **kwargs)
        answers = []
        for name in (OLD, 'gibt.es.nicht'):
            with mock.patch.object(api, 'scrypt_compute', counted):
                st, j, set_cookie = self.req('POST', '/api/login', {'name': name, 'passwort': PW})
            answers.append((st, j, set_cookie, len(calls)))
            calls.clear()
        self.assertEqual(answers[0], answers[1])
        self.assertEqual(answers[0][0], 401)
        self.assertEqual(self.req('POST', '/api/login', {'name': NEW, 'passwort': PW})[0], 200)

    def test_account_list_names_the_former_name(self):
        entry = self.req('GET', '/api/konten', cookie=self.player)[1]['konten'][0]
        self.assertEqual((entry['name'], entry['frueher']), (NEW, [OLD]))
        others = self.req('GET', '/api/konten', cookie=self.other)[1]['konten']
        self.assertNotIn('frueher', others[0])
        self.assertNotIn(OLD, json.dumps(others))

    def test_reservation_passes_to_whoever_carries_the_name(self):
        """A step back to the version without reservations let somebody else register the former name."""
        self.sql('INSERT INTO konten(name, anzeigename, rolle, aktiv, passwort_hash, erstellt, geaendert) '
                 "SELECT ?, 'Zweite Person', 'spieler', 1, passwort_hash, 1, 1 FROM konten WHERE name=?", OLD, NEW)
        second = self.token_aus(self.req('POST', '/api/login', {'name': OLD, 'passwort': PW})[2])
        st, j, _ = self.rename('Dritter Name', cookie=second)
        self.assertEqual(st, 200, j)
        self.assertEqual([tuple(r) for r in self.sql('SELECT alt, konto FROM fruehere_namen')], [(OLD, 'dritter.name')])

    def purge(self, account):
        self.sql('UPDATE konten SET loeschen_ab=1, aktiv=0 WHERE name=?', account)
        self.assertEqual(self.app.purge_due(), 1)

    def leave_under(self, name, game='x01'):
        """Rows as a late request of an earlier version left them under a name that was already given up."""
        for table in ('einstellungen', 'profile'):
            self.sql(f'INSERT INTO {table} VALUES(?,?,?,1)', name, game, '{"rest": 1}')
        self.sql('INSERT INTO fehlversuche VALUES(?,?,1,0,1)', name, '198.51.100.7')

    def owners(self):
        return {t: [r[0] for r in self.sql(f'SELECT {c} FROM {t}')]
                for t, c in (('einstellungen', 'konto'), ('profile', 'konto'), ('fehlversuche', 'name'))}

    def test_purge_removes_what_is_left_under_former_names(self):
        self.leave_under(OLD)
        self.purge(NEW)
        self.assertEqual(self.owners(), {'einstellungen': [], 'profile': [], 'fehlversuche': []})

    def test_purge_spares_the_account_that_carries_the_former_name_now(self):
        self.sql('INSERT INTO konten(name, anzeigename, rolle, aktiv, erstellt, geaendert) VALUES(?,?,?,1,1,1)', OLD, 'Zweite Person', 'spieler')
        self.leave_under(OLD)
        self.purge(NEW)
        self.assertEqual(self.owners(), {'einstellungen': [OLD], 'profile': [OLD], 'fehlversuche': [OLD]})

    def test_returning_replaces_what_is_left_under_the_old_name(self):
        """The leftovers would collide with the rows that move (same game) or join the account again (other game)."""
        for table in ('einstellungen', 'profile'):
            self.sql(f'INSERT INTO {table} VALUES(?,?,?,2)', NEW, 'x01', '{"eigen": 1}')
        self.leave_under(OLD)
        for table in ('einstellungen', 'profile'):
            self.sql(f'INSERT INTO {table} VALUES(?,?,?,1)', OLD, 'cricket', '{"rest": 1}')
        with self.later(rename.COOLDOWN_MS):
            st, j, _ = self.rename('Max Muster')
        self.assertEqual(st, 200, j)
        for table in ('einstellungen', 'profile'):
            with self.subTest(table=table):
                self.assertEqual([tuple(r) for r in self.sql(f'SELECT konto, spiel, daten FROM {table}')], [(OLD, 'x01', '{"eigen": 1}')])

    def test_purge_removes_former_names_and_frees_them(self):
        db = self.app.db()
        try:
            db.execute('UPDATE konten SET loeschen_ab=1, aktiv=0 WHERE name=?', (NEW,))
        finally:
            db.close()
        self.assertEqual(self.req('POST', '/api/login', {'name': NEW, 'passwort': PW})[0], 401)
        self.app.purge_due()
        self.assertEqual(self.sql('SELECT COUNT(*) FROM fruehere_namen')[0][0], 0)
        self.app.create_account(OLD, 'spieler', 'Anzeige Neu')


class TestLateGames(RenameBase):
    """Games a device saved before the rename and sends afterwards."""

    def accounts_in(self, game_id):
        return sorted(r['konto'] for r in self.sql('SELECT konto FROM spiel_konten WHERE spiel_id=?', game_id))

    def test_own_game(self):
        cookie = self.renamed()
        st, j, game_id = self.send_game(self.players(OLD), cookie)
        self.assertEqual(st, 201, j)
        self.assertEqual(self.accounts_in(game_id), [NEW])
        stored = json.loads(self.sql('SELECT spieler FROM spiele WHERE id=?', game_id)[0]['spieler'])
        self.assertEqual(stored[0]['konto'], NEW)

    def test_game_of_a_guest_on_another_device(self):
        code = self.req('POST', '/api/gast/code', {}, cookie=self.other)[1]['code']
        self.assertEqual(self.req('POST', '/api/gast/annehmen', {'code': code}, cookie=self.player)[0], 200)
        self.renamed()
        st, j, game_id = self.send_game(self.players('erika.beispiel', OLD), self.other)
        self.assertEqual(st, 201, j)
        self.assertEqual(self.accounts_in(game_id), ['erika.beispiel', NEW])

    def test_guest_renamed_before_the_approval_began(self):
        """The host device still has the old name from an earlier evening; the account list does not tell it the new one."""
        cookie = self.renamed()
        code = self.req('POST', '/api/gast/code', {}, cookie=self.other)[1]['code']
        self.assertEqual(self.req('POST', '/api/gast/annehmen', {'code': code}, cookie=cookie)[0], 200)
        self.sql('UPDATE fruehere_namen SET seit=1')
        st, j, game_id = self.send_game(self.players('erika.beispiel', OLD), self.other)
        self.assertEqual(st, 201, j)
        self.assertEqual(self.accounts_in(game_id), ['erika.beispiel', NEW])

    def test_former_name_gives_no_rights_to_strangers(self):
        cookie = self.renamed()
        st, j, game_id = self.send_game(self.players(OLD), self.other)
        self.assertEqual(st, 403, j)
        st, j, game_id = self.send_game(self.players('erika.beispiel', OLD), self.other)
        self.assertEqual(st, 201, j)
        self.assertEqual(self.accounts_in(game_id), ['erika.beispiel'], 'without an approval the foreign account is stripped')
        self.assertEqual(self.req('GET', '/api/spiele', cookie=cookie)[1]['spiele'], [])

    def test_old_and_new_name_are_the_same_account(self):
        cookie = self.renamed()
        st, j, _ = self.send_game(self.players(OLD, NEW), cookie)
        self.assertEqual(st, 400, j)

    def test_old_and_new_name_of_an_approved_guest_are_the_same_account(self):
        code = self.req('POST', '/api/gast/code', {}, cookie=self.other)[1]['code']
        self.assertEqual(self.req('POST', '/api/gast/annehmen', {'code': code}, cookie=self.player)[0], 200)
        self.renamed()
        st, j, _ = self.send_game(self.players('erika.beispiel', OLD, NEW), self.other)
        self.assertEqual(st, 400, j)

    def test_foreign_name_sent_twice_without_an_approval_does_not_cost_the_game(self):
        st, j, game_id = self.send_game(self.players('erika.beispiel', OLD, OLD), self.other)
        self.assertEqual(st, 201, j)
        self.assertEqual(self.accounts_in(game_id), ['erika.beispiel'])

    def test_approved_guest_sent_twice_is_refused(self):
        code = self.req('POST', '/api/gast/code', {}, cookie=self.other)[1]['code']
        self.assertEqual(self.req('POST', '/api/gast/annehmen', {'code': code}, cookie=self.player)[0], 200)
        st, j, _ = self.send_game(self.players('erika.beispiel', OLD, OLD), self.other)
        self.assertEqual(st, 400, j)

    def test_stranger_cannot_tell_which_old_name_belongs_to_which_account(self):
        """Old and new name of one account get the answer that two unrelated foreign names get."""
        self.renamed()
        for own, status in ((('erika.beispiel',), 201), ((), 403)):
            answers = []
            for pair in ((OLD, NEW), ('fremd.eins', 'fremd.zwei')):
                st, j, game_id = self.send_game(self.players(*own, *pair), self.other)
                answers.append((st, {k: v for k, v in j.items() if k != 'id'}, self.accounts_in(game_id)))
            with self.subTest(own=own):
                self.assertEqual(answers[0], answers[1])
                self.assertEqual(answers[0][0], status)

    def test_name_that_an_account_has_is_not_redirected(self):
        self.renamed()
        self.sql('INSERT INTO konten(name, anzeigename, rolle, aktiv, erstellt, geaendert) VALUES(?,?,?,1,1,1)', OLD, 'Alt', 'spieler')
        db = self.app.db()
        try:
            self.assertEqual(rename.current_names(db, [OLD]), {OLD: OLD})
            self.assertEqual(rename.former_names(db, {}), {})
        finally:
            db.close()

    def test_renamed_between_check_and_write_lock(self):
        """A player renamed while the game is being checked: the device sends again instead of losing that player's account."""
        code = self.req('POST', '/api/gast/code', {}, cookie=self.other)[1]['code']
        self.assertEqual(self.req('POST', '/api/gast/annehmen', {'code': code}, cookie=self.player)[0], 200)
        self.renamed()
        real = rename.current_names
        calls = []

        def stale_first(db, names):
            calls.append(None)
            return {n: n for n in names} if len(calls) == 1 else real(db, names)
        with mock.patch.object(rename, 'current_names', stale_first):
            st, j, game_id = self.send_game(self.players('erika.beispiel', OLD), self.other)
        self.assertEqual(st, 503, j)
        self.assertEqual(self.accounts_in(game_id), [])


class TestGuestSeesFormerNames(RenameBase):
    """GET /api/konten of a host: only names the guest gave up since the approval began."""
    def approve(self):
        code = self.req('POST', '/api/gast/code', {}, cookie=self.other)[1]['code']
        self.assertEqual(self.req('POST', '/api/gast/annehmen', {'code': code}, cookie=self.player)[0], 200)

    def former_seen_by(self, cookie):
        accounts = self.req('GET', '/api/konten', cookie=cookie)[1]['konten']
        return next(a for a in accounts if a['name'] == NEW).get('frueher')

    def test_name_given_up_during_the_approval(self):
        self.approve()
        self.renamed()
        self.assertEqual(self.former_seen_by(self.other), [OLD])

    def test_boundary_is_the_start_of_the_approval(self):
        self.approve()
        cookie = self.renamed()
        start = self.sql('SELECT bis FROM gastfreigaben')[0]['bis'] - APPROVAL
        for seit, seen in ((start, [OLD]), (start - 1, None)):
            with self.subTest(seit=seit - start):
                self.sql('UPDATE fruehere_namen SET seit=?', seit)
                self.assertEqual(self.former_seen_by(self.other), seen)
                self.assertEqual(self.former_seen_by(cookie), [OLD], 'the owner sees every former name')

    def test_admin_sees_older_names_too(self):
        self.approve()   # an admin who is a host as well is not limited to the time of the approval
        self.renamed()
        self.sql('UPDATE fruehere_namen SET seit=1')
        self.sql("UPDATE konten SET rolle='admin' WHERE name='erika.beispiel'")
        self.assertEqual(self.former_seen_by(self.other), [OLD])


class TestOnlineMatch(RenameBase):
    def setUp(self):
        super().setUp()
        self.make_friends(self.player, OLD, self.other, 'erika.beispiel')

    def invite(self):
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': OLD, 'einstellungen': {'start': 170}}, cookie=self.other)
        self.assertEqual(st, 201, j)
        return j['id']

    def test_offered_match_blocks(self):
        self.invite()
        st, j, _ = self.rename()
        self.assertEqual(st, 409, j)
        self.assertIn('Online-Match', j['fehler'])

    def test_open_match_is_named_before_a_taken_name(self):
        self.invite()
        st, j, _ = self.rename('Erika Beispiel')
        self.assertEqual(st, 409, j)
        self.assertIn('Online-Match', j['fehler'])

    def test_rename_while_the_cleanup_closes_the_match(self):
        """The cleanup reads the abandoned match before its write lock and books the statistics afterwards."""
        mid = self.invite()
        st, match, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.player)
        self.assertEqual(st, 200, match)
        thrower = self.player if match['anwurf'] == match['ich'] else self.other
        visit = {'nr': 0, 'darts': [{'n': 20, 'm': 1, 'x': None, 'y': None}] * 3}
        self.assertEqual(self.req('POST', f'/api/online/{mid}/aufnahme', visit, cookie=thrower)[0], 200)
        self.sql('UPDATE online_matches SET geaendert=geaendert-?', online.INACTIVE_MS + 1000)
        real = self.app.online._close
        answers = []

        def rename_first(*args):
            self.app.online._close = real
            answers.append(self.rename()[0])
            return real(*args)
        db = self.app.db()
        try:
            self.app.online.last_run = 0
            with mock.patch.object(self.app.online, '_close', rename_first):
                self.app.online.cleanup(db)
        finally:
            db.close()
        self.assertEqual(answers, [200])
        self.assertEqual(sorted(r['konto'] for r in self.sql('SELECT konto FROM spiel_konten WHERE spiel_id=?', mid)),
                         ['erika.beispiel', NEW])

    def test_running_match_blocks(self):
        mid = self.invite()
        self.assertEqual(self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.player)[0], 200)
        self.assertEqual(self.rename()[0], 409)

    def test_expired_invitation_does_not_block(self):
        self.invite()
        self.sql('UPDATE online_matches SET erstellt=erstellt-?', online.INVITATION_MS + 1000)
        st, j, _ = self.rename()
        self.assertEqual(st, 200, j)

    def test_abandoned_match_does_not_block(self):
        mid = self.invite()
        self.assertEqual(self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.player)[0], 200)
        self.sql('UPDATE online_matches SET geaendert=geaendert-?', online.INACTIVE_MS + 1000)
        self.assertEqual(self.rename()[0], 200)


class TestAfterwards(RenameBase):
    def test_other_sessions_and_codes_end_and_this_browser_stays(self):
        second = self.token_aus(self.req('POST', '/api/login', {'name': OLD, 'passwort': PW})[2])
        code = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.player)[1]['code']
        st, j, set_cookie = self.rename()
        self.assertEqual((st, j), (200, {'konto': NEW, 'bisher': OLD}))
        self.assertEqual(self.req('GET', '/api/ich', cookie=second)[0], 401)
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.player)[0], 401)
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.token_aus(set_cookie))[1]['konto'], NEW)
        self.assertNotEqual(self.req('POST', '/api/koppeln', {'code': code})[0], 200)
        known = re.search(r'darts_bekannt=[^;]+', set_cookie).group()
        self.fill_account_limit(NEW)
        self.assertEqual(self.req('POST', '/api/login', {'name': NEW, 'passwort': PW})[0], 429)
        st, j, _ = self.req('POST', '/api/login', {'name': NEW, 'passwort': PW}, kopf={'Cookie': known})
        self.assertEqual(st, 200, 'the new cookie counts as a known browser for the new name')

    def test_open_invitation_link_is_dead(self):
        self.sql('INSERT INTO einladungen VALUES(?,?,1,?,0)', api.sha('offener-link'), OLD, api.jetzt() + DAY)
        self.renamed()
        self.assertNotEqual(self.req('POST', '/api/einladung', {'token': 'offener-link', 'passwort': 'neues-passwort-1'})[0], 200)

    def test_log_has_no_names(self):
        with contextlib.redirect_stderr(io.StringIO()) as log:
            self.renamed()
        self.assertIn('konto umbenannt', log.getvalue())
        self.assertNotIn(OLD, log.getvalue())
        self.assertNotIn(NEW, log.getvalue())


class TestOtherAccountRenamed(RenameBase):
    """A page loaded before a rename still sends the former name of the OTHER account. The change has to reach that account."""

    # way: (method, path, acting cookie, status when it applies, status for a name nobody has)
    WAYS = {
        'end the approval of a host': ('DELETE', '/api/gast/freigaben/{}', 'other', 204, 204),
        'remove a friend': ('DELETE', '/api/freunde/{}', 'other', 200, 200),
        'accept a request': ('POST', '/api/freunde/{}/annehmen', 'other', 200, 404),
        'decline a request': ('POST', '/api/freunde/{}/ablehnen', 'other', 200, 404),
        'admin deletes a picture': ('DELETE', '/api/verwaltung/konten/{}/bild', 'admin', 200, 200),
    }

    def setUp(self):
        super().setUp()
        self.admin = self.konto('mia.beispiel', 'admin', anzeige='Anzeige Mia')

    def seed(self, way, name):
        """What the way changes, between `name` and erika (the one who acts)."""
        first, second = sorted((name, 'erika.beispiel'))
        if way == 'end the approval of a host':
            self.sql('INSERT INTO gastfreigaben VALUES(?,?,?)', name, 'erika.beispiel', api.jetzt() + APPROVAL - 1000)   # began a second ago
        elif way == 'remove a friend':
            self.sql("INSERT INTO freundschaften VALUES(?,?,'ok',?,1)", first, second, name)
        elif way == 'admin deletes a picture':
            self.sql('INSERT INTO profilbilder VALUES(?,?,?,?,1)', name, 'image/jpeg', b'x', 'h')
        else:
            self.sql("INSERT INTO freundschaften VALUES(?,?,'offen',?,1)", first, second, name)

    def state(self):
        queries = {'approval': 'SELECT gastgeber FROM gastfreigaben', 'picture': 'SELECT konto FROM profilbilder',
                   'friendship': "SELECT CASE WHEN a='erika.beispiel' THEN b ELSE a END || ' ' || status FROM freundschaften",
                   'rejection': 'SELECT von FROM freund_ablehnungen'}
        return {kind: sorted(row[0] for row in self.sql(query)) for kind, query in queries.items()}

    def after(self, way, name):
        """The state once the way has reached the account that is called `name` today."""
        empty = {'approval': [], 'picture': [], 'friendship': [], 'rejection': []}
        if way == 'accept a request':
            return dict(empty, friendship=[f'{name} ok'])
        return dict(empty, rejection=[name]) if way == 'decline a request' else empty

    def send(self, way, name):
        method, path, actor, _, _ = self.WAYS[way]
        return self.req(method, path.format(name), {}, cookie=getattr(self, actor))

    def for_each_way(self, check):
        """Runs `check(way)` for every way, each on an empty database."""
        for index, way in enumerate(self.WAYS):
            with self.subTest(way):
                if index:
                    self.tearDown()
                    self.doCleanups()
                    self.setUp()
                check(way)

    def test_former_name_reaches_the_renamed_account(self):
        def check(way):
            self.seed(way, OLD)
            self.renamed()
            st, j, _ = self.send(way, OLD)
            self.assertEqual((st, self.state()), (self.WAYS[way][3], self.after(way, NEW)), j)
            if way != 'accept a request':   # a new friend is listed under today's name
                self.assertNotIn(NEW, json.dumps(j))
        self.for_each_way(check)

    def test_account_that_was_not_renamed_is_reached_as_before(self):
        def check(way):
            self.seed(way, OLD)
            st, j, _ = self.send(way, OLD)
            self.assertEqual((st, self.state()), (self.WAYS[way][3], self.after(way, OLD)), j)
        self.for_each_way(check)

    def test_unknown_name_changes_nothing(self):
        def check(way):
            self.seed(way, OLD)
            self.renamed()
            before = self.state()
            st, j, _ = self.send(way, 'niemand')
            self.assertEqual((st, self.state()), (self.WAYS[way][4], before), j)
        self.for_each_way(check)

    def test_name_that_an_account_has_today_is_not_redirected(self):
        """After a step back to a version without reservations another account can carry a former name."""
        def check(way):
            self.renamed()
            reserved = tuple(self.sql(f'SELECT * FROM {FORMER_NAMES_TABLE}')[0])
            self.sql(f'DELETE FROM {FORMER_NAMES_TABLE}')
            self.konto(OLD, anzeige='Anzeige Nachfolger')
            self.sql(f'INSERT INTO {FORMER_NAMES_TABLE} VALUES(?,?,?)', *reserved)
            self.seed(way, NEW)
            untouched = self.state()
            self.seed(way, OLD)
            st, j, _ = self.send(way, OLD)
            expected = {kind: sorted(untouched[kind] + self.after(way, OLD)[kind]) for kind in untouched}
            self.assertEqual((st, self.state()), (self.WAYS[way][3], expected), j)
        self.for_each_way(check)

    def test_name_is_resolved_and_changed_under_one_write_lock(self):
        watched = ('SELECT konto FROM fruehere_namen', 'DELETE FROM', 'UPDATE freundschaften')

        def check(way):
            connect, seen = self.app.db, []

            def traced_connection():
                db = connect()
                db.set_trace_callback(lambda statement: statement.startswith(watched)
                                      and seen.append((statement.split()[0], self.write_attempt_is_locked_out())))
                return db
            self.seed(way, OLD)
            self.renamed()
            with mock.patch.object(self.app, 'db', traced_connection):
                st, j, _ = self.send(way, OLD)
            self.assertEqual(st, self.WAYS[way][3], j)
            self.assertEqual(seen[0], ('SELECT', True), seen)
            self.assertGreater(len(seen), 1, seen)
            self.assertTrue(all(locked for _, locked in seen[:2]), seen)
        self.for_each_way(check)

    def test_own_request_sent_after_the_rename_is_not_withdrawn_under_the_former_name(self):
        """Anyone can send a request to a guessed account: withdrawing it under a former name would confirm the guess."""
        self.renamed()
        given_up = self.sql(f'SELECT seit FROM {FORMER_NAMES_TABLE}')[0][0]
        for sent, withdrawn in ((given_up - 1, True), (given_up, False), (given_up + 1, False)):
            with self.subTest(sent=sent - given_up):
                self.sql('DELETE FROM freundschaften')
                self.sql("INSERT INTO freundschaften VALUES(?,?,'offen','erika.beispiel',?)", *sorted((NEW, 'erika.beispiel')), sent)
                st, j, _ = self.req('DELETE', f'/api/freunde/{OLD}', {}, self.other)
                self.assertEqual((st, self.state()['friendship']), (200, [] if withdrawn else [f'{NEW} offen']), j)

    def test_current_name_withdraws_the_own_request_even_if_it_is_also_reserved(self):
        self.sql(f'INSERT INTO {FORMER_NAMES_TABLE} VALUES(?,?,1)', OLD, 'mia.beispiel')
        self.sql("INSERT INTO freundschaften VALUES(?,?,'offen','erika.beispiel',2)", *sorted((OLD, 'erika.beispiel')))
        self.assertEqual(self.req('DELETE', f'/api/freunde/{OLD}', {}, self.other)[0], 200)
        self.assertEqual(self.state()['friendship'], [])


class TestFormerNameAndLaterRelations(RenameBase):
    """A former name named in a path reaches only what began while the account still carried it. Anything made later never showed
    that name, so reaching it would confirm a guess about which account gave the name up."""

    # way: (method, path, what exists between the account that renames and erika, status when it applies)
    WAYS = {
        'accept a request': ('POST', '/api/freunde/{}/annehmen', 'received request', 200),
        'decline a request': ('POST', '/api/freunde/{}/ablehnen', 'received request', 200),
        'delete a received request': ('DELETE', '/api/freunde/{}', 'received request', 200),
        'withdraw an own request': ('DELETE', '/api/freunde/{}', 'own request', 200),
        'remove a friend': ('DELETE', '/api/freunde/{}', 'friendship', 200),
        'end the approval of a host': ('DELETE', '/api/gast/freigaben/{}', 'approval', 204),
    }

    def make(self, relation, session, name):
        """Through the API, between the account called `name` (signed in with `session`) and erika."""
        if relation == 'approval':
            code = self.req('POST', '/api/gast/code', {}, session)[1]['code']
            self.assertEqual(self.req('POST', '/api/gast/annehmen', {'code': code}, self.other)[0], 200)
        elif relation == 'friendship':
            self.make_friends(session, name, self.other, 'erika.beispiel')
        else:
            own = relation == 'own request'
            wanted = {'name': name if own else 'erika.beispiel'}
            self.assertEqual(self.req('POST', '/api/freunde', wanted, self.other if own else session)[0], 202)

    def began(self, relation):
        if relation == 'approval':
            return self.sql('SELECT bis FROM gastfreigaben')[0][0] - APPROVAL
        return self.sql('SELECT zeit FROM freundschaften')[0][0]

    def state(self):
        return [sorted(tuple(row) for row in self.sql(f'SELECT * FROM {table}'))
                for table in ('freundschaften', 'freund_ablehnungen', 'gastfreigaben')]

    def send(self, way, name):
        method, path = self.WAYS[way][:2]
        status, body, _ = self.req(method, path.format(name), {}, cookie=self.other)
        return status, body

    def assert_like_an_unknown_name(self, way, name):
        before = self.state()
        unknown = self.send(way, 'niemand')
        self.assertEqual((self.send(way, name), self.state()), (unknown, before))

    def assert_applies(self, way, name):
        before = self.state()
        status, body = self.send(way, name)
        self.assertEqual(status, self.WAYS[way][3], body)
        self.assertNotEqual(self.state(), before)

    def for_each_way(self, check):
        """Runs `check(way, relation)` for every way, each on an empty database."""
        for index, (way, (_, _, relation, _)) in enumerate(self.WAYS.items()):
            with self.subTest(way):
                if index:
                    self.tearDown()
                    self.doCleanups()
                    self.setUp()
                check(way, relation)

    def test_relation_made_after_the_rename_is_reached_by_todays_name_only(self):
        def check(way, relation):
            session = self.renamed()
            self.make(relation, session, NEW)
            self.assert_like_an_unknown_name(way, OLD)
            self.assert_applies(way, NEW)
        self.for_each_way(check)

    def test_relation_older_than_the_former_name_is_reached_and_a_tie_is_not(self):
        def check(way, relation):
            self.make(relation, self.player, OLD)
            began = self.began(relation)
            self.renamed()
            self.sql('UPDATE fruehere_namen SET seit=?', began)
            self.assert_like_an_unknown_name(way, OLD)
            self.sql('UPDATE fruehere_namen SET seit=?', began + 1)
            self.assert_applies(way, OLD)
        self.for_each_way(check)

    def test_every_former_name_has_its_own_limit(self):
        def check(way, relation):
            session = self.renamed()
            self.sql('UPDATE fruehere_namen SET seit=1')   # the waiting time until the next change is over
            self.make(relation, session, NEW)
            began = self.began(relation)
            self.renamed(THIRD_TYPED, session)
            self.sql('UPDATE fruehere_namen SET seit=? WHERE alt=?', began - 1, OLD)
            self.sql('UPDATE fruehere_namen SET seit=? WHERE alt=?', began + 1, NEW)
            self.assert_like_an_unknown_name(way, OLD)
            self.assert_applies(way, NEW)
        self.for_each_way(check)


class TestMail(MailBase):
    def setUp(self):
        super().setUp()
        self.player = self.account_with_mail(OLD, 'spieler@beispiel.test', 'altes-passwort-1')

    def rename(self):
        st, j, _ = self.req('POST', '/api/ich/name', {'name': NEW_TYPED, 'passwort': 'altes-passwort-1'}, cookie=self.player)
        self.assertEqual(st, 200, j)

    def test_registration_cannot_take_a_former_name(self):
        self.rename()
        st, j, _ = self.register(name='Max Muster', mail='neu@beispiel.test')
        self.assertEqual(st, 409, j)

    def test_code_requested_before_the_rename_cannot_be_confirmed(self):
        other = self.account_with_mail('lea.muster', 'lea@beispiel.test', 'altes-passwort-1')
        self.assertEqual(self.register(name='Neuer Name', mail='neu@beispiel.test')[0], 200)
        code = self.last_code()
        st, j, set_cookie = self.req('POST', '/api/ich/name', {'name': 'Neuer Name', 'passwort': 'altes-passwort-1'}, cookie=other)
        self.assertEqual(st, 200, j)
        self.age_former_names()
        st, j, _ = self.req('POST', '/api/ich/name', {'name': 'Anderer Name', 'passwort': 'altes-passwort-1'}, cookie=self.token_aus(set_cookie))
        self.assertEqual(st, 200, j)   # nobody has the name now, it is only reserved
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'neu@beispiel.test', 'code': code, 'name': 'Neuer Name', 'passwort': MAIL_PW})
        self.assertEqual(st, 409, j)

    def age_former_names(self):
        db = self.app.db()
        try:
            db.execute('UPDATE fruehere_namen SET seit=seit-?', (31 * DAY,))
        finally:
            db.close()

    def test_login_by_mail_and_open_reset_code(self):
        self.assertEqual(self.forgot('spieler@beispiel.test')[0], 200)
        code = self.last_code()
        self.rename()
        self.assertEqual(self.req('POST', '/api/login', {'name': 'spieler@beispiel.test', 'passwort': 'altes-passwort-1'})[0], 200)
        st, j, _ = self.req('POST', '/api/passwort-neu', {'mail': 'spieler@beispiel.test', 'code': code, 'passwort': 'neues-passwort-2'})
        self.assertEqual(st, 200, j)


class TestMigration(RenameBase):
    def test_existing_database_gets_the_table_and_nothing_else_changes(self):
        columns = {t: [r['name'] for r in self.sql(f'PRAGMA table_info("{t}")')]
                   for t in [r['name'] for r in self.sql("SELECT name FROM sqlite_master WHERE type='table'")] if t != FORMER_NAMES_TABLE}
        version = self.sql('PRAGMA user_version')[0][0]
        self.sql('DROP TABLE fruehere_namen')
        api.App(self.db, ['https://x.example'], 'https://x.example', cookie_secure=False)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM fruehere_namen')[0][0], 0)
        self.assertEqual(self.sql('PRAGMA user_version')[0][0], version, 'no version bump: the previous service keeps starting')
        for table, names in columns.items():
            self.assertEqual([r['name'] for r in self.sql(f'PRAGMA table_info("{table}")')], names, table)
        self.assertEqual(self.rename()[0], 200)


if __name__ == '__main__':
    unittest.main()
