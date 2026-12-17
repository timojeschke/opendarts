// Meldung: Spiel 61, Ziel 61, 6 Darts, nach dem 1. Dart (Rest 51, 1/6) kam sofort „NICHT GECHECKT. RECHNERISCH NICHT MEHR MÖGLICH“.
// Die Ursache ließ sich nicht nachstellen. Diese Tests lassen den echten Seitencode (tests/seite-lauf.mjs, Attrappen-DOM) den gemeldeten Ablauf spielen
// und halten fest, dass 51 mit 5 Darts nie als unmöglich gilt, ein wirklich unmöglicher Rest aber weiter „aus“ ergibt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const S10 = wurf('S10', 10, 1);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });

function start(optionen = {}) {
  const seite = ladeSeite(optionen);
  seite.T.bmUebernehmen(zustand([]));
  seite.elemente.sLos.onclick();
  return seite;
}
const stand = (T) => { const s = T.spiel(); return { rest: s.rest, benutzt: s.benutzt, ziel: s.ziel, offen: s.offen ? s.offen.info || s.offen.art : null }; };

for (const [datei, pfad] of [['61.html', '/61'], ['121.html', '/61']]) {
  test(`${datei} als Spiel 61: ein Kamera-Wurf S10 bei Ziel 61 und 6 Darts: Rest 51, kein „aus“`, opt, () => {
    const { T } = start({ datei, pfad });
    assert.equal(T.dartsMax(), 6);
    T.bmZustand(zustand([S10]));
    assert.deepEqual(stand(T), { rest: 51, benutzt: 1, ziel: 61, offen: null });
    assert.equal(T.nochMoeglich(T.spiel()), true);
  });
}

test('Phantom-Takeout: zweiter Wurf unbekannt, Takeout mit Würfe 2, Ziehen: kein „aus“, Rest bleibt 51', opt, () => {
  const { T } = start();
  T.bmZustand(zustand([S10]));
  T.bmZustand(zustand([S10, { segment: { name: '??' } }]));
  T.bmZustand(zustand([S10, { segment: { name: '??' } }], 'Takeout'));
  assert.deepEqual(stand(T), { rest: 51, benutzt: 1, ziel: 61, offen: null });
  T.bmZustand(zustand([], 'Takeout'));
  // Fehlende Darts: Ziehen bei 1 von 3 Darts füllt ohne Frage mit MISS auf und beendet die Aufnahme
  assert.deepEqual(stand(T), { rest: 51, benutzt: 3, ziel: 61, offen: null });
});

test('Phantom-Takeout: zweiter Wurf gültig (Miss), Takeout, Ziehen: kein „aus“', opt, () => {
  const { T } = start();
  T.bmZustand(zustand([S10]));
  T.bmZustand(zustand([S10, wurf('M5', 5, 0)]));
  T.bmZustand(zustand([S10, wurf('M5', 5, 0)], 'Takeout'));
  T.bmZustand(zustand([], 'Takeout'));
  assert.deepEqual(stand(T), { rest: 51, benutzt: 3, ziel: 61, offen: null });
});

test('Nach Versuchswechsel (Versuch rechnerisch verloren, Ziel 60): erster Wurf S10 gibt Rest 50 ohne „aus“', opt, () => {
  const { T } = start();
  const S1 = wurf('S1', 1, 1);
  T.bmZustand(zustand([S1, S1, S1])); T.bmZustand(zustand([]));
  T.bmZustand(zustand([S1, S1]));   // 5. Dart bei Rest 57 wäre nicht mehr checkbar: echtes „aus“
  assert.equal(stand(T).offen, 'RECHNERISCH NICHT MEHR MÖGLICH');
  T.frageOk();
  assert.equal(T.spiel().ziel, 60);
  T.bmZustand(zustand([]));
  T.bmZustand(zustand([S10]));
  assert.deepEqual(stand(T), { rest: 50, benutzt: 1, ziel: 60, offen: null });
});

test('Konto-Einstellungen: gespeichertes darts=6 und dartsHoch=9 ändern nichts', opt, () => {
  const { T } = start({ speicher: { 'tjeinst.61': JSON.stringify({ darts: 6, dartsHoch: 9, fail: 'minus', plus: 10, minus: 1 }) } });
  assert.equal(T.dartsMax(), 6);
  T.bmZustand(zustand([S10]));
  assert.deepEqual(stand(T), { rest: 51, benutzt: 1, ziel: 61, offen: null });
});

test('Gegenprobe: Rest 51 mit nur noch 1 Dart ist rechnerisch unmöglich und bleibt „aus“', opt, () => {
  const { T } = start();
  const s = T.spiel(); s.rest = 51; s.startRest = 51; s.benutzt = 4;
  T.bmZustand(zustand([wurf('M20', 20, 0)]));
  assert.equal(T.spiel().offen.art, 'aus');
  assert.match(T.spiel().offen.info, /RECHNERISCH NICHT MEHR MÖGLICH/);
});

test('Gegenprobe: Rest 51 mit 2 Darts in der Hand ist möglich (11, D20)', opt, () => {
  const { T } = start();
  const s = T.spiel(); s.rest = 51; s.startRest = 51; s.benutzt = 3;
  T.bmZustand(zustand([wurf('M20', 20, 0)]));
  assert.equal(T.spiel().offen, undefined);
});

// Diagnose-Eintrag: jede RECHNERISCH-Meldung legt Zustand und Einstellungen in localStorage ab
test('Diagnose: die „aus“-Gegenprobe (Rest 51, 1 Dart) schreibt genau einen Eintrag mit allen Feldern', opt, () => {
  const { T, ls } = start();
  const s = T.spiel(); s.rest = 51; s.startRest = 51; s.benutzt = 4;
  T.bmZustand(zustand([wurf('M20', 20, 0)]));
  const l = JSON.parse(ls['tj61.v1.diag']);
  assert.equal(l.length, 1);
  const e = l[0];
  assert.deepEqual(Object.keys(e), ['zeit', 'aufrufer', 'ziel', 'rest', 'startRest', 'benutzt', 'dartsMax', 'darts', 'dartsHoch', 'aufnahme', 'kamWuerfe', 'wartenAufZiehen', 'bust']);
  assert.match(e.zeit, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual({ a: e.aufrufer, z: e.ziel, r: e.rest, sr: e.startRest, b: e.benutzt, max: e.dartsMax, d: e.darts, h: e.dartsHoch, bust: e.bust }, { a: 'dart', z: 61, r: 51, sr: 51, b: 5, max: 6, d: 6, h: 9, bust: false });
  assert.equal(e.aufnahme.length, 1);
});

test('Diagnose: ein normaler Wurf schreibt keinen Eintrag; Ringpuffer hält 20', opt, () => {
  const { T, ls } = start();
  T.bmZustand(zustand([S10]));
  assert.equal(ls['tj61.v1.diag'], undefined);
  for (let i = 0; i < 25; i++) { const s = T.spiel(); T.frageOk && s.offen && T.frageOk(); const g = T.spiel(); g.rest = 51; g.startRest = 51; g.benutzt = 4; g.aufnahme = []; T.bmZustand(zustand([])); T.bmZustand(zustand([wurf('M20', 20, 0)])); }
  assert.equal(JSON.parse(ls['tj61.v1.diag']).length, 20);
});

test('Diagnose: voller Speicher beendet das Spiel nicht', opt, () => {
  const { T, fenster } = start();
  fenster.localStorage.setItem = () => { throw new Error('QuotaExceeded'); };
  const s = T.spiel(); s.rest = 51; s.startRest = 51; s.benutzt = 4;
  T.bmZustand(zustand([wurf('M20', 20, 0)]));
  assert.equal(T.spiel().offen.art, 'aus');
});
