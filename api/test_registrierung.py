# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for registration, forgotten password and captcha.

smtplib is replaced throughout: there is no network and no real mail. The SMTP values are placeholders.

  python3 -m unittest discover -s api
"""
import contextlib
import hashlib
import io
import json
import os
import re
import sqlite3
import time
import unicodedata
import unittest
from unittest import mock

import test_darts_api as base
from test_darts_api import Basis, api

ENV = {'DARTS_SMTP_HOST': 'smtp.beispiel.test', 'DARTS_SMTP_PORT': '465', 'DARTS_SMTP_USER': 'nutzer-test',
       'DARTS_SMTP_PASS': 'passwort-test-nur-fuer-tests'}
PW = 'test-passwort-1'
NO_CAPTCHA = object()   # Captcha field empty (None) instead of solving again


def solve(c):
    """Finds the number like the browser: first number whose hash matches the challenge."""
    for number in range(c['max'] + 1):
        if hashlib.sha256(f"{c['salz']}|{number}".encode()).hexdigest() == c['challenge']:
            return number
    raise AssertionError('keine Lösung')


class MailBase(Basis):
    def setUp(self):
        super().setUp()
        self.app.mail_sync = True
        self.mails = []
        self.ip_counter = 0
        self.smtp = mock.MagicMock()
        self.smtp.send_message.side_effect = lambda m: self.mails.append(m)
        self.patcher = mock.patch.object(api, 'smtplib')
        self.smtplib = self.patcher.start()
        self.smtplib.SMTP_SSL.return_value = self.smtp
        self.smtplib.SMTP.return_value = self.smtp
        self.smtplib.SMTPException = Exception
        self.env = mock.patch.dict(os.environ, ENV)
        self.env.start()
        for n in ('DARTS_SMTP_FROM',):
            os.environ.pop(n, None)
        # The minimum time between captcha retrieval and submission (3 s) applies in the tests only where it is checked (TestBotProtection)
        self.min_time = mock.patch.object(api, 'CAPTCHA_MIN_MS', 0)
        self.min_time.start()

    def tearDown(self):
        self.min_time.stop()
        self.env.stop()
        self.patcher.stop()
        super().tearDown()

    # ----- Helpers -----
    # The captcha applies only to the IP it was fetched from: fetching and submitting always come from the same (fresh) test IP.
    # "_ip" in the captcha dict remembers this IP for the test; the server ignores unknown fields.
    def new_ip(self):
        self.ip_counter += 1
        return f'2001:db8:{self.ip_counter:x}::1'   # Documentation network; each call gets its own /48: the budgets per IP group are not shared

    def captcha(self, ip=None, **changes):
        ip = ip or self.new_ip()
        st, c, _ = self.req('GET', '/api/captcha', kopf={'X-Real-IP': ip})
        self.assertEqual(st, 200, c)
        c = dict(c, zahl=solve(c), _ip=ip)
        c.update(changes)
        return c

    def with_ip(self, captcha, headers):
        """Header with the IP of the captcha (or the explicitly requested one)."""
        headers = dict(headers)
        headers.setdefault('X-Real-IP', (captcha or {}).get('_ip') if isinstance(captcha, dict) else None)
        if headers['X-Real-IP'] is None:
            headers['X-Real-IP'] = self.new_ip()
        return headers

    def register(self, name='Max Muster', mail='max@beispiel.test', pw=PW, captcha=None, **headers):
        if captcha is None:
            captcha = self.captcha(ip=headers.get('X-Real-IP'))
        elif captcha is NO_CAPTCHA:
            captcha = None
        return self.req('POST', '/api/registrieren', {'name': name, 'mail': mail, 'passwort': pw, 'captcha': captcha},
                        kopf=self.with_ip(captcha, headers))

    def old_code(self, purpose=None):
        """Makes issued codes older than CODE_REISSUE_INTERVAL (instead of waiting)."""
        db = self.app.db()
        db.execute('UPDATE mailcodes SET laeuft_ab=laeuft_ab-?' + (' WHERE zweck=?' if purpose else ''),
                   (api.CODE_REISSUE_INTERVAL + 1000,) + ((purpose,) if purpose else ()))
        db.close()

    @contextlib.contextmanager
    def write_accesses(self):
        """Collects the write statements on mailcodes and meta that the real API connection executes (trace callback of the
        connection from App.db). Cleaning up old codes (DELETE) does not count: every branch should write exactly one INSERT/UPDATE."""
        sql = []
        real = api.App.db

        def with_trace(app):
            db = real(app)
            db.set_trace_callback(lambda stmt: sql.append(stmt) if re.match(r'\s*(INSERT|UPDATE)\s+(INTO\s+)?(mailcodes|meta)\b', stmt) else None)
            return db
        with mock.patch.object(api.App, 'db', with_trace):
            yield sql

    def code_from(self, m):
        text_ = m.get_body(preferencelist=('plain',)).get_content()
        hits = re.findall(r'\b(\d{6})\b', text_)
        self.assertEqual(len(hits), 1, text_)
        return hits[0]

    def last_code(self):
        return self.code_from(self.mails[-1])

    def account_with_mail(self, name='lena', mail='lena@beispiel.test', pw='altes-passwort-1', anzeige='Lena Muster'):
        tok = self.konto(name, 'spieler', pw=pw, anzeige=anzeige)
        db = self.app.db()
        db.execute('UPDATE konten SET mail=? WHERE name=?', (mail, name))
        db.close()
        return tok

    def forgot(self, identifier, **headers):
        c = self.captcha(ip=headers.get('X-Real-IP'))
        return self.req('POST', '/api/passwort-vergessen', {'kennung': identifier, 'captcha': c}, kopf=self.with_ip(c, headers))

    def error_output(self, f):
        e = io.StringIO()
        with contextlib.redirect_stderr(e):
            r = f()
        return r, e.getvalue()


class TestCaptcha(MailBase):
    def test_output(self):
        st, c, _ = self.req('GET', '/api/captcha')
        self.assertEqual(st, 200)
        self.assertEqual(c['algorithmus'], 'SHA-256')
        self.assertRegex(c['salz'], r'^[0-9a-f]{24}$')
        self.assertIsInstance(c['expires'], int)
        self.assertTrue(time.time() < c['expires'] <= time.time() + api.CAPTCHA_VALIDITY)
        self.assertEqual(c['max'], api.CAPTCHA_MAX)
        self.assertEqual(len(c['challenge']), 64)
        self.assertEqual(len(c['signatur']), 64)
        self.assertNotIn('zahl', c)
        self.assertLessEqual(solve(c), c['max'])

    def test_valid(self):
        st, j, _ = self.register()
        self.assertEqual((st, j), (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)

    def test_forged(self):
        c = self.captcha()
        with mock.patch.object(api, 'REGISTRIERUNG_IP_MAX', 1000):   # all forgeries come from the same IP as the captcha
            self.forged_captchas(c)

    def forged_captchas(self, c):
        for changes in ({'signatur': '0' * 64}, {'signatur': c['signatur'][:-1] + ('0' if c['signatur'][-1] != '0' else '1')},
                     {'challenge': '1' * 64}, {'zahl': (c['zahl'] + 1) % (c['max'] + 1)}, {'zahl': -1}, {'zahl': c['max'] + 1},
                     {'zahl': '5'}, {'zahl': True}, {'algorithmus': 'MD5'}, {'expires': c['expires'] + 1},
                     {'expires': str(c['expires'])}, {'expires': float(c['expires'])}, {'expires': True}, {'expires': None},
                     {'signatur': None}, {'signatur': 7}, {'ausgestellt': c['ausgestellt'] - 5000}, {'ausgestellt': None},
                     {'ausgestellt': str(c['ausgestellt'])}, {'ausgestellt': float(c['ausgestellt'])}, {'ausgestellt': True}):
            st, j, _ = self.register(captcha=dict(c, **changes))
            self.assertEqual(st, 400, changes)
            self.assertIn('Captcha', j['fehler'])
        for broken in (NO_CAPTCHA, 'x', [], {}, {'zahl': 1}):
            self.assertEqual(self.register(captcha=broken)[0], 400)
        self.assertEqual(self.mails, [])

    def test_foreign_signature_does_not_count(self):
        # Signature with another key: the server does not recognise it
        c = self.captcha()
        message = f"v2|{c['salz']}|{c['expires']}|{c['ausgestellt']}|{c['challenge']}|{api.ip_key(c['_ip'])}"
        wrong = api.hmac.new(b'anderer-schluessel', message.encode(), hashlib.sha256).hexdigest()
        self.assertEqual(self.register(captcha=dict(c, signatur=wrong))[0], 400)

    def expired_captcha(self, ip, ago=5):
        """Validly signed, solved captcha whose expiry lies `vor` seconds in the past."""
        salt, expires, number = 'ab' * 12, int(time.time()) - ago, 4242
        issued = (expires - api.CAPTCHA_VALIDITY) * 1000
        challenge = hashlib.sha256(f'{salt}|{number}'.encode()).hexdigest()
        return {'algorithmus': 'SHA-256', 'salz': salt, 'expires': expires, 'ausgestellt': issued, 'challenge': challenge,
                'max': api.CAPTCHA_MAX, 'signatur': self.app.signature(salt, expires, issued, challenge, ip), 'zahl': number, '_ip': ip}

    def test_shifting_digits_does_not_help(self):
        # With salz+zahl hashed without a separator and only the challenge signed, digits of the number could be
        # appended to the expiry: same challenge, apparently later expiry. Therefore the signature also covers expiry and IP.
        ip = self.new_ip()
        c = self.expired_captcha(ip)
        number = str(c['zahl'])
        shifted = dict(c, expires=int(str(c['expires']) + number[0]), zahl=int(number[1:]))
        st, j, _ = self.register(captcha=shifted)
        self.assertEqual(st, 400)
        self.assertIn('Captcha', j['fehler'])
        # the separation in the hash matters too: a challenge hashed without a separator does not match
        without = dict(c, challenge=hashlib.sha256(f"{c['salz']}{c['zahl']}".encode()).hexdigest())
        without['signatur'] = self.app.signature(c['salz'], c['expires'], c['ausgestellt'], without['challenge'], ip)
        self.assertEqual(self.register(captcha=without)[0], 400)
        self.assertEqual(self.mails, [])

    def test_repeat_after_expiry_and_delete_fails(self):
        # If the row in captcha_benutzt is gone, the captcha must not become valid again. The expiry itself ensures this.
        c = self.captcha()
        self.assertEqual(self.register(captcha=c)[0], 200)
        later = time.time() + api.CAPTCHA_VALIDITY + api.CAPTCHA_BUFFER + 10
        with mock.patch.object(api.time, 'time', return_value=later):
            self.assertEqual(self.register(name='Anna Neu', mail='anna@beispiel.test')[0], 200)   # cleans up
            db = self.app.db()
            n = db.execute('SELECT COUNT(*) FROM captcha_benutzt WHERE challenge=?', (c['salz'],)).fetchone()[0]
            db.close()
            self.assertEqual(n, 0)   # Row is deleted ...
            st, j, _ = self.register(name='Max Muster', mail='max2@beispiel.test', captcha=c)
            self.assertEqual(st, 400)   # ... and the captcha is still no longer valid
            self.assertIn('abgelaufen', j['fehler'])

    def test_captcha_applies_only_to_own_ip(self):
        c = self.captcha()
        st, j, _ = self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': c},
                            kopf={'X-Real-IP': self.new_ip()})
        self.assertEqual(st, 400)
        self.assertIn('Captcha', j['fehler'])
        # same /64 network counts as the same IP (IPv6 privacy addresses change within the network)
        c6 = self.captcha(ip='2001:db8:1:2:aaaa::1')
        st, _, _ = self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': c6},
                            kopf={'X-Real-IP': '2001:db8:1:2:bbbb::2'})
        self.assertEqual(st, 200)

    def test_expired(self):
        c = self.expired_captcha(self.new_ip())
        st, j, _ = self.register(captcha=c)
        self.assertEqual(st, 400)
        self.assertIn('abgelaufen', j['fehler'])

    def test_twice(self):
        c = self.captcha()
        self.assertEqual(self.register(captcha=c)[0], 200)
        st, j, _ = self.register(name='Anna Muster', mail='anna@beispiel.test', captcha=c)
        self.assertEqual(st, 400)
        self.assertIn('Captcha', j['fehler'])
        self.assertEqual(len(self.mails), 1)

    def test_consumed_challenges_are_cleaned_up(self):
        db = self.app.db()
        db.execute('INSERT INTO captcha_benutzt VALUES(?,?)', ('a' * 24, int(time.time()) - api.CAPTCHA_BUFFER - 10))
        db.execute('INSERT INTO captcha_benutzt VALUES(?,?)', ('b' * 24, int(time.time()) - 10))   # just expired: still kept
        db.close()
        self.assertEqual(self.register()[0], 200)
        db = self.app.db()
        rest = {r[0] for r in db.execute('SELECT challenge FROM captcha_benutzt')}
        db.close()
        self.assertNotIn('a' * 24, rest)
        self.assertIn('b' * 24, rest)

    def test_key_survives_restart(self):
        c = self.captcha()
        app2 = api.App(self.db, [base.ORIGIN], base.ORIGIN, cookie_secure=False)
        self.assertEqual(app2.signature(c['salz'], c['expires'], c['ausgestellt'], c['challenge'], api.ip_key(c['_ip'])), c['signatur'])
        self.assertEqual(len(app2.key), 32)


class TestRegistration(MailBase):
    def test_mail_content_and_style(self):
        self.register()
        m = self.mails[0]
        self.assertEqual(m['To'], 'max@beispiel.test')
        self.assertEqual(m['From'], 'noreply@opendarts.eu')
        self.assertTrue(m.is_multipart())
        text_ = m.get_body(preferencelist=('plain',)).get_content()
        html_ = m.get_body(preferencelist=('html',)).get_content()
        code = self.last_code()
        self.assertRegex(code, r'^\d{6}$')
        self.assertIn('15 Minuten', text_)
        self.assertIn('Nicht angefordert? Ignoriere diese Mail.', text_)
        self.assertIn('Nicht angefordert? Ignoriere diese Mail.', html_)
        self.assertIn(code, html_)
        for color in ('#e3242b', '#0f7a3e', '#0c0d0f', '#ffffff'):
            self.assertIn(color, html_)
        self.assertIn('https://app.opendarts.eu/assets/OpenDarts-Logo-512px.png', html_)
        self.assertNotIn('<style', html_)
        self.assertNotIn('<script', html_)
        images = re.findall(r'<img[^>]+src="([^"]+)"', html_)
        self.assertEqual(images, ['https://app.opendarts.eu/assets/OpenDarts-Logo-512px.png'])
        self.assertEqual(re.findall(r'(?:src|href)="(https?://[^"]+)"', html_), images)

    def test_mail_names_only_opendarts(self):
        for purpose in api.MAIL_TEXTS:
            subject, text_, html_ = api.mail_content(purpose, 'Max', None if purpose == 'vorhanden' else '123456', 'https://app.opendarts.eu')
            self.assertTrue(subject.endswith('· OpenDarts'), subject)
            self.assertIn('alt="OpenDarts"', html_)
            self.assertIn('OPENDARTS</td>', html_)
            self.assertTrue(text_.rstrip().endswith('OpenDarts'))
        self.assertIn('Willkommen bei OpenDarts.', api.mail_content('registrierung', 'Max', '123456', 'https://x.test')[1])

    def test_html_in_name_is_masked(self):
        self.register(name='Max <b>Muster</b>')   # account name invalid → 400, no mail
        self.assertEqual(self.mails, [])
        _, _, html_ = api.mail_content('passwort', '<script>x</script>', '123456', 'https://app.opendarts.eu')
        self.assertNotIn('<script>', html_)
        self.assertIn('&lt;script&gt;', html_)

    def test_expiry_with_code(self):
        st, j, _ = self.register(name='  Max   Muster ', mail='  Max@Beispiel.TEST ')
        self.assertEqual(st, 200)
        code = self.last_code()
        st, j, sc = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'MAX@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 200, j)
        self.assertEqual((j['konto'], j['anzeigename'], j['rolle']), ('max.muster', 'Max Muster', 'spieler'))
        self.assertIn('HttpOnly', sc)
        # Session applies, sign-in with account name and display name works
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.token_aus(sc))[1]['konto'], 'max.muster')
        self.assertEqual(self.req('POST', '/api/login', {'name': 'Max Muster', 'passwort': PW})[0], 200)
        db = self.app.db()
        k = db.execute('SELECT mail, rolle, aktiv FROM konten WHERE name=?', ('max.muster',)).fetchone()
        db.close()
        self.assertEqual((k['mail'], k['rolle'], k['aktiv']), ('max@beispiel.test', 'spieler', 1))

    def test_new_account_is_never_admin(self):
        self.register()
        self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': self.last_code(), 'name': 'Max Muster', 'passwort': PW})
        tok = self.token_aus(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': PW})[2])
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[1]['admin'], False)
        self.assertEqual(self.req('GET', '/api/verwaltung/zahlen', None, tok)[0], 403)

    def test_before_the_code_there_is_no_account(self):
        self.register()
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten').fetchone()[0], 0)
        db.close()
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': PW})[0], 401)

    def test_code_only_as_hash_stored(self):
        self.register()
        code = self.last_code()
        db = self.app.db()
        z = db.execute('SELECT * FROM mailcodes').fetchone()
        everything = json.dumps(tuple(z)) + json.dumps([tuple(r) for r in db.execute('SELECT * FROM konten')])
        db.close()
        self.assertEqual(len(z['code_hash']), 64)
        self.assertNotIn(code, everything)
        # register() sends a password like a cached page does: it is ignored, neither it nor a hash of it is stored
        self.assertNotIn(PW, everything)
        self.assertNotIn('scrypt', everything)
        self.assertEqual(set(json.loads(z['daten'])), {'name', 'anzeigename', 'sprache'})

    def test_code_only_once(self):
        self.register()
        code = self.last_code()
        b = {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW}
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', b)[0], 200)
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', b)[0], 400)

    def test_five_wrong_codes_lock_the_code(self):
        self.register()
        correct = self.last_code()
        wrong = '000000' if correct != '000000' else '000001'
        for i in range(api.CODE_ATTEMPTS):
            st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': wrong, 'name': 'Max Muster', 'passwort': PW})
            self.assertEqual(st, 400, i)
        # the correct code no longer counts now
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': correct, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 429)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten').fetchone()[0], 0)
        # The row stays as a block until expiry (otherwise requesting again would reset the attempts)
        self.assertEqual(db.execute('SELECT versuche FROM mailcodes').fetchone()[0], api.CODE_ATTEMPTS)
        db.close()

    def test_requesting_again_does_not_reset_attempts(self):
        # INSERT OR REPLACE would replace the row and set versuche to 0 (endless guessing)
        self.register()
        first = self.last_code()
        wrong = '000000' if first != '000000' else '000001'
        for _ in range(2):
            self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': wrong, 'name': 'Max Muster', 'passwort': PW})
        # Within 60 s: no new code, no new mail, same answer, attempts stay
        self.assertEqual(self.register()[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)
        # After 60 s: new code, but the attempts stay cumulated
        self.old_code()
        self.register()
        self.assertEqual(len(self.mails), 2)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT versuche FROM mailcodes').fetchone()[0], 2)
        db.close()
        new = self.last_code()
        wrong = '000000' if new != '000000' else '000001'
        for i in range(api.CODE_ATTEMPTS_TOTAL - 2):   # from several networks: one network alone cannot end the code
            self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': wrong, 'name': 'Max Muster', 'passwort': PW},
                     kopf={'X-Real-IP': f'203.0.{i // api.CODE_ATTEMPTS}.1'})
        # Blocked: requesting again brings no code either until the code expires
        self.old_code()
        self.register()
        self.assertEqual(len(self.mails), 2)
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': new, 'name': 'Max Muster', 'passwort': PW})[0], 400)

    def test_four_wrong_then_correct(self):
        self.register()
        correct = self.last_code()
        wrong = '000000' if correct != '000000' else '000001'
        for _ in range(api.CODE_ATTEMPTS - 1):
            self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': wrong, 'name': 'Max Muster', 'passwort': PW})[0], 400)
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': correct, 'name': 'Max Muster', 'passwort': PW})[0], 200)

    def test_expired_code(self):
        self.register()
        code = self.last_code()
        db = self.app.db()
        db.execute('UPDATE mailcodes SET laeuft_ab=?', (api.jetzt() - 1,))
        db.close()
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 400)
        self.assertIn('abgelaufen', j['fehler'])

    def test_code_valid_15_minutes(self):
        self.assertEqual(api.CODE_VALIDITY, 15 * 60 * 1000)
        self.register()
        db = self.app.db()
        rest = db.execute('SELECT laeuft_ab FROM mailcodes').fetchone()[0] - api.jetzt()
        db.close()
        self.assertTrue(14 * 60 * 1000 < rest <= 15 * 60 * 1000, rest)

    def test_new_code_replaces_old(self):
        self.register()
        old = self.last_code()
        self.old_code()
        self.register()
        new = self.last_code()
        if old != new:
            self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': old, 'name': 'Max Muster', 'passwort': PW})[0], 400)
            self.old_code()
            self.register()
            new = self.last_code()
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': new, 'name': 'Max Muster', 'passwort': PW})[0], 200)

    def test_code_wrong_format(self):
        self.register()
        for code in ('12345', '1234567', 'abcdef', '12345\n', None, 123456, ' 123456'):
            self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW})[0], 400, code)

    def test_code_for_other_mail_does_not_fit(self):
        self.register()
        code = self.last_code()
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'anna@beispiel.test', 'code': code, 'passwort': PW})[0], 400)

    def test_registration_code_does_not_fit_password_reset(self):
        self.register()
        code = self.last_code()
        st, _, _ = self.req('POST', '/api/passwort-neu', {'mail': 'max@beispiel.test', 'code': code, 'passwort': 'neues-passwort-1'})
        self.assertEqual(st, 400)

    def test_name_taken_clear_message(self):
        self.konto('max.muster', 'spieler', anzeige='Max Muster')
        st, j, _ = self.register()
        self.assertEqual(st, 409)
        self.assertIn('ergänze deinen Namen', j['fehler'])   # a namesake has no account to sign in to
        self.assertEqual(self.mails, [])

    def test_mail_taken_neutral(self):
        self.account_with_mail('lena', 'max@beispiel.test')
        st, j, _ = self.register(name='Max Muster', mail='MAX@beispiel.test')
        st2, j2, _ = self.register(name='Anna Neu', mail='anna@beispiel.test')
        self.assertEqual((st, j), (st2, j2))   # same answer as on success
        self.assertEqual([m['To'] for m in self.mails], ['max@beispiel.test', 'anna@beispiel.test'])
        hint = self.mails[0]
        self.assertIn('schon ein Konto', hint['Subject'])
        self.assertNotRegex(hint.get_body(preferencelist=('plain',)).get_content(), r'\b\d{6}\b')   # no code for strangers
        self.assertRegex(self.code_from(self.mails[1]), r'^\d{6}$')
        db = self.app.db()
        self.assertEqual(db.execute("SELECT COUNT(*) FROM mailcodes WHERE mail='max@beispiel.test'").fetchone()[0], 0)
        db.close()

    def test_mail_taken_writes_like_new_mail(self):
        # same write access, so the response time does not differ
        self.account_with_mail('lena', 'max@beispiel.test')
        with mock.patch.object(api.App, 'write_dummy', autospec=True, side_effect=api.App.write_dummy) as dummy:
            self.register(name='Max Muster', mail='max@beispiel.test')
        self.assertEqual(dummy.call_count, 1)

    def test_mail_unique_also_after_code(self):
        self.register()
        c1 = self.last_code()
        self.register(name='Anna Neu')
        c2 = self.last_code()
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': c2, 'name': 'Anna Neu', 'passwort': PW})[0], 200)
        # same mail, other name, second open code (replaces the first): no second account with the mail
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': c1, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 400)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten WHERE mail=?', ('max@beispiel.test',)).fetchone()[0], 1)
        db.close()

    def test_name_taken_meanwhile(self):
        self.register()
        code = self.last_code()
        self.konto('max.muster', 'spieler', anzeige='Max Muster')
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 409)

    def test_name_with_umlauts_accents_or_apostrophe_registers_and_signs_in_as_typed(self):
        # (typed at registration, account name, another spelling that has to work as well)
        cases = [('Jörg Müller', 'joerg.mueller', 'joerg mueller'), ('René Groß', 'rene.gross', 'RENÉ GROSS'),
                 ("Sean O'Brien", 'sean.obrien', 'sean o’brien'), ('Łukasz Åberg', 'lukasz.aberg', 'lukasz.aberg'),
                 ('Jo\u0308rn Weiß', 'joern.weiss', 'Jörn Weiß')]   # the first one with a separate combining mark
        for i, (typed, account, other) in enumerate(cases):
            with self.subTest(typed):
                mail = f'person{i}@beispiel.test'
                self.assertEqual(self.register(name=typed, mail=mail)[0], 200)
                st, j, _ = self.req('POST', '/api/registrieren/bestaetigen',
                                    {'mail': mail, 'code': self.last_code(), 'name': typed, 'passwort': PW})
                self.assertEqual((st, j.get('konto'), j.get('anzeigename')), (200, account, unicodedata.normalize('NFC', typed)), j)
                for name in (typed, account, other, mail.upper()):
                    self.assertEqual(self.req('POST', '/api/login', {'name': name, 'passwort': PW})[0], 200, name)

    def test_umlaut_and_its_spelling_are_the_same_account(self):
        self.konto('joerg.mueller', 'spieler', anzeige='Joerg Mueller')
        self.register(name='Jörg Müller')
        self.assertEqual([m['To'] for m in self.mails if re.search(r'\b\d{6}\b', m.get_body(preferencelist=('plain',)).get_content())], [])

    def test_check_inputs(self):
        faelle = [
            {'name': 'Max'},                      # only one word
            {'name': 'Иван Петров'},              # no Latin letters: no account name
            {'name': 'Ádmin Muster'},             # an accent does not hide a reserved word
            {'name': 'ad´min Muster'},            # nor does a letter that only the account name drops or replaces
            {'name': 'aðmin Muster'},
            {'name': 'Max <b> Muster'},
            {'name': 'x' * 41 + ' y'},
            {'name': 5},
            {'mail': 'keine-mail'},
            {'mail': 'a@b'},
            {'mail': 'max@beispiel.test\r\nBcc: x@y.test'},
            {'mail': 'max@bei spiel.test'},
            {'mail': 'mäx@beispiel.test'},
            {'mail': ['max@beispiel.test']},
        ]
        for f in faelle:
            ok = {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': self.captcha()}
            ok.update(f)
            st, j, _ = self.req('POST', '/api/registrieren', ok, kopf=self.with_ip(ok['captcha'], {}))   # the captcha applies to its own IP only
            self.assertEqual(st, 400, f)
            self.assertNotIn('Captcha', j['fehler'], f)   # refused for the input itself
        self.assertEqual(self.mails, [])

    def test_body_not_object(self):
        self.assertEqual(self.req('POST', '/api/registrieren', roh=b'[1]')[0], 400)
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', roh=b'"x"')[0], 400)
        self.assertEqual(self.req('POST', '/api/passwort-vergessen', roh=b'null')[0], 400)
        self.assertEqual(self.req('POST', '/api/passwort-neu', roh=b'3')[0], 400)

    def test_csrf_applies_here_too(self):
        for path in ('/api/registrieren', '/api/registrieren/bestaetigen', '/api/passwort-vergessen', '/api/passwort-neu'):
            self.assertEqual(self.req('POST', path, {}, origin='https://boese.example')[0], 403, path)
            self.assertEqual(self.req('POST', path, {}, origin=None)[0], 403, path)
            self.assertIn(self.req('POST', path, roh=b'x=1', typ='text/plain')[0], (400, 403, 415), path)
        self.assertEqual(self.mails, [])

    def test_wrong_method(self):
        tok = self.konto('tom', 'admin', anzeige='Tom')   # as with all paths: 405 exists only with a session
        self.assertEqual(self.req('GET', '/api/registrieren', cookie=tok)[0], 405)
        self.assertEqual(self.req('POST', '/api/captcha', {}, cookie=tok)[0], 405)
        self.assertEqual(self.req('GET', '/api/passwort-neu', cookie=tok)[0], 405)

    def test_mail_with_line_break_at_end_is_cleaned(self):
        self.assertEqual(self.register(mail='max@beispiel.test\n')[0], 200)
        self.assertEqual(self.mails[0]['To'], 'max@beispiel.test')


class TestSmtp(MailBase):
    def test_not_configured_503(self):
        for n in ENV:
            with mock.patch.dict(os.environ, {}, clear=False):
                os.environ.pop(n)
                (st, j, _), err = self.error_output(self.register)
            self.assertEqual(st, 503, n)
            self.assertEqual(j['fehler'], 'Mailversand nicht eingerichtet.')
            self.assertIn(n, err)
            for value in ENV.values():
                self.assertNotIn(value, err)
                self.assertNotIn(value, json.dumps(j))
        self.assertEqual(self.mails, [])

    def test_not_configured_also_on_password_forgot(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop('DARTS_SMTP_HOST')
            (st, j, _), err = self.error_output(lambda: self.forgot('irgendwer'))
        self.assertEqual(st, 503)
        self.assertIn('DARTS_SMTP_HOST', err)

    def test_port_invalid(self):
        with mock.patch.dict(os.environ, {'DARTS_SMTP_PORT': 'abc'}):
            (st, _, _), err = self.error_output(self.register)
        self.assertEqual(st, 503)
        self.assertIn('DARTS_SMTP_PORT', err)
        self.assertNotIn('abc', err)

    def test_port_465_ssl_with_certificate_check(self):
        self.register()
        self.smtplib.SMTP_SSL.assert_called_once()
        a, kw = self.smtplib.SMTP_SSL.call_args
        self.assertEqual(a, ('smtp.beispiel.test', 465))
        self.assertEqual(kw['timeout'], api.SMTP_TIMEOUT)
        self.assertTrue(kw['context'].check_hostname)
        self.assertEqual(kw['context'].verify_mode, api.ssl.CERT_REQUIRED)
        self.smtplib.SMTP.assert_not_called()
        self.smtp.starttls.assert_not_called()
        self.smtp.login.assert_called_once_with('nutzer-test', 'passwort-test-nur-fuer-tests')
        self.smtp.quit.assert_called_once()

    def test_other_port_starttls(self):
        with mock.patch.dict(os.environ, {'DARTS_SMTP_PORT': '587'}):
            self.register()
        self.smtplib.SMTP.assert_called_once()
        a, kw = self.smtplib.SMTP.call_args
        self.assertEqual(a, ('smtp.beispiel.test', 587))
        self.assertEqual(kw['timeout'], api.SMTP_TIMEOUT)
        self.smtplib.SMTP_SSL.assert_not_called()
        ctx = self.smtp.starttls.call_args.kwargs['context']
        self.assertTrue(ctx.check_hostname)
        self.assertEqual(ctx.verify_mode, api.ssl.CERT_REQUIRED)
        self.assertLess(self.smtp.method_calls.index(mock.call.starttls(context=ctx)),
                        [c[0] for c in self.smtp.method_calls].index('login'))

    def test_sender_from_environment(self):
        with mock.patch.dict(os.environ, {'DARTS_SMTP_FROM': 'training@beispiel.test'}):
            self.register()
        self.assertEqual(self.mails[0]['From'], 'training@beispiel.test')

    def test_sender_error_leaks_nothing(self):
        self.smtp.login.side_effect = Exception('Anmeldung mit nutzer-test und passwort-test-nur-fuer-tests abgelehnt')
        (st, j, _), err = self.error_output(self.register)
        self.assertEqual((st, j), (200, {'ok': True}))   # Answer stays neutral
        for value in list(ENV.values()) + ['max@beispiel.test']:
            self.assertNotIn(value, err)

    def test_successful_dispatch_occupies_purpose_without_address(self):
        (st, _, _), err = self.error_output(self.register)
        self.assertEqual(st, 200)
        self.assertIn('Mail gesendet zweck=registrierung', err)
        self.assertNotIn('max@beispiel.test', err)

    def test_failed_dispatch_reports_not_sent(self):
        self.smtp.send_message.side_effect = OSError('Verbindung weg')
        _, err = self.error_output(self.register)
        self.assertIn('Mailversand fehlgeschlagen: OSError', err)
        self.assertNotIn('Mail gesendet', err)

    def test_background_send(self):
        # In operation (mail_sync off) a background thread sends: the answer does not wait for SMTP
        self.app.mail_sync = False
        done = api.threading.Event()
        self.smtp.send_message.side_effect = lambda m: (self.mails.append(m), done.set())
        self.assertEqual(self.register()[0], 200)
        self.assertTrue(done.wait(5))
        self.assertEqual(len(self.mails), 1)


class TestPasswordForgot(MailBase):
    def test_neutral_on_known_and_unknown(self):
        self.account_with_mail()
        responses = [self.forgot(k)[:2] for k in ('lena', 'Lena Muster', 'lena@beispiel.test', 'LENA@Beispiel.test',
                                                     'gibt.es.nicht', 'nobody@beispiel.test')]
        self.assertEqual(len(set(json.dumps(a) for a in responses)), 1, responses)
        self.assertEqual(responses[0], (200, {'ok': True}))
        # 'Anna Muster' is only the display name, the account name is 'anna': this identifier finds no account
        self.assertEqual([m['To'] for m in self.mails], ['lena@beispiel.test'])   # further requests within 60 s: same answer, no new mail

    def test_response_time_same_written(self):
        # An unknown identifier or throttled code write to the DB just like a real code
        self.account_with_mail()
        with mock.patch.object(api.App, 'write_dummy', autospec=True, side_effect=api.App.write_dummy) as dummy:
            with self.write_accesses() as sql:
                self.forgot('gibt.es.nicht')
            self.assertEqual(dummy.call_count, 1)
            self.assertEqual(len(sql), 1, sql)   # unknown: exactly one write access (the dummy)
            with self.write_accesses() as sql:
                self.forgot('lena')
            self.assertEqual(dummy.call_count, 1)   # real code: real write access, no dummy
            self.assertEqual(len(sql), 1, sql)
            with self.write_accesses() as sql:
                self.forgot('lena')
            self.assertEqual(dummy.call_count, 1)   # too early: real write access (data updated), no dummy
            self.assertEqual(len(sql), 1, sql)
        # Checking only the count via the dummy would leave open whether the dummy really writes: the trace sees the statement itself.
        db = self.app.db()
        before = db.total_changes
        self.app.write_dummy(db)
        self.assertEqual(db.total_changes - before, 1)
        db.close()

    def test_reset_finds_the_account_by_its_name_with_umlauts(self):
        self.account_with_mail(name='joerg.mueller', mail='jm@beispiel.test', anzeige='Jörg Müller')
        self.forgot('Jörg Müller')
        self.assertEqual([m['To'] for m in self.mails], ['jm@beispiel.test'])

    def test_reset_lifts_the_lock_of_name_and_address(self):
        self.account_with_mail()
        for name in ('lena', 'lena@beispiel.test'):
            for _ in range(api.LOCK_ATTEMPTS):
                self.req('POST', '/api/login', {'name': name, 'passwort': 'falsches-passwort-1'}, kopf=base.FIXED_IP)
            self.assertEqual(self.req('POST', '/api/login', {'name': name, 'passwort': 'altes-passwort-1'}, kopf=base.FIXED_IP)[0], 429, name)
        self.forgot('lena')
        self.assertEqual(self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': self.last_code(), 'passwort': PW},
                                  kopf=base.FIXED_IP)[0], 200)
        for name in ('lena', 'lena@beispiel.test'):
            self.assertEqual(self.req('POST', '/api/login', {'name': name, 'passwort': PW}, kopf=base.FIXED_IP)[0], 200, name)

    def test_reset_does_not_lift_the_address_lock_of_a_stranger(self):
        self.account_with_mail()
        for _ in range(api.LOCK_ATTEMPTS):
            self.req('POST', '/api/login', {'name': 'lena@beispiel.test', 'passwort': 'falsches-passwort-1'}, kopf=base.FIXED_IP)
        self.forgot('lena')
        owner = {'X-Real-IP': '198.18.7.7'}
        self.assertEqual(self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': self.last_code(), 'passwort': PW}, kopf=owner)[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena@beispiel.test', 'passwort': 'falsches-passwort-1'}, kopf=base.FIXED_IP)[0], 429)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena@beispiel.test', 'passwort': PW}, kopf=owner)[0], 200)

    def test_only_account_names_are_stored_readable_in_the_failed_attempts(self):
        for typed in ('Jörg Müller', 'nobody\uff20beispiel.test', 'x' * 254):
            self.assertEqual(self.req('POST', '/api/login', {'name': typed, 'passwort': 'falsches-passwort-1'})[0], 401, typed)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'x' * 255, 'passwort': 'falsches-passwort-1'})[0], 400)
        db = self.app.db()
        names = [r['name'] for r in db.execute('SELECT name FROM fehlversuche')]
        db.close()
        self.assertEqual(len(names), 3)
        self.assertIn('joerg.mueller', names)
        self.assertEqual(sorted(len(n) for n in names), [13, 64, 64])

    def test_sign_in_by_address_does_not_tell_whether_the_address_is_known(self):
        self.account_with_mail()
        answers = {}
        for mail in ('lena@beispiel.test', 'nobody@beispiel.test'):
            answers[mail] = [self.req('POST', '/api/login', {'name': mail, 'passwort': 'falsches-passwort-1'}, kopf=base.FIXED_IP)[:2]
                             for _ in range(api.LOCK_ATTEMPTS + 1)]
        self.assertEqual(*answers.values())
        self.assertEqual([st for st, _ in answers['lena@beispiel.test']], [401] * api.LOCK_ATTEMPTS + [429])
        # Neither does the lock of the account name change with it: that would link name and address
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'}, kopf=base.FIXED_IP)[0], 200)
        db = self.app.db()
        self.assertEqual([r['name'] for r in db.execute('SELECT name FROM fehlversuche') if '@' in r['name']], [])   # no address in the table
        db.close()

    def test_inactive_account_cannot_sign_in_by_address(self):
        self.account_with_mail()
        db = self.app.db()
        db.execute("UPDATE konten SET aktiv=0 WHERE name='lena'")
        db.close()
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena@beispiel.test', 'passwort': 'altes-passwort-1'})[0], 401)

    def test_account_without_mail_gets_nothing(self):
        self.konto('tom', 'admin', anzeige='Tom')
        self.assertEqual(self.forgot('tom')[:2], (200, {'ok': True}))
        self.assertEqual(self.mails, [])

    def test_inactive_account_gets_nothing(self):
        self.account_with_mail()
        db = self.app.db()
        db.execute("UPDATE konten SET aktiv=0 WHERE name='lena'")
        db.close()
        self.assertEqual(self.forgot('lena')[:2], (200, {'ok': True}))
        self.assertEqual(self.mails, [])

    def test_captcha_required(self):
        self.account_with_mail()
        st, j, _ = self.req('POST', '/api/passwort-vergessen', {'kennung': 'lena'})
        self.assertEqual(st, 400)
        self.assertEqual(self.mails, [])

    def test_check_identifier(self):
        for k in (None, '', '   ', 5, 'x' * 300, 'a@b', 'lena@beispiel.test\r\nBcc: x@y.test'):
            self.assertEqual(self.forgot(k)[0], 400, k)
        self.assertEqual(self.mails, [])

    def test_expiry_ends_all_sessions(self):
        old = self.account_with_mail()
        second = self.token_aus(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'})[2])
        self.assertEqual(self.req('GET', '/api/ich', cookie=old)[0], 200)
        self.assertEqual(self.req('GET', '/api/ich', cookie=second)[0], 200)
        self.forgot('lena@beispiel.test')
        code = self.last_code()
        st, j, sc = self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': code, 'passwort': 'neues-passwort-2'})
        self.assertEqual((st, j['ok']), (200, True), j)
        self.assertNotIn('darts_sitzung', sc)   # no new session: sign in first (only the known-device cookie)
        self.assertEqual(self.req('GET', '/api/ich', cookie=old)[0], 401)
        self.assertEqual(self.req('GET', '/api/ich', cookie=second)[0], 401)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'})[0], 401)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'})[0], 200)

    def test_code_only_once(self):
        self.account_with_mail()
        self.forgot('lena')
        b = {'mail': 'lena@beispiel.test', 'code': self.last_code(), 'passwort': 'neues-passwort-2'}
        self.assertEqual(self.req('POST', '/api/passwort-neu', b)[0], 200)
        self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, passwort='noch-ein-passwort-3'))[0], 400)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'})[0], 200)

    def test_five_wrong_codes(self):
        self.account_with_mail()
        self.forgot('lena')
        correct = self.last_code()
        wrong = '000000' if correct != '000000' else '000001'
        b = {'mail': 'lena@beispiel.test', 'passwort': 'neues-passwort-2'}
        for _ in range(api.CODE_ATTEMPTS):
            self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=wrong))[0], 400)
        self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=correct))[0], 429)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'})[0], 200)

    def test_expired_and_unknown(self):
        self.account_with_mail()
        self.forgot('lena')
        code = self.last_code()
        db = self.app.db()
        db.execute('UPDATE mailcodes SET laeuft_ab=?', (api.jetzt() - 1,))
        db.close()
        b = {'mail': 'lena@beispiel.test', 'code': code, 'passwort': 'neues-passwort-2'}
        r1 = self.req('POST', '/api/passwort-neu', b)
        r2 = self.req('POST', '/api/passwort-neu', dict(b, mail='gibt.es@nicht.test'))
        self.assertEqual((r1[0], r2[0]), (400, 400))
        self.assertEqual(r1[1], r2[1])   # same message: no hint whether a code existed

    def test_wrong_code_computes_no_scrypt(self):
        # Whoever has no valid code must not trigger a scrypt computation (memory, CPU)
        self.account_with_mail()
        self.forgot('lena')
        correct = self.last_code()
        wrong = '000000' if correct != '000000' else '000001'
        b = {'mail': 'lena@beispiel.test', 'passwort': 'neues-passwort-2'}
        with mock.patch.object(api, 'scrypt_compute', wraps=api.scrypt_compute) as compute:
            self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=wrong))[0], 400)
            self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=wrong, mail='gibt.es@nicht.test'))[0], 400)
            self.assertEqual(compute.call_count, 0)
            self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=correct))[0], 200)
            self.assertEqual(compute.call_count, 1)

    def test_login_keeps_scrypt_room(self):
        # Registration and reset never occupy all scrypt slots; login keeps its own
        self.account_with_mail()
        slot = api._SCRYPT_SLOTS_NO_LOGIN
        occupied = 0
        while slot.acquire(blocking=False):
            occupied += 1
        try:
            with mock.patch.object(api, 'SCRYPT_WAIT', 0.2):
                with self.assertRaises(api.Fehler) as f:
                    api.hash_password('irgendwas-langes-1', without_login=True)
                self.assertEqual(f.exception.status, 429)
                self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'})[0], 200)
        finally:
            for _ in range(occupied):
                slot.release()

    def test_check_new_password(self):
        self.account_with_mail()
        self.forgot('lena')
        code = self.last_code()
        for pw in ('kurz', None, 'x' * 201):
            self.assertEqual(self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': code, 'passwort': pw})[0], 400)
        # Code stays valid because the password is checked before the code
        self.assertEqual(self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': code, 'passwort': 'neues-passwort-2'})[0], 200)

    def test_lifts_failed_attempt_lockout(self):
        self.account_with_mail()
        for _ in range(api.LOCK_ATTEMPTS):
            self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch-falsch'}, kopf=base.FIXED_IP)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'}, kopf=base.FIXED_IP)[0], 429)
        self.forgot('lena')
        self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': self.last_code(), 'passwort': 'neues-passwort-2'})
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'}, kopf=base.FIXED_IP)[0], 200)


class TestLimits(MailBase):
    def test_constants(self):
        # Limits are constants at the top (and in api/LIESMICH.md)
        self.assertEqual((api.REGISTRIERUNG_IP_MAX, api.VERGESSEN_IP_MAX, api.MAIL_JE_ADRESSE_MAX, api.MAIL_WINDOW), (20, 10, 3, 3600))
        self.assertEqual((api.MAIL_GLOBAL_REGISTRIERUNG_MAX, api.MAIL_GLOBAL_RESET_MAX), (150, 150))   # both only SMTP cap instead of spam budget
        self.assertEqual((api.CODE_CHECK_IP_MAX, api.CODE_CHECK_WINDOW, api.CAPTCHA_IP_MAX), (20, 900, 60))

    def test_per_mail(self):
        for i in range(api.MAIL_JE_ADRESSE_MAX):   # one network: the address counters apply per (address, network)
            self.assertEqual(self.register(mail='max@beispiel.test', **base.FIXED_IP)[0], 200, i)
            self.old_code()   # otherwise the block on re-issuing (60 s) keeps follow-up requests without mail
        # Limit per address: silently the same answer as on success, but no mail (no 429, no oracle)
        self.assertEqual(self.register(mail='max@beispiel.test', **base.FIXED_IP)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)
        # another address is not affected
        self.assertEqual(self.register(name='Anna Neu', mail='anna@beispiel.test')[0], 200)
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX + 1)

    def test_per_mail_counts_also_on_taken_mail(self):
        # Otherwise one could read off at the limit whether the address already has an account
        self.account_with_mail('lena', 'lena@beispiel.test')
        codes = [self.register(name=f'Neu Person{i}', mail='lena@beispiel.test', **base.FIXED_IP)[0] for i in range(api.MAIL_JE_ADRESSE_MAX + 1)]
        self.assertEqual(codes, [200] * (api.MAIL_JE_ADRESSE_MAX + 1))   # at the limit silently 200, like with a free address
        # Instead of a code only the notice goes to the owner, and that only within the limit (one network, per (address, network))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)

    def test_limit_branch_leaves_the_open_code_as_it_is(self):
        # At the mail limit: no new code and no mail, one dummy write, and the open code stays usable
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 1):
            self.assertEqual(self.register(**base.FIXED_IP)[0], 200)   # the limit counts per address and network
            code = self.last_code()
            db = self.app.db()
            before = tuple(db.execute('SELECT * FROM mailcodes').fetchone())
            db.close()
            with mock.patch.object(api.App, 'write_dummy', autospec=True, side_effect=api.App.write_dummy) as dummy:
                with self.write_accesses() as sql:
                    self.assertEqual(self.register(pw='zweites-passwort-2', **base.FIXED_IP)[:2], (200, {'ok': True}))
            self.assertEqual((dummy.call_count, len(sql)), (1, 1), sql)
        self.assertEqual(len(self.mails), 1)   # no second mail
        db = self.app.db()
        self.assertEqual(tuple(db.execute('SELECT * FROM mailcodes').fetchone()), before)
        db.close()
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': code, 'passwort': PW})[0], 200)

    def test_limit_branch_without_open_code_writes_only_the_dummy(self):
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 0):   # Limit reached from the start, no code exists
            with mock.patch.object(api.App, 'write_dummy', autospec=True, side_effect=api.App.write_dummy) as dummy:
                with self.write_accesses() as sql:
                    self.assertEqual(self.register()[:2], (200, {'ok': True}))
            self.assertEqual((dummy.call_count, len(sql)), (1, 1), sql)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM mailcodes').fetchone()[0], 0)
        db.close()
        self.assertEqual(self.mails, [])

    def test_limit_branch_other_name_leaves_data_unchanged(self):
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 1):
            self.register(**base.FIXED_IP)
            db = self.app.db()
            before = db.execute('SELECT * FROM mailcodes').fetchone()
            db.close()
            with mock.patch.object(api.App, 'write_dummy', autospec=True, side_effect=api.App.write_dummy) as dummy:
                with self.write_accesses() as sql:
                    self.register(name='Anna Neu', pw='noch-ein-passwort-3', **base.FIXED_IP)
                self.assertEqual((dummy.call_count, len(sql)), (1, 1), sql)
        db = self.app.db()
        self.assertEqual(tuple(db.execute('SELECT * FROM mailcodes').fetchone()), tuple(before))
        db.close()
        self.assertEqual(len(self.mails), 1)

    def test_per_ip_registration(self):   # the (smaller) group budget is checked by TestGroupBudget; here only the limit per IP applies
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 100), mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 1000):
            for i in range(api.REGISTRIERUNG_IP_MAX):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@beispiel.test', **base.FIXED_IP)[0], 200, i)
            st, j, _ = self.register(name='Neu Letzter', mail='x@beispiel.test', **base.FIXED_IP)
            self.assertEqual(st, 429)
            self.assertEqual(self.register(name='Neu Anderer', mail='y@beispiel.test', **{'X-Real-IP': '198.18.8.8'})[0], 200)

    def test_per_ip_password_forgot(self):
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 100), mock.patch.object(api, 'MAIL_GRUPPE_RESET_MAX', 1000):
            for i in range(api.VERGESSEN_IP_MAX):
                self.assertEqual(self.forgot(f'name{i}', **base.FIXED_IP)[0], 200, i)
            self.assertEqual(self.forgot('name99', **base.FIXED_IP)[0], 429)

    def test_per_mail_password_forgot(self):
        self.account_with_mail()
        res = [self.forgot('lena@beispiel.test')[0] for _ in range(api.MAIL_JE_ADRESSE_MAX + 1)]
        self.assertEqual(res, [200] * (api.MAIL_JE_ADRESSE_MAX + 1))
        self.assertEqual(len(self.mails), 1)   # 60-s rule: only the first mail; the limit itself is without an oracle
        # An unknown address behaves the same
        res = [self.forgot('keiner@beispiel.test')[0] for _ in range(api.MAIL_JE_ADRESSE_MAX + 1)]
        self.assertEqual(res, [200] * (api.MAIL_JE_ADRESSE_MAX + 1))

    def test_global_separate_for_registration_and_reset(self):
        # a registration flood must not block the password reset (and vice versa)
        self.account_with_mail()
        self.account_with_mail('anna', 'anna@beispiel.test', anzeige='Anna Muster')
        with mock.patch.object(api, 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 4), mock.patch.object(api, 'MAIL_GLOBAL_RESET_MAX', 2):
            for i in range(4):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@beispiel.test')[0], 200, i)
            st, j, _ = self.register(name='Neu Fuenf', mail='p5@beispiel.test')
            self.assertEqual(st, 503)
            self.assertEqual(len(self.mails), 4)
            self.assertEqual(self.forgot('lena')[0], 200)   # Reset keeps working
            self.assertEqual(len(self.mails), 5)
            self.old_code('passwort')
            self.assertEqual(self.forgot('anna@beispiel.test')[0], 200)   # second sent reset mail
            self.assertEqual(len(self.mails), 6)
            self.assertEqual(self.forgot('lena')[0], 503)   # SMTP cap (counts only sent mails) exhausted, honest 503 for all
            self.assertEqual(self.register(name='Neu Sechs', mail='p6@beispiel.test')[0], 503)

    def test_mail_normalized_for_counting(self):
        # max+a@… and MAX+b@… count as the same address
        codes = [self.register(name=f'Neu Person{i}', mail=m, **base.FIXED_IP)[0]   # one network: the address counters apply per (address, network)
                 for i, m in enumerate(('max+a@beispiel.test', 'MAX+b@beispiel.test', 'max@beispiel.test', 'max+c@beispiel.test'))]
        self.assertEqual(codes, [200, 200, 200, 200])   # Address limit answers silently the same ...
        self.assertEqual(len(self.mails), 3)             # ... but the fourth mail does not go out
        self.assertEqual(api.mail_count_key('Max+Tag@Beispiel.test'), 'max@beispiel.test')

    def test_reset_only_a_counter_per_account(self):
        # Name, mail and mail spellings lead to the same account and share one mail limit
        self.account_with_mail()
        for identifier in ('lena', 'lena@beispiel.test', 'LENA@beispiel.test', 'lena', 'lena@beispiel.test'):
            self.assertEqual(self.forgot(identifier, **base.FIXED_IP)[:2], (200, {'ok': True}))   # one network: the counters apply per (account, network)
            self.old_code()
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)   # further requests: same answer, no more mail

    def test_counter_has_upper_limit(self):
        # The memory of the counter does not grow without bound
        z = api.Counter(5)
        self.assertTrue(all(z.erlaubt(f'k{i}', 60, 3) for i in range(5)))
        self.assertFalse(z.erlaubt('neu', 60, 3))   # full: new key stays out
        self.assertEqual(len(z.data), 5)
        self.assertTrue(z.erlaubt('k0', 60, 3))   # known key keeps counting
        self.assertFalse(z.erlaubt('neu', 60, 3))
        attempts = []
        with mock.patch.object(api.Counter, 'make_room', side_effect=lambda t: attempts.append(t) or False):
            for _ in range(50):
                z.erlaubt('neu', 60, 3)
        self.assertEqual(len(attempts), 50)   # without cleanup access stays O(1); the cleanup itself is throttled
        z.cleaned_at = 0.0
        with mock.patch.object(api.time, 'monotonic', return_value=time.monotonic() + api.MAIL_WINDOW + 1):
            self.assertTrue(z.erlaubt('neu', 60, 3))   # old keys expire, then there is room again
            self.assertEqual(len(z.data), 1)

    def test_counter_full_evicts_the_oldest(self):
        # The captcha table never rejects new visitors, it evicts the longest unused key
        self.app.limits_captcha.max_keys = 3
        res = [self.req('GET', '/api/captcha')[0] for _ in range(6)]   # every request comes from a different IP
        self.assertEqual(res, [200] * 6)
        self.assertEqual(len(self.app.limits_captcha.data), 3)

    def test_code_check_per_ip(self):
        b = {'mail': 'max@beispiel.test', 'code': '000000'}   # a new address each time: the count per address is not the subject
        res = [self.req('POST', '/api/registrieren/bestaetigen', dict(b, mail=f'max{i}@beispiel.test'), kopf=base.FIXED_IP)[0]
               for i in range(api.CODE_CHECK_IP_MAX + 1)]
        self.assertEqual(res, [400] * api.CODE_CHECK_IP_MAX + [429])
        res = [self.req('POST', '/api/passwort-neu', dict(b, passwort=PW), kopf=base.FIXED_IP)[0]]
        self.assertEqual(res, [429])   # same counter for both paths

    def test_captcha_per_ip(self):
        res = [self.req('GET', '/api/captcha', kopf=base.FIXED_IP)[0] for _ in range(api.CAPTCHA_IP_MAX + 1)]
        self.assertEqual(res, [200] * api.CAPTCHA_IP_MAX + [429])


class TestRecheck(MailBase):
    """Misuse and edge cases of registration and password reset."""
    CONFIRM_URL = '/api/registrieren/bestaetigen'

    def confirm(self, code, name='Max Muster', mail='max@beispiel.test', pw=PW, **headers):
        return self.req('POST', self.CONFIRM_URL, {'mail': mail, 'code': code, 'name': name, 'passwort': pw}, kopf=headers or None)

    def attempts(self, mail='max@beispiel.test'):
        db = self.app.db()
        try:
            return db.execute('SELECT versuche FROM mailcodes WHERE mail=?', (mail,)).fetchone()[0]
        finally:
            db.close()

    def test_n1_reset_budget_counts_also_unknown_identifier(self):
        self.account_with_mail()
        # The global budget counts only sent mails; unknown identifiers use nothing
        budget = lambda: len(self.app.limits_mail.data.get('mail:global:reset', []))
        self.forgot('gibt.es.nicht', **{'X-Real-IP': self.new_ip()})
        self.assertEqual(budget(), 0)
        response_unknown = self.forgot('nobody@beispiel.test', **{'X-Real-IP': self.new_ip()})[:2]
        self.assertEqual(budget(), 0)
        response_known = self.forgot('lena', **{'X-Real-IP': self.new_ip()})[:2]
        self.assertEqual(budget(), 1)
        self.assertEqual(response_unknown, response_known)   # Answer stays the same in all cases
        with mock.patch.object(api, 'MAIL_GLOBAL_RESET_MAX', 1):   # cap full → 503, the same for known and unknown identifiers
            self.assertEqual(self.forgot('noch.einer')[0], 503)
            self.assertEqual(self.forgot('lena')[0], 503)

    def test_n2_typo_correction_gets_new_data_and_new_mail(self):
        self.register(name='Max Mustr', pw='falsches-pw-1')
        for _ in range(2):
            self.confirm('000000', name='Max Mustr')
        first = self.last_code()
        # right after (under 60 s) with corrected name and another password: new code, new mail
        self.assertEqual(self.register(name='Max Muster', pw='richtiges-pw-1')[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)
        second_one = self.last_code()
        self.assertEqual(self.attempts(), 2)   # cumulated failed attempts stay
        if first != second_one:
            self.assertEqual(self.confirm(first, name='Max Mustr')[0], 400)   # old code no longer applies
        st, j, _ = self.confirm(second_one, pw='richtiges-pw-1')
        self.assertEqual((st, j['konto']), (200, 'max.muster'), j)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'richtiges-pw-1'})[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.mustr', 'passwort': 'falsches-pw-1'})[0], 401)

    def test_n2_same_name_gets_new_code_after_60s_and_the_confirmed_password_applies(self):
        self.register(pw='erstes-passwort-1')
        self.register(pw='zweites-passwort-2')
        self.assertEqual(len(self.mails), 1)
        self.old_code()
        self.register(pw='zweites-passwort-2')
        self.assertEqual(len(self.mails), 2)
        self.assertEqual(self.confirm(self.last_code(), pw='noch-ein-passwort-3')[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'noch-ein-passwort-3'})[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'zweites-passwort-2'})[0], 401)

    def test_n2_language_of_a_request_within_60s_applies_without_new_code(self):
        self.register()
        code = self.last_code()
        self.register(**{'X-Sprache': 'en'})
        self.assertEqual(len(self.mails), 1)
        self.assertEqual(self.confirm(code)[0], 200)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT sprache FROM konten').fetchone()[0], 'en')
        db.close()

    def test_n2_unchanged_data_within_60s_stay_without_new_mail(self):
        self.register()
        self.register()
        self.assertEqual(len(self.mails), 1)

    def test_n2_changed_data_after_lockout_get_no_code(self):
        self.register()
        for i in range(api.CODE_ATTEMPTS_TOTAL):
            self.confirm('000000' if self.last_code() != '000000' else '000001', **{'X-Real-IP': f'203.0.{i // api.CODE_ATTEMPTS}.1'})
        self.register(name='Max Mustr')
        self.assertEqual(len(self.mails), 1)   # blocked stays blocked, even with new data

    def test_n2_changed_data_count_toward_mail_limit_per_address(self):
        for i in range(api.MAIL_JE_ADRESSE_MAX + 1):
            self.assertEqual(self.register(name=f'Neu Person{"abcd"[i]}', **base.FIXED_IP)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)

    def test_n2_wrong_name_on_confirmation_fails_like_wrong_code(self):
        self.register()
        code = self.last_code()
        wrong_code = self.confirm('000000' if code != '000000' else '000001', **{'X-Real-IP': '203.0.113.9'})
        for name in ('Evil Eve', None, 5, 'Max'):
            self.assertEqual(self.confirm(code, name=name)[:2], wrong_code[:2], name)
        self.assertEqual(self.attempts(), 5)   # each counts as a failed attempt
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten').fetchone()[0], 0)
        db.close()
        st, j, _ = self.confirm(code, name='  max   MUSTER ', **{'X-Real-IP': '198.51.100.9'})   # spelled as at login: same account name
        self.assertEqual((st, j['konto']), (200, 'max.muster'), j)

    def test_confirmation_without_a_name_takes_the_stored_one(self):
        self.register()
        st, j, _ = self.req('POST', self.CONFIRM_URL, {'mail': 'max@beispiel.test', 'code': self.last_code(), 'passwort': 'neues-passwort-1'})
        self.assertEqual((st, j.get('konto'), j.get('anzeigename')), (200, 'max.muster', 'Max Muster'), j)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'neues-passwort-1'})[0], 200)

    def test_a_code_stored_with_a_password_hash_takes_the_password_of_the_confirmation(self):
        # Codes that were open while the server was updated still carry the hash of the first form
        self.register()
        db = self.app.db()
        data = json.loads(db.execute('SELECT daten FROM mailcodes').fetchone()[0])
        db.execute('UPDATE mailcodes SET daten=?', (json.dumps(dict(data, passwort_hash=api.hash_password('altes-passwort-1'))),))
        db.close()
        self.assertEqual(self.confirm(self.last_code(), pw='neues-passwort-1')[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'altes-passwort-1'})[0], 401)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'neues-passwort-1'})[0], 200)

    def test_busy_server_at_hashing_keeps_the_code(self):
        self.register()
        code = self.last_code()
        slot, occupied = api._SCRYPT_SLOTS_NO_LOGIN, 0
        while slot.acquire(blocking=False):
            occupied += 1
        try:
            with mock.patch.object(api, 'SCRYPT_WAIT', 0.05):
                self.assertEqual(self.confirm(code)[0], 429)
        finally:
            for _ in range(occupied):
                slot.release()
        self.assertEqual(self.attempts(), 0)
        self.assertEqual(self.confirm(code)[0], 200)

    def test_request_under_another_name_voids_the_first_code(self):
        c = [self.captcha(), self.captcha()]   # fetched first: a captcha draws a random number too
        with mock.patch.object(api.secrets, 'randbelow', side_effect=[111111, 222222]):
            self.register(captcha=c[0])
            self.register(name='Anna Neu', captcha=c[1])
        st, _, _ = self.req('POST', self.CONFIRM_URL, {'mail': 'max@beispiel.test', 'code': '111111', 'passwort': PW})
        self.assertEqual(st, 400)
        self.assertEqual(self.confirm('222222', name='Anna Neu')[0], 200)

    def test_n2_wrong_name_does_not_consume_the_code(self):
        self.register()
        code = self.last_code()
        self.assertEqual(self.confirm(code, name='Evil Eve')[0], 400)
        self.assertEqual(self.attempts(), 1)   # the row stays, the code is not used up
        self.assertEqual(self.confirm(code)[0], 200)

    def test_reset_for_an_address_that_moved_to_another_account_gets_a_new_code_at_once(self):
        # The reset code record names the account: another account there is changed data, without waiting 60 s
        self.account_with_mail()
        self.forgot('lena@beispiel.test')
        db = self.app.db()
        db.execute('UPDATE konten SET mail=NULL')
        db.close()
        self.account_with_mail('nora', anzeige='Nora Muster')
        self.forgot('lena@beispiel.test')
        self.assertEqual(len(self.mails), 2)
        st, j, _ = self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': self.last_code(), 'passwort': 'neues-passwort-2'})
        self.assertEqual((st, j.get('konto')), (200, 'nora'), j)

    def test_m2_password_of_the_first_request_never_applies(self):
        # Attacker knows address and name and sends their own password with the request; the owner of the mailbox sets theirs.
        self.register(pw='angreifer-passwort-9')
        st, j, _ = self.confirm(self.last_code())
        self.assertEqual((st, j['konto']), (200, 'max.muster'), j)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': PW})[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'angreifer-passwort-9'})[0], 401)

    def test_m2_request_after_the_owner_cannot_replace_the_password(self):
        self.register()                       # Victim
        self.old_code()
        self.register(pw='angreifer-passwort-9')   # Attacker asks again with the same name
        self.assertEqual(self.confirm(self.last_code(), pw=PW)[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'angreifer-passwort-9'})[0], 401)

    def test_unusable_password_uses_no_attempt(self):
        self.register()
        code = self.last_code()
        no_password = self.req('POST', self.CONFIRM_URL, {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster'})
        for answer in (no_password, self.confirm(code, pw='kurz'), self.confirm(code, pw='x' * 201), self.confirm(code, pw=12345678),
                       self.confirm(code, pw=None)):
            self.assertEqual(answer[0], 400)
            self.assertIn('8 bis 200', answer[1]['fehler'])
        self.assertEqual(self.attempts(), 0)
        self.assertEqual(self.confirm(code, pw='x' * 8)[0], 200)

    def test_m2_only_the_right_code_and_name_compute_a_scrypt(self):
        self.register()
        code = self.last_code()
        with mock.patch.object(api, 'scrypt_compute', wraps=api.scrypt_compute) as sr:
            self.confirm('000000' if code != '000000' else '000001')
            self.confirm(code, name='Evil Eve')
            self.assertEqual(sr.call_count, 0)
            self.assertEqual(self.confirm(code)[0], 200)
            self.assertEqual(sr.call_count, 1)
            self.assertEqual(sr.call_args.args[-1], True)   # Semaphore variant without login

    def test_m1_data_changed_computes_no_scrypt(self):
        self.register()
        db = self.app.db()
        data = {'name': 'max.muster', 'anzeigename': 'Max Muster'}
        with mock.patch.object(api, 'scrypt_compute', side_effect=AssertionError('scrypt')) as sr, \
                mock.patch.object(api, 'hash_password', side_effect=AssertionError('hash')):
            self.assertFalse(self.app.data_changed(db, 'registrierung', 'max@beispiel.test', data))
            self.assertTrue(self.app.data_changed(db, 'registrierung', 'max@beispiel.test', dict(data, name='max.mustr')))
            self.assertTrue(self.app.data_changed(db, 'registrierung', 'max@beispiel.test', dict(data, anzeigename='Max M')))
            self.assertFalse(self.app.data_changed(db, 'registrierung', 'max@beispiel.test', dict(data, sprache='en')))
            self.assertEqual(sr.call_count, 0)
        db.close()

    def test_m1_registration_computes_no_scrypt_for_taken_or_free_address(self):
        def scrypt_calls(mail, name):
            with mock.patch.object(api, 'scrypt_compute', wraps=api.scrypt_compute) as sr:
                self.assertEqual(self.register(name=name, mail=mail)[0], 200)
                return sr.call_count
        self.account_with_mail('lena', 'lena@beispiel.test')
        taken = scrypt_calls('lena@beispiel.test', 'Neu Person')
        free_first = scrypt_calls('frei@beispiel.test', 'Frei Person')
        free_second = scrypt_calls('frei@beispiel.test', 'Frei Person')
        self.assertEqual((taken, free_first, free_second), (0, 0, 0))

    def test_n9_code_inputs_have_own_counter(self):
        self.assertEqual(len({id(z) for z in (self.app.limits, self.app.limits_fail, self.app.limits_mail, self.app.limits_captcha,
                                              self.app.limits_code)}), 5)
        self.assertEqual(self.confirm('000000', **{'X-Real-IP': '203.0.113.9'})[0], 400)
        self.assertTrue(any(k.startswith('cp:') for k in self.app.limits_code.data))
        self.assertFalse(any(k.startswith('cp:') for k in self.app.limits_mail.data))
        self.assertEqual(self.app.limits_code.max_keys, api.COUNTER_MAX_CODE)
        full = len(self.app.limits_code.data)   # per IP and per address
        self.app.limits_code.max_keys = full   # own, evicting table: full means oldest entries out, never 429 for new ones
        self.assertEqual(self.confirm('000000', **{'X-Real-IP': '203.0.113.10'})[0], 400)
        self.assertEqual(len(self.app.limits_code.data), full)
        self.assertEqual(self.register()[:2], (200, {'ok': True}))

    def test_n11_password_change_invalidates_open_invitations(self):
        tok = self.konto('lena', 'spieler', pw='altes-passwort-1')
        db = self.app.db()
        token = self.app.create_invitation(db, 'lena').split('einladung=')[1]
        db.close()
        self.assertEqual(self.req('GET', '/api/einladung?token=' + token)[0], 200)
        st, _, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'altes-passwort-1', 'neu': 'neues-passwort-2'}, cookie=tok)
        self.assertEqual(st, 200)
        self.assertEqual(self.req('GET', '/api/einladung?token=' + token)[0], 404)
        self.assertEqual(self.req('POST', '/api/einladung', {'token': token, 'passwort': 'angreifer-passwort-9'})[0], 404)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'})[0], 200)

    def test_n3_registrations_do_not_lock_the_reset(self):
        self.account_with_mail()
        for i in range(api.MAIL_JE_ADRESSE_MAX):
            self.assertEqual(self.register(name=f'Neu Person{i}', mail='lena@beispiel.test')[0], 200)
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)   # Notices to the owner
        self.assertEqual(self.forgot('lena@beispiel.test', **base.FIXED_IP)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX + 1)
        self.assertRegex(self.code_from(self.mails[-1]), r'^\d{6}$')   # the reset code arrived
        self.assertTrue(any(k.startswith('m:registrierung:') and k.endswith(':lena@beispiel.test') for k in self.app.limits_input.data))   # per network
        self.assertIn('m:reset:' + api.ip_group(base.FIXED_IP['X-Real-IP']) + ':lena@beispiel.test', self.app.limits_input.data)   # per network

    def test_n3_limit_per_address_responds_silent_without_mail(self):
        self.account_with_mail()
        success = self.forgot('lena@beispiel.test', **base.FIXED_IP)
        for _ in range(api.MAIL_JE_ADRESSE_MAX):
            self.old_code()
            self.forgot('lena@beispiel.test', **base.FIXED_IP)
        mails_vorher = len(self.mails)
        self.old_code()
        limit = self.forgot('lena@beispiel.test', **base.FIXED_IP)
        self.assertEqual((limit[0], limit[1]), (success[0], success[1]))
        self.assertEqual(len(self.mails), mails_vorher)
        self.assertEqual(self.register(name='Neu Person', mail='neu@beispiel.test')[:2], (200, {'ok': True}))

    def test_n4_full_mail_and_error_class_do_not_block_the_login(self):
        self.account_with_mail()
        self.app.limits_mail.max_keys = 0
        self.app.limits_fail.max_keys = 1
        self.assertEqual(self.req('GET', '/api/captcha')[0], 200)   # Captcha table evicts, it never blocks
        self.assertEqual(self.register(captcha=NO_CAPTCHA)[0], 400)   # reg: no longer lives in limits_mail; without captcha it stays 400
        before = len(self.mails)
        self.assertEqual(self.forgot('lena', **base.FIXED_IP)[:2], (200, {'ok': True}))   # full limits_mail (account cap): silently no mail
        self.assertEqual(len(self.mails), before)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch-falsch'}, kopf=base.FIXED_IP)[0], 401)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'}, kopf=base.FIXED_IP)[0], 200)

    def test_n4_classes_have_own_tables(self):
        self.assertEqual(len({id(z) for z in (self.app.limits, self.app.limits_fail, self.app.limits_mail, self.app.limits_captcha)}), 4)
        self.account_with_mail()
        self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch-falsch'}, kopf=base.FIXED_IP)
        self.forgot('lena')
        self.assertTrue(any(k.startswith('ip:') for k in self.app.limits.data))
        self.assertFalse(any(k.startswith(('kf:', 'm:', 'cap:', 'mail:')) for k in self.app.limits.data))
        self.assertTrue(any(k.startswith('kf:') for k in self.app.limits_fail.data))
        self.assertTrue(any(k.startswith('m:') for k in self.app.limits_input.data))
        self.assertTrue(any(k.startswith('cap:') for k in self.app.limits_captcha.data))

    def test_n6_reset_invalidates_open_invitations(self):
        self.account_with_mail()
        db = self.app.db()
        link = self.app.create_invitation(db, 'lena')
        db.close()
        token = link.split('einladung=')[1]
        self.assertEqual(self.req('GET', '/api/einladung?token=' + token)[0], 200)
        self.forgot('lena')
        self.assertEqual(self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': self.last_code(), 'passwort': 'neues-passwort-2'})[0], 200)
        self.assertEqual(self.req('GET', '/api/einladung?token=' + token)[0], 404)
        self.assertEqual(self.req('POST', '/api/einladung', {'token': token, 'passwort': 'angreifer-passwort-9'})[0], 404)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'})[0], 200)

    def test_n7_expired_codes_are_cleaned_up(self):
        db = self.app.db()
        db.execute("INSERT INTO mailcodes VALUES('registrierung','alt@beispiel.test','x',0,?,'{}')", (api.jetzt() - 1000,))
        db.close()
        self.register(mail='neu@beispiel.test')
        db = self.app.db()
        self.assertEqual([r[0] for r in db.execute('SELECT mail FROM mailcodes')], ['neu@beispiel.test'])
        db.close()

    def test_n8_percent_in_local_part_forbidden(self):
        for m in ('a%b@beispiel.test', 'a@b%c@beispiel.test', '%a@beispiel.test'):
            self.assertIsNone(api.MAIL_RE.match(m), m)
            self.assertEqual(self.register(mail=m)[0], 400, m)
        self.assertIsNotNone(api.MAIL_RE.match('a.b+c_d-e@beispiel.test'))
        self.assertEqual(self.mails, [])

    def test_n8_ipv4_mapped_ipv6_counts_as_ipv4(self):
        self.assertEqual(api.ip_key('::ffff:203.0.113.7'), '203.0.113.7')
        self.assertEqual(api.ip_key('::FFFF:203.0.113.7'), api.ip_key('203.0.113.7'))
        self.assertEqual(api.ip_key('::1'), '::/64')
        self.assertEqual(api.ip_key('2001:db8:1:2::1'), '2001:db8:1:2::/64')


class TestAccounts(MailBase):
    def test_mail_unique_in_the_db(self):
        self.account_with_mail('lena', 'x@beispiel.test')
        self.konto('anna', 'spieler', anzeige='Anna')
        db = self.app.db()
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("UPDATE konten SET mail='x@beispiel.test' WHERE name='anna'")
        db.execute("UPDATE konten SET mail=NULL WHERE name='anna'")   # several accounts without mail are allowed
        db.close()

    def test_cli_mail_set(self):
        self.konto('lena', 'spieler', anzeige='Lena')
        self.konto('anna', 'spieler', anzeige='Anna')
        with mock.patch.dict(os.environ, {'DARTS_DB': self.db}), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(api.main(['mail-setzen', '--name', 'Lena', '--mail', 'Lena@Beispiel.test']), 0)
            self.assertEqual(api.main(['mail-setzen', '--name', 'anna', '--mail', 'lena@beispiel.test']), 1)
            self.assertEqual(api.main(['mail-setzen', '--name', 'nobody', '--mail', 'n@beispiel.test']), 1)
            self.assertEqual(api.main(['mail-setzen', '--name', 'anna', '--mail', 'kaputt']), 1)
        db = self.app.db()
        self.assertEqual(db.execute("SELECT mail FROM konten WHERE name='lena'").fetchone()[0], 'lena@beispiel.test')
        db.close()


if __name__ == '__main__':
    unittest.main()
