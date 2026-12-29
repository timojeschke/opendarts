// Mutation check: every deliberately wrong rule variant of a model must be caught (made red) by at least one hand-written example.
// A mutant is a text replacement in a copy of the model source held in memory; each replacement must hit exactly once.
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
  return { n: Number(parts[2]), m: RINGS[parts[1]] };
}

function eventOf(text) {
  if (text === 'next' || text === 'undo' || text === 'ok') return { type: text };
  const fix = /^(fix|fixopen) (\d+) (\S+)$/.exec(text);
  return fix ? { type: fix[1], i: Number(fix[2]), ...dartOf(fix[3]) } : { type: 'dart', ...dartOf(text) };
}

const pick = (state, fields) => Object.fromEntries(fields.map((f) => [f, state[f]]));

// Plays one example; throws on the first difference or on a named rule the model never reports, like examples.test.mjs.
function play(model, example) {
  let state = model.start(example.options);
  const reported = new Set(state.rules.map((tag) => tag.split('/')[0]));
  let expected = example.start;
  assert.deepEqual(pick(state, Object.keys(expected)), expected);
  for (const item of example.steps) {
    if (item.rejected) {
      assert.throws(() => model.step(state, eventOf(item.do)));
      continue;
    }
    state = model.step(state, eventOf(item.do));
    state.rules.forEach((tag) => reported.add(tag.split('/')[0]));
    expected = { ...expected, ...item.expect };
    assert.deepEqual(pick(state, Object.keys(expected)), expected);
  }
  example.rules.forEach((rule) => assert.ok(reported.has(rule), `${rule} not reported`));
}

function isCaught(model, examples) {
  return examples.some((example) => {
    try {
      play(model, example);
      return false;
    } catch {
      return true;
    }
  });
}

const load = (source) => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const MUTANTS = {
  atc: [
    ['A-04 jump also with field double', 'o.jump && o.field === \'all\' && target !== BULL ? dart.m : 1', 'o.jump && target !== BULL ? dart.m : 1'],
    ['A-04 a jump may skip the bull', 'o.bull && target !== BULL ? length - 1 : length', 'length'],
    ['A-04 a treble moves only by 2', 'return o.jump && o.field === \'all\' && target !== BULL ? dart.m : 1', 'return o.jump && o.field === \'all\' && target !== BULL ? Math.min(dart.m, 2) : 1'],
    ['A-03 field treble on the bull also takes the outer bull', 'const ring = field === \'double\' || target === BULL ? 2 : 3;', 'const ring = field === \'double\' ? 2 : 3;'],
    ['A-03 field treble counts every ring', 'if (field === \'all\') return true;', 'if (field === \'all\' || field === \'treble\') return true;'],
    ['A-03 a miss is not a dart of the seat', 's.darts[seat] += 1;', 's.darts[seat] += dart.n === 0 ? 0 : 1;'],
    ['A-07 next does not count the missing darts', 'core.darts[core.turn] += missing;', ''],
    ['A-05 darts after the win are still thrown', 'if (core.over || core.visit.length === VISIT_DARTS) break;', 'if (core.visit.length === VISIT_DARTS) break;'],
    ['A-08 the turn never wraps', 'const wrap = core.turn === core.options.players - 1;', 'const wrap = false;'],
    ['A-01 order down is up', 'down: [...NUMBERS].reverse()', 'down: [...NUMBERS]'],
    ['A-05 the finishing seat is not the winner', 's.winner = seat;', 's.winner = 0;'],
  ],
  killer: [
    ['K-03 a treble also makes a killer in mode double', 'if (dart.m !== 2) return [\'K-03/double\'];', 'if (dart.m < 2) return [\'K-03/double\'];'],
    ['K-03 hits are not capped by the lives', 'Math.min(s.hits[seat] + dart.m, o.lives)', 's.hits[seat] + dart.m'],
    ['K-05 collect takes one life whatever the ring', '(mode === \'collect\' ? ring :', '(mode === \'collect\' ? 1 :'],
    ['K-05 a treble takes a life in mode double', 'Number(ring === 2)', 'Number(ring >= 2)'],
    ['K-05 lives can go below 0', 'Math.max(0, s.lives[seat] - lifeLoss(s.options.mode, dart.m))', 's.lives[seat] - lifeLoss(s.options.mode, dart.m)'],
    ['K-06 own number off is ignored', 'if (!s.options.ownNumber) return [\'K-06/off\'];', 'if (false) return [\'K-06/off\'];'],
    ['K-08 the visit goes on after the thrower is out', 's.over || s.visit.length === VISIT_DARTS || s.out[s.turn]', 's.over || s.visit.length === VISIT_DARTS'],
    ['K-10 the turn does not skip seats that are out', 'if (!core.out[seat]) return seat;', 'return seat;'],
    ['K-11 no win when the thrower puts itself out', 'if (alive.length === 1) {', 'if (alive.length === 1 && !s.out[seat]) {'],
    ['K-03 never a killer', 'if (s.hits[seat] < o.lives) return [\'K-03/collect\'];', 'return [\'K-03/collect\'];'],
    ['K-04 the killing dart also hits', 'else tags.push(...collectHit(s, seat, dart));', 'else { tags.push(...collectHit(s, seat, dart)); if (s.killer[seat]) strike(s, seat, dart); }'],
    ['K-07 the game goes on with one seat alive', 'if (alive.length === 1) {', 'if (alive.length === 0) {'],
  ],
  shanghai: [
    ['G-05 two different rings are a Shanghai', 'return rings.size === 3;', 'return rings.size >= 2;'],
    ['G-03 the bull scores', 'if (dart.n === s.target) {', 'if (dart.n === s.target || dart.n === BULL) {'],
    ['G-03 the ring does not count', 's.points[seat] += dart.n * dart.m;', 's.points[seat] += dart.n;'],
    ['G-06 Shanghai wins also when the option is off', 'if (!s.options.shanghaiWins) {', 'if (false) {'],
    ['G-06 the Shanghai flag is not set', 's.shanghai[seat] = true;', 's.shanghai[seat] = false;'],
    ['G-06 the seat with the most points wins the Shanghai game', 's.winner = seat;', 's.winner = s.points.indexOf(Math.max(...s.points));'],
    ['G-10 a shared top total is no draw', 'leaders.length > 1', 'leaders.length > 99'],
    ['G-10 one seat has a winner', 'if (core.options.players === 1) {', 'if (false) {'],
    ['G-08 the round counter grows by 2', 'core.round += 1;', 'core.round += 2;'],
    ['G-09 the game ends one round early', 'core.round === core.options.rounds)', 'core.round === core.options.rounds - 1)'],
    ['G-08 the turn never wraps', 'core.turn < core.options.players - 1', 'core.turn < core.options.players'],
    ['G-07 next does not report the missing darts', 'core.visit.length < VISIT_DARTS ? [\'G-07\'] : []', '[]'],
  ],
  baseball: [
    ['I-04 the bullseye scores 2 with the bull option', 'return { runs: 1, tag: \'I-04\' };', 'return { runs: dart.m, tag: \'I-04\' };'],
    ['I-01 extra target bull and ten swapped', 'return o.extra === \'bull\' ? BULL : EXTRA_TEN;', 'return o.extra === \'bull\' ? EXTRA_TEN : BULL;'],
    ['I-09 non-leaders stay in the game', 'inGame.filter((seat) => !leaders.includes(seat)).forEach((seat) => { core.out[seat] = true; });', ''],
    ['I-09 a tie ends the game', 'if (leaders.length === 1) {', 'if (leaders.length >= 1) {'],
    ['I-07 seats that are out are not skipped', '(isOut ? [] : [seat])', '[seat]'],
    ['I-08 one inning too many before the extra innings', 'if (core.inning < core.options.innings) {', 'if (core.inning <= core.options.innings) {'],
    ['I-10 one seat has a winner', 'core.options.players === 1 ? null : leaders[0]', 'leaders[0]'],
    ['I-03 every ring scores 1', 'runs: dart.m, tag: target === BULL', 'runs: 1, tag: target === BULL'],
    ['I-09 the extra inning starts with seat 0', 'core.turn = seatsIn(core)[0];', 'core.turn = 0;'],
    ['I-04 the bull option scores nothing', 'if (o.bull && dart.n === BULL)', 'if (false && dart.n === BULL)'],
    ['I-06 next does not report the missing darts', 'core.visit.length < VISIT_DARTS ? [\'I-06\'] : []', '[]'],
    ['I-05 a visit has four darts', 'const VISIT_DARTS = 3;', 'const VISIT_DARTS = 4;'],
  ],
};

for (const [game, mutants] of Object.entries(MUTANTS)) {
  const source = readFileSync(resolve(HERE, `${game}.mjs`), 'utf8');
  const examples = JSON.parse(readFileSync(resolve(HERE, 'examples', `${game}.json`), 'utf8'));

  test(`${game}: the original passes every example`, async () => {
    const model = await load(source);
    assert.equal(isCaught(model, examples), false);
  });

  test(`${game}: at least eight mutants`, () => assert.ok(mutants.length >= 8));

  for (const [name, from, to] of mutants) {
    test(`${game} mutant: ${name}`, async () => {
      assert.equal(source.split(from).length - 1, 1, 'the replacement must hit exactly once');
      const model = await load(source.replace(from, () => to));
      assert.equal(isCaught(model, examples), true, 'no example caught this mutant');
    });
  }
}
