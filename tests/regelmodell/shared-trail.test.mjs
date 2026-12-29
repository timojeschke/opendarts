// Every step copied all earlier states of the attempt again; one long random game then ran for minutes.
import assert from 'node:assert/strict';
import test from 'node:test';

const MODELS = { 121: {}, 61: {}, leiter170: {}, random: { mode: 'together', draws: [100, 90, 80] } };

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(deepFreeze); }
  return value;
};

const DART = { type: 'dart', n: 1, m: 1 };
const loadGame = async (game, options) => {
  const { start, step } = await import(`./${game}.mjs`);
  return { first: deepFreeze(start({ players: 1, ...options })), step: (state, event) => deepFreeze(step(state, event)) };
};

for (const [game, options] of Object.entries(MODELS)) {
  test(`${game}: a step reuses the stored earlier states and never writes to them`, async () => {
    const { first, step } = await loadGame(game, options);
    const events = [DART, { type: 'dart', n: 2, m: 1 }, { type: 'fixopen', i: 1, n: 3, m: 1 }, { type: 'ok' }, { type: 'undo' }, { type: 'next' }, DART];
    let state = first;
    let reused = 0;
    for (const event of events) {
      const after = step(state, event);
      const kept = Math.min(state.trail.length, after.trail.length);
      for (let k = 0; k < kept; k += 1) assert.equal(after.trail[k], state.trail[k], `${event.type}: entry ${k} was copied`);
      if (event.type === 'dart') assert.equal(after.begin, state.begin, 'the start of the visit was copied');
      reused += kept;
      state = after;
    }
    assert.ok(reused >= 8, `the example must keep earlier states, saw ${reused}`);
  });

  // The stored state must own its darts: next fills the visit in place, one missed dart after the other.
  test(`${game}: undo after next on an empty visit takes back only the last missed dart`, async () => {
    const { first, step } = await loadGame(game, options);
    const undone = step(step(first, { type: 'next' }), { type: 'undo' });
    assert.equal(undone.visit.length, 2);
  });
}
