#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Darts API for the OpenDarts app: own accounts, sessions, games, statistics.

Standard library only. Contract and operation: api/LIESMICH.md.

  python3 -E -s darts_api.py [dienst]                               start the service (DARTS_DB, DARTS_API_PORT)
  python3 -I darts_api.py konto-anlegen --name alex --rolle admin   create an account, prints the invitation link
  python3 -I darts_api.py passwort-zuruecksetzen --name sam         new invitation link
  python3 -I darts_api.py sitzungen-beenden --name alex             sign out all devices (e.g. device lost), drop open pairing codes
  python3 -I darts_api.py konten                                    list accounts
  python3 -I darts_api.py konto-sperren sam                         lock an account and end its sessions
  python3 -I darts_api.py konto-entsperren sam                      unlock it again
  python3 -I darts_api.py trainingsdaten-export <zielordner>        export donated training data pseudonymised (labels.jsonl and images)
  python3 -I darts_api.py mail-setzen --name alex.muster --mail …   set the mail address of an account (for "Passwort vergessen")
"""
import argparse
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import smtplib
import sqlite3
import ssl
import sys
import threading
import time
import unicodedata
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from html import escape
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # Neighbour modules also with python3 -I
import profil as _profil  # noqa: E402  Profile & friends (api/profil.py)
import online  # Online matches (api/online.py)
import gast  # Fellow players with an account via QR code (api/gast.py)
import abzeichen  # Badges and collections (api/abzeichen.py)
import key_figures  # Totals for the admin page (api/key_figures.py)
import known_device  # Cookie for a browser that signed in before (api/known_device.py)
import rename  # Renaming the own account and former names (api/rename.py)
import trainingsdaten  # Donate training data: camera images with throw result (api/trainingsdaten.py)
import texte_en  # English error texts and mails (api/texte_en.py)

SCHEMA = 7
MAX_BODY = 256 * 1024
SITZUNG_DAUER = 30 * 24 * 3600 * 1000
SESSION_PERMANENT = 100 * 365 * 24 * 3600 * 1000   # "Stay signed in": practically never expires (until logout, password change or browser data cleared)
COOKIE_DAUERHAFT_S = 400 * 24 * 3600   # Browsers cap cookies at 400 days; renewed on every use
SESSION_REFRESH = 3600 * 1000
INVITATION_DURATION = 7 * 24 * 3600 * 1000
DELETE_GRACE = 7 * 24 * 3600 * 1000   # self-service account deletion: sign-in within this time cancels it
DELETE_PER_HOUR = 5   # attempts per account and hour (every try counts, also wrong names)
PURGE_INTERVAL_S = 3600   # default pause between two purge runs for accounts whose grace period is over (DARTS_LOESCH_PRUEFEN_S)
LOCK_ATTEMPTS = 5
LOCK_DURATION = 15 * 60 * 1000
FAILED_LOGIN_RETENTION = 30 * 24 * 3600 * 1000   # account name and IP of a failed login are kept this long after the last attempt
IP_WINDOW = 15 * 60
IP_MAX = 30
LOGIN_GROUP_MAX = 60   # login attempts per IP group and IP_WINDOW; above it the group's password checks share the scrypt slots without sign-in
FAILED_ROWS_MAX = 20000   # rows in fehlversuche (at most about 5 MiB); above it the oldest unlocked rows go
ACCOUNT_FAIL_WINDOW = 15 * 60   # soft limit per account across all IPs (memory only): this many failed attempts per window → 429
ACCOUNT_FAIL_MAX = 50
DEVICE_FAIL_WINDOW = 15 * 60   # known device (api/known_device.py): failed attempts per cookie (memory only). After ...
DEVICE_FAIL_MAX = 5            # ... this many in the window the cookie counts for nothing and the limit per account applies again
SCRYPT_PARALLEL = 2   # at most this many scrypt computations at once (128 MiB each; the unit has MemoryMax=768M)
SCRYPT_LOGIN_RESERVE = 1   # at least this many slots stay reserved for login alone: registration and reset are reachable without sign-in
SCRYPT_WAIT = 2.0    # Seconds to wait for a free slot, then 429
PAIR_DURATION = 2 * 60 * 1000   # Pair device: code is valid for at most 2 minutes, usable once
PAIR_CODE_DIGITS = 9             # 10^9 possible codes, shown in groups of three ("123 456 789")
PAIR_IP_WINDOW = 15 * 60    # Pairing attempts per IP: at most PAIR_IP_MAX per window
PAIR_IP_MAX = 10
# Global budget for FAILED attempts only (correct redemptions use nothing, guessing invalidates no codes). Guess chance: a code
# lives 2 minutes; in that time at most 2 * 600 = 1200 failed attempts fit the budget. With 10^9 codes, guessing hits a
# specific open code with at most 1200 / 10^9 = 1.2 * 10^-6.
PAIR_FAIL_WINDOW = 60
PAIR_FAIL_MAX = 600
PAIR_CREATE_MAX = 20       # new codes per account and 15 minutes
DEVICE_LABEL_LENGTH = 60             # Device label from the User-Agent (only stored, never output as HTML)
DEVICE_ID_LENGTH = 16          # Hash prefix (hex) as ID of a device session: not guessable, does not reveal the token
ACCOUNT_REQUESTS_PER_MINUTE = 300
GAMES_PER_MINUTE = 30
LANGUAGE_PER_MINUTE = 20   # PUT /ich/sprache per account
PARTICIPATION_PER_MINUTE = 10   # Removing foreign games from one's own statistics
GAMES_PER_DAY = 200        # stored games per account in rolling 24 h (counted in the DB, admins excluded)
THROWS_PER_DAY = 20000      # Storage protection: stored throws per account in rolling 24 h (one game may have up to 6000 throws)
GAMES_DAY_DURATION = 24 * 3600 * 1000
DB_MAX_BYTES = 1024 ** 3    # above it the server rejects write requests that create user data (507)
DB_WARN_SHARE = 0.7         # from this share of DB_MAX_BYTES a warning is logged, at most once per DB_WARN_WINDOW
DB_WARN_WINDOW = 3600
# Bytes of sent games per account in rolling 24 h (admins excluded), so that no account fills DB_MAX_BYTES. A game counts with its
# JSON texts, GAME_ROW_BYTES per throw and visit row (plus the player name) and GAME_BASE_BYTES. Measured growth of the database is
# about 50 KiB per game of 200 throws; an evening of 60 such games counts as about 3.5 MiB and fits into the smaller quota twice.
GAME_BASE_BYTES = 1000
GAME_ROW_BYTES = 200
GAME_DAY_BYTES = 32 * 1024 ** 2
GAME_NEW_DAYS = 7                       # for this long after registration the smaller quota applies
GAME_DAY_BYTES_NEW = 8 * 1024 ** 2
# Online matches count against the same quota (checked when a match is offered or accepted, never in the middle of a normal one).
GAME_NEW_TOTAL_BYTES = 512 * 1024 ** 2   # all accounts younger than GAME_NEW_DAYS together, sent and online games, rolling 24 h
NEW_TOTAL_MAX_AGE_S = 60                 # the sum behind it is computed from the database at most this often (see CachedTotal)
MATCH_MAX_BYTES = 32 * 1024 ** 2         # one online match; the longest one the visit limit allows counts below half of this
MATCH_FREE_BYTES = 1024 ** 2             # up to this size a match with a new account goes on although the shared quota is used up
NEW_ACCOUNTS_SQL = "SELECT name FROM konten WHERE erstellt>? AND rolle<>'admin'"
DAY_LIMIT_TEXT = 'Tageslimit für gespeicherte Spiele erreicht.'
INVITER_LIMIT_TEXT = 'Dein Gegner hat sein Tageslimit für gespeicherte Spiele erreicht.'
COOKIE = 'darts_sitzung'
# Registration, "forgot password", captcha
CODE_VALIDITY = 15 * 60 * 1000       # Mail code: 15 minutes
CODE_ATTEMPTS = 5                   # wrong inputs per code and IP group (in memory), then that group is refused
CODE_ATTEMPTS_TOTAL = 20            # wrong inputs per code from all groups, then invalid: chance to guess it at most 20 in a million
CODE_CHECK_WINDOW = 15 * 60      # Code inputs per IP
CODE_CHECK_IP_MAX = 20
MAIL_WINDOW = 3600                 # all mail limits count per hour
ENV_MAX = 10000                     # Upper bound for limits from the environment (a typo does not make a limit ineffective)
def env_int(name, default, minimum=1, maximum=ENV_MAX):
    """Limit from the environment (DARTS_<name>). If missing, the default applies. If it is not a number or lies outside minimum..maximum,
    the default applies as well, plus a WARNING on stderr with the variable name (never the value). Default bounds 1 to ENV_MAX (10000): a limit
    of 0 would block the path for everyone, a huge one would be none. Operating values never appear in the repo: protection rests on the methods (budgets, caps,
    captcha), not on limits being unknown."""
    raw = os.environ.get('DARTS_' + name, '').strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        value = None
    if value is None or value < minimum or (maximum is not None and value > maximum):
        bounds = f'ab {minimum}' if maximum is None else f'von {minimum} bis {maximum}'
        sys.stderr.write(f'WARNUNG DARTS_{name} ist keine ganze Zahl {bounds}; es gilt der Standard\n')
        return default
    return value


REGISTRIERUNG_IP_MAX = env_int('REGISTRIERUNG_IP_MAX', 20)           # Registrations per IP and hour (generous: several people behind one NAT address)
VERGESSEN_IP_MAX = env_int('VERGESSEN_IP_MAX', 10)               # "Forgot password" per IP and hour
MAIL_JE_ADRESSE_MAX = env_int('MAIL_JE_ADRESSE_MAX', 3)             # Mails per address (or username) and hour
MAIL_GLOBAL_REGISTRIERUNG_MAX = env_int('MAIL_GLOBAL_REGISTRIERUNG_MAX', 150)  # SMTP protection, not spam protection: registration mails counted in total per hour, as soon as one is due, whether or not sending succeeds (like MAIL_GLOBAL_RESET_MAX). One network is bounded by MAIL_GRUPPE_REGISTRIERUNG_MAX, but ten such networks reach the cap: the last third is reserved for networks with few requests (MAIL_RESERVE_SHARE). When reached: warning log once per hour and 503
MAIL_GLOBAL_RESET_MAX = env_int('MAIL_GLOBAL_RESET_MAX', 150)         # SMTP protection, not spam protection: reset mails due for existing accounts in total per hour, counted whether or not sending succeeds. Normal demand (a small group) is below 20, so the cap is at seven times that: it only applies to a distributed attack over dozens of networks. Unknown identifiers never count. When reached: warning log once per hour and 503 for all
MAIL_RESERVE_SHARE = 3          # 1/N of each SMTP cap is left to networks with few requests in the running hour ...
MAIL_RESERVE_REQUESTS = 3       # ... that is, up to this many requests including the current one (so at most 2 mails before)
MAIL_WARN_SCHWELLE = env_int('MAIL_WARN_SCHWELLE', 100)  # From this many counted mails per purpose and hour the service logs a warning once per hour (without address); it blocks nothing
MAIL_JE_DOMAIN_NETZ_MAX = env_int('MAIL_JE_DOMAIN_NETZ_MAX', 10)  # Due mails per (recipient domain, network), purpose and hour: one source does not flood a foreign company
MAIL_JE_DOMAIN_MAX = env_int('MAIL_JE_DOMAIN_MAX', 60)  # Due mails per recipient domain across all networks, purpose and hour. Excluded: domains with a confirmed account and large free mail providers (only the global cap applies there)
FREE_MAIL_PROVIDERS = frozenset({'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com', 'gmx.de', 'gmx.net',
                        'web.de', 't-online.de', 'yahoo.com', 'yahoo.de', 'posteo.de', 'mailbox.org',
                        'outlook.de', 'hotmail.de', 'live.de', 'freenet.de', 'gmx.at', 'gmx.ch', 'gmx.com', 'yahoo.co.uk', 'proton.me',
                        'protonmail.com', 'aol.com', 'online.de', '1und1.de', 'arcor.de', 'vodafone.de', 'mail.de', 'ymail.com', 'msn.com'})
DOMAIN_RE = re.compile(r'^(?=.{4,100}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$')


def env_domains(name):
    """Comma-separated domains from DARTS_<name>: lower case, invalid entries are dropped (the warning names only the variable)."""
    raw = [d.strip().lower() for d in os.environ.get('DARTS_' + name, '').split(',') if d.strip()]
    valid = frozenset(d for d in raw if DOMAIN_RE.match(d))
    if len(valid) < len(set(raw)):
        sys.stderr.write(f'WARNUNG DARTS_{name} enthält ungültige Einträge; sie gelten nicht\n')
    return valid


MAIL_DOMAINS_FREI = env_domains('MAIL_DOMAINS_FREI')   # Recipient domains enabled by the operator (e.g. a group of players): treated like free mail providers, only the global cap applies
ACCOUNTS_DOMAIN_SQL = "SELECT 1 FROM konten WHERE mail IS NOT NULL AND substr(mail, instr(mail, '@')) = ? LIMIT 1"   # uses the index konten_maildomain (same expression)
MAIL_JE_ADRESSE_GESAMT_MAX = env_int('MAIL_JE_ADRESSE_GESAMT_MAX', 10)  # Registration mails per address and hour across all networks (higher than MAIL_JE_ADRESSE_MAX: a stranger cannot block the owner's 3 mails per (address, network))
MAIL_JE_KONTO_RESET_MAX = env_int('MAIL_JE_KONTO_RESET_MAX', 10)       # Reset mails per account and hour across all networks (higher than MAIL_JE_ADRESSE_MAX: a stranger cannot block the owner's 3 mails per (account, network))
# Budget per IP group (IPv4 /24, IPv6 /48) and hour: one source never fills the global budgets alone this way. Every request of this kind counts,
# whether address or account are known or not (no oracle), and before the global budgets. Above it 429.
MAIL_GRUPPE_REGISTRIERUNG_MAX = env_int('MAIL_GRUPPE_REGISTRIERUNG_MAX', 15)  # several people register from one address (e.g. behind a shared connection)
MAIL_GRUPPE_RESET_MAX = env_int('MAIL_GRUPPE_RESET_MAX', 6)
CODE_REISSUE_INTERVAL = 60 * 1000        # earliest time after issuing at which the same address gets a new code
CAPTCHA_BUFFER = 300                # Seconds: used captchas stay stored this long beyond their expiry
# Hard upper limit per counter class in memory. Each class has its own table: if one fills up, the others stay untouched.
# Most tables evict the longest unused key when full (EvictingCounter: login, account, known device, failed attempts (kf:),
# captcha, code, the mail counters per IP, network or IP group), so a flood of foreign IPs or names neither blocks everyone nor
# switches off the limit per account. Only the tables of limits_mail, limits_input_total and limits_global never evict: there new
# keys stay out until old ones expire (no mail goes out), otherwise budgets like mail:global: could be displaced.
# The lock per account and IP lives in the DB (fehlversuche).
COUNTER_MAX_LOGIN = 50000           # ip:, ei:, pw: and the other counters per address or network
COUNTER_MAX_ACCOUNT = 50000         # k:, s:, kl: and the other counters per account: only signed-in requests fill this table
COUNTER_MAX_DEVICE = 50000          # failed attempts per known-device cookie: only a signed cookie fills this table
COUNTER_MAX_FAILED_ATTEMPTS = 50000    # kf:
COUNTER_MAX_MAIL = 50000            # limits_mail (non-evicting): mkc:, mail:global:, warn:; limits_ip_mail (evicting): reg:, pv:
# What a stranger can fill with new networks alone (50001 /64 keys) lives in evicting tables: cap:, cp:, reg:, pv:, m:, mk:, mdn:.
# ma: and md: never evict; a new key arises there only for a mail that passed the SMTP cap.
COUNTER_MAX_CODE = 50000            # cp: (code inputs without captcha: own table, a flood blocks no mails)
COUNTER_MAX_GLOBAL = 8              # kpf:* (global budget: own table, no foreign key can displace or lock them out)
COUNTER_MAX_CAPTCHA = 50000         # cap:
COUNTER_MAX_GROUP = 50000          # capg: and mg: (budgets per IP group), each its own table; when full the oldest key is evicted (LRU), never a block for everyone
COUNTER_CLEANUP_INTERVAL = 60.0   # Seconds: how rarely the O(n) cleanup runs once the upper limit is reached
TD_FEHL_MAX = env_int('TD_FEHL_MAX', 20)   # Training data: image requests per account and hour that fail with 400 or 413 after decoding; above it 429 before decoding
CAPTCHA_IP_MAX = env_int('CAPTCHA_IP_MAX', 60)                 # issued captchas per IP and hour
# Captcha effort: the sought number lies in 0..max, on average max/2 SHA-256. Measured with assets/konto.js in Chromium 151
# (WebCrypto, 20 runs per value): 60000 took 174 ms (desktop), 691 ms (CPU throttled 4x, mid-range phone), 990 ms (6x).
# 120000 is accordingly about 0.35 s, 1.4 s and 2 s. Per IP group max rises with the requests of the last hour (levels).
CAPTCHA_MAX = env_int('CAPTCHA_MAX', 120000, minimum=10000, maximum=2000000)                # Level 0
CAPTCHA_STUFE_ABSTAND = env_int('CAPTCHA_STUFE_ABSTAND', 10)          # this many captcha requests of the IP group in the last hour per level
CAPTCHA_STUFEN_MAX = env_int('CAPTCHA_STUFEN_MAX', 2, minimum=0, maximum=6)              # highest level: max * 2^2 (doubling per level)
CAPTCHA_GRUPPE_MAX = env_int('CAPTCHA_GRUPPE_MAX', 300)            # issued captchas per IP group and hour; above it 429
CAPTCHA_MIN_MS = env_int('CAPTCHA_MIN_MS', 3000, minimum=0, maximum=8000)               # earliest time after retrieval at which the server accepts a captcha; earlier counts as a bot (answer like success, no mail)
ENV_LIMITS = ('REGISTRIERUNG_IP_MAX', 'VERGESSEN_IP_MAX', 'MAIL_JE_ADRESSE_MAX', 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 'MAIL_GLOBAL_RESET_MAX',
                  'MAIL_WARN_SCHWELLE', 'MAIL_JE_DOMAIN_NETZ_MAX', 'MAIL_JE_DOMAIN_MAX', 'MAIL_JE_ADRESSE_GESAMT_MAX', 'MAIL_JE_KONTO_RESET_MAX',
                  'MAIL_GRUPPE_REGISTRIERUNG_MAX', 'MAIL_GRUPPE_RESET_MAX', 'TD_FEHL_MAX', 'CAPTCHA_IP_MAX', 'CAPTCHA_MAX', 'CAPTCHA_STUFE_ABSTAND',
                  'CAPTCHA_STUFEN_MAX', 'CAPTCHA_GRUPPE_MAX', 'CAPTCHA_MIN_MS')


def limits_text():
    """The effective limits as one line for the start log (numbers only, nothing secret)."""
    return 'Grenzwerte: ' + ' '.join(f'{n}={globals()[n]}' for n in ENV_LIMITS)


HONEYPOT_FIELD = 'zusatzinfo'        # invisible form field (login.html): humans leave it empty. Deliberately no name like homepage, url, website, mail or phone: password managers and browser autofill fill those
CAPTCHA_VALIDITY = 20 * 60           # Seconds
SMTP_TIMEOUT = 15
SMTP_DEFAULT_FROM = 'noreply@opendarts.eu'
NAME_MIN_WORDS = 2                # full name: first and last name
GAMES = ('121', '61', 'random', 'killer', 'x01', 'cricket', 'bobs27', 'doppelrunde', 'leiter170',
          '100darts', 't20', 'halveit', 'atc', 'shanghai', 'baseball')
ROLES = ('admin', 'spieler')
REGISTRATION_ROLE = ROLES[-1]   # lowest role, never admin
NAME_RE = re.compile(r'^[a-z0-9][a-z0-9._-]{1,31}$')
# Letters without a decomposition into base letter and accent, the German spelling of umlauts, and apostrophes (dropped)
NAME_LETTERS = str.maketrans({'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'oe', 'ł': 'l', 'đ': 'd', 'ð': 'd',
                              'þ': 'th', 'ı': 'i', "'": None, '’': None, '‘': None, '`': None, '´': None})
ACCOUNT_IN_PATH = re.compile(r'/(abzeichen|bild|freigaben|freunde|konten)/([^/]+)')   # routes that carry an account name
ONLINE_MARKER = 'online'   # stored in spiele.gesendet_von for online games scored by the server (api/online.py uses the literal), hence no account name
GUEST_NAME = 'Gast'          # replaces name and account of a player who removed their game from their own statistics
MAIL_RE = re.compile(r'^[a-z0-9._+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+\Z')   # ASCII, never a line break (header injection), no "%" (source-route notation)
CODE_RE = re.compile(r'^[0-9]{6}\Z')
SALT_RE = re.compile(r'^[0-9a-f]{24}\Z')
HEX64_RE = re.compile(r'^[0-9a-f]{64}\Z')
ID_RE = re.compile(r'^[A-Za-z0-9-]{8,64}$')
TIME_MIN = 1577836800000   # 2020-01-01
TIME_MAX = 4102444800000   # 2100-01-01
SCRYPT = dict(n=2 ** 17, r=8, p=1, dklen=32, maxmem=256 * 1024 * 1024)   # 128 MiB memory per check
BANDS = (('90+', 90, 129), ('130+', 130, 169), ('170+', 170, 180))  # not cumulative, bust does not count
TOTALS = ('darts', 'punkte', 'first9_punkte', 'first9_darts', 'legs_gewonnen', 'legs_gespielt', 'sets_gewonnen',
          'sets_gespielt', 'doppel_darts', 'doppel_treffer', 'versuche', 'checks', 'darts_checks', 'marks', 'runden')
MAXIMA = ('hoechstes_finish', 'cp', 'high', 'score')


def distance_empty():
    return {'versuche': 0, 'daneben': 0, 'daneben_cm': None, 'inkl_cm': None, 'text': '', '_summe': 0.0, '_inkl': 0.0}


def distance_finish(a):
    """Average distance to the double in cm: over the miss throws, additionally including hits (those count as 0)."""
    a['daneben_cm'] = round(a['_summe'] / a['daneben'] / 10, 1) if a['daneben'] else None
    a['inkl_cm'] = round(a['_inkl'] / a['versuche'] / 10, 1) if a['versuche'] else None
    a['text'] = f"Ø {str(a['daneben_cm']).replace('.', ',')} CM NEBEN DEM DOPPEL" if a['daneben_cm'] is not None else ''
    del a['_summe'], a['_inkl']


class Fehler(Exception):
    def __init__(self, status, text, resp_headers=None):
        super().__init__(text)
        self.status, self.text, self.resp_headers = status, text, resp_headers or {}


def js(v):
    return json.dumps(v, ensure_ascii=False, separators=(',', ':'))


def jetzt():
    return int(time.time() * 1000)


_profil.bind(Fehler, jetzt)
rename.bind(Fehler, lambda: jetzt(), js)
abzeichen.bind(Fehler)
key_figures.bind(Fehler, jetzt)


def check_accounts_once(players):
    """The accounts of the players of a game; refuses a game that names one twice."""
    accounts = [p['konto'] for p in players if p['konto']]
    if len(set(accounts)) != len(accounts):
        raise Fehler(400, 'Ein Konto ist mehrfach eingetragen.')
    return accounts


def stored_game_bytes(db, selection, params):
    """Counted bytes (see GAME_ROW_BYTES) of the games whose ids the query `selection` returns. The query is written in this
    module, every value goes through params. The player list counts twice: the result of every account is stored again in
    spiel_konten."""
    games = f"""SELECT COALESCE(SUM(? + length(CAST(einstellungen AS BLOB)) + length(CAST(ergebnis AS BLOB))
                                 + 2 * length(CAST(spieler AS BLOB))), 0) FROM spiele WHERE id IN ({selection})"""
    total = db.execute(games, (GAME_BASE_BYTES, *params)).fetchone()[0]  # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query -- fixed selections, values are bound
    for table in ('wuerfe', 'aufnahmen'):
        rows = f'SELECT COALESCE(SUM(? + length(CAST(spieler_name AS BLOB))), 0) FROM {table} WHERE spiel_id IN ({selection})'
        total += db.execute(rows, (GAME_ROW_BYTES, *params)).fetchone()[0]  # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query -- fixed tables and selections, values are bound
    return total


def online_match_bytes(db, selection, params, writer=None):
    """Counted bytes of the online matches whose ids `selection` returns (same rules as stored_game_bytes): the match itself and its
    events (every visit, correction and live dart leaves one). With `writer` only the events this account caused and those of the
    server, so that an opponent cannot use up someone's quota. The statistics of a finished match count as a game."""
    matches = f"""SELECT COALESCE(SUM(? + length(CAST(einstellungen AS BLOB)) + length(CAST(aufnahmen AS BLOB))), 0)
                  FROM online_matches WHERE id IN ({selection})"""
    total = db.execute(matches, (GAME_BASE_BYTES, *params)).fetchone()[0]  # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query -- fixed selections, values are bound
    events = f'SELECT COALESCE(SUM(? + length(CAST(daten AS BLOB))), 0) FROM online_ereignisse WHERE match IN ({selection})'
    values = (GAME_ROW_BYTES, *params)
    if writer:
        events, values = events + ' AND (konto=? OR konto IS NULL)', (*values, writer)
    total += db.execute(events, values).fetchone()[0]  # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query -- fixed selections, values are bound
    return total + stored_game_bytes(db, selection, params)


def new_account_bytes(db):
    """Counted bytes of the last 24 h of all accounts younger than GAME_NEW_DAYS together."""
    t = jetzt()
    born_after, since = t - GAME_NEW_DAYS * GAMES_DAY_DURATION, t - GAMES_DAY_DURATION
    sent = f'SELECT id FROM spiele WHERE eingang>? AND gesendet_von IN ({NEW_ACCOUNTS_SQL})'
    matches = f'SELECT id FROM online_matches WHERE geaendert>? AND (von IN ({NEW_ACCOUNTS_SQL}) OR an IN ({NEW_ACCOUNTS_SQL}))'
    return stored_game_bytes(db, sent, (since, born_after)) + online_match_bytes(db, matches, (since, born_after, born_after))


def is_new_account(db, name):
    return db.execute(f'SELECT 1 FROM konten WHERE name=? AND name IN ({NEW_ACCOUNTS_SQL})',  # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query -- fixed subquery of this module, values are bound
                      (name, jetzt() - GAME_NEW_DAYS * GAMES_DAY_DURATION)).fetchone() is not None


def sha(token):
    return hashlib.sha256(token.encode()).hexdigest()


def device_name(user_agent):
    """Device label from the User-Agent: control characters removed, whitespace trimmed, at most DEVICE_LABEL_LENGTH characters. Only stored."""
    raw = re.sub(r'\s+', ' ', ''.join(c for c in str(user_agent or '') if c.isprintable() or c.isspace())).strip()
    return raw[:DEVICE_LABEL_LENGTH] or 'Unbekanntes Gerät'


# ---------- Passwords ----------
_SCRYPT_SLOTS = threading.BoundedSemaphore(SCRYPT_PARALLEL)
# Additional barrier for computations without sign-in (registration, reset): they take a slot here first and then one from
# _SCRYPT_SLOTS. So they occupy at most SCRYPT_PARALLEL - SCRYPT_LOGIN_RESERVE of the shared slots; login keeps its own.
# Login takes only the shared slot, the order is always the same: no deadlock.
_SCRYPT_SLOTS_NO_LOGIN = threading.BoundedSemaphore(max(1, SCRYPT_PARALLEL - SCRYPT_LOGIN_RESERVE))
_DUMMY_LOCK = threading.Lock()
_DUMMY = None


def scrypt_compute(pw, salt, n, r, p, dklen, without_login=False):
    """Every scrypt computation passes through here: limits memory under many simultaneous logins (otherwise the service is OOM-killed).
    without_login=True for paths without sign-in (registration, reset): they must not occupy all slots."""
    taken = []
    try:
        for slot in ((_SCRYPT_SLOTS_NO_LOGIN, _SCRYPT_SLOTS) if without_login else (_SCRYPT_SLOTS,)):
            if not slot.acquire(timeout=SCRYPT_WAIT):
                raise Fehler(429, 'Server ausgelastet, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
            taken.append(slot)
        return hashlib.scrypt(pw.encode(), salt=salt, n=n, r=r, p=p, dklen=dklen, maxmem=SCRYPT['maxmem'])
    finally:
        for slot in reversed(taken):
            slot.release()


def hash_password(pw, without_login=False):
    salt = secrets.token_bytes(16)
    h = scrypt_compute(pw, salt, SCRYPT['n'], SCRYPT['r'], SCRYPT['p'], SCRYPT['dklen'], without_login)
    return f'scrypt${SCRYPT["n"]}${SCRYPT["r"]}${SCRYPT["p"]}${salt.hex()}${h.hex()}'


def dummy_hash():
    """Hash for the check without an account; generated only once, even with parallel first requests."""
    global _DUMMY
    with _DUMMY_LOCK:
        if _DUMMY is None:
            _DUMMY = hash_password(secrets.token_urlsafe(12))
        return _DUMMY


def hash_outdated(stored):
    """True if the hash was created with weaker parameters than SCRYPT (then re-hash at the next login)."""
    try:
        _, n_, r_, p_, _, _ = stored.split('$')
        return (int(n_), int(r_), int(p_)) != (SCRYPT['n'], SCRYPT['r'], SCRYPT['p'])
    except (ValueError, TypeError, AttributeError):
        return False


def check_password(pw, stored, without_login=False):
    """Compares in constant time; without a stored hash the comparison runs against a dummy (same duration).
    without_login=True for paths without sign-in (registration confirmation): they do not occupy all scrypt slots."""
    if not stored:
        stored, real = dummy_hash(), False
    else:
        real = True
    try:
        _, n, r, p, salt, h = stored.split('$')
        new = scrypt_compute(pw, bytes.fromhex(salt), int(n), int(r), int(p), len(h) // 2, without_login)
        return hmac.compare_digest(new.hex(), h) and real
    except (ValueError, TypeError):
        return False


def password_ok(pw):
    if not isinstance(pw, str) or not 8 <= len(pw) <= 200:
        raise Fehler(400, 'Das Passwort muss 8 bis 200 Zeichen lang sein.')
    return pw


# ---------- Database ----------
def open_db(path):
    db = sqlite3.connect(path, timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA busy_timeout=10000')
    db.execute('PRAGMA foreign_keys=ON')
    return db


def migriere(path):
    folder = os.path.dirname(os.path.abspath(path))
    os.makedirs(folder, exist_ok=True)
    db = open_db(path)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('CREATE TABLE IF NOT EXISTS meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
    row = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()
    version = int(row['wert']) if row else 0
    if version < 1:
        db.executescript('''
        BEGIN;
        CREATE TABLE konten(name TEXT PRIMARY KEY, anzeigename TEXT NOT NULL, rolle TEXT NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1,
          passwort_hash TEXT, erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL);
        CREATE TABLE sitzungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
          erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, zuletzt INTEGER NOT NULL);
        CREATE INDEX sitzungen_konto ON sitzungen(konto);
        CREATE TABLE einladungen(token_hash TEXT PRIMARY KEY, konto TEXT NOT NULL REFERENCES konten(name) ON DELETE CASCADE,
          erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, benutzt INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE fehlversuche(name TEXT PRIMARY KEY, anzahl INTEGER NOT NULL, gesperrt_bis INTEGER NOT NULL DEFAULT 0, zuletzt INTEGER NOT NULL);
        CREATE TABLE einstellungen(konto TEXT NOT NULL, spiel TEXT NOT NULL, daten TEXT NOT NULL, geaendert INTEGER NOT NULL,
          PRIMARY KEY(konto, spiel));
        CREATE TABLE profile(konto TEXT NOT NULL, spiel TEXT NOT NULL, daten TEXT NOT NULL, geaendert INTEGER NOT NULL,
          PRIMARY KEY(konto, spiel));
        CREATE TABLE spiele(id TEXT PRIMARY KEY, spiel TEXT NOT NULL, modus TEXT NOT NULL, start INTEGER NOT NULL, ende INTEGER NOT NULL,
          gesendet_von TEXT NOT NULL, eingang INTEGER NOT NULL, einstellungen TEXT NOT NULL, ergebnis TEXT NOT NULL, spieler TEXT NOT NULL);
        CREATE INDEX spiele_start ON spiele(spiel, start);
        CREATE TABLE spiel_konten(spiel_id TEXT NOT NULL REFERENCES spiele(id) ON DELETE CASCADE, spieler_idx INTEGER NOT NULL,
          konto TEXT NOT NULL, name TEXT NOT NULL, sieg INTEGER NOT NULL, ergebnis TEXT NOT NULL, PRIMARY KEY(spiel_id, spieler_idx));
        CREATE INDEX spiel_konten_konto ON spiel_konten(konto, spiel_id);
        CREATE TABLE wuerfe(spiel_id TEXT NOT NULL REFERENCES spiele(id) ON DELETE CASCADE, konto TEXT, spieler_idx INTEGER NOT NULL,
          spieler_name TEXT NOT NULL, nr INTEGER NOT NULL, x REAL, y REAL, n INTEGER NOT NULL, m INTEGER NOT NULL, zeit INTEGER NOT NULL,
          aufnahme INTEGER, rest INTEGER, gecheckt INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX wuerfe_konto_zeit ON wuerfe(konto, zeit);
        CREATE INDEX wuerfe_spiel ON wuerfe(spiel_id);
        CREATE TABLE aufnahmen(spiel_id TEXT NOT NULL REFERENCES spiele(id) ON DELETE CASCADE, konto TEXT, spieler_idx INTEGER NOT NULL,
          spieler_name TEXT NOT NULL, nr INTEGER NOT NULL, summe INTEGER NOT NULL, darts INTEGER NOT NULL, bust INTEGER NOT NULL,
          zeit INTEGER NOT NULL);
        CREATE INDEX aufnahmen_konto_zeit ON aufnahmen(konto, zeit);
        CREATE INDEX aufnahmen_spiel ON aufnahmen(spiel_id);
        INSERT OR REPLACE INTO meta VALUES('schema', '1');
        COMMIT;''')
    if version < 2:
        # Target field and distance per throw (average distance to the double)
        db.executescript('''
        BEGIN;
        ALTER TABLE wuerfe ADD COLUMN ziel_n INTEGER;
        ALTER TABLE wuerfe ADD COLUMN ziel_m INTEGER;
        ALTER TABLE wuerfe ADD COLUMN abstand_mm REAL;
        INSERT OR REPLACE INTO meta VALUES('schema', '2');
        COMMIT;''')
    if version < 3:
        # Failed attempts per account and IP (before, only per account: strangers could lock an account permanently); old counters expire
        db.executescript('''
        BEGIN;
        DROP TABLE IF EXISTS fehlversuche;
        CREATE TABLE fehlversuche(name TEXT NOT NULL, ip TEXT NOT NULL, anzahl INTEGER NOT NULL, gesperrt_bis INTEGER NOT NULL DEFAULT 0,
          zuletzt INTEGER NOT NULL, PRIMARY KEY(name, ip));
        INSERT OR REPLACE INTO meta VALUES('schema', '3');
        COMMIT;''')
    if version < 4:
        # Pair device: short-lived 9-digit code per account (stored only as HMAC), pepper is kept in meta;
        # Sessions get a kind ('login' or 'geraet') and a device label, so paired devices can be signed out individually
        db.executescript('''
        BEGIN;
        CREATE TABLE koppelcodes(konto TEXT PRIMARY KEY REFERENCES konten(name) ON DELETE CASCADE, code_hash TEXT NOT NULL UNIQUE,
          erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, benutzt INTEGER NOT NULL DEFAULT 0);
        ALTER TABLE sitzungen ADD COLUMN art TEXT NOT NULL DEFAULT 'login';
        ALTER TABLE sitzungen ADD COLUMN geraet TEXT;
        INSERT OR IGNORE INTO meta VALUES('koppel_pfeffer', '%s');
        INSERT OR REPLACE INTO meta VALUES('schema', '4');
        COMMIT;''' % secrets.token_hex(32))
    if version < 5:
        # Mail address per account (unique, lower case), codes for registration and forgotten password, used captchas
        db.executescript('''
        BEGIN;
        ALTER TABLE konten ADD COLUMN mail TEXT;
        CREATE UNIQUE INDEX konten_mail ON konten(mail) WHERE mail IS NOT NULL;
        CREATE TABLE mailcodes(zweck TEXT NOT NULL, mail TEXT NOT NULL, code_hash TEXT NOT NULL, versuche INTEGER NOT NULL DEFAULT 0,
          laeuft_ab INTEGER NOT NULL, daten TEXT NOT NULL DEFAULT '{}', PRIMARY KEY(zweck, mail));
        CREATE TABLE captcha_benutzt(challenge TEXT PRIMARY KEY, laeuft_ab INTEGER NOT NULL);
        INSERT OR REPLACE INTO meta VALUES('schema', '5');
        COMMIT;''')
    if version < 6:
        # Self-service deletion: NULL = normal or deactivated by an admin; a time = deletion due then (inactive until it passes, a sign-in cancels it)
        db.executescript('''
        BEGIN;
        ALTER TABLE konten ADD COLUMN loeschen_ab INTEGER;
        CREATE INDEX konten_loeschen_ab ON konten(loeschen_ab) WHERE loeschen_ab IS NOT NULL;
        INSERT OR REPLACE INTO meta VALUES('schema', '6');
        COMMIT;''')
    if version < 7:
        # Admin key figures: last active day per account and the number of active accounts per day (api/key_figures.py)
        db.executescript(key_figures.SCHEMA_7)
    # Key for captcha signature and mail code hashes: generated randomly once, stays in the DB
    db.execute("INSERT OR IGNORE INTO meta VALUES('captcha_schluessel', ?)", (secrets.token_hex(32),))
    # Daily limits count per sender and inbox; without an index every save would scan all old games of the account
    db.execute('CREATE INDEX IF NOT EXISTS spiele_von_eingang ON spiele(gesendet_von, eingang)')
    # Domain exception of the mail limits: "is there an account at this domain" without a table scan
    db.execute("CREATE INDEX IF NOT EXISTS konten_maildomain ON konten(substr(mail, instr(mail, '@'))) WHERE mail IS NOT NULL")
    _profil.migriere(db)
    db.close()


# ---------- Mail (SMTP only via environment) ----------
def smtp_config():
    """Reads DARTS_SMTP_* from the environment. If something is missing: 503, the log shows only the variable name (never a value)."""
    env = os.environ
    missing = [n for n in ('DARTS_SMTP_HOST', 'DARTS_SMTP_PORT', 'DARTS_SMTP_USER', 'DARTS_SMTP_PASS') if not env.get(n)]
    port = None
    if 'DARTS_SMTP_PORT' not in missing:
        try:
            port = int(env['DARTS_SMTP_PORT'])
            if not 1 <= port <= 65535:
                raise ValueError
        except ValueError:
            missing.append('DARTS_SMTP_PORT')
    if missing:
        print('Mailversand nicht eingerichtet, Umgebung unvollständig: ' + ', '.join(missing), file=sys.stderr)
        raise Fehler(503, 'Mailversand nicht eingerichtet.')
    return {'host': env['DARTS_SMTP_HOST'], 'port': port, 'user': env['DARTS_SMTP_USER'], 'pass': env['DARTS_SMTP_PASS'],
            'von': env.get('DARTS_SMTP_FROM') or SMTP_DEFAULT_FROM}


def smtp_send(conf, recipient, subject, text_, html_):
    """One mail via SMTP: port 465 = SSL, otherwise STARTTLS; certificate is verified, timeout set."""
    m = EmailMessage()
    m['From'], m['To'], m['Subject'] = conf['von'], recipient, subject
    m['Date'], m['Message-ID'] = formatdate(localtime=False), make_msgid(domain=conf['von'].rpartition('@')[2].strip('>') or None)
    m.set_content(text_)
    m.add_alternative(html_, subtype='html')
    ctx = ssl.create_default_context()
    if conf['port'] == 465:
        smtp = smtplib.SMTP_SSL(conf['host'], conf['port'], timeout=SMTP_TIMEOUT, context=ctx)
    else:
        smtp = smtplib.SMTP(conf['host'], conf['port'], timeout=SMTP_TIMEOUT)
    try:
        if conf['port'] != 465:
            smtp.starttls(context=ctx)
        smtp.login(conf['user'], conf['pass'])
        smtp.send_message(m)
    finally:
        try:
            smtp.quit()
        except (smtplib.SMTPException, OSError):
            pass


MAIL_TEXTS = {
    'registrierung': ('Dein Code zur Registrierung', 'Willkommen bei OpenDarts.', 'Dein Code zur Registrierung:'),
    'passwort': ('Dein Code zum Zurücksetzen des Passworts', 'Du möchtest dein Passwort zurücksetzen.', 'Dein Code zum Zurücksetzen:'),
    # without code: notice to an address that already has an account (the registration response stays the same for everyone)
    'vorhanden': ('Für diese Adresse gibt es schon ein Konto', 'Für diese Mail-Adresse gibt es schon ein Konto.',
                  'Wenn du dein Passwort vergessen hast, nutze auf der Anmeldeseite „Passwort vergessen“.'),
}


MAIL_RAHMEN = {'hallo': 'Hallo {name},', 'hallo_ohne': 'Hallo,', 'hinweis': 'Nicht angefordert? Ignoriere diese Mail.', 'gueltig': ('Der Code ist ', '{m} Minuten', ' gültig.')}


def mail_content(purpose, display_name, code, base_url, language='de'):
    """Subject, text and HTML (inline CSS only; the only image is the logo via absolute URL). Language 'de' or 'en' (texte_en.py)."""
    english = language == 'en'
    title, intro, line = (texte_en.MAIL if english else MAIL_TEXTS)[purpose]
    frame = texte_en.MAIL_RAHMEN if english else MAIL_RAHMEN
    minutes = CODE_VALIDITY // 60000
    notice = frame['hinweis']
    g_start, g_bold, g_end = frame['gueltig']
    g_bold = g_bold.format(m=minutes)
    # A registration mail goes to an address nobody has proven yet: a name typed by a stranger must not reach it
    greeting = frame['hallo_ohne'] if purpose == 'registrierung' else frame['hallo'].format(name=display_name)
    if code is None:
        text_ = f'{greeting}\n\n{intro}\n{line}\n\n{notice}\n\nOpenDarts\n'
    else:
        text_ = f'{greeting}\n\n{intro}\n\n{line}\n\n    {code}\n\n{g_start}{g_bold}{g_end}\n{notice}\n\nOpenDarts\n'
    code_row_html = '' if code is None else (
        f'<tr><td align="center" style="padding:18px 0;border-top:2px solid #0c0d0f;border-bottom:2px solid #0c0d0f;'
        f'font-size:40px;line-height:44px;font-weight:bold;letter-spacing:10px;color:#e3242b;">{escape(code)}</td></tr>'
        f'<tr><td style="padding:18px 0 4px;font-size:15px;line-height:22px;color:#0c0d0f;">{escape(g_start)}<b style="color:#0f7a3e;">{escape(g_bold)}</b>{escape(g_end)}</td></tr>')
    logo = escape(f'{base_url}/assets/OpenDarts-Logo-512px.png', quote=True)
    html_ = (
        f'<!doctype html><html lang="{"en" if english else "de"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        f'<title>{escape(title)}</title></head>'
        '<body style="margin:0;padding:0;background:#ffffff;">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;"><tr>'
        '<td align="center" style="padding:28px 12px;">'
        '<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" '
        'style="width:100%;max-width:480px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#0c0d0f;">'
        f'<tr><td align="center" style="padding:0 0 18px;"><img src="{logo}" width="96" height="96" alt="OpenDarts" '
        'style="display:block;border:0;width:96px;height:96px;"></td></tr>'
        '<tr><td style="height:4px;line-height:4px;font-size:0;background:#0f7a3e;">&nbsp;</td></tr>'
        f'<tr><td style="padding:24px 0 6px;font-size:26px;line-height:30px;font-weight:bold;text-transform:uppercase;color:#0c0d0f;">'
        f'{escape(title)}<span style="color:#e3242b;">.</span></td></tr>'
        f'<tr><td style="padding:0 0 4px;font-size:16px;line-height:24px;color:#0c0d0f;">{escape(greeting)}</td></tr>'
        f'<tr><td style="padding:0 0 18px;font-size:16px;line-height:24px;color:#0c0d0f;">{escape(intro)} {escape(line)}</td></tr>'
        f'{code_row_html}'
        f'<tr><td style="padding:{"18px" if code is None else "0"} 0 22px;font-size:15px;line-height:22px;color:#0c0d0f;">{notice}</td></tr>'
        '<tr><td style="padding:12px 0 0;border-top:1px solid #0c0d0f;font-size:12px;line-height:18px;letter-spacing:1px;color:#0c0d0f;">'
        'OPENDARTS</td></tr>'
        '</table></td></tr></table></body></html>')
    return f'{title} · OpenDarts', text_, html_


def check_mail(v):
    """Lower-case, ASCII-only address or error 400 (also prevents line breaks in the mail header)."""
    m = v.strip().lower() if isinstance(v, str) else ''
    if len(m) > 254 or not MAIL_RE.match(m):
        raise Fehler(400, 'Bitte eine gültige Mail-Adresse angeben.')
    return m


def hashed_lock_name(typed):
    """Name of the failed-attempt counter for anything that is no account name, a mail address above all: hashed, so the table holds
    neither addresses nor long texts. The hash is too long for an account name."""
    return sha('login\0' + typed)


def mail_count_key(mail):
    """Address for counting the mail limits: lower case, without "+tag" in the local part (a+1@x and a+2@x are the same mailbox). For Gmail additionally
    without dots and googlemail.com = gmail.com. For the counter only: the address is stored and sent unchanged."""
    local_part, _, domain = mail.strip().lower().partition('@')
    local_part = local_part.partition('+')[0]
    if domain in ('gmail.com', 'googlemail.com'):
        local_part, domain = local_part.replace('.', ''), 'gmail.com'
    return f'{local_part}@{domain}'


def account_key(name):
    """Typed name → account name: lower case, spaces become dots, umlauts and accents plain letters. The one rule for registration,
    sign-in, reset and deletion, so the name works again exactly as it was typed at registration."""
    plain = unicodedata.normalize('NFC', name.strip().lower()).translate(NAME_LETTERS)
    plain = ''.join(c for c in unicodedata.normalize('NFD', plain) if not unicodedata.combining(c))
    return re.sub(r'\s+', '.', plain)


def account_name_from(name):
    """Full name → (display name as typed, account name)."""
    if not isinstance(name, str) or len(name) > 120:
        raise Fehler(400, 'Bitte den vollen Namen angeben.')
    display = ' '.join(name.split())
    if not 1 <= len(display) <= 40 or any(ord(c) < 32 for c in display):
        raise Fehler(400, 'Der Name darf höchstens 40 Zeichen lang sein.')
    if len(display.split(' ')) < NAME_MIN_WORDS:
        raise Fehler(400, 'Bitte Vor- und Nachnamen angeben.')
    display = _profil.name_text(display, 'name', 40, 1)   # as in the profile: no bidi, zero-width or other format characters, NFC
    _profil.refuse_reserved(display)
    account = account_key(name)
    _profil.refuse_reserved(account.replace('.', ' '))   # letters that only become plain in the account name
    if not NAME_RE.match(account):
        raise Fehler(400, 'Der Name darf nur lateinische Buchstaben, Ziffern, Punkt, Bindestrich und Unterstrich enthalten '
                          'und höchstens 32 Zeichen lang sein.')
    return display, account


# ---------- Input validation ----------
def is_int(v, lo, hi):
    return isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi


def is_number(v, lo, hi):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and lo <= v <= hi


def throw_shape_ok(x, y, n, m):
    """Shape of a throw: coordinates (mm) or None, field n (0 = miss, 1-20, 25) and ring m (0-3; bull has no triple). Also for api/trainingsdaten.py."""
    return ((x is None or is_number(x, -250, 250)) and (y is None or is_number(y, -250, 250))
            and is_int(n, 0, 25) and (n <= 20 or n == 25) and is_int(m, 0, 3)
            and ((n == 0) == (m == 0)) and not (n == 25 and m == 3))


def text(v, field, lo=0, hi=60):
    if not isinstance(v, str) or not lo <= len(v) <= hi or any(ord(c) < 32 for c in v):
        raise Fehler(400, f'Feld {field} ungültig.')
    return v


def obj(v, field, max_bytes):
    if v is None:
        return {}
    if not isinstance(v, dict):
        raise Fehler(400, f'Feld {field} muss ein Objekt sein.')
    raw = json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    if len(raw.encode()) > max_bytes:
        raise Fehler(413, f'Feld {field} ist zu groß.')
    return v


def game_name(v):
    if v not in GAMES:
        raise Fehler(400, 'Unbekanntes Spiel.')
    return v


def time_value(s, end_of_day=False):
    if s is None or s == '':
        return None
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', s):
        try:
            t = time.mktime(time.strptime(s, '%Y-%m-%d'))
        except ValueError:
            raise Fehler(400, 'Datum ungültig.')
        return int((t + (86400 if end_of_day else 0)) * 1000) - (1 if end_of_day else 0)
    if re.fullmatch(r'\d{1,15}', s):
        return int(s)
    raise Fehler(400, 'Zeitangabe ungültig.')


def check_result(v, field):
    v = obj(v, field, 4096)
    if len(v) > 60:
        raise Fehler(400, f'Feld {field} hat zu viele Einträge.')
    for k, w in v.items():
        if not isinstance(k, str) or not 1 <= len(k) <= 40:
            raise Fehler(400, f'Feld {field} ungültig.')
        if not (isinstance(w, bool) or is_number(w, -1e9, 1e9) or (isinstance(w, str) and len(w) <= 60) or w is None):
            raise Fehler(400, f'Feld {field}.{k} ungültig.')
    return v


def check_game(b):
    if not isinstance(b, dict):
        raise Fehler(400, 'Body muss ein Objekt sein.')
    sid = b.get('id')
    if not isinstance(sid, str) or not ID_RE.match(sid):
        raise Fehler(400, 'Feld id ungültig.')
    game = game_name(b.get('spiel'))
    mode = text(b.get('modus', ''), 'modus', 0, 60)
    start, end = b.get('start'), b.get('ende')
    if not is_int(start, TIME_MIN, TIME_MAX) or not is_int(end, TIME_MIN, TIME_MAX) or end < start:
        raise Fehler(400, 'Felder start/ende ungültig.')
    settings = obj(b.get('einstellungen'), 'einstellungen', 8192)
    result = obj(b.get('ergebnis'), 'ergebnis', 8192)
    player_list = b.get('spieler')
    if not isinstance(player_list, list) or not 1 <= len(player_list) <= 8:
        raise Fehler(400, 'Feld spieler braucht 1 bis 8 Einträge.')
    players = []
    for i, s in enumerate(player_list):
        if not isinstance(s, dict):
            raise Fehler(400, f'spieler[{i}] ungültig.')
        account = s.get('konto')
        if account is not None and (not isinstance(account, str) or not NAME_RE.match(account)):
            raise Fehler(400, f'spieler[{i}].konto ungültig.')
        level = s.get('stufe')
        if level is not None and not is_int(level, 0, 200):
            raise Fehler(400, f'spieler[{i}].stufe ungültig.')
        players.append({'name': text(s.get('name'), f'spieler[{i}].name', 1, 40), 'konto': account, 'bot': bool(s.get('bot')),
                        'stufe': level, 'ergebnis': check_result(s.get('ergebnis'), f'spieler[{i}].ergebnis')})
    throw_list = b.get('wuerfe', [])
    if not isinstance(throw_list, list) or len(throw_list) > 6000:
        raise Fehler(400, 'Feld wuerfe ungültig (höchstens 6000).')
    throws = []
    for i, w in enumerate(throw_list):
        if not isinstance(w, dict):
            raise Fehler(400, f'wuerfe[{i}] ungültig.')
        x, y, n, m = w.get('x'), w.get('y'), w.get('n'), w.get('m')
        ok = (is_int(w.get('nr'), 0, 100000) and is_int(w.get('spieler'), 0, len(players) - 1)
              and throw_shape_ok(x, y, n, m)
              and (w.get('zeit') is None or is_int(w.get('zeit'), TIME_MIN, TIME_MAX))
              and (w.get('aufnahme') is None or is_int(w.get('aufnahme'), 0, 100000))
              and (w.get('rest') is None or is_int(w.get('rest'), -1000, 100000)))
        target, distance = w.get('ziel'), w.get('abstand_mm')
        if target is not None:
            ok = ok and isinstance(target, dict) and is_int(target.get('n'), 1, 25) and (target['n'] <= 20 or target['n'] == 25)                 and is_int(target.get('m'), 1, 3) and not (target['n'] == 25 and target['m'] == 3)
        ok = ok and (distance is None or (target is not None and is_number(distance, 0, 500)))
        if not ok:
            raise Fehler(400, f'wuerfe[{i}] ungültig.')
        throws.append({'nr': w['nr'], 'spieler': w['spieler'], 'x': x, 'y': y, 'n': n, 'm': m,
                       'zeit': w.get('zeit') or start, 'aufnahme': w.get('aufnahme'), 'rest': w.get('rest'),
                       'check': bool(w.get('check')), 'ziel_n': target['n'] if target else None, 'ziel_m': target['m'] if target else None,
                       'abstand_mm': float(distance) if distance is not None else None})
    visit_list = b.get('aufnahmen', [])
    if not isinstance(visit_list, list) or len(visit_list) > 2500:
        raise Fehler(400, 'Feld aufnahmen ungültig (höchstens 2500).')
    visits = []
    for i, a in enumerate(visit_list):
        if not (isinstance(a, dict) and is_int(a.get('spieler'), 0, len(players) - 1) and is_int(a.get('nr'), 0, 100000)
                and is_int(a.get('summe'), 0, 180) and is_int(a.get('darts'), 0, 3)
                and (a.get('zeit') is None or is_int(a.get('zeit'), TIME_MIN, TIME_MAX))):
            raise Fehler(400, f'aufnahmen[{i}] ungültig.')
        visits.append({'spieler': a['spieler'], 'nr': a['nr'], 'summe': a['summe'], 'darts': a['darts'],
                          'bust': bool(a.get('bust')), 'zeit': a.get('zeit') or start})
    return {'id': sid, 'spiel': game, 'modus': mode, 'start': start, 'ende': end, 'einstellungen': settings,
            'ergebnis': result, 'spieler': players, 'wuerfe': throws, 'aufnahmen': visits}


def field_name(n, m):
    if n == 0 or m == 0:
        return 'MISS'
    if n == 25:
        return 'BULL' if m == 2 else '25'
    return {1: 'S', 2: 'D', 3: 'T'}[m] + str(n)


def bands_empty():
    return {'anzahl': 0, 'baender': {b[0]: 0 for b in BANDS}, 'hoechste': None}


def bands_count(target, total, bust):
    target['anzahl'] += 1
    if bust:
        return
    if target['hoechste'] is None or total > target['hoechste']:
        target['hoechste'] = total
    for name, lo, hi in BANDS:
        if lo <= total <= hi:
            target['baender'][name] += 1


def ratio(a, b, factor=1.0, digits=2):
    return round(a / b * factor, digits) if b else None


# ---------- Rate limits in memory ----------
def ip_key(ip):
    """Key for per-IP counters: IPv6 as /64 prefix (one connection has billions of addresses), otherwise the address itself.
    IPv4-mapped IPv6 (::ffff:a.b.c.d) counts as the IPv4 address, otherwise the same client would have two counters."""
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    return str(ipaddress.ip_network((a, 64), strict=False)) if a.version == 6 else str(a)


def ip_group(key):
    """Key for budgets per source: IPv4 as /24, IPv6 as /48 (takes the key from ip_key, so also "…/64"). An attacker
    with one connection has many addresses in the same network; the group combines them. Invalid input stays unchanged."""
    try:
        network = ipaddress.ip_network(key, strict=False)
    except ValueError:
        return key
    return str(ipaddress.ip_network((network.network_address, 48 if network.version == 6 else 24), strict=False))


_LOG_SALT = {'tag': None, 'salz': b''}   # memory only, never written to a file or the environment; a restart draws a new salt
_LOG_SALT_LOCK = threading.Lock()


def log_hash(value):
    """Short hash for the log instead of a network or identifier: lines of the same day can be matched, the value itself is not in the log.
    The salt changes daily and lives in memory only."""
    day = int(time.time() // 86400)
    with _LOG_SALT_LOCK:
        if _LOG_SALT['tag'] != day:
            _LOG_SALT.update(tag=day, salz=secrets.token_bytes(16))
        salt = _LOG_SALT['salz']
    return hashlib.sha256(salt + str(value).encode('utf-8')).hexdigest()[:10]


class Counter:
    def __init__(self, max_keys):
        self.max_keys = max_keys
        self.lock = threading.Lock()
        self.data = {}
        self.cleaned_at = 0.0

    def full(self, key, window, maximum):
        """Checks only, does not count."""
        t = time.monotonic()
        with self.lock:
            return sum(1 for x in self.data.get(key, []) if t - x < window) >= maximum

    def count(self, key, window):
        """How often the key was counted in the window (does not count)."""
        t = time.monotonic()
        with self.lock:
            return sum(1 for x in self.data.get(key, []) if t - x < window)

    def forget(self, key):
        with self.lock:
            self.data.pop(key, None)

    def take_back(self, key, stamp):
        """Removes the entry that erlaubt() added under this stamp; other entries of the key stay."""
        with self.lock:
            entries = self.data.get(key, [])
            if stamp in entries:
                entries.remove(stamp)

    def erlaubt(self, key, window, maximum, stamp=None):
        t = time.monotonic() if stamp is None else stamp
        with self.lock:
            if key not in self.data and len(self.data) >= self.max_keys and not self.make_room(t):
                return False   # Memory protected: new keys stay out until old ones have expired
            entries = [x for x in self.data.pop(key, []) if t - x < window]   # pop + set again: the key moves to the end (most recently used)
            if len(entries) >= maximum:
                self.data[key] = entries
                return False
            entries.append(t)
            self.data[key] = entries
            return True

    def make_room(self, t):
        """Only when the table is full and at most once per COUNTER_CLEANUP_INTERVAL: drops expired keys (O(n))."""
        if t - self.cleaned_at >= COUNTER_CLEANUP_INTERVAL:
            self.cleaned_at = t
            self.data = {k: v for k, v in self.data.items() if v and t - v[-1] < MAIL_WINDOW}
        return len(self.data) < self.max_keys


class EvictingCounter(Counter):
    """For login and failed attempts: if the table is full, the longest unused key is evicted instead of rejecting the new one.
    Whoever rotates IPs gets fresh counters anyway; memory stays bounded nonetheless."""

    def make_room(self, t):
        if not super().make_room(t):
            del self.data[next(iter(self.data))]   # dict order = access order (erlaubt() moves used keys to the end)
        return True


class CachedTotal:
    """A sum over many rows, kept in memory: computed from the database at most once per NEW_TOTAL_MAX_AGE_S, by one thread at
    a time and never inside a write transaction. The others do not wait for it, they take the last value; only before the very
    first result they wait. add() counts what was stored since the last computation."""

    def __init__(self, compute):
        self.compute = compute
        self.value, self.computed_at, self.added = 0, None, 0
        self.lock = threading.Lock()         # value and added
        self.computing = threading.Lock()    # held by the one thread that computes

    def add(self, amount):
        with self.lock:
            self.value += amount
            self.added += amount

    def get(self, db):
        """The value; computed anew first if it is stale and db is not in a transaction."""
        if not db.in_transaction and self.stale() and self.computing.acquire(blocking=self.computed_at is None):
            try:
                if self.stale():   # the thread waited for may just have done it
                    self.refresh(db)
            finally:
                self.computing.release()
        return self.value

    def stale(self):
        return self.computed_at is None or time.monotonic() - self.computed_at >= NEW_TOTAL_MAX_AGE_S

    def refresh(self, db):
        with self.lock:
            self.added = 0
        total = self.compute(db)
        with self.lock:   # what was stored while computing may be missing in total: counted on top, at worst twice until next time
            self.value, self.computed_at = total + self.added, time.monotonic()


class App:
    @property
    def td_fail_max(self):
        return TD_FEHL_MAX   # read at run time (tests set the constant)

    def __init__(self, db_path, origins=None, base_url=None, cookie_secure=True):
        self.db_path = db_path
        entries = list(origins or ['https://app.opendarts.eu'])
        self.origins = set(entries)
        self.base_url = (base_url or entries[0]).rstrip('/')
        self.cookie_secure = cookie_secure
        # Separate counters per class (own upper limit): an overflow in mail or captcha never hits login.
        self.limits = EvictingCounter(COUNTER_MAX_LOGIN)      # per address or network: ip:, ei:, pw: (evicting, never rejects)
        self.limits_account = EvictingCounter(COUNTER_MAX_ACCOUNT)   # per account: k:, s:, kl: … (no address can push them out)
        self.limits_device = EvictingCounter(COUNTER_MAX_DEVICE)     # failed attempts per known-device cookie
        self.limits_fail = EvictingCounter(COUNTER_MAX_FAILED_ATTEMPTS)      # kf:
        self.limits_mail = Counter(COUNTER_MAX_MAIL)              # Registration, forgot password, account counters and SMTP cap (never evicted)
        self.limits_input = EvictingCounter(COUNTER_MAX_GROUP)   # m:, mk:, mdn: (per network; fillable, hence evicting)
        self.limits_input_total = Counter(COUNTER_MAX_GROUP)   # ma:, md:, mdw: (across all networks; never evicted, when full: closed, the mail is dropped silently)
        self.limits_captcha = EvictingCounter(COUNTER_MAX_CAPTCHA)   # cap: (per IP; fillable with new networks, hence evicting)
        self.limits_code = EvictingCounter(COUNTER_MAX_CODE)         # cp: (per IP), cf: (wrong codes per address and IP group)
        self.limits_ip_mail = EvictingCounter(COUNTER_MAX_MAIL)      # reg:, pv: (per IP; evicting)
        self.limits_global = Counter(COUNTER_MAX_GLOBAL)          # kpf:*
        self.limits_group = EvictingCounter(COUNTER_MAX_GROUP)        # capg: (captcha level per IP group)
        self.limits_group_mail = EvictingCounter(COUNTER_MAX_GROUP)   # mg: (mail budget per IP group)
        self.mail_sync = False   # Tests: send the mail in the caller; in operation in the background (same response time with and without account)
        self.new_total = CachedTotal(lambda db: new_account_bytes(db))   # shared daily volume of the new accounts
        migriere(db_path)
        self.online = online.Online(self, Fehler, jetzt)
        self.gast = gast.Guest(self, Fehler, lambda: jetzt())   # Lambda: the clock is read on every call (tests replace darts_api.jetzt)
        self.trainingsdaten = trainingsdaten.TrainingData(self, Fehler, lambda: jetzt(), throw_shape_ok)
        _db = self.db()
        try:
            self.online.migriere(_db)
            self.gast.migriere(_db)
            self.trainingsdaten.migriere(_db)
            rename.migriere(_db)
        finally:
            _db.close()
        db = self.db()
        try:
            row = db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()
            captcha = db.execute("SELECT wert FROM meta WHERE schluessel='captcha_schluessel'").fetchone()
        finally:
            db.close()
        if not row:
            raise Fehler(500, 'Der Koppel-Pfeffer fehlt in der Tabelle meta (Schlüssel koppel_pfeffer). Datenbank prüfen, nicht neu anlegen.')
        self.pfeffer = bytes.fromhex(row['wert'])        # pairing codes only
        self.key = bytes.fromhex(captcha['wert'])   # Captcha signature and mail code hashes (kept separate from the pairing pepper)

    def koppel_hash(self, code):
        """HMAC-SHA256 of the pairing code with the server pepper: the DB never holds the code itself."""
        return hmac.new(self.pfeffer, code.encode(), hashlib.sha256).hexdigest()

    def db(self):
        return open_db(self.db_path)

    @staticmethod
    def require_account(db, name):
        """Call under the write lock: the account may have been renamed or purged since the session was checked. Its former
        name must get no new rows."""
        if not db.execute('SELECT 1 FROM konten WHERE name=?', (name,)).fetchone():
            raise Fehler(401, 'Nicht angemeldet.')

    def check_storage(self, db):
        """Central limit for requests that create user data (game, storage, profile picture, online invitation, registration).
        Login, sign-out, password and delete do not call it. Size from SQLite itself, no file system assumptions. Free pages count
        as free: the file does not shrink after deleting, but SQLite fills these pages again before it grows."""
        pages = db.execute('PRAGMA page_count').fetchone()[0] - db.execute('PRAGMA freelist_count').fetchone()[0]
        used = pages * db.execute('PRAGMA page_size').fetchone()[0]
        if used >= DB_WARN_SHARE * DB_MAX_BYTES and self.limits_mail.erlaubt('warn:storage', DB_WARN_WINDOW, 1):
            sys.stderr.write(f'WARNUNG Datenbank zu {used * 100 // DB_MAX_BYTES} % voll\n')
        if used >= DB_MAX_BYTES:
            raise Fehler(507, 'Speicher voll, bitte Admin informieren.')

    def new_accounts_full(self, db):
        """True once the new accounts together have used up their shared daily volume (value of CachedTotal). From DB_WARN_SHARE
        of it a warning is logged, at most once per DB_WARN_WINDOW."""
        used = self.new_total.get(db)
        if used >= DB_WARN_SHARE * GAME_NEW_TOTAL_BYTES and self.limits_mail.erlaubt('warn:newtotal', DB_WARN_WINDOW, 1):
            sys.stderr.write(f'WARNUNG Tagesvolumen neuer Konten zu {used * 100 // GAME_NEW_TOTAL_BYTES} % verbraucht\n')
        return used >= GAME_NEW_TOTAL_BYTES

    def count_new(self, db, account, size):
        """Stored bytes of a new account count at once; the next computation of the shared volume replaces the estimate."""
        if is_new_account(db, account):
            self.new_total.add(size)

    def check_match_start(self, db, accounts, inviter=None):
        """429 if one of the accounts of a new online match has used up its quota of the day, or is new and the new accounts together
        have used up theirs. Only when a match is offered or accepted: a running match goes on. "inviter" names the account whose
        refusal the accepting player reads about."""
        for name in accounts:
            if db.execute("SELECT 1 FROM konten WHERE name=? AND rolle='admin'", (name,)).fetchone():
                continue
            if Handler.game_bytes_today(db, name) >= Handler.game_day_bytes(db, name) \
                    or (is_new_account(db, name) and self.new_accounts_full(db)):
                raise Fehler(429, INVITER_LIMIT_TEXT if name == inviter else DAY_LIMIT_TEXT, {'Retry-After': '3600'})

    def check_match_size(self, db, mid, accounts):
        """429 for a move in a match that has grown far beyond any real one (endless corrections or live darts). A match with a new
        account is also stopped above MATCH_FREE_BYTES while the shared quota of the new accounts is used up: otherwise matches
        opened in advance would fill the database past that quota."""
        size = online_match_bytes(db, 'SELECT ?', (mid,))
        if size >= MATCH_MAX_BYTES or (size > MATCH_FREE_BYTES and any(is_new_account(db, n) for n in accounts)
                                       and self.new_accounts_full(db)):
            raise Fehler(429, 'Dieses Match ist zu groß geworden. Bitte beendet es und startet ein neues.')

    def write_game(self, db, s, sent_by):
        """Writes a checked game record (format of check_game). The caller handles transaction and duplicate check."""
        summary = [{'name': p['name'], 'konto': p['konto'], 'bot': p['bot'], 'stufe': p['stufe'],
                 'sieg': p['ergebnis'].get('sieg') is True, 'ergebnis': p['ergebnis']} for p in s['spieler']]
        db.execute('INSERT INTO spiele VALUES(?,?,?,?,?,?,?,?,?,?)',
                   (s['id'], s['spiel'], s['modus'], s['start'], s['ende'], sent_by, jetzt(), js(s['einstellungen']),
                    js(s['ergebnis']), js(summary)))
        for i, p in enumerate(s['spieler']):
            if p['konto']:
                db.execute('INSERT INTO spiel_konten VALUES(?,?,?,?,?,?)',
                           (s['id'], i, p['konto'], p['name'], int(p['ergebnis'].get('sieg') is True), js(p['ergebnis'])))
        player_list = s['spieler']
        db.executemany('''INSERT INTO wuerfe(spiel_id, konto, spieler_idx, spieler_name, nr, x, y, n, m, zeit, aufnahme, rest, gecheckt,
                          ziel_n, ziel_m, abstand_mm) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                       [(s['id'], player_list[w['spieler']]['konto'], w['spieler'], player_list[w['spieler']]['name'], w['nr'], w['x'], w['y'], w['n'],
                         w['m'], w['zeit'], w['aufnahme'], w['rest'], int(w['check']), w['ziel_n'], w['ziel_m'], w['abstand_mm'])
                        for w in s['wuerfe']])
        db.executemany('INSERT INTO aufnahmen VALUES(?,?,?,?,?,?,?,?,?)',
                       [(s['id'], player_list[a['spieler']]['konto'], a['spieler'], player_list[a['spieler']]['name'], a['nr'], a['summe'], a['darts'],
                         int(a['bust']), a['zeit']) for a in s['aufnahmen']])

    # ----- Captcha (proof of work following the ALTCHA principle) and mail codes -----
    def signature(self, salt, expires, issued, challenge, ip):
        """HMAC over all fields, strictly separated by "|". The fields are hex or digits and never contain "|"; the IP comes last.
        So no digit can be shifted between fields, and the captcha applies only to the /64 key of the IP.
        `ausgestellt` (milliseconds) is signed: the minimum time until submission cannot be bypassed with a later date."""
        return hmac.new(self.key, f'v2|{salt}|{expires}|{issued}|{challenge}|{ip}'.encode(), hashlib.sha256).hexdigest()

    def create_captcha(self, ip, level=0):
        """New task. Level n doubles the search range n times (max = CAPTCHA_MAX * 2^n); the check does not need max."""
        salt = secrets.token_hex(12)
        now_ms = int(time.time() * 1000)
        expires = now_ms // 1000 + CAPTCHA_VALIDITY
        maximum = CAPTCHA_MAX << max(0, min(level, CAPTCHA_STUFEN_MAX))
        number = secrets.randbelow(maximum + 1)
        challenge = hashlib.sha256(f'{salt}|{number}'.encode()).hexdigest()
        return {'algorithmus': 'SHA-256', 'salz': salt, 'expires': expires, 'ausgestellt': now_ms, 'challenge': challenge, 'max': maximum,
                'warten': CAPTCHA_MIN_MS, 'signatur': self.signature(salt, expires, now_ms, challenge, ip)}

    @staticmethod
    def captcha_too_fast(c):
        """True if the (already checked, hence signed) captcha is younger than CAPTCHA_MIN_MS: a human does not solve and type faster."""
        return int(time.time() * 1000) - c['ausgestellt'] < CAPTCHA_MIN_MS

    def check_captcha(self, db, c, ip):
        """Checks signature (incl. IP), expiry and the found number; consumes the captcha (usable once). Otherwise 400."""
        wrong = Fehler(400, 'Captcha ungültig oder abgelaufen. Bitte die Seite neu laden.')
        if not isinstance(c, dict):
            raise wrong
        salt, expires, issued, challenge, signature, number = (c.get(k) for k in ('salz', 'expires', 'ausgestellt', 'challenge', 'signatur', 'zahl'))
        if not all(isinstance(x, str) for x in (salt, challenge, signature)) or c.get('algorithmus') != 'SHA-256':
            raise wrong
        if not is_int(number, 0, CAPTCHA_MAX << CAPTCHA_STUFEN_MAX) or not is_int(expires, 0, TIME_MAX // 1000) or not is_int(issued, 0, TIME_MAX):
            raise wrong
        if not SALT_RE.match(salt) or not HEX64_RE.match(challenge) or not HEX64_RE.match(signature):
            raise wrong
        if not hmac.compare_digest(signature, self.signature(salt, expires, issued, challenge, ip)):
            raise wrong
        if not hmac.compare_digest(challenge, hashlib.sha256(f'{salt}|{number}'.encode()).hexdigest()):
            raise wrong
        now_s = int(time.time())
        if expires < now_s:
            raise wrong
        # Delete only once the expiry has surely passed: until then the table catches repeats, afterwards the expiry itself does.
        db.execute('DELETE FROM captcha_benutzt WHERE laeuft_ab<?', (now_s - CAPTCHA_BUFFER,))
        try:
            db.execute('INSERT INTO captcha_benutzt VALUES(?,?)', (salt, expires))   # The key is the challenge ID (salz)
        except sqlite3.IntegrityError:
            raise wrong
        return True

    def account_hash(self, account, day=None):
        """Short, stable hash of an account identifier for the log: HMAC over day (UTC, YYYY-MM-DD) and identifier, with a key derived from the
        server key. It stays the same across restarts, cannot be reversed without the key, and the admin resolves it with
        `log-hash <name>`. The key itself never appears."""
        day = day or time.strftime('%Y-%m-%d', time.gmtime())
        key = hmac.new(self.key, b'log-hash', hashlib.sha256).digest()
        return hmac.new(key, f'{day}\0{account}'.encode('utf-8'), hashlib.sha256).hexdigest()[:12]

    def mailcode_hash(self, purpose, mail, code):
        return hmac.new(self.key, f'code\0{purpose}\0{mail}\0{code}'.encode(), hashlib.sha256).hexdigest()

    def write_dummy(self, db):
        """A write of the same kind as with a real code: same response time with and without an account. The value has to change,
        SQLite writes nothing for a row that stays as it is."""
        db.execute("INSERT INTO meta VALUES('schreibprobe', '0') ON CONFLICT(schluessel) DO UPDATE SET wert=1-wert")

    def data_changed(self, db, purpose, mail, data):
        """True if a valid code with a different name or display name exists for the address and purpose (typo corrected). The
        password hash does not count: a comparison would need scrypt and would reveal through the response time whether the address is already taken.
        With the same name issue_code replaces the hash (within the wait time without a new code); the confirmation checks the
        password against the hash (see redeem_code)."""
        z = db.execute('SELECT daten, laeuft_ab FROM mailcodes WHERE zweck=? AND mail=?', (purpose, mail)).fetchone()
        if not z or z['laeuft_ab'] < jetzt():
            return False
        return self.without_hash(json.loads(z['daten'])) != self.without_hash(data)

    @staticmethod
    def without_hash(data):
        """Data for the comparison: without password hash and without language (a language change is no correction and gives no new code)."""
        return {k: v for k, v in data.items() if k not in ('passwort_hash', 'sprache')}

    def replace_data(self, db, purpose, mail, data):
        """For the branch "mail limit reached" in registrieren: if a valid, unblocked code with the same name and
        display name exists, the password entered last (the hash) replaces only the data. No new code, no mail, no
        extra scrypt (the hash is already computed). Otherwise only the dummy: exactly one write access in every branch."""
        z = db.execute('SELECT daten, laeuft_ab, versuche FROM mailcodes WHERE zweck=? AND mail=?', (purpose, mail)).fetchone()
        if z and z['laeuft_ab'] >= jetzt() and z['versuche'] < CODE_ATTEMPTS_TOTAL and self.without_hash(json.loads(z['daten'])) == self.without_hash(data):
            db.execute('UPDATE mailcodes SET daten=? WHERE zweck=? AND mail=?', (json.dumps(data, ensure_ascii=False), purpose, mail))
        else:
            self.write_dummy(db)

    def issue_code(self, db, purpose, mail, data):
        """New 6-digit code for address and purpose; only the hash is stored. Returns None (no code, no mail) if
        the last code is younger than CODE_REISSUE_INTERVAL or CODE_ATTEMPTS_TOTAL wrong inputs already exist. If the data change (typo
        corrected), the wait time does not apply: a new code with the new data follows at once. The
        failed attempts stay cumulated across a re-issue until the code expires: requesting again never resets them."""
        code = f'{secrets.randbelow(10 ** 6):06d}'
        changed = self.data_changed(db, purpose, mail, data)
        t = jetzt()
        db.execute('BEGIN IMMEDIATE')
        try:
            db.execute('DELETE FROM mailcodes WHERE laeuft_ab<?', (t,))   # Cleanup: expired codes of all addresses
            z = db.execute('SELECT versuche, laeuft_ab FROM mailcodes WHERE zweck=? AND mail=?', (purpose, mail)).fetchone()
            if z and z['versuche'] >= CODE_ATTEMPTS_TOTAL:
                self.write_dummy(db)
                code = None
            elif z and not changed and t - (z['laeuft_ab'] - CODE_VALIDITY) < CODE_REISSUE_INTERVAL:
                # No new code, but the password entered last applies: otherwise confirmation fails after a correction
                db.execute('UPDATE mailcodes SET daten=? WHERE zweck=? AND mail=?', (json.dumps(data, ensure_ascii=False), purpose, mail))
                code = None
            elif z:
                db.execute('UPDATE mailcodes SET code_hash=?, laeuft_ab=?, daten=? WHERE zweck=? AND mail=?',
                           (self.mailcode_hash(purpose, mail, code), t + CODE_VALIDITY, json.dumps(data, ensure_ascii=False), purpose, mail))
            else:
                db.execute('INSERT INTO mailcodes VALUES(?,?,?,0,?,?)',
                           (purpose, mail, self.mailcode_hash(purpose, mail, code), t + CODE_VALIDITY, json.dumps(data, ensure_ascii=False)))
            db.execute('COMMIT')
        except BaseException:
            if db.in_transaction:
                db.execute('ROLLBACK')
            raise
        return code

    def refuse_guessing(self, failures):
        """429 for a network that has used up its wrong inputs for one address and purpose: a right code would otherwise be
        called invalid."""
        if self.limits_code.full(failures, CODE_VALIDITY / 1000, CODE_ATTEMPTS):
            raise Fehler(429, 'Zu viele falsche Codes. Bitte in 15 Minuten erneut versuchen.', {'Retry-After': str(CODE_VALIDITY // 1000)})

    def redeem_code(self, db, purpose, mail, code, network, expected=None, check=None):
        """Checks the code (at most CODE_ATTEMPTS per IP group "network" and CODE_ATTEMPTS_TOTAL altogether, 15 minutes, once). Returns the stored data and leaves the transaction open,
        so the caller commits code and effect together. The same answers in the same order, whether a code exists or not.
        "expected": fields that must be stored exactly like this in the data; if one does not match, it counts like a wrong code.
        "check": function on the stored data (password against the hash). It runs only when code and "expected" match, and
        a False counts as a failed attempt too: same answer, no scrypt for wrong codes. It computes inside the open transaction."""
        invalid = Fehler(400, 'Der Code stimmt nicht oder ist abgelaufen. Bitte prüfen oder einen neuen anfordern.')
        if not isinstance(mail, str) or not isinstance(code, str) or not CODE_RE.match(code) or not MAIL_RE.match(mail.strip().lower()):
            raise invalid
        mail = mail.strip().lower()
        failures = f'cf:{purpose}:{mail}:{network}'
        self.refuse_guessing(failures)
        db.execute('BEGIN IMMEDIATE')
        self.refuse_guessing(failures)   # again under the lock: parallel requests passed the first check together
        # Every wrong input counts for the network, with or without a code: the sequence of answers says nothing about the address
        z = db.execute('SELECT code_hash, versuche, laeuft_ab, daten FROM mailcodes WHERE zweck=? AND mail=?', (purpose, mail)).fetchone()
        if not z or z['laeuft_ab'] < jetzt():
            if z:
                db.execute('DELETE FROM mailcodes WHERE zweck=? AND mail=?', (purpose, mail))
            else:
                self.write_dummy(db)   # an open code gets its counter written below: without one it takes as long
            self.limits_code.erlaubt(failures, CODE_VALIDITY / 1000, CODE_ATTEMPTS)
            db.execute('COMMIT')
            raise invalid
        # Blocked until expiry (the row stays, so a re-issue does not delete the counters)
        if z['versuche'] >= CODE_ATTEMPTS_TOTAL:
            self.write_dummy(db)
            self.limits_code.erlaubt(failures, CODE_VALIDITY / 1000, CODE_ATTEMPTS)
            db.execute('COMMIT')
            raise invalid
        data = json.loads(z['daten'])
        matches = hmac.compare_digest(self.mailcode_hash(purpose, mail, code), z['code_hash'])
        matches = all(data.get(k) == v for k, v in (expected or {}).items()) and matches
        if matches and check is not None:
            matches = check(data)
        if matches:
            db.execute('DELETE FROM mailcodes WHERE zweck=? AND mail=?', (purpose, mail))
            return data
        self.limits_code.erlaubt(failures, CODE_VALIDITY / 1000, CODE_ATTEMPTS)
        db.execute('UPDATE mailcodes SET versuche=versuche+1 WHERE zweck=? AND mail=?', (purpose, mail))
        db.execute('COMMIT')
        raise invalid

    def send_mail(self, conf, recipient, purpose, display_name, code, language='de'):
        subject, text_, html_ = mail_content(purpose, display_name, code, self.base_url, language)

        def send_job():
            try:
                smtp_send(conf, recipient, subject, text_, html_)
            except Exception as e:   # only the error kind goes to the log: neither address nor credentials
                print(f'Mailversand fehlgeschlagen: {type(e).__name__}', file=sys.stderr)
            else:   # Proof of sending; only the purpose, no address
                print(f'Mail gesendet zweck={purpose}', file=sys.stderr)
        if self.mail_sync:
            send_job()
        else:
            threading.Thread(target=send_job, daemon=True).start()

    # ----- Accounts and invitations (also for the command line) -----
    def create_invitation(self, db, account):
        token = secrets.token_urlsafe(32)
        t = jetzt()
        db.execute('UPDATE einladungen SET benutzt=1 WHERE konto=? AND benutzt=0', (account,))
        db.execute('INSERT INTO einladungen VALUES(?,?,?,?,0)', (sha(token), account, t, t + INVITATION_DURATION))
        return f'{self.base_url}/login#einladung={token}'

    def revoke_access(self, db, name):
        """Delete guest approvals, guest codes and open friend invitations of an account. The one call for all security events
        (password change, reset, deactivate, end sessions, redeem invitation): neither survives them (like the pairing code)."""
        self.gast.revoke(db, name)
        _profil.revoke_invitations(db, name)

    def create_account(self, name, role, display_name=None):
        if not isinstance(name, str) or not NAME_RE.match(name):
            raise Fehler(400, 'Kontoname ungültig (a-z, 0-9, . _ -, 2 bis 32 Zeichen).')
        if role not in ROLES:
            raise Fehler(400, 'Rolle muss admin oder spieler sein.')
        if name == ONLINE_MARKER:
            raise Fehler(400, f'Der Kontoname „{ONLINE_MARKER}“ ist für Online-Spiele reserviert.')
        display = text(display_name if display_name else name, 'anzeigename', 1, 40)
        db = self.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            if rename.name_taken(db, name):
                db.execute('ROLLBACK')
                raise Fehler(409, 'Diesen Kontonamen gibt es schon.')
            t = jetzt()
            db.execute('INSERT INTO konten(name, anzeigename, rolle, aktiv, passwort_hash, erstellt, geaendert) VALUES(?,?,?,1,NULL,?,?)',
                       (name, display, role, t, t))
            link = self.create_invitation(db, name)
            db.execute('COMMIT')
            return link
        finally:
            db.close()

    def reset_password(self, name):
        db = self.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            if not db.execute('SELECT 1 FROM konten WHERE name=?', (name,)).fetchone():
                db.execute('ROLLBACK')
                raise Fehler(404, 'Konto nicht gefunden.')
            db.execute('UPDATE konten SET passwort_hash=NULL, geaendert=? WHERE name=?', (jetzt(), name))
            db.execute('DELETE FROM sitzungen WHERE konto=?', (name,))
            db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
            self.revoke_access(db, name)   # Guest approvals, codes and open friend invitations do not survive this (like the pairing code)
            link = self.create_invitation(db, name)
            db.execute('COMMIT')
            return link
        finally:
            db.close()

    def change_account(self, db, name, changes):
        """Role, lock state, display name, sessions and password of an account, in one transaction.
        The one rule for the admin page and the command line; returns the reply."""
        db.execute('BEGIN IMMEDIATE')
        k = db.execute('SELECT name, rolle, aktiv, loeschen_ab FROM konten WHERE name=?', (name,)).fetchone()
        if not k:
            raise Fehler(404, 'Konto nicht gefunden.')
        role = changes.get('rolle', k['rolle'])
        if role not in ROLES:
            raise Fehler(400, 'Rolle muss admin oder spieler sein.')
        active = changes.get('aktiv', bool(k['aktiv']))
        if not isinstance(active, bool):
            raise Fehler(400, 'Feld aktiv muss bool sein.')
        due = k['loeschen_ab'] is not None and k['loeschen_ab'] <= jetzt()
        if active and due:   # the grace period is over: the erasure request stands, only the purge acts now
            raise Fehler(409, 'Das Konto wird gerade gelöscht.')
        if k['rolle'] == 'admin' and (role != 'admin' or not active):
            others = db.execute("SELECT COUNT(*) FROM konten WHERE rolle='admin' AND aktiv=1 AND name<>?", (name,)).fetchone()[0]
            if others == 0:
                raise Fehler(409, 'Der letzte aktive Admin kann nicht entfernt werden.')
        t = jetzt()
        if 'anzeigename' in changes:
            db.execute('UPDATE konten SET anzeigename=? WHERE name=?', (text(changes['anzeigename'], 'anzeigename', 1, 40), name))
        db.execute('UPDATE konten SET rolle=?, aktiv=?, geaendert=? WHERE name=?', (role, int(active), t, name))
        if active:   # reactivating cancels a pending self-service deletion; deactivating keeps it, so the erasure still happens
            db.execute('UPDATE konten SET loeschen_ab=NULL WHERE name=?', (name,))
        if not active:
            db.execute('DELETE FROM sitzungen WHERE konto=?', (name,))
            db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
            self.revoke_access(db, name)   # Guest approvals, codes and open friend invitations do not survive this (like the pairing code)
        reply = {'konto': name}
        if changes.get('sitzungen_beenden') is True:   # lost device: sign out everywhere, password stays
            db.execute('DELETE FROM sitzungen WHERE konto=?', (name,))
            db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
            self.revoke_access(db, name)   # Guest approvals, codes and open friend invitations do not survive this (like the pairing code)
            reply['sitzungen_beendet'] = True
        if changes.get('passwort_zuruecksetzen') is True:
            db.execute('UPDATE konten SET passwort_hash=NULL WHERE name=?', (name,))
            db.execute('DELETE FROM sitzungen WHERE konto=?', (name,))
            db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
            self.revoke_access(db, name)   # Guest approvals, codes and open friend invitations do not survive this (like the pairing code)
            reply['einladung'] = self.create_invitation(db, name)
        db.execute('COMMIT')
        return reply

    def anonymise_participation(self, db, sid, account):
        """Inside a running transaction: the account leaves one game. Its name and account in the game become "Gast", the game stays for the
        others; a game without any account left is deleted (CASCADE cleans up throws and visits)."""
        z = db.execute('SELECT spieler FROM spiele WHERE id=?', (sid,)).fetchone()
        if not z:
            return
        players = [{**p, 'konto': None, 'name': GUEST_NAME} if p.get('konto') == account else p for p in json.loads(z['spieler'])]
        db.execute('UPDATE spiele SET spieler=? WHERE id=?', (js(players), sid))
        db.execute('DELETE FROM spiel_konten WHERE spiel_id=? AND konto=?', (sid, account))
        for table in ('wuerfe', 'aufnahmen'):
            db.execute(f'UPDATE {table} SET konto=NULL, spieler_name=? WHERE spiel_id=? AND konto=?', (GUEST_NAME, sid, account))
        if not db.execute('SELECT 1 FROM spiel_konten WHERE spiel_id=?', (sid,)).fetchone():
            db.execute('DELETE FROM spiele WHERE id=?', (sid,))   # only an admin without own participation sends this way

    def purge_account(self, name, remove_images=True):
        """Removes every trace of one account whose deletion is due. One transaction; the condition is checked again under the write lock
        (a sign-in or an admin may have cancelled it since the selection). Image files go only after the commit; with remove_images=False
        they are only listed for the service to remove. True if purged."""
        db = self.db()
        try:
            db.execute('PRAGMA secure_delete=ON')
            db.execute('BEGIN IMMEDIATE')
            try:
                k = db.execute('SELECT mail FROM konten WHERE name=? AND aktiv=0 AND loeschen_ab IS NOT NULL AND loeschen_ab<=?',
                               (name, jetzt())).fetchone()
                if not k:
                    db.execute('ROLLBACK')
                    return False
                self.trainingsdaten.delete_account_rows(db, name)
                for z in db.execute('SELECT spiel_id FROM spiel_konten WHERE konto=?', (name,)).fetchall():
                    self.anonymise_participation(db, z['spiel_id'], name)
                db.execute('UPDATE spiele SET gesendet_von=? WHERE gesendet_von=? AND EXISTS(SELECT 1 FROM spiel_konten WHERE spiel_id=spiele.id)',
                           (GUEST_NAME, name))
                db.execute('DELETE FROM spiele WHERE gesendet_von=?', (name,))   # only this account was in it: nobody can reach the game any more
                for table in ('wuerfe', 'aufnahmen'):
                    db.execute(f'UPDATE {table} SET konto=NULL, spieler_name=? WHERE konto=?', (GUEST_NAME, name))
                db.execute('DELETE FROM online_ereignisse WHERE konto=? OR match IN (SELECT id FROM online_matches WHERE von=? OR an=?)', (name, name, name))
                db.execute('DELETE FROM online_matches WHERE von=? OR an=?', (name, name))
                for owned in (name, *rename.unused_former_names(db, name)):
                    db.execute('DELETE FROM einstellungen WHERE konto=?', (owned,))
                    db.execute('DELETE FROM profile WHERE konto=?', (owned,))
                    db.execute('DELETE FROM fehlversuche WHERE name=?', (owned,))
                db.execute('DELETE FROM fehlversuche WHERE name=?', (hashed_lock_name(k['mail'] or ''),))
                if k['mail']:
                    db.execute('DELETE FROM mailcodes WHERE mail=?', (k['mail'],))
                db.execute('DELETE FROM konten WHERE name=? AND aktiv=0 AND loeschen_ab<=?', (name, jetzt()))   # CASCADE: sessions, friends, guests, picture, ...
                db.execute('COMMIT')
            except BaseException:
                if db.in_transaction:
                    db.execute('ROLLBACK')
                raise
        finally:
            db.close()
        if remove_images:
            self.trainingsdaten.complete_deletions()   # after the commit: if it had failed, rows and images would have stayed together
        sys.stderr.write(f'konto geloescht konto={self.account_hash(name)}\n')
        return True

    def purge_due(self, remove_images=True):
        """Purges all accounts whose grace period is over; returns how many. Safe to call at any time and in parallel (see purge_account)."""
        db = self.db()
        try:
            names = [r['name'] for r in db.execute('SELECT name FROM konten WHERE aktiv=0 AND loeschen_ab IS NOT NULL AND loeschen_ab<=? ORDER BY loeschen_ab',
                                                    (jetzt(),))]
        finally:
            db.close()
        count = 0
        for name in names:
            try:
                count += bool(self.purge_account(name, remove_images))
            except Exception:   # one broken account must not block the others; the next run tries again
                import traceback
                traceback.print_exc(file=sys.stderr)
        if count:
            self.checkpoint_wal()
        return count

    def forget_failed_logins(self):
        """Deletes account name and IP of failed logins whose last attempt is older than FAILED_LOGIN_RETENTION; returns how many."""
        db = self.db()
        try:
            count = db.execute('DELETE FROM fehlversuche WHERE zuletzt<?', (jetzt() - FAILED_LOGIN_RETENTION,)).rowcount
        finally:
            db.close()
        if count:
            self.checkpoint_wal()
        return count

    def forget_expired(self):
        """Deletes expired mail codes (they hold mail address, name and password hash of unconfirmed registrations) and expired
        sessions; returns how many."""
        db = self.db()
        try:
            t = jetzt()
            count = db.execute('DELETE FROM mailcodes WHERE laeuft_ab<?', (t,)).rowcount \
                + db.execute('DELETE FROM sitzungen WHERE laeuft_ab<?', (t,)).rowcount
        finally:
            db.close()
        if count:
            self.checkpoint_wal()
        return count

    def checkpoint_wal(self):
        """Moves purged pages out of the WAL file, so secure_delete also covers it."""
        db = self.db()
        try:
            db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
        finally:
            db.close()

    def sitzung_anlegen(self, db, account, duration=SITZUNG_DAUER, kind='login', device=None):
        token = secrets.token_urlsafe(32)
        t = jetzt()
        db.execute('INSERT INTO sitzungen(token_hash, konto, erstellt, laeuft_ab, zuletzt, art, geraet) VALUES(?,?,?,?,?,?,?)',
                   (sha(token), account, t, t + duration, t, kind, device))
        if secrets.randbelow(20) == 0:
            db.execute('DELETE FROM sitzungen WHERE laeuft_ab<?', (t,))
            db.execute('DELETE FROM einladungen WHERE laeuft_ab<?', (t - INVITATION_DURATION,))
        return token

    def cookie(self, token, max_age):
        return self.set_cookie(f'{COOKIE}={token}', '/', max_age)

    def known_device_cookie(self, account, password_hash):
        value = known_device.new_value(self.key, account, password_hash, jetzt())
        return self.set_cookie(f'{known_device.COOKIE}={value}', known_device.COOKIE_PATH, known_device.LIFETIME_S)

    def set_cookie(self, pair, path, max_age):
        parts_ = [pair, 'HttpOnly', 'SameSite=Lax', f'Path={path}', f'Max-Age={max_age}']
        if self.cookie_secure:
            parts_.insert(2, 'Secure')
        return '; '.join(parts_)


# ---------- HTTP ----------
class Handler(BaseHTTPRequestHandler):
    server_version = 'darts-api'
    sys_version = ''
    protocol_version = 'HTTP/1.0'  # one request per connection: no leftover body after errors
    timeout = 20
    app = None  # is set
    sprache = 'de'    # per request from X-Sprache (handle_request)

    def log_message(self, fmt, *args):  # no query strings (invitation tokens), no bodies and no account names in the log
        path = urlsplit(self.path).path if hasattr(self, 'path') else '-'
        path = ACCOUNT_IN_PATH.sub(lambda m: f'/{m[1]}/{self.app.account_hash(m[2])}', path)
        # Only a status code: for a broken request line the base class passes a message that quotes the whole line
        status = str(args[1]) if len(args) > 1 and re.fullmatch(r'\d{3}', str(args[1])) else ''
        sys.stderr.write(f'{self.address_string()} {getattr(self, "command", "-")} {path} {status}\n')

    def do_GET(self):
        self.handle_request('GET')

    def do_POST(self):
        self.handle_request('POST')

    def do_PUT(self):
        self.handle_request('PUT')

    def do_DELETE(self):
        self.handle_request('DELETE')

    # ----- Helpers -----
    def reply(self, status, data, resp_headers=None):
        resp_headers = dict(resp_headers or {})
        if status >= 400 and getattr(self, 'sprache', 'de') == 'en' and isinstance(data, dict) and isinstance(data.get('fehler'), str):
            data = {**data, 'fehler': texte_en.uebersetze(data['fehler'])}   # only the error text, no other field
        if isinstance(data, (bytes, bytearray)):   # Profile picture: own Content-Type and Cache-Control from kopf
            raw = bytes(data)
            ctype, cache = resp_headers.pop('Content-Type'), resp_headers.pop('Cache-Control', 'no-store')
        else:
            raw = b'' if status == 204 else json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
            ctype, cache = 'application/json; charset=utf-8', 'no-store'
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Cache-Control', cache)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Length', str(len(raw)))
        for k, v in resp_headers.items():
            for single in (v if isinstance(v, list) else [v]):
                self.send_header(k, single)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(raw)

    def ip(self):
        real = self.client_address[0]
        if real in ('127.0.0.1', '::1'):
            try:
                return ip_key(str(ipaddress.ip_address((self.headers.get('X-Real-IP') or real).strip())))
            except ValueError:   # invalid header: not raw into the log and the counters, but the real address instead
                pass
        return ip_key(real)

    def group(self):
        """IP group of the request (IPv4 /24, IPv6 /48) for budgets per source."""
        return ip_group(self.ip())

    def body_limit(self):
        """Largest allowed body length: MAX_BODY, more only for training data intake (camera images). The route is fixed here, never taken from the body."""
        path = urlsplit(self.path).path
        if path.startswith('/api/'):
            path = path[4:]
        if self.command == 'POST' and path == trainingsdaten.TD_PATH:
            return trainingsdaten.TD_MAX_BODY
        return MAX_BODY

    def body(self):
        length = self.headers.get('Content-Length')
        if length is None:
            raise Fehler(411, 'Content-Length fehlt.')
        try:
            length = int(length)
        except ValueError:
            raise Fehler(400, 'Content-Length ungültig.')
        if length < 0:   # read(-1) would wait for the end of the connection
            raise Fehler(400, 'Content-Length ungültig.')
        if length > self.body_limit():
            raise Fehler(413, 'Anfrage zu groß.')
        raw = self.rfile.read(length) if length else b''
        try:
            if not raw:
                return {}
            data = json.loads(raw.decode('utf-8'))
            json.dumps(data, ensure_ascii=False).encode('utf-8')   # lone surrogates (\ud800) would later break SQLite/scrypt
            return data
        except (ValueError, RecursionError):   # ValueError covers Unicode errors; RecursionError for deep nesting
            raise Fehler(400, 'Body ist kein gültiges JSON.')

    def csrf(self, binary=False):
        ctype = (self.headers.get('Content-Type') or '').split(';')[0].strip().lower()
        if ctype != ('application/octet-stream' if binary else 'application/json'):
            raise Fehler(403, 'Content-Type application/octet-stream erforderlich.' if binary else 'Content-Type application/json erforderlich.')
        if self.headers.get('Origin') not in self.app.origins:
            raise Fehler(403, 'Herkunft nicht erlaubt.')

    def token(self):
        value = self.request_cookie(COOKIE)
        return value if value and 10 <= len(value) <= 100 else None

    def known_device_id(self, account, password_hash):
        """Device id of this browser's cookie if it is valid for exactly this account and password, otherwise None."""
        return known_device.device_id(self.app.key, self.device_cookie_value(), account, password_hash, jetzt())

    def device_cookie_value(self):
        return self.request_cookie(known_device.COOKIE, known_device.HEADER_MAX)

    def request_cookie(self, name, header_max=None):
        raw = self.headers.get('Cookie')
        if not raw or (header_max and len(raw) > header_max):
            return None
        try:
            c = SimpleCookie()
            c.load(raw)
        except Exception:
            return None
        m = c.get(name)
        return m.value if m else None

    def session(self, db):
        """Returns (account row, token) or (None, None). Refreshes on a sliding basis."""
        tok = self.token()
        if not tok:
            return None, None
        t = jetzt()
        # A device session (permanent, can be stolen) never counts as admin: the role is defused here once for all checks
        z = db.execute('''SELECT s.token_hash, s.zuletzt, s.laeuft_ab, s.art, k.name, k.anzeigename, k.letzter_tag,
                          CASE WHEN s.art='login' THEN k.rolle ELSE 'spieler' END AS rolle FROM sitzungen s JOIN konten k ON k.name=s.konto
                          WHERE s.token_hash=? AND s.laeuft_ab>? AND k.aktiv=1''', (sha(tok), t)).fetchone()
        if not z:
            return None, None
        if t - z['zuletzt'] > SESSION_REFRESH:
            # The lifetime is kept (30 days, or permanent = 100 years), extended on a sliding basis
            permanent = z['laeuft_ab'] - z['zuletzt'] > SITZUNG_DAUER + 24 * 3600 * 1000
            duration = SESSION_PERMANENT if permanent else SITZUNG_DAUER
            db.execute('UPDATE sitzungen SET zuletzt=?, laeuft_ab=? WHERE token_hash=?', (t, t + duration, z['token_hash']))
            self.new_cookie = self.app.cookie(tok, COOKIE_DAUERHAFT_S if permanent else duration // 1000)
        if z['letzter_tag'] != key_figures.day_of(t).isoformat():
            try:
                key_figures.mark_active(db, z['name'], t)
            except sqlite3.Error as e:   # a statistic must not cost the player the request; the next one counts again
                self.protokoll(f'active day not counted: {type(e).__name__}')
        return z, tok

    # ----- Dispatch -----
    def handle_request(self, method):
        self.new_cookie = None
        self.sprache = texte_en.sprache_pruefen(self.headers.get('X-Sprache'))   # only 'de' or 'en', never the raw value
        db = None
        try:
            parts_ = urlsplit(self.path)
            path = parts_.path
            if path.startswith('/api/'):
                path = path[4:]
            elif path == '/api':
                path = '/'
            q = {k: v[0] for k, v in parse_qs(parts_.query, keep_blank_values=True).items()}
            if method in ('POST', 'PUT', 'DELETE'):
                self.csrf(_profil.binary(path, method))
            db = self.app.db()
            status, data, resp_headers = self.dispatch(db, method, path, q)
            resp_headers = resp_headers or {}
            if self.new_cookie and 'Set-Cookie' not in resp_headers:
                resp_headers['Set-Cookie'] = self.new_cookie
            self.reply(status, data, resp_headers)
        except Fehler as f:
            resp_headers = dict(f.resp_headers)
            self.reply(f.status, {'fehler': f.text}, resp_headers)
        except Exception:  # never a stack trace to the outside
            import traceback
            traceback.print_exc(file=sys.stderr)
            try:
                self.reply(500, {'fehler': 'Interner Fehler.'})
            except Exception:
                pass
        finally:
            if db is not None:
                try:
                    if db.in_transaction:
                        db.execute('ROLLBACK')
                except sqlite3.Error:
                    pass
                db.close()

    def dispatch(self, db, method, path, q):
        # open
        if path == '/gesund' and method == 'GET':
            z = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()
            return 200, {'ok': True, 'schema': int(z['wert']) if z else 0}, None
        if path == '/login' and method == 'POST':
            return self.login(db)
        if path == '/einladung' and method == 'GET':
            return self.check_invitation(db, q.get('token', ''))
        if path == '/einladung' and method == 'POST':
            return self.redeem_invitation(db)
        if path == '/koppeln' and method == 'POST':
            return self.pair(db)

        if path == '/captcha' and method == 'GET':
            return self.issue_captcha()
        if path == '/registrieren' and method == 'POST':
            return self.register(db)
        if path == '/registrieren/bestaetigen' and method == 'POST':
            return self.confirm_registration(db)
        if path == '/passwort-vergessen' and method == 'POST':
            return self.forgot_password(db)
        if path == '/passwort-neu' and method == 'POST':
            return self.new_password(db)

        me, tok = self.session(db)
        if path == '/sitzung' and method == 'GET':
            if not me:
                raise Fehler(401, 'Nicht angemeldet.')
            return 204, None, {'X-Darts-Konto': me['name']}
        if not me:
            raise Fehler(401, 'Nicht angemeldet.')
        if not self.app.limits_account.erlaubt('k:' + me['name'], 60, ACCOUNT_REQUESTS_PER_MINUTE):
            raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
        admin = me['rolle'] == 'admin'
        r = _profil.dispatch(self, db, me, admin, method, path, q)   # Profile & friends (api/profil.py)
        if r is not None:
            return r
        r = abzeichen.dispatch(self, db, me, admin, method, path, q)   # Badges and collections (api/abzeichen.py)
        if r is not None:
            return r

        if path == '/online' or path.startswith('/online/'):
            return self.app.online.dispatch(self, db, me, method, path[7:], q)
        if path == '/gast' or path.startswith('/gast/'):
            return self.app.gast.dispatch(self, db, me, method, path[5:], q)
        if path == trainingsdaten.TD_PATH or path == '/ich/trainingsdaten':
            return self.app.trainingsdaten.dispatch(self, db, me, method, path, q)
        if path == '/logout' and method == 'POST':
            db.execute('DELETE FROM sitzungen WHERE token_hash=?', (sha(tok),))
            db.execute('DELETE FROM koppelcodes WHERE konto=?', (me['name'],))   # an open code dies with the sign-out
            db.execute('DELETE FROM gastcodes WHERE gastgeber=?', (me['name'],))
            if me['art'] == 'login':   # Signing out on the device leaves the account's invitations in place
                _profil.revoke_invitations(db, me['name'])
            return 200, {'ok': True}, {'Set-Cookie': self.app.cookie('', 0)}
        if path == '/ich' and method == 'GET':
            return 200, {'konto': me['name'], 'anzeigename': me['anzeigename'], 'rolle': me['rolle'], 'admin': admin,
                         'geraet': me['art'] == 'geraet', **_profil.me_extra(db, me['name'])}, None
        if path == '/ich/passwort' and method == 'PUT':
            return self.change_password(db, me)
        if path == '/ich/loeschen' and method == 'POST':
            return self.delete_account(db, me)
        if path == '/ich/name' and method == 'POST':
            return self.rename_own_account(db, me)
        if path == '/ich/sprache' and method == 'PUT':
            if not self.app.limits_account.erlaubt('sp:' + me['name'], 60, LANGUAGE_PER_MINUTE):   # paired devices may also set the language
                raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
            return self.set_language(db, me)
        if path == '/ich/koppelcode' and method == 'POST':
            self.login_only(me)
            return self.create_pair_code(db, me)
        if path == '/ich/geraete' and method == 'GET':
            return self.device_list(db, me, tok)
        if path == '/ich/geraete/abmelden' and method == 'POST':
            self.login_only(me)
            return self.sign_out_device(db, me)
        if path == '/konten' and method == 'GET':
            # Only admins see the full account list (privacy: otherwise every self-registered user would know all names). Everyone else
            # gets their own account plus guests with an active approval (api/gast.py); the server stores other fellow players only as names.
            if admin:
                rows = db.execute('SELECT name, anzeigename FROM konten WHERE aktiv=1 ORDER BY anzeigename').fetchall()
            else:
                rows = db.execute('SELECT name, anzeigename FROM konten WHERE aktiv=1 AND name=?', (me['name'],)).fetchall() \
                    + self.app.gast.guests(db, me['name'])
            # The device moves what it stored under a former name to the current one. A host only gets the names a guest gave up
            # since the approval began: older ones are none of the host's business, and save_game resolves them anyway.
            former = rename.former_names(db, {} if admin else self.app.gast.approval_starts(db, me['name']))
            return 200, {'konten': [dict(r, frueher=former[r['name']]) if r['name'] in former else dict(r) for r in rows]}, None
        m = re.fullmatch(r'/(einstellungen|profil)/([a-z0-9]+)', path)
        if m:
            return self.settings_store(db, me, m.group(1), game_name(m.group(2)), method)
        if path == '/spiele' and method == 'POST':
            if not self.app.limits_account.erlaubt('s:' + me['name'], 60, GAMES_PER_MINUTE):
                raise Fehler(429, 'Zu viele Spiele auf einmal, bitte kurz warten.', {'Retry-After': '30'})
            return self.save_game(db, me, admin)
        if path == '/spiele' and method == 'GET':
            return self.game_list(db, me, admin, q)
        m = re.fullmatch(r'/spiele/([A-Za-z0-9-]{8,64})', path)
        if m and method == 'GET':
            return self.game_details(db, me, admin, m.group(1))
        m = re.fullmatch(r'/spiele/([A-Za-z0-9-]{8,64})/teilnahme', path)
        if m and method == 'DELETE':
            self.login_only(me)
            if not self.app.limits_account.erlaubt('st:' + me['name'], 60, PARTICIPATION_PER_MINUTE):
                raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
            return self.remove_participation(db, me, m.group(1))
        if path == '/statistik' and method == 'GET':
            return self.statistics(db, me, admin, q)
        if path == '/wuerfe' and method == 'GET':
            return self.throws(db, me, admin, q)
        if path.startswith('/verwaltung/'):
            if not admin:
                raise Fehler(403, 'Nur für Admins.')
            return self.administration(db, me, method, path, q)
        known = ('/gesund', '/login', '/einladung', '/captcha', '/registrieren', '/registrieren/bestaetigen', '/passwort-vergessen',
                   '/passwort-neu', '/sitzung', '/logout', '/ich', '/ich/name', '/ich/passwort', '/ich/loeschen', '/ich/sprache', '/ich/koppelcode', '/ich/geraete', '/ich/geraete/abmelden',
                   '/koppeln', '/konten', '/spiele',
                   '/statistik', '/wuerfe')   # /ich/trainingsdaten and /trainingsdaten are answered by trainingsdaten.py itself (405)
        if path in known or re.fullmatch(r'/(einstellungen|profil|spiele)/[^/]+|/spiele/[^/]+/teilnahme', path):
            raise Fehler(405, 'Methode nicht erlaubt.')
        raise Fehler(404, 'Nicht gefunden.')

    # ----- Login, invitation, password -----
    def login(self, db):
        if not self.app.limits.erlaubt('ip:' + self.ip(), IP_WINDOW, IP_MAX):
            raise Fehler(429, 'Zu viele Anmeldeversuche, bitte später erneut versuchen.', {'Retry-After': '900'})
        crowded = self.crowded_network()
        b = self.body()
        name = b.get('name') if isinstance(b, dict) else None
        pw = b.get('passwort') if isinstance(b, dict) else None
        if not isinstance(name, str) or not isinstance(pw, str) or len(name) > 254 or len(pw) > 200:
            raise Fehler(400, 'Name und Passwort angeben.')
        mail = name.strip().lower() if '@' in name else None
        # Failures at an address count for the address alone, known or not: a lock shared with the account name would tell which name owns it
        account = None if mail else account_key(name)
        lock_name = account if account and NAME_RE.match(account) else hashed_lock_name(mail or account)
        device_value = self.device_cookie_value()   # before the lookup, and below checked once whether the account exists or not
        k = db.execute('SELECT name, anzeigename, rolle, aktiv, passwort_hash, loeschen_ab FROM konten WHERE mail=? OR name=?',
                       (mail, account)).fetchone()
        # Inactive stays blocked, except an account whose self-service deletion is still in its grace period: the right password cancels it
        pending = bool(k and not k['aktiv'] and k['loeschen_ab'] and k['loeschen_ab'] > jetzt())
        stored = k['passwort_hash'] if k and (k['aktiv'] or pending) else None
        # Without an account against stand-ins: the time of the answer must not tell whether a mail address has an account
        device = known_device.device_id(self.app.key, device_value, k['name'] if stored else '', stored or dummy_hash(), jetzt())
        if not self.password_with_lock(db, lock_name, pw, stored, crowded, device if stored else None):
            raise Fehler(401, 'Name oder Passwort falsch.')
        outdated = hash_outdated(stored)
        rehashed = hash_password(pw, without_login=crowded) if outdated else None   # before the write lock: it is slow
        db.execute('BEGIN IMMEDIATE')
        if not self.still_current(db, k['name'], stored, pending):
            current = db.execute('SELECT passwort_hash FROM konten WHERE name=?', (k['name'],)).fetchone()
            db.execute('ROLLBACK')
            # A parallel sign-in may just have renewed an outdated hash: check once more against the stored one, outside the lock.
            # After a password reset this check fails and the answer stays 401.
            renewed = outdated and current and current['passwort_hash'] != stored
            if not renewed or not check_password(pw, current['passwort_hash'], without_login=crowded):
                raise Fehler(401, 'Name oder Passwort falsch.')
            rehashed, stored = None, current['passwort_hash']
            db.execute('BEGIN IMMEDIATE')
            if not self.still_current(db, k['name'], stored, pending):
                db.execute('ROLLBACK')
                raise Fehler(401, 'Name oder Passwort falsch.')
        if rehashed:
            db.execute('UPDATE konten SET passwort_hash=? WHERE name=?', (rehashed, k['name']))
            stored = rehashed
        duration = SESSION_PERMANENT if isinstance(b, dict) and b.get('bleiben') is True else SITZUNG_DAUER
        token = self.app.sitzung_anlegen(db, k['name'], duration)
        db.execute('COMMIT')
        if pending:
            self.protokoll(f"konto reaktiviert konto={self.app.account_hash(k['name'])}")
        reply = {'konto': k['name'], 'anzeigename': k['anzeigename'], 'rolle': k['rolle']}
        if pending:
            reply['loeschung_abgebrochen'] = True
        session_cookie = self.app.cookie(token, COOKIE_DAUERHAFT_S if duration == SESSION_PERMANENT else duration // 1000)
        return 200, reply, {'Set-Cookie': [session_cookie, self.app.known_device_cookie(k['name'], stored)]}

    def crowded_network(self):
        """Counts a sign-in attempt of the network (only what the limit per address let through, so one address cannot use up the
        network alone). True above LOGIN_GROUP_MAX: nobody is refused, but the network then computes at most
        SCRYPT_PARALLEL - SCRYPT_LOGIN_RESERVE passwords at once, so other networks keep their slot. One warning per network and window."""
        if self.app.limits.erlaubt('lg:' + self.group(), IP_WINDOW, LOGIN_GROUP_MAX):
            return False
        if self.app.limits.erlaubt('warn:lg:' + self.group(), IP_WINDOW, 1):
            self.protokoll(f'WARNUNG anmeldung gedrosselt gruppe={self.network_hash()}: mehr als {LOGIN_GROUP_MAX} Anmeldeversuche in '
                           f'{IP_WINDOW // 60} Minuten')
        return True

    @staticmethod
    def still_current(db, name, stored, pending):
        """Repeats the sign-in conditions under the write lock: a password reset, the purge or an admin may have acted during the
        password check. For a pending deletion this also cancels it."""
        if pending:
            return db.execute('UPDATE konten SET aktiv=1, loeschen_ab=NULL, geaendert=? WHERE name=? AND passwort_hash=? AND aktiv=0 AND loeschen_ab>?',
                              (jetzt(), name, stored, jetzt())).rowcount == 1
        return db.execute('SELECT 1 FROM konten WHERE name=? AND passwort_hash=? AND aktiv=1', (name, stored)).fetchone() is not None

    def password_with_lock(self, db, name, pw, stored, crowded=False, device=None):
        """Checks a password (login and password change alike) and counts failed attempts per account and IP: 5 → 15 minutes block.
        Additionally a soft limit per account across all IPs (memory only). Blocked → 429, same computation time through a dummy check.
        crowded=True (see crowded_network): the check takes a scrypt slot without sign-in.
        device (see known_device_id): while its budget lasts, the limit per account neither blocks nor counts; the lock per
        account and IP stays. The place in the budget is taken before the check, so parallel requests cannot exceed it."""
        ip, t = self.ip(), jetzt()
        failure = db.execute('SELECT anzahl, gesperrt_bis FROM fehlversuche WHERE name=? AND ip=?', (name, ip)).fetchone()
        if failure and failure['gesperrt_bis'] > t:
            check_password(pw, None, without_login=crowded)  # same duration
            rest = max(1, (failure['gesperrt_bis'] - t) // 60000)
            raise Fehler(429, f'Zu viele Fehlversuche. Bitte in {rest} Minuten erneut versuchen.', {'Retry-After': str(rest * 60)})
        stamp = time.monotonic()
        if device and not self.app.limits_device.erlaubt(device, DEVICE_FAIL_WINDOW, DEVICE_FAIL_MAX, stamp):
            device = None
        if not device and self.app.limits_fail.full('kf:' + name, ACCOUNT_FAIL_WINDOW, ACCOUNT_FAIL_MAX):
            check_password(pw, None, without_login=crowded)
            raise Fehler(429, 'Zu viele Fehlversuche für dieses Konto. Bitte später erneut versuchen.', {'Retry-After': str(ACCOUNT_FAIL_WINDOW)})
        try:
            right = check_password(pw, stored, without_login=crowded)
        except Fehler:   # server busy: nothing was checked, the place is free again
            if device:
                self.app.limits_device.take_back(device, stamp)
            raise
        if right:
            if device:
                self.app.limits_device.forget(device)
            db.execute('DELETE FROM fehlversuche WHERE name=? AND ip=?', (name, ip))
            return True
        if not device:
            self.app.limits_fail.erlaubt('kf:' + name, ACCOUNT_FAIL_WINDOW, ACCOUNT_FAIL_MAX)
        count = (failure['anzahl'] if failure and failure['gesperrt_bis'] <= t and failure['anzahl'] < LOCK_ATTEMPTS else 0) + 1
        lock_until = t + LOCK_DURATION if count >= LOCK_ATTEMPTS else 0
        db.execute('INSERT OR REPLACE INTO fehlversuche VALUES(?,?,?,?,?)', (name, ip, 0 if lock_until else count, lock_until, t))
        db.execute("""DELETE FROM fehlversuche WHERE rowid IN (SELECT rowid FROM fehlversuche WHERE gesperrt_bis<=?
                      ORDER BY zuletzt LIMIT MAX(0, (SELECT COUNT(*) FROM fehlversuche) - ?))""", (t, FAILED_ROWS_MAX))
        return False

    def invitation_row(self, db, token):
        if not isinstance(token, str) or not 10 <= len(token) <= 100:
            return None
        return db.execute('''SELECT e.token_hash, k.name, k.anzeigename, k.rolle FROM einladungen e JOIN konten k ON k.name=e.konto
                             WHERE e.token_hash=? AND e.benutzt=0 AND e.laeuft_ab>? AND k.aktiv=1''', (sha(token), jetzt())).fetchone()

    def check_invitation(self, db, token):
        if not self.app.limits.erlaubt('ei:' + self.ip(), IP_WINDOW, IP_MAX * 4):
            raise Fehler(429, 'Zu viele Versuche.')
        z = self.invitation_row(db, token)
        if not z:
            raise Fehler(404, 'Einladung ungültig oder abgelaufen.')
        return 200, {'konto': z['name'], 'anzeigename': z['anzeigename']}, None

    def redeem_invitation(self, db):
        if not self.app.limits.erlaubt('ip:' + self.ip(), IP_WINDOW, IP_MAX):
            raise Fehler(429, 'Zu viele Versuche.')
        b = self.body()
        if not isinstance(b, dict):
            raise Fehler(400, 'Body ungültig.')
        pw = password_ok(b.get('passwort'))
        db.execute('BEGIN IMMEDIATE')
        z = self.invitation_row(db, b.get('token'))
        if not z:
            raise Fehler(404, 'Einladung ungültig oder abgelaufen.')
        db.execute('UPDATE einladungen SET benutzt=1 WHERE token_hash=?', (z['token_hash'],))
        pw_hash = hash_password(pw)
        db.execute('UPDATE konten SET passwort_hash=?, geaendert=? WHERE name=?', (pw_hash, jetzt(), z['name']))
        db.execute('DELETE FROM sitzungen WHERE konto=?', (z['name'],))
        db.execute('DELETE FROM koppelcodes WHERE konto=?', (z['name'],))
        self.app.revoke_access(db, z['name'])   # Guest approvals, codes and open friend invitations do not survive this (like the pairing code)
        token = self.app.sitzung_anlegen(db, z['name'])
        db.execute('COMMIT')
        return 200, {'konto': z['name'], 'anzeigename': z['anzeigename'], 'rolle': z['rolle']}, \
            {'Set-Cookie': [self.app.cookie(token, SITZUNG_DAUER // 1000), self.app.known_device_cookie(z['name'], pw_hash)]}

    @staticmethod
    def own_credentials(db, name):
        """Password hash and mail address of the signed-in account; 401 if it was renamed or purged since the session was checked."""
        row = db.execute('SELECT passwort_hash, mail FROM konten WHERE name=?', (name,)).fetchone()
        if not row:
            raise Fehler(401, 'Nicht angemeldet.')
        return row

    def change_password(self, db, me):
        if not self.app.limits.erlaubt('pw:' + self.ip(), IP_WINDOW, IP_MAX):
            raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': '900'})
        b = self.body()
        if not isinstance(b, dict) or not isinstance(b.get('alt'), str):
            raise Fehler(400, 'Altes und neues Passwort angeben.')
        new = password_ok(b.get('neu'))
        k = self.own_credentials(db, me['name'])
        device = self.known_device_id(me['name'], k['passwort_hash'])
        if not self.password_with_lock(db, me['name'], b['alt'][:200], k['passwort_hash'], False, device):
            raise Fehler(403, 'Altes Passwort falsch.')
        db.execute('BEGIN IMMEDIATE')
        new_hash = hash_password(new)
        if not db.execute('UPDATE konten SET passwort_hash=?, geaendert=? WHERE name=? AND passwort_hash=? AND aktiv=1',
                          (new_hash, jetzt(), me['name'], k['passwort_hash'])).rowcount:
            db.execute('ROLLBACK')   # reset or deactivated during the password check: this session is no longer valid
            raise Fehler(401, 'Nicht angemeldet.')
        db.execute('DELETE FROM sitzungen WHERE konto=?', (me['name'],))
        db.execute('DELETE FROM koppelcodes WHERE konto=?', (me['name'],))
        self.app.revoke_access(db, me['name'])   # Guest approvals, codes and open friend invitations do not survive this (like the pairing code)

        db.execute('UPDATE einladungen SET benutzt=1 WHERE konto=?', (me['name'],))   # open invitation links must not overwrite the new password
        token = self.app.sitzung_anlegen(db, me['name'])
        db.execute('COMMIT')
        return 200, {'ok': True}, \
            {'Set-Cookie': [self.app.cookie(token, SITZUNG_DAUER // 1000), self.app.known_device_cookie(me['name'], new_hash)]}

    def rename_own_account(self, db, me):
        """New account name for the signed-in player: password as for a password change, the new name by the rule of the registration.
        Every other session and open code ends; this browser gets a new session and a new known-device cookie (it signs the name)."""
        self.login_only(me)
        if not self.app.limits.erlaubt('pw:' + self.ip(), IP_WINDOW, IP_MAX):
            raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': '900'})
        b = self.body_object()
        pw = b.get('passwort')
        if not isinstance(pw, str) or not pw or len(pw) > 200:
            raise Fehler(400, 'Benutzername und Passwort angeben.')
        new = account_name_from(b.get('name'))[1]
        if me['rolle'] == 'admin':
            raise Fehler(403, 'Der Benutzername eines Admin-Kontos kann nicht geändert werden.')
        old = me['name']
        k = self.own_credentials(db, old)
        device = self.known_device_id(old, k['passwort_hash'])
        if not self.password_with_lock(db, old, pw, k['passwort_hash'], False, device):
            raise Fehler(403, 'Passwort falsch.')
        db.execute('BEGIN IMMEDIATE')
        # Reset, deactivated or renamed during the password check: this session is no longer valid
        if not db.execute("SELECT 1 FROM konten WHERE name=? AND passwort_hash=? AND aktiv=1 AND rolle<>'admin'",
                          (old, k['passwort_hash'])).fetchone():
            raise Fehler(401, 'Nicht angemeldet.')
        rename.check_allowed(db, old, new)
        rename.rename_account(db, old, new)
        token = self.app.sitzung_anlegen(db, new)
        db.execute('COMMIT')
        self.protokoll(f'konto umbenannt konto={self.app.account_hash(old)} neu={self.app.account_hash(new)}')
        return 200, {'konto': new, 'bisher': old}, \
            {'Set-Cookie': [self.app.cookie(token, SITZUNG_DAUER // 1000), self.app.known_device_cookie(new, k['passwort_hash'])]}

    def delete_account(self, db, me):
        """Own account: marks it for deletion in DELETE_GRACE (inactive at once, a sign-in cancels it); App.purge_due removes the data afterwards.
        Needs a real sign-in (not a paired device), the own name and the password. Always the own account from the session."""
        self.login_only(me)
        if not self.app.limits.erlaubt('pw:' + self.ip(), IP_WINDOW, IP_MAX):
            raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': '900'})
        if not self.app.limits_account.erlaubt('kl:' + me['name'], 3600, DELETE_PER_HOUR):
            raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': '3600'})
        b = self.body_object()
        name, pw = b.get('name'), b.get('passwort')
        if not isinstance(name, str) or not isinstance(pw, str) or not name.strip() or len(name) > 64 or not pw or len(pw) > 200:
            raise Fehler(400, 'Benutzername und Passwort angeben.')
        if account_key(name) != me['name']:   # normalised like the sign-in; checked before the expensive password check
            raise Fehler(400, 'Der Benutzername stimmt nicht.')
        if self.last_admin(db, me['name'], me['rolle']):
            raise Fehler(409, 'Der letzte aktive Admin kann nicht gelöscht werden.')
        k = self.own_credentials(db, me['name'])
        device = self.known_device_id(me['name'], k['passwort_hash'])
        if not self.password_with_lock(db, me['name'], pw, k['passwort_hash'], False, device):
            raise Fehler(403, 'Passwort falsch.')   # not 401: the page reads 401 as "signed out"
        db.execute('BEGIN IMMEDIATE')
        self.app.require_account(db, me['name'])
        t = jetzt()
        if self.last_admin(db, me['name'], me['rolle']):   # again under the lock: another admin may have left in the meantime
            raise Fehler(409, 'Der letzte aktive Admin kann nicht gelöscht werden.')
        due = t + DELETE_GRACE
        if not db.execute('UPDATE konten SET aktiv=0, loeschen_ab=?, geaendert=? WHERE name=? AND aktiv=1', (due, t, me['name'])).rowcount:
            raise Fehler(409, 'Das Konto ist schon zum Löschen vorgemerkt.')
        db.execute('DELETE FROM sitzungen WHERE konto=?', (me['name'],))
        db.execute('DELETE FROM koppelcodes WHERE konto=?', (me['name'],))
        self.app.revoke_access(db, me['name'])
        db.execute('UPDATE einladungen SET benutzt=1 WHERE konto=?', (me['name'],))
        if k['mail']:
            db.execute('DELETE FROM mailcodes WHERE mail=?', (k['mail'],))
        self.app.online.leave_all(db, me['name'])
        db.execute('COMMIT')
        self.app.online.wake()
        self.protokoll(f"konto loeschung geplant konto={self.app.account_hash(me['name'])}")
        return 200, {'ok': True, 'loeschen_ab': due}, {'Set-Cookie': self.app.cookie('', 0)}

    @staticmethod
    def last_admin(db, name, role):
        """True if the account is an admin and no other active admin exists."""
        return role == 'admin' and db.execute("SELECT COUNT(*) FROM konten WHERE rolle='admin' AND aktiv=1 AND name<>?", (name,)).fetchone()[0] == 0

    def set_language(self, db, me):
        """Own language only (account from the session, never from the body). Anything other than 'de' or 'en' → 400."""
        b = self.body_object()
        value = b.get('sprache')
        if value not in texte_en.SPRACHEN:   # non-texts (lists, numbers) also fall through here
            raise Fehler(400, 'Sprache muss de oder en sein.')
        db.execute('UPDATE konten SET sprache=? WHERE name=?', (value, me['name']))
        return 200, {'sprache': value}, None

    # ----- Pair device -----
    def network_hash(self):
        """The network of the request for the log: the daily hash, never the address (the web server's log has that)."""
        return log_hash(self.group())

    def protokoll(self, line):
        """One line on stderr in the style of log_message. Never code, never token."""
        sys.stderr.write(line + '\n')

    @staticmethod
    def login_only(me):
        """Pairing and signing out other devices stay reserved for sign-in: a paired device cannot pair further ones."""
        if me['art'] != 'login':
            raise Fehler(403, 'Nur in einer angemeldeten Sitzung, nicht an einem gekoppelten Gerät.')

    def create_pair_code(self, db, me):
        """New 9-digit code for the signed-in account. A new code invalidates the old one (at most one open code per account)."""
        if not self.app.limits_account.erlaubt('kc:' + me['name'], IP_WINDOW, PAIR_CREATE_MAX):
            raise Fehler(429, 'Zu viele neue Codes, bitte etwas warten.', {'Retry-After': '300'})
        db.execute('BEGIN IMMEDIATE')
        self.app.require_account(db, me['name'])
        t = jetzt()
        # Remove own old code as well as expired and used codes: only valid codes of other accounts remain
        db.execute('DELETE FROM koppelcodes WHERE konto=? OR laeuft_ab<=? OR benutzt=1', (me['name'], t))
        for _ in range(50):
            code = f'{secrets.randbelow(10 ** PAIR_CODE_DIGITS):0{PAIR_CODE_DIGITS}d}'
            h = self.app.koppel_hash(code)
            if not db.execute('SELECT 1 FROM koppelcodes WHERE code_hash=?', (h,)).fetchone():   # the code must be unique among all open ones
                db.execute('INSERT INTO koppelcodes(konto, code_hash, erstellt, laeuft_ab) VALUES(?,?,?,?)', (me['name'], h, t, t + PAIR_DURATION))
                db.execute('COMMIT')
                self.protokoll(f"koppelcode erzeugt konto={self.app.account_hash(me['name'])}")
                return 200, {'code': code, 'laeuft_ab': t + PAIR_DURATION, 'gueltig_s': PAIR_DURATION // 1000}, None
        raise Fehler(500, 'Kein freier Code gefunden.')

    def pair(self, db):
        """Redeem code (without session): yields a permanent device session like "stay signed in". No password on the device.
        Protection: global budget for failed attempts only (when it applies, the IP limit does not count either), limit per IP, redeeming atomic
        (BEGIN IMMEDIATE and UPDATE … WHERE benutzt=0 with rowcount). A failed attempt never invalidates a code."""
        if self.app.limits_global.full('kpf:*', PAIR_FAIL_WINDOW, PAIR_FAIL_MAX):
            raise Fehler(429, 'Gerade zu viele Koppel-Versuche, bitte kurz warten.', {'Retry-After': str(PAIR_FAIL_WINDOW)})
        if not self.app.limits.erlaubt('kp:' + self.ip(), PAIR_IP_WINDOW, PAIR_IP_MAX):
            raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': str(PAIR_IP_WINDOW)})
        b = self.body()
        raw = b.get('code') if isinstance(b, dict) else None
        code = re.sub(r'[\s-]+', '', raw) if isinstance(raw, str) and len(raw) <= 30 else ''   # Spaces and hyphens do not matter
        if not re.fullmatch(r'[0-9]{%d}' % PAIR_CODE_DIGITS, code):
            raise Fehler(400, f'Bitte den {PAIR_CODE_DIGITS}-stelligen Code eingeben.')
        h = self.app.koppel_hash(code)
        db.execute('BEGIN IMMEDIATE')
        t = jetzt()
        z = db.execute('''SELECT c.konto, k.anzeigename FROM koppelcodes c JOIN konten k ON k.name=c.konto
                          WHERE c.code_hash=? AND c.benutzt=0 AND c.laeuft_ab>? AND k.aktiv=1''', (h, t)).fetchone()
        if z and db.execute('UPDATE koppelcodes SET benutzt=1 WHERE konto=? AND code_hash=? AND benutzt=0 AND laeuft_ab>?',
                            (z['konto'], h, t)).rowcount == 1:
            token = self.app.sitzung_anlegen(db, z['konto'], SESSION_PERMANENT, 'geraet', device_name(self.headers.get('User-Agent')))
            db.execute('COMMIT')
            self.protokoll(f"koppeln ok konto={self.app.account_hash(z['konto'])} gruppe={self.network_hash()}")
            return 200, {'konto': z['konto'], 'anzeigename': z['anzeigename'], 'rolle': 'spieler'}, \
                {'Set-Cookie': self.app.cookie(token, COOKIE_DAUERHAFT_S)}
        db.execute('COMMIT')
        self.app.limits_global.erlaubt('kpf:*', PAIR_FAIL_WINDOW, PAIR_FAIL_MAX)   # only failed attempts use up the global budget
        self.protokoll(f'koppeln fehl gruppe={self.network_hash()}')
        raise Fehler(401, 'Code falsch oder abgelaufen.')

    def device_list(self, db, me, tok):
        """Paired devices of the own account. Without token: the ID is a hash prefix, the label only text."""
        own_hash = sha(tok)
        rows = db.execute("SELECT token_hash, geraet, erstellt, zuletzt FROM sitzungen WHERE konto=? AND art='geraet' AND laeuft_ab>? ORDER BY erstellt DESC",
                          (me['name'], jetzt())).fetchall()
        return 200, {'geraete': [{'id': r['token_hash'][:DEVICE_ID_LENGTH], 'geraet': r['geraet'] or '', 'erstellt': r['erstellt'],
                                  'zuletzt': r['zuletzt'], 'aktuell': r['token_hash'] == own_hash} for r in rows]}, None

    def sign_out_device(self, db, me):
        """Signs out exactly one own device session (from a login session only). Foreign accounts and login sessions are unreachable (404)."""
        b = self.body()
        ident = b.get('id') if isinstance(b, dict) else None
        if not isinstance(ident, str) or not re.fullmatch(r'[0-9a-f]{%d}' % DEVICE_ID_LENGTH, ident):
            raise Fehler(400, 'Geräte-ID ungültig.')
        db.execute('BEGIN IMMEDIATE')
        hits = db.execute("SELECT token_hash FROM sitzungen WHERE konto=? AND art='geraet' AND substr(token_hash, 1, ?)=?",
                             (me['name'], DEVICE_ID_LENGTH, ident)).fetchall()
        if len(hits) != 1:
            raise Fehler(404, 'Gerät nicht gefunden.')
        db.execute('DELETE FROM sitzungen WHERE token_hash=?', (hits[0]['token_hash'],))
        db.execute('COMMIT')
        return 200, {'ok': True}, None

    # ----- Registration, forgot password, captcha -----
    def issue_captcha(self):
        if not self.app.limits_captcha.erlaubt('cap:' + self.ip(), MAIL_WINDOW, CAPTCHA_IP_MAX):
            raise Fehler(429, 'Zu viele Anfragen, bitte später erneut versuchen.', {'Retry-After': '600'})
        # Difficulty rises with the requests of the IP group in the last hour (counted before this request): an attacker with many
        # addresses in the same network pays more per captcha, a single human stays at level 0.
        key = 'capg:' + self.group()
        level = min(CAPTCHA_STUFEN_MAX, self.app.limits_group.count(key, MAIL_WINDOW) // CAPTCHA_STUFE_ABSTAND)
        if not self.app.limits_group.erlaubt(key, MAIL_WINDOW, CAPTCHA_GRUPPE_MAX):
            raise Fehler(429, 'Zu viele Anfragen, bitte später erneut versuchen.', {'Retry-After': '600'})
        return 200, self.app.create_captcha(self.ip(), level), None

    def bot_suspected(self, b):
        """True with a filled honeypot field or a submission that is too fast (captcha younger than CAPTCHA_MIN_MS). Call only after a successful
        check_captcha: only then is `ausgestellt` signed. The caller then answers as in the success case and sends nothing."""
        reason = 'honeypot' if b.get(HONEYPOT_FIELD) not in (None, '') else 'zu-schnell' if self.app.captcha_too_fast(b['captcha']) else None
        if reason:   # only reason and daily hash of the network (log_hash), never network, address or field content
            self.protokoll(f'bot-verdacht grund={reason} gruppe={log_hash(self.group())}')
        return reason is not None

    def group_budget(self, purpose, maximum):
        """Counts every request of the IP group (known and unknown address alike); full → 429."""
        if not self.app.limits_group_mail.erlaubt(f'mg:{purpose}:{self.group()}', MAIL_WINDOW, maximum):
            raise Fehler(429, 'Zu viele Anfragen aus diesem Netz. Bitte später erneut versuchen.', {'Retry-After': '3600'})

    def smtp_cap(self, purpose, maximum):
        """SMTP cap per purpose (checks only; the counter holds the mails that were due, sent or not): reached → warning log once per hour (without address) and 503. A
        network with more than MAIL_RESERVE_REQUESTS requests in the hour already gets 503 when only the reserve is left. The choice
        depends on the requests of the network, never on whether an account exists. Call after group_budget."""
        l = self.app.limits_mail
        heavy = self.app.limits_group_mail.count(f'mg:{purpose}:{self.group()}', MAIL_WINDOW) > MAIL_RESERVE_REQUESTS
        limit = maximum - maximum // MAIL_RESERVE_SHARE if heavy else maximum
        if MAIL_WARN_SCHWELLE and l.count('mail:global:' + purpose, MAIL_WINDOW) >= MAIL_WARN_SCHWELLE \
                and l.erlaubt(f'warn:{purpose}-hoch', MAIL_WINDOW, 1):
            self.protokoll(f'WARNUNG {purpose}-menge hoch: {MAIL_WARN_SCHWELLE} Mails in der letzten Stunde (Deckel {maximum})')
        if not l.full('mail:global:' + purpose, MAIL_WINDOW, limit):
            return
        if l.full('mail:global:' + purpose, MAIL_WINDOW, maximum):
            if l.erlaubt(f'warn:{purpose}-deckel', MAIL_WINDOW, 1):
                self.protokoll(f'WARNUNG {purpose}-deckel erreicht: {maximum} Mails in der letzten Stunde, weitere Anfragen bekommen 503')
        elif l.erlaubt(f'warn:{purpose}-reserve', MAIL_WINDOW, 1):
            self.protokoll(f'WARNUNG {purpose}-reserve erreicht: {limit} Mails in der letzten Stunde, Netze mit vielen Anfragen bekommen 503')
        raise Fehler(503, 'Der Mailversand ist gerade ausgelastet. Bitte später erneut versuchen.', {'Retry-After': '900'})

    def check_domain(self, db, purpose, mail):
        """Checks (does not count) the limits per (domain, network) and per domain across all networks for a registration mail. Excluded are
        large free mail providers and enabled domains (only the global cap) and domains with at least one account (index konten_maildomain, no table scan).
        Returns (free, domain): domain is None for an exception. Reached → free False: the caller silently sends no mail; warning trace once per domain,
        purpose and hour (only then is an mdw: key created, so at most as many as md: keys)."""
        domain = mail.rpartition('@')[2].strip().lower()
        if domain in FREE_MAIL_PROVIDERS or domain in MAIL_DOMAINS_FREI or db.execute(ACCOUNTS_DOMAIN_SQL, ('@' + domain,)).fetchone():
            return True, None
        if not self.app.limits_input.full(f'mdn:{purpose}:{domain}:{self.group()}', MAIL_WINDOW, MAIL_JE_DOMAIN_NETZ_MAX) \
                and not self.app.limits_input_total.full(f'md:{purpose}:{domain}', MAIL_WINDOW, MAIL_JE_DOMAIN_MAX):
            return True, domain
        if self.app.limits_input_total.erlaubt(f'mdw:{purpose}:{domain}', MAIL_WINDOW, 1):   # Trace for the operator, never the address
            safe = ''.join(c for c in domain[:100] if c.isalnum() or c in '.-')
            self.protokoll(f'WARNUNG Mail-Grenze erreicht zweck={purpose} domain={safe} (Freischaltung: DARTS_MAIL_DOMAINS_FREI)')
        return False, domain

    def count_total(self, key, maximum):
        """Counts a due mail in limits_input_total. New key with a full table: rejected (fail closed), log line once per hour (without address)."""
        t = self.app.limits_input_total
        if t.erlaubt(key, MAIL_WINDOW, maximum):
            return True
        if key not in t.data and self.app.limits_mail.erlaubt('warn:gesamt-voll', MAIL_WINDOW, 1):
            self.protokoll(f'WARNUNG Mail-Grenzen über alle Netze voll ({t.max_keys} Schlüssel): neue Adressen und Domains bekommen keine Mail, bis Einträge ablaufen')
        return False

    def account_cap_free(self, account):
        """Counts a reset mail against the account cap (across all networks). Reached: warning log once per hour and account, only with the hash of the account ID
        (never name or address); the mail is silently dropped. The account targeted by a flood from many networks learns of it through the log."""
        l = self.app.limits_mail
        if l.erlaubt('mkc:' + account, MAIL_WINDOW, MAIL_JE_KONTO_RESET_MAX):
            return True
        if l.erlaubt('warn:mkc:' + account, MAIL_WINDOW, 1):
            self.protokoll(f'WARNUNG konto-deckel erreicht konto={self.app.account_hash(account)}: {MAIL_JE_KONTO_RESET_MAX} Reset-Mails in der letzten Stunde, weitere entfallen still')
        return False

    def mail_limits(self, db, purpose, max_global, key, max_group, send=True):
        """Mail limits of registration. First the budget of the IP group (counts every request, known and unknown address alike): full → 429.
        Then the SMTP cap (due mails only): full → 503 for all, with warning log. Limits per address: per (address, network) MAIL_JE_ADRESSE_MAX and
        a higher cap across all networks; if one is reached → False: the caller sends no mail and still answers as in the success case
        (no 429, so nothing can be read off the limit). Otherwise the cap counts here, before any branch on known or
        unknown address; True = the mail may go out. send=False (bot suspicion): only the group budget counts, never a cap or address counter;
        the result is always False."""
        self.group_budget(purpose, max_group)
        if not send:
            return False
        self.smtp_cap(purpose, max_global)
        l = self.app.limits_mail
        if not self.app.limits_input.erlaubt(f'm:{purpose}:{self.group()}:{key}', MAIL_WINDOW, MAIL_JE_ADRESSE_MAX):
            return False
        if self.app.limits_input_total.full(f'ma:{purpose}:{key}', MAIL_WINDOW, MAIL_JE_ADRESSE_GESAMT_MAX):
            return False
        free, domain = self.check_domain(db, purpose, key)
        if not free:
            return False
        # Only now, when a mail is due, do the limits across all networks count: attempts without mail burn no foreign address or domain,
        # and new keys arise at most as often as the SMTP cap allows mails.
        if not self.count_total(f'ma:{purpose}:{key}', MAIL_JE_ADRESSE_GESAMT_MAX):
            return False
        if domain:
            self.app.limits_input.erlaubt(f'mdn:{purpose}:{domain}:{self.group()}', MAIL_WINDOW, MAIL_JE_DOMAIN_NETZ_MAX)
            if not self.count_total(f'md:{purpose}:{domain}', MAIL_JE_DOMAIN_MAX):
                return False
        l.erlaubt('mail:global:' + purpose, MAIL_WINDOW, max_global)
        return True

    def prepare_mail(self, purpose, mail, data, display_name, language='de'):
        """Issue, store and send a code. No code (too early, blocked) → no mail, same answer."""
        db = self.app.db()
        try:
            code = self.app.issue_code(db, purpose, mail, data)
        finally:
            db.close()
        if code is not None:
            self.app.send_mail(self.conf, mail, purpose, display_name, code, language)

    def body_object(self):
        b = self.body()
        if not isinstance(b, dict):
            raise Fehler(400, 'Body ungültig.')
        return b

    def register(self, db):
        if not self.app.limits_ip_mail.erlaubt('reg:' + self.ip(), MAIL_WINDOW, REGISTRIERUNG_IP_MAX):
            raise Fehler(429, 'Zu viele Registrierungen von dieser Adresse. Bitte später erneut versuchen.', {'Retry-After': '3600'})
        self.app.check_storage(db)
        self.conf = smtp_config()
        b = self.body_object()
        display, account = account_name_from(b.get('name'))
        mail = check_mail(b.get('mail'))
        pw = password_ok(b.get('passwort'))
        self.app.check_captcha(db, b.get('captcha'), self.ip())
        bot = self.bot_suspected(b)
        # A taken username is reported openly (409): whoever signs up must be able to choose a free name, otherwise
        # registration would not work. Names are not private data (games show them); the answer never reveals the mail address.
        # With bot suspicion this does not apply: the answer is always like in the success case.
        if not bot and rename.name_taken(db, account):
            raise Fehler(409, 'Diesen Namen gibt es schon. Ist es dein Konto, melde dich an. Sonst ergänze deinen Namen, zum Beispiel um den zweiten Vornamen.')
        pw_hash = hash_password(pw, without_login=True)   # always compute: same response time whether or not the mail is already taken
        mail_ok = self.mail_limits(db, 'registrierung', MAIL_GLOBAL_REGISTRIERUNG_MAX, mail_count_key(mail), MAIL_GRUPPE_REGISTRIERUNG_MAX, send=not bot)
        if bot:   # no mail, no code, same write access and same answer as otherwise
            self.app.write_dummy(db)
            return 200, {'ok': True}, None
        existing = db.execute('SELECT anzeigename, sprache FROM konten WHERE mail=?', (mail,)).fetchone()
        data = {'name': account, 'anzeigename': display, 'passwort_hash': pw_hash, 'sprache': self.sprache}   # Language of the request: the account does not exist yet
        if not mail_ok:   # Limit per address: no mail, answer as on success; an open code with the same name gets the new password
            self.app.replace_data(db, 'registrierung', mail, data)
        elif not existing:
            self.prepare_mail('registrierung', mail, data, display, self.sprache)
        else:   # Answer stays like on success; the owner gets a notice instead (in the language of their account)
            self.app.write_dummy(db)   # same write access as when issuing a code
            self.app.send_mail(self.conf, mail, 'vorhanden', existing['anzeigename'], None, texte_en.sprache_pruefen(existing['sprache']))
        return 200, {'ok': True}, None   # always the same answer

    def code_ip_limit(self):
        if not self.app.limits_code.erlaubt('cp:' + self.ip(), CODE_CHECK_WINDOW, CODE_CHECK_IP_MAX):
            raise Fehler(429, 'Zu viele Eingaben, bitte später erneut versuchen.', {'Retry-After': '900'})

    def confirm_registration(self, db):
        self.code_ip_limit()
        self.app.check_storage(db)   # before redeeming: the code stays valid until there is room again
        b = self.body_object()
        # The account name from the form must match the stored data: whoever knows only the code from a mail cannot complete a
        # registration prepared by someone else. An invalid name counts like a wrong code.
        try:
            name = account_name_from(b.get('name'))[1]
        except Fehler:
            name = None
        # The password comes from the same form as the name and is checked against the stored hash only after code and name: so
        # nobody who knows address and name can prepare an account with their own password and foist it on the owner. A
        # wrong or missing password counts like a wrong code (same answer).
        pw = b.get('passwort')
        pw_valid = lambda d: isinstance(pw, str) and 8 <= len(pw) <= 200 and check_password(pw, d.get('passwort_hash'), without_login=True)
        d = self.app.redeem_code(db, 'registrierung', b.get('mail'), b.get('code'), self.group(), {'name': name}, pw_valid)
        mail = b['mail'].strip().lower()
        if rename.name_taken(db, d['name']):
            db.execute('COMMIT')
            raise Fehler(409, 'Diesen Namen gibt es inzwischen schon. Bitte neu registrieren oder anmelden.')
        if db.execute('SELECT 1 FROM konten WHERE mail=?', (mail,)).fetchone():
            db.execute('COMMIT')
            raise Fehler(400, 'Der Code stimmt nicht oder ist abgelaufen. Bitte prüfen oder einen neuen anfordern.')
        t = jetzt()
        db.execute('INSERT INTO konten(name, anzeigename, rolle, aktiv, passwort_hash, erstellt, geaendert, mail, sprache) VALUES(?,?,?,1,?,?,?,?,?)',
                   (d['name'], d['anzeigename'], REGISTRATION_ROLE, d['passwort_hash'], t, t, mail, 'en' if d.get('sprache') == 'en' else None))   # German means "never chosen" (NULL)
        token = self.app.sitzung_anlegen(db, d['name'])
        db.execute('COMMIT')
        device_cookie = self.app.known_device_cookie(d['name'], d['passwort_hash'])
        return 200, {'konto': d['name'], 'anzeigename': d['anzeigename'], 'rolle': REGISTRATION_ROLE}, \
            {'Set-Cookie': [self.app.cookie(token, SITZUNG_DAUER // 1000), device_cookie]}

    def forgot_password(self, db):
        if not self.app.limits_ip_mail.erlaubt('pv:' + self.ip(), MAIL_WINDOW, VERGESSEN_IP_MAX):
            raise Fehler(429, 'Zu viele Anfragen von dieser Adresse. Bitte später erneut versuchen.', {'Retry-After': '3600'})
        self.conf = smtp_config()
        b = self.body_object()
        ident = b.get('kennung')
        if not isinstance(ident, str) or not 1 <= len(ident.strip()) <= 254:
            raise Fehler(400, 'Bitte Namen oder Mail-Adresse angeben.')
        norm = ident.strip().lower()
        name = account_key(norm)
        if '@' in norm:
            norm = check_mail(norm)
        self.app.check_captcha(db, b.get('captcha'), self.ip())
        bot = self.bot_suspected(b)
        # Reset is never limited globally, but per network and per account: the network budget counts every input (known or unknown, no
        # account oracle). Only the SMTP cap is global; it counts only due mails and is checked before every branch.
        self.group_budget('reset', MAIL_GRUPPE_RESET_MAX)
        mail_ok = False
        if not bot:
            self.smtp_cap('reset', MAIL_GLOBAL_RESET_MAX)
            mail_ok = self.app.limits_input.erlaubt(f'm:reset:{self.group()}:' + (mail_count_key(norm) if '@' in norm else name),
                                                   MAIL_WINDOW, MAIL_JE_ADRESSE_MAX)   # per input and network: cannot be filled by outsiders
        k = db.execute('SELECT name, anzeigename, mail, sprache FROM konten WHERE aktiv=1 AND mail IS NOT NULL AND ' + ('mail=?' if '@' in norm else 'name=?'),
                       (norm if '@' in norm else name,)).fetchone()
        # Two counters per target account (whether requested by name or address): per (account, network) MAIL_JE_ADRESSE_MAX, so a stranger from
        # another network cannot block the owner's reset, and an account cap across all networks (MAIL_JE_KONTO_RESET_MAX). If one is
        # full, no mail goes out silently and the answer stays the same. The SMTP cap counts only here, never for unknown identifiers.
        l = self.app.limits_mail
        if mail_ok and k and self.app.limits_input.erlaubt(f"mk:{k['name']}:{self.group()}", MAIL_WINDOW, MAIL_JE_ADRESSE_MAX) \
                and self.account_cap_free(k['name']) \
                and l.erlaubt('mail:global:reset', MAIL_WINDOW, MAIL_GLOBAL_RESET_MAX):
            self.prepare_mail('passwort', k['mail'], {'konto': k['name']}, k['anzeigename'], texte_en.sprache_pruefen(k['sprache']))
        else:
            self.app.write_dummy(db)   # same write access as when issuing a code: same response time
        return 200, {'ok': True}, None   # always the same answer

    def new_password(self, db):
        self.code_ip_limit()
        b = self.body_object()
        pw = password_ok(b.get('passwort'))
        # Check account and code first (atomic, the transaction stays open), then hash: a wrong code costs no scrypt.
        # If hashing fails (429 busy), the caller rolls back and the code stays valid.
        d = self.app.redeem_code(db, 'passwort', b.get('mail'), b.get('code'), self.group())
        mail = b['mail'].strip().lower()
        k = db.execute('SELECT name FROM konten WHERE name=? AND mail=? AND aktiv=1', (d.get('konto'), mail)).fetchone()
        if not k:
            db.execute('COMMIT')
            raise Fehler(400, 'Der Code stimmt nicht oder ist abgelaufen. Bitte prüfen oder einen neuen anfordern.')
        pw_hash = hash_password(pw, without_login=True)
        db.execute('UPDATE konten SET passwort_hash=?, geaendert=? WHERE name=?', (pw_hash, jetzt(), k['name']))
        db.execute('DELETE FROM sitzungen WHERE konto=?', (k['name'],))
        db.execute('DELETE FROM koppelcodes WHERE konto=?', (k['name'],))   # an open pairing code must not survive the reset
        self.app.revoke_access(db, k['name'])   # Guest approvals, codes and open friend invitations do not survive this (like the pairing code)
        lock_names = (k['name'], hashed_lock_name(mail))
        # The address only for the own IP: a stranger whose lock vanished would learn that the address has an account
        db.execute('DELETE FROM fehlversuche WHERE name=? OR (name=? AND ip=?)', (*lock_names, self.ip()))
        db.execute('UPDATE einladungen SET benutzt=1 WHERE konto=?', (k['name'],))   # open invitation links must not overwrite the new password
        db.execute('COMMIT')
        for lock_name in lock_names:   # the mailbox proved the owner: failed attempts of strangers stop blocking
            self.app.limits_fail.forget('kf:' + lock_name)
        return 200, {'ok': True, 'konto': k['name']}, {'Set-Cookie': self.app.known_device_cookie(k['name'], pw_hash)}

    # ----- Administration -----
    def administration(self, db, me, method, path, q):
        if path == '/verwaltung/zahlen' and method == 'GET':
            return 200, key_figures.figures(db, q.get('zeitraum', 'heute')), None
        if path == '/verwaltung/konten' and method == 'POST':
            b = self.body()
            if not isinstance(b, dict):
                raise Fehler(400, 'Body ungültig.')
            link = self.app.create_account(b.get('name'), b.get('rolle'), b.get('anzeigename'))
            return 201, {'konto': b.get('name'), 'einladung': link}, None
        m = re.fullmatch(r'/verwaltung/konten/([a-z0-9._-]{2,32})', path)
        if m and method == 'PUT':
            name = m.group(1)
            b = self.body()
            if not isinstance(b, dict):
                raise Fehler(400, 'Body ungültig.')
            return 200, self.app.change_account(db, name, b), None
        raise Fehler(404, 'Nicht gefunden.')

    # ----- Settings and profile -----
    def settings_store(self, db, me, kind, game, method):
        table = 'einstellungen' if kind == 'einstellungen' else 'profile'
        if method == 'GET':
            z = db.execute(f'SELECT daten, geaendert FROM {table} WHERE konto=? AND spiel=?', (me['name'], game)).fetchone()
            return 200, {'daten': json.loads(z['daten']) if z else None, 'geaendert': z['geaendert'] if z else None}, None
        if method != 'PUT':
            raise Fehler(405, 'Methode nicht erlaubt.')
        self.app.check_storage(db)
        b = obj(self.body(), kind, 16384)
        db.execute('BEGIN IMMEDIATE')
        self.app.require_account(db, me['name'])   # the body may arrive long after the session was checked
        if kind == 'profil':
            z = db.execute('SELECT daten FROM profile WHERE konto=? AND spiel=?', (me['name'], game)).fetchone()
            old = json.loads(z['daten']) if z else {}
            reset = b.pop('reset', False) is True
            new = dict(old)
            for k, v in b.items():
                if v is None:
                    new.pop(k, None)
                elif k in ('high', 'cp') and not reset:
                    if not is_number(v, -1e9, 1e9):
                        raise Fehler(400, f'Feld {k} muss eine Zahl sein.')
                    new[k] = max(v, old.get(k, v)) if is_number(old.get(k), -1e9, 1e9) else v
                else:
                    new[k] = v
            b = obj(new, kind, 16384)
        t = jetzt()
        db.execute(f'INSERT OR REPLACE INTO {table} VALUES(?,?,?,?)',
                   (me['name'], game, json.dumps(b, ensure_ascii=False, separators=(',', ':')), t))
        db.execute('COMMIT')
        return 200, {'daten': b, 'geaendert': t}, None

    # ----- Games -----
    def save_game(self, db, me, admin):
        s = check_game(self.body())
        # A device may have saved the game before an account was renamed: resolve former names first, then check as usual
        sent = {p['konto'] for p in s['spieler'] if p['konto']} | {me['name']}
        names = rename.current_names(db, sent)
        me = dict(me, name=names[me['name']])
        for player in s['spieler']:
            player['konto'] = names.get(player['konto'])
        accounts = [p['konto'] for p in s['spieler'] if p['konto']]
        if not admin and me['name'] not in accounts:
            raise Fehler(403, 'Nur beteiligte Konten oder Admins dürfen ein Spiel senden.')
        if not admin:   # store foreign fellow players only as a name, so nobody falsifies their statistics (exception: guest approval that applied at game start; leniency see gast.py)
            for p_ in s['spieler']:
                if p_['konto'] and p_['konto'] != me['name'] and not self.app.gast.approved(db, me['name'], p_['konto'], s['start']):
                    p_['konto'] = None
        # Only now, after foreign accounts are removed: two names that lead to one account (old and new) must not tell a stranger
        # which names belong together, and a foreign name entered twice without an approval must not cost the player the game.
        accounts = check_accounts_once(s['spieler'])
        if db.execute('SELECT 1 FROM online_matches WHERE id=?', (s['id'],)).fetchone():   # The server scores online matches itself
            raise Fehler(409, 'Online-Matches werden vom Server gewertet.')
        self.app.check_storage(db)
        new = not admin and is_new_account(db, me['name'])
        # Before the write lock (the sum behind it is slow). A game that is stored already is still answered with 200 below.
        if new and self.app.new_accounts_full(db) and not db.execute('SELECT 1 FROM spiele WHERE id=?', (s['id'],)).fetchone():
            raise Fehler(429, DAY_LIMIT_TEXT, {'Retry-After': '3600'})
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT 1 FROM spiele WHERE id=?', (s['id'],)).fetchone():
            db.execute('ROLLBACK')
            return 200, {'id': s['id'], 'neu': False}, None
        if not admin and (self.games_today(db, me['name']) >= GAMES_PER_DAY
                          or self.throws_today(db, me['name']) + len(s['wuerfe']) > THROWS_PER_DAY):
            raise Fehler(429, DAY_LIMIT_TEXT, {'Retry-After': '3600'})
        if rename.current_names(db, sent) != names:   # renamed between the check and the write lock: the device sends again
            raise Fehler(503, 'Ein Konto wurde gerade umbenannt. Bitte gleich noch einmal.')
        for k in accounts:
            if not db.execute('SELECT 1 FROM konten WHERE name=? AND aktiv=1', (k,)).fetchone():
                raise Fehler(400, f'Konto {k} gibt es nicht.')
        self.app.write_game(db, s, me['name'])
        if not admin and self.game_bytes_today(db, me['name']) > self.game_day_bytes(db, me['name']):
            db.execute('ROLLBACK')
            raise Fehler(429, DAY_LIMIT_TEXT, {'Retry-After': '3600'})
        counted = stored_game_bytes(db, 'SELECT ?', (s['id'],)) if new else 0
        db.execute('COMMIT')
        self.app.new_total.add(counted)
        return 201, {'id': s['id'], 'neu': True}, None

    @staticmethod
    def games_today(db, account):
        """Games sent by the account itself in the last 24 h. `eingang` is the server time (not from the client);
        the index spiele_von_eingang keeps the search limited to these 24 h, even with many old games."""
        return db.execute('SELECT COUNT(*) FROM spiele WHERE gesendet_von=? AND eingang>?',
                          (account, jetzt() - GAMES_DAY_DURATION)).fetchone()[0]

    @staticmethod
    def throws_today(db, account):
        """Throws of the games sent by the account itself in the last 24 h. Time basis is `spiele.eingang` (server time), never `wuerfe.zeit` (from the client)."""
        return db.execute('''SELECT COUNT(*) FROM wuerfe WHERE spiel_id IN (
                               SELECT id FROM spiele WHERE gesendet_von=? AND eingang>?)''',
                          (account, jetzt() - GAMES_DAY_DURATION)).fetchone()[0]

    @staticmethod
    def game_bytes_today(db, account):
        """Counted bytes of the last 24 h: the games sent by the account itself and its online matches."""
        since = jetzt() - GAMES_DAY_DURATION
        sent = 'SELECT id FROM spiele WHERE gesendet_von=? AND eingang>?'
        matches = 'SELECT id FROM online_matches WHERE (von=? OR an=?) AND geaendert>?'
        return stored_game_bytes(db, sent, (account, since)) + online_match_bytes(db, matches, (account, account, since), writer=account)

    @staticmethod
    def game_day_bytes(db, account):
        """Byte quota of the account: smaller in the first GAME_NEW_DAYS days after registration."""
        created = db.execute('SELECT erstellt FROM konten WHERE name=?', (account,)).fetchone()['erstellt']
        is_new = created > jetzt() - GAME_NEW_DAYS * GAMES_DAY_DURATION
        return GAME_DAY_BYTES_NEW if is_new else GAME_DAY_BYTES

    def target_account(self, me, admin, q):
        k = q.get('konto') or me['name']
        if k != me['name'] and not admin:
            raise Fehler(403, 'Fremde Konten nur für Admins.')
        if not NAME_RE.match(k):
            raise Fehler(400, 'Konto ungültig.')
        return k

    def filter(self, q, column='s.start', table='s'):
        conds, params = [], []
        if q.get('spiel'):
            conds.append(f'{table}.spiel=?')
            params.append(game_name(q['spiel']))
        if q.get('startwert'):
            # Only x01 has a start score; its mode is stored as "501 DOUBLE-OUT"
            if not re.fullmatch(r'[0-9]{3,4}', q['startwert']):
                raise Fehler(400, 'Parameter ungültig.')
            conds.append(f"{table}.spiel='x01' AND ({table}.modus=? OR {table}.modus LIKE ?)")
            params += [q['startwert'], q['startwert'] + ' %']
        since, until = time_value(q.get('von')), time_value(q.get('bis'), True)
        if since is not None:
            conds.append(f'{column}>=?')
            params.append(since)
        if until is not None:
            conds.append(f'{column}<=?')
            params.append(until)
        return conds, params, since, until

    def number_param(self, q, name, default, hi):
        v = q.get(name)
        if v in (None, ''):
            return default
        if not re.fullmatch(r'\d{1,7}', v):
            raise Fehler(400, f'{name} ungültig.')
        return min(int(v), hi)

    def game_list(self, db, me, admin, q):
        conds, params, _, _ = self.filter(q)
        conds.append('s.id IN (SELECT spiel_id FROM spiel_konten WHERE konto=?)')
        params.append(self.target_account(me, admin, q))
        limit, offset = self.number_param(q, 'limit', 100, 500), self.number_param(q, 'offset', 0, 10 ** 7)
        sql = 'SELECT id, spiel, modus, start, ende, gesendet_von, spieler FROM spiele s WHERE ' + ' AND '.join(conds)
        rows = db.execute(sql + ' ORDER BY s.start DESC LIMIT ? OFFSET ?', params + [limit, offset]).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d['spieler'] = [{k: p[k] for k in ('name', 'konto', 'bot', 'stufe', 'sieg')} for p in json.loads(d['spieler'])]
            out.append(d)
        return 200, {'spiele': out}, None

    def game_details(self, db, me, admin, sid):
        r = db.execute('SELECT * FROM spiele WHERE id=?', (sid,)).fetchone()
        if not r or (not admin and not db.execute('SELECT 1 FROM spiel_konten WHERE spiel_id=? AND konto=?',
                                                  (sid, me['name'])).fetchone()):
            raise Fehler(404, 'Spiel nicht gefunden.')
        d = {k: r[k] for k in ('id', 'spiel', 'modus', 'start', 'ende', 'gesendet_von', 'eingang')}
        d['einstellungen'] = json.loads(r['einstellungen'])
        d['ergebnis'] = json.loads(r['ergebnis'])
        d['spieler'] = json.loads(r['spieler'])
        d['wuerfe'] = [{'nr': w['nr'], 'spieler': w['spieler_idx'], 'x': w['x'], 'y': w['y'], 'n': w['n'], 'm': w['m'],
                        'zeit': w['zeit'], 'aufnahme': w['aufnahme'], 'rest': w['rest'], 'check': bool(w['gecheckt']),
                        **({'ziel': {'n': w['ziel_n'], 'm': w['ziel_m']}, 'abstand_mm': w['abstand_mm']} if w['ziel_n'] is not None else {})}
                       for w in db.execute('SELECT * FROM wuerfe WHERE spiel_id=? ORDER BY nr', (sid,))]
        d['aufnahmen'] = [{'spieler': a['spieler_idx'], 'nr': a['nr'], 'summe': a['summe'], 'darts': a['darts'],
                           'bust': bool(a['bust']), 'zeit': a['zeit']}
                          for a in db.execute('SELECT * FROM aufnahmen WHERE spiel_id=? ORDER BY spieler_idx, nr', (sid,))]
        return 200, d, None

    def remove_participation(self, db, me, sid):
        """Removes a game sent by others from the own statistics. The game stays unchanged for the sender, only the
        own name and the own account in it become "Gast". Always the own account, also for admins: third parties cannot remove anything."""
        account = me['name']
        db.execute('BEGIN IMMEDIATE')
        z = db.execute('''SELECT s.gesendet_von, s.spieler FROM spiel_konten sk JOIN spiele s ON s.id=sk.spiel_id
                          WHERE sk.spiel_id=? AND sk.konto=?''', (sid, account)).fetchone()
        if not z:
            db.execute('ROLLBACK')
            raise Fehler(404, 'Spiel nicht gefunden.')   # foreign, non-existent and already removed look the same
        if z['gesendet_von'] in (account, ONLINE_MARKER):
            db.execute('ROLLBACK')
            raise Fehler(409, 'Eigene und Online-Spiele lassen sich nicht entfernen.')
        self.app.anonymise_participation(db, sid, account)
        db.execute('COMMIT')
        self.protokoll(f'teilnahme entfernt konto={self.app.account_hash(account)} spiel={sid}')
        return 204, None, None

    def statistics(self, db, me, admin, q):
        account = self.target_account(me, admin, q)
        conds, params, since, until = self.filter(q)
        where = ' AND '.join(['sk.konto=?'] + conds)
        rows = db.execute(f'''SELECT s.spiel, s.start, sk.sieg, sk.ergebnis FROM spiel_konten sk JOIN spiele s ON s.id=sk.spiel_id
                              WHERE {where} ORDER BY s.start''', [account] + params).fetchall()
        overall = {'spiele': 0, 'siege': 0, 'darts': 0, 'wuerfe': 0, 'doppel': {'treffer': 0, 'darts': 0, 'text': ''},
                  'felder': {}, 'aufnahmen': bands_empty()}
        per_game = {}
        days = {}
        for r in rows:
            e = json.loads(r['ergebnis'])
            g = per_game.setdefault(r['spiel'], {'spiele': 0, 'siege': 0, 'summen': {}, 'maxima': {}, 'score_summe': 0, 'score_anzahl': 0,
                                           'aufnahmen': bands_empty()})
            g['spiele'] += 1
            g['siege'] += r['sieg']
            overall['spiele'] += 1
            overall['siege'] += r['sieg']
            for k in TOTALS:
                if is_number(e.get(k), -1e9, 1e9):
                    g['summen'][k] = g['summen'].get(k, 0) + e[k]
            for k in MAXIMA:
                if is_number(e.get(k), -1e9, 1e9):
                    g['maxima'][k] = max(g['maxima'].get(k, e[k]), e[k])
            if is_number(e.get('score'), -1e9, 1e9):
                g['score_summe'] += e['score']
                g['score_anzahl'] += 1
            darts = e.get('darts') if is_number(e.get('darts'), 0, 1e9) else 0
            overall['darts'] += darts
            overall['doppel']['treffer'] += e.get('doppel_treffer') if is_number(e.get('doppel_treffer'), 0, 1e9) else 0
            overall['doppel']['darts'] += e.get('doppel_darts') if is_number(e.get('doppel_darts'), 0, 1e9) else 0
            day = time.strftime('%Y-%m-%d', time.localtime(r['start'] / 1000))
            t = days.setdefault(day, {'tag': day, 'spiele': 0, 'darts': 0, 'punkte': 0, 'pdarts': 0})
            t['spiele'] += 1
            t['darts'] += darts
            if is_number(e.get('punkte'), 0, 1e9) and darts:
                t['punkte'] += e['punkte']
                t['pdarts'] += darts
        # Fields from the throws, bands from the visits (same filter, time of the visit or of the throw)
        conds_throws, params_throws, _, _ = self.filter(q, 'w.zeit', 's')
        for w in db.execute(f'''SELECT w.n, w.m, COUNT(*) AS c FROM wuerfe w JOIN spiele s ON s.id=w.spiel_id
                                WHERE {' AND '.join(['w.konto=?'] + conds_throws)} GROUP BY w.n, w.m''', [account] + params_throws):
            f = field_name(w['n'], w['m'])
            overall['felder'][f] = overall['felder'].get(f, 0) + w['c']
            overall['wuerfe'] += w['c']
        # Average distance to the double: only throws with a double target; "daneben" = did not hit the target field
        for w in db.execute(f'''SELECT s.spiel, (w.n=w.ziel_n AND w.m=w.ziel_m) AS treffer, w.abstand_mm AS a FROM wuerfe w
                                JOIN spiele s ON s.id=w.spiel_id
                                WHERE {' AND '.join(['w.konto=?', 'w.ziel_m=2', 'w.abstand_mm IS NOT NULL'] + conds_throws)}''', [account] + params_throws):
            for target in (overall.setdefault('doppel_abstand', distance_empty()),
                         per_game.setdefault(w['spiel'], {'spiele': 0, 'siege': 0, 'summen': {}, 'maxima': {}, 'score_summe': 0, 'score_anzahl': 0,
                                                    'aufnahmen': bands_empty()}).setdefault('doppel_abstand', distance_empty())):
                target['versuche'] += 1
                target['_inkl'] += 0 if w['treffer'] else w['a']
                if not w['treffer']:
                    target['daneben'] += 1
                    target['_summe'] += w['a']
        conds_visits, params_visits, _, _ = self.filter(q, 'a.zeit', 's')
        for a in db.execute(f'''SELECT s.spiel, a.summe, a.bust FROM aufnahmen a JOIN spiele s ON s.id=a.spiel_id
                                WHERE {' AND '.join(['a.konto=?'] + conds_visits)}''', [account] + params_visits):
            bands_count(overall['aufnahmen'], a['summe'], a['bust'])
            g = per_game.setdefault(a['spiel'], {'spiele': 0, 'siege': 0, 'summen': {}, 'maxima': {}, 'score_summe': 0, 'score_anzahl': 0,
                                           'aufnahmen': bands_empty()})
            bands_count(g['aufnahmen'], a['summe'], a['bust'])
        distance_finish(overall.setdefault('doppel_abstand', distance_empty()))
        for g in per_game.values():
            distance_finish(g.setdefault('doppel_abstand', distance_empty()))
        d = overall['doppel']
        d['text'] = f"{d['treffer']} VON {d['darts']} DARTS AUFS DOPPEL"
        for g in per_game.values():
            s = g['summen']
            g['werte'] = {
                'average': ratio(s.get('punkte', 0), s.get('darts', 0), 3) if 'punkte' in s else None,
                'first9': ratio(s.get('first9_punkte', 0), s.get('first9_darts', 0), 3),
                'mpr': ratio(s.get('marks', 0), s.get('runden', 0)),
                'checkquote': ratio(s.get('checks', 0), s.get('versuche', 0), 100, 1),
                'darts_pro_check': ratio(s.get('darts_checks', 0), s.get('checks', 0), 1, 1),
                'doppelquote': ratio(s.get('doppel_treffer', 0), s.get('doppel_darts', 0), 100, 1),
                'score_schnitt': ratio(g['score_summe'], g['score_anzahl'], 1, 1),
            }
            del g['score_summe'], g['score_anzahl']
        days_out = [{'tag': t['tag'], 'spiele': t['spiele'], 'darts': t['darts'],
                     'average': ratio(t['punkte'], t['pdarts'], 3)} for t in sorted(days.values(), key=lambda x: x['tag'])]
        return 200, {'konto': account, 'spiel': q.get('spiel') or None, 'von': since, 'bis': until, 'gesamt': overall, 'je_spiel': per_game,
                     'tage': days_out}, None

    def throws(self, db, me, admin, q):
        account = self.target_account(me, admin, q)
        conds, params, _, _ = self.filter(q, 'w.zeit', 's')
        limit = self.number_param(q, 'limit', 20000, 100000)
        rows = db.execute(f'''SELECT w.x, w.y, w.n, w.m FROM wuerfe w JOIN spiele s ON s.id=w.spiel_id
                              WHERE {' AND '.join(['w.konto=?', 'w.x IS NOT NULL', 'w.y IS NOT NULL'] + conds)} ORDER BY w.zeit DESC LIMIT ?''',
                          [account] + params + [limit + 1]).fetchall()
        truncated = len(rows) > limit
        entries = [[r['x'], r['y'], r['n'], r['m']] for r in rows[:limit]]
        return 200, {'wuerfe': entries, 'anzahl': len(entries), 'gekuerzt': truncated}, None


def build_app():
    db = os.environ.get('DARTS_DB')
    if not db:
        sys.exit('DARTS_DB fehlt')
    origins = [o.strip() for o in os.environ.get('DARTS_ORIGINS', '').split(',') if o.strip()] or None
    try:
        return App(db, origins, os.environ.get('DARTS_BASIS_URL') or None, os.environ.get('DARTS_COOKIE_SECURE', '1') != '0')
    except Fehler as f:
        sys.exit(f.text)


def purge_loop(app, stop, interval):
    """Background thread of the service: purges due accounts, forgets old failed logins and expired codes and sessions and
    finishes listed image deletions at once, then every `interval` seconds until `stop` is set."""
    while True:
        for task in (app.purge_due, app.forget_failed_logins, app.forget_expired, app.trainingsdaten.complete_deletions):
            try:
                task()
            except Exception:   # never let the thread die
                import traceback
                traceback.print_exc(file=sys.stderr)
        if stop.wait(interval):
            return


def server(app, host, port):
    h = type('DartsHandler', (Handler,), {'app': app})
    s = ThreadingHTTPServer((host, port), h)
    s.daemon_threads = True
    return s


def main(argv=None):
    p = argparse.ArgumentParser(description='OpenDarts API')
    sub = p.add_subparsers(dest='befehl')
    sub.add_parser('dienst')
    p_create = sub.add_parser('konto-anlegen')
    p_create.add_argument('--name', required=True)
    p_create.add_argument('--rolle', required=True, choices=ROLES)
    p_create.add_argument('--anzeigename')
    p_reset = sub.add_parser('passwort-zuruecksetzen')
    p_reset.add_argument('--name', required=True)
    sub.add_parser('konten')
    for command in ('konto-sperren', 'konto-entsperren'):
        sub.add_parser(command).add_argument('name')
    p_end = sub.add_parser('sitzungen-beenden')
    p_end.add_argument('--name', required=True)
    p_image = sub.add_parser('profilbild-setzen')
    p_image.add_argument('--name', required=True)
    p_image.add_argument('--datei', required=True)
    p_mail = sub.add_parser('mail-setzen')
    p_mail.add_argument('--name', required=True)
    p_mail.add_argument('--mail', required=True)
    p_hash = sub.add_parser('log-hash')   # resolves the account hash from the warning log
    p_hash.add_argument('name')
    p_hash.add_argument('--tag', help='UTC-Tag JJJJ-MM-TT (Standard: heute)')
    sub.add_parser('konten-bereinigen')   # purges accounts whose deletion grace period is over (the service does this itself every hour)
    p_export = sub.add_parser('trainingsdaten-export')
    p_export.add_argument('zielordner')
    ns = p.parse_args(argv)
    app = build_app()
    try:
        if ns.befehl == 'konto-anlegen':
            print(app.create_account(ns.name, ns.rolle, ns.anzeigename))
            return 0
        if ns.befehl == 'passwort-zuruecksetzen':
            print(app.reset_password(ns.name))
            return 0
        if ns.befehl == 'sitzungen-beenden':
            db = app.db()
            name = ns.name.strip().lower()
            if not db.execute('SELECT 1 FROM konten WHERE name=?', (name,)).fetchone():
                print('Konto nicht gefunden.', file=sys.stderr)
                db.close()
                return 1
            n_ = db.execute('DELETE FROM sitzungen WHERE konto=?', (name,)).rowcount
            db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
            app.revoke_access(db, name)   # Guest approvals, codes and open friend invitations do not survive this (like the pairing code)
            db.commit()
            db.close()
            print(f'{n_} Sitzung(en) von {name} beendet.')
            return 0
        if ns.befehl in ('konto-sperren', 'konto-entsperren'):
            name, active = ns.name.strip().lower(), ns.befehl == 'konto-entsperren'
            db = app.db()
            try:
                app.change_account(db, name, {'aktiv': active})
                pending = db.execute('SELECT loeschen_ab FROM konten WHERE name=?', (name,)).fetchone()['loeschen_ab']
            finally:
                db.close()   # rolls back a refused change
            if pending:   # login() cannot tell this lock from the player's own deletion, which a login cancels
                print('Achtung: Das Konto ist zum Löschen vorgemerkt. Bis dahin hebt eine Anmeldung die Sperre wieder auf.', file=sys.stderr)
            print(f"Konto {name} {'entsperrt' if active else 'gesperrt'}.")
            return 0
        if ns.befehl == 'profilbild-setzen':
            with open(ns.datei, 'rb') as f:
                data = f.read(_profil.IMAGE_MAX + 1)
            db = app.db()
            try:
                if not db.execute('SELECT 1 FROM konten WHERE name=?', (ns.name,)).fetchone():
                    raise Fehler(404, 'Konto nicht gefunden.')
                print(_profil.save_image(app, db, ns.name, data))
            finally:
                db.close()
            return 0
        if ns.befehl == 'mail-setzen':
            mail = check_mail(ns.mail)
            db = app.db()
            try:
                n_ = db.execute('UPDATE konten SET mail=? WHERE name=?', (mail, ns.name.strip().lower())).rowcount
            except sqlite3.IntegrityError:
                print('Diese Mail-Adresse gehört schon zu einem anderen Konto.', file=sys.stderr)
                return 1
            finally:
                db.close()
            print('Mail-Adresse gesetzt.' if n_ else 'Konto nicht gefunden.', file=None if n_ else sys.stderr)
            return 0 if n_ else 1
        if ns.befehl == 'trainingsdaten-export':
            db = app.db()
            try:
                n_ = app.trainingsdaten.export(db, ns.zielordner)
            finally:
                db.close()
            print(f'{n_} Aufnahme(n) nach {ns.zielordner} exportiert (ohne Konto- und Spielernamen).')
            return 0
        if ns.befehl == 'log-hash':
            if ns.tag and not re.fullmatch(r'\d{4}-\d{2}-\d{2}', ns.tag):
                print('Der Tag muss JJJJ-MM-TT lauten.', file=sys.stderr)
                return 1
            print(app.account_hash(ns.name.strip().lower(), ns.tag))
            return 0
        if ns.befehl == 'konten-bereinigen':
            print(f'{app.purge_due(remove_images=False)} Konto(n) gelöscht.')   # the service removes the images: it knows their folder
            return 0
        if ns.befehl == 'konten':
            db = app.db()
            for k in db.execute('SELECT name, anzeigename, rolle, aktiv, loeschen_ab, passwort_hash IS NOT NULL AS pw FROM konten ORDER BY name'):
                due = time.strftime('  Löschung ab %Y-%m-%d %H:%M UTC', time.gmtime(k['loeschen_ab'] / 1000)) if k['loeschen_ab'] else ''
                print(f"{k['name']:<20} {k['anzeigename']:<20} {k['rolle']:<8} {'aktiv' if k['aktiv'] else 'inaktiv':<8} "
                      f"{'Passwort gesetzt' if k['pw'] else 'Einladung offen'}{due}")
            db.close()
            return 0
    except Fehler as f:
        print(f.text, file=sys.stderr)
        return 1
    port = int(os.environ.get('DARTS_API_PORT') or sys.exit('DARTS_API_PORT fehlt'))
    s = server(app, '127.0.0.1', port)
    app.trainingsdaten.complete_deletions()   # deletions that a stop of the service interrupted
    app.trainingsdaten.remove_orphans()   # only for the service, not for command line calls
    print(f'darts-api lauscht auf 127.0.0.1:{port}, DB {app.db_path}', file=sys.stderr)
    print(limits_text(), file=sys.stderr)
    stop = threading.Event()
    threading.Thread(target=purge_loop, args=(app, stop, env_int('LOESCH_PRUEFEN_S', PURGE_INTERVAL_S)), daemon=True).start()
    try:
        s.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == '__main__':
    sys.exit(main())
