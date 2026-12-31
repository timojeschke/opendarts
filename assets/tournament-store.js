// SPDX-License-Identifier: AGPL-3.0-or-later
/* The one running tournament of this browser: the kernel state plus what the kernel does not keep
   (highest finish and number of 180s per player and match, the optional title of the tournament).
   The state is read only through Tournament.restore; anything unreadable counts as no tournament.
   Nothing here throws. */
(() => {
  'use strict';
  const SLOT = 'od-tournament-v1';
  const isCount = (value) => Number.isInteger(value) && value >= 0;
  const isLine = (line) => !!line && isCount(line.high) && isCount(line.max180);
  const warn = (e) => { try { console.warn('TournamentStore: ' + ((e && e.name) || 'storage error')) } catch (_) {} };

  function cleanStats(raw, state) {
    const stats = {};
    for (const match of state.matches) {
      const lines = raw && Object.prototype.hasOwnProperty.call(raw, match.id) ? raw[match.id] : null;
      if (!Array.isArray(lines) || lines.length !== 2 || !lines.every(isLine)) continue;
      stats[match.id] = lines.map((line) => ({ high: line.high, max180: line.max180 }));
    }
    return stats;
  }

  // { state, stats } plus title when it has one, or null
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(SLOT));
      const state = raw && Tournament.restore(JSON.stringify(raw.state));
      if (!state) return null;
      const title = Tournament.core.isName(raw.title) ? { title: raw.title } : {};
      return { state, stats: cleanStats(raw.stats, state), ...title };
    } catch (e) { warn(e); return null }
  }
  // true only when the browser answers and holds no tournament at all, so that unreadable never counts as removed
  function absent() {
    try { return localStorage.getItem(SLOT) === null } catch (e) { warn(e); return false }
  }
  // something is stored that does not load as a tournament; a locked browser cannot tell, so it is not said then
  function unreadable() {
    try { return localStorage.getItem(SLOT) !== null && !load() } catch (e) { warn(e); return false }
  }
  // false when the browser does not take it (full, locked); the caller has to say so
  function save(cup) {
    try {
      const title = cup.title ? { title: cup.title } : {};
      localStorage.setItem(SLOT, JSON.stringify({ state: cup.state, stats: cup.stats || {}, ...title }));
      return true;
    } catch (e) { warn(e); return false }
  }
  function clear() {
    try { localStorage.removeItem(SLOT); return true } catch (e) { warn(e); return false }
  }
  // Clean addresses on the web, file names when the app is opened from disk
  const address = (page, query) => (location.protocol === 'file:' ? page + '.html' : '/' + page) + (query || '');

  window.TournamentStore = { SLOT, load, absent, unreadable, save, clear, address };
})();
