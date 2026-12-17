# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests für Registrierung, Passwort vergessen und Captcha.

smtplib ist durchgehend ersetzt: es gibt kein Netz und keine echte Mail. Die SMTP-Werte sind Platzhalter.

  python3 -m unittest discover -s api
"""
import contextlib
import hashlib
import io
import json
import os
import re
import sqlite3
import time
import unittest
from unittest import mock

import test_darts_api as basis
from test_darts_api import Basis, api

ENV = {'DARTS_SMTP_HOST': 'smtp.beispiel.test', 'DARTS_SMTP_PORT': '465', 'DARTS_SMTP_USER': 'nutzer-test',
       'DARTS_SMTP_PASS': 'passwort-test-nur-fuer-tests'}
PW = 'geheimes-passwort-1'
KEINS = object()   # Captcha-Feld leer (None) statt neu lösen


def loese(c):
    """Sucht die Zahl wie der Browser: erste Zahl, deren Hash zur Challenge passt."""
    for zahl in range(c['max'] + 1):
        if hashlib.sha256(f"{c['salz']}|{zahl}".encode()).hexdigest() == c['challenge']:
            return zahl
    raise AssertionError('keine Lösung')


class MailBasis(Basis):
    def setUp(self):
        super().setUp()
        self.app.mail_sync = True
        self.mails = []
        self.smtp = mock.MagicMock()
        self.smtp.send_message.side_effect = lambda m: self.mails.append(m)
        self.patcher = mock.patch.object(api, 'smtplib')
        self.smtplib = self.patcher.start()
        self.smtplib.SMTP_SSL.return_value = self.smtp
        self.smtplib.SMTP.return_value = self.smtp
        self.smtplib.SMTPException = Exception
        self.env = mock.patch.dict(os.environ, ENV)
        self.env.start()
        for n in ('DARTS_SMTP_FROM',):
            os.environ.pop(n, None)
        # Die Mindestzeit zwischen Captcha-Abruf und Absenden (3 s) gilt in den Tests nur dort, wo sie geprüft wird (TestBotSchutz)
        self.min_zeit = mock.patch.object(api, 'CAPTCHA_MIN_MS', 0)
        self.min_zeit.start()

    def tearDown(self):
        self.min_zeit.stop()
        self.env.stop()
        self.patcher.stop()
        super().tearDown()

    # ----- Hilfen -----
    # Das Captcha gilt nur für die IP, von der es geholt wurde: Holen und Absenden gehen immer von derselben (frischen) Test-IP aus.
    # „_ip“ im Captcha-Dict merkt sich diese IP für den Test; der Server ignoriert unbekannte Felder.
    def neue_ip(self):
        self.ip_zaehler = getattr(self, 'ip_zaehler', 0) + 1
        return f'2001:db8:{self.ip_zaehler:x}::1'   # Dokunetz; je Aufruf ein eigenes /48: die Budgets je IP-Gruppe teilen sich nicht

    def captcha(self, ip=None, **aend):
        ip = ip or self.neue_ip()
        st, c, _ = self.req('GET', '/api/captcha', kopf={'X-Real-IP': ip})
        self.assertEqual(st, 200, c)
        c = dict(c, zahl=loese(c), _ip=ip)
        c.update(aend)
        return c

    def mit_ip(self, captcha, kopf):
        """Kopf mit der IP des Captchas (oder der ausdrücklich gewünschten)."""
        kopf = dict(kopf)
        kopf.setdefault('X-Real-IP', (captcha or {}).get('_ip') if isinstance(captcha, dict) else None)
        if kopf['X-Real-IP'] is None:
            kopf['X-Real-IP'] = self.neue_ip()
        return kopf

    def registrieren(self, name='Max Muster', mail='max@beispiel.test', pw=PW, captcha=None, **kopf):
        if captcha is None:
            captcha = self.captcha(ip=kopf.get('X-Real-IP'))
        elif captcha is KEINS:
            captcha = None
        return self.req('POST', '/api/registrieren', {'name': name, 'mail': mail, 'passwort': pw, 'captcha': captcha},
                        kopf=self.mit_ip(captcha, kopf))

    def alter_code(self, zweck=None):
        """Macht ausgestellte Codes älter als CODE_NEU_ABSTAND (statt zu warten)."""
        db = self.app.db()
        db.execute('UPDATE mailcodes SET laeuft_ab=laeuft_ab-?' + (' WHERE zweck=?' if zweck else ''),
                   (api.CODE_NEU_ABSTAND + 1000,) + ((zweck,) if zweck else ()))
        db.close()

    @contextlib.contextmanager
    def schreibzugriffe(self):
        """Sammelt die schreibenden Anweisungen auf mailcodes und meta, die die echte API-Verbindung ausführt (Trace-Callback der
        Verbindung aus App.db). Das Aufräumen alter Codes (DELETE) zählt nicht: jeder Zweig soll genau einmal INSERT/UPDATE schreiben."""
        sql = []
        echt = api.App.db

        def mit_trace(app):
            db = echt(app)
            db.set_trace_callback(lambda stmt: sql.append(stmt) if re.match(r'\s*(INSERT|UPDATE)\s+(INTO\s+)?(mailcodes|meta)\b', stmt) else None)
            return db
        with mock.patch.object(api.App, 'db', mit_trace):
            yield sql

    def code_aus(self, m):
        text_ = m.get_body(preferencelist=('plain',)).get_content()
        treffer = re.findall(r'\b(\d{6})\b', text_)
        self.assertEqual(len(treffer), 1, text_)
        return treffer[0]

    def letzter_code(self):
        return self.code_aus(self.mails[-1])

    def konto_mit_mail(self, name='lena', mail='lena@beispiel.test', pw='altes-passwort-1', anzeige='Lena Muster'):
        tok = self.konto(name, 'spieler', pw=pw, anzeige=anzeige)
        db = self.app.db()
        db.execute('UPDATE konten SET mail=? WHERE name=?', (mail, name))
        db.close()
        return tok

    def vergessen(self, kennung, **kopf):
        c = self.captcha(ip=kopf.get('X-Real-IP'))
        return self.req('POST', '/api/passwort-vergessen', {'kennung': kennung, 'captcha': c}, kopf=self.mit_ip(c, kopf))

    def fehler_ausgabe(self, f):
        e = io.StringIO()
        with contextlib.redirect_stderr(e):
            r = f()
        return r, e.getvalue()


class TestCaptcha(MailBasis):
    def test_ausgabe(self):
        st, c, _ = self.req('GET', '/api/captcha')
        self.assertEqual(st, 200)
        self.assertEqual(c['algorithmus'], 'SHA-256')
        self.assertRegex(c['salz'], r'^[0-9a-f]{24}$')
        self.assertIsInstance(c['expires'], int)
        self.assertTrue(time.time() < c['expires'] <= time.time() + api.CAPTCHA_GUELTIG)
        self.assertEqual(c['max'], api.CAPTCHA_MAX)
        self.assertEqual(len(c['challenge']), 64)
        self.assertEqual(len(c['signatur']), 64)
        self.assertNotIn('zahl', c)
        self.assertLessEqual(loese(c), c['max'])

    def test_gueltig(self):
        st, j, _ = self.registrieren()
        self.assertEqual((st, j), (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)

    def test_gefaelscht(self):
        c = self.captcha()
        with mock.patch.object(api, 'REGISTRIERUNG_IP_MAX', 1000):   # alle Fälschungen kommen von derselben IP wie das Captcha
            self.gefaelschte_captchas(c)

    def gefaelschte_captchas(self, c):
        for aend in ({'signatur': '0' * 64}, {'signatur': c['signatur'][:-1] + ('0' if c['signatur'][-1] != '0' else '1')},
                     {'challenge': '1' * 64}, {'zahl': (c['zahl'] + 1) % (c['max'] + 1)}, {'zahl': -1}, {'zahl': c['max'] + 1},
                     {'zahl': '5'}, {'zahl': True}, {'algorithmus': 'MD5'}, {'expires': c['expires'] + 1},
                     {'expires': str(c['expires'])}, {'expires': float(c['expires'])}, {'expires': True}, {'expires': None},
                     {'signatur': None}, {'signatur': 7}, {'ausgestellt': c['ausgestellt'] - 5000}, {'ausgestellt': None},
                     {'ausgestellt': str(c['ausgestellt'])}, {'ausgestellt': float(c['ausgestellt'])}, {'ausgestellt': True}):
            st, j, _ = self.registrieren(captcha=dict(c, **aend))
            self.assertEqual(st, 400, aend)
            self.assertIn('Captcha', j['fehler'])
        for kaputt in (KEINS, 'x', [], {}, {'zahl': 1}):
            self.assertEqual(self.registrieren(captcha=kaputt)[0], 400)
        self.assertEqual(self.mails, [])

    def test_fremde_signatur_zaehlt_nicht(self):
        # Signatur mit anderem Schlüssel: der Server erkennt sie nicht
        c = self.captcha()
        nachricht = f"v2|{c['salz']}|{c['expires']}|{c['ausgestellt']}|{c['challenge']}|{api.ip_schluessel(c['_ip'])}"
        falsch = api.hmac.new(b'anderer-schluessel', nachricht.encode(), hashlib.sha256).hexdigest()
        self.assertEqual(self.registrieren(captcha=dict(c, signatur=falsch))[0], 400)

    def abgelaufenes_captcha(self, ip, vor=5):
        """Gültig signiertes, gelöstes Captcha, dessen Ablauf `vor` Sekunden zurückliegt."""
        salz, expires, zahl = 'ab' * 12, int(time.time()) - vor, 4242
        ausgestellt = (expires - api.CAPTCHA_GUELTIG) * 1000
        challenge = hashlib.sha256(f'{salz}|{zahl}'.encode()).hexdigest()
        return {'algorithmus': 'SHA-256', 'salz': salz, 'expires': expires, 'ausgestellt': ausgestellt, 'challenge': challenge,
                'max': api.CAPTCHA_MAX, 'signatur': self.app.signatur(salz, expires, ausgestellt, challenge, ip), 'zahl': zahl, '_ip': ip}

    def test_ziffern_verschieben_hilft_nicht(self):
        # PoC zu Befund HOCH 1: früher wurde salz+zahl ohne Trenner gehasht und nur die Challenge signiert. Ziffern der Zahl ließen sich
        # an den Ablauf hängen: dieselbe Challenge, scheinbar späterer Ablauf. Jetzt deckt die Signatur Ablauf und IP mit ab.
        ip = self.neue_ip()
        c = self.abgelaufenes_captcha(ip)
        zahl = str(c['zahl'])
        verschoben = dict(c, expires=int(str(c['expires']) + zahl[0]), zahl=int(zahl[1:]))
        st, j, _ = self.registrieren(captcha=verschoben)
        self.assertEqual(st, 400)
        self.assertIn('Captcha', j['fehler'])
        # auch die Trennung im Hash zählt: ohne Trenner gehashte Challenge passt nicht
        ohne = dict(c, challenge=hashlib.sha256(f"{c['salz']}{c['zahl']}".encode()).hexdigest())
        ohne['signatur'] = self.app.signatur(c['salz'], c['expires'], c['ausgestellt'], ohne['challenge'], ip)
        self.assertEqual(self.registrieren(captcha=ohne)[0], 400)
        self.assertEqual(self.mails, [])

    def test_wiederholung_nach_ablauf_und_loeschen_scheitert(self):
        # Befund HOCH 1: Ist die Zeile in captcha_benutzt weg, darf das Captcha nicht wieder gelten. Das sichert der Ablauf selbst.
        c = self.captcha()
        self.assertEqual(self.registrieren(captcha=c)[0], 200)
        spaeter = time.time() + api.CAPTCHA_GUELTIG + api.CAPTCHA_PUFFER + 10
        with mock.patch.object(api.time, 'time', return_value=spaeter):
            self.assertEqual(self.registrieren(name='Anna Neu', mail='anna@beispiel.test')[0], 200)   # räumt auf
            db = self.app.db()
            n = db.execute('SELECT COUNT(*) FROM captcha_benutzt WHERE challenge=?', (c['salz'],)).fetchone()[0]
            db.close()
            self.assertEqual(n, 0)   # Zeile ist gelöscht ...
            st, j, _ = self.registrieren(name='Max Muster', mail='max2@beispiel.test', captcha=c)
            self.assertEqual(st, 400)   # ... und das Captcha gilt trotzdem nicht mehr
            self.assertIn('abgelaufen', j['fehler'])

    def test_captcha_gilt_nur_fuer_die_eigene_ip(self):
        c = self.captcha()
        st, j, _ = self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': c},
                            kopf={'X-Real-IP': self.neue_ip()})
        self.assertEqual(st, 400)
        self.assertIn('Captcha', j['fehler'])
        # gleiches /64-Netz zählt als dieselbe IP (IPv6-Privacy-Adressen wechseln im Netz)
        c6 = self.captcha(ip='2001:db8:1:2:aaaa::1')
        st, _, _ = self.req('POST', '/api/registrieren', {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': c6},
                            kopf={'X-Real-IP': '2001:db8:1:2:bbbb::2'})
        self.assertEqual(st, 200)

    def test_abgelaufen(self):
        c = self.abgelaufenes_captcha(self.neue_ip())
        st, j, _ = self.registrieren(captcha=c)
        self.assertEqual(st, 400)
        self.assertIn('abgelaufen', j['fehler'])

    def test_doppelt(self):
        c = self.captcha()
        self.assertEqual(self.registrieren(captcha=c)[0], 200)
        st, j, _ = self.registrieren(name='Anna Muster', mail='anna@beispiel.test', captcha=c)
        self.assertEqual(st, 400)
        self.assertIn('Captcha', j['fehler'])
        self.assertEqual(len(self.mails), 1)

    def test_verbrauchte_challenges_werden_aufgeraeumt(self):
        db = self.app.db()
        db.execute('INSERT INTO captcha_benutzt VALUES(?,?)', ('a' * 24, int(time.time()) - api.CAPTCHA_PUFFER - 10))
        db.execute('INSERT INTO captcha_benutzt VALUES(?,?)', ('b' * 24, int(time.time()) - 10))   # gerade erst abgelaufen: bleibt noch
        db.close()
        self.assertEqual(self.registrieren()[0], 200)
        db = self.app.db()
        rest = {r[0] for r in db.execute('SELECT challenge FROM captcha_benutzt')}
        db.close()
        self.assertNotIn('a' * 24, rest)
        self.assertIn('b' * 24, rest)

    def test_schluessel_bleibt_ueber_neustart(self):
        c = self.captcha()
        app2 = api.App(self.db, [basis.ORIGIN], basis.ORIGIN, cookie_secure=False)
        self.assertEqual(app2.signatur(c['salz'], c['expires'], c['ausgestellt'], c['challenge'], api.ip_schluessel(c['_ip'])), c['signatur'])
        self.assertEqual(len(app2.schluessel), 32)


class TestRegistrierung(MailBasis):
    def test_mail_inhalt_und_stil(self):
        self.registrieren()
        m = self.mails[0]
        self.assertEqual(m['To'], 'max@beispiel.test')
        self.assertEqual(m['From'], 'noreply@opendarts.eu')
        self.assertTrue(m.is_multipart())
        text_ = m.get_body(preferencelist=('plain',)).get_content()
        html_ = m.get_body(preferencelist=('html',)).get_content()
        code = self.letzter_code()
        self.assertRegex(code, r'^\d{6}$')
        self.assertIn('15 Minuten', text_)
        self.assertIn('Nicht angefordert? Ignoriere diese Mail.', text_)
        self.assertIn('Nicht angefordert? Ignoriere diese Mail.', html_)
        self.assertIn(code, html_)
        for farbe in ('#e3242b', '#0f7a3e', '#0c0d0f', '#ffffff'):
            self.assertIn(farbe, html_)
        self.assertIn('https://app.opendarts.eu/assets/OpenDarts-Logo-512px.png', html_)
        self.assertNotIn('<style', html_)
        self.assertNotIn('<script', html_)
        bilder = re.findall(r'<img[^>]+src="([^"]+)"', html_)
        self.assertEqual(bilder, ['https://app.opendarts.eu/assets/OpenDarts-Logo-512px.png'])
        self.assertEqual(re.findall(r'(?:src|href)="(https?://[^"]+)"', html_), bilder)

    def test_mail_nennt_nur_opendarts(self):
        for zweck in api.MAIL_TEXTE:
            betreff, text_, html_ = api.mail_inhalt(zweck, 'Max', None if zweck == 'vorhanden' else '123456', 'https://app.opendarts.eu')
            self.assertTrue(betreff.endswith('· OpenDarts'), betreff)
            self.assertIn('alt="OpenDarts"', html_)
            self.assertIn('OPENDARTS</td>', html_)
            self.assertTrue(text_.rstrip().endswith('OpenDarts'))
        self.assertIn('Willkommen bei OpenDarts.', api.mail_inhalt('registrierung', 'Max', '123456', 'https://x.test')[1])

    def test_html_in_name_wird_maskiert(self):
        self.registrieren(name='Max <b>Muster</b>')   # Kontoname ungültig → 400, keine Mail
        self.assertEqual(self.mails, [])
        _, _, html_ = api.mail_inhalt('registrierung', '<script>x</script>', '123456', 'https://app.opendarts.eu')
        self.assertNotIn('<script>', html_)
        self.assertIn('&lt;script&gt;', html_)

    def test_ablauf_mit_code(self):
        st, j, _ = self.registrieren(name='  Max   Muster ', mail='  Max@Beispiel.TEST ')
        self.assertEqual(st, 200)
        code = self.letzter_code()
        st, j, sc = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'MAX@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 200, j)
        self.assertEqual((j['konto'], j['anzeigename'], j['rolle']), ('max.muster', 'Max Muster', 'spieler'))
        self.assertIn('HttpOnly', sc)
        # Sitzung gilt, Anmeldung mit Kontoname und Anzeigename funktioniert
        self.assertEqual(self.req('GET', '/api/ich', cookie=self.token_aus(sc))[1]['konto'], 'max.muster')
        self.assertEqual(self.req('POST', '/api/login', {'name': 'Max Muster', 'passwort': PW})[0], 200)
        db = self.app.db()
        k = db.execute('SELECT mail, rolle, aktiv FROM konten WHERE name=?', ('max.muster',)).fetchone()
        db.close()
        self.assertEqual((k['mail'], k['rolle'], k['aktiv']), ('max@beispiel.test', 'spieler', 1))

    def test_neues_konto_ist_nie_admin(self):
        self.registrieren()
        self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': self.letzter_code(), 'name': 'Max Muster', 'passwort': PW})
        tok = self.token_aus(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': PW})[2])
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[1]['admin'], False)
        self.assertEqual(self.req('GET', '/api/verwaltung/konten', cookie=tok)[0], 403)

    def test_vor_dem_code_gibt_es_kein_konto(self):
        self.registrieren()
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten').fetchone()[0], 0)
        db.close()
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': PW})[0], 401)

    def test_code_nur_als_hash_gespeichert(self):
        self.registrieren()
        code = self.letzter_code()
        db = self.app.db()
        z = db.execute('SELECT * FROM mailcodes').fetchone()
        alles = json.dumps(tuple(z)) + json.dumps([tuple(r) for r in db.execute('SELECT * FROM konten')])
        db.close()
        self.assertEqual(len(z['code_hash']), 64)
        self.assertNotIn(code, alles)
        self.assertNotIn(PW, alles)   # auch das Passwort liegt nur als scrypt-Hash vor
        self.assertTrue(json.loads(z['daten'])['passwort_hash'].startswith('scrypt'))

    def test_code_nur_einmal(self):
        self.registrieren()
        code = self.letzter_code()
        b = {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW}
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', b)[0], 200)
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', b)[0], 400)

    def test_fuenf_falsche_codes_sperren_den_code(self):
        self.registrieren()
        richtig = self.letzter_code()
        falsch = '000000' if richtig != '000000' else '000001'
        for i in range(api.CODE_VERSUCHE):
            st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': falsch, 'name': 'Max Muster', 'passwort': PW})
            self.assertEqual(st, 400, i)
        # der richtige Code zählt jetzt nicht mehr
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': richtig, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 400)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten').fetchone()[0], 0)
        # Die Zeile bleibt bis zum Ablauf als Sperre stehen (sonst setzte Neuanfordern die Versuche zurück)
        self.assertEqual(db.execute('SELECT versuche FROM mailcodes').fetchone()[0], api.CODE_VERSUCHE)
        db.close()

    def test_neuanfordern_setzt_versuche_nicht_zurueck(self):
        # Befund MITTEL 6: früher ersetzte INSERT OR REPLACE die Zeile und setzte versuche auf 0 (Raten ohne Ende)
        self.registrieren()
        erster = self.letzter_code()
        falsch = '000000' if erster != '000000' else '000001'
        for _ in range(2):
            self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': falsch, 'name': 'Max Muster', 'passwort': PW})
        # Innerhalb von 60 s: kein neuer Code, keine neue Mail, gleiche Antwort, Versuche bleiben
        self.assertEqual(self.registrieren()[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 1)
        # Nach 60 s: neuer Code, aber die Versuche bleiben kumuliert
        self.alter_code()
        self.registrieren()
        self.assertEqual(len(self.mails), 2)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT versuche FROM mailcodes').fetchone()[0], 2)
        db.close()
        neu = self.letzter_code()
        falsch = '000000' if neu != '000000' else '000001'
        for _ in range(api.CODE_VERSUCHE - 2):
            self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': falsch, 'name': 'Max Muster', 'passwort': PW})
        # Gesperrt: auch Neuanfordern bringt keinen Code mehr, bis der Code abläuft
        self.alter_code()
        self.registrieren()
        self.assertEqual(len(self.mails), 2)
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': neu, 'name': 'Max Muster', 'passwort': PW})[0], 400)

    def test_vier_falsche_dann_richtig(self):
        self.registrieren()
        richtig = self.letzter_code()
        falsch = '000000' if richtig != '000000' else '000001'
        for _ in range(api.CODE_VERSUCHE - 1):
            self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': falsch, 'name': 'Max Muster', 'passwort': PW})[0], 400)
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': richtig, 'name': 'Max Muster', 'passwort': PW})[0], 200)

    def test_abgelaufener_code(self):
        self.registrieren()
        code = self.letzter_code()
        db = self.app.db()
        db.execute('UPDATE mailcodes SET laeuft_ab=?', (api.jetzt() - 1,))
        db.close()
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 400)
        self.assertIn('abgelaufen', j['fehler'])

    def test_code_gilt_15_minuten(self):
        self.assertEqual(api.CODE_GUELTIG, 15 * 60 * 1000)
        self.registrieren()
        db = self.app.db()
        rest = db.execute('SELECT laeuft_ab FROM mailcodes').fetchone()[0] - api.jetzt()
        db.close()
        self.assertTrue(14 * 60 * 1000 < rest <= 15 * 60 * 1000, rest)

    def test_neuer_code_ersetzt_alten(self):
        self.registrieren()
        alt = self.letzter_code()
        self.alter_code()
        self.registrieren()
        neu = self.letzter_code()
        if alt != neu:
            self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': alt, 'name': 'Max Muster', 'passwort': PW})[0], 400)
            self.alter_code()
            self.registrieren()
            neu = self.letzter_code()
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': neu, 'name': 'Max Muster', 'passwort': PW})[0], 200)

    def test_code_falsches_format(self):
        self.registrieren()
        for code in ('12345', '1234567', 'abcdef', '12345\n', None, 123456, ' 123456'):
            self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW})[0], 400, code)

    def test_code_fuer_andere_mail_taugt_nicht(self):
        self.registrieren()
        code = self.letzter_code()
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'anna@beispiel.test', 'code': code, 'passwort': PW})[0], 400)

    def test_registrierungscode_taugt_nicht_fuer_passwort_neu(self):
        self.registrieren()
        code = self.letzter_code()
        st, _, _ = self.req('POST', '/api/passwort-neu', {'mail': 'max@beispiel.test', 'code': code, 'passwort': 'neues-passwort-1'})
        self.assertEqual(st, 400)

    def test_name_vergeben_klare_meldung(self):
        self.konto('max.muster', 'spieler', anzeige='Max Muster')
        st, j, _ = self.registrieren()
        self.assertEqual(st, 409)
        self.assertIn('Namen', j['fehler'])
        self.assertEqual(self.mails, [])

    def test_mail_vergeben_neutral(self):
        self.konto_mit_mail('lena', 'max@beispiel.test')
        st, j, _ = self.registrieren(name='Max Muster', mail='MAX@beispiel.test')
        st2, j2, _ = self.registrieren(name='Anna Neu', mail='anna@beispiel.test')
        self.assertEqual((st, j), (st2, j2))   # Befund MITTEL 4: gleiche Antwort wie bei Erfolg
        self.assertEqual([m['To'] for m in self.mails], ['max@beispiel.test', 'anna@beispiel.test'])
        hinweis = self.mails[0]
        self.assertIn('schon ein Konto', hinweis['Subject'])
        self.assertNotRegex(hinweis.get_body(preferencelist=('plain',)).get_content(), r'\b\d{6}\b')   # kein Code für Fremde
        self.assertRegex(self.code_aus(self.mails[1]), r'^\d{6}$')
        db = self.app.db()
        self.assertEqual(db.execute("SELECT COUNT(*) FROM mailcodes WHERE mail='max@beispiel.test'").fetchone()[0], 0)
        db.close()

    def test_mail_vergeben_schreibt_wie_neue_mail(self):
        # Befund MITTEL 4: gleicher Schreibzugriff, damit sich die Antwortzeit nicht unterscheidet
        self.konto_mit_mail('lena', 'max@beispiel.test')
        with mock.patch.object(api.App, 'schreib_attrappe', autospec=True, side_effect=api.App.schreib_attrappe) as attrappe:
            self.registrieren(name='Max Muster', mail='max@beispiel.test')
        self.assertEqual(attrappe.call_count, 1)

    def test_mail_eindeutig_auch_nach_code(self):
        self.registrieren()
        c1 = self.letzter_code()
        self.registrieren(name='Anna Neu')
        c2 = self.letzter_code()
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': c2, 'name': 'Anna Neu', 'passwort': PW})[0], 200)
        # gleiche Mail, anderer Name, zweiter offener Code (ersetzt den ersten): kein zweites Konto mit der Mail
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': c1, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 400)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten WHERE mail=?', ('max@beispiel.test',)).fetchone()[0], 1)
        db.close()

    def test_name_inzwischen_vergeben(self):
        self.registrieren()
        code = self.letzter_code()
        self.konto('max.muster', 'spieler', anzeige='Max Muster')
        st, j, _ = self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW})
        self.assertEqual(st, 409)

    def test_eingaben_pruefen(self):
        faelle = [
            {'name': 'Max'},                      # nur ein Wort
            {'name': 'Jörg Müller'},              # Umlaut passt nicht zu NAME_RE
            {'name': 'Max <b> Muster'},
            {'name': 'x' * 41 + ' y'},
            {'name': 5},
            {'mail': 'keine-mail'},
            {'mail': 'a@b'},
            {'mail': 'max@beispiel.test\r\nBcc: x@y.test'},
            {'mail': 'max@bei spiel.test'},
            {'mail': 'mäx@beispiel.test'},
            {'mail': ['max@beispiel.test']},
            {'passwort': 'kurz'},
            {'passwort': 'x' * 201},
            {'passwort': None},
        ]
        for f in faelle:
            ok = {'name': 'Max Muster', 'mail': 'max@beispiel.test', 'passwort': PW, 'captcha': self.captcha()}
            ok.update(f)
            st, j, _ = self.req('POST', '/api/registrieren', ok)
            self.assertEqual(st, 400, f)
        self.assertEqual(self.mails, [])

    def test_body_kein_objekt(self):
        self.assertEqual(self.req('POST', '/api/registrieren', roh=b'[1]')[0], 400)
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', roh=b'"x"')[0], 400)
        self.assertEqual(self.req('POST', '/api/passwort-vergessen', roh=b'null')[0], 400)
        self.assertEqual(self.req('POST', '/api/passwort-neu', roh=b'3')[0], 400)

    def test_csrf_gilt_auch_hier(self):
        for pfad in ('/api/registrieren', '/api/registrieren/bestaetigen', '/api/passwort-vergessen', '/api/passwort-neu'):
            self.assertEqual(self.req('POST', pfad, {}, origin='https://boese.example')[0], 403, pfad)
            self.assertEqual(self.req('POST', pfad, {}, origin=None)[0], 403, pfad)
            self.assertIn(self.req('POST', pfad, roh=b'x=1', typ='text/plain')[0], (400, 403, 415), pfad)
        self.assertEqual(self.mails, [])

    def test_falsche_methode(self):
        tok = self.konto('tom', 'admin', anzeige='Tom')   # wie bei allen Pfaden: 405 gibt es erst mit Sitzung
        self.assertEqual(self.req('GET', '/api/registrieren', cookie=tok)[0], 405)
        self.assertEqual(self.req('POST', '/api/captcha', {}, cookie=tok)[0], 405)
        self.assertEqual(self.req('GET', '/api/passwort-neu', cookie=tok)[0], 405)

    def test_mail_mit_zeilenumbruch_am_ende_wird_bereinigt(self):
        self.assertEqual(self.registrieren(mail='max@beispiel.test\n')[0], 200)
        self.assertEqual(self.mails[0]['To'], 'max@beispiel.test')


class TestSmtp(MailBasis):
    def test_nicht_eingerichtet_503(self):
        for n in ENV:
            with mock.patch.dict(os.environ, {}, clear=False):
                os.environ.pop(n)
                (st, j, _), err = self.fehler_ausgabe(self.registrieren)
            self.assertEqual(st, 503, n)
            self.assertEqual(j['fehler'], 'Mailversand nicht eingerichtet.')
            self.assertIn(n, err)
            for wert in ENV.values():
                self.assertNotIn(wert, err)
                self.assertNotIn(wert, json.dumps(j))
        self.assertEqual(self.mails, [])

    def test_nicht_eingerichtet_auch_bei_passwort_vergessen(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop('DARTS_SMTP_HOST')
            (st, j, _), err = self.fehler_ausgabe(lambda: self.vergessen('irgendwer'))
        self.assertEqual(st, 503)
        self.assertIn('DARTS_SMTP_HOST', err)

    def test_port_ungueltig(self):
        with mock.patch.dict(os.environ, {'DARTS_SMTP_PORT': 'abc'}):
            (st, _, _), err = self.fehler_ausgabe(self.registrieren)
        self.assertEqual(st, 503)
        self.assertIn('DARTS_SMTP_PORT', err)
        self.assertNotIn('abc', err)

    def test_port_465_ssl_mit_zertifikatspruefung(self):
        self.registrieren()
        self.smtplib.SMTP_SSL.assert_called_once()
        a, kw = self.smtplib.SMTP_SSL.call_args
        self.assertEqual(a, ('smtp.beispiel.test', 465))
        self.assertEqual(kw['timeout'], api.SMTP_TIMEOUT)
        self.assertTrue(kw['context'].check_hostname)
        self.assertEqual(kw['context'].verify_mode, api.ssl.CERT_REQUIRED)
        self.smtplib.SMTP.assert_not_called()
        self.smtp.starttls.assert_not_called()
        self.smtp.login.assert_called_once_with('nutzer-test', 'passwort-test-nur-fuer-tests')
        self.smtp.quit.assert_called_once()

    def test_anderer_port_starttls(self):
        with mock.patch.dict(os.environ, {'DARTS_SMTP_PORT': '587'}):
            self.registrieren()
        self.smtplib.SMTP.assert_called_once()
        a, kw = self.smtplib.SMTP.call_args
        self.assertEqual(a, ('smtp.beispiel.test', 587))
        self.assertEqual(kw['timeout'], api.SMTP_TIMEOUT)
        self.smtplib.SMTP_SSL.assert_not_called()
        ctx = self.smtp.starttls.call_args.kwargs['context']
        self.assertTrue(ctx.check_hostname)
        self.assertEqual(ctx.verify_mode, api.ssl.CERT_REQUIRED)
        self.assertLess(self.smtp.method_calls.index(mock.call.starttls(context=ctx)),
                        [c[0] for c in self.smtp.method_calls].index('login'))

    def test_absender_aus_umgebung(self):
        with mock.patch.dict(os.environ, {'DARTS_SMTP_FROM': 'training@beispiel.test'}):
            self.registrieren()
        self.assertEqual(self.mails[0]['From'], 'training@beispiel.test')

    def test_senderfehler_leckt_nichts(self):
        self.smtp.login.side_effect = Exception('Anmeldung mit nutzer-test und passwort-test-nur-fuer-tests abgelehnt')
        (st, j, _), err = self.fehler_ausgabe(self.registrieren)
        self.assertEqual((st, j), (200, {'ok': True}))   # Antwort bleibt neutral
        for wert in list(ENV.values()) + ['max@beispiel.test']:
            self.assertNotIn(wert, err)

    def test_erfolgreicher_versand_belegt_zweck_ohne_adresse(self):
        (st, _, _), err = self.fehler_ausgabe(self.registrieren)
        self.assertEqual(st, 200)
        self.assertIn('Mail gesendet zweck=registrierung', err)
        self.assertNotIn('max@beispiel.test', err)

    def test_fehlgeschlagener_versand_meldet_kein_gesendet(self):
        self.smtp.send_message.side_effect = OSError('Verbindung weg')
        _, err = self.fehler_ausgabe(self.registrieren)
        self.assertIn('Mailversand fehlgeschlagen: OSError', err)
        self.assertNotIn('Mail gesendet', err)

    def test_hintergrundversand(self):
        # Im Betrieb (mail_sync aus) sendet ein Hintergrund-Thread: die Antwort wartet nicht auf SMTP
        self.app.mail_sync = False
        fertig = api.threading.Event()
        self.smtp.send_message.side_effect = lambda m: (self.mails.append(m), fertig.set())
        self.assertEqual(self.registrieren()[0], 200)
        self.assertTrue(fertig.wait(5))
        self.assertEqual(len(self.mails), 1)


class TestPasswortVergessen(MailBasis):
    def test_neutral_bei_bekannt_und_unbekannt(self):
        self.konto_mit_mail()
        antworten = [self.vergessen(k)[:2] for k in ('lena', 'Lena Muster', 'lena@beispiel.test', 'LENA@Beispiel.test',
                                                     'gibt.es.nicht', 'nobody@beispiel.test')]
        self.assertEqual(len(set(json.dumps(a) for a in antworten)), 1, antworten)
        self.assertEqual(antworten[0], (200, {'ok': True}))
        # 'Lena Muster' ist nur der Anzeigename, der Kontoname lautet 'lena': diese Kennung findet kein Konto
        self.assertEqual([m['To'] for m in self.mails], ['lena@beispiel.test'])   # weitere Anfragen binnen 60 s: gleiche Antwort, keine neue Mail

    def test_antwortzeit_gleich_geschrieben(self):
        # Befund MITTEL 4: Unbekannte Kennung oder gedrosselter Code schreiben genauso in die DB wie ein echter Code
        self.konto_mit_mail()
        with mock.patch.object(api.App, 'schreib_attrappe', autospec=True, side_effect=api.App.schreib_attrappe) as attrappe:
            with self.schreibzugriffe() as sql:
                self.vergessen('gibt.es.nicht')
            self.assertEqual(attrappe.call_count, 1)
            self.assertEqual(len(sql), 1, sql)   # unbekannt: genau ein Schreibzugriff (die Attrappe)
            with self.schreibzugriffe() as sql:
                self.vergessen('lena')
            self.assertEqual(attrappe.call_count, 1)   # echter Code: echter Schreibzugriff, keine Attrappe
            self.assertEqual(len(sql), 1, sql)
            with self.schreibzugriffe() as sql:
                self.vergessen('lena')
            self.assertEqual(attrappe.call_count, 1)   # zu früh: echter Schreibzugriff (Daten aktualisiert), keine Attrappe
            self.assertEqual(len(sql), 1, sql)
        # Nur die Zählung per Attrappe zu prüfen, ließe offen, ob die Attrappe wirklich schreibt: der Trace sieht die Anweisung selbst.
        db = self.app.db()
        vorher = db.total_changes
        self.app.schreib_attrappe(db)
        self.assertEqual(db.total_changes - vorher, 1)
        db.close()

    def test_konto_ohne_mail_bekommt_nichts(self):
        self.konto('tom', 'admin', anzeige='Tom')
        self.assertEqual(self.vergessen('tom')[:2], (200, {'ok': True}))
        self.assertEqual(self.mails, [])

    def test_inaktives_konto_bekommt_nichts(self):
        self.konto_mit_mail()
        db = self.app.db()
        db.execute("UPDATE konten SET aktiv=0 WHERE name='lena'")
        db.close()
        self.assertEqual(self.vergessen('lena')[:2], (200, {'ok': True}))
        self.assertEqual(self.mails, [])

    def test_captcha_pflicht(self):
        self.konto_mit_mail()
        st, j, _ = self.req('POST', '/api/passwort-vergessen', {'kennung': 'lena'})
        self.assertEqual(st, 400)
        self.assertEqual(self.mails, [])

    def test_kennung_pruefen(self):
        for k in (None, '', '   ', 5, 'x' * 300, 'a@b', 'lena@beispiel.test\r\nBcc: x@y.test'):
            self.assertEqual(self.vergessen(k)[0], 400, k)
        self.assertEqual(self.mails, [])

    def test_ablauf_beendet_alle_sitzungen(self):
        alt = self.konto_mit_mail()
        zweite = self.token_aus(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'})[2])
        self.assertEqual(self.req('GET', '/api/ich', cookie=alt)[0], 200)
        self.assertEqual(self.req('GET', '/api/ich', cookie=zweite)[0], 200)
        self.vergessen('lena@beispiel.test')
        code = self.letzter_code()
        st, j, sc = self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': code, 'passwort': 'neues-passwort-2'})
        self.assertEqual((st, j['ok']), (200, True), j)
        self.assertIsNone(sc)   # keine neue Sitzung: erst anmelden
        self.assertEqual(self.req('GET', '/api/ich', cookie=alt)[0], 401)
        self.assertEqual(self.req('GET', '/api/ich', cookie=zweite)[0], 401)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'})[0], 401)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'})[0], 200)

    def test_code_nur_einmal(self):
        self.konto_mit_mail()
        self.vergessen('lena')
        b = {'mail': 'lena@beispiel.test', 'code': self.letzter_code(), 'passwort': 'neues-passwort-2'}
        self.assertEqual(self.req('POST', '/api/passwort-neu', b)[0], 200)
        self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, passwort='noch-ein-passwort-3'))[0], 400)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'})[0], 200)

    def test_fuenf_falsche_codes(self):
        self.konto_mit_mail()
        self.vergessen('lena')
        richtig = self.letzter_code()
        falsch = '000000' if richtig != '000000' else '000001'
        b = {'mail': 'lena@beispiel.test', 'passwort': 'neues-passwort-2'}
        for _ in range(api.CODE_VERSUCHE):
            self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=falsch))[0], 400)
        self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=richtig))[0], 400)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'})[0], 200)

    def test_abgelaufen_und_unbekannt(self):
        self.konto_mit_mail()
        self.vergessen('lena')
        code = self.letzter_code()
        db = self.app.db()
        db.execute('UPDATE mailcodes SET laeuft_ab=?', (api.jetzt() - 1,))
        db.close()
        b = {'mail': 'lena@beispiel.test', 'code': code, 'passwort': 'neues-passwort-2'}
        r1 = self.req('POST', '/api/passwort-neu', b)
        r2 = self.req('POST', '/api/passwort-neu', dict(b, mail='gibt.es@nicht.test'))
        self.assertEqual((r1[0], r2[0]), (400, 400))
        self.assertEqual(r1[1], r2[1])   # gleiche Meldung: kein Hinweis, ob es einen Code gab

    def test_falscher_code_rechnet_kein_scrypt(self):
        # Befund HOCH 2: Wer keinen gültigen Code hat, darf keine scrypt-Rechnung (Speicher, CPU) auslösen
        self.konto_mit_mail()
        self.vergessen('lena')
        richtig = self.letzter_code()
        falsch = '000000' if richtig != '000000' else '000001'
        b = {'mail': 'lena@beispiel.test', 'passwort': 'neues-passwort-2'}
        with mock.patch.object(api, 'scrypt_rechnen', wraps=api.scrypt_rechnen) as rechnen:
            self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=falsch))[0], 400)
            self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=falsch, mail='gibt.es@nicht.test'))[0], 400)
            self.assertEqual(rechnen.call_count, 0)
            self.assertEqual(self.req('POST', '/api/passwort-neu', dict(b, code=richtig))[0], 200)
            self.assertEqual(rechnen.call_count, 1)

    def test_login_behaelt_scrypt_platz(self):
        # Befund HOCH 2: Registrierung und Reset belegen nie alle scrypt-Plätze; der Login behält seinen
        self.konto_mit_mail()
        platz = api._SCRYPT_PLAETZE_OHNE_LOGIN
        belegt = 0
        while platz.acquire(blocking=False):
            belegt += 1
        try:
            with mock.patch.object(api, 'SCRYPT_WARTE', 0.2):
                with self.assertRaises(api.Fehler) as f:
                    api.hash_passwort('irgendwas-langes-1', ohne_login=True)
                self.assertEqual(f.exception.status, 429)
                self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'})[0], 200)
        finally:
            for _ in range(belegt):
                platz.release()

    def test_neues_passwort_pruefen(self):
        self.konto_mit_mail()
        self.vergessen('lena')
        code = self.letzter_code()
        for pw in ('kurz', None, 'x' * 201):
            self.assertEqual(self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': code, 'passwort': pw})[0], 400)
        # Code bleibt gültig, weil das Passwort vor dem Code geprüft wird
        self.assertEqual(self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': code, 'passwort': 'neues-passwort-2'})[0], 200)

    def test_loest_fehlversuch_sperre(self):
        self.konto_mit_mail()
        for _ in range(api.SPERRE_VERSUCHE):
            self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch-falsch'}, kopf=basis.FEST)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'}, kopf=basis.FEST)[0], 429)
        self.vergessen('lena')
        self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': self.letzter_code(), 'passwort': 'neues-passwort-2'})
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'}, kopf=basis.FEST)[0], 200)


class TestLimits(MailBasis):
    def test_konstanten(self):
        # Grenzwerte stehen als Konstanten oben (und in api/LIESMICH.md)
        self.assertEqual((api.REGISTRIERUNG_IP_MAX, api.VERGESSEN_IP_MAX, api.MAIL_JE_ADRESSE_MAX, api.MAIL_FENSTER), (20, 10, 3, 3600))
        self.assertEqual((api.MAIL_GLOBAL_REGISTRIERUNG_MAX, api.MAIL_GLOBAL_RESET_MAX), (150, 150))   # beide nur SMTP-Deckel statt Spam-Budget
        self.assertEqual((api.CODE_PRUEFEN_IP_MAX, api.CODE_PRUEFEN_FENSTER, api.CAPTCHA_IP_MAX), (20, 900, 60))

    def test_je_mail(self):
        for i in range(api.MAIL_JE_ADRESSE_MAX):   # ein Netz: die Adresszähler gelten je (Adresse, Netz)
            self.assertEqual(self.registrieren(mail='max@beispiel.test', **basis.FEST)[0], 200, i)
            self.alter_code()   # sonst hält die Sperre für ein neues Ausstellen (60 s) die Folgeanfragen ohne Mail
        # Grenze je Adresse: still dieselbe Antwort wie im Erfolgsfall, aber keine Mail (kein 429, kein Orakel)
        self.assertEqual(self.registrieren(mail='max@beispiel.test', **basis.FEST)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)
        # andere Adresse ist nicht betroffen
        self.assertEqual(self.registrieren(name='Anna Neu', mail='anna@beispiel.test')[0], 200)
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX + 1)

    def test_je_mail_zaehlt_auch_bei_vergebener_mail(self):
        # Sonst könnte man an der Grenze ablesen, ob die Adresse schon ein Konto hat
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        codes = [self.registrieren(name=f'Neu Person{i}', mail='lena@beispiel.test', **basis.FEST)[0] for i in range(api.MAIL_JE_ADRESSE_MAX + 1)]
        self.assertEqual(codes, [200] * (api.MAIL_JE_ADRESSE_MAX + 1))   # am Limit still 200, wie bei einer freien Adresse
        # Statt eines Codes geht nur der Hinweis an den Inhaber, und auch der nur innerhalb der Grenze (ein Netz, je (Adresse, Netz))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)

    def test_limit_zweig_ersetzt_nur_die_daten_bei_gleichem_namen(self):
        # Nacharbeit D: Am Mail-Limit gilt trotzdem das zuletzt eingegebene Passwort, aber ohne neuen Code und ohne Mail
        neues = 'ganz-anderes-passwort-2'
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 1):
            self.assertEqual(self.registrieren()[0], 200)
            code = self.letzter_code()
            db = self.app.db()
            vorher = db.execute('SELECT code_hash, laeuft_ab, versuche, daten FROM mailcodes').fetchone()
            db.close()
            with self.schreibzugriffe() as sql:
                with mock.patch.object(api, 'hash_passwort', wraps=api.hash_passwort) as scrypt:
                    self.assertEqual(self.registrieren(pw=neues)[:2], (200, {'ok': True}))
            self.assertEqual(scrypt.call_count, 1)   # nur das ohnehin nötige scrypt der Anfrage, keins zusätzlich
            self.assertEqual(len(sql), 1, sql)
            self.assertTrue(sql[0].lstrip().startswith('UPDATE mailcodes SET daten'), sql)
        self.assertEqual(len(self.mails), 1)   # keine zweite Mail
        db = self.app.db()
        nachher = db.execute('SELECT code_hash, laeuft_ab, versuche, daten FROM mailcodes').fetchone()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM mailcodes').fetchone()[0], 1)
        db.close()
        self.assertEqual((nachher['code_hash'], nachher['laeuft_ab'], nachher['versuche']), (vorher['code_hash'], vorher['laeuft_ab'], vorher['versuche']))
        self.assertNotEqual(nachher['daten'], vorher['daten'])
        # Der alte Code gilt weiter, aber nur das neue Passwort schließt die Registrierung ab
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': PW})[0], 400)
        self.assertEqual(self.req('POST', '/api/registrieren/bestaetigen', {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster', 'passwort': neues})[0], 200)

    def test_limit_zweig_ohne_offenen_code_schreibt_nur_die_attrappe(self):
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 0):   # Grenze von Anfang an erreicht, es liegt kein Code vor
            with mock.patch.object(api.App, 'schreib_attrappe', autospec=True, side_effect=api.App.schreib_attrappe) as attrappe:
                with self.schreibzugriffe() as sql:
                    self.assertEqual(self.registrieren()[:2], (200, {'ok': True}))
            self.assertEqual((attrappe.call_count, len(sql)), (1, 1), sql)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM mailcodes').fetchone()[0], 0)
        db.close()
        self.assertEqual(self.mails, [])

    def test_limit_zweig_anderer_name_laesst_daten_unveraendert(self):
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 1):
            self.registrieren(**basis.FEST)
            db = self.app.db()
            vorher = db.execute('SELECT * FROM mailcodes').fetchone()
            db.close()
            with mock.patch.object(api.App, 'schreib_attrappe', autospec=True, side_effect=api.App.schreib_attrappe) as attrappe:
                with self.schreibzugriffe() as sql:
                    self.registrieren(name='Anna Neu', pw='noch-ein-passwort-3', **basis.FEST)
                self.assertEqual((attrappe.call_count, len(sql)), (1, 1), sql)
        db = self.app.db()
        self.assertEqual(tuple(db.execute('SELECT * FROM mailcodes').fetchone()), tuple(vorher))
        db.close()
        self.assertEqual(len(self.mails), 1)

    def test_je_ip_registrierung(self):   # das (kleinere) Gruppenbudget prüft TestGruppenbudget; hier gilt nur das Limit je IP
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 100), mock.patch.object(api, 'MAIL_GRUPPE_REGISTRIERUNG_MAX', 1000):
            for i in range(api.REGISTRIERUNG_IP_MAX):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@beispiel.test', **basis.FEST)[0], 200, i)
            st, j, _ = self.registrieren(name='Neu Letzter', mail='x@beispiel.test', **basis.FEST)
            self.assertEqual(st, 429)
            self.assertEqual(self.registrieren(name='Neu Anderer', mail='y@beispiel.test', **{'X-Real-IP': '10.8.8.8'})[0], 200)

    def test_je_ip_passwort_vergessen(self):
        with mock.patch.object(api, 'MAIL_JE_ADRESSE_MAX', 100), mock.patch.object(api, 'MAIL_GRUPPE_RESET_MAX', 1000):
            for i in range(api.VERGESSEN_IP_MAX):
                self.assertEqual(self.vergessen(f'name{i}', **basis.FEST)[0], 200, i)
            self.assertEqual(self.vergessen('name99', **basis.FEST)[0], 429)

    def test_je_mail_passwort_vergessen(self):
        self.konto_mit_mail()
        res = [self.vergessen('lena@beispiel.test')[0] for _ in range(api.MAIL_JE_ADRESSE_MAX + 1)]
        self.assertEqual(res, [200] * (api.MAIL_JE_ADRESSE_MAX + 1))
        self.assertEqual(len(self.mails), 1)   # 60-s-Regel: nur die erste Mail; das Limit selbst ist ohne Orakel
        # Unbekannte Adresse verhält sich genauso
        res = [self.vergessen('keiner@beispiel.test')[0] for _ in range(api.MAIL_JE_ADRESSE_MAX + 1)]
        self.assertEqual(res, [200] * (api.MAIL_JE_ADRESSE_MAX + 1))

    def test_global_getrennt_fuer_registrierung_und_reset(self):
        # Befund MITTEL 3: eine Registrierungsflut darf den Passwort-Reset nicht sperren (und umgekehrt)
        self.konto_mit_mail()
        self.konto_mit_mail('anna', 'anna@beispiel.test', anzeige='Anna Muster')
        with mock.patch.object(api, 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 4), mock.patch.object(api, 'MAIL_GLOBAL_RESET_MAX', 2):
            for i in range(4):
                self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail=f'p{i}@beispiel.test')[0], 200, i)
            st, j, _ = self.registrieren(name='Neu Fuenf', mail='p5@beispiel.test')
            self.assertEqual(st, 503)
            self.assertEqual(len(self.mails), 4)
            self.assertEqual(self.vergessen('lena')[0], 200)   # Reset läuft weiter
            self.assertEqual(len(self.mails), 5)
            self.alter_code('passwort')
            self.assertEqual(self.vergessen('anna@beispiel.test')[0], 200)   # zweite versendete Reset-Mail
            self.assertEqual(len(self.mails), 6)
            self.assertEqual(self.vergessen('lena')[0], 503)   # SMTP-Deckel (zählt nur versendete Mails) erschöpft, ehrliche 503 für alle
            self.assertEqual(self.registrieren(name='Neu Sechs', mail='p6@beispiel.test')[0], 503)

    def test_mail_normalisiert_fuer_die_zaehlung(self):
        # Befund MITTEL 5: max+a@… und MAX+b@… zählen als dieselbe Adresse
        codes = [self.registrieren(name=f'Neu Person{i}', mail=m, **basis.FEST)[0]   # ein Netz: die Adresszähler gelten je (Adresse, Netz)
                 for i, m in enumerate(('max+a@beispiel.test', 'MAX+b@beispiel.test', 'max@beispiel.test', 'max+c@beispiel.test'))]
        self.assertEqual(codes, [200, 200, 200, 200])   # Adress-Limit antwortet still gleich (N3) ...
        self.assertEqual(len(self.mails), 3)             # ... aber die vierte Mail geht nicht raus
        self.assertEqual(api.mail_zaehlschluessel('Max+Tag@Beispiel.test'), 'max@beispiel.test')

    def test_reset_nur_ein_zaehler_je_konto(self):
        # Befund MITTEL 5: Name, Mail und Mail-Schreibweisen führen auf dasselbe Konto und teilen sich eine Mail-Grenze
        self.konto_mit_mail()
        for kennung in ('lena', 'lena@beispiel.test', 'LENA@beispiel.test', 'lena', 'lena@beispiel.test'):
            self.assertEqual(self.vergessen(kennung, **basis.FEST)[:2], (200, {'ok': True}))   # ein Netz: die Zähler gelten je (Konto, Netz)
            self.alter_code()
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)   # weitere Anfragen: gleiche Antwort, keine Mail mehr

    def test_zaehler_hat_obergrenze(self):
        # Befund MITTEL 8: Der Speicher des Zählers wächst nicht unbegrenzt
        z = api.Zaehler(5)
        self.assertTrue(all(z.erlaubt(f'k{i}', 60, 3) for i in range(5)))
        self.assertFalse(z.erlaubt('neu', 60, 3))   # voll: neuer Schlüssel bleibt draußen
        self.assertEqual(len(z.daten), 5)
        self.assertTrue(z.erlaubt('k0', 60, 3))   # bekannter Schlüssel zählt weiter
        self.assertFalse(z.erlaubt('neu', 60, 3))
        versuche = []
        with mock.patch.object(api.Zaehler, 'platz_schaffen', side_effect=lambda t: versuche.append(t) or False):
            for _ in range(50):
                z.erlaubt('neu', 60, 3)
        self.assertEqual(len(versuche), 50)   # ohne Aufräumen bleibt der Zugriff O(1); das Aufräumen selbst ist gedrosselt
        z.aufgeraeumt = 0.0
        with mock.patch.object(api.time, 'monotonic', return_value=time.monotonic() + api.MAIL_FENSTER + 1):
            self.assertTrue(z.erlaubt('neu', 60, 3))   # alte Schlüssel verfallen, dann ist wieder Platz
            self.assertEqual(len(z.daten), 1)

    def test_zaehler_voll_verdraengt_den_aeltesten(self):
        # H-1: Die Captcha-Tabelle weist neue Besucher nie ab, sie verdrängt den am längsten unbenutzten Schlüssel
        self.app.limits_captcha.max_schluessel = 3
        res = [self.req('GET', '/api/captcha')[0] for _ in range(6)]   # jede Anfrage kommt von einer anderen IP
        self.assertEqual(res, [200] * 6)
        self.assertEqual(len(self.app.limits_captcha.daten), 3)

    def test_code_pruefen_je_ip(self):
        b = {'mail': 'max@beispiel.test', 'code': '000000'}
        res = [self.req('POST', '/api/registrieren/bestaetigen', b, kopf=basis.FEST)[0] for _ in range(api.CODE_PRUEFEN_IP_MAX + 1)]
        self.assertEqual(res, [400] * api.CODE_PRUEFEN_IP_MAX + [429])
        res = [self.req('POST', '/api/passwort-neu', dict(b, passwort=PW), kopf=basis.FEST)[0]]
        self.assertEqual(res, [429])   # gleicher Zähler für beide Wege

    def test_captcha_je_ip(self):
        res = [self.req('GET', '/api/captcha', kopf=basis.FEST)[0] for _ in range(api.CAPTCHA_IP_MAX + 1)]
        self.assertEqual(res, [200] * api.CAPTCHA_IP_MAX + [429])


class TestNachpruefung(MailBasis):
    """Befunde der Sicherheits-Nachprüfung (N1 bis N11, M1, M2)."""
    BEST = '/api/registrieren/bestaetigen'

    def bestaetigen(self, code, name='Max Muster', mail='max@beispiel.test', pw=PW, **kopf):
        return self.req('POST', self.BEST, {'mail': mail, 'code': code, 'name': name, 'passwort': pw}, kopf=kopf or None)

    def versuche(self, mail='max@beispiel.test'):
        db = self.app.db()
        try:
            return db.execute('SELECT versuche FROM mailcodes WHERE mail=?', (mail,)).fetchone()[0]
        finally:
            db.close()

    def test_n1_reset_budget_zaehlt_auch_unbekannte_kennung(self):
        self.konto_mit_mail()
        # Nachprüfung (H1): Das globale Budget zählt nur versendete Mails; unbekannte Kennungen verbrauchen nichts
        budget = lambda: len(self.app.limits_mail.daten.get('mail:global:reset', []))
        self.vergessen('gibt.es.nicht', **{'X-Real-IP': self.neue_ip()})
        self.assertEqual(budget(), 0)
        antwort_unbekannt = self.vergessen('nobody@beispiel.test', **{'X-Real-IP': self.neue_ip()})[:2]
        self.assertEqual(budget(), 0)
        antwort_bekannt = self.vergessen('lena', **{'X-Real-IP': self.neue_ip()})[:2]
        self.assertEqual(budget(), 1)
        self.assertEqual(antwort_unbekannt, antwort_bekannt)   # Antwort bleibt in allen Fällen gleich
        with mock.patch.object(api, 'MAIL_GLOBAL_RESET_MAX', 1):   # Deckel voll → 503, für bekannte und unbekannte Kennung gleich
            self.assertEqual(self.vergessen('noch.einer')[0], 503)
            self.assertEqual(self.vergessen('lena')[0], 503)

    def test_n2_tippfehler_korrektur_bekommt_neue_daten_und_neue_mail(self):
        self.registrieren(name='Max Mustr', pw='falsches-pw-1')
        for _ in range(2):
            self.bestaetigen('000000', name='Max Mustr')
        erster = self.letzter_code()
        # gleich danach (unter 60 s) mit korrigiertem Namen und anderem Passwort: neuer Code, neue Mail
        self.assertEqual(self.registrieren(name='Max Muster', pw='richtiges-pw-1')[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), 2)
        zweiter = self.letzter_code()
        self.assertEqual(self.versuche(), 2)   # kumulierte Fehlversuche bleiben
        if erster != zweiter:
            self.assertEqual(self.bestaetigen(erster, name='Max Mustr')[0], 400)   # alter Code gilt nicht mehr
        st, j, _ = self.bestaetigen(zweiter, pw='richtiges-pw-1')
        self.assertEqual((st, j['konto']), (200, 'max.muster'), j)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'richtiges-pw-1'})[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.mustr', 'passwort': 'falsches-pw-1'})[0], 401)

    def test_n2_nur_neues_passwort_bekommt_nach_60s_neuen_code(self):
        # Seit M1 vergleicht der Server das Passwort bei der Neuausstellung nicht mehr (kein scrypt, kein Zeit-Orakel):
        # Nach 60 s gibt es bei gleichem Namen einen neuen Code mit dem neuen Hash.
        self.registrieren(pw='erstes-passwort-1')
        self.registrieren(pw='zweites-passwort-2')
        self.assertEqual(len(self.mails), 1)
        self.alter_code()
        self.registrieren(pw='zweites-passwort-2')
        self.assertEqual(len(self.mails), 2)
        code = self.letzter_code()
        self.assertEqual(self.bestaetigen(code, pw='erstes-passwort-1')[0], 400)   # der überschriebene Hash gilt nicht mehr
        self.assertEqual(self.bestaetigen(code, pw='zweites-passwort-2')[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'zweites-passwort-2'})[0], 200)

    def test_n2_neues_passwort_innerhalb_60s_gilt_ohne_neuen_code(self):
        self.registrieren(pw='erstes-passwort-1')
        code = self.letzter_code()
        self.registrieren(pw='zweites-passwort-2')
        self.assertEqual(len(self.mails), 1)
        self.assertEqual(self.bestaetigen(code, pw='erstes-passwort-1')[0], 400)
        self.assertEqual(self.bestaetigen(code, pw='zweites-passwort-2')[0], 200)

    def test_n2_unveraenderte_daten_innerhalb_60s_bleiben_ohne_neue_mail(self):
        self.registrieren()
        self.registrieren()
        self.assertEqual(len(self.mails), 1)

    def test_n2_geaenderte_daten_nach_sperre_bekommen_keinen_code(self):
        self.registrieren()
        for _ in range(api.CODE_VERSUCHE):
            self.bestaetigen('000000' if self.letzter_code() != '000000' else '000001')
        self.registrieren(name='Max Mustr')
        self.assertEqual(len(self.mails), 1)   # gesperrt bleibt gesperrt, auch mit neuen Daten

    def test_n2_geaenderte_daten_zaehlen_zum_mail_limit_je_adresse(self):
        for i in range(api.MAIL_JE_ADRESSE_MAX + 1):
            self.assertEqual(self.registrieren(name=f'Neu Person{"abcd"[i]}', **basis.FEST)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)

    def test_n2_falscher_name_bei_bestaetigung_scheitert_wie_falscher_code(self):
        self.registrieren()
        code = self.letzter_code()
        for name in ('Evil Eve', None, 5, 'Max'):
            st, j, _ = self.req('POST', self.BEST, {'mail': 'max@beispiel.test', 'code': code, 'passwort': PW, **({} if name is None else {'name': name})})
            self.assertEqual(st, 400, name)
        self.assertEqual(self.versuche(), 4)   # zählt als Fehlversuch
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten').fetchone()[0], 0)
        db.close()
        st, j, _ = self.bestaetigen(code, name='  max   MUSTER ')   # Schreibweise wie beim Login: Kontoname gleich
        self.assertEqual((st, j['konto']), (200, 'max.muster'), j)

    def test_n2_falscher_name_verbraucht_den_code_nicht(self):
        self.registrieren()
        code = self.letzter_code()
        self.assertEqual(self.bestaetigen(code, name='Evil Eve')[0], 400)
        self.assertEqual(self.versuche(), 1)   # die Zeile bleibt, der Code ist nicht verbraucht
        self.assertEqual(self.bestaetigen(code)[0], 200)

    def test_m2_pre_hijacking_scheitert_am_passwort(self):
        # Angreifer kennt Adresse und Namen, registriert mit eigenem Passwort; das Opfer bestätigt mit dem neuesten Code und seinem Passwort.
        self.registrieren(pw='angreifer-passwort-9')
        self.alter_code()
        self.registrieren(pw=PW)   # das Opfer registriert sich mit derselben Adresse und demselben Namen: Hash wird überschrieben
        code = self.letzter_code()
        self.assertEqual(self.bestaetigen(code, pw='angreifer-passwort-9')[0], 400)
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten').fetchone()[0], 0)
        db.close()
        st, j, sc = self.bestaetigen(code)
        self.assertEqual((st, j['konto']), (200, 'max.muster'), j)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': PW})[0], 200)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'max.muster', 'passwort': 'angreifer-passwort-9'})[0], 401)

    def test_m2_angreifer_ueberschreibt_opfer_kann_nicht_mit_altem_passwort_bestaetigen(self):
        self.registrieren()                       # Opfer
        self.alter_code()
        self.registrieren(pw='angreifer-passwort-9')   # Angreifer ersetzt Code und Hash (gleicher Name)
        code = self.letzter_code()
        self.assertEqual(self.bestaetigen(code, pw=PW)[0], 400)   # mit dem Opfer-Passwort scheitert die Bestätigung
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten').fetchone()[0], 0)
        db.close()
        self.assertEqual(self.bestaetigen(code, pw='angreifer-passwort-9')[0], 200)   # nur das zuletzt eingereichte Passwort passt

    def test_m2_falsches_passwort_zaehlt_als_fehlversuch_mit_gleicher_antwort(self):
        self.registrieren()
        code = self.letzter_code()
        falsch_code = '000000' if code != '000000' else '000001'
        a_code = self.bestaetigen(falsch_code)
        a_pw = self.bestaetigen(code, pw='falsches-passwort-1')
        a_kein_pw = self.req('POST', self.BEST, {'mail': 'max@beispiel.test', 'code': code, 'name': 'Max Muster'})
        a_kurz = self.bestaetigen(code, pw='kurz')
        a_typ = self.bestaetigen(code, pw=12345678)
        for a in (a_pw, a_kein_pw, a_kurz, a_typ):
            self.assertEqual(a[:2], a_code[:2])   # nicht unterscheidbar
        self.assertEqual(self.versuche(), 5)
        self.assertEqual(self.bestaetigen(code)[0], 400)   # fünf Fehlversuche: auch das richtige Passwort kommt nicht mehr durch
        db = self.app.db()
        self.assertEqual(db.execute('SELECT COUNT(*) FROM konten').fetchone()[0], 0)
        db.close()

    def test_m2_falscher_code_rechnet_kein_scrypt(self):
        self.registrieren()
        code = self.letzter_code()
        with mock.patch.object(api, 'scrypt_rechnen', wraps=api.scrypt_rechnen) as sr:
            self.bestaetigen('000000' if code != '000000' else '000001')
            self.bestaetigen(code, name='Evil Eve')
            self.assertEqual(sr.call_count, 0)
            self.bestaetigen(code, pw='falsches-passwort-1')
            self.assertEqual(sr.call_count, 1)   # erst nach passendem Code und Namen
            self.assertEqual(sr.call_args.args[-1], True)   # Semaphor-Variante ohne Login

    def test_m1_daten_geaendert_rechnet_kein_scrypt(self):
        self.registrieren()
        db = self.app.db()
        daten = {'name': 'max.muster', 'anzeigename': 'Max Muster', 'passwort_hash': 'scrypt$x'}
        with mock.patch.object(api, 'scrypt_rechnen', side_effect=AssertionError('scrypt')) as sr, \
                mock.patch.object(api, 'hash_passwort', side_effect=AssertionError('hash')):
            self.assertFalse(self.app.daten_geaendert(db, 'registrierung', 'max@beispiel.test', daten))
            self.assertTrue(self.app.daten_geaendert(db, 'registrierung', 'max@beispiel.test', dict(daten, name='max.mustr')))
            self.assertTrue(self.app.daten_geaendert(db, 'registrierung', 'max@beispiel.test', dict(daten, anzeigename='Max M')))
            self.assertFalse(self.app.daten_geaendert(db, 'registrierung', 'max@beispiel.test', dict(daten, passwort_hash='scrypt$y')))
            self.assertEqual(sr.call_count, 0)
        db.close()

    def test_m1_zweite_registrierung_rechnet_gleich_viele_scrypt_wie_bei_vergebener_adresse(self):
        def zaehle(mail, name):
            with mock.patch.object(api, 'scrypt_rechnen', wraps=api.scrypt_rechnen) as sr:
                self.registrieren(name=name, mail=mail)
                return sr.call_count
        self.konto_mit_mail('lena', 'lena@beispiel.test')
        vergeben = zaehle('lena@beispiel.test', 'Neu Person')
        frei_erste = zaehle('frei@beispiel.test', 'Frei Person')
        frei_zweite = zaehle('frei@beispiel.test', 'Frei Person')   # gleiche Daten: nur der eigene Hash
        self.assertEqual((vergeben, frei_erste, frei_zweite), (1, 1, 1))

    def test_n9_code_eingaben_haben_eigenen_zaehler(self):
        self.assertEqual(len({id(z) for z in (self.app.limits, self.app.limits_fehl, self.app.limits_mail, self.app.limits_captcha,
                                              self.app.limits_code)}), 5)
        self.assertEqual(self.bestaetigen('000000', **{'X-Real-IP': '203.0.113.9'})[0], 400)
        self.assertTrue(any(k.startswith('cp:') for k in self.app.limits_code.daten))
        self.assertFalse(any(k.startswith('cp:') for k in self.app.limits_mail.daten))
        self.assertEqual(self.app.limits_code.max_schluessel, api.ZAEHLER_MAX_CODE)
        self.app.limits_code.max_schluessel = 1   # H-1: eigene, verdrängende Tabelle: voll heißt älteste Einträge raus, nie 429 für Neue
        self.assertEqual(self.bestaetigen('000000', **{'X-Real-IP': '203.0.113.10'})[0], 400)
        self.assertEqual(len(self.app.limits_code.daten), 1)
        self.assertEqual(self.registrieren()[:2], (200, {'ok': True}))

    def test_n11_passwort_aendern_macht_offene_einladungen_ungueltig(self):
        tok = self.konto('lena', 'spieler', pw='altes-passwort-1')
        db = self.app.db()
        token = self.app.einladung_erzeugen(db, 'lena').split('einladung=')[1]
        db.close()
        self.assertEqual(self.req('GET', '/api/einladung?token=' + token)[0], 200)
        st, _, _ = self.req('PUT', '/api/ich/passwort', {'alt': 'altes-passwort-1', 'neu': 'neues-passwort-2'}, cookie=tok)
        self.assertEqual(st, 200)
        self.assertEqual(self.req('GET', '/api/einladung?token=' + token)[0], 404)
        self.assertEqual(self.req('POST', '/api/einladung', {'token': token, 'passwort': 'angreifer-passwort-9'})[0], 404)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'})[0], 200)

    def test_n3_registrierungen_sperren_den_reset_nicht(self):
        self.konto_mit_mail()
        for i in range(api.MAIL_JE_ADRESSE_MAX):
            self.assertEqual(self.registrieren(name=f'Neu Person{i}', mail='lena@beispiel.test')[0], 200)
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX)   # Hinweise an den Inhaber
        self.assertEqual(self.vergessen('lena@beispiel.test', **basis.FEST)[:2], (200, {'ok': True}))
        self.assertEqual(len(self.mails), api.MAIL_JE_ADRESSE_MAX + 1)
        self.assertRegex(self.code_aus(self.mails[-1]), r'^\d{6}$')   # der Reset-Code kam an
        self.assertTrue(any(k.startswith('m:registrierung:') and k.endswith(':lena@beispiel.test') for k in self.app.limits_eingabe.daten))   # je Netz
        self.assertIn('m:reset:' + api.ip_gruppe(basis.FEST['X-Real-IP']) + ':lena@beispiel.test', self.app.limits_eingabe.daten)   # je Netz

    def test_n3_limit_je_adresse_antwortet_still_ohne_mail(self):
        self.konto_mit_mail()
        erfolg = self.vergessen('lena@beispiel.test', **basis.FEST)
        for _ in range(api.MAIL_JE_ADRESSE_MAX):
            self.alter_code()
            self.vergessen('lena@beispiel.test', **basis.FEST)
        mails_vorher = len(self.mails)
        self.alter_code()
        limit = self.vergessen('lena@beispiel.test', **basis.FEST)
        self.assertEqual((limit[0], limit[1]), (erfolg[0], erfolg[1]))
        self.assertEqual(len(self.mails), mails_vorher)
        self.assertEqual(self.registrieren(name='Neu Person', mail='neu@beispiel.test')[:2], (200, {'ok': True}))

    def test_n4_volle_mail_und_fehlklasse_blockieren_den_login_nicht(self):
        self.konto_mit_mail()
        self.app.limits_mail.max_schluessel = 0
        self.app.limits_fehl.max_schluessel = 0
        self.assertEqual(self.req('GET', '/api/captcha')[0], 200)   # H-1: Captcha-Tabelle verdrängt, sie sperrt nie
        self.assertEqual(self.registrieren(captcha=KEINS)[0], 400)   # H-1: reg: liegt nicht mehr in limits_mail; ohne Captcha bleibt es 400
        vorher = len(self.mails)
        self.assertEqual(self.vergessen('lena', **basis.FEST)[:2], (200, {'ok': True}))   # volle limits_mail (Konto-Deckel): still keine Mail
        self.assertEqual(len(self.mails), vorher)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch-falsch'}, kopf=basis.FEST)[0], 401)   # fail-open: kein 429
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'altes-passwort-1'}, kopf=basis.FEST)[0], 200)

    def test_n4_klassen_haben_eigene_tabellen(self):
        self.assertEqual(len({id(z) for z in (self.app.limits, self.app.limits_fehl, self.app.limits_mail, self.app.limits_captcha)}), 4)
        self.konto_mit_mail()
        self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'falsch-falsch'}, kopf=basis.FEST)
        self.vergessen('lena')
        self.assertTrue(any(k.startswith('ip:') for k in self.app.limits.daten))
        self.assertFalse(any(k.startswith(('kf:', 'm:', 'cap:', 'mail:')) for k in self.app.limits.daten))
        self.assertTrue(any(k.startswith('kf:') for k in self.app.limits_fehl.daten))
        self.assertTrue(any(k.startswith('m:') for k in self.app.limits_eingabe.daten))
        self.assertTrue(any(k.startswith('cap:') for k in self.app.limits_captcha.daten))

    def test_n6_reset_macht_offene_einladungen_ungueltig(self):
        self.konto_mit_mail()
        db = self.app.db()
        link = self.app.einladung_erzeugen(db, 'lena')
        db.close()
        token = link.split('einladung=')[1]
        self.assertEqual(self.req('GET', '/api/einladung?token=' + token)[0], 200)
        self.vergessen('lena')
        self.assertEqual(self.req('POST', '/api/passwort-neu', {'mail': 'lena@beispiel.test', 'code': self.letzter_code(), 'passwort': 'neues-passwort-2'})[0], 200)
        self.assertEqual(self.req('GET', '/api/einladung?token=' + token)[0], 404)
        self.assertEqual(self.req('POST', '/api/einladung', {'token': token, 'passwort': 'angreifer-passwort-9'})[0], 404)
        self.assertEqual(self.req('POST', '/api/login', {'name': 'lena', 'passwort': 'neues-passwort-2'})[0], 200)

    def test_n7_abgelaufene_codes_werden_aufgeraeumt(self):
        db = self.app.db()
        db.execute("INSERT INTO mailcodes VALUES('registrierung','alt@beispiel.test','x',0,?,'{}')", (api.jetzt() - 1000,))
        db.close()
        self.registrieren(mail='neu@beispiel.test')
        db = self.app.db()
        self.assertEqual([r[0] for r in db.execute('SELECT mail FROM mailcodes')], ['neu@beispiel.test'])
        db.close()

    def test_n8_prozent_im_lokalteil_verboten(self):
        for m in ('a%b@beispiel.test', 'a@b%c@beispiel.test', '%a@beispiel.test'):
            self.assertIsNone(api.MAIL_RE.match(m), m)
            self.assertEqual(self.registrieren(mail=m)[0], 400, m)
        self.assertIsNotNone(api.MAIL_RE.match('a.b+c_d-e@beispiel.test'))
        self.assertEqual(self.mails, [])

    def test_n8_ipv4_mapped_ipv6_zaehlt_als_ipv4(self):
        self.assertEqual(api.ip_schluessel('::ffff:203.0.113.7'), '203.0.113.7')
        self.assertEqual(api.ip_schluessel('::FFFF:203.0.113.7'), api.ip_schluessel('203.0.113.7'))
        self.assertEqual(api.ip_schluessel('::1'), '::/64')
        self.assertEqual(api.ip_schluessel('2001:db8:1:2::1'), '2001:db8:1:2::/64')


class TestKonten(MailBasis):
    def test_mail_eindeutig_in_der_db(self):
        self.konto_mit_mail('lena', 'x@beispiel.test')
        self.konto('anna', 'spieler', anzeige='Anna')
        db = self.app.db()
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("UPDATE konten SET mail='x@beispiel.test' WHERE name='anna'")
        db.execute("UPDATE konten SET mail=NULL WHERE name='anna'")   # mehrere Konten ohne Mail sind erlaubt
        db.close()

    def test_cli_mail_setzen(self):
        self.konto('lena', 'spieler', anzeige='Lena')
        self.konto('anna', 'spieler', anzeige='Anna')
        with mock.patch.dict(os.environ, {'DARTS_DB': self.db}), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(api.main(['mail-setzen', '--name', 'Lena', '--mail', 'Lena@Beispiel.test']), 0)
            self.assertEqual(api.main(['mail-setzen', '--name', 'anna', '--mail', 'lena@beispiel.test']), 1)
            self.assertEqual(api.main(['mail-setzen', '--name', 'nobody', '--mail', 'n@beispiel.test']), 1)
            self.assertEqual(api.main(['mail-setzen', '--name', 'anna', '--mail', 'kaputt']), 1)
        db = self.app.db()
        self.assertEqual(db.execute("SELECT mail FROM konten WHERE name='lena'").fetchone()[0], 'lena@beispiel.test')
        db.close()


if __name__ == '__main__':
    unittest.main()
