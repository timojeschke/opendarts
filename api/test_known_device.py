# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for the known-device cookie (api/known_device.py) and for the counters per account.

  python3 -m unittest discover -s api
"""
import contextlib
import json
import re
import threading
import unittest
from unittest import mock

import known_device
from test_darts_api import CHEAP_SCRYPT, api
from test_registrierung import MailBase

OLD, NEW = 'old-password-1', 'new-password-2'
WRONG = 'wrong-password'
MAIL = 'alex@domain.test'
NAME = known_device.COOKIE


def device_of(set_cookie):
    """Value of the known-device cookie in the joined Set-Cookie headers, None if there is none."""
    m = re.search(NAME + r'=([^;,]*)', set_cookie or '')
    return m[1] if m else None


class Devices(MailBase):
    def setUp(self):
        super().setUp()
        for name in ('alex', 'bert'):
            self.account_with_mail(name, f'{name}@domain.test', pw=OLD, anzeige=f'{name.title()} Muster')
        self.last_network = 0

    def sign_in(self, password=OLD, device=None, net=None, name='alex'):
        """One login, from a new network unless net is given. Returns (status, Set-Cookie)."""
        if net is None:
            self.last_network += 1
            net = self.last_network
        headers = {'X-Real-IP': f'2001:db8:aa:{net:x}::1'}
        if device is not None:
            headers['Cookie'] = f'{NAME}={device}'
        st, _, sc = self.req('POST', '/api/login', {'name': name, 'passwort': password}, kopf=headers)
        return st, sc

    def known(self, name='alex', password=OLD):
        st, sc = self.sign_in(password, name=name)
        self.assertEqual(st, 200)
        return device_of(sc)

    def strangers(self, count, name='alex'):
        for _ in range(count):
            self.assertEqual(self.sign_in(WRONG, name=name)[0], 401)

    @contextlib.contextmanager
    def small_brake(self):
        """The limit per account at 3 instead of 50, already used up by strangers."""
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 3):
            self.strangers(3)
            yield

    def password_hash(self, name='alex'):
        db = self.app.db()
        try:
            return db.execute('SELECT passwort_hash FROM konten WHERE name=?', (name,)).fetchone()[0]
        finally:
            db.close()


class TestKnownDevice(Devices):
    def test_owner_gets_in_after_fifty_failures_of_strangers(self):
        device = self.known()
        self.strangers(50)
        self.assertEqual(self.sign_in()[0], 429)                  # without the cookie: as before
        self.assertEqual(self.sign_in(device=device)[0], 200)

    def test_login_by_mail_address_accepts_the_cookie(self):
        device = self.known()
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 3):
            for _ in range(3):
                self.assertEqual(self.sign_in(WRONG, name=MAIL)[0], 401)
            self.assertEqual(self.sign_in(name=MAIL)[0], 429)
            self.assertEqual(self.sign_in(name=MAIL, device=device)[0], 200)

    def test_cookie_allows_five_failures_then_the_account_limit_applies(self):
        device = self.known()
        with self.small_brake():
            for _ in range(4):
                self.assertEqual(self.sign_in(WRONG, device)[0], 401)
            self.assertEqual(self.sign_in(WRONG, device)[0], 401)   # fifth failure of this cookie
            self.assertEqual(self.sign_in(device=device)[0], 429)

    def test_the_right_password_frees_the_budget_of_the_cookie(self):
        device = self.known()
        with self.small_brake():
            for _ in range(4):
                self.assertEqual(self.sign_in(WRONG, device)[0], 401)
            self.assertEqual(self.sign_in(device=device)[0], 200)
            for _ in range(5):
                self.assertEqual(self.sign_in(WRONG, device)[0], 401)
            self.assertEqual(self.sign_in(device=device)[0], 429)

    def test_the_budget_returns_after_its_window(self):
        device = self.known()
        with self.small_brake():
            for _ in range(5):
                self.assertEqual(self.sign_in(WRONG, device)[0], 401)
            later = api.time.monotonic() + 15 * 60 - 5
            with mock.patch.object(api.time, 'monotonic', return_value=later), mock.patch.object(api, 'ACCOUNT_FAIL_WINDOW', 3600):
                self.assertEqual(self.sign_in(device=device)[0], 429)
            with mock.patch.object(api.time, 'monotonic', return_value=later + 10), mock.patch.object(api, 'ACCOUNT_FAIL_WINDOW', 3600):
                self.assertEqual(self.sign_in(device=device)[0], 200)

    def test_each_cookie_has_its_own_budget(self):
        first, second = self.known(), self.known()
        with self.small_brake():
            for _ in range(5):
                self.sign_in(WRONG, first)
            self.assertEqual(self.sign_in(device=first)[0], 429)
            self.assertEqual(self.sign_in(device=second)[0], 200)

    def test_failures_with_a_cookie_do_not_count_for_the_account(self):
        device = self.known()
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 3):
            for _ in range(5):
                self.assertEqual(self.sign_in(WRONG, device)[0], 401)
            self.assertEqual(self.sign_in()[0], 200)

    def test_failures_beyond_the_budget_count_for_the_account_again(self):
        device = self.known()
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 3):
            for _ in range(8):
                self.assertEqual(self.sign_in(WRONG, device)[0], 401)
            self.assertEqual(self.sign_in()[0], 429)
            self.assertEqual(self.sign_in(device=device)[0], 429)

    def test_five_failures_from_one_address_lock_it_despite_the_cookie(self):
        device = self.known()
        for _ in range(5):
            self.assertEqual(self.sign_in(WRONG, device, net=999)[0], 401)
        self.assertEqual(self.sign_in(device=device, net=999)[0], 429)
        self.assertEqual(self.sign_in(net=999)[0], 429)

    def test_a_cookie_that_is_not_valid_changes_nothing(self):
        device = self.known()
        ident, expires, mac = device.split('.')
        past = api.jetzt() - known_device.LIFETIME_S * 1000 - 1000
        cases = {
            'other account': self.known('bert'),
            'other device id': f'{ident[::-1]}.{expires}.{mac}',
            'later expiry': f'{ident}.{int(expires) + 1}.{mac}',
            'other signature': f'{ident}.{expires}.{"0" * 64}',
            'other server key': known_device.new_value(b'x' * 32, 'alex', self.password_hash(), api.jetzt()),
            'expired': known_device.new_value(self.app.key, 'alex', self.password_hash(), past),
            'empty': '', 'short': 'abc', 'two parts': f'{ident}.{expires}', 'long': 'a' * 5000,
            'not ASCII': f'{ident}.{expires}.{"é" * 64}', 'quoted': '"a b"', 'unclosed quote': '"abc',
            'trailing newline byte': device + '\\012',
            'escaped, not ASCII': f'"{ident}.{expires}.' + '\\351' * 64 + '"',
        }
        refused = self.req('POST', '/api/login', {'name': 'gibt.es.nicht', 'passwort': OLD}, kopf={'X-Real-IP': '198.51.100.7'})
        for label, value in cases.items():
            with self.subTest(label, brake='open'):
                self.assertEqual(self.sign_in(WRONG, value)[0], 401)
        self.app.limits_fail.data.clear()
        with self.small_brake():
            plain = self.req('POST', '/api/login', {'name': 'alex', 'passwort': OLD}, kopf={'X-Real-IP': '198.51.100.8'})
            for n, (label, value) in enumerate(cases.items()):
                with self.subTest(label, brake='full'):
                    got = self.req('POST', '/api/login', {'name': 'alex', 'passwort': OLD},
                                   kopf={'X-Real-IP': f'203.0.113.{n}', 'Cookie': f'{NAME}={value}'})
                    self.assertEqual(got, plain)
        self.assertEqual((refused[0], plain[0]), (401, 429))

    def test_a_refused_login_computes_scrypt_once_whatever_the_cookie_looks_like(self):
        with self.small_brake():
            for value in (None, 'abc', f'{"a" * 22}.{"9" * 13}.{"0" * 64}'):
                with mock.patch.object(api.hashlib, 'scrypt', wraps=api.hashlib.scrypt) as scrypt:
                    self.assertEqual(self.sign_in(device=value)[0], 429)
                self.assertEqual([c.kwargs['n'] for c in scrypt.call_args_list], [CHEAP_SCRYPT['n']], value)

    def test_the_signature_covers_account_password_and_expiry(self):
        start = 1_800_000_000_000
        value = known_device.new_value(b'k' * 32, 'alex', 'hash-1', start)
        end = start + known_device.LIFETIME_S * 1000
        self.assertIsNotNone(known_device.device_id(b'k' * 32, value, 'alex', 'hash-1', end - 1))
        for account, password_hash, now in (('bert', 'hash-1', start), ('alex', 'hash-2', start), ('alex', 'hash-1', end)):
            self.assertIsNone(known_device.device_id(b'k' * 32, value, account, password_hash, now), (account, password_hash, now))
        self.assertLessEqual(known_device.LIFETIME_S, 180 * 24 * 3600)

    def test_cookie_attributes_and_the_session_cookie(self):
        self.app.cookie_secure = True
        st, sc = self.sign_in()
        self.assertEqual(st, 200)
        session, device = sc.split(', ')
        self.assertRegex(session, r'^darts_sitzung=[^;]+; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000$')
        self.assertRegex(device, '^' + NAME + r'=[A-Za-z0-9_.-]+; HttpOnly; Secure; SameSite=Lax; Path=/api/; Max-Age=15552000$')
        self.assertNotIn('alex', device_of(sc))
        self.assertNotEqual(device_of(sc), device_of(self.sign_in()[1]))   # every sign-in gets its own id

    def test_the_cookie_survives_a_restart(self):
        device = self.known()
        self.srv.shutdown()
        self.srv.server_close()
        self.app = api.App(self.db, self.app.origins, self.app.base_url, cookie_secure=False)
        self.srv = api.server(self.app, '127.0.0.1', 0)
        self.port = self.srv.server_address[1]
        api.threading.Thread(target=self.srv.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True).start()
        with self.small_brake():
            self.assertEqual(self.sign_in()[0], 429)
            self.assertEqual(self.sign_in(device=device)[0], 200)

    def test_cookie_stays_valid_after_the_silent_rehash(self):
        with mock.patch.dict(api.SCRYPT, n=CHEAP_SCRYPT['n'] // 2):
            outdated = api.hash_password(OLD)
        db = self.app.db()
        db.execute("UPDATE konten SET passwort_hash=? WHERE name='alex'", (outdated,))
        db.close()
        device = self.known()
        self.assertNotEqual(self.password_hash(), outdated)
        with self.small_brake():
            self.assertEqual(self.sign_in(device=device)[0], 200)

    def test_cookie_is_valid_when_a_parallel_login_rehashed_first(self):
        with mock.patch.dict(api.SCRYPT, n=CHEAP_SCRYPT['n'] // 2):
            outdated = api.hash_password(OLD)
        db = self.app.db()
        db.execute("UPDATE konten SET passwort_hash=? WHERE name='alex'", (outdated,))
        db.close()
        check = api.Handler.password_with_lock

        def then_rehash(handler, *call):
            ok = check(handler, *call)
            other = self.app.db()
            other.execute("UPDATE konten SET passwort_hash=? WHERE name='alex'", (api.hash_password(OLD),))
            other.close()
            return ok
        with mock.patch.object(api.Handler, 'password_with_lock', then_rehash):
            device = self.known()
        with self.small_brake():
            self.assertEqual(self.sign_in(device=device)[0], 200)


class TestParallelAndBusy(Devices):
    def test_parallel_requests_with_one_cookie_check_at_most_five_passwords(self):
        device = self.known()
        arrived, release, checked, answers = threading.Semaphore(0), threading.Event(), [], []
        check = api.check_password

        def hold(pw, stored, without_login=False):
            if stored:   # a real check; a refused request computes without a stored hash
                checked.append(1)
            arrived.release()
            release.wait(8)
            return check(pw, stored, without_login)

        with self.small_brake(), mock.patch.object(api, 'check_password', hold):
            threads = [threading.Thread(target=lambda n=n: answers.append(self.sign_in(WRONG, device, net=100 + n)[0]))
                       for n in range(16)]
            for t in threads:
                t.start()
            for _ in threads:
                self.assertTrue(arrived.acquire(timeout=8))
            release.set()
            for t in threads:
                t.join()
        self.assertEqual(len(checked), 5)
        self.assertEqual(sorted(answers), [401] * 5 + [429] * 11)

    def test_a_busy_server_costs_no_budget(self):
        device = self.known()
        busy = api.Fehler(429, 'busy')
        with self.small_brake():
            for _ in range(4):
                self.assertEqual(self.sign_in(WRONG, device)[0], 401)
            with mock.patch.object(api, 'scrypt_compute', side_effect=busy):
                for _ in range(7):
                    self.assertEqual(self.sign_in(device=device)[0], 429)
            self.assertEqual(self.sign_in(WRONG, device)[0], 401)   # the fifth place is still there, the four failures too
            self.assertEqual(self.sign_in(device=device)[0], 429)

    def test_a_known_device_in_a_crowded_network_gets_no_reserved_slot(self):
        device = self.known()
        self.app.limits.data.clear()
        with mock.patch.object(api, 'LOGIN_GROUP_MAX', 1), \
                mock.patch.object(api, 'check_password', wraps=api.check_password) as check:
            for _ in range(2):
                self.assertEqual(self.sign_in(device=device)[0], 200)
        self.assertEqual([call.kwargs['without_login'] for call in check.call_args_list], [False, True])

    def test_a_full_table_of_devices_still_serves_the_next_one(self):
        device = self.known()
        table = self.app.limits_device
        for i in range(api.COUNTER_MAX_DEVICE):
            table.erlaubt(f'device{i}', api.DEVICE_FAIL_WINDOW, api.DEVICE_FAIL_MAX)
        with self.small_brake():
            self.assertEqual(self.sign_in(WRONG, device)[0], 401)   # a refused device would get 429 from the limit of the account
        self.assertEqual(len(table.data), api.COUNTER_MAX_DEVICE)
        self.assertNotIn('device0', table.data)
        self.assertIn('device1', table.data)

    def test_a_place_given_back_is_the_one_that_was_taken(self):
        counter = api.EvictingCounter(10)
        for stamp in (1.0, 2.0, 3.0):
            self.assertTrue(counter.erlaubt('x', 100, 5, stamp))
        counter.take_back('x', 2.0)
        counter.take_back('x', 7.0)
        counter.take_back('unknown', 1.0)
        self.assertEqual(counter.data, {'x': [1.0, 3.0]})


class TestTheAnswerTellsNothingAboutAccounts(Devices):
    def test_the_cookie_is_read_and_checked_equally_often_with_and_without_account(self):
        self.account_with_mail('gone', 'gone@domain.test', pw=OLD, anzeige='Gone Muster')
        db = self.app.db()
        db.execute("UPDATE konten SET aktiv=0 WHERE name='gone'")
        db.close()
        value = f'{"a" * 22}.{"9" * 13}.{"0" * 64}'
        order, real_read, real_db = [], api.Handler.request_cookie, api.App.db

        def read(handler, name, *limit):
            if name == NAME:
                order.append('read')
            return real_read(handler, name, *limit)

        def traced(app):
            connection = real_db(app)
            connection.set_trace_callback(lambda sql: order.append('lookup') if 'FROM konten WHERE mail=' in sql else None)
            return connection

        for who in (MAIL, 'nobody@domain.test', 'gone@domain.test', 'alex', 'nobody'):
            for sent in (value, 'junk', None):
                order.clear()
                with self.subTest(who=who, sent=sent), mock.patch.object(api.Handler, 'request_cookie', read), \
                        mock.patch.object(api.App, 'db', traced), \
                        mock.patch.object(known_device, 'signature', wraps=known_device.signature) as signature:
                    self.assertEqual(self.sign_in(WRONG, sent, name=who)[0], 401)
                    self.assertEqual(order, ['read', 'lookup'])
                    self.assertEqual(signature.call_count, 1)

    def test_a_cookie_matching_the_stand_ins_is_discarded(self):
        value = known_device.new_value(self.app.key, '', api.dummy_hash(), api.jetzt())
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 3):
            for net in (200, 201, 202):
                self.assertEqual(self.sign_in(WRONG, name='nobody', net=net)[0], 401)
            self.assertEqual(self.sign_in(WRONG, value, name='nobody')[0], 429)

    def test_an_oversized_cookie_header_drops_the_device_cookie_but_not_the_session(self):
        st, sc = self.sign_in()
        self.assertEqual(st, 200)
        session, device = self.token_aus(sc), device_of(sc)
        start = f'{NAME}={device}; darts_sitzung={session}; pad='

        def header(length):
            return {'Cookie': start + 'x' * (length - len(start)), 'X-Real-IP': f'198.51.100.{length % 250}'}

        def login(length):
            return self.req('POST', '/api/login', {'name': 'alex', 'passwort': OLD}, kopf=header(length))[0]

        with self.small_brake():
            self.assertEqual(login(4096), 200)
            self.assertEqual(login(4097), 429)
            self.assertEqual(self.req('GET', '/api/ich', kopf=header(31000))[0], 200)

    def test_an_account_without_password_hash_answers_without_error(self):
        self.assertIsNone(known_device.device_id(b'k' * 32, known_device.new_value(b'k' * 32, 'alex', 'h', api.jetzt()),
                                                 'alex', None, api.jetzt()))
        self.assertIsNone(known_device.device_id(b'k' * 32, known_device.new_value(b'k' * 32, 'alex', '', api.jetzt()),
                                                 'alex', None, api.jetzt()))   # no hash is not the same as an empty one
        st, sc = self.sign_in()
        self.assertEqual(st, 200)
        db = self.app.db()
        db.execute("UPDATE konten SET passwort_hash=NULL WHERE name='alex'")
        db.close()
        cookie = f'darts_sitzung={self.token_aus(sc)}; {NAME}={device_of(sc)}'
        st, j, _ = self.req('PUT', '/api/ich/passwort', {'alt': OLD, 'neu': NEW}, kopf={'Cookie': cookie})
        self.assertEqual(st, 403, j)


class TestCookieEnd(Devices):
    def setUp(self):
        super().setUp()
        self.admin = self.konto('chef', 'admin', pw=OLD)

    def change(self, body):
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/alex', body, cookie=self.admin)
        self.assertEqual(st, 200, j)

    def test_signing_out_everywhere_keeps_the_cookie(self):
        device = self.known()
        self.change({'sitzungen_beenden': True})
        with self.small_brake():
            self.assertEqual(self.sign_in(device=device)[0], 200)

    def test_a_deactivated_account_refuses_the_cookie_until_it_is_active_again(self):
        device = self.known()
        self.change({'aktiv': False})
        with self.small_brake():
            self.assertEqual(self.sign_in(device=device)[0], 429)
            self.change({'aktiv': True})
            self.assertEqual(self.sign_in(device=device)[0], 200)

    def test_the_cookie_counts_during_the_deletion_grace_period(self):
        st, sc = self.sign_in()
        self.assertEqual(st, 200)
        self.assertEqual(self.req('POST', '/api/ich/loeschen', {'name': 'alex', 'passwort': OLD}, cookie=self.token_aus(sc))[0], 200)
        with self.small_brake():
            st, j, _ = self.req('POST', '/api/login', {'name': 'alex', 'passwort': OLD},
                                kopf={'Cookie': f'{NAME}={device_of(sc)}', 'X-Real-IP': '198.51.100.30'})
        self.assertEqual((st, j.get('loeschung_abgebrochen')), (200, True), j)

    def test_the_limit_per_address_applies_with_the_cookie(self):
        device = self.known()
        with mock.patch.object(api, 'IP_MAX', 3):
            for _ in range(3):
                self.assertEqual(self.sign_in(device=device, net=500)[0], 200)
            self.assertEqual(self.sign_in(device=device, net=500)[0], 429)


class TestWhereTheCookieIsSet(Devices):
    def assert_passes_brake(self, set_cookie, name, password):
        """The cookie of this answer gets past the full limit of the account."""
        device = device_of(set_cookie)
        self.assertIsNotNone(device, set_cookie)
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 1):
            self.app.limits_fail.erlaubt('kf:' + name, 900, 1)
            self.assertEqual(self.sign_in(password, name=name)[0], 429)
            self.assertEqual(self.sign_in(password, device, name=name)[0], 200)
        self.app.limits_fail.forget('kf:' + name)

    def test_invitation(self):
        link = self.app.create_account('carl', 'spieler', 'Carl Muster')
        st, _, sc = self.req('POST', '/api/einladung', {'token': link.split('einladung=')[1], 'passwort': OLD})
        self.assertEqual(st, 200)
        self.assertTrue(sc.startswith('darts_sitzung='))
        self.assert_passes_brake(sc, 'carl', OLD)

    def test_confirmed_registration(self):
        self.assertEqual(self.register()[0], 200)
        st, j, sc = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': self.last_code(),
                                                                       'name': 'Max Muster', 'passwort': 'test-passwort-1'})
        self.assertEqual(st, 200, j)
        self.assertTrue(sc.startswith('darts_sitzung='))
        self.assert_passes_brake(sc, j['konto'], 'test-passwort-1')

    def test_password_change(self):
        tok = self.konto('dora', pw=OLD)
        old = self.known('dora')
        st, _, sc = self.req('PUT', '/api/ich/passwort', {'alt': OLD, 'neu': NEW}, cookie=tok)
        self.assertEqual(st, 200)
        self.assertTrue(sc.startswith('darts_sitzung='))
        self.assert_passes_brake(sc, 'dora', NEW)
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 1):
            self.app.limits_fail.erlaubt('kf:dora', 900, 1)
            self.assertEqual(self.sign_in(NEW, old, name='dora')[0], 429)

    def test_password_reset(self):
        old = self.known()
        with self.small_brake():
            self.assertEqual(self.forgot('alex')[0], 200)
            st, j, sc = self.req('POST', '/api/passwort-neu', {'mail': MAIL, 'code': self.last_code(), 'passwort': NEW})
            self.assertEqual(st, 200, j)
            self.assertNotIn('darts_sitzung', sc or '')   # a reset signs nobody in
            self.assertEqual(self.sign_in(NEW)[0], 200)   # the limit of the account is empty again
        self.assert_passes_brake(sc, 'alex', NEW)
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 1):
            self.app.limits_fail.erlaubt('kf:alex', 900, 1)
            self.assertEqual(self.sign_in(NEW, old)[0], 429)

    def test_logout_leaves_the_cookie(self):
        st, sc = self.sign_in()
        _, _, out = self.req('POST', '/api/logout', cookie=self.token_aus(sc))
        self.assertIn('darts_sitzung=;', out)
        self.assertNotIn(NAME, out)

    def test_pairing_sets_no_cookie(self):
        tok = self.konto('erik', pw=OLD)
        st, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=tok)
        self.assertEqual(st, 200, j)
        st, j2, sc = self.req('POST', '/api/koppeln', {'code': j['code'], 'geraetename': 'Board'})
        self.assertEqual(st, 200, j2)
        self.assertIsNone(device_of(sc))


class TestPasswordQuestionsInSession(Devices):
    """Password change and account deletion ask for the password under the same lock as the login."""

    def signed_in(self):
        st, sc = self.sign_in()
        self.assertEqual(st, 200)
        return self.token_aus(sc), device_of(sc)

    def ask(self, method, path, body, token, device=None):
        cookie = f'darts_sitzung={token}' + (f'; {NAME}={device}' if device else '')
        return self.req(method, path, body, kopf={'Cookie': cookie})[0]

    def test_password_change_during_an_attack(self):
        token, device = self.signed_in()
        with self.small_brake():
            body = {'alt': OLD, 'neu': NEW}
            self.assertEqual(self.ask('PUT', '/api/ich/passwort', body, token), 429)
            self.assertEqual(self.ask('PUT', '/api/ich/passwort', body, token, device), 200)

    def test_account_deletion_during_an_attack(self):
        token, device = self.signed_in()
        with self.small_brake():
            self.assertEqual(self.ask('POST', '/api/ich/loeschen', {'name': 'alex', 'passwort': OLD}, token), 429)
            self.assertEqual(self.ask('POST', '/api/ich/loeschen', {'name': 'alex', 'passwort': OLD}, token, device), 200)


class TestAccountCounters(Devices):
    def fill_login_table(self):
        for i in range(50001):
            self.app.limits.erlaubt(f'ip:flood{i}', 900, 5)
        self.assertEqual(len(self.app.limits.data), 50000)

    def test_a_flood_of_addresses_does_not_reset_the_limits_per_account(self):
        token = self.konto('flo', pw=OLD)
        with mock.patch.object(api, 'ACCOUNT_REQUESTS_PER_MINUTE', 3):
            for _ in range(3):
                self.assertEqual(self.req('GET', '/api/ich', cookie=token)[0], 200)
            self.fill_login_table()
            self.assertEqual(self.req('GET', '/api/ich', cookie=token)[0], 429)

    def test_a_flood_of_addresses_does_not_reset_the_hourly_limits(self):
        token = self.konto('flo', pw=OLD)
        with mock.patch.object(api, 'DELETE_PER_HOUR', 2):
            for _ in range(2):
                self.assertEqual(self.req('POST', '/api/ich/loeschen', {'name': 'flo', 'passwort': WRONG}, cookie=token)[0], 403)
            self.fill_login_table()
            self.assertEqual(self.req('POST', '/api/ich/loeschen', {'name': 'flo', 'passwort': WRONG}, cookie=token)[0], 429)

    def test_no_counter_per_account_is_in_the_table_strangers_fill(self):
        token = self.konto('flo', pw=OLD)
        self.app.limits.data.clear()
        calls = (('PUT', '/api/ich/sprache', {}), ('POST', '/api/spiele', {}), ('DELETE', '/api/spiele/abcdefgh/teilnahme', None),
                 ('POST', '/api/ich/loeschen', {'name': 'flo', 'passwort': WRONG}), ('POST', '/api/ich/koppelcode', {}),
                 ('GET', '/api/abzeichen/flo', None), ('POST', '/api/freund-einladung', {}), ('DELETE', '/api/freund-einladung', None),
                 ('POST', '/api/freunde', {}), ('POST', '/api/online/einladen', {}),
                 ('POST', '/api/gast/code', {}))
        for method, path, body in calls:
            self.req(method, path, body, cookie=token)
        self.req('PUT', '/api/ich/bild', cookie=token, typ='application/octet-stream', roh=b'not an image')
        self.assertEqual(self.req('PUT', '/api/ich/trainingsdaten', {'an': True, 'fassung': api.trainingsdaten.TD_VERSION, 'age_confirmed': True, 'fuer_konto': 'flo'},
                                  cookie=token)[0], 200)
        self.req('POST', '/api/trainingsdaten', {}, cookie=token)
        kinds = {key.split(':')[0] for key in self.app.limits_account.data if key.endswith(':flo')}
        self.assertEqual(kinds, {'k', 'sp', 's', 'st', 'kl', 'kc', 'ab', 'fe', 'fz', 'b', 'f', 'ow', 'oe', 'gc', 'td'})
        self.assertEqual([key for key in self.app.limits.data if key.endswith(':flo')], [])

    def test_checking_an_invitation_does_not_use_up_the_logins_of_the_address(self):
        headers = {'X-Real-IP': '198.51.100.20'}
        with mock.patch.object(api, 'IP_MAX', 2):
            for _ in range(8):
                self.assertEqual(self.req('GET', '/api/einladung?token=nothing', kopf=headers)[0], 404)
            self.assertEqual(self.req('GET', '/api/einladung?token=nothing', kopf=headers)[0], 429)
            self.assertEqual(self.req('POST', '/api/login', {'name': 'alex', 'passwort': OLD}, kopf=headers)[0], 200)


if __name__ == '__main__':
    unittest.main()
