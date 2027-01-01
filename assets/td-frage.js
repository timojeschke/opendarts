// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: one-time question "Share training data?".
   Asks by itself only on the start page and game selection (index, checkout, scoring, party), never in a game. Only for logged-in users in their
   own login session (no guest, no paired device: there the API rejects the consent). The profile switch opens the same question when it is
   turned on. The text matches profil.html in content (#abTd).
   PUT /api/ich/trainingsdaten { an, fassung, fuer_konto }; a Yes needs the ticked age box and sends age_confirmed as well.
   fuer_konto is the account the question is asked for: with another one signed in meanwhile the API answers 412.
   Asks only if there is no decision yet for the current version (TD_FASSUNG, like api/trainingsdaten.py and profil.html).
   The API does not remember a "No" (No deletes the consent): No and Later are therefore stored per account and version in the browser (localStorage
   tjdarts.tdfrage.<konto>). "Later" asks again after 7 days at the earliest. An answer on another device is known to this device only
   when "Yes" was chosen there (the API then reports an=true). */
(function () {
  'use strict';
  if (window.TDFrage) return;
  // On pages without sprache.js everything stays German: fallback without a dictionary
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const TD_FASSUNG = 2;                       // same as api/trainingsdaten.py TD_FASSUNG and profil.html (tests/td-frage.test.mjs checks that)
  const SPAETER_MS = 7 * 24 * 3600 * 1000;    // "Later": after 7 days at the earliest
  const SPERRE_MS = 700;                      // after fade-in all answers are locked for a while: a random tap never agrees
  const VERZOEGERUNG_MS = 900;                // the page builds up calmly first
  const KEY = 'tjdarts.tdfrage.';

  const lesen = konto => { try { const o = JSON.parse(localStorage.getItem(KEY + konto) || 'null'); return o && typeof o === 'object' ? o : null } catch (e) { return null } };
  const schreiben = (konto, o) => { try { localStorage.setItem(KEY + konto, JSON.stringify(o)) } catch (e) {} };
  const jetzt = () => Date.now();
  // Yes or No for the current text: final, never asked again
  const entschieden = o => !!o && o.fassung === TD_FASSUNG && (o.antwort === 'nein' || o.antwort === 'ja');

  // Should we ask? a = consent according to the API (GET /ich/trainingsdaten), vorher = local entry
  function fragen(a, vorher) {
    if (a && a.an === true) return false;                                   // already agreed to the current version
    if (!vorher || vorher.fassung !== TD_FASSUNG) return true;              // never asked or old text
    if (entschieden(vorher)) return false;                                    // "ja" with an=false means: revoked in the profile, that too is a decision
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
    + '#tdfSchleier .alter{display:flex;align-items:center;gap:14px;min-height:44px;margin:16px 0 0;padding:14px 16px;border:1px solid var(--rot);font-family:inherit;font-weight:400;font-size:16px;letter-spacing:normal;line-height:1.4;color:var(--weiss);cursor:pointer}'
    + '#tdfSchleier .alter input{flex:none;appearance:none;-webkit-appearance:none;display:grid;place-content:center;width:28px;height:28px;margin:0;padding:0;border:1px solid;border-color:var(--rand,#7a7973)!important;border-radius:0;background:#14161a;color:var(--weiss);font-size:18px;line-height:1;cursor:pointer}'
    + '#tdfSchleier .alter input:checked{background:var(--rot)!important;border-color:var(--rot)!important} #tdfSchleier .alter input:checked::after{content:"\\2713"}'
    + '#tdfSchleier .alter input:focus-visible{outline:2px solid var(--rot-hell,#ff5a5f);outline-offset:3px}'
    + '#tdfSchleier .meldung{min-height:0;margin:12px 0 0;font-size:14px;line-height:1.5;color:var(--rot-hell)} #tdfSchleier .meldung:empty{display:none}'
    + '#tdfSchleier .knoepfe{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-top:20px}'
    + '#tdfSchleier .knoepfe button{min-height:56px;padding:0 16px;background:#14161a;border:1px solid var(--rand,#7a7973);color:var(--weiss);font-family:var(--zahl);font-size:21px;letter-spacing:2px;cursor:pointer;transition:transform .2s cubic-bezier(.22,1,.36,1),background-color .2s cubic-bezier(.22,1,.36,1),border-color .2s cubic-bezier(.22,1,.36,1)}'
    + '#tdfSchleier .knoepfe .rot{background:var(--rot);border-color:var(--rot)} @media (hover:hover) and (pointer:fine){#tdfSchleier .zu:hover{color:var(--weiss)}}'
    + '#tdfSchleier .knoepfe button:active{transform:scale(.97)!important} #tdfSchleier .knoepfe button:disabled{opacity:.5;cursor:default}'
    + '#tdfSchleier button:focus-visible{outline:2px solid var(--rot-hell,#ff5a5f);outline-offset:3px}'
    + '@media (max-width:520px){#tdfSchleier .knoepfe{grid-template-columns:1fr}#tdfSchleier .knoepfe .rot{order:1}#tdfSchleier h3{font-size:30px}}'
    + '@media (prefers-reduced-motion:reduce){#tdfSchleier .knoepfe button,#tdfSchleier .zu{transition:none}}'
    + '@media (prefers-reduced-transparency:reduce){#tdfSchleier{backdrop-filter:none;background:rgba(0,0,0,.92)}}';

  const h = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function bauen() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const s = document.createElement('div'); s.id = 'tdfSchleier'; s.hidden = true; s.setAttribute('data-dialog', ''); s.setAttribute('data-fang-eigen', '');
    const [titelVorn, titelEm] = Sprache.t('Trainingsdaten |teilen?').split('|');
    s.innerHTML = '<div class="dialog" data-dialog-box role="dialog" aria-modal="true" aria-labelledby="tdfT">'   // nosemgrep: javascript.browser.security.insecure-document-method, javascript.browser.security.insecure-innerhtml -- only fixed dictionary texts, each escaped by h()
      + '<div class="titel"><h3 id="tdfT"><span>' + h(titelVorn) + '<em>' + h(titelEm) + '</em></span></h3><button type="button" class="zu" id="tdfZu" aria-label="' + h(Sprache.t('Später fragen')) + '">×</button></div>'
      + '<div class="inhalt">'
      + '<p>' + h(Sprache.t('Bei deinen Würfen speichert die Seite die drei Kamerabilder des Boards und das Ergebnis. Damit trainieren wir eine eigene Dart-Erkennung. Auf den Bildern ist die Scheibe zu sehen, oft auch Hand, Arm oder der Raum davor. Steht jemand vor dem Board, ist auch diese Person zu sehen. Du kannst jederzeit widerrufen und alles löschen.')) + '</p>'
      + '<p class="fuss">' + h(Sprache.t('Deine Entscheidung änderst du jederzeit im Profil unter TRAININGSDATEN.')) + '</p>'
      + '<label class="alter" for="tdfAlter"><input type="checkbox" id="tdfAlter"><span>' + h(Sprache.t('Ich bin mindestens 16 Jahre alt, oder meine Eltern sind einverstanden.')) + '</span></label>'
      + '<div class="meldung" id="tdfMeldung" role="alert"></div>'
      + '<div class="knoepfe"><button type="button" class="rot" id="tdfJa">' + h(Sprache.t('JA, TEILEN')) + '</button><button type="button" id="tdfNein">' + h(Sprache.t('NEIN')) + '</button><button type="button" id="tdfSpaeter">' + h(Sprache.t('SPÄTER')) + '</button></div>'
      + '</div></div>';
    document.body.appendChild(s);
    return s }

  let schleier = null, konto = '', beschaeftigt = false, gesperrt = false, sperreTimer = 0, wartet = null;
  const el = id => document.getElementById(id);
  // status: what the API answered to a Yes or No, null when closed without an answer
  function zu(status) {
    clearTimeout(sperreTimer); if (schleier) Dialog.schliessen(schleier); document.removeEventListener('keydown', taste);
    const fertig = wartet; wartet = null; if (fertig) fertig(status) }
  function taste(e) { if (e.key === 'Escape') spaeter() }
  function spaeter() {
    if (beschaeftigt || gesperrt) return;
    if (!entschieden(lesen(konto))) schreiben(konto, { fassung: TD_FASSUNG, antwort: 'spaeter', bis: jetzt() + SPAETER_MS });
    zu(null) }

  async function antworten(an) {
    if (beschaeftigt || gesperrt) return;
    if (an && !el('tdfAlter').checked) { el('tdfMeldung').textContent = Sprache.t('Bitte setze zuerst den Haken.'); el('tdfAlter').focus(); return }
    beschaeftigt = true;
    const bedienung = schleier.querySelectorAll('button,input'); bedienung.forEach(b => { b.disabled = true }); el('tdfMeldung').textContent = '';
    try {
      const status = await window.Konto._anfrage('PUT', 'ich/trainingsdaten', an ? { an, fassung: TD_FASSUNG, age_confirmed: true, fuer_konto: konto } : { an, fassung: TD_FASSUNG, fuer_konto: konto });
      schreiben(konto, { fassung: TD_FASSUNG, antwort: an ? 'ja' : 'nein' });
      beschaeftigt = false; zu(status)
    } catch (e) {
      el('tdfMeldung').textContent = e && e.code === 412 ? Sprache.t('Inzwischen ist ein anderes Konto angemeldet. Bitte lade die Seite neu.')
        : e && e.code === 409 ? Sprache.t('Der Text hat sich geändert. Bitte lade die Seite neu und lies ihn noch einmal.')
        : e && e.code === 429 ? Sprache.t('Zu viele Änderungen, bitte später noch einmal.') : Sprache.t('Das Speichern hat nicht geklappt. Du kannst es noch einmal versuchen oder später antworten.');
      bedienung.forEach(b => { b.disabled = false }); beschaeftigt = false } }

  function sperren() {
    const bedienung = schleier.querySelectorAll('button,input'); gesperrt = true; bedienung.forEach(b => { b.disabled = true });
    sperreTimer = setTimeout(() => { gesperrt = false; bedienung.forEach(b => { b.disabled = false }); el('tdfSpaeter').focus({ preventScroll: true }) }, SPERRE_MS) }

  function zeigen() {
    if (!schleier) {
      schleier = bauen();
      el('tdfJa').onclick = () => antworten(true); el('tdfNein').onclick = () => antworten(false);
      el('tdfSpaeter').onclick = spaeter; el('tdfZu').onclick = spaeter;
      el('tdfAlter').onchange = () => { if (el('tdfAlter').checked) el('tdfMeldung').textContent = '' } }
    el('tdfAlter').checked = false; el('tdfMeldung').textContent = ''; Dialog.oeffnen(schleier);
    document.addEventListener('keydown', taste);
    sperren();
    el('tdfSpaeter').focus({ preventScroll: true }) }   // Focus on the neutral answer: an accidental Enter never agrees

  // Opened by the profile switch; resolves with what zu() reports
  const oeffnen = name => new Promise(fertig => { konto = String(name); wartet = fertig; zeigen() });
  // Consent withdrawn in the profile: a decision too, the question must not come back
  const widerrufen = name => schreiben(String(name), { fassung: TD_FASSUNG, antwort: 'nein' });

  async function start() {
    const K = window.Konto;
    // Never by itself: without a server, without the account script, inside a game, or in the profile (there the switch opens it)
    if (!K || !K.aktiv || document.getElementById('einst') || document.getElementById('tdSchalter')) return;
    let ich = null; try { ich = await K.ich() } catch (e) {}
    if (!ich || !ich.konto || ich.geraet) return;                                // Guests, users not logged in, paired devices
    konto = String(ich.konto);
    const vorher = lesen(konto);
    if (entschieden(vorher)) return;   // saves the query
    if (vorher && vorher.fassung === TD_FASSUNG && vorher.antwort === 'spaeter' && vorher.bis > jetzt()) return;
    let a = null; try { a = await K._anfrage('GET', 'ich/trainingsdaten') } catch (e) { return }   // Server not reachable: better not ask
    if (!a || typeof a.an !== 'boolean' || !fragen(a, vorher)) return;
    setTimeout(zeigen, VERZOEGERUNG_MS) }

  window.TDFrage = { start, fragen, oeffnen, widerrufen, TD_FASSUNG, SPAETER_MS };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
