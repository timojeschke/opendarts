// Options that the sheets forbid must be refused by `start`; every allowed value must be accepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const load = (game) => import(pathToFileURL(resolve(HERE, `${game}.mjs`)).href);

const SEATS_BAD = [0, 9, 1.5, '2', null];

const CASES = {
  bobs27: {
    good: [{}, { players: 8 }, { bull: 0 }, { outAt: 'zero' }],
    bad: [{ bull: 2 }, { outAt: 'above' }],
  },
  doppelrunde: {
    good: [{}, { players: 8, mode: 'against' }, { order: 'popular', bull: 0 }, { dartsPerDouble: 30 }, { dartsPerDouble: 0 }],
    bad: [{ mode: 'against' }, { mode: 'duel' }, { order: 'spiral' }, { dartsPerDouble: 4 }, { dartsPerDouble: 33 }, { bull: 2 },
      { order: 'random' }, { order: 'random', targets: [1, 2, 3] }, { order: 'row', targets: [1] }],
  },
  halveit: {
    good: [{}, { start: 0 }, { players: 8 }, { list: 'random', targets: [3, 'D', 4, 'T', 5, 6, 7, 'B'] }],
    bad: [{ start: 20 }, { list: 'mixed' }, { list: 'random' }, { list: 'standard', targets: [1] },
      { list: 'random', targets: [3, 'D', 3, 'T', 5, 6, 7, 'B'] }, { list: 'random', targets: [3, 'D', 4, 'D', 5, 6, 7, 'B'] },
      { list: 'random', targets: ['B', 'D', 4, 'T', 5, 6, 7, 3] }],
  },
  t20: {
    good: [{}, { target: 'D' }, { visits: 50 }, { visits: 5 }, { minus: 0 }, { players: 2, mode: 'against' }],
    bad: [{ target: 'T17' }, { visits: 7 }, { visits: 55 }, { visits: 0 }, { minus: 2 }, { mode: 'against' }, { mode: 'solo' }],
  },
  '100darts': {
    good: [{}, { darts: 10 }, { darts: 300 }, { target: 'free' }, { target: 'B' }, { players: 2, mode: 'against' }],
    bad: [{ darts: 0 }, { darts: 5 }, { darts: 15 }, { darts: 310 }, { target: 'T18' }, { mode: 'against' }, { mode: 'solo' }],
  },
};

for (const [game, { good, bad }] of Object.entries(CASES)) {
  test(`${game}: allowed options are accepted`, async () => {
    const model = await load(game);
    good.forEach((options) => assert.doesNotThrow(() => model.start(options), JSON.stringify(options)));
  });
  test(`${game}: forbidden options are refused`, async () => {
    const model = await load(game);
    bad.forEach((options) => assert.throws(() => model.start(options), JSON.stringify(options)));
    SEATS_BAD.forEach((players) => assert.throws(() => model.start({ players }), `players ${players}`));
    assert.throws(() => model.start(undefined));
  });
}
