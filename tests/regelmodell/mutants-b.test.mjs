// Mutation check: every deliberately wrong rule variant must be turned red by at least one example.
// A variant is one text replacement on an in-memory copy of a model, loaded through a data: URL.
// The replacement must match the model text exactly once. The play logic is the one of examples.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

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

function eventOf(text) {
  if (text === 'next' || text === 'undo') return { type: text };
  const fix = /^(?:fix|fixopen) (\d+) (\S+)$/.exec(text);   // "fixopen": a fix the page keeps open until OK, the model takes it at once
  return fix ? { type: 'fix', i: Number(fix[1]), ...dartOf(fix[2]) } : { type: 'dart', ...dartOf(text) };
}

const pick = (state, fields) => Object.fromEntries(fields.map((f) => [f, state[f]]));
const ruleNumber = (tag) => tag.split('/')[0];

function play(model, example) {
  let state = model.start(example.options);
  const reported = new Set(state.rules.map(ruleNumber));
  let expected = example.start;
  assert.deepEqual(pick(state, Object.keys(expected)), expected, `${example.id}: start`);
  example.steps.forEach((item, i) => {
    const before = JSON.stringify(state);
    const next = item.rejected ? null : item.do === 'ok' ? state : model.step(state, eventOf(item.do));   // "ok" is no model event
    if (item.rejected) assert.throws(() => model.step(state, eventOf(item.do)), `${example.id}: step ${i + 1} must be rejected`);
    assert.equal(JSON.stringify(state), before, `${example.id}: step ${i + 1} changed the given state`);
    if (next) state = next;
    state.rules.forEach((tag) => reported.add(ruleNumber(tag)));
    expected = { ...expected, ...item.expect };
    assert.deepEqual(pick(state, Object.keys(expected)), expected, `${example.id}: after step ${i + 1} (${item.do})`);
  });
  return reported;
}

function passes(model, example) {
  try {
    const reported = play(model, example);
    example.rules.forEach((rule) => assert.ok(reported.has(rule), `${example.id} names ${rule}, but the model never reports it`));
    return true;
  } catch {
    return false;
  }
}

const countOf = (text, part) => text.split(part).length - 1;

// [name, text in the model, wrong text]
const MUTANTS = {
  bobs27: [
    ['start score 26', 'const START_SCORE = 27;', 'const START_SCORE = 26;'],
    ['bullseye worth 25', 'const BULL_VALUE = 50;', 'const BULL_VALUE = 25;'],
    ['any ring hits', 'dart.n === target && dart.m === 2;', 'dart.n === target;'],
    ['a hit pays once', 'hits > 0 ? hits * worth : -worth', 'hits > 0 ? worth : -worth'],
    ['no hit costs nothing', 'hits > 0 ? hits * worth : -worth', 'hits > 0 ? hits * worth : 0'],
    ['a low score ends the lane', 'core.position[seat] === targetsOf(o).length;', 'core.position[seat] === targetsOf(o).length || core.score[seat] < 0;'],
    ['finished one lane early', 'core.position[seat] === targetsOf(o).length;', 'core.position[seat] === targetsOf(o).length - 1;'],
    ['bull ignored by option', 'o.bull === 1 ? [...doubles, BULL] : doubles', 'o.bull === 0 ? [...doubles, BULL] : doubles'],
    ['next adds no misses', 'fill(missing, { n: 0, m: 0 })', 'fill(0, { n: 0, m: 0 })'],
    ['round counted on the wrong move', 'seat <= core.turn;', 'seat >= core.turn;'],
    ['ranking by score reversed', 'core.score[b] - core.score[a]', 'core.score[a] - core.score[b]'],
    ['single seat has a winner', 'o.players >= 2 ? ranking[0] : null', 'o.players >= 1 ? ranking[0] : null'],
  ],
  doppelrunde: [
    ['limit one dart too late', 'core.dartsOnTarget[lane] >= o.dartsPerDouble', 'core.dartsOnTarget[lane] > o.dartsPerDouble'],
    ['no limit means limit zero', 'o.dartsPerDouble > 0 &&', 'o.dartsPerDouble >= 0 &&'],
    ['any ring hits', "dart.n === target && dart.m === 2) return 'D-03/hit'", "dart.n === target) return 'D-03/hit'"],
    ['outer bull counts as hit', "if (tag === 'D-03/hit') core.hits[lane] += 1;", "if (tag !== 'D-03/nohit') core.hits[lane] += 1;"],
    ['counter kept after a move', 'core.dartsOnTarget[lane] = 0;', ''],
    ['visit ignores finished lane', '|| isLaneDone(o, core, laneOf(o, core.turn));', '|| false;'],
    ['next adds no misses', 'fill(VISIT_DARTS, MISS)', 'fill(0, MISS)'],
    ['finished lanes not skipped', "o.mode === 'together' || !isLaneDone(o, core, seat)", "o.mode === 'together' || true"],
    ['round counted late', 'seat <= core.turn;', 'seat < core.turn;'],
    ['ranking by hits reversed', 'core.hits[b] - core.hits[a]', 'core.hits[a] - core.hits[b]'],
    ['ranking by darts reversed', 'core.darts[a] - core.darts[b]', 'core.darts[b] - core.darts[a]'],
    ['no winner', 'winner: ranking ? ranking[0] : null', 'winner: null'],
  ],
  halveit: [
    ['halve rounds up', 'Math.floor(', 'Math.ceil('],
    ['halve needs no hit at all', 'kinds.some((kind) => kind !== null)', 'kinds.every((kind) => kind !== null)'],
    ['any ring is a double', "dart.m === 2 ? 'double'", "dart.m >= 2 ? 'double'"],
    ['bull needs bullseye', "dart.n === BULL ? 'bull'", "dart.n === BULL && dart.m === 2 ? 'bull'"],
    ['hit adds the number only', 'core.points[seat] += dart.n * dart.m;', 'core.points[seat] += dart.n;'],
    ['start ignores option', 'fill(o.players, o.start)', 'fill(o.players, 40)'],
    ['halving not counted', 'core.halvings[seat] += 1;', 'core.halvings[seat] += 0;'],
    ['game ends one round early', 'core.round === ROUNDS)', 'core.round === ROUNDS - 1)'],
    ['round not counted', 'round: core.round + 1 }', 'round: core.round }'],
    ['ranking by halvings reversed', 'core.halvings[a] - core.halvings[b]', 'core.halvings[b] - core.halvings[a]'],
    ['draw ignores halvings', 'core.halvings[ranking[0]] === core.halvings[ranking[1]]', 'true'],
    ['single seat has a winner', 'o.players >= 2 && !isDraw', 'o.players >= 1 && !isDraw'],
  ],
  t20: [
    ['full hit on any hit', 'if (k === 3) core.fullHits', 'if (k >= 1) core.fullHits'],
    ['wrong neighbour', '(at + 1) % BOARD.length', '(at + 2) % BOARD.length'],
    ['board order swapped', '20, 1, 18, 4, 13', '20, 1, 4, 18, 13'],
    ['minus ignored', 'o.minus === 1 ? -1 : 0', '-1'],
    ['negative darts count zero', 'core.points[core.turn] += k;', 'core.points[core.turn] += Math.max(k, 0);'],
    ['outer bull is full hit', 'dart.m === 2 ? { k: 3, tags: [\'T-03/bullseye\'] }', 'dart.m >= 1 ? { k: 3, tags: [\'T-03/bullseye\'] }'],
    ['any ring is a double', "if (dart.m === 2) return { k: 3,", "if (dart.m >= 2) return { k: 3,"],
    ['any ring is a treble', "dart.m === 3 ? { k: 3, tags: ['T-02/treble'] }", "dart.m >= 2 ? { k: 3, tags: ['T-02/treble'] }"],
    ['ranking by full hits reversed', 'core.fullHits[b] - core.fullHits[a]', 'core.fullHits[a] - core.fullHits[b]'],
    ['draw ignores full hits', 'core.fullHits[ranking[0]] === core.fullHits[ranking[1]]', 'true'],
    ['together has a winner', "o.mode === 'against' && o.players >= 2 && !isDraw", 'o.players >= 2 && !isDraw'],
    ['game ends with the first seat', 'core.visitsDone.every(', 'core.visitsDone.some('],
    ['next adds no misses', 'fill(missing, MISS)', 'fill(0, MISS)'],
  ],
  '100darts': [
    ['dart worth the number only', 'core.points[core.turn] += dart.n * dart.m;', 'core.points[core.turn] += dart.n;'],
    ['last visit not shortened', 'Math.min(VISIT_DARTS, o.count - base.darts[base.turn])', 'VISIT_DARTS'],
    ['outer bull not in target', "o.target === 'B') return dart.n === BULL;", "o.target === 'B') return dart.n === BULL && dart.m === 2;"],
    ['any ring is a treble', 'dart.m === 3;', 'dart.m >= 2;'],
    ['target number fixed', 'Number(o.target.slice(1))', '20'],
    ['ranking by target reversed', 'core.inTarget[b] - core.inTarget[a]', 'core.inTarget[a] - core.inTarget[b]'],
    ['draw ignores target', 'core.inTarget[ranking[0]] === core.inTarget[ranking[1]]', 'true'],
    ['together has a winner', "o.mode === 'against' && !isDraw", '!isDraw'],
    ['game ends with the first seat', 'core.turn === o.players - 1 && core.darts', 'core.darts'],
    ['turn does not advance', 'turn: (core.turn + 1) % o.players', 'turn: 0'],
    ['next adds no misses', 'fill(missing, MISS)', 'fill(0, MISS)'],
  ],
};

for (const [game, mutants] of Object.entries(MUTANTS)) {
  const source = readFileSync(resolve(HERE, `${game}.mjs`), 'utf8');
  const examples = JSON.parse(readFileSync(resolve(HERE, 'examples', `${game}.json`), 'utf8'));
  test(`${game}: the unchanged model passes every example`, async () => {
    const model = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
    assert.deepEqual(examples.filter((example) => !passes(model, example)).map((example) => example.id), []);
  });
  assert.ok(mutants.length >= 8, `${game} needs at least 8 mutants`);
  for (const [name, from, to] of mutants) {
    test(`${game}: mutant "${name}" is killed`, async () => {
      assert.equal(countOf(source, from), 1, `the text must occur exactly once: ${from}`);
      const mutated = source.replace(from, () => to);
      assert.notEqual(mutated, source);
      const model = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
      const survivors = examples.filter((example) => !passes(model, example)).map((example) => example.id);
      assert.ok(survivors.length > 0, 'no example turns this mutant red');
    });
  }
}
