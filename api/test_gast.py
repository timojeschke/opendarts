# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for "fellow players with an account" (api/gast.py): code, acceptance, approval, games in the guest account, protection against guessing.

  python3 -m unittest discover -s api
"""
import contextlib
import io
import json
import os
import re
import sqlite3
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import darts_api as api  # noqa: E402
import gast  # noqa: E402
from test_darts_api import Basis  # noqa: E402
from test_registrierung import MailBase  # noqa: E402

MINUTE = 60 * 1000


class GuestBase(Basis):
    """Host `wirt` (non-admin, so the admin exception hides nothing) and a guest."""
    def setUp(self):
        super().setUp()
        self.host = self.konto('wirt', 'spieler', anzeige='Wirt')
        self.lena = self.konto('lena', 'spieler', anzeige='Lena')

    def code(self, cookie=None):
        st, j, _ = self.req('POST', '/api/gast/code', {}, cookie=cookie or self.host)
        self.assertEqual(st, 200, j)
        return j['code']

    def accept(self, code, cookie=None, **kw):
        return self.req('POST', '/api/gast/annehmen', {'code': code}, cookie=cookie or self.lena, **kw)

    def connect_guest(self):
        """Guest accepts a fresh code of the host."""
        st, j, _ = self.accept(self.code())
        self.assertEqual(st, 200, j)
        return j

    def game_with_guest(self):
        return self.game([{'name': 'Wirt', 'konto': 'wirt'}, {'name': 'Lena', 'konto': 'lena'}])

    def host_accounts(self):
        st, j, _ = self.req('GET', '/api/konten', cookie=self.host)
        self.assertEqual(st, 200, j)
        return [k['name'] for k in j['konten']]

    def accounts_in_game(self, game_id):
        db = sqlite3.connect(self.db)
        try:
            return {r[0] for r in db.execute('SELECT konto FROM spiel_konten WHERE spiel_id=?', (game_id,))}
        finally:
            db.close()

    def kiosk(self, account_cookie):
        """Paired device (device session) of an account."""
        _, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=account_cookie)
        st, _, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        self.assertEqual(st, 200)
        return self.token_aus(sc)


class TestGuestHappyPath(GuestBase):
    def test_accept_code_status_accounts_and_game_in_guest_account(self):
        st, j, _ = self.req('POST', '/api/gast/code', {}, cookie=self.host)
        self.assertEqual((st, j['gueltig_s']), (200, 180))
        self.assertRegex(j['code'], r'^[0-9]{9}$')
        code = j['code']
        st, j, _ = self.req('GET', '/api/gast/code', cookie=self.host)
        self.assertEqual((st, j['gast']), (200, None))
        self.assertTrue(0 < j['gueltig_s'] <= 180)

        t0 = api.jetzt()
        st, j, _ = self.accept(code)
        self.assertEqual((st, j['gastgeber']), (200, {'name': 'wirt', 'anzeigename': 'Wirt'}))
        self.assertAlmostEqual(j['bis'], t0 + 12 * 3600 * 1000, delta=5000)

        st, j, _ = self.req('GET', '/api/gast/code', cookie=self.host)
        self.assertEqual((st, j), (200, {'gast': {'name': 'lena', 'anzeigename': 'Lena'}, 'gueltig_s': 0}))
        self.assertEqual(self.host_accounts(), ['wirt', 'lena'])

        b = self.game_with_guest()
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.host)[0], 201)
        self.assertEqual(self.accounts_in_game(b['id']), {'wirt', 'lena'})
        st, j, _ = self.req('GET', '/api/spiele', cookie=self.lena)
        self.assertEqual([s['id'] for s in j['spiele']], [b['id']], 'das Spiel steht in der Statistik des Gastes')

    def test_guest_approvals_list_until_end_of_grace(self):
        self.connect_guest()
        st, j, _ = self.req('GET', '/api/gast/freigaben', cookie=self.lena)
        self.assertEqual(st, 200)
        self.assertEqual([(f['gastgeber'], f['anzeigename']) for f in j['freigaben']], [('wirt', 'Wirt')])
        self.assertGreater(j['freigaben'][0]['bis'], api.jetzt())
        after_expiry = api.jetzt() + gast.GUEST_APPROVAL_DURATION + MINUTE
        with mock.patch.object(api, 'jetzt', return_value=after_expiry):
            self.assertEqual(len(self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1]['freigaben']), 1, 'in der Kulanz sichtbar, damit der Gast beenden kann')
        with mock.patch.object(api, 'jetzt', return_value=after_expiry + gast.GUEST_GRACE):
            self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1], {'freigaben': []})

    def test_approval_is_invisible_to_third_parties(self):
        self.connect_guest()
        third = self.konto('dritter', anzeige='Dritter')
        self.assertEqual(self.req('GET', '/api/konten', cookie=third)[1]['konten'], [{'name': 'dritter', 'anzeigename': 'Dritter'}])
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=third)[0], 404)
        self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=third)[1], {'freigaben': []})

    def test_guest_is_one_way_only(self):
        self.connect_guest()
        b = self.game([{'name': 'Lena', 'konto': 'lena'}, {'name': 'Wirt', 'konto': 'wirt'}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.lena)[0], 201)
        self.assertEqual(self.accounts_in_game(b['id']), {'lena'}, 'der Gast darf das Konto des Wirts nicht beschreiben')

    def test_new_code_replaces_the_old_one(self):
        old = self.code()
        new = self.code()
        self.assertNotEqual(old, new)
        db = sqlite3.connect(self.db)
        count = db.execute('SELECT COUNT(*) FROM gastcodes').fetchone()[0]
        db.close()
        self.assertEqual(count, 1)
        self.assertEqual(self.accept(old)[0], 401)
        self.assertEqual(self.accept(new)[0], 200)

    def test_host_device_may_create_and_read(self):
        device = self.kiosk(self.host)
        code = self.code(device)
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=device)[1]['gast'], None)
        self.assertEqual(self.accept(code)[0], 200)
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=device)[1]['gast']['name'], 'lena')
        b = self.game_with_guest()
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=device)[0], 201)
        self.assertEqual(self.accounts_in_game(b['id']), {'wirt', 'lena'})
        self.assertEqual(self.req('GET', '/api/konten', cookie=device)[1]['konten'][-1]['name'], 'lena')

    def test_code_input_forms(self):
        forms = {'mit Leerzeichen': lambda c: f'{c[:3]} {c[3:6]} {c[6:]}', 'mit Bindestrichen': lambda c: f'{c[:3]}-{c[3:6]}-{c[6:]}',
                  'gemischt': lambda c: f' {c[:3]} - {c[3:6]}-{c[6:]}\t'}
        for name, form in forms.items():
            with self.subTest(name):
                self.assertEqual(self.accept(form(self.code()))[0], 200)


class TestGuestWithoutApproval(GuestBase):
    def test_without_or_with_ended_or_expired_approval_only_the_name_remains(self):
        def without(self_):
            pass

        def ended(self_):
            self_.connect_guest()
            self.assertEqual(self_.req('DELETE', '/api/gast/freigaben/wirt', cookie=self_.lena)[0], 204)

        def code_only_created(self_):
            self_.code()   # Code is open, but the guest has not accepted

        for name, preparation in (('keine Freigabe', without), ('Freigabe beendet', ended), ('Code nicht angenommen', code_only_created)):
            with self.subTest(name):
                preparation(self)
                b = self.game_with_guest()
                self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.host)[0], 201)
                self.assertEqual(self.accounts_in_game(b['id']), {'wirt'})
                self.assertEqual(self.host_accounts(), ['wirt'])

    def test_approval_no_longer_counts_after_expiry_and_grace(self):
        valid_until = self.connect_guest()['bis']
        later = valid_until + gast.GUEST_GRACE + MINUTE
        b = self.game_with_guest()
        with mock.patch.object(api, 'jetzt', return_value=later):
            self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.host)[0], 201)
            self.assertEqual(self.host_accounts(), ['wirt'])
        self.assertEqual(self.accounts_in_game(b['id']), {'wirt'})

    def test_approval_applies_until_shortly_before_expiry(self):
        self.connect_guest()
        barely = api.jetzt() + gast.GUEST_APPROVAL_DURATION - MINUTE
        with mock.patch.object(api, 'jetzt', return_value=barely):
            self.assertEqual(self.host_accounts(), ['wirt', 'lena'])

    def test_approval_of_another_host_does_not_count(self):
        self.connect_guest()
        third = self.konto('dritter', anzeige='Dritter')
        b = self.game([{'name': 'Dritter', 'konto': 'dritter'}, {'name': 'Lena', 'konto': 'lena'}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=third)[0], 201)
        self.assertEqual(self.accounts_in_game(b['id']), {'dritter'})

    def test_ending_removes_guest_from_the_accounts(self):
        self.connect_guest()
        self.assertEqual(self.host_accounts(), ['wirt', 'lena'])
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=self.lena)[0], 204)
        self.assertEqual(self.host_accounts(), ['wirt'])
        self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1], {'freigaben': []})
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=self.lena)[0], 204, 'zweites Beenden ist harmlos')

    def test_only_the_guest_ends_the_own_approval(self):
        self.connect_guest()
        third = self.konto('dritter')
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=third)[0], 204)
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/lena', cookie=self.host)[0], 204)
        self.assertEqual(self.host_accounts(), ['wirt', 'lena'], 'fremde Aufrufe beenden nichts')


class TestGuestGrace(GuestBase):
    """If the approval expires in the middle of a game, the game still counts for the guest account for GUEST_GRACE. New games no longer start with them."""
    def store(self, time_ms, **extra):
        b = self.game_with_guest()
        b.update(extra)
        with mock.patch.object(api, 'jetzt', return_value=time_ms):
            st, j, _ = self.req('POST', '/api/spiele', b, cookie=self.host)
        self.assertEqual(st, 201, j)
        return self.accounts_in_game(b['id'])

    def rows(self):
        db = sqlite3.connect(self.db)
        try:
            return db.execute('SELECT gastgeber, gast FROM gastfreigaben ORDER BY gastgeber, gast').fetchall()
        finally:
            db.close()

    def test_grace_is_three_hours(self):
        self.assertEqual(gast.GUEST_GRACE, 3 * 3600 * 1000)

    def test_storing_shortly_after_expiry_counts_for_the_account(self):
        valid_until = self.connect_guest()['bis']
        self.assertEqual(self.store(valid_until + MINUTE, start=valid_until - 90 * MINUTE, ende=valid_until + MINUTE), {'wirt', 'lena'})

    def test_storing_until_end_of_grace_then_only_the_name_counts(self):
        valid_until = self.connect_guest()['bis']
        start = valid_until - 30 * MINUTE
        self.assertEqual(self.store(valid_until + gast.GUEST_GRACE - MINUTE, start=start, ende=start + MINUTE), {'wirt', 'lena'})
        self.assertEqual(self.store(valid_until + gast.GUEST_GRACE + MINUTE, start=start, ende=start + MINUTE), {'wirt'})

    def test_after_ending_nothing_applies_even_before_expiry_and_in_grace(self):
        valid_until = self.connect_guest()['bis']
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=self.lena)[0], 204)
        self.assertEqual(self.store(valid_until - 5 * MINUTE), {'wirt'}, 'vor Ablauf')
        self.assertEqual(self.store(valid_until + MINUTE, start=valid_until - 90 * MINUTE, ende=valid_until), {'wirt'}, 'in der Kulanz')

    def test_game_start_after_expiry_does_not_count(self):
        valid_until = self.connect_guest()['bis']
        self.assertEqual(self.store(valid_until + 10 * MINUTE, start=valid_until + MINUTE, ende=valid_until + 5 * MINUTE), {'wirt'})
        self.assertEqual(self.store(valid_until + 10 * MINUTE, start=valid_until, ende=valid_until + 5 * MINUTE), {'wirt'}, 'start == bis ist schon abgelaufen')
        self.assertEqual(self.store(valid_until + 10 * MINUTE, start=valid_until - 1, ende=valid_until + 5 * MINUTE), {'wirt', 'lena'})

    def test_selection_list_is_empty_after_expiry_guest_sees_grace(self):
        valid_until = self.connect_guest()['bis']
        with mock.patch.object(api, 'jetzt', return_value=valid_until + MINUTE):
            self.assertEqual(self.host_accounts(), ['wirt'])
            self.assertEqual([f['bis'] for f in self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1]['freigaben']], [valid_until])
        self.assertEqual(self.rows(), [('wirt', 'lena')], 'die Zeile bleibt für die Kulanz')

    def test_new_scan_by_another_deletes_no_grace_row(self):
        valid_until = self.connect_guest()['bis']
        third = self.konto('dritter', 'spieler', anzeige='Dritter')
        with mock.patch.object(api, 'jetzt', return_value=valid_until + MINUTE):
            st, j, _ = self.accept(self.code(), cookie=third)
            self.assertEqual(st, 200, j)
        self.assertEqual(self.rows(), [('wirt', 'dritter'), ('wirt', 'lena')])
        self.assertEqual(self.store(valid_until + 2 * MINUTE, start=valid_until - 30 * MINUTE, ende=valid_until + MINUTE), {'wirt', 'lena'})

    def test_scan_after_grace_cleans_up_old_rows(self):
        valid_until = self.connect_guest()['bis']
        third = self.konto('dritter', 'spieler', anzeige='Dritter')
        with mock.patch.object(api, 'jetzt', return_value=valid_until + gast.GUEST_GRACE + MINUTE):
            self.assertEqual(self.accept(self.code(), cookie=third)[0], 200)
        self.assertEqual(self.rows(), [('wirt', 'dritter')])

    def test_deactivated_guest_account_does_not_count_in_grace_either(self):
        valid_until = self.connect_guest()['bis']
        db = sqlite3.connect(self.db)
        db.execute("UPDATE konten SET aktiv=0 WHERE name='lena'")   # directly: the admin path already deletes the approval (revoked)
        db.commit()
        db.close()
        self.assertEqual(self.store(valid_until + MINUTE, start=valid_until - 30 * MINUTE, ende=valid_until), {'wirt'})


class TestGuestCodeRules(GuestBase):
    def test_acceptance_error_cases(self):
        own_code = self.code()
        open_code = self.code(self.konto('dritter'))
        used = self.code(self.konto('vierter'))
        self.assertEqual(self.accept(used)[0], 200)
        cases = (
            ('eigener Code', own_code, self.host, 400, 'Das ist dein eigener Code.'),
            ('falscher Code', '000000000' if open_code != '000000000' else '111111111', self.lena, 401, 'Code falsch oder abgelaufen.'),
            ('Code schon benutzt', used, self.lena, 401, 'Code falsch oder abgelaufen.'),
        )
        for name, code, cookie, status, text in cases:
            with self.subTest(name):
                st, j, _ = self.accept(code, cookie=cookie)
                self.assertEqual((st, j['fehler']), (status, text))
        self.assertEqual(self.accept(own_code, cookie=self.lena)[0], 200, 'der eigene Fehlversuch verbrauchte den Code nicht')

    def test_accept_code_twice(self):
        code = self.code()
        self.assertEqual(self.accept(code)[0], 200)
        second = self.konto('zweiter')
        self.assertEqual(self.accept(code, cookie=second)[0], 401)
        self.assertEqual(self.accept(code)[0], 401, 'auch derselbe Gast kann nicht noch einmal')

    def test_invalid_inputs(self):
        for body in ({}, {'code': 123456789}, {'code': '12345678'}, {'code': '1234567890'}, {'code': 'abcdefghi'}, {'code': None}, {'code': '1' * 40}):
            with self.subTest(body):
                self.assertEqual(self.req('POST', '/api/gast/annehmen', body, cookie=self.lena)[0], 400)
        self.assertEqual(self.req('POST', '/api/gast/annehmen', roh=b'[1]', cookie=self.lena)[0], 400)

    def test_expired_code(self):
        offsets = {'knapp davor': (gast.GUEST_CODE_DURATION - 1000, 200), 'genau abgelaufen': (gast.GUEST_CODE_DURATION, 401),
                  'deutlich danach': (gast.GUEST_CODE_DURATION + MINUTE, 401)}
        for name, (offset, expected) in offsets.items():
            with self.subTest(name):
                code = self.code()
                with mock.patch.object(api, 'jetzt', return_value=api.jetzt() + offset):
                    self.assertEqual(self.accept(code)[0], expected)

    def test_status_expires_and_stays_readable_ten_minutes_after_acceptance(self):
        code = self.code()
        now = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=now + gast.GUEST_CODE_DURATION + 1000):
            self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.host)[0], 404)
        self.assertEqual(self.accept(code)[0], 200)
        accepted_at = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=accepted_at + 9 * MINUTE):
            self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.host)[1]['gast']['name'], 'lena')
        with mock.patch.object(api, 'jetzt', return_value=accepted_at + 10 * MINUTE + 1000):
            self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.host)[0], 404)

    def test_without_code_there_is_no_status(self):
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.host)[0], 404)

    def test_device_does_not_accept(self):
        code = self.code()
        device = self.kiosk(self.lena)
        st, j, _ = self.accept(code, cookie=device)
        self.assertEqual(st, 403, j)
        self.assertEqual(self.accept(code)[0], 200, 'der abgewiesene Versuch verbrauchte den Code nicht')

    def test_sign_out_deletes_the_open_code(self):
        code = self.code()
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.host)[0], 200)
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.host)[0], 200)
        _, _, sc = self.req('POST', '/api/login', {'name': 'wirt', 'passwort': 'geheim123'})
        new = self.token_aus(sc)
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=new)[0], 404)
        self.assertEqual(self.accept(code)[0], 401)

    def test_sign_out_keeps_existing_approvals(self):
        self.connect_guest()
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.host)[0], 200)
        self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1]['freigaben'][0]['gastgeber'], 'wirt')

    def test_inactive_host_cannot_have_a_code_accepted(self):
        code = self.code()
        db = sqlite3.connect(self.db)
        db.execute("UPDATE konten SET aktiv=0 WHERE name='wirt'")
        db.commit()
        db.close()
        self.assertEqual(self.accept(code)[0], 401)

    def test_code_lies_only_as_hash_in_the_db(self):
        code = self.code()
        db = sqlite3.connect(self.db)
        rows = db.execute('SELECT gastgeber, code_hash, laeuft_ab FROM gastcodes').fetchall()
        guest_pepper = db.execute("SELECT wert FROM meta WHERE schluessel='gast_pfeffer'").fetchone()[0]
        pairing_pepper = db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()[0]
        db.close()
        self.assertEqual((len(rows), rows[0][0], len(rows[0][1])), (1, 'wirt', 64))
        self.assertEqual(rows[0][1], self.app.gast.guest_hash(code))
        self.assertNotEqual(rows[0][1], api.hashlib.sha256(code.encode()).hexdigest(), 'mit Pfeffer, nicht nur sha256')
        self.assertNotEqual(guest_pepper, pairing_pepper)
        self.assertNotEqual(self.app.gast.guest_hash(code), self.app.koppel_hash(code), 'ein Koppel-Code ist kein Gast-Code')

    def test_code_is_not_in_the_log(self):
        buffer = []
        with mock.patch.object(sys.stderr, 'write', side_effect=buffer.append):
            code = self.code()
            self.accept(code)
            self.accept('000000000')
        self.assertTrue(buffer)
        # Whole number only: a hashed network group may contain nine digits in a row by chance.
        self.assertFalse([z for z in buffer if code in z or re.search(r'\b\d{9}\b', z)])

    def test_pepper_survives_restart(self):
        code = self.code()
        new = api.App(self.db, ['https://app.opendarts.eu'], cookie_secure=False)
        self.assertEqual(new.gast.guest_hash(code), self.app.gast.guest_hash(code))


class TestGuestProtection(GuestBase):
    def test_csrf(self):
        probes = {'ohne Origin': dict(origin=None), 'fremde Origin': dict(origin='https://boese.example'), 'falscher Typ': dict(typ='text/plain')}
        for name, kw in probes.items():
            with self.subTest(name):
                self.assertEqual(self.req('POST', '/api/gast/code', {}, cookie=self.host, **kw)[0], 403)
                self.assertEqual(self.accept(self.code(), **kw)[0], 403)
                self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=self.lena, **kw)[0], 403)

    def test_without_sign_in_401_and_wrong_method_405(self):
        for method, path in (('POST', '/api/gast/code'), ('GET', '/api/gast/code'), ('POST', '/api/gast/annehmen'),
                              ('GET', '/api/gast/freigaben'), ('DELETE', '/api/gast/freigaben/wirt')):
            with self.subTest(method + ' ' + path):
                self.assertEqual(self.req(method, path, {} if method != 'GET' else None)[0], 401)
        for method, path in (('GET', '/api/gast/annehmen'), ('PUT', '/api/gast/code'), ('POST', '/api/gast/freigaben'),
                              ('GET', '/api/gast/freigaben/wirt')):
            with self.subTest(method + ' ' + path):
                self.assertEqual(self.req(method, path, {} if method != 'GET' else None, cookie=self.lena)[0], 405)
        self.assertEqual(self.req('GET', '/api/gast/gibtsnicht', cookie=self.lena)[0], 404)

    def test_account_name_in_path_must_match_completely(self):
        self.connect_guest()
        for name in ('wirt\n', 'wirt ', ' wirt'):
            self.assertFalse(gast.NAME_RE.fullmatch(name), repr(name))
        self.assertTrue(gast.NAME_RE.fullmatch('wirt'))
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt%0A', cookie=self.lena)[0], 204)
        self.assertEqual(self.host_accounts(), ['wirt', 'lena'], 'ein Name mit Zeilenumbruch beendet nichts')

    def test_ip_limit_of_acceptance(self):
        code = self.code()
        ip = {'X-Real-IP': '8.8.8.8'}
        for i in range(gast.GUEST_IP_MAX):
            self.assertEqual(self.accept('12345678' + str(i), kopf=ip)[0], 401)
        st, _, _ = self.accept(code, kopf=ip)
        self.assertEqual(st, 429)
        self.assertEqual(self.accept(code, kopf={'X-Real-IP': '8.8.4.4'})[0], 200, 'eine andere IP ist nicht betroffen')

    def test_global_budget_only_for_failed_attempts(self):
        with mock.patch.object(gast, 'GUEST_FAIL_MAX', 5):
            for i in range(8):   # Successes use nothing
                user = self.konto(f'gast{i}')
                self.assertEqual(self.accept(self.code(), cookie=user, kopf={'X-Real-IP': f'3.3.{i}.1'})[0], 200)
            for i in range(5):
                self.assertEqual(self.accept('123456789', kopf={'X-Real-IP': f'7.7.{i}.1'})[0], 401)
            code = self.code()
            self.assertEqual(self.accept(code, kopf={'X-Real-IP': '6.6.6.6'})[0], 429)
            self.assertNotIn('gp:6.6.6.6', self.app.limits.data, 'das IP-Limit zählt nicht mit, wenn das globale Budget greift')
            with mock.patch.object(gast, 'GUEST_FAIL_WINDOW', 0):
                self.assertEqual(self.accept(code, kopf={'X-Real-IP': '6.6.6.6'})[0], 200)

    def test_invalid_format_uses_no_budget(self):
        for _ in range(5):
            self.assertEqual(self.accept('abc', kopf={'X-Real-IP': '2.2.2.2'})[0], 400)
        self.assertNotIn(gast.GUEST_FAIL_KEY, self.app.limits_global.data)

    def test_limit_for_new_codes(self):
        with mock.patch.object(gast, 'GUEST_CREATE_MAX', 3):
            for _ in range(3):
                self.code()
            self.assertEqual(self.req('POST', '/api/gast/code', {}, cookie=self.host)[0], 429)
            self.assertEqual(self.req('POST', '/api/gast/code', {}, cookie=self.lena)[0], 200, 'das Limit gilt je Konto')

    def test_storage_full_rejects_new_code(self):
        with mock.patch.object(api, 'DB_MAX_BYTES', 1):
            self.assertEqual(self.req('POST', '/api/gast/code', {}, cookie=self.host)[0], 507)

    def test_collision_picks_new_code(self):
        with mock.patch.object(gast.secrets, 'randbelow', side_effect=[5, 5, 7]):
            c1, c2 = self.code(), self.code(self.lena)
        self.assertEqual((c1, c2), ('000000005', '000000007'))
        self.assertEqual(self.accept(c2, cookie=self.host)[1]['gastgeber']['name'], 'lena')


class TestGuestRevoke(GuestBase):
    """Approvals and guest codes survive no password change, reset, deactivation or ending of sessions
    (like the pairing code). The same structure per path and per affected account (host or guest)."""
    NEW_PASSWORD = 'neues-passwort-1'

    def setUp(self):
        super().setUp()
        self.admin = self.konto('chef', 'admin', anzeige='Chef')
        self.sessions = {'wirt': self.host, 'lena': self.lena}

    def new_session(self, name):
        """Fresh session without password: the old ones are gone after the path anyway."""
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            token = self.app.sitzung_anlegen(db, name)
            db.execute('COMMIT')
            return token
        finally:
            db.close()

    def admin_update(self, name, change):
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/' + name, change, cookie=self.admin)
        self.assertEqual(st, 200, j)

    # ----- Paths: one function each (test, account name) -----
    def change_password(self, n):
        st, j, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': self.NEW_PASSWORD}, cookie=self.sessions[n])
        self.assertEqual(st, 200, j)

    def redeem_invitation(self, n):
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            token = self.app.create_invitation(db, n).split('einladung=')[1]   # without reset: only the redeem path counts
            db.execute('COMMIT')
        finally:
            db.close()
        st, j, _ = self.req('POST', '/api/einladung', {'token': token, 'passwort': self.NEW_PASSWORD})
        self.assertEqual(st, 200, j)

    def reset_by_script(self, n):
        self.app.reset_password(n)

    def admin_reset(self, n):
        self.admin_update(n, {'passwort_zuruecksetzen': True})

    def deactivate(self, n):
        self.admin_update(n, {'aktiv': False})
        self.admin_update(n, {'aktiv': True})   # active again afterwards: otherwise `aktiv=1` in the queries would hide the approval

    def end_sessions(self, n):
        self.admin_update(n, {'sitzungen_beenden': True})

    def end_sessions_by_script(self, n):
        with mock.patch.object(api, 'build_app', return_value=self.app), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(api.main(['sitzungen-beenden', '--name', n]), 0)

    def setup_route(self, n):
        """Active approval of the guest at wirt; for the host a new, still open code is also ready."""
        self.connect_guest()
        self.assertEqual(self.host_accounts(), ['wirt', 'lena'])
        return self.code() if n == 'wirt' else None

    def check_route(self, n, open_code):
        db = sqlite3.connect(self.db)
        try:
            rows = (db.execute('SELECT COUNT(*) FROM gastfreigaben').fetchone()[0], db.execute('SELECT COUNT(*) FROM gastcodes').fetchone()[0])
        finally:
            db.close()
        self.assertEqual(rows, (0, 0), 'Freigaben und Gast-Codes sind weg')
        host, lena = self.new_session('wirt'), self.new_session('lena')
        b = self.game_with_guest()
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=host)[0], 201)
        self.assertEqual(self.accounts_in_game(b['id']), {'wirt'}, 'das Gastkonto bleibt nicht im Spiel')
        self.assertEqual(self.req('GET', '/api/konten', cookie=host)[1]['konten'], [{'name': 'wirt', 'anzeigename': 'Wirt'}])
        self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=lena)[1], {'freigaben': []})
        if open_code:
            self.assertEqual(self.accept(open_code, cookie=lena)[0], 401, 'der offene Code stirbt mit')

    def test_normal_sign_out_keeps_approvals(self):
        self.connect_guest()
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.lena)[0], 200)
        self.assertEqual(self.host_accounts(), ['wirt', 'lena'])


def _route_test(route, n):
    def check(self):
        open_code = self.setup_route(n)
        getattr(self, route)(n)
        self.check_route(n, open_code)
    return check


# One test with a fresh database per path and per affected account (host `wirt` or guest)
ROUTES = ('change_password', 'redeem_invitation', 'reset_by_script', 'admin_reset', 'deactivate', 'end_sessions',
        'end_sessions_by_script')
for _route in ROUTES:
    for _n in ('wirt', 'lena'):
        setattr(TestGuestRevoke, f'test_{_route}_{_n}', _route_test(_route, _n))


class TestGuestRevokeMail(GuestBase, MailBase):
    """Forgot password: the path via the mail code (passwort-neu) ends approvals of the account whose password it replaces."""
    def test_new_password_by_mail_code(self):
        db = self.app.db()
        db.execute("UPDATE konten SET mail='lena@beispiel.test' WHERE name='lena'")
        db.close()
        self.connect_guest()
        self.assertEqual(self.forgot('lena')[:2], (200, {'ok': True}))
        st, j, _ = self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': self.last_code(), 'passwort': 'neues-passwort-2'})
        self.assertEqual((st, j['ok']), (200, True), j)
        db = sqlite3.connect(self.db)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM gastfreigaben').fetchone()[0], 0)
        db.close()
        self.assertEqual(self.host_accounts(), ['wirt'])
        b = self.game_with_guest()
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.host)[0], 201)
        self.assertEqual(self.accounts_in_game(b['id']), {'wirt'})


class TestRemoveForeignGames(GuestBase):
    """DELETE /api/spiele/<id>/teilnahme: an account takes games that others wrote into its statistics back out."""
    ERROR_404 = 'Spiel nicht gefunden.'

    def setUp(self):
        super().setUp()
        self.connect_guest()

    def sample_game(self, players=None, **extra):
        """Game with two throws each and one visit for player 0 and 1 (default: host and guest)."""
        players = players or [{'name': 'Wirt', 'konto': 'wirt'}, {'name': 'Lena', 'konto': 'lena'}]
        throws = [{'nr': nr, 'spieler': i, 'x': 1.5, 'y': -2.5, 'n': 20, 'm': 3, 'aufnahme': 1, 'check': False}
                  for i in range(min(2, len(players))) for nr in (1, 2)]
        visits = [{'spieler': i, 'nr': 1, 'summe': 120, 'darts': 3} for i in range(min(2, len(players)))]
        return self.game(players, wuerfe=throws, aufnahmen=visits, **extra)

    def send(self, b, cookie):
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=cookie)[0], 201)
        return b['id']

    def remove(self, sid, cookie=None, **kw):
        return self.req('DELETE', f'/api/spiele/{sid}/teilnahme', {}, cookie=cookie or self.lena, **kw)

    def view(self, cookie):
        return {path: self.req('GET', '/api/' + path, cookie=cookie) for path in ('spiele', 'statistik', 'wuerfe')}

    def db_rows(self, sql, *par):
        db = sqlite3.connect(self.db)
        try:
            return db.execute(sql, par).fetchall()
        finally:
            db.close()

    def test_guest_removes_game_from_own_statistics(self):
        sid = self.send(self.sample_game(), self.host)
        host_before = self.view(self.host)
        guest_before = self.view(self.lena)
        self.assertEqual(guest_before['statistik'][1]['gesamt']['spiele'], 1)
        self.assertEqual(len(guest_before['wuerfe'][1]['wuerfe']), 2)
        self.assertEqual(self.remove(sid)[0], 204)
        guest_view = self.view(self.lena)
        self.assertEqual(guest_view['spiele'][1]['spiele'], [])
        self.assertEqual(guest_view['statistik'][1]['gesamt']['spiele'], 0)
        self.assertEqual(guest_view['wuerfe'][1]['wuerfe'], [])
        self.assertEqual(self.req('GET', f'/api/spiele/{sid}', cookie=self.lena)[0], 404)
        host = self.view(self.host)
        for path in ('statistik', 'wuerfe'):
            self.assertEqual(host[path], host_before[path], f'{path} des Absenders ändert sich nicht')
        self.assertEqual([x['id'] for x in host['spiele'][1]['spiele']], [sid])
        st, d, _ = self.req('GET', f'/api/spiele/{sid}', cookie=self.host)
        self.assertEqual(st, 200)
        self.assertEqual([(p['name'], p['konto']) for p in d['spieler']], [('Wirt', 'wirt'), ('Gast', None)])
        self.assertEqual(len(d['wuerfe']), 4)

    def test_second_guest_unchanged_when_first_removes_themself(self):
        kai = self.konto('kai', 'spieler', anzeige='Kai')
        self.assertEqual(self.accept(self.code(), cookie=kai)[0], 200)
        b = self.sample_game([{'name': 'Lena', 'konto': 'lena'}, {'name': 'Kai', 'konto': 'kai'}, {'name': 'Wirt', 'konto': 'wirt'}])
        sid = self.send(b, self.host)
        kai_before = self.view(kai)
        kai_rows = lambda: [self.db_rows(f'SELECT * FROM {t} WHERE spiel_id=? AND konto=?', sid, 'kai')
                              for t in ('spiel_konten', 'wuerfe', 'aufnahmen')]
        rows_before = kai_rows()
        self.assertEqual(self.remove(sid)[0], 204)
        kai_after = self.view(kai)
        for path in ('statistik', 'wuerfe'):
            self.assertEqual(kai_after[path], kai_before[path], f'{path} des zweiten Gasts ändert sich nicht')
        self.assertEqual([x['id'] for x in kai_after['spiele'][1]['spiele']], [sid])
        self.assertEqual(kai_rows(), rows_before)
        d = self.req('GET', f'/api/spiele/{sid}', cookie=self.host)[1]
        self.assertEqual([(p['name'], p['konto']) for p in d['spieler']], [('Gast', None), ('Kai', 'kai'), ('Wirt', 'wirt')])

    def test_404_is_the_same_for_foreign_missing_and_removed_ids(self):
        foreign = self.send(self.sample_game([{'name': 'Wirt', 'konto': 'wirt'}]), self.host)
        removed = self.send(self.sample_game(), self.host)
        self.assertEqual(self.remove(removed)[0], 204)
        cases = {'ohne mich': foreign, 'nicht vorhanden': '00000000-0000-4000-8000-000000000000', 'schon entfernt': removed}
        for name, sid in cases.items():
            with self.subTest(name):
                st, j, _ = self.remove(sid)
                self.assertEqual((st, j['fehler']), (404, self.ERROR_404))
        self.assertEqual(self.req('GET', '/api/spiele/' + foreign, cookie=self.lena)[1]['fehler'], self.ERROR_404)

    def test_own_and_online_games_cannot_be_removed(self):
        own = self.send(self.sample_game([{'name': 'Lena', 'konto': 'lena'}]), self.lena)
        online = self.sample_game([{'name': 'Lena', 'konto': 'lena'}, {'name': 'Wirt', 'konto': 'wirt'}])
        db = self.app.db()
        db.execute('BEGIN IMMEDIATE')
        self.app.write_game(db, api.check_game(online), api.ONLINE_MARKER)
        db.execute('COMMIT')
        db.close()
        for name, sid in {'eigenes Spiel': own, 'Online-Spiel': online['id']}.items():
            with self.subTest(name):
                st, j, _ = self.remove(sid)
                self.assertEqual((st, j['fehler']), (409, 'Eigene und Online-Spiele lassen sich nicht entfernen.'))
                self.assertEqual(self.accounts_in_game(sid) & {'lena'}, {'lena'})

    def test_device_session_403_without_session_401(self):
        sid = self.send(self.sample_game(), self.host)
        self.assertEqual(self.remove(sid, self.kiosk(self.lena))[0], 403)
        self.assertEqual(self.remove(sid, cookie='unbekannt-unbekannt')[0], 401)
        self.assertEqual(self.req('DELETE', f'/api/spiele/{sid}/teilnahme', {})[0], 401)
        self.assertEqual(self.accounts_in_game(sid), {'wirt', 'lena'})

    def test_admin_removes_only_themself(self):
        boss = self.konto('chef', 'admin', anzeige='Chef')
        sid = self.send(self.sample_game(), self.host)
        st, j, _ = self.remove(sid, boss)
        self.assertEqual((st, j['fehler']), (404, self.ERROR_404), 'Admin ist nicht beteiligt: kein Weg zu fremden Konten')
        self.assertEqual(self.req('DELETE', f'/api/spiele/{sid}/teilnahme?konto=lena', {}, cookie=boss)[0], 404)
        self.assertEqual(self.accounts_in_game(sid), {'wirt', 'lena'})
        # Admin as participant in a game sent by others: removes only themselves, not the others
        self.assertEqual(self.req('POST', '/api/gast/annehmen', {'code': self.code()}, cookie=boss)[0], 200)
        with_boss = self.send(self.sample_game([{'name': 'Wirt', 'konto': 'wirt'}, {'name': 'Chef', 'konto': 'chef'}, {'name': 'Lena', 'konto': 'lena'}]), self.host)
        self.assertEqual(self.remove(with_boss, boss)[0], 204)
        self.assertEqual(self.accounts_in_game(with_boss), {'wirt', 'lena'})

    def test_game_of_an_admin_without_own_participation_is_deleted_completely(self):
        boss = self.konto('chef', 'admin', anzeige='Chef')
        sid = self.send(self.sample_game([{'name': 'Wirt', 'konto': 'wirt'}]), boss)
        self.assertEqual(self.remove(sid, self.host)[0], 204)
        for table in ('spiele', 'wuerfe', 'aufnahmen'):
            column = 'id' if table == 'spiele' else 'spiel_id'
            self.assertEqual(self.db_rows(f'SELECT 1 FROM {table} WHERE {column}=?', sid), [], table)

    def test_without_json_type_or_foreign_origin_403_and_nothing_removed(self):
        sid = self.send(self.sample_game(), self.host)
        probes = {'ohne Origin': dict(origin=None), 'fremde Origin': dict(origin='https://boese.example'), 'falscher Typ': dict(typ='text/plain')}
        for name, kw in probes.items():
            with self.subTest(name):
                self.assertEqual(self.remove(sid, **kw)[0], 403)
        self.assertEqual(self.accounts_in_game(sid), {'wirt', 'lena'})

    def test_other_methods_405(self):
        sid = self.send(self.sample_game(), self.host)
        for method in ('GET', 'POST', 'PUT'):
            with self.subTest(method):
                self.assertEqual(self.req(method, f'/api/spiele/{sid}/teilnahme', None if method == 'GET' else {}, cookie=self.lena)[0], 405)

    def test_more_than_ten_attempts_per_minute_429_per_account(self):
        unknown = '00000000-0000-4000-8000-000000000000'
        statuses = [self.remove(unknown)[0] for _ in range(api.PARTICIPATION_PER_MINUTE + 1)]
        self.assertEqual(statuses, [404] * api.PARTICIPATION_PER_MINUTE + [429])
        self.assertEqual(self.remove(unknown, self.host)[0], 404, 'das Limit gilt je Konto')

    def test_sending_again_does_not_bring_the_account_back(self):
        b = self.sample_game()
        sid = self.send(b, self.host)
        self.assertEqual(self.remove(sid)[0], 204)
        st, j, _ = self.req('POST', '/api/spiele', b, cookie=self.host)
        self.assertEqual((st, j['neu']), (200, False))
        self.assertEqual(self.accounts_in_game(sid), {'wirt'})
        self.assertEqual(self.req('GET', '/api/spiele', cookie=self.lena)[1]['spiele'], [])

    def test_daily_counters_of_the_sender_stay(self):
        def counter():
            db = self.app.db()
            try:
                return api.Handler.games_today(db, 'wirt'), api.Handler.throws_today(db, 'wirt')
            finally:
                db.close()
        sid = self.send(self.sample_game(), self.host)
        before = counter()
        self.assertEqual(before, (1, 4))
        self.assertEqual(self.remove(sid)[0], 204)
        self.assertEqual(counter(), before)

    def test_guest_stands_in_json_throws_and_visits(self):
        sid = self.send(self.sample_game(), self.host)
        self.assertEqual(self.remove(sid)[0], 204)
        players = json.loads(self.db_rows('SELECT spieler FROM spiele WHERE id=?', sid)[0][0])
        self.assertEqual([(p['name'], p['konto']) for p in players], [('Wirt', 'wirt'), (api.GUEST_NAME, None)])
        for table in ('wuerfe', 'aufnahmen'):
            rows = self.db_rows(f'SELECT spieler_idx, spieler_name, konto FROM {table} WHERE spiel_id=? ORDER BY spieler_idx', sid)
            self.assertEqual({(i, n, k) for i, n, k in rows}, {(0, 'Wirt', 'wirt'), (1, 'Gast', None)}, table)
        self.assertEqual(self.db_rows('SELECT COUNT(*) FROM spiel_konten WHERE spiel_id=? AND konto=?', sid, 'lena'), [(0,)])

    def test_several_entries_of_the_same_account_are_all_removed(self):
        # The API allows an account only once per game; the function handles all entries anyway (e.g. from old data)
        b = self.sample_game([{'name': 'Wirt', 'konto': 'wirt'}, {'name': 'Lena', 'konto': 'lena'}, {'name': 'Lena 2', 'konto': None}])
        s = api.check_game(b)
        s['spieler'][2]['konto'] = 'lena'
        db = self.app.db()
        db.execute('BEGIN IMMEDIATE')
        self.app.write_game(db, s, 'wirt')
        db.execute('COMMIT')
        db.close()
        sid = b['id']
        self.assertEqual(self.remove(sid)[0], 204)
        players = json.loads(self.db_rows('SELECT spieler FROM spiele WHERE id=?', sid)[0][0])
        self.assertEqual([(p['name'], p['konto']) for p in players], [('Wirt', 'wirt'), ('Gast', None), ('Gast', None)])
        self.assertEqual(self.accounts_in_game(sid), {'wirt'})

    def test_account_name_online_is_reserved(self):
        with self.assertRaises(api.Fehler) as e:
            self.app.create_account('online', 'spieler')
        self.assertEqual(e.exception.status, 400)
        self.assertIn('reserviert', e.exception.text)
        boss = self.konto('chef', 'admin')
        st, j, _ = self.req('POST', '/api/verwaltung/konten', {'name': 'online', 'rolle': 'spieler'}, cookie=boss)
        self.assertEqual(st, 400, j)


if __name__ == '__main__':
    unittest.main()
