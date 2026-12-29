# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for the darts API: temporary DB, service in a thread, real HTTP requests.

  python3 -m unittest discover -s api
"""
import contextlib
import http.client
import io
import json
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
import uuid
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import darts_api as api  # noqa: E402

ORIGIN = 'https://app.opendarts.eu'
FIXED_IP = {'X-Real-IP': '198.18.9.9'}   # same IP for all requests (failed attempts count per account and IP)
# scrypt at its real cost (128 MiB, about 0.4 s per hash) took most of the suite's run time, so Basis hashes cheaply.
# It patches the running test process only. TestLogin.test_login_correct_and_wrong runs with the real cost.
REAL_SCRYPT = dict(api.SCRYPT)
CHEAP_SCRYPT = dict(REAL_SCRYPT, n=2 ** 4)
with mock.patch.dict(api.SCRYPT, CHEAP_SCRYPT):
    CHEAP_DUMMY_HASH = api.hash_password('no-account-has-this-password')
SHUTDOWN_POLL_S = 0.01   # srv.shutdown() waits for the next poll; the default of 0.5 s cost that much in every test


class Basis(unittest.TestCase):
    def setUp(self):
        for patcher in (mock.patch.dict(api.SCRYPT, CHEAP_SCRYPT), mock.patch.object(api, '_DUMMY', CHEAP_DUMMY_HASH)):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.tmp = tempfile.TemporaryDirectory()
        self.db = os.path.join(self.tmp.name, 'sub', 'darts.db')
        self.app = api.App(self.db, [ORIGIN], 'https://app.opendarts.eu', cookie_secure=False)
        self.srv = api.server(self.app, '127.0.0.1', 0)
        self.port = self.srv.server_address[1]
        self.thread = threading.Thread(target=self.srv.serve_forever, kwargs={'poll_interval': SHUTDOWN_POLL_S}, daemon=True)
        self.thread.start()
        self.ip = 0

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def req(self, method, path, body=None, cookie=None, origin=ORIGIN, typ='application/json', kopf=None, roh=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        h = dict(kopf or {})
        data = roh if roh is not None else (json.dumps(body).encode() if body is not None else None)
        if method in ('POST', 'PUT', 'DELETE'):
            if typ:
                h['Content-Type'] = typ
            if origin:
                h['Origin'] = origin
            if data is None:
                data = b'{}'
        if cookie:
            h['Cookie'] = f'darts_sitzung={cookie}'
        self.ip += 1
        h.setdefault('X-Real-IP', f'198.18.0.{self.ip % 250}')
        c.request(method, path, body=data, headers=h)
        r = c.getresponse()
        raw_reply = r.read()
        set_cookie = r.getheader('Set-Cookie')
        c.close()
        try:
            j = json.loads(raw_reply)
        except ValueError:
            j = None
        return r.status, j, set_cookie

    @staticmethod
    def token_aus(set_cookie):
        return set_cookie.split(';')[0].split('=', 1)[1] if set_cookie else None

    def konto(self, name, role='spieler', pw='geheim123', anzeige=None):
        link = self.app.create_account(name, role, anzeige)
        tok = link.split('einladung=')[1]
        st, j, sc = self.req('POST', '/api/einladung', {'token': tok, 'passwort': pw})
        self.assertEqual(st, 200, j)
        return self.token_aus(sc)

    def make_friends(self, cookie_a, name_a, cookie_b, name_b):
        """Makes two accounts friends (request and counter-request via the API)."""
        self.assertEqual(self.req('POST', '/api/freunde', {'name': name_b}, cookie=cookie_a)[0], 202)
        self.assertEqual(self.req('POST', '/api/freunde', {'name': name_a}, cookie=cookie_b)[0], 202)

    def game(self, players, sid=None, **extra):
        b = {'id': sid or str(uuid.uuid4()), 'spiel': 'x01', 'modus': '501', 'start': 1763000000000, 'ende': 1763000600000,
             'spieler': players, 'wuerfe': [], 'aufnahmen': []}
        b.update(extra)
        return b


class TestLogin(Basis):
    def test_health_open(self):
        st, j, _ = self.req('GET', '/api/gesund')
        self.assertEqual((st, j['ok'], j['schema']), (200, True, api.SCHEMA))

    def test_without_session_401(self):
        for path in ('/api/ich', '/api/sitzung', '/api/spiele', '/api/statistik'):
            st, j, _ = self.req('GET', path)
            self.assertEqual(st, 401, path)
            self.assertIn('fehler', j)

    def test_admin_ends_all_sessions(self):
        self.konto('tom', 'admin', anzeige='Tom')
        self.konto('lena', 'spieler', anzeige='Lena')
        _, _, sc_t = self.req('POST', '/api/login', {'name': 'tom', 'passwort': 'geheim123'})
        _, _, sc_l = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123', 'bleiben': True})
        st, _, _ = self.req('GET', '/api/ich', cookie=self.token_aus(sc_l))
        self.assertEqual(st, 200)
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/lena', {'sitzungen_beenden': True}, cookie=self.token_aus(sc_t))
        self.assertEqual(st, 200)
        self.assertTrue(j.get('sitzungen_beendet'))
        st, _, _ = self.req('GET', '/api/ich', cookie=self.token_aus(sc_l))
        self.assertEqual(st, 401)
        st, _, _ = self.req('PUT', '/api/verwaltung/konten/tom', {'sitzungen_beenden': True}, cookie=self.token_aus(sc_l))
        self.assertEqual(st, 401)

    def test_login_with_full_name(self):
        self.konto('tom.muster', 'admin', anzeige='Tom Muster')
        st, j, _ = self.req('POST', '/api/login', {'name': 'Tom Muster', 'passwort': 'geheim123'})
        self.assertEqual(st, 200)
        self.assertEqual(j['konto'], 'tom.muster')

    def test_stay_logged_in(self):
        self.konto('tom', 'admin', anzeige='Tom')
        st, _, sc = self.req('POST', '/api/login', {'name': 'tom', 'passwort': 'geheim123', 'bleiben': True})
        self.assertEqual(st, 200)
        self.assertIn('Max-Age=34560000', sc)
        st, _, sc2 = self.req('POST', '/api/login', {'name': 'tom', 'passwort': 'geheim123'})
        self.assertIn('Max-Age=2592000', sc2)

    @mock.patch.dict(api.SCRYPT, REAL_SCRYPT)
    @mock.patch.object(api, '_DUMMY', None)
    def test_login_correct_and_wrong(self):
        self.konto('tom', 'admin', anzeige='Tom')
        db = sqlite3.connect(self.db)
        stored = db.execute("SELECT passwort_hash FROM konten WHERE name='tom'").fetchone()[0]
        db.close()
        self.assertEqual(stored.split('$')[:4], ['scrypt', str(2 ** 17), '8', '1'])
        # An unknown account costs the same computation as a known one
        with mock.patch.object(api, 'scrypt_compute', wraps=api.scrypt_compute) as compute:
            self.assertEqual(self.req('POST', '/api/login', {'name': 'gibtsnicht', 'passwort': 'falsch!!'})[0], 401)
        self.assertEqual({call.args[2:5] for call in compute.call_args_list}, {(2 ** 17, 8, 1)})
        st, j, sc = self.req('POST', '/api/login', {'name': 'tom', 'passwort': 'falsch!!'})
        self.assertEqual(st, 401)
        self.assertIsNone(sc)
        st, j, sc = self.req('POST', '/api/login', {'name': 'Tom', 'passwort': 'geheim123'})
        self.assertEqual(st, 200)
        self.assertEqual(j, {'konto': 'tom', 'anzeigename': 'Tom', 'rolle': 'admin'})
        self.assertIn('HttpOnly', sc)
        self.assertIn('SameSite=Lax', sc)
        st, j, _ = self.req('GET', '/api/sitzung', cookie=self.token_aus(sc))
        self.assertEqual((st, j), (204, None))
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.token_aus(sc))[1]['konto'], 'tom')
        # The DB holds only the hash of the token
        db = sqlite3.connect(self.db)
        hashes = [r[0] for r in db.execute('SELECT token_hash FROM sitzungen')]
        db.close()
        self.assertNotIn(self.token_aus(sc), hashes)

    def test_login_rehashes_outdated_cost_only_after_correct_password(self):
        self.konto('lena')
        db = sqlite3.connect(self.db)
        self.addCleanup(db.close)

        def stored_hash():
            return db.execute("SELECT passwort_hash FROM konten WHERE name='lena'").fetchone()[0]

        with mock.patch.dict(api.SCRYPT, n=CHEAP_SCRYPT['n'] // 2):
            outdated = api.hash_password('geheim123')
        with db:
            db.execute("UPDATE konten SET passwort_hash=? WHERE name='lena'", (outdated,))
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'})[0], 401)
        self.assertEqual(stored_hash(), outdated)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})[0], 200)
        self.assertEqual(stored_hash().split('$')[:4], ['scrypt', *(str(api.SCRYPT[k]) for k in ('n', 'r', 'p'))])
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})[0], 200)

    def test_lockout_after_5_failed_attempts(self):
        self.konto('lena')
        for _ in range(5):
            st, _, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'}, kopf=FIXED_IP)
            self.assertEqual(st, 401)
        st, j, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf=FIXED_IP)
        self.assertEqual(st, 429, j)
        # Block expired: possible again
        db = sqlite3.connect(self.db)
        db.execute('UPDATE fehlversuche SET gesperrt_bis=1')
        db.commit()
        db.close()
        st, _, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})
        self.assertEqual(st, 200)

    def test_unknown_account_same_as_wrong_password(self):
        for _ in range(5):
            st, j, _ = self.req('POST', '/api/login', {'name': 'gibtsnicht', 'passwort': 'falsch!!'}, kopf=FIXED_IP)
            self.assertEqual((st, j['fehler']), (401, 'Name oder Passwort falsch.'))
        st, _, _ = self.req('POST', '/api/login', {'name': 'gibtsnicht', 'passwort': 'falsch!!'}, kopf=FIXED_IP)
        self.assertEqual(st, 429)

    def test_lockout_counts_spellings_together(self):
        # "Foo  Bar", "foo bar" and "foo.bar" are the same account and share the counter
        for name in ('Foo  Bar', 'foo bar', ' FOO BAR', 'foo.bar', 'Foo.Bar'):
            self.assertEqual(self.req('POST', '/api/login', {'name': name, 'passwort': 'falsch!!'}, kopf=FIXED_IP)[0], 401)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'foo.bar', 'passwort': 'falsch!!'}, kopf=FIXED_IP)[0], 429)

    def test_lockout_applies_only_to_own_ip(self):
        # Strangers must not lock an account for its owner: another IP still gets in
        self.konto('lena')
        for _ in range(api.LOCK_ATTEMPTS):
            self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'}, kopf=FIXED_IP)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf=FIXED_IP)[0], 429)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '198.18.8.8'})[0], 200)

    def test_lockout_ipv6_per_64_prefix(self):
        self.konto('lena')
        for i in range(api.LOCK_ATTEMPTS):
            self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'}, kopf={'X-Real-IP': f'2001:db8:1:2::{i + 1}'})
        st, _, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '2001:db8:1:2:aaaa::9'})
        self.assertEqual(st, 429)
        st, _, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '2001:db8:1:3::1'})
        self.assertEqual(st, 200)

    def test_soft_limit_per_account(self):
        self.konto('lena')
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 3):
            for _ in range(3):
                self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'})[0], 401)  # new IP per request
            st, j, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})
            self.assertEqual(st, 429, j)

    def test_soft_limit_per_account_holds_after_a_flood_of_other_names(self):
        self.konto('lena')
        self.app.limits_fail.max_keys = 3
        for i in range(4):
            self.app.limits_fail.erlaubt(f'kf:flood{i}', api.ACCOUNT_FAIL_WINDOW, api.ACCOUNT_FAIL_MAX)
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 3):
            for _ in range(3):
                self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'})[0], 401)  # new IP per request
            self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})[0], 429)

    def scrypt_costs_of_failing_login(self, resp_status, kopf):
        """Cost parameters of every computation that reaches scrypt during one login with a wrong password."""
        with mock.patch.object(api.hashlib, 'scrypt', wraps=api.hashlib.scrypt) as scrypt:
            st, j, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'}, kopf=kopf)
        self.assertEqual(st, resp_status, j)
        return [tuple(call.kwargs[k] for k in ('n', 'r', 'p', 'dklen')) for call in scrypt.call_args_list]

    def test_blocked_login_computes_scrypt_like_an_open_one(self):
        self.konto('lena')
        open_costs = self.scrypt_costs_of_failing_login(401, FIXED_IP)
        self.assertEqual(len(open_costs), 1)
        for _ in range(api.LOCK_ATTEMPTS - 1):
            self.scrypt_costs_of_failing_login(401, FIXED_IP)
        with self.subTest('blocked for this IP'):
            self.assertEqual(self.scrypt_costs_of_failing_login(429, FIXED_IP), open_costs)
        with self.subTest('blocked by the account limit'), mock.patch.object(api, 'ACCOUNT_FAIL_MAX', api.LOCK_ATTEMPTS):
            self.assertEqual(self.scrypt_costs_of_failing_login(429, None), open_costs)

    def test_ip_key(self):
        self.assertEqual(api.ip_key('203.0.113.7'), '203.0.113.7')
        self.assertEqual(api.ip_key('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64')
        self.assertEqual(api.ip_key('2001:db8:1:2::1'), api.ip_key('2001:db8:1:2:ffff::'))
        self.assertNotEqual(api.ip_key('2001:db8:1:2::1'), api.ip_key('2001:db8:1:3::1'))
        self.assertEqual(api.ip_key('kein-ip'), 'kein-ip')

    def test_scrypt_busy_gives_429(self):
        self.konto('lena')
        slots = [api._SCRYPT_SLOTS.acquire() for _ in range(api.SCRYPT_PARALLEL)]
        try:
            with mock.patch.object(api, 'SCRYPT_WAIT', 0.2):
                st, j, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})
                self.assertEqual((st, j['fehler']), (429, 'Server ausgelastet, bitte gleich noch einmal versuchen.'))
                # the dummy path (unknown account) also runs through the block
                self.assertEqual(self.req('POST', '/api/login', {'name': 'gibtsnicht', 'passwort': 'geheim123'})[0], 429)
        finally:
            for _ in slots:
                api._SCRYPT_SLOTS.release()
        # after releasing it works again; slots are not lost
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})[0], 200)
        self.assertEqual(api._SCRYPT_SLOTS._value, api.SCRYPT_PARALLEL)

    def test_negative_content_length_is_refused_without_waiting_for_a_body(self):
        for length, refused in (('-1', True), ('2', False)):
            with self.subTest(length=length):
                c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
                self.addCleanup(c.close)
                c.putrequest('POST', '/api/login')
                for key, content in (('Content-Type', 'application/json'), ('Content-Length', length), ('Origin', ORIGIN)):
                    c.putheader(key, content)
                c.endheaders()
                if not refused:
                    c.send(b'{}')
                reply = json.loads(c.getresponse().read())
                self.assertEqual('Content-Length' in reply['fehler'], refused, reply)

    def test_scrypt_retry_after(self):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        slots = [api._SCRYPT_SLOTS.acquire() for _ in range(api.SCRYPT_PARALLEL)]
        try:
            with mock.patch.object(api, 'SCRYPT_WAIT', 0.2):
                c.request('POST', '/api/login', body=b'{"name":"a","passwort":"geheim123"}',
                          headers={'Content-Type': 'application/json', 'Origin': ORIGIN})
                r = c.getresponse()
                r.read()
                self.assertEqual((r.status, r.getheader('Retry-After')), (429, '5'))
        finally:
            c.close()
            for _ in slots:
                api._SCRYPT_SLOTS.release()

    def test_ip_limit(self):
        for i in range(api.IP_MAX):
            self.req('POST', '/api/login', {'name': f'x{i}', 'passwort': 'falsch!!'}, kopf={'X-Real-IP': '9.9.9.9'})
        st, _, _ = self.req('POST', '/api/login', {'name': 'neu', 'passwort': 'falsch!!'}, kopf={'X-Real-IP': '9.9.9.9'})
        self.assertEqual(st, 429)

    def test_expired_session(self):
        tok = self.konto('lena')
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[0], 200)
        db = sqlite3.connect(self.db)
        db.execute('UPDATE sitzungen SET laeuft_ab=1')
        db.commit()
        db.close()
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[0], 401)
        self.assertEqual(self.req('GET', '/api/sitzung', cookie=tok)[0], 401)

    def test_sliding_session(self):
        tok = self.konto('lena')
        db = sqlite3.connect(self.db)
        db.execute('UPDATE sitzungen SET zuletzt=zuletzt-7200000, laeuft_ab=laeuft_ab-7200000')
        db.commit()
        old = db.execute('SELECT laeuft_ab FROM sitzungen').fetchone()[0]
        st, _, sc = self.req('GET', '/api/ich', cookie=tok)
        new = db.execute('SELECT laeuft_ab FROM sitzungen').fetchone()[0]
        db.close()
        self.assertEqual(st, 200)
        self.assertGreater(new, old)
        self.assertIn('Max-Age=2592000', sc)

    def test_logout(self):
        tok = self.konto('lena')
        st, _, sc = self.req('POST', '/api/logout', {}, cookie=tok)
        self.assertEqual(st, 200)
        self.assertIn('Max-Age=0', sc)
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[0], 401)

    def test_password_change_deletes_all_sessions(self):
        tok1 = self.konto('lena')
        _, _, sc = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})
        tok2 = self.token_aus(sc)
        st, _, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'falsch!!', 'neu': 'neuesPasswort'}, cookie=tok1)
        self.assertEqual(st, 403)
        st, _, sc = self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': 'neuesPasswort'}, cookie=tok1)
        self.assertEqual(st, 200)
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok1)[0], 401)
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok2)[0], 401)
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.token_aus(sc))[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neuesPasswort'})[0], 200)

    def test_password_change_lockout_after_5_failed_attempts(self):
        tok = self.konto('lena')
        for _ in range(api.LOCK_ATTEMPTS):
            st, _, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'falsch!!', 'neu': 'neuesPasswort'}, cookie=tok, kopf=FIXED_IP)
            self.assertEqual(st, 403)
        # blocked even with the right password, password stays unchanged
        st, _, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': 'neuesPasswort'}, cookie=tok, kopf=FIXED_IP)
        self.assertEqual(st, 429)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '198.18.8.8'})[0], 200)

    def test_password_change_ip_limit(self):
        tok = self.konto('lena')
        with mock.patch.object(api, 'IP_MAX', 2):
            for _ in range(2):
                self.assertEqual(self.req('PUT', '/api/ich/passwort', {'alt': 'falsch!!', 'neu': 'neuesPasswort'}, cookie=tok, kopf=FIXED_IP)[0], 403)
            st, _, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'falsch!!', 'neu': 'neuesPasswort'}, cookie=tok, kopf=FIXED_IP)
            self.assertEqual(st, 429)

    def test_short_password_rejected(self):
        link = self.app.create_account('lena', 'spieler')
        st, _, _ = self.req('POST', '/api/einladung', {'token': link.split('=')[1], 'passwort': 'kurz'})
        self.assertEqual(st, 400)


class TestInvitation(Basis):
    def test_only_once(self):
        link = self.app.create_account('lena', 'spieler', 'Lena')
        self.assertTrue(link.startswith('https://app.opendarts.eu/login#einladung='))
        tok = link.split('einladung=')[1]
        st, j, _ = self.req('GET', '/api/einladung?token=' + tok)
        self.assertEqual((st, j), (200, {'konto': 'lena', 'anzeigename': 'Lena'}))
        self.assertEqual(self.req('POST', '/api/einladung', {'token': tok, 'passwort': 'geheim123'})[0], 200)
        self.assertEqual(self.req('POST', '/api/einladung', {'token': tok, 'passwort': 'anderes123'})[0], 404)
        self.assertEqual(self.req('GET', '/api/einladung?token=' + tok)[0], 404)

    def test_expired(self):
        link = self.app.create_account('lena', 'spieler')
        db = sqlite3.connect(self.db)
        db.execute('UPDATE einladungen SET laeuft_ab=1')
        db.commit()
        db.close()
        self.assertEqual(self.req('POST', '/api/einladung', {'token': link.split('=')[1], 'passwort': 'geheim123'})[0], 404)

    def test_new_invitation_makes_old_invalid(self):
        old = self.app.create_account('lena', 'spieler').split('=')[1]
        new = self.app.reset_password('lena').split('=')[1]
        self.assertEqual(self.req('GET', '/api/einladung?token=' + old)[0], 404)
        self.assertEqual(self.req('GET', '/api/einladung?token=' + new)[0], 200)

    def test_command_line(self):
        os.environ['DARTS_DB'] = self.db
        os.environ['DARTS_BASIS_URL'] = 'https://app.opendarts.eu'
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(api.main(['konto-anlegen', '--name', 'tom', '--rolle', 'admin']), 0)
            self.assertTrue(out.getvalue().strip().startswith('https://app.opendarts.eu/login#einladung='))
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                api.main(['konten'])
            self.assertIn('tom', out.getvalue())
        finally:
            del os.environ['DARTS_DB'], os.environ['DARTS_BASIS_URL']

    def command(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(os.environ, {'DARTS_DB': self.db}), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = api.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def test_command_line_locks_and_unlocks_an_account(self):
        self.konto('boss', 'admin')
        session = self.konto('lena')
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {}, session)[0], 200)
        login = {'name': 'lena', 'passwort': 'geheim123'}   # as created above
        self.assertEqual(self.command('konto-sperren', ' Lena '), (0, 'Konto lena gesperrt.\n', ''))
        self.assertEqual(self.req('GET', '/api/ich', None, session)[0], 401)
        self.assertEqual(self.req('POST', '/api/login', login)[0], 401)
        db = self.app.db()
        self.addCleanup(db.close)
        left = [db.execute(query, ('lena',)).fetchone()[0] for query in
                ('SELECT COUNT(*) FROM sitzungen WHERE konto=?', 'SELECT COUNT(*) FROM koppelcodes WHERE konto=?')]
        self.assertEqual(left, [0, 0])
        self.assertEqual(self.command('konto-entsperren', 'lena'), (0, 'Konto lena entsperrt.\n', ''))
        self.assertEqual(self.req('POST', '/api/login', login)[0], 200)

    def test_locking_an_account_with_a_pending_deletion_warns_that_a_login_lifts_the_lock(self):
        session = self.konto('lena')
        login = {'name': 'lena', 'passwort': 'geheim123'}   # as created above
        self.assertEqual(self.req('POST', '/api/ich/loeschen', login, session)[0], 200)
        code, out, err = self.command('konto-sperren', 'lena')
        self.assertEqual((code, out), (0, 'Konto lena gesperrt.\n'))
        self.assertIn('hebt eine Anmeldung die Sperre wieder auf', err)

    def test_command_line_keeps_the_last_admin_and_reports_unknown_accounts(self):
        session = self.konto('boss', 'admin')
        code, out, err = self.command('konto-sperren', 'boss')
        self.assertEqual((code, out), (1, ''))
        self.assertIn('Der letzte aktive Admin', err)
        self.assertEqual(self.req('GET', '/api/ich', None, session)[0], 200)
        for command in ('konto-sperren', 'konto-entsperren'):
            self.assertEqual(self.command(command, 'nobody'), (1, '', 'Konto nicht gefunden.\n'))


class TestProtection(Basis):
    def test_csrf(self):
        tok = self.konto('lena')
        self.assertEqual(self.req('PUT', '/api/einstellungen/x01', {'a': 1}, cookie=tok, origin=None)[0], 403)
        self.assertEqual(self.req('PUT', '/api/einstellungen/x01', {'a': 1}, cookie=tok, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('PUT', '/api/einstellungen/x01', {'a': 1}, cookie=tok, typ='text/plain')[0], 403)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('PUT', '/api/einstellungen/x01', {'a': 1}, cookie=tok)[0], 200)

    def test_too_large(self):
        tok = self.konto('lena')
        st, _, _ = self.req('POST', '/api/spiele', roh=b'{"x":"' + b'a' * (api.MAX_BODY + 10) + b'"}', cookie=tok)
        self.assertEqual(st, 413)

    def test_administration_only_admin(self):
        admin = self.konto('tom', 'admin')
        lena = self.konto('lena')
        self.assertEqual(self.req('GET', '/api/verwaltung/zahlen', None, lena)[0], 403)
        self.assertEqual(self.req('POST', '/api/verwaltung/konten', {'name': 'x1', 'rolle': 'spieler'}, cookie=lena)[0], 403)
        st, j, _ = self.req('POST', '/api/verwaltung/konten', {'name': 'gast', 'rolle': 'spieler', 'anzeigename': 'Gast'}, cookie=admin)
        self.assertEqual(st, 201)
        self.assertIn('/login#einladung=', j['einladung'])
        self.assertEqual(self.req('POST', '/api/verwaltung/konten', {'name': 'gast', 'rolle': 'spieler'}, cookie=admin)[0], 409)
        self.assertEqual(self.req('GET', '/api/verwaltung/konten', None, admin)[0], 404, 'no list of all players')
        # Deactivating ends sessions
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/lena', {'aktiv': False}, cookie=admin)[0], 200)
        self.assertEqual(self.req('GET', '/api/ich', cookie=lena)[0], 401)
        # Reset gives an invitation
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/gast', {'passwort_zuruecksetzen': True}, cookie=admin)
        self.assertIn('einladung', j)
        # The last admin stays
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/tom', {'rolle': 'spieler'}, cookie=admin)[0], 409)

    def test_deep_json_gives_400(self):
        tok = self.konto('lena')
        for path in ('/api/login', '/api/spiele'):
            st, j, _ = self.req('POST', path, roh=b'[' * 100000, cookie=tok)
            self.assertEqual((st, j['fehler']), (400, 'Body ist kein gültiges JSON.'), path)

    def test_single_surrogate_gives_400(self):
        tok = self.konto('lena')
        surrogate = '\\ud800'   # as an escape in the JSON text, leads to a lone surrogate
        cases = [
            ('POST', '/api/login', '{"name":"%s","passwort":"geheim123"}' % surrogate),
            ('POST', '/api/login', '{"name":"lena","passwort":"geheim%s"}' % surrogate),
            ('PUT', '/api/ich/passwort', '{"alt":"%s","neu":"neuesPasswort"}' % surrogate),
            ('POST', '/api/spiele', json.dumps(self.game([{'name': 'Lena', 'konto': 'lena'}])).replace('"Lena"', '"L%s"' % surrogate)),
        ]
        for method, path, text in cases:
            st, j, _ = self.req(method, path, roh=text.encode(), cookie=tok)
            self.assertEqual((st, j['fehler']), (400, 'Body ist kein gültiges JSON.'), (path, text[:40]))
        # Valid pairs (emoji) and umlauts stay allowed
        st, _, _ = self.req('POST', '/api/login', roh=json.dumps({'name': 'lena', 'passwort': 'geheim' + chr(0x1F600) + 'ä'}).encode())
        self.assertEqual(st, 401)

    def test_rate_limit_games(self):
        tok = self.konto('lena')
        st = None
        for _ in range(api.GAMES_PER_MINUTE + 1):
            st, _, _ = self.req('POST', '/api/spiele', self.game([{'name': 'Lena', 'konto': 'lena'}]), cookie=tok)
        self.assertEqual(st, 429)

    def test_login_table_full_evicts_oldest(self):
        z = api.EvictingCounter(3)
        for i in range(3):
            self.assertTrue(z.erlaubt(f'k{i}', 60, 2))
        self.assertTrue(z.erlaubt('k0', 60, 2))   # k0 used last, k1 is now the oldest
        self.assertTrue(z.erlaubt('neu', 60, 2))
        self.assertEqual(set(z.data), {'k0', 'k2', 'neu'})
        self.assertLessEqual(len(z.data), 3)
        for _ in range(50):
            self.assertTrue(z.erlaubt('flut%d' % _, 60, 2))
            self.assertLessEqual(len(z.data), 3)

    def test_login_table_limit_still_applies(self):
        z = api.EvictingCounter(3)
        self.assertTrue(z.erlaubt('a', 60, 2))
        self.assertTrue(z.erlaubt('a', 60, 2))
        self.assertFalse(z.erlaubt('a', 60, 2))   # Maximum reached
        for i in range(2):
            z.erlaubt(f'x{i}', 60, 2)
        self.assertFalse(z.erlaubt('a', 60, 2))   # a is still there, the upper limit changes nothing about the count
        self.assertEqual(len(z.data), 3)

    def test_login_on_full_table_new_ip_may_log_in(self):
        self.konto('lena', pw='geheim123')
        self.app.limits.max_keys = 5
        for i in range(20):
            self.app.limits.erlaubt(f'ip:flut{i}', 60, 2)
        self.assertEqual(len(self.app.limits.data), 5)
        st, j, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '198.18.77.1'})
        self.assertEqual((st, j['konto']), (200, 'lena'))
        self.assertLessEqual(len(self.app.limits.data), 5)

    def test_mail_table_full_keeps_rejecting(self):
        self.assertIsInstance(self.app.limits_mail, api.Counter)
        self.assertNotIsInstance(self.app.limits_mail, api.EvictingCounter)
        self.assertIsInstance(self.app.limits, api.EvictingCounter)
        self.app.limits_mail.max_keys = 2
        self.assertTrue(self.app.limits_mail.erlaubt('mail:global:a', 60, 5))
        self.assertTrue(self.app.limits_mail.erlaubt('b', 60, 5))
        self.assertFalse(self.app.limits_mail.erlaubt('c', 60, 5))
        self.assertIn('mail:global:a', self.app.limits_mail.data)


class TestQuotas(Basis):
    """Daily limit per account and upper bound for the DB size."""

    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom', 'admin', anzeige='Tom')
        self.lena = self.konto('lenamuster', anzeige='Lena')
        self.anna = self.konto('anna')

    def send(self, tok, konto, count):
        return [self.req('POST', '/api/spiele', self.game([{'name': konto, 'konto': konto}]), cookie=tok)[0] for _ in range(count)]

    def test_constants(self):
        self.assertEqual((api.GAMES_PER_DAY, api.DB_MAX_BYTES), (200, 1024 ** 3))

    def test_daily_limit_per_account(self):
        with mock.patch.object(api, 'GAMES_PER_DAY', 3):
            self.assertEqual(self.send(self.lena, 'lenamuster', 3), [201, 201, 201])
            st, j, _ = self.req('POST', '/api/spiele', self.game([{'name': 'Lena', 'konto': 'lenamuster'}]), cookie=self.lena)
            self.assertEqual((st, j['fehler']), (429, 'Tageslimit für gespeicherte Spiele erreicht.'))
            self.assertEqual(self.send(self.anna, 'anna', 1), [201])   # other account untouched
            self.assertEqual(self.send(self.tom, 'tom', 5), [201] * 5)   # Admin excepted

    def test_daily_limit_repeat_of_same_game_is_not_new(self):
        with mock.patch.object(api, 'GAMES_PER_DAY', 1):
            b = self.game([{'name': 'Lena', 'konto': 'lenamuster'}])
            self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.lena)[0], 201)
            st, j, _ = self.req('POST', '/api/spiele', b, cookie=self.lena)
            self.assertEqual((st, j['neu']), (200, False))   # Duplicate stays idempotent, no 429

    def test_daily_limit_rolling(self):
        with mock.patch.object(api, 'GAMES_PER_DAY', 2):
            self.assertEqual(self.send(self.lena, 'lenamuster', 2), [201, 201])
            self.assertEqual(self.send(self.lena, 'lenamuster', 1), [429])
            db = self.app.db()
            db.execute('UPDATE spiele SET eingang=eingang-?', (api.GAMES_DAY_DURATION + 1000,))
            db.close()
            self.assertEqual(self.send(self.lena, 'lenamuster', 1), [201])   # older than 24 h no longer counts

    def test_throws_daily_limit(self):
        def with_throws(konto, count):
            w = [{'nr': i, 'spieler': 0, 'x': 0, 'y': 0, 'n': 20, 'm': 1} for i in range(count)]
            return self.req('POST', '/api/spiele', self.game([{'name': konto, 'konto': konto}], wuerfe=w), cookie={'lenamuster': self.lena, 'anna': self.anna, 'tom': self.tom}[konto])
        self.assertEqual(api.THROWS_PER_DAY, 20000)
        with mock.patch.object(api, 'THROWS_PER_DAY', 10):
            self.assertEqual(with_throws('lenamuster', 6)[0], 201)
            st, j, _ = with_throws('lenamuster', 5)       # 6 + 5 > 10
            self.assertEqual((st, j['fehler']), (429, 'Tageslimit für gespeicherte Spiele erreicht.'))
            self.assertEqual(with_throws('lenamuster', 4)[0], 201)   # exactly 10 is allowed
            self.assertEqual(with_throws('anna', 10)[0], 201)         # other account untouched
            self.assertEqual(with_throws('tom', 15)[0], 201)         # Admin excepted
            db = self.app.db()
            db.execute('UPDATE spiele SET eingang=eingang-?', (api.GAMES_DAY_DURATION + 1000,))
            db.close()
            self.assertEqual(with_throws('lenamuster', 10)[0], 201)  # older than 24 h no longer counts

    def test_db_full_507_on_write_paths(self):
        with mock.patch.object(api, 'DB_MAX_BYTES', 1):
            payload = self.game([{'name': 'Lena', 'konto': 'lenamuster'}])
            error = 'Speicher voll, bitte Admin informieren.'
            for method, path, body, tok in (
                    ('POST', '/api/spiele', payload, self.lena),
                    ('PUT', '/api/einstellungen/x01', {'a': 1}, self.lena),
                    ('PUT', '/api/profil/x01', {'high': 5}, self.lena),
                    ('PUT', '/api/ich/bild', None, self.lena),
                    ('POST', '/api/online/einladen', {'an': 'anna', 'einstellungen': {}}, self.lena),
                    ('POST', '/api/registrieren', {}, None),
                    ('POST', '/api/registrieren/bestaetigen', {}, None)):
                st, j, _ = self.req(method, path, body, cookie=tok, **({'roh': b'x', 'typ': 'application/octet-stream'} if body is None else {}))
                self.assertEqual((st, j and j.get('fehler')), (507, error), path)

    def test_db_full_other_paths_keep_running(self):
        with mock.patch.object(api, 'DB_MAX_BYTES', 1):
            st, j, sc = self.req('POST', '/api/login', {'name': 'lenamuster', 'passwort': 'geheim123'})
            self.assertEqual((st, j['konto']), (200, 'lenamuster'))
            tok = self.token_aus(sc)
            self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[0], 200)
            self.assertEqual(self.req('GET', '/api/spiele', cookie=tok)[0], 200)
            self.assertEqual(self.req('DELETE', '/api/ich/bild', cookie=tok)[0], 200)
            st, _, sc = self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': 'neuesPasswort'}, cookie=tok)
            self.assertEqual(st, 200)
            self.assertEqual(self.req('GET', '/api/verwaltung/zahlen', None, self.tom)[0], 200)
            self.assertEqual(self.req('POST', '/api/verwaltung/konten', {'name': 'neuer', 'rolle': 'spieler'}, cookie=self.tom)[0], 201)
            self.assertEqual(self.req('POST', '/api/logout', cookie=self.token_aus(sc))[0], 200)

    def test_db_below_limit_writes_normally(self):
        self.assertEqual(self.send(self.lena, 'lenamuster', 1), [201])
        db = self.app.db()
        self.addCleanup(db.close)
        self.app.check_storage(db)   # real size is far below 1 GiB: no error


class TestGames(Basis):
    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom', 'admin', anzeige='Tom')
        self.lena = self.konto('lenamuster', anzeige='Lena')
        self.gast = self.konto('gast')

    def test_throws_without_position_not_in_heatmap(self):
        """Number-pad darts have no position (x/y null): stored, counted in the field stats, but not in the heat map data."""
        throws = [{'nr': 0, 'spieler': 0, 'x': 1, 'y': -100, 'n': 20, 'm': 3},
                  {'nr': 1, 'spieler': 0, 'x': None, 'y': None, 'n': 20, 'm': 3},
                  {'nr': 2, 'spieler': 0, 'x': None, 'y': None, 'n': 25, 'm': 2}]
        b = self.game([{'name': 'Tom', 'konto': 'tom'}], wuerfe=throws)
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 201)
        st, w, _ = self.req('GET', '/api/wuerfe?spiel=x01', cookie=self.tom)
        self.assertEqual((st, w['anzahl'], w['wuerfe']), (200, 1, [[1, -100, 20, 3]]))
        st, s, _ = self.req('GET', '/api/statistik', cookie=self.tom)
        self.assertEqual(s['gesamt']['felder'], {'T20': 2, 'BULL': 1})

    def test_start_score_limits_statistics_throws_and_list(self):
        for mode, field in (('501 DOUBLE-OUT', 20), ('501 SINGLE-OUT', 19), ('301 DOUBLE-OUT', 18), ('1501 DOUBLE-OUT', 17)):
            body = self.game([{'name': 'Tom', 'konto': 'tom'}], modus=mode,
                             wuerfe=[{'nr': 0, 'spieler': 0, 'x': 1, 'y': -100, 'n': field, 'm': 1}])
            self.assertEqual(self.req('POST', '/api/spiele', body, self.tom)[0], 201)
        other = self.game([{'name': 'Tom', 'konto': 'tom'}], spiel='cricket', modus='501',
                          wuerfe=[{'nr': 0, 'spieler': 0, 'x': 1, 'y': -100, 'n': 16, 'm': 1}])
        self.assertEqual(self.req('POST', '/api/spiele', other, self.tom)[0], 201)
        for query, fields in (('?startwert=501', {'20', '19'}), ('?spiel=x01&startwert=301', {'18'}), ('?spiel=x01', {'20', '19', '18', '17'})):
            with self.subTest(query=query):
                figures = self.req('GET', '/api/statistik' + query, None, self.tom)[1]
                throws = self.req('GET', '/api/wuerfe' + query, None, self.tom)[1]
                games = self.req('GET', '/api/spiele' + query, None, self.tom)[1]
                self.assertEqual({name.lstrip('S') for name in figures['gesamt']['felder']}, fields)
                self.assertEqual({str(row[2]) for row in throws['wuerfe']}, fields)
                self.assertEqual((figures['gesamt']['spiele'], len(games['spiele'])), (len(fields), len(fields)))
        for wrong in ('50', '501%25', '5_1', 'abc'):
            self.assertEqual(self.req('GET', '/api/statistik?startwert=' + wrong, None, self.tom)[0], 400, wrong)

    def test_foreign_games_not_readable(self):
        b = self.game([{'name': 'Lena', 'konto': 'lenamuster'}, {'name': 'Bot', 'konto': None, 'bot': True, 'stufe': 60}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.lena)[0], 201)
        self.assertEqual(self.req('GET', '/api/spiele/' + b['id'], cookie=self.lena)[0], 200)
        self.assertEqual(self.req('GET', '/api/spiele/' + b['id'], cookie=self.tom)[0], 200)
        self.assertEqual(self.req('GET', '/api/spiele/' + b['id'], cookie=self.gast)[0], 404)
        for not_involved in (self.gast, self.tom):   # an admin's own list holds the own games only, too
            self.assertEqual(self.req('GET', '/api/spiele', cookie=not_involved)[1]['spiele'], [])
        self.assertEqual(self.req('GET', '/api/spiele?konto=lenamuster', cookie=self.gast)[0], 403)
        self.assertEqual(self.req('GET', '/api/statistik?konto=lenamuster', cookie=self.gast)[0], 403)
        self.assertEqual(self.req('GET', '/api/wuerfe?konto=lenamuster', cookie=self.gast)[0], 403)   # Admin view (profil.html?konto=): non-admins never see foreign throws
        self.assertEqual(self.req('GET', '/api/wuerfe?konto=lenamuster', cookie=self.tom)[0], 200)
        self.assertEqual(len(self.req('GET', '/api/spiele?konto=lenamuster', cookie=self.tom)[1]['spiele']), 1)

    def test_send_only_involved_or_admin(self):
        b = self.game([{'name': 'Lena', 'konto': 'lenamuster'}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.gast)[0], 403)
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 201)
        self.assertEqual(self.req('POST', '/api/spiele', self.game([{'name': 'X', 'konto': 'gibtsnicht'}]), cookie=self.tom)[0], 400)

    def test_idempotent(self):
        b = self.game([{'name': 'Tom', 'konto': 'tom'}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[:2], (201, {'id': b['id'], 'neu': True}))
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[:2], (200, {'id': b['id'], 'neu': False}))
        self.assertEqual(len(self.req('GET', '/api/spiele', cookie=self.tom)[1]['spiele']), 1)

    def test_validation(self):
        wrong = [
            self.game([{'name': 'Tom', 'konto': 'tom'}], spiel='poker'),
            self.game([{'name': 'Tom', 'konto': 'tom'}], sid='a b'),
            self.game([]),
            self.game([{'name': 'Tom', 'konto': 'tom'}], wuerfe=[{'nr': 0, 'spieler': 3, 'x': 0, 'y': 0, 'n': 20, 'm': 3}]),
            self.game([{'name': 'Tom', 'konto': 'tom'}], wuerfe=[{'nr': 0, 'spieler': 0, 'x': 0, 'y': 0, 'n': 25, 'm': 3}]),
            self.game([{'name': 'Tom', 'konto': 'tom'}], aufnahmen=[{'spieler': 0, 'nr': 0, 'summe': 181, 'darts': 3}]),
            self.game([{'name': 'Tom', 'konto': 'tom'}], start=5),
        ]
        for b in wrong:
            self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 400, b)

    def test_statistics_and_heatmap(self):
        throws = [{'nr': 0, 'spieler': 0, 'x': 1, 'y': -100, 'n': 20, 'm': 3, 'aufnahme': 0},
                  {'nr': 1, 'spieler': 0, 'x': 2, 'y': -101, 'n': 20, 'm': 1, 'aufnahme': 0},
                  {'nr': 2, 'spieler': 0, 'x': 0, 'y': 0, 'n': 25, 'm': 2, 'aufnahme': 0},
                  {'nr': 3, 'spieler': 1, 'x': 50, 'y': 50, 'n': 0, 'm': 0}]
        sums = [95, 100, 129, 130, 140, 169, 170, 180, 89]
        turns = [{'spieler': 0, 'nr': i, 'summe': s, 'darts': 3} for i, s in enumerate(sums)]
        turns.append({'spieler': 0, 'nr': 99, 'summe': 180, 'darts': 3, 'bust': True})
        turns.append({'spieler': 1, 'nr': 0, 'summe': 180, 'darts': 3})
        b = self.game([{'name': 'Tom', 'konto': 'tom', 'ergebnis': {'sieg': True, 'darts': 30, 'punkte': 501, 'doppel_darts': 4,
                                                                       'doppel_treffer': 1, 'hoechstes_finish': 81}},
                        {'name': 'Lena', 'konto': 'lenamuster', 'ergebnis': {'sieg': False, 'darts': 30, 'punkte': 400}}],
                       wuerfe=throws, aufnahmen=turns)
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 201)
        st, s, _ = self.req('GET', '/api/statistik', cookie=self.tom)
        self.assertEqual(st, 200)
        g = s['gesamt']
        self.assertEqual((g['spiele'], g['siege'], g['darts'], g['wuerfe']), (1, 1, 30, 3))
        self.assertEqual(g['felder'], {'T20': 1, 'S20': 1, 'BULL': 1})
        self.assertEqual(g['doppel']['text'], '1 VON 4 DARTS AUFS DOPPEL')
        self.assertEqual(g['aufnahmen']['baender'], {'90+': 3, '130+': 3, '170+': 2})
        self.assertEqual(g['aufnahmen']['hoechste'], 180)
        x = s['je_spiel']['x01']
        self.assertEqual(x['werte']['average'], 50.1)
        self.assertEqual(x['maxima']['hoechstes_finish'], 81)
        self.assertEqual(s['tage'][0]['spiele'], 1)
        # The second user sees only their own throws and visits
        st, s2, _ = self.req('GET', '/api/statistik', cookie=self.lena)
        self.assertEqual(s2['gesamt']['felder'], {'MISS': 1})
        self.assertEqual(s2['gesamt']['aufnahmen']['baender']['170+'], 1)
        st, w, _ = self.req('GET', '/api/wuerfe?spiel=x01', cookie=self.tom)
        self.assertEqual((w['anzahl'], w['gekuerzt']), (3, False))
        self.assertEqual(len(w['wuerfe'][0]), 4)
        # Period without games
        st, s3, _ = self.req('GET', '/api/statistik?von=2030-01-01', cookie=self.tom)
        self.assertEqual(s3['gesamt']['spiele'], 0)
        self.assertEqual(self.req('GET', '/api/statistik?von=morgen', cookie=self.tom)[0], 400)
        # Details
        st, d, _ = self.req('GET', '/api/spiele/' + b['id'], cookie=self.tom)
        self.assertEqual((len(d['wuerfe']), len(d['aufnahmen'])), (4, 11))

    def test_distance_to_double(self):
        # Target D16: hit (0), two misses with 12 and 30 mm; a throw without a double target does not count
        throws = [{'nr': 0, 'spieler': 0, 'x': 0, 'y': 0, 'n': 16, 'm': 2, 'ziel': {'n': 16, 'm': 2}, 'abstand_mm': 0},
                  {'nr': 1, 'spieler': 0, 'x': 0, 'y': 0, 'n': 16, 'm': 1, 'ziel': {'n': 16, 'm': 2}, 'abstand_mm': 12},
                  {'nr': 2, 'spieler': 0, 'x': 0, 'y': 0, 'n': 0, 'm': 0, 'ziel': {'n': 16, 'm': 2}, 'abstand_mm': 30},
                  {'nr': 3, 'spieler': 0, 'x': 0, 'y': 0, 'n': 20, 'm': 1, 'ziel': {'n': 20, 'm': 3}, 'abstand_mm': 40},
                  {'nr': 4, 'spieler': 0, 'x': 0, 'y': 0, 'n': 20, 'm': 1}]
        b = self.game([{'name': 'Tom', 'konto': 'tom', 'ergebnis': {'darts': 5}}], wuerfe=throws, spiel='121')
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 201)
        st, s, _ = self.req('GET', '/api/statistik', cookie=self.tom)
        self.assertEqual(st, 200)
        a = s['gesamt']['doppel_abstand']
        self.assertEqual((a['versuche'], a['daneben']), (3, 2))
        self.assertEqual(a['daneben_cm'], 2.1)
        self.assertEqual(a['inkl_cm'], 1.4)
        self.assertEqual(a['text'], 'Ø 2,1 CM NEBEN DEM DOPPEL')
        self.assertEqual(s['je_spiel']['121']['doppel_abstand']['daneben'], 2)
        st, d, _ = self.req('GET', '/api/spiele/' + b['id'], cookie=self.tom)
        self.assertEqual(d['wuerfe'][1]['ziel'], {'n': 16, 'm': 2})
        self.assertEqual(d['wuerfe'][1]['abstand_mm'], 12)
        self.assertNotIn('ziel', d['wuerfe'][4])
        # invalid: distance without target, triple bull as target, distance too large
        for w in ({'abstand_mm': 3}, {'ziel': {'n': 25, 'm': 3}}, {'ziel': {'n': 16, 'm': 2}, 'abstand_mm': 900}):
            x = dict({'nr': 0, 'spieler': 0, 'x': 0, 'y': 0, 'n': 1, 'm': 1}, **w)
            self.assertEqual(self.req('POST', '/api/spiele', self.game([{'name': 'Tom', 'konto': 'tom'}], wuerfe=[x]),
                                      cookie=self.tom)[0], 400, w)

    def test_schema_migration_from_1(self):
        # Old DB with schema 1 gets the new columns (schema 4 needs the table konten, which exists since schema 1)
        old = os.path.join(self.tmp.name, 'alt.db')
        db = sqlite3.connect(old)
        db.executescript("""CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
            CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL);
            CREATE TABLE wuerfe(spiel_id TEXT, konto TEXT, spieler_idx INTEGER, spieler_name TEXT, nr INTEGER, x REAL, y REAL,
              n INTEGER, m INTEGER, zeit INTEGER, aufnahme INTEGER, rest INTEGER, gecheckt INTEGER);
            CREATE TABLE sitzungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL, erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, zuletzt INTEGER NOT NULL);
            CREATE TABLE spiele(id TEXT PRIMARY KEY, start INTEGER NOT NULL, gesendet_von TEXT NOT NULL, eingang INTEGER NOT NULL);
            INSERT INTO meta VALUES('schema','1');""")
        db.close()
        api.migriere(old)
        db = sqlite3.connect(old)
        columns = [r[1] for r in db.execute('PRAGMA table_info(wuerfe)')]
        account_columns = [r[1] for r in db.execute('PRAGMA table_info(konten)')]
        state = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0]
        db.close()
        self.assertIn('abstand_mm', columns)
        self.assertIn('mail', account_columns)
        self.assertEqual(state, str(api.SCHEMA))

    def test_schema_migration_from_2_failed_attempts_per_ip(self):
        old = os.path.join(self.tmp.name, 'alt2.db')
        db = sqlite3.connect(old)
        db.executescript("""CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
            CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL);
            CREATE TABLE fehlversuche(name TEXT PRIMARY KEY, anzahl INTEGER NOT NULL, gesperrt_bis INTEGER NOT NULL DEFAULT 0, zuletzt INTEGER NOT NULL);
            INSERT INTO fehlversuche VALUES('lena', 0, 99, 1);
            CREATE TABLE sitzungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL, erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, zuletzt INTEGER NOT NULL);
            CREATE TABLE spiele(id TEXT PRIMARY KEY, start INTEGER NOT NULL, gesendet_von TEXT NOT NULL, eingang INTEGER NOT NULL);
            INSERT INTO meta VALUES('schema','2');""")
        db.close()
        api.migriere(old)
        api.migriere(old)   # second run changes nothing
        db = sqlite3.connect(old)
        columns = [r[1] for r in db.execute('PRAGMA table_info(fehlversuche)')]
        pk = [r[1] for r in sorted(db.execute('PRAGMA table_info(fehlversuche)'), key=lambda r: r[5]) if r[5]]
        state = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0]
        n = db.execute('SELECT COUNT(*) FROM fehlversuche').fetchone()[0]
        db.close()
        self.assertEqual((columns, pk, state, n), (['name', 'ip', 'anzahl', 'gesperrt_bis', 'zuletzt'], ['name', 'ip'], str(api.SCHEMA), 0))

    def test_settings_and_profile(self):
        self.assertEqual(self.req('GET', '/api/einstellungen/x01', cookie=self.lena)[1]['daten'], None)
        self.req('PUT', '/api/einstellungen/x01', {'start': 501, 'out': 'double'}, cookie=self.lena)
        self.assertEqual(self.req('GET', '/api/einstellungen/x01', cookie=self.lena)[1]['daten'], {'start': 501, 'out': 'double'})
        self.assertEqual(self.req('GET', '/api/einstellungen/x01', cookie=self.tom)[1]['daten'], None)
        self.req('PUT', '/api/profil/121', {'high': 130, 'cp': 125}, cookie=self.lena)
        st, j, _ = self.req('PUT', '/api/profil/121', {'high': 120, 'cp': 122, 'farbe': 'rot'}, cookie=self.lena)
        self.assertEqual(j['daten'], {'high': 130, 'cp': 125, 'farbe': 'rot'})
        st, j, _ = self.req('PUT', '/api/profil/121', {'cp': 121, 'reset': True, 'farbe': None}, cookie=self.lena)
        self.assertEqual(j['daten'], {'high': 130, 'cp': 121})
        self.assertEqual(self.req('PUT', '/api/profil/poker', {'a': 1}, cookie=self.lena)[0], 400)

    def test_accounts_list(self):
        # Only admins see the full list; everyone else gets only their own account (privacy with self-registration)
        st, j, _ = self.req('GET', '/api/konten', cookie=self.tom)
        self.assertEqual({k['name'] for k in j['konten']}, {'tom', 'lenamuster', 'gast'})
        self.assertNotIn('rolle', j['konten'][0])
        for tok, name in ((self.lena, 'lenamuster'), (self.gast, 'gast')):
            st, j, _ = self.req('GET', '/api/konten', cookie=tok)
            self.assertEqual((st, [k['name'] for k in j['konten']]), (200, [name]))
            self.assertNotIn('rolle', j['konten'][0])

    def test_unknown_path(self):
        self.assertEqual(self.req('GET', '/api/gibtsnicht', cookie=self.lena)[0], 404)
        self.assertEqual(self.req('DELETE', '/api/spiele', cookie=self.lena)[0], 405)

    def test_killer_throws_land_in_heatmap_and_statistics(self):
        """Killer reports single throws; they arrive with coordinates in /api/wuerfe."""
        throws = [{'nr': i, 'spieler': 0, 'x': 1.5 * i, 'y': -2.5, 'n': n, 'm': m} for i, (n, m) in enumerate(((20, 3), (19, 1), (0, 0)))]
        b = self.game([{'name': 'Tom', 'konto': 'tom'}, {'name': 'Lena', 'konto': 'lenamuster'}],
                       spiel='killer', modus='KLASSISCH', wuerfe=throws)
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 201)
        st, w, _ = self.req('GET', '/api/wuerfe?spiel=killer', cookie=self.tom)
        self.assertEqual((st, w['anzahl'], w['gekuerzt'], len(w['wuerfe'])), (200, 3, False, 3))
        self.assertTrue(all(len(x) == 4 and x[0] is not None and x[1] is not None for x in w['wuerfe']))
        st, s, _ = self.req('GET', '/api/statistik?spiel=killer', cookie=self.tom)
        self.assertEqual((s['gesamt']['spiele'], s['gesamt']['wuerfe']), (1, 3))
        self.assertEqual(self.req('GET', '/api/wuerfe?spiel=killer', cookie=self.lena)[1]['anzahl'], 0)


class TestPairing(Basis):
    """Pair device: create a 9-digit code on the phone, redeem it on the device without a password."""
    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom', 'admin', anzeige='Tom')
        self.code_ = None

    def create_code(self, cookie=None):
        st, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=cookie or self.tom)
        self.assertEqual(st, 200, j)
        return j['code']

    def redeem(self, code, **kw):
        return self.req('POST', '/api/koppeln', {'code': code}, **kw)

    def other_than(self, real):
        return '000000000' if real != '000000000' else '111111111'

    def test_create_only_logged_in_and_with_csrf(self):
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {})[0], 401)
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {}, cookie=self.tom, origin=None)[0], 403)
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {}, cookie=self.tom, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {}, cookie=self.tom, typ='text/plain')[0], 403)
        self.assertEqual(self.req('GET', '/api/ich/koppelcode', cookie=self.tom)[0], 405)
        st, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.tom)
        self.assertEqual(st, 200)
        self.assertRegex(j['code'], r'^[0-9]{9}$')
        self.assertEqual(j['gueltig_s'], 120)

    def test_code_stored_only_as_hash_in_db(self):
        code = self.create_code()
        db = sqlite3.connect(self.db)
        rows = db.execute('SELECT konto, code_hash, laeuft_ab - erstellt FROM koppelcodes').fetchall()
        meta = [r[0] for r in db.execute("SELECT wert FROM meta WHERE schluessel NOT IN ('schema', 'schema_profil', 'captcha_schluessel', 'gast_pfeffer')")]
        db.close()
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0][0], len(rows[0][1]), rows[0][2]), ('tom', 64, 120000))
        self.assertNotEqual(rows[0][1], code)
        self.assertEqual(rows[0][1], self.app.koppel_hash(code))
        self.assertNotEqual(self.app.koppel_hash(code), api.hashlib.sha256(code.encode()).hexdigest(), 'mit Pfeffer, nicht nur sha256')
        self.assertEqual(len(meta), 1)

    def test_redeem_yields_permanent_session_without_admin_role(self):
        lena = self.konto('lena', 'spieler', anzeige='Lena')
        for cookie, name in ((self.tom, 'tom'), (lena, 'lena')):
            role = 'spieler'   # the device of an admin account does not report the admin role either
            code = self.create_code(cookie)
            st, j, sc = self.redeem(code)   # without cookie: nobody is signed in on the device
            self.assertEqual((st, j['konto'], j['rolle']), (200, name, role))
            self.assertIn('Max-Age=34560000', sc)
            self.assertIn('HttpOnly', sc)
            kiosk = self.token_aus(sc)
            st, j, _ = self.req('GET', '/api/ich', cookie=kiosk)
            self.assertEqual((st, j['konto'], j['rolle'], j['admin']), (200, name, role, False))
            self.assertTrue(j['geraet'])
            db = sqlite3.connect(self.db)
            duration = db.execute('SELECT laeuft_ab - zuletzt FROM sitzungen WHERE token_hash=?', (api.sha(kiosk),)).fetchone()[0]
            db.close()
            self.assertGreater(duration, 90 * 365 * 24 * 3600 * 1000)
        # The device as a player has no admin rights
        self.assertEqual(self.req('GET', '/api/verwaltung/zahlen', None, kiosk)[0], 403)

    def test_redeem_needs_csrf(self):
        code = self.create_code()
        self.assertEqual(self.redeem(code, origin=None)[0], 403)
        self.assertEqual(self.redeem(code, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('POST', '/api/koppeln', roh=b'code=' + code.encode(), typ='application/x-www-form-urlencoded')[0], 403)
        self.assertEqual(self.redeem(code)[0], 200, 'Fehlversuche ohne CSRF verbrauchen den Code nicht')

    def test_admin_ends_paired_session(self):
        lena = self.konto('lena', 'spieler')
        _, _, sc = self.redeem(self.create_code(lena))
        kiosk = self.token_aus(sc)
        self.assertEqual(self.req('GET', '/api/ich', cookie=kiosk)[0], 200)
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/lena', {'sitzungen_beenden': True}, cookie=self.tom)
        self.assertEqual((st, j.get('sitzungen_beendet')), (200, True))
        self.assertEqual(self.req('GET', '/api/ich', cookie=kiosk)[0], 401)

    def test_expiry_after_two_minutes(self):
        code = self.create_code()
        t0 = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=t0 + 121000):
            st, _, sc = self.redeem(code)
        self.assertEqual((st, sc), (401, None))
        new = self.create_code()
        t1 = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=t1 + 119000):
            self.assertEqual(self.redeem(new)[0], 200)
        # Boundary: exactly 2 minutes are already over
        third = self.create_code()
        t2 = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=t2 + 120000):
            self.assertEqual(self.redeem(third)[0], 401)

    def test_redeem_twice_fails(self):
        code = self.create_code()
        self.assertEqual(self.redeem(code)[0], 200)
        self.assertEqual(self.redeem(code)[0], 401)

    def test_parallel_redeem_only_once(self):
        code = self.create_code()
        results, barrier = [], threading.Barrier(8)

        def work(i):
            barrier.wait()
            results.append(self.redeem(code, kopf={'X-Real-IP': f'198.18.1.{i}'})[0])
        threads = [threading.Thread(target=work, args=(i,)) for i in range(8)]
        for f in threads:
            f.start()
        for f in threads:
            f.join()
        self.assertEqual(sorted(results), [200] + [401] * 7)
        db = sqlite3.connect(self.db)
        n = db.execute("SELECT COUNT(*) FROM sitzungen WHERE konto='tom'").fetchone()[0]
        db.close()
        self.assertEqual(n, 2, 'Anmeldung am Handy plus genau eine gekoppelte Sitzung')

    def test_dos_failed_attempts_do_not_invalidate_code(self):
        # An attacker without an account guesses from many IPs; the real codes stay valid (before: 5 failed attempts killed all)
        lena = self.konto('lena', 'spieler')
        c1, c2 = self.create_code(), self.create_code(lena)
        for i in range(40):
            self.assertEqual(self.redeem(self.other_than(c1), kopf={'X-Real-IP': f'5.5.{i}.1'})[0], 401)
        st1, j1, _ = self.redeem(c1, kopf={'X-Real-IP': '4.4.4.1'})
        st2, j2, _ = self.redeem(c2, kopf={'X-Real-IP': '4.4.4.2'})
        self.assertEqual((st1, j1['konto'], st2, j2['konto']), (200, 'tom', 200, 'lena'))
        db = sqlite3.connect(self.db)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM koppelcodes').fetchone()[0], 2, 'Codes bleiben stehen (als benutzt markiert)')
        columns = [r[1] for r in db.execute('PRAGMA table_info(koppelcodes)')]
        db.close()
        self.assertNotIn('versuche', columns)

    def test_many_failed_attempts_from_one_ip_allow_other_ip(self):
        code = self.create_code()
        for _ in range(api.PAIR_IP_MAX):
            self.assertEqual(self.redeem(self.other_than(code), kopf={'X-Real-IP': '8.8.8.8'})[0], 401)
        self.assertEqual(self.redeem(self.other_than(code), kopf={'X-Real-IP': '8.8.8.8'})[0], 429)
        self.assertEqual(self.redeem(code, kopf={'X-Real-IP': '8.8.4.4'})[0], 200)

    def test_ip_limit(self):
        code = self.create_code()
        for i in range(api.PAIR_IP_MAX):
            self.assertEqual(self.redeem('12345678' + str(i), kopf={'X-Real-IP': '8.8.8.8'})[0], 401)
        st, _, sc = self.redeem(code, kopf={'X-Real-IP': '8.8.8.8'})
        self.assertEqual((st, sc), (429, None))
        new = self.create_code()   # another IP is not affected
        self.assertEqual(self.redeem(new, kopf={'X-Real-IP': '8.8.4.4'})[0], 200)

    def test_global_budget_only_for_failed_attempts(self):
        self.assertEqual(api.PAIR_FAIL_MAX, 600)
        with mock.patch.object(api, 'PAIR_FAIL_MAX', 5):
            # Successes use nothing: more redemptions than the budget size go through
            for i in range(8):
                self.assertEqual(self.redeem(self.create_code(), kopf={'X-Real-IP': f'3.3.{i}.1'})[0], 200)
            # five failed attempts from five IPs empty the budget
            for i in range(5):
                self.assertEqual(self.redeem('123456789', kopf={'X-Real-IP': f'7.7.{i}.1'})[0], 401)
            code = self.create_code()
            st, _, sc = self.redeem(code, kopf={'X-Real-IP': '6.6.6.6'})
            self.assertEqual((st, sc), (429, None))
            self.assertNotIn('kp:6.6.6.6', self.app.limits.data, 'das IP-Limit zählt nicht mit, wenn das globale Budget greift')
            # Failed attempts in the budget do not count beyond the maximum; after the window it works again
            with mock.patch.object(api, 'PAIR_FAIL_WINDOW', 0):
                self.assertEqual(self.redeem(code, kopf={'X-Real-IP': '6.6.6.6'})[0], 200)

    def test_invalid_format_consumes_no_budget(self):
        for _ in range(5):
            self.assertEqual(self.req('POST', '/api/koppeln', {'code': 'abc'}, kopf={'X-Real-IP': '2.2.2.2'})[0], 400)
        self.assertNotIn('kpf:*', self.app.limits_global.data)

    def test_flood_in_login_table_does_not_evict_global_budget(self):
        self.assertEqual(self.redeem('123456789', kopf={'X-Real-IP': '7.7.7.1'})[0], 401)
        self.app.limits.max_keys = 1   # Login table evicts from now on with every new key
        for i in range(5):
            self.app.limits.erlaubt(f'ip:9.9.9.{i}', 60, 5)
        self.assertEqual(len(self.app.limits_global.data['kpf:*']), 1)

    def test_new_code_makes_old_invalid(self):
        old = self.create_code()
        new = self.create_code()
        self.assertNotEqual(old, new)
        db = sqlite3.connect(self.db)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM koppelcodes').fetchone()[0], 1)
        db.close()
        self.assertEqual(self.redeem(old)[0], 401)
        self.assertEqual(self.redeem(new)[0], 200)

    def test_code_is_unique_among_open(self):
        lena = self.konto('lena', 'spieler')
        with mock.patch.object(api.secrets, 'randbelow', side_effect=[5, 5, 7]):
            c1, c2 = self.create_code(), self.create_code(lena)
        self.assertEqual((c1, c2), ('000000005', '000000007'))
        _, j, _ = self.redeem(c2)
        self.assertEqual(j['konto'], 'lena')

    def test_invalid_input(self):
        for body in ({}, {'code': 123456789}, {'code': '12345678'}, {'code': '1234567890'}, {'code': '123456'}, {'code': 'abcdefghi'}, {'code': None},
                     {'code': '12 34 56 78 x'}, {'code': '1' * 40}):
            self.assertEqual(self.req('POST', '/api/koppeln', body)[0], 400, body)
        self.assertEqual(self.req('POST', '/api/koppeln', roh=b'[1]')[0], 400)

    def test_input_with_spaces_and_hyphens(self):
        for form in (lambda c: f'{c[:3]} {c[3:6]} {c[6:]}', lambda c: f'{c[:3]}-{c[3:6]}-{c[6:]}', lambda c: f' {c[:3]} - {c[3:6]}-{c[6:]}\t'):
            self.assertEqual(self.redeem(form(self.create_code()))[0], 200)

    def test_device_session_is_recognizable(self):
        self.redeem(self.create_code(), kopf={'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) ' + 'x' * 100 + '<script>alert(1)</script>'})
        db = sqlite3.connect(self.db)
        rows = db.execute("SELECT art, geraet, erstellt FROM sitzungen WHERE konto='tom' ORDER BY art").fetchall()
        db.close()
        self.assertEqual([z[0] for z in rows], ['geraet', 'login'])
        self.assertEqual(len(rows[0][1]), 60)
        self.assertTrue(rows[0][1].startswith('Mozilla/5.0 (X11; Linux x86_64) xxx'))
        self.assertIsNone(rows[1][1], 'Login-Sitzung bekommt keine Gerätebezeichnung')
        self.assertGreater(rows[0][2], 0)
        self.assertEqual(api.device_name(None), 'Unbekanntes Gerät')
        self.assertEqual(api.device_name('A\r\nB\x00  C'), 'A B C')

    def test_device_list_without_token_and_only_own(self):
        lena = self.konto('lena', 'spieler')
        _, _, sc = self.redeem(self.create_code(), kopf={'User-Agent': 'KioskBrowser/1'})
        kiosk = self.token_aus(sc)
        self.redeem(self.create_code(lena), kopf={'User-Agent': 'LenaPC'})
        self.assertEqual(self.req('GET', '/api/ich/geraete')[0], 401)
        st, j, _ = self.req('GET', '/api/ich/geraete', cookie=self.tom)
        self.assertEqual(st, 200)
        self.assertEqual([(g['geraet'], g['aktuell']) for g in j['geraete']], [('KioskBrowser/1', False)], 'Login-Sitzung des Handys und fremde Geräte fehlen')
        g = j['geraete'][0]
        self.assertRegex(g['id'], r'^[0-9a-f]{16}$')
        self.assertGreater(g['erstellt'], 0)
        roh = json.dumps(j)
        self.assertNotIn(kiosk, roh)
        self.assertNotIn(api.sha(kiosk), roh)
        st, j, _ = self.req('GET', '/api/ich/geraete', cookie=kiosk)
        self.assertEqual([x['aktuell'] for x in j['geraete']], [True])

    def test_single_revoke_only_this_device(self):
        _, _, s1 = self.redeem(self.create_code(), kopf={'User-Agent': 'Kiosk A'})
        _, _, s2 = self.redeem(self.create_code(), kopf={'User-Agent': 'Kiosk B'})
        k1, k2 = self.token_aus(s1), self.token_aus(s2)
        items = self.req('GET', '/api/ich/geraete', cookie=self.tom)[1]['geraete']
        id_a = [g['id'] for g in items if g['geraet'] == 'Kiosk A'][0]
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': id_a}, cookie=self.tom)[0:2], (200, {'ok': True}))
        self.assertEqual(self.req('GET', '/api/ich', cookie=k1)[0], 401)
        self.assertEqual(self.req('GET', '/api/ich', cookie=k2)[0], 200)
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.tom)[0], 200)
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': id_a}, cookie=self.tom)[0], 404, 'zweimal geht nicht')

    def test_no_logging_out_foreign(self):
        lena = self.konto('lena', 'spieler')
        _, _, sc = self.redeem(self.create_code(), kopf={'User-Agent': 'Nutzers Kiosk'})
        kiosk = self.token_aus(sc)
        id_kiosk = self.req('GET', '/api/ich/geraete', cookie=kiosk)[1]['geraete'][0]['id']
        st, j, _ = self.req('POST', '/api/ich/geraete/abmelden', {'id': id_kiosk}, cookie=lena)
        self.assertEqual(st, 404)
        self.assertEqual(self.req('GET', '/api/ich', cookie=kiosk)[0], 200, 'Nutzers Gerät ist weiter angemeldet')
        # Login sessions are never reachable via the device ID (not even the own)
        db = sqlite3.connect(self.db)
        login_id = db.execute("SELECT substr(token_hash,1,16) FROM sitzungen WHERE konto='lena' AND art='login'").fetchone()[0]
        db.close()
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': login_id}, cookie=lena)[0], 404)
        self.assertEqual(self.req('GET', '/api/ich', cookie=lena)[0], 200)

    def test_log_out_needs_csrf_and_valid_id(self):
        self.redeem(self.create_code())
        gid = self.req('GET', '/api/ich/geraete', cookie=self.tom)[1]['geraete'][0]['id']
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': gid})[0], 401)
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': gid}, cookie=self.tom, origin=None)[0], 403)
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': gid}, cookie=self.tom, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': gid}, cookie=self.tom, typ='text/plain')[0], 403)
        self.assertEqual(self.req('GET', '/api/ich/geraete/abmelden', cookie=self.tom)[0], 405)
        self.assertEqual(self.req('POST', '/api/ich/geraet', {}, cookie=self.tom)[0], 404)
        for body in ({}, {'id': 5}, {'id': ''}, {'id': 'x' * 16}, {'id': gid[:8]}, {'id': gid + '0'}, {'id': '%'}, {'id': gid.upper()}):
            self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', body, cookie=self.tom)[0], 400, body)
        self.assertEqual(len(self.req('GET', '/api/ich/geraete', cookie=self.tom)[1]['geraete']), 1)

    def test_device_session_of_admin_is_not_admin(self):
        _, _, sc = self.redeem(self.create_code())
        kiosk = self.token_aus(sc)
        st, j, _ = self.req('GET', '/api/ich', cookie=kiosk)
        self.assertEqual((st, j['rolle'], j['admin'], j['geraet']), (200, 'spieler', False, True))
        st, j, _ = self.req('GET', '/api/ich', cookie=self.tom)
        self.assertEqual((j['rolle'], j['admin'], j['geraet']), ('admin', True, False), 'die Login-Sitzung bleibt Admin')
        for method, path, body in (('GET', '/api/verwaltung/zahlen', None), ('POST', '/api/verwaltung/konten', {'name': 'x1', 'rolle': 'spieler'}),
                                    ('PUT', '/api/verwaltung/konten/tom', {'anzeigename': 'X'}), ('DELETE', '/api/verwaltung/konten/tom', None)):
            self.assertEqual(self.req(method, path, body, cookie=kiosk)[0], 403, path)
        self.assertEqual(self.req('GET', '/api/verwaltung/zahlen', None, self.tom)[0], 200)
        # pair no further device, sign out no devices
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {}, cookie=kiosk)[0], 403)
        gid = self.req('GET', '/api/ich/geraete', cookie=kiosk)[1]['geraete'][0]['id']
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': gid}, cookie=kiosk)[0], 403)
        self.assertEqual(self.req('GET', '/api/ich', cookie=kiosk)[0], 200, 'die Sitzung bleibt bestehen')
        self.assertEqual(sqlite3.connect(self.db).execute('SELECT COUNT(*) FROM koppelcodes WHERE benutzt=0').fetchone()[0], 0)

    def test_device_session_plays_online_and_sees_profile(self):
        """The role spieler of the device session must not restrict the device: game, statistics, profile, friends, online match."""
        lena = self.konto('lenamuster', anzeige='Lena')
        _, _, sc = self.redeem(self.create_code())
        kiosk = self.token_aus(sc)
        b = self.game([{'name': 'Tom', 'konto': 'tom'}, {'name': 'Bot', 'konto': None, 'bot': True, 'stufe': 60}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=kiosk)[0], 201)
        self.assertEqual(self.req('GET', '/api/spiele/' + b['id'], cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/spiele', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/statistik', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/konten/tom', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/ich/profil', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/freunde', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=kiosk)[0], 202)
        self.assertEqual(self.req('POST', '/api/freunde/tom/annehmen', {}, cookie=lena)[0], 200)   # Invitations go to friends only
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen':
                            {'start': 170, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}}, cookie=kiosk)
        self.assertEqual(st, 201, j)
        mid = j['id']
        self.assertEqual(self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=lena)[0], 200)
        self.assertEqual(self.req('GET', f'/api/online/{mid}', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/online/offen', cookie=kiosk)[0], 200)

    def test_invalid_real_ip_falls_back_to_real_address(self):
        buffer = io.StringIO()
        with mock.patch.object(sys, 'stderr', buffer):
            for value in ('evil FAKE log', 'nicht-ip', '999.1.1.1', '1.2.3.4, 5.6.7.8'):
                _, _, sc = self.redeem(self.create_code(), kopf={'X-Real-IP': value})
                self.assertIsNotNone(sc, value)
        log = buffer.getvalue()
        own = api.log_hash(api.ip_group('127.0.0.1'))   # the invalid header does not choose the network in the log
        self.assertEqual(log.count(f"koppeln ok konto={self.app.account_hash('tom')} gruppe={own}\n"), 4, log)
        for value in ('evil', 'FAKE', 'nicht-ip', '999.1.1.1', '5.6.7.8'):
            self.assertNotIn(value, log)

    def test_log_without_code_and_token(self):
        buffer = io.StringIO()
        with mock.patch.object(sys, 'stderr', buffer):
            code = self.create_code()
            _, _, sc = self.redeem(code, kopf={'X-Real-IP': '4.3.2.1'})
            self.redeem(self.other_than(code), kopf={'X-Real-IP': '4.3.2.2'})
        log = buffer.getvalue()
        account, network = self.app.account_hash('tom'), api.log_hash(api.ip_group('4.3.2.1'))
        self.assertIn(f'koppelcode erzeugt konto={account}\n', log)
        self.assertIn(f'koppeln ok konto={account} gruppe={network}\n', log)
        self.assertIn(f'koppeln fehl gruppe={network}\n', log)
        self.assertNotIn('tom', log)
        self.assertNotIn('4.3.2.', log)
        self.assertNotIn(code, log)
        self.assertNotIn(self.other_than(code), log)
        self.assertNotIn(self.token_aus(sc), log)
        self.assertNotIn(self.tom, log)

    def test_logout_deletes_open_codes(self):
        code = self.create_code()
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.tom)[0], 200)
        db = sqlite3.connect(self.db)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM koppelcodes WHERE benutzt=0').fetchone()[0], 0)
        db.close()
        self.assertEqual(self.redeem(code)[0], 401)

    def test_pepper_missing_clear_message(self):
        db = sqlite3.connect(self.db)
        db.execute("DELETE FROM meta WHERE schluessel='koppel_pfeffer'")
        db.commit()
        db.close()
        with self.assertRaises(api.Fehler) as ctx:
            api.App(self.db, [ORIGIN])
        self.assertIn('Pfeffer', ctx.exception.text)

    def test_password_change_and_deactivate_delete_open_code(self):
        code = self.create_code()
        st, _, sc = self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': 'anderes1234'}, cookie=self.tom)
        self.assertEqual(st, 200)
        self.tom = self.token_aus(sc)   # the change ends all old sessions
        self.assertEqual(self.redeem(code)[0], 401)
        lena = self.konto('lena', 'spieler')
        code = self.create_code(lena)
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/lena', {'aktiv': False}, cookie=self.tom)[0], 200)
        self.assertEqual(self.redeem(code)[0], 401)

    def test_schema_migration_from_3(self):
        old = os.path.join(self.tmp.name, 'alt3.db')
        db = sqlite3.connect(old)
        db.executescript("""CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
            CREATE TABLE konten(name TEXT PRIMARY KEY);
            CREATE TABLE sitzungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
              erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, zuletzt INTEGER NOT NULL);
            INSERT INTO konten VALUES('tom');
            INSERT INTO sitzungen VALUES('abc','tom',1,2,3);
            CREATE TABLE spiele(id TEXT PRIMARY KEY, start INTEGER NOT NULL, gesendet_von TEXT NOT NULL, eingang INTEGER NOT NULL);
            INSERT INTO meta VALUES('schema','3');""")
        db.close()
        api.migriere(old)
        db = sqlite3.connect(old)
        pfeffer = db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()[0]
        columns = [r[1] for r in db.execute('PRAGMA table_info(koppelcodes)')]
        session_columns = [r[1] for r in db.execute('PRAGMA table_info(sitzungen)')]
        old_session = db.execute("SELECT art, geraet, erstellt FROM sitzungen WHERE token_hash='abc'").fetchone()
        db.close()
        api.migriere(old)   # second run changes nothing and does not fail
        db = sqlite3.connect(old)
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()[0], pfeffer)
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0], str(api.SCHEMA))
        key = db.execute("SELECT wert FROM meta WHERE schluessel='captcha_schluessel'").fetchone()[0]
        account_columns = [r[1] for r in db.execute('PRAGMA table_info(konten)')]
        mailcode_columns = [r[1] for r in db.execute('PRAGMA table_info(mailcodes)')]
        captcha_columns = [r[1] for r in db.execute('PRAGMA table_info(captcha_benutzt)')]
        db.close()
        self.assertEqual(api.SCHEMA, 7)
        self.assertEqual(len(pfeffer), 64)
        self.assertEqual(len(key), 64)
        self.assertNotEqual(pfeffer, key, 'Koppel-Pfeffer und Captcha-Schlüssel bleiben getrennt')
        self.assertIn('mail', account_columns)
        self.assertEqual(mailcode_columns, ['zweck', 'mail', 'code_hash', 'versuche', 'laeuft_ab', 'daten'])
        self.assertEqual(captcha_columns, ['challenge', 'laeuft_ab'])
        self.assertEqual(columns, ['konto', 'code_hash', 'erstellt', 'laeuft_ab', 'benutzt'])
        self.assertEqual(session_columns[-2:], ['art', 'geraet'])
        self.assertEqual(tuple(old_session), ('login', None, 1), 'bestehende Sitzungen bleiben Login-Sitzungen')

    def test_fresh_db_has_current_schema_with_both_keys(self):
        db = sqlite3.connect(self.db)
        state = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0]
        pfeffer = db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()[0]
        key = db.execute("SELECT wert FROM meta WHERE schluessel='captcha_schluessel'").fetchone()[0]
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        db.close()
        self.assertEqual(state, str(api.SCHEMA))
        self.assertNotEqual(pfeffer, key)
        self.assertLessEqual({'koppelcodes', 'mailcodes', 'captcha_benutzt'}, tables)
        self.assertNotEqual(self.app.pfeffer, self.app.key)

    def test_fresh_db_has_same_session_columns(self):
        db = sqlite3.connect(self.db)
        columns = [r[1] for r in db.execute('PRAGMA table_info(sitzungen)')]
        db.close()
        self.assertEqual(columns, ['token_hash', 'konto', 'erstellt', 'laeuft_ab', 'zuletzt', 'art', 'geraet'])


if __name__ == '__main__':
    unittest.main()
