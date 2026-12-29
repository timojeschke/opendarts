// Independent rule model for atc (Around the Clock). Pure functions: state + event -> new state.
// A visit is judged by replaying all its inputs from the state at the start of the visit,
// so undo and fix need no logic of their own.

const BULL = 25;
const VISIT_DARTS = 3;
const MAX_SEATS = 8;
const ORDERS = ['up', 'down', 'random'];
const FIELDS = ['all', 'double', 'treble'];
const OPTION_NAMES = ['order', 'bull', 'field', 'jump', 'players', 'draws'];
const NUMBERS = Array.from({ length: 20 }, (_, i) => i + 1);

export const RULE_TAGS = [
  'A-01/up', 'A-01/down', 'A-01/random', 'A-02',
  'A-03/count', 'A-03/ring', 'A-03/miss', 'A-03/other',
  'A-04/step', 'A-04/jump', 'A-04/end', 'A-04/bull',
  'A-05', 'A-06', 'A-07', 'A-08/seat', 'A-08/wrap', 'A-08/solo',
  'A-09/solo', 'A-09/winner', 'A-10', 'A-11', 'A-12',
];

const clone = (value) => JSON.parse(JSON.stringify(value));
const zeros = (n) => Array(n).fill(0);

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

function readDraws(options) {
  const { draws, order } = options;
  if (order !== 'random') {
    if (draws !== undefined) throw new Error('draws only with order random');
    return null;
  }
  const sorted = Array.isArray(draws) ? [...draws].sort((a, b) => a - b) : null;
  if (!sorted || !sorted.every((value, i) => value === NUMBERS[i]) || sorted.length !== NUMBERS.length) {
    throw new Error('draws must be a permutation of 1 to 20');
  }
  return [...draws];
}

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  if (Object.keys(options).some((key) => !OPTION_NAMES.includes(key))) throw new Error('unknown option');
  const players = options.players === undefined ? 1 : options.players;
  if (!Number.isInteger(players) || players < 1 || players > MAX_SEATS) throw new Error('bad players');
  const order = readChoice(options.order, 'up', ORDERS, 'order');
  return {
    order,
    bull: readFlag(options.bull, 1, 'bull'),
    field: readChoice(options.field, 'all', FIELDS, 'field'),
    jump: readFlag(options.jump, 1, 'jump'),
    players,
    draws: readDraws({ ...options, order }),
  };
}

function buildTargets(o) {
  const numbers = { up: NUMBERS, down: [...NUMBERS].reverse(), random: o.draws }[o.order];
  return o.bull ? [...numbers, BULL] : [...numbers];
}

const targetAt = (s, seat) => s.targets[s.position[seat]] ?? null;

// A dart counts if it hits the target number in a ring the field allows.
function counts(field, target, dart) {
  if (dart.n !== target) return false;
  if (field === 'all') return true;
  const ring = field === 'double' || target === BULL ? 2 : 3;
  return dart.m === ring;
}

function stepSize(o, target, dart) {
  return o.jump && o.field === 'all' && target !== BULL ? dart.m : 1;
}

// Returns the new position and the tag of the move.
function move(s, seat, dart) {
  const o = s.options;
  const target = targetAt(s, seat);
  const size = stepSize(o, target, dart);
  const length = s.targets.length;
  const limit = o.bull && target !== BULL ? length - 1 : length;
  const wanted = s.position[seat] + size;
  if (wanted > limit) return { position: limit, tag: o.bull && target !== BULL ? 'A-04/bull' : 'A-04/end' };
  return { position: wanted, tag: size > 1 ? 'A-04/jump' : 'A-04/step' };
}

function missTag(target, dart) {
  if (dart.n === 0) return 'A-03/miss';
  return dart.n === target ? 'A-03/ring' : 'A-03/other';
}

function applyDart(s, dart) {
  const seat = s.turn;
  const tags = ['A-10'];
  s.darts[seat] += 1;
  s.visit.push(dart);
  const target = targetAt(s, seat);
  if (counts(s.options.field, target, dart)) {
    const result = move(s, seat, dart);
    s.position[seat] = result.position;
    tags.push('A-03/count', result.tag);
  } else {
    tags.push(missTag(target, dart));
  }
  s.target = targetAt(s, seat);
  if (s.position[seat] === s.targets.length) {
    s.over = true;
    s.winner = seat;
    tags.push('A-05', s.options.players === 1 ? 'A-09/solo' : 'A-09/winner');
  }
  if (s.visit.length === VISIT_DARTS) tags.push('A-06');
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
  const targets = buildTargets(o);
  const core = {
    options: o, targets, position: zeros(o.players), target: targets[0], darts: zeros(o.players),
    visit: [], held: [], open: false, turn: 0, over: false, winner: null,
  };
  return seal(core, ['A-01/' + o.order, 'A-02']);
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

// What OK decides: a finished game drops the darts that did not count. Undo of a correction that finished the game decides it in the same way.
const settle = (after) => ({ ...after, held: [] });

function onOk(state, tag) {
  if (!state.open) return ignored(state, tag);
  const run = rebuild(state, state.inputs);
  return settle(resume(state, state.inputs, run, [tag]));
}

function onDart(state, input) {
  if (state.over) return ignored(state, 'A-05');
  if (state.visit.length === VISIT_DARTS) throw new Error('visit is over');
  const inputs = [...state.inputs, input];
  const run = rebuild(state, inputs);
  return resume(state, inputs, run, run.tags[run.tags.length - 1]);
}

// BACK while a fix is open takes back that fix; the correction stays open until OK.
function onUndo(state) {
  if (state.over && !state.open) return ignored(state, 'A-11');
  if (state.inputs.length === 0) return ignored(state, 'A-11');
  const inputs = state.inputs.slice(0, -1);
  const back = resume(state, inputs, rebuild(state, inputs), ['A-11']);
  return state.open ? opened(back) : settle(back);
}

function onFix(state, input, open) {
  if (state.over && !state.open) return ignored(state, 'A-12');
  if (input.i < 1 || input.i > (state.open ? state.visit.length : state.visit.length + state.held.length)) return ignored(state, 'A-12');
  const inputs = [...state.inputs, input];
  const run = rebuild(state, inputs);
  const after = resume(state, inputs, run, ['A-12', ...run.tags.slice(input.i - 1).flat()]);
  return open ? opened(after) : { ...onOk(opened(after), 'A-12'), rules: after.rules };
}

function onNext(state) {
  if (state.over) return ignored(state, 'A-05');
  const core = coreOf(state);
  const missing = VISIT_DARTS - core.visit.length;
  const tags = missing > 0 ? ['A-07'] : [];
  core.darts[core.turn] += missing;
  const wrap = core.turn === core.options.players - 1;
  tags.push(core.options.players === 1 ? 'A-08/solo' : wrap ? 'A-08/wrap' : 'A-08/seat');
  core.turn = wrap ? 0 : core.turn + 1;
  core.visit = [];
  core.held = [];
  core.target = targetAt(core, core.turn);
  return seal(core, tags);
}

export function step(state, event) {
  const input = readEvent(event);
  if (state.open && !['fixopen', 'ok', 'undo'].includes(input.type)) throw new Error('a fix is open: only fixopen, ok and undo are accepted');
  if (input.type === 'dart') return onDart(state, input);
  if (input.type === 'undo') return onUndo(state);
  if (input.type === 'fix') return onFix(state, input, false);
  if (input.type === 'fixopen') return onFix(state, input, true);
  if (input.type === 'ok') return onOk(state, 'A-12');
  return onNext(state);
}
