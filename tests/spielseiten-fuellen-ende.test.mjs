// Review, P2 (Versuchsende) und NIEDRIG (nochMoeglich nach dem Auffüllen):
// Random, Leiter 170, 121 und 61 beendeten den Versuch sofort, wenn das Auffüllen fehlender Darts die letzten Darts verbrauchte („Schon gezogen: kurz zeigen und weiter“).
// ergebnis() leert die Rückgängig-Liste: die aufgefüllten MISS waren nicht mehr korrigierbar. Jetzt kommt wie bei jedem anderen Versuchsende die Frage „Alle Darts geworfen“ mit OK;
// bis dahin nimmt ZURÜCK die aufgefüllten MISS zurück. Ist nach dem Auffüllen kein Check mehr möglich, kommt die Frage ebenfalls (vorher lief der Versuch weiter).
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM).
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
    T.bmZustand(zustand([], 'Takeout'));                          // Ziehen: ein Dart wird als MISS aufgefüllt, alle 3 Darts sind verbraucht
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
    T.bmZustand(zustand([S1])); T.bmZustand(zustand([S1, S1]));  // Rest 40, 2 von 4 Darts benutzt: ein Check ist noch möglich (2 Darts übrig)
    assert.ok(!T.spiel().offen);
    const g = T.G; g.rest = g.startRest = 170 - 0;               // 170 braucht drei Darts, nach dem Auffüllen (benutzt 3) bleibt nur einer
    T.bmZustand(zustand([], 'Takeout'));
    assert.ok(T.spiel().offen && T.spiel().offen.art === 'aus', 'Frage „rechnerisch nicht mehr möglich“ steht');
  });
}
