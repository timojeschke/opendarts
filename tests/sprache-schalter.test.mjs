// Profile: language switch Deutsch | English. Click calls Sprache.setze with the code, the active button carries aria-pressed and .an.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, funktion, lies } from './hilfe.mjs';

const seite = lies('profil.html');
const skript = inlineSkripte(seite).find((s) => s.code.includes('function sprachWahlZeigen')).code;

function knopf(code) {
  const klassen = new Set(), attr = {};
  return { dataset: { sprache: code }, attr, klassen, closest(sel) { return sel === 'button[data-sprache]' ? this : null; },
    classList: { toggle: (k, an) => (an ? klassen.add(k) : klassen.delete(k)) }, setAttribute: (n, v) => { attr[n] = v; } };
}
function baue(aktuell) {
  const de = knopf('de'), en = knopf('en'), gesetzt = [];
  const gruppe = { onclick: null };
  const ctx = { document: { querySelectorAll: () => [de, en] }, Sprache: { aktuell, setze: (c) => gesetzt.push(c) } };
  vm.createContext(ctx);
  const code = `const $=()=>G;\n${funktion(skript, 'sprachWahlZeigen')}\n$('sprachWahl').onclick=e=>{ const b=e.target.closest('button[data-sprache]'); if(b) Sprache.setze(b.dataset.sprache) };\nsprachWahlZeigen();\n({G,sprachWahlZeigen})`;
  const ergebnis = vm.runInContext(code, Object.assign(ctx, { G: gruppe }));
  return { de, en, gesetzt, gruppe, ergebnis };
}

test('Schalter: Markup hat beide Knöpfe mit Code, Sprachlabels ohne Übersetzung', () => {
  assert.match(seite, /id="sprachWahl"[^>]*role="group"/);
  assert.match(seite, /lang="de" data-sprache="de"[^>]*data-t-aus>DEUTSCH</);
  assert.match(seite, /lang="en" data-sprache="en"[^>]*data-t-aus>ENGLISH</);
});

test('Schalter: aktiver Knopf trägt aria-pressed und .an (Deutsch)', () => {
  const { de, en } = baue('de');
  assert.equal(de.attr['aria-pressed'], 'true'); assert.ok(de.klassen.has('an'));
  assert.equal(en.attr['aria-pressed'], 'false'); assert.ok(!en.klassen.has('an'));
});

test('Schalter: aktiver Knopf bei Englisch', () => {
  const { de, en } = baue('en');
  assert.equal(en.attr['aria-pressed'], 'true'); assert.ok(en.klassen.has('an'));
  assert.equal(de.attr['aria-pressed'], 'false');
});

test('Schalter: Klick ruft Sprache.setze mit dem Code des Knopfs', () => {
  const { de, en, gesetzt, gruppe } = baue('de');
  gruppe.onclick({ target: en });
  gruppe.onclick({ target: de });
  gruppe.onclick({ target: { closest: () => null } });
  assert.deepEqual(gesetzt, ['en', 'de']);
});
