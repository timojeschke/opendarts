// Game end in scoring training: If filling up missing darts used up the last turn, the game ended immediately and UNDO was empty.
// Now the page holds the end: band with CORRECT and OK; until then BACK takes back the fill-up. OK, Enter, pulling or another dart end the game.
// A full turn of three detected darts ends immediately when pulling as before (no fill-up: there the throw was on the band before).
// The real page code is tested (tests/seite-lauf.mjs, dummy DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const ENDE = `\n;globalThis.__T={ get EINST(){return EINST}, get spielVorbei(){return spielVorbei}, get G(){return G}, get runde(){return runde}, dart, zurueck, aufnahmeEnde, P, sitzung, pStat };`;

function start() {
  const s = ladeSeite({ datei: 't20.html', pfad: '/t20', ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  const T = s.T;
  T.EINST.aufn = 1; T.EINST.modus = 'zusammen';
  s.elemente.sLos.onclick();
  return { s, T };
}

test('t20: Auffüllen in der letzten Aufnahme beendet das Spiel erst nach OK, ZURÜCK nimmt das Auffüllen zurück', opt, () => {
  const { T } = start();
  T.dart({ n: 20, m: 1 }); T.dart({ n: 5, m: 1 });
  const wuerfe = T.sitzung().wuerfe.length;
  T.aufnahmeEnde(true);                                     // Pulling with 2 of 3 darts: one MISS is filled up, that was the last turn
  assert.equal(T.spielVorbei, false, 'Spiel läuft noch, bis OK kommt');
  assert.equal(T.sitzung().wuerfe.length, wuerfe + 1, 'der MISS ist gebucht');
  T.zurueck();
  assert.equal(T.sitzung().wuerfe.length, wuerfe, 'ZURÜCK nimmt den MISS zurück');
  assert.equal(T.G.aufnahme.length, 2, 'die zwei erkannten Darts bleiben');
  assert.equal(T.spielVorbei, false);
});

test('t20: OK nach dem Auffüllen beendet das Spiel (Gegenprobe)', opt, () => {
  const { T } = start();
  T.dart({ n: 20, m: 1 });
  T.aufnahmeEnde(true);
  assert.equal(T.spielVorbei, false);
  T.aufnahmeEnde(true);                                     // OK button, Enter or pulling
  assert.equal(T.spielVorbei, true);
});

test('t20: ein weiterer Dart bestätigt das Ende und wird nicht gebucht', opt, () => {
  const { T } = start();
  T.dart({ n: 20, m: 1 });
  T.aufnahmeEnde(true);
  const n = T.sitzung().wuerfe.length;
  T.dart({ n: 20, m: 1 });
  assert.equal(T.spielVorbei, true);
  assert.equal(T.sitzung().wuerfe.length, n);
});

test('t20: drei erkannte Darts, dann OK: das Spiel endet wie bisher sofort (kein Auffüllen)', opt, () => {
  const { T } = start();
  T.dart({ n: 20, m: 1 }); T.dart({ n: 5, m: 1 }); T.dart({ n: 1, m: 1 });
  T.aufnahmeEnde(true);
  assert.equal(T.spielVorbei, true);
});
