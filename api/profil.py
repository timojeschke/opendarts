# SPDX-License-Identifier: AGPL-3.0-or-later
"""Profile & friends for the darts API (own module, only mounted in darts_api.py).

- Account fields: voller_name (up to 80), spitzname (up to 32); the display name follows the nickname, otherwise the full name.
- Profile picture: PNG, JPEG, WebP only (magic bytes), at most 1 MB. The server re-encodes with Pillow (python3-pil):
  cropped square, at most 512 px, output WebP, without metadata. Without Pillow the upload is off (503).
  Stored as a blob in the DB, served only to signed-in users with own Content-Type, nosniff and CSP sandbox.
- Friends: request, accept, decline, remove. Same answer for "does not exist" and "already requested".
- Friend invitation (QR code and link): token 24 bytes, stored in the DB only as SHA-256, valid 24 h, usable once, at most 5 open per account.
  The inviter creates it, the invitee sees a preview (display name) and accepts with a click. All error cases answer the same.

Helpers for other modules (e.g. online matches): are_friends(db, a, b), friends_of(db, account), image_url(db, account).
"""
import hashlib
import io
import re
import secrets
import threading
import unicodedata

import rename  # an account named in a path may have been renamed

try:  # Pillow only on the server or CI; without Pillow the upload is off
    from PIL import Image, ImageOps
    Image.MAX_IMAGE_PIXELS = 2048 * 2048
except Exception:  # noqa: BLE001
    Image = None
    ImageOps = None

Fehler = None
now = None


def bind(error_class, now_fn):
    """Called from darts_api.py: shared error class and clock."""
    global Fehler, now
    Fehler = error_class
    now = now_fn


SCHEMA_PROFIL = 4
IMAGE_MAX = 1024 * 1024
IMAGE_MAX_SIDE = 2048          # checked from the header before decoding (the client sends 512 x 512)
IMAGE_PARALLEL = 2              # at most this many decode/encode runs at once (a 2048² image occupies over 100 MB)
IMAGE_WAIT = 2.0               # Seconds to wait for a free slot, then 429
IMAGE_TARGET = 512                # Output at most 512 x 512
IMAGE_UPLOADS_PER_HOUR = 20
FRIEND_REQUESTS_PER_HOUR = 20
FRIEND_OPEN_MAX = 50          # open outgoing requests per account
FRIEND_BLOCK_MS = 24 * 3600 * 1000   # after "ablehnen" the same sender may not ask the target again for this long
FRIEND_INVITATION_DURATION = 24 * 3600 * 1000   # an invitation is valid for 24 hours and usable once
FRIEND_INVITATION_MAX = 5                    # open invitations per account; a sixth replaces the oldest (no 429: the user does not see them)
FRIEND_INVITATION_PER_HOUR = 20            # new invitations per account and hour
FRIEND_INVITATION_IP_WINDOW = 15 * 60       # Preview and accept per IP: at most FRIEND_INVITATION_IP_MAX per window (as in gast.py)
FRIEND_INVITATION_IP_MAX = 20                # one flow needs two calls (preview, accept)
FRIEND_INVITATION_FAIL_WINDOW = 60          # global budget for failed attempts only, correct acceptances use nothing
FRIEND_INVITATION_FAIL_MAX = 600
FRIEND_INVITATION_FAIL_KEY = 'fef:*'
FRIEND_INVITATION_TOKEN_RE = re.compile(r'[A-Za-z0-9_-]{32}')   # secrets.token_urlsafe(24) yields exactly 32 characters
FRIEND_INVITATION_INVALID = 'Einladung ungültig oder abgelaufen.'
MARKS_MAX = 2                 # consecutive combining characters (against stacked "Zalgo" names)
NAME_RE = re.compile(r'^[a-z0-9][a-z0-9._-]{1,31}$')
MIME = {'PNG': 'image/png', 'JPEG': 'image/jpeg', 'WEBP': 'image/webp'}
INVISIBLE = set(range(0x200B, 0x2010)) | set(range(0x202A, 0x202F)) | set(range(0x2066, 0x206A)) | {0x2028, 0x2029, 0xFEFF}
# Characters classified as letters but looking empty (Hangul filler, Braille blank): do not count as visible
LOOKS_EMPTY = {0x115F, 0x1160, 0x3164, 0xFFA0, 0x2800, 0x17B4, 0x17B5, 0x180E, 0x034F}
_IMAGE_SLOTS = threading.BoundedSemaphore(IMAGE_PARALLEL)


# ---------- Database ----------
SCHEMA_1 = (
    "ALTER TABLE konten ADD COLUMN voller_name TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE konten ADD COLUMN spitzname TEXT NOT NULL DEFAULT ''",
    """CREATE TABLE profilbilder(konto TEXT PRIMARY KEY REFERENCES konten(name) ON DELETE CASCADE,
       typ TEXT NOT NULL, daten BLOB NOT NULL, hash TEXT NOT NULL, geaendert INTEGER NOT NULL)""",
    """CREATE TABLE freundschaften(a TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
       b TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE, status TEXT NOT NULL CHECK(status IN ('offen','ok')),
       von TEXT NOT NULL, zeit INTEGER NOT NULL, PRIMARY KEY(a, b), CHECK(a < b))""",
    "CREATE INDEX freundschaften_b ON freundschaften(b)",
)
SCHEMA_2 = (   # rejected requests: block per sender → target (the request itself is deleted)
    """CREATE TABLE freund_ablehnungen(von TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
       ziel TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE, abgelehnt_am INTEGER NOT NULL, PRIMARY KEY(von, ziel))""",
)

SCHEMA_3 = (   # Friend invitations (QR code and link): only the hash of the token is in the DB
    """CREATE TABLE freund_einladungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
       erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL)""",
    "CREATE INDEX freund_einladungen_konto ON freund_einladungen(konto)",
)

SCHEMA_4 = (   # Language per account: NULL = never chosen (mails German, browser decides), otherwise 'de' or 'en'
    "ALTER TABLE konten ADD COLUMN sprache TEXT CHECK(sprache IS NULL OR sprache IN ('de','en'))",
)


def _state(db):
    z = db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()
    return int(z['wert']) if z else 0


def migriere(db):
    """Own schema number (meta.schema_profil), independent of the main migration.
    The state is read only under BEGIN IMMEDIATE: two simultaneous starts do not migrate twice."""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='konten'").fetchone():
        return   # Partial DB (e.g. in migration tests) without the accounts table
    if _state(db) >= SCHEMA_PROFIL:
        return   # fast path without write lock
    db.execute('BEGIN IMMEDIATE')
    try:
        state = _state(db)
        for nr, steps in ((1, SCHEMA_1), (2, SCHEMA_2), (3, SCHEMA_3), (4, SCHEMA_4)):
            if state < nr:
                for sql in steps:
                    db.execute(sql)
                db.execute("INSERT OR REPLACE INTO meta VALUES('schema_profil', ?)", (str(nr),))
        db.execute('COMMIT')
    except BaseException:
        db.execute('ROLLBACK')
        raise


# ---------- Inputs ----------
def _visible(c):
    """A visible character: no whitespace, no lone mark, no empty-looking filler."""
    return unicodedata.category(c) not in ('Zs', 'Zl', 'Zp', 'Mn', 'Me') and ord(c) not in LOOKS_EMPTY


# Pretending to be staff, "Supporter" excepted: "opendarts" anywhere in the name ("Open Darts Team"); "support" inside one part
# between spaces ("Fan Support", "Support24") or as the whole name ("Sup port"), not across first and last name ("Supp Orth")
RESERVED_WORDS = ('administrator', 'administration', 'system', 'moderator', 'moderation', 'superadmin', 'sysadmin')   # as a whole word, or the joined name
# "admin" as a whole word, "root" only as the whole name ("Joe Root" is a real name), both also as "Admins", "AdminTeam", "Root1"
ADMIN_RE, ROOT_RE = re.compile(r'admin(\d*|s|team)'), re.compile(r'root(\d*|s|team)?')
# Characters that read like a letter of a reserved word: digits, symbols, i/l, and Cyrillic and Greek letters of the same shape
LOOKALIKES = str.maketrans('01l3457@$!|ıаԁеорсухіѕјтмгոαειορτυμ', 'oiieastasiiiadeopcyxisjtmrnaeioptum')
# The symbols among them also separate words ("Admin!"), so a name is read both ways
NO_SYMBOLS = {c: letter for c, letter in LOOKALIKES.items() if chr(c).isalnum()}


def _plain(text_):
    """Lower case without accents. Folded again after NFKD: styled letters only become capital letters there."""
    return ''.join(c for c in unicodedata.normalize('NFKD', text_.casefold()).casefold() if unicodedata.category(c) != 'Mn')


def _readings(name):
    """Every way the name can be read: symbols as letters or as separators, a number at the end of a word kept or dropped,
    "rn" as it is or as "m"."""
    plain = _plain(name)
    for text_ in (plain, re.sub(r'\d+(?![^\W_])', '', plain)):
        for table in (LOOKALIKES, NO_SYMBOLS):
            folded = text_.translate(table)
            yield folded
            if 'rn' in folded:
                yield folded.replace('rn', 'm')


def _is_reserved(reading):
    words = [w for w in re.split(r'[\W_]+', reading) if w]
    parts = [re.sub(r'[\W_]+', '', t) for t in reading.split()]
    joined = ''.join(words)
    whole = words + parts + [joined]
    return (any(w in RESERVED_WORDS or ADMIN_RE.fullmatch(w) for w in whole) or bool(ROOT_RE.fullmatch(joined))
            or 'opendarts' in joined.replace('supporter', '') or joined == 'support'
            or any('support' in p.replace('supporter', '') for p in parts))


def refuse_reserved(name):
    """400 for a name that pretends to be staff: a reserved word, joined ("Admin istrator", "Open-Darts Meier") or written with
    lookalikes ("0penDarts", "@dmin")."""
    if any(_is_reserved(r) for r in _readings(name)):
        raise Fehler(400, 'Dieser Name ist nicht erlaubt. Bitte einen anderen Namen wählen.')


def name_text(v, field, hi, lo=0):
    """Free text for names: NFC, no control or format characters (also no bidi overrides), whitespace collapsed."""
    if v is None:
        v = ''
    if not isinstance(v, str) or len(v) > hi * 4:
        raise Fehler(400, f'Feld {field} ungültig.')
    v = unicodedata.normalize('NFC', v)
    marks = 0
    for c in v:
        if unicodedata.category(c) in ('Cc', 'Cf', 'Cs', 'Co', 'Cn') or ord(c) in INVISIBLE:
            raise Fehler(400, f'Feld {field} enthält unerlaubte Zeichen.')
        marks = marks + 1 if unicodedata.category(c) in ('Mn', 'Me') else 0
        if marks > MARKS_MAX:
            raise Fehler(400, f'Feld {field} enthält zu viele kombinierende Zeichen.')
    if v and not any(_visible(c) for c in v):
        raise Fehler(400, f'Feld {field} braucht mindestens ein sichtbares Zeichen.')
    v = ' '.join(v.split())
    if not lo <= len(v) <= hi:
        raise Fehler(400, f'Feld {field}: {lo} bis {hi} Zeichen.')
    return v


def account_name(v):
    if not isinstance(v, str):
        return None
    v = v.strip().lower()
    return v if NAME_RE.match(v) else None


# ---------- Profile picture ----------
def image_format(data):
    """Detect the format only by the magic bytes (Content-Type does not count). SVG, GIF etc. are never allowed."""
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return 'PNG'
    if data[:3] == b'\xff\xd8\xff':
        return 'JPEG'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'WEBP'
    return None


def _convert_image(im):
    """Decodes, crops square and encodes as WebP (the memory-hungry part, only under _IMAGE_SLOTS)."""
    im.seek(0)                                     # for animations only the first frame
    im.load()                                      # decode only now
    im = ImageOps.exif_transpose(im)
    im = im.convert('RGBA' if im.mode in ('RGBA', 'LA', 'P', 'PA') else 'RGB')
    s = min(im.size)
    x0, y0 = (im.size[0] - s) // 2, (im.size[1] - s) // 2
    im = im.crop((x0, y0, x0 + s, y0 + s))
    if s > IMAGE_TARGET:
        im = im.resize((IMAGE_TARGET, IMAGE_TARGET), Image.LANCZOS)
    out_buf = io.BytesIO()
    im.save(out_buf, 'WEBP', quality=86, method=4)     # without exif/icc_profile parameter: no metadata
    return out_buf.getvalue()


def reencode_image(data):
    """Checks and re-encodes: result (mime, bytes). Metadata (EXIF, XMP, ICC, comments) disappear in the process."""
    if not isinstance(data, (bytes, bytearray)) or not data:
        raise Fehler(400, 'Kein Bild.')
    if len(data) > IMAGE_MAX:
        raise Fehler(413, 'Bild zu groß (höchstens 1 MB).')
    fmt = image_format(data)
    if not fmt:
        raise Fehler(415, 'Nur PNG, JPEG oder WebP.')
    if Image is None:
        raise Fehler(503, 'Bild-Upload ist auf diesem Server nicht verfügbar (Pillow fehlt).')
    try:
        im = Image.open(io.BytesIO(bytes(data)))      # reads only the header
        if im.format != fmt:
            raise Fehler(415, 'Dateiinhalt passt nicht zum Format.')
        w, h = im.size
        if not (16 <= w <= IMAGE_MAX_SIDE and 16 <= h <= IMAGE_MAX_SIDE):
            raise Fehler(400, f'Bild muss zwischen 16 und {IMAGE_MAX_SIDE} Pixel groß sein.')
        if not _IMAGE_SLOTS.acquire(timeout=IMAGE_WAIT):
            raise Fehler(429, 'Server ausgelastet, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
        try:
            return 'image/webp', _convert_image(im)
        finally:
            _IMAGE_SLOTS.release()
    except Fehler:
        raise
    except Exception:  # noqa: BLE001  (DecompressionBombError, broken files, …)
        raise Fehler(400, 'Bild konnte nicht gelesen werden.')


def save_image(app, db, account, data):
    mime, raw = reencode_image(data)
    digest = hashlib.sha256(raw).hexdigest()[:16]
    db.execute('BEGIN IMMEDIATE')   # after the slow part, so the lock is short
    app.require_account(db, account)
    db.execute('INSERT OR REPLACE INTO profilbilder VALUES(?,?,?,?,?)', (account, mime, raw, digest, now()))
    db.execute('COMMIT')
    return f'/api/bild/{account}?v={digest}'


def image_url(db, account):
    z = db.execute('SELECT hash FROM profilbilder WHERE konto=?', (account,)).fetchone()
    return f'/api/bild/{account}?v={z["hash"]}' if z else None


def image_urls(db):
    return {r['konto']: f'/api/bild/{r["konto"]}?v={r["hash"]}' for r in db.execute('SELECT konto, hash FROM profilbilder')}


def raw_body(handler, maximum):
    ctype = (handler.headers.get('Content-Type') or '').split(';')[0].strip().lower()
    if ctype != 'application/octet-stream':
        raise Fehler(415, 'Content-Type application/octet-stream erforderlich.')
    try:
        length = int(handler.headers.get('Content-Length'))
    except (TypeError, ValueError):
        raise Fehler(411, 'Content-Length fehlt.')
    if length < 0 or length > maximum:
        raise Fehler(413, 'Bild zu groß (höchstens 1 MB).')
    return handler.rfile.read(length)


def binary(path, method):
    """For the CSRF check: this path takes application/octet-stream instead of JSON (the origin is still checked)."""
    return path == '/ich/bild' and method == 'PUT'


# ---------- Friends ----------
def pair(x, y):
    return (x, y) if x < y else (y, x)


def are_friends(db, a, b):
    if a == b:
        return False
    x, y = pair(a, b)
    return bool(db.execute("SELECT 1 FROM freundschaften WHERE a=? AND b=? AND status='ok'", (x, y)).fetchone())


def relation(db, me, other):
    """View of me on other: 'selbst', 'ja' (friends), 'angefragt' (I have asked),
    'eingang' (other has asked me) or 'nein'."""
    if me == other:
        return 'selbst'
    x, y = pair(me, other)
    f = db.execute('SELECT status, von FROM freundschaften WHERE a=? AND b=?', (x, y)).fetchone()
    if not f:
        return 'nein'
    return 'ja' if f['status'] == 'ok' else 'angefragt' if f['von'] == me else 'eingang'


def friends_of(db, account):
    rows = db.execute("""SELECT CASE WHEN a=? THEN b ELSE a END AS f FROM freundschaften
                         WHERE (a=? OR b=?) AND status='ok'""", (account, account, account)).fetchall()
    return [r['f'] for r in rows]


def request_allowed(db, sender, target):
    """New request from → target? No with a 24-h block after "ablehnen" or with 50 open outgoing requests.
    In both cases the caller answers neutrally as usual (no information about the rejection)."""
    if db.execute('SELECT 1 FROM freund_ablehnungen WHERE von=? AND ziel=? AND abgelehnt_am>?',
                  (sender, target, now() - FRIEND_BLOCK_MS)).fetchone():
        return False
    open_count = db.execute("SELECT COUNT(*) AS n FROM freundschaften WHERE von=? AND status='offen'", (sender,)).fetchone()['n']
    return open_count < FRIEND_OPEN_MAX


def brief(db, name, urls=None):
    k = db.execute('SELECT name, anzeigename, spitzname FROM konten WHERE name=? AND aktiv=1', (name,)).fetchone()
    if not k:
        return None
    return {'name': k['name'], 'anzeigename': k['anzeigename'], 'spitzname': k['spitzname'],
            'bild': (urls or {}).get(k['name']) if urls is not None else image_url(db, k['name'])}


def friends_list(db, me):
    urls = image_urls(db)
    rows = db.execute('SELECT a, b, status, von, zeit FROM freundschaften WHERE a=? OR b=? ORDER BY zeit DESC', (me, me)).fetchall()
    friends, incoming, outgoing = [], [], []
    for r in rows:
        other = r['b'] if r['a'] == me else r['a']
        k = brief(db, other, urls)
        if not k:
            continue
        k['seit'] = r['zeit']
        if r['status'] == 'ok':
            friends.append(k)
        elif r['von'] == me:
            # Whoever asks sees picture and name only after acceptance (otherwise a name oracle by requests to guessed accounts)
            outgoing.append({'name': k['name'], 'bild': None, 'seit': k['seit']})
        else:
            incoming.append(k)
    friends.sort(key=lambda x: x['anzeigename'].lower())
    return {'freunde': friends, 'eingang': incoming, 'ausgang': outgoing}


# ---------- Friend invitation (QR code and link) ----------
def invitation_hash(token):
    """SHA-256 is enough: the token has 192 bits of randomness, guessing is hopeless (unlike the 9-digit guest codes)."""
    return hashlib.sha256(token.encode()).hexdigest()


def create_invitation(h, db, me):
    """New invitation. Expired ones drop out; if the account already has 5 open, the oldest drops out. The token appears only in this answer."""
    name = me['name']
    if not h.app.limits_account.erlaubt('fe:' + name, 3600, FRIEND_INVITATION_PER_HOUR):
        raise Fehler(429, 'Zu viele neue Einladungen, bitte später erneut versuchen.', {'Retry-After': '600'})
    h.app.check_storage(db)
    token = secrets.token_urlsafe(24)
    t = now()
    db.execute('BEGIN IMMEDIATE')
    try:
        h.app.require_account(db, name)
        db.execute('DELETE FROM freund_einladungen WHERE laeuft_ab<=?', (t,))
        db.execute("""DELETE FROM freund_einladungen WHERE konto=? AND token_hash NOT IN
                      (SELECT token_hash FROM freund_einladungen WHERE konto=? ORDER BY erstellt DESC, rowid DESC LIMIT ?)""",
                   (name, name, FRIEND_INVITATION_MAX - 1))
        db.execute('INSERT INTO freund_einladungen VALUES(?,?,?,?)', (invitation_hash(token), name, t, t + FRIEND_INVITATION_DURATION))
        db.execute('COMMIT')
    except BaseException:
        db.execute('ROLLBACK')
        raise
    h.protokoll(f'freund-einladung erzeugt konto={h.app.account_hash(name)}')
    return 200, {'token': token, 'gueltig_s': FRIEND_INVITATION_DURATION // 1000, 'laeuft_ab': t + FRIEND_INVITATION_DURATION}, None


def revoke_invitations(db, account):
    """Deletes all open friend invitations of an account; number deleted. Callers: security events (via App.revoke_access)
    and the endpoint DELETE /freund-einladung. The token is a bearer token: it must not survive password change, reset, deactivate and
    "end sessions", otherwise an attacker with old access could still bind an account to themselves later."""
    return db.execute('DELETE FROM freund_einladungen WHERE konto=?', (account,)).rowcount


def withdraw_invitation(h, db, me):
    """Withdraws all open invitations of the own account (link sent or QR code shown and no longer wanted)."""
    h.login_only(me)
    if not h.app.limits_account.erlaubt('fz:' + me['name'], 3600, FRIEND_INVITATION_PER_HOUR):
        raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': '600'})
    n = revoke_invitations(db, me['name'])
    h.protokoll(f'freund-einladung zurueckgezogen konto={h.app.account_hash(me["name"])} anzahl={n}')
    return 200, {'ok': True, 'anzahl': n}, None


def _invitation_blocked(db, name, inviter):
    """Blocked (24-h block after "ablehnen", 50 open requests): no friendship, and in neither direction would a request be allowed."""
    x, y = pair(name, inviter)
    return (db.execute('SELECT 1 FROM freundschaften WHERE a=? AND b=?', (x, y)).fetchone() is None
            and not (request_allowed(db, inviter, name) or request_allowed(db, name, inviter)))


def _invitation_token(h, me):
    """Shared entry of preview and accept: login session only, limits as in gast.py, token from the body (never from query or path)."""
    h.login_only(me)
    if h.app.limits_global.full(FRIEND_INVITATION_FAIL_KEY, FRIEND_INVITATION_FAIL_WINDOW, FRIEND_INVITATION_FAIL_MAX):
        raise Fehler(429, 'Gerade zu viele Versuche, bitte kurz warten.', {'Retry-After': str(FRIEND_INVITATION_FAIL_WINDOW)})
    if not h.app.limits.erlaubt('fp:' + h.ip(), FRIEND_INVITATION_IP_WINDOW, FRIEND_INVITATION_IP_MAX):
        raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': str(FRIEND_INVITATION_IP_WINDOW)})
    token = h.body_object().get('token')
    return token if isinstance(token, str) and FRIEND_INVITATION_TOKEN_RE.fullmatch(token) else None


def _invitation_invalid(h):
    """Counts the failed attempt (only these use up the global budget) and returns the uniform error answer."""
    h.app.limits_global.erlaubt(FRIEND_INVITATION_FAIL_KEY, FRIEND_INVITATION_FAIL_WINDOW, FRIEND_INVITATION_FAIL_MAX)
    h.protokoll(f'freund-einladung fehl gruppe={h.network_hash()}')
    return Fehler(404, FRIEND_INVITATION_INVALID)


def _invitation_read(db, token):
    """Valid invitation (not expired, inviter active) or None. Unknown, expired and used cannot be told apart."""
    if token is None:
        return None
    return db.execute("""SELECT e.token_hash, e.konto, k.anzeigename FROM freund_einladungen e JOIN konten k ON k.name=e.konto
                         WHERE e.token_hash=? AND e.laeuft_ab>? AND k.aktiv=1""", (invitation_hash(token), now())).fetchone()


def invitation_preview(h, db, me):
    """Display name and account name of the inviter, only with a valid token. Changes nothing. Same block as when accepting: then 404.
    The account name is included so that an inviter with the same display name as an acquaintance stands out."""
    z = _invitation_read(db, _invitation_token(h, me))
    if not z:
        raise _invitation_invalid(h)
    if z['konto'] == me['name']:
        raise Fehler(400, 'Das ist deine eigene Einladung.')
    if _invitation_blocked(db, me['name'], z['konto']):
        raise _invitation_invalid(h)
    return 200, {'anzeigename': z['anzeigename'], 'konto': z['konto'],
                 'bereits_befreundet': are_friends(db, me['name'], z['konto'])}, None


def accept_invitation(h, db, me):
    """Creates the friendship directly (both confirmed) and invalidates the token. An open request between the two is confirmed.
    If both are already friends, the token is used up anyway: a presented token does not stay around. It is blocked (24-h block after
    "ablehnen", 50 open requests) only if neither direction would be allowed as a request; then the token stays, the
    answer is the same as for an invalid token."""
    token, name = _invitation_token(h, me), me['name']
    h.app.check_storage(db)
    db.execute('BEGIN IMMEDIATE')
    try:
        h.app.require_account(db, name)
        z = _invitation_read(db, token)
        if not z:
            raise _invitation_invalid(h)
        inviter = z['konto']
        if inviter == name:
            raise Fehler(400, 'Das ist deine eigene Einladung.')
        if _invitation_blocked(db, name, inviter):
            raise Fehler(404, FRIEND_INVITATION_INVALID)
        x, y = pair(name, inviter)
        f = db.execute('SELECT status FROM freundschaften WHERE a=? AND b=?', (x, y)).fetchone()
        if db.execute('DELETE FROM freund_einladungen WHERE token_hash=?', (z['token_hash'],)).rowcount != 1:
            raise Fehler(404, FRIEND_INVITATION_INVALID)
        already = f is not None and f['status'] == 'ok'
        if f is None:
            db.execute("INSERT INTO freundschaften VALUES(?,?,'ok',?,?)", (x, y, inviter, now()))
        elif not already:
            db.execute("UPDATE freundschaften SET status='ok', zeit=? WHERE a=? AND b=?", (now(), x, y))
        db.execute('COMMIT')
    except BaseException:
        db.execute('ROLLBACK')
        raise
    h.protokoll(f'freund-einladung angenommen einlader={h.app.account_hash(inviter)} konto={h.app.account_hash(name)}')
    return 200, {'ok': True, 'bereits': already, 'freund': brief(db, inviter)}, None


# ---------- Dispatch ----------
def dispatch(h, db, me, admin, method, path, q):
    """Returns (status, data, header) or None if the path does not belong here."""
    name = me['name']
    if path == '/ich/profil':
        if method == 'GET':
            k = db.execute('SELECT anzeigename, voller_name, spitzname FROM konten WHERE name=?', (name,)).fetchone()
            return 200, {'konto': name, 'anzeigename': k['anzeigename'], 'voller_name': k['voller_name'],
                         'spitzname': k['spitzname'], 'bild': image_url(db, name)}, None
        if method == 'PUT':
            b = h.body()
            if not isinstance(b, dict):
                raise Fehler(400, 'Body ungültig.')
            db.execute('BEGIN IMMEDIATE')
            h.app.require_account(db, name)
            k = db.execute('SELECT anzeigename, voller_name, spitzname FROM konten WHERE name=?', (name,)).fetchone()
            full_name = name_text(b['voller_name'], 'voller_name', 80) if 'voller_name' in b else k['voller_name']
            nickname = name_text(b['spitzname'], 'spitzname', 32) if 'spitzname' in b else k['spitzname']
            if b.get('anzeigename'):
                display = name_text(b['anzeigename'], 'anzeigename', 40, 1)
            else:
                display = nickname or full_name[:40].strip() or k['anzeigename']
            # Only what changes is checked: a name saved before this rule stays until someone changes it. A display name derived
            # from an already stored nickname or full name is no change either.
            stored = () if b.get('anzeigename') else (k['spitzname'], k['voller_name'][:40].strip())
            for new, old in ((full_name, (k['voller_name'],)), (nickname, (k['spitzname'],)), (display, (k['anzeigename'], *stored))):
                if new not in old:
                    refuse_reserved(new)
            db.execute('UPDATE konten SET voller_name=?, spitzname=?, anzeigename=?, geaendert=? WHERE name=?',
                       (full_name, nickname, display, now(), name))
            db.execute('COMMIT')
            return 200, {'konto': name, 'anzeigename': display, 'voller_name': full_name, 'spitzname': nickname, 'bild': image_url(db, name)}, None
        raise Fehler(405, 'Methode nicht erlaubt.')
    if path == '/ich/bild':
        if method == 'PUT':
            if not h.app.limits_account.erlaubt('b:' + name, 3600, IMAGE_UPLOADS_PER_HOUR):
                raise Fehler(429, 'Zu viele Bilder, bitte später erneut versuchen.', {'Retry-After': '600'})
            h.app.check_storage(db)
            data = raw_body(h, IMAGE_MAX)
            return 200, {'bild': save_image(h.app, db, name, data)}, None
        if method == 'DELETE':
            db.execute('DELETE FROM profilbilder WHERE konto=?', (name,))
            return 200, {'bild': None}, None
        raise Fehler(405, 'Methode nicht erlaubt.')
    m = re.fullmatch(r'/bild/([a-z0-9._-]{2,32})', path)
    if m:
        if method != 'GET':
            raise Fehler(405, 'Methode nicht erlaubt.')
        z = db.execute('''SELECT p.typ, p.daten, p.hash FROM profilbilder p JOIN konten k ON k.name=p.konto
                          WHERE p.konto=? AND k.aktiv=1''', (m.group(1),)).fetchone()
        # Only authorised users (self, admin, friend, sender of a request); otherwise the same answer as without a picture
        if not z or z['typ'] not in MIME.values() or not (admin or relation(db, name, m.group(1)) in ('selbst', 'ja', 'eingang')):
            raise Fehler(404, 'Kein Bild.')
        immutable = q.get('v') == z['hash']
        return 200, bytes(z['daten']), {
            'Content-Type': z['typ'],
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Content-Disposition': 'inline; filename="profilbild.webp"',
            'Cache-Control': 'private, max-age=31536000, immutable' if immutable else 'private, no-cache',
            'ETag': '"' + z['hash'] + '"'}
    m = re.fullmatch(r'/konten/([a-z0-9._-]{2,32})', path)
    if m:
        if method != 'GET':
            raise Fehler(405, 'Methode nicht erlaubt.')
        other = m.group(1)
        k = db.execute('SELECT name, anzeigename, voller_name, spitzname FROM konten WHERE name=? AND aktiv=1', (other,)).fetchone()
        friend_state = relation(db, name, other)
        # No account lookup: missing, inactive and foreign accounts answer the same (404 "Nicht gefunden.")
        if not k or not (admin or friend_state in ('selbst', 'ja', 'eingang')):
            raise Fehler(404, 'Nicht gefunden.')
        d = {'name': k['name'], 'anzeigename': k['anzeigename'], 'spitzname': k['spitzname'], 'bild': image_url(db, other), 'freund': friend_state}
        if admin or friend_state in ('ja', 'selbst'):
            d['voller_name'] = k['voller_name']
        return 200, d, None
    if path in ('/freund-einladung', '/freund-einladung/vorschau', '/freund-einladung/annehmen'):
        # Own path instead of /freunde/einladung: an account may be named "einladung" and would otherwise be in the way
        if path == '/freund-einladung' and method == 'DELETE':
            return withdraw_invitation(h, db, me)
        if method != 'POST':
            raise Fehler(405, 'Methode nicht erlaubt.')
        if path == '/freund-einladung':
            h.login_only(me)
            return create_invitation(h, db, me)
        return (invitation_preview if path.endswith('/vorschau') else accept_invitation)(h, db, me)
    if path == '/freunde':
        if method == 'GET':
            if admin and q.get('alle') == '1':
                rows = db.execute('SELECT a, b, status, von, zeit FROM freundschaften ORDER BY zeit DESC LIMIT 1000').fetchall()
                return 200, {'alle': [dict(r) for r in rows]}, None
            return 200, friends_list(db, name), None
        if method == 'POST':
            if not h.app.limits_account.erlaubt('f:' + name, 3600, FRIEND_REQUESTS_PER_HOUR):
                raise Fehler(429, 'Zu viele Anfragen, bitte später erneut versuchen.', {'Retry-After': '600'})
            b = h.body()
            target = account_name(b.get('name') if isinstance(b, dict) else None)
            if target == name:
                raise Fehler(400, 'Du kannst dich nicht selbst hinzufügen.')
            # Always the same answer: no information whether the account exists or a request already exists
            answer = (202, {'ok': True, 'hinweis': 'Anfrage gesendet, falls es das Konto gibt.'}, None)
            if not target or not db.execute('SELECT 1 FROM konten WHERE name=? AND aktiv=1', (target,)).fetchone():
                return answer
            x, y = pair(name, target)
            db.execute('BEGIN IMMEDIATE')
            try:
                h.app.require_account(db, name)
                f = db.execute('SELECT status, von FROM freundschaften WHERE a=? AND b=?', (x, y)).fetchone()
                if not f:
                    if request_allowed(db, name, target):    # otherwise silently the same answer
                        db.execute("INSERT INTO freundschaften VALUES(?,?,'offen',?,?)", (x, y, name, now()))
                elif f['status'] == 'offen' and f['von'] == target:      # counter-request: friends as a result
                    db.execute("UPDATE freundschaften SET status='ok', zeit=? WHERE a=? AND b=?", (now(), x, y))
                db.execute('COMMIT')
            except BaseException:
                db.execute('ROLLBACK')
                raise
            return answer
        raise Fehler(405, 'Methode nicht erlaubt.')
    m = re.fullmatch(r'/freunde/([a-z0-9._-]{2,32})(?:/(annehmen|ablehnen))?', path)
    if m:
        sent_name, action = m.group(1), m.group(2)
        if action and method == 'POST':
            db.execute('BEGIN IMMEDIATE')   # before the look at the request: neither account can be renamed between the look and the answer
            other, limit = rename.named_in_path(db, sent_name)
            x, y = pair(name, other)
            f = db.execute("SELECT status, von, zeit FROM freundschaften WHERE a=? AND b=?", (x, y)).fetchone()
            if not f or f['status'] != 'offen' or f['von'] != other or f['zeit'] >= limit:
                raise Fehler(404, 'Keine offene Anfrage.')
            if action == 'annehmen':
                db.execute("UPDATE freundschaften SET status='ok', zeit=? WHERE a=? AND b=?", (now(), x, y))
            else:
                db.execute('DELETE FROM freundschaften WHERE a=? AND b=?', (x, y))
                db.execute('DELETE FROM freund_ablehnungen WHERE abgelehnt_am<?', (now() - FRIEND_BLOCK_MS,))
                db.execute('INSERT OR REPLACE INTO freund_ablehnungen VALUES(?,?,?)', (other, name, now()))
            db.execute('COMMIT')
            return 200, friends_list(db, name), None
        if not action and method == 'DELETE':                  # Remove a friend or withdraw an own request
            db.execute('BEGIN IMMEDIATE')
            other, limit = rename.named_in_path(db, sent_name)
            db.execute('DELETE FROM freundschaften WHERE a=? AND b=? AND zeit<?', (*pair(name, other), limit))
            db.execute('COMMIT')
            return 200, friends_list(db, name), None
        raise Fehler(405, 'Methode nicht erlaubt.')
    m = re.fullmatch(r'/verwaltung/konten/([a-z0-9._-]{2,32})/bild', path)
    if m:
        if not admin:
            raise Fehler(403, 'Nur für Admins.')
        if method != 'DELETE':
            raise Fehler(405, 'Methode nicht erlaubt.')
        db.execute('BEGIN IMMEDIATE')
        account = rename.current_names(db, [m.group(1)])[m.group(1)]
        db.execute('DELETE FROM profilbilder WHERE konto=?', (account,))
        db.execute('COMMIT')
        return 200, {'bild': None}, None
    return None


def me_extra(db, name):
    k = db.execute('SELECT voller_name, spitzname, sprache FROM konten WHERE name=?', (name,)).fetchone()
    return {'voller_name': k['voller_name'] if k else '', 'spitzname': k['spitzname'] if k else '', 'bild': image_url(db, name),
            'sprache': k['sprache'] if k else None}
