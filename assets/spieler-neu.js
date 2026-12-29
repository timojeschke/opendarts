// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: "Spieler hinzufügen" in the games.
   SpielerNeu.oeffnen({ ohneKonto(), mitKonto(anzeigename, kontoname), online? }) first asks LOKAL or ONLINE.
   LOKAL without an account: only a name as before. LOKAL with an account: the fellow player scans the QR code with their own phone (page /gast)
   and confirms there themselves. Only then does their statistics run into their account (mitKonto receives the account name, not only the display name).
   The code is only in this page's memory, never in browser storage.
   ONLINE: online() jumps to the friend invitation (X01 only, false = not possible), otherwise a notice appears.
   Without a server (file://, start menu copy) there is no account: then ohneKonto() runs at once, without a window.
   Needs assets/vendor/qrcode.js (window.qrcode) and assets/konto.js (window.Konto). Foreign text (names) only via textContent. */
(function () {
  'use strict';
  if (window.SpielerNeu) return;
  // On pages without sprache.js (game pages) everything stays German: fallback without a dictionary
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const ABFRAGE_MS = 2000, ABFRAGE_LANG_MS = 8000, TAKT_MS = 1000, RAND = 4, QR_FEHLER = 'M', CODE_DAUER_S = 180;
  let offenesFenster = false;   // guard against a second dialog; cleared at once on close, the closing animation may still be running
  const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text != null) e.textContent = text; return e };

  const STIL = `
#snSchleier{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.8);backdrop-filter:blur(4px)}
#snSchleier *{box-sizing:border-box}
#snSchleier .sn-dialog{width:min(560px,100%);max-height:calc(100dvh - 32px);overflow:auto;background:var(--flaeche,#101215);border:1px solid var(--linie2,#3a3a3a);box-shadow:0 30px 80px rgba(0,0,0,.7);color:var(--weiss,#fff);font-family:var(--text,"Archivo",system-ui,sans-serif)}
#snSchleier .sn-titel{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 16px 16px 24px;background:#0c0d0f;border-bottom:1px solid var(--linie,#262626)}
#snSchleier h3{margin:0;font-family:var(--hl,"Barlow Condensed",Impact,sans-serif);font-weight:400;font-size:clamp(28px,7vw,36px);line-height:1;text-transform:uppercase}
#snSchleier h3 span{display:inline-block;transform:skewX(-9.4deg)} #snSchleier h3 em{font-style:normal;color:var(--rot,#e3242b)}
#snSchleier .sn-zu{flex:none;width:44px;height:44px;background:none;border:0;color:var(--grau,#b4b3ad);font-size:30px;line-height:1;cursor:pointer;transition:transform .12s var(--kurve),color .12s var(--kurve)}
@media (hover:hover) and (pointer:fine){#snSchleier .sn-zu:hover{color:var(--weiss,#fff)}}
#snSchleier .sn-inhalt{padding:20px 24px 24px}
#snSchleier .sn-segmente{display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--linie2,#3a3a3a)}
#snSchleier .sn-segmente button{min-height:52px;padding:0 12px;background:none;border:0;color:var(--grau,#b4b3ad);font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:24px;letter-spacing:2px;cursor:pointer;transition:transform .12s var(--kurve),background-color .12s var(--kurve),color .12s var(--kurve)}
#snSchleier .sn-segmente button+button{border-left:1px solid var(--linie2,#3a3a3a)}
@media (hover:hover) and (pointer:fine){#snSchleier .sn-segmente button:hover{color:var(--weiss,#fff)}}
#snSchleier .sn-segmente button.an{background:var(--rot,#e3242b);color:var(--weiss,#fff)}
#snSchleier .sn-wahl{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:20px}
#snSchleier .sn-kachel{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:6px;min-height:104px;padding:14px 16px;background:none;border:2px solid var(--weiss,#fff);color:var(--weiss,#fff);text-align:left;cursor:pointer;transition:transform .12s var(--kurve),background-color .18s var(--kurve),color .18s var(--kurve)}
#snSchleier .sn-kachel b{font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-weight:400;font-size:28px;letter-spacing:2px;line-height:1}
#snSchleier .sn-kachel small{font-size:13px;line-height:1.4;color:var(--grau,#b4b3ad)}
@media (hover:hover) and (pointer:fine){#snSchleier .sn-kachel:hover{background:var(--weiss,#fff);color:#0c0d0f}} @media (hover:hover) and (pointer:fine){#snSchleier .sn-kachel:hover small{color:#333}}
#snSchleier .sn-kachel.rot{background:var(--rot,#e3242b);border-color:var(--rot,#e3242b)} #snSchleier .sn-kachel.rot small{color:#fff}
@media (hover:hover) and (pointer:fine){#snSchleier .sn-kachel.rot:hover{background:#f0393f;border-color:#f0393f;color:#fff}}
#snSchleier .sn-text{margin:16px 0 0;font-size:14px;line-height:1.6;color:var(--grau,#b4b3ad)}
#snSchleier .sn-fehler{margin:16px 0 0;font-size:14px;line-height:1.5;color:var(--rot-hell,#ff6b70)}
#snSchleier .sn-qr{display:block;width:clamp(150px,30vh,260px);aspect-ratio:1;margin:14px auto 0;padding:8px;background:#fff}
#snSchleier .sn-qr svg{display:block;width:100%;height:100%}
#snSchleier .sn-code{margin:12px 0 0;padding:12px 0 8px;text-align:center;background:#0c0d0f;border:1px solid var(--linie2,#3a3a3a);font-family:var(--hl,"Barlow Condensed",Impact,sans-serif);font-size:clamp(34px,10vw,52px);line-height:1;letter-spacing:.1em;text-indent:.1em;white-space:nowrap;user-select:all}
#snSchleier .sn-code.aus{color:var(--grau2,#85847e);text-decoration:line-through}
#snSchleier .sn-zeit{min-height:30px;margin-top:8px;font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:22px;letter-spacing:2px;text-align:center;color:var(--grau,#b4b3ad)}
#snSchleier .sn-zeit.knapp{color:var(--rot-hell,#ff6b70)}
#snSchleier .sn-reihe{display:grid;grid-template-columns:1fr 1fr;margin-top:16px;border:1px solid var(--linie2,#3a3a3a)}
#snSchleier .sn-reihe.eins{grid-template-columns:1fr}
#snSchleier .sn-reihe button,#snSchleier .sn-reihe a{display:flex;align-items:center;justify-content:center;min-height:52px;padding:0 12px;background:none;border:0;color:var(--weiss,#fff);font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:22px;letter-spacing:2px;text-decoration:none;cursor:pointer;transition:transform .12s var(--kurve),background-color .18s var(--kurve)}
#snSchleier .sn-reihe>*+*{border-left:1px solid var(--linie2,#3a3a3a)}
@media (hover:hover) and (pointer:fine){#snSchleier .sn-reihe button:hover,#snSchleier .sn-reihe a:hover{background:#17191d}}
#snSchleier .sn-reihe .rot{background:var(--rot,#e3242b)}
#snSchleier button:active,#snSchleier .sn-reihe a:active{transform:scale(.985)}
#snSchleier button:focus{outline:none}
#snSchleier button:focus-visible,#snSchleier a:focus-visible{outline:2px solid var(--weiss,#fff);outline-offset:-4px}
#snSchleier [hidden]{display:none!important}
@media (max-width:520px){#snSchleier{padding:10px}#snSchleier .sn-inhalt{padding:16px}#snSchleier .sn-wahl{grid-template-columns:1fr}#snSchleier .sn-kachel{min-height:84px}}
@media (prefers-reduced-motion:reduce){#snSchleier *{transition:none!important}}`;

  // 9 digits in groups of 3: "123 456 789"
  const gruppiert = code => String(code || '').replace(/\D/g, '').replace(/(\d{3})(?=\d)/g, '$1 ');
  const zeitText = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const ABGEMELDET = () => Sprache.t('Abgemeldet – bitte neu anmelden'), ABGELAUFEN = () => Sprache.t('CODE ABGELAUFEN');
  const fehlerText = e => e.code === 401 ? Sprache.t('Du bist abgemeldet. Bitte melde dich neu an.') : e.code === 0 ? Sprache.t('Server nicht erreichbar. Bitte später nochmal.')
    : (e.message && !/^HTTP \d+$/.test(e.message) ? e.message : Sprache.t('Das hat nicht geklappt. Bitte später nochmal.'));

  // QR as SVG (one path, sharp at any size, black on white with a quiet zone). Returns null if the generator is missing.
  function qrZeichnen(text) {
    if (typeof window.qrcode !== 'function') return null;
    const qr = window.qrcode(0, QR_FEHLER); qr.addData(text); qr.make();
    const n = qr.getModuleCount(), NS = 'http://www.w3.org/2000/svg'; let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n;) {
      if (!qr.isDark(r, c)) { c++; continue }
      let l = 0; while (c + l < n && qr.isDark(r, c + l)) l++;
      d += `M${c + RAND} ${r + RAND}h${l}v1h-${l}z`; c += l }
    const svg = document.createElementNS(NS, 'svg'), g = n + 2 * RAND;
    svg.setAttribute('viewBox', `0 0 ${g} ${g}`); svg.setAttribute('shape-rendering', 'crispEdges'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', Sprache.t('QR-Code zum Mitspielen'));
    const pfad = document.createElementNS(NS, 'path'); pfad.setAttribute('d', d); pfad.setAttribute('fill', '#0c0d0f'); svg.appendChild(pfad);
    return svg }

  function oeffnen(opts) {
    opts = opts || {};
    const ohne = () => { if (typeof opts.ohneKonto === 'function') opts.ohneKonto() };
    if (!window.Konto || !Konto.aktiv) return ohne();            // no server, no account: as before
    if (offenesFenster) return; offenesFenster = true;

    if (!document.getElementById('snStil')) { const st = el('style'); st.id = 'snStil'; st.textContent = STIL; document.head.appendChild(st) }
    const schleier = el('div'); schleier.id = 'snSchleier'; schleier.setAttribute('data-dialog', ''); schleier.setAttribute('data-fang-eigen', '');
    const dlg = el('div', 'sn-dialog'); dlg.setAttribute('role', 'dialog'); dlg.setAttribute('data-dialog-box', ''); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-labelledby', 'snTitel');
    const titel = el('div', 'sn-titel'), h = el('h3'); h.id = 'snTitel'; const [titelVorn, titelEm] = Sprache.t('Spieler |hinzufügen').split('|'), hs = el('span', null, titelVorn); hs.appendChild(el('em', null, titelEm)); h.appendChild(hs);
    const zu = el('button', 'sn-zu', '×'); zu.type = 'button'; zu.setAttribute('aria-label', Sprache.t('Schließen')); titel.append(h, zu);
    const inhalt = el('div', 'sn-inhalt');
    const seg = el('div', 'sn-segmente'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', Sprache.t('Wo spielt der Mitspieler?'));
    const bLokal = el('button', 'an', Sprache.t('LOKAL')), bOnline = el('button', null, Sprache.t('ONLINE'));
    [bLokal, bOnline].forEach(b => { b.type = 'button'; b.setAttribute('role', 'radio') });
    seg.append(bLokal, bOnline);
    const pLokal = el('div'), pOnline = el('div'); pOnline.hidden = true;
    inhalt.append(seg, pLokal, pOnline); dlg.append(titel, inhalt); schleier.appendChild(dlg);

    let lauf = 0, timer = null, takt = null, offen = true;     // lauf: discard outdated answers after a new code or closing
    const stoppen = () => { lauf++; clearTimeout(timer); clearInterval(takt); timer = takt = null };
    // This dialog keeps its own Esc and Tab handling (tested in tests/spieler-neu.test.mjs); dialog-baustein.js adds inert, scroll lock and focus return.
    function schliessen() {
      if (!offen) return; offen = false; offenesFenster = false; stoppen();
      document.removeEventListener('keydown', taste, true); Dialog.schliessen(schleier, { entfernen: true }) }
    function taste(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); schliessen(); return }
      if (e.key !== 'Tab') return;
      const ziele = [...dlg.querySelectorAll('button,a[href]')].filter(x => !x.closest('[hidden]') && !x.disabled);
      if (!ziele.length) return;
      const erst = ziele[0], letzt = ziele[ziele.length - 1];
      if (!dlg.contains(document.activeElement)) { e.preventDefault(); erst.focus() }
      else if (e.shiftKey && document.activeElement === erst) { e.preventDefault(); letzt.focus() }
      else if (!e.shiftKey && document.activeElement === letzt) { e.preventDefault(); erst.focus() } }
    zu.onclick = schliessen;
    schleier.addEventListener('mousedown', e => { if (e.target === schleier) schliessen() });

    const kachel = (klasse, kopf, klein, fn) => { const b = el('button', 'sn-kachel' + (klasse ? ' ' + klasse : '')); b.type = 'button'; b.append(el('b', null, kopf), el('small', null, klein)); b.onclick = fn; return b };
    const reihe = (...kinder) => { const r = el('div', 'sn-reihe' + (kinder.length === 1 ? ' eins' : '')); r.append(...kinder); return r };
    const knopf = (text, fn, rot) => { const b = el('button', rot ? 'rot' : null, text); b.type = 'button'; b.onclick = fn; return b };

    // ---------- LOCAL ----------
    function lokalWahl() {
      stoppen(); pLokal.textContent = '';
      const wahl = el('div', 'sn-wahl');
      const a = kachel('', Sprache.t('OHNE KONTO'), Sprache.t('Nur ein Name, wie bisher.'), () => { schliessen(); ohne() });
      const b = kachel('rot', Sprache.t('MIT KONTO'), Sprache.t('Der Mitspieler scannt einen QR-Code. Seine Statistik läuft in sein Konto.'), codeAnsicht);
      wahl.append(a, b); pLokal.appendChild(wahl); a.focus() }

    function hinweisAnmelden() {
      stoppen(); pLokal.textContent = '';
      const a = el('a', null, Sprache.t('ANMELDEN')); a.href = Konto.loginLink();
      pLokal.append(el('p', 'sn-text', Sprache.t('Für Mitspieler mit Konto musst du selbst angemeldet sein.')), reihe(knopf(Sprache.t('ZURÜCK'), lokalWahl), a)); a.focus() }

    function fehlerAnsicht(text) {
      stoppen(); pLokal.textContent = '';
      const f = el('div', 'sn-fehler', text); f.setAttribute('role', 'alert');
      const nochmal = knopf(Sprache.t('NOCHMAL'), codeAnsicht, true);
      pLokal.append(f, reihe(knopf(Sprache.t('ZURÜCK'), lokalWahl), nochmal)); nochmal.focus() }

    async function codeAnsicht() {
      stoppen(); const mein = lauf; pLokal.textContent = '';
      pLokal.appendChild(el('p', 'sn-text', Sprache.t('Wird vorbereitet …')));
      const ich = await Konto.ich();          // never throws: null on 401, the cache on a network error
      if (mein !== lauf || !offen) return;
      if (!ich || !ich.konto) return hinweisAnmelden();
      let j; try { j = await Konto.gast.code() } catch (e) { if (mein === lauf && offen) fehlerAnsicht(fehlerText(e)); return }
      if (mein !== lauf || !offen) return;
      const code = String(j && j.code || '').replace(/\D/g, ''); if (!code) return fehlerAnsicht(fehlerText({}));
      const ende = Date.now() + (+j.gueltig_s > 0 ? +j.gueltig_s : CODE_DAUER_S) * 1000;
      pLokal.textContent = '';
      const qr = el('div', 'sn-qr'); let svg = null, qrFehler = false; try { svg = qrZeichnen(`${location.origin}/gast#c=${code}`) } catch (e) { qrFehler = true }   // QR generator broken: the code to type in remains
      if (svg) qr.appendChild(svg); else qr.hidden = true;
      const kopf = el('p', 'sn-text', qrFehler ? Sprache.t('Der QR-Code lässt sich nicht zeichnen. Dein Mitspieler tippt den Code unten ein.') : Sprache.t('Dein Mitspieler scannt den Code mit seinem Handy und tippt auf MITSPIELEN.'));
      const codeFeld = el('div', 'sn-code', gruppiert(code)), zeit = el('div', 'sn-zeit'); zeit.setAttribute('role', 'timer');
      const fuss = el('p', 'sn-text', Sprache.t('Ohne Kamera: {host}/gast öffnen, Code eintippen.', { host: location.host }));
      const neu = knopf(Sprache.t('NEUER CODE'), codeAnsicht, true), zurueck = knopf(Sprache.t('ZURÜCK'), lokalWahl), knoepfe = reihe(zurueck, neu);
      neu.hidden = true; knoepfe.classList.add('eins');
      pLokal.append(kopf, qr, codeFeld, zeit, fuss, knoepfe); zurueck.focus();

      const beenden = text => { stoppen(); codeFeld.classList.add('aus'); qr.hidden = true; neu.hidden = false; knoepfe.classList.remove('eins');
        zeit.textContent = text; zeit.classList.add('knapp'); neu.focus() };
      // One last query before expiry: the guest may have accepted in the last seconds.
      const letzteChance = async () => {
        stoppen(); const id = lauf; let s = null; zeit.textContent = '…';
        try { s = await Konto.gast.status() } catch (e) { if (id !== lauf || !offen) return; if (e.code === 401) return beenden(ABGEMELDET()) }   // other errors: the code counts as expired
        if (id !== lauf || !offen) return;
        if (s && s.gast) return gastUebernehmen(s);
        beenden(ABGELAUFEN()) };
      const tick = () => {
        if (mein !== lauf || !offen) return;       // late tick after stop or closing
        const rest = Math.max(0, Math.ceil((ende - Date.now()) / 1000));
        if (!rest) return letzteChance();
        zeit.textContent = Sprache.t('GÜLTIG NOCH {zeit}', { zeit: zeitText(rest) }); zeit.classList.toggle('knapp', rest <= 30) };
      const abfragen = async () => {
        timer = null; const id = lauf; let s = null, pause = ABFRAGE_MS;
        try { s = await Konto.gast.status() } catch (e) {
          if (id !== lauf || !offen) return;
          if (e.code === 401) return beenden(ABGEMELDET());
          if (e.code === 404) return beenden(ABGELAUFEN());
          if (e.code === 429) pause = ABFRAGE_LANG_MS;      // Server throttles: ask less often, do not give up
          /* other errors (network, 5xx) are temporary: next attempt, letzteChance decides at the end */ }
        if (id !== lauf || !offen) return;
        if (s && s.gast) return gastUebernehmen(s);
        timer = setTimeout(abfragen, pause) };
      tick(); takt = setInterval(tick, TAKT_MS); timer = setTimeout(abfragen, ABFRAGE_MS) }

    // Fellow player accepted: have the player created (with account name). If the account list could not be loaded, the window stays with a warning.
    async function gastUebernehmen(s) {
      stoppen(); const g = s.gast || {}, konto = String(g.name || '').trim(), anzeige = String(g.anzeigename || konto).trim();
      if (!konto) return fehlerAnsicht(fehlerText({}));
      const mitKonto = () => { if (typeof opts.mitKonto === 'function') opts.mitKonto(anzeige, konto) };
      if (!s.kontenFehler) { schliessen(); return mitKonto() }
      mitKonto(); pLokal.textContent = '';
      const w = el('div', 'sn-fehler', Sprache.t('{name} spielt mit. Die Kontenliste ließ sich nicht laden. Die Statistik wird zugeordnet, sobald die Verbindung wieder steht.', { name: anzeige })); w.setAttribute('role', 'alert'); w.setAttribute('data-t-aus', '');   // contains the name of the fellow player
      const ok = knopf(Sprache.t('OK'), schliessen, true); pLokal.append(w, reihe(ok)); ok.focus() }

    // ---------- ONLINE ----------
    function onlineAnsicht() {
      stoppen(); pOnline.textContent = '';
      if (typeof opts.online === 'function') {
        let ok = false; try { ok = opts.online() !== false } catch (e) { ok = false }   // Error in the caller = online not possible: notice instead of a crash
        if (ok) return schliessen();
        const a = el('a', null, Sprache.t('ZUM PROFIL')); a.href = '/profil';
        pOnline.append(el('p', 'sn-text', Sprache.t('Online einladen kannst du nur Freunde, und nur wenn du angemeldet bist. Deine Freunde verwaltest du im Profil.')), reihe(a)); return a.focus() }
      const a = el('a', null, Sprache.t('ZU X01')); a.href = '/x01';
      pOnline.append(el('p', 'sn-text', Sprache.t('Online gibt es bisher bei X01.')), reihe(a)); a.focus() }

    function tab(online) {
      bLokal.classList.toggle('an', !online); bOnline.classList.toggle('an', online);
      bLokal.setAttribute('aria-checked', String(!online)); bOnline.setAttribute('aria-checked', String(online));
      pLokal.hidden = online; pOnline.hidden = !online;
      if (online) onlineAnsicht(); else lokalWahl() }
    bLokal.onclick = () => { if (!bLokal.classList.contains('an')) tab(false) };
    bOnline.onclick = () => { if (!bOnline.classList.contains('an')) tab(true) };

    document.addEventListener('keydown', taste, true);
    document.body.appendChild(schleier);
    tab(false);
    Dialog.oeffnen(schleier) }

  window.SpielerNeu = { oeffnen };
})();
