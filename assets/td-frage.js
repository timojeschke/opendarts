// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: einmalige Frage „Trainingsdaten teilen?“.
   Nur auf Startseite und Spielauswahl (index, checkout, scoring, party), nie in einem Spiel. Nur für Angemeldete in der eigenen Login-Sitzung
   (kein Gast, kein gekoppeltes Gerät: dort lehnt die API die Einwilligung ab). Der Text steht inhaltlich wie in profil.html (#abTd).
   Ja und Nein gehen denselben API-Weg wie der Profilschalter: PUT /api/ich/trainingsdaten { an, fassung }.
   Fragt nur, wenn zur aktuellen Fassung (TD_FASSUNG, wie api/trainingsdaten.py und profil.html) noch keine Entscheidung vorliegt.
   Die API merkt sich kein „Nein“ (Nein löscht die Einwilligung): Nein und Später stehen darum je Konto und Fassung im Browser (localStorage
   tjdarts.tdfrage.<konto>). „Später“ fragt frühestens nach 7 Tagen wieder. Eine Antwort auf einem anderen Gerät kennt dieses Gerät erst,
   wenn dort „Ja“ gewählt wurde (die API meldet dann an=true). */
(function () {
  'use strict';
  if (window.TDFrage) return;
  // Auf Seiten ohne sprache.js bleibt alles deutsch: Rückfall ohne Wörterbuch
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const TD_FASSUNG = 1;                       // gleich api/trainingsdaten.py TD_FASSUNG und profil.html (tests/td-frage.test.mjs prüft das)
  const SPAETER_MS = 7 * 24 * 3600 * 1000;    // „Später“: frühestens nach 7 Tagen
  const SPERRE_MS = 700;                      // nach dem Einblenden sind alle Antworten so lange gesperrt: ein zufälliger Tap stimmt nie zu
  const VERZOEGERUNG_MS = 900;                // die Seite baut sich erst ruhig auf
  const KEY = 'tjdarts.tdfrage.';

  const lesen = konto => { try { const o = JSON.parse(localStorage.getItem(KEY + konto) || 'null'); return o && typeof o === 'object' ? o : null } catch (e) { return null } };
  const schreiben = (konto, o) => { try { localStorage.setItem(KEY + konto, JSON.stringify(o)) } catch (e) {} };
  const jetzt = () => Date.now();

  // Soll gefragt werden? a = Einwilligung laut API (GET /ich/trainingsdaten), vorher = lokaler Eintrag
  function fragen(a, vorher) {
    if (a && a.an === true) return false;                                   // zur aktuellen Fassung schon zugestimmt
    if (!vorher || vorher.fassung !== TD_FASSUNG) return true;              // nie gefragt oder alter Text
    if (vorher.antwort === 'nein' || vorher.antwort === 'ja') return false;   // „ja“ mit an=false heißt: im Profil widerrufen, auch das ist eine Entscheidung
    if (vorher.antwort === 'spaeter') return !(vorher.bis > jetzt());
    return true }

  const CSS = '#tdfSchleier{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.72);backdrop-filter:blur(3px)}'
    + '#tdfSchleier[hidden]{display:none}'
    + '#tdfSchleier .dialog{width:100%;max-width:520px;max-height:calc(100dvh - 32px);overflow:auto;background:#101215;border:1px solid var(--linie2);box-shadow:0 30px 80px rgba(0,0,0,.7);color:var(--weiss);font-family:var(--text)}'
    + '#tdfSchleier .titel{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:20px 24px;background:none}'
    + '#tdfSchleier h3{margin:0;font-family:var(--hl);font-weight:400;font-size:34px;line-height:1;text-transform:uppercase}'
    + '#tdfSchleier h3 span{display:inline-block;transform:var(--neig)} #tdfSchleier h3 em{font-style:normal;color:var(--rot)}'
    + '#tdfSchleier .zu{flex:none;min-width:56px;min-height:44px;padding:0 16px;background:#14161a;border:1px solid var(--rand,#7a7973);color:var(--grau);font-size:22px;cursor:pointer;transition:transform .2s cubic-bezier(.22,1,.36,1),background-color .2s cubic-bezier(.22,1,.36,1),color .2s cubic-bezier(.22,1,.36,1),border-color .2s cubic-bezier(.22,1,.36,1)} #tdfSchleier .zu:active{transform:scale(.97)!important}'
    + '#tdfSchleier .inhalt{padding:20px 24px 24px}'
    + '#tdfSchleier p{margin:0 0 14px;font-size:14px;line-height:1.6;color:var(--grau)} #tdfSchleier p.fuss{margin:0}'
    + '#tdfSchleier .meldung{min-height:0;margin:0 0 12px;font-size:14px;line-height:1.5;color:var(--rot-hell)} #tdfSchleier .meldung:empty{display:none}'
    + '#tdfSchleier .knoepfe{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-top:20px}'
    + '#tdfSchleier .knoepfe button{min-height:56px;padding:0 16px;background:#14161a;border:1px solid var(--rand,#7a7973);color:var(--weiss);font-family:var(--zahl);font-size:21px;letter-spacing:2px;cursor:pointer;transition:transform .2s cubic-bezier(.22,1,.36,1),background-color .2s cubic-bezier(.22,1,.36,1),border-color .2s cubic-bezier(.22,1,.36,1)}'
    + '#tdfSchleier .knoepfe .rot{background:var(--rot);border-color:var(--rot)} @media (hover:hover) and (pointer:fine){#tdfSchleier .knoepfe button:hover{background:#17191d} #tdfSchleier .knoepfe .rot:hover{background:#f0393f} #tdfSchleier .zu:hover{color:var(--weiss)}}'
    + '#tdfSchleier .knoepfe button:active{transform:scale(.97)!important} #tdfSchleier .knoepfe button:disabled{opacity:.5;cursor:default}'
    + '#tdfSchleier button:focus-visible{outline:2px solid var(--rot-hell,#ff5a5f);outline-offset:3px}'
    + '@media (max-width:520px){#tdfSchleier .knoepfe{grid-template-columns:1fr}#tdfSchleier .knoepfe .rot{order:1}#tdfSchleier h3{font-size:30px}}'
    + '@media (prefers-reduced-motion:reduce){#tdfSchleier .knoepfe button,#tdfSchleier .zu{transition:none}}'
    + '@media (prefers-reduced-transparency:reduce){#tdfSchleier{backdrop-filter:none;background:rgba(0,0,0,.92)}}';

  const h = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function bauen() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const s = document.createElement('div'); s.id = 'tdfSchleier'; s.hidden = true;
    const [titelVorn, titelEm] = Sprache.t('Trainingsdaten |teilen?').split('|');
    s.innerHTML = '<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="tdfT">'
      + '<div class="titel"><h3 id="tdfT"><span>' + h(titelVorn) + '<em>' + h(titelEm) + '</em></span></h3><button type="button" class="zu" id="tdfZu" aria-label="' + h(Sprache.t('Später fragen')) + '">×</button></div>'
      + '<div class="inhalt">'
      + '<p>' + h(Sprache.t('Bei deinen Würfen speichert die Seite die drei Kamerabilder des Boards und das Ergebnis. Damit trainieren wir eine eigene Dart-Erkennung. Auf den Bildern ist nur die Scheibe zu sehen, ggf. auch deine Hand. Du kannst jederzeit widerrufen und alles löschen.')) + '</p>'
      + '<p class="fuss">' + h(Sprache.t('Deine Entscheidung änderst du jederzeit im Profil unter TRAININGSDATEN.')) + '</p>'
      + '<div class="meldung" id="tdfMeldung" role="alert"></div>'
      + '<div class="knoepfe"><button type="button" class="rot" id="tdfJa">' + h(Sprache.t('JA, TEILEN')) + '</button><button type="button" id="tdfNein">' + h(Sprache.t('NEIN')) + '</button><button type="button" id="tdfSpaeter">' + h(Sprache.t('SPÄTER')) + '</button></div>'
      + '</div></div>';
    document.body.appendChild(s);
    return s }

  let schleier = null, konto = '', beschaeftigt = false, gesperrt = false, sperreTimer = 0;
  const el = id => document.getElementById(id);
  function zu() { clearTimeout(sperreTimer); if (schleier) schleier.hidden = true; document.removeEventListener('keydown', taste) }
  function taste(e) { if (e.key === 'Escape') spaeter() }
  function spaeter() { if (beschaeftigt || gesperrt) return; schreiben(konto, { fassung: TD_FASSUNG, antwort: 'spaeter', bis: jetzt() + SPAETER_MS }); zu() }

  async function antworten(an) {
    if (beschaeftigt || gesperrt) return; beschaeftigt = true;
    const knoepfe = schleier.querySelectorAll('button'); knoepfe.forEach(b => { b.disabled = true }); el('tdfMeldung').textContent = '';
    try {
      await window.Konto._anfrage('PUT', 'ich/trainingsdaten', { an, fassung: TD_FASSUNG });   // derselbe Weg wie der Profilschalter
      schreiben(konto, { fassung: TD_FASSUNG, antwort: an ? 'ja' : 'nein' });
      beschaeftigt = false; zu()
    } catch (e) {
      el('tdfMeldung').textContent = e && e.code === 409 ? Sprache.t('Der Text hat sich geändert. Bitte lade die Seite neu und lies ihn noch einmal.')
        : e && e.code === 429 ? Sprache.t('Zu viele Änderungen, bitte später noch einmal.') : Sprache.t('Das Speichern hat nicht geklappt. Du kannst es noch einmal versuchen oder später antworten.');
      knoepfe.forEach(b => { b.disabled = false }); beschaeftigt = false } }

  function sperren() {
    const knoepfe = schleier.querySelectorAll('button'); gesperrt = true; knoepfe.forEach(b => { b.disabled = true });
    sperreTimer = setTimeout(() => { gesperrt = false; knoepfe.forEach(b => { b.disabled = false }); el('tdfSpaeter').focus() }, SPERRE_MS) }

  function zeigen() {
    if (!schleier) {
      schleier = bauen();
      el('tdfJa').onclick = () => antworten(true); el('tdfNein').onclick = () => antworten(false);
      el('tdfSpaeter').onclick = spaeter; el('tdfZu').onclick = spaeter }
    el('tdfMeldung').textContent = ''; schleier.hidden = false;
    document.addEventListener('keydown', taste);
    sperren();
    el('tdfSpaeter').focus() }   // Fokus auf der neutralen Antwort: ein versehentliches Enter stimmt nie zu

  async function start() {
    const K = window.Konto;
    if (!K || !K.aktiv || document.getElementById('einst')) return;             // ohne Server, ohne Konto-Skript oder in einem Spiel: nie
    let ich = null; try { ich = await K.ich() } catch (e) {}
    if (!ich || !ich.konto || ich.geraet) return;                                // Gäste, Nicht-Angemeldete, gekoppelte Geräte
    konto = String(ich.konto);
    const vorher = lesen(konto);
    if (vorher && vorher.fassung === TD_FASSUNG && (vorher.antwort === 'nein' || vorher.antwort === 'ja')) return;   // spart den Abruf
    if (vorher && vorher.fassung === TD_FASSUNG && vorher.antwort === 'spaeter' && vorher.bis > jetzt()) return;
    let a = null; try { a = await K._anfrage('GET', 'ich/trainingsdaten') } catch (e) { return }   // Server nicht erreichbar: lieber nicht fragen
    if (!a || typeof a.an !== 'boolean' || !fragen(a, vorher)) return;
    setTimeout(zeigen, VERZOEGERUNG_MS) }

  window.TDFrage = { start, fragen, TD_FASSUNG, SPAETER_MS };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
