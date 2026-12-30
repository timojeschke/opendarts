// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: detection source (window.ERK), shared by all 15 game pages.
   Two sources with the same API: "Externe Erkennung" (default localhost:3180) and "OpenDarts" (own service,
   default localhost:3200, plus GET /api/info → {"name":"OpenDarts Erkennung","connected":true,...}).
   Setting "Erkennung" (this device only, localStorage tjdarts.erkennung, never in the account): Automatisch (default), external detection, OpenDarts.
   Automatic asks OpenDarts first. Reason for the order: the external detection usually runs permanently on a dedicated PC
   (autostart, external watchdog). Whoever starts OpenDarts wants to use it. With "external detection first" OpenDarts could never win. Also,
   /api/info reports connected=true only if the service really holds the cameras; the external detection is the safe fallback.
   Never switch in the middle of a visit: only between games, or on connection loss when no darts are left on the board
   (or the loss lasts longer than VERLUST_MS; then the old source delivers nothing anyway).
   Update notice (chip in the header): /api/info also carries "api" (int) and "update" {status, version}. ERK shows a chip when the service
   is too old for this app (api < MIN_API, state "alt") or an update is pending; see "Update notice" below. All service fields are untrusted.
   The symbols of the update notice (ICON_PFADE) are Lucide icons, ISC License, see assets/vendor/LICENSE-lucide.txt.
   The pages call ERK.start({ zustand, neu }) once and ask ERK.adresse() instead of a fixed address. Without this script
   (old tests, file://) everything stays as before. */
(function () {
  'use strict';
  if (window.ERK) return;
  // On pages without sprache.js everything stays German: fallback without a dictionary
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const h = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KEY = 'tjdarts.erkennung';
  const STD_BM = 'localhost:3180', STD_OD = 'localhost:3200';
  // Port 3181 is taken by the external detection itself; previously saved default addresses count as the new default.
  const altOd = a => /^(localhost|127\.0\.0\.1):3181$/.test(a || '') ? null : a;
  const INFO_NAME = 'OpenDarts Erkennung';
  const NAMEN = { bm: 'Externe Erkennung', opendarts: 'OpenDarts' }, KURZ = { bm: 'EXT', opendarts: 'OD' };
  const MODI = ['auto', 'bm', 'opendarts'];
  const PRUEF_MS = 1200, ZWISCHEN_MS = 10000, VERLUST_MS = 20000, ADR_MAX = 80;
  const ADR_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:\d{1,5})?$/;

  // Address like "localhost:3200": drop scheme and path, keep only host and port. Invalid → null.
  function adr(s) {
    if (typeof s !== 'string') return null;
    const t = s.trim().replace(/^\w+:\/\//, '').replace(/\/.*$/, '');
    if (!t || t.length > ADR_MAX || !ADR_RE.test(t)) return null;
    const p = t.split(':')[1]; if (p !== undefined && +p > 65535) return null;
    return t }

  function laden() {
    let o = null; try { o = JSON.parse(localStorage.getItem(KEY) || 'null') } catch (e) {}
    o = o && typeof o === 'object' ? o : {};
    // Older settings: unknown mode values fall back to 'bm', the address used to be stored under 'ad'
    return { modus: MODI.includes(o.modus) ? o.modus : 'bm', bm: adr(o.bm) || adr(o.ad) || '', od: altOd(adr(o.od)) || STD_OD } }
  let einst = laden();
  let aktiv = einst.modus === 'opendarts' ? 'opendarts' : 'bm';
  let cfg = null, laeuft = null, verlustAb = 0, hoerer = [], intervall = null;
  let verbunden = '';   // Address the running connection still uses after the setting changed; '' = as set
  let ersatz = '';      // The page's own (older) address setting, as last passed to adresse()

  const eingestellt = () => aktiv === 'opendarts' ? einst.od : (einst.bm || adr(ersatz) || STD_BM);
  const adresse = fallback => { if (fallback) ersatz = fallback; return verbunden || eingestellt() };
  const name = () => aktiv === 'bm' ? Sprache.t('Externe Erkennung') : NAMEN[aktiv];
  // Status words followed by the source name: German and in the page language (the pages already hand over their texts translated)
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const STATUS_WOERTER = ['VERBUNDEN', 'VERBINDET', 'ERKENNUNG GESTOPPT', 'KALIBRIEREN', 'NEUSTART', 'ZURÜCKSETZEN'];
  const STATUS_UEBERSETZT = [Sprache.t('VERBUNDEN'), Sprache.t('VERBINDET'), Sprache.t('ERKENNUNG GESTOPPT'), Sprache.t('KALIBRIEREN'), Sprache.t('NEUSTART'), Sprache.t('ZURÜCKSETZEN')];
  const STATUS_ZEIGEN = () => new RegExp('^(' + [...new Set([...STATUS_WOERTER, ...STATUS_UEBERSETZT])].map(escRe).join('|') + ')');
  // Most players have no camera detection. As long as this device never reached one, its absence is no fault: the header shows
  // manual entry instead of a red warning. After the first connection a loss is reported as before.
  const CONNECTED_KEY = 'tjdarts.erkennung.connected';
  const SEARCH_TEXTS = ['ERKENNUNG NICHT GEFUNDEN', 'VERBINDET NEU ...', 'KEIN BOARD'].flatMap(text => [text, Sprache.t(text)]);
  const CONNECTED_TEXTS = ['VERBUNDEN', Sprache.t('VERBUNDEN')];
  let everConnected = false, byHand = false;
  // Chosen on purpose: a player who picked OpenDarts or entered an address of their own has a detection and wants to know when it is missing
  const detectionChosen = () => einst.modus === 'opendarts' || !!einst.bm || einst.od !== STD_OD || (adr(ersatz) || STD_BM) !== STD_BM;
  try { everConnected = localStorage.getItem(CONNECTED_KEY) === '1' } catch (e) {}   // storage blocked: remembered until the page is left
  function rememberConnection() {
    if (everConnected) return;
    everConnected = true;
    try { localStorage.setItem(CONNECTED_KEY, '1') } catch (e) {} }
  // Text after the camera status: only when the connection is up or being established (not for "NICHT GEFUNDEN" or long warnings)
  function beschrifte(led, text) {
    const t = String(text == null ? '' : text);
    const searching = SEARCH_TEXTS.includes(t);
    if (led === 'an' || CONNECTED_TEXTS.includes(t)) rememberConnection();   // a yellow lamp alone may only be an attempt (reset, restart)
    byHand = searching && !everConnected && !detectionChosen();
    if (byHand) return Sprache.t('EINGABE PER HAND');
    const zeigen = led === 'an' || (led === 'halb' && STATUS_ZEIGEN().test(t));
    return zeigen ? t + ' · ' + name() : t }
  // Short marks for narrow headers (phone hides the status text): CSS ::after reads data-erk
  function kennzeichnen(led) {
    const e = document.querySelector('.status'); if (!e) return;
    e.classList.toggle('by-hand', byHand);
    if (byHand) { e.removeAttribute('data-erk'); e.title = Sprache.t('Keine Kamera-Erkennung verbunden. Würfe per Hand eintragen.'); return }
    if (led === 'an' || led === 'halb') { e.setAttribute('data-erk', KURZ[aktiv]); e.title = Sprache.t('Erkennung über {name}', { name: name() }) } else e.removeAttribute('data-erk') }

  // ---------- Checking ----------
  async function holen(a, pfad) {
    const ac = typeof AbortController === 'function' ? new AbortController() : null, t = setTimeout(() => { try { ac && ac.abort() } catch (e) {} }, PRUEF_MS);
    try {
      const r = await fetch('http://' + a + pfad, ac ? { cache: 'no-store', signal: ac.signal } : { cache: 'no-store' });
      if (!r.ok) return null;
      return await r.json().catch(() => ({}))
    } catch (e) { return null } finally { clearTimeout(t) } }
  // OpenDarts is there: /api/info reports the service name and connected=true (cameras held)
  async function openDartsDa() { const j = await holen(einst.od, '/api/info'); return !!j && j.name === INFO_NAME && j.connected === true }
  async function bmDa() { return (await holen(einst.bm || STD_BM, '/api/state')) !== null }

  function zustand() {
    try { const z = cfg && cfg.zustand ? cfg.zustand() : null; return { laeuft: !!(z && z.laeuft), verbunden: !!(z && z.verbunden), wuerfe: (z && +z.wuerfe) || 0 } }
    catch (e) { return { laeuft: false, verbunden: false, wuerfe: 0 } } }
  function darfWechseln() {
    const z = zustand();
    if (z.verbunden) verlustAb = 0; else if (!verlustAb) verlustAb = Date.now();
    if (!z.laeuft) return true;                    // between games
    if (z.verbunden) return false;                 // running game with a connection
    return z.wuerfe === 0 || Date.now() - verlustAb >= VERLUST_MS }   // Loss: only when no darts are left

  function setzeAktiv(ziel, neu) {
    if (ziel === aktiv && (!verbunden || verbunden === eingestellt())) { verbunden = ''; return false }
    verbunden = '';
    aktiv = ziel; beschriften(); hoerer.slice().forEach(f => { try { f(aktiv) } catch (e) {} });
    if (neu && cfg && typeof cfg.neu === 'function') { try { cfg.neu() } catch (e) {} }
    return true }

  // Determine the source. neu=true: the page still has a connection to the old source and must switch it (between games).
  function waehle(neu) {
    if (laeuft) return laeuft;                      // a check is already running: wait for its result, do not ask twice
    const lauf = (async () => {
      if (!darfWechseln()) return aktiv;
      const ziel = einst.modus === 'auto' ? ((await openDartsDa()) ? 'opendarts' : 'bm') : einst.modus;
      if (darfWechseln()) setzeAktiv(ziel, neu);    // check once more after waiting: a game may have started meanwhile
      return aktiv })();
    laeuft = lauf;
    const frei = () => { if (laeuft === lauf) laeuft = null };
    lauf.then(frei, frei);
    return lauf }

  // ---------- Setting ----------
  function setze(neu) {
    const n = { modus: einst.modus, bm: einst.bm, od: einst.od };
    if (neu && MODI.includes(neu.modus)) n.modus = neu.modus;
    if (neu && 'bm' in neu) { const a = String(neu.bm || '').trim() === '' ? '' : adr(neu.bm); if (a === null) return false; n.bm = a }
    if (neu && 'od' in neu) { const a = String(neu.od || '').trim() === '' ? STD_OD : adr(neu.od); if (a === null) return false; n.od = a }
    const bisher = adresse(); einst = n;
    if (cfg && (verbunden || bisher !== eingestellt())) verbunden = bisher;   // applied by waehle() once a reconnect is allowed
    try { localStorage.setItem(KEY, JSON.stringify(n)) } catch (e) {}
    if (cfg) waehle(true);
    return true }

  // ---------- Settings dialog: section "Erkennung" before "Erkennung steuern" ----------
  const CSS = '#erkAbschnitt .segmente{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;border:1px solid var(--linie2)}'
    + '#erkAbschnitt .segmente button{min-height:52px;padding:0 16px;font-family:var(--zahl);font-size:20px;letter-spacing:1.5px;color:var(--grau);background:none;border:0;cursor:pointer;overflow-wrap:anywhere}'
    + '#erkAbschnitt .segmente button+button{border-left:1px solid var(--linie2)}'
    + '#erkAbschnitt .segmente button:hover{color:var(--weiss)} #erkAbschnitt .segmente button.an{background:var(--rot);color:var(--weiss)}'
    + '#erkAbschnitt .erk-feld{display:grid;grid-template-columns:minmax(0,9.5em) minmax(0,1fr);align-items:center;gap:var(--s1);margin-top:var(--s2)}'
    + '#erkAbschnitt label{font-family:var(--zahl);font-size:17px;letter-spacing:1.5px;color:var(--grau)}'
    + '#erkAbschnitt input{width:100%;min-width:0;min-height:48px;padding:0 16px;background:var(--schwarz);border:1px solid var(--linie2);color:var(--weiss);font-family:var(--zahl);font-size:22px;letter-spacing:1.5px}'
    + '#erkAbschnitt input:focus{outline:2px solid var(--rot);outline-offset:0} #erkAbschnitt input.falsch{border-color:var(--rot-hell)}'
    + '#erkAbschnitt .erk-hinweis{margin:var(--s2) 0 0;font-family:var(--text);font-size:13px;line-height:1.5;color:var(--grau)}'
    + '@media (max-width:520px){#erkAbschnitt .segmente{grid-auto-flow:row}#erkAbschnitt .segmente button+button{border-left:0;border-top:1px solid var(--linie2)}#erkAbschnitt .erk-feld{grid-template-columns:minmax(0,1fr)}}'
    + '@media (max-width:760px){.status[data-erk]::after{content:attr(data-erk);margin-left:6px;font-size:13px;letter-spacing:1px;color:var(--grau)}}';

  function dialogBauen() {
    const inhalt = document.querySelector('#einst .inhalt'); if (!inhalt || document.getElementById('erkAbschnitt')) return;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const box = document.createElement('div'); box.className = 'abschnitt'; box.id = 'erkAbschnitt';
    box.innerHTML = '<div class="lbl">' + h(Sprache.t('ERKENNUNG')) + '</div>'
      + '<div class="segmente" id="erkModus" role="radiogroup" aria-label="' + h(Sprache.t('Erkennung')) + '">'
      + '<button type="button" role="radio" data-m="auto">' + h(Sprache.t('AUTOMATISCH')) + '</button><button type="button" role="radio" data-m="bm">' + h(Sprache.t('EXTERNE ERKENNUNG')) + '</button><button type="button" role="radio" data-m="opendarts">OPENDARTS</button></div>'
      + '<div class="erk-feld"><label for="erkBm">' + h(Sprache.t('ADRESSE DER EXTERNEN ERKENNUNG')) + '</label><input id="erkBm" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="' + ADR_MAX + '" placeholder="' + STD_BM + '"></div>'
      + '<div class="erk-feld"><label for="erkOd">' + h(Sprache.t('OPENDARTS-ADRESSE')) + '</label><input id="erkOd" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="' + ADR_MAX + '" placeholder="' + STD_OD + '"></div>'
      + '<p class="erk-hinweis" id="erkHinweis"></p>';
    const steuern = document.getElementById('eAktionen'), ziel = steuern && steuern.closest('.abschnitt');
    if (ziel) inhalt.insertBefore(box, ziel); else inhalt.insertBefore(box, inhalt.firstChild);
    box.querySelectorAll('#erkModus button').forEach(b => { b.onclick = () => { setze({ modus: b.dataset.m }); dialogZeigen() } });
    [['erkBm', 'bm'], ['erkOd', 'od']].forEach(([id, feld]) => {
      const e = document.getElementById(id);
      e.onchange = () => { const ok = setze({ [feld]: e.value }); e.classList.toggle('falsch', !ok); if (ok) dialogZeigen() } });
    dialogZeigen() }
  function dialogZeigen() {
    const box = document.getElementById('erkAbschnitt'); if (!box) return;
    box.querySelectorAll('#erkModus button').forEach(b => { const an = b.dataset.m === einst.modus; b.classList.toggle('an', an); b.setAttribute('aria-checked', an ? 'true' : 'false') });
    const a = document.getElementById('erkBm'), o = document.getElementById('erkOd');
    if (a && a !== document.activeElement) a.value = einst.bm; if (o && o !== document.activeElement) o.value = einst.od;
    const hinweis = document.getElementById('erkHinweis');
    if (hinweis) hinweis.textContent = (einst.modus === 'auto' ? Sprache.t('Aktiv: {name}. Zuerst OpenDarts, sonst externe Erkennung.', { name: name() }) + ' ' : '')
      + Sprache.t('Ein Wechsel gilt zwischen den Spielen, nie mitten in einer Aufnahme. Gilt nur für dieses Gerät.') }
  // The buttons under "ERKENNUNG STEUERN" talk to the same API, whichever source is active
  function beschriften() {
    const o = document.getElementById('bmOeffnen'); if (o) o.hidden = aktiv === 'opendarts';   // OpenDarts has (yet) no interface under /
    dialogZeigen() }

  // ---------- Update notice: chip in the header that opens a card ----------
  // The service reports {api, update:{status, version}} in /api/info. Everything from there is untrusted:
  // status against a whitelist, version against VERSION_RE, output only via textContent and setAttribute (DOM nodes, no markup strings).
  const MIN_API = 1;                               // lowest service API this app works with; a lower or missing "api" means state "alt"
  const UPDATE_STATUS = ['verfuegbar', 'bereit', 'installer_noetig', 'fehler'];   // "aktuell" and anything unknown: no chip
  const MIT_VERSION = ['verfuegbar', 'bereit', 'installer_noetig'];              // the texts name the version: without a valid one nothing is shown
  const VERSION_RE = /^[0-9]{1,4}(\.[0-9]{1,4}){1,3}$/;
  const UPDATE_KEY = 'tjdarts.erkennung.update', UPDATE_GESEHEN_MAX = 20;
  const UPDATE_MS = 300000, KARTE_MS = 9000;      // poll every 5 min; the card that opens by itself closes after 9 s
  // Install guide: the app ships none; the public download page of the Windows detection carries the installer and its guide
  const ANLEITUNG_URL = { de: 'https://opendarts.eu/downloads/', en: 'https://opendarts.eu/en/downloads/' };
  const ICON_PFADE = {
    ok: ['M22 11.08V12a10 10 0 1 1-5.93-9.14', 'm9 11 3 3L22 4'],
    pak: ['m7.5 4.27 9 5.15', 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z', 'm3.3 7 8.7 5 8.7-5', 'M12 22V12'],
    warn: ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01'],
    dl: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
    stop: ['M12 8v4', 'M12 16h.01', 'M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86Z'],
    x: ['M18 6 6 18M6 6l12 12'] };
  const ART_ICON = { bereit: 'ok', installer_noetig: 'pak', fehler: 'warn', verfuegbar: 'dl', alt: 'stop' };
  const versionOk = v => typeof v === 'string' && VERSION_RE.test(v);

  // Service answer → null (no chip) or { art, version }. art is one of bereit | verfuegbar | installer_noetig | fehler | alt.
  function updateZustand(info) {
    if (!info || typeof info !== 'object' || Array.isArray(info) || info.name !== INFO_NAME) return null;   // not our service: nothing to say
    if (!Number.isInteger(info.api) || info.api < MIN_API) return { art: 'alt', version: '' };
    const u = info.update;
    if (!u || typeof u !== 'object' || Array.isArray(u) || typeof u.status !== 'string' || !UPDATE_STATUS.includes(u.status)) return null;
    const version = versionOk(u.version) ? u.version : '';
    if (MIT_VERSION.includes(u.status) && !version) return null;
    return { art: u.status, version } }
  // Texts per state; literal Sprache.t calls so that tests/sprache.test.mjs finds every key
  function updateTexte(z) {
    const v = { version: z.version };
    switch (z.art) {
      case 'bereit': return { chip: Sprache.t('Update bereit'), text: Sprache.t('Neue Erkennung {version} ist bereit. Sie startet automatisch, wenn 10 Minuten nicht geworfen wird.', v), anleitung: false };
      case 'installer_noetig': return { chip: Sprache.t('Installer nötig'), text: Sprache.t('Für die neue Erkennung {version} ist ein neues Installationspaket nötig.', v), anleitung: true };
      case 'fehler': return { chip: Sprache.t('Update-Fehler'), text: Sprache.t('Update der Erkennung fehlgeschlagen. Die bisherige Version läuft weiter.'), anleitung: false };
      case 'verfuegbar': return { chip: Sprache.t('Update lädt'), text: Sprache.t('Neue Erkennung {version} wird geladen.', v), anleitung: false };
      default: return { chip: Sprache.t('Erkennung zu alt'), text: Sprache.t('Die Erkennung ist zu alt für diese App.'), anleitung: true } } }

  const UPDATE_CSS = '.uh{--uh-kurve:cubic-bezier(.22,1,.36,1);--uh-flaeche:#1d2025;--uh-rand:#3b3e45;font-family:var(--text,"Archivo",system-ui,sans-serif);color:#f3f2ee;box-sizing:border-box}'
    + '.uh *{box-sizing:border-box}'
    + '.uh .uh-ic{flex:none;display:flex;width:24px;height:24px;align-items:center;justify-content:center}'
    + '.uh .uh-ic.i-bereit{color:#3ad16a}.uh .uh-ic.i-installer_noetig{color:#f5b301}.uh .uh-ic.i-fehler,.uh .uh-ic.i-alt{color:#ff6b70}.uh .uh-ic.i-verfuegbar{color:#f3f2ee}'
    + '.uh .uh-tx{margin:0;font-size:15px;line-height:1.45;color:#f3f2ee}'
    + '.uh .uh-kn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 16px;border:0;background:#c81f26;color:#fff;text-decoration:none;font-family:var(--hl,"Barlow Condensed",Impact,sans-serif);font-weight:800;font-size:18px;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap;cursor:pointer;box-shadow:0 4px 12px rgba(200,31,38,.3);transition:transform .18s var(--uh-kurve),background-color .18s var(--uh-kurve),box-shadow .18s var(--uh-kurve)}'
    + '.uh .uh-x{flex:none;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0;border:1px solid var(--uh-rand);background:#23262c;color:#f3f2ee;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.4);transition:transform .18s var(--uh-kurve),background-color .18s var(--uh-kurve)}'
    + '@media (hover:hover) and (pointer:fine){.uh .uh-kn:hover{background:#e3242b;box-shadow:0 6px 16px rgba(200,31,38,.38)}.uh .uh-x:hover{background:#2f3238}}'
    + '.uh .uh-kn:active,.uh .uh-x:active{transform:scale(.97)}.uh .uh-kn:active{background:#f2444a}.uh .uh-x:active{background:#3a3d44}'
    + '.uh button:focus-visible,.uh a:focus-visible{outline:2px solid #f3f2ee;outline-offset:3px}'
    + '@keyframes uh-ein{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}'
    + '@media (prefers-reduced-motion:reduce){.uh,.uh *{animation:none!important;transition:none!important}}'
    + '.uh-c-chip{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;border:1px solid var(--uh-rand);background:#23262c;color:#f3f2ee;font-family:var(--hl,"Barlow Condensed",Impact,sans-serif);font-weight:800;font-size:18px;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.4);transition:transform .18s var(--uh-kurve),background-color .18s var(--uh-kurve);flex:none;animation:uh-ein .32s var(--uh-kurve) both}'
    + '@media (hover:hover) and (pointer:fine){.uh-c-chip:hover{background:#2f3238}}'
    + '.uh-c-chip:active{transform:scale(.97);background:#3a3d44}.uh-c-chip[aria-expanded=true]{background:#2f3238;border-color:#85847e}'
    + '.uh-c-chip[hidden],.uh-c-pan[hidden]{display:none}'
    + '.uh-c-pan{position:fixed;top:76px;right:24px;z-index:60;width:min(380px,calc(100vw - 32px));padding:16px;background:var(--uh-flaeche);border:1px solid var(--uh-rand);box-shadow:0 16px 40px rgba(0,0,0,.55);animation:uh-ein .28s var(--uh-kurve) both}'
    + '.uh-c-pan .uh-zl{display:flex;align-items:flex-start;gap:12px}.uh-c-pan .uh-tx{flex:1;min-width:0}.uh-c-pan .uh-kn{margin:16px 0 0 36px}'
    // Below 1000 px (tablet portrait, 4:3 landscape tablets): icon only, otherwise the chip pushes the mode line ("First to 3 legs …") out of the header (measured at 820 px)
    + '@media (max-width:1000px){.uh-c-chip .uh-lb{display:none}.uh-c-chip{padding:0;width:44px;justify-content:center}}'
    + '@media (max-width:640px){.uh-c-chip{margin-right:8px}.uh-c-pan{right:16px;top:84px}}';

  function svgIcon(name, groesse) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    [['width', groesse], ['height', groesse], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', 2], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]
      .forEach(([k, v]) => s.setAttribute(k, String(v)));
    ICON_PFADE[name].forEach(d => { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.appendChild(p) });
    return s }
  function el(tag, klasse, text) { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text != null) e.textContent = text; return e }
  function iconBox(art, groesse) { const b = el('span', 'uh-ic i-' + art); b.appendChild(svgIcon(ART_ICON[art], groesse)); return b }

  function gesehenLesen() { try { const a = JSON.parse(localStorage.getItem(UPDATE_KEY) || '[]'); return Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(-UPDATE_GESEHEN_MAX) : [] } catch (e) { return [] } }
  function gesehenMerken(schluessel) { const a = gesehenLesen(); if (!a.includes(schluessel)) a.push(schluessel); try { localStorage.setItem(UPDATE_KEY, JSON.stringify(a.slice(-UPDATE_GESEHEN_MAX))) } catch (e) {} }
  const schluesselVon = z => z.art + ':' + z.version;

  let autoOffen = false, updateZ = null, chipEl = null, karteEl = null, zuTimer = null, updateIntervall = null, docHoerer = false;
  function karteZu() { autoOffen = false; if (zuTimer) { clearTimeout(zuTimer); zuTimer = null } if (karteEl) karteEl.hidden = true; if (chipEl) chipEl.setAttribute('aria-expanded', 'false') }
  function karteAuf(automatisch) {
    if (!karteEl) return;
    autoOffen = !!automatisch; karteEl.hidden = false; chipEl.setAttribute('aria-expanded', 'true');
    if (zuTimer) clearTimeout(zuTimer);
    zuTimer = automatisch ? setTimeout(() => { zuTimer = null; if (karteEl && !karteEl.matches(':hover') && !karteEl.contains(document.activeElement)) karteZu() }, KARTE_MS) : null }
  function updateEntfernen() { karteZu(); if (chipEl) chipEl.remove(); if (karteEl) karteEl.remove(); chipEl = karteEl = null; updateZ = null }
  function updateBauen(z) {
    const t = updateTexte(z), knopf = document.getElementById('btnEinst'); if (!knopf || !knopf.parentNode) return;
    if (!document.getElementById('erkUpdateCss')) { const st = el('style'); st.id = 'erkUpdateCss'; st.textContent = UPDATE_CSS; document.head.appendChild(st) }
    updateEntfernen(); updateZ = z;
    const chip = el('button', 'uh uh-c-chip'); chip.type = 'button'; chip.setAttribute('aria-expanded', 'false'); chip.setAttribute('aria-label', t.chip); chip.title = t.chip;
    chip.appendChild(iconBox(z.art, 20)); chip.appendChild(el('span', 'uh-lb', t.chip));
    const karte = el('div', 'uh uh-c-pan'); karte.setAttribute('role', 'status'); karte.hidden = true;
    const zeile = el('div', 'uh-zl'); zeile.appendChild(iconBox(z.art, 22)); zeile.appendChild(el('p', 'uh-tx', t.text));
    if (z.art !== 'alt') {   // "alt" stays: the chip is the permanent hint, only the card can be closed
      const x = el('button', 'uh-x'); x.type = 'button'; x.setAttribute('aria-label', Sprache.t('Hinweis schließen')); x.appendChild(svgIcon('x', 20));
      x.addEventListener('click', () => { gesehenMerken(schluesselVon(z)); karteZu() }); zeile.appendChild(x) }
    karte.appendChild(zeile);
    if (t.anleitung) { const a = el('a', 'uh-kn', Sprache.t('Anleitung')); a.href = Sprache.aktuell === 'en' ? ANLEITUNG_URL.en : ANLEITUNG_URL.de; a.target = '_blank'; a.rel = 'noopener'; karte.appendChild(a) }
    chip.addEventListener('click', () => { if (karte.hidden) karteAuf(false); else karteZu() });
    knopf.parentNode.insertBefore(chip, knopf); document.body.appendChild(karte);
    chipEl = chip; karteEl = karte;
    if (!docHoerer) { docHoerer = true;
      document.addEventListener('keydown', e => { if (e.key === 'Escape') karteZu() });
      document.addEventListener('click', e => { if (karteEl && !karteEl.hidden && !autoOffen && !karteEl.contains(e.target) && !(chipEl && chipEl.contains(e.target))) karteZu() }) }
    const sk = schluesselVon(z);
    if (!gesehenLesen().includes(sk)) { gesehenMerken(sk); karteAuf(true) } }   // opens once per state and version
  function updateZeigen(z) {
    if (!z) { if (chipEl) updateEntfernen(); return }
    if (updateZ && schluesselVon(updateZ) === schluesselVon(z) && chipEl) return;
    try { updateBauen(z) } catch (e) {} }
  // Ask the OpenDarts service (never the external detection) for api and update status
  async function updatePruefen() {
    if (einst.modus === 'bm') { updateZeigen(null); return null }
    const z = updateZustand(await holen(einst.od, '/api/info'));
    updateZeigen(z); return z }

  // opt: { zustand: () => ({ laeuft, verbunden, wuerfe }), neu: () => void }
  function start(opt) {
    cfg = opt || null;
    try { dialogBauen(); beschriften() } catch (e) {}
    if (window.ScreenWake && cfg) window.ScreenWake.start(zustand);
    if (!updateIntervall && cfg && typeof document.createElement === 'function') { updateIntervall = setInterval(() => { if (!document.hidden) updatePruefen() }, UPDATE_MS); updatePruefen() }
    if (!intervall && cfg) intervall = setInterval(() => { if (!document.hidden && (einst.modus !== 'bm' || verbunden)) waehle(true) }, ZWISCHEN_MS);
    return waehle(false) }
  const beiWechsel = f => { if (typeof f === 'function') hoerer.push(f) };

  window.ERK = { start, waehle, setze, adresse, name, beschrifte, kennzeichnen, openDartsDa, bmDa, beiWechsel, darfWechseln, adr, MIN_API, updateZustand, updateTexte, versionOk, updatePruefen,
    aktiv: () => aktiv, modus: () => einst.modus, einstellung: () => ({ ...einst }), neuLaden: () => { einst = laden(); aktiv = einst.modus === 'opendarts' ? 'opendarts' : 'bm' } };
})();
