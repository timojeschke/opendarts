// SPDX-License-Identifier: AGPL-3.0-or-later
"use strict";
/* Empty and error states as one card (template "Empty/Error A"): icon, headline, sentence, red button.
   Zustand.leer(box, {titel, text, knopf, href})   empty list, optional link button
   Zustand.fehler(box, {code, text, erneut})       load error; the button really calls erneut() again (the card disables itself while it runs)
   Callers pass texts already translated with Sprache.t; the defaults here are translated too. */
const Zustand = (() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const Sprache = window.Sprache || { t: text => text };   // pages without sprache.js stay German
  const ICONS = {
    ziel: [['circle', { cx: 28, cy: 28, r: 22 }], ['circle', { cx: 28, cy: 28, r: 13 }], ['circle', { cx: 28, cy: 28, r: 4, fill: 'currentColor' }]],
    // wifi-off: three arcs and a slash
    funk: [['path', { d: 'M8 22a28 28 0 0 1 12-7M48 22a28 28 0 0 0-9-5.5' }], ['path', { d: 'M15 31a18 18 0 0 1 7-4.5M41 31a18 18 0 0 0-8-4.5' }],
      ['path', { d: 'M22 40a9 9 0 0 1 12 0' }], ['circle', { cx: 28, cy: 46, r: 1.5, fill: 'currentColor' }], ['path', { d: 'M9 9l38 38' }]]
  };
  function symbol(name) {
    const svg = document.createElementNS(SVG_NS, 'svg'); svg.setAttribute('viewBox', '0 0 56 56'); svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attr] of ICONS[name]) { const e = document.createElementNS(SVG_NS, tag); for (const k in attr) e.setAttribute(k, attr[k]); svg.appendChild(e) }
    return svg;
  }
  function karte(art, symbolName, titel, text) {
    const k = document.createElement('div'); k.className = 'leer-karte' + (art === 'fehler' ? ' fehler' : '');
    const h = document.createElement('h3'); h.textContent = titel;
    const p = document.createElement('p'); p.textContent = text;
    k.append(symbol(symbolName), h, p); return k;
  }
  function leer(box, { titel = Sprache.t('NOCH KEINE SPIELE'), text, knopf, href } = {}) {
    const k = karte('leer', 'ziel', titel, text);
    if (knopf && href) { const a = document.createElement('a'); a.className = 'knopf rot'; a.href = href; a.textContent = knopf; k.appendChild(a) }
    box.textContent = ''; box.appendChild(k); return k;
  }
  function fehler(box, { code, text, erneut } = {}) {
    const offline = code === 0;
    const k = karte('fehler', 'funk', offline ? Sprache.t('SERVER NICHT ERREICHBAR') : Sprache.t('DATEN NICHT GELADEN'),
      text || (offline ? Sprache.t('Die Daten konnten nicht geladen werden. Prüfe deine Verbindung und versuche es noch einmal.') : Sprache.t('Das hat nicht geklappt. Bitte versuche es erneut.')));
    k.setAttribute('role', 'alert');
    if (erneut) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'knopf rot'; b.textContent = Sprache.t('ERNEUT VERSUCHEN');
      b.addEventListener('click', () => { b.disabled = true; b.classList.add('laedt'); b.setAttribute('aria-busy', 'true'); Promise.resolve().then(erneut).catch(() => {}) });
      k.appendChild(b);
    }
    box.textContent = ''; box.appendChild(k); return k;
  }
  return { leer, fehler };
})();
