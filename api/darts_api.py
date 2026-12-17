#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Darts-API für app.opendarts.eu: eigene Konten, Sitzungen, Spiele, Statistik.

Nur Standardbibliothek. Vertrag und Betrieb: api/LIESMICH.md.

  python3 -E -s darts_api.py [dienst]                               Dienst starten (DARTS_DB, DARTS_API_PORT)
  python3 -I darts_api.py konto-anlegen --name alex --rolle admin   Konto anlegen, gibt den Einladungslink aus
  python3 -I darts_api.py passwort-zuruecksetzen --name lena        neuer Einladungslink
  python3 -I darts_api.py sitzungen-beenden --name alex             alle Geräte abmelden (z. B. Gerät verloren), offene Koppel-Codes weg
  python3 -I darts_api.py konten                                    Konten auflisten
  python3 -I darts_api.py trainingsdaten-export <zielordner>        gespendete Trainingsdaten pseudonym exportieren (labels.jsonl und Bilder)
  python3 -I darts_api.py mail-setzen --name alex.muster --mail …   Mail-Adresse eines Kontos setzen (für „Passwort vergessen“)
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
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from html import escape
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # Nachbarmodule auch bei python3 -I
import profil as _profil  # noqa: E402  Profil & Freunde (api/profil.py)
import online  # Online-Matches (api/online.py)
import gast  # Mitspieler mit Konto per QR-Code (api/gast.py)
import abzeichen  # Abzeichen und Sammlungen (api/abzeichen.py)
import trainingsdaten  # Trainingsdaten spenden: Kamerabilder mit Wurf-Ergebnis (api/trainingsdaten.py)
import texte_en  # Englische Fehlertexte und Mails (api/texte_en.py)

SCHEMA = 5
MAX_BODY = 256 * 1024
SITZUNG_DAUER = 30 * 24 * 3600 * 1000
SITZUNG_DAUERHAFT = 100 * 365 * 24 * 3600 * 1000   # „Angemeldet bleiben“: läuft praktisch nie ab (bis Logout, Passwortwechsel oder Browserdaten gelöscht)
COOKIE_DAUERHAFT_S = 400 * 24 * 3600   # Browser kappen Cookies bei 400 Tagen; wird bei jeder Nutzung erneuert
SITZUNG_AUFFRISCHEN = 3600 * 1000
EINLADUNG_DAUER = 7 * 24 * 3600 * 1000
SPERRE_VERSUCHE = 5
SPERRE_DAUER = 15 * 60 * 1000
IP_FENSTER = 15 * 60
IP_MAX = 30
KONTO_FEHL_FENSTER = 15 * 60   # weiche Grenze je Konto über alle IPs (nur im Speicher): so viele Fehlversuche je Fenster → 429
KONTO_FEHL_MAX = 50
SCRYPT_PARALLEL = 2   # höchstens so viele scrypt-Rechnungen gleichzeitig (je 128 MiB; Einheit hat MemoryMax=768M)
SCRYPT_LOGIN_RESERVE = 1   # davon bleibt mindestens so viele Plätze nur dem Login: Registrierung und Reset sind ohne Anmeldung erreichbar
SCRYPT_WARTE = 2.0    # Sekunden Wartezeit auf einen freien Platz, danach 429
KOPPEL_DAUER = 2 * 60 * 1000   # Gerät koppeln: Code gilt höchstens 2 Minuten, einmal verwendbar
KOPPEL_STELLEN = 9             # 10^9 mögliche Codes, Anzeige in Dreiergruppen („123 456 789“)
KOPPEL_IP_FENSTER = 15 * 60    # Koppel-Versuche je IP: höchstens KOPPEL_IP_MAX je Fenster
KOPPEL_IP_MAX = 10
# Globales Budget nur für FEHLversuche (richtige Einlösungen verbrauchen nichts, Raten entwertet keine Codes). Ratechance: Ein Code
# lebt 2 Minuten; in dieser Zeit passen höchstens 2 * 600 = 1200 Fehlversuche ins Budget. Bei 10^9 Codes trifft das Raten einen
# bestimmten offenen Code mit höchstens 1200 / 10^9 = 1,2 * 10^-6.
KOPPEL_FEHL_FENSTER = 60
KOPPEL_FEHL_MAX = 600
KOPPEL_ERZEUGEN_MAX = 20       # neue Codes je Konto und 15 Minuten
GERAET_LAENGE = 60             # Gerätebezeichnung aus dem User-Agent (nur gespeichert, nie als HTML ausgegeben)
GERAET_ID_LAENGE = 16          # Hash-Präfix (hex) als ID einer Gerätesitzung: nicht ratbar, verrät den Token nicht
KONTO_PRO_MINUTE = 300
SPIELE_PRO_MINUTE = 30
SPRACHE_PRO_MINUTE = 20   # PUT /ich/sprache je Konto
TEILNAHME_PRO_MINUTE = 10   # Entfernen fremder Spiele aus der eigenen Statistik
SPIELE_PRO_TAG = 200        # gespeicherte Spiele je Konto in rollierenden 24 h (gezählt in der DB, Admins ausgenommen)
WUERFE_PRO_TAG = 20000      # Speicherschutz: gespeicherte Würfe je Konto in rollierenden 24 h (ein Spiel darf bis 6000 Würfe haben)
SPIELE_TAG_DAUER = 24 * 3600 * 1000
DB_MAX_BYTES = 1024 ** 3    # darüber lehnt der Server schreibende Anfragen ab, die Nutzerdaten anlegen (507)
COOKIE = 'darts_sitzung'
# Registrierung, „Passwort vergessen“, Captcha
CODE_GUELTIG = 15 * 60 * 1000       # Mail-Code: 15 Minuten
CODE_VERSUCHE = 5                   # falsche Eingaben je Code, danach ungültig
CODE_PRUEFEN_FENSTER = 15 * 60      # Code-Eingaben je IP
CODE_PRUEFEN_IP_MAX = 20
MAIL_FENSTER = 3600                 # alle Mail-Limits zählen je Stunde
ENV_MAX = 10000                     # Obergrenze für Limits aus der Umgebung (ein Tippfehler macht ein Limit nicht wirkungslos)
def env_zahl(name, standard, minimum=1, maximum=ENV_MAX):
    """Grenzwert aus der Umgebung (DARTS_<name>). Fehlt sie, gilt der Standard. Ist sie keine Zahl oder liegt sie außerhalb von minimum..maximum,
    gilt ebenfalls der Standard, dazu eine WARNUNG auf stderr mit dem Namen der Variablen (nie mit dem Wert). Standardgrenzen 1 bis ENV_MAX (10000): ein Limit
    von 0 sperrte den Weg für alle, ein riesiges wäre keins. Die Werte des Betriebs stehen so nie im Repo: Der Schutz beruht auf den Verfahren (Budgets, Deckel,
    Captcha), nicht darauf, dass Grenzen unbekannt sind."""
    roh = os.environ.get('DARTS_' + name, '').strip()
    if not roh:
        return standard
    try:
        wert = int(roh)
    except ValueError:
        wert = None
    if wert is None or wert < minimum or (maximum is not None and wert > maximum):
        grenze = f'ab {minimum}' if maximum is None else f'von {minimum} bis {maximum}'
        sys.stderr.write(f'WARNUNG DARTS_{name} ist keine ganze Zahl {grenze}; es gilt der Standard\n')
        return standard
    return wert


REGISTRIERUNG_IP_MAX = env_zahl('REGISTRIERUNG_IP_MAX', 20)           # Registrierungen je IP und Stunde (großzügig: mehrere Spieler hinter einer NAT-Adresse)
VERGESSEN_IP_MAX = env_zahl('VERGESSEN_IP_MAX', 10)               # „Passwort vergessen“ je IP und Stunde
MAIL_JE_ADRESSE_MAX = env_zahl('MAIL_JE_ADRESSE_MAX', 3)             # Mails je Adresse (oder Benutzername) und Stunde
MAIL_GLOBAL_REGISTRIERUNG_MAX = env_zahl('MAIL_GLOBAL_REGISTRIERUNG_MAX', 150)  # SMTP-Schutz, kein Spam-Schutz: tatsächlich versendete Registrierungs-Mails insgesamt je Stunde (wie MAIL_GLOBAL_RESET_MAX). Wenige Netze füllen ihn nicht (je Netz höchstens MAIL_GRUPPE_REGISTRIERUNG_MAX). Erreicht: Warnlog einmal je Stunde und 503 für alle
MAIL_GLOBAL_RESET_MAX = env_zahl('MAIL_GLOBAL_RESET_MAX', 150)         # SMTP-Schutz, kein Spam-Schutz: tatsächlich versendete Reset-Mails an bestehende Konten insgesamt je Stunde. Normaler Bedarf (ein Verein) liegt unter 20, der Deckel also beim Siebenfachen: Er greift nur bei einem verteilten Angriff über Dutzende Netze. Unbekannte Kennungen zählen nie. Erreicht: Warnlog einmal je Stunde und 503 für alle
MAIL_WARN_SCHWELLE = env_zahl('MAIL_WARN_SCHWELLE', 100)  # Ab so vielen versendeten Mails je Zweck und Stunde loggt der Dienst einmal je Stunde eine Vorwarnung (ohne Adresse); sie sperrt nichts
MAIL_JE_DOMAIN_NETZ_MAX = env_zahl('MAIL_JE_DOMAIN_NETZ_MAX', 10)  # Versendete Mails je (Empfänger-Domain, Netz), Zweck und Stunde: eine Quelle flutet keine fremde Firma
MAIL_JE_DOMAIN_MAX = env_zahl('MAIL_JE_DOMAIN_MAX', 60)  # Versendete Mails je Empfänger-Domain über alle Netze, Zweck und Stunde. Ausgenommen: Domains mit bestätigtem Konto und große Freemailer (dort nur der globale Deckel)
FREEMAILER = frozenset({'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com', 'gmx.de', 'gmx.net',
                        'web.de', 't-online.de', 'yahoo.com', 'yahoo.de', 'posteo.de', 'mailbox.org',
                        'outlook.de', 'hotmail.de', 'live.de', 'freenet.de', 'gmx.at', 'gmx.ch', 'gmx.com', 'yahoo.co.uk', 'proton.me',
                        'protonmail.com', 'aol.com', 'online.de', '1und1.de', 'arcor.de', 'vodafone.de', 'mail.de', 'ymail.com', 'msn.com'})
DOMAIN_RE = re.compile(r'^(?=.{4,100}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$')


def env_domains(name):
    """Kommagetrennte Domains aus DARTS_<name>: klein geschrieben, ungültige Einträge entfallen (Warnung nennt nur den Namen der Variable)."""
    roh = [d.strip().lower() for d in os.environ.get('DARTS_' + name, '').split(',') if d.strip()]
    gut = frozenset(d for d in roh if DOMAIN_RE.match(d))
    if len(gut) < len(set(roh)):
        sys.stderr.write(f'WARNUNG DARTS_{name} enthält ungültige Einträge; sie gelten nicht\n')
    return gut


MAIL_DOMAINS_FREI = env_domains('MAIL_DOMAINS_FREI')   # Vom Betreiber freigeschaltete Empfänger-Domains (z. B. ein Verein): behandelt wie Freemailer, es gilt nur der globale Deckel
KONTEN_DOMAIN_SQL = "SELECT 1 FROM konten WHERE mail IS NOT NULL AND substr(mail, instr(mail, '@')) = ? LIMIT 1"   # nutzt den Index konten_maildomain (gleicher Ausdruck)
MAIL_JE_ADRESSE_GESAMT_MAX = env_zahl('MAIL_JE_ADRESSE_GESAMT_MAX', 10)  # Registrierungs-Mails je Adresse und Stunde über alle Netze (höher als MAIL_JE_ADRESSE_MAX: ein Fremder sperrt so nicht die 3 Mails je (Adresse, Netz) des Inhabers)
MAIL_JE_KONTO_RESET_MAX = env_zahl('MAIL_JE_KONTO_RESET_MAX', 10)       # Reset-Mails je Konto und Stunde über alle Netze (höher als MAIL_JE_ADRESSE_MAX: ein Fremder sperrt so nicht die 3 Mails je (Konto, Netz) des Besitzers)
# Budget je IP-Gruppe (IPv4 /24, IPv6 /48) und Stunde: Eine Quelle füllt so die globalen Budgets nie allein. Es zählt jede Anfrage dieser Art,
# egal ob Adresse oder Konto bekannt sind (kein Orakel), und vor den globalen Budgets. Darüber 429.
MAIL_GRUPPE_REGISTRIERUNG_MAX = env_zahl('MAIL_GRUPPE_REGISTRIERUNG_MAX', 15)  # ein Verein hinter einer Adresse registriert mehrere Mitglieder
MAIL_GRUPPE_RESET_MAX = env_zahl('MAIL_GRUPPE_RESET_MAX', 6)
CODE_NEU_ABSTAND = 60 * 1000        # frühestens so lange nach der Ausstellung gibt es für dieselbe Adresse einen neuen Code
CAPTCHA_PUFFER = 300                # Sekunden: verbrauchte Captchas bleiben so lange über ihren Ablauf hinaus gespeichert
# Harte Obergrenze je Zähler-Klasse im Speicher. Jede Klasse hat ihre eigene Tabelle: läuft die der Mail- oder Captcha-Wege voll,
# bleibt der Login unberührt. Ist eine Tabelle voll, bleiben neue Schlüssel draußen (Mail/Captcha/Code: 429 bzw. keine Mail; sonst
# ließen sich globale Budgets wie mail:global: verdrängen). Ausnahmen: Die Login-Tabelle verdrängt bei Überlauf den am längsten
# unbenutzten Schlüssel (VerdraengenderZaehler), damit eine Flut fremder IPs den Login nie für alle sperrt; der Schutz gegen
# Passwort-Raten liegt in der DB (fehlversuche). Die Fehlversuchs-Tabelle (kf:) lässt bei Überlauf durch (fail-open).
ZAEHLER_MAX_LOGIN = 50000           # ip:, k:, s:, pw:
ZAEHLER_MAX_FEHLVERSUCHE = 50000    # kf:
ZAEHLER_MAX_MAIL = 50000            # limits_mail (nicht verdrängend): mkc:, mail:global:, warn:; limits_ip_mail (verdrängend): reg:, pv:
# Alles, was ein Fremder mit neuen Netzen (50001 /64-Schlüssel) füllen kann, liegt in verdrängenden Tabellen: cap:, cp:, reg:, pv:, m:, ma:, mk:, md:
ZAEHLER_MAX_CODE = 50000            # cp: (Code-Eingaben ohne Captcha: eigene Tabelle, eine Flut sperrt keine Mails)
ZAEHLER_MAX_GLOBAL = 8              # kpf:*, gpf:* (globale Budgets: eigene Tabelle, kein Fremdschlüssel kann sie verdrängen oder aussperren)
ZAEHLER_MAX_CAPTCHA = 50000         # cap:
ZAEHLER_MAX_GRUPPE = 50000          # capg: und mg: (Budgets je IP-Gruppe), je eigene Tabelle; bei Überlauf verdrängt der älteste Schlüssel (LRU), nie eine Sperre für alle
ZAEHLER_AUFRAEUMEN_ABSTAND = 60.0   # Sekunden: so selten läuft die O(n)-Aufräumarbeit, wenn die Obergrenze erreicht ist
TD_FEHL_MAX = env_zahl('TD_FEHL_MAX', 20)   # Trainingsdaten: Bild-Anfragen je Konto und Stunde, die nach dem Dekodieren mit 400 oder 413 scheitern; darüber 429 vor dem Dekodieren
CAPTCHA_IP_MAX = env_zahl('CAPTCHA_IP_MAX', 60)                 # ausgegebene Captchas je IP und Stunde
# Rechenaufwand des Captchas: Die gesuchte Zahl liegt in 0..max, im Schnitt max/2 SHA-256. Gemessen mit assets/konto.js in Chromium 151
# (WebCrypto, 20 Läufe je Wert): 60000 brauchte 174 ms (Desktop), 691 ms (CPU 4x gedrosselt, Mittelklasse-Handy), 990 ms (6x).
# 120000 liegt entsprechend bei etwa 0,35 s, 1,4 s und 2 s. Je IP-Gruppe steigt max mit den Anfragen der letzten Stunde (Stufen).
CAPTCHA_MAX = env_zahl('CAPTCHA_MAX', 120000, minimum=10000, maximum=2000000)                # Stufe 0
CAPTCHA_STUFE_ABSTAND = env_zahl('CAPTCHA_STUFE_ABSTAND', 10)          # so viele Captcha-Anfragen der IP-Gruppe in der letzten Stunde je Stufe
CAPTCHA_STUFEN_MAX = env_zahl('CAPTCHA_STUFEN_MAX', 2, minimum=0, maximum=6)              # höchste Stufe: max * 2^2 (die Verdopplung je Stufe)
CAPTCHA_GRUPPE_MAX = env_zahl('CAPTCHA_GRUPPE_MAX', 300)            # ausgegebene Captchas je IP-Gruppe und Stunde; darüber 429
CAPTCHA_MIN_MS = env_zahl('CAPTCHA_MIN_MS', 3000, minimum=0, maximum=8000)               # frühestens so lange nach dem Abruf nimmt der Server ein Captcha an; früher gilt es als Bot (Antwort wie Erfolg, keine Mail)
ENV_GRENZWERTE = ('REGISTRIERUNG_IP_MAX', 'VERGESSEN_IP_MAX', 'MAIL_JE_ADRESSE_MAX', 'MAIL_GLOBAL_REGISTRIERUNG_MAX', 'MAIL_GLOBAL_RESET_MAX',
                  'MAIL_WARN_SCHWELLE', 'MAIL_JE_DOMAIN_NETZ_MAX', 'MAIL_JE_DOMAIN_MAX', 'MAIL_JE_ADRESSE_GESAMT_MAX', 'MAIL_JE_KONTO_RESET_MAX',
                  'MAIL_GRUPPE_REGISTRIERUNG_MAX', 'MAIL_GRUPPE_RESET_MAX', 'TD_FEHL_MAX', 'CAPTCHA_IP_MAX', 'CAPTCHA_MAX', 'CAPTCHA_STUFE_ABSTAND',
                  'CAPTCHA_STUFEN_MAX', 'CAPTCHA_GRUPPE_MAX', 'CAPTCHA_MIN_MS')


def grenzwerte_text():
    """Die wirksamen Grenzwerte als eine Zeile für das Startlog (nur Zahlen, nichts Geheimes)."""
    return 'Grenzwerte: ' + ' '.join(f'{n}={globals()[n]}' for n in ENV_GRENZWERTE)


HONEYPOT_FELD = 'zusatzinfo'        # unsichtbares Formularfeld (login.html): Menschen lassen es leer. Bewusst kein Name wie homepage, url, website, mail oder phone: Passwortmanager und Browser-Autofill füllen sie
CAPTCHA_GUELTIG = 20 * 60           # Sekunden
SMTP_TIMEOUT = 15
SMTP_STANDARD_VON = 'noreply@opendarts.eu'
NAME_MIN_WOERTER = 2                # voller Name: Vor- und Nachname
SPIELE = ('121', '61', 'random', 'killer', 'x01', 'cricket', 'bobs27', 'doppelrunde', 'leiter170',
          '100darts', 't20', 'halveit', 'atc', 'shanghai', 'baseball')
ROLLEN = ('admin', 'spieler')
REGISTRIERUNG_ROLLE = ROLLEN[-1]   # niedrigste Rolle, nie admin
NAME_RE = re.compile(r'^[a-z0-9][a-z0-9._-]{1,31}$')
RESERVIERTE_NAMEN = frozenset(('admin', 'administrator', 'support', 'opendarts', 'root', 'system', 'moderator'))   # kein Anzeigename bei der Registrierung (Vortäuschen von Personal)
ONLINE_KENNUNG = 'online'   # steht in spiele.gesendet_von für vom Server gewertete Online-Spiele (api/online.py nutzt das Literal), darum kein Kontoname
GAST_NAME = 'Gast'          # ersetzt Name und Konto eines Spielers, der sein Spiel aus der eigenen Statistik entfernt hat
MAIL_RE = re.compile(r'^[a-z0-9._+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+\Z')   # ASCII, nie Zeilenumbruch (Header-Injection), kein „%“ (Quellrouten-Schreibweise)
CODE_RE = re.compile(r'^[0-9]{6}\Z')
SALZ_RE = re.compile(r'^[0-9a-f]{24}\Z')
HEX64_RE = re.compile(r'^[0-9a-f]{64}\Z')
ID_RE = re.compile(r'^[A-Za-z0-9-]{8,64}$')
ZEIT_MIN = 1577836800000   # 2020-01-01
ZEIT_MAX = 4102444800000   # 2100-01-01
SCRYPT = dict(n=2 ** 17, r=8, p=1, dklen=32, maxmem=256 * 1024 * 1024)   # 128 MiB Arbeitsspeicher je Prüfung
BAENDER = (('90+', 90, 129), ('130+', 130, 169), ('170+', 170, 180))  # nicht kumulativ, Bust zählt nicht
SUMMEN = ('darts', 'punkte', 'first9_punkte', 'first9_darts', 'legs_gewonnen', 'legs_gespielt', 'sets_gewonnen',
          'sets_gespielt', 'doppel_darts', 'doppel_treffer', 'versuche', 'checks', 'darts_checks', 'marks', 'runden')
MAXIMA = ('hoechstes_finish', 'cp', 'high', 'score')


def abstand_leer():
    return {'versuche': 0, 'daneben': 0, 'daneben_cm': None, 'inkl_cm': None, 'text': '', '_summe': 0.0, '_inkl': 0.0}


def abstand_fertig(a):
    """Ø Abstand zum Doppel in cm: über die Daneben-Würfe, zusätzlich inklusive Treffer (die mit 0 zählen)."""
    a['daneben_cm'] = round(a['_summe'] / a['daneben'] / 10, 1) if a['daneben'] else None
    a['inkl_cm'] = round(a['_inkl'] / a['versuche'] / 10, 1) if a['versuche'] else None
    a['text'] = f"Ø {str(a['daneben_cm']).replace('.', ',')} CM NEBEN DEM DOPPEL" if a['daneben_cm'] is not None else ''
    del a['_summe'], a['_inkl']


class Fehler(Exception):
    def __init__(self, status, text, kopf=None):
        super().__init__(text)
        self.status, self.text, self.kopf = status, text, kopf or {}


def js(v):
    return json.dumps(v, ensure_ascii=False, separators=(',', ':'))


def jetzt():
    return int(time.time() * 1000)


_profil.binde(Fehler, jetzt)
abzeichen.binde(Fehler)


def sha(token):
    return hashlib.sha256(token.encode()).hexdigest()


def geraet_name(user_agent):
    """Gerätebezeichnung aus dem User-Agent: Steuerzeichen raus, Leerraum gekürzt, höchstens GERAET_LAENGE Zeichen. Wird nur gespeichert."""
    roh = re.sub(r'\s+', ' ', ''.join(c for c in str(user_agent or '') if c.isprintable() or c.isspace())).strip()
    return roh[:GERAET_LAENGE] or 'Unbekanntes Gerät'


# ---------- Passwörter ----------
_SCRYPT_PLAETZE = threading.BoundedSemaphore(SCRYPT_PARALLEL)
# Zusätzliche Schranke für Rechnungen ohne Anmeldung (Registrierung, Reset): sie nehmen erst hier einen Platz und dann einen aus
# _SCRYPT_PLAETZE. So belegen sie höchstens SCRYPT_PARALLEL - SCRYPT_LOGIN_RESERVE der gemeinsamen Plätze, der Login behält seinen.
# Der Login holt nur den gemeinsamen Platz, die Reihenfolge ist immer gleich: kein Deadlock.
_SCRYPT_PLAETZE_OHNE_LOGIN = threading.BoundedSemaphore(max(1, SCRYPT_PARALLEL - SCRYPT_LOGIN_RESERVE))
_DUMMY_LOCK = threading.Lock()
_DUMMY = None


def scrypt_rechnen(pw, salz, n, r, p, dklen, ohne_login=False):
    """Jede scrypt-Rechnung läuft hier durch: begrenzt den Speicher bei vielen gleichzeitigen Logins (sonst OOM-Kill des Dienstes).
    ohne_login=True für Wege ohne Anmeldung (Registrierung, Reset): sie dürfen nicht alle Plätze belegen."""
    belegt = []
    try:
        for platz in ((_SCRYPT_PLAETZE_OHNE_LOGIN, _SCRYPT_PLAETZE) if ohne_login else (_SCRYPT_PLAETZE,)):
            if not platz.acquire(timeout=SCRYPT_WARTE):
                raise Fehler(429, 'Server ausgelastet, bitte gleich noch einmal versuchen.', {'Retry-After': '5'})
            belegt.append(platz)
        return hashlib.scrypt(pw.encode(), salt=salz, n=n, r=r, p=p, dklen=dklen, maxmem=SCRYPT['maxmem'])
    finally:
        for platz in reversed(belegt):
            platz.release()


def hash_passwort(pw, ohne_login=False):
    salz = secrets.token_bytes(16)
    h = scrypt_rechnen(pw, salz, SCRYPT['n'], SCRYPT['r'], SCRYPT['p'], SCRYPT['dklen'], ohne_login)
    return f'scrypt${SCRYPT["n"]}${SCRYPT["r"]}${SCRYPT["p"]}${salz.hex()}${h.hex()}'


def dummy_hash():
    """Hash für die Prüfung ohne Konto; nur einmal erzeugt, auch bei parallelen ersten Anfragen."""
    global _DUMMY
    with _DUMMY_LOCK:
        if _DUMMY is None:
            _DUMMY = hash_passwort(secrets.token_urlsafe(12))
        return _DUMMY


def hash_veraltet(gespeichert):
    """True, wenn der Hash mit schwächeren Parametern als SCRYPT erzeugt wurde (dann beim nächsten Login neu hashen)."""
    try:
        _, n_, r_, p_, _, _ = gespeichert.split('$')
        return (int(n_), int(r_), int(p_)) != (SCRYPT['n'], SCRYPT['r'], SCRYPT['p'])
    except (ValueError, TypeError, AttributeError):
        return False


def pruefe_passwort(pw, gespeichert, ohne_login=False):
    """Vergleicht in konstanter Zeit; ohne gespeicherten Hash wird gegen einen Dummy gerechnet (gleiche Dauer).
    ohne_login=True für Wege ohne Anmeldung (Bestätigung der Registrierung): sie belegen nicht alle scrypt-Plätze."""
    if not gespeichert:
        gespeichert, echt = dummy_hash(), False
    else:
        echt = True
    try:
        _, n, r, p, salz, h = gespeichert.split('$')
        neu = scrypt_rechnen(pw, bytes.fromhex(salz), int(n), int(r), int(p), len(h) // 2, ohne_login)
        return hmac.compare_digest(neu.hex(), h) and echt
    except (ValueError, TypeError):
        return False


def passwort_ok(pw):
    if not isinstance(pw, str) or not 8 <= len(pw) <= 200:
        raise Fehler(400, 'Das Passwort muss 8 bis 200 Zeichen lang sein.')
    return pw


# ---------- Datenbank ----------
def verbinde(pfad):
    db = sqlite3.connect(pfad, timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA busy_timeout=10000')
    db.execute('PRAGMA foreign_keys=ON')
    return db


def migriere(pfad):
    ordner = os.path.dirname(os.path.abspath(pfad))
    os.makedirs(ordner, exist_ok=True)
    db = verbinde(pfad)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('CREATE TABLE IF NOT EXISTS meta(schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL)')
    zeile = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()
    stand = int(zeile['wert']) if zeile else 0
    if stand < 1:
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
    if stand < 2:
        # Zielfeld und Abstand je Wurf (Ø Abstand zum Doppel)
        db.executescript('''
        BEGIN;
        ALTER TABLE wuerfe ADD COLUMN ziel_n INTEGER;
        ALTER TABLE wuerfe ADD COLUMN ziel_m INTEGER;
        ALTER TABLE wuerfe ADD COLUMN abstand_mm REAL;
        INSERT OR REPLACE INTO meta VALUES('schema', '2');
        COMMIT;''')
    if stand < 3:
        # Fehlversuche je Konto und IP (vorher nur je Konto: Fremde konnten ein Konto dauerhaft sperren); alte Zähler verfallen
        db.executescript('''
        BEGIN;
        DROP TABLE IF EXISTS fehlversuche;
        CREATE TABLE fehlversuche(name TEXT NOT NULL, ip TEXT NOT NULL, anzahl INTEGER NOT NULL, gesperrt_bis INTEGER NOT NULL DEFAULT 0,
          zuletzt INTEGER NOT NULL, PRIMARY KEY(name, ip));
        INSERT OR REPLACE INTO meta VALUES('schema', '3');
        COMMIT;''')
    if stand < 4:
        # Gerät koppeln: kurzlebiger 9-stelliger Code je Konto (nur als HMAC gespeichert), Pfeffer liegt in meta;
        # Sitzungen bekommen Art ('login' oder 'geraet') und Gerätebezeichnung, damit gekoppelte Geräte einzeln abmeldbar sind
        db.executescript('''
        BEGIN;
        CREATE TABLE koppelcodes(konto TEXT PRIMARY KEY REFERENCES konten(name) ON DELETE CASCADE, code_hash TEXT NOT NULL UNIQUE,
          erstellt INTEGER NOT NULL, laeuft_ab INTEGER NOT NULL, benutzt INTEGER NOT NULL DEFAULT 0);
        ALTER TABLE sitzungen ADD COLUMN art TEXT NOT NULL DEFAULT 'login';
        ALTER TABLE sitzungen ADD COLUMN geraet TEXT;
        INSERT OR IGNORE INTO meta VALUES('koppel_pfeffer', '%s');
        INSERT OR REPLACE INTO meta VALUES('schema', '4');
        COMMIT;''' % secrets.token_hex(32))
    if stand < 5:
        # Mail-Adresse je Konto (eindeutig, klein geschrieben), Codes für Registrierung und Passwort vergessen, verbrauchte Captchas
        db.executescript('''
        BEGIN;
        ALTER TABLE konten ADD COLUMN mail TEXT;
        CREATE UNIQUE INDEX konten_mail ON konten(mail) WHERE mail IS NOT NULL;
        CREATE TABLE mailcodes(zweck TEXT NOT NULL, mail TEXT NOT NULL, code_hash TEXT NOT NULL, versuche INTEGER NOT NULL DEFAULT 0,
          laeuft_ab INTEGER NOT NULL, daten TEXT NOT NULL DEFAULT '{}', PRIMARY KEY(zweck, mail));
        CREATE TABLE captcha_benutzt(challenge TEXT PRIMARY KEY, laeuft_ab INTEGER NOT NULL);
        INSERT OR REPLACE INTO meta VALUES('schema', '5');
        COMMIT;''')
    # Schlüssel für Captcha-Signatur und Mail-Code-Hashes: einmal zufällig erzeugt, bleibt in der DB
    db.execute("INSERT OR IGNORE INTO meta VALUES('captcha_schluessel', ?)", (secrets.token_hex(32),))
    # Tageslimits zählen je Absender und Eingang; ohne Index liefe jede Speicherung über alle alten Spiele des Kontos
    db.execute('CREATE INDEX IF NOT EXISTS spiele_von_eingang ON spiele(gesendet_von, eingang)')
    # Domain-Ausnahme der Mail-Grenzen: „gibt es ein Konto bei dieser Domain“ ohne Tabellenscan
    db.execute("CREATE INDEX IF NOT EXISTS konten_maildomain ON konten(substr(mail, instr(mail, '@'))) WHERE mail IS NOT NULL")
    _profil.migriere(db)
    db.close()


# ---------- Mail (SMTP nur über Umgebung) ----------
def smtp_konfig():
    """Liest DARTS_SMTP_* aus der Umgebung. Fehlt etwas: 503, im Log steht nur der Variablenname (nie ein Wert)."""
    env = os.environ
    fehlt = [n for n in ('DARTS_SMTP_HOST', 'DARTS_SMTP_PORT', 'DARTS_SMTP_USER', 'DARTS_SMTP_PASS') if not env.get(n)]
    port = None
    if 'DARTS_SMTP_PORT' not in fehlt:
        try:
            port = int(env['DARTS_SMTP_PORT'])
            if not 1 <= port <= 65535:
                raise ValueError
        except ValueError:
            fehlt.append('DARTS_SMTP_PORT')
    if fehlt:
        print('Mailversand nicht eingerichtet, Umgebung unvollständig: ' + ', '.join(fehlt), file=sys.stderr)
        raise Fehler(503, 'Mailversand nicht eingerichtet.')
    return {'host': env['DARTS_SMTP_HOST'], 'port': port, 'user': env['DARTS_SMTP_USER'], 'pass': env['DARTS_SMTP_PASS'],
            'von': env.get('DARTS_SMTP_FROM') or SMTP_STANDARD_VON}


def smtp_senden(konf, an, betreff, text_, html_):
    """Eine Mail über SMTP: Port 465 = SSL, sonst STARTTLS; Zertifikat wird geprüft, Timeout gesetzt."""
    m = EmailMessage()
    m['From'], m['To'], m['Subject'] = konf['von'], an, betreff
    m['Date'], m['Message-ID'] = formatdate(localtime=False), make_msgid(domain=konf['von'].rpartition('@')[2].strip('>') or None)
    m.set_content(text_)
    m.add_alternative(html_, subtype='html')
    ctx = ssl.create_default_context()
    if konf['port'] == 465:
        smtp = smtplib.SMTP_SSL(konf['host'], konf['port'], timeout=SMTP_TIMEOUT, context=ctx)
    else:
        smtp = smtplib.SMTP(konf['host'], konf['port'], timeout=SMTP_TIMEOUT)
    try:
        if konf['port'] != 465:
            smtp.starttls(context=ctx)
        smtp.login(konf['user'], konf['pass'])
        smtp.send_message(m)
    finally:
        try:
            smtp.quit()
        except (smtplib.SMTPException, OSError):
            pass


MAIL_TEXTE = {
    'registrierung': ('Dein Code zur Registrierung', 'Willkommen bei OpenDarts.', 'Dein Code zur Registrierung:'),
    'passwort': ('Dein Code zum Zurücksetzen des Passworts', 'Du möchtest dein Passwort zurücksetzen.', 'Dein Code zum Zurücksetzen:'),
    # ohne Code: Hinweis an eine Adresse, die schon ein Konto hat (die Antwort der Registrierung bleibt für alle gleich)
    'vorhanden': ('Für diese Adresse gibt es schon ein Konto', 'Für diese Mail-Adresse gibt es schon ein Konto.',
                  'Wenn du dein Passwort vergessen hast, nutze auf der Anmeldeseite „Passwort vergessen“.'),
}


MAIL_RAHMEN = {'hallo': 'Hallo {name},', 'hinweis': 'Nicht angefordert? Ignoriere diese Mail.', 'gueltig': ('Der Code ist ', '{m} Minuten', ' gültig.')}


def mail_inhalt(zweck, anzeigename, code, basis_url, sprache='de'):
    """Betreff, Text und HTML (nur Inline-CSS; einziges Bild ist das Logo per absoluter URL). Sprache 'de' oder 'en' (texte_en.py)."""
    englisch = sprache == 'en'
    titel, einleitung, zeile = (texte_en.MAIL if englisch else MAIL_TEXTE)[zweck]
    rahmen = texte_en.MAIL_RAHMEN if englisch else MAIL_RAHMEN
    minuten = CODE_GUELTIG // 60000
    hinweis = rahmen['hinweis']
    g_anfang, g_fett, g_ende = rahmen['gueltig']
    g_fett = g_fett.format(m=minuten)
    hallo = rahmen['hallo'].format(name=anzeigename)
    if code is None:
        text_ = f'{hallo}\n\n{einleitung}\n{zeile}\n\n{hinweis}\n\nOpenDarts\n'
    else:
        text_ = f'{hallo}\n\n{einleitung}\n\n{zeile}\n\n    {code}\n\n{g_anfang}{g_fett}{g_ende}\n{hinweis}\n\nOpenDarts\n'
    zeilen_code = '' if code is None else (
        f'<tr><td align="center" style="padding:18px 0;border-top:2px solid #0c0d0f;border-bottom:2px solid #0c0d0f;'
        f'font-size:40px;line-height:44px;font-weight:bold;letter-spacing:10px;color:#e3242b;">{escape(code)}</td></tr>'
        f'<tr><td style="padding:18px 0 4px;font-size:15px;line-height:22px;color:#0c0d0f;">{escape(g_anfang)}<b style="color:#0f7a3e;">{escape(g_fett)}</b>{escape(g_ende)}</td></tr>')
    logo = escape(f'{basis_url}/assets/OpenDarts-Logo-512px.png', quote=True)
    html_ = (
        f'<!doctype html><html lang="{"en" if englisch else "de"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        f'<title>{escape(titel)}</title></head>'
        '<body style="margin:0;padding:0;background:#ffffff;">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;"><tr>'
        '<td align="center" style="padding:28px 12px;">'
        '<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" '
        'style="width:100%;max-width:480px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#0c0d0f;">'
        f'<tr><td align="center" style="padding:0 0 18px;"><img src="{logo}" width="96" height="96" alt="OpenDarts" '
        'style="display:block;border:0;width:96px;height:96px;"></td></tr>'
        '<tr><td style="height:4px;line-height:4px;font-size:0;background:#0f7a3e;">&nbsp;</td></tr>'
        f'<tr><td style="padding:24px 0 6px;font-size:26px;line-height:30px;font-weight:bold;text-transform:uppercase;color:#0c0d0f;">'
        f'{escape(titel)}<span style="color:#e3242b;">.</span></td></tr>'
        f'<tr><td style="padding:0 0 4px;font-size:16px;line-height:24px;color:#0c0d0f;">{escape(hallo)}</td></tr>'
        f'<tr><td style="padding:0 0 18px;font-size:16px;line-height:24px;color:#0c0d0f;">{escape(einleitung)} {escape(zeile)}</td></tr>'
        f'{zeilen_code}'
        f'<tr><td style="padding:{"18px" if code is None else "0"} 0 22px;font-size:15px;line-height:22px;color:#0c0d0f;">{hinweis}</td></tr>'
        '<tr><td style="padding:12px 0 0;border-top:1px solid #0c0d0f;font-size:12px;line-height:18px;letter-spacing:1px;color:#0c0d0f;">'
        'OPENDARTS</td></tr>'
        '</table></td></tr></table></body></html>')
    return f'{titel} · OpenDarts', text_, html_


def mail_pruefen(v):
    """Kleingeschriebene, ASCII-reine Adresse oder Fehler 400 (verhindert auch Zeilenumbrüche im Mail-Kopf)."""
    m = v.strip().lower() if isinstance(v, str) else ''
    if len(m) > 254 or not MAIL_RE.match(m):
        raise Fehler(400, 'Bitte eine gültige Mail-Adresse angeben.')
    return m


def mail_zaehlschluessel(mail):
    """Adresse für das Zählen der Mail-Limits: klein, ohne „+tag“ im Lokalteil (a+1@x und a+2@x sind dasselbe Postfach). Bei Gmail zusätzlich
    ohne Punkte und googlemail.com = gmail.com. Nur für den Zähler: gespeichert und versendet wird die Adresse unverändert."""
    lokal, _, domain = mail.strip().lower().partition('@')
    lokal = lokal.partition('+')[0]
    if domain in ('gmail.com', 'googlemail.com'):
        lokal, domain = lokal.replace('.', ''), 'gmail.com'
    return f'{lokal}@{domain}'


def kontoname_aus(name):
    """Voller Name → (Anzeigename, Kontoname) wie beim Login (Leerzeichen werden Punkte)."""
    if not isinstance(name, str) or len(name) > 120:
        raise Fehler(400, 'Bitte den vollen Namen angeben.')
    anzeige = ' '.join(name.split())
    if not 1 <= len(anzeige) <= 40 or any(ord(c) < 32 for c in anzeige):
        raise Fehler(400, 'Der Name darf höchstens 40 Zeichen lang sein.')
    if len(anzeige.split(' ')) < NAME_MIN_WOERTER:
        raise Fehler(400, 'Bitte Vor- und Nachnamen angeben.')
    anzeige = _profil.name_text(anzeige, 'name', 40, 1)   # wie im Profil: keine Bidi-, Zero-Width- und anderen Formatzeichen, NFC
    woerter = [w for w in re.split(r'[\s._-]+', anzeige.lower()) if w]
    teile = [re.sub(r'[._-]+', '', t) for t in anzeige.lower().split()]   # „Open-Darts Meier“ → „opendarts“
    if RESERVIERTE_NAMEN.intersection(woerter + teile) or ''.join(woerter) in RESERVIERTE_NAMEN:   # auch „Admin Meier“ und „Admin istrator“
        raise Fehler(400, 'Dieser Name ist nicht erlaubt. Bitte einen anderen Namen wählen.')
    konto = re.sub(r'\s+', '.', name.strip().lower())
    if not NAME_RE.match(konto):
        raise Fehler(400, 'Der Name darf nur die Buchstaben a bis z (ohne Umlaute), Ziffern, Punkt, Bindestrich und Unterstrich enthalten '
                          'und höchstens 32 Zeichen lang sein.')
    return anzeige, konto


# ---------- Prüfen von Eingaben ----------
def ist_int(v, lo, hi):
    return isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi


def ist_zahl(v, lo, hi):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and lo <= v <= hi


def wurf_form_ok(x, y, n, m):
    """Form eines Wurfs: Koordinaten (mm) oder None, Feld n (0 = Fehlwurf, 1-20, 25) und Ring m (0-3; Bull hat kein Triple). Auch für api/trainingsdaten.py."""
    return ((x is None or ist_zahl(x, -250, 250)) and (y is None or ist_zahl(y, -250, 250))
            and ist_int(n, 0, 25) and (n <= 20 or n == 25) and ist_int(m, 0, 3)
            and ((n == 0) == (m == 0)) and not (n == 25 and m == 3))


def text(v, feld, lo=0, hi=60):
    if not isinstance(v, str) or not lo <= len(v) <= hi or any(ord(c) < 32 for c in v):
        raise Fehler(400, f'Feld {feld} ungültig.')
    return v


def objekt(v, feld, max_bytes):
    if v is None:
        return {}
    if not isinstance(v, dict):
        raise Fehler(400, f'Feld {feld} muss ein Objekt sein.')
    roh = json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    if len(roh.encode()) > max_bytes:
        raise Fehler(413, f'Feld {feld} ist zu groß.')
    return v


def spiel_name(v):
    if v not in SPIELE:
        raise Fehler(400, 'Unbekanntes Spiel.')
    return v


def zeitwert(s, ende_des_tages=False):
    if s is None or s == '':
        return None
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', s):
        try:
            t = time.mktime(time.strptime(s, '%Y-%m-%d'))
        except ValueError:
            raise Fehler(400, 'Datum ungültig.')
        return int((t + (86400 if ende_des_tages else 0)) * 1000) - (1 if ende_des_tages else 0)
    if re.fullmatch(r'\d{1,15}', s):
        return int(s)
    raise Fehler(400, 'Zeitangabe ungültig.')


def pruefe_ergebnis(v, feld):
    v = objekt(v, feld, 4096)
    if len(v) > 60:
        raise Fehler(400, f'Feld {feld} hat zu viele Einträge.')
    for k, w in v.items():
        if not isinstance(k, str) or not 1 <= len(k) <= 40:
            raise Fehler(400, f'Feld {feld} ungültig.')
        if not (isinstance(w, bool) or ist_zahl(w, -1e9, 1e9) or (isinstance(w, str) and len(w) <= 60) or w is None):
            raise Fehler(400, f'Feld {feld}.{k} ungültig.')
    return v


def pruefe_spiel(b):
    if not isinstance(b, dict):
        raise Fehler(400, 'Body muss ein Objekt sein.')
    sid = b.get('id')
    if not isinstance(sid, str) or not ID_RE.match(sid):
        raise Fehler(400, 'Feld id ungültig.')
    spiel = spiel_name(b.get('spiel'))
    modus = text(b.get('modus', ''), 'modus', 0, 60)
    start, ende = b.get('start'), b.get('ende')
    if not ist_int(start, ZEIT_MIN, ZEIT_MAX) or not ist_int(ende, ZEIT_MIN, ZEIT_MAX) or ende < start:
        raise Fehler(400, 'Felder start/ende ungültig.')
    einst = objekt(b.get('einstellungen'), 'einstellungen', 8192)
    erg = objekt(b.get('ergebnis'), 'ergebnis', 8192)
    sp = b.get('spieler')
    if not isinstance(sp, list) or not 1 <= len(sp) <= 8:
        raise Fehler(400, 'Feld spieler braucht 1 bis 8 Einträge.')
    spieler = []
    for i, s in enumerate(sp):
        if not isinstance(s, dict):
            raise Fehler(400, f'spieler[{i}] ungültig.')
        konto = s.get('konto')
        if konto is not None and (not isinstance(konto, str) or not NAME_RE.match(konto)):
            raise Fehler(400, f'spieler[{i}].konto ungültig.')
        stufe = s.get('stufe')
        if stufe is not None and not ist_int(stufe, 0, 200):
            raise Fehler(400, f'spieler[{i}].stufe ungültig.')
        spieler.append({'name': text(s.get('name'), f'spieler[{i}].name', 1, 40), 'konto': konto, 'bot': bool(s.get('bot')),
                        'stufe': stufe, 'ergebnis': pruefe_ergebnis(s.get('ergebnis'), f'spieler[{i}].ergebnis')})
    konten = [s['konto'] for s in spieler if s['konto']]
    if len(set(konten)) != len(konten):
        raise Fehler(400, 'Ein Konto ist mehrfach eingetragen.')
    wl = b.get('wuerfe', [])
    if not isinstance(wl, list) or len(wl) > 6000:
        raise Fehler(400, 'Feld wuerfe ungültig (höchstens 6000).')
    wuerfe = []
    for i, w in enumerate(wl):
        if not isinstance(w, dict):
            raise Fehler(400, f'wuerfe[{i}] ungültig.')
        x, y, n, m = w.get('x'), w.get('y'), w.get('n'), w.get('m')
        ok = (ist_int(w.get('nr'), 0, 100000) and ist_int(w.get('spieler'), 0, len(spieler) - 1)
              and wurf_form_ok(x, y, n, m)
              and (w.get('zeit') is None or ist_int(w.get('zeit'), ZEIT_MIN, ZEIT_MAX))
              and (w.get('aufnahme') is None or ist_int(w.get('aufnahme'), 0, 100000))
              and (w.get('rest') is None or ist_int(w.get('rest'), -1000, 100000)))
        ziel, abstand = w.get('ziel'), w.get('abstand_mm')
        if ziel is not None:
            ok = ok and isinstance(ziel, dict) and ist_int(ziel.get('n'), 1, 25) and (ziel['n'] <= 20 or ziel['n'] == 25)                 and ist_int(ziel.get('m'), 1, 3) and not (ziel['n'] == 25 and ziel['m'] == 3)
        ok = ok and (abstand is None or (ziel is not None and ist_zahl(abstand, 0, 500)))
        if not ok:
            raise Fehler(400, f'wuerfe[{i}] ungültig.')
        wuerfe.append({'nr': w['nr'], 'spieler': w['spieler'], 'x': x, 'y': y, 'n': n, 'm': m,
                       'zeit': w.get('zeit') or start, 'aufnahme': w.get('aufnahme'), 'rest': w.get('rest'),
                       'check': bool(w.get('check')), 'ziel_n': ziel['n'] if ziel else None, 'ziel_m': ziel['m'] if ziel else None,
                       'abstand_mm': float(abstand) if abstand is not None else None})
    al = b.get('aufnahmen', [])
    if not isinstance(al, list) or len(al) > 2500:
        raise Fehler(400, 'Feld aufnahmen ungültig (höchstens 2500).')
    aufnahmen = []
    for i, a in enumerate(al):
        if not (isinstance(a, dict) and ist_int(a.get('spieler'), 0, len(spieler) - 1) and ist_int(a.get('nr'), 0, 100000)
                and ist_int(a.get('summe'), 0, 180) and ist_int(a.get('darts'), 0, 3)
                and (a.get('zeit') is None or ist_int(a.get('zeit'), ZEIT_MIN, ZEIT_MAX))):
            raise Fehler(400, f'aufnahmen[{i}] ungültig.')
        aufnahmen.append({'spieler': a['spieler'], 'nr': a['nr'], 'summe': a['summe'], 'darts': a['darts'],
                          'bust': bool(a.get('bust')), 'zeit': a.get('zeit') or start})
    return {'id': sid, 'spiel': spiel, 'modus': modus, 'start': start, 'ende': ende, 'einstellungen': einst,
            'ergebnis': erg, 'spieler': spieler, 'wuerfe': wuerfe, 'aufnahmen': aufnahmen}


def feldname(n, m):
    if n == 0 or m == 0:
        return 'MISS'
    if n == 25:
        return 'BULL' if m == 2 else '25'
    return {1: 'S', 2: 'D', 3: 'T'}[m] + str(n)


def baender_leer():
    return {'anzahl': 0, 'baender': {b[0]: 0 for b in BAENDER}, 'hoechste': None}


def baender_zaehlen(ziel, summe, bust):
    ziel['anzahl'] += 1
    if bust:
        return
    if ziel['hoechste'] is None or summe > ziel['hoechste']:
        ziel['hoechste'] = summe
    for name, lo, hi in BAENDER:
        if lo <= summe <= hi:
            ziel['baender'][name] += 1


def teile(a, b, faktor=1.0, stellen=2):
    return round(a / b * faktor, stellen) if b else None


# ---------- Rate-Limits im Speicher ----------
def ip_schluessel(ip):
    """Schlüssel für Zähler je IP: IPv6 als /64-Präfix (ein Anschluss hat Milliarden Adressen), sonst die Adresse selbst.
    IPv4-mapped-IPv6 (::ffff:a.b.c.d) zählt als die IPv4-Adresse, sonst hätte derselbe Client zwei Zähler."""
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    return str(ipaddress.ip_network((a, 64), strict=False)) if a.version == 6 else str(a)


def ip_gruppe(schluessel):
    """Schlüssel für Budgets je Quelle: IPv4 als /24, IPv6 als /48 (nimmt den Schlüssel aus ip_schluessel, also auch „…/64“). Ein Angreifer
    mit einem Anschluss hat viele Adressen im selben Netz; die Gruppe fasst sie zusammen. Ungültiges bleibt unverändert."""
    try:
        netz = ipaddress.ip_network(schluessel, strict=False)
    except ValueError:
        return schluessel
    return str(ipaddress.ip_network((netz.network_address, 48 if netz.version == 6 else 24), strict=False))


_LOG_SALZ = {'tag': None, 'salz': b''}   # nur im Speicher, nie in eine Datei oder Umgebung geschrieben; ein Neustart zieht ein neues Salz
_LOG_SALZ_SPERRE = threading.Lock()


def log_hash(wert):
    """Kurzer Hash für das Log statt eines Netzes oder einer Kennung: Zeilen desselben Tages lassen sich zuordnen, der Wert selbst steht nicht im Log.
    Das Salz wechselt täglich und liegt nur im Speicher."""
    tag = int(time.time() // 86400)
    with _LOG_SALZ_SPERRE:
        if _LOG_SALZ['tag'] != tag:
            _LOG_SALZ.update(tag=tag, salz=secrets.token_bytes(16))
        salz = _LOG_SALZ['salz']
    return hashlib.sha256(salz + str(wert).encode('utf-8')).hexdigest()[:10]


class Zaehler:
    def __init__(self, max_schluessel):
        self.max_schluessel = max_schluessel
        self.lock = threading.Lock()
        self.daten = {}
        self.aufgeraeumt = 0.0

    def voll(self, schluessel, fenster, maximum):
        """Prüft nur, zählt nicht mit."""
        t = time.monotonic()
        with self.lock:
            return sum(1 for x in self.daten.get(schluessel, []) if t - x < fenster) >= maximum

    def anzahl(self, schluessel, fenster):
        """Wie oft der Schlüssel im Fenster gezählt wurde (zählt nicht mit)."""
        t = time.monotonic()
        with self.lock:
            return sum(1 for x in self.daten.get(schluessel, []) if t - x < fenster)

    def erlaubt(self, schluessel, fenster, maximum):
        t = time.monotonic()
        with self.lock:
            if schluessel not in self.daten and len(self.daten) >= self.max_schluessel and not self.platz_schaffen(t):
                return False   # Speicher geschützt: neue Schlüssel bleiben draußen, bis alte verfallen sind
            liste = [x for x in self.daten.pop(schluessel, []) if t - x < fenster]   # pop + neu setzen: Schlüssel rückt ans Ende (zuletzt benutzt)
            if len(liste) >= maximum:
                self.daten[schluessel] = liste
                return False
            liste.append(t)
            self.daten[schluessel] = liste
            return True

    def platz_schaffen(self, t):
        """Nur bei voller Tabelle und höchstens einmal je ZAEHLER_AUFRAEUMEN_ABSTAND: wirft verfallene Schlüssel raus (O(n))."""
        if t - self.aufgeraeumt >= ZAEHLER_AUFRAEUMEN_ABSTAND:
            self.aufgeraeumt = t
            self.daten = {k: v for k, v in self.daten.items() if v and t - v[-1] < MAIL_FENSTER}
        return len(self.daten) < self.max_schluessel


class VerdraengenderZaehler(Zaehler):
    """Für den Login: Ist die Tabelle voll, fliegt der am längsten unbenutzte Schlüssel raus, statt den neuen abzuweisen.
    Wer IPs rotiert, bekommt ohnehin frische Zähler; der Speicher bleibt trotzdem begrenzt."""

    def platz_schaffen(self, t):
        if not super().platz_schaffen(t):
            del self.daten[next(iter(self.daten))]   # dict-Reihenfolge = Zugriffsreihenfolge (erlaubt() setzt benutzte Schlüssel ans Ende)
        return True


class App:
    @property
    def td_fehl_max(self):
        return TD_FEHL_MAX   # zur Laufzeit gelesen (Tests setzen die Konstante)

    def __init__(self, db_pfad, origins=None, basis_url=None, cookie_secure=True):
        self.db_pfad = db_pfad
        liste = list(origins or ['https://app.opendarts.eu'])
        self.origins = set(liste)
        self.basis_url = (basis_url or liste[0]).rstrip('/')
        self.cookie_secure = cookie_secure
        # Getrennte Zähler je Klasse (eigene Obergrenze): ein Überlauf bei Mail oder Captcha trifft den Login nie.
        self.limits = VerdraengenderZaehler(ZAEHLER_MAX_LOGIN)      # Login und Sitzungen: ip:, k:, s:, pw: (verdrängt, weist nie ab)
        self.limits_fehl = Zaehler(ZAEHLER_MAX_FEHLVERSUCHE)      # kf:
        self.limits_mail = Zaehler(ZAEHLER_MAX_MAIL)              # Registrierung, Passwort vergessen, Konto-Zähler und SMTP-Deckel (nie verdrängt)
        self.limits_eingabe = VerdraengenderZaehler(ZAEHLER_MAX_GRUPPE)   # m:, mk:, mdn: (je Netz; füllbar, darum verdrängend)
        self.limits_eingabe_gesamt = Zaehler(ZAEHLER_MAX_GRUPPE)   # ma:, md:, mdw: (über alle Netze; nie verdrängt, bei Überlauf zu: Mail entfällt still)
        self.limits_captcha = VerdraengenderZaehler(ZAEHLER_MAX_CAPTCHA)   # cap: (je IP; füllbar mit neuen Netzen, darum verdrängend)
        self.limits_code = VerdraengenderZaehler(ZAEHLER_MAX_CODE)         # cp: (je IP; verdrängend)
        self.limits_ip_mail = VerdraengenderZaehler(ZAEHLER_MAX_MAIL)      # reg:, pv: (je IP; verdrängend)
        self.limits_global = Zaehler(ZAEHLER_MAX_GLOBAL)          # kpf:*
        self.limits_gruppe = VerdraengenderZaehler(ZAEHLER_MAX_GRUPPE)        # capg: (Captcha-Stufe je IP-Gruppe)
        self.limits_gruppe_mail = VerdraengenderZaehler(ZAEHLER_MAX_GRUPPE)   # mg: (Mailbudget je IP-Gruppe)
        self.mail_sync = False   # Tests: Mail im Aufrufer senden; im Betrieb im Hintergrund (gleiche Antwortzeit mit und ohne Konto)
        migriere(db_pfad)
        self.online = online.Online(self, Fehler, jetzt)
        self.gast = gast.Gast(self, Fehler, lambda: jetzt())   # Lambda: die Uhr wird bei jedem Aufruf gelesen (Tests ersetzen darts_api.jetzt)
        self.trainingsdaten = trainingsdaten.Trainingsdaten(self, Fehler, lambda: jetzt(), wurf_form_ok)
        _db = self.db()
        try:
            self.online.migriere(_db)
            self.gast.migriere(_db)
            self.trainingsdaten.migriere(_db)
        finally:
            _db.close()
        db = self.db()
        try:
            zeile = db.execute("SELECT wert FROM meta WHERE schluessel='koppel_pfeffer'").fetchone()
            captcha = db.execute("SELECT wert FROM meta WHERE schluessel='captcha_schluessel'").fetchone()
        finally:
            db.close()
        if not zeile:
            raise Fehler(500, 'Der Koppel-Pfeffer fehlt in der Tabelle meta (Schlüssel koppel_pfeffer). Datenbank prüfen, nicht neu anlegen.')
        self.pfeffer = bytes.fromhex(zeile['wert'])        # nur Koppel-Codes
        self.schluessel = bytes.fromhex(captcha['wert'])   # Captcha-Signatur und Mail-Code-Hashes (bleibt vom Koppel-Pfeffer getrennt)

    def koppel_hash(self, code):
        """HMAC-SHA256 des Koppel-Codes mit dem Server-Pfeffer: in der DB steht nie der Code selbst."""
        return hmac.new(self.pfeffer, code.encode(), hashlib.sha256).hexdigest()

    def db(self):
        return verbinde(self.db_pfad)

    def speicher_pruefen(self, db):
        """Zentrale Grenze für Anfragen, die Nutzerdaten anlegen (Spiel, Ablage, Profilbild, Online-Einladung, Registrierung).
        Login, Abmelden, Passwort und Löschen rufen sie nicht auf. Größe aus SQLite selbst, keine Dateisystem-Annahmen."""
        seiten = db.execute('PRAGMA page_count').fetchone()[0]
        groesse = db.execute('PRAGMA page_size').fetchone()[0]
        if seiten * groesse >= DB_MAX_BYTES:
            raise Fehler(507, 'Speicher voll, bitte Admin informieren.')

    def spiel_einfuegen(self, db, s, gesendet_von):
        """Schreibt einen geprüften Spiel-Datensatz (Format von pruefe_spiel). Transaktion und Dublettenprüfung macht der Aufrufer."""
        kurz = [{'name': p['name'], 'konto': p['konto'], 'bot': p['bot'], 'stufe': p['stufe'],
                 'sieg': p['ergebnis'].get('sieg') is True, 'ergebnis': p['ergebnis']} for p in s['spieler']]
        db.execute('INSERT INTO spiele VALUES(?,?,?,?,?,?,?,?,?,?)',
                   (s['id'], s['spiel'], s['modus'], s['start'], s['ende'], gesendet_von, jetzt(), js(s['einstellungen']),
                    js(s['ergebnis']), js(kurz)))
        for i, p in enumerate(s['spieler']):
            if p['konto']:
                db.execute('INSERT INTO spiel_konten VALUES(?,?,?,?,?,?)',
                           (s['id'], i, p['konto'], p['name'], int(p['ergebnis'].get('sieg') is True), js(p['ergebnis'])))
        sp = s['spieler']
        db.executemany('''INSERT INTO wuerfe(spiel_id, konto, spieler_idx, spieler_name, nr, x, y, n, m, zeit, aufnahme, rest, gecheckt,
                          ziel_n, ziel_m, abstand_mm) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                       [(s['id'], sp[w['spieler']]['konto'], w['spieler'], sp[w['spieler']]['name'], w['nr'], w['x'], w['y'], w['n'],
                         w['m'], w['zeit'], w['aufnahme'], w['rest'], int(w['check']), w['ziel_n'], w['ziel_m'], w['abstand_mm'])
                        for w in s['wuerfe']])
        db.executemany('INSERT INTO aufnahmen VALUES(?,?,?,?,?,?,?,?,?)',
                       [(s['id'], sp[a['spieler']]['konto'], a['spieler'], sp[a['spieler']]['name'], a['nr'], a['summe'], a['darts'],
                         int(a['bust']), a['zeit']) for a in s['aufnahmen']])

    # ----- Captcha (Proof-of-Work nach ALTCHA-Prinzip) und Mail-Codes -----
    def signatur(self, salz, expires, ausgestellt, challenge, ip):
        """HMAC über alle Felder, fest getrennt durch „|“. Die Felder sind Hex oder Ziffern und enthalten nie „|“; die IP steht zuletzt.
        So lässt sich keine Ziffer zwischen Feldern verschieben, und das Captcha gilt nur für den /64-Schlüssel der IP.
        `ausgestellt` (Millisekunden) ist signiert: Die Mindestzeit bis zum Absenden lässt sich nicht durch ein späteres Datum umgehen."""
        return hmac.new(self.schluessel, f'v2|{salz}|{expires}|{ausgestellt}|{challenge}|{ip}'.encode(), hashlib.sha256).hexdigest()

    def captcha_erzeugen(self, ip, stufe=0):
        """Neue Aufgabe. Stufe n verdoppelt n-mal den Suchbereich (max = CAPTCHA_MAX * 2^n); die Prüfung braucht max nicht."""
        salz = secrets.token_hex(12)
        jetzt_ms = int(time.time() * 1000)
        expires = jetzt_ms // 1000 + CAPTCHA_GUELTIG
        maximum = CAPTCHA_MAX << max(0, min(stufe, CAPTCHA_STUFEN_MAX))
        zahl = secrets.randbelow(maximum + 1)
        challenge = hashlib.sha256(f'{salz}|{zahl}'.encode()).hexdigest()
        return {'algorithmus': 'SHA-256', 'salz': salz, 'expires': expires, 'ausgestellt': jetzt_ms, 'challenge': challenge, 'max': maximum,
                'warten': CAPTCHA_MIN_MS, 'signatur': self.signatur(salz, expires, jetzt_ms, challenge, ip)}

    @staticmethod
    def captcha_zu_schnell(c):
        """True, wenn das (schon geprüfte, also signierte) Captcha jünger ist als CAPTCHA_MIN_MS: ein Mensch löst und tippt nicht schneller."""
        return int(time.time() * 1000) - c['ausgestellt'] < CAPTCHA_MIN_MS

    def captcha_pruefen(self, db, c, ip):
        """Prüft Signatur (inkl. IP), Ablauf und die gefundene Zahl; verbraucht das Captcha (einmal verwendbar). Sonst 400."""
        falsch = Fehler(400, 'Captcha ungültig oder abgelaufen. Bitte die Seite neu laden.')
        if not isinstance(c, dict):
            raise falsch
        salz, expires, ausgestellt, challenge, signatur, zahl = (c.get(k) for k in ('salz', 'expires', 'ausgestellt', 'challenge', 'signatur', 'zahl'))
        if not all(isinstance(x, str) for x in (salz, challenge, signatur)) or c.get('algorithmus') != 'SHA-256':
            raise falsch
        if not ist_int(zahl, 0, CAPTCHA_MAX << CAPTCHA_STUFEN_MAX) or not ist_int(expires, 0, ZEIT_MAX // 1000) or not ist_int(ausgestellt, 0, ZEIT_MAX):
            raise falsch
        if not SALZ_RE.match(salz) or not HEX64_RE.match(challenge) or not HEX64_RE.match(signatur):
            raise falsch
        if not hmac.compare_digest(signatur, self.signatur(salz, expires, ausgestellt, challenge, ip)):
            raise falsch
        if not hmac.compare_digest(challenge, hashlib.sha256(f'{salz}|{zahl}'.encode()).hexdigest()):
            raise falsch
        jetzt_s = int(time.time())
        if expires < jetzt_s:
            raise falsch
        # Erst löschen, wenn der Ablauf sicher vorbei ist: bis dahin fängt die Tabelle Wiederholungen ab, danach der Ablauf selbst.
        db.execute('DELETE FROM captcha_benutzt WHERE laeuft_ab<?', (jetzt_s - CAPTCHA_PUFFER,))
        try:
            db.execute('INSERT INTO captcha_benutzt VALUES(?,?)', (salz, expires))   # Schlüssel ist die Challenge-ID (salz)
        except sqlite3.IntegrityError:
            raise falsch
        return True

    def konto_hash(self, konto, tag=None):
        """Kurzer, stabiler Hash einer Konto-Kennung für das Log: HMAC über Tag (UTC, JJJJ-MM-TT) und Kennung, mit einem aus dem Server-Schlüssel
        abgeleiteten Schlüssel. Er bleibt über Neustarts gleich, ist ohne den Schlüssel nicht umkehrbar, und der Admin löst ihn per
        `log-hash <name>` auf. Der Schlüssel selbst erscheint nie."""
        tag = tag or time.strftime('%Y-%m-%d', time.gmtime())
        schluessel = hmac.new(self.schluessel, b'log-hash', hashlib.sha256).digest()
        return hmac.new(schluessel, f'{tag}\0{konto}'.encode('utf-8'), hashlib.sha256).hexdigest()[:12]

    def mailcode_hash(self, zweck, mail, code):
        return hmac.new(self.schluessel, f'code\0{zweck}\0{mail}\0{code}'.encode(), hashlib.sha256).hexdigest()

    def schreib_attrappe(self, db):
        """Gleicher Schreibzugriff wie bei einem echten Code, ohne etwas zu ändern: gleiche Antwortzeit mit und ohne Konto."""
        db.execute("UPDATE meta SET wert=wert WHERE schluessel='schema'")

    def daten_geaendert(self, db, zweck, mail, daten):
        """True, wenn für Adresse und Zweck ein gültiger Code mit anderem Namen oder Anzeigenamen liegt (Tippfehler korrigiert). Das
        Passwort-Hash zählt nicht: ein Vergleich bräuchte scrypt und verriete über die Antwortzeit, ob die Adresse schon vergeben ist.
        Bei gleichem Namen ersetzt code_ausstellen den Hash (innerhalb der Wartezeit ohne neuen Code); die Bestätigung prüft das
        Passwort gegen den Hash (siehe code_einloesen)."""
        z = db.execute('SELECT daten, laeuft_ab FROM mailcodes WHERE zweck=? AND mail=?', (zweck, mail)).fetchone()
        if not z or z['laeuft_ab'] < jetzt():
            return False
        return self.ohne_hash(json.loads(z['daten'])) != self.ohne_hash(daten)

    @staticmethod
    def ohne_hash(daten):
        """Daten für den Vergleich: ohne Passwort-Hash und ohne Sprache (ein Wechsel der Sprache ist keine Korrektur und gibt keinen neuen Code)."""
        return {k: v for k, v in daten.items() if k not in ('passwort_hash', 'sprache')}

    def daten_ersetzen(self, db, zweck, mail, daten):
        """Für den Zweig „Mail-Grenze erreicht“ in registrieren: liegt ein gültiger, nicht gesperrter Code mit gleichem Namen und
        Anzeigenamen, ersetzt das zuletzt eingegebene Passwort (der Hash) nur die Daten. Kein neuer Code, keine Mail, kein
        zusätzliches scrypt (der Hash ist schon berechnet). Sonst nur die Attrappe: in jedem Zweig genau ein Schreibzugriff."""
        z = db.execute('SELECT daten, laeuft_ab, versuche FROM mailcodes WHERE zweck=? AND mail=?', (zweck, mail)).fetchone()
        if z and z['laeuft_ab'] >= jetzt() and z['versuche'] < CODE_VERSUCHE and self.ohne_hash(json.loads(z['daten'])) == self.ohne_hash(daten):
            db.execute('UPDATE mailcodes SET daten=? WHERE zweck=? AND mail=?', (json.dumps(daten, ensure_ascii=False), zweck, mail))
        else:
            self.schreib_attrappe(db)

    def code_ausstellen(self, db, zweck, mail, daten):
        """Neuer 6-stelliger Code für Adresse und Zweck; gespeichert wird nur der Hash. Gibt None zurück (kein Code, keine Mail), wenn
        der letzte Code jünger als CODE_NEU_ABSTAND ist oder schon CODE_VERSUCHE falsche Eingaben hat. Ändern sich die Daten (Tippfehler
        korrigiert), gilt die Wartezeit nicht: dann gibt es sofort einen neuen Code mit den neuen Daten. Die
        Fehlversuche bleiben über eine Neuausstellung hinweg kumuliert, bis der Code abläuft: Neuanfordern setzt sie nie zurück."""
        code = f'{secrets.randbelow(10 ** 6):06d}'
        geaendert = self.daten_geaendert(db, zweck, mail, daten)
        t = jetzt()
        db.execute('BEGIN IMMEDIATE')
        try:
            db.execute('DELETE FROM mailcodes WHERE laeuft_ab<?', (t,))   # Aufräumen: abgelaufene Codes aller Adressen
            z = db.execute('SELECT versuche, laeuft_ab FROM mailcodes WHERE zweck=? AND mail=?', (zweck, mail)).fetchone()
            if z and z['versuche'] >= CODE_VERSUCHE:
                self.schreib_attrappe(db)
                code = None
            elif z and not geaendert and t - (z['laeuft_ab'] - CODE_GUELTIG) < CODE_NEU_ABSTAND:
                # Kein neuer Code, aber das zuletzt eingegebene Passwort gilt: sonst scheitert die Bestätigung nach einer Korrektur
                db.execute('UPDATE mailcodes SET daten=? WHERE zweck=? AND mail=?', (json.dumps(daten, ensure_ascii=False), zweck, mail))
                code = None
            elif z:
                db.execute('UPDATE mailcodes SET code_hash=?, laeuft_ab=?, daten=? WHERE zweck=? AND mail=?',
                           (self.mailcode_hash(zweck, mail, code), t + CODE_GUELTIG, json.dumps(daten, ensure_ascii=False), zweck, mail))
            else:
                db.execute('INSERT INTO mailcodes VALUES(?,?,?,0,?,?)',
                           (zweck, mail, self.mailcode_hash(zweck, mail, code), t + CODE_GUELTIG, json.dumps(daten, ensure_ascii=False)))
            db.execute('COMMIT')
        except BaseException:
            if db.in_transaction:
                db.execute('ROLLBACK')
            raise
        return code

    def code_einloesen(self, db, zweck, mail, code, erwartet=None, pruefen=None):
        """Prüft den Code (höchstens 5 Versuche, 15 Minuten, einmal). Gibt die gespeicherten Daten zurück und lässt die Transaktion offen,
        damit der Aufrufer Code und Wirkung zusammen festschreibt. Immer dieselbe Fehlermeldung, egal ob es einen Code gibt.
        „erwartet“: Felder, die in den gespeicherten Daten genau so stehen müssen; stimmt eines nicht, zählt das wie ein falscher Code.
        „pruefen“: Funktion auf die gespeicherten Daten (Passwort gegen den Hash). Sie läuft erst, wenn Code und „erwartet“ passen, und
        ein False zählt ebenso als Fehlversuch: dieselbe Antwort, kein scrypt für falsche Codes. Sie rechnet in der offenen Transaktion."""
        ungueltig = Fehler(400, 'Code ungültig oder abgelaufen. Bitte einen neuen Code anfordern.')
        if not isinstance(mail, str) or not isinstance(code, str) or not CODE_RE.match(code) or not MAIL_RE.match(mail.strip().lower()):
            raise ungueltig
        mail = mail.strip().lower()
        db.execute('BEGIN IMMEDIATE')
        z = db.execute('SELECT code_hash, versuche, laeuft_ab, daten FROM mailcodes WHERE zweck=? AND mail=?', (zweck, mail)).fetchone()
        if not z or z['laeuft_ab'] < jetzt():
            if z:
                db.execute('DELETE FROM mailcodes WHERE zweck=? AND mail=?', (zweck, mail))
            db.execute('COMMIT')
            raise ungueltig
        if z['versuche'] >= CODE_VERSUCHE:   # gesperrt bis zum Ablauf (die Zeile bleibt, damit eine Neuausstellung die Zähler nicht löscht)
            db.execute('COMMIT')
            raise ungueltig
        daten = json.loads(z['daten'])
        passt = hmac.compare_digest(self.mailcode_hash(zweck, mail, code), z['code_hash'])
        passt = all(daten.get(k) == v for k, v in (erwartet or {}).items()) and passt
        if passt and pruefen is not None:
            passt = pruefen(daten)
        if passt:
            db.execute('DELETE FROM mailcodes WHERE zweck=? AND mail=?', (zweck, mail))
            return daten
        db.execute('UPDATE mailcodes SET versuche=versuche+1 WHERE zweck=? AND mail=?', (zweck, mail))
        db.execute('COMMIT')
        raise ungueltig

    def mail_verschicken(self, konf, an, zweck, anzeigename, code, sprache='de'):
        betreff, text_, html_ = mail_inhalt(zweck, anzeigename, code, self.basis_url, sprache)

        def arbeit():
            try:
                smtp_senden(konf, an, betreff, text_, html_)
            except Exception as e:   # nur Fehlerart ins Log: weder Adresse noch Zugangsdaten
                print(f'Mailversand fehlgeschlagen: {type(e).__name__}', file=sys.stderr)
            else:   # Beleg für den Versand; nur der Zweck, keine Adresse
                print(f'Mail gesendet zweck={zweck}', file=sys.stderr)
        if self.mail_sync:
            arbeit()
        else:
            threading.Thread(target=arbeit, daemon=True).start()

    # ----- Konten und Einladungen (auch für die Kommandozeile) -----
    def einladung_erzeugen(self, db, konto):
        token = secrets.token_urlsafe(32)
        t = jetzt()
        db.execute('UPDATE einladungen SET benutzt=1 WHERE konto=? AND benutzt=0', (konto,))
        db.execute('INSERT INTO einladungen VALUES(?,?,?,?,0)', (sha(token), konto, t, t + EINLADUNG_DAUER))
        return f'{self.basis_url}/login#einladung={token}'

    def zugang_widerrufen(self, db, name):
        """Gastfreigaben, Gast-Codes und offene Freund-Einladungen eines Kontos löschen. Der eine Aufruf für alle Sicherheitsereignisse
        (Passwortwechsel, Reset, Deaktivieren, Sitzungen beenden, Einladung einlösen): Beides überlebt sie nicht (wie der Koppel-Code)."""
        self.gast.widerrufen(db, name)
        _profil.einladungen_widerrufen(db, name)

    def konto_anlegen(self, name, rolle, anzeigename=None):
        if not isinstance(name, str) or not NAME_RE.match(name):
            raise Fehler(400, 'Kontoname ungültig (a-z, 0-9, . _ -, 2 bis 32 Zeichen).')
        if rolle not in ROLLEN:
            raise Fehler(400, 'Rolle muss admin oder spieler sein.')
        if name == ONLINE_KENNUNG:
            raise Fehler(400, f'Der Kontoname „{ONLINE_KENNUNG}“ ist für Online-Spiele reserviert.')
        anzeige = text(anzeigename if anzeigename else name, 'anzeigename', 1, 40)
        db = self.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM konten WHERE name=?', (name,)).fetchone():
                db.execute('ROLLBACK')
                raise Fehler(409, 'Diesen Kontonamen gibt es schon.')
            t = jetzt()
            db.execute('INSERT INTO konten(name, anzeigename, rolle, aktiv, passwort_hash, erstellt, geaendert) VALUES(?,?,?,1,NULL,?,?)',
                       (name, anzeige, rolle, t, t))
            link = self.einladung_erzeugen(db, name)
            db.execute('COMMIT')
            return link
        finally:
            db.close()

    def passwort_zuruecksetzen(self, name):
        db = self.db()
        try:
            db.execute('BEGIN IMMEDIATE')
            if not db.execute('SELECT 1 FROM konten WHERE name=?', (name,)).fetchone():
                db.execute('ROLLBACK')
                raise Fehler(404, 'Konto nicht gefunden.')
            db.execute('UPDATE konten SET passwort_hash=NULL, geaendert=? WHERE name=?', (jetzt(), name))
            db.execute('DELETE FROM sitzungen WHERE konto=?', (name,))
            db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
            self.zugang_widerrufen(db, name)   # Gastfreigaben, -codes und offene Freund-Einladungen überleben das nicht (wie der Koppel-Code)
            link = self.einladung_erzeugen(db, name)
            db.execute('COMMIT')
            return link
        finally:
            db.close()

    def sitzung_anlegen(self, db, konto, dauer=SITZUNG_DAUER, art='login', geraet=None):
        token = secrets.token_urlsafe(32)
        t = jetzt()
        db.execute('INSERT INTO sitzungen(token_hash, konto, erstellt, laeuft_ab, zuletzt, art, geraet) VALUES(?,?,?,?,?,?,?)',
                   (sha(token), konto, t, t + dauer, t, art, geraet))
        if secrets.randbelow(20) == 0:
            db.execute('DELETE FROM sitzungen WHERE laeuft_ab<?', (t,))
            db.execute('DELETE FROM einladungen WHERE laeuft_ab<?', (t - EINLADUNG_DAUER,))
        return token

    def cookie(self, token, max_age):
        teile_ = [f'{COOKIE}={token}', 'HttpOnly', 'SameSite=Lax', 'Path=/', f'Max-Age={max_age}']
        if self.cookie_secure:
            teile_.insert(2, 'Secure')
        return '; '.join(teile_)


# ---------- HTTP ----------
class Handler(BaseHTTPRequestHandler):
    server_version = 'darts-api'
    sys_version = ''
    protocol_version = 'HTTP/1.0'  # eine Anfrage je Verbindung: kein Rest-Body nach Fehlern
    timeout = 20
    app = None  # wird gesetzt
    sprache = 'de'   # je Anfrage aus X-Sprache (behandle)

    def log_message(self, fmt, *args):  # keine Query-Strings (Einladungstoken) und keine Bodies im Log
        pfad = urlsplit(self.path).path if hasattr(self, 'path') else '-'
        sys.stderr.write(f'{self.address_string()} {getattr(self, "command", "-")} {pfad} {args[1] if len(args) > 1 else ""}\n')

    def do_GET(self):
        self.behandle('GET')

    def do_POST(self):
        self.behandle('POST')

    def do_PUT(self):
        self.behandle('PUT')

    def do_DELETE(self):
        self.behandle('DELETE')

    # ----- Hilfen -----
    def antwort(self, status, daten, kopf=None):
        kopf = dict(kopf or {})
        if status >= 400 and getattr(self, 'sprache', 'de') == 'en' and isinstance(daten, dict) and isinstance(daten.get('fehler'), str):
            daten = {**daten, 'fehler': texte_en.uebersetze(daten['fehler'])}   # nur der Fehlertext, kein anderes Feld
        if isinstance(daten, (bytes, bytearray)):   # Profilbild: eigener Content-Type und Cache-Control aus kopf
            roh = bytes(daten)
            typ, cache = kopf.pop('Content-Type'), kopf.pop('Cache-Control', 'no-store')
        else:
            roh = b'' if status == 204 else json.dumps(daten, ensure_ascii=False, separators=(',', ':')).encode()
            typ, cache = 'application/json; charset=utf-8', 'no-store'
        self.send_response(status)
        self.send_header('Content-Type', typ)
        self.send_header('Cache-Control', cache)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Length', str(len(roh)))
        for k, v in kopf.items():
            for einzel in (v if isinstance(v, list) else [v]):
                self.send_header(k, einzel)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(roh)

    def ip(self):
        echt = self.client_address[0]
        if echt in ('127.0.0.1', '::1'):
            try:
                return ip_schluessel(str(ipaddress.ip_address((self.headers.get('X-Real-IP') or echt).strip())))
            except ValueError:   # ungültiger Header: nicht roh ins Protokoll und in die Zähler, sondern die echte Adresse
                pass
        return ip_schluessel(echt)

    def gruppe(self):
        """IP-Gruppe der Anfrage (IPv4 /24, IPv6 /48) für Budgets je Quelle."""
        return ip_gruppe(self.ip())

    def body_grenze(self):
        """Größte erlaubte Body-Länge: MAX_BODY, nur für die Trainingsdaten-Aufnahme (Kamerabilder) mehr. Die Route steht hier fest, nie aus dem Body."""
        pfad = urlsplit(self.path).path
        if pfad.startswith('/api/'):
            pfad = pfad[4:]
        if self.command == 'POST' and pfad == trainingsdaten.TD_PFAD:
            return trainingsdaten.TD_MAX_BODY
        return MAX_BODY

    def body(self):
        laenge = self.headers.get('Content-Length')
        if laenge is None:
            raise Fehler(411, 'Content-Length fehlt.')
        try:
            laenge = int(laenge)
        except ValueError:
            raise Fehler(400, 'Content-Length ungültig.')
        if laenge > self.body_grenze():
            raise Fehler(413, 'Anfrage zu groß.')
        roh = self.rfile.read(laenge) if laenge else b''
        try:
            if not roh:
                return {}
            daten = json.loads(roh.decode('utf-8'))
            json.dumps(daten, ensure_ascii=False).encode('utf-8')   # einzelne Surrogate (\ud800) würden später SQLite/scrypt sprengen
            return daten
        except (ValueError, RecursionError):   # ValueError umfasst Unicode-Fehler; RecursionError bei tiefer Verschachtelung
            raise Fehler(400, 'Body ist kein gültiges JSON.')

    def csrf(self, binaer=False):
        typ = (self.headers.get('Content-Type') or '').split(';')[0].strip().lower()
        if typ != ('application/octet-stream' if binaer else 'application/json'):
            raise Fehler(403, 'Content-Type application/octet-stream erforderlich.' if binaer else 'Content-Type application/json erforderlich.')
        if self.headers.get('Origin') not in self.app.origins:
            raise Fehler(403, 'Herkunft nicht erlaubt.')

    def token(self):
        roh = self.headers.get('Cookie')
        if not roh:
            return None
        try:
            c = SimpleCookie()
            c.load(roh)
        except Exception:
            return None
        m = c.get(COOKIE)
        return m.value if m and 10 <= len(m.value) <= 100 else None

    def sitzung(self, db):
        """Gibt (konto-zeile, token) zurück oder (None, None). Frischt gleitend auf."""
        tok = self.token()
        if not tok:
            return None, None
        t = jetzt()
        # Eine Gerätesitzung (dauerhaft, kann gestohlen werden) gilt nie als Admin: die Rolle wird hier einmal für alle Prüfungen entschärft
        z = db.execute('''SELECT s.token_hash, s.zuletzt, s.laeuft_ab, s.art, k.name, k.anzeigename,
                          CASE WHEN s.art='login' THEN k.rolle ELSE 'spieler' END AS rolle FROM sitzungen s JOIN konten k ON k.name=s.konto
                          WHERE s.token_hash=? AND s.laeuft_ab>? AND k.aktiv=1''', (sha(tok), t)).fetchone()
        if not z:
            return None, None
        if t - z['zuletzt'] > SITZUNG_AUFFRISCHEN:
            # Laufzeit bleibt erhalten (30 Tage oder dauerhaft = ein Jahr), gleitend verlängert
            dauerhaft = z['laeuft_ab'] - z['zuletzt'] > SITZUNG_DAUER + 24 * 3600 * 1000
            dauer = SITZUNG_DAUERHAFT if dauerhaft else SITZUNG_DAUER
            db.execute('UPDATE sitzungen SET zuletzt=?, laeuft_ab=? WHERE token_hash=?', (t, t + dauer, z['token_hash']))
            self.neues_cookie = self.app.cookie(tok, COOKIE_DAUERHAFT_S if dauerhaft else dauer // 1000)
        return z, tok

    # ----- Verteilung -----
    def behandle(self, methode):
        self.neues_cookie = None
        self.sprache = texte_en.sprache_pruefen(self.headers.get('X-Sprache'))   # nur 'de' oder 'en', nie der Rohwert
        db = None
        try:
            teile_ = urlsplit(self.path)
            pfad = teile_.path
            if pfad.startswith('/api/'):
                pfad = pfad[4:]
            elif pfad == '/api':
                pfad = '/'
            q = {k: v[0] for k, v in parse_qs(teile_.query, keep_blank_values=True).items()}
            if methode in ('POST', 'PUT', 'DELETE'):
                self.csrf(_profil.binaer(pfad, methode))
            db = self.app.db()
            status, daten, kopf = self.verteile(db, methode, pfad, q)
            kopf = kopf or {}
            if self.neues_cookie and 'Set-Cookie' not in kopf:
                kopf['Set-Cookie'] = self.neues_cookie
            self.antwort(status, daten, kopf)
        except Fehler as f:
            kopf = dict(f.kopf)
            self.antwort(f.status, {'fehler': f.text}, kopf)
        except Exception:  # nie Stacktrace nach außen
            import traceback
            traceback.print_exc(file=sys.stderr)
            try:
                self.antwort(500, {'fehler': 'Interner Fehler.'})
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

    def verteile(self, db, methode, pfad, q):
        # offen
        if pfad == '/gesund' and methode == 'GET':
            z = db.execute("SELECT wert FROM meta WHERE schluessel='schema'").fetchone()
            return 200, {'ok': True, 'schema': int(z['wert']) if z else 0}, None
        if pfad == '/login' and methode == 'POST':
            return self.login(db)
        if pfad == '/einladung' and methode == 'GET':
            return self.einladung_pruefen(db, q.get('token', ''))
        if pfad == '/einladung' and methode == 'POST':
            return self.einladung_einloesen(db)
        if pfad == '/koppeln' and methode == 'POST':
            return self.koppeln(db)

        if pfad == '/captcha' and methode == 'GET':
            return self.captcha_ausgeben()
        if pfad == '/registrieren' and methode == 'POST':
            return self.registrieren(db)
        if pfad == '/registrieren/bestaetigen' and methode == 'POST':
            return self.registrierung_bestaetigen(db)
        if pfad == '/passwort-vergessen' and methode == 'POST':
            return self.passwort_vergessen(db)
        if pfad == '/passwort-neu' and methode == 'POST':
            return self.passwort_neu(db)

        ich, tok = self.sitzung(db)
        if pfad == '/sitzung' and methode == 'GET':
            if not ich:
                raise Fehler(401, 'Nicht angemeldet.')
            return 204, None, {'X-Darts-Konto': ich['name']}
        if not ich:
            raise Fehler(401, 'Nicht angemeldet.')
        if not self.app.limits.erlaubt('k:' + ich['name'], 60, KONTO_PRO_MINUTE):
            raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
        admin = ich['rolle'] == 'admin'
        r = _profil.verteile(self, db, ich, admin, methode, pfad, q)   # Profil & Freunde (api/profil.py)
        if r is not None:
            return r
        r = abzeichen.verteile(self, db, ich, admin, methode, pfad, q)   # Abzeichen und Sammlungen (api/abzeichen.py)
        if r is not None:
            return r

        if pfad == '/online' or pfad.startswith('/online/'):
            return self.app.online.verteile(self, db, ich, methode, pfad[7:], q)
        if pfad == '/gast' or pfad.startswith('/gast/'):
            return self.app.gast.verteile(self, db, ich, methode, pfad[5:], q)
        if pfad == trainingsdaten.TD_PFAD or pfad == '/ich/trainingsdaten':
            return self.app.trainingsdaten.verteile(self, db, ich, methode, pfad, q)
        if pfad == '/logout' and methode == 'POST':
            db.execute('DELETE FROM sitzungen WHERE token_hash=?', (sha(tok),))
            db.execute('DELETE FROM koppelcodes WHERE konto=?', (ich['name'],))   # offener Code stirbt mit der Abmeldung
            db.execute('DELETE FROM gastcodes WHERE gastgeber=?', (ich['name'],))
            if ich['art'] == 'login':   # Abmelden am Gerät (Kiosk) lässt die Einladungen des Kontos stehen
                _profil.einladungen_widerrufen(db, ich['name'])
            return 200, {'ok': True}, {'Set-Cookie': self.app.cookie('', 0)}
        if pfad == '/ich' and methode == 'GET':
            return 200, {'konto': ich['name'], 'anzeigename': ich['anzeigename'], 'rolle': ich['rolle'], 'admin': admin,
                         'geraet': ich['art'] == 'geraet', **_profil.ich_extra(db, ich['name'])}, None
        if pfad == '/ich/passwort' and methode == 'PUT':
            return self.passwort_aendern(db, ich)
        if pfad == '/ich/sprache' and methode == 'PUT':
            if not self.app.limits.erlaubt('sp:' + ich['name'], 60, SPRACHE_PRO_MINUTE):   # auch gekoppelte Geräte dürfen die Sprache setzen
                raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
            return self.sprache_setzen(db, ich)
        if pfad == '/ich/koppelcode' and methode == 'POST':
            self.nur_login(ich)
            return self.koppelcode_erzeugen(db, ich)
        if pfad == '/ich/geraete' and methode == 'GET':
            return self.geraete_liste(db, ich, tok)
        if pfad == '/ich/geraete/abmelden' and methode == 'POST':
            self.nur_login(ich)
            return self.geraet_abmelden(db, ich)
        if pfad == '/konten' and methode == 'GET':
            # Die volle Mitgliederliste sehen nur Admins (Datenschutz: sonst kennt jedes Selbstregistrierte alle Namen). Alle anderen
            # bekommen das eigene Konto plus Gäste mit aktiver Freigabe (api/gast.py); andere Mitspieler speichert der Server nur als Namen.
            if admin:
                rows = db.execute('SELECT name, anzeigename FROM konten WHERE aktiv=1 ORDER BY anzeigename').fetchall()
            else:
                rows = db.execute('SELECT name, anzeigename FROM konten WHERE aktiv=1 AND name=?', (ich['name'],)).fetchall() \
                    + self.app.gast.gaeste(db, ich['name'])
            return 200, {'konten': [dict(r) for r in rows]}, None
        m = re.fullmatch(r'/(einstellungen|profil)/([a-z0-9]+)', pfad)
        if m:
            return self.ablage(db, ich, m.group(1), spiel_name(m.group(2)), methode)
        if pfad == '/spiele' and methode == 'POST':
            if not self.app.limits.erlaubt('s:' + ich['name'], 60, SPIELE_PRO_MINUTE):
                raise Fehler(429, 'Zu viele Spiele auf einmal, bitte kurz warten.', {'Retry-After': '30'})
            return self.spiel_speichern(db, ich, admin)
        if pfad == '/spiele' and methode == 'GET':
            return self.spiele_liste(db, ich, admin, q)
        m = re.fullmatch(r'/spiele/([A-Za-z0-9-]{8,64})', pfad)
        if m and methode == 'GET':
            return self.spiel_details(db, ich, admin, m.group(1))
        m = re.fullmatch(r'/spiele/([A-Za-z0-9-]{8,64})/teilnahme', pfad)
        if m and methode == 'DELETE':
            self.nur_login(ich)
            if not self.app.limits.erlaubt('st:' + ich['name'], 60, TEILNAHME_PRO_MINUTE):
                raise Fehler(429, 'Zu viele Anfragen, bitte kurz warten.', {'Retry-After': '30'})
            return self.teilnahme_entfernen(db, ich, m.group(1))
        if pfad == '/statistik' and methode == 'GET':
            return self.statistik(db, ich, admin, q)
        if pfad == '/wuerfe' and methode == 'GET':
            return self.wuerfe(db, ich, admin, q)
        if pfad.startswith('/verwaltung/'):
            if not admin:
                raise Fehler(403, 'Nur für Admins.')
            return self.verwaltung(db, ich, methode, pfad)
        bekannt = ('/gesund', '/login', '/einladung', '/captcha', '/registrieren', '/registrieren/bestaetigen', '/passwort-vergessen',
                   '/passwort-neu', '/sitzung', '/logout', '/ich', '/ich/passwort', '/ich/sprache', '/ich/koppelcode', '/ich/geraete', '/ich/geraete/abmelden',
                   '/koppeln', '/konten', '/spiele',
                   '/statistik', '/wuerfe')   # /ich/trainingsdaten und /trainingsdaten beantwortet trainingsdaten.py selbst (405)
        if pfad in bekannt or re.fullmatch(r'/(einstellungen|profil|spiele)/[^/]+|/spiele/[^/]+/teilnahme', pfad):
            raise Fehler(405, 'Methode nicht erlaubt.')
        raise Fehler(404, 'Nicht gefunden.')

    # ----- Login, Einladung, Passwort -----
    def login(self, db):
        if not self.app.limits.erlaubt('ip:' + self.ip(), IP_FENSTER, IP_MAX):
            raise Fehler(429, 'Zu viele Anmeldeversuche, bitte später erneut versuchen.', {'Retry-After': '900'})
        b = self.body()
        name = b.get('name') if isinstance(b, dict) else None
        pw = b.get('passwort') if isinstance(b, dict) else None
        if not isinstance(name, str) or not isinstance(pw, str) or len(name) > 64 or len(pw) > 200:
            raise Fehler(400, 'Name und Passwort angeben.')
        name = re.sub(r'\s+', '.', name.strip().lower())   # „Tom Muster“ meldet als tom.muster an
        k = db.execute('SELECT name, anzeigename, rolle, aktiv, passwort_hash FROM konten WHERE name=?', (name,)).fetchone()
        if not self.passwort_mit_sperre(db, name, pw, k['passwort_hash'] if k and k['aktiv'] else None):
            raise Fehler(401, 'Name oder Passwort falsch.')
        if hash_veraltet(k['passwort_hash']):
            db.execute('UPDATE konten SET passwort_hash=? WHERE name=?', (hash_passwort(pw), k['name']))
        dauer = SITZUNG_DAUERHAFT if isinstance(b, dict) and b.get('bleiben') is True else SITZUNG_DAUER
        token = self.app.sitzung_anlegen(db, k['name'], dauer)
        return 200, {'konto': k['name'], 'anzeigename': k['anzeigename'], 'rolle': k['rolle']}, \
            {'Set-Cookie': self.app.cookie(token, COOKIE_DAUERHAFT_S if dauer == SITZUNG_DAUERHAFT else dauer // 1000)}

    def passwort_mit_sperre(self, db, name, pw, gespeichert):
        """Prüft ein Passwort (Login und Passwortwechsel gleich) und zählt Fehlversuche je Konto und IP: 5 → 15 Minuten Sperre.
        Zusätzlich weiche Grenze je Konto über alle IPs (nur im Speicher). Gesperrt → 429, gleiche Rechendauer durch Dummy-Prüfung."""
        ip, t = self.ip(), jetzt()
        fv = db.execute('SELECT anzahl, gesperrt_bis FROM fehlversuche WHERE name=? AND ip=?', (name, ip)).fetchone()
        if fv and fv['gesperrt_bis'] > t:
            pruefe_passwort(pw, None)  # gleiche Dauer
            rest = max(1, (fv['gesperrt_bis'] - t) // 60000)
            raise Fehler(429, f'Zu viele Fehlversuche. Bitte in {rest} Minuten erneut versuchen.', {'Retry-After': str(rest * 60)})
        if self.app.limits_fehl.voll('kf:' + name, KONTO_FEHL_FENSTER, KONTO_FEHL_MAX):
            pruefe_passwort(pw, None)
            raise Fehler(429, 'Zu viele Fehlversuche für dieses Konto. Bitte später erneut versuchen.', {'Retry-After': str(KONTO_FEHL_FENSTER)})
        if pruefe_passwort(pw, gespeichert):
            db.execute('DELETE FROM fehlversuche WHERE name=? AND ip=?', (name, ip))
            return True
        self.app.limits_fehl.erlaubt('kf:' + name, KONTO_FEHL_FENSTER, KONTO_FEHL_MAX)   # Ergebnis egal: ist die Tabelle voll, zählt es nicht (fail-open)
        anzahl = (fv['anzahl'] if fv and fv['gesperrt_bis'] <= t and fv['anzahl'] < SPERRE_VERSUCHE else 0) + 1
        sperre = t + SPERRE_DAUER if anzahl >= SPERRE_VERSUCHE else 0
        db.execute('INSERT OR REPLACE INTO fehlversuche VALUES(?,?,?,?,?)', (name, ip, 0 if sperre else anzahl, sperre, t))
        return False

    def einladung_zeile(self, db, token):
        if not isinstance(token, str) or not 10 <= len(token) <= 100:
            return None
        return db.execute('''SELECT e.token_hash, k.name, k.anzeigename, k.rolle FROM einladungen e JOIN konten k ON k.name=e.konto
                             WHERE e.token_hash=? AND e.benutzt=0 AND e.laeuft_ab>? AND k.aktiv=1''', (sha(token), jetzt())).fetchone()

    def einladung_pruefen(self, db, token):
        if not self.app.limits.erlaubt('ip:' + self.ip(), IP_FENSTER, IP_MAX * 4):
            raise Fehler(429, 'Zu viele Versuche.')
        z = self.einladung_zeile(db, token)
        if not z:
            raise Fehler(404, 'Einladung ungültig oder abgelaufen.')
        return 200, {'konto': z['name'], 'anzeigename': z['anzeigename']}, None

    def einladung_einloesen(self, db):
        if not self.app.limits.erlaubt('ip:' + self.ip(), IP_FENSTER, IP_MAX):
            raise Fehler(429, 'Zu viele Versuche.')
        b = self.body()
        if not isinstance(b, dict):
            raise Fehler(400, 'Body ungültig.')
        pw = passwort_ok(b.get('passwort'))
        db.execute('BEGIN IMMEDIATE')
        z = self.einladung_zeile(db, b.get('token'))
        if not z:
            raise Fehler(404, 'Einladung ungültig oder abgelaufen.')
        db.execute('UPDATE einladungen SET benutzt=1 WHERE token_hash=?', (z['token_hash'],))
        db.execute('UPDATE konten SET passwort_hash=?, geaendert=? WHERE name=?', (hash_passwort(pw), jetzt(), z['name']))
        db.execute('DELETE FROM sitzungen WHERE konto=?', (z['name'],))
        db.execute('DELETE FROM koppelcodes WHERE konto=?', (z['name'],))
        self.app.zugang_widerrufen(db, z['name'])   # Gastfreigaben, -codes und offene Freund-Einladungen überleben das nicht (wie der Koppel-Code)
        token = self.app.sitzung_anlegen(db, z['name'])
        db.execute('COMMIT')
        return 200, {'konto': z['name'], 'anzeigename': z['anzeigename'], 'rolle': z['rolle']}, \
            {'Set-Cookie': self.app.cookie(token, SITZUNG_DAUER // 1000)}

    def passwort_aendern(self, db, ich):
        if not self.app.limits.erlaubt('pw:' + self.ip(), IP_FENSTER, IP_MAX):
            raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': '900'})
        b = self.body()
        if not isinstance(b, dict) or not isinstance(b.get('alt'), str):
            raise Fehler(400, 'Altes und neues Passwort angeben.')
        neu = passwort_ok(b.get('neu'))
        k = db.execute('SELECT passwort_hash FROM konten WHERE name=?', (ich['name'],)).fetchone()
        if not self.passwort_mit_sperre(db, ich['name'], b['alt'][:200], k['passwort_hash']):
            raise Fehler(403, 'Altes Passwort falsch.')
        db.execute('BEGIN IMMEDIATE')
        db.execute('UPDATE konten SET passwort_hash=?, geaendert=? WHERE name=?', (hash_passwort(neu), jetzt(), ich['name']))
        db.execute('DELETE FROM sitzungen WHERE konto=?', (ich['name'],))
        db.execute('DELETE FROM koppelcodes WHERE konto=?', (ich['name'],))
        self.app.zugang_widerrufen(db, ich['name'])   # Gastfreigaben, -codes und offene Freund-Einladungen überleben das nicht (wie der Koppel-Code)

        db.execute('UPDATE einladungen SET benutzt=1 WHERE konto=?', (ich['name'],))   # offene Einladungslinks dürfen das neue Passwort nicht überschreiben
        token = self.app.sitzung_anlegen(db, ich['name'])
        db.execute('COMMIT')
        return 200, {'ok': True}, {'Set-Cookie': self.app.cookie(token, SITZUNG_DAUER // 1000)}

    def sprache_setzen(self, db, ich):
        """Nur die eigene Sprache (Konto aus der Sitzung, nie aus dem Body). Anderes als 'de' oder 'en' → 400."""
        b = self.body_objekt()
        wert = b.get('sprache')
        if wert not in texte_en.SPRACHEN:   # auch Nicht-Texte (Listen, Zahlen) fallen hier durch
            raise Fehler(400, 'Sprache muss de oder en sein.')
        db.execute('UPDATE konten SET sprache=? WHERE name=?', (wert, ich['name']))
        return 200, {'sprache': wert}, None

    # ----- Gerät koppeln -----
    def protokoll(self, zeile):
        """Eine Zeile auf stderr im Stil von log_message. Nie Code, nie Token."""
        sys.stderr.write(zeile + '\n')

    @staticmethod
    def nur_login(ich):
        """Koppeln und Abmelden fremder Geräte bleibt der Anmeldung vorbehalten: ein gekoppeltes Gerät kann keine weiteren koppeln."""
        if ich['art'] != 'login':
            raise Fehler(403, 'Nur in einer angemeldeten Sitzung, nicht an einem gekoppelten Gerät.')

    def koppelcode_erzeugen(self, db, ich):
        """Neuer 9-stelliger Code für das angemeldete Konto. Ein neuer Code macht den alten ungültig (höchstens ein offener Code je Konto)."""
        if not self.app.limits.erlaubt('kc:' + ich['name'], IP_FENSTER, KOPPEL_ERZEUGEN_MAX):
            raise Fehler(429, 'Zu viele neue Codes, bitte etwas warten.', {'Retry-After': '300'})
        db.execute('BEGIN IMMEDIATE')
        t = jetzt()
        # Eigenen alten Code sowie abgelaufene und benutzte Codes entfernen: übrig bleiben nur gültige Codes anderer Konten
        db.execute('DELETE FROM koppelcodes WHERE konto=? OR laeuft_ab<=? OR benutzt=1', (ich['name'], t))
        for _ in range(50):
            code = f'{secrets.randbelow(10 ** KOPPEL_STELLEN):0{KOPPEL_STELLEN}d}'
            h = self.app.koppel_hash(code)
            if not db.execute('SELECT 1 FROM koppelcodes WHERE code_hash=?', (h,)).fetchone():   # der Code muss unter allen offenen eindeutig sein
                db.execute('INSERT INTO koppelcodes(konto, code_hash, erstellt, laeuft_ab) VALUES(?,?,?,?)', (ich['name'], h, t, t + KOPPEL_DAUER))
                db.execute('COMMIT')
                self.protokoll(f"koppelcode erzeugt konto={ich['name']}")
                return 200, {'code': code, 'laeuft_ab': t + KOPPEL_DAUER, 'gueltig_s': KOPPEL_DAUER // 1000}, None
        raise Fehler(500, 'Kein freier Code gefunden.')

    def koppeln(self, db):
        """Code einlösen (ohne Sitzung): ergibt eine dauerhafte Gerätesitzung wie „angemeldet bleiben“. Kein Passwort am Gerät.
        Schutz: globales Budget nur für Fehlversuche (greift es, zählt auch das IP-Limit nicht mit), Limit je IP, Einlösen atomar
        (BEGIN IMMEDIATE und UPDATE … WHERE benutzt=0 mit rowcount). Ein Fehlversuch entwertet nie einen Code."""
        if self.app.limits_global.voll('kpf:*', KOPPEL_FEHL_FENSTER, KOPPEL_FEHL_MAX):
            raise Fehler(429, 'Gerade zu viele Koppel-Versuche, bitte kurz warten.', {'Retry-After': str(KOPPEL_FEHL_FENSTER)})
        if not self.app.limits.erlaubt('kp:' + self.ip(), KOPPEL_IP_FENSTER, KOPPEL_IP_MAX):
            raise Fehler(429, 'Zu viele Versuche, bitte später erneut versuchen.', {'Retry-After': str(KOPPEL_IP_FENSTER)})
        b = self.body()
        roh = b.get('code') if isinstance(b, dict) else None
        code = re.sub(r'[\s-]+', '', roh) if isinstance(roh, str) and len(roh) <= 30 else ''   # Leerzeichen und Bindestriche stören nicht
        if not re.fullmatch(r'[0-9]{%d}' % KOPPEL_STELLEN, code):
            raise Fehler(400, f'Bitte den {KOPPEL_STELLEN}-stelligen Code eingeben.')
        h = self.app.koppel_hash(code)
        db.execute('BEGIN IMMEDIATE')
        t = jetzt()
        z = db.execute('''SELECT c.konto, k.anzeigename FROM koppelcodes c JOIN konten k ON k.name=c.konto
                          WHERE c.code_hash=? AND c.benutzt=0 AND c.laeuft_ab>? AND k.aktiv=1''', (h, t)).fetchone()
        if z and db.execute('UPDATE koppelcodes SET benutzt=1 WHERE konto=? AND code_hash=? AND benutzt=0 AND laeuft_ab>?',
                            (z['konto'], h, t)).rowcount == 1:
            token = self.app.sitzung_anlegen(db, z['konto'], SITZUNG_DAUERHAFT, 'geraet', geraet_name(self.headers.get('User-Agent')))
            db.execute('COMMIT')
            self.protokoll(f"koppeln ok konto={z['konto']} ip={self.ip()}")
            return 200, {'konto': z['konto'], 'anzeigename': z['anzeigename'], 'rolle': 'spieler'}, \
                {'Set-Cookie': self.app.cookie(token, COOKIE_DAUERHAFT_S)}
        db.execute('COMMIT')
        self.app.limits_global.erlaubt('kpf:*', KOPPEL_FEHL_FENSTER, KOPPEL_FEHL_MAX)   # nur Fehlversuche verbrauchen das globale Budget
        self.protokoll(f'koppeln fehl ip={self.ip()}')
        raise Fehler(401, 'Code falsch oder abgelaufen.')

    def geraete_liste(self, db, ich, tok):
        """Gekoppelte Geräte des eigenen Kontos. Ohne Token: ID ist ein Hash-Präfix, die Bezeichnung nur Text."""
        eigene = sha(tok)
        rows = db.execute("SELECT token_hash, geraet, erstellt, zuletzt FROM sitzungen WHERE konto=? AND art='geraet' AND laeuft_ab>? ORDER BY erstellt DESC",
                          (ich['name'], jetzt())).fetchall()
        return 200, {'geraete': [{'id': r['token_hash'][:GERAET_ID_LAENGE], 'geraet': r['geraet'] or '', 'erstellt': r['erstellt'],
                                  'zuletzt': r['zuletzt'], 'aktuell': r['token_hash'] == eigene} for r in rows]}, None

    def geraet_abmelden(self, db, ich):
        """Meldet genau eine eigene Gerätesitzung ab (nur aus einer Login-Sitzung). Fremde Konten und Login-Sitzungen sind nicht erreichbar (404)."""
        b = self.body()
        kennung = b.get('id') if isinstance(b, dict) else None
        if not isinstance(kennung, str) or not re.fullmatch(r'[0-9a-f]{%d}' % GERAET_ID_LAENGE, kennung):
            raise Fehler(400, 'Geräte-ID ungültig.')
        db.execute('BEGIN IMMEDIATE')
        treffer = db.execute("SELECT token_hash FROM sitzungen WHERE konto=? AND art='geraet' AND substr(token_hash, 1, ?)=?",
                             (ich['name'], GERAET_ID_LAENGE, kennung)).fetchall()
        if len(treffer) != 1:
            raise Fehler(404, 'Gerät nicht gefunden.')
        db.execute('DELETE FROM sitzungen WHERE token_hash=?', (treffer[0]['token_hash'],))
        db.execute('COMMIT')
        return 200, {'ok': True}, None

    # ----- Registrierung, Passwort vergessen, Captcha -----
    def captcha_ausgeben(self):
        if not self.app.limits_captcha.erlaubt('cap:' + self.ip(), MAIL_FENSTER, CAPTCHA_IP_MAX):
            raise Fehler(429, 'Zu viele Anfragen, bitte später erneut versuchen.', {'Retry-After': '600'})
        # Die Schwierigkeit steigt mit den Anfragen der IP-Gruppe in der letzten Stunde (vor dieser Anfrage gezählt): ein Angreifer mit vielen
        # Adressen im selben Netz zahlt mehr je Captcha, ein einzelner Mensch bleibt auf Stufe 0.
        schluessel = 'capg:' + self.gruppe()
        stufe = min(CAPTCHA_STUFEN_MAX, self.app.limits_gruppe.anzahl(schluessel, MAIL_FENSTER) // CAPTCHA_STUFE_ABSTAND)
        if not self.app.limits_gruppe.erlaubt(schluessel, MAIL_FENSTER, CAPTCHA_GRUPPE_MAX):
            raise Fehler(429, 'Zu viele Anfragen, bitte später erneut versuchen.', {'Retry-After': '600'})
        return 200, self.app.captcha_erzeugen(self.ip(), stufe), None

    def bot_verdacht(self, b):
        """True bei gefülltem Honeypot-Feld oder zu schnellem Absenden (Captcha jünger als CAPTCHA_MIN_MS). Nur nach erfolgreicher
        captcha_pruefen aufrufen: erst dann ist `ausgestellt` signiert. Der Aufrufer antwortet dann wie im Erfolgsfall und verschickt nichts."""
        grund = 'honeypot' if b.get(HONEYPOT_FELD) not in (None, '') else 'zu-schnell' if self.app.captcha_zu_schnell(b['captcha']) else None
        if grund:   # nur Grund und Tageshash des Netzes (log_hash), nie Netz, Adresse oder Feldinhalt
            self.protokoll(f'bot-verdacht grund={grund} gruppe={log_hash(self.gruppe())}')
        return grund is not None

    def gruppe_budget(self, zweck, maximum):
        """Zählt jede Anfrage der IP-Gruppe (bekannte wie unbekannte Adresse); voll → 429."""
        if not self.app.limits_gruppe_mail.erlaubt(f'mg:{zweck}:{self.gruppe()}', MAIL_FENSTER, maximum):
            raise Fehler(429, 'Zu viele Anfragen aus diesem Netz. Bitte später erneut versuchen.', {'Retry-After': '3600'})

    def smtp_deckel(self, zweck, maximum):
        """SMTP-Deckel je Zweck (zählt nur tatsächlich versendete Mails): erreicht → Warnlog einmal je Stunde (ohne Adresse) und 503 für alle."""
        l = self.app.limits_mail
        if MAIL_WARN_SCHWELLE and l.anzahl('mail:global:' + zweck, MAIL_FENSTER) >= MAIL_WARN_SCHWELLE \
                and l.erlaubt(f'warn:{zweck}-hoch', MAIL_FENSTER, 1):
            self.protokoll(f'WARNUNG {zweck}-menge hoch: {MAIL_WARN_SCHWELLE} Mails in der letzten Stunde (Deckel {maximum})')
        if not l.voll('mail:global:' + zweck, MAIL_FENSTER, maximum):
            return
        if l.erlaubt(f'warn:{zweck}-deckel', MAIL_FENSTER, 1):
            self.protokoll(f'WARNUNG {zweck}-deckel erreicht: {maximum} Mails in der letzten Stunde, weitere Anfragen bekommen 503')
        raise Fehler(503, 'Der Mailversand ist gerade ausgelastet. Bitte später erneut versuchen.', {'Retry-After': '900'})

    def domain_pruefen(self, db, zweck, mail):
        """Prüft (zählt nicht) die Grenzen je (Domain, Netz) und je Domain über alle Netze für eine Registrierungs-Mail. Ausgenommen sind
        große Freemailer und freigeschaltete Domains (nur der globale Deckel) und Domains mit mindestens einem Konto (Index konten_maildomain, kein Tabellenscan).
        Rückgabe (frei, domain): domain ist None bei Ausnahme. Erreicht → frei False: der Aufrufer schickt still keine Mail; Warnspur einmal je Domain,
        Zweck und Stunde (nur dann entsteht ein mdw:-Schlüssel, also höchstens so viele wie md:-Schlüssel)."""
        domain = mail.rpartition('@')[2].strip().lower()
        if domain in FREEMAILER or domain in MAIL_DOMAINS_FREI or db.execute(KONTEN_DOMAIN_SQL, ('@' + domain,)).fetchone():
            return True, None
        if not self.app.limits_eingabe.voll(f'mdn:{zweck}:{domain}:{self.gruppe()}', MAIL_FENSTER, MAIL_JE_DOMAIN_NETZ_MAX) \
                and not self.app.limits_eingabe_gesamt.voll(f'md:{zweck}:{domain}', MAIL_FENSTER, MAIL_JE_DOMAIN_MAX):
            return True, domain
        if self.app.limits_eingabe_gesamt.erlaubt(f'mdw:{zweck}:{domain}', MAIL_FENSTER, 1):   # Spur für den Betreiber, nie die Adresse
            sicher = ''.join(c for c in domain[:100] if c.isalnum() or c in '.-')
            self.protokoll(f'WARNUNG Mail-Grenze erreicht zweck={zweck} domain={sicher} (Freischaltung: DARTS_MAIL_DOMAINS_FREI)')
        return False, domain

    def gesamt_zaehlen(self, schluessel, maximum):
        """Zählt eine versendete Mail in limits_eingabe_gesamt. Neuer Schlüssel bei voller Tabelle: abgewiesen (fail closed), Logzeile einmal je Stunde (ohne Adresse)."""
        t = self.app.limits_eingabe_gesamt
        if t.erlaubt(schluessel, MAIL_FENSTER, maximum):
            return True
        if schluessel not in t.daten and self.app.limits_mail.erlaubt('warn:gesamt-voll', MAIL_FENSTER, 1):
            self.protokoll(f'WARNUNG Mail-Grenzen über alle Netze voll ({t.max_schluessel} Schlüssel): neue Adressen und Domains bekommen keine Mail, bis Einträge ablaufen')
        return False

    def konto_deckel_frei(self, konto):
        """Zählt eine Reset-Mail gegen den Konto-Deckel (über alle Netze). Erreicht: Warnlog einmal je Stunde und Konto, nur mit Hash der Konto-ID
        (nie Name oder Adresse); die Mail entfällt still. Das Konto-Opfer einer Flut aus vielen Netzen erfährt es so über das Log."""
        l = self.app.limits_mail
        if l.erlaubt('mkc:' + konto, MAIL_FENSTER, MAIL_JE_KONTO_RESET_MAX):
            return True
        if l.erlaubt('warn:mkc:' + konto, MAIL_FENSTER, 1):
            self.protokoll(f'WARNUNG konto-deckel erreicht konto={self.app.konto_hash(konto)}: {MAIL_JE_KONTO_RESET_MAX} Reset-Mails in der letzten Stunde, weitere entfallen still')
        return False

    def mail_limits(self, db, zweck, max_global, schluessel, max_gruppe, senden=True):
        """Mail-Grenzen der Registrierung. Zuerst das Budget der IP-Gruppe (zählt jede Anfrage, bekannte wie unbekannte Adresse): voll → 429.
        Dann der SMTP-Deckel (nur versendete Mails): voll → 503 für alle, mit Warnlog. Grenzen je Adresse: je (Adresse, Netz) MAX_JE_ADRESSE und
        ein höherer Deckel über alle Netze; ist eine erreicht → False: der Aufrufer schickt keine Mail und antwortet trotzdem wie im Erfolgsfall
        (kein 429, damit sich am Limit nichts ablesen lässt). Sonst zählt der Deckel hier, vor jeder Verzweigung nach bekannter oder
        unbekannter Adresse; True = Mail darf raus. senden=False (Bot-Verdacht): nur das Gruppenbudget zählt, nie ein Deckel oder Adress-Zähler;
        das Ergebnis ist immer False."""
        self.gruppe_budget(zweck, max_gruppe)
        if not senden:
            return False
        self.smtp_deckel(zweck, max_global)
        l = self.app.limits_mail
        if not self.app.limits_eingabe.erlaubt(f'm:{zweck}:{self.gruppe()}:{schluessel}', MAIL_FENSTER, MAIL_JE_ADRESSE_MAX):
            return False
        if self.app.limits_eingabe_gesamt.voll(f'ma:{zweck}:{schluessel}', MAIL_FENSTER, MAIL_JE_ADRESSE_GESAMT_MAX):
            return False
        frei, domain = self.domain_pruefen(db, zweck, schluessel)
        if not frei:
            return False
        # Erst jetzt, bei tatsächlichem Versand, zählen die Grenzen über alle Netze: Versuche ohne Mail brennen keine fremde Adresse oder Domain aus,
        # und neue Schlüssel entstehen höchstens so oft wie der SMTP-Deckel Mails zulässt.
        if not self.gesamt_zaehlen(f'ma:{zweck}:{schluessel}', MAIL_JE_ADRESSE_GESAMT_MAX):
            return False
        if domain:
            self.app.limits_eingabe.erlaubt(f'mdn:{zweck}:{domain}:{self.gruppe()}', MAIL_FENSTER, MAIL_JE_DOMAIN_NETZ_MAX)
            if not self.gesamt_zaehlen(f'md:{zweck}:{domain}', MAIL_JE_DOMAIN_MAX):
                return False
        l.erlaubt('mail:global:' + zweck, MAIL_FENSTER, max_global)
        return True

    def mail_vorbereiten(self, zweck, mail, daten, anzeigename, sprache='de'):
        """Code ausstellen, speichern und senden. Kein Code (zu früh, gesperrt) → keine Mail, gleiche Antwort."""
        db = self.app.db()
        try:
            code = self.app.code_ausstellen(db, zweck, mail, daten)
        finally:
            db.close()
        if code is not None:
            self.app.mail_verschicken(self.konf, mail, zweck, anzeigename, code, sprache)

    def body_objekt(self):
        b = self.body()
        if not isinstance(b, dict):
            raise Fehler(400, 'Body ungültig.')
        return b

    def registrieren(self, db):
        if not self.app.limits_ip_mail.erlaubt('reg:' + self.ip(), MAIL_FENSTER, REGISTRIERUNG_IP_MAX):
            raise Fehler(429, 'Zu viele Registrierungen von dieser Adresse. Bitte später erneut versuchen.', {'Retry-After': '3600'})
        self.app.speicher_pruefen(db)
        self.konf = smtp_konfig()
        b = self.body_objekt()
        anzeige, konto = kontoname_aus(b.get('name'))
        mail = mail_pruefen(b.get('mail'))
        pw = passwort_ok(b.get('passwort'))
        self.app.captcha_pruefen(db, b.get('captcha'), self.ip())
        bot = self.bot_verdacht(b)
        # Ein vergebener Benutzername wird offen gemeldet (409): Wer sich anmeldet, muss einen freien Namen wählen können, sonst ginge
        # die Registrierung nicht. Namen sind keine privaten Daten (Spiele nennen sie); die Mail-Adresse verrät die Antwort nie.
        # Bei Bot-Verdacht entfällt das: die Antwort ist immer wie im Erfolgsfall.
        if not bot and db.execute('SELECT 1 FROM konten WHERE name=?', (konto,)).fetchone():
            raise Fehler(409, 'Diesen Namen gibt es schon. Bitte melde dich an oder nutze „Passwort vergessen“.')
        pw_hash = hash_passwort(pw, ohne_login=True)   # immer rechnen: gleiche Antwortzeit, egal ob die Mail schon vergeben ist
        mail_ok = self.mail_limits(db, 'registrierung', MAIL_GLOBAL_REGISTRIERUNG_MAX, mail_zaehlschluessel(mail), MAIL_GRUPPE_REGISTRIERUNG_MAX, senden=not bot)
        if bot:   # keine Mail, kein Code, gleicher Schreibzugriff und gleiche Antwort wie sonst
            self.app.schreib_attrappe(db)
            return 200, {'ok': True}, None
        vorhanden = db.execute('SELECT anzeigename, sprache FROM konten WHERE mail=?', (mail,)).fetchone()
        daten = {'name': konto, 'anzeigename': anzeige, 'passwort_hash': pw_hash, 'sprache': self.sprache}   # Sprache der Anfrage: das Konto gibt es noch nicht
        if not mail_ok:   # Grenze je Adresse: keine Mail, Antwort wie bei Erfolg; ein offener Code mit gleichem Namen bekommt das neue Passwort
            self.app.daten_ersetzen(db, 'registrierung', mail, daten)
        elif not vorhanden:
            self.mail_vorbereiten('registrierung', mail, daten, anzeige, self.sprache)
        else:   # Antwort bleibt wie bei Erfolg; der Inhaber bekommt stattdessen einen Hinweis (in der Sprache seines Kontos)
            self.app.schreib_attrappe(db)   # gleicher Schreibzugriff wie beim Ausstellen eines Codes
            self.app.mail_verschicken(self.konf, mail, 'vorhanden', vorhanden['anzeigename'], None, texte_en.sprache_pruefen(vorhanden['sprache']))
        return 200, {'ok': True}, None   # immer dieselbe Antwort

    def code_ip_limit(self):
        if not self.app.limits_code.erlaubt('cp:' + self.ip(), CODE_PRUEFEN_FENSTER, CODE_PRUEFEN_IP_MAX):
            raise Fehler(429, 'Zu viele Eingaben, bitte später erneut versuchen.', {'Retry-After': '900'})

    def registrierung_bestaetigen(self, db):
        self.code_ip_limit()
        self.app.speicher_pruefen(db)   # vor dem Einlösen: der Code bleibt gültig, bis wieder Platz ist
        b = self.body_objekt()
        # Der Kontoname aus dem Formular muss zu den gespeicherten Daten passen: wer nur den Code aus einer Mail kennt, kann so keine
        # fremd vorbereitete Registrierung abschließen. Ein ungültiger Name zählt wie ein falscher Code.
        try:
            name = kontoname_aus(b.get('name'))[1]
        except Fehler:
            name = None
        # Das Passwort kommt aus demselben Formular wie der Name und prüft sich erst nach Code und Name gegen den gespeicherten Hash: so
        # kann niemand, der Adresse und Namen kennt, ein Konto mit eigenem Passwort vorbereiten und dem Inhaber unterschieben. Ein
        # falsches oder fehlendes Passwort zählt wie ein falscher Code (gleiche Antwort).
        pw = b.get('passwort')
        pw_ok = lambda d: isinstance(pw, str) and 8 <= len(pw) <= 200 and pruefe_passwort(pw, d.get('passwort_hash'), ohne_login=True)
        d = self.app.code_einloesen(db, 'registrierung', b.get('mail'), b.get('code'), {'name': name}, pw_ok)
        mail = b['mail'].strip().lower()
        if db.execute('SELECT 1 FROM konten WHERE name=?', (d['name'],)).fetchone():
            db.execute('COMMIT')
            raise Fehler(409, 'Diesen Namen gibt es inzwischen schon. Bitte neu registrieren oder anmelden.')
        if db.execute('SELECT 1 FROM konten WHERE mail=?', (mail,)).fetchone():
            db.execute('COMMIT')
            raise Fehler(400, 'Code ungültig oder abgelaufen. Bitte einen neuen Code anfordern.')
        t = jetzt()
        db.execute('INSERT INTO konten(name, anzeigename, rolle, aktiv, passwort_hash, erstellt, geaendert, mail, sprache) VALUES(?,?,?,1,?,?,?,?,?)',
                   (d['name'], d['anzeigename'], REGISTRIERUNG_ROLLE, d['passwort_hash'], t, t, mail, 'en' if d.get('sprache') == 'en' else None))   # Deutsch heißt „nie gewählt“ (NULL)
        token = self.app.sitzung_anlegen(db, d['name'])
        db.execute('COMMIT')
        return 200, {'konto': d['name'], 'anzeigename': d['anzeigename'], 'rolle': REGISTRIERUNG_ROLLE}, \
            {'Set-Cookie': self.app.cookie(token, SITZUNG_DAUER // 1000)}

    def passwort_vergessen(self, db):
        if not self.app.limits_ip_mail.erlaubt('pv:' + self.ip(), MAIL_FENSTER, VERGESSEN_IP_MAX):
            raise Fehler(429, 'Zu viele Anfragen von dieser Adresse. Bitte später erneut versuchen.', {'Retry-After': '3600'})
        self.konf = smtp_konfig()
        b = self.body_objekt()
        kennung = b.get('kennung')
        if not isinstance(kennung, str) or not 1 <= len(kennung.strip()) <= 254:
            raise Fehler(400, 'Bitte Benutzername oder Mail-Adresse angeben.')
        norm = kennung.strip().lower()
        name = re.sub(r'\s+', '.', norm)
        if '@' in norm:
            norm = mail_pruefen(norm)
        self.app.captcha_pruefen(db, b.get('captcha'), self.ip())
        bot = self.bot_verdacht(b)
        # Reset wird nie global begrenzt, sondern je Netz und je Konto: Das Netz-Budget zählt jede Eingabe (bekannt wie unbekannt, kein
        # Konto-Orakel). Nur der SMTP-Deckel ist global, er zählt allein tatsächlich versendete Mails und prüft vor jeder Verzweigung.
        self.gruppe_budget('reset', MAIL_GRUPPE_RESET_MAX)
        mail_ok = False
        if not bot:
            self.smtp_deckel('reset', MAIL_GLOBAL_RESET_MAX)
            mail_ok = self.app.limits_eingabe.erlaubt(f'm:reset:{self.gruppe()}:' + (mail_zaehlschluessel(norm) if '@' in norm else name),
                                                   MAIL_FENSTER, MAIL_JE_ADRESSE_MAX)   # je Eingabe und Netz: von außen nicht fremd füllbar
        k = db.execute('SELECT name, anzeigename, mail, sprache FROM konten WHERE aktiv=1 AND mail IS NOT NULL AND ' + ('mail=?' if '@' in norm else 'name=?'),
                       (norm if '@' in norm else name,)).fetchone()
        # Je Zielkonto (egal ob über Name oder Adresse angefordert) zwei Zähler: je (Konto, Netz) MAIL_JE_ADRESSE_MAX, damit ein Fremder aus
        # einem anderen Netz den Reset des Besitzers nicht sperrt, und ein Konto-Deckel über alle Netze (MAIL_JE_KONTO_RESET_MAX). Ist einer
        # voll, geht still keine Mail raus und die Antwort bleibt gleich. Der SMTP-Deckel zählt nur hier, nie für unbekannte Kennungen.
        l = self.app.limits_mail
        if mail_ok and k and self.app.limits_eingabe.erlaubt(f"mk:{k['name']}:{self.gruppe()}", MAIL_FENSTER, MAIL_JE_ADRESSE_MAX) \
                and self.konto_deckel_frei(k['name']) \
                and l.erlaubt('mail:global:reset', MAIL_FENSTER, MAIL_GLOBAL_RESET_MAX):
            self.mail_vorbereiten('passwort', k['mail'], {'konto': k['name']}, k['anzeigename'], texte_en.sprache_pruefen(k['sprache']))
        else:
            self.app.schreib_attrappe(db)   # gleicher Schreibzugriff wie beim Ausstellen eines Codes: gleiche Antwortzeit
        return 200, {'ok': True}, None   # immer dieselbe Antwort

    def passwort_neu(self, db):
        self.code_ip_limit()
        b = self.body_objekt()
        pw = passwort_ok(b.get('passwort'))
        # Erst Konto und Code prüfen (atomar, die Transaktion bleibt offen), dann hashen: ein falscher Code kostet kein scrypt.
        # Scheitert das Hashen (429 ausgelastet), rollt der Aufrufer zurück und der Code bleibt gültig.
        d = self.app.code_einloesen(db, 'passwort', b.get('mail'), b.get('code'))
        mail = b['mail'].strip().lower()
        k = db.execute('SELECT name FROM konten WHERE name=? AND mail=? AND aktiv=1', (d.get('konto'), mail)).fetchone()
        if not k:
            db.execute('COMMIT')
            raise Fehler(400, 'Code ungültig oder abgelaufen. Bitte einen neuen Code anfordern.')
        pw_hash = hash_passwort(pw, ohne_login=True)
        db.execute('UPDATE konten SET passwort_hash=?, geaendert=? WHERE name=?', (pw_hash, jetzt(), k['name']))
        db.execute('DELETE FROM sitzungen WHERE konto=?', (k['name'],))
        db.execute('DELETE FROM koppelcodes WHERE konto=?', (k['name'],))   # ein offener Koppel-Code darf den Reset nicht überleben
        self.app.zugang_widerrufen(db, k['name'])   # Gastfreigaben, -codes und offene Freund-Einladungen überleben das nicht (wie der Koppel-Code)
        db.execute('DELETE FROM fehlversuche WHERE name=?', (k['name'],))
        db.execute('UPDATE einladungen SET benutzt=1 WHERE konto=?', (k['name'],))   # offene Einladungslinks dürfen das neue Passwort nicht überschreiben
        db.execute('COMMIT')
        return 200, {'ok': True, 'konto': k['name']}, None

    # ----- Verwaltung -----
    def verwaltung(self, db, ich, methode, pfad):
        if pfad == '/verwaltung/konten' and methode == 'GET':
            rows = db.execute('''SELECT k.name, k.anzeigename, k.rolle, k.aktiv, k.passwort_hash IS NOT NULL AS passwort_gesetzt, k.erstellt,
                                 (SELECT MAX(zuletzt) FROM sitzungen s WHERE s.konto=k.name) AS letzte_sitzung
                                 FROM konten k ORDER BY k.name''').fetchall()
            urls = _profil.bild_urls(db)
            return 200, {'konten': [{**dict(r), 'aktiv': bool(r['aktiv']), 'passwort_gesetzt': bool(r['passwort_gesetzt']),
                                     'bild': urls.get(r['name'])} for r in rows]}, None
        if pfad == '/verwaltung/konten' and methode == 'POST':
            b = self.body()
            if not isinstance(b, dict):
                raise Fehler(400, 'Body ungültig.')
            link = self.app.konto_anlegen(b.get('name'), b.get('rolle'), b.get('anzeigename'))
            return 201, {'konto': b.get('name'), 'einladung': link}, None
        m = re.fullmatch(r'/verwaltung/konten/([a-z0-9._-]{2,32})', pfad)
        if m and methode == 'PUT':
            name = m.group(1)
            b = self.body()
            if not isinstance(b, dict):
                raise Fehler(400, 'Body ungültig.')
            db.execute('BEGIN IMMEDIATE')
            k = db.execute('SELECT name, rolle, aktiv FROM konten WHERE name=?', (name,)).fetchone()
            if not k:
                raise Fehler(404, 'Konto nicht gefunden.')
            rolle = b.get('rolle', k['rolle'])
            if rolle not in ROLLEN:
                raise Fehler(400, 'Rolle muss admin oder spieler sein.')
            aktiv = b.get('aktiv', bool(k['aktiv']))
            if not isinstance(aktiv, bool):
                raise Fehler(400, 'Feld aktiv muss bool sein.')
            if k['rolle'] == 'admin' and (rolle != 'admin' or not aktiv):
                andere = db.execute("SELECT COUNT(*) FROM konten WHERE rolle='admin' AND aktiv=1 AND name<>?", (name,)).fetchone()[0]
                if andere == 0:
                    raise Fehler(409, 'Der letzte aktive Admin kann nicht entfernt werden.')
            t = jetzt()
            if 'anzeigename' in b:
                db.execute('UPDATE konten SET anzeigename=? WHERE name=?', (text(b['anzeigename'], 'anzeigename', 1, 40), name))
            db.execute('UPDATE konten SET rolle=?, aktiv=?, geaendert=? WHERE name=?', (rolle, int(aktiv), t, name))
            if not aktiv:
                db.execute('DELETE FROM sitzungen WHERE konto=?', (name,))
                db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
                self.app.zugang_widerrufen(db, name)   # Gastfreigaben, -codes und offene Freund-Einladungen überleben das nicht (wie der Koppel-Code)
            antwort = {'konto': name}
            if b.get('sitzungen_beenden') is True:   # verlorenes Gerät: überall abmelden, Passwort bleibt
                db.execute('DELETE FROM sitzungen WHERE konto=?', (name,))
                db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
                self.app.zugang_widerrufen(db, name)   # Gastfreigaben, -codes und offene Freund-Einladungen überleben das nicht (wie der Koppel-Code)
                antwort['sitzungen_beendet'] = True
            if b.get('passwort_zuruecksetzen') is True:
                db.execute('UPDATE konten SET passwort_hash=NULL WHERE name=?', (name,))
                db.execute('DELETE FROM sitzungen WHERE konto=?', (name,))
                db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
                self.app.zugang_widerrufen(db, name)   # Gastfreigaben, -codes und offene Freund-Einladungen überleben das nicht (wie der Koppel-Code)
                antwort['einladung'] = self.app.einladung_erzeugen(db, name)
            db.execute('COMMIT')
            return 200, antwort, None
        raise Fehler(404, 'Nicht gefunden.')

    # ----- Einstellungen und Profil -----
    def ablage(self, db, ich, art, spiel, methode):
        tabelle = 'einstellungen' if art == 'einstellungen' else 'profile'
        if methode == 'GET':
            z = db.execute(f'SELECT daten, geaendert FROM {tabelle} WHERE konto=? AND spiel=?', (ich['name'], spiel)).fetchone()
            return 200, {'daten': json.loads(z['daten']) if z else None, 'geaendert': z['geaendert'] if z else None}, None
        if methode != 'PUT':
            raise Fehler(405, 'Methode nicht erlaubt.')
        self.app.speicher_pruefen(db)
        b = objekt(self.body(), art, 16384)
        if art == 'profil':
            db.execute('BEGIN IMMEDIATE')
            z = db.execute('SELECT daten FROM profile WHERE konto=? AND spiel=?', (ich['name'], spiel)).fetchone()
            alt = json.loads(z['daten']) if z else {}
            reset = b.pop('reset', False) is True
            neu = dict(alt)
            for k, v in b.items():
                if v is None:
                    neu.pop(k, None)
                elif k in ('high', 'cp') and not reset:
                    if not ist_zahl(v, -1e9, 1e9):
                        raise Fehler(400, f'Feld {k} muss eine Zahl sein.')
                    neu[k] = max(v, alt.get(k, v)) if ist_zahl(alt.get(k), -1e9, 1e9) else v
                else:
                    neu[k] = v
            b = objekt(neu, art, 16384)
        t = jetzt()
        db.execute(f'INSERT OR REPLACE INTO {tabelle} VALUES(?,?,?,?)',
                   (ich['name'], spiel, json.dumps(b, ensure_ascii=False, separators=(',', ':')), t))
        if db.in_transaction:
            db.execute('COMMIT')
        return 200, {'daten': b, 'geaendert': t}, None

    # ----- Spiele -----
    def spiel_speichern(self, db, ich, admin):
        s = pruefe_spiel(self.body())
        konten = [p['konto'] for p in s['spieler'] if p['konto']]
        if not admin and ich['name'] not in konten:
            raise Fehler(403, 'Nur beteiligte Konten oder Admins dürfen ein Spiel senden.')
        if not admin:   # fremde Mitspieler nur als Name speichern, damit niemand deren Statistik fälscht (Ausnahme: Gast-Freigabe, die beim Spielstart galt; Kulanz siehe gast.py)
            for p_ in s['spieler']:
                if p_['konto'] and p_['konto'] != ich['name'] and not self.app.gast.freigegeben(db, ich['name'], p_['konto'], s['start']):
                    p_['konto'] = None
            konten = [p_['konto'] for p_ in s['spieler'] if p_['konto']]
        if db.execute('SELECT 1 FROM online_matches WHERE id=?', (s['id'],)).fetchone():   # Online-Matches wertet der Server selbst
            raise Fehler(409, 'Online-Matches werden vom Server gewertet.')
        self.app.speicher_pruefen(db)
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT 1 FROM spiele WHERE id=?', (s['id'],)).fetchone():
            db.execute('ROLLBACK')
            return 200, {'id': s['id'], 'neu': False}, None
        if not admin and (self.spiele_heute(db, ich['name']) >= SPIELE_PRO_TAG
                          or self.wuerfe_heute(db, ich['name']) + len(s['wuerfe']) > WUERFE_PRO_TAG):
            raise Fehler(429, 'Tageslimit für gespeicherte Spiele erreicht.', {'Retry-After': '3600'})
        for k in konten:
            if not db.execute('SELECT 1 FROM konten WHERE name=? AND aktiv=1', (k,)).fetchone():
                raise Fehler(400, f'Konto {k} gibt es nicht.')
        self.app.spiel_einfuegen(db, s, ich['name'])
        db.execute('COMMIT')
        return 201, {'id': s['id'], 'neu': True}, None

    @staticmethod
    def spiele_heute(db, konto):
        """Vom Konto selbst gesendete Spiele der letzten 24 h. `eingang` ist die Serverzeit (nicht vom Client);
        der Index spiele_von_eingang hält die Suche auf diese 24 h begrenzt, auch bei vielen alten Spielen."""
        return db.execute('SELECT COUNT(*) FROM spiele WHERE gesendet_von=? AND eingang>?',
                          (konto, jetzt() - SPIELE_TAG_DAUER)).fetchone()[0]

    @staticmethod
    def wuerfe_heute(db, konto):
        """Würfe der vom Konto selbst gesendeten Spiele der letzten 24 h. Zeitbasis ist `spiele.eingang` (Serverzeit), nie `wuerfe.zeit` (vom Client)."""
        return db.execute('''SELECT COUNT(*) FROM wuerfe WHERE spiel_id IN (
                               SELECT id FROM spiele WHERE gesendet_von=? AND eingang>?)''',
                          (konto, jetzt() - SPIELE_TAG_DAUER)).fetchone()[0]

    def ziel_konto(self, ich, admin, q):
        k = q.get('konto') or ich['name']
        if k != ich['name'] and not admin:
            raise Fehler(403, 'Fremde Konten nur für Admins.')
        if not NAME_RE.match(k):
            raise Fehler(400, 'Konto ungültig.')
        return k

    def filter(self, q, spalte='s.start', tabelle='s'):
        bed, par = [], []
        if q.get('spiel'):
            bed.append(f'{tabelle}.spiel=?')
            par.append(spiel_name(q['spiel']))
        von, bis = zeitwert(q.get('von')), zeitwert(q.get('bis'), True)
        if von is not None:
            bed.append(f'{spalte}>=?')
            par.append(von)
        if bis is not None:
            bed.append(f'{spalte}<=?')
            par.append(bis)
        return bed, par, von, bis

    def zahl_param(self, q, name, std, hi):
        v = q.get(name)
        if v in (None, ''):
            return std
        if not re.fullmatch(r'\d{1,7}', v):
            raise Fehler(400, f'{name} ungültig.')
        return min(int(v), hi)

    def spiele_liste(self, db, ich, admin, q):
        bed, par, _, _ = self.filter(q)
        if admin and not q.get('konto'):
            pass
        else:
            k = self.ziel_konto(ich, admin, q)
            bed.append('s.id IN (SELECT spiel_id FROM spiel_konten WHERE konto=?)')
            par.append(k)
        limit, offset = self.zahl_param(q, 'limit', 100, 500), self.zahl_param(q, 'offset', 0, 10 ** 7)
        sql = 'SELECT id, spiel, modus, start, ende, gesendet_von, spieler FROM spiele s'
        if bed:
            sql += ' WHERE ' + ' AND '.join(bed)
        rows = db.execute(sql + ' ORDER BY s.start DESC LIMIT ? OFFSET ?', par + [limit, offset]).fetchall()
        aus = []
        for r in rows:
            d = dict(r)
            d['spieler'] = [{k: p[k] for k in ('name', 'konto', 'bot', 'stufe', 'sieg')} for p in json.loads(d['spieler'])]
            aus.append(d)
        return 200, {'spiele': aus}, None

    def spiel_details(self, db, ich, admin, sid):
        r = db.execute('SELECT * FROM spiele WHERE id=?', (sid,)).fetchone()
        if not r or (not admin and not db.execute('SELECT 1 FROM spiel_konten WHERE spiel_id=? AND konto=?',
                                                  (sid, ich['name'])).fetchone()):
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

    def teilnahme_entfernen(self, db, ich, sid):
        """Nimmt ein von anderen gesendetes Spiel aus der eigenen Statistik. Das Spiel bleibt für den Absender unverändert, nur der
        eigene Name und das eigene Konto werden darin zu „Gast“. Immer das eigene Konto, auch für Admins: Dritte können nichts entfernen."""
        konto = ich['name']
        db.execute('BEGIN IMMEDIATE')
        z = db.execute('''SELECT s.gesendet_von, s.spieler FROM spiel_konten sk JOIN spiele s ON s.id=sk.spiel_id
                          WHERE sk.spiel_id=? AND sk.konto=?''', (sid, konto)).fetchone()
        if not z:
            db.execute('ROLLBACK')
            raise Fehler(404, 'Spiel nicht gefunden.')   # fremd, nicht vorhanden und schon entfernt sehen gleich aus
        if z['gesendet_von'] in (konto, ONLINE_KENNUNG):
            db.execute('ROLLBACK')
            raise Fehler(409, 'Eigene und Online-Spiele lassen sich nicht entfernen.')
        spieler = [{**p, 'konto': None, 'name': GAST_NAME} if p.get('konto') == konto else p for p in json.loads(z['spieler'])]
        db.execute('UPDATE spiele SET spieler=? WHERE id=?', (js(spieler), sid))
        db.execute('DELETE FROM spiel_konten WHERE spiel_id=? AND konto=?', (sid, konto))
        for tabelle in ('wuerfe', 'aufnahmen'):
            db.execute(f'UPDATE {tabelle} SET konto=NULL, spieler_name=? WHERE spiel_id=? AND konto=?', (GAST_NAME, sid, konto))
        if not db.execute('SELECT 1 FROM spiel_konten WHERE spiel_id=?', (sid,)).fetchone():
            db.execute('DELETE FROM spiele WHERE id=?', (sid,))   # nur ein Admin ohne eigene Teilnahme sendet so; CASCADE räumt Würfe und Aufnahmen
        db.execute('COMMIT')
        self.protokoll(f'teilnahme entfernt konto={konto} spiel={sid}')
        return 204, None, None

    def statistik(self, db, ich, admin, q):
        konto = self.ziel_konto(ich, admin, q)
        bed, par, von, bis = self.filter(q)
        wo = ' AND '.join(['sk.konto=?'] + bed)
        rows = db.execute(f'''SELECT s.spiel, s.start, sk.sieg, sk.ergebnis FROM spiel_konten sk JOIN spiele s ON s.id=sk.spiel_id
                              WHERE {wo} ORDER BY s.start''', [konto] + par).fetchall()
        gesamt = {'spiele': 0, 'siege': 0, 'darts': 0, 'wuerfe': 0, 'doppel': {'treffer': 0, 'darts': 0, 'text': ''},
                  'felder': {}, 'aufnahmen': baender_leer()}
        je = {}
        tage = {}
        for r in rows:
            e = json.loads(r['ergebnis'])
            g = je.setdefault(r['spiel'], {'spiele': 0, 'siege': 0, 'summen': {}, 'maxima': {}, 'score_summe': 0, 'score_anzahl': 0,
                                           'aufnahmen': baender_leer()})
            g['spiele'] += 1
            g['siege'] += r['sieg']
            gesamt['spiele'] += 1
            gesamt['siege'] += r['sieg']
            for k in SUMMEN:
                if ist_zahl(e.get(k), -1e9, 1e9):
                    g['summen'][k] = g['summen'].get(k, 0) + e[k]
            for k in MAXIMA:
                if ist_zahl(e.get(k), -1e9, 1e9):
                    g['maxima'][k] = max(g['maxima'].get(k, e[k]), e[k])
            if ist_zahl(e.get('score'), -1e9, 1e9):
                g['score_summe'] += e['score']
                g['score_anzahl'] += 1
            darts = e.get('darts') if ist_zahl(e.get('darts'), 0, 1e9) else 0
            gesamt['darts'] += darts
            gesamt['doppel']['treffer'] += e.get('doppel_treffer') if ist_zahl(e.get('doppel_treffer'), 0, 1e9) else 0
            gesamt['doppel']['darts'] += e.get('doppel_darts') if ist_zahl(e.get('doppel_darts'), 0, 1e9) else 0
            tag = time.strftime('%Y-%m-%d', time.localtime(r['start'] / 1000))
            t = tage.setdefault(tag, {'tag': tag, 'spiele': 0, 'darts': 0, 'punkte': 0, 'pdarts': 0})
            t['spiele'] += 1
            t['darts'] += darts
            if ist_zahl(e.get('punkte'), 0, 1e9) and darts:
                t['punkte'] += e['punkte']
                t['pdarts'] += darts
        # Felder aus den Würfen, Bänder aus den Aufnahmen (gleicher Filter, Zeit der Aufnahme bzw. des Wurfs)
        bed_w, par_w, _, _ = self.filter(q, 'w.zeit', 's')
        for w in db.execute(f'''SELECT w.n, w.m, COUNT(*) AS c FROM wuerfe w JOIN spiele s ON s.id=w.spiel_id
                                WHERE {' AND '.join(['w.konto=?'] + bed_w)} GROUP BY w.n, w.m''', [konto] + par_w):
            f = feldname(w['n'], w['m'])
            gesamt['felder'][f] = gesamt['felder'].get(f, 0) + w['c']
            gesamt['wuerfe'] += w['c']
        # Ø Abstand zum Doppel: nur Würfe mit Doppel-Ziel; daneben = nicht das Zielfeld getroffen
        for w in db.execute(f'''SELECT s.spiel, (w.n=w.ziel_n AND w.m=w.ziel_m) AS treffer, w.abstand_mm AS a FROM wuerfe w
                                JOIN spiele s ON s.id=w.spiel_id
                                WHERE {' AND '.join(['w.konto=?', 'w.ziel_m=2', 'w.abstand_mm IS NOT NULL'] + bed_w)}''', [konto] + par_w):
            for ziel in (gesamt.setdefault('doppel_abstand', abstand_leer()),
                         je.setdefault(w['spiel'], {'spiele': 0, 'siege': 0, 'summen': {}, 'maxima': {}, 'score_summe': 0, 'score_anzahl': 0,
                                                    'aufnahmen': baender_leer()}).setdefault('doppel_abstand', abstand_leer())):
                ziel['versuche'] += 1
                ziel['_inkl'] += 0 if w['treffer'] else w['a']
                if not w['treffer']:
                    ziel['daneben'] += 1
                    ziel['_summe'] += w['a']
        bed_a, par_a, _, _ = self.filter(q, 'a.zeit', 's')
        for a in db.execute(f'''SELECT s.spiel, a.summe, a.bust FROM aufnahmen a JOIN spiele s ON s.id=a.spiel_id
                                WHERE {' AND '.join(['a.konto=?'] + bed_a)}''', [konto] + par_a):
            baender_zaehlen(gesamt['aufnahmen'], a['summe'], a['bust'])
            g = je.setdefault(a['spiel'], {'spiele': 0, 'siege': 0, 'summen': {}, 'maxima': {}, 'score_summe': 0, 'score_anzahl': 0,
                                           'aufnahmen': baender_leer()})
            baender_zaehlen(g['aufnahmen'], a['summe'], a['bust'])
        abstand_fertig(gesamt.setdefault('doppel_abstand', abstand_leer()))
        for g in je.values():
            abstand_fertig(g.setdefault('doppel_abstand', abstand_leer()))
        d = gesamt['doppel']
        d['text'] = f"{d['treffer']} VON {d['darts']} DARTS AUFS DOPPEL"
        for g in je.values():
            s = g['summen']
            g['werte'] = {
                'average': teile(s.get('punkte', 0), s.get('darts', 0), 3) if 'punkte' in s else None,
                'first9': teile(s.get('first9_punkte', 0), s.get('first9_darts', 0), 3),
                'mpr': teile(s.get('marks', 0), s.get('runden', 0)),
                'checkquote': teile(s.get('checks', 0), s.get('versuche', 0), 100, 1),
                'darts_pro_check': teile(s.get('darts_checks', 0), s.get('checks', 0), 1, 1),
                'doppelquote': teile(s.get('doppel_treffer', 0), s.get('doppel_darts', 0), 100, 1),
                'score_schnitt': teile(g['score_summe'], g['score_anzahl'], 1, 1),
            }
            del g['score_summe'], g['score_anzahl']
        tage_aus = [{'tag': t['tag'], 'spiele': t['spiele'], 'darts': t['darts'],
                     'average': teile(t['punkte'], t['pdarts'], 3)} for t in sorted(tage.values(), key=lambda x: x['tag'])]
        return 200, {'konto': konto, 'spiel': q.get('spiel') or None, 'von': von, 'bis': bis, 'gesamt': gesamt, 'je_spiel': je,
                     'tage': tage_aus}, None

    def wuerfe(self, db, ich, admin, q):
        konto = self.ziel_konto(ich, admin, q)
        bed, par, _, _ = self.filter(q, 'w.zeit', 's')
        limit = self.zahl_param(q, 'limit', 20000, 100000)
        rows = db.execute(f'''SELECT w.x, w.y, w.n, w.m FROM wuerfe w JOIN spiele s ON s.id=w.spiel_id
                              WHERE {' AND '.join(['w.konto=?'] + bed)} ORDER BY w.zeit DESC LIMIT ?''',
                          [konto] + par + [limit + 1]).fetchall()
        gekuerzt = len(rows) > limit
        liste = [[r['x'], r['y'], r['n'], r['m']] for r in rows[:limit]]
        return 200, {'wuerfe': liste, 'anzahl': len(liste), 'gekuerzt': gekuerzt}, None


def baue_app():
    db = os.environ.get('DARTS_DB')
    if not db:
        sys.exit('DARTS_DB fehlt')
    origins = [o.strip() for o in os.environ.get('DARTS_ORIGINS', '').split(',') if o.strip()] or None
    try:
        return App(db, origins, os.environ.get('DARTS_BASIS_URL') or None, os.environ.get('DARTS_COOKIE_SECURE', '1') != '0')
    except Fehler as f:
        sys.exit(f.text)


def server(app, host, port):
    h = type('DartsHandler', (Handler,), {'app': app})
    s = ThreadingHTTPServer((host, port), h)
    s.daemon_threads = True
    return s


def main(argv=None):
    p = argparse.ArgumentParser(description='Darts-API')
    sub = p.add_subparsers(dest='befehl')
    sub.add_parser('dienst')
    a = sub.add_parser('konto-anlegen')
    a.add_argument('--name', required=True)
    a.add_argument('--rolle', required=True, choices=ROLLEN)
    a.add_argument('--anzeigename')
    r = sub.add_parser('passwort-zuruecksetzen')
    r.add_argument('--name', required=True)
    sub.add_parser('konten')
    sb = sub.add_parser('sitzungen-beenden')
    sb.add_argument('--name', required=True)
    pb = sub.add_parser('profilbild-setzen')
    pb.add_argument('--name', required=True)
    pb.add_argument('--datei', required=True)
    ms = sub.add_parser('mail-setzen')
    ms.add_argument('--name', required=True)
    ms.add_argument('--mail', required=True)
    lh = sub.add_parser('log-hash')   # löst den Konto-Hash aus dem Warnlog auf
    lh.add_argument('name')
    lh.add_argument('--tag', help='UTC-Tag JJJJ-MM-TT (Standard: heute)')
    te = sub.add_parser('trainingsdaten-export')
    te.add_argument('zielordner')
    arg = p.parse_args(argv)
    app = baue_app()
    try:
        if arg.befehl == 'konto-anlegen':
            print(app.konto_anlegen(arg.name, arg.rolle, arg.anzeigename))
            return 0
        if arg.befehl == 'passwort-zuruecksetzen':
            print(app.passwort_zuruecksetzen(arg.name))
            return 0
        if arg.befehl == 'sitzungen-beenden':
            db = app.db()
            name = arg.name.strip().lower()
            if not db.execute('SELECT 1 FROM konten WHERE name=?', (name,)).fetchone():
                print('Konto nicht gefunden.', file=sys.stderr)
                db.close()
                return 1
            n_ = db.execute('DELETE FROM sitzungen WHERE konto=?', (name,)).rowcount
            db.execute('DELETE FROM koppelcodes WHERE konto=?', (name,))
            app.zugang_widerrufen(db, name)   # Gastfreigaben, -codes und offene Freund-Einladungen überleben das nicht (wie der Koppel-Code)
            db.commit()
            db.close()
            print(f'{n_} Sitzung(en) von {name} beendet.')
            return 0
        if arg.befehl == 'profilbild-setzen':
            with open(arg.datei, 'rb') as f:
                daten = f.read(_profil.BILD_MAX + 1)
            db = app.db()
            try:
                if not db.execute('SELECT 1 FROM konten WHERE name=?', (arg.name,)).fetchone():
                    raise Fehler(404, 'Konto nicht gefunden.')
                print(_profil.bild_speichern(db, arg.name, daten))
            finally:
                db.close()
            return 0
        if arg.befehl == 'mail-setzen':
            mail = mail_pruefen(arg.mail)
            db = app.db()
            try:
                n_ = db.execute('UPDATE konten SET mail=? WHERE name=?', (mail, arg.name.strip().lower())).rowcount
            except sqlite3.IntegrityError:
                print('Diese Mail-Adresse gehört schon zu einem anderen Konto.', file=sys.stderr)
                return 1
            finally:
                db.close()
            print('Mail-Adresse gesetzt.' if n_ else 'Konto nicht gefunden.', file=None if n_ else sys.stderr)
            return 0 if n_ else 1
        if arg.befehl == 'trainingsdaten-export':
            db = app.db()
            try:
                n_ = app.trainingsdaten.exportiere(db, arg.zielordner)
            finally:
                db.close()
            print(f'{n_} Aufnahme(n) nach {arg.zielordner} exportiert (ohne Konto- und Spielernamen).')
            return 0
        if arg.befehl == 'log-hash':
            if arg.tag and not re.fullmatch(r'\d{4}-\d{2}-\d{2}', arg.tag):
                print('Der Tag muss JJJJ-MM-TT lauten.', file=sys.stderr)
                return 1
            print(app.konto_hash(arg.name.strip().lower(), arg.tag))
            return 0
        if arg.befehl == 'konten':
            db = app.db()
            for k in db.execute('SELECT name, anzeigename, rolle, aktiv, passwort_hash IS NOT NULL AS pw FROM konten ORDER BY name'):
                print(f"{k['name']:<20} {k['anzeigename']:<20} {k['rolle']:<8} {'aktiv' if k['aktiv'] else 'inaktiv':<8} "
                      f"{'Passwort gesetzt' if k['pw'] else 'Einladung offen'}")
            db.close()
            return 0
    except Fehler as f:
        print(f.text, file=sys.stderr)
        return 1
    port = int(os.environ.get('DARTS_API_PORT') or sys.exit('DARTS_API_PORT fehlt'))
    s = server(app, '127.0.0.1', port)
    print(f'darts-api lauscht auf 127.0.0.1:{port}, DB {app.db_pfad}', file=sys.stderr)
    print(grenzwerte_text(), file=sys.stderr)
    try:
        s.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == '__main__':
    sys.exit(main())
