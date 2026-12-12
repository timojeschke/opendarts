# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests für die englische Fassung der API: Wörterbuch, X-Sprache, Sprache je Konto, Migration und Mails.

  python3 -m unittest discover -s api
"""
import ast
import glob
import os
import re
import sqlite3
import time
import unittest

import profil
import test_darts_api as basis
import texte_en
from test_darts_api import Basis, api
from test_registrierung import PW, MailBasis

HIER = os.path.dirname(os.path.abspath(__file__))


def fehlertexte(pfad):
    """Alle Texte, die als Fehler an die Oberfläche gehen: zweites Argument von Fehler(…)/F(…), 'fehler'-Werte und
    ValueError-Gründe in online.py (die landen in „Aufnahme ungültig: …“). f-Strings werden zu Texten mit „{}“."""
    with open(pfad, encoding='utf-8') as f:
        baum = ast.parse(f.read())
    konst = {n.targets[0].id: n.value.value for n in baum.body if isinstance(n, ast.Assign) and len(n.targets) == 1
             and isinstance(n.targets[0], ast.Name) and isinstance(n.value, ast.Constant) and isinstance(n.value.value, str)}

    def texte(k):
        if isinstance(k, ast.Constant) and isinstance(k.value, str):
            return [k.value]
        if isinstance(k, ast.JoinedStr):
            return [''.join(p.value if isinstance(p, ast.Constant) else '{}' for p in k.values)]
        if isinstance(k, ast.IfExp):
            return texte(k.body) + texte(k.orelse)
        if isinstance(k, ast.Name) and k.id in konst:
            return [konst[k.id]]
        raise AssertionError(f'{pfad}:{k.lineno}: Fehlertext nicht statisch auswertbar, bitte eine Konstante oder einen f-String nehmen')

    gefunden = []
    for n in ast.walk(baum):
        if isinstance(n, ast.Call):
            f = n.func
            name = f.id if isinstance(f, ast.Name) else f.attr if isinstance(f, ast.Attribute) else None
            if name in ('Fehler', 'F') and len(n.args) >= 2:
                gefunden += texte(n.args[1])
            elif name == 'ValueError' and os.path.basename(pfad) == 'online.py' and n.args:
                gefunden += texte(n.args[0])
        elif isinstance(n, ast.Dict):
            for k, v in zip(n.keys, n.values):
                if isinstance(k, ast.Constant) and k.value == 'fehler' and isinstance(v, (ast.Constant, ast.JoinedStr)):
                    gefunden += texte(v)
    return gefunden


def alle_fehlertexte():
    dateien = [p for p in sorted(glob.glob(os.path.join(HIER, '*.py')))
               if not os.path.basename(p).startswith('test_') and os.path.basename(p) != 'texte_en.py']
    return {t for p in dateien for t in fehlertexte(p)}


class TestWoerterbuch(unittest.TestCase):
    def test_jeder_fehlertext_im_code_hat_einen_eintrag(self):
        fehlt = sorted(alle_fehlertexte() - set(texte_en.FEHLER))
        self.assertEqual(fehlt, [], 'Fehlertext ohne Eintrag in api/texte_en.py')

    def test_kein_toter_eintrag(self):
        tot = sorted(set(texte_en.FEHLER) - alle_fehlertexte())
        self.assertEqual(tot, [], 'Eintrag in api/texte_en.py ohne Text im Code')

    def test_platzhalter_passen(self):
        for de, en in texte_en.FEHLER.items():
            n = de.count('{}')
            self.assertEqual(sorted(set(re.findall(r'\{(\d+)\}', en))), [str(i) for i in range(n)], de)
            self.assertEqual(re.sub(r'\{\d+\}', '', en).count('{') + re.sub(r'\{\d+\}', '', en).count('}'), 0, f'lose Klammer: {en}')
            self.assertNotEqual(en.strip(), '', de)
            self.assertNotEqual(en, de, f'noch nicht übersetzt: {de}')

    def test_mail_zwecke_vollstaendig(self):
        self.assertEqual(set(texte_en.MAIL), set(api.MAIL_TEXTE))
        self.assertEqual(set(texte_en.MAIL_RAHMEN), set(api.MAIL_RAHMEN))

    def test_uebersetze(self):
        self.assertEqual(texte_en.uebersetze('Nicht gefunden.'), 'Not found.')
        self.assertEqual(texte_en.uebersetze('Zu viele Fehlversuche. Bitte in 7 Minuten erneut versuchen.'),
                         'Too many failed attempts. Please try again in 7 minutes.')
        self.assertEqual(texte_en.uebersetze('Feld wuerfe.x ungültig.'), 'Field wuerfe.x is invalid.')
        self.assertEqual(texte_en.uebersetze('Feld a: 1 bis 9 Zeichen.'),
                         'Field a: 1 to 9 characters.')
        self.assertEqual(texte_en.uebersetze('Aufnahme ungültig: Nicht am Zug.'), 'Invalid visit: not your turn.')
        self.assertEqual(texte_en.uebersetze('Unbekannter Text.'), 'Unbekannter Text.')

    def test_eingesetzte_werte_werden_nie_als_vorlage_gelesen(self):
        self.assertEqual(texte_en.uebersetze('Konto {0} {x} gibt es nicht.'), 'Account {0} {x} does not exist.')
        self.assertEqual(texte_en.uebersetze('Konto \n{} gibt es nicht.'), 'Account \n{} does not exist.')

    def test_langer_text_bleibt_deutsch_und_ist_schnell(self):
        # Ein Text über der Grenze passt zu einem Muster, wird aber nie übersetzt; Muster laufen gar nicht erst
        for lang in ('Feld ' + 'x' * texte_en.MAX_UEBERSETZ_LAENGE + ' ungültig.', 'Konto ' + 'a ' * 20000 + 'gibt es nicht.',
                     'Feld ' + 'x' * 100000):
            self.assertGreater(len(lang), texte_en.MAX_UEBERSETZ_LAENGE)
            t0 = time.monotonic()
            self.assertEqual(texte_en.uebersetze(lang), lang)
            self.assertLess(time.monotonic() - t0, 0.5)
        knapp = 'Feld ' + 'x' * (texte_en.MAX_UEBERSETZ_LAENGE - len('Feld  ungültig.')) + ' ungültig.'
        self.assertEqual(len(knapp), texte_en.MAX_UEBERSETZ_LAENGE)
        self.assertTrue(texte_en.uebersetze(knapp).startswith('Field '))   # genau an der Grenze wird noch übersetzt

    def test_werte_gleich_woerterbuchtext_bleiben_unveraendert(self):
        # (deutscher Text, englischer Text): ein Name, der selbst ein Wörterbuchtext ist, wird nur in Grund-Texten mitübersetzt
        faelle = [(f'Feld {w} ungültig.', f'Field {w} is invalid.') for w in ('Nicht gefunden.', 'Kein Bild.', 'Nicht am Zug')]
        faelle += [(f'Konto {w} gibt es nicht.', f'Account {w} does not exist.') for w in ('Match ist beendet', 'Darts nach dem Check')]
        faelle += [(f'Feld {w}: 1 bis 9 Zeichen.', f'Field {w}: 1 to 9 characters.') for w in ('Nicht am Zug',)]
        for de, en in faelle:
            self.assertEqual(texte_en.uebersetze(de), en)
        # Gründe aus online.py werden weiter übersetzt, aber nur in den drei Grund-Texten
        for vorlage, en in (('Aufnahme ungültig: {}.', 'Invalid visit: {0}.'), ('Korrektur ungültig: {}.', 'Invalid correction: {0}.'),
                            ('Darts ungültig: {}.', 'Invalid darts: {0}.')):
            for grund in texte_en.GRUENDE:
                self.assertEqual(texte_en.uebersetze(vorlage.format(grund)), en.format(texte_en.FEHLER[grund]))
        # ein Wert, der kein Grund ist, bleibt auch im Grund-Text unverändert
        self.assertEqual(texte_en.uebersetze('Aufnahme ungültig: Kein Bild..'), 'Invalid visit: Kein Bild..')   # „Kein Bild.“ ist kein Grund

    def test_sprache_pruefen_ist_streng(self):
        self.assertEqual(texte_en.sprache_pruefen('en'), 'en')
        for v in (None, '', 'de', 'EN', 'en ', ' en', 'en-GB', 'fr', 'en\n', 'e', 5, ['en']):
            self.assertEqual(texte_en.sprache_pruefen(v), 'de', repr(v))


class TestHeader(Basis):
    def test_en_liefert_englischen_fehler(self):
        st, j, _ = self.req('GET', '/api/ich', kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (401, {'fehler': 'Not signed in.'}))

    def test_ohne_header_deutsch(self):
        st, j, _ = self.req('GET', '/api/ich')
        self.assertEqual((st, j), (401, {'fehler': 'Nicht angemeldet.'}))

    def test_de_und_ungueltige_werte_deutsch(self):
        for v in ('de', 'EN', 'fr', 'en,de', 'en;q=1', '', ' ', 'e', 'english'):
            st, j, _ = self.req('GET', '/api/ich', kopf={'X-Sprache': v})
            self.assertEqual(j, {'fehler': 'Nicht angemeldet.'}, repr(v))

    def test_wert_wird_nie_gespiegelt(self):
        st, j, _ = self.req('GET', '/api/ich', kopf={'X-Sprache': '<b>x</b>'})
        self.assertEqual(j, {'fehler': 'Nicht angemeldet.'})
        self.assertNotIn('<b>', str(j))

    def test_fehler_mit_eingesetztem_wert(self):
        st, j, _ = self.req('POST', '/api/koppeln', {'code': 'abc'}, kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (400, {'fehler': 'Please enter the 9-digit code.'}))
        st, j, _ = self.req('POST', '/api/koppeln', {'code': 'abc'})
        self.assertEqual((st, j), (400, {'fehler': 'Bitte den 9-stelligen Code eingeben.'}))

    def test_404_und_csrf_englisch(self):
        tok = self.konto('anna')
        self.assertEqual(self.req('GET', '/api/gibtsnicht', cookie=tok, kopf={'X-Sprache': 'en'})[1], {'fehler': 'Not found.'})
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok, origin='https://boese.example', kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (403, {'fehler': 'Origin not allowed.'}))

    def test_erfolgsantwort_bleibt_unveraendert(self):
        tok = self.konto('anna', anzeige='Nicht gefunden.')
        st, j, _ = self.req('GET', '/api/ich', cookie=tok, kopf={'X-Sprache': 'en'})
        self.assertEqual(st, 200)
        self.assertEqual(j['anzeigename'], 'Nicht gefunden.')   # nur der Wert unter „fehler“ bei Fehlern wird übersetzt


class TestSpracheJeKonto(Basis):
    def test_neues_konto_hat_keine_gewaehlte_sprache(self):
        tok = self.konto('anna')
        st, j, _ = self.req('GET', '/api/ich', cookie=tok)
        self.assertEqual((st, j['sprache']), (200, None))   # NULL = nie gewählt: der Browser entscheidet

    def test_eigene_sprache_setzen(self):
        tok = self.konto('anna')
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok)
        self.assertEqual((st, j), (200, {'sprache': 'en'}))
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'], 'en')
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'de'}, cookie=tok)
        self.assertEqual((st, j), (200, {'sprache': 'de'}))
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'], 'de')

    def test_rate_limit_je_konto(self):
        anna, bernd = self.konto('anna'), self.konto('bernd')
        for i in range(api.SPRACHE_PRO_MINUTE):
            wert = 'en' if i % 2 == 0 else 'de'
            self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': wert}, cookie=anna)[0], 200, i)
        letzte = 'de'   # der 20. Aufruf (Index 19) setzte 'de'
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=anna)
        self.assertEqual((st, j), (429, {'fehler': 'Zu viele Anfragen, bitte kurz warten.'}))
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=anna, kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (429, {'fehler': 'Too many requests, please wait a moment.'}))
        self.assertEqual(self.req('GET', '/api/ich', cookie=anna)[1]['sprache'], letzte)   # Konto bleibt bei der letzten erlaubten Sprache
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=bernd)[0], 200)   # Limit gilt je Konto

    def test_fremde_konten_bleiben_unberuehrt(self):
        anna, bernd = self.konto('anna'), self.konto('bernd')
        admin = self.konto('timo', 'admin')
        # Konto im Body oder Pfad wird nie gelesen: es ändert sich nur das eigene Konto
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en', 'konto': 'bernd', 'name': 'bernd'}, cookie=anna)[0], 200)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=admin)[0], 200)
        self.assertIsNone(self.req('GET', '/api/ich', cookie=bernd)[1]['sprache'])
        for pfad in ('/api/ich/sprache/bernd', '/api/verwaltung/konten/bernd/sprache'):
            self.assertIn(self.req('PUT', pfad, {'sprache': 'en'}, cookie=anna)[0], (403, 404))
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/bernd', {'sprache': 'en'}, cookie=admin)
        self.assertIsNone(self.req('GET', '/api/ich', cookie=bernd)[1]['sprache'])
        db = sqlite3.connect(self.db)
        sprachen = dict(db.execute('SELECT name, sprache FROM konten'))
        db.close()
        self.assertEqual(sprachen, {'anna': 'en', 'bernd': None, 'timo': 'en'})

    def test_ungueltiger_wert_400(self):
        tok = self.konto('anna')
        for v in ('fr', 'EN', 'en ', '', None, 5, True, ['en'], {'a': 1}):
            st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': v}, cookie=tok)
            self.assertEqual((st, j), (400, {'fehler': 'Sprache muss de oder en sein.'}), repr(v))
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {}, cookie=tok)[0], 400)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', roh=b'[]', cookie=tok)[0], 400)
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'fr'}, cookie=tok, kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (400, {'fehler': 'Language must be de or en.'}))
        self.assertIsNone(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'])

    def test_ohne_sitzung_und_ohne_csrf_abgewiesen(self):
        tok = self.konto('anna')
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'})[0], 401)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok, origin=None)[0], 403)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok, typ='text/plain')[0], 403)
        self.assertEqual(self.req('GET', '/api/ich/sprache', cookie=tok)[0], 405)
        self.assertIsNone(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'])

    def test_check_der_db_lehnt_anderes_ab(self):
        self.konto('anna')
        db = sqlite3.connect(self.db)
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("UPDATE konten SET sprache='fr' WHERE name='anna'")
        db.execute("UPDATE konten SET sprache=NULL WHERE name='anna'")   # NULL = nie gewählt ist erlaubt
        db.execute("UPDATE konten SET sprache='en' WHERE name='anna'")
        db.close()

    def test_put_setzt_nie_null(self):
        tok = self.konto('anna')
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok)[0], 200)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': None}, cookie=tok)[0], 400)
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'], 'en')


class TestMigration(Basis):
    def alte_db(self, name):
        """Stand vor dieser Änderung: schema_profil 3, Konto ohne Spalte sprache."""
        alt = os.path.join(self.tmp.name, name)
        db = api.verbinde(alt)
        db.execute('CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
        db.execute("CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1, "
                   "passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL)")
        for sql in profil.SCHEMA_1 + profil.SCHEMA_2 + profil.SCHEMA_3:
            db.execute(sql)
        db.execute("INSERT INTO meta VALUES('schema_profil', '3')")
        db.execute("INSERT INTO konten(name, anzeigename, rolle, erstellt, geaendert) VALUES('anna','Anna','spieler',1,1)")
        db.commit()
        return db

    def test_alte_db_bekommt_spalte_und_ist_idempotent(self):
        db = self.alte_db('alt-sprache.db')
        self.assertNotIn('sprache', [r[1] for r in db.execute('PRAGMA table_info(konten)')])
        profil.migriere(db)
        profil.migriere(db)   # zweiter Lauf ändert nichts und scheitert nicht
        spalten = {r['name']: r for r in db.execute('PRAGMA table_info(konten)')}
        self.assertEqual((spalten['sprache']['type'], spalten['sprache']['notnull'], spalten['sprache']['dflt_value']), ('TEXT', 0, None))
        self.assertIsNone(db.execute("SELECT sprache FROM konten WHERE name='anna'").fetchone()[0])   # bestehende Konten: nie gewählt
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()[0], '4')
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("UPDATE konten SET sprache='fr'")
        db.close()

    def test_ganze_migration_auf_alter_db_zweimal(self):
        """Die volle Migration (Haupt- und Profil-Schema) auf einer echten DB im Stand vor dieser Änderung."""
        self.konto('anna')
        db = sqlite3.connect(self.db)
        db.execute('ALTER TABLE konten DROP COLUMN sprache')
        db.execute("UPDATE meta SET wert='3' WHERE schluessel='schema_profil'")
        db.commit()
        db.close()
        api.migriere(self.db)
        api.migriere(self.db)
        db = sqlite3.connect(self.db)
        self.assertIn('sprache', [r[1] for r in db.execute('PRAGMA table_info(konten)')])
        self.assertEqual(db.execute("SELECT name, sprache FROM konten").fetchall(), [('anna', None)])
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0], '5')
        db.close()

    def test_frische_db_hat_die_spalte(self):
        db = sqlite3.connect(self.db)
        self.assertIn('sprache', [r[1] for r in db.execute('PRAGMA table_info(konten)')])
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()[0], str(profil.SCHEMA_PROFIL))
        db.close()


class TestMailInhalt(unittest.TestCase):
    DEUTSCH = ('Hallo', 'gültig', 'Ignoriere', 'Code zur', 'Passwort vergessen')

    def test_je_zweck_englisch(self):
        for zweck in api.MAIL_TEXTE:
            code = None if zweck == 'vorhanden' else '123456'
            betreff, text_, html_ = api.mail_inhalt(zweck, 'Max <M>', code, 'https://app.opendarts.eu', 'en')
            self.assertTrue(betreff.endswith(' · OpenDarts'), betreff)
            self.assertIn('Hello Max <M>,', text_)
            self.assertIn('Hello Max &lt;M&gt;,', html_)
            self.assertIn('<html lang="en">', html_)
            for de in self.DEUTSCH:
                self.assertNotIn(de, betreff + text_ + html_, zweck)
            if code:
                self.assertIn('123456', text_)
                self.assertIn('valid for 15 minutes.', text_)
                self.assertIn('<b style="color:#0f7a3e;">15 minutes</b>', html_)
        self.assertEqual(api.mail_inhalt('registrierung', 'M', '123456', 'https://x', 'en')[0], 'Your registration code · OpenDarts')
        self.assertEqual(api.mail_inhalt('passwort', 'M', '123456', 'https://x', 'en')[0], 'Your code to reset your password · OpenDarts')
        self.assertEqual(api.mail_inhalt('vorhanden', 'M', None, 'https://x', 'en')[0], 'There is already an account for this address · OpenDarts')

    def test_je_zweck_deutsch_unveraendert(self):
        for zweck in api.MAIL_TEXTE:
            code = None if zweck == 'vorhanden' else '123456'
            standard = api.mail_inhalt(zweck, 'Max', code, 'https://app.opendarts.eu')
            self.assertEqual(standard, api.mail_inhalt(zweck, 'Max', code, 'https://app.opendarts.eu', 'de'))
            self.assertEqual(standard, api.mail_inhalt(zweck, 'Max', code, 'https://app.opendarts.eu', 'fr'))   # alles außer 'en' ist deutsch
            betreff, text_, html_ = standard
            self.assertIn('Hallo Max,', text_)
            self.assertIn('<html lang="de">', html_)
            if code:
                self.assertIn('Der Code ist 15 Minuten gültig.', text_)
                self.assertIn('Der Code ist <b style="color:#0f7a3e;">15 Minuten</b> gültig.', html_)
        self.assertEqual(api.mail_inhalt('registrierung', 'Max', '123456', 'https://x')[0], 'Dein Code zur Registrierung · OpenDarts')


class TestMailWeg(MailBasis):
    def bestaetigen(self, name, mail, code, **kopf):
        return self.req('POST', '/api/registrieren/bestaetigen', {'name': name, 'mail': mail, 'code': code, 'passwort': PW}, kopf=kopf)

    def sprache_von(self, konto):
        db = sqlite3.connect(self.db)
        z = db.execute('SELECT sprache FROM konten WHERE name=?', (konto,)).fetchone()
        db.close()
        return z[0]

    def test_registrierung_englisch_mail_und_konto(self):
        st, j, _ = self.registrieren(**{'X-Sprache': 'en'})
        self.assertEqual((st, j), (200, {'ok': True}))
        m = self.mails[-1]
        self.assertEqual(m['Subject'], 'Your registration code · OpenDarts')
        self.assertIn('Hello Max Muster,', m.get_body(preferencelist=('plain',)).get_content())
        # Die Bestätigung braucht den Header nicht: die Sprache steckt im Code-Datensatz
        st, j, _ = self.bestaetigen('Max Muster', 'max@beispiel.test', self.letzter_code())
        self.assertEqual(st, 200, j)
        self.assertEqual(self.sprache_von('max.muster'), 'en')

    def test_registrierung_deutsch_speichert_keine_gewaehlte_sprache(self):
        self.assertEqual(self.registrieren(name='Uwe Test', mail='uwe@beispiel.test', **{'X-Sprache': 'de'})[0], 200)
        self.assertEqual(self.bestaetigen('Uwe Test', 'uwe@beispiel.test', self.letzter_code())[0], 200)
        self.assertIsNone(self.sprache_von('uwe.test'))

    def test_registrierung_deutsch_ohne_und_mit_ungueltigem_header(self):
        for i, kopf in enumerate(({}, {'X-Sprache': 'fr'}, {'X-Sprache': 'EN'})):
            mail = f'u{i}@beispiel.test'
            self.assertEqual(self.registrieren(name=f'Uwe Test{"ab"[i % 2]}{i}', mail=mail, **kopf)[0], 200)
            self.assertEqual(self.mails[-1]['Subject'], 'Dein Code zur Registrierung · OpenDarts')
        self.assertEqual(len(self.mails), 3)

    def test_erneutes_absenden_mit_anderer_sprache_speichert_die_letzte(self):
        # Dokumentiertes Verhalten: kein neuer Code (die Mail bleibt in der ersten Sprache), die gespeicherte Sprache ist die letzte Eingabe
        for erst, dann in (('en', 'de'), ('de', 'en')):
            name = 'Max Muster' if erst == 'en' else 'Uwe Test'
            mail = f'{erst}@beispiel.test'
            vorher = len(self.mails)
            self.assertEqual(self.registrieren(name=name, mail=mail, **{'X-Sprache': erst})[0], 200)
            self.assertEqual(self.registrieren(name=name, mail=mail, **{'X-Sprache': dann})[0], 200)
            self.assertEqual(len(self.mails), vorher + 1)
            st, j, _ = self.bestaetigen(name, mail, self.letzter_code())
            self.assertEqual(st, 200, j)
            self.assertEqual(self.sprache_von(name.lower().replace(' ', '.')), 'en' if dann == 'en' else None)

    def test_sprachwechsel_beim_erneuten_absenden_gibt_keinen_neuen_code(self):
        self.assertEqual(self.registrieren(**{'X-Sprache': 'en'})[0], 200)
        self.assertEqual(self.registrieren(**{'X-Sprache': 'de'})[0], 200)
        self.assertEqual(len(self.mails), 1, 'die Wartezeit für neue Codes gilt auch bei anderer Sprache')

    def test_passwort_vergessen_nimmt_sprache_des_kontos(self):
        self.konto_mit_mail()
        db = self.app.db()
        db.execute("UPDATE konten SET sprache='en' WHERE name='lena'")
        db.close()
        self.assertEqual(self.vergessen('lena')[0], 200)   # ohne Header: die Mail kommt trotzdem englisch
        self.assertEqual(self.mails[-1]['Subject'], 'Your code to reset your password · OpenDarts')
        self.assertIn('Hello Lena Muster,', self.mails[-1].get_body(preferencelist=('plain',)).get_content())

    def test_passwort_vergessen_deutsch_trotz_englischem_header(self):
        self.konto_mit_mail()   # Konto ist deutsch
        self.assertEqual(self.vergessen('lena', **{'X-Sprache': 'en'})[0], 200)
        self.assertEqual(self.mails[-1]['Subject'], 'Dein Code zum Zurücksetzen des Passworts · OpenDarts')

    def test_hinweis_vorhandene_adresse_in_sprache_des_kontos(self):
        self.konto_mit_mail()
        db = self.app.db()
        db.execute("UPDATE konten SET sprache='en' WHERE name='lena'")
        db.close()
        self.assertEqual(self.registrieren(name='Neu Name', mail='lena@beispiel.test')[0], 200)
        self.assertEqual(self.mails[-1]['Subject'], 'There is already an account for this address · OpenDarts')


if __name__ == '__main__':
    unittest.main()
