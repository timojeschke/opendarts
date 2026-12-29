// Shared set-up of the cricket win tests: the real page in the stub-DOM harness and players with a chosen state.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const ENDE = `\n;globalThis.__T={ dart, korrigieren, zurueck, get runde(){return runde}, get dranIdx(){return dranIdx}, get sieger(){return sieger}, get G(){return G}, get TW(){return TW} };`;
const FELDER = [15, 16, 17, 18, 19, 20, 25];

const SPIELSTAND_JS = lies('assets/spielstand.js');
// Loaded before the page script: the saving of the running game, so that a reload restores the game from it
export const mitSpeicherung = (fenster) => vm.runInContext(SPIELSTAND_JS, fenster, { filename: 'assets/spielstand.js' });
const laden = (speicher, vorher) => ladeSeite({ datei: 'cricket.html', pfad: '/cricket', ende: ENDE, speicher, elemente: { stat: element({ hidden: true }) }, vorher });
// The same page loaded again with the storage of an earlier one
export const neuGeladen = (alt) => laden(alt.ls, mitSpeicherung);

export function neuesSpiel(players, variante, vorher) {
  const namen = Array.from({ length: players }, (_, i) => `P${i + 1}`);
  const s = laden({ 'tjcricket.v1': JSON.stringify({ mit: namen.map((_, i) => i), profile: namen.map((name) => ({ name, siege: 0 })) }),
    'tjcricket.einst': JSON.stringify({ variante, limit: 0 }) }, vorher);
  assert.ok(s.klick('sLos'));
  return s;
}
// A player with every number closed except the ones in `offen`, and the given points
export function setze(spieler, { offen = [], punkte, marks = {} }) {
  spieler.marks = Object.fromEntries(FELDER.filter((n) => !offen.includes(n)).map((n) => [n, 3]));
  Object.assign(spieler.marks, marks);
  spieler.punkte = punkte;
}
export const weiter = (s, mal) => { for (let i = 0; i < mal; i++) s.klick('btnNext'); };
