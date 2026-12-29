// The list of throws keeps the score before every dart (the statistics read it for the finish chances). A correction changes the score
// before every later dart of the visit, so the list must take it over; BACK brings the old values back. Real page code in the stub DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, korrigieren, zurueck, spiel, sitzung, get korrOffen(){return korrOffen}, get EINST(){return EINST} };`;
const WURF = (n, m) => ({ n, m, x: 0, y: -100 });
const SPIELE = {
  121: { einst: { darts: 12, dartsHoch: 12 } },
  61: { einst: { darts: 12, dartsHoch: 12 } },
  leiter170: { einst: { von: 61, bis: 61, nurCheck: 0, darts: 12 } },
  random: { einst: { von: 61, bis: 61, nurCheck: 0, darts: 12, modus: 'zusammen' } },
};
const reste = (T) => [...T.sitzung().wuerfe.map((w) => w.rest)];   // an array of this realm

for (const [seite, k] of Object.entries(SPIELE)) {
  test(`${seite}: a correction updates the score before every later dart in the list of throws`, opt, () => {
    const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
    Object.assign(s.T.EINST, k.einst);
    s.elemente.sLos.onclick();
    s.T.dart(WURF(1, 1)); s.T.dart(WURF(1, 1)); s.T.dart(WURF(1, 1));
    const start = reste(s.T)[0];
    assert.deepEqual(reste(s.T), [start, start - 1, start - 2], 'three single ones');
    s.T.korrigieren(0, WURF(3, 1));
    assert.deepEqual(reste(s.T), [start, start - 3, start - 4], 'after the correction of dart 1 to a 3');
    s.T.korrigieren(1, WURF(0, 0));
    assert.deepEqual(reste(s.T), [start, start - 3, start - 3], 'after a second correction, dart 2 to a miss');
    s.elemente.btnNext.onclick();
    s.elemente.btnUndo.onclick();
    assert.deepEqual(reste(s.T), [start, start - 3, start - 4], 'BACK takes the second correction back');
  });
}
