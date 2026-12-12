# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests für Online-Matches (api/online.py): Einladung, Zugfolge, X01-Prüfung, Rechte, Long-Poll, Ablauf.

  python3 -m unittest discover -s api
"""
import os
import sys
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import online  # noqa: E402
from test_darts_api import Basis  # noqa: E402

E170 = {'start': 170, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}


def d(n, m, x=None, y=None):
    return {'n': n, 'm': m, 'x': x, 'y': y}


class TestRegeln(unittest.TestCase):
    def test_bust_und_check(self):
        r = online.aufnahme_werten(40, True, [d(20, 2)], 'double', 'straight')
        self.assertTrue(r['check'])
        r = online.aufnahme_werten(40, True, [d(20, 1), d(19, 1)], 'double', 'straight')
        self.assertTrue(r['bust'])
        r = online.aufnahme_werten(40, True, [d(20, 1), d(20, 1)], 'double', 'straight')
        self.assertTrue(r['bust'])   # Single auf null bei Double-Out
        r = online.aufnahme_werten(3, True, [d(1, 1)], 'double', 'straight')
        self.assertFalse(r['bust'])   # 3-1=2 bleibt spielbar (D1)
        with self.assertRaises(ValueError):
            online.aufnahme_werten(40, True, [d(20, 2), d(1, 1)], 'double', 'straight')

    def test_rest_1_ist_bust(self):
        self.assertTrue(online.aufnahme_werten(3, True, [d(2, 1)], 'double', 'straight')['bust'])
        self.assertFalse(online.aufnahme_werten(3, True, [d(2, 1)], 'single', 'straight')['bust'])

    def test_double_in(self):
        r = online.aufnahme_werten(501, False, [d(20, 3), d(20, 2), d(20, 1)], 'double', 'double')
        self.assertEqual((r['summe'], r['drin']), (60, True))

    def test_master_out(self):
        self.assertTrue(online.aufnahme_werten(60, True, [d(20, 3)], 'master', 'straight')['check'])
        self.assertTrue(online.aufnahme_werten(60, True, [d(20, 3)], 'double', 'straight')['bust'])

    def test_legs_und_anwurf(self):
        e = dict(E170, legs=2)
        auf = [{'spieler': 1, 'darts': [d(20, 3), d(20, 3), d(25, 2)]},      # Leg 1: Spieler 1 checkt 170
               {'spieler': 0, 'darts': [d(20, 3), d(20, 3), d(25, 2)]}]      # Leg 2: Anwurf wechselt zu 0
        st, erg = online.nachrechnen(e, 1, auf)
        self.assertEqual(st['legs'], [1, 1])
        self.assertEqual(st['leg'], 3)
        self.assertEqual(st['dran'], 1)
        with self.assertRaises(ValueError):
            online.nachrechnen(e, 0, auf)   # falscher Anwurf: Spieler 1 nicht am Zug


class TestOnline(Basis):
    def setUp(self):
        super().setUp()
        self.timo = self.konto('timo', 'admin', anzeige='Timo')
        self.lena = self.konto('lenamuster', anzeige='Lena')
        self.fremd = self.konto('fremd', anzeige='Fremd')
        self.befreunden(self.timo, 'timo', self.lena, 'lenamuster')

    def einladen(self, e=None):
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': e or E170}, cookie=self.timo)
        self.assertEqual(st, 201, j)
        return j['id']

    def gestartet(self, e=None):
        mid = self.einladen(e)
        st, j, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)
        self.assertEqual(st, 200, j)
        return mid, j

    def wer(self, j):
        return self.timo if j['stand']['dran'] == 0 else self.lena

    def test_einladung_annehmen_und_offen(self):
        mid = self.einladen()
        st, j, _ = self.req('GET', '/api/online/offen', cookie=self.lena)
        self.assertEqual([x['id'] for x in j['eingehend']], [mid])
        self.assertEqual(j['eingehend'][0]['von']['anzeigename'], 'Timo')
        st, j, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.timo)
        self.assertEqual(st, 409)    # nur der Eingeladene nimmt an
        st, j, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)
        self.assertEqual((st, j['status']), (200, 'laeuft'))
        self.assertIn(j['anwurf'], (0, 1))

    def test_ablehnen_und_zurueckziehen(self):
        mid = self.einladen()
        st, j, _ = self.req('POST', f'/api/online/{mid}/ablehnen', {}, cookie=self.lena)
        self.assertEqual(j['status'], 'abgelehnt')
        mid = self.einladen()
        st, j, _ = self.req('POST', f'/api/online/{mid}/ablehnen', {}, cookie=self.timo)
        self.assertEqual(j['status'], 'zurueckgezogen')

    def test_fremde_kein_zugriff(self):
        mid, _ = self.gestartet()
        for m, p in (('GET', f'/api/online/{mid}'), ('GET', f'/api/online/{mid}/ereignisse?warte=0')):
            st, _, _ = self.req(m, p, cookie=self.fremd)
            self.assertEqual(st, 403)
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 1)]}, cookie=self.fremd)
        self.assertEqual(st, 403)

    def test_csrf(self):
        st, _, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster'}, cookie=self.timo, origin='https://boese.example')
        self.assertEqual(st, 403)

    def test_zugfolge_und_leg(self):
        mid, j = self.gestartet()
        dran = self.wer(j)
        anderer = self.lena if dran is self.timo else self.timo
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 1)]}, cookie=anderer)
        self.assertEqual(st, 409)    # nicht am Zug
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 3), d(20, 3), d(20, 1)]}, cookie=dran)
        self.assertEqual((st, j['stand']['rest'][j['stand']['dran'] ^ 1]), (200, 30))
        # doppelt gesendet: harmlos
        st, j2, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 3), d(20, 3), d(20, 1)]}, cookie=dran)
        self.assertEqual((st, len(j2['aufnahmen'])), (200, 1))
        # Gegner checkt 170, Match (1 Leg) ist vorbei
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 1, 'darts': [d(20, 3), d(20, 3), d(25, 2)]}, cookie=anderer)
        self.assertEqual((st, j['status']), (200, 'beendet'))
        self.assertTrue(j['aufnahmen'][-1]['check'])
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 2, 'darts': [d(20, 1)]}, cookie=dran)
        self.assertEqual(st, 409)

    def test_ungueltige_darts(self):
        mid, j = self.gestartet()
        dran = self.wer(j)
        for darts in ([d(21, 1)], [d(25, 3)], [d(0, 1)], [d(20, 1)] * 4, [], [d(20, 1, 999, 0)]):
            st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': darts}, cookie=dran)
            self.assertEqual(st, 400, darts)
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 3), d(20, 3), d(25, 2), d(1, 1)][:3] + []}, cookie=dran)
        self.assertEqual(st, 200)   # 170 gecheckt ist gültig

    def test_bust_wird_erkannt(self):
        mid, j = self.gestartet()
        dran = self.wer(j)
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 3), d(20, 3), d(20, 3)]}, cookie=dran)
        self.assertEqual(st, 200)
        self.assertTrue(j['aufnahmen'][0]['bust'])
        self.assertEqual(j['stand']['rest'], [170, 170])

    def test_korrektur(self):
        mid, j = self.gestartet()
        dran = self.wer(j)
        self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(1, 1), d(1, 1), d(1, 1)]}, cookie=dran)
        st, j, _ = self.req('POST', f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(20, 1), d(1, 1), d(1, 1)]}, cookie=dran)
        self.assertEqual((st, j['aufnahmen'][0]['summe']), (200, 22))
        anderer = self.lena if dran is self.timo else self.timo
        st, _, _ = self.req('POST', f'/api/online/{mid}/dart', {'nr': 1, 'i': 0, 'dart': d(20, 1)}, cookie=anderer)
        self.assertEqual(st, 200)
        st, _, _ = self.req('POST', f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(20, 1)]}, cookie=dran)
        self.assertEqual(st, 409)   # Gegner hat schon geworfen

    def test_long_poll_liefert_und_laeuft_ab(self):
        mid, j = self.gestartet()
        seit = j['ereignis_nr']
        t = time.monotonic()
        st, j0, _ = self.req('GET', f'/api/online/{mid}/ereignisse?seit={seit}&warte=1', cookie=self.timo)
        self.assertEqual((st, j0['ereignisse']), (200, []))
        self.assertGreaterEqual(time.monotonic() - t, 0.9)
        dran = self.wer(j)
        ergebnis = {}

        def warten():
            ergebnis['a'] = self.req('GET', f'/api/online/{mid}/ereignisse?seit={seit}&warte=10', cookie=self.timo)
        th = threading.Thread(target=warten)
        th.start()
        time.sleep(0.3)
        self.req('POST', f'/api/online/{mid}/dart', {'nr': 0, 'i': 0, 'dart': d(20, 3, 0, -103)}, cookie=dran)
        th.join(5)
        st, j1, _ = ergebnis['a']
        self.assertEqual(st, 200)
        self.assertEqual(j1['ereignisse'][0]['art'], 'dart')
        self.assertEqual(j1['ereignisse'][0]['daten']['dart']['n'], 20)

    def test_einladung_laeuft_ab(self):
        mid = self.einladen()
        alt = online.EINLADUNG_MS
        try:
            online.EINLADUNG_MS = -1
            st, j, _ = self.req('GET', f'/api/online/{mid}', cookie=self.lena)
            self.assertEqual(j['status'], 'abgelaufen')
            st, _, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)
            self.assertEqual(st, 409)
        finally:
            online.EINLADUNG_MS = alt

    def test_aufgeben(self):
        mid, _ = self.gestartet()
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.timo)
        self.assertEqual((st, j['status'], j['sieger']), (200, 'aufgegeben', 1))


    # ----- Sicherheitsbefunde vom -----
    def sql(self, abfrage, *par):
        db = self.app.db()
        try:
            return db.execute(abfrage, par).fetchall()
        finally:
            db.close()

    def aufnahme(self, mid, j, darts):
        """Schickt die nächste Aufnahme vom Konto, das dran ist. Rückgabe (Status, Antwort)."""
        st, j2, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': len(j['aufnahmen']), 'darts': darts}, cookie=self.wer(j))
        return st, j2

    def test_aufnahmen_limit_aus_einstellungen(self):
        for legs, sets, erwartet in ((3, 0, 1000), (1, 0, 1000), (9, 0, 17 * 60), (5, 3, 5 * 9 * 60), (9, 9, 289 * 60)):
            with self.subTest(legs=legs, sets=sets):
                self.assertEqual(online.max_aufnahmen(dict(E170, legs=legs, sets=sets)), erwartet)

    def test_aufnahmen_sind_begrenzt(self):
        alt = online.MIN_AUFNAHMEN, online.AUFNAHMEN_JE_LEG
        online.MIN_AUFNAHMEN, online.AUFNAHMEN_JE_LEG = 6, 0   # Limit für E170 (legs=1, sets=0) auf 6 senken
        try:
            mid, j = self.gestartet(dict(E170, start=501))
            for _ in range(5):
                st, j = self.aufnahme(mid, j, [d(0, 0)] * 3)
                self.assertEqual((st, j['status']), (200, 'laeuft'))
            st, j = self.aufnahme(mid, j, [d(0, 0)] * 3)
            self.assertEqual((st, j['status'], j['grund'], len(j['aufnahmen'])), (200, 'abgebrochen', 'limit', 6))
            st, ev, _ = self.req('GET', f'/api/online/{mid}/ereignisse?seit=0&warte=0', cookie=self.timo)
            self.assertEqual(ev['ereignisse'][-1]['art'], 'abgebrochen')
            self.assertEqual(ev['ereignisse'][-1]['daten'], {'grund': 'limit'})
            st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 6, 'darts': [d(0, 0)] * 3}, cookie=self.wer(j))
            self.assertEqual(st, 409)
            self.assertEqual(len(self.sql('SELECT 1 FROM spiele WHERE id=?', mid)), 1)   # Würfe zählen trotzdem in die Statistik
        finally:
            online.MIN_AUFNAHMEN, online.AUFNAHMEN_JE_LEG = alt

    def test_admin_ohne_teilnahme_bekommt_403_statt_500(self):
        admin = self.konto('chef', 'admin', anzeige='Chef')
        mid, j = self.gestartet()
        ein = self.einladen()
        for m, p, b in (('GET', f'/api/online/{mid}', None), ('GET', f'/api/online/{mid}/ereignisse?warte=0', None),
                        ('POST', f'/api/online/{mid}/aufgeben', {}), ('POST', f'/api/online/{mid}/dart', {'nr': 0, 'i': 0, 'dart': d(20, 1)}),
                        ('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 1)]}),
                        ('POST', f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(20, 1)]}),
                        ('POST', f'/api/online/{ein}/annehmen', {}), ('POST', f'/api/online/{ein}/ablehnen', {}),
                        ('POST', f'/api/online/{ein}/aufgeben', {})):
            with self.subTest(m=m, p=p):
                st, antwort, _ = self.req(m, p, b, cookie=admin)
                self.assertEqual(st, 403, antwort)
                self.assertIn('fehler', antwort)
        st, j2, _ = self.req('GET', f'/api/online/{mid}', cookie=self.timo)
        self.assertEqual(j2['status'], 'laeuft')   # nichts wurde verändert

    def test_indizes_und_plan(self):
        namen = {r['name'] for r in self.sql("SELECT name FROM sqlite_master WHERE type='index'")}
        self.assertTrue({'online_status_erstellt', 'online_status_geaendert'} <= namen)
        plan = ' '.join(str(tuple(r)) for r in self.sql(
            "EXPLAIN QUERY PLAN SELECT id FROM online_matches WHERE status='laeuft' AND geaendert<?", 1))
        self.assertIn('online_status_geaendert', plan)
        plan = ' '.join(str(tuple(r)) for r in self.sql(
            "EXPLAIN QUERY PLAN SELECT id FROM online_matches WHERE status='eingeladen' AND erstellt<?", 1))
        self.assertIn('online_status_erstellt', plan)

    def test_aufraeumen_loescht_alte_daten(self):
        mid, j = self.gestartet()
        self.aufnahme(mid, j, [d(20, 3), d(20, 3), d(20, 1)])
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.timo)
        self.assertEqual(st, 200)
        o, jetzt = self.app.online, self.app.online.jetzt()
        db = self.app.db()
        try:
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (jetzt - online.EREIGNIS_BEHALT_MS - 1000, mid))
            o.letzter_lauf = jetzt   # gerade gelaufen: nichts passiert
            o.aufraeumen(db)
            self.assertGreater(db.execute('SELECT COUNT(*) FROM online_ereignisse WHERE match=?', (mid,)).fetchone()[0], 0)
            o.letzter_lauf = jetzt - online.AUFRAEUMEN_MS - 1
            o.aufraeumen(db)   # 24 h nach Ende: Ereignisse weg, Match bleibt
            self.assertEqual(db.execute('SELECT COUNT(*) FROM online_ereignisse WHERE match=?', (mid,)).fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 1)
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (jetzt - online.MATCH_BEHALT_MS - 1000, mid))
            o.letzter_lauf = 0
            o.aufraeumen(db)   # 30 Tage: Match weg, die Statistik (Tabelle spiele) bleibt
            self.assertEqual(db.execute('SELECT COUNT(*) FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM spiel_konten WHERE spiel_id=?', (mid,)).fetchone()[0], 2)
        finally:
            db.close()

    def test_aufraeumen_nicht_bei_jeder_anfrage(self):
        mid, _ = self.gestartet()
        o, jetzt = self.app.online, self.app.online.jetzt()
        db = self.app.db()
        try:
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (jetzt - online.INAKTIV_MS - 1000, mid))
            o.letzter_lauf = jetzt
            o.aufraeumen(db)
            self.assertEqual(db.execute('SELECT status FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 'laeuft')
            o.aufraeumen(db, mid)   # das angefragte Match wird trotzdem sofort geprüft
            self.assertEqual(db.execute('SELECT status FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 'abgebrochen')
        finally:
            db.close()

    def test_aufraeumen_bricht_aktives_match_nicht_ab(self):
        mid, j = self.gestartet()
        o, jetzt = self.app.online, self.app.online.jetzt()
        db = self.app.db()
        try:
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (jetzt - online.INAKTIV_MS - 1000, mid))
            tote = db.execute("SELECT * FROM online_matches WHERE id=?", (mid,)).fetchall()
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (jetzt, mid))   # inzwischen aktiv
            o._schliessen(db, jetzt, [], tote)
            self.assertEqual(db.execute('SELECT status FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 'laeuft')
            self.assertEqual(db.execute("SELECT COUNT(*) FROM online_ereignisse WHERE match=? AND art='abgebrochen'", (mid,)).fetchone()[0], 0)
        finally:
            db.close()

    def test_inaktiv_abgebrochen_schreibt_statistik(self):
        mid, j = self.gestartet()
        self.aufnahme(mid, j, [d(20, 3), d(20, 3), d(20, 1)])
        self.sql('SELECT 1')
        db = self.app.db()
        try:
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (self.app.online.jetzt() - online.INAKTIV_MS - 1000, mid))
        finally:
            db.close()
        st, j, _ = self.req('GET', f'/api/online/{mid}', cookie=self.timo)
        self.assertEqual((j['status'], j['grund']), ('abgebrochen', None))
        self.assertEqual(len(self.sql('SELECT 1 FROM spiele WHERE id=?', mid)), 1)

    def test_statistik_kommt_vom_server_fuer_beide(self):
        mid, j = self.gestartet()
        erster = self.wer(j)
        zweiter = self.lena if erster is self.timo else self.timo
        st, j = self.aufnahme(mid, j, [d(20, 3), d(20, 3), d(20, 1)])   # 140, Rest 30
        self.assertEqual(st, 200)
        st, j = self.aufnahme(mid, j, [d(0, 0)] * 3)
        self.assertEqual(st, 200)
        st, j = self.aufnahme(mid, j, [d(15, 2, 3.5, -103.0)])   # Check-out mit D15
        self.assertEqual((st, j['status']), (200, 'beendet'))
        sieger_konto = j['spieler'][j['sieger']]['konto']
        for konto in (erster, zweiter):
            st, liste, _ = self.req('GET', '/api/spiele', cookie=konto)
            self.assertEqual([x['id'] for x in liste['spiele']], [mid])
            st, det, _ = self.req('GET', f'/api/spiele/{mid}', cookie=konto)
            self.assertEqual((det['spiel'], det['gesendet_von'], det['modus']), ('x01', 'online', '170 DOUBLE-OUT ONLINE'))
            self.assertEqual(len(det['spieler']), 2)
            self.assertEqual(len(det['wuerfe']), 7)
            self.assertEqual(len(det['aufnahmen']), 3)
            st, stat, _ = self.req('GET', '/api/statistik', cookie=konto)
            self.assertEqual(stat['gesamt']['spiele'], 1)
        ergeb = {p['konto']: p['ergebnis'] for p in det['spieler']}
        unterlegen = [k for k in ergeb if k != sieger_konto][0]
        self.assertTrue(ergeb[sieger_konto]['sieg'])
        self.assertFalse(ergeb[unterlegen]['sieg'])
        self.assertEqual((ergeb[sieger_konto]['punkte'], ergeb[sieger_konto]['darts'], ergeb[sieger_konto]['hoechstes_finish']), (170, 4, 30))
        self.assertEqual((ergeb[sieger_konto]['legs_gewonnen'], ergeb[unterlegen]['legs_gewonnen']), (1, 0))
        self.assertEqual((ergeb[unterlegen]['punkte'], ergeb[unterlegen]['darts']), (0, 3))
        check = [w for w in det['wuerfe'] if w['check']]
        self.assertEqual((len(check), check[0]['ziel'], check[0]['rest']), (1, {'n': 15, 'm': 2}, 30))

    def test_client_meldung_mit_online_id_wird_abgewiesen(self):
        mid, _ = self.gestartet()   # läuft noch, keine Statistik vorhanden
        body = {'id': mid, 'spiel': 'x01', 'modus': 'x', 'start': 1763000000000, 'ende': 1763000600000,
                'spieler': [{'name': 'Timo', 'konto': 'timo', 'ergebnis': {'sieg': True}}], 'wuerfe': [], 'aufnahmen': []}
        st, j, _ = self.req('POST', '/api/spiele', body, cookie=self.timo)
        self.assertEqual(st, 409, j)
        self.assertEqual(len(self.sql('SELECT 1 FROM spiele WHERE id=?', mid)), 0)

    def test_aufgabe_schreibt_statistik_mit_sieger(self):
        mid, j = self.gestartet()
        self.aufnahme(mid, j, [d(20, 3), d(20, 3), d(20, 1)])
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.timo)
        st, det, _ = self.req('GET', f'/api/spiele/{mid}', cookie=self.lena)
        siege = {p['konto']: p['sieg'] for p in det['spieler']}
        self.assertEqual(siege, {'timo': False, 'lenamuster': True})

    def test_abstand_zum_doppel(self):
        self.assertEqual(online.abstand_zum_doppel(0, -166, 20), 0)
        self.assertAlmostEqual(online.abstand_zum_doppel(0, -150, 20), 12)
        self.assertAlmostEqual(online.abstand_zum_doppel(10, 0, 25), 3.65)
        self.assertIsNone(online.abstand_zum_doppel(None, 0, 20))

    def test_genau_drei_darts(self):
        mid, j = self.gestartet()
        for darts in ([d(20, 1)], [d(20, 1), d(1, 1)]):
            st, _ = self.aufnahme(mid, j, darts)
            self.assertEqual(st, 400, darts)
        st, j = self.aufnahme(mid, j, [d(20, 3), d(20, 3), d(20, 1)])
        self.assertEqual(st, 200)
        st, j = self.aufnahme(mid, j, [d(0, 0)] * 3)
        # Check-out mit einem Dart ist erlaubt (Rest 30 = D15), ebenso ein Bust
        st, j2 = self.aufnahme(mid, j, [d(15, 2)])
        self.assertEqual((st, j2['status']), (200, 'beendet'))

    def test_bust_darf_kurz_sein(self):
        r = online.aufnahme_werten(40, True, [d(20, 1), d(19, 1)], 'double', 'straight')
        online.pruefe_vollstaendig([d(20, 1), d(19, 1)], r)
        r = online.aufnahme_werten(40, True, [d(20, 2)], 'double', 'straight')
        online.pruefe_vollstaendig([d(20, 2)], r)
        r = online.aufnahme_werten(100, True, [d(20, 1), d(1, 1)], 'double', 'straight')
        with self.assertRaises(ValueError):
            online.pruefe_vollstaendig([d(20, 1), d(1, 1)], r)

    def test_korrektur_braucht_drei_darts(self):
        mid, j = self.gestartet()
        st, j = self.aufnahme(mid, j, [d(1, 1)] * 3)
        st, _, _ = self.req('POST', f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(20, 1)]}, cookie=self.timo if j['stand']['dran'] == 1 and j['ich'] == 0 else self.wer({'stand': {'dran': 1 - j['stand']['dran']}}))
        self.assertEqual(st, 400)

    def test_seit_ist_begrenzt(self):
        mid, _ = self.gestartet()
        for seit in ('-1', str(2 ** 31 + 1), '9' * 30, '9' * 5000, 'abc', '1.5'):
            st, _, _ = self.req('GET', f'/api/online/{mid}/ereignisse?seit={seit}&warte=0', cookie=self.timo)
            self.assertEqual(st, 400, seit[:20])
        for seit in ('0', '5', str(2 ** 31)):
            st, _, _ = self.req('GET', f'/api/online/{mid}/ereignisse?seit={seit}&warte=0', cookie=self.timo)
            self.assertEqual(st, 200, seit)

    def test_einladung_pro_paar_und_gesamt(self):
        self.einladen()
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': E170}, cookie=self.timo)
        self.assertEqual(st, 409, j)
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'timo', 'einstellungen': E170}, cookie=self.lena)
        self.assertEqual(st, 409, j)   # auch in Gegenrichtung
        with mock.patch.object(online, 'ONLINE_MATCHES_MAX', 99):   # sonst greift die Obergrenze je Konto früher (3)
            for i in range(4):
                c = self.konto(f'gegner{i}')
                self.befreunden(self.timo, 'timo', c, f'gegner{i}')
                st, j, _ = self.req('POST', '/api/online/einladen', {'an': f'gegner{i}', 'einstellungen': E170}, cookie=self.timo)
                self.assertEqual(st, 201, j)
            c = self.konto('gegner9')
            self.befreunden(self.timo, 'timo', c, 'gegner9')
            st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'gegner9', 'einstellungen': E170}, cookie=self.timo)
            self.assertEqual((st, j['fehler']), (429, 'Zu viele offene Einladungen.'))   # 5 offene ausgehende sind das Maximum

    def test_abgelaufene_einladung_blockiert_nicht(self):
        self.einladen()
        alt = online.EINLADUNG_MS
        try:
            online.EINLADUNG_MS = -1
            st, j, _ = self.req('GET', '/api/online/offen', cookie=self.lena)
            self.assertEqual(j['eingehend'], [])
            st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': E170}, cookie=self.timo)
            self.assertEqual(st, 201, j)
        finally:
            online.EINLADUNG_MS = alt

    def test_einladung_nur_an_freunde_ohne_kontoauskunft(self):
        einst = {'an': 'fremd', 'einstellungen': E170}
        unbekannt = self.req('POST', '/api/online/einladen', dict(einst, an='gibtsnicht'), cookie=self.timo)[:2]
        fremd = self.req('POST', '/api/online/einladen', einst, cookie=self.timo)[:2]
        self.assertEqual(unbekannt, (404, {'fehler': 'Einladung nur an Freunde möglich.'}))
        self.assertEqual(fremd, unbekannt)
        self.req('POST', '/api/freunde', {'name': 'fremd'}, cookie=self.timo)   # nur angefragt, noch nicht befreundet
        self.assertEqual(self.req('POST', '/api/online/einladen', einst, cookie=self.timo)[:2], unbekannt)
        self.assertEqual(self.req('POST', '/api/online/einladen', dict(einst, an='timo'), cookie=self.fremd)[:2], unbekannt)   # Eingang zählt auch nicht
        self.assertEqual(self.sql('SELECT COUNT(*) FROM online_matches')[0][0], 0)

    def test_einladung_inaktiver_freund_wie_unbekannt(self):
        self.sql('UPDATE konten SET aktiv=0 WHERE name=?', 'lenamuster')
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': E170}, cookie=self.timo)
        self.assertEqual((st, j), (404, {'fehler': 'Einladung nur an Freunde möglich.'}))

    def test_einladung_admin_ohne_ausnahme(self):
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'fremd', 'einstellungen': E170}, cookie=self.timo)   # timo ist Admin
        self.assertEqual((st, j['fehler']), (404, 'Einladung nur an Freunde möglich.'))

    def test_einladung_freund_bekommt_201(self):
        c = self.konto('anna')
        self.befreunden(self.timo, 'timo', c, 'anna')
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'anna', 'einstellungen': E170}, cookie=self.timo)
        self.assertEqual(st, 201, j)

    def test_einladung_rate_limit_zaehlt_vor_freundespruefung(self):
        for _ in range(online.EINLADEN_PRO_MINUTE):
            self.req('POST', '/api/online/einladen', {'an': 'timo', 'einstellungen': E170}, cookie=self.fremd)
        self.assertEqual(self.req('POST', '/api/online/einladen', {'an': 'fremd2', 'einstellungen': E170}, cookie=self.fremd)[0], 429)

    # ----- Obergrenze gleichzeitiger Matches -----
    def freund_von(self, wer, name):
        """Legt ein Konto an und befreundet es mit `wer` (Name und Cookie als Paar)."""
        c = self.konto(name)
        self.befreunden(wer[1], wer[0], c, name)
        return c

    def einladung(self, von, an):
        """Einladung von (Name, Cookie) an Name. Rückgabe (Status, Antwort)."""
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': an, 'einstellungen': E170}, cookie=von[1])
        return st, j

    def test_viertes_match_wird_abgewiesen_und_beenden_gibt_platz_frei(self):
        timo = ('timo', self.timo)
        ids = []
        for name in ('lenamuster', 'anna', 'bert'):
            if name != 'lenamuster':
                self.freund_von(timo, name)
            st, j = self.einladung(timo, name)
            self.assertEqual(st, 201, j)
            ids.append(j['id'])
        self.freund_von(timo, 'carl')
        self.assertEqual(self.einladung(timo, 'carl'), (429, {'fehler': 'Zu viele offene Online-Matches.'}))
        # laufend zählt weiter mit
        self.assertEqual(self.req('POST', f'/api/online/{ids[0]}/annehmen', {}, cookie=self.lena)[0], 200)
        self.assertEqual(self.einladung(timo, 'carl')[0], 429)
        # Aufgeben (laufend) und Zurückziehen (eingeladen) geben je einen Platz frei
        self.assertEqual(self.req('POST', f'/api/online/{ids[0]}/aufgeben', {}, cookie=self.timo)[0], 200)
        st, j = self.einladung(timo, 'carl')
        self.assertEqual(st, 201, j)
        self.assertEqual(self.einladung(timo, 'lenamuster')[0], 429)
        self.assertEqual(self.req('POST', f'/api/online/{ids[1]}/ablehnen', {}, cookie=self.timo)[0], 200)
        self.assertEqual(self.einladung(timo, 'lenamuster')[0], 201)

    def test_abgelaufene_einladungen_zaehlen_nicht_zur_obergrenze(self):
        timo = ('timo', self.timo)
        for name in ('anna', 'bert', 'carl'):
            self.freund_von(timo, name)
            self.assertEqual(self.einladung(timo, name)[0], 201)
        self.assertEqual(self.einladung(timo, 'lenamuster')[0], 429)
        self.sql('UPDATE online_matches SET erstellt=erstellt-?', online.EINLADUNG_MS + 1000)
        self.assertEqual(self.einladung(timo, 'lenamuster')[0], 201)

    def test_eingeladener_mit_vollem_konto_gibt_409(self):
        lena = ('lenamuster', self.lena)
        for name in ('anna', 'bert', 'carl'):   # Lena lädt selbst dreimal ein: seine Plätze sind voll
            self.freund_von(lena, name)
            self.assertEqual(self.einladung(lena, name)[0], 201)
        self.assertEqual(self.einladung(('timo', self.timo), 'lenamuster'),
                         (409, {'fehler': 'Dein Freund hat gerade zu viele offene Matches.'}))
        self.assertEqual(self.einladung(lena, 'timo')[0], 429)   # Lena selbst ist voll: zuerst die eigene Grenze

    def test_eingehende_einladungen_belegen_keine_plaetze(self):
        lena = ('lenamuster', self.lena)
        ids = []
        for name in ('anna', 'bert', 'carl'):   # drei Freunde laden Lena ein
            c = self.konto(name)
            self.befreunden(c, name, self.lena, 'lenamuster')
            st, j = self.einladung((name, c), 'lenamuster')
            self.assertEqual(st, 201, j)
            ids.append(j['id'])
        self.assertEqual(self.einladung(('timo', self.timo), 'lenamuster')[0], 201)   # Lena ist als Ziel nicht voll
        self.assertEqual(self.einladung(lena, 'anna')[0], 409)   # Paar anna/lena hat schon eine offene Einladung
        self.freund_von(lena, 'dora')
        self.assertEqual(self.einladung(lena, 'dora')[0], 201)   # Lena kann trotzdem selbst einladen
        self.assertEqual(self.req('POST', f'/api/online/{ids[0]}/annehmen', {}, cookie=self.lena)[0], 200)   # 1 laufend + 1 ausgehend
        self.assertEqual(self.req('POST', f'/api/online/{ids[1]}/annehmen', {}, cookie=self.lena)[0], 200)   # 2 laufend + 1 ausgehend
        self.assertEqual(self.req('POST', f'/api/online/{ids[2]}/annehmen', {}, cookie=self.lena)[0], 429)   # Grenze erreicht

    def test_annehmen_bei_vollem_konto_gibt_429(self):
        lena = ('lenamuster', self.lena)
        with mock.patch.object(online, 'ONLINE_MATCHES_MAX', 99):   # Altbestand: Lena hat vier eigene Einladungen und eine eingehende
            eigene = []
            for name in ('anna', 'bert', 'carl'):
                self.freund_von(lena, name)
                st, j = self.einladung(lena, name)
                self.assertEqual(st, 201, j)
                eigene.append(j['id'])
            st, j = self.einladung(('timo', self.timo), 'lenamuster')
            self.assertEqual(st, 201, j)
            mid = j['id']
        st, j, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)
        self.assertEqual((st, j), (429, {'fehler': 'Zu viele offene Online-Matches.'}))
        self.assertEqual(self.sql('SELECT status FROM online_matches WHERE id=?', mid)[0][0], 'eingeladen')   # nichts geändert
        self.assertEqual(self.req('POST', f'/api/online/{eigene[0]}/ablehnen', {}, cookie=self.lena)[0], 200)   # zurückziehen
        # jetzt belegen nur noch zwei eigene Einladungen Plätze: Annehmen geht wieder
        self.assertEqual(self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)[0], 200)

    def test_grenze_haelt_bei_parallelen_einladungen(self):
        timo = ('timo', self.timo)
        namen = [f'gast{i}' for i in range(6)]
        for n in namen:
            self.freund_von(timo, n)
        ergebnis = []

        def los(n):
            ergebnis.append(self.einladung(timo, n)[0])
        ts = [threading.Thread(target=los, args=(n,)) for n in namen]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(sorted(ergebnis), [201] * online.ONLINE_MATCHES_MAX + [429] * (6 - online.ONLINE_MATCHES_MAX))
        self.assertEqual(self.sql('SELECT COUNT(*) FROM online_matches')[0][0], online.ONLINE_MATCHES_MAX)

    def test_startwert_nur_als_int(self):
        for start in (501.0, True, '501', 500, 0, None, [501]):
            st, _, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': dict(E170, start=start)}, cookie=self.timo)
            self.assertEqual(st, 400, repr(start))
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': dict(E170, start=501)}, cookie=self.timo)
        self.assertEqual(st, 201, j)


if __name__ == '__main__':
    unittest.main()
