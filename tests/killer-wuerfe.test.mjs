// Killer meldet Einzelwürfe ans Konto: die Seite führt alle Würfe mit Koordinaten
// und Spielername in TW; genau diese Liste geht an Konto.melde, damit Heatmap und Wurfstatistik Killer kennen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const html = lies('killer.html');

test('Killer: Konto.melde bekommt die Wurfliste TW statt einer leeren Liste', () => {
  const melde = html.match(/Konto\.melde\(\{ spiel:'killer',[^\n]*/)[0];
  assert.match(melde, /wuerfe:TW,/);
  assert.doesNotMatch(melde, /wuerfe:\[\]/);
});

test('Killer: TW folgt jedem Dart, jeder Korrektur und jedem Zurück', () => {
  assert.match(html, /G\.aufnahme\.push\(f\); f\.wer=p\.name; TW\.push\(f\);/, 'Dart landet nicht in TW');
  assert.match(html, /TW\[TW\.length-G\.aufnahme\.length\+i\]=f; G\.aufnahme\[i\]=f;/, 'Korrektur ersetzt den Wurf in TW nicht');
  assert.match(html, /G\.aufnahme\.pop\(\); TW\.pop\(\);/, 'Zurück nimmt den Wurf nicht aus TW');
});

test('Killer: jeder Wurf trägt Koordinaten, bevor er in TW landet', () => {
  const dart = html.match(/function dart\(f,vonBot\)[\s\S]*?TW\.push\(f\)/)[0];
  assert.match(dart, /if\(f\.x==null\)\{ const\[x,y\]=mmAusFeld\(f\); f\.x=x; f\.y=y \}/);
});
