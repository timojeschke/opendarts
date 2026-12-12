// 4:3- und 5:4-Block der Spielseiten: Spielerlisten bleiben links unter den Knöpfen,
// Werte-Zellen mit Trenner behalten Abstand zur Linie. Der Block steht in jeder Seite inline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const SPIELSEITEN = ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01'];
const BLOCK_START = '@media (max-aspect-ratio:3/2) and (min-aspect-ratio:4/5) and (min-width:901px){\n';

// Der große Block ist der letzte mit dieser Bedingung (der erste ist die kurze Gitterregel für .werte).
function block43(html) {
  const i = html.lastIndexOf(BLOCK_START);
  if (i < 0) return '';
  return html.slice(i, html.indexOf('\n}\n', i) + 3);
}

for (const name of SPIELSEITEN) {
  const datei = `${name}.html`;
  test(`${datei}: 4:3-Block schiebt keine Liste mehr nach rechts`, () => {
    const b = block43(lies(datei));
    assert.ok(b, '4:3-Block fehlt');
    assert.doesNotMatch(b, /left:calc\(50%/, 'Liste wird rechts unter die Scheibe gesetzt');
    assert.doesNotMatch(b, /position:absolute/, 'absolute Position im 4:3-Block');
    assert.doesNotMatch(b, /--liste/, 'Höhenreservierung für die rechte Liste ist noch da');
  });

  test(`${datei}: 4:3-Block hält die Liste in der linken Spalte und scrollt nur sie`, () => {
    const b = block43(lies(datei));
    assert.match(b, /\.links\{max-height:calc\(100dvh - 80px - 2 \* var\(--s2\)\)\}/);
    assert.match(b, /\.links>:is\(\.kl-liste,\.pl-liste,\.rangliste:not\(\[hidden\]\),\.ck-tafel\)\{min-height:0;overflow-y:auto/);
  });

  test(`${datei}: 4:3-Block lässt rechten Werte-Zellen padding-left`, () => {
    const b = block43(lies(datei));
    const grund = b.indexOf('.werte .wert{padding:');
    const rechts = b.indexOf('.werte .wert:is(:nth-child(2),:nth-child(4)){padding-left:var(--s2)}');
    assert.ok(grund >= 0, 'Grundregel .werte .wert fehlt');
    assert.ok(rechts > grund, 'padding-left der rechten Zellen fehlt oder steht vor der Grundregel');
    // Zelle 3 (Zeilenanfang im 2x2-Gitter) bleibt ohne Trenner und ohne Einzug
    assert.match(lies(datei), /\.werte \.wert:nth-child\(3\)\{border-left:0;padding-left:0\}/);
  });
}
