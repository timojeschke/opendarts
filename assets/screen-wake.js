// SPDX-License-Identifier: AGPL-3.0-or-later
/* Keeps the screen on while a game is running (Screen Wake Lock API). Shared by all 15 game pages: assets/erkennung.js
   passes on the running-game report of the page (ERK.start). The browser drops the lock when the tab is hidden, so it is
   requested again on return. After 30 minutes without a throw and without input the lock is released: a forgotten game
   does not keep the screen on. Without the API, or when the browser refuses, the game goes on unchanged. */
(() => {
  'use strict';
  const TICK_MS = 1000, IDLE_MS = 30 * 60 * 1000;
  let report = null, lock = null, pending = false, refused = false, warned = false, lastActive = 0, lastThrows = '';

  const touch = () => { lastActive = performance.now(); refused = false };
  // A throw changes the visit on the page (entered by hand, by a bot or by the online opponent) or the count of the detection
  function noteThrows(state) {
    const visit = document.getElementById('wuerfe');
    const now = state.wuerfe + '|' + (visit ? visit.textContent : '');
    if (now !== lastThrows) { lastThrows = now; touch() }
  }
  // Nobody plays while the start screen or the statistics lie over the game, even if the page still counts it as running
  function covered() {
    const setup = document.getElementById('setup'), statistics = document.getElementById('stat');
    return (!!setup && setup.classList.contains('an')) || (!!statistics && !statistics.hidden);
  }
  const wanted = () => report().laeuft && !covered() && document.visibilityState !== 'hidden' && performance.now() - lastActive < IDLE_MS;
  function release() {
    const held = lock;
    lock = null;
    if (held) held.release().catch(() => {});   // already released by the browser: nothing left to do
  }
  async function acquire() {
    pending = true;
    try { lock = await navigator.wakeLock.request('screen') }
    catch (e) {
      refused = true;   // e.g. battery saver: ask again only after the next throw or input
      if (!warned) { warned = true; console.warn('ScreenWake: the screen may turn off during the game (' + ((e && e.name) || 'refused') + ')') }
    }
    pending = false;
    if (lock && !wanted()) release();   // the game ended while the request was on its way
  }
  function sync() {
    if (lock && lock.released) lock = null;
    noteThrows(report());
    if (!wanted()) release();
    else if (!lock && !pending && !refused) acquire();
  }

  // running: () => ({ laeuft, wuerfe }), must not throw
  function start(running) {
    if (!navigator.wakeLock || report) return;
    report = running;
    touch();
    document.addEventListener('pointerdown', touch, true);
    document.addEventListener('keydown', touch, true);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { touch(); sync() } });
    setInterval(sync, TICK_MS);
    sync();
  }

  window.ScreenWake = { start };
})();
