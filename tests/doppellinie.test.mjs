// Keine doppelte Trennlinie über der Fußleiste: Übersichtsseiten haben unten die Linie der Fußleiste,
// der letzte Listeneintrag darf keine eigene darüber ziehen. Die Browser-Messung (getBoundingClientRect) steht im Commit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies, htmlDateien } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const LISTEN = ['index', 'scoring', 'checkout', 'party'];

test('Übersichtsseiten: letzter Listeneintrag ohne Unterlinie, solange die Fußleiste sichtbar ist', opt, () => {
  const css = lies('assets/vollbild.css');
  assert.match(css, /@media \(min-height:701px\)\{\.app>main>\.liste>:last-child\{border-bottom:0\}\}/);
  assert.match(css, /@media \(max-height:700px\)\{[^@]*\.app>footer\{display:none\}/, 'Schwelle 700/701 passt zur Fußleisten-Regel');
});

test('Die vier Übersichtsseiten haben ein nav.liste direkt in main und eine Fußleiste mit Oberlinie', () => {
  for (const name of LISTEN) {
    const h = lies(`${name}.html`);
    assert.match(h, /<nav class="liste"/, name);
    assert.match(h, /footer\{[^}]*border-top:1px solid/, name);
  }
  assert.ok(htmlDateien().length >= LISTEN.length);
});
