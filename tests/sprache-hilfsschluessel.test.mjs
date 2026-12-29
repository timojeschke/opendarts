// In German the key is the text. A key with a helper bracket "(Titel)" or similar therefore appears unchanged on the page.
// Helper brackets are only allowed with data-t (there the German content of the element stays, the key only serves translation).
// tests/sprache-de.mjs is not enough for this: it is an identity dummy that returns every key unchanged and so also "passes" helper keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { quellTexte } from './sprache-quelle.mjs';

const HILFSKLAMMER = /\s\((?:[\wÄÖÜäöüß]+-)?(?:Titel|Überschrift|Kopfleiste|Hilfsschlüssel|Kontext)\)/;

test('Sprache.t: kein Schlüssel im Quelltext enthält eine Hilfsklammer (sie stünde auf Deutsch sichtbar auf der Seite)', () => {
  const { literale } = quellTexte();
  assert.ok(literale.size > 500, 'Literale gefunden');
  assert.deepEqual([...literale].filter((t) => HILFSKLAMMER.test(t)), []);
});

test('Verlassen-Dialog: alle Spielseiten übersetzen den ganzen Titel in einem Schlüssel', async () => {
  const { lies } = await import('./hilfe.mjs');
  for (const seite of ['100darts', 'atc', 'baseball', 'cricket', 'halveit', 'killer', 'shanghai']) {
    const html = lies(`${seite}.html`);
    assert.ok(html.includes("Sprache.t('<span>Spiel wirklich</span> verlassen?')"), seite);
  }
});
