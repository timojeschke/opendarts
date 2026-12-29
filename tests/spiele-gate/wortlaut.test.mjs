// The gate takes the singular rule of the page (assets/sprache.js, "1 PUNKTE" shows as "1 PUNKT") as its expectation,
// see wortlaut() in inhalt-pruefung.mjs. Fixed examples next to it make a fault in that function red, and two planted faults prove it.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { seite } from '../sprache-attrappe.mjs';
import { SpracheDe } from '../sprache-de.mjs';
import { wortlaut, leerzeichen } from './inhalt-pruefung.mjs';

const BEISPIELE = [
  ['1 PUNKTE', '1 PUNKT'], ['+1 PUNKTE', '+1 PUNKT'], ['\u22121 PUNKTE', '\u22121 PUNKT'], ['0 PUNKTE', '0 PUNKTE'], ['2 PUNKTE', '2 PUNKTE'],
  ['11 PUNKTE', '11 PUNKTE'], ['21 PUNKTE', '21 PUNKTE'], ['101 PUNKTE', '101 PUNKTE'], ['1,5 PUNKTE', '1,5 PUNKTE'],
  ['1 DARTS', '1 DART'], ['1 RUNDEN', '1 RUNDE'], ['2 RUNDEN', '2 RUNDEN'], ['1 ZIELE', '1 ZIEL'], ['11 ZIELE', '11 ZIELE'], ['TREFFER 1 TREFFER', 'TREFFER 1 TREFFER'],
  ['Sieg. P3 +1 PUNKTE \u00b7 18 % TRIPLE \u00b7 BESTE SERIE 2', 'Sieg. P3 +1 PUNKT \u00b7 18 % TRIPLE \u00b7 BESTE SERIE 2'],
  ['1 AUFNAHMEN, 11 DARTS, 21 PUNKTE, 1 PUNKTE', '1 AUFNAHME, 11 DARTS, 21 PUNKTE, 1 PUNKT'],
  ['100 %', '100 %'],
];

// The faults of every example for a given einzahl function.
const fehlerVon = (einzahl) => BEISPIELE.filter(([roh, soll]) => wortlaut(roh, einzahl) !== soll).map(([roh]) => roh);

// A page object whose assets/sprache.js source was changed in one place.
function mitAenderung(von, nach) {
  const quelle = readFileSync(new URL('../../assets/sprache.js', import.meta.url), 'utf8');
  assert.ok(quelle.includes(von), `the source of sprache.js lacks the part to change: ${von}`);
  const s = seite({ sprachen: ['de-DE'] });
  vm.runInContext(quelle.replace(von, nach), s.ctx);
  return s.sprache().einzahl;
}

test('the gate wording gives the fixed examples', () => {
  assert.deepEqual(fehlerVon(SpracheDe.einzahl), []);
});

test('wortlaut keeps the shape of lists and objects and leaves numbers and null alone', () => {
  assert.deepEqual(wortlaut({ a: ['1 PUNKTE', 5, null], b: { c: '2 PUNKTE' } }), { a: ['1 PUNKT', 5, null], b: { c: '2 PUNKTE' } });
});

test('planted fault: singular also after the last digit of 11 is red', () => {
  assert.ok(fehlerVon(mitAenderung('(?<![\\\\d.,])1 ', '(?<![.,])1 ')).includes('11 PUNKTE'));
});

test('planted fault: no singular at all is red', () => {
  assert.ok(fehlerVon(mitAenderung("return '1 ' + eins;", "return '1 ' + wort;")).includes('1 PUNKTE'));
});

test('planted fault: no singular of RUNDEN is red', () => {
  assert.ok(fehlerVon(mitAenderung("RUNDEN: 'RUNDE'", "RUNDEN: 'RUNDEN'")).includes('1 RUNDEN'));
});

test('planted fault: no singular of ZIELE is red', () => {
  assert.ok(fehlerVon(mitAenderung("ZIELE: 'ZIEL'", "ZIELE: 'ZIELE'")).includes('1 ZIELE'));
});

test('the no-break space before the percent sign is not content, both sides lose it', () => {
  assert.equal(leerzeichen('18\u00a0% TRIPLE'), '18 % TRIPLE');
  assert.equal(wortlaut('18 % TRIPLE'), '18 % TRIPLE');
});
