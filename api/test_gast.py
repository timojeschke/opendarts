# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests für „Mitspieler mit Konto“ (api/gast.py): Code, Annahme, Freigabe, Spiele im Gastkonto, Schutz gegen Raten.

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
from test_registrierung import MailBasis  # noqa: E402

MINUTE = 60 * 1000


class GastBasis(Basis):
    """Gastgeber `wirt` (Nicht-Admin, damit die Admin-Ausnahme nichts verdeckt) und Gast `lena`."""
    def setUp(self):
        super().setUp()
        self.wirt = self.konto('wirt', 'spieler', anzeige='Wirt')
        self.lena = self.konto('lena', 'spieler', anzeige='Lena')

    def code(self, cookie=None):
        st, j, _ = self.req('POST', '/api/gast/code', {}, cookie=cookie or self.wirt)
        self.assertEqual(st, 200, j)
        return j['code']

    def annehmen(self, code, cookie=None, **kw):
        return self.req('POST', '/api/gast/annehmen', {'code': code}, cookie=cookie or self.lena, **kw)

    def verbinden(self):
        """Gast nimmt einen frischen Code des Wirts an."""
        st, j, _ = self.annehmen(self.code())
        self.assertEqual(st, 200, j)
        return j

    def spiel_mit_gast(self):
        return self.spiel([{'name': 'Wirt', 'konto': 'wirt'}, {'name': 'Lena', 'konto': 'lena'}])

    def konten_des_wirts(self):
        st, j, _ = self.req('GET', '/api/konten', cookie=self.wirt)
        self.assertEqual(st, 200, j)
        return [k['name'] for k in j['konten']]

    def konten_im_spiel(self, spiel_id):
        db = sqlite3.connect(self.db)
        try:
            return {r[0] for r in db.execute('SELECT konto FROM spiel_konten WHERE spiel_id=?', (spiel_id,))}
        finally:
            db.close()

    def kiosk(self, konto_cookie):
        """Gekoppeltes Gerät (Gerätesitzung) eines Kontos."""
        _, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=konto_cookie)
        st, _, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        self.assertEqual(st, 200)
        return self.token_aus(sc)


class TestGastGutfall(GastBasis):
    def test_code_annehmen_status_konten_und_spiel_im_gastkonto(self):
        st, j, _ = self.req('POST', '/api/gast/code', {}, cookie=self.wirt)
        self.assertEqual((st, j['gueltig_s']), (200, 180))
        self.assertRegex(j['code'], r'^[0-9]{9}$')
        code = j['code']
        st, j, _ = self.req('GET', '/api/gast/code', cookie=self.wirt)
        self.assertEqual((st, j['gast']), (200, None))
        self.assertTrue(0 < j['gueltig_s'] <= 180)

        t0 = api.jetzt()
        st, j, _ = self.annehmen(code)
        self.assertEqual((st, j['gastgeber']), (200, {'name': 'wirt', 'anzeigename': 'Wirt'}))
        self.assertAlmostEqual(j['bis'], t0 + 12 * 3600 * 1000, delta=5000)

        st, j, _ = self.req('GET', '/api/gast/code', cookie=self.wirt)
        self.assertEqual((st, j), (200, {'gast': {'name': 'lena', 'anzeigename': 'Lena'}, 'gueltig_s': 0}))
        self.assertEqual(self.konten_des_wirts(), ['wirt', 'lena'])

        b = self.spiel_mit_gast()
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.wirt)[0], 201)
        self.assertEqual(self.konten_im_spiel(b['id']), {'wirt', 'lena'})
        st, j, _ = self.req('GET', '/api/spiele', cookie=self.lena)
        self.assertEqual([s['id'] for s in j['spiele']], [b['id']], 'das Spiel steht in der Statistik des Gastes')

    def test_freigaben_des_gastes_listen_bis_ende_der_kulanz(self):
        self.verbinden()
        st, j, _ = self.req('GET', '/api/gast/freigaben', cookie=self.lena)
        self.assertEqual(st, 200)
        self.assertEqual([(f['gastgeber'], f['anzeigename']) for f in j['freigaben']], [('wirt', 'Wirt')])
        self.assertGreater(j['freigaben'][0]['bis'], api.jetzt())
        nach_ablauf = api.jetzt() + gast.GAST_FREIGABE_DAUER + MINUTE
        with mock.patch.object(api, 'jetzt', return_value=nach_ablauf):
            self.assertEqual(len(self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1]['freigaben']), 1, 'in der Kulanz sichtbar, damit der Gast beenden kann')
        with mock.patch.object(api, 'jetzt', return_value=nach_ablauf + gast.GAST_KULANZ):
            self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1], {'freigaben': []})

    def test_freigabe_ist_fuer_dritte_unsichtbar(self):
        self.verbinden()
        dritter = self.konto('dritter', anzeige='Dritter')
        self.assertEqual(self.req('GET', '/api/konten', cookie=dritter)[1]['konten'], [{'name': 'dritter', 'anzeigename': 'Dritter'}])
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=dritter)[0], 404)
        self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=dritter)[1], {'freigaben': []})

    def test_gast_ist_nur_ein_weg_nicht_umgekehrt(self):
        self.verbinden()
        b = self.spiel([{'name': 'Lena', 'konto': 'lena'}, {'name': 'Wirt', 'konto': 'wirt'}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.lena)[0], 201)
        self.assertEqual(self.konten_im_spiel(b['id']), {'lena'}, 'der Gast darf das Konto des Wirts nicht beschreiben')

    def test_neuer_code_ersetzt_den_alten(self):
        alt = self.code()
        neu = self.code()
        self.assertNotEqual(alt, neu)
        db = sqlite3.connect(self.db)
        anzahl = db.execute('SELECT COUNT(*) FROM gastcodes').fetchone()[0]
        db.close()
        self.assertEqual(anzahl, 1)
        self.assertEqual(self.annehmen(alt)[0], 401)
        self.assertEqual(self.annehmen(neu)[0], 200)

    def test_geraet_des_gastgebers_darf_erzeugen_und_lesen(self):
        geraet = self.kiosk(self.wirt)
        code = self.code(geraet)
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=geraet)[1]['gast'], None)
        self.assertEqual(self.annehmen(code)[0], 200)
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=geraet)[1]['gast']['name'], 'lena')
        b = self.spiel_mit_gast()
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=geraet)[0], 201)
        self.assertEqual(self.konten_im_spiel(b['id']), {'wirt', 'lena'})
        self.assertEqual(self.req('GET', '/api/konten', cookie=geraet)[1]['konten'][-1]['name'], 'lena')

    def test_eingabeformen_des_codes(self):
        formen = {'mit Leerzeichen': lambda c: f'{c[:3]} {c[3:6]} {c[6:]}', 'mit Bindestrichen': lambda c: f'{c[:3]}-{c[3:6]}-{c[6:]}',
                  'gemischt': lambda c: f' {c[:3]} - {c[3:6]}-{c[6:]}\t'}
        for name, form in formen.items():
            with self.subTest(name):
                self.assertEqual(self.annehmen(form(self.code()))[0], 200)


class TestGastOhneFreigabe(GastBasis):
    def test_ohne_oder_mit_beendeter_oder_abgelaufener_freigabe_bleibt_nur_der_name(self):
        def ohne(self_):
            pass

        def beendet(self_):
            self_.verbinden()
            self.assertEqual(self_.req('DELETE', '/api/gast/freigaben/wirt', cookie=self_.lena)[0], 204)

        def code_nur_erzeugt(self_):
            self_.code()   # Code liegt offen, der Gast hat aber nicht angenommen

        for name, vorbereitung in (('keine Freigabe', ohne), ('Freigabe beendet', beendet), ('Code nicht angenommen', code_nur_erzeugt)):
            with self.subTest(name):
                vorbereitung(self)
                b = self.spiel_mit_gast()
                self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.wirt)[0], 201)
                self.assertEqual(self.konten_im_spiel(b['id']), {'wirt'})
                self.assertEqual(self.konten_des_wirts(), ['wirt'])

    def test_nach_ablauf_und_kulanz_zaehlt_die_freigabe_nicht_mehr(self):
        bis = self.verbinden()['bis']
        spaeter = bis + gast.GAST_KULANZ + MINUTE
        b = self.spiel_mit_gast()
        with mock.patch.object(api, 'jetzt', return_value=spaeter):
            self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.wirt)[0], 201)
            self.assertEqual(self.konten_des_wirts(), ['wirt'])
        self.assertEqual(self.konten_im_spiel(b['id']), {'wirt'})

    def test_freigabe_gilt_bis_kurz_vor_ablauf(self):
        self.verbinden()
        knapp = api.jetzt() + gast.GAST_FREIGABE_DAUER - MINUTE
        with mock.patch.object(api, 'jetzt', return_value=knapp):
            self.assertEqual(self.konten_des_wirts(), ['wirt', 'lena'])

    def test_freigabe_eines_anderen_gastgebers_zaehlt_nicht(self):
        self.verbinden()
        dritter = self.konto('dritter', anzeige='Dritter')
        b = self.spiel([{'name': 'Dritter', 'konto': 'dritter'}, {'name': 'Lena', 'konto': 'lena'}])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=dritter)[0], 201)
        self.assertEqual(self.konten_im_spiel(b['id']), {'dritter'})

    def test_beenden_entfernt_gast_aus_den_konten(self):
        self.verbinden()
        self.assertEqual(self.konten_des_wirts(), ['wirt', 'lena'])
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=self.lena)[0], 204)
        self.assertEqual(self.konten_des_wirts(), ['wirt'])
        self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1], {'freigaben': []})
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=self.lena)[0], 204, 'zweites Beenden ist harmlos')

    def test_nur_der_gast_beendet_die_eigene_freigabe(self):
        self.verbinden()
        dritter = self.konto('dritter')
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=dritter)[0], 204)
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/lena', cookie=self.wirt)[0], 204)
        self.assertEqual(self.konten_des_wirts(), ['wirt', 'lena'], 'fremde Aufrufe beenden nichts')


class TestGastKulanz(GastBasis):
    """Läuft die Freigabe mitten im Spiel ab, zählt das Spiel noch GAST_KULANZ lang fürs Gastkonto. Neue Spiele starten nicht mehr mit ihm."""
    def speichern(self, zeit, **extra):
        b = self.spiel_mit_gast()
        b.update(extra)
        with mock.patch.object(api, 'jetzt', return_value=zeit):
            st, j, _ = self.req('POST', '/api/spiele', b, cookie=self.wirt)
        self.assertEqual(st, 201, j)
        return self.konten_im_spiel(b['id'])

    def zeilen(self):
        db = sqlite3.connect(self.db)
        try:
            return db.execute('SELECT gastgeber, gast FROM gastfreigaben ORDER BY gastgeber, gast').fetchall()
        finally:
            db.close()

    def test_kulanz_ist_drei_stunden(self):
        self.assertEqual(gast.GAST_KULANZ, 3 * 3600 * 1000)

    def test_speichern_kurz_nach_ablauf_zaehlt_fuers_konto(self):
        bis = self.verbinden()['bis']
        self.assertEqual(self.speichern(bis + MINUTE, start=bis - 90 * MINUTE, ende=bis + MINUTE), {'wirt', 'lena'})

    def test_speichern_bis_zum_ende_der_kulanz_zaehlt_danach_nur_der_name(self):
        bis = self.verbinden()['bis']
        start = bis - 30 * MINUTE
        self.assertEqual(self.speichern(bis + gast.GAST_KULANZ - MINUTE, start=start, ende=start + MINUTE), {'wirt', 'lena'})
        self.assertEqual(self.speichern(bis + gast.GAST_KULANZ + MINUTE, start=start, ende=start + MINUTE), {'wirt'})

    def test_nach_beenden_gilt_nichts_mehr_auch_nicht_vor_ablauf_und_in_der_kulanz(self):
        bis = self.verbinden()['bis']
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=self.lena)[0], 204)
        self.assertEqual(self.speichern(bis - 5 * MINUTE), {'wirt'}, 'vor Ablauf')
        self.assertEqual(self.speichern(bis + MINUTE, start=bis - 90 * MINUTE, ende=bis), {'wirt'}, 'in der Kulanz')

    def test_spielstart_nach_ablauf_zaehlt_nicht(self):
        bis = self.verbinden()['bis']
        self.assertEqual(self.speichern(bis + 10 * MINUTE, start=bis + MINUTE, ende=bis + 5 * MINUTE), {'wirt'})
        self.assertEqual(self.speichern(bis + 10 * MINUTE, start=bis, ende=bis + 5 * MINUTE), {'wirt'}, 'start == bis ist schon abgelaufen')
        self.assertEqual(self.speichern(bis + 10 * MINUTE, start=bis - 1, ende=bis + 5 * MINUTE), {'wirt', 'lena'})

    def test_auswahlliste_ist_nach_ablauf_leer_der_gast_sieht_die_kulanz(self):
        bis = self.verbinden()['bis']
        with mock.patch.object(api, 'jetzt', return_value=bis + MINUTE):
            self.assertEqual(self.konten_des_wirts(), ['wirt'])
            self.assertEqual([f['bis'] for f in self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1]['freigaben']], [bis])
        self.assertEqual(self.zeilen(), [('wirt', 'lena')], 'die Zeile bleibt für die Kulanz')

    def test_neuer_scan_eines_anderen_loescht_keine_kulanz_zeile(self):
        bis = self.verbinden()['bis']
        dritter = self.konto('dritter', 'spieler', anzeige='Dritter')
        with mock.patch.object(api, 'jetzt', return_value=bis + MINUTE):
            st, j, _ = self.annehmen(self.code(), cookie=dritter)
            self.assertEqual(st, 200, j)
        self.assertEqual(self.zeilen(), [('wirt', 'dritter'), ('wirt', 'lena')])
        self.assertEqual(self.speichern(bis + 2 * MINUTE, start=bis - 30 * MINUTE, ende=bis + MINUTE), {'wirt', 'lena'})

    def test_scan_nach_der_kulanz_raeumt_alte_zeilen_auf(self):
        bis = self.verbinden()['bis']
        dritter = self.konto('dritter', 'spieler', anzeige='Dritter')
        with mock.patch.object(api, 'jetzt', return_value=bis + gast.GAST_KULANZ + MINUTE):
            self.assertEqual(self.annehmen(self.code(), cookie=dritter)[0], 200)
        self.assertEqual(self.zeilen(), [('wirt', 'dritter')])

    def test_deaktiviertes_gastkonto_zaehlt_auch_in_der_kulanz_nicht(self):
        bis = self.verbinden()['bis']
        db = sqlite3.connect(self.db)
        db.execute("UPDATE konten SET aktiv=0 WHERE name='lena'")   # direkt: Der Admin-Weg löscht die Freigabe schon (widerrufen)
        db.commit()
        db.close()
        self.assertEqual(self.speichern(bis + MINUTE, start=bis - 30 * MINUTE, ende=bis), {'wirt'})


class TestGastCodeRegeln(GastBasis):
    def test_fehlerfaelle_der_annahme(self):
        eigener = self.code()
        offen = self.code(self.konto('dritter'))
        benutzt = self.code(self.konto('vierter'))
        self.assertEqual(self.annehmen(benutzt)[0], 200)
        faelle = (
            ('eigener Code', eigener, self.wirt, 400, 'Das ist dein eigener Code.'),
            ('falscher Code', '000000000' if offen != '000000000' else '111111111', self.lena, 401, 'Code falsch oder abgelaufen.'),
            ('Code schon benutzt', benutzt, self.lena, 401, 'Code falsch oder abgelaufen.'),
        )
        for name, code, cookie, status, text in faelle:
            with self.subTest(name):
                st, j, _ = self.annehmen(code, cookie=cookie)
                self.assertEqual((st, j['fehler']), (status, text))
        self.assertEqual(self.annehmen(eigener, cookie=self.lena)[0], 200, 'der eigene Fehlversuch verbrauchte den Code nicht')

    def test_code_zweimal_annehmen(self):
        code = self.code()
        self.assertEqual(self.annehmen(code)[0], 200)
        zweiter = self.konto('zweiter')
        self.assertEqual(self.annehmen(code, cookie=zweiter)[0], 401)
        self.assertEqual(self.annehmen(code)[0], 401, 'auch derselbe Gast kann nicht noch einmal')

    def test_ungueltige_eingaben(self):
        for body in ({}, {'code': 123456789}, {'code': '12345678'}, {'code': '1234567890'}, {'code': 'abcdefghi'}, {'code': None}, {'code': '1' * 40}):
            with self.subTest(body):
                self.assertEqual(self.req('POST', '/api/gast/annehmen', body, cookie=self.lena)[0], 400)
        self.assertEqual(self.req('POST', '/api/gast/annehmen', roh=b'[1]', cookie=self.lena)[0], 400)

    def test_abgelaufener_code(self):
        zeiten = {'knapp davor': (gast.GAST_CODE_DAUER - 1000, 200), 'genau abgelaufen': (gast.GAST_CODE_DAUER, 401),
                  'deutlich danach': (gast.GAST_CODE_DAUER + MINUTE, 401)}
        for name, (versatz, erwartet) in zeiten.items():
            with self.subTest(name):
                code = self.code()
                with mock.patch.object(api, 'jetzt', return_value=api.jetzt() + versatz):
                    self.assertEqual(self.annehmen(code)[0], erwartet)

    def test_status_laeuft_ab_und_bleibt_nach_annahme_zehn_minuten_lesbar(self):
        code = self.code()
        jetzt = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=jetzt + gast.GAST_CODE_DAUER + 1000):
            self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.wirt)[0], 404)
        self.assertEqual(self.annehmen(code)[0], 200)
        angenommen = api.jetzt()
        with mock.patch.object(api, 'jetzt', return_value=angenommen + 9 * MINUTE):
            self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.wirt)[1]['gast']['name'], 'lena')
        with mock.patch.object(api, 'jetzt', return_value=angenommen + 10 * MINUTE + 1000):
            self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.wirt)[0], 404)

    def test_ohne_code_gibt_es_keinen_status(self):
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.wirt)[0], 404)

    def test_geraet_nimmt_nicht_an(self):
        code = self.code()
        geraet = self.kiosk(self.lena)
        st, j, _ = self.annehmen(code, cookie=geraet)
        self.assertEqual(st, 403, j)
        self.assertEqual(self.annehmen(code)[0], 200, 'der abgewiesene Versuch verbrauchte den Code nicht')

    def test_abmelden_loescht_den_offenen_code(self):
        code = self.code()
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=self.wirt)[0], 200)
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.wirt)[0], 200)
        _, _, sc = self.req('POST', '/api/login', {'name': 'wirt', 'passwort': 'geheim123'})
        neu = self.token_aus(sc)
        self.assertEqual(self.req('GET', '/api/gast/code', cookie=neu)[0], 404)
        self.assertEqual(self.annehmen(code)[0], 401)

    def test_abmelden_laesst_bestehende_freigaben_bestehen(self):
        self.verbinden()
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.wirt)[0], 200)
        self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=self.lena)[1]['freigaben'][0]['gastgeber'], 'wirt')

    def test_inaktiver_gastgeber_kann_nicht_mehr_annehmen_lassen(self):
        code = self.code()
        db = sqlite3.connect(self.db)
        db.execute("UPDATE konten SET aktiv=0 WHERE name='wirt'")
        db.commit()
        db.close()
        self.assertEqual(self.annehmen(code)[0], 401)

    def test_code_liegt_nur_als_hash_in_der_db(self):
        code = self.code()
        db = sqlite3.connect(self.db)
        zeilen = db.execute('SELECT gastgeber, code_hash, laeuft_ab FROM gastcodes').fetchall()
        gast_pfeffer = db.execute("SELECT wert FROM meta WHERE schluessel='gast_pfeffer'").fetchone()[0]
        koppel_pfeffer = db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()[0]
        db.close()
        self.assertEqual((len(zeilen), zeilen[0][0], len(zeilen[0][1])), (1, 'wirt', 64))
        self.assertEqual(zeilen[0][1], self.app.gast.gast_hash(code))
        self.assertNotEqual(zeilen[0][1], api.hashlib.sha256(code.encode()).hexdigest(), 'mit Pfeffer, nicht nur sha256')
        self.assertNotEqual(gast_pfeffer, koppel_pfeffer)
        self.assertNotEqual(self.app.gast.gast_hash(code), self.app.koppel_hash(code), 'ein Koppel-Code ist kein Gast-Code')

    def test_code_steht_nicht_im_protokoll(self):
        puffer = []
        with mock.patch.object(sys.stderr, 'write', side_effect=puffer.append):
            code = self.code()
            self.annehmen(code)
            self.annehmen('000000000')
        self.assertTrue(puffer)
        self.assertFalse([z for z in puffer if code in z or re.search(r'\d{9}', z)])

    def test_pfeffer_bleibt_nach_neustart(self):
        code = self.code()
        neu = api.App(self.db, ['https://app.opendarts.eu'], cookie_secure=False)
        self.assertEqual(neu.gast.gast_hash(code), self.app.gast.gast_hash(code))


class TestGastSchutz(GastBasis):
    def test_csrf(self):
        proben = {'ohne Origin': dict(origin=None), 'fremde Origin': dict(origin='https://boese.example'), 'falscher Typ': dict(typ='text/plain')}
        for name, kw in proben.items():
            with self.subTest(name):
                self.assertEqual(self.req('POST', '/api/gast/code', {}, cookie=self.wirt, **kw)[0], 403)
                self.assertEqual(self.annehmen(self.code(), **kw)[0], 403)
                self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=self.lena, **kw)[0], 403)

    def test_ohne_anmeldung_401_und_falsche_methode_405(self):
        for methode, pfad in (('POST', '/api/gast/code'), ('GET', '/api/gast/code'), ('POST', '/api/gast/annehmen'),
                              ('GET', '/api/gast/freigaben'), ('DELETE', '/api/gast/freigaben/wirt')):
            with self.subTest(methode + ' ' + pfad):
                self.assertEqual(self.req(methode, pfad, {} if methode != 'GET' else None)[0], 401)
        for methode, pfad in (('GET', '/api/gast/annehmen'), ('PUT', '/api/gast/code'), ('POST', '/api/gast/freigaben'),
                              ('GET', '/api/gast/freigaben/wirt')):
            with self.subTest(methode + ' ' + pfad):
                self.assertEqual(self.req(methode, pfad, {} if methode != 'GET' else None, cookie=self.lena)[0], 405)
        self.assertEqual(self.req('GET', '/api/gast/gibtsnicht', cookie=self.lena)[0], 404)

    def test_kontoname_im_pfad_muss_ganz_passen(self):
        self.verbinden()
        for name in ('wirt\n', 'wirt ', ' wirt'):
            self.assertFalse(gast.NAME_RE.fullmatch(name), repr(name))
        self.assertTrue(gast.NAME_RE.fullmatch('wirt'))
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt%0A', cookie=self.lena)[0], 204)
        self.assertEqual(self.konten_des_wirts(), ['wirt', 'lena'], 'ein Name mit Zeilenumbruch beendet nichts')

    def test_ip_limit_der_annahme(self):
        code = self.code()
        ip = {'X-Real-IP': '8.8.8.8'}
        for i in range(gast.GAST_IP_MAX):
            self.assertEqual(self.annehmen('12345678' + str(i), kopf=ip)[0], 401)
        st, _, _ = self.annehmen(code, kopf=ip)
        self.assertEqual(st, 429)
        self.assertEqual(self.annehmen(code, kopf={'X-Real-IP': '8.8.4.4'})[0], 200, 'eine andere IP ist nicht betroffen')

    def test_globales_budget_nur_fuer_fehlversuche(self):
        with mock.patch.object(gast, 'GAST_FEHL_MAX', 5):
            for i in range(8):   # Erfolge verbrauchen nichts
                nutzer = self.konto(f'gast{i}')
                self.assertEqual(self.annehmen(self.code(), cookie=nutzer, kopf={'X-Real-IP': f'3.3.{i}.1'})[0], 200)
            for i in range(5):
                self.assertEqual(self.annehmen('123456789', kopf={'X-Real-IP': f'7.7.{i}.1'})[0], 401)
            code = self.code()
            self.assertEqual(self.annehmen(code, kopf={'X-Real-IP': '6.6.6.6'})[0], 429)
            self.assertNotIn('gp:6.6.6.6', self.app.limits.daten, 'das IP-Limit zählt nicht mit, wenn das globale Budget greift')
            with mock.patch.object(gast, 'GAST_FEHL_FENSTER', 0):
                self.assertEqual(self.annehmen(code, kopf={'X-Real-IP': '6.6.6.6'})[0], 200)

    def test_ungueltiges_format_verbraucht_kein_budget(self):
        for _ in range(5):
            self.assertEqual(self.annehmen('abc', kopf={'X-Real-IP': '2.2.2.2'})[0], 400)
        self.assertNotIn(gast.GAST_FEHL_SCHLUESSEL, self.app.limits_global.daten)

    def test_limit_fuer_neue_codes(self):
        with mock.patch.object(gast, 'GAST_ERZEUGEN_MAX', 3):
            for _ in range(3):
                self.code()
            self.assertEqual(self.req('POST', '/api/gast/code', {}, cookie=self.wirt)[0], 429)
            self.assertEqual(self.req('POST', '/api/gast/code', {}, cookie=self.lena)[0], 200, 'das Limit gilt je Konto')

    def test_speicher_voll_lehnt_neuen_code_ab(self):
        with mock.patch.object(api, 'DB_MAX_BYTES', 1):
            self.assertEqual(self.req('POST', '/api/gast/code', {}, cookie=self.wirt)[0], 507)

    def test_kollision_waehlt_neuen_code(self):
        with mock.patch.object(gast.secrets, 'randbelow', side_effect=[5, 5, 7]):
            c1, c2 = self.code(), self.code(self.lena)
        self.assertEqual((c1, c2), ('000000005', '000000007'))
        self.assertEqual(self.annehmen(c2, cookie=self.wirt)[1]['gastgeber']['name'], 'lena')


class TestGastWiderruf(GastBasis):
    """Freigaben und Gast-Codes überleben keinen Passwortwechsel, Reset, kein Deaktivieren und kein Beenden der Sitzungen
    (wie der Koppel-Code). Je Weg und je betroffenem Konto (Gastgeber oder Gast) derselbe Aufbau."""
    NEUES_PASSWORT = 'neuesPasswort1'

    def setUp(self):
        super().setUp()
        self.admin = self.konto('chef', 'admin', anzeige='Chef')
        self.sitzungen = {'wirt': self.wirt, 'lena': self.lena}

    def neue_sitzung(self, name):
        """Frische Sitzung ohne Passwort: Die alten sind nach dem Weg ohnehin weg."""
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            token = self.app.sitzung_anlegen(db, name)
            db.execute('COMMIT')
            return token
        finally:
            db.close()

    def verw(self, name, aenderung):
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/' + name, aenderung, cookie=self.admin)
        self.assertEqual(st, 200, j)

    # ----- Wege: je eine Funktion (Test, Kontoname) -----
    def passwort_aendern(self, n):
        st, j, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': self.NEUES_PASSWORT}, cookie=self.sitzungen[n])
        self.assertEqual(st, 200, j)

    def einladung_einloesen(self, n):
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            token = self.app.einladung_erzeugen(db, n).split('einladung=')[1]   # ohne Reset: nur der Einlöse-Weg zählt
            db.execute('COMMIT')
        finally:
            db.close()
        st, j, _ = self.req('POST', '/api/einladung', {'token': token, 'passwort': self.NEUES_PASSWORT})
        self.assertEqual(st, 200, j)

    def reset_per_skript(self, n):
        self.app.passwort_zuruecksetzen(n)

    def admin_reset(self, n):
        self.verw(n, {'passwort_zuruecksetzen': True})

    def deaktivieren(self, n):
        self.verw(n, {'aktiv': False})
        self.verw(n, {'aktiv': True})   # danach wieder aktiv: Sonst verdeckte `aktiv=1` in den Abfragen die Freigabe

    def sitzungen_beenden(self, n):
        self.verw(n, {'sitzungen_beenden': True})

    def sitzungen_beenden_per_skript(self, n):
        with mock.patch.object(api, 'baue_app', return_value=self.app), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(api.main(['sitzungen-beenden', '--name', n]), 0)

    def aufbau(self, n):
        """Aktive Freigabe von lena bei wirt; für den Gastgeber liegt zusätzlich ein neuer, noch offener Code bereit."""
        self.verbinden()
        self.assertEqual(self.konten_des_wirts(), ['wirt', 'lena'])
        return self.code() if n == 'wirt' else None

    def pruefe_weg(self, n, offener_code):
        db = sqlite3.connect(self.db)
        try:
            zeilen = (db.execute('SELECT COUNT(*) FROM gastfreigaben').fetchone()[0], db.execute('SELECT COUNT(*) FROM gastcodes').fetchone()[0])
        finally:
            db.close()
        self.assertEqual(zeilen, (0, 0), 'Freigaben und Gast-Codes sind weg')
        wirt, lena = self.neue_sitzung('wirt'), self.neue_sitzung('lena')
        b = self.spiel_mit_gast()
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=wirt)[0], 201)
        self.assertEqual(self.konten_im_spiel(b['id']), {'wirt'}, 'das Gastkonto bleibt nicht im Spiel')
        self.assertEqual(self.req('GET', '/api/konten', cookie=wirt)[1]['konten'], [{'name': 'wirt', 'anzeigename': 'Wirt'}])
        self.assertEqual(self.req('GET', '/api/gast/freigaben', cookie=lena)[1], {'freigaben': []})
        if offener_code:
            self.assertEqual(self.annehmen(offener_code, cookie=lena)[0], 401, 'der offene Code stirbt mit')

    def test_normales_abmelden_laesst_freigaben_bestehen(self):
        self.verbinden()
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.lena)[0], 200)
        self.assertEqual(self.konten_des_wirts(), ['wirt', 'lena'])


def _weg_test(weg, n):
    def pruefung(self):
        offen = self.aufbau(n)
        getattr(self, weg)(n)
        self.pruefe_weg(n, offen)
    return pruefung


# Je Weg und je betroffenem Konto (Gastgeber `wirt` oder Gast `lena`) ein eigener Test mit frischer Datenbank
WEGE = ('passwort_aendern', 'einladung_einloesen', 'reset_per_skript', 'admin_reset', 'deaktivieren', 'sitzungen_beenden',
        'sitzungen_beenden_per_skript')
for _weg in WEGE:
    for _n in ('wirt', 'lena'):
        setattr(TestGastWiderruf, f'test_{_weg}_{_n}', _weg_test(_weg, _n))


class TestGastWiderrufMail(GastBasis, MailBasis):
    """Passwort vergessen: Der Weg über den Mail-Code (passwort-neu) beendet Freigaben des Kontos, das das Passwort ersetzt."""
    def test_passwort_neu_per_mail_code(self):
        db = self.app.db()
        db.execute("UPDATE konten SET mail='lena@beispiel.test' WHERE name='lena'")
        db.close()
        self.verbinden()
        self.assertEqual(self.vergessen('lena')[:2], (200, {'ok': True}))
        st, j, _ = self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': self.letzter_code(), 'passwort': 'neues-passwort-2'})
        self.assertEqual((st, j['ok']), (200, True), j)
        db = sqlite3.connect(self.db)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM gastfreigaben').fetchone()[0], 0)
        db.close()
        self.assertEqual(self.konten_des_wirts(), ['wirt'])
        b = self.spiel_mit_gast()
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.wirt)[0], 201)
        self.assertEqual(self.konten_im_spiel(b['id']), {'wirt'})


class TestFremdeSpieleEntfernen(GastBasis):
    """DELETE /api/spiele/<id>/teilnahme: ein Konto nimmt Spiele, die andere in seine Statistik schrieben, wieder heraus."""
    FEHLER_404 = 'Spiel nicht gefunden.'

    def setUp(self):
        super().setUp()
        self.verbinden()

    def sp(self, spieler=None, **extra):
        """Spiel mit je zwei Würfen und einer Aufnahme für Spieler 0 und 1 (Standard: Wirt und Gast)."""
        spieler = spieler or [{'name': 'Wirt', 'konto': 'wirt'}, {'name': 'Lena', 'konto': 'lena'}]
        wuerfe = [{'nr': nr, 'spieler': i, 'x': 1.5, 'y': -2.5, 'n': 20, 'm': 3, 'aufnahme': 1, 'check': False}
                  for i in range(min(2, len(spieler))) for nr in (1, 2)]
        aufnahmen = [{'spieler': i, 'nr': 1, 'summe': 120, 'darts': 3} for i in range(min(2, len(spieler)))]
        return self.spiel(spieler, wuerfe=wuerfe, aufnahmen=aufnahmen, **extra)

    def senden(self, b, cookie):
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=cookie)[0], 201)
        return b['id']

    def entfernen(self, sid, cookie=None, **kw):
        return self.req('DELETE', f'/api/spiele/{sid}/teilnahme', {}, cookie=cookie or self.lena, **kw)

    def sicht(self, cookie):
        return {pfad: self.req('GET', '/api/' + pfad, cookie=cookie) for pfad in ('spiele', 'statistik', 'wuerfe')}

    def db_zeilen(self, sql, *par):
        db = sqlite3.connect(self.db)
        try:
            return db.execute(sql, par).fetchall()
        finally:
            db.close()

    def test_gast_entfernt_spiel_aus_seiner_statistik(self):
        sid = self.senden(self.sp(), self.wirt)
        wirt_vorher = self.sicht(self.wirt)
        gast_vorher = self.sicht(self.lena)
        self.assertEqual(gast_vorher['statistik'][1]['gesamt']['spiele'], 1)
        self.assertEqual(len(gast_vorher['wuerfe'][1]['wuerfe']), 2)
        self.assertEqual(self.entfernen(sid)[0], 204)
        gast = self.sicht(self.lena)
        self.assertEqual(gast['spiele'][1]['spiele'], [])
        self.assertEqual(gast['statistik'][1]['gesamt']['spiele'], 0)
        self.assertEqual(gast['wuerfe'][1]['wuerfe'], [])
        self.assertEqual(self.req('GET', f'/api/spiele/{sid}', cookie=self.lena)[0], 404)
        wirt = self.sicht(self.wirt)
        for pfad in ('statistik', 'wuerfe'):
            self.assertEqual(wirt[pfad], wirt_vorher[pfad], f'{pfad} des Absenders ändert sich nicht')
        self.assertEqual([x['id'] for x in wirt['spiele'][1]['spiele']], [sid])
        st, d, _ = self.req('GET', f'/api/spiele/{sid}', cookie=self.wirt)
        self.assertEqual(st, 200)
        self.assertEqual([(p['name'], p['konto']) for p in d['spieler']], [('Wirt', 'wirt'), ('Gast', None)])
        self.assertEqual(len(d['wuerfe']), 4)

    def test_zweiter_gast_bleibt_unveraendert_wenn_erster_sich_entfernt(self):
        kai = self.konto('kai', 'spieler', anzeige='Kai')
        self.assertEqual(self.annehmen(self.code(), cookie=kai)[0], 200)
        b = self.sp([{'name': 'Lena', 'konto': 'lena'}, {'name': 'Kai', 'konto': 'kai'}, {'name': 'Wirt', 'konto': 'wirt'}])
        sid = self.senden(b, self.wirt)
        kai_vorher = self.sicht(kai)
        kai_zeilen = lambda: [self.db_zeilen(f'SELECT * FROM {t} WHERE spiel_id=? AND konto=?', sid, 'kai')
                              for t in ('spiel_konten', 'wuerfe', 'aufnahmen')]
        zeilen_vorher = kai_zeilen()
        self.assertEqual(self.entfernen(sid)[0], 204)
        kai_nachher = self.sicht(kai)
        for pfad in ('statistik', 'wuerfe'):
            self.assertEqual(kai_nachher[pfad], kai_vorher[pfad], f'{pfad} des zweiten Gasts ändert sich nicht')
        self.assertEqual([x['id'] for x in kai_nachher['spiele'][1]['spiele']], [sid])
        self.assertEqual(kai_zeilen(), zeilen_vorher)
        d = self.req('GET', f'/api/spiele/{sid}', cookie=self.wirt)[1]
        self.assertEqual([(p['name'], p['konto']) for p in d['spieler']], [('Gast', None), ('Kai', 'kai'), ('Wirt', 'wirt')])

    def test_404_ist_fuer_fremde_fehlende_und_entfernte_ids_gleich(self):
        fremd = self.senden(self.sp([{'name': 'Wirt', 'konto': 'wirt'}]), self.wirt)
        entfernt = self.senden(self.sp(), self.wirt)
        self.assertEqual(self.entfernen(entfernt)[0], 204)
        faelle = {'ohne mich': fremd, 'nicht vorhanden': '00000000-0000-4000-8000-000000000000', 'schon entfernt': entfernt}
        for name, sid in faelle.items():
            with self.subTest(name):
                st, j, _ = self.entfernen(sid)
                self.assertEqual((st, j['fehler']), (404, self.FEHLER_404))
        self.assertEqual(self.req('GET', '/api/spiele/' + fremd, cookie=self.lena)[1]['fehler'], self.FEHLER_404)

    def test_eigene_und_online_spiele_lassen_sich_nicht_entfernen(self):
        eigen = self.senden(self.sp([{'name': 'Lena', 'konto': 'lena'}]), self.lena)
        online = self.sp([{'name': 'Lena', 'konto': 'lena'}, {'name': 'Wirt', 'konto': 'wirt'}])
        db = self.app.db()
        db.execute('BEGIN IMMEDIATE')
        self.app.spiel_einfuegen(db, api.pruefe_spiel(online), api.ONLINE_KENNUNG)
        db.execute('COMMIT')
        db.close()
        for name, sid in {'eigenes Spiel': eigen, 'Online-Spiel': online['id']}.items():
            with self.subTest(name):
                st, j, _ = self.entfernen(sid)
                self.assertEqual((st, j['fehler']), (409, 'Eigene und Online-Spiele lassen sich nicht entfernen.'))
                self.assertEqual(self.konten_im_spiel(sid) & {'lena'}, {'lena'})

    def test_geraetesitzung_403_ohne_sitzung_401(self):
        sid = self.senden(self.sp(), self.wirt)
        self.assertEqual(self.entfernen(sid, self.kiosk(self.lena))[0], 403)
        self.assertEqual(self.entfernen(sid, cookie='unbekannt-unbekannt')[0], 401)
        self.assertEqual(self.req('DELETE', f'/api/spiele/{sid}/teilnahme', {})[0], 401)
        self.assertEqual(self.konten_im_spiel(sid), {'wirt', 'lena'})

    def test_admin_entfernt_nur_sich_selbst(self):
        chef = self.konto('chef', 'admin', anzeige='Chef')
        sid = self.senden(self.sp(), self.wirt)
        st, j, _ = self.entfernen(sid, chef)
        self.assertEqual((st, j['fehler']), (404, self.FEHLER_404), 'Admin ist nicht beteiligt: kein Weg zu fremden Konten')
        self.assertEqual(self.req('DELETE', f'/api/spiele/{sid}/teilnahme?konto=lena', {}, cookie=chef)[0], 404)
        self.assertEqual(self.konten_im_spiel(sid), {'wirt', 'lena'})
        # Admin als Beteiligter an einem fremd gesendeten Spiel: entfernt nur sich, nicht die anderen
        self.assertEqual(self.req('POST', '/api/gast/annehmen', {'code': self.code()}, cookie=chef)[0], 200)
        mit_chef = self.senden(self.sp([{'name': 'Wirt', 'konto': 'wirt'}, {'name': 'Chef', 'konto': 'chef'}, {'name': 'Lena', 'konto': 'lena'}]), self.wirt)
        self.assertEqual(self.entfernen(mit_chef, chef)[0], 204)
        self.assertEqual(self.konten_im_spiel(mit_chef), {'wirt', 'lena'})

    def test_spiel_eines_admins_ohne_eigene_teilnahme_wird_ganz_geloescht(self):
        chef = self.konto('chef', 'admin', anzeige='Chef')
        sid = self.senden(self.sp([{'name': 'Wirt', 'konto': 'wirt'}]), chef)
        self.assertEqual(self.entfernen(sid, self.wirt)[0], 204)
        for tabelle in ('spiele', 'wuerfe', 'aufnahmen'):
            spalte = 'id' if tabelle == 'spiele' else 'spiel_id'
            self.assertEqual(self.db_zeilen(f'SELECT 1 FROM {tabelle} WHERE {spalte}=?', sid), [], tabelle)

    def test_ohne_json_typ_oder_fremde_origin_403_und_nichts_entfernt(self):
        sid = self.senden(self.sp(), self.wirt)
        proben = {'ohne Origin': dict(origin=None), 'fremde Origin': dict(origin='https://boese.example'), 'falscher Typ': dict(typ='text/plain')}
        for name, kw in proben.items():
            with self.subTest(name):
                self.assertEqual(self.entfernen(sid, **kw)[0], 403)
        self.assertEqual(self.konten_im_spiel(sid), {'wirt', 'lena'})

    def test_andere_methoden_405(self):
        sid = self.senden(self.sp(), self.wirt)
        for methode in ('GET', 'POST', 'PUT'):
            with self.subTest(methode):
                self.assertEqual(self.req(methode, f'/api/spiele/{sid}/teilnahme', None if methode == 'GET' else {}, cookie=self.lena)[0], 405)

    def test_mehr_als_zehn_versuche_je_minute_429_je_konto(self):
        unbekannt = '00000000-0000-4000-8000-000000000000'
        stati = [self.entfernen(unbekannt)[0] for _ in range(api.TEILNAHME_PRO_MINUTE + 1)]
        self.assertEqual(stati, [404] * api.TEILNAHME_PRO_MINUTE + [429])
        self.assertEqual(self.entfernen(unbekannt, self.wirt)[0], 404, 'das Limit gilt je Konto')

    def test_erneutes_senden_holt_das_konto_nicht_zurueck(self):
        b = self.sp()
        sid = self.senden(b, self.wirt)
        self.assertEqual(self.entfernen(sid)[0], 204)
        st, j, _ = self.req('POST', '/api/spiele', b, cookie=self.wirt)
        self.assertEqual((st, j['neu']), (200, False))
        self.assertEqual(self.konten_im_spiel(sid), {'wirt'})
        self.assertEqual(self.req('GET', '/api/spiele', cookie=self.lena)[1]['spiele'], [])

    def test_tageszaehler_des_absenders_bleiben(self):
        def zaehler():
            db = self.app.db()
            try:
                return api.Handler.spiele_heute(db, 'wirt'), api.Handler.wuerfe_heute(db, 'wirt')
            finally:
                db.close()
        sid = self.senden(self.sp(), self.wirt)
        vorher = zaehler()
        self.assertEqual(vorher, (1, 4))
        self.assertEqual(self.entfernen(sid)[0], 204)
        self.assertEqual(zaehler(), vorher)

    def test_gast_steht_in_json_wuerfen_und_aufnahmen(self):
        sid = self.senden(self.sp(), self.wirt)
        self.assertEqual(self.entfernen(sid)[0], 204)
        spieler = json.loads(self.db_zeilen('SELECT spieler FROM spiele WHERE id=?', sid)[0][0])
        self.assertEqual([(p['name'], p['konto']) for p in spieler], [('Wirt', 'wirt'), (api.GAST_NAME, None)])
        for tabelle in ('wuerfe', 'aufnahmen'):
            zeilen = self.db_zeilen(f'SELECT spieler_idx, spieler_name, konto FROM {tabelle} WHERE spiel_id=? ORDER BY spieler_idx', sid)
            self.assertEqual({(i, n, k) for i, n, k in zeilen}, {(0, 'Wirt', 'wirt'), (1, 'Gast', None)}, tabelle)
        self.assertEqual(self.db_zeilen('SELECT COUNT(*) FROM spiel_konten WHERE spiel_id=? AND konto=?', sid, 'lena'), [(0,)])

    def test_mehrere_eintraege_desselben_kontos_werden_alle_entfernt(self):
        # Die API lässt ein Konto nur einmal je Spiel zu; die Funktion behandelt trotzdem alle Einträge (z. B. aus Altdaten)
        b = self.sp([{'name': 'Wirt', 'konto': 'wirt'}, {'name': 'Lena', 'konto': 'lena'}, {'name': 'Lena 2', 'konto': None}])
        s = api.pruefe_spiel(b)
        s['spieler'][2]['konto'] = 'lena'
        db = self.app.db()
        db.execute('BEGIN IMMEDIATE')
        self.app.spiel_einfuegen(db, s, 'wirt')
        db.execute('COMMIT')
        db.close()
        sid = b['id']
        self.assertEqual(self.entfernen(sid)[0], 204)
        spieler = json.loads(self.db_zeilen('SELECT spieler FROM spiele WHERE id=?', sid)[0][0])
        self.assertEqual([(p['name'], p['konto']) for p in spieler], [('Wirt', 'wirt'), ('Gast', None), ('Gast', None)])
        self.assertEqual(self.konten_im_spiel(sid), {'wirt'})

    def test_kontoname_online_ist_reserviert(self):
        with self.assertRaises(api.Fehler) as e:
            self.app.konto_anlegen('online', 'spieler')
        self.assertEqual(e.exception.status, 400)
        self.assertIn('reserviert', e.exception.text)
        chef = self.konto('chef', 'admin')
        st, j, _ = self.req('POST', '/api/verwaltung/konten', {'name': 'online', 'rolle': 'spieler'}, cookie=chef)
        self.assertEqual(st, 400, j)


if __name__ == '__main__':
    unittest.main()
