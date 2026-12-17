# Darts-API

Kleiner Dienst für app.opendarts.eu: eigene Konten mit Login, Spiele, Würfe, Statistik, Heatmaps, letzte Einstellungen.
Nur Python-Standardbibliothek (3.12), SQLite im WAL-Modus. Datei: `api/darts_api.py` (Dienst und Kommandozeile in einem).

## Betrieb

Die API ist ein einzelner Dienst ohne weitere Pakete, ein Ziel:

| | |
|---|---|
| Code | /opt/opendarts/api/ |
| DB | /var/lib/opendarts/darts.db |
| Adresse | 127.0.0.1, Port aus `DARTS_API_PORT` |

Start: `python3 /opt/opendarts/api/darts_api.py` (ohne Argument oder mit `dienst`). Der Dienst bindet nur an 127.0.0.1 und legt die DB-Datei selbst an.

Umgebung:
- `DARTS_DB` – Pfad zur SQLite-Datei (Pflicht)
- `DARTS_API_PORT` – Port (Pflicht für den Dienst)
- `DARTS_ORIGINS` – erlaubte Origins für schreibende Requests, kommagetrennt.
  Standard: `https://app.opendarts.eu`
- `DARTS_BASIS_URL` – Basis für Einladungslinks, z. B. `https://app.opendarts.eu`. Standard ist der erste Eintrag aus DARTS_ORIGINS.
- `DARTS_COOKIE_SECURE` – `1` (Standard) setzt das Secure-Flag. Nur für lokale Tests `0`.
- Mailversand (nur für Registrierung und „Passwort vergessen“; Werte nie ins Repo, ins Log oder in eine Antwort):
  - `DARTS_SMTP_HOST` – Server (Pflicht)
  - `DARTS_SMTP_PORT` – Port (Pflicht). 465 = SSL von Anfang an, sonst STARTTLS. Das Zertifikat wird immer geprüft.
  - `DARTS_SMTP_USER` – Benutzer (Pflicht)
  - `DARTS_SMTP_PASS` – Passwort (Pflicht)
  - `DARTS_SMTP_FROM` – Absender, Standard `noreply@opendarts.eu`
  - Fehlt eine Pflichtvariable, antworten die Mail-Endpunkte mit 503 „Mailversand nicht eingerichtet.“ Im Log steht nur der Name der Variable.
- Grenzwerte des Spam-Schutzes (alle optional, ganze Zahl von 1 bis 10000; Ausnahmen: `DARTS_CAPTCHA_MAX` 10000 bis 2000000, `DARTS_CAPTCHA_MIN_MS` 0 bis 8000, `DARTS_CAPTCHA_STUFEN_MAX` 0 bis 6; fehlt der Wert, gilt der Standard im Code; ist er ungültig oder außerhalb der Grenzen, gilt ebenfalls der Standard und der Start loggt `WARNUNG DARTS_<NAME> …` mit dem Namen, nie mit dem Wert; beim Start loggt der Dienst einmal `Grenzwerte: NAME=Wert …` mit den wirksamen Werten). Der Betrieb setzt eigene Werte nur in der Umgebung, nie im Repo; der Schutz beruht auf den Verfahren, nicht auf geheimen Grenzen:
  `DARTS_REGISTRIERUNG_IP_MAX`, `DARTS_VERGESSEN_IP_MAX`, `DARTS_MAIL_JE_ADRESSE_MAX`, `DARTS_MAIL_GLOBAL_REGISTRIERUNG_MAX`, `DARTS_MAIL_GLOBAL_RESET_MAX`, `DARTS_MAIL_WARN_SCHWELLE`, `DARTS_MAIL_JE_DOMAIN_NETZ_MAX`, `DARTS_MAIL_JE_DOMAIN_MAX`, `DARTS_MAIL_JE_ADRESSE_GESAMT_MAX`, `DARTS_MAIL_JE_KONTO_RESET_MAX`, `DARTS_MAIL_GRUPPE_REGISTRIERUNG_MAX`, `DARTS_MAIL_GRUPPE_RESET_MAX`, `DARTS_CAPTCHA_IP_MAX`, `DARTS_CAPTCHA_MAX`, `DARTS_CAPTCHA_STUFE_ABSTAND`, `DARTS_CAPTCHA_STUFEN_MAX`, `DARTS_CAPTCHA_GRUPPE_MAX`, `DARTS_CAPTCHA_MIN_MS`, `DARTS_TD_FEHL_MAX`. `DARTS_MAIL_DOMAINS_FREI` (Text statt Zahl): kommagetrennte Empfänger-Domains, die wie Freemailer gelten (nur der globale Deckel); Großschreibung egal, ungültige Einträge entfallen mit einer Warnung ohne Wert. Nur Domains eintragen, deren Postfächer einem bekannten Betreiber gehören (Verein, Firma). Nie Catch-all- oder Wegwerfdienste: für sie fiele die Domain-Grenze weg. Vorlage ohne Werte: `.env.example` im Wurzelverzeichnis.

Schema-Version steht in der Tabelle `meta` (aktuell 5; Profil-Schema `schema_profil` 4); Migrationen laufen beim Start.
Schema 3: `fehlversuche` zählt je Konto und IP (Primärschlüssel `name, ip`); alte Zähler verfallen.
Schema 4: Tabelle `koppelcodes` (Gerät koppeln) und der zufällige Server-Pfeffer `koppel_pfeffer` in `meta`.
Kein Rollback auf Schema 3: `sitzungen` hat seit Schema 4 sieben Spalten (`art`, `geraet` neu), ein altes `INSERT` mit fünf Werten scheitert. Zurück geht nur mit einem DB-Backup von vor dem Update.
Gerätesitzungen (`art='geraet'`) gelten nie als Admin, melden in `/api/ich` die Rolle `spieler` und dürfen weder Codes erzeugen noch Geräte abmelden (403).
Schema 5: `konten.mail` (klein geschrieben, eindeutig, darf leer sein), Tabelle `mailcodes` (je Zweck und Adresse ein Code, nur als Hash), Tabelle `captcha_benutzt` (einmalige Nutzung) und der Captcha-Schlüssel in `meta` (`captcha_schluessel`, wird beim ersten Start erzeugt, keine ENV). Er signiert Captchas und hasht Mail-Codes (`mailcode_hash`); der Koppel-Pfeffer aus Schema 4 (`koppel_hash`) bleibt davon getrennt.

Kommandozeile (gleiche Umgebung, vor allem `DARTS_DB`):

```
python3 -I darts_api.py konto-anlegen --name alex --rolle admin [--anzeigename Alex]   # gibt den Einladungslink aus
python3 -I darts_api.py passwort-zuruecksetzen --name lenamuster                     # neuer Einladungslink, alle Sitzungen weg
python3 -I darts_api.py konten                                                         # Liste
python3 -I darts_api.py mail-setzen --name alex.muster --mail …                       # Mail-Adresse eines Kontos setzen (nötig für „Passwort vergessen“ bei Einladungskonten)
python3 -I darts_api.py log-hash lenamuster [--tag 2026-12-11]                         # Konto-Hash aus dem Warnlog (WARNUNG konto-deckel …) für einen UTC-Tag berechnen und mit dem Log vergleichen
```

## Zugang (nginx)

- nginx fragt für die Seiten pro Anfrage intern `GET /api/sitzung` (auth_request): 204 heißt weiter, 401 leitet auf `/login?rd=<pfad>` um.
- `/api/` selbst läuft ohne auth_request. Die API prüft die Sitzung selbst.
- Offen ohne Login: `/login`, die Assets der Login-Seite, `POST /api/login`, `POST /api/koppeln`, `GET` und `POST /api/einladung`, `GET /api/gesund`
  und `GET /api/sitzung` selbst. Dazu für Registrierung und „Passwort vergessen“: `GET /api/captcha`, `POST /api/registrieren`,
  `POST /api/registrieren/bestaetigen`, `POST /api/passwort-vergessen`, `POST /api/passwort-neu`.
- Das Logo für die Mails (`/assets/OpenDarts-Logo-512px.png`) muss ohne Login abrufbar sein, sonst zeigen Mail-Programme es nicht.
- `/api/` gibt bei fehlender oder abgelaufener Sitzung immer **401 als JSON**, nie eine Umleitung.
- nginx setzt `X-Real-IP` (für das Login-Limit je IP). Der Dienst traut dem Header nur, wenn die Verbindung von 127.0.0.1 kommt.
- Die Pfade gehen mit `/api/` am Anfang an den Dienst. Ohne Präfix funktioniert es auch.

## Sicherheit

- **Passwörter:** hashlib.scrypt (n=2**17, r=8, p=1, 128 MiB je Rechnung), Salz 16 Byte je Konto, Vergleich mit hmac.compare_digest.
  Mindestens 8, höchstens 200 Zeichen. Ältere Hashes mit schwächeren Parametern werden beim nächsten Login neu gehasht.
  - Höchstens 2 scrypt-Rechnungen gleichzeitig (Semaphor, auch beim Dummy-Hash). Wartet eine Anfrage länger als 2 Sekunden auf einen Platz,
    kommt 429 „Server ausgelastet“ mit `Retry-After: 5`. Das schützt den Speicher der Einheit (MemoryMax).
- **Sitzung:** Token `secrets.token_urlsafe(32)`, in der DB nur der SHA-256.
  - Cookie `darts_sitzung`: HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age 30 Tage.
  - Gleitend: Nach mehr als einer Stunde Pause verlängert ein Request die Sitzung wieder auf 30 Tage und setzt das Cookie neu.
  - Logout löscht die Sitzung. Ein Passwortwechsel löscht alle Sitzungen des Kontos; der Client, der gewechselt hat, bekommt eine neue.
    Deaktivieren und Zurücksetzen durch den Admin löschen ebenfalls alle Sitzungen.
- **Login-Schutz:**
  - Nach 5 Fehlversuchen je Kontoname **und IP** 15 Minuten Sperre (429). Eine fremde IP kann ein Konto so nicht für den Besitzer sperren.
    Das gilt auch für unbekannte Namen, damit nichts verrät, ob ein Konto existiert. IPv6 zählt je /64-Präfix.
  - Weiche Grenze je Konto über alle IPs: 50 Fehlversuche in 15 Minuten (nur im Speicher, geht beim Neustart verloren) → 429.
  - Zusätzlich höchstens 30 Login-Versuche je IP in 15 Minuten.
  - `PUT /api/ich/passwort` nutzt dieselbe Sperre (falsches altes Passwort zählt als Fehlversuch) und höchstens 30 Versuche je IP in 15 Minuten.
  - Bei einem unbekannten Konto dauert die Prüfung genauso lange wie bei einem falschen Passwort (Dummy-scrypt).
- **Gerät koppeln** (Kiosk-PC ohne Passwort): Am angemeldeten Gerät erzeugt `POST /api/ich/koppelcode` einen Code aus 9 Ziffern (`secrets.randbelow`).
  Am Kiosk löst `POST /api/koppeln` ihn ein und legt eine dauerhafte Sitzung an (wie „angemeldet bleiben“, gleiche Rolle wie das Konto).
  - Gespeichert wird nur HMAC-SHA256(Pfeffer, Code). Der Pfeffer steht zufällig erzeugt in `meta`. Vergleich mit `hmac.compare_digest`.
  - Gültig 2 Minuten, einmal verwendbar. Höchstens ein offener Code je Konto: ein neuer Code löscht den alten. Offene Codes sind unter allen Konten eindeutig.
  - Einlösen läuft in `BEGIN IMMEDIATE` mit `UPDATE … WHERE benutzt=0` und `rowcount`, auch bei parallelen Anfragen gewinnt genau einer.
  - Der Code kommt ohne Kontoname. Darum zählt jede falsche Eingabe als Fehlversuch gegen alle offenen Codes; nach 5 ist jeder davon ungültig.
    Folge: Wer rät, kann offene Codes entwerten, aber nie mehr als 5 Rateversuche je Code abgeben. Der Besitzer erzeugt dann einen neuen Code.
  - Limits: höchstens 10 Versuche je IP in 15 Minuten, höchstens 60 Versuche pro Minute für alle zusammen (429), höchstens 20 neue Codes je Konto in 15 Minuten.
  - Trefferchance beim Raten: 10^6 mögliche Codes, höchstens 5 Versuche je Code: 5 / 10^6 = 0,0005 % je offenem Code. Bei k gleichzeitig offenen Codes k mal so viel.
    Allein durch das globale Limit wären es in 2 Minuten höchstens 120 Versuche, also 0,012 %.
  - Passwortwechsel, Zurücksetzen, Deaktivieren, `sitzungen_beenden` und `sitzungen-beenden` löschen offene Codes. Die gekoppelte Sitzung beendet der Admin wie jede andere.
- **CSRF:** Jeder schreibende Request (POST, PUT, DELETE) braucht `Content-Type: application/json` und einen `Origin` aus DARTS_ORIGINS.
  Sonst kommt 403. `fetch` aus der Seite schickt Origin automatisch mit.
- **Weitere Grenzen:**
  - Body höchstens 256 KB (413). Ungültiges JSON, zu tiefe Verschachtelung und einzelne UTF-16-Surrogate (`\ud800`) geben 400.
  - Rate-Limit je Konto: 300 Requests pro Minute, davon 30 POST /api/spiele (429).
  - Behoben (MITTEL, Quote): `SPIELE_PRO_TAG = 200` gespeicherte Spiele je Konto in rollierenden 24 h → 429 „Tageslimit für gespeicherte Spiele erreicht.“ Gezählt in der DB (`spiele.eingang` = Serverzeit, `gesendet_von` = Konto) über den Index `spiele_von_eingang(gesendet_von, eingang)`, angelegt mit `IF NOT EXISTS` ohne neue Schema-Version; Admins ausgenommen; eine Wiederholung desselben Spiels (gleiche ID) zählt nicht.
  - Behoben (MITTEL, DB-Größe): `DB_MAX_BYTES = 1024**3` (1 GiB, `PRAGMA page_count` * `page_size`). Darüber antworten Spiel speichern, Ablage `PUT /api/einstellungen|profil/…`, Profilbild hochladen, Online-Einladung und Registrierung (`/registrieren`, `/registrieren/bestaetigen`) mit 507 „Speicher voll, bitte Admin informieren.“ Login, Abmelden, Passwort, Löschen und die Admin-Verwaltung laufen weiter. Eine Prüffunktion: `App.speicher_pruefen`.
  - Behoben (MITTEL, Kontoaufzählung): `GET /api/konten/{name}` liefert Daten nur für das eigene Konto, Freunde, offene Anfragen an dich und Admins. Alles andere (fremdes Konto, nur von dir angefragt, inaktives, fehlendes Konto) antwortet gleich mit 404 „Nicht gefunden.“ `POST /api/online/einladen` geht nur an Freunde; unbekanntes, inaktives und nicht befreundetes Konto bekommen gleich 404 „Einladung nur an Freunde möglich.“ Die Prüfung steht nach Rate-Limit (`oe:`) und `speicher_pruefen`. Admins haben keine Ausnahme. `GET /api/konten` zeigt Nicht-Admins schon seit der Registrierung nur das eigene Konto.
  - Behoben (MITTEL, Match-Flut): `ONLINE_MATCHES_MAX = 3` (`api/online.py`) Plätze je Konto. Es zählen laufende Matches (als Einladender oder Eingeladener) und eigene, noch frische ausgehende Einladungen (`status='eingeladen'`, `von`=Konto). Eingehende Einladungen zählen nicht, damit Freunde ein Konto nicht mit Einladungen blockieren; `beendet`, `aufgegeben`, `abgebrochen`, `abgelehnt`, `abgelaufen`, `zurueckgezogen` zählen ebenfalls nicht. Einladen: Einladender voll → 429 „Zu viele offene Online-Matches.“, Eingeladener voll → 409 „Dein Freund hat gerade zu viele offene Matches.“ Annehmen: sind die Plätze des Annehmenden schon 3 oder mehr, 429 wie oben. Die Prüfung samt Freundschaftsprüfung läuft in derselben `BEGIN IMMEDIATE`-Transaktion wie Anlegen und Annehmen. `OFFENE_EINLADUNGEN = 5` (eigene ausgehende Einladungen, 429 „Zu viele offene Einladungen.“) bleibt, greift aber bei Grenze 3 praktisch nie mehr.
  - Behoben (MITTEL, Quote Würfe): `WUERFE_PRO_TAG = 20000` gespeicherte Würfe je Konto in rollierenden 24 h (Speicherschutz; ein Spiel darf bis 6000 Würfe haben). Überschreitet die Summe aus bereits gezählten Würfen und denen des neuen Spiels die Grenze, kommt 429 mit dem Text des Spiele-Limits. Gezählt über `spiele` (gleicher Index) und `wuerfe` mit `spiele.eingang` (Serverzeit), nie mit `wuerfe.zeit` (vom Client); Admins ausgenommen.
  - Behoben (MITTEL, Profilbild): `GET /api/bild/{konto}` liefert nur dem Konto selbst, Admins, Freunden und Absendern einer Anfrage an dich (gleiche Logik wie `GET /api/konten/{name}`, Hilfe `profil.beziehung`). Sonst 404 „Kein Bild.“ wie bei fehlendem Bild. In `GET /api/freunde` enthält `ausgang` nur `{name, bild: null, seit}`, bis die Anfrage angenommen ist: kein Bild, kein Anzeigename, kein Spitzname (sonst verrät eine Anfrage an einen geratenen Namen die Daten).
  - Bewusst offen:
    - Aufnahmen eines Spiels zählen nicht in das Tageslimit (höchstens 2500 je Spiel, also durch 200 Spiele begrenzt).
    - `ONLINE_MATCHES_MAX` zählt in einer Abfrage über mehrere Status; bei vielen alten Matches wären getrennte Zählungen schneller.
    - Eine Online-Einladung lässt sich nach dem Entfreunden noch annehmen, solange sie frisch ist (10 Minuten).
    - `GET /api/bild/{konto}` braucht für Fremde eine Abfrage mehr (Zeitunterschied); nach dem Entfreunden kann der Browser das Bild noch im Cache haben.
    - Die Login-Zähler trauen `X-Real-IP` von Loopback. nginx muss es auf `$remote_addr` setzen und darf `/api/bild/` nicht mit `proxy_cache` zwischenspeichern (Server-Seite).
  - Bewusst offen:
    - Die Stunden- und Minutenzähler je Konto (`s:`, `st:`, `kc:`, `gc:`, `gp:`, `b:`, `f:`, `fe:`, `fp:`) liegen in derselben verdrängenden Tabelle wie die Login-Zähler. Wer über 50000 `ip:`-Schlüssel erzeugt (viele IPv6-/64-Netze), setzt sie zurück. Die harten Grenzen bleiben: Tageslimits und DB-Grenze, ein Gastcode je Gastgeber, eine offene Anfrage je Paar, `gpf:` in `limits_global`. Fix später: Kontozähler in einen eigenen `Zaehler` ohne Verdrängung.
  - Nur parametrisierte SQL-Statements, strikte Prüfung aller Felder, keine Stacktraces nach außen.
  - Kein Passwort und kein Token im Log.

## Antworten

- Immer JSON (`application/json; charset=utf-8`) mit `Cache-Control: no-store`.
- Fehler sehen so aus: `{"fehler": "Text für Menschen"}` mit Status 400, 401, 403, 404, 405, 409, 411, 413, 429, 500 oder 507.
- Zeiten sind Unix-Millisekunden.
- `von` und `bis` in Abfragen: Millisekunden oder `JJJJ-MM-TT`. `bis` als Datum schließt den ganzen Tag ein.

## Sprache (Deutsch und Englisch, api/texte_en.py)

- Header `X-Sprache: en` macht den Wert unter `fehler` in Fehlerantworten (Status ab 400) englisch. Alles andere (kein Header, `de`, jeder andere Wert) bleibt Deutsch. Der Wert wird nie gespiegelt oder geloggt. Kein anderes Feld ändert sich. Fehler vor `behandle()` (`send_error` bei kaputten Requests) bleiben deutsch.
- `api/texte_en.py`: `FEHLER` = `{deutscher Text: englischer Text}`; bei f-Strings steht im Schlüssel `{}` je Wert, im Englischen `{0}`, `{1}` … Ohne Eintrag bleibt der Text deutsch. `test_sprache.py` prüft per `ast`, dass jeder Fehlertext im Code einen Eintrag hat und kein Eintrag ohne Text bleibt: **neuer Fehlertext im Code heißt neuer Eintrag dort.**
- `konten.sprache` (`'de'` | `'en'`, Standard `'de'`, CHECK) kommt über `profil.py` `SCHEMA_4` (`schema_profil` 4; `GET /api/gesund` meldet weiter Schema 5). Gesetzt bei der Registrierung aus `X-Sprache` (liegt bis zur Bestätigung im Code-Datensatz) und mit `PUT /api/ich/sprache`. `GET /api/ich` liefert `sprache`.
- Mails (`mail_inhalt(zweck, name, code, basis_url, sprache)`): Registrierung in der Sprache der Anfrage; „Passwort vergessen“ und der Hinweis „Adresse hat schon ein Konto“ in der Sprache des Kontos. Ein Wechsel der Sprache beim erneuten Absenden gibt keinen neuen Code (die Wartezeit bleibt).

## Endpunkte

### Offen

| Methode | Pfad | Body | Antwort |
|---|---|---|---|
| GET | /api/gesund | – | `{ok:true, schema}` (liest nur) |
| GET | /api/sitzung | – | 204 ohne Body bei gültiger Sitzung, sonst 401. Nur intern für den auth_request; von außen gibt nginx 404. Der Client nutzt /api/ich. |
| POST | /api/login | `{name, passwort}` | 200 `{konto, anzeigename, rolle}` + Cookie · 401 falsch · 429 gesperrt oder ausgelastet |
| GET | /api/einladung?token=… | – | 200 `{konto, anzeigename}` oder 404, wenn ungültig, benutzt oder abgelaufen |
| POST | /api/einladung | `{token, passwort}` | 200 `{konto, anzeigename, rolle}` + Cookie (Passwort gesetzt, gleich angemeldet) |
| POST | /api/koppeln | `{code}` (9 Ziffern, Leerzeichen egal) | 200 `{konto, anzeigename, rolle}` + dauerhaftes Cookie · 400 Format · 401 falsch, abgelaufen, benutzt · 429 Limit |
| GET | /api/captcha | – | 200 `{algorithmus:'SHA-256', salz, challenge, max, signatur, expires, ausgestellt, warten}` (siehe Captcha) · 429 |
| POST | /api/registrieren | `{name, mail, passwort, captcha, zusatzinfo?}` | 200 `{ok:true}`, immer gleich (auch bei vergebener Mail, dann geht nur ein Hinweis raus, und bei Adress-Limit, dann geht keine Mail raus) · 409 Name vergeben · 400 Eingabe oder Captcha ungültig · 429 (IP-Limit) · 503 |
| POST | /api/registrieren/bestaetigen | `{mail, code, name, passwort}` | 200 `{konto, anzeigename, rolle:'spieler'}` + Cookie · 400 Code, Name oder Passwort falsch, abgelaufen · 409 Name inzwischen vergeben · 429 |
| POST | /api/passwort-vergessen | `{kennung, captcha}` (Benutzername oder Mail) | 200 `{ok:true}`, immer gleich (auch ohne Konto, auch bei Adress-Limit) · 400 · 429 (IP-Limit) · 503 |
| POST | /api/passwort-neu | `{mail, code, passwort}` | 200 `{ok:true, konto}`; setzt das Passwort und beendet alle Sitzungen des Kontos · 400 · 429 |

### Registrierung, Passwort vergessen, Captcha

- Kontoname aus dem angezeigten Namen wie beim Login: `re.sub(r'\s+', '.', name.strip().lower())`, muss `NAME_RE` erfüllen, mindestens zwei Wörter. Neue Konten haben die Rolle `spieler`, nie `admin`.
- Mail-Code: 6 Ziffern, 15 Minuten gültig, einmalig, höchstens 5 Fehleingaben (zählen über Neuausstellungen hinweg), in der DB nur als HMAC-Hash. Ein neuer Code ersetzt den alten.
  - Neuausstellung frühestens nach 60 Sekunden. Ändern sich Name oder Anzeigename (Tippfehler korrigiert), gibt es sofort einen neuen Code samt Mail. Das Mail-Limit je Adresse gilt weiter.
    Das Passwort vergleicht der Server dabei nie (kein scrypt, kein Zeit-Orakel für vergebene Adressen): Bei gleichem Namen ersetzt jede neue Anfrage den gespeicherten Hash, auch innerhalb der 60 Sekunden ohne neuen Code. So gilt bei der Bestätigung immer das zuletzt eingegebene Passwort.
    Das gilt auch am Mail-Limit: Liegt dort ein gültiger, nicht gesperrter Code mit gleichem Namen und Anzeigenamen, ersetzt die Anfrage nur dessen `daten` (ein `UPDATE`), ohne neuen Code, ohne Mail und ohne zusätzliches scrypt. Jeder Zweig schreibt genau einmal (sonst die Attrappe), damit die Antwortzeit gleich bleibt.
  - Die Bestätigung schickt Name und Passwort mit. Der Server vergleicht den Namen vor dem Verbrauch des Codes mit den gespeicherten Daten und prüft danach das Passwort gegen den gespeicherten Hash (scrypt, Semaphor-Variante ohne Login). Wer nur Adresse und Namen kennt, kann so kein Konto mit eigenem Passwort unterschieben (Pre-Hijacking). Ein falscher Name, ein falsches oder fehlendes Passwort zählt wie ein falscher Code als Fehlversuch, die Antwort ist dieselbe. Ein falscher Code kostet kein scrypt.
  - Die Seite hält das Passwort bis zur Bestätigung nur im Speicher (nie localStorage oder sessionStorage).
  - Abgelaufene Codes löscht der Dienst bei jeder Ausstellung.
  - Bewusst hingenommen (NIEDRIG):
    - A: Das scrypt der Bestätigung läuft nur bei richtigem Code und richtigem Namen. Bei falschem Passwort verrät die Antwortzeit daher, dass der Code stimmt. Das nützt nichts: 5 Fehlversuche sperren den Code, und ein Treffer ohne das Passwort schließt keine Registrierung ab.
    - B: Wer Adresse und Namen einer laufenden Registrierung kennt, kann deren Passwort-Hash still ersetzen (gleicher Name, Registrierung mit anderem Passwort). Folge ist höchstens, dass die Bestätigung mit dem ursprünglichen Passwort scheitert (Störung), nie eine Übernahme: Ein Konto entsteht nur mit dem Code aus der Mail des Inhabers und dem Passwort, das in den Daten steht.
  - Nach `passwort-neu` und nach `PUT /api/ich/passwort` sind alle offenen Einladungen des Kontos ungültig.
- Captcha (ALTCHA-Prinzip, ohne Dienst von außen): `salz` enthält `?expires=<Unix-Sekunden>`, `challenge = sha256(salz + zahl)` mit `0 <= zahl <= max`. `signatur = HMAC-SHA256(Schlüssel, 'v2|salz|expires|ausgestellt|challenge|ip')`, also an Ausstellungszeit (ms) und IP gebunden. Der Client sucht `zahl` und schickt `captcha: {…, ausgestellt, zahl}` mit. Der Server prüft Signatur, Ablauf und einmalige Nutzung.
- Grenzen (Konstanten oben in `darts_api.py`, gezählt mit `Zaehler`): Captchas 60 je IP und Stunde · Registrierungen 20 je IP und Stunde (mehrere Spieler hinter einer NAT-Adresse) · „Passwort vergessen“ 10 je IP und Stunde · Code-Eingaben (Zähler `cp:`, eigene Tabelle) 20 je IP in 15 Minuten · Gültigkeit 20 Minuten.
- Spam-Schutz:
  - Gruppenbudget: `ip_gruppe()` fasst IPv4 zu /24, IPv6 zu /48 zusammen (Tabelle `limits_gruppe`, 50000 Schlüssel). Mails je Gruppe und Stunde: Registrierung `MAIL_GRUPPE_REGISTRIERUNG_MAX` 15, Passwort-Reset `MAIL_GRUPPE_RESET_MAX` 6, sonst 429 (für bekannte und unbekannte Adressen gleich). Eine Quelle leert so das globale Budget (`mail:global:*`) nicht allein.
  - Reset ist nie global begrenzt: Das Netz-Budget `mg:reset` (6/h, zählt jede Eingabe) und je Eingabe und Netz `m:reset:<Netz>:<Kennung>` (3/h) gelten je IP-Gruppe. Für bestehende Konten zählen `mk:<Konto>:<Netz>` (`MAIL_JE_ADRESSE_MAX` 3/h) und der Konto-Deckel `mkc:<Konto>` (`MAIL_JE_KONTO_RESET_MAX` 10/h, über alle Netze); ist einer voll, geht still keine Mail raus, die Antwort bleibt gleich. Global gilt nur der SMTP-Deckel `MAIL_GLOBAL_RESET_MAX` (150/h, normaler Bedarf unter 20): Er zählt allein versendete Mails, unbekannte Kennungen nie. Ist er erreicht, loggt der Dienst einmal je Stunde `WARNUNG reset-deckel erreicht` (ohne Adresse) und antwortet für alle Kennungen gleich mit 503. Die Registrierung hat denselben SMTP-Deckel (150/h).
  - Die Gruppenzähler `capg:` und `mg:` liegen in zwei getrennten Tabellen (`limits_gruppe`, `limits_gruppe_mail`, je 50000 Schlüssel). Bei Überlauf fliegt der älteste Schlüssel raus (LRU, `VerdraengenderZaehler`); eine Flut sperrt nie alle.
  - Captcha-Schwierigkeit: `CAPTCHA_MAX` 120000 (gemessen Chromium 151, 4fach gedrosselte CPU: etwa 1,4 s im Mittel). Je 10 Captcha-Abrufe der IP-Gruppe in der letzten Stunde verdoppelt sich `max` (bis `CAPTCHA_STUFEN_MAX` 2, also 4fach); `CAPTCHA_GRUPPE_MAX` 300 Abrufe je Gruppe und Stunde, sonst 429.
  - Client (`assets/konto.js`): `registrieren` und `passwortVergessen` nutzen ein vorbereitetes Captcha (einmal, höchstens 10 Minuten). Antwortet der Server 400 „Captcha ungültig oder abgelaufen“, holt der Client einmal still ein neues und sendet erneut; ein zweiter Fehler erreicht die Seite.
  - Honeypot `zusatzinfo` (in `login.html` für Registrierung und Passwort vergessen; bewusst kein Name wie homepage, url oder website, die Passwortmanager füllen; Felder mit `data-lpignore`, `data-1p-ignore`, `data-bwignore`) und Mindestzeit `CAPTCHA_MIN_MS` 3000 ms zwischen Abruf und Absenden: Treffer werden mit Grund und Tageshash des Netzes geloggt (`bot-verdacht grund=… gruppe=<Hash>`, `log_hash`: Salz wechselt täglich und liegt nur im Speicher; nie Netz oder Adresse) und antworten 200 `{ok:true}` wie Erfolg, schicken aber keine Mail und buchen nur das Gruppenbudget. Rechenzeit (scrypt) und Schreibzugriff bleiben gleich; Namensprüfung (409) entfällt. `login.html` holt und löst das Captcha schon beim Anzeigen von Registrierung und „Passwort vergessen“ (`Konto.captchaVorbereiten`, einmal verwendbar, höchstens 10 Minuten alt), damit die Mindestzeit echte Nutzer nicht warten lässt. Skript-Aufruf `/assets/konto.js?v=3`: die App versioniert Assets sonst nicht, ein alter Client ohne `ausgestellt` würde sonst 400 bekommen; bei jeder Änderung am Captcha-Vertrag die Zahl erhöhen.
  - Anzeigename: zusätzlich `profil.name_text()` (Bidi-, Zero-Width-, Formatzeichen) und `RESERVIERTE_NAMEN` (admin, administrator, support, opendarts, root, system, moderator; als Wort oder zusammengesetzt, Groß/Klein egal), 400. Gilt nur für die Selbstregistrierung, nicht für Admin-Wege.
  - Mails: 3 je Adresse und Zweck (Registrierung, Reset, Code) und Stunde. Ist das Limit erreicht, antwortet der Dienst still mit derselben 200-Antwort, aber ohne Mail (kein 429, kein Orakel). Die Zähler sind je Zweck getrennt, drei Registrierungen sperren also kein „Passwort vergessen“.
  - SMTP-Deckel je Zweck und Stunde (`mail:global:registrierung`, `mail:global:reset`, je 150, `MAIL_GLOBAL_*_MAX`): zählt nur tatsächlich versendete Mails und prüft vor jeder Verzweigung nach bekannter oder unbekannter Adresse. Ab `MAIL_WARN_SCHWELLE` (100) versendeten Mails je Stunde loggt der Dienst einmal je Stunde `WARNUNG <zweck>-menge hoch` (ohne Adresse; sperrt nichts). Erreicht: Warnlog einmal je Stunde (`WARNUNG <zweck>-deckel erreicht`, ohne Adresse) und 503 für alle. Zusätzlich gilt für Registrierungs-Mails je Empfänger-Domain und Stunde `MAIL_JE_DOMAIN_NETZ_MAX` (10 je (Domain, Netz), Zähler `mdn:`) und `MAIL_JE_DOMAIN_MAX` (60 über alle Netze, Zähler `md:`), `mdn:` in der verdrängenden Tabelle `limits_eingabe`, `md:` in `limits_eingabe_gesamt` (siehe Tabellen). Ausgenommen sind Domains mit mindestens einem Konto (Abfrage über den Index `konten_maildomain` auf dem Domain-Teil von `konten.mail`, kein Tabellenscan) und 33 große Freemailer (sowie die Domains aus `DARTS_MAIL_DOMAINS_FREI`) (`FREEMAILER`, z. B. gmail.com, gmx.de, web.de, outlook.de, proton.me): dort gilt nur der globale Deckel. Reset-Mails gehen nur an Konten, also immer an bekannte Domains. Erreicht geht still keine Mail raus, die Antwort bleibt gleich; der Dienst loggt einmal je Domain, Zweck und Stunde `WARNUNG Mail-Grenze erreicht zweck=… domain=…` (nie die Adresse). Die Domain selbst kann personenbezogen sein (Familien-Domain); die Zeile steht deshalb nur im Dienst-Log mit dessen Aufbewahrung, nirgends sonst. Gmail-Punktvarianten und `googlemail.com` zählen wie die Hauptadresse (nur im Zähler, `mail_zaehlschluessel`; gespeichert und versendet wird die Adresse unverändert). Er ist kein Spam-Schutz: den leistet das Budget je Netz (15 Registrierungen, 6 Resets je Stunde), wenige Netze füllen ihn also nicht.
  - Konto-Deckel erreicht (`mkc:<Konto>`, 10/h über alle Netze): Warnlog einmal je Stunde und Konto (`WARNUNG konto-deckel erreicht konto=<Hash>`, nur ein stabiler HMAC-Hash der Konto-ID (Server-Schlüssel, Tag), nie Name oder Adresse; der Admin löst ihn per `python3 -I darts_api.py log-hash <name> [--tag JJJJ-MM-TT]` auf, der Hash gilt je UTC-Tag; das Netz im Bot-Log bleibt ein Tageshash mit Salz nur im Speicher); weitere Reset-Mails entfallen still. Einen Admin-Reset gibt es bewusst nicht.
  - Registrierung: Der Adresszähler gilt je (Adresse, Netz) `m:registrierung:<Netz>:<Adresse>` (3/h, Tabelle `limits_eingabe`). Dazu ein höherer Deckel je Adresse über alle Netze `ma:registrierung:<Adresse>` (`MAIL_JE_ADRESSE_GESAMT_MAX` 10/h, nur versendete Mails). Ein Fremder aus einem anderen Netz sperrt so die Mails des Inhabers nicht; gesperrt ist auch hier nur still (200, keine Mail).
  - Tabellen: Die Zähler je Eingabe (`m:`), je (Konto, Netz) (`mk:`) und je (Domain, Netz) (`mdn:`) liegen in `limits_eingabe` (verdrängend, LRU). Die Grenzen über alle Netze (`ma:`, `md:`, `mdw:`) liegen getrennt in `limits_eingabe_gesamt` (`Zaehler`, nie verdrängend; Befund MEDIUM): Eine Flut neuer Netze setzt sie nicht zurück. `ma:` und `md:` zählen erst bei tatsächlichem Versand (vorher nur Prüfung mit `voll()`, zusammen mit `mail:global:`): Es entstehen höchstens so viele neue Schlüssel je Stunde wie der SMTP-Deckel Mails zulässt, und Versuche ohne Mail brennen keine fremde Adresse oder Domain aus. Ist die Tabelle (50000) auch nach dem Entfernen abgelaufener Einträge voll, weist sie neue Schlüssel ab (fail closed): die Mail entfällt still, die Antwort bleibt gleich. Das loggt einmal je Stunde `WARNUNG Mail-Grenzen über alle Netze voll` (ohne Adresse, Schlüssel `warn:gesamt-voll` in `limits_mail`). `reg:` und `pv:` (je IP) liegen in `limits_ip_mail` (verdrängend). `limits_mail` hält nur `mkc:` und die SMTP-Deckel; sie sind nie durch eine Eingabeflut verdrängbar.
  - Zähler im Speicher sind nach Klasse getrennt (Login mit IP, Fehlversuche, Mail, Code-Eingaben, Captcha), jede mit eigener Obergrenze von 50000 Schlüsseln. Alles, was ein Fremder mit neuen Netzen füllen kann (`cap:`, `cp:`, `reg:`, `pv:` in `limits_captcha`, `limits_code`, `limits_ip_mail`, dazu `m:`, `mk:`, `mdn:` in `limits_eingabe`), liegt in verdrängenden Tabellen: Bei Überlauf fliegt der älteste Schlüssel raus, neue Besucher werden nie abgewiesen (getestet mit 50001 neuen /64-Netzen). Nicht verdrängend bleiben nur `limits_eingabe_gesamt` (`ma:`, `md:`, `mdw:`), `limits_mail` (`mkc:`, SMTP-Deckel, Warnmarken) und die kleinen globalen Tabellen; fremde Schlüssel erreichen sie nicht. Ein Überlauf berührt den Login nie. Sind die Fehlversuchs-Zähler voll, bleibt der Login offen (fail-open); die persistente Sperre je Konto und IP gilt weiter.
  - Behoben (MITTEL, Zähler-Flut): Die Login-Tabelle (`VerdraengenderZaehler`: ip:, k:, s:, pw: …) verdrängt bei Überlauf den am längsten unbenutzten Schlüssel, statt neue abzuweisen. Eine Flut fremder IPs sperrt den Login nicht mehr für alle; der Speicher bleibt begrenzt. Das Passwort-Raten bremst weiter die DB-Tabelle `fehlversuche` (je Konto und IP) und `kf:`. Mail-, Captcha- und Code-Tabellen weisen bei Überlauf weiter ab, damit globale Budgets (`mail:global:`) nie verdrängt werden.
- Mail-Adressen: nur ASCII, im Lokalteil kein `%`. IPv4-mapped-IPv6 (`::ffff:a.b.c.d`) zählt wie die IPv4-Adresse. Gmail-Adressen zählen ohne Punkte und ohne „+tag“, `googlemail.com` wie `gmail.com` (nur für den Zähler, die Adresse bleibt unverändert).
- Keine Kontoabfrage: „Passwort vergessen“ und „Registrieren mit vergebener Mail“ antworten gleich. Nur ein vergebener Name wird offen gemeldet (409).
- Mails gehen im Hintergrund raus (Text und HTML, Logo per absoluter URL aus `DARTS_BASIS_URL`).

### Mit Sitzung

| Methode | Pfad | Body | Antwort |
|---|---|---|---|
| POST | /api/logout | `{}` | 200 `{ok:true}`, Cookie gelöscht |
| GET | /api/ich | – | `{konto, anzeigename, rolle, admin}` |
| POST | /api/ich/koppelcode | `{}` | 200 `{code, laeuft_ab, gueltig_s}`; der Code steht nur in dieser Antwort · 429 bei zu vielen neuen Codes |
| GET | /api/ich/geraete | – | `{geraete:[{id, geraet, erstellt, zuletzt, aktuell}]}`: die gekoppelten Geräte des eigenen Kontos; `id` ist ein Hash-Präfix, `aktuell` markiert das Gerät dieser Sitzung |
| POST | /api/ich/geraete/abmelden | `{id}` | 200 `{ok:true}`, die Sitzung dieses Geräts ist beendet (beim eigenen Gerät auch das Cookie gelöscht) · 400 ID ungültig · 404 kein eigenes Gerät mit dieser ID |
| PUT | /api/ich/passwort | `{alt, neu}` | 200 `{ok:true}` + neues Cookie · 403, wenn alt falsch · 429 gesperrt oder ausgelastet |
| PUT | /api/ich/sprache | `{sprache:'de'\|'en'}` | 200 `{sprache}`: setzt die Sprache des eigenen Kontos (Mails, `GET /api/ich` meldet sie) · 400 bei anderem Wert · 401 ohne Sitzung · 403 ohne Origin/JSON. Das Konto kommt immer aus der Sitzung, nie aus dem Body |
| GET | /api/konten | – | `{konten:[{name, anzeigename}]}`: Admins sehen alle aktiven Konten, alle anderen das eigene plus Gäste mit aktiver Freigabe (siehe Mitspieler mit Konto) |
| GET/PUT | /api/einstellungen/{spiel} | Objekt, max. 16 KB | `{daten, geaendert}`; ohne Eintrag `daten:null` |
| GET/PUT | /api/profil/{spiel} | Objekt, max. 16 KB | `{daten, geaendert}` |
| POST | /api/spiele | siehe unten | 201 `{id, neu:true}` oder 200 `{id, neu:false}`, wenn die id schon da ist |
| GET | /api/spiele?spiel=&von=&bis=&konto=&limit=&offset= | – | `{spiele:[Kurzinfo]}` (limit Standard 100, max. 500) |
| GET | /api/spiele/{id} | – | volles Spiel mit Würfen und Aufnahmen |
| DELETE | /api/spiele/{id}/teilnahme | `{}` | 204 ohne Body: nimmt ein von anderen gesendetes Spiel aus der **eigenen** Statistik (siehe Mitspieler mit Konto) · 401 · 403 Gerätesitzung, Origin oder Content-Type · 404 „Spiel nicht gefunden.“ (fremd, nicht vorhanden, schon entfernt: gleicher Text) · 409 eigenes oder Online-Spiel · 429 Limit (10 je Konto und Minute) |
| GET | /api/statistik?spiel=&von=&bis=&konto= | – | siehe unten |
| GET | /api/wuerfe?spiel=&von=&bis=&konto=&limit= | – | `{wuerfe:[[x,y,n,m],…], anzahl, gekuerzt}` (Standard 20000, max. 100000, neueste zuerst) |

PUT /api/profil merged die Felder flach ins bestehende Profil. Ausnahmen:
- `high` und `cp` gehen nur nach oben, es sei denn, der Body enthält `reset:true`.
- Ein Feld mit dem Wert `null` wird gelöscht.

### Mitspieler mit Konto (`api/gast.py`)

Der Gastgeber (Konto am Board-Gerät, Login- oder Gerätesitzung) erzeugt einen 9-stelligen Code, der als QR-Code erscheint. Der Gast nimmt ihn
in seiner eigenen Anmeldung an. Daraus folgt eine Freigabe für 12 Stunden: Der Gastgeber darf Spiele mit dem Konto des Gastes speichern
(`POST /api/spiele`) und sieht ihn in `GET /api/konten`. Ohne aktive Freigabe speichert der Server fremde Konten wie bisher nur als Namen.
Tabellen `gastcodes` (höchstens ein Code je Gastgeber, nur als HMAC-Hash) und `gastfreigaben`; Pfeffer `gast_pfeffer` in `meta`.
Beide entstehen beim Start mit `CREATE TABLE IF NOT EXISTS` (kein Schema-Sprung). Zeiten in der DB sind Millisekunden, `bis` im JSON ebenfalls.

| Methode | Pfad | Body | Antwort |
|---|---|---|---|
| POST | /api/gast/code | `{}` | 200 `{code, gueltig_s:180}`; ersetzt den alten Code. Der Code steht nur in dieser Antwort · 429 zu viele neue Codes (20 je 15 Minuten) |
| GET | /api/gast/code | – | 200 `{gast:null, gueltig_s}` solange offen · 200 `{gast:{name, anzeigename}, gueltig_s:0}` nach der Annahme (10 Minuten lesbar) · 404 sonst |
| POST | /api/gast/annehmen | `{code}` (9 Ziffern, Leerzeichen und Bindestriche egal) | 200 `{gastgeber:{name, anzeigename}, bis}` · 400 Format oder eigener Code · 401 falsch, abgelaufen, schon benutzt (ein Text) · 403 Gerätesitzung · 429 Limit (10 je IP und 15 Minuten, globales Fehlbudget 600 je Minute) |
| GET | /api/gast/freigaben | – | `{freigaben:[{gastgeber, anzeigename, bis}]}`, aktive und solche in der Kulanz (`bis` liegt dann zurück) |
| DELETE | /api/gast/freigaben/{gastgeber} | – | 204, beendet die Freigabe sofort (auch wenn es keine gab) |

Abmelden löscht den offenen Gast-Code des Kontos.

**Kulanz (`GAST_KULANZ`, 3 Stunden):** Läuft die Freigabe mitten im Spiel ab, speichert `POST /api/spiele` das Gastkonto noch bis
`bis + 3 h`, wenn das Spiel vor `bis` begann (`start` im Spiel). Danach oder nach BEENDEN zählt das Konto wieder nur als Name.
`GET /api/konten` zeigt nur Freigaben vor Ablauf, ein neues Spiel mit dem Gast startet also nicht. `GET /api/gast/freigaben` zeigt
auch Freigaben in der Kulanz: Das Profil listet sie unter „ANGEMELDET BEI“ mit Ende und BEENDEN (nicht in einer Gerätesitzung), der Gast kann
auch die Kulanz sofort beenden. Restrisiko: `start` kommt vom Client, ein Gastgeber kann in der Kulanz also auch ein erfundenes Spiel speichern
(Fenster damit höchstens 15 statt 12 Stunden, Tageslimits gelten weiter).

**Spiel wieder entfernen:** `DELETE /api/spiele/{id}/teilnahme` nimmt ein Spiel, das ein anderer in die eigene Statistik geschrieben hat, wieder heraus.
Es gilt immer das eigene Konto, auch für Admins; es gibt keinen `konto`-Parameter und keinen Weg für Dritte. In einer Transaktion fallen die
`spiel_konten`-Zeilen des Kontos weg, in `wuerfe` und `aufnahmen` werden `konto` NULL und `spieler_name` „Gast“, im JSON `spiele.spieler` werden `konto`
null und `name` „Gast“. Für den Absender bleibt das Spiel mit seiner Statistik und seinen Tageszählern unverändert. Bleibt keine `spiel_konten`-Zeile
übrig (nur bei einem Admin, der das Spiel ohne eigene Teilnahme gesendet hat), löscht der Server das Spiel ganz (CASCADE). Eigene Spiele
(`gesendet_von` = Konto) und Online-Spiele (`gesendet_von` = `online`) lassen sich nicht entfernen (409). Sendet der Gastgeber dieselbe Spiel-ID erneut,
antwortet `POST /api/spiele` mit `neu:false`, und der Gast bleibt entfernt. Ausnahme: Hat der Server das Spiel ganz gelöscht, legt ein erneutes Senden
des Admins es neu an (201) – Admins dürfen ohnehin jedes Konto eintragen. Neue Spiele verhindert nur das Beenden der Freigabe (`DELETE /api/gast/freigaben/…`);
ein Spiel, das schon vor dem Beenden gesendet wurde, kommt noch durch. Die freien JSON-Felder `einstellungen`, `ergebnis` und `modus` bereinigt der Server
nicht; der normale Client schreibt dort keine Namen.
Der Kontoname `online` ist reserviert (400 bei Anlage), weil `spiele.gesendet_von` damit die vom Server gewerteten Online-Spiele kennzeichnet.

### Nur Admin (rolle admin)

Alle anderen bekommen 403.

| Methode | Pfad | Body | Antwort |
|---|---|---|---|
| GET | /api/verwaltung/konten | – | `{konten:[{name, anzeigename, rolle, aktiv, passwort_gesetzt, erstellt, letzte_sitzung}]}` |
| POST | /api/verwaltung/konten | `{name, anzeigename?, rolle}` | 201 `{konto, einladung}` (Link, 7 Tage gültig) · 409, wenn es den Namen schon gibt |
| PUT | /api/verwaltung/konten/{name} | `{anzeigename?, rolle?, aktiv?, passwort_zuruecksetzen?}` | `{konto, einladung?}` |

- Kontoname: `^[a-z0-9][a-z0-9._-]{1,31}$`, Anzeigename 1–40 Zeichen, Rolle `admin` oder `spieler`.
- Der Einladungslink hat die Form `<DARTS_BASIS_URL>/login?einladung=<token>`, ist 7 Tage gültig und funktioniert nur einmal.
  Bei `passwort_zuruecksetzen:true` wird das alte Passwort ungültig, und alle Sitzungen enden.
- Der letzte aktive Admin kann sich nicht selbst die Admin-Rolle nehmen oder sich deaktivieren (409).

### Lese- und Schreibrechte für Spiele

- Ein Spiel gehört allen Konten, die bei den Spielern eingetragen sind.
- Senden darf ein beteiligtes Konto oder ein Admin, sonst 403.
- Ein eingetragenes Konto muss es geben und aktiv sein, sonst 400.
- Lesen darf jeder nur Spiele, an denen er beteiligt ist. Admins dürfen alles.
- `konto=` in Abfragen dürfen nur Admins auf fremde Konten setzen. Bei allen anderen gilt immer das eigene Konto.
- Statistik, Würfe und Heatmap gelten pro Konto, Standard ist das eigene.

## Spiel senden: POST /api/spiele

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

Regeln:
- **Spiel:**
  - `id`: 8–64 Zeichen `[A-Za-z0-9-]`. Erzeugt der Client (`crypto.randomUUID()`), damit erneutes Senden keine Dubletten macht.
  - `spiel`: eines von `121 61 random killer x01 cricket bobs27 doppelrunde leiter170 100darts t20 halveit atc shanghai baseball`.
  - `modus`: bis 60 Zeichen.
  - `start`/`ende`: Millisekunden zwischen 2020 und 2100, mit `ende ≥ start`.
  - `einstellungen` und `ergebnis` (Spielebene): Objekte, je max. 8 KB.
- **`spieler`:** 1–8 Einträge.
  - `name`: 1–40 Zeichen.
  - `konto`: Kontoname oder null.
  - `bot`: bool. `stufe`: 0–200 oder null.
  - `ergebnis`: Objekt mit max. 60 Schlüsseln, Werte sind Zahl, bool oder kurzer Text.
- **`wuerfe`:** max. 6000.
  - `spieler` ist der Index in `spieler`, `nr` laufend je Spiel.
  - `x`/`y` in mm vom Bull (−250 bis 250) oder null.
  - `n`: 0 = Miss, 1–20, 25 = Bull. `m`: 0 Miss, 1 Single, 2 Doppel (Bull 50), 3 Triple.
  - `zeit`, `aufnahme` (Index der Aufnahme) und `rest` sind optional, `check` ist bool (dieser Dart hat gecheckt).
  - `ziel` `{n, m}` (optional): worauf der Dart geworfen wurde. Bei Checkout-Spielen der erste Dart des Checkout-Wegs, wenn er ein Doppel ist,
    bei Bob's 27 und Doppel-Runde das aktuelle Doppel. Bull-Doppel ist `{n:25, m:2}`.
  - `abstand_mm` (optional, nur mit `ziel`, 0–500): kürzester Abstand vom Trefferpunkt zum Zielfeld in mm, Treffer = 0.
- **`aufnahmen`:** max. 2500 Einträge, optional.
  - `summe` 0–180 ist die Punktzahl der Aufnahme.
  - `darts` 0–3. `bust` bool: Busts zählen nicht in die Bänder.
  - Pflicht für Spiele mit Aufnahmen (x01, 121, 61, random, leiter170, 100darts …), damit die Bänder stimmen.

### Pro Spieler: `ergebnis`

Alle Felder sind optional. Der Server summiert bzw. bildet Maxima und rechnet daraus die Kennzahlen. Unbekannte Felder werden gespeichert, aber nicht ausgewertet.

| Feld | Bedeutung | Auswertung |
|---|---|---|
| `sieg` | bool, gewonnen | Anzahl Siege |
| `platz` | 1 … | – |
| `darts` | geworfene Darts | Summe |
| `punkte` | gezählte Punkte (X01: abgeworfene Punkte inkl. Checkout) | Summe → Average = punkte/darts·3 |
| `first9_punkte`, `first9_darts` | erste 9 Darts je Leg | Summe → First 9 = p/d·3 |
| `legs_gewonnen`, `legs_gespielt`, `sets_gewonnen`, `sets_gespielt` | | Summe |
| `hoechstes_finish` | | Maximum |
| `doppel_darts`, `doppel_treffer` | Darts aufs Doppel (Checkout-Versuche bzw. Doppel-Ziel) und Treffer | Summe → „x VON y DARTS AUFS DOPPEL“ |
| `versuche`, `checks`, `darts_checks` | Checkout-Trainings (121, 61, random, leiter170) | Summe → Checkquote, Darts pro Check |
| `cp`, `high` | bester Checkpoint, Highscore | Maximum |
| `marks`, `runden` | Cricket | Summe → MPR = marks/runden |
| `score` | Endstand bei Punktespielen (bobs27, shanghai, halveit, 100darts, t20, baseball, atc) | Maximum und Durchschnitt |

## Statistik: GET /api/statistik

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
      "summen": { "darts": 640, "punkte": 9800 },
      "maxima": { "hoechstes_finish": 121 },
      "werte": { "average": 45.9, "first9": 52.1, "mpr": null, "checkquote": null, "darts_pro_check": null, "score_schnitt": null },
      "aufnahmen": { "anzahl": 213, "baender": { "90+": 51, "130+": 15, "170+": 3 }, "hoechste": 180 }
    }
  },
  "tage": [ { "tag": "2026-11-12", "spiele": 3, "darts": 160, "average": 47.3 } ]
}
```

- **Aufnahme-Bänder** sind nicht kumulativ, genau drei: `90+` = 90–129, `130+` = 130–169, `170+` = 170–180.
  Gezählt wird nach Zeitraum und Spiel. Busts zählen nicht.
- **`felder`** kommt aus den Würfen des Kontos: `S1`–`S20`, `D1`–`D20`, `T1`–`T20`, `25`, `BULL`, `MISS`.
- **`tage`** listet die Spieltage im Zeitraum, nach Ortszeit des Servers. Average gibt es nur, wenn `punkte` gemeldet wurden.
- **`werte`:** Jeder Wert ist null, wenn die Grundlage fehlt.
- **`doppel_abstand`** (in `gesamt` und je Spiel): Ø Abstand zum Doppel aus allen Würfen mit Doppel-Ziel (`ziel.m = 2`) und `abstand_mm`.
  `{versuche, daneben, daneben_cm, inkl_cm, text}`. `daneben_cm` mittelt nur die Daneben-Würfe, `inkl_cm` alle Versuche (Treffer mit 0).
  `text` ist z. B. „Ø 2,3 CM NEBEN DEM DOPPEL“ oder leer. Seit Schema 2 (Spalten `ziel_n`, `ziel_m`, `abstand_mm` in `wuerfe`).

## Kurzinfo in GET /api/spiele

`{id, spiel, modus, start, ende, gesendet_von, spieler:[{name, konto, bot, stufe, sieg}]}`

GET /api/spiele/{id} liefert dazu `einstellungen`, `ergebnis` und `spieler[].ergebnis` sowie:
- `wuerfe`: `[{nr, spieler, x, y, n, m, zeit, aufnahme, rest, check}]`, dazu `ziel` und `abstand_mm`, wenn gesendet
- `aufnahmen`: `[{spieler, nr, summe, darts, bust, zeit}]`

## Client-Hinweise (für assets/konto.js)

- `fetch('/api/…', {credentials:'same-origin', headers:{'Content-Type':'application/json'}})`.
- **401:** die Sitzung ist weg, also zur Login-Seite (`/login?rd=` + aktueller Pfad).
  Ein beendetes Spiel vorher in eine Warteschlange in localStorage legen und nach dem Login erneut senden. Die id bleibt gleich, Dubletten gibt es nicht.
- **429 und Netzfehler:** später erneut senden.

## Profil & Freunde (api/profil.py)

Eigenes Modul, in `darts_api.py` nur eingehängt (Import, `_profil.verteile(...)` nach der Sitzungsprüfung, Migration,
binäre Antworten, CSRF-Ausnahme für den Bild-Upload). Eigene Schema-Nummer `meta.schema_profil` (unabhängig von `schema`).
Hilfen für andere Module (z. B. Online-Matches): `profil.sind_freunde(db, a, b)`, `profil.freunde_von(db, konto)`,
`profil.bild_url(db, konto)`, `profil.bild_urls(db)`.

### Kontofelder
- `voller_name` (0–80), `spitzname` (0–32), `anzeigename` (1–40): Unicode NFC, Leerraum zusammengefasst,
  keine Steuer- oder Formatzeichen (auch keine Bidi-Overrides wie U+202E, keine Zero-Width-Zeichen).
- Anzeigename: wird er nicht ausdrücklich gesetzt, gilt Spitzname, sonst voller Name, sonst der bisherige Anzeigename.
- `GET /api/ich` liefert zusätzlich `voller_name`, `spitzname`, `bild`.

| Methode | Pfad | Body | Antwort |
|---|---|---|---|
| GET | /api/ich/profil | – | `{konto, anzeigename, voller_name, spitzname, bild}` |
| PUT | /api/ich/profil | `{voller_name?, spitzname?, anzeigename?}` | wie GET |
| GET | /api/konten/{name} | – | `{name, anzeigename, spitzname, bild, freund: selbst|ja|eingang|nein, voller_name?}` nur für das eigene Konto, Freunde (`ja`), offene Anfragen an dich (`eingang`) und Admins; sonst (fremd, nur von dir angefragt, inaktiv, nicht vorhanden) immer 404 „Nicht gefunden.“ – `voller_name` nur für sich selbst, Freunde und Admins |

### Profilbild
- `PUT /api/ich/bild` mit **`Content-Type: application/octet-stream`** und den rohen Bildbytes (kein JSON, kein Base64).
  CSRF: Origin wird wie überall geprüft; octet-stream ist kein „einfacher“ Content-Type, ein fremdes Formular kann ihn nicht senden.
  Antwort `{bild: "/api/bild/{konto}?v={hash}"}`. Höchstens 20 Uploads je Stunde und Konto.
- Prüfung: höchstens 1 MB; Format nur an den Magic Bytes (PNG, JPEG, WebP), nie SVG/GIF/HTML; Abmessungen 16–2048 px
  aus dem Header, bevor dekodiert wird (`Image.MAX_IMAGE_PIXELS = 2048*2048`).
- **Neu kodiert, nicht nur neu verpackt:** Pillow dekodiert, dreht nach EXIF-Orientierung, schneidet quadratisch zu,
  verkleinert auf höchstens 512 px und speichert als WebP ohne Metadaten (EXIF, XMP, ICC, Kommentare, angehängte Daten
  wie bei Polyglot-Dateien sind danach weg). Der Client kodiert vorher ebenfalls per Canvas neu (512 x 512).
- **Der Server braucht python3-pil.** Fehlt Pillow, antwortet der Upload mit 503 (kein Fallback); die Pillow-Tests
  werden dann übersprungen.
- `GET /api/bild/{konto}?v=hash`: nur mit Sitzung und nur für Konto selbst, Admins, Freunde und Absender einer Anfrage (sonst 404 „Kein Bild.“). `Content-Type: image/webp`, `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; sandbox`, `Content-Disposition: inline`, mit passendem `v` 1 Jahr cachebar.
- `DELETE /api/ich/bild` entfernt das eigene Bild; Admin: `DELETE /api/verwaltung/konten/{name}/bild`.
  `GET /api/verwaltung/konten` liefert je Konto `bild`.
- Kommandozeile (gleiche Prüfung): `python3 -I darts_api.py profilbild-setzen --name tom.muster --datei profilbild.png` (Quadrat, 512 x 512).

### Freunde
| Methode | Pfad | Body | Antwort |
|---|---|---|---|
| GET | /api/freunde | – | `{freunde:[…], eingang:[…], ausgang:[…]}`, je `{name, anzeigename, spitzname, bild, seit}`; `ausgang` nur `{name, bild: null, seit}` |
| GET | /api/freunde?alle=1 | – | nur Admin: `{alle:[{a, b, status, von, zeit}]}` |
| POST | /api/freunde | `{name}` | **immer** `202 {ok, hinweis}` (auch wenn es das Konto nicht gibt oder schon angefragt wurde); Gegenanfrage macht befreundet; sich selbst: 400 |
| POST | /api/freunde/{name}/annehmen | `{}` | Liste wie GET; 404 ohne offene Anfrage von `{name}` |
| POST | /api/freunde/{name}/ablehnen | `{}` | Liste wie GET |
| DELETE | /api/freunde/{name} | `{}` | Freund entfernen oder eigene Anfrage zurückziehen; Liste wie GET |

Höchstens 20 Freundesanfragen je Stunde und Konto. Tabelle `freundschaften(a, b, status offen|ok, von, zeit)` mit `a < b`.

#### Freund einladen (QR-Code und Link)
Ein angemeldeter Nutzer erzeugt im Profil (Bereich Freunde, Knopf „FREUND EINLADEN“) eine Einladung. Sie erscheint als QR-Code, als kopierbarer
Link und, falls der Browser `navigator.share` kennt, mit „TEILEN“. Der Link ist `/profil#freund=<Token>`: Das Token steht **nur im Fragment**,
nie in Pfad oder Query, und gelangt deshalb weder an nginx noch in ein Log. `login.html` reicht das Fragment wie `#c=` beim Gast durch. Das Profil
liest das Token beim Laden und entfernt es sofort mit `history.replaceState`. Der Eingeladene sieht „FREUNDSCHAFT MIT <Name> ANNEHMEN?“ und muss
selbst klicken; erst dann entsteht die Freundschaft (beide bestätigt). Die Endpunkte brauchen eine Login-Sitzung (gekoppelte Geräte: 403).

| Methode | Pfad | Body | Antwort |
|---|---|---|---|
| POST | /api/freund-einladung | `{}` | 200 `{token, gueltig_s:86400, laeuft_ab}`; das Token steht nur in dieser Antwort · 429 zu viele neue Einladungen (20 je Stunde und Konto) |
| POST | /api/freund-einladung/vorschau | `{token}` | 200 `{anzeigename, konto, bereits_befreundet}`, ändert nichts · 400 eigene Einladung · 404 ungültig oder gesperrt · 429 Limit |
| POST | /api/freund-einladung/annehmen | `{token}` | 200 `{ok, bereits, freund:{name, anzeigename, spitzname, bild}}`, das Token ist danach entwertet · 400 eigene Einladung · 404 ungültig · 429 Limit |
| DELETE | /api/freund-einladung | `{}` | 200 `{ok, anzahl}`: alle offenen Einladungen des eigenen Kontos zurückgezogen (Anzahl auch 0) · 429 Limit (20 je Stunde und Konto, eigener Schlüssel `fz:<konto>`) |

Entscheidungen:
- **Token:** `secrets.token_urlsafe(24)` (32 Zeichen, 192 Bit). In der DB liegt nur der SHA-256-Hash (Tabelle `freund_einladungen`, `meta.schema_profil` = 3). 24 Stunden gültig, einmal verwendbar.
- **Höchstens 5 offene Einladungen je Konto.** Beim Erzeugen fallen abgelaufene Einladungen aller Konten weg; hat das Konto schon 5, fällt die älteste weg. Kein 429, weil der Nutzer die offenen Einladungen nicht sieht und sonst blockiert wäre.
- **Eine Fehlermeldung:** Unbekannt, abgelaufen, schon benutzt, Einladender gesperrt oder deaktiviert, kaputtes Token und gesperrte Anfrage antworten alle mit 404 „Einladung ungültig oder abgelaufen.“ Die Seite zeigt „EINLADUNG UNGÜLTIG ODER ABGELAUFEN“. Nur die eigene Einladung ist ein eigener Fall (400), denn sie verrät nichts über Dritte.
- **Schon befreundet:** Das Token ist beim Annehmen trotzdem verbraucht (`bereits:true`). Ein vorgelegtes Token bleibt nicht liegen. Die Freundschaft bleibt unverändert; die Vorschau meldet `bereits_befreundet`, die Seite zeigt „OK“ statt „ANNEHMEN“.
- **Offene Anfrage zwischen beiden:** Sie wird durch das Annehmen bestätigt.
- **Sperren (`anfrage_erlaubt`):** Gesperrt ist es nur, wenn in **keiner** der beiden Richtungen eine Anfrage erlaubt wäre (24-h-Sperre nach „ablehnen“, 50 offene Anfragen). Eine Sperre des Einladenden stoppt also keine Annahme, die B bewusst per Klick auslöst. Bei Sperre bleibt das Token liegen.
- **Limits:** Schlüssel `fe:<konto>` (neue Einladungen, 20 je Stunde), `fp:<ip>` (Vorschau und Annehmen, 20 je 15 Minuten), `fef:*` in `limits_global` (600 Fehlversuche je Minute, richtige Annahmen verbrauchen nichts).
- **Inhaber-Token, Widerruf:** Wer den Link hat, wird Freund; der Server prüft nur das Token. Deshalb löscht `App.zugang_widerrufen` (eine Hilfe für alle Sicherheitsereignisse, ruft `gast.widerrufen` und `profil.einladungen_widerrufen`) bei Passwortwechsel, Passwort-Reset (Mail-Code, Einlösen einer Einladung, Admin-Reset, Skript), Deaktivieren und „Sitzungen beenden“ (Verwaltung und Skript) auch alle offenen Freund-Einladungen des Kontos. `POST /api/logout` tut es bei einer Login-Sitzung ebenfalls; die Abmeldung eines gekoppelten Geräts lässt sie stehen. Die Seite zeigt im Dialog „JEDER MIT DIESEM LINK WIRD DEIN FREUND“ und den Knopf „OFFENE EINLADUNGEN ZURÜCKZIEHEN“ (`DELETE /api/freund-einladung`, nur Login-Sitzung, Origin-Prüfung wie bei allen schreibenden Aufrufen).
- **Vorschau:** Sie nennt `anzeigename` **und** `konto`, damit ein Einladender mit gleichem Anzeigenamen wie ein Bekannter auffällt (Dialog: „FREUNDSCHAFT MIT <NAME> (@<KONTO>) ANNEHMEN?“). Sie prüft dieselbe Sperre wie „annehmen“ und antwortet dann wie bei ungültigem Token (404).
- **Pfad:** `/api/freund-einladung` statt `/api/freunde/einladung`, damit ein Konto namens „einladung“ nicht im Weg steht.
- ABLEHNEN im Dialog schließt nur den Dialog; das Token bleibt bis zum Ablauf gültig und lässt sich später annehmen.

## Abzeichen und Sammlungen (api/abzeichen.py)
Eigenes Modul (Stdlib), in `darts_api.py` nur eingehängt (Import, `abzeichen.binde(Fehler)`, `abzeichen.verteile(...)` direkt nach `_profil.verteile`).
**Keine Schemaänderung, keine neue Tabelle:** Alles wird beim Abruf rein lesend aus `spiele`, `spiel_konten`, `wuerfe` und `aufnahmen` berechnet, also rückwirkend für alle gespeicherten Spiele.

| Methode | Pfad | Antwort |
|---|---|---|
| GET | /api/abzeichen/{konto} | `{konto, abzeichen:[…], sammlungen:{score, finish}}`; `sammlungen` nur beim eigenen Konto |

- **Sichtbarkeit:** Abzeichen sehen das Konto selbst, Freunde (`profil.beziehung` = `ja`) und Admins. Sammlungen sieht nur das Konto selbst, auch ein Admin nicht. Offene Anfragen (`eingang`), Fremde, deaktivierte und fehlende Konten bekommen alle dieselbe 404 „Nicht gefunden.“. Nicht-GET: 405. Rate-Limit 30 Abrufe je Minute und Konto: 429. Höchstens 2 Berechnungen gleichzeitig über alle Konten (`RECHNUNGEN_GLEICHZEITIG`), sonst sofort 429 mit `Retry-After: 5`: ein Abruf liest alle Würfe des Kontos.
- **Gerätesitzungen** (Kiosk) sehen die Abzeichen von Freunden des Kontos wie bei `/konten/{name}`. Das ist gewollt.
- **Sammlungen** zählen aus **allen** Spielmodi: Score-Sammlung 0–180 (172 mögliche Werte; nicht möglich sind 163, 166, 169, 172, 173, 175, 176, 178, 179) und Finish-Sammlung 2–170 (162 mögliche Werte; nicht möglich sind 159, 162, 163, 165, 166, 168, 169). Score = Summe der Wurfwerte einer vollständigen Aufnahme (drei Darts oder Checkout), ein Bust zählt nirgends. Finish = Rest vor dem ersten Dart der Checkout-Aufnahme.
- **Abzeichen** zählen **nur aus X01** (`spiele.spiel='x01'`, Online-Matches eingeschlossen), in Stufen ohne Metall-Optik (die Stufe ist die Zahl): 180er, Ton-plus-Checkouts, Legs gewonnen, Spiele gewonnen, Online-Siege (nur Spiele mit `gesendet_von` = `online`, also vom Server gewertet; `modus` liefert der Client und zählt dafür nicht); ja/nein mit Anzahl: 170er-Finish, Bull-Finish, Shanghai, 9-Darter; Doppelquote (Stufen 25/33/40/50 %, erst ab 30 Versuchen). Die Stufentabelle steht an einer Stelle: `ABZEICHEN` in `abzeichen.py`.
- **Wurf → Aufnahme:** Passt je Spieler die Summe von `aufnahmen.darts` zur Zahl der Würfe, wird der Reihe nach zugeordnet. Sonst entscheidet eine Heuristik (Spielerwechsel, drei Darts, Check, Bruch der Restkette). Bei `inn='double'` zählen Darts vor dem Öffnen als Punkte, Score und Bust sind dort nur eine Näherung.
- **Vertrauen:** Würfe und Aufnahmen liefert der Client beim Speichern. Alle Abzeichen außer Online-Siege sind darum nur so verlässlich wie die Spielspeicherung.
- **9-Darter:** Leg-Beginn nach dem letzten Check irgendeines Spielers, genau 9 eigene Darts, Summe der Wurfwerte 501, Start 501, der letzte Dart checkt.
- **Doppelquote:** Versuche sind Darts auf ein Doppel in Spielen mit Double-out; `out='single'` zählt nicht.
- Tests: `api/test_abzeichen.py` (Temp-DB, prüft u. a. beide Unmöglich-Listen per Brute Force), UI: `tests/abzeichen.test.mjs`.

## Trainingsdaten spenden (api/trainingsdaten.py)
Eigenes Modul (Stdlib), eingehängt wie `gast.py` (`App.trainingsdaten`, `Handler.verteile`). Zweck: Kamerabilder des Boards (bis zu 3 JPEG) mit dem Wurf-Ergebnis sammeln, um später eine eigene Dart-Erkennung zu trainieren. **Nur mit ausdrücklicher Einwilligung je Konto**, gebunden an die Textfassung `TD_FASSUNG` (1).
Tabellen `td_einwilligung` (`konto`, `seit`, `fassung`) und `td_aufnahmen` (nur Etiketten: `konto` = Uploader, `spieler` = Werfer, `spiel`, `wurf_nr`, `bm`, `final` als JSON, `korrigiert`, `bytes`). **Bilder liegen als Dateien**, nie in SQLite: Ordner `DARTS_TD_DIR` (Standard `<Ordner der DB>/trainingsdaten`), Pfad `<YYYY-MM-DD (UTC)>/<id>_cam<n>.jpg`, Dateien 0640, Ordner 0750. Pfade entstehen nur aus Datum, id und Kameranummer des Servers. Die Prozesskennung braucht Schreibrecht auf den Ordner.

| Methode | Pfad | Body | Antwort |
|---|---|---|---|
| GET | /api/ich/trainingsdaten | – | `{an, seit, fassung, anzahl}`; `anzahl` = eigene Aufnahmen als Werfer; eine ältere Fassung gilt als `an:false` |
| PUT | /api/ich/trainingsdaten | `{an:true, fassung:1}` oder `{an:false}` | 200 wie GET · 409 `fassung` ≠ `TD_FASSUNG` · 400 Form · 403 Gerätesitzung (nur Login-Sitzung) |
| DELETE | /api/ich/trainingsdaten | – | 200 `{geloescht:n}`: alle Aufnahmen, bei denen das Konto Werfer **oder** Uploader ist, samt Dateien. Die Einwilligung bleibt, wie sie ist. Nur Login-Sitzung |
| POST | /api/trainingsdaten | `{spiel, spieler, wurf_nr, bm, final, korrigiert, bilder}` | 201 `{id}` · 400 Form, kein JPEG, Bild > 1,5 MB · 403 ohne Einwilligung des Uploaders, oder `spieler` ist weder das eigene Konto noch ein Gast mit Freigabe (`gast.freigegeben`) und eigener Einwilligung · 413 Body > `TD_MAX_BODY` · 429 Tageslimit, Tagesmenge oder Rate-Limit · 503 zu viele gleichzeitige Uploads · 507 Platz voll |

- **Felder:** `spiel` `[a-z0-9]{1,20}`; `wurf_nr` 1–3; `bm` (von der externen Erkennung erkannt) und `final` (nach Korrektur): je höchstens 3 Würfe `{n, m, x, y}`, geprüft mit `wurf_form_ok` aus `darts_api.py` (dieselbe Regel wie `wuerfe` bei `POST /api/spiele`); `korrigiert` bool oder 0/1; `bilder` 1–3 Base64-Strings, jedes JPEG (Anfang `FF D8 FF`, Ende `FF D9`), decodiert höchstens `TD_BILD_MAX` = 1,5 MB.
- **Grenzen der Aufnahme:** Alles, was ohne den Body geht, wird **vor** dem Lesen des Bodys geprüft: Einwilligung des Uploaders (403), Rate-Limit, Fehlschlag-Zähler `tdf:`, Tageskontingent (je 429) sowie Gesamtgrenze und freier Plattenplatz (507); die Verbindung endet nach der Antwort (HTTP/1.0), der Body (bis 6 MB) wird dann nie gelesen. Danach: `TD_PRO_MINUTE` (30) Aufnahmen je Konto und Minute, sonst 429; höchstens `TD_GLEICHZEITIG` (3) Uploads zugleich im ganzen Dienst, sonst 503 mit `Retry-After`; je Uploader in rollierenden 24 h höchstens `TD_TAG_MAX` (3000) Aufnahmen und `TD_TAG_BYTES` (500 MB) Bildbytes, sonst 429; Gesamtsumme höchstens `TD_PLATZ_MAX` (20 GB) und nach dem Speichern mindestens `TD_FREI_MIN` (5 GB) freier Platz auf dem Datenträger des Ablageordners, sonst 507. Tages- und Platzgrenzen gelten im selben `BEGIN IMMEDIATE` wie das Anlegen.
- **Löschen:** `DELETE /ich/trainingsdaten` schreibt erst das Löschen der Zeilen fest (COMMIT), dann entfernt es die Dateien.
- **Body-Grenze je Pfad:** `Handler.body_grenze()` liefert `TD_MAX_BODY` (6 MB plus 16 KB Rahmen) nur für `POST /api/trainingsdaten`, sonst `MAX_BODY` (256 KB). Alle anderen Routen bleiben unverändert streng.
- **Grenzen:** `TD_TAG_MAX` = 3000 Aufnahmen je Uploader in rollierenden 24 h (429), `TD_PLATZ_MAX` = 20 GB Summe `bytes` (507). Jede Aufnahme ist eine Transaktion: Zeile und Dateien entstehen zusammen, bei einem Fehler räumt der Server die Dateien weg.
- **Konto löschen:** `Trainingsdaten.konto_loeschen(db, name)` entfernt Aufnahmen, Dateien und Einwilligung. Die API hat heute keinen Weg, ein Konto zu löschen; wer ihn baut, ruft diese Methode auf. `zugang_widerrufen` (Passwort, Deaktivieren …) löscht bewusst **keine** Trainingsdaten.
- **Export (Admin auf dem Server):** `python3 -I darts_api.py trainingsdaten-export <zielordner>` schreibt `labels.jsonl` (je Zeile `id, zeit, spieler, wurf_nr, bm, final, korrigiert, bilder`; `zeit` nur als Tag `YYYY-MM-DD` (UTC), `spiel` fehlt) und kopiert die Bilder nach `<zielordner>/bilder/`. Alle exportierten Dateien haben die Rechte 0640. `spieler` ist eine fortlaufende Nummer je Werfer (Pseudonym); Konto-, Uploader- und Anzeigenamen stehen nicht darin. Exportiert werden nur Aufnahmen von Werfern mit gültiger Einwilligung (aktuelle `TD_FASSUNG`); nach einem Widerruf ohne Löschen bleiben die Daten gespeichert, gehen aber nicht mehr in den Export. Etiketten und Bilder stammen von Nutzern und sind nicht vertrauenswürdig: vor dem Training Bilder dekodieren, Größe prüfen und Stichproben ansehen.
- **Logs:** nur `id`, Bildzahl, Bytes und Kontoname bei Einwilligung; nie Bildinhalte oder Spielernamen der Aufnahme.
- Tests: `api/test_trainingsdaten.py`.

### Bilder und Kontingent
- **Bildpipeline:** Pro Bild prüft der Server Header (nur JPEG, Seite ≥ `TD_SEITE_MIN` 16, höchstens `TD_PIXEL_MAX` 1920×1080 Pixel; die Seite fordert 1280×720 an), dann `verify()`, neu öffnen und `load()` (das Dekodieren findet beschädigte Daten) und kodiert als JPEG Qualität `TD_JPEG_QUALITAET` 92 (kaum sichtbarer Verlust, kleiner als Kamera-Rohdaten) neu. Gespeichert wird nur das neu kodierte Bild, ohne EXIF, XMP, ICC und Kommentar; die Ausrichtung bleibt. Jeder Fehler gibt dieselbe 400 `bilder[i] ist kein JPEG.` ohne Pillow-Text; zu große Bilder 400 „zu viele Pixel“. Ohne Pillow 503.
- **Dekodierplätze:** höchstens `TD_DEKODIER_PARALLEL` (2) gleichzeitig und höchstens einer je Konto; wer wartet, wartet bis `TD_DEKODIER_WARTE` (2 s), dann 429 mit `Retry-After`. Vor dem Dekodieren liest `kontingent_vorab` das Tageskontingent ohne Sperre: ist es voll, gibt es sofort 429; ebenso 507, wenn `TD_PLATZ_MAX` (Summe `td_summe`) oder der freie Plattenplatz (`TD_FREI_MIN`) schon erreicht sind (die verbindliche Prüfung mit den neuen Bytes bleibt unter `BEGIN IMMEDIATE`).
- **Fehlschlag-Zähler (`TD_FEHL_MAX`, Umgebung `DARTS_TD_FEHL_MAX`, Standard 20):** Bild-Anfragen, die erst nach dem Dekodieren mit 400 oder 413 scheitern, zählen je Konto und Stunde (`tdf:<Konto>`; Kopffehler, 429 und Erfolge nicht). Ist die Grenze erreicht, antwortet `kontingent_vorab` mit 429 (`Retry-After` 3600), bevor etwas dekodiert wird.
- **Größe nach dem Neukodieren:** höchstens `TD_BILD_NEU_MAX` (2 MB) je Bild. Ist das Ergebnis größer, geht die Qualität stufenweise auf 80 und 65; passt auch das nicht: 413.
- **Kontingent:** Konten jünger als `TD_NEU_TAGE` (7) dürfen `TD_TAG_BYTES_NEU` (50 MB) je 24 h hochladen, danach `TD_TAG_BYTES` (500 MB).
- **Gesamtbelegung:** Tabelle `td_summe` (eine Zeile) wird bei jedem Upload und Löschen mitgeführt und beim Start aus `SUM(bytes)` neu berechnet. Die Summen je Konto laufen über den deckenden Index `td_aufnahmen_konto_zeit_bytes`; unter `BEGIN IMMEDIATE` gibt es kein `SUM` über alle Aufnahmen mehr.
