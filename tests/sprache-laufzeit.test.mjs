// Laufzeit von assets/sprache.js: Erkennung, t(), Zahl/Datum, Walker, MutationObserver, Notausstieg (DOM-Attrappe, tests/sprache-attrappe.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { seite } from './sprache-attrappe.mjs';

const lade = (opt) => { const s = seite(opt); s.laden('sprache.js'); return s; };

test('Erkennung: gespeicherte Wahl hat Vorrang vor dem Browser', () => {
  assert.equal(lade({ gespeichert: 'en', sprachen: ['de-DE'] }).sprache().aktuell, 'en');
  assert.equal(lade({ gespeichert: 'de', sprachen: ['en-US'] }).sprache().aktuell, 'de');
});
test('Erkennung: ungültiger gespeicherter Wert wird ignoriert', () => {
  assert.equal(lade({ gespeichert: 'fr', sprachen: ['de-DE'] }).sprache().aktuell, 'de');
  assert.equal(lade({ gespeichert: 'EN', sprachen: ['de-DE'] }).sprache().aktuell, 'de');
});
test('Erkennung: Browsersprache de-AT → de, en-US → en, fr → en', () => {
  assert.equal(lade({ sprachen: ['de-AT'] }).sprache().aktuell, 'de');
  assert.equal(lade({ sprachen: ['en-US'] }).sprache().aktuell, 'en');
  assert.equal(lade({ sprachen: ['fr-FR', 'de'] }).sprache().aktuell, 'en');
});
test('Erkennung: ohne navigator.languages zählt navigator.language', () => {
  const s = seite({ sprachen: ['en-US'] });
  s.ctx.navigator = { language: 'de-CH' };
  s.laden('sprache.js');
  assert.equal(s.sprache().aktuell, 'de');
});
test('Erkennung: localStorage wirft (Privatmodus) → nur Erkennung, setze() bricht nicht ab', () => {
  const s = lade({ speicherWirft: true, sprachen: ['de-DE'] });
  assert.equal(s.sprache().aktuell, 'de');
  s.sprache().setze('en');
  assert.equal(s.reload.n, 1);
});
test('setze(): speichert gültigen Code und lädt neu, ungültiger Code tut nichts', () => {
  const s = lade({ sprachen: ['de-DE'] });
  s.sprache().setze('xx');
  assert.equal(s.reload.n, 0);
  s.sprache().setze('en');
  assert.equal(s.ls['tjdarts.sprache'], 'en');
  assert.equal(s.reload.n, 1);
});
test('setzt document.documentElement.lang', () => {
  assert.equal(lade({ sprachen: ['de-DE'] }).html.lang, 'de');
  assert.equal(lade({ sprachen: ['en-GB'] }).html.lang, 'en');
});

test('t(): Platzhalter, Wörterbuch bei en, Originaltext bei fehlendem Eintrag', () => {
  const s = lade({ sprachen: ['en-US'] });
  s.sprache().woerterbuch({ '{n} Würfe übrig': '{n} throws left', 'Rest': 'Remaining' });
  s.sprache().woerterbuch({ 'Gast': 'Guest' });   // mehrfach aufrufbar, wird zusammengeführt
  assert.equal(s.sprache().t('{n} Würfe übrig', { n: 3 }), '3 throws left');
  assert.equal(s.sprache().t('Rest'), 'Remaining');
  assert.equal(s.sprache().t('Gast'), 'Guest');
  assert.equal(s.sprache().t('Unbekannt {x}', { x: 'A' }), 'Unbekannt A');
  assert.equal(s.sprache().t('Unbekannt {y}', { x: 'A' }), 'Unbekannt {y}', 'fehlender Wert lässt den Platzhalter stehen');
});
test('t(): bei Deutsch immer der Originaltext (Platzhalter werden trotzdem gefüllt)', () => {
  const s = lade({ sprachen: ['de-DE'] });
  s.sprache().woerterbuch({ '{n} Würfe übrig': '{n} throws left' });
  assert.equal(s.sprache().t('{n} Würfe übrig', { n: 3 }), '3 Würfe übrig');
});
test('zahl() und datum() folgen de-DE bzw. en-GB', () => {
  const de = lade({ sprachen: ['de-DE'] }).sprache(), en = lade({ sprachen: ['en-US'] }).sprache();
  assert.equal(de.zahl(1234.5), '1.234,5');
  assert.equal(en.zahl(1234.5), '1,234.5');
  const d = new Date(Date.UTC(2026, 11, 9, 12));
  const opt = { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' };
  assert.equal(de.datum(d, opt), '09.12.2026');
  assert.equal(en.datum(d, opt), '09/12/2026');
  assert.equal(en.zahl(47.5, { minimumFractionDigits: 2 }), '47.50');
});

function englisch(s, eintraege) {
  s.sprache().woerterbuch(eintraege);
  s.domGeladen();
  return s;
}

test('Walker: übersetzt Text (Rand-Leerraum bleibt, innerer Leerraum normalisiert) und title/aria-label/placeholder/alt', () => {
  const s = lade();
  s.html_('<p>  Neues \n Spiel </p><button title="Zurück" aria-label="Schließen">x</button><input placeholder="Name" value="Anmelden"><img alt="Gast">');
  englisch(s, { 'Neues Spiel': 'New game', 'Zurück': 'Back', 'Schließen': 'Close', 'Name': 'Name!', 'Gast': 'Guest', 'Anmelden': 'Log in' });
  const [p, knopf, eingabe, bild] = s.body.childNodes;
  assert.equal(p.textContent, '  New game ');
  assert.equal(knopf.getAttribute('title'), 'Back');
  assert.equal(knopf.getAttribute('aria-label'), 'Close');
  assert.equal(eingabe.getAttribute('placeholder'), 'Name!');
  assert.equal(eingabe.getAttribute('value'), 'Anmelden', 'Eingabewerte bleiben unberührt');
  assert.equal(bild.getAttribute('alt'), 'Guest');
});
test('Walker: lässt script, style, textarea, contenteditable und data-t-aus in Ruhe', () => {
  const s = lade();
  s.html_('<script>Anmelden</script><style>Anmelden</style><textarea>Anmelden</textarea><div contenteditable="true">Anmelden</div><div data-t-aus="">Anmelden<b>Anmelden</b></div><div title="Anmelden">Anmelden</div>');
  englisch(s, { 'Anmelden': 'Log in' });
  const [skript, stil, feld, edit, aus, normal] = s.body.childNodes;
  for (const el of [skript, stil, feld, edit]) assert.equal(el.textContent, 'Anmelden', el.tagName);
  assert.equal(aus.textContent, 'AnmeldenAnmelden', 'data-t-aus gilt samt Kindern');
  assert.equal(normal.textContent, 'Log in');
  assert.equal(normal.getAttribute('title'), 'Log in');
});
test('Walker: data-t ist der explizite Schlüssel für Homonyme', () => {
  const s = lade();
  s.html_('<span data-t="Rest (Substantiv)">Rest</span><span>Rest</span>');
  englisch(s, { 'Rest (Substantiv)': 'Remaining', 'Rest': 'Others' });
  assert.deepEqual(s.body.childNodes.map((e) => e.textContent), ['Remaining', 'Others']);
});
test('Observer: nachträglich eingefügtes innerHTML wird genau einmal übersetzt', async () => {
  const s = englisch(lade(), { 'Anmelden': 'Log in', 'Log in': 'FALSCH zweimal', 'Titel': 'Title' });
  s.html_('<p title="Titel">Anmelden</p>');
  await s.mikro();
  const p = s.body.childNodes[0];
  assert.equal(p.textContent, 'Log in');
  assert.equal(p.getAttribute('title'), 'Title');
  await s.mikro();
  assert.equal(p.textContent, 'Log in', 'keine zweite Übersetzung der Ausgabe');
});
test('Observer: geänderter Text und geändertes Attribut werden übersetzt, Endlosschleife bleibt aus', async () => {
  const s = englisch(lade(), { 'Anmelden': 'Log in', 'Titel': 'Title' });
  s.html_('<p>x</p>');
  await s.mikro();
  const p = s.body.childNodes[0];
  p.childNodes[0].nodeValue = 'Anmelden';
  p.setAttribute('title', 'Titel');
  await s.mikro();
  assert.equal(p.textContent, 'Log in');
  assert.equal(p.getAttribute('title'), 'Title');
  assert.deepEqual(s.body.childNodes, [p]);
});
test('Deutsch: Walker und Observer laufen nicht, die Seite bleibt sichtbar', () => {
  const s = lade({ sprachen: ['de-DE'] });
  s.html_('<p>Anmelden</p>');
  s.sprache().woerterbuch({ 'Anmelden': 'Log in' });
  s.domGeladen();
  assert.equal(s.body.textContent, 'Anmelden');
  assert.equal(s.html.hidden, false);
  assert.equal(s.timer.length, 0);
});

test('hidden: bei en sofort verborgen, nach DOMContentLoaded sichtbar', () => {
  const s = lade();
  assert.equal(s.html.hidden, true);
  s.domGeladen();
  assert.equal(s.html.hidden, false);
});
test('hidden: Notausstieg nach 800 ms ohne DOMContentLoaded', () => {
  const s = lade();
  const notausstieg = s.timer.find((t) => t.ms === 800);
  assert.ok(notausstieg, 'Timer mit 800 ms fehlt');
  assert.equal(s.html.hidden, true);
  notausstieg.f();
  assert.equal(s.html.hidden, false);
});
test('hidden: spät geladen (Dokument fertig) wird sofort übersetzt und freigegeben', () => {
  const s = seite({ readyState: 'complete' });
  s.html_('<p>Anmelden</p>');
  s.laden('sprache.js');
  assert.equal(s.html.hidden, false);
});
