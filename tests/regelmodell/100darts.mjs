// Independent rule model for 100darts. Pure functions: state + event -> new state.
// Every change of the running visit (dart, undo, fix) is judged by replaying
// the visit from the state at its start (`base`); `history` keeps the
// state before each of the last darts and fixes for undo.

const MAX_SEATS = 8;
const VISIT_DARTS = 3;
const BULL = 25;
const COUNT_STEP = 10;
const MAX_COUNT = 300;
const TARGETS = ['T20', 'T19', 'B', 'free'];
const MODES = ['together', 'against'];
const MISS = { n: 0, m: 0 };

export const RULE_TAGS = [
  'P-01', 'P-02', 'P-03', 'P-03/in', 'P-04', 'P-05', 'P-06', 'P-07', 'P-08',
  'P-09/winner', 'P-09/draw', 'P-09/none', 'P-10', 'P-11', 'P-12', 'P-13',
];

const clone = (value) => JSON.parse(JSON.stringify(value));

const UNDO_DEPTH = 80;
// A snapshot is a state without its undo history and rules.
const snapshot = (state) => { const { history, rules, ...rest } = state; return rest; };
const pushed = (history, ...snapshots) => [...history, ...snapshots].slice(-UNDO_DEPTH);
const fill = (count, value) => Array(count).fill(value);

function isValidDart(n, m) {
  if (!Number.isInteger(n) || !Number.isInteger(m)) return false;
  if (n === 0) return m === 0;
  if (n === BULL) return m === 1 || m === 2;
  return n >= 1 && n <= 20 && m >= 1 && m <= 3;
}

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  const { players = 1, darts = 100, target = 'T20', mode = 'together' } = options;
  if (!Number.isInteger(players) || players < 1 || players > MAX_SEATS) throw new Error('bad players');
  if (!Number.isInteger(darts) || darts < COUNT_STEP || darts > MAX_COUNT || darts % COUNT_STEP !== 0) throw new Error('bad darts');
  if (!TARGETS.includes(target)) throw new Error('bad target');
  if (!MODES.includes(mode)) throw new Error('bad mode');
  if (mode === 'against' && players < 2) throw new Error('against needs two seats');
  return { players, count: darts, target, mode };
}

function freshBase(o) {
  // log: the visits each seat has closed with `next`
  return { points: fill(o.players, 0), darts: fill(o.players, 0), inTarget: fill(o.players, 0), log: Array.from({ length: o.players }, () => []), turn: 0, over: false };
}

// More points, more darts in the target, lower seat.
function rankSeats(core) {
  const seats = core.points.map((_, seat) => seat);
  return seats.sort((a, b) => core.points[b] - core.points[a] || core.inTarget[b] - core.inTarget[a] || a - b);
}

const isDraw = (core, ranking) => ranking.length >= 2
  && core.points[ranking[0]] === core.points[ranking[1]]
  && core.inTarget[ranking[0]] === core.inTarget[ranking[1]];

const hasWinner = (o, core, ranking) => o.mode === 'against' && !isDraw(core, ranking);

function publish(o, core) {
  const ranking = core.over ? rankSeats(core) : null;
  return {
    points: core.points, darts: core.darts, inTarget: core.inTarget, log: core.log,
    turn: core.over ? null : core.turn, over: core.over,
    ranking, winner: ranking && hasWinner(o, core, ranking) ? ranking[0] : null,
  };
}

export function isInTarget(o, dart) {
  if (o.target === 'B') return dart.n === BULL;
  if (o.target === 'free') return false;
  return dart.n === Number(o.target.slice(1)) && dart.m === 3;
}

const visitLimit = (o, base) => Math.min(VISIT_DARTS, o.count - base.darts[base.turn]);

function replay(o, base, darts) {
  const core = clone(base);
  const limit = visitLimit(o, base);
  const visit = darts.slice(0, limit);
  const tagLists = visit.map((dart, k) => {
    core.points[core.turn] += dart.n * dart.m;
    core.darts[core.turn] += 1;
    const tags = ['P-02'];
    if (isInTarget(o, dart)) {
      core.inTarget[core.turn] += 1;
      tags.push('P-03/in');
    }
    if (k === limit - 1) tags.push('P-04');
    return tags;
  });
  return { core, visit, limit, tagLists };
}

function assemble(o, base, darts, history) {
  const { core, visit, limit, tagLists } = replay(o, base, darts);
  const state = {
    options: o, base, history, visit, visitOver: visit.length === limit,
    ...publish(o, core), rules: [],
  };
  return { state, tagLists };
}

export function start(options) {
  const o = readOptions(options);
  const { state } = assemble(o, freshBase(o), [], []);
  return { ...state, rules: ['P-01', 'P-03', 'P-10'] };
}

const ignored = (state, tag) => ({ ...state, rules: [tag] });

function throwDart(state, dart) {
  if (state.over) return ignored(state, 'P-07');
  if (state.visitOver) throw new Error('visit is over');
  const darts = [...state.visit, { n: dart.n, m: dart.m }];
  const { state: next, tagLists } = assemble(state.options, state.base, darts, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['P-11', ...tagLists[darts.length - 1]] };
}

function endTags(o, core) {
  const ranking = rankSeats(core);
  if (o.mode === 'together') return ['P-07', 'P-08', 'P-09/none'];
  return ['P-07', 'P-08', hasWinner(o, core, ranking) ? 'P-09/winner' : 'P-09/draw'];
}

// The last seat ends the game when it has thrown all its darts; otherwise the next seat throws.
function closeVisit(o, core) {
  if (core.turn === o.players - 1 && core.darts[core.turn] === o.count) {
    return { core: { ...core, over: true }, tags: endTags(o, { ...core, over: true }) };
  }
  return { core: { ...core, turn: (core.turn + 1) % o.players }, tags: ['P-06'] };
}

// The misses `next` adds to a visit with darts in it are one step for undo. The three misses on an empty visit are darts of their own.
function missSnapshots(state, darts) {
  if (darts.length === state.visit.length) return [];
  if (state.visit.length > 0) return [snapshot(state)];
  return darts.map((_, j) => (j === 0 ? snapshot(state) : snapshot(assemble(state.options, state.base, darts.slice(0, j), []).state)));
}

function passTurn(state) {
  if (state.over) return ignored(state, 'P-07');
  const o = state.options;
  const limit = visitLimit(o, state.base);
  const missing = limit - state.visit.length;
  const padded = [...state.visit, ...fill(missing, MISS)];
  const { core, tagLists } = replay(o, state.base, padded);
  const history = pushed(state.history, ...missSnapshots(state, padded));
  const rules = ['P-11', ...(missing > 0 ? ['P-05'] : []), ...tagLists.slice(state.visit.length).flat()];
  core.log[core.turn].push(padded.map(({ n, m }) => ({ n, m })));
  const closed = closeVisit(o, core);
  return { ...assemble(o, closed.core, [], history).state, rules: [...rules, ...closed.tags] };
}

// Undo takes back the last dart or fix of the game, also one that `next` has closed. After the end of the game it changes nothing.
function undo(state) {
  const closed = state.over && state.visit.length === 0;
  if (state.history.length === 0 || closed) return ignored(state, 'P-12');
  return { ...state.history[state.history.length - 1], history: state.history.slice(0, -1), rules: ['P-12'] };
}

function fix(state, event) {
  if (!Number.isInteger(event.i)) throw new Error('bad index');
  if (event.i < 1 || event.i > state.visit.length) return ignored(state, 'P-13');
  const darts = state.visit.map((dart, k) => (k === event.i - 1 ? { n: event.n, m: event.m } : dart));
  const { state: next, tagLists } = assemble(state.options, state.base, darts, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['P-13', ...tagLists.flat()] };
}

export function step(state, event) {
  if (!event || typeof event !== 'object') throw new Error('bad event');
  // The snapshots in `history` are never changed, so they are shared and not copied.
  const current = { ...clone(snapshot(state)), history: state.history, rules: state.rules };
  if (event.type === 'next') return passTurn(current);
  if (event.type === 'undo') return undo(current);
  if (event.type !== 'dart' && event.type !== 'fix') throw new Error('bad event type');
  if (!isValidDart(event.n, event.m)) throw new Error('bad dart');
  return event.type === 'dart' ? throwDart(current, event) : fix(current, event);
}
