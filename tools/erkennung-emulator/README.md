# Erkennungs-Emulator

Teststellung, damit die Darts-Seite ohne den echten Board-PC entwickelt und getestet werden kann.
Nur Python-Standardbibliothek und Pillow. Alle Daten sind synthetisch (Bilder zeichnet Pillow selbst).

## Start

```bash
python3 tools/erkennung-emulator/emulator.py                # 127.0.0.1:3180, Steuerseite http://127.0.0.1:3180/sim/
python3 tools/erkennung-emulator/emulator.py --port 3190 --takeout-ms 800
python3 tools/erkennung-emulator/emulator.py --takeout-status "Takeout in progress" --haengt   # wie das echte Board; Takeout never ends, only POST /api/reset ends it
python3 tools/erkennung-emulator/emulator.py --auto         # wirft alle 2 s selbst, zieht nach 3 Würfen
```

`--bind` steht auf `127.0.0.1`. `0.0.0.0` nur bewusst setzen, der Dienst hat keine Anmeldung.

## Seite lokal mit dem Emulator nutzen

1. Emulator starten (Standardport 3180).
2. Seite aus dem Repo ausliefern: `python3 -m http.server 8080 --bind 127.0.0.1` im Repo-Ordner, dann `http://127.0.0.1:8080/x01.html`.
3. Die Seite liest die Board-Adresse über `ERK.adresse()` (Einstellung „Erkennung“ im Einstellungsdialog, localStorage `tjdarts.erkennung`), danach `EINST.bm`, dann `localhost:3180`.
   OpenDarts-Erkennung läuft auf `localhost:3200`; für `/api/info` gibt es im Emulator keinen Weg, `tests/e2e_erkennung.py` stubt ihn im Browser.
   `EINST.bm` und `EINST.kam` werden NICHT in localStorage gespeichert und es gibt kein Eingabefeld dafür.
   Mit Standardport 3180 geht es also ohne weiteres. Anderer Port: in der Browser-Konsole
   `EINST.bm='127.0.0.1:3190'; bmNeuVerbinden()`.
4. Spiel starten; die Kopfzeile zeigt BEREIT. Würfe über die Steuerseite oder per `curl` geben.

## Wiedergabe aufgezeichneter Würfe (`wiedergabe.py`)

Spielt echte, aufgezeichnete Würfe als externe Erkennung ab, damit `dem Erkennungsdienst/dienst.py` ohne Board gegen echte Bilder läuft.
Quelle ist ein Messordner (`labels.jsonl` mit `final` und `bilder`, Form wie bei `dem Erkennungsdienst/messen.py`). Nur Standardbibliothek, Pillow, numpy.

```bash
python3 -I tools/erkennung-emulator/wiedergabe.py <messordner> --port 3180 --halten 3     # Echtzeit: Leerbild, je Wurf 3 s, Ziehen
python3 -I dem Erkennungsdienst/dienst.py 127.0.0.1:3180 modell.json 3200                      # Dienst dagegen
python3 -I dem Erkennungsdienst/live_probe.py <messordner> --modell modell.json                # Messung mit Kennzahlen (siehe dem Erkennungsdienst/README.md)
```

`GET /api/img/cams/{0,1,2}` liefert die gespeicherten JPEGs unverändert, `GET /api/state` die gebuchten Würfe (coords y nach oben).
Echte Leerbilder gibt es in den Daten nicht: Das Leerbild jeder Aufnahme ist der Median ihrer ähnlichsten Nachbarbilder (`leerbild.py`),
das Ziehen zeigt das Leerbild der nächsten Aufnahme. Daten und Bilder bleiben im Messordner (nie ins Repo, ins Log oder in die Ausgabe).

## Steuerseite und Endpunkte

`GET /sim/` zeigt Knöpfe S20, T20, D20, BULL, MISS, ZIEHEN, 3 ZUFALL und das Kamerabild 0.

| Aufruf | Wirkung |
|---|---|
| `POST /sim/wurf {"segment":"T20"}` | Wurf anhängen; Segment `S5`, `D16`, `T20`, `BULL`, `25`, `MISS`. Punkt zufällig im Feld, oder `x`,`y` (normiert) vorgeben; ohne Segment folgt es den Koordinaten |
| `POST /sim/ziehen` | Status `Takeout started`, nach `--takeout-ms` (1500) `Takeout finished` und Würfe leer; währenddessen 409 auf `/sim/wurf` |
| `POST /sim/hand {"an":true}` | Hand im Bild: Takeout-Status bei unveränderten Würfen (mit 0 Würfen zeigt die Seite KURZ WARTEN); `{"an":false}` zurück zu `Throw` |
| `POST /sim/zufall {"anzahl":3}` | Zufallsaufnahme (höchstens 3) |

## Nachgebildete Endpunkte

Belegt durch lesende Abfrage der echten externen Erkennung:

| Aufruf | Antwort |
|---|---|
| `GET /api/img/cams/{i}` (i 0..2) | 200 `image/jpeg`, chunked ohne Content-Length, 1280x720; optional `width`, `height` (fehlende Kante: Seitenverhältnis bleibt); i außerhalb 0..2 oder kein Zahlwert: 400 `text/plain` |
| `GET /api/img/live?cam={i}&warp=false` | 1280x720 JPEG der Kamera i; `warp=true`: entzerrte Draufsicht 1000x1000; ohne `cam`: alle drei nebeneinander 3840x720 |
| `GET /api/streams/cams/{i}`, `/api/streams/live` | MJPEG `multipart/x-mixed-replace; boundary=<hex>`, je Teil `Content-Length`, `Content-Type: image/jpeg`, `X-Starttime`, `X-Timestamp` (Unix-Sekunden); endet, wenn der Client trennt |
| `GET /api/cams/stats` | `{"resolution":{"width":1280,"height":720},"fps":[15,15,15]}` |
| `GET /api/state/stats` | `{"resolution":{"width":320,"height":180},"fps":15}` |
| `GET /api/state` | Ruhe belegt: `{"connected":true,"running":true,"status":"Throw","event":"Started","numThrows":0}`; der Emulator liefert zusätzlich `throws` |
| `GET /api/cams/state` | `{"isOpened":true,"isRunning":true}` |
| WebSocket `/api/events` | `{type:'state', data:<Zustand>}` bei jeder Änderung; Ping, Close und Pong werden verarbeitet |

Nur lokal für Tests (an der echten externen Erkennung nicht belegt oder bewusst nicht abgefragt): `PUT /api/start`, `PUT /api/stop`,
`POST /api/reset`, `POST /api/config/calibration/auto` (Zähler ohne Wirkung) und `/sim/*`.
NICHT eingebaut: `/api/cams/calibrate/{i}` (könnte an der echten externen Erkennung eine Kalibrierung auslösen).
Entfernt: die frühere erfundene Route `/api/cams/<n>/image`.

Zustand: `{connected, running, status, event, numThrows, throws:[{segment:{name,number,bed,multiplier}, coords:{x,y}}]}`.
`coords` sind auf den Radius des Doppelrings (170 mm) normiert, x nach rechts, y nach oben
(wie `feldAusBM` in x01.html: `x*R.do`, `-y*R.do`).

### CORS

Alle Antworten tragen `Access-Control-Allow-Origin: *`. `OPTIONS` liefert 204 mit ACAO `*` und
`Access-Control-Allow-Methods`. Die echte externe Erkennung nennt dort nur `GET`; der Emulator ergänzt `PUT, POST`, damit die
Steuerrouten lokal gehen (die echten Allow-Methods dafür wurden nicht abgefragt).
`Access-Control-Allow-Private-Network` wird wie bei der echten externen Erkennung NICHT gesendet.
**Fallstrick:** Chrome (Private Network Access) kann Aufrufe von https-Seiten an `localhost` blockieren. Am Kiosk
funktioniert es bisher; der Emulator bildet das Verhalten nur nach, indem er den Header nicht sendet.

## Prüfen

```bash
python3 -m unittest discover -s tools/erkennung-emulator           # 14 Tests
python3 tools/erkennung-emulator/e2e_seite.py <Ausgabeordner>      # Playwright: x01.html + Emulator, T20 x3 -> Rest 321
```

## ANNAHMEN und offene Punkte

- **Parameter `throw`:** `GET /api/img/cams/{i}?throw=n` wird an der echten externen Erkennung mit 200 und 1280x720 angenommen (nur GET).
  Ohne `throw` kam jedes Mal ein neues Livebild; `throw=0` und `throw=1` lieferten dasselbe Bild, `throw=2` ein anderes.
  Die Bedeutung ist NICHT belegt. Vermutung, so umgesetzt: gespeichertes Bild je Wurf. Der Emulator merkt zu jedem Wurf den
  Stand der Scheibe; `throw=n` liefert den Stand nach Wurf n (1-basiert, `0` zählt wie `1`, weil beide gleich waren).
  Gibt es noch kein Bild zu n, kommt das letzte gemerkte, ohne gemerkte Bilder das aktuelle. Bei Takeout (`Takeout finished`)
  und Reset werden die gemerkten Bilder geleert. Zählung (0- oder 1-basiert) unklar.
- **WebSocket-Typen:** außer `state` kennt das Frontend `motion_state`, `cam_stats`, `stats`. Ihre Form ist unbekannt; der Emulator sendet sie nicht.
- **`event`:** nur `Started` (Ruhe) ist belegt. Annahme: `Throw detected` bei Wurf, `Takeout started`, `Takeout finished`, `Stopped` nach Stop.
- **Bildinhalt:** synthetisch (Pillow), perspektivische Verzerrung je Kamera und JPEG-Qualität 85 frei gewählt. Die Warp-Ansicht zeigt die flache Scheibe; Pfeile sind eingezeichnet.
- **`warp=true` ohne `cam`:** nicht abgefragt; der Emulator liefert wie ohne `warp` die drei Kameras nebeneinander.
- **MJPEG:** der Emulator sendet 5 statt 15 fps (`STREAM_FPS`), ohne Chunked-Kodierung (Verbindung wird geschlossen). Letzteres ist nicht belegt.
- **Bettnamen:** `SingleInner`, `SingleOuter`, `Double`, `Triple`, `SingleBull`, `DoubleBull`, `Outside`. Die Seite wertet nur `single`/`double`/`triple`/`out|miss` im Namen aus.
- **Segmentnamen:** `S20`, `D16`, `T20`, `S25`, `D25`, bei MISS `M` mit Nummer 0. Die Seite akzeptiert diese Formen.
- **Status:** nur `Throw`, `Takeout started`, `Takeout finished`. `Takeout finished` bleibt, bis der nächste Wurf kommt (Annahme).
- **Ziehen:** Würfe bleiben während `Takeout started` im Zustand und verschwinden bei `Takeout finished`. Echte Zeiten nicht gemessen.
- **Neustart/Stop:** `PUT /api/stop` setzt nur `running:false`; ein echter Neustart wird nicht nachgebildet.
- **Zufallspunkte:** gleichverteilt je Ring, keine Streuung wie bei echten Würfen.
