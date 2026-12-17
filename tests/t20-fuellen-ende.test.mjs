// Review, P2 (Spielende) für Scoring-Training: Verbraucht das Auffüllen fehlender Darts die letzte Aufnahme, endete das Spiel sofort und UNDO war leer.
// Jetzt hält die Seite das Ende: Band mit KORRIGIEREN und OK; bis dahin nimmt ZURÜCK das Auffüllen zurück. OK, Enter, Ziehen oder ein weiterer Dart beenden das Spiel.
// Eine volle Aufnahme von drei erkannten Darts endet beim Ziehen wie bisher sofort (kein Auffüllen: dort stand der Wurf vorher auf dem Band).
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM).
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
  T.aufnahmeEnde(true);                                     // Ziehen mit 2 von 3 Darts: ein MISS wird aufgefüllt, das war die letzte Aufnahme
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
  T.aufnahmeEnde(true);                                     // OK-Knopf, Enter oder Ziehen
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
