// Rules a tournament is played with: 501 or 301, double or single out, and a longer final.
import test from 'node:test';
import assert from 'node:assert/strict';
import { create, kernel } from './tournament-dom.mjs';
import { plain } from './tournament-page-helper.mjs';

const NAMES = ['Alex', 'Robin', 'Sam', 'Kim'];
const restored = (state) => kernel.restore(JSON.stringify(state));
const lengths = (state) => state.matches.filter((m) => m.stage === 'knockout').map((m) => m.id + ':' + m.legsToWin);
const MINUTE = 60000;

test('a plain tournament names none of the rules, whether they are given or left out', () => {
  const plainCup = create(NAMES, { format: 'knockout', legsToWin: 2 });
  const spelled = create(NAMES, { format: 'knockout', legsToWin: 2, start: 501, out: 'double', finalLegs: 2 });
  assert.deepEqual(spelled, plainCup);
  assert.deepEqual(Object.keys(plainCup).filter((k) => ['start', 'out', 'finalLegs'].includes(k)), []);
  assert.deepEqual([kernel.core.startOf(plainCup), kernel.core.outOf(plainCup)], [501, 'double']);
});

test('301, single out and a longer final are kept in the state and read back', () => {
  const state = create(NAMES, { format: 'knockout', legsToWin: 2, start: 301, out: 'single', finalLegs: 3, thirdPlace: true });
  assert.deepEqual([state.start, state.out, state.finalLegs], [301, 'single', 3]);
  assert.deepEqual(lengths(state), ['k1-1:2', 'k1-2:2', 'k2-1:3', 'k3rd:2']);
  assert.deepEqual(plain(restored(state)), state);
});

test('a league knows no final: only its score to start from is kept', () => {
  const state = create(NAMES, { start: 301, finalLegs: 5 });
  assert.deepEqual([state.start, Object.hasOwn(state, 'finalLegs')], [301, false]);
});

test('with two players the only match is the final', () => {
  const state = create(['Alex', 'Robin'], { format: 'knockout', finalLegs: 4 });
  assert.deepEqual(lengths(state), ['k1-1:4']);
  assert.ok(restored(state));
});

test('the final after a league has its own length, and the result by hand has to fit it', () => {
  let state = create(NAMES, { format: 'league-knockout', cut: 2, finalLegs: 3 });
  // The lower player number wins, so the table has no tie
  const number = (id) => Number(id.slice(1));
  for (const { id, players } of state.matches.filter((m) => m.stage === 'league')) {
    state = plain(kernel.enterResult(state, id, number(players[0]) < number(players[1]) ? [1, 0] : [0, 1]));
  }
  assert.deepEqual(lengths(state), ['k1-1:3']);
  assert.throws(() => kernel.enterResult(state, 'k1-1', [1, 0]), /3 legs/);
  assert.ok(restored(plain(kernel.enterResult(state, 'k1-1', [3, 2]))));
});

test('values no tournament can have are refused when creating', () => {
  const bad = [[{ start: 701 }, /starts at 501 or 301/], [{ start: '301' }, /starts at/], [{ out: 'master' }, /double or single/],
    [{ out: null }, /double or single/], [{ finalLegs: 0 }, /final must be 1 to 11/], [{ finalLegs: 12 }, /final must be/],
    [{ finalLegs: 1.5 }, /final must be/]];
  for (const [options, reason] of bad) {
    assert.throws(() => create(NAMES, { format: 'knockout', ...options }), reason, JSON.stringify(options));
  }
});

test('a stored start score is 301 or absent', () => {
  const state = create(NAMES, { start: 301 });
  assert.equal(restored(state).start, 301);
  for (const start of [501, 701, '301', null]) assert.equal(restored({ ...state, start }), null, String(start));
});

test('a stored way out is single or absent', () => {
  const state = create(NAMES, { out: 'single' });
  assert.equal(restored(state).out, 'single');
  for (const out of ['double', 'master', true, null]) assert.equal(restored({ ...state, out }), null, String(out));
});

test('a stored final length must fit the bracket and differ from the other matches', () => {
  const state = create(NAMES, { format: 'knockout', legsToWin: 2, finalLegs: 3 });
  for (const finalLegs of [2, 4, 0, 12, '3', null]) assert.equal(restored({ ...state, finalLegs }), null, String(finalLegs));
  const league = create(NAMES);
  assert.equal(restored({ ...league, finalLegs: 3 }), null, 'a league has no final');
  const changed = (id, legsToWin) => ({ ...state, matches: state.matches.map((m) => (m.id === id ? { ...m, legsToWin } : m)) });
  assert.equal(restored(changed('k2-1', 2)), null, 'a final as short as the rest');
  assert.equal(restored(changed('k1-1', 3)), null, 'a first round as long as the final');
  assert.ok(restored(state));
  const even = create(NAMES, { format: 'knockout', legsToWin: 2 });
  const longer = even.matches.map((m) => (m.id === 'k2-1' ? { ...m, legsToWin: 3 } : m));
  assert.equal(restored({ ...even, matches: longer }), null, 'a longer final nobody chose');
  assert.equal(restored({ ...even, finalLegs: 2 }), null, 'a final length that is no different is never written');
});

test('before the first match the estimate scales with 301 and counts the longer final', () => {
  const estimate = (options) => kernel.estimate(kernel.create({ names: NAMES, format: 'knockout', legsToWin: 2, ...options }), 0);
  const perLeg = 4 * MINUTE;
  // one board: two matches of 2.5 expected legs, then the final
  assert.equal(estimate({}), perLeg * 7.5);
  assert.equal(estimate({ finalLegs: 5 }), perLeg * (5 + 7));
  assert.equal(estimate({ start: 301 }), Math.round(perLeg * 7.5 * 301 / 501));
});

test('a played match gives the leg time, which the longer final gets more often', () => {
  let state = kernel.create({ names: NAMES, format: 'knockout', legsToWin: 2, finalLegs: 5, start: 301 });
  state = kernel.start(state, kernel.nextMatches(state)[0], 0);
  state = kernel.finish(state, 'k1-1', [2, 0], 10 * MINUTE);
  // 10 minutes for 2.5 expected legs; one semi-final of 2.5 and the final of 7 expected legs remain
  assert.equal(kernel.estimate(state, 10 * MINUTE), 4 * MINUTE * 9.5);
});
