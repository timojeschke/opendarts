// The end band names the darts of a game: "n DARTS", and for one dart the singular "1 DART" (page text of the language layer).
// The reading has to find both; the examples that end a game with one dart (S1 of leiter170) go through the real page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bandDarts } from './seite-versuch.mjs';

const band = (html, vorbei = true) => ({ T: { spielVorbei: vorbei }, timer: [], eigenschaften: { ergBand: { innerHTML: html } } });

test('the band reading finds the plural, the singular and no number', () => {
  assert.equal(bandDarts(band('LEITER GESCHAFFT  ·  214 DARTS')), 214);
  assert.equal(bandDarts(band('LEITER GESCHAFFT  ·  1 DART')), 1);
  assert.equal(bandDarts(band('1 DART  ·  61 BIS 170')), 1);
  assert.equal(bandDarts(band('HÖCHSTE SPROSSE 12')), null);
  assert.equal(bandDarts(band('')), null);
});

test('while the game runs the band reading gives nothing', () => {
  assert.equal(bandDarts(band('3 DARTS', false)), null);
});
