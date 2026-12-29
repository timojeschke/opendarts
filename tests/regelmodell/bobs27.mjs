// Independent rule model for bobs27. Pure functions: state + event -> new state.
// Every change of the running visit (dart, undo, fix) is judged by replaying
// the visit from the state at its start (`base`); `history` keeps the
// state before each of the last darts and fixes for undo.

const MAX_SEATS = 8;
const VISIT_DARTS = 3;
const START_SCORE = 27;
const BULL = 25;
const BULL_VALUE = 50;
const OUT_AT = ['below', 'zero'];

export const RULE_TAGS = [
  'B-01', 'B-01/bull', 'B-02', 'B-02/bull', 'B-03', 'B-04/hit', 'B-04/nohit',
  'B-05/hit', 'B-05/miss', 'B-06/out', 'B-06/finished', 'B-07', 'B-08',
  'B-09', 'B-09/same', 'B-10', 'B-11', 'B-12', 'B-13/winner', 'B-13/single',
  'B-14', 'B-15', 'B-16', 'B-17',
];

const clone = (value) => JSON.parse(JSON.stringify(value));

const UNDO_DEPTH = 60;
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
  const { players = 1, bull = 1, outAt = 'below' } = options;
  if (!Number.isInteger(players) || players < 1 || players > MAX_SEATS) throw new Error('bad players');
  if (bull !== 0 && bull !== 1) throw new Error('bad bull');
  if (!OUT_AT.includes(outAt)) throw new Error('bad outAt');
  return { players, bull, outAt };
}

function targetsOf(o) {
  const doubles = Array.from({ length: 20 }, (_, i) => i + 1);
  return o.bull === 1 ? [...doubles, BULL] : doubles;
}

export const worthOf = (target) => (target === BULL ? BULL_VALUE : 2 * target);
const isHit = (dart, target) => dart.n === target && dart.m === 2;
const isClosed = (core, seat) => core.out[seat] || core.finished[seat];

function maxScore(o) {
  const sum = targetsOf(o).reduce((total, target) => total + worthOf(target), 0);
  return START_SCORE + 3 * sum;
}

function freshBase(o) {
  return {
    score: fill(o.players, START_SCORE), position: fill(o.players, 0),
    out: fill(o.players, false), finished: fill(o.players, false),
    log: [],   // every dart in throw order: { seat, ziel, n, m }
    turn: 0, round: 1, over: false,
  };
}

// Seats that are not out first, then higher score, then more settled targets, then lower seat.
function rankSeats(core) {
  const seats = core.score.map((_, seat) => seat);
  const order = (a, b) => (
    Number(core.out[a]) - Number(core.out[b])
    || core.score[b] - core.score[a]
    || core.position[b] - core.position[a]
    || a - b
  );
  return seats.sort(order);
}

function publish(o, core) {
  const ranking = core.over ? rankSeats(core) : null;
  const laneOpen = !core.over && !isClosed(core, core.turn);
  return {
    score: core.score, position: core.position, out: core.out, finished: core.finished,
    turn: core.over ? null : core.turn,
    target: laneOpen ? targetsOf(o)[core.position[core.turn]] : null,
    round: core.round, over: core.over, log: core.log,
    ranking, winner: ranking && o.players >= 2 ? ranking[0] : null,
  };
}

function closeLane(o, core) {
  const seat = core.turn;
  core.out[seat] = o.outAt === 'zero' ? core.score[seat] <= 0 : core.score[seat] < 0;
  core.finished[seat] = !core.out[seat] && core.position[seat] === targetsOf(o).length;
  if (!isClosed(core, seat)) return [];
  const tags = ['B-07', core.out[seat] ? 'B-06/out' : 'B-06/finished'];
  if (core.score[seat] === maxScore(o)) tags.push('B-14');
  return tags;
}

// The third dart of a visit settles it: hits add, no hit subtracts, the seat moves on.
function settle(o, core, darts, target) {
  const seat = core.turn;
  const worth = worthOf(target);
  const hits = darts.filter((dart) => isHit(dart, target)).length;
  core.score[seat] += hits > 0 ? hits * worth : -worth;
  core.position[seat] += 1;
  const tags = [hits > 0 ? 'B-05/hit' : 'B-05/miss', 'B-02'];
  if (target === BULL) tags.push('B-02/bull');
  tags.push(...closeLane(o, core));
  if (core.out.every((_, s) => isClosed(core, s))) {
    core.over = true;
    tags.push('B-11', 'B-12', o.players >= 2 ? 'B-13/winner' : 'B-13/single');
  }
  return tags;
}

// Returns the base after the darts and the tags of every dart.
function replay(o, base, darts) {
  const core = clone(base);
  const target = targetsOf(o)[base.position[base.turn]];
  const tagLists = darts.map((dart) => [isHit(dart, target) ? 'B-04/hit' : 'B-04/nohit']);
  core.log.push(...darts.map(({ n, m }) => ({ seat: base.turn, ziel: target, n, m })));
  if (darts.length === VISIT_DARTS) tagLists[VISIT_DARTS - 1].push(...settle(o, core, darts, target));
  return { core, tagLists };
}

function assemble(o, base, visit, history) {
  const { core, tagLists } = replay(o, base, visit);
  const state = {
    options: o, base, history, visit, visitOver: visit.length === VISIT_DARTS,
    ...publish(o, core), rules: [],
  };
  return { state, tagLists };
}

export function start(options) {
  const o = readOptions(options);
  const { state } = assemble(o, freshBase(o), [], []);
  const rules = ['B-01', 'B-03'];
  if (o.bull === 1) rules.push('B-01/bull');
  return { ...state, rules };
}

const ignored = (state, tag) => ({ ...state, rules: [tag] });

function throwDart(state, dart) {
  if (state.over) return ignored({ ...state, held: false, final: true }, 'B-11');
  if (state.visitOver) throw new Error('visit is over');
  const visit = [...state.visit, { n: dart.n, m: dart.m }];
  const { state: next, tagLists } = assemble(state.options, state.base, visit, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['B-15', ...tagLists[visit.length - 1]] };
}

// The first seat after the thrower whose lane is open; the thrower itself comes last.
function nextSeat(core) {
  const seats = core.out.length;
  for (let step = 1; step <= seats; step += 1) {
    const seat = (core.turn + step) % seats;
    if (!isClosed(core, seat)) return { seat, same: seat === core.turn };
  }
  throw new Error('no open lane');
}

function moveTurn(core) {
  const { seat, same } = nextSeat(core);
  const tags = ['B-09'];
  if (same) tags.push('B-09/same');
  const seats = core.out.length;
  const wraps = seats >= 2 && seat <= core.turn;
  if (wraps) tags.push('B-10');
  return { core: { ...core, turn: seat, round: core.round + (wraps ? 1 : 0) }, tags };
}

// The misses `next` adds to a visit with darts in it are one step for undo. The three misses on an empty visit are darts of their own.
function missSnapshots(state, darts) {
  if (darts.length === state.visit.length) return [];
  if (state.visit.length > 0) return [snapshot(state)];
  return darts.map((_, j) => (j === 0 ? snapshot(state) : snapshot(assemble(state.options, state.base, darts.slice(0, j), []).state)));
}

function passTurn(state) {
  if (state.over) return ignored({ ...state, held: false, final: true }, 'B-11');
  const o = state.options;
  const missing = VISIT_DARTS - state.visit.length;
  const padded = [...state.visit, ...fill(missing, { n: 0, m: 0 })];
  const { core, tagLists } = replay(o, state.base, padded);
  const history = pushed(state.history, ...missSnapshots(state, padded));
  const rules = ['B-15', ...(missing > 0 ? ['B-08'] : []), ...tagLists.slice(state.visit.length).flat()];
  if (core.over) return { ...assemble(o, core, [], history).state, held: state.visit.length > 0 && missing > 0, rules };
  const moved = moveTurn(core);
  return { ...assemble(o, moved.core, [], history).state, rules: [...rules, ...moved.tags] };
}

// Undo takes back the last dart or fix of the game, also one that `next` has closed. After the end of the game it changes nothing.
function undo(state) {
  const closed = state.over && !state.held && (state.visit.length === 0 || state.final);
  if (state.history.length === 0 || closed) return ignored(state, 'B-16');
  return { ...state.history[state.history.length - 1], history: state.history.slice(0, -1), rules: ['B-16'] };
}

function fix(state, event) {
  if (!Number.isInteger(event.i)) throw new Error('bad index');
  if (event.i < 1 || event.i > state.visit.length) return ignored(state, 'B-17');
  if (state.final) return ignored(state, 'B-17');
  const visit = state.visit.map((dart, k) => (k === event.i - 1 ? { n: event.n, m: event.m } : dart));
  const { state: next, tagLists } = assemble(state.options, state.base, visit, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['B-17', ...tagLists.flat()] };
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
