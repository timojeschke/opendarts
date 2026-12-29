// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: caller with voice packs. No pack is part of this repository. A server can offer packs under assets/stimmen/<id>/ together with
   pakete.json, and users can load their own voices. If pakete.json is missing (local, tests), the caller stays silent and the selection shows only AUS.
   Integration: <script src="assets/caller.js"></script>; announcement: window.CALLER&&CALLER.sage(text,lautstaerke);
   Leg announcement as on TV: CALLER.sage(CALLER.legText(3,false),pegel) says "Game shot, and the third leg" (file gameshot_l3_n, otherwise "Game shot"
   and "Third leg" one after the other, otherwise only "Game shot"), CALLER.legText(n,true) "Game shot, and the match". Bull-off: "Bull off", "<Name> to throw first".
   "No score": clip noscore, otherwise the browser's speech synthesis (English packs), otherwise the pack's "0".
   Selection: CALLER.einbauen() puts a section CALLER-STIMME after LAUTSTÄRKE into #einst, CALLER.einbauen(element) puts the
   selection into an element of its own (profile). The choice applies to all pages; without a choice the default pack speaks, AUS can be selected.
   The selection is a list (assets/caller-wahl.js): MITGELIEFERT (server packs) and EIGENE · NUR AUF DIESEM GERÄT, per row selection, preview ("180"), licence.
   Own callers (ZIP, folder or files) are checked by assets/caller-eigen.js (allowlist, file header, decode attempt, limits; ZIP reader assets/caller-zip.js),
   stored in IndexedDB and played via Web Audio; nothing goes to the server. einbauen() loads the three files on demand (MODULE). */
(() => {
  'use strict';
  // On pages without sprache.js (game pages) everything stays German: fallback without a dictionary
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const PFAD = 'assets/stimmen/', SCHLUESSEL = 'tjdarts.stimme', ID = /^[A-Za-z0-9-]{3,60}$/, STANDARD = 'en-GB-Brian-Male'; // id of the default pack; it should have all clips incl. "you require"
  const ORDNUNG = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth'];
  const SPRACHEN = { de: Sprache.t('DEUTSCH'), en: Sprache.t('ENGLISCH'), nl: Sprache.t('NIEDERLÄNDISCH'), fr: Sprache.t('FRANZÖSISCH'), es: Sprache.t('SPANISCH'), it: Sprache.t('ITALIENISCH'), ru: Sprache.t('RUSSISCH') };
  const LAENDER = { DE: '', AT: ' (' + Sprache.t('ÖSTERREICH') + ')', GB: ' (UK)', US: ' (USA)' };
  const ANSAGE_MAX_MS = 6000, ANSAGE_PUFFER_MS = 1000, HINTERGRUND_START_MS = 3500, HINTERGRUND_TAKT_MS = 45, TTS_START_MS = 1500, EIGEN_MAX_MS = 12000, VORLADEN_VARIANTEN = 1; // own announcements are at most 10 s long (GRENZEN.sekunden); preload only one variant per end announcement, otherwise every page loads dozens of mp3 (mobile data volume)
  let pakete = null, ladung = null, eigene = [], eigeneFertig = false;

  const lies = () => { try { return localStorage.getItem(SCHLUESSEL) ?? STANDARD } catch (e) { return STANDARD } }; // '' = deliberately OFF
  const merke = (id) => { try { localStorage.setItem(SCHLUESSEL, id) } catch (e) { /* private window: the choice holds only until reload */ } };
  let gewaehlt = lies();

  function liste() {
    if (!ladung) ladung = fetch(PFAD + 'pakete.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : []))
      .then((j) => { pakete = Array.isArray(j) ? j.filter((p) => p && ID.test(p.id)) : []; ersetzeEntfernte(); return pakete })
      .catch(() => { pakete = []; return pakete });
    return ladung;
  }
  // The chosen server voice no longer exists → default voice instead of silence
  function ersetzeEntfernte() {
    if (!gewaehlt || gewaehlt.startsWith('eigen-') || pakete.some((p) => p.id === gewaehlt) || !pakete.some((p) => p.id === STANDARD)) return;
    gewaehlt = STANDARD; merke(gewaehlt);
  }
  const paket = () => (pakete || []).find((p) => p.id === gewaehlt) || eigene.find((p) => p.id === gewaehlt && !p.kaputt) || null;

  // Text the page passes to sage(): "Game shot, and the 3rd leg!" after a leg, "Game shot and the match!" at the end
  function legText(n, match) {
    const z = Math.floor(+n);
    if (match) return 'Game shot and the match!';
    if (!(z >= 1)) return 'Game shot!';
    const ende = z % 100 > 10 && z % 100 < 14 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[z % 10] || 'th';
    return 'Game shot, and the ' + z + ende + ' leg!';
  }
  // "and the 3rd leg" / "and the third leg" → leg number, otherwise 0
  function legNummer(t) {
    const m = t.match(/\band the (?:(\d{1,3})(?:st|nd|rd|th)|([a-z]+)) leg\b/i);
    return m ? (m[1] ? +m[1] : ORDNUNG.indexOf(m[2].toLowerCase()) + 1) : 0;
  }
  // Map the pages' announcement text (English, as previously passed to sage()) onto pack keys; [] = silent
  function schluessel(text) {
    const t = String(text).trim(); let m;
    if (/^no score/i.test(t)) return ['noscore']; // sage() picks clip, speech synthesis or "0" (see keineAnsage)
    if (/^one hundred and eighty/i.test(t)) return ['180'];
    if ((m = t.match(/^(\d{1,3})!?$/)) && +m[1] <= 180) return [String(+m[1])];
    if ((m = t.match(/you require (\d{1,3})/i)) && +m[1] <= 180) return ['you_require', String(+m[1])];
    if (/^bust/i.test(t)) return ['busted'];
    if (/^game shot\b.*(\band the match\b|\bwins!?$)/i.test(t)) return ['matchshot'];
    if ((m = /^game shot/i.test(t) && legNummer(t))) return ['gameshot', 'leg_' + m]; // sage() takes gameshot_l<n>_n if it exists
    if (/^game shot/i.test(t)) return ['gameshot'];
    if (/^game on/i.test(t)) return ['gameon'];
    if (/^bull off/i.test(t)) return ['bulling_start'];
    if (/to throw first!?$/i.test(t)) return ['first_to_throw'];
    return [];
  }
  // "No score": not every pack has the clip, and the number "0" is spoken as "Zero".
  // Order: own noscore clip → browser speech synthesis (English packs) → "0" as the last fallback (e.g. German voice: "Null")
  const TTS_NOSCORE = 'tts:No score';
  // iOS and other browsers load voices late or not at all: without an English voice prefer "0" over a foreign voice saying "No score"
  const kannTts = () => {
    const S = window.speechSynthesis;
    if (!(S && window.SpeechSynthesisUtterance && S.getVoices)) return false;
    try { return S.getVoices().some((v) => /^en/i.test(v.lang)) } catch (e) { return false }
  };
  // Chrome loads the voice list only after the first getVoices() call; trigger it early so it is there at the first "No score"
  window.speechSynthesis?.getVoices?.();
  function noScore(p, keys) {
    if (keys.length !== 1 || keys[0] !== 'noscore') return keys;
    if (p.varianten && p.varianten.noscore) return keys;
    return /^en-/.test(p.id) && !p.eigen && kannTts() ? [TTS_NOSCORE] : ['0'];
  }
  function datei(p, key) {
    if (key === TTS_NOSCORE) return { tts: 'No score', rueck: dateiNr(p, '0', 0) };
    if (p.eigen) { const v = p.ansagen[key]; return v && v.length ? { eigen: p.id, key, idx: v[Math.floor(Math.random() * v.length)] } : null } // missing number: skip
    const n = (p.varianten && p.varianten[key]) || 1;
    return dateiNr(p, key, Math.floor(Math.random() * n));
  }
  const dateiNr = (p, key, i) => PFAD + p.id + '/' + encodeURIComponent(i ? key + '+' + i : key) + '.mp3';

  // Game shot with leg: one file per leg, otherwise "Game shot" and "nth leg", otherwise only "Game shot" (never silence)
  function legKeys(p, keys) {
    if (keys.length !== 2 || keys[0] !== 'gameshot' || !/^leg_\d+$/.test(keys[1])) return keys;
    const v = p.varianten || {}, eine = 'gameshot_l' + keys[1].slice(4) + '_n';  // Packs have legs up to 15
    return v[eine] ? [eine] : v[keys[1]] ? keys : keys.slice(0, 1);
  }

  // Without matchshot (community packs): the match end is spoken as "Game shot" instead of not at all
  function matchRueckfall(p, keys) {
    return keys.length === 1 && keys[0] === 'matchshot' && !(p.varianten && p.varianten.matchshot) ? ['gameshot'] : keys;
  }
  // Leg and match ends must never wait behind score announcements: they cut off everything
  const VORRANG = /^(gameshot|matchshot)/;
  // Preload the end announcements so they come without load time at the check; keep references, otherwise the browser discards them
  let vorgeladen = [];
  // Then fetch all clips of the voice into the HTTP cache in the background, staggered and only after the game start (no storage of its own):
  // announcements first, then the numbers 0–180. A new choice aborts the old run.
  // A pack holds several hundred files and about 4 MB. Therefore never on a mobile network,
  // with data saver or a slow connection, and only once per voice per session (sessionStorage).
  const LANGSAM = /^(slow-2g|2g|3g)$/;
  const sparsam = (n) => { const c = n && n.connection; return !!c && (c.saveData === true || c.type === 'cellular' || LANGSAM.test(c.effectiveType || '')) };
  const schonGeladen = (k) => { try { return sessionStorage.getItem(k) === '1' } catch (e) { return false } };
  const merkeGeladen = (k, ja) => { try { if (ja) sessionStorage.setItem(k, '1'); else sessionStorage.removeItem(k) } catch (e) { /* without storage: cache is enough */ } };
  let hintergrundNr = 0;
  function hintergrund() {
    const nr = ++hintergrundNr, p = paket(), n = window.navigator;
    if (!p || p.eigen || sparsam(n)) return;
    const merk = 'tjdarts.vorgeladen.' + p.id;
    if (schonGeladen(merk)) return;
    merkeGeladen(merk, true);
    const urls = [];
    for (const [key, v] of Object.entries(p.varianten || {})) if (!/^set_/.test(key)) for (let i = 0; i < (+v || 1); i++) urls.push(dateiNr(p, key, i));
    for (let z = 0; z <= 180; z++) urls.push(dateiNr(p, String(z), 0));
    let i = 0;
    const schritt = () => {
      if (nr !== hintergrundNr) { merkeGeladen(merk, false); return } // aborted: the voice counts as not loaded
      if (i >= urls.length) return;
      fetch(urls[i++]).then((r) => r.arrayBuffer()).catch(() => { /* Preloading is only an acceleration */ });
      setTimeout(schritt, HINTERGRUND_TAKT_MS);
    };
    setTimeout(schritt, HINTERGRUND_START_MS);
  }
  function vorladen() {
    hintergrund();
    const p = paket(); vorgeladen = [];
    if (!p || p.eigen) return;
    for (const [key, n] of Object.entries(p.varianten || {})) {
      if (key !== 'matchshot' && key !== 'gameshot' && !/^gameshot_l\d+_n$/.test(key)) continue;
      for (let i = 0; i < Math.min(+n || 1, VORLADEN_VARIANTEN); i++) { const a = new Audio(dateiNr(p, key, i)); a.preload = 'auto'; vorgeladen.push(a) }
    }
  }

  // Queue of URLs (server packs, via Audio) and { eigen, key, idx } (own voices, via Web Audio)
  // Entries: { q: URL or { eigen, key, idx }, vorrang, halt }
  const schlange = []; let aktiv = null, laut = 1, lauf = 0, gruppenNr = 0;
  const MAX_WARTENDE = 2; // at most this many announcements (groups) wait behind the running one; older ones drop out entirely
  // Load the next clip while the current one is still playing: no loading pause between "you require" and the number
  function vorladeNaechsten() {
    const n = schlange[0];
    if (n && typeof n.q === 'string' && !n.a) { n.a = new Audio(n.q); n.a.preload = 'auto' }
  }
  // Discarded entries with Audio must not keep loading
  function verwirf(liste) {
    for (const e of liste) if (e.a) { const a = e.a; e.a = null; a.onended = a.onerror = a.onloadedmetadata = null; try { a.removeAttribute('src'); a.load() } catch (x) { /* dummy or already empty */ } }
  }
  function weiter() {
    lauf++; // late callbacks of an aborted or expired announcement therefore no longer count
    const x = schlange.shift();
    if (!x) { aktiv = null; return }
    aktiv = x; vorladeNaechsten();
    const nr = lauf; let uhr = null;
    const ende = () => { clearTimeout(uhr); if (nr === lauf) weiter() };
    // Watchdog: if onended and onerror never fire (loading hang, blocked audio context), it carries on anyway
    const frist = (ms, ab) => { clearTimeout(uhr); uhr = setTimeout(() => { x.halt(); if (ab) ab(); ende() }, ms) };
    if (x.q.tts) {
      const u = new window.SpeechSynthesisUtterance(x.q.tts), S = window.speechSynthesis;
      u.lang = 'en-GB'; u.volume = laut;
      const v = (S.getVoices ? S.getVoices() : []).find((s) => /^en-GB/i.test(s.lang)); if (v) u.voice = v;
      x.halt = () => { clearTimeout(uhr); u.onend = u.onerror = null; try { S.cancel() } catch (e) { /* nothing to stop */ } };
      u.onend = u.onerror = ende;
      // iOS silently drops speak() without a user gesture: if no onstart comes, abort and use the clip "0" for this announcement
      u.onstart = () => frist(ANSAGE_MAX_MS);
      frist(TTS_START_MS, () => { if (x.q.rueck) schlange.unshift({ q: x.q.rueck, vorrang: false, halt: null, g: x.g, a: null }) });
      try { S.speak(u) } catch (e) { ende() }
      return;
    }
    if (typeof x.q === 'object') {
      x.halt = () => { clearTimeout(uhr); if (window.CALLER_EIGEN && window.CALLER_EIGEN.stoppe) window.CALLER_EIGEN.stoppe() };
      frist(EIGEN_MAX_MS);
      (window.CALLER_EIGEN ? window.CALLER_EIGEN.spiele(x.q.eigen, x.q.key, x.q.idx, laut) : Promise.resolve()).then(ende, ende);
      return;
    }
    const a = x.a || new Audio(x.q); a.volume = laut; a.preload = 'auto';
    x.halt = () => { clearTimeout(uhr); a.onended = a.onerror = a.onloadedmetadata = null; a.pause() };
    a.onended = a.onerror = ende;
    a.onloadedmetadata = () => { if (a.duration > 0 && a.duration < Infinity) frist(a.duration * 1000 + ANSAGE_PUFFER_MS) };
    frist(ANSAGE_MAX_MS);
    if (a.readyState >= 1 && a.duration > 0 && a.duration < Infinity) frist(a.duration * 1000 + ANSAGE_PUFFER_MS); // preloaded: duration is already known
    a.play().catch(ende);
  }
  function abbrechen() {
    verwirf(schlange); schlange.length = 0;
    if (!aktiv) return;
    aktiv.halt(); aktiv = null; lauf++;
  }
  // Do not talk behind when throwing fast: older waiting announcements drop out as a whole ("you require" + number never half).
  // The running group and leg/match end stay; the new announcement is always added.
  function kuerzen() {
    const warten = [...new Set(schlange.filter((e) => !e.vorrang && (!aktiv || e.g !== aktiv.g)).map((e) => e.g))];
    const weg = new Set(warten.slice(0, Math.max(0, warten.length - (MAX_WARTENDE - 1))));
    if (!weg.size) return;
    verwirf(schlange.filter((e) => weg.has(e.g)));
    schlange.splice(0, schlange.length, ...schlange.filter((e) => !weg.has(e.g)));
  }
  function einreihen(p, keys, lautstaerke, ersetzen, vorrang) {
    laut = Math.min(1, lautstaerke);
    if (vorrang) abbrechen();
    else if (ersetzen) { verwirf(schlange); schlange.length = 0 }
    else if (aktiv) kuerzen();
    const g = ++gruppenNr;
    schlange.push(...keys.map((k) => datei(p, k)).filter(Boolean).map((q) => ({ q, vorrang: !!vorrang, halt: null, g, a: null })));
    if (!aktiv) weiter(); else vorladeNaechsten();
  }
  function sage(text, lautstaerke) {
    if (eigeneLadung && !eigeneFertig) { eigeneLadung.then(() => sage(text, lautstaerke)); return }
    const p = paket(); let keys = schluessel(text);
    if (!p || !keys.length || !(lautstaerke > 0)) return;
    keys = noScore(p, matchRueckfall(p, legKeys(p, keys)));
    if (keys.some((k) => k !== TTS_NOSCORE && !/^\d+$/.test(k) && !(p.varianten && p.varianten[k]))) return; // Community packs without e.g. "you require": better silent than just the number
    einreihen(p, keys, lautstaerke, false, keys.some((k) => VORRANG.test(k)));
  }

  // Selection UI (list, upload, check result) and own voices: separate files, loaded only on demand
  const MODULE = ['caller-zip.js', 'caller-eigen.js', 'caller-wahl.js'];
  let modulLadung = null;
  function sprache(code) { const [s, l] = String(code).split('-'); return (SPRACHEN[s] || s.toUpperCase()) + (LAENDER[l] ?? ' (' + l + ')') }
  function laden(name) {
    return new Promise((ok, nein) => {
      const s = document.createElement('script'); s.src = 'assets/' + name; s.async = false; s.onload = ok; s.onerror = () => nein(new Error(name));
      document.head.appendChild(s);
    });
  }
  const bereit = () => (modulLadung ||= MODULE.reduce((v, n) => v.then(() => laden(n)), Promise.resolve()));
  let eigeneLadung = null;
  function eigeneLaden() {
    if (!eigeneLadung) eigeneLadung = bereit().then(() => window.CALLER_EIGEN.alle()).then((l) => { eigene = l.map(eigenPaket) }).catch(() => { eigene = [] }).then(() => { eigeneFertig = true });
    return eigeneLadung;
  }
  // Header data from IndexedDB as a pack like from pakete.json: varianten counts only non-numbers, ansagen lists all existing variants
  function eigenPaket(k) {
    const varianten = {};
    for (const [key, v] of Object.entries(k.ansagen)) if (!/^\d+$/.test(key)) varianten[key] = v.length;
    return { id: k.id, eigen: true, kaputt: !!k.kaputt, name: k.name, pflicht: k.pflicht, bytes: k.bytes, ansagen: k.ansagen, varianten };
  }
  // Preview plays "180"; if an own voice lacks it, the highest available number, otherwise any announcement
  function probeKey(p) {
    if (!p.eigen || p.ansagen['180']) return '180';
    const k = Object.keys(p.ansagen), zahl = k.filter((x) => /^\d+$/.test(x)).sort((a, b) => b - a);
    return zahl[0] || k[0] || '180';
  }
  const intern = {
    gewaehlt: () => gewaehlt, liste, eigeneLaden,
    eigene: () => eigene,
    sprache, ID,
    waehle(id) { gewaehlt = ID.test(id) ? id : ''; merke(gewaehlt); vorladen() },
    probe(p) { einreihen(p, [probeKey(p)], typeof pegel === 'function' && pegel() > 0 ? pegel() : 1, true) }, // pegel(): volume of the page (global const)
    aktualisieren: () => { eigeneLadung = null; eigeneFertig = false; return eigeneLaden() },
  };
  function einbauen(ziel) {
    const vor = ziel ? null : document.querySelector('#einst .abschnitt');
    if ((!ziel && !vor) || document.getElementById('callerWahl')) return;
    const box = document.createElement('div'); box.id = 'callerWahl'; box.className = 'caller-wahl' + (ziel ? '' : ' abschnitt');
    if (!ziel) { const lbl = document.createElement('div'); lbl.className = 'lbl'; lbl.textContent = Sprache.t('CALLER-STIMME'); box.append(lbl) }
    if (ziel) ziel.append(box); else vor.after(box);
    bereit().then(() => window.CALLER_WAHL.bauen(box, intern)).catch(() => { const k = document.createElement('small'); k.textContent = Sprache.t('Die Stimmenauswahl konnte nicht geladen werden.'); box.append(k) });
  }

  liste().then(vorladen);
  if (gewaehlt.startsWith('eigen-')) eigeneLaden(); // own voice chosen: fetch the data before the first announcement comes
  window.CALLER = { sage, einbauen, liste, schluessel, legText, waehle: intern.waehle, konstanten: { ANSAGE_MAX_MS, ANSAGE_PUFFER_MS, HINTERGRUND_START_MS, HINTERGRUND_TAKT_MS, TTS_START_MS } };
})();
