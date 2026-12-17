// BESTES LEG und LEG-Ø: Die Darts eines Legs zählen aus den gebuchten Aufnahmen.
// Ein Bust-Besuch zählt 3 Darts mit, der Checkout-Besuch so viele Darts, wie wirklich geworfen wurden (1 oder 2), BACK nimmt auch über eine Aufnahmegrenze zurück.
// Der Test spielt echte Aufnahmen auf der echten Seite (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const ENDE = `\n;globalThis.__T={ get D(){return D}, E, dart, aufnahmeEnde, frageOk, zurueck, P, pStat, get legNr(){return legNr}, get LEGLOG(){return LEGLOG}, get spielVorbei(){return spielVorbei}, legAvgText, spiel, get runde(){return runde} };`;

function solo() {
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  const T = s.T;
  T.D.mit = [0];
  T.E().legs = 9;
  s.elemente.sLos.onclick();
  const wirf = (ds) => ds.forEach(([n, m]) => T.dart({ n, m }));
  const besuch = (ds) => { wirf(ds); T.aufnahmeEnde(true); };   // volle Aufnahme buchen (auch Bust)
  const check = (ds) => { wirf(ds); T.frageOk(); };               // letzter Besuch: Checkout bestätigen
  return { s, T, wirf, besuch, check, ps: () => T.pStat(T.P()) };
}
const T20 = [20, 3];

test('9-Darter: BESTES LEG = 9, Leg-Ø aus den gebuchten Aufnahmen', opt, () => {
  const { T, besuch, check, ps } = solo();
  assert.equal(T.legAvgText(ps()), '–', 'zu Leg-Beginn „–“');
  besuch([T20, T20, T20]);
  assert.equal(T.legAvgText(ps()), 'Ø 180,0');
  besuch([T20, T20, T20]);
  check([T20, [19, 3], [12, 2]]);   // 141 mit drei Darts
  assert.equal(T.LEGLOG.at(-1).darts, 9);
  assert.equal(ps().besteLeg, 9, '501 ist frühestens in 9 Darts möglich');
  assert.equal(T.legAvgText(ps()), '–', 'neues Leg: wieder „–“');
});

test('BACK über eine Aufnahmegrenze hinweg: Darts und Leg-Ø rechnen richtig', opt, () => {
  const { T, wirf, besuch, check, ps } = solo();
  wirf([T20, T20]); T.aufnahmeEnde(false);          // nur zwei Darts geworfen, Aufnahme beendet: zählt 3 Darts
  assert.equal(ps().legDarts, 3);
  assert.equal(T.legAvgText(ps()), 'Ø 120,0', '120 Punkte in 3 Darts (Aufnahme mit zwei Darts zählt 3)');
  wirf([[19, 3]]);                                  // erster Dart der nächsten Aufnahme
  T.zurueck();                                      // nimmt diesen Dart zurück
  T.zurueck();                                      // geht über die Aufnahmegrenze: zweiter Dart der ersten Aufnahme weg
  assert.equal(ps().legDarts, 0, 'die Aufnahme ist wieder offen, nichts gebucht');
  assert.equal(T.legAvgText(ps()), '–');
  wirf([T20]); T.aufnahmeEnde(true);
  assert.equal(ps().legDarts, 3);
  assert.equal(T.legAvgText(ps()), 'Ø 120,0', 'der erste Dart (T20) blieb stehen, der zweite kam neu: 120 in 3 Darts');
  besuch([T20, T20, T20]);
  besuch([T20, T20, T20]);
  check([[1, 1], [4, 1], [8, 2]]);                  // Rest 21 mit drei Darts: Leg endet nach 12 Darts
  assert.equal(T.LEGLOG.at(-1).darts, 12);
  assert.equal(ps().besteLeg, 12);
});

test('Bust zählt 3 Darts, Checkout mit 2 Darts in der letzten Aufnahme, Checkout mit 1 Dart', opt, () => {
  const { T, besuch, check, ps } = solo();
  besuch([T20, T20, T20]); besuch([T20, T20, T20]);   // Rest 141
  check([T20, T20, T20]);                             // Bust (180 > 141): wird wie ein Checkout über OK bestätigt, 3 Darts, 0 Punkte
  assert.equal(ps().legDarts, 9);
  assert.equal(T.legAvgText(ps()), 'Ø 120,0', '360 Punkte in 9 Darts, der Bust zählt 0 Punkte');
  besuch([[20, 1], [20, 1], [20, 1]]);                // Rest 81
  check([[19, 3], [12, 2]]);                          // 81 mit nur 2 Darts
  assert.equal(T.LEGLOG.at(-1).darts, 14, '12 Darts bis Rest 81 plus 2 Darts');
  assert.equal(ps().besteLeg, 14);
});

test('Checkout mit 1 Dart in der letzten Aufnahme: das Leg zählt 10 Darts, nicht 12', opt, () => {
  const { T, besuch, check, ps } = solo();
  besuch([T20, T20, T20]); besuch([T20, T20, T20]);
  besuch([T20, [7, 3], [10, 2]]);                      // 101, Rest 40
  assert.equal(ps().legDarts, 9);
  check([[20, 2]]);                                    // D20 mit dem ersten Dart
  assert.equal(T.LEGLOG.at(-1).darts, 10);
  assert.equal(ps().besteLeg, 10);
});

test('Dart-Zähler zeigt die übrigen Darts der laufenden Aufnahme (0, 1, 2 geworfen: 3, 2, 1 übrig)', opt, () => {
  const { T, wirf, s } = solo();
  const zaehler = () => (s.elemente.pfeile.innerHTML.match(/class="zaehler">(\d+)<small>([^<]*)</) || []);
  assert.equal(zaehler()[1], '3'); assert.match(zaehler()[2], /\/ 3 ÜBRIG/);
  wirf([T20]); assert.equal(zaehler()[1], '2');
  wirf([[5, 1]]); assert.equal(zaehler()[1], '1');
});
