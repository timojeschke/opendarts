// Review, P1 (HOCH): Der Bot hing nach „Spiel verlassen“ -> Statistik -> WEITERSPIELEN.
// Während die Statistik offen war, zählte botZug() weiter (k++), dart() verwarf die Würfe. Danach stand der Bot still.
// Wie in x01/100darts/halveit wartet der Bot jetzt, solange bmBelegt() oder wurfSperre() gilt, und zählt dabei nicht.
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM), die Timer der Seite laufen von Hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = ['killer', 'atc', 'baseball', 'shanghai', 'cricket'];
const ENDE = `\n;globalThis.__T={ get G(){return G}, set G(v){G=v}, get runde(){return runde}, get dranIdx(){return dranIdx}, set dranIdx(v){dranIdx=v}, set AUSLOS(v){ if(typeof AUSLOS!=='undefined') AUSLOS=v },
  get botLaeuft(){return botLaeuft}, botZug, botStopp, get sieger(){return sieger}, get TW(){return typeof TW==='undefined'?null:TW}, get WUERFE(){return typeof WUERFE==='undefined'?null:WUERFE}, get BOTS(){return BOTS}, set BOTS(v){BOTS=v}, P };`;

function start(datei) {
  const elemente = { stat: element({ hidden: true }) };
  const s = ladeSeite({ datei, pfad: '/' + datei.replace('.html', ''), ende: ENDE, elemente });
  const T = s.T;
  T.BOTS = [{ id: 1, stufe: 50, name: 'BOT 50+' }];
  s.elemente.sLos.onclick();
  T.AUSLOS = null;
  T.botStopp();
  T.G = { aufnahme: [], ev: [] };
  T.dranIdx = T.runde.findIndex((p) => p.bot);
  assert.ok(T.dranIdx >= 0 && T.P().bot, 'Bot ist dran');
  s.timer.length = 0;
  return { s, T, stat: elemente.stat, darts: () => (T.TW || T.WUERFE).length };
}
// Führt anstehende Timer der Seite aus (nur die, die beim Aufruf schon standen)
function lauf(s, n = 1) { for (let i = 0; i < n; i++) { const t = s.timer.splice(0); t.forEach((x) => x.f()); } }

for (const seite of SEITEN) {
  test(`${seite}: Bot wartet bei offener Statistik, zählt nicht mit und wirft nach WEITERSPIELEN seine drei Darts`, opt, () => {
    const { s, T, stat, darts } = start(seite + '.html');
    T.botZug();
    lauf(s);                                    // erster Dart
    assert.equal(darts(), 1, 'erster Dart');
    stat.hidden = false;                        // Spiel verlassen: Statistik offen
    for (let i = 0; i < 8; i++) lauf(s);        // Timer laufen weiter, der Bot darf weder werfen noch zählen
    assert.equal(darts(), 1, 'bei offener Statistik kein Dart');
    assert.ok(T.P().bot, 'der Bot bleibt dran, die Aufnahme ist nicht verfallen');
    stat.hidden = true;                         // WEITERSPIELEN
    lauf(s); assert.equal(darts(), 2, 'zweiter Dart nach WEITERSPIELEN');
    lauf(s); assert.equal(darts(), 3, 'dritter Dart: der Bot hat seine Aufnahme nicht verkürzt');
    for (let i = 0; i < 4 && T.P().bot; i++) lauf(s);
    assert.ok(!T.P().bot, 'danach ist der Mensch dran');
  });
}
