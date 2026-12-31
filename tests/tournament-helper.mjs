// Loads the tournament kernel (classic scripts, one global) and offers small builders for the tests.
import vm from 'node:vm';
import { liesRoh } from './hilfe.mjs';

const FILES = ['pairings', 'table', 'knockout', 'schedule', 'restore'];
// Run in this realm: globals of a separate vm context are many times slower, which the property test feels
const window = {};
for (const file of [...FILES.map((f) => 'assets/tournament-' + f + '.js'), 'assets/tournament.js']) {
  vm.runInThisContext('(function (window) {' + liesRoh(file) + '\n})', { filename: file })(window);
}
export const Tournament = window.Tournament;

// The state as it would be stored: plain JSON values only
export const plain = (value) => JSON.parse(JSON.stringify(value));

export const NAMES = (count) => Array.from({ length: count }, (_, i) => 'Player ' + (i + 1));

export function create(count, options = {}) {
  return Tournament.create({ names: NAMES(count), format: 'league', legsToWin: 2, ...options });
}

export function find(state, a, b, stage) {
  const match = state.matches.find((m) => (!stage || m.stage === stage) && m.status !== 'done'
    && m.players.includes(a) && m.players.includes(b));
  if (!match) throw new Error('no open match ' + a + ' - ' + b);
  return match;
}

export function freeBoard(state) {
  const used = state.matches.filter((m) => m.status === 'running').map((m) => m.board);
  return Array.from({ length: state.boards }, (_, i) => i + 1).find((board) => !used.includes(board));
}

export function start(state, a, b, now = 0, writer = null) {
  return Tournament.start(state, { matchId: find(state, a, b).id, board: freeBoard(state), writer }, now);
}

// Plays the open match of two players: the winner gets legsToWin, the loser loserLegs
export function beat(state, winner, loser, loserLegs = 0, now = 0, minutes = 0) {
  const match = find(state, winner, loser);
  const running = match.status === 'running' ? state : start(state, winner, loser, now);
  const legs = match.players.map((id) => (id === winner ? match.legsToWin : loserLegs));
  return Tournament.finish(running, match.id, legs, now + minutes * 60000);
}

// results: [[winner, loser, loserLegs], …]
export const play = (state, results) => results.reduce((s, [w, l, legs]) => beat(s, w, l, legs), state);

export const order = (state) => plain(Tournament.table(state)).map((r) => r.id);
export const column = (state, key) => plain(Tournament.table(state)).map((r) => r[key]);
export const matchesOf = (state, stage) => plain(state.matches).filter((m) => m.stage === stage);
export const pairs = (matches) => matches.map((m) => m.players);
