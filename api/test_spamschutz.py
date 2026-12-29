# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for spam protection: budgets per IP group, reset budget for existing accounts, captcha difficulty
per IP group, honeypot, minimum time, display names. The images and quotas of the training data are in test_trainingsdaten.py.

  python3 -m unittest discover -s api
"""
import contextlib
import hashlib
import io
import os
import subprocess
import sys
import time
import unittest
from unittest import mock

import test_darts_api as base
from test_darts_api import api
from test_registrierung import MailBase, PW, solve


class TestIpGroup(unittest.TestCase):
    def test_ipv4_24_ipv6_48(self):
        self.assertEqual(api.ip_group('203.0.113.7'), '203.0.113.0/24')
        self.assertEqual(api.ip_group('203.0.113.200'), api.ip_group('203.0.113.7'))
        self.assertNotEqual(api.ip_group('203.0.114.7'), api.ip_group('203.0.113.7'))
        # IPv6 comes as a /64 key from ip_key; the group is the /48
        a, b = api.ip_key('2001:db8:1:2::1'), api.ip_key('2001:db8:1:ffff::9')
        self.assertEqual(api.ip_group(a), '2001:db8:1::/48')
        self.assertEqual(api.ip_group(a), api.ip_group(b))
        self.assertNotEqual(api.ip_group(a), api.ip_group(api.ip_key('2001:db8:2:2::1')))
        self.assertEqual(api.ip_group(api.ip_key('::ffff:203.0.113.7')), '203.0.113.0/24')
        self.assertEqual(api.ip_group('kein-ip'), 'kein-ip')   # never an exception


class TestGroupBudget(MailBase):
    """One source must not empty the global mail budget alone."""

    def reg(self, i, ip):
        return self.register(name=f'Neu Person{i}', mail=f'p{i}@beispiel.test', **{'X-Real-IP': ip})

    def test_constants(self):
        self.assertEqual((api.MAIL_GRUPPE_REGISTRIERUNG_MAX, api.MAIL_GRUPPE_RESET_MAX, api.MAIL_JE_KONTO_RESET_MAX), (15, 6, 10))
        self.assertLess(api.MAIL_GRUPPE_REGISTRIERUNG_MAX, api.MAIL_GLOBAL_REGISTRIERUNG_MAX)
        self.assertLess(api.MAIL_GRUPPE_RESET_MAX, api.MAIL_GLOBAL_RESET_MAX)

    def test_single_source_does_not_devalue_global_budget(self):
        with mock.patch.object(api, 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 5), mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 3):
            # Attacker: many invented addresses, each request from a different IP of the same /24
            res = [self.reg(i, f'198.51.100.{10 + i}')[0] for i in range(6)]
            self.assertEqual(res, [200, 200, 200, 429, 429, 429])
            self.assertEqual(len(self.mails), 3)
            self.assertEqual(len(self.app.limits_mail.data['mail:global:registrierung']), 3)   # the budget is not empty
            # real users from other networks get through
            self.assertEqual(self.reg(20, '192.0.2.5')[0], 200)
            self.assertEqual(len(self.mails), 4)
            self.assertEqual(len(self.app.limits_mail.data['mail:global:registrierung']), 4)

    def test_other_group_stays_free_and_ipv6_48_counts_together(self):
        with mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 2):
            self.assertEqual(self.reg(1, '2001:db8:aaaa:1::1')[0], 200)
            self.assertEqual(self.reg(2, '2001:db8:aaaa:2::1')[0], 200)   # other /64, same /48
            self.assertEqual(self.reg(3, '2001:db8:aaaa:3::1')[0], 429)
            self.assertEqual(self.reg(4, '2001:db8:bbbb:1::1')[0], 200)   # other /48

    def test_response_on_group_limit_is_same_for_all(self):
        # No enumeration: known, unknown and taken addresses get the same answer at the group limit
        self.account_with_mail('lena', 'lena@beispiel.test')
        with mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 1):
            self.assertEqual(self.reg(1, '198.51.100.1')[0], 200)
            a = self.register(name='Neu Zwei', mail='lena@beispiel.test', **{'X-Real-IP': '198.51.100.2'})
            b = self.register(name='Neu Drei', mail='frei@beispiel.test', **{'X-Real-IP': '198.51.100.3'})
        self.assertEqual(a[:2], b[:2])
        self.assertEqual(a[0], 429)

    def test_reset_group_counts_known_and_unknown_the_same(self):
        self.account_with_mail()
        with mock.patch.object(api, 'MAIL_GRUPPE_RESET_MAX', 3):
            ip = lambda n: {'X-Real-IP': f'198.51.100.{n}'}
            res = [self.forgot(k, **ip(i + 1)) for i, k in enumerate(('nobody', 'lena', 'noch.einer', 'lena', 'x@beispiel.test'))]
        self.assertEqual([r[0] for r in res], [200, 200, 200, 429, 429])
        self.assertEqual(len(self.mails), 1)   # second request for the known account got through before the group limit, the fourth did not
        self.assertEqual(res[3][:2], res[4][:2])   # known and unknown identifier: same answer
        self.assertEqual(len(self.app.limits_mail.data['mail:global:reset']), 1)   # the SMTP cap counts only sent mails (once for the known account)

    def test_reset_has_no_global_spam_budget_any_more(self):
        # Many networks empty nothing that would block the reset of other accounts
        self.account_with_mail('lena', 'lena@beispiel.test')
        self.account_with_mail('anna', 'anna@beispiel.test', anzeige='Anna Muster')
        self.assertFalse(hasattr(api, 'MAIL_GLOBAL_RESET_KONTO_MAX'))
        for i in range(60):   # 60 networks each ask 6 times for invented identifiers: far above the old limit of 40
            for j in range(api.MAIL_GRUPPE_RESET_MAX):
                self.assertEqual(self.forgot(f'gibt.es.nicht{i}.{j}', **{'X-Real-IP': f'2001:db8:{i}::1'})[:2], (200, {'ok': True}))
        self.assertNotIn('mail:global:reset', self.app.limits_mail.data)   # unknown identifiers count against no global budget
        self.assertEqual(self.forgot('anna', **{'X-Real-IP': '192.0.2.1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)   # and the real reset mail goes out

    def test_many_networks_do_not_lock_an_accounts_reset_for_its_owner(self):
        # Per (account, network) 3 mails, plus a higher account cap; a stranger from another network does not use up the owner's counter
        self.account_with_mail('lena', 'lena@beispiel.test')
        foreign = {'X-Real-IP': '203.0.113.5'}
        for _ in range(5):
            self.assertEqual(self.forgot('lena', **foreign)[0], 200)
        self.assertEqual(len(self.mails), 1)   # 60-s rule: only the first mail; the counter (account, foreign network) is now full
        self.old_code('passwort')
        self.assertEqual(self.forgot('lena', **{'X-Real-IP': '198.51.100.7'})[0], 200)   # the owner from their network
        self.assertEqual(len(self.mails), 2)
        self.assertEqual(len(self.app.limits_input.data['mk:lena:198.51.100.0/24']), 1)
        self.assertEqual(len(self.app.limits_input.data['mk:lena:203.0.113.0/24']), 3)

    def test_account_cap_across_all_networks(self):
        self.account_with_mail('lena', 'lena@beispiel.test')
        with mock.patch.object(api, 'MAIL_JE_KONTO_RESET_MAX', 2):
            for i in range(4):
                self.old_code('passwort')
                self.assertEqual(self.forgot('lena', **{'X-Real-IP': f'2001:db8:{i}::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)   # silently skipped, same answer

    def test_smtp_cap_gives_503_and_warns_once_per_hour(self):
        self.account_with_mail('lena', 'lena@beispiel.test')
        rows = []
        with mock.patch.object(api, 'MAIL_GLOBAL_RESET_MAX', 1), mock.patch.object(api.Handler, 'protokoll', lambda s, z: rows.append(z)):
            self.assertEqual(self.forgot('lena')[0], 200)
            for identifier in ('lena', 'nobody', 'lena@beispiel.test', 'x@beispiel.test'):
                st, j, _ = self.forgot(identifier)
                self.assertEqual(st, 503, identifier)
                self.assertIn('Mailversand', j['fehler'])
        warnings = [z for z in rows if 'WARNUNG' in z]
        self.assertEqual(len(warnings), 1)
        self.assertNotIn('lena', warnings[0])   # no address in the log

    def test_groups_and_address_counter_are_per_network(self):
        # m:reset: per (network, identifier): a foreign request with the same identifier from another network does not use up the owner's counters
        self.account_with_mail('lena', 'lena@beispiel.test')
        for _ in range(4):
            self.forgot('lena', **{'X-Real-IP': '203.0.113.5'})
        self.assertNotIn('m:reset:198.51.100.0/24:lena', self.app.limits_input.data)
        self.assertEqual(len(self.app.limits_input.data['m:reset:203.0.113.0/24:lena']), 3)

    def test_same_compute_time_same_write_access_on_group_limit(self):
        # The group limit applies before any branch on account/address: both paths write exactly once (dummy or code)
        self.account_with_mail()
        with self.write_accesses() as sql:
            self.forgot('lena', **{'X-Real-IP': '198.51.100.1'})
            known = len(sql)
            self.forgot('keiner.da', **{'X-Real-IP': '198.51.100.2'})
            unknown = len(sql) - known
        self.assertEqual((known, unknown), (1, 1))


    def test_mc_account_cap_warns_once_per_hour_and_account_without_plaintext(self):
        # Whoever sees the account cap must learn of it (warning log), without account or address in plain text
        self.account_with_mail('lena', 'lena@beispiel.test')
        self.account_with_mail('anna', 'anna@beispiel.test', anzeige='Anna Muster')
        rows = []
        with mock.patch.object(api, 'MAIL_JE_KONTO_RESET_MAX', 2), mock.patch.object(api.Handler, 'protokoll', lambda s, z: rows.append(z)):
            for i in range(5):
                self.old_code('passwort')
                self.assertEqual(self.forgot('lena', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})[:2], (200, {'ok': True}))
            self.assertEqual(len([z for z in rows if 'konto-deckel' in z]), 1)   # once, not per request
            self.old_code('passwort')
            self.assertEqual(self.forgot('anna', **{'X-Real-IP': '2001:db8:9::1'})[0], 200)   # another account: no warning, cap not reached
            self.assertEqual(len([z for z in rows if 'konto-deckel' in z]), 1)
            self.assertEqual(len(self.mails), 3)   # 2 for the first account, 1 for the second
        warnings = [z for z in rows if 'konto-deckel' in z][0]
        self.assertIn('WARNUNG', warnings)
        self.assertIn('konto=' + self.app.account_hash('lena'), warnings)   # stable HMAC instead of daily salt
        self.assertNotIn('lena', warnings.replace(self.app.account_hash('lena'), ''))
        self.assertNotIn('beispiel', warnings)

    def test_r2_cap_150_warn_threshold_100(self):
        self.assertEqual((api.MAIL_GLOBAL_REGISTRIERUNG_MAX, api.MAIL_GLOBAL_RESET_MAX, api.MAIL_WARN_SCHWELLE), (150, 150, 100))
        self.assertEqual((api.MAIL_JE_DOMAIN_NETZ_MAX, api.MAIL_JE_DOMAIN_MAX), (10, 60))   # per (domain, network) and across all networks
        self.assertFalse(hasattr(api, 'MAIL_JE_FREEMAILER_MAX'))   # Free mail providers have no domain limit, only the global cap
        for d in ('gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com', 'gmx.de', 'gmx.net',
                  'web.de', 't-online.de', 'yahoo.com', 'yahoo.de', 'posteo.de', 'mailbox.org'):
            self.assertIn(d, api.FREE_MAIL_PROVIDERS)

    def test_m2_free_mail_list_extended(self):
        for d in ('outlook.de', 'hotmail.de', 'live.de', 'freenet.de', 'gmx.at', 'gmx.ch', 'gmx.com', 'yahoo.co.uk', 'proton.me',
                  'protonmail.com', 'aol.com', 'online.de', '1und1.de', 'arcor.de', 'vodafone.de'):
            self.assertIn(d, api.FREE_MAIL_PROVIDERS)
        self.assertEqual(len(api.FREE_MAIL_PROVIDERS), 33)

    def test_r2_warn_log_on_threshold_once_per_hour_without_address(self):
        rows = []
        with mock.patch.object(api, 'MAIL_WARN_SCHWELLE', 2), mock.patch.object(api.Handler, 'protokoll', lambda s, z: rows.append(z)):
            for i in range(4):
                self.assertEqual(self.reg(i, f'2001:db8:{i + 1}::1')[0], 200)
                if i < 2:
                    self.assertEqual([z for z in rows if 'WARNUNG' in z], [], i)   # below the threshold silent
        warnings = [z for z in rows if 'WARNUNG' in z]
        self.assertEqual(len(warnings), 1)   # from the threshold once, despite further mails
        self.assertIn('registrierung', warnings[0])
        self.assertNotIn('beispiel.test', warnings[0])
        self.assertEqual(len(self.mails), 4)   # the warning blocks nothing

    def test_m1_limit_per_domain_and_network_silent(self):
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 2):
            for i in range(4):   # one network
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@firma.test', **base.FIXED_IP)[:2], (200, {'ok': True}))
            self.assertEqual(len(self.mails), 2)   # afterwards silently no mail, same answer
            self.assertEqual(self.register(name='Neu Anders', mail='x@andere.test', **base.FIXED_IP)[:2], (200, {'ok': True}))
            self.assertEqual(len(self.mails), 3)   # other domain untouched
            self.assertEqual(self.register(name='Neu Netz', mail='q@firma.test', **{'X-Real-IP': '2001:db8:9::1'})[:2], (200, {'ok': True}))
            self.assertEqual(len(self.mails), 4)   # other network, same domain: own limit per network

    def test_m1_limit_per_domain_via_all_networks(self):
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 3):
            for i in range(6):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@firma.test', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 3)

    def test_m1_domain_with_confirmed_account_is_excluded(self):
        self.account_with_mail('lena', 'lena@firma.test')
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 2), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            for i in range(4):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@firma.test', **base.FIXED_IP)[:2], (200, {'ok': True}))
                self.old_code()
        self.assertEqual(len(self.mails), 4)   # no limit: the company is known

    def test_n1_limit_warns_once_per_domain_without_address(self):
        rows = []
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1), mock.patch.object(api.Handler, 'protokoll', lambda s, z: rows.append(z)):
            for i in range(4):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@firma.test', **base.FIXED_IP)[:2], (200, {'ok': True}))
            self.assertEqual(self.register(name='Neu Anders', mail='x@andere.test', **base.FIXED_IP)[:2], (200, {'ok': True}))
        warnings = [z for z in rows if 'Mail-Grenze erreicht' in z]
        self.assertEqual(len(warnings), 1)   # three rejected mails, one line
        self.assertIn('zweck=registrierung domain=firma.test', warnings[0])
        self.assertNotIn('@', warnings[0])
        self.assertNotRegex(warnings[0], r'p\d')
        with mock.patch.object(api.time, 'monotonic', return_value=time.monotonic() + api.MAIL_WINDOW + 1), \
                mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1), mock.patch.object(api.Handler, 'protokoll', lambda s, z: rows.append(z)):
            self.register(name='Neu Spaet', mail='s@firma.test', **base.FIXED_IP)
            self.register(name='Neu Spaet2', mail='s2@firma.test', **base.FIXED_IP)
        self.assertEqual(len([z for z in rows if 'Mail-Grenze erreicht' in z]), 2)   # in the next window one again

    def test_n1_enabled_domain_is_not_throttled(self):
        with mock.patch.object(api, 'MAIL_DOMAINS_FREI', frozenset({'verein.test'})), \
                mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 1), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            for i in range(4):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@verein.test', **base.FIXED_IP)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 4)

    def test_n1_env_domains_lowercased_and_invalid_dropped(self):
        buffer = io.StringIO()
        with mock.patch.dict(os.environ, {'DARTS_D_TEST': ' Verein.TEST, ,x@y.test,kein domain,a..b,gut-1.de'}), contextlib.redirect_stderr(buffer):
            self.assertEqual(api.env_domains('D_TEST'), frozenset({'verein.test', 'gut-1.de'}))
        self.assertIn('DARTS_D_TEST', buffer.getvalue())
        self.assertNotIn('x@y.test', buffer.getvalue())
        self.assertEqual(api.env_domains('FEHLT_TEST'), frozenset())

    def test_n2_new_free_mail_is_not_throttled(self):
        for d in ('mail.de', 'ymail.com', 'msn.com'):
            self.assertIn(d, api.FREE_MAIL_PROVIDERS)
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 1), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            for i in range(4):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@mail.de', **base.FIXED_IP)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 4)

    def test_m1_free_mail_without_domain_limit(self):
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 1), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            for i in range(4):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@gmail.com', **base.FIXED_IP)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 4)   # only the global cap and the network budget apply

    def test_m1_domain_query_uses_index(self):
        db = self.app.db()
        try:
            plan = ' '.join(str(tuple(z)) for z in db.execute(api.ACCOUNTS_DOMAIN_SQL.replace('SELECT 1', 'EXPLAIN QUERY PLAN SELECT 1', 1), ('@firma.test',)))
        finally:
            db.close()
        self.assertIn('konten_maildomain', plan)
        self.assertNotIn('SCAN', plan)

    def test_m1_reset_is_not_domain_limited(self):
        self.account_with_mail('lena', 'lena@firma.test')
        self.account_with_mail('anna', 'anna@firma.test', anzeige='Anna Muster')
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 1), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            self.assertEqual(self.forgot('lena', **{'X-Real-IP': '2001:db8:1::1'})[:2], (200, {'ok': True}))
            self.assertEqual(self.forgot('anna', **{'X-Real-IP': '2001:db8:2::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)   # Account confirmed, domain known

    def test_r2_domain_counters_live_in_evicting_table(self):
        self.reg(1, '2001:db8:1::1')
        self.assertTrue(any(k.startswith('md:') for k in self.app.limits_input_total.data))
        self.assertFalse(any(k.startswith('md:') for k in self.app.limits_mail.data))

    def test_mb_address_counter_per_network_foreign_networks_do_not_lock_the_owner(self):
        # The counter per address applies per (address, network): whoever enters the same address from another network repeatedly does not use up the
        # owner's mails from their network.
        self.account_with_mail('lena', 'lena@beispiel.test')
        foreign, own = '203.0.113.5', '198.51.100.7'
        for i in range(api.MAIL_JE_ADRESSE_MAX + 2):
            self.assertEqual(self.register(name=f'Neu Person{i}', mail='lena@beispiel.test', **{'X-Real-IP': foreign})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)   # in the foreign network silent after three mails
        self.assertEqual(self.register(name='Neu Inhaber', mail='lena@beispiel.test', **{'X-Real-IP': own})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX + 1)   # the owner gets their mail
        self.assertIn('m:registrierung:' + api.ip_group(own) + ':lena@beispiel.test', self.app.limits_input.data)
        self.assertNotIn('m:registrierung:lena@beispiel.test', self.app.limits_input.data)   # never without a network reference

    def test_mb_cap_per_address_across_all_networks(self):
        # A higher cap per address across all networks still limits the mails to a foreign address
        self.account_with_mail('lena', 'lena@beispiel.test')
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_GESAMT_MAX', 2):
            for i in range(4):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail='lena@beispiel.test', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)   # silently skipped, same answer
        self.assertGreater(api.MAIL_JE_ADRESSE_GESAMT_MAX, api.MAIL_JE_ADRESSE_MAX)

    def test_mb_registration_global_only_smtp_cap_warns_once(self):
        # The global budget is only an SMTP cap on sent mails: 503 and a warning log per hour, without address. It is so high
        # that a few networks do not fill it (4 networks of MAIL_GRUPPE_REGISTRIERUNG_MAX stay below).
        self.assertGreaterEqual(api.MAIL_GLOBAL_REGISTRIERUNG_MAX, 4 * api.MAIL_GRUPPE_REGISTRIERUNG_MAX * 2)   # cap 150 instead of 500
        rows = []
        with mock.patch.object(api, 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 2), mock.patch.object(api.Handler, 'protokoll', lambda s, z: rows.append(z)):
            for i in range(2):
                self.assertEqual(self.reg(i, f'2001:db8:{i + 1}::1')[0], 200)
            for i in range(2, 5):
                st, j, _ = self.reg(i, f'2001:db8:{i + 1}::1')
                self.assertEqual(st, 503)
                self.assertIn('Mailversand', j['fehler'])
            self.assertEqual(len(self.mails), 2)
        warnings = [z for z in rows if 'WARNUNG' in z]
        self.assertEqual(len(warnings), 1)
        self.assertNotIn('beispiel.test', warnings[0])   # no address in the log

    def test_ma_input_flood_evicts_only_own_entries(self):
        # The counters per input (m:…) live in an own, evicting table. A flood of new inputs from many networks
        # neither fills the table of account counters and SMTP cap nor blocks mail paths.
        self.account_with_mail('lena', 'lena@beispiel.test')
        self.assertIsInstance(self.app.limits_input, api.EvictingCounter)
        self.assertIsNot(self.app.limits_input, self.app.limits_mail)
        self.app.limits_input.max_keys = 4
        self.assertEqual(self.forgot('lena', **{'X-Real-IP': '198.51.100.7'})[0], 200)
        self.assertEqual(len(self.mails), 1)
        for i in range(12):   # 12 new inputs from 12 networks: more than the table holds
            self.assertEqual(self.forgot(f'fremd{i}', **{'X-Real-IP': f'2001:db8:{i}::1'})[0], 200)
        self.assertLessEqual(len(self.app.limits_input.data), 4)   # evicted, never full
        self.assertFalse(any(k.startswith(('m:', 'mk:')) for k in self.app.limits_mail.data))   # mk: also lives in the evicting table
        self.assertIn('mkc:lena', self.app.limits_mail.data)   # Account cap and SMTP cap stay
        self.assertEqual(len(self.app.limits_mail.data['mail:global:reset']), 1)
        self.old_code('passwort')
        self.assertEqual(self.forgot('lena', **{'X-Real-IP': '203.0.113.9'})[0], 200)   # the owner still gets through
        self.assertEqual(len(self.mails), 2)
        self.assertEqual(self.register(name='Neu Person', mail='neu@beispiel.test')[0], 200)   # the registration too
        self.assertEqual(len(self.mails), 3)


class TestEviction(MailBase):
    """All counters that a stranger can fill with new networks evict the oldest key instead of rejecting new visitors."""

    def flood(self, table, prefix):
        for i in range(table.max_keys + 1):   # 50001 new keys (a new /64 network each)
            table.erlaubt(f'{prefix}2001:db8:{i:x}::', 3600, 5)
        self.assertLessEqual(len(table.data), table.max_keys)

    def test_tables_are_evicting(self):
        for t in (self.app.limits_captcha, self.app.limits_code, self.app.limits_ip_mail, self.app.limits_input):
            self.assertIsInstance(t, api.EvictingCounter)
        self.assertEqual(self.app.limits_captcha.max_keys, api.COUNTER_MAX_CAPTCHA)
        self.assertEqual(self.app.limits_code.max_keys, api.COUNTER_MAX_CODE)
        self.assertEqual(self.app.limits_ip_mail.max_keys, api.COUNTER_MAX_MAIL)

    def test_captcha_flood_locks_no_new_visitor(self):
        self.flood(self.app.limits_captcha, 'cap:')
        st, j, _ = self.req('GET', '/api/captcha', kopf={'X-Real-IP': '2001:db8:ffff:1::1'})
        self.assertEqual(st, 200)
        self.assertIn('challenge', j)

    def test_code_flood_locks_no_code_input(self):
        self.flood(self.app.limits_code, 'cp:')
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': '000000'}, kopf={'X-Real-IP': '2001:db8:ffff:2::1'})[0], 400)   # not 429

    def test_registration_and_reset_after_flood(self):
        self.account_with_mail('lena', 'lena@beispiel.test')
        self.flood(self.app.limits_ip_mail, 'reg:')
        self.flood(self.app.limits_ip_mail, 'pv:')
        self.flood(self.app.limits_input, 'm:registrierung:')
        self.assertEqual(self.register(name='Neu Person', mail='neu@beispiel.test', **{'X-Real-IP': '2001:db8:ffff:3::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)
        self.assertEqual(self.forgot('lena', **{'X-Real-IP': '2001:db8:ffff:4::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)

    def test_reg_pv_ma_are_not_in_limits_mail(self):
        self.register(name='Neu Person', mail='neu@beispiel.test')
        self.forgot('lena')
        for k in ('reg:', 'pv:', 'ma:'):
            self.assertFalse(any(x.startswith(k) for x in self.app.limits_mail.data), k)
        self.assertTrue(any(x.startswith('reg:') for x in self.app.limits_ip_mail.data))
        self.assertTrue(any(x.startswith('pv:') for x in self.app.limits_ip_mail.data))
        self.assertTrue(any(x.startswith('ma:') for x in self.app.limits_input_total.data))


class TestEvictionKeepsLimit(MailBase):
    """A flood of new networks must not reset the limits across all networks (ma:, md:, mdw:)."""

    def test_network_flood_evicts_no_address_and_domain_limit(self):
        total = self.app.limits_input_total
        self.assertNotIsInstance(total, api.EvictingCounter)
        for _ in range(api.MAIL_JE_ADRESSE_GESAMT_MAX):
            self.assertTrue(total.erlaubt('ma:registrierung:opfer@beispiel.test', api.MAIL_WINDOW, api.MAIL_JE_ADRESSE_GESAMT_MAX))
        self.assertFalse(total.erlaubt('ma:registrierung:opfer@beispiel.test', api.MAIL_WINDOW, api.MAIL_JE_ADRESSE_GESAMT_MAX))
        networks = self.app.limits_input
        networks.max_keys = 4
        for i in range(50):   # A network flood fills only the network table
            networks.erlaubt(f'm:registrierung:2001:db8:{i:x}::/48:x@beispiel.test', api.MAIL_WINDOW, 3)
        self.assertLessEqual(len(networks.data), 4)
        self.assertFalse(total.erlaubt('ma:registrierung:opfer@beispiel.test', api.MAIL_WINDOW, api.MAIL_JE_ADRESSE_GESAMT_MAX))   # Limit holds

    def test_full_total_table_rejects_new_key_instead_of_deleting_active(self):
        total = api.Counter(3)
        for k in ('a', 'b', 'c'):
            self.assertTrue(total.erlaubt(k, api.MAIL_WINDOW, 1))
        self.assertFalse(total.erlaubt('neu', api.MAIL_WINDOW, 1))   # fail closed
        self.assertNotIn('neu', total.data)
        for k in ('a', 'b', 'c'):
            self.assertFalse(total.erlaubt(k, api.MAIL_WINDOW, 1))   # active limits stay

    def test_expired_entries_free_up_room(self):
        total = api.Counter(2)
        total.erlaubt('alt1', api.MAIL_WINDOW, 1)
        total.erlaubt('alt2', api.MAIL_WINDOW, 1)
        with mock.patch('time.monotonic', return_value=time.monotonic() + api.MAIL_WINDOW + 1):
            self.assertTrue(total.erlaubt('neu', api.MAIL_WINDOW, 1))
        self.assertEqual(set(total.data), {'neu'})

    def test_attempts_without_mail_do_not_count_in_total(self):
        # If the network limit of the address is reached, no mail goes out; ma:, md: and mdn: then create no key.
        total = self.app.limits_input_total
        network = api.ip_group(base.FIXED_IP['X-Real-IP'])
        for _ in range(api.MAIL_JE_ADRESSE_MAX):
            self.app.limits_input.erlaubt(f'm:registrierung:{network}:opfer@beispiel.test', api.MAIL_WINDOW, api.MAIL_JE_ADRESSE_MAX)
        for i in range(5):
            self.assertEqual(self.register(name=f'Neu Person{i}', mail='opfer@beispiel.test', **base.FIXED_IP)[:2], (200, {'ok': True}))
        self.assertEqual(self.mails, [])
        self.assertEqual(total.data, {})   # nothing counted: the other person's address cannot be burned out
        # An actual send counts, on the other hand, the domain too:
        self.assertEqual(self.register(name='Neu Person', mail='frei@beispiel.test', **base.FIXED_IP)[0], 200)
        self.assertEqual(len(self.mails), 1)
        self.assertEqual(len(total.data['ma:registrierung:frei@beispiel.test']), 1)
        self.assertEqual(len(total.data['md:registrierung:beispiel.test']), 1)

    def test_domain_limit_keeps_warning_on_dispatch_counting(self):
        rows = []
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 2), mock.patch.object(api.Handler, 'protokoll', lambda s, z: rows.append(z)):
            for i in range(4):
                self.register(name=f'Neu Person{i}', mail=f'p{i}@fantasie-domain.example.org', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})
        self.assertEqual(len(self.mails), 2)
        self.assertEqual(len([z for z in rows if 'Mail-Grenze erreicht' in z]), 1)   # once per domain and hour
        self.assertNotIn('p0@', ''.join(rows))

    def test_full_total_table_same_response_no_mail_log_line_once(self):
        # Full and not expired: a new address gets the same answer, no mail, one log line per hour without address.
        total = self.app.limits_input_total
        total.max_keys = 2
        total.erlaubt('ma:registrierung:a@beispiel.test', api.MAIL_WINDOW, 10)
        total.erlaubt('ma:registrierung:b@beispiel.test', api.MAIL_WINDOW, 10)
        rows = []
        with mock.patch.object(api.Handler, 'protokoll', lambda s, z: rows.append(z)):
            for i in range(3):
                self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'neu{i}@beispiel.test')[:2], (200, {'ok': True}))
        self.assertEqual(self.mails, [])
        full = [z for z in rows if 'über alle Netze voll' in z]
        self.assertEqual(len(full), 1)
        self.assertNotIn('beispiel.test', full[0])
        self.assertEqual(set(total.data), {'ma:registrierung:a@beispiel.test', 'ma:registrierung:b@beispiel.test'})   # nothing evicted

    def test_gmail_dot_variants_count_the_same(self):
        z = api.mail_count_key
        same = {z(m) for m in ('max.fantasie@gmail.com', 'm.a.x.fantasie@gmail.com', 'Max.Fantasie+x@GMail.com', 'maxfantasie@googlemail.com')}
        self.assertEqual(same, {'maxfantasie@gmail.com'})
        self.assertEqual(z('a.b@beispiel.test'), 'a.b@beispiel.test')   # other domains keep points
        self.assertNotEqual(z('a.b@outlook.com'), z('ab@outlook.com'))

    def test_gmail_variants_share_one_limit_address_stays_unchanged(self):
        variants = ['m.a.x.fantasie@gmail.com', 'max.fantasie+a@gmail.com', 'maxfantasie@googlemail.com', 'max.fantasie@gmail.com']
        codes = [self.register(name=f'Neu Person{i}', mail=m, **base.FIXED_IP)[0] for i, m in enumerate(variants)]
        self.assertEqual(codes, [200] * 4)
        self.assertEqual(len(self.mails), 3)   # the fourth variant hits the limit per (address, network)
        self.assertEqual([m['To'] for m in self.mails], variants[:3])   # the address is sent unchanged


class TestEnvLimits(unittest.TestCase):
    """Limits optionally come from DARTS_<NAME>; the operator sets own values without them being in the repo."""

    def test_helper(self):
        with mock.patch.dict(os.environ, {'DARTS_X_TEST': '42', 'DARTS_Y_TEST': 'abc', 'DARTS_Z_TEST': '-3', 'DARTS_N_TEST': ' 0 '}):
            self.assertEqual(api.env_int('X_TEST', 7), 42)
            self.assertEqual(api.env_int('Y_TEST', 7), 7)   # not a number: default
            self.assertEqual(api.env_int('Z_TEST', 7), 7)   # negative: default
            self.assertEqual(api.env_int('N_TEST', 7, minimum=0), 0)   # zero only if the value explicitly allows it
            self.assertEqual(api.env_int('N_TEST', 7), 7)   # Default limit: a limit of 0 would block the path for everyone, so at least 1
            self.assertEqual(api.env_int('FEHLT_TEST', 7), 7)

    def value(self, name, env):
        path = os.path.dirname(os.path.abspath(api.__file__))
        r = subprocess.run([sys.executable, '-I', '-c', f'import sys; sys.path.insert(0, {path!r}); import darts_api as a; print(a.{name})'],
                           env={'PATH': os.environ.get('PATH', ''), **env}, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        return int(r.stdout.strip())

    def test_module_values_from_the_environment(self):
        self.assertEqual(self.value('CAPTCHA_MAX', {}), 120000)
        self.assertEqual(self.value('CAPTCHA_MAX', {'DARTS_CAPTCHA_MAX': '50000'}), 50000)   # valid from 10000
        self.assertEqual(self.value('MAIL_GLOBAL_RESET_MAX', {'DARTS_MAIL_GLOBAL_RESET_MAX': 'x'}), 150)
        for n in ('REGISTRIERUNG_IP_MAX', 'VERGESSEN_IP_MAX', 'MAIL_JE_ADRESSE_MAX', 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 'MAIL_GLOBAL_RESET_MAX',
                  'MAIL_JE_KONTO_RESET_MAX', 'MAIL_WARN_SCHWELLE', 'MAIL_JE_DOMAIN_NETZ_MAX', 'MAIL_JE_DOMAIN_MAX', 'MAIL_JE_ADRESSE_GESAMT_MAX', 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 'MAIL_GRUPPE_RESET_MAX', 'CAPTCHA_IP_MAX', 'CAPTCHA_STUFE_ABSTAND',
                  'CAPTCHA_STUFEN_MAX', 'CAPTCHA_GRUPPE_MAX', 'CAPTCHA_MIN_MS', 'TD_FEHL_MAX'):
            ok = {'CAPTCHA_MAX': 12345, 'CAPTCHA_STUFEN_MAX': 5}.get(n, 123)   # within the bounds (CAPTCHA_MAX from 10000, levels up to 6)
            self.assertEqual(self.value(n, {'DARTS_' + n: str(ok)}), ok, n)

    def test_limits_per_value_fall_back_to_the_default(self):
        # Values outside sensible bounds (also broken ones) never apply; the default stays effective
        for n, bad, default in (('CAPTCHA_STUFE_ABSTAND', '0', 10), ('CAPTCHA_MAX', '9999', 120000), ('CAPTCHA_MIN_MS', '8001', 3000),
                                      ('MAIL_JE_ADRESSE_MAX', '0', 3), ('CAPTCHA_GRUPPE_MAX', '0', 300), ('TD_FEHL_MAX', 'viele', 20),
                                      ('CAPTCHA_STUFEN_MAX', '9', 2), ('CAPTCHA_MAX', '2000001', 120000), ('MAIL_GLOBAL_RESET_MAX', '10001', 150),
                                      ('CAPTCHA_GRUPPE_MAX', '99999999', 300), ('MAIL_JE_DOMAIN_MAX', '10001', 60)):
            self.assertEqual(self.value(n, {'DARTS_' + n: bad}), default, n)
        for n, good in (('CAPTCHA_STUFE_ABSTAND', 1), ('CAPTCHA_MAX', 10000), ('CAPTCHA_MIN_MS', 8000), ('CAPTCHA_MIN_MS', 0), ('MAIL_JE_ADRESSE_MAX', 1), ('CAPTCHA_MAX', 2000000), ('MAIL_GLOBAL_RESET_MAX', 10000)):
            self.assertEqual(self.value(n, {'DARTS_' + n: str(good)}), good, n)   # boundary values apply

    def test_warning_names_only_the_names_never_the_value(self):
        buffer = io.StringIO()
        with mock.patch.dict(os.environ, {'DARTS_W_TEST': 'geheimwert4711', 'DARTS_V_TEST': '4', 'DARTS_U_TEST': '8'}), contextlib.redirect_stderr(buffer):
            self.assertEqual(api.env_int('W_TEST', 7, 5, 10), 7)   # not a number
            self.assertEqual(api.env_int('V_TEST', 7, 5, 10), 7)   # below the minimum
            self.assertEqual(api.env_int('U_TEST', 7, 5, 10), 8)   # valid: no warning
            self.assertEqual(api.env_int('FEHLT_TEST', 7, 5, 10), 7)   # not set: no warning
        rows = buffer.getvalue().splitlines()
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(z.startswith('WARNUNG') for z in rows))
        self.assertIn('DARTS_W_TEST', rows[0])
        self.assertIn('DARTS_V_TEST', rows[1])
        self.assertNotIn('geheimwert4711', buffer.getvalue())
        self.assertNotRegex(rows[1], r'\b4\b')   # not even a valid-looking number

    def test_start_log_names_the_effective_limits_once(self):
        text = api.limits_text()
        for n in ('CAPTCHA_MAX', 'CAPTCHA_MIN_MS', 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 'MAIL_JE_DOMAIN_NETZ_MAX', 'MAIL_JE_DOMAIN_MAX', 'TD_FEHL_MAX'):
            self.assertIn(f'{n}={getattr(api, n)}', text)
        buffer = io.StringIO()
        service = mock.Mock()
        service.serve_forever.side_effect = KeyboardInterrupt
        with mock.patch.object(api, 'build_app', return_value=mock.Mock(db_path='x')), mock.patch.object(api, 'server', return_value=service), \
                mock.patch.dict(os.environ, {'DARTS_API_PORT': '1'}), contextlib.redirect_stderr(buffer):
            self.assertEqual(api.main(['dienst']), 0)
        self.assertEqual(buffer.getvalue().count('Grenzwerte:'), 1)
        self.assertIn('CAPTCHA_MAX=', buffer.getvalue())


class TestAccountHash(MailBase):
    """The account hash in the warning log is a stable HMAC (server key and day): the admin resolves it via CLI, the log does not reveal the name."""

    def test_stable_across_restart_different_per_name_and_day(self):
        h = self.app.account_hash('lena')
        self.assertRegex(h, r'^[0-9a-f]{12}$')
        app2 = api.App(self.db, [base.ORIGIN], base.ORIGIN, cookie_secure=False)
        self.assertEqual(app2.account_hash('lena'), h)   # the key stays across the restart
        self.assertNotEqual(self.app.account_hash('anna'), h)
        self.assertNotEqual(self.app.account_hash('lena', day='2026-12-11'), self.app.account_hash('lena', day='2026-12-12'))
        self.assertNotIn(self.app.key.hex()[:12], h + self.app.account_hash('lena', day='2026-01-01'))
        self.assertNotEqual(h, hashlib.sha256(b'lena').hexdigest()[:12])   # with key: cannot be reversed with a list of names

    def test_day_is_the_utc_day(self):
        jetzt = time.time()
        self.assertEqual(self.app.account_hash('lena'), self.app.account_hash('lena', day=time.strftime('%Y-%m-%d', time.gmtime(jetzt))))

    def test_cli_log_hash_resolves_without_showing_the_key(self):
        buffer = io.StringIO()
        with mock.patch.object(api, 'build_app', return_value=self.app), contextlib.redirect_stdout(buffer):
            self.assertEqual(api.main(['log-hash', ' Lena ']), 0)
            self.assertEqual(api.main(['log-hash', 'lena', '--tag', '2026-12-11']), 0)
        today, previous_day = buffer.getvalue().split()
        self.assertEqual(today, self.app.account_hash('lena'))
        self.assertEqual(previous_day, self.app.account_hash('lena', day='2026-12-11'))
        self.assertNotIn(self.app.key.hex(), buffer.getvalue())

    def test_cli_log_hash_rejects_invalid_day(self):
        with mock.patch.object(api, 'build_app', return_value=self.app), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(api.main(['log-hash', 'lena', '--tag', 'gestern']), 1)


class TestLogHash(unittest.TestCase):
    """The log names no network in plain text, but a hash with a daily changing salt (memory only)."""

    def test_stable_per_day_different_per_value(self):
        a = api.log_hash('198.51.100.0/24')
        self.assertEqual(a, api.log_hash('198.51.100.0/24'))
        self.assertNotEqual(a, api.log_hash('203.0.113.0/24'))
        self.assertRegex(a, r'^[0-9a-f]{10}$')
        self.assertNotEqual(a, hashlib.sha256(b'198.51.100.0/24').hexdigest()[:10])   # salted: cannot be reversed with a table of networks

    def test_salt_switches_daily(self):
        jetzt = time.time()
        before = api.log_hash('198.51.100.0/24')
        with mock.patch.object(api.time, 'time', return_value=jetzt + 86400 * 2):
            after = api.log_hash('198.51.100.0/24')
            self.assertEqual(after, api.log_hash('198.51.100.0/24'))
        self.assertNotEqual(before, after)

    def test_salt_only_in_memory(self):
        with mock.patch('builtins.open', side_effect=AssertionError('Datei geöffnet')):
            api.log_hash('x')
        source = open(api.__file__, encoding='utf-8').read()
        a = source.index('def log_hash')
        self.assertNotRegex(source[a:a + 1200], r'open\(|write\(|environ')


class TestCaptchaLevels(MailBase):
    """Difficulty per IP group."""

    def fetch(self, ip):
        st, c, _ = self.req('GET', '/api/captcha', kopf={'X-Real-IP': ip})
        self.assertEqual(st, 200, c)
        return c

    def test_base_and_levels(self):
        self.assertEqual(api.CAPTCHA_MAX, 120000)
        self.assertEqual((api.CAPTCHA_STUFE_ABSTAND, api.CAPTCHA_STUFEN_MAX), (10, 2))
        maxima = [self.fetch(f'198.51.100.{i + 1}')['max'] for i in range(25)]   # a different IP of the same /24 per request
        expected = [api.CAPTCHA_MAX] * 10 + [api.CAPTCHA_MAX * 2] * 10 + [api.CAPTCHA_MAX * 4] * 5
        self.assertEqual(maxima, expected)

    def test_other_group_starts_again_at_the_bottom(self):
        for i in range(12):
            self.fetch(f'198.51.100.{i + 1}')
        self.assertEqual(self.fetch('198.51.100.200')['max'], api.CAPTCHA_MAX * 2)
        self.assertEqual(self.fetch('203.0.113.9')['max'], api.CAPTCHA_MAX)

    def test_ipv6_48_shares_the_level(self):
        for i in range(10):
            self.fetch(f'2001:db8:cccc:{i + 1}::1')   # ten different /64 in the same /48
        self.assertEqual(self.fetch('2001:db8:cccc:ff::1')['max'], api.CAPTCHA_MAX * 2)
        self.assertEqual(self.fetch('2001:db8:dddd:1::1')['max'], api.CAPTCHA_MAX)

    def test_group_cap_429(self):
        with mock.patch.object(api, 'CAPTCHA_GRUPPE_MAX', 12):
            res = [self.req('GET', '/api/captcha', kopf={'X-Real-IP': f'198.51.100.{i + 1}'})[0] for i in range(14)]
        self.assertEqual(res, [200] * 12 + [429, 429])

    def test_highest_level_is_solvable_and_valid(self):
        for i in range(21):
            self.fetch(f'198.51.100.{i + 1}')
        ip = '198.51.100.150'
        c = self.fetch(ip)
        self.assertEqual(c['max'], api.CAPTCHA_MAX * 4)
        c = dict(c, zahl=solve(c), _ip=ip)
        self.assertEqual(self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': c},
                                  kopf={'X-Real-IP': ip})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)

    def test_number_above_highest_level_is_invalid(self):
        ip = self.new_ip()
        c = self.captcha(ip=ip)
        limit = api.CAPTCHA_MAX * 4 + 1
        too_large = dict(c, zahl=limit, challenge=hashlib.sha256(f"{c['salz']}|{limit}".encode()).hexdigest())
        too_large['signatur'] = self.app.signature(c['salz'], c['expires'], c['ausgestellt'], too_large['challenge'], ip)
        self.assertEqual(self.register(captcha=too_large)[0], 400)

    def test_output_names_min_time_and_issue_time(self):
        c = self.fetch('198.51.100.1')
        self.assertEqual(c['warten'], api.CAPTCHA_MIN_MS)
        self.assertLessEqual(abs(c['ausgestellt'] - time.time() * 1000), 5000)
        self.assertEqual(c['expires'], c['ausgestellt'] // 1000 + api.CAPTCHA_VALIDITY)

    def test_group_counter_have_own_tables_and_evict(self):
        self.fetch('198.51.100.1')
        self.assertTrue(any(k.startswith('capg:') for k in self.app.limits_group.data))
        self.assertFalse(any(k.startswith('capg:') for k in self.app.limits_captcha.data))
        self.assertIsNot(self.app.limits_group, self.app.limits_group_mail)   # capg: and mg: separate
        self.assertEqual(self.app.limits_group.max_keys, api.COUNTER_MAX_GROUP)
        self.assertEqual(self.app.limits_group_mail.max_keys, api.COUNTER_MAX_GROUP)
        # Table full: the oldest key drops out (LRU), new networks are never rejected, memory stays bounded
        self.app.limits_group.max_keys = 3
        for i in range(10):
            self.assertEqual(self.fetch(f'2001:db8:{i + 1}::1')['max'], api.CAPTCHA_MAX)
        self.assertLessEqual(len(self.app.limits_group.data), 3)
        self.app.limits_group_mail.max_keys = 2
        for i in range(6):
            self.assertEqual(self.register(name=f'Neu Person{i}', mail=f'p{i}@beispiel.test', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})[0], 200)
        self.assertLessEqual(len(self.app.limits_group_mail.data), 2)
        # A flood of captcha networks displaces no mail budgets (own table)
        self.app.limits_group_mail.max_keys = api.COUNTER_MAX_GROUP
        self.assertEqual(self.register(name='Neu Anna', mail='a@beispiel.test', **{'X-Real-IP': '2001:db8:50::1'})[0], 200)
        key = [k for k in self.app.limits_group_mail.data if k.startswith('mg:')]
        for i in range(20):
            self.fetch(f'198.52.{i}.1')
        self.assertEqual([k for k in self.app.limits_group_mail.data if k.startswith('mg:')], key)


class TestBotProtection(MailBase):
    """Honeypot and minimum time. Both answer like success but send no mail."""

    def setUp(self):
        super().setUp()
        self.min_time.stop()
        self.min_time = mock.patch.object(api, 'CAPTCHA_MIN_MS', 3000)   # the real value
        self.min_time.start()

    def later(self, seconds=4):
        """Set the clock forward by `seconds` (instead of waiting)."""
        real = time.time
        return mock.patch.object(api.time, 'time', side_effect=lambda: real() + seconds)

    def reg(self, extra=None, name='Max Muster', mail='max@beispiel.test', wait=True, **headers):
        c = self.captcha(ip=headers.get('X-Real-IP'))
        body = {'name': name, 'mail': mail, 'passwort': PW, 'captcha': c, **(extra or {})}
        with (self.later() if wait else mock.patch.object(api.time, 'sleep')):
            return self.req('POST', '/api/registrieren', body, kopf=self.with_ip(c, headers))

    def forgot_with(self, identifier, extra=None, wait=True):
        c = self.captcha()
        body = {'kennung': identifier, 'captcha': c, **(extra or {})}
        with (self.later() if wait else mock.patch.object(api.time, 'sleep')):
            return self.req('POST', '/api/passwort-vergessen', body, kopf=self.with_ip(c, {}))

    def codes(self):
        db = self.app.db()
        try:
            return db.execute('SELECT COUNT(*) FROM mailcodes').fetchone()[0]
        finally:
            db.close()

    def test_normal_after_min_time_the_mail_goes_out(self):
        self.assertEqual(self.reg(wait=True)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)

    def test_too_fast_registration_responds_like_success_without_mail(self):
        normal = self.reg(wait=True, mail='a@beispiel.test', name='Anna Muster')
        fast = self.reg(wait=False)
        self.assertEqual(fast[:2], normal[:2])
        self.assertEqual(fast[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)   # only the normal one
        self.assertEqual(self.codes(), 1)      # no code for the fast request

    def test_too_fast_password_forgot_without_mail(self):
        self.account_with_mail()
        fast = self.forgot_with('lena', wait=False)
        normal = self.forgot_with('keiner.da', wait=True)
        self.assertEqual(fast[:2], normal[:2])
        self.assertEqual(len(self.mails), 0)
        self.assertEqual(self.codes(), 0)
        self.assertEqual(self.forgot_with('lena', wait=True)[0], 200)
        self.assertEqual(len(self.mails), 1)

    def test_honeypot_registration(self):
        for value in ('http://spam.example', 'x', ' ', 0, 5, ['a'], {'a': 1}, True):
            r = self.reg({api.HONEYPOT_FIELD: value}, mail=f'b{len(self.mails)}@beispiel.test', name='Bot Person')
            self.assertEqual(r[:2], (200, {'ok': True}), value)
        self.assertEqual(len(self.mails), 0)
        self.assertEqual(self.codes(), 0)
        # empty field and missing field are humans
        self.assertEqual(self.reg({api.HONEYPOT_FIELD: ''})[0], 200)
        self.assertEqual(self.reg({api.HONEYPOT_FIELD: None}, name='Anna Muster', mail='anna@beispiel.test')[0], 200)
        self.assertEqual(len(self.mails), 2)

    def test_honeypot_password_forgot(self):
        self.account_with_mail()
        r = self.forgot_with('lena', {api.HONEYPOT_FIELD: 'http://spam.example'})
        self.assertEqual(r[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 0)
        self.assertEqual(self.forgot_with('lena', {api.HONEYPOT_FIELD: ''})[0], 200)
        self.assertEqual(len(self.mails), 1)

    def test_bot_response_does_not_reveal_whether_name_is_taken(self):
        # A human gets 409 for a taken name; a bot always gets the success answer (nothing that lets it recognise the bait)
        self.konto('max.muster', 'spieler', anzeige='Max Muster')
        self.assertEqual(self.reg()[0], 409)
        self.assertEqual(self.reg({api.HONEYPOT_FIELD: 'x'})[:2], (200, {'ok': True}))
        self.assertEqual(self.reg(wait=False)[:2], (200, {'ok': True}))

    def test_bot_computes_like_a_human(self):
        # same computation (scrypt) and same write access in all branches: no timing oracle for the bait
        real = api.hash_password
        with mock.patch.object(api, 'hash_password', side_effect=real) as hp:
            self.reg()
            self.reg({api.HONEYPOT_FIELD: 'x'}, name='Anna Muster', mail='anna@beispiel.test')
            self.reg(wait=False, name='Eva Muster', mail='eva@beispiel.test')
        self.assertEqual(hp.call_count, 3)
        with self.write_accesses() as sql:
            self.reg(name='Neu Eins', mail='n1@beispiel.test')
            human = len(sql)
            self.reg({api.HONEYPOT_FIELD: 'x'}, name='Neu Zwei', mail='n2@beispiel.test')
            honeypot = len(sql) - human
            self.reg(wait=False, name='Neu Drei', mail='n3@beispiel.test')
            fast = len(sql) - human - honeypot
        self.assertEqual((human, honeypot, fast), (1, 1, 1))

    def test_bot_consumes_no_global_or_address_budget(self):
        for i in range(5):
            self.reg({api.HONEYPOT_FIELD: 'x'}, name=f'Bot Person{i}', mail='bot@beispiel.test')
        self.assertNotIn('mail:global:registrierung', self.app.limits_mail.data)
        self.assertFalse(any(k.startswith('m:') for k in self.app.limits_input.data))
        # but the group counts along: bots run into the group limit
        with mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 2):
            ip = {'X-Real-IP': '198.51.100.50'}
            self.assertEqual(self.reg({api.HONEYPOT_FIELD: 'x'}, **ip)[0], 200)
            self.assertEqual(self.reg({api.HONEYPOT_FIELD: 'x'}, **dict(ip, **{'X-Real-IP': '198.51.100.51'}))[0], 200)
            self.assertEqual(self.reg({api.HONEYPOT_FIELD: 'x'}, **{'X-Real-IP': '198.51.100.52'})[0], 429)

    def test_field_name_is_inconspicuous(self):
        # Password managers and autofill fill fields named homepage, url, website, mail, phone
        self.assertNotRegex(api.HONEYPOT_FIELD, r'(?i)home|url|web|site|mail|phone|name|pass|user|addr|link')

    def test_hit_is_logged_with_reason_and_network_without_address(self):
        rows = []
        with mock.patch.object(api.Handler, 'protokoll', lambda s, z: rows.append(z)):
            self.reg({api.HONEYPOT_FIELD: 'http://spam.example'}, mail='geheim@beispiel.test', **{'X-Real-IP': '198.51.100.9'})
            self.reg(wait=False, mail='geheim2@beispiel.test', **{'X-Real-IP': '198.51.100.9'})
            self.reg(mail='mensch@beispiel.test', name='Anna Muster')   # no hit: no row
        bot = [z for z in rows if z.startswith('bot-verdacht')]
        h = api.log_hash('198.51.100.0/24')   # instead of the network a daily hash is in the log
        self.assertEqual(bot, [f'bot-verdacht grund=honeypot gruppe={h}', f'bot-verdacht grund=zu-schnell gruppe={h}'])
        self.assertNotIn('198.51.100', ' '.join(rows))
        self.assertNotIn('geheim', ' '.join(rows))
        self.assertNotIn('spam.example', ' '.join(rows))

    def test_issue_time_cannot_be_backdated(self):
        ip = self.new_ip()
        c = self.captcha(ip=ip)
        old = dict(c, ausgestellt=c['ausgestellt'] - 10000)   # without new signature
        r = self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': old},
                     kopf={'X-Real-IP': ip})
        self.assertEqual(r[0], 400)
        missing = {k: v for k, v in c.items() if k != 'ausgestellt'}
        self.assertEqual(self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW,
                                                               'captcha': missing}, kopf={'X-Real-IP': ip})[0], 400)
        self.assertEqual(len(self.mails), 0)

    def test_too_fast_consumes_the_captcha(self):
        # A bot that sends too early cannot use the same captcha a second time after the minimum time has passed
        ip = self.new_ip()
        c = self.captcha(ip=ip)
        body = {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': c}
        self.assertEqual(self.req('POST', '/api/registrieren', body, kopf={'X-Real-IP': ip})[:2], (200, {'ok': True}))
        with self.later():
            self.assertEqual(self.req('POST', '/api/registrieren', body, kopf={'X-Real-IP': ip})[0], 400)
        self.assertEqual(len(self.mails), 0)


class TestDisplayNames(MailBase):
    """Check display names at registration as in the profile; block reserved names."""

    def test_format_characters_are_rejected_with_clear_message(self):
        for name in ('Max ‮Muster', 'Max Mus​ter', 'Max⁦ Muster', 'Max ﻿Muster', 'Max Mu­ster', 'Max‍ Muster'):
            st, j, _ = self.register(name=name, mail=f'm{len(name)}@beispiel.test')
            self.assertEqual(st, 400, repr(name))
            self.assertIn('unerlaubte Zeichen', j['fehler'], repr(name))   # not only the general "a to z only" message
        self.assertEqual(len(self.mails), 0)

    def test_too_many_combining_characters(self):
        st, j, _ = self.register(name='Max Mu' + '́' * 4 + 'ster')
        self.assertEqual(st, 400)
        self.assertIn('kombinierende', j['fehler'])

    def test_reserved_names(self):
        for name in ('Admin Meier', 'ADMIN Support', 'Max Admin', 'Support Team', 'Open Darts', 'Open  Darts', 'Max Open-Darts', 'Opendartsfan Mueller',
                     'System Admin', 'Moderator Max', 'Max Administrator', 'Admin istrator', 'Max Moderator'):
            st, j, _ = self.register(name=name, mail=f'm{abs(hash(name))}@beispiel.test')
            self.assertEqual(st, 400, name)
            self.assertIn('nicht erlaubt', j['fehler'], name)
        self.assertEqual(len(self.mails), 0)

    def test_ordinary_names_go_through(self):
        for i, name in enumerate(('Max Muster', 'Anna Marie Systemberg', 'Roots Meier', 'Admina Strator', 'Root Beer')):
            st, j, _ = self.register(name=name, mail=f'ok{i}@beispiel.test')
            self.assertEqual(st, 200, (name, j))
        self.assertEqual(len(self.mails), 5)

    def test_reserved_applies_also_on_confirm_not_as_code_oracle(self):
        # A reserved name is invalid on confirmation like a wrong name (no 500, same answer as a wrong code)
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': '000000', 'name': 'Admin Meier',
                                                                      'passwort': PW})
        self.assertEqual(st, 400)

    def test_name_text_messages_are_translated(self):
        # The messages from profil.name_text() also exist in English in texte_en.py (no German remainder)
        for name, expected in (('Max \u202eMuster', 'characters that are not allowed'), ('Max Mu' + '\u0301' * 4 + 'ster', 'combining')):
            st, j, _ = self.req('POST', '/api/registrieren', {'name': name, 'mail': 'a@beispiel.test', 'passwort': PW, 'captcha': self.captcha()},
                                kopf={'X-Sprache': 'en'})
            self.assertEqual(st, 400)
            self.assertIn(expected, j['fehler'])
            self.assertNotIn('enthält', j['fehler'])

    def test_english_message(self):
        st, j, _ = self.req('POST', '/api/registrieren', {'name': 'Admin Meier', 'mail': 'a@beispiel.test', 'passwort': PW,
                                                         'captcha': self.captcha()}, kopf={'X-Sprache': 'en'})
        self.assertEqual(st, 400)
        self.assertIn('not allowed', j['fehler'])


if __name__ == '__main__':
    unittest.main()
