// Plays every hand-written example on its rule model and compares the stated fields after every input.
// Every rule number of a sheet needs an example that names it AND in which the model reports it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const RINGS = { S: 1, D: 2, T: 3 };

function dartOf(text) {
  if (text === 'M') return { n: 0, m: 0 };
  if (text === 'SB') return { n: 25, m: 1 };
  if (text === 'DB') return { n: 25, m: 2 };
  const parts = /^([SDT])(\d+)$/.exec(text);
  assert.ok(parts, `unreadable dart ${text}`);
  return { n: Number(parts[2]), m: RINGS[parts[1]] };
}

// These games take every fix at once: "fixopen" is a plain fix for their models and "ok" is no model event.
const FIX_SOFORT = new Set(['100darts', 'bobs27', 'doppelrunde', 'halveit', 't20']);

function eventOf(text, fixSofort) {
  if (text === 'next' || text === 'undo' || text === 'ok') return { type: text };
  const fix = /^(fix|fixopen) (\d+) (\S+)$/.exec(text);
  return fix ? { type: fixSofort ? 'fix' : fix[1], i: Number(fix[2]), ...dartOf(fix[3]) } : { type: 'dart', ...dartOf(text) };
}

const pick = (state, fields) => Object.fromEntries(fields.map((f) => [f, state[f]]));
const ruleNumber = (tag) => tag.split('/')[0];

// Returns the rule numbers the model reported while the example was played.
function play(model, example, fixSofort) {
  let state = model.start(example.options);
  const reported = new Set(state.rules.map(ruleNumber));
  let expected = example.start;
  assert.deepEqual(pick(state, Object.keys(expected)), expected, `${example.id}: start`);
  example.steps.forEach((item, i) => {
    const before = JSON.stringify(state);
    const next = item.rejected ? null : fixSofort && item.do === 'ok' ? state : model.step(state, eventOf(item.do, fixSofort));
    if (item.rejected) assert.throws(() => model.step(state, eventOf(item.do, fixSofort)), `${example.id}: step ${i + 1} must be rejected`);
    assert.equal(JSON.stringify(state), before, `${example.id}: step ${i + 1} changed the given state`);
    if (next) state = next;
    state.rules.forEach((tag) => reported.add(ruleNumber(tag)));
    expected = { ...expected, ...item.expect };
    assert.deepEqual(pick(state, Object.keys(expected)), expected, `${example.id}: after step ${i + 1} (${item.do})`);
  });
  return reported;
}

// x01 and cricket keep their examples in another shape (state fields, dart text); the game gate (S1) plays them on the model
// and on the page. Every other game is played here by default, so a new game needs no change in this file.
const GATE_ONLY = new Set(['x01', 'cricket']);
const games = readdirSync(resolve(HERE, 'examples')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((g) => !GATE_ONLY.has(g));
test('there are examples to play', () => assert.ok(games.length > 0));

for (const game of games) {
  const examples = JSON.parse(readFileSync(resolve(HERE, 'examples', `${game}.json`), 'utf8'));
  const model = await import(pathToFileURL(resolve(HERE, `${game}.mjs`)).href);
  const covered = new Set();
  for (const example of examples) {
    test(`${game}: ${example.id}`, () => {
      const reported = play(model, example, FIX_SOFORT.has(game));
      example.rules.forEach((rule) => {
        assert.ok(reported.has(rule), `${example.id} names ${rule}, but the model never reports it`);
        covered.add(rule);
      });
    });
  }
  test(`${game}: every rule of the sheet has an example`, () => {
    const sheet = readFileSync(resolve(HERE, 'rules', `${game}.md`), 'utf8');
    const rules = [...sheet.matchAll(/^\| ([A-Z0-9]+-\d+) \|/gm)].map((m) => m[1]);
    assert.ok(rules.length > 0);
    assert.deepEqual(rules.filter((rule) => !covered.has(rule)), []);
  });
}
