// Logiktest doppelrunde.html: Reihenfolgen der Doppel (D1 bis Bull, beliebte Doppel, Zufall) gegen den echten Skriptinhalt.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, konstante, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('doppelrunde.html')).map((s) => s.code).join('\n');
const quelle = [
  konstante(code, 'DOPPEL_PRIO'), funktion(code, 'doppelFolge'), funktion(code, 'trifft'),
].join('\n') + '\n({ DOPPEL_PRIO, doppelFolge, trifft })';
const C = vm.runInNewContext(quelle);
const folge = (...a) => Array.from(C.doppelFolge(...a));
const eins20 = Array.from({ length: 20 }, (_, i) => i + 1);
const alle = [...eins20, 25];
const sortiert = (a) => [...a].sort((x, y) => x - y);
// Fester Zufall für wiederholbare Tests
const rng = (start) => { let s = start; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

test('Reihe: D1 bis D20, mit Bull am Ende', () => {
  assert.deepEqual(folge('reihe', true), alle);
  assert.deepEqual(folge('reihe', false), eins20);
});

test('Beliebte Doppel: Reihenfolge wie im Checkout-Vorschlag, D20 zuerst', () => {
  const b = folge('beliebt', true);
  assert.deepEqual(b, Array.from(C.DOPPEL_PRIO));
  assert.deepEqual(b.slice(0, 3), [20, 16, 8]);
  assert.deepEqual(sortiert(b), alle);
});

test('Beliebte Doppel ohne Bull: 20 Doppel, kein Bull', () => {
  const b = folge('beliebt', false);
  assert.equal(b.length, 20);
  assert.equal(b.includes(25), false);
  assert.deepEqual(sortiert(b), eins20);
});

test('Zufall: jedes Doppel genau einmal, gleicher Zufall ergibt gleiche Folge', () => {
  const a = folge('zufall', true, rng(7));
  assert.deepEqual(sortiert(a), alle);
  assert.deepEqual(folge('zufall', true, rng(7)), a);
  assert.notDeepEqual(a, alle);
  assert.deepEqual(sortiert(folge('zufall', false, rng(3))), eins20);
});

test('Unbekannte Reihenfolge fällt auf D1 bis Bull zurück', () => {
  assert.deepEqual(folge('irgendwas', true), alle);
});

test('Treffer nur auf dem Doppel des Ziels', () => {
  assert.equal(C.trifft({ n: 16, m: 2 }, 16), true);
  assert.equal(C.trifft({ n: 16, m: 1 }, 16), false);
  assert.equal(C.trifft({ n: 8, m: 2 }, 16), false);
  assert.equal(C.trifft({ n: 25, m: 2 }, 25), true);
});
