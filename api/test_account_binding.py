# SPDX-License-Identifier: AGPL-3.0-or-later
"""A game, a consent or a deletion of recordings only takes effect for the account the browser acts for (field fuer_konto): shared device, second tab.

  python3 -m unittest discover -s api
"""
import http.client
import os
import sqlite3
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import trainingsdaten  # noqa: E402
from test_darts_api import ORIGIN  # noqa: E402
from test_gast import GuestBase  # noqa: E402
from test_trainingsdaten import TdBase  # noqa: E402

GAMES, CONSENTS = 'SELECT COUNT(*) FROM spiele', 'SELECT COUNT(*) FROM td_einwilligung'
REFUSED = 'Inzwischen ist ein anderes Konto angemeldet. Bitte lade die Seite neu.'
INVALID = (5, True, ['wirt'], {'konto': 'wirt'}, '', 'w', 'a' * 33, 'wirt\n', 'Wirt')


class BindingBase(GuestBase):
    def count(self, query):
        db = sqlite3.connect(self.db)
        try:
            return db.execute(query).fetchone()[0]
        finally:
            db.close()


class TestGameBinding(BindingBase):
    def send(self, cookie=None, **extra):
        return self.req('POST', '/api/spiele', self.game_with_guest() | extra, cookie=cookie or self.host)

    def test_another_account_gives_412_and_stores_nothing(self):
        status, answer, _ = self.send(fuer_konto='lena')
        self.assertEqual((status, answer), (412, {'fehler': REFUSED}))
        self.assertEqual(self.count(GAMES), 0)

    def test_the_own_account_is_accepted_and_the_field_is_not_stored(self):
        game = self.game_with_guest() | {'fuer_konto': 'wirt'}
        status, answer, _ = self.req('POST', '/api/spiele', game, cookie=self.host)
        self.assertEqual(status, 201, answer)
        stored = self.req('GET', '/api/spiele/' + game['id'], cookie=self.host)[1]
        self.assertNotIn('fuer_konto', stored)
        self.assertEqual(stored['gesendet_von'], 'wirt')

    def test_without_the_field_as_before(self):
        self.assertEqual(self.send()[0], 201)

    def test_a_former_name_counts_as_the_account(self):
        status, answer, renamed = self.req('POST', '/api/ich/name', {'name': 'Gast Geber', 'passwort': 'geheim123'}, cookie=self.host)
        self.assertEqual(status, 200, answer)
        status, answer, _ = self.send(cookie=self.token_aus(renamed), fuer_konto='wirt')
        self.assertEqual(status, 201, answer)

    def test_a_paired_device_sends_for_its_owner(self):
        self.assertEqual(self.send(cookie=self.kiosk(self.host), fuer_konto='wirt')[0], 201)

    def test_invalid_values_give_400_and_store_nothing(self):
        for value in INVALID:
            with self.subTest(value=value):
                status, answer, _ = self.send(fuer_konto=value)
                self.assertEqual((status, answer), (400, {'fehler': 'Feld fuer_konto ungültig.'}))
        self.assertEqual(self.count(GAMES), 0)


class TestConsentBinding(BindingBase):
    def put(self, enabled, **extra):
        body = {'an': enabled, 'fassung': trainingsdaten.TD_VERSION, **({'age_confirmed': True} if enabled else {}), **extra}
        return self.req('PUT', '/api/ich/trainingsdaten', body, cookie=self.host)

    def consenting(self):
        return self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)[1]['an']

    def test_a_yes_for_another_account_stores_nothing(self):
        status, answer, _ = self.put(True, fuer_konto='lena')
        self.assertEqual((status, answer), (412, {'fehler': REFUSED}))
        self.assertEqual(self.count(CONSENTS), 0)

    def test_a_yes_without_the_account_is_refused_as_outdated(self):
        status, answer, _ = self.put(True)
        self.assertEqual((status, answer), (409, {'fehler': trainingsdaten.CONSENT_OUTDATED}))
        self.assertEqual(self.count(CONSENTS), 0)

    def test_a_yes_for_the_own_account_is_stored(self):
        self.assertEqual(self.put(True, fuer_konto='wirt')[0], 200)
        self.assertTrue(self.consenting())

    def test_a_withdrawal_for_another_account_changes_nothing(self):
        self.put(True, fuer_konto='wirt')
        self.assertEqual(self.put(False, fuer_konto='lena')[0], 412)
        self.assertTrue(self.consenting())

    def test_a_withdrawal_with_the_own_account_or_without_one_works(self):
        for extra in ({'fuer_konto': 'wirt'}, {}):
            with self.subTest(extra=extra):
                self.put(True, fuer_konto='wirt')
                self.assertEqual(self.put(False, **extra)[0], 200)
                self.assertFalse(self.consenting())

    def test_invalid_values_give_400_and_store_nothing(self):
        for value in INVALID:
            with self.subTest(value=value):
                self.assertEqual(self.put(True, fuer_konto=value)[0], 400)
        self.assertEqual(self.count(CONSENTS), 0)


class TestDeletionBinding(TdBase):
    def setUp(self):
        super().setUp()
        self.connect_guest()
        self.consent(self.host)
        self.consent(self.lena)
        self.assertEqual(self.record()[0], 201)
        self.assertEqual(self.record(spieler='lena')[0], 201)
        self.kept = (self.files(), len(self.rows()))

    def delete(self, **body):
        return self.req('DELETE', '/api/ich/trainingsdaten', body, cookie=self.host)

    def test_another_account_gives_412_and_deletes_nothing(self):
        status, answer, _ = self.delete(fuer_konto='lena')
        self.assertEqual((status, answer), (412, {'fehler': REFUSED}))
        self.assertEqual((self.files(), len(self.rows())), self.kept)

    def test_invalid_values_give_400_and_delete_nothing(self):
        for value in INVALID:
            with self.subTest(value=value):
                self.assertEqual(self.delete(fuer_konto=value)[0], 400)
        self.assertEqual((self.files(), len(self.rows())), self.kept)

    def test_the_own_account_or_none_deletes(self):
        for body in ({'fuer_konto': 'wirt'}, {}):
            with self.subTest(body=body):
                self.record()
                status, answer, _ = self.delete(**body)
                self.assertEqual(status, 200, answer)
                self.assertEqual((self.files(), len(self.rows())), ([], 0))

    def raw_delete(self, headers, body=b''):
        """Status of a DELETE with exactly these body headers (http.client adds none of its own)."""
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        connection.putrequest('DELETE', '/api/ich/trainingsdaten')
        for name, value in {'Content-Type': 'application/json', 'Origin': ORIGIN, 'Cookie': f'darts_sitzung={self.host}', **headers}.items():
            connection.putheader(name, value)
        connection.endheaders(body)
        status = connection.getresponse().status
        connection.close()
        return status

    def test_a_request_without_a_body_deletes(self):
        self.assertEqual(self.raw_delete({}), 200)
        self.assertEqual(len(self.rows()), 0)

    def test_an_unreadable_body_deletes_nothing(self):
        other = b'{"fuer_konto":"lena"}'
        chunked = b'%x\r\n%s\r\n0\r\n\r\n' % (len(other), other)
        for label, headers, body, expected in (
                ('broken', {'Content-Length': '3'}, b'{"a', 400),
                ('not an object', {'Content-Length': '2'}, b'[]', 400),
                ('too large', {'Content-Length': '99999999'}, b'', 413),
                ('chunked', {'Transfer-Encoding': 'chunked'}, chunked, 411),
                ('chunked beside a length', {'Transfer-Encoding': 'chunked', 'Content-Length': '0'}, chunked, 411)):
            with self.subTest(label):
                self.assertEqual(self.raw_delete(headers, body), expected)
                self.assertEqual((self.files(), len(self.rows())), self.kept)


if __name__ == '__main__':
    unittest.main()
