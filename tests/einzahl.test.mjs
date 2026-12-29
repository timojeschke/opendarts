// A count of exactly 1 takes the singular noun in every language of the app: "1 AUFNAHME", "1 VISIT" (assets/sprache.js: t() and einzahl()).
import test from 'node:test';
import assert from 'node:assert/strict';
import { seite } from './sprache-attrappe.mjs';

const lade = (opt) => { const s = seite(opt); s.laden('sprache.js'); return s.sprache(); };
const DE = { sprachen: ['de-DE'] };
const EN = { sprachen: ['en-US'] };

test('German: a count of 1 uses the singular, other counts keep the plural', () => {
  const sprache = lade(DE);
  const faelle = [
    ['{n} AUFNAHMEN', 1, '1 AUFNAHME'], ['{n} AUFNAHMEN', 2, '2 AUFNAHMEN'], ['{n} AUFNAHMEN', 0, '0 AUFNAHMEN'],
    ['{n} DARTS', 1, '1 DART'], ['{n} PUNKTE', 1, '1 PUNKT'], ['{n} Punkte', 1, '1 Punkt'], ['JE {n} LEGS', 1, 'JE 1 LEG'],
    ['{n} WÜRFE', 1, '1 WURF'], ['{n} TREFFER', 1, '1 TREFFER'],
  ];
  for (const [text, n, soll] of faelle) assert.equal(sprache.t(text, { n }), soll, text + ' mit ' + n);
});

test('a 1 inside a longer number or a decimal is not a count of one', () => {
  const sprache = lade(DE);
  for (const n of [11, 21, 101, '1,5', '0.1']) assert.equal(sprache.t('{n} AUFNAHMEN', { n }), n + ' AUFNAHMEN');
  assert.equal(sprache.t('{a} VON {b} DARTS', { a: 1, b: 5 }), '1 VON 5 DARTS');
  assert.equal(sprache.t('{a} VON {b} DARTS', { a: 1, b: 1 }), '1 VON 1 DART');
  assert.equal(sprache.t('{n} DARTSCHEIBE', { n: 1 }), '1 DARTSCHEIBE');
});

test('English: the translated text takes the English singular', () => {
  const sprache = lade(EN);
  sprache.woerterbuch({ '{n} AUFNAHMEN': '{n} VISITS', '{n} LEBEN': '{n} LIVES', 'JE {legs} LEGS': 'EACH {legs} LEGS' });
  assert.equal(sprache.t('{n} AUFNAHMEN', { n: 1 }), '1 VISIT');
  assert.equal(sprache.t('{n} AUFNAHMEN', { n: 3 }), '3 VISITS');
  assert.equal(sprache.t('{n} LEBEN', { n: 1 }), '1 LIFE');
  assert.equal(sprache.t('JE {legs} LEGS', { legs: 1 }), 'EACH 1 LEG');
});

test('einzahl() fixes text that is built outside t()', () => {
  assert.equal(lade(DE).einzahl('FIRST TO 1 LEGS'), 'FIRST TO 1 LEG');
  assert.equal(lade(DE).einzahl('IN 1 DARTS  ·  CHECKOUT 40'), 'IN 1 DART  ·  CHECKOUT 40');
  assert.equal(lade(EN).einzahl('1 DARTS'), '1 DART');
});

test('INNINGS takes the singular after a count of one, in both languages', () => {
  assert.equal(lade(DE).t('{n} INNINGS', { n: 1 }), '1 INNING');
  assert.equal(lade(DE).t('{n} INNINGS', { n: 9 }), '9 INNINGS');
  assert.equal(lade(EN).t('{n} INNINGS', { n: 1 }), '1 INNING');
  assert.equal(lade(DE).einzahl('1 INNINGS (EXTRA)'), '1 INNING (EXTRA)');
});

test('a percent sign stays on the line of its number (no break between "100" and "%")', () => {
  const nbsp = '\u00a0';
  assert.equal(lade(DE).t('{q} %  ·  {hits} TREFFER', { q: 100, hits: 3 }), '100' + nbsp + '%  ·  3 TREFFER');
  assert.equal(lade(DE).t('{hits} VON {n} DOPPELN  ·  {darts} DARTS  ·  {q} %', { hits: 5, n: 5, darts: 9, q: 56 }), '5 VON 5 DOPPELN  ·  9 DARTS  ·  56' + nbsp + '%');
  assert.equal(lade(EN).t('{q} %', { q: 7 }), '7' + nbsp + '%');
  assert.equal(lade(DE).einzahl('IN 100 % DER FÄLLE'), 'IN 100' + nbsp + '% DER FÄLLE');
  assert.equal(lade(DE).t('NUR EIN %-ZEICHEN', { x: 1 }), 'NUR EIN %-ZEICHEN');
});

test('an inserted text (a name) is never changed: no singular, no no-break space', () => {
  const nbsp = '\u00a0';
  const de = lade(DE), en = lade(EN);
  assert.equal(de.t('{name} WIRFT', { name: 'SPIELER 1' }), 'SPIELER 1 WIRFT');
  assert.equal(de.t('{name} HAT {n} DARTS', { name: 'SPIELER 1 DARTS', n: 1 }), 'SPIELER 1 DARTS HAT 1 DART');
  assert.equal(de.t('{liste} UND {letzter}', { liste: 'Team 1 Legs', letzter: 'Team 2 Legs' }), 'Team 1 Legs UND Team 2 Legs');
  assert.equal(de.t('{namen} HABEN {wert}', { namen: 'Team 1 Legs', wert: 'X' }), 'Team 1 Legs HABEN X');
  assert.equal(de.t('{name} FÄNGT AN', { name: '100 %' }), '100 % FÄNGT AN');
  assert.equal(de.t('{name}: {q} %', { name: '100 %', q: 100 }), '100 %: 100' + nbsp + '%');
  assert.equal(en.t('{name} THROWS', { name: 'Player 1' }), 'Player 1 THROWS');
  assert.equal(en.t('{name} THROWS', { name: 'PLAYER 1 THROWS' }), 'PLAYER 1 THROWS THROWS');
  assert.equal(en.t('{name} HAS {n} LEGS', { name: 'Team 1 Legs', n: 1 }), 'Team 1 Legs HAS 1 LEG');
  assert.equal(en.t('{name} HAS {n} LEGS', { name: 'Team 1 Legs', n: '1' }), 'Team 1 Legs HAS 1 LEG');
});

test('a signed number takes part in the singular rule: "+1", "−1" (minus sign U+2212) and "-1"', () => {
  const de = lade(DE), en = lade(EN);
  en.woerterbuch({ '{pkt} PUNKTE': '{pkt} POINTS' });
  for (const [pkt, soll] of [['+1', '+1 PUNKT'], ['\u22121', '\u22121 PUNKT'], ['-1', '-1 PUNKT'], ['+11', '+11 PUNKTE'], ['\u221211', '\u221211 PUNKTE'], ['+2', '+2 PUNKTE'], [-1, '-1 PUNKT']]) {
    assert.equal(de.t('{pkt} PUNKTE', { pkt }), soll, 'de ' + pkt);
  }
  assert.equal(en.t('{pkt} PUNKTE', { pkt: '+1' }), '+1 POINT');
  assert.equal(en.t('{pkt} PUNKTE', { pkt: '\u22121' }), '\u22121 POINT');
  assert.equal(en.t('{pkt} PUNKTE', { pkt: '-1' }), '-1 POINT');
  assert.equal(en.t('{pkt} PUNKTE', { pkt: '+11' }), '+11 POINTS');
});

test('a name that is only "1" stays a name: the plural word after it is not changed', () => {
  const de = lade(DE), en = lade(EN);
  en.woerterbuch({ '{name} WÜRFE': '{name} THROWS', '{wer} HAT {n} DARTS': '{wer} HAS {n} DARTS' });
  assert.equal(en.t('{name} WÜRFE', { name: '1' }), '1 THROWS');
  assert.equal(de.t('{name} DARTS', { name: '1' }), '1 DARTS');
  assert.equal(de.t('{namen} DARTS', { namen: '1' }), '1 DARTS');
  assert.equal(de.t('{d} DARTS', { d: '1' }), '1 DARTS');
  assert.equal(en.t('{wer} HAT {n} DARTS', { wer: '1', n: '1' }), '1 HAS 1 DART');
  assert.equal(de.t('{n} DARTS', { n: '1' }), '1 DART');
  assert.equal(de.t('{n} DARTS', { n: 1 }), '1 DART');
});
