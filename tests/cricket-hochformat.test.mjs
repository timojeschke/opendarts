// Cricket in portrait: the board filled only 64 % of the width (251 px at 390x844) and 50 % on iPad Pro portrait
// (517 px at 1024x1366), because the board and the marks board took the space. The rules are in
// assets/vollbild.css: phone with a flat round row, tablet with the marks board beside the board. Measured:
// 281 px = 72 % (phone), 769 px = 75 % (iPad Pro), 611 px = 75 % (820x1180); landscape unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const HANDY = '@media (max-width:699px) and (max-aspect-ratio:4/5){\n';
const TABLET = '@media (min-width:700px) and (max-aspect-ratio:4/5){\n';

function block(start) {
  const css = lies('assets/vollbild.css');
  const i = css.indexOf(start);
  assert.ok(i >= 0, `Block ${start.trim()} fehlt`);
  return css.slice(i, css.indexOf('\n}\n', i) + 3);
}

test('Cricket Handy hochkant: Runde und Punkte stehen in einer flachen Zeile, Wurffelder und Ziel sind niedriger', () => {
  const b = block(HANDY);
  assert.match(b, /main\.feld:has\(\.ck-tafel\) \.tafel \.stand\{align-items:baseline;/);
  assert.match(b, /main\.feld:has\(\.ck-tafel\) \.tafel \.stand \.rest\{font-size:clamp\(34px,5\.6dvh,64px\)/);
  assert.match(b, /main\.feld:has\(\.ck-tafel\) \.wurf\{height:clamp\(36px,6dvh,72px\)\}/);
  assert.match(b, /main\.feld:has\(\.ck-tafel\) \.weg\{min-height:clamp\(30px,4\.6dvh,56px\)\}/);
  assert.match(b, /\.links>\.ck-tafel\{max-height:clamp\(72px,16dvh,200px\)\}/);
});

test('Cricket Tablet hochkant: Markstafel neben der Tafel, Scheibe über die ganze Breite', () => {
  const b = block(TABLET);
  assert.match(b, /main\.feld:has\(>\.links>\.ck-tafel\)\{display:grid;grid-template-columns:minmax\(0,1\.1fr\) minmax\(0,1fr\);grid-template-rows:auto auto minmax\(0,1fr\)/);
  assert.match(b, />\.links>\.tafel\{grid-column:1;grid-row:1\}/);
  assert.match(b, />\.links>\.ck-tafel\{grid-column:2;grid-row:1;align-self:start;max-height:clamp\(200px,34dvh,420px\)\}/);
  assert.match(b, />\.links>\.leiste\{grid-column:1 \/ -1;grid-row:2\}/);
  assert.match(b, />\.buehne\{grid-column:1 \/ -1;grid-row:3\}/);
});

test('Cricket hochkant: beide Blöcke gelten nur für Cricket (:has(.ck-tafel)) und liegen vor dem Feinschliff', () => {
  const css = lies('assets/vollbild.css');
  for (const start of [HANDY, TABLET]) {
    const b = block(start);
    const regeln = b.split('\n').slice(1, -2).filter(z => z.trim());
    assert.ok(regeln.length > 0);
    for (const regel of regeln) assert.match(regel, /^\s*(main\.feld:has\(|\.links>\.ck-tafel\{)/, regel);
    assert.ok(css.indexOf(start) < css.indexOf('Layout-Feinschliff'));
  }
});
