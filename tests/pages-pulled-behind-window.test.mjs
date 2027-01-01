// The statistics or the start window covers a game and is closed again. Nothing that waits for the player may be gone:
// no unseen check, bust or end question and no correction that lost its follow-up.
// The real page scripts run with a hand-driven clock (tests/pages-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const PAGES = ['61', '121', '100darts', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01'];
const QUESTION_PAGES = ['61', '121', 'leiter170', 'random'];
const single = (n) => ({ n, m: 1, x: 10, y: -90 });

const WINDOWS = {
  'the statistics': (g) => { g.T.statistikZeigen(); g.s.elemente.stWeiter.onclick(); },
  'the start window': (g) => { g.T.statistikZeigen(); g.s.elemente.stNeu.onclick(); g.s.elemente.setupZu.onclick(); },
};
// after a won game the statistics have no way back, only the start window
const ENDED = { 'the start window': WINDOWS['the start window'] };

// The question is on the board before and after the window, without a second call or sound
function assertQuestionReturns(g, visit, pattern) {
  g.settle();
  assert.equal(g.shown(), true, 'the question is asked');
  assert.match(g.markup(), pattern);
  const asked = g.markup(), said = g.T.said.length, tones = g.T.tones;
  visit(g);
  assert.equal(g.shown(), true, 'the question is back');
  assert.equal(g.markup(), asked);
  assert.equal(g.T.said.length, said);
  assert.equal(g.T.tones, tones);
}

const CHECK_OR_BUST = [{ name: 'check', dart: { n: 20, m: 2, x: 0, y: -165 } }, { name: 'bust', dart: { n: 20, m: 3, x: 0, y: -103 } }];
for (const page of QUESTION_PAGES) {
  for (const [name, visit] of Object.entries(WINDOWS)) {
    for (const q of CHECK_OR_BUST) {
      test(`${page}: an open ${q.name} question is back after ${name}`, opt, () => {
        const g = load(page);
        g.T.spiel.rest = 40;
        g.T.dart({ ...q.dart });
        assert.equal(g.T.gesperrt, true);
        assertQuestionReturns(g, visit, /fOk/);
      });
    }

    test(`${page}: a question put aside for a correction is back after ${name}`, opt, () => {
      const g = load(page);
      g.T.spiel.rest = 40;
      g.T.dart({ ...CHECK_OR_BUST[0].dart });
      g.T.askCorrect();
      assert.equal(g.T.gesperrt, false);
      visit(g);
      assert.equal(g.shown(), true);
      assert.match(g.markup(), /fOk/);
      assert.equal(g.T.gesperrt, true);
    });
  }
}

// the state that decides each game, then the page's own end check
const WON = {
  atc: (T) => { T.runde[0].s.fertig = 3; },
  baseball: (T) => { T.GS.ende = true; },
  cricket: (T) => { const s = T.runde[0]; for (const n of [15, 16, 17, 18, 19, 20, 25]) s.marks[n] = 3; s.punkte = 500; },
  killer: (T) => { T.runde.slice(1).forEach((p) => { p.raus = true; }); },
  shanghai: (T) => { T.runde[0].s.shanghai = true; },
};
// The winning dart of a player asks first (all but cricket): OK decides
function confirmWin(page, g) {
  if (page === 'cricket') return;
  assert.equal(g.T.sieger, null, 'the question first');
  g.s.elemente.btnNext.onclick();
}
for (const [page, win] of Object.entries(WON)) {
  for (const [name, visit] of Object.entries(ENDED)) {
    test(`${page}: the end question is back after ${name}`, opt, () => {
      const g = load(page);
      g.T.dart(single(1));
      win(g.T);
      assert.equal(g.T.pruefeSieg(), true);
      confirmWin(page, g);
      assertQuestionReturns(g, visit, /fNeu/);
    });
  }
}
for (const page of ['atc', 'baseball', 'cricket', 'killer', 'shanghai']) {
  for (const [name, visit] of Object.entries(WINDOWS)) {
    test(`${page}: a held game end is back after ${name}`, opt, () => {
      const g = load(page);
      g.T.dart(single(1));
      g.T.siegHalten('held');
      assertQuestionReturns(g, visit, /held/);
    });
  }
}
for (const [name, visit] of Object.entries(WINDOWS)) {
  test(`killer: the question after the number draw is back after ${name}`, opt, () => {
    const g = load('killer', { draw: true });
    g.T.dart(single(3));
    g.T.auslosWeiter();
    g.T.dart(single(4));
    assert.equal(g.T.AUSLOS.fertig, true);
    assertQuestionReturns(g, visit, /fStart/);
  });
}

// Bob's 27 and the double round ask before the game ends
const lastTarget = (g) => { g.T.SP[0].pos = g.T.FOLGE.length - 1; };
const throwVisit = (g, page) => { for (let i = 0; i < (page === 'bobs27' ? 3 : 1); i++) g.T.dart({ n: 0, m: 0 }); };
for (const page of ['bobs27', 'doppelrunde']) {
  for (const [name, visit] of Object.entries(WINDOWS)) {
    test(`${page}: the end question is back after ${name}`, opt, () => {
      const g = load(page);
      lastTarget(g);
      throwVisit(g, page);
      assertQuestionReturns(g, visit, /<span>/);
    });
  }
}

for (const page of PAGES) {
  for (const [name, visit] of Object.entries(WINDOWS)) {
    test(`${page}: an open correction stays open behind ${name} and OK still ends it`, opt, () => {
      const g = load(page);
      g.T.dart(single(1));
      g.T.korrigieren(0, single(5));
      assert.equal(g.T.korrOffen, true);
      visit(g);
      assert.equal(g.T.korrOffen, true);
      g.s.elemente.btnNext.onclick();
      assert.equal(g.T.korrOffen, false);
    });
  }

  test(`${page}: a new game from the start window drops an open correction`, opt, () => {
    const g = load(page);
    g.T.dart(single(1));
    g.T.korrigieren(0, single(5));
    g.T.statistikZeigen();
    g.s.elemente.stNeu.onclick();
    g.s.elemente.sLos.onclick();
    assert.equal(g.T.korrOffen, false);
  });
}

// The switch alone says little: the corrected visit is booked and the game goes on as without any window
const booked = (g) => JSON.parse(JSON.stringify({ seats: g.T.seats, dran: g.T.dran, round: g.T.rundeNr, visit: g.T.G.aufnahme,
  said: g.T.said, tones: g.T.tones, band: g.shown() ? g.markup() : '' }));
function correctedVisit(page, visit) {
  const g = load(page);
  for (let i = 0; i < 3; i++) g.T.dart(single(20));
  g.T.korrigieren(2, single(5));
  visit(g);
  g.s.elemente.btnNext.onclick();   // ends the correction
  g.settle();
  const corrected = booked(g);
  g.s.elemente.btnNext.onclick();   // goes on to the next visit
  g.settle();
  return { corrected, next: booked(g) };
}
for (const page of ['t20', 'halveit', '100darts']) {
  for (const [name, visit] of Object.entries(WINDOWS)) {
    test(`${page}: a correction kept behind ${name} is booked as without it`, opt, () => {
      const expected = correctedVisit(page, () => {});
      assert.deepEqual(expected.next.visit, [], 'the second OK ends the visit');
      assert.equal(expected.next.seats[0].darts, 3);
      assert.deepEqual(correctedVisit(page, visit), expected);
    });
  }
}

// What the correction decides still happens after the window: check, win, end question
for (const [name, visit] of Object.entries(WINDOWS)) {
  for (const page of QUESTION_PAGES) {
    test(`${page}: a check made by a correction is asked after ${name}`, opt, () => {
      const g = load(page);
      g.T.spiel.rest = g.T.spiel.startRest = 40;   // a correction books the visit again from its start
      g.T.dart(single(20));
      g.T.korrigieren(0, { ...CHECK_OR_BUST[0].dart });
      visit(g);
      g.s.elemente.btnNext.onclick();
      assert.equal(g.shown(), true);
      assert.match(g.markup(), /fOk/);
    });
  }
  for (const [page, win] of Object.entries(WON)) {
    test(`${page}: a win decided by a correction counts after ${name}`, opt, () => {
      const g = load(page);
      g.T.dart(single(1));
      g.T.korrigieren(0, single(5));
      win(g.T);
      visit(g);
      g.s.elemente.btnNext.onclick();
      confirmWin(page, g);
      assert.ok(g.T.sieger);
    });
  }
  for (const page of ['bobs27', 'doppelrunde']) {
    test(`${page}: the end question after a correction comes after ${name}`, opt, () => {
      const g = load(page);
      lastTarget(g);
      throwVisit(g, page);
      g.T.korrigieren(0, single(5));
      visit(g);
      g.s.elemente.btnNext.onclick();
      assert.equal(g.shown(), true);
    });
  }
}

// the statistics preview of cricket names a winner although no game ended, so there is no end band to draw again
test('cricket: the start window closes over the statistics preview', opt, () => {
  const g = load('cricket', { demo: 'statistik' });
  g.s.elemente.stNeu.onclick();
  assert.doesNotThrow(() => g.s.elemente.setupZu.onclick());
});
