// The visits of each leg as the tournament store keeps them (assets/tournament-store.js): what is read back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, loadWindow, plain } from './tournament-page-helper.mjs';

const SLOT = 'od-tournament-v1';
// Starter 0: 180, 3, 180, 3, 141 wins the leg from 501
const LEG = [0, 3, 180, 3, 180, 3, 141];
// The same visits started by the other side: then side 1 wins
const OTHER = [1, 3, 180, 3, 180, 3, 141];

function setup(options = {}) {
  const storage = fakeStorage();
  const { Tournament, TournamentStore: store } = loadWindow(['assets/tournament-store.js'], { storage });
  const created = Tournament.create({ names: ['Alex', 'Robin', 'Sam'], format: 'league', legsToWin: 2, ...options });
  const state = plain(Tournament.enterResult(created, 'l1', [2, 1]));
  const read = (visits) => {
    storage.data[SLOT] = JSON.stringify({ state, stats: {}, visits });
    const cup = store.load();
    assert.deepEqual(plain(cup.state), state, 'the tournament is there either way');
    return cup.visits && plain(cup.visits);
  };
  return { Tournament, cups: store, storage, state, read };
}
const legs = (first) => [first, OTHER, LEG];

test('visits that add up to the result of the match are read back', () => {
  const s = setup();
  assert.deepEqual(s.read({ l1: legs(LEG) }), { l1: legs(LEG) });
  const bust = [0, 1, 180, 3, 180, -1, 100, 3, 40, 3, 1];
  assert.deepEqual(s.read({ l1: legs(bust) }), { l1: legs(bust) });
});

test('a leg with a value no visit can have costs the history of its match', () => {
  const s = setup();
  const at = (i, value) => LEG.map((v, k) => (k === i ? value : v));
  const bad = {
    starter: [at(0, 2), at(0, '0')], darts: [at(1, 0), at(1, 4), at(1, 1.5)],
    points: [at(3, 181), at(3, -2), at(3, 2.5), at(3, null), at(3, '3')],
    shape: [[0, 3], 'leg', null, {}],
    'start score': [[0, 3, 180, 3, 180, 3, 140], [0, 3, 180, 3, 180, 3, 142]],
    'both sides out': [[0, 3, 180, 180, 180, 180, 141, 3, 0, 138, 0]],
  };
  for (const [what, cases] of Object.entries(bad)) {
    for (const leg of cases) assert.equal(s.read({ l1: legs(leg) }), undefined, what + ' ' + JSON.stringify(leg));
  }
});

test('legs that do not add up to the result, and matches without one, have no history', () => {
  const s = setup();
  for (const visits of [{ l1: [LEG, LEG, LEG] }, { l1: [LEG, OTHER] }, { l1: [...legs(LEG), LEG] }, { l1: [...legs(LEG), [0, 3]] },
    { l1: 'x' },
    { l2: [LEG] }, { l9: [LEG] }, null, 'x']) {
    assert.equal(s.read(visits), undefined, JSON.stringify(visits));
  }
  assert.deepEqual(s.read({ l1: legs(LEG), l2: [LEG], l9: 7 }), { l1: legs(LEG) });
});

test('a walkover keeps no visits', () => {
  const s = setup();
  const created = s.Tournament.create({ names: ['Alex', 'Robin'], format: 'knockout', legsToWin: 2 });
  const started = s.Tournament.start(created, s.Tournament.nextMatches(created)[0], 5);
  const state = plain(s.Tournament.leave(started, 'p2', 9));
  assert.deepEqual([state.matches[0].walkover, state.matches[0].legs], [true, [2, 0]]);
  s.storage.data[SLOT] = JSON.stringify({ state, stats: {}, visits: { 'k1-1': [LEG, LEG] } });
  assert.equal(s.cups.load().visits, undefined);
});

test('the start score of the tournament decides what a leg is', () => {
  const s = setup({ start: 301 });
  const short = [0, 3, 180, 3, 121], second = [1, 3, 180, 3, 121];
  assert.deepEqual(s.read({ l1: [short, second, short] }), { l1: [short, second, short] });
  assert.equal(s.read({ l1: legs(LEG) }), undefined);
});

test('the archive keeps the visits and saving writes only those that fit', () => {
  const s = setup();
  s.cups.save({ state: s.state, visits: { l1: legs(LEG), l2: [LEG] } });
  assert.deepEqual(JSON.parse(s.storage.data[SLOT]).visits, { l1: legs(LEG) });
  s.cups.retire();
  assert.deepEqual(plain(s.cups.archived()[0].visits), { l1: legs(LEG) });
});
