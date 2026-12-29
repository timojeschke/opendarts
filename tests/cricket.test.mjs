// Logic test for cricket.html: marks, points, dead fields, cut-throat and win condition against the real script content.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, konstante, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('cricket.html')).map((s) => s.code).join('\n');
const quelle = [
  konstante(code, 'FELDER'),
  funktion(code, 'marksVon'), funktion(code, 'feldWert'), funktion(code, 'istTot'), funktion(code, 'trefferAnwenden'),
  funktion(code, 'alleZu'), funktion(code, 'gewinner'), funktion(code, 'marksSumme'), funktion(code, 'limitSieger'),
].join('\n') + '\n({ FELDER, marksVon, istTot, trefferAnwenden, alleZu, gewinner, marksSumme, limitSieger })';
const C = vm.runInNewContext(quelle);
const spieler = (...m) => m.map((x) => ({ marks: { ...x }, punkte: 0 }));
const alle = { 20: 3, 19: 3, 18: 3, 17: 3, 16: 3, 15: 3, 25: 3 };

test('Marks: Single 1, Double 2, Triple 3, 25 = 1, Bull = 2, andere Felder 0', () => {
  assert.equal(C.marksVon({ n: 20, m: 1 }), 1);
  assert.equal(C.marksVon({ n: 19, m: 2 }), 2);
  assert.equal(C.marksVon({ n: 15, m: 3 }), 3);
  assert.equal(C.marksVon({ n: 25, m: 1 }), 1);
  assert.equal(C.marksVon({ n: 25, m: 2 }), 2);
  assert.equal(C.marksVon({ n: 14, m: 3 }), 0);
  assert.equal(C.marksVon({ n: 0, m: 0 }), 0);
});

test('Schließen mit T20, danach Punkte nur solange der Gegner offen hat', () => {
  const s = spieler({}, {});
  let e = C.trefferAnwenden(s, 0, { n: 20, m: 3 }, false);
  assert.equal(e.zu, true); assert.equal(e.punkte, 0); assert.equal(s[0].marks[20], 3);
  e = C.trefferAnwenden(s, 0, { n: 20, m: 3 }, false);
  assert.equal(e.punkte, 60); assert.equal(s[0].punkte, 60); assert.equal(e.marks, 3);
  s[1].marks[20] = 3;
  e = C.trefferAnwenden(s, 0, { n: 20, m: 1 }, false);
  assert.equal(e.punkte, 0); assert.equal(e.marks, 0); assert.equal(s[0].punkte, 60);
});

test('Überzählige Marks beim Schließen zählen als Punkte (S20 S20 dann T20 = 40)', () => {
  const s = spieler({ 20: 2 }, {});
  const e = C.trefferAnwenden(s, 0, { n: 20, m: 3 }, false);
  assert.equal(e.zu, true); assert.equal(e.punkte, 40); assert.equal(e.marks, 3);
});

test('Bull zählt 25 Punkte pro Mark', () => {
  const s = spieler({ 25: 3 }, {});
  assert.equal(C.trefferAnwenden(s, 0, { n: 25, m: 2 }, false).punkte, 50);
});

test('Totes Feld: alle zu, weitere Treffer zählen nichts', () => {
  const s = spieler({ 18: 2 }, { 18: 3 });
  const e = C.trefferAnwenden(s, 0, { n: 18, m: 1 }, false);
  assert.equal(e.tot, true); assert.equal(C.istTot(s, 18), true);
  const e2 = C.trefferAnwenden(s, 0, { n: 18, m: 3 }, false);
  assert.equal(e2.marks, 0); assert.equal(e2.punkte, 0);
});

test('Cut-Throat: Punkte gehen an alle Gegner mit offenem Feld', () => {
  const s = spieler({ 19: 3 }, {}, { 19: 3 }, { 19: 1 });
  const e = C.trefferAnwenden(s, 0, { n: 19, m: 2 }, true);
  assert.equal(e.punkte, 38);
  assert.deepEqual(s.map((x) => x.punkte), [0, 38, 0, 38]);
});

test('Sieg: alle Felder zu und vorn (Standard) bzw. hinten (Cut-Throat)', () => {
  const s = spieler(alle, { 20: 3 });
  s[0].punkte = 10; s[1].punkte = 20;
  assert.equal(C.gewinner(s, false), -1);
  s[0].punkte = 20;
  assert.equal(C.gewinner(s, false), 0);
  s[0].punkte = 30;
  assert.equal(C.gewinner(s, true), -1);
  s[0].punkte = 5;
  assert.equal(C.gewinner(s, true), 0);
  assert.equal(C.alleZu(s[0]), true); assert.equal(C.marksSumme(s[0]), 21);
});

test('Rundenlimit: meiste Punkte, bei Gleichstand meiste Marks; Cut-Throat wenigste Punkte', () => {
  const s = spieler({ 20: 3 }, { 20: 3, 19: 2 }, {});
  s[0].punkte = 40; s[1].punkte = 40; s[2].punkte = 0;
  assert.equal(C.limitSieger(s, false), 1);
  assert.equal(C.limitSieger(s, true), 2);
});
