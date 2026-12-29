// Independent rule model for halveit. Pure functions: state + event -> new state.
// Every change of the running visit (dart, undo, fix) is judged by replaying
// the visit from the state at its start (`base`); `history` keeps the
// state before each of the last darts and fixes for undo.

const MAX_SEATS = 8;
const VISIT_DARTS = 3;
const ROUNDS = 8;
const BULL = 25;
const STANDARD_LIST = [20, 16, 'D', 17, 18, 'T', 19, 'B'];
const LISTS = ['standard', 'random'];
const STARTS = [40, 0];
const MISS = { n: 0, m: 0 };

export const RULE_TAGS = [
  'H-01/standard', 'H-01/random', 'H-02', 'H-03/number', 'H-03/double', 'H-03/treble', 'H-03/bull', 'H-03/nohit',
  'H-04', 'H-05', 'H-06/halve', 'H-06/kept', 'H-07', 'H-08/seat', 'H-08/wrap', 'H-09',
  'H-10', 'H-11/winner', 'H-11/draw', 'H-11/single', 'H-12', 'H-13', 'H-14',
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

// Five different numbers, one D and one T among the first seven entries, B last.
function isRandomShape(list) {
  if (!Array.isArray(list) || list.length !== ROUNDS || list[ROUNDS - 1] !== 'B') return false;
  const front = list.slice(0, ROUNDS - 1);
  const numbers = front.filter((entry) => Number.isInteger(entry) && entry >= 1 && entry <= 20);
  const letters = front.filter((entry) => typeof entry === 'string').sort().join('');
  return numbers.length === 5 && new Set(numbers).size === 5 && letters === 'DT';
}

function targetList(list, given) {
  if (list === 'standard') {
    if (given !== undefined) throw new Error('targets only with list random');
    return [...STANDARD_LIST];
  }
  if (!isRandomShape(given)) throw new Error('bad targets');
  return [...given];
}

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  const { players = 1, list = 'standard', start = 40 } = options;
  if (!Number.isInteger(players) || players < 1 || players > MAX_SEATS) throw new Error('bad players');
  if (!LISTS.includes(list)) throw new Error('bad list');
  if (!STARTS.includes(start)) throw new Error('bad start');
  return { players, list, start, targets: targetList(list, options.targets) };
}

function freshBase(o) {
  // log: the visits each seat has closed with `next`, three darts each
  return { points: fill(o.players, o.start), halvings: fill(o.players, 0), log: Array.from({ length: o.players }, () => []), turn: 0, round: 1, over: false };
}

// More points, fewer halvings, lower seat.
function rankSeats(core) {
  const seats = core.points.map((_, seat) => seat);
  return seats.sort((a, b) => core.points[b] - core.points[a] || core.halvings[a] - core.halvings[b] || a - b);
}

const isDraw = (core, ranking) => ranking.length >= 2
  && core.points[ranking[0]] === core.points[ranking[1]]
  && core.halvings[ranking[0]] === core.halvings[ranking[1]];

function publish(o, core) {
  const ranking = core.over ? rankSeats(core) : null;
  const winner = ranking && o.players >= 2 && !isDraw(core, ranking) ? ranking[0] : null;
  return {
    targets: o.targets, points: core.points, halvings: core.halvings, log: core.log,
    round: core.round, target: o.targets[core.round - 1],
    turn: core.over ? null : core.turn, over: core.over, ranking, winner,
  };
}

// Which kind of hit a dart is on the target of the round, or null.
export function hitKind(dart, target) {
  if (dart.n === 0) return null;
  if (target === 'D') return dart.m === 2 ? 'double' : null;
  if (target === 'T') return dart.m === 3 ? 'treble' : null;
  if (target === 'B') return dart.n === BULL ? 'bull' : null;
  return dart.n === target ? 'number' : null;
}

function replay(o, base, darts) {
  const core = clone(base);
  const target = o.targets[base.round - 1];
  const seat = base.turn;
  const visit = darts.slice(0, VISIT_DARTS);
  const kinds = visit.map((dart) => hitKind(dart, target));
  const tagLists = visit.map((dart, k) => {
    if (kinds[k] === null) return ['H-03/nohit'];
    core.points[seat] += dart.n * dart.m;
    return ['H-03/' + kinds[k], 'H-04'];
  });
  if (visit.length === VISIT_DARTS) tagLists[VISIT_DARTS - 1].push(...judgeVisit(core, seat, kinds));
  return { core, visit, tagLists };
}

function judgeVisit(core, seat, kinds) {
  if (kinds.some((kind) => kind !== null)) return ['H-05', 'H-06/kept'];
  core.points[seat] = Math.floor(core.points[seat] / 2);
  core.halvings[seat] += 1;
  return ['H-05', 'H-06/halve'];
}

function assemble(o, base, darts, history) {
  const { core, visit, tagLists } = replay(o, base, darts);
  const state = {
    options: o, base, history, visit, visitOver: visit.length === VISIT_DARTS,
    ...publish(o, core), rules: [],
  };
  return { state, tagLists, core };
}

export function start(options) {
  const o = readOptions(options);
  const { state } = assemble(o, freshBase(o), [], []);
  return { ...state, rules: ['H-01/' + o.list, 'H-02'] };
}

const ignored = (state, tag) => ({ ...state, rules: [tag] });

function throwDart(state, dart) {
  if (state.over) return ignored(state, 'H-09');
  if (state.visitOver) throw new Error('visit is over');
  const darts = [...state.visit, { n: dart.n, m: dart.m }];
  const { state: next, tagLists } = assemble(state.options, state.base, darts, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['H-12', ...tagLists[darts.length - 1]] };
}

// The last seat of round 8 ends the game; the last seat of any other round starts the next round.
function moveTurn(o, core) {
  if (core.turn < o.players - 1) return { core: { ...core, turn: core.turn + 1 }, tags: ['H-08/seat'] };
  if (core.round === ROUNDS) return { core: { ...core, over: true }, tags: ['H-09', 'H-10', endTag(o, core)] };
  return { core: { ...core, turn: 0, round: core.round + 1 }, tags: ['H-08/wrap'] };
}

function endTag(o, core) {
  if (o.players < 2) return 'H-11/single';
  return isDraw(core, rankSeats(core)) ? 'H-11/draw' : 'H-11/winner';
}

// The misses `next` adds to a visit with darts in it are one step for undo. The three misses on an empty visit are darts of their own.
function missSnapshots(state, darts) {
  if (darts.length === state.visit.length) return [];
  if (state.visit.length > 0) return [snapshot(state)];
  return darts.map((_, j) => (j === 0 ? snapshot(state) : snapshot(assemble(state.options, state.base, darts.slice(0, j), []).state)));
}

function passTurn(state) {
  if (state.over) return ignored(state, 'H-09');
  const o = state.options;
  const missing = VISIT_DARTS - state.visit.length;
  const padded = [...state.visit, ...fill(missing, MISS)];
  const { core, tagLists } = replay(o, state.base, padded);
  const history = pushed(state.history, ...missSnapshots(state, padded));
  const rules = ['H-12', ...(missing > 0 ? ['H-07'] : []), ...tagLists.slice(state.visit.length).flat()];
  core.log[core.turn].push(padded.map(({ n, m }) => ({ n, m })));
  const moved = moveTurn(o, core);
  return { ...assemble(o, moved.core, [], history).state, rules: [...rules, ...moved.tags] };
}

// Undo takes back the last dart or fix of the game, also one that `next` has closed. After the end of the game it changes nothing.
function undo(state) {
  const closed = state.over && state.visit.length === 0;
  if (state.history.length === 0 || closed) return ignored(state, 'H-13');
  return { ...state.history[state.history.length - 1], history: state.history.slice(0, -1), rules: ['H-13'] };
}

function fix(state, event) {
  if (!Number.isInteger(event.i)) throw new Error('bad index');
  if (event.i < 1 || event.i > state.visit.length) return ignored(state, 'H-14');
  const darts = state.visit.map((dart, k) => (k === event.i - 1 ? { n: event.n, m: event.m } : dart));
  const { state: next, tagLists } = assemble(state.options, state.base, darts, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['H-14', ...tagLists.flat()] };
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
