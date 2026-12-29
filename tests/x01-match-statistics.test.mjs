// x01 match statistics that the game gate does not compare: first 9, the classes of high visits, best leg and highest checkout.
// Every expected number is derived by hand from the darts in the test. Each value is checked where the player sees it (panel, statistics)
// and where the page keeps it (match report to the account, profile in localStorage). Real page code in the stub-DOM harness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, aufnahmeEnde, frageOk, pStat, sitzung, statTabZeigen, get runde(){return runde}, get spielVorbei(){return spielVorbei} };`;

const S = (n) => [n, 1], D = (n) => [n, 2], T = (n) => [n, 3];
const MISSED = [[0, 0], [0, 0], [0, 0]];
const OUT_170 = [T(20), T(20), D(25)];   // 60 + 60 + 50 in three darts
const TO_40 = [T(20), T(20), S(10)];     // 130 of 170

// A local game; `reports` collects what the page sends to the account at the end of the match.
function match({ start, legs, players, sets = 0 }) {
  const names = Array.from({ length: players }, (_, i) => `P${i + 1}`), reports = [];
  const stored = { mit: names.map((_, i) => i), profile: names.map((name) => ({ name })),
    einst: { start, out: 'double', inn: 'straight', legs, sets, setsWahl: 3, anwurf: 'reihe', bullRegel: 'pdc', botTempo: 1 } };
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE, speicher: { 'tjx01.v1': JSON.stringify(stored) },
    elemente: { stat: element({ hidden: true }), stTitel: element({ children: [element(), element()] }) },
    vorher: (page) => { page.Konto.melde = (o) => reports.push(o); } });
  assert.ok(s.klick('sLos'));
  const page = s.T;
  const throwDarts = (darts) => darts.forEach(([n, m]) => page.dart({ n, m }));
  return {
    stub: page,
    // a visit that does not end the leg; a bust is confirmed with OK
    visit(darts) { throwDarts(darts); page.frageOk(); page.aufnahmeEnde(true); },   // OK does nothing without a question
    checkout(darts) { throwDarts(darts); page.frageOk(); },
    panel: (id) => s.elemente[id].textContent,
    player: (i) => page.pStat(page.runde[i]),
    // value of one box of the statistics, e.g. '170+' or 'FIRST 9'
    box(label) {
      const html = s.elemente.stHero.innerHTML + s.elemente.stZahlen.innerHTML;
      const found = html.split(`<small>${label}</small><b`)[1];
      assert.ok(found, `no box ${label} in the statistics`);
      return found.slice(found.indexOf('>') + 1, found.indexOf('</b>'));
    },
    // what the match report says about one player, and the visits it lists for him
    reported(i) {
      assert.equal(reports.length, 1, 'one report at the end of the match');
      const [report] = reports;
      return { ...report.ergebnis(report.runde[i], i),
        visits: report.aufnahmen().filter((a) => a.spieler === i).map((a) => [a.summe, a.darts, a.bust]) };
    },
    profile: (i) => JSON.parse(s.ls['tjx01.v1']).profile[i],
    // the leg overview below the comparison table: heading per set, then leg number, winner, darts and checkout per leg
    overview: () => [...s.elemente.stRang.innerHTML.matchAll(/<span>(SET \d+)<\/span>|<span class="pl">(\d+)<\/span><b data-t-aus>(\w+)<\/b><span>(\d+) DARTS<\/span><span>CHECKOUT (\d+)</g)]
      .map(([, set, ...row]) => set || row.join(' ')),
  };
}

test('x01: first 9 takes exactly the first three visits of every leg, also of a leg shorter than nine darts', opt, () => {
  const g = match({ start: 170, legs: 3, players: 1 });
  // leg 1, 13 darts: 60 + 30 + bust (0) = 90 in the first nine darts; the fourth visit (60) and the checkout do not count
  g.visit([S(20), S(20), S(20)]);
  g.visit([S(10), S(10), S(10)]);
  g.visit([T(20), T(20)]);                    // 80 left: 60, then 60 on 20 is a bust
  g.visit([S(20), S(20), S(20)]);
  assert.equal(g.panel('sVers'), 'Ø 30,0', '90 points in 9 darts after the fourth visit');
  g.checkout([D(10)]);
  // leg 2, 5 darts: 60 + 110 = 170, both visits count with the darts thrown
  g.visit([S(20), S(20), S(20)]);
  g.checkout([T(20), D(25)]);
  // leg 3, 4 darts: 130 + 40 = 170
  g.visit(TO_40);
  g.checkout([D(20)]);
  assert.equal(g.stub.spielVorbei, true);
  // (90 + 170 + 170) / (9 + 5 + 4) darts * 3 = 430 / 18 * 3 = 71.67
  assert.equal(g.box('FIRST 9'), 'Ø 71,7');
  const r = g.reported(0);
  assert.deepEqual([r.first9_punkte, r.first9_darts], [430, 18]);
  assert.deepEqual([r.darts, r.punkte], [22, 510]);
  assert.deepEqual(r.visits.slice(0, 5), [[60, 3, false], [30, 3, false], [0, 3, true], [60, 3, false], [20, 1, false]]);
});

// Each class border: the highest visit below it and the visit exactly on it. 169 cannot be thrown, 167 is the highest visit below 170.
const BORDERS = [
  [89, [T(20), S(19), S(10)], '0 · 0 · 0'],
  [90, [T(20), S(20), S(10)], '1 · 0 · 0'],
  [129, [T(20), T(19), D(6)], '1 · 0 · 0'],
  [130, [T(20), T(20), S(10)], '0 · 1 · 0'],
  [167, [T(20), T(19), D(25)], '0 · 1 · 0'],
  [170, [T(20), T(20), D(25)], '0 · 0 · 1'],
];
for (const [points, darts, classes] of BORDERS) {
  test(`x01: a visit of ${points} counts as 90+ / 130+ / 170+ = ${classes}`, opt, () => {
    const g = match({ start: 501, legs: 1, players: 1 });
    g.visit(darts);
    assert.equal(g.player(0).punkte, points, 'the darts of the case add up');
    assert.equal(g.panel('sSerie'), classes);
  });
}

test('x01: the classes of a finished match show in the statistics, the 170+ count is stored as best 180', opt, () => {
  const g = match({ start: 501, legs: 1, players: 1 });
  g.visit(OUT_170);                        // 170+
  g.visit([T(20), S(20), S(10)]);          // 90
  g.visit([T(20), S(19), S(10)]);          // 89, no class
  g.visit(TO_40);                          // 130
  g.checkout([D(11)]);                     // 501 - 479 = 22, no class
  assert.deepEqual([g.box('90+'), g.box('130+'), g.box('170+')], ['1', '1', '1']);
  assert.equal(g.profile(0).best180, 1);
  assert.deepEqual(g.reported(0).visits.map(([points]) => points), [170, 90, 89, 130, 22]);
});

const SHORT_LEG = (g) => g.checkout(OUT_170);                                          // 3 darts
const LONG_LEG = (g) => { g.visit(MISSED); g.visit(TO_40); g.checkout([D(20)]); };     // 3 + 3 + 1 = 7 darts
for (const [order, legs] of [['the short leg first', [SHORT_LEG, LONG_LEG]], ['the long leg first', [LONG_LEG, SHORT_LEG]]]) {
  test(`x01: the best leg is the one with the fewest darts, ${order}`, opt, () => {
    const g = match({ start: 170, legs: 2, players: 1 });
    legs.forEach((leg) => leg(g));
    assert.equal(g.box('BESTES LEG'), '3 DARTS');
    assert.equal(g.panel('sBest'), '3 DARTS');
    assert.equal(g.player(0).besteLeg, 3);
  });
}

test('x01: a lost leg counts neither as best leg nor for the highest checkout, but for first 9', opt, () => {
  const g = match({ start: 170, legs: 2, players: 2 });
  // leg 1, P1 starts and wins with 7 darts, checkout 40
  g.visit(MISSED); g.visit(MISSED); g.visit(TO_40); g.visit(MISSED); g.checkout([D(20)]);
  // leg 2, P2 starts and checks out 170 with 6 darts; P1 has thrown only 3 darts when he loses the leg
  g.visit(MISSED); g.visit([S(20), S(20), S(20)]); g.checkout(OUT_170);
  assert.equal(g.player(0).besteLeg, 7, 'after the lost leg');
  // leg 3, P1 starts and wins with 4 darts, checkout 40
  g.visit(TO_40); g.visit(MISSED); g.checkout([D(20)]);
  assert.equal(g.stub.spielVorbei, true);
  // first 9, P1: (170 in 7) + (60 in 3) + (170 in 4) = 400 / 14 * 3 = 85.71; P2: (0 in 6) + (170 in 6) + (0 in 3) = 170 / 15 * 3 = 34
  for (const [i, name, bestLeg, finish, first9, points, darts] of [[0, 'P1', 4, 40, 'Ø 85,7', 400, 14], [1, 'P2', 6, 170, 'Ø 34,0', 170, 15]]) {
    g.stub.statTabZeigen(name);
    assert.deepEqual([g.box('BESTES LEG'), g.box('HÖCHSTER CHECKOUT'), g.box('FIRST 9')], [`${bestLeg} DARTS`, String(finish), first9], name);
    const r = g.reported(i);
    assert.deepEqual([r.hoechstes_finish, r.first9_punkte, r.first9_darts, r.legs_gewonnen], [finish, points, darts, i === 0 ? 2 : 1], name);
    assert.equal(g.profile(i).bestCo, finish, name);
  }
  g.stub.statTabZeigen('');
  assert.deepEqual(g.overview(), ['1 P1 7 40', '2 P2 6 170', '3 P1 4 40']);
});

test('x01: the leg overview is split by set and the report counts the sets won', opt, () => {
  const g = match({ start: 170, legs: 1, sets: 2, players: 2 });
  g.checkout(OUT_170);                                                       // set 1: P1
  g.visit(MISSED); g.checkout(OUT_170);                                      // set 2: P2 starts and misses, P1 wins it
  assert.equal(g.stub.spielVorbei, true);
  g.stub.statTabZeigen('');
  assert.deepEqual(g.overview(), ['SET 1', '1 P1 3 170', 'SET 2', '1 P1 3 170']);
  assert.deepEqual([g.reported(0).sets_gewonnen, g.reported(1).sets_gewonnen], [2, 0]);
});

test('x01: every entry of the throw list keeps the position of its dart, a miss also its direction', opt, () => {
  const g = match({ start: 501, legs: 1, players: 1 });
  g.stub.dart({ n: 20, m: 3, x: 3, y: -104 });
  g.stub.dart({ n: 0, m: 0, nah: 5, x: -60, y: -180 });
  assert.deepEqual(Array.from(g.stub.sitzung().wuerfe, (w) => [w.x, w.y, w.nah]), [[3, -104, 0], [-60, -180, 5]]);
});

test('x01: the highest checkout is neither the first nor the last one of the match', opt, () => {
  const g = match({ start: 170, legs: 3, players: 1 });
  g.visit(TO_40); g.checkout([D(20)]);                        // checkout 40
  g.checkout(OUT_170);                                        // checkout 170
  g.visit([T(20), T(20), S(18)]); g.checkout([D(16)]);        // 170 - 138 = checkout 32
  assert.equal(g.box('HÖCHSTER CHECKOUT'), '170');
  assert.equal(g.reported(0).hoechstes_finish, 170);
  assert.equal(g.profile(0).bestCo, 170);
  assert.equal(g.box('LEGS GEWONNEN'), '3');
});
