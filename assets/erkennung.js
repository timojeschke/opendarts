// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: Erkennungsquelle (window.ERK), gemeinsam für alle 15 Spielseiten.
   Zwei Quellen mit derselben API: „Externe Erkennung“ (Standard localhost:3180) und „OpenDarts“ (eigener Dienst
   Standard localhost:3200, dazu GET /api/info → {"name":"OpenDarts Erkennung","connected":true,...}).
   Einstellung „Erkennung“ (nur dieses Gerät, localStorage tjdarts.erkennung, nie im Konto): Automatisch (Standard), externe Erkennung, OpenDarts.
   Automatisch fragt zuerst OpenDarts. Begründung der Reihenfolge: Die externe Erkennung läuft auf einem Board-PC meist dauerhaft
   (Autostart, Watchdog). Wer OpenDarts startet, will es auch nutzen. Mit „Externe Erkennung zuerst“ könnte OpenDarts nie gewinnen. Außerdem
   meldet /api/info connected=true nur, wenn der Dienst die Kameras wirklich hält; die externe Erkennung ist der sichere Rückfall.
   Wechsel nie mitten in einer Aufnahme: nur zwischen Spielen, oder bei Verbindungsverlust, wenn keine Darts mehr auf dem Board stehen
   (oder der Verlust länger als VERLUST_MS dauert; dann liefert die alte Quelle ohnehin nichts mehr).
   Die Seiten rufen ERK.start({ zustand, neu }) einmal auf und fragen ERK.adresse() statt einer festen Adresse. Ohne dieses Skript
   (alte Tests, file://) bleibt alles wie vorher. */
(function () {
  'use strict';
  if (window.ERK) return;
  // Auf Seiten ohne sprache.js bleibt alles deutsch: Rückfall ohne Wörterbuch
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const h = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const KEY = 'tjdarts.erkennung';
  const STD_BM = 'localhost:3180', STD_OD = 'localhost:3200';
  // Port 3181 belegt der externe Erkennung selbst; früher gespeicherte Standardadressen gelten als neuer Standard.
  const altOd = a => /^(localhost|127\.0\.0\.1):3181$/.test(a || '') ? null : a;
  const INFO_NAME = 'OpenDarts Erkennung';
  const NAMEN = { bm: 'Externe Erkennung', opendarts: 'OpenDarts' }, KURZ = { bm: 'EXT', opendarts: 'OD' };
  const MODI = ['auto', 'bm', 'opendarts'];
  const PRUEF_MS = 1200, ZWISCHEN_MS = 10000, VERLUST_MS = 20000, ADR_MAX = 80;
  const ADR_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:\d{1,5})?$/;

  // Adresse wie „localhost:3200“: Schema und Pfad weg, nur Host und Port. Ungültig → null.
  function adr(s) {
    if (typeof s !== 'string') return null;
    const t = s.trim().replace(/^\w+:\/\//, '').replace(/\/.*$/, '');
    if (!t || t.length > ADR_MAX || !ADR_RE.test(t)) return null;
    const p = t.split(':')[1]; if (p !== undefined && +p > 65535) return null;
    return t }

  function laden() {
    let o = null; try { o = JSON.parse(localStorage.getItem(KEY) || 'null') } catch (e) {}
    o = o && typeof o === 'object' ? o : {};
    // Ältere Einstellungen: unbekannte Modus-Werte fallen auf 'bm' zurück, die Adresse stand früher unter 'ad'
    // Standard erst nach Prüfung von dem Erkennungsdienst/dienst.py (Bind 127.0.0.1, Origin-Prüfung) auf auto stellen
    return { modus: MODI.includes(o.modus) ? o.modus : 'bm', bm: adr(o.bm) || adr(o.ad) || '', od: altOd(adr(o.od)) || STD_OD } }
  let einst = laden();
  let aktiv = einst.modus === 'opendarts' ? 'opendarts' : 'bm';
  let cfg = null, laeuft = null, verlustAb = 0, hoerer = [], intervall = null;

  const adresse = fallback => aktiv === 'opendarts' ? einst.od : (einst.bm || adr(fallback) || STD_BM);
  const name = () => aktiv === 'bm' ? Sprache.t('Externe Erkennung') : NAMEN[aktiv];
  // Statuswörter, hinter denen der Quellenname steht: deutsch und in der Sprache der Seite (die Seiten geben ihre Texte schon übersetzt her)
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const STATUS_WOERTER = ['VERBUNDEN', 'VERBINDET', 'ERKENNUNG GESTOPPT', 'KALIBRIEREN', 'NEUSTART', 'ZURÜCKSETZEN'];
  const STATUS_UEBERSETZT = [Sprache.t('VERBUNDEN'), Sprache.t('VERBINDET'), Sprache.t('ERKENNUNG GESTOPPT'), Sprache.t('KALIBRIEREN'), Sprache.t('NEUSTART'), Sprache.t('ZURÜCKSETZEN')];
  const STATUS_ZEIGEN = () => new RegExp('^(' + [...new Set([...STATUS_WOERTER, ...STATUS_UEBERSETZT])].map(escRe).join('|') + ')');
  // Text hinter dem Kamerastatus: nur wenn die Verbindung steht oder gerade aufgebaut wird (nicht bei „NICHT GEFUNDEN“ oder langen Warnungen)
  function beschrifte(led, text) {
    const t = String(text == null ? '' : text);
    const zeigen = led === 'an' || (led === 'halb' && STATUS_ZEIGEN().test(t));
    return zeigen ? t + ' · ' + name() : t }
  // Kurzzeichen für schmale Köpfe (Handy blendet den Statustext aus): CSS ::after liest data-erk
  function kennzeichnen(led) {
    const e = document.querySelector('.status'); if (!e) return;
    if (led === 'an' || led === 'halb') { e.setAttribute('data-erk', KURZ[aktiv]); e.title = Sprache.t('Erkennung über {name}', { name: name() }) } else e.removeAttribute('data-erk') }

  // ---------- Prüfen ----------
  async function holen(a, pfad) {
    const ac = typeof AbortController === 'function' ? new AbortController() : null, t = setTimeout(() => { try { ac && ac.abort() } catch (e) {} }, PRUEF_MS);
    try {
      const r = await fetch('http://' + a + pfad, ac ? { cache: 'no-store', signal: ac.signal } : { cache: 'no-store' });
      if (!r.ok) return null;
      return await r.json().catch(() => ({}))
    } catch (e) { return null } finally { clearTimeout(t) } }
  // OpenDarts ist da: /api/info meldet den Dienstnamen und connected=true (Kameras gehalten)
  async function openDartsDa() { const j = await holen(einst.od, '/api/info'); return !!j && j.name === INFO_NAME && j.connected === true }
  async function bmDa() { return (await holen(einst.bm || STD_BM, '/api/state')) !== null }

  function zustand() {
    try { const z = cfg && cfg.zustand ? cfg.zustand() : null; return { laeuft: !!(z && z.laeuft), verbunden: !!(z && z.verbunden), wuerfe: (z && +z.wuerfe) || 0 } }
    catch (e) { return { laeuft: false, verbunden: false, wuerfe: 0 } } }
  function darfWechseln() {
    const z = zustand();
    if (z.verbunden) verlustAb = 0; else if (!verlustAb) verlustAb = Date.now();
    if (!z.laeuft) return true;                    // zwischen den Spielen
    if (z.verbunden) return false;                 // laufendes Spiel mit Verbindung
    return z.wuerfe === 0 || Date.now() - verlustAb >= VERLUST_MS }   // Verlust: erst wenn keine Darts mehr stehen

  function setzeAktiv(ziel, neu) {
    if (ziel === aktiv) return false;
    aktiv = ziel; beschriften(); hoerer.slice().forEach(f => { try { f(aktiv) } catch (e) {} });
    if (neu && cfg && typeof cfg.neu === 'function') { try { cfg.neu() } catch (e) {} }
    return true }

  // Quelle bestimmen. neu=true: die Seite hat noch eine Verbindung zur alten Quelle und muss sie wechseln (zwischen Spielen).
  function waehle(neu) {
    if (laeuft) return laeuft;                      // eine Prüfung läuft schon: ihr Ergebnis abwarten, nicht doppelt fragen
    const lauf = (async () => {
      if (!darfWechseln()) return aktiv;
      const ziel = einst.modus === 'auto' ? ((await openDartsDa()) ? 'opendarts' : 'bm') : einst.modus;
      if (darfWechseln()) setzeAktiv(ziel, neu);    // nach dem Warten noch einmal prüfen: inzwischen kann ein Spiel begonnen haben
      return aktiv })();
    laeuft = lauf;
    const frei = () => { if (laeuft === lauf) laeuft = null };
    lauf.then(frei, frei);
    return lauf }

  // ---------- Einstellung ----------
  function setze(neu) {
    const n = { modus: einst.modus, bm: einst.bm, od: einst.od };
    if (neu && MODI.includes(neu.modus)) n.modus = neu.modus;
    if (neu && 'bm' in neu) { const a = String(neu.bm || '').trim() === '' ? '' : adr(neu.bm); if (a === null) return false; n.bm = a }
    if (neu && 'od' in neu) { const a = String(neu.od || '').trim() === '' ? STD_OD : adr(neu.od); if (a === null) return false; n.od = a }
    einst = n; try { localStorage.setItem(KEY, JSON.stringify(n)) } catch (e) {}
    if (cfg) waehle(true);
    return true }

  // ---------- Einstellungsdialog: Abschnitt „Erkennung“ vor „Erkennung steuern“ ----------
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
  // Die Knöpfe unter „ERKENNUNG STEUERN“ sprechen dieselbe API an, egal welche Quelle aktiv ist
  function beschriften() {
    const o = document.getElementById('bmOeffnen'); if (o) o.hidden = aktiv === 'opendarts';   // OpenDarts hat (noch) keine Oberfläche unter /
    dialogZeigen() }

  // opt: { zustand: () => ({ laeuft, verbunden, wuerfe }), neu: () => void }
  function start(opt) {
    cfg = opt || null;
    try { dialogBauen(); beschriften() } catch (e) {}
    if (!intervall && cfg) intervall = setInterval(() => { if (!document.hidden && einst.modus !== 'bm') waehle(true) }, ZWISCHEN_MS);
    return waehle(false) }
  const beiWechsel = f => { if (typeof f === 'function') hoerer.push(f) };

  window.ERK = { start, waehle, setze, adresse, name, beschrifte, kennzeichnen, openDartsDa, bmDa, beiWechsel, darfWechseln, adr,
    aktiv: () => aktiv, modus: () => einst.modus, einstellung: () => ({ ...einst }), neuLaden: () => { einst = laden(); aktiv = einst.modus === 'opendarts' ? 'opendarts' : 'bm' } };
})();
