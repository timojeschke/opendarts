// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: Caller mit den Stimmpaketen der Community (darts-caller, TTS-Stimmen von Amazon, Google, OpenAI).
   Auf dem Server liegen nur noch Brian (Englisch, Standard) und Daniel (Deutsch); eigene Stimmen laden Nutzer selbst hoch. Die Pakete liegen nicht im Repo (rund 1 MB je Stimme), sondern auf dem Server unter assets/stimmen/<id>/ samt pakete.json;
   erzeugt von scripts/stimmen-bauen.py. Fehlt pakete.json (lokal, Tests), bleibt der Caller stumm und die Auswahl zeigt nur AUS.
   Einbindung: <script src="assets/caller.js"></script>; Ansage: window.CALLER&&CALLER.sage(text,lautstaerke);
   Leg-Ansage wie im Fernsehen: CALLER.sage(CALLER.legText(3,false),pegel) sagt „Game shot, and the third leg“ (Datei gameshot_l3_n, sonst „Game shot“
   und „Third leg“ nacheinander, sonst nur „Game shot“), CALLER.legText(n,true) „Game shot, and the match“. Ausbullen: „Bull off“, „<Name> to throw first“.
   „No score“: Clip noscore, sonst Sprachsynthese des Browsers (englische Pakete), sonst die „0“ des Pakets (Brians „0“ sagt „Zero“).
   Auswahl: CALLER.einbauen() setzt einen Abschnitt CALLER-STIMME hinter LAUTSTÄRKE in #einst, CALLER.einbauen(element) die
   Auswahl in ein eigenes Element (Profil). Die Wahl gilt für alle Seiten; ohne Wahl spricht Brian, AUS ist abwählbar.
   Die Auswahl ist eine Liste (assets/caller-wahl.js): MITGELIEFERT (Server-Pakete) und EIGENE · NUR AUF DIESEM GERÄT, je Zeile Auswahl, Probehören („180“), Lizenz.
   Eigene Caller (ZIP, Ordner oder Dateien) prüft assets/caller-eigen.js (Allowlist, Dateikopf, Dekodierversuch, Grenzen; ZIP-Leser assets/caller-zip.js),
   speichert sie in IndexedDB und spielt sie per Web Audio; nichts geht an den Server. Die drei Dateien lädt einbauen() bei Bedarf nach (MODULE). */
(() => {
  'use strict';
  // Auf Seiten ohne sprache.js (Spielseiten) bleibt alles deutsch: Rückfall ohne Wörterbuch
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const PFAD = 'assets/stimmen/', SCHLUESSEL = 'tjdarts.stimme', ID = /^[A-Za-z0-9-]{3,60}$/, STANDARD = 'en-GB-Brian-Male'; // freie Stimme mit allen Clips inkl. „you require“
  const ORDNUNG = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth'];
  const SPRACHEN = { de: Sprache.t('DEUTSCH'), en: Sprache.t('ENGLISCH'), nl: Sprache.t('NIEDERLÄNDISCH'), fr: Sprache.t('FRANZÖSISCH'), es: Sprache.t('SPANISCH'), it: Sprache.t('ITALIENISCH'), ru: Sprache.t('RUSSISCH') };
  const LAENDER = { DE: '', AT: ' (' + Sprache.t('ÖSTERREICH') + ')', GB: ' (UK)', US: ' (USA)' };
  const ANSAGE_MAX_MS = 6000, ANSAGE_PUFFER_MS = 1000, HINTERGRUND_START_MS = 3500, HINTERGRUND_TAKT_MS = 45, TTS_START_MS = 1500, EIGEN_MAX_MS = 12000, VORLADEN_VARIANTEN = 1; // eigene Ansagen sind höchstens 10 s lang (GRENZEN.sekunden); vorladen nur eine Variante je Ende-Ansage, sonst lädt jede Seite Dutzende mp3 (Handy-Datenvolumen)
  let pakete = null, ladung = null, eigene = [], eigeneFertig = false;

  const lies = () => { try { return localStorage.getItem(SCHLUESSEL) ?? STANDARD } catch (e) { return STANDARD } }; // '' = bewusst AUS
  const merke = (id) => { try { localStorage.setItem(SCHLUESSEL, id) } catch (e) { /* privates Fenster: Wahl gilt nur bis zum Neuladen */ } };
  let gewaehlt = lies();

  function liste() {
    if (!ladung) ladung = fetch(PFAD + 'pakete.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : []))
      .then((j) => { pakete = Array.isArray(j) ? j.filter((p) => p && ID.test(p.id)) : []; ersetzeEntfernte(); return pakete })
      .catch(() => { pakete = []; return pakete });
    return ladung;
  }
  // Gewählte Server-Stimme gibt es nicht mehr → Standardstimme statt Stille
  function ersetzeEntfernte() {
    if (!gewaehlt || gewaehlt.startsWith('eigen-') || pakete.some((p) => p.id === gewaehlt) || !pakete.some((p) => p.id === STANDARD)) return;
    gewaehlt = STANDARD; merke(gewaehlt);
  }
  const paket = () => (pakete || []).find((p) => p.id === gewaehlt) || eigene.find((p) => p.id === gewaehlt && !p.kaputt) || null;

  // Text, den die Seite an sage() gibt: „Game shot, and the 3rd leg!“ nach einem Leg, „Game shot and the match!“ am Ende
  function legText(n, match) {
    const z = Math.floor(+n);
    if (match) return 'Game shot and the match!';
    if (!(z >= 1)) return 'Game shot!';
    const ende = z % 100 > 10 && z % 100 < 14 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[z % 10] || 'th';
    return 'Game shot, and the ' + z + ende + ' leg!';
  }
  // „and the 3rd leg“ / „and the third leg“ → Legnummer, sonst 0
  function legNummer(t) {
    const m = t.match(/\band the (?:(\d{1,3})(?:st|nd|rd|th)|([a-z]+)) leg\b/i);
    return m ? (m[1] ? +m[1] : ORDNUNG.indexOf(m[2].toLowerCase()) + 1) : 0;
  }
  // Ansagetext der Seiten (englisch, wie bisher an sage() übergeben) auf Schlüssel der Pakete abbilden; [] = still
  function schluessel(text) {
    const t = String(text).trim(); let m;
    if (/^no score/i.test(t)) return ['noscore']; // sage() wählt Clip, Sprachsynthese oder „0“ (siehe keineAnsage)
    if (/^one hundred and eighty/i.test(t)) return ['180'];
    if ((m = t.match(/^(\d{1,3})!?$/)) && +m[1] <= 180) return [String(+m[1])];
    if ((m = t.match(/you require (\d{1,3})/i)) && +m[1] <= 180) return ['you_require', String(+m[1])];
    if (/^bust/i.test(t)) return ['busted'];
    if (/^game shot\b.*(\band the match\b|\bwins!?$)/i.test(t)) return ['matchshot'];
    if ((m = /^game shot/i.test(t) && legNummer(t))) return ['gameshot', 'leg_' + m]; // sage() nimmt gameshot_l<n>_n, wenn es das gibt
    if (/^game shot/i.test(t)) return ['gameshot'];
    if (/^game on/i.test(t)) return ['gameon'];
    if (/^bull off/i.test(t)) return ['bulling_start'];
    if (/to throw first!?$/i.test(t)) return ['first_to_throw'];
    return [];
  }
  // „No score“: Die Pakete haben nur die Zahl „0“, und die sagt Brian als „Zero“.
  // Reihenfolge: eigener Clip noscore → Sprachsynthese des Browsers (englische Pakete) → „0“ als letzter Rückfall (z. B. deutsche Stimme: „Null“)
  const TTS_NOSCORE = 'tts:No score';
  // iOS und andere Browser laden die Stimmen spät oder gar nicht: ohne englische Stimme lieber „0“ als eine fremde Stimme mit „No score“
  const kannTts = () => {
    const S = window.speechSynthesis;
    if (!(S && window.SpeechSynthesisUtterance && S.getVoices)) return false;
    try { return S.getVoices().some((v) => /^en/i.test(v.lang)) } catch (e) { return false }
  };
  // Chrome lädt die Stimmenliste erst nach dem ersten getVoices()-Aufruf; früh anstoßen, damit sie beim ersten „No score“ da ist
  window.speechSynthesis?.getVoices?.();
  function noScore(p, keys) {
    if (keys.length !== 1 || keys[0] !== 'noscore') return keys;
    if (p.varianten && p.varianten.noscore) return keys;
    return /^en-/.test(p.id) && !p.eigen && kannTts() ? [TTS_NOSCORE] : ['0'];
  }
  function datei(p, key) {
    if (key === TTS_NOSCORE) return { tts: 'No score', rueck: dateiNr(p, '0', 0) };
    if (p.eigen) { const v = p.ansagen[key]; return v && v.length ? { eigen: p.id, key, idx: v[Math.floor(Math.random() * v.length)] } : null } // fehlende Zahl: überspringen
    const n = (p.varianten && p.varianten[key]) || 1;
    return dateiNr(p, key, Math.floor(Math.random() * n));
  }
  const dateiNr = (p, key, i) => PFAD + p.id + '/' + encodeURIComponent(i ? key + '+' + i : key) + '.mp3';

  // Game shot mit Leg: eine Datei je Leg, sonst „Game shot“ und „n-tes Leg“, sonst nur „Game shot“ (nie Stille)
  function legKeys(p, keys) {
    if (keys.length !== 2 || keys[0] !== 'gameshot' || !/^leg_\d+$/.test(keys[1])) return keys;
    const v = p.varianten || {}, eine = 'gameshot_l' + keys[1].slice(4) + '_n';  // Pakete haben Legs bis 15 (MAX_LEG in scripts/stimmen-bauen.py)
    return v[eine] ? [eine] : v[keys[1]] ? keys : keys.slice(0, 1);
  }

  // Ohne matchshot (Community-Pakete): das Match-Ende wird als „Game shot“ gesagt statt gar nicht
  function matchRueckfall(p, keys) {
    return keys.length === 1 && keys[0] === 'matchshot' && !(p.varianten && p.varianten.matchshot) ? ['gameshot'] : keys;
  }
  // Leg- und Match-Ende dürfen nie hinter Punkteansagen warten: sie schneiden alles ab
  const VORRANG = /^(gameshot|matchshot)/;
  // Die Ende-Ansagen vorladen, damit sie beim Check ohne Ladezeit kommen; Referenzen halten, sonst verwirft der Browser sie
  let vorgeladen = [];
  // Danach im Hintergrund alle Clips der Stimme in den HTTP-Cache holen, gestaffelt und erst nach dem Spielstart (kein eigener Speicher):
  // Ansagen zuerst, dann die Zahlen 0–180. Eine neue Wahl bricht den alten Lauf ab.
  // Paketgröße (gemessen auf dem Server): Brian 607 mp3 = 4,3 MB (4.327.561 Byte), Daniel etwa 3,7 MB (du). Deshalb nie im mobilen Netz,
  // bei Datensparmodus oder langsamer Verbindung und je Stimme nur einmal pro Sitzung (sessionStorage).
  const LANGSAM = /^(slow-2g|2g|3g)$/;
  const sparsam = (n) => { const c = n && n.connection; return !!c && (c.saveData === true || c.type === 'cellular' || LANGSAM.test(c.effectiveType || '')) };
  const schonGeladen = (k) => { try { return sessionStorage.getItem(k) === '1' } catch (e) { return false } };
  const merkeGeladen = (k, ja) => { try { if (ja) sessionStorage.setItem(k, '1'); else sessionStorage.removeItem(k) } catch (e) { /* ohne Speicher: Cache genügt */ } };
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
      if (nr !== hintergrundNr) { merkeGeladen(merk, false); return } // abgebrochen: die Stimme gilt als nicht geladen
      if (i >= urls.length) return;
      fetch(urls[i++]).then((r) => r.arrayBuffer()).catch(() => { /* Vorladen ist nur Beschleunigung */ });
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

  // Schlange aus URLs (Server-Pakete, per Audio) und { eigen, key, idx } (eigene Stimmen, per Web Audio)
  // Einträge: { q: URL oder { eigen, key, idx }, vorrang, halt }
  const schlange = []; let aktiv = null, laut = 1, lauf = 0, gruppenNr = 0;
  const MAX_WARTENDE = 2; // so viele Ansagen (Gruppen) warten höchstens hinter der laufenden; ältere fallen ganz weg
  // Den nächsten Clip schon laden, solange der aktuelle läuft: keine Ladepause zwischen „you require“ und der Zahl
  function vorladeNaechsten() {
    const n = schlange[0];
    if (n && typeof n.q === 'string' && !n.a) { n.a = new Audio(n.q); n.a.preload = 'auto' }
  }
  // Verworfene Einträge mit Audio dürfen nicht weiterladen
  function verwirf(liste) {
    for (const e of liste) if (e.a) { const a = e.a; e.a = null; a.onended = a.onerror = a.onloadedmetadata = null; try { a.removeAttribute('src'); a.load() } catch (x) { /* Attrappe oder schon leer */ } }
  }
  function weiter() {
    lauf++; // verspätete Rückmeldungen einer abgebrochenen oder abgelaufenen Ansage zählen dadurch nicht mehr
    const x = schlange.shift();
    if (!x) { aktiv = null; return }
    aktiv = x; vorladeNaechsten();
    const nr = lauf; let uhr = null;
    const ende = () => { clearTimeout(uhr); if (nr === lauf) weiter() };
    // Watchdog: feuern onended und onerror nie (Ladehänger, gesperrter Audiokontext), geht es trotzdem weiter
    const frist = (ms, ab) => { clearTimeout(uhr); uhr = setTimeout(() => { x.halt(); if (ab) ab(); ende() }, ms) };
    if (x.q.tts) {
      const u = new window.SpeechSynthesisUtterance(x.q.tts), S = window.speechSynthesis;
      u.lang = 'en-GB'; u.volume = laut;
      const v = (S.getVoices ? S.getVoices() : []).find((s) => /^en-GB/i.test(s.lang)); if (v) u.voice = v;
      x.halt = () => { clearTimeout(uhr); u.onend = u.onerror = null; try { S.cancel() } catch (e) { /* nichts zu stoppen */ } };
      u.onend = u.onerror = ende;
      // iOS verwirft speak() ohne Nutzergeste still: kommt kein onstart, abbrechen und für diese Ansage den Clip „0“ nehmen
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
    if (a.readyState >= 1 && a.duration > 0 && a.duration < Infinity) frist(a.duration * 1000 + ANSAGE_PUFFER_MS); // vorgeladen: Dauer ist schon bekannt
    a.play().catch(ende);
  }
  function abbrechen() {
    verwirf(schlange); schlange.length = 0;
    if (!aktiv) return;
    aktiv.halt(); aktiv = null; lauf++;
  }
  // Nicht hinterherreden, wenn schnell geworfen wird: ältere wartende Ansagen fallen als Ganzes weg („you require“ + Zahl nie halb).
  // Die laufende Gruppe und Leg-/Match-Ende bleiben; die neue Ansage kommt immer dazu.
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
    if (keys.some((k) => k !== TTS_NOSCORE && !/^\d+$/.test(k) && !(p.varianten && p.varianten[k]))) return; // Community-Pakete ohne z. B. „you require“: lieber still als nur die Zahl
    einreihen(p, keys, lautstaerke, false, keys.some((k) => VORRANG.test(k)));
  }

  // Auswahl-Oberfläche (Liste, Hochladen, Prüfergebnis) und eigene Stimmen: eigene Dateien, erst bei Bedarf geladen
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
  // Kopfdaten aus IndexedDB als Paket wie aus pakete.json: varianten zählt nur Nicht-Zahlen, ansagen nennt alle vorhandenen Varianten
  function eigenPaket(k) {
    const varianten = {};
    for (const [key, v] of Object.entries(k.ansagen)) if (!/^\d+$/.test(key)) varianten[key] = v.length;
    return { id: k.id, eigen: true, kaputt: !!k.kaputt, name: k.name, pflicht: k.pflicht, bytes: k.bytes, ansagen: k.ansagen, varianten };
  }
  // Probehören spielt „180“; fehlt sie einer eigenen Stimme, die höchste vorhandene Zahl, sonst irgendeine Ansage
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
    probe(p) { einreihen(p, [probeKey(p)], typeof pegel === 'function' && pegel() > 0 ? pegel() : 1, true) }, // pegel(): Lautstärke der Seite (globales const)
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
  if (gewaehlt.startsWith('eigen-')) eigeneLaden(); // eigene Stimme gewählt: Daten holen, bevor die erste Ansage kommt
  window.CALLER = { sage, einbauen, liste, schluessel, legText, waehle: intern.waehle, konstanten: { ANSAGE_MAX_MS, ANSAGE_PUFFER_MS, HINTERGRUND_START_MS, HINTERGRUND_TAKT_MS, TTS_START_MS } };
})();
