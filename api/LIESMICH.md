# Darts API

Small service for the OpenDarts app: own accounts with login, games, throws, statistics, heatmaps, last-used settings.
Python 3.13 standard library, SQLite in WAL mode. Profile pictures and training images also need Pillow (Debian: `python3-pil`); without it these uploads answer 503. File: `api/darts_api.py` (service and command line in one).

## Operation

The API is a single service without further packages, one target:

| | |
|---|---|
| Code | /opt/opendarts/api/ |
| DB | /var/lib/opendarts/darts.db |
| Address | 127.0.0.1, port from `DARTS_API_PORT` |

Start: `python3 /opt/opendarts/api/darts_api.py` (without argument or with `dienst`). The service binds to 127.0.0.1 only and creates the DB file itself.

Run the service as its own user, with `UMask` 0077 in the systemd unit, and give the folder of the DB file mode 0700. The service creates the file with the rights of its process. Recordings always get mode 0640, whatever the `UMask` is: if `DARTS_TD_DIR` lies elsewhere, give that folder mode 0700 too.

That matters because the file holds password hashes, mail addresses and the keys of the server.

Environment (for your own installation set `DARTS_ORIGINS`, `DARTS_BASIS_URL` and `DARTS_SMTP_FROM`: the defaults name the official app, so invitation links would lead there):
- `DARTS_DB` – path to the SQLite file (required)
- `DARTS_API_PORT` – port (required for the service)
- `DARTS_ORIGINS` – allowed origins for write requests, comma-separated.
  Default: `https://app.opendarts.eu`
- `DARTS_BASIS_URL` – base for invitation links, for example `https://app.opendarts.eu`. The default is the first entry of DARTS_ORIGINS.
- `DARTS_COOKIE_SECURE` – `1` (default) sets the Secure flag. Use `0` for local tests only.
- Mail sending (only for registration and "forgot password"; never put the values in the repo, the log or a response):
  - `DARTS_SMTP_HOST` – server (required)
  - `DARTS_SMTP_PORT` – port (required). 465 = SSL from the start, otherwise STARTTLS. The certificate is always checked.
  - `DARTS_SMTP_USER` – user (required)
  - `DARTS_SMTP_PASS` – password (required)
  - `DARTS_SMTP_FROM` – sender, default `noreply@opendarts.eu`
  - If a required variable is missing, the mail endpoints answer 503 "Mailversand nicht eingerichtet." The log shows only the name of the variable.
- Limits of the spam protection (all optional, whole number from 1 to 10000; exceptions: `DARTS_CAPTCHA_MAX` 10000 to 2000000, `DARTS_CAPTCHA_MIN_MS` 0 to 8000, `DARTS_CAPTCHA_STUFEN_MAX` 0 to 6; if the value is missing, the default in the code applies; if it is invalid or outside the limits, the default applies too and the start logs `WARNUNG DARTS_<NAME> …` with the name, never with the value; at start the service logs once `Grenzwerte: NAME=Wert …` with the effective values). The operator sets its own values in the environment only, never in the repo; the protection rests on the methods, not on secret limits:
  `DARTS_REGISTRIERUNG_IP_MAX`, `DARTS_VERGESSEN_IP_MAX`, `DARTS_MAIL_JE_ADRESSE_MAX`, `DARTS_MAIL_GLOBAL_REGISTRIERUNG_MAX`, `DARTS_MAIL_GLOBAL_RESET_MAX`, `DARTS_MAIL_WARN_SCHWELLE`, `DARTS_MAIL_JE_DOMAIN_NETZ_MAX`, `DARTS_MAIL_JE_DOMAIN_MAX`, `DARTS_MAIL_JE_ADRESSE_GESAMT_MAX`, `DARTS_MAIL_JE_KONTO_RESET_MAX`, `DARTS_MAIL_GRUPPE_REGISTRIERUNG_MAX`, `DARTS_MAIL_GRUPPE_RESET_MAX`, `DARTS_CAPTCHA_IP_MAX`, `DARTS_CAPTCHA_MAX`, `DARTS_CAPTCHA_STUFE_ABSTAND`, `DARTS_CAPTCHA_STUFEN_MAX`, `DARTS_CAPTCHA_GRUPPE_MAX`, `DARTS_CAPTCHA_MIN_MS`, `DARTS_TD_FEHL_MAX`. `DARTS_MAIL_DOMAINS_FREI` (text instead of a number): comma-separated recipient domains that count as free-mail providers (only the global cap applies); case does not matter, invalid entries are dropped with a warning that has no value. Enter only domains whose mailboxes belong to a known operator (club, company). Never catch-all or disposable services: the per-domain limit would not apply to them. Template without values: `.env.example` in the root directory.

The schema version is in the table `meta` (currently 7; profile schema `schema_profil` 4); migrations run at start.
Schema 3: `fehlversuche` counts per account and IP (primary key `name, ip`); old counters expire.
Schema 4: table `koppelcodes` (pair a device) and the random server pepper `koppel_pfeffer` in `meta`.
No rollback to schema 3: since schema 4, `sitzungen` has seven columns (`art`, `geraet` are new), so an old `INSERT` with five values fails. The only way back is a DB backup from before the update.
Device sessions (`art='geraet'`) never count as admin, report the role `spieler` in `/api/ich` and may neither create codes nor sign out devices (403).
Schema 7: `konten.letzter_tag` (last active day) and `nutzer_tage` (number of active accounts per day, no names) for the admin key figures, index `spiele_zeit`.
Schema 6: `konten.loeschen_ab` (self-service deletion, see Account deletion).
Schema 5: `konten.mail` (lower case, unique, may be empty), table `mailcodes` (one code per purpose and address, stored as a hash only), table `captcha_benutzt` (single use) and the captcha key in `meta` (`captcha_schluessel`, created on first start, no ENV). It signs captchas and hashes mail codes (`mailcode_hash`); the pairing pepper from schema 4 (`koppel_hash`) stays separate.

Command line (same environment, mainly `DARTS_DB`):

```
python3 -I darts_api.py konto-anlegen --name alex --rolle admin [--anzeigename Alex]   # prints the invitation link
python3 -I darts_api.py passwort-zuruecksetzen --name alex.muster                     # new invitation link, all sessions removed
python3 -I darts_api.py sitzungen-beenden --name alex.muster                          # sign out all devices, for example after a lost device; open pairing codes, guest approvals and friend invitations end too
python3 -I darts_api.py konten                                                         # list
python3 -I darts_api.py konto-sperren sam                                                # lock: sessions, pairing codes, guest approvals and friend invitations end; an open account invitation is only blocked and works again after unlocking until it expires; the last active admin stays
python3 -I darts_api.py konto-entsperren sam                                             # unlock; also cancels a pending self-service deletion
python3 -I darts_api.py konten-bereinigen                                                 # purge accounts whose deletion grace period is over (the service does it itself every hour); training images are only listed, the service removes them
python3 -I darts_api.py mail-setzen --name alex.muster --mail …                       # set the mail address of an account (needed for "forgot password" on invitation accounts)
python3 -I darts_api.py log-hash alex.muster [--tag YYYY-MM-DD]                         # compute the account hash as the log shows it for one UTC day and compare it with the log
python3 -I darts_api.py profilbild-setzen --name alex.muster --datei image.png          # set the profile picture of an account (see Profile picture)
python3 -I darts_api.py trainingsdaten-export <target folder>                          # export donated training data (see Training data)
```

Accounts have no management page: they are managed with these commands.

## Access (nginx)

- For the pages, nginx asks `GET /api/sitzung` internally on every request (auth_request): 204 means continue, 401 redirects to `/login?rd=<path>`.
- `/api/` itself runs without auth_request. The API checks the session itself.
- Open without login: `/login`, the assets of the login page, `POST /api/login`, `POST /api/koppeln`, `GET` and `POST /api/einladung`, `GET /api/gesund`
  and `GET /api/sitzung` itself. For registration and "forgot password" also: `GET /api/captcha`, `POST /api/registrieren`,
  `POST /api/registrieren/bestaetigen`, `POST /api/passwort-vergessen`, `POST /api/passwort-neu`.
- The logo for the mails (`/assets/OpenDarts-Logo-512px.png`) must be reachable without login, otherwise mail programs do not show it.
- Without a session, or with an expired one, `/api/` always answers **401 as JSON**, never a redirect.
- nginx sets `X-Real-IP` (for the login limit per IP). The service trusts the header only if the connection comes from 127.0.0.1.
- Paths reach the service with `/api/` at the start. Without the prefix it works too.
- `GET /api/einladung` carries the invitation code in the query. Whoever reads it in a log can redeem the invitation first, so the access log must not contain the query: write `$uri` instead of `$request`. The error log of nginx holds the full request, for example when the API does not answer or a limit below rejects it: only the administrator may read it. Reset links from the command line carry the same kind of code, so a reader could take over an existing account.
- The service sends no security headers for the pages and does not limit the number of connections. nginx does both. The rates below are a starting point:

```nginx
# http block
log_format without_query '$remote_addr [$time_local] "$request_method $uri" $status $body_bytes_sent';
limit_req_zone $binary_remote_addr zone=api:10m rate=20r/s;
limit_req_zone $binary_remote_addr zone=strict:10m rate=1r/s;
limit_conn_zone $binary_remote_addr zone=visitors:10m;

# server block
access_log logs/opendarts.log without_query;
limit_conn visitors 20;
limit_req_status 429;
limit_conn_status 429;
add_header Strict-Transport-Security "max-age=31536000" always;
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy strict-origin-when-cross-origin always;
add_header Content-Security-Policy "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://localhost:3180 http://localhost:3180 ws://localhost:3181 http://localhost:3181 ws://localhost:3200 http://localhost:3200 ws://127.0.0.1:3180 http://127.0.0.1:3180 ws://127.0.0.1:3181 http://127.0.0.1:3181 ws://127.0.0.1:3200 http://127.0.0.1:3200; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'" always;

# location /api/
limit_req zone=api burst=40 nodelay;

# location = /api/login, with the same proxy lines as /api/
limit_req zone=strict burst=5 nodelay;
```

- A `location` with its own `add_header` loses the headers of the server block; repeat them there. The ports in `connect-src` belong to a detection on the same computer.

## Security

- **Passwords:** hashlib.scrypt (n=2**17, r=8, p=1, 128 MiB per computation), 16-byte salt per account, comparison with hmac.compare_digest.
  At least 8, at most 200 characters. Older hashes with weaker parameters are re-hashed at the next login.
  - At most 2 scrypt computations at the same time (semaphore, also for the dummy hash). If a request waits longer than 2 seconds for a slot,
    it gets 429 "Server ausgelastet" with `Retry-After: 5`. This protects the memory of the unit (MemoryMax).
- **Session:** token `secrets.token_urlsafe(32)`, only the SHA-256 is stored in the DB.
  - Cookie `darts_sitzung`: HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age 30 days. For a permanent session (the switch to stay signed in, or a paired device) Max-Age is 400 days, renewed on use, and the session practically never expires on the server: it ends by signing out, by a new password (change, reset or invitation link), by revoking the device, by ending all sessions, or by locking or deleting the account.
  - Sliding: once more than one hour has passed since the last extension, the next request extends the session by its full lifetime again (30 days or permanent) and sets the cookie anew.
  - Logout deletes the session. A password change deletes all sessions of the account; the client that made the change gets a new one.
    Deactivating and resetting by the admin also delete all sessions.
- **Known device (`api/known_device.py`):** a second cookie for a browser that has signed in to this account before. It signs nobody in.
  - Cookie `darts_bekannt`: HttpOnly, Secure, SameSite=Lax, Path=/api/, Max-Age 180 days (the server checks the expiry as well). Value: random device id, expiry and an HMAC-SHA256 with the server key over a fixed purpose, the account, the id, the expiry and the password hash. It holds no account name, and nothing of it is stored in the DB or logged.
  - Set after a sign-in, a confirmed registration, a redeemed invitation, a password reset, a password change in the session and a change of the username (the signature covers the account name, so the old cookie stops counting); not where a session starts without a password (pairing, for example). Logout keeps it.
  - A new password (change, reset, invitation) and a reset by the admin end all cookies of the account. So does the silent re-hash of an outdated hash for the other browsers of the account.
  - Signing out everywhere and deactivating the account by the admin do not end the cookie: it signs nobody in, a new password ends it.
  - A browser holds one such cookie; signing in to a second account replaces it. It expires 180 days after it was set, also while a permanent session keeps being extended.
  - A `Cookie` header longer than 4096 characters is not read for this cookie; the session cookie in it still counts.
  - Sessions that were already open get it at the next password entry.
- **Login protection:**
  - After 5 failed attempts per account name **and IP**, 15 minutes lock (429). So a single foreign IP cannot lock an account for its owner; about ten addresses (IPv6: /64 prefixes) together can, except for a known device, see the soft limit below. Name and IP are deleted 30 days after the last failed attempt (hourly run of the service).
  - Sign-in by mail address has its own counter: a lock shared with the account name would tell which name owns the address. Everything that is no valid account name is counted under its hash, so the table holds no address. A password reset clears the counter of the name everywhere, the one of the address only for the own IP.
  - The same hourly run deletes expired mail codes (including the data of unconfirmed registrations) and expired sessions.
    This also applies to unknown names, so that nothing reveals whether an account exists. IPv6 counts per /64 prefix.
  - Soft limit per account across all IPs: 50 failed attempts in 15 minutes (in memory only, lost on restart) → 429, also for the owner with the right password. Sessions that are already open stay valid. A successful password reset by mail code clears it for this account.
  - A valid known-device cookie for exactly this account skips the soft limit: the owner can still sign in, change the password and delete the account during an attack. Failed attempts with the cookie count per cookie instead (5 in 15 minutes, in memory only, also with parallel requests; the right password clears the count) and not for the account; once they are used up, the cookie counts for nothing and the soft limit applies. The lock per account and IP and all limits per IP and network apply with the cookie as well. A missing, foreign, expired, altered or broken cookie changes nothing.
  - In addition, at most 30 login attempts per IP in 15 minutes (429). A network (IPv4 /24, IPv6 /48; attempts already rejected for the address do not count) is never refused as a whole: above 60 attempts in 15 minutes its password checks run only in the scrypt slot without sign-in (at most `SCRYPT_PARALLEL - SCRYPT_LOGIN_RESERVE` = 1 of 2 at once), so other networks keep a slot. A neighbour with the right password still gets in (429 "Server ausgelastet" only while that slot stays busy). One log line per network and window: `WARNUNG anmeldung gedrosselt gruppe=<hash>: mehr als 60 Anmeldeversuche in 15 Minuten`.
  - Two sign-ins at once with an outdated hash both succeed: if the stored hash changed during the check, it is checked once more against the new one.
  - The table of failed attempts holds at most 20000 rows. Above that the oldest rows without a running lock are deleted.
  - `PUT /api/ich/passwort` uses the same lock (a wrong old password counts as a failed attempt) and at most 30 attempts per IP in 15 minutes.
  - For an unknown account, the check takes as long as for a wrong password (dummy scrypt).
- **Pair a device** (kiosk PC without a password): on the signed-in device, `POST /api/ich/koppelcode` creates a code of 9 digits (`secrets.randbelow`).
  On the kiosk, `POST /api/koppeln` redeems it and creates a permanent session (like "stay signed in", but always with the role `spieler`, even for an admin account).
  - Only HMAC-SHA256(pepper, code) is stored. The pepper is randomly generated and kept in `meta`. The code is looked up by this hash.
  - Valid for 2 minutes, usable once. At most one open code per account: a new code deletes the old one. Open codes are unique across all accounts.
  - Redeeming runs in `BEGIN IMMEDIATE` with `UPDATE … WHERE benutzt=0` and `rowcount`; even with parallel requests exactly one wins.
  - The code comes without an account name, so a wrong input belongs to no code and invalidates none.
  - Limits: at most 10 attempts per IP in 15 minutes, at most 600 failed attempts per minute for all together (429; successful ones do not count), at most 20 new codes per account in 15 minutes.
  - Chance of a lucky guess: 10^9 possible codes and at most 1200 failed attempts in the 2 minutes of one code: at most 1.2 · 10^-6 per open code. With k codes open at the same time, k times as much.
  - Password change, reset, deactivation, `sitzungen_beenden` and `sitzungen-beenden` delete open codes. The admin ends the paired session like any other.
- **CSRF:** every write request (POST, PUT, DELETE) needs `Content-Type: application/json` (the profile picture: `application/octet-stream`) and an `Origin` from DARTS_ORIGINS.
  Otherwise it returns 403. `fetch` from the page sends Origin automatically.
- **Further limits:**
  - Body at most 256 KB (413). Invalid JSON, nesting that is too deep and single UTF-16 surrogates (`\ud800`) return 400.
  - Rate limit per account: 300 requests per minute, of which 30 POST /api/spiele (429).
  - Quota: `GAMES_PER_DAY = 200` stored games per account in a rolling 24 h → 429 "Tageslimit für gespeicherte Spiele erreicht." Counted in the DB (`spiele.eingang` = server time, `gesendet_von` = account) via the index `spiele_von_eingang(gesendet_von, eingang)`, created with `IF NOT EXISTS` without a new schema version; admins are exempt; a repeat of the same game (same ID) does not count.
  - DB size: `DB_MAX_BYTES = 1024**3` (1 GiB, (`PRAGMA page_count` - `freelist_count`) * `page_size`: space freed by deleting counts as free although the file does not shrink). From 70 % the service logs `WARNUNG Datenbank zu N % voll`, at most once per hour. Above that, saving a game, storing `PUT /api/einstellungen|profil/…`, uploading a profile picture, an online invitation and registration (`/registrieren`, `/registrieren/bestaetigen`) and every move in an online match (dart, visit, correction) answer 507 "Speicher voll, bitte Admin informieren." Login, sign-out, password, deleting and the admin management keep working. One check function: `App.check_storage`.
  - Account enumeration: `GET /api/konten/{name}` returns data only for your own account, friends, open requests to you and admins. Everything else (a foreign account, only requested by you, an inactive or missing account) answers the same 404 "Nicht gefunden." `POST /api/online/einladen` works only for friends; an unknown, inactive or not-befriended account gets the same 404 "Einladung nur an Freunde möglich." The check comes after the rate limit (`oe:`) and `check_storage`. Admins have no exception. `GET /api/konten` has shown non-admins only their own account since registration.
  - Match flood: `ONLINE_MATCHES_MAX = 3` (`api/online.py`) slots per account. Running matches (as inviter or invitee) and your own, still fresh outgoing invitations (`status='eingeladen'`, `von`=account) count. Incoming invitations do not count, so that friends cannot block an account with invitations; `beendet`, `aufgegeben`, `abgebrochen`, `abgelehnt`, `abgelaufen` and `zurueckgezogen` do not count either. Inviting: inviter full → 429 "Zu viele offene Online-Matches.", invitee full → 409 "Dein Freund hat gerade zu viele offene Matches." Accepting: if the accepting side already has 3 or more slots, 429 as above. The check, including the friendship check, runs in the same `BEGIN IMMEDIATE` transaction as creating and accepting. `OPEN_INVITATIONS_MAX = 5` (own outgoing invitations, 429 "Zu viele offene Einladungen.") stays, but with limit 3 it hardly ever applies any more.
  - Throw quota: `THROWS_PER_DAY = 20000` stored throws per account in a rolling 24 h (storage protection; one game may have up to 6000 throws). If the sum of already counted throws and those of the new game exceeds the limit, 429 comes with the text of the game limit. Counted via `spiele` (same index) and `wuerfe` with `spiele.eingang` (server time), never with `wuerfe.zeit` (from the client); admins are exempt.
  - Byte quota for sent games: 32 MiB per account in a rolling 24 h, 8 MiB in the first 7 days after registration → 429 with the text of the game limit. A game counts with its JSON texts, 200 bytes plus the player name per throw and visit row and 1000 bytes; the check runs in the transaction that stores the game, so a rejected game leaves nothing behind. Admins are exempt. An evening of 60 games with 200 throws each counts as about 3.5 MiB. The app keeps a game it gets a 429 for and tries again later.
    - Online matches count against the same quota: the match (1000 bytes plus settings and visits), each of its events (200 bytes plus payload) and the statistics of a finished match. An account is charged its own events and those of the server, not the opponent's. The quota is checked when a match is offered (inviter) and accepted (both), never at a move, so a running match goes on.
    - All accounts younger than 7 days together: 512 MiB in a rolling 24 h, for sent and online games. Older accounts are not affected. From 70 % the service logs `WARNUNG Tagesvolumen neuer Konten zu N % verbraucht`, at most once per hour. If the invited side is within its own limit but the inviter is not, accepting says that the opponent has reached the daily limit (without a number).
    - Deliberate limit of the shared quota: the sum over all new accounts is read from the database at most once per 60 s, by one request at a time and never inside a write transaction; in between, every accepted game and event of a new account is added in memory. So the quota can be exceeded by at most about one game per concurrent request, and what is deleted counts for up to 60 s longer. After a restart the first request reads the sum again.
    - One online match: at 32 MiB every further move is refused (429 "Dieses Match ist zu groß geworden …"; endless corrections or live darts). The longest match the visit limit allows counts below half of this. While the 512 MiB of the new accounts are used up, a match with a new account stops at 1 MiB, so that matches opened in advance cannot fill the database. Giving up stays possible.
  - Profile picture: `GET /api/bild/{konto}` returns the picture only to the account itself, admins, friends and senders of a request to you (same logic as `GET /api/konten/{name}`, helper `profil.relation`). Otherwise 404 "Kein Bild." as for a missing picture. In `GET /api/freunde`, `ausgang` contains only `{name, bild: null, seit}` until the request is accepted: no picture, no display name, no nickname (otherwise a request to a guessed name would reveal the data).
  - Known limits:
    - Visit rows count toward the byte quota only, not toward the throw quota.
    - `ONLINE_MATCHES_MAX` counts in one query across several statuses; with many old matches, separate counts would be faster.
    - An online invitation can still be accepted after unfriending, as long as it is fresh (10 minutes).
    - `GET /api/bild/{konto}` needs one more query for strangers (timing difference); after unfriending, the browser may still have the picture in its cache.
    - The login counters trust `X-Real-IP` from loopback. nginx must set it to `$remote_addr` and must not cache `/api/bild/` with `proxy_cache` (server side).
  - Only parameterised SQL statements, strict checking of all fields, no stack traces to the outside.
  - No password and no token in the log (of a broken request line only the status code is logged). Accounts appear only as the daily HMAC hash (`log-hash <name>`), also in request paths that carry a name. Visitor addresses do not appear: where a line needs the source (pairing, guest code, friend invitation), it carries the daily hash of the network (`gruppe=`). Defence does not need the address in this log: the counters are in memory, and the table `fehlversuche` keeps the address with a failed login (see above); the web server keeps its own access log.
  - Reserved names (`admin`, `administrator`, `administration`, `support`, `opendarts`, `root`, `system`, `moderator`, `moderation`, `superadmin`, `sysadmin`) are refused at registration and, for every value that changes, in the profile (`anzeigename`, `spitzname`, `voller_name`), also written with 0/o, 1/l/i, 3/e, 4/a, 5/s, 7/t, `@` `$` `!` `|`, "rn" for "m" or letters of the same shape. `opendarts` is refused anywhere in the joined name; `support` within one part of the name (parts are separated by spaces) or when the joined name is exactly `support`, so two parts that only form the word together are a name ("Supporter" is allowed); `admin` as a whole word, also followed by digits, "s" or "team"; `administrator`, `administration`, `system`, `moderator`, `moderation`, `superadmin` and `sysadmin` as whole words; `root` only when it is the whole name (in the same forms), so "Joe Root" is a name. A display name derived from an already stored nickname or full name is no change. Names saved earlier stay until someone changes them.

## Responses

- Always JSON (`application/json; charset=utf-8`) with `Cache-Control: no-store`.
- Errors look like this: `{"fehler": "Text für Menschen"}` with status 400, 401, 403, 404, 405, 409, 411, 413, 415, 429, 500, 503 or 507.
- Times are Unix milliseconds.
- `von` and `bis` in queries: milliseconds or `JJJJ-MM-TT`. `bis` as a date includes the whole day.
- `startwert` in queries: 3 or 4 digits (400 otherwise). It selects the X01 games with this start score, read from the stored mode (`501 DOUBLE-OUT`); other games are excluded.

## Language (German and English, api/texte_en.py)

- The header `X-Sprache: en` makes the value under `fehler` in error responses (status 400 and up) English. Everything else (no header, `de`, any other value) stays German. The value is never echoed or logged. No other field changes. Errors before `handle_request()` (`send_error` for broken requests) stay German.
- `api/texte_en.py`: `FEHLER` = `{German text: English text}`; for f-strings the key has `{}` per value and the English text has `{0}`, `{1}` … Without an entry the text stays German. `test_sprache.py` checks with `ast` that every error text in the code has an entry and that no entry is left without a text: **a new error text in the code means a new entry there.**
- `konten.sprache` (`'de'`, `'en'` or NULL = never chosen, CHECK; mails are German for NULL) comes through `profil.py` `SCHEMA_4` (`schema_profil` 4; `GET /api/gesund` reports the main schema). At registration, `en` is stored if `X-Sprache` is `en` (kept in the code record until confirmation), otherwise NULL. It is changed with `PUT /api/ich/sprache`. `GET /api/ich` returns `sprache`.
- Mails (`mail_content(purpose, display_name, code, base_url, language)`): registration in the language of the request; "forgot password" and the notice "address already has an account" in the language of the account. Changing the language when sending again does not give a new code (the waiting time stays).

## Endpoints

### Open

| Method | Path | Body | Response |
|---|---|---|---|
| GET | /api/gesund | – | `{ok:true, schema}` (read only) |
| GET | /api/sitzung | – | 204 without body for a valid session, otherwise 401. Internal only, for the auth_request; nginx answers 404 from outside. The client uses /api/ich. |
| POST | /api/login | `{name, passwort, bleiben?}` (`bleiben: true` = permanent session) | 200 `{konto, anzeigename, rolle}` + cookie and known-device cookie · 401 wrong · 429 locked or overloaded |
| GET | /api/einladung?token=… | – | 200 `{konto, anzeigename}` or 404 if invalid, used or expired |
| POST | /api/einladung | `{token, passwort}` | 200 `{konto, anzeigename, rolle}` + cookie and known-device cookie (password set, signed in right away) |
| POST | /api/koppeln | `{code}` (9 digits, spaces ignored) | 200 `{konto, anzeigename, rolle: 'spieler'}` + permanent cookie · 400 format · 401 wrong, expired, used · 429 limit |
| GET | /api/captcha | – | 200 `{algorithmus:'SHA-256', salz, challenge, max, signatur, expires, ausgestellt, warten}` (see Captcha) · 429 |
| POST | /api/registrieren | `{name, mail, captcha, zusatzinfo?}` (a `passwort` sent by a cached page is ignored: not checked, not stored) | 200 `{ok:true}`, always the same (also if the mail is taken, in which case only a notice is sent, and at the address limit, in which case no mail is sent) · 409 name taken · 400 input or captcha invalid · 429 (IP limit) · 503 |
| POST | /api/registrieren/bestaetigen | `{mail, code, passwort, name?}` | 200 `{konto, anzeigename, rolle:'spieler'}` + cookie and known-device cookie · 400 password not 8 to 200 characters (uses no attempt), or code or name wrong, expired · 409 name taken in the meantime · 429 |
| POST | /api/passwort-vergessen | `{kennung, captcha}` (user name or mail) | 200 `{ok:true}`, always the same (also without an account, also at the address limit) · 400 · 429 (IP limit) · 503 |
| POST | /api/passwort-neu | `{mail, code, passwort}` | 200 `{ok:true, konto}`; sets the password and ends all sessions of the account; known-device cookie, no session · 400 · 429 |

### Registration, forgot password, captcha

- Account name from the displayed name by the rule that also applies when signing in. Lower case, spaces become dots, umlauts and accents become plain letters (`ö` → `oe`, `é` → `e`). It must satisfy `NAME_RE`, at least two words. New accounts have the role `spieler`, never `admin`.
- Mail code: 6 digits, valid 15 minutes, single use, at most 5 wrong entries per network (IPv4 /24, IPv6 /48; in memory, per address and purpose; after that 429 "Zu viele falsche Codes. Bitte in 15 Minuten erneut versuchen." with `Retry-After`, the same with or without a code for the address; a wrong input writes to the database either way) and 20 altogether (they count across re-issues), so the chance to guess a code is at most 20 in 1,000,000 (5 in 1,000,000 per network), stored in the DB only as an HMAC hash. A new code replaces the old one.
  - Known limit: the five entries belong to the network, not to the person. A neighbour in the same network (IPv4 /24, IPv6 /48) who enters five wrong codes for an address blocks the reset from that network for 15 minutes; from another network it works.
  - Re-issue after 60 seconds at the earliest. If the name or display name changes (a typo corrected), a new code and mail follow at once. The mail limit per address still applies.
    The first step takes no password and computes no scrypt, for free and taken addresses alike. The code record holds name, display name and language, never a password or a hash. The comparison "data changed" counts name and display name only (for a reset: the account); with unchanged data a request within the 60 seconds only updates the record (the language).
    At the mail limit the request writes the dummy and leaves an open code as it is. Every branch writes exactly once, so that the response time stays the same.
  - The password comes with the confirmation, as with `passwort-neu`: first its length (400, no attempt used), then the code, then the scrypt (semaphore variant without login) inside the open transaction. A wrong code or name costs no scrypt; if hashing fails (429 busy), the code stays valid. An account is created only with the code from the owner's mail and the password of that request, so nobody can plant an account with their own password (pre-hijacking). A code stored with a password hash (still open during an update) works the same way; the stored hash is never used.
  - `name` is optional. If it is sent, the server compares it with the stored data before it uses up the code: a wrong or invalid name (`null` too) counts as a failed attempt like a wrong code, with the same response. Without the field the stored name applies, because after a real reload the page no longer knows it. The check protects while the page does know it: someone else can request a code for the same address under another name.
  - The page keeps name and password in memory only until confirmation (never localStorage or sessionStorage).
  - The service deletes expired codes on every issue.
  - Accepted on purpose: someone who knows the address of a running registration can request again under another name. That replaces the code (disruption), never takes over the account. A confirmation that sends the name then fails; one without `name` creates the account under the other name, with the owner's password.
  - After `passwort-neu` and after `PUT /api/ich/passwort`, all open invitations of the account are invalid.
- Captcha (ALTCHA principle, without an outside service): `salz` is 24 random hex digits, `expires` (Unix seconds) is a field of its own, `challenge = sha256("<salz>|<zahl>")` as hex with `0 <= zahl <= max`. `signatur = HMAC-SHA256(key, 'v2|salz|expires|ausgestellt|challenge|ip')`, so it is bound to the issue time (ms) and the IP. The client searches for `zahl` and sends `captcha: {…, ausgestellt, zahl}` along. The server checks signature, expiry and single use.
- Limits (constants at the top of `darts_api.py`, counted with `EvictingCounter`): captchas 60 per IP and hour · registrations 20 per IP and hour (many players behind one NAT address) · "forgot password" 10 per IP and hour · code entries (counter `cp:`, own table) 20 per IP in 15 minutes · validity 20 minutes.
- Spam protection:
  - Group budget: `ip_group()` combines IPv4 into /24 and IPv6 into /48 (tables `limits_group` for captchas and `limits_group_mail` for mails, 50000 keys each). Mails per group and hour: registration `MAIL_GRUPPE_REGISTRIERUNG_MAX` 15, password reset `MAIL_GRUPPE_RESET_MAX` 6, otherwise 429 (the same for known and unknown addresses). So one source cannot empty the global budget (`mail:global:*`) alone.
  - Reset is never limited globally: the network budget `mg:reset` (6/h, counts every input) and per input and network `m:reset:<network>:<identifier>` (3/h) apply per IP group. For existing accounts, `mk:<account>:<network>` (`MAIL_JE_ADRESSE_MAX` 3/h) and the account cap `mkc:<account>` (`MAIL_JE_KONTO_RESET_MAX` 10/h, across all networks) count; if one is full, no mail goes out silently, and the response stays the same. Globally, only the SMTP cap `MAIL_GLOBAL_RESET_MAX` (150/h, normal need under 20) applies: it counts when a mail is due, never for unknown identifiers. When it is reached, the service logs `WARNUNG reset-deckel erreicht` once per hour (without an address) and answers 503 the same for all identifiers. Registration has the same SMTP cap (150/h). The reserved third applies to both.
  - The group counters `capg:` and `mg:` are in two separate tables (`limits_group`, `limits_group_mail`, 50000 keys each). On overflow the oldest key is dropped (LRU, `EvictingCounter`); a flood never locks everybody.
  - Captcha difficulty: `CAPTCHA_MAX` 120000 (measured with Chromium 151, CPU throttled 4 times: about 1.4 s on average). For every 10 captcha requests from the IP group in the last hour, `max` doubles (up to `CAPTCHA_STUFEN_MAX` 2, so 4 times); `CAPTCHA_GRUPPE_MAX` 300 requests per group and hour, otherwise 429.
  - Client (`assets/konto.js`): `registrieren` and `passwortVergessen` use a prepared captcha (once, at most 10 minutes). If the server answers 400 "Captcha ungültig oder abgelaufen", the client quietly fetches a new one once and sends again; a second error reaches the page.
  - Honeypot `zusatzinfo` (in `login.html` for registration and forgot password; deliberately not a name like homepage, url or website, which password managers fill; fields with `data-lpignore`, `data-1p-ignore`, `data-bwignore`) and minimum time `CAPTCHA_MIN_MS` 3000 ms between fetch and submit: hits are logged with the reason and a daily hash of the network (`bot-verdacht grund=… gruppe=<hash>`, `log_hash`: the salt changes daily and lives only in memory; never the network or address) and answer 200 `{ok:true}` like a success, but send no mail and only book the group budget. Write access stays the same (no branch computes a scrypt); the name check (409) is skipped. `login.html` fetches and solves the captcha as soon as registration and "forgot password" are shown (`Konto.captchaVorbereiten`, usable once, at most 10 minutes old), so that the minimum time does not make real users wait. The pages load `assets/konto.js` with a version number: the app does not version assets otherwise, and an old client without `ausgestellt` would get 400; raise the number with every change to the captcha contract.
  - Display name: in addition `profil.name_text()` (bidi, zero-width and format characters) and the reserved names (see the list and the rules above, case does not matter), 400. Applies to self-registration only, not to admin paths.
  - Mails: 3 per address (for a reset: per account), network and purpose (registration, reset) and hour. If the limit is reached, the service answers quietly with the same 200 response, but without a mail (no 429, no oracle). The counters are separate per purpose, so three registrations do not lock "forgot password".
  - SMTP cap per purpose and hour (`mail:global:registrierung`, `mail:global:reset`, 150 each, `MAIL_GLOBAL_*_MAX`): counts only when a mail is due and is checked before any branching into known or unknown address. From `MAIL_WARN_SCHWELLE` (100) mails sent per hour, the service logs `WARNUNG <zweck>-menge hoch` once per hour (without an address; locks nothing). When reached: warning log once per hour (`WARNUNG <zweck>-deckel erreicht`, without an address) and 503 for all. In addition, for registration mails per recipient domain and hour, `MAIL_JE_DOMAIN_NETZ_MAX` (10 per (domain, network), counter `mdn:`) and `MAIL_JE_DOMAIN_MAX` (60 across all networks, counter `md:`) apply; `mdn:` is in the evicting table `limits_input`, `md:` in `limits_input_total` (see Tables). Exempt are domains with at least one account (query via the index `konten_maildomain` on the domain part of `konten.mail`, no table scan) and 33 large free-mail providers (and the domains from `DARTS_MAIL_DOMAINS_FREI`) (`FREE_MAIL_PROVIDERS`, for example gmail.com, gmx.de, web.de, outlook.de, proton.me): only the global cap applies there. Reset mails go to accounts only, so always to known domains. When reached, no mail goes out quietly and the response stays the same; the service logs `WARNUNG Mail-Grenze erreicht zweck=… domain=…` once per domain, purpose and hour (never the address). The domain itself can be personal data (a family domain); the line therefore appears only in the service log with its retention, nowhere else. Gmail dot variants and `googlemail.com` count like the main address (in the counter only, `mail_count_key`; the address is stored and sent unchanged). It is not spam protection: the budget per network (15 registrations, 6 resets per hour) slows a single network, but ten networks reach 150 registration mails. Therefore the last third of each SMTP cap (50 of 150) is reserved for networks with at most 3 requests in the hour including the current one; other networks get 503 from 100 mails on (log `WARNUNG <zweck>-reserve erreicht`). This only makes filling the cap more expensive: many networks with 3 requests each still fill it.
  - Account cap reached (`mkc:<account>`, 10/h across all networks): warning log once per hour and account (`WARNUNG konto-deckel erreicht konto=<hash>`, only a stable HMAC hash of the account ID (server key, day), never name or address; the admin resolves it with `python3 -I darts_api.py log-hash <name> [--tag JJJJ-MM-TT]`, the hash is valid per UTC day; the network in the bot log stays a daily hash with a salt in memory only); further reset mails are dropped quietly. There is deliberately no admin reset.
  - Registration: the address counter applies per (address, network) `m:registrierung:<network>:<address>` (3/h, table `limits_input`). In addition, a higher cap per address across all networks `ma:registrierung:<address>` (`MAIL_JE_ADRESSE_GESAMT_MAX` 10/h, counts when a mail is due). So a stranger from another network does not lock out the owner's mails; here too the lock is quiet only (200, no mail).
  - Tables: the counters per input (`m:`), per (account, network) (`mk:`) and per (domain, network) (`mdn:`) are in `limits_input` (evicting, LRU). The limits across all networks (`ma:`, `md:`, `mdw:`) are separate in `limits_input_total` (`Counter`, never evicting): a flood of new networks does not reset them. `ma:` and `md:` count only when a mail is due, that is after all other limits have passed (before that only a check with `full()`, together with `mail:global:`); they also count when no new code goes out because the last one is under 60 seconds old or blocked: at most as many new keys per hour arise as the SMTP cap allows mails, and attempts without a mail do not burn out a foreign address or domain. If the table (50000) is still full after expired entries are removed, it rejects new keys (fail closed): the mail is dropped quietly, the response stays the same. This logs `WARNUNG Mail-Grenzen über alle Netze voll` once per hour (without an address, key `warn:gesamt-voll` in `limits_mail`). `reg:` and `pv:` (per IP) are in `limits_ip_mail` (evicting). `limits_mail` holds only `mkc:`, the SMTP caps and the warning marks; an input flood can never evict them.
  - In-memory counters are separate by class (login with IP, counters per account, known-device cookies, failed attempts, mail, code entries, captcha), each with its own limit of 50000 keys. The counters per account (`limits_account`: requests, games, uploads, friends, online play and more) are filled by signed-in requests only, so no flood of addresses can push them out. Everything a stranger can fill with new networks (`cap:`, `cp:`, `reg:`, `pv:` in `limits_captcha`, `limits_code`, `limits_ip_mail`, plus `m:`, `mk:`, `mdn:` in `limits_input`) is in evicting tables: on overflow the oldest key is dropped, and new visitors are never turned away (tested with 50001 new /64 networks). Only `limits_input_total` (`ma:`, `md:`, `mdw:`), `limits_mail` (`mkc:`, SMTP cap, warning marks) and the small global tables stay non-evicting; foreign keys do not reach them. An overflow never touches the login. The failed-attempt counters (`kf:`) evict the least recently used name on overflow, so a flood of other names does not switch off the limit per account; the persistent lock per account and IP applies as well.
  - Counter flood: the login table (`EvictingCounter`: ip:, ei:, pw: and the other counters per address; `ei:` is the check of an invitation link, separate from the sign-in counter `ip:`) evicts the least recently used key on overflow instead of turning new ones away. A flood of foreign IPs no longer locks the login for everyone; memory stays bounded. Password guessing is still slowed by the DB table `fehlversuche` (per account and IP) and `kf:`. Only `limits_mail`, `limits_input_total` and `limits_global` turn new keys away on overflow, so that global budgets (`mail:global:`) are never evicted.
- Mail addresses: ASCII only, no `%` in the local part. IPv4-mapped IPv6 (`::ffff:a.b.c.d`) counts like the IPv4 address. All addresses count without "+tag", Gmail addresses also without dots, `googlemail.com` like `gmail.com` (for the counter only, the address stays unchanged).
- No account lookup: "forgot password" and "register with a taken mail" answer the same. Only a taken name is reported openly (409).
- Mails go out in the background (text and HTML, logo by absolute URL from `DARTS_BASIS_URL`).

### With session

| Method | Path | Body | Response |
|---|---|---|---|
| POST | /api/logout | `{}` | 200 `{ok:true}`, cookie deleted |
| GET | /api/ich | – | `{konto, anzeigename, rolle, admin, geraet, voller_name, spitzname, bild, sprache}` |
| POST | /api/ich/koppelcode | `{}` | 200 `{code, laeuft_ab, gueltig_s}`; the code appears only in this response · 429 for too many new codes |
| GET | /api/ich/geraete | – | `{geraete:[{id, geraet, erstellt, zuletzt, aktuell}]}`: the paired devices of your own account; `id` is a hash prefix, `aktuell` marks the device of this session |
| POST | /api/ich/geraete/abmelden | `{id}` | 200 `{ok:true}`, the session of this device is ended · 400 ID invalid · 403 from a paired device · 404 no own device with this ID |
| POST | /api/ich/name | `{name, passwort}` | 200 `{konto, bisher}` + new cookie and known-device cookie: the own account name changes (see Changing the username) · 400 name not allowed (same rule as the registration) or unchanged · 403 password wrong, admin account, or not a signed-in session (paired device) · 409 name taken, or an online match is running or offered · 429 one change per 30 days (`Retry-After`), too many attempts or locked (same password lock as sign-in) |
| PUT | /api/ich/passwort | `{alt, neu}` | 200 `{ok:true}` + new cookie and known-device cookie · 403 if alt is wrong · 429 locked or overloaded |
| POST | /api/ich/loeschen | `{name, passwort}` | 200 `{ok:true, loeschen_ab}` (ms) + cookie deleted: the account is inactive at once and is purged after 7 days · 400 body incomplete or `name` is not the own name · 403 password wrong, or not a signed-in session (paired device) · 409 last active admin, or already marked · 429 too many attempts or locked (5 per account and hour, same password lock as sign-in). See Account deletion |
| PUT | /api/ich/sprache | `{sprache:'de'\|'en'}` | 200 `{sprache}`: sets the language of your own account (mails, `GET /api/ich` reports it) · 400 for any other value · 401 without a session · 403 without Origin/JSON. The account always comes from the session, never from the body |
| GET | /api/konten | – | `{konten:[{name, anzeigename, frueher?}]}` (`frueher`: former account names, so a device can move what it stored under them; a host sees only those given up during the approval): admins see all active accounts, everybody else their own plus guests with an active permission (see Co-players with an account) |
| GET/PUT | /api/einstellungen/{spiel} | object, max. 16 KB | `{daten, geaendert}`; without an entry `daten:null` |
| GET/PUT | /api/profil/{spiel} | object, max. 16 KB | `{daten, geaendert}` |
| POST | /api/spiele | see below | 201 `{id, neu:true}` or 200 `{id, neu:false}` if the id already exists |
| GET | /api/spiele?spiel=&startwert=&von=&bis=&konto=&limit=&offset= | – | `{spiele:[summary]}` (limit default 100, max 500): without `konto=` only your own games, for admins too |
| GET | /api/spiele/{id} | – | full game with throws and visits |
| DELETE | /api/spiele/{id}/teilnahme | `{}` | 204 without body: removes a game sent by others from your **own** statistics (see Co-players with an account) · 401 · 403 device session, Origin or Content-Type · 404 "Spiel nicht gefunden." (foreign, missing, already removed: same text) · 409 own or online game · 429 limit (10 per account and minute) |
| GET | /api/statistik?spiel=&startwert=&von=&bis=&konto= | – | see below |
| GET | /api/wuerfe?spiel=&startwert=&von=&bis=&konto=&limit= | – | `{wuerfe:[[x,y,n,m],…], anzahl, gekuerzt}` (default 20000, max 100000, newest first) |

`fuer_konto` (`POST /api/spiele`, `PUT` and `DELETE /api/ich/trainingsdaten`) names the account the browser acts for; a former name of the account counts.
If another account is signed in meanwhile (shared device, second tab), the answer is 412, it names no account and nothing is stored or deleted.
A game or a deletion without the field works as before. The field itself is never stored.
The app remembers that account when a game begins (`assets/spielstand.js`), over a reload too. A game waits on the device
until this account is signed in again; the limit of waiting games counts per account.

PUT /api/profil merges the fields flat into the existing profile. Exceptions:
- `high` and `cp` only go up, unless the body contains `reset:true`.
- A field with the value `null` is deleted.

### Online matches (`api/online.py`)
All need a session. `{id}` is the 32-digit hex id of the match; the server scores every visit itself.

| Method | Path | Purpose |
|---|---|---|
| POST | /api/online/einladen | invite a friend (`an`, `einstellungen`, `regel`) |
| GET | /api/online/offen | open invitations and running matches |
| GET | /api/online/{id} | state of the match |
| GET | /api/online/{id}/ereignisse?seit=&warte= | events after number `seit`, long poll of at most 25 s |
| POST | /api/online/{id}/annehmen, /ablehnen, /aufgeben | accept, decline or withdraw, resign (this also ends an open invitation; the other player then counts as the winner) |
| POST | /api/online/{id}/dart, /aufnahme, /korrektur | live dart, complete visit, correct your own last visit |

### Co-players with an account (`api/gast.py`)

The host (account at the board device, login or device session) creates a 9-digit code that appears as a QR code. The guest accepts it
in their own sign-in. This gives a permission for 12 hours: the host may save games with the guest's account
(`POST /api/spiele`) and sees the guest in `GET /api/konten`. Without an active permission, the server saves foreign accounts as names only, as before.
Tables `gastcodes` (at most one code per host, stored only as an HMAC hash) and `gastfreigaben`; pepper `gast_pfeffer` in `meta`.
Both are created at start with `CREATE TABLE IF NOT EXISTS` (no schema jump). Times in the DB are milliseconds, `bis` in the JSON too.

| Method | Path | Body | Response |
|---|---|---|---|
| POST | /api/gast/code | `{}` | 200 `{code, gueltig_s:180}`; replaces the old code. The code appears only in this response · 429 too many new codes (20 per 15 minutes) |
| GET | /api/gast/code | – | 200 `{gast:null, gueltig_s}` while open · 200 `{gast:{name, anzeigename}, gueltig_s:0}` after acceptance (readable for 10 minutes) · 404 otherwise |
| POST | /api/gast/annehmen | `{code}` (9 digits, spaces and hyphens ignored) | 200 `{gastgeber:{name, anzeigename}, bis}` · 400 format or own code · 401 wrong, expired, already used (one text) · 403 device session · 429 limit (10 per IP and 15 minutes, global failure budget 600 per minute) |
| GET | /api/gast/freigaben | – | `{freigaben:[{gastgeber, anzeigename, bis}]}`, active ones and those in the grace period (`bis` is then in the past) |
| DELETE | /api/gast/freigaben/{gastgeber} | – | 204, ends the permission at once (even if there was none) |

Signing out deletes the open guest code of the account.

**Grace period (`GUEST_GRACE`, 3 hours):** If the permission runs out in the middle of a game, `POST /api/spiele` still saves the guest account until
`bis + 3 h`, provided the game began before `bis` (`start` in the game). After that, or after ENDING, the account counts as a name only again.
`GET /api/konten` shows only permissions before expiry, so a new game with the guest does not start. `GET /api/gast/freigaben` also shows
permissions in the grace period: the profile lists them under "ANGEMELDET BEI" with end time and BEENDEN (not in a device session), and the guest can
end the grace period at once too. Remaining risk: `start` comes from the client, so a host can also save an invented game during the grace period
(so the window is at most 15 instead of 12 hours; the daily limits still apply).

**Removing a game again:** `DELETE /api/spiele/{id}/teilnahme` takes a game that someone else wrote into your own statistics back out.
It always applies to your own account, also for admins; there is no `konto` parameter and no way for third parties. In one transaction, the
`spiel_konten` rows of the account are dropped, in `wuerfe` and `aufnahmen` `konto` becomes NULL and `spieler_name` "Gast", and in the JSON `spiele.spieler` `konto`
becomes null and `name` "Gast". For the sender, the game stays unchanged with its statistics and daily counters. If no `spiel_konten` row
is left (only for an admin who sent the game without taking part), the server deletes the game completely (CASCADE). Own games
(`gesendet_von` = account) and online games (`gesendet_von` = `online`) cannot be removed (409). If the host sends the same game ID again,
`POST /api/spiele` answers `neu:false`, and the guest stays removed. Exception: if the server deleted the game completely, sending it again
as admin creates it anew (201) – admins may enter any account anyway. Only ending the permission (`DELETE /api/gast/freigaben/…`) prevents new games;
a game that was already sent before the ending still goes through. The server does not clean the free JSON fields `einstellungen`, `ergebnis` and `modus`;
the normal client writes no names there.
The account name `online` is reserved (400 on creation), because `spiele.gesendet_von` uses it to mark the online games scored by the server.

### Admin only (role admin)

Everybody else gets 403.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | /api/verwaltung/zahlen?zeitraum=heute\|7\|30\|alles | – | `{zeitraum, seit, spiele:{anzahl, vorher}, darts:{anzahl, vorher}, online:{anzahl, vorher?, schnitt?}, nutzer:{anzahl, neu}, einheit, verlauf:[{ab, anzahl}], modi:[{spiel, modus, anzahl}]}`, totals only, never a name (`api/key_figures.py`) |
| POST | /api/verwaltung/konten | `{name, anzeigename?, rolle}` | 201 `{konto, einladung}` (link, valid 7 days) · 409 if the name already exists |
| PUT | /api/verwaltung/konten/{name} | `{anzeigename?, rolle?, aktiv?, passwort_zuruecksetzen?, sitzungen_beenden?}` | `{konto, einladung?, sitzungen_beendet?}` |

- `PUT` with `aktiv:true` on a pending account clears `loeschen_ab` (the admin cancels the deletion); after the deadline it answers 409. `aktiv:false` keeps `loeschen_ab`, so the erasure still happens, unless the player signs in before the deadline: that cancels the deletion and with it this lock.
- Account name: `^[a-z0-9][a-z0-9._-]{1,31}$`, display name 1–40 characters, role `admin` or `spieler`.
- The invitation link is valid for 7 days and works only once. It opens the page `/login` of `DARTS_BASIS_URL` and ends with `#einladung=` and the token. The token stands behind the hash sign, because the browser does not send that part: the request for the page leaves no token in the server log.
- The page then calls `GET /api/einladung`, which carries the value in the query (see Access (nginx) for the log format).
  With `passwort_zuruecksetzen:true`, the old password becomes invalid and all sessions end.
- The last active admin cannot take the admin role from themselves or deactivate themselves (409).

### Read and write rights for games

- A game belongs to all accounts that are entered among the players.
- A participating account or an admin may send it, otherwise 403.
- If a player sends the game, a foreign account without a guest approval is stored as a name only. Every remaining account must exist and be active, otherwise 400.
- Everybody may read only games they took part in. Admins may read everything.
- Only admins may set `konto=` in queries to foreign accounts. Everybody else gets 403 for a foreign account; without `konto=`, their own account applies.
- Statistics, throws and heatmap apply per account, the default is your own.

## Sending a game: POST /api/spiele

```json
{
  "id": "6f1c0c2e-6a7b-4d1e-9a51-2a0d2b4c9e11",
  "spiel": "x01",
  "modus": "501 double-out",
  "start": 1763000000000,
  "ende": 1763001800000,
  "einstellungen": { "start": 501, "out": "double", "legs": 3 },
  "spieler": [
    { "name": "Alex", "konto": "alex", "bot": false, "ergebnis": { "sieg": true, "darts": 54, "punkte": 1503 } },
    { "name": "Bot 60+", "konto": null, "bot": true, "stufe": 60, "ergebnis": { "sieg": false } }
  ],
  "wuerfe": [ { "nr": 0, "spieler": 0, "x": 1.2, "y": -97.8, "n": 20, "m": 3, "zeit": 1763000004000, "aufnahme": 0, "rest": 501 } ],
  "aufnahmen": [ { "spieler": 0, "nr": 0, "summe": 100, "darts": 3, "bust": false, "zeit": 1763000009000 } ],
  "ergebnis": { "sieger": 0 }
}
```

Rules:
- **Game:**
  - `id`: 8–64 characters `[A-Za-z0-9-]`. Created by the client (`crypto.randomUUID()`), so that sending again makes no duplicates.
  - `spiel`: one of `121 61 random killer x01 cricket bobs27 doppelrunde leiter170 100darts t20 halveit atc shanghai baseball`.
  - `modus`: up to 60 characters.
  - `start`/`ende`: milliseconds between 2020 and 2100, with `ende ≥ start`.
  - `einstellungen` and `ergebnis` (game level): objects, max. 8 KB each.
- **`spieler`:** 1–8 entries.
  - `name`: 1–40 characters.
  - `konto`: account name or null.
  - `bot`: bool. `stufe`: 0–200 or null.
  - `ergebnis`: object with max. 60 keys, values are a number, bool or short text.
- **`wuerfe`:** max. 6000.
  - `spieler` is the index into `spieler`, `nr` runs on per game.
  - `x`/`y` in mm from the bull (−250 to 250) or null.
  - `n`: 0 = miss, 1–20, 25 = bull. `m`: 0 miss, 1 single, 2 double (bull 50), 3 triple.
  - `zeit`, `aufnahme` (index of the visit) and `rest` are optional, `check` is bool (this dart checked out).
  - `ziel` `{n, m}` (optional): what the dart was thrown at. In checkout games, the first dart of the checkout route if it is a double,
    in Bob's 27 and Doubles round the current double. Bull double is `{n:25, m:2}`.
  - `abstand_mm` (optional, only with `ziel`, 0–500): shortest distance from the hit point to the target field in mm, hit = 0.
- **`aufnahmen`:** max. 2500 entries, optional.
  - `summe` 0–180 is the score of the visit.
  - `darts` 0–3. `bust` bool: busts do not count into the bands.
  - Required for games with visits (x01, 121, 61, random, leiter170, 100darts …), so that the bands are right.

### Per player: `ergebnis`

All fields are optional. The server sums them or takes maxima and computes the figures from them. Unknown fields are stored but not evaluated.

| Field | Meaning | Evaluation |
|---|---|---|
| `sieg` | bool, won | number of wins |
| `platz` | 1 … | – |
| `darts` | darts thrown | sum |
| `punkte` | points counted (X01: points scored including checkout) | sum → average = punkte/darts·3 |
| `first9_punkte`, `first9_darts` | first 9 darts per leg | sum → First 9 = p/d·3 |
| `legs_gewonnen`, `legs_gespielt`, `sets_gewonnen`, `sets_gespielt` | | sum |
| `hoechstes_finish` | | maximum |
| `doppel_darts`, `doppel_treffer` | darts at the double (checkout attempts or double target) and hits | sum → "x VON y DARTS AUFS DOPPEL" |
| `versuche`, `checks`, `darts_checks` | checkout training (121, 61, random, leiter170) | sum → check rate, darts per check |
| `cp`, `high` | best checkpoint, high score | maximum |
| `marks`, `runden` | Cricket | sum → MPR = marks/runden |
| `score` | final score in points games (bobs27, shanghai, halveit, 100darts, t20, baseball, atc) | maximum and average |

## Statistics: GET /api/statistik

```json
{
  "konto": "alex", "spiel": "x01", "von": 1760000000000, "bis": 1763000000000,
  "gesamt": {
    "spiele": 12, "siege": 7, "darts": 640, "wuerfe": 640,
    "doppel": { "treffer": 9, "darts": 31, "text": "9 VON 31 DARTS AUFS DOPPEL" },
    "felder": { "T20": 120, "S20": 200, "D16": 9, "BULL": 3, "25": 7, "MISS": 12 },
    "aufnahmen": { "anzahl": 213, "baender": { "90+": 51, "130+": 15, "170+": 3 }, "hoechste": 180 }
  },
  "je_spiel": {
    "x01": {
      "spiele": 12, "siege": 7,
      "summen": { "darts": 640, "punkte": 9800, "doppel_darts": 31, "doppel_treffer": 9 },
      "maxima": { "hoechstes_finish": 121 },
      "werte": { "average": 45.94, "first9": 52.1, "mpr": null, "checkquote": null, "darts_pro_check": null, "doppelquote": 29.0, "score_schnitt": null },
      "aufnahmen": { "anzahl": 213, "baender": { "90+": 51, "130+": 15, "170+": 3 }, "hoechste": 180 }
    }
  },
  "tage": [ { "tag": "2025-01-15", "spiele": 3, "darts": 160, "average": 47.3 } ]
}
```

- **Visit bands** are not cumulative, exactly three: `90+` = 90–129, `130+` = 130–169, `170+` = 170–180.
  Counted by period and game. Busts do not count.
- **`felder`** comes from the throws of the account: `S1`–`S20`, `D1`–`D20`, `T1`–`T20`, `25`, `BULL`, `MISS`.
- **`tage`** lists the days played in the period, by the server's local time. An average exists only if `punkte` were reported.
- **`werte`:** every value is null if the basis is missing.
- **`doppel_abstand`** (in `gesamt` and per game): average distance to the double from all throws with a double target (`ziel.m = 2`) and `abstand_mm`.
  `{versuche, daneben, daneben_cm, inkl_cm, text}`. `daneben_cm` averages only the missed throws, `inkl_cm` all attempts (hits count as 0).
  `text` is for example "Ø 2,3 CM NEBEN DEM DOPPEL" or empty. Since schema 2 (columns `ziel_n`, `ziel_m`, `abstand_mm` in `wuerfe`).

## Summary in GET /api/spiele

`{id, spiel, modus, start, ende, gesendet_von, spieler:[{name, konto, bot, stufe, sieg}]}`

GET /api/spiele/{id} also returns `eingang`, `einstellungen`, `ergebnis` and `spieler[].ergebnis`, plus:
- `wuerfe`: `[{nr, spieler, x, y, n, m, zeit, aufnahme, rest, check}]`, plus `ziel` and `abstand_mm` if sent
- `aufnahmen`: `[{spieler, nr, summe, darts, bust, zeit}]`

## Client notes (for assets/konto.js)

- `fetch('/api/…', {credentials:'same-origin', headers:{'Content-Type':'application/json'}})`.
- **401:** the session is gone, so go to the login page (`/login?rd=` + current path).
  Before that, put a finished game into a queue in localStorage and send it again after the login. The id stays the same, so there are no duplicates. Each waiting game remembers the account that was signed in when it began; one stored by an earlier version that names exactly one account among its players belongs to that one. With another account signed in it stays on the device until its account is back (412 from the API, see `fuer_konto`).
- **429 and network errors:** send again later.

## Profile and friends (api/profil.py)

Its own module, only hooked into `darts_api.py` (import, `_profil.dispatch(...)` after the session check, migration,
binary responses, CSRF exception for the picture upload). Its own schema number `meta.schema_profil` (independent of `schema`).
Helpers for other modules (for example online matches): `profil.are_friends(db, a, b)`, `profil.friends_of(db, konto)`,
`profil.image_url(db, konto)`, `profil.image_urls(db)`.

### Account fields
- `voller_name` (0–80), `spitzname` (0–32), `anzeigename` (1–40): Unicode NFC, whitespace collapsed,
  no control or format characters (also no bidi overrides such as U+202E, no zero-width characters).
- Display name: if it is not set explicitly, the nickname applies, otherwise the full name, otherwise the previous display name.
- `GET /api/ich` also returns `voller_name`, `spitzname`, `bild`, `sprache`.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | /api/ich/profil | – | `{konto, anzeigename, voller_name, spitzname, bild}` |
| PUT | /api/ich/profil | `{voller_name?, spitzname?, anzeigename?}` | like GET |
| GET | /api/konten/{name} | – | `{name, anzeigename, spitzname, bild, freund: selbst|ja|eingang|angefragt|nein, voller_name?}` (`angefragt` and `nein` only for admins) only for your own account, friends (`ja`), open requests to you (`eingang`) and admins; otherwise (foreign, only requested by you, inactive, missing) always 404 "Nicht gefunden." – `voller_name` only for yourself, friends and admins |

### Profile picture
- `PUT /api/ich/bild` with **`Content-Type: application/octet-stream`** and the raw image bytes (no JSON, no Base64).
  CSRF: Origin is checked as everywhere; octet-stream is not a "simple" content type, so a foreign form cannot send it.
  Response `{bild: "/api/bild/{konto}?v={hash}"}`. At most 20 uploads per hour and account.
- Check: at most 1 MB; format only by the magic bytes (PNG, JPEG, WebP), never SVG/GIF/HTML; dimensions 16–2048 px
  from the header before decoding (`Image.MAX_IMAGE_PIXELS = 2048*2048`).
- **Re-encoded, not just repackaged:** Pillow decodes, rotates by EXIF orientation, crops to a square,
  scales down to at most 512 px and saves as WebP without metadata (EXIF, XMP, ICC, comments, appended data
  as in polyglot files are gone afterwards). The client also re-encodes beforehand via canvas (512 x 512).
- **The server needs python3-pil.** If Pillow is missing, the upload answers 503 (no fallback); the Pillow tests
  are then skipped.
- `GET /api/bild/{konto}?v=hash`: only with a session and only for the account itself, admins, friends and senders of a request (otherwise 404 "Kein Bild."). `Content-Type: image/webp`, `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; sandbox`, `Content-Disposition: inline`, cacheable for 1 year with a matching `v`.
- `DELETE /api/ich/bild` removes your own picture; admin: `DELETE /api/verwaltung/konten/{name}/bild`.
- Command line (same check): `python3 -I darts_api.py profilbild-setzen --name tom.muster --datei profilbild.png` (square, 512 x 512).

### Friends
| Method | Path | Body | Response |
|---|---|---|---|
| GET | /api/freunde | – | `{freunde:[…], eingang:[…], ausgang:[…]}`, each `{name, anzeigename, spitzname, bild, seit}`; `ausgang` only `{name, bild: null, seit}` |
| GET | /api/freunde?alle=1 | – | admin only: `{alle:[{a, b, status, von, zeit}]}` |
| POST | /api/freunde | `{name}` | **always** `202 {ok, hinweis}` (even if the account does not exist or was already requested); a counter-request makes them friends; yourself: 400 |
| POST | /api/freunde/{name}/annehmen | `{}` | list as in GET; 404 without an open request from `{name}` |
| POST | /api/freunde/{name}/ablehnen | `{}` | list as in GET |
| DELETE | /api/freunde/{name} | `{}` | remove a friend or withdraw your own request; list as in GET |

At most 20 friend requests per hour and account. Table `freundschaften(a, b, status offen|ok, von, zeit)` with `a < b`.

#### Inviting a friend (QR code and link)
A signed-in user creates an invitation in the profile (Friends section, button "FREUND EINLADEN"). It appears as a QR code, as a copyable
link and, if the browser knows `navigator.share`, with "TEILEN". The link is `/profil#freund=<token>`: the token is **only in the fragment**,
never in the path or query, and so reaches neither nginx nor a log. `login.html` passes the fragment on like `#c=` for the guest. The profile
reads the token on load and removes it at once with `history.replaceState`. The invited person sees "FREUNDSCHAFT MIT <Name> ANNEHMEN?" and has to
click themselves; only then does the friendship arise (both confirmed). The endpoints need a login session (paired devices: 403).

| Method | Path | Body | Response |
|---|---|---|---|
| POST | /api/freund-einladung | `{}` | 200 `{token, gueltig_s:86400, laeuft_ab}`; the token appears only in this response · 429 too many new invitations (20 per hour and account) |
| POST | /api/freund-einladung/vorschau | `{token}` | 200 `{anzeigename, konto, bereits_befreundet}`, changes nothing · 400 own invitation · 404 invalid or locked · 429 limit |
| POST | /api/freund-einladung/annehmen | `{token}` | 200 `{ok, bereits, freund:{name, anzeigename, spitzname, bild}}`, the token is void afterwards · 400 own invitation · 404 invalid · 429 limit |
| DELETE | /api/freund-einladung | `{}` | 200 `{ok, anzahl}`: all open invitations of your own account withdrawn (count may be 0) · 429 limit (20 per hour and account, own key `fz:<account>`) |

Decisions:
- **Token:** `secrets.token_urlsafe(24)` (32 characters, 192 bit). Only the SHA-256 hash is in the DB (table `freund_einladungen`, since `meta.schema_profil` 3). Valid 24 hours, usable once.
- **At most 5 open invitations per account.** On creation, expired invitations of all accounts are dropped; if the account already has 5, the oldest is dropped. No 429, because the user cannot see the open invitations and would otherwise be blocked.
- **One error message:** unknown, expired, already used, inviter locked or deactivated, broken token and locked request all answer 404 "Einladung ungültig oder abgelaufen." The page shows "EINLADUNG UNGÜLTIG ODER ABGELAUFEN". Only your own invitation is a case of its own (400), because it reveals nothing about third parties.
- **Already friends:** the token is still used up on accepting (`bereits:true`). A presented token does not stay around. The friendship stays unchanged; the preview reports `bereits_befreundet`, the page shows "OK" instead of "ANNEHMEN".
- **Open request between both:** it is confirmed by accepting.
- **Locks (`request_allowed`):** it is locked only if a request would be allowed in **neither** direction (24 h lock after "ablehnen", 50 open requests). So a lock on the inviter does not stop an acceptance that B triggers on purpose with a click. When locked, the token stays.
- **Limits:** keys `fe:<account>` (new invitations, 20 per hour), `fp:<ip>` (preview and accept, 20 per 15 minutes), `fef:*` in `limits_global` (600 failed attempts per minute, correct acceptances use up nothing).
- **Bearer token, revocation:** whoever has the link becomes a friend; the server checks only the token. So `App.revoke_access` (one helper for all security events, calls `gast.revoke` and `profil.revoke_invitations`) also deletes all open friend invitations of the account on password change, password reset (mail code, redeeming an invitation, admin reset, script), deactivation and "end sessions" (admin and script). `POST /api/logout` does it for a login session too; signing out a paired device leaves them in place. In the dialog, the page shows "JEDER MIT DIESEM LINK WIRD DEIN FREUND" and the button "OFFENE EINLADUNGEN ZURÜCKZIEHEN" (`DELETE /api/freund-einladung`, login session only, Origin check as for all write calls).
- **Preview:** it names `anzeigename` **and** `konto`, so that an inviter with the same display name as an acquaintance stands out (dialog: "FREUNDSCHAFT MIT <NAME> (@<KONTO>) ANNEHMEN?"). It checks the same lock as "annehmen" and then answers as for an invalid token (404).
- **Path:** `/api/freund-einladung` instead of `/api/freunde/einladung`, so that an account named "einladung" does not get in the way.
- ABLEHNEN in the dialog only closes the dialog; the token stays valid until it expires and can be accepted later.

## Badges and collections (api/abzeichen.py)
Its own module (stdlib), only hooked into `darts_api.py` (import, `abzeichen.bind(Fehler)`, `abzeichen.dispatch(...)` right after `_profil.dispatch`).
**No schema change, no new table:** everything is computed read-only on request from `spiele`, `spiel_konten`, `wuerfe` and `aufnahmen`, so retroactively for all stored games.

| Method | Path | Response |
|---|---|---|
| GET | /api/abzeichen/{konto} | `{konto, abzeichen:[…], sammlungen:{score, finish}}`; `sammlungen` only for your own account |

- **Visibility:** the account itself, friends (`profil.relation` = `ja`) and admins see badges. Only the account itself sees collections, not even an admin. Open requests (`eingang`), strangers, deactivated and missing accounts all get the same 404 "Nicht gefunden.". Non-GET: 405. Rate limit 30 requests per minute and account: 429. At most 2 computations at the same time across all accounts (`CALCULATIONS_CONCURRENT`), otherwise 429 at once with `Retry-After: 5`: one request reads all throws of the account.
- **Device sessions** (kiosk) see the badges of the account's friends as with `/konten/{name}`. This is intended.
- **Collections** count from **all** game modes: score collection 0–180 (172 possible values; not possible are 163, 166, 169, 172, 173, 175, 176, 178, 179) and finish collection 2–170 (162 possible values; not possible are 159, 162, 163, 165, 166, 168, 169). Score = sum of the throw values of a complete visit (three darts or checkout), a bust counts nowhere. Finish = remaining score before the first dart of the checkout visit.
- **Badges** count **from X01 only** (`spiele.spiel='x01'`, online matches included), in tiers without a metal look (the tier is the number): 180s, ton-plus checkouts, legs won, games won, online wins (only games with `gesendet_von` = `online`, so scored by the server; `modus` comes from the client and does not count for this); yes/no with count: 170 finish, bull finish, Shanghai, 9-darter; double rate (tiers 25/33/40/50 %, only from 30 attempts). The tier table is in one place: `BADGES` in `abzeichen.py`.
- **Throw → visit:** if for each player the sum of `aufnahmen.darts` matches the number of throws, they are assigned in order. Otherwise a heuristic decides (player change, three darts, check, break in the chain of remaining scores). With `inn='double'`, darts before opening count as points; score and bust are only an approximation there.
- **Trust:** the client delivers throws and visits when saving. All badges except online wins are therefore only as reliable as the game saving.
- **9-darter:** leg start after the last check of any player, exactly 9 own darts, sum of throw values 501, start 501, the last dart checks out.
- **Double rate:** attempts are darts thrown at a remaining score of 50 or an even score from 2 to 40, in games with double-out or master-out; `out='single'` does not count.
- Tests: `api/test_abzeichen.py` (temp DB, checks among other things both impossible lists by brute force), UI: `tests/abzeichen.test.mjs`.

## Donating training data (api/trainingsdaten.py)
Its own module (standard library plus Pillow), hooked in like `gast.py` (`App.trainingsdaten`, `Handler.dispatch`). Purpose: collect camera images of the board (up to 3 JPEG) with the throw result, in order to train an own dart detection later. **Only with explicit consent per account**, bound to the text version `TD_VERSION` (2). Version 2 also records that the account ticked the box "at least 16, or my parents agree"; there is no separate column. A consent to an older version counts nowhere (no upload, no export), and the app asks every account once again.
Tables `td_einwilligung` (`konto`, `seit`, `fassung`) and `td_aufnahmen` (labels only: `konto` = uploader, `spieler` = thrower, `spiel`, `wurf_nr`, `bm`, `final` as JSON, `korrigiert`, `quelle`, `aufnahme`, `bytes`), `td_summe` (total size) and `td_loeschungen` (`id`, `zeit` of deleted recordings whose files are not removed yet). The view `td_eigene` holds who owns a recording (thrower or uploader, each once); counting and deleting both use it. **Images are stored as files**, never in SQLite: folder `DARTS_TD_DIR` (default `<folder of the DB>/trainingsdaten`), path `<YYYY-MM-DD (UTC)>/<id>_cam<n>.jpg`, files 0640, day folders at most 0750; the storage folder itself follows the `UMask` of the service. Paths arise only from the date, id and camera number of the server. The process identity needs write permission on the folder.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | /api/ich/trainingsdaten | – | `{an, seit, fassung, anzahl}`; `anzahl` = recordings where the account is thrower or uploader, the same ones `DELETE` removes; an older version counts as `an:false` |
| PUT | /api/ich/trainingsdaten | `{an:true, fassung:2, age_confirmed:true, fuer_konto}` or `{an:false, fuer_konto?}` | 200 as GET · 409 `fassung` ≠ `TD_VERSION` (checked first), or a yes without `fuer_konto` · 400 form, or a yes without `age_confirmed` being exactly `true` · 412 `fuer_konto` is not the account of the session (nothing stored) · 403 device session (login session only) |
| DELETE | /api/ich/trainingsdaten | `{fuer_konto?}` or no body | 200 `{geloescht:n}`: all recordings where the account is thrower **or** uploader, with their files. The consent stays as it is. 412 `fuer_konto` is not the account of the session (nothing deleted). A body that is not valid JSON or not an object gives 400, one that is too large 413, a `Transfer-Encoding` header 411; none of these deletes anything. Login session only |
| POST | /api/trainingsdaten | `{spiel, spieler, wurf_nr, bm, final, korrigiert, quelle, aufnahme, bilder}` | 201 `{id}` · 400 form, not a JPEG, image > 1.5 MB · 403 without consent of the uploader, or `spieler` is neither the own account nor a guest with permission (`gast.approved`) and own consent · 413 body > `TD_MAX_BODY` · 429 daily limit, daily volume or rate limit · 503 too many simultaneous uploads · 507 storage full |

- **When the app uploads:** finished visits wait in the page, because UNDO can reopen them. At most four wait; a fifth releases the oldest, the end of the game or a new game releases all. UNDO, a withdrawn consent, a logout or another account throw all waiting visits and the images of the running visit away, and so does leaving or reloading the page. Released visits are uploaded one after the other; at most six queue behind a slow upload (the oldest is dropped), and every POST is aborted after 30 seconds. A visit is released only after a question that still allows a correction has been answered.
- **Fields:** `spiel` `[a-z0-9]{1,20}`; `wurf_nr` 1–3; `quelle` `"bm"` (external detection) or `"opendarts"` (own detection), optional, missing counts as `"bm"`, any other value 400 (the column is added at start, existing rows count as `"bm"`); `aufnahme` `[a-z0-9]{1,20}`, optional: a random id shared by the throws of one visit; `bm` (the throw as detected, whatever `quelle` says) and `final` (after correction): at most 3 throws each `{n, m, x, y}`, checked with `throw_shape_ok` from `darts_api.py` (the same rule as `wuerfe` in `POST /api/spiele`); `korrigiert` bool or 0/1; `bilder` 1–3 Base64 strings, each a JPEG (start `FF D8 FF`, end `FF D9`), decoded at most `TD_IMAGE_MAX` = 1.5 MB.
- **Limits of the recording:** everything that works without the body is checked **before** the body is read: consent of the uploader (403), rate limit, failure counter `tdf:`, daily quota (429 each), as well as total limit and free disk space (507); the connection ends after the response (HTTP/1.0), so the body (up to 6 MB) is never read. After that: `TD_PER_MINUTE` (30) recordings per account and minute, otherwise 429; at most `TD_CONCURRENT` (3) uploads at the same time in the whole service, otherwise 503 with `Retry-After`; per uploader in a rolling 24 h at most `TD_DAY_MAX` (3000) recordings and `TD_DAY_BYTES` (500 MB) of image bytes, otherwise 429; total at most `TD_SPACE_MAX` (20 GB) and after saving at least `TD_FREE_MIN` (5 GB) free space on the disk of the storage folder, otherwise 507. Daily and space limits apply in the same `BEGIN IMMEDIATE` as the insert.
- **Deleting:** the transaction that removes the rows also lists them in `td_loeschungen` (key `id`, `zeit`; delete button and account deletion). After `COMMIT`, `TrainingData.complete_deletions()` removes the files and then the entries, in batches of `TD_DELETE_BATCH` (500), each under `BEGIN IMMEDIATE`, with `TD_DELETE_PAUSE` (0.11 s) between two batches so that other writers get in. It runs again at service start and with the hourly purge, without an upper limit, so an interrupted deletion is finished. An entry whose id has a row of the same day again only leaves the list; an entry whose files cannot be removed stays; an entry whose id or time gives no path is logged and stays. If the image folder is missing, nothing is removed and every entry stays; a single missing file in an existing folder counts as removed. A failure is only logged, the response stays correct.
- **Cleanup at service start:** `TrainingData.remove_orphans()` removes images that have neither a row with the same id and day nor an entry in `td_loeschungen` (crash between writing and `COMMIT`, or a failed upload whose removal failed). It runs under `BEGIN IMMEDIATE`, only in the service (not in the migration or in command line calls), touches only files named `<YYYY-MM-DD>/<id>_cam<n>.jpg` and follows no symbolic links. With no row at all, or more than `TD_CRASH_ORPHANS_MAX` (3) orphaned recordings, it removes nothing and only logs the number (wrong or restored database): a crash during an upload leaves at most one. So a single orphan in an otherwise empty table is only reported.
- **Body limit per path:** `Handler.body_limit()` returns `TD_MAX_BODY` (6 MB plus 16 KB overhead) only for `POST /api/trainingsdaten`, otherwise `MAX_BODY` (256 KB). All other routes stay as strict as before.
- **Limits:** `TD_DAY_MAX` = 3000 recordings per uploader in a rolling 24 h (429), `TD_SPACE_MAX` = 20 GB sum of `bytes` (507). Every recording is one transaction: row and files arise together; on an error the server cleans the files away. Ids are reused, so before writing the server removes files left under the new id and day, and their entry in `td_loeschungen`; if such a file cannot be removed, the upload fails and the entry stays.
- **Purge of an account:** `App.purge_account` removes recordings and consent with `TrainingData.delete_account_rows` in its transaction and then calls `complete_deletions()`. The command `konten-bereinigen` only lists the images (it may run with another `DARTS_TD_DIR`); the running service removes them with its next hourly purge.
- **Deleting an account:** `TrainingData.delete_account(db, name)` does both steps. `revoke_access` (password, deactivation …) deliberately deletes **no** training data.
- **Export (admin on the server):** `python3 -I darts_api.py trainingsdaten-export <target folder>` writes `labels.jsonl` (per line `id, zeit, spieler, wurf_nr, bm, final, korrigiert, quelle, aufnahme, bilder`; `zeit` only as a day `YYYY-MM-DD` (UTC), `spiel` is missing) and copies the images to `<target folder>/bilder/`. All exported files have the permissions 0640. `spieler` is a running number per thrower (pseudonym) and `aufnahme` a running number per visit (null for old rows); account, uploader and display names and the ids sent by clients are not in it. Only recordings where both the thrower and the uploader have valid consent (current `TD_VERSION`) are exported, and only if both consents are older than the recording: a new consent does not cover recordings made under an earlier text or before a withdrawal. After a withdrawal without deletion, the data stays stored but no longer goes into the export. Labels and images come from users and are not trustworthy: before training, decode the images, check the size and look at samples.
- **Logs:** only `id`, number of images, bytes of a recording, the daily account hash for consent and deletion, and the number of deleted recordings; never image contents or player names of the recording.
- Tests: `api/test_trainingsdaten.py`.

### Images and quota
- **Image pipeline:** for each image the server checks the header (JPEG only, side ≥ `TD_SIDE_MIN` 16, at most `TD_PIXEL_MAX` 1920×1080 pixels; the page requests 1280×720), then `verify()`, reopens and `load()` (decoding finds damaged data) and re-encodes as JPEG quality `TD_JPEG_QUALITY` 92 (barely visible loss, smaller than raw camera data). Only the re-encoded image is stored, without EXIF, XMP, ICC and comment; the orientation stays. Every error gives the same 400 `bilder[i] ist kein JPEG.` without Pillow text; images that are too large give 400 "zu viele Pixel". Without Pillow 503.
- **Decoding slots:** at most `TD_DECODE_PARALLEL` (2) at the same time and at most one per account; whoever waits, waits up to `TD_DECODE_WAIT` (2 s), then 429 with `Retry-After`. Before decoding, `quota_precheck` reads the daily quota without a lock: if it is full, 429 comes at once; likewise 507 if `TD_SPACE_MAX` (sum `td_summe`) or the free disk space (`TD_FREE_MIN`) is already reached (the binding check with the new bytes stays under `BEGIN IMMEDIATE`).
- **Failure counter (`TD_FEHL_MAX`, environment `DARTS_TD_FEHL_MAX`, default 20):** image requests that fail only after decoding with 400 or 413 count per account and hour (`tdf:<account>`; header errors, 429 and successes do not). When the limit is reached, `quota_precheck` answers 429 (`Retry-After` 3600) before anything is decoded.
- **Size after re-encoding:** at most `TD_REENCODED_MAX` (2 MB) per image. If the result is larger, the quality goes down in steps to 80 and 65; if that does not fit either: 413.
- **Quota:** accounts younger than `TD_NEW_DAYS` (7) may upload `TD_DAY_BYTES_NEW` (50 MB) per 24 h, after that `TD_DAY_BYTES` (500 MB).
- **Total usage:** table `td_summe` (one row) is updated on every upload and deletion and recomputed from `SUM(bytes)` at start. The sums per account use the covering index `td_aufnahmen_konto_zeit_bytes`; under `BEGIN IMMEDIATE` there is no `SUM` over all recordings any more.

## Changing the username (`api/rename.py`)

- `POST /api/ich/name` changes the account name (`konten.name`, the sign-in name and the handle in the profile). The display name stays. Everything the account owns moves with it in one write transaction: games, throws, statistics, friends, guest permissions, settings, picture, training recordings and consent, and the account names inside stored JSON.
- Every other session and open pairing code ends, the calling browser gets a new session. Open invitation links stop working, an open password reset code keeps working.
- Table `fruehere_namen(alt, konto, seit)`: former names. It is created at start with `CREATE TABLE IF NOT EXISTS` (no schema jump), so the previous version of the service runs on the same database; that version does not reserve former names.
  - A former name stays reserved while the account exists: registration, invitation by an admin and renaming refuse it for others. The owner may take it back.
  - Exception after a step back to a version without reservations: if another account carries a former name by then, that account owns the reservation once it gives the name up itself.
  - It does not sign anybody in; the answer is the one for an unknown name.
  - `POST /api/spiele` books games that a device saved under a former name on the renamed account. The permission checks run on the current names. A game that names one account twice is refused (400) only after foreign accounts are removed, so the answer does not tell a stranger which names belong together.
  - `GET /api/konten` lists former names (`frueher`) as follows: all of them for the account itself and for admins; for a host only those a guest gave up since the current approval began.
  - A request whose account is renamed or purged after the session check stores nothing under the former name. Creating or changing data of the account, withdrawing the training-data consent and deleting the training data answer 401. A finished game is booked on the renamed account. Other deletions and the language setting have no effect, whatever they answer.
  - A page loaded before a rename may still name the OTHER account by its former name. Ending a guest approval, removing a friend, withdrawing, accepting or declining a request and the admin's deletion of a picture reach the renamed account; status codes and answers stay the same. A name that an account has today is never redirected. Apart from the admin's deletion of a picture, a former name reaches only what began before it was given up (a request or friendship by its time, which accepting a request renews; a guest approval by its latest start). For anything made later, or in the same millisecond, the answer is the one for an unknown name and nothing changes: otherwise a guess would be confirmed. Sending a request or an online invitation to a former name does not reach anybody.
  - Renaming makes earlier known-device cookies of the account invalid, because the account name is part of their signature. They count again if the owner returns to the former name with the same password.
  - Kept until the account is purged (then removed together with it, as is anything still stored under an unused former name).
- Limit: one change per account in 30 days. While an online match is running or offered, the refusal names the match, whatever name was asked for.
- `PUT /api/einstellungen/{spiel}` and `PUT /api/profil/{spiel}` check under the write lock that the account still has its name (else 401): a request whose body arrives after the rename stores nothing.
- A new table that stores account names has to be handled in `api/rename.py`; `api/test_rename.py` fails for a table it does not know.
- A new statement that writes stands after `require_account`, or its function is listed with a reason in `api/test_write_guard.py`; that test fails for any other.

## Account deletion (self-service, 7 days grace)

- `POST /api/ich/loeschen {name, passwort}` needs a real sign-in (not a paired device), the own name (normalised like the sign-in) and the password
  (wrong → 403, never 401, which the page reads as "signed out"). Order: limits, body, name, last admin, password, then one write transaction.
- The account gets `aktiv=0` and `loeschen_ab = now + 7 days`. Sessions, pairing code, guest permissions, friend and normal invitations and mail codes go at once.
  Running online matches end as given up with the opponent as winner (statistics as for a resignation), own invitations are withdrawn, received ones declined.
- States: `aktiv=1` normal · `aktiv=0`, `loeschen_ab` empty: deactivated by an admin, sign-in blocked · `aktiv=0`, `loeschen_ab` in the future: pending.
  The right password at sign-in reactivates it (`POST /api/login` then answers `loeschung_abgebrochen:true`) · `loeschen_ab` reached: sign-in 401, only the purge acts.
  "Forgot password" still needs an active account.
- Purge (`App.purge_due`, thread in the service at start and every `DARTS_LOESCH_PRUEFEN_S`, default 3600 s; CLI `konten-bereinigen`): one transaction per account with
  `BEGIN IMMEDIATE` and the condition checked again, so a reactivation in between wins. Removed: everything that hangs on the account (settings, profile, picture, friends,
  guest data, former usernames, fail counters, mail codes, online matches and events, training recordings and consent). Games shared with other accounts stay for them with this account as "Gast"
  (like `DELETE /api/spiele/{id}/teilnahme`); games without another account are deleted. Training image files are removed after the commit. Log lines carry only the account hash.
