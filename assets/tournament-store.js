// SPDX-License-Identifier: AGPL-3.0-or-later
/* The one running tournament of this browser: the kernel state plus what the kernel does not keep
   (highest finish and number of 180s per player and match, the visits of each leg, the optional title of
   the tournament).
   visits: { matchId: [leg, …] } with leg = [side that started (0 or 1), darts of the last visit, points of
   each visit in the order thrown]. A bust is -1, every other visit but the last has three darts.
   Earlier tournaments lie in an archive of their own, which gives way, oldest first, whenever the running
   one needs the room; how many had to go is kept until the page has said so.
   Both stay in this browser and belong to no account. Every state is read only through Tournament.restore;
   anything unreadable counts as no tournament. Nothing here throws. */
(() => {
  'use strict';
  const SLOT = 'od-tournament-v1', ARCHIVE = 'od-tournament-archive-v1';
  // The size leaves most of the storage of the origin to the rest of the app
  const MAX_ARCHIVED = 20, MAX_ARCHIVE_CHARS = 2000000;
  // Kept over a change of page: the result of a match is stored on another one than the tournament
  const DROPPED = 'od-tournament-dropped';
  const isCount = (value) => Number.isInteger(value) && value >= 0;
  // Of an archived entry: anything else in these two fields would make ids collide or dates throw
  const isId = (value) => Number.isSafeInteger(value) && value >= 0;
  const LAST_TIME = 8.64e15;   // the largest time a Date holds
  const timeOf = (value) => (Number.isFinite(value) && value >= 0 && value <= LAST_TIME ? value : 0);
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

  // The side that won a leg from this score, or -1 when the numbers cannot be such a leg
  function legWinner(leg, start) {
    if (!Array.isArray(leg) || leg.length < 3) return -1;
    const [starter, darts, ...visits] = leg;
    const isVisit = (points) => Number.isInteger(points) && points >= -1 && points <= 180;
    if (![0, 1].includes(starter) || ![1, 2, 3].includes(darts) || !visits.every(isVisit)) return -1;
    const left = [start, start];
    visits.forEach((points, i) => { left[(starter + i) % 2] -= Math.max(0, points) });
    const last = (starter + visits.length - 1) % 2;
    return left[last] === 0 && left[1 - last] > 0 ? last : -1;
  }

  // Only visits that add up to the stored result of their match: a corrected result has no history any more
  function cleanVisits(visits, state) {
    const clean = {};
    for (const match of state.matches) {
      if (match.status !== 'done' || match.walkover || !match.legs || !visits || !Object.hasOwn(visits, match.id)) continue;
      const legs = visits[match.id];
      if (!Array.isArray(legs)) continue;
      const winners = legs.map((leg) => legWinner(leg, Tournament.core.startOf(state)));
      const won = (side) => winners.filter((winner) => winner === side).length;
      if (!winners.includes(-1) && won(0) === match.legs[0] && won(1) === match.legs[1]) clean[match.id] = legs;
    }
    return clean;
  }

  // Left out when there is none
  function visitsPart(visits, state) {
    const clean = cleanVisits(visits, state);
    return Object.keys(clean).length ? { visits: clean } : {};
  }

  // A stored { state, stats, title, visits } as far as it can be read, or null
  function readCup(raw) {
    const state = raw && Tournament.restore(JSON.stringify(raw.state));
    if (!state) return null;
    const title = Tournament.core.isName(raw.title) ? { title: raw.title } : {};
    return { state, stats: cleanStats(raw.stats, state), ...title, ...visitsPart(raw.visits, state) };
  }
  // What is written for a tournament
  const record = (cup) => ({ state: cup.state, stats: cup.stats || {}, ...(cup.title ? { title: cup.title } : {}),
    ...visitsPart(cup.visits, cup.state) });

  function put(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true } catch (e) { warn(e); return false }
  }
  function drop(key) {
    try { localStorage.removeItem(key); return true } catch (e) { warn(e); return false }
  }

  // { state, stats } plus title and visits when it has them, or null
  function load() {
    try { return readCup(JSON.parse(localStorage.getItem(SLOT))) } catch (e) { warn(e); return null }
  }
  // true only when the browser answers and holds no tournament at all, so that unreadable never counts as removed
  function absent() {
    try { return localStorage.getItem(SLOT) === null } catch (e) { warn(e); return false }
  }
  // something is stored that does not load as a tournament; a locked browser cannot tell, so it is not said then
  function unreadable() {
    try { return localStorage.getItem(SLOT) !== null && !load() } catch (e) { warn(e); return false }
  }

  // The archive as it is stored, newest first. Entries that cannot be read are kept as they are.
  function shelf() {
    try {
      const list = JSON.parse(localStorage.getItem(ARCHIVE));
      return Array.isArray(list) ? list : [];
    } catch (e) { warn(e); return [] }
  }

  let droppedHere = 0;   // without session storage the count lasts as long as the page
  function droppedSoFar() {
    try { return Math.max(droppedHere, Number(sessionStorage.getItem(DROPPED)) || 0) } catch (e) { warn(e); return droppedHere }
  }
  function setDropped(count) {
    droppedHere = count;
    try {
      if (count) sessionStorage.setItem(DROPPED, String(count));
      else sessionStorage.removeItem(DROPPED);
    } catch (e) { warn(e) }
  }
  function noteDropped(count) {
    if (count > 0) setDropped(droppedSoFar() + count);
  }
  // How many archived tournaments had to go since the last call
  function takeDropped() {
    const count = droppedSoFar();
    setDropped(0);
    return count;
  }

  /* Writes the newest entries that fit the limits and that the browser takes. The oldest go one by one,
     but the browser refusing never takes it below atLeast entries: then nothing is written (false). */
  function writeShelf(entries, atLeast) {
    const kept = entries.slice(0, MAX_ARCHIVED);
    while (JSON.stringify(kept).length > MAX_ARCHIVE_CHARS) kept.pop();
    while (!put(ARCHIVE, kept)) {
      if (kept.length <= atLeast) return false;
      kept.pop();
    }
    noteDropped(entries.length - kept.length);
    return true;
  }

  const textAt = (key) => { try { return localStorage.getItem(key) } catch (e) { warn(e); return null } };
  function putText(key, text) {
    try { localStorage.setItem(key, text); return true } catch (e) { warn(e); return false }
  }

  /* false when the browser does not take it (full, locked); the caller has to say so. The archive gives up
     its oldest entry per try, so that an interruption costs no more than was already needed. When even that
     does not help, the archive is put back as it was. */
  function save(cup) {
    const data = record(cup);
    if (put(SLOT, data)) return true;
    const before = textAt(ARCHIVE), archive = shelf();
    if (!archive.length) return false;
    for (let keep = archive.length - 1; keep >= 0 && put(ARCHIVE, archive.slice(0, keep)); keep--) {
      if (!put(SLOT, data)) continue;
      noteDropped(archive.length - keep);
      return true;
    }
    // What does not fit any more is counted against what is really stored
    if (!putText(ARCHIVE, before) && !writeShelf(archive, 0)) noteDropped(archive.length - shelf().length);
    return false;
  }
  function clear() { return drop(SLOT) }

  // Every entry of the shelf with an id of its own: one with a taken id gets a free one; without an id, null
  function numbered(list) {
    const taken = new Set(list.map((entry) => (entry && isId(entry.id) ? entry.id : null)));
    const given = new Set();
    let free = 0;
    return list.map((entry) => {
      if (!entry || !isId(entry.id)) return { entry, id: null };
      let { id } = entry;
      if (given.has(id)) {
        do free++; while (taken.has(free));
        id = free;
      }
      given.add(id);
      return { entry, id };
    });
  }

  function nextId(list) {
    const used = new Set(numbered(list).map((one) => one.id).filter((id) => id !== null));
    let id = 1 + Math.max(0, ...used);
    if (!isId(id)) for (id = 1; used.has(id); id++);
    return id;
  }

  // Puts a copy of the tournament on top of the archive; older ones make room only if atLeast allows it
  function shelve(cup, atLeast) {
    const old = shelf();
    const entry = { id: nextId(old), savedAt: Date.now(), ...record(cup) };
    return JSON.stringify([entry]).length <= MAX_ARCHIVE_CHARS && writeShelf([entry, ...old], atLeast);
  }

  const isPlayed = (match) => match.status === 'done' && !match.walkover && !!match.legs && match.startSeq !== null;

  // At least one match of it was played: it is archived when it goes
  const keeps = (cup) => !!cup && cup.state.matches.some(isPlayed);

  /* The archive goes back to the stored text it had, and with it what had to make room, so that a later try
     files the tournament once. false when the browser does not take that: the new copy then stays. */
  function unshelve(text, dropped) {
    if (!(text === null ? drop(ARCHIVE) : putText(ARCHIVE, text))) return false;
    setDropped(dropped);
    return true;
  }

  /* The running tournament leaves its place, for a new one: { removed, archived }. It is archived when at
     least one match was played. When it cannot be filed it stays, with unfiled: true, unless the caller
     asks for it to go anyway. */
  function retire(anyway = false) {
    const cup = load();
    if (!keeps(cup)) return { removed: clear(), archived: false };
    // Copied first, so that nothing is gone if this is interrupted
    const before = textAt(ARCHIVE), dropped = droppedSoFar();
    if (shelve(cup, Infinity)) {
      if (clear()) return { removed: true, archived: true };
      return { removed: false, archived: !unshelve(before, dropped) };
    }
    // Without room beside it, it leaves first, and older ones of the archive make room
    const stored = textAt(SLOT);
    if (!clear()) return { removed: false, archived: false };
    if (shelve(cup, 1)) return { removed: true, archived: true };
    if (!anyway && putText(SLOT, stored)) return { removed: false, archived: false, unfiled: true };
    return { removed: true, archived: false };
  }

  // The earlier tournaments that can be read, newest first: { id, savedAt, state, stats } plus title and visits
  function archived() {
    return numbered(shelf()).map(({ entry, id }) => {
      const cup = id !== null && readCup(entry);
      return cup ? { id, savedAt: timeOf(entry.savedAt), ...cup } : null;
    }).filter(Boolean);
  }

  // true when the entry the list shows under this id was there and is gone; no other one goes with it
  function removeArchived(id) {
    const all = shelf(), at = numbered(all).findIndex((one) => one.id !== null && one.id === id);
    return at >= 0 && put(ARCHIVE, all.filter((_, i) => i !== at));
  }

  // Clean addresses on the web, file names when the app is opened from disk
  const address = (page, query) => (location.protocol === 'file:' ? page + '.html' : '/' + page) + (query || '');

  window.TournamentStore = { SLOT, ARCHIVE, load, absent, unreadable, save, clear, keeps, retire, archived, removeArchived, takeDropped, address };
})();
