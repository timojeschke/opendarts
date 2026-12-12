// Auf Deutsch ist der Schlüssel der Text. Ein Schlüssel mit Hilfsklammer „(Titel)“ o. Ä. erscheint daher unverändert auf der Seite.
// Hilfsklammern sind nur bei data-t erlaubt (dort bleibt der deutsche Inhalt des Elements stehen, der Schlüssel dient nur der Übersetzung).
// tests/sprache-de.mjs reicht dafür nicht: Es ist eine Identitäts-Attrappe, die jeden Schlüssel unverändert zurückgibt und so auch Hilfsschlüssel „besteht“.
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
    assert.ok(html.includes("Sprache.t('<span>Spiel</span> verlassen?')"), seite);
  }
});
