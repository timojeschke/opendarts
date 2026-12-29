// Hand-worked checks for the x01 and cricket rule models. Every expected value
// below was worked out from the rule sheets, never taken from the model.
// MODEL_DIR lets the same file run against a deliberately broken copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const dir = resolve(process.env.MODEL_DIR || dirname(fileURLToPath(import.meta.url)));
const X = await import(pathToFileURL(resolve(dir, 'x01.mjs')).href);
const C = await import(pathToFileURL(resolve(dir, 'cricket.mjs')).href);

const NEXT = 'next';
const toEvent = (e) => (e === NEXT ? { type: 'next' } : { type: 'dart', n: e[0], m: e[1] });
const play = (mod, state, ...events) => events.reduce((s, e) => mod.step(s, toEvent(e)), state);
const patch = (state, changes) => ({ ...JSON.parse(JSON.stringify(state)), ...changes });
const has = (state, tag) => assert.ok(state.rules.includes(tag), `${tag} missing in ${state.rules}`);
const hasNot = (state, tag) => assert.ok(!state.rules.includes(tag), `${tag} present in ${state.rules}`);

const T20 = [20, 3];
const BULL = [25, 2];
const MISS = [0, 0];
const x01 = (extra) => X.start({ players: 1, start: 170, out: 'double', in: 'straight', legs: 1, sets: 0, first: 0, ...extra });

// ---------- x01 ----------

test('X-01 every player starts a leg with the start score', () => {
  const s = X.start({ players: 3, start: 501, out: 'double', in: 'straight', legs: 1, sets: 0, first: 0 });
  assert.deepEqual(s.remaining, [501, 501, 501]);
  assert.deepEqual(s.rules, ['X-01']);
  assert.throws(() => X.start({ players: 2, start: 400, out: 'double', in: 'straight', legs: 1 }));
});

test('X-02 a dart is worth n times m, a miss is worth 0', () => {
  let s = x01({ start: 501 });
  s = play(X, s, T20);
  assert.equal(s.remaining[0], 441);
  has(s, 'X-02');
  s = play(X, s, [19, 2]);
  assert.equal(s.remaining[0], 403);
  s = play(X, s, [25, 1]);
  assert.equal(s.remaining[0], 378);
});

test('X-03 three darts end the visit, next passes on in seat order and wraps', () => {
  let s = X.start({ players: 2, start: 501, out: 'double', in: 'straight', legs: 1, first: 0 });
  s = play(X, s, [1, 1], [1, 1]);
  assert.equal(s.visitOver, false);
  s = play(X, s, [1, 1]);
  assert.equal(s.visitOver, true);
  assert.equal(s.darts, 3);
  assert.equal(s.turn, 0);
  assert.throws(() => play(X, s, [1, 1]));
  s = play(X, s, NEXT);
  assert.equal(s.turn, 1);
  assert.equal(s.darts, 0);
  assert.equal(s.visitOver, false);
  hasNot(s, 'X-03/early');
  has(s, 'X-03/seat');
  s = play(X, s, [1, 1], [1, 1], [1, 1], NEXT);
  assert.equal(s.turn, 0);
  has(s, 'X-03/wrap');
});

test('X-03 next after fewer than three darts is allowed and scores nothing more', () => {
  let s = X.start({ players: 2, start: 501, out: 'double', in: 'straight', legs: 1, first: 0 });
  s = play(X, s, [20, 1], NEXT);
  assert.equal(s.turn, 1);
  assert.deepEqual(s.remaining, [481, 501]);
  has(s, 'X-03/early');
  s = play(X, s, NEXT);
  assert.equal(s.turn, 0);
  assert.deepEqual(s.remaining, [481, 501]);
});

test('X-04 a bounce-out counts as a thrown dart worth 0', () => {
  let s = x01({ start: 501 });
  s = play(X, s, MISS);
  assert.equal(s.darts, 1);
  assert.equal(s.remaining[0], 501);
  has(s, 'X-04');
});

test('X-05 straight in scores from the first dart', () => {
  const s = play(X, x01({ start: 501 }), [20, 1]);
  assert.equal(s.remaining[0], 481);
  assert.deepEqual(s.opened, [true]);
  has(s, 'X-05');
});

test('X-06 double in: nothing scores before a double, the double scores itself, again every leg', () => {
  let s = x01({ start: 501, in: 'double' });
  assert.deepEqual(s.opened, [false]);
  s = play(X, s, [20, 1]);
  assert.equal(s.remaining[0], 501);
  has(s, 'X-06/closed');
  s = play(X, s, [20, 3]);
  assert.equal(s.remaining[0], 501);
  s = play(X, s, [10, 2]);
  assert.equal(s.remaining[0], 481);
  assert.deepEqual(s.opened, [true]);
  has(s, 'X-06/open');
  s = play(X, s, NEXT, T20);
  assert.equal(s.remaining[0], 421);
  hasNot(s, 'X-06/open');
});

test('X-06 the bullseye opens, the outer bull does not', () => {
  let s = x01({ in: 'double' });
  s = play(X, s, [25, 1]);
  assert.equal(s.remaining[0], 170);
  s = play(X, s, BULL);
  assert.equal(s.remaining[0], 120);
});

test('X-06 the opening requirement applies again in the next leg', () => {
  let s = x01({ in: 'double', legs: 2 });
  s = play(X, s, BULL, T20, MISS, NEXT, [20, 2], [10, 2]);
  assert.equal(s.remaining[0], 0);
  assert.equal(s.legWinner, 0);
  s = play(X, s, NEXT);
  assert.deepEqual(s.remaining, [170]);
  assert.deepEqual(s.opened, [false]);
});

test('X-07 out double: a double to exactly 0 wins, the bullseye is a double', () => {
  let s = play(X, x01(), T20, T20, BULL);
  assert.equal(s.remaining[0], 0);
  assert.equal(s.legWinner, 0);
  assert.equal(s.bust, false);
  assert.equal(s.visitOver, true);
  has(s, 'X-07');
});

test('X-08 out master: a double and a treble finish', () => {
  let s = play(X, x01({ out: 'master', legs: 2 }), T20, T20, [20, 1], NEXT, [10, 3]);
  assert.equal(s.remaining[0], 0);
  assert.equal(s.legWinner, 0);
  has(s, 'X-08/treble');
  s = play(X, x01({ out: 'master', legs: 2 }), T20, T20, BULL);
  assert.equal(s.legWinner, 0);
  has(s, 'X-08/double');
  s = play(X, x01({ out: 'master', legs: 2 }), T20, T20, [20, 1], NEXT, [20, 1]);
  assert.equal(s.bust, false);
  assert.equal(s.remaining[0], 10);
});

test('X-09 out single: any dart to exactly 0 wins', () => {
  const s = play(X, x01({ out: 'single', legs: 2 }), T20, T20, [20, 1], NEXT, [10, 3]);
  assert.equal(s.legWinner, 0);
  assert.equal(s.remaining[0], 0);
  has(s, 'X-09');
  const t = play(X, x01({ out: 'single', legs: 2 }), T20, T20, [20, 1], NEXT, [15, 2]);
  assert.equal(t.legWinner, 0);
});

test('X-10 bust below zero', () => {
  const s = play(X, x01(), T20, T20, T20);
  assert.equal(s.bust, true);
  assert.equal(s.remaining[0], 170);
  assert.equal(s.visitOver, true);
  has(s, 'X-10');
});

test('X-11 bust on 0 without a valid out', () => {
  let s = play(X, x01(), T20, T20, [20, 1], NEXT);
  assert.equal(s.remaining[0], 30);
  s = play(X, s, [10, 3]);
  assert.equal(s.bust, true);
  assert.equal(s.remaining[0], 30);
  assert.equal(s.legWinner, null);
  has(s, 'X-11');
  const m = play(X, x01({ out: 'master' }), T20, T20, [20, 1], NEXT, [15, 1]);
  assert.equal(m.remaining[0], 15);
});

test('X-12 leaving exactly 1 busts with out double and master, not with single', () => {
  const prep = (out) => play(X, x01({ out }), T20, T20, [19, 1], NEXT);
  let s = play(X, prep('double'), [10, 3]);
  assert.equal(prep('double').remaining[0], 31);
  assert.equal(s.bust, true);
  assert.equal(s.remaining[0], 31);
  has(s, 'X-12/double');
  s = play(X, prep('master'), [10, 3]);
  assert.equal(s.bust, true);
  has(s, 'X-12/master');
  s = play(X, prep('single'), [10, 3]);
  assert.equal(s.bust, false);
  assert.equal(s.remaining[0], 1);
  assert.equal(s.visitOver, false);
  has(s, 'X-12/single');
});

test('X-13 bust restores the score from before the visit', () => {
  const s = play(X, x01(), T20, T20, T20);
  assert.equal(s.remaining[0], 170);
  let t = play(X, x01(), [20, 1], T20, [20, 3]);
  assert.equal(t.bust, false);
  t = play(X, x01({ start: 301, legs: 2 }), T20, T20, T20, NEXT, T20, [19, 1], T20);
  assert.equal(t.bust, true);
  assert.equal(t.remaining[0], 121);
  has(t, 'X-13');
  hasNot(t, 'X-13/opened');
});

test('X-13 the opening double of the same visit is undone', () => {
  const s = play(X, x01({ in: 'double' }), BULL, T20, T20);
  assert.equal(s.bust, true);
  assert.equal(s.remaining[0], 170);
  assert.deepEqual(s.opened, [false]);
  has(s, 'X-13/opened');
});

test('X-13 an opening double from an earlier visit stays', () => {
  let s = play(X, x01({ in: 'double' }), BULL, MISS, MISS, NEXT, T20, T20);
  assert.equal(s.bust, true);
  assert.equal(s.remaining[0], 120);
  assert.deepEqual(s.opened, [true]);
  has(s, 'X-13');
  hasNot(s, 'X-13/opened');
});

test('X-14 the winning dart ends the leg at once', () => {
  const s = play(X, x01({ legs: 2 }), T20, T20, BULL);
  assert.equal(s.darts, 3);
});

test('X-14 a win on the first dart blocks the rest of the visit', () => {
  let s = play(X, x01({ start: 170, out: 'single', legs: 2 }), T20, T20, [20, 1], NEXT, [10, 3]);
  assert.equal(s.darts, 1);
  assert.equal(s.visitOver, true);
  assert.throws(() => play(X, s, [1, 1]));
  has(s, 'X-14');
});

test('X-15 without sets the first to the leg count wins the match, shown at once', () => {
  let s = play(X, x01({ legs: 2 }), T20, T20, BULL);
  assert.equal(s.legWinner, 0);
  assert.equal(s.winner, null);
  assert.deepEqual(s.legs, [0]);
  s = play(X, s, NEXT);
  assert.deepEqual(s.legs, [1]);
  assert.deepEqual(s.remaining, [170]);
  s = play(X, s, T20, T20, BULL);
  assert.deepEqual(s.legs, [2]);
  assert.equal(s.winner, 0);
  assert.equal(s.legWinner, 0);
  has(s, 'X-15');
});

test('X-16 sets: a set win resets legs on next, also the set that wins the match', () => {
  let s = X.start({ players: 2, start: 170, out: 'double', in: 'straight', legs: 1, sets: 2, first: 0 });
  s = play(X, s, T20, T20, BULL);
  assert.equal(s.winner, null);
  assert.deepEqual(s.legs, [0, 0]);
  assert.deepEqual(s.sets, [0, 0]);
  s = play(X, s, NEXT);
  assert.deepEqual(s.sets, [1, 0]);
  assert.deepEqual(s.legs, [0, 0]);
  has(s, 'X-16/set');
  assert.equal(s.turn, 1);
  s = play(X, s, NEXT, T20, T20, BULL);
  assert.equal(s.winner, 0);
  assert.deepEqual(s.sets, [2, 0]);
  assert.deepEqual(s.legs, [0, 0]);
  has(s, 'X-16/match');
});

test('X-16 legs of all players go back to 0 when a set is won', () => {
  let s = X.start({ players: 2, start: 170, out: 'double', in: 'straight', legs: 2, sets: 2, first: 0 });
  s = play(X, s, T20, T20, BULL, NEXT);
  assert.deepEqual(s.legs, [1, 0]);
  s = play(X, s, NEXT, T20, T20, BULL);
  assert.deepEqual(s.legs, [1, 0]);
  s = play(X, s, NEXT);
  assert.deepEqual(s.sets, [1, 0]);
  assert.deepEqual(s.legs, [0, 0]);
});

test('X-17 the first throw moves on by one seat with every leg', () => {
  let s = X.start({ players: 2, start: 170, out: 'double', in: 'straight', legs: 3, sets: 0, first: 0 });
  s = play(X, s, T20, T20, BULL);
  assert.equal(s.turn, 0);
  s = play(X, s, NEXT);
  assert.deepEqual(s.legs, [1, 0]);
  assert.equal(s.legStarter, 1);
  assert.equal(s.turn, 1);
  assert.deepEqual(s.remaining, [170, 170]);
  has(s, 'X-17');
});

test('X-18 a new set starts one seat after the first starter of the set before, whatever was played', () => {
  let s = X.start({ players: 3, start: 170, out: 'double', in: 'straight', legs: 2, sets: 2, first: 0 });
  s = play(X, s, T20, T20, BULL, NEXT);
  assert.equal(s.legStarter, 1);
  s = play(X, s, T20, T20, BULL, NEXT);
  assert.deepEqual(s.legs, [1, 1, 0]);
  assert.equal(s.legStarter, 2);
  assert.equal(s.turn, 2);
  s = play(X, s, NEXT);
  assert.equal(s.turn, 0);
  s = play(X, s, T20, T20, BULL, NEXT);
  assert.deepEqual(s.sets, [1, 0, 0]);
  assert.deepEqual(s.legs, [0, 0, 0]);
  assert.equal(s.setStarter, 1);
  assert.equal(s.legStarter, 1);
  assert.equal(s.turn, 1);
  has(s, 'X-18');
});

test('X-18 the first leg of set 1 is started by the first thrower of the match', () => {
  const s = X.start({ players: 3, start: 170, out: 'double', in: 'straight', legs: 1, sets: 2, first: 2 });
  assert.equal(s.turn, 2);
  assert.equal(s.legStarter, 2);
  assert.equal(s.setStarter, 2);
});

test('X-19 after the match is won no dart counts', () => {
  let s = play(X, x01(), T20, T20, BULL);
  assert.equal(s.winner, 0);
  const t = play(X, s, [20, 1]);
  assert.deepEqual({ ...t, rules: [] }, { ...s, rules: [] });
  has(t, 'X-19');
  const u = play(X, s, NEXT);
  assert.deepEqual({ ...u, rules: [] }, { ...s, rules: [] });
  assert.throws(() => X.step(s, { type: 'dart', n: 25, m: 3 }));
});

test('x01 rejects malformed events and never changes the given state', () => {
  const s = x01();
  const frozen = JSON.stringify(s);
  for (const bad of [{ n: 25, m: 3 }, { n: 21, m: 1 }, { n: 0, m: 1 }, { n: 5, m: 0 }, { n: 5, m: 4 }, { n: 1.5, m: 1 }]) {
    assert.throws(() => X.step(s, { type: 'dart', ...bad }));
  }
  assert.throws(() => X.step(s, { type: 'jump' }));
  X.step(s, { type: 'dart', n: 20, m: 3 });
  assert.equal(JSON.stringify(s), frozen);
});

// ---------- cricket ----------

const cr = (extra) => C.start({ players: 2, variant: 'standard', limit: 0, ...extra });
const full = () => ({ 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3, 25: 3 });
const marksOf = (partial) => ({ 15: 0, 16: 0, 17: 0, 18: 0, 19: 0, 20: 0, 25: 0, ...partial });

test('C-01 numbers outside 15 to 20 and bull change nothing but count as thrown', () => {
  let s = play(C, cr(), [14, 3]);
  assert.equal(s.darts, 1);
  assert.deepEqual(s.marks[0], marksOf({}));
  assert.deepEqual(s.points, [0, 0]);
  has(s, 'C-01');
  s = play(C, s, MISS);
  assert.equal(s.darts, 2);
  assert.deepEqual(s.marks[0], marksOf({}));
});

test('C-02 single is 1 mark, double 2, treble 3, outer bull 1, bullseye 2', () => {
  let s = play(C, cr(), [19, 1], [18, 2], [17, 3]);
  assert.equal(s.marks[0][19], 1);
  assert.equal(s.marks[0][18], 2);
  assert.equal(s.marks[0][17], 3);
  s = play(C, s, NEXT, NEXT, [25, 1], [25, 2]);
  assert.equal(s.marks[0][25], 3);
  assert.deepEqual(s.points, [0, 0]);
  let t = play(C, cr(), [25, 2]);
  assert.equal(t.marks[0][25], 2);
  t = play(C, cr(), [25, 1]);
  assert.equal(t.marks[0][25], 1);
});

test('C-03 a player never holds more than 3 marks', () => {
  const s = play(C, cr(), [20, 3], [20, 2]);
  assert.equal(s.marks[0][20], 3);
  has(s, 'C-03');
});

test('C-04 standard: extra marks score the number for the thrower while an opponent is open', () => {
  let s = play(C, C.start({ players: 3, variant: 'standard', limit: 0 }), T20, [20, 1]);
  assert.deepEqual(s.points, [20, 0, 0]);
  has(s, 'C-04');
  s = play(C, s, [20, 2]);
  assert.deepEqual(s.points, [60, 0, 0]);
  s = play(C, C.start({ players: 2, variant: 'standard', limit: 0 }), [25, 2], [25, 2], [25, 1]);
  assert.deepEqual(s.points, [50, 0]);
});

test('C-04 no points once every opponent has closed the number', () => {
  const base = C.start({ players: 3, variant: 'standard', limit: 0 });
  const s0 = patch(base, { marks: [marksOf({ 20: 3 }), marksOf({ 20: 3 }), marksOf({ 20: 3 })] });
  const s = play(C, s0, [20, 1]);
  assert.deepEqual(s.points, [0, 0, 0]);
  const t0 = patch(base, { marks: [marksOf({ 20: 3 }), marksOf({ 20: 3 }), marksOf({ 20: 1 })] });
  assert.deepEqual(play(C, t0, [20, 1]).points, [20, 0, 0]);
});

test('C-05 cut: extra marks give the value to every opponent who has not closed', () => {
  const base = C.start({ players: 3, variant: 'cut', limit: 0 });
  let s = play(C, base, T20, [20, 1]);
  assert.deepEqual(s.points, [0, 20, 20]);
  has(s, 'C-05');
  const s0 = patch(base, { marks: [marksOf({ 20: 3 }), marksOf({ 20: 3 }), marksOf({})] });
  s = play(C, s0, [20, 1]);
  assert.deepEqual(s.points, [0, 0, 20]);
  s = play(C, base, [25, 2], [25, 2]);
  assert.deepEqual(s.points, [0, 25, 25]);
});

test('C-06 a number closed by all players is dead', () => {
  const s0 = patch(cr(), { marks: [marksOf({ 20: 3 }), marksOf({ 20: 3 })] });
  const s = play(C, s0, [20, 3]);
  assert.deepEqual(s.points, [0, 0]);
  assert.equal(s.marks[0][20], 3);
  has(s, 'C-06');
  const c0 = patch(C.start({ players: 2, variant: 'cut', limit: 0 }), { marks: [marksOf({ 20: 3 }), marksOf({ 20: 3 })] });
  assert.deepEqual(play(C, c0, [20, 3]).points, [0, 0]);
});

test('C-07 one dart closes a number and scores with the left-over marks', () => {
  let s = play(C, cr(), [20, 2], [20, 3]);
  assert.equal(s.marks[0][20], 3);
  assert.deepEqual(s.points, [40, 0]);
  has(s, 'C-07');
  s = play(C, C.start({ players: 3, variant: 'cut', limit: 0 }), [20, 2], [20, 3]);
  assert.deepEqual(s.points, [0, 40, 40]);
  has(s, 'C-07');
  s = play(C, cr(), [20, 3], [20, 1]);
  hasNot(s, 'C-07');
});

test('C-08 three darts, seat order, rounds, player 1 starts', () => {
  let s = cr();
  assert.equal(s.turn, 0);
  assert.equal(s.round, 1);
  s = play(C, s, [14, 1], [14, 1]);
  assert.equal(s.visitOver, false);
  s = play(C, s, [14, 1]);
  assert.equal(s.visitOver, true);
  assert.throws(() => play(C, s, [14, 1]));
  s = play(C, s, NEXT);
  assert.equal(s.turn, 1);
  assert.equal(s.round, 1);
  assert.equal(s.darts, 0);
  assert.equal(s.visitOver, false);
  has(s, 'C-08/seat');
  hasNot(s, 'C-08/early');
  s = play(C, s, NEXT);
  assert.equal(s.turn, 0);
  assert.equal(s.round, 2);
  has(s, 'C-08/round');
  has(s, 'C-08/early');
});

test('C-09 standard: all closed and points at least equal to every opponent', () => {
  let s = play(C, cr(), [15, 3], [16, 3], [17, 3], NEXT, T20, [20, 1], MISS, NEXT, [18, 3], [19, 3], T20, NEXT, NEXT, BULL, [25, 1]);
  assert.equal(s.marks[0][25], 3);
  assert.deepEqual(s.points, [0, 20]);
  assert.equal(s.winner, null);
  s = play(C, s, [25, 1]);
  assert.deepEqual(s.points, [25, 20]);
  assert.equal(s.winner, 0);
  has(s, 'C-09');
});

test('C-09 equal points win', () => {
  const s0 = patch(cr(), { marks: [marksOf({ 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3, 25: 2 }), marksOf({})], points: [10, 10] });
  const s = play(C, s0, [25, 1]);
  assert.equal(s.winner, 0);
  assert.deepEqual(s.points, [10, 10]);
});

test('C-10 cut: all closed and points at most equal to every opponent', () => {
  const near = marksOf({ 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3, 25: 2 });
  const lose = patch(C.start({ players: 2, variant: 'cut', limit: 0 }), { marks: [near, marksOf({})], points: [20, 0] });
  const noWin = play(C, lose, [25, 1]);
  assert.equal(noWin.winner, null);
  const eq = patch(lose, { points: [5, 5] });
  const win = play(C, eq, [25, 1]);
  assert.equal(win.winner, 0);
  has(win, 'C-10');
  const less = play(C, patch(lose, { points: [3, 5] }), [25, 1]);
  assert.equal(less.winner, 0);
});

test('C-11 the win is checked after every dart and ends the game at once', () => {
  const near = marksOf({ 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3, 25: 2 });
  const s = play(C, patch(cr(), { marks: [near, marksOf({})] }), [25, 1]);
  assert.equal(s.winner, 0);
  assert.equal(s.darts, 1);
  assert.equal(s.visitOver, true);
  has(s, 'C-11');
  assert.throws(() => C.step(s, { type: 'dart', n: 25, m: 3 }));
});

test('C-11 a dart can make a player who is not throwing the winner', () => {
  const base = C.start({ players: 3, variant: 'cut', limit: 0 });
  const s0 = patch(base, {
    marks: [marksOf({ 15: 3, 25: 3 }), marksOf({ 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3 }), full()],
    points: [10, 5, 10],
  });
  assert.equal(play(C, s0, MISS).winner, null);
  const s = play(C, s0, [25, 1]);
  assert.deepEqual(s.points, [10, 30, 10]);
  assert.equal(s.winner, 2);
  has(s, 'C-11/other');
});

test('C-11 several candidates: the thrower wins', () => {
  const base = C.start({ players: 3, variant: 'cut', limit: 0 });
  const s0 = patch(base, {
    marks: [marksOf({ 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3, 25: 2 }), marksOf({ 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3 }), full()],
    points: [10, 5, 10],
  });
  assert.equal(play(C, s0, MISS).winner, null);
  const s = play(C, s0, BULL);
  assert.deepEqual(s.points, [10, 30, 10]);
  assert.equal(s.winner, 0);
  has(s, 'C-11');
  hasNot(s, 'C-11/thrower');   // the thrower is also first in seat order: both readings agree
});

test('C-11 several candidates: the thrower wins even when another seat is earlier', () => {
  const base = C.start({ players: 3, variant: 'cut', limit: 0 });
  const closedAll = ['15', '16', '17', '18', '19', '20'];
  const nearly = marksOf(Object.fromEntries([...closedAll.map((k) => [k, 3]), ['25', 2]]));
  const s0 = patch(base, { marks: [full(), nearly, marksOf({})], points: [10, 10, 5], turn: 1 });
  assert.equal(play(C, s0, MISS).winner, null);
  const s = play(C, s0, BULL);
  assert.deepEqual(s.points, [10, 10, 30]);
  assert.equal(s.winner, 1);
  has(s, 'C-11/thrower');
});

test('C-11 several candidates, thrower not among them: first in seat order', () => {
  const base = C.start({ players: 4, variant: 'cut', limit: 0 });
  const s0 = patch(base, {
    marks: [marksOf({ 25: 3 }), full(), full(), marksOf({})],
    points: [10, 10, 10, 5],
  });
  assert.equal(play(C, s0, MISS).winner, null);
  const s = play(C, s0, [25, 1]);
  assert.deepEqual(s.points, [10, 10, 10, 30]);
  assert.equal(s.winner, 1);
  has(s, 'C-11/seat');
});

test('C-12 limit 0 is no limit, 15 ends after round 15 if nobody has won', () => {
  const free = patch(cr({ limit: 0 }), { round: 99, turn: 1 });
  const f = play(C, free, NEXT);
  assert.equal(f.winner, null);
  assert.equal(f.round, 100);
  const lim = patch(cr({ limit: 15 }), { round: 15, turn: 0, points: [30, 20] });
  assert.equal(play(C, lim, NEXT).winner, null);
  const mid = patch(cr({ limit: 15 }), { round: 14, turn: 1, points: [30, 20] });
  const m = play(C, mid, NEXT);
  assert.equal(m.winner, null);
  assert.equal(m.round, 15);
  const end = patch(cr({ limit: 15 }), { round: 15, turn: 1, points: [30, 20] });
  const e = play(C, end, NEXT);
  assert.equal(e.winner, 0);
  has(e, 'C-12');
  const l20 = patch(cr({ limit: 20 }), { round: 15, turn: 1 });
  assert.equal(play(C, l20, NEXT).winner, null);
  const l25 = patch(cr({ limit: 25 }), { round: 25, turn: 1, points: [1, 2] });
  assert.equal(play(C, l25, NEXT).winner, 1);
  assert.throws(() => cr({ limit: 7 }));
});

test('C-13 at the limit the most points win, in cut the fewest', () => {
  const std = patch(cr({ limit: 15 }), { round: 15, turn: 1, points: [20, 30] });
  const s = play(C, std, NEXT);
  assert.equal(s.winner, 1);
  has(s, 'C-13');
  const cut = patch(C.start({ players: 2, variant: 'cut', limit: 15 }), { round: 15, turn: 1, points: [30, 20] });
  assert.equal(play(C, cut, NEXT).winner, 1);
});

test('C-14 equal points at the limit: more marks in total win, in both variants', () => {
  const m0 = marksOf({ 20: 3, 19: 1 });
  const m1 = marksOf({ 20: 3, 19: 2 });
  for (const variant of ['standard', 'cut']) {
    const base = C.start({ players: 2, variant, limit: 15 });
    const s = play(C, patch(base, { round: 15, turn: 1, points: [20, 20], marks: [m0, m1] }), NEXT);
    assert.equal(s.winner, 1);
    has(s, 'C-14/marks');
    hasNot(s, 'C-14/seat');
  }
});

test('C-14 equal points and equal marks: first in seat order', () => {
  for (const variant of ['standard', 'cut']) {
    const base = C.start({ players: 3, variant, limit: 20 });
    const marks = [marksOf({ 20: 2 }), marksOf({ 19: 2 }), marksOf({ 18: 1 })];
    const s = play(C, patch(base, { round: 20, turn: 2, points: [7, 7, 9], marks }), NEXT);
    assert.equal(s.winner, variant === 'standard' ? 2 : 0);
  }
  const base = C.start({ players: 3, variant: 'standard', limit: 20 });
  const tie = play(C, patch(base, { round: 20, turn: 2, points: [7, 7, 7], marks: [marksOf({ 20: 2 }), marksOf({ 19: 2 }), marksOf({ 18: 1, 17: 1 })] }), NEXT);
  assert.equal(tie.winner, 0);
  has(tie, 'C-14/seat');
});

test('C-15 one player: extra marks never score, all seven closed wins', () => {
  let s = play(C, C.start({ players: 1, variant: 'standard', limit: 0 }), T20, [20, 1]);
  assert.deepEqual(s.points, [0]);
  has(s, 'C-15');
  s = play(C, C.start({ players: 1, variant: 'cut', limit: 0 }), T20, [20, 1]);
  assert.deepEqual(s.points, [0]);
  s = C.start({ players: 1, variant: 'standard', limit: 0 });
  s = play(C, s, [15, 3], [16, 3], [17, 3], NEXT, [18, 3], [19, 3], T20, NEXT, BULL);
  assert.equal(s.winner, null);
  s = play(C, s, [25, 1]);
  assert.equal(s.winner, 0);
  assert.equal(s.round, 3);
  has(s, 'C-15');
});

test('C-16 after the win no dart counts', () => {
  const near = marksOf({ 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3, 25: 2 });
  const s = play(C, patch(cr(), { marks: [near, marksOf({})] }), [25, 1]);
  const t = play(C, s, [20, 3]);
  assert.deepEqual({ ...t, rules: [] }, { ...s, rules: [] });
  has(t, 'C-16');
  assert.deepEqual({ ...play(C, s, NEXT), rules: [] }, { ...s, rules: [] });
});

test('cricket rejects malformed events and never changes the given state', () => {
  const s = cr();
  const frozen = JSON.stringify(s);
  for (const bad of [{ n: 25, m: 3 }, { n: 21, m: 1 }, { n: 0, m: 1 }, { n: 20, m: 0 }, { n: 20, m: 4 }]) {
    assert.throws(() => C.step(s, { type: 'dart', ...bad }));
  }
  assert.throws(() => C.step(s, { type: 'stop' }));
  C.step(s, { type: 'dart', n: 20, m: 3 });
  assert.equal(JSON.stringify(s), frozen);
});

test('every exported tag is a string and unique', () => {
  for (const tags of [X.RULE_TAGS, C.RULE_TAGS]) {
    assert.equal(new Set(tags).size, tags.length);
  }
});
