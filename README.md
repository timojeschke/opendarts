# OpenDarts

OpenDarts is a free web app for playing and practising steel-tip darts. It runs in the browser on phones, tablets and PCs, at the board at home or in a club.

- **Live app:** [app.opendarts.eu](https://app.opendarts.eu)
- **Project site:** [opendarts.eu](https://opendarts.eu)

![Render of the three camera arms around a dartboard, universal wall mount](docs/camera-arms-universal.png)

*Render of the camera arms (universal wall mount). Work in progress.*

## What is in this repository

This repository contains the web app and its server. The camera detection software is **not** part of it: it is free to use but not open source, and is published separately on the [releases page](https://github.com/timojeschke/opendarts/releases) once available. The app talks to a detection service over a local interface; without one, you enter your throws by hand. A board emulator for development lives in `tools/bm-emulator/`.

## Features

- Game modes: X01 (170, 301, 501, 701 or 1001), 61, 121, 100 Darts, Cricket, Around the Clock, Shanghai, Killer, Baseball, Bob's 27, Half-It, Random Checkout, party and group play, Doubles round, 170 ladder, plus checkout, scoring and T20 practice
- Adjustable rules: double in/out, master out, legs and sets, bot opponent
- Accounts with login, profile picture, friends and badges
- Online matches with friends
- Guest players: join with your own account at someone else's board via code or QR code
- Statistics and heatmaps for every game
- Throw detection via the Autodarts Board Manager interface (local, at the board) or a separate detection service
- German and English, spoken score announcements (custom voice packs can be loaded)
- Optional, voluntary training data

## Layout

- `*.html`: one page per game, plus `index.html` (game selection), `login.html`, `profil.html`
- `assets/`: scripts, styles, fonts (licences included), `vendor/qrcode.js`
- `api/`: server in Python (standard library only, SQLite), described in `api/LIESMICH.md` (German)
- `scripts/build.mjs`: minifies the pages into `dist/` (esbuild)
- `tests/`: web tests for the Node test runner
- `tools/bm-emulator/`: emulator for a detection board

Code comments and the API notes are in German.

## Running locally

Requirements: Node.js 20 or newer, Python 3.12 or newer.

```bash
npm ci --ignore-scripts
node scripts/build.mjs                  # writes dist/
cp .env.example .env                    # fill in values, see comments in the file
export DARTS_DB=/tmp/opendarts.db DARTS_API_PORT=8122 DARTS_COOKIE_SECURE=0
python3 -I api/darts_api.py konto-anlegen --name admin --rolle admin   # prints an invitation link
python3 -E -s api/darts_api.py          # API on 127.0.0.1:8122
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

The pages call the API under `/api/` on the same origin, so put a reverse proxy (for example nginx) in front that forwards `/api/` to the API port. All commands are listed in `api/LIESMICH.md`.

## Tests

```bash
node --test tests/                                              # web tests
python3 -m unittest discover -s api -p 'test_*.py'              # API tests
```

Some browser tests (`tests/e2e_*.py`) additionally need Playwright.

Please report bugs and ideas as an [issue](https://github.com/timojeschke/opendarts/issues).

## License

Copyright (C) 2026 OpenDarts contributors

OpenDarts is licensed under the GNU Affero General Public License, version 3 or later (AGPL-3.0-or-later); see [LICENSE](LICENSE). If you offer a modified version as a network service, you must make the source of your version available. Fonts and `assets/vendor/qrcode.js` have their own licences, see `assets/fonts/LIZENZ.md` and `assets/vendor/`.

Earlier revisions of this repository (documentation only) were published under the MIT License.

**Not covered by this licence:** the 3D print files for the camera arms (STL/3MF) are not part of this repository and come with their own licence for private use. The render image above only shows the design; it does not grant any rights to the print files. The detection software has its own licence terms.

---

Autodarts, Target, Corona, Winmau and Plasma are named only to describe compatibility. Windows is a trademark of the Microsoft group of companies. All trademarks belong to their respective owners.
