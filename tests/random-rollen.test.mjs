// Random Checkout: Neue Zahl und Checkout-Weg erscheinen erst, wenn die Walze steht.
// Läuft das echte Seitenskript in der VM mit Attrappen-DOM; die Walze endet im Test über den Rückfall-Timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const ENDE = '\n;globalThis.__T={ get G(){return G}, set G(v){G=v}, get verdeckt(){return zielVerdeckt}, spiel, zeigen, zielBand, zielAufdecken, rundeStarten, dart, E, get runde(){return runde}, set runde(v){runde=v}, ergebnis, ZIEL_PLATZ, WALZE_MS };';

function start(reduziert = false) {
  const s = ladeSeite({ datei: 'random.html', pfad: '/random', ende: ENDE, elemente: { walzeBand: element({ parentNode: element() }) }, fenster: { matchMedia: () => ({ matches: reduziert, addEventListener() {} }) } });
  const T = s.T;
  s.fenster.document.getElementById('setup').classList.remove('an');   // Startfenster zu, sonst zählt kein Wurf
  T.runde = [{ name: 'Spieler', stufe: 0 }];
  T.E().modus = 'zusammen';
  T.rundeStarten(97);
  return { s, T, e: (id) => s.eigenschaften[id] || {} };
}
const alleTimer = (s) => s.timer.splice(0).forEach((t) => t.f());

test('Walze rollt: Restzahl, Ziel und Checkout-Weg bleiben bis zum Stehen verdeckt', () => {
  const { s, T, e } = start();
  T.zeigen(); T.zielBand(97);
  assert.equal(T.verdeckt, true);
  assert.equal(e('rest').textContent, T.ZIEL_PLATZ);
  assert.equal(e('ziel').textContent, T.ZIEL_PLATZ);
  assert.ok(!/97|T19|D20/.test(String(e('co').innerHTML)), 'Weg darf nicht sichtbar sein');
  assert.ok(!/\d/.test(String(e('co').innerHTML)), 'Weg zeigt keine Felder');
  T.zeigen();   // jede weitere Anzeige während des Rollens bleibt verdeckt
  assert.equal(e('rest').textContent, T.ZIEL_PLATZ);
});

test('Walze steht: Zahl und Weg erscheinen', () => {
  const { s, T, e } = start();
  T.zeigen(); T.zielBand(97); alleTimer(s);
  assert.equal(T.verdeckt, false);
  assert.equal(String(e('rest').textContent), '97');
  assert.equal(String(e('ziel').textContent), '97');
  assert.ok(/\d/.test(String(e('co').innerHTML)), 'Checkout-Weg sichtbar');
});

test('Wurf während des Rollens: Wertung läuft weiter, Anzeige bleibt verdeckt, danach stimmt der Rest', () => {
  const { s, T, e } = start();
  T.zeigen(); T.zielBand(97);
  const vorher = T.spiel().rest;
  T.dart({ n: 20, m: 1 });
  assert.equal(T.spiel().rest, vorher - 20, 'Spielstand rechnet unverändert');
  assert.equal(e('rest').textContent, T.ZIEL_PLATZ);
  alleTimer(s);
  assert.equal(String(e('rest').textContent), String(vorher - 20));
});

test('Reduzierte Bewegung: Zahl sofort, nichts verdeckt', () => {
  const { T, e } = start(true);
  T.zeigen(); T.zielBand(97);
  assert.equal(T.verdeckt, false);
  assert.equal(String(e('rest').textContent), '97');
});
