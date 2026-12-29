# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for the English version of the API: dictionary, X-Sprache, language per account, migration and mails.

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
import test_darts_api as base
import texte_en
from test_darts_api import Basis, api
from test_registrierung import PW, MailBase

HERE = os.path.dirname(os.path.abspath(__file__))


def error_texts(path):
    """All texts that go to the interface as errors: second argument of Fehler(…)/F(…), 'fehler' values and
    ValueError reasons in online.py (they end up in \"Aufnahme ungültig: …\"). f-strings become texts with \"{}\"."""
    with open(path, encoding='utf-8') as f:
        tree = ast.parse(f.read())
    constant = {n.targets[0].id: n.value.value for n in tree.body if isinstance(n, ast.Assign) and len(n.targets) == 1
             and isinstance(n.targets[0], ast.Name) and isinstance(n.value, ast.Constant) and isinstance(n.value.value, str)}

    def texts(k):
        if isinstance(k, ast.Constant) and isinstance(k.value, str):
            return [k.value]
        if isinstance(k, ast.JoinedStr):
            return [''.join(p.value if isinstance(p, ast.Constant) else '{}' for p in k.values)]
        if isinstance(k, ast.IfExp):
            return texts(k.body) + texts(k.orelse)
        if isinstance(k, ast.Name) and k.id in constant:
            return [constant[k.id]]
        raise AssertionError(f'{path}:{k.lineno}: Fehlertext nicht statisch auswertbar, bitte eine Konstante oder einen f-String nehmen')

    found = []
    for n in ast.walk(tree):
        if isinstance(n, ast.Call):
            f = n.func
            name = f.id if isinstance(f, ast.Name) else f.attr if isinstance(f, ast.Attribute) else None
            if name in ('Fehler', 'F') and len(n.args) >= 2:
                found += texts(n.args[1])
            elif name == 'ValueError' and os.path.basename(path) == 'online.py' and n.args:
                found += texts(n.args[0])
        elif isinstance(n, ast.Dict):
            for k, v in zip(n.keys, n.values):
                if isinstance(k, ast.Constant) and k.value == 'fehler' and isinstance(v, (ast.Constant, ast.JoinedStr)):
                    found += texts(v)
    return found


def all_error_texts():
    files = [p for p in sorted(glob.glob(os.path.join(HERE, '*.py')))
               if not os.path.basename(p).startswith('test_') and os.path.basename(p) != 'texte_en.py']
    return {t for p in files for t in error_texts(p)}


class TestDictionary(unittest.TestCase):
    def test_every_error_text_in_code_has_an_entry(self):
        missing = sorted(all_error_texts() - set(texte_en.FEHLER))
        self.assertEqual(missing, [], 'Fehlertext ohne Eintrag in api/texte_en.py')

    def test_no_dead_entry(self):
        dead = sorted(set(texte_en.FEHLER) - all_error_texts())
        self.assertEqual(dead, [], 'Eintrag in api/texte_en.py ohne Text im Code')

    def test_placeholders_fit(self):
        for de, en in texte_en.FEHLER.items():
            n = de.count('{}')
            self.assertEqual(sorted(set(re.findall(r'\{(\d+)\}', en))), [str(i) for i in range(n)], de)
            self.assertEqual(re.sub(r'\{\d+\}', '', en).count('{') + re.sub(r'\{\d+\}', '', en).count('}'), 0, f'lose Klammer: {en}')
            self.assertNotEqual(en.strip(), '', de)
            self.assertNotEqual(en, de, f'noch nicht übersetzt: {de}')

    def test_mail_purposes_complete(self):
        self.assertEqual(set(texte_en.MAIL), set(api.MAIL_TEXTS))
        self.assertEqual(set(texte_en.MAIL_RAHMEN), set(api.MAIL_RAHMEN))

    def test_translate(self):
        self.assertEqual(texte_en.uebersetze('Nicht gefunden.'), 'Not found.')
        self.assertEqual(texte_en.uebersetze('Zu viele Fehlversuche. Bitte in 7 Minuten erneut versuchen.'),
                         'Too many failed attempts. Please try again in 7 minutes.')
        self.assertEqual(texte_en.uebersetze('Feld wuerfe.x ungültig.'), 'Field wuerfe.x is invalid.')
        self.assertEqual(texte_en.uebersetze('Feld a: 1 bis 9 Zeichen.'),
                         'Field a: 1 to 9 characters.')
        self.assertEqual(texte_en.uebersetze('Aufnahme ungültig: Nicht am Zug.'), 'Invalid visit: not your turn.')
        self.assertEqual(texte_en.uebersetze('Unbekannter Text.'), 'Unbekannter Text.')

    def test_inserted_values_are_never_read_as_template(self):
        self.assertEqual(texte_en.uebersetze('Konto {0} {x} gibt es nicht.'), 'Account {0} {x} does not exist.')
        self.assertEqual(texte_en.uebersetze('Konto \n{} gibt es nicht.'), 'Account \n{} does not exist.')

    def test_long_text_stays_german_and_is_fast(self):
        # A text above the limit matches a pattern but is never translated; patterns do not even run
        for long in ('Feld ' + 'x' * texte_en.MAX_UEBERSETZ_LAENGE + ' ungültig.', 'Konto ' + 'a ' * 20000 + 'gibt es nicht.',
                     'Feld ' + 'x' * 100000):
            self.assertGreater(len(long), texte_en.MAX_UEBERSETZ_LAENGE)
            t0 = time.monotonic()
            self.assertEqual(texte_en.uebersetze(long), long)
            self.assertLess(time.monotonic() - t0, 0.5)
        tight = 'Feld ' + 'x' * (texte_en.MAX_UEBERSETZ_LAENGE - len('Feld  ungültig.')) + ' ungültig.'
        self.assertEqual(len(tight), texte_en.MAX_UEBERSETZ_LAENGE)
        self.assertTrue(texte_en.uebersetze(tight).startswith('Field '))   # exactly at the limit it is still translated

    def test_values_same_dictionary_text_stay_unchanged(self):
        # (German text, English text): a name that is itself a dictionary text is translated only within the reason texts
        cases = [(f'Feld {w} ungültig.', f'Field {w} is invalid.') for w in ('Nicht gefunden.', 'Kein Bild.', 'Nicht am Zug')]
        cases += [(f'Konto {w} gibt es nicht.', f'Account {w} does not exist.') for w in ('Match ist beendet', 'Darts nach dem Check')]
        cases += [(f'Feld {w}: 1 bis 9 Zeichen.', f'Field {w}: 1 to 9 characters.') for w in ('Nicht am Zug',)]
        for de, en in cases:
            self.assertEqual(texte_en.uebersetze(de), en)
        # Reasons from online.py are still translated, but only in the three reason texts
        for template, en in (('Aufnahme ungültig: {}.', 'Invalid visit: {0}.'), ('Korrektur ungültig: {}.', 'Invalid correction: {0}.'),
                            ('Darts ungültig: {}.', 'Invalid darts: {0}.')):
            for reason in texte_en.GRUENDE:
                self.assertEqual(texte_en.uebersetze(template.format(reason)), en.format(texte_en.FEHLER[reason]))
        # a value that is no reason stays unchanged even in the reason text
        self.assertEqual(texte_en.uebersetze('Aufnahme ungültig: Kein Bild..'), 'Invalid visit: Kein Bild..')   # "Kein Bild." is no reason

    def test_language_check_is_strict(self):
        self.assertEqual(texte_en.sprache_pruefen('en'), 'en')
        for v in (None, '', 'de', 'EN', 'en ', ' en', 'en-GB', 'fr', 'en\n', 'e', 5, ['en']):
            self.assertEqual(texte_en.sprache_pruefen(v), 'de', repr(v))


class TestHeader(Basis):
    def test_en_delivers_english_error(self):
        st, j, _ = self.req('GET', '/api/ich', kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (401, {'fehler': 'Not signed in.'}))

    def test_without_header_german(self):
        st, j, _ = self.req('GET', '/api/ich')
        self.assertEqual((st, j), (401, {'fehler': 'Nicht angemeldet.'}))

    def test_de_and_invalid_values_german(self):
        for v in ('de', 'EN', 'fr', 'en,de', 'en;q=1', '', ' ', 'e', 'english'):
            st, j, _ = self.req('GET', '/api/ich', kopf={'X-Sprache': v})
            self.assertEqual(j, {'fehler': 'Nicht angemeldet.'}, repr(v))

    def test_value_is_never_mirrored(self):
        st, j, _ = self.req('GET', '/api/ich', kopf={'X-Sprache': '<b>x</b>'})
        self.assertEqual(j, {'fehler': 'Nicht angemeldet.'})
        self.assertNotIn('<b>', str(j))

    def test_error_with_inserted_value(self):
        st, j, _ = self.req('POST', '/api/koppeln', {'code': 'abc'}, kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (400, {'fehler': 'Please enter the 9-digit code.'}))
        st, j, _ = self.req('POST', '/api/koppeln', {'code': 'abc'})
        self.assertEqual((st, j), (400, {'fehler': 'Bitte den 9-stelligen Code eingeben.'}))

    def test_404_and_csrf_english(self):
        tok = self.konto('anna')
        self.assertEqual(self.req('GET', '/api/gibtsnicht', cookie=tok, kopf={'X-Sprache': 'en'})[1], {'fehler': 'Not found.'})
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok, origin='https://boese.example', kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (403, {'fehler': 'Origin not allowed.'}))

    def test_success_response_stays_unchanged(self):
        tok = self.konto('anna', anzeige='Nicht gefunden.')
        st, j, _ = self.req('GET', '/api/ich', cookie=tok, kopf={'X-Sprache': 'en'})
        self.assertEqual(st, 200)
        self.assertEqual(j['anzeigename'], 'Nicht gefunden.')   # only the value under "fehler" is translated for errors


class TestLanguagePerAccount(Basis):
    def test_new_account_has_no_chosen_language(self):
        tok = self.konto('anna')
        st, j, _ = self.req('GET', '/api/ich', cookie=tok)
        self.assertEqual((st, j['sprache']), (200, None))   # NULL = never chosen: the browser decides

    def test_set_own_language(self):
        tok = self.konto('anna')
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok)
        self.assertEqual((st, j), (200, {'sprache': 'en'}))
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'], 'en')
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'de'}, cookie=tok)
        self.assertEqual((st, j), (200, {'sprache': 'de'}))
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'], 'de')

    def test_rate_limit_per_account(self):
        anna, bernd = self.konto('anna'), self.konto('bernd')
        for i in range(api.LANGUAGE_PER_MINUTE):
            value = 'en' if i % 2 == 0 else 'de'
            self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': value}, cookie=anna)[0], 200, i)
        last = 'de'   # the 20th call (index 19) set 'de'
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=anna)
        self.assertEqual((st, j), (429, {'fehler': 'Zu viele Anfragen, bitte kurz warten.'}))
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=anna, kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (429, {'fehler': 'Too many requests, please wait a moment.'}))
        self.assertEqual(self.req('GET', '/api/ich', cookie=anna)[1]['sprache'], last)   # account stays at the last allowed language
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=bernd)[0], 200)   # Limit applies per account

    def test_foreign_accounts_stay_untouched(self):
        anna, bernd = self.konto('anna'), self.konto('bernd')
        admin = self.konto('tom', 'admin')
        # An account in the body or path is never read: only the own account changes
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en', 'konto': 'bernd', 'name': 'bernd'}, cookie=anna)[0], 200)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=admin)[0], 200)
        self.assertIsNone(self.req('GET', '/api/ich', cookie=bernd)[1]['sprache'])
        for path in ('/api/ich/sprache/bernd', '/api/verwaltung/konten/bernd/sprache'):
            self.assertIn(self.req('PUT', path, {'sprache': 'en'}, cookie=anna)[0], (403, 404))
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/bernd', {'sprache': 'en'}, cookie=admin)
        self.assertIsNone(self.req('GET', '/api/ich', cookie=bernd)[1]['sprache'])
        db = sqlite3.connect(self.db)
        languages = dict(db.execute('SELECT name, sprache FROM konten'))
        db.close()
        self.assertEqual(languages, {'anna': 'en', 'bernd': None, 'tom': 'en'})

    def test_invalid_value_400(self):
        tok = self.konto('anna')
        for v in ('fr', 'EN', 'en ', '', None, 5, True, ['en'], {'a': 1}):
            st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': v}, cookie=tok)
            self.assertEqual((st, j), (400, {'fehler': 'Sprache muss de oder en sein.'}), repr(v))
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {}, cookie=tok)[0], 400)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', roh=b'[]', cookie=tok)[0], 400)
        st, j, _ = self.req('PUT', '/api/ich/sprache', {'sprache': 'fr'}, cookie=tok, kopf={'X-Sprache': 'en'})
        self.assertEqual((st, j), (400, {'fehler': 'Language must be de or en.'}))
        self.assertIsNone(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'])

    def test_without_session_and_without_csrf_rejected(self):
        tok = self.konto('anna')
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'})[0], 401)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok, origin=None)[0], 403)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok, typ='text/plain')[0], 403)
        self.assertEqual(self.req('GET', '/api/ich/sprache', cookie=tok)[0], 405)
        self.assertIsNone(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'])

    def test_check_db_rejects_other(self):
        self.konto('anna')
        db = sqlite3.connect(self.db)
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("UPDATE konten SET sprache='fr' WHERE name='anna'")
        db.execute("UPDATE konten SET sprache=NULL WHERE name='anna'")   # NULL = never chosen is allowed
        db.execute("UPDATE konten SET sprache='en' WHERE name='anna'")
        db.close()

    def test_put_never_sets_null(self):
        tok = self.konto('anna')
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': 'en'}, cookie=tok)[0], 200)
        self.assertEqual(self.req('PUT', '/api/ich/sprache', {'sprache': None}, cookie=tok)[0], 400)
        self.assertEqual(self.req('GET', '/api/ich', cookie=tok)[1]['sprache'], 'en')


class TestMigration(Basis):
    def old_db(self, name):
        """State before this change: schema_profil 3, account without column sprache."""
        old = os.path.join(self.tmp.name, name)
        db = api.open_db(old)
        db.execute('CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
        db.execute("CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1, "
                   "passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL)")
        for sql in profil.SCHEMA_1 + profil.SCHEMA_2 + profil.SCHEMA_3:
            db.execute(sql)
        db.execute("INSERT INTO meta VALUES('schema_profil', '3')")
        db.execute("INSERT INTO konten(name, anzeigename, rolle, erstellt, geaendert) VALUES('anna','Anna','spieler',1,1)")
        db.commit()
        return db

    def test_old_db_gets_column_and_is_idempotent(self):
        db = self.old_db('alt-sprache.db')
        self.assertNotIn('sprache', [r[1] for r in db.execute('PRAGMA table_info(konten)')])
        profil.migriere(db)
        profil.migriere(db)   # second run changes nothing and does not fail
        columns = {r['name']: r for r in db.execute('PRAGMA table_info(konten)')}
        self.assertEqual((columns['sprache']['type'], columns['sprache']['notnull'], columns['sprache']['dflt_value']), ('TEXT', 0, None))
        self.assertIsNone(db.execute("SELECT sprache FROM konten WHERE name='anna'").fetchone()[0])   # existing accounts: never chosen
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()[0], '4')
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("UPDATE konten SET sprache='fr'")
        db.close()

    def test_whole_migration_on_old_db_twice(self):
        """The full migration (main and profile schema) on a real DB in the state before this change."""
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
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()[0], str(api.SCHEMA))
        db.close()

    def test_fresh_db_has_the_column(self):
        db = sqlite3.connect(self.db)
        self.assertIn('sprache', [r[1] for r in db.execute('PRAGMA table_info(konten)')])
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()[0], str(profil.SCHEMA_PROFIL))
        db.close()


class TestMailContent(unittest.TestCase):
    GERMAN = ('Hallo', 'gültig', 'Ignoriere', 'Code zur', 'Passwort vergessen')

    def test_per_purpose_english(self):
        for purpose in api.MAIL_TEXTS:
            code = None if purpose == 'vorhanden' else '123456'
            subject, text_, html_ = api.mail_content(purpose, 'Max <M>', code, 'https://app.opendarts.eu', 'en')
            self.assertTrue(subject.endswith(' · OpenDarts'), subject)
            if purpose != 'registrierung':   # the registration mail names nobody (test_hardening)
                self.assertIn('Hello Max <M>,', text_)
                self.assertIn('Hello Max &lt;M&gt;,', html_)
            self.assertIn('<html lang="en">', html_)
            for de in self.GERMAN:
                self.assertNotIn(de, subject + text_ + html_, purpose)
            if code:
                self.assertIn('123456', text_)
                self.assertIn('valid for 15 minutes.', text_)
                self.assertIn('<b style="color:#0f7a3e;">15 minutes</b>', html_)
        self.assertEqual(api.mail_content('registrierung', 'M', '123456', 'https://x', 'en')[0], 'Your registration code · OpenDarts')
        self.assertEqual(api.mail_content('passwort', 'M', '123456', 'https://x', 'en')[0], 'Your code to reset your password · OpenDarts')
        self.assertEqual(api.mail_content('vorhanden', 'M', None, 'https://x', 'en')[0], 'There is already an account for this address · OpenDarts')

    def test_per_purpose_german_unchanged(self):
        for purpose in api.MAIL_TEXTS:
            code = None if purpose == 'vorhanden' else '123456'
            default = api.mail_content(purpose, 'Max', code, 'https://app.opendarts.eu')
            self.assertEqual(default, api.mail_content(purpose, 'Max', code, 'https://app.opendarts.eu', 'de'))
            self.assertEqual(default, api.mail_content(purpose, 'Max', code, 'https://app.opendarts.eu', 'fr'))   # everything except 'en' is German
            subject, text_, html_ = default
            if purpose != 'registrierung':
                self.assertIn('Hallo Max,', text_)
            self.assertIn('<html lang="de">', html_)
            if code:
                self.assertIn('Der Code ist 15 Minuten gültig.', text_)
                self.assertIn('Der Code ist <b style="color:#0f7a3e;">15 Minuten</b> gültig.', html_)
        self.assertEqual(api.mail_content('registrierung', 'Max', '123456', 'https://x')[0], 'Dein Code zur Registrierung · OpenDarts')


class TestMailPath(MailBase):
    def confirm(self, name, mail, code, **headers):
        return self.req('POST', '/api/registrieren/bestaetigen', {'name': name, 'mail': mail, 'code': code, 'passwort': PW}, kopf=headers)

    def language_of(self, konto):
        db = sqlite3.connect(self.db)
        z = db.execute('SELECT sprache FROM konten WHERE name=?', (konto,)).fetchone()
        db.close()
        return z[0]

    def test_registration_english_mail_and_account(self):
        st, j, _ = self.register(**{'X-Sprache': 'en'})
        self.assertEqual((st, j), (200, {'ok': True}))
        m = self.mails[-1]
        self.assertEqual(m['Subject'], 'Your registration code · OpenDarts')
        self.assertIn('Hello,', m.get_body(preferencelist=('plain',)).get_content())
        # The confirmation does not need the header: the language is in the code record
        st, j, _ = self.confirm('Max Muster', 'max@beispiel.test', self.last_code())
        self.assertEqual(st, 200, j)
        self.assertEqual(self.language_of('max.muster'), 'en')

    def test_registration_german_stores_no_chosen_language(self):
        self.assertEqual(self.register(name='Uwe Test', mail='uwe@beispiel.test', **{'X-Sprache': 'de'})[0], 200)
        self.assertEqual(self.confirm('Uwe Test', 'uwe@beispiel.test', self.last_code())[0], 200)
        self.assertIsNone(self.language_of('uwe.test'))

    def test_registration_german_without_and_with_invalid_header(self):
        for i, headers in enumerate(({}, {'X-Sprache': 'fr'}, {'X-Sprache': 'EN'})):
            mail = f'u{i}@beispiel.test'
            self.assertEqual(self.register(name=f'Uwe Test{"ab"[i % 2]}{i}', mail=mail, **headers)[0], 200)
            self.assertEqual(self.mails[-1]['Subject'], 'Dein Code zur Registrierung · OpenDarts')
        self.assertEqual(len(self.mails), 3)

    def test_repeated_submit_with_other_language_stores_the_last(self):
        # Documented behaviour: no new code (the mail stays in the first language), the stored language is the last input
        for first, then in (('en', 'de'), ('de', 'en')):
            name = 'Max Muster' if first == 'en' else 'Uwe Test'
            mail = f'{first}@beispiel.test'
            before = len(self.mails)
            self.assertEqual(self.register(name=name, mail=mail, **{'X-Sprache': first})[0], 200)
            self.assertEqual(self.register(name=name, mail=mail, **{'X-Sprache': then})[0], 200)
            self.assertEqual(len(self.mails), before + 1)
            st, j, _ = self.confirm(name, mail, self.last_code())
            self.assertEqual(st, 200, j)
            self.assertEqual(self.language_of(name.lower().replace(' ', '.')), 'en' if then == 'en' else None)

    def test_language_switch_on_repeated_submit_gives_no_new_code(self):
        self.assertEqual(self.register(**{'X-Sprache': 'en'})[0], 200)
        self.assertEqual(self.register(**{'X-Sprache': 'de'})[0], 200)
        self.assertEqual(len(self.mails), 1, 'die Wartezeit für neue Codes gilt auch bei anderer Sprache')

    def test_password_forgot_takes_language_of_the_account(self):
        self.account_with_mail()
        db = self.app.db()
        db.execute("UPDATE konten SET sprache='en' WHERE name='lena'")
        db.close()
        self.assertEqual(self.forgot('lena')[0], 200)   # without header: the mail still comes in English
        self.assertEqual(self.mails[-1]['Subject'], 'Your code to reset your password · OpenDarts')
        self.assertIn('Hello Lena Muster,', self.mails[-1].get_body(preferencelist=('plain',)).get_content())

    def test_password_forgot_german_despite_english_header(self):
        self.account_with_mail()   # account is German
        self.assertEqual(self.forgot('lena', **{'X-Sprache': 'en'})[0], 200)
        self.assertEqual(self.mails[-1]['Subject'], 'Dein Code zum Zurücksetzen des Passworts · OpenDarts')

    def test_hint_existing_address_in_language_of_the_account(self):
        self.account_with_mail()
        db = self.app.db()
        db.execute("UPDATE konten SET sprache='en' WHERE name='lena'")
        db.close()
        self.assertEqual(self.register(name='Neu Name', mail='lena@beispiel.test')[0], 200)
        self.assertEqual(self.mails[-1]['Subject'], 'There is already an account for this address · OpenDarts')


if __name__ == '__main__':
    unittest.main()
