// UNDO onto a visit that already decides the attempt (check, bust) asks the question again. The visit is corrected to the deciding dart and
// back to a miss without OK in between, the OK of the correction comes once, then UNDO takes back only the last correction.
// The decided visit must not stay without a question: the check counts once, OK adds no miss darts, no dart is taken meanwhile,
// and a reload shows the question again. The real page code runs in the stub DOM (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, korrigieren, frageKorr, spiel, sitzung, get gesperrt(){return gesperrt}, get korrOffen(){return korrOffen}, get EINST(){return EINST} };`;
const SPIELSTAND_JS = lies('assets/spielstand.js');
const laden = (seite, ende, speicher = {}) => ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende, speicher, elemente: { stat: element({ hidden: true }) },
  vorher: (f) => { vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }); } });
const WURF = (d) => ({ ...d, x: 0, y: -100 });
const MISS = WURF({ n: 0, m: 0 });
const D1 = WURF({ n: 1, m: 2 }), D2 = WURF({ n: 2, m: 2 }), S2 = WURF({ n: 2, m: 1 });
// pre: a first visit that leaves the rest the deciding dart needs; bust: a dart that is too much for that rest.
const SPIELE = {
  121: { einst: { darts: 12, dartsHoch: 12 }, pre: [WURF({ n: 20, m: 3 }), WURF({ n: 19, m: 3 }), MISS], check: D2, bust: WURF({ n: 20, m: 3 }) },
  61: { einst: { darts: 12, dartsHoch: 12 }, pre: [WURF({ n: 20, m: 1 }), WURF({ n: 20, m: 1 }), WURF({ n: 19, m: 1 })], check: D1, bust: S2 },
  leiter170: { einst: { von: 2, bis: 2, nurCheck: 0, darts: 12 }, pre: [], check: D1, bust: S2 },
  random: { einst: { von: 2, bis: 2, nurCheck: 0, darts: 12, modus: 'zusammen' }, pre: [], check: D1, bust: S2 },
};

function spielBis(seite, k, darts, entscheidend) {
  const s = laden(seite, ENDE);
  Object.assign(s.T.EINST, k.einst);
  s.elemente.sLos.onclick();
  for (const d of k.pre) s.T.dart({ ...d });
  if (k.pre.length) s.elemente.btnNext.onclick();
  for (let i = 0; i < darts; i++) s.T.dart({ ...MISS });
  s.T.korrigieren(darts - 1, { ...entscheidend });
  s.T.korrigieren(darts - 1, { ...MISS });   // no OK between the two corrections
  assert.ok(s.T.korrOffen, 'the correction stays open until OK');
  s.elemente.btnNext.onclick();   // the OK of the correction
  assert.ok(!s.T.korrOffen && !s.T.spiel().offen);
  s.elemente.btnUndo.onclick();   // takes back the last correction only
  return s;
}

for (const [seite, k] of Object.entries(SPIELE)) {
  for (const darts of [1, 2, 3]) {
    for (const art of ['check', 'bust']) {
      test(`${seite}: ${darts} dart(s), the ${art} is corrected away, undo asks the ${art} question again`, opt, () => {
        const s = spielBis(seite, k, darts, k[art]);
        const g = s.T.spiel();
        assert.ok(g.offen && s.T.gesperrt, 'the decided visit has its question');
        assert.equal(g.offen.art, art);
        const benutzt = g.benutzt, aufnahme = g.aufnahme.length;
        s.T.dart({ ...MISS });
        assert.equal(s.T.spiel().aufnahme.length, aufnahme, 'no dart is taken while the question is open');
        assert.equal(s.T.spiel().benutzt, benutzt);
        const st = s.T.sitzung(), versuche = st.versuche, checks = st.checks, dartsChecks = st.dartsChecks;
        s.elemente.btnNext.onclick();   // OK of the question
        assert.equal(st.versuche, versuche + (art === 'check' ? 1 : 0), 'a check ends the attempt once, a bust only the visit');
        assert.equal(st.checks, checks + (art === 'check' ? 1 : 0), 'a check counts exactly once, a bust never');
        if (art === 'check') assert.equal(st.dartsChecks, dartsChecks + benutzt, 'no miss darts are added to the check');
        else assert.equal(s.T.spiel().benutzt, benutzt, 'OK adds no miss darts to the bust');
        assert.ok(!s.T.spiel().offen, 'the question is answered');
      });
    }
  }
}

// An open question is not saved (the reload returns to the last saved visit), but a reload must never show the decided visit without its question.
for (const [seite, k] of Object.entries(SPIELE)) {
  for (const art of ['check', 'bust']) {
    test(`${seite}: after the undo of a corrected ${art} the reload does not show the decided visit without a question`, opt, () => {
      const s = spielBis(seite, k, 3, k[art]);
      assert.ok(s.T.spiel().offen);
      const neu = laden(seite, ENDE, s.ls);
      const g = neu.T.spiel();
      const entschieden = g.bust || (g.rest === 0 && g.aufnahme.length > 0);
      assert.ok(!entschieden || g.offen, 'a decided visit has its question after the reload');
    });
  }
}
