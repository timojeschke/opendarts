// Independent rule model for baseball. Pure functions: state + event -> new state.
// A visit is judged by replaying all its inputs from the state at the start of the visit,
// so undo and fix need no logic of their own.

const BULL = 25;
const EXTRA_TEN = 10;
const VISIT_DARTS = 3;
const MAX_SEATS = 8;
const INNINGS = [9, 3];
const EXTRAS = ['bull', 'ten'];
const OPTION_NAMES = ['innings', 'bull', 'extra', 'players'];

export const RULE_TAGS = [
  'I-01/number', 'I-01/extra-bull', 'I-01/extra-ten', 'I-02',
  'I-03/number', 'I-03/bull', 'I-03/zero', 'I-04', 'I-05', 'I-06', 'I-07/seat', 'I-07/wrap', 'I-08',
  'I-09', 'I-09/leader', 'I-09/solo', 'I-09/extra', 'I-09/out', 'I-10', 'I-11', 'I-12', 'I-13', 'I-14',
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
  const innings = options.innings === undefined ? 9 : options.innings;
  const bull = options.bull === undefined ? 0 : options.bull;
  const extra = options.extra === undefined ? 'bull' : options.extra;
  const players = options.players === undefined ? 1 : options.players;
  if (!INNINGS.includes(innings)) throw new Error('bad innings');
  if (bull !== 0 && bull !== 1) throw new Error('bad bull');
  if (!EXTRAS.includes(extra)) throw new Error('bad extra');
  if (!Number.isInteger(players) || players < 1 || players > MAX_SEATS) throw new Error('bad players');
  return { innings, bull, extra, players };
}

function targetOf(o, inning) {
  if (inning <= o.innings) return inning;
  return o.extra === 'bull' ? BULL : EXTRA_TEN;
}

function extraTag(o, inning) {
  if (inning <= o.innings) return 'I-01/number';
  return o.extra === 'bull' ? 'I-01/extra-bull' : 'I-01/extra-ten';
}

// Returns the runs of one dart and the tag that says why.
function scoreOf(o, target, dart) {
  if (dart.n === target) return { runs: dart.m, tag: target === BULL ? 'I-03/bull' : 'I-03/number' };
  if (o.bull && dart.n === BULL) return { runs: 1, tag: 'I-04' };
  return { runs: 0, tag: 'I-03/zero' };
}

function applyDart(s, dart) {
  const tags = ['I-12'];
  const score = scoreOf(s.options, s.target, dart);
  s.visit.push(dart);
  s.dartsThrown[s.turn] += 1;
  s.runs[s.turn] += score.runs;
  tags.push(score.tag);
  if (s.visit.length === VISIT_DARTS) tags.push('I-05');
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
    options: o, runs: zeros(o.players), dartsThrown: zeros(o.players), inning: 1, target: 1, visit: [],
    out: Array(o.players).fill(false), turn: 0, over: false, winner: null,
  };
  return seal(core, ['I-01/number', 'I-02']);
}

function readEvent(event) {
  if (!event || typeof event !== 'object') throw new Error('bad event');
  if (event.type === 'next' || event.type === 'undo') return { type: event.type };
  if (event.type === 'dart' || event.type === 'fix') {
    if (!isValidDart(event.n, event.m)) throw new Error('bad dart');
    const dart = { n: event.n, m: event.m };
    if (event.type === 'dart') return { type: 'dart', ...dart };
    if (!Number.isInteger(event.i)) throw new Error('bad fix index');
    return { type: 'fix', i: event.i, ...dart };
  }
  throw new Error('bad event type');
}

function ignored(state, tag) {
  return { ...clone(state), rules: [tag] };
}

function rebuild(state, inputs) {
  let run = judge(state.base, []);
  const visit = [];
  for (const input of inputs) {
    if (input.type === 'fix') visit[input.i - 1] = { n: input.n, m: input.m };
    else visit.push({ n: input.n, m: input.m });
    run = judge(state.base, visit);
    visit.length = run.core.visit.length;
  }
  return run;
}

function resume(state, inputs, run, rules) {
  return { ...run.core, base: clone(state.base), inputs, rules };
}

function onDart(state, input) {
  if (state.over) return ignored(state, 'I-09');
  if (state.visit.length === VISIT_DARTS) throw new Error('visit is over');
  const inputs = [...state.inputs, input];
  const run = rebuild(state, inputs);
  return resume(state, inputs, run, run.tags[run.tags.length - 1]);
}

function onUndo(state) {
  if (state.over) return ignored(state, 'I-13');
  if (state.inputs.length === 0) return ignored(state, 'I-13');
  const inputs = state.inputs.slice(0, -1);
  return resume(state, inputs, rebuild(state, inputs), ['I-13']);
}

function onFix(state, input) {
  if (state.over) return ignored(state, 'I-14');
  if (input.i < 1 || input.i > state.visit.length) return ignored(state, 'I-14');
  const inputs = [...state.inputs, input];
  const run = rebuild(state, inputs);
  return resume(state, inputs, run, ['I-14', ...run.tags.slice(input.i - 1).flat()]);
}

const seatsIn = (core) => core.out.flatMap((isOut, seat) => (isOut ? [] : [seat]));

function startInning(core, tags) {
  core.inning += 1;
  core.target = targetOf(core.options, core.inning);
  core.turn = seatsIn(core)[0];
  tags.push(extraTag(core.options, core.inning));
}

// The inning is over after `innings`: the leaders play on, or the game ends.
function decideAfterLastInning(core, tags) {
  const inGame = seatsIn(core);
  const best = Math.max(...inGame.map((seat) => core.runs[seat]));
  const leaders = inGame.filter((seat) => core.runs[seat] === best);
  if (leaders.length === 1) {
    core.over = true;
    core.winner = core.options.players === 1 ? null : leaders[0];
    tags.push(core.options.players === 1 ? 'I-09/solo' : 'I-09/leader', 'I-10', 'I-11');
    return;
  }
  tags.push('I-09/extra');
  if (leaders.length < inGame.length) tags.push('I-09/out');
  inGame.filter((seat) => !leaders.includes(seat)).forEach((seat) => { core.out[seat] = true; });
  startInning(core, tags);
}

function closeInning(core, tags) {
  tags.push('I-07/wrap');
  if (core.inning < core.options.innings) {
    tags.push('I-08');
    startInning(core, tags);
    return;
  }
  decideAfterLastInning(core, tags);
}

function onNext(state) {
  if (state.over) return ignored(state, 'I-09');
  const core = coreOf(state);
  const tags = core.visit.length < VISIT_DARTS ? ['I-06'] : [];
  core.dartsThrown[core.turn] += VISIT_DARTS - core.visit.length;
  core.visit = [];
  const following = seatsIn(core).find((seat) => seat > core.turn);
  if (following === undefined) {
    closeInning(core, tags);
  } else {
    core.turn = following;
    tags.push('I-07/seat');
  }
  return seal(core, tags);
}

export function step(state, event) {
  const input = readEvent(event);
  if (input.type === 'dart') return onDart(state, input);
  if (input.type === 'undo') return onUndo(state);
  if (input.type === 'fix') return onFix(state, input);
  return onNext(state);
}
