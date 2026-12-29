// Invalid options and events must throw; the limits of the option tables must be accepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PERMUTATION = [5, 17, 3, 12, 8, 20, 1, 14, 9, 6, 19, 2, 11, 16, 4, 13, 10, 18, 7, 15];
const SEVEN = [20, 10, 5, 1, 2, 3, 4];

const CASES = {
  atc: {
    good: [{}, { players: 1 }, { players: 8 }, { order: 'down', bull: 0, field: 'treble', jump: 0 }, { order: 'random', draws: PERMUTATION }],
    bad: [{ players: 0 }, { players: 9 }, { players: 1.5 }, { order: 'sideways' }, { bull: 2 }, { field: 'single' }, { jump: true },
      { order: 'up', draws: PERMUTATION }, { order: 'random' }, { order: 'random', draws: PERMUTATION.slice(1) },
      { order: 'random', draws: [...PERMUTATION.slice(1), 17] }, { order: 'random', draws: [...PERMUTATION.slice(1), 21] },
      { order: 'random', draws: [...PERMUTATION.slice(1), 0] }, { seats: 2 }],
  },
  killer: {
    good: [{ draws: [20, 10] }, { draws: SEVEN.concat(6), players: 8, lives: 10 }, { draws: [1, 2], lives: 1, mode: 'double', ownNumber: 0, numbers: 'throw' }],
    bad: [{}, { draws: [20], players: 1 }, { draws: [20, 10], players: 9 }, { draws: [20, 10], lives: 0 }, { draws: [20, 10], lives: 11 },
      { draws: [20, 10], mode: 'sum' }, { draws: [20, 10], ownNumber: 2 }, { draws: [20, 10], numbers: 'dice' },
      { draws: [20, 20] }, { draws: [20, 21] }, { draws: [20, 0] }, { draws: [20, 10, 5] }, { draws: [20, 10.5] }],
  },
  shanghai: {
    good: [{}, { rounds: 20, shanghaiWins: 0, players: 8 }, { players: 1 }],
    bad: [{ rounds: 8 }, { rounds: 0 }, { shanghaiWins: 2 }, { shanghaiWins: true }, { players: 0 }, { players: 9 }, { draws: [1] }],
  },
  baseball: {
    good: [{}, { innings: 3, bull: 1, extra: 'ten', players: 8 }],
    bad: [{ innings: 5 }, { bull: 2 }, { extra: 'twelve' }, { players: 0 }, { players: 9 }, { dice: 1 }],
  },
};

const BAD_EVENTS = [null, {}, { type: 'jump' }, { type: 'dart', n: 21, m: 1 }, { type: 'dart', n: 0, m: 1 }, { type: 'dart', n: 25, m: 3 },
  { type: 'dart', n: 20 }, { type: 'fix', i: 'a', n: 20, m: 1 }, { type: 'fix', i: 1, n: 21, m: 1 }];

for (const [game, cases] of Object.entries(CASES)) {
  const model = await import(pathToFileURL(resolve(HERE, `${game}.mjs`)).href);
  test(`${game}: valid options are accepted`, () => {
    cases.good.forEach((options) => assert.doesNotThrow(() => model.start(options), JSON.stringify(options)));
  });
  test(`${game}: invalid options throw`, () => {
    cases.bad.forEach((options) => assert.throws(() => model.start(options), JSON.stringify(options)));
  });
  test(`${game}: invalid events throw and leave the state unchanged`, () => {
    const state = model.start(cases.good[cases.good.length === 1 ? 0 : 1]);
    const before = JSON.stringify(state);
    BAD_EVENTS.forEach((event) => assert.throws(() => model.step(state, event), JSON.stringify(event)));
    assert.equal(JSON.stringify(state), before);
  });
}
