// End of attempt, and nochMoeglich after filling up:
// Random, Leiter 170, 121 and 61 ended the attempt immediately when filling up missing darts used up the last darts ("Schon gezogen: kurz zeigen und weiter").
// ergebnis() clears the undo list: the filled-up MISS could no longer be corrected. Now, as with any other end of attempt, the question "Alle Darts geworfen" with OK appears;
// until then BACK takes back the filled-up MISS. If no check is possible after filling up, the question also appears (before, the attempt continued).
// The real page code is tested (tests/seite-lauf.mjs, dummy DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = ['random', 'leiter170', '121', '61'];
const ENDE = `\n;globalThis.__T={ get G(){return G}, get EINST(){return EINST}, bmZustand, bmUebernehmen, frageOk, zurueck, spiel, sitzung, get gesperrt(){return gesperrt}, set boardDa(v){boardDa=v}, get kamWuerfe(){return kamWuerfe} };`;
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const S1 = wurf('S1', 1, 1);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });

function start(seite, darts) {
  const speicher = seite === 'random' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {};
  const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: ENDE, elemente: { stat: element({ hidden: true }) }, speicher });
  const T = s.T;
  T.EINST.darts = darts; T.EINST.dartsHoch = darts;
  T.boardDa = true; T.bmUebernehmen(zustand([])); s.elemente.sLos.onclick();
  const g = T.G; g.ziel = g.rest = g.startRest = 42;
  return { s, T };
}

for (const seite of SEITEN) {
  test(`${seite}: Auffüllen verbraucht die letzten Darts: Frage „Alle Darts geworfen“ statt sofortigem Ende, ZURÜCK nimmt die MISS zurück`, opt, () => {
    const { T } = start(seite, 3);
    T.bmZustand(zustand([S1])); T.bmZustand(zustand([S1, S1]));   // Rest 40, zwei Darts benutzt
    const versuche = T.sitzung().versuche, benutzt = T.G.benutzt;
    T.bmZustand(zustand([], 'Takeout'));                          // Pulling: one dart is filled up as MISS, all 3 darts are used
    assert.equal(T.sitzung().versuche, versuche, 'der Versuch ist noch nicht gewertet');
    assert.ok(T.spiel().offen && T.spiel().offen.art === 'aus', 'Frage „Alle Darts geworfen“ steht');
    assert.equal(T.gesperrt, true);
    T.zurueck();
    assert.ok(!T.spiel().offen, 'Frage ist weg');
    assert.equal(T.gesperrt, false, 'nicht mehr gesperrt');
    assert.equal(T.G.aufnahme.length, 2, 'die zwei erkannten Darts bleiben');
    assert.equal(T.G.benutzt, benutzt, 'der aufgefüllte Dart zählt nicht mehr');
    assert.equal(T.sitzung().versuche, versuche);
  });

  test(`${seite}: Auffüllen verbraucht die letzten Darts, OK beendet den Versuch (Gegenprobe)`, opt, () => {
    const { T } = start(seite, 3);
    T.bmZustand(zustand([S1])); T.bmZustand(zustand([S1, S1]));
    const versuche = T.sitzung().versuche;
    T.bmZustand(zustand([], 'Takeout'));
    T.frageOk();
    assert.equal(T.sitzung().versuche, versuche + 1, 'nach OK ist der Versuch gewertet');
  });

  test(`${seite}: nach dem Auffüllen ist kein Check mehr möglich: Frage statt weiterspielen`, opt, () => {
    const { T } = start(seite, 4);
    T.bmZustand(zustand([S1])); T.bmZustand(zustand([S1, S1]));  // 40 left, 2 of 4 darts used: a check is still possible (2 darts left)
    assert.ok(!T.spiel().offen);
    const g = T.G; g.rest = g.startRest = 170 - 0;               // 170 needs three darts, after filling up (used 3) only one remains
    T.bmZustand(zustand([], 'Takeout'));
    assert.ok(T.spiel().offen && T.spiel().offen.art === 'aus', 'Frage „rechnerisch nicht mehr möglich“ steht');
  });
}
