// SPDX-License-Identifier: AGPL-3.0-or-later
/* Result band placement (BUST, 180, checkout question) on phone and tablet.
   Over the whole screen the band would cover the buttons AUFNAHME FERTIG, MISS, ZURÜCK and the settings button,
   and while it waits for OK its full-screen layer would swallow every tap. This module hands the board stage rectangle to the
   band (--erg-oben, --erg-links, --erg-unten); assets/vollbild.css confines #erg to that rectangle on screens up to 1100 px or 520 px high,
   and on wider screens up to 900 px high. Taller screens keep the full-screen band. Shared by all 15 game pages. */
(() => {
  'use strict';
  const erg = document.getElementById('erg');
  const buehne = document.querySelector('main.feld > .buehne');
  const leiste = document.querySelector('.links > .leiste');
  if (!erg || !buehne) return;
  const SPALTEN_ANTEIL = 0.25;   // stage starts right of 25 % of the width: two-column layout, the band keeps clear of the left column

  function platz() {
    const r = buehne.getBoundingClientRect();
    const links = r.left > window.innerWidth * SPALTEN_ANTEIL ? r.left : 0;
    erg.style.setProperty('--erg-oben', Math.round(r.top) + 'px');
    erg.style.setProperty('--erg-links', Math.round(links) + 'px');
    // phone input B: the action bar sits below the stage, the band stops above it
    const unten = leiste && leiste.getBoundingClientRect().top >= r.bottom - 1 ? window.innerHeight - leiste.getBoundingClientRect().top : 0;
    erg.style.setProperty('--erg-unten', Math.max(0, Math.round(unten)) + 'px');
  }
  // the layout may change between two bands (rotation, dialog, rest of the tally), so measure when a band appears and on resize
  new MutationObserver(platz).observe(erg, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', platz);
  // a band can be up while the page is still being laid out (a stored game is restored): place it again when the stage gets its size
  if (window.ResizeObserver) new ResizeObserver(platz).observe(buehne);
  platz();
})();
