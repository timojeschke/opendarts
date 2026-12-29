// Logic test for baseball.html: target per inning, runs, bull option, leaders and extra innings.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('baseball.html')).map((s) => s.code).join('\n');
const B = vm.runInNewContext([funktion(code, 'bbZiel'), funktion(code, 'bbRuns'), funktion(code, 'bbFuehrende')].join('\n') +
  '\n({ bbZiel, bbRuns, bbFuehrende })');
const f = (n, m) => ({ n, m });

test('Runs: Single 1, Double 2, Triple 3 nur auf die Inningzahl', () => {
  assert.equal(B.bbRuns(4, f(4, 1), 0), 1);
  assert.equal(B.bbRuns(4, f(4, 2), 0), 2);
  assert.equal(B.bbRuns(4, f(4, 3), 0), 3);
  assert.equal(B.bbRuns(4, f(5, 3), 0), 0);
  assert.equal(B.bbRuns(4, f(0, 0), 0), 0);
});

test('Bull = 1 Run nur mit Option, im Bull-Extra-Inning 25 = 1 und Bull = 2', () => {
  assert.equal(B.bbRuns(4, f(25, 2), 0), 0);
  assert.equal(B.bbRuns(4, f(25, 2), 1), 1);
  assert.equal(B.bbRuns(4, f(25, 1), 1), 1);
  assert.equal(B.bbRuns(25, f(25, 1), 0), 1);
  assert.equal(B.bbRuns(25, f(25, 2), 1), 2);
});

test('Ziel: Innings 1 bis n, danach Extra-Inning auf Bull oder 10', () => {
  assert.equal(B.bbZiel(1, 9, 'bull'), 1);
  assert.equal(B.bbZiel(9, 9, 'bull'), 9);
  assert.equal(B.bbZiel(10, 9, 'bull'), 25);
  assert.equal(B.bbZiel(11, 9, '10'), 10);
  assert.equal(B.bbZiel(4, 3, 'bull'), 25);
});

test('Führende: einer gewinnt, Gleichstand führt zu mehreren', () => {
  assert.deepEqual([...B.bbFuehrende([12, 9, 4])], [0]);
  assert.deepEqual([...B.bbFuehrende([7, 9, 9])], [1, 2]);
  assert.deepEqual([...B.bbFuehrende([0, 0])], [0, 1]);
});
