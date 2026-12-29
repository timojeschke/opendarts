// A child process without a result line is explained: timeout, signal, exit code and the partial output (tests/lauf-ursache.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { ohneErgebnis } from './lauf-ursache.mjs';

const lauf = (code, opt = {}) => spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', ...opt });

test('a run cut off by the timeout names the timeout and keeps what it printed so far', () => {
  const r = lauf("console.error('seite x01 390x844'); console.log('halb'); setInterval(() => {}, 1000)", { timeout: 1500 });
  const text = ohneErgebnis(r);
  assert.match(text, /ETIMEDOUT/);
  assert.match(text, /SIGTERM/);
  assert.match(text, /seite x01 390x844/);
  assert.match(text, /halb/);
});

test('a run that ends with an error names the exit code and the error output', () => {
  const r = lauf("console.error('Traceback: kaputt'); process.exit(3)");
  const text = ohneErgebnis(r);
  assert.match(text, /Exit 3/);
  assert.match(text, /Traceback: kaputt/);
});

test('empty output is marked as empty, not left blank', () => {
  assert.match(ohneErgebnis(lauf('process.exit(0)')), /stdout: \(leer\) \| stderr: \(leer\)/);
});
