// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: „Spieler hinzufügen“ in den Spielen.
   SpielerNeu.oeffnen({ ohneKonto(), mitKonto(anzeigename, kontoname), online? }) fragt zuerst LOKAL oder ONLINE.
   LOKAL ohne Konto: wie bisher nur ein Name. LOKAL mit Konto: Der Mitspieler scannt den QR-Code mit seinem eigenen Handy (Seite /gast)
   und bestätigt dort selbst. Erst dann läuft seine Statistik in sein Konto (mitKonto bekommt den Kontonamen, nicht nur den Anzeigenamen).
   Der Code steht nur im Speicher dieser Seite, nie im Browser-Speicher.
   ONLINE: online() springt zur Freundes-Einladung (nur X01, false = nicht möglich), sonst steht ein Hinweis da.
   Ohne Server (file://, Startmenü-Kopie) gibt es kein Konto: dann läuft ohneKonto() sofort, ohne Fenster.
   Braucht assets/vendor/qrcode.js (window.qrcode) und assets/konto.js (window.Konto). Fremdtext (Namen) nur per textContent. */
(function () {
  'use strict';
  if (window.SpielerNeu) return;
  // Auf Seiten ohne sprache.js (Spielseiten) bleibt alles deutsch: Rückfall ohne Wörterbuch
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const ABFRAGE_MS = 2000, ABFRAGE_LANG_MS = 8000, TAKT_MS = 1000, RAND = 4, QR_FEHLER = 'M', CODE_DAUER_S = 180;
  const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text != null) e.textContent = text; return e };

  const STIL = `
#snSchleier{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.8);backdrop-filter:blur(4px)}
#snSchleier *{box-sizing:border-box}
#snSchleier .sn-dialog{width:min(560px,100%);max-height:calc(100dvh - 32px);overflow:auto;background:var(--flaeche,#101215);border:1px solid var(--linie2,#3a3a3a);box-shadow:0 30px 80px rgba(0,0,0,.7);color:var(--weiss,#fff);font-family:var(--text,"Archivo",system-ui,sans-serif)}
#snSchleier .sn-titel{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 16px 16px 24px;background:#0c0d0f;border-bottom:1px solid var(--linie,#262626)}
#snSchleier h3{margin:0;font-family:var(--hl,"Barlow Condensed",Impact,sans-serif);font-weight:400;font-size:clamp(28px,7vw,36px);line-height:1;text-transform:uppercase}
#snSchleier h3 span{display:inline-block;transform:skewX(-9.4deg)} #snSchleier h3 em{font-style:normal;color:var(--rot,#e3242b)}
#snSchleier .sn-zu{flex:none;width:44px;height:44px;background:none;border:0;color:var(--grau,#b4b3ad);font-size:30px;line-height:1;cursor:pointer;transition:transform .12s ease-out,color .12s}
#snSchleier .sn-zu:hover{color:var(--weiss,#fff)}
#snSchleier .sn-inhalt{padding:20px 24px 24px}
#snSchleier .sn-segmente{display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--linie2,#3a3a3a)}
#snSchleier .sn-segmente button{min-height:52px;padding:0 12px;background:none;border:0;color:var(--grau,#b4b3ad);font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:24px;letter-spacing:2px;cursor:pointer;transition:transform .12s ease-out,background-color .12s,color .12s}
#snSchleier .sn-segmente button+button{border-left:1px solid var(--linie2,#3a3a3a)}
#snSchleier .sn-segmente button:hover{color:var(--weiss,#fff)}
#snSchleier .sn-segmente button.an{background:var(--rot,#e3242b);color:var(--weiss,#fff)}
#snSchleier .sn-wahl{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:20px}
#snSchleier .sn-kachel{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:6px;min-height:104px;padding:14px 16px;background:none;border:2px solid var(--weiss,#fff);color:var(--weiss,#fff);text-align:left;cursor:pointer;transition:transform .12s ease-out,background-color .18s,color .18s}
#snSchleier .sn-kachel b{font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-weight:400;font-size:28px;letter-spacing:2px;line-height:1}
#snSchleier .sn-kachel small{font-size:13px;line-height:1.4;color:var(--grau,#b4b3ad)}
#snSchleier .sn-kachel:hover{background:var(--weiss,#fff);color:#0c0d0f} #snSchleier .sn-kachel:hover small{color:#333}
#snSchleier .sn-kachel.rot{background:var(--rot,#e3242b);border-color:var(--rot,#e3242b)} #snSchleier .sn-kachel.rot small{color:#fff}
#snSchleier .sn-kachel.rot:hover{background:#f0393f;border-color:#f0393f;color:#fff}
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
#snSchleier .sn-reihe button,#snSchleier .sn-reihe a{display:flex;align-items:center;justify-content:center;min-height:52px;padding:0 12px;background:none;border:0;color:var(--weiss,#fff);font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:22px;letter-spacing:2px;text-decoration:none;cursor:pointer;transition:transform .12s ease-out,background-color .18s}
#snSchleier .sn-reihe>*+*{border-left:1px solid var(--linie2,#3a3a3a)}
#snSchleier .sn-reihe button:hover,#snSchleier .sn-reihe a:hover{background:#17191d}
#snSchleier .sn-reihe .rot{background:var(--rot,#e3242b)} #snSchleier .sn-reihe .rot:hover{background:#f0393f}
#snSchleier button:active,#snSchleier .sn-reihe a:active{transform:scale(.985)}
#snSchleier button:focus{outline:none}
#snSchleier button:focus-visible,#snSchleier a:focus-visible{outline:2px solid var(--weiss,#fff);outline-offset:-4px}
#snSchleier [hidden]{display:none!important}
@media (max-width:520px){#snSchleier{padding:10px}#snSchleier .sn-inhalt{padding:16px}#snSchleier .sn-wahl{grid-template-columns:1fr}#snSchleier .sn-kachel{min-height:84px}}
@media (prefers-reduced-motion:reduce){#snSchleier *{transition:none!important}}`;

  // 9 Ziffern in 3er-Gruppen: „123 456 789“
  const gruppiert = code => String(code || '').replace(/\D/g, '').replace(/(\d{3})(?=\d)/g, '$1 ');
  const zeitText = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const ABGEMELDET = () => Sprache.t('Abgemeldet – bitte neu anmelden'), ABGELAUFEN = () => Sprache.t('CODE ABGELAUFEN');
  const fehlerText = e => e.code === 401 ? Sprache.t('Du bist abgemeldet. Bitte melde dich neu an.') : e.code === 0 ? Sprache.t('Server nicht erreichbar. Bitte später nochmal.')
    : (e.message && !/^HTTP \d+$/.test(e.message) ? e.message : Sprache.t('Das hat nicht geklappt. Bitte später nochmal.'));

  // QR als SVG (ein Pfad, scharf in jeder Größe, schwarz auf weiß mit Ruhezone). Gibt null zurück, wenn der Erzeuger fehlt.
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
    if (!window.Konto || !Konto.aktiv) return ohne();            // kein Server, kein Konto: wie bisher
    if (document.getElementById('snSchleier')) return;

    const zuvor = document.activeElement;
    if (!document.getElementById('snStil')) { const st = el('style'); st.id = 'snStil'; st.textContent = STIL; document.head.appendChild(st) }
    const schleier = el('div'); schleier.id = 'snSchleier';
    const dlg = el('div', 'sn-dialog'); dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-labelledby', 'snTitel');
    const titel = el('div', 'sn-titel'), h = el('h3'); h.id = 'snTitel'; const [titelVorn, titelEm] = Sprache.t('Spieler |hinzufügen').split('|'), hs = el('span', null, titelVorn); hs.appendChild(el('em', null, titelEm)); h.appendChild(hs);
    const zu = el('button', 'sn-zu', '×'); zu.type = 'button'; zu.setAttribute('aria-label', Sprache.t('Schließen')); titel.append(h, zu);
    const inhalt = el('div', 'sn-inhalt');
    const seg = el('div', 'sn-segmente'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', Sprache.t('Wo spielt der Mitspieler?'));
    const bLokal = el('button', 'an', Sprache.t('LOKAL')), bOnline = el('button', null, Sprache.t('ONLINE'));
    [bLokal, bOnline].forEach(b => { b.type = 'button'; b.setAttribute('role', 'radio') });
    seg.append(bLokal, bOnline);
    const pLokal = el('div'), pOnline = el('div'); pOnline.hidden = true;
    inhalt.append(seg, pLokal, pOnline); dlg.append(titel, inhalt); schleier.appendChild(dlg);

    let lauf = 0, timer = null, takt = null, offen = true;     // lauf: veraltete Antworten nach neuem Code oder Schließen verwerfen
    const stoppen = () => { lauf++; clearTimeout(timer); clearInterval(takt); timer = takt = null };
    function schliessen() {
      if (!offen) return; offen = false; stoppen();
      document.removeEventListener('keydown', taste, true); schleier.remove();
      if (zuvor && zuvor.focus && document.contains(zuvor)) try { zuvor.focus({ preventScroll: true }) } catch (e) {} }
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

    // ---------- LOKAL ----------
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
      const ich = await Konto.ich();          // wirft nie: bei 401 null, bei Netzfehler der Zwischenspeicher
      if (mein !== lauf || !offen) return;
      if (!ich || !ich.konto) return hinweisAnmelden();
      let j; try { j = await Konto.gast.code() } catch (e) { if (mein === lauf && offen) fehlerAnsicht(fehlerText(e)); return }
      if (mein !== lauf || !offen) return;
      const code = String(j && j.code || '').replace(/\D/g, ''); if (!code) return fehlerAnsicht(fehlerText({}));
      const ende = Date.now() + (+j.gueltig_s > 0 ? +j.gueltig_s : CODE_DAUER_S) * 1000;
      pLokal.textContent = '';
      const qr = el('div', 'sn-qr'); let svg = null, qrFehler = false; try { svg = qrZeichnen(`${location.origin}/gast#c=${code}`) } catch (e) { qrFehler = true }   // QR-Erzeuger kaputt: Code zum Eintippen bleibt
      if (svg) qr.appendChild(svg); else qr.hidden = true;
      const kopf = el('p', 'sn-text', qrFehler ? Sprache.t('Der QR-Code lässt sich nicht zeichnen. Dein Mitspieler tippt den Code unten ein.') : Sprache.t('Dein Mitspieler scannt den Code mit seinem Handy und tippt auf MITSPIELEN.'));
      const codeFeld = el('div', 'sn-code', gruppiert(code)), zeit = el('div', 'sn-zeit'); zeit.setAttribute('role', 'timer');
      const fuss = el('p', 'sn-text', Sprache.t('Ohne Kamera: {host}/gast öffnen, Code eintippen.', { host: location.host }));
      const neu = knopf(Sprache.t('NEUER CODE'), codeAnsicht, true), zurueck = knopf(Sprache.t('ZURÜCK'), lokalWahl), knoepfe = reihe(zurueck, neu);
      neu.hidden = true; knoepfe.classList.add('eins');
      pLokal.append(kopf, qr, codeFeld, zeit, fuss, knoepfe); zurueck.focus();

      const beenden = text => { stoppen(); codeFeld.classList.add('aus'); qr.hidden = true; neu.hidden = false; knoepfe.classList.remove('eins');
        zeit.textContent = text; zeit.classList.add('knapp'); neu.focus() };
      // Eine letzte Abfrage vor dem Ablauf: Der Gast kann in den letzten Sekunden angenommen haben.
      const letzteChance = async () => {
        stoppen(); const id = lauf; let s = null; zeit.textContent = '…';
        try { s = await Konto.gast.status() } catch (e) { if (id !== lauf || !offen) return; if (e.code === 401) return beenden(ABGEMELDET()) }   // andere Fehler: Code gilt als abgelaufen
        if (id !== lauf || !offen) return;
        if (s && s.gast) return gastUebernehmen(s);
        beenden(ABGELAUFEN()) };
      const tick = () => {
        if (mein !== lauf || !offen) return;       // später Takt nach Stopp oder Schließen
        const rest = Math.max(0, Math.ceil((ende - Date.now()) / 1000));
        if (!rest) return letzteChance();
        zeit.textContent = Sprache.t('GÜLTIG NOCH {zeit}', { zeit: zeitText(rest) }); zeit.classList.toggle('knapp', rest <= 30) };
      const abfragen = async () => {
        timer = null; const id = lauf; let s = null, pause = ABFRAGE_MS;
        try { s = await Konto.gast.status() } catch (e) {
          if (id !== lauf || !offen) return;
          if (e.code === 401) return beenden(ABGEMELDET());
          if (e.code === 404) return beenden(ABGELAUFEN());
          if (e.code === 429) pause = ABFRAGE_LANG_MS;      // Server bremst: seltener fragen, nicht aufgeben
          /* übrige Fehler (Netz, 5xx) sind vorübergehend: nächster Versuch, am Ende entscheidet letzteChance */ }
        if (id !== lauf || !offen) return;
        if (s && s.gast) return gastUebernehmen(s);
        timer = setTimeout(abfragen, pause) };
      tick(); takt = setInterval(tick, TAKT_MS); timer = setTimeout(abfragen, ABFRAGE_MS) }

    // Mitspieler hat angenommen: Spieler anlegen lassen (mit Kontoname). Konnte die Kontenliste nicht geladen werden, bleibt das Fenster mit Warnung stehen.
    async function gastUebernehmen(s) {
      stoppen(); const g = s.gast || {}, konto = String(g.name || '').trim(), anzeige = String(g.anzeigename || konto).trim();
      if (!konto) return fehlerAnsicht(fehlerText({}));
      const mitKonto = () => { if (typeof opts.mitKonto === 'function') opts.mitKonto(anzeige, konto) };
      if (!s.kontenFehler) { schliessen(); return mitKonto() }
      mitKonto(); pLokal.textContent = '';
      const w = el('div', 'sn-fehler', Sprache.t('{name} spielt mit. Die Kontenliste ließ sich nicht laden. Die Statistik wird zugeordnet, sobald die Verbindung wieder steht.', { name: anzeige })); w.setAttribute('role', 'alert'); w.setAttribute('data-t-aus', '');   // enthält den Namen des Mitspielers
      const ok = knopf(Sprache.t('OK'), schliessen, true); pLokal.append(w, reihe(ok)); ok.focus() }

    // ---------- ONLINE ----------
    function onlineAnsicht() {
      stoppen(); pOnline.textContent = '';
      if (typeof opts.online === 'function') {
        let ok = false; try { ok = opts.online() !== false } catch (e) { ok = false }   // Fehler im Aufrufer = Online nicht möglich: Hinweis statt Absturz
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
    tab(false) }

  window.SpielerNeu = { oeffnen };
})();
