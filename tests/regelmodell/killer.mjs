// Independent rule model for killer. Pure functions: state + event -> new state.
// A visit is judged by replaying all its inputs from the state at the start of the visit,
// so undo and fix need no logic of their own.

const BULL = 25;
const VISIT_DARTS = 3;
const MIN_SEATS = 2;
const MAX_SEATS = 8;
const MAX_LIVES = 10;
const MODES = ['collect', 'double'];
const NUMBER_MODES = ['random', 'choose', 'throw'];
const OPTION_NAMES = ['lives', 'mode', 'ownNumber', 'numbers', 'players', 'draws'];

export const RULE_TAGS = [
  'K-01', 'K-02', 'K-03/collect', 'K-03/double', 'K-03/other', 'K-04',
  'K-05/collect', 'K-05/double', 'K-05/dead', 'K-05/none', 'K-06/collect', 'K-06/double', 'K-06/off',
  'K-07', 'K-08', 'K-09', 'K-10/seat', 'K-10/wrap', 'K-11', 'K-12', 'K-13', 'K-14', 'K-15',
];

const clone = (value) => JSON.parse(JSON.stringify(value));

function isValidDart(n, m) {
  if (!Number.isInteger(n) || !Number.isInteger(m)) return false;
  if (n === 0) return m === 0;
  if (n === BULL) return m === 1 || m === 2;
  return n >= 1 && n <= 20 && m >= 1 && m <= 3;
}

function readFlag(value, fallback, name) {
  const flag = value === undefined ? fallback : value;
  if (flag !== 0 && flag !== 1) throw new Error(`bad ${name}`);
  return flag;
}

function readChoice(value, fallback, allowed, name) {
  const choice = value === undefined ? fallback : value;
  if (!allowed.includes(choice)) throw new Error(`bad ${name}`);
  return choice;
}

function readInteger(value, fallback, min, max, name) {
  const number = value === undefined ? fallback : value;
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`bad ${name}`);
  return number;
}

// The number of every seat is input: whole numbers from 1 to 20, all different.
function readDraws(draws, players) {
  const valid = Array.isArray(draws) && draws.length === players
    && draws.every((value) => Number.isInteger(value) && value >= 1 && value <= 20)
    && new Set(draws).size === players;
  if (!valid) throw new Error('draws must give every seat a different number from 1 to 20');
  return [...draws];
}

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  if (Object.keys(options).some((key) => !OPTION_NAMES.includes(key))) throw new Error('unknown option');
  const players = readInteger(options.players, 2, MIN_SEATS, MAX_SEATS, 'players');
  return {
    lives: readInteger(options.lives, 3, 1, MAX_LIVES, 'lives'),
    mode: readChoice(options.mode, 'collect', MODES, 'mode'),
    ownNumber: readFlag(options.ownNumber, 1, 'ownNumber'),
    numbers: readChoice(options.numbers, 'random', NUMBER_MODES, 'numbers'),
    players,
    draws: readDraws(options.draws, players),
  };
}

const isVisitOver = (s) => s.over || s.visit.length === VISIT_DARTS || s.out[s.turn];

// Lives taken by one dart: the ring in mode collect, 1 for a double in mode double.
const lifeLoss = (mode, ring) => (mode === 'collect' ? ring : Number(ring === 2));

// A seat that is not a killer collects hits on its own number.
function collectHit(s, seat, dart) {
  const o = s.options;
  if (dart.n !== s.number[seat]) return ['K-03/other'];
  if (o.mode === 'double') {
    if (dart.m !== 2) return ['K-03/double'];
    s.killer[seat] = true;
    return ['K-03/double', 'K-04'];
  }
  s.hits[seat] = Math.min(s.hits[seat] + dart.m, o.lives);
  if (s.hits[seat] < o.lives) return ['K-03/collect'];
  s.killer[seat] = true;
  return ['K-03/collect', 'K-04'];
}

function takeLives(s, seat, dart) {
  s.lives[seat] = Math.max(0, s.lives[seat] - lifeLoss(s.options.mode, dart.m));
}

// A killer hits the number of a seat: another seat, itself, or nobody.
function strike(s, seat, dart) {
  const victim = s.number.indexOf(dart.n);
  const mode = s.options.mode;
  if (victim === -1) return ['K-05/none'];
  if (victim === seat) {
    if (!s.options.ownNumber) return ['K-06/off'];
    takeLives(s, seat, dart);
    return ['K-06/' + mode];
  }
  if (s.out[victim]) return ['K-05/dead'];
  takeLives(s, victim, dart);
  return ['K-05/' + mode];
}

function settle(s, seat, tags) {
  s.lives.forEach((lives, i) => {
    if (lives > 0 || s.out[i]) return;
    s.out[i] = true;
    tags.push('K-07');
  });
  if (s.out[seat] && tags.some((tag) => tag.startsWith('K-06'))) tags.push('K-12');
  const alive = s.out.map((isOut, i) => (isOut ? -1 : i)).filter((i) => i >= 0);
  if (alive.length === 1) {
    s.over = true;
    s.winner = alive[0];
    tags.push('K-11');
  }
  if (isVisitOver(s)) tags.push('K-08');
}

function applyDart(s, dart) {
  const seat = s.turn;
  const tags = ['K-13'];
  s.visit.push(dart);
  s.dartsThrown[seat] += 1;
  if (dart.n === BULL || dart.n === 0) tags.push('K-02');
  else if (s.killer[seat]) tags.push(...strike(s, seat, dart));
  else tags.push(...collectHit(s, seat, dart));
  settle(s, seat, tags);
  return tags;
}

// Throws the darts one after the other; darts that cannot exist any more are dropped.
function judge(base, darts) {
  const core = clone(base);
  const tags = [];
  for (const dart of darts) {
    if (isVisitOver(core)) break;
    tags.push(applyDart(core, dart));
  }
  return { core, tags };
}

function coreOf(state) {
  const { base, inputs, rules, ...rest } = state;
  return clone(rest);
}

function seal(core, rules) {
  return { ...core, base: clone(core), inputs: [], rules };
}

export function start(options) {
  const o = readOptions(options);
  const seats = o.draws.map(() => 0);
  const core = {
    options: o, number: [...o.draws], lives: seats.map(() => o.lives), hits: seats, killer: seats.map(() => false),
    out: seats.map(() => false), dartsThrown: seats.slice(), visit: [], held: [], open: false, turn: 0, over: false, winner: null,
  };
  return seal(core, ['K-01']);
}

function readEvent(event) {
  if (!event || typeof event !== 'object') throw new Error('bad event');
  if (event.type === 'next' || event.type === 'undo' || event.type === 'ok') return { type: event.type };
  if (event.type === 'dart' || event.type === 'fix' || event.type === 'fixopen') {
    if (!isValidDart(event.n, event.m)) throw new Error('bad dart');
    const dart = { n: event.n, m: event.m };
    if (event.type === 'dart') return { type: 'dart', ...dart };
    if (!Number.isInteger(event.i)) throw new Error('bad fix index');
    return { type: event.type, i: event.i, ...dart };
  }
  throw new Error('bad event type');
}

function ignored(state, tag) {
  return { ...clone(state), rules: [tag] };
}

// The darts of the visit are kept as thrown and fixed. The judge stops at the end of the visit: darts after it do not count, they are held.
function rebuild(state, inputs) {
  const visit = [];
  for (const input of inputs) {
    if (input.type === 'fix' || input.type === 'fixopen') visit[input.i - 1] = { n: input.n, m: input.m };
    else visit.push({ n: input.n, m: input.m });
  }
  const run = judge(state.base, visit);
  return { ...run, held: visit.slice(run.core.visit.length) };
}

function resume(state, inputs, run, rules) {
  return { ...run.core, held: run.held, open: false, base: clone(state.base), inputs, rules };
}

// A fix that is still open: the game is not decided yet and the visit shows the held darts too.
const opened = (state) => ({ ...state, visit: [...state.visit, ...state.held], over: false, winner: null, open: true });

// What OK decides: a decided game drops the darts that did not count; a seat that is only out keeps them in the visit until next (the page holds them through its pause).
// Undo of a correction that ended the visit decides it in the same way.
const confirmed = (after) => ({ ...after, visit: after.over ? after.visit : [...after.visit, ...after.held], held: [] });

function onOk(state, tag) {
  if (!state.open) return ignored(state, tag);
  const run = rebuild(state, state.inputs);
  // The darts that did not count stay in the visit while the seat is out (until next, the page keeps them through its pause); a decided game drops them.
  return confirmed(resume(state, state.inputs, run, [tag]));
}

function onDart(state, input) {
  if (isVisitOver(state)) throw new Error('visit is over');
  const inputs = [...state.inputs, input];
  const run = rebuild(state, inputs);
  return resume(state, inputs, run, run.tags[run.tags.length - 1]);
}

// BACK while a fix is open takes back that fix; the correction stays open until OK.
function onUndo(state) {
  if ((state.over || state.out[state.turn]) && !state.open) return ignored(state, 'K-14');
  if (state.inputs.length === 0) return ignored(state, 'K-14');
  const inputs = state.inputs.slice(0, -1);
  const back = resume(state, inputs, rebuild(state, inputs), ['K-14']);
  return state.open ? opened(back) : confirmed(back);
}

function onFix(state, input, open) {
  if ((state.over || state.out[state.turn]) && !state.open) return ignored(state, 'K-15');
  if (input.i < 1 || input.i > (state.open ? state.visit.length : state.visit.length + state.held.length)) return ignored(state, 'K-15');
  const inputs = [...state.inputs, input];
  const run = rebuild(state, inputs);
  const after = resume(state, inputs, run, ['K-15', ...run.tags.slice(input.i - 1).flat()]);
  return open ? opened(after) : { ...onOk(opened(after), 'K-15'), rules: after.rules };
}

// The next seat after the thrower that is alive; the wrap goes through seat 0.
function nextSeat(core) {
  const seats = core.options.players;
  for (let step = 1; step <= seats; step += 1) {
    const seat = (core.turn + step) % seats;
    if (!core.out[seat]) return seat;
  }
  throw new Error('no seat alive');
}

function onNext(state) {
  if (state.over) return ignored(state, 'K-11');
  const core = coreOf(state);
  const seat = nextSeat(core);
  const tags = ['K-09', seat > core.turn ? 'K-10/seat' : 'K-10/wrap'];
  // The button fills the visit with misses; a seat that was put out has ended its visit by itself and is not filled.
  if (!core.out[core.turn]) core.dartsThrown[core.turn] += VISIT_DARTS - core.visit.length;
  core.turn = seat;
  core.visit = [];
  core.held = [];
  return seal(core, tags);
}

export function step(state, event) {
  const input = readEvent(event);
  if (state.open && !['fixopen', 'ok', 'undo'].includes(input.type)) throw new Error('a fix is open: only fixopen, ok and undo are accepted');
  if (input.type === 'dart') return onDart(state, input);
  if (input.type === 'undo') return onUndo(state);
  if (input.type === 'fix') return onFix(state, input, false);
  if (input.type === 'fixopen') return onFix(state, input, true);
  if (input.type === 'ok') return onOk(state, 'K-15');
  return onNext(state);
}
