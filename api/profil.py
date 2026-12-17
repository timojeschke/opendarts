# SPDX-License-Identifier: AGPL-3.0-or-later
"""Profil & Freunde für die Darts-API (eigenes Modul, in darts_api.py nur eingehängt).

- Kontofelder: voller_name (bis 80), spitzname (bis 32); der Anzeigename folgt dem Spitznamen, sonst dem vollen Namen.
- Profilbild: nur PNG, JPEG, WebP (Magic Bytes), höchstens 1 MB. Der Server kodiert mit Pillow (python3-pil) neu:
  quadratisch zugeschnitten, höchstens 512 px, Ausgabe WebP, ohne Metadaten. Fehlt Pillow, ist der Upload aus (503).
  Ablage als Blob in der DB, Auslieferung nur an Angemeldete mit eigenem Content-Type, nosniff und CSP sandbox.
- Freunde: Anfrage, annehmen, ablehnen, entfernen. Gleiche Antwort für „gibt es nicht“ und „schon angefragt“.
- Freundes-Einladung (QR-Code und Link): Token 24 Bytes, in der DB nur als SHA-256, 24 h gültig, einmal verwendbar, höchstens 5 offene je Konto.
  Der Einladende erzeugt, der Eingeladene sieht eine Vorschau (Anzeigename) und nimmt per Klick an. Alle Fehlerfälle antworten gleich.

Hilfen für andere Module (z. B. Online-Matches): sind_freunde(db, a, b), freunde_von(db, konto), bild_url(db, konto).
"""
import hashlib
import io
import re
import secrets
import threading
import unicodedata

try:  # Pillow nur auf dem Server bzw. CI; ohne Pillow ist der Upload abgeschaltet
    from PIL import Image, ImageOps
    Image.MAX_IMAGE_PIXELS = 2048 * 2048
except Exception:  # noqa: BLE001
    Image = None
    ImageOps = None

Fehler = None
jetzt = None


def binde(fehler_klasse, jetzt_fn):
    """Von darts_api.py aufgerufen: gemeinsame Fehlerklasse und Uhr."""
    global Fehler, jetzt
    Fehler = fehler_klasse
    jetzt = jetzt_fn


SCHEMA_PROFIL = 4
BILD_MAX = 1024 * 1024
BILD_MAX_SEITE = 2048          # vor dem Dekodieren aus dem Header geprüft (der Client sendet 512 x 512)
BILD_PARALLEL = 2              # höchstens so viele Dekodier-/Kodier-Läufe gleichzeitig (ein 2048²-Bild belegt über 100 MB)
BILD_WARTE = 2.0               # Sekunden Wartezeit auf einen freien Platz, danach 429
BILD_ZIEL = 512                # Ausgabe höchstens 512 x 512
BILD_UPLOADS_PRO_STUNDE = 20
FREUND_ANFRAGEN_PRO_STUNDE = 20
FREUND_OFFEN_MAX = 50          # offene ausgehende Anfragen je Konto
FREUND_SPERRE_MS = 24 * 3600 * 1000   # nach „ablehnen“ darf derselbe Absender dem Ziel so lange nicht erneut anfragen
FREUND_EINLADUNG_DAUER = 24 * 3600 * 1000   # eine Einladung gilt 24 Stunden und ist einmal verwendbar
FREUND_EINLADUNG_MAX = 5                    # offene Einladungen je Konto; eine sechste ersetzt die älteste (kein 429: der Nutzer sieht sie nicht)
FREUND_EINLADUNG_PRO_STUNDE = 20            # neue Einladungen je Konto und Stunde
FREUND_EINLADUNG_IP_FENSTER = 15 * 60       # Vorschau und Annehmen je IP: höchstens FREUND_EINLADUNG_IP_MAX je Fenster (wie gast.py)
FREUND_EINLADUNG_IP_MAX = 20                # ein Ablauf braucht zwei Aufrufe (Vorschau, Annehmen)
FREUND_EINLADUNG_FEHL_FENSTER = 60          # globales Budget nur für Fehlversuche, richtige Annahmen verbrauchen nichts
FREUND_EINLADUNG_FEHL_MAX = 600
FREUND_EINLADUNG_FEHL_SCHLUESSEL = 'fef:*'
FREUND_EINLADUNG_TOKEN_RE = re.compile(r'[A-Za-z0-9_-]{32}')   # secrets.token_urlsafe(24) ergibt genau 32 Zeichen
FREUND_EINLADUNG_UNGUELTIG = 'Einladung ungültig oder abgelaufen.'
MARKEN_MAX = 2                 # kombinierende Zeichen hintereinander (gegen gestapelte „Zalgo“-Namen)
NAME_RE = re.compile(r'^[a-z0-9][a-z0-9._-]{1,31}$')
MIME = {'PNG': 'image/png', 'JPEG': 'image/jpeg', 'WEBP': 'image/webp'}
UNSICHTBAR = set(range(0x200B, 0x2010)) | set(range(0x202A, 0x202F)) | set(range(0x2066, 0x206A)) | {0x2028, 0x2029, 0xFEFF}
# Zeichen, die wie Buchstaben eingestuft sind, aber leer aussehen (Hangul-Füller, Braille-Leerzeichen): zählen nicht als sichtbar
LEER_AUSSEHEND = {0x115F, 0x1160, 0x3164, 0xFFA0, 0x2800, 0x17B4, 0x17B5, 0x180E, 0x034F}
_BILD_PLAETZE = threading.BoundedSemaphore(BILD_PARALLEL)


# ---------- Datenbank ----------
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
SCHEMA_2 = (   # abgelehnte Anfragen: Sperre je Absender → Ziel (die Anfrage selbst wird gelöscht)
    """CREATE TABLE freund_ablehnungen(von TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
       ziel TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE, abgelehnt_am INTEGER NOT NULL, PRIMARY KEY(von, ziel))""",
)

SCHEMA_3 = (   # Freundes-Einladungen (QR-Code und Link): nur der Hash des Tokens liegt in der DB
    """CREATE TABLE freund_einladungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
       erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL)""",
    "CREATE INDEX freund_einladungen_konto ON freund_einladungen(konto)",
)

SCHEMA_4 = (   # Sprache je Konto: NULL = nie gewählt (Mails deutsch, Browser entscheidet), sonst 'de' oder 'en'
    "ALTER TABLE konten ADD COLUMN sprache TEXT CHECK(sprache IS NULL OR sprache IN ('de','en'))",
)


def _stand(db):
    z = db.execute("SELECT wert FROM meta WHERE schluessel='schema_profil'").fetchone()
    return int(z['wert']) if z else 0


def migriere(db):
    """Eigene Schema-Nummer (meta.schema_profil), unabhängig von der Haupt-Migration.
    Der Stand wird erst unter BEGIN IMMEDIATE gelesen: zwei gleichzeitige Starts migrieren nicht doppelt."""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='konten'").fetchone():
        return   # Teil-DB (z. B. in Migrationstests) ohne Kontentabelle
    if _stand(db) >= SCHEMA_PROFIL:
        return   # schneller Weg ohne Schreibsperre
    db.execute('BEGIN IMMEDIATE')
    try:
        stand = _stand(db)
        for nr, schritte in ((1, SCHEMA_1), (2, SCHEMA_2), (3, SCHEMA_3), (4, SCHEMA_4)):
            if stand < nr:
                for sql in schritte:
                    db.execute(sql)
                db.execute("INSERT OR REPLACE INTO meta VALUES('schema_profil', ?)", (str(nr),))
        db.execute('COMMIT')
    except BaseException:
        db.execute('ROLLBACK')
        raise


# ---------- Eingaben ----------
def _sichtbar(c):
    """Ein Zeichen, das man sieht: kein Leerraum, keine Marke allein, kein leer aussehender Füller."""
    return unicodedata.category(c) not in ('Zs', 'Zl', 'Zp', 'Mn', 'Me') and ord(c) not in LEER_AUSSEHEND


def name_text(v, feld, hi, lo=0):
    """Freitext für Namen: NFC, keine Steuer- oder Formatzeichen (auch keine Bidi-Overrides), Leerraum zusammengefasst."""
    if v is None:
        v = ''
    if not isinstance(v, str) or len(v) > hi * 4:
        raise Fehler(400, f'Feld {feld} ungültig.')
    v = unicodedata.normalize('NFC', v)
    marken = 0
    for c in v:
        if unicodedata.category(c) in ('Cc', 'Cf', 'Cs', 'Co', 'Cn') or ord(c) in UNSICHTBAR:
            raise Fehler(400, f'Feld {feld} enthält unerlaubte Zeichen.')
        marken = marken + 1 if unicodedata.category(c) in ('Mn', 'Me') else 0
        if marken > MARKEN_MAX:
            raise Fehler(400, f'Feld {feld} enthält zu viele kombinierende Zeichen.')
    if v and not any(_sichtbar(c) for c in v):
        raise Fehler(400, f'Feld {feld} braucht mindestens ein sichtbares Zeichen.')
    v = ' '.join(v.split())
    if not lo <= len(v) <= hi:
        raise Fehler(400, f'Feld {feld}: {lo} bis {hi} Zeichen.')
    return v


def konto_name(v):
    if not isinstance(v, str):
        return None
    v = v.strip().lower()
    return v if NAME_RE.match(v) else None


# ---------- Profilbild ----------
def bild_format(daten):
    """Format nur an den Magic Bytes erkennen (Content-Type zählt nicht). SVG, GIF usw. sind nie erlaubt."""
    if daten[:8] == b'\x89PNG\r\n\x1a\n':
        return 'PNG'
    if daten[:3] == b'\xff\xd8\xff':
        return 'JPEG'
    if daten[:4] == b'RIFF' and daten[8:12] == b'WEBP':
        return 'WEBP'
    return None


def _bild_umwandeln(im):
    """Dekodiert, schneidet quadratisch zu und kodiert als WebP (der speicherhungrige Teil, nur unter _BILD_PLAETZE)."""
    im.seek(0)                                     # bei Animationen nur das erste Bild
    im.load()                                      # erst jetzt dekodieren
    im = ImageOps.exif_transpose(im)
    im = im.convert('RGBA' if im.mode in ('RGBA', 'LA', 'P', 'PA') else 'RGB')
    s = min(im.size)
    x0, y0 = (im.size[0] - s) // 2, (im.size[1] - s) // 2
    im = im.crop((x0, y0, x0 + s, y0 + s))
    if s > BILD_ZIEL:
        im = im.resize((BILD_ZIEL, BILD_ZIEL), Image.LANCZOS)
    aus = io.BytesIO()
    im.save(aus, 'WEBP', quality=86, method=4)     # ohne exif/icc_profile-Parameter: keine Metadaten
    return aus.getvalue()


def bild_neu_kodieren(daten):
    """Prüft und kodiert neu: Ergebnis (mime, bytes). Metadaten (EXIF, XMP, ICC, Kommentare) verschwinden dabei."""
    if not isinstance(daten, (bytes, bytearray)) or not daten:
        raise Fehler(400, 'Kein Bild.')
    if len(daten) > BILD_MAX:
        raise Fehler(413, 'Bild zu groß (höchstens 1 MB).')
    fmt = bild_format(daten)
    if not fmt:
        raise Fehler(415, 'Nur PNG, JPEG oder WebP.')
    if Image is None:
        raise Fehler(503, 'Bild-Upload ist auf diesem Server nicht verfügbar (Pillow fehlt).')
    try:
        im = Image.open(io.BytesIO(bytes(daten)))      # liest nur den Header
        if im.format != fmt:
            raise Fehler(415, 'Dateiinhalt passt nicht zum Format.')
        w, h = im.size
        if not (16 <= w <= BILD_MAX_SEITE and 16 <= h <= BILD_MAX_SEITE):
            raise Fehler(400, f'Bild muss zwischen 16 und {BILD_MAX_SEITE} Pixel groß sein.')
        if not _BILD_PLAETZE.acquire(timeout=BILD_WARTE):
            raise Fehler(429, 'Server ausgelastet, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
        try:
            return 'image/webp', _bild_umwandeln(im)
        finally:
            _BILD_PLAETZE.release()
    except Fehler:
        raise
    except Exception:  # noqa: BLE001  (DecompressionBombError, defekte Dateien, …)
        raise Fehler(400, 'Bild konnte nicht gelesen werden.')


def bild_speichern(db, konto, daten):
    mime, roh = bild_neu_kodieren(daten)
    hsh = hashlib.sha256(roh).hexdigest()[:16]
    db.execute('INSERT OR REPLACE INTO profilbilder VALUES(?,?,?,?,?)', (konto, mime, roh, hsh, jetzt()))
    return f'/api/bild/{konto}?v={hsh}'


def bild_url(db, konto):
    z = db.execute('SELECT hash FROM profilbilder WHERE konto=?', (konto,)).fetchone()
    return f'/api/bild/{konto}?v={z["hash"]}' if z else None


def bild_urls(db):
    return {r['konto']: f'/api/bild/{r["konto"]}?v={r["hash"]}' for r in db.execute('SELECT konto, hash FROM profilbilder')}


def roh_body(handler, maximum):
    typ = (handler.headers.get('Content-Type') or '').split(';')[0].strip().lower()
    if typ != 'application/octet-stream':
        raise Fehler(415, 'Content-Type application/octet-stream erforderlich.')
    try:
        laenge = int(handler.headers.get('Content-Length'))
    except (TypeError, ValueError):
        raise Fehler(411, 'Content-Length fehlt.')
    if laenge < 0 or laenge > maximum:
        raise Fehler(413, 'Bild zu groß (höchstens 1 MB).')
    return handler.rfile.read(laenge)


def binaer(pfad, methode):
    """Für die CSRF-Prüfung: dieser Pfad nimmt application/octet-stream statt JSON (Origin wird trotzdem geprüft)."""
    return pfad == '/ich/bild' and methode == 'PUT'


# ---------- Freunde ----------
def paar(x, y):
    return (x, y) if x < y else (y, x)


def sind_freunde(db, a, b):
    if a == b:
        return False
    x, y = paar(a, b)
    return bool(db.execute("SELECT 1 FROM freundschaften WHERE a=? AND b=? AND status='ok'", (x, y)).fetchone())


def beziehung(db, ich, anderer):
    """Sicht von ich auf anderer: 'selbst', 'ja' (befreundet), 'angefragt' (ich habe angefragt),
    'eingang' (anderer hat mir angefragt) oder 'nein'."""
    if ich == anderer:
        return 'selbst'
    x, y = paar(ich, anderer)
    f = db.execute('SELECT status, von FROM freundschaften WHERE a=? AND b=?', (x, y)).fetchone()
    if not f:
        return 'nein'
    return 'ja' if f['status'] == 'ok' else 'angefragt' if f['von'] == ich else 'eingang'


def freunde_von(db, konto):
    rows = db.execute("""SELECT CASE WHEN a=? THEN b ELSE a END AS f FROM freundschaften
                         WHERE (a=? OR b=?) AND status='ok'""", (konto, konto, konto)).fetchall()
    return [r['f'] for r in rows]


def anfrage_erlaubt(db, von, ziel):
    """Neue Anfrage von → ziel? Nein bei 24-h-Sperre nach „ablehnen“ oder bei 50 offenen ausgehenden Anfragen.
    Der Aufrufer antwortet in beiden Fällen neutral wie sonst (keine Auskunft über die Ablehnung)."""
    if db.execute('SELECT 1 FROM freund_ablehnungen WHERE von=? AND ziel=? AND abgelehnt_am>?',
                  (von, ziel, jetzt() - FREUND_SPERRE_MS)).fetchone():
        return False
    offen = db.execute("SELECT COUNT(*) AS n FROM freundschaften WHERE von=? AND status='offen'", (von,)).fetchone()['n']
    return offen < FREUND_OFFEN_MAX


def kurz(db, name, urls=None):
    k = db.execute('SELECT name, anzeigename, spitzname FROM konten WHERE name=? AND aktiv=1', (name,)).fetchone()
    if not k:
        return None
    return {'name': k['name'], 'anzeigename': k['anzeigename'], 'spitzname': k['spitzname'],
            'bild': (urls or {}).get(k['name']) if urls is not None else bild_url(db, k['name'])}


def freunde_liste(db, ich):
    urls = bild_urls(db)
    rows = db.execute('SELECT a, b, status, von, zeit FROM freundschaften WHERE a=? OR b=? ORDER BY zeit DESC', (ich, ich)).fetchall()
    freunde, eingang, ausgang = [], [], []
    for r in rows:
        anderer = r['b'] if r['a'] == ich else r['a']
        k = kurz(db, anderer, urls)
        if not k:
            continue
        k['seit'] = r['zeit']
        if r['status'] == 'ok':
            freunde.append(k)
        elif r['von'] == ich:
            # Wer anfragt, sieht Bild und Namen erst nach der Annahme (sonst Namensorakel per Anfrage an geratene Konten)
            ausgang.append({'name': k['name'], 'bild': None, 'seit': k['seit']})
        else:
            eingang.append(k)
    freunde.sort(key=lambda x: x['anzeigename'].lower())
    return {'freunde': freunde, 'eingang': eingang, 'ausgang': ausgang}


# ---------- Freundes-Einladung (QR-Code und Link) ----------
def einladung_hash(token):
    """SHA-256 reicht: Das Token hat 192 Bit Zufall, Raten ist aussichtslos (anders als bei den 9-stelligen Gast-Codes)."""
    return hashlib.sha256(token.encode()).hexdigest()


def einladung_erzeugen(h, db, ich):
    """Neue Einladung. Abgelaufene fallen weg; hat das Konto schon 5 offene, fällt die älteste weg. Das Token steht nur in dieser Antwort."""
    name = ich['name']
    if not h.app.limits.erlaubt('fe:' + name, 3600, FREUND_EINLADUNG_PRO_STUNDE):
        raise Fehler(429, 'Zu viele neue Einladungen, bitte später erneut versuchen.', {'Retry-After': '600'})
    h.app.speicher_pruefen(db)
    token = secrets.token_urlsafe(24)
    t = jetzt()
    db.execute('BEGIN IMMEDIATE')
    try:
        db.execute('DELETE FROM freund_einladungen WHERE laeuft_ab<=?', (t,))
        db.execute("""DELETE FROM freund_einladungen WHERE konto=? AND token_hash NOT IN
                      (SELECT token_hash FROM freund_einladungen WHERE konto=? ORDER BY erstellt DESC, rowid DESC LIMIT ?)""",
                   (name, name, FREUND_EINLADUNG_MAX - 1))
        db.execute('INSERT INTO freund_einladungen VALUES(?,?,?,?)', (einladung_hash(token), name, t, t + FREUND_EINLADUNG_DAUER))
        db.execute('COMMIT')
    except BaseException:
        db.execute('ROLLBACK')
        raise
    h.protokoll(f'freund-einladung erzeugt konto={name}')
    return 200, {'token': token, 'gueltig_s': FREUND_EINLADUNG_DAUER // 1000, 'laeuft_ab': t + FREUND_EINLADUNG_DAUER}, None


def einladungen_widerrufen(db, konto):
    """Löscht alle offenen Freund-Einladungen eines Kontos; Anzahl der gelöschten. Aufrufer: Sicherheitsereignisse (über App.zugang_widerrufen)
    und der Endpunkt DELETE /freund-einladung. Das Token ist ein Inhaber-Token: Es darf Passwortwechsel, Reset, Deaktivieren und
    „Sitzungen beenden“ nicht überleben, sonst bindet ein Angreifer mit altem Zugang noch später ein Konto an sich."""
    return db.execute('DELETE FROM freund_einladungen WHERE konto=?', (konto,)).rowcount


def einladung_zurueckziehen(h, db, ich):
    """Zieht alle offenen Einladungen des eigenen Kontos zurück (Link verschickt oder QR-Code gezeigt und nicht mehr gewollt)."""
    h.nur_login(ich)
    if not h.app.limits.erlaubt('fz:' + ich['name'], 3600, FREUND_EINLADUNG_PRO_STUNDE):
        raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': '600'})
    n = einladungen_widerrufen(db, ich['name'])
    h.protokoll(f'freund-einladung zurueckgezogen konto={ich["name"]} anzahl={n}')
    return 200, {'ok': True, 'anzahl': n}, None


def _einladung_gesperrt(db, name, einlader):
    """Gesperrt (24-h-Sperre nach „ablehnen“, 50 offene Anfragen): keine Freundschaft, und in keiner der beiden Richtungen wäre eine Anfrage erlaubt."""
    x, y = paar(name, einlader)
    return (db.execute('SELECT 1 FROM freundschaften WHERE a=? AND b=?', (x, y)).fetchone() is None
            and not (anfrage_erlaubt(db, einlader, name) or anfrage_erlaubt(db, name, einlader)))


def _einladung_token(h, ich):
    """Gemeinsamer Eingang von Vorschau und Annehmen: nur Login-Sitzung, Limits wie gast.py, Token aus dem Body (nie aus Query oder Pfad)."""
    h.nur_login(ich)
    if h.app.limits_global.voll(FREUND_EINLADUNG_FEHL_SCHLUESSEL, FREUND_EINLADUNG_FEHL_FENSTER, FREUND_EINLADUNG_FEHL_MAX):
        raise Fehler(429, 'Gerade zu viele Versuche, bitte kurz warten.', {'Retry-After': str(FREUND_EINLADUNG_FEHL_FENSTER)})
    if not h.app.limits.erlaubt('fp:' + h.ip(), FREUND_EINLADUNG_IP_FENSTER, FREUND_EINLADUNG_IP_MAX):
        raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': str(FREUND_EINLADUNG_IP_FENSTER)})
    token = h.body_objekt().get('token')
    return token if isinstance(token, str) and FREUND_EINLADUNG_TOKEN_RE.fullmatch(token) else None


def _einladung_ungueltig(h):
    """Zählt den Fehlversuch (nur diese verbrauchen das globale Budget) und liefert die einheitliche Fehlerantwort."""
    h.app.limits_global.erlaubt(FREUND_EINLADUNG_FEHL_SCHLUESSEL, FREUND_EINLADUNG_FEHL_FENSTER, FREUND_EINLADUNG_FEHL_MAX)
    h.protokoll(f'freund-einladung fehl ip={h.ip()}')
    return Fehler(404, FREUND_EINLADUNG_UNGUELTIG)


def _einladung_lesen(db, token):
    """Gültige Einladung (nicht abgelaufen, Einladender aktiv) oder None. Unbekannt, abgelaufen und verbraucht sind nicht zu unterscheiden."""
    if token is None:
        return None
    return db.execute("""SELECT e.token_hash, e.konto, k.anzeigename FROM freund_einladungen e JOIN konten k ON k.name=e.konto
                         WHERE e.token_hash=? AND e.laeuft_ab>? AND k.aktiv=1""", (einladung_hash(token), jetzt())).fetchone()


def einladung_vorschau(h, db, ich):
    """Anzeigename und Kontoname des Einladenden, nur mit gültigem Token. Ändert nichts. Gleiche Sperre wie beim Annehmen: dann 404.
    Der Kontoname steht dabei, damit ein Einladender mit gleichem Anzeigenamen wie ein Bekannter auffällt."""
    z = _einladung_lesen(db, _einladung_token(h, ich))
    if not z:
        raise _einladung_ungueltig(h)
    if z['konto'] == ich['name']:
        raise Fehler(400, 'Das ist deine eigene Einladung.')
    if _einladung_gesperrt(db, ich['name'], z['konto']):
        raise _einladung_ungueltig(h)
    return 200, {'anzeigename': z['anzeigename'], 'konto': z['konto'],
                 'bereits_befreundet': sind_freunde(db, ich['name'], z['konto'])}, None


def einladung_annehmen(h, db, ich):
    """Legt die Freundschaft direkt an (beide bestätigt) und entwertet das Token. Eine offene Anfrage zwischen beiden wird bestätigt.
    Sind beide schon befreundet, ist das Token trotzdem verbraucht: Ein vorgelegtes Token bleibt nicht liegen. Gesperrt (24-h-Sperre nach
    „ablehnen“, 50 offene Anfragen) ist es nur, wenn keine der beiden Richtungen als Anfrage erlaubt wäre; dann bleibt das Token, die
    Antwort ist dieselbe wie bei ungültigem Token."""
    token, name = _einladung_token(h, ich), ich['name']
    h.app.speicher_pruefen(db)
    db.execute('BEGIN IMMEDIATE')
    try:
        z = _einladung_lesen(db, token)
        if not z:
            raise _einladung_ungueltig(h)
        einlader = z['konto']
        if einlader == name:
            raise Fehler(400, 'Das ist deine eigene Einladung.')
        if _einladung_gesperrt(db, name, einlader):
            raise Fehler(404, FREUND_EINLADUNG_UNGUELTIG)
        x, y = paar(name, einlader)
        f = db.execute('SELECT status FROM freundschaften WHERE a=? AND b=?', (x, y)).fetchone()
        if db.execute('DELETE FROM freund_einladungen WHERE token_hash=?', (z['token_hash'],)).rowcount != 1:
            raise Fehler(404, FREUND_EINLADUNG_UNGUELTIG)
        bereits = f is not None and f['status'] == 'ok'
        if f is None:
            db.execute("INSERT INTO freundschaften VALUES(?,?,'ok',?,?)", (x, y, einlader, jetzt()))
        elif not bereits:
            db.execute("UPDATE freundschaften SET status='ok', zeit=? WHERE a=? AND b=?", (jetzt(), x, y))
        db.execute('COMMIT')
    except BaseException:
        db.execute('ROLLBACK')
        raise
    h.protokoll(f'freund-einladung angenommen einlader={einlader} konto={name}')
    return 200, {'ok': True, 'bereits': bereits, 'freund': kurz(db, einlader)}, None


# ---------- Verteilung ----------
def verteile(h, db, ich, admin, methode, pfad, q):
    """Gibt (status, daten, kopf) zurück oder None, wenn der Pfad nicht hierher gehört."""
    name = ich['name']
    if pfad == '/ich/profil':
        if methode == 'GET':
            k = db.execute('SELECT anzeigename, voller_name, spitzname FROM konten WHERE name=?', (name,)).fetchone()
            return 200, {'konto': name, 'anzeigename': k['anzeigename'], 'voller_name': k['voller_name'],
                         'spitzname': k['spitzname'], 'bild': bild_url(db, name)}, None
        if methode == 'PUT':
            b = h.body()
            if not isinstance(b, dict):
                raise Fehler(400, 'Body ungültig.')
            k = db.execute('SELECT anzeigename, voller_name, spitzname FROM konten WHERE name=?', (name,)).fetchone()
            voll = name_text(b['voller_name'], 'voller_name', 80) if 'voller_name' in b else k['voller_name']
            spitz = name_text(b['spitzname'], 'spitzname', 32) if 'spitzname' in b else k['spitzname']
            if b.get('anzeigename'):
                anzeige = name_text(b['anzeigename'], 'anzeigename', 40, 1)
            else:
                anzeige = spitz or voll[:40].strip() or k['anzeigename']
            db.execute('UPDATE konten SET voller_name=?, spitzname=?, anzeigename=?, geaendert=? WHERE name=?',
                       (voll, spitz, anzeige, jetzt(), name))
            return 200, {'konto': name, 'anzeigename': anzeige, 'voller_name': voll, 'spitzname': spitz, 'bild': bild_url(db, name)}, None
        raise Fehler(405, 'Methode nicht erlaubt.')
    if pfad == '/ich/bild':
        if methode == 'PUT':
            if not h.app.limits.erlaubt('b:' + name, 3600, BILD_UPLOADS_PRO_STUNDE):
                raise Fehler(429, 'Zu viele Bilder, bitte später erneut versuchen.', {'Retry-After': '600'})
            h.app.speicher_pruefen(db)
            daten = roh_body(h, BILD_MAX)
            return 200, {'bild': bild_speichern(db, name, daten)}, None
        if methode == 'DELETE':
            db.execute('DELETE FROM profilbilder WHERE konto=?', (name,))
            return 200, {'bild': None}, None
        raise Fehler(405, 'Methode nicht erlaubt.')
    m = re.fullmatch(r'/bild/([a-z0-9._-]{2,32})', pfad)
    if m:
        if methode != 'GET':
            raise Fehler(405, 'Methode nicht erlaubt.')
        z = db.execute('''SELECT p.typ, p.daten, p.hash FROM profilbilder p JOIN konten k ON k.name=p.konto
                          WHERE p.konto=? AND k.aktiv=1''', (m.group(1),)).fetchone()
        # Nur Berechtigte (selbst, Admin, Freund, Absender einer Anfrage); sonst dieselbe Antwort wie ohne Bild
        if not z or z['typ'] not in MIME.values() or not (admin or beziehung(db, name, m.group(1)) in ('selbst', 'ja', 'eingang')):
            raise Fehler(404, 'Kein Bild.')
        fest = q.get('v') == z['hash']
        return 200, bytes(z['daten']), {
            'Content-Type': z['typ'],
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Content-Disposition': 'inline; filename="profilbild.webp"',
            'Cache-Control': 'private, max-age=31536000, immutable' if fest else 'private, no-cache',
            'ETag': '"' + z['hash'] + '"'}
    m = re.fullmatch(r'/konten/([a-z0-9._-]{2,32})', pfad)
    if m:
        if methode != 'GET':
            raise Fehler(405, 'Methode nicht erlaubt.')
        anderer = m.group(1)
        k = db.execute('SELECT name, anzeigename, voller_name, spitzname FROM konten WHERE name=? AND aktiv=1', (anderer,)).fetchone()
        freund = beziehung(db, name, anderer)
        # Keine Kontoabfrage: Fehlendes, inaktives und fremdes Konto antworten gleich (404 „Nicht gefunden.“)
        if not k or not (admin or freund in ('selbst', 'ja', 'eingang')):
            raise Fehler(404, 'Nicht gefunden.')
        d = {'name': k['name'], 'anzeigename': k['anzeigename'], 'spitzname': k['spitzname'], 'bild': bild_url(db, anderer), 'freund': freund}
        if admin or freund in ('ja', 'selbst'):
            d['voller_name'] = k['voller_name']
        return 200, d, None
    if pfad in ('/freund-einladung', '/freund-einladung/vorschau', '/freund-einladung/annehmen'):
        # Eigener Pfad statt /freunde/einladung: Ein Konto darf „einladung“ heißen und stünde sonst im Weg
        if pfad == '/freund-einladung' and methode == 'DELETE':
            return einladung_zurueckziehen(h, db, ich)
        if methode != 'POST':
            raise Fehler(405, 'Methode nicht erlaubt.')
        if pfad == '/freund-einladung':
            h.nur_login(ich)
            return einladung_erzeugen(h, db, ich)
        return (einladung_vorschau if pfad.endswith('/vorschau') else einladung_annehmen)(h, db, ich)
    if pfad == '/freunde':
        if methode == 'GET':
            if admin and q.get('alle') == '1':
                rows = db.execute('SELECT a, b, status, von, zeit FROM freundschaften ORDER BY zeit DESC LIMIT 1000').fetchall()
                return 200, {'alle': [dict(r) for r in rows]}, None
            return 200, freunde_liste(db, name), None
        if methode == 'POST':
            if not h.app.limits.erlaubt('f:' + name, 3600, FREUND_ANFRAGEN_PRO_STUNDE):
                raise Fehler(429, 'Zu viele Anfragen, bitte später erneut versuchen.', {'Retry-After': '600'})
            b = h.body()
            ziel = konto_name(b.get('name') if isinstance(b, dict) else None)
            if ziel == name:
                raise Fehler(400, 'Du kannst dich nicht selbst hinzufügen.')
            # Immer dieselbe Antwort: keine Auskunft, ob es das Konto gibt oder schon eine Anfrage besteht
            antwort = (202, {'ok': True, 'hinweis': 'Anfrage gesendet, falls es das Konto gibt.'}, None)
            if not ziel or not db.execute('SELECT 1 FROM konten WHERE name=? AND aktiv=1', (ziel,)).fetchone():
                return antwort
            x, y = paar(name, ziel)
            db.execute('BEGIN IMMEDIATE')
            try:
                f = db.execute('SELECT status, von FROM freundschaften WHERE a=? AND b=?', (x, y)).fetchone()
                if not f:
                    if anfrage_erlaubt(db, name, ziel):    # sonst stumm dieselbe Antwort
                        db.execute("INSERT INTO freundschaften VALUES(?,?,'offen',?,?)", (x, y, name, jetzt()))
                elif f['status'] == 'offen' and f['von'] == ziel:      # Gegenanfrage: damit befreundet
                    db.execute("UPDATE freundschaften SET status='ok', zeit=? WHERE a=? AND b=?", (jetzt(), x, y))
                db.execute('COMMIT')
            except BaseException:
                db.execute('ROLLBACK')
                raise
            return antwort
        raise Fehler(405, 'Methode nicht erlaubt.')
    m = re.fullmatch(r'/freunde/([a-z0-9._-]{2,32})(?:/(annehmen|ablehnen))?', pfad)
    if m:
        anderer, aktion = m.group(1), m.group(2)
        x, y = paar(name, anderer)
        if aktion and methode == 'POST':
            f = db.execute("SELECT status, von FROM freundschaften WHERE a=? AND b=?", (x, y)).fetchone()
            if not f or f['status'] != 'offen' or f['von'] != anderer:
                raise Fehler(404, 'Keine offene Anfrage.')
            if aktion == 'annehmen':
                db.execute("UPDATE freundschaften SET status='ok', zeit=? WHERE a=? AND b=?", (jetzt(), x, y))
            else:
                db.execute('BEGIN IMMEDIATE')
                db.execute('DELETE FROM freundschaften WHERE a=? AND b=?', (x, y))
                db.execute('DELETE FROM freund_ablehnungen WHERE abgelehnt_am<?', (jetzt() - FREUND_SPERRE_MS,))
                db.execute('INSERT OR REPLACE INTO freund_ablehnungen VALUES(?,?,?)', (anderer, name, jetzt()))
                db.execute('COMMIT')
            return 200, freunde_liste(db, name), None
        if not aktion and methode == 'DELETE':                  # Freund entfernen oder eigene Anfrage zurückziehen
            db.execute('DELETE FROM freundschaften WHERE a=? AND b=?', (x, y))
            return 200, freunde_liste(db, name), None
        raise Fehler(405, 'Methode nicht erlaubt.')
    m = re.fullmatch(r'/verwaltung/konten/([a-z0-9._-]{2,32})/bild', pfad)
    if m:
        if not admin:
            raise Fehler(403, 'Nur für Admins.')
        if methode != 'DELETE':
            raise Fehler(405, 'Methode nicht erlaubt.')
        db.execute('DELETE FROM profilbilder WHERE konto=?', (m.group(1),))
        return 200, {'bild': None}, None
    return None


def ich_extra(db, name):
    k = db.execute('SELECT voller_name, spitzname, sprache FROM konten WHERE name=?', (name,)).fetchone()
    return {'voller_name': k['voller_name'] if k else '', 'spitzname': k['spitzname'] if k else '', 'bild': bild_url(db, name),
            'sprache': k['sprache'] if k else None}
