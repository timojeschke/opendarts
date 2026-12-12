# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests für „Trainingsdaten spenden“ (api/trainingsdaten.py): Einwilligung, Aufnahme, Grenzen, Löschen, Export.

  python3 -m unittest discover -s api
"""
import base64
import http.client
import io
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import darts_api as api  # noqa: E402
import trainingsdaten  # noqa: E402
from test_darts_api import ORIGIN  # noqa: E402
from test_gast import GastBasis  # noqa: E402

JPEG = b'\xff\xd8\xff' + b'x' * 100 + b'\xff\xd9'   # Bytefolge mit JPEG-Rahmen, kein echtes Bild
WURF = {'n': 20, 'm': 3, 'x': 1.5, 'y': -2.0}


def b64(daten):
    return base64.b64encode(daten).decode()


class TdBasis(GastBasis):
    def setUp(self):
        super().setUp()
        self.td_dir = os.path.join(self.tmp.name, 'sub', 'trainingsdaten')

    def einwilligen(self, cookie, an=True, fassung=trainingsdaten.TD_FASSUNG):
        return self.req('PUT', '/api/ich/trainingsdaten', {'an': an, 'fassung': fassung}, cookie=cookie)

    def aufnahme(self, cookie=None, **felder):
        b = {'spiel': 'x01', 'spieler': 'wirt', 'wurf_nr': 2, 'bm': [WURF], 'final': [WURF, WURF], 'korrigiert': False,
             'bilder': [b64(JPEG)] * 3}
        b.update(felder)
        return self.req('POST', '/api/trainingsdaten', b, cookie=cookie or self.wirt)

    def aufnahme_kopf(self, cookie=None):
        """Wie aufnahme(), gibt aber (Status, Retry-After) zurück."""
        b = {'spiel': 'x01', 'spieler': 'wirt', 'wurf_nr': 2, 'bm': [WURF], 'final': [WURF], 'korrigiert': False, 'bilder': [b64(JPEG)]}
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('POST', '/api/trainingsdaten', body=json.dumps(b).encode(), headers={
            'Content-Type': 'application/json', 'Origin': ORIGIN, 'Cookie': f'darts_sitzung={cookie or self.wirt}', 'X-Real-IP': '10.9.9.9'})
        r = c.getresponse()
        r.read()
        c.close()
        return r.status, r.getheader('Retry-After')

    def dateien(self):
        liste = []
        for wurzel, _, namen in os.walk(self.td_dir):
            liste += [os.path.join(wurzel, n) for n in namen]
        return sorted(liste)

    def zeilen(self, sql='SELECT * FROM td_aufnahmen'):
        db = sqlite3.connect(self.db)
        db.row_factory = sqlite3.Row
        try:
            return db.execute(sql).fetchall()
        finally:
            db.close()


class TestEinwilligung(TdBasis):
    def test_an_aus(self):
        st, j, _ = self.req('GET', '/api/ich/trainingsdaten', cookie=self.wirt)
        self.assertEqual((st, j), (200, {'an': False, 'seit': None, 'fassung': None, 'anzahl': 0}))
        st, j, _ = self.einwilligen(self.wirt)
        self.assertEqual((st, j['an'], j['fassung']), (200, True, trainingsdaten.TD_FASSUNG))
        self.assertIsInstance(j['seit'], int)
        st, j, _ = self.einwilligen(self.wirt, an=False, fassung=0)
        self.assertEqual((st, j['an'], j['seit']), (200, False, None))

    def test_falsche_fassung_409(self):
        st, j, _ = self.einwilligen(self.wirt, fassung=trainingsdaten.TD_FASSUNG + 1)
        self.assertEqual(st, 409, j)
        self.assertFalse(self.req('GET', '/api/ich/trainingsdaten', cookie=self.wirt)[1]['an'])
        self.assertEqual(self.req('PUT', '/api/ich/trainingsdaten', {'an': True}, cookie=self.wirt)[0], 400)
        self.assertEqual(self.req('PUT', '/api/ich/trainingsdaten', {'an': 'ja', 'fassung': 1}, cookie=self.wirt)[0], 400)

    def test_nur_mit_anmeldung_und_methode(self):
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten')[0], 401)
        self.assertEqual(self.req('POST', '/api/ich/trainingsdaten', {}, cookie=self.wirt)[0], 405)
        self.assertEqual(self.req('GET', '/api/trainingsdaten', cookie=self.wirt)[0], 405)

    def test_geraetesitzung_darf_nicht_einwilligen(self):
        st, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.wirt)
        self.assertEqual(st, 200, j)
        st, j, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        self.assertEqual(st, 200, j)
        geraet = self.token_aus(sc)
        self.assertEqual(self.einwilligen(geraet)[0], 403)

    def test_alte_fassung_gilt_nicht(self):
        self.einwilligen(self.wirt)
        db = sqlite3.connect(self.db)
        db.execute('UPDATE td_einwilligung SET fassung=0')
        db.commit()
        db.close()
        self.assertFalse(self.req('GET', '/api/ich/trainingsdaten', cookie=self.wirt)[1]['an'])
        self.assertEqual(self.aufnahme()[0], 403)


class TestAufnahme(TdBasis):
    def test_ohne_einwilligung_403(self):
        st, j, _ = self.aufnahme()
        self.assertEqual(st, 403, j)
        self.assertEqual(self.dateien(), [])

    def test_eigene_aufnahme_201(self):
        self.einwilligen(self.wirt)
        st, j, _ = self.aufnahme()
        self.assertEqual(st, 201, j)
        z = self.zeilen()
        self.assertEqual((len(z), z[0]['id'], z[0]['konto'], z[0]['spieler'], z[0]['bytes']), (1, j['id'], 'wirt', 'wirt', 3 * len(JPEG)))
        self.assertEqual(json.loads(z[0]['final']), [WURF, WURF])
        d = self.dateien()
        self.assertEqual(len(d), 3)
        self.assertEqual(open(d[0], 'rb').read(), JPEG)
        self.assertEqual(os.stat(d[0]).st_mode & 0o777, 0o640)
        self.assertEqual(os.stat(os.path.dirname(d[0])).st_mode & 0o777, 0o750)
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=self.wirt)[1]['anzahl'], 1)

    def test_ein_bild_genuegt_null_und_vier_nicht(self):
        self.einwilligen(self.wirt)
        self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 201)
        self.assertEqual(self.aufnahme(bilder=[])[0], 400)
        self.assertEqual(self.aufnahme(bilder=[b64(JPEG)] * 4)[0], 400)

    def test_gast_ohne_einwilligung_des_gastes_403(self):
        self.verbinden()
        self.einwilligen(self.wirt)
        st, j, _ = self.aufnahme(spieler='lena')
        self.assertEqual(st, 403, j)

    def test_gast_ohne_freigabe_403(self):
        self.einwilligen(self.wirt)
        self.einwilligen(self.lena)
        self.assertEqual(self.aufnahme(spieler='lena')[0], 403)

    def test_gast_mit_freigabe_und_einwilligung_201(self):
        self.verbinden()
        self.einwilligen(self.wirt)
        self.einwilligen(self.lena)
        st, j, _ = self.aufnahme(spieler='lena')
        self.assertEqual(st, 201, j)
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=self.lena)[1]['anzahl'], 1)
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=self.wirt)[1]['anzahl'], 0)

    def test_kein_jpeg_400(self):
        self.einwilligen(self.wirt)
        for roh in (b'\x89PNG' + b'x' * 100, b'\xff\xd8\xff' + b'x' * 100, b'x' * 100 + b'\xff\xd9', b''):
            st, j, _ = self.aufnahme(bilder=[b64(roh)])
            self.assertEqual(st, 400, (roh[:4], j))
        self.assertEqual(self.aufnahme(bilder=['kein base64!'])[0], 400)
        self.assertEqual(self.aufnahme(bilder=[123])[0], 400)
        self.assertEqual(self.dateien(), [])

    def test_bild_zu_gross_400_body_zu_gross_413(self):
        self.einwilligen(self.wirt)
        gross = b'\xff\xd8\xff' + b'x' * trainingsdaten.TD_BILD_MAX + b'\xff\xd9'
        self.assertEqual(self.aufnahme(bilder=[b64(gross)])[0], 400)
        grenze = b'\xff\xd8\xff' + b'x' * (trainingsdaten.TD_BILD_MAX - 5) + b'\xff\xd9'
        self.assertEqual(len(grenze), trainingsdaten.TD_BILD_MAX)
        self.assertEqual(self.aufnahme(bilder=[b64(grenze)] * 3)[0], 201)   # drei Bilder an der Grenze passen in TD_MAX_BODY
        # Zu großer Body: nur der Kopf mit der Länge genügt, der Server liest ihn nicht (das Senden von 6 MB bräche mit EPIPE ab)
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.putrequest('POST', '/api/trainingsdaten')
        for k, v in (('Content-Type', 'application/json'), ('Origin', ORIGIN), ('Cookie', f'darts_sitzung={self.wirt}'),
                     ('Content-Length', str(trainingsdaten.TD_MAX_BODY + 1))):
            c.putheader(k, v)
        c.endheaders()
        self.assertEqual(c.getresponse().status, 413)
        c.close()

    def test_wuerfe_und_felder_pruefen(self):
        self.einwilligen(self.wirt)
        schlecht = [
            {'spiel': 'X01'}, {'spiel': 'x' * 21}, {'spiel': 5}, {'spieler': None}, {'wurf_nr': 0}, {'wurf_nr': 4}, {'wurf_nr': True},
            {'korrigiert': 'ja'}, {'bm': [WURF] * 4}, {'bm': 'x'}, {'final': [{'n': 21, 'm': 1, 'x': None, 'y': None}]},
            {'final': [{'n': 25, 'm': 3, 'x': None, 'y': None}]}, {'final': [{'n': 5, 'm': 0, 'x': None, 'y': None}]},
            {'final': [{'n': 5, 'm': 1, 'x': 999, 'y': None}]}, {'final': [5]},
        ]
        for s in schlecht:
            st, j, _ = self.aufnahme(**s)
            self.assertEqual(st, 400, (s, j))
        ok = self.aufnahme(bm=[], final=[{'n': 0, 'm': 0, 'x': None, 'y': None}], korrigiert=1)
        self.assertEqual(ok[0], 201, ok[1])

    def test_tagesgrenze_429(self):
        self.einwilligen(self.wirt)
        with mock.patch.object(trainingsdaten, 'TD_TAG_MAX', 2):
            self.assertEqual(self.aufnahme()[0], 201)
            self.assertEqual(self.aufnahme()[0], 201)
            st, j, _ = self.aufnahme()
            self.assertEqual(st, 429, j)
        self.assertEqual(len(self.zeilen()), 2)
        self.assertEqual(len(self.dateien()), 6)

    def test_platzgrenze_507(self):
        self.einwilligen(self.wirt)
        with mock.patch.object(trainingsdaten, 'TD_PLATZ_MAX', 4 * len(JPEG)):
            self.assertEqual(self.aufnahme(bilder=[b64(JPEG)] * 3)[0], 201)
            st, j, _ = self.aufnahme(bilder=[b64(JPEG)] * 2)
            self.assertEqual(st, 507, j)
        self.assertEqual(len(self.dateien()), 3)

    def test_ohne_einwilligung_403_ohne_body_zu_lesen(self):
        # Nur der Kopf mit großer Länge, kein Body: wer vor der Einwilligung liest, wartet hier bis zum Timeout
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        c.putrequest('POST', '/api/trainingsdaten')
        for k, v in (('Content-Type', 'application/json'), ('Origin', ORIGIN), ('Cookie', f'darts_sitzung={self.wirt}'),
                     ('Content-Length', str(trainingsdaten.TD_MAX_BODY))):
            c.putheader(k, v)
        c.endheaders()
        self.assertEqual(c.getresponse().status, 403)
        c.close()

    def test_gleichzeitige_uploads_503(self):
        self.einwilligen(self.wirt)
        plaetze = self.app.trainingsdaten.plaetze
        belegt = [plaetze.acquire(blocking=False) for _ in range(trainingsdaten.TD_GLEICHZEITIG)]
        try:
            self.assertEqual(belegt, [True] * trainingsdaten.TD_GLEICHZEITIG)
            st, retry = self.aufnahme_kopf()
            self.assertEqual(st, 503)
            self.assertTrue(retry)
        finally:
            for _ in belegt:
                plaetze.release()
        self.assertEqual(self.aufnahme()[0], 201)   # Platz wieder frei
        for _ in range(trainingsdaten.TD_GLEICHZEITIG + 1):   # auch nach Fehlern geben Anfragen den Platz zurück
            self.assertEqual(self.aufnahme(wurf_nr=9)[0], 400)
        self.assertEqual(self.aufnahme()[0], 201)

    def test_rate_limit_je_konto_429(self):
        self.einwilligen(self.wirt)
        self.einwilligen(self.lena)
        with mock.patch.object(trainingsdaten, 'TD_PRO_MINUTE', 2):
            self.assertEqual(self.aufnahme()[0], 201)
            self.assertEqual(self.aufnahme()[0], 201)
            st, retry = self.aufnahme_kopf()
            self.assertEqual(st, 429)
            self.assertTrue(retry)
            self.assertEqual(self.aufnahme(self.lena, spieler='lena')[0], 201)   # anderes Konto bleibt frei

    def test_tagesbytes_429(self):
        self.einwilligen(self.wirt)
        with mock.patch.object(trainingsdaten, 'TD_TAG_BYTES', 4 * len(JPEG)):
            self.assertEqual(self.aufnahme()[0], 201)                              # 3 Bilder
            st, j, _ = self.aufnahme(bilder=[b64(JPEG)] * 2)                       # 5 > 4 Bilder
            self.assertEqual(st, 429, j)
            self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 201)            # genau an der Grenze
        self.assertEqual(len(self.dateien()), 4)

    def test_wenig_freier_platz_507(self):
        self.einwilligen(self.wirt)
        frei = 3 * len(JPEG) + 1000
        with mock.patch.object(trainingsdaten, 'TD_FREI_MIN', 1000), \
                mock.patch.object(trainingsdaten.shutil, 'disk_usage', return_value=shutil._ntuple_diskusage(10 ** 9, 10 ** 9 - frei, frei)):
            self.assertEqual(self.aufnahme()[0], 201)                              # es bleiben genau TD_FREI_MIN
        with mock.patch.object(trainingsdaten, 'TD_FREI_MIN', 1000), \
                mock.patch.object(trainingsdaten.shutil, 'disk_usage', return_value=shutil._ntuple_diskusage(10 ** 9, 10 ** 9 - frei, frei - 1)):
            st, j, _ = self.aufnahme()
            self.assertEqual(st, 507, j)
        self.assertEqual(len(self.zeilen()), 1)
        self.assertEqual(len(self.dateien()), 3)

    def test_andere_route_lehnt_ueber_max_body_ab(self):
        gross = b'{"x":"' + b'A' * (api.MAX_BODY + 10) + b'"}'
        self.assertEqual(self.req('POST', '/api/spiele', roh=gross, cookie=self.wirt)[0], 413)
        self.assertEqual(self.req('PUT', '/api/ich/trainingsdaten', roh=gross, cookie=self.wirt)[0], 413)

    def test_eigener_ordner_ueber_umgebung(self):
        with tempfile.TemporaryDirectory() as fremd, mock.patch.dict(os.environ, {'DARTS_TD_DIR': fremd}):
            self.einwilligen(self.wirt)
            self.assertEqual(self.aufnahme()[0], 201)
            self.assertEqual(len(os.listdir(os.path.join(fremd, os.listdir(fremd)[0]))), 3)
        self.assertEqual(self.dateien(), [])


class TestLoeschenUndExport(TdBasis):
    def vorbereiten(self):
        self.verbinden()
        self.einwilligen(self.wirt)
        self.einwilligen(self.lena)
        self.assertEqual(self.aufnahme()[0], 201)                    # Werfer wirt
        self.assertEqual(self.aufnahme(spieler='lena')[0], 201)      # Werfer lena, Uploader wirt
        self.assertEqual(self.aufnahme(cookie=self.lena, spieler='lena')[0], 201)
        self.assertEqual(len(self.dateien()), 9)

    def test_delete_loescht_spieler_und_uploader(self):
        self.vorbereiten()
        st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.lena)
        self.assertEqual((st, j), (200, {'geloescht': 2}))   # zwei als Werfer; die als Uploader gehört wirt als Werfer nicht dazu
        self.assertEqual(len(self.dateien()), 3 * len(self.zeilen()))
        st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.wirt)
        self.assertEqual((st, j), (200, {'geloescht': 1}))
        self.assertEqual((self.zeilen(), self.dateien()), ([], []))
        self.assertTrue(self.req('GET', '/api/ich/trainingsdaten', cookie=self.wirt)[1]['an'])   # Einwilligung bleibt

    def test_delete_entfernt_dateien_erst_nach_commit(self):
        self.vorbereiten()
        gesehen = []
        echt = trainingsdaten.Trainingsdaten.dateien_entfernen

        def pruefen(selbst, zeilen):
            gesehen.append(len(self.zeilen('SELECT * FROM td_aufnahmen')))   # zweite Verbindung: sieht nur Festgeschriebenes
            return echt(selbst, zeilen)
        with mock.patch.object(trainingsdaten.Trainingsdaten, 'dateien_entfernen', pruefen):
            st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.wirt)
        self.assertEqual((st, j), (200, {'geloescht': 2}))   # Aufnahmen mit wirt als Werfer oder Uploader
        self.assertEqual(gesehen, [1])   # nur die Aufnahme von lena ist übrig: das Löschen war festgeschrieben, als die Dateien fielen
        self.assertEqual(len(self.dateien()), 3)   # Bilder der übrigen Aufnahme

    def test_kontoloeschung_entfernt_dateien(self):
        self.vorbereiten()
        db = self.app.db()
        try:
            self.app.trainingsdaten.konto_loeschen(db, 'wirt')
        finally:
            db.close()
        self.assertEqual([z['spieler'] for z in self.zeilen()], ['lena'])   # nur die Aufnahme, an der wirt nicht beteiligt war
        self.assertEqual(len(self.dateien()), 3)
        self.assertEqual(self.zeilen('SELECT * FROM td_einwilligung')[0]['konto'], 'lena')

    def test_einwilligung_faellt_mit_dem_konto_weg(self):
        self.einwilligen(self.wirt)
        db = self.app.db()
        try:
            db.execute("DELETE FROM konten WHERE name='wirt'")
        finally:
            db.close()
        self.assertEqual(self.zeilen('SELECT * FROM td_einwilligung'), [])

    def test_export_ohne_namen(self):
        self.vorbereiten()
        with tempfile.TemporaryDirectory() as ziel:
            db = self.app.db()
            try:
                self.assertEqual(self.app.trainingsdaten.exportiere(db, ziel), 3)
            finally:
                db.close()
            roh = open(os.path.join(ziel, 'labels.jsonl'), encoding='utf-8').read()
            for name in ('wirt', 'lena', 'Wirt', 'Lena'):
                self.assertNotIn(name, roh)
            zeilen = [json.loads(z) for z in roh.splitlines()]
            self.assertEqual([z['spieler'] for z in zeilen], [1, 2, 2])   # fortlaufende Nummer je Spieler
            self.assertEqual(set(zeilen[0]), {'id', 'zeit', 'spieler', 'wurf_nr', 'bm', 'final', 'korrigiert', 'bilder'})   # kein spiel
            self.assertRegex(zeilen[0]['zeit'], r'\d{4}-\d{2}-\d{2}')   # nur der Tag
            self.assertEqual(os.stat(os.path.join(ziel, 'labels.jsonl')).st_mode & 0o777, 0o640)
            self.assertEqual(os.stat(os.path.join(ziel, zeilen[0]['bilder'][0])).st_mode & 0o777, 0o640)
            self.assertEqual(len(zeilen[0]['bilder']), 3)
            self.assertEqual(open(os.path.join(ziel, zeilen[0]['bilder'][0]), 'rb').read(), JPEG)
            self.assertEqual(len(os.listdir(os.path.join(ziel, 'bilder'))), 9)

    def test_widerruf_ohne_loeschen_nimmt_spieler_aus_dem_export(self):
        # Sicherheitsprüfung: Profiltext verspricht Widerruf jederzeit; widerrufene Spieler dürfen nicht ins Training.
        self.vorbereiten()
        self.einwilligen(self.lena, an=False)
        with tempfile.TemporaryDirectory() as ziel:
            db = self.app.db()
            try:
                self.assertEqual(self.app.trainingsdaten.exportiere(db, ziel), 1)
            finally:
                db.close()
            self.assertEqual(len(os.listdir(os.path.join(ziel, 'bilder'))), 3)
        self.assertEqual(len(self.dateien()), 9)   # Widerruf allein löscht nichts

    def test_export_befehl(self):
        self.vorbereiten()
        with tempfile.TemporaryDirectory() as ziel, mock.patch.dict(os.environ, {'DARTS_DB': self.db}), \
                mock.patch('sys.stdout', new_callable=io.StringIO) as aus:
            self.assertEqual(api.main(['trainingsdaten-export', ziel]), 0)
            self.assertIn('3 Aufnahme(n)', aus.getvalue())
            self.assertTrue(os.path.isfile(os.path.join(ziel, 'labels.jsonl')))


if __name__ == '__main__':
    unittest.main()
