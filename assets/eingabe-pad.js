// SPDX-License-Identifier: AGPL-3.0-or-later
/* Phone input: tab row SCHEIBE | ZAHLEN | STATISTIK (MARKS on cricket, SPIELER on the list games) under the player panel.
   ZAHLEN is a number pad: SINGLE/DOUBLE/TRIPLE, keys 1-20, 25 and BULL. A key press builds the same field value as a click on the
   board (feldAusMm at the centre of the field) and hands it to the page entry dart(f) (x01 first starts a waiting game: tippStartet), or korrigieren() in correction mode. A pad dart
   has no position (x and y are null): the pages draw no pin and no heat map point for it and invent no coordinates,
   so the page scripts stay unchanged. Shared by all 15 game pages; assets/vollbild.css shows the bar only on narrow screens.
   Page globals used (all 15 page scripts define them): ORDER, R, pol, feldAusMm, dart, korrigieren, korrIdx. */
(() => {
  'use strict';
  const FAKTOREN = [[1, 'SINGLE'], [2, 'DOUBLE'], [3, 'TRIPLE']];
  const BULL_RING = 25;

  // Centre of a field in board coordinates (y down, 20 on top). Radii from R: single = outer single area, double, triple ring.
  function mitte(n, m, geo) {
    const { R, ORDER, pol } = geo;
    if (n === BULL_RING) return m === 2 ? [0, 0] : pol((R.bi + R.bo) / 2, 0);
    const r = m === 3 ? (R.ti + R.to) / 2 : m === 2 ? (R.di + R.do) / 2 : (R.to + R.di) / 2;
    return pol(r, ORDER.indexOf(n) * 18);
  }

  // Field value of a pad key, as a board click on the field centre would produce it, but without a position: { n, m, x: null, y: null }.
  // key: 1-20, 25 or 50 (BULL); mult: 1, 2 or 3. Returns null for a blocked key (TRIPLE with 25 or BULL).
  function feldFuer(key, mult, geo) {
    let n = key, m = mult;
    if (key === 50 || key === BULL_RING) {
      if (mult === 3) return null;   // the board has no triple 25 and no triple bull
      n = BULL_RING; m = key === 50 || mult === 2 ? 2 : 1;   // DOUBLE + 25 is the bull
    }
    const [x, y] = mitte(n, m, geo);
    const f = geo.feldAusMm(x, y);
    f.x = null; f.y = null;   // a key press has no position: no pin, no heat map point, no distance (pages keep null, never invent one)
    return f;
  }

  const zustand = { stat: false, zahlen: false };
  window.EingabePad = { feldFuer };

  const feld = document.querySelector('main.feld');
  const buehne = feld && feld.querySelector(':scope > .buehne');
  if (!feld || !buehne || !document.getElementById('board')) return;

  const geo = () => ({ R, ORDER, pol, feldAusMm });
  const dritter = feld.querySelector('.ck-tafel') ? 'MARKS'
    : feld.querySelector('.pl-liste, .kl-liste') ? 'SPIELER' : 'STATISTIK';
  let mult = 1;

  function knopf(text, daten, klasse) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text;
    Object.assign(b.dataset, daten);
    if (klasse) b.className = klasse;
    return b;
  }

  // ---- tab row ----
  const tabs = document.createElement('div');
  tabs.className = 'b-tabs'; tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', Sprache.t('EINGABE'));
  [['scheibe', 'SCHEIBE'], ['zahlen', 'ZAHLEN'], ['stat', dritter]].forEach(([k, t], i) => {
    const b = knopf(Sprache.t(t), { k });
    b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', i === 0 ? 'true' : 'false'); b.tabIndex = i === 0 ? 0 : -1;
    tabs.appendChild(b);
  });
  feld.appendChild(tabs);
  // panels: the stage (board and pad) belongs to SCHEIBE and ZAHLEN, the lists to the third tab
  const tabKnopf = (k) => tabs.querySelector(`[data-k="${k}"]`);
  const tafeln = [...feld.querySelectorAll('.werte, .rangliste, .kl-liste, .pl-liste, .ck-tafel')];
  const tafel = (el, id, tab) => { if (!el.id) el.id = id; el.setAttribute('role', 'tabpanel'); el.setAttribute('aria-labelledby', tab); return el.id; };
  tabs.querySelectorAll('button').forEach((b) => { b.id = `bTab-${b.dataset.k}`; });
  buehne.id = buehne.id || 'bBuehne'; buehne.setAttribute('role', 'tabpanel'); buehne.setAttribute('aria-labelledby', 'bTab-scheibe');
  tabKnopf('scheibe').setAttribute('aria-controls', buehne.id); tabKnopf('zahlen').setAttribute('aria-controls', buehne.id);
  tabKnopf('stat').setAttribute('aria-controls', tafeln.map((el, i) => tafel(el, `bTafel${i}`, 'bTab-stat')).join(' '));

  // ---- number pad ----
  const pad = document.createElement('div');
  pad.className = 'b-pad';
  const faktor = document.createElement('div');
  faktor.className = 'b-mult'; faktor.setAttribute('role', 'group'); faktor.setAttribute('aria-label', Sprache.t('FAKTOR'));
  FAKTOREN.forEach(([v, t]) => { const b = knopf(Sprache.t(t), { m: v }); b.setAttribute('aria-pressed', v === 1 ? 'true' : 'false'); faktor.appendChild(b); });
  const zahlen = document.createElement('div');
  zahlen.className = 'b-num'; zahlen.setAttribute('role', 'group'); zahlen.setAttribute('aria-label', Sprache.t('ZAHLEN'));
  for (let n = 1; n <= 20; n++) zahlen.appendChild(knopf(String(n), { n }));
  zahlen.appendChild(knopf('25', { n: 25 }, 'breit2'));
  zahlen.appendChild(knopf(Sprache.t('BULL'), { n: 50 }, 'breit3'));
  pad.append(faktor, zahlen);
  buehne.appendChild(pad);

  function setzeFaktor(v) {
    mult = v;
    faktor.querySelectorAll('button').forEach((b) => {
      const an = +b.dataset.m === v;
      b.classList.toggle('an', an); b.setAttribute('aria-pressed', an ? 'true' : 'false');
    });
    // TRIPLE has no 25 and no bull: those keys are blocked
    zahlen.querySelectorAll('[data-n="25"],[data-n="50"]').forEach((b) => { b.disabled = v === 3; });
  }
  setzeFaktor(1);
  faktor.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setzeFaktor(+b.dataset.m); });

  zahlen.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const f = feldFuer(+b.dataset.n, mult, geo());
    setzeFaktor(1);   // after every dart back to SINGLE
    if (!f) return;
    if (typeof tippStartet === 'function') tippStartet();   // x01: may start the game first, as its board click does
    if (typeof korrIdx !== 'undefined' && korrIdx >= 0) korrigieren(korrIdx, f); else dart(f);
  });

  // ---- switch the view ----
  function zeige(k) {
    zustand.zahlen = k === 'zahlen'; zustand.stat = k === 'stat';
    document.body.classList.toggle('b-zahlen', zustand.zahlen);
    document.body.classList.toggle('b-stat', zustand.stat);
    tabs.querySelectorAll('button').forEach((b) => {
      const an = b.dataset.k === k;
      b.setAttribute('aria-selected', an ? 'true' : 'false'); b.tabIndex = an ? 0 : -1;
    });
    buehne.setAttribute('role', 'tabpanel'); buehne.setAttribute('aria-labelledby', `bTab-${k === 'stat' ? 'scheibe' : k}`);
  }
  tabs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) zeige(b.dataset.k); });
  tabs.addEventListener('keydown', (e) => {
    const alle = [...tabs.querySelectorAll('button')], i = alle.indexOf(document.activeElement);
    if (i < 0 || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    const ziel = alle[(i + (e.key === 'ArrowRight' ? 1 : alle.length - 1)) % alle.length];
    ziel.focus(); zeige(ziel.dataset.k); e.preventDefault();
  });
  // A result band (BUST, 180, end of leg) covers the board stage: leave the statistics view, whose stage is hidden
  const erg = document.getElementById('erg');
  if (erg) new MutationObserver(() => { if (erg.classList.contains('an') && zustand.stat) { zeige('scheibe'); window.dispatchEvent(new Event('resize')); } })
    .observe(erg, { attributes: true, attributeFilter: ['class'] });
})();
