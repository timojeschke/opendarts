// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: band effect (bust, 180, checkout) and the bust tone. Single source for all game pages.
   Self-contained, no dependencies. The look lives in assets/efx.css, this file only marks the band and plays the tone.
   Integration: <link rel="stylesheet" href="assets/efx.css"> and <script src="assets/efx.js"></script>;
   in meldung() after the band is filled: if(window.EFX) EFX.band(art,b);
   on a bust: if(window.EFX) EFX.bustTon(audio(),pegel()); (pegel() 0 = muted). Nothing here blocks input. */
(() => {
  'use strict';
  const BAND_ARTEN = new Set(['bust', 'maxi', 'ok', 'set']);   // bands that get the effect; all other bands stay as they are
  const GAIN_BUST = .56;   // level match of the tone, scaled with the volume setting

  const REST_RED_MS = 650;   // a little longer than the animation b2Rest (.6s)
  let restTimer = null;

  // Remaining score turns red once (only where the page has one); the page calls it on a bust.
  // A timer cleans up, not animationend: a cancelled animation (view hidden, reduced motion) never fires that event and the class would stay.
  // "wechsel" (slide-in of a new score) stays on the element after use, so it would replay as soon as b2-rot leaves: it goes too.
  function restRot() {
    const r = document.getElementById('rest'); if (!r) return;
    clearTimeout(restTimer);
    r.classList.remove('b2-rot'); void r.offsetWidth; r.classList.add('b2-rot');
    restTimer = setTimeout(() => r.classList.remove('b2-rot', 'wechsel'), REST_RED_MS);
  }

  function band(art, el) {
    if (!el || !BAND_ARTEN.has(art)) return;
    el.classList.add('b2');
  }

  // Noise with a fixed start value (same sound on every run)
  function rauschen(c, dauer) {
    const n = Math.ceil(c.sampleRate * dauer), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0); let s = 12345;
    for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; d[i] = s / 2147483648 - 1 }
    const q = c.createBufferSource(); q.buffer = b; return q;
  }
  function huellkurve(g, t, att, spitze, halt, ende) {
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(spitze, t + att);
    if (halt > att) g.gain.setValueAtTime(spitze, t + halt); g.gain.exponentialRampToValueAtTime(.0001, t + ende);
  }

  // One warm tone that falls by a fourth (G3 to D3), soft click at the start
  function tonB2(c, t, aus) {
    const lp = c.createBiquadFilter(), g = c.createGain(); lp.type = 'lowpass'; lp.Q.value = .5;
    lp.frequency.setValueAtTime(1500, t); lp.frequency.exponentialRampToValueAtTime(520, t + .6);
    huellkurve(g, t, .02, .42, .34, .82); lp.connect(g); g.connect(aus);
    [['triangle', 196, 1], ['sine', 392, .18], ['sine', 98, .35]].forEach(([typ, f, pegel]) => {
      const o = c.createOscillator(), og = c.createGain(); o.type = typ;
      o.frequency.setValueAtTime(f, t); o.frequency.setValueAtTime(f, t + .1); o.frequency.exponentialRampToValueAtTime(f * .75, t + .55);
      og.gain.value = pegel; o.connect(og); og.connect(lp); o.start(t); o.stop(t + .9);
    });
    const n = rauschen(c, .05), nl = c.createBiquadFilter(), gn = c.createGain(); nl.type = 'lowpass'; nl.frequency.value = 900;
    huellkurve(gn, t, .004, .05, 0, .05); n.connect(nl); nl.connect(gn); gn.connect(aus); n.start(t);
  }

  // c: AudioContext (the page's), pegel: volume 0..1 (0 = muted, nothing is played), t0: start time (default: now), ziel: output node (default: speakers)
  function bustTon(c, pegel, t0, ziel) {
    if (!c || !(pegel > 0)) return;
    try {
      const aus = c.createGain(); aus.gain.value = GAIN_BUST * pegel; aus.connect(ziel || c.destination);
      tonB2(c, t0 == null ? c.currentTime + .02 : t0, aus);
    } catch (e) { /* a failing tone must never stop the game */ }
  }

  window.EFX = { band, bustTon, restRot };
})();
