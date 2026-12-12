# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests für Profil & Freunde (api/profil.py).

  python3 -m unittest discover -s api
Bild-Tests, die echtes Dekodieren brauchen, laufen nur mit Pillow (python3-pil) und werden sonst übersprungen.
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
    """Kleines gültiges PNG (RGB, ein IDAT), optional mit Zusatz-Chunks vor IDAT."""
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    roh = b''.join(b'\x00' + b'\x80\x20\x10' * w for _ in range(h))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + extra
            + chunk(b'IDAT', zlib.compress(roh)) + chunk(b'IEND', b''))


def text_chunk(schluessel, wert):
    d = schluessel + b'\x00' + wert
    return struct.pack('>I', len(d)) + b'tEXt' + d + struct.pack('>I', zlib.crc32(b'tEXt' + d) & 0xffffffff)


class TestProfil(Basis):
    def setUp(self):
        super().setUp()
        self.timo = self.konto('timo', 'admin', anzeige='Timo')
        self.lena = self.konto('lenamuster', anzeige='Lena')
        self.anna = self.konto('anna')

    def bild(self, daten, cookie=None, typ='application/octet-stream', origin=ORIGIN):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        h = {'Content-Type': typ, 'X-Real-IP': '10.9.9.9'}
        if origin:
            h['Origin'] = origin
        if cookie:
            h['Cookie'] = f'darts_sitzung={cookie}'
        c.request('PUT', '/api/ich/bild', body=daten, headers=h)
        r = c.getresponse()
        roh = r.read()
        c.close()
        try:
            return r.status, json.loads(roh)
        except ValueError:
            return r.status, None

    def hole(self, pfad, cookie):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('GET', pfad, headers={'Cookie': f'darts_sitzung={cookie}'})
        r = c.getresponse()
        roh = r.read()
        kopf = {k.lower(): v for k, v in r.getheaders()}
        c.close()
        return r.status, roh, kopf

    # ----- Profilfelder -----
    def test_profilfelder_und_anzeigename(self):
        st, j, _ = self.req('PUT', '/api/ich/profil', {'voller_name': '  Timo   Muster ', 'spitzname': 'TJ'}, cookie=self.timo)
        self.assertEqual(st, 200, j)
        self.assertEqual((j['voller_name'], j['spitzname'], j['anzeigename']), ('Timo Muster', 'TJ', 'TJ'))
        st, j, _ = self.req('PUT', '/api/ich/profil', {'spitzname': ''}, cookie=self.timo)
        self.assertEqual(j['anzeigename'], 'Timo Muster')          # ohne Spitzname: voller Name
        st, j, _ = self.req('PUT', '/api/ich/profil', {'anzeigename': 'Chef'}, cookie=self.timo)
        self.assertEqual(j['anzeigename'], 'Chef')
        st, j, _ = self.req('GET', '/api/ich', cookie=self.timo)
        self.assertEqual((j['anzeigename'], j['voller_name']), ('Chef', 'Timo Muster'))

    def test_profilfelder_pruefung(self):
        for b in ({'spitzname': 'x' * 33}, {'voller_name': 'y' * 81}, {'spitzname': 'a‮b'}, {'spitzname': 'a\x07'},
                  {'spitzname': 5}, {'voller_name': 'a​b'}):
            self.assertEqual(self.req('PUT', '/api/ich/profil', b, cookie=self.timo)[0], 400, b)
        st, j, _ = self.req('PUT', '/api/ich/profil', {'spitzname': 'Jörg'}, cookie=self.timo)   # NFC
        self.assertEqual(j['spitzname'], 'Jörg')

    def test_profilfelder_unsichtbare_namen(self):
        for v in ('\u3164', '\u2800', '\u200b', '   ', '\u3164\u3164 \u2800', '\u0301', 'a\u0301\u0302\u0303\u0304'):
            self.assertEqual(self.req('PUT', '/api/ich/profil', {'spitzname': v}, cookie=self.timo)[0], 400, repr(v))
        self.assertEqual(self.req('PUT', '/api/ich/profil', {'anzeigename': '\u3164'}, cookie=self.timo)[0], 400)

    def test_profilfelder_zalgo_begrenzt(self):
        zalgo = 'Z' + '\u0300\u0301\u0302\u0303\u0304\u0305' * 3 + 'algo'
        self.assertEqual(self.req('PUT', '/api/ich/profil', {'voller_name': zalgo}, cookie=self.timo)[0], 400)
        st, j, _ = self.req('PUT', '/api/ich/profil', {'voller_name': 'e\u0301\u0302x'}, cookie=self.timo)   # zwei Marken bleiben erlaubt
        self.assertEqual(st, 200, j)

    def test_profilfelder_umlaute_und_akzente_erlaubt(self):
        for v in ('Jürgen Müller', 'José', 'Jose\u0301', 'Zoë Åström', 'Nguyễn Văn', 'Łukasz'):
            st, j, _ = self.req('PUT', '/api/ich/profil', {'voller_name': v}, cookie=self.timo)
            self.assertEqual(st, 200, (v, j))
        st, j, _ = self.req('PUT', '/api/ich/profil', {'voller_name': 'Jose\u0301', 'spitzname': 'Jürgen Müller'}, cookie=self.timo)
        self.assertEqual((j['voller_name'], j['spitzname']), ('José', 'Jürgen Müller'))   # NFC
        self.assertEqual(self.req('PUT', '/api/ich/profil', {'spitzname': ''}, cookie=self.timo)[0], 200)   # leeren bleibt möglich

    def test_oeffentliches_profil_voller_name_nur_fuer_freunde(self):
        self.req('PUT', '/api/ich/profil', {'voller_name': 'Lena Muster', 'spitzname': 'Lena'}, cookie=self.lena)
        self.befreunden(self.anna, 'anna', self.lena, 'lenamuster')
        st, j, _ = self.req('GET', '/api/konten/lenamuster', cookie=self.anna)
        self.assertEqual((st, j['freund'], j['voller_name']), (200, 'ja', 'Lena Muster'))
        st, j, _ = self.req('GET', '/api/konten/lenamuster', cookie=self.timo)   # Admin
        self.assertEqual((st, j['freund'], j['voller_name']), (200, 'nein', 'Lena Muster'))
        self.assertEqual(self.req('GET', '/api/konten/lenamuster')[0], 401)

    def test_kontoabfrage_verraet_nichts(self):
        """Fremd, nur angefragt, inaktiv und nicht vorhanden: exakt dieselbe Antwort (Status und Text)."""
        self.konto('inaktiv')
        db = self.app.db()
        try:
            db.execute('UPDATE konten SET aktiv=0 WHERE name=?', ('inaktiv',))
        finally:
            db.close()
        heiko = self.konto('heiko')
        self.req('POST', '/api/freunde', {'name': 'heiko'}, cookie=self.anna)   # anna -> heiko: für anna „angefragt“
        self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena)    # lena -> anna: für anna „eingang“
        ref = self.req('GET', '/api/konten/gibtsnicht', cookie=self.anna)[:2]
        self.assertEqual(ref, (404, {'fehler': 'Nicht gefunden.'}))
        for ziel in ('timo', 'inaktiv', 'heiko'):   # fremd (Admin-Konto, ohne Status), inaktiv, angefragt
            with self.subTest(ziel=ziel):
                self.assertEqual(self.req('GET', f'/api/konten/{ziel}', cookie=self.anna)[:2], ref)
        st, j, _ = self.req('GET', '/api/konten/lenamuster', cookie=self.anna)   # Eingang: man sieht, wer fragt
        self.assertEqual((st, j['freund']), (200, 'eingang'))
        self.assertNotIn('voller_name', j)
        self.assertEqual(self.req('GET', '/api/konten/anna', cookie=self.anna)[1]['freund'], 'selbst')
        self.assertEqual(self.req('GET', '/api/konten/anna', cookie=heiko)[1]['freund'], 'eingang')
        self.req('POST', '/api/freunde/anna/annehmen', cookie=heiko)
        st, j, _ = self.req('GET', '/api/konten/heiko', cookie=self.anna)
        self.assertEqual((st, j['freund']), (200, 'ja'))
        for ziel in ('heiko', 'anna', 'inaktiv'):   # Admin sieht aktive Konten, ein inaktives bleibt „nicht gefunden“
            st, j, _ = self.req('GET', f'/api/konten/{ziel}', cookie=self.timo)
            self.assertEqual(st, 404 if ziel == 'inaktiv' else 200, ziel)

    def test_freunde_ablauf(self):
        st, j, _ = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)
        self.assertEqual(st, 202)
        st, j, _ = self.req('GET', '/api/freunde', cookie=self.lena)
        self.assertEqual([x['name'] for x in j['eingang']], ['anna'])
        st, j, _ = self.req('GET', '/api/freunde', cookie=self.anna)
        self.assertEqual([x['name'] for x in j['ausgang']], ['lenamuster'])
        # nur der Empfänger kann annehmen
        self.assertEqual(self.req('POST', '/api/freunde/lenamuster/annehmen', cookie=self.anna)[0], 404)
        st, j, _ = self.req('POST', '/api/freunde/anna/annehmen', cookie=self.lena)
        self.assertEqual((st, [x['name'] for x in j['freunde']]), (200, ['anna']))
        st, j, _ = self.req('GET', '/api/konten/anna', cookie=self.lena)
        self.assertEqual(j['freund'], 'ja')
        self.assertIn('voller_name', j)
        st, j, _ = self.req('DELETE', '/api/freunde/lenamuster', cookie=self.anna)
        self.assertEqual((st, j['freunde']), (200, []))

    def test_gegenanfrage_macht_freunde_und_ablehnen(self):
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)
        self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena)
        st, j, _ = self.req('GET', '/api/freunde', cookie=self.anna)
        self.assertEqual([x['name'] for x in j['freunde']], ['lenamuster'])
        self.req('POST', '/api/freunde', {'name': 'timo'}, cookie=self.anna)
        st, j, _ = self.req('POST', '/api/freunde/anna/ablehnen', cookie=self.timo)
        self.assertEqual((st, j['eingang']), (200, []))

    def test_sperre_nach_ablehnen(self):
        neutral = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[:2]
        self.req('POST', '/api/freunde/anna/ablehnen', cookie=self.lena)
        erneut = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[:2]
        self.assertEqual(erneut, neutral)                       # keine Auskunft über die Ablehnung
        self.assertEqual(self.req('GET', '/api/freunde', cookie=self.lena)[1]['eingang'], [])
        self.assertEqual(self.req('GET', '/api/freunde', cookie=self.anna)[1]['ausgang'], [])
        # andere Richtung und andere Paare bleiben möglich
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'timo'}, cookie=self.anna)[0], 202)
        self.assertEqual([x['name'] for x in self.req('GET', '/api/freunde', cookie=self.anna)[1]['ausgang']], ['timo'])
        self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena)
        self.assertEqual([x['name'] for x in self.req('GET', '/api/freunde', cookie=self.anna)[1]['eingang']], ['lenamuster'])
        # nach 24 Stunden geht es wieder
        self.req('DELETE', '/api/freunde/anna', cookie=self.lena)
        db = sqlite3.connect(self.db)
        db.execute('UPDATE freund_ablehnungen SET abgelehnt_am=abgelehnt_am-?', (profil.FREUND_SPERRE_MS + 1000,))
        db.commit()
        db.close()
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)
        self.assertEqual([x['name'] for x in self.req('GET', '/api/freunde', cookie=self.lena)[1]['eingang']], ['anna'])

    def test_limit_offene_ausgehende_anfragen(self):
        self.assertEqual(profil.FREUND_OFFEN_MAX, 50)
        with mock.patch.object(profil, 'FREUND_OFFEN_MAX', 2):
            ziele = ['timo', 'lenamuster', 'anna']
            absender = self.konto('bernd')
            for z in ziele:
                self.assertEqual(self.req('POST', '/api/freunde', {'name': z}, cookie=absender)[0], 202)
            self.assertEqual(len(self.req('GET', '/api/freunde', cookie=absender)[1]['ausgang']), 2)
            # Zurückziehen macht wieder Platz
            self.req('DELETE', '/api/freunde/timo', cookie=absender)
            self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=absender)
            self.assertEqual([x['name'] for x in self.req('GET', '/api/freunde', cookie=absender)[1]['ausgang']].count('anna'), 1)
            self.assertEqual(len(self.req('GET', '/api/freunde', cookie=absender)[1]['ausgang']), 2)

    def test_keine_konten_enumeration(self):
        a = self.req('POST', '/api/freunde', {'name': 'gibtsnicht'}, cookie=self.anna)[:2]
        b = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[:2]
        c = self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[:2]
        d = self.req('POST', '/api/freunde', {'name': '<script>'}, cookie=self.anna)[:2]
        self.assertTrue(a == b == c == d, (a, b, c, d))
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.anna)[0], 400)

    def test_freunde_rechte_und_csrf(self):
        self.assertEqual(self.req('GET', '/api/freunde')[0], 401)
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena, origin='https://boese.example')[0], 403)
        self.assertEqual(self.req('GET', '/api/freunde?alle=1', cookie=self.anna)[1].get('alle'), None)
        self.req('POST', '/api/freunde', {'name': 'anna'}, cookie=self.lena)
        st, j, _ = self.req('GET', '/api/freunde?alle=1', cookie=self.timo)
        self.assertEqual(len(j['alle']), 1)

    def test_freundesanfragen_rate_limit(self):
        for i in range(profil.FREUND_ANFRAGEN_PRO_STUNDE):
            self.req('POST', '/api/freunde', {'name': f'x{i}'}, cookie=self.anna)
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)[0], 429)

    def test_hilfen_fuer_andere_module(self):
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)
        self.req('POST', '/api/freunde/anna/annehmen', cookie=self.lena)
        db = self.app.db()
        try:
            self.assertTrue(profil.sind_freunde(db, 'anna', 'lenamuster'))
            self.assertFalse(profil.sind_freunde(db, 'anna', 'timo'))
            self.assertEqual(profil.freunde_von(db, 'lenamuster'), ['anna'])
        finally:
            db.close()

    # ----- Profilbild: Prüfungen ohne Dekodieren (laufen immer) -----
    def test_bild_falsche_formate_und_groesse(self):
        svg = b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'
        gif = b'GIF89a' + b'\x00' * 40
        html = b'<!doctype html><script>alert(1)</script>'
        for daten in (svg, gif, html, b'\x00' * 50):
            self.assertEqual(self.bild(daten, self.timo)[0], 415, daten[:10])
        self.assertEqual(self.bild(b'\x89PNG\r\n\x1a\n' + b'\x00' * (profil.BILD_MAX + 10), self.timo)[0], 413)
        self.assertEqual(self.bild(png(), None)[0], 401)
        # CSRF: falscher Typ oder fremde Herkunft
        self.assertEqual(self.bild(png(), self.timo, typ='image/png')[0], 403)
        self.assertEqual(self.bild(png(), self.timo, origin='https://boese.example')[0], 403)
        self.assertEqual(self.bild(png(), self.timo, origin=None)[0], 403)

    @unittest.skipIf(PIL, 'nur ohne Pillow')
    def test_ohne_pillow_upload_aus(self):
        self.assertEqual(self.bild(png(), self.timo)[0], 503)

    # ----- Profilbild nur für Berechtigte -----
    def bild_eintragen(self, konto):
        db = self.app.db()
        try:
            db.execute('INSERT OR REPLACE INTO profilbilder VALUES(?,?,?,?,?)', (konto, 'image/webp', b'RIFFxxxxWEBP', 'abc123', 1))
        finally:
            db.close()

    def test_bild_nur_fuer_berechtigte(self):
        self.bild_eintragen('lenamuster')
        heiko = self.konto('heiko')
        fehlt = self.hole('/api/bild/gibtsnicht', self.anna)
        self.assertEqual(fehlt[0], 404)
        self.assertEqual(self.hole('/api/bild/lenamuster', self.lena)[0], 200)      # selbst
        self.assertEqual(self.hole('/api/bild/lenamuster', self.timo)[0], 200)      # Admin
        stand = self.hole('/api/bild/lenamuster', self.anna)                         # fremd: wie „kein Bild“
        self.assertEqual((stand[0], stand[1]), (fehlt[0], fehlt[1]))
        self.req('POST', '/api/freunde', {'name': 'heiko'}, cookie=self.lena)         # Lena fragt Heiko an
        self.assertEqual(self.hole('/api/bild/lenamuster', heiko)[0], 200)          # Eingang: Absender sichtbar
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)   # Anna fragt Lena an
        self.assertEqual(self.hole('/api/bild/lenamuster', self.anna)[:2], fehlt[:2])   # Empfänger sieht das Bild noch nicht
        self.req('POST', '/api/freunde/anna/annehmen', cookie=self.lena)
        self.assertEqual(self.hole('/api/bild/lenamuster', self.anna)[0], 200)      # befreundet

    def test_freundesliste_ausgang_ohne_bild(self):
        self.bild_eintragen('lenamuster')
        self.bild_eintragen('anna')
        self.req('POST', '/api/freunde', {'name': 'lenamuster'}, cookie=self.anna)   # Anna fragt Lena an
        j = self.req('GET', '/api/freunde', cookie=self.anna)[1]
        self.assertEqual(j['ausgang'], [{'name': 'lenamuster', 'bild': None, 'seit': j['ausgang'][0]['seit']}])
        j = self.req('GET', '/api/freunde', cookie=self.lena)[1]
        self.assertEqual([k['name'] for k in j['eingang']], ['anna'])
        self.assertTrue(j['eingang'][0]['bild'])
        self.req('POST', '/api/freunde/anna/annehmen', cookie=self.lena)
        j = self.req('GET', '/api/freunde', cookie=self.anna)[1]
        self.assertTrue(j['freunde'][0]['bild'])

    # ----- Profilbild: echtes Neu-Kodieren (nur mit Pillow) -----
    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_bild_hochladen_neu_kodiert_ohne_metadaten(self):
        geheim = b'GEHEIM-EXIF-1234'
        self.befreunden(self.timo, 'timo', self.lena, 'lenamuster')     # fremde Konten sehen das Bild nicht
        st, j = self.bild(png(600, 400, text_chunk(b'Comment', geheim)), self.timo)
        self.assertEqual(st, 200, j)
        st, roh, kopf = self.hole(j['bild'], self.lena)
        self.assertEqual(st, 200)
        self.assertEqual(kopf['content-type'], 'image/webp')
        self.assertEqual(kopf['x-content-type-options'], 'nosniff')
        self.assertIn('sandbox', kopf['content-security-policy'])
        self.assertIn('immutable', kopf['cache-control'])
        self.assertNotIn(geheim, roh)
        im = profil.Image.open(io.BytesIO(roh))
        self.assertEqual((im.format, im.size), ('WEBP', (400, 400)))     # quadratisch, nicht vergrößert
        self.assertEqual(self.hole(j['bild'], None)[0] if False else self.req('GET', j['bild'])[0], 401)
        st, j2, _ = self.req('GET', '/api/ich', cookie=self.timo)
        self.assertEqual(j2['bild'], j['bild'])
        self.assertEqual(self.req('DELETE', '/api/ich/bild', cookie=self.timo)[0], 200)
        self.assertEqual(self.hole(j['bild'], self.lena)[0], 404)

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_bild_gross_wird_512(self):
        st, j = self.bild(png(1200, 1000), self.timo)
        self.assertEqual(st, 200, j)
        roh = self.hole(j['bild'], self.timo)[1]
        self.assertEqual(profil.Image.open(io.BytesIO(roh)).size, (512, 512))

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_polyglot_und_daten_nach_ende(self):
        # PNG mit angehängtem HTML/JS: wird neu kodiert, der Anhang ist danach weg
        poly = png() + b'<script>alert(document.cookie)</script>'
        st, j = self.bild(poly, self.timo)
        if st == 200:
            roh = self.hole(j['bild'], self.timo)[1]
            self.assertNotIn(b'<script', roh)
        else:
            self.assertEqual(st, 400)
        # PNG-Kopf mit kaputtem Inhalt
        self.assertEqual(self.bild(b'\x89PNG\r\n\x1a\n' + b'<html><script>x</script>' * 3, self.timo)[0], 400)
        # Magic Bytes JPEG, Inhalt PNG
        self.assertIn(self.bild(b'\xff\xd8\xff' + png()[3:], self.timo)[0], (400, 415))

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_bild_zu_viele_pixel(self):
        self.assertEqual(self.bild(png(5000, 20), self.timo)[0], 400)

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_bild_ueber_2048_abgelehnt(self):
        self.assertEqual(profil.BILD_MAX_SEITE, 2048)
        self.assertEqual(self.bild(png(2049, 20), self.timo)[0], 400)
        self.assertEqual(self.bild(png(20, 2049), self.timo)[0], 400)
        self.assertEqual(self.bild(png(2048, 16), self.timo)[0], 200)

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_bild_semaphor_voll_gibt_429(self):
        plaetze = [profil._BILD_PLAETZE.acquire() for _ in range(profil.BILD_PARALLEL)]
        try:
            with mock.patch.object(profil, 'BILD_WARTE', 0.05):
                st, j = self.bild(png(), self.timo)
            self.assertEqual(st, 429, j)
        finally:
            for _ in plaetze:
                profil._BILD_PLAETZE.release()
        self.assertEqual(self.bild(png(), self.timo)[0], 200)     # Plätze sind wieder frei

    @unittest.skipUnless(PIL, 'Pillow (python3-pil) fehlt')
    def test_bild_semaphor_wird_auch_bei_fehler_freigegeben(self):
        for _ in range(profil.BILD_PARALLEL + 2):
            self.bild(b'\x89PNG\r\n\x1a\n' + b'kaputt' * 20, self.timo)
        with mock.patch.object(profil, 'BILD_WARTE', 0.05):
            self.assertEqual(self.bild(png(), self.timo)[0], 200)

    def test_migration_doppelt_und_zwei_verbindungen(self):
        alt = os.path.join(self.tmp.name, 'alt-profil.db')
        db = sqlite3.connect(alt)
        db.executescript("""CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
            CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1,
              passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL);
            INSERT INTO konten VALUES('anna','Anna','spieler',1,NULL,1,1);""")
        db.close()
        a, b = api.verbinde(alt), api.verbinde(alt)       # zwei Verbindungen, beide lesen vor der Migration
        try:
            profil.migriere(a)
            profil.migriere(a)
            profil.migriere(b)                            # b sieht den neuen Stand erst unter BEGIN IMMEDIATE bzw. schon davor
        finally:
            a.close()
            b.close()
        db = sqlite3.connect(alt)
        stand = db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()[0]
        tabellen = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        konten = db.execute('SELECT name, voller_name FROM konten').fetchall()
        db.close()
        self.assertEqual(stand, str(profil.SCHEMA_PROFIL))
        self.assertTrue({'profilbilder', 'freundschaften', 'freund_ablehnungen', 'freund_einladungen'} <= tabellen)
        self.assertEqual(konten, [('anna', '')])

    def test_migration_von_schema_profil_1(self):
        alt = os.path.join(self.tmp.name, 'alt-profil1.db')
        db = api.verbinde(alt)
        db.execute('CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
        db.execute("CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1, "
                   "passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL)")
        for sql in profil.SCHEMA_1:                       # Stand wie auf einer DB vor dieser Änderung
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

    def test_migration_von_schema_profil_2_legt_nur_einladungen_an(self):
        """Bestehender Stand: Schema 2 bleibt unberührt, es kommt nur freund_einladungen dazu."""
        alt = os.path.join(self.tmp.name, 'alt-profil2.db')
        db = api.verbinde(alt)
        db.execute('CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
        db.execute("CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1, "
                   "passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL)")
        for sql in profil.SCHEMA_1 + profil.SCHEMA_2:
            db.execute(sql)
        db.execute("INSERT INTO meta VALUES('schema_profil', '2')")
        vorher = {r[0] for r in db.execute("SELECT name FROM sqlite_master")}
        profil.migriere(db)
        nachher = {r[0] for r in db.execute("SELECT name FROM sqlite_master")}
        neu = {n for n in nachher - vorher if not n.startswith('sqlite_autoindex_')}   # der PRIMARY KEY legt selbst einen Index an
        self.assertEqual(neu, {'freund_einladungen', 'freund_einladungen_konto'})
        self.assertEqual(db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()['wert'], str(profil.SCHEMA_PROFIL))   # Endstand; Schritt 4 (Spalte sprache) legt keine Tabelle an
        db.close()

    def test_migration_gleichzeitig_aus_zwei_threads(self):
        alt = os.path.join(self.tmp.name, 'alt-profil-parallel.db')
        db = api.verbinde(alt)
        db.execute('CREATE TABLE meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
        db.execute("CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1, "
                   "passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL)")
        db.close()
        fehler, start = [], threading.Barrier(2)

        def lauf():
            c = api.verbinde(alt)
            try:
                start.wait(5)
                profil.migriere(c)
            except Exception as e:  # noqa: BLE001
                fehler.append(e)
            finally:
                c.close()
        ts = [threading.Thread(target=lauf) for _ in range(2)]
        for t in ts:
            t.start()
        for t in ts:
            t.join(20)
        self.assertEqual(fehler, [])

    def test_admin_loescht_bild_und_verwaltung_zeigt_bild(self):
        self.assertEqual(self.req('DELETE', '/api/verwaltung/konten/anna/bild', cookie=self.lena)[0], 403)
        self.assertEqual(self.req('DELETE', '/api/verwaltung/konten/anna/bild', cookie=self.timo)[0], 200)
        st, j, _ = self.req('GET', '/api/verwaltung/konten', cookie=self.timo)
        self.assertIn('bild', j['konten'][0])


class TestFreundEinladung(Basis):
    """Freunde per QR-Code und Link (profil.einladung_*). Die Zeit kommt aus profil.jetzt (dort gebunden)."""
    def setUp(self):
        super().setUp()
        self.a = self.konto('anton', anzeige='Anton')
        self.b = self.konto('berta', anzeige='Berta')
        self.c = self.konto('carla', anzeige='Carla')

    def einladen(self, cookie=None):
        st, j, _ = self.req('POST', '/api/freund-einladung', {}, cookie=cookie or self.a)
        self.assertEqual(st, 200, j)
        return j['token']

    def vorschau(self, token, cookie=None, **kw):
        return self.req('POST', '/api/freund-einladung/vorschau', {'token': token}, cookie=cookie or self.b, **kw)

    def annehmen(self, token, cookie=None, **kw):
        return self.req('POST', '/api/freund-einladung/annehmen', {'token': token}, cookie=cookie or self.b, **kw)

    def zeilen(self, sql, *arg):
        db = sqlite3.connect(self.db)
        try:
            return db.execute(sql, arg).fetchall()
        finally:
            db.close()

    def anzahl(self, tabelle, bedingung='1'):
        return self.zeilen(f'SELECT COUNT(*) FROM {tabelle} WHERE {bedingung}')[0][0]

    def freunde_von(self, name):
        return sorted(r[0] for r in self.zeilen(
            "SELECT CASE WHEN a=? THEN b ELSE a END FROM freundschaften WHERE (a=? OR b=?) AND status='ok'", name, name, name))

    def test_erzeugen_vorschau_annehmen(self):
        vor = profil.jetzt()
        st, j, _ = self.req('POST', '/api/freund-einladung', {}, cookie=self.a)
        self.assertEqual((st, j['gueltig_s']), (200, 24 * 3600))
        self.assertRegex(j['token'], r'^[A-Za-z0-9_-]{32}$')
        self.assertTrue(vor + profil.FREUND_EINLADUNG_DAUER <= j['laeuft_ab'] <= profil.jetzt() + profil.FREUND_EINLADUNG_DAUER)
        st, v, _ = self.vorschau(j['token'])
        self.assertEqual((st, v), (200, {'anzeigename': 'Anton', 'konto': 'anton', 'bereits_befreundet': False}))
        self.assertEqual(self.freunde_von('berta'), [])          # Vorschau ändert nichts
        st, r, _ = self.annehmen(j['token'])
        self.assertEqual(st, 200, r)
        self.assertEqual((r['ok'], r['bereits'], r['freund']['name'], r['freund']['anzeigename']), (True, False, 'anton', 'Anton'))
        self.assertEqual(self.freunde_von('berta'), ['anton'])
        self.assertEqual(self.freunde_von('anton'), ['berta'])
        st, liste, _ = self.req('GET', '/api/freunde', cookie=self.a)
        self.assertEqual([k['name'] for k in liste['freunde']], ['berta'])
        self.assertEqual((liste['eingang'], liste['ausgang']), ([], []))   # keine offene Anfrage nötig

    def test_nur_einmal_verwendbar_und_einheitliche_meldung(self):
        t = self.einladen()
        self.assertEqual(self.annehmen(t)[0], 200)
        st1, j1, _ = self.annehmen(t, cookie=self.c)               # verbraucht
        st2, j2, _ = self.annehmen('x' * 32)                       # unbekannt
        st3, j3, _ = self.annehmen('kurz')                         # kein Token-Format
        st4, j4, _ = self.vorschau(t, cookie=self.c)
        self.assertEqual((st1, st2, st3, st4), (404, 404, 404, 404))
        self.assertEqual({j1['fehler'], j2['fehler'], j3['fehler'], j4['fehler']}, {profil.FREUND_EINLADUNG_UNGUELTIG})
        self.assertEqual(self.freunde_von('carla'), [])

    def test_abgelaufen(self):
        t = self.einladen()
        jetzt = profil.jetzt()
        with mock.patch.object(profil, 'jetzt', return_value=jetzt + profil.FREUND_EINLADUNG_DAUER - 5000):
            self.assertEqual(self.vorschau(t)[0], 200)             # kurz vor Ablauf noch gültig
        with mock.patch.object(profil, 'jetzt', return_value=jetzt + profil.FREUND_EINLADUNG_DAUER + 5000):
            st, j, _ = self.vorschau(t)
            self.assertEqual((st, j['fehler']), (404, profil.FREUND_EINLADUNG_UNGUELTIG))
            st, j, _ = self.annehmen(t)
            self.assertEqual((st, j['fehler']), (404, profil.FREUND_EINLADUNG_UNGUELTIG))
        self.assertEqual(self.freunde_von('berta'), [])

    def test_abgelaufene_werden_beim_erzeugen_aufgeraeumt(self):
        self.einladen()
        self.einladen(self.b)
        spaeter = profil.jetzt() + profil.FREUND_EINLADUNG_DAUER + 5000
        with mock.patch.object(profil, 'jetzt', return_value=spaeter):
            self.einladen()
        self.assertEqual(self.anzahl('freund_einladungen'), 1)

    def test_eigenes_token(self):
        t = self.einladen()
        st, j, _ = self.vorschau(t, cookie=self.a)
        self.assertEqual((st, j['fehler']), (400, 'Das ist deine eigene Einladung.'))
        self.assertEqual(self.annehmen(t, cookie=self.a)[0], 400)
        self.assertEqual(self.anzahl('freund_einladungen'), 1)     # bleibt gültig
        self.assertEqual(self.anzahl('freundschaften'), 0)
        self.assertEqual(self.annehmen(t)[0], 200)

    def test_bereits_befreundet_entwertet_das_token(self):
        self.befreunden(self.a, 'anton', self.b, 'berta')
        t = self.einladen()
        st, v, _ = self.vorschau(t)
        self.assertEqual((st, v['bereits_befreundet']), (200, True))
        st, r, _ = self.annehmen(t)
        self.assertEqual((st, r['bereits']), (200, True))
        self.assertEqual(self.anzahl('freund_einladungen'), 0)
        self.assertEqual(self.annehmen(t)[0], 404)
        self.assertEqual(self.anzahl('freundschaften'), 1)

    def test_offene_anfrage_wird_bestaetigt_in_beide_richtungen(self):
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'berta'}, cookie=self.a)[0], 202)   # anton -> berta offen
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'anton'}, cookie=self.c)[0], 202)   # carla -> anton offen
        self.assertEqual(self.annehmen(self.einladen())[0], 200)
        self.assertEqual(self.annehmen(self.einladen(), cookie=self.c)[0], 200)
        self.assertEqual(self.freunde_von('anton'), ['berta', 'carla'])
        self.assertEqual(self.anzahl('freundschaften', "status='offen'"), 0)

    def test_sperre_nach_ablehnen(self):
        """berta lehnt anton ab: anton darf berta 24 h nicht anfragen. Lädt anton sie ein, darf berta selbst annehmen (sie dürfte anton anfragen)."""
        self.assertEqual(self.req('POST', '/api/freunde', {'name': 'berta'}, cookie=self.a)[0], 202)
        self.assertEqual(self.req('POST', '/api/freunde/anton/ablehnen', {}, cookie=self.b)[0], 200)
        self.assertEqual(self.annehmen(self.einladen())[0], 200)
        self.assertEqual(self.freunde_von('berta'), ['anton'])

    def test_beide_richtungen_gesperrt_token_bleibt_antwort_einheitlich(self):
        db = sqlite3.connect(self.db)
        db.execute("INSERT INTO freund_ablehnungen VALUES('anton','berta',?)", (profil.jetzt(),))
        db.execute("INSERT INTO freund_ablehnungen VALUES('berta','anton',?)", (profil.jetzt(),))
        db.commit()
        db.close()
        st, j, _ = self.annehmen(self.einladen())
        self.assertEqual((st, j['fehler']), (404, profil.FREUND_EINLADUNG_UNGUELTIG))
        self.assertEqual(self.freunde_von('berta'), [])
        self.assertEqual(self.anzahl('freund_einladungen'), 1)

    def test_limit_offene_einladungen_aelteste_faellt_weg(self):
        tokens, jetzt = [], profil.jetzt()
        for i in range(profil.FREUND_EINLADUNG_MAX + 2):
            with mock.patch.object(profil, 'jetzt', return_value=jetzt + i * 1000):
                tokens.append(self.einladen())
        self.assertEqual(self.anzahl('freund_einladungen', "konto='anton'"), profil.FREUND_EINLADUNG_MAX)
        self.assertEqual(self.vorschau(tokens[0])[0], 404)
        self.assertEqual(self.vorschau(tokens[1])[0], 404)
        for t in tokens[2:]:
            self.assertEqual(self.vorschau(t)[0], 200)
        t_b = self.einladen(self.b)                                 # Einladungen anderer Konten bleiben unberührt
        self.assertEqual(self.vorschau(t_b, cookie=self.c)[0], 200)
        self.assertEqual(self.vorschau(tokens[-1])[0], 200)

    def test_erzeugen_limit_pro_stunde(self):
        with mock.patch.object(profil, 'FREUND_EINLADUNG_PRO_STUNDE', 3):
            for _ in range(3):
                self.einladen()
            self.assertEqual(self.req('POST', '/api/freund-einladung', {}, cookie=self.a)[0], 429)

    def test_hash_statt_klartext_in_der_db(self):
        t = self.einladen()
        z = self.zeilen('SELECT token_hash, konto FROM freund_einladungen')
        self.assertEqual(z, [(profil.einladung_hash(t), 'anton')])
        self.assertEqual(len(z[0][0]), 64)
        db = sqlite3.connect(self.db)
        try:
            for tabelle, in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
                for zeile in db.execute(f'SELECT * FROM "{tabelle}"'):
                    self.assertNotIn(t, ' '.join(str(x) for x in zeile), tabelle)
        finally:
            db.close()

    def verwalten(self, admin, name, aenderung):
        st, j, _ = self.req('PUT', '/api/verwaltung/konten/' + name, aenderung, cookie=admin)
        self.assertEqual(st, 200, j)

    def test_sicherheitsereignisse_loeschen_offene_einladungen(self):
        """Jeder Weg, der auch Gastfreigaben beendet, löscht die offenen Einladungen des Kontos; andere Konten bleiben unberührt."""
        admin = self.konto('chef', 'admin')
        fremd = self.einladen(self.c)

        def passwort(k, cookie):
            self.assertEqual(self.req('PUT', '/api/ich/passwort', {'alt': 'geheim123', 'neu': 'neues-passwort-2'}, cookie=cookie)[0], 200)

        def logout(k, cookie):
            self.assertEqual(self.req('POST', '/api/logout', {}, cookie=cookie)[0], 200)

        def sitzungen_beenden(k, cookie):
            self.verwalten(admin, k, {'sitzungen_beenden': True})

        def deaktivieren(k, cookie):
            self.verwalten(admin, k, {'aktiv': False})
            self.verwalten(admin, k, {'aktiv': True})   # wieder aktiv: sonst verdeckte `aktiv=1` die Prüfung

        def admin_reset(k, cookie):
            self.verwalten(admin, k, {'passwort_zuruecksetzen': True})

        wege = (passwort, logout, sitzungen_beenden, deaktivieren, admin_reset)
        for i, weg in enumerate(wege):
            with self.subTest(weg=weg.__name__):
                name = f'weg{i}'
                cookie = self.konto(name, anzeige='Weg')
                t1, t2 = self.einladen(cookie), self.einladen(cookie)
                self.assertEqual(self.vorschau(t1)[0], 200)
                weg(name, cookie)
                for t in (t1, t2):
                    st, j, _ = self.annehmen(t)
                    self.assertEqual((st, j['fehler']), (404, profil.FREUND_EINLADUNG_UNGUELTIG))
                self.assertEqual(self.anzahl('freund_einladungen', f"konto='{name}'"), 0)
                self.assertEqual(self.freunde_von('berta'), [])
        self.assertEqual(self.vorschau(fremd)[0], 200)

    def test_skript_sitzungen_beenden_loescht_einladungen(self):
        t = self.einladen()
        with mock.patch.object(api, 'baue_app', return_value=self.app), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(api.main(['sitzungen-beenden', '--name', 'anton']), 0)
        self.assertEqual(self.annehmen(t)[0], 404)

    def test_abmelden_am_geraet_laesst_einladungen_stehen(self):
        t = self.einladen()
        _, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.a)
        _, _, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        self.assertEqual(self.req('POST', '/api/logout', {}, cookie=self.token_aus(sc))[0], 200)
        self.assertEqual(self.vorschau(t)[0], 200)

    def test_zurueckziehen(self):
        t1, t2 = self.einladen(), self.einladen()
        fremd = self.einladen(self.c)
        st, j, _ = self.req('DELETE', '/api/freund-einladung', {}, cookie=self.a)
        self.assertEqual((st, j), (200, {'ok': True, 'anzahl': 2}))
        for t in (t1, t2):
            self.assertEqual(self.vorschau(t)[0], 404)
            self.assertEqual(self.annehmen(t)[0], 404)
        self.assertEqual(self.vorschau(fremd)[0], 200)             # Einladungen anderer Konten bleiben
        self.assertEqual(self.req('DELETE', '/api/freund-einladung', {}, cookie=self.a)[1], {'ok': True, 'anzahl': 0})
        self.assertEqual(self.vorschau(self.einladen())[0], 200)   # neue Einladung danach möglich

    def test_zurueckziehen_nur_mit_login_und_origin(self):
        t = self.einladen()
        _, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.a)
        _, _, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        geraet = self.token_aus(sc)
        for was, cookie, kw, soll in (('ohne Login', None, {}, 401), ('Geräte-Sitzung', geraet, {}, 403),
                                      ('fremde Origin', self.a, {'origin': 'https://boese.example'}, 403)):
            with self.subTest(was):
                st = self.req('DELETE', '/api/freund-einladung', {}, cookie=cookie, **kw)[0]
                self.assertEqual(st, soll)
        self.assertEqual(self.req('GET', '/api/freund-einladung', cookie=self.a)[0], 405)
        self.assertEqual(self.vorschau(t)[0], 200)                 # nichts gelöscht

    def test_zurueckziehen_limit(self):
        with mock.patch.object(profil, 'FREUND_EINLADUNG_PRO_STUNDE', 2):
            self.assertEqual([self.req('DELETE', '/api/freund-einladung', {}, cookie=self.a)[0] for _ in range(3)], [200, 200, 429])

    def test_vorschau_nennt_kontoname_neben_anzeigename(self):
        gleich = self.konto('anton2', anzeige='Anton')            # gleicher Anzeigename, anderes Konto
        vorschau = [self.vorschau(self.einladen(c))[1] for c in (self.a, gleich)]
        self.assertEqual([(v['anzeigename'], v['konto']) for v in vorschau], [('Anton', 'anton'), ('Anton', 'anton2')])

    def test_vorschau_bei_sperre_wie_ungueltig(self):
        db = sqlite3.connect(self.db)
        db.execute("INSERT INTO freund_ablehnungen VALUES('anton','berta',?)", (profil.jetzt(),))
        db.execute("INSERT INTO freund_ablehnungen VALUES('berta','anton',?)", (profil.jetzt(),))
        db.commit()
        db.close()
        t = self.einladen()
        st, j, _ = self.vorschau(t)
        st2, j2, _ = self.vorschau('x' * 32)
        self.assertEqual((st, j), (st2, j2))
        self.assertEqual((st, j['fehler']), (404, profil.FREUND_EINLADUNG_UNGUELTIG))
        self.assertEqual(self.anzahl('freund_einladungen'), 1)     # die Vorschau ändert nichts

    def test_nicht_eingeloggt_401(self):
        t = self.einladen()
        for pfad, body in (('/api/freund-einladung', {}), ('/api/freund-einladung/vorschau', {'token': t}),
                           ('/api/freund-einladung/annehmen', {'token': t})):
            self.assertEqual(self.req('POST', pfad, body)[0], 401, pfad)
        self.assertEqual(self.anzahl('freund_einladungen'), 1)
        self.assertEqual(self.anzahl('freundschaften'), 0)

    def test_gekoppeltes_geraet_darf_nicht(self):
        _, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.b)
        _, _, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        geraet = self.token_aus(sc)
        self.assertEqual(self.req('POST', '/api/freund-einladung', {}, cookie=geraet)[0], 403)
        t = self.einladen()
        self.assertEqual(self.vorschau(t, cookie=geraet)[0], 403)
        self.assertEqual(self.annehmen(t, cookie=geraet)[0], 403)
        self.assertEqual(self.anzahl('freundschaften'), 0)

    def test_methode_und_body(self):
        self.assertEqual(self.req('GET', '/api/freund-einladung', cookie=self.a)[0], 405)
        self.assertEqual(self.req('GET', '/api/freund-einladung/annehmen', cookie=self.a)[0], 405)
        self.assertEqual(self.req('POST', '/api/freund-einladung/annehmen', {'token': 123}, cookie=self.b)[0], 404)
        self.assertEqual(self.req('POST', '/api/freund-einladung/annehmen', ['x'], cookie=self.b)[0], 400)
        t = self.einladen()                                         # Token in der Query zählt nie
        self.assertEqual(self.req('POST', '/api/freund-einladung/annehmen?token=' + t, {}, cookie=self.b)[0], 404)
        self.assertEqual(self.anzahl('freundschaften'), 0)

    def test_limit_je_ip_fuer_vorschau_und_annehmen(self):
        t = self.einladen()
        with mock.patch.object(profil, 'FREUND_EINLADUNG_IP_MAX', 3):
            codes = [self.vorschau(t, kopf={'X-Real-IP': '10.7.7.7'})[0] for _ in range(4)]
        self.assertEqual(codes, [200, 200, 200, 429])

    def test_globales_fehlbudget_nur_fuer_fehlversuche(self):
        with mock.patch.object(profil, 'FREUND_EINLADUNG_FEHL_MAX', 2):
            self.assertEqual(self.vorschau(self.einladen())[0], 200)    # Treffer verbrauchen nichts
            self.assertEqual(self.vorschau(self.einladen())[0], 200)
            codes = [self.annehmen('y' * 32, kopf={'X-Real-IP': f'10.8.{i}.1'})[0] for i in range(4)]
        self.assertEqual(codes, [404, 404, 429, 429])

    def test_inaktiver_einladender(self):
        t = self.einladen()
        db = sqlite3.connect(self.db)
        db.execute("UPDATE konten SET aktiv=0 WHERE name='anton'")
        db.commit()
        db.close()
        self.assertEqual(self.vorschau(t)[0], 404)
        self.assertEqual(self.annehmen(t)[0], 404)


if __name__ == '__main__':
    unittest.main()
