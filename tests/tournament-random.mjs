// Plays whole tournaments with random results, leaving, joining and corrections and checks the rules after every step.
import assert from 'node:assert/strict';
import { Tournament, create } from './tournament-helper.mjs';

const SEED = 20260;
const FORMATS = ['league', 'knockout', 'league-knockout'];
const REFUSALS = /Too late|is full|Cannot join|is over|last player|played match/;

// Small seeded generator (mulberry32): the same run every time
function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.below = (n) => Math.floor(next() * n);
  next.pick = (list) => list[next.below(list.length)];
  return next;
}

function result(rng, legsToWin) {
  const legs = [legsToWin, rng.below(legsToWin)];
  return rng() < 0.5 ? legs : legs.reverse();
}

// A result by hand for any open match whose players are free, or null
function enterStep(state, rng, seen) {
  const busy = Tournament.core.busy(state);
  const free = state.matches.filter((m) => Tournament.core.isPlayable(state, m) && !m.players.some((id) => busy.has(id)));
  if (!free.length) return null;
  const match = rng.pick(free);
  seen.add('by hand');
  return Tournament.enterResult(state, match.id, result(rng, match.legsToWin));
}

function playStep(state, rng, now, seen) {
  const entered = rng() < 0.1 ? enterStep(state, rng, seen) : null;
  if (entered) return entered;
  const running = state.matches.filter((m) => m.status === 'running');
  const proposals = Tournament.nextMatches(state);
  const seats = proposals.flatMap((p) => [...p.players, p.writer]).filter(Boolean);
  assert.equal(new Set(seats).size, seats.length, 'a proposal uses somebody twice');
  if (proposals.length && (!running.length || rng() < 0.6)) return Tournament.start(state, rng.pick(proposals), now);
  assert.ok(running.length, 'nothing runs and nothing can be started: the tournament is stuck');
  const match = rng.pick(running);
  return Tournament.finish(state, match.id, result(rng, match.legsToWin), now);
}

function change(state, rng, now, joins) {
  const roll = rng();
  const active = state.players.filter((p) => p.left === null);
  if (roll < 0.015 && active.length > 2) return Tournament.leave(state, rng.pick(active).id, now);
  if (roll < 0.03 && joins.left > 0) { joins.left--; return Tournament.join(state, 'Late') }
  if (roll < 0.06) {
    const played = state.matches.filter((m) => m.status === 'done' && m.legs && !m.walkover && !m.void);
    if (played.length) { const match = rng.pick(played); return Tournament.correct(state, match.id, result(rng, match.legsToWin)) }
  }
  if (roll < 0.07) return Tournament.setBoards(state, 1 + rng.below(6));
  return null;
}

function step(state, rng, now, joins, seen) {
  try {
    const changed = change(state, rng, now, joins);
    if (changed) return changed;
  } catch (e) {
    if (!REFUSALS.test(e.message)) throw e;
  }
  return playStep(state, rng, now, seen);
}

function checkBoards(state) {
  const seats = state.matches.filter((m) => m.status === 'running').flatMap((m) => [...m.players, m.writer]).filter(Boolean);
  assert.equal(new Set(seats).size, seats.length, 'somebody is on two boards');
  const league = state.matches.filter((m) => m.stage === 'league').map((m) => m.players.slice().sort().join());
  assert.equal(new Set(league).size, league.length, 'a league pair exists twice');
}

function checkRestore(state, text) {
  assert.equal(JSON.stringify(Tournament.restore(text)), text, 'restore differs');
}

// A finished tournament names a champion, and a second if at least two were drawn into the bracket
function checkPlaces(state) {
  const taken = (place) => Tournament.standings(state).some((entry) => entry.place === place);
  assert.ok(taken(1), 'a finished tournament has no first place');
  const drawn = new Set(state.matches.filter((m) => m.stage === 'knockout').flatMap((m) => m.players).filter(Boolean));
  assert.ok(drawn.size < 2 || taken(2), 'a finished tournament has no second place');
}

function run(count, boards, rng, seen) {
  const format = FORMATS[(count + boards) % FORMATS.length];
  const cut = rng.pick([2, 4, 8].filter((c) => c <= count));
  const rules = { start: rng.pick(Tournament.core.STARTS), out: rng.pick(Tournament.core.OUTS), finalLegs: 1 + rng.below(4) };
  let state = create(count, { format, cut, boards, legsToWin: 1 + rng.below(3), thirdPlace: rng() < 0.5, ...rules });
  const joins = { left: 2 };
  let text = JSON.stringify(state);
  for (let turn = 0; !Tournament.isOver(state); turn++) {
    assert.ok(turn < 3000, 'the tournament does not end');
    const before = state;
    state = step(before, rng, turn * 1000, joins, seen);
    assert.equal(JSON.stringify(before), text, 'the old state was changed');
    text = JSON.stringify(state);
    checkBoards(state);
    // Reading back costs as much as many steps: every step for small fields, a sample for large ones
    if (count <= 8 || turn % 16 === 0) checkRestore(state, text);
  }
  checkRestore(state, text);
  checkPlaces(state);
  for (const match of state.matches) seen.add(match.stage);
  if (state.start) seen.add('301');
  if (state.finalLegs && state.matches.some((m) => m.legsToWin === state.finalLegs && m.stage === 'knockout' && m.legs)) {
    seen.add('final length');
  }
  if (state.players.some((p) => p.left)) seen.add('left');
  if (state.players.length > count) seen.add('joined');
}

// Every size from 2 to 32 players on each of the given board counts
export function playAllSizes(boardCounts) {
  const seed = SEED + boardCounts[0];
  const rng = random(seed);
  const seen = new Set();
  for (let count = 2; count <= 32; count++) {
    for (const boards of boardCounts) {
      try { run(count, boards, rng, seen) } catch (e) {
        e.message = count + ' players, ' + boards + ' boards, seed ' + seed + ': ' + e.message;
        throw e;
      }
    }
  }
  assert.deepEqual([...seen].sort(), ['301', 'by hand', 'decider', 'final length', 'joined', 'knockout', 'league', 'left'], 'the run reached every path');
}
