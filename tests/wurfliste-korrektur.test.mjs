// The list of throws (statistics, double rate) must show the same darts as the running visit after corrections and after undo.
// A correction that ends the visit early drops the later darts from the visit; they leave the list too, so a second correction of the
// same dart hits the right entry. The real page code runs in the stub DOM (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, korrigieren, spiel, sitzung, get korrOffen(){return korrOffen}, get EINST(){return EINST} };`;
const WURF = (d) => ({ ...d, x: 0, y: -100 });
const MISS = WURF({ n: 0, m: 0 });
const D1 = WURF({ n: 1, m: 2 }), D2 = WURF({ n: 2, m: 2 });
const SPIELE = {
  121: { einst: { darts: 12, dartsHoch: 12 }, pre: [WURF({ n: 20, m: 3 }), WURF({ n: 19, m: 3 }), MISS], check: D2 },
  61: { einst: { darts: 12, dartsHoch: 12 }, pre: [WURF({ n: 20, m: 1 }), WURF({ n: 20, m: 1 }), WURF({ n: 19, m: 1 })], check: D1 },
  leiter170: { einst: { von: 2, bis: 2, nurCheck: 0, darts: 12 }, pre: [], check: D1 },
  random: { einst: { von: 2, bis: 2, nurCheck: 0, darts: 12, modus: 'zusammen' }, pre: [], check: D1 },
};
const feld = (d) => `${d.n}/${d.m}`;
// the last darts of the list are the darts of the running visit
function pruefeListe(s, vorher, text) {
  const aufnahme = s.T.spiel().aufnahme, liste = s.T.sitzung().wuerfe;
  assert.equal(liste.length, vorher + aufnahme.length, `${text}: the list holds the darts before the visit and the darts of the visit`);
  assert.deepEqual(liste.slice(liste.length - aufnahme.length).map(feld), aufnahme.map(feld), `${text}: list and visit show the same darts`);
}

for (const [seite, k] of Object.entries(SPIELE)) {
  test(`${seite}: two corrections of the same dart keep list and visit together, also after undo`, opt, () => {
    const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
    Object.assign(s.T.EINST, k.einst);
    s.elemente.sLos.onclick();
    for (const d of k.pre) s.T.dart({ ...d });
    if (k.pre.length) s.elemente.btnNext.onclick();
    const vorher = s.T.sitzung().wuerfe.length;
    for (let i = 0; i < 3; i++) s.T.dart({ ...MISS });
    pruefeListe(s, vorher, 'three darts');
    s.T.korrigieren(0, { ...k.check });   // ends the visit at the first dart: the other two darts are dropped
    assert.equal(s.T.spiel().aufnahme.length, 1);
    pruefeListe(s, vorher, 'after the first correction');
    s.T.korrigieren(0, { ...MISS });
    pruefeListe(s, vorher, 'after the second correction');
    s.elemente.btnNext.onclick();   // OK of the correction
    s.elemente.btnUndo.onclick();   // takes back the second correction only
    pruefeListe(s, vorher, 'after undo');
    assert.equal(feld(s.T.spiel().aufnahme[0]), feld(k.check), 'undo gives the first correction back');
  });
}

for (const [seite, k] of Object.entries(SPIELE)) {
  test(`${seite}: undo of a dart takes the dart out of the list of throws`, opt, () => {
    const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
    Object.assign(s.T.EINST, k.einst);
    s.elemente.sLos.onclick();
    const vorher = s.T.sitzung().wuerfe.length;
    s.T.dart({ ...MISS });
    s.T.dart({ ...MISS });
    pruefeListe(s, vorher, 'two darts');
    s.elemente.btnUndo.onclick();
    assert.equal(s.T.sitzung().wuerfe.length, vorher + 1, 'undo takes the last dart out of the list');
    pruefeListe(s, vorher, 'after undo');
    s.elemente.btnUndo.onclick();
    assert.equal(s.T.sitzung().wuerfe.length, vorher, 'a second undo empties the list again');
  });
}
