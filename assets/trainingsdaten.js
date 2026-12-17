// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: Trainingsdaten im Spiel (x01.html; Quelle je Wurf: window.ERK.aktiv()).
   Zweck: Kamerabilder des Boards mit dem Wurf-Ergebnis sammeln, um später eine eigene Dart-Erkennung zu trainieren.
   Nur für Spieler mit Konto und Einwilligung (Profil > Trainingsdaten). Bots, Online-Gegner und Spieler ohne Konto sind nie dabei.
   Ablauf: Erkennt die externe Erkennung einen Dart, holt die Seite sofort die drei Kamerabilder (/api/img/cams/{i}?throw=n) und puffert sie
   als Base64. Am Ende der Aufnahme geht je Dart ein POST /api/trainingsdaten raus: bm = Wurf laut externer Erkennung, final = gebuchter Wurf nach Korrektur.
   Fehler werden still verworfen; nur ein 429 mit kurzem Retry-After (Rate-Limit, Dekodierplatz belegt) wird begrenzt wiederholt, damit keine Bilder verloren
   gehen. Das Spiel läuft immer weiter. Vertrag der API: api/LIESMICH.md, Abschnitt Trainingsdaten.
   ANNAHME (nicht belegt): ?throw=n liefert das gespeicherte Bild zum Wurf n (1-basiert). */
(function () {
  'use strict';
  if (window.TD) return;
  const TD_BREITE = 1280, TD_HOEHE = 720;        // Bildgröße, die die Seite bei der externen Erkennung anfordert
  const KAMERAS = [0, 1, 2], MAX_DARTS = 3;
  const BILD_TIMEOUT_MS = 6000, BILD_MAX_BYTES = 1536 * 1024, BLINK_MS = 900;
  const STILL = new Set([0, 429, 503, 507]);     // diese Fehler verwirft die Seite ohne jede Meldung
  const RETRY_MAX = 3, RETRY_STANDARD_S = 5, RETRY_WARTE_MAX_S = 30;   // 429: höchstens 3 Versuche je Dart; Retry-After über 30 s (Tageslimit) lohnt nicht
  const ID_ZEICHEN = 'abcdefghijklmnopqrstuvwxyz0123456789', ID_LAENGE = 12;

  let cfg = null, laedt = false, ichKonto = '', eigenAn = false, spielId = '', warnte = false;
  const gesperrt = new Set();   // Konten, für die der Server 403 sagte: bis zum Neuladen aus
  const bestaetigt = new Set(); // Gast-Konten, bei denen ein Upload gelang (nur dann zählt ihre Einwilligung als bekannt)
  const puffer = new Map();     // Spielername -> { konto, wuerfe: [{ n, pos, bm, bilder: Promise<string[]> }] }

  const zufallsId = () => { let s = ''; for (let i = 0; i < ID_LAENGE; i++) s += ID_ZEICHEN[Math.floor(Math.random() * ID_ZEICHEN.length)]; return s };
  const zahl = v => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : null);
  const wurfForm = f => ({ n: f.n | 0, m: f.m | 0, x: zahl(f.x), y: zahl(f.y) });

  // Konto des Spielers: Bots und Online-Gegner nie; eigener Spieler = angemeldetes Konto, sonst die Zuordnung (Gast, Freund)
  function kontoVon(s) {
    if (!s || s.bot || s.fern) return '';
    return s.konto || (s.eigen ? ichKonto : '') || '' }
  const darfSenden = konto => !!konto && eigenAn && !gesperrt.has(konto);   // der Server verlangt auch die Einwilligung des Uploaders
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

  // ---------- Einwilligung ----------
  // Eigenes Konto: GET /ich/trainingsdaten. Fremde Konten haben keinen GET; dort gilt: hochladen, bei 403 für diesen Spieler aus.
  async function einwilligungLaden() {
    laedt = true;
    try {
      const j = await window.Konto.ich();
      ichKonto = j && j.konto ? j.konto : '';
      if (!ichKonto) { eigenAn = false; return }
      const t = await window.Konto._anfrage('GET', 'ich/trainingsdaten');
      eigenAn = !!(t && t.an === true)
    } catch (e) { eigenAn = false }
    laedt = false; anzeigen() }

  function start(opt) {
    cfg = opt;
    if (!window.Konto || !window.Konto.aktiv) return Promise.resolve();
    if (window.Konto.beiStatus) window.Konto.beiStatus(s => { if (s === 'online' && !laedt) einwilligungLaden() });
    return einwilligungLaden() }

  function matchStart() { puffer.clear(); spielId = zufallsId(); anzeigen() }

  // ---------- Bilder ----------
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
      if (b.length < 4 || b.length > BILD_MAX_BYTES || b[0] !== 0xFF || b[1] !== 0xD8) return null;   // nur echte JPEG, nie etwas anderes hochladen
      return base64(b)
    } catch (e) { return null } finally { clearTimeout(t) } }
  const bilderHolen = n => Promise.all(KAMERAS.map(k => bildHolen(k, n))).then(l => l.filter(Boolean));

  // ---------- Hooks aus der Seite ----------
  // Welche Erkennung den Wurf geliefert hat: 'bm' (externe Erkennung) oder 'opendarts' (assets/erkennung.js). Die API legt das Feld heute NICHT ab (ignoriert unbekannte Felder);
  // es geht mit, damit eine spätere Spalte td_aufnahmen.quelle ohne Änderung der Seite befüllt werden kann.
  const erkennungsQuelle = () => (window.ERK && typeof window.ERK.aktiv === 'function' ? window.ERK.aktiv() : 'bm');
  // Wurf erkannt: s = Spieler { name, konto, eigen, bot, fern }, n = Nummer im Erkennungs-Zustand (ab 1), pos = Platz in der Aufnahme (ab 0), f = Feld laut externer Erkennung
  function wurf(s, n, pos, f) {
    if (!cfg || !f) return;
    const konto = kontoVon(s); if (!darfSenden(konto) || !(n >= 1 && n <= MAX_DARTS)) return;
    let p = puffer.get(s.name); if (!p || n === 1 || p.konto !== konto) { p = { konto, wuerfe: [] }; puffer.set(s.name, p) }
    p.wuerfe = p.wuerfe.filter(w => w.n !== n).slice(-(MAX_DARTS - 1));
    p.wuerfe.push({ n, pos, bm: wurfForm(f), quelle: erkennungsQuelle(), bilder: bilderHolen(n) }) }

  // Aufnahme fertig: final = die gebuchten Darts der Aufnahme (nach Korrektur). Der Puffer wird sofort geleert, das Hochladen läuft im Hintergrund.
  function ende(s, aufnahme) {
    const p = s && puffer.get(s.name); if (!p) return;
    puffer.delete(s.name);
    const liste = p.wuerfe.map(w => ({ w, f: aufnahme && aufnahme[w.pos] })).filter(x => x.f);
    if (!liste.length || !darfSenden(p.konto)) return;
    const spiel = spielId || (spielId = zufallsId());
    hochladen(p.konto, spiel, liste.map(x => ({ n: x.w.n, bm: x.w.bm, final: wurfForm(x.f), quelle: x.w.quelle, bilder: x.w.bilder }))) }

  // POST mit denselben Bildern; bei 429 und kurzem Retry-After (sonst RETRY_STANDARD_S) warten und höchstens RETRY_MAX mal versuchen
  async function senden(konto, daten) {
    for (let versuch = 1; ; versuch++) {
      try { return await window.Konto._anfrage('POST', 'trainingsdaten', daten) } catch (e) {
        const s = e && e.retryAfter != null ? e.retryAfter : RETRY_STANDARD_S;
        if (!e || e.code !== 429 || versuch >= RETRY_MAX || s > RETRY_WARTE_MAX_S) throw e;
        await new Promise(r => setTimeout(r, s * 1000));
        if (!darfSenden(konto)) throw e } } }

  async function hochladen(konto, spiel, darts) {
    for (const d of darts) {
      if (!darfSenden(konto)) return;
      try {
        const bilder = await d.bilder; if (!bilder.length) continue;
        const korrigiert = d.bm.n !== d.final.n || d.bm.m !== d.final.m;
        await senden(konto, { spiel, spieler: konto, wurf_nr: d.n, bm: [d.bm], final: [d.final], korrigiert, quelle: d.quelle, bilder });
        if (konto !== ichKonto) bestaetigt.add(konto);
        blinken(); anzeigen()
      } catch (e) { fehler(e, konto) } } }

  function fehler(e, konto) {
    const code = e && e.code;
    if (code === 403) { if (konto === ichKonto) eigenAn = false; gesperrt.add(konto); anzeigen(); return }
    if (STILL.has(code) || !(code === 413 || code >= 500)) return;   // alles andere (400, 401, 404 ...) bleibt ebenfalls still
    if (!warnte) { warnte = true; try { console.warn('Trainingsdaten: Upload abgelehnt (' + code + ')') } catch (x) {} } }

  window.TD = { start, matchStart, wurf, ende, anzeigen, sichtbar, einwilligungLaden, TD_BREITE, TD_HOEHE };
})();
