// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: Konto, Profil und Speicherung auf dem Server.
   Eigene Anmeldung (Cookie darts_sitzung, gesetzt von /api/login). Läuft die Sitzung ab, zeigt die Seite
   ein Hinweis-Band mit Link zur Anmeldung, leitet aber nie mitten im Spiel um.
   Ohne Server (file://, Startmenü-Kopie, offline) bleibt alles still lokal, nichts bricht.
   Beendete Spiele landen zuerst in einer Warteschlange im Browser und werden gesendet,
   sobald der Server erreichbar und die Sitzung gültig ist. Doppeltes Senden ist harmlos (UUID). */
(function () {
  'use strict';
  if (window.Konto) return;
  // Auf Seiten ohne sprache.js (Spielseiten) bleibt alles deutsch: Rückfall ohne Wörterbuch
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n) };
  const SPRACHE_KEY = 'tjdarts.sprache';
  const HAT_SPRACHE = !!window.Sprache;   // Spielseiten laden sprache.js nicht: dort weder Abgleich noch eigene Sprachwahl
  const gespeicherteSprache = () => { try { const s = localStorage.getItem(SPRACHE_KEY); return s === 'en' || s === 'de' ? s : null } catch (e) { return null } };
  const sprachCode = () => HAT_SPRACHE ? ((typeof Sprache.aktuell === 'function' ? Sprache.aktuell() : Sprache.aktuell) === 'en' ? 'en' : 'de') : (gespeicherteSprache() || 'de');   // nur 'de' | 'en' geht an die API
  const AKTIV = /^https?:$/.test(location.protocol);
  const BASIS = '/api/';
  const Q_KEY = 'tjkonto.queue', ICH_KEY = 'tjkonto.ich', ZU_KEY = 'tjkonto.zuordnung', PROFIL_KEY = 'tjkonto.profil.';
  const MAX_QUEUE = 200;
  const lies = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v) } catch (e) { return d } };
  const schreib = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) {} };
  const uuid = () => { try { if (crypto.randomUUID) return crypto.randomUUID() } catch (e) {}
    const b = new Uint8Array(16); try { crypto.getRandomValues(b) } catch (e) { for (let i = 0; i < 16; i++) b[i] = Math.random() * 256 | 0 }
    b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128; const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` };

  // ---------- Anfragen ----------
  class ApiFehler extends Error { constructor(code, text) { super(text || ('HTTP ' + code)); this.code = code } }
  async function anfrage(methode, pfad, daten, opt) {
    if (!AKTIV) throw new ApiFehler(0, 'offline');
    const init = { method: methode, credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'X-Sprache': sprachCode() }, redirect: 'manual' };
    if (daten !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(daten) }
    if (opt && opt.keepalive) init.keepalive = true;
    let r; try { r = await fetch(BASIS + pfad, init) } catch (e) { throw new ApiFehler(0, 'netz') }
    // Abgelaufene Proxy-Sitzung: 401 (API) oder Umleitung zur Anmeldung
    // opt.eigene401: Die API meldet mit 401 auch „Code falsch“ (z. B. gast/annehmen); das ist keine Abmeldung und behält den Text der API
    if (r.type === 'opaqueredirect' || r.status === 302 || (r.status === 401 && !(opt && opt.eigene401))) { setzeStatus('abgemeldet'); throw new ApiFehler(401, 'abgemeldet') }
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('json')) { if (r.ok) return null; if (r.status === 401) { setzeStatus('abgemeldet'); throw new ApiFehler(401, 'abgemeldet') } throw new ApiFehler(r.status) }   // 401 ohne JSON-Text (nginx) = abgemeldet
    const j = await r.json().catch(() => null);
    if (!r.ok) { const e = new ApiFehler(r.status, j && (j.fehler || j.error)), ra = parseInt(r.headers.get('retry-after'), 10); e.retryAfter = ra >= 0 ? ra : null; throw e }   // retryAfter: Sekunden laut Server, sonst null
    if (status !== 'online') setzeStatus('online');
    return j }
  const qs = p => { const u = new URLSearchParams(); Object.entries(p || {}).forEach(([k, v]) => { if (v != null && v !== '') u.set(k, v) }); const s = u.toString(); return s ? '?' + s : '' };

  // ---------- Status ----------
  let status = AKTIV ? 'unbekannt' : 'lokal';
  const hoerer = new Set();
  function setzeStatus(s) { if (s === status) return; status = s; hoerer.forEach(f => { try { f(s) } catch (e) {} }) }

  // ---------- Wer bin ich ----------
  let ichVersprechen = null;
  function ich(neu) {
    if (!AKTIV) return Promise.resolve(null);
    if (ichVersprechen && !neu) return ichVersprechen;
    ichVersprechen = anfrage('GET', 'ich').then(j => { if (j) { j.admin = !!(j.admin || j.rolle === 'admin' || j.role === 'admin' || (j.gruppen || j.groups || []).includes('admins')); schreib(ICH_KEY, j); sprachAbgleich(j) } return j })
      .catch(e => { ichVersprechen = null; return e.code === 401 ? null : lies(ICH_KEY, null) });
    return ichVersprechen }
  const ichZwischen = () => lies(ICH_KEY, null);

  // ---------- Sprache: Konto und Gerät angleichen ----------
  // Hat der Nutzer hier ausdrücklich gewählt (localStorage tjdarts.sprache), gewinnt das Gerät und das Konto zieht per PUT nach.
  // Sonst übernimmt die Seite die Kontosprache. 429 und Netzfehler bleiben still, die Sprache bleibt dann lokal.
  // „Ausdrücklich gewählt“ heißt: Klick im Profil-Schalter. Das merkt sich QUELLE_KEY, bis das Konto die Wahl hat.
  // Eine aus dem Konto übernommene Sprache (Sprache.setze im Abgleich) zählt nicht, sonst kippt sie das Konto wieder.
  const QUELLE_KEY = SPRACHE_KEY + '.quelle';
  const NEULADEN_SICHER = /^\/(?:index|profil|login|gast|verwaltung)?(?:\.html)?\/?$/;   // Seiten ohne laufendes Spiel
  let putLaeuft = null, putCode = null;
  function sprachePut(code, ausdruecklich) {
    if (ausdruecklich) { try { localStorage.setItem(QUELLE_KEY, 'profil') } catch (e) {} }
    if (!AKTIV || !(ichZwischen() || {}).konto) return Promise.resolve(false);
    if (putLaeuft && putCode === code) return putLaeuft;   // kein zweiter PUT, solange derselbe läuft
    putCode = code;
    const p = putLaeuft = anfrage('PUT', 'ich/sprache', { sprache: code }, { keepalive: true }).then(() => { try { localStorage.removeItem(QUELLE_KEY) } catch (e) {} return true }, () => false)
      .then(ok => { if (putLaeuft === p) putLaeuft = null; return ok });
    return p }   // Profil-Schalter wartet kurz darauf, bevor die Seite neu lädt
  function sprachAbgleich(j) {
    if (!HAT_SPRACHE) return;
    // null = Konto hat nie gewählt: nichts übernehmen (der Browser entscheidet), nur eine ausdrückliche Wahl des Geräts ins Konto schreiben
    const konto = j && j.sprache; if (konto !== 'de' && konto !== 'en' && konto !== null) return;
    const lokal = sprachCode(); if (konto === lokal) return;
    let quelle = null; try { quelle = localStorage.getItem(QUELLE_KEY) } catch (e) {}
    if (quelle === 'profil' && gespeicherteSprache() === lokal) { sprachePut(lokal); return }
    if (konto === null) return;
    try { localStorage.removeItem(QUELLE_KEY) } catch (e) {}
    // Übernehmen speichert die Wahl; nur wenn der Browser das kann, sonst Schleife (Privatmodus)
    try { localStorage.setItem(SPRACHE_KEY + '.probe', '1'); localStorage.removeItem(SPRACHE_KEY + '.probe') } catch (e) { return }
    // Neu laden nur, wo kein Spiel laufen kann. Auf Spielseiten gilt die Kontosprache erst ab dem nächsten Seitenaufruf.
    if (!NEULADEN_SICHER.test(location.pathname)) { try { localStorage.setItem(SPRACHE_KEY, konto) } catch (e) {} return }
    Sprache.setze(konto) }

  // ---------- Spieler am PC einem Konto zuordnen ----------
  // Standard: Spielername = Kontoname, Anzeigename oder Vorname (aktive Konten aus /api/konten, im Browser zwischengespeichert).
  // Eigene Zuordnungen (ZU_KEY) haben Vorrang, ein leerer Eintrag heißt „keinem Konto“.
  const KONTEN_KEY = 'tjkonto.konten';
  const norm = n => String(n || '').trim().toLowerCase();
  function eindeutig(liste, schluessel) {   // doppelter Schlüssel: nicht eindeutig, keine Zuordnung
    const m = new Map();
    liste.forEach(k => { const a = schluessel(k); if (a) m.set(a, m.has(a) && m.get(a) !== k.name ? null : k.name) });
    return m }
  function standardZuordnung() {
    const roh = lies(KONTEN_KEY, []), liste = Array.isArray(roh) ? roh.filter(k => k && typeof k.name === 'string') : [], z = {};
    eindeutig(liste, k => norm(k.anzeigename).split(/\s+/)[0]).forEach((n, a) => { if (n) z[a] = n });   // „Tom“ → Konto von „Tom Muster“
    eindeutig(liste, k => norm(k.anzeigename)).forEach((n, a) => { if (n) z[a] = n });
    liste.forEach(k => { z[norm(k.name)] = k.name });
    return z }
  function zuordnung() { return Object.assign({}, standardZuordnung(), lies(ZU_KEY, {})) }
  function zuordnen(name, konto) { const z = lies(ZU_KEY, {}); const k = norm(name); if (!k) return;
    if (konto) z[k] = konto; else z[k] = ''; schreib(ZU_KEY, z) }
  function kontoFuer(name) { const k = zuordnung()[norm(name)]; return typeof k === 'string' && k ? k : null }

  // ---------- Angemeldeter Nutzer als erster Spieler ----------
  // Profil 0 heißt noch „Spieler 1“: Name durch den Anzeigenamen ersetzen, aber nur, wenn kein anderes Profil schon so heißt.
  // Andere Profile, Statistik und Einstellungen bleiben unberührt. Gibt true zurück, wenn etwas geändert wurde.
  const START_NAME = 'Spieler 1', MAX_NAME = 24;
  function startName(D) {
    const j = ichZwischen(), profile = D && Array.isArray(D.profile) ? D.profile : null;
    if (!j || typeof j.anzeigename !== 'string' || !profile || !profile.length) return false;
    const name = j.anzeigename.trim().slice(0, MAX_NAME);
    if (!name || !profile[0] || profile[0].name !== START_NAME) return false;
    if (profile.some((p, i) => i > 0 && p && norm(p.name) === norm(name))) return false;
    profile[0].name = name; return true }
  // Ist dieser Spielername der des angemeldeten Benutzers (Anzeigename)? Dieser Spieler ist auf den Spielseiten nicht umbenennbar.
  function istEigen(name) {
    const j = ichZwischen();
    return !!(j && j.konto && typeof j.anzeigename === 'string' && norm(name) === norm(j.anzeigename.trim().slice(0, MAX_NAME))) }
  // Beim Seitenaufbau sofort anwenden (aus dem Zwischenspeicher), kommt /api/ich erst später, einmal nachziehen.
  // nachher() zeichnet die Einrichtung neu und speichert.
  function startSpieler(D, nachher) {
    startName(D);
    if (AKTIV) ich().then(() => { if (startName(D) && typeof nachher === 'function') nachher() }).catch(() => {}) }

  // ---------- Einstellungen pro Spiel (letzte Einstellungen) ----------
  const timer = {};
  async function einstellungenLaden(spiel) { try { const j = await anfrage('GET', 'einstellungen/' + encodeURIComponent(spiel)); return j && j.daten || null } catch (e) { return null } }
  function einstellungenSpeichern(spiel, obj) {
    if (!AKTIV) return; clearTimeout(timer[spiel]);
    let kopie; try { kopie = JSON.parse(JSON.stringify(obj)) } catch (e) { return }
    timer[spiel] = setTimeout(() => { anfrage('PUT', 'einstellungen/' + encodeURIComponent(spiel), kopie).catch(() => {}) }, 800) }

  // ---------- Profilwerte pro Spiel (z. B. Checkpoint und Highscore bei 121/61) ----------
  async function profil(spiel) { try { const j = await anfrage('GET', 'profil/' + encodeURIComponent(spiel)), d = j && j.daten || null; if (d) schreib(PROFIL_KEY + spiel, d); return d } catch (e) { return lies(PROFIL_KEY + spiel, null) } }
  function profilSpeichern(spiel, obj) {
    schreib(PROFIL_KEY + spiel, obj); if (!AKTIV) return; clearTimeout(timer['p:' + spiel]);
    timer['p:' + spiel] = setTimeout(() => { anfrage('PUT', 'profil/' + encodeURIComponent(spiel), obj).catch(() => {}) }, 800) }

  // ---------- Beendete Spiele: Warteschlange und Senden ----------
  const queue = () => lies(Q_KEY, []);
  let sendetGerade = false, wiederTimer = null;
  function spielSenden(datensatz) {
    if (!datensatz || typeof datensatz !== 'object') return null;
    const d = Object.assign({}, datensatz); d.id = d.id || uuid();
    const q = queue().filter(x => x.id !== d.id); q.push(d);
    while (q.length > MAX_QUEUE) q.shift();
    schreib(Q_KEY, q); senden(); return d.id }
  async function senden() {
    if (!AKTIV || sendetGerade) return; const q = queue(); if (!q.length) return;
    sendetGerade = true; clearTimeout(wiederTimer); let rest = q.slice(), warten = false;
    let bekannt = null; try { bekannt = new Set((await konten()).map(k => k.name)) } catch (e) {}
    try {
      for (const d of q) {
        if (bekannt) { const gaeste = lies(GAESTE_KEY, {});   // Gast mit abgelaufener Freigabe: Der Server entscheidet (Kulanz), das Spiel läuft weiter
          (d.spieler || []).forEach(s => { if (s.konto && !bekannt.has(s.konto) && !gastKulanz(gaeste, s.konto)) s.konto = null }) }
        try { await anfrage('POST', 'spiele', d, { keepalive: JSON.stringify(d).length < 60000 }); rest = rest.filter(x => x.id !== d.id) }
        catch (e) {
          if (e.code === 409) { rest = rest.filter(x => x.id !== d.id); continue }            // schon gespeichert
          if (e.code === 400 || e.code === 403 || e.code === 404 || e.code === 413 || e.code === 422) {                           // nie annehmbar: beiseitelegen
            const f = lies('tjkonto.abgelehnt', []); f.push({ id: d.id, code: e.code, text: e.message, d }); schreib('tjkonto.abgelehnt', f.slice(-20));
            rest = rest.filter(x => x.id !== d.id); continue }
          warten = true; break                                                               // offline, 401, 5xx: später
        }
      }
    } finally {                                                                              // neu lesen: Spiele, die während des Sendens endeten, bleiben erhalten
      const erledigt = new Set(q.filter(d => !rest.includes(d)).map(d => d.id));
      schreib(Q_KEY, queue().filter(x => !erledigt.has(x.id))); sendetGerade = false }
    if (warten || queue().length) wiederTimer = setTimeout(senden, 60000);
    hoerer.forEach(f => { try { f(status) } catch (e) {} }) }
  const offen = () => queue().length;

  // Datensatz aus den Spieldaten bauen: Spieler bekommen ihr Konto (Bots nie)
  function datensatz(o) {
    const spieler = (o.spieler || []).map((p, i) => {
      const s = typeof p === 'string' ? { name: p } : Object.assign({}, p);
      s.nr = s.nr != null ? s.nr : i; if (!s.bot && s.konto === undefined) s.konto = kontoFuer(s.name); if (s.bot) s.konto = null; return s });
    const ms = v => v == null ? null : typeof v === 'number' ? v : new Date(v).getTime();
    const d = Object.assign({ id: uuid() }, o, { spieler }); d.ende = ms(o.ende) || Date.now(); d.start = ms(o.start) || d.ende; if (d.start > d.ende) d.start = d.ende;
    delete d.version; return d }
  function spielEnde(o) { try { return spielSenden(datensatz(o)) } catch (e) { return null } }

  // ---------- Anmeldung ----------
  async function anmelden(name, passwort, bleiben) { const j = await anfrage('POST', 'login', { name, passwort, bleiben: !!bleiben }); ichVersprechen = null; setzeStatus('online'); senden(); return j }
  async function abmelden() { try { await anfrage('POST', 'logout', {}) } catch (e) {} ichVersprechen = null; try { localStorage.removeItem(ICH_KEY) } catch (e) {} setzeStatus('abgemeldet') }
  const passwortAendern = (alt, neu) => anfrage('PUT', 'ich/passwort', { alt, neu });
  const einladungPruefen = token => anfrage('GET', 'einladung?token=' + encodeURIComponent(token));
  const einladungAnnehmen = (token, passwort) => anfrage('POST', 'einladung', { token, passwort });
  // Gerät koppeln: am angemeldeten Gerät Code erzeugen (2 Minuten gültig), am Kiosk ohne Passwort einlösen
  const koppelcode = () => anfrage('POST', 'ich/koppelcode', {});
  const geraete = () => anfrage('GET', 'ich/geraete');
  const geraetAbmelden = id => anfrage('POST', 'ich/geraete/abmelden', { id });
  async function koppeln(code) { const j = await anfrage('POST', 'koppeln', { code: String(code || '').replace(/\D/g, '') }); ichVersprechen = null; setzeStatus('online'); senden(); return j }
  // ---------- Registrierung, Passwort vergessen, Captcha (Proof-of-Work nach ALTCHA-Prinzip) ----------
  // Der Server gibt { algorithmus, salz, expires, challenge, max, signatur } aus. Gesucht ist die Zahl n in 0..max mit SHA-256(salz + '|' + n) = challenge.
  // expires und signatur gehen unverändert zurück (die Signatur bindet alle Felder und die IP).
  // Die Suche läuft in Häppchen mit SHA-256 des Browsers (parallel im Hintergrund), die Seite bleibt bedienbar. Handy: etwa 1–2 s
  // (gemessen Chromium mit 4facher CPU-Drosselung: 1,4 s im Mittel bei max 120000; bei vielen Anfragen aus demselben Netz steigt max).
  // Der Server nimmt ein Captcha frühestens `warten` ms (3 s) nach dem Abruf an; sonst gilt die Anfrage als Bot (Antwort wie Erfolg, keine Mail).
  // captchaNeu wartet deshalb den Rest ab, gemessen ab Eingang der Aufgabe.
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
  // Vorbereitetes Captcha: login.html holt und löst es, sobald Registrierung oder „Passwort vergessen“ erscheint. Bis der Mensch getippt hat,
  // ist die Mindestzeit des Servers vorbei. Es gilt einmal und höchstens CAPTCHA_VORRAT_MS (der Server verwirft nach 20 Minuten); geht etwas schief,
  // holt captchaNutzen ein frisches. Ein Fehler beim Vorbereiten bleibt stumm.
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
  // `zusatzinfo` ist das unsichtbare Köderfeld aus login.html: Menschen lassen es leer, Bots füllen es (der Server verschickt dann keine Mail).
  // POST mit Captcha. Meldet der Server „Captcha ungültig oder abgelaufen“ (400; z. B. ein lange vorbereitetes), holt der Client einmal still ein
  // frisches und sendet erneut; ein zweiter Fehler erreicht die Seite. Andere Fehler werden nie wiederholt.
  async function mitCaptcha(pfad, daten, fortschritt) {
    for (let versuch = 0; ; versuch++) {
      try { return await anfrage('POST', pfad, Object.assign({}, daten, { captcha: await captchaNutzen(fortschritt) })) } catch (e) {
        if (versuch >= 1 || !e || e.code !== 400 || !/captcha/i.test(e.message || '')) throw e } } }
  const registrieren = (o, fortschritt) => mitCaptcha('registrieren', { name: o.name, mail: o.mail, passwort: o.passwort, zusatzinfo: o.zusatzinfo || '' }, fortschritt);
  async function registrierungBestaetigen(mail, code, name, passwort) { const j = await anfrage('POST', 'registrieren/bestaetigen', { mail, code, name, passwort }); ichVersprechen = null; setzeStatus('online'); senden(); return j }
  const passwortVergessen = (kennung, fortschritt, zusatzinfo) => mitCaptcha('passwort-vergessen', { kennung, zusatzinfo: zusatzinfo || '' }, fortschritt);
  const passwortNeu = (mail, code, passwort) => anfrage('POST', 'passwort-neu', { mail, code, passwort });
  // Nur relative Ziele innerhalb der Seite erlauben (keine offene Weiterleitung)
  function sicheresZiel(rd) { rd = String(rd || ''); if (!/^\/(?!\/)[\w\-./?=&%#]*$/.test(rd) || rd.includes('\\') || /^\/api\//.test(rd)) return '/'; return rd }
  function loginLink() { const p = location.pathname + location.search; return '/login?rd=' + encodeURIComponent(sicheresZiel(p)) }
  // Verwaltung (nur admin)
  const verwaltung = {
    liste: () => anfrage('GET', 'verwaltung/konten').then(j => j && j.konten || []),
    anlegen: o => anfrage('POST', 'verwaltung/konten', o),
    aendern: (name, o) => anfrage('PUT', 'verwaltung/konten/' + encodeURIComponent(name), o),
    zuruecksetzen: name => anfrage('PUT', 'verwaltung/konten/' + encodeURIComponent(name), { passwort_zuruecksetzen: true }),
    abmelden: name => anfrage('PUT', 'verwaltung/konten/' + encodeURIComponent(name), { sitzungen_beenden: true }) };

  // ---------- Profil & Freunde ----------
  const meinProfil = () => anfrage('GET', 'ich/profil');
  const meinProfilSpeichern = o => anfrage('PUT', 'ich/profil', o).then(j => { ichVersprechen = null; return j });
  const kontoProfil = name => anfrage('GET', 'konten/' + encodeURIComponent(name));
  const abzeichen = name => anfrage('GET', 'abzeichen/' + encodeURIComponent(name));   // Abzeichen (selbst, Freund, Admin) und eigene Sammlungen
  // Rohes Bild (bereits im Browser neu kodiert) als application/octet-stream hochladen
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
    // Einladung per QR-Code und Link: einladung() liefert {token, gueltig_s}; der Link trägt das Token nur im Fragment (#freund=…).
    // Vorschau und Annehmen senden das Token im Body (nie in Query oder Pfad). Beide antworten bei jedem Fehler gleich (404).
    einladung: () => anfrage('POST', 'freund-einladung', {}),
    einladungVorschau: token => anfrage('POST', 'freund-einladung/vorschau', { token: String(token || '') }),
    einladungAnnehmen: token => anfrage('POST', 'freund-einladung/annehmen', { token: String(token || '') }),
    // zieht alle offenen Einladungen des eigenen Kontos zurück: {ok, anzahl}
    einladungenZurueckziehen: () => anfrage('DELETE', 'freund-einladung', {}) };
  // Bild im Browser quadratisch zuschneiden und neu kodieren (512 x 512, WebP, sonst PNG): EXIF und Metadaten verschwinden.
  // zoom ≥ 1, dx/dy in Anteilen (-1 … 1) der möglichen Verschiebung
  function bildZuschneiden(img, zoom, dx, dy, groesse) {
    const g = groesse || 512, c = document.createElement('canvas'); c.width = g; c.height = g;
    const x = c.getContext('2d'), w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, s = Math.min(w, h) / (zoom || 1);
    const sx = (w - s) / 2 * (1 + (dx || 0)), sy = (h - s) / 2 * (1 + (dy || 0));
    x.imageSmoothingQuality = 'high'; x.drawImage(img, Math.max(0, Math.min(w - s, sx)), Math.max(0, Math.min(h - s, sy)), s, s, 0, 0, g, g);
    return new Promise(ok => c.toBlob(b => b && b.type === 'image/webp' ? ok(b) : c.toBlob(ok, 'image/png'), 'image/webp', 0.88)) }
  // Avatar: Profilbild (nur eigene API-Adresse) oder Initialen im OpenDarts-Stil
  const BILD_RE = /^\/api\/bild\/[a-z0-9._-]{2,32}\?v=[0-9a-f]{8,64}$/;
  function initialen(k) { const t = String((k && (k.spitzname || k.anzeigename || k.name)) || '?').trim().split(/\s+/); return ((t[0] || '?')[0] + (t.length > 1 ? t[t.length - 1][0] : '')).toUpperCase() }
  function avatar(el, k) {
    if (!el) return; el.textContent = ''; el.classList.add('avatar'); el.setAttribute('data-t-aus', '');   // Initialen sind Namen, nie übersetzen
    if (k && k.bild && BILD_RE.test(k.bild)) { const i = document.createElement('img'); i.alt = ''; i.decoding = 'async'; i.src = k.bild; i.onerror = () => { i.remove(); el.textContent = initialen(k) }; el.appendChild(i) }
    else el.textContent = initialen(k) }

  // ---------- Hinweis-Band „NICHT ANGEMELDET“ ----------
  function bandZeigen() {
    if (!AKTIV || document.getElementById('kontoBand') || /\/login(\.html)?$/.test(location.pathname)) return;
    const st = document.createElement('style'); st.textContent =
      '#kontoBand{position:fixed;left:50%;width:max-content;bottom:18px;z-index:60;transform:translateX(-50%);display:flex;align-items:center;gap:16px;max-width:calc(100vw - 32px);padding:10px 14px 10px 20px;background:var(--rot,#e3242b);color:#fff;'
      + 'font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:19px;letter-spacing:2px;box-shadow:0 10px 30px rgba(0,0,0,.5);clip-path:polygon(10px 0,100% 0,calc(100% - 10px) 100%,0 100%)}'
      + '#kontoBand a{display:inline-flex;align-items:center;min-height:40px;color:#fff;border:2px solid #fff;padding:4px 14px;text-decoration:none;white-space:nowrap}#kontoBand a:hover{background:#fff;color:var(--rot,#e3242b)}'
      + '#kontoBand button{background:none;border:0;color:#fff;font:inherit;font-size:22px;line-height:1;cursor:pointer;padding:4px 8px;min-width:40px;min-height:40px}'
      + '@media (max-width:520px){#kontoBand{font-size:16px;gap:10px;bottom:10px}}';
    document.head.appendChild(st);
    const b = document.createElement('div'); b.id = 'kontoBand'; b.setAttribute('role', 'status');
    const n = offen();
    b.innerHTML = '<span></span><a></a><button type="button">×</button>';
    b.querySelector('span').textContent = Sprache.t('NICHT ANGEMELDET') + (n ? ' · ' + (n === 1 ? Sprache.t('{n} SPIEL WARTET', { n }) : Sprache.t('{n} SPIELE WARTEN', { n })) : '');
    const a = b.querySelector('a'); a.href = loginLink(); a.textContent = Sprache.t('ANMELDEN');
    b.querySelector('button').setAttribute('aria-label', Sprache.t('Hinweis schließen'));
    b.querySelector('button').onclick = () => b.remove();
    (document.body || document.documentElement).appendChild(b) }
  function bandWeg() { const b = document.getElementById('kontoBand'); if (b) b.remove() }
  hoerer.add(s => { if (s === 'abgemeldet') bandZeigen(); else if (s === 'online') bandWeg() });

  // ---------- Letzte Einstellungen eines Spiels merken (lokal und im Konto) ----------
  // obj ist das Einstellungsobjekt des Spiels. Geräte-Werte (Kamera, Board-Adresse, Lautstärke) bleiben außen vor.
  const GERAET = ['kam', 'bm', 'laut', 'caller'];
  function einstellungenAnbinden(spiel, obj, nachLaden, ohne) {
    if (!obj || typeof obj !== 'object') return; const aus = ohne || GERAET, LK = 'tjeinst.' + spiel;
    const nimm = o => { let ok = false; if (o && typeof o === 'object') for (const k in o) if (!aus.includes(k) && Object.prototype.hasOwnProperty.call(obj, k) && typeof o[k] === typeof obj[k] && typeof o[k] !== 'object') { obj[k] = o[k]; ok = true } return ok };
    const schnapp = () => { const o = {}; for (const k in obj) if (!aus.includes(k) && typeof obj[k] !== 'object' && typeof obj[k] !== 'function') o[k] = obj[k]; return JSON.stringify(o) };
    let lokal = null; try { lokal = JSON.parse(localStorage.getItem(LK) || 'null') } catch (e) {}
    nimm(lokal); let letzt = schnapp();
    setInterval(() => { const s = schnapp(); if (s === letzt) return; letzt = s; try { localStorage.setItem(LK, s) } catch (e) {} einstellungenSpeichern(spiel, JSON.parse(s)) }, 1000);
    if (!lokal && AKTIV) einstellungenLaden(spiel).then(o => { if (nimm(o)) { letzt = schnapp(); try { localStorage.setItem(LK, letzt) } catch (e) {} try { nachLaden && nachLaden() } catch (e) {} } }) }

  // ---------- Abstand zum Ziel-Doppel ----------
  // Brett in mm wie in den Spielen: 20 oben, y nach unten, Doppelring 162–170 mm, Bull-Doppel 6,35 mm.
  const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const RING = { 1: [15.9, 99], 3: [99, 107], 2: [162, 170] };
  function abstandMm(x, y, ziel) {
    if (x == null || y == null || !ziel) return null; x = +x; y = +y; const r = Math.hypot(x, y);
    if (ziel.n === 25) return Math.max(0, r - (ziel.m === 2 ? 6.35 : 15.9));
    const i = ORDER.indexOf(ziel.n); if (i < 0) return null; const [r1, r2] = RING[ziel.m === 3 ? 3 : ziel.m === 2 ? 2 : 1];
    const grad = ((Math.atan2(y, x) * 180 / Math.PI + 90) % 360 + 360) % 360, mitte = i * 18;
    let d = Math.abs(((grad - mitte) % 360 + 540) % 360 - 180);
    if (d <= 9) return Math.max(0, r1 - r, r - r2);
    // außerhalb des Segments: kürzester Abstand zu den beiden Kanten (Strecken von r1 bis r2)
    let best = Infinity;
    for (const kante of [mitte - 9, mitte + 9]) { const a = (kante - 90) * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a);
      const t2 = Math.max(r1, Math.min(r2, x * ux + y * uy)); best = Math.min(best, Math.hypot(x - ux * t2, y - uy * t2)) }
    return best }
  // Ziel-Doppel eines Checkout-Darts: erster Dart des Checkout-Wegs, wenn er ein Doppel ist
  function doppelZiel(weg) { const f = weg && weg[0]; return f && f.m === 2 ? { n: f.n, m: 2 } : null }
  // Doppelversuche zusammenfassen: liste von { ziel, x, y, n, m }.
  // mm = Ø Abstand über alle Versuche mit Abstand (Treffer zählen mit 0, danebengeworfene nur mit Koordinate), wie inkl_cm der API.
  function doppelBilanz(liste) { let versuche = 0, treffer = 0, daneben = 0, inkl = 0;
    (liste || []).forEach(w => { if (!w || !w.ziel || w.ziel.m !== 2) return; versuche++;
      if (w.n === w.ziel.n && w.m === w.ziel.m) { treffer++; return }
      const a = abstandMm(w.x, w.y, w.ziel); if (a == null) return; daneben++; inkl += a });
    const mitAbstand = treffer + daneben;
    return { versuche, treffer, daneben, mitAbstand, mm: mitAbstand ? Math.round(inkl / mitAbstand) : null } }

  // ---------- Wurftempo ----------
  // Die Seiten melden nur zwei Dinge: das Brett ist frei (tempoFrei, wenn die Erkennung nach dem Ziehen 0 Darts meldet) und ein Kamera-Dart
  // wurde übernommen (tempoWurf). Getippte, Bot- und Online-Gegner-Würfe laufen nie hier durch und unterbrechen die Kette.
  // Dart 1 = Zeit seit „Brett frei“, Dart 2/3 = Abstand zum Dart davor. Der Stempel hängt am Wurf: w.tempo = { pos, ms, n, m }.
  const TEMPO_MAX_MS = 60000, TEMPO_MIN_MS = 200, TEMPO_MIN_WUERFE = 6;
  const tempoZ = { ab: null, letzt: null };
  const jetztMs = t => t == null ? Date.now() : t;
  // letzter echter Wurf vor Index bis (Füllwürfe mit leer:1 zählen nicht, sie entstehen erst beim Aufnahmeende)
  function echterWurf(liste, bis) { for (let i = Math.min(bis, liste.length) - 1; i >= 0; i--) if (liste[i] && !liste[i].leer) return liste[i]; return null }
  function tempoFrei(liste, jetzt) { tempoZ.ab = { t: jetztMs(jetzt), w: echterWurf(liste || [], Infinity) }; tempoZ.letzt = null }
  // liste: Würfe der Seite, vorher: Länge vor dem dart()-Aufruf. Hat die Seite den Dart nicht übernommen, passiert nichts.
  function tempoWurf(liste, vorher, jetzt) {
    if (!liste || liste.length <= vorher || !liste[vorher] || liste[vorher].leer) return null;
    const t = jetztMs(jetzt), w = liste[vorher], davor = echterWurf(liste, vorher), l = tempoZ.letzt, a = tempoZ.ab; let pos = null, ms = null;
    if (l && davor && l.w === davor) { if (l.pos != null && l.pos < 3) { pos = l.pos + 1; ms = t - l.t } }
    else if (a && davor && a.w === davor) { pos = 1; ms = t - a.t }
    tempoZ.ab = null; tempoZ.letzt = { w, t, pos };
    if (pos == null) return null;
    w.tempo = { pos, ms: Math.round(ms), n: w.n, m: w.m }; return w.tempo }
  // Auswertung: nur Würfe mit Stempel, 0,2 bis 60 s, nicht nachträglich korrigiert. Aufnahme = lückenlose Kette Dart 1, 2, 3 eines Spielers.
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

  // Statistikseite am Spielende: Kachel „NEBEN DEM DOPPEL“ ins Raster der Kennzahlen und Block „WURFTEMPO“ darunter
  // (auch nach Tab-Wechsel). liefer(wer) gibt die Würfe des Spielers ('' = alle) mit Feldern n, m, x, y, wer, tempo und ggf. ziel.
  // opt.doppel = false: Seite ohne Doppel-Ziel, nur Wurftempo.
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

  // ---------- Spiel aufs Konto melden ----------
  // o: { spiel, modus, einstellungen, start, schluessel, runde, key(p), wuerfe, wer, aufnahmen ('ia' | Array | Funktion(ab)),
  //      punkte, doppel, ergebnis(p, i, ws), gesamt, ohneWuerfe }
  // Wird statistikZeigen mehrfach aufgerufen, gehen nur neue Würfe als Fortsetzung raus.
  const WERT = w => w.n === 25 ? (w.m === 2 ? 50 : 25) : (+w.n || 0) * (+w.m || 0);
  const zahl = (v, lo, hi) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null };
  const doppelChance = r => r === 50 || (r >= 2 && r <= 40 && r % 2 === 0);
  function sauber(e) { const o = {}; Object.entries(e || {}).slice(0, 60).forEach(([k, v]) => {
      if (typeof v === 'boolean') o[k] = v; else if (typeof v === 'number' && Number.isFinite(v)) o[k] = Math.round(v * 1000) / 1000; else if (typeof v === 'string') o[k] = v.slice(0, 60) }); return o }
  // Zähler der schon gemeldeten Würfe je Spiel in sessionStorage. Spielseiten sichern ihn mit ihrer Session, damit nach einem Neustart des Browsers nichts doppelt gemeldet wird.
  const gemeldetSchluessel = (spiel, schluessel) => 'tjkonto.gesendet.' + spiel + '.' + (schluessel || 0);
  const gemeldet = (spiel, schluessel) => { try { const v = sessionStorage.getItem(gemeldetSchluessel(spiel, schluessel)); return v == null ? null : +v || 0 } catch (e) { return null } };
  const gemeldetSetzen = (spiel, schluessel, n) => { try { sessionStorage.setItem(gemeldetSchluessel(spiel, schluessel), String(Math.max(0, +n || 0))) } catch (e) {} };
  function melde(o) {
    try {
      if (!o || !o.spiel) return null;
      const runde = (o.runde || []).slice(0, 8); if (!runde.length) return null;
      const key = o.key || (p => p.name), wer = o.wer || 'wer', idx = new Map(runde.map((p, i) => [key(p), i]));
      const schl = gemeldetSchluessel(o.spiel, o.schluessel); let ab = 0, schon = false; try { const v = sessionStorage.getItem(schl); schon = v != null; ab = +v || 0 } catch (e) {}
      const alle = o.wuerfe || [], neu = alle.slice(ab);
      if (!neu.length && (schon || !o.ohneWuerfe)) return null;
      const wuerfe = [], quelle = []; neu.forEach(w => { const i = idx.get(w[wer]); if (i == null) return; let n = +w.n || 0, m = +w.m || 0;
        if (!(n === 0 || n === 25 || (n >= 1 && n <= 20))) return; if (n === 0) m = 0; if (n === 25 && m > 2) m = 2; if (n > 0 && !m) m = 1;
        const x = zahl(w.x, -250, 250), y = zahl(w.y, -250, 250);
        const d = { nr: wuerfe.length, spieler: i, x: x == null || y == null ? null : Math.round(x * 10) / 10, y: x == null || y == null ? null : Math.round(y * 10) / 10, n, m };
        if (w.rest != null && Number.isFinite(+w.rest)) d.rest = +w.rest; if (w.check) d.check = true; if (+w.t > 1577836800000) d.zeit = +w.t;
        if (o.ziel) { let z = null; try { z = o.ziel(w) } catch (e) {} if (z && z.n && z.m) { d.ziel = { n: z.n, m: z.m }; const a = d.n === z.n && d.m === z.m ? 0 : abstandMm(d.x, d.y, z); if (a != null) d.abstand_mm = Math.round(Math.min(500, a) * 10) / 10 } }
        wuerfe.push(d); quelle.push(w) });
      while (wuerfe.length > 6000) { wuerfe.shift(); quelle.shift() } wuerfe.forEach((d, k) => d.nr = k);
      // Aufnahmen: aus Würfen ableiten (ia = Dart-Nummer in der Aufnahme) oder vom Spiel geliefert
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
      // Kein Spieler einem Konto zugeordnet und genau ein Mensch mit dem eigenen Namen: der angemeldete Benutzer (spielt ein Gast allein, bleibt er ohne Konto)
      const d = datensatz({ ...(o.id ? { id: String(o.id) } : {}), spiel: o.spiel, modus: String(o.modus || '').slice(0, 60), start: o.start, ende: Date.now(), spieler, wuerfe, aufnahmen, ergebnis: sauber(o.gesamt || {}) });
      if (!d.spieler.some(s => s.konto)) { const ich = ichZwischen(), m = d.spieler.filter(s => !s.bot); if (ich && ich.konto && m.length === 1 && istEigen(m[0].name)) m[0].konto = ich.konto }
      if (o.einstellungen) { const e = {}; Object.entries(o.einstellungen).forEach(([k, v]) => { if (!GERAET.includes(k) && v !== null && typeof v !== 'object' && typeof v !== 'function') e[k] = v }); d.einstellungen = e }
      try { sessionStorage.setItem(schl, String(alle.length)) } catch (e) {}
      return spielSenden(d) } catch (e) { return null } }

  // ---------- Lesen für die Profilseite ----------
  const spiele = p => anfrage('GET', 'spiele' + qs(p));
  const spielDetail = id => anfrage('GET', 'spiele/' + encodeURIComponent(id));
  const teilnahmeEntfernen = id => anfrage('DELETE', 'spiele/' + encodeURIComponent(id) + '/teilnahme', {});   // Body {} ist Pflicht: CSRF verlangt application/json
  const statistik = p => anfrage('GET', 'statistik' + qs(p));
  const wuerfe = p => anfrage('GET', 'wuerfe' + qs(p));
  let kontenCache = null;
  const konten = neu => { if (!kontenCache || neu) kontenCache = anfrage('GET', 'konten').then(j => j && j.konten || []).catch(e => { kontenCache = null; throw e }); return kontenCache };

  // ---------- Mitspieler mit Konto (QR) ----------
  // Gastgeber: code() erzeugt einen Code (3 Minuten), status() fragt ab, ob ihn jemand angenommen hat. Gast: annehmen(code) nach dem Scan.
  // Kennt der Server einen Gast, wird die Kontenliste neu geladen und gemerkt, damit senden() das Gastkonto nicht als unbekannt auf null setzt.
  // Schlägt das Laden fehl, steht kontenFehler: true in der Antwort (der Dialog warnt), die Annahme selbst bleibt gültig.
  // Gäste dieses Geräts samt Ende ihrer Freigabe (ms). Fällt ein Gast nach Ablauf aus /api/konten, behält ein laufendes Spiel sein Konto
  // noch GAST_KULANZ lang (gleicher Wert wie api/gast.py); ob das Spiel dann zählt, entscheidet der Server.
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

  // Profilname für einen angenommenen Mitspieler: Anzeigename, bei Kollision mit einem vorhandenen Profil „Name (konto)“, dann mit Zähler.
  // Das Profil wird dem Konto fest zugeordnet (nicht über den Anzeigenamen geraten). Gibt den Profilnamen zurück.
  function gastProfil(anzeige, konto, vorhanden) {
    const belegt = new Set((vorhanden || []).map(norm)), kn = String(konto || '').trim(), basis = (String(anzeige || '').trim() || kn).slice(0, MAX_NAME);
    if (!basis) return basis;
    const kuerzen = (b, zusatz) => b.slice(0, Math.max(1, MAX_NAME - zusatz.length)).trimEnd() + zusatz;
    let name = basis;
    if (belegt.has(norm(name)) && kn) name = kuerzen(basis, ' (' + kn + ')');
    for (let i = 2; belegt.has(norm(name)); i++) name = kuerzen(basis, ' (' + i + ')');
    if (kn) zuordnen(name, kn);
    return name }

  // Aufnahmen in nicht kumulativen Bändern: 90–129, 130–169, 170–180 (Bust zählt nicht)
  const BAENDER = [['90+', 90, 129], ['130+', 130, 169], ['170+', 170, 180]];
  function baender(aufnahmen) { const z = BAENDER.map(([l]) => [l, 0]);
    (aufnahmen || []).forEach(a => { if (a.bust) return; const s = +a.summe; BAENDER.forEach(([, lo, hi], i) => { if (s >= lo && s <= hi) z[i][1]++ }) }); return z }

  // Beim Laden und wenn das Netz zurück ist: Warteschlange leeren
  if (AKTIV) {
    const los = () => { ich().then(j => { if (j) konten().then(kontenMerken).catch(() => {}) }); setTimeout(senden, 1500) };
    if (document.readyState === 'complete') los(); else window.addEventListener('load', los);
    window.addEventListener('online', () => senden());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') senden() });
  }

  window.Konto = { aktiv: AKTIV, ich, ichZwischen, konten, anmelden, abmelden, passwortAendern, einladungAnnehmen, einladungPruefen, captchaLoesen, captchaNeu, captchaVorbereiten, registrieren, registrierungBestaetigen, passwortVergessen, passwortNeu, koppelcode, koppeln, geraete, geraetAbmelden, sicheresZiel, loginLink, verwaltung, gast, gastProfil, bandZeigen, zuordnung, zuordnen, kontoFuer, startName, istEigen, startSpieler,
    einstellungenLaden, einstellungenSpeichern, profil, profilSpeichern,
    meinProfil, meinProfilSpeichern, kontoProfil, abzeichen, bildHochladen, bildLoeschen, bildZuschneiden, freunde, avatar, initialen,
    spielSenden, spielEnde, datensatz, spracheSpeichern: code => sprachePut(code, true), senden, offen, melde, gemeldet, gemeldetSetzen, einstellungenAnbinden, abstandMm, doppelZiel, doppelBilanz, statDoppelAbstand, statKacheln, tempoFrei, tempoWurf, tempoBilanz,
    spiele, spielDetail, teilnahmeEntfernen, statistik, wuerfe, BAENDER, baender,
    get status() { return status }, beiStatus(f) { hoerer.add(f); return () => hoerer.delete(f) }, uuid, _anfrage: anfrage };
})();

// Kopfmenü auf dem Handy: ab drei Einträgen klappen die Kopf-Knöpfe in ein Menü (Knopf nur ≤ 640 px sichtbar, Stil in konto.css)
(() => {
  const start = () => {
    if (typeof document.querySelector !== 'function') return;   // Testumgebung ohne DOM
    const nav = document.querySelector('.kopfleiste .kopf-rechts');
    if (!nav || nav.children.length < 3) return;
    nav.id = nav.id || 'kopfNav';
    nav.classList.add('menue');
    // Einträge erscheinen erst, wenn der Konto-Abruf Name und Rechte gesetzt hat: kein Springen der Kopfleiste (OB-55)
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

// Installierte Web-App (iOS meldet sie über navigator.standalone): Klasse für den Abstand unter der Statusleiste (konto.css, OB-62)
(() => {
  if (typeof document.querySelector !== 'function') return;   // Testumgebung ohne DOM
  const standalone = navigator.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode:standalone)').matches);
  if (standalone) document.documentElement.classList.add('web-app');
})();
