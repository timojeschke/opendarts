// A merge can keep both copies of a test. Two tests with one name in a file hide one another in the report, so every name stands once per file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ORDNER = [dirname(fileURLToPath(import.meta.url)), resolve(dirname(fileURLToPath(import.meta.url)), '../regelmodell')];
const NAME = /^\s*(?:test|it)\(\s*(?:'([^'\n]*)'|`([^`\n]*)`|"([^"\n]*)")/gm;

export function doppelte(text) {
  const gesehen = new Set(), doppelt = new Set();
  for (const [, a, b, c] of text.matchAll(NAME)) {
    const name = a ?? b ?? c;
    if (gesehen.has(name)) doppelt.add(name);
    gesehen.add(name);
  }
  return [...doppelt];
}

test('a test name stands once in a file', () => {
  assert.deepEqual(doppelte("test('a', () => {});\ntest('b', () => {});\ntest('a', () => {});\n  it(`c`, () => {});\n"), ['a']);
  assert.deepEqual(doppelte("test('a', () => {});\ntest('b', () => {});\n"), []);
});

test('no test file of the gate or the models holds a name twice', () => {
  const dateien = ORDNER.flatMap((o) => readdirSync(o).filter((f) => f.endsWith('.test.mjs')).map((f) => resolve(o, f)));
  assert.ok(dateien.length >= 30, `only ${dateien.length} test files found`);
  const probleme = dateien.flatMap((d) => doppelte(readFileSync(d, 'utf8')).map((n) => `${d.split('/').slice(-2).join('/')}: ${n}`));
  assert.deepEqual(probleme, []);
});
