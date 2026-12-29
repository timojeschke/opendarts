# Detection emulator

A test rig, so that the darts page can be developed and tested without a real board.
Python standard library and Pillow only. All data is synthetic (Pillow draws the images itself).

## Start

```bash
python3 tools/erkennung-emulator/emulator.py                # 127.0.0.1:3180, control page http://127.0.0.1:3180/sim/
python3 tools/erkennung-emulator/emulator.py --port 3190 --takeout-ms 800
python3 tools/erkennung-emulator/emulator.py --takeout-status "Takeout in progress" --haengt   # like the real board; Takeout never ends, only POST /api/reset ends it
python3 tools/erkennung-emulator/emulator.py --auto         # throws by itself every 2 s, pulls after 3 throws
```

`--bind` defaults to `127.0.0.1`. Set `0.0.0.0` only on purpose; the service has no login.

## Using the page locally with the emulator

1. Start the emulator (default port 3180).
2. Serve the page from the repo: `python3 -m http.server 8080 --bind 127.0.0.1` in the repo folder, then `http://127.0.0.1:8080/x01.html`.
3. The page reads the board address through `ERK.adresse()` (setting "Erkennung" in the settings dialog, localStorage `tjdarts.erkennung`), then `EINST.bm`, then `localhost:3180`.
   The OpenDarts detection runs on `localhost:3200`; the emulator has no way to answer `/api/info`, `tests/e2e_erkennung.py` stubs it in the browser.
   `EINST.bm` and `EINST.kam` are NOT stored in localStorage and there is no input field for them.
   With the default port 3180 it works without anything else. For another port, in the browser console:
   `EINST.bm='127.0.0.1:3190'; bmNeuVerbinden()`.
4. Start a game; the header shows BEREIT. Enter throws on the control page or with `curl`.

## Control page and endpoints

`GET /sim/` shows the buttons S20, T20, D20, BULL, MISS, ZIEHEN, 3 ZUFALL and the camera image 0.

| Call | Effect |
|---|---|
| `POST /sim/wurf {"segment":"T20"}` | Append a throw; segment `S5`, `D16`, `T20`, `BULL`, `25`, `MISS`. Point random within the field, or give `x`,`y` (normalised); without a segment it follows the coordinates |
| `POST /sim/ziehen` | Status `Takeout started`, after `--takeout-ms` (1500) `Takeout finished` and throws empty; meanwhile 409 on `/sim/wurf` |
| `POST /sim/hand {"an":true}` | Hand in the image: takeout status with unchanged throws (with 0 throws the page shows KURZ WARTEN); `{"an":false}` back to `Throw` |
| `POST /sim/zufall {"anzahl":3}` | Random recording (at most 3) |

## Emulated endpoints

The interface the app relies on:

| Call | Response |
|---|---|
| `GET /api/img/cams/{i}` (i 0..2) | 200 `image/jpeg`, chunked without Content-Length, 1280x720; optional `width`, `height` (a missing edge: aspect ratio is kept); i outside 0..2 or not a number: 400 `text/plain` |
| `GET /api/img/live?cam={i}&warp=false` | 1280x720 JPEG of camera i; `warp=true`: rectified top view 1000x1000; without `cam`: all three side by side 3840x720 |
| `GET /api/streams/cams/{i}`, `/api/streams/live` | MJPEG `multipart/x-mixed-replace; boundary=<hex>`, per part `Content-Length`, `Content-Type: image/jpeg`, `X-Starttime`, `X-Timestamp` (Unix seconds); ends when the client disconnects |
| `GET /api/cams/stats` | `{"resolution":{"width":1280,"height":720},"fps":[15,15,15]}` |
| `GET /api/state/stats` | `{"resolution":{"width":320,"height":180},"fps":15}` |
| `GET /api/state` | Idle: `{"connected":true,"running":true,"status":"Throw","event":"Started","numThrows":0}`; the emulator also returns `throws` |
| `GET /api/cams/state` | `{"isOpened":true,"isRunning":true}` |
| WebSocket `/api/events` | `{type:'state', data:<state>}` on every change; ping, close and pong are handled |

For local tests only (not part of the interface the app relies on): `PUT /api/start`, `PUT /api/stop`,
`POST /api/reset`, `POST /api/config/calibration/auto` (counter without effect) and `/sim/*`.
Not built in: `/api/cams/calibrate/{i}`.

State: `{connected, running, status, event, numThrows, throws:[{segment:{name,number,bed,multiplier}, coords:{x,y}}]}`.
`coords` are normalised to the radius of the double ring (170 mm), x to the right, y upwards
(as `feldAusBM` in x01.html: `x*R.do`, `-y*R.do`).

### CORS

All responses carry `Access-Control-Allow-Origin: *`. `OPTIONS` returns 204 with ACAO `*` and
`Access-Control-Allow-Methods`. The app needs only `GET`; the emulator adds `PUT, POST`, so that the
control routes work locally.
`Access-Control-Allow-Private-Network` is not sent; the app has to work without it.
**Pitfall:** Chrome (Private Network Access) can block calls from https pages to `localhost`.

## Checking

```bash
python3 -m unittest discover -s tools/erkennung-emulator           # 15 tests
python3 tools/erkennung-emulator/e2e_seite.py <output folder>      # Playwright: x01.html + emulator, T20 x3 -> remaining 321
```

## What the emulator simplifies

- **Images per throw:** `GET /api/img/cams/{i}?throw=n` returns the stored image after throw n (`0` counts like `1`). Without
  a stored image for n, the last stored one comes, then the current one. Takeout and reset clear the stored images.
- **WebSocket:** only messages of the type `state` are sent. Values of `event`: `Started`, `Throw detected`, `Takeout started`, `Takeout finished`, `Stopped`.
- **Image content:** synthetic (Pillow), with perspective distortion per camera. The warp view shows the flat board; arrows are drawn in.
- **`warp=true` without `cam`:** returns the three cameras side by side, like without `warp`.
- **MJPEG:** 5 images per second (`STREAM_FPS`), without chunked encoding (the connection is closed).
- **Bed names:** `SingleInner`, `SingleOuter`, `Double`, `Triple`, `SingleBull`, `DoubleBull`, `Outside`. The page evaluates only `single`/`double`/`triple`/`out|miss` in the name.
- **Segment names:** `S20`, `D16`, `T20`, `S25`, `D25`, for MISS `M` with number 0.
- **Status:** `Throw`, `Takeout started`, `Takeout finished`. `Takeout finished` stays until the next throw.
- **Pulling:** throws stay in the state during `Takeout started` and disappear at `Takeout finished`.
- **Restart/stop:** `PUT /api/stop` only sets `running:false`; nothing is restarted.
- **Random points:** evenly distributed per ring, no spread like real throws.
