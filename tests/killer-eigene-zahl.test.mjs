// Review, NIEDRIG: Scheidet ein Spieler durch die eigene Zahl aus, zählten seine übrigen Darts der Aufnahme für den Nächsten.
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM), die Timer der Seite laufen von Hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const ENDE = `\n;globalThis.__T={ get G(){return G}, get runde(){return runde}, get dranIdx(){return dranIdx}, get sieger(){return sieger}, get TW(){return TW}, get gesperrt(){return gesperrt}, set AUSLOS(v){AUSLOS=v}, get E(){return E()}, dart, P, aufnahmeEnde, stand };`;

function start() {
  const s = ladeSeite({ datei: 'killer.html', pfad: '/killer', ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  const T = s.T;
  s.elemente.sLos.onclick();
  T.AUSLOS = null;
  const letzter = T.runde[T.runde.length - 1];
  T.runde.push({ ...letzter, name: 'Spieler 3', zahl: 1 + (letzter.zahl % 20), st: { darts: 0, treffer: 0, killerNach: null } });   // dritter Spieler, sonst gewinnt der Zweite sofort
  return { s, T };
}
function lauf(s) { const t = s.timer.splice(0); t.forEach((x) => x.f()); }

test('killer: Ausscheiden durch die eigene Zahl, weitere Darts der Aufnahme zählen nicht für den Nächsten', opt, () => {
  const { s, T } = start();
  T.E.eigen = 1;
  const p = T.P(); p.killer = true; p.leben = 1;
  const idx = T.dranIdx;
  T.dart({ n: p.zahl, m: 1 });                        // eigene Zahl: letztes Leben weg
  assert.equal(p.raus, true, 'ausgeschieden');
  const darts = T.TW.length;
  T.dart({ n: 20, m: 1 });                            // zweiter Dart derselben Aufnahme (Kamera): darf nicht zählen
  assert.equal(T.TW.length, darts, 'kein weiterer Dart bis zum Aufnahmeende');
  assert.equal(T.sieger, null, 'das Spiel läuft weiter');
  lauf(s);                                            // Aufnahme endet nach der Pause
  assert.notEqual(T.dranIdx, idx, 'der Nächste ist dran');
  assert.equal(T.G.aufnahme.length, 0, 'die Aufnahme des Nächsten ist leer');
  assert.equal(T.TW.length, darts);
});
