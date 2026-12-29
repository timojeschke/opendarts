// The last dart of a visit is corrected to the deciding dart, before OK to a miss, then OK, then UNDO:
// UNDO must not leave a decided state without a question. With three darts the visit before OK is restored with its open question,
// with one or two darts the visit before the filling is restored.
// The real page code runs in the stub DOM (tests/seite-lauf.mjs); the inputs go through the buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, korrigieren, frageKorr, spiel, get gesperrt(){return gesperrt}, get korrOffen(){return korrOffen}, get EINST(){return EINST} };`;
const WURF = (d) => ({ ...d, x: 0, y: -100 });
const MISS = WURF({ n: 0, m: 0 });
const D1 = WURF({ n: 1, m: 2 }), D2 = WURF({ n: 2, m: 2 });
// pre: a first visit that leaves the rest the deciding dart needs.
const SPIELE = {
  121: { einst: { darts: 12, dartsHoch: 12 }, pre: [WURF({ n: 20, m: 3 }), WURF({ n: 19, m: 3 }), MISS], entscheidend: D2 },
  61: { einst: { darts: 12, dartsHoch: 12 }, pre: [WURF({ n: 20, m: 1 }), WURF({ n: 20, m: 1 }), WURF({ n: 19, m: 1 })], entscheidend: D1 },
  leiter170: { einst: { von: 2, bis: 2, nurCheck: 0, darts: 12 }, pre: [], entscheidend: D1 },
  random: { einst: { von: 2, bis: 2, nurCheck: 0, darts: 12, modus: 'zusammen' }, pre: [], entscheidend: D1 },
};

for (const [seite, k] of Object.entries(SPIELE)) {
  for (const darts of [1, 2, 3]) {
    test(`${seite}: correct the last of ${darts} dart(s) to the deciding dart and back to a miss, OK, undo`, opt, () => {
      const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
      Object.assign(s.T.EINST, k.einst);
      s.elemente.sLos.onclick();
      for (const d of k.pre) s.T.dart({ ...d });
      if (k.pre.length) s.elemente.btnNext.onclick();
      for (let i = 0; i < darts; i++) s.T.dart({ ...MISS });
      const rest = s.T.spiel().rest;
      s.T.korrigieren(darts - 1, { ...k.entscheidend });
      if (s.T.korrOffen) s.elemente.btnNext.onclick();
      assert.ok(s.T.spiel().offen && s.T.gesperrt, 'the deciding dart opens the question');
      s.T.frageKorr();
      s.T.korrigieren(darts - 1, { ...MISS });
      if (s.T.korrOffen) s.elemente.btnNext.onclick();
      assert.equal(s.T.spiel().rest, rest, 'the second correction takes the decision away');
      assert.ok(!s.T.spiel().offen && !s.T.gesperrt);
      s.elemente.btnNext.onclick();
      s.elemente.btnUndo.onclick();
      const g = s.T.spiel();
      if (darts === 3) {
        assert.equal(g.rest, 0, 'undo restores the decided visit');
        assert.ok(g.offen && s.T.gesperrt, 'and asks its question again, so the page decides the attempt at OK');
        s.elemente.btnNext.onclick();
        assert.ok(!s.T.spiel().offen && !s.T.gesperrt, 'OK decides the attempt');
        if (seite === '121' || seite === '61') assert.notEqual(s.T.spiel().rest, 0, 'the next target is set');
      } else {
        assert.equal(g.rest, rest, 'undo restores the visit before the filling');
        assert.equal(g.aufnahme.length, darts);
        assert.ok(!g.offen && !s.T.gesperrt);
      }
    });
  }
}

// Without an OK between the two corrections: the visit that undo gives back decides the attempt, so its question is asked again.
// tests/zurueck-frage-wieder.test.mjs plays the same case for check and bust with the counters and after a reload.
for (const [seite, k] of Object.entries(SPIELE)) {
  for (const darts of [1, 2, 3]) {
    test(`${seite}: two corrections of ${darts} dart(s) without OK between, OK, undo asks the question again`, opt, () => {
      const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
      Object.assign(s.T.EINST, k.einst);
      s.elemente.sLos.onclick();
      for (const d of k.pre) s.T.dart({ ...d });
      if (k.pre.length) s.elemente.btnNext.onclick();
      for (let i = 0; i < darts; i++) s.T.dart({ ...MISS });
      s.T.korrigieren(darts - 1, { ...k.entscheidend });
      s.T.korrigieren(darts - 1, { ...MISS });
      s.elemente.btnNext.onclick();
      s.elemente.btnUndo.onclick();
      assert.ok(s.T.spiel().offen && s.T.gesperrt, 'the decided visit has its question again');
      s.T.dart({ ...MISS });
      assert.equal(s.T.spiel().aufnahme.length, darts, 'no dart is taken while the question is open');
    });
  }
}
