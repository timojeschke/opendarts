# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for "donate training data" (api/trainingsdaten.py): consent, recording, limits, deletion, export.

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
except ImportError:  # Runner without Pillow: skip the module instead of an import error
    raise unittest.SkipTest('Pillow (python3-pil) fehlt')

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import darts_api as api  # noqa: E402
import trainingsdaten  # noqa: E402
from test_darts_api import ORIGIN  # noqa: E402
from test_gast import GuestBase  # noqa: E402



def real_jpeg(size=(64, 48), mode='RGB', **save_options):
    """Real JPEG from a colour gradient (the server now decodes every image; a byte skeleton is no longer enough)."""
    image = Image.new(mode, size)
    image.putdata([tuple((x * 255 // max(1, size[0] - 1), y * 255 // max(1, size[1] - 1), (x + y) % 256)[:len(mode)] if mode != 'L'
                        else (x * 255 // max(1, size[0] - 1)) for x in range(size[0])) for y in range(size[1])][0:0] or
                 [(x * 255 // max(1, size[0] - 1), y * 255 // max(1, size[1] - 1), (x * y) % 256) if mode != 'L'
                  else (x * 255 // max(1, size[0] - 1)) for y in range(size[1]) for x in range(size[0])])
    buf = io.BytesIO()
    image.save(buf, 'JPEG', **save_options)
    return buf.getvalue()


def padded(jpeg, length):
    """Appends comment segments (FF FE) after the start until the JPEG has exactly `length` bytes; it stays a valid image."""
    remaining, segments = length - len(jpeg), b''
    while remaining:
        payload = min(65533, remaining - 4)
        segments += b'\xff\xfe' + (payload + 2).to_bytes(2, 'big') + b'.' * payload
        remaining -= payload + 4
    return jpeg[:2] + segments + jpeg[2:]


def segments(jpeg):
    """Marker (second byte) of all segments before the image data of a JPEG."""
    i, marker = 2, []
    while i < len(jpeg) and jpeg[i] == 0xFF:
        m = jpeg[i + 1]
        marker.append(m)
        if m == 0xDA:
            break
        i += 2 + int.from_bytes(jpeg[i + 2:i + 4], 'big')
    return marker


JPEG = real_jpeg()
THROW = {'n': 20, 'm': 3, 'x': 1.5, 'y': -2.0}


def b64(data):
    return base64.b64encode(data).decode()


class TdBase(GuestBase):
    def setUp(self):
        super().setUp()
        self.td_dir = os.path.join(self.tmp.name, 'sub', 'trainingsdaten')
        # The accounts count as established (older than TD_NEW_DAYS): TestQuota checks the smaller quota of new accounts specifically
        self.age_accounts('wirt', 'lena')
        self.reencoded_length = len(self.app.trainingsdaten.reencode(JPEG, 0))   # this is how large the JPEG gets after re-encoding

    def age_accounts(self, *names, days=30):
        db = self.app.db()
        try:
            for n in names:
                db.execute('UPDATE konten SET erstellt=? WHERE name=?', (int(time.time() * 1000) - days * 86400000, n))
        finally:
            db.close()

    def consent(self, cookie, enabled=True, version=trainingsdaten.TD_VERSION):
        account = self.req('GET', '/api/ich', cookie=cookie)[1].get('konto')   # a Yes names the account it is given for
        body = {'an': enabled, 'fassung': version, **({'age_confirmed': True, 'fuer_konto': account} if enabled else {})}
        return self.req('PUT', '/api/ich/trainingsdaten', body, cookie=cookie)

    def agreed_to_version_1(self, *accounts):
        db = sqlite3.connect(self.db)
        db.executemany('INSERT OR REPLACE INTO td_einwilligung(konto, seit, fassung) VALUES(?, 1, 1)', [(a,) for a in accounts])
        db.commit()
        db.close()

    def record(self, cookie=None, **fields):
        b = {'spiel': 'x01', 'spieler': 'wirt', 'wurf_nr': 2, 'bm': [THROW], 'final': [THROW, THROW], 'korrigiert': False,
             'bilder': [b64(JPEG)] * 3}
        b.update(fields)
        return self.req('POST', '/api/trainingsdaten', b, cookie=cookie or self.host)

    def record_headers(self, cookie=None):
        """Like record(), but returns (status, Retry-After)."""
        b = {'spiel': 'x01', 'spieler': 'wirt', 'wurf_nr': 2, 'bm': [THROW], 'final': [THROW], 'korrigiert': False, 'bilder': [b64(JPEG)]}
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('POST', '/api/trainingsdaten', body=json.dumps(b).encode(), headers={
            'Content-Type': 'application/json', 'Origin': ORIGIN, 'Cookie': f'darts_sitzung={cookie or self.host}', 'X-Real-IP': '203.0.113.99'})
        r = c.getresponse()
        r.read()
        c.close()
        return r.status, r.getheader('Retry-After')

    def start_service(self, *arguments):
        """A service start without serving; returns what it wrote to the log."""
        with mock.patch.dict(os.environ, {'DARTS_DB': self.db, 'DARTS_API_PORT': '0'}), \
                mock.patch.object(api, 'purge_loop'), mock.patch('sys.stderr', new_callable=io.StringIO) as log, \
                mock.patch.object(api.ThreadingHTTPServer, 'serve_forever', lambda this: this.server_close()):
            self.assertEqual(api.main(list(arguments)), 0)
        return log.getvalue()

    def files(self):
        items = []
        for root, _, names in os.walk(self.td_dir):
            items += [os.path.join(root, n) for n in names]
        return sorted(items)

    def rows(self, sql='SELECT * FROM td_aufnahmen'):
        db = sqlite3.connect(self.db)
        db.row_factory = sqlite3.Row
        try:
            return db.execute(sql).fetchall()
        finally:
            db.close()


class TestConsent(TdBase):
    def test_on_off(self):
        st, j, _ = self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)
        self.assertEqual((st, j), (200, {'an': False, 'seit': None, 'fassung': None, 'anzahl': 0}))
        st, j, _ = self.consent(self.host)
        self.assertEqual((st, j['an'], j['fassung']), (200, True, trainingsdaten.TD_VERSION))
        self.assertIsInstance(j['seit'], int)
        st, j, _ = self.consent(self.host, enabled=False, version=0)
        self.assertEqual((st, j['an'], j['seit']), (200, False, None))

    def test_yes_needs_the_confirmed_age_as_boolean_true(self):
        for given in ({}, {'age_confirmed': False}, {'age_confirmed': None}, {'age_confirmed': 1}, {'age_confirmed': 'true'}):
            with self.subTest(given=given):
                body = {'an': True, 'fassung': 2, **given}
                st, j, _ = self.req('PUT', '/api/ich/trainingsdaten', body, cookie=self.host)
                self.assertEqual(st, 400, j)
                self.assertIn('16 Jahre', j['fehler'])
                self.assertFalse(self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)[1]['an'])

    def test_outdated_version_wins_over_the_missing_age(self):
        st, j, _ = self.req('PUT', '/api/ich/trainingsdaten', {'an': True, 'fassung': 1}, cookie=self.host)
        self.assertEqual(st, 409, j)

    def test_wrong_version_409(self):
        st, j, _ = self.consent(self.host, version=trainingsdaten.TD_VERSION + 1)
        self.assertEqual(st, 409, j)
        self.assertFalse(self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)[1]['an'])
        self.assertEqual(self.req('PUT', '/api/ich/trainingsdaten', {'an': True}, cookie=self.host)[0], 400)
        self.assertEqual(self.req('PUT', '/api/ich/trainingsdaten', {'an': 'ja', 'fassung': 1}, cookie=self.host)[0], 400)

    def test_only_with_login_and_method(self):
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten')[0], 401)
        self.assertEqual(self.req('POST', '/api/ich/trainingsdaten', {}, cookie=self.host)[0], 405)
        self.assertEqual(self.req('GET', '/api/trainingsdaten', cookie=self.host)[0], 405)

    def test_device_session_must_not_consent(self):
        st, j, _ = self.req('POST', '/api/ich/koppelcode', {}, cookie=self.host)
        self.assertEqual(st, 200, j)
        st, j, sc = self.req('POST', '/api/koppeln', {'code': j['code']})
        self.assertEqual(st, 200, j)
        device = self.token_aus(sc)
        self.assertEqual(self.consent(device)[0], 403)

    def test_old_version_does_not_apply(self):
        self.consent(self.host)
        db = sqlite3.connect(self.db)
        db.execute('UPDATE td_einwilligung SET fassung=1')
        db.commit()
        db.close()
        self.assertFalse(self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)[1]['an'])
        self.assertEqual(self.record()[0], 403)


class TestRecording(TdBase):
    def test_consent_of_the_uploader_to_version_1_does_not_count(self):
        self.agreed_to_version_1('wirt')
        self.assertEqual(self.record()[0], 403)
        self.assertEqual(self.files(), [])

    def test_consent_of_the_guest_to_version_1_does_not_count(self):
        self.connect_guest()
        self.consent(self.host)
        self.agreed_to_version_1('lena')
        self.assertEqual(self.record(spieler='lena')[0], 403)
        self.assertEqual(self.files(), [])

    def test_without_consent_403(self):
        st, j, _ = self.record()
        self.assertEqual(st, 403, j)
        self.assertEqual(self.files(), [])

    def test_own_recording_201(self):
        self.consent(self.host)
        st, j, _ = self.record()
        self.assertEqual(st, 201, j)
        z = self.rows()
        self.assertEqual((len(z), z[0]['id'], z[0]['konto'], z[0]['spieler'], z[0]['bytes']), (1, j['id'], 'wirt', 'wirt', 3 * self.reencoded_length))
        self.assertEqual(json.loads(z[0]['final']), [THROW, THROW])
        d = self.files()
        self.assertEqual(len(d), 3)
        self.assertEqual(open(d[0], 'rb').read(), self.app.trainingsdaten.reencode(JPEG, 0))   # only the re-encoded image is stored
        self.assertNotEqual(open(d[0], 'rb').read(), JPEG)
        self.assertEqual(os.stat(d[0]).st_mode & 0o777, 0o640)
        self.assertEqual(os.stat(os.path.dirname(d[0])).st_mode & 0o777, 0o750)
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)[1]['anzahl'], 1)

    def test_one_image_suffices_zero_and_four_do_not(self):
        self.consent(self.host)
        self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 201)
        self.assertEqual(self.record(bilder=[])[0], 400)
        self.assertEqual(self.record(bilder=[b64(JPEG)] * 4)[0], 400)

    def test_guest_without_consent_of_the_guest_403(self):
        self.connect_guest()
        self.consent(self.host)
        st, j, _ = self.record(spieler='lena')
        self.assertEqual(st, 403, j)

    def test_guest_without_approval_403(self):
        self.consent(self.host)
        self.consent(self.lena)
        self.assertEqual(self.record(spieler='lena')[0], 403)

    def test_guest_with_approval_and_consent_201(self):
        self.connect_guest()
        self.consent(self.host)
        self.consent(self.lena)
        st, j, _ = self.record(spieler='lena')
        self.assertEqual(st, 201, j)
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=self.lena)[1]['anzahl'], 1)
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)[1]['anzahl'], 1)   # uploaded from the own board

    def test_no_jpeg_400(self):
        self.consent(self.host)
        for raw in (b'\x89PNG' + b'x' * 100, b'\xff\xd8\xff' + b'x' * 100, b'x' * 100 + b'\xff\xd9', b''):
            st, j, _ = self.record(bilder=[b64(raw)])
            self.assertEqual(st, 400, (raw[:4], j))
        self.assertEqual(self.record(bilder=['kein base64!'])[0], 400)
        self.assertEqual(self.record(bilder=[123])[0], 400)
        self.assertEqual(self.files(), [])

    def test_image_too_large_400_body_too_large_413(self):
        self.consent(self.host)
        large = b'\xff\xd8\xff' + b'x' * trainingsdaten.TD_IMAGE_MAX + b'\xff\xd9'
        self.assertEqual(self.record(bilder=[b64(large)])[0], 400)
        boundary = padded(JPEG, trainingsdaten.TD_IMAGE_MAX)   # valid image exactly at the limit
        self.assertEqual(len(boundary), trainingsdaten.TD_IMAGE_MAX)
        self.assertEqual(self.record(bilder=[b64(boundary)] * 3)[0], 201)   # three images at the limit fit in TD_MAX_BODY
        # Body too large: only the header with the length suffices, the server does not read it (sending 6 MB would break off with EPIPE)
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.putrequest('POST', '/api/trainingsdaten')
        for k, v in (('Content-Type', 'application/json'), ('Origin', ORIGIN), ('Cookie', f'darts_sitzung={self.host}'),
                     ('Content-Length', str(trainingsdaten.TD_MAX_BODY + 1))):
            c.putheader(k, v)
        c.endheaders()
        self.assertEqual(c.getresponse().status, 413)
        c.close()

    def test_validate_throws_and_fields(self):
        self.consent(self.host)
        bad = [
            {'spiel': 'X01'}, {'spiel': 'x' * 21}, {'spiel': 5}, {'spieler': None}, {'wurf_nr': 0}, {'wurf_nr': 4}, {'wurf_nr': True},
            {'korrigiert': 'ja'}, {'bm': [THROW] * 4}, {'bm': 'x'}, {'final': [{'n': 21, 'm': 1, 'x': None, 'y': None}]},
            {'final': [{'n': 25, 'm': 3, 'x': None, 'y': None}]}, {'final': [{'n': 5, 'm': 0, 'x': None, 'y': None}]},
            {'final': [{'n': 5, 'm': 1, 'x': 999, 'y': None}]}, {'final': [5]},
        ]
        for s in bad:
            st, j, _ = self.record(**s)
            self.assertEqual(st, 400, (s, j))
        ok = self.record(bm=[], final=[{'n': 0, 'm': 0, 'x': None, 'y': None}], korrigiert=1)
        self.assertEqual(ok[0], 201, ok[1])

    def test_daily_limit_429(self):
        self.consent(self.host)
        with mock.patch.object(trainingsdaten, 'TD_DAY_MAX', 2):
            self.assertEqual(self.record()[0], 201)
            self.assertEqual(self.record()[0], 201)
            st, j, _ = self.record()
            self.assertEqual(st, 429, j)
        self.assertEqual(len(self.rows()), 2)
        self.assertEqual(len(self.files()), 6)

    def test_space_limit_507(self):
        self.consent(self.host)
        with mock.patch.object(trainingsdaten, 'TD_SPACE_MAX', 4 * self.reencoded_length):
            self.assertEqual(self.record(bilder=[b64(JPEG)] * 3)[0], 201)
            st, j, _ = self.record(bilder=[b64(JPEG)] * 2)
            self.assertEqual(st, 507, j)
        self.assertEqual(len(self.files()), 3)

    def test_without_consent_403_without_reading_body(self):
        # Only the header with a large length, no body: whoever reads before the consent waits here until the timeout
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        c.putrequest('POST', '/api/trainingsdaten')
        for k, v in (('Content-Type', 'application/json'), ('Origin', ORIGIN), ('Cookie', f'darts_sitzung={self.host}'),
                     ('Content-Length', str(trainingsdaten.TD_MAX_BODY))):
            c.putheader(k, v)
        c.endheaders()
        self.assertEqual(c.getresponse().status, 403)
        c.close()

    def test_concurrent_uploads_503(self):
        self.consent(self.host)
        slots = self.app.trainingsdaten.slots
        occupied = [slots.acquire(blocking=False) for _ in range(trainingsdaten.TD_CONCURRENT)]
        try:
            self.assertEqual(occupied, [True] * trainingsdaten.TD_CONCURRENT)
            st, retry = self.record_headers()
            self.assertEqual(st, 503)
            self.assertTrue(retry)
        finally:
            for _ in occupied:
                slots.release()
        self.assertEqual(self.record()[0], 201)   # Slot free again
        for _ in range(trainingsdaten.TD_CONCURRENT + 1):   # requests give the slot back even after errors
            self.assertEqual(self.record(wurf_nr=9)[0], 400)
        self.assertEqual(self.record()[0], 201)

    def test_rate_limit_per_account_429(self):
        self.consent(self.host)
        self.consent(self.lena)
        with mock.patch.object(trainingsdaten, 'TD_PER_MINUTE', 2):
            self.assertEqual(self.record()[0], 201)
            self.assertEqual(self.record()[0], 201)
            st, retry = self.record_headers()
            self.assertEqual(st, 429)
            self.assertTrue(retry)
            self.assertEqual(self.record(self.lena, spieler='lena')[0], 201)   # another account stays free

    def test_daily_bytes_429(self):
        self.consent(self.host)
        with mock.patch.object(trainingsdaten, 'TD_DAY_BYTES', 4 * self.reencoded_length):
            self.assertEqual(self.record()[0], 201)                              # 3 images
            st, j, _ = self.record(bilder=[b64(JPEG)] * 2)                       # 5 > 4 images
            self.assertEqual(st, 429, j)
            self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 201)            # exactly at the limit
        self.assertEqual(len(self.files()), 4)

    def test_little_free_space_507(self):
        self.consent(self.host)
        free = 3 * self.reencoded_length + 1000
        with mock.patch.object(trainingsdaten, 'TD_FREE_MIN', 1000), \
                mock.patch.object(trainingsdaten.shutil, 'disk_usage', return_value=shutil._ntuple_diskusage(10 ** 9, 10 ** 9 - free, free)):
            self.assertEqual(self.record()[0], 201)                              # exactly TD_FREE_MIN remain
        with mock.patch.object(trainingsdaten, 'TD_FREE_MIN', 1000), \
                mock.patch.object(trainingsdaten.shutil, 'disk_usage', return_value=shutil._ntuple_diskusage(10 ** 9, 10 ** 9 - free, free - 1)):
            st, j, _ = self.record()
            self.assertEqual(st, 507, j)
        self.assertEqual(len(self.rows()), 1)
        self.assertEqual(len(self.files()), 3)

    def test_other_route_rejects_over_max_body(self):
        large = b'{"x":"' + b'A' * (api.MAX_BODY + 10) + b'"}'
        self.assertEqual(self.req('POST', '/api/spiele', roh=large, cookie=self.host)[0], 413)
        self.assertEqual(self.req('PUT', '/api/ich/trainingsdaten', roh=large, cookie=self.host)[0], 413)

    def test_own_folder_via_environment(self):
        with tempfile.TemporaryDirectory() as fremd, mock.patch.dict(os.environ, {'DARTS_TD_DIR': fremd}):
            self.consent(self.host)
            self.assertEqual(self.record()[0], 201)
            self.assertEqual(len(os.listdir(os.path.join(fremd, os.listdir(fremd)[0]))), 3)
        self.assertEqual(self.files(), [])


class TestImageValidation(TdBase):
    """The server decodes and re-encodes every image; the raw file is never stored."""

    def setUp(self):
        super().setUp()
        self.consent(self.host)

    def stored_files(self):
        return [open(d, 'rb').read() for d in self.files()]

    def test_metadata_disappears(self):
        exif = Image.Exif()
        exif[0x010F] = 'Geheimhersteller'
        exif[0x0112] = 6   # Orientation: would rotate the image if the server applied it
        xmp = b'http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta>geheim-xmp</x:xmpmeta>'
        raw = real_jpeg(exif=exif.tobytes(), icc_profile=b'ICC-geheim' * 20, comment=b'geheim-kommentar')
        raw = raw[:2] + b'\xff\xe1' + (len(xmp) + 2).to_bytes(2, 'big') + xmp + raw[2:]
        for trace in (b'Exif', b'Geheimhersteller', b'ICC_PROFILE', b'geheim-kommentar', b'geheim-xmp'):
            self.assertIn(trace, raw, trace)   # the input really carries the metadata
        self.assertIn(0xE1, segments(raw))
        self.assertEqual(self.record(bilder=[b64(raw)])[0], 201)
        buf, = self.stored_files()
        for trace in (b'Exif', b'Geheimhersteller', b'ICC_PROFILE', b'geheim-kommentar', b'geheim-xmp', b'xmpmeta', b'ns.adobe.com'):
            self.assertNotIn(trace, buf, trace)
        forbidden = set(range(0xE1, 0xF0)) | {0xFE}   # APP1 to APP15 and comment; APP0 (JFIF) is no metadata
        self.assertEqual(forbidden & set(segments(buf)), set(), segments(buf))
        image = Image.open(io.BytesIO(buf))
        self.assertEqual((image.format, image.size), ('JPEG', (64, 48)))   # Orientation not applied: pixels stay as they came
        self.assertEqual(image.getexif().get(0x0112), None)
        self.assertNotIn('icc_profile', image.info)
        self.assertNotIn('comment', image.info)

    def test_quality_and_content_stay_usable(self):
        raw = real_jpeg((320, 240), quality=85)
        self.assertEqual(self.record(bilder=[b64(raw)])[0], 201)
        buf, = self.stored_files()
        a, b = Image.open(io.BytesIO(raw)).convert('RGB'), Image.open(io.BytesIO(buf)).convert('RGB')
        self.assertEqual(a.size, b.size)
        deviation = sum(abs(x - y) for p, q in zip(a.getdata(), b.getdata()) for x, y in zip(p, q)) / (3 * a.size[0] * a.size[1])
        self.assertLess(deviation, 3.0, deviation)   # mean deviation per colour channel: under three of 255
        self.assertEqual(trainingsdaten.TD_JPEG_QUALITY, 92)
        self.assertLessEqual(Image.open(io.BytesIO(buf)).quantization[0][0], 3)   # Quality 92: DC value of the luma table 3

    def test_greyscale_and_cmyk_are_accepted(self):
        grey = real_jpeg((64, 48), mode='L')
        cmyk = io.BytesIO()
        Image.new('CMYK', (64, 48), (10, 20, 30, 40)).save(cmyk, 'JPEG')
        self.assertEqual(self.record(bilder=[b64(grey), b64(cmyk.getvalue())])[0], 201)
        modi = [Image.open(io.BytesIO(x)).mode for x in self.stored_files()]
        self.assertEqual(sorted(modi), ['L', 'RGB'])

    def test_decodable_but_broken_images_400_without_internals(self):
        good = real_jpeg((320, 240), quality=90)
        middle = len(good) // 2
        cases = {
            'zerstoerte Bilddaten': good[:middle] + bytes(b ^ 0xFF for b in good[middle:middle + 400]) + good[middle + 400:],
            'nur Rahmen mit Kopf': good[:200] + b'\xff\xd9',
            'Muell zwischen Rahmen': b'\xff\xd8\xff' + os.urandom(2000) + b'\xff\xd9',
            'PNG mit JPEG-Rahmen': b'\xff\xd8\xff\x89PNG\r\n\x1a\n' + b'\x00' * 200 + b'\xff\xd9',
        }
        for name, raw in cases.items():
            st, j, _ = self.record(bilder=[b64(raw)])
            self.assertEqual(st, 400, name)
            self.assertEqual(j, {'fehler': 'bilder[0] ist kein JPEG.'}, name)   # only the fixed message: no Pillow text, no path
        self.assertEqual((self.rows(), self.files()), ([], []))
        self.assertEqual(self.rows('SELECT bytes FROM td_summe')[0]['bytes'], 0)

    def test_one_bad_image_rejects_the_whole_recording(self):
        st, j, _ = self.record(bilder=[b64(JPEG), b64(JPEG), b64(b'\xff\xd8\xff' + b'x' * 50 + b'\xff\xd9')])
        self.assertEqual((st, j['fehler']), (400, 'bilder[2] ist kein JPEG.'))
        self.assertEqual((self.rows(), self.files()), ([], []))

    def test_decompression_bomb_is_rejected_before_decoding(self):
        # SOF0 says 5000 x 5000 pixels (25 MP, decoded 75 MB), the rest is a small image
        raw = bytearray(JPEG)
        sof = raw.index(b'\xff\xc0')
        raw[sof + 5:sof + 9] = (5000).to_bytes(2, 'big') * 2
        with mock.patch.object(trainingsdaten.TrainingData, 'reencode', side_effect=AssertionError('darf nicht dekodieren')):
            st, j, _ = self.record(bilder=[b64(bytes(raw))])
        self.assertEqual(st, 400, j)
        self.assertIn('zu viele Pixel', j['fehler'])
        self.assertEqual((self.rows(), self.files()), ([], []))

    def test_pixel_limit_exact(self):
        with mock.patch.object(trainingsdaten, 'TD_PIXEL_MAX', 64 * 48):
            self.assertEqual(self.record(bilder=[b64(real_jpeg((64, 48)))])[0], 201)
            self.assertEqual(self.record(bilder=[b64(real_jpeg((65, 48)))])[0], 400)
            self.assertEqual(self.record(bilder=[b64(real_jpeg((48, 64)))])[0], 201)
        self.assertEqual(trainingsdaten.TD_PIXEL_MAX, 1920 * 1080)
        self.assertGreaterEqual(trainingsdaten.TD_PIXEL_MAX, client_pixel_limit())   # the page requests 1280 x 720

    def test_too_small_image_400(self):
        self.assertEqual(self.record(bilder=[b64(real_jpeg((8, 8)))])[0], 400)

    def test_full_hd_image_is_accepted(self):
        self.assertEqual(self.record(bilder=[b64(real_jpeg((1920, 1080), quality=70))])[0], 201)
        self.assertEqual(Image.open(io.BytesIO(self.stored_files()[0])).size, (1920, 1080))

    def test_png_and_other_formats_in_jpeg_frame_400(self):
        png = io.BytesIO()
        Image.new('RGB', (64, 48)).save(png, 'PNG')
        for raw in (png.getvalue(), b'\xff\xd8\xff' + png.getvalue() + b'\xff\xd9'):
            self.assertEqual(self.record(bilder=[b64(raw)])[0], 400)

    def test_only_two_decodings_at_once(self):
        self.assertEqual(trainingsdaten.TD_DECODE_PARALLEL, 2)
        lock, counters = threading.Lock(), {'jetzt': 0, 'max': 0}
        original = trainingsdaten.TrainingData.reencode

        def measure(this, data, i):
            with lock:
                counters['jetzt'] += 1
                counters['max'] = max(counters['max'], counters['jetzt'])
            time.sleep(0.15)
            try:
                return original(this, data, i)
            finally:
                with lock:
                    counters['jetzt'] -= 1
        results = []
        with mock.patch.object(trainingsdaten.TrainingData, 'reencode', measure):
            three = [(self.host, 'wirt')] + [(self.konto(n, 'spieler'), n) for n in ('anna', 'bert')]   # one slot per account: three accounts
            for cookie, _ in three[1:]:
                self.consent(cookie)
            ts = [threading.Thread(target=lambda c=c, n=n: results.append(self.record(c, spieler=n, bilder=[b64(JPEG)])[0])) for c, n in three]
            for t in ts:
                t.start()
            for t in ts:
                t.join()
        self.assertEqual(sorted(results), [201, 201, 201])   # the third waits (wait time 2 s) instead of being rejected
        self.assertEqual(counters['max'], 2)

    def test_no_free_decode_slot_429(self):
        slots = self.app.trainingsdaten.decode_slots
        occupied = [slots.acquire(blocking=False) for _ in range(trainingsdaten.TD_DECODE_PARALLEL)]
        try:
            self.assertEqual(occupied, [True] * trainingsdaten.TD_DECODE_PARALLEL)
            with mock.patch.object(trainingsdaten, 'TD_DECODE_WAIT', 0.05):
                st, j, _ = self.record()
            self.assertEqual(st, 429, j)
            self.assertEqual((self.rows(), self.files()), ([], []))
        finally:
            for _ in occupied:
                slots.release()
        self.assertEqual(self.record()[0], 201)
        # the slot is also returned after an error while encoding
        for _ in range(trainingsdaten.TD_DECODE_PARALLEL + 1):
            self.assertEqual(self.record(bilder=[b64(b'\xff\xd8\xff' + b'x' * 50 + b'\xff\xd9')])[0], 400)
        self.assertEqual(self.record()[0], 201)

    def test_without_pillow_503(self):
        with mock.patch.object(trainingsdaten, 'Image', None):
            st, j, _ = self.record()
        self.assertEqual(st, 503, j)
        self.assertEqual((self.rows(), self.files()), ([], []))

    def test_english_message_without_german_remainder(self):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        raw = bytearray(JPEG)
        sof = raw.index(b'\xff\xc0')
        raw[sof + 5:sof + 9] = (5000).to_bytes(2, 'big') * 2
        b = {'spiel': 'x01', 'spieler': 'wirt', 'wurf_nr': 1, 'bm': [THROW], 'final': [THROW], 'korrigiert': False, 'bilder': [b64(bytes(raw))]}
        c.request('POST', '/api/trainingsdaten', body=json.dumps(b).encode(), headers={
            'Content-Type': 'application/json', 'Origin': ORIGIN, 'Cookie': f'darts_sitzung={self.host}', 'X-Real-IP': '203.0.113.99', 'X-Sprache': 'en'})
        r = c.getresponse()
        answer = json.loads(r.read())
        c.close()
        self.assertEqual(r.status, 400)
        self.assertIn('too many pixels', answer['fehler'])


def client_pixel_limit():
    """Pixels that assets/trainingsdaten.js requests from the external detection (TD_BREITE x TD_HOEHE): no guessing, the numbers are in the file."""
    source = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'trainingsdaten.js'), encoding='utf-8').read()
    m = re.search(r'TD_BREITE = (\d+), TD_HOEHE = (\d+)', source)
    return int(m.group(1)) * int(m.group(2))


class TestQuota(TdBase):
    """Smaller daily quota in the first days, total usage as a carried counter."""

    def setUp(self):
        super().setUp()
        self.consent(self.host)

    def total(self):
        return self.rows('SELECT bytes FROM td_summe')[0]['bytes']

    def test_constants(self):
        self.assertEqual((trainingsdaten.TD_NEW_DAYS, trainingsdaten.TD_DAY_BYTES_NEW, trainingsdaten.TD_DAY_BYTES),
                         (7, 50 * 1024 ** 2, 500 * 1024 ** 2))

    def test_new_account_has_the_small_quota(self):
        self.age_accounts('wirt', days=0)
        with mock.patch.object(trainingsdaten, 'TD_DAY_BYTES_NEW', 4 * self.reencoded_length):
            self.assertEqual(self.record()[0], 201)                            # 3 images
            st, j, _ = self.record(bilder=[b64(JPEG)] * 2)                     # 5 > 4 images
            self.assertEqual((st, j['fehler']), (429, 'Tagesmenge für Trainingsdaten erreicht.'))
            self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 201)          # exactly at the limit
            self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 429)
        self.assertEqual(len(self.files()), 4)

    def test_after_seven_days_the_normal_quota_applies(self):
        boundary = int(time.time() * 1000) - trainingsdaten.TD_NEW_DAYS * 86400000
        db = self.app.db()
        try:
            for created_at, is_new in ((boundary + 60000, True), (boundary - 60000, False)):
                db.execute("UPDATE konten SET erstellt=? WHERE name='wirt'", (created_at,))
                self.assertEqual(self.app.trainingsdaten.daily_bytes(db, 'wirt', int(time.time() * 1000)),
                                 trainingsdaten.TD_DAY_BYTES_NEW if is_new else trainingsdaten.TD_DAY_BYTES)
        finally:
            db.close()
        with mock.patch.object(trainingsdaten, 'TD_DAY_BYTES_NEW', 2 * self.reencoded_length):
            self.assertEqual(self.record()[0], 201)   # old account (setUp): 3 images fit despite the small new-account limit

    def test_quota_applies_to_the_uploader_for_guests_too(self):
        self.connect_guest()
        self.consent(self.lena)
        self.age_accounts('wirt', days=0)
        with mock.patch.object(trainingsdaten, 'TD_DAY_BYTES_NEW', 3 * self.reencoded_length):
            self.assertEqual(self.record(spieler='lena')[0], 201)
            self.assertEqual(self.record(spieler='lena')[0], 429)

    def test_total_is_carried_along(self):
        self.connect_guest()
        self.consent(self.lena)
        self.assertEqual(self.total(), 0)
        self.assertEqual(self.record()[0], 201)
        self.assertEqual(self.total(), 3 * self.reencoded_length)
        self.assertEqual(self.record(spieler='lena', bilder=[b64(JPEG)])[0], 201)
        self.assertEqual(self.total(), 4 * self.reencoded_length)
        self.assertEqual(self.record(bilder=[b64(b'\xff\xd8\xff' + b'x' * 20 + b'\xff\xd9')])[0], 400)   # rejected: counter stays
        self.assertEqual(self.total(), 4 * self.reencoded_length)
        st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.lena)   # the thrower of the second visit
        self.assertEqual((st, j), (200, {'geloescht': 1}))
        self.assertEqual(self.total(), 3 * self.reencoded_length)
        db = self.app.db()
        try:
            self.app.trainingsdaten.delete_account(db, 'wirt')
        finally:
            db.close()
        self.assertEqual(self.total(), 0)
        self.assertEqual(self.files(), [])

    def test_total_always_matches_the_rows(self):
        for i in range(4):
            self.assertEqual(self.record(bilder=[b64(real_jpeg((64 + i * 8, 48)))] * (1 + i % 3))[0], 201)
        self.assertEqual(self.total(), self.rows('SELECT SUM(bytes) AS s FROM td_aufnahmen')[0]['s'])
        self.assertEqual(self.total(), sum(os.path.getsize(d) for d in self.files()))

    def test_start_recomputes_the_counter(self):
        self.assertEqual(self.record()[0], 201)
        db = self.app.db()
        try:
            db.execute('UPDATE td_summe SET bytes=123')   # Deviation, e.g. after a crash
            self.app.trainingsdaten.migriere(db)
        finally:
            db.close()
        self.assertEqual(self.total(), 3 * self.reencoded_length)

    def test_old_database_without_counter_is_filled_at_start(self):
        self.assertEqual(self.record()[0], 201)
        db = self.app.db()
        try:
            db.execute('DROP TABLE td_summe')
            db.execute('CREATE INDEX IF NOT EXISTS td_aufnahmen_konto_zeit ON td_aufnahmen(konto, zeit)')   # Existing data
            self.app.trainingsdaten.migriere(db)
            self.assertEqual(db.execute('SELECT bytes FROM td_summe').fetchone()[0], 3 * self.reencoded_length)
            names = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='index'")}
        finally:
            db.close()
        self.assertNotIn('td_aufnahmen_konto_zeit', names)
        self.assertIn('td_aufnahmen_konto_zeit_bytes', names)

    def test_space_limit_uses_the_counter(self):
        db = self.app.db()
        try:
            db.execute('UPDATE td_summe SET bytes=?', (trainingsdaten.TD_SPACE_MAX - 2 * self.reencoded_length,))
        finally:
            db.close()
        st, j, _ = self.record()   # 3 images no longer fit
        self.assertEqual(st, 507, j)
        self.assertEqual(self.record(bilder=[b64(JPEG)] * 2)[0], 201)   # exactly two
        self.assertEqual(self.total(), trainingsdaten.TD_SPACE_MAX)

    def test_full_space_gives_507_without_decoding(self):
        # kontingent_vorab already checks the total limit and free disk space, before decoding
        reencoded_mock = mock.patch.object(trainingsdaten.TrainingData, 'reencode', side_effect=AssertionError('dekodiert'))
        db = self.app.db()
        try:
            db.execute('UPDATE td_summe SET bytes=?', (trainingsdaten.TD_SPACE_MAX,))   # Total limit reached
        finally:
            db.close()
        with reencoded_mock as k:
            st, j, _ = self.record()
        self.assertEqual((st, j['fehler']), (507, 'Speicher für Trainingsdaten voll, bitte Admin informieren.'))
        self.assertEqual(k.call_count, 0)
        db = self.app.db()
        try:
            db.execute('UPDATE td_summe SET bytes=0')
        finally:
            db.close()
        with reencoded_mock as k, mock.patch.object(trainingsdaten.TrainingData, 'free_space', return_value=trainingsdaten.TD_FREE_MIN - 1):
            st, j, _ = self.record()
        self.assertEqual((st, k.call_count), (507, 0))
        self.assertEqual((self.rows(), self.files()), ([], []))
        self.assertEqual(self.record()[0], 201)   # Room available: carry on as before

    def test_recording_never_sums_over_all_recordings(self):
        sql = []
        original = api.App.db

        def with_trace(app):
            db = original(app)
            db.set_trace_callback(sql.append)
            return db
        with mock.patch.object(api.App, 'db', with_trace):
            self.assertEqual(self.record()[0], 201)
        sum_queries = [x for x in sql if 'SUM(bytes)' in x]
        self.assertTrue(sum_queries)
        for x in sum_queries:
            self.assertIn('WHERE konto=', x)   # only per account and time window, never across the whole table
        self.assertTrue(any('td_summe' in x for x in sql))

    def test_sums_per_account_run_over_a_covering_index(self):
        db = self.app.db()
        try:
            for sql in ('SELECT COALESCE(SUM(bytes), 0) FROM td_aufnahmen WHERE konto=? AND zeit>?',
                        'SELECT COUNT(*) FROM td_aufnahmen WHERE konto=? AND zeit>?'):
                plan = ' '.join(r[3] for r in db.execute('EXPLAIN QUERY PLAN ' + sql, ('wirt', 0)))
                self.assertIn('COVERING INDEX td_aufnahmen_konto_zeit_bytes', plan, plan)
        finally:
            db.close()

    def test_lock_does_not_last_longer_with_many_recordings(self):
        # Many foreign recordings in the table: the check under BEGIN IMMEDIATE reads only the counter and the index of the account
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
        self.assertEqual(self.record()[0], 201)
        self.assertLess(time.perf_counter() - t0, 2.0)


class CommitFails:
    """A connection whose next COMMIT fails like a write error; with rolled_back SQLite has ended the transaction itself by then."""

    def __init__(self, db, state):
        self.db, self.state = db, state

    def __getattr__(self, attribute):
        return getattr(self.db, attribute)

    def execute(self, sql, *params):
        if sql == 'COMMIT' and self.state['armed']:
            self.state['armed'] = False
            if self.state['rolled_back']:
                self.db.execute('ROLLBACK')
            raise sqlite3.OperationalError('disk I/O error')
        return self.db.execute(sql, *params)


class TestRecheck(TdBase):
    """Quota before decoding, one decode slot per account, size after re-encoding."""

    def setUp(self):
        super().setUp()
        self.consent(self.host)
        self.connect_guest()
        self.consent(self.lena)

    def noise_jpeg(self):
        buf = io.BytesIO()
        Image.frombytes('RGB', (320, 240), os.urandom(320 * 240 * 3)).save(buf, 'JPEG', quality=95)
        return buf.getvalue()

    def test_full_quota_gives_429_without_decoding(self):
        with mock.patch.object(trainingsdaten, 'TD_DAY_BYTES', 3 * self.reencoded_length):
            self.assertEqual(self.record()[0], 201)   # fills the quota exactly
            with mock.patch.object(trainingsdaten.TrainingData, 'reencode', side_effect=AssertionError('dekodiert')) as k:
                st, j, _ = self.record()
            self.assertEqual((st, j['fehler']), (429, 'Tagesmenge für Trainingsdaten erreicht.'))
            self.assertEqual(k.call_count, 0)
        with mock.patch.object(trainingsdaten, 'TD_DAY_MAX', 1), \
                mock.patch.object(trainingsdaten.TrainingData, 'reencode', side_effect=AssertionError('dekodiert')):
            self.assertEqual(self.record()[0], 429)

    def test_binding_check_stays_under_the_lock(self):
        # just below the quota: the pre-check lets it through, the check with the new bytes rejects
        with mock.patch.object(trainingsdaten, 'TD_DAY_BYTES', 4 * self.reencoded_length):
            self.assertEqual(self.record()[0], 201)
            self.assertEqual(self.record(bilder=[b64(JPEG)] * 2)[0], 429)

    def record_while(self, change, **fields):
        """Uploads and runs `change` after the images are processed, before the recording is stored."""
        real_validation = trainingsdaten.TrainingData.validate_images

        def validate_then_change(this, images, account):
            processed = real_validation(this, images, account)
            change()
            return processed

        with mock.patch.object(trainingsdaten.TrainingData, 'validate_images', validate_then_change):
            return self.record(**fields)[0]

    def end_guest_approval(self):
        self.assertEqual(self.req('DELETE', '/api/gast/freigaben/wirt', cookie=self.lena)[0], 204)

    def test_consent_or_approval_withdrawn_during_the_upload_stores_nothing(self):
        self.connect_guest()
        self.consent(self.lena)
        withdrawals = {
            'uploader revokes': ({}, lambda: self.consent(self.host, enabled=False)),
            'guest revokes': ({'spieler': 'lena'}, lambda: self.consent(self.lena, enabled=False)),
            'guest ends the approval': ({'spieler': 'lena'}, self.end_guest_approval),
        }
        for reason, (fields, withdraw) in withdrawals.items():
            with self.subTest(reason):
                self.consent(self.host)
                self.consent(self.lena)
                self.assertEqual(self.record_while(withdraw, **fields), 403)
                self.assertEqual((self.rows(), self.files()), ([], []))
        self.assertEqual(self.record()[0], 201)   # the lock is free again

    def renew_consent(self, cookie):
        """Revoke, delete the own recordings and consent again."""
        self.assertEqual(self.consent(cookie, enabled=False)[0], 200)
        self.assertEqual(self.req('DELETE', '/api/ich/trainingsdaten', cookie=cookie)[0], 200)
        self.assertEqual(self.consent(cookie)[0], 200)

    def test_consent_renewed_during_the_upload_stores_nothing(self):
        cases = {
            'uploader, own throw': ({}, self.host),
            'uploader, throw of the guest': ({'spieler': 'lena'}, self.host),
            'guest': ({'spieler': 'lena'}, self.lena),
        }
        for reason, (fields, cookie) in cases.items():
            with self.subTest(reason):
                db = sqlite3.connect(self.db)
                db.execute('UPDATE td_einwilligung SET seit=seit-60000')   # the first consent is clearly older than the new one
                db.commit()
                db.close()
                self.assertEqual(self.record_while(lambda: self.renew_consent(cookie), **fields), 403)
                self.assertEqual((self.rows(), self.files()), ([], []))
        self.assertEqual(self.record(spieler='lena')[0], 201)   # the new consent counts for the next upload

    def test_revocation_just_before_the_write_lock_stores_nothing(self):
        real_db, real_validation = api.App.db, trainingsdaten.TrainingData.validate_images
        processed, revoked = threading.Event(), []

        def revoke_once(sql):
            if sql == 'BEGIN IMMEDIATE' and processed.is_set() and not revoked:   # runs before the statement takes the lock
                other = sqlite3.connect(self.db, timeout=0)
                other.execute("DELETE FROM td_einwilligung WHERE konto='wirt'")
                other.commit()
                other.close()
                revoked.append(True)

        def traced_db(app):
            db = real_db(app)
            db.set_trace_callback(revoke_once)
            return db

        def validate_then_arm(this, images, account):
            result = real_validation(this, images, account)
            processed.set()
            return result

        with mock.patch.object(api.App, 'db', traced_db), \
                mock.patch.object(trainingsdaten.TrainingData, 'validate_images', validate_then_arm):
            status = self.record()[0]
        self.assertEqual((revoked, status), ([True], 403))
        self.assertEqual((self.rows(), self.files()), ([], []))

    def test_failed_recording_removes_its_files_before_releasing_the_lock(self):
        real_write, real_remove = trainingsdaten.TrainingData.write_file, trainingsdaten.TrainingData.remove_files
        locked = []

        def write_then_fail(this, path, data):
            if path.endswith('_cam2.jpg'):
                raise OSError('disk')
            real_write(this, path, data)

        def remove_and_probe(this, rows):
            other = sqlite3.connect(self.db, timeout=0, isolation_level=None)
            try:
                other.execute('BEGIN IMMEDIATE')
                locked.append(False)   # another upload could take the freed id now
            except sqlite3.OperationalError:
                locked.append(True)
            finally:
                other.close()
            return real_remove(this, rows)

        with mock.patch.object(trainingsdaten.TrainingData, 'write_file', write_then_fail), \
                mock.patch.object(trainingsdaten.TrainingData, 'remove_files', remove_and_probe):
            self.assertEqual(self.record()[0], 500)
        # two removals, both under the lock: leftovers of the id before writing, then the files of the failed recording
        self.assertEqual((locked, self.rows(), self.files()), ([True, True], [], []))

    def leftover(self, time_ms, id_, camera):
        path = os.path.join(self.td_dir, self.app.trainingsdaten.rel_path(time_ms, id_, camera))
        self.app.trainingsdaten.write_file(path, b'left over')
        return path

    def test_leftover_files_under_a_reused_id_do_not_join_the_new_recording(self):
        now = int(time.time() * 1000)
        self.leftover(now, 1, 1)   # an empty table gives the next recording the id 1
        self.leftover(now, 1, 3)
        with mock.patch.object(self.app.trainingsdaten, 'now', lambda: now):
            st, j, _ = self.record(bilder=[b64(JPEG)] * 2)
        self.assertEqual((st, j), (201, {'id': 1}))
        self.assertEqual([os.path.basename(path) for path in self.files()], ['1_cam1.jpg', '1_cam2.jpg'])
        self.assertNotIn(b'left over', [open(path, 'rb').read() for path in self.files()])

    def test_new_recording_takes_its_id_and_day_off_the_list_of_deletions(self):
        start = 946684800000   # the first millisecond of a UTC day
        listed = [(1, start), (1, start + 86399999), (1, start - 1), (1, start + 86400000), (2, start)]
        db = self.app.db()
        try:
            db.executemany('INSERT INTO td_loeschungen(id, zeit) VALUES(?,?)', listed)
        finally:
            db.close()
        with mock.patch.object(self.app.trainingsdaten, 'now', lambda: start + 5000):
            self.assertEqual(self.record()[0], 201)
        left = sorted(tuple(row) for row in self.rows('SELECT id, zeit FROM td_loeschungen'))
        self.assertEqual(left, [(1, start - 1), (1, start + 86400000), (2, start)])

    def test_failed_commit_stores_nothing_and_the_next_upload_works(self):
        real_db = api.App.db
        for rolled_back in (False, True):
            with self.subTest(rolled_back=rolled_back):
                state = {'armed': True, 'rolled_back': rolled_back}
                with mock.patch.object(api.App, 'db', lambda app: CommitFails(real_db(app), state)), \
                        mock.patch('sys.stderr', new_callable=io.StringIO) as log:
                    status = self.record()[0]
                self.assertEqual((status, state['armed'], self.rows(), self.files()), (500, False, [], []))
                self.assertIn('disk I/O error', log.getvalue())
                self.assertNotIn('no transaction is active', log.getvalue())   # no second error on top of the first
                self.assertEqual(self.record()[0], 201)
                self.assertEqual(len(self.files()), 3)
                self.assertEqual(self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.host)[0], 200)

    def test_at_most_one_decode_slot_per_account(self):
        self.app.trainingsdaten.decoding.add('wirt')
        try:
            st, j, _ = self.record()
            self.assertEqual(st, 429, j)
            self.assertEqual(self.record(self.lena, spieler='lena')[0], 201)   # another account stays free
        finally:
            self.app.trainingsdaten.decoding.discard('wirt')
        self.assertEqual(self.record()[0], 201)

    def test_account_never_occupies_both_slots(self):
        counters, lock = {'jetzt': 0, 'max': 0}, threading.Lock()
        original = trainingsdaten.TrainingData.reencode

        def measure(this, data, i):
            with lock:
                counters['jetzt'] += 1
                counters['max'] = max(counters['max'], counters['jetzt'])
            time.sleep(0.2)
            try:
                return original(this, data, i)
            finally:
                with lock:
                    counters['jetzt'] -= 1
        res = []
        with mock.patch.object(trainingsdaten.TrainingData, 'reencode', measure):
            ts = [threading.Thread(target=lambda: res.append(self.record()[0])) for _ in range(3)]
            [t.start() for t in ts]
            [t.join() for t in ts]
        self.assertEqual(counters['max'], 1)
        self.assertIn(429, res)
        self.assertIn(201, res)
        self.assertEqual(self.app.trainingsdaten.decoding, set())   # free even after errors

    def test_slot_per_account_is_freed_after_error(self):
        self.assertEqual(self.record(bilder=[b64(b'\xff\xd8\xff' + b'x' * 50 + b'\xff\xd9')])[0], 400)
        self.assertEqual(self.app.trainingsdaten.decoding, set())

    def test_too_large_result_lowers_the_quality_or_gives_413(self):
        raw = self.noise_jpeg()
        td = self.app.trainingsdaten
        large = len(td.reencode(raw, 0))
        with mock.patch.object(trainingsdaten, 'TD_REENCODED_MAX', large - 1):
            small = td.reencode(raw, 0)
        self.assertLess(len(small), large)
        self.assertLessEqual(len(small), large - 1)
        self.assertEqual(Image.open(io.BytesIO(small)).format, 'JPEG')
        with mock.patch.object(trainingsdaten, 'TD_REENCODED_MAX', large - 1):
            self.assertEqual(self.record(bilder=[b64(raw)])[0], 201)
        self.assertLessEqual(max(os.path.getsize(d) for d in self.files()), large - 1)
        with mock.patch.object(trainingsdaten, 'TD_REENCODED_MAX', 500):
            st, j, _ = self.record(bilder=[b64(raw)])
        self.assertEqual(st, 413, j)
        self.assertIn('zu groß', j['fehler'])
        self.assertEqual(trainingsdaten.TD_REENCODED_MAX, 2 * 1024 * 1024)
        self.assertEqual(len(self.files()), 1)   # the rejected recording left nothing behind


class TestFailureCounter(TdBase):
    """Image requests that fail with 400 or 413 after decoding count per account and hour; above it 429 before decoding."""

    def setUp(self):
        super().setUp()
        self.consent(self.host)
        good = JPEG
        middle = len(good) // 2
        self.broken = good[:middle] + bytes(b ^ 0xFF for b in good[middle:middle + 400]) + good[middle + 400:]   # Header fine, decoding fails

    def test_default(self):
        self.assertEqual(api.TD_FEHL_MAX, 20)

    def test_after_the_limit_429_without_decoding(self):
        with mock.patch.object(api, 'TD_FEHL_MAX', 3):
            self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 201)   # Success does not count
            for _ in range(3):
                st, j, _ = self.record(bilder=[b64(self.broken)])
                self.assertEqual((st, j['fehler']), (400, 'bilder[0] ist kein JPEG.'))
            with mock.patch.object(trainingsdaten.TrainingData, 'reencode', side_effect=AssertionError('dekodiert')) as k:
                st, j, _ = self.record(bilder=[b64(JPEG)])   # even a good image: only again after the hour
            self.assertEqual((st, j['fehler']), (429, 'Zu viele fehlgeschlagene Bilder, bitte später erneut versuchen.'))
            self.assertEqual(k.call_count, 0)
            self.assertEqual(self.record_headers()[0], 429)
            self.assertEqual(self.record_headers()[1], '3600')

    def test_413_counts_header_error_does_not(self):
        with mock.patch.object(api, 'TD_FEHL_MAX', 2):
            for _ in range(5):   # rejected before decoding (header): does not count
                self.assertEqual(self.record(bilder=[b64(b'\xff\xd8\xff' + b'x' * 50 + b'\xff\xd9')])[0], 400)
            with mock.patch.object(trainingsdaten, 'TD_REENCODED_MAX', 500):
                self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 413)
                self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 413)
            self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 429)

    def test_per_account_and_free_again_after_one_hour(self):
        with mock.patch.object(api, 'TD_FEHL_MAX', 1):
            self.assertEqual(self.record(bilder=[b64(self.broken)])[0], 400)
            self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 429)
            self.consent(self.lena)
            self.assertEqual(self.record(cookie=self.lena, spieler='lena', bilder=[b64(JPEG)])[0], 201)   # other account untouched
            with mock.patch.object(api.time, 'monotonic', return_value=time.monotonic() + 3601):
                self.assertEqual(self.record(bilder=[b64(JPEG)])[0], 201)


class TestBeforeBody(TdBase):
    """Rate limit, failure counter, daily quota and space are checked by the server before it reads the body (up to 6 MB)."""

    def setUp(self):
        super().setUp()
        self.consent(self.host)
        self.read_calls = []
        original = api.Handler.body_object

        def spy(h):
            self.read_calls.append(1)
            return original(h)
        patcher = mock.patch.object(api.Handler, 'body_object', spy)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_normal_recording_reads_the_body(self):
        self.assertEqual(self.record()[0], 201)
        self.assertEqual(len(self.read_calls), 1)

    def test_rate_limit(self):
        with mock.patch.object(trainingsdaten, 'TD_PER_MINUTE', 1):
            self.assertEqual(self.record()[0], 201)
            self.read_calls.clear()
            self.assertEqual(self.record()[0], 429)
        self.assertEqual(self.read_calls, [])

    def test_failure_counter(self):
        with mock.patch.object(api, 'TD_FEHL_MAX', 1):
            self.app.limits_account.erlaubt('tdf:wirt', trainingsdaten.TD_FAIL_WINDOW, 1)   # one failed request recorded
            self.assertEqual(self.record()[0], 429)
        self.assertEqual(self.read_calls, [])

    def test_daily_quota(self):
        self.assertEqual(self.record()[0], 201)
        self.read_calls.clear()
        with mock.patch.object(trainingsdaten, 'TD_DAY_MAX', 1):
            self.assertEqual(self.record()[0], 429)
        self.assertEqual(self.read_calls, [])

    def test_space_full(self):
        with mock.patch.object(trainingsdaten, 'TD_SPACE_MAX', 0):
            self.assertEqual(self.record()[0], 507)
        self.assertEqual(self.read_calls, [])

    def test_invalid_body_at_full_limit_gives_the_limit_instead_of_400(self):
        with mock.patch.object(trainingsdaten, 'TD_DAY_MAX', 0):
            st, j, _ = self.record(spiel='ungültig!')
        self.assertEqual(st, 429)   # otherwise it would be 400 (field spiel invalid), the body would have been read
        self.assertEqual(self.read_calls, [])


class TestDetectionSource(TdBase):
    """Field `quelle`: which detection delivered the throw."""

    def setUp(self):
        super().setUp()
        self.assertEqual(self.consent(self.host)[0], 200)

    def sources(self):
        return [r['quelle'] for r in self.rows('SELECT quelle FROM td_aufnahmen ORDER BY id')]

    def test_stored_and_exported_missing_counts_as_bm(self):
        for fields in ({}, {'quelle': 'bm'}, {'quelle': 'opendarts'}):
            self.assertEqual(self.record(**fields)[0], 201, fields)
        self.assertEqual(self.sources(), ['bm', 'bm', 'opendarts'])
        with tempfile.TemporaryDirectory() as target_dir:
            db = self.app.db()
            try:
                self.app.trainingsdaten.export(db, target_dir)
            finally:
                db.close()
            with open(os.path.join(target_dir, 'labels.jsonl'), encoding='utf-8') as f:
                self.assertEqual([json.loads(z)['quelle'] for z in f], ['bm', 'bm', 'opendarts'])

    def test_visit_id_is_exported_as_a_running_number(self):
        for visit in ('aaaa1111', 'aaaa1111', 'bbbb2222', None):
            self.assertEqual(self.record(**({} if visit is None else {'aufnahme': visit}))[0], 201, visit)
        target_dir = os.path.join(self.tmp.name, 'export-visits')
        db = self.app.db()
        try:
            self.app.trainingsdaten.export(db, target_dir)
        finally:
            db.close()
        with open(os.path.join(target_dir, 'labels.jsonl'), encoding='utf-8') as f:
            text = f.read()
        self.assertEqual([json.loads(z)['aufnahme'] for z in text.splitlines()], [1, 1, 2, None])
        self.assertNotIn('aaaa1111', text)                # what a client sent never reaches the export

    def test_invalid_visit_id_is_rejected(self):
        for value in ('Max Muster', 'a' * 21, 7, ['a']):
            status, body, _ = self.record(aufnahme=value)
            self.assertEqual(status, 400, value)
            self.assertIn('aufnahme', body['fehler'])

    def test_invalid_source_is_rejected(self):
        for value in ('', 'BM', 'other', None, 1, True, ['bm'], {'bm': 1}):
            st, j, _ = self.record(quelle=value)
            self.assertEqual((st, j), (400, {'fehler': 'Feld quelle ungültig.'}), value)
        self.assertEqual(self.rows(), [])
        self.assertEqual(self.files(), [])

    def test_old_database_gets_the_column_and_old_rows_count_as_bm(self):
        self.assertEqual(self.record(quelle='opendarts')[0], 201)
        db = self.app.db()
        try:
            db.execute('ALTER TABLE td_aufnahmen DROP COLUMN quelle')   # table of the previous version
            self.app.trainingsdaten.migriere(db)
            self.app.trainingsdaten.migriere(db)                        # a second start changes nothing
        finally:
            db.close()
        self.assertEqual(self.sources(), ['bm'])
        self.assertEqual(self.record(quelle='opendarts')[0], 201)
        self.assertEqual(self.sources(), ['bm', 'opendarts'])

    def test_previous_api_version_still_writes_into_the_new_table(self):
        db = self.app.db()
        try:
            db.execute('INSERT INTO td_aufnahmen(konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes) '
                       'VALUES(?,?,?,?,?,?,?,?,?)', ('wirt', 'wirt', 1, 'x01', 1, '[]', '[]', 0, 1))
        finally:
            db.close()
        self.assertEqual(self.sources(), ['bm'])


class TestVisitColumnMigration(TdBase):
    OLD_INSERT = ('INSERT INTO td_aufnahmen(konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes, quelle) '
                  'VALUES(?,?,?,?,?,?,?,?,?,?)')

    def test_table_of_the_previous_version(self):
        db = sqlite3.connect(self.db)
        try:
            db.execute('ALTER TABLE td_aufnahmen DROP COLUMN aufnahme')
            row = ('someone', 'someone', 1, 'spiel1', 1, '[]', '[]', 0, 10, 'bm')
            db.execute(self.OLD_INSERT, row)
            self.app.trainingsdaten.migriere(db)
            self.assertEqual(db.execute('SELECT aufnahme FROM td_aufnahmen').fetchall(), [('',)])
            columns = db.execute('PRAGMA table_info(td_aufnahmen)').fetchall()
            self.app.trainingsdaten.migriere(db)
            self.assertEqual(db.execute('PRAGMA table_info(td_aufnahmen)').fetchall(), columns)
            db.execute(self.OLD_INSERT, row)          # the previous API keeps running against the new table
            self.assertEqual(db.execute('SELECT aufnahme FROM td_aufnahmen').fetchall(), [('',), ('',)])
        finally:
            db.close()


    def test_two_processes_starting_at_once_both_finish(self):
        for column in ('quelle', 'aufnahme'):
            with self.subTest(column):
                self.migrate_while_another_process_adds(column)

    def migrate_while_another_process_adds(self, column):
        first = sqlite3.connect(self.db, isolation_level=None)
        self.addCleanup(first.close)
        first.execute(f'ALTER TABLE td_aufnahmen DROP COLUMN {column}')
        first.execute('BEGIN IMMEDIATE')
        first.execute(f"ALTER TABLE td_aufnahmen ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
        reached_lock, errors = threading.Event(), []

        def second_process():
            db = self.app.db()
            db.set_trace_callback(lambda sql: reached_lock.set() if sql.startswith(('BEGIN IMMEDIATE', 'ALTER')) else None)
            try:
                self.app.trainingsdaten.migriere(db)
            except sqlite3.Error as e:
                errors.append(str(e))
            finally:
                db.close()

        second = threading.Thread(target=second_process)
        second.start()
        self.assertTrue(reached_lock.wait(5))
        first.execute('COMMIT')
        second.join(15)
        self.assertFalse(second.is_alive())
        self.assertEqual(errors, [])


class TestOrphanCleanup(TdBase):
    """Files without a row (crash between writing and COMMIT, failed removal) go away when the service starts."""

    def setUp(self):
        super().setUp()
        self.consent(self.host)

    def stored_recording(self):
        st, j, _ = self.record()
        self.assertEqual(st, 201, j)
        return j['id'], self.files()

    def put(self, *parts):
        path = os.path.join(self.td_dir, *parts)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as f:
            f.write(JPEG)
        return path

    def clean(self):
        """Runs the cleanup and returns what it wrote to the log."""
        with mock.patch('sys.stderr', new_callable=io.StringIO) as log:
            self.app.trainingsdaten.remove_orphans()
        return log.getvalue()

    def test_service_start_removes_files_without_a_row(self):
        for arguments in (['dienst'], []):
            with self.subTest(arguments=arguments):
                id_, valid = self.stored_recording()
                self.put(os.path.basename(os.path.dirname(valid[-1])), '999_cam2.jpg')
                self.put('2000-01-01', f'{id_}_cam1.jpg')   # the id of a row, but not its day
                log = self.start_service(*arguments)
                self.assertEqual(self.files(), valid)
                self.assertFalse(os.path.exists(os.path.join(self.td_dir, '2000-01-01')))
                self.assertIn('trainingsdaten cleanup removed: recordings=2 files=2', log)
                self.assertNotIn('wirt', log)
                self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.host)

    def test_command_line_calls_leave_the_files_alone(self):
        self.stored_recording()
        orphan = self.put('2000-01-01', '999_cam1.jpg')
        with tempfile.TemporaryDirectory() as target_dir, mock.patch.dict(os.environ, {'DARTS_DB': self.db}), \
                mock.patch('sys.stdout', new_callable=io.StringIO):
            for arguments in (['trainingsdaten-export', target_dir], ['konten'], ['konten-bereinigen']):
                self.assertEqual(api.main(arguments), 0)
        db = self.app.db()
        try:
            self.app.trainingsdaten.migriere(db)
        finally:
            db.close()
        self.assertTrue(os.path.isfile(orphan))

    def test_only_files_named_like_stored_images_are_removed(self):
        _, valid = self.stored_recording()
        others = [self.put(*parts) for parts in (
            ('999_cam1.jpg',), ('2000-01-01', 'notes.txt'), ('2000-01-01', '999_cam0.jpg'), ('2000-01-01', '999_cam4.jpg'),
            ('2000-01-01', '0999_cam1.jpg'), ('2000-01-01', '999_cam1.jpg.bak'), ('2000-01-01', '999_cam1.jpeg'),
            ('2000-01-01', 'sub', '999_cam1.jpg'), ('2000-01-01', '998_cam1.jpg', 'inside'), ('archive', '999_cam1.jpg'),
            ('2000-01-01x', '999_cam1.jpg'))]
        orphan = self.put('2000-01-01', '999_cam1.jpg')
        self.clean()
        self.assertFalse(os.path.exists(orphan))
        self.assertEqual(self.files(), sorted(valid + others))

    def test_symbolic_links_are_not_followed(self):
        self.stored_recording()
        outside = os.path.join(self.tmp.name, 'outside')
        os.makedirs(outside)
        target = os.path.join(outside, '999_cam1.jpg')
        with open(target, 'wb') as f:
            f.write(JPEG)
        os.symlink(outside, os.path.join(self.td_dir, '2000-01-02'))
        os.makedirs(os.path.join(self.td_dir, '2000-01-01'))
        link = os.path.join(self.td_dir, '2000-01-01', '999_cam1.jpg')
        os.symlink(target, link)
        self.assertEqual(self.clean(), '')
        self.assertTrue(os.path.isfile(target))
        self.assertTrue(os.path.islink(link))

    def test_up_to_three_orphaned_recordings_are_removed_more_are_only_reported(self):
        _, valid = self.stored_recording()
        for id_ in range(100, 104):
            for camera in (1, 2, 3):
                self.put('2000-01-01', f'{id_}_cam{camera}.jpg')
        self.assertEqual(self.clean(), 'trainingsdaten cleanup skipped: orphaned recordings=4\n')
        self.assertEqual(len(self.files()), 15)
        for camera in (1, 2, 3):
            os.remove(os.path.join(self.td_dir, '2000-01-01', f'103_cam{camera}.jpg'))
        self.assertEqual(self.clean(), 'trainingsdaten cleanup removed: recordings=3 files=9\n')
        self.assertEqual(self.files(), valid)

    def test_files_of_listed_deletions_do_not_count_as_orphaned(self):
        _, valid = self.stored_recording()
        listed = [self.put('2000-01-01', f'{id_}_cam1.jpg') for id_ in range(100, 104)]
        self.put('2000-01-01', '999_cam1.jpg')
        db = self.app.db()
        try:
            db.executemany('INSERT INTO td_loeschungen(id, zeit) VALUES(?, 946684800000)', [(id_,) for id_ in range(100, 104)])
        finally:
            db.close()
        self.assertEqual(self.clean(), 'trainingsdaten cleanup removed: recordings=1 files=1\n')
        self.assertEqual(self.files(), sorted(valid + listed))

    def test_table_without_any_row_removes_nothing(self):
        orphan = self.put('2000-01-01', '999_cam1.jpg')
        self.assertEqual(self.clean(), 'trainingsdaten cleanup skipped: orphaned recordings=1\n')
        self.assertTrue(os.path.isfile(orphan))

    def test_missing_folder_is_silent(self):
        self.assertEqual(self.clean(), '')

    def test_upload_of_another_process_is_not_hit(self):
        self.stored_recording()
        other = sqlite3.connect(self.db, isolation_level=None)
        self.addCleanup(other.close)
        other.execute('BEGIN IMMEDIATE')
        other.execute("INSERT INTO td_aufnahmen(id, konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes) "
                      "VALUES(999, 'wirt', 'wirt', 946684800000, 'x01', 1, '[]', '[]', 0, 1)")   # this time falls on the day of the file below
        path = self.put('2000-01-01', '999_cam1.jpg')
        waiting_or_done = threading.Event()
        real_db = self.app.db

        def traced_db():
            db = real_db()
            db.set_trace_callback(lambda sql: waiting_or_done.set() if sql == 'BEGIN IMMEDIATE' else None)
            return db

        def clean():
            try:
                self.app.trainingsdaten.remove_orphans()
            finally:
                waiting_or_done.set()

        with mock.patch.object(self.app, 'db', traced_db):
            thread = threading.Thread(target=clean)
            thread.start()
            self.assertTrue(waiting_or_done.wait(5))
            other.execute('COMMIT')
            thread.join(15)
        self.assertFalse(thread.is_alive())
        self.assertTrue(os.path.isfile(path))

    def test_unreadable_folder_is_only_logged(self):
        self.stored_recording()
        with mock.patch.object(os, 'scandir', side_effect=PermissionError):
            self.assertEqual(self.clean(), 'trainingsdaten cleanup failed: PermissionError\n')

    def test_locked_database_is_only_logged(self):
        self.stored_recording()
        orphan = self.put('2000-01-01', '999_cam1.jpg')
        other = sqlite3.connect(self.db, isolation_level=None)
        self.addCleanup(other.close)
        real_db = self.app.db

        def impatient_db():
            db = real_db()
            db.execute('PRAGMA busy_timeout=0')
            return db

        other.execute('BEGIN IMMEDIATE')
        with mock.patch.object(self.app, 'db', impatient_db):
            self.assertEqual(self.clean(), 'trainingsdaten cleanup failed: OperationalError\n')
        self.assertTrue(os.path.isfile(orphan))

    def test_row_with_an_unusable_time_is_only_logged(self):
        self.stored_recording()
        orphan = self.put('2000-01-01', '999_cam1.jpg')
        db = sqlite3.connect(self.db, isolation_level=None)
        self.addCleanup(db.close)
        for unusable, error in (('x', 'TypeError'), (10 ** 18, 'ValueError')):
            with self.subTest(error):
                db.execute('UPDATE td_aufnahmen SET zeit=?', (unusable,))
                self.assertEqual(self.clean(), f'trainingsdaten cleanup failed: {error}\n')
        self.assertTrue(os.path.isfile(orphan))

    def test_file_that_cannot_be_removed_is_logged_and_the_others_go(self):
        _, valid = self.stored_recording()
        stuck, other = self.put('2000-01-01', '998_cam1.jpg'), self.put('2000-01-01', '999_cam1.jpg')
        real_remove = os.remove

        def remove(path):
            if path == stuck:
                raise PermissionError
            real_remove(path)

        with mock.patch.object(os, 'remove', remove):
            log = self.clean()
        self.assertEqual(self.files(), sorted(valid + [stuck]))
        self.assertIn('id=998 kamera=1: PermissionError', log)
        self.assertNotIn(other, self.files())


class TestPendingDeletions(TdBase):
    """A deletion is listed in the same transaction that removes the rows, and leaves the list once its files are gone."""

    DAY_START = 946684800000   # the first millisecond of a UTC day

    def setUp(self):
        super().setUp()
        self.consent(self.host)

    def store(self, count, time_ms=DAY_START):
        """Rows of the host with one image each, without the upload limits."""
        db = self.app.db()
        try:
            for _ in range(count):
                id_ = db.execute("INSERT INTO td_aufnahmen(konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes) "
                                 "VALUES('wirt', 'wirt', ?, 'x01', 1, '[]', '[]', 0, 1)", (time_ms,)).lastrowid
                self.app.trainingsdaten.write_file(self.image(id_, time_ms), JPEG)
        finally:
            db.close()

    def image(self, id_, time_ms=DAY_START):
        return os.path.join(self.td_dir, self.app.trainingsdaten.rel_path(time_ms, id_, 1))

    def list_entry(self, id_, time_ms):
        db = self.app.db()
        try:
            db.execute('INSERT INTO td_loeschungen(id, zeit) VALUES(?,?)', (id_, time_ms))
        finally:
            db.close()

    def pending(self):
        return sorted(tuple(row) for row in self.rows('SELECT id, zeit FROM td_loeschungen'))

    def pending_ids(self):
        return [row['id'] for row in self.rows('SELECT id FROM td_loeschungen ORDER BY id')]

    def list_numbers(self, count, time_ms=DAY_START):
        """Entries with the ids 1 to count, without files."""
        db = self.app.db()
        try:
            db.execute('BEGIN')
            db.executemany('INSERT INTO td_loeschungen(id, zeit) VALUES(?,?)', [(id_, time_ms) for id_ in range(1, count + 1)])
            db.execute('COMMIT')
        finally:
            db.close()

    def list_files_only(self, *ids, time_ms=DAY_START):
        for id_ in ids:
            self.app.trainingsdaten.write_file(self.image(id_, time_ms), JPEG)

    def list_files(self, *ids):
        """Entries with one image each."""
        self.list_files_only(*ids)
        for id_ in ids:
            self.list_entry(id_, self.DAY_START)

    def complete_with_pause(self, between):
        """Runs the listed deletions; `between(seconds)` stands for the time between two batches."""
        with mock.patch.object(time, 'sleep', between):
            self.app.trainingsdaten.complete_deletions()

    def delete(self):
        with mock.patch('sys.stderr', new_callable=io.StringIO):
            st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.host)
        return st, j

    def delete_account(self):
        db = self.app.db()
        try:
            self.app.trainingsdaten.delete_account(db, 'wirt')
        finally:
            db.close()

    def test_files_left_by_an_interrupted_deletion_go_at_the_next_start(self):
        for way, delete in (('button', self.delete), ('account', self.delete_account)):
            with self.subTest(way):
                self.store(25)
                with mock.patch.object(trainingsdaten.TrainingData, 'remove_files', side_effect=OSError('gone')), \
                        mock.patch('sys.stderr', new_callable=io.StringIO):
                    delete()
                self.assertEqual((len(self.rows()), len(self.files()), len(self.pending())), (0, 25, 25))
                self.start_service()
                self.assertEqual((self.files(), self.pending()), ([], []))

    def test_failure_after_the_commit_still_answers_with_the_count(self):
        self.store(2)
        with mock.patch.object(trainingsdaten.TrainingData, 'remove_files', side_effect=OSError('gone')):
            self.assertEqual(self.delete(), (200, {'geloescht': 2}))

    def test_finished_deletion_leaves_no_entry(self):
        for way, delete in (('button', self.delete), ('account', self.delete_account)):
            with self.subTest(way):
                self.store(2)
                delete()
                self.assertEqual((self.files(), self.pending()), ([], []))

    def test_failed_commit_of_a_deletion_leaves_no_entry(self):
        self.store(2)
        db = self.app.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            self.app.trainingsdaten.delete_account_rows(db, 'wirt')
            db.execute('ROLLBACK')
        finally:
            db.close()
        self.assertEqual((len(self.rows()), self.pending()), (2, []))

    def test_file_that_cannot_be_removed_keeps_its_entry_for_the_next_start(self):
        self.store(2)
        _, second = (row['id'] for row in self.rows())
        stuck, real_remove = self.image(second), os.remove

        def remove(path):
            if path == stuck:
                raise PermissionError
            real_remove(path)

        with mock.patch.object(os, 'remove', remove):
            self.assertEqual(self.delete(), (200, {'geloescht': 2}))
        self.assertEqual((self.files(), self.pending()), ([stuck], [(second, self.DAY_START)]))
        self.start_service()
        self.assertEqual((self.files(), self.pending()), ([], []))

    def test_entry_never_removes_files_of_a_row_with_the_same_id_and_day(self):
        self.store(1)
        id_ = self.rows()[0]['id']
        self.list_entry(id_, self.DAY_START + 86399999)   # the last millisecond of the same day
        self.start_service()
        self.assertEqual((self.files(), self.pending()), ([self.image(id_)], []))

    def test_entry_of_another_day_removes_its_files_although_the_id_has_a_row(self):
        self.store(1)
        id_ = self.rows()[0]['id']
        earlier = self.DAY_START - 1   # the last millisecond of the day before
        self.app.trainingsdaten.write_file(self.image(id_, earlier), JPEG)
        self.list_entry(id_, earlier)
        self.app.trainingsdaten.complete_deletions()   # alone: the orphan cleanup of a start would remove the file as well
        self.assertEqual((self.files(), self.pending()), ([self.image(id_)], []))

    def test_locked_database_keeps_the_list_and_is_only_logged(self):
        self.list_entry(7, self.DAY_START)
        other = sqlite3.connect(self.db, isolation_level=None)
        self.addCleanup(other.close)
        real_db = self.app.db

        def impatient_db():
            db = real_db()
            db.execute('PRAGMA busy_timeout=0')
            return db

        other.execute('BEGIN IMMEDIATE')
        with mock.patch.object(self.app, 'db', impatient_db), mock.patch('sys.stderr', new_callable=io.StringIO) as log:
            self.app.trainingsdaten.complete_deletions()
        self.assertEqual(log.getvalue(), 'trainingsdaten deletion failed: OperationalError\n')
        self.assertEqual(self.pending(), [(7, self.DAY_START)])

    def test_unusable_entry_is_only_logged_and_does_not_stop_the_start(self):
        os.makedirs(self.td_dir)
        for unusable, error in (('x', 'TypeError'), (10 ** 18, 'ValueError'), (float('inf'), 'OverflowError')):
            with self.subTest(error):
                self.list_entry(7, unusable)
                log = self.start_service()
                self.assertIn(f'trainingsdaten unusable entry id=7 zeit={unusable!r}: {error}\n', log)
                self.assertIn(f'trainingsdaten cleanup failed: {error}\n', log)
                self.assertEqual(self.pending(), [(7, unusable)])
                db = self.app.db()
                try:
                    db.execute('DELETE FROM td_loeschungen')
                finally:
                    db.close()

    def test_unusable_entries_stay_and_the_others_are_finished(self):
        unusable = [(2, 'x', 'TypeError'), (3, 10 ** 18, 'ValueError'), (4, float('inf'), 'OverflowError'), (5, 1e20, 'OSError'),
                    ('y', self.DAY_START, 'ValueError')]
        self.list_files(1, 9)
        for id_, time_ms, _ in unusable:
            self.list_entry(id_, time_ms)
        with mock.patch('sys.stderr', new_callable=io.StringIO) as log:
            self.app.trainingsdaten.complete_deletions()
        self.assertEqual(self.files(), [])
        self.assertEqual(self.pending_ids(), [2, 3, 4, 5, 'y'])
        for id_, time_ms, error in unusable:
            self.assertIn(f'unusable entry id={id_!r} zeit={time_ms!r}: {error}\n', log.getvalue())

    def test_the_list_is_searched_by_its_key(self):
        plan = self.rows('EXPLAIN QUERY PLAN DELETE FROM td_loeschungen WHERE id=1 AND zeit=1')
        steps = ' '.join(row['detail'] for row in plan)
        self.assertIn('USING PRIMARY', steps)

    def test_a_recording_that_is_on_the_list_already_is_deleted_without_error(self):
        self.store(1)
        self.list_entry(self.rows()[0]['id'], self.DAY_START)
        self.assertEqual(self.delete(), (200, {'geloescht': 1}))
        self.assertEqual((self.files(), self.pending()), ([], []))

    def test_a_long_list_goes_in_batches_and_other_writers_get_in_between(self):
        self.list_numbers(1101)
        self.list_files_only(1, 2, 600, 1101)
        stuck, real_remove, pauses = self.image(2), os.remove, []

        def remove(path):
            if path == stuck:
                raise PermissionError
            real_remove(path)

        def between(seconds):
            other = sqlite3.connect(self.db, timeout=0, isolation_level=None)
            try:
                other.execute('BEGIN IMMEDIATE')   # raises if the lock is still held
                pauses.append((seconds >= 0.1, other.execute('SELECT COUNT(*) FROM td_loeschungen').fetchone()[0]))
            finally:
                other.close()

        with mock.patch.object(os, 'remove', remove), mock.patch('sys.stderr', new_callable=io.StringIO):
            self.complete_with_pause(between)
        self.assertEqual(pauses, [(True, 602), (True, 102)])   # the entry that stays is not read again
        self.assertEqual((self.files(), self.pending_ids()), ([stuck], [2]))

    def test_stopped_between_two_batches_the_next_start_finishes(self):
        self.list_numbers(501)
        self.list_files_only(1, 501)

        class Stopped(BaseException):
            pass

        def between(seconds):
            raise Stopped

        with self.assertRaises(Stopped):
            self.complete_with_pause(between)
        self.assertEqual((self.files(), self.pending_ids()), ([self.image(501)], [501]))
        self.start_service()
        self.assertEqual((self.files(), self.pending()), ([], []))

    def test_an_upload_between_two_batches_keeps_its_images(self):
        now = api.jetzt()
        self.list_numbers(1101, now)
        self.list_files_only(601, time_ms=now)
        db = self.app.db()
        try:   # the newest row has the id 600, so the next upload takes 601 from the second batch
            db.execute("INSERT INTO td_aufnahmen(id, konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes) "
                       "VALUES(600, 'lena', 'lena', ?, 'x01', 1, '[]', '[]', 0, 1)", (self.DAY_START,))
        finally:
            db.close()
        uploads = []

        def between(seconds):
            if not uploads:
                uploads.append(self.record(bilder=[b64(JPEG)])[:2])

        with mock.patch.object(api, 'jetzt', return_value=now):
            self.complete_with_pause(between)
        self.assertEqual(uploads, [(201, {'id': 601})])
        self.assertEqual((self.files(), self.pending()), ([self.image(601, now)], []))

    def test_two_deletions_at_once_finish_the_list_without_error(self):
        self.list_numbers(1101)
        self.list_files_only(1, 600, 1101)
        nested = []

        def between(seconds):
            if not nested:
                nested.append(True)
                self.app.trainingsdaten.complete_deletions()

        with mock.patch('sys.stderr', new_callable=io.StringIO) as log:
            self.complete_with_pause(between)
        self.assertEqual((nested, log.getvalue(), self.files(), self.pending()), ([True], '', [], []))

    def test_without_the_image_folder_every_entry_stays_until_it_is_back(self):
        self.store(2)
        away = self.td_dir + '-away'
        os.rename(self.td_dir, away)
        with mock.patch('sys.stderr', new_callable=io.StringIO) as log:
            st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.host)
        self.assertEqual((st, j, len(self.pending())), (200, {'geloescht': 2}, 2))
        self.assertIn('trainingsdaten deletion failed: FileNotFoundError\n', log.getvalue())
        self.assertIn('trainingsdaten deletion failed: FileNotFoundError\n', self.start_service())
        self.assertEqual(len(self.pending()), 2)
        os.rename(away, self.td_dir)
        self.app.trainingsdaten.complete_deletions()
        self.assertEqual((self.files(), self.pending()), ([], []))

    def test_new_installation_without_images_starts_and_deletes_without_complaint(self):
        self.assertNotIn('failed', self.start_service())
        with mock.patch('sys.stderr', new_callable=io.StringIO) as log:
            self.app.trainingsdaten.complete_deletions()
            self.delete_account()
        self.assertEqual(log.getvalue(), '')
        self.assertFalse(os.path.exists(self.td_dir))

    def test_the_purge_loop_finishes_listed_deletions_although_the_purge_fails(self):
        self.list_files(1)
        stop = threading.Event()
        stop.set()   # one round
        with mock.patch.object(self.app, 'purge_due', side_effect=RuntimeError('purge broke')), \
                mock.patch('sys.stderr', new_callable=io.StringIO) as log:
            api.purge_loop(self.app, stop, 60)
        self.assertEqual((self.files(), self.pending()), ([], []))
        self.assertIn('RuntimeError: purge broke', log.getvalue())

    def test_a_failing_deletion_run_is_logged_and_the_purge_loop_goes_on(self):
        stop, second_round, rounds = threading.Event(), threading.Event(), []

        def fail_once():
            rounds.append(True)
            if len(rounds) == 1:
                raise RuntimeError('deletion broke')
            second_round.set()

        with mock.patch.object(self.app.trainingsdaten, 'complete_deletions', fail_once), \
                mock.patch('sys.stderr', new_callable=io.StringIO) as log:
            loop = threading.Thread(target=api.purge_loop, args=(self.app, stop, 0.01), daemon=True)
            loop.start()
            went_on = second_round.wait(5)
            stop.set()
            loop.join(5)
        self.assertTrue(went_on)
        self.assertIn('RuntimeError: deletion broke', log.getvalue())

    def test_a_leftover_that_cannot_be_removed_stops_the_upload_and_keeps_the_entry(self):
        now = api.jetzt()
        self.list_entry(1, now)   # the table is empty: the upload takes the id 1
        stuck = os.path.join(self.td_dir, self.app.trainingsdaten.rel_path(now, 1, 3))
        self.app.trainingsdaten.write_file(stuck, JPEG)
        real_remove = os.remove

        def remove(path):
            if path == stuck:
                raise PermissionError
            real_remove(path)

        with mock.patch.object(api, 'jetzt', return_value=now), mock.patch('sys.stderr', new_callable=io.StringIO):
            with mock.patch.object(os, 'remove', remove):
                self.assertEqual(self.record(bilder=[b64(JPEG)] * 2)[0], 500)
            self.assertEqual((self.rows(), self.files(), self.pending()), ([], [stuck], [(1, now)]))
            self.assertEqual(self.record(bilder=[b64(JPEG)] * 2)[0], 201)   # removable again
        self.assertEqual((len(self.files()), self.pending()), (2, []))

    def test_listed_files_are_removed_under_the_write_lock(self):
        real_remove = trainingsdaten.TrainingData.remove_files
        locked = []

        def remove_and_probe(this, rows):
            other = sqlite3.connect(self.db, timeout=0, isolation_level=None)
            try:
                other.execute('BEGIN IMMEDIATE')
                locked.append(False)   # an upload could take a freed id and lose its new files
            except sqlite3.OperationalError:
                locked.append(True)
            finally:
                other.close()
            return real_remove(this, rows)

        self.store(1)
        with mock.patch.object(trainingsdaten.TrainingData, 'remove_files', remove_and_probe):
            self.delete()
        self.assertEqual((locked, self.files()), ([True], []))

    def test_old_database_gets_the_list_at_start(self):
        db = self.app.db()
        try:
            db.execute('DROP TABLE td_loeschungen')
            self.app.trainingsdaten.migriere(db)
        finally:
            db.close()
        self.assertEqual(self.pending(), [])


class TestDeleteAndExport(TdBase):
    def prepare(self):
        self.connect_guest()
        self.consent(self.host)
        self.consent(self.lena)
        self.assertEqual(self.record()[0], 201)                    # Thrower wirt
        self.assertEqual(self.record(spieler='lena')[0], 201)      # Thrower guest, uploader wirt
        self.assertEqual(self.record(cookie=self.lena, spieler='lena')[0], 201)
        self.assertEqual(len(self.files()), 9)

    def test_delete_removes_thrower_and_uploader(self):
        self.prepare()
        st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.lena)
        self.assertEqual((st, j), (200, {'geloescht': 2}))   # two as thrower; the one as uploader does not belong to wirt as thrower
        self.assertEqual(len(self.files()), 3 * len(self.rows()))
        st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.host)
        self.assertEqual((st, j), (200, {'geloescht': 1}))
        self.assertEqual((self.rows(), self.files()), ([], []))
        self.assertTrue(self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)[1]['an'])   # Consent stays

    def test_count_is_what_delete_removes(self):
        self.prepare()
        # wirt: own throw and the upload of lena' throw; lena: thrower of two, one of them from the board of wirt
        for cookie, expected in ((self.host, 2), (self.lena, 2)):
            self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=cookie)[1]['anzahl'], expected)
        st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.host)
        self.assertEqual((st, j['geloescht']), (200, 2))
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)[1]['anzahl'], 0)
        self.assertEqual(self.req('GET', '/api/ich/trainingsdaten', cookie=self.lena)[1]['anzahl'], 1)

    def test_status_counts_the_recordings_without_loading_them(self):
        self.prepare()
        statements, real_db = [], api.App.db

        def traced_db(app):
            db = real_db(app)
            db.set_trace_callback(statements.append)
            return db

        with mock.patch.object(api.App, 'db', traced_db):
            st, j, _ = self.req('GET', '/api/ich/trainingsdaten', cookie=self.host)
        self.assertEqual((st, j['anzahl']), (200, 2))
        on_recordings = [sql for sql in statements if 'td_aufnahmen' in sql or 'td_eigene' in sql]
        self.assertEqual([sql.startswith('SELECT COUNT(*)') for sql in on_recordings], [True], on_recordings)

    def test_delete_removes_files_only_after_commit(self):
        self.prepare()
        seen = []
        original = trainingsdaten.TrainingData.remove_files

        def check_rows(this, rows):
            seen.append(len(self.rows('SELECT * FROM td_aufnahmen')))   # second connection: sees only what is committed
            return original(this, rows)
        with mock.patch.object(trainingsdaten.TrainingData, 'remove_files', check_rows):
            st, j, _ = self.req('DELETE', '/api/ich/trainingsdaten', cookie=self.host)
        self.assertEqual((st, j), (200, {'geloescht': 2}))   # Recordings with wirt as thrower or uploader
        self.assertEqual(seen, [1])   # only the recording of the guest is left: the deletion was committed when the files were removed
        self.assertEqual(len(self.files()), 3)   # Images of the remaining recording

    def test_account_deletion_removes_files(self):
        self.prepare()
        db = self.app.db()
        try:
            self.app.trainingsdaten.delete_account(db, 'wirt')
        finally:
            db.close()
        self.assertEqual([z['spieler'] for z in self.rows()], ['lena'])   # only the recording wirt was not involved in
        self.assertEqual(len(self.files()), 3)
        self.assertEqual(self.rows('SELECT * FROM td_einwilligung')[0]['konto'], 'lena')

    def test_consent_goes_away_with_the_account(self):
        self.consent(self.host)
        db = self.app.db()
        try:
            db.execute("DELETE FROM konten WHERE name='wirt'")
        finally:
            db.close()
        self.assertEqual(self.rows('SELECT * FROM td_einwilligung'), [])

    def test_export_without_names(self):
        self.prepare()
        with tempfile.TemporaryDirectory() as target_dir:
            db = self.app.db()
            try:
                self.assertEqual(self.app.trainingsdaten.export(db, target_dir), 3)
            finally:
                db.close()
            raw = open(os.path.join(target_dir, 'labels.jsonl'), encoding='utf-8').read()
            for name in ('wirt', 'lena', 'Wirt', 'Lena'):
                self.assertNotIn(name, raw)
            rows = [json.loads(z) for z in raw.splitlines()]
            self.assertEqual([z['spieler'] for z in rows], [1, 2, 2])   # running number per player
            self.assertEqual(set(rows[0]), {'id', 'zeit', 'spieler', 'wurf_nr', 'bm', 'final', 'korrigiert', 'quelle', 'aufnahme', 'bilder'})   # no spiel
            self.assertRegex(rows[0]['zeit'], r'\d{4}-\d{2}-\d{2}')   # only the day
            self.assertEqual(os.stat(os.path.join(target_dir, 'labels.jsonl')).st_mode & 0o777, 0o640)
            self.assertEqual(os.stat(os.path.join(target_dir, rows[0]['bilder'][0])).st_mode & 0o777, 0o640)
            self.assertEqual(len(rows[0]['bilder']), 3)
            self.assertEqual(open(os.path.join(target_dir, rows[0]['bilder'][0]), 'rb').read(), self.app.trainingsdaten.reencode(JPEG, 0))
            self.assertEqual(len(os.listdir(os.path.join(target_dir, 'bilder'))), 9)

    def exported_ids(self):
        db = self.app.db()
        try:
            with tempfile.TemporaryDirectory() as target_dir:
                self.app.trainingsdaten.export(db, target_dir)
                with open(os.path.join(target_dir, 'labels.jsonl'), encoding='utf-8') as f:
                    return [json.loads(line)['id'] for line in f]
        finally:
            db.close()

    def assert_withdrawal_takes_out_for_good(self, account, remaining):
        """Withdrawal takes recordings out of the export, a new consent does not bring them back, and no file is deleted."""
        self.prepare()
        self.consent(account, enabled=False)
        self.assertEqual(self.exported_ids(), remaining)
        self.consent(account)
        self.assertEqual(self.exported_ids(), remaining)
        self.assertEqual(len(self.files()), 9)

    def test_withdrawal_of_the_thrower_takes_recordings_out_of_the_export(self):
        self.assert_withdrawal_takes_out_for_good(self.lena, [1])

    def test_withdrawal_of_the_uploader_takes_recordings_out_of_the_export(self):
        self.assert_withdrawal_takes_out_for_good(self.host, [3])

    def test_consent_to_the_new_text_does_not_cover_recordings_made_under_the_old_one(self):
        self.prepare()
        db = self.app.db()
        try:
            db.execute('UPDATE td_einwilligung SET fassung=1')
        finally:
            db.close()
        self.consent(self.host)
        self.consent(self.lena)
        self.assertEqual(self.exported_ids(), [])

    def test_log_names_the_consent_version_that_was_given(self):
        # The withdrawal deletes the row; the log is then the only proof of the text that applied to earlier exports.
        lines = []
        with mock.patch.object(api.Handler, 'protokoll', lambda handler, line: lines.append(line)):
            self.consent(self.host)
        self.assertTrue(any(f' an fassung={trainingsdaten.TD_VERSION} ' in line for line in lines), lines)

    def test_repeated_consent_keeps_the_recordings_in_the_export(self):
        self.prepare()
        self.consent(self.host)
        self.assertEqual(self.exported_ids(), [1, 2, 3])

    def exported_ids_with_an_old_consent_version(self, name):
        db = self.app.db()
        try:
            db.execute('UPDATE td_einwilligung SET fassung=1 WHERE konto=?', (name,))
        finally:
            db.close()
        return self.exported_ids()

    def test_old_consent_version_of_the_thrower_stays_out_of_the_export(self):
        self.prepare()
        self.assertEqual(self.exported_ids_with_an_old_consent_version('lena'), [1])   # 2: thrown by lena on the board of wirt

    def test_old_consent_version_of_the_uploader_stays_out_of_the_export(self):
        self.prepare()
        self.assertEqual(self.exported_ids_with_an_old_consent_version('wirt'), [3])   # 2: thrown by lena on the board of wirt

    def test_export_command(self):
        self.prepare()
        with tempfile.TemporaryDirectory() as target_dir, mock.patch.dict(os.environ, {'DARTS_DB': self.db}), \
                mock.patch('sys.stdout', new_callable=io.StringIO) as buf:
            self.assertEqual(api.main(['trainingsdaten-export', target_dir]), 0)
            self.assertIn('3 Aufnahme(n)', buf.getvalue())
            self.assertTrue(os.path.isfile(os.path.join(target_dir, 'labels.jsonl')))


if __name__ == '__main__':
    unittest.main()
