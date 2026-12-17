# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests für die Darts-API: temporäre DB, Dienst im Thread, echte HTTP-Anfragen.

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
FEST = {'X-Real-IP': '10.9.9.9'}   # gleiche IP für alle Anfragen (Fehlversuche zählen je Konto und IP)


class Basis(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = os.path.join(self.tmp.name, 'sub', 'darts.db')
        self.app = api.App(self.db, [ORIGIN], 'https://app.opendarts.eu', cookie_secure=False)
        self.srv = api.server(self.app, '127.0.0.1', 0)
        self.port = self.srv.server_address[1]
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()
        self.ip = 0

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def req(self, methode, pfad, body=None, cookie=None, origin=ORIGIN, typ='application/json', kopf=None, roh=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        h = dict(kopf or {})
        daten = roh if roh is not None else (json.dumps(body).encode() if body is not None else None)
        if methode in ('POST', 'PUT', 'DELETE'):
            if typ:
                h['Content-Type'] = typ
            if origin:
                h['Origin'] = origin
            if daten is None:
                daten = b'{}'
        if cookie:
            h['Cookie'] = f'darts_sitzung={cookie}'
        self.ip += 1
        h.setdefault('X-Real-IP', f'10.0.0.{self.ip % 250}')
        c.request(methode, pfad, body=daten, headers=h)
        r = c.getresponse()
        roh_ant = r.read()
        set_cookie = r.getheader('Set-Cookie')
        c.close()
        try:
            j = json.loads(roh_ant)
        except ValueError:
            j = None
        return r.status, j, set_cookie

    @staticmethod
    def token_aus(set_cookie):
        return set_cookie.split(';')[0].split('=', 1)[1] if set_cookie else None

    def konto(self, name, rolle='spieler', pw='geheim123', anzeige=None):
        link = self.app.konto_anlegen(name, rolle, anzeige)
        tok = link.split('einladung=')[1]
        st, j, sc = self.req('POST', '/api/einladung', {'token': tok, 'passwort': pw})
        self.assertEqual(st, 200, j)
        return self.token_aus(sc)

    def befreunden(self, cookie_a, name_a, cookie_b, name_b):
        """Macht zwei Konten zu Freunden (Anfrage und Gegenanfrage über die API)."""
        self.assertEqual(self.req('POST', '/api/freunde', {'name': name_b}, cookie=cookie_a)[0], 202)
        self.assertEqual(self.req('POST', '/api/freunde', {'name': name_a}, cookie=cookie_b)[0], 202)

    def spiel(self, spieler, sid=None, **extra):
        b = {'id': sid or str(uuid.uuid4()), 'spiel': 'x01', 'modus': '501', 'start': 1763000000000, 'ende': 1763000600000,
             'spieler': spieler, 'wuerfe': [], 'aufnahmen': []}
        b.update(extra)
        return b


class TestLogin(Basis):
    def test_gesund_offen(self):
        st, j, _ = self.req('GET', '/api/gesund')
        self.assertEqual((st, j['ok'], j['schema']), (200, True, api.SCHEMA))

    def test_ohne_sitzung_401(self):
        for pfad in ('/api/ich', '/api/sitzung', '/api/spiele', '/api/statistik'):
            st, j, _ = self.req('GET', pfad)
            self.assertEqual(st, 401, pfad)
            self.assertIn('fehler', j)

    def test_admin_beendet_alle_sitzungen(self):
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

    def test_login_mit_vollem_namen(self):
        self.konto('tom.muster', 'admin', anzeige='Tom Muster')
        st, j, _ = self.req('POST', '/api/login', {'name': 'Tom Muster', 'passwort': 'geheim123'})
        self.assertEqual(st, 200)
        self.assertEqual(j['konto'], 'tom.muster')

    def test_angemeldet_bleiben(self):
        self.konto('tom', 'admin', anzeige='Tom')
        st, _, sc = self.req('POST', '/api/login', {'name': 'tom', 'passwort': 'geheim123', 'bleiben': True})
        self.assertEqual(st, 200)
        self.assertIn('Max-Age=34560000', sc)
        st, _, sc2 = self.req('POST', '/api/login', {'name': 'tom', 'passwort': 'geheim123'})
        self.assertIn('Max-Age=2592000', sc2)

    def test_login_richtig_und_falsch(self):
        self.konto('tom', 'admin', anzeige='Tom')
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
        # In der DB steht nur der Hash des Tokens
        db = sqlite3.connect(self.db)
        hashes = [r[0] for r in db.execute('SELECT token_hash FROM sitzungen')]
        db.close()
        self.assertNotIn(self.token_aus(sc), hashes)

    def test_sperre_nach_5_fehlversuchen(self):
        self.konto('lena')
        for _ in range(5):
            st, _, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'}, kopf=FEST)
            self.assertEqual(st, 401)
        st, j, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf=FEST)
        self.assertEqual(st, 429, j)
        # Sperre abgelaufen: wieder möglich
        db = sqlite3.connect(self.db)
        db.execute('UPDATE fehlversuche SET gesperrt_bis=1')
        db.commit()
        db.close()
        st, _, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})
        self.assertEqual(st, 200)

    def test_unbekanntes_konto_gleich_wie_falsches_passwort(self):
        for _ in range(5):
            st, j, _ = self.req('POST', '/api/login', {'name': 'gibtsnicht', 'passwort': 'falsch!!'}, kopf=FEST)
            self.assertEqual((st, j['fehler']), (401, 'Name oder Passwort falsch.'))
        st, _, _ = self.req('POST', '/api/login', {'name': 'gibtsnicht', 'passwort': 'falsch!!'}, kopf=FEST)
        self.assertEqual(st, 429)

    def test_sperre_zaehlt_schreibweisen_zusammen(self):
        # „Foo  Bar“, „foo bar“ und „foo.bar“ sind dasselbe Konto und teilen sich den Zähler
        for name in ('Foo  Bar', 'foo bar', ' FOO BAR', 'foo.bar', 'Foo.Bar'):
            self.assertEqual(self.req('POST', '/api/login', {'name': name, 'passwort': 'falsch!!'}, kopf=FEST)[0], 401)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'foo.bar', 'passwort': 'falsch!!'}, kopf=FEST)[0], 429)

    def test_sperre_gilt_nur_fuer_die_eigene_ip(self):
        # Fremde dürfen ein Konto nicht für den Besitzer sperren: andere IP kommt weiter herein
        self.konto('lena')
        for _ in range(api.SPERRE_VERSUCHE):
            self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'}, kopf=FEST)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf=FEST)[0], 429)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '10.8.8.8'})[0], 200)

    def test_sperre_ipv6_je_64er_praefix(self):
        self.konto('lena')
        for i in range(api.SPERRE_VERSUCHE):
            self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'}, kopf={'X-Real-IP': f'2001:db8:1:2::{i + 1}'})
        st, _, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '2001:db8:1:2:aaaa::9'})
        self.assertEqual(st, 429)
        st, _, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '2001:db8:1:3::1'})
        self.assertEqual(st, 200)

    def test_weiche_grenze_je_konto(self):
        self.konto('lena')
        with mock.patch.object(api, 'KONTO_FEHL_MAX', 3):
            for _ in range(3):
                self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch!!'})[0], 401)  # neue IP je Anfrage
            st, j, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})
            self.assertEqual(st, 429, j)

    def test_ip_schluessel(self):
        self.assertEqual(api.ip_schluessel('203.0.113.7'), '203.0.113.7')
        self.assertEqual(api.ip_schluessel('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64')
        self.assertEqual(api.ip_schluessel('2001:db8:1:2::1'), api.ip_schluessel('2001:db8:1:2:ffff::'))
        self.assertNotEqual(api.ip_schluessel('2001:db8:1:2::1'), api.ip_schluessel('2001:db8:1:3::1'))
        self.assertEqual(api.ip_schluessel('kein-ip'), 'kein-ip')

    def test_scrypt_ausgelastet_gibt_429(self):
        self.konto('lena')
        plaetze = [api._SCRYPT_PLAETZE.acquire() for _ in range(api.SCRYPT_PARALLEL)]
        try:
            with mock.patch.object(api, 'SCRYPT_WARTE', 0.2):
                st, j, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})
                self.assertEqual((st, j['fehler']), (429, 'Server ausgelastet, bitte gleich noch einmal versuchen.'))
                # auch der Dummy-Pfad (unbekanntes Konto) läuft durch die Sperre
                self.assertEqual(self.req('POST', '/api/login', {'name': 'gibtsnicht', 'passwort': 'geheim123'})[0], 429)
        finally:
            for _ in plaetze:
                api._SCRYPT_PLAETZE.release()
        # nach dem Freigeben geht es wieder; Plätze sind nicht verloren
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'})[0], 200)
        self.assertEqual(api._SCRYPT_PLAETZE._value, api.SCRYPT_PARALLEL)

    def test_scrypt_retry_after(self):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        plaetze = [api._SCRYPT_PLAETZE.acquire() for _ in range(api.SCRYPT_PARALLEL)]
        try:
            with mock.patch.object(api, 'SCRYPT_WARTE', 0.2):
                c.request('POST', '/api/login', body=b'{"name":"a","passwort":"geheim123"}',
                          headers={'Content-Type': 'application/json', 'Origin': ORIGIN})
                r = c.getresponse()
                r.read()
                self.assertEqual((r.status, r.getheader('Retry-After')), (429, '5'))
        finally:
            c.close()
            for _ in plaetze:
                api._SCRYPT_PLAETZE.release()

    def test_ip_limit(self):
        for i in range(api.IP_MAX):
            self.req('POST', '/api/login', {'name': f'x{i}', 'passwort': 'falsch!!'}, kopf={'X-Real-IP': '9.9.9.9'})
        st, _, _ = self.req('POST', '/api/login', {'name': 'neu', 'passwort': 'falsch!!'}, kopf={'X-Real-IP': '9.9.9.9'})
        self.assertEqual(st, 429)

    def test_abgelaufene_sitzung(self):
        tok = self.konto('lena')
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[0], 200)
        db = sqlite3.connect(self.db)
        db.execute('UPDATE sitzungen SET laeuft_ab=1')
        db.commit()
        db.close()
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[0], 401)
        self.assertEqual(self.req('GET', '/api/sitzung', cookie=tok)[0], 401)

    def test_gleitende_sitzung(self):
        tok = self.konto('lena')
        db = sqlite3.connect(self.db)
        db.execute('UPDATE sitzungen SET zuletzt=zuletzt-7200000, laeuft_ab=laeuft_ab-7200000')
        db.commit()
        alt = db.execute('SELECT laeuft_ab FROM sitzungen').fetchone()[0]
        st, _, sc = self.req('GET', '/api/ich', cookie=tok)
        neu = db.execute('SELECT laeuft_ab FROM sitzungen').fetchone()[0]
        db.close()
        self.assertEqual(st, 200)
        self.assertGreater(neu, alt)
        self.assertIn('Max-Age=2592000', sc)

    def test_logout(self):
        tok = self.konto('lena')
        st, _, sc = self.req('POST', '/api/logout', {}, cookie=tok)
        self.assertEqual(st, 200)
        self.assertIn('Max-Age=0', sc)
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[0], 401)

    def test_passwort_aendern_loescht_alle_sitzungen(self):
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

    def test_passwort_aendern_sperre_nach_5_fehlversuchen(self):
        tok = self.konto('lena')
        for _ in range(api.SPERRE_VERSUCHE):
            st, _, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'falsch!!', 'neu': 'neuesPasswort'}, cookie=tok, kopf=FEST)
            self.assertEqual(st, 403)
        # auch mit dem richtigen Passwort gesperrt, Passwort bleibt unverändert
        st, _, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': 'neuesPasswort'}, cookie=tok, kopf=FEST)
        self.assertEqual(st, 429)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '10.8.8.8'})[0], 200)

    def test_passwort_aendern_ip_limit(self):
        tok = self.konto('lena')
        with mock.patch.object(api, 'IP_MAX', 2):
            for _ in range(2):
                self.assertEqual(self.req('PUT', '/api/ich/passwort', {'alt': 'falsch!!', 'neu': 'neuesPasswort'}, cookie=tok, kopf=FEST)[0], 403)
            st, _, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'falsch!!', 'neu': 'neuesPasswort'}, cookie=tok, kopf=FEST)
            self.assertEqual(st, 429)

    def test_kurzes_passwort_abgelehnt(self):
        link = self.app.konto_anlegen('lena', 'spieler')
        st, _, _ = self.req('POST', '/api/einladung', {'token': link.split('=')[1], 'passwort': 'kurz'})
        self.assertEqual(st, 400)


class TestEinladung(Basis):
    def test_nur_einmal(self):
        link = self.app.konto_anlegen('lena', 'spieler', 'Lena')
        self.assertTrue(link.startswith('https://app.opendarts.eu/login#einladung='))
        tok = link.split('einladung=')[1]
        st, j, _ = self.req('GET', '/api/einladung?token=' + tok)
        self.assertEqual((st, j), (200, {'konto': 'lena', 'anzeigename': 'Lena'}))
        self.assertEqual(self.req('POST', '/api/einladung', {'token': tok, 'passwort': 'geheim123'})[0], 200)
        self.assertEqual(self.req('POST', '/api/einladung', {'token': tok, 'passwort': 'anderes123'})[0], 404)
        self.assertEqual(self.req('GET', '/api/einladung?token=' + tok)[0], 404)

    def test_abgelaufen(self):
        link = self.app.konto_anlegen('lena', 'spieler')
        db = sqlite3.connect(self.db)
        db.execute('UPDATE einladungen SET laeuft_ab=1')
        db.commit()
        db.close()
        self.assertEqual(self.req('POST', '/api/einladung', {'token': link.split('=')[1], 'passwort': 'geheim123'})[0], 404)

    def test_neue_einladung_macht_alte_ungueltig(self):
        alt = self.app.konto_anlegen('lena', 'spieler').split('=')[1]
        neu = self.app.passwort_zuruecksetzen('lena').split('=')[1]
        self.assertEqual(self.req('GET', '/api/einladung?token=' + alt)[0], 404)
        self.assertEqual(self.req('GET', '/api/einladung?token=' + neu)[0], 200)

    def test_kommandozeile(self):
        os.environ['DARTS_DB'] = self.db
        os.environ['DARTS_BASIS_URL'] = 'https://app.opendarts.eu'
        try:
            aus = io.StringIO()
            with contextlib.redirect_stdout(aus):
                self.assertEqual(api.main(['konto-anlegen', '--name', 'tom', '--rolle', 'admin']), 0)
            self.assertTrue(aus.getvalue().strip().startswith('https://app.opendarts.eu/login#einladung='))
            aus = io.StringIO()
            with contextlib.redirect_stdout(aus):
                api.main(['konten'])
            self.assertIn('tom', aus.getvalue())
        finally:
            del os.environ['DARTS_DB'], os.environ['DARTS_BASIS_URL']


class TestSchutz(Basis):
    def test_csrf(self):
        tok = self.konto('lena')
        self.assertEqual(self.req('PUT', '/api/einstellungen/x01', {'a': 1}, cookie=tok, origin=None)[0], 403)
        self.assertEqual(self.req('PUT', '/api/einstellungen/x01', {'a': 1}, cookie=tok, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('PUT', '/api/einstellungen/x01', {'a': 1}, cookie=tok, typ='text/plain')[0], 403)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('PUT', '/api/einstellungen/x01', {'a': 1}, cookie=tok)[0], 200)

    def test_zu_gross(self):
        tok = self.konto('lena')
        st, _, _ = self.req('POST', '/api/spiele', roh=b'{"x":"' + b'a' * (api.MAX_BODY + 10) + b'"}', cookie=tok)
        self.assertEqual(st, 413)

    def test_verwaltung_nur_admin(self):
        admin = self.konto('tom', 'admin')
        lena = self.konto('lena')
        self.assertEqual(self.req('GET', '/api/verwaltung/konten', cookie=lena)[0], 403)
        self.assertEqual(self.req('POST', '/api/verwaltung/konten', {'name': 'x1', 'rolle': 'spieler'}, cookie=lena)[0], 403)
        st, j, _ = self.req('POST', '/api/verwaltung/konten', {'name': 'gast', 'rolle': 'spieler', 'anzeigename': 'Gast'}, cookie=admin)
        self.assertEqual(st, 201)
        self.assertIn('/login#einladung=', j['einladung'])
        self.assertEqual(self.req('POST', '/api/verwaltung/konten', {'name': 'gast', 'rolle': 'spieler'}, cookie=admin)[0], 409)
        st, j, _ = self.req('GET', '/api/verwaltung/konten', cookie=admin)
        self.assertEqual(sorted(k['name'] for k in j['konten']), ['gast', 'lena', 'tom'])
        # Deaktivieren beendet Sitzungen
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/lena', {'aktiv': False}, cookie=admin)[0], 200)
        self.assertEqual(self.req('GET', '/api/ich', cookie=lena)[0], 401)
        # Zurücksetzen gibt Einladung
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/gast', {'passwort_zuruecksetzen': True}, cookie=admin)
        self.assertIn('einladung', j)
        # Letzter Admin bleibt
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/tom', {'rolle': 'spieler'}, cookie=admin)[0], 409)

    def test_tiefes_json_gibt_400(self):
        tok = self.konto('lena')
        for pfad in ('/api/login', '/api/spiele'):
            st, j, _ = self.req('POST', pfad, roh=b'[' * 100000, cookie=tok)
            self.assertEqual((st, j['fehler']), (400, 'Body ist kein gültiges JSON.'), pfad)

    def test_einzelnes_surrogat_gibt_400(self):
        tok = self.konto('lena')
        sur = '\\ud800'   # im JSON-Text als Escape, lädt zu einem einzelnen Surrogat
        faelle = [
            ('POST', '/api/login', '{"name":"%s","passwort":"geheim123"}' % sur),
            ('POST', '/api/login', '{"name":"lena","passwort":"geheim%s"}' % sur),
            ('PUT', '/api/ich/passwort', '{"alt":"%s","neu":"neuesPasswort"}' % sur),
            ('POST', '/api/spiele', json.dumps(self.spiel([{'name': 'Lena', 'konto': 'lena'}])).replace('"Lena"', '"L%s"' % sur)),
        ]
        for methode, pfad, text in faelle:
            st, j, _ = self.req(methode, pfad, roh=text.encode(), cookie=tok)
            self.assertEqual((st, j['fehler']), (400, 'Body ist kein gültiges JSON.'), (pfad, text[:40]))
        # Gültige Paare (Emoji) und Umlaute bleiben erlaubt
        st, _, _ = self.req('POST', '/api/login', roh='{"name":"lena","passwort":"geheim\\ud83d\\ude00ä"}'.encode())
        self.assertEqual(st, 401)

    def test_rate_limit_spiele(self):
        tok = self.konto('lena')
        st = None
        for _ in range(api.SPIELE_PRO_MINUTE + 1):
            st, _, _ = self.req('POST', '/api/spiele', self.spiel([{'name': 'Lena', 'konto': 'lena'}]), cookie=tok)
        self.assertEqual(st, 429)

    def test_login_tabelle_voll_verdraengt_aeltesten(self):
        z = api.VerdraengenderZaehler(3)
        for i in range(3):
            self.assertTrue(z.erlaubt(f'k{i}', 60, 2))
        self.assertTrue(z.erlaubt('k0', 60, 2))   # k0 zuletzt benutzt, k1 ist jetzt der älteste
        self.assertTrue(z.erlaubt('neu', 60, 2))
        self.assertEqual(set(z.daten), {'k0', 'k2', 'neu'})
        self.assertLessEqual(len(z.daten), 3)
        for _ in range(50):
            self.assertTrue(z.erlaubt('flut%d' % _, 60, 2))
            self.assertLessEqual(len(z.daten), 3)

    def test_login_tabelle_limit_greift_weiter(self):
        z = api.VerdraengenderZaehler(3)
        self.assertTrue(z.erlaubt('a', 60, 2))
        self.assertTrue(z.erlaubt('a', 60, 2))
        self.assertFalse(z.erlaubt('a', 60, 2))   # Maximum erreicht
        for i in range(2):
            z.erlaubt(f'x{i}', 60, 2)
        self.assertFalse(z.erlaubt('a', 60, 2))   # a ist noch da, die Obergrenze ändert nichts am Zählstand
        self.assertEqual(len(z.daten), 3)

    def test_login_bei_voller_tabelle_neue_ip_darf_sich_anmelden(self):
        self.konto('lena', pw='geheim123')
        self.app.limits.max_schluessel = 5
        for i in range(20):
            self.app.limits.erlaubt(f'ip:flut{i}', 60, 2)
        self.assertEqual(len(self.app.limits.daten), 5)
        st, j, _ = self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'geheim123'}, kopf={'X-Real-IP': '10.77.0.1'})
        self.assertEqual((st, j['konto']), (200, 'lena'))
        self.assertLessEqual(len(self.app.limits.daten), 5)

    def test_mail_tabelle_voll_weist_weiter_ab(self):
        self.assertIsInstance(self.app.limits_mail, api.Zaehler)
        self.assertNotIsInstance(self.app.limits_mail, api.VerdraengenderZaehler)
        self.assertIsInstance(self.app.limits, api.VerdraengenderZaehler)
        self.app.limits_mail.max_schluessel = 2
        self.assertTrue(self.app.limits_mail.erlaubt('mail:global:a', 60, 5))
        self.assertTrue(self.app.limits_mail.erlaubt('b', 60, 5))
        self.assertFalse(self.app.limits_mail.erlaubt('c', 60, 5))
        self.assertIn('mail:global:a', self.app.limits_mail.daten)


class TestQuoten(Basis):
    """Tageslimit je Konto und Obergrenze für die DB-Größe (Befunde MITTEL)."""

    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom', 'admin', anzeige='Tom')
        self.lena = self.konto('lenamuster', anzeige='Lena')
        self.anna = self.konto('anna')

    def senden(self, tok, konto, anzahl):
        return [self.req('POST', '/api/spiele', self.spiel([{'name': konto, 'konto': konto}]), cookie=tok)[0] for _ in range(anzahl)]

    def test_konstanten(self):
        self.assertEqual((api.SPIELE_PRO_TAG, api.DB_MAX_BYTES), (200, 1024 ** 3))

    def test_tageslimit_je_konto(self):
        with mock.patch.object(api, 'SPIELE_PRO_TAG', 3):
            self.assertEqual(self.senden(self.lena, 'lenamuster', 3), [201, 201, 201])
            st, j, _ = self.req('POST', '/api/spiele', self.spiel([{'name': 'Lena', 'konto': 'lenamuster'}]), cookie=self.lena)
            self.assertEqual((st, j['fehler']), (429, 'Tageslimit für gespeicherte Spiele erreicht.'))
            self.assertEqual(self.senden(self.anna, 'anna', 1), [201])   # anderes Konto unberührt
            self.assertEqual(self.senden(self.tom, 'tom', 5), [201] * 5)   # Admin ausgenommen

    def test_tageslimit_wiederholung_desselben_spiels_ist_kein_neues(self):
        with mock.patch.object(api, 'SPIELE_PRO_TAG', 1):
            b = self.spiel([{'name': 'Lena', 'konto': 'lenamuster'}])
            self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.lena)[0], 201)
            st, j, _ = self.req('POST', '/api/spiele', b, cookie=self.lena)
            self.assertEqual((st, j['neu']), (200, False))   # Dublette bleibt idempotent, kein 429

    def test_tageslimit_rollierend(self):
        with mock.patch.object(api, 'SPIELE_PRO_TAG', 2):
            self.assertEqual(self.senden(self.lena, 'lenamuster', 2), [201, 201])
            self.assertEqual(self.senden(self.lena, 'lenamuster', 1), [429])
            db = self.app.db()
            db.execute('UPDATE spiele SET eingang=eingang-?', (api.SPIELE_TAG_DAUER + 1000,))
            db.close()
            self.assertEqual(self.senden(self.lena, 'lenamuster', 1), [201])   # älter als 24 h zählt nicht mehr

    def test_wuerfe_tageslimit(self):
        def mit_wuerfen(konto, anzahl):
            w = [{'nr': i, 'spieler': 0, 'x': 0, 'y': 0, 'n': 20, 'm': 1} for i in range(anzahl)]
            return self.req('POST', '/api/spiele', self.spiel([{'name': konto, 'konto': konto}], wuerfe=w), cookie={'lenamuster': self.lena, 'anna': self.anna, 'tom': self.tom}[konto])
        self.assertEqual(api.WUERFE_PRO_TAG, 20000)
        with mock.patch.object(api, 'WUERFE_PRO_TAG', 10):
            self.assertEqual(mit_wuerfen('lenamuster', 6)[0], 201)
            st, j, _ = mit_wuerfen('lenamuster', 5)       # 6 + 5 > 10
            self.assertEqual((st, j['fehler']), (429, 'Tageslimit für gespeicherte Spiele erreicht.'))
            self.assertEqual(mit_wuerfen('lenamuster', 4)[0], 201)   # genau 10 ist erlaubt
            self.assertEqual(mit_wuerfen('anna', 10)[0], 201)         # anderes Konto unberührt
            self.assertEqual(mit_wuerfen('tom', 15)[0], 201)         # Admin ausgenommen
            db = self.app.db()
            db.execute('UPDATE spiele SET eingang=eingang-?', (api.SPIELE_TAG_DAUER + 1000,))
            db.close()
            self.assertEqual(mit_wuerfen('lenamuster', 10)[0], 201)  # älter als 24 h zählt nicht mehr

    def test_db_voll_507_auf_schreibwegen(self):
        with mock.patch.object(api, 'DB_MAX_BYTES', 1):
            sp = self.spiel([{'name': 'Lena', 'konto': 'lenamuster'}])
            fehler = 'Speicher voll, bitte Admin informieren.'
            for methode, pfad, body, tok in (
                    ('POST', '/api/spiele', sp, self.lena),
                    ('PUT', '/api/einstellungen/x01', {'a': 1}, self.lena),
                    ('PUT', '/api/profil/x01', {'high': 5}, self.lena),
                    ('PUT', '/api/ich/bild', None, self.lena),
                    ('POST', '/api/online/einladen', {'an': 'anna', 'einstellungen': {}}, self.lena),
                    ('POST', '/api/registrieren', {}, None),
                    ('POST', '/api/registrieren/bestaetigen', {}, None)):
                st, j, _ = self.req(methode, pfad, body, cookie=tok, **({'roh': b'x', 'typ': 'application/octet-stream'} if body is None else {}))
                self.assertEqual((st, j and j.get('fehler')), (507, fehler), pfad)

    def test_db_voll_andere_wege_laufen_weiter(self):
        with mock.patch.object(api, 'DB_MAX_BYTES', 1):
            st, j, sc = self.req('POST', '/api/login', {'name': 'lenamuster', 'passwort': 'geheim123'})
            self.assertEqual((st, j['konto']), (200, 'lenamuster'))
            tok = self.token_aus(sc)
            self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[0], 200)
            self.assertEqual(self.req('GET', '/api/spiele', cookie=tok)[0], 200)
            self.assertEqual(self.req('DELETE', '/api/ich/bild', cookie=tok)[0], 200)
            st, _, sc = self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': 'neuesPasswort'}, cookie=tok)
            self.assertEqual(st, 200)
            self.assertEqual(self.req('GET', '/api/verwaltung/konten', cookie=self.tom)[0], 200)
            self.assertEqual(self.req('POST', '/api/verwaltung/konten', {'name': 'neuer', 'rolle': 'spieler'}, cookie=self.tom)[0], 201)
            self.assertEqual(self.req('POST', '/api/logout', cookie=self.token_aus(sc))[0], 200)

    def test_db_unter_grenze_schreibt_normal(self):
        self.assertEqual(self.senden(self.lena, 'lenamuster', 1), [201])
        db = self.app.db()
        self.addCleanup(db.close)
        self.app.speicher_pruefen(db)   # echte Größe liegt weit unter 1 GiB: kein Fehler


class TestSpiele(Basis):
    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom', 'admin', anzeige='Tom')
        self.lena = self.konto('lenamuster', anzeige='Lena')
        self.gast = self.konto('gast')

    def test_fremde_spiele_nicht_lesbar(self):
        b = self.spiel([{'name': 'Lena', 'konto': 'lenamuster'}, {'name': 'Bot', 'konto': None, 'bot': True, 'stufe': 60}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.lena)[0], 201)
        self.assertEqual(self.req('GET', '/api/spiele/' + b['id'], cookie=self.lena)[0], 200)
        self.assertEqual(self.req('GET', '/api/spiele/' + b['id'], cookie=self.tom)[0], 200)
        self.assertEqual(self.req('GET', '/api/spiele/' + b['id'], cookie=self.gast)[0], 404)
        self.assertEqual(self.req('GET', '/api/spiele', cookie=self.gast)[1]['spiele'], [])
        self.assertEqual(self.req('GET', '/api/spiele?konto=lenamuster', cookie=self.gast)[0], 403)
        self.assertEqual(self.req('GET', '/api/statistik?konto=lenamuster', cookie=self.gast)[0], 403)
        self.assertEqual(self.req('GET', '/api/wuerfe?konto=lenamuster', cookie=self.gast)[0], 403)   # Admin-Ansicht (profil.html?konto=): Nicht-Admins sehen nie fremde Würfe
        self.assertEqual(self.req('GET', '/api/wuerfe?konto=lenamuster', cookie=self.tom)[0], 200)
        self.assertEqual(len(self.req('GET', '/api/spiele?konto=lenamuster', cookie=self.tom)[1]['spiele']), 1)

    def test_senden_nur_beteiligt_oder_admin(self):
        b = self.spiel([{'name': 'Lena', 'konto': 'lenamuster'}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.gast)[0], 403)
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 201)
        self.assertEqual(self.req('POST', '/api/spiele', self.spiel([{'name': 'X', 'konto': 'gibtsnicht'}]), cookie=self.tom)[0], 400)

    def test_idempotent(self):
        b = self.spiel([{'name': 'Tom', 'konto': 'tom'}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[:2], (201, {'id': b['id'], 'neu': True}))
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[:2], (200, {'id': b['id'], 'neu': False}))
        self.assertEqual(len(self.req('GET', '/api/spiele', cookie=self.tom)[1]['spiele']), 1)

    def test_validierung(self):
        falsch = [
            self.spiel([{'name': 'Tom', 'konto': 'tom'}], spiel='poker'),
            self.spiel([{'name': 'Tom', 'konto': 'tom'}], sid='a b'),
            self.spiel([]),
            self.spiel([{'name': 'Tom', 'konto': 'tom'}], wuerfe=[{'nr': 0, 'spieler': 3, 'x': 0, 'y': 0, 'n': 20, 'm': 3}]),
            self.spiel([{'name': 'Tom', 'konto': 'tom'}], wuerfe=[{'nr': 0, 'spieler': 0, 'x': 0, 'y': 0, 'n': 25, 'm': 3}]),
            self.spiel([{'name': 'Tom', 'konto': 'tom'}], aufnahmen=[{'spieler': 0, 'nr': 0, 'summe': 181, 'darts': 3}]),
            self.spiel([{'name': 'Tom', 'konto': 'tom'}], start=5),
        ]
        for b in falsch:
            self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 400, b)

    def test_statistik_und_heatmap(self):
        wuerfe = [{'nr': 0, 'spieler': 0, 'x': 1, 'y': -100, 'n': 20, 'm': 3, 'aufnahme': 0},
                  {'nr': 1, 'spieler': 0, 'x': 2, 'y': -101, 'n': 20, 'm': 1, 'aufnahme': 0},
                  {'nr': 2, 'spieler': 0, 'x': 0, 'y': 0, 'n': 25, 'm': 2, 'aufnahme': 0},
                  {'nr': 3, 'spieler': 1, 'x': 50, 'y': 50, 'n': 0, 'm': 0}]
        summen = [95, 100, 129, 130, 140, 169, 170, 180, 89]
        aufn = [{'spieler': 0, 'nr': i, 'summe': s, 'darts': 3} for i, s in enumerate(summen)]
        aufn.append({'spieler': 0, 'nr': 99, 'summe': 180, 'darts': 3, 'bust': True})
        aufn.append({'spieler': 1, 'nr': 0, 'summe': 180, 'darts': 3})
        b = self.spiel([{'name': 'Tom', 'konto': 'tom', 'ergebnis': {'sieg': True, 'darts': 30, 'punkte': 501, 'doppel_darts': 4,
                                                                       'doppel_treffer': 1, 'hoechstes_finish': 81}},
                        {'name': 'Lena', 'konto': 'lenamuster', 'ergebnis': {'sieg': False, 'darts': 30, 'punkte': 400}}],
                       wuerfe=wuerfe, aufnahmen=aufn)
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
        # Lena sieht nur seine Würfe und Aufnahmen
        st, s2, _ = self.req('GET', '/api/statistik', cookie=self.lena)
        self.assertEqual(s2['gesamt']['felder'], {'MISS': 1})
        self.assertEqual(s2['gesamt']['aufnahmen']['baender']['170+'], 1)
        st, w, _ = self.req('GET', '/api/wuerfe?spiel=x01', cookie=self.tom)
        self.assertEqual((w['anzahl'], w['gekuerzt']), (3, False))
        self.assertEqual(len(w['wuerfe'][0]), 4)
        # Zeitraum ohne Spiele
        st, s3, _ = self.req('GET', '/api/statistik?von=2030-01-01', cookie=self.tom)
        self.assertEqual(s3['gesamt']['spiele'], 0)
        self.assertEqual(self.req('GET', '/api/statistik?von=morgen', cookie=self.tom)[0], 400)
        # Details
        st, d, _ = self.req('GET', '/api/spiele/' + b['id'], cookie=self.tom)
        self.assertEqual((len(d['wuerfe']), len(d['aufnahmen'])), (4, 11))

    def test_abstand_zum_doppel(self):
        # Ziel D16: Treffer (0), zwei daneben mit 12 und 30 mm; ein Wurf ohne Doppel-Ziel zählt nicht
        wuerfe = [{'nr': 0, 'spieler': 0, 'x': 0, 'y': 0, 'n': 16, 'm': 2, 'ziel': {'n': 16, 'm': 2}, 'abstand_mm': 0},
                  {'nr': 1, 'spieler': 0, 'x': 0, 'y': 0, 'n': 16, 'm': 1, 'ziel': {'n': 16, 'm': 2}, 'abstand_mm': 12},
                  {'nr': 2, 'spieler': 0, 'x': 0, 'y': 0, 'n': 0, 'm': 0, 'ziel': {'n': 16, 'm': 2}, 'abstand_mm': 30},
                  {'nr': 3, 'spieler': 0, 'x': 0, 'y': 0, 'n': 20, 'm': 1, 'ziel': {'n': 20, 'm': 3}, 'abstand_mm': 40},
                  {'nr': 4, 'spieler': 0, 'x': 0, 'y': 0, 'n': 20, 'm': 1}]
        b = self.spiel([{'name': 'Tom', 'konto': 'tom', 'ergebnis': {'darts': 5}}], wuerfe=wuerfe, spiel='121')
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
        # ungültig: Abstand ohne Ziel, Triple-Bull als Ziel, Abstand zu groß
        for w in ({'abstand_mm': 3}, {'ziel': {'n': 25, 'm': 3}}, {'ziel': {'n': 16, 'm': 2}, 'abstand_mm': 900}):
            x = dict({'nr': 0, 'spieler': 0, 'x': 0, 'y': 0, 'n': 1, 'm': 1}, **w)
            self.assertEqual(self.req('POST', '/api/spiele', self.spiel([{'name': 'Tom', 'konto': 'tom'}], wuerfe=[x]),
                                      cookie=self.tom)[0], 400, w)

    def test_schema_migration_von_1(self):
        # Alte DB mit Schema 1 bekommt die neuen Spalten (Schema 4 braucht die Tabelle konten, die es seit Schema 1 gibt)
        alt = os.path.join(self.tmp.name, 'alt.db')
        db = sqlite3.connect(alt)
        db.executescript("""CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
            CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL);
            CREATE TABLE wuerfe(spiel_id TEXT, konto TEXT, spieler_idx INTEGER, spieler_name TEXT, nr INTEGER, x REAL, y REAL,
              n INTEGER, m INTEGER, zeit INTEGER, aufnahme INTEGER, rest INTEGER, gecheckt INTEGER);
            CREATE TABLE sitzungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL, erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, zuletzt INTEGER NOT NULL);
            CREATE TABLE spiele(id TEXT PRIMARY KEY, gesendet_von TEXT NOT NULL, eingang INTEGER NOT NULL);
            INSERT INTO meta VALUES('schema','1');""")
        db.close()
        api.migriere(alt)
        db = sqlite3.connect(alt)
        spalten = [r[1] for r in db.execute('PRAGMA table_info(wuerfe)')]
        konten_spalten = [r[1] for r in db.execute('PRAGMA table_info(konten)')]
        stand = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0]
        db.close()
        self.assertIn('abstand_mm', spalten)
        self.assertIn('mail', konten_spalten)
        self.assertEqual(stand, '5')

    def test_schema_migration_von_2_fehlversuche_je_ip(self):
        alt = os.path.join(self.tmp.name, 'alt2.db')
        db = sqlite3.connect(alt)
        db.executescript("""CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
            CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL);
            CREATE TABLE fehlversuche(name TEXT PRIMARY KEY, anzahl INTEGER NOT NULL, gesperrt_bis INTEGER NOT NULL DEFAULT 0, zuletzt INTEGER NOT NULL);
            INSERT INTO fehlversuche VALUES('lena', 0, 99, 1);
            CREATE TABLE sitzungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL, erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, zuletzt INTEGER NOT NULL);
            CREATE TABLE spiele(id TEXT PRIMARY KEY, gesendet_von TEXT NOT NULL, eingang INTEGER NOT NULL);
            INSERT INTO meta VALUES('schema','2');""")
        db.close()
        api.migriere(alt)
        api.migriere(alt)   # zweiter Lauf ändert nichts
        db = sqlite3.connect(alt)
        spalten = [r[1] for r in db.execute('PRAGMA table_info(fehlversuche)')]
        pk = [r[1] for r in sorted(db.execute('PRAGMA table_info(fehlversuche)'), key=lambda r: r[5]) if r[5]]
        stand = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0]
        n = db.execute('SELECT COUNT(*) FROM fehlversuche').fetchone()[0]
        db.close()
        self.assertEqual((spalten, pk, stand, n), (['name', 'ip', 'anzahl', 'gesperrt_bis', 'zuletzt'], ['name', 'ip'], '5', 0))

    def test_einstellungen_und_profil(self):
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

    def test_konten_liste(self):
        # Die volle Liste sehen nur Admins; alle anderen bekommen nur das eigene Konto (Datenschutz bei Selbstregistrierung)
        st, j, _ = self.req('GET', '/api/konten', cookie=self.tom)
        self.assertEqual({k['name'] for k in j['konten']}, {'tom', 'lenamuster', 'gast'})
        self.assertNotIn('rolle', j['konten'][0])
        for tok, name in ((self.lena, 'lenamuster'), (self.gast, 'gast')):
            st, j, _ = self.req('GET', '/api/konten', cookie=tok)
            self.assertEqual((st, [k['name'] for k in j['konten']]), (200, [name]))
            self.assertNotIn('rolle', j['konten'][0])

    def test_unbekannter_pfad(self):
        self.assertEqual(self.req('GET', '/api/gibtsnicht', cookie=self.lena)[0], 404)
        self.assertEqual(self.req('DELETE', '/api/spiele', cookie=self.lena)[0], 405)

    def test_killer_wuerfe_landen_in_heatmap_und_statistik(self):
        """Killer meldet Einzelwürfe; sie kommen mit Koordinaten in /api/wuerfe an."""
        wuerfe = [{'nr': i, 'spieler': 0, 'x': 1.5 * i, 'y': -2.5, 'n': n, 'm': m} for i, (n, m) in enumerate(((20, 3), (19, 1), (0, 0)))]
        b = self.spiel([{'name': 'Tom', 'konto': 'tom'}, {'name': 'Lena', 'konto': 'lenamuster'}],
                       spiel='killer', modus='KLASSISCH', wuerfe=wuerfe)
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 201)
        st, w, _ = self.req('GET', '/api/wuerfe?spiel=killer', cookie=self.tom)
        self.assertEqual((st, w['anzahl'], w['gekuerzt'], len(w['wuerfe'])), (200, 3, False, 3))
        self.assertTrue(all(len(x) == 4 and x[0] is not None and x[1] is not None for x in w['wuerfe']))
        st, s, _ = self.req('GET', '/api/statistik?spiel=killer', cookie=self.tom)
        self.assertEqual((s['gesamt']['spiele'], s['gesamt']['wuerfe']), (1, 3))
        self.assertEqual(self.req('GET', '/api/wuerfe?spiel=killer', cookie=self.lena)[1]['anzahl'], 0)


class TestKoppeln(Basis):
    """Gerät koppeln: 9-stelliger Code am Handy erzeugen, am Kiosk ohne Passwort einlösen."""
    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom', 'admin', anzeige='Tom')
        self.code_ = None

    def erzeuge(self, cookie=None):
        st, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=cookie or self.tom)
        self.assertEqual(st, 200, j)
        return j['code']

    def loese(self, code, **kw):
        return self.req('POST', '/api/koppeln', {'code': code}, **kw)

    def falscher(self, echt):
        return '000000000' if echt != '000000000' else '111111111'

    def test_erzeugen_nur_angemeldet_und_mit_csrf(self):
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {})[0], 401)
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {}, cookie=self.tom, origin=None)[0], 403)
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {}, cookie=self.tom, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {}, cookie=self.tom, typ='text/plain')[0], 403)
        self.assertEqual(self.req('GET', '/api/ich/koppelcode', cookie=self.tom)[0], 405)
        st, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.tom)
        self.assertEqual(st, 200)
        self.assertRegex(j['code'], r'^[0-9]{9}$')
        self.assertEqual(j['gueltig_s'], 120)

    def test_code_liegt_nur_als_hash_in_der_db(self):
        code = self.erzeuge()
        db = sqlite3.connect(self.db)
        zeilen = db.execute('SELECT konto, code_hash, laeuft_ab - erstellt FROM koppelcodes').fetchall()
        meta = [r[0] for r in db.execute("SELECT wert FROM meta WHERE schluessel NOT IN ('schema', 'schema_profil', 'captcha_schluessel', 'gast_pfeffer')")]
        db.close()
        self.assertEqual(len(zeilen), 1)
        self.assertEqual((zeilen[0][0], len(zeilen[0][1]), zeilen[0][2]), ('tom', 64, 120000))
        self.assertNotEqual(zeilen[0][1], code)
        self.assertEqual(zeilen[0][1], self.app.koppel_hash(code))
        self.assertNotEqual(self.app.koppel_hash(code), api.hashlib.sha256(code.encode()).hexdigest(), 'mit Pfeffer, nicht nur sha256')
        self.assertEqual(len(meta), 1)

    def test_einloesen_ergibt_dauerhafte_sitzung_ohne_adminrolle(self):
        lena = self.konto('lena', 'spieler', anzeige='Lena')
        for cookie, name in ((self.tom, 'tom'), (lena, 'lena')):
            rolle = 'spieler'   # auch das Gerät eines Admin-Kontos meldet keine Admin-Rolle
            code = self.erzeuge(cookie)
            st, j, sc = self.loese(code)   # ohne Cookie: am Kiosk ist niemand angemeldet
            self.assertEqual((st, j['konto'], j['rolle']), (200, name, rolle))
            self.assertIn('Max-Age=34560000', sc)
            self.assertIn('HttpOnly', sc)
            kiosk = self.token_aus(sc)
            st, j, _ = self.req('GET', '/api/ich', cookie=kiosk)
            self.assertEqual((st, j['konto'], j['rolle'], j['admin']), (200, name, rolle, False))
            self.assertTrue(j['geraet'])
            db = sqlite3.connect(self.db)
            dauer = db.execute('SELECT laeuft_ab - zuletzt FROM sitzungen WHERE token_hash=?', (api.sha(kiosk),)).fetchone()[0]
            db.close()
            self.assertGreater(dauer, 90 * 365 * 24 * 3600 * 1000)
        # Kiosk als Spieler hat keine Admin-Rechte
        self.assertEqual(self.req('GET', '/api/verwaltung/konten', cookie=kiosk)[0], 403)

    def test_einloesen_braucht_csrf(self):
        code = self.erzeuge()
        self.assertEqual(self.loese(code, origin=None)[0], 403)
        self.assertEqual(self.loese(code, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('POST', '/api/koppeln', roh=b'code=' + code.encode(), typ='application/x-www-form-urlencoded')[0], 403)
        self.assertEqual(self.loese(code)[0], 200, 'Fehlversuche ohne CSRF verbrauchen den Code nicht')

    def test_admin_beendet_gekoppelte_sitzung(self):
        lena = self.konto('lena', 'spieler')
        _, _, sc = self.loese(self.erzeuge(lena))
        kiosk = self.token_aus(sc)
        self.assertEqual(self.req('GET', '/api/ich', cookie=kiosk)[0], 200)
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/lena', {'sitzungen_beenden': True}, cookie=self.tom)
        self.assertEqual((st, j.get('sitzungen_beendet')), (200, True))
        self.assertEqual(self.req('GET', '/api/ich', cookie=kiosk)[0], 401)

    def test_ablauf_nach_zwei_minuten(self):
        code = self.erzeuge()
        t0 = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=t0 + 121000):
            st, _, sc = self.loese(code)
        self.assertEqual((st, sc), (401, None))
        neu = self.erzeuge()
        t1 = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=t1 + 119000):
            self.assertEqual(self.loese(neu)[0], 200)
        # Grenze: genau 2 Minuten sind schon vorbei
        dritter = self.erzeuge()
        t2 = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=t2 + 120000):
            self.assertEqual(self.loese(dritter)[0], 401)

    def test_zweimal_einloesen_geht_nicht(self):
        code = self.erzeuge()
        self.assertEqual(self.loese(code)[0], 200)
        self.assertEqual(self.loese(code)[0], 401)

    def test_parallel_einloesen_nur_einmal(self):
        code = self.erzeuge()
        ergebnisse, sperre = [], threading.Barrier(8)

        def los(i):
            sperre.wait()
            ergebnisse.append(self.loese(code, kopf={'X-Real-IP': f'10.1.0.{i}'})[0])
        faeden = [threading.Thread(target=los, args=(i,)) for i in range(8)]
        for f in faeden:
            f.start()
        for f in faeden:
            f.join()
        self.assertEqual(sorted(ergebnisse), [200] + [401] * 7)
        db = sqlite3.connect(self.db)
        n = db.execute("SELECT COUNT(*) FROM sitzungen WHERE konto='tom'").fetchone()[0]
        db.close()
        self.assertEqual(n, 2, 'Anmeldung am Handy plus genau eine gekoppelte Sitzung')

    def test_dos_fehlversuche_entwerten_keinen_code(self):
        # Ein Angreifer ohne Konto rät von vielen IPs; die echten Codes bleiben gültig (früher: 5 Fehlversuche töteten alle)
        lena = self.konto('lena', 'spieler')
        c1, c2 = self.erzeuge(), self.erzeuge(lena)
        for i in range(40):
            self.assertEqual(self.loese(self.falscher(c1), kopf={'X-Real-IP': f'5.5.{i}.1'})[0], 401)
        st1, j1, _ = self.loese(c1, kopf={'X-Real-IP': '4.4.4.1'})
        st2, j2, _ = self.loese(c2, kopf={'X-Real-IP': '4.4.4.2'})
        self.assertEqual((st1, j1['konto'], st2, j2['konto']), (200, 'tom', 200, 'lena'))
        db = sqlite3.connect(self.db)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM koppelcodes').fetchone()[0], 2, 'Codes bleiben stehen (als benutzt markiert)')
        spalten = [r[1] for r in db.execute('PRAGMA table_info(koppelcodes)')]
        db.close()
        self.assertNotIn('versuche', spalten)

    def test_viele_fehlversuche_von_einer_ip_lassen_andere_ip_zu(self):
        code = self.erzeuge()
        for _ in range(api.KOPPEL_IP_MAX):
            self.assertEqual(self.loese(self.falscher(code), kopf={'X-Real-IP': '8.8.8.8'})[0], 401)
        self.assertEqual(self.loese(self.falscher(code), kopf={'X-Real-IP': '8.8.8.8'})[0], 429)
        self.assertEqual(self.loese(code, kopf={'X-Real-IP': '8.8.4.4'})[0], 200)

    def test_ip_limit(self):
        code = self.erzeuge()
        for i in range(api.KOPPEL_IP_MAX):
            self.assertEqual(self.loese('12345678' + str(i), kopf={'X-Real-IP': '8.8.8.8'})[0], 401)
        st, _, sc = self.loese(code, kopf={'X-Real-IP': '8.8.8.8'})
        self.assertEqual((st, sc), (429, None))
        neu = self.erzeuge()   # eine andere IP ist nicht betroffen
        self.assertEqual(self.loese(neu, kopf={'X-Real-IP': '8.8.4.4'})[0], 200)

    def test_globales_budget_nur_fuer_fehlversuche(self):
        self.assertEqual(api.KOPPEL_FEHL_MAX, 600)
        with mock.patch.object(api, 'KOPPEL_FEHL_MAX', 5):
            # Erfolge verbrauchen nichts: mehr Einlösungen als das Budget groß ist gehen durch
            for i in range(8):
                self.assertEqual(self.loese(self.erzeuge(), kopf={'X-Real-IP': f'3.3.{i}.1'})[0], 200)
            # fünf Fehlversuche von fünf IPs leeren das Budget
            for i in range(5):
                self.assertEqual(self.loese('123456789', kopf={'X-Real-IP': f'7.7.{i}.1'})[0], 401)
            code = self.erzeuge()
            st, _, sc = self.loese(code, kopf={'X-Real-IP': '6.6.6.6'})
            self.assertEqual((st, sc), (429, None))
            self.assertNotIn('kp:6.6.6.6', self.app.limits.daten, 'das IP-Limit zählt nicht mit, wenn das globale Budget greift')
            # Fehlversuche zählen im Budget weiter nicht über das Maximum hinaus; nach dem Fenster geht es wieder
            with mock.patch.object(api, 'KOPPEL_FEHL_FENSTER', 0):
                self.assertEqual(self.loese(code, kopf={'X-Real-IP': '6.6.6.6'})[0], 200)

    def test_ungueltiges_format_verbraucht_kein_budget(self):
        for _ in range(5):
            self.assertEqual(self.req('POST', '/api/koppeln', {'code': 'abc'}, kopf={'X-Real-IP': '2.2.2.2'})[0], 400)
        self.assertNotIn('kpf:*', self.app.limits_global.daten)

    def test_flut_in_login_tabelle_verdraengt_globales_budget_nicht(self):
        self.assertEqual(self.loese('123456789', kopf={'X-Real-IP': '7.7.7.1'})[0], 401)
        self.app.limits.max_schluessel = 1   # Login-Tabelle verdrängt ab jetzt bei jedem neuen Schlüssel
        for i in range(5):
            self.app.limits.erlaubt(f'ip:9.9.9.{i}', 60, 5)
        self.assertEqual(len(self.app.limits_global.daten['kpf:*']), 1)

    def test_neuer_code_macht_alten_ungueltig(self):
        alt = self.erzeuge()
        neu = self.erzeuge()
        self.assertNotEqual(alt, neu)
        db = sqlite3.connect(self.db)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM koppelcodes').fetchone()[0], 1)
        db.close()
        self.assertEqual(self.loese(alt)[0], 401)
        self.assertEqual(self.loese(neu)[0], 200)

    def test_code_ist_unter_offenen_eindeutig(self):
        lena = self.konto('lena', 'spieler')
        with mock.patch.object(api.secrets, 'randbelow', side_effect=[5, 5, 7]):
            c1, c2 = self.erzeuge(), self.erzeuge(lena)
        self.assertEqual((c1, c2), ('000000005', '000000007'))
        _, j, _ = self.loese(c2)
        self.assertEqual(j['konto'], 'lena')

    def test_ungueltige_eingabe(self):
        for body in ({}, {'code': 123456789}, {'code': '12345678'}, {'code': '1234567890'}, {'code': '123456'}, {'code': 'abcdefghi'}, {'code': None},
                     {'code': '12 34 56 78 x'}, {'code': '1' * 40}):
            self.assertEqual(self.req('POST', '/api/koppeln', body)[0], 400, body)
        self.assertEqual(self.req('POST', '/api/koppeln', roh=b'[1]')[0], 400)

    def test_eingabe_mit_leerzeichen_und_bindestrichen(self):
        for form in (lambda c: f'{c[:3]} {c[3:6]} {c[6:]}', lambda c: f'{c[:3]}-{c[3:6]}-{c[6:]}', lambda c: f' {c[:3]} - {c[3:6]}-{c[6:]}\t'):
            self.assertEqual(self.loese(form(self.erzeuge()))[0], 200)

    def test_geraetesitzung_ist_erkennbar(self):
        self.loese(self.erzeuge(), kopf={'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) ' + 'x' * 100 + '<script>alert(1)</script>'})
        db = sqlite3.connect(self.db)
        zeilen = db.execute("SELECT art, geraet, erstellt FROM sitzungen WHERE konto='tom' ORDER BY art").fetchall()
        db.close()
        self.assertEqual([z[0] for z in zeilen], ['geraet', 'login'])
        self.assertEqual(len(zeilen[0][1]), 60)
        self.assertTrue(zeilen[0][1].startswith('Mozilla/5.0 (X11; Linux x86_64) xxx'))
        self.assertIsNone(zeilen[1][1], 'Login-Sitzung bekommt keine Gerätebezeichnung')
        self.assertGreater(zeilen[0][2], 0)
        self.assertEqual(api.geraet_name(None), 'Unbekanntes Gerät')
        self.assertEqual(api.geraet_name('A\r\nB\x00  C'), 'A B C')

    def test_geraeteliste_ohne_token_und_nur_eigene(self):
        lena = self.konto('lena', 'spieler')
        _, _, sc = self.loese(self.erzeuge(), kopf={'User-Agent': 'KioskBrowser/1'})
        kiosk = self.token_aus(sc)
        self.loese(self.erzeuge(lena), kopf={'User-Agent': 'LenaPC'})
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

    def test_einzelwiderruf_nur_dieses_geraet(self):
        _, _, s1 = self.loese(self.erzeuge(), kopf={'User-Agent': 'Kiosk A'})
        _, _, s2 = self.loese(self.erzeuge(), kopf={'User-Agent': 'Kiosk B'})
        k1, k2 = self.token_aus(s1), self.token_aus(s2)
        liste = self.req('GET', '/api/ich/geraete', cookie=self.tom)[1]['geraete']
        id_a = [g['id'] for g in liste if g['geraet'] == 'Kiosk A'][0]
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': id_a}, cookie=self.tom)[0:2], (200, {'ok': True}))
        self.assertEqual(self.req('GET', '/api/ich', cookie=k1)[0], 401)
        self.assertEqual(self.req('GET', '/api/ich', cookie=k2)[0], 200)
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.tom)[0], 200)
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': id_a}, cookie=self.tom)[0], 404, 'zweimal geht nicht')

    def test_kein_fremdes_abmelden(self):
        lena = self.konto('lena', 'spieler')
        _, _, sc = self.loese(self.erzeuge(), kopf={'User-Agent': 'Nutzers Kiosk'})
        kiosk = self.token_aus(sc)
        id_timo = self.req('GET', '/api/ich/geraete', cookie=kiosk)[1]['geraete'][0]['id']
        st, j, _ = self.req('POST', '/api/ich/geraete/abmelden', {'id': id_timo}, cookie=lena)
        self.assertEqual(st, 404)
        self.assertEqual(self.req('GET', '/api/ich', cookie=kiosk)[0], 200, 'Nutzers Gerät ist weiter angemeldet')
        # Login-Sitzungen sind über die Geräte-ID nie erreichbar (auch nicht die eigene)
        db = sqlite3.connect(self.db)
        login_id = db.execute("SELECT substr(token_hash,1,16) FROM sitzungen WHERE konto='lena' AND art='login'").fetchone()[0]
        db.close()
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': login_id}, cookie=lena)[0], 404)
        self.assertEqual(self.req('GET', '/api/ich', cookie=lena)[0], 200)

    def test_abmelden_braucht_csrf_und_gueltige_id(self):
        self.loese(self.erzeuge())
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

    def test_geraetesitzung_eines_admin_ist_kein_admin(self):
        _, _, sc = self.loese(self.erzeuge())
        kiosk = self.token_aus(sc)
        st, j, _ = self.req('GET', '/api/ich', cookie=kiosk)
        self.assertEqual((st, j['rolle'], j['admin'], j['geraet']), (200, 'spieler', False, True))
        st, j, _ = self.req('GET', '/api/ich', cookie=self.tom)
        self.assertEqual((j['rolle'], j['admin'], j['geraet']), ('admin', True, False), 'die Login-Sitzung bleibt Admin')
        for methode, pfad, body in (('GET', '/api/verwaltung/konten', None), ('POST', '/api/verwaltung/konten', {'name': 'x1', 'rolle': 'spieler'}),
                                    ('PUT', '/api/verwaltung/konten/tom', {'anzeigename': 'X'}), ('DELETE', '/api/verwaltung/konten/tom', None)):
            self.assertEqual(self.req(methode, pfad, body, cookie=kiosk)[0], 403, pfad)
        self.assertEqual(self.req('GET', '/api/verwaltung/konten', cookie=self.tom)[0], 200)
        # kein weiteres Gerät koppeln, keine Geräte abmelden
        self.assertEqual(self.req('POST', '/api/ich/koppelcode', {}, cookie=kiosk)[0], 403)
        gid = self.req('GET', '/api/ich/geraete', cookie=kiosk)[1]['geraete'][0]['id']
        self.assertEqual(self.req('POST', '/api/ich/geraete/abmelden', {'id': gid}, cookie=kiosk)[0], 403)
        self.assertEqual(self.req('GET', '/api/ich', cookie=kiosk)[0], 200, 'die Sitzung bleibt bestehen')
        self.assertEqual(sqlite3.connect(self.db).execute('SELECT COUNT(*) FROM koppelcodes WHERE benutzt=0').fetchone()[0], 0)

    def test_geraetesitzung_spielt_online_und_sieht_profil(self):
        """Die Rolle spieler der Gerätesitzung darf den Kiosk nicht einschränken: Spiel, Statistik, Profil, Freunde, Online-Match."""
        lena = self.konto('lenamuster', anzeige='Lena')
        _, _, sc = self.loese(self.erzeuge())
        kiosk = self.token_aus(sc)
        b = self.spiel([{'name': 'Tom', 'konto': 'tom'}, {'name': 'Bot', 'konto': None, 'bot': True, 'stufe': 60}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=kiosk)[0], 201)
        self.assertEqual(self.req('GET', '/api/spiele/' + b['id'], cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/spiele', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/statistik', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/konten/tom', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/ich/profil', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/freunde', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=kiosk)[0], 202)
        self.assertEqual(self.req('POST', '/api/freunde/tom/annehmen', {}, cookie=lena)[0], 200)   # Einladungen gehen nur an Freunde
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen':
                            {'start': 170, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}}, cookie=kiosk)
        self.assertEqual(st, 201, j)
        mid = j['id']
        self.assertEqual(self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=lena)[0], 200)
        self.assertEqual(self.req('GET', f'/api/online/{mid}', cookie=kiosk)[0], 200)
        self.assertEqual(self.req('GET', '/api/online/offen', cookie=kiosk)[0], 200)

    def test_ungueltiger_real_ip_faellt_auf_echte_adresse_zurueck(self):
        puffer = io.StringIO()
        with mock.patch.object(sys, 'stderr', puffer):
            for wert in ('evil FAKE log', 'nicht-ip', '999.1.1.1', '1.2.3.4, 5.6.7.8'):
                _, _, sc = self.loese(self.erzeuge(), kopf={'X-Real-IP': wert})
                self.assertIsNotNone(sc, wert)
        log = puffer.getvalue()
        self.assertEqual(log.count('koppeln ok konto=tom ip=127.0.0.1\n'), 4, log)
        for wert in ('evil', 'FAKE', 'nicht-ip', '999.1.1.1', '5.6.7.8'):
            self.assertNotIn(wert, log)

    def test_protokoll_ohne_code_und_token(self):
        puffer = io.StringIO()
        with mock.patch.object(sys, 'stderr', puffer):
            code = self.erzeuge()
            _, _, sc = self.loese(code, kopf={'X-Real-IP': '4.3.2.1'})
            self.loese(self.falscher(code), kopf={'X-Real-IP': '4.3.2.2'})
        log = puffer.getvalue()
        self.assertIn('koppelcode erzeugt konto=tom\n', log)
        self.assertIn('koppeln ok konto=tom ip=4.3.2.1\n', log)
        self.assertIn('koppeln fehl ip=4.3.2.2\n', log)
        self.assertNotIn(code, log)
        self.assertNotIn(self.falscher(code), log)
        self.assertNotIn(self.token_aus(sc), log)
        self.assertNotIn(self.tom, log)

    def test_logout_loescht_offene_codes(self):
        code = self.erzeuge()
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.tom)[0], 200)
        db = sqlite3.connect(self.db)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM koppelcodes WHERE benutzt=0').fetchone()[0], 0)
        db.close()
        self.assertEqual(self.loese(code)[0], 401)

    def test_pfeffer_fehlt_klare_meldung(self):
        db = sqlite3.connect(self.db)
        db.execute("DELETE FROM meta WHERE schluessel='koppel_pfeffer'")
        db.commit()
        db.close()
        with self.assertRaises(api.Fehler) as ctx:
            api.App(self.db, [ORIGIN])
        self.assertIn('Pfeffer', ctx.exception.text)

    def test_passwortwechsel_und_deaktivieren_loeschen_offenen_code(self):
        code = self.erzeuge()
        st, _, sc = self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': 'anderes1234'}, cookie=self.tom)
        self.assertEqual(st, 200)
        self.tom = self.token_aus(sc)   # der Wechsel beendet alle alten Sitzungen
        self.assertEqual(self.loese(code)[0], 401)
        lena = self.konto('lena', 'spieler')
        code = self.erzeuge(lena)
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/lena', {'aktiv': False}, cookie=self.tom)[0], 200)
        self.assertEqual(self.loese(code)[0], 401)

    def test_schema_migration_von_3(self):
        alt = os.path.join(self.tmp.name, 'alt3.db')
        db = sqlite3.connect(alt)
        db.executescript("""CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
            CREATE TABLE konten(name TEXT PRIMARY KEY);
            CREATE TABLE sitzungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
              erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, zuletzt INTEGER NOT NULL);
            INSERT INTO konten VALUES('tom');
            INSERT INTO sitzungen VALUES('abc','tom',1,2,3);
            CREATE TABLE spiele(id TEXT PRIMARY KEY, gesendet_von TEXT NOT NULL, eingang INTEGER NOT NULL);
            INSERT INTO meta VALUES('schema','3');""")
        db.close()
        api.migriere(alt)
        db = sqlite3.connect(alt)
        pfeffer = db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()[0]
        spalten = [r[1] for r in db.execute('PRAGMA table_info(koppelcodes)')]
        sitz_spalten = [r[1] for r in db.execute('PRAGMA table_info(sitzungen)')]
        alte_sitzung = db.execute("SELECT art, geraet, erstellt FROM sitzungen WHERE token_hash='abc'").fetchone()
        db.close()
        api.migriere(alt)   # zweiter Lauf ändert nichts und scheitert nicht
        db = sqlite3.connect(alt)
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()[0], pfeffer)
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0], '5')
        schluessel = db.execute("SELECT wert FROM meta WHERE schluessel='captcha_schluessel'").fetchone()[0]
        konten_spalten = [r[1] for r in db.execute('PRAGMA table_info(konten)')]
        mailcode_spalten = [r[1] for r in db.execute('PRAGMA table_info(mailcodes)')]
        captcha_spalten = [r[1] for r in db.execute('PRAGMA table_info(captcha_benutzt)')]
        db.close()
        self.assertEqual(api.SCHEMA, 5)
        self.assertEqual(len(pfeffer), 64)
        self.assertEqual(len(schluessel), 64)
        self.assertNotEqual(pfeffer, schluessel, 'Koppel-Pfeffer und Captcha-Schlüssel bleiben getrennt')
        self.assertIn('mail', konten_spalten)
        self.assertEqual(mailcode_spalten, ['zweck', 'mail', 'code_hash', 'versuche', 'laeuft_ab', 'daten'])
        self.assertEqual(captcha_spalten, ['challenge', 'laeuft_ab'])
        self.assertEqual(spalten, ['konto', 'code_hash', 'erstellt', 'laeuft_ab', 'benutzt'])
        self.assertEqual(sitz_spalten[-2:], ['art', 'geraet'])
        self.assertEqual(tuple(alte_sitzung), ('login', None, 1), 'bestehende Sitzungen bleiben Login-Sitzungen')

    def test_frische_db_hat_schema_5_mit_beiden_schluesseln(self):
        db = sqlite3.connect(self.db)
        stand = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0]
        pfeffer = db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()[0]
        schluessel = db.execute("SELECT wert FROM meta WHERE schluessel='captcha_schluessel'").fetchone()[0]
        tabellen = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        db.close()
        self.assertEqual(stand, '5')
        self.assertNotEqual(pfeffer, schluessel)
        self.assertLessEqual({'koppelcodes', 'mailcodes', 'captcha_benutzt'}, tabellen)
        self.assertNotEqual(self.app.pfeffer, self.app.schluessel)

    def test_frische_db_hat_gleiche_sitzungsspalten(self):
        db = sqlite3.connect(self.db)
        spalten = [r[1] for r in db.execute('PRAGMA table_info(sitzungen)')]
        db.close()
        self.assertEqual(spalten, ['token_hash', 'konto', 'erstellt', 'laeuft_ab', 'zuletzt', 'art', 'geraet'])


if __name__ == '__main__':
    unittest.main()
