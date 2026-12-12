// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: Caller mit ladbaren Stimmpaketen (Format aus eigener Beobachtung, TTS-Stimmen von Amazon, Google, OpenAI).
   Auf dem Server liegen nur noch Brian (Englisch, Standard) und Daniel (Deutsch); eigene Stimmen laden Nutzer selbst hoch. Die Pakete liegen nicht im Repo (rund 1 MB je Stimme), sondern auf dem Server unter assets/stimmen/<id>/ samt pakete.json;
   erzeugt von scripts/stimmen-bauen.py. Fehlt pakete.json (lokal, Tests), bleibt der Caller stumm und die Auswahl zeigt nur AUS.
   Einbindung: <script src="assets/caller.js"></script>; Ansage: window.CALLER&&CALLER.sage(text,lautstaerke);
   Leg-Ansage wie im Fernsehen: CALLER.sage(CALLER.legText(3,false),pegel) sagt „Game shot, and the third leg“ (Datei gameshot_l3_n, sonst „Game shot“
   und „Third leg“ nacheinander, sonst nur „Game shot“), CALLER.legText(n,true) „Game shot, and the match“. Ausbullen: „Bull off“, „<Name> to throw first“.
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
  const ANSAGE_MAX_MS = 6000, ANSAGE_PUFFER_MS = 1000, EIGEN_MAX_MS = 12000, VORLADEN_VARIANTEN = 1; // eigene Ansagen sind höchstens 10 s lang (GRENZEN.sekunden); vorladen nur eine Variante je Ende-Ansage, sonst lädt jede Seite Dutzende mp3 (Handy-Datenvolumen)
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
    if (/^no score/i.test(t)) return ['0'];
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
  function datei(p, key) {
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
  function vorladen() {
    const p = paket(); vorgeladen = [];
    if (!p || p.eigen) return;
    for (const [key, n] of Object.entries(p.varianten || {})) {
      if (key !== 'matchshot' && key !== 'gameshot' && !/^gameshot_l\d+_n$/.test(key)) continue;
      for (let i = 0; i < Math.min(+n || 1, VORLADEN_VARIANTEN); i++) { const a = new Audio(dateiNr(p, key, i)); a.preload = 'auto'; vorgeladen.push(a) }
    }
  }

  // Schlange aus URLs (Server-Pakete, per Audio) und { eigen, key, idx } (eigene Stimmen, per Web Audio)
  // Einträge: { q: URL oder { eigen, key, idx }, vorrang, halt }
  const schlange = []; let aktiv = null, laut = 1, lauf = 0;
  function weiter() {
    lauf++; // verspätete Rückmeldungen einer abgebrochenen oder abgelaufenen Ansage zählen dadurch nicht mehr
    const x = schlange.shift();
    if (!x) { aktiv = null; return }
    aktiv = x;
    const nr = lauf; let uhr = null;
    const ende = () => { clearTimeout(uhr); if (nr === lauf) weiter() };
    // Watchdog: feuern onended und onerror nie (Ladehänger, gesperrter Audiokontext), geht es trotzdem weiter
    const frist = (ms) => { clearTimeout(uhr); uhr = setTimeout(() => { x.halt(); ende() }, ms) };
    if (typeof x.q === 'object') {
      x.halt = () => { clearTimeout(uhr); if (window.CALLER_EIGEN && window.CALLER_EIGEN.stoppe) window.CALLER_EIGEN.stoppe() };
      frist(EIGEN_MAX_MS);
      (window.CALLER_EIGEN ? window.CALLER_EIGEN.spiele(x.q.eigen, x.q.key, x.q.idx, laut) : Promise.resolve()).then(ende, ende);
      return;
    }
    const a = new Audio(x.q); a.volume = laut; a.preload = 'auto';
    x.halt = () => { clearTimeout(uhr); a.onended = a.onerror = a.onloadedmetadata = null; a.pause() };
    a.onended = a.onerror = ende;
    a.onloadedmetadata = () => { if (a.duration > 0 && a.duration < Infinity) frist(a.duration * 1000 + ANSAGE_PUFFER_MS) };
    frist(ANSAGE_MAX_MS);
    a.play().catch(ende);
  }
  function abbrechen() {
    schlange.length = 0;
    if (!aktiv) return;
    aktiv.halt(); aktiv = null; lauf++;
  }
  function einreihen(p, keys, lautstaerke, ersetzen, vorrang) {
    laut = Math.min(1, lautstaerke);
    if (vorrang) abbrechen();
    else if (ersetzen) schlange.length = 0;
    else if (aktiv && schlange.length > 2) schlange.splice(0, schlange.length, ...schlange.filter((e) => e.vorrang)); // nicht hinterherreden, wenn schnell geworfen wird; Leg-/Match-Ende bleibt
    schlange.push(...keys.map((k) => datei(p, k)).filter(Boolean).map((q) => ({ q, vorrang: !!vorrang, halt: null })));
    if (!aktiv) weiter();
  }
  function sage(text, lautstaerke) {
    if (eigeneLadung && !eigeneFertig) { eigeneLadung.then(() => sage(text, lautstaerke)); return }
    const p = paket(); let keys = schluessel(text);
    if (!p || !keys.length || !(lautstaerke > 0)) return;
    keys = matchRueckfall(p, legKeys(p, keys));
    if (keys.some((k) => !/^\d+$/.test(k) && !(p.varianten && p.varianten[k]))) return; // Community-Pakete ohne z. B. „you require“: lieber still als nur die Zahl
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
  window.CALLER = { sage, einbauen, liste, schluessel, legText };
})();
