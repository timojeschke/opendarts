// Spielseiten: Der eigene Spieler (Name aus dem Konto) ist nicht umbenennbar und lässt sich mit × aus dem Spiel nehmen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const SEITEN = ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01'];

for (const s of SEITEN) {
  test(`${s}: eigener Spieler ist schreibgeschützt und hat ein × zum Herausnehmen`, () => {
    const q = lies(s + '.html');
    assert.equal(q.split('Konto.istEigen(x.name)').length - 1, 1, 'fragt Konto.istEigen genau einmal je Profil ab');
    assert.match(q, /data-ichweg="\$\{i\}"/, 'Knopf mit data-ichweg');
    assert.match(q, /b\.dataset\.ichweg!=null\)\{[^}]*D\.mit=D\.mit\.filter[^}]*ichAus\.add\(i\)/, 'Klick nimmt den Spieler aus D.mit und merkt ihn in ichAus');
    assert.match(q, /\$\('sListe'\)\.oninput=e=>\{[^}]*e\.target\.readOnly\) return/, 'oninput ignoriert readonly-Felder');
    assert.match(q, /addEventListener\('focusout',e=>\{[^}]*e\.target\.readOnly\) return/, 'focusout ignoriert readonly-Felder');
    assert.match(q, /readonly aria-label="(?:Name aus dem Konto|\$\{Sprache\.t\('Name aus dem Konto'\)\})"/, 'Feld ist readonly');
    assert.match(q, /\.sp-name\.eigen\{cursor:default\}/, 'Stil: kein Eingabefeld-Aussehen');
    assert.match(q, /if\(ichAus\.has\(i\)\|\|!D\.mit\.includes\(i\)&&!eigen\) return ''/, 'herausgenommene und nicht mitspielende Profile werden übersprungen, Indizes bleiben; der eigene bleibt');
  });
}

test('61 und 121 bleiben byte-identisch', () => {
  assert.equal(lies('61.html'), lies('121.html'));
});

// Anforderung: Mitspieler über QR (Konto zugeordnet) sind wie der eigene Spieler nicht umbenennbar
for (const s of SEITEN) {
  test(`${s}: Spieler mit zugeordnetem Konto ist schreibgeschützt`, () => {
    const q = lies(s + '.html');
    assert.match(q, /fest=eigen\|\|typeof Konto!=='undefined'&&!!Konto\.kontoFuer&&!!Konto\.kontoFuer\(x\.name\)/);
    assert.match(q, /\$\{fest\?['`] readonly aria-label=/);
  });
}
