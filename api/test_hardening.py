# SPDX-License-Identifier: AGPL-3.0-or-later
"""Limits against abuse of registration, login and storage: every limit has its counter-check.

  python3 -m unittest discover -s api
"""
import contextlib
import io
import os
import pathlib
import re
import socket
import sqlite3
import sys
import threading
import time
import unittest
from unittest import mock

import profil
from test_darts_api import Basis, ORIGIN, api
from test_online import E170, d
from test_registrierung import MailBase

FULL = 'Speicher voll, bitte Admin informieren.'
DAY_LIMIT = 'Tageslimit für gespeicherte Spiele erreicht.'
DAY_MS = 24 * 3600 * 1000
NAME_GROUPS = ('([a-z0-9._-]{2,32})', '([^/]+)')   # how the route patterns capture an account name


class Base(MailBase):
    def query(self, sql, *args):
        db = self.app.db()
        try:
            return db.execute(sql, args).fetchall()
        finally:
            db.close()

    def used_bytes(self):
        pages = self.query('PRAGMA page_count')[0][0] - self.query('PRAGMA freelist_count')[0][0]
        return pages * self.query('PRAGMA page_size')[0][0]


class TestStorageFull(Base):
    def fill(self):
        self.query('CREATE TABLE filler(x BLOB)')
        self.query('INSERT INTO filler WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<300) SELECT zeroblob(10000) FROM n')

    def test_deleting_data_reopens_registration_without_shrinking_the_file(self):
        self.fill()
        pages = self.query('PRAGMA page_count')[0][0]
        with mock.patch.object(api, 'DB_MAX_BYTES', self.used_bytes() - 100_000):
            st, j, _ = self.register()
            self.assertEqual((st, j['fehler']), (507, FULL))
            self.query('DELETE FROM filler')
            self.assertEqual(self.query('PRAGMA page_count')[0][0], pages)   # the file keeps its size
            self.assertEqual(self.register()[0], 200)

    def warnings(self, share):
        """Warning lines of two write requests with the database filled to this share of the limit."""
        buffer = io.StringIO()
        with mock.patch.object(api, 'DB_MAX_BYTES', int(self.used_bytes() / share)), mock.patch.object(sys, 'stderr', buffer):
            self.register('Anna Beispiel', 'anna@beispiel.test')
            self.register('Bert Beispiel', 'bert@beispiel.test')
        return [line for line in buffer.getvalue().splitlines() if line.startswith('WARNUNG Datenbank')]

    def test_warning_from_seventy_percent_once_per_hour(self):
        self.assertEqual(self.warnings(0.6), [])
        self.assertEqual(len(self.warnings(0.75)), 1)
        self.assertEqual(self.warnings(0.75), [])   # still the same hour
        entries = self.app.limits_mail.data
        entries['warn:storage'] = [t - 3601 for t in entries['warn:storage']]
        self.assertEqual(len(self.warnings(0.75)), 1)


class TestGameBytes(Base):
    def setUp(self):
        super().setUp()
        self.tok = self.konto('sender', anzeige='Sender')

    def age_account(self, ms):
        self.query('UPDATE konten SET erstellt=? WHERE name=?', api.jetzt() - ms, 'sender')

    def send(self, game):
        self.app.limits_account.data.clear()   # the per-minute limit is not the subject here
        return self.req('POST', '/api/spiele', game, cookie=self.tok)

    def big_game(self):
        """About 0.9 MB of rows from a body of 130 KB: only visits (no throw limit applies) with the longest possible name."""
        visits = [{'spieler': 0, 'nr': i, 'summe': 60, 'darts': 3} for i in range(2500)]
        return self.game([{'name': '\U0001F3AF' * 40, 'konto': 'sender'}], aufnahmen=visits)

    def accepted_big_games(self, tries=45):
        for n in range(tries):
            st, j, _ = self.send(self.big_game())
            if st != 201:
                self.assertEqual((st, j['fehler']), (429, DAY_LIMIT))
                return n
        return tries

    def test_new_account_stops_at_the_small_quota_and_stores_nothing_of_the_rejected_game(self):
        self.assertEqual(self.accepted_big_games(), 9)
        self.assertEqual(self.query('SELECT COUNT(*) FROM spiele')[0][0], 9)
        self.assertEqual(self.query('SELECT COUNT(*) FROM aufnahmen')[0][0], 9 * 2500)

    def test_quota_grows_after_seven_days(self):
        self.age_account(7 * DAY_MS - 60_000)
        self.assertEqual(self.accepted_big_games(), 9)
        self.age_account(7 * DAY_MS + 60_000)
        self.assertEqual(self.accepted_big_games(), 37 - 9)

    def test_the_player_list_counts_twice(self):
        counted = []
        for name in ('a', 'a' * 31):
            self.query('DELETE FROM spiele')
            self.assertEqual(self.send(self.game([{'name': name, 'konto': 'sender'}]))[0], 201)
            db = self.app.db()
            counted.append(api.Handler.game_bytes_today(db, 'sender'))
            db.close()
        self.assertEqual(counted[1] - counted[0], 2 * 30)

    def test_games_older_than_a_day_no_longer_count(self):
        self.assertEqual(self.accepted_big_games(), 9)
        throw = {'nr': 0, 'spieler': 0, 'x': 0, 'y': 0, 'n': 20, 'm': 3, 'aufnahme': 0, 'rest': 441}
        self.age_account(8 * DAY_MS)   # room for one more game that has a throw row
        self.assertEqual(self.send(self.game([{'name': 'Sender', 'konto': 'sender'}], wuerfe=[throw]))[0], 201)
        self.query('UPDATE spiele SET eingang=eingang-?', DAY_MS + 60_000)
        db = self.app.db()
        self.assertEqual(api.Handler.game_bytes_today(db, 'sender'), 0)   # games, throws and visits alike
        db.close()
        self.assertEqual(self.send(self.big_game())[0], 201)

    def test_admin_has_no_quota(self):
        self.query("UPDATE konten SET rolle='admin' WHERE name='sender'")
        self.assertEqual(self.accepted_big_games(12), 12)

    def test_club_evening_of_sixty_long_games_passes_on_the_first_day(self):
        players = [{'name': 'Sender', 'konto': 'sender'}] + [{'name': f'Player Number {i}'} for i in range(3)]
        for _ in range(60):
            throws = [{'nr': i, 'spieler': i // 3 % 4, 'x': -12.5, 'y': 103.4, 'n': 20, 'm': 3, 'aufnahme': i // 3, 'rest': 401} for i in range(200)]
            visits = [{'spieler': i % 4, 'nr': i, 'summe': 60, 'darts': 3} for i in range(67)]
            st, j, _ = self.send(self.game(players, wuerfe=throws, aufnahmen=visits))
            self.assertEqual(st, 201, j)


MIB = 1024 ** 2


class OnlineBase(Base):
    TOO_BIG = 'Dieses Match ist zu groß geworden. Bitte beendet es und startet ein neues.'

    def setUp(self):
        super().setUp()
        self.tokens = {name: self.konto(name, anzeige=name.title()) for name in ('anna', 'ben')}
        self.make_friends(self.tokens['anna'], 'anna', self.tokens['ben'], 'ben')
        self.make_old('anna', 'ben')
        self.seeded = 0

    def make_old(self, *names):
        for name in names:
            self.query('UPDATE konten SET erstellt=? WHERE name=?', api.jetzt() - 30 * DAY_MS, name)

    def make_new(self, *names):
        for name in names:
            self.query('UPDATE konten SET erstellt=? WHERE name=?', api.jetzt(), name)

    def call(self, path, body, who):
        self.app.limits_account.data.clear()   # the per-minute limits are not the subject here
        status, answer, _ = self.req('POST', path, body, cookie=self.tokens[who])
        return status, answer

    def invite(self, e=E170, who='anna', other='ben'):
        return self.call('/api/online/einladen', {'an': other, 'einstellungen': e}, who)

    def accept(self, mid, who='ben'):
        return self.call(f'/api/online/{mid}/annehmen', {}, who)

    def started(self, e=E170):
        status, answer = self.invite(e)
        self.assertEqual(status, 201, answer)
        status, state = self.accept(answer['id'])
        self.assertEqual(status, 200, state)
        return answer['id'], state

    def visit(self, mid, state, darts):
        who = ('anna', 'ben')[state['stand']['dran']]
        return self.call(f'/api/online/{mid}/aufnahme', {'nr': len(state['aufnahmen']), 'darts': darts}, who)

    def expire_total(self):
        """Rows written past the API are only seen by a new computation of the shared volume."""
        self.app.new_total.computed_at = None

    def seed_events(self, mid, size, account='anna'):
        """Fills the events of a match to this many bytes of payload, in one row."""
        self.seeded += 1
        self.query("INSERT INTO online_ereignisse VALUES(?, ?, ?, 'aufnahme', printf('%.*c', ?, 'x'), ?)",
                   mid, 1_000_000 * self.seeded, account, size, api.jetzt())
        self.expire_total()

    def seed_game(self, account, size):
        """A stored game of the account with this many bytes of settings."""
        self.seeded += 1
        self.query("INSERT INTO spiele(id, spiel, modus, start, ende, gesendet_von, eingang, einstellungen, ergebnis, spieler) "
                   "VALUES(?, 'x01', '501', 1, 2, ?, ?, printf('%.*c', ?, 'x'), '{}', '[]')",
                   f'seed-{self.seeded}', account, api.jetzt(), size)
        self.expire_total()

    def send(self, who):
        return self.call('/api/spiele', self.game([{'name': who.title(), 'konto': who}]), who)[0]


class TestOnlineStorage(OnlineBase):
    """Online matches count against the same quotas as sent games, and a running normal match always finishes."""

    def test_a_long_normal_match_runs_to_its_end_although_both_quotas_are_used_up(self):
        mid, state = self.started(dict(E170, start=501, legs=9))
        for name in ('anna', 'ben'):
            self.seed_game(name, 32 * MIB)
        miss = [d(0, 0), d(0, 0), d(0, 0)]
        finish = ([d(20, 3)] * 3, [d(20, 3)] * 3, [d(20, 3), d(19, 3), d(12, 2)])
        visits = 0
        while state['status'] == 'laeuft':
            # both miss twenty times, then the player on turn finishes the leg in three visits while the other one misses
            for _ in range(40):
                status, state = self.visit(mid, state, miss)
                self.assertEqual(status, 200, state)
            for darts in finish:
                status, state = self.visit(mid, state, darts)
                self.assertEqual(status, 200, state)
                visits += 1
                if state['status'] == 'laeuft' and darts is not finish[-1]:
                    status, state = self.visit(mid, state, miss)
                    self.assertEqual(status, 200, state)
        self.assertEqual(state['status'], 'beendet')
        self.assertGreater(len(state['aufnahmen']), 600)
        self.assertEqual(self.query("SELECT COUNT(*) FROM spiele WHERE id=?", mid)[0][0], 1)

    def test_endless_corrections_end_at_the_hard_limit_of_the_match(self):
        mid, state = self.started()
        who = ('anna', 'ben')[state['stand']['dran']]
        status, state = self.visit(mid, state, [d(1, 1), d(1, 1), d(1, 1)])
        self.assertEqual(status, 200, state)

        def correct():
            return self.call(f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(2, 1), d(1, 1), d(1, 1)]}, who)
        self.seed_events(mid, 31 * MIB)
        self.assertEqual(correct()[0], 200)
        self.seed_events(mid, MIB)
        events = self.query('SELECT COUNT(*) FROM online_ereignisse')[0][0]
        for path, body in ((f'/api/online/{mid}/korrektur', {'nr': 0, 'darts': [d(3, 1), d(1, 1), d(1, 1)]}),
                           (f'/api/online/{mid}/dart', {'nr': 1, 'dart': d(1, 1)})):
            status, answer = self.call(path, body, who)
            self.assertEqual((status, answer['fehler']), (429, self.TOO_BIG))
        status, answer = self.visit(mid, state, [d(1, 1), d(1, 1), d(1, 1)])
        self.assertEqual((status, answer['fehler']), (429, self.TOO_BIG))
        self.assertEqual(self.query('SELECT COUNT(*) FROM online_ereignisse')[0][0], events)
        self.assertEqual(self.call(f'/api/online/{mid}/aufgeben', {}, who)[0], 200)   # the way out stays open

    def test_a_move_is_refused_while_the_database_is_full(self):
        mid, state = self.started()
        with mock.patch.object(api, 'DB_MAX_BYTES', self.used_bytes() - 100_000):
            status, answer = self.visit(mid, state, [d(1, 1), d(1, 1), d(1, 1)])
        self.assertEqual((status, answer['fehler']), (507, FULL))
        self.assertEqual(self.visit(mid, state, [d(1, 1), d(1, 1), d(1, 1)])[0], 200)

    def test_an_account_at_its_quota_gets_no_new_match_on_either_side(self):
        status, answer = self.invite()
        mid = answer['id']
        inviter_full = 'Dein Gegner hat sein Tageslimit für gespeicherte Spiele erreicht.'
        for full, text in (('anna', inviter_full), ('ben', DAY_LIMIT)):   # anna invited, ben accepts
            self.query('DELETE FROM spiele')
            self.seed_game(full, 32 * MIB)
            status, answer = self.accept(mid)
            self.assertEqual((full, status, answer['fehler']), (full, 429, text))
        self.query('DELETE FROM spiele')
        self.query('DELETE FROM spiele')
        self.seed_game('anna', 31 * MIB)
        self.assertEqual(self.accept(mid)[0], 200)
        self.seed_game('anna', MIB)
        self.assertEqual(self.invite()[0], 429)
        self.assertEqual(self.invite(who='ben', other='anna')[0], 201)

    def test_match_events_count_against_the_quota_of_their_author_only(self):
        self.make_new('anna', 'ben')
        mid, _ = self.started()
        self.seed_events(mid, 8 * MIB, account='ben')
        self.assertEqual(self.send('anna'), 201)
        self.assertEqual(self.send('ben'), 429)
        self.query('UPDATE online_matches SET geaendert=?', api.jetzt() - DAY_MS - 60_000)
        self.assertEqual(self.send('ben'), 201)

    def test_the_new_accounts_share_one_daily_quota_and_old_accounts_keep_saving(self):
        self.tokens['cora'] = self.konto('cora', anzeige='Cora')
        self.make_new('anna')
        self.seed_game('cora', 511 * MIB)
        self.assertEqual(self.send('anna'), 201)
        status, answer = self.invite(who='ben', other='anna')
        self.assertEqual(status, 201, answer)
        self.seed_game('cora', MIB)
        self.assertEqual(self.send('anna'), 429)
        self.assertEqual(self.invite()[0], 429)
        self.assertEqual(self.accept(answer['id'], 'anna')[0], 429)
        self.assertEqual(self.send('ben'), 201)
        self.make_old('anna')
        self.assertEqual(self.send('anna'), 201)
        self.assertEqual(self.accept(answer['id'], 'anna')[0], 200)

    def test_matches_opened_in_advance_stay_small_while_the_shared_quota_is_used_up(self):
        self.tokens['cora'] = self.konto('cora', anzeige='Cora')
        self.make_new('anna')
        mid, state = self.started()
        self.seed_game('cora', 512 * MIB)
        miss = [d(1, 1), d(1, 1), d(1, 1)]
        status, state = self.visit(mid, state, miss)
        self.assertEqual(status, 200, state)
        self.seed_events(mid, MIB)
        status, answer = self.visit(mid, state, miss)
        self.assertEqual((status, answer['fehler']), (429, self.TOO_BIG))
        self.make_old('anna')
        self.assertEqual(self.visit(mid, state, miss)[0], 200)

    def test_online_matches_of_new_accounts_fill_the_shared_quota(self):
        self.make_new('anna')
        mid, _ = self.started()
        self.tokens['cora'] = self.konto('cora', anzeige='Cora')
        self.seed_events(mid, 512 * MIB, account='anna')
        self.assertEqual(self.send('cora'), 429)


class TestNewAccountsTotal(OnlineBase):
    '''The shared daily volume of the new accounts is summed up rarely and never under the write lock.'''

    def setUp(self):
        super().setUp()
        self.tokens['cora'] = self.konto('cora', anzeige='Cora')
        self.make_new('cora')

    @contextlib.contextmanager
    def counted(self):
        '''Records for every computation whether its connection was inside a transaction.'''
        compute, calls = api.new_account_bytes, []

        def spy(db):
            calls.append(db.in_transaction)
            return compute(db)
        with mock.patch.object(api, 'new_account_bytes', spy):
            yield calls

    def limit(self, size):
        return mock.patch.object(api, 'GAME_NEW_TOTAL_BYTES', size)

    def big(self, who='cora', size=8_000, game_id=None):
        players = [{'name': who.title(), 'konto': who}]
        result = {'note': 'x' * size}
        game = self.game(players, ergebnis=result, sid=game_id)
        return self.call('/api/spiele', game, who)[0]

    def test_twenty_attempts_at_a_full_volume_compute_at_most_once_and_never_in_a_transaction(self):
        self.make_new('anna')
        self.seed_game('cora', 100_000)
        with self.limit(100_000), self.counted() as calls:
            for _ in range(5):
                self.assertEqual(self.send('cora'), 429)
                self.assertEqual(self.send('anna'), 429)
                self.assertEqual(self.invite()[0], 429)
        self.assertEqual(calls, [False])

    def test_accepting_and_moving_compute_outside_the_write_lock(self):
        self.make_new('anna')
        with self.counted() as calls:
            status, answer = self.invite()
            self.expire_total()
            status, state = self.accept(answer['id'])
            self.assertEqual(status, 200, state)
            self.expire_total()
            self.seed_events(answer['id'], 2 * MIB)
            self.assertEqual(self.visit(answer['id'], state, [d(1, 1)] * 3)[0], 200)
        self.assertEqual(calls, [False] * 3)

    def test_an_old_account_keeps_saving_and_a_stored_game_is_still_confirmed(self):
        stored = '11111111-1111-4111-8111-111111111111'
        self.assertEqual(self.big(game_id=stored), 201)
        with self.limit(8_000):
            self.assertEqual(self.big(game_id=stored), 200)
            self.assertEqual(self.big(), 429)
            self.assertEqual(self.send('ben'), 201)

    def test_many_new_accounts_within_a_minute_exceed_the_volume_by_one_game_at_most(self):
        names = [f'neu{i}' for i in range(8)]
        for name in names:
            self.tokens[name] = self.konto(name, anzeige=name.title())
        self.make_new(*names)
        with self.limit(40_000), self.counted() as calls:
            statuses = [self.big(name) for name in names]
        self.assertEqual(statuses, [201] * 5 + [429] * 3)   # the fifth crosses the limit, nothing after it gets in
        self.assertEqual(len(calls), 1)

    def test_moves_of_a_new_account_count_at_once(self):
        self.make_new('anna', 'ben')   # whoever throws first
        mid, state = self.started()
        before = self.app.new_total.value
        with self.counted() as calls:
            self.assertEqual(self.visit(mid, state, [d(1, 1)] * 3)[0], 200)
        self.assertEqual(calls, [])
        self.assertGreater(self.app.new_total.value, before)

    def test_moves_of_old_accounts_do_not_count(self):
        mid, state = self.started()
        before = self.app.new_total.value
        self.assertEqual(self.visit(mid, state, [d(1, 1)] * 3)[0], 200)
        self.assertEqual(self.app.new_total.value, before)

    def test_the_volume_stays_used_up_after_a_restart(self):
        self.assertEqual(self.big(), 201)
        with self.limit(8_000):
            self.assertEqual(self.big(), 429)
            address = 'https://app.opendarts.eu'
            restarted = api.App(self.db, [ORIGIN], address, cookie_secure=False)
            self.app.new_total = restarted.new_total
            self.assertEqual(self.big(), 429)

    def test_the_sum_is_at_most_a_minute_old_and_frees_after_a_day(self):
        self.assertEqual(self.big(), 201)
        with self.limit(8_000):
            self.assertEqual(self.big(), 429)
            self.query('UPDATE spiele SET eingang=?', api.jetzt() - DAY_MS - 60_000)
            self.app.new_total.computed_at = time.monotonic() - 50
            self.assertEqual(self.big(), 429)
            self.app.new_total.computed_at = time.monotonic() - 61
            self.assertEqual(self.big(size=10), 201)

    def test_online_matches_older_than_a_day_no_longer_count(self):
        self.make_new('anna')
        mid, _ = self.started()
        self.seed_events(mid, 60_000, account='anna')
        with self.limit(50_000):
            self.assertEqual(self.big(size=10), 429)
            self.query('UPDATE online_matches SET geaendert=?', api.jetzt() - DAY_MS - 60_000)
            self.expire_total()
            self.assertEqual(self.big(size=10), 201)

    def test_a_match_counts_if_only_the_invited_player_is_new(self):
        mid, _ = self.started()
        self.make_new('ben')
        self.seed_events(mid, 60_000, account='ben')
        with self.limit(50_000):
            self.assertEqual(self.big(size=10), 429)

    def test_an_admin_does_not_fill_the_volume(self):
        self.make_new('anna')
        self.query("UPDATE konten SET rolle='admin' WHERE name='anna'")
        self.seed_game('anna', 60_000)
        with self.limit(50_000):
            self.assertEqual(self.big(size=10), 201)

    def test_an_admin_at_every_limit_may_still_offer_a_match(self):
        self.make_new('anna')
        self.query("UPDATE konten SET rolle='admin' WHERE name='anna'")
        self.seed_game('anna', 32 * MIB)
        self.seed_game('cora', 60_000)
        with self.limit(50_000):
            status, answer = self.invite()
        self.assertEqual(status, 201, answer)

    def test_a_large_match_of_a_new_account_goes_on_while_the_volume_has_room(self):
        self.make_new('anna')
        mid, state = self.started()
        self.seed_events(mid, 2 * MIB)
        self.assertEqual(self.visit(mid, state, [d(1, 1)] * 3)[0], 200)

    def test_one_warning_from_seventy_percent_per_hour(self):
        self.seed_game('cora', 7_000)

        def warnings(size):
            buffer = io.StringIO()
            with self.limit(size), mock.patch.object(sys, 'stderr', buffer):
                self.big(size=10)
                self.big(size=10)
            return [line for line in buffer.getvalue().splitlines() if line.startswith('WARNUNG Tagesvolumen')]
        self.assertEqual(warnings(100_000), [])
        self.assertEqual(len(warnings(14_000)), 1)
        self.assertEqual(warnings(14_000), [])   # still the same hour
        entries = self.app.limits_mail.data
        entries['warn:newtotal'] = [t - 3601 for t in entries['warn:newtotal']]
        self.assertEqual(len(warnings(14_000)), 1)

    def test_a_full_quota_of_the_inviter_is_named_to_the_accepting_player(self):
        own, other = DAY_LIMIT, 'Dein Gegner hat sein Tageslimit für gespeicherte Spiele erreicht.'
        _, answer = self.invite()
        mid = answer['id']
        self.seed_game('anna', 32 * MIB)
        status, body = self.accept(mid)
        self.assertEqual((status, body['fehler']), (429, other))
        self.app.limits_account.data.clear()
        path = f'/api/online/{mid}/annehmen'
        english = {'X-Sprache': 'en'}
        ben = self.tokens['ben']
        status, body, _ = self.req('POST', path, {}, ben, kopf=english)
        self.assertEqual((status, body['fehler']), (429, 'Your opponent has reached the daily limit for saved games.'))
        status, body = self.invite()
        self.assertEqual((status, body['fehler']), (429, own))   # the inviter reads about the own quota
        self.seed_game('ben', 32 * MIB)
        status, body = self.accept(mid)
        self.assertEqual((status, body['fehler']), (429, own))

    def test_server_events_visits_and_statistics_of_a_match_count_against_the_account(self):
        self.make_new('anna', 'ben')
        mid, _ = self.started()
        self.query('UPDATE konten SET erstellt=? WHERE name=?', api.jetzt(), 'ben')
        self.assertEqual(self.send('ben'), 201)
        self.query('DELETE FROM spiele')
        self.seed_events(mid, 8 * MIB, account=None)
        self.assertEqual(self.send('ben'), 429)
        self.query('DELETE FROM online_ereignisse')
        self.assertEqual(self.send('ben'), 201)
        self.query('DELETE FROM spiele')
        self.query("UPDATE online_matches SET aufnahmen=printf('%.*c', ?, 'x')", 8 * MIB)
        self.expire_total()
        self.assertEqual(self.send('ben'), 429)
        self.query("UPDATE online_matches SET aufnahmen='[]'")
        self.assertEqual(self.send('ben'), 201)
        self.query('DELETE FROM spiele')
        self.seed_game('anna', 8 * MIB)
        self.query('UPDATE spiele SET id=?', mid)   # the statistics of the finished match, not sent by this account
        self.assertEqual(self.send('ben'), 429)


class TestCachedTotal(unittest.TestCase):
    class Idle:
        in_transaction = False

    def blocked(self, total):
        '''Makes the computation wait; returns the events "entered" and "release".'''
        entered, release, compute = threading.Event(), threading.Event(), total.compute

        def waiting(db):
            entered.set()
            release.wait(20)
            return compute(db)
        total.compute = waiting
        return entered, release

    def run_get(self, total, results):
        thread = threading.Thread(target=lambda: results.append(total.get(self.Idle())), daemon=True)
        thread.start()
        return thread

    def test_only_the_first_computation_is_waited_for(self):
        total = api.CachedTotal(lambda db: 7)
        entered, release = self.blocked(total)
        first, second = [], []
        a = self.run_get(total, first)
        self.assertTrue(entered.wait(20))
        b = self.run_get(total, second)
        b.join(0.2)
        self.assertTrue(b.is_alive())
        release.set()
        a.join(20)
        b.join(20)
        self.assertEqual((first, second), ([7], [7]))

    def test_others_take_the_last_value_while_one_thread_computes_and_additions_survive(self):
        total = api.CachedTotal(lambda db: 7)
        self.assertEqual(total.get(self.Idle()), 7)
        total.computed_at -= 61
        entered, release = self.blocked(total)
        results = []
        thread = self.run_get(total, results)
        self.assertTrue(entered.wait(20))
        self.assertEqual(total.get(self.Idle()), 7)   # answers at once
        total.add(5)                                  # stored while the computation runs
        release.set()
        thread.join(20)
        self.assertEqual(results, [12])

    def test_nothing_is_computed_inside_a_transaction(self):
        class Writing:
            in_transaction = True
        total = api.CachedTotal(lambda db: self.fail('computed under the write lock'))
        self.assertEqual(total.get(Writing()), 0)


class TestMailReserve(Base):
    def setUp(self):
        super().setUp()
        cheap = mock.patch.object(api, 'CAPTCHA_MAX', 500)   # the proof of work is not the subject here
        cheap.start()
        self.addCleanup(cheap.stop)
        self.sent = 0

    def signup(self, net):
        self.sent += 1
        n = self.sent
        return self.register(f'Person Number{n}', f'p@domain{n}.test', **{'X-Real-IP': f'198.19.{net}.1'})[0]

    def test_ten_full_networks_leave_room_for_a_new_one_and_the_total_cap_holds(self):
        for net in range(10):
            for _ in range(15):
                self.assertIn(self.signup(net), (200, 503))
        self.assertEqual(len(self.mails), 109)   # 100 shared, then three per network
        self.assertEqual(self.signup(100), 200)
        self.assertEqual(len(self.mails), 110)
        for net in range(101, 115):
            for _ in range(3):
                self.signup(net)
        self.assertEqual(len(self.mails), 150)
        self.assertEqual(self.signup(200), 503)

    def test_reserve_applies_to_reset_the_same_for_known_and_unknown(self):
        self.account_with_mail('alex', 'alex@domain.test', anzeige='Alex Muster')
        self.account_with_mail('bert', 'bert@domain.test', anzeige='Bert Muster')
        heavy, fresh = {'X-Real-IP': '198.18.1.1'}, {'X-Real-IP': '198.18.2.1'}
        with mock.patch.object(api, 'MAIL_GLOBAL_RESET_MAX', 6):
            self.assertEqual([self.forgot(who, **heavy)[0] for who in ('alex', 'bert', 'alex', 'bert')], [200] * 4)
            self.assertEqual(self.forgot('alex', **heavy)[0], 503)
            self.assertEqual(self.forgot('nobody', **heavy)[0], 503)   # no hint whether the account exists
            self.assertEqual(self.forgot('alex', **fresh)[0], 200)

    def test_one_warning_when_only_the_reserve_is_left(self):
        self.account_with_mail('alex', 'alex@domain.test', anzeige='Alex Muster')
        self.account_with_mail('bert', 'bert@domain.test', anzeige='Bert Muster')
        heavy, buffer = {'X-Real-IP': '198.18.1.1'}, io.StringIO()
        with mock.patch.object(api, 'MAIL_GLOBAL_RESET_MAX', 6), mock.patch.object(sys, 'stderr', buffer):
            answers = [self.forgot(who, **heavy)[0] for who in ('alex', 'bert', 'alex', 'bert', 'alex', 'bert')]
        self.assertEqual(answers, [200] * 4 + [503] * 2)
        lines = [line for line in buffer.getvalue().splitlines() if line.startswith('WARNUNG reset-')]
        self.assertEqual(len(lines), 1, lines)
        self.assertIn('reset-reserve erreicht', lines[0])


class TestExhaustedCodeData(Base):
    def test_a_used_up_code_takes_no_new_password(self):
        self.assertEqual(self.register('Anna Beispiel', 'anna@domain.test')[0], 200)
        data = {'name': 'Anna Beispiel', 'passwort_hash': 'first'}
        db = self.app.db()
        try:
            db.execute('UPDATE mailcodes SET daten=?, versuche=19', ('{"name": "Anna Beispiel", "passwort_hash": "first"}',))
            self.app.replace_data(db, 'registrierung', 'anna@domain.test', dict(data, passwort_hash='second'))
            self.assertIn('second', db.execute('SELECT daten FROM mailcodes').fetchone()[0])
            db.execute('UPDATE mailcodes SET versuche=20')
            self.app.replace_data(db, 'registrierung', 'anna@domain.test', dict(data, passwort_hash='third'))
            self.assertIn('second', db.execute('SELECT daten FROM mailcodes').fetchone()[0])
        finally:
            db.close()


class TestLoginFlood(Base):
    attempts = 0

    def login(self, address, name=None, password=None):
        self.attempts += 1
        name = name or f'nobody{self.attempts}'   # a new name each time: the locks per account are not the subject here
        body = {'name': name, 'passwort': password or f'wrong-{self.attempts}'}
        return self.req('POST', '/api/login', body, kopf={'X-Real-IP': address})[0]

    def crowd(self, network='198.18.1'):
        """Sixty failed attempts from two addresses of one network."""
        self.assertEqual([self.login(f'{network}.{1 + i % 2}') for i in range(60)], [401] * 60)

    @contextlib.contextmanager
    def slot_without_login_taken(self):
        with mock.patch.object(api, 'SCRYPT_WAIT', 0.05):
            self.assertTrue(api._SCRYPT_SLOTS_NO_LOGIN.acquire(timeout=5))
            try:
                yield
            finally:
                api._SCRYPT_SLOTS_NO_LOGIN.release()

    def test_a_neighbour_with_the_right_password_gets_in_after_two_addresses_failed_sixty_times(self):
        self.konto('alex', pw='right-password')
        self.crowd()
        self.assertEqual(self.login('198.18.1.3', 'alex', 'right-password'), 200)
        self.assertEqual(self.login('198.18.1.3'), 401)

    def test_sixty_two_correct_logins_from_one_network_all_pass(self):
        self.konto('alex', pw='right-password')
        self.assertEqual([self.login(f'198.18.1.{1 + i % 3}', 'alex', 'right-password') for i in range(62)], [200] * 62)

    def test_crowded_network_computes_only_with_the_slot_without_sign_in(self):
        self.konto('alex', pw='right-password')
        self.konto('bert', pw='right-password')
        self.query("INSERT INTO fehlversuche VALUES('bert', '198.18.1.9', 0, ?, 1)", api.jetzt() + 600_000)
        self.crowd()
        with self.slot_without_login_taken():
            self.assertEqual(self.login('198.18.1.3', 'alex', 'right-password'), 429)   # a known account
            self.assertEqual(self.login('198.18.1.3'), 429)                             # an unknown name
            self.assertEqual(self.login('198.18.1.9', 'bert', 'right-password'), 429)   # a locked pair: dummy check
            self.assertEqual(self.login('198.18.2.1', 'alex', 'right-password'), 200)   # another network keeps its slot
            self.assertEqual(self.login('198.18.2.9', 'bert', 'right-password'), 200)
        self.assertEqual(self.login('198.18.1.3', 'alex', 'right-password'), 200)

    def test_crowded_network_checks_a_fully_counted_account_without_a_login_slot(self):
        self.konto('alex', pw='right-password')
        self.crowd()
        with mock.patch.object(api, 'ACCOUNT_FAIL_MAX', 0), self.slot_without_login_taken(), \
                mock.patch.object(api, 'check_password', wraps=api.check_password) as check:
            self.assertEqual(self.login('198.18.1.3', 'alex', 'right-password'), 429)
        self.assertEqual([c.kwargs for c in check.call_args_list], [{'without_login': True}])

    def test_crowded_network_answers_a_locked_pair_without_a_login_slot(self):
        self.konto('bert', pw='right-password')
        self.query("INSERT INTO fehlversuche VALUES('bert', '198.18.1.9', 0, ?, 1)", api.jetzt() + 600_000)
        self.crowd()
        with mock.patch.object(api, 'check_password', wraps=api.check_password) as check:
            self.assertEqual(self.login('198.18.1.9', 'bert', 'right-password'), 429)
        self.assertEqual([c.kwargs for c in check.call_args_list], [{'without_login': True}])

    def test_crowded_network_rechecks_a_renewed_hash_without_a_login_slot(self):
        self.konto('alex', pw='right-password')
        with mock.patch.dict(api.SCRYPT, n=2 ** 3):
            self.query('UPDATE konten SET passwort_hash=?', api.hash_password('right-password'))
        renewed_meanwhile = api.hash_password('right-password')
        self.crowd()
        check = api.Handler.password_with_lock

        def then_renew(handler, *call):
            result = check(handler, *call)
            self.query('UPDATE konten SET passwort_hash=?', renewed_meanwhile)
            return result
        with mock.patch.object(api.Handler, 'password_with_lock', then_renew), \
                mock.patch.object(api, 'check_password', wraps=api.check_password) as verify:
            self.assertEqual(self.login('198.18.1.3', 'alex', 'right-password'), 200)
        self.assertEqual({c.kwargs['without_login'] for c in verify.call_args_list}, {True})
        self.assertEqual(len(verify.call_args_list), 2)

    def test_an_account_deleted_during_the_password_check_is_answered_401(self):
        self.konto('alex', pw='right-password')
        with mock.patch.dict(api.SCRYPT, n=2 ** 3):
            self.query('UPDATE konten SET passwort_hash=?', api.hash_password('right-password'))
        check = api.Handler.password_with_lock

        def then_delete(handler, *call):
            result = check(handler, *call)
            self.query('DELETE FROM konten WHERE name=?', 'alex')
            return result
        with mock.patch.object(api.Handler, 'password_with_lock', then_delete):
            self.assertEqual(self.login('198.18.1.3', 'alex', 'right-password'), 401)

    def test_crowded_network_renews_an_outdated_hash_without_a_login_slot(self):
        self.konto('alex', pw='right-password')
        with mock.patch.dict(api.SCRYPT, n=2 ** 3):
            self.query('UPDATE konten SET passwort_hash=?', api.hash_password('right-password'))
        self.crowd()
        with mock.patch.object(api, 'hash_password', wraps=api.hash_password) as renew:
            self.assertEqual(self.login('198.18.1.3', 'alex', 'right-password'), 200)
        self.assertEqual(renew.call_args.kwargs, {'without_login': True})

    def test_a_flood_of_one_network_leaves_a_slot_for_another(self):
        self.konto('alex', pw='right-password')
        self.crowd()
        entered, release, scrypt = [], threading.Event(), api.hashlib.scrypt

        def slow_for_the_flood(password, **kw):
            if password == b'flood':
                entered.append(password)
                release.wait(20)
            return scrypt(password, **kw)
        statuses = []
        with mock.patch.object(api.hashlib, 'scrypt', slow_for_the_flood), mock.patch.object(api, 'SCRYPT_WAIT', 0.3):
            flood = [threading.Thread(target=lambda: statuses.append(self.login('198.18.1.3', password='flood'))) for _ in range(6)]
            for t in flood:
                t.start()
            deadline = time.monotonic() + 20
            while len(statuses) < 5 and time.monotonic() < deadline:
                release.wait(0.02)
            try:
                self.assertEqual(self.login('198.18.2.1', 'alex', 'right-password'), 200)
                self.assertEqual(len(entered), 1)
            finally:
                release.set()
                for t in flood:
                    t.join(30)
        self.assertEqual(sorted(statuses), [401, 429, 429, 429, 429, 429])

    def test_one_warning_per_network_and_window_names_the_network_only_as_a_hash(self):
        buffer = io.StringIO()
        with mock.patch.object(sys, 'stderr', buffer):
            for i in range(60):
                self.login(f'198.18.1.{1 + i % 2}')
            self.assertNotIn('gedrosselt', buffer.getvalue())
            for network in ('198.18.1', '198.18.2'):
                if network == '198.18.2':
                    self.crowd(network)
                self.login(f'{network}.3')
                self.login(f'{network}.3')
        lines = [line for line in buffer.getvalue().splitlines() if 'gedrosselt' in line]
        self.assertEqual(len(lines), 2, lines)
        for line in lines:
            self.assertRegex(line, r'^WARNUNG anmeldung gedrosselt gruppe=[0-9a-f]+: mehr als 60 Anmeldeversuche in 15 Minuten$')
        self.assertNotIn('198.18.', buffer.getvalue())

    def test_one_address_cannot_use_up_the_limit_of_its_network(self):
        self.assertEqual([self.login('198.18.1.1') for _ in range(70)], [401] * 30 + [429] * 40)
        self.assertEqual([self.login(f'198.18.1.{i}') for i in range(2, 32)], [401] * 30)

    def test_thirty_people_behind_one_address_log_in(self):
        self.konto('alex', pw='right-password')
        self.assertEqual([self.login('198.18.1.1', 'alex', 'right-password') for _ in range(30)], [200] * 30)

    def test_full_table_drops_the_oldest_row_but_never_a_running_lock(self):
        now = api.jetzt()
        self.query("INSERT INTO fehlversuche VALUES('locked', 'x', 0, ?, 1)", now + 600_000)
        self.query("""INSERT INTO fehlversuche WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<19999)
                      SELECT 'name' || i, 'x', 1, 0, i+1 FROM n""")
        self.assertEqual(self.login('198.18.1.1', 'fresh'), 401)
        names = {r['name'] for r in self.query('SELECT name FROM fehlversuche')}
        self.assertEqual(len(names), 20000)
        self.assertEqual(('locked' in names, 'name1' in names, 'name2' in names, 'fresh' in names), (True, False, True, True))


class TestResetEndsTheAccountLock(Base):
    OLD, NEW = 'old-password-1', 'new-password-2'

    def login(self, name, password, net):
        return self.req('POST', '/api/login', {'name': name, 'passwort': password}, kopf={'X-Real-IP': f'198.19.{net}.1'})[0]

    def setUp(self):
        super().setUp()
        for name in ('alex', 'bert'):
            self.account_with_mail(name, f'{name}@domain.test', pw=self.OLD, anzeige=f'{name.title()} Muster')
        for name, first_net in (('alex', 0), ('bert', 20)):
            for attempt in range(50):
                self.assertEqual(self.login(name, 'wrong-password', first_net + attempt // 5), 401)
            self.assertEqual(self.login(name, self.OLD, 99), 429)
        self.assertEqual(self.forgot('alex')[0], 200)

    def reset(self, code):
        return self.req('POST', '/api/passwort-neu', {'mail': 'alex@domain.test', 'code': code, 'passwort': self.NEW})[0]

    def test_reset_clears_the_lock_of_this_account_only(self):
        self.assertEqual(self.reset(self.last_code()), 200)
        self.assertEqual(self.login('alex', self.NEW, 99), 200)
        self.assertEqual(self.login('bert', self.OLD, 99), 429)

    def test_wrong_code_clears_nothing(self):
        code = self.last_code()
        self.assertEqual(self.reset(('1' if code[0] != '1' else '2') + code[1:]), 400)
        self.assertEqual(self.login('alex', self.OLD, 99), 429)


class TestChangeDuringPasswordCheck(Base):
    """Something changes the account after the password was checked and before the session is created."""

    def setUp(self):
        super().setUp()
        self.tok = self.konto('alex', pw='old-password-1')

    @contextlib.contextmanager
    def change_after_check(self, sql, *args):
        check = api.Handler.password_with_lock

        def then_change(handler, *call):
            result = check(handler, *call)
            self.query(sql, *args)
            return result
        with mock.patch.object(api.Handler, 'password_with_lock', then_change):
            yield

    def login(self):
        return self.req('POST', '/api/login', {'name': 'alex', 'passwort': 'old-password-1'})[0]

    def sessions(self):
        return self.query('SELECT COUNT(*) FROM sitzungen')[0][0]

    def stored_hash(self):
        return self.query("SELECT passwort_hash FROM konten WHERE name='alex'")[0][0]

    def test_new_password_or_deactivation_gives_no_session(self):
        for sql in ("UPDATE konten SET passwort_hash='changed'", 'UPDATE konten SET aktiv=0'):
            with self.subTest(sql=sql):
                before, stored = self.sessions(), self.stored_hash()
                with self.change_after_check(sql):
                    self.assertEqual(self.login(), 401)
                self.assertEqual(self.sessions(), before)
                self.query('UPDATE konten SET passwort_hash=?, aktiv=1', stored)

    def test_outdated_hash_is_not_written_over_a_new_password(self):
        with mock.patch.dict(api.SCRYPT, n=2 ** 3):
            self.query('UPDATE konten SET passwort_hash=?', api.hash_password('old-password-1'))
        with self.change_after_check("UPDATE konten SET passwort_hash='changed'"):
            self.assertEqual(self.login(), 401)
        self.assertEqual(self.stored_hash(), 'changed')

    def test_outdated_hash_is_renewed_when_nothing_changed(self):
        with mock.patch.dict(api.SCRYPT, n=2 ** 3):
            old = api.hash_password('old-password-1')
        self.query('UPDATE konten SET passwort_hash=?', old)
        self.assertEqual(self.login(), 200)
        self.assertNotEqual(self.stored_hash(), old)

    def outdated_hash(self):
        with mock.patch.dict(api.SCRYPT, n=2 ** 3):
            self.query('UPDATE konten SET passwort_hash=?', api.hash_password('old-password-1'))

    def test_a_parallel_sign_in_that_renewed_the_hash_first_is_no_reason_to_refuse(self):
        self.outdated_hash()
        renewed = api.hash_password('old-password-1')
        with self.change_after_check('UPDATE konten SET passwort_hash=?', renewed):
            self.assertEqual(self.login(), 200)
        self.assertEqual(self.stored_hash(), renewed)

    def test_two_sign_ins_at_once_with_an_outdated_hash_both_succeed(self):
        self.outdated_hash()
        both, check = threading.Barrier(2, timeout=20), api.Handler.password_with_lock

        def together(handler, *call):
            result = check(handler, *call)
            both.wait()
            return result
        statuses = []
        with mock.patch.object(api.Handler, 'password_with_lock', together):
            threads = [threading.Thread(target=lambda: statuses.append(self.login())) for _ in range(2)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(30)
        self.assertEqual(statuses, [200, 200])

    def test_reset_during_the_sign_in_with_an_outdated_hash_stays_refused(self):
        for sql in ('UPDATE konten SET passwort_hash=?', 'UPDATE konten SET passwort_hash=?, aktiv=0'):
            with self.subTest(sql=sql):
                self.outdated_hash()
                password = 'old-password-1' if 'aktiv' in sql else 'new-password-2'
                before = self.sessions()
                with self.change_after_check(sql, api.hash_password(password)):
                    self.assertEqual(self.login(), 401)
                self.assertEqual(self.sessions(), before)

    def test_no_other_writer_gets_between_the_repeated_check_and_the_session(self):
        still_current, blocked = api.Handler.still_current, []

        def then_try_to_write(db, *call):
            result = still_current(db, *call)
            other = sqlite3.connect(self.db, timeout=0, isolation_level=None)
            try:
                other.execute('BEGIN IMMEDIATE')
                other.execute('ROLLBACK')
                blocked.append(False)
            except sqlite3.OperationalError:
                blocked.append(True)
            finally:
                other.close()
            return result
        with mock.patch.object(api.Handler, 'still_current', staticmethod(then_try_to_write)):
            self.assertEqual(self.login(), 200)
            self.assertEqual(blocked, [True])
            self.outdated_hash()
            del blocked[:]
            with self.change_after_check('UPDATE konten SET passwort_hash=?', api.hash_password('old-password-1')):
                self.assertEqual(self.login(), 200)
        self.assertEqual(blocked, [True, True])

    def test_reactivation_needs_a_still_locked_account_within_the_grace_period(self):
        for sql in ('UPDATE konten SET aktiv=1', 'UPDATE konten SET loeschen_ab=1'):
            with self.subTest(sql=sql):
                self.query('UPDATE konten SET aktiv=0, loeschen_ab=?', api.jetzt() + DAY_MS)
                before = self.sessions()
                with self.change_after_check(sql):
                    self.assertEqual(self.login(), 401)
                self.assertEqual(self.sessions(), before)
                self.assertIsNotNone(self.query('SELECT loeschen_ab FROM konten')[0][0])

    def test_pending_deletion_stays_when_the_password_changed(self):
        self.query('UPDATE konten SET aktiv=0, loeschen_ab=?', api.jetzt() + DAY_MS)
        with self.change_after_check("UPDATE konten SET passwort_hash='changed'"):
            self.assertEqual(self.login(), 401)
        self.assertEqual(self.query('SELECT aktiv FROM konten')[0][0], 0)

    def test_password_change_writes_nothing_after_a_reset_or_deactivation(self):
        stored = self.stored_hash()
        for sql, left in (("UPDATE konten SET passwort_hash='changed'", 'changed'), ('UPDATE konten SET aktiv=0', stored)):
            with self.subTest(sql=sql):
                self.query('UPDATE konten SET passwort_hash=?, aktiv=1', stored)
                tok = self.token_aus(self.req('POST', '/api/login', {'name': 'alex', 'passwort': 'old-password-1'})[2])
                with self.change_after_check(sql):
                    st = self.req('PUT', '/api/ich/passwort', {'alt': 'old-password-1', 'neu': 'other-password-3'}, cookie=tok)[0]
                self.assertEqual(st, 401)
                self.assertEqual(self.stored_hash(), left)


class TestRegistrationMailNamesNobody(Base):
    NAME = 'Prize Claim-Shop'

    def test_no_name_in_text_or_html_in_both_languages(self):
        for language, greeting, headers in (('de', 'Hallo,', {}), ('en', 'Hello,', {'X-Sprache': 'en'})):
            with self.subTest(language=language):
                self.assertEqual(self.register(self.NAME, f'victim@{language}.test', **headers)[0], 200)
                mail = self.mails[-1]
                for part in ('plain', 'html'):
                    body = mail.get_body(preferencelist=(part,)).get_content()
                    self.assertIn(greeting, body)
                    for word in self.NAME.split():
                        self.assertNotIn(word, body + mail['Subject'])

    def test_mail_to_the_owner_of_an_account_still_names_them(self):
        self.account_with_mail('alex', 'alex@domain.test', anzeige='Alex Muster')
        self.register('Other Person', 'alex@domain.test')
        self.assertIn('Hallo Alex Muster,', self.mails[-1].get_body(preferencelist=('plain',)).get_content())


class TestReservedNames(Base):
    ERROR = 'Dieser Name ist nicht erlaubt. Bitte einen anderen Namen wählen.'
    DISGUISED = ('OpenDarts Support', '0penDarts Team', 'Adm1n', 'R00t', 'Syst3m', '5upport', 'Moderat0r', 'ADMlN',
                 'Open_Darts', 'Admin!', 'Admin/Meier', '\u0410dmin', 'Supp\u00f6rt',
                 'Open Darts Team', 'OpenDartsTeam', 'OpenDarts24', 'Support24', 'Kundensupport', 'AdminTeam', 'Admins', 'Admin4', 'Admin42',
                 '@dmin', '4dmin', '$upport', 'Adrnin', 'Sys7em', 'Adm!n', 'Adm|n', 'Root1', 'Roots', 'Root Team',
                 'Administrator', 'Administration', 'Moderation', 'Superadmin', 'Sysadmin', 'Fan Support', 'Sup port',
                 'S-upport', '\U0001D400\U0001D403\U0001D40C\U0001D408\U0001D40D', '\U0001D412\U0001D42E\U0001D429\U0001D429\U0001D428\U0001D42B\U0001D42D')

    def setUp(self):
        super().setUp()
        self.tok = self.konto('alex', anzeige='Alex Muster')

    def put(self, **fields):
        return self.req('PUT', '/api/ich/profil', fields, cookie=self.tok)

    def test_profile_refuses_reserved_names_in_every_field(self):
        for field in ('anzeigename', 'spitzname', 'voller_name'):
            for name in self.DISGUISED:
                with self.subTest(field=field, name=name):
                    # the display name is sent unchanged, so that each of the other fields has to be refused on its own
                    st, j, _ = self.put(**{'anzeigename': 'Alex Muster', field: name})
                    self.assertEqual((st, j.get('fehler')), (400, self.ERROR))
        self.assertEqual(self.req('GET', '/api/ich/profil', cookie=self.tok)[1]['anzeigename'], 'Alex Muster')

    def test_normal_names_with_digits_are_allowed(self):
        for name in ('Tom 180', 'Alex 501', 'R2 D2', 'Lisa31', 'Robert Adminton', 'Sam O\'Neill', 'B\u00e9root',
                     'Supporter 04', 'Rooth', 'Supp Ortmann', 'Supp Orth', 'Joe Root', 'Darts Open', 'Admir Hod\u017ei\u0107', 'Systema', 'T20 King', 'Ernst Born',
                     'J\u00fcrgen Gro\u00df', '\u0141ukasz \u017b\u00f3\u0142\u0107', 'I\u015f\u0131l Y\u0131ld\u0131z', 'Nguy\u1ec5n V\u0103n', 'Jo!',
                     '\u0413\u0456\u043e\u0440\u0433\u043e\u0441', '\u0394\u03b7\u03bc\u03ae\u03c4\u03c1\u03b9\u03bf\u03c2', '\u0420\u043e\u0441\u0442'):
            with self.subTest(name=name):
                self.assertEqual(self.put(anzeigename=name, spitzname=name[:32], voller_name=name)[0], 200)

    def test_every_lookalike_is_folded_to_its_letter(self):
        letters = {'0': 'o', '1': 'i', 'l': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i', '|': 'i',
                   '\u0131': 'i', '\u0430': 'a', '\u0501': 'd', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c',
                   '\u0443': 'y', '\u0445': 'x', '\u0456': 'i', '\u0455': 's', '\u0458': 'j', '\u0442': 't', '\u043c': 'm',
                   '\u0433': 'r', '\u0578': 'n', '\u03b1': 'a', '\u03b5': 'e', '\u03b9': 'i', '\u03bf': 'o', '\u03c1': 'p',
                   '\u03c4': 't', '\u03c5': 'u', '\u03bc': 'm'}
        self.assertEqual({chr(c) for c in profil.LOOKALIKES}, set(letters))
        for character, letter in letters.items():
            with self.subTest(character=f'U+{ord(character):04X}'):
                self.assertEqual(profil._plain(character).translate(profil.LOOKALIKES), letter)

    def test_a_grandfathered_nickname_does_not_block_a_change_of_the_full_name(self):
        self.query("UPDATE konten SET anzeigename='Sam', spitzname='Support Sam' WHERE name='alex'")
        status, body, _ = self.put(voller_name='Sam Muster')
        self.assertEqual((status, body.get('anzeigename')), (200, 'Support Sam'))
        self.assertEqual(self.put(spitzname='Support Sam 2')[0], 400)
        self.assertEqual(self.put(anzeigename='Admin Sam')[0], 400)

    def test_a_grandfathered_full_name_may_become_the_display_name(self):
        self.query("UPDATE konten SET anzeigename='Sam', voller_name='Support Sam', spitzname='Sammy' WHERE name='alex'")
        self.assertEqual(self.put(spitzname='')[1].get('anzeigename'), 'Support Sam')
        self.assertEqual(self.put(voller_name='Support Sam 2')[0], 400)

    def test_a_name_saved_before_stays_until_it_is_changed(self):
        self.query("UPDATE konten SET anzeigename='Support Sam', spitzname='Support Sam' WHERE name='alex'")
        self.assertEqual(self.put(anzeigename='Support Sam', voller_name='Sam Muster')[0], 200)
        self.assertEqual(self.put(voller_name='Sam Beispiel')[0], 200)   # the display name derives from the kept nickname
        self.assertEqual(self.put(anzeigename='Support Sam 2')[0], 400)

    def test_an_explicit_display_name_is_checked_although_it_was_stored_as_another_field(self):
        self.query("UPDATE konten SET anzeigename='Sam', spitzname='Support Sam' WHERE name='alex'")
        self.assertEqual(self.put(anzeigename='Support Sam')[0], 400)
        self.assertEqual(self.put(spitzname='')[1].get('anzeigename'), 'Sam')

    def test_registration_refuses_lookalikes_and_allows_digits_in_names(self):
        st, j, _ = self.register('0penDarts Team', 'x@domain.test')
        self.assertEqual((st, j['fehler']), (400, self.ERROR))
        self.assertEqual(self.register('Tom 180', 'y@domain.test')[0], 200)


class TestResetWritesTheSameWithAndWithoutACode(Base):
    ADDRESS = 'alex@domain.test'

    def setUp(self):
        super().setUp()
        self.account_with_mail('alex', self.ADDRESS, anzeige='Alex Muster')
        self.networks = 0
        self.keep = self.app.db()   # an open connection keeps the write-ahead log from being removed
        self.addCleanup(self.keep.close)
        self.keep.execute('SELECT COUNT(*) FROM meta').fetchone()

    def written(self, mail):
        """Bytes one wrong code puts into the emptied write-ahead log."""
        self.assertEqual(self.keep.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone()[0], 0)
        self.networks += 1
        status = self.req('POST', '/api/passwort-neu', {'mail': mail, 'code': self.wrong, 'passwort': 'new-password-2'},
                          kopf={'X-Real-IP': f'198.19.{self.networks}.1'})[0]   # the limit per network is not the subject here
        self.assertEqual(status, 400)
        return os.path.getsize(self.db + '-wal')

    def test_no_code_an_open_code_and_a_used_up_code_write_alike(self):
        self.assertEqual(self.forgot('alex')[0], 200)
        code = self.last_code()
        self.wrong = ('1' if code[0] != '1' else '2') + code[1:]
        self.written('first@domain.test')   # the very first stand-in write also creates its row
        with_code = [self.written(self.ADDRESS) for _ in range(3)]
        without = [self.written('nobody@domain.test') for _ in range(3)]
        self.query('UPDATE mailcodes SET versuche=20')
        used_up = [self.written(self.ADDRESS) for _ in range(3)]
        self.assertGreater(min(with_code), 0)
        self.assertEqual((without, used_up), (with_code, with_code))


class TestWrongCodesPerNetwork(Base):
    ADDRESS = 'alex@domain.test'

    def setUp(self):
        super().setUp()
        self.account_with_mail('alex', self.ADDRESS, anzeige='Alex Muster')
        self.assertEqual(self.forgot('alex')[0], 200)
        self.code = self.last_code()
        self.wrong = ('1' if self.code[0] != '1' else '2') + self.code[1:]

    def reset(self, code, net):
        return self.req('POST', '/api/passwort-neu', {'mail': self.ADDRESS, 'code': code, 'passwort': 'new-password-2'},
                        kopf={'X-Real-IP': f'198.19.{net}.1'})[0]

    def stored_failures(self):
        return self.query('SELECT versuche FROM mailcodes')[0][0]

    def test_five_wrong_codes_of_a_stranger_leave_the_owner_able_to_reset(self):
        self.assertEqual([self.reset(self.wrong, 1) for _ in range(5)], [400] * 5)
        self.assertEqual(self.reset(self.code, 1), 429)   # this network is refused even with the right code, and told why
        self.assertEqual(self.stored_failures(), 5)        # and its further attempts do not add to the total
        self.assertEqual(self.reset(self.code, 2), 200)

    def test_owner_gets_a_new_code_after_a_strangers_five_attempts(self):
        for _ in range(5):
            self.reset(self.wrong, 1)
        self.old_code('passwort')
        sent = len(self.mails)
        self.assertEqual(self.forgot('alex')[0], 200)
        self.assertEqual(len(self.mails), sent + 1)

    def test_twenty_wrong_codes_end_the_code_for_every_network(self):
        for net in range(4):
            self.assertEqual([self.reset(self.wrong, net) for _ in range(5)], [400] * 5)
        self.assertEqual(self.reset(self.code, 50), 400)
        self.old_code('passwort')
        sent = len(self.mails)
        self.assertEqual(self.forgot('alex')[0], 200)
        self.assertEqual(len(self.mails), sent)

    def attempt(self, mail, code, **headers):
        return self.req('POST', '/api/passwort-neu', {'mail': mail, 'code': code, 'passwort': 'new-password-2'},
                        kopf={'X-Real-IP': '198.19.1.1', **headers})

    def test_the_refusal_says_to_wait_in_both_languages(self):
        for _ in range(5):
            self.reset(self.wrong, 1)
        for headers, text in (({}, 'Zu viele falsche Codes. Bitte in 15 Minuten erneut versuchen.'),
                              ({'X-Sprache': 'en'}, 'Too many wrong codes. Please try again in 15 minutes.')):
            status, body, _ = self.attempt(self.ADDRESS, self.code, **headers)
            self.assertEqual((status, body['fehler']), (429, text))

    def test_a_throttled_network_is_answered_without_waiting_for_the_database(self):
        for _ in range(5):
            self.reset(self.wrong, 1)
        writer = sqlite3.connect(self.db, isolation_level=None)
        writer.execute('BEGIN IMMEDIATE')   # without the early check the request waits for this lock and fails
        try:
            self.assertEqual(self.reset(self.wrong, 1), 429)
        finally:
            writer.execute('ROLLBACK')
            writer.close()

    def test_retry_after_is_a_quarter_of_an_hour(self):
        for _ in range(5):
            self.reset(self.wrong, 1)
        connection_headers = []
        send_header = api.Handler.send_header

        def record(handler, name, value):
            connection_headers.append((name, value))
            send_header(handler, name, value)
        with mock.patch.object(api.Handler, 'send_header', record):
            self.reset(self.code, 1)
        self.assertIn(('Retry-After', '900'), connection_headers)

    def test_known_unknown_expired_and_used_up_addresses_answer_alike(self):
        expected = [400] * 5 + [429] * 2
        sequence = lambda mail: [self.attempt(mail, self.wrong)[0] for _ in range(7)]
        self.assertEqual(sequence(self.ADDRESS), expected)
        self.assertEqual(sequence('nobody@domain.test'), expected)
        self.app.limits_code.data.clear()
        self.query('UPDATE mailcodes SET versuche=20')
        self.assertEqual(sequence(self.ADDRESS), expected)
        self.app.limits_code.data.clear()
        self.query('UPDATE mailcodes SET versuche=0, laeuft_ab=1')
        self.assertEqual(sequence(self.ADDRESS), expected)

    def test_wrong_inputs_without_a_code_count_only_for_that_address(self):
        for _ in range(7):
            self.attempt('nobody@domain.test', self.wrong)
        self.assertEqual(self.reset(self.code, 1), 200)

    def test_wrong_codes_for_one_address_do_not_stop_a_neighbour(self):
        self.account_with_mail('bert', 'bert@domain.test', anzeige='Bert Muster')
        self.assertEqual(self.forgot('bert')[0], 200)
        code = self.last_code()
        for _ in range(6):
            self.reset(self.wrong, 1)
        self.assertEqual(self.attempt('bert@domain.test', code)[0], 200)

    def test_wrong_reset_codes_do_not_stop_a_registration(self):
        for _ in range(6):
            self.attempt('new@domain.test', self.wrong)
        self.assertEqual(self.register('New Person', 'new@domain.test', **{'X-Real-IP': '198.19.1.1'})[0], 200)
        body = {'mail': 'new@domain.test', 'code': self.last_code(), 'name': 'New Person', 'passwort': 'test-passwort-1'}
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', body, kopf={'X-Real-IP': '198.19.1.1'})[0], 200)

    def test_parallel_wrong_codes_count_no_further_than_five(self):
        passed, full = [], self.app.limits_code.full

        def seen(*args):
            result = full(*args)
            passed.append(result)
            return result
        lock = sqlite3.connect(self.db, isolation_level=None)
        statuses = []
        try:
            lock.execute('BEGIN IMMEDIATE')
            with mock.patch.object(self.app.limits_code, 'full', seen):
                threads = [threading.Thread(target=lambda: statuses.append(self.reset(self.wrong, 1))) for _ in range(8)]
                for t in threads:
                    t.start()
                deadline = time.monotonic() + 8
                while len(passed) < 8 and time.monotonic() < deadline:
                    time.sleep(0.02)
                lock.execute('ROLLBACK')
                for t in threads:
                    t.join(30)
        finally:
            lock.close()
        self.assertEqual(sorted(statuses), [400] * 5 + [429] * 3)
        self.assertEqual(self.stored_failures(), 5)

    def test_reset_does_not_take_the_slot_kept_for_sign_in(self):
        with mock.patch.object(api, 'SCRYPT_WAIT', 0.05):
            self.assertTrue(api._SCRYPT_SLOTS_NO_LOGIN.acquire(timeout=5))
            try:
                self.assertEqual(self.reset(self.code, 2), 429)
            finally:
                api._SCRYPT_SLOTS_NO_LOGIN.release()
        self.assertEqual(self.reset(self.code, 2), 200)   # the refused attempt has not used the code up

    def test_nineteen_wrong_codes_still_leave_the_code_valid(self):
        for attempt in range(19):
            self.reset(self.wrong, attempt // 5)
        self.assertEqual(self.reset(self.code, 50), 200)


class TestHourlyRunForgetsExpired(Base):
    def test_expired_codes_and_sessions_go_and_valid_ones_stay(self):
        self.konto('alex')
        self.register('Stale Person', 'stale@domain.test')
        self.register('Fresh Person', 'fresh@domain.test')
        now = api.jetzt()
        self.query("UPDATE mailcodes SET laeuft_ab=? WHERE mail='stale@domain.test'", now - 1000)
        self.query("INSERT INTO sitzungen(token_hash, konto, erstellt, laeuft_ab, zuletzt, art) VALUES('stale', 'alex', 1, ?, 1, 'login')", now - 1000)
        stop = threading.Event()
        stop.set()   # one round, then the loop ends
        api.purge_loop(self.app, stop, 60)
        self.assertEqual([r['mail'] for r in self.query('SELECT mail FROM mailcodes')], ['fresh@domain.test'])
        hashes = [r['token_hash'] for r in self.query('SELECT token_hash FROM sitzungen')]
        self.assertEqual(len(hashes), 1)
        self.assertNotIn('stale', hashes)


class TestLogWithoutNamesAndAddresses(Basis):
    """Every log line that concerns an account carries its hash, and no line carries the address of a visitor."""

    def call(self, method, path, body=None, cookie=None, status=200):
        st, j, sc = self.req(method, path, body, cookie=cookie, kopf={'X-Real-IP': '198.18.7.7'})
        self.assertEqual(st, status, (path, j))
        return j, sc

    def flows(self, alex, bert):
        # pairing
        code = self.call('POST', '/api/ich/koppelcode', cookie=alex)[0]['code']
        self.call('POST', '/api/koppeln', {'code': code})
        self.call('POST', '/api/koppeln', {'code': '000000000' if code != '000000000' else '111111111'}, status=401)
        # guest
        code = self.call('POST', '/api/gast/code', cookie=alex)[0]['code']
        self.call('POST', '/api/gast/annehmen', {'code': code}, cookie=bert)
        self.call('POST', '/api/gast/annehmen', {'code': code}, cookie=bert, status=401)
        # friend invitation and the routes that carry a name
        token = self.call('POST', '/api/freund-einladung', cookie=alex)[0]['token']
        self.call('POST', '/api/freund-einladung/annehmen', {'token': token}, cookie=bert)
        self.call('POST', '/api/freund-einladung/annehmen', {'token': 'x' * 43}, cookie=bert, status=404)
        self.call('DELETE', '/api/freund-einladung', cookie=alex)
        self.call('GET', '/api/konten/albertine', cookie=alex)
        self.call('GET', '/api/abzeichen/albertine', cookie=alex)
        self.call('GET', '/api/bild/albertine', cookie=alex, status=404)
        self.call('DELETE', '/api/freunde/albertine', cookie=alex)
        # training data consent
        yes = {'an': True, 'fassung': api.trainingsdaten.TD_VERSION, 'age_confirmed': True}
        self.call('PUT', '/api/ich/trainingsdaten', yes, cookie=alex)
        self.call('PUT', '/api/ich/trainingsdaten', {'an': False}, cookie=alex)
        self.call('DELETE', '/api/ich/trainingsdaten', cookie=alex)
        # taking a game out of the own statistics
        now = api.jetzt()   # the guest approval from above applies to a game that starts now
        game = self.game([{'name': 'A', 'konto': 'albertine'}, {'name': 'B', 'konto': 'berthold'}], start=now, ende=now + 1000)
        self.call('POST', '/api/spiele', game, cookie=alex, status=201)
        self.call('DELETE', f'/api/spiele/{game["id"]}/teilnahme', cookie=bert, status=204)
        self.call('DELETE', '/api/gast/freigaben/albertine', None, bert, 204)

    def raw_request(self, line):
        buffer = io.StringIO()
        with mock.patch.object(sys, 'stderr', buffer):
            with socket.create_connection(('127.0.0.1', self.port), timeout=10) as connection:
                connection.sendall(line + b'\r\nHost: x\r\n\r\n')
                while connection.recv(4096):
                    pass
            deadline = time.monotonic() + 10
            while not buffer.getvalue().endswith('\n') and time.monotonic() < deadline:
                time.sleep(0.02)
        return buffer.getvalue()

    def test_a_broken_request_line_is_not_copied_into_the_log(self):
        marker = 'N0tInTheLog' * 4
        for line in (f'GET /api/einladung?token={marker} x HTTP/1.1', f'GET /api/einladung?token={marker} HTTP/9.9',
                     f'FOO{marker} /api/x y z'):
            with self.subTest(line=line[:30]):
                self.assertNotIn(marker, self.raw_request(line.encode()))
        self.assertRegex(self.raw_request(b'GET /api/ich HTTP/1.1'), r'GET /api/ich 401')

    def test_no_name_and_no_address_in_the_log(self):
        alex, bert = self.konto('albertine'), self.konto('berthold')
        buffer = io.StringIO()
        with mock.patch.object(sys, 'stderr', buffer):
            self.flows(alex, bert)
        log = buffer.getvalue()
        for needle in ('albertine', 'berthold', '198.18.'):
            self.assertNotIn(needle, log)
        for event in ('koppelcode erzeugt', 'koppeln ok', 'koppeln fehl', 'gastcode erzeugt', 'gast angenommen', 'gast fehl',
                      'freund-einladung erzeugt', 'freund-einladung angenommen', 'freund-einladung fehl', 'freund-einladung zurueckgezogen',
                      'trainingsdaten einwilligung an', 'trainingsdaten einwilligung aus', 'trainingsdaten geloescht',
                      'teilnahme entfernt'):
            self.assertIn(event, log)
        hashed = self.app.account_hash('albertine')
        self.assertIn(f'GET /api/konten/{hashed} 200', log)
        self.assertIn(f'DELETE /api/gast/freigaben/{hashed} 204', log)
        self.assertIn(f'konto={hashed}', log)

    def test_every_route_with_an_account_name_is_known_to_the_log_filter(self):
        folder = pathlib.Path(api.__file__).parent
        code = '\n'.join(file.read_text(encoding='utf-8') for file in folder.glob('*.py') if not file.name.startswith('test_'))
        routes = {route for group in NAME_GROUPS for route in re.findall(r'/([a-z-]+)/' + re.escape(group), code)}
        self.assertLessEqual({'bild', 'freigaben', 'freunde', 'konten'}, routes, 'the search no longer finds the routes')
        for route in sorted(routes):
            with self.subTest(route=route):
                self.assertNotIn('albertine', api.ACCOUNT_IN_PATH.sub('', f'/api/{route}/albertine'))


if __name__ == '__main__':
    unittest.main()
