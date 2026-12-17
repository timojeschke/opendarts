# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests zum Spam-Schutz (Sicherheitsprüfung): Budgets je IP-Gruppe, Reset-Budget für bestehende Konten, Captcha-Schwierigkeit
je IP-Gruppe, Honeypot, Mindestzeit, Anzeigenamen. Die Bilder und Kontingente der Trainingsdaten stehen in test_trainingsdaten.py.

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

import test_darts_api as basis
from test_darts_api import api
from test_registrierung import MailBasis, PW, loese


class TestIpGruppe(unittest.TestCase):
    def test_ipv4_24_ipv6_48(self):
        self.assertEqual(api.ip_gruppe('203.0.113.7'), '203.0.113.0/24')
        self.assertEqual(api.ip_gruppe('203.0.113.200'), api.ip_gruppe('203.0.113.7'))
        self.assertNotEqual(api.ip_gruppe('203.0.114.7'), api.ip_gruppe('203.0.113.7'))
        # IPv6 kommt als /64-Schlüssel aus ip_schluessel; die Gruppe ist das /48
        a, b = api.ip_schluessel('2001:db8:1:2::1'), api.ip_schluessel('2001:db8:1:ffff::9')
        self.assertEqual(api.ip_gruppe(a), '2001:db8:1::/48')
        self.assertEqual(api.ip_gruppe(a), api.ip_gruppe(b))
        self.assertNotEqual(api.ip_gruppe(a), api.ip_gruppe(api.ip_schluessel('2001:db8:2:2::1')))
        self.assertEqual(api.ip_gruppe(api.ip_schluessel('::ffff:203.0.113.7')), '203.0.113.0/24')
        self.assertEqual(api.ip_gruppe('kein-ip'), 'kein-ip')   # nie eine Ausnahme


class TestGruppenbudget(MailBasis):
    """Befund HOCH 3: Eine Quelle darf das globale Mailbudget nicht allein leeren."""

    def reg(self, i, ip):
        return self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@beispiel.test', **{'X-Real-IP': ip})

    def test_konstanten(self):
        self.assertEqual((api.MAIL_GRUPPE_REGISTRIERUNG_MAX, api.MAIL_GRUPPE_RESET_MAX, api.MAIL_JE_KONTO_RESET_MAX), (15, 6, 10))
        self.assertLess(api.MAIL_GRUPPE_REGISTRIERUNG_MAX, api.MAIL_GLOBAL_REGISTRIERUNG_MAX)
        self.assertLess(api.MAIL_GRUPPE_RESET_MAX, api.MAIL_GLOBAL_RESET_MAX)

    def test_eine_quelle_leert_das_globale_budget_nicht(self):
        with mock.patch.object(api, 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 5), mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 3):
            # Angreifer: viele erfundene Adressen, jede Anfrage von einer anderen IP desselben /24
            res = [self.reg(i, f'198.51.100.{10 + i}')[0] for i in range(6)]
            self.assertEqual(res, [200, 200, 200, 429, 429, 429])
            self.assertEqual(len(self.mails), 3)
            self.assertEqual(len(self.app.limits_mail.daten['mail:global:registrierung']), 3)   # das Budget ist nicht leer
            # echte Nutzer aus anderen Netzen kommen durch
            self.assertEqual(self.reg(20, '192.0.2.5')[0], 200)
            self.assertEqual(len(self.mails), 4)
            self.assertEqual(len(self.app.limits_mail.daten['mail:global:registrierung']), 4)

    def test_andere_gruppe_bleibt_frei_und_ipv6_48_zaehlt_zusammen(self):
        with mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 2):
            self.assertEqual(self.reg(1, '2001:db8:aaaa:1::1')[0], 200)
            self.assertEqual(self.reg(2, '2001:db8:aaaa:2::1')[0], 200)   # anderes /64, gleiches /48
            self.assertEqual(self.reg(3, '2001:db8:aaaa:3::1')[0], 429)
            self.assertEqual(self.reg(4, '2001:db8:bbbb:1::1')[0], 200)   # anderes /48

    def test_antwort_bei_gruppenlimit_ist_fuer_alle_gleich(self):
        # Keine Aufzählung: bekannte, unbekannte und vergebene Adresse bekommen am Gruppenlimit dieselbe Antwort
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        with mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 1):
            self.assertEqual(self.reg(1, '198.51.100.1')[0], 200)
            a = self.registrieren(name='Neu Zwei', mail='lena@beispiel.test', **{'X-Real-IP': '198.51.100.2'})
            b = self.registrieren(name='Neu Drei', mail='frei@beispiel.test', **{'X-Real-IP': '198.51.100.3'})
        self.assertEqual(a[:2], b[:2])
        self.assertEqual(a[0], 429)

    def test_reset_gruppe_zaehlt_bekannt_und_unbekannt_gleich(self):
        self.konto_mit_mail()
        with mock.patch.object(api, 'MAIL_GRUPPE_RESET_MAX', 3):
            ip = lambda n: {'X-Real-IP': f'198.51.100.{n}'}
            res = [self.vergessen(k, **ip(i + 1)) for i, k in enumerate(('nobody', 'lena', 'noch.einer', 'lena', 'x@beispiel.test'))]
        self.assertEqual([r[0] for r in res], [200, 200, 200, 429, 429])
        self.assertEqual(len(self.mails), 1)   # zweite „lena“-Anfrage kam vor dem Gruppenlimit durch, die vierte nicht
        self.assertEqual(res[3][:2], res[4][:2])   # bekannte und unbekannte Kennung: gleiche Antwort
        self.assertEqual(len(self.app.limits_mail.daten['mail:global:reset']), 1)   # der SMTP-Deckel zählt nur versendete Mails (einmal „lena“)

    def test_reset_hat_kein_globales_spam_budget_mehr(self):
        # Nachprüfung (H1): Viele Netze leeren nichts, was den Reset anderer Konten sperrt
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        self.konto_mit_mail('anna', 'anna@beispiel.test', anzeige='Anna Muster')
        self.assertFalse(hasattr(api, 'MAIL_GLOBAL_RESET_KONTO_MAX'))
        for i in range(60):   # 60 Netze fragen je 6mal nach erfundenen Kennungen: weit über dem alten Limit von 40
            for j in range(api.MAIL_GRUPPE_RESET_MAX):
                self.assertEqual(self.vergessen(f'gibt.es.nicht{i}.{j}', **{'X-Real-IP': f'2001:db8:{i}::1'})[:2], (200, {'ok': True}))
        self.assertNotIn('mail:global:reset', self.app.limits_mail.daten)   # unbekannte Kennungen zählen gegen kein globales Budget
        self.assertEqual(self.vergessen('anna', **{'X-Real-IP': '192.0.2.1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)   # und die echte Reset-Mail geht raus

    def test_viele_netze_sperren_den_reset_eines_kontos_nicht_fuer_den_besitzer(self):
        # M1: Je (Konto, Netz) 3 Mails, dazu ein höherer Konto-Deckel; ein Fremder aus einem anderen Netz verbraucht den Besitzer-Zähler nicht
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        fremd = {'X-Real-IP': '203.0.113.5'}
        for _ in range(5):
            self.assertEqual(self.vergessen('lena', **fremd)[0], 200)
        self.assertEqual(len(self.mails), 1)   # 60-s-Regel: nur die erste Mail; der Zähler (Konto, fremdes Netz) ist nun voll
        self.alter_code('passwort')
        self.assertEqual(self.vergessen('lena', **{'X-Real-IP': '198.51.100.7'})[0], 200)   # der Besitzer aus seinem Netz
        self.assertEqual(len(self.mails), 2)
        self.assertEqual(len(self.app.limits_eingabe.daten['mk:lena:198.51.100.0/24']), 1)
        self.assertEqual(len(self.app.limits_eingabe.daten['mk:lena:203.0.113.0/24']), 3)

    def test_konto_deckel_ueber_alle_netze(self):
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        with mock.patch.object(api, 'MAIL_JE_KONTO_RESET_MAX', 2):
            for i in range(4):
                self.alter_code('passwort')
                self.assertEqual(self.vergessen('lena', **{'X-Real-IP': f'2001:db8:{i}::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)   # still verzichtet, gleiche Antwort

    def test_smtp_deckel_gibt_503_und_warnt_einmal_je_stunde(self):
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        zeilen = []
        with mock.patch.object(api, 'MAIL_GLOBAL_RESET_MAX', 1), mock.patch.object(api.Handler, 'protokoll', lambda s, z: zeilen.append(z)):
            self.assertEqual(self.vergessen('lena')[0], 200)
            for kennung in ('lena', 'nobody', 'lena@beispiel.test', 'x@beispiel.test'):
                st, j, _ = self.vergessen(kennung)
                self.assertEqual(st, 503, kennung)
                self.assertIn('Mailversand', j['fehler'])
        warn = [z for z in zeilen if 'WARNUNG' in z]
        self.assertEqual(len(warn), 1)
        self.assertNotIn('lena', warn[0])   # keine Adresse im Log

    def test_gruppen_und_adresszaehler_sind_je_netz(self):
        # m:reset: je (Netz, Kennung): eine Fremdanfrage mit derselben Kennung aus anderem Netz verbraucht die Zähler des Besitzers nicht
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        for _ in range(4):
            self.vergessen('lena', **{'X-Real-IP': '203.0.113.5'})
        self.assertNotIn('m:reset:198.51.100.0/24:lena', self.app.limits_eingabe.daten)
        self.assertEqual(len(self.app.limits_eingabe.daten['m:reset:203.0.113.0/24:lena']), 3)

    def test_gleiche_rechenzeit_gleicher_schreibzugriff_bei_gruppenlimit(self):
        # Das Gruppenlimit greift vor jeder Verzweigung nach Konto/Adresse: beide Wege schreiben genau einmal (Attrappe oder Code)
        self.konto_mit_mail()
        with self.schreibzugriffe() as sql:
            self.vergessen('lena', **{'X-Real-IP': '198.51.100.1'})
            bekannt = len(sql)
            self.vergessen('keiner.da', **{'X-Real-IP': '198.51.100.2'})
            unbekannt = len(sql) - bekannt
        self.assertEqual((bekannt, unbekannt), (1, 1))


    def test_mc_konto_deckel_warnt_einmal_je_stunde_und_konto_ohne_klartext(self):
        # M-C: Wer den Konto-Deckel sieht, muss es erfahren (Warnlog), ohne Konto oder Adresse im Klartext
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        self.konto_mit_mail('anna', 'anna@beispiel.test', anzeige='Anna Muster')
        zeilen = []
        with mock.patch.object(api, 'MAIL_JE_KONTO_RESET_MAX', 2), mock.patch.object(api.Handler, 'protokoll', lambda s, z: zeilen.append(z)):
            for i in range(5):
                self.alter_code('passwort')
                self.assertEqual(self.vergessen('lena', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})[:2], (200, {'ok': True}))
            self.assertEqual(len([z for z in zeilen if 'konto-deckel' in z]), 1)   # einmal, nicht je Anfrage
            self.alter_code('passwort')
            self.assertEqual(self.vergessen('anna', **{'X-Real-IP': '2001:db8:9::1'})[0], 200)   # anderes Konto: keine Warnung, Deckel nicht erreicht
            self.assertEqual(len([z for z in zeilen if 'konto-deckel' in z]), 1)
            self.assertEqual(len(self.mails), 3)   # 2 für lena, 1 für anna
        warn = [z for z in zeilen if 'konto-deckel' in z][0]
        self.assertIn('WARNUNG', warn)
        self.assertIn('konto=' + self.app.konto_hash('lena'), warn)   # N-1: stabiler HMAC statt Tagessalz
        self.assertNotIn('lena', warn.replace(self.app.konto_hash('lena'), ''))
        self.assertNotIn('beispiel', warn)

    def test_r2_deckel_150_warnschwelle_100(self):
        self.assertEqual((api.MAIL_GLOBAL_REGISTRIERUNG_MAX, api.MAIL_GLOBAL_RESET_MAX, api.MAIL_WARN_SCHWELLE), (150, 150, 100))
        self.assertEqual((api.MAIL_JE_DOMAIN_NETZ_MAX, api.MAIL_JE_DOMAIN_MAX), (10, 60))   # M-1: je (Domain, Netz) und über alle Netze
        self.assertFalse(hasattr(api, 'MAIL_JE_FREEMAILER_MAX'))   # M-1: Freemailer haben keine Domain-Grenze, nur den globalen Deckel
        for d in ('gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com', 'gmx.de', 'gmx.net',
                  'web.de', 't-online.de', 'yahoo.com', 'yahoo.de', 'posteo.de', 'mailbox.org'):
            self.assertIn(d, api.FREEMAILER)

    def test_m2_freemailer_liste_erweitert(self):
        for d in ('outlook.de', 'hotmail.de', 'live.de', 'freenet.de', 'gmx.at', 'gmx.ch', 'gmx.com', 'yahoo.co.uk', 'proton.me',
                  'protonmail.com', 'aol.com', 'online.de', '1und1.de', 'arcor.de', 'vodafone.de'):
            self.assertIn(d, api.FREEMAILER)
        self.assertEqual(len(api.FREEMAILER), 33)

    def test_r2_warnlog_bei_schwelle_einmal_je_stunde_ohne_adresse(self):
        zeilen = []
        with mock.patch.object(api, 'MAIL_WARN_SCHWELLE', 2), mock.patch.object(api.Handler, 'protokoll', lambda s, z: zeilen.append(z)):
            for i in range(4):
                self.assertEqual(self.reg(i, f'2001:db8:{i + 1}::1')[0], 200)
                if i < 2:
                    self.assertEqual([z for z in zeilen if 'WARNUNG' in z], [], i)   # vor der Schwelle still
        warn = [z for z in zeilen if 'WARNUNG' in z]
        self.assertEqual(len(warn), 1)   # ab der Schwelle einmal, trotz weiterer Mails
        self.assertIn('registrierung', warn[0])
        self.assertNotIn('beispiel.test', warn[0])
        self.assertEqual(len(self.mails), 4)   # die Warnung sperrt nichts

    def test_m1_grenze_je_domain_und_netz_still(self):
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 2):
            for i in range(4):   # ein Netz
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@firma.test', **basis.FEST)[:2], (200, {'ok': True}))
            self.assertEqual(len(self.mails), 2)   # danach still keine Mail, gleiche Antwort
            self.assertEqual(self.registrieren(name='Neu Anders', mail='x@andere.test', **basis.FEST)[:2], (200, {'ok': True}))
            self.assertEqual(len(self.mails), 3)   # andere Domain unberührt
            self.assertEqual(self.registrieren(name='Neu Netz', mail='q@firma.test', **{'X-Real-IP': '2001:db8:9::1'})[:2], (200, {'ok': True}))
            self.assertEqual(len(self.mails), 4)   # anderes Netz, dieselbe Domain: eigene Grenze je Netz

    def test_m1_grenze_je_domain_ueber_alle_netze(self):
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 3):
            for i in range(6):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@firma.test', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 3)

    def test_m1_domain_mit_bestaetigtem_konto_ist_ausgenommen(self):
        self.konto_mit_mail('lena', 'lena@firma.test')
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 2), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            for i in range(4):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@firma.test', **basis.FEST)[:2], (200, {'ok': True}))
                self.alter_code()
        self.assertEqual(len(self.mails), 4)   # kein Limit: die Firma ist bekannt

    def test_n1_grenze_warnt_einmal_je_domain_ohne_adresse(self):
        zeilen = []
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1), mock.patch.object(api.Handler, 'protokoll', lambda s, z: zeilen.append(z)):
            for i in range(4):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@firma.test', **basis.FEST)[:2], (200, {'ok': True}))
            self.assertEqual(self.registrieren(name='Neu Anders', mail='x@andere.test', **basis.FEST)[:2], (200, {'ok': True}))
        warn = [z for z in zeilen if 'Mail-Grenze erreicht' in z]
        self.assertEqual(len(warn), 1)   # drei abgewiesene Mails, eine Zeile
        self.assertIn('zweck=registrierung domain=firma.test', warn[0])
        self.assertNotIn('@', warn[0])
        self.assertNotRegex(warn[0], r'p\d')
        with mock.patch.object(api.time, 'monotonic', return_value=time.monotonic() + api.MAIL_FENSTER + 1), \
                mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1), mock.patch.object(api.Handler, 'protokoll', lambda s, z: zeilen.append(z)):
            self.registrieren(name='Neu Spaet', mail='s@firma.test', **basis.FEST)
            self.registrieren(name='Neu Spaet2', mail='s2@firma.test', **basis.FEST)
        self.assertEqual(len([z for z in zeilen if 'Mail-Grenze erreicht' in z]), 2)   # im nächsten Fenster wieder eine

    def test_n1_freigeschaltete_domain_wird_nicht_gedrosselt(self):
        with mock.patch.object(api, 'MAIL_DOMAINS_FREI', frozenset({'verein.test'})), \
                mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 1), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            for i in range(4):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@verein.test', **basis.FEST)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 4)

    def test_n1_env_domains_klein_und_ungueltige_entfallen(self):
        puffer = io.StringIO()
        with mock.patch.dict(os.environ, {'DARTS_D_TEST': ' Verein.TEST, ,x@y.test,kein domain,a..b,gut-1.de'}), contextlib.redirect_stderr(puffer):
            self.assertEqual(api.env_domains('D_TEST'), frozenset({'verein.test', 'gut-1.de'}))
        self.assertIn('DARTS_D_TEST', puffer.getvalue())
        self.assertNotIn('x@y.test', puffer.getvalue())
        self.assertEqual(api.env_domains('FEHLT_TEST'), frozenset())

    def test_n2_neuer_freemailer_wird_nicht_gedrosselt(self):
        for d in ('mail.de', 'ymail.com', 'msn.com'):
            self.assertIn(d, api.FREEMAILER)
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 1), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            for i in range(4):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@mail.de', **basis.FEST)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 4)

    def test_m1_freemailer_ohne_domain_grenze(self):
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 1), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            for i in range(4):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@gmail.com', **basis.FEST)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 4)   # nur der globale Deckel und das Netzbudget gelten

    def test_m1_domain_abfrage_nutzt_index(self):
        db = self.app.db()
        try:
            plan = ' '.join(str(tuple(z)) for z in db.execute(api.KONTEN_DOMAIN_SQL.replace('SELECT 1', 'EXPLAIN QUERY PLAN SELECT 1', 1), ('@firma.test',)))
        finally:
            db.close()
        self.assertIn('konten_maildomain', plan)
        self.assertNotIn('SCAN', plan)

    def test_m1_reset_ist_nicht_domain_begrenzt(self):
        self.konto_mit_mail('lena', 'lena@firma.test')
        self.konto_mit_mail('anna', 'anna@firma.test', anzeige='Anna Muster')
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 1), mock.patch.object(api, 'MAIL_JE_DOMAIN_NETZ_MAX', 1):
            self.assertEqual(self.vergessen('lena', **{'X-Real-IP': '2001:db8:1::1'})[:2], (200, {'ok': True}))
            self.assertEqual(self.vergessen('anna', **{'X-Real-IP': '2001:db8:2::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)   # Konto bestätigt, Domain bekannt

    def test_r2_domain_zaehler_liegen_in_verdraengender_tabelle(self):
        self.reg(1, '2001:db8:1::1')
        self.assertTrue(any(k.startswith('md:') for k in self.app.limits_eingabe_gesamt.daten))
        self.assertFalse(any(k.startswith('md:') for k in self.app.limits_mail.daten))

    def test_mb_adresszaehler_je_netz_fremde_netze_sperren_den_inhaber_nicht(self):
        # M-B: Der Zähler je Adresse gilt je (Adresse, Netz): Wer dieselbe Adresse aus einem anderen Netz mehrfach eingibt, verbraucht die
        # Mails des Inhabers aus seinem Netz nicht.
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        fremd, eigen = '203.0.113.5', '198.51.100.7'
        for i in range(api.MAIL_JE_ADRESSE_MAX + 2):
            self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail='lena@beispiel.test', **{'X-Real-IP': fremd})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)   # im fremden Netz nach drei Mails still
        self.assertEqual(self.registrieren(name='Neu Inhaber', mail='lena@beispiel.test', **{'X-Real-IP': eigen})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX + 1)   # der Inhaber bekommt seine Mail
        self.assertIn('m:registrierung:' + api.ip_gruppe(eigen) + ':lena@beispiel.test', self.app.limits_eingabe.daten)
        self.assertNotIn('m:registrierung:lena@beispiel.test', self.app.limits_eingabe.daten)   # nie ohne Netzbezug

    def test_mb_deckel_je_adresse_ueber_alle_netze(self):
        # M-B: Ein höherer Deckel je Adresse über alle Netze begrenzt trotzdem die Mails an eine fremde Adresse
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_GESAMT_MAX', 2):
            for i in range(4):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail='lena@beispiel.test', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)   # still verzichtet, gleiche Antwort
        self.assertGreater(api.MAIL_JE_ADRESSE_GESAMT_MAX, api.MAIL_JE_ADRESSE_MAX)

    def test_mb_registrierung_global_nur_smtp_deckel_warnt_einmal(self):
        # M-B: Das globale Budget ist nur ein SMTP-Deckel auf versendete Mails: 503 und ein Warnlog je Stunde, ohne Adresse. Er ist so hoch,
        # dass wenige Netze ihn nicht füllen (4 Netze à MAIL_GRUPPE_REGISTRIERUNG_MAX bleiben darunter).
        self.assertGreaterEqual(api.MAIL_GLOBAL_REGISTRIERUNG_MAX, 4 * api.MAIL_GRUPPE_REGISTRIERUNG_MAX * 2)   # R2: Deckel 150 statt 500
        zeilen = []
        with mock.patch.object(api, 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 2), mock.patch.object(api.Handler, 'protokoll', lambda s, z: zeilen.append(z)):
            for i in range(2):
                self.assertEqual(self.reg(i, f'2001:db8:{i + 1}::1')[0], 200)
            for i in range(2, 5):
                st, j, _ = self.reg(i, f'2001:db8:{i + 1}::1')
                self.assertEqual(st, 503)
                self.assertIn('Mailversand', j['fehler'])
            self.assertEqual(len(self.mails), 2)
        warn = [z for z in zeilen if 'WARNUNG' in z]
        self.assertEqual(len(warn), 1)
        self.assertNotIn('beispiel.test', warn[0])   # keine Adresse im Log

    def test_ma_eingabe_flut_verdraengt_nur_eigene_eintraege(self):
        # M-A: Die Zähler je Eingabe (m:…) liegen in einer eigenen, verdrängenden Tabelle. Eine Flut neuer Eingaben aus vielen Netzen
        # füllt weder die Tabelle der Konto-Zähler und SMTP-Deckel noch sperrt sie Mail-Wege.
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        self.assertIsInstance(self.app.limits_eingabe, api.VerdraengenderZaehler)
        self.assertIsNot(self.app.limits_eingabe, self.app.limits_mail)
        self.app.limits_eingabe.max_schluessel = 4
        self.assertEqual(self.vergessen('lena', **{'X-Real-IP': '198.51.100.7'})[0], 200)
        self.assertEqual(len(self.mails), 1)
        for i in range(12):   # 12 neue Eingaben aus 12 Netzen: mehr als die Tabelle fasst
            self.assertEqual(self.vergessen(f'fremd{i}', **{'X-Real-IP': f'2001:db8:{i}::1'})[0], 200)
        self.assertLessEqual(len(self.app.limits_eingabe.daten), 4)   # verdrängt, nie voll
        self.assertFalse(any(k.startswith(('m:', 'mk:')) for k in self.app.limits_mail.daten))   # R1: auch mk: liegt in der verdrängenden Tabelle
        self.assertIn('mkc:lena', self.app.limits_mail.daten)   # Konto-Deckel und SMTP-Deckel bleiben
        self.assertEqual(len(self.app.limits_mail.daten['mail:global:reset']), 1)
        self.alter_code('passwort')
        self.assertEqual(self.vergessen('lena', **{'X-Real-IP': '203.0.113.9'})[0], 200)   # der Besitzer kommt weiter durch
        self.assertEqual(len(self.mails), 2)
        self.assertEqual(self.registrieren(name='Neu Person', mail='neu@beispiel.test')[0], 200)   # auch die Registrierung
        self.assertEqual(len(self.mails), 3)


class TestVerdraengung(MailBasis):
    """H-1: Alle Zähler, die ein Fremder mit neuen Netzen füllen kann, verdrängen den ältesten Schlüssel, statt neue Besucher abzuweisen."""

    def fluten(self, tabelle, praefix):
        for i in range(tabelle.max_schluessel + 1):   # 50001 neue Schlüssel (je ein neues /64-Netz)
            tabelle.erlaubt(f'{praefix}2001:db8:{i:x}::', 3600, 5)
        self.assertLessEqual(len(tabelle.daten), tabelle.max_schluessel)

    def test_tabellen_sind_verdraengend(self):
        for t in (self.app.limits_captcha, self.app.limits_code, self.app.limits_ip_mail, self.app.limits_eingabe):
            self.assertIsInstance(t, api.VerdraengenderZaehler)
        self.assertEqual(self.app.limits_captcha.max_schluessel, api.ZAEHLER_MAX_CAPTCHA)
        self.assertEqual(self.app.limits_code.max_schluessel, api.ZAEHLER_MAX_CODE)
        self.assertEqual(self.app.limits_ip_mail.max_schluessel, api.ZAEHLER_MAX_MAIL)

    def test_captcha_flut_sperrt_keinen_neuen_besucher(self):
        self.fluten(self.app.limits_captcha, 'cap:')
        st, j, _ = self.req('GET', '/api/captcha', kopf={'X-Real-IP': '2001:db8:ffff:1::1'})
        self.assertEqual(st, 200)
        self.assertIn('challenge', j)

    def test_code_flut_sperrt_keine_code_eingabe(self):
        self.fluten(self.app.limits_code, 'cp:')
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': '000000'}, kopf={'X-Real-IP': '2001:db8:ffff:2::1'})[0], 400)   # nicht 429

    def test_registrierung_und_reset_nach_flut(self):
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        self.fluten(self.app.limits_ip_mail, 'reg:')
        self.fluten(self.app.limits_ip_mail, 'pv:')
        self.fluten(self.app.limits_eingabe, 'm:registrierung:')
        self.assertEqual(self.registrieren(name='Neu Person', mail='neu@beispiel.test', **{'X-Real-IP': '2001:db8:ffff:3::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)
        self.assertEqual(self.vergessen('lena', **{'X-Real-IP': '2001:db8:ffff:4::1'})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)

    def test_reg_pv_ma_liegen_nicht_in_limits_mail(self):
        self.registrieren(name='Neu Person', mail='neu@beispiel.test')
        self.vergessen('lena')
        for k in ('reg:', 'pv:', 'ma:'):
            self.assertFalse(any(x.startswith(k) for x in self.app.limits_mail.daten), k)
        self.assertTrue(any(x.startswith('reg:') for x in self.app.limits_ip_mail.daten))
        self.assertTrue(any(x.startswith('pv:') for x in self.app.limits_ip_mail.daten))
        self.assertTrue(any(x.startswith('ma:') for x in self.app.limits_eingabe_gesamt.daten))


class TestVerdraengungHebtGrenzeNichtAuf(MailBasis):
    """Review MEDIUM: Eine Flut neuer Netze darf die Grenzen über alle Netze (ma:, md:, mdw:) nicht zurücksetzen."""

    def test_netzflut_verdraengt_keine_adress_und_domaingrenze(self):
        gesamt = self.app.limits_eingabe_gesamt
        self.assertNotIsInstance(gesamt, api.VerdraengenderZaehler)
        for _ in range(api.MAIL_JE_ADRESSE_GESAMT_MAX):
            self.assertTrue(gesamt.erlaubt('ma:registrierung:opfer@beispiel.test', api.MAIL_FENSTER, api.MAIL_JE_ADRESSE_GESAMT_MAX))
        self.assertFalse(gesamt.erlaubt('ma:registrierung:opfer@beispiel.test', api.MAIL_FENSTER, api.MAIL_JE_ADRESSE_GESAMT_MAX))
        netze = self.app.limits_eingabe
        netze.max_schluessel = 4
        for i in range(50):   # Netz-Flut füllt nur die Netz-Tabelle
            netze.erlaubt(f'm:registrierung:2001:db8:{i:x}::/48:x@beispiel.test', api.MAIL_FENSTER, 3)
        self.assertLessEqual(len(netze.daten), 4)
        self.assertFalse(gesamt.erlaubt('ma:registrierung:opfer@beispiel.test', api.MAIL_FENSTER, api.MAIL_JE_ADRESSE_GESAMT_MAX))   # Grenze hält

    def test_volle_gesamt_tabelle_weist_neue_schluessel_ab_statt_aktive_zu_loeschen(self):
        gesamt = api.Zaehler(3)
        for k in ('a', 'b', 'c'):
            self.assertTrue(gesamt.erlaubt(k, api.MAIL_FENSTER, 1))
        self.assertFalse(gesamt.erlaubt('neu', api.MAIL_FENSTER, 1))   # fail closed
        self.assertNotIn('neu', gesamt.daten)
        for k in ('a', 'b', 'c'):
            self.assertFalse(gesamt.erlaubt(k, api.MAIL_FENSTER, 1))   # aktive Grenzen bleiben

    def test_abgelaufene_eintraege_geben_platz_frei(self):
        gesamt = api.Zaehler(2)
        gesamt.erlaubt('alt1', api.MAIL_FENSTER, 1)
        gesamt.erlaubt('alt2', api.MAIL_FENSTER, 1)
        with mock.patch('time.monotonic', return_value=time.monotonic() + api.MAIL_FENSTER + 1):
            self.assertTrue(gesamt.erlaubt('neu', api.MAIL_FENSTER, 1))
        self.assertEqual(set(gesamt.daten), {'neu'})

    def test_versuche_ohne_mail_zaehlen_nicht_in_gesamt(self):
        # M1/M3: Ist die Netz-Grenze der Adresse erreicht, geht keine Mail raus; ma:, md: und mdn: legen dann keinen Schlüssel an.
        gesamt = self.app.limits_eingabe_gesamt
        netz = api.ip_gruppe(basis.FEST['X-Real-IP'])
        for _ in range(api.MAIL_JE_ADRESSE_MAX):
            self.app.limits_eingabe.erlaubt(f'm:registrierung:{netz}:opfer@beispiel.test', api.MAIL_FENSTER, api.MAIL_JE_ADRESSE_MAX)
        for i in range(5):
            self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail='opfer@beispiel.test', **basis.FEST)[:2], (200, {'ok': True}))
        self.assertEqual(self.mails, [])
        self.assertEqual(gesamt.daten, {})   # nichts gezählt: die Adresse der anderen ist nicht auszubrennen
        # Ein tatsächlicher Versand zählt dagegen, auch die Domain:
        self.assertEqual(self.registrieren(name='Neu Person', mail='frei@beispiel.test', **basis.FEST)[0], 200)
        self.assertEqual(len(self.mails), 1)
        self.assertEqual(len(gesamt.daten['ma:registrierung:frei@beispiel.test']), 1)
        self.assertEqual(len(gesamt.daten['md:registrierung:beispiel.test']), 1)

    def test_domaingrenze_warnt_weiter_bei_versand_zaehlung(self):
        zeilen = []
        with mock.patch.object(api, 'MAIL_JE_DOMAIN_MAX', 2), mock.patch.object(api.Handler, 'protokoll', lambda s, z: zeilen.append(z)):
            for i in range(4):
                self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@fantasie-domain.example.org', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})
        self.assertEqual(len(self.mails), 2)
        self.assertEqual(len([z for z in zeilen if 'Mail-Grenze erreicht' in z]), 1)   # einmal je Domain und Stunde
        self.assertNotIn('p0@', ''.join(zeilen))

    def test_volle_gesamt_tabelle_gleiche_antwort_keine_mail_logzeile_einmal(self):
        # L3/M2: Voll und nicht abgelaufen: neue Adresse bekommt dieselbe Antwort, keine Mail, eine Logzeile je Stunde ohne Adresse.
        gesamt = self.app.limits_eingabe_gesamt
        gesamt.max_schluessel = 2
        gesamt.erlaubt('ma:registrierung:a@beispiel.test', api.MAIL_FENSTER, 10)
        gesamt.erlaubt('ma:registrierung:b@beispiel.test', api.MAIL_FENSTER, 10)
        zeilen = []
        with mock.patch.object(api.Handler, 'protokoll', lambda s, z: zeilen.append(z)):
            for i in range(3):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'neu{i}@beispiel.test')[:2], (200, {'ok': True}))
        self.assertEqual(self.mails, [])
        voll = [z for z in zeilen if 'über alle Netze voll' in z]
        self.assertEqual(len(voll), 1)
        self.assertNotIn('beispiel.test', voll[0])
        self.assertEqual(set(gesamt.daten), {'ma:registrierung:a@beispiel.test', 'ma:registrierung:b@beispiel.test'})   # nichts verdrängt

    def test_gmail_punktvarianten_zaehlen_gleich(self):
        z = api.mail_zaehlschluessel
        gleich = {z(m) for m in ('tom.fantasie@gmail.com', 't.i.m.o.fantasie@gmail.com', 'Tom.Fantasie+x@GMail.com', 'timofantasie@googlemail.com')}
        self.assertEqual(gleich, {'timofantasie@gmail.com'})
        self.assertEqual(z('a.b@beispiel.test'), 'a.b@beispiel.test')   # andere Domains behalten Punkte
        self.assertNotEqual(z('a.b@outlook.com'), z('ab@outlook.com'))

    def test_gmail_varianten_teilen_eine_grenze_adresse_bleibt_unveraendert(self):
        varianten = ['m.a.x.fantasie@gmail.com', 'max.fantasie+a@gmail.com', 'maxfantasie@googlemail.com', 'max.fantasie@gmail.com']
        codes = [self.registrieren(name=f'Neu Person{i}', mail=m, **basis.FEST)[0] for i, m in enumerate(varianten)]
        self.assertEqual(codes, [200] * 4)
        self.assertEqual(len(self.mails), 3)   # die vierte Variante trifft die Grenze je (Adresse, Netz)
        self.assertEqual([m['To'] for m in self.mails], varianten[:3])   # versendet wird die Adresse unverändert


class TestEnvGrenzwerte(unittest.TestCase):
    """Grenzwerte kommen optional aus DARTS_<NAME>; der Betrieb setzt eigene Werte, ohne dass sie im Repo stehen."""

    def test_helfer(self):
        with mock.patch.dict(os.environ, {'DARTS_X_TEST': '42', 'DARTS_Y_TEST': 'abc', 'DARTS_Z_TEST': '-3', 'DARTS_N_TEST': ' 0 '}):
            self.assertEqual(api.env_zahl('X_TEST', 7), 42)
            self.assertEqual(api.env_zahl('Y_TEST', 7), 7)   # keine Zahl: Standard
            self.assertEqual(api.env_zahl('Z_TEST', 7), 7)   # negativ: Standard
            self.assertEqual(api.env_zahl('N_TEST', 7, minimum=0), 0)   # null nur, wenn der Wert es ausdrücklich erlaubt
            self.assertEqual(api.env_zahl('N_TEST', 7), 7)   # Standardgrenze: ein Limit von 0 sperrte den Weg für alle, also mindestens 1
            self.assertEqual(api.env_zahl('FEHLT_TEST', 7), 7)

    def wert(self, name, env):
        pfad = os.path.dirname(os.path.abspath(api.__file__))
        r = subprocess.run([sys.executable, '-I', '-c', f'import sys; sys.path.insert(0, {pfad!r}); import darts_api as a; print(a.{name})'],
                           env={'PATH': os.environ.get('PATH', ''), **env}, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        return int(r.stdout.strip())

    def test_modulwerte_aus_der_umgebung(self):
        self.assertEqual(self.wert('CAPTCHA_MAX', {}), 120000)
        self.assertEqual(self.wert('CAPTCHA_MAX', {'DARTS_CAPTCHA_MAX': '50000'}), 50000)   # R4: ab 10000 gültig
        self.assertEqual(self.wert('MAIL_GLOBAL_RESET_MAX', {'DARTS_MAIL_GLOBAL_RESET_MAX': 'x'}), 150)
        for n in ('REGISTRIERUNG_IP_MAX', 'VERGESSEN_IP_MAX', 'MAIL_JE_ADRESSE_MAX', 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 'MAIL_GLOBAL_RESET_MAX',
                  'MAIL_JE_KONTO_RESET_MAX', 'MAIL_WARN_SCHWELLE', 'MAIL_JE_DOMAIN_NETZ_MAX', 'MAIL_JE_DOMAIN_MAX', 'MAIL_JE_ADRESSE_GESAMT_MAX', 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 'MAIL_GRUPPE_RESET_MAX', 'CAPTCHA_IP_MAX', 'CAPTCHA_STUFE_ABSTAND',
                  'CAPTCHA_STUFEN_MAX', 'CAPTCHA_GRUPPE_MAX', 'CAPTCHA_MIN_MS', 'TD_FEHL_MAX'):
            ok = {'CAPTCHA_MAX': 12345, 'CAPTCHA_STUFEN_MAX': 5}.get(n, 123)   # innerhalb der Grenzen (CAPTCHA_MAX ab 10000, Stufen bis 6)
            self.assertEqual(self.wert(n, {'DARTS_' + n: str(ok)}), ok, n)

    def test_grenzen_je_wert_fallen_auf_den_standard_zurueck(self):
        # R4: Werte außerhalb sinnvoller Grenzen (auch kaputte) gelten nie; der Standard bleibt wirksam
        for n, schlecht, standard in (('CAPTCHA_STUFE_ABSTAND', '0', 10), ('CAPTCHA_MAX', '9999', 120000), ('CAPTCHA_MIN_MS', '8001', 3000),
                                      ('MAIL_JE_ADRESSE_MAX', '0', 3), ('CAPTCHA_GRUPPE_MAX', '0', 300), ('TD_FEHL_MAX', 'viele', 20),
                                      ('CAPTCHA_STUFEN_MAX', '9', 2), ('CAPTCHA_MAX', '2000001', 120000), ('MAIL_GLOBAL_RESET_MAX', '10001', 150),
                                      ('CAPTCHA_GRUPPE_MAX', '99999999', 300), ('MAIL_JE_DOMAIN_MAX', '10001', 60)):
            self.assertEqual(self.wert(n, {'DARTS_' + n: schlecht}), standard, n)
        for n, gut in (('CAPTCHA_STUFE_ABSTAND', 1), ('CAPTCHA_MAX', 10000), ('CAPTCHA_MIN_MS', 8000), ('CAPTCHA_MIN_MS', 0), ('MAIL_JE_ADRESSE_MAX', 1), ('CAPTCHA_MAX', 2000000), ('MAIL_GLOBAL_RESET_MAX', 10000)):
            self.assertEqual(self.wert(n, {'DARTS_' + n: str(gut)}), gut, n)   # Randwerte gelten

    def test_warnung_nennt_nur_den_namen_nie_den_wert(self):
        puffer = io.StringIO()
        with mock.patch.dict(os.environ, {'DARTS_W_TEST': 'geheimwert4711', 'DARTS_V_TEST': '4', 'DARTS_U_TEST': '8'}), contextlib.redirect_stderr(puffer):
            self.assertEqual(api.env_zahl('W_TEST', 7, 5, 10), 7)   # keine Zahl
            self.assertEqual(api.env_zahl('V_TEST', 7, 5, 10), 7)   # unter dem Minimum
            self.assertEqual(api.env_zahl('U_TEST', 7, 5, 10), 8)   # gültig: keine Warnung
            self.assertEqual(api.env_zahl('FEHLT_TEST', 7, 5, 10), 7)   # nicht gesetzt: keine Warnung
        zeilen = puffer.getvalue().splitlines()
        self.assertEqual(len(zeilen), 2)
        self.assertTrue(all(z.startswith('WARNUNG') for z in zeilen))
        self.assertIn('DARTS_W_TEST', zeilen[0])
        self.assertIn('DARTS_V_TEST', zeilen[1])
        self.assertNotIn('geheimwert4711', puffer.getvalue())
        self.assertNotRegex(zeilen[1], r'\b4\b')   # auch kein gültig aussehender Zahlenwert

    def test_startlog_nennt_die_wirksamen_grenzwerte_einmal(self):
        text = api.grenzwerte_text()
        for n in ('CAPTCHA_MAX', 'CAPTCHA_MIN_MS', 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 'MAIL_JE_DOMAIN_NETZ_MAX', 'MAIL_JE_DOMAIN_MAX', 'TD_FEHL_MAX'):
            self.assertIn(f'{n}={getattr(api, n)}', text)
        puffer = io.StringIO()
        dienst = mock.Mock()
        dienst.serve_forever.side_effect = KeyboardInterrupt
        with mock.patch.object(api, 'baue_app', return_value=mock.Mock(db_pfad='x')), mock.patch.object(api, 'server', return_value=dienst), \
                mock.patch.dict(os.environ, {'DARTS_API_PORT': '1'}), contextlib.redirect_stderr(puffer):
            self.assertEqual(api.main(['dienst']), 0)
        self.assertEqual(puffer.getvalue().count('Grenzwerte:'), 1)
        self.assertIn('CAPTCHA_MAX=', puffer.getvalue())


class TestKontoHash(MailBasis):
    """N-1: Der Konto-Hash im Warnlog ist ein stabiler HMAC (Server-Schlüssel und Tag): Der Admin löst ihn per CLI auf, das Log verrät den Namen nicht."""

    def test_stabil_ueber_neustart_verschieden_je_name_und_tag(self):
        h = self.app.konto_hash('lena')
        self.assertRegex(h, r'^[0-9a-f]{12}$')
        app2 = api.App(self.db, [basis.ORIGIN], basis.ORIGIN, cookie_secure=False)
        self.assertEqual(app2.konto_hash('lena'), h)   # der Schlüssel bleibt über den Neustart
        self.assertNotEqual(self.app.konto_hash('anna'), h)
        self.assertNotEqual(self.app.konto_hash('lena', tag='2026-12-11'), self.app.konto_hash('lena', tag='2026-12-12'))
        self.assertNotIn(self.app.schluessel.hex()[:12], h + self.app.konto_hash('lena', tag='2026-01-01'))
        self.assertNotEqual(h, hashlib.sha256(b'lena').hexdigest()[:12])   # mit Schlüssel: nicht mit einer Namensliste umkehrbar

    def test_tag_ist_der_utc_tag(self):
        jetzt = time.time()
        self.assertEqual(self.app.konto_hash('lena'), self.app.konto_hash('lena', tag=time.strftime('%Y-%m-%d', time.gmtime(jetzt))))

    def test_cli_log_hash_loest_auf_ohne_den_schluessel_zu_zeigen(self):
        puffer = io.StringIO()
        with mock.patch.object(api, 'baue_app', return_value=self.app), contextlib.redirect_stdout(puffer):
            self.assertEqual(api.main(['log-hash', ' Lena ']), 0)
            self.assertEqual(api.main(['log-hash', 'lena', '--tag', '2026-12-11']), 0)
        heute, vortag = puffer.getvalue().split()
        self.assertEqual(heute, self.app.konto_hash('lena'))
        self.assertEqual(vortag, self.app.konto_hash('lena', tag='2026-12-11'))
        self.assertNotIn(self.app.schluessel.hex(), puffer.getvalue())

    def test_cli_log_hash_lehnt_ungueltigen_tag_ab(self):
        with mock.patch.object(api, 'baue_app', return_value=self.app), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(api.main(['log-hash', 'lena', '--tag', 'gestern']), 1)


class TestLogHash(unittest.TestCase):
    """N-A: Das Log nennt kein Netz im Klartext, sondern einen Hash mit täglich wechselndem Salz (nur im Speicher)."""

    def test_stabil_je_tag_verschieden_je_wert(self):
        a = api.log_hash('198.51.100.0/24')
        self.assertEqual(a, api.log_hash('198.51.100.0/24'))
        self.assertNotEqual(a, api.log_hash('203.0.113.0/24'))
        self.assertRegex(a, r'^[0-9a-f]{10}$')
        self.assertNotEqual(a, hashlib.sha256(b'198.51.100.0/24').hexdigest()[:10])   # gesalzen: nicht mit einer Tabelle der Netze umkehrbar

    def test_salz_wechselt_taeglich(self):
        jetzt = time.time()
        vorher = api.log_hash('198.51.100.0/24')
        with mock.patch.object(api.time, 'time', return_value=jetzt + 86400 * 2):
            nachher = api.log_hash('198.51.100.0/24')
            self.assertEqual(nachher, api.log_hash('198.51.100.0/24'))
        self.assertNotEqual(vorher, nachher)

    def test_salz_nur_im_speicher(self):
        with mock.patch('builtins.open', side_effect=AssertionError('Datei geöffnet')):
            api.log_hash('x')
        quelle = open(api.__file__, encoding='utf-8').read()
        a = quelle.index('def log_hash')
        self.assertNotRegex(quelle[a:a + 1200], r'open\(|write\(|environ')


class TestCaptchaStufen(MailBasis):
    """Befund HOCH 4: Schwierigkeit je IP-Gruppe."""

    def holen(self, ip):
        st, c, _ = self.req('GET', '/api/captcha', kopf={'X-Real-IP': ip})
        self.assertEqual(st, 200, c)
        return c

    def test_basis_und_stufen(self):
        self.assertEqual(api.CAPTCHA_MAX, 120000)
        self.assertEqual((api.CAPTCHA_STUFE_ABSTAND, api.CAPTCHA_STUFEN_MAX), (10, 2))
        maxima = [self.holen(f'198.51.100.{i + 1}')['max'] for i in range(25)]   # je Anfrage eine andere IP desselben /24
        erwartet = [api.CAPTCHA_MAX] * 10 + [api.CAPTCHA_MAX * 2] * 10 + [api.CAPTCHA_MAX * 4] * 5
        self.assertEqual(maxima, erwartet)

    def test_andere_gruppe_beginnt_wieder_unten(self):
        for i in range(12):
            self.holen(f'198.51.100.{i + 1}')
        self.assertEqual(self.holen('198.51.100.200')['max'], api.CAPTCHA_MAX * 2)
        self.assertEqual(self.holen('203.0.113.9')['max'], api.CAPTCHA_MAX)

    def test_ipv6_48_teilt_die_stufe(self):
        for i in range(10):
            self.holen(f'2001:db8:cccc:{i + 1}::1')   # zehn verschiedene /64 im selben /48
        self.assertEqual(self.holen('2001:db8:cccc:ff::1')['max'], api.CAPTCHA_MAX * 2)
        self.assertEqual(self.holen('2001:db8:dddd:1::1')['max'], api.CAPTCHA_MAX)

    def test_gruppenobergrenze_429(self):
        with mock.patch.object(api, 'CAPTCHA_GRUPPE_MAX', 12):
            res = [self.req('GET', '/api/captcha', kopf={'X-Real-IP': f'198.51.100.{i + 1}'})[0] for i in range(14)]
        self.assertEqual(res, [200] * 12 + [429, 429])

    def test_hoechste_stufe_ist_loesbar_und_gueltig(self):
        for i in range(21):
            self.holen(f'198.51.100.{i + 1}')
        ip = '198.51.100.150'
        c = self.holen(ip)
        self.assertEqual(c['max'], api.CAPTCHA_MAX * 4)
        c = dict(c, zahl=loese(c), _ip=ip)
        self.assertEqual(self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': c},
                                  kopf={'X-Real-IP': ip})[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)

    def test_zahl_ueber_der_hoechsten_stufe_ist_ungueltig(self):
        ip = self.neue_ip()
        c = self.captcha(ip=ip)
        grenze = api.CAPTCHA_MAX * 4 + 1
        zu_gross = dict(c, zahl=grenze, challenge=hashlib.sha256(f"{c['salz']}|{grenze}".encode()).hexdigest())
        zu_gross['signatur'] = self.app.signatur(c['salz'], c['expires'], c['ausgestellt'], zu_gross['challenge'], ip)
        self.assertEqual(self.registrieren(captcha=zu_gross)[0], 400)

    def test_ausgabe_nennt_mindestzeit_und_ausstellungszeit(self):
        c = self.holen('198.51.100.1')
        self.assertEqual(c['warten'], api.CAPTCHA_MIN_MS)
        self.assertLessEqual(abs(c['ausgestellt'] - time.time() * 1000), 5000)
        self.assertEqual(c['expires'], c['ausgestellt'] // 1000 + api.CAPTCHA_GUELTIG)

    def test_gruppenzaehler_haben_eigene_tabellen_und_verdraengen(self):
        self.holen('198.51.100.1')
        self.assertTrue(any(k.startswith('capg:') for k in self.app.limits_gruppe.daten))
        self.assertFalse(any(k.startswith('capg:') for k in self.app.limits_captcha.daten))
        self.assertIsNot(self.app.limits_gruppe, self.app.limits_gruppe_mail)   # capg: und mg: getrennt
        self.assertEqual(self.app.limits_gruppe.max_schluessel, api.ZAEHLER_MAX_GRUPPE)
        self.assertEqual(self.app.limits_gruppe_mail.max_schluessel, api.ZAEHLER_MAX_GRUPPE)
        # Tabelle voll: der älteste Schlüssel fliegt raus (LRU), neue Netze werden nie abgewiesen, der Speicher bleibt begrenzt
        self.app.limits_gruppe.max_schluessel = 3
        for i in range(10):
            self.assertEqual(self.holen(f'2001:db8:{i + 1}::1')['max'], api.CAPTCHA_MAX)
        self.assertLessEqual(len(self.app.limits_gruppe.daten), 3)
        self.app.limits_gruppe_mail.max_schluessel = 2
        for i in range(6):
            self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@beispiel.test', **{'X-Real-IP': f'2001:db8:{i + 1}::1'})[0], 200)
        self.assertLessEqual(len(self.app.limits_gruppe_mail.daten), 2)
        # Eine Flut an Captcha-Netzen verdrängt keine Mailbudgets (eigene Tabelle)
        self.app.limits_gruppe_mail.max_schluessel = api.ZAEHLER_MAX_GRUPPE
        self.assertEqual(self.registrieren(name='Neu Anna', mail='a@beispiel.test', **{'X-Real-IP': '2001:db8:50::1'})[0], 200)
        schluessel = [k for k in self.app.limits_gruppe_mail.daten if k.startswith('mg:')]
        for i in range(20):
            self.holen(f'198.52.{i}.1')
        self.assertEqual([k for k in self.app.limits_gruppe_mail.daten if k.startswith('mg:')], schluessel)


class TestBotSchutz(MailBasis):
    """Befund HOCH 4: Honeypot und Mindestzeit. Beides antwortet wie Erfolg, schickt aber keine Mail."""

    def setUp(self):
        super().setUp()
        self.min_zeit.stop()
        self.min_zeit = mock.patch.object(api, 'CAPTCHA_MIN_MS', 3000)   # der echte Wert
        self.min_zeit.start()

    def spaeter(self, sekunden=4):
        """Uhr um `sekunden` vorstellen (statt zu warten)."""
        echt = time.time
        return mock.patch.object(api.time, 'time', side_effect=lambda: echt() + sekunden)

    def reg(self, extra=None, name='Max Muster', mail='max@beispiel.test', warten=True, **kopf):
        c = self.captcha(ip=kopf.get('X-Real-IP'))
        body = {'name': name, 'mail': mail, 'passwort': PW, 'captcha': c, **(extra or {})}
        with (self.spaeter() if warten else mock.patch.object(api.time, 'sleep')):
            return self.req('POST', '/api/registrieren', body, kopf=self.mit_ip(c, kopf))

    def vergessen_mit(self, kennung, extra=None, warten=True):
        c = self.captcha()
        body = {'kennung': kennung, 'captcha': c, **(extra or {})}
        with (self.spaeter() if warten else mock.patch.object(api.time, 'sleep')):
            return self.req('POST', '/api/passwort-vergessen', body, kopf=self.mit_ip(c, {}))

    def codes(self):
        db = self.app.db()
        try:
            return db.execute('SELECT COUNT(*) FROM mailcodes').fetchone()[0]
        finally:
            db.close()

    def test_normal_nach_mindestzeit_geht_die_mail_raus(self):
        self.assertEqual(self.reg(warten=True)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)

    def test_zu_schnell_registrierung_antwortet_wie_erfolg_ohne_mail(self):
        normal = self.reg(warten=True, mail='a@beispiel.test', name='Anna Muster')
        schnell = self.reg(warten=False)
        self.assertEqual(schnell[:2], normal[:2])
        self.assertEqual(schnell[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)   # nur die normale
        self.assertEqual(self.codes(), 1)      # kein Code für die schnelle Anfrage

    def test_zu_schnell_passwort_vergessen_ohne_mail(self):
        self.konto_mit_mail()
        schnell = self.vergessen_mit('lena', warten=False)
        normal = self.vergessen_mit('keiner.da', warten=True)
        self.assertEqual(schnell[:2], normal[:2])
        self.assertEqual(len(self.mails), 0)
        self.assertEqual(self.codes(), 0)
        self.assertEqual(self.vergessen_mit('lena', warten=True)[0], 200)
        self.assertEqual(len(self.mails), 1)

    def test_honeypot_registrierung(self):
        for wert in ('http://spam.example', 'x', ' ', 0, 5, ['a'], {'a': 1}, True):
            r = self.reg({api.HONEYPOT_FELD: wert}, mail=f'b{len(self.mails)}@beispiel.test', name='Bot Person')
            self.assertEqual(r[:2], (200, {'ok': True}), wert)
        self.assertEqual(len(self.mails), 0)
        self.assertEqual(self.codes(), 0)
        # leeres Feld und fehlendes Feld sind Menschen
        self.assertEqual(self.reg({api.HONEYPOT_FELD: ''})[0], 200)
        self.assertEqual(self.reg({api.HONEYPOT_FELD: None}, name='Anna Muster', mail='anna@beispiel.test')[0], 200)
        self.assertEqual(len(self.mails), 2)

    def test_honeypot_passwort_vergessen(self):
        self.konto_mit_mail()
        r = self.vergessen_mit('lena', {api.HONEYPOT_FELD: 'http://spam.example'})
        self.assertEqual(r[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 0)
        self.assertEqual(self.vergessen_mit('lena', {api.HONEYPOT_FELD: ''})[0], 200)
        self.assertEqual(len(self.mails), 1)

    def test_bot_antwort_verraet_nicht_ob_der_name_vergeben_ist(self):
        # Ein Mensch bekommt bei vergebenem Namen 409; ein Bot immer die Erfolgsantwort (nichts, woran er den Köder erkennt)
        self.konto('max.muster', 'spieler', anzeige='Max Muster')
        self.assertEqual(self.reg()[0], 409)
        self.assertEqual(self.reg({api.HONEYPOT_FELD: 'x'})[:2], (200, {'ok': True}))
        self.assertEqual(self.reg(warten=False)[:2], (200, {'ok': True}))

    def test_bot_rechnet_wie_ein_mensch(self):
        # gleiche Rechenarbeit (scrypt) und gleicher Schreibzugriff in allen Zweigen: kein Zeit-Orakel für den Köder
        echt = api.hash_passwort
        with mock.patch.object(api, 'hash_passwort', side_effect=echt) as hp:
            self.reg()
            self.reg({api.HONEYPOT_FELD: 'x'}, name='Anna Muster', mail='anna@beispiel.test')
            self.reg(warten=False, name='Eva Muster', mail='eva@beispiel.test')
        self.assertEqual(hp.call_count, 3)
        with self.schreibzugriffe() as sql:
            self.reg(name='Neu Eins', mail='n1@beispiel.test')
            mensch = len(sql)
            self.reg({api.HONEYPOT_FELD: 'x'}, name='Neu Zwei', mail='n2@beispiel.test')
            honig = len(sql) - mensch
            self.reg(warten=False, name='Neu Drei', mail='n3@beispiel.test')
            schnell = len(sql) - mensch - honig
        self.assertEqual((mensch, honig, schnell), (1, 1, 1))

    def test_bot_verbraucht_kein_globales_oder_adressbudget(self):
        for i in range(5):
            self.reg({api.HONEYPOT_FELD: 'x'}, name=f'Bot Person{i}', mail='bot@beispiel.test')
        self.assertNotIn('mail:global:registrierung', self.app.limits_mail.daten)
        self.assertFalse(any(k.startswith('m:') for k in self.app.limits_eingabe.daten))
        # aber die Gruppe zählt mit: Bots laufen ins Gruppenlimit
        with mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 2):
            ip = {'X-Real-IP': '198.51.100.50'}
            self.assertEqual(self.reg({api.HONEYPOT_FELD: 'x'}, **ip)[0], 200)
            self.assertEqual(self.reg({api.HONEYPOT_FELD: 'x'}, **dict(ip, **{'X-Real-IP': '198.51.100.51'}))[0], 200)
            self.assertEqual(self.reg({api.HONEYPOT_FELD: 'x'}, **{'X-Real-IP': '198.51.100.52'})[0], 429)

    def test_feldname_ist_unauffaellig(self):
        # M5: Passwortmanager und Autofill füllen Felder namens homepage, url, website, mail, phone
        self.assertNotRegex(api.HONEYPOT_FELD, r'(?i)home|url|web|site|mail|phone|name|pass|user|addr|link')

    def test_treffer_wird_mit_grund_und_netz_geloggt_ohne_adresse(self):
        zeilen = []
        with mock.patch.object(api.Handler, 'protokoll', lambda s, z: zeilen.append(z)):
            self.reg({api.HONEYPOT_FELD: 'http://spam.example'}, mail='geheim@beispiel.test', **{'X-Real-IP': '198.51.100.9'})
            self.reg(warten=False, mail='geheim2@beispiel.test', **{'X-Real-IP': '198.51.100.9'})
            self.reg(mail='mensch@beispiel.test', name='Anna Muster')   # kein Treffer: keine Zeile
        bot = [z for z in zeilen if z.startswith('bot-verdacht')]
        h = api.log_hash('198.51.100.0/24')   # N-A: statt des Netzes steht ein Tageshash im Log
        self.assertEqual(bot, [f'bot-verdacht grund=honeypot gruppe={h}', f'bot-verdacht grund=zu-schnell gruppe={h}'])
        self.assertNotIn('198.51.100', ' '.join(zeilen))
        self.assertNotIn('geheim', ' '.join(zeilen))
        self.assertNotIn('spam.example', ' '.join(zeilen))

    def test_ausstellungszeit_laesst_sich_nicht_vordatieren(self):
        ip = self.neue_ip()
        c = self.captcha(ip=ip)
        alt = dict(c, ausgestellt=c['ausgestellt'] - 10000)   # ohne neue Signatur
        r = self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': alt},
                     kopf={'X-Real-IP': ip})
        self.assertEqual(r[0], 400)
        fehlt = {k: v for k, v in c.items() if k != 'ausgestellt'}
        self.assertEqual(self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW,
                                                               'captcha': fehlt}, kopf={'X-Real-IP': ip})[0], 400)
        self.assertEqual(len(self.mails), 0)

    def test_zu_schnell_verbraucht_das_captcha(self):
        # Ein Bot, der zu früh sendet, kann dasselbe Captcha nicht ein zweites Mal nach Ablauf der Mindestzeit verwenden
        ip = self.neue_ip()
        c = self.captcha(ip=ip)
        body = {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': c}
        self.assertEqual(self.req('POST', '/api/registrieren', body, kopf={'X-Real-IP': ip})[:2], (200, {'ok': True}))
        with self.spaeter():
            self.assertEqual(self.req('POST', '/api/registrieren', body, kopf={'X-Real-IP': ip})[0], 400)
        self.assertEqual(len(self.mails), 0)


class TestAnzeigenamen(MailBasis):
    """Befund MITTEL 5: Anzeigenamen bei der Registrierung wie im Profil prüfen; reservierte Namen sperren."""

    def test_formatzeichen_werden_abgelehnt_mit_klarer_meldung(self):
        for name in ('Max ‮Muster', 'Max Mus​ter', 'Max⁦ Muster', 'Max ﻿Muster', 'Max Mu­ster', 'Max‍ Muster'):
            st, j, _ = self.registrieren(name=name, mail=f'm{len(name)}@beispiel.test')
            self.assertEqual(st, 400, repr(name))
            self.assertIn('unerlaubte Zeichen', j['fehler'], repr(name))   # nicht nur die allgemeine „nur a bis z“-Meldung
        self.assertEqual(len(self.mails), 0)

    def test_zu_viele_kombinierende_zeichen(self):
        st, j, _ = self.registrieren(name='Max Mu' + '́' * 4 + 'ster')
        self.assertEqual(st, 400)
        self.assertIn('kombinierende', j['fehler'])

    def test_reservierte_namen(self):
        for name in ('Admin Meier', 'ADMIN Support', 'Max Admin', 'Support Team', 'Open Darts', 'Open  Darts', 'Max Open-Darts', 'Root Beer',
                     'System Admin', 'Moderator Max', 'Max Administrator', 'Admin istrator', 'Max Moderator'):
            st, j, _ = self.registrieren(name=name, mail=f'm{abs(hash(name))}@beispiel.test')
            self.assertEqual(st, 400, name)
            self.assertIn('nicht erlaubt', j['fehler'], name)
        self.assertEqual(len(self.mails), 0)

    def test_gewoehnliche_namen_gehen_durch(self):
        for i, name in enumerate(('Max Muster', 'Anna Marie Systemberg', 'Roots Meier', 'Admina Strator', 'Opendartsfan Müller'.replace('ü', 'ue'))):
            st, j, _ = self.registrieren(name=name, mail=f'ok{i}@beispiel.test')
            self.assertEqual(st, 200, (name, j))
        self.assertEqual(len(self.mails), 5)

    def test_reserviert_gilt_auch_beim_bestaetigen_nicht_als_code_orakel(self):
        # Ein reservierter Name ist beim Bestätigen ungültig wie ein falscher Name (kein 500, gleiche Antwort wie falscher Code)
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': '000000', 'name': 'Admin Meier',
                                                                      'passwort': PW})
        self.assertEqual(st, 400)

    def test_name_text_meldungen_sind_uebersetzt(self):
        # N6: Die Meldungen aus profil.name_text() stehen auch auf Englisch in texte_en.py (kein deutscher Rest)
        for name, erwartet in (('Max \u202eMuster', 'characters that are not allowed'), ('Max Mu' + '\u0301' * 4 + 'ster', 'combining')):
            st, j, _ = self.req('POST', '/api/registrieren', {'name': name, 'mail': 'a@beispiel.test', 'passwort': PW, 'captcha': self.captcha()},
                                kopf={'X-Sprache': 'en'})
            self.assertEqual(st, 400)
            self.assertIn(erwartet, j['fehler'])
            self.assertNotIn('enthält', j['fehler'])

    def test_englische_meldung(self):
        st, j, _ = self.req('POST', '/api/registrieren', {'name': 'Admin Meier', 'mail': 'a@beispiel.test', 'passwort': PW,
                                                         'captcha': self.captcha()}, kopf={'X-Sprache': 'en'})
        self.assertEqual(st, 400)
        self.assertIn('not allowed', j['fehler'])


if __name__ == '__main__':
    unittest.main()
