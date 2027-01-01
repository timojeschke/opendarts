// A decided game is reported to the account by itself, exactly once: not only when the statistics are opened.
// Real page code (tests/pages-lauf.mjs, hand-driven timers). The four games with a winning question: tests/pages-winning-dart.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { load } from './pages-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };

function open(page, { setup, blocked = false, stored = {}, start } = {}) {
  const leaving = [], session = {};
  const refuse = () => { throw new Error('storage blocked'); };
  const sessionStorage = blocked ? { getItem: refuse, setItem: refuse, removeItem: refuse }
    : { getItem: (k) => (k in session ? session[k] : null), setItem: (k, v) => { session[k] = String(v); }, removeItem: (k) => { delete session[k]; } };
  const g = load(page, {
    setup, start, speicher: stored, window: { sessionStorage, addEventListener: (type, fn) => { if (type === 'pagehide') leaving.push(fn); } },
    vorher: (win) => vm.runInContext(lies('assets/spielstand.js'), win),
  });
  const leave = () => { for (const fn of leaving) fn({ persisted: false }); };
  const queued = (ls) => JSON.parse(ls['tjkonto.queue'] || '[]');
  const before = new Set(queued(stored).map((d) => d.id));
  const records = () => queued(g.s.ls).filter((d) => !before.has(d.id));
  return { ...g, leave, records,
    get reports() { return records().map((d) => ({ wins: d.spieler.map((p) => p.ergebnis.sieg), darts: d.wuerfe.length })); } };
}

const single = (n) => ({ n, m: 1, x: 10, y: -90 });
const against = (T) => { T.EINST.modus = 'gegen'; T.D.profile.push({ name: 'Second' }); T.D.mit = [0, 1]; };
const confirmEnd = (g, page) => {
  g.T.SP[0].pos = g.T.FOLGE.length - 1;
  for (let i = 0; i < (page === 'bobs27' ? 3 : 1); i++) g.T.dart({ n: 0, m: 0 });
  g.s.elemente.btnNext.onclick();
};
const marks = (T) => { const s = T.runde[0]; for (const n of [15, 16, 17, 18, 19, 20, 25]) s.marks[n] = 3; s.punkte = 500; };
const endByDart = (g) => { g.T.dart(single(1)); g.T.seats[0].pkt += 100; g.T.endGame(); };

// wins: who of the players is reported as winner; undefined where the page reports no winner
const GAMES = [
  { page: 'cricket', win: (g) => { g.T.dart(single(1)); marks(g.T); assert.equal(g.T.pruefeSieg(), true); }, wins: [true, false] },
  { page: 'halveit', setup: against, win: endByDart, wins: [true, false] },
  { page: 't20', setup: against, win: endByDart, wins: [true, false] },
  { page: '100darts', setup: against, win: endByDart, wins: [true, false] },
  { page: 'bobs27', win: (g) => confirmEnd(g, 'bobs27'), wins: [false] },   // one player: the page reports no winner
  { page: 'bobs27', label: 'bobs27 of two players', setup: against, wins: [true, false],
    win: (g) => { g.T.dart(single(1)); g.T.SP[0].score = 90; g.T.SP[1].score = 40; for (const s of g.T.SP) s.pos = g.T.FOLGE.length - 1;
      for (let i = 0; i < 8 && !g.T.vorbei; i++) { g.T.dart({ n: 0, m: 0 }); g.s.elemente.btnNext.onclick(); } } },
  { page: 'doppelrunde', win: (g) => confirmEnd(g, 'doppelrunde'), wins: [undefined] },
  { page: 'leiter170', win: (g) => { g.T.dart(single(1)); g.T.spiel.ziel = 170; g.T.ergebnis(true); }, wins: [undefined] },
  { page: 'random', setup: (T) => { against(T); T.EINST.runden = 1; },
    win: (g) => { for (let i = 0; i < g.T.runde.length; i++) { g.T.dart(single(1)); g.T.ergebnis(false); } }, wins: [undefined, undefined] },
];

for (const { page, label = page, setup, win, wins } of GAMES) {
  const won = (options = {}) => { const g = open(page, { setup, ...options }); assert.deepEqual(g.reports, []); win(g); return g; };
  const once = (g, message) => { assert.equal(g.reports.length, 1, message); assert.deepEqual(g.reports[0].wins, wins); };

  test(`${label}: a page closed before the end screen has reported the game`, opt, () => {
    const g = won();
    g.leave();
    once(g);
  });

  test(`${label}: a new game before the end screen adds no report`, opt, () => {
    const g = won();
    g.s.elemente.sLos.onclick();
    g.settle();
    once(g);
  });

  test(`${label}: the statistics after the game add no report`, opt, () => {
    const g = won();
    g.settle();
    g.T.statistikZeigen();
    g.T.statistikZeigen();
    once(g);
  });

  test(`${label}: blocked storage does not double the report`, opt, () => {
    const g = won({ blocked: true });
    g.settle();
    g.T.statistikZeigen();
    once(g);
  });
}

test('cricket: a decision that runs again adds no report', opt, () => {
  const g = open('cricket');
  g.T.dart(single(1));
  marks(g.T);
  assert.equal(g.T.pruefeSieg(), true);
  g.T.pruefeSieg();
  assert.equal(g.reports.length, 1);
});

// The statistics of a running game report what was thrown so far; the decision must still reach the account, without a new throw
test('cricket: a game decided without a further dart after mid-game statistics reports the win', opt, () => {
  const g = open('cricket');
  g.T.dart(single(1));
  g.T.statistikZeigen();
  assert.deepEqual(g.reports, [{ wins: [false, false], darts: 1 }]);
  marks(g.T);
  assert.equal(g.T.pruefeSieg(), true);
  assert.deepEqual(g.reports.map((r) => r.wins), [[false, false], [true, false]]);
  g.T.statistikZeigen();
  assert.equal(g.reports.length, 2);
});

test('cricket: the winning dart is part of the report', opt, () => {
  const g = open('cricket', { setup: (T) => { T.EINST.variante = 'standard'; } });
  marks(g.T);
  g.T.runde[0].marks[20] = 2;
  g.T.dart(single(20));
  assert.deepEqual(g.reports, [{ wins: [true, false], darts: 1 }]);
});

for (const page of ['halveit', 't20', '100darts']) {
  test(`${page}: a tie is reported without a winner`, opt, () => {
    const g = open(page, { setup: against });
    g.T.dart(single(1));
    Object.assign(g.T.seats[1], g.T.seats[0]);
    g.T.endGame();
    assert.deepEqual(g.reports.map((r) => r.wins), [[false, false]]);
  });
}

// Bob's 27 and the doubles round ask before the end counts: nothing is reported while the question is open
for (const page of ['bobs27', 'doppelrunde']) {
  const asking = () => {
    const g = open(page);
    g.T.SP[0].pos = g.T.FOLGE.length - 1;
    for (let i = 0; i < (page === 'bobs27' ? 3 : 1); i++) g.T.dart({ n: 0, m: 0 });
    assert.equal(g.T.vorbei, false, 'the end waits for OK');
    g.T.statistikZeigen();
    assert.deepEqual(g.reports, []);
    return g;
  };

  test(`${page}: statistics while the end is asked, then OK, report once`, opt, () => {
    const g = asking();
    g.s.elemente.stWeiter.onclick();
    g.s.elemente.btnNext.onclick();
    assert.equal(g.reports.length, 1);
    g.settle();
    g.T.statistikZeigen();
    assert.equal(g.reports.length, 1);
  });

  test(`${page}: a new game from the statistics while the end is asked reports the old one once`, opt, () => {
    const g = asking();
    g.s.elemente.stNeu.onclick();
    g.s.elemente.sLos.onclick();
    assert.equal(g.reports.length, 1);
    g.leave();
    assert.equal(g.reports.length, 1);
  });

  test(`${page}: leaving for good from the statistics reports the game once`, opt, () => {
    const g = asking();
    delete g.s.ls[`od-spiel-v1-${page}`];   // the page deletes the stored game
    g.leave();
    g.leave();
    assert.equal(g.reports.length, 1);
  });
}

// Every game that asks before the end: how to get to the open question, and how to confirm it
const lastDart = (page) => (g) => {
  g.T.SP[0].pos = g.T.FOLGE.length - 1;
  for (let i = 0; i < (page === 'bobs27' ? 3 : 1); i++) g.T.dart({ n: 0, m: 0 });
};
const ASKS = [
  { page: 'bobs27', ask: lastDart('bobs27') },
  { page: 'doppelrunde', ask: lastDart('doppelrunde') },
  { page: 'cricket', setup: (T) => { against(T); T.EINST.limit = 15; }, ask: (g) => { g.T.dart(single(20)); g.T.siegHalten('LIMIT'); } },
  { page: 'random', setup: (T) => { against(T); T.EINST.runden = 1; T.EINST.von = 40; T.EINST.bis = 40; }, ask: (g) => g.T.dart({ n: 20, m: 2 }) },
  { page: 'leiter170', setup: (T) => { T.EINST.von = 40; T.EINST.bis = 40; }, ask: (g) => g.T.dart({ n: 20, m: 2 }) },
];
const ok = (g) => g.s.elemente.btnNext.onclick();
const owing = ({ page, setup, ask }, options = {}) => {
  const g = open(page, { setup, ...options });
  ask(g);
  g.T.statistikZeigen();
  assert.deepEqual(g.reports, [], 'only owed while the question is open');
  return g;
};
const newGame = (g) => { g.s.elemente.stNeu.onclick(); g.s.elemente.sLos.onclick(); };
const dropStored = (g, page) => { delete g.s.ls[`od-spiel-v1-${page}`]; };

for (const asked of ASKS) {
  const { page, setup } = asked;

  test(`${page}: a new game reports the owed one with the settings it was played with`, opt, () => {
    const g = owing(asked);
    const { bull, von } = g.T.EINST;
    g.s.elemente.stNeu.onclick();
    Object.assign(g.T.EINST, { changedAfterwards: 'yes', bull: !bull, von: 90 });
    g.s.elemente.sLos.onclick();
    assert.equal(g.records().length, 1);
    const [{ einstellungen, modus }] = g.records();
    assert.deepEqual([einstellungen.changedAfterwards, einstellungen.bull, einstellungen.von], [undefined, bull, von]);
    if (page === 'bobs27') assert.equal(modus, bull ? 'MIT BULL' : 'OHNE BULL');
  });

  test(`${page}: an owed report survives a closed tab and goes out once, when the game is given up`, opt, () => {
    const g = owing(asked);
    g.leave();
    assert.deepEqual(g.reports, [], 'the game is still stored');
    const again = open(page, { setup, start: false, stored: { ...g.s.ls } });
    dropStored(again, page);   // NEW GAME in the question of the reopened page
    newGame(again);
    assert.equal(again.records().length, 1);
    again.leave();
    dropStored(again, page);
    again.leave();
    assert.equal(again.records().length, 1);
  });

  test(`${page}: an owed report that the decision has covered is not sent again with the next game`, opt, () => {
    const g = owing(asked);
    g.s.elemente.stWeiter.onclick();
    ok(g);
    g.settle();
    assert.ok(g.T.vorbei || g.T.sieger, 'the confirmed question ends the game');
    newGame(g);
    assert.equal(g.records().length, 1);
  });

  test(`${page}: a preview keeps no report for later`, opt, () => {
    const g = open(page, { setup });
    g.s.fenster.location.search = '?demo=end';
    asked.ask(g);
    g.T.statistikZeigen();
    assert.equal(g.s.ls[`tjkonto.gesendet.${page}.offen`], undefined);
  });
}

for (const asked of ASKS.filter(({ page }) => ['cricket', 'random', 'leiter170'].includes(page))) {
  const { page } = asked;

  test(`${page}: statistics while asking, back and OK report the game once`, opt, () => {
    const g = owing(asked);
    for (let i = 0; i < 40 && !g.T.vorbei && !g.T.sieger; i++) {
      g.s.elemente.stWeiter.onclick();
      ok(g);
      g.settle();
      if (g.T.vorbei || g.T.sieger) break;
      asked.ask(g);   // the next question of the same game, again through the statistics
      g.T.statistikZeigen();
    }
    assert.ok(g.T.vorbei || g.T.sieger, 'the game has ended');
    g.settle();
    g.T.statistikZeigen();
    assert.equal(g.records().length, 1);
  });

  test(`${page}: leaving for good while owing reports the game once`, opt, () => {
    const g = owing(asked);
    g.leave();
    assert.deepEqual(g.reports, [], 'a reload keeps the game');
    dropStored(g, page);
    g.leave();
    g.leave();
    assert.equal(g.records().length, 1);
  });
}
