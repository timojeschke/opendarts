// A result entered by hand: thrown without the app, so there is no board, no time and no statistics.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tournament, plain, create, find, start, beat } from './tournament-helper.mjs';
import { loadWindow } from './tournament-page-helper.mjs';

const enter = (state, a, b, legs = [2, 1]) => {
  const match = find(state, a, b);
  return Tournament.enterResult(state, match.id, match.players[0] === a ? legs : legs.slice().reverse());
};
const get = (state, id) => plain(state.matches.find((m) => m.id === id));

test('a result by hand finishes an open match, counts in the table and is recognisable', () => {
  const before = create(3);
  const id = find(before, 'p1', 'p2').id;
  const state = enter(before, 'p1', 'p2');
  const match = get(state, id);
  assert.deepEqual([match.status, match.walkover, match.startedAt, match.endedAt, match.writer], ['done', false, 0, 0, null]);
  assert.equal(Tournament.isByHand(match), true);
  assert.deepEqual(plain(Tournament.table(state)).find((r) => r.id === 'p1').points, 1);
  assert.equal(get(before, id).status, 'open', 'the old state is untouched');
  assert.equal(JSON.stringify(Tournament.restore(JSON.stringify(state))), JSON.stringify(state));
});

test('a played match and a walkover are not by hand', () => {
  const played = beat(create(3), 'p1', 'p2', 0, 5000);
  assert.deepEqual(plain(played.matches.map(Tournament.isByHand)), [false, false, false]);
  const walkover = Tournament.leave(create(3), 'p1', 0);
  assert.ok(walkover.matches.every((m) => !Tournament.isByHand(m)));
});

test('only a valid result for the legs of the match is taken', () => {
  const state = create(3);
  for (const legs of [[2, 2], [1, 0], [3, 0], [2, -1], [2], null, [1.5, 2]]) {
    assert.throws(() => Tournament.enterResult(state, 'l1', legs), /Invalid result/, JSON.stringify(legs));
  }
});

test('a running, a finished or an unknown match takes no result by hand', () => {
  const running = start(create(3), 'p1', 'p2', 1000);
  assert.throws(() => Tournament.enterResult(running, find(running, 'p1', 'p2').id, [2, 0]), /has not been started/);
  const done = beat(create(3), 'p1', 'p2', 0, 1000);
  assert.throws(() => Tournament.enterResult(done, done.matches.find((m) => m.status === 'done').id, [2, 0]), /has not been started/);
  assert.throws(() => Tournament.enterResult(create(3), 'nope', [2, 0]), /Unknown match/);
});

test('a match of a player who plays or writes on a board takes no result by hand', () => {
  const playing = start(create(4, { boards: 2 }), 'p1', 'p2', 1000);
  assert.throws(() => enter(playing, 'p1', 'p3'), /busy on another board/);
  const writing = start(create(5), 'p1', 'p2', 1000, 'p3');
  assert.throws(() => enter(writing, 'p3', 'p4'), /busy on another board/);
});

test('a free match takes its result while every board is occupied', () => {
  const state = start(create(4), 'p1', 'p2', 1000);
  const next = enter(state, 'p3', 'p4');
  assert.equal(find(next, 'p1', 'p2').status, 'running');
  assert.equal(next.matches.filter((m) => m.status === 'done').length, 1);
});

test('a result by hand can be corrected until something depends on it', () => {
  let state = create(4, { format: 'knockout' });
  state = enter(state, 'p1', 'p4');
  state = enter(state, 'p2', 'p3');
  const corrected = Tournament.correct(state, 'k1-1', [0, 2]);
  assert.deepEqual(get(corrected, 'k2-1').players, ['p4', 'p2']);
  assert.equal(Tournament.isByHand(get(corrected, 'k1-1')), true);
  const final = enter(corrected, 'p4', 'p2');
  assert.throws(() => Tournament.correct(final, 'k1-1', [2, 0]), /depends on this result/);
});

test('in the bracket a result by hand stays when an earlier change rebuilds the other matches', () => {
  let state = enter(create(4, { format: 'knockout' }), 'p1', 'p4');
  state = Tournament.leave(state, 'p1', 0);
  assert.deepEqual(get(state, 'k1-1').legs, [2, 1]);
});

test('a result by hand takes no time away from the estimate and does not count as a measured match', () => {
  const state = create(4);
  const entered = enter(state, 'p1', 'p2');
  assert.equal(Tournament.estimate(entered, 5000), Tournament.estimate(state, 5000) / 6 * 5);
});

test('the statistics of a match entered by hand stay empty, not zero', () => {
  const window = loadWindow(['assets/tournament-view.js']);
  let state = window.Tournament.create({ names: ['Alex', 'Robin'], format: 'league', legsToWin: 2 });
  state = window.Tournament.enterResult(state, 'l1', [2, 0]);
  const rows = plain(window.TournamentView.statistics({ state, stats: {} }).rows);
  assert.deepEqual(rows.map((r) => [r.high, r.max180]), [['–', '–'], ['–', '–']]);
});
