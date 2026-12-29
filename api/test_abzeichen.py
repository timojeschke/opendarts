# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for badges and collections (api/abzeichen.py).

  python3 -m unittest discover -s api
Own temp DB like the other tests; the games are inserted directly (format of check_game).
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


def w(player, target, remainder=None, check=False):
    return (player, target[0], target[1], remainder, check)


def throw_row(player_idx, n, m, remainder=None, checked_out=False):
    """Throw row for the pure functions (like a row from the table wuerfe)."""
    return {'spieler_idx': player_idx, 'n': n, 'm': m, 'rest': remainder, 'gecheckt': int(checked_out)}


def visit_row(player_idx, darts, bust=False):
    return {'spieler_idx': player_idx, 'darts': darts, 'bust': int(bust)}


def three_darts():
    """All sums with three darts: per dart miss, 25, bull, single/double/triple 1–20. Plus the last dart of a finish."""
    fields = [0, 25, 50] + [n * m for n in range(1, 21) for m in (1, 2, 3)]
    scores = {a + b + c for a, b, c in itertools.product(fields, repeat=3)}
    doubles = [50] + [2 * n for n in range(1, 21)]
    finishes = {a + b + d for a, b, d in itertools.product(fields, fields, doubles)}   # 1–3 darts: a missed throw counts as 0
    return scores, finishes


class TestLists(unittest.TestCase):
    def test_impossible_values_by_calculation(self):
        scores, finishes = three_darts()
        self.assertEqual(sorted(set(range(0, 181)) - scores), list(abzeichen.SCORE_IMPOSSIBLE))
        self.assertEqual(sorted(set(range(2, 171)) - finishes), list(abzeichen.FINISH_IMPOSSIBLE))
        self.assertEqual(len(abzeichen.SCORE_POSSIBLE), 172)
        self.assertEqual(len(abzeichen.FINISH_POSSIBLE), 162)
        self.assertEqual(max(scores), 180)

    def test_level_table(self):
        z = dict.fromkeys(('180er', 'ton', 'finish170', 'bull', 'shanghai', 'neundarter', 'legs', 'siege', 'online'), 0)
        z['doppel'] = (0, 0)
        z['180er'], z['legs'], z['bull'] = 9, 10, 2
        ab = {a['id']: a for a in abzeichen.badge_list(z)}
        self.assertEqual((ab['180er']['stufe'], ab['180er']['naechste']), (1, 10))
        self.assertEqual((ab['legs']['stufe'], ab['legs']['naechste']), (10, 50))
        self.assertEqual((ab['siege']['stufe'], ab['siege']['naechste']), (None, 1))
        self.assertEqual((ab['bull']['art'], ab['bull']['wert'], ab['bull']['erreicht']), ('ja', 2, True))
        self.assertFalse(ab['shanghai']['erreicht'])
        z['180er'] = 100
        self.assertEqual(abzeichen.badge_list(z)[0]['naechste'], None)

    def test_double_rate_levels(self):
        def level(attempts, hits):
            z = dict.fromkeys(('180er', 'ton', 'finish170', 'bull', 'shanghai', 'neundarter', 'legs', 'siege', 'online'), 0)
            z['doppel'] = (attempts, hits)
            return next(a for a in abzeichen.badge_list(z) if a['id'] == 'doppelquote')
        self.assertIsNone(level(29, 29)['stufe'])            # below 30 attempts no level, even at 100 %
        self.assertEqual(level(29, 29)['wert'], 100.0)
        self.assertEqual(level(30, 7)['stufe'], None)         # 23.3 %
        self.assertEqual(level(30, 8)['stufe'], 25)           # 26.7 %
        self.assertEqual(level(30, 10)['stufe'], 33)          # 33.3 %, integer 1000 ≥ 990
        self.assertEqual(level(100, 33)['stufe'], 33)         # exactly 33 %
        self.assertEqual(level(100, 32)['stufe'], 25)
        self.assertEqual(level(30, 15)['stufe'], 50)
        self.assertEqual(level(30, 15)['naechste'], None)
        self.assertEqual(level(0, 0)['wert'], 0.0)


class TestAssignment(unittest.TestCase):
    def test_zip_with_visits(self):
        rows = [throw_row(0, 20, 3, 501), throw_row(0, 20, 3, 441), throw_row(0, 20, 3, 381), throw_row(1, 1, 1, 501), throw_row(0, 5, 1, 321),
              throw_row(0, 0, 0, 316), throw_row(0, 0, 0, 316)]
        visit_rows = [visit_row(0, 3), visit_row(0, 3, bust=True), visit_row(1, 1)]
        res = abzeichen.assign_visits(rows, visit_rows, {})
        self.assertEqual([len(g) for g, _ in res[0]], [3, 3])
        self.assertEqual([b for _, b in res[0]], [False, True])      # bust comes from the table aufnahmen
        self.assertEqual([len(g) for g, _ in res[1]], [1])

    def test_zero_darts_consume_nothing(self):
        rows = [throw_row(0, 20, 1, 501), throw_row(0, 20, 1, 481), throw_row(0, 20, 1, 461)]
        res = abzeichen.assign_visits(rows, [visit_row(0, 0), visit_row(0, 3)], {})
        self.assertEqual([len(g) for g, _ in res[0]], [3])

    def test_heuristic_player_change_three_darts_checkout(self):
        rows = [throw_row(0, 20, 1, 501), throw_row(0, 20, 1, 481), throw_row(1, 5, 1, 501), throw_row(0, 20, 1, 461),
              throw_row(0, 20, 1, 441), throw_row(0, 20, 1, 421), throw_row(0, 20, 1, 401)]
        res = abzeichen.assign_visits(rows, [], {'out': 'double'})
        self.assertEqual([len(g) for g, _ in res[0]], [2, 3, 1])      # Change, then 3 darts, then new visit
        self.assertEqual([len(g) for g, _ in res[1]], [1])
        also = [throw_row(0, 20, 2, 40, True), throw_row(0, 20, 2, 40)]
        self.assertEqual([len(g) for g, _ in abzeichen.assign_visits(also, [], {})[0]], [1, 1])   # new after check

    def test_heuristic_remainder_chain_and_bust(self):
        # Bust with two darts, the same account throws again at once (remainder jumps back): two visits
        rows = [throw_row(0, 20, 3, 100), throw_row(0, 20, 3, 40), throw_row(0, 20, 3, 100), throw_row(0, 20, 3, 40), throw_row(0, 20, 1, 40)]
        res = abzeichen.assign_visits(rows, [], {'out': 'double'})[0]
        self.assertEqual([len(g) for g, _ in res], [2, 2, 1])
        self.assertEqual([b for _, b in res], [True, True, False])   # 40-60 < 0 is a bust; the last visit is open
        # Remainder 1 is a bust, not with single-out
        one = [throw_row(0, 19, 1, 20), throw_row(0, 0, 0, 1)]
        self.assertTrue(abzeichen.assign_visits(one, [], {'out': 'double'})[0][0][1])
        self.assertFalse(abzeichen.assign_visits(one, [], {'out': 'single'})[0][0][1])
        # Remainder 0 without check-out is a bust
        zero = [throw_row(0, 20, 1, 20)]
        self.assertTrue(abzeichen.assign_visits(zero, [], {'out': 'double'})[0][0][1])

    def test_sum_mismatch_falls_back_to_heuristic(self):
        rows = [throw_row(0, 20, 1, 501), throw_row(0, 20, 1, 481)]
        res = abzeichen.assign_visits(rows, [visit_row(0, 3)], {'out': 'double'})   # Client reports 3 darts, but 2 throws
        self.assertEqual([len(g) for g, _ in res[0]], [2])


class TestCalculation(Basis):
    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom')
        self.lena = self.konto('lenamuster')

    def insert_game(self, throws, visits=None, game='x01', modus='501 DOUBLE-OUT', settings=None, sieg=(True, False)):
        b = self.game([{'name': 'Tom', 'konto': 'tom', 'ergebnis': {'sieg': sieg[0]}},
                        {'name': 'Lena', 'konto': 'lenamuster', 'ergebnis': {'sieg': sieg[1]}}],
                       sid=str(uuid.uuid4()), spiel=game, modus=modus,
                       einstellungen=settings if settings is not None else {'start': 501, 'out': 'double', 'inn': 'straight'},
                       wuerfe=[{'nr': i, 'spieler': s, 'x': None, 'y': None, 'n': n, 'm': m, 'rest': r, 'check': c}
                               for i, (s, n, m, r, c) in enumerate(throws)],
                       aufnahmen=[{'spieler': s, 'nr': i, 'summe': su, 'darts': d, 'bust': bu}
                                  for i, (s, su, d, bu) in enumerate(visits or [])])
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            self.app.write_game(db, api.check_game(b), 'tom')
            db.execute('COMMIT')
        finally:
            db.close()

    def calculate(self, account='tom'):
        db = self.app.db()
        try:
            score, finish, z = abzeichen.compute(db, account)
        finally:
            db.close()
        return score, finish, z

    def test_180_and_score_collection(self):
        self.insert_game([w(0, T20, 501), w(0, T20, 441), w(0, T20, 381), w(1, S20, 501), w(1, S20, 481), w(1, S20, 461),
                        w(0, T20, 321), w(0, T20, 261), w(0, (19, 3), 201)],
                       [(0, 180, 3, False), (1, 60, 3, False), (0, 177, 3, False)])
        score, finish, z = self.calculate()
        self.assertEqual((z['180er'], sorted(score)), (1, [177, 180]))
        self.assertEqual(finish, set())
        self.assertEqual(self.calculate('lenamuster')[0], {60})

    def test_177_is_not_180(self):
        self.insert_game([w(0, T20, 501), w(0, T20, 441), w(0, (19, 3), 381)], [(0, 177, 3, False)])
        self.assertEqual(self.calculate()[2]['180er'], 0)

    def test_bust_counts_nowhere_table(self):
        self.insert_game([w(0, T20, 501), w(0, T20, 441), w(0, T20, 381)], [(0, 180, 3, True)])
        score, finish, z = self.calculate()
        self.assertEqual((z['180er'], score), (0, set()))

    def test_bust_counts_nowhere_heuristic(self):
        # Remainder 100: T20, T20 → final remainder -20 = bust (two darts), then 3 missed throws as a visit of their own
        self.insert_game([w(0, T20, 100), w(0, T20, 40), w(0, MISS, 100), w(0, MISS, 100), w(0, MISS, 100)])
        score, finish, z = self.calculate()
        self.assertEqual(score, {0})
        self.assertEqual(z['180er'], 0)

    def test_finish_170_bull_ton(self):
        self.insert_game([w(0, T20, 170), w(0, T20, 110), w(0, BULL, 50, True)], [(0, 170, 3, False)])
        score, finish, z = self.calculate()
        self.assertEqual((z['finish170'], z['bull'], z['ton'], z['legs']), (1, 1, 1, 1))
        self.assertEqual(finish, {170})
        self.assertEqual(score, {170})

    def test_finish_99_is_not_ton(self):
        self.insert_game([w(0, (19, 3), 99), w(0, (10, 1), 42), w(0, (16, 2), 32, True)], [(0, 99, 3, False)])
        score, finish, z = self.calculate()
        self.assertEqual((z['ton'], z['finish170'], z['bull'], z['legs']), (0, 0, 0, 1))
        self.assertEqual(finish, {99})

    def test_finish_below_two_and_impossible(self):
        # Check-out from remainder 2 (D1) counts as finish 2, a "finish" of 1 never
        self.insert_game([w(0, (1, 2), 2, True)], [(0, 2, 1, False)])
        self.assertEqual(self.calculate()[1], {2})

    def test_shanghai(self):
        self.insert_game([w(0, S20, 501), w(0, D20, 481), w(0, T20, 441)], [(0, 121, 3, False)])
        self.assertEqual(self.calculate()[2]['shanghai'], 1)

    def test_no_shanghai_without_triple(self):
        self.insert_game([w(0, S20, 501), w(0, D20, 481), w(0, D20, 441)], [(0, 100, 3, False)])
        self.assertEqual(self.calculate()[2]['shanghai'], 0)

    def test_nine_darter_positive_online_format(self):
        e = {'start': 501, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}
        visit_rows = [{'spieler': 0, 'darts': [{'n': 20, 'm': 3, 'x': 0, 'y': 0}] * 3},
               {'spieler': 1, 'darts': [{'n': 1, 'm': 1, 'x': 0, 'y': 0}] * 3},
               {'spieler': 0, 'darts': [{'n': 20, 'm': 3, 'x': 0, 'y': 0}] * 3},
               {'spieler': 1, 'darts': [{'n': 1, 'm': 1, 'x': 0, 'y': 0}] * 3},
               {'spieler': 0, 'darts': [{'n': 20, 'm': 3, 'x': 0, 'y': 0}, {'n': 19, 'm': 3, 'x': 0, 'y': 0},
                                         {'n': 12, 'm': 2, 'x': 0, 'y': 0}]}]
        self.play_online(e, visit_rows)
        score, finish, z = self.calculate()
        self.assertEqual((z['neundarter'], z['180er'], z['legs'], z['siege'], z['online']), (1, 2, 1, 1, 1))
        self.assertEqual(finish, {141})
        self.assertEqual(z['ton'], 1)
        # Second player: no win, no online wins, 3 + 3 ones
        self.assertEqual(self.calculate('lenamuster')[2]['siege'], 0)

    def play_online(self, e, visit_rows):
        st, res = online.replay(e, 0, visit_rows)
        s = online.statistics_record(str(uuid.uuid4()).replace('-', ''), e, ['Tom', 'Lena'], ['tom', 'lenamuster'], visit_rows, res,
                                       st, st['sieger'], {}, 1763000000000, 1763000600000)
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            self.app.write_game(db, s, api.ONLINE_MARKER)   # statistics_record already returns the checked format
            db.execute('COMMIT')
        finally:
            db.close()

    def test_ten_darts_are_no_nine_darter(self):
        d = lambda n, m: {'n': n, 'm': m, 'x': 0, 'y': 0}   # noqa: E731
        e = {'start': 501, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}
        visit_rows = [{'spieler': 0, 'darts': [d(20, 3)] * 3}, {'spieler': 1, 'darts': [d(1, 1)] * 3},
               {'spieler': 0, 'darts': [d(20, 3)] * 3}, {'spieler': 1, 'darts': [d(1, 1)] * 3},
               {'spieler': 0, 'darts': [d(20, 3), d(20, 3), d(5, 1)]}, {'spieler': 1, 'darts': [d(1, 1)] * 3},
               {'spieler': 0, 'darts': [d(8, 2)]}]
        self.play_online(e, visit_rows)
        z = self.calculate()[2]
        self.assertEqual((z['neundarter'], z['legs']), (0, 1))

    def test_nine_darter_only_from_leg_start(self):
        # Leg 1: the second player checks D20 from remainder 40. Leg 2: the first player throws 9 darts to 501 (no leg-start error from the foreign throws before)
        leg1 = [w(0, MISS, 501), w(0, MISS, 501), w(0, MISS, 501), w(1, D20, 40, True)]
        leg2 = [w(0, T20, 501), w(0, T20, 441), w(0, T20, 381), w(0, T20, 321), w(0, T20, 261), w(0, T20, 201),
                w(0, T20, 141), w(0, (19, 3), 81), w(0, (12, 2), 24, True)]
        self.insert_game(leg1 + leg2)
        self.assertEqual(self.calculate()[2]['neundarter'], 1)
        # Same leg with an earlier missed throw (10 darts): no further nine-darter
        self.insert_game(leg1 + [w(0, MISS, 501)] + leg2)
        self.assertEqual(self.calculate()[2]['neundarter'], 1)

    def test_nine_darter_start_301_does_not_count(self):
        self.insert_game([w(0, T20, 301), w(0, T20, 241), w(0, T20, 181), w(0, T20, 121), w(0, (19, 3), 61), w(0, (2, 2), 4, True)],
                       settings={'start': 301, 'out': 'double', 'inn': 'straight'}, modus='301 DOUBLE-OUT')
        self.assertEqual(self.calculate()[2]['neundarter'], 0)

    def test_double_rate_counts_only_double_attempts(self):
        # 40 (attempt), 41 (none), 42 (none, over 40), 50 (attempt), 3 (none), 2 (attempt, hit)
        self.insert_game([w(0, MISS, 40), w(0, MISS, 41), w(0, MISS, 42), w(0, MISS, 50), w(0, MISS, 3), w(0, (1, 2), 2, True)])
        z = self.calculate()[2]
        self.assertEqual(z['doppel'], (3, 1))
        # Single-out never counts
        self.insert_game([w(0, MISS, 40)], settings={'start': 501, 'out': 'single', 'inn': 'straight'})
        self.assertEqual(self.calculate()[2]['doppel'], (3, 1))

    def test_wins_online_and_legs_only_x01(self):
        self.insert_game([w(0, D20, 40, True)])
        self.insert_game([w(0, D20, 40, True)], sieg=(False, True))                    # lost
        self.insert_game([w(0, D20, 40, True)], game='121', modus='121')              # not x01
        z = self.calculate()[2]
        self.assertEqual((z['siege'], z['online'], z['legs']), (1, 0, 2))
        score, finish, _ = self.calculate()
        self.assertEqual(finish, {40})

    def test_online_win_with_forged_mode_does_not_count(self):
        # modus comes from the client, only gesendet_von marks a game scored by the server as online
        self.insert_game([w(0, D20, 40, True)], modus='501 DOUBLE-OUT ONLINE')
        z = self.calculate()[2]
        self.assertEqual((z['siege'], z['online']), (1, 0))

    def test_collections_count_all_modes(self):
        self.insert_game([w(0, T20, None), w(0, T20, None), w(0, T20, None)], [(0, 180, 3, False)], game='cricket', modus='Cricket')
        score, finish, z = self.calculate()
        self.assertEqual((sorted(score), z['180er']), ([180], 0))         # collection yes, badge no

    def test_incomplete_visit_does_not_count_in_score_collection(self):
        self.insert_game([w(0, T20, None), w(0, T20, None)], [(0, 120, 2, False)], game='halveit', modus='Halve-It')
        self.assertEqual(self.calculate()[0], set())

    def test_empty(self):
        score, finish, z = self.calculate()
        self.assertEqual((score, finish, z['doppel']), (set(), set(), (0, 0)))


class TestEndpoint(Basis):
    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom')
        self.anna = self.konto('anna')
        self.lena = self.konto('lenamuster')
        self.admin = self.konto('chef', 'admin')
        self.konto('fremd')
        self.konto('inaktiv')
        db = self.app.db()
        db.execute("UPDATE konten SET aktiv=0 WHERE name='inaktiv'")
        db.close()
        self.make_friends(self.tom, 'tom', self.anna, 'anna')
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'tom'}, cookie=self.lena)[0], 202)   # second user → first user open (eingang)
        b = self.game([{'name': 'Tom', 'konto': 'tom', 'ergebnis': {'sieg': True}}], sid=str(uuid.uuid4()),
                       modus='501 DOUBLE-OUT', einstellungen={'start': 501, 'out': 'double', 'inn': 'straight'},
                       wuerfe=[{'nr': 0, 'spieler': 0, 'n': 20, 'm': 2, 'rest': 40, 'check': True}], aufnahmen=[])
        self.assertEqual(self.req('POST', '/api/spiele', b, cookie=self.tom)[0], 201)

    def test_self_with_collections(self):
        st, j, _ = self.req('GET', '/api/abzeichen/tom', cookie=self.tom)
        self.assertEqual(st, 200)
        self.assertEqual(j['konto'], 'tom')
        self.assertEqual(j['sammlungen']['finish']['erreicht'], [40])
        self.assertEqual((j['sammlungen']['score']['moeglich'], j['sammlungen']['finish']['moeglich']), (172, 162))
        ab = {a['id']: a for a in j['abzeichen']}
        self.assertEqual((ab['legs']['wert'], ab['siege']['stufe']), (1, 1))

    def test_friend_sees_badges_without_collections(self):
        st, j, _ = self.req('GET', '/api/abzeichen/tom', cookie=self.anna)
        self.assertEqual(st, 200)
        self.assertNotIn('sammlungen', j)
        self.assertEqual({a['id'] for a in j['abzeichen']}, {x[0] for x in abzeichen.BADGES})

    def test_admin_sees_foreign_badges_without_collections(self):
        st, j, _ = self.req('GET', '/api/abzeichen/tom', cookie=self.admin)
        self.assertEqual(st, 200)
        self.assertNotIn('sammlungen', j)
        st, j, _ = self.req('GET', '/api/abzeichen/chef', cookie=self.admin)
        self.assertEqual((st, 'sammlungen' in j), (200, True))

    def test_same_404_for_everything_else(self):
        # eingang (the second user asked the first), foreign, inactive, missing, invalid name
        answers = set()
        for name in ('lenamuster', 'fremd', 'inaktiv', 'gibtsnicht', 'x', 'A!'):
            st, j, _ = self.req('GET', f'/api/abzeichen/{name}', cookie=self.tom)
            self.assertEqual(st, 404, name)
            answers.add((st, j['fehler']))
        self.assertEqual(answers, {(404, 'Nicht gefunden.')})
        # Other side: the first user does not see the second as "eingang"; the second does not see the first (angefragt) either
        self.assertEqual(self.req('GET', '/api/abzeichen/tom', cookie=self.lena)[0], 404)

    def test_get_only(self):
        for method in ('POST', 'PUT', 'DELETE'):
            self.assertEqual(self.req(method, '/api/abzeichen/tom', {}, cookie=self.tom)[0], 405, method)

    def test_without_session(self):
        self.assertEqual(self.req('GET', '/api/abzeichen/tom')[0], 401)

    def test_rate_limit(self):
        statuses = [self.req('GET', '/api/abzeichen/tom', cookie=self.tom)[0] for _ in range(abzeichen.FETCHES_PER_MINUTE + 1)]
        self.assertEqual((statuses.count(200), statuses[-1]), (abzeichen.FETCHES_PER_MINUTE, 429))

    def test_full_calculation_slots_answer_429(self):
        for _ in range(abzeichen.CALCULATIONS_CONCURRENT):
            abzeichen._calculations.acquire()
        try:
            full = self.req('GET', '/api/abzeichen/tom', cookie=self.tom)[0]
        finally:
            for _ in range(abzeichen.CALCULATIONS_CONCURRENT):
                abzeichen._calculations.release()
        self.assertEqual((full, self.req('GET', '/api/abzeichen/tom', cookie=self.tom)[0]), (429, 200))


if __name__ == '__main__':
    unittest.main()
