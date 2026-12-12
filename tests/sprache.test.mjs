// Vollständigkeit der Englisch-Version: jeder deutsche Markup-Text, jedes übersetzbare Attribut und jedes Sprache.t('…') braucht
// einen Eintrag in assets/sprache-en.js, oder es steht in tests/sprache-luecken.txt. Die Liste bleibt ehrlich:
// übersetzte oder aus dem Quelltext verschwundene Texte machen den Test rot. Rundtest: kein toter Schlüssel, Platzhalter gleich.
// Liste neu erzeugen: node tests/sprache-quelle.mjs --luecken. Laufzeitverhalten: tests/sprache-laufzeit.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { enWoerterbuch, luecken, quellTexte } from './sprache-quelle.mjs';

const en = enWoerterbuch();
const quelle = quellTexte();
const liste = luecken();
const zeigen = (a) => a.slice(0, 15).map((t) => `  ${JSON.stringify(t)}`).join('\n') + (a.length > 15 ? `\n  … und ${a.length - 15} weitere` : '');

test('jeder Quelltext hat einen EN-Eintrag oder steht in der Lückenliste', () => {
  const offen = [...quelle.alle].filter((t) => !(t in en) && !liste.includes(t));
  assert.deepEqual(offen, [], `Texte ohne Übersetzung und ohne Lückeneintrag (${offen.length}):\n${zeigen(offen)}`);
});
test('Lückenliste: sortiert, ohne Doppelte', () => {
  assert.deepEqual(liste, [...new Set(liste)].sort(), 'tests/sprache-luecken.txt ist nicht sortiert oder hat Doppelte');
});
test('Lückenliste: kein Eintrag ist inzwischen übersetzt', () => {
  const uebersetzt = liste.filter((t) => t in en);
  assert.deepEqual(uebersetzt, [], `Zeilen streichen, sie haben jetzt einen EN-Eintrag:\n${zeigen(uebersetzt)}`);
});
test('Lückenliste: kein Eintrag fehlt im Quelltext', () => {
  const tot = liste.filter((t) => !quelle.alle.has(t));
  assert.deepEqual(tot, [], `Zeilen streichen, der Text steht nicht mehr im Quelltext:\n${zeigen(tot)}`);
});

const platzhalter = (t) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
test('Rundtest: jeder EN-Schlüssel kommt im Quelltext vor', () => {
  const tot = Object.keys(en).filter((k) => !quelle.alle.has(k));
  assert.deepEqual(tot, [], `Schlüssel ohne Quelltext (tot oder falsch geschrieben):\n${zeigen(tot)}`);
});
test('Rundtest: Platzhalter in Schlüssel und Übersetzung sind gleich, Übersetzung nicht leer', () => {
  const falsch = Object.entries(en).filter(([de, e]) => typeof e !== 'string' || !e.trim() || platzhalter(de) !== platzhalter(e)).map(([de]) => de);
  assert.deepEqual(falsch, [], `Platzhalter verschieden oder Übersetzung leer:\n${zeigen(falsch)}`);
});
test('Extraktion: erkennt Markup, Attribute und Sprache.t-Aufrufe', async () => {
  const { htmlTexte, aufrufTexte } = await import('./sprache-quelle.mjs');
  const t = htmlTexte('<!-- Kommentar hier --><p>Neues &amp; <b>Spiel</b></p><script>var x="Skripttext";</script><a title="Zurück  ins Menü" data-t="Schlüssel x">ab</a><input placeholder="Name">');
  assert.deepEqual([...t].sort(), ['Neues &', 'Name', 'Spiel', 'Zurück ins Menü'].sort());
  assert.deepEqual([...aufrufTexte(`Sprache.t('{n} Würfe', {n}); Sprache.t("Es gilt"); Sprache.t(\`Roh\`); Sprache.t(text)`)].sort(), ['Es gilt', 'Roh', '{n} Würfe'].sort());
});
