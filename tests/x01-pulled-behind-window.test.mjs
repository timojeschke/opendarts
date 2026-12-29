// Darts are pulled while the statistics or the start window covers the x01 game. Back in the game nothing may be left over:
// no unseen check or bust question, no leg that waits forever, no throw that vanishes.
// The real page script runs in the stub-DOM harness (tests/seite-lauf.mjs) with a hand-driven clock, bot timer and camera states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const STEP = 100;
const BOT_TICK_MS = 200;
const END = `\n;globalThis.__T={ bmZustand, spielGehtLos, ausbullenStart, ausEingabe, ausEntschieden, statistikZeigen, korrigieren, spiel, P, pStat, neuesProfil, neuerBot, said:[], tones:0,
  get runde(){return runde}, askCorrect(){ frageKorr() }, get gesperrt(){return gesperrt}, get anwurfWartet(){return anwurfWartet}, get bullGetippt(){return bullGetippt},
  setup(profiles,bots){ D={mit:profiles.map((_,i)=>i),profile:profiles}; BOTS=bots; EINST.kam=1; EINST.anwurf='bull'; EINST.start=40; EINST.legs=3; boardDa=true; bmBasis=true; bmLetzterZeit=Date.now() },
  alive(){ bmBasis=true; bmLetzterZeit=Date.now() },
  botAims(n,m){ botWurf=()=>{ const [x,y]=mmAusFeld({n,m}); return {x,y} } },
  pressOk(){ $('btnNext').onclick() }, statsBack(){ $('stWeiter').onclick() }, newGame(){ $('stNeu').onclick() }, setupBack(){ $('setupZu').onclick() }, abort(){ $('ausAbbruch').onclick() },
  start(){ $('sLos').onclick() }, set draw(v){ EINST.anwurf=v }, get korrOffen(){return korrOffen}, stats(){ return $('stat') } };
sage=(t)=>{ __T.said.push(t) }; ton=()=>{ __T.tones++ };`;
const D20 = { segment: { number: 20, multiplier: 2 }, coords: { x: 0, y: 0.97 } };
const S20 = { segment: { number: 20, multiplier: 1 }, coords: { x: 0, y: 0.78 } };
const T20 = { segment: { number: 20, multiplier: 3 }, coords: { x: 0, y: 0.6 } };

function load({ humans = ['A', 'B'], bots = 0 } = {}) {
  let now = 1e9, id = 0;
  const timers = new Map(), ticks = [], band = {};
  class Clock extends Date { static now() { return now; } }
  const erg = element({});
  const page = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: END, elemente: { stat: element({ hidden: true }), erg, ergBand: element(band) },
    fenster: { Date: Clock, setTimeout: (f, ms) => { timers.set(++id, { f, at: now + (ms || 0) }); return id; }, clearTimeout: (i) => { timers.delete(i); },
      setInterval: (f, ms) => { if (ms === BOT_TICK_MS) ticks.push(f); return 0; } } });
  const T = page.T;
  T.setup(humans.map((n) => T.neuesProfil(n)), Array.from({ length: bots }, () => T.neuerBot(60)));
  const wait = (ms) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + STEP);
      T.alive();
      for (const [key, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now && timers.delete(key)) t.f();
      if (now % BOT_TICK_MS === 0) ticks.forEach((f) => f());
    }
  };
  const camera = (...throws) => T.bmZustand({ running: true, status: 'Throw', numThrows: throws.length, throws });
  const questionShown = () => T.gesperrt && erg.classList.contains('an') && !erg.classList.contains('raus') && /\b(ok|bust)\b/.test(band.className);
  const bandShown = () => erg.classList.contains('an') && !erg.classList.contains('raus');
  const markup = () => band.innerHTML;
  return { T, wait, camera, questionShown, bandShown, markup };
}
function started(options) {
  const s = load(options);
  s.T.spielGehtLos(0);
  return s;
}
// The human busts, then the bot checks out and has not answered its own question yet
function botCheck() {
  const s = started({ humans: ['A'], bots: 1 });
  s.T.botAims(20, 2);
  s.camera(T20); s.T.pressOk(); s.camera();
  for (let i = 0; i < 100 && !s.T.spiel().offen; i++) s.wait(STEP);
  assert.equal(s.T.spiel().offen.art, 'check');
  return s;
}
const WINDOWS = [
  { name: 'the statistics', open: (T) => T.statistikZeigen(), close: (T) => T.statsBack() },
  { name: 'the start window', open: (T) => { T.statistikZeigen(); T.newGame(); }, close: (T) => T.setupBack() },
];
const assertThrowCounts = (s) => {
  s.camera(T20);
  assert.equal(s.T.spiel().aufnahme.length, 1, 'the throw counts');
};

for (const w of WINDOWS) {
  for (const question of [{ name: 'check', dart: D20 }, { name: 'bust', dart: T20 }]) {
    for (const pulled of [true, false]) {
      test(`an open ${question.name} question is back after ${w.name}, darts ${pulled ? 'pulled' : 'still in'}, without a second call or sound`, opt, () => {
        const s = started();
        s.camera(question.dart);
        const said = s.T.said.length, tones = s.T.tones;
        w.open(s.T); if (pulled) s.camera(); s.wait(1000); w.close(s.T);
        assert.equal(s.questionShown(), true);
        assert.equal(s.T.said.length, said);
        assert.equal(s.T.tones, tones);
      });
    }
  }

  test(`a leg that waits for the takeout starts when the darts are pulled behind ${w.name}`, opt, () => {
    const s = started();
    s.camera(D20); s.T.pressOk();
    assert.equal(s.T.anwurfWartet, true);
    w.open(s.T); s.camera(); w.close(s.T);
    assert.equal(s.T.anwurfWartet, false);
    assertThrowCounts(s);
  });

  test(`a leg still waits behind ${w.name} while the darts stick`, opt, () => {
    const s = started();
    s.camera(D20); s.T.pressOk();
    w.open(s.T); w.close(s.T);
    assert.equal(s.T.anwurfWartet, true);
  });

  test(`a bot throws by itself after the darts were pulled behind ${w.name}`, opt, () => {
    const s = started({ humans: ['A'], bots: 1 });
    s.camera(D20); s.T.pressOk();
    assert.equal(s.T.P().bot, true);
    w.open(s.T); s.camera(); s.wait(5000);
    assert.equal(s.T.spiel().aufnahme.length, 0, 'nothing is thrown behind the window');
    w.close(s.T); s.wait(5000);
    assert.ok(s.T.spiel().aufnahme.length > 0, 'the bot throws');
  });

  test(`a bot answers its own check after ${w.name}`, opt, () => {
    const s = botCheck();
    w.open(s.T); s.camera(); s.wait(5000);
    assert.equal(s.T.pStat(s.T.P()).legs, 0, 'the question waits behind the window');
    w.close(s.T); s.wait(5000);
    assert.equal(s.T.pStat(s.T.P()).legs, 1, 'the bot took its leg');
  });

  test(`a held bot check is back after ${w.name}`, opt, () => {
    const s = botCheck();
    s.T.korrigieren(0, { n: 20, m: 2 }); s.T.pressOk(); s.wait(5000);
    assert.equal(s.T.spiel().offen.art, 'check', 'the bot holds after a correction');
    w.open(s.T); s.camera(); w.close(s.T);
    assert.equal(s.questionShown(), true);
  });

  test(`a game won with a tapped bull-off dart goes on after its darts were pulled behind ${w.name}`, opt, () => {
    const s = load();
    s.T.ausbullenStart(); s.wait(2500);
    s.T.ausEingabe('bull', null); s.wait(3200); s.T.ausEingabe('25', null); s.wait(12000);
    s.camera(D20); s.T.pressOk();
    assert.equal(s.T.anwurfWartet, true);
    w.open(s.T); s.camera(); w.close(s.T);
    assertThrowCounts(s);
  });
}

// The bull-off is over and "X BEGINNT" runs on its timer
function introRunning() {
  const s = load();
  s.T.ausbullenStart(); s.wait(2500);
  s.T.ausEingabe('bull', null); s.wait(3200); s.T.ausEingabe('25', null); s.wait(7000);
  assert.equal(s.T.anwurfWartet, true);
  return s;
}
// A leg is won with a camera dart; the next one waits for the takeout, which is reported behind the window
function assertWaitingLegStarts(s, w) {
  s.camera(D20); s.T.pressOk();
  assert.equal(s.T.anwurfWartet, true);
  w.open(s.T); s.camera(); w.close(s.T);
  assert.equal(s.T.anwurfWartet, false);
  assertThrowCounts(s);
}

for (const w of WINDOWS) {
  test(`${w.name} does not cut the intro short, the late bull-off dart does not count`, opt, () => {
    const s = introRunning();
    w.open(s.T); w.close(s.T);
    assert.equal(s.T.anwurfWartet, true);
    s.camera(T20);
    assert.equal(s.T.spiel().aufnahme.length, 0);
  });

  test(`after a new game without a bull-off no old intro timer holds a leg back behind ${w.name}`, opt, () => {
    const s = introRunning();
    s.T.newGame(); s.T.draw = 'reihe'; s.T.start();
    assertWaitingLegStarts(s, w);
  });

  test(`once the intro has run out no old timer holds a leg back behind ${w.name}`, opt, () => {
    const s = introRunning();
    s.wait(5000);
    assert.equal(s.T.anwurfWartet, false);
    assertWaitingLegStarts(s, w);
  });

  test(`after a cancelled bull-off no old intro timer holds a leg back behind ${w.name}`, opt, () => {
    const s = introRunning();
    s.T.newGame(); s.T.ausbullenStart(); s.T.abort(); s.T.setupBack();
    assertWaitingLegStarts(s, w);
  });

  test(`a leg that still waits shows the takeout band again after ${w.name}`, opt, () => {
    const s = started();
    s.camera(D20); s.T.pressOk();
    const band = s.markup(), said = s.T.said.length, tones = s.T.tones;
    assert.equal(s.bandShown(), true);
    w.open(s.T); w.close(s.T);
    assert.equal(s.bandShown(), true);
    assert.equal(s.markup(), band);
    assert.equal(s.T.said.length, said);
    assert.equal(s.T.tones, tones);
  });

  for (const pulled of [true, false]) {
    test(`a check made by a correction is asked after ${w.name}, darts ${pulled ? 'pulled' : 'still in'}, called once`, opt, () => {
      const s = started();
      s.camera(S20);
      s.T.korrigieren(0, { n: 20, m: 2 });
      const tones = s.T.tones;
      w.open(s.T); if (pulled) s.camera(); s.wait(1000); w.close(s.T);
      if (!s.T.spiel().offen) s.T.pressOk();
      assert.equal(s.questionShown(), true);
      assert.equal(s.T.spiel().offen.art, 'check');
      assert.equal(s.T.said.filter((t) => /game shot/i.test(t)).length, 1);
      assert.equal(s.T.tones, tones + 1);
      s.T.pressOk();
      assert.equal(s.T.pStat(s.T.runde[0]).legs, 1);
    });
  }

  test(`a question put aside for a correction is back after ${w.name}`, opt, () => {
    const s = started();
    s.camera(D20);
    const tones = s.T.tones;
    s.T.askCorrect();
    assert.equal(s.T.gesperrt, false);
    w.open(s.T); w.close(s.T);
    assert.equal(s.questionShown(), true);
    assert.equal(s.T.tones, tones);
  });

  for (const other of ['bot', 'fern']) {
    test(`a question that is not the player's to answer stays away after ${w.name}: ${other}`, opt, () => {
      const s = started();
      s.camera(D20);
      s.T.P()[other] = true;
      w.open(s.T); w.close(s.T);
      assert.equal(s.bandShown(), false);
    });
  }

  test(`a new game drops an open correction, opened by ${w.name}`, opt, () => {
    const s = started();
    s.camera(S20);
    s.T.korrigieren(0, { n: 5, m: 1 });
    w.open(s.T); w.close(s.T);
    s.T.newGame(); s.T.draw = 'reihe'; s.T.start();
    assert.equal(s.T.korrOffen, false);
  });
}

test('a new leg forgets that the last bull-off dart was tapped', opt, () => {
  const s = load();
  s.T.ausbullenStart(); s.wait(2500);
  s.T.ausEingabe('bull', null); s.wait(3200); s.T.ausEingabe('25', null); s.wait(12000);
  assert.equal(s.T.bullGetippt, true);
  s.camera(D20); s.T.pressOk();
  assert.equal(s.T.bullGetippt, false);
});

test('an open question is back when the start window closes after a cancelled bull-off', opt, () => {
  const s = started();
  s.camera(D20);
  const tones = s.T.tones;
  s.T.statistikZeigen(); s.T.newGame(); s.T.ausbullenStart(); s.camera(); s.T.abort(); s.T.setupBack();
  assert.equal(s.questionShown(), true);
  assert.equal(s.T.tones, tones);
});

test('a pending leg starts when its darts are pulled in the start window after a cancelled bull-off', opt, () => {
  const s = started();
  s.camera(D20); s.T.pressOk();
  s.T.statistikZeigen(); s.T.newGame(); s.T.ausbullenStart(); s.T.abort(); s.camera(); s.T.setupBack();
  assert.equal(s.T.anwurfWartet, false);
  assertThrowCounts(s);
});
