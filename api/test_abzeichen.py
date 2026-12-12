# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests für Abzeichen und Sammlungen (api/abzeichen.py).

  python3 -m unittest discover -s api
Eigene Temp-DB wie die anderen Tests; die Spiele werden direkt eingespielt (Format von pruefe_spiel).
"""
import itertools
import os
import sys
import unittest
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import abzeichen  # noqa: E402
import darts_api as api  # noqa: E402
import online  # noqa: E402
from test_darts_api import Basis  # noqa: E402

T20 = (20, 3)
D20 = (20, 2)
S20 = (20, 1)
BULL = (25, 2)
MISS = (0, 0)


def w(spieler, ziel, rest=None, check=False):
    return (spieler, ziel[0], ziel[1], rest, check)


def zeile(spieler_idx, n, m, rest=None, gecheckt=False):
    """Wurf-Zeile für die reinen Funktionen (wie eine Zeile aus der Tabelle wuerfe)."""
    return {'spieler_idx': spieler_idx, 'n': n, 'm': m, 'rest': rest, 'gecheckt': int(gecheckt)}


def aufn(spieler_idx, darts, bust=False):
    return {'spieler_idx': spieler_idx, 'darts': darts, 'bust': int(bust)}


def drei_darts():
    """Alle Summen mit drei Darts: je Dart Fehlwurf, 25, Bull, Single/Double/Triple 1–20. Dazu der letzte Dart eines Finishs."""
    felder = [0, 25, 50] + [n * m for n in range(1, 21) for m in (1, 2, 3)]
    scores = {a + b + c for a, b, c in itertools.product(felder, repeat=3)}
    doppel = [50] + [2 * n for n in range(1, 21)]
    finishs = {a + b + d for a, b, d in itertools.product(felder, felder, doppel)}   # 1–3 Darts: Fehlwurf zählt als 0
    return scores, finishs


class TestListen(unittest.TestCase):
    def test_unmoegliche_werte_rechnerisch(self):
        scores, finishs = drei_darts()
        self.assertEqual(sorted(set(range(0, 181)) - scores), list(abzeichen.SCORE_UNMOEGLICH))
        self.assertEqual(sorted(set(range(2, 171)) - finishs), list(abzeichen.FINISH_UNMOEGLICH))
        self.assertEqual(len(abzeichen.SCORE_MOEGLICH), 172)
        self.assertEqual(len(abzeichen.FINISH_MOEGLICH), 162)
        self.assertEqual(max(scores), 180)

    def test_stufen_tabelle(self):
        z = dict.fromkeys(('180er', 'ton', 'finish170', 'bull', 'shanghai', 'neundarter', 'legs', 'siege', 'online'), 0)
        z['doppel'] = (0, 0)
        z['180er'], z['legs'], z['bull'] = 9, 10, 2
        ab = {a['id']: a for a in abzeichen.abzeichen_liste(z)}
        self.assertEqual((ab['180er']['stufe'], ab['180er']['naechste']), (1, 10))
        self.assertEqual((ab['legs']['stufe'], ab['legs']['naechste']), (10, 50))
        self.assertEqual((ab['siege']['stufe'], ab['siege']['naechste']), (None, 1))
        self.assertEqual((ab['bull']['art'], ab['bull']['wert'], ab['bull']['erreicht']), ('ja', 2, True))
        self.assertFalse(ab['shanghai']['erreicht'])
        z['180er'] = 100
        self.assertEqual(abzeichen.abzeichen_liste(z)[0]['naechste'], None)

    def test_doppelquote_stufen(self):
        def stufe(versuche, treffer):
            z = dict.fromkeys(('180er', 'ton', 'finish170', 'bull', 'shanghai', 'neundarter', 'legs', 'siege', 'online'), 0)
            z['doppel'] = (versuche, treffer)
            return next(a for a in abzeichen.abzeichen_liste(z) if a['id'] == 'doppelquote')
        self.assertIsNone(stufe(29, 29)['stufe'])            # unter 30 Versuchen keine Stufe, auch bei 100 %
        self.assertEqual(stufe(29, 29)['wert'], 100.0)
        self.assertEqual(stufe(30, 7)['stufe'], None)         # 23,3 %
        self.assertEqual(stufe(30, 8)['stufe'], 25)           # 26,7 %
        self.assertEqual(stufe(30, 10)['stufe'], 33)          # 33,3 %, ganzzahlig 1000 ≥ 990
        self.assertEqual(stufe(100, 33)['stufe'], 33)         # genau 33 %
        self.assertEqual(stufe(100, 32)['stufe'], 25)
        self.assertEqual(stufe(30, 15)['stufe'], 50)
        self.assertEqual(stufe(30, 15)['naechste'], None)
        self.assertEqual(stufe(0, 0)['wert'], 0.0)


class TestZuordnung(unittest.TestCase):
    def test_zip_mit_aufnahmen(self):
        ws = [zeile(0, 20, 3, 501), zeile(0, 20, 3, 441), zeile(0, 20, 3, 381), zeile(1, 1, 1, 501), zeile(0, 5, 1, 321),
              zeile(0, 0, 0, 316), zeile(0, 0, 0, 316)]
        auf = [aufn(0, 3), aufn(0, 3, bust=True), aufn(1, 1)]
        erg = abzeichen.aufnahmen_zuordnen(ws, auf, {})
        self.assertEqual([len(g) for g, _ in erg[0]], [3, 3])
        self.assertEqual([b for _, b in erg[0]], [False, True])      # bust kommt aus der Tabelle aufnahmen
        self.assertEqual([len(g) for g, _ in erg[1]], [1])

    def test_darts_null_verbraucht_nichts(self):
        ws = [zeile(0, 20, 1, 501), zeile(0, 20, 1, 481), zeile(0, 20, 1, 461)]
        erg = abzeichen.aufnahmen_zuordnen(ws, [aufn(0, 0), aufn(0, 3)], {})
        self.assertEqual([len(g) for g, _ in erg[0]], [3])

    def test_heuristik_spielerwechsel_drei_darts_check(self):
        ws = [zeile(0, 20, 1, 501), zeile(0, 20, 1, 481), zeile(1, 5, 1, 501), zeile(0, 20, 1, 461),
              zeile(0, 20, 1, 441), zeile(0, 20, 1, 421), zeile(0, 20, 1, 401)]
        erg = abzeichen.aufnahmen_zuordnen(ws, [], {'out': 'double'})
        self.assertEqual([len(g) for g, _ in erg[0]], [2, 3, 1])      # Wechsel, dann 3 Darts, dann neue Aufnahme
        self.assertEqual([len(g) for g, _ in erg[1]], [1])
        auch = [zeile(0, 20, 2, 40, True), zeile(0, 20, 2, 40)]
        self.assertEqual([len(g) for g, _ in abzeichen.aufnahmen_zuordnen(auch, [], {})[0]], [1, 1])   # nach Check neu

    def test_heuristik_restkette_und_bust(self):
        # Bust mit zwei Darts, dasselbe Konto wirft sofort wieder (Rest springt zurück): zwei Aufnahmen
        ws = [zeile(0, 20, 3, 100), zeile(0, 20, 3, 40), zeile(0, 20, 3, 100), zeile(0, 20, 3, 40), zeile(0, 20, 1, 40)]
        erg = abzeichen.aufnahmen_zuordnen(ws, [], {'out': 'double'})[0]
        self.assertEqual([len(g) for g, _ in erg], [2, 2, 1])
        self.assertEqual([b for _, b in erg], [True, True, False])   # 40-60 < 0 ist Bust; die letzte Aufnahme ist offen
        # Rest 1 ist Bust, bei Single-Out nicht
        eins = [zeile(0, 19, 1, 20), zeile(0, 0, 0, 1)]
        self.assertTrue(abzeichen.aufnahmen_zuordnen(eins, [], {'out': 'double'})[0][0][1])
        self.assertFalse(abzeichen.aufnahmen_zuordnen(eins, [], {'out': 'single'})[0][0][1])
        # Rest 0 ohne Check-out ist Bust
        null = [zeile(0, 20, 1, 20)]
        self.assertTrue(abzeichen.aufnahmen_zuordnen(null, [], {'out': 'double'})[0][0][1])

    def test_summe_passt_nicht_dann_heuristik(self):
        ws = [zeile(0, 20, 1, 501), zeile(0, 20, 1, 481)]
        erg = abzeichen.aufnahmen_zuordnen(ws, [aufn(0, 3)], {'out': 'double'})   # Client meldet 3 Darts, aber 2 Würfe
        self.assertEqual([len(g) for g, _ in erg[0]], [2])


class TestBerechnung(Basis):
    def setUp(self):
        super().setUp()
        self.timo = self.konto('timo')
        self.lena = self.konto('lenamuster')

    def einfuegen(self, wuerfe, aufnahmen=None, spiel='x01', modus='501 DOUBLE-OUT', einst=None, sieg=(True, False)):
        b = self.spiel([{'name': 'Timo', 'konto': 'timo', 'ergebnis': {'sieg': sieg[0]}},
                        {'name': 'Lena', 'konto': 'lenamuster', 'ergebnis': {'sieg': sieg[1]}}],
                       sid=str(uuid.uuid4()), spiel=spiel, modus=modus,
                       einstellungen=einst if einst is not None else {'start': 501, 'out': 'double', 'inn': 'straight'},
                       wuerfe=[{'nr': i, 'spieler': s, 'x': None, 'y': None, 'n': n, 'm': m, 'rest': r, 'check': c}
                               for i, (s, n, m, r, c) in enumerate(wuerfe)],
                       aufnahmen=[{'spieler': s, 'nr': i, 'summe': su, 'darts': d, 'bust': bu}
                                  for i, (s, su, d, bu) in enumerate(aufnahmen or [])])
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            self.app.spiel_einfuegen(db, api.pruefe_spiel(b), 'timo')
            db.execute('COMMIT')
        finally:
            db.close()

    def rechne(self, konto='timo'):
        db = self.app.db()
        try:
            score, finish, z = abzeichen.berechne(db, konto)
        finally:
            db.close()
        return score, finish, z

    def test_180_und_score_sammlung(self):
        self.einfuegen([w(0, T20, 501), w(0, T20, 441), w(0, T20, 381), w(1, S20, 501), w(1, S20, 481), w(1, S20, 461),
                        w(0, T20, 321), w(0, T20, 261), w(0, (19, 3), 201)],
                       [(0, 180, 3, False), (1, 60, 3, False), (0, 177, 3, False)])
        score, finish, z = self.rechne()
        self.assertEqual((z['180er'], sorted(score)), (1, [177, 180]))
        self.assertEqual(finish, set())
        self.assertEqual(self.rechne('lenamuster')[0], {60})

    def test_177_ist_keine_180(self):
        self.einfuegen([w(0, T20, 501), w(0, T20, 441), w(0, (19, 3), 381)], [(0, 177, 3, False)])
        self.assertEqual(self.rechne()[2]['180er'], 0)

    def test_bust_zaehlt_nirgends_tabelle(self):
        self.einfuegen([w(0, T20, 501), w(0, T20, 441), w(0, T20, 381)], [(0, 180, 3, True)])
        score, finish, z = self.rechne()
        self.assertEqual((z['180er'], score), (0, set()))

    def test_bust_zaehlt_nirgends_heuristik(self):
        # Rest 100: T20, T20 → Endrest -20 = Bust (zwei Darts), danach 3 Fehlwürfe als eigene Aufnahme
        self.einfuegen([w(0, T20, 100), w(0, T20, 40), w(0, MISS, 100), w(0, MISS, 100), w(0, MISS, 100)])
        score, finish, z = self.rechne()
        self.assertEqual(score, {0})
        self.assertEqual(z['180er'], 0)

    def test_finish_170_bull_ton(self):
        self.einfuegen([w(0, T20, 170), w(0, T20, 110), w(0, BULL, 50, True)], [(0, 170, 3, False)])
        score, finish, z = self.rechne()
        self.assertEqual((z['finish170'], z['bull'], z['ton'], z['legs']), (1, 1, 1, 1))
        self.assertEqual(finish, {170})
        self.assertEqual(score, {170})

    def test_finish_99_ist_kein_ton(self):
        self.einfuegen([w(0, (19, 3), 99), w(0, (10, 1), 42), w(0, (16, 2), 32, True)], [(0, 99, 3, False)])
        score, finish, z = self.rechne()
        self.assertEqual((z['ton'], z['finish170'], z['bull'], z['legs']), (0, 0, 0, 1))
        self.assertEqual(finish, {99})

    def test_finish_unter_zwei_und_unmoeglich(self):
        # Check-out aus Rest 2 (D1) zählt als Finish 2, ein „Finish“ von 1 nie
        self.einfuegen([w(0, (1, 2), 2, True)], [(0, 2, 1, False)])
        self.assertEqual(self.rechne()[1], {2})

    def test_shanghai(self):
        self.einfuegen([w(0, S20, 501), w(0, D20, 481), w(0, T20, 441)], [(0, 121, 3, False)])
        self.assertEqual(self.rechne()[2]['shanghai'], 1)

    def test_kein_shanghai_ohne_triple(self):
        self.einfuegen([w(0, S20, 501), w(0, D20, 481), w(0, D20, 441)], [(0, 100, 3, False)])
        self.assertEqual(self.rechne()[2]['shanghai'], 0)

    def test_neun_darter_positiv_online_format(self):
        e = {'start': 501, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}
        auf = [{'spieler': 0, 'darts': [{'n': 20, 'm': 3, 'x': 0, 'y': 0}] * 3},
               {'spieler': 1, 'darts': [{'n': 1, 'm': 1, 'x': 0, 'y': 0}] * 3},
               {'spieler': 0, 'darts': [{'n': 20, 'm': 3, 'x': 0, 'y': 0}] * 3},
               {'spieler': 1, 'darts': [{'n': 1, 'm': 1, 'x': 0, 'y': 0}] * 3},
               {'spieler': 0, 'darts': [{'n': 20, 'm': 3, 'x': 0, 'y': 0}, {'n': 19, 'm': 3, 'x': 0, 'y': 0},
                                         {'n': 12, 'm': 2, 'x': 0, 'y': 0}]}]
        self.online_einspielen(e, auf)
        score, finish, z = self.rechne()
        self.assertEqual((z['neundarter'], z['180er'], z['legs'], z['siege'], z['online']), (1, 2, 1, 1, 1))
        self.assertEqual(finish, {141})
        self.assertEqual(z['ton'], 1)
        # Lena: kein Sieg, keine Online-Siege, 3 + 3 Einsen
        self.assertEqual(self.rechne('lenamuster')[2]['siege'], 0)

    def online_einspielen(self, e, auf):
        st, erg = online.nachrechnen(e, 0, auf)
        s = online.statistik_datensatz(str(uuid.uuid4()).replace('-', ''), e, ['Timo', 'Lena'], ['timo', 'lenamuster'], auf, erg,
                                       st, st['sieger'], {}, 1763000000000, 1763000600000)
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            self.app.spiel_einfuegen(db, s, api.ONLINE_KENNUNG)   # statistik_datensatz liefert schon das geprüfte Format
            db.execute('COMMIT')
        finally:
            db.close()

    def test_zehn_darts_sind_kein_neun_darter(self):
        d = lambda n, m: {'n': n, 'm': m, 'x': 0, 'y': 0}   # noqa: E731
        e = {'start': 501, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}
        auf = [{'spieler': 0, 'darts': [d(20, 3)] * 3}, {'spieler': 1, 'darts': [d(1, 1)] * 3},
               {'spieler': 0, 'darts': [d(20, 3)] * 3}, {'spieler': 1, 'darts': [d(1, 1)] * 3},
               {'spieler': 0, 'darts': [d(20, 3), d(20, 3), d(5, 1)]}, {'spieler': 1, 'darts': [d(1, 1)] * 3},
               {'spieler': 0, 'darts': [d(8, 2)]}]
        self.online_einspielen(e, auf)
        z = self.rechne()[2]
        self.assertEqual((z['neundarter'], z['legs']), (0, 1))

    def test_neun_darter_nur_ab_leg_beginn(self):
        # Leg 1: Lena checkt D20 aus Rest 40. Leg 2: Timo wirft 9 Darts bis 501 (kein Leg-Beginn-Fehler durch die Fremdwürfe davor)
        leg1 = [w(0, MISS, 501), w(0, MISS, 501), w(0, MISS, 501), w(1, D20, 40, True)]
        leg2 = [w(0, T20, 501), w(0, T20, 441), w(0, T20, 381), w(0, T20, 321), w(0, T20, 261), w(0, T20, 201),
                w(0, T20, 141), w(0, (19, 3), 81), w(0, (12, 2), 24, True)]
        self.einfuegen(leg1 + leg2)
        self.assertEqual(self.rechne()[2]['neundarter'], 1)
        # Gleiches Leg mit einem vorgezogenen Fehlwurf (10 Darts): kein weiterer 9-Darter
        self.einfuegen(leg1 + [w(0, MISS, 501)] + leg2)
        self.assertEqual(self.rechne()[2]['neundarter'], 1)

    def test_neun_darter_start_301_zaehlt_nicht(self):
        self.einfuegen([w(0, T20, 301), w(0, T20, 241), w(0, T20, 181), w(0, T20, 121), w(0, (19, 3), 61), w(0, (2, 2), 4, True)],
                       einst={'start': 301, 'out': 'double', 'inn': 'straight'}, modus='301 DOUBLE-OUT')
        self.assertEqual(self.rechne()[2]['neundarter'], 0)

    def test_doppelquote_zaehlt_nur_doppelversuche(self):
        # 40 (Versuch), 41 (kein), 42 (kein, über 40), 50 (Versuch), 3 (kein), 2 (Versuch, Treffer)
        self.einfuegen([w(0, MISS, 40), w(0, MISS, 41), w(0, MISS, 42), w(0, MISS, 50), w(0, MISS, 3), w(0, (1, 2), 2, True)])
        z = self.rechne()[2]
        self.assertEqual(z['doppel'], (3, 1))
        # Single-Out zählt nie
        self.einfuegen([w(0, MISS, 40)], einst={'start': 501, 'out': 'single', 'inn': 'straight'})
        self.assertEqual(self.rechne()[2]['doppel'], (3, 1))

    def test_siege_online_und_legs_nur_x01(self):
        self.einfuegen([w(0, D20, 40, True)])
        self.einfuegen([w(0, D20, 40, True)], sieg=(False, True))                    # verloren
        self.einfuegen([w(0, D20, 40, True)], spiel='121', modus='121')              # kein x01
        z = self.rechne()[2]
        self.assertEqual((z['siege'], z['online'], z['legs']), (1, 0, 2))
        score, finish, _ = self.rechne()
        self.assertEqual(finish, {40})

    def test_online_sieg_mit_gefaelschtem_modus_zaehlt_nicht(self):
        # Sicherheitsprüfung: modus kommt vom Client, nur gesendet_von zeigt ein vom Server gewertetes Online-Spiel
        self.einfuegen([w(0, D20, 40, True)], modus='501 DOUBLE-OUT ONLINE')
        z = self.rechne()[2]
        self.assertEqual((z['siege'], z['online']), (1, 0))

    def test_sammlungen_zaehlen_alle_modi(self):
        self.einfuegen([w(0, T20, None), w(0, T20, None), w(0, T20, None)], [(0, 180, 3, False)], spiel='cricket', modus='Cricket')
        score, finish, z = self.rechne()
        self.assertEqual((sorted(score), z['180er']), ([180], 0))         # Sammlung ja, Abzeichen nein

    def test_unvollstaendige_aufnahme_zaehlt_nicht_in_score_sammlung(self):
        self.einfuegen([w(0, T20, None), w(0, T20, None)], [(0, 120, 2, False)], spiel='halveit', modus='Halve-It')
        self.assertEqual(self.rechne()[0], set())

    def test_leer(self):
        score, finish, z = self.rechne()
        self.assertEqual((score, finish, z['doppel']), (set(), set(), (0, 0)))


class TestEndpunkt(Basis):
    def setUp(self):
        super().setUp()
        self.timo = self.konto('timo')
        self.anna = self.konto('anna')
        self.lena = self.konto('lenamuster')
        self.admin = self.konto('chef', 'admin')
        self.konto('fremd')
        self.konto('inaktiv')
        db = self.app.db()
        db.execute("UPDATE konten SET aktiv=0 WHERE name='inaktiv'")
        db.close()
        self.befreunden(self.timo, 'timo', self.anna, 'anna')
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'timo'}, cookie=self.lena)[0], 202)   # Lena → Timo offen (eingang)
        b = self.spiel([{'name': 'Timo', 'konto': 'timo', 'ergebnis': {'sieg': True}}], sid=str(uuid.uuid4()),
                       modus='501 DOUBLE-OUT', einstellungen={'start': 501, 'out': 'double', 'inn': 'straight'},
                       wuerfe=[{'nr': 0, 'spieler': 0, 'n': 20, 'm': 2, 'rest': 40, 'check': True}], aufnahmen=[])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.timo)[0], 201)

    def test_selbst_mit_sammlungen(self):
        st, j, _ = self.req('GET', '/api/abzeichen/timo', cookie=self.timo)
        self.assertEqual(st, 200)
        self.assertEqual(j['konto'], 'timo')
        self.assertEqual(j['sammlungen']['finish']['erreicht'], [40])
        self.assertEqual((j['sammlungen']['score']['moeglich'], j['sammlungen']['finish']['moeglich']), (172, 162))
        ab = {a['id']: a for a in j['abzeichen']}
        self.assertEqual((ab['legs']['wert'], ab['siege']['stufe']), (1, 1))

    def test_freund_sieht_abzeichen_ohne_sammlungen(self):
        st, j, _ = self.req('GET', '/api/abzeichen/timo', cookie=self.anna)
        self.assertEqual(st, 200)
        self.assertNotIn('sammlungen', j)
        self.assertEqual({a['id'] for a in j['abzeichen']}, {x[0] for x in abzeichen.ABZEICHEN})

    def test_admin_sieht_fremde_abzeichen_ohne_sammlungen(self):
        st, j, _ = self.req('GET', '/api/abzeichen/timo', cookie=self.admin)
        self.assertEqual(st, 200)
        self.assertNotIn('sammlungen', j)
        st, j, _ = self.req('GET', '/api/abzeichen/chef', cookie=self.admin)
        self.assertEqual((st, 'sammlungen' in j), (200, True))

    def test_gleiche_404_fuer_alles_andere(self):
        # eingang (Lena hat Timo angefragt), fremd, inaktiv, fehlend, ungültiger Name
        antworten = set()
        for name in ('lenamuster', 'fremd', 'inaktiv', 'gibtsnicht', 'x', 'A!'):
            st, j, _ = self.req('GET', f'/api/abzeichen/{name}', cookie=self.timo)
            self.assertEqual(st, 404, name)
            antworten.add((st, j['fehler']))
        self.assertEqual(antworten, {(404, 'Nicht gefunden.')})
        # Gegenseite: Timo sieht Lena nur als „eingang“ nicht; Lena sieht Timo (angefragt) auch nicht
        self.assertEqual(self.req('GET', '/api/abzeichen/timo', cookie=self.lena)[0], 404)

    def test_nur_get(self):
        for methode in ('POST', 'PUT', 'DELETE'):
            self.assertEqual(self.req(methode, '/api/abzeichen/timo', {}, cookie=self.timo)[0], 405, methode)

    def test_ohne_sitzung(self):
        self.assertEqual(self.req('GET', '/api/abzeichen/timo')[0], 401)

    def test_rate_limit(self):
        stati = [self.req('GET', '/api/abzeichen/timo', cookie=self.timo)[0] for _ in range(abzeichen.ABRUF_PRO_MINUTE + 1)]
        self.assertEqual((stati.count(200), stati[-1]), (abzeichen.ABRUF_PRO_MINUTE, 429))

    def test_volle_rechenplaetze_antworten_429(self):
        for _ in range(abzeichen.RECHNUNGEN_GLEICHZEITIG):
            abzeichen._rechnungen.acquire()
        try:
            voll = self.req('GET', '/api/abzeichen/timo', cookie=self.timo)[0]
        finally:
            for _ in range(abzeichen.RECHNUNGEN_GLEICHZEITIG):
                abzeichen._rechnungen.release()
        self.assertEqual((voll, self.req('GET', '/api/abzeichen/timo', cookie=self.timo)[0]), (429, 200))


if __name__ == '__main__':
    unittest.main()
