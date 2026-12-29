# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for the admin key figures (api/key_figures.py). Expected numbers are counted by hand from the games stored here."""
import gc
import json
import sqlite3
import threading
import unittest
import uuid
from unittest import mock

import darts_api as api
import key_figures
from test_darts_api import Basis

HOUR = 3600 * 1000
DAY = 24 * HOUR
NOON = 1781172000000          # a Thursday in summer, in the time zone of the figures
MIDNIGHT = NOON - 12 * HOUR
WINTER_CHANGE = 1792879200000   # start of the day with 25 hours
SPRING_CHANGE = 1774738800000   # start of the day with 23 hours


class KeyFigures(Basis):
    def setUp(self):
        super().setUp()
        self.time = NOON
        for target in (api, key_figures):
            patcher = mock.patch.object(target, 'jetzt' if target is api else 'now', side_effect=lambda: self.time)
            patcher.start()
            self.addCleanup(patcher.stop)

    def store(self, start, darts=0, game='x01', mode='501'):
        """A stored game with its throws, written directly because the subject is the counting, not the upload."""
        db = self.app.db()
        self.addCleanup(db.close)
        game_id = str(uuid.uuid4())
        db.execute('INSERT INTO spiele VALUES(?,?,?,?,?,?,?,?,?,?)', (game_id, game, mode, start, start + 1, 'x', start, '{}', '{}', '[]'))
        db.executemany('INSERT INTO wuerfe(spiel_id, spieler_idx, spieler_name, nr, n, m, zeit) VALUES(?,0,?,?,20,1,?)',
                       [(game_id, 'x', nr, start) for nr in range(darts)])

    def figures(self, period='heute'):
        status, reply, _ = self.req('GET', '/api/verwaltung/zahlen?zeitraum=' + period, None, self.admin)
        self.assertEqual(status, 200, reply)
        return reply


class TestPlayed(KeyFigures):
    def setUp(self):
        super().setUp()
        self.admin = self.konto('boss', 'admin')

    def test_today_is_a_local_day_with_sharp_borders(self):
        self.store(MIDNIGHT - 1, darts=5)
        self.store(MIDNIGHT, darts=3)
        self.store(MIDNIGHT + DAY - 1, darts=4)
        self.store(MIDNIGHT + DAY, darts=9)
        reply = self.figures()
        self.assertEqual(reply['spiele'], {'anzahl': 2, 'vorher': 1})
        self.assertEqual(reply['darts'], {'anzahl': 7, 'vorher': 5})

    def test_periods_compare_with_the_same_time_before(self):
        for days_ago, darts in ((0, 1), (6, 2), (7, 3), (13, 4), (14, 5), (29, 6), (30, 7), (59, 8), (60, 9)):
            self.store(NOON - days_ago * DAY, darts=darts)
        week, month, total = self.figures('7'), self.figures('30'), self.figures('alles')
        self.assertEqual((week['spiele'], week['darts']), ({'anzahl': 2, 'vorher': 2}, {'anzahl': 3, 'vorher': 7}))
        self.assertEqual((month['spiele'], month['darts']), ({'anzahl': 6, 'vorher': 2}, {'anzahl': 21, 'vorher': 15}))
        self.assertEqual((total['spiele'], total['darts']), ({'anzahl': 9, 'vorher': None}, {'anzahl': 45, 'vorher': None}))
        self.assertEqual(total['seit'], '2026-04-12')

    def test_chart_ends_today_and_adds_up(self):
        for days_ago in (0, 0, 1, 13, 14, 40):
            self.store(NOON - days_ago * DAY)
        today = self.figures()['verlauf']
        self.assertEqual((len(today), today[0], today[-2]['anzahl'], today[-1]),
                         (14, {'ab': '2026-05-29', 'anzahl': 1}, 1, {'ab': '2026-06-11', 'anzahl': 2}))
        self.assertEqual([len(self.figures(p)['verlauf']) for p in ('7', '30')], [7, 30])
        total = self.figures('alles')
        self.assertEqual((total['einheit'], total['verlauf']),
                         ('monat', [{'ab': '2026-05-01', 'anzahl': 3}, {'ab': '2026-06-01', 'anzahl': 3}]))

    def test_month_chart_crosses_the_year_and_stops_at_its_limit(self):
        self.time = 1768474800000   # the middle of January
        self.store(self.time)
        self.store(self.time - 31 * DAY)
        self.assertEqual([bar['ab'] for bar in self.figures('alles')['verlauf']], ['2025-12-01', '2026-01-01'])
        self.store(self.time - 1500 * DAY)
        months = self.figures('alles')['verlauf']
        self.assertEqual((len(months), months[0]['ab']), (key_figures.CHART_MONTHS_MAX, '2024-02-01'))

    def test_day_with_25_hours_is_counted_completely(self):
        self.time = WINTER_CHANGE + 24 * HOUR + HOUR // 2   # 23:30 of the long day
        self.admin = self.konto('winter', 'admin')   # the first session has run out by then
        self.store(WINTER_CHANGE)
        self.store(self.time)
        self.assertEqual(self.figures()['spiele'], {'anzahl': 2, 'vorher': 0})

    def test_day_with_23_hours_ends_after_23_hours(self):
        self.time = SPRING_CHANGE + 22 * HOUR + HOUR // 2   # 23:30 of the short day
        self.admin = self.konto('spring', 'admin')
        for start in (SPRING_CHANGE - 1, SPRING_CHANGE, SPRING_CHANGE + 23 * HOUR - 1, SPRING_CHANGE + 23 * HOUR):
            self.store(start)
        self.assertEqual(self.figures()['spiele'], {'anzahl': 2, 'vorher': 1})

    def test_modes_split_x01_and_never_pass_free_text_on(self):
        for game, mode, count in (('x01', '501 DOUBLE-OUT', 2), ('x01', '501 SINGLE-OUT ONLINE', 1), ('x01', '301 DOUBLE-OUT', 1), ('cricket', 'cut', 2), ('x01', 'Paul privat', 1)):
            for _ in range(count):
                self.store(NOON, game=game, mode=mode)
        reply = self.figures()
        self.assertEqual([(m['spiel'], m['modus'], m['anzahl']) for m in reply['modi']],
                         [('x01', '501', 3), ('cricket', '', 2), ('x01', '', 1), ('x01', '301', 1)])
        self.assertNotIn('Paul', json.dumps(reply))

    def test_without_games_everything_is_zero(self):
        reply = self.figures('alles')
        self.assertEqual((reply['spiele']['anzahl'], reply['darts']['anzahl'], reply['seit'], reply['modi']), (0, 0, None, []))
        self.assertEqual(reply['verlauf'], [{'ab': '2026-06-01', 'anzahl': 0}])


class TestUsers(KeyFigures):
    def setUp(self):
        super().setUp()
        self.admin = self.konto('boss', 'admin')
        self.anna = self.konto('anna')
        self.ben = self.konto('ben')

    def visit(self, *logins):
        for login in logins:
            self.assertEqual(self.req('GET', '/api/ich', None, login)[0], 200)

    def test_each_account_counts_once_per_day(self):
        self.visit(self.anna, self.anna, self.ben)
        self.assertEqual(self.figures()['online'], {'anzahl': 3, 'vorher': None}, 'nothing is known before the first counted day')
        self.time += DAY
        self.visit(self.anna)
        self.assertEqual(self.figures()['online'], {'anzahl': 2, 'vorher': 3})
        self.time += 2 * DAY
        self.assertEqual(self.figures()['online'], {'anzahl': 1, 'vorher': 0}, 'a day without users is zero, not unknown')

    def test_first_request_after_midnight_counts_without_waiting_for_the_hourly_refresh(self):
        self.time = MIDNIGHT + DAY - 60000
        self.visit(self.anna)
        self.time += 2 * 60000
        self.visit(self.anna)
        self.assertEqual(self.figures()['online'], {'anzahl': 2, 'vorher': 1})

    def test_parallel_first_requests_count_an_account_once(self):
        parallel = 6
        barrier = threading.Barrier(parallel, timeout=10)
        mark_active = key_figures.mark_active

        def together(*args):
            barrier.wait()   # every request has already passed the "not counted today" check of the session
            mark_active(*args)

        statuses = []
        with mock.patch.object(key_figures, 'mark_active', side_effect=together):
            threads = [threading.Thread(target=lambda: statuses.append(self.req('GET', '/api/ich', None, self.anna)[0])) for _ in range(parallel)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
        self.assertEqual(statuses, [200] * parallel)
        self.assertEqual(self.figures()['online'], {'anzahl': 2, 'vorher': None})
        db = self.app.db()
        self.addCleanup(db.close)
        self.assertEqual(db.execute('SELECT anzahl FROM nutzer_tage').fetchone()[0], 2, 'anna once, the asking admin once')

    def test_request_is_answered_and_counted_later_when_the_count_cannot_be_written(self):
        with mock.patch.object(key_figures, 'mark_active', side_effect=sqlite3.OperationalError('database or disk is full')):
            self.visit(self.anna)
        self.visit(self.anna)
        self.assertEqual(self.figures()['online'], {'anzahl': 2, 'vorher': None}, 'anna and the asking admin')

    def test_longer_periods_count_accounts_and_give_the_daily_average(self):
        self.visit(self.anna, self.ben, self.admin)
        self.time += 3 * DAY
        self.visit(self.anna)
        self.assertEqual(self.figures('7')['online'], {'anzahl': 3, 'schnitt': 2.5})
        self.time += 5 * DAY
        self.assertEqual(self.figures('7')['online'], {'anzahl': 2, 'schnitt': 1.5})
        self.assertEqual(self.figures('alles')['online'], {'anzahl': 3, 'schnitt': 2.0})

    def test_total_users_leave_out_locked_accounts(self):
        self.time += 2 * DAY
        self.konto('carl')
        self.assertEqual(self.req('PUT', '/api/verwaltung/konten/ben', {'aktiv': False}, self.admin)[0], 200)
        self.assertEqual([self.figures(p)['nutzer'] for p in ('heute', '7', 'alles')],
                         [{'anzahl': 3, 'neu': 1}, {'anzahl': 3, 'neu': 3}, {'anzahl': 3, 'neu': None}])

    def test_reply_contains_no_account_and_no_display_name(self):
        self.konto('zoe', anzeige='Zoe Sample')
        self.assertEqual(self.req('POST', '/api/spiele', self.game([{'name': 'Zoe Sample', 'konto': 'anna'}], start=NOON, ende=NOON), self.anna)[0], 201)
        reply = self.figures('alles')
        self.assertEqual(reply['spiele']['anzahl'], 1)
        raw = json.dumps(reply)
        for name in ('zoe', 'Zoe', 'Sample', 'anna', 'ben', 'boss'):
            self.assertNotIn(name, raw)


class TestAccess(KeyFigures):
    def test_only_an_admin_login_gets_the_figures(self):
        admin, player = self.konto('boss', 'admin'), self.konto('anna')
        path = '/api/verwaltung/zahlen'
        code = self.req('POST', '/api/ich/koppelcode', {}, admin)[1]['code']
        paired = self.req('POST', '/api/koppeln', {'code': code, 'geraet': 'Board'})
        device = self.token_aus(paired[2])
        self.assertIsNotNone(device)
        self.assertEqual([self.req('GET', path, None, c)[0] for c in (None, player, device, admin)], [401, 403, 403, 200])

    def test_unknown_period_is_rejected(self):
        admin = self.konto('boss', 'admin')
        self.assertEqual(self.req('GET', '/api/verwaltung/zahlen?zeitraum=8', None, admin)[0], 400)


class TestMigration(KeyFigures):
    def previous_schema(self):
        """A copy of the database as the release before the key figures left it."""
        self.konto('anna')
        path = self.db + '.old'
        with sqlite3.connect(self.db) as source, sqlite3.connect(path) as old:
            source.backup(old)
            old.executescript("""DROP INDEX spiele_zeit; DROP TABLE nutzer_tage; ALTER TABLE konten DROP COLUMN letzter_tag;""")
            old.execute('UPDATE meta SET wert=? WHERE schluessel=?', ('6', 'schema'))
        return path

    def test_a_migration_broken_off_midway_leaves_nothing_behind_and_succeeds_on_restart(self):
        path = self.previous_schema()
        broken = key_figures.SCHEMA_7.replace('INSERT OR REPLACE', 'SELECT * FROM missing_table; INSERT OR REPLACE')
        with mock.patch.object(key_figures, 'SCHEMA_7', broken):
            with self.assertRaisesRegex(sqlite3.OperationalError, 'missing_table'):
                api.migriere(path)
        gc.collect()   # closes the abandoned connection and rolls it back, as the end of a stopped process would
        api.migriere(path)
        db = sqlite3.connect(path)
        self.addCleanup(db.close)
        self.assertEqual(db.execute('SELECT wert FROM meta WHERE schluessel=?', ('schema',)).fetchone()[0], str(api.SCHEMA))
        self.assertEqual(db.execute('SELECT name, letzter_tag FROM konten').fetchall(), [('anna', None)])

    def test_accounts_of_the_previous_schema_stay_and_start_uncounted(self):
        path = self.previous_schema()
        for _ in range(2):   # the second run must not migrate again
            api.migriere(path)
        db = sqlite3.connect(path)
        self.addCleanup(db.close)
        self.assertEqual(db.execute('SELECT name, letzter_tag FROM konten').fetchall(), [('anna', None)])
        self.assertEqual(db.execute('SELECT COUNT(*) FROM nutzer_tage').fetchone()[0], 0)


if __name__ == '__main__':
    unittest.main()
