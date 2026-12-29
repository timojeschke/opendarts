// cricket: several players meet the win condition after one dart. The thrower wins, otherwise the first in seat order.
// Real page code in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesSpiel, setze, weiter } from './cricket-seite.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };

test('cricket cut-throat: two players meet the win condition after a dart, the thrower wins', opt, () => {
  const s = neuesSpiel(3, 'cut'), T = s.T;
  weiter(s, 2);                                   // seat 2 is up
  assert.equal(T.dranIdx, 2);
  setze(T.runde[0], { punkte: 33 });              // everything closed, fewest points together with the thrower
  setze(T.runde[1], { offen: [19], punkte: 20 });
  setze(T.runde[2], { offen: [19], punkte: 33, marks: { 19: 2 } });
  T.dart({ n: 19, m: 3 });                        // closes 19, two marks of 19 go to P2 and make P3 the last in points
  assert.equal(T.runde[1].punkte, 20 + 2 * 19);
  assert.equal(T.sieger, T.runde[2], 'the thrower wins');
});

test('cricket cut-throat: two other players meet the win condition after a dart, the first in seat order wins', opt, () => {
  const s = neuesSpiel(4, 'cut'), T = s.T;
  weiter(s, 3);                                   // seat 3 is up
  setze(T.runde[0], { punkte: 33 });
  setze(T.runde[1], { punkte: 33 });
  setze(T.runde[2], { offen: [19], punkte: 20 });
  setze(T.runde[3], { offen: [18, 19], punkte: 40, marks: { 19: 2 } });   // still open on 18 after the dart
  T.dart({ n: 19, m: 3 });
  assert.equal(T.sieger, T.runde[0]);
});
