// Profile: a figure appears only for games in which it means something, and badge names follow the language.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inlineSkripte, funktion, konstante, lies, REPO, WURZEL } from './hilfe.mjs';
import { SpracheDe } from './sprache-de.mjs';
import { enWoerterbuch } from './sprache-quelle.mjs';

const skripte = inlineSkripte(lies('profil.html')).map((s) => s.code);
const statistik = skripte.find((c) => c.includes('function kartenWerte'));
const alle = skripte.join('\n');
const hat = (name) => statistik.includes(`function ${name}(`);
const zeile = (name) => (statistik.includes(`const ${name}=`) ? konstante(statistik, name) : '');

function baue(modus) {
  const ctx = { Sprache: { ...SpracheDe, zahl: String }, SPIELE: { x01: 'X01', cricket: 'Cricket', t20: 'T20' }, komma: (x) => String(x) };
  vm.createContext(ctx);
  const code = `${statistik.slice(statistik.indexOf('const CHIPS='), statistik.indexOf('function modusName('))}
${['aufnahmenCountdown', 'ergSinnvoll', 'nurSinnvoll'].filter(hat).map((n) => funktion(statistik, n)).join('\n')}
${['kartenWerte', 'jeWerte'].map((n) => funktion(statistik, n)).join('\n')}
modus=${JSON.stringify(modus)};
({ karten: (s) => kartenWerte(s).map((k) => [k.titel, k.wert]), jeWerte,
  baender: typeof aufnahmenCountdown === 'function' ? aufnahmenCountdown : (s) => s.gesamt.aufnahmen,
  detail: typeof nurSinnvoll === 'function' ? nurSinnvoll : (s) => s })`;
  return vm.runInContext(code, ctx, { filename: 'seite-profil-statistik.js' });
}

const visits = (anzahl, hoechste, n) => ({ anzahl, hoechste, baender: { '90+': n, '130+': 0, '170+': 0 } });
// every game carries every figure, so only the rule of the page decides what is shown
const spiel = (aufnahmen) => ({ spiele: 2, siege: 1, aufnahmen, summen: { doppel_treffer: 1, doppel_darts: 4 },
  maxima: { hoechstes_finish: 40 }, werte: { doppelquote: 25 } });
const antwort = () => ({ gesamt: { spiele: 8, siege: 4, darts: 80, doppel: { treffer: 4, darts: 16 }, aufnahmen: visits(20, 180, 9) },
  je_spiel: { x01: spiel(visits(5, 140, 2)), '121': spiel(visits(3, 100, 1)), cricket: spiel(visits(6, 180, 3)), t20: spiel(visits(6, 180, 3)) } });
const titel = (modus) => baue(modus).karten(antwort()).map((k) => k[0]);

test('cricket and training games show no finish, double or visit figures', () => {
  for (const modus of ['cricket', 't20']) {
    const t = titel(modus);
    for (const nein of ['BESTES FINISH', 'DOPPEL', 'HÖCHSTE AUFNAHME']) assert.equal(t.includes(nein), false, `${modus}: ${nein}`);
    assert.equal(baue(modus).baender(antwort()), null, `${modus}: visit card hidden`);
  }
});

test('countdown games keep finish, double and visit classes', () => {
  for (const modus of ['x01:501', '121']) {
    const t = titel(modus);
    assert.ok(t.includes('BESTES FINISH') && t.includes('DOPPEL'), `${modus}: ${t}`);
  }
  assert.equal(baue('x01:501').baender(antwort()).hoechste, 140);
});

test('"all games": visit classes are the sum over the countdown games only', () => {
  const b = JSON.parse(JSON.stringify(baue('').baender(antwort())));
  assert.deepEqual(b, { anzahl: 8, hoechste: 140, baender: { '90+': 3, '130+': 0, '170+': 0 } });
});

test('table per game: finish and double rate only where they exist', () => {
  const { jeWerte } = baue('');
  const x01 = jeWerte('x01', spiel()), cricket = jeWerte('cricket', spiel()), bobs = jeWerte('bobs27', spiel());
  assert.deepEqual([x01[4], x01[5]], ['25 %', 'FINISH 40']);
  assert.deepEqual([cricket[4], cricket[5]], ['–', '–']);
  assert.deepEqual([bobs[4], bobs[5]], ['25 %', '–']);
});

test('game window: marks only for cricket, finish and visits only for countdown games', () => {
  const { detail } = baue('');
  const ergebnis = { darts: 30, marks: 21, score: 120, hoechstes_finish: 40, doppel_darts: 4, doppel_treffer: 1 };
  const zeige = (art, e = ergebnis) => detail({ spiel: art, aufnahmen: [1], spieler: [{ name: 'A', ergebnis: e }] });
  const x01 = zeige('x01'), cricket = zeige('cricket');
  assert.deepEqual(Object.keys(x01.spieler[0].ergebnis), ['darts', 'hoechstes_finish', 'doppel_darts', 'doppel_treffer']);
  assert.equal(x01.aufnahmen.length, 1);
  assert.deepEqual(Object.keys(cricket.spieler[0].ergebnis), ['darts', 'marks', 'score', 'doppel_treffer']);
  assert.equal(cricket.aufnahmen.length, 0);
  assert.equal('hoechstes_finish' in zeige('x01', { hoechstes_finish: 0 }).spieler[0].ergebnis, false, 'no finish thrown, no line');
});

test('a click on a recent game opens the window with the filtered answer', async () => {
  const el = {}, gezeigt = [];
  const $ = (id) => (el[id] ||= { textContent: '' });
  const answer = { spiel: 'cricket', aufnahmen: [1], spieler: [{ name: 'A', ergebnis: { marks: 3, hoechstes_finish: 40 } }] };
  const ctx = { $, Sprache: SpracheDe, document: { getElementById: $ }, offen() {}, ael: () => ({}),
    Konto: { spielDetail: async () => answer }, detailZeigen: (s) => gezeigt.push(s) };
  vm.createContext(ctx);
  const handler = statistik.slice(statistik.indexOf("document.getElementById('spiele').onclick"), statistik.indexOf('const ERG_LABEL='));
  vm.runInContext(`${['COUNTDOWN', 'DOPPEL_SPIELE'].map(zeile).join('\n')}
${['ergSinnvoll', 'nurSinnvoll'].filter(hat).map((n) => funktion(statistik, n)).join('\n')}
${handler}`, ctx, { filename: 'seite-profil-statistik.js' });
  await $('spiele').onclick({ target: { closest: () => ({ dataset: { id: 'a1' } }) } });
  assert.deepEqual(Object.keys(gezeigt[0].spieler[0].ergebnis), ['marks']);
});

// Names that read the same in both languages
const SAME_IN_ENGLISH = ['Shanghai', '9-Darter'];
const badges = [...readFileSync(join(REPO, 'api', 'abzeichen.py'), 'utf8').split('BADGES = (')[1].split('\n)')[0].matchAll(/\('(\w+)', '([^']+)'/g)]
  .map((m) => ({ id: m[1], name: m[2] }));

test('every badge name has an English entry or reads the same', () => {
  assert.equal(badges.length, 10);
  const en = enWoerterbuch(WURZEL);
  assert.deepEqual(badges.map((b) => b.name).filter((n) => !(n in en) && !SAME_IN_ENGLISH.includes(n)), []);
});

test('a badge row shows the translated name, not the German one from the API', () => {
  const en = enWoerterbuch(WURZEL);
  const element = () => ({ style: {}, kinder: [], append(...k) { this.kinder.push(...k); }, appendChild(k) { this.kinder.push(k); } });
  const ctx = { Sprache: { t: (s) => en[s] || s }, document: { createElement: element },
    ael: (tag, cls, text) => Object.assign(element(), { text }), abzErreicht: () => false, abzTexte: () => ['', ''], abzProzent: () => 0 };
  const abzZeile = vm.runInNewContext(`(${funktion(alle, 'abzZeile')})`, ctx);
  const name = (a) => abzZeile(a).kinder[0].kinder[0].text;
  assert.deepEqual(badges.map(name), badges.map((b) => en[b.name] || b.name));
  assert.equal(name({ id: 'legs', name: 'Legs gewonnen' }), 'Legs won');
  assert.equal(name({ id: 'brandnew', name: 'Neu' }), 'Neu', 'an unknown badge keeps the name of the API');
});
