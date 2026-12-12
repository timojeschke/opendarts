// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: eigene Caller-Stimmen, nur auf diesem Gerät. Nichts davon geht an den Server (kein fetch, kein XHR mit diesen Daten).
   Ablauf: Auswahl (ZIP, Ordner oder mehrere Dateien) → Zuordnung nur über die Allowlist der Dateinamen → Größe, Dateikopf, Dekodierversuch, Dauer → IndexedDB.
   Abspielen per Web Audio (decodeAudioData auf dem ArrayBuffer aus IndexedDB): kein Blob, keine Änderung der CSP.
   Schnittstelle window.CALLER_EIGEN: pruefe, kopf, dauerSchaetzen, zuordnen, name, alle, speichern, loeschen, spiele, stoppe, GRENZEN, PFLICHT, OPTIONAL.
   Die Prüfung nimmt Einträge { name, groesse, lesen() } (File und ZIP-Eintrag sehen gleich aus), damit sie ohne Browser testbar ist. */
(() => {
  'use strict';
  // Auf Seiten ohne sprache.js (Spielseiten) bleibt alles deutsch: Rückfall ohne Wörterbuch
  const Sprache = (typeof window === 'object' && window.Sprache) || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const MB = 1024 * 1024;
  const GRENZEN = { datei: 2 * MB, caller: 60 * MB, eintraege: 400, sekunden: 10, name: 40, anzahl: 10 };
  const ZAHLEN = Array.from({ length: 181 }, (_, i) => String(i));
  const LEGS = Array.from({ length: 15 }, (_, i) => i + 1);
  const PFLICHT = [...ZAHLEN, 'gameon', 'gameshot', 'matchshot', 'busted', 'you_require'];                                // 186
  const OPTIONAL = ['bulling_start', 'first_to_throw', ...LEGS.map((n) => 'leg_' + n), ...LEGS.map((n) => 'gameshot_l' + n + '_n')]; // 32
  const ERLAUBT = new Set([...PFLICHT, ...OPTIONAL]);
  const ENDUNGEN = new Set(['mp3', 'wav', 'ogg']);
  const EGAL = /^(\.|thumbs\.db$|desktop\.ini$)/i, MACOS = /(^|[\\/])__macosx[\\/]/i;   // Systemmüll von macOS und Windows: still übergehen (nur Basisname, ein „..“ im Pfad ist kein Müll)
  const DB = 'tjdarts-caller', ID_FORM = /^eigen-[0-9a-f]{12}$/;

  const basis = (pfad) => String(pfad).split(/[\\/]/).pop();

  // Dateiname → { key, idx } | { ignoriert } | { grund }; der Pfad zählt nie, nur der Basisname
  function zuordnen(pfad) {
    const b = basis(pfad);
    if (!b || EGAL.test(b) || MACOS.test(String(pfad))) return { ignoriert: true };
    const punkt = b.lastIndexOf('.');
    if (punkt < 1 || !ENDUNGEN.has(b.slice(punkt + 1).toLowerCase())) return { grund: { code: 'endung' } };
    const m = /^(.+?)(?:\+([12]))?$/.exec(b.slice(0, punkt).toLowerCase());
    if (!ERLAUBT.has(m[1])) return { grund: { code: 'name' } };
    return { key: m[1], idx: m[2] ? +m[2] : 0 };
  }

  // Dateikopf: MP3 (ID3 oder Frame-Sync), WAV (RIFF…WAVE), OGG (OggS); sonst null
  function kopf(b) {
    const s = (o, t) => [...t].every((c, i) => b[o + i] === c.charCodeAt(0));
    if (b.length < 12) return null;
    if (s(0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && ((b[1] >> 3) & 3) !== 1 && ((b[1] >> 1) & 3) !== 0)) return 'mp3';
    if (s(0, 'RIFF') && s(8, 'WAVE')) return 'wav';
    if (s(0, 'OggS')) return 'ogg';
    return null;
  }

  // Name des Callers: Steuerzeichen raus, auf 40 Zeichen kürzen; nur als Text ausgeben (textContent)
  function name(roh, mitEndung) {
    const t = Array.from(String(roh ?? '').replace(mitEndung ? /$^/ : /\.zip$/i, '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, GRENZEN.name).join('').trim();
    return t || 'Eigener Caller';   // deutscher Schlüssel im Speicher, übersetzt erst die Anzeige (caller-wahl.js)
  }

  // ---- Dauer aus dem Dateikopf schätzen, bevor etwas dekodiert wird (niedrige Rate: 2 MB können Stunden sein). null = nicht schätzbar ----
  const txt = (b, o, t) => o >= 0 && o + t.length <= b.length && [...t].every((c, i) => b[o + i] === c.charCodeAt(0));
  const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const KBPS = { 3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
  const MP3_RATEN = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

  function dauerWav(b) {   // Byte-Rate aus dem fmt-Chunk, Länge aus dem data-Chunk (höchstens bis Dateiende)
    let o = 12, rate = 0;
    while (o + 8 <= b.length) {
      const n = le32(b, o + 4);
      if (txt(b, o, 'fmt ') && o + 20 <= b.length) rate = le32(b, o + 16);
      else if (txt(b, o, 'data')) return rate > 0 ? Math.min(n, b.length - o - 8) / rate : null;
      o += 8 + n + (n & 1);
    }
    return null;
  }
  function dauerOgg(b) {   // Granule-Position der letzten Seite durch Abtastrate aus dem Kopfpaket der ersten (Vorbis, Opus)
    let l = -1;
    for (let i = b.length - 27; i >= Math.max(0, b.length - 65307); i--) if (txt(b, i, 'OggS')) { l = i; break }
    const p = 27 + (b[26] || 0), lo = le32(b, l + 6), hi = le32(b, l + 10);
    if (l < 0 || (lo === 0xffffffff && hi === 0xffffffff)) return null;
    const rate = txt(b, p + 1, 'vorbis') && b[p] === 1 && p + 16 <= b.length ? le32(b, p + 12) : txt(b, p, 'OpusHead') ? 48000 : 0;
    return rate > 0 ? (hi * 4294967296 + lo) / rate : null;
  }
  function dauerMp3(b) {   // Xing/Info-Header (Bildzahl), sonst Bitrate des ersten Frames; nur Layer III
    let o = txt(b, 0, 'ID3') ? 10 + (((b[6] & 127) << 21) | ((b[7] & 127) << 14) | ((b[8] & 127) << 7) | (b[9] & 127)) : 0, f = -1;
    for (let i = o; i < Math.min(b.length - 4, o + 4096); i++) if (b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0 && ((b[i + 1] >> 1) & 3) === 1) { f = i; break }
    if (f < 0) return null;
    const v = (b[f + 1] >> 3) & 3, bi = b[f + 2] >> 4, si = (b[f + 2] >> 2) & 3;
    if (v === 1 || bi === 0 || bi === 15 || si === 3) return null;
    const rate = MP3_RATEN[v][si], kbps = KBPS[v === 3 ? 3 : 2][bi], mono = ((b[f + 3] >> 6) & 3) === 3, x = f + 4 + (v === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17));
    if ((txt(b, x, 'Xing') || txt(b, x, 'Info')) && (b[x + 7] & 1) && x + 12 <= b.length) return be32(b, x + 8) * (v === 3 ? 1152 : 576) / rate;
    return (b.length - f) * 8 / (kbps * 1000);
  }
  function dauerSchaetzen(b, typ) {
    try { const d = typ === 'wav' ? dauerWav(b) : typ === 'ogg' ? dauerOgg(b) : typ === 'mp3' ? dauerMp3(b) : null; return Number.isFinite(d) && d >= 0 ? d : null } catch (f) { return null }
  }

  async function dekodiere(bytes) {
    const K = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const kopie = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return (await new K(1, 1, 44100).decodeAudioData(kopie)).duration;
  }

  /* Prüft Einträge nacheinander. Ergebnis: { angenommen: Map('key+idx' → {key, idx, typ, daten}), fehlend, abgelehnt: [{name, grund}], pflicht, optional, bytes }.
     opt: dekodiere (Standard Web Audio), fortschritt(n, gesamt), abbruch() */
  async function pruefe(eintraege, opt = {}) {
    const dek = opt.dekodiere || dekodiere, angenommen = new Map(), abgelehnt = [];
    let bytes = 0, n = 0;
    if (eintraege.length > GRENZEN.eintraege) return { fehler: 'zu-viele', angenommen, fehlend: [], abgelehnt, pflicht: 0, optional: 0, bytes: 0 };
    for (const e of eintraege) {
      if (opt.abbruch && opt.abbruch()) return { abgebrochen: true, angenommen, fehlend: [], abgelehnt, pflicht: 0, optional: 0, bytes: 0 };
      if (opt.fortschritt) opt.fortschritt(n, eintraege.length);
      n++;
      const z = zuordnen(e.name), anzeige = basis(e.name).slice(0, 60);
      if (z.ignoriert) continue;
      const ab = (grund) => abgelehnt.push({ name: anzeige, grund });
      if (z.grund) { ab(z.grund); continue }
      const schluessel = z.key + '+' + z.idx;
      if (angenommen.has(schluessel)) { ab({ code: 'doppelt' }); continue }
      if (e.groesse > GRENZEN.datei) { ab({ code: 'zu-gross' }); continue }
      let daten;
      try { daten = await e.lesen(); if (!(daten instanceof Uint8Array)) daten = new Uint8Array(daten) } catch (f) { ab({ code: (f && f.code) || 'kaputt' }); continue }
      if (daten.length > GRENZEN.datei) { ab({ code: 'zu-gross' }); continue }
      const typ = kopf(daten);
      if (!typ) { ab({ code: 'kopf' }); continue }
      const grob = dauerSchaetzen(daten, typ);
      if (grob > GRENZEN.sekunden) { ab({ code: 'lang', sek: Math.ceil(grob) }); continue }   // vor dem Dekodieren
      if (bytes + daten.length > GRENZEN.caller) { ab({ code: 'summe' }); continue }
      let dauer;
      try { dauer = await dek(daten) } catch (f) { ab({ code: 'dekodieren' }); continue }
      if (!(dauer > 0)) { ab({ code: 'dekodieren' }); continue }
      if (dauer > GRENZEN.sekunden) { ab({ code: 'lang', sek: Math.ceil(dauer) }); continue }
      bytes += daten.length;
      angenommen.set(schluessel, { key: z.key, idx: z.idx, typ, daten });
    }
    if (opt.fortschritt) opt.fortschritt(eintraege.length, eintraege.length);
    const hat = (k) => angenommen.has(k + '+0');
    return { angenommen, fehlend: PFLICHT.filter((k) => !hat(k)), abgelehnt, pflicht: PFLICHT.filter(hat).length, optional: OPTIONAL.filter(hat).length, bytes };
  }

  // ---- IndexedDB: Store caller (Kopfdaten), Store ansagen (Schlüssel '<id>/<key>+<idx>' → { typ, daten: ArrayBuffer }) ----
  let db = null;
  function oeffnen() {
    if (!db) db = new Promise((ok, nein) => {
      if (typeof indexedDB === 'undefined') return nein(new Error('kein-speicher'));
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('caller', { keyPath: 'id' }); r.result.createObjectStore('ansagen') };
      r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); db = null }; d.onclose = () => { db = null }; ok(d) };
      r.onerror = () => nein(r.error || new Error('kein-speicher'));
    }).catch((f) => { db = null; throw f });
    return db;
  }
  const anfrage = (r) => new Promise((ok, nein) => { r.onsuccess = () => ok(r.result); r.onerror = () => nein(r.error) });
  // Ein Anfragefehler bricht die Transaktion ab (onabort kommt danach mit tx.error, z. B. QuotaExceededError); nur onabort lehnt ab
  const abschluss = (tx) => { const p = new Promise((ok, nein) => { tx.oncomplete = ok; tx.onabort = () => nein(tx.error || new Error('abgebrochen')) }); p.catch(() => {}); return p };
  const fehler = (code) => Object.assign(new Error(code), { code });

  // Ein Datensatz aus IndexedDB gilt erst nach Prüfung; sonst null. Der Name läuft erneut durch name().
  const ganz = (n, max) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
  function kopfPruefen(k) {
    if (!k || typeof k !== 'object' || typeof k.id !== 'string' || !ID_FORM.test(k.id) || !k.ansagen || typeof k.ansagen !== 'object' || Array.isArray(k.ansagen)) return null;
    const ansagen = {};
    for (const [key, v] of Object.entries(k.ansagen)) {
      if (!ERLAUBT.has(key) || !Array.isArray(v) || v.length > 3 || !v.every((i) => i === 0 || i === 1 || i === 2)) return null;
      ansagen[key] = v.slice();
    }
    if (!ganz(k.pflicht, PFLICHT.length) || !ganz(k.optional, OPTIONAL.length) || !Number.isFinite(k.bytes) || k.bytes < 0 || !Number.isFinite(k.angelegt)) return null;
    return { id: k.id, name: name(k.name, true), angelegt: k.angelegt, pflicht: k.pflicht, optional: k.optional, bytes: k.bytes, ansagen };
  }
  // Alle Caller. Ein kaputter Datensatz mit Textschlüssel kommt als { kaputt: true } zurück (nur löschbar), die anderen bleiben unberührt.
  async function alle() {
    const d = await oeffnen(), roh = await anfrage(d.transaction('caller').objectStore('caller').getAll()), aus = [];
    for (const k of roh) {
      const g = kopfPruefen(k);
      if (g) aus.push(g);
      else if (k && typeof k.id === 'string') aus.push({ id: k.id.slice(0, 80), name: 'Beschädigter Caller', angelegt: Number.isFinite(k.angelegt) ? k.angelegt : 0, pflicht: 0, optional: 0, bytes: 0, ansagen: {}, kaputt: true });
    }
    return aus.sort((a, b) => a.angelegt - b.angelegt);
  }
  function neueId() {
    const z = new Uint8Array(6); crypto.getRandomValues(z);
    return 'eigen-' + Array.from(z, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  const puffer0 = (u) => (u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? u.buffer : u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength));
  // Vor dem Schreiben: Platz laut Browser, falls er es sagt
  async function platzPruefen(bytes) {
    const s = typeof navigator === 'object' && navigator.storage;
    if (!s || typeof s.estimate !== 'function') return;
    let e = null;
    try { e = await s.estimate() } catch (f) { return }
    if (e && Number.isFinite(e.quota) && Number.isFinite(e.usage) && e.quota - e.usage < bytes) throw new DOMException('Speicher voll', 'QuotaExceededError');
  }
  // Alles oder nichts in einer Transaktion; QuotaExceededError kommt als Fehler an
  async function speichern(titel, ergebnis) {
    const d = await oeffnen(), id = neueId(), ansagen = {};
    if ((await alle()).length >= GRENZEN.anzahl) throw fehler('zu-viele-caller');
    await platzPruefen(ergebnis.bytes);
    for (const a of ergebnis.angenommen.values()) (ansagen[a.key] ||= []).push(a.idx);
    const kopfdaten = { id, name: name(titel), angelegt: Date.now(), pflicht: ergebnis.pflicht, optional: ergebnis.optional, bytes: ergebnis.bytes, ansagen };
    const tx = d.transaction(['caller', 'ansagen'], 'readwrite'), fertig = abschluss(tx);
    try {
      tx.objectStore('caller').put(kopfdaten);
      for (const [k, a] of ergebnis.angenommen) tx.objectStore('ansagen').put({ typ: a.typ, daten: puffer0(a.daten) }, id + '/' + k);
    } catch (f) { try { tx.abort() } catch (g) { /* schon beendet */ } await fertig.catch(() => {}); throw f }
    await fertig;
    try { if (typeof navigator === 'object' && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}) } catch (f) { /* Browser ohne persist */ }
    return kopfdaten;
  }
  async function loeschen(id) {
    if (typeof id !== 'string') throw fehler('kaputt');
    const d = await oeffnen(), tx = d.transaction(['caller', 'ansagen'], 'readwrite'), fertig = abschluss(tx);
    try {
      tx.objectStore('caller').delete(id);
      tx.objectStore('ansagen').delete(IDBKeyRange.bound(id + '/', id + '/\uffff'));
    } catch (f) { try { tx.abort() } catch (g) { /* schon beendet */ } await fertig.catch(() => {}); throw f }
    await fertig;
    for (const k of [...puffer.keys()]) if (k.startsWith(id + '/')) puffer.delete(k);
  }

  // ---- Wiedergabe über Web Audio ----
  let kontext = null; const puffer = new Map(), PUFFER_MAX = 64;
  function ctx() {
    if (!kontext) kontext = new (window.AudioContext || window.webkitAudioContext)();
    return kontext;
  }
  // Ein suspendierter Kontext (Autoplay-Sperre, Tab im Hintergrund) startet Quellen erst nach resume(): abwarten, sonst kommt die Ansage verspätet
  async function bereit() {
    const c = ctx();
    if (c.state === 'suspended') await c.resume().catch(() => {});
    return c;
  }
  async function laden(id, key, idx) {
    const k = id + '/' + key + '+' + idx;
    if (puffer.has(k)) return puffer.get(k);
    const d = await oeffnen(), satz = await anfrage(d.transaction('ansagen').objectStore('ansagen').get(k));
    if (!satz) return null;
    const b = await ctx().decodeAudioData(satz.daten.slice(0));
    if (puffer.size >= PUFFER_MAX) puffer.delete(puffer.keys().next().value);
    puffer.set(k, b);
    return b;
  }
  // Läuft, bis die Ansage zu Ende ist (oder höchstens Dauer + 1 s); Fehler überspringen die Ansage
  // stoppe() bricht die laufende Ansage ab und macht auch eine noch ladende oder auf den Kontext wartende unwirksam
  let laufend = null, abbruchNr = 0;
  function stoppe() {
    abbruchNr++;
    const l = laufend; laufend = null;
    if (!l) return;
    clearTimeout(l.t); l.q.onended = null;
    try { l.q.stop() } catch (f) { /* schon beendet */ }
    l.ok();
  }
  async function spiele(id, key, idx, lautstaerke) {
    const nr = abbruchNr;
    try {
      const b = await laden(id, key, idx);
      if (!b || nr !== abbruchNr) return;
      const c = await bereit();
      if (nr !== abbruchNr) return;
      await new Promise((ok) => {
        const q = c.createBufferSource(), g = c.createGain(), t = setTimeout(() => { laufend = null; ok() }, (b.duration + 1) * 1000);
        g.gain.value = Math.max(0, Math.min(1, lautstaerke));
        q.buffer = b; q.connect(g); g.connect(c.destination);
        q.onended = () => { clearTimeout(t); laufend = null; ok() };
        laufend = { q, t, ok };
        q.start();
      });
    } catch (f) { /* kaputte oder fehlende Ansage: überspringen */ }
  }

  (typeof window === 'object' ? window : globalThis).CALLER_EIGEN = { GRENZEN, PFLICHT, OPTIONAL, zuordnen, kopf, name, dauerSchaetzen, pruefe, alle, speichern, loeschen, spiele, stoppe };
})();
