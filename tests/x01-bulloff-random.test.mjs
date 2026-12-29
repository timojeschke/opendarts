// Random walks over the bull-off takeout rules of x01, with a fixed seed so every run is the same.
// After each walk one probe with a fixed expectation, the turn passes: either one camera throw and its takeout,
// or a dart that sticks when the connection comes back right after a takeout, then a tap and its takeout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const SEED = 20260, WALKS = 400, MAX_STEPS = 8, MIN_PROBES = 360, STEP = 100;
const BULL = { segment: { number: 25, multiplier: 2 }, coords: { x: 0, y: 0 } };
const T20 = { segment: { number: 20, multiplier: 3 }, coords: { x: 0, y: 0.6 } };
const END = `\n;sage=()=>{};\nglobalThis.__T={ bmZustand, bmUebernehmen, ausbullenStart, ausEingabe, ausEntschieden, neuesProfil, spiel, P,
  get AB(){return AB}, get EINST(){return EINST}, get anwurfWartet(){return anwurfWartet},
  setup(profiles){ D={mit:profiles.map((_,i)=>i),profile:profiles}; BOTS=[]; EINST.kam=1; EINST.anwurf='bull'; boardDa=true; bmBasis=true; bmLetzterZeit=Date.now() },
  alive(){ bmBasis=true; bmLetzterZeit=Date.now() }, lose(){ bmBasis=false }, ownDetection(){ bmEigen=true },
  abort(){ $('ausAbbruch').onclick() }, back(){ $('btnUndo').onclick() }, tapBand(){ $('erg').onclick({ target:{ closest:()=>null } }) },
  openSetup(){ $('setup').classList.add('an') }, closeSetup(){ $('setup').classList.remove('an') } };`;

function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The real page on a hand-driven clock, plus the darts that physically stick in the board
function table() {
  let now = 1e9, id = 0;
  const timers = new Map();
  class Clock extends Date { static now() { return now; } }
  const page = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: END, elemente: { stat: element({ hidden: true }), erg: element({}), ergBand: element({}) },
    fenster: { Date: Clock, setTimeout: (f, ms) => { timers.set(++id, { f, at: now + (ms || 0) }); return id; }, clearTimeout: (i) => { timers.delete(i); } } });
  const T = page.T;
  T.setup(['A', 'B'].map((n) => T.neuesProfil(n)));
  let board = [];
  const isOn = () => +T.EINST.kam === 1;
  const state = (extra = {}) => ({ running: true, status: 'Throw', numThrows: board.length, throws: [...board], ...extra });
  const report = (extra) => { if (isOn()) T.bmZustand(state(extra)); };
  const wait = (ms) => {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + STEP);
      T.alive();
      for (const [key, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now && timers.delete(key)) t.f();
    }
  };
  const camera = (dart) => { if (board.length < 3) board.push(dart); report(); };
  const pull = () => { board = []; report({ event: 'Takeout finished' }); };
  const reconnect = () => { T.lose(); T.bmUebernehmen(state()); };
  // the own detection forgets its darts, the board is reported empty
  const manualReset = () => { board = []; T.ownDetection(); report({ event: 'Manual reset' }); };
  const miss = () => page.klick('btnMiss');
  // the dart lands while the connection is down, so the page finds it in the board when it is back
  const dartWhileAway = (dart) => { board.push(dart); reconnect(); };
  return { T, wait, camera, pull, reconnect, dartWhileAway, manualReset, miss, isOn };
}

// Bull-off won, then "X BEGINNT": both throws tapped (the camera may report the bull dart late), or decided while the dart sticks
const STARTS = {
  tapped: (t) => { t.T.ausbullenStart(); t.wait(2500); t.T.ausEingabe('bull', null); t.wait(3200); t.T.ausEingabe('25', null); t.wait(3200 + 3300); },
  stuck: (t) => { t.T.ausbullenStart(); t.wait(2500); t.camera(BULL); t.T.ausEntschieden(0, ''); t.wait(3200); },
};
const STEPS = {
  'late bull dart': (t) => t.camera(BULL),
  'camera throw': (t) => t.camera(T20),
  'takeout': (t) => t.pull(),
  'tap': (t) => t.miss(),
  'OK': (t) => t.T.tapBand(),
  'BACK': (t) => t.T.back(),
  'short wait': (t) => t.wait(1000),
  'long wait': (t) => t.wait(4000),
  'cancelled bull-off': (t) => { t.T.openSetup(); t.T.ausbullenStart(); t.T.abort(); t.T.closeSetup(); },
  'takeout during a cancelled bull-off': (t) => { t.T.openSetup(); t.T.ausbullenStart(); t.pull(); t.T.abort(); t.T.closeSetup(); },
  'reconnect': (t) => t.reconnect(),
  'takeout, then away, then a sticking dart': (t) => { t.pull(); t.dartWhileAway(T20); },
  'camera off': (t) => { t.T.EINST.kam = 0; },
  'camera on': (t) => { t.T.EINST.kam = 1; t.reconnect(); },
  'manual reset': (t) => t.manualReset(),
};

// The dart of the probe, after the takeout of prepareProbe; the takeout that follows has to pass the turn of the player who threw it
const PROBES = {
  'camera throw': (t) => t.camera(T20),
  'sticking dart after a reconnect, then a tap': (t) => { t.dartWhileAway(T20); t.miss(); },   // the tap of a full visit goes to the next player
};

// false: the walk left no running game to probe
function prepareProbe(t) {
  if (!t.isOn()) STEPS['camera on'](t);
  t.pull();
  t.wait(6000);
  return !t.T.AB && !t.T.anwurfWartet && !t.T.spiel().offen;
}

function walk(random) {
  const pick = (moves) => { const list = Object.entries(moves); return list[Math.floor(random() * list.length)]; };
  const [startName, start] = pick(STARTS);
  const t = table(), trail = [startName];
  start(t);
  for (let i = 1 + Math.floor(random() * MAX_STEPS); i > 0; i--) {
    const [stepName, step] = pick(STEPS);
    trail.push(stepName);
    step(t);
  }
  if (!prepareProbe(t)) return { trail, probed: false };
  const [probe, throwDart] = pick(PROBES);
  throwDart(t);
  const before = t.T.P().name;
  t.pull();
  return { trail: [...trail, probe], probed: true, probe, passed: t.T.P().name !== before };
}

test('after any walk the probe passes the turn', opt, () => {
  const random = mulberry32(SEED), taken = new Set(), probeKinds = new Set(), stuck = [];
  let probes = 0;
  for (let i = 0; i < WALKS; i++) {
    const { trail, probed, probe, passed } = walk(random);
    trail.slice(0, probed ? -1 : trail.length).forEach((step) => taken.add(step));
    if (!probed) continue;
    probes++;
    probeKinds.add(probe);
    if (!passed) stuck.push(trail.join(' > '));
  }
  assert.deepEqual(stuck.slice(0, 5), [], `${stuck.length} of ${probes} probes kept the turn`);
  assert.ok(probes >= MIN_PROBES, `only ${probes} of ${WALKS} walks could be probed`);
  assert.equal(taken.size, Object.keys(STARTS).length + Object.keys(STEPS).length, 'every start and step was taken');
  assert.equal(probeKinds.size, Object.keys(PROBES).length, 'every probe was taken');
});
