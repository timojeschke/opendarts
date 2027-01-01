// BACK that brings back a finishing correction decides the game (or the thrower who is out) as OK would, in every visit length.
// Input: correct the LAST dart of the visit to the finishing dart, correct it again to a miss, OK, BACK. The state is won, so somebody has to decide it.
// The real page code runs in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, wuerfe, wirf } from './spielseiten-korrektur-hilfe.mjs';
import { neuesSpiel, setze } from './cricket-seite.mjs';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const MISS = { n: 0, m: 0, x: 0, y: 0 };
const misses = (n) => Array.from({ length: n }, () => ({ ...MISS }));

// Each builder returns the page, the darts before the last one, the finishing dart and the check of the decision.
const BAUER = {
  atc() {
    const x = start('atc'), letzte = x.T.GS.folge.length - 1;
    x.T.runde[0].s.pos = letzte;   // the seat stands on the last target
    const ziel = x.T.GS.folge[letzte];
    return { ...x, davor: misses, fin: { n: ziel, m: ziel === 25 ? 2 : 1, x: 0, y: 0 }, entschieden: () => x.T.sieger === x.T.runde[0] };
  },
  killer() {   // three seats; seat 0 is a killer, seat 1 is out, seat 2 has one life left on the 3
    const x = start('killer', { bots: 1 });
    const [p, aus, letzter] = x.T.runde;
    Object.assign(p, { zahl: 17, killer: true, leben: 3, treffer: 3 });
    Object.assign(aus, { raus: true, leben: 0 });
    Object.assign(letzter, { zahl: 3, leben: 1 });
    return { ...x, davor: misses, fin: { n: 3, m: 1, x: 0, y: 0 }, entschieden: () => x.T.sieger === p };
  },
  shanghai() {   // only the third dart can finish: single, double and triple of the target in one visit
    const x = start('shanghai'), r = x.T.GS.runde;
    return { ...x, davor: () => [{ n: r, m: 1, x: 0, y: 0 }, { n: r, m: 2, x: 0, y: 0 }], fin: { n: r, m: 3, x: 0, y: 0 }, nurDrei: true, entschieden: () => x.T.sieger === x.T.runde[0] };
  },
  cricket() {   // the seat needs only the 20 and has the points
    const s = neuesSpiel(2, 'standard'), T = s.T;
    setze(T.runde[0], { offen: [20], punkte: 0 });
    return { s, T, davor: misses, fin: { n: 20, m: 3, x: 0, y: 0 }, entschieden: () => T.sieger === T.runde[0] };
  },
};

for (const [page, bau] of Object.entries(BAUER)) {
  for (const k of page === 'shanghai' ? [3] : [1, 2, 3]) {
    test(`${page}: BACK to a finishing correction decides the game as OK does, visit of ${k} dart(s)`, opt, () => {
      const { s, T, davor, fin, entschieden } = bau();
      wirf(T, ...davor(k - 1), MISS);
      const wuerfeVorher = wuerfe(T);
      T.korrigieren(k - 1, { ...fin });
      T.korrigieren(k - 1, { ...MISS });
      s.klick('btnNext');
      assert.ok(!entschieden(), 'the finish is gone after the second correction');
      s.klick('btnUndo');
      if (page !== 'cricket') {   // the winning dart of a player asks before it decides
        assert.ok(!entschieden(), 'BACK brings the question back');
        s.klick('btnNext');
      }
      assert.ok(entschieden(), 'BACK to the finishing correction decides the game');
      assert.equal(wuerfe(T), wuerfeVorher, 'no dart was added, none lost');
      assert.equal(T.G.aufnahme.length, k);
      const nachher = JSON.stringify(T.runde.map((p) => [p.punkte, p.leben, p.s && p.s.punkte, p.s && p.s.darts]));
      s.klick('btnUndo');
      assert.ok(entschieden(), 'a further BACK does not undo a decided game');
      assert.equal(JSON.stringify(T.runde.map((p) => [p.punkte, p.leben, p.s && p.s.punkte, p.s && p.s.darts])), nachher);
    });
  }
}

test('killer: a thrower who is out by a correction that BACK brings back ends his visit and does not play on', opt, () => {
  const { s, T } = start('killer', { bots: 2 });
  const p = T.runde[0];
  Object.assign(p, { zahl: 17, killer: true, leben: 1, treffer: 3 });
  T.runde[1].zahl = 3; T.runde[2].zahl = 4;
  const lebenAndere = T.runde.slice(1).map((q) => q.leben);
  wirf(T, MISS, MISS, MISS);
  const wuerfeVorher = wuerfe(T);
  T.korrigieren(2, { n: 17, m: 1, x: 0, y: 0 });
  T.korrigieren(2, { ...MISS });
  s.klick('btnNext');
  assert.equal(p.raus, false);
  s.klick('btnUndo');
  assert.equal(p.raus, true, 'the thrower is out again');
  assert.ok(T.gesperrt, 'the pause of a thrower who is out is running');
  T.dart({ n: 3, m: 1, x: 0, y: 0 });   // a dart during the pause does nothing
  assert.equal(wuerfe(T), wuerfeVorher);
  s.timer.filter((x) => !x.aus).forEach((x) => x.f());
  assert.equal(T.dranIdx, 1, 'the next seat is up');
  assert.deepEqual(T.runde.slice(1).map((q) => q.leben), lebenAndere, 'no life was taken by a dart after the finish');
});

// Baseball decides only at the end of a round, never inside a visit: there is nothing for BACK to decide. The last visit of the game after two corrections ends the game with OK, BACK then does nothing.
test('baseball: the last visit with two corrections ends the game with OK, BACK afterwards changes nothing', opt, () => {
  const { s, T } = start('baseball');
  if (T.runde[T.runde.length - 1].bot) T.runde.reverse();
  T.dranIdx = T.runde.length - 1;
  T.GS.inning = T.EINST.innings; T.runde[0].s.total = 7;   // clearly ahead: the game ends after this round
  wirf(T, MISS, MISS, MISS);
  T.korrigieren(2, { n: 5, m: 1, x: 0, y: 0 });
  T.korrigieren(2, { ...MISS });
  s.klick('btnNext');   // OK of the correction
  s.klick('btnNext');   // OK of the visit
  assert.equal(T.sieger, T.runde[0], 'OK ends the game');
  const stand = JSON.stringify(T.stand());
  s.klick('btnUndo');
  assert.equal(JSON.stringify(T.stand()), stand, 'a decided game cannot be taken back');
  assert.equal(T.sieger, T.runde[0]);
});

// x01 keeps a snapshot before every input, with the open check question in it: BACK to a finishing correction shows the question again and nothing is left undecided.
test('x01 (121): the last dart corrected to the finish and again to a miss, OK, BACK: the checkout question is open again', opt, () => {
  const ende = `\n;globalThis.__T={ dart, frageOk, frageKorr, korrigieren, zurueck, spiel, sitzung };`;
  const s = ladeSeite({ datei: '121.html', pfad: '/121', ende, elemente: { stat: element({ hidden: true }) },
    fenster: { CALLER: { sage() {}, einbauen() {} }, Math: Object.assign(Object.create(Math), { random: () => 0.1 }) } });
  assert.ok(s.klick('sLos'));
  const T = s.T;
  T.dart({ n: 20, m: 3 }); T.dart({ n: 11, m: 1 }); T.dart({ n: 0, m: 0 });   // 121 = T20 + S11 + bull, the last dart missed
  T.korrigieren(2, { n: 25, m: 2 });
  s.klick('btnNext');
  assert.equal(T.spiel().offen.art, 'check', 'the finishing correction asks for the check');
  T.frageKorr(); T.korrigieren(2, { n: 0, m: 0 });
  s.klick('btnNext');
  assert.equal(T.spiel().offen, null, 'the finish is gone');
  T.zurueck();
  assert.equal(T.spiel().offen && T.spiel().offen.art, 'check', 'BACK to the finishing correction: the question decides it');
  s.klick('btnNext');
  assert.equal(T.sitzung().checks, 1);
});

test('atc: BACK in a bot visit that brings back the finishing correction decides the game and shows no bot pause', opt, () => {
  const { s, T } = start('atc');
  const bot = T.runde[1];
  T.dranIdx = 1;
  bot.s.pos = T.GS.folge.length - 1;
  const ziel = T.GS.folge[T.GS.folge.length - 1];
  T.dart({ ...MISS }, true);
  T.korrigieren(0, { n: ziel, m: ziel === 25 ? 2 : 1, x: 0, y: 0 });
  T.korrigieren(0, { ...MISS });
  s.klick('btnNext');
  s.klick('btnUndo');
  assert.equal(T.sieger, bot, 'the bot has won');
  assert.equal(T.botHalt, false, 'no bot pause after the win');
});
