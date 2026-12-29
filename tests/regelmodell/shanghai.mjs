// Independent rule model for shanghai. Pure functions: state + event -> new state.
// A visit is judged by replaying all its inputs from the state at the start of the visit,
// so undo and fix need no logic of their own.

const BULL = 25;
const VISIT_DARTS = 3;
const MAX_SEATS = 8;
const ROUNDS = [7, 20];
const OPTION_NAMES = ['rounds', 'shanghaiWins', 'players'];

export const RULE_TAGS = [
  'G-01', 'G-02', 'G-03/score', 'G-03/zero', 'G-04', 'G-05', 'G-06/win', 'G-06/solo', 'G-06/off',
  'G-07', 'G-08/seat', 'G-08/wrap', 'G-09', 'G-10/winner', 'G-10/draw', 'G-10/solo', 'G-11',
  'G-12', 'G-13', 'G-14',
];

const clone = (value) => JSON.parse(JSON.stringify(value));
const zeros = (n) => Array(n).fill(0);

function isValidDart(n, m) {
  if (!Number.isInteger(n) || !Number.isInteger(m)) return false;
  if (n === 0) return m === 0;
  if (n === BULL) return m === 1 || m === 2;
  return n >= 1 && n <= 20 && m >= 1 && m <= 3;
}

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  if (Object.keys(options).some((key) => !OPTION_NAMES.includes(key))) throw new Error('unknown option');
  const rounds = options.rounds === undefined ? 7 : options.rounds;
  const shanghaiWins = options.shanghaiWins === undefined ? 1 : options.shanghaiWins;
  const players = options.players === undefined ? 1 : options.players;
  if (!ROUNDS.includes(rounds)) throw new Error('bad rounds');
  if (shanghaiWins !== 0 && shanghaiWins !== 1) throw new Error('bad shanghaiWins');
  if (!Number.isInteger(players) || players < 1 || players > MAX_SEATS) throw new Error('bad players');
  return { rounds, shanghaiWins, players };
}

// A Shanghai is a single, a double and a treble of the target among the darts of one visit.
function hasShanghai(visit, target) {
  const rings = new Set(visit.filter((dart) => dart.n === target).map((dart) => dart.m));
  return rings.size === 3;
}

function applyDart(s, dart) {
  const seat = s.turn;
  const tags = ['G-12'];
  s.visit.push(dart);
  s.dartsThrown[seat] += 1;
  if (dart.n === s.target) {
    s.points[seat] += dart.n * dart.m;
    tags.push('G-03/score');
  } else {
    tags.push('G-03/zero');
  }
  if (hasShanghai(s.visit, s.target)) {
    if (!s.options.shanghaiWins) {
      tags.push('G-06/off');
    } else {
      s.shanghai[seat] = true;
      s.over = true;
      s.winner = seat;
      tags.push('G-05', s.options.players === 1 ? 'G-06/solo' : 'G-06/win');
    }
  }
  if (s.visit.length === VISIT_DARTS) tags.push('G-04');
  return tags;
}

// Throws the darts one after the other; darts that cannot exist any more are dropped.
function judge(base, darts) {
  const core = clone(base);
  const tags = [];
  for (const dart of darts) {
    if (core.over || core.visit.length === VISIT_DARTS) break;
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
  const core = {
    options: o, points: zeros(o.players), dartsThrown: zeros(o.players), round: 1, target: 1, visit: [],
    shanghai: Array(o.players).fill(false), turn: 0, over: false, winner: null, held: [], open: false,
  };
  return seal(core, ['G-01', 'G-02']);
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

// The darts of the visit are kept as thrown and fixed. The judge stops at a Shanghai: the darts after it do not count, they are held.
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

// What OK decides: a finished game drops the darts that did not count.
const settle = (after) => ({ ...after, held: [] });

function onOk(state, tag) {
  if (!state.open) return ignored(state, tag);
  return settle(resume(state, state.inputs, rebuild(state, state.inputs), [tag]));
}

// A visit of three darts is over, also after a Shanghai; after the end by rounds no dart counts.
function onDart(state, input) {
  if (state.visit.length === VISIT_DARTS) throw new Error('visit is over');
  if (state.over) return ignored(state, 'G-09');
  const inputs = [...state.inputs, input];
  const run = rebuild(state, inputs);
  return resume(state, inputs, run, run.tags[run.tags.length - 1]);
}

// BACK while a fix is open takes back that fix; the correction stays open until OK.
function onUndo(state) {
  if (state.over && !state.open) return ignored(state, 'G-13');
  if (state.inputs.length === 0) return ignored(state, 'G-13');
  const inputs = state.inputs.slice(0, -1);
  const back = resume(state, inputs, rebuild(state, inputs), ['G-13']);
  return state.open ? opened(back) : settle(back);
}

function onFix(state, input, open) {
  if (state.over && !state.open) return ignored(state, 'G-14');
  if (input.i < 1 || input.i > (state.open ? state.visit.length : state.visit.length + state.held.length)) return ignored(state, 'G-14');
  const inputs = [...state.inputs, input];
  const run = rebuild(state, inputs);
  const after = resume(state, inputs, run, ['G-14', ...run.tags.slice(input.i - 1).flat()]);
  return open ? opened(after) : { ...onOk(opened(after), 'G-14'), rules: after.rules };
}

// The highest total wins; a shared top total is a draw; one seat has no winner.
function settleRounds(core, tags) {
  const best = Math.max(...core.points);
  const leaders = core.points.flatMap((points, seat) => (points === best ? [seat] : []));
  core.over = true;
  tags.push('G-09', 'G-11');
  if (core.options.players === 1) {
    tags.push('G-10/solo');
  } else if (leaders.length > 1) {
    tags.push('G-10/draw');
  } else {
    core.winner = leaders[0];
    tags.push('G-10/winner');
  }
}

function onNext(state) {
  if (state.over) return ignored(state, 'G-09');
  const core = coreOf(state);
  const tags = core.visit.length < VISIT_DARTS ? ['G-07'] : [];
  core.dartsThrown[core.turn] += VISIT_DARTS - core.visit.length;
  core.visit = [];
  core.held = [];
  if (core.turn < core.options.players - 1) {
    core.turn += 1;
    tags.push('G-08/seat');
    return seal(core, tags);
  }
  tags.push('G-08/wrap');
  if (core.round === core.options.rounds) {
    settleRounds(core, tags);
    return seal(core, tags);
  }
  core.turn = 0;
  core.round += 1;
  core.target = core.round;
  return seal(core, tags);
}

export function step(state, event) {
  const input = readEvent(event);
  if (state.open && !['fixopen', 'ok', 'undo'].includes(input.type)) throw new Error('a fix is open: only fixopen, ok and undo are accepted');
  if (input.type === 'dart') return onDart(state, input);
  if (input.type === 'undo') return onUndo(state);
  if (input.type === 'fix') return onFix(state, input, false);
  if (input.type === 'fixopen') return onFix(state, input, true);
  if (input.type === 'ok') return onOk(state, 'G-14');
  return onNext(state);
}
