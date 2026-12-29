// Mutation check of the rule models. Every mutant is a deliberately wrong rule: one text replacement on an
// in-memory copy of the model. A mutant counts as found when at least one example of the game goes red.
// Also checks the option validation that examples cannot express (a rejected start).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

function eventOf(text) {
  if (text === 'next' || text === 'undo' || text === 'ok') return { type: text };
  const fix = /^(fix|fixopen) (\d+) (\S+)$/.exec(text);
  return fix ? { type: fix[1], i: Number(fix[2]), ...dartOf(fix[3]) } : { type: 'dart', ...dartOf(text) };
}

// Same comparison as examples.test.mjs, but returns false instead of failing.
function agrees(model, example) {
  try {
    let state = model.start(example.options);
    let expected = example.start;
    const pick = (fields) => Object.fromEntries(fields.map((f) => [f, state[f]]));
    assert.deepEqual(pick(Object.keys(expected)), expected);
    for (const item of example.steps) {
      if (item.rejected) {
        assert.throws(() => model.step(state, eventOf(item.do)));
        continue;
      }
      state = model.step(state, eventOf(item.do));
      expected = { ...expected, ...item.expect };
      assert.deepEqual(pick(Object.keys(expected)), expected);
    }
    return true;
  } catch {
    return false;
  }
}

const loadExamples = (game) => JSON.parse(readFileSync(resolve(HERE, 'examples', `${game}.json`), 'utf8'));
const sourceOf = (game) => readFileSync(resolve(HERE, `${game}.mjs`), 'utf8');
const importSource = (source) => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const SHARED = {
  singleChecks: ['if (left === 0 && dart.m === 2) {', 'if (left === 0) {'],
  fillWholeVisit: [' + 3 - count);', ' + 3);'],
  midMinWrong: ['(r >= 111 && r <= 158)', '(r >= 122 && r <= 158)'],
  topMinWrong: ['(r >= 111 && r <= 158)', '(r >= 111 && r <= 157)'],
};

const MUTANTS = {
  121: [
    ['undo works while a question is open', 'return !s.filled && (s.bust || s.attemptResult !== null);', 'return false;'],
    ['a single checks', ...SHARED.singleChecks],
    ['a bust only below one', 'if (left < 2) recordBust', 'if (left < 1) recordBust'],
    ['a bust adds one dart', 's.dartsUsed = s.begin.dartsUsed + 3;', 's.dartsUsed = s.begin.dartsUsed + 1;'],
    ['a bust keeps the remaining score', '  s.remaining = s.visitStart;\n  s.dartsUsed = s.begin', '  s.dartsUsed = s.begin'],
    ['the limit is one dart too short', 'if (s.dartsUsed >= s.options.darts) {', 'if (s.dartsUsed >= s.options.darts - 1) {'],
    ['unreachable is judged one dart late', 'minDarts(s.remaining) > s.options.darts - s.dartsUsed', 'minDarts(s.remaining) >= s.options.darts - s.dartsUsed'],
    ['unreachable is never judged', '} else if (minDarts(s.remaining) > s.options.darts - s.dartsUsed) {', '} else if (false) {'],
    ['MIN of 121 is wrong', ...SHARED.midMinWrong],
    ['next with darts counts a whole visit', 's.dartsUsed += 3 - count;', 's.dartsUsed += 3;'],
    ['minus ignores the protected target', 'Math.max(s.protected, s.target - 1)', 's.target - 1'],
    ['the success target has no upper limit', 'Math.min(MAX_TARGET, s.target + s.options.plus)', 's.target + s.options.plus'],
    ['a visit holds four darts', 's.visit.length === 3;', 's.visit.length === 4;'],
    ['protection already at four darts', 'if (s.dartsUsed <= 3 && s.target < MAX_TARGET) {\n    s.protected =', 'if (s.dartsUsed <= 4 && s.target < MAX_TARGET) {\n    s.protected ='],
    ['highest is the last check', 's.highest = Math.max(s.highest, s.target);', 's.highest = s.target;'],
    ['cp does not return to the protected target', 's.target = s.protected;', 's.target = s.protected + 1;'],
  ],
  61: [
    ['undo works while a question is open', 'return !s.filled && (s.bust || s.attemptResult !== null);', 'return false;'],
    ['a single checks', ...SHARED.singleChecks],
    ['a bust only below one', 'if (left < 2) recordBust', 'if (left < 1) recordBust'],
    ['a bust adds one dart', 's.dartsUsed = s.begin.dartsUsed + 3;', 's.dartsUsed = s.begin.dartsUsed + 1;'],
    ['the limit is one dart too short', 'if (s.dartsUsed >= limitOf(s)) {', 'if (s.dartsUsed >= limitOf(s) - 1) {'],
    ['unreachable is judged one dart late', 'minDarts(s.remaining) > limitOf(s) - s.dartsUsed', 'minDarts(s.remaining) >= limitOf(s) - s.dartsUsed'],
    ['high targets start at 122', 'const HIGH_TARGET = 121;', 'const HIGH_TARGET = 122;'],
    ['the high and the low limit are swapped', '(s.target >= HIGH_TARGET ? s.options.dartsHigh : s.options.darts)', '(s.target >= HIGH_TARGET ? s.options.darts : s.options.dartsHigh)'],
    ['a failure steps down by two', 'Math.max(MIN_TARGET, s.target - 1)', 'Math.max(MIN_TARGET, s.target - 2)'],
    ['a failure has no floor', 'Math.max(MIN_TARGET, s.target - 1)', 's.target - 1'],
    ['the success target has no upper limit', 'Math.min(MAX_TARGET, s.target + s.options.plus)', 's.target + s.options.plus'],
    ['next with darts counts a whole visit', 's.dartsUsed += 3 - count;', 's.dartsUsed += 3;'],
    ['a visit holds four darts', 's.visit.length === 3;', 's.visit.length === 4;'],
    ['MIN of 121 is wrong', ...SHARED.midMinWrong],
    ['highest is the last check', 's.highest = Math.max(s.highest, s.target);', 's.highest = s.target;'],
  ],
  leiter170: [
    ['undo works while a question is open', 'return !s.filled && (s.bust || s.attemptResult !== null);', 'return false;'],
    ['a single checks', ...SHARED.singleChecks],
    ['a bust only below one', 'if (left < MIN_RUNG) recordBust', 'if (left < 1) recordBust'],
    ['a bust adds one dart', 'put(s, \'dartsUsed\', usedAtStart + 3);', 'put(s, \'dartsUsed\', usedAtStart + 1);'],
    ['the limit is one dart too short', 'if (used >= s.options.darts) {', 'if (used >= s.options.darts - 1) {'],
    ['unreachable is judged one dart late', 'minDarts(get(s, \'remaining\')) > s.options.darts - used', 'minDarts(get(s, \'remaining\')) >= s.options.darts - used'],
    ['MIN of 158 is wrong', ...SHARED.topMinWrong],
    ['plus is not clamped to the top rung', 'let n = Math.min(top, z + o.plus);', 'let n = z + o.plus;'],
    ['a bogey at the top is a rung', 'let rung = o.to;\n  if (o.onlyCheckable) while', 'let rung = o.to;\n  if (false) while'],
    ['minus may go below the first rung', 'let n = Math.max(bottom, z - 1);', 'let n = Math.max(o.from, z - 1);'],
    ['bogeys are not skipped upward', 'while (isBogey(n) && n < top) n += 1;', 'while (false) n += 1;'],
    ['minus has no lower limit', 'let n = Math.max(bottom, z - 1);', 'let n = z - 1;'],
    ['start behaves like stay', 'return { rung: bottom, tag: \'L-14/start\' };', 'return { rung: z, tag: \'L-14/start\' };'],
    ['the top rung needs one more', 'rung >= lastRung(s.options)) {\n    s.over = true;', 'rung > lastRung(s.options)) {\n    s.over = true;'],
    ['the first rung does not skip bogeys', 'while (isBogey(rung) && rung < o.to) rung += 1;', 'while (false) rung += 1;'],
    ['next with darts counts a whole visit', ' + 3 - count);', ' + 3);'],
    ['done seats rank by more total darts', 's.done[i] ? s.totalDarts[i] : 0,', 's.done[i] ? -s.totalDarts[i] : 0,'],
    ['the ranking swaps highest and current rung', '-s.highest[i], -s.rung[i], s.totalDarts[i], i,', '-s.rung[i], -s.highest[i], s.totalDarts[i], i,'],
    ['the ranking ignores total darts', '-s.highest[i], -s.rung[i], s.totalDarts[i], i,', '-s.highest[i], -s.rung[i], i,'],
    ['the game ends without passing the start', 'if (passed && s.done.some(Boolean)) finishAgainst(s, tags);', 'if (s.done.some(Boolean)) finishAgainst(s, tags);'],
    ['the round grows with every walk', 'if (passed) s.round += 1;', 's.round += 1;'],
    ['an attempt end adds nothing to total darts', 'put(s, \'totalDarts\', get(s, \'totalDarts\') + get(s, \'dartsUsed\'));', 'put(s, \'totalDarts\', get(s, \'totalDarts\'));'],
  ],
  random: [
    ['undo works while a question is open', 'return !s.filled && (s.bust || get(s, \'attemptResult\') !== null);', 'return false;'],
    ['a single checks', ...SHARED.singleChecks],
    ['a bust only below one', 'if (left < MIN_NUMBER) recordBust', 'if (left < 1) recordBust'],
    ['a bust adds one dart', 'put(s, \'dartsUsed\', usedAtStart + 3);', 'put(s, \'dartsUsed\', usedAtStart + 1);'],
    ['the limit is one dart too short', 'if (used >= s.options.darts) {', 'if (used >= s.options.darts - 1) {'],
    ['unreachable is judged one dart late', 'minDarts(get(s, \'remaining\')) > s.options.darts - used', 'minDarts(get(s, \'remaining\')) >= s.options.darts - used'],
    ['MIN of 121 is wrong', ...SHARED.midMinWrong],
    ['together ends one attempt late', '} else if (s.round > limit) {', '} else if (s.round > limit + 1) {'],
    ['against ends one round early', 'if (s.options.rounds > 0 && s.round > s.options.rounds)', 'if (s.options.rounds > 0 && s.round >= s.options.rounds)'],
    ['the starter does not move on', 's.starter = (s.starter + 1) % seats;', 's.starter = s.starter % seats;'],
    ['lost attempts have no result', 's.attemptResult[seat] = \'failure\';', 's.attemptResult[seat] = null;'],
    ['fewer darts ranks last', '(s.dartsChecks[a] - s.dartsChecks[b])', '(s.dartsChecks[b] - s.dartsChecks[a])'],
    ['fewer checks ranks first', '(s.checks[b] - s.checks[a])', '(s.checks[a] - s.checks[b])'],
    ['a check adds one dart to the check darts', 'get(s, \'dartsChecks\') + get(s, \'dartsUsed\')', 'get(s, \'dartsChecks\') + 1'],
    ['next with darts counts a whole visit', ' + 3 - count);', ' + 3);'],
    ['the turn does not skip closed seats', 'if (s.open[seat]) return seat;', 'return seat;'],
    ['together has no round counter', 's.round += 1;\n  const limit', 'const limit'],
  ],
};

const OPTION_ERRORS = {
  121: [{ players: 0 }, { darts: 4 }, { darts: 33 }, { fail: 'stay' }, { plus: 3 }],
  61: [{ players: 0 }, { darts: 7 }, { dartsHigh: 0 }, { plus: 2 }],
  leiter170: [{ players: 9 }, { from: 100, to: 90 }, { from: 1 }, { to: 171 }, { darts: 10 }, { plus: 2 }, { fail: 'up' }, { mode: 'solo' }, { onlyCheckable: 2 }, { from: 162, to: 163 }, { from: 168, to: 169 }, { mode: 'against' }, { mode: 'against', players: 1 }],
  random: [{ draws: [61], players: 9 }, { draws: [61], rounds: 7 }, { draws: [61], darts: 5 }, { draws: [61], mode: 'solo' }, { draws: [61], from: 70, to: 60 },
    { draws: [] }, { draws: undefined }, { draws: [159] }, { draws: [61, 61] }, { draws: [61, 300] }, { draws: [162], from: 162, to: 163 }, { draws: [61], mode: undefined }, { draws: [61], mode: 'against', players: 1 }],
};

const MODEL_OPTIONS = { 121: {}, 61: {}, leiter170: {}, random: { draws: [61, 62, 63], mode: 'together' } };

for (const game of Object.keys(MUTANTS)) {
  const examples = loadExamples(game);
  const original = sourceOf(game);

  test(`${game}: the unchanged model agrees with every example`, async () => {
    const model = await importSource(original);
    const wrong = examples.filter((e) => !agrees(model, e)).map((e) => e.id);
    assert.deepEqual(wrong, []);
  });

  test(`${game}: there are at least 8 mutants`, () => assert.ok(MUTANTS[game].length >= 8));

  for (const [name, find, replace] of MUTANTS[game]) {
    test(`${game}: mutant "${name}" is found by an example`, async () => {
      assert.equal(original.split(find).length - 1, 1, 'the replaced text must occur exactly once');
      const model = await importSource(original.replace(find, () => replace));
      const killers = examples.filter((e) => !agrees(model, e));
      assert.ok(killers.length > 0, 'no example detects this mutant');
    });
  }

  test(`${game}: invalid options are rejected`, async () => {
    const model = await importSource(original);
    for (const bad of OPTION_ERRORS[game]) {
      assert.throws(() => model.start({ ...MODEL_OPTIONS[game], ...bad }), `${JSON.stringify(bad)} must be rejected`);
    }
  });

  test(`${game}: an unknown input is rejected and the given state stays as it was`, async () => {
    const model = await importSource(original);
    const state = model.start({ ...MODEL_OPTIONS[game] });
    const before = JSON.stringify(state);
    assert.throws(() => model.step(state, { type: 'skip' }));
    assert.throws(() => model.step(state, { type: 'dart', n: 21, m: 1 }));
    assert.equal(JSON.stringify(state), before);
  });
}
