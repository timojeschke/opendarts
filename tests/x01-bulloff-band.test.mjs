// Bull-off bands on x01: how long they stay and that no throw gets lost behind a longer band.
// The real page script runs in the stub-DOM harness (tests/seite-lauf.mjs) with a hand-driven clock and camera states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const STEP = 100;
const PAD_SCRIPT = readFileSync(new URL('../assets/eingabe-pad.js', import.meta.url), 'utf8');
const END = `\n;sage=(t)=>{ __T.said.push(t) };\nglobalThis.__T={ said:[], bmZustand, spielGehtLos, ausbullenStart, ausEingabe, ausEntschieden, neuesLeg, bmUebernehmen, neuesProfil, neuerBot, spiel, P,
  get AB(){return AB}, get EINST(){return EINST}, get kamWuerfe(){return kamWuerfe}, get anwurfWartet(){return anwurfWartet},
  setup(profiles,bots){ D={mit:profiles.map((_,i)=>i),profile:profiles}; BOTS=bots; EINST.kam=1; EINST.anwurf='bull'; boardDa=true; bmBasis=true; bmLetzterZeit=Date.now() },
  alive(){ bmBasis=true; bmLetzterZeit=Date.now() }, lose(){ bmBasis=false },
  abort(){ $('ausAbbruch').onclick() }, back(){ $('btnUndo').onclick() }, tapDart(){ dart({ n:20, m:3 }) },
  openSetup(){ $('setup').classList.add('an') }, closeSetup(){ $('setup').classList.remove('an') }, tapBand(){ $('erg').onclick({ target:{ closest:()=>null } }) }, busy(){ window.bmBelegt=()=>true }, botThrows(x){ botWurf=()=>({ x, y:0 }) }, tap(n,m){ dart({ n, m }) }, ownDetection(){ bmEigen=true } };`;
const BULL = { segment: { number: 25, multiplier: 2 }, coords: { x: 0, y: 0 } };
const OUTER = { segment: { number: 25, multiplier: 1 }, coords: { x: 0.05, y: 0 } };
const T20 = { segment: { number: 20, multiplier: 3 }, coords: { x: 0, y: 0.6 } };

function load({ humans = ['A', 'B'], bots = 0, window: extra = {}, elements = {} } = {}) {
  let now = 1e9, id = 0, connected = true, skew = 0;
  const timers = new Map(), band = {};
  class Clock extends Date { static now() { return now + skew; } }
  const erg = element({});
  const page = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: END, elemente: { stat: element({ hidden: true }), erg, ergBand: element(band), ...elements },
    fenster: { Date: Clock, setTimeout: (f, ms) => { timers.set(++id, { f, at: now + (ms || 0) }); return id; }, clearTimeout: (i) => { timers.delete(i); }, ...extra } });
  const T = page.T;
  T.setup(humans.map((n) => T.neuesProfil(n)), Array.from({ length: bots }, () => T.neuerBot(60)));
  const wait = (ms) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + STEP);
      if (connected) T.alive();
      for (const [key, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now && timers.delete(key)) t.f();
    }
  };
  const camera = (...throws) => T.bmZustand({ running: true, status: 'Throw', numThrows: throws.length, throws });
  const shown = () => erg.classList.contains('an') && !erg.classList.contains('raus');
  const disconnect = () => { connected = false; T.lose(); };
  const takingOut = () => T.bmZustand({ running: true, status: 'Takeout in progress', numThrows: 0, throws: [] });
  const clockBack = (ms) => { skew -= ms; };
  return { page, T, wait, camera, takingOut, clockBack, shown, disconnect, band, phase: () => T.AB && T.AB.phase, results: () => (T.AB ? T.AB.w.length : 0) };
}
// Bull-off running, intro over, the first player has thrown a bull into the camera
function thrown(options) {
  const s = load(options);
  s.T.ausbullenStart(); s.wait(2500);
  s.camera(BULL);
  assert.equal(s.phase(), 'erg');
  return s;
}
const resultShown = (s) => { assert.equal(s.shown(), true, 'band visible'); assert.match(s.band.innerHTML, /HAT BULL GEWORFEN/); };

test('the intro band lasts 2.5 s', opt, () => {
  const s = load();
  s.T.ausbullenStart();
  s.wait(2200); assert.equal(s.shown(), true);   // the last 260 ms are the sweep out
  s.wait(200); assert.equal(s.phase(), 'intro');
  s.wait(100); assert.equal(s.phase(), 'wirft');
});

test('the result band of a camera throw stays as long as the dart sticks', opt, () => {
  const s = thrown();
  s.wait(3000); resultShown(s);
  s.wait(60000); resultShown(s);
  s.camera();
  assert.equal(s.phase(), 'wirft', 'pulled after the minimum time: the next player at once');
});

test('pulling early leaves the result band up for the minimum of 3.2 s', opt, () => {
  const s = thrown();
  s.wait(500); s.camera();
  s.wait(2600); resultShown(s); assert.equal(s.phase(), 'erg');
  s.wait(100); assert.equal(s.phase(), 'wirft');
});

test('a throw during the minimum time goes on at once and counts once', opt, () => {
  const s = thrown();
  s.wait(500); s.camera(); s.wait(500);
  s.camera(OUTER);
  assert.equal(s.results(), 2, 'both throws counted');
  s.camera(OUTER); assert.equal(s.results(), 2, 'the same state again counts nothing');
});

test('a lost connection within the minimum time does not hang the bull-off', opt, () => {
  const s = thrown();
  s.wait(500); s.disconnect();
  s.wait(2600); assert.equal(s.phase(), 'erg');
  s.wait(600); assert.equal(s.phase(), 'wirft');
});

test('a bot does not overwrite the result band of the human before the minimum time', opt, () => {
  const s = thrown({ humans: ['A'], bots: 1 });
  s.wait(500); s.camera();
  s.wait(2600); resultShown(s); assert.equal(s.results(), 1);
  s.wait(100 + 900); assert.equal(s.results(), 2, 'then the bot throws');
});

test('a tapped result, the tie band and the winner band have their own durations', opt, () => {
  const s = load();
  s.T.ausbullenStart(); s.wait(2500);
  s.T.ausEingabe('bull', null); s.wait(3100); assert.equal(s.phase(), 'erg'); s.wait(100); assert.equal(s.phase(), 'wirft');
  s.T.ausEingabe('bull', null); s.wait(3200); assert.equal(s.phase(), 'gleich');
  s.wait(3700); assert.equal(s.shown(), true); s.wait(200); assert.equal(s.phase(), 'gleich'); s.wait(100); assert.equal(s.phase(), 'wirft');
  s.T.ausEingabe('bull', null); s.wait(3200); s.T.ausEingabe('25', null); s.wait(3200); assert.equal(s.phase(), 'sieg');
  s.wait(3100); assert.equal(s.phase(), 'sieg'); s.wait(100); assert.equal(s.phase(), null, 'the game starts');
  assert.equal(s.T.anwurfWartet, true);
  s.wait(3200); assert.equal(s.shown(), true); s.wait(200); assert.equal(s.T.anwurfWartet, true);
  s.wait(100); assert.equal(s.T.anwurfWartet, false, '"X BEGINNT" lasts 3.5 s');
});

// Both darts pulled, the winner band "FÄNGT AN" is up
function won(options) {
  const s = thrown(options);
  s.camera(); s.wait(3200);
  if (s.phase() === 'wirft') { s.camera(OUTER); s.camera(); s.wait(3200); }
  assert.equal(s.phase(), 'sieg');
  return s;
}

test('a camera throw during the winner band starts the game and counts once', opt, () => {
  const s = won();
  s.wait(1000); s.camera(T20);
  assert.equal(s.T.AB, null);
  assert.equal(s.T.spiel().aufnahme.length, 1);
  s.camera(T20); assert.equal(s.T.spiel().aufnahme.length, 1);
  s.wait(10000); assert.equal(s.T.spiel().aufnahme.length, 1, 'no second game start');
});

test('a camera throw during "X BEGINNT" starts the game and counts once', opt, () => {
  const s = won();
  s.wait(3200); assert.equal(s.T.anwurfWartet, true);
  s.wait(1000); s.camera(T20);
  assert.equal(s.T.anwurfWartet, false);
  assert.equal(s.T.spiel().aufnahme.length, 1);
  s.camera(T20); assert.equal(s.T.spiel().aufnahme.length, 1);
});

test('a camera throw during the winner band of a bot does not cut the band', opt, () => {
  const s = load({ humans: ['A'], bots: 1 });
  s.T.ausbullenStart();
  s.T.ausEntschieden(1, '');
  s.camera(T20);
  assert.equal(s.phase(), 'sieg');
});

test('when a bot begins, a stray camera throw neither cuts its bands nor counts', opt, () => {
  const s = load({ humans: ['A'], bots: 1 });
  s.T.spielGehtLos(1, true);
  assert.equal(s.T.P().bot, true);
  s.camera(T20);
  assert.equal(s.T.anwurfWartet, true, 'the band stays');
  assert.equal(s.T.spiel().aufnahme.length, 0);
});

// A hand in front of the board reports "Takeout in progress" with no throws while the dart still sticks
test('a takeout still in progress does not end the result band', opt, () => {
  const s = thrown();
  s.wait(1000); s.takingOut();
  s.wait(3000); resultShown(s); assert.equal(s.phase(), 'erg');
  s.camera(BULL); assert.equal(s.results(), 1);
  s.camera(); assert.equal(s.phase(), 'wirft', 'the finished takeout counts');
});

test('a takeout that stays in progress does not hang the bull-off', opt, () => {
  const s = thrown();
  s.takingOut(); s.wait(5100);
  assert.equal(s.phase(), 'wirft');
});

// The winner has been settled while the bull darts still stick: "X BEGINNT" waits for the takeout
function startingWithDartsIn(options) {
  const s = thrown(options);
  s.T.ausEntschieden(0, ''); s.wait(3200);
  assert.equal(s.T.anwurfWartet, true);
  return s;
}

test('a takeout still in progress during "X BEGINNT" does not turn the bull dart into the first dart', opt, () => {
  const s = startingWithDartsIn();
  s.takingOut(); assert.equal(s.T.anwurfWartet, true);
  s.camera(BULL); assert.equal(s.T.spiel().aufnahme.length, 0);
  s.wait(3500); s.camera(); assert.equal(s.T.anwurfWartet, false);
});

test('a takeout that stays in progress during "X BEGINNT" still starts the game', opt, () => {
  const s = startingWithDartsIn();
  s.takingOut(); s.wait(5100);
  assert.equal(s.T.anwurfWartet, false);
  assert.equal(s.T.spiel().aufnahme.length, 0);
});

test('a further camera throw while the bull darts stick does not start the game', opt, () => {
  const s = startingWithDartsIn();
  s.camera(BULL, T20);
  assert.equal(s.T.anwurfWartet, true);
  assert.equal(s.T.spiel().aufnahme.length, 0);
});

// Both throws tapped, so the camera may still report the winning dart late
function tappedWinner(options) {
  const s = load(options);
  s.T.ausbullenStart(); s.wait(2500);
  s.T.ausEingabe('bull', null); s.wait(3200); s.T.ausEingabe('25', null); s.wait(3200);
  assert.equal(s.phase(), 'sieg');
  return s;
}

test('a late camera report of a tapped dart during the winner band is not the first dart', opt, () => {
  const s = tappedWinner();
  s.wait(100); s.camera(BULL);
  assert.equal(s.phase(), 'sieg');
  s.wait(3100); assert.equal(s.T.spiel().aufnahme.length, 0);
  s.wait(3500); s.camera(); assert.equal(s.T.anwurfWartet, false, 'the game starts after the takeout');
});

test('a late camera report of a tapped dart during "X BEGINNT" is not the first dart', opt, () => {
  const s = tappedWinner();
  s.wait(3300); s.camera(BULL);
  assert.equal(s.T.anwurfWartet, true);
  s.wait(3500); assert.equal(s.T.anwurfWartet, false, 'the game starts without a takeout');
  s.camera(BULL); assert.equal(s.T.spiel().aufnahme.length, 0);
});

test('a hand at the board after a late camera report does not turn the bull dart into the first dart', opt, () => {
  const s = tappedWinner();
  s.wait(3300); s.camera(BULL); s.takingOut();
  assert.equal(s.T.anwurfWartet, true, 'the hand is not yet a takeout');
  s.camera(BULL); assert.equal(s.T.spiel().aufnahme.length, 0);
  s.takingOut(); s.wait(3500); assert.equal(s.T.anwurfWartet, false, 'the game still starts');
});

test('a camera report without any throw leaves the winner band up', opt, () => {
  const s = load();
  s.T.ausbullenStart(); s.T.ausEntschieden(0, '');
  s.camera();
  assert.equal(s.phase(), 'sieg');
});

test('a dart already counted during the bull-off does not end the winner band', opt, () => {
  const s = thrown();
  s.T.ausEntschieden(0, '');
  s.camera(BULL);
  assert.equal(s.phase(), 'sieg');
});

test('a camera throw during calibration or a dialog leaves the winner band up', opt, () => {
  const s = load();
  s.T.ausbullenStart(); s.T.ausEntschieden(0, '');
  s.T.busy(); s.camera(T20);
  assert.equal(s.phase(), 'sieg');
});

// The human throws first, the bot throws last; its result band is still up
function botThrewLast(humanThrow, botDistance) {
  const s = load({ humans: ['A'], bots: 1 });
  s.T.botThrows(botDistance);
  s.T.ausbullenStart(); s.wait(2500);
  humanThrow(s); s.wait(3200); s.wait(1000);
  assert.equal(s.results(), 2);
  assert.equal(s.phase(), 'erg');
  return s;
}
const byCamera = (dart) => (s) => { s.camera(dart); s.camera(); };

test('a throw of the settled human winner during the bot result band starts the game and counts', opt, () => {
  const s = botThrewLast(byCamera(BULL), 100);
  s.camera(T20);
  assert.equal(s.T.AB, null);
  assert.equal(s.T.spiel().aufnahme.length, 1);
});

test('a human throw during the result band of a winning bot does not start the game', opt, () => {
  const s = botThrewLast(byCamera(T20), 0);
  s.camera(T20);
  assert.equal(s.phase(), 'erg');
});

test('a late camera report of a tapped dart during the bot result band is not the first dart', opt, () => {
  const s = botThrewLast((t) => t.T.ausEingabe('bull', null), 100);
  s.camera(BULL);
  assert.equal(s.phase(), 'erg');
});

test('a clock set back does not stretch the result band', opt, () => {
  const s = thrown();
  s.clockBack(3600000); s.camera();
  s.wait(3300);
  assert.equal(s.phase(), 'wirft');
});

test('a new bull-off drops the pending game start of the one before', opt, () => {
  const s = load();
  s.T.spielGehtLos(0, true); s.wait(2000);
  s.T.ausbullenStart(); s.wait(1600);
  assert.equal(s.T.anwurfWartet, false);
  assert.equal(s.shown(), true, 'the intro band stays');
});

test('at the start of a later leg the first takeout report starts it, as it did before', opt, () => {
  const s = startingWithDartsIn();
  s.camera(); s.camera(T20);
  s.T.neuesLeg(0); assert.equal(s.T.anwurfWartet, true);
  s.takingOut(); assert.equal(s.T.anwurfWartet, false);
});

// The camera saw the dart but could not read it, so it is tapped while the camera has already counted it
const UNREAD = { segment: { number: 20, multiplier: 3 } };
function tappedAfterCameraSawIt() {
  const s = load();
  s.T.ausbullenStart(); s.wait(2500);
  s.camera(OUTER); s.camera(); s.wait(3200);
  s.camera(UNREAD); s.T.ausEingabe('bull', null); s.camera(); s.wait(3200);
  assert.equal(s.phase(), 'sieg');
  return s;
}

test('after an unread dart was tapped, a throw during the winner band counts', opt, () => {
  const s = tappedAfterCameraSawIt();
  s.camera(T20);
  assert.equal(s.T.spiel().aufnahme.length, 1);
});

test('after an unread dart was tapped, a throw during "X BEGINNT" counts', opt, () => {
  const s = tappedAfterCameraSawIt();
  s.wait(3300); assert.equal(s.T.anwurfWartet, true);
  s.camera(T20);
  assert.equal(s.T.spiel().aufnahme.length, 1);
});

test('a takeout in progress right after a reconnect does not hang the bull-off', opt, () => {
  const s = thrown();
  s.disconnect(); s.T.alive(); s.T.lose();
  s.T.bmUebernehmen({ running: true, status: 'Takeout in progress', numThrows: 0, throws: [] });
  s.wait(5100);
  assert.equal(s.phase(), 'wirft');
});

// A new bull-off is started from the setup window, which is still open when it gets cancelled
function cancelRestart(s, meanwhile = () => {}) { s.T.openSetup(); s.T.ausbullenStart(); meanwhile(); s.T.abort(); }
const pullDarts = (s) => () => s.camera();

test('after a cancelled bull-off the old game counts again once its darts were pulled', opt, () => {
  const s = startingWithDartsIn();
  cancelRestart(s, pullDarts(s));
  assert.equal(s.T.anwurfWartet, false);
  s.T.closeSetup(); s.camera(T20);
  assert.equal(s.T.spiel().aufnahme.length, 1);
});

test('after a cancelled bull-off a bot of the old game no longer waits for the start', opt, () => {
  const s = thrown({ humans: ['A'], bots: 1 });
  s.T.ausEntschieden(1, ''); s.wait(3200);
  assert.equal(s.T.P().bot, true); assert.equal(s.T.anwurfWartet, true);
  cancelRestart(s, pullDarts(s));
  assert.equal(s.T.anwurfWartet, false);   // the bot timer stays off while the start waits
});

test('after a cancelled bull-off a game won with a tapped dart counts again', opt, () => {
  const s = tappedWinner();
  s.camera(BULL); s.wait(3200);
  assert.equal(s.T.anwurfWartet, true);
  cancelRestart(s, pullDarts(s));
  s.T.closeSetup(); s.camera(T20);
  assert.equal(s.T.spiel().aufnahme.length, 1);
});

test('after a cancelled bull-off the old game still waits while its darts stick', opt, () => {
  const s = startingWithDartsIn();
  cancelRestart(s);
  assert.equal(s.T.anwurfWartet, true, 'the start still waits');
  s.T.closeSetup(); s.camera(BULL, T20);
  assert.equal(s.T.spiel().aufnahme.length, 0);
  s.camera(); s.camera(T20);
  assert.equal(s.T.spiel().aufnahme.length, 1);
});

test('a cancelled bull-off leaves a running visit with tapped darts alone', opt, () => {
  const s = startingWithDartsIn();
  s.wait(3500); s.camera(); s.T.tapDart();
  cancelRestart(s);
  assert.equal(s.T.spiel().aufnahme.length, 1);
});

test('a cancelled bull-off starts the pending game when a reconnect already reported its darts pulled', opt, () => {
  const s = startingWithDartsIn();
  cancelRestart(s, () => { s.T.lose(); s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 0, throws: [] }); });
  assert.equal(s.T.anwurfWartet, false);
  s.T.closeSetup(); s.camera(T20);
  assert.equal(s.T.spiel().aufnahme.length, 1);
});

test('a tap on the band of a new bull-off does not start the pending game', opt, () => {
  const s = startingWithDartsIn();
  s.T.openSetup(); s.T.ausbullenStart(); s.wait(2500);
  s.T.tapBand();
  assert.equal(s.T.anwurfWartet, true);
  assert.equal(s.phase(), 'wirft'); assert.equal(s.shown(), true);
});

test('once the game runs, a takeout report ends a full visit at once', opt, () => {
  const s = startingWithDartsIn();
  s.camera(); s.camera(T20, T20, T20);
  s.takingOut();
  assert.equal(s.T.kamWuerfe, 0);
});

// "X BEGINNT" lasts 3.5 s also when the bull darts are pulled earlier; startingWithDartsIn() returns as the band appears
const assertStartWaits = (s) => {
  assert.equal(s.T.anwurfWartet, true, 'the game has not started');
  assert.equal(s.shown(), true, 'band visible');
  assert.match(s.band.innerHTML, /beginnt/);
};
function pulledEarly() {
  const s = startingWithDartsIn();
  s.wait(500); s.camera();
  return s;
}

test('pulling the bull darts early leaves "X BEGINNT" up for its minimum of 3.5 s', opt, () => {
  const s = pulledEarly();
  s.wait(2900); assertStartWaits(s);
  s.wait(100); assert.equal(s.T.anwurfWartet, false);
});

test('pulling the bull darts after the minimum time starts the game at once', opt, () => {
  const s = startingWithDartsIn();
  s.wait(3500); assertStartWaits(s);
  s.camera(); assert.equal(s.T.anwurfWartet, false);
});

for (const [name, prepare] of [
  ['the bull-off was thrown into the camera', () => pulledEarly()],
  ['the bull-off was tapped and the camera reported the winning dart late', () => {
    const s = tappedWinner();
    s.wait(100); s.camera(BULL); s.wait(3100); s.wait(500); s.camera();
    return s;
  }],
]) {
  test(`a dart in the rest of the minimum time starts the game and counts once, when ${name}`, opt, () => {
    const s = prepare();
    assertStartWaits(s);
    s.camera(T20);
    assert.equal(s.T.anwurfWartet, false);
    s.camera(T20); s.wait(4000);
    assert.equal(s.T.spiel().aufnahme.length, 1);
  });
}

test('OK during the rest of the minimum time starts the game at once', opt, () => {
  const s = pulledEarly();
  assertStartWaits(s);
  s.T.tapBand();
  assert.equal(s.T.anwurfWartet, false);
});

test('a camera that reports the bull darts only after "X BEGINNT" appeared keeps its minimum of 3.5 s', opt, () => {
  const s = tappedWinner();
  s.wait(3200); assertStartWaits(s);   // tapped result: no dart is reported yet, the band has just appeared
  s.wait(100); s.camera(BULL);
  s.wait(500); s.camera();
  s.wait(2000); assertStartWaits(s);
  s.wait(800); assert.equal(s.T.anwurfWartet, true, 'the game has not started');
  s.wait(100); assert.equal(s.T.anwurfWartet, false);
});

test('BACK in the rest of the minimum time keeps the band up until the game starts', opt, () => {
  const s = pulledEarly();
  s.T.back();
  assertStartWaits(s);
  s.wait(3000); assert.equal(s.T.anwurfWartet, false);
});

test('a clock set back does not stretch "X BEGINNT"', opt, () => {
  const s = startingWithDartsIn();
  s.clockBack(3600000); s.camera(); assertStartWaits(s);
  s.wait(3500); assert.equal(s.T.anwurfWartet, false);
});

test('a new game in the rest of the minimum time is not started by the old timer', opt, () => {
  const s = pulledEarly();
  assertStartWaits(s);
  s.wait(500); s.T.spielGehtLos(0, true);   // no dart sticks in the new game: its band has its own 3.5 s
  s.wait(3000); assertStartWaits(s);
  s.wait(400); assert.equal(s.T.anwurfWartet, true);
  s.wait(100); assert.equal(s.T.anwurfWartet, false);
});

test('a second pull before a bot begins leaves no timer behind for the next game', opt, () => {
  const s = thrown({ humans: ['A'], bots: 1 });
  s.T.ausEntschieden(1, ''); s.wait(3200);
  s.camera(); s.camera(T20); s.camera();   // a stray dart and its takeout while the bot still waits
  assertStartWaits(s);
  s.wait(500); s.T.spielGehtLos(0, true);
  s.wait(3100); assertStartWaits(s);
});

test('a new bull-off in the rest of the minimum time drops the old start', opt, () => {
  const s = pulledEarly();
  assertStartWaits(s);
  s.T.ausbullenStart(); s.wait(3100);
  assert.equal(s.T.anwurfWartet, false);
  assert.equal(s.phase(), 'wirft', 'the bull-off runs, not the old game');
});

// stands in for assets/spielstand.js: hands the page's own state back to its own restore
function gameSaveStub() {
  const kept = {};
  kept.GameSave = { saver: (page, fingerprint, running, state) => { kept.state = state; return () => {}; },
    resume: (page, fingerprint, shape, { restore }) => { kept.restore = restore; }, clear() {}, clearOnLeave() {},
    pick: (from, keys) => Object.fromEntries(keys.filter((k) => k in from).map((k) => [k, from[k]])) };
  return kept;
}

test('a saved game loaded in the rest of the minimum time is not started by the old timer', opt, () => {
  const kept = gameSaveStub();
  const s = startingWithDartsIn({ window: { GameSave: kept.GameSave } });
  s.wait(500); s.camera(); assertStartWaits(s);
  kept.restore(structuredClone(kept.state()));
  assert.equal(s.T.anwurfWartet, false);
  s.wait(5000);
  assert.equal(s.shown(), false, 'no band and no start of the old game');
});

// ---------- tapped input and the call "Game on!" in the rest of the minimum time ----------
// a board that reports every click as the middle of the single 20
function board() {
  const listeners = {};
  const point = { matrixTransform: () => ({ x: 0, y: -135 }) };
  const svg = element({ addEventListener: (type, fn) => { listeners[type] = fn; }, createSVGPoint: () => point, getScreenCTM: () => ({ inverse: () => ({}) }) });
  return { elements: { board: svg }, click: () => listeners.click({ clientX: 0, clientY: 0 }) };
}
// The phone number pad (assets/eingabe-pad.js) runs inside the page; only its own few elements are stubbed.
function padKey({ page }, n) {
  const made = [];
  const node = () => {
    const el = { dataset: {}, listeners: {}, classList: { toggle() {} }, setAttribute() {}, appendChild() {}, append() {},
      addEventListener: (type, fn) => { el.listeners[type] = fn; }, querySelector: () => node(), querySelectorAll: () => [] };
    made.push(el);
    return el;
  };
  const stage = node();
  const field = Object.assign(node(), { querySelector: (q) => (q === ':scope > .buehne' ? stage : null) });
  const document = { querySelector: () => field, getElementById: (id) => (id === 'board' ? node() : null), createElement: node };
  vm.runInContext(`(document) => {${PAD_SCRIPT}}`, page.fenster)(document);
  made.find((el) => el.className === 'b-num').listeners.click({ target: { closest: () => ({ dataset: { n: String(n) } }) } });
}
const pressMiss = ({ page }) => page.klick('btnMiss');
const INPUTS = {
  'the MISS button': pressMiss,
  'the MISS key': ({ page }) => page.taste('m'),
  'a tap on the board': (s, b) => b.click(),
  'a key of the number pad': (s) => padKey(s, 20),
};
const darts = (s) => s.T.spiel().aufnahme.length;
const gameOnCalls = (s) => s.T.said.filter((t) => t === 'Game on!').length;

for (const [name, input] of Object.entries(INPUTS)) {
  test(`${name} in the rest of the minimum time starts the game and counts once`, opt, () => {
    const b = board(), s = startingWithDartsIn({ elements: b.elements });
    s.wait(500); s.camera(); assertStartWaits(s);
    input(s, b);
    assert.equal(s.T.anwurfWartet, false);
    assert.equal(darts(s), 1);
    s.wait(5000);
    assert.equal(darts(s), 1);
    assert.equal(gameOnCalls(s), 1);
  });

  test(`${name} while the bull darts stick neither starts the game nor counts`, opt, () => {
    const b = board(), s = startingWithDartsIn({ elements: b.elements });
    input(s, b);
    assert.equal(s.T.anwurfWartet, true);
    assert.equal(darts(s), 0);
  });

  test(`${name} while a bull dart reported late still sticks counts only after the pull`, opt, () => {
    const b = board(), s = tappedWinner({ elements: b.elements });
    s.wait(3300); s.camera(BULL);
    input(s, b);
    assertStartWaits(s);
    assert.equal(darts(s), 0);
    s.camera();
    input(s, b);
    assert.equal(s.T.anwurfWartet, false);
    assert.equal(darts(s), 1, 'the visit of the same player is still open');
    assert.equal(gameOnCalls(s), 1);
  });
}

test('a tap counts at once when the camera is switched off while a bull dart sticks', opt, () => {
  const b = board(), s = tappedWinner({ elements: b.elements });
  s.wait(3300); s.camera(BULL);
  s.T.EINST.kam = 0;
  pressMiss(s);
  assert.equal(s.T.anwurfWartet, false);
  assert.equal(darts(s), 1);
});

test('the MISS button counts in "X BEGINNT" without any dart in the board', opt, () => {
  const s = load();
  s.T.spielGehtLos(0, true);
  pressMiss(s);
  assert.equal(s.T.anwurfWartet, false);
  assert.equal(darts(s), 1);
});

for (const [name, block] of [
  ['a bot begins', (s) => { s.T.spielGehtLos(1, true); }],
  ['an online opponent begins', (s) => { s.T.spielGehtLos(0, true); s.T.P().fern = true; }],
  ['the start window is open', (s) => { s.T.spielGehtLos(0, true); s.T.openSetup(); }],
]) {
  test(`the MISS button does not start the game when ${name}`, opt, () => {
    const s = load({ humans: ['A'], bots: 1 });
    block(s);
    pressMiss(s);
    assert.equal(s.T.anwurfWartet, true);
    assert.equal(darts(s), 0);
    assert.equal(gameOnCalls(s), 0);
  });
}

test('cancelling a new bull-off in the rest of the minimum time calls "Game on!" once', opt, () => {
  const s = pulledEarly();
  cancelRestart(s);
  assert.equal(s.T.anwurfWartet, false);
  assert.equal(gameOnCalls(s), 1);
  s.wait(5000);
  cancelRestart(s);
  assert.equal(gameOnCalls(s), 1, 'a later cancel does not repeat it');
});

test('"Game on!" comes once, also when the bull-off was started twice before the cancel', opt, () => {
  const s = pulledEarly();
  s.T.openSetup(); s.T.ausbullenStart(); s.wait(500); s.T.ausbullenStart(); s.T.abort();
  assert.equal(gameOnCalls(s), 1);
});

test('cancelling a new bull-off after "Game on!" does not call it again', opt, () => {
  const s = pulledEarly();
  s.wait(3000);
  assert.equal(gameOnCalls(s), 1);
  cancelRestart(s);
  assert.equal(gameOnCalls(s), 1);
});

test('a new game drops the call the old one still owed', opt, () => {
  const s = pulledEarly();
  s.T.ausbullenStart();
  s.T.spielGehtLos(0);
  cancelRestart(s);
  assert.equal(gameOnCalls(s), 1, 'only the call of the new game');
});

test('a restored game drops the call the old one still owed', opt, () => {
  const kept = gameSaveStub();
  const s = startingWithDartsIn({ window: { GameSave: kept.GameSave } });
  s.camera(); s.T.openSetup(); s.T.ausbullenStart();
  kept.restore(structuredClone(kept.state()));
  cancelRestart(s);
  assert.equal(gameOnCalls(s), 0);
});

// ---------- the bull dart that the camera reports late, after the game has started ----------
const visitOf = (s) => ({ player: s.T.P().name, darts: darts(s) });
const pull = (s) => s.camera();
const pressNext = ({ page }) => page.klick('btnNext');
// the camera reports the tapped bull dart while "X BEGINNT" is still up
function lateBull() {
  const s = tappedWinner();
  s.wait(3300); s.camera(BULL);
  assert.equal(s.T.anwurfWartet, true);
  return s;
}
const START_WAYS = [['when the band has run out', (s) => s.wait(3500)], ['after OK', (s) => s.T.tapBand()]];

for (const [way, start] of START_WAYS) {
  test(`pulling a late reported bull dart keeps the visit with a tapped dart open ${way}`, opt, () => {
    const s = lateBull(), first = s.T.P().name;
    start(s); s.T.tapDart();
    pull(s);
    assert.deepEqual(visitOf(s), { player: first, darts: 1 });
    s.camera(T20);
    assert.deepEqual(visitOf(s), { player: first, darts: 2 }, 'the next throw counts once');
    pull(s);
    assert.notEqual(s.T.P().name, first, 'a later takeout ends the visit again');
  });
}

test('pulling bull darts that stuck when OK started the game keeps the visit open', opt, () => {
  const s = startingWithDartsIn(), first = s.T.P().name;
  s.T.tapBand(); s.T.tapDart();
  pull(s);
  assert.deepEqual(visitOf(s), { player: first, darts: 1 });
});

test('a hand at an empty board does not get a late reported bull dart counted again', opt, () => {
  const s = lateBull();
  s.wait(3500);
  s.takingOut(); s.camera(BULL);
  assert.equal(darts(s), 0);
});

test('real darts thrown with the bull dart still in the board count once each and end the visit', opt, () => {
  const s = lateBull(), first = s.T.P().name;
  s.wait(3500); s.camera(BULL, T20); s.camera(BULL, T20, T20);
  assert.deepEqual(visitOf(s), { player: first, darts: 2 });
  pull(s);
  assert.notEqual(s.T.P().name, first);
});

test('a takeout that hangs on the bull dart leaves no dead end', opt, () => {
  const s = lateBull(), first = s.T.P().name;
  s.wait(3500);
  s.takingOut(); s.wait(5100);
  pull(s); s.camera(T20);
  assert.deepEqual(visitOf(s), { player: first, darts: 1 });
});

test('a full visit of tapped darts still ends when the bull dart is pulled with it', opt, () => {
  const s = lateBull(), first = s.T.P().name;
  s.wait(3500); s.T.tapDart(); s.T.tapDart(); s.T.tapDart();
  pull(s);
  assert.notEqual(s.T.P().name, first);
});

test('a bust question is still answered by the takeout of the bull dart', opt, () => {
  const s = tappedWinner();
  s.T.EINST.start = 101;
  s.wait(3300); s.camera(BULL); s.wait(3500);
  const first = s.T.P().name;
  s.T.tapDart(); s.T.tapDart();
  assert.ok(s.T.spiel().offen, 'bust question');
  pull(s);
  assert.notEqual(s.T.P().name, first);
});

test('a detection that loses one of two late bull darts does not count the other again', opt, () => {
  const s = tappedWinner();
  s.wait(3300); s.camera(BULL, OUTER); s.wait(3500);
  s.camera(BULL); s.camera(BULL);
  assert.equal(darts(s), 0);
});

test('two late bull darts pulled one after the other leave the visit open', opt, () => {
  const s = tappedWinner();
  s.wait(3300); s.camera(BULL, OUTER); s.wait(3500);
  const first = s.T.P().name;
  s.T.tapDart(); s.camera(BULL); pull(s);
  assert.deepEqual(visitOf(s), { player: first, darts: 1 });
});

test('a real throw after one of two late bull darts was pulled ends the visit on the takeout', opt, () => {
  const s = tappedWinner();
  s.wait(3300); s.camera(BULL, OUTER); s.wait(3500);
  const first = s.T.P().name;
  s.camera(BULL); s.camera(BULL, T20); assert.equal(darts(s), 1);
  pull(s);
  assert.notEqual(s.T.P().name, first);
});

test('an ignored takeout ends the mark: a dart found after a reconnect is a throw', opt, () => {
  const s = lateBull();
  s.wait(3500);
  const first = s.T.P().name;
  pull(s);
  s.T.lose(); s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 1, throws: [T20] });
  s.T.tapDart(); pull(s);
  assert.notEqual(s.T.P().name, first);
});

// the connection drops with no further camera state, and comes back with a real dart in the board: tap, takeout
function assertNextVisitEndsAfterReconnect(s) {
  const player = s.T.P().name;
  s.T.lose(); s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 1, throws: [T20] });
  s.T.tapDart(); pull(s);
  assert.notEqual(s.T.P().name, player);
}

test('the takeout of a full visit ends the mark, also for a reconnect right after it', opt, () => {
  const s = lateBull(), first = s.T.P().name;
  s.wait(3500); s.T.tapDart(); s.T.tapDart(); s.T.tapDart();
  pull(s);
  assert.notEqual(s.T.P().name, first, 'the full visit ended');
  assertNextVisitEndsAfterReconnect(s);
});

test('a manual reset ends the mark, also for a reconnect right after it', opt, () => {
  const s = lateBull();
  s.wait(3500); s.T.tapDart();
  s.T.bmZustand({ running: true, status: 'Throw', event: 'Manual reset', numThrows: 0, throws: [] });
  assertNextVisitEndsAfterReconnect(s);
});

test('a manual reset takes the bull dart out of the count, so the pull of a bounce-out visit ends it', opt, () => {
  const s = lateBull(), first = s.T.P().name;
  s.wait(3500); s.T.tapDart();
  s.T.ownDetection();
  s.T.bmZustand({ running: true, status: 'Throw', event: 'Manual reset', numThrows: 0, throws: [] });
  s.T.bmZustand({ running: true, status: 'Throw', event: 'Takeout finished', numThrows: 0, throws: [] });
  assert.notEqual(s.T.P().name, first);
});

// after the mark is gone, one camera throw and its takeout end the visit
function assertTakeoutEndsVisit(s) {
  const first = s.T.P().name;
  s.camera(T20); assert.equal(darts(s), 1);
  pull(s);
  assert.notEqual(s.T.P().name, first);
}

test('a reconnect that finds the board empty drops the mark', opt, () => {
  const s = lateBull();
  s.wait(3500);
  s.T.lose(); s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 0, throws: [] });
  assertTakeoutEndsVisit(s);
});

test('a reconnect that still finds the bull dart keeps the mark', opt, () => {
  const s = lateBull(), first = s.T.P().name;
  s.wait(3500);
  s.T.lose(); s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 1, throws: [BULL] });
  s.T.tapDart(); pull(s);
  assert.deepEqual(visitOf(s), { player: first, darts: 1 });
});

test('a switch of the detection source drops the mark', opt, () => {
  let source;
  const erk = { start: (o) => { source = o; }, aktiv: () => '', adresse: () => '', beschrifte() {}, kennzeichnen() {}, beiWechsel() {}, waehle: async () => {} };
  const s = tappedWinner({ window: { ERK: erk } });
  s.wait(3300); s.camera(BULL); s.wait(3500);
  source.neu(); s.T.alive();
  assertTakeoutEndsVisit(s);
});

test('unchanged: after a source switch a bull dart that the new source still sees keeps the visit open on the takeout', opt, () => {
  let source;
  const erk = { start: (o) => { source = o; }, aktiv: () => '', adresse: () => '', beschrifte() {}, kennzeichnen() {}, beiWechsel() {}, waehle: async () => {} };
  const s = tappedWinner({ window: { ERK: erk } });
  s.wait(3300); s.camera(BULL); s.wait(3500);
  const first = s.T.P().name;
  source.neu(); s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 1, throws: [BULL] });
  s.T.tapDart(); pull(s);
  assert.deepEqual(visitOf(s), { player: first, darts: 1 });
});

test('the mark stays while the bull dart sticks, also over the end of an empty visit', opt, () => {
  const s = lateBull();
  s.wait(3500); pressNext(s);
  s.takingOut(); s.camera(BULL);
  assert.equal(darts(s), 0);
});

// The camera is off while the first visit wins the leg, so the count still holds the bull dart when the next leg begins
test('the mark does not live into the next leg', opt, () => {
  const s = tappedWinner();
  s.T.EINST.start = 101;
  s.wait(3300); s.camera(BULL); s.wait(3500);
  s.T.EINST.kam = 0;
  s.T.tap(20, 3); s.T.tap(9, 1); s.T.tap(16, 2);
  pressNext(s);
  assert.equal(darts(s), 0, 'new leg');
  s.T.EINST.kam = 1;
  const first = s.T.P().name;
  s.T.tapDart(); pull(s);
  assert.notEqual(s.T.P().name, first);
});

test('the mark does not live into a new game', opt, () => {
  const s = lateBull();
  s.wait(3500);
  s.T.spielGehtLos(0);
  const first = s.T.P().name;
  s.T.tapDart(); pull(s);
  assert.notEqual(s.T.P().name, first);
});

test('a bull dart pulled during a new bull-off leaves no mark behind after the cancel', opt, () => {
  const s = lateBull();
  s.wait(3500);
  cancelRestart(s, pullDarts(s));
  s.T.closeSetup();
  assertTakeoutEndsVisit(s);
});

test('a late bull dart still sticking after a cancelled new bull-off keeps the visit open', opt, () => {
  const s = lateBull(), first = s.T.P().name;
  cancelRestart(s);
  s.T.closeSetup(); s.T.tapDart();
  pull(s);
  assert.deepEqual(visitOf(s), { player: first, darts: 1 });
});

// Protection: unchanged behaviour
test('unchanged: without a late report the first camera throw and its takeout end the visit', opt, () => {
  const s = tappedWinner();
  s.wait(8000);
  assertTakeoutEndsVisit(s);
});

// After a tap has started the game, a late report cannot be told from a throw: it counts, and the takeout ends the visit
for (const [name, dart] of [['a throw', T20], ['the late bull dart', BULL]]) {
  test(`unchanged: after the tap that started the game, one camera dart (${name}) and the takeout pass the turn`, opt, () => {
    const s = tappedWinner();
    s.wait(3300); pressMiss(s);
    const first = s.T.P().name;
    s.camera(dart); assert.equal(darts(s), 2);
    pull(s);
    const second = s.T.P().name;
    assert.notEqual(second, first);
    s.camera(T20);
    assert.deepEqual(visitOf(s), { player: second, darts: 1 }, 'the next throw belongs to the next player');
  });
}

test('unchanged: darts left from a finished leg are outside the bull-off rule', opt, () => {
  const s = startingWithDartsIn();
  s.T.EINST.start = 101;
  s.camera(); s.wait(3500);
  s.T.spielGehtLos(0); s.camera(T20); s.camera(T20, { segment: { number: 9, multiplier: 1 } });
  s.camera(T20, { segment: { number: 9, multiplier: 1 } }, { segment: { number: 16, multiplier: 2 } });
  pressNext(s);
  assert.equal(s.T.anwurfWartet, true, 'the next leg waits for the takeout');
  s.T.tapBand(); s.T.tapDart();
  const first = s.T.P().name;
  pull(s);
  assert.notEqual(s.T.P().name, first);
});
