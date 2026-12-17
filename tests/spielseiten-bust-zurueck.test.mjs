// Review, P3: Nach falschem Bust, OK und ZURÜCK blieb wartenAufZiehen gesetzt.
// frageOk setzt wartenAufZiehen, wenn noch Pfeile stecken; ZURÜCK stellt die Aufnahme davor wieder her, ließ das Flag aber stehen.
// Folge: Die Kamera ignorierte die korrigierten Würfe, bis jemand zog. zurueck() setzt es jetzt zurück.
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM) auf den vier Seiten mit Bust-Frage und Kamera.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = ['random', 'leiter170', '121', '61'];
const ENDE = `\n;globalThis.__T={ get G(){return G}, bmZustand, bmUebernehmen, frageOk, zurueck, get wartenAufZiehen(){return wartenAufZiehen}, set wartenAufZiehen(v){wartenAufZiehen=v}, get kamWuerfe(){return kamWuerfe}, set boardDa(v){boardDa=v}, spiel };`;
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const T20 = wurf('T20', 20, 3);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });

for (const seite of SEITEN) {
  test(`${seite}: Bust, OK, ZURÜCK: die Seite wartet danach nicht mehr aufs Ziehen`, opt, () => {
    const speicher = seite === 'random' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {};
    const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: ENDE, elemente: { stat: element({ hidden: true }) }, speicher });
    const T = s.T;
    T.boardDa = true; T.bmUebernehmen(zustand([])); s.elemente.sLos.onclick();
    T.bmZustand(zustand([T20])); T.bmZustand(zustand([T20, T20])); T.bmZustand(zustand([T20, T20, T20]));
    assert.ok(T.spiel().offen && T.spiel().offen.art === 'bust', 'Bust-Frage steht');
    assert.equal(T.kamWuerfe, 3, 'Pfeile stecken');
    T.frageOk();
    assert.equal(T.wartenAufZiehen, true, 'nach OK wartet die Seite aufs Ziehen');
    T.zurueck();
    assert.equal(T.wartenAufZiehen, false, 'nach ZURÜCK nicht mehr');
  });
}
