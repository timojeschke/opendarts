// SPDX-License-Identifier: AGPL-3.0-or-later
// Subtitles with " · " separators (#pSub, #stUnter, #zielLbl at Killer, #aufnInfo in the profile): if the line wraps, no dot stays at the line edge.
// The pages keep setting textContent; here the text is split into
// sections. The separator is tied to the section before it and is invisible when the next section starts on a new line.
(() => {
  const TRENNER = /\s+·\s+/, IDS = ['pSub', 'stUnter', 'zielLbl', 'aufnInfo'];
  const obenErste = el => el.getClientRects()[0]?.top ?? 0;
  const obenLetzte = el => { const r = el.getClientRects(); return r.length ? r[r.length - 1].top : 0 };
  // visibility instead of display: the separator keeps its width, otherwise the wrap could jump when hiding
  function ausrichten(el) {
    for (const t of el.querySelectorAll(':scope>.trenn'))
      t.style.visibility = Math.abs(obenLetzte(t.previousSibling) - obenErste(t.nextSibling)) > 2 ? 'hidden' : '' }
  function zerlegen(el) {
    const text = el.textContent; if (el.dataset.trennText === text || !TRENNER.test(text)) return;
    const teile = text.split(TRENNER).map(s => { const a = document.createElement('span'); a.textContent = s; return a });
    el.replaceChildren(...teile.flatMap((a, i) => { if (!i) return [a];
      const t = document.createElement('span'); t.className = 'trenn'; t.textContent = '\u00a0· '; return [t, a] }));
    el.dataset.trennText = el.textContent; ausrichten(el) }
  document.addEventListener('DOMContentLoaded', () => {
    const groesse = new ResizeObserver(e => e.forEach(x => ausrichten(x.target)));
    for (const id of IDS) { const el = document.getElementById(id); if (!el) continue;
      zerlegen(el); new MutationObserver(() => zerlegen(el)).observe(el, { childList: true, characterData: true, subtree: true }); groesse.observe(el) } });
})();

// Green strip (#co: checkout route, targets, scoring). Its height is fixed so nothing below moves. On wide screens the entries can wrap
// to a row that the strip would cut off; then the font shrinks: one row down to ONE_ROW_MIN_PX, otherwise as many rows as the strip can show in the largest size that fits.
(() => {
  const ONE_ROW_MIN_PX = 15, MIN_FONT_PX = 12, EDGE_PX = 4, LINE = 1.2;
  const FIXED_STRIP = matchMedia('(min-width:901px) and (min-height:521px) and (min-aspect-ratio:801/1000)');   // phones and up to 4/5 (upright): vollbild.css gives the strip its own rules there
  // The glyphs of a single row reach out of their line box, so scrollHeight alone would report a second row
  function hasSecondRow(route) {
    if (route.children.length < 2) return false;
    const first = route.firstElementChild.getBoundingClientRect(), last = route.lastElementChild.getBoundingClientRect();
    return last.top >= first.bottom - 1 }   // not by the bottom edge: a small hint below a large target ends only slightly lower
  function largestFit(route, from, to, room) {
    for (let size = from; size >= to; size--) {
      route.style.fontSize = size + 'px';
      if (route.scrollHeight <= room(size)) return true }
    return false }
  function fit(route, strip) {
    route.style.fontSize = route.style.maxHeight = route.style.lineHeight = '';
    if (!FIXED_STRIP.matches || !hasSecondRow(route) || route.scrollHeight <= route.clientHeight + 1) return;
    const base = Math.floor(parseFloat(getComputedStyle(route).fontSize)), room = strip.clientHeight - 2 * EDGE_PX;
    route.style.lineHeight = LINE; route.style.maxHeight = '0';   // height 0: scrollHeight is the height of the rows, not of the box
    if (!largestFit(route, base, ONE_ROW_MIN_PX, size => Math.min(room, 1.5 * LINE * size))) largestFit(route, base, MIN_FONT_PX, () => room);
    route.style.maxHeight = room + 'px' }
  document.addEventListener('DOMContentLoaded', () => {
    const route = document.getElementById('co'), strip = route?.closest('.weg'); if (!strip) return;
    const refit = () => fit(route, strip);
    new MutationObserver(refit).observe(route, { childList: true, characterData: true, subtree: true });
    new ResizeObserver(() => requestAnimationFrame(refit)).observe(strip);   // next frame: fitting inside the callback counts as an observer loop in WebKit
    document.fonts.ready.then(refit) });
})();
