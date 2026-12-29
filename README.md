<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" alt="OpenDarts logo" width="120">
  </picture>
</p>

<h1 align="center">OpenDarts</h1>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0-or-later" src="https://img.shields.io/badge/license-AGPL--3.0--or--later-e3242b"></a>
  <a href="https://app.opendarts.eu"><img alt="Live app" src="https://img.shields.io/badge/app-app.opendarts.eu-0c0d0f"></a>
</p>

OpenDarts is a free web app for playing and practising steel-tip darts. It runs in the browser on phones, tablets and PCs, at the board at home or in a club.

- **Live app:** [app.opendarts.eu](https://app.opendarts.eu)
- **Project site:** [opendarts.eu](https://opendarts.eu)

![Render of the three camera arms around a dartboard, universal wall mount](docs/camera-arms-universal.png)

*Render of the camera arms (universal wall mount). Work in progress.*

## What is in this repository

This repository contains the web app and its server. The camera detection software is free to use and is published separately on the [releases page](https://github.com/timojeschke/opendarts/releases) once available. The app talks to a detection service over a local interface; without one, you enter your throws by hand. A board emulator for development lives in `tools/erkennung-emulator/`.

## Features

- Game modes: X01 (170, 301, 501, 701 or 1001), 61, 121, 100 Darts, Cricket, Around the Clock, Shanghai, Killer, Baseball, Bob's 27, Half-It, Random Checkout, party and group play, Doubles round, 170 ladder, plus checkout, scoring and T20 practice
- Adjustable rules: double in/out, master out, legs and sets, bot opponent
- Accounts with login, profile picture, friends and badges
- Online matches with friends
- Guest players: join with your own account at someone else's board via code or QR code
- Statistics and heatmaps for every game
- Throw detection through a local board interface or a separate detection service
- German and English, spoken score announcements (no voice packs included; you can load your own)
- Optional, voluntary training data

## Layout

- `*.html`: one page per game, plus `index.html` (game selection), `login.html`, `profil.html`
- `assets/`: scripts, styles, fonts (licences included), `vendor/qrcode.js`
- `api/`: server in Python (standard library, plus Pillow for images; SQLite), described in `api/LIESMICH.md`
- `scripts/build.mjs`: minifies the pages into `dist/` (esbuild)
- `tests/`: web tests for the Node test runner
- `tools/erkennung-emulator/`: emulator for a detection board

The project is being translated to English. Test names, some file names and identifiers, most paths and fields of the API, database columns, commands, environment variables and a few code comments are still in German.

## Running locally

Requirements: Python 3.13, Node.js 26, nginx.

Pillow (`python3-pil`) is optional: profile pictures and the images of the emulator need it, and without it their tests are skipped.

Install, build and create the first account:

```bash
npm ci --ignore-scripts
node scripts/build.mjs                  # writes dist/
mkdir -p "$HOME/.local/share/opendarts"
chmod 700 "$HOME/.local/share/opendarts"   # only your user may read the database
export DARTS_DB="$HOME/.local/share/opendarts/opendarts.db" DARTS_API_PORT=8122
export DARTS_COOKIE_SECURE=0   # plain http on your own machine
export DARTS_ORIGINS=http://127.0.0.1:8080,http://localhost:8080   # addresses of the pages; write requests from other origins are refused
python3 -I api/darts_api.py konto-anlegen --name admin --rolle admin   # prints an invitation link
```

The API reads its settings from the environment; it does not load a file. `.env.example` lists the main variables.

### Start

The pages call the API under `/api/` on the same origin, so a reverse proxy serves `dist/` and forwards `/api/` to the API port. Save this nginx configuration as `opendarts-nginx.conf` in the repository folder:

```nginx
pid opendarts-nginx.lock;       # process id file
error_log stderr;
events {}
http {
    types {
        text/html                 html;
        text/css                  css;
        application/javascript    js;
        application/json          json;
        application/manifest+json webmanifest;
        image/svg+xml             svg;
        image/png                 png;
        image/x-icon              ico;
        font/woff2                woff2;
        text/plain                txt;
    }
    access_log off;
    client_body_temp_path .nginx-body;
    proxy_temp_path .nginx-proxy;
    fastcgi_temp_path .nginx-fastcgi;
    uwsgi_temp_path .nginx-uwsgi;
    scgi_temp_path .nginx-scgi;
    server {
        listen 127.0.0.1:8080;
        root dist;
        client_max_body_size 7m;        # optional training images
        location / {
            try_files $uri $uri.html $uri/ =404;
        }
        location /api/ {
            proxy_pass http://127.0.0.1:8122;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
        }
    }
}
```

Then, in the same shell:

```bash
python3 -E -s api/darts_api.py &                          # API on 127.0.0.1:8122
nginx -e stderr -p "$PWD" -c opendarts-nginx.conf         # pages and /api/ on http://127.0.0.1:8080
```

Open the invitation link to finish the account.

Stop the proxy with the same nginx command plus `-s stop`, and the API with `kill %1` in the same shell. All commands of the API are listed in `api/LIESMICH.md`.

This example is for local use: it listens on 127.0.0.1 only. Run it as a normal user; the worker processes of nginx cannot read the home folder of the administrator account. Before you open it to a network, you need TLS and your public address in `DARTS_ORIGINS`. You also need the rules of the section "Access (nginx)" in `api/LIESMICH.md`. This example does not contain them.

Behind TLS, set `DARTS_COOKIE_SECURE` to 1.

## Tests

```bash
node --test tests/*.test.mjs                                    # web tests
python3 -m unittest discover -s api -p 'test_*.py'              # API tests
node --test tests/regelmodell/*.test.mjs                        # model of the game rules
python3 -m unittest discover -s tools/erkennung-emulator -p 'test_*.py'   # emulator of a recognition service
python3 -m unittest discover -s scripts -p 'test_*.py'          # licence check
```

`node --test tests/spiele-gate/*.test.mjs` plays whole games against the model and takes much longer. Some browser tests (`tests/e2e_*.py`) additionally need Playwright.

Please report bugs and ideas as an [issue](https://github.com/timojeschke/opendarts/issues). See [CONTRIBUTING.md](CONTRIBUTING.md) to contribute and [SECURITY.md](SECURITY.md) for vulnerabilities.

## License

Copyright (C) 2026 OpenDarts contributors

OpenDarts is licensed under the GNU Affero General Public License, version 3 or later (AGPL-3.0-or-later); see [LICENSE](LICENSE). If you offer a modified version as a network service, you must make the source of your version available. Fonts, `assets/vendor/qrcode.js` and some icons (Lucide, Octicons) have their own licences, see `assets/fonts/LIZENZ.md` and `assets/vendor/`.

**Name and logo:** the AGPL gives no trademark rights in the name OpenDarts or the logo, and the copyright in the logo files is reserved; see [LICENSE-logo.txt](LICENSE-logo.txt). All AGPL rights to the source code stay untouched. Forks that prepare contributions to this project, and copies and builds of the unmodified source, may keep name and logo.

**Not covered by this licence:** the CAD model and the 3D print files for the camera arms (STL/3MF) are not part of this repository and come with their own licence for private use. The render image above is under the AGPL like the rest of this repository; it grants no rights to the model or the print files.

---

Windows is a trademark of the Microsoft group of companies. All trademarks belong to their respective owners.
