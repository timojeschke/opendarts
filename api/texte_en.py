# SPDX-License-Identifier: AGPL-3.0-or-later
"""English version of the API texts (OpenDarts, en-GB). Python standard library only.

The API stays German; with "X-Sprache: en" `uebersetze` translates the error text, `mail_content` takes `MAIL` and `MAIL_RAHMEN`.

FEHLER: {German text: English text}. The key is the text from the code, with "{}" for each inserted value in f-strings.
In the English text the values appear as "{0}", "{1}" … in the order of the German text (the sentence structure may differ).
Only in the three texts with a reason ("Aufnahme ungültig: {}." etc.) is the inserted value translated along, if it is a reason from online.py; every other value (names, field names) stays unchanged.
test_sprache.py checks that every text in the code has an entry and no entry is left without a text.
"""
import re

SPRACHEN = ('de', 'en')
STANDARD = 'de'

FEHLER = {
    # General
    'Nicht gefunden.': 'Not found.',
    'Methode nicht erlaubt.': 'Method not allowed.',
    'Nicht angemeldet.': 'Not signed in.',
    'Interner Fehler.': 'Internal error.',
    'Nur für Admins.': 'Admins only.',
    # Change the username
    'Das ist schon dein Benutzername.': 'That is already your username.',
    'Feld fuer_konto ungültig.': 'Field fuer_konto invalid.',
    'Inzwischen ist ein anderes Konto angemeldet. Bitte lade die Seite neu.': 'Another account has signed in meanwhile. Please reload the page.',
    'Diesen Namen gibt es schon. Bitte wähle einen anderen.': 'This name already exists. Please choose another one.',
    'Du hast deinen Benutzernamen vor Kurzem geändert. Das geht wieder ab dem {}.': 'You changed your username recently. You can change it again from {0}.',
    'Solange ein Online-Match läuft oder angeboten ist, kann der Benutzername nicht geändert werden.': 'You cannot change your username while an online match is running or offered.',
    'Der Benutzername eines Admin-Kontos kann nicht geändert werden.': 'The username of an admin account cannot be changed.',
    'Ein Konto wurde gerade umbenannt. Bitte gleich noch einmal.': 'An account has just been renamed. Please try again in a moment.',
    'Fremde Konten nur für Admins.': 'Other accounts are for admins only.',
    'Herkunft nicht erlaubt.': 'Origin not allowed.',
    'Content-Length fehlt.': 'Content-Length is missing.',
    'Content-Length ungültig.': 'Content-Length is invalid.',
    'Anfrage zu groß.': 'Request too large.',
    'Content-Type application/json erforderlich.': 'Content-Type application/json is required.',
    'Content-Type application/octet-stream erforderlich.': 'Content-Type application/octet-stream is required.',
    'Body ist kein gültiges JSON.': 'The body is not valid JSON.',
    'Body ungültig.': 'Invalid body.',
    'Body muss ein Objekt sein.': 'The body must be an object.',
    'Parameter ungültig.': 'Invalid parameter.',
    'Zeitraum ungültig.': 'Invalid period.',
    'Speicher voll, bitte Admin informieren.': 'Storage full, please tell an admin.',
    'Server ausgelastet, bitte gleich noch einmal versuchen.': 'Server busy, please try again in a moment.',
    'Der Koppel-Pfeffer fehlt in der Tabelle meta (Schlüssel koppel_pfeffer). Datenbank prüfen, nicht neu anlegen.':
        'The pairing pepper is missing from the meta table (key koppel_pfeffer). Check the database, do not recreate it.',
    # Too many requests
    'Zu viele Anfragen, bitte kurz warten.': 'Too many requests, please wait a moment.',
    'Zu viele Anfragen, bitte später erneut versuchen.': 'Too many requests, please try again later.',
    'Zu viele Anfragen von dieser Adresse. Bitte später erneut versuchen.': 'Too many requests from this address. Please try again later.',
    'Zu viele Anfragen.': 'Too many requests.',
    'Zu viele Anfragen aus diesem Netz. Bitte später erneut versuchen.': 'Too many requests from this network. Please try again later.',
    'Zu viele Versuche.': 'Too many attempts.',
    'Zu viele falsche Codes. Bitte in 15 Minuten erneut versuchen.': 'Too many wrong codes. Please try again in 15 minutes.',
    'Zu viele Versuche, bitte später erneut versuchen.': 'Too many attempts, please try again later.',
    'Zu viele Eingaben, bitte später erneut versuchen.': 'Too many entries, please try again later.',
    'Zu viele Anmeldeversuche, bitte später erneut versuchen.': 'Too many sign-in attempts, please try again later.',
    'Zu viele Fehlversuche. Bitte in {} Minuten erneut versuchen.': 'Too many failed attempts. Please try again in {0} minutes.',
    'Zu viele Fehlversuche für dieses Konto. Bitte später erneut versuchen.': 'Too many failed attempts for this account. Please try again later.',
    'Zu viele Registrierungen von dieser Adresse. Bitte später erneut versuchen.':
        'Too many registrations from this address. Please try again later.',
    'Zu viele Spiele auf einmal, bitte kurz warten.': 'Too many games at once, please wait a moment.',
    'Zu viele neue Codes, bitte etwas warten.': 'Too many new codes, please wait a little.',
    'Gerade zu viele Koppel-Versuche, bitte kurz warten.': 'Too many pairing attempts right now, please wait a moment.',
    'Gerade zu viele Versuche, bitte kurz warten.': 'Too many attempts right now, please wait a moment.',
    'Gerade zu viele Uploads, bitte gleich noch einmal versuchen.': 'Too many uploads right now, please try again in a moment.',
    'Zu viele Einladungen, bitte kurz warten.': 'Too many invitations, please wait a moment.',
    'Zu viele neue Einladungen, bitte später erneut versuchen.': 'Too many new invitations, please try again later.',
    'Zu viele Bilder, bitte später erneut versuchen.': 'Too many pictures, please try again later.',
    'Zu viele offene Online-Matches.': 'Too many open online matches.',
    'Dieses Match ist zu groß geworden. Bitte beendet es und startet ein neues.': 'This match has grown too large. Please end it and start a new one.',
    'Zu viele offene Einladungen.': 'Too many open invitations.',
    'Zu viele offene Verbindungen.': 'Too many open connections.',
    'Tageslimit für gespeicherte Spiele erreicht.': 'Daily limit for saved games reached.',
    'Dein Gegner hat sein Tageslimit für gespeicherte Spiele erreicht.': 'Your opponent has reached the daily limit for saved games.',
    'Tageslimit für Trainingsdaten erreicht.': 'Daily limit for training data reached.',
    'Tagesmenge für Trainingsdaten erreicht.': 'Daily amount of training data reached.',
    'Zu viele fehlgeschlagene Bilder, bitte später erneut versuchen.': 'Too many failed images, please try again later.',
    'Speicher für Trainingsdaten voll, bitte Admin informieren.': 'Storage for training data is full, please tell an admin.',
    # Login, account, password
    'Name und Passwort angeben.': 'Please enter your name and password.',
    'Name oder Passwort falsch.': 'Wrong name or password.',
    'Altes und neues Passwort angeben.': 'Please enter your old and new password.',
    'Altes Passwort falsch.': 'Old password is wrong.',
    'Benutzername und Passwort angeben.': 'Please enter your username and password.',
    'Der Benutzername stimmt nicht.': 'The username does not match.',
    'Passwort falsch.': 'Wrong password.',
    'Der letzte aktive Admin kann nicht gelöscht werden.': 'The last active admin cannot be deleted.',
    'Das Konto ist schon zum Löschen vorgemerkt.': 'The account is already marked for deletion.',
    'Das Konto wird gerade gelöscht.': 'The account is being deleted.',
    'Das Passwort muss 8 bis 200 Zeichen lang sein.': 'The password must be 8 to 200 characters long.',
    'Einladung ungültig oder abgelaufen.': 'Invitation invalid or expired.',
    'Kontoname ungültig (a-z, 0-9, . _ -, 2 bis 32 Zeichen).': 'Account name invalid (a-z, 0-9, . _ -, 2 to 32 characters).',
    'Rolle muss admin oder spieler sein.': 'Role must be admin or spieler (player).',
    'Der Kontoname „{}“ ist für Online-Spiele reserviert.': 'The account name “{0}” is reserved for online games.',
    'Diesen Kontonamen gibt es schon.': 'This account name already exists.',
    'Konto nicht gefunden.': 'Account not found.',
    'Konto ungültig.': 'Invalid account.',
    'Regel ungültig.': 'Invalid rule.',
    'Konto {} gibt es nicht.': 'Account {0} does not exist.',
    'Feld aktiv muss bool sein.': 'Field aktiv must be true or false.',
    'Der letzte aktive Admin kann nicht entfernt werden.': 'The last active admin cannot be removed.',
    'Sprache muss de oder en sein.': 'Language must be de or en.',
    # Registration, mail, captcha
    'Mailversand nicht eingerichtet.': 'Email sending is not set up.',
    'Der Mailversand ist gerade ausgelastet. Bitte später erneut versuchen.': 'Email sending is busy right now. Please try again later.',
    'Bitte eine gültige Mail-Adresse angeben.': 'Please enter a valid email address.',
    'Bitte den vollen Namen angeben.': 'Please enter your full name.',
    'Der Name darf höchstens 40 Zeichen lang sein.': 'The name can be at most 40 characters long.',
    'Bitte Vor- und Nachnamen angeben.': 'Please enter your first and last name.',
    'Dieser Name ist nicht erlaubt. Bitte einen anderen Namen wählen.': 'This name is not allowed. Please choose a different name.',
    'Der Name darf nur lateinische Buchstaben, Ziffern, Punkt, Bindestrich und Unterstrich enthalten und höchstens 32 Zeichen lang sein.':
        'The name can only contain Latin letters, digits, full stops, hyphens and underscores, and can be at most 32 characters long.',
    'Captcha ungültig oder abgelaufen. Bitte die Seite neu laden.': 'Captcha invalid or expired. Please reload the page.',
    'Der Code stimmt nicht oder ist abgelaufen. Bitte prüfen oder einen neuen anfordern.': 'The code is wrong or has expired. Please check it or request a new one.',
    'Diesen Namen gibt es schon. Ist es dein Konto, melde dich an. Sonst ergänze deinen Namen, zum Beispiel um den zweiten Vornamen.':
        'This name is already taken. If it is your account, sign in. Otherwise add to your name, for example your middle name.',
    'Diesen Namen gibt es inzwischen schon. Bitte neu registrieren oder anmelden.':
        'This name has been taken in the meantime. Please register again or sign in.',
    'Bitte Namen oder Mail-Adresse angeben.': 'Please enter your name or email address.',
    # Pair device, guest
    'Nur in einer angemeldeten Sitzung, nicht an einem gekoppelten Gerät.': 'Only in a signed-in session, not on a paired device.',
    'Kein freier Code gefunden.': 'No free code found.',
    'Bitte den {}-stelligen Code eingeben.': 'Please enter the {0}-digit code.',
    'Code falsch oder abgelaufen.': 'Code wrong or expired.',
    'Geräte-ID ungültig.': 'Invalid device ID.',
    'Gerät nicht gefunden.': 'Device not found.',
    'Kein offener Code.': 'No open code.',
    'Das ist dein eigener Code.': 'This is your own code.',
    # Games, throws, statistics
    'Zeitangabe ungültig.': 'Invalid time.',
    'Datum ungültig.': 'Invalid date.',
    'Unbekanntes Spiel.': 'Unknown game.',
    'Spiel nicht gefunden.': 'Game not found.',
    'Feld {} ungültig.': 'Field {0} is invalid.',
    'Feld {}.{} ungültig.': 'Field {0}.{1} is invalid.',
    'Feld {} muss ein Objekt sein.': 'Field {0} must be an object.',
    'Feld {} muss eine Zahl sein.': 'Field {0} must be a number.',
    'Feld {} ist zu groß.': 'Field {0} is too large.',
    'Feld {} hat zu viele Einträge.': 'Field {0} has too many entries.',
    'Feld id ungültig.': 'Field id is invalid.',
    'Felder start/ende ungültig.': 'Fields start/ende are invalid.',
    'Feld spieler braucht 1 bis 8 Einträge.': 'Field spieler (players) needs 1 to 8 entries.',
    'spieler[{}] ungültig.': 'spieler[{0}] is invalid.',
    'spieler[{}].konto ungültig.': 'spieler[{0}].konto is invalid.',
    'spieler[{}].stufe ungültig.': 'spieler[{0}].stufe is invalid.',
    'Ein Konto ist mehrfach eingetragen.': 'An account is listed more than once.',
    'Feld wuerfe ungültig (höchstens 6000).': 'Field wuerfe (throws) is invalid (6000 at most).',
    'wuerfe[{}] ungültig.': 'wuerfe[{0}] is invalid.',
    'Feld aufnahmen ungültig (höchstens 2500).': 'Field aufnahmen (visits) is invalid (2500 at most).',
    'aufnahmen[{}] ungültig.': 'aufnahmen[{0}] is invalid.',
    '{} ungültig.': '{0} is invalid.',
    'Nur beteiligte Konten oder Admins dürfen ein Spiel senden.': 'Only the accounts involved or admins can submit a game.',
    'Online-Matches werden vom Server gewertet.': 'Online matches are scored by the server.',
    'Eigene und Online-Spiele lassen sich nicht entfernen.': 'Your own games and online games cannot be removed.',
    # Online matches
    'Match nicht gefunden.': 'Match not found.',
    'Nur Beteiligte.': 'Participants only.',
    'Gegner ungültig.': 'Invalid opponent.',
    'Einstellungen ungültig.': 'Invalid settings.',
    'Einladung nur an Freunde möglich.': 'You can only invite friends.',
    'Dein Freund hat gerade zu viele offene Matches.': 'Your friend has too many open matches right now.',
    'Zwischen euch gibt es schon eine offene Einladung.': 'There is already an open invitation between you.',
    'Das geht in diesem Zustand nicht.': 'This is not possible in the current state.',
    'Das Match läuft nicht.': 'The match is not in progress.',
    'Nicht am Zug.': 'Not your turn.',
    'Dart ungültig.': 'Invalid dart.',
    'Darts ungültig.': 'Invalid darts.',
    'Aufnahme-Nummer passt nicht, bitte Stand neu laden.': 'Visit number does not match, please reload the state.',
    'Nur die eigene letzte Aufnahme ist korrigierbar.': 'Only your own last visit can be corrected.',
    'Der Gegner hat schon geworfen.': 'Your opponent has already thrown.',
    'Aufnahme ungültig: {}.': 'Invalid visit: {0}.',
    'Korrektur ungültig: {}.': 'Invalid correction: {0}.',
    'Darts ungültig: {}.': 'Invalid darts: {0}.',
    # Reasons from online.py (inserted into the three texts above)
    'Darts nach einem Bust': 'darts after a bust',
    'Darts nach dem Check': 'darts after the checkout',
    'Match ist beendet': 'the match is over',
    'Nicht am Zug': 'not your turn',
    'Eine Aufnahme hat genau 3 Darts, außer bei Bust oder Check-out': 'a visit has exactly 3 darts, except after a bust or a checkout',
    # Profile, friends, picture
    'Feld {} braucht mindestens ein sichtbares Zeichen.': 'Field {0} needs at least one visible character.',
    'Feld {}: {} bis {} Zeichen.': 'Field {0}: {1} to {2} characters.',
    'Feld {} enthält unerlaubte Zeichen.': 'Field {0} contains characters that are not allowed.',
    'Feld {} enthält zu viele kombinierende Zeichen.': 'Field {0} contains too many combining characters.',
    'Kein Bild.': 'No picture.',
    'Bild zu groß (höchstens 1 MB).': 'Picture too large (1 MB at most).',
    'Nur PNG, JPEG oder WebP.': 'PNG, JPEG or WebP only.',
    'Bild-Upload ist auf diesem Server nicht verfügbar (Pillow fehlt).': 'Picture upload is not available on this server (Pillow is missing).',
    'Dateiinhalt passt nicht zum Format.': 'The file content does not match the format.',
    'Bild muss zwischen 16 und {} Pixel groß sein.': 'The picture must be between 16 and {0} pixels in size.',
    'Bild konnte nicht gelesen werden.': 'The picture could not be read.',
    'Das ist deine eigene Einladung.': 'This is your own invitation.',
    'Du kannst dich nicht selbst hinzufügen.': 'You cannot add yourself.',
    'Keine offene Anfrage.': 'No open request.',
    # Training data
    'Feld an ungültig.': 'Field an is invalid.',
    'Feld fassung ungültig.': 'Field fassung is invalid.',
    'Bitte bestätige, dass du mindestens 16 Jahre alt bist oder deine Eltern einverstanden sind.':
        'Please confirm that you are at least 16 years old or that your parents agree.',
    'Der Einwilligungstext hat sich geändert, bitte die aktuelle Fassung lesen und neu zustimmen.':
        'The consent text has changed. Please read the current version and agree again.',
    'Keine Einwilligung für Trainingsdaten.': 'No consent for training data.',
    'Für diesen Spieler sind keine Trainingsdaten erlaubt.': 'Training data is not allowed for this player.',
    'Feld {} ungültig (höchstens 3 Würfe).': 'Field {0} is invalid (3 throws at most).',
    '{}[{}] ungültig.': '{0}[{1}] is invalid.',
    'Feld bilder ungültig (1 bis {} Bilder).': 'Field bilder is invalid (1 to {0} pictures).',
    'bilder[{}] ungültig oder zu groß (höchstens {} KB).': 'bilder[{0}] is invalid or too large ({1} KB at most).',
    'bilder[{}] zu groß (höchstens {} KB).': 'bilder[{0}] is too large ({1} KB at most).',
    'bilder[{}] ist kein JPEG.': 'bilder[{0}] is not a JPEG.',
    'bilder[{}] hat zu viele Pixel (höchstens {} Megapixel).': 'bilder[{0}] has too many pixels ({1} megapixels at most).',
    'Bildverarbeitung ist auf diesem Server nicht verfügbar.': 'Image processing is not available on this server.',
    'Das vorige Bild dieses Kontos wird noch verarbeitet, bitte gleich noch einmal versuchen.': 'The previous picture of this account is still being processed, please try again in a moment.',
    'bilder[{}] ist nach der Verarbeitung zu groß (höchstens {} MB).': 'bilder[{0}] is too large after processing ({1} MB at most).',
    'Gerade zu viele Bilder in Bearbeitung, bitte gleich noch einmal versuchen.': 'Too many images are being processed right now, please try again in a moment.',
    'bilder[{}] ist kein gültiges Base64.': 'bilder[{0}] is not valid Base64.',
    'Feld spiel ungültig.': 'Field spiel is invalid.',
    'Feld spieler ungültig.': 'Field spieler is invalid.',
    'Feld wurf_nr ungültig (1 bis 3).': 'Field wurf_nr is invalid (1 to 3).',
    'Feld korrigiert ungültig.': 'Field korrigiert is invalid.',
    'Feld quelle ungültig.': 'Field quelle (source) is invalid.',
    'Feld aufnahme ungültig.': 'Field aufnahme (visit) is invalid.',
}

# Mails: (subject title, introduction, line) per purpose, like MAIL_TEXTE in darts_api.py
MAIL = {
    'registrierung': ('Your registration code', 'Welcome to OpenDarts.', 'Your registration code:'),
    'passwort': ('Your code to reset your password', 'You asked to reset your password.', 'Your reset code:'),
    'vorhanden': ('There is already an account for this address', 'There is already an account for this email address.',
                  'If you have forgotten your password, use “Forgot password” on the sign-in page.'),
}
# Frame: greeting, notice, validity as (start, bold, end) with {m} for the minutes
MAIL_RAHMEN = {
    'hallo': 'Hello {name},',
    'hallo_ohne': 'Hello,',
    'hinweis': 'Did not ask for this? Ignore this email.',
    'gueltig': ('The code is valid for ', '{m} minutes', '.'),
}

# Reasons from online.py and the texts they are inserted into; only there is a value translated along
GRUND_VORLAGEN = ('Aufnahme ungültig: {}.', 'Korrektur ungültig: {}.', 'Darts ungültig: {}.')
GRUENDE = ('Darts nach einem Bust', 'Darts nach dem Check', 'Match ist beendet', 'Nicht am Zug',
           'Eine Aufnahme hat genau 3 Darts, außer bei Bust oder Check-out')
MAX_UEBERSETZ_LAENGE = 500   # longer texts never come from the code: returned untranslated before any pattern runs (protection against backtracking)


def _muster_bauen():
    muster = []
    for de, en in FEHLER.items():
        if '{}' in de:
            teile = de.split('{}')
            muster.append((len(''.join(teile)), re.compile('(.*?)'.join(re.escape(t) for t in teile), re.DOTALL), en, de))
    muster.sort(key=lambda m: -m[0])
    return [(m[1], m[2], m[3]) for m in muster]


_MUSTER = _muster_bauen()   # (pattern, English text, German text), the longest fixed parts first: the most exact entry wins


def sprache_pruefen(wert):
    """From the X-Sprache header or the account column: exactly 'en' or 'de', anything else counts as German. The value itself is never passed on."""
    return 'en' if wert == 'en' else STANDARD


def _einzeln(text, vorlage):
    """Only a reason inside a reason text is translated; a name that happens to read like a dictionary text is not."""
    return FEHLER[text] if vorlage in GRUND_VORLAGEN and text in GRUENDE else text


def uebersetze(text):
    """English text for a German error text; without an entry it stays German."""
    if text in FEHLER:
        return FEHLER[text]
    if len(text) > MAX_UEBERSETZ_LAENGE:
        return text
    for muster, en, de in _MUSTER:
        m = muster.fullmatch(text)
        if m:
            return en.format(*(_einzeln(g, de) for g in m.groups()))
    return text
