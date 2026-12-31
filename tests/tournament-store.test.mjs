// The stored tournament of one browser (assets/tournament-store.js): only what the kernel accepts comes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, loadWindow, plain } from './tournament-page-helper.mjs';

const STORE = ['assets/tournament-store.js'];
const NAMES = ['Alex', 'Robin', 'Sam'];

function setup(options) {
  const window = loadWindow(STORE, options);
  const state = window.Tournament.create({ names: NAMES, format: 'league', legsToWin: 2 });
  return { window, state, store: window.TournamentStore, storage: window.localStorage };
}

test('a saved tournament comes back with its statistics', () => {
  const { store, state } = setup();
  const stats = { [state.matches[0].id]: [{ high: 120, max180: 1 }, { high: 0, max180: 0 }] };
  assert.equal(store.save({ state, stats }), true);
  assert.deepEqual(plain(store.load()), plain({ state, stats }));
});

test('the title of a tournament is kept; an unreadable one is dropped, older data has none', () => {
  const { store, state, storage } = setup();
  store.save({ state, stats: {}, title: 'Freitagsrunde' });
  assert.equal(store.load().title, 'Freitagsrunde');
  for (const title of ['', 'x'.repeat(41), 7, 'a\u202eb', undefined]) {
    storage.data['od-tournament-v1'] = JSON.stringify({ state, stats: {}, title });
    assert.deepEqual(plain(store.load()), plain({ state, stats: {} }), String(title));
  }
});

test('nothing stored, unreadable text and a foreign structure give no tournament and no exception', () => {
  for (const text of [undefined, '', 'not json', 'null', '7', '[]', '{}', '{"state":5}', '{"state":{"players":[]}}']) {
    const storage = fakeStorage(text === undefined ? {} : { 'od-tournament-v1': text });
    assert.equal(setup({ storage }).store.load(), null, String(text));
  }
});

test('a state the kernel refuses is not handed out', () => {
  const { store, state, storage } = setup();
  const broken = plain(state);
  broken.matches[0].players = [broken.players[0].id, 'nobody'];
  storage.data['od-tournament-v1'] = JSON.stringify({ state: broken, stats: {} });
  assert.equal(store.load(), null);
});

test('statistics of unknown matches and malformed lines are dropped, the tournament stays', () => {
  const { store, state, storage } = setup();
  const [first, second, third] = state.matches.map((m) => m.id);
  const good = { high: 40, max180: 0 };
  const stats = { ghost: [good, good], [first]: [good], [second]: [good, { high: -1, max180: 0 }], [third]: [good, { high: 1, max180: '2' }] };
  storage.data['od-tournament-v1'] = JSON.stringify({ state, stats });
  assert.deepEqual(plain(store.load().stats), {});
});

test('full or locked storage is reported by the return value, never thrown', () => {
  const { store, state, storage } = setup();
  storage.full = true;
  assert.equal(store.save({ state, stats: {} }), false);
  storage.locked = true;
  assert.equal(store.save({ state, stats: {} }), false);
  assert.equal(store.clear(), false);
  assert.equal(store.load(), null);
});

test('clear removes the tournament', () => {
  const { store, state, storage } = setup();
  store.save({ state, stats: {} });
  assert.equal(store.clear(), true);
  assert.deepEqual(plain(storage.data), {});
});

test('addresses are clean on the web and file names from disk', () => {
  assert.equal(setup().store.address('x01', '?turnier=m1'), '/x01?turnier=m1');
  assert.equal(setup({ extra: { location: { protocol: 'file:' } } }).store.address('turnier'), 'turnier.html');
});
