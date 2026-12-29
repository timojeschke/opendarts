# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for profile & friends (api/profil.py).

  python3 -m unittest discover -s api
Picture tests that need real decoding run only with Pillow (python3-pil) and are skipped otherwise.
"""
import contextlib
import http.client
import io
import json
import os
import struct
import sqlite3
import sys
import threading
import unittest
import zlib
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import profil  # noqa: E402
import darts_api as api  # noqa: E402
from test_darts_api import ORIGIN, Basis  # noqa: E402

PIL = profil.Image is not None


def png(w=40, h=30, extra=b''):
    """Small valid PNG (RGB, one IDAT), optionally with extra chunks before IDAT."""
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    raw = b''.join(b'\x00' + b'\x80\x20\x10' * w for _ in range(h))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + extra
            + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))


def text_chunk(key, value):
    d = key + b'\x00' + value
    return struct.pack('>I', len(d)) + b'tEXt' + d + struct.pack('>I', zlib.crc32(b'tEXt' + d) & 0xffffffff)


class TestProfile(Basis):
    def setUp(self):
        super().setUp()
        self.tom = self.konto('tom', 'admin', anzeige='Tom')
        self.lena = self.konto('lenamuster', anzeige='Lena')
        self.anna = self.konto('anna')

    def upload_image(self, data, cookie=None, content_type='application/octet-stream', origin=ORIGIN):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        h = {'Content-Type': content_type, 'X-Real-IP': '198.18.9.9'}
        if origin:
            h['Origin'] = origin
        if cookie:
            h['Cookie'] = f'darts_sitzung={cookie}'
        c.request('PUT', '/api/ich/bild', body=data, headers=h)
        r = c.getresponse()
        raw = r.read()
        c.close()
        try:
            return r.status, json.loads(raw)
        except ValueError:
            return r.status, None

    def announce_upload(self, length, cookie):
        """Sends the headers only. The server rejects by Content-Length and closes, so a sent body can end in a broken pipe."""
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.putrequest('PUT', '/api/ich/bild')
        for key, value in (('Content-Type', 'application/octet-stream'), ('Content-Length', str(length)),
                           ('X-Real-IP', '198.18.9.9'), ('Origin', ORIGIN), ('Cookie', f'darts_sitzung={cookie}')):
            c.putheader(key, value)
        c.endheaders()
        status = c.getresponse().status
        c.close()
        return status

    def fetch(self, path, cookie):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('GET', path, headers={'Cookie': f'darts_sitzung={cookie}'})
        r = c.getresponse()
        raw = r.read()
        header_map = {k.lower(): v for k, v in r.getheaders()}
        c.close()
        return r.status, raw, header_map

    # ----- Profile fields -----
    def test_profile_fields_and_display_name(self):
        st, j, _ = self.req('PUT', '/api/ich/profil', {'voller_name': '  Tom   Muster ', 'spitzname': 'Al'}, cookie=self.tom)
        self.assertEqual(st, 200, j)
        self.assertEqual((j['voller_name'], j['spitzname'], j['anzeigename']), ('Tom Muster', 'Al', 'Al'))
        st, j, _ = self.req('PUT', '/api/ich/profil', {'spitzname': ''}, cookie=self.tom)
        self.assertEqual(j['anzeigename'], 'Tom Muster')          # without nickname: full name
        st, j, _ = self.req('PUT', '/api/ich/profil', {'anzeigename': 'Chef'}, cookie=self.tom)
        self.assertEqual(j['anzeigename'], 'Chef')
        st, j, _ = self.req('GET', '/api/ich', cookie=self.tom)
        self.assertEqual((j['anzeigename'], j['voller_name']), ('Chef', 'Tom Muster'))

    def test_profile_fields_validation(self):
        for b in ({'spitzname': 'x' * 33}, {'voller_name': 'y' * 81}, {'spitzname': 'a‮b'}, {'spitzname': 'a\x07'},
                  {'spitzname': 5}, {'voller_name': 'a​b'}):
            self.assertEqual(self.req('PUT', '/api/ich/profil', b, cookie=self.tom)[0], 400, b)
        st, j, _ = self.req('PUT', '/api/ich/profil', {'spitzname': 'Jörg'}, cookie=self.tom)   # NFC
        self.assertEqual(j['spitzname'], 'Jörg')

    def test_profile_fields_invisible_names(self):
        for v in ('\u3164', '\u2800', '\u200b', '   ', '\u3164\u3164 \u2800', '\u0301', 'a\u0301\u0302\u0303\u0304'):
            self.assertEqual(self.req('PUT', '/api/ich/profil', {'spitzname': v}, cookie=self.tom)[0], 400, repr(v))
        self.assertEqual(self.req('PUT', '/api/ich/profil', {'anzeigename': '\u3164'}, cookie=self.tom)[0], 400)

    def test_profile_fields_zalgo_limited(self):
        zalgo = 'Z' + '\u0300\u0301\u0302\u0303\u0304\u0305' * 3 + 'algo'
        self.assertEqual(self.req('PUT', '/api/ich/profil', {'voller_name': zalgo}, cookie=self.tom)[0], 400)
        st, j, _ = self.req('PUT', '/api/ich/profil', {'voller_name': 'e\u0301\u0302x'}, cookie=self.tom)   # two marks stay allowed
        self.assertEqual(st, 200, j)

    def test_profile_fields_umlauts_and_accents_allowed(self):
        for v in ('Jürgen Müller', 'José', 'Jose\u0301', 'Zoë Åström', 'Nguyễn Văn', 'Łukasz'):
            st, j, _ = self.req('PUT', '/api/ich/profil', {'voller_name': v}, cookie=self.tom)
            self.assertEqual(st, 200, (v, j))
        st, j, _ = self.req('PUT', '/api/ich/profil', {'voller_name': 'Jose\u0301', 'spitzname': 'Jürgen Müller'}, cookie=self.tom)
        self.assertEqual((j['voller_name'], j['spitzname']), ('José', 'Jürgen Müller'))   # NFC
        self.assertEqual(self.req('PUT', '/api/ich/profil', {'spitzname': ''}, cookie=self.tom)[0], 200)   # emptying stays possible

    def test_public_profile_full_name_only_for_friends(self):
        self.req('PUT', '/api/ich/profil', {'voller_name': 'Lena Muster', 'spitzname': 'Lena'}, cookie=self.lena)
        self.make_friends(self.anna, 'anna', self.lena, 'lenamuster')
        st, j, _ = self.req('GET', '/api/konten/lenamuster', cookie=self.anna)
        self.assertEqual((st, j['freund'], j['voller_name']), (200, 'ja', 'Lena Muster'))
        st, j, _ = self.req('GET', '/api/konten/lenamuster', cookie=self.tom)   # Admin
        self.assertEqual((st, j['freund'], j['voller_name']), (200, 'nein', 'Lena Muster'))
        self.assertEqual(self.req('GET', '/api/konten/lenamuster')[0], 401)

    def test_account_lookup_reveals_nothing(self):
        """Foreign, only requested, inactive and non-existent: exactly the same answer (status and text)."""
        self.konto('inaktiv')
        db = self.app.db()
        try:
            db.execute('UPDATE konten SET aktiv=0 WHERE name=?', ('inaktiv',))
        finally:
            db.close()
        heiko = self.konto('heiko')
        self.req('POST', '/api/freunde', {'name': 'heiko'}, cookie=self.anna)   # anna -> heiko: for anna "angefragt"
        self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena)    # second user -> anna: for anna "eingang"
        ref = self.req('GET', '/api/konten/gibtsnicht', cookie=self.anna)[:2]
        self.assertEqual(ref, (404, {'fehler': 'Nicht gefunden.'}))
        for target in ('tom', 'inaktiv', 'heiko'):   # foreign (admin account, without status), inactive, requested
            with self.subTest(target=target):
                self.assertEqual(self.req('GET', f'/api/konten/{target}', cookie=self.anna)[:2], ref)
        st, j, _ = self.req('GET', '/api/konten/lenamuster', cookie=self.anna)   # Incoming: you see who asks
        self.assertEqual((st, j['freund']), (200, 'eingang'))
        self.assertNotIn('voller_name', j)
        self.assertEqual(self.req('GET', '/api/konten/anna', cookie=self.anna)[1]['freund'], 'selbst')
        self.assertEqual(self.req('GET', '/api/konten/anna', cookie=heiko)[1]['freund'], 'eingang')
        self.req('POST', '/api/freunde/anna/annehmen', cookie=heiko)
        st, j, _ = self.req('GET', '/api/konten/heiko', cookie=self.anna)
        self.assertEqual((st, j['freund']), (200, 'ja'))
        for target in ('heiko', 'anna', 'inaktiv'):   # Admin sees active accounts, an inactive one stays "not found"
            st, j, _ = self.req('GET', f'/api/konten/{target}', cookie=self.tom)
            self.assertEqual(st, 404 if target == 'inaktiv' else 200, target)

    def test_friends_flow(self):
        st, j, _ = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)
        self.assertEqual(st, 202)
        st, j, _ = self.req('GET', '/api/freunde', cookie=self.lena)
        self.assertEqual([x['name'] for x in j['eingang']], ['anna'])
        st, j, _ = self.req('GET', '/api/freunde', cookie=self.anna)
        self.assertEqual([x['name'] for x in j['ausgang']], ['lenamuster'])
        # only the recipient can accept
        self.assertEqual(self.req('POST', '/api/freunde/lenamuster/annehmen', cookie=self.anna)[0], 404)
        st, j, _ = self.req('POST', '/api/freunde/anna/annehmen', cookie=self.lena)
        self.assertEqual((st, [x['name'] for x in j['freunde']]), (200, ['anna']))
        st, j, _ = self.req('GET', '/api/konten/anna', cookie=self.lena)
        self.assertEqual(j['freund'], 'ja')
        self.assertIn('voller_name', j)
        st, j, _ = self.req('DELETE', '/api/freunde/lenamuster', cookie=self.anna)
        self.assertEqual((st, j['freunde']), (200, []))

    def test_counter_request_makes_friends_and_decline(self):
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)
        self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena)
        st, j, _ = self.req('GET', '/api/freunde', cookie=self.anna)
        self.assertEqual([x['name'] for x in j['freunde']], ['lenamuster'])
        self.req('POST', '/api/freunde', {'name': 'tom'}, cookie=self.anna)
        st, j, _ = self.req('POST', '/api/freunde/anna/ablehnen', cookie=self.tom)
        self.assertEqual((st, j['eingang']), (200, []))

    def test_block_after_decline(self):
        neutral = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[:2]
        self.req('POST', '/api/freunde/anna/ablehnen', cookie=self.lena)
        again = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[:2]
        self.assertEqual(again, neutral)                       # no information about the rejection
        self.assertEqual(self.req('GET', '/api/freunde', cookie=self.lena)[1]['eingang'], [])
        self.assertEqual(self.req('GET', '/api/freunde', cookie=self.anna)[1]['ausgang'], [])
        # the other direction and other pairs stay possible
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'tom'}, cookie=self.anna)[0], 202)
        self.assertEqual([x['name'] for x in self.req('GET', '/api/freunde', cookie=self.anna)[1]['ausgang']], ['tom'])
        self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena)
        self.assertEqual([x['name'] for x in self.req('GET', '/api/freunde', cookie=self.anna)[1]['eingang']], ['lenamuster'])
        # after 24 hours it works again
        self.req('DELETE', '/api/freunde/anna', cookie=self.lena)
        db = sqlite3.connect(self.db)
        db.execute('UPDATE freund_ablehnungen SET abgelehnt_am=abgelehnt_am-?', (profil.FRIEND_BLOCK_MS + 1000,))
        db.commit()
        db.close()
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)
        self.assertEqual([x['name'] for x in self.req('GET', '/api/freunde', cookie=self.lena)[1]['eingang']], ['anna'])

    def test_limit_open_outgoing_requests(self):
        self.assertEqual(profil.FRIEND_OPEN_MAX, 50)
        with mock.patch.object(profil, 'FRIEND_OPEN_MAX', 2):
            targets = ['tom', 'lenamuster', 'anna']
            sender = self.konto('bernd')
            for z in targets:
                self.assertEqual(self.req('POST', '/api/freunde', {'name': z}, cookie=sender)[0], 202)
            self.assertEqual(len(self.req('GET', '/api/freunde', cookie=sender)[1]['ausgang']), 2)
            # Withdrawing makes room again
            self.req('DELETE', '/api/freunde/tom', cookie=sender)
            self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=sender)
            self.assertEqual([x['name'] for x in self.req('GET', '/api/freunde', cookie=sender)[1]['ausgang']].count('anna'), 1)
            self.assertEqual(len(self.req('GET', '/api/freunde', cookie=sender)[1]['ausgang']), 2)

    def test_no_account_enumeration(self):
        a = self.req('POST', '/api/freunde', {'name': 'gibtsnicht'}, cookie=self.anna)[:2]
        b = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[:2]
        c = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[:2]
        d = self.req('POST', '/api/freunde', {'name': '<script>'}, cookie=self.anna)[:2]
        self.assertTrue(a == b == c == d, (a, b, c, d))
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.anna)[0], 400)

    def test_friends_rights_and_csrf(self):
        self.assertEqual(self.req('GET', '/api/freunde')[0], 401)
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('GET', '/api/freunde?alle=1', cookie=self.anna)[1].get('alle'), None)
        self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena)
        st, j, _ = self.req('GET', '/api/freunde?alle=1', cookie=self.tom)
        self.assertEqual(len(j['alle']), 1)

    def test_friend_requests_rate_limit(self):
        for i in range(profil.FRIEND_REQUESTS_PER_HOUR):
            self.req('POST', '/api/freunde', {'name': f'x{i}'}, cookie=self.anna)
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[0], 429)

    def test_helpers_for_other_modules(self):
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)
        self.req('POST', '/api/freunde/anna/annehmen', cookie=self.lena)
        db = self.app.db()
        try:
            self.assertTrue(profil.are_friends(db, 'anna', 'lenamuster'))
            self.assertFalse(profil.are_friends(db, 'anna', 'tom'))
            self.assertEqual(profil.friends_of(db, 'lenamuster'), ['anna'])
        finally:
            db.close()

    # ----- Profile picture: checks without decoding (always run) -----
    def test_image_wrong_formats_and_size(self):
        svg = b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'
        gif = b'GIF89a' + b'\x00' * 40
        html = b'<!doctype html><script>alert(1)</script>'
        for data in (svg, gif, html, b'\x00' * 50):
            self.assertEqual(self.upload_image(data, self.tom)[0], 415, data[:10])
        self.assertEqual(self.announce_upload(profil.IMAGE_MAX + 1, self.tom), 413)
        self.assertEqual(self.upload_image(png(), None)[0], 401)
        # CSRF: wrong type or foreign origin
        self.assertEqual(self.upload_image(png(), self.tom, content_type='image/png')[0], 403)
        self.assertEqual(self.upload_image(png(), self.tom, origin='https://boese.example')[0], 403)
        self.assertEqual(self.upload_image(png(), self.tom, origin=None)[0], 403)

    @unittest.skipIf(PIL, 'nur ohne Pillow')
    def test_without_pillow_upload_off(self):
        self.assertEqual(self.upload_image(png(), self.tom)[0], 503)

    # ----- Profile picture for authorised users only -----
    def insert_image(self, account):
        db = self.app.db()
        try:
            db.execute('INSERT OR REPLACE INTO profilbilder VALUES(?,?,?,?,?)', (account, 'image/webp', b'RIFFxxxxWEBP', 'abc123', 1))
        finally:
            db.close()

    def test_image_only_for_authorised(self):
        self.insert_image('lenamuster')
        heiko = self.konto('heiko')
        missing = self.fetch('/api/bild/gibtsnicht', self.anna)
        self.assertEqual(missing[0], 404)
        self.assertEqual(self.fetch('/api/bild/lenamuster', self.lena)[0], 200)      # self
        self.assertEqual(self.fetch('/api/bild/lenamuster', self.tom)[0], 200)      # Admin
        state = self.fetch('/api/bild/lenamuster', self.anna)                         # foreign: like "no picture"
        self.assertEqual((state[0], state[1]), (missing[0], missing[1]))
        self.req('POST', '/api/freunde', {'name': 'heiko'}, cookie=self.lena)         # the second user asks heiko
        self.assertEqual(self.fetch('/api/bild/lenamuster', heiko)[0], 200)          # Incoming: sender visible
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)   # anna asks the second user
        self.assertEqual(self.fetch('/api/bild/lenamuster', self.anna)[:2], missing[:2])   # Recipient does not see the picture yet
        self.req('POST', '/api/freunde/anna/annehmen', cookie=self.lena)
        self.assertEqual(self.fetch('/api/bild/lenamuster', self.anna)[0], 200)      # friends

    def test_friends_list_outgoing_without_image(self):
        self.insert_image('lenamuster')
        self.insert_image('anna')
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)   # anna asks the second user
        j = self.req('GET', '/api/freunde', cookie=self.anna)[1]
        self.assertEqual(j['ausgang'], [{'name': 'lenamuster', 'bild': None, 'seit': j['ausgang'][0]['seit']}])
        j = self.req('GET', '/api/freunde', cookie=self.lena)[1]
        self.assertEqual([k['name'] for k in j['eingang']], ['anna'])
        self.assertTrue(j['eingang'][0]['bild'])
        self.req('POST', '/api/freunde/anna/annehmen', cookie=self.lena)
        j = self.req('GET', '/api/freunde', cookie=self.anna)[1]
        self.assertTrue(j['freunde'][0]['bild'])

    # ----- Profile picture: real re-encoding (only with Pillow) -----
    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_image_upload_reencoded_without_metadata(self):
        secret_text = b'GEHEIM-EXIF-1234'
        self.make_friends(self.tom, 'tom', self.lena, 'lenamuster')     # foreign accounts do not see the picture
        st, j = self.upload_image(png(600, 400, text_chunk(b'Comment', secret_text)), self.tom)
        self.assertEqual(st, 200, j)
        st, raw, header_map = self.fetch(j['bild'], self.lena)
        self.assertEqual(st, 200)
        self.assertEqual(header_map['content-type'], 'image/webp')
        self.assertEqual(header_map['x-content-type-options'], 'nosniff')
        self.assertIn('sandbox', header_map['content-security-policy'])
        self.assertIn('immutable', header_map['cache-control'])
        self.assertNotIn(secret_text, raw)
        im = profil.Image.open(io.BytesIO(raw))
        self.assertEqual((im.format, im.size), ('WEBP', (400, 400)))     # square, not enlarged
        self.assertEqual(self.fetch(j['bild'], None)[0] if False else self.req('GET', j['bild'])[0], 401)
        st, j2, _ = self.req('GET', '/api/ich', cookie=self.tom)
        self.assertEqual(j2['bild'], j['bild'])
        self.assertEqual(self.req('DELETE', '/api/ich/bild', cookie=self.tom)[0], 200)
        self.assertEqual(self.fetch(j['bild'], self.lena)[0], 404)

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_image_large_becomes_512(self):
        st, j = self.upload_image(png(1200, 1000), self.tom)
        self.assertEqual(st, 200, j)
        raw = self.fetch(j['bild'], self.tom)[1]
        self.assertEqual(profil.Image.open(io.BytesIO(raw)).size, (512, 512))

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_polyglot_and_data_after_end(self):
        # PNG with appended HTML/JS: re-encoded, the attachment is gone afterwards
        poly = png() + b'<script>alert(document.cookie)</script>'
        st, j = self.upload_image(poly, self.tom)
        if st == 200:
            raw = self.fetch(j['bild'], self.tom)[1]
            self.assertNotIn(b'<script', raw)
        else:
            self.assertEqual(st, 400)
        # PNG header with broken content
        self.assertEqual(self.upload_image(b'\x89PNG\r\n\x1a\n' + b'<html><script>x</script>' * 3, self.tom)[0], 400)
        # Magic bytes JPEG, content PNG
        self.assertIn(self.upload_image(b'\xff\xd8\xff' + png()[3:], self.tom)[0], (400, 415))

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_image_too_many_pixels(self):
        self.assertEqual(self.upload_image(png(5000, 20), self.tom)[0], 400)

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_image_over_2048_rejected(self):
        self.assertEqual(profil.IMAGE_MAX_SIDE, 2048)
        self.assertEqual(self.upload_image(png(2049, 20), self.tom)[0], 400)
        self.assertEqual(self.upload_image(png(20, 2049), self.tom)[0], 400)
        self.assertEqual(self.upload_image(png(2048, 16), self.tom)[0], 200)

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_image_semaphore_full_gives_429(self):
        slots = [profil._IMAGE_SLOTS.acquire() for _ in range(profil.IMAGE_PARALLEL)]
        try:
            with mock.patch.object(profil, 'IMAGE_WAIT', 0.05):
                st, j = self.upload_image(png(), self.tom)
            self.assertEqual(st, 429, j)
        finally:
            for _ in slots:
                profil._IMAGE_SLOTS.release()
        self.assertEqual(self.upload_image(png(), self.tom)[0], 200)     # slots are free again

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_image_semaphore_is_released_on_error_too(self):
        for _ in range(profil.IMAGE_PARALLEL + 2):
            self.upload_image(b'\x89PNG\r\n\x1a\n' + b'kaputt' * 20, self.tom)
        with mock.patch.object(profil, 'IMAGE_WAIT', 0.05):
            self.assertEqual(self.upload_image(png(), self.tom)[0], 200)

    def test_migration_twice_and_two_connections(self):
        old = os.path.join(self.tmp.name, 'alt-profil.db')
        db = sqlite3.connect(old)
        db.executescript("""CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
            CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1,
              passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL);
            INSERT INTO konten VALUES('anna','Anna','spieler',1,NULL,1,1);""")
        db.close()
        a, b = api.open_db(old), api.open_db(old)       # two connections, both read before the migration
        try:
            profil.migriere(a)
            profil.migriere(a)
            profil.migriere(b)                            # b sees the new state only under BEGIN IMMEDIATE or already before
        finally:
            a.close()
            b.close()
        db = sqlite3.connect(old)
        state = db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()[0]
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        konten = db.execute('SELECT name, voller_name FROM konten').fetchall()
        db.close()
        self.assertEqual(state, str(profil.SCHEMA_PROFIL))
        self.assertTrue({'profilbilder', 'freundschaften', 'freund_ablehnungen', 'freund_einladungen'} <= tables)
        self.assertEqual(konten, [('anna', '')])

    def test_migration_from_schema_profile_1(self):
        old = os.path.join(self.tmp.name, 'alt-profil1.db')
        db = api.open_db(old)
        db.execute('CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
        db.execute("CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1, "
                   "passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL)")
        for sql in profil.SCHEMA_1:                       # State as on a DB before this change
            db.execute(sql)
        db.execute("INSERT INTO meta VALUES('schema_profil', '1')")
        profil.migriere(db)
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()['wert'], str(profil.SCHEMA_PROFIL))
        profil.migriere(db)
        db.execute("INSERT INTO konten(name, anzeigename, rolle, erstellt, geaendert) VALUES('a','A','spieler',1,1)")
        db.execute("INSERT INTO konten(name, anzeigename, rolle, erstellt, geaendert) VALUES('b','B','spieler',1,1)")
        db.execute("INSERT INTO freund_ablehnungen VALUES('a','b',1)")
        db.execute("INSERT INTO freund_einladungen VALUES('h','a',1,2)")
        db.close()

    def test_migration_from_schema_profile_2_creates_only_invitations(self):
        """Older database state: schema 2 stays untouched, only freund_einladungen is added."""
        old = os.path.join(self.tmp.name, 'alt-profil2.db')
        db = api.open_db(old)
        db.execute('CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
        db.execute("CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1, "
                   "passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL)")
        for sql in profil.SCHEMA_1 + profil.SCHEMA_2:
            db.execute(sql)
        db.execute("INSERT INTO meta VALUES('schema_profil', '2')")
        before = {r[0] for r in db.execute("SELECT name FROM sqlite_master")}
        profil.migriere(db)
        after = {r[0] for r in db.execute("SELECT name FROM sqlite_master")}
        created = {n for n in after - before if not n.startswith('sqlite_autoindex_')}   # the PRIMARY KEY creates an index by itself
        self.assertEqual(created, {'freund_einladungen', 'freund_einladungen_konto'})
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()['wert'], str(profil.SCHEMA_PROFIL))   # Final state; step 4 (column sprache) creates no table
        db.close()

    def test_migration_concurrent_from_two_threads(self):
        old = os.path.join(self.tmp.name, 'alt-profil-parallel.db')
        db = api.open_db(old)
        db.execute('CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
        db.execute("CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1, "
                   "passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL)")
        db.close()
        errors, start = [], threading.Barrier(2)

        def run():
            c = api.open_db(old)
            try:
                start.wait(5)
                profil.migriere(c)
            except Exception as e:  # noqa: BLE001
                errors.append(e)
            finally:
                c.close()
        ts = [threading.Thread(target=run) for _ in range(2)]
        for t in ts:
            t.start()
        for t in ts:
            t.join(20)
        self.assertEqual(errors, [])

    def test_only_an_admin_deletes_a_foreign_image(self):
        self.assertEqual(self.req('DELETE', '/api/verwaltung/konten/anna/bild', cookie=self.lena)[0], 403)
        self.assertEqual(self.req('DELETE', '/api/verwaltung/konten/anna/bild', cookie=self.tom)[0], 200)


class TestFriendInvitation(Basis):
    """Friends via QR code and link (profil.*_invitation*). The time comes from profil.now (bound there)."""
    def setUp(self):
        super().setUp()
        self.a = self.konto('anton', anzeige='Anton')
        self.b = self.konto('berta', anzeige='Berta')
        self.c = self.konto('carla', anzeige='Carla')

    def invite(self, cookie=None):
        st, j, _ = self.req('POST', '/api/freund-einladung', {}, cookie=cookie or self.a)
        self.assertEqual(st, 200, j)
        return j['token']

    def preview(self, token, cookie=None, **kw):
        return self.req('POST', '/api/freund-einladung/vorschau', {'token': token}, cookie=cookie or self.b, **kw)

    def accept(self, token, cookie=None, **kw):
        return self.req('POST', '/api/freund-einladung/annehmen', {'token': token}, cookie=cookie or self.b, **kw)

    def rows(self, sql, *args):
        db = sqlite3.connect(self.db)
        try:
            return db.execute(sql, args).fetchall()
        finally:
            db.close()

    def count(self, table, condition='1'):
        return self.rows(f'SELECT COUNT(*) FROM {table} WHERE {condition}')[0][0]

    def friends_of(self, name):
        return sorted(r[0] for r in self.rows(
            "SELECT CASE WHEN a=? THEN b ELSE a END FROM freundschaften WHERE (a=? OR b=?) AND status='ok'", name, name, name))

    def test_create_preview_accept(self):
        before_ts = profil.now()
        st, j, _ = self.req('POST', '/api/freund-einladung', {}, cookie=self.a)
        self.assertEqual((st, j['gueltig_s']), (200, 24 * 3600))
        self.assertRegex(j['token'], r'^[A-Za-z0-9_-]{32}$')
        self.assertTrue(before_ts + profil.FRIEND_INVITATION_DURATION <= j['laeuft_ab'] <= profil.now() + profil.FRIEND_INVITATION_DURATION)
        st, v, _ = self.preview(j['token'])
        self.assertEqual((st, v), (200, {'anzeigename': 'Anton', 'konto': 'anton', 'bereits_befreundet': False}))
        self.assertEqual(self.friends_of('berta'), [])          # preview changes nothing
        st, r, _ = self.accept(j['token'])
        self.assertEqual(st, 200, r)
        self.assertEqual((r['ok'], r['bereits'], r['freund']['name'], r['freund']['anzeigename']), (True, False, 'anton', 'Anton'))
        self.assertEqual(self.friends_of('berta'), ['anton'])
        self.assertEqual(self.friends_of('anton'), ['berta'])
        st, friend_list, _ = self.req('GET', '/api/freunde', cookie=self.a)
        self.assertEqual([k['name'] for k in friend_list['freunde']], ['berta'])
        self.assertEqual((friend_list['eingang'], friend_list['ausgang']), ([], []))   # no open request needed

    def test_usable_once_and_uniform_message(self):
        t = self.invite()
        self.assertEqual(self.accept(t)[0], 200)
        st1, j1, _ = self.accept(t, cookie=self.c)               # used up
        st2, j2, _ = self.accept('x' * 32)                       # unknown
        st3, j3, _ = self.accept('kurz')                         # no token format
        st4, j4, _ = self.preview(t, cookie=self.c)
        self.assertEqual((st1, st2, st3, st4), (404, 404, 404, 404))
        self.assertEqual({j1['fehler'], j2['fehler'], j3['fehler'], j4['fehler']}, {profil.FRIEND_INVITATION_INVALID})
        self.assertEqual(self.friends_of('carla'), [])

    def test_expired(self):
        t = self.invite()
        now = profil.now()
        with mock.patch.object(profil, 'now', return_value=now + profil.FRIEND_INVITATION_DURATION - 5000):
            self.assertEqual(self.preview(t)[0], 200)             # still valid shortly before expiry
        with mock.patch.object(profil, 'now', return_value=now + profil.FRIEND_INVITATION_DURATION + 5000):
            st, j, _ = self.preview(t)
            self.assertEqual((st, j['fehler']), (404, profil.FRIEND_INVITATION_INVALID))
            st, j, _ = self.accept(t)
            self.assertEqual((st, j['fehler']), (404, profil.FRIEND_INVITATION_INVALID))
        self.assertEqual(self.friends_of('berta'), [])

    def test_expired_are_cleaned_up_on_create(self):
        self.invite()
        self.invite(self.b)
        later = profil.now() + profil.FRIEND_INVITATION_DURATION + 5000
        with mock.patch.object(profil, 'now', return_value=later):
            self.invite()
        self.assertEqual(self.count('freund_einladungen'), 1)

    def test_own_token(self):
        t = self.invite()
        st, j, _ = self.preview(t, cookie=self.a)
        self.assertEqual((st, j['fehler']), (400, 'Das ist deine eigene Einladung.'))
        self.assertEqual(self.accept(t, cookie=self.a)[0], 400)
        self.assertEqual(self.count('freund_einladungen'), 1)     # stays valid
        self.assertEqual(self.count('freundschaften'), 0)
        self.assertEqual(self.accept(t)[0], 200)

    def test_already_friends_invalidates_the_token(self):
        self.make_friends(self.a, 'anton', self.b, 'berta')
        t = self.invite()
        st, v, _ = self.preview(t)
        self.assertEqual((st, v['bereits_befreundet']), (200, True))
        st, r, _ = self.accept(t)
        self.assertEqual((st, r['bereits']), (200, True))
        self.assertEqual(self.count('freund_einladungen'), 0)
        self.assertEqual(self.accept(t)[0], 404)
        self.assertEqual(self.count('freundschaften'), 1)

    def test_open_request_is_confirmed_in_both_directions(self):
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'berta'}, cookie=self.a)[0], 202)   # anton -> berta open
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'anton'}, cookie=self.c)[0], 202)   # carla -> anton open
        self.assertEqual(self.accept(self.invite())[0], 200)
        self.assertEqual(self.accept(self.invite(), cookie=self.c)[0], 200)
        self.assertEqual(self.friends_of('anton'), ['berta', 'carla'])
        self.assertEqual(self.count('freundschaften', "status='offen'"), 0)

    def test_block_after_decline(self):
        """berta declines anton: anton may not ask berta for 24 h. If anton invites her, berta may accept herself (she could ask anton)."""
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'berta'}, cookie=self.a)[0], 202)
        self.assertEqual(self.req('POST', '/api/freunde/anton/ablehnen', {}, cookie=self.b)[0], 200)
        self.assertEqual(self.accept(self.invite())[0], 200)
        self.assertEqual(self.friends_of('berta'), ['anton'])

    def test_both_directions_blocked_token_stays_answer_uniform(self):
        db = sqlite3.connect(self.db)
        db.execute("INSERT INTO freund_ablehnungen VALUES('anton','berta',?)", (profil.now(),))
        db.execute("INSERT INTO freund_ablehnungen VALUES('berta','anton',?)", (profil.now(),))
        db.commit()
        db.close()
        st, j, _ = self.accept(self.invite())
        self.assertEqual((st, j['fehler']), (404, profil.FRIEND_INVITATION_INVALID))
        self.assertEqual(self.friends_of('berta'), [])
        self.assertEqual(self.count('freund_einladungen'), 1)

    def test_limit_open_invitations_oldest_drops_out(self):
        tokens, now = [], profil.now()
        for i in range(profil.FRIEND_INVITATION_MAX + 2):
            with mock.patch.object(profil, 'now', return_value=now + i * 1000):
                tokens.append(self.invite())
        self.assertEqual(self.count('freund_einladungen', "konto='anton'"), profil.FRIEND_INVITATION_MAX)
        self.assertEqual(self.preview(tokens[0])[0], 404)
        self.assertEqual(self.preview(tokens[1])[0], 404)
        for t in tokens[2:]:
            self.assertEqual(self.preview(t)[0], 200)
        t_b = self.invite(self.b)                                 # invitations of other accounts stay untouched
        self.assertEqual(self.preview(t_b, cookie=self.c)[0], 200)
        self.assertEqual(self.preview(tokens[-1])[0], 200)

    def test_create_limit_per_hour(self):
        with mock.patch.object(profil, 'FRIEND_INVITATION_PER_HOUR', 3):
            for _ in range(3):
                self.invite()
            self.assertEqual(self.req('POST', '/api/freund-einladung', {}, cookie=self.a)[0], 429)

    def test_hash_instead_of_plaintext_in_the_db(self):
        t = self.invite()
        z = self.rows('SELECT token_hash, konto FROM freund_einladungen')
        self.assertEqual(z, [(profil.invitation_hash(t), 'anton')])
        self.assertEqual(len(z[0][0]), 64)
        db = sqlite3.connect(self.db)
        try:
            for table, in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
                for row in db.execute(f'SELECT * FROM "{table}"'):
                    self.assertNotIn(t, ' '.join(str(x) for x in row), table)
        finally:
            db.close()

    def manage(self, admin, name, change):
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/' + name, change, cookie=admin)
        self.assertEqual(st, 200, j)

    def test_security_events_delete_open_invitations(self):
        """Every path that also ends guest approvals deletes the account's open invitations; other accounts stay untouched."""
        admin = self.konto('chef', 'admin')
        fremd = self.invite(self.c)

        def password(k, cookie):
            self.assertEqual(self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': 'neues-passwort-2'}, cookie=cookie)[0], 200)

        def logout(k, cookie):
            self.assertEqual(self.req('POST', '/api/logout', {}, cookie=cookie)[0], 200)

        def end_sessions(k, cookie):
            self.manage(admin, k, {'sitzungen_beenden': True})

        def deactivate(k, cookie):
            self.manage(admin, k, {'aktiv': False})
            self.manage(admin, k, {'aktiv': True})   # active again: otherwise `aktiv=1` would hide the check

        def admin_reset(k, cookie):
            self.manage(admin, k, {'passwort_zuruecksetzen': True})

        routes = (password, logout, end_sessions, deactivate, admin_reset)
        for i, route in enumerate(routes):
            with self.subTest(route=route.__name__):
                name = f'weg{i}'
                cookie = self.konto(name, anzeige='Weg')
                t1, t2 = self.invite(cookie), self.invite(cookie)
                self.assertEqual(self.preview(t1)[0], 200)
                route(name, cookie)
                for t in (t1, t2):
                    st, j, _ = self.accept(t)
                    self.assertEqual((st, j['fehler']), (404, profil.FRIEND_INVITATION_INVALID))
                self.assertEqual(self.count('freund_einladungen', f"konto='{name}'"), 0)
                self.assertEqual(self.friends_of('berta'), [])
        self.assertEqual(self.preview(fremd)[0], 200)

    def test_script_end_sessions_deletes_invitations(self):
        t = self.invite()
        with mock.patch.object(api, 'build_app', return_value=self.app), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(api.main(['sitzungen-beenden', '--name', 'anton']), 0)
        self.assertEqual(self.accept(t)[0], 404)

    def test_sign_out_on_device_leaves_invitations(self):
        t = self.invite()
        _, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.a)
        _, _, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.token_aus(sc))[0], 200)
        self.assertEqual(self.preview(t)[0], 200)

    def test_withdraw(self):
        t1, t2 = self.invite(), self.invite()
        fremd = self.invite(self.c)
        st, j, _ = self.req('DELETE', '/api/freund-einladung', {}, cookie=self.a)
        self.assertEqual((st, j), (200, {'ok': True, 'anzahl': 2}))
        for t in (t1, t2):
            self.assertEqual(self.preview(t)[0], 404)
            self.assertEqual(self.accept(t)[0], 404)
        self.assertEqual(self.preview(fremd)[0], 200)             # Invitations of other accounts stay
        self.assertEqual(self.req('DELETE', '/api/freund-einladung', {}, cookie=self.a)[1], {'ok': True, 'anzahl': 0})
        self.assertEqual(self.preview(self.invite())[0], 200)   # new invitation possible afterwards

    def test_withdraw_only_with_login_and_origin(self):
        t = self.invite()
        _, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.a)
        _, _, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        device = self.token_aus(sc)
        for label, cookie, kw, expected in (('ohne Login', None, {}, 401), ('Geräte-Sitzung', device, {}, 403),
                                      ('fremde Origin', self.a, {'origin': 'https://boese.example'}, 403)):
            with self.subTest(label):
                st = self.req('DELETE', '/api/freund-einladung', {}, cookie=cookie, **kw)[0]
                self.assertEqual(st, expected)
        self.assertEqual(self.req('GET', '/api/freund-einladung', cookie=self.a)[0], 405)
        self.assertEqual(self.preview(t)[0], 200)                 # nothing deleted

    def test_withdraw_limit(self):
        with mock.patch.object(profil, 'FRIEND_INVITATION_PER_HOUR', 2):
            self.assertEqual([self.req('DELETE', '/api/freund-einladung', {}, cookie=self.a)[0] for _ in range(3)], [200, 200, 429])

    def test_preview_names_account_next_to_display_name(self):
        same_name = self.konto('anton2', anzeige='Anton')            # same display name, other account
        preview = [self.preview(self.invite(c))[1] for c in (self.a, same_name)]
        self.assertEqual([(v['anzeigename'], v['konto']) for v in preview], [('Anton', 'anton'), ('Anton', 'anton2')])

    def test_preview_when_blocked_like_invalid(self):
        db = sqlite3.connect(self.db)
        db.execute("INSERT INTO freund_ablehnungen VALUES('anton','berta',?)", (profil.now(),))
        db.execute("INSERT INTO freund_ablehnungen VALUES('berta','anton',?)", (profil.now(),))
        db.commit()
        db.close()
        t = self.invite()
        st, j, _ = self.preview(t)
        st2, j2, _ = self.preview('x' * 32)
        self.assertEqual((st, j), (st2, j2))
        self.assertEqual((st, j['fehler']), (404, profil.FRIEND_INVITATION_INVALID))
        self.assertEqual(self.count('freund_einladungen'), 1)     # the preview changes nothing

    def test_not_logged_in_401(self):
        t = self.invite()
        for path, body in (('/api/freund-einladung', {}), ('/api/freund-einladung/vorschau', {'token': t}),
                           ('/api/freund-einladung/annehmen', {'token': t})):
            self.assertEqual(self.req('POST', path, body)[0], 401, path)
        self.assertEqual(self.count('freund_einladungen'), 1)
        self.assertEqual(self.count('freundschaften'), 0)

    def test_paired_device_is_not_allowed(self):
        _, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.b)
        _, _, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        device = self.token_aus(sc)
        self.assertEqual(self.req('POST', '/api/freund-einladung', {}, cookie=device)[0], 403)
        t = self.invite()
        self.assertEqual(self.preview(t, cookie=device)[0], 403)
        self.assertEqual(self.accept(t, cookie=device)[0], 403)
        self.assertEqual(self.count('freundschaften'), 0)

    def test_method_and_body(self):
        self.assertEqual(self.req('GET', '/api/freund-einladung', cookie=self.a)[0], 405)
        self.assertEqual(self.req('GET', '/api/freund-einladung/annehmen', cookie=self.a)[0], 405)
        self.assertEqual(self.req('POST', '/api/freund-einladung/annehmen', {'token': 123}, cookie=self.b)[0], 404)
        self.assertEqual(self.req('POST', '/api/freund-einladung/annehmen', ['x'], cookie=self.b)[0], 400)
        t = self.invite()                                         # a token in the query never counts
        self.assertEqual(self.req('POST', '/api/freund-einladung/annehmen?token=' + t, {}, cookie=self.b)[0], 404)
        self.assertEqual(self.count('freundschaften'), 0)

    def test_limit_per_ip_for_preview_and_accept(self):
        t = self.invite()
        with mock.patch.object(profil, 'FRIEND_INVITATION_IP_MAX', 3):
            status_codes = [self.preview(t, kopf={'X-Real-IP': '198.18.7.7'})[0] for _ in range(4)]
        self.assertEqual(status_codes, [200, 200, 200, 429])

    def test_global_failure_budget_only_for_failed_attempts(self):
        with mock.patch.object(profil, 'FRIEND_INVITATION_FAIL_MAX', 2):
            self.assertEqual(self.preview(self.invite())[0], 200)    # Hits use nothing
            self.assertEqual(self.preview(self.invite())[0], 200)
            status_codes = [self.accept('y' * 32, kopf={'X-Real-IP': f'10.8.{i}.1'})[0] for i in range(4)]
        self.assertEqual(status_codes, [404, 404, 429, 429])

    def test_inactive_inviter(self):
        t = self.invite()
        db = sqlite3.connect(self.db)
        db.execute("UPDATE konten SET aktiv=0 WHERE name='anton'")
        db.commit()
        db.close()
        self.assertEqual(self.preview(t)[0], 404)
        self.assertEqual(self.accept(t)[0], 404)


if __name__ == '__main__':
    unittest.main()
