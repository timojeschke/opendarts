// A correction after the filling of a visit counts the darts of the visit again: the darts that OK filled in with misses are taken back too.
// The real page code runs in the stub DOM (tests/seite-lauf.mjs); the inputs go through the buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, korrigieren, frageKorr, spiel, get gesperrt(){return gesperrt}, get korrOffen(){return korrOffen}, get EINST(){return EINST} };`;
const WURF = (d) => ({ ...d, x: 0, y: -100 });
const MISS = WURF({ n: 0, m: 0 });
// Seven darts: three misses, one single (three darts left), and OK fills the visit up to six darts; one dart is left, no check is possible any more.
const EINST = { 121: { darts: 7, dartsHoch: 7 }, 61: { darts: 7, dartsHoch: 7 }, leiter170: { von: 100, bis: 100, nurCheck: 0, darts: 7 }, random: { von: 100, bis: 100, nurCheck: 0, darts: 7, modus: 'zusammen' } };

function spielbereit(seite) {
  const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  Object.assign(s.T.EINST, EINST[seite]);
  if (['zusammen', 'gegen'].includes(s.T.EINST.modus)) s.T.EINST.modus = 'zusammen';
  s.elemente.sLos.onclick();
  return s;
}

for (const seite of Object.keys(EINST)) {
  test(`${seite}: correcting a dart after OK filled the visit counts the darts of that visit only`, opt, () => {
    const s = spielbereit(seite);
    for (let i = 0; i < 3; i++) s.T.dart({ ...MISS });
    s.elemente.btnNext.onclick();
    s.T.dart(WURF({ n: 1, m: 1 }));
    s.elemente.btnNext.onclick();                       // fills the visit with two misses: six darts
    assert.equal(s.T.spiel().benutzt, 6, 'OK filled the visit up to six darts');
    assert.ok(s.T.spiel().offen, 'the question that no check is possible any more is open');
    s.T.frageKorr();                                    // the CORRECT button of the question, then the dart is chosen
    s.T.korrigieren(0, WURF({ n: 5, m: 1 }));
    if (s.T.korrOffen) s.elemente.btnNext.onclick();
    assert.equal(s.T.spiel().benutzt, 4, 'three darts of the first visit and one of the second');
  });
}

// A correction that ends the attempt earlier drops the later darts of the visit (sheet: a later dart that cannot exist any more is dropped):
// they are no longer in the visit and do not count into the darts of the attempt.
const KUERZEN = {
  121: { einst: { darts: 4, dartsHoch: 4 }, darts: [{ n: 20, m: 3 }, { n: 1, m: 1 }, { n: 1, m: 1 }], rest: 120 },
  61: { einst: { darts: 3, dartsHoch: 3 }, darts: [{ n: 20, m: 1 }, { n: 1, m: 1 }, { n: 1, m: 1 }], rest: 60 },
  leiter170: { einst: { darts: 4 }, darts: [{ n: 1, m: 1 }, { n: 1, m: 1 }, { n: 1, m: 1 }], rest: 99 },
  random: { einst: { darts: 4 }, darts: [{ n: 1, m: 1 }, { n: 1, m: 1 }, { n: 1, m: 1 }], rest: 99 },
};

for (const seite of Object.keys(KUERZEN)) {
  test(`${seite}: a correction that ends the attempt earlier drops the later darts and does not count them`, opt, () => {
    const k = KUERZEN[seite];
    const s = spielbereit(seite);
    Object.assign(s.T.EINST, k.einst);
    for (const d of k.darts) s.T.dart(WURF(d));
    assert.ok(s.T.spiel().offen, 'the third dart ends the attempt: the question is open');
    assert.equal(s.T.spiel().aufnahme.length, 3);
    s.T.frageKorr();
    s.T.korrigieren(0, { ...MISS });
    if (s.T.korrOffen) s.elemente.btnNext.onclick();
    const g = s.T.spiel();
    assert.equal(g.aufnahme.length, 2, 'the third dart is dropped');
    assert.equal(g.benutzt, 2, 'and not counted');
    assert.equal(g.rest, k.rest);
  });
}
