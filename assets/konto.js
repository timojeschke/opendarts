// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: account, profile and storage on the server.
   Own login (cookie darts_sitzung, set by /api/login). If the session expires, the page shows
   a notice band with a link to the login, but never redirects in the middle of a game.
   If the server answers with an error (5xx), game pages say so with a band at the top; any other answer takes it down again.
   The same kind of request is not reported twice in a tab until that kind has been answered again.
   Without a server (file://, start menu copy, offline) everything stays silently local, nothing breaks.
   Finished games first land in a queue in the browser and are sent
   as soon as the server is reachable and the session is valid. Sending twice is harmless (UUID).
   A waiting game remembers the account it arose under and goes out only under that one. */
(function () {
  'use strict';
  if (window.Konto) return;
  // On pages without sprache.js (game pages) everything stays German: fallback without a dictionary
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n) };
  const SPRACHE_KEY = 'tjdarts.sprache';
  const HAT_SPRACHE = !!window.Sprache;   // Game pages do not load sprache.js: there is neither a sync nor a language choice of their own
  const gespeicherteSprache = () => { try { const s = localStorage.getItem(SPRACHE_KEY); return s === 'en' || s === 'de' ? s : null } catch (e) { return null } };
  const sprachCode = () => HAT_SPRACHE ? ((typeof Sprache.aktuell === 'function' ? Sprache.aktuell() : Sprache.aktuell) === 'en' ? 'en' : 'de') : (gespeicherteSprache() || 'de');   // only 'de' | 'en' goes to the API
  const AKTIV = /^https?:$/.test(location.protocol);
  const BASIS = '/api/';
  const Q_KEY = 'tjkonto.queue', ICH_KEY = 'tjkonto.ich', ZU_KEY = 'tjkonto.zuordnung', PROFIL_KEY = 'tjkonto.profil.';
  const MAX_QUEUE = 200, MAX_ABGELEHNT = 20;
  const lies = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v) } catch (e) { return d } };
  const schreib = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch (e) { return false } };   // false: not stored
  const uuid = () => { try { if (crypto.randomUUID) return crypto.randomUUID() } catch (e) {}
    const b = new Uint8Array(16); try { crypto.getRandomValues(b) } catch (e) { for (let i = 0; i < 16; i++) b[i] = Math.random() * 256 | 0 }
    b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128; const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` };

  // ---------- Requests ----------
  class ApiFehler extends Error { constructor(code, text) { super(text || ('HTTP ' + code)); this.code = code } }
  async function anfrage(methode, pfad, daten, opt) {
    if (!AKTIV) throw new ApiFehler(0, 'offline');
    const init = { method: methode, credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'X-Sprache': sprachCode() }, redirect: 'manual' };
    if (daten !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(daten) }
    if (opt && opt.keepalive) init.keepalive = true;
    if (opt && opt.signal) init.signal = opt.signal;
    let r; try { r = await fetch(BASIS + pfad, init) } catch (e) { throw new ApiFehler(0, 'netz') }
    const weg = methode + ' ' + pfad.split(/[/?]/)[0];   // the kind of request without names, ids and query
    if (r.status >= 500) serverAusfall(weg); else serverZurueck(weg);
    // Expired session of the login proxy: 401 (API) or redirect to the login
    // opt.eigene401: the API also reports "wrong code" with 401 (e.g. gast/annehmen); that is not a logout and keeps the API's text
    if (r.type === 'opaqueredirect' || r.status === 302 || (r.status === 401 && !(opt && opt.eigene401))) { setzeStatus('abgemeldet'); throw new ApiFehler(401, 'abgemeldet') }
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('json')) { if (r.ok) return null; if (r.status === 401) { setzeStatus('abgemeldet'); throw new ApiFehler(401, 'abgemeldet') } throw new ApiFehler(r.status) }   // 401 without JSON text (nginx/login proxy) = logged out
    const j = await r.json().catch(() => null);
    if (!r.ok) { const e = new ApiFehler(r.status, j && (j.fehler || j.error)), ra = parseInt(r.headers.get('retry-after'), 10); e.retryAfter = ra >= 0 ? ra : null; throw e }   // retryAfter: seconds according to the server, otherwise null
    if (status !== 'online') setzeStatus('online');
    return j }
  const qs = p => { const u = new URLSearchParams(); Object.entries(p || {}).forEach(([k, v]) => { if (v != null && v !== '') u.set(k, v) }); const s = u.toString(); return s ? '?' + s : '' };

  // ---------- Status ----------
  let status = AKTIV ? 'unbekannt' : 'lokal';
  const hoerer = new Set();
  function setzeStatus(s) { if (s === status) return; status = s; hoerer.forEach(f => { try { f(s) } catch (e) {} }) }

  // ---------- Who am I ----------
  let ichVersprechen = null, ichFehlerCode = null;   // ichFehlerCode: null = no failure, else HTTP status or 0 (offline); 401 is NOT a failure (logged out)
  function ich(neu) {
    if (!AKTIV) return Promise.resolve(null);
    if (ichVersprechen && !neu) return ichVersprechen;
    ichFehlerCode = null;
    ichVersprechen = anfrage('GET', 'ich').then(j => { if (j) { j.admin = !!(j.admin || j.rolle === 'admin' || j.role === 'admin' || (j.gruppen || j.groups || []).includes('admins')); schreib(ICH_KEY, j); sprachAbgleich(j) } return j })
      .catch(e => { ichVersprechen = null; ichFehlerCode = e.code === 401 ? null : (e.code || 0);
        if (e.code === 401) { try { localStorage.removeItem(ICH_KEY) } catch (x) {} return null }   // logged out: drop the cached identity
        const alt = lies(ICH_KEY, null); if (alt && alt.admin) { const o = { ...alt }; delete o.admin; return o }   // cache fallback: admin controls only after a fresh server answer
        return alt });
    return ichVersprechen }
  const ichZwischen = () => lies(ICH_KEY, null);

  // ---------- Language: align account and device ----------
  // If the user chose explicitly here (localStorage tjdarts.sprache), the device wins and the account follows via PUT.
  // Otherwise the page takes the account language. 429 and network errors stay silent, the language then stays local.
  // "Chosen explicitly" means: a click on the profile switch. QUELLE_KEY remembers that until the account has the choice.
  // A language taken over from the account (Sprache.setze during the sync) does not count, otherwise it would flip the account back.
  const QUELLE_KEY = SPRACHE_KEY + '.quelle';
  const NEULADEN_SICHER = /^\/(?:index|profil|login|gast|verwaltung)?(?:\.html)?\/?$/;   // Pages without a running game
  let putLaeuft = null, putCode = null;
  function sprachePut(code, ausdruecklich) {
    if (ausdruecklich) { try { localStorage.setItem(QUELLE_KEY, 'profil') } catch (e) {} }
    if (!AKTIV || !(ichZwischen() || {}).konto) return Promise.resolve(false);
    if (putLaeuft && putCode === code) return putLaeuft;   // no second PUT while the same one is running
    putCode = code;
    const p = putLaeuft = anfrage('PUT', 'ich/sprache', { sprache: code }, { keepalive: true }).then(() => { try { localStorage.removeItem(QUELLE_KEY) } catch (e) {} return true }, () => false)
      .then(ok => { if (putLaeuft === p) putLaeuft = null; return ok });
    return p }   // The profile switch waits briefly for it before the page reloads
  function sprachAbgleich(j) {
    if (!HAT_SPRACHE) return;
    // null = the account never chose: take nothing over (the browser decides), only write an explicit choice of the device to the account
    const konto = j && j.sprache; if (konto !== 'de' && konto !== 'en' && konto !== null) return;
    const lokal = sprachCode(); if (konto === lokal) return;
    let quelle = null; try { quelle = localStorage.getItem(QUELLE_KEY) } catch (e) {}
    if (quelle === 'profil' && gespeicherteSprache() === lokal) { sprachePut(lokal); return }
    if (konto === null) return;
    try { localStorage.removeItem(QUELLE_KEY) } catch (e) {}
    // Taking over saves the choice; only if the browser can do that, otherwise a loop (private mode)
    try { localStorage.setItem(SPRACHE_KEY + '.probe', '1'); localStorage.removeItem(SPRACHE_KEY + '.probe') } catch (e) { return }
    // Reload only where no game can be running. On game pages the account language applies only from the next page load.
    if (!NEULADEN_SICHER.test(location.pathname)) { try { localStorage.setItem(SPRACHE_KEY, konto) } catch (e) {} return }
    Sprache.setze(konto) }

  // ---------- Assign players on the PC to an account ----------
  // Default: player name = account name, display name or first name (active accounts from /api/konten, cached in the browser).
  // Own assignments (ZU_KEY) take precedence, an empty entry means "no account".
  const KONTEN_KEY = 'tjkonto.konten';
  const norm = n => String(n || '').trim().toLowerCase();
  function eindeutig(liste, schluessel) {   // duplicate key: not unique, no assignment
    const m = new Map();
    liste.forEach(k => { const a = schluessel(k); if (a) m.set(a, m.has(a) && m.get(a) !== k.name ? null : k.name) });
    return m }
  function standardZuordnung() {
    const roh = lies(KONTEN_KEY, []), liste = Array.isArray(roh) ? roh.filter(k => k && typeof k.name === 'string') : [], z = {};
    eindeutig(liste, k => norm(k.anzeigename).split(/\s+/)[0]).forEach((n, a) => { if (n) z[a] = n });   // A first name alone resolves to the account with that first name
    eindeutig(liste, k => norm(k.anzeigename)).forEach((n, a) => { if (n) z[a] = n });
    liste.forEach(k => { z[norm(k.name)] = k.name });
    return z }
  function zuordnung() { return Object.assign({}, standardZuordnung(), lies(ZU_KEY, {})) }
  function zuordnen(name, konto) { const z = lies(ZU_KEY, {}); const k = norm(name); if (!k) return;
    if (konto) z[k] = konto; else z[k] = ''; schreib(ZU_KEY, z) }
  function kontoFuer(name) { const k = zuordnung()[norm(name)]; return typeof k === 'string' && k ? k : null }

  // ---------- Renamed accounts ----------
  // Moves what this browser stores under a former account name to the current one. Only account references change:
  // display names and typed player names stay.
  function ersetzeKonto(wert, alt, neu) {
    if (!wert || typeof wert !== 'object') return false;
    let geaendert = false;
    Object.keys(wert).forEach(k => {
      if (k === 'konto' && wert[k] === alt) { wert[k] = neu; geaendert = true }
      else if (ersetzeKonto(wert[k], alt, neu)) geaendert = true });
    return geaendert }
  // Keys that carry account names in another shape than a "konto" property; each returns true if it changed something
  const UMZUG = {
    [ZU_KEY]: (z, alt, neu) => Object.keys(z).filter(k => z[k] === alt).map(k => { z[k] = neu }).length > 0,
    [KONTEN_KEY]: (liste, alt, neu) => liste.filter(k => k && k.name === alt).map(k => { k.name = neu }).length > 0,
    'tjkonto.gaeste': (m, alt, neu) => { if (!(alt in m)) return false; m[neu] = m[alt]; delete m[alt]; return true },
    // saved session of 121 and 61: the team starts with the account of this device
    'tj121.v1.sitzung': (s, alt, neu) => teamUmbenennen(s, alt, neu),
    'tj61.v1.sitzung': (s, alt, neu) => teamUmbenennen(s, alt, neu) };
  function teamUmbenennen(s, alt, neu) {
    if (typeof s.team !== 'string' || !s.team.startsWith(alt + '\n')) return false;
    s.team = neu + s.team.slice(alt.length); return true }
  const TDFRAGE_KEY = 'tjdarts.tdfrage.';   // same prefix as in td-frage.js
  function kontoUmbenannt(alt, neu) {
    if (!alt || !neu || alt === neu) return;
    try {
      const frage = localStorage.getItem(TDFRAGE_KEY + alt);
      if (frage != null) { localStorage.setItem(TDFRAGE_KEY + neu, frage); localStorage.removeItem(TDFRAGE_KEY + alt) }
      const schluessel = [];
      for (let i = 0; i < localStorage.length; i++) schluessel.push(localStorage.key(i));
      schluessel.forEach(k => {   // the storage of this origin belongs to the app alone
        const wert = lies(k, null);
        if (!wert || typeof wert !== 'object') return;
        const eigen = !!UMZUG[k] && UMZUG[k](wert, alt, neu);
        if (ersetzeKonto(wert, alt, neu) || eigen) schreib(k, wert) })
    } catch (e) { /* storage blocked: the server still books former names on the renamed account */ } }

  // ---------- Logged-in user as the first player ----------
  // Profile 0 is still called "Spieler 1": replace the name with the display name, but only if no other profile already has that name.
  // Other profiles, statistics and settings stay untouched. Returns true if something was changed.
  const START_NAME = 'Spieler 1', MAX_NAME = 24;
  function startName(D) {
    const j = ichZwischen(), profile = D && Array.isArray(D.profile) ? D.profile : null;
    if (!j || typeof j.anzeigename !== 'string' || !profile || !profile.length) return false;
    const name = j.anzeigename.trim().slice(0, MAX_NAME);
    if (!name || !profile[0] || profile[0].name !== START_NAME) return false;
    if (profile.some((p, i) => i > 0 && p && norm(p.name) === norm(name))) return false;
    profile[0].name = name; return true }
  // Is this player name that of the logged-in user (display name)? This player cannot be renamed on the game pages.
  const istName = (name, j) => !!(j && j.konto && typeof j.anzeigename === 'string' && norm(name) === norm(j.anzeigename.trim().slice(0, MAX_NAME)));
  const istEigen = name => istName(name, ichZwischen());
  // The account signed in when the running game began (spielstand.js); null on other pages and if none was known then
  const spielKonto = () => window.GameSave && window.GameSave.owner ? window.GameSave.owner() : null;
  // Apply immediately at page build (from the cache); if /api/ich arrives only later, catch up once.
  // nachher() redraws the setup and saves.
  function startSpieler(D, nachher) {
    startName(D);
    if (AKTIV) ich().then(() => { if (startName(D) && typeof nachher === 'function') nachher() }).catch(() => {}) }

  // ---------- Settings per game (last settings) ----------
  const timer = {};
  async function einstellungenLaden(spiel) { try { const j = await anfrage('GET', 'einstellungen/' + encodeURIComponent(spiel)); return j && j.daten || null } catch (e) { return null } }
  function einstellungenSpeichern(spiel, obj) {
    if (!AKTIV) return; clearTimeout(timer[spiel]);
    let kopie; try { kopie = JSON.parse(JSON.stringify(obj)) } catch (e) { return }
    timer[spiel] = setTimeout(() => { anfrage('PUT', 'einstellungen/' + encodeURIComponent(spiel), kopie).catch(() => {}) }, 800) }

  // ---------- Profile values per game (e.g. checkpoint and highscore at 121/61) ----------
  async function profil(spiel) { try { const j = await anfrage('GET', 'profil/' + encodeURIComponent(spiel)), d = j && j.daten || null; if (d) schreib(PROFIL_KEY + spiel, d); return d } catch (e) { return lies(PROFIL_KEY + spiel, null) } }
  function profilSpeichern(spiel, obj) {
    schreib(PROFIL_KEY + spiel, obj); if (!AKTIV) return; clearTimeout(timer['p:' + spiel]);
    timer['p:' + spiel] = setTimeout(() => { anfrage('PUT', 'profil/' + encodeURIComponent(spiel), obj).catch(() => {}) }, 800) }

  // ---------- Finished games: queue and sending ----------
  const queue = () => lies(Q_KEY, []);
  let sendetGerade = false, wiederTimer = null;
  const namedStuckGames = new Set();   // games already named on the band: they stay in the queue and come back with every attempt
  // The account a waiting game belongs to. Without a remembered one (older entry, nobody known at the time) it is the
  // only account among the players, if there is exactly one.
  function besitzer(d) {
    if (d.konto) return d.konto;
    const k = new Set((Array.isArray(d.spieler) ? d.spieler : []).map(s => s && s.konto).filter(Boolean));
    return k.size === 1 ? [...k][0] : null }
  // A waiting game of another account stays on the device until that account is signed in again.
  // Without an owner or with nobody known now, the server decides.
  const fremd = (d, wer) => { const k = besitzer(d); return !!(k && wer && k !== wer.konto) };
  function post(d) {
    const { konto, ...spiel } = d, paket = { ...spiel, fuer_konto: besitzer(d) || undefined };   // checked, not stored; JSON leaves it out if unknown
    return anfrage('POST', 'spiele', paket, { keepalive: JSON.stringify(paket).length < 60000 }) }
  // Only for an admin: the server stores the game of an admin with every account it names and refuses an unknown one. For everyone else the server
  // itself removes accounts without an approval. It knows every former name of a guest, this device does not, so it must see what was stored.
  // A list read for another account, or without the own name (a rename on another device), is read again. If it still
  // does not fit, the account changed meanwhile: nothing is filtered by it.
  const bekannteKonten = async wer => {
    const namen = async neu => new Set((await konten(neu)).flatMap(k => [k.name, ...(k.frueher || [])]));
    const passt = liste => kontenFuer === wer.konto && liste.has(wer.konto);
    let bekannt = await namen(); if (!passt(bekannt)) bekannt = await namen(true);
    if (!passt(bekannt)) throw new Error('account list of another account');
    return bekannt };
  const nurBekannte = (d, bekannt) => {
    if (bekannt) (d.spieler || []).forEach(s => { if (s.konto && !bekannt.has(s.konto)) s.konto = null });
    return d };
  // The device cannot keep the game: it goes out at once, or the player is told that it is not saved
  async function direktSenden(d) {
    const wer = ichZwischen() || await ich();
    if (!fremd(d, wer)) {
      let bekannt = null;   // stays unknown without the list: nothing can wait here, so the game goes out as it is
      if (wer && wer.admin) try { bekannt = await bekannteKonten(wer) } catch (e) {}
      try { await post(nurBekannte(d, bekannt)); return } catch (e) { if (e.code === 409) return } }
    bandHinweis(Sprache.t('SPIEL NICHT GESPEICHERT · GERÄTESPEICHER VOLL')) }
  function spielSenden(datensatz) {
    if (!datensatz || typeof datensatz !== 'object') return null;
    const d = Object.assign({}, datensatz); d.id = d.id || uuid();
    const q = queue().filter(x => x.id !== d.id), fuer = besitzer(d);
    // A waiting game is never dropped: with MAX_QUEUE of this account waiting the new one is refused, and the player is told.
    // The games of other accounts on this device do not count.
    const voll = q.filter(x => besitzer(x) === fuer).length >= MAX_QUEUE;
    if (voll) bandHinweis(Sprache.t('SPIEL NICHT GESPEICHERT · WARTESCHLANGE VOLL'));
    else if (!schreib(Q_KEY, q.concat(d))) direktSenden(d);
    senden(); return voll ? null : d.id }
  async function senden() {
    if (!AKTIV || sendetGerade) return; let q = queue(); if (!q.length) return;
    sendetGerade = true; clearTimeout(wiederTimer); let warten = false, gewechselt = false;
    // Right after a login nothing is remembered yet: ask who this is, or the games of an admin would go out unfiltered and be refused for good.
    // If the server cannot say who this is or which accounts exist, the games wait: a refused game is not sent again.
    let bekannt = null, unklar = false; const konto = ichZwischen() || await ich();
    if (!konto) unklar = ichFehlerCode !== null;
    else if (konto.admin) try { bekannt = await bekannteKonten(konto) } catch (e) { unklar = true }
    const eigene = q.filter(d => !fremd(d, konto)), fremde = new Set(q.filter(d => fremd(d, konto)).map(d => d.id));
    let rest = q.slice();
    // Sends the games of one list in order; false: the run ends here, the other games wait too
    async function sende(liste) {
      for (const d of liste) {
        if (unklar) { warten = true; return false }
        try { await post(nurBekannte(d, bekannt)); rest = rest.filter(x => x.id !== d.id) }
        catch (e) {
          if (e.code === 412) {   // another account is signed in: ask who; start over at once only if the next pass reads another one
            await ich(true); const neu = ichZwischen(); gewechselt = !!neu && neu.konto !== (konto && konto.konto); return false }
          if (e.code === 409) { rest = rest.filter(x => x.id !== d.id); continue }            // already saved
          if (e.code === 400 || e.code === 403 || e.code === 404 || e.code === 413 || e.code === 422) {                           // never acceptable: set aside
            const f = lies('tjkonto.abgelehnt', []).filter(x => x.id !== d.id); f.push({ id: d.id, code: e.code, text: e.message, d });
            if (!schreib('tjkonto.abgelehnt', f.slice(-MAX_ABGELEHNT))) {   // stays in the queue
              if (!namedStuckGames.has(d.id)) { namedStuckGames.add(d.id); bandHinweis(Sprache.t('SPIEL NICHT GESPEICHERT · GERÄTESPEICHER VOLL')) } continue }
            if (f.length > MAX_ABGELEHNT) bandHinweis(Sprache.t('ÄLTESTES ABGELEHNTES SPIEL VERWORFEN · LISTE VOLL'));
            rest = rest.filter(x => x.id !== d.id); continue }
          warten = true; return false                                                        // offline, 401, 5xx: later
        }
      }
      return true }
    try {
      // A rename on another device: the account list moves the waiting games to the new name, then they are not foreign any more.
      // Loaded only after the other games, so that the first request leaves in the same step (a page being left).
      // An admin needs the names of that new list too: by the old one the new name is unknown and the game would lose its account.
      // Another account can be signed in by now: its games are only filtered if it is an admin itself.
      if (await sende(eigene) && fremde.size) {
        const jetzt = () => ichZwischen() || konto;
        try { await konten(true); bekannt = jetzt().admin ? await bekannteKonten(jetzt()) : null } catch (e) { unklar = true }
        await sende(queue().filter(x => fremde.has(x.id) && !fremd(x, jetzt()))) }
    } finally {                                                                              // read again: games that ended while sending are kept
      const erledigt = new Set(q.filter(d => !rest.includes(d)).map(d => d.id));
      schreib(Q_KEY, queue().filter(x => !erledigt.has(x.id))); sendetGerade = false }
    // Games that only wait for another account are no reason to keep trying
    if (warten || queue().some(d => !fremd(d, ichZwischen()))) wiederTimer = setTimeout(senden, gewechselt ? 0 : 60000);
    hoerer.forEach(f => { try { f(status) } catch (e) {} }) }
  const offen = () => { const wer = ichZwischen(); return queue().filter(d => !fremd(d, wer)).length };

  // Build the record from the game data: players get their account (bots never)
  function datensatz(o) {
    const beginn = spielKonto(), jetzt = ichZwischen();
    const gewechselt = !!beginn && !!jetzt && jetzt.konto !== beginn.konto;   // the own name then stands for the account of the game
    const spieler = (o.spieler || []).map((p, i) => {
      const s = typeof p === 'string' ? { name: p } : Object.assign({}, p);
      s.nr = s.nr != null ? s.nr : i; if (!s.bot && s.konto === undefined) s.konto = gewechselt && istName(s.name, beginn) ? beginn.konto : kontoFuer(s.name); if (s.bot) s.konto = null; return s });
    const ms = v => v == null ? null : typeof v === 'number' ? v : new Date(v).getTime();
    const d = Object.assign({ id: uuid() }, o, { spieler }); d.ende = ms(o.ende) || Date.now(); d.start = ms(o.start) || d.ende; if (d.start > d.ende) d.start = d.ende;
    const wer = (beginn || jetzt || {}).konto; if (wer) d.konto = wer;   // device field: the account this report arose under
    delete d.version; return d }
  function spielEnde(o) { try { return spielSenden(datensatz(o)) } catch (e) { return null } }

  // ---------- Login ----------
  // Signing in is possible over an open session: forget the former account, or `senden` would read its admin flag for the new one
  function neuAngemeldet() { ichVersprechen = null; kontenCache = null; try { localStorage.removeItem(ICH_KEY) } catch (e) {} setzeStatus('online'); senden() }
  async function anmelden(name, passwort, bleiben) { const j = await anfrage('POST', 'login', { name, passwort, bleiben: !!bleiben }); neuAngemeldet(); return j }
  async function abmelden() { try { await anfrage('POST', 'logout', {}) } catch (e) {} ichVersprechen = null; try { localStorage.removeItem(ICH_KEY) } catch (e) {} setzeStatus('abgemeldet') }
  const passwortAendern = (alt, neu) => anfrage('PUT', 'ich/passwort', { alt, neu });
  // New username: the server answers with the new and the former account name; this browser moves its data right away
  async function benutzernameAendern(name, passwort) {
    const j = await anfrage('POST', 'ich/name', { name, passwort });
    kontoUmbenannt(j.bisher, j.konto); ichVersprechen = null; kontenCache = null;
    return j }
  // Delete the own account (7 days grace): the server locks it and ends the session; here the local state is cleared like on logout.
  async function kontoLoeschen(name, passwort) { const j = await anfrage('POST', 'ich/loeschen', { name, passwort }); ichVersprechen = null; try { localStorage.removeItem(ICH_KEY) } catch (e) {} setzeStatus('abgemeldet'); return j }
  const einladungPruefen = token => anfrage('GET', 'einladung?token=' + encodeURIComponent(token));
  const einladungAnnehmen = (token, passwort) => anfrage('POST', 'einladung', { token, passwort });
  // Pair a device: create a code on the logged-in device (valid for 2 minutes), redeem it at the kiosk without a password
  const koppelcode = () => anfrage('POST', 'ich/koppelcode', {});
  const geraete = () => anfrage('GET', 'ich/geraete');
  const geraetAbmelden = id => anfrage('POST', 'ich/geraete/abmelden', { id });
  async function koppeln(code) { const j = await anfrage('POST', 'koppeln', { code: String(code || '').replace(/\D/g, '') }); neuAngemeldet(); return j }
  // ---------- Registration, forgotten password, captcha (proof of work after the ALTCHA principle) ----------
  // The server issues { algorithmus, salz, expires, challenge, max, signatur }. The task is to find the number n in 0..max with SHA-256(salz + '|' + n) = challenge.
  // expires and signatur are sent back unchanged (the signature binds all fields and the IP).
  // The search runs in small chunks with the browser's SHA-256 (in parallel in the background), the page stays usable. Phone: about 1–2 s
  // (measured in Chromium with 4x CPU throttling: 1.4 s on average at max 120000; with many requests from the same network max rises).
  // The server accepts a captcha at the earliest `warten` ms (3 s) after it was fetched; otherwise the request counts as a bot (answer like success, no mail).
  // captchaNeu therefore waits out the remainder, measured from receipt of the task.
  const CAPTCHA_HAPPEN = 500;
  const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  async function captchaLoesen(c, fortschritt) {
    if (!c || c.algorithmus !== 'SHA-256' || !Number.isInteger(c.max) || c.max < 0) throw new ApiFehler(0, 'captcha');
    const sub = typeof crypto !== 'undefined' && crypto.subtle; if (!sub) throw new ApiFehler(0, 'kein-crypto');
    const enc = new TextEncoder();
    for (let von = 0; von <= c.max; von += CAPTCHA_HAPPEN) {
      const bis = Math.min(c.max, von + CAPTCHA_HAPPEN - 1), zahlen = [];
      for (let n = von; n <= bis; n++) zahlen.push(n);
      const hashes = await Promise.all(zahlen.map(n => sub.digest('SHA-256', enc.encode(c.salz + '|' + n))));
      const i = hashes.findIndex(h => hex(h) === c.challenge);
      if (i >= 0) return zahlen[i];
      if (fortschritt) { try { fortschritt(Math.min(1, (bis + 1) / (c.max + 1))) } catch (e) {} }
    }
    throw new ApiFehler(0, 'captcha') }
  async function captchaNeu(fortschritt) {
    const c = await anfrage('GET', 'captcha'), start = Date.now();
    const zahl = await captchaLoesen(c, fortschritt);
    const rest = (Number.isInteger(c.warten) && c.warten > 0 && c.warten <= 10000 ? c.warten : 0) - (Date.now() - start);
    if (rest > 0) await new Promise(ok => setTimeout(ok, rest));
    return Object.assign({}, c, { zahl }) }
  // Prepared captcha: login.html fetches and solves it as soon as registration or "Passwort vergessen" appears. By the time the person has typed,
  // the server's minimum time has passed. It is valid once and for at most CAPTCHA_VORRAT_MS (the server discards after 20 minutes); if anything goes wrong,
  // captchaNutzen fetches a fresh one. An error during preparation stays silent.
  const CAPTCHA_VORRAT_MS = 10 * 60 * 1000;
  let vorrat = null;
  function captchaVorbereiten() {
    if (vorrat && Date.now() - vorrat.zeit < CAPTCHA_VORRAT_MS) return;
    const v = { zeit: Date.now(), versprechen: captchaNeu() }; v.versprechen.catch(() => { if (vorrat === v) vorrat = null });
    vorrat = v }
  async function captchaNutzen(fortschritt) {
    const v = vorrat; vorrat = null;
    if (v && Date.now() - v.zeit < CAPTCHA_VORRAT_MS) { try { return await v.versprechen } catch (e) {} }
    return captchaNeu(fortschritt) }
  // `zusatzinfo` is the invisible honeypot field from login.html: humans leave it empty, bots fill it (the server then sends no mail).
  // POST with captcha. If the server reports "captcha invalid or expired" (400; e.g. one prepared long ago), the client silently fetches a
  // fresh one once and sends again; a second error reaches the page. Other errors are never retried.
  async function mitCaptcha(pfad, daten, fortschritt) {
    for (let versuch = 0; ; versuch++) {
      try { return await anfrage('POST', pfad, Object.assign({}, daten, { captcha: await captchaNutzen(fortschritt) })) } catch (e) {
        if (versuch >= 1 || !e || e.code !== 400 || !/captcha/i.test(e.message || '')) throw e } } }
  const registrieren = (o, fortschritt) => mitCaptcha('registrieren', { name: o.name, mail: o.mail, zusatzinfo: o.zusatzinfo || '' }, fortschritt);
  async function registrierungBestaetigen(mail, code, name, passwort) { const j = await anfrage('POST', 'registrieren/bestaetigen', { mail, code, name, passwort }); neuAngemeldet(); return j }
  const passwortVergessen = (kennung, fortschritt, zusatzinfo) => mitCaptcha('passwort-vergessen', { kennung, zusatzinfo: zusatzinfo || '' }, fortschritt);
  const passwortNeu = (mail, code, passwort) => anfrage('POST', 'passwort-neu', { mail, code, passwort });
  // Allow only relative targets within the site (no open redirect)
  function sicheresZiel(rd) { rd = String(rd || ''); if (!/^\/(?!\/)[\w\-./?=&%#]*$/.test(rd) || rd.includes('\\') || /^\/api\//.test(rd)) return '/'; return rd }
  function loginLink() { const p = location.pathname + location.search; return '/login?rd=' + encodeURIComponent(sicheresZiel(p)) }
  // Administration (admin only)
  const verwaltung = { zahlen: zeitraum => anfrage('GET', 'verwaltung/zahlen?zeitraum=' + encodeURIComponent(zeitraum)) };

  // ---------- Profile & friends ----------
  const meinProfil = () => anfrage('GET', 'ich/profil');
  const meinProfilSpeichern = o => anfrage('PUT', 'ich/profil', o).then(j => { ichVersprechen = null; return j });
  const kontoProfil = name => anfrage('GET', 'konten/' + encodeURIComponent(name));
  const abzeichen = name => anfrage('GET', 'abzeichen/' + encodeURIComponent(name));   // Badges (self, friend, admin) and own collections
  // Upload the raw image (already re-encoded in the browser) as application/octet-stream
  async function bildHochladen(blob) {
    if (!AKTIV) throw new ApiFehler(0, 'offline');
    let r; try { r = await fetch(BASIS + 'ich/bild', { method: 'PUT', credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
      headers: { 'Content-Type': 'application/octet-stream', Accept: 'application/json', 'X-Sprache': sprachCode() }, body: blob }) } catch (e) { throw new ApiFehler(0, 'netz') }
    if (r.type === 'opaqueredirect' || r.status === 401) { setzeStatus('abgemeldet'); throw new ApiFehler(401, 'abgemeldet') }
    const j = await r.json().catch(() => null); if (!r.ok) throw new ApiFehler(r.status, j && j.fehler); ichVersprechen = null; return j }
  const bildLoeschen = () => anfrage('DELETE', 'ich/bild', {}).then(j => { ichVersprechen = null; return j });
  const freunde = {
    liste: () => anfrage('GET', 'freunde'),
    anfragen: name => anfrage('POST', 'freunde', { name }),
    annehmen: name => anfrage('POST', 'freunde/' + encodeURIComponent(name) + '/annehmen', {}),
    ablehnen: name => anfrage('POST', 'freunde/' + encodeURIComponent(name) + '/ablehnen', {}),
    entfernen: name => anfrage('DELETE', 'freunde/' + encodeURIComponent(name), {}),
    // Invitation via QR code and link: einladung() returns {token, gueltig_s}; the link carries the token only in the fragment (#freund=…).
    // Preview and accept send the token in the body (never in the query or path). Both answer identically on every error (404).
    einladung: () => anfrage('POST', 'freund-einladung', {}),
    einladungVorschau: token => anfrage('POST', 'freund-einladung/vorschau', { token: String(token || '') }),
    einladungAnnehmen: token => anfrage('POST', 'freund-einladung/annehmen', { token: String(token || '') }),
    // revokes all open invitations of the own account: {ok, anzahl}
    einladungenZurueckziehen: () => anfrage('DELETE', 'freund-einladung', {}) };
  // Crop the image square in the browser and re-encode it (512 x 512, WebP, otherwise PNG): EXIF and metadata disappear.
  // zoom ≥ 1, dx/dy as fractions (-1 … 1) of the possible shift
  function bildZuschneiden(img, zoom, dx, dy, groesse) {
    const g = groesse || 512, c = document.createElement('canvas'); c.width = g; c.height = g;
    const x = c.getContext('2d'), w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, s = Math.min(w, h) / (zoom || 1);
    const sx = (w - s) / 2 * (1 + (dx || 0)), sy = (h - s) / 2 * (1 + (dy || 0));
    x.imageSmoothingQuality = 'high'; x.drawImage(img, Math.max(0, Math.min(w - s, sx)), Math.max(0, Math.min(h - s, sy)), s, s, 0, 0, g, g);
    return new Promise(ok => c.toBlob(b => b && b.type === 'image/webp' ? ok(b) : c.toBlob(ok, 'image/png'), 'image/webp', 0.88)) }
  // Avatar: profile picture (own API address only) or initials in the OpenDarts style
  const BILD_RE = /^\/api\/bild\/[a-z0-9._-]{2,32}\?v=[0-9a-f]{8,64}$/;
  function initialen(k) { const t = String((k && (k.spitzname || k.anzeigename || k.name)) || '?').trim().split(/\s+/); return ((t[0] || '?')[0] + (t.length > 1 ? t[t.length - 1][0] : '')).toUpperCase() }
  function avatar(el, k) {
    if (!el) return; el.textContent = ''; el.classList.add('avatar'); el.setAttribute('data-t-aus', '');   // Initials are names, never translate
    if (k && k.bild && BILD_RE.test(k.bild)) { const i = document.createElement('img'); i.alt = ''; i.decoding = 'async'; i.src = k.bild; i.onerror = () => { i.remove(); el.textContent = initialen(k) }; el.appendChild(i) }
    else el.textContent = initialen(k) }

  // ---------- Notice band: "NICHT ANGEMELDET", or a game that could not be kept ----------
  // One band at a time. A lost game replaces the login notice, never the other way round.
  function band(text, anmeldeLink) {
    const st = document.createElement('style'); st.textContent =
      '#kontoBand{position:fixed;left:50%;width:max-content;bottom:18px;z-index:60;transform:translateX(-50%);display:flex;align-items:center;gap:16px;max-width:calc(100vw - 32px);padding:8px 14px 8px 20px;background:var(--rot,#e3242b);color:#fff;'
      + 'font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:19px;letter-spacing:2px;box-shadow:0 10px 30px rgba(0,0,0,.5);clip-path:polygon(10px 0,100% 0,calc(100% - 10px) 100%,0 100%)}'
      + '#kontoBand a{display:inline-flex;align-items:center;min-height:44px;color:#fff;border:2px solid #fff;padding:4px 14px;text-decoration:none;white-space:nowrap}@media (hover:hover) and (pointer:fine){#kontoBand a:hover{background:#fff;color:var(--rot,#e3242b)}}'
      + '#kontoBand button{background:none;border:0;color:#fff;font:inherit;font-size:22px;line-height:1;cursor:pointer;padding:4px 8px;min-width:44px;min-height:44px}'
      + '@media (max-width:520px){#kontoBand{font-size:16px;gap:10px;bottom:10px}}'
      // Message about the server: at the top and above dialogs, but only its close button takes taps, so what lies under it keeps working.
      // Page and dialog buttons sit in both top corners, so here the close button leads the band and the band keeps off the left one
      + '#kontoBand[data-ueber-dialog]{top:calc(8px + env(safe-area-inset-top,0px));bottom:auto;max-width:calc(100vw - 144px);padding:8px 20px 8px 14px;pointer-events:none}'
      + '#kontoBand[data-ueber-dialog] button{order:-1;pointer-events:auto}'
      + '@media (max-width:520px){#kontoBand[data-ueber-dialog]{left:56px;right:8px;margin:0 auto;transform:none;max-width:calc(100vw - 64px);padding-left:10px}}';
    document.head.appendChild(st);
    const b = document.createElement('div'); b.id = 'kontoBand'; b.setAttribute('role', 'status');
    const t = document.createElement('span'); t.textContent = text; b.appendChild(t);
    if (anmeldeLink) { const a = document.createElement('a'); a.href = loginLink(); a.textContent = Sprache.t('ANMELDEN'); b.appendChild(a) }
    const zu = document.createElement('button'); zu.type = 'button'; zu.textContent = '×'; zu.setAttribute('aria-label', Sprache.t('Hinweis schließen'));
    zu.onclick = () => b.remove(); b.appendChild(zu);
    b.anmeldung = anmeldeLink;
    if (!anmeldeLink) b.setAttribute('data-ueber-dialog', '');
    (document.body || document.documentElement).appendChild(b);
    return b }
  function mitWartenden(titel) {
    const n = offen();
    return titel + (n ? ' · ' + (n === 1 ? Sprache.t('{n} SPIEL WARTET', { n }) : Sprache.t('{n} SPIELE WARTEN', { n })) : '') }
  function bandZeigen() {
    if (!AKTIV || document.getElementById('kontoBand') || /\/login(\.html)?$/.test(location.pathname)) return;
    band(mitWartenden(Sprache.t('NICHT ANGEMELDET')), true) }
  function bandHinweis(text) {
    const alt = document.getElementById('kontoBand'); if (alt) alt.remove();
    band(text, false) }
  function bandWeg() { const b = document.getElementById('kontoBand'); if (b && b.anmeldung) b.remove() }
  hoerer.add(s => { if (s === 'abgemeldet') bandZeigen(); else if (s === 'online') bandWeg() });

  // Server errors on game pages (menu and account pages show their own messages). No network is not reported: local play goes on.
  // Any answer below 500 takes the notice down: the server is there. The marks in sessionStorage keep this tab quiet about a kind of request
  // until that kind is answered again, so one broken endpoint is not reported after every answer of the others.
  const AUSFALL_KEY = 'tjkonto.ausfall';
  let gemerkteWege = [], ausfallBand = null;   // gemerkteWege also holds the marks when storage is blocked
  function markierteWege() {
    try { const v = JSON.parse(sessionStorage.getItem(AUSFALL_KEY)); if (Array.isArray(v)) return v } catch (e) {}
    return gemerkteWege }
  function merkeWege(wege) {
    gemerkteWege = wege;
    try { if (wege.length) sessionStorage.setItem(AUSFALL_KEY, JSON.stringify(wege)); else sessionStorage.removeItem(AUSFALL_KEY) } catch (e) {} }
  function serverAusfall(weg) {
    const wege = markierteWege();
    if (NEULADEN_SICHER.test(location.pathname) || document.getElementById('kontoBand') || wege.includes(weg)) return;
    merkeWege([...wege, weg]);
    ausfallBand = band(mitWartenden(Sprache.t('SERVER NICHT ERREICHBAR')), false) }
  function serverZurueck(weg) {
    const wege = markierteWege();
    if (wege.includes(weg)) merkeWege(wege.filter(w => w !== weg));
    if (ausfallBand) { ausfallBand.remove(); ausfallBand = null } }

  // ---------- Remember the last settings of a game (locally and in the account) ----------
  // obj is the settings object of the game. Device values (camera, board address, volume) are left out.
  // check (optional) puts every value the game does not know back to its default, here and for the account.
  const GERAET = ['kam', 'bm', 'laut', 'caller'];
  function einstellungenAnbinden(spiel, obj, nachLaden, ohne, check) {
    if (!obj || typeof obj !== 'object') return; const aus = ohne || GERAET, LK = 'tjeinst.' + spiel;
    const nimm = o => { let ok = false; if (o && typeof o === 'object') for (const k in o) if (!aus.includes(k) && Object.prototype.hasOwnProperty.call(obj, k) && typeof o[k] === typeof obj[k] && typeof o[k] !== 'object') { obj[k] = o[k]; ok = true } if (ok && check) check(); return ok };
    const schnapp = () => { const o = {}; for (const k in obj) if (!aus.includes(k) && typeof obj[k] !== 'object' && typeof obj[k] !== 'function') o[k] = obj[k]; return JSON.stringify(o) };
    let lokal = null; try { lokal = JSON.parse(localStorage.getItem(LK) || 'null') } catch (e) {}
    nimm(lokal); let letzt = schnapp();
    setInterval(() => { const s = schnapp(); if (s === letzt) return; letzt = s; try { localStorage.setItem(LK, s) } catch (e) {} einstellungenSpeichern(spiel, JSON.parse(s)) }, 1000);
    if (!lokal && AKTIV) einstellungenLaden(spiel).then(o => { if (nimm(o)) { letzt = schnapp(); try { localStorage.setItem(LK, letzt) } catch (e) {} try { nachLaden && nachLaden() } catch (e) {} } }) }

  // ---------- Distance to the target double ----------
  // Board in mm as in the games: 20 on top, y downwards, double ring 162–170 mm, bull double 6.35 mm.
  const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const RING = { 1: [15.9, 99], 3: [99, 107], 2: [162, 170] };
  function abstandMm(x, y, ziel) {
    if (x == null || y == null || !ziel) return null; x = +x; y = +y; const r = Math.hypot(x, y);
    if (ziel.n === 25) return Math.max(0, r - (ziel.m === 2 ? 6.35 : 15.9));
    const i = ORDER.indexOf(ziel.n); if (i < 0) return null; const [r1, r2] = RING[ziel.m === 3 ? 3 : ziel.m === 2 ? 2 : 1];
    const grad = ((Math.atan2(y, x) * 180 / Math.PI + 90) % 360 + 360) % 360, mitte = i * 18;
    let d = Math.abs(((grad - mitte) % 360 + 540) % 360 - 180);
    if (d <= 9) return Math.max(0, r1 - r, r - r2);
    // outside the segment: shortest distance to the two edges (segments from r1 to r2)
    let best = Infinity;
    for (const kante of [mitte - 9, mitte + 9]) { const a = (kante - 90) * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a);
      const t2 = Math.max(r1, Math.min(r2, x * ux + y * uy)); best = Math.min(best, Math.hypot(x - ux * t2, y - uy * t2)) }
    return best }
  // Target double of a checkout dart: first dart of the checkout route, if it is a double
  function doppelZiel(weg) { const f = weg && weg[0]; return f && f.m === 2 ? { n: f.n, m: 2 } : null }
  // Summarise double attempts: list of { ziel, x, y, n, m }.
  // mm = average distance over all attempts with a distance (hits count as 0, misses only with a coordinate), like inkl_cm of the API.
  function doppelBilanz(liste) { let versuche = 0, treffer = 0, daneben = 0, inkl = 0;
    (liste || []).forEach(w => { if (!w || !w.ziel || w.ziel.m !== 2) return; versuche++;
      if (w.n === w.ziel.n && w.m === w.ziel.m) { treffer++; return }
      const a = abstandMm(w.x, w.y, w.ziel); if (a == null) return; daneben++; inkl += a });
    const mitAbstand = treffer + daneben;
    return { versuche, treffer, daneben, mitAbstand, mm: mitAbstand ? Math.round(inkl / mitAbstand) : null } }

  // ---------- Throw tempo ----------
  // The pages report only two things: the board is free (tempoFrei, when the detection reports 0 darts after the takeout) and a camera dart
  // was accepted (tempoWurf). Tapped throws, bot throws and online-opponent throws never pass through here and break the chain.
  // Dart 1 = time since "board free", dart 2/3 = interval to the dart before. The stamp hangs on the throw: w.tempo = { pos, ms, n, m }.
  const TEMPO_MAX_MS = 60000, TEMPO_MIN_MS = 200, TEMPO_MIN_WUERFE = 6;
  const tempoZ = { ab: null, letzt: null };
  const jetztMs = t => t == null ? Date.now() : t;
  // last real throw before the index (filler throws with leer:1 do not count, they arise only at the end of the visit)
  function echterWurf(liste, bis) { for (let i = Math.min(bis, liste.length) - 1; i >= 0; i--) if (liste[i] && !liste[i].leer) return liste[i]; return null }
  function tempoFrei(liste, jetzt) { tempoZ.ab = { t: jetztMs(jetzt), w: echterWurf(liste || [], Infinity) }; tempoZ.letzt = null }
  // liste: throws of the page, vorher: length before the dart() call. If the page did not accept the dart, nothing happens.
  function tempoWurf(liste, vorher, jetzt) {
    if (!liste || liste.length <= vorher || !liste[vorher] || liste[vorher].leer) return null;
    const t = jetztMs(jetzt), w = liste[vorher], davor = echterWurf(liste, vorher), l = tempoZ.letzt, a = tempoZ.ab; let pos = null, ms = null;
    if (l && davor && l.w === davor) { if (l.pos != null && l.pos < 3) { pos = l.pos + 1; ms = t - l.t } }
    else if (a && davor && a.w === davor) { pos = 1; ms = t - a.t }
    tempoZ.ab = null; tempoZ.letzt = { w, t, pos };
    if (pos == null) return null;
    w.tempo = { pos, ms: Math.round(ms), n: w.n, m: w.m }; return w.tempo }
  // Evaluation: only throws with a stamp, 0.2 to 60 s, not corrected afterwards. Visit = unbroken chain of dart 1, 2, 3 of one player.
  function tempoBilanz(liste) { const summe = [0, 0, 0], anz = [0, 0, 0]; let wuerfe = 0, aufnSumme = 0, aufn = 0, kette = null;
    (liste || []).forEach(w => { const t = w && w.tempo;
      const ok = t && t.pos >= 1 && t.pos <= 3 && Number.isFinite(t.ms) && t.ms >= TEMPO_MIN_MS && t.ms <= TEMPO_MAX_MS && w.n === t.n && w.m === t.m;
      if (!ok) { kette = null; return }
      wuerfe++; summe[t.pos - 1] += t.ms; anz[t.pos - 1]++;
      if (t.pos === 1) kette = { wer: w.wer, pos: 1, ms: t.ms };
      else if (kette && kette.pos === t.pos - 1 && kette.wer === w.wer) { kette.pos = t.pos; kette.ms += t.ms } else kette = null;
      if (kette && kette.pos === 3) { aufn++; aufnSumme += kette.ms; kette = null } });
    const sek = (sum, n) => n ? Math.round(sum / n / 100) / 10 : null;
    return { wuerfe, genug: wuerfe >= TEMPO_MIN_WUERFE, dart: [0, 1, 2].map(i => sek(summe[i], anz[i])), aufnahmen: aufn, aufnahme: sek(aufnSumme, aufn) } }
  const sekText = v => v == null ? '–' : 'Ø ' + Sprache.zahl(v, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' S';

  // Statistics page at the end of the game: tile "NEBEN DEM DOPPEL" into the key-figure grid and block "WURFTEMPO" below it
  // (also after a tab switch). liefer(wer) returns the player's throws ('' = all) with fields n, m, x, y, wer, tempo and possibly ziel.
  // opt.doppel = false: page without a target double, throw tempo only.
  const kachelHtml = (lbl, wert) => { const d = document.createElement('div'); d.className = 'st-zahl'; d.setAttribute('data-kachel', '1');
    const k = document.createElement('small'); k.textContent = lbl; const b = document.createElement('b'); b.textContent = wert; d.appendChild(k); d.appendChild(b); return d };
  function kachelRaster(stat) { let r = stat.querySelector('.st-zahlen'); if (r) return r;
    r = document.createElement('div'); r.className = 'st-zahlen'; r.setAttribute('data-kachel', '1');
    const vor = stat.querySelector('.st-unten') || stat.querySelector('.st-knoepfe'); if (vor) stat.insertBefore(r, vor); else stat.appendChild(r); return r }
  function statKacheln(liefer, opt) {
    const stat = document.getElementById('stat'); if (!stat || stat._kacheln) return; stat._kacheln = true;
    const mitDoppel = !opt || opt.doppel !== false; let laeuft = false;
    const setzen = () => { if (laeuft) return; laeuft = true;
      try { const tab = stat.querySelector('#stTabs button.an'), wer = tab ? (tab.dataset.wer || (tab.dataset.i != null && tab.dataset.i !== '-1' ? tab.textContent.trim() : '')) : '';
        const liste = liefer(wer || ''), d = mitDoppel ? doppelBilanz(liste) : null, t = tempoBilanz(liste);
        stat.querySelectorAll('[data-kachel]').forEach(e => e.remove());
        let raster = null;
        if (d && d.mm != null) { raster = kachelRaster(stat); raster.appendChild(kachelHtml(Sprache.t('NEBEN DEM DOPPEL'), 'Ø ' + d.mm + ' MM')) }
        if (t.genug) { raster = raster || kachelRaster(stat); const blk = document.createElement('div'); blk.setAttribute('data-kachel', '1');
          const lbl = document.createElement('div'); lbl.className = 'st-lbl'; lbl.textContent = Sprache.t('WURFTEMPO'); blk.appendChild(lbl);
          const gitter = document.createElement('div'); gitter.className = 'st-zahlen';
          [[Sprache.t('DART 1'), t.dart[0]], [Sprache.t('DART 2'), t.dart[1]], [Sprache.t('DART 3'), t.dart[2]], [Sprache.t('AUFNAHME'), t.aufnahme]].forEach(([l, v]) => gitter.appendChild(kachelHtml(l, sekText(v))));
          blk.appendChild(gitter); raster.parentNode.insertBefore(blk, raster.nextSibling) } }
      catch (e) {} finally { setTimeout(() => { laeuft = false }, 0) } };
    new MutationObserver(() => { if (!laeuft) setTimeout(setzen, 0) }).observe(stat, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    setzen() }
  const statDoppelAbstand = liefer => statKacheln(liefer, { doppel: true });

  // ---------- Report game to the account ----------
  // o: { spiel, modus, einstellungen, start, schluessel, runde, key(p), wuerfe, wer, aufnahmen ('ia' | Array | Funktion(ab)),
  //      punkte, doppel, ergebnis(p, i, ws), gesamt, ohneWuerfe, entschieden }
  // If statistikZeigen is called several times, only new throws go out as a continuation. A page calls with entschieden when
  // the game is decided: that report goes out once, also without new throws if an earlier one had already sent them all.
  const WERT = w => w.n === 25 ? (w.m === 2 ? 50 : 25) : (+w.n || 0) * (+w.m || 0);
  const zahl = (v, lo, hi) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null };
  const doppelChance = r => r === 50 || (r >= 2 && r <= 40 && r % 2 === 0);
  function sauber(e) { const o = {}; Object.entries(e || {}).slice(0, 60).forEach(([k, v]) => {
      if (typeof v === 'boolean') o[k] = v; else if (typeof v === 'number' && Number.isFinite(v)) o[k] = Math.round(v * 1000) / 1000; else if (typeof v === 'string') o[k] = v.slice(0, 60) }); return o }
  // Counter of the throws already reported per game in sessionStorage. Game pages back it up with their session so nothing is reported twice after a browser restart.
  const gemeldetSchluessel = (spiel, schluessel) => 'tjkonto.gesendet.' + spiel + '.' + (schluessel || 0);
  const gemeldet = (spiel, schluessel) => { try { const v = sessionStorage.getItem(gemeldetSchluessel(spiel, schluessel)); return v == null ? null : +v || 0 } catch (e) { return null } };
  const gemeldetSetzen = (spiel, schluessel, n) => { try { sessionStorage.setItem(gemeldetSchluessel(spiel, schluessel), String(Math.max(0, +n || 0))) } catch (e) {} };
  // What this page has reported, also while storage is blocked
  const gemeldetHier = new Map();
  const merkerLesen = k => { try { const v = sessionStorage.getItem(k); if (v != null) return v } catch (e) {} return gemeldetHier.has(k) ? gemeldetHier.get(k) : null };
  const merkerSetzen = (k, v) => { gemeldetHier.set(k, v); try { sessionStorage.setItem(k, v) } catch (e) {} };
  // set while siegMeldung asks a page for the record of a report it cannot send yet
  let halten = null;
  // the report siegMeldung held before, while the page builds it again: it keeps the account of that first time
  let gehalten = null;
  function melde(o) {
    try {
      if (!o || !o.spiel) return null;
      const runde = (o.runde || []).slice(0, 8); if (!runde.length) return null;
      const key = o.key || (p => p.name), wer = o.wer || 'wer', idx = new Map(runde.map((p, i) => [key(p), i]));
      const schl = gemeldetSchluessel(o.spiel, o.schluessel), v = merkerLesen(schl), schon = v != null, ab = +v || 0;
      const doneMark = schl + '.ende';
      // a preview (?demo=) decides no game
      const vorschau = /[?&]demo=/.test(String(location.search || ''));
      if (o.entschieden && (merkerLesen(doneMark) != null || vorschau)) return null;
      const alle = o.wuerfe || [], neu = alle.slice(ab), nachtrag = !!o.entschieden && schon;
      if (!neu.length && !nachtrag && (schon || !o.ohneWuerfe)) return null;
      const wuerfe = [], quelle = []; neu.forEach(w => { const i = idx.get(w[wer]); if (i == null) return; let n = +w.n || 0, m = +w.m || 0;
        if (!(n === 0 || n === 25 || (n >= 1 && n <= 20))) return; if (n === 0) m = 0; if (n === 25 && m > 2) m = 2; if (n > 0 && !m) m = 1;
        const x = zahl(w.x, -250, 250), y = zahl(w.y, -250, 250);
        const d = { nr: wuerfe.length, spieler: i, x: x == null || y == null ? null : Math.round(x * 10) / 10, y: x == null || y == null ? null : Math.round(y * 10) / 10, n, m };
        if (w.rest != null && Number.isFinite(+w.rest)) d.rest = +w.rest; if (w.check) d.check = true; if (+w.t > 1577836800000) d.zeit = +w.t;
        if (o.ziel) { let z = null; try { z = o.ziel(w) } catch (e) {} if (z && z.n && z.m) { d.ziel = { n: z.n, m: z.m }; const a = d.n === z.n && d.m === z.m ? 0 : abstandMm(d.x, d.y, z); if (a != null) d.abstand_mm = Math.round(Math.min(500, a) * 10) / 10 } }
        wuerfe.push(d); quelle.push(w) });
      while (wuerfe.length > 6000) { wuerfe.shift(); quelle.shift() } wuerfe.forEach((d, k) => d.nr = k);
      // Visits: derive from throws (ia = dart number in the visit) or supplied by the game
      let aufnahmen = [];
      if (o.aufnahmen === 'ia') { let a = null;
        wuerfe.forEach((d, k) => { const w = quelle[k] || {}; const start = !a || a.spieler !== d.spieler || w.ia === 0 || a.darts >= 3;
          if (start) { a = { spieler: d.spieler, nr: aufnahmen.length, summe: 0, darts: 0, bust: false, _rest: d.rest }; aufnahmen.push(a) }
          a.summe += WERT(d); a.darts++; a._letzt = d });
        aufnahmen.forEach(a => { if (a._rest != null) { const end = a._rest - a.summe; if (end < 0 || end === 1 || (end === 0 && a._letzt.m !== 2)) a.bust = true } delete a._rest; delete a._letzt }) }
      else if (typeof o.aufnahmen === 'function') aufnahmen = o.aufnahmen(ab) || [];
      else if (Array.isArray(o.aufnahmen)) aufnahmen = o.aufnahmen;
      aufnahmen = aufnahmen.filter(a => a && idx.size).map((a, k) => ({ spieler: a.spieler != null ? a.spieler : idx.get(a.wer), nr: k, summe: Math.max(0, Math.min(180, Math.round(+a.summe || 0))), darts: Math.max(0, Math.min(3, Math.round(+a.darts || 3))), bust: !!a.bust }))
        .filter(a => a.spieler != null).slice(-2500);
      const spieler = runde.map((p, i) => { const ws = wuerfe.filter(w => w.spieler === i), e = { darts: ws.length };
        if (o.punkte) e.punkte = ws.reduce((s, w) => s + WERT(w), 0);
        if (o.ziel) { const b = doppelBilanz(ws); e.doppel_darts = b.versuche; e.doppel_treffer = b.treffer }
        else if (o.doppel) { const ch = ws.filter(w => w.rest != null && doppelChance(w.rest)); e.doppel_darts = ch.length; e.doppel_treffer = ch.filter(w => w.check).length }
        try { Object.assign(e, o.ergebnis ? o.ergebnis(p, i, ws, schon) : {}) } catch (x) {}
        return { name: String(p.name || 'Spieler').slice(0, 40), ...(p.konto ? { konto: String(p.konto) } : {}), bot: !!p.bot, stufe: p.bot && p.stufe != null ? zahl(p.stufe, 0, 200) : null, ergebnis: sauber(e) } });
      // No player assigned to an account and exactly one human with the own name: the logged-in user (if a guest plays alone, he stays without an account)
      const d = datensatz({ ...(o.id ? { id: String(o.id) } : {}), spiel: o.spiel, modus: String(o.modus || '').slice(0, 60), start: o.start, ende: Date.now(), spieler, wuerfe, aufnahmen, ergebnis: sauber(o.gesamt || {}) });
      if (!d.spieler.some(s => s.konto)) { const ich = spielKonto() || ichZwischen(), m = d.spieler.filter(s => !s.bot); if (m.length === 1 && istName(m[0].name, ich)) m[0].konto = ich.konto }
      if (o.einstellungen) { const e = {}; Object.entries(o.einstellungen).forEach(([k, v]) => { if (!GERAET.includes(k) && v !== null && typeof v !== 'object' && typeof v !== 'function') e[k] = v }); d.einstellungen = e }
      if (gehalten && gehalten.schl === schl) { if (gehalten.d.konto) d.konto = gehalten.d.konto; else delete d.konto }
      if (halten) { if (!vorschau) halten({ d, schl, n: String(alle.length) }); return null }
      merkerSetzen(schl, String(alle.length));
      if (o.entschieden) merkerSetzen(doneMark, '1');
      return spielSenden(d) } catch (e) { return null } }

  // ---------- A game whose winning dart still waits for OK ----------
  // It is not reported while its end is open: a game is reported once, and the win would be missing from it. Opening the
  // statistics only owes the report: the record is built then, with the settings the game was played with, and kept on the
  // device, so a closed tab does not lose it. The decision reports the game by itself; a game given up with the report still
  // owed goes out - as unfinished - when a new game starts or the page is left without keeping the stored game.
  function siegMeldung(spiel, endeOffen, melden) {
    const OFFEN = 'tjkonto.gesendet.' + spiel + '.offen';
    let hier = null, beimVerlassen = false;   // hier: the owed record while storage is blocked
    const wieGehalten = bauen => { gehalten = lies(OFFEN, hier); try { bauen() } finally { gehalten = null } };
    const vormerken = () => wieGehalten(() => { halten = x => { hier = x; schreib(OFFEN, x) }; try { melden() } finally { halten = null } });
    const verwerfen = () => { hier = null; try { localStorage.removeItem(OFFEN) } catch (e) {} };
    const nachholen = () => { const x = lies(OFFEN, hier); if (!x) return false; verwerfen(); merkerSetzen(x.schl, x.n); spielSenden(x.d); return true };
    window.addEventListener('pagehide', () => {
      let gespeichert = null; try { gespeichert = localStorage.getItem('od-spiel-v1-' + spiel) } catch (e) {}
      if (!gespeichert && nachholen()) beimVerlassen = true });
    // back from the page cache after the game was given up: the page must not decide and report it a second time
    window.addEventListener('pageshow', e => { if (e.persisted && beimVerlassen) location.reload() });
    return { nachholen, entschieden() { wieGehalten(() => { verwerfen(); melden(true) }) },
      statistik() { if (endeOffen()) return vormerken(); wieGehalten(() => { verwerfen(); melden() }) } } }

  // ---------- Reading for the profile page ----------
  const spiele = p => anfrage('GET', 'spiele' + qs(p));
  const spielDetail = id => anfrage('GET', 'spiele/' + encodeURIComponent(id));
  const teilnahmeEntfernen = id => anfrage('DELETE', 'spiele/' + encodeURIComponent(id) + '/teilnahme', {});   // Body {} is required: CSRF demands application/json
  const statistik = p => anfrage('GET', 'statistik' + qs(p));
  const wuerfe = p => anfrage('GET', 'wuerfe' + qs(p));
  let kontenCache = null, kontenFuer = null;   // the list and the account it was read for
  // An account renamed on another device comes with its former names: move what is stored here before anyone reads the list
  const nachziehen = liste => { liste.forEach(k => (k.frueher || []).forEach(alt => kontoUmbenannt(alt, k.name))); return liste };
  const konten = neu => { if (!kontenCache || neu) kontenFuer = (ichZwischen() || {}).konto, kontenCache = anfrage('GET', 'konten').then(j => nachziehen(j && j.konten || [])).catch(e => { kontenCache = null; throw e }); return kontenCache };

  // ---------- Fellow players with an account (QR) ----------
  // Host: code() creates a code (3 minutes), status() asks whether someone accepted it. Guest: annehmen(code) after the scan.
  // If the server knows a guest, the account list is reloaded and remembered so that kontoFuer() finds the guest account by its display name.
  // If loading fails, the response contains kontenFehler: true (the dialog warns), the acceptance itself stays valid.
  // Guests of this device with the end of their approval (ms), read by the profile pages. An entry is dropped GAST_KULANZ after the end
  // (same value as api/gast.py); whether a game counts is decided by the server.
  const GAESTE_KEY = 'tjkonto.gaeste', GAST_FREIGABE_MS = 12 * 3600 * 1000, GAST_KULANZ = 3 * 3600 * 1000;
  const gastKulanz = (m, konto) => !!m && typeof m[konto] === 'number' && Date.now() < m[konto] + GAST_KULANZ;
  function gastMerken(konto, bis) {
    const m = lies(GAESTE_KEY, {}) || {}, neu = {}; Object.keys(m).forEach(k => { if (gastKulanz(m, k)) neu[k] = m[k] });
    neu[konto] = bis; schreib(GAESTE_KEY, neu) }
  const kontenMerken = l => schreib(KONTEN_KEY, l.map(k => ({ name: k.name, anzeigename: k.anzeigename })));
  const gast = {
    code: () => anfrage('POST', 'gast/code', {}),
    async status() {
      const j = await anfrage('GET', 'gast/code');
      if (j && j.gast) { if (typeof j.gast.name === 'string') gastMerken(j.gast.name, Date.now() + GAST_FREIGABE_MS);
        try { kontenMerken(await konten(true)) } catch (e) { return Object.assign({}, j, { kontenFehler: true }) } }
      return j },
    annehmen: code => anfrage('POST', 'gast/annehmen', { code: String(code || '').replace(/\D/g, '') }, { eigene401: true }),
    freigaben: () => anfrage('GET', 'gast/freigaben'),
    beenden: gastgeber => anfrage('DELETE', 'gast/freigaben/' + encodeURIComponent(gastgeber), {}) };

  // Profile name for an accepted fellow player: display name, on a collision with an existing profile "Name (konto)", then with a counter.
  // The profile is permanently assigned to the account (not guessed via the display name). Returns the profile name.
  function gastProfil(anzeige, konto, vorhanden) {
    const belegt = new Set((vorhanden || []).map(norm)), kn = String(konto || '').trim(), basis = (String(anzeige || '').trim() || kn).slice(0, MAX_NAME);
    if (!basis) return basis;
    const kuerzen = (b, zusatz) => b.slice(0, Math.max(1, MAX_NAME - zusatz.length)).trimEnd() + zusatz;
    let name = basis;
    if (belegt.has(norm(name)) && kn) name = kuerzen(basis, ' (' + kn + ')');
    for (let i = 2; belegt.has(norm(name)); i++) name = kuerzen(basis, ' (' + i + ')');
    if (kn) zuordnen(name, kn);
    return name }

  // Visits in non-cumulative bands: 90–129, 130–169, 170–180 (bust does not count)
  const BAENDER = [['90+', 90, 129], ['130+', 130, 169], ['170+', 170, 180]];
  function baender(aufnahmen) { const z = BAENDER.map(([l]) => [l, 0]);
    (aufnahmen || []).forEach(a => { if (a.bust) return; const s = +a.summe; BAENDER.forEach(([, lo, hi], i) => { if (s >= lo && s <= hi) z[i][1]++ }) }); return z }

  // On load and when the network is back: empty the queue
  if (AKTIV) {
    const los = () => { ich().then(j => { if (j) konten().then(kontenMerken).catch(() => {}) }); setTimeout(senden, 1500) };
    if (document.readyState === 'complete') los(); else window.addEventListener('load', los);
    window.addEventListener('online', () => senden());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') senden() });
  }

  window.Konto = { aktiv: AKTIV, ich, ichFehler: () => ichFehlerCode, ichZwischen, konten, anmelden, abmelden, kontoLoeschen, passwortAendern, benutzernameAendern, einladungAnnehmen, einladungPruefen, captchaLoesen, captchaNeu, captchaVorbereiten, registrieren, registrierungBestaetigen, passwortVergessen, passwortNeu, koppelcode, koppeln, geraete, geraetAbmelden, sicheresZiel, loginLink, verwaltung, gast, gastProfil, bandZeigen, zuordnung, zuordnen, kontoFuer, startName, istEigen, startSpieler,
    einstellungenLaden, einstellungenSpeichern, profil, profilSpeichern,
    meinProfil, meinProfilSpeichern, kontoProfil, abzeichen, bildHochladen, bildLoeschen, bildZuschneiden, freunde, avatar, initialen,
    spielSenden, spielEnde, datensatz, spracheSpeichern: code => sprachePut(code, true), senden, offen, melde, siegMeldung, gemeldet, gemeldetSetzen, einstellungenAnbinden, abstandMm, doppelZiel, doppelBilanz, statDoppelAbstand, statKacheln, tempoFrei, tempoWurf, tempoBilanz,
    spiele, spielDetail, teilnahmeEntfernen, statistik, wuerfe, BAENDER, baender,
    get status() { return status }, beiStatus(f) { hoerer.add(f); return () => hoerer.delete(f) }, uuid, _anfrage: anfrage };
})();

// Header menu on the phone: from three entries the header buttons fold into a menu (button visible only ≤ 640 px, style in konto.css)
(() => {
  const start = () => {
    if (typeof document.querySelector !== 'function') return;   // Test environment without a DOM
    const nav = document.querySelector('.kopfleiste .kopf-rechts');
    if (!nav || nav.children.length < 3) return;
    nav.id = nav.id || 'kopfNav';
    nav.classList.add('menue');
    // Entries appear only once the account fetch has set name and rights: the header bar does not jump
    nav.style.visibility = 'hidden';
    const zeigen = () => { nav.style.visibility = ''; };
    setTimeout(zeigen, 2000);
    Promise.resolve(window.Konto && window.Konto.ich ? window.Konto.ich() : null).catch(() => {}).then(() => setTimeout(zeigen, 80));
    const knopf = document.createElement('button');
    knopf.type = 'button'; knopf.className = 'menue-knopf'; knopf.setAttribute('aria-label', 'Menü');
    knopf.setAttribute('aria-expanded', 'false'); knopf.setAttribute('aria-controls', nav.id);
    knopf.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    nav.after(knopf);
    const zu = (fokus) => {
      if (!nav.classList.contains('offen')) return;
      nav.classList.remove('offen'); knopf.setAttribute('aria-expanded', 'false');
      if (fokus) knopf.focus();
    };
    knopf.addEventListener('click', () => {
      const an = nav.classList.toggle('offen');
      knopf.setAttribute('aria-expanded', String(an));
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') zu(true); });
    document.addEventListener('click', e => { if (!nav.contains(e.target) && !knopf.contains(e.target)) zu(false); });
    nav.addEventListener('click', e => { if (e.target.closest('a,button')) zu(false); });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

// Installed web app on iOS and iPadOS: class for the spacing below the status bar (konto.css).
// Only these systems set navigator.standalone; a desktop app window has no status bar over the page.
(() => {
  if (typeof document.querySelector !== 'function') return;   // Test environment without a DOM
  if (navigator.standalone === true) document.documentElement.classList.add('web-app');
})();
