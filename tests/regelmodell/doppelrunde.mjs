// Independent rule model for doppelrunde. Pure functions: state + event -> new state.
// Every change of the running visit (dart, undo, fix) is judged by replaying
// the visit from the state at its start (`base`); `history` keeps the
// state before each of the last darts and fixes for undo.

const MAX_SEATS = 8;
const VISIT_DARTS = 3;
const BULL = 25;
const POPULAR = [20, 16, 8, 18, 12, 10, 25, 4, 14, 6, 2, 9, 19, 17, 15, 13, 11, 7, 5, 3, 1];
const ORDERS = ['row', 'popular', 'random'];
const MODES = ['together', 'against'];
const DARTS_PER_DOUBLE = [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30];
const MISS = { n: 0, m: 0 };

export const RULE_TAGS = [
  'D-01', 'D-02/row', 'D-02/popular', 'D-02/random', 'D-03/hit', 'D-03/nohit', 'D-03/outer',
  'D-04', 'D-05', 'D-06/hit', 'D-06/limit', 'D-07', 'D-08', 'D-09', 'D-10',
  'D-11', 'D-11/same', 'D-11/skip', 'D-12', 'D-13', 'D-14', 'D-15/winner', 'D-15/none',
  'D-16', 'D-17', 'D-18', 'D-19',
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

function rowList(bull) {
  const doubles = Array.from({ length: 20 }, (_, i) => i + 1);
  return bull === 1 ? [...doubles, BULL] : doubles;
}

function isPermutation(list, reference) {
  if (!Array.isArray(list) || list.length !== reference.length) return false;
  const sorted = (items) => [...items].sort((a, b) => a - b).join(',');
  return sorted(list) === sorted(reference);
}

function targetList(order, bull, given) {
  if (order !== 'random') {
    if (given !== undefined) throw new Error('targets only with order random');
    return order === 'row' ? rowList(bull) : POPULAR.filter((target) => bull === 1 || target !== BULL);
  }
  if (!isPermutation(given, rowList(bull))) throw new Error('bad targets');
  return [...given];
}

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  const { players = 1, order = 'row', dartsPerDouble = 9, bull = 1, mode = 'together' } = options;
  if (!Number.isInteger(players) || players < 1 || players > MAX_SEATS) throw new Error('bad players');
  if (!ORDERS.includes(order)) throw new Error('bad order');
  if (!DARTS_PER_DOUBLE.includes(dartsPerDouble)) throw new Error('bad dartsPerDouble');
  if (bull !== 0 && bull !== 1) throw new Error('bad bull');
  if (!MODES.includes(mode)) throw new Error('bad mode');
  if (mode === 'against' && players < 2) throw new Error('against needs two seats');
  const targets = targetList(order, bull, options.targets);
  return { players, order, dartsPerDouble, bull, mode, targets };
}

const lanesOf = (o) => (o.mode === 'against' ? o.players : 1);
const laneOf = (o, seat) => (o.mode === 'against' ? seat : 0);
const isLaneDone = (o, core, lane) => core.position[lane] >= o.targets.length;
const isVisitOver = (o, core, visit) => visit.length >= VISIT_DARTS || isLaneDone(o, core, laneOf(o, core.turn));
const allDone = (o, core) => core.position.every((_, lane) => isLaneDone(o, core, lane));

function freshBase(o) {
  const lanes = lanesOf(o);
  return {
    position: fill(lanes, 0), hits: fill(lanes, 0), darts: fill(lanes, 0), dartsOnTarget: fill(lanes, 0),
    log: [],   // every dart in throw order: { seat, ziel, n, m }
    turn: 0, round: 1, over: false,
  };
}

// More hits, further position, fewer darts, lower seat.
function rankSeats(core) {
  const seats = core.hits.map((_, seat) => seat);
  const order = (a, b) => (
    core.hits[b] - core.hits[a] || core.position[b] - core.position[a]
    || core.darts[a] - core.darts[b] || a - b
  );
  return seats.sort(order);
}

function publish(o, core) {
  const lane = laneOf(o, core.turn);
  const perLane = (list) => (o.mode === 'against' ? list : list[0]);
  const ranking = core.over && o.mode === 'against' ? rankSeats(core) : null;
  const running = !core.over && !isLaneDone(o, core, lane);
  return {
    targets: o.targets, position: perLane(core.position), hits: perLane(core.hits),
    darts: perLane(core.darts), dartsOnTarget: perLane(core.dartsOnTarget),
    target: running ? o.targets[core.position[lane]] : null,
    turn: core.over ? null : core.turn, round: core.round, over: core.over,
    log: core.log, ranking, winner: ranking ? ranking[0] : null,
  };
}

function hitTag(dart, target) {
  if (dart.n === target && dart.m === 2) return 'D-03/hit';
  return target === BULL && dart.n === BULL ? 'D-03/outer' : 'D-03/nohit';
}

function endOfGameTags(o) {
  const tags = ['D-13'];
  if (o.mode === 'against') tags.push('D-14');
  tags.push(o.mode === 'against' ? 'D-15/winner' : 'D-15/none');
  return tags;
}

// Judges one dart of the seat on turn; returns its tags.
function applyDart(o, core, dart) {
  const lane = laneOf(o, core.turn);
  const target = o.targets[core.position[lane]];
  const tag = hitTag(dart, target);
  const tags = ['D-05', tag];
  core.log.push({ seat: core.turn, ziel: target, n: dart.n, m: dart.m });
  core.darts[lane] += 1;
  core.dartsOnTarget[lane] += 1;
  if (tag === 'D-03/hit') core.hits[lane] += 1;
  const limitReached = o.dartsPerDouble > 0 && core.dartsOnTarget[lane] >= o.dartsPerDouble;
  if (tag === 'D-03/hit' || limitReached) {
    core.position[lane] += 1;
    core.dartsOnTarget[lane] = 0;
    tags.push(tag === 'D-03/hit' ? 'D-06/hit' : 'D-06/limit');
  }
  if (isLaneDone(o, core, lane)) tags.push('D-08');
  if (allDone(o, core)) {
    core.over = true;
    tags.push(...endOfGameTags(o));
  }
  return tags;
}

// Darts that cannot exist any more (the visit is over earlier) are dropped.
function replay(o, base, darts) {
  const core = clone(base);
  const visit = [];
  const tagLists = [];
  for (const dart of darts) {
    if (isVisitOver(o, core, visit)) break;
    const tags = applyDart(o, core, dart);
    visit.push(dart);
    if (isVisitOver(o, core, visit)) tags.push('D-09');
    tagLists.push(tags);
  }
  return { core, visit, tagLists };
}

function assemble(o, base, darts, history) {
  const { core, visit, tagLists } = replay(o, base, darts);
  const state = {
    options: o, base, history, visit, visitOver: isVisitOver(o, core, visit),
    ...publish(o, core), rules: [],
  };
  return { state, tagLists, core };
}

export function start(options) {
  const o = readOptions(options);
  const { state } = assemble(o, freshBase(o), [], []);
  const rules = ['D-01', 'D-02/' + o.order, 'D-04', 'D-07', 'D-16'];
  return { ...state, rules };
}

const ignored = (state, tag) => ({ ...state, rules: [tag] });

function throwDart(state, dart) {
  if (state.over) return ignored({ ...state, held: false, final: true }, 'D-13');
  if (state.visitOver) throw new Error('visit is over');
  const darts = [...state.visit, { n: dart.n, m: dart.m }];
  const { state: next, tagLists } = assemble(state.options, state.base, darts, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['D-17', ...tagLists[darts.length - 1]] };
}

// Against: the first seat after the thrower with an open lane, the thrower itself last.
// Together: simply the next seat.
function nextSeat(o, core) {
  for (let step = 1; step <= o.players; step += 1) {
    const seat = (core.turn + step) % o.players;
    if (o.mode === 'together' || !isLaneDone(o, core, seat)) return { seat, skipped: step > 1 && o.mode === 'against' };
  }
  throw new Error('no open lane');
}

function moveTurn(o, core) {
  const { seat, skipped } = nextSeat(o, core);
  const tags = ['D-11'];
  if (seat === core.turn) tags.push('D-11/same');
  if (skipped) tags.push('D-11/skip');
  const wraps = o.players >= 2 && seat <= core.turn;
  if (wraps) tags.push('D-12');
  return { core: { ...core, turn: seat, round: core.round + (wraps ? 1 : 0) }, tags };
}

// The misses `next` adds to a visit with darts in it are one step for undo. The three misses on an empty visit are darts of their own.
function missSnapshots(state, darts) {
  if (darts.length === state.visit.length) return [];
  if (state.visit.length > 0) return [snapshot(state)];
  return darts.map((_, j) => (j === 0 ? snapshot(state) : snapshot(assemble(state.options, state.base, darts.slice(0, j), []).state)));
}

function passTurn(state) {
  if (state.over) return ignored({ ...state, held: false, final: true }, 'D-13');
  const o = state.options;
  const padded = [...state.visit, ...fill(VISIT_DARTS, MISS)];
  const { core, visit, tagLists } = replay(o, state.base, padded);
  const history = pushed(state.history, ...missSnapshots(state, visit));
  const rules = ['D-17', ...(visit.length > state.visit.length ? ['D-10'] : []), ...tagLists.slice(state.visit.length).flat()];
  if (core.over) return { ...assemble(o, core, [], history).state, held: state.visit.length > 0 && visit.length > state.visit.length, rules };
  const moved = moveTurn(o, core);
  return { ...assemble(o, moved.core, [], history).state, rules: [...rules, ...moved.tags] };
}

// Undo takes back the last dart or fix of the game, also one that `next` has closed. After the end of the game it changes nothing.
function undo(state) {
  const closed = state.over && !state.held && (state.visit.length === 0 || state.final);
  if (state.history.length === 0 || closed) return ignored(state, 'D-18');
  return { ...state.history[state.history.length - 1], history: state.history.slice(0, -1), rules: ['D-18'] };
}

function fix(state, event) {
  if (!Number.isInteger(event.i)) throw new Error('bad index');
  if (event.i < 1 || event.i > state.visit.length) return ignored(state, 'D-19');
  if (state.final) return ignored(state, 'D-19');
  const darts = state.visit.map((dart, k) => (k === event.i - 1 ? { n: event.n, m: event.m } : dart));
  const { state: next, tagLists } = assemble(state.options, state.base, darts, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['D-19', ...tagLists.flat()] };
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
