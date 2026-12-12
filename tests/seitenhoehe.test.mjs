// Gast, Verwaltung, Scoring und Party füllen ab Tablet (834 px) die Höhe, Variante A „Strecken“.
// Auf dem Handy bleibt die Ansicht unverändert: Alle Höhen-Regeln stehen im Block #hoehe-A und dort nur in Media-Queries ab 834 px.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const SEITEN = ['gast', 'verwaltung', 'scoring', 'party'];
const TABLET = 834;

function block(seite) {
  const m = lies(`${seite}.html`).match(/<style id="hoehe-A">([\s\S]*?)<\/style>/);
  assert.ok(m, `${seite}.html: Block #hoehe-A fehlt`);
  return m[1].replace(/\/\*[\s\S]*?\*\//g, '');
}

// Zerlegt den Block in oberste Ebene: { kopf, inhalt } je @media-Regel; Regeln außerhalb zählen als kopf ''.
function oberste(css) {
  const teile = [];
  let i = 0;
  while (i < css.length) {
    const auf = css.indexOf('{', i);
    if (auf < 0) break;
    const kopf = css.slice(i, auf).trim();
    let tiefe = 1, j = auf + 1;
    while (j < css.length && tiefe) { if (css[j] === '{') tiefe++; else if (css[j] === '}') tiefe--; j++; }
    teile.push({ kopf, inhalt: css.slice(auf + 1, j - 1) });
    i = j;
  }
  return teile;
}

for (const seite of SEITEN) {
  test(`${seite}: Höhen-Regeln stehen nur in Media-Queries ab ${TABLET} px`, () => {
    const teile = oberste(block(seite));
    assert.ok(teile.length > 0);
    for (const t of teile) {
      const m = t.kopf.match(/^@media \(min-width:(\d+)px\)$/);
      assert.ok(m, `${seite}: Regel außerhalb einer min-width-Media-Query: ${t.kopf.slice(0, 60)}`);
      assert.ok(Number(m[1]) >= TABLET, `${seite}: Media-Query beginnt unter ${TABLET} px: ${t.kopf}`);
      assert.ok(!/@media|\(max-width/.test(t.inhalt), `${seite}: verschachtelte oder max-width-Regel in ${t.kopf}`);
    }
  });

  test(`${seite}: Block steht nach vollbild.css und vor opendarts.css (Feedback-Regeln gewinnen)`, () => {
    const h = lies(`${seite}.html`);
    assert.ok(h.indexOf('<style id="hoehe-A">') < h.indexOf("assets/opendarts.css"));
    assert.ok(h.indexOf('<style id="hoehe-A">') > h.indexOf('assets/vollbild.css'));
  });
}

test('gast: ohne Freigaben steht die Karte allein und mittig', () => {
  const css = block('gast');
  assert.match(css, /#angemeldet:has\(>#freigabenBox\[hidden\]\)>\.abschnitt\.schmal\{[^}]*justify-self:center/);
  assert.match(css, /@media \(min-width:1000px\)\{\s*#angemeldet:not\(\[hidden\]\):has\(>#freigabenBox:not\(\[hidden\]\)\)\{grid-template-columns/);
});
