# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests für „Trainingsdaten spenden“ (api/trainingsdaten.py): Einwilligung, Aufnahme, Grenzen, Löschen, Export.

  python3 -m unittest discover -s api
"""
import base64
import http.client
import io
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

try:
    from PIL import Image
except ImportError:  # Runner ohne Pillow: Modul überspringen statt Importfehler
    raise unittest.SkipTest('Pillow (python3-pil) fehlt')

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import darts_api as api  # noqa: E402
import trainingsdaten  # noqa: E402
from test_darts_api import ORIGIN  # noqa: E402
from test_gast import GastBasis  # noqa: E402



def echtes_jpeg(groesse=(64, 48), modus='RGB', **speichern):
    """Echtes JPEG aus einem Farbverlauf (der Server dekodiert jetzt jedes Bild; ein Bytegerüst reicht nicht mehr)."""
    bild = Image.new(modus, groesse)
    bild.putdata([tuple((x * 255 // max(1, groesse[0] - 1), y * 255 // max(1, groesse[1] - 1), (x + y) % 256)[:len(modus)] if modus != 'L'
                        else (x * 255 // max(1, groesse[0] - 1)) for x in range(groesse[0])) for y in range(groesse[1])][0:0] or
                 [(x * 255 // max(1, groesse[0] - 1), y * 255 // max(1, groesse[1] - 1), (x * y) % 256) if modus != 'L'
                  else (x * 255 // max(1, groesse[0] - 1)) for y in range(groesse[1]) for x in range(groesse[0])])
    aus = io.BytesIO()
    bild.save(aus, 'JPEG', **speichern)
    return aus.getvalue()


def aufgefuellt(jpeg, laenge):
    """Hängt Kommentar-Segmente (FF FE) hinter den Anfang, bis das JPEG genau `laenge` Bytes hat; es bleibt ein gültiges Bild."""
    rest, segmente = laenge - len(jpeg), b''
    while rest:
        nutz = min(65533, rest - 4)
        segmente += b'\xff\xfe' + (nutz + 2).to_bytes(2, 'big') + b'.' * nutz
        rest -= nutz + 4
    return jpeg[:2] + segmente + jpeg[2:]


def segmente(jpeg):
    """Marker (zweites Byte) aller Segmente vor den Bilddaten eines JPEG."""
    i, marker = 2, []
    while i < len(jpeg) and jpeg[i] == 0xFF:
        m = jpeg[i + 1]
        marker.append(m)
        if m == 0xDA:
            break
        i += 2 + int.from_bytes(jpeg[i + 2:i + 4], 'big')
    return marker


JPEG = echtes_jpeg()
WURF = {'n': 20, 'm': 3, 'x': 1.5, 'y': -2.0}


def b64(daten):
    return base64.b64encode(daten).decode()


class TdBasis(GastBasis):
    def setUp(self):
        super().setUp()
        self.td_dir = os.path.join(self.tmp.name, 'sub', 'trainingsdaten')
        # Die Konten gelten als eingelebt (älter als TD_NEU_TAGE): das kleinere Kontingent neuer Konten prüft TestKontingent gezielt
        self.altern('wirt', 'lena')
        self.neu_laenge = len(self.app.trainingsdaten.neu_kodieren(JPEG, 0))   # so groß wird JPEG nach dem Neukodieren

    def altern(self, *namen, tage=30):
        db = self.app.db()
        try:
            for n in namen:
                db.execute('UPDATE konten SET erstellt=? WHERE name=?', (int(time.time() * 1000) - tage * 86400000, n))
        finally:
            db.close()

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
            'Content-Type': 'application/json', 'Origin': ORIGIN, 'Cookie': f'darts_sitzung={cookie or self.wirt}', 'X-Real-IP': '203.0.113.99'})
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
        self.assertEqual((len(z), z[0]['id'], z[0]['konto'], z[0]['spieler'], z[0]['bytes']), (1, j['id'], 'wirt', 'wirt', 3 * self.neu_laenge))
        self.assertEqual(json.loads(z[0]['final']), [WURF, WURF])
        d = self.dateien()
        self.assertEqual(len(d), 3)
        self.assertEqual(open(d[0], 'rb').read(), self.app.trainingsdaten.neu_kodieren(JPEG, 0))   # gespeichert ist nur das neu kodierte Bild
        self.assertNotEqual(open(d[0], 'rb').read(), JPEG)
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
        grenze = aufgefuellt(JPEG, trainingsdaten.TD_BILD_MAX)   # gültiges Bild genau an der Grenze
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
        with mock.patch.object(trainingsdaten, 'TD_PLATZ_MAX', 4 * self.neu_laenge):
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
        with mock.patch.object(trainingsdaten, 'TD_TAG_BYTES', 4 * self.neu_laenge):
            self.assertEqual(self.aufnahme()[0], 201)                              # 3 Bilder
            st, j, _ = self.aufnahme(bilder=[b64(JPEG)] * 2)                       # 5 > 4 Bilder
            self.assertEqual(st, 429, j)
            self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 201)            # genau an der Grenze
        self.assertEqual(len(self.dateien()), 4)

    def test_wenig_freier_platz_507(self):
        self.einwilligen(self.wirt)
        frei = 3 * self.neu_laenge + 1000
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


class TestBildPruefung(TdBasis):
    """Befund HOCH 1: Der Server dekodiert und kodiert jedes Bild neu; gespeichert wird nie die Rohdatei."""

    def setUp(self):
        super().setUp()
        self.einwilligen(self.wirt)

    def gespeichert(self):
        return [open(d, 'rb').read() for d in self.dateien()]

    def test_metadaten_verschwinden(self):
        exif = Image.Exif()
        exif[0x010F] = 'Geheimhersteller'
        exif[0x0112] = 6   # Ausrichtung: würde das Bild drehen, wenn der Server sie anwendete
        xmp = b'http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta>geheim-xmp</x:xmpmeta>'
        roh = echtes_jpeg(exif=exif.tobytes(), icc_profile=b'ICC-geheim' * 20, comment=b'geheim-kommentar')
        roh = roh[:2] + b'\xff\xe1' + (len(xmp) + 2).to_bytes(2, 'big') + xmp + roh[2:]
        for spur in (b'Exif', b'Geheimhersteller', b'ICC_PROFILE', b'geheim-kommentar', b'geheim-xmp'):
            self.assertIn(spur, roh, spur)   # die Eingabe trägt die Metadaten wirklich
        self.assertIn(0xE1, segmente(roh))
        self.assertEqual(self.aufnahme(bilder=[b64(roh)])[0], 201)
        aus, = self.gespeichert()
        for spur in (b'Exif', b'Geheimhersteller', b'ICC_PROFILE', b'geheim-kommentar', b'geheim-xmp', b'xmpmeta', b'ns.adobe.com'):
            self.assertNotIn(spur, aus, spur)
        verboten = set(range(0xE1, 0xF0)) | {0xFE}   # APP1 bis APP15 und Kommentar; APP0 (JFIF) ist kein Metadatum
        self.assertEqual(verboten & set(segmente(aus)), set(), segmente(aus))
        bild = Image.open(io.BytesIO(aus))
        self.assertEqual((bild.format, bild.size), ('JPEG', (64, 48)))   # Ausrichtung nicht angewendet: Pixel bleiben, wie sie kamen
        self.assertEqual(bild.getexif().get(0x0112), None)
        self.assertNotIn('icc_profile', bild.info)
        self.assertNotIn('comment', bild.info)

    def test_qualitaet_und_inhalt_bleiben_brauchbar(self):
        roh = echtes_jpeg((320, 240), quality=85)
        self.assertEqual(self.aufnahme(bilder=[b64(roh)])[0], 201)
        aus, = self.gespeichert()
        a, b = Image.open(io.BytesIO(roh)).convert('RGB'), Image.open(io.BytesIO(aus)).convert('RGB')
        self.assertEqual(a.size, b.size)
        abstand = sum(abs(x - y) for p, q in zip(a.getdata(), b.getdata()) for x, y in zip(p, q)) / (3 * a.size[0] * a.size[1])
        self.assertLess(abstand, 3.0, abstand)   # mittlere Abweichung je Farbkanal: unter drei von 255
        self.assertEqual(trainingsdaten.TD_JPEG_QUALITAET, 92)
        self.assertLessEqual(Image.open(io.BytesIO(aus)).quantization[0][0], 3)   # Qualität 92: DC-Wert der Luma-Tabelle 3

    def test_graustufen_und_cmyk_werden_angenommen(self):
        grau = echtes_jpeg((64, 48), modus='L')
        cmyk = io.BytesIO()
        Image.new('CMYK', (64, 48), (10, 20, 30, 40)).save(cmyk, 'JPEG')
        self.assertEqual(self.aufnahme(bilder=[b64(grau), b64(cmyk.getvalue())])[0], 201)
        modi = [Image.open(io.BytesIO(x)).mode for x in self.gespeichert()]
        self.assertEqual(sorted(modi), ['L', 'RGB'])

    def test_entschluesselbare_aber_kaputte_bilder_400_ohne_interna(self):
        gut = echtes_jpeg((320, 240), quality=90)
        mitte = len(gut) // 2
        faelle = {
            'zerstoerte Bilddaten': gut[:mitte] + bytes(b ^ 0xFF for b in gut[mitte:mitte + 400]) + gut[mitte + 400:],
            'nur Rahmen mit Kopf': gut[:200] + b'\xff\xd9',
            'Muell zwischen Rahmen': b'\xff\xd8\xff' + os.urandom(2000) + b'\xff\xd9',
            'PNG mit JPEG-Rahmen': b'\xff\xd8\xff\x89PNG\r\n\x1a\n' + b'\x00' * 200 + b'\xff\xd9',
        }
        for name, roh in faelle.items():
            st, j, _ = self.aufnahme(bilder=[b64(roh)])
            self.assertEqual(st, 400, name)
            self.assertEqual(j, {'fehler': 'bilder[0] ist kein JPEG.'}, name)   # nur die feste Meldung: kein Pillow-Text, kein Pfad
        self.assertEqual((self.zeilen(), self.dateien()), ([], []))
        self.assertEqual(self.zeilen('SELECT bytes FROM td_summe')[0]['bytes'], 0)

    def test_ein_schlechtes_bild_verwirft_die_ganze_aufnahme(self):
        st, j, _ = self.aufnahme(bilder=[b64(JPEG), b64(JPEG), b64(b'\xff\xd8\xff' + b'x' * 50 + b'\xff\xd9')])
        self.assertEqual((st, j['fehler']), (400, 'bilder[2] ist kein JPEG.'))
        self.assertEqual((self.zeilen(), self.dateien()), ([], []))

    def test_dekompressionsbombe_wird_vor_dem_dekodieren_abgelehnt(self):
        # SOF0 sagt 5000 x 5000 Pixel (25 MP, dekodiert 75 MB), der Rest ist ein kleines Bild
        roh = bytearray(JPEG)
        sof = roh.index(b'\xff\xc0')
        roh[sof + 5:sof + 9] = (5000).to_bytes(2, 'big') * 2
        with mock.patch.object(trainingsdaten.Trainingsdaten, 'neu_kodieren', side_effect=AssertionError('darf nicht dekodieren')):
            st, j, _ = self.aufnahme(bilder=[b64(bytes(roh))])
        self.assertEqual(st, 400, j)
        self.assertIn('zu viele Pixel', j['fehler'])
        self.assertEqual((self.zeilen(), self.dateien()), ([], []))

    def test_pixelgrenze_genau(self):
        with mock.patch.object(trainingsdaten, 'TD_PIXEL_MAX', 64 * 48):
            self.assertEqual(self.aufnahme(bilder=[b64(echtes_jpeg((64, 48)))])[0], 201)
            self.assertEqual(self.aufnahme(bilder=[b64(echtes_jpeg((65, 48)))])[0], 400)
            self.assertEqual(self.aufnahme(bilder=[b64(echtes_jpeg((48, 64)))])[0], 201)
        self.assertEqual(trainingsdaten.TD_PIXEL_MAX, 1920 * 1080)
        self.assertGreaterEqual(trainingsdaten.TD_PIXEL_MAX, trainingsdaten_client_pixel())   # die Seite fordert 1280 x 720 an

    def test_zu_kleines_bild_400(self):
        self.assertEqual(self.aufnahme(bilder=[b64(echtes_jpeg((8, 8)))])[0], 400)

    def test_full_hd_bild_wird_angenommen(self):
        self.assertEqual(self.aufnahme(bilder=[b64(echtes_jpeg((1920, 1080), quality=70))])[0], 201)
        self.assertEqual(Image.open(io.BytesIO(self.gespeichert()[0])).size, (1920, 1080))

    def test_png_und_andere_formate_im_jpeg_rahmen_400(self):
        png = io.BytesIO()
        Image.new('RGB', (64, 48)).save(png, 'PNG')
        for roh in (png.getvalue(), b'\xff\xd8\xff' + png.getvalue() + b'\xff\xd9'):
            self.assertEqual(self.aufnahme(bilder=[b64(roh)])[0], 400)

    def test_nur_zwei_dekodierungen_gleichzeitig(self):
        self.assertEqual(trainingsdaten.TD_DEKODIER_PARALLEL, 2)
        lock, stand = threading.Lock(), {'jetzt': 0, 'max': 0}
        echt = trainingsdaten.Trainingsdaten.neu_kodieren

        def messen(selbst, daten, i):
            with lock:
                stand['jetzt'] += 1
                stand['max'] = max(stand['max'], stand['jetzt'])
            time.sleep(0.15)
            try:
                return echt(selbst, daten, i)
            finally:
                with lock:
                    stand['jetzt'] -= 1
        ergebnisse = []
        with mock.patch.object(trainingsdaten.Trainingsdaten, 'neu_kodieren', messen):
            drei = [(self.wirt, 'wirt')] + [(self.konto(n, 'spieler'), n) for n in ('anna', 'bert')]   # ein Platz je Konto: drei Konten
            for cookie, _ in drei[1:]:
                self.einwilligen(cookie)
            ts = [threading.Thread(target=lambda c=c, n=n: ergebnisse.append(self.aufnahme(c, spieler=n, bilder=[b64(JPEG)])[0])) for c, n in drei]
            for t in ts:
                t.start()
            for t in ts:
                t.join()
        self.assertEqual(sorted(ergebnisse), [201, 201, 201])   # der dritte wartet (Wartezeit 2 s) statt abgewiesen zu werden
        self.assertEqual(stand['max'], 2)

    def test_kein_freier_dekodierplatz_429(self):
        plaetze = self.app.trainingsdaten.dekodier_plaetze
        belegt = [plaetze.acquire(blocking=False) for _ in range(trainingsdaten.TD_DEKODIER_PARALLEL)]
        try:
            self.assertEqual(belegt, [True] * trainingsdaten.TD_DEKODIER_PARALLEL)
            with mock.patch.object(trainingsdaten, 'TD_DEKODIER_WARTE', 0.05):
                st, j, _ = self.aufnahme()
            self.assertEqual(st, 429, j)
            self.assertEqual((self.zeilen(), self.dateien()), ([], []))
        finally:
            for _ in belegt:
                plaetze.release()
        self.assertEqual(self.aufnahme()[0], 201)
        # auch nach einem Fehler beim Kodieren wird der Platz zurückgegeben
        for _ in range(trainingsdaten.TD_DEKODIER_PARALLEL + 1):
            self.assertEqual(self.aufnahme(bilder=[b64(b'\xff\xd8\xff' + b'x' * 50 + b'\xff\xd9')])[0], 400)
        self.assertEqual(self.aufnahme()[0], 201)

    def test_ohne_pillow_503(self):
        with mock.patch.object(trainingsdaten, 'Image', None):
            st, j, _ = self.aufnahme()
        self.assertEqual(st, 503, j)
        self.assertEqual((self.zeilen(), self.dateien()), ([], []))

    def test_englische_meldung_ohne_deutschen_rest(self):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        roh = bytearray(JPEG)
        sof = roh.index(b'\xff\xc0')
        roh[sof + 5:sof + 9] = (5000).to_bytes(2, 'big') * 2
        b = {'spiel': 'x01', 'spieler': 'wirt', 'wurf_nr': 1, 'bm': [WURF], 'final': [WURF], 'korrigiert': False, 'bilder': [b64(bytes(roh))]}
        c.request('POST', '/api/trainingsdaten', body=json.dumps(b).encode(), headers={
            'Content-Type': 'application/json', 'Origin': ORIGIN, 'Cookie': f'darts_sitzung={self.wirt}', 'X-Real-IP': '203.0.113.99', 'X-Sprache': 'en'})
        r = c.getresponse()
        antwort = json.loads(r.read())
        c.close()
        self.assertEqual(r.status, 400)
        self.assertIn('too many pixels', antwort['fehler'])


def trainingsdaten_client_pixel():
    """Pixel, die assets/trainingsdaten.js bei der externen Erkennung anfordert (TD_BREITE x TD_HOEHE): kein Raten, die Zahlen stehen in der Datei."""
    quelle = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'trainingsdaten.js'), encoding='utf-8').read()
    m = re.search(r'TD_BREITE = (\d+), TD_HOEHE = (\d+)', quelle)
    return int(m.group(1)) * int(m.group(2))


class TestKontingent(TdBasis):
    """Befund MITTEL 2: kleineres Tageskontingent in den ersten Tagen, Gesamtbelegung als mitgeführter Zähler."""

    def setUp(self):
        super().setUp()
        self.einwilligen(self.wirt)

    def summe(self):
        return self.zeilen('SELECT bytes FROM td_summe')[0]['bytes']

    def test_konstanten(self):
        self.assertEqual((trainingsdaten.TD_NEU_TAGE, trainingsdaten.TD_TAG_BYTES_NEU, trainingsdaten.TD_TAG_BYTES),
                         (7, 50 * 1024 ** 2, 500 * 1024 ** 2))

    def test_neues_konto_hat_das_kleine_kontingent(self):
        self.altern('wirt', tage=0)
        with mock.patch.object(trainingsdaten, 'TD_TAG_BYTES_NEU', 4 * self.neu_laenge):
            self.assertEqual(self.aufnahme()[0], 201)                            # 3 Bilder
            st, j, _ = self.aufnahme(bilder=[b64(JPEG)] * 2)                     # 5 > 4 Bilder
            self.assertEqual((st, j['fehler']), (429, 'Tagesmenge für Trainingsdaten erreicht.'))
            self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 201)          # genau an der Grenze
            self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 429)
        self.assertEqual(len(self.dateien()), 4)

    def test_nach_sieben_tagen_gilt_das_normale_kontingent(self):
        grenze = int(time.time() * 1000) - trainingsdaten.TD_NEU_TAGE * 86400000
        db = self.app.db()
        try:
            for erstellt, neu in ((grenze + 60000, True), (grenze - 60000, False)):
                db.execute("UPDATE konten SET erstellt=? WHERE name='wirt'", (erstellt,))
                self.assertEqual(self.app.trainingsdaten.tages_bytes(db, 'wirt', int(time.time() * 1000)),
                                 trainingsdaten.TD_TAG_BYTES_NEU if neu else trainingsdaten.TD_TAG_BYTES)
        finally:
            db.close()
        with mock.patch.object(trainingsdaten, 'TD_TAG_BYTES_NEU', 2 * self.neu_laenge):
            self.assertEqual(self.aufnahme()[0], 201)   # altes Konto (setUp): 3 Bilder passen trotz kleiner Neu-Grenze

    def test_kontingent_gilt_fuer_den_uploader_auch_bei_gast(self):
        self.verbinden()
        self.einwilligen(self.lena)
        self.altern('wirt', tage=0)
        with mock.patch.object(trainingsdaten, 'TD_TAG_BYTES_NEU', 3 * self.neu_laenge):
            self.assertEqual(self.aufnahme(spieler='lena')[0], 201)
            self.assertEqual(self.aufnahme(spieler='lena')[0], 429)

    def test_summe_wird_mitgefuehrt(self):
        self.verbinden()
        self.einwilligen(self.lena)
        self.assertEqual(self.summe(), 0)
        self.assertEqual(self.aufnahme()[0], 201)
        self.assertEqual(self.summe(), 3 * self.neu_laenge)
        self.assertEqual(self.aufnahme(spieler='lena', bilder=[b64(JPEG)])[0], 201)
        self.assertEqual(self.summe(), 4 * self.neu_laenge)
        self.assertEqual(self.aufnahme(bilder=[b64(b'\xff\xd8\xff' + b'x' * 20 + b'\xff\xd9')])[0], 400)   # abgelehnt: Zähler bleibt
        self.assertEqual(self.summe(), 4 * self.neu_laenge)
        st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.lena)   # lena: Werfer der zweiten Aufnahme
        self.assertEqual((st, j), (200, {'geloescht': 1}))
        self.assertEqual(self.summe(), 3 * self.neu_laenge)
        db = self.app.db()
        try:
            self.app.trainingsdaten.konto_loeschen(db, 'wirt')
        finally:
            db.close()
        self.assertEqual(self.summe(), 0)
        self.assertEqual(self.dateien(), [])

    def test_summe_stimmt_immer_mit_den_zeilen_ueberein(self):
        for i in range(4):
            self.assertEqual(self.aufnahme(bilder=[b64(echtes_jpeg((64 + i * 8, 48)))] * (1 + i % 3))[0], 201)
        self.assertEqual(self.summe(), self.zeilen('SELECT SUM(bytes) AS s FROM td_aufnahmen')[0]['s'])
        self.assertEqual(self.summe(), sum(os.path.getsize(d) for d in self.dateien()))

    def test_start_rechnet_den_zaehler_neu(self):
        self.assertEqual(self.aufnahme()[0], 201)
        db = self.app.db()
        try:
            db.execute('UPDATE td_summe SET bytes=123')   # Abweichung, etwa nach einem Absturz
            self.app.trainingsdaten.migriere(db)
        finally:
            db.close()
        self.assertEqual(self.summe(), 3 * self.neu_laenge)

    def test_alte_datenbank_ohne_zaehler_wird_beim_start_gefuellt(self):
        self.assertEqual(self.aufnahme()[0], 201)
        db = self.app.db()
        try:
            db.execute('DROP TABLE td_summe')
            db.execute('CREATE INDEX IF NOT EXISTS td_aufnahmen_konto_zeit ON td_aufnahmen(konto, zeit)')   # Altbestand
            self.app.trainingsdaten.migriere(db)
            self.assertEqual(db.execute('SELECT bytes FROM td_summe').fetchone()[0], 3 * self.neu_laenge)
            namen = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='index'")}
        finally:
            db.close()
        self.assertNotIn('td_aufnahmen_konto_zeit', namen)
        self.assertIn('td_aufnahmen_konto_zeit_bytes', namen)

    def test_platzgrenze_rechnet_mit_dem_zaehler(self):
        db = self.app.db()
        try:
            db.execute('UPDATE td_summe SET bytes=?', (trainingsdaten.TD_PLATZ_MAX - 2 * self.neu_laenge,))
        finally:
            db.close()
        st, j, _ = self.aufnahme()   # 3 Bilder passen nicht mehr
        self.assertEqual(st, 507, j)
        self.assertEqual(self.aufnahme(bilder=[b64(JPEG)] * 2)[0], 201)   # zwei genau
        self.assertEqual(self.summe(), trainingsdaten.TD_PLATZ_MAX)

    def test_voller_platz_gibt_507_ohne_zu_dekodieren(self):
        # N-C: Gesamtgrenze und freier Plattenplatz prüft schon kontingent_vorab, vor dem Dekodieren
        kodiert = mock.patch.object(trainingsdaten.Trainingsdaten, 'neu_kodieren', side_effect=AssertionError('dekodiert'))
        db = self.app.db()
        try:
            db.execute('UPDATE td_summe SET bytes=?', (trainingsdaten.TD_PLATZ_MAX,))   # Gesamtgrenze erreicht
        finally:
            db.close()
        with kodiert as k:
            st, j, _ = self.aufnahme()
        self.assertEqual((st, j['fehler']), (507, 'Speicher für Trainingsdaten voll, bitte Admin informieren.'))
        self.assertEqual(k.call_count, 0)
        db = self.app.db()
        try:
            db.execute('UPDATE td_summe SET bytes=0')
        finally:
            db.close()
        with kodiert as k, mock.patch.object(trainingsdaten.Trainingsdaten, 'freier_platz', return_value=trainingsdaten.TD_FREI_MIN - 1):
            st, j, _ = self.aufnahme()
        self.assertEqual((st, k.call_count), (507, 0))
        self.assertEqual((self.zeilen(), self.dateien()), ([], []))
        self.assertEqual(self.aufnahme()[0], 201)   # Platz da: weiter wie bisher

    def test_aufnahme_summiert_nie_ueber_alle_aufnahmen(self):
        sql = []
        echt = api.App.db

        def mit_trace(app):
            db = echt(app)
            db.set_trace_callback(sql.append)
            return db
        with mock.patch.object(api.App, 'db', mit_trace):
            self.assertEqual(self.aufnahme()[0], 201)
        summen = [x for x in sql if 'SUM(bytes)' in x]
        self.assertTrue(summen)
        for x in summen:
            self.assertIn('WHERE konto=', x)   # nur je Konto und Zeitfenster, nie über die ganze Tabelle
        self.assertTrue(any('td_summe' in x for x in sql))

    def test_summen_je_konto_laufen_ueber_einen_deckenden_index(self):
        db = self.app.db()
        try:
            for sql in ('SELECT COALESCE(SUM(bytes), 0) FROM td_aufnahmen WHERE konto=? AND zeit>?',
                        'SELECT COUNT(*) FROM td_aufnahmen WHERE konto=? AND zeit>?'):
                plan = ' '.join(r[3] for r in db.execute('EXPLAIN QUERY PLAN ' + sql, ('wirt', 0)))
                self.assertIn('COVERING INDEX td_aufnahmen_konto_zeit_bytes', plan, plan)
        finally:
            db.close()

    def test_sperre_dauert_bei_vielen_aufnahmen_nicht_laenger(self):
        # Viele fremde Aufnahmen in der Tabelle: die Prüfung unter BEGIN IMMEDIATE liest nur den Zähler und den Index des Kontos
        db = self.app.db()
        try:
            db.execute('BEGIN')
            db.executemany('INSERT INTO td_aufnahmen(konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes) VALUES(?,?,?,?,?,?,?,?,?)',
                           [(f'fremd{i % 500}', f'fremd{i % 500}', 1000 + i, 'x01', 1, '[]', '[]', 0, 1000) for i in range(60000)])
            db.execute('UPDATE td_summe SET bytes=bytes+60000000')
            db.execute('COMMIT')
        finally:
            db.close()
        t0 = time.perf_counter()
        self.assertEqual(self.aufnahme()[0], 201)
        self.assertLess(time.perf_counter() - t0, 2.0)


class TestNachpruefung(TdBasis):
    """Sicherheitsprüfung von e2491b1: Kontingent vor dem Dekodieren (M4), ein Dekodierplatz je Konto (M4), Größe nach dem Neukodieren (N2)."""

    def setUp(self):
        super().setUp()
        self.einwilligen(self.wirt)
        self.verbinden()
        self.einwilligen(self.lena)

    def rauschen(self):
        aus = io.BytesIO()
        Image.frombytes('RGB', (320, 240), os.urandom(320 * 240 * 3)).save(aus, 'JPEG', quality=95)
        return aus.getvalue()

    def test_volles_kontingent_gibt_429_ohne_zu_dekodieren(self):
        with mock.patch.object(trainingsdaten, 'TD_TAG_BYTES', 3 * self.neu_laenge):
            self.assertEqual(self.aufnahme()[0], 201)   # füllt das Kontingent genau
            with mock.patch.object(trainingsdaten.Trainingsdaten, 'neu_kodieren', side_effect=AssertionError('dekodiert')) as k:
                st, j, _ = self.aufnahme()
            self.assertEqual((st, j['fehler']), (429, 'Tagesmenge für Trainingsdaten erreicht.'))
            self.assertEqual(k.call_count, 0)
        with mock.patch.object(trainingsdaten, 'TD_TAG_MAX', 1), \
                mock.patch.object(trainingsdaten.Trainingsdaten, 'neu_kodieren', side_effect=AssertionError('dekodiert')):
            self.assertEqual(self.aufnahme()[0], 429)

    def test_verbindliche_pruefung_bleibt_unter_der_sperre(self):
        # knapp unter dem Kontingent: die Vorprüfung lässt durch, die Prüfung mit den neuen Bytes lehnt ab
        with mock.patch.object(trainingsdaten, 'TD_TAG_BYTES', 4 * self.neu_laenge):
            self.assertEqual(self.aufnahme()[0], 201)
            self.assertEqual(self.aufnahme(bilder=[b64(JPEG)] * 2)[0], 429)

    def test_hoechstens_ein_dekodierplatz_je_konto(self):
        self.app.trainingsdaten.dekodierende.add('wirt')
        try:
            st, j, _ = self.aufnahme()
            self.assertEqual(st, 429, j)
            self.assertEqual(self.aufnahme(self.lena, spieler='lena')[0], 201)   # anderes Konto bleibt frei
        finally:
            self.app.trainingsdaten.dekodierende.discard('wirt')
        self.assertEqual(self.aufnahme()[0], 201)

    def test_konto_belegt_nie_beide_plaetze(self):
        stand, lock = {'jetzt': 0, 'max': 0}, threading.Lock()
        echt = trainingsdaten.Trainingsdaten.neu_kodieren

        def messen(selbst, daten, i):
            with lock:
                stand['jetzt'] += 1
                stand['max'] = max(stand['max'], stand['jetzt'])
            time.sleep(0.2)
            try:
                return echt(selbst, daten, i)
            finally:
                with lock:
                    stand['jetzt'] -= 1
        res = []
        with mock.patch.object(trainingsdaten.Trainingsdaten, 'neu_kodieren', messen):
            ts = [threading.Thread(target=lambda: res.append(self.aufnahme()[0])) for _ in range(3)]
            [t.start() for t in ts]
            [t.join() for t in ts]
        self.assertEqual(stand['max'], 1)
        self.assertIn(429, res)
        self.assertIn(201, res)
        self.assertEqual(self.app.trainingsdaten.dekodierende, set())   # auch nach Fehlern frei

    def test_platz_je_konto_wird_nach_fehler_frei(self):
        self.assertEqual(self.aufnahme(bilder=[b64(b'\xff\xd8\xff' + b'x' * 50 + b'\xff\xd9')])[0], 400)
        self.assertEqual(self.app.trainingsdaten.dekodierende, set())

    def test_zu_grosses_ergebnis_senkt_die_qualitaet_oder_gibt_413(self):
        roh = self.rauschen()
        td = self.app.trainingsdaten
        gross = len(td.neu_kodieren(roh, 0))
        with mock.patch.object(trainingsdaten, 'TD_BILD_NEU_MAX', gross - 1):
            klein = td.neu_kodieren(roh, 0)
        self.assertLess(len(klein), gross)
        self.assertLessEqual(len(klein), gross - 1)
        self.assertEqual(Image.open(io.BytesIO(klein)).format, 'JPEG')
        with mock.patch.object(trainingsdaten, 'TD_BILD_NEU_MAX', gross - 1):
            self.assertEqual(self.aufnahme(bilder=[b64(roh)])[0], 201)
        self.assertLessEqual(max(os.path.getsize(d) for d in self.dateien()), gross - 1)
        with mock.patch.object(trainingsdaten, 'TD_BILD_NEU_MAX', 500):
            st, j, _ = self.aufnahme(bilder=[b64(roh)])
        self.assertEqual(st, 413, j)
        self.assertIn('zu groß', j['fehler'])
        self.assertEqual(trainingsdaten.TD_BILD_NEU_MAX, 2 * 1024 * 1024)
        self.assertEqual(len(self.dateien()), 1)   # die abgelehnte Aufnahme hinterließ nichts


class TestFehlschlagZaehler(TdBasis):
    """M-D: Bild-Anfragen, die nach dem Dekodieren mit 400 oder 413 scheitern, zählen je Konto und Stunde; darüber 429 vor dem Dekodieren."""

    def setUp(self):
        super().setUp()
        self.einwilligen(self.wirt)
        gut = JPEG
        mitte = len(gut) // 2
        self.kaputt = gut[:mitte] + bytes(b ^ 0xFF for b in gut[mitte:mitte + 400]) + gut[mitte + 400:]   # Kopf in Ordnung, Dekodieren scheitert

    def test_standard(self):
        self.assertEqual(api.TD_FEHL_MAX, 20)

    def test_nach_dem_limit_429_ohne_zu_dekodieren(self):
        with mock.patch.object(api, 'TD_FEHL_MAX', 3):
            self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 201)   # Erfolg zählt nicht mit
            for _ in range(3):
                st, j, _ = self.aufnahme(bilder=[b64(self.kaputt)])
                self.assertEqual((st, j['fehler']), (400, 'bilder[0] ist kein JPEG.'))
            with mock.patch.object(trainingsdaten.Trainingsdaten, 'neu_kodieren', side_effect=AssertionError('dekodiert')) as k:
                st, j, _ = self.aufnahme(bilder=[b64(JPEG)])   # selbst ein gutes Bild: erst nach der Stunde wieder
            self.assertEqual((st, j['fehler']), (429, 'Zu viele fehlgeschlagene Bilder, bitte später erneut versuchen.'))
            self.assertEqual(k.call_count, 0)
            self.assertEqual(self.aufnahme_kopf()[0], 429)
            self.assertEqual(self.aufnahme_kopf()[1], '3600')

    def test_413_zaehlt_mit_kopffehler_nicht(self):
        with mock.patch.object(api, 'TD_FEHL_MAX', 2):
            for _ in range(5):   # abgelehnt vor dem Dekodieren (Kopf): zählt nicht
                self.assertEqual(self.aufnahme(bilder=[b64(b'\xff\xd8\xff' + b'x' * 50 + b'\xff\xd9')])[0], 400)
            with mock.patch.object(trainingsdaten, 'TD_BILD_NEU_MAX', 500):
                self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 413)
                self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 413)
            self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 429)

    def test_je_konto_und_nach_einer_stunde_wieder_frei(self):
        with mock.patch.object(api, 'TD_FEHL_MAX', 1):
            self.assertEqual(self.aufnahme(bilder=[b64(self.kaputt)])[0], 400)
            self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 429)
            self.einwilligen(self.lena)
            self.assertEqual(self.aufnahme(cookie=self.lena, spieler='lena', bilder=[b64(JPEG)])[0], 201)   # anderes Konto unberührt
            with mock.patch.object(api.time, 'monotonic', return_value=time.monotonic() + 3601):
                self.assertEqual(self.aufnahme(bilder=[b64(JPEG)])[0], 201)


class TestVorDemBody(TdBasis):
    """N-3: Rate-Limit, Fehlschlag-Zähler, Tageskontingent und Platz prüft der Server, bevor er den Body (bis 6 MB) liest."""

    def setUp(self):
        super().setUp()
        self.einwilligen(self.wirt)
        self.gelesen = []
        echt = api.Handler.body_objekt

        def spaeh(h):
            self.gelesen.append(1)
            return echt(h)
        patcher = mock.patch.object(api.Handler, 'body_objekt', spaeh)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_normale_aufnahme_liest_den_body(self):
        self.assertEqual(self.aufnahme()[0], 201)
        self.assertEqual(len(self.gelesen), 1)

    def test_rate_limit(self):
        with mock.patch.object(trainingsdaten, 'TD_PRO_MINUTE', 1):
            self.assertEqual(self.aufnahme()[0], 201)
            self.gelesen.clear()
            self.assertEqual(self.aufnahme()[0], 429)
        self.assertEqual(self.gelesen, [])

    def test_fehlschlag_zaehler(self):
        with mock.patch.object(api, 'TD_FEHL_MAX', 1):
            self.app.limits.erlaubt('tdf:wirt', trainingsdaten.TD_FEHL_FENSTER, 1)   # eine Fehlschlag-Anfrage vermerkt
            self.assertEqual(self.aufnahme()[0], 429)
        self.assertEqual(self.gelesen, [])

    def test_tageskontingent(self):
        self.assertEqual(self.aufnahme()[0], 201)
        self.gelesen.clear()
        with mock.patch.object(trainingsdaten, 'TD_TAG_MAX', 1):
            self.assertEqual(self.aufnahme()[0], 429)
        self.assertEqual(self.gelesen, [])

    def test_platz_voll(self):
        with mock.patch.object(trainingsdaten, 'TD_PLATZ_MAX', 0):
            self.assertEqual(self.aufnahme()[0], 507)
        self.assertEqual(self.gelesen, [])

    def test_ungueltiger_body_bei_vollem_limit_gibt_das_limit_statt_400(self):
        with mock.patch.object(trainingsdaten, 'TD_TAG_MAX', 0):
            st, j, _ = self.aufnahme(spiel='ungültig!')
        self.assertEqual(st, 429)   # sonst wäre es 400 (Feld spiel ungültig), der Body wäre gelesen worden
        self.assertEqual(self.gelesen, [])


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
            self.assertEqual(open(os.path.join(ziel, zeilen[0]['bilder'][0]), 'rb').read(), self.app.trainingsdaten.neu_kodieren(JPEG, 0))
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
