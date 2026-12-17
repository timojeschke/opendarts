// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: Online-Einladungen (Version 1: X01).
   - Fragt alle 15 s /api/online/offen ab (nur angemeldet, nicht unter file://) und zeigt eingehende Einladungen
     als Fenster „EINLADUNG VON …“ mit ANNEHMEN / ABLEHNEN. Annehmen öffnet /x01?online=<id>.
   - Online.einladen(konto, einstellungen) lädt ein und zeigt ein Warte-Fenster mit ABBRECHEN, bis der Gegner annimmt.
   Keine fremden Daten: nur Anzeigename des Gegners. Alle Texte werden escaped. */
(function () {
  'use strict';
  if (window.Online) return;
  // Auf Seiten ohne sprache.js bleibt alles deutsch: Rückfall ohne Wörterbuch
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const AKTIV = /^https?:$/.test(location.protocol);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function api(methode, pfad, daten) {
    const init = { method: methode, credentials: 'same-origin', cache: 'no-store', redirect: 'manual', headers: { Accept: 'application/json', 'X-Sprache': Sprache.aktuell === 'en' ? 'en' : 'de' } };
    if (daten !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(daten) }
    let r; try { r = await fetch('/api/online/' + pfad, init) } catch (e) { const x = new Error('netz'); x.code = 0; throw x }
    const j = await r.json().catch(() => null);
    if (!r.ok) { const x = new Error(j && j.fehler || ('HTTP ' + r.status)); x.code = r.status; throw x }
    return j }
  const OUT = { double: Sprache.t('DOUBLE-OUT'), master: Sprache.t('MASTER-OUT'), single: Sprache.t('SINGLE-OUT') };
  const format = e => e ? `${e.start} ${OUT[e.out] || ''}${e.inn === 'double' ? ' · ' + Sprache.t('DOUBLE-IN') : ''} · ${+e.sets ? Sprache.t('FIRST TO {sets} SETS · JE {legs} LEGS', { sets: e.sets, legs: e.legs }) : +e.legs === 1 ? Sprache.t('FIRST TO {legs} LEG', { legs: e.legs }) : Sprache.t('FIRST TO {legs} LEGS', { legs: e.legs })}` : '';
  // Titel „Wort <span>…</span>“: der Schlüssel trägt beide Teile, getrennt durch |; Platzhalterwerte kommen schon maskiert herein
  const titel = text => { const i = text.indexOf('|'); return i < 0 ? `<span>${text}</span>` : `<span>${text.slice(0, i)}</span> ${text.slice(i + 1)}` };   // nur das erste | trennt: Namen dürfen eines enthalten

  // ---------- Fenster ----------
  const st = document.createElement('style');
  st.textContent = `
#onlDlg{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.72);padding:16px}
#onlDlg.an{display:flex}
#onlDlg .o-box{width:min(520px,100%);background:#0d0d0d;border:1px solid #2a2a2a;box-shadow:0 30px 80px rgba(0,0,0,.6)}
#onlDlg .o-kopf{padding:18px 22px;background:#0c0d0f;border-bottom:3px solid #e3242b}
#onlDlg h2{margin:0;font-family:"Barlow Condensed",Impact,sans-serif;font-weight:400;font-size:34px;line-height:1;text-transform:uppercase;color:#fff;transform:skewX(-9.4deg)}
#onlDlg h2 span{color:#e3242b}
#onlDlg .o-inhalt{padding:18px 22px 22px}
#onlDlg .o-name{font-family:"Barlow Condensed",Impact,sans-serif;font-size:30px;color:#fff;text-transform:uppercase;transform:skewX(-9.4deg);display:inline-block}
#onlDlg .o-text{font:600 13px/1.5 "Archivo",sans-serif;color:#a8a8a8;margin:8px 0 16px;letter-spacing:.5px}
#onlDlg .o-knoepfe{display:grid;grid-template-columns:1fr 1fr;border:1px solid #2a2a2a}
#onlDlg .o-knoepfe.eins{grid-template-columns:1fr}
#onlDlg button{min-height:56px;font-family:"Barlow Condensed",Impact,sans-serif;font-size:22px;letter-spacing:2px;color:#fff;background:transparent;border:0;cursor:pointer;transition:transform .12s ease-out,background-color .18s}
#onlDlg button+button{border-left:1px solid #2a2a2a}
@media (hover:hover) and (pointer:fine){#onlDlg button:hover{background:#17191d}} #onlDlg button:active{transform:scale(.985)}
#onlDlg button.rot{background:#e3242b} @media (hover:hover) and (pointer:fine){#onlDlg button.rot:hover{background:#f0393f}}
#onlDlg .o-warte{display:block;width:54px;height:54px;margin:4px auto 14px;border-radius:50%;background:conic-gradient(#e3242b 0 20%,transparent 0 25%,#0f7a3e 0 45%,transparent 0 50%,#e3242b 0 70%,transparent 0 75%,#0f7a3e 0 95%,transparent 0);-webkit-mask:radial-gradient(circle,transparent 55%,#0c0d0f 57%);mask:radial-gradient(circle,transparent 55%,#0c0d0f 57%);animation:onlDreh 1.1s linear infinite}
@keyframes onlDreh{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){#onlDlg .o-warte{animation-duration:4s}}`;
  document.head.appendChild(st);
  let dlg = null, offenId = null;
  function fenster(html) {
    if (!dlg) { dlg = document.createElement('div'); dlg.id = 'onlDlg'; dlg.setAttribute('role', 'dialog'); document.body.appendChild(dlg) }
    dlg.innerHTML = `<div class="o-box">${html}</div>`; dlg.classList.add('an'); return dlg }
  function zu() { if (dlg) dlg.classList.remove('an'); offenId = null }
  const zumMatch = id => { try { window.verlassenFrei && window.verlassenFrei() } catch (e) {} location.href = '/x01?online=' + encodeURIComponent(id) };

  // ---------- Eingehende Einladungen ----------
  const abgelehnt = new Set();
  async function pruefen() {
    if (document.hidden || offenId) return;
    let j; try { j = await api('GET', 'offen') } catch (e) { return }
    const ein = (j.eingehend || []).find(x => !abgelehnt.has(x.id));
    if (!ein) return;
    // Mitten in einem eigenen Online-Match keine fremden Fenster
    if (window.ONLINE && window.ONLINE.aktiv) return;
    offenId = ein.id;
    const d = fenster(`<div class="o-kopf"><h2>${titel(Sprache.t('Einladung|zum Match'))}</h2></div>
      <div class="o-inhalt"><div class="o-name" data-t-aus>${esc(ein.von.anzeigename)}</div>
      <div class="o-text">${esc(Sprache.t('MATCH X01'))} · ${esc(format(ein.einstellungen))}<br>${esc(Sprache.t('Ihr spielt jeder an seinem eigenen Board.'))}</div>
      <div class="o-knoepfe"><button type="button" class="o-nein">${esc(Sprache.t('ABLEHNEN'))}</button><button type="button" class="rot o-ja">${esc(Sprache.t('ANNEHMEN'))}</button></div></div>`);
    d.querySelector('.o-nein').onclick = async () => { abgelehnt.add(ein.id); zu(); try { await api('POST', ein.id + '/ablehnen', {}) } catch (e) {} };
    d.querySelector('.o-ja').onclick = async () => {
      try { await api('POST', ein.id + '/annehmen', {}); zumMatch(ein.id) }
      catch (e) { fenster(`<div class="o-kopf"><h2>${titel(Sprache.t('Geht|nicht mehr'))}</h2></div><div class="o-inhalt"><div class="o-text">${esc(Sprache.t('Die Einladung ist abgelaufen oder wurde zurückgezogen.'))}</div><div class="o-knoepfe eins"><button type="button" class="o-ok">${esc(Sprache.t('OK'))}</button></div></div>`).querySelector('.o-ok').onclick = zu }
    } }

  // ---------- Selbst einladen ----------
  async function einladen(konto, anzeigename, einstellungen) {
    let m;
    try { m = await api('POST', 'einladen', { an: konto, einstellungen }) }
    catch (e) { fenster(`<div class="o-kopf"><h2>${titel(Sprache.t('Einladung|fehlgeschlagen'))}</h2></div><div class="o-inhalt"><div class="o-text">${esc(e.code === 401 ? Sprache.t('Bitte zuerst anmelden.') : e.message)}</div><div class="o-knoepfe eins"><button type="button" class="o-ok">${esc(Sprache.t('OK'))}</button></div></div>`).querySelector('.o-ok').onclick = zu; return }
    offenId = m.id;
    const d = fenster(`<div class="o-kopf"><h2 data-t-aus>${titel(Sprache.t('Warte|auf {name}', { name: esc(anzeigename) }))}</h2></div>
      <div class="o-inhalt"><i class="o-warte"></i><div class="o-text">${esc(Sprache.t('MATCH X01'))} · ${esc(format(m.einstellungen))}<br>${esc(Sprache.t('Die Einladung gilt 10 Minuten.'))}</div>
      <div class="o-knoepfe eins"><button type="button" class="o-ab">${esc(Sprache.t('ABBRECHEN'))}</button></div></div>`);
    let aktiv = true, seit = m.ereignis_nr || 0;
    d.querySelector('.o-ab').onclick = async () => { aktiv = false; zu(); try { await api('POST', m.id + '/ablehnen', {}) } catch (e) {} };
    while (aktiv) {
      let j; try { j = await api('GET', `${m.id}/ereignisse?seit=${seit}`) } catch (e) { await new Promise(r => setTimeout(r, 3000)); continue }
      for (const ev of j.ereignisse || []) { seit = ev.nr;
        if (ev.art === 'start') { aktiv = false; zumMatch(m.id); return }
        if (['abgelehnt', 'abgelaufen', 'zurueckgezogen'].includes(ev.art)) { aktiv = false;
          fenster(`<div class="o-kopf"><h2><span>${esc(ev.art === 'abgelehnt' ? Sprache.t('Abgelehnt') : Sprache.t('Abgelaufen'))}</span>.</h2></div><div class="o-inhalt"><div class="o-text" data-t-aus>${esc(Sprache.t('{name} spielt gerade nicht mit.', { name: anzeigename }))}</div><div class="o-knoepfe eins"><button type="button" class="o-ok">${esc(Sprache.t('OK'))}</button></div></div>`).querySelector('.o-ok').onclick = zu; return } } } }

  if (AKTIV) {
    const los = () => { setTimeout(pruefen, 1500); setInterval(pruefen, 15000) };
    if (document.readyState === 'complete') los(); else window.addEventListener('load', los);
  }
  window.Online = { api, einladen, format, esc };
})();
