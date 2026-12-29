// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: a game page shows itself once its scripts have built it.
   Without this the first frame shows the static markup, which then moves when the setup window fills and the board status arrives.
   Loaded in the head. The content is only transparent, so sizes and focus work as usual, but nothing unseen can be tapped;
   a time limit shows it in any case. */
(() => {
  'use strict';
  const STATUS_WAIT_MS = 600;   // after the page is built: longest wait for the board status
  const LOAD_WAIT_MS = 1500;    // longest wait for the page scripts themselves: on a slow network a shift is better than an empty page
  const root = document.documentElement;
  const style = document.createElement('style');
  style.textContent = 'html.ladebild body{opacity:0}'
    + 'html.ladebild body *{pointer-events:none!important}';   // on every element: an open dialog switches its own pointer events back on
  document.head.appendChild(style);
  root.classList.add('ladebild');
  const show = () => root.classList.remove('ladebild');
  const showWithNextFrame = () => requestAnimationFrame(() => requestAnimationFrame(show));   // after layout work queued by the scripts
  setTimeout(show, LOAD_WAIT_MS);
  document.addEventListener('DOMContentLoaded', () => {
    const lamp = document.getElementById('kamLed');
    const statusKnown = () => !lamp || lamp.hasAttribute('class');   // the status lamp has no class until the pages set the first status
    if (statusKnown()) { showWithNextFrame(); return }
    const observer = new MutationObserver(() => { if (statusKnown()) { observer.disconnect(); showWithNextFrame() } });
    observer.observe(lamp, { attributes: true, attributeFilter: ['class'] });
    setTimeout(show, STATUS_WAIT_MS);
  });
})();
