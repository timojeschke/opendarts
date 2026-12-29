// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: training data in the game (x01.html; source per throw: window.ERK.aktiv()).
   Purpose: collect camera images of the board together with the throw result in order to train an own dart detection later.
   Only for players with an account and consent (profile > training data). Bots, online opponents and players without an account are never included.
   Flow: when the detection recognises a dart, the page immediately fetches the three camera images (/api/img/cams/{i}?throw=n) and buffers them
   as Base64. Finished visits wait, because UNDO can still reopen them: the oldest is released when more than MAX_WARTEND wait, all of them when
   the game is over or a new one starts. UNDO throws all waiting visits and the images of the running one away; a withdrawn consent, a logout and
   another account do the same. Released visits are uploaded one after the other, at most MAX_FREIGEGEBEN queue behind a slow upload. Then
   one POST /api/trainingsdaten per dart goes out: bm = throw as detected, final = booked throw after correction, quelle = 'bm'
   (external detection) or 'opendarts' (own detection), aufnahme = random id of the visit. Visits that are still waiting when
   the page is left or reloaded are lost.
   Errors are discarded silently; only a 429 with a short Retry-After (rate limit, decode slot busy) is retried a limited number of times so that no images
   are lost. Every POST ends after UPLOAD_TIMEOUT_MS. The game always continues. API contract: api/LIESMICH.md, section "Donating training data".
   ?throw=n returns the images for throw n (from 1) of the current visit, from either detection. */
(function () {
  'use strict';
  if (window.TD) return;
  const TD_BREITE = 1280, TD_HOEHE = 720;        // Image size the page requests from the detection
  const KAMERAS = [0, 1, 2], MAX_DARTS = 3;
  const BILD_TIMEOUT_MS = 6000, BILD_MAX_BYTES = 1536 * 1024, BLINK_MS = 900, SPIELENDE_PRUEFEN_MS = 500;
  const MAX_WARTEND = 4;                          // finished visits held back for UNDO; memory: at most 9 images each
  const MAX_FREIGEGEBEN = 6;                      // released visits queued behind a slow upload; beyond that the oldest is dropped
  const UPLOAD_TIMEOUT_MS = 30000;                // per POST (up to 6 MB); without it one hanging request would stop all uploads
  const STILL = new Set([0, 429, 503, 507]);     // the page discards these errors without any message
  const RETRY_MAX = 3, RETRY_STANDARD_S = 5, RETRY_WARTE_MAX_S = 30;   // 429: at most 3 attempts per dart; Retry-After over 30 s (daily limit) is not worth it
  const ID_ZEICHEN = 'abcdefghijklmnopqrstuvwxyz0123456789', ID_LAENGE = 12;

  let cfg = null, laedt = false, ichKonto = '', eigenAn = false, spielId = '', warnte = false;
  const gesperrt = new Set();   // Accounts for which the server said 403: off until reload
  const bestaetigt = new Set(); // Guest accounts for which an upload succeeded (only then does their consent count as known)
  const puffer = new Map();     // Player name -> { konto, wuerfe: [{ n, pos, bm, quelle, bilder: Promise<string[]> }] }
  let wartend = [];             // Finished visits held back, oldest first: `{ konto, spiel, darts }`
  let uhr = 0;                  // Timer that watches for the end of the game while visits wait
  const freigegeben = [];       // Released visits still to be uploaded, oldest first: `{ konto, spiel, darts, absender }`
  let laeuft = false;           // One upload at a time
  let ladelauf = 0;             // Counts consent requests and logouts: a late answer of an older request is ignored
  let zurueckGehakt = false;
  let warAbgemeldet = false;    // After a logout the account kit may still remember the old identity: ask the server again

  const zufallsId = () => { let s = ''; for (let i = 0; i < ID_LAENGE; i++) s += ID_ZEICHEN[Math.floor(Math.random() * ID_ZEICHEN.length)]; return s };
  const zahl = v => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : null);
  const wurfForm = f => ({ n: f.n | 0, m: f.m | 0, x: zahl(f.x), y: zahl(f.y) });

  // Account of the player: never bots and online opponents; own player = logged-in account, otherwise the assignment (guest, friend)
  function kontoVon(s) {
    if (!s || s.bot || s.fern) return '';
    return s.konto || (s.eigen ? ichKonto : '') || '' }
  const darfSenden = konto => !!konto && eigenAn && !gesperrt.has(konto);   // the server also demands the uploader's consent
  function eingewilligt(konto) { return darfSenden(konto) && (konto === ichKonto || bestaetigt.has(konto)) }

  function sichtbar() {
    if (!cfg || !cfg.boardOk()) return false;
    return cfg.spieler().some(s => eingewilligt(kontoVon(s))) }
  function anzeigen() {
    if (!cfg) return;
    const an = sichtbar();
    (cfg.anzeige || []).forEach(e => { if (e) e.hidden = !an }) }
  function blinken() {
    const e = cfg && cfg.anzeige && cfg.anzeige[0]; if (!e || !e.classList) return;
    e.classList.remove('blink'); void e.offsetWidth; e.classList.add('blink');
    setTimeout(() => e.classList.remove('blink'), BLINK_MS) }

  // ---------- Consent ----------
  // Own account: GET /ich/trainingsdaten. Foreign accounts have no GET; there: upload, on 403 off for this player.
  async function einwilligungLaden() {
    laedt = true;
    const lauf = ++ladelauf, vorher = ichKonto;
    try {
      const j = await window.Konto.ich(warAbgemeldet);
      if (lauf !== ladelauf) return;
      warAbgemeldet = false;
      const konto = j && j.konto ? j.konto : '';
      if (konto !== ichKonto) eigenAn = false;   // the consent of the previous account does not count for this one
      ichKonto = konto;
      const t = konto ? await window.Konto._anfrage('GET', 'ich/trainingsdaten') : null;
      if (lauf !== ladelauf) return;
      eigenAn = !!(t && t.an === true)
    } catch (e) { if (lauf !== ladelauf) return; eigenAn = false }
    if (!eigenAn || (vorher && vorher !== ichKonto)) alleVerwerfen();
    laedt = false; anzeigen() }
  function alleVerwerfen() { puffer.clear(); verwerfen() }
  function statusGeaendert(s) {
    if (s === 'online' && !laedt) einwilligungLaden();
    if (s === 'abgemeldet') { ladelauf++; laedt = false; warAbgemeldet = true; eigenAn = false; alleVerwerfen(); anzeigen() } }

  function start(opt) {
    cfg = opt;
    zurueckBeobachten();
    if (!window.Konto || !window.Konto.aktiv) return Promise.resolve();
    if (window.Konto.beiStatus) window.Konto.beiStatus(statusGeaendert);
    return einwilligungLaden() }

  // A correction can end the visit earlier. The dropped dart must not lend its images to the dart booked in its place later.
  function shortened(s, length) { const p = s && puffer.get(s.name); if (p) p.wuerfe = p.wuerfe.filter((w) => w.pos < length) }

  function matchStart() { abschicken(); puffer.clear(); spielId = zufallsId(); anzeigen() }

  // ---------- Images ----------
  function base64(bytes) {
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s) }
  async function bildHolen(kamera, n) {
    const ac = typeof AbortController === 'function' ? new AbortController() : null, t = setTimeout(() => { try { ac && ac.abort() } catch (e) {} }, BILD_TIMEOUT_MS);
    try {
      const url = 'http://' + cfg.adresse() + '/api/img/cams/' + kamera + '?throw=' + n + '&width=' + TD_BREITE + '&height=' + TD_HOEHE;
      const r = await fetch(url, ac ? { cache: 'no-store', signal: ac.signal } : { cache: 'no-store' });
      if (!r.ok) return null;
      const b = new Uint8Array(await r.arrayBuffer());
      if (b.length < 4 || b.length > BILD_MAX_BYTES || b[0] !== 0xFF || b[1] !== 0xD8) return null;   // only real JPEGs, never upload anything else
      return base64(b)
    } catch (e) { return null } finally { clearTimeout(t) } }
  const bilderHolen = n => Promise.all(KAMERAS.map(k => bildHolen(k, n))).then(l => l.filter(Boolean));

  // ---------- Hooks from the page ----------
  // Which detection delivered the throw: 'bm' (external detection) or 'opendarts' (assets/erkennung.js).
  const erkennungsQuelle = () => (window.ERK && typeof window.ERK.aktiv === 'function' ? window.ERK.aktiv() : 'bm');
  // Throw recognised: s = player { name, konto, eigen, bot, fern }, n = number in the detection state (from 1), pos = place in the visit (from 0), f = field according to the detection
  function wurf(s, n, pos, f) {
    if (!cfg || !f) return;
    const konto = kontoVon(s); if (!darfSenden(konto) || !(n >= 1 && n <= MAX_DARTS)) return;
    let p = puffer.get(s.name); if (!p || n === 1 || p.konto !== konto) { p = { konto, wuerfe: [] }; puffer.set(s.name, p) }
    p.wuerfe = p.wuerfe.filter(w => w.n !== n).slice(-(MAX_DARTS - 1));
    p.wuerfe.push({ n, pos, bm: wurfForm(f), quelle: erkennungsQuelle(), bilder: bilderHolen(n) }) }

  const changed = (bm, f) => bm.n !== (f.n | 0) || bm.m !== (f.m | 0);
  // A phantom or a double report shifts the reports against the darts in the board. It shows as a corrected dart whose new result
  // was reported for the neighbouring place, or whose own report repeats the neighbour's.
  const shifted = (x, booked) => changed(x.w.bm, x.f) && booked.some(y => Math.abs(y.w.pos - x.w.pos) === 1 && (!changed(y.w.bm, x.f) || !changed(y.w.bm, x.w.bm)));
  // An image must never be linked to the result of another dart. Throw number and place in the visit differ after a missed or undone dart,
  // and reports can be shifted: then nothing of the visit is safe. With fewer than three detected darts one may be missing, and a
  // correction may move its result to a detected one: then only unchanged darts are safe.
  function linkable(booked) {
    if (booked.some(x => x.w.n !== x.w.pos + 1 || shifted(x, booked))) return [];
    return booked.length === MAX_DARTS ? booked : booked.filter(x => !changed(x.w.bm, x.f)) }

  // ---------- The waiting visits ----------
  // Game state of the page script: spielVorbei (round games) or sieger (race games); after it UNDO no longer reopens a visit.
  const spielVorbeiJetzt = () => (typeof spielVorbei !== 'undefined' && !!spielVorbei) || (typeof sieger !== 'undefined' && !!sieger);
  function verwerfen() { clearTimeout(uhr); wartend = [] }
  function freigeben(w) {
    freigegeben.push({ ...w, absender: ichKonto });   // the upload stops if another account logs in meanwhile
    if (freigegeben.length > MAX_FREIGEGEBEN) freigegeben.shift();
    if (!laeuft) abarbeiten() }
  async function abarbeiten() {
    laeuft = true;
    while (freigegeben.length) {
      // silent like every upload error: an unexpected one must not stop the visits behind it
      try { await hochladen(freigegeben.shift()) } catch (e) {} }
    laeuft = false }
  function abschicken() { const alle = wartend; verwerfen(); alle.forEach(freigeben) }
  function beobachten() {
    if (!wartend.length) return;
    if (spielVorbeiJetzt()) return abschicken();
    uhr = setTimeout(beobachten, SPIELENDE_PRUEFEN_MS) }
  // The pages declare `function zurueck()`; their button and keyboard handlers call it by that name.
  function zurueckBeobachten() {
    const alt = window.zurueck; if (zurueckGehakt || typeof alt !== 'function') return;
    zurueckGehakt = true;
    window.zurueck = function () { alleVerwerfen(); return alt.apply(this, arguments) } }

  // Visit finished: final = the booked darts of the visit (after correction). Some pages report the same visit twice; the second time
  // nothing is buffered any more.
  function ende(s, aufnahme) {
    const p = s && puffer.get(s.name); if (!p) return;
    puffer.delete(s.name);
    const booked = p.wuerfe.map(w => ({ w, f: aufnahme && aufnahme[w.pos] })).filter(x => x.f);
    const liste = linkable(booked);
    if (!liste.length || !darfSenden(p.konto)) return;
    const spiel = spielId || (spielId = zufallsId()), kennung = zufallsId();
    const darts = liste.map(x => ({ n: x.w.n, bm: x.w.bm, final: wurfForm(x.f), quelle: x.w.quelle, aufnahme: kennung, bilder: x.w.bilder }));
    wartend.push({ konto: p.konto, spiel, darts });
    if (wartend.length > MAX_WARTEND) freigeben(wartend.shift());
    clearTimeout(uhr); uhr = setTimeout(beobachten, SPIELENDE_PRUEFEN_MS) }

  // Checked again after every wait: consent may be withdrawn and another account may have logged in
  const erlaubt = (konto, absender) => darfSenden(konto) && absender === ichKonto;

  // One attempt, aborted after UPLOAD_TIMEOUT_MS
  async function post(daten) {
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const t = setTimeout(function zeitlimit() { if (ac) ac.abort() }, UPLOAD_TIMEOUT_MS);
    try { return await window.Konto._anfrage('POST', 'trainingsdaten', daten, ac ? { signal: ac.signal } : undefined) } finally { clearTimeout(t) } }

  // POST with the same images; on 429 and a short Retry-After (otherwise RETRY_STANDARD_S) wait and try at most RETRY_MAX times
  async function senden(konto, daten, absender) {
    for (let versuch = 1; ; versuch++) {
      try { return await post(daten) } catch (e) {
        const s = e && e.retryAfter != null ? e.retryAfter : RETRY_STANDARD_S;
        if (!e || e.code !== 429 || versuch >= RETRY_MAX || s > RETRY_WARTE_MAX_S) throw e;
        await new Promise(r => setTimeout(r, s * 1000));
        if (!erlaubt(konto, absender)) throw e } } }

  async function hochladen({ konto, spiel, darts, absender }) {
    for (const d of darts) {
      try {
        const bilder = await d.bilder; if (!erlaubt(konto, absender)) return;
        if (!bilder.length) continue;
        const korrigiert = changed(d.bm, d.final);
        await senden(konto, { spiel, spieler: konto, wurf_nr: d.n, bm: [d.bm], final: [d.final], korrigiert, quelle: d.quelle, aufnahme: d.aufnahme, bilder }, absender);
        if (konto !== ichKonto) bestaetigt.add(konto);
        blinken(); anzeigen()
      } catch (e) { fehler(e, konto) } } }

  function fehler(e, konto) {
    const code = e && e.code;
    if (code === 403) { if (konto === ichKonto) eigenAn = false; gesperrt.add(konto); anzeigen(); return }
    if (STILL.has(code) || !(code === 413 || code >= 500)) return;   // everything else (400, 401, 404 ...) also stays silent
    if (!warnte) { warnte = true; try { console.warn('Trainingsdaten: Upload abgelehnt (' + code + ')') } catch (x) {} } }

  window.TD = { start, matchStart, wurf, shortened, ende, anzeigen, sichtbar, einwilligungLaden, TD_BREITE, TD_HOEHE };
})();
