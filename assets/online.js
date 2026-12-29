// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: online invitations (version 1: X01).
   - Polls /api/online/offen every 15 s (only when logged in, not under file://) and shows incoming invitations
     as a window "EINLADUNG VON …" with ANNEHMEN / ABLEHNEN. Accepting opens /x01?online=<id>.
   - Online.einladen(konto, einstellungen) invites and shows a waiting window with ABBRECHEN until the opponent accepts.
   No foreign data: only the opponent's display name. All texts are escaped. */
(function () {
  'use strict';
  if (window.Online) return;
  // On pages without sprache.js everything stays German: fallback without a dictionary
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const AKTIV = /^https?:$/.test(location.protocol);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A request on a dead connection may never answer: it is given up and counts as a network error. The server holds the
  // event request open for up to 25 s, so that one gets longer.
  const REQUEST_LIMIT_MS = 15000, EVENTS_LIMIT_MS = 40000;
  const netError = () => Object.assign(new Error('netz'), { code: 0 });
  async function api(methode, pfad, daten) {
    const init = { method: methode, credentials: 'same-origin', cache: 'no-store', redirect: 'manual', headers: { Accept: 'application/json', 'X-Sprache': Sprache.aktuell === 'en' ? 'en' : 'de' } };
    if (daten !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(daten) }
    const stop = new AbortController(); init.signal = stop.signal;
    const timer = setTimeout(() => stop.abort(), pfad.includes('/ereignisse') ? EVENTS_LIMIT_MS : REQUEST_LIMIT_MS);
    let r, j;   // the body belongs to the answer: it has to arrive within the limit as well
    try { r = await fetch('/api/online/' + pfad, init); j = await r.json().catch(() => null) } catch (e) { throw netError() }
    finally { clearTimeout(timer) }
    if (r.ok && j === null) throw netError();
    if (!r.ok) { const x = new Error(j && j.fehler || ('HTTP ' + r.status)); x.code = r.status; x.retryAfter = parseInt(r.headers?.get('retry-after'), 10) || null; throw x }
    return j }
  const OUT = { double: Sprache.t('DOUBLE-OUT'), master: Sprache.t('MASTER-OUT'), single: Sprache.t('SINGLE-OUT') };
  const format = e => e ? `${e.start} ${OUT[e.out] || ''}${e.inn === 'double' ? ' · ' + Sprache.t('DOUBLE-IN') : ''} · ${+e.sets ? Sprache.t('FIRST TO {sets} SETS · JE {legs} LEGS', { sets: e.sets, legs: e.legs }) : +e.legs === 1 ? Sprache.t('FIRST TO {legs} LEG', { legs: e.legs }) : Sprache.t('FIRST TO {legs} LEGS', { legs: e.legs })}` : '';
  // Title "Wort <span>…</span>": the key carries both parts, separated by |; placeholder values already arrive masked
  const titel = text => { const i = text.indexOf('|'); return i < 0 ? `<span>${text}</span>` : `<span>${text.slice(0, i)}</span> ${text.slice(i + 1)}` };   // only the first | separates: names may contain one

  // ---------- Window ----------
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
#onlDlg button{min-height:56px;font-family:"Barlow Condensed",Impact,sans-serif;font-size:22px;letter-spacing:2px;color:#fff;background:transparent;border:0;cursor:pointer;transition:transform .12s var(--kurve),background-color .18s var(--kurve)}
#onlDlg button+button{border-left:1px solid #2a2a2a}
@media (hover:hover) and (pointer:fine){#onlDlg button:hover{background:#17191d}} #onlDlg button:active{transform:scale(.985)}
#onlDlg button.rot{background:#e3242b} @media (hover:hover) and (pointer:fine){#onlDlg button.rot:hover{background:#f0393f}}
#onlDlg .o-warte{display:block;width:54px;height:54px;margin:4px auto 14px;border-radius:50%;background:conic-gradient(#e3242b 0 20%,transparent 0 25%,#0f7a3e 0 45%,transparent 0 50%,#e3242b 0 70%,transparent 0 75%,#0f7a3e 0 95%,transparent 0);-webkit-mask:radial-gradient(circle,transparent 55%,#0c0d0f 57%);mask:radial-gradient(circle,transparent 55%,#0c0d0f 57%);animation:onlDreh 1.1s linear infinite}
@keyframes onlDreh{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){#onlDlg .o-warte{animation-duration:4s}}`;
  document.head.appendChild(st);
  let dlg = null, offenId = null;
  function fenster(html) {
    if (!dlg) { dlg = document.createElement('div'); dlg.id = 'onlDlg'; dlg.setAttribute('data-dialog', ''); dlg.hidden = true; document.body.appendChild(dlg) }
    dlg.innerHTML = `<div class="o-box" data-dialog-box role="dialog" aria-modal="true">${html}</div>`; Dialog.oeffnen(dlg); return dlg }
  function zu() { if (dlg) Dialog.schliessen(dlg); offenId = null }
  // The local game on this page stays stored: the page offers it again after the match
  const zumMatch = id => { const leave = window.leaveKeepingGame || window.verlassenFrei; if (leave) leave(); location.href = '/x01?online=' + encodeURIComponent(id) };

  // Rule version this client plays: 2 = a new set starts with the seat after the first thrower of the previous set.
  // The server keeps it only if both players state it; older clients state nothing.
  // Still 1 although server and page know 2: a server can be set back to the previous API version, and one that does not
  // know the column `regel` replays such a match with rule 1 and fails. Set it to 2 once the previously released API has the column,
  // together with RULE_AGREED_MAX in api/online.py, the limit of the server.
  const REGEL = 1;

  const failureText = ({ code, message }) => code === 0 ? Sprache.t('Verbindung weg, bitte erneut versuchen.') : code === 401 ? Sprache.t('Bitte zuerst anmelden.') : message;

  // ---------- Incoming invitations ----------
  const abgelehnt = new Set();
  async function pruefen() {
    if (document.hidden || offenId) return;
    let j; try { j = await api('GET', 'offen') } catch (e) { return }
    const ein = (j.eingehend || []).find(x => !abgelehnt.has(x.id));
    if (!ein || offenId || inviting) return;   // an own invitation went out while the list loaded: its window must stay
    // No foreign windows in the middle of an own online match
    if (window.ONLINE && window.ONLINE.aktiv) return;
    offenId = ein.id;
    const d = fenster(`<div class="o-kopf"><h2>${titel(Sprache.t('Einladung|zum Match'))}</h2></div>
      <div class="o-inhalt"><div class="o-name" data-t-aus>${esc(ein.von.anzeigename)}</div>
      <div class="o-text">${esc(Sprache.t('MATCH X01'))} · ${esc(format(ein.einstellungen))}<br>${esc(Sprache.t('Ihr spielt jeder an seinem eigenen Board.'))}</div>
      <div class="o-knoepfe"><button type="button" class="o-nein">${esc(Sprache.t('ABLEHNEN'))}</button><button type="button" class="rot o-ja">${esc(Sprache.t('ANNEHMEN'))}</button></div></div>`);
    d.querySelector('.o-nein').onclick = async () => { abgelehnt.add(ein.id); zu(); try { await api('POST', ein.id + '/ablehnen', {}) } catch (e) {} };
    d.querySelector('.o-ja').onclick = async () => {
      try { await api('POST', ein.id + '/annehmen', { regel: REGEL }); zumMatch(ein.id) }
      catch (e) {   // the answer may be all that got lost: the state of the match says what happened
        let match, gone;
        try { match = await api('GET', ein.id); gone = match.status !== 'eingeladen' && match.status !== 'laeuft' } catch (x) { gone = x.code === 404 }
        if (match && match.status === 'laeuft') return zumMatch(ein.id);
        if (offenId !== ein.id) return;   // declined or replaced while we asked: the window belongs to something else now
        if (!gone) { d.querySelector('.o-text').textContent = failureText(e); return }   // both buttons stay
        fenster(`<div class="o-kopf"><h2>${titel(Sprache.t('Geht|nicht mehr'))}</h2></div><div class="o-inhalt"><div class="o-text">${esc(Sprache.t('Die Einladung ist abgelaufen oder wurde zurückgezogen.'))}</div><div class="o-knoepfe eins"><button type="button" class="o-ok">${esc(Sprache.t('OK'))}</button></div></div>`).querySelector('.o-ok').onclick = zu }   // nosemgrep: javascript.lang.security.html-in-template-string -- translated constants only
    } }

  // ---------- Invite yourself ----------
  // The answer to an invitation got lost: the server may hold it, still open or accepted and not yet played.
  // A running match counts only with the settings just sent: an older one against the same friend is not this invitation.
  async function findInvitation(konto, settings) {
    const j = await api('GET', 'offen'), toThem = ({ an }) => an.konto === konto;
    const open = (j.ausgehend || []).find(toThem); if (open) return open;
    const started = (j.laufend || []).find(x => toThem(x) && ['start', 'out', 'inn', 'legs', 'sets'].every(k => x.einstellungen[k] === settings[k]));
    return started && !(await api('GET', started.id)).aufnahmen.length ? started : null }
  // A failed request carries a code (0: no answer); anything else is a mistake in the program and goes on
  const notFound = e => { if (e.code === undefined) throw e; return null };
  const unanswered = new Map();   // account: settings of its invitation without answer, to look for before sending another one
  // Returns the match to wait for, or throws what the window has to say
  async function sendInvitation(konto, einstellungen) {
    const earlier = unanswered.has(konto) ? await findInvitation(konto, unanswered.get(konto)) : null;
    if (earlier) return earlier;
    try { return await api('POST', 'einladen', { an: konto, einstellungen, regel: REGEL }) }
    catch (e) {   // no answer, or refused because something stands between the two already: it may be this invitation
      const found = e.code === 0 || e.code === 409 ? await findInvitation(konto, einstellungen).catch(notFound) : null;
      if (found) return found;
      if (e.code === 0) unanswered.set(konto, einstellungen);
      throw e } }
  let inviting = null;   // account of the own invitation, one at a time: a second tap must not start a second wait
  async function einladen(konto, anzeigename, einstellungen) {
    if (inviting) return;
    inviting = konto;
    let m;
    try { m = await sendInvitation(konto, einstellungen); unanswered.delete(konto) }
    catch (e) {
      inviting = null;
      if (e.code === undefined) throw e;
      fenster(`<div class="o-kopf"><h2>${titel(Sprache.t('Einladung|fehlgeschlagen'))}</h2></div><div class="o-inhalt"><div class="o-text">${esc(failureText(e))}</div><div class="o-knoepfe eins"><button type="button" class="o-ok">${esc(Sprache.t('OK'))}</button></div></div>`).querySelector('.o-ok').onclick = zu; return }   // nosemgrep: javascript.lang.security.html-in-template-string -- translated constants and a server message passed through esc()
    offenId = m.id;
    const d = fenster(`<div class="o-kopf"><h2 data-t-aus>${titel(Sprache.t('Warte|auf {name}', { name: esc(anzeigename) }))}</h2></div>
      <div class="o-inhalt"><i class="o-warte"></i><div class="o-text">${esc(Sprache.t('MATCH X01'))} · ${esc(format(m.einstellungen))}<br>${esc(Sprache.t('Die Einladung gilt 10 Minuten.'))}</div>
      <div class="o-knoepfe eins"><button type="button" class="o-ab">${esc(Sprache.t('ABBRECHEN'))}</button></div></div>`);
    let aktiv = true, seit = m.ereignis_nr || 0;
    d.querySelector('.o-ab').onclick = async () => { aktiv = false; inviting = null; zu(); try { await api('POST', m.id + '/ablehnen', {}) } catch (e) {} };
    while (aktiv) {
      let j; try { j = await api('GET', `${m.id}/ereignisse?seit=${seit}`) } catch (e) { await new Promise(r => setTimeout(r, 3000)); continue }
      for (const ev of j.ereignisse || []) { seit = ev.nr;
        if (ev.art === 'start') {
          if (!aktiv && inviting && inviting !== konto) return;   // cancelled here, and one to somebody else waits already
          aktiv = false; inviting = null; zumMatch(m.id); return }
        if (['abgelehnt', 'abgelaufen', 'zurueckgezogen'].includes(ev.art)) {
          if (!aktiv) return;   // cancelled here: the answer to the waiting request must not write over a newer window
          aktiv = false; inviting = null;
          fenster(`<div class="o-kopf"><h2><span>${esc(ev.art === 'abgelehnt' ? Sprache.t('Abgelehnt') : Sprache.t('Abgelaufen'))}</span>.</h2></div><div class="o-inhalt"><div class="o-text" data-t-aus>${esc(Sprache.t('{name} spielt gerade nicht mit.', { name: anzeigename }))}</div><div class="o-knoepfe eins"><button type="button" class="o-ok">${esc(Sprache.t('OK'))}</button></div></div>`).querySelector('.o-ok').onclick = zu; return } } } }

  if (AKTIV) {
    const los = () => { setTimeout(pruefen, 1500); setInterval(pruefen, 15000) };
    if (document.readyState === 'complete') los(); else window.addEventListener('load', los);
  }
  window.Online = { api, einladen, format, esc };
})();
