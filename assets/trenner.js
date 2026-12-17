// SPDX-License-Identifier: AGPL-3.0-or-later
// Untertitel mit „ · “-Trennern (#pSub, #stUnter, #zielLbl bei Killer, #aufnInfo im Profil): Bricht die Zeile um, bleibt kein Punkt am Zeilenrand stehen
// (Layout-Messung, Klasse W: sechs Fälle). Die Seiten setzen weiter textContent; hier wird der Text in
// Abschnitte zerlegt. Der Trenner hängt fest am Abschnitt davor und ist unsichtbar, wenn der nächste Abschnitt in einer neuen Zeile beginnt.
(() => {
  const TRENNER = /\s+·\s+/, IDS = ['pSub', 'stUnter', 'zielLbl', 'aufnInfo'];
  const obenErste = el => el.getClientRects()[0]?.top ?? 0;
  const obenLetzte = el => { const r = el.getClientRects(); return r.length ? r[r.length - 1].top : 0 };
  // visibility statt display: Der Trenner behält seine Breite, sonst könnte der Umbruch beim Ausblenden springen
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
