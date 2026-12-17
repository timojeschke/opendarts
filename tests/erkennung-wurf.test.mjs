// Wurf-Objekte der externen Erkennung: Bei manchen Installationen mit externer Erkennung zählte die Seite den Wurf,
// erkannte aber das Feld nicht (Lampe kurz gelb, nichts eingetragen). Die Form in 2.x ist nicht dokumentiert;
// geprüft wird der echte feldAusBM jeder Seite mit der 0.x-Form, Beispielobjekten aus 2.1 und weiteren plausiblen Formen.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { htmlDateien, lies, inlineSkripte } from './hilfe.mjs';

const SEITEN = htmlDateien().filter((n) => lies(n).includes('function feldAusBM'));
const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };

function leser(html) {
  const code = inlineSkripte(html).map((s) => s.code).join('\n');
  const teile = [/const ORDER=[^\n]*\n/, /const R=\{[^\n]*\n/, /function feldAusMm\(x,y\)\{[\s\S]*?return \{n,m\} \}\n/,
    /function feldAusZahl\(n,m\)\{[\s\S]*?f\.x=x; f\.y=y \}\n  return f \}\n/].map((re) => code.match(re));
  assert.ok(teile.every(Boolean), 'ORDER, R, feldAusMm oder feldAusBM nicht gefunden');
  return vm.runInNewContext(teile.map((t) => t[0]).join('') + ';feldAusBM');
}

const feld = (f) => (f ? { n: f.n, m: f.m } : null);

const FAELLE = [
  ['0.x mit Segment und Koordinaten', { segment: { name: 'T20', number: 20, bed: 'Triple', multiplier: 3 }, coords: { x: 0.01, y: -0.6 } }, { n: 20, m: 3 }],
  ['0.x Bull mit Zahl 50', { segment: { name: 'Bull', number: 50, multiplier: 1 } }, { n: 25, m: 2 }],
  ['0.x Miss mit Ring 0', { segment: { name: 'M20', number: 20, multiplier: 0 } }, { n: 0, m: 0 }],
  ['Text T20', 'T20', { n: 20, m: 3 }],
  ['Text Outer Bull', '25', { n: 25, m: 1 }],
  ['Text Bull', 'Bull', { n: 25, m: 2 }],
  ['Text Miss', 'Miss', { n: 0, m: 0 }],
  ['Segment als Text', { segment: 'D16', coords: null }, { n: 16, m: 2 }],
  ['flach camelCase Name', { segmentName: 'S5' }, { n: 5, m: 1 }],
  ['flach camelCase Zahl und Ring', { segmentNumber: 7, multiplier: 2 }, { n: 7, m: 2 }],
  ['snake_case Zahl mit Bett', { segment_number: 3, bed: 'Triple' }, { n: 3, m: 3 }],
  ['Segment ohne Ring mit Bett', { segment: { number: 11, bed: 'SingleInner' } }, { n: 11, m: 1 }],
  ['Segment ohne Ring nur Name', { segment: { number: 9, name: 'Double 9' } }, { n: 9, m: 2 }],
  ['nur Koordinaten als Liste (Mitte)', { coords: [0, 0] }, { n: 25, m: 2 }],
  ['nur Koordinaten als Objekt (oben im Triple)', { coords: { x: 0, y: 0.6 } }, { n: 20, m: 3 }],
  ['2.1 Mitschnitt T5', { bed: 'Triple', bouncer: false, coordsX: -0.2607, coordsY: 0.5475, failed: false, method: 'UnanimousCam', multiplier: 3, segmentName: 'T5', segmentNumber: 5 }, { n: 5, m: 3 }],
  ['2.1 nahes Daneben', { bed: 'Outside', coordsX: 0.3, coordsY: 1.05, multiplier: 0, segmentName: 'M14', segmentNumber: 14 }, { n: 0, m: 0 }],
  ['2.1 Bull', { bed: 'Double', coordsX: 0.01, coordsY: 0.02, multiplier: 2, segmentName: 'Bull', segmentNumber: 25 }, { n: 25, m: 2 }],
  ['2.1 Abpraller', { bed: 'Outside', bouncer: true, coordsX: 0, coordsY: 0, failed: true, method: 'Failed', multiplier: 0, segmentName: 'Miss', segmentNumber: 0 }, { n: 0, m: 0 }],
  ['Zahl außerhalb', { segment: { number: 21, multiplier: 1 } }, null],
  ['Ring außerhalb', { segment: { number: 20, multiplier: 4 } }, null],
  ['Triple Bull gibt es nicht', { segment: { number: 25, multiplier: 3 } }, null],
  ['unbekannter Text', 'XYZ', null],
  ['leeres Objekt', {}, null],
  ['nichts', null, null],
];

for (const seite of SEITEN) {
  test(`${seite}: feldAusBM liest 0.x- und 2.x-Würfe und lehnt Unsinn ab`, opt, () => {
    const feldAusBM = leser(lies(seite));
    for (const [name, wurf, erwartet] of FAELLE) assert.deepEqual(feld(feldAusBM(wurf)), erwartet, name);
    const mitKoord = feldAusBM({ segment: 'T20', coords: [0, -0.5] });
    assert.deepEqual([mitKoord.x, mitKoord.y], [0, 85], 'Koordinaten als Liste werden für die Anzeige übernommen');
    const t5 = feldAusBM({ coordsX: -0.2607, coordsY: 0.5475, multiplier: 3, segmentName: 'T5', segmentNumber: 5 });
    assert.deepEqual([t5.x, t5.y].map(Math.round), [-44, -93], '2.1: coordsX/coordsY werden übernommen');
    assert.equal(feldAusBM({ coordsX: 0, coordsY: 0, failed: true, segmentNumber: 0, multiplier: 0 }).x, undefined, 'Abpraller ohne Punkt in der Mitte');
  });
}
