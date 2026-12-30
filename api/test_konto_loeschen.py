# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for the self-service account deletion with a 7-day grace period (POST /api/ich/loeschen, sign-in cancels it, purge).

  python3 -m unittest discover -s api
"""
import contextlib
import io
import json
import os
import sqlite3
import sys
import threading
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import darts_api as api  # noqa: E402
import online  # noqa: E402
from test_darts_api import Basis  # noqa: E402

DAY = 24 * 3600 * 1000
PW = 'geheim123'
E170 = {'start': 170, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}
THROW = {'nr': 0, 'spieler': 0, 'x': 10, 'y': 20, 'n': 20, 'm': 3}
VISIT = {'spieler': 0, 'nr': 0, 'summe': 60, 'darts': 3}


class Loeschen(Basis):
    def setUp(self):
        super().setUp()
        self.td_dir = os.path.join(self.tmp.name, 'td')
        patcher = mock.patch.dict(os.environ, {'DARTS_TD_DIR': self.td_dir})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.admin = self.konto('admin1', 'admin', anzeige='Admin Eins')
        self.anna = self.konto('anna', anzeige='Anna Muster')
        self.ben = self.konto('ben', anzeige='Ben Beispiel')

    # ----- Helpers -----
    def delete(self, cookie, name='anna', pw=PW, **kw):
        return self.req('POST', '/api/ich/loeschen', {'name': name, 'passwort': pw}, cookie=cookie, **kw)

    def login(self, name='anna', pw=PW):
        return self.req('POST', '/api/login', {'name': name, 'passwort': pw})

    def row(self, name='anna'):
        db = self.app.db()
        try:
            return db.execute('SELECT aktiv, loeschen_ab, passwort_hash FROM konten WHERE name=?', (name,)).fetchone()
        finally:
            db.close()

    def sql(self, query, params=()):
        db = self.app.db()
        try:
            return db.execute(query, params).fetchall()
        finally:
            db.close()

    def exec(self, query, params=()):
        db = self.app.db()
        try:
            db.execute(query, params)
        finally:
            db.close()

    def put_game(self, sid, players, sender, throws=True):
        """Stores a game directly (the API only accepts foreign accounts with an approval)."""
        b = self.game(players, sid, wuerfe=[dict(THROW)] if throws else [], aufnahmen=[dict(VISIT)] if throws else [])
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            self.app.write_game(db, api.check_game(b), sender)
            db.execute('COMMIT')
        finally:
            db.close()

    @staticmethod
    def player(account, name=None, win=False):
        return {'name': name or account.capitalize(), 'konto': account, 'ergebnis': {'sieg': win, 'score': 7}}

    def make_due(self, name='anna'):
        """Sets the deadline into the past so the purge acts (after a real request)."""
        self.exec('UPDATE konten SET loeschen_ab=? WHERE name=?', (api.jetzt() - 1000, name))

    def all_text_columns(self):
        db = self.app.db()
        try:
            tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
            for table in tables:
                columns = [r[1] for r in db.execute(f'PRAGMA table_info({table})')]
                for column in columns:
                    for r in db.execute(f'SELECT {column} AS v FROM {table}'):
                        yield table, column, r['v']
        finally:
            db.close()

    def traces(self, needle):
        """Every table and column whose content mentions the name (text, JSON, BLOB)."""
        found = set()
        for table, column, v in self.all_text_columns():
            if isinstance(v, bytes):
                v = v.decode('latin-1')
            if isinstance(v, str) and needle in v.lower():
                found.add((table, column))
        return found


class TestEndpoint(Loeschen):
    def test_happy_path(self):
        t0 = api.jetzt()
        st, j, sc = self.delete(self.anna)
        self.assertEqual((st, j['ok']), (200, True))
        self.assertGreaterEqual(j['loeschen_ab'], t0 + 7 * DAY)
        self.assertLess(j['loeschen_ab'], api.jetzt() + 7 * DAY + 1000)
        self.assertIn('Max-Age=0', sc)
        self.assertTrue(sc.startswith('darts_sitzung=;'))
        r = self.row()
        self.assertEqual((r['aktiv'], r['loeschen_ab']), (0, j['loeschen_ab']))
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM sitzungen WHERE konto='anna'")[0]['n'], 0)
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.anna)[0], 401)

    def test_name_is_normalised_like_the_sign_in(self):
        self.assertEqual(self.delete(self.anna, name='  ANNA ')[0], 200)

    def test_wrong_name_400_nothing_changes(self):
        st, j, _ = self.delete(self.anna, name='ben')
        self.assertEqual((st, j['fehler']), (400, 'Der Benutzername stimmt nicht.'))
        self.assertEqual(self.row()['aktiv'], 1)
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.anna)[0], 200)

    def test_missing_or_wrong_typed_fields_400(self):
        for body in ({}, {'name': 'anna'}, {'passwort': PW}, {'name': 5, 'passwort': PW}, {'name': 'anna', 'passwort': ['x']},
                     {'name': 'a' * 65, 'passwort': PW}, {'name': 'anna', 'passwort': 'p' * 201}, {'name': '  ', 'passwort': PW}):
            self.app.limits_account.data.clear()   # the hourly limit counts every try; this test makes more than it allows
            st, j, _ = self.req('POST', '/api/ich/loeschen', body, cookie=self.anna)
            self.assertEqual((st, j['fehler']), (400, 'Benutzername und Passwort angeben.'), body)
        self.assertEqual(self.row()['aktiv'], 1)

    def test_wrong_password_403_then_lock(self):
        st, j, _ = self.delete(self.anna, pw='falsch-falsch', kopf=api_ip())
        self.assertEqual((st, j['fehler']), (403, 'Passwort falsch.'))
        self.assertEqual(self.row()['aktiv'], 1)
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.anna)[0], 200, 'the session stays: 403 is not "signed out"')
        for _ in range(api.LOCK_ATTEMPTS - 1):
            self.delete(self.anna, pw='falsch-falsch', kopf=api_ip())
        st, j, _ = self.delete(self.anna, kopf=api_ip())   # correct password, but the account and IP are locked now
        self.assertEqual(st, 429)
        self.assertEqual(self.row()['aktiv'], 1)

    def test_per_account_hourly_limit(self):
        for i in range(api.DELETE_PER_HOUR):
            self.assertEqual(self.delete(self.anna, name='ben')[0], 400)
        st, _, _ = self.delete(self.anna, name='ben')
        self.assertEqual(st, 429)

    def test_device_session_403(self):
        code = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.anna)[1]['code']
        st, _, sc = self.req('POST', '/api/koppeln', {'code': code})
        device = self.token_aus(sc)
        st, j, _ = self.delete(device)
        self.assertEqual(st, 403)
        self.assertEqual(self.row()['aktiv'], 1)

    def test_csrf_and_session_required(self):
        self.assertEqual(self.delete(self.anna, origin=None)[0], 403)
        self.assertEqual(self.delete(self.anna, origin='https://boese.example')[0], 403)
        self.assertEqual(self.delete(self.anna, typ='text/plain')[0], 403)
        self.assertEqual(self.delete(None)[0], 401)
        self.assertEqual(self.req('GET', '/api/ich/loeschen', cookie=self.anna)[0], 405)
        self.assertEqual(self.row()['aktiv'], 1)

    def test_last_admin_409_with_second_admin_ok(self):
        st, j, _ = self.delete(self.admin, name='admin1')
        self.assertEqual((st, j['fehler']), (409, 'Der letzte aktive Admin kann nicht gelöscht werden.'))
        self.assertEqual(self.row('admin1')['aktiv'], 1)
        self.konto('admin2', 'admin')
        self.assertEqual(self.delete(self.admin, name='admin1')[0], 200)
        # the other one is the last now
        second = self.login('admin2')[2]
        st, _, _ = self.delete(self.token_aus(second), name='admin2')
        self.assertEqual(st, 409)

    def test_pending_admin_does_not_count_as_second_admin(self):
        self.konto('admin2', 'admin')
        self.exec("UPDATE konten SET aktiv=0, loeschen_ab=? WHERE name='admin2'", (api.jetzt() + DAY,))
        self.assertEqual(self.delete(self.admin, name='admin1')[0], 409)

    def test_closes_sessions_codes_invitations_and_mail_codes(self):
        self.exec("UPDATE konten SET mail='anna@example.org' WHERE name='anna'")
        self.exec("INSERT INTO mailcodes(zweck, mail, code_hash, laeuft_ab) VALUES('reset','anna@example.org','x',?)", (api.jetzt() + DAY,))
        self.req('POST', '/api/ich/koppelcode', {}, cookie=self.anna)
        db = self.app.db()
        try:
            self.app.create_invitation(db, 'anna')
            self.app.gast.migriere(db)
            db.execute("INSERT INTO gastfreigaben VALUES('anna','ben',?)", (api.jetzt() + DAY,))
        finally:
            db.close()
        self.assertEqual(self.delete(self.anna)[0], 200)
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM koppelcodes WHERE konto='anna'")[0]['n'], 0)
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM einladungen WHERE konto='anna' AND benutzt=0")[0]['n'], 0)
        self.assertEqual(self.sql('SELECT COUNT(*) AS n FROM gastfreigaben')[0]['n'], 0)
        self.assertEqual(self.sql('SELECT COUNT(*) AS n FROM mailcodes')[0]['n'], 0)

    def test_online_match_resigned_and_invitations_closed(self):
        self.make_friends(self.anna, 'anna', self.ben, 'ben')
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'ben', 'einstellungen': E170}, cookie=self.anna)
        running = j['id']
        self.assertEqual(self.req('POST', f'/api/online/{running}/annehmen', {}, cookie=self.ben)[0], 200)
        sent = self.req('POST', '/api/online/einladen', {'an': 'ben', 'einstellungen': E170}, cookie=self.anna)[1]['id']
        cara = self.konto('cara')
        self.make_friends(self.anna, 'anna', cara, 'cara')
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'anna', 'einstellungen': E170}, cookie=cara)
        self.assertEqual(st, 201, j)
        received = j['id']
        self.assertEqual(self.delete(self.anna)[0], 200)
        status = {r['id']: (r['status'], r['sieger']) for r in self.sql('SELECT id, status, sieger FROM online_matches')}
        self.assertEqual(status[running], ('aufgegeben', 1))   # ben (index 1, the invitee) wins
        self.assertEqual(status[sent][0], 'zurueckgezogen')
        self.assertEqual(status[received][0], 'abgelehnt')
        arts = [r['art'] for r in self.sql('SELECT art FROM online_ereignisse WHERE match=? ORDER BY nr', (running,))]
        self.assertEqual(arts[-1], 'ende')
        self.assertEqual(self.req('GET', '/api/online/offen', cookie=self.ben)[1]['laufend'], [])

    def test_resigned_online_match_with_visits_writes_statistics(self):
        self.make_friends(self.anna, 'anna', self.ben, 'ben')
        mid = self.req('POST', '/api/online/einladen', {'an': 'ben', 'einstellungen': E170}, cookie=self.anna)[1]['id']
        j = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.ben)[1]
        up = self.anna if j['stand']['dran'] == 0 else self.ben
        darts = [{'n': 20, 'm': 1, 'x': None, 'y': None}] * 3
        self.assertEqual(self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': darts}, cookie=up)[0], 200)
        self.assertEqual(self.delete(self.anna)[0], 200)
        self.assertEqual(len(self.sql('SELECT 1 FROM spiel_konten WHERE spiel_id=?', (mid,))), 2)

    def test_english_errors(self):
        kopf = {'X-Sprache': 'en'}
        self.assertEqual(self.delete(self.anna, name='ben', kopf=kopf)[1]['fehler'], 'The username does not match.')
        self.assertEqual(self.delete(self.anna, pw='falsch-falsch', kopf={**kopf, **api_ip()})[1]['fehler'], 'Wrong password.')
        self.assertEqual(self.delete(self.admin, name='admin1', kopf=kopf)[1]['fehler'], 'The last active admin cannot be deleted.')
        self.assertEqual(self.req('POST', '/api/ich/loeschen', {}, cookie=self.anna, kopf=kopf)[1]['fehler'], 'Please enter your username and password.')


def api_ip():
    return {'X-Real-IP': '198.18.9.9'}


class TestSignIn(Loeschen):
    def test_sign_in_during_grace_cancels_and_flags(self):
        self.delete(self.anna)
        st, j, sc = self.login()
        self.assertEqual((st, j['loeschung_abgebrochen'], j['konto']), (200, True, 'anna'))
        r = self.row()
        self.assertEqual((r['aktiv'], r['loeschen_ab']), (1, None))
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.token_aus(sc))[0], 200)
        st, j, _ = self.login()
        self.assertNotIn('loeschung_abgebrochen', j)

    def test_wrong_password_in_grace_stays_pending(self):
        self.delete(self.anna)
        st, j, _ = self.login(pw='falsch-falsch')
        self.assertEqual((st, j['fehler']), (401, 'Name oder Passwort falsch.'))
        r = self.row()
        self.assertEqual(r['aktiv'], 0)
        self.assertIsNotNone(r['loeschen_ab'])

    def test_normal_login_has_no_flag(self):
        st, j, _ = self.login('ben')
        self.assertEqual(st, 200)
        self.assertNotIn('loeschung_abgebrochen', j)

    def test_after_deadline_before_purge_401(self):
        self.delete(self.anna)
        self.make_due()
        st, j, _ = self.login()
        self.assertEqual((st, j['fehler']), (401, 'Name oder Passwort falsch.'))
        self.assertEqual(self.row()['aktiv'], 0)

    def test_admin_deactivated_stays_blocked_without_flag(self):
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/anna', {'aktiv': False}, cookie=self.admin)[0], 200)
        st, j, _ = self.login()
        self.assertEqual(st, 401)
        self.assertNotIn('loeschung_abgebrochen', j)
        r = self.row()
        self.assertEqual((r['aktiv'], r['loeschen_ab']), (0, None))

    def test_data_stays_intact_in_grace(self):
        self.put_game('11111111-1111-1111-1111-111111111111', [self.player('anna', win=True)], 'anna')
        self.exec("INSERT INTO einstellungen VALUES('anna','x01','{}',1)")
        self.delete(self.anna)
        token = self.token_aus(self.login()[2])
        st, j, _ = self.req('GET', '/api/spiele', cookie=token)
        self.assertEqual((st, len(j['spiele'])), (200, 1))
        self.assertEqual(len(self.sql("SELECT 1 FROM einstellungen WHERE konto='anna'")), 1)

    def test_admin_put_aktiv_clears_the_deadline(self):
        self.delete(self.anna)
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/anna', {'aktiv': True}, cookie=self.admin)[0], 200)
        r = self.row()
        self.assertEqual((r['aktiv'], r['loeschen_ab']), (1, None))

    def test_admin_deactivation_keeps_the_erasure_request(self):
        self.delete(self.anna)
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/anna', {'aktiv': False}, cookie=self.admin)[0], 200)
        self.assertIsNotNone(self.row()['loeschen_ab'])
        self.make_due()
        self.assertEqual(self.app.purge_due(), 1)
        self.assertIsNone(self.row())

    def test_admin_cannot_reactivate_after_the_deadline(self):
        self.delete(self.anna)
        self.make_due()
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/anna', {'aktiv': True}, cookie=self.admin)
        self.assertEqual((st, j['fehler']), (409, 'Das Konto wird gerade gelöscht.'))
        self.assertEqual(self.row()['aktiv'], 0)
        self.assertEqual(self.app.purge_due(), 1)

    def test_admin_put_without_aktiv_keeps_the_deadline(self):
        self.delete(self.anna)
        self.req('PUT', '/api/verwaltung/konten/anna', {'anzeigename': 'Neu'}, cookie=self.admin)
        self.assertIsNotNone(self.row()['loeschen_ab'])


class TestPurge(Loeschen):
    SOLO = '22222222-2222-2222-2222-222222222222'
    SHARED = '33333333-3333-3333-3333-333333333333'
    BY_OTHER = '44444444-4444-4444-4444-444444444444'
    BY_ANNA_ONLY_BEN = '55555555-5555-5555-5555-555555555555'

    def seed(self):
        """Everything that can hang on 'anna'. Returns the training file paths."""
        self.put_game(self.SOLO, [self.player('anna', 'Anna Muster', True)], 'anna')
        self.put_game(self.SHARED, [self.player('anna', 'Anna Muster', True), self.player('ben', 'Ben Beispiel')], 'anna')
        self.put_game(self.BY_OTHER, [self.player('ben', 'Ben Beispiel', True), self.player('anna', 'Anna Muster')], 'ben')
        self.put_game(self.BY_ANNA_ONLY_BEN, [self.player('ben', 'Ben Beispiel')], 'anna', throws=False)
        self.make_friends(self.anna, 'anna', self.ben, 'ben')
        db = self.app.db()
        try:
            db.execute("UPDATE konten SET mail='anna@example.org' WHERE name='anna'")
            db.execute("INSERT INTO mailcodes(zweck, mail, code_hash, laeuft_ab, daten) VALUES('reset','anna@example.org','x',?,'{\"name\":\"anna\"}')",
                       (api.jetzt() + DAY,))
            db.execute("INSERT INTO einstellungen VALUES('anna','x01','{\"a\":1}',1)")
            db.execute("INSERT INTO profile VALUES('anna','x01','{\"b\":1}',1)")
            db.execute("INSERT INTO fehlversuche VALUES('anna','198.18.1.1',2,0,1)")
            db.execute("INSERT INTO fehlversuche VALUES(?,'198.18.1.1',2,0,1)", (api.hashed_lock_name('anna@example.org'),))
            db.execute("INSERT INTO profilbilder VALUES('anna','image/png',?,?,1)", (b'\x89PNG anna', 'h'))
            db.execute("INSERT INTO gastfreigaben VALUES('anna','ben',?)", (api.jetzt() + DAY,))
            db.execute("INSERT INTO gastcodes(gastgeber, code_hash, laeuft_ab) VALUES('anna','c',?)", (api.jetzt() + DAY,))
            db.execute("INSERT INTO td_einwilligung VALUES('anna',1,?)", (api.trainingsdaten.TD_VERSION,))
            files = []
            for spieler, konto, zeit in (('anna', 'ben', 1760000000000), ('ben', 'anna', 1760000100000), ('ben', 'ben', 1760000200000)):
                i = db.execute("INSERT INTO td_aufnahmen(konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes) VALUES(?,?,?,'x01',1,'[]','[]',0,100)",
                               (konto, spieler, zeit)).lastrowid
                for camera in (1, 2):
                    path = os.path.join(self.app.trainingsdaten.folder(), self.app.trainingsdaten.rel_path(zeit, i, camera))
                    self.app.trainingsdaten.write_file(path, b'\xff\xd8\xff' + b'x' * 97)
                    files.append((spieler, konto, path))
            db.execute('UPDATE td_summe SET bytes=300 WHERE id=1')
        finally:
            db.close()
        # an online match with a finished game and events
        mid = 'a' * 32
        self.exec("INSERT INTO online_matches(id, von, an, einstellungen, status, erstellt, geaendert) VALUES(?, 'anna', 'ben', '{}', 'beendet', 1, 1)", (mid,))
        self.exec("INSERT INTO online_ereignisse VALUES(?,1,'anna','einladung','{\"von\":\"anna\"}',1)", (mid,))
        return files

    def purge_all(self):
        self.assertEqual(self.delete(self.anna)[0], 200)
        self.make_due()
        buf = io.StringIO()
        with contextlib.redirect_stderr(buf):
            n = self.app.purge_due()
        return n, buf.getvalue()

    def test_purge_leaves_no_trace_of_the_name(self):
        files = self.seed()
        self.assertIn(('konten', 'name'), self.traces('anna'))   # the scan itself works
        n, log = self.purge_all()
        self.assertEqual(n, 1)
        self.assertEqual(self.traces('anna'), set(), 'no table keeps the account name')
        self.assertEqual(self.traces('muster'), set(), 'no table keeps the display name')
        self.assertIsNone(self.row())
        self.assertNotIn('anna', log)
        self.assertIn(f"konto geloescht konto={self.app.account_hash('anna')}", log)
        for spieler, konto, path in files:
            self.assertEqual(os.path.exists(path), 'anna' not in (spieler, konto), path)

    def test_games_shared_games_stay_for_the_others(self):
        self.seed()
        self.purge_all()
        ids = {r['id']: r for r in self.sql('SELECT id, gesendet_von, spieler FROM spiele')}
        self.assertNotIn(self.SOLO, ids)
        self.assertEqual(set(ids), {self.SHARED, self.BY_OTHER, self.BY_ANNA_ONLY_BEN})
        self.assertEqual(ids[self.SHARED]['gesendet_von'], 'Gast')
        self.assertEqual(ids[self.BY_ANNA_ONLY_BEN]['gesendet_von'], 'Gast')
        self.assertEqual(ids[self.BY_OTHER]['gesendet_von'], 'ben')
        players = json.loads(ids[self.BY_OTHER]['spieler'])
        self.assertEqual([(p['name'], p['konto']) for p in players], [('Ben Beispiel', 'ben'), ('Gast', None)])
        for table in ('wuerfe', 'aufnahmen'):
            names = {(r['spiel_id'], r['konto'], r['spieler_name']) for r in self.sql(f'SELECT spiel_id, konto, spieler_name FROM {table}')}
            self.assertIn((self.SHARED, None, 'Gast'), names)
            self.assertIn((self.BY_OTHER, 'ben', 'Ben Beispiel'), names)

    def test_the_other_players_statistics_stay(self):
        self.seed()
        before = self.req('GET', '/api/statistik', cookie=self.ben)[1]['gesamt']['spiele']
        self.assertEqual(before, 3)
        self.purge_all()
        st, j, _ = self.req('GET', '/api/statistik', cookie=self.ben)
        self.assertEqual((st, j['gesamt']['spiele']), (200, 3))   # his games stay, only the solo game of the other account is gone
        self.assertEqual(len(self.req('GET', '/api/spiele', cookie=self.ben)[1]['spiele']), 3)

    def test_training_counter_stays_consistent(self):
        self.seed()
        self.purge_all()
        total = self.sql('SELECT bytes FROM td_summe')[0]['bytes']
        self.assertEqual(total, self.sql('SELECT COALESCE(SUM(bytes), 0) AS s FROM td_aufnahmen')[0]['s'])
        self.assertEqual(total, 100)

    def test_friends_guests_picture_and_settings_gone(self):
        self.seed()
        self.purge_all()
        for table in ('freundschaften', 'freund_ablehnungen', 'freund_einladungen', 'gastfreigaben', 'gastcodes', 'profilbilder', 'td_einwilligung',
                      'koppelcodes', 'einstellungen', 'profile', 'fehlversuche', 'mailcodes', 'online_matches', 'online_ereignisse'):
            self.assertEqual(self.sql(f'SELECT COUNT(*) AS n FROM {table}')[0]['n'], 0, table)
        self.assertEqual(self.req('GET', '/api/freunde', cookie=self.ben)[1]['freunde'], [])
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM sitzungen WHERE konto='anna'")[0]['n'], 0)

    def test_idempotent(self):
        self.seed()
        self.assertEqual(self.purge_all()[0], 1)
        self.assertEqual(self.app.purge_due(), 0)
        self.assertFalse(self.app.purge_account('anna'))

    def test_skips_not_yet_due(self):
        self.assertEqual(self.delete(self.anna)[0], 200)
        self.assertEqual(self.app.purge_due(), 0)
        self.assertIsNotNone(self.row())
        self.assertFalse(self.app.purge_account('anna'))

    def test_never_purges_active_or_admin_deactivated(self):
        self.exec('UPDATE konten SET loeschen_ab=1 WHERE name=?', ('ben',))   # active but with a stale date
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/anna', {'aktiv': False}, cookie=self.admin)[0], 200)
        self.assertEqual(self.app.purge_due(), 0)
        self.assertIsNotNone(self.row('ben'))
        self.assertIsNotNone(self.row('anna'))

    def test_skips_account_reactivated_between_select_and_lock(self):
        self.seed()
        self.delete(self.anna)
        self.make_due()
        real = self.app.purge_account

        def reactivate_then_purge(name, remove_images):
            self.exec('UPDATE konten SET aktiv=1, loeschen_ab=NULL WHERE name=?', (name,))   # the sign-in wins the race
            return real(name, remove_images)
        with mock.patch.object(self.app, 'purge_account', side_effect=reactivate_then_purge):
            self.assertEqual(self.app.purge_due(), 0)
        self.assertEqual(self.row()['aktiv'], 1)
        self.assertEqual(len(self.sql("SELECT 1 FROM einstellungen WHERE konto='anna'")), 1)
        self.assertEqual(len(self.sql('SELECT 1 FROM td_aufnahmen WHERE konto=? OR spieler=?', ('anna', 'anna'))), 2)

    def test_one_stuck_file_does_not_stop_the_other_removals(self):
        files = self.seed()
        self.assertGreater(len(files), 1)
        stuck = files[0][2]
        real_remove = os.remove
        def remove(path):
            if path == stuck:
                raise PermissionError(path)
            real_remove(path)
        self.delete(self.anna)
        self.make_due()
        log = io.StringIO()
        with mock.patch('os.remove', side_effect=remove), contextlib.redirect_stderr(log):
            self.assertEqual(self.app.purge_due(), 1)
        ben_only = [p for spieler, konto, p in files if 'anna' not in (spieler, konto)]
        self.assertEqual(sorted(p for _, _, p in files if os.path.exists(p)), sorted([stuck] + ben_only))
        self.assertIn('PermissionError', log.getvalue())
        self.assertNotIn('anna', log.getvalue())

    def test_files_stay_if_the_commit_fails(self):
        files = self.seed()
        self.delete(self.anna)
        self.make_due()
        with mock.patch.object(self.app.trainingsdaten, 'remove_files') as remove, \
                mock.patch.object(self.app, 'anonymise_participation', side_effect=sqlite3.OperationalError('boom')), \
                contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(self.app.purge_due(), 0)
        remove.assert_not_called()
        self.assertTrue(all(os.path.exists(p) for _, _, p in files))
        self.assertIsNotNone(self.row())
        self.assertEqual(len(self.sql('SELECT 1 FROM td_aufnahmen')), 3, 'rolled back as a whole')
        self.assertEqual(self.app.purge_due(), 1, 'the next run finishes it')

    def test_one_broken_account_does_not_block_the_others(self):
        self.konto('cara')
        self.delete(self.anna)
        self.delete(self.konto_cookie('cara'), name='cara')
        for name in ('anna', 'cara'):
            self.make_due(name)
        real = self.app.purge_account

        def flaky(name, remove_images):
            if name == 'anna':
                raise sqlite3.OperationalError('boom')
            return real(name, remove_images)
        with mock.patch.object(self.app, 'purge_account', side_effect=flaky), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(self.app.purge_due(), 1)
        self.assertIsNone(self.row('cara'))
        self.assertIsNotNone(self.row('anna'))

    def konto_cookie(self, name):
        return self.token_aus(self.login(name)[2])

    def test_two_threads_purge_once(self):
        self.seed()
        self.delete(self.anna)
        self.make_due()
        results, errors = [], []

        def run():
            try:
                results.append(self.app.purge_due())
            except Exception as e:   # pragma: no cover
                errors.append(e)
        threads = [threading.Thread(target=run) for _ in range(2)]
        with contextlib.redirect_stderr(io.StringIO()):
            for t in threads:
                t.start()
            for t in threads:
                t.join()
        self.assertEqual(errors, [])
        self.assertEqual(sum(results), 1)
        self.assertIsNone(self.row())

    def test_same_name_again_inherits_nothing(self):
        self.seed()
        self.purge_all()
        cookie = self.konto('anna', anzeige='Neu')
        self.assertEqual(self.req('GET', '/api/spiele', cookie=cookie)[1]['spiele'], [])
        self.assertEqual(self.req('GET', '/api/freunde', cookie=cookie)[1]['freunde'], [])
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=cookie)[1]['anzahl'], 0)
        self.assertEqual(self.req('GET', '/api/ich', cookie=cookie)[1]['anzeigename'], 'Neu')
        self.assertEqual(self.sql("SELECT COUNT(*) AS n FROM td_aufnahmen WHERE konto='anna' OR spieler='anna'")[0]['n'], 0)

    def test_the_mail_address_is_free_again(self):
        self.exec("UPDATE konten SET mail='anna@example.org' WHERE name='anna'")
        self.purge_all()
        self.exec("UPDATE konten SET mail='anna@example.org' WHERE name='ben'")

    def test_cli_purges(self):
        self.seed()
        self.delete(self.anna)
        self.make_due()
        out = io.StringIO()
        with mock.patch.dict(os.environ, {'DARTS_DB': self.db}), mock.patch.object(api, 'jetzt', side_effect=api.jetzt), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(api.main(['konten-bereinigen']), 0)
        self.assertEqual(out.getvalue().strip(), '1 Konto(n) gelöscht.')
        self.assertIsNone(self.row())

    def test_cli_purge_only_lists_the_images_for_the_service(self):
        files = self.seed()
        self.delete(self.anna)
        self.make_due()
        elsewhere = os.path.join(self.tmp.name, 'elsewhere')
        os.makedirs(elsewhere)
        with mock.patch.dict(os.environ, {'DARTS_DB': self.db, 'DARTS_TD_DIR': elsewhere}), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(api.main(['konten-bereinigen']), 0)
        self.assertTrue(all(os.path.exists(p) for _, _, p in files))
        self.assertEqual(len(self.sql('SELECT 1 FROM td_loeschungen')), 2)
        self.app.trainingsdaten.complete_deletions()   # what the service does with its next purge
        ben_only = [p for spieler, konto, p in files if 'anna' not in (spieler, konto)]
        self.assertEqual(sorted(p for _, _, p in files if os.path.exists(p)), sorted(ben_only))
        self.assertEqual(self.sql('SELECT 1 FROM td_loeschungen'), [])

    def test_cli_list_shows_pending_deletion(self):
        self.delete(self.anna)
        out = io.StringIO()
        with mock.patch.dict(os.environ, {'DARTS_DB': self.db}), contextlib.redirect_stdout(out):
            self.assertEqual(api.main(['konten']), 0)
        lines = {l.split()[0]: l for l in out.getvalue().splitlines()}
        self.assertIn('Löschung ab', lines['anna'])
        self.assertNotIn('Löschung ab', lines['ben'])

    def test_purge_after_the_real_deadline_with_patched_clock(self):
        self.seed()
        due = self.delete(self.anna)[1]['loeschen_ab']
        with mock.patch.object(api, 'jetzt', return_value=due - 1):
            self.assertEqual(self.app.purge_due(), 0)
        with mock.patch.object(api, 'jetzt', return_value=due), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(self.app.purge_due(), 1)
        self.assertEqual(self.traces('anna'), set())

    def test_scheduler_runs_at_start_and_stops(self):
        calls = []
        stop = threading.Event()
        done = threading.Event()

        def fake():
            calls.append(1)
            if len(calls) == 1:
                raise RuntimeError('first run fails')   # the loop survives
            done.set()
            return 0
        with mock.patch.object(self.app, 'purge_due', side_effect=fake), contextlib.redirect_stderr(io.StringIO()):
            t = threading.Thread(target=api.purge_loop, args=(self.app, stop, 0.01), daemon=True)
            t.start()
            self.assertTrue(done.wait(5))
            stop.set()
            t.join(5)
        self.assertFalse(t.is_alive())


class FailedLoginRetention(Loeschen):
    def test_the_hourly_run_forgets_failed_logins_after_30_days(self):
        day, now = 24 * 3600 * 1000, api.jetzt()
        db = self.app.db()
        db.executemany('INSERT INTO fehlversuche VALUES(?,?,?,?,?)', [
            ('old', '198.18.0.1', 4, 0, now - 30 * day - 60000), ('young', '198.18.0.1', 4, 0, now - 30 * day + 60000)])
        stop = mock.Mock(wait=mock.Mock(return_value=True))   # one run
        api.purge_loop(self.app, stop, 60)
        self.assertEqual([r['name'] for r in db.execute('SELECT name FROM fehlversuche')], ['young'])
        db.close()


class TestMigration(Loeschen):
    def test_migration_from_5_adds_the_column_and_index(self):
        old = os.path.join(self.tmp.name, 'v5.db')
        db = sqlite3.connect(old)
        db.executescript("CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);")
        db.close()
        # Build a version 5 database by migrating, then step the schema back and drop the new column
        api.migriere(old)
        db = sqlite3.connect(old)
        db.execute('DROP INDEX konten_loeschen_ab')
        db.execute('ALTER TABLE konten DROP COLUMN loeschen_ab')
        db.executescript('DROP INDEX spiele_zeit; DROP TABLE nutzer_tage; ALTER TABLE konten DROP COLUMN letzter_tag;')
        db.execute("UPDATE meta SET wert='5' WHERE schluessel='schema'")
        db.commit()
        db.close()
        api.migriere(old)
        api.migriere(old)   # second run changes nothing
        db = sqlite3.connect(old)
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0], '7')
        self.assertIn('loeschen_ab', [r[1] for r in db.execute('PRAGMA table_info(konten)')])
        self.assertTrue(db.execute("SELECT 1 FROM sqlite_master WHERE name='konten_loeschen_ab'").fetchone())
        db.close()

    def test_health_reports_schema_7(self):
        self.assertEqual(self.req('GET', '/api/gesund')[1]['schema'], 7)


if __name__ == '__main__':
    unittest.main()
