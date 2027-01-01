# SPDX-License-Identifier: AGPL-3.0-or-later
"""Donate training data for the darts API: camera images from the board (up to 3 JPEG) with the throw result. Standard library and Pillow.

Purpose: to train an own dart detection later. Only data with explicit consent per account exists (td_einwilligung,
bound to one text version: TD_VERSION). The account on the board (uploader) may upload for itself or for a guest with an active
approval (gast.py), provided the thrower has consented too. Images lie as files in the folder DARTS_TD_DIR (default: next to the DB), never
in SQLite; the table td_aufnahmen holds labels only. Paths arise only from server values (date, id, camera number).
Revoking consent and deleting the own recordings are separate steps (DELETE /ich/trainingsdaten).
Images are never stored raw: the server decodes every image with Pillow (pixel limit, at most TD_DECODE_PARALLEL at once) and
re-encodes it as JPEG without EXIF, XMP, ICC and comments; only these re-encoded bytes are stored and counted.
The total usage is carried by the table td_summe (one row); the recording computes with it instead of SUM(bytes) over all rows.

Mounted in darts_api.py via App.trainingsdaten = TrainingData(app, Fehler, now, throw_shape_ok) and
Handler.dispatch → app.trainingsdaten.dispatch(handler, db, me, method, path, q). All times in the DB are milliseconds.
Export for training: `darts_api.py trainingsdaten-export <zielordner>` (without account and player names).
"""
import base64
import binascii
import datetime
import io
import json
import os
import re
import shutil
import sqlite3
import sys
import threading
import time

try:  # Pillow is a Debian package (as in api/profil.py); without Pillow the server accepts no training images
    from PIL import Image
except Exception:  # noqa: BLE001
    Image = None

TD_PATH = '/trainingsdaten'
# Version of the consent text; a new version needs new consent. Version 2 also means that the box "at least 16, or my parents
# agree" was ticked (set_consent requires age_confirmed), so no separate column is kept.
TD_VERSION = 2
CONSENT_OUTDATED = 'Der Einwilligungstext hat sich geändert, bitte die aktuelle Fassung lesen und neu zustimmen.'
TD_IMAGE_MAX = 1536 * 1024             # per image (decoded) at most 1.5 MB
TD_IMAGES_MAX = 3                     # Cameras on the board
TD_SOURCES = ('bm', 'opendarts')      # detection that delivered the throw; the first one is assumed if the field is missing
TD_MAX_BODY = 6 * 1024 * 1024 + 16 * 1024   # only for POST /trainingsdaten: 3 images as Base64 (3 * 2 MB) plus JSON frame
TD_DAY_MAX = 3000                     # Recordings per uploader in rolling 24 h
TD_DAY_DURATION = 24 * 3600 * 1000
TD_SPACE_MAX = 20 * 1024 ** 3         # Sum of all images; above it 507
TD_DAY_BYTES = 500 * 1024 ** 2        # Image bytes per uploader in rolling 24 h; above it 429
TD_NEW_DAYS = 7                       # for this long after registration the smaller daily quota applies
TD_DAY_BYTES_NEW = 50 * 1024 ** 2     # Image bytes per uploader and 24 h in the first TD_NEW_DAYS days (a throwaway account hardly fills any space this way)
TD_PIXEL_MAX = 1920 * 1080            # Pixels per image, checked from the header before anything is decoded. The page requests 1280 x 720
                                      # (assets/trainingsdaten.js, 0.9 MP); Full HD leaves room for other cameras, but stays at about 6 MB per image in memory.
TD_SIDE_MIN = 16                     # smallest edge length
TD_JPEG_QUALITY = 92                # Re-encoding: the source is already JPEG (quality of the external detection unknown). At 92 the extra error of the
                                      # second encoding stays small against the camera noise, dart shaft and ring edges stay sharp; below that it gets
                                      # softer, above (95+) the file grows strongly without visible gain.
TD_DECODE_PARALLEL = 2              # simultaneous decode/encode runs (a Full HD image occupies about 6 MB decoded, more with copies)
TD_REENCODED_MAX = 2 * 1024 * 1024    # Upper limit per image after re-encoding (a Full HD JPEG at quality 92 has 0.3 to 1 MB)
TD_QUALITIES = (TD_JPEG_QUALITY, 80, 65)   # if the result gets too large, it goes down step by step; if even the last step does not fit: 413
TD_DECODE_WAIT = 2.0               # Seconds to wait for a free slot, then 429
TD_CONCURRENT = 3                   # simultaneous uploads in total (memory: up to 6 MB body each); others get 503
TD_FAIL_WINDOW = 3600               # Seconds: window of the failure counter (limit: App.td_fail_max, TD_FEHL_MAX in darts_api.py)
TD_PER_MINUTE = 30                    # Recordings per account and minute; above it 429
TD_FREE_MIN = 5 * 1024 ** 3           # free disk space that must remain after a recording; otherwise 507
TD_FILE_MODE = 0o640
TD_DIR_MODE = 0o750
TD_CRASH_ORPHANS_MAX = 3            # A crash during an upload leaves at most one recording without a row (files are written under the write lock),
                                      # and deletions are listed in td_loeschungen. More files without row and entry point to a wrong or restored
                                      # database: then nothing is removed
TD_DELETE_BATCH = 500               # listed deletions per transaction
TD_DELETE_PAUSE = 0.11              # seconds without the lock between two batches: SQLite's busy handler sleeps up to 0.1 s between two tries,
                                      # so a waiting writer gets in
GAME_RE = re.compile(r'[a-z0-9]{1,20}')
DAY_RE = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}')     # day folder and file name as rel_path builds them
IMAGE_RE = re.compile(r'([1-9][0-9]*)_cam([1-9])\.jpg')
JPEG_START = b'\xff\xd8\xff'
JPEG_END = b'\xff\xd9'
TD_CLEANUP_ERRORS = (OSError, sqlite3.Error, TypeError, ValueError, OverflowError)   # folder, lock, or a row with an unusable time
TD_ENTRY_ERRORS = (TypeError, ValueError, OverflowError, OSError)   # building a path from an unusable id or time (OSError: gmtime)


class TrainingData:
    def __init__(self, app, error_class, now, throw_shape_ok):
        self.app, self.F, self.now, self.throw_shape_ok = app, error_class, now, throw_shape_ok
        self.slots = threading.BoundedSemaphore(TD_CONCURRENT)
        self.decode_slots = threading.BoundedSemaphore(TD_DECODE_PARALLEL)
        self.decoding = set()   # Accounts with a decode in progress: at most one slot per account
        self.decode_lock = threading.Lock()

    # ----- Database and files -----
    def migriere(self, db):
        db.executescript('''
        CREATE TABLE IF NOT EXISTS td_einwilligung(konto TEXT PRIMARY KEY REFERENCES konten(name) ON DELETE CASCADE,
          seit INTEGER NOT NULL, fassung INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS td_aufnahmen(id INTEGER PRIMARY KEY, konto TEXT NOT NULL, spieler TEXT NOT NULL, zeit INTEGER NOT NULL,
          spiel TEXT NOT NULL, wurf_nr INTEGER NOT NULL, bm TEXT NOT NULL, final TEXT NOT NULL, korrigiert INTEGER NOT NULL, bytes INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS td_aufnahmen_spieler ON td_aufnahmen(spieler);
        CREATE TABLE IF NOT EXISTS td_summe(id INTEGER PRIMARY KEY CHECK(id=1), bytes INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS td_loeschungen(id INTEGER NOT NULL, zeit INTEGER NOT NULL, PRIMARY KEY(id, zeit))
          WITHOUT ROWID;
        DROP INDEX IF EXISTS td_aufnahmen_konto_zeit;
        CREATE INDEX IF NOT EXISTS td_aufnahmen_konto_zeit_bytes ON td_aufnahmen(konto, zeit, bytes);
        CREATE VIEW IF NOT EXISTS td_eigene AS SELECT spieler AS name, id, zeit, bytes FROM td_aufnahmen
          UNION ALL SELECT konto, id, zeit, bytes FROM td_aufnahmen WHERE konto<>spieler;''')
        # Check and change under one lock: the service and a command line call may start at the same moment.
        db.execute('BEGIN IMMEDIATE')
        try:
            self.add_missing_columns(db)
            # Recompute once from the rows at start: heals any deviation (crash between deleting and the counter value). Never in the request path.
            db.execute('INSERT INTO td_summe(id, bytes) VALUES(1, (SELECT COALESCE(SUM(bytes), 0) FROM td_aufnahmen)) '
                       'ON CONFLICT(id) DO UPDATE SET bytes=excluded.bytes')
            db.execute('COMMIT')
        except Exception:
            db.execute('ROLLBACK')
            raise

    @staticmethod
    def add_missing_columns(db):
        columns = {z[1] for z in db.execute('PRAGMA table_info(td_aufnahmen)')}
        # Detection that delivered the throw. A column with a default: the previous API version keeps inserting without it.
        if 'quelle' not in columns:
            db.execute("ALTER TABLE td_aufnahmen ADD COLUMN quelle TEXT NOT NULL DEFAULT 'bm'")
        if 'aufnahme' not in columns:
            db.execute("ALTER TABLE td_aufnahmen ADD COLUMN aufnahme TEXT NOT NULL DEFAULT ''")

    def folder(self):
        return os.environ.get('DARTS_TD_DIR') or os.path.join(os.path.dirname(os.path.abspath(self.app.db_path)), 'trainingsdaten')

    @staticmethod
    def date_of(time_ms):
        return datetime.datetime.fromtimestamp(time_ms / 1000, datetime.timezone.utc).strftime('%Y-%m-%d')

    @staticmethod
    def rel_path(time_ms, id_, camera):
        """Relative path in the storage folder; only from numbers the server created itself."""
        return f'{TrainingData.date_of(time_ms)}/{int(id_)}_cam{int(camera)}.jpg'

    def write_file(self, path, data):
        os.makedirs(os.path.dirname(path), mode=TD_DIR_MODE, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, TD_FILE_MODE)
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
        os.chmod(path, TD_FILE_MODE)

    def image_paths(self, row):
        """The image paths of one row or entry (id, zeit); None, with a log line, if its id or time gives no path."""
        base = self.folder()
        try:
            return [os.path.join(base, self.rel_path(row['zeit'], row['id'], camera)) for camera in range(1, TD_IMAGES_MAX + 1)]
        except TD_ENTRY_ERRORS as err:
            print(f"trainingsdaten unusable entry id={row['id']!r:.20} zeit={row['zeit']!r:.20}: {err.__class__.__name__}",
                  file=sys.stderr)
            return None

    def remove_files(self, rows):
        """Deletes the image files of the rows (id, zeit) and empty day folders. Missing files are no error. Returns the rows of which a
        file could not be removed, or whose id or time gives no path."""
        days, stuck = set(), []
        for z in rows:
            paths = self.image_paths(z)
            if paths is None:
                stuck.append(z)
                continue
            gone = [self.remove_file(path, z['id'], camera) for camera, path in enumerate(paths, 1)]
            if not all(gone):
                stuck.append(z)
            days.add(os.path.dirname(paths[0]))
        self.remove_empty_days(days)
        return stuck

    @staticmethod
    def remove_file(path, id_, camera):
        """True if the file is gone."""
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
        except OSError as err:   # keep removing the other files and leave a trace for ops
            print(f'trainingsdaten datei nicht geloescht id={int(id_)} kamera={camera}: {err.__class__.__name__}', file=sys.stderr)
            return False
        return True

    def complete_deletions(self):
        """Removes the files of every deletion on the list td_loeschungen and then its entry; runs after each deletion, at service start
        and with the hourly purge, so that an interrupted deletion is finished. In batches, each under the write lock (no upload can take
        one of its ids meanwhile), with a pause for other writers in between. A failure is only logged, because the rows are committed
        already; the entries stay."""
        try:
            db = self.app.db()
            try:
                after = (float('-inf'), 0)   # before every entry
                while after:
                    db.execute('BEGIN IMMEDIATE')
                    after = self.remove_listed_batch(db, after)
                    db.execute('COMMIT')
                    if after:
                        time.sleep(TD_DELETE_PAUSE)
            finally:
                db.close()
        except TD_CLEANUP_ERRORS as err:
            print(f'trainingsdaten deletion failed: {err.__class__.__name__}', file=sys.stderr)

    def remove_listed_batch(self, db, after):
        """One batch of complete_deletions, under its lock: the entries behind the key `after` (id, zeit), so that an entry that stays is
        not read again. An entry whose id has a row of the same day again only leaves the list. Without the image folder nothing is
        known about the files: then every entry stays. Returns the key to continue behind, None after the last batch."""
        listed = db.execute('SELECT id, zeit, EXISTS(SELECT 1 FROM td_aufnahmen a WHERE a.id=l.id AND a.zeit/?=l.zeit/?) AS reused '
                            'FROM td_loeschungen l WHERE (id, zeit) > (?, ?) ORDER BY id, zeit LIMIT ?',
                            (TD_DAY_DURATION, TD_DAY_DURATION, *after, TD_DELETE_BATCH)).fetchall()
        if listed and not os.path.isdir(self.folder()):
            raise FileNotFoundError('image folder missing')
        stuck = {(z['id'], z['zeit']) for z in self.remove_files([z for z in listed if not z['reused']])}
        db.executemany('DELETE FROM td_loeschungen WHERE id=? AND zeit=?',
                       [(z['id'], z['zeit']) for z in listed if (z['id'], z['zeit']) not in stuck])
        if len(listed) < TD_DELETE_BATCH:
            return None
        return listed[-1]['id'], listed[-1]['zeit']

    @staticmethod
    def remove_empty_days(days):
        for day in days:
            try:
                os.rmdir(day)
            except OSError:   # not empty or already gone
                pass

    def stored_images(self):
        """(day, id, camera, path) of every file in the storage folder that is named like rel_path names them; links are not followed."""
        try:
            days = list(os.scandir(self.folder()))
        except FileNotFoundError:
            return []
        images = []
        for day in days:
            if not (DAY_RE.fullmatch(day.name) and day.is_dir(follow_symlinks=False)):
                continue
            for entry in os.scandir(day.path):
                match = IMAGE_RE.fullmatch(entry.name)
                if match and int(match[2]) <= TD_IMAGES_MAX and entry.is_file(follow_symlinks=False):
                    images.append((day.name, int(match[1]), int(match[2]), entry.path))
        return images

    def remove_orphans(self):
        """At service start: removes images without a row (crash between writing and COMMIT, failed removal). Under the write lock, so
        that no upload of a second process is hit. A failure is only logged: the service starts anyway."""
        try:
            db = self.app.db()
            try:
                db.execute('BEGIN IMMEDIATE')
                self.remove_files_without_row(db)
            finally:
                db.close()   # ends the transaction, which only held the lock
        except TD_CLEANUP_ERRORS as err:
            print(f'trainingsdaten cleanup failed: {err.__class__.__name__}', file=sys.stderr)

    def remove_files_without_row(self, db):
        """The body of remove_orphans, under its lock. A file belongs to a row with the same id and the same day; files of a listed deletion
        are left to complete_deletions."""
        rows = {(self.date_of(z['zeit']), z['id']) for z in db.execute('SELECT id, zeit FROM td_aufnahmen')}
        listed = {(self.date_of(z['zeit']), z['id']) for z in db.execute('SELECT id, zeit FROM td_loeschungen')}
        orphans = [image for image in self.stored_images() if image[:2] not in rows | listed]
        if not orphans:
            return
        recordings = len({image[:2] for image in orphans})
        if not rows or recordings > TD_CRASH_ORPHANS_MAX:
            print(f'trainingsdaten cleanup skipped: orphaned recordings={recordings}', file=sys.stderr)
            return
        for _, id_, camera, path in orphans:
            self.remove_file(path, id_, camera)
        self.remove_empty_days({os.path.dirname(image[3]) for image in orphans})
        print(f'trainingsdaten cleanup removed: recordings={recordings} files={len(orphans)}', file=sys.stderr)

    def delete_recordings(self, db, name):
        """All recordings in which the account is thrower or uploader, with files. Returns the count."""
        rows = self.remove_rows_from_db(db, name)
        self.complete_deletions()
        return len(rows)

    def remove_rows_from_db(self, db, name):
        """Removes the rows of the account's recordings (thrower or uploader), subtracts their bytes from the counter td_summe and returns
        (id, zeit, bytes); the files stay and are listed in td_loeschungen for complete_deletions."""
        rows = db.execute('SELECT id, zeit, bytes FROM td_eigene WHERE name=?', (name,)).fetchall()
        # Listed before the rows go: a caller without a transaction then never loses a row whose files are not listed.
        db.executemany('INSERT OR IGNORE INTO td_loeschungen(id, zeit) VALUES(?,?)', [(z['id'], z['zeit']) for z in rows])
        db.executemany('DELETE FROM td_aufnahmen WHERE id=?', [(z['id'],) for z in rows])
        db.execute('UPDATE td_summe SET bytes=MAX(0, bytes-?) WHERE id=1', (sum(z['bytes'] for z in rows),))   # Carry the total usage counter along
        return rows

    def delete_account(self, db, name):
        """For deleting an account: recordings, files and consent of the account are gone."""
        self.delete_account_rows(db, name)
        self.complete_deletions()

    def delete_account_rows(self, db, name):
        """The database part of delete_account, for a running transaction: removes recordings (rows and counter) and consent. The caller
        removes the files with complete_deletions after the commit."""
        self.remove_rows_from_db(db, name)
        db.execute('DELETE FROM td_einwilligung WHERE konto=?', (name,))

    def consent_since(self, db, name):
        """Time of the consent to the current text version, or None."""
        z = db.execute('SELECT seit FROM td_einwilligung WHERE konto=? AND fassung=?', (name, TD_VERSION)).fetchone()
        return z['seit'] if z else None

    def has_consent(self, db, name):
        return self.consent_since(db, name) is not None

    def may_record(self, db, uploader, player):
        """The uploader consents, and so does a guest whose throw it is, with a valid approval for this host."""
        if not self.has_consent(db, uploader):
            return False
        return player == uploader or (self.app.gast.approved(db, uploader, player) and self.has_consent(db, player))

    # ----- Dispatch -----
    def dispatch(self, h, db, me, method, path, q):
        F = self.F
        if path == '/ich/trainingsdaten':
            if method == 'GET':
                return self.status(db, me)
            if method == 'PUT':
                h.login_only(me)   # the person gives the consent themselves, not a paired device
                return self.set_consent(h, db, me)
            if method == 'DELETE':
                h.login_only(me)
                return self.delete(h, db, me)
            raise F(405, 'Methode nicht erlaubt.')
        if path == TD_PATH:
            if method != 'POST':
                raise F(405, 'Methode nicht erlaubt.')
            return self.record(h, db, me)
        raise F(404, 'Nicht gefunden.')

    # ----- Consent -----
    def status(self, db, me):
        z = db.execute('SELECT seit, fassung FROM td_einwilligung WHERE konto=?', (me['name'],)).fetchone()
        count = db.execute('SELECT COUNT(*) FROM td_eigene WHERE name=?', (me['name'],)).fetchone()[0]
        enabled = z is not None and z['fassung'] == TD_VERSION   # an older version no longer applies
        return 200, {'an': enabled, 'seit': z['seit'] if z else None, 'fassung': z['fassung'] if z else None, 'anzahl': count}, None

    def set_consent(self, h, db, me):
        F = self.F
        b = h.body_object()
        enabled, version, expected = b.get('an'), b.get('fassung'), b.get('fuer_konto')
        if not isinstance(enabled, bool):
            raise F(400, 'Feld an ungültig.')
        if enabled:
            if isinstance(version, bool) or not isinstance(version, int):
                raise F(400, 'Feld fassung ungültig.')
            if version != TD_VERSION:
                raise F(409, CONSENT_OUTDATED)
            if b.get('age_confirmed') is not True:
                raise F(400, 'Bitte bestätige, dass du mindestens 16 Jahre alt bist oder deine Eltern einverstanden sind.')
            if expected is None:   # a page without fuer_konto cannot say whose Yes this is: it has to reload
                raise F(409, CONSENT_OUTDATED)
        h.app.require_expected_account(db, me['name'], expected)   # a withdrawal without the field always works
        db.execute('BEGIN IMMEDIATE')
        h.app.require_account(db, me['name'])   # also for the withdrawal: it must not report success while the consent moved on to the new name
        if enabled:
            db.execute('''INSERT INTO td_einwilligung(konto, seit, fassung) VALUES(?,?,?)
                          ON CONFLICT(konto) DO UPDATE SET seit=excluded.seit, fassung=excluded.fassung WHERE fassung<>excluded.fassung''',
                       (me['name'], self.now(), TD_VERSION))
        else:
            db.execute('DELETE FROM td_einwilligung WHERE konto=?', (me['name'],))
        db.execute('COMMIT')
        h.protokoll(f"trainingsdaten einwilligung {f'an fassung={TD_VERSION}' if enabled else 'aus'} konto={h.app.account_hash(me['name'])}")
        return self.status(db, me)

    def delete(self, h, db, me):
        if h.headers.get('Transfer-Encoding'):   # a chunked body is not read here: do not delete without having seen fuer_konto
            raise self.F(411, 'Content-Length fehlt.')
        b = h.body_object() if h.headers.get('Content-Length') else {}   # a request without a body deletes as before
        h.app.require_expected_account(db, me['name'], b.get('fuer_konto'))
        db.execute('BEGIN IMMEDIATE')
        h.app.require_account(db, me['name'])
        rows = self.remove_rows_from_db(db, me['name'])
        db.execute('COMMIT')   # commit the rows first, then the files: if COMMIT fails, rows and images stay together
        self.complete_deletions()
        n = len(rows)
        h.protokoll(f"trainingsdaten geloescht konto={h.app.account_hash(me['name'])} anzahl={n}")
        return 200, {'geloescht': n}, None

    # ----- Recording -----
    def validate_throws(self, items, field):
        """List with at most 3 throws {n, m, x, y} (shape as in POST /spiele); returns the cleaned list as JSON text."""
        F = self.F
        if not isinstance(items, list) or len(items) > 3:
            raise F(400, f'Feld {field} ungültig (höchstens 3 Würfe).')
        clean = []
        for i, w in enumerate(items):
            if not isinstance(w, dict):
                raise F(400, f'{field}[{i}] ungültig.')
            x, y, n, m = w.get('x'), w.get('y'), w.get('n'), w.get('m')
            if not self.throw_shape_ok(x, y, n, m):
                raise F(400, f'{field}[{i}] ungültig.')
            clean.append({'n': n, 'm': m, 'x': x, 'y': y})
        return json.dumps(clean, separators=(',', ':'))

    def validate_images(self, items, account):
        """Decode Base64 images, check as JPEG (start FF D8 FF, end FF D9, at most TD_IMAGE_MAX) and re-encode with Pillow.
        Returns the re-encoded bytes; the raw data are never stored. Order: size and format from the header (cheap,
        without decoding), then under a decode slot per image verify(), reopen, load() and re-encode."""
        F = self.F
        if not isinstance(items, list) or not 1 <= len(items) <= TD_IMAGES_MAX:
            raise F(400, f'Feld bilder ungültig (1 bis {TD_IMAGES_MAX} Bilder).')
        raw = []
        for i, b64 in enumerate(items):
            if not isinstance(b64, str) or len(b64) > TD_IMAGE_MAX // 3 * 4 + 4:   # before decoding, so nothing large arises in memory
                raise F(400, f'bilder[{i}] ungültig oder zu groß (höchstens {TD_IMAGE_MAX // 1024} KB).')
            try:
                data = base64.b64decode(b64, validate=True)
            except (binascii.Error, ValueError):
                raise F(400, f'bilder[{i}] ist kein gültiges Base64.')
            if len(data) > TD_IMAGE_MAX:
                raise F(400, f'bilder[{i}] zu groß (höchstens {TD_IMAGE_MAX // 1024} KB).')
            if len(data) < len(JPEG_START) + len(JPEG_END) or not data.startswith(JPEG_START) or not data.endswith(JPEG_END):
                raise F(400, f'bilder[{i}] ist kein JPEG.')
            raw.append(data)
        if Image is None:
            raise F(503, 'Bildverarbeitung ist auf diesem Server nicht verfügbar.')
        for i, data in enumerate(raw):
            self.check_header(data, i)
        with self.decode_lock:   # at most one slot per account: an account never occupies both slots
            if account in self.decoding:
                raise F(429, 'Das vorige Bild dieses Kontos wird noch verarbeitet, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
            self.decoding.add(account)
        try:
            if not self.decode_slots.acquire(timeout=TD_DECODE_WAIT):
                raise F(429, 'Gerade zu viele Bilder in Bearbeitung, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
            try:
                return [self.reencode(data, i) for i, data in enumerate(raw)]
            except F as e:
                if e.status in (400, 413):   # only the decoding failed: costs computing time, counts per account (header errors do not)
                    self.app.limits_account.erlaubt('tdf:' + account, TD_FAIL_WINDOW, self.app.td_fail_max + 1)
                raise
            finally:
                self.decode_slots.release()
        finally:
            with self.decode_lock:
                self.decoding.discard(account)

    def check_header(self, data, i):
        """Reads the header only: format JPEG (no MPO, PNG etc.) and pixel count. Otherwise 400."""
        F = self.F
        try:
            width, height = Image.open(io.BytesIO(data), formats=['JPEG']).size
        except Image.DecompressionBombError:   # Pillow's own limit (set globally by profil.py) already applies on opening
            raise F(400, f'bilder[{i}] hat zu viele Pixel (höchstens {TD_PIXEL_MAX // 1000000} Megapixel).')
        except Exception:  # noqa: BLE001  (broken header, foreign format)
            raise F(400, f'bilder[{i}] ist kein JPEG.')
        if width < TD_SIDE_MIN or height < TD_SIDE_MIN:
            raise F(400, f'bilder[{i}] ist kein JPEG.')
        if width * height > TD_PIXEL_MAX:
            raise F(400, f'bilder[{i}] hat zu viele Pixel (höchstens {TD_PIXEL_MAX // 1000000} Megapixel).')

    def reencode(self, data, i):
        """verify(), then reopen (verify makes the object unusable) and load(): only decoding finds truncated or
        damaged data. Result: JPEG with TD_JPEG_QUALITY without EXIF, XMP, ICC and comment. The orientation stays as the camera
        delivered it (no exif_transpose: the labels apply to the pixels the external detection sends). Every error gives the same 400 without internals."""
        try:
            Image.open(io.BytesIO(data), formats=['JPEG']).verify()
            im = Image.open(io.BytesIO(data), formats=['JPEG'])
            im.load()
            if im.mode not in ('RGB', 'L'):   # CMYK and others
                im = im.convert('RGB')
            im.info = {}   # Otherwise Pillow takes over the comment (COM) from the input image; EXIF, ICC and XMP only on request
            # No parameters exif, icc_profile, comment, xmp. 4:2:0 is what camera JPEGs deliver anyway.
            for quality in TD_QUALITIES:
                buf = io.BytesIO()
                im.save(buf, 'JPEG', quality=quality, optimize=True, subsampling=2)
                if buf.tell() <= TD_REENCODED_MAX:
                    return buf.getvalue()
        except Exception:  # noqa: BLE001
            raise self.F(400, f'bilder[{i}] ist kein JPEG.')
        raise self.F(413, f'bilder[{i}] ist nach der Verarbeitung zu groß (höchstens {TD_REENCODED_MAX // 1024 // 1024} MB).')

    def record(self, h, db, me):
        """Before reading the body (up to 6 MB): consent, rate limit, failure counter, daily quota, disk space, free upload slot. The connection applies only to this request
        (HTTP/1.0), so unread body bytes are discarded on closing."""
        F = self.F
        if not self.has_consent(db, me['name']):
            raise F(403, 'Keine Einwilligung für Trainingsdaten.')
        if not self.app.limits_account.erlaubt('td:' + me['name'], 60, TD_PER_MINUTE):
            raise F(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
        self.quota_precheck(db, me['name'])   # Failure counter, daily quota, space: everything that works without the body, before reading the body
        if not self.slots.acquire(blocking=False):
            raise F(503, 'Gerade zu viele Uploads, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
        try:
            return self.record_after_checks(h, db, me)
        finally:
            self.slots.release()

    @staticmethod
    def daily_bytes(db, name, t):
        """Daily quota of the uploader: in the first TD_NEW_DAYS days after registration TD_DAY_BYTES_NEW, afterwards TD_DAY_BYTES."""
        z = db.execute('SELECT erstellt FROM konten WHERE name=?', (name,)).fetchone()
        is_new = z is not None and z['erstellt'] > t - TD_NEW_DAYS * TD_DAY_DURATION
        return TD_DAY_BYTES_NEW if is_new else TD_DAY_BYTES

    def free_space(self):
        """Free bytes on the volume of the storage folder (the folder itself may still be missing: nearest existing parent folder)."""
        path = os.path.abspath(self.folder())
        while not os.path.isdir(path) and os.path.dirname(path) != path:
            path = os.path.dirname(path)
        return shutil.disk_usage(path).free

    def quota_precheck(self, db, account):
        """Read without a lock, before the costly decoding: if the daily quota is already full, 429 at once; if the total limit or
        free disk space is reached, 507. The binding check (with the bytes of the new images) stays under BEGIN IMMEDIATE."""
        if self.app.limits_account.full('tdf:' + account, TD_FAIL_WINDOW, self.app.td_fail_max):   # too many broken images: do not decode at all
            raise self.F(429, 'Zu viele fehlgeschlagene Bilder, bitte später erneut versuchen.', {'Retry-After': str(TD_FAIL_WINDOW)})
        t = self.now()
        count, bytes_ = db.execute('SELECT COUNT(*), COALESCE(SUM(bytes), 0) FROM td_aufnahmen WHERE konto=? AND zeit>?',
                                    (account, t - TD_DAY_DURATION)).fetchone()
        if count >= TD_DAY_MAX:
            raise self.F(429, 'Tageslimit für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        if bytes_ >= self.daily_bytes(db, account, t):
            raise self.F(429, 'Tagesmenge für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        used = db.execute('SELECT bytes FROM td_summe WHERE id=1').fetchone()   # Total limit and disk space: full means no image any more, so decode nothing
        if (used[0] if used else 0) >= TD_SPACE_MAX or self.free_space() < TD_FREE_MIN:
            raise self.F(507, 'Speicher für Trainingsdaten voll, bitte Admin informieren.')

    def record_after_checks(self, h, db, me):
        F = self.F
        b = h.body_object()
        game, player, throw_nr, corrected = b.get('spiel'), b.get('spieler'), b.get('wurf_nr'), b.get('korrigiert')
        if not isinstance(game, str) or not GAME_RE.fullmatch(game):
            raise F(400, 'Feld spiel ungültig.')
        if not isinstance(player, str) or len(player) > 64:
            raise F(400, 'Feld spieler ungültig.')
        if isinstance(throw_nr, bool) or not isinstance(throw_nr, int) or not 1 <= throw_nr <= 3:
            raise F(400, 'Feld wurf_nr ungültig (1 bis 3).')
        if not isinstance(corrected, bool) and corrected not in (0, 1):
            raise F(400, 'Feld korrigiert ungültig.')
        source = b.get('quelle', 'bm')      # optional: missing means the external detection
        if source not in TD_SOURCES:
            raise F(400, 'Feld quelle ungültig.')
        visit = b.get('aufnahme', '')       # optional random id that groups the throws of one visit
        if visit != '' and not (isinstance(visit, str) and GAME_RE.fullmatch(visit)):
            raise F(400, 'Feld aufnahme ungültig.')
        bm = self.validate_throws(b.get('bm'), 'bm')
        final = self.validate_throws(b.get('final'), 'final')
        # Approval of the thrower before decoding the images
        consents = self.consent_since(db, me['name']), self.consent_since(db, player)
        if not self.may_record(db, me['name'], player):
            raise F(403, 'Für diesen Spieler sind keine Trainingsdaten erlaubt.')
        images = self.validate_images(b.get('bilder'), me['name'])
        total = sum(len(x) for x in images)
        db.execute('BEGIN IMMEDIATE')
        # Again under the write lock: whoever revokes and deletes while the images are processed must not find them stored afterwards,
        # not even with a new consent in the meantime
        if not self.may_record(db, me['name'], player) or (self.consent_since(db, me['name']), self.consent_since(db, player)) != consents:
            db.execute('ROLLBACK')
            raise F(403, 'Für diesen Spieler sind keine Trainingsdaten erlaubt.')
        t = self.now()
        # Both sums per account run over the index (konto, zeit, bytes), without reading the table (at most TD_DAY_MAX entries);
        # the total usage is in the counter td_summe (one row), never as SUM over all recordings under the write lock.
        if db.execute('SELECT COUNT(*) FROM td_aufnahmen WHERE konto=? AND zeit>?', (me['name'], t - TD_DAY_DURATION)).fetchone()[0] >= TD_DAY_MAX:
            db.execute('ROLLBACK')
            raise F(429, 'Tageslimit für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        if db.execute('SELECT COALESCE(SUM(bytes), 0) FROM td_aufnahmen WHERE konto=? AND zeit>?',
                      (me['name'], t - TD_DAY_DURATION)).fetchone()[0] + total > self.daily_bytes(db, me['name'], t):
            db.execute('ROLLBACK')
            raise F(429, 'Tagesmenge für Trainingsdaten erreicht.', {'Retry-After': '3600'})
        used = db.execute('SELECT bytes FROM td_summe WHERE id=1').fetchone()
        if ((used[0] if used else 0) + total) > TD_SPACE_MAX or self.free_space() - total < TD_FREE_MIN:
            db.execute('ROLLBACK')
            raise F(507, 'Speicher für Trainingsdaten voll, bitte Admin informieren.')
        id_ = db.execute('INSERT INTO td_aufnahmen(konto, spieler, zeit, spiel, wurf_nr, bm, final, korrigiert, bytes, quelle, aufnahme) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                         (me['name'], player, t, game, throw_nr, bm, final, int(corrected), total, source, visit)).lastrowid
        db.execute('UPDATE td_summe SET bytes=bytes+? WHERE id=1', (total,))
        base = self.folder()
        recording = [{'id': id_, 'zeit': t}]
        try:
            self.clear_reused_id(db, recording)
            for camera, data in enumerate(images, 1):
                self.write_file(os.path.join(base, self.rel_path(t, id_, camera)), data)
            db.execute('COMMIT')
        except Exception:
            # Files first: while the transaction is open the lock is held and no other upload gets this id. After a failed COMMIT
            # SQLite may have rolled back itself; then the lock is gone already and there is nothing to roll back.
            self.remove_files(recording)
            if db.in_transaction:
                db.execute('ROLLBACK')
            raise
        h.protokoll(f"trainingsdaten aufnahme id={id_} bilder={len(images)} bytes={total}")   # never image content or player name
        return 201, {'id': id_}, None

    def clear_reused_id(self, db, recording):
        """Ids are reused: files left under this id and day must not join the new recording, and no listed deletion may stand for it."""
        if self.remove_files(recording):
            raise OSError('leftover files under the new id')
        db.execute('DELETE FROM td_loeschungen WHERE id=? AND zeit/?=?',
                   (recording[0]['id'], TD_DAY_DURATION, recording[0]['zeit'] // TD_DAY_DURATION))

    # ----- Export (command line, admin on the server only) -----
    def export(self, db, target_dir):
        """Writes <target_dir>/labels.jsonl and copies the images to <target_dir>/bilder/ (files 0640). Players appear only as a running number
        (pseudonym), the same for visits (`aufnahme`, null if unknown); account, uploader and display names and the ids sent by clients are not
        output, `zeit` only as a day (UTC), `spiel` not at all. Returns the number of recordings."""
        os.makedirs(os.path.join(target_dir, 'bilder'), mode=TD_DIR_MODE, exist_ok=True)
        base, numbers, visits, n = self.folder(), {}, {}, 0
        fd = os.open(os.path.join(target_dir, 'labels.jsonl'), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, TD_FILE_MODE)
        os.chmod(fd, TD_FILE_MODE)
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            # Only with valid consent of the thrower and of the uploader: whoever revokes without deleting must not enter training any more,
            # neither with own throws nor with images from the own board. A consent covers only recordings made since it was given: an older
            # one was made under another text, or before a withdrawal.
            for z in db.execute('SELECT a.* FROM td_aufnahmen a JOIN td_einwilligung e ON e.konto = a.spieler AND e.fassung = ? AND a.zeit >= e.seit '
                                'JOIN td_einwilligung u ON u.konto = a.konto AND u.fassung = ? AND a.zeit >= u.seit ORDER BY a.id', (TD_VERSION, TD_VERSION)):
                images = []
                for camera in range(1, TD_IMAGES_MAX + 1):
                    source = os.path.join(base, self.rel_path(z['zeit'], z['id'], camera))
                    if os.path.isfile(source):
                        name = f"{z['id']}_cam{camera}.jpg"
                        copy_path = os.path.join(target_dir, 'bilder', name)
                        shutil.copyfile(source, copy_path)
                        os.chmod(copy_path, TD_FILE_MODE)
                        images.append('bilder/' + name)
                nr = numbers.setdefault(z['spieler'], len(numbers) + 1)
                key = (z['konto'], z['spieler'], z['aufnahme'])
                visit = visits.setdefault(key, len(visits) + 1) if z['aufnahme'] else None
                f.write(json.dumps({'id': z['id'], 'zeit': self.date_of(z['zeit']), 'spieler': nr, 'wurf_nr': z['wurf_nr'],
                                    'bm': json.loads(z['bm']), 'final': json.loads(z['final']), 'korrigiert': bool(z['korrigiert']),
                                    'quelle': z['quelle'], 'aufnahme': visit, 'bilder': images}, ensure_ascii=False) + '\n')
                n += 1
        return n
