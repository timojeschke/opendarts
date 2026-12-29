# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for online matches (api/online.py): invitation, move order, X01 check, rights, long poll, expiry.

  python3 -m unittest discover -s api
"""
import json
import os
import sqlite3
import sys
import threading
import time
import unittest
from contextlib import redirect_stderr
from io import StringIO
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import darts_api as api  # noqa: E402
import online  # noqa: E402
from test_darts_api import Basis  # noqa: E402

E170 = {'start': 170, 'out': 'double', 'inn': 'straight', 'legs': 1, 'sets': 0}


def d(n, m, x=None, y=None):
    return {'n': n, 'm': m, 'x': x, 'y': y}


class TestRules(unittest.TestCase):
    def test_bust_and_check(self):
        r = online.score_visit(40, True, [d(20, 2)], 'double', 'straight')
        self.assertTrue(r['check'])
        r = online.score_visit(40, True, [d(20, 1), d(19, 1)], 'double', 'straight')
        self.assertTrue(r['bust'])
        r = online.score_visit(40, True, [d(20, 1), d(20, 1)], 'double', 'straight')
        self.assertTrue(r['bust'])   # Single to zero with double-out
        r = online.score_visit(3, True, [d(1, 1)], 'double', 'straight')
        self.assertFalse(r['bust'])   # 3-1=2 stays playable (D1)
        with self.assertRaises(ValueError):
            online.score_visit(40, True, [d(20, 2), d(1, 1)], 'double', 'straight')

    def test_remainder_1_is_bust(self):
        self.assertTrue(online.score_visit(3, True, [d(2, 1)], 'double', 'straight')['bust'])
        self.assertFalse(online.score_visit(3, True, [d(2, 1)], 'single', 'straight')['bust'])

    def test_double_in(self):
        r = online.score_visit(501, False, [d(20, 3), d(20, 2), d(20, 1)], 'double', 'double')
        self.assertEqual((r['summe'], r['drin']), (60, True))

    def test_master_out(self):
        self.assertTrue(online.score_visit(60, True, [d(20, 3)], 'master', 'straight')['check'])
        self.assertTrue(online.score_visit(60, True, [d(20, 3)], 'double', 'straight')['bust'])

    def test_legs_and_first_thrower(self):
        e = dict(E170, legs=2)
        visit_list = [{'spieler': 1, 'darts': [d(20, 3), d(20, 3), d(25, 2)]},      # Leg 1: player 1 checks 170
               {'spieler': 0, 'darts': [d(20, 3), d(20, 3), d(25, 2)]}]      # Leg 2: the throw-first player switches to 0
        st, results = online.replay(e, 1, visit_list)
        self.assertEqual(st['legs'], [1, 1])
        self.assertEqual(st['leg'], 3)
        self.assertEqual(st['dran'], 1)
        with self.assertRaises(ValueError):
            online.replay(e, 0, visit_list)   # wrong first thrower: player 1 is not up

    def test_first_thrower_of_a_new_set(self):
        e = dict(E170, legs=2, sets=2)
        check = [d(20, 3), d(20, 3), d(25, 2)]
        miss = [d(1, 1), d(1, 1), d(1, 1)]
        visit_list = [{'spieler': 0, 'darts': check},   # set 1, leg 1: player 0 throws first
                      {'spieler': 1, 'darts': miss},    # set 1, leg 2: player 1 throws first
                      {'spieler': 0, 'darts': check},   # player 0 wins the set
                      {'spieler': 1, 'darts': miss}]    # set 2, leg 1: the seat after the first thrower of set 1
        st, _ = online.replay(e, 0, visit_list)
        self.assertEqual((st['sets'], st['legs'], st['starter']), ([1, 0], [0, 0], 1))
        self.assertEqual(st['dran'], 0)
        st, _ = online.replay(e, 0, visit_list + [{'spieler': 0, 'darts': check}])
        self.assertEqual((st['legs'], st['starter'], st['dran']), ([1, 0], 0, 0), 'the next leg of the set switches again')


class TestOnline(Basis):
    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom', 'admin', anzeige='Tom')
        self.lena = self.konto('lenamuster', anzeige='Lena')
        self.fremd = self.konto('fremd', anzeige='Fremd')
        self.make_friends(self.tom, 'tom', self.lena, 'lenamuster')

    def invite(self, e=None):
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': e or E170}, cookie=self.tom)
        self.assertEqual(st, 201, j)
        return j['id']

    def started(self, e=None):
        mid = self.invite(e)
        st, j, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)
        self.assertEqual(st, 200, j)
        return mid, j

    def who_is_up(self, j):
        return self.tom if j['stand']['dran'] == 0 else self.lena

    def test_accept_invitation_and_list_open(self):
        mid = self.invite()
        st, j, _ = self.req('GET', '/api/online/offen', cookie=self.lena)
        self.assertEqual([x['id'] for x in j['eingehend']], [mid])
        self.assertEqual(j['eingehend'][0]['von']['anzeigename'], 'Tom')
        st, j, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.tom)
        self.assertEqual(st, 409)    # only the invitee accepts
        st, j, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)
        self.assertEqual((st, j['status']), (200, 'laeuft'))
        self.assertIn(j['anwurf'], (0, 1))

    def test_decline_and_withdraw(self):
        mid = self.invite()
        st, j, _ = self.req('POST', f'/api/online/{mid}/ablehnen', {}, cookie=self.lena)
        self.assertEqual(j['status'], 'abgelehnt')
        mid = self.invite()
        st, j, _ = self.req('POST', f'/api/online/{mid}/ablehnen', {}, cookie=self.tom)
        self.assertEqual(j['status'], 'zurueckgezogen')

    def test_strangers_have_no_access(self):
        mid, _ = self.started()
        for m, p in (('GET', f'/api/online/{mid}'), ('GET', f'/api/online/{mid}/ereignisse?warte=0')):
            st, _, _ = self.req(m, p, cookie=self.fremd)
            self.assertEqual(st, 403)
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 1)]}, cookie=self.fremd)
        self.assertEqual(st, 403)

    def test_csrf(self):
        st, _, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster'}, cookie=self.tom, origin='https://boese.example')
        self.assertEqual(st, 403)

    def test_turn_order_and_leg(self):
        mid, j = self.started()
        on_turn = self.who_is_up(j)
        other = self.lena if on_turn is self.tom else self.tom
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 1)]}, cookie=other)
        self.assertEqual(st, 409)    # not up
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 3), d(20, 3), d(20, 1)]}, cookie=on_turn)
        self.assertEqual((st, j['stand']['rest'][j['stand']['dran'] ^ 1]), (200, 30))
        # sent twice: harmless
        st, j2, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 3), d(20, 3), d(20, 1)]}, cookie=on_turn)
        self.assertEqual((st, len(j2['aufnahmen'])), (200, 1))
        # Opponent checks 170, the match (1 leg) is over
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 1, 'darts': [d(20, 3), d(20, 3), d(25, 2)]}, cookie=other)
        self.assertEqual((st, j['status']), (200, 'beendet'))
        self.assertTrue(j['aufnahmen'][-1]['check'])
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 2, 'darts': [d(20, 1)]}, cookie=on_turn)
        self.assertEqual(st, 409)

    def test_invalid_darts(self):
        mid, j = self.started()
        on_turn = self.who_is_up(j)
        for darts in ([d(21, 1)], [d(25, 3)], [d(0, 1)], [d(20, 1)] * 4, [], [d(20, 1, 999, 0)]):
            st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': darts}, cookie=on_turn)
            self.assertEqual(st, 400, darts)
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 3), d(20, 3), d(25, 2), d(1, 1)][:3] + []}, cookie=on_turn)
        self.assertEqual(st, 200)   # 170 checked is valid

    def test_bust_is_detected(self):
        mid, j = self.started()
        on_turn = self.who_is_up(j)
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 3), d(20, 3), d(20, 3)]}, cookie=on_turn)
        self.assertEqual(st, 200)
        self.assertTrue(j['aufnahmen'][0]['bust'])
        self.assertEqual(j['stand']['rest'], [170, 170])

    def test_correction(self):
        mid, j = self.started()
        on_turn = self.who_is_up(j)
        self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(1, 1), d(1, 1), d(1, 1)]}, cookie=on_turn)
        st, j, _ = self.req('POST', f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(20, 1), d(1, 1), d(1, 1)]}, cookie=on_turn)
        self.assertEqual((st, j['aufnahmen'][0]['summe']), (200, 22))
        other = self.lena if on_turn is self.tom else self.tom
        st, _, _ = self.req('POST', f'/api/online/{mid}/dart', {'nr': 1, 'i': 0, 'dart': d(20, 1)}, cookie=other)
        self.assertEqual(st, 200)
        st, _, _ = self.req('POST', f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(20, 1)]}, cookie=on_turn)
        self.assertEqual(st, 409)   # Opponent has already thrown

    def test_long_poll_delivers_and_times_out(self):
        mid, j = self.started()
        since = j['ereignis_nr']
        t = time.monotonic()
        st, j0, _ = self.req('GET', f'/api/online/{mid}/ereignisse?seit={since}&warte=1', cookie=self.tom)
        self.assertEqual((st, j0['ereignisse']), (200, []))
        self.assertGreaterEqual(time.monotonic() - t, 0.9)
        on_turn = self.who_is_up(j)
        outcome = {}

        def wait():
            outcome['a'] = self.req('GET', f'/api/online/{mid}/ereignisse?seit={since}&warte=10', cookie=self.tom)
        th = threading.Thread(target=wait)
        th.start()
        time.sleep(0.3)
        self.req('POST', f'/api/online/{mid}/dart', {'nr': 0, 'i': 0, 'dart': d(20, 3, 0, -103)}, cookie=on_turn)
        th.join(5)
        st, j1, _ = outcome['a']
        self.assertEqual(st, 200)
        self.assertEqual(j1['ereignisse'][0]['art'], 'dart')
        self.assertEqual(j1['ereignisse'][0]['daten']['dart']['n'], 20)

    def test_invitation_expires(self):
        mid = self.invite()
        old = online.INVITATION_MS
        try:
            online.INVITATION_MS = -1
            st, j, _ = self.req('GET', f'/api/online/{mid}', cookie=self.lena)
            self.assertEqual(j['status'], 'abgelaufen')
            st, _, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)
            self.assertEqual(st, 409)
        finally:
            online.INVITATION_MS = old

    def test_resign(self):
        mid, _ = self.started()
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.tom)
        self.assertEqual((st, j['status'], j['sieger']), (200, 'aufgegeben', 1))

    # ----- Refused writes leave the match as it was -----
    def match_view(self, mid):
        st, j, _ = self.req('GET', f'/api/online/{mid}', cookie=self.tom)
        self.assertEqual(st, 200, j)
        return j

    def refused(self, mid, action, body, cookie):
        """Posts to the match, expects 409 and an unchanged match (visits, score, status, events). Returns the message."""
        before = self.match_view(mid)
        st, j, _ = self.req('POST', f'/api/online/{mid}/{action}', body, cookie=cookie)
        self.assertEqual(st, 409, j)
        self.assertEqual(self.match_view(mid), before)
        return j['fehler']

    def turn_cookies(self, j):
        """Cookies of (the player on turn, the opponent)."""
        on_turn = self.who_is_up(j)
        return on_turn, self.lena if on_turn == self.tom else self.tom

    def test_dart_only_from_the_player_on_turn(self):
        mid, j = self.started()
        on_turn, other = self.turn_cookies(j)
        dart = {'nr': 0, 'i': 0, 'dart': d(20, 1)}
        self.assertEqual(self.refused(mid, 'dart', dart, other), 'Nicht am Zug.')
        st, answer, _ = self.req('POST', f'/api/online/{mid}/dart', dart, cookie=on_turn)
        self.assertEqual(st, 200, answer)
        self.assertEqual(self.match_view(mid)['ereignis_nr'], j['ereignis_nr'] + 1)

    def test_dart_for_another_visit_is_refused(self):
        mid, j = self.started()
        on_turn, _ = self.turn_cookies(j)
        self.refused(mid, 'dart', {'nr': 1, 'i': 0, 'dart': d(20, 1)}, on_turn)

    def test_visit_of_the_opponent_cannot_be_resent(self):
        mid, j = self.started()
        _, other = self.turn_cookies(j)
        visit = {'nr': 0, 'darts': [d(1, 1)] * 3}
        st, _ = self.visit(mid, j, visit['darts'])
        self.assertEqual(st, 200)
        self.refused(mid, 'aufnahme', visit, other)

    def test_correction_only_of_the_own_visit(self):
        mid, j = self.started()
        _, other = self.turn_cookies(j)
        st, _ = self.visit(mid, j, [d(1, 1)] * 3)
        self.assertEqual(st, 200)
        # The replay would refuse this too; the message shows that the ownership check answered
        self.assertEqual(self.refused(mid, 'korrektur', {'nr': 0, 'darts': [d(5, 1)] * 3}, other),
                         'Nur die eigene letzte Aufnahme ist korrigierbar.')

    def test_correction_only_of_the_last_visit(self):
        mid, j = self.started()
        on_turn, _ = self.turn_cookies(j)
        st, _ = self.visit(mid, j, [d(1, 1)] * 3)
        self.assertEqual(st, 200)
        self.refused(mid, 'korrektur', {'nr': 1, 'darts': [d(5, 1)] * 3}, on_turn)

    def test_running_match_cannot_be_declined(self):
        mid, _ = self.started()
        for invited in (False, True):
            with self.subTest(invited=invited):
                self.refused(mid, 'ablehnen', {}, self.lena if invited else self.tom)

    def test_finished_match_cannot_be_resigned_again(self):
        mid, _ = self.started()
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.tom)
        self.assertEqual(st, 200, j)
        self.refused(mid, 'aufgeben', {}, self.lena)

    def test_invitation_to_oneself_is_refused(self):
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'tom', 'einstellungen': E170}, cookie=self.tom)
        self.assertEqual((st, j['fehler']), (400, 'Gegner ungültig.'))


    # ----- Security checks -----
    def sql(self, query, *params):
        db = self.app.db()
        try:
            return db.execute(query, params).fetchall()
        finally:
            db.close()

    def visit(self, mid, j, darts):
        """Sends the next visit from the account whose turn it is. Returns (status, answer)."""
        st, j2, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': len(j['aufnahmen']), 'darts': darts}, cookie=self.who_is_up(j))
        return st, j2

    def test_visit_limit_from_settings(self):
        for legs, sets, expected in ((3, 0, 1000), (1, 0, 1000), (9, 0, 17 * 60), (5, 3, 5 * 9 * 60), (9, 9, 289 * 60)):
            with self.subTest(legs=legs, sets=sets):
                self.assertEqual(online.max_visits(dict(E170, legs=legs, sets=sets)), expected)

    def test_visits_are_limited(self):
        old = online.MIN_VISITS, online.VISITS_PER_LEG
        online.MIN_VISITS, online.VISITS_PER_LEG = 6, 0   # Lower the limit for E170 (legs=1, sets=0) to 6
        try:
            mid, j = self.started(dict(E170, start=501))
            for _ in range(5):
                st, j = self.visit(mid, j, [d(0, 0)] * 3)
                self.assertEqual((st, j['status']), (200, 'laeuft'))
            st, j = self.visit(mid, j, [d(0, 0)] * 3)
            self.assertEqual((st, j['status'], j['grund'], len(j['aufnahmen'])), (200, 'abgebrochen', 'limit', 6))
            st, ev, _ = self.req('GET', f'/api/online/{mid}/ereignisse?seit=0&warte=0', cookie=self.tom)
            self.assertEqual(ev['ereignisse'][-1]['art'], 'abgebrochen')
            self.assertEqual(ev['ereignisse'][-1]['daten'], {'grund': 'limit'})
            st, _, _ = self.req('POST', f'/api/online/{mid}/aufnahme', {'nr': 6, 'darts': [d(0, 0)] * 3}, cookie=self.who_is_up(j))
            self.assertEqual(st, 409)
            self.assertEqual(len(self.sql('SELECT 1 FROM spiele WHERE id=?', mid)), 1)   # Throws still count in the statistics
        finally:
            online.MIN_VISITS, online.VISITS_PER_LEG = old

    def test_admin_without_participation_gets_403_not_500(self):
        admin = self.konto('chef', 'admin', anzeige='Chef')
        mid, j = self.started()
        invitation_id = self.invite()
        for m, p, b in (('GET', f'/api/online/{mid}', None), ('GET', f'/api/online/{mid}/ereignisse?warte=0', None),
                        ('POST', f'/api/online/{mid}/aufgeben', {}), ('POST', f'/api/online/{mid}/dart', {'nr': 0, 'i': 0, 'dart': d(20, 1)}),
                        ('POST', f'/api/online/{mid}/aufnahme', {'nr': 0, 'darts': [d(20, 1)]}),
                        ('POST', f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(20, 1)]}),
                        ('POST', f'/api/online/{invitation_id}/annehmen', {}), ('POST', f'/api/online/{invitation_id}/ablehnen', {}),
                        ('POST', f'/api/online/{invitation_id}/aufgeben', {})):
            with self.subTest(m=m, p=p):
                st, answer, _ = self.req(m, p, b, cookie=admin)
                self.assertEqual(st, 403, answer)
                self.assertIn('fehler', answer)
        st, j2, _ = self.req('GET', f'/api/online/{mid}', cookie=self.tom)
        self.assertEqual(j2['status'], 'laeuft')   # nothing was changed

    def test_indexes_and_plan(self):
        names = {r['name'] for r in self.sql("SELECT name FROM sqlite_master WHERE type='index'")}
        self.assertTrue({'online_status_erstellt', 'online_status_geaendert'} <= names)
        plan = ' '.join(str(tuple(r)) for r in self.sql(
            "EXPLAIN QUERY PLAN SELECT id FROM online_matches WHERE status='laeuft' AND geaendert<?", 1))
        self.assertIn('online_status_geaendert', plan)
        plan = ' '.join(str(tuple(r)) for r in self.sql(
            "EXPLAIN QUERY PLAN SELECT id FROM online_matches WHERE status='eingeladen' AND erstellt<?", 1))
        self.assertIn('online_status_erstellt', plan)

    def test_cleanup_deletes_old_data(self):
        mid, j = self.started()
        self.visit(mid, j, [d(20, 3), d(20, 3), d(20, 1)])
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.tom)
        self.assertEqual(st, 200)
        o, now = self.app.online, self.app.online.now()
        db = self.app.db()
        try:
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (now - online.EVENT_RETENTION_MS - 1000, mid))
            o.last_run = now   # just ran: nothing happens
            o.cleanup(db)
            self.assertGreater(db.execute('SELECT COUNT(*) FROM online_ereignisse WHERE match=?', (mid,)).fetchone()[0], 0)
            o.last_run = now - online.CLEANUP_MS - 1
            o.cleanup(db)   # 24 h after the end: events gone, match stays
            self.assertEqual(db.execute('SELECT COUNT(*) FROM online_ereignisse WHERE match=?', (mid,)).fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 1)
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (now - online.MATCH_RETENTION_MS - 1000, mid))
            o.last_run = 0
            o.cleanup(db)   # 30 days: match gone, the statistics (table spiele) stay
            self.assertEqual(db.execute('SELECT COUNT(*) FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM spiel_konten WHERE spiel_id=?', (mid,)).fetchone()[0], 2)
        finally:
            db.close()

    def test_cleanup_not_on_every_request(self):
        mid, _ = self.started()
        o, now = self.app.online, self.app.online.now()
        db = self.app.db()
        try:
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (now - online.INACTIVE_MS - 1000, mid))
            o.last_run = now
            o.cleanup(db)
            self.assertEqual(db.execute('SELECT status FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 'laeuft')
            o.cleanup(db, mid)   # the requested match is checked at once anyway
            self.assertEqual(db.execute('SELECT status FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 'abgebrochen')
        finally:
            db.close()

    def test_cleanup_does_not_abort_active_match(self):
        mid, j = self.started()
        o, now = self.app.online, self.app.online.now()
        db = self.app.db()
        try:
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (now - online.INACTIVE_MS - 1000, mid))
            inactive = db.execute("SELECT * FROM online_matches WHERE id=?", (mid,)).fetchall()
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (now, mid))   # active in the meantime
            o._close(db, now, [], inactive)
            self.assertEqual(db.execute('SELECT status FROM online_matches WHERE id=?', (mid,)).fetchone()[0], 'laeuft')
            self.assertEqual(db.execute("SELECT COUNT(*) FROM online_ereignisse WHERE match=? AND art='abgebrochen'", (mid,)).fetchone()[0], 0)
        finally:
            db.close()

    def test_inactive_abort_writes_statistics(self):
        mid, j = self.started()
        self.visit(mid, j, [d(20, 3), d(20, 3), d(20, 1)])
        self.sql('SELECT 1')
        db = self.app.db()
        try:
            db.execute('UPDATE online_matches SET geaendert=? WHERE id=?', (self.app.online.now() - online.INACTIVE_MS - 1000, mid))
        finally:
            db.close()
        st, j, _ = self.req('GET', f'/api/online/{mid}', cookie=self.tom)
        self.assertEqual((j['status'], j['grund']), ('abgebrochen', None))
        self.assertEqual(len(self.sql('SELECT 1 FROM spiele WHERE id=?', mid)), 1)

    def test_statistics_come_from_server_for_both(self):
        mid, j = self.started()
        first = self.who_is_up(j)
        second = self.lena if first is self.tom else self.tom
        st, j = self.visit(mid, j, [d(20, 3), d(20, 3), d(20, 1)])   # 140, remainder 30
        self.assertEqual(st, 200)
        st, j = self.visit(mid, j, [d(0, 0)] * 3)
        self.assertEqual(st, 200)
        st, j = self.visit(mid, j, [d(15, 2, 3.5, -103.0)])   # Check-out with D15
        self.assertEqual((st, j['status']), (200, 'beendet'))
        winner_account = j['spieler'][j['sieger']]['konto']
        for account in (first, second):
            st, game_list, _ = self.req('GET', '/api/spiele', cookie=account)
            self.assertEqual([x['id'] for x in game_list['spiele']], [mid])
            st, detail, _ = self.req('GET', f'/api/spiele/{mid}', cookie=account)
            self.assertEqual((detail['spiel'], detail['gesendet_von'], detail['modus']), ('x01', 'online', '170 DOUBLE-OUT ONLINE'))
            self.assertEqual(len(detail['spieler']), 2)
            self.assertEqual(len(detail['wuerfe']), 7)
            self.assertEqual(len(detail['aufnahmen']), 3)
            st, statistics, _ = self.req('GET', '/api/statistik', cookie=account)
            self.assertEqual(statistics['gesamt']['spiele'], 1)
        results_by_account = {p['konto']: p['ergebnis'] for p in detail['spieler']}
        loser = [k for k in results_by_account if k != winner_account][0]
        self.assertTrue(results_by_account[winner_account]['sieg'])
        self.assertFalse(results_by_account[loser]['sieg'])
        self.assertEqual((results_by_account[winner_account]['punkte'], results_by_account[winner_account]['darts'], results_by_account[winner_account]['hoechstes_finish']), (170, 4, 30))
        self.assertEqual((results_by_account[winner_account]['legs_gewonnen'], results_by_account[loser]['legs_gewonnen']), (1, 0))
        self.assertEqual((results_by_account[loser]['punkte'], results_by_account[loser]['darts']), (0, 3))
        check = [w for w in detail['wuerfe'] if w['check']]
        self.assertEqual((len(check), check[0]['ziel'], check[0]['rest']), (1, {'n': 15, 'm': 2}, 30))

    def test_client_report_with_online_id_is_rejected(self):
        mid, _ = self.started()   # still running, no statistics yet
        body = {'id': mid, 'spiel': 'x01', 'modus': 'x', 'start': 1763000000000, 'ende': 1763000600000,
                'spieler': [{'name': 'Tom', 'konto': 'tom', 'ergebnis': {'sieg': True}}], 'wuerfe': [], 'aufnahmen': []}
        st, j, _ = self.req('POST', '/api/spiele', body, cookie=self.tom)
        self.assertEqual(st, 409, j)
        self.assertEqual(len(self.sql('SELECT 1 FROM spiele WHERE id=?', mid)), 0)

    def test_resignation_writes_statistics_with_winner(self):
        mid, j = self.started()
        self.visit(mid, j, [d(20, 3), d(20, 3), d(20, 1)])
        st, j, _ = self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.tom)
        st, detail, _ = self.req('GET', f'/api/spiele/{mid}', cookie=self.lena)
        wins = {p['konto']: p['sieg'] for p in detail['spieler']}
        self.assertEqual(wins, {'tom': False, 'lenamuster': True})

    def test_distance_to_double(self):
        self.assertEqual(online.distance_to_double(0, -166, 20), 0)
        self.assertAlmostEqual(online.distance_to_double(0, -150, 20), 12)
        self.assertAlmostEqual(online.distance_to_double(10, 0, 25), 3.65)
        self.assertIsNone(online.distance_to_double(None, 0, 20))

    def test_exactly_three_darts(self):
        mid, j = self.started()
        for darts in ([d(20, 1)], [d(20, 1), d(1, 1)]):
            st, _ = self.visit(mid, j, darts)
            self.assertEqual(st, 400, darts)
        st, j = self.visit(mid, j, [d(20, 3), d(20, 3), d(20, 1)])
        self.assertEqual(st, 200)
        st, j = self.visit(mid, j, [d(0, 0)] * 3)
        # Check-out with one dart is allowed (remainder 30 = D15), so is a bust
        st, j2 = self.visit(mid, j, [d(15, 2)])
        self.assertEqual((st, j2['status']), (200, 'beendet'))

    def test_bust_may_be_short(self):
        r = online.score_visit(40, True, [d(20, 1), d(19, 1)], 'double', 'straight')
        online.validate_complete([d(20, 1), d(19, 1)], r)
        r = online.score_visit(40, True, [d(20, 2)], 'double', 'straight')
        online.validate_complete([d(20, 2)], r)
        r = online.score_visit(100, True, [d(20, 1), d(1, 1)], 'double', 'straight')
        with self.assertRaises(ValueError):
            online.validate_complete([d(20, 1), d(1, 1)], r)

    def test_correction_needs_three_darts(self):
        mid, j = self.started()
        st, j = self.visit(mid, j, [d(1, 1)] * 3)
        st, _, _ = self.req('POST', f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(20, 1)]}, cookie=self.tom if j['stand']['dran'] == 1 and j['ich'] == 0 else self.who_is_up({'stand': {'dran': 1 - j['stand']['dran']}}))
        self.assertEqual(st, 400)

    def test_since_is_limited(self):
        mid, _ = self.started()
        for since in ('-1', str(2 ** 31 + 1), '9' * 30, '9' * 5000, 'abc', '1.5'):
            st, _, _ = self.req('GET', f'/api/online/{mid}/ereignisse?seit={since}&warte=0', cookie=self.tom)
            self.assertEqual(st, 400, since[:20])
        for since in ('0', '5', str(2 ** 31)):
            st, _, _ = self.req('GET', f'/api/online/{mid}/ereignisse?seit={since}&warte=0', cookie=self.tom)
            self.assertEqual(st, 200, since)

    def test_invitation_per_pair_and_total(self):
        self.invite()
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': E170}, cookie=self.tom)
        self.assertEqual(st, 409, j)
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'tom', 'einstellungen': E170}, cookie=self.lena)
        self.assertEqual(st, 409, j)   # in the opposite direction too
        with mock.patch.object(online, 'ONLINE_MATCHES_MAX', 99):   # otherwise the upper limit per account applies earlier (3)
            for i in range(4):
                c = self.konto(f'gegner{i}')
                self.make_friends(self.tom, 'tom', c, f'gegner{i}')
                st, j, _ = self.req('POST', '/api/online/einladen', {'an': f'gegner{i}', 'einstellungen': E170}, cookie=self.tom)
                self.assertEqual(st, 201, j)
            c = self.konto('gegner9')
            self.make_friends(self.tom, 'tom', c, 'gegner9')
            st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'gegner9', 'einstellungen': E170}, cookie=self.tom)
            self.assertEqual((st, j['fehler']), (429, 'Zu viele offene Einladungen.'))   # 5 open outgoing is the maximum

    def test_expired_invitation_does_not_block(self):
        self.invite()
        old = online.INVITATION_MS
        try:
            online.INVITATION_MS = -1
            st, j, _ = self.req('GET', '/api/online/offen', cookie=self.lena)
            self.assertEqual(j['eingehend'], [])
            st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': E170}, cookie=self.tom)
            self.assertEqual(st, 201, j)
        finally:
            online.INVITATION_MS = old

    def test_invitation_only_to_friends_without_account_disclosure(self):
        settings = {'an': 'fremd', 'einstellungen': E170}
        unknown = self.req('POST', '/api/online/einladen', dict(settings, an='gibtsnicht'), cookie=self.tom)[:2]
        fremd = self.req('POST', '/api/online/einladen', settings, cookie=self.tom)[:2]
        self.assertEqual(unknown, (404, {'fehler': 'Einladung nur an Freunde möglich.'}))
        self.assertEqual(fremd, unknown)
        self.req('POST', '/api/freunde', {'name': 'fremd'}, cookie=self.tom)   # only requested, not yet friends
        self.assertEqual(self.req('POST', '/api/online/einladen', settings, cookie=self.tom)[:2], unknown)
        self.assertEqual(self.req('POST', '/api/online/einladen', dict(settings, an='tom'), cookie=self.fremd)[:2], unknown)   # incoming does not count either
        self.assertEqual(self.sql('SELECT COUNT(*) FROM online_matches')[0][0], 0)

    def test_invitation_inactive_friend_like_unknown(self):
        self.sql('UPDATE konten SET aktiv=0 WHERE name=?', 'lenamuster')
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': E170}, cookie=self.tom)
        self.assertEqual((st, j), (404, {'fehler': 'Einladung nur an Freunde möglich.'}))

    def test_invitation_admin_without_exception(self):
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'fremd', 'einstellungen': E170}, cookie=self.tom)   # the first user is admin
        self.assertEqual((st, j['fehler']), (404, 'Einladung nur an Freunde möglich.'))

    def test_invitation_friend_gets_201(self):
        c = self.konto('anna')
        self.make_friends(self.tom, 'tom', c, 'anna')
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'anna', 'einstellungen': E170}, cookie=self.tom)
        self.assertEqual(st, 201, j)

    def test_invitation_rate_limit_counts_before_friend_check(self):
        for _ in range(online.INVITES_PER_MINUTE):
            self.req('POST', '/api/online/einladen', {'an': 'tom', 'einstellungen': E170}, cookie=self.fremd)
        self.assertEqual(self.req('POST', '/api/online/einladen', {'an': 'fremd2', 'einstellungen': E170}, cookie=self.fremd)[0], 429)

    # ----- Upper limit of simultaneous matches -----
    def friend_of(self, who, name):
        """Creates an account and makes it a friend of `wer` (name and cookie as a pair)."""
        c = self.konto(name)
        self.make_friends(who[1], who[0], c, name)
        return c

    def invitation(self, inviter, invitee):
        """Invitation from (name, cookie) to name. Returns (status, answer)."""
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': invitee, 'einstellungen': E170}, cookie=inviter[1])
        return st, j

    def test_fourth_match_is_rejected_and_ending_frees_a_slot(self):
        tom = ('tom', self.tom)
        invitation_ids = []
        for name in ('lenamuster', 'anna', 'bert'):
            if name != 'lenamuster':
                self.friend_of(tom, name)
            st, j = self.invitation(tom, name)
            self.assertEqual(st, 201, j)
            invitation_ids.append(j['id'])
        self.friend_of(tom, 'carl')
        self.assertEqual(self.invitation(tom, 'carl'), (429, {'fehler': 'Zu viele offene Online-Matches.'}))
        # running keeps counting
        self.assertEqual(self.req('POST', f'/api/online/{invitation_ids[0]}/annehmen', {}, cookie=self.lena)[0], 200)
        self.assertEqual(self.invitation(tom, 'carl')[0], 429)
        # Giving up (running) and withdrawing (invited) each free one slot
        self.assertEqual(self.req('POST', f'/api/online/{invitation_ids[0]}/aufgeben', {}, cookie=self.tom)[0], 200)
        st, j = self.invitation(tom, 'carl')
        self.assertEqual(st, 201, j)
        self.assertEqual(self.invitation(tom, 'lenamuster')[0], 429)
        self.assertEqual(self.req('POST', f'/api/online/{invitation_ids[1]}/ablehnen', {}, cookie=self.tom)[0], 200)
        self.assertEqual(self.invitation(tom, 'lenamuster')[0], 201)

    def test_expired_invitations_do_not_count_towards_limit(self):
        tom = ('tom', self.tom)
        for name in ('anna', 'bert', 'carl'):
            self.friend_of(tom, name)
            self.assertEqual(self.invitation(tom, name)[0], 201)
        self.assertEqual(self.invitation(tom, 'lenamuster')[0], 429)
        self.sql('UPDATE online_matches SET erstellt=erstellt-?', online.INVITATION_MS + 1000)
        self.assertEqual(self.invitation(tom, 'lenamuster')[0], 201)

    def test_invitee_with_full_account_gets_409(self):
        lena = ('lenamuster', self.lena)
        for name in ('anna', 'bert', 'carl'):   # The second user invites three times themselves: their slots are full
            self.friend_of(lena, name)
            self.assertEqual(self.invitation(lena, name)[0], 201)
        self.assertEqual(self.invitation(('tom', self.tom), 'lenamuster'),
                         (409, {'fehler': 'Dein Freund hat gerade zu viele offene Matches.'}))
        self.assertEqual(self.invitation(lena, 'tom')[0], 429)   # The second user is full themselves: the own limit first

    def test_incoming_invitations_occupy_no_slots(self):
        lena = ('lenamuster', self.lena)
        invitation_ids = []
        for name in ('anna', 'bert', 'carl'):   # three friends invite the second user
            c = self.konto(name)
            self.make_friends(c, name, self.lena, 'lenamuster')
            st, j = self.invitation((name, c), 'lenamuster')
            self.assertEqual(st, 201, j)
            invitation_ids.append(j['id'])
        self.assertEqual(self.invitation(('tom', self.tom), 'lenamuster')[0], 201)   # The second user is not full as a target
        self.assertEqual(self.invitation(lena, 'anna')[0], 409)   # The pair anna/second user already has an open invitation
        self.friend_of(lena, 'dora')
        self.assertEqual(self.invitation(lena, 'dora')[0], 201)   # The second user can still invite themselves
        self.assertEqual(self.req('POST', f'/api/online/{invitation_ids[0]}/annehmen', {}, cookie=self.lena)[0], 200)   # 1 running + 1 outgoing
        self.assertEqual(self.req('POST', f'/api/online/{invitation_ids[1]}/annehmen', {}, cookie=self.lena)[0], 200)   # 2 running + 1 outgoing
        self.assertEqual(self.req('POST', f'/api/online/{invitation_ids[2]}/annehmen', {}, cookie=self.lena)[0], 429)   # Limit reached

    def test_accept_with_full_account_gets_429(self):
        lena = ('lenamuster', self.lena)
        with mock.patch.object(online, 'ONLINE_MATCHES_MAX', 99):   # Existing data: the second user has four own invitations and one incoming
            own = []
            for name in ('anna', 'bert', 'carl'):
                self.friend_of(lena, name)
                st, j = self.invitation(lena, name)
                self.assertEqual(st, 201, j)
                own.append(j['id'])
            st, j = self.invitation(('tom', self.tom), 'lenamuster')
            self.assertEqual(st, 201, j)
            mid = j['id']
        st, j, _ = self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)
        self.assertEqual((st, j), (429, {'fehler': 'Zu viele offene Online-Matches.'}))
        self.assertEqual(self.sql('SELECT status FROM online_matches WHERE id=?', mid)[0][0], 'eingeladen')   # nothing changed
        self.assertEqual(self.req('POST', f'/api/online/{own[0]}/ablehnen', {}, cookie=self.lena)[0], 200)   # withdraw
        # now only two own invitations occupy slots: accepting works again
        self.assertEqual(self.req('POST', f'/api/online/{mid}/annehmen', {}, cookie=self.lena)[0], 200)

    def test_limit_holds_with_parallel_invitations(self):
        tom = ('tom', self.tom)
        names = [f'gast{i}' for i in range(6)]
        for n in names:
            self.friend_of(tom, n)
        outcome = []

        def run(n):
            outcome.append(self.invitation(tom, n)[0])
        ts = [threading.Thread(target=run, args=(n,)) for n in names]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(sorted(outcome), [201] * online.ONLINE_MATCHES_MAX + [429] * (6 - online.ONLINE_MATCHES_MAX))
        self.assertEqual(self.sql('SELECT COUNT(*) FROM online_matches')[0][0], online.ONLINE_MATCHES_MAX)

    # ----- Rule version of a match (old and new clients) -----
    SETS = dict(E170, legs=2, sets=2)
    CHECK = [d(20, 3), d(20, 3), d(25, 2)]
    MISS = [d(1, 1), d(1, 1), d(1, 1)]

    def start_with(self, rule_inviter, rule_invitee, e=None):
        body = {'an': 'lenamuster', 'einstellungen': e or self.SETS}
        if rule_inviter is not None:
            body['regel'] = rule_inviter
        st, j, _ = self.req('POST', '/api/online/einladen', body, cookie=self.tom)
        self.assertEqual(st, 201, j)
        st, j, _ = self.req('POST', f"/api/online/{j['id']}/annehmen", {} if rule_invitee is None else {'regel': rule_invitee}, cookie=self.lena)
        self.assertEqual(st, 200, j)
        return j['id'], j

    def play(self, mid, j, darts):
        st, j = self.visit(mid, j, darts)
        self.assertEqual(st, 200, j)
        return j

    def set_won_by_first_thrower(self, mid, j):
        """Leg 1: the first thrower checks. Leg 2: the other player misses, the first thrower checks, so the first thrower wins the set 2:0."""
        j = self.play(mid, j, self.CHECK)
        j = self.play(mid, j, self.MISS)
        return self.play(mid, j, self.CHECK)

    def test_client_combinations_agree_on_who_throws_after_a_set(self):
        # limit 1 is this release, limit 2 the one after the previous API knows the column
        for limit, rule_inviter, rule_invitee, expected_rule in ((2, None, None, 1), (2, 2, None, 1), (2, None, 2, 1), (2, 2, 2, 2), (2, 1, 2, 1),
                                                                 (1, 2, 2, 1)):
            with self.subTest(limit=limit, inviter=rule_inviter, invitee=rule_invitee), mock.patch.object(online, 'RULE_AGREED_MAX', limit):
                mid, j = self.start_with(rule_inviter, rule_invitee)
                self.assertEqual(j['regel'], expected_rule)
                first = j['stand']['dran']
                j = self.set_won_by_first_thrower(mid, j)
                self.assertEqual(j['stand']['sets'][first], 1)
                # Rule 1: the starter only alternates every leg, so the first thrower of leg 2's opponent... throws again.
                # Rule 2: the seat after the first thrower of the set starts the next set.
                self.assertEqual(j['stand']['dran'], 1 - first if expected_rule == 2 else first)
                for side in (self.tom, self.lena):   # both clients read the same rule and the same state
                    st, j2, _ = self.req('GET', f'/api/online/{mid}', cookie=side)
                    self.assertEqual((st, j2['regel'], j2['stand']['dran']), (200, expected_rule, j['stand']['dran']))
                self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.tom)

    def test_two_clients_stating_rule_2_get_rule_1_in_this_release(self):
        mid, j = self.start_with(2, 2)   # the shipped limit, not patched
        self.assertEqual((j['regel'], self.sql('SELECT regel FROM online_matches WHERE id=?', mid)[0][0]), (1, 1))

    def test_invitation_stored_with_rule_2_is_accepted_with_rule_1(self):
        with mock.patch.object(online, 'RULE_AGREED_MAX', 2):
            _, invitation, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': self.SETS, 'regel': 2}, cookie=self.tom)
        self.assertEqual(invitation['regel'], 2)
        st, j, _ = self.req('POST', f"/api/online/{invitation['id']}/annehmen", {'regel': 2}, cookie=self.lena)
        self.assertEqual((st, j['regel']), (200, 1))

    def test_stored_match_with_rule_2_goes_on_with_rule_2(self):
        mid = 'a' * 32
        visits = [{'spieler': 0, 'darts': self.CHECK}, {'spieler': 1, 'darts': self.MISS}]
        self.insert_match(mid, aufnahmen=json.dumps(visits))
        st, j, _ = self.req('GET', f'/api/online/{mid}', cookie=self.tom)
        j = self.play(mid, j, self.CHECK)   # player 0 wins the set
        self.assertEqual((j['regel'], j['stand']['sets'], j['stand']['dran']), (2, [1, 0], 1))
        self.assertEqual(self.play(mid, j, self.MISS)['stand']['dran'], 0)

    def test_rule_version_is_checked_strictly(self):
        for bad in (0, 3, '2', True, 2.0, [2], {}):
            with self.subTest(regel=repr(bad)), mock.patch.object(online, 'INVITES_PER_MINUTE', 100):
                st, _, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': self.SETS, 'regel': bad}, cookie=self.tom)
                self.assertEqual(st, 400)
                mid = self.invite(self.SETS)
                st, _, _ = self.req('POST', f'/api/online/{mid}/annehmen', {'regel': bad}, cookie=self.lena)
                self.assertEqual(st, 400)
                st, j, _ = self.req('GET', f'/api/online/{mid}', cookie=self.lena)
                self.assertEqual((j['status'], j['regel']), ('eingeladen', 1), 'a rejected acceptance changes nothing')
                self.req('POST', f'/api/online/{mid}/ablehnen', {}, cookie=self.lena)

    def old_match_after_a_set(self):
        """A match as an old server stored it: set won 2:0, then more visits under the old rule (the first thrower throws again)."""
        mid, j = self.start_with(None, None)
        first = j['stand']['dran']
        j = self.set_won_by_first_thrower(mid, j)
        self.assertEqual(j['stand']['dran'], first)
        j = self.play(mid, j, self.MISS)
        j = self.play(mid, j, self.MISS)
        return mid, j

    def test_stored_old_match_can_be_read_continued_given_up_and_deleted_with_the_account(self):
        mid, j = self.old_match_after_a_set()
        for side in (self.tom, self.lena):
            st, j2, _ = self.req('GET', f'/api/online/{mid}', cookie=side)
            self.assertEqual((st, j2['regel'], len(j2['aufnahmen'])), (200, 1, 5))
        j = self.play(mid, j, self.MISS)   # continued
        st, _, _ = self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.tom)
        self.assertEqual(st, 200)
        mid2, j2 = self.old_match_after_a_set()
        st, body, _ = self.req('POST', '/api/ich/loeschen', {'name': 'lenamuster', 'passwort': 'geheim123'}, cookie=self.lena)
        self.assertEqual(st, 200, body)
        self.assertEqual(self.sql('SELECT status FROM online_matches WHERE id=?', mid2)[0][0], 'aufgegeben')
        self.assertEqual(len(self.sql('SELECT 1 FROM spiele WHERE id=?', mid2)), 1, 'statistics written from the old rule')

    def test_stored_old_match_is_cleaned_up_without_harm_to_other_accounts(self):
        mid, j = self.old_match_after_a_set()
        self.sql('UPDATE online_matches SET geaendert=? WHERE id=?', self.app.online.now() - online.INACTIVE_MS - 1000, mid)
        self.app.online.last_run = 0
        st, body, _ = self.req('GET', '/api/online/offen', cookie=self.fremd)
        self.assertEqual(st, 200, body)
        self.assertEqual(self.sql('SELECT status FROM online_matches WHERE id=?', mid)[0][0], 'abgebrochen')
        self.assertEqual(len(self.sql('SELECT 1 FROM spiele WHERE id=?', mid)), 1)
        st, j2, _ = self.req('GET', f'/api/online/{mid}', cookie=self.tom)
        self.assertEqual((st, j2['status']), (200, 'abgebrochen'))

    # Every kind of damage: the column and its stored text
    DAMAGE = {
        'visits: cut JSON': ('aufnahmen', '[{'),
        'visits: nested too deep': ('aufnahmen', '[' * 100000),
        'visits: invalid UTF-8': ('aufnahmen', b'["\xff"]'),
        'visits: null in the list': ('aufnahmen', '[null]'),
        'visits: null': ('aufnahmen', 'null'),
        'visits: object': ('aufnahmen', '{}'),
        'visits: darts missing': ('aufnahmen', '[{"spieler": 0}]'),
        'visits: darts are null': ('aufnahmen', '[{"spieler": 0, "darts": [null, null, null]}]'),
        'visits: player missing': ('aufnahmen', json.dumps([{'darts': MISS}])),
        'visits: player as text': ('aufnahmen', json.dumps([{'spieler': '0', 'darts': MISS}])),
        'visits: player out of range': ('aufnahmen', json.dumps([{'spieler': 2, 'darts': MISS}])),
        'visits: wrong order': ('aufnahmen', json.dumps([{'spieler': 0, 'darts': MISS}, {'spieler': 0, 'darts': MISS}])),
        'settings: cut JSON': ('einstellungen', '{"start": 170,'),
        'settings: nested too deep': ('einstellungen', '[' * 100000),
        'settings: invalid UTF-8': ('einstellungen', b'{"start": "\xff"}'),
        'settings: null': ('einstellungen', 'null'),
        'settings: key missing': ('einstellungen', json.dumps({k: v for k, v in SETS.items() if k != 'legs'})),
        'settings: legs as text': ('einstellungen', json.dumps(dict(SETS, legs='2'))),
        'created: text': ('erstellt', 'x'),
    }

    def insert_match(self, mid, von='tom', an='lenamuster', changed=None, **columns):
        """A running match with one stored visit; columns replaces the stored text (or bytes) of a column."""
        stored = {'einstellungen': json.dumps(self.SETS), 'aufnahmen': json.dumps([{'spieler': 0, 'darts': self.MISS}]), 'erstellt': 1, **columns}
        self.sql('INSERT INTO online_matches(id, von, an, einstellungen, status, anwurf, aufnahmen, erstellt, geaendert, regel) '
                 'VALUES(?,?,?,CAST(? AS TEXT),?,0,CAST(? AS TEXT),?,?,2)', mid, von, an, stored['einstellungen'], 'laeuft', stored['aufnahmen'], stored['erstellt'],
                 self.app.online.now() if changed is None else changed)

    def insert_damaged_matches(self, **match):
        """One match per kind of damage. Returns {kind: match ID}."""
        ids = {kind: f'{i:032x}' for i, kind in enumerate(self.DAMAGE)}
        for kind, (column, text) in self.DAMAGE.items():
            self.insert_match(ids[kind], **match, **{column: text})
        return ids

    def stored(self, mid):
        return tuple(self.sql('SELECT status, CAST(einstellungen AS BLOB), CAST(aufnahmen AS BLOB), geaendert FROM online_matches WHERE id=?', mid)[0])

    def test_damaged_match_is_shown_without_visits(self):
        for kind, mid in self.insert_damaged_matches().items():
            with self.subTest(kind):
                st, j, _ = self.req('GET', f'/api/online/{mid}', cookie=self.lena)
                self.assertEqual(st, 200, j)
                self.assertEqual((j['status'], j['aufnahmen'], j['stand']['legs']), ('laeuft', [], [0, 0]))
                self.assertEqual(j['stand']['rest'], [j['einstellungen']['start']] * 2)
                self.assertEqual(set(j['einstellungen']), set(self.SETS))
                if not kind.startswith('settings'):
                    self.assertEqual(j['einstellungen'], self.SETS, 'readable settings are kept')

    def test_damaged_match_does_not_break_the_list_of_open_matches(self):
        for i, kind in enumerate(k for k in self.DAMAGE if k.startswith('settings')):
            with self.subTest(kind):
                self.sql('DELETE FROM online_matches')
                self.insert_match(f'{i:032x}', **dict([self.DAMAGE[kind]]))
                st, j, _ = self.req('GET', '/api/online/offen', cookie=self.lena)
                self.assertEqual(st, 200, j)
                self.assertEqual(set(j['laufend'][0]['einstellungen']), set(self.SETS))

    def test_damaged_match_can_be_given_up(self):
        for kind, mid in self.insert_damaged_matches().items():
            with self.subTest(kind):
                st, j, _ = self.req('POST', f'/api/online/{mid}/aufgeben', {}, cookie=self.tom)
                self.assertEqual((st, j.get('status'), j.get('sieger')), (200, 'aufgegeben', 1), j)
                self.assertEqual(self.sql('SELECT COUNT(*) FROM spiele WHERE id=?', mid)[0][0], 0)

    def test_damaged_match_rejects_every_throw_and_stays_unchanged(self):
        writes = {'dart': {'nr': 0, 'i': 0, 'dart': d(20, 1)}, 'aufnahme': {'nr': 0, 'darts': self.MISS}, 'korrektur': {'nr': 0, 'darts': self.MISS}}
        for kind, mid in self.insert_damaged_matches().items():
            before = self.stored(mid)
            for action, body in writes.items():
                with self.subTest(kind, action=action):
                    st, j, _ = self.req('POST', f'/api/online/{mid}/{action}', body, cookie=self.tom)
                    self.assertEqual((st, j), (409, {'fehler': 'Das geht in diesem Zustand nicht.'}))
                    self.assertEqual(self.stored(mid), before)

    def test_cleanup_by_an_uninvolved_account_closes_damaged_matches_and_goes_on(self):
        damaged = self.insert_damaged_matches(changed=1)   # inactive for long
        healthy = 'f' * 32
        self.insert_match(healthy, changed=2)   # comes after the damaged ones
        self.app.online.last_run = 0
        st, body, _ = self.req('GET', '/api/online/offen', cookie=self.fremd)
        self.assertEqual(st, 200, body)
        for kind, mid in {**damaged, 'healthy': healthy}.items():
            with self.subTest(kind):
                self.assertEqual(self.stored(mid)[0], 'abgebrochen')
                self.assertEqual(self.sql('SELECT COUNT(*) FROM spiele WHERE id=?', mid)[0][0], int(mid == healthy), 'statistics only from healthy data')
        mid, j = self.started()   # the closed matches occupy no slot
        self.assertEqual(self.visit(mid, j, self.MISS)[0], 200)

    # Damaged events: kind, stored text and time
    EVENT_DAMAGE = (('aufnahme', '{', 5), ('aufnahme', '{}', 5), ('aufnahme', 'null', 5), ('korrektur', '[' * 100000, 5),
                    ('aufnahme', '{"nr": "0"}', 5), ('aufnahme', '{"nr": [0]}', 5), ('aufnahme', b'{"nr": "\xff"}', 5), ('start', '{}', 'x'))

    def test_damaged_events_do_not_stop_the_cleanup_or_cost_the_statistics(self):
        visits = json.dumps([{'spieler': 0, 'darts': self.MISS}, {'spieler': 1, 'darts': self.MISS}])
        for i, (kind, text, moment) in enumerate(self.EVENT_DAMAGE):
            mid = f'{i:032x}'
            self.insert_match(mid, changed=1, aufnahmen=visits)
            self.sql('INSERT INTO online_ereignisse VALUES(?,1,NULL,?,CAST(? AS TEXT),?)', mid, kind, text, moment)
            self.sql("INSERT INTO online_ereignisse VALUES(?,2,NULL,'aufnahme',?,7)", mid, '{"nr": 1}')
        self.app.online.last_run = 0
        self.assertEqual(self.req('GET', '/api/online/offen', cookie=self.fremd)[0], 200)
        for i, damage in enumerate(self.EVENT_DAMAGE):
            with self.subTest(str(damage)[:40]):
                mid = f'{i:032x}'
                self.assertEqual(self.stored(mid)[0], 'abgebrochen')
                end = self.sql('SELECT ende FROM spiele WHERE id=?', mid)[0][0]
                times = [r[0] for r in self.sql('SELECT zeit FROM aufnahmen WHERE spiel_id=? ORDER BY spieler_idx', mid)]
                self.assertEqual(times, [end, 7], 'the unreadable time becomes the end, the readable one stays')

    def cleanup_with_failing_record(self, broken, error):
        """The cleanup runs while writing the record of one match fails halfway. Returns (status of the request, log)."""
        write_game = self.app.write_game

        def failing_write(db, s, sent_by):
            write_game(db, s, sent_by)
            if s['id'] == broken:
                raise error
        self.app.online.last_run = 0
        with mock.patch.object(self.app, 'write_game', failing_write), redirect_stderr(StringIO()) as log:
            return self.req('GET', '/api/online/offen', cookie=self.fremd)[0], log.getvalue()

    def test_match_that_fails_while_closing_is_rolled_back_alone(self):
        before, broken, after = (c * 32 for c in 'abc')
        for i, mid in enumerate((before, broken, after)):
            self.insert_match(mid, changed=i + 1)
        st, log = self.cleanup_with_failing_record(broken, ValueError('secret-value'))
        self.assertEqual(st, 200)
        self.assertEqual([self.stored(mid)[0] for mid in (before, broken, after)], ['abgebrochen', 'laeuft', 'abgebrochen'])
        for table, column in (('spiele', 'id'), ('online_ereignisse', 'match')):
            self.assertEqual([len(self.sql(f'SELECT 1 FROM {table} WHERE {column}=?', mid)) for mid in (before, broken, after)], [1, 0, 1], table)
        self.assertEqual([line for line in log.splitlines() if 'online match' in line], [f'online match {broken}: stored data is damaged'])
        self.assertNotIn('secret-value', log)

    def test_programming_error_in_the_cleanup_stays_a_500_with_traceback(self):
        mid = 'a' * 32
        self.insert_match(mid, changed=1)
        for error in (AttributeError, TypeError, KeyError, sqlite3.OperationalError):
            with self.subTest(error.__name__):
                st, log = self.cleanup_with_failing_record(mid, error('bug'))
                self.assertEqual((st, 'Traceback' in log, self.stored(mid)[0]), (500, True, 'laeuft'))

    def test_account_with_damaged_matches_can_be_deleted(self):
        damaged = self.insert_damaged_matches()
        st, body, _ = self.req('POST', '/api/ich/loeschen', {'name': 'lenamuster', 'passwort': 'geheim123'}, cookie=self.lena)
        self.assertEqual(st, 200, body)
        for kind, mid in damaged.items():
            with self.subTest(kind):
                self.assertEqual(self.stored(mid)[0], 'aufgegeben')

    def damage_log_after_reading(self, *mids):
        with redirect_stderr(StringIO()) as log:
            for mid in mids:
                self.assertEqual(self.req('GET', f'/api/online/{mid}', cookie=self.tom)[0], 200)
        return [line for line in log.getvalue().splitlines() if 'damaged' in line]

    def test_damaged_match_is_logged_once_by_its_id_up_to_the_limit(self):
        first, second, third = (c * 32 for c in 'abc')
        for mid in (first, second, third):
            self.insert_match(mid, einstellungen='{"secret-value')
        with mock.patch.object(online, 'DAMAGED_LOGGED_MAX', 2):
            lines = self.damage_log_after_reading(first, first, second, first, third, second)
        self.assertEqual([[mid in line for mid in (first, second, third)] for line in lines], [[True, False, False], [False, True, False]])
        self.assertNotIn('secret-value', ''.join(lines))

    def test_programming_error_in_the_replay_stays_a_500_with_traceback(self):
        mid = 'a' * 32
        self.insert_match(mid)
        for error in (AttributeError, IndexError, KeyError, TypeError):
            with self.subTest(error.__name__), mock.patch.object(online, 'score_visit', side_effect=error('bug')), redirect_stderr(StringIO()) as log:
                st, j, _ = self.req('GET', f'/api/online/{mid}', cookie=self.tom)
                self.assertEqual((st, j), (500, {'fehler': 'Interner Fehler.'}))
                self.assertIn('Traceback', log.getvalue())

    OLD_TABLE = '''CREATE TABLE online_matches(id TEXT PRIMARY KEY, von TEXT NOT NULL, an TEXT NOT NULL,
          einstellungen TEXT NOT NULL, status TEXT NOT NULL, anwurf INTEGER NOT NULL DEFAULT 0,
          aufnahmen TEXT NOT NULL DEFAULT '[]', sieger INTEGER, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL);
          INSERT INTO online_matches(id, von, an, einstellungen, status, erstellt, geaendert) VALUES('m', 'a', 'b', '{}', 'laeuft', 1, 1);'''

    def test_two_simultaneous_starts_add_the_rule_column_once(self):
        path = os.path.join(self.tmp.name, 'old.db')
        db = api.open_db(path)
        db.executescript('PRAGMA journal_mode=WAL;' + self.OLD_TABLE)
        db.close()
        errors, migriere = [], self.app.online.migriere

        def second_start():
            db = api.open_db(path)
            try:
                migriere(db)
            except sqlite3.Error as x:
                errors.append(x)
            finally:
                db.close()
        other = threading.Thread(target=second_start)

        class FirstStart(sqlite3.Connection):
            """The second start runs exactly between the look at the columns and the change of the table."""
            def execute(self, sql, *params):
                rows = super().execute(sql, *params)
                if 'table_info' in sql:
                    rows = rows.fetchall()
                    other.start()
                    other.join(1)   # without a lock it finishes here; with the lock it waits for the first start
                return rows
        first = sqlite3.connect(path, timeout=10, isolation_level=None, factory=FirstStart)
        first.row_factory = sqlite3.Row
        try:
            migriere(first)
            other.join(10)
            self.assertFalse(other.is_alive())
            self.assertEqual(errors, [])
            self.assertEqual([c['name'] for c in sqlite3.Connection.execute(first, 'PRAGMA table_info(online_matches)')].count('regel'), 1)
        finally:
            first.close()

    def test_database_from_before_the_rule_version_is_upgraded(self):
        db = sqlite3.connect(':memory:')
        db.row_factory = sqlite3.Row
        db.executescript(self.OLD_TABLE)
        self.app.online.migriere(db)
        self.app.online.migriere(db)   # a second run changes nothing
        self.assertEqual(db.execute("SELECT regel FROM online_matches WHERE id='m'").fetchone()[0], online.RULE_OLD)
        db.execute("INSERT INTO online_matches(id, von, an, einstellungen, status, erstellt, geaendert) VALUES('n', 'a', 'b', '{}', 'laeuft', 1, 1)")
        self.assertEqual(db.execute("SELECT regel FROM online_matches WHERE id='n'").fetchone()[0], online.RULE_OLD, 'a new row without a statement is rule 1')
        db.close()

    def test_start_value_only_as_int(self):
        for start in (501.0, True, '501', 500, 0, None, [501]):
            st, _, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': dict(E170, start=start)}, cookie=self.tom)
            self.assertEqual(st, 400, repr(start))
        st, j, _ = self.req('POST', '/api/online/einladen', {'an': 'lenamuster', 'einstellungen': dict(E170, start=501)}, cookie=self.tom)
        self.assertEqual(st, 201, j)


if __name__ == '__main__':
    unittest.main()
