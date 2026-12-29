// cricket: after a correction that wins with an earlier dart of the visit, the later darts do not count (marks, points, statistics).
// Until OK they stay in the visit, so a further correction or UNDO works on them again.
// Real page code in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesSpiel, neuGeladen, mitSpeicherung, setze } from './cricket-seite.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };

// P1 needs only the 20; darts 2 and 3 of the visit would score on 19 and 18 if they counted
function besuchMitPunkten(vorher) {
  const s = neuesSpiel(2, 'standard', vorher), T = s.T;
  setze(T.runde[0], { offen: [20], punkte: 0 });
  T.dart({ n: 0, m: 0 }); T.dart({ n: 19, m: 3 }); T.dart({ n: 18, m: 3 });
  assert.equal(T.runde[0].punkte, 57 + 54);
  return s;
}

test('cricket: a correction that wins with the first dart drops the later darts of the visit', opt, () => {
  const s = besuchMitPunkten(), T = s.T, p = T.runde[0];
  T.korrigieren(0, { n: 20, m: 3 }); s.klick('btnNext');
  assert.equal(T.sieger, p);
  assert.equal(p.punkte, 0, 'no points from the later darts');
  assert.equal(p.marks[19], 3);
  assert.equal(p.marks[18], 3);
  assert.equal(p.st.darts, 1, 'only the winning dart is in the statistics');
  assert.equal(p.st.marks, 3);
  assert.equal(p.st.triples, 1);
  assert.equal(T.G.aufnahme.length, 1);
});

test('cricket: before OK the later darts come back when the winning correction is corrected again', opt, () => {
  const s = besuchMitPunkten(), T = s.T, p = T.runde[0];
  T.korrigieren(0, { n: 20, m: 3 });
  assert.equal(p.punkte, 0, 'while the correction is open the later darts do not count');
  T.korrigieren(0, { n: 0, m: 0 });
  assert.equal(p.punkte, 57 + 54, 'the later darts count again');
  assert.equal(p.st.darts, 3);
  assert.equal(T.G.aufnahme.length, 3);
});

test('cricket: UNDO inside the open correction takes the correction back, the next UNDO takes the last dart', opt, () => {
  const s = besuchMitPunkten(), T = s.T, p = T.runde[0];
  T.korrigieren(0, { n: 20, m: 3 });
  assert.equal(p.punkte, 0, 'the winning first dart ends the count');
  s.klick('btnUndo');
  assert.equal(T.G.aufnahme.length, 3, 'the correction is gone, all darts are back');
  assert.equal(p.punkte, 57 + 54, 'the later darts count again');
  assert.equal(T.TW.length, 3);
  s.klick('btnUndo');
  assert.equal(T.G.aufnahme.length, 2);
  assert.equal(p.punkte, 57);
  T.korrigieren(0, { n: 20, m: 3 });
  assert.equal(p.punkte, 0, 'the win ends the count again');
  s.klick('btnUndo');
  assert.equal(p.punkte, 57, 'UNDO takes the correction back');
  assert.equal(T.G.aufnahme.length, 2);
});

// The throws of the whole game (TW) feed the statistics tiles: the dropped darts must leave them too
test('cricket: the darts dropped after a winning correction also leave the list of throws, also after corrections of the later darts', opt, () => {
  const s = besuchMitPunkten(), T = s.T;
  assert.equal(T.TW.length, 3);
  T.korrigieren(1, { n: 19, m: 3 });   // replaces the object of the second dart
  T.korrigieren(0, { n: 20, m: 3 }); s.klick('btnNext');
  assert.equal(T.G.aufnahme.length, 1);
  assert.equal(T.TW.length, 1, 'one throw is left');
});

test('cricket: after a reload the darts dropped after a winning correction leave the list of throws', opt, () => {
  const a = besuchMitPunkten(mitSpeicherung);
  const b = neuGeladen(a), T = b.T;
  assert.equal(T.G.aufnahme.length, 3, 'the visit came back');
  assert.equal(T.TW.length, 3);
  T.korrigieren(0, { n: 20, m: 3 }); b.klick('btnNext');
  assert.equal(T.sieger, T.runde[0]);
  assert.equal(T.runde[0].st.darts, 1);
  assert.equal(T.TW.length, 1, 'the list of throws matches the statistics');
});
