// Independent rule model for t20. Pure functions: state + event -> new state.
// Every change of the running visit (dart, undo, fix) is judged by replaying
// the visit from the state at its start (`base`); `history` keeps the
// state before each of the last darts and fixes for undo.

const MAX_SEATS = 8;
const VISIT_DARTS = 3;
const BULL = 25;
const BOARD = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const TARGETS = ['T20', 'T19', 'T18', 'B', 'D'];
const MODES = ['together', 'against'];
const VISITS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
const MISS = { n: 0, m: 0 };

export const RULE_TAGS = [
  'T-01', 'T-02/treble', 'T-02/single', 'T-02/neighbour', 'T-02/other',
  'T-03/bullseye', 'T-03/outer', 'T-03/number', 'T-03/miss',
  'T-04/double', 'T-04/other', 'T-04/miss', 'T-05', 'T-06', 'T-07', 'T-08',
  'T-09', 'T-09/same', 'T-10', 'T-11', 'T-12/winner', 'T-12/draw', 'T-12/none',
  'T-13', 'T-14', 'T-15', 'T-16',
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
  const { players = 1, target = 'T20', visits = 10, minus = 1, mode = 'together' } = options;
  if (!Number.isInteger(players) || players < 1 || players > MAX_SEATS) throw new Error('bad players');
  if (!TARGETS.includes(target)) throw new Error('bad target');
  if (!VISITS.includes(visits)) throw new Error('bad visits');
  if (minus !== 0 && minus !== 1) throw new Error('bad minus');
  if (!MODES.includes(mode)) throw new Error('bad mode');
  if (mode === 'against' && players < 2) throw new Error('against needs two seats');
  return { players, target, visits, minus, mode };
}

function neighbours(number) {
  const at = BOARD.indexOf(number);
  return [BOARD[(at + BOARD.length - 1) % BOARD.length], BOARD[(at + 1) % BOARD.length]];
}

// The value k of a dart and the tags that explain it.
export function worth(o, dart) {
  const missValue = o.minus === 1 ? -1 : 0;
  const isMiss = dart.n === 0;
  if (o.target === 'B') {
    if (dart.n === BULL) return dart.m === 2 ? { k: 3, tags: ['T-03/bullseye'] } : { k: 1, tags: ['T-03/outer'] };
    return isMiss ? { k: missValue, tags: ['T-03/miss', 'T-05'] } : { k: 0, tags: ['T-03/number'] };
  }
  if (o.target === 'D') {
    if (dart.m === 2) return { k: 3, tags: ['T-04/double'] };
    return isMiss ? { k: missValue, tags: ['T-04/miss', 'T-05'] } : { k: 0, tags: ['T-04/other'] };
  }
  const number = Number(o.target.slice(1));
  if (dart.n === number) return dart.m === 3 ? { k: 3, tags: ['T-02/treble'] } : { k: 1, tags: ['T-02/single'] };
  if (neighbours(number).includes(dart.n)) return { k: 0, tags: ['T-02/neighbour'] };
  return { k: missValue, tags: ['T-02/other', 'T-05'] };
}

function freshBase(o) {
  return {
    points: fill(o.players, 0), fullHits: fill(o.players, 0), visitsDone: fill(o.players, 0),
    log: Array.from({ length: o.players }, () => []),   // the visits each seat has closed with `next`, three darts each
    turn: 0, over: false,
  };
}

// More points, more full hits, lower seat.
function rankSeats(core) {
  const seats = core.points.map((_, seat) => seat);
  return seats.sort((a, b) => core.points[b] - core.points[a] || core.fullHits[b] - core.fullHits[a] || a - b);
}

const isDraw = (core, ranking) => ranking.length >= 2
  && core.points[ranking[0]] === core.points[ranking[1]]
  && core.fullHits[ranking[0]] === core.fullHits[ranking[1]];

const hasWinner = (o, core, ranking) => o.mode === 'against' && o.players >= 2 && !isDraw(core, ranking);

function publish(o, core) {
  const ranking = core.over ? rankSeats(core) : null;
  return {
    points: core.points, fullHits: core.fullHits, visitsDone: core.visitsDone, log: core.log,
    turn: core.over ? null : core.turn, over: core.over,
    ranking, winner: ranking && hasWinner(o, core, ranking) ? ranking[0] : null,
  };
}

function replay(o, base, darts) {
  const core = clone(base);
  const visit = darts.slice(0, VISIT_DARTS);
  const tagLists = visit.map((dart) => {
    const { k, tags } = worth(o, dart);
    core.points[core.turn] += k;
    if (k === 3) core.fullHits[core.turn] += 1;
    return k === 3 ? [...tags, 'T-06'] : tags;
  });
  if (visit.length === VISIT_DARTS) tagLists[VISIT_DARTS - 1].push('T-07');
  return { core, visit, tagLists };
}

function assemble(o, base, darts, history) {
  const { core, visit, tagLists } = replay(o, base, darts);
  const state = {
    options: o, base, history, visit, visitOver: visit.length === VISIT_DARTS,
    ...publish(o, core), rules: [],
  };
  return { state, tagLists };
}

export function start(options) {
  const o = readOptions(options);
  const { state } = assemble(o, freshBase(o), [], []);
  return { ...state, rules: ['T-01', 'T-06', 'T-13'] };
}

const ignored = (state, tag) => ({ ...state, rules: [tag] });

function throwDart(state, dart) {
  if (state.over) return ignored({ ...state, held: false, final: true }, 'T-10');
  if (state.visitOver) throw new Error('visit is over');
  const darts = [...state.visit, { n: dart.n, m: dart.m }];
  const { state: next, tagLists } = assemble(state.options, state.base, darts, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['T-14', ...tagLists[darts.length - 1]] };
}

// The first seat after the thrower that still has visits to throw; the thrower itself comes last.
function nextSeat(o, core) {
  for (let step = 1; step <= o.players; step += 1) {
    const seat = (core.turn + step) % o.players;
    if (core.visitsDone[seat] < o.visits) return seat;
  }
  throw new Error('no seat has visits left');
}

function closeVisit(o, core) {
  core.visitsDone[core.turn] += 1;
  if (core.visitsDone.every((done) => done >= o.visits)) {
    core.over = true;
    const ranking = rankSeats(core);
    const verdict = hasWinner(o, core, ranking) ? 'T-12/winner' : (o.mode === 'against' ? 'T-12/draw' : 'T-12/none');
    return { core, tags: ['T-10', 'T-11', verdict] };
  }
  const seat = nextSeat(o, core);
  const tags = seat === core.turn ? ['T-09', 'T-09/same'] : ['T-09'];
  return { core: { ...core, turn: seat }, tags };
}

// The misses `next` adds to a visit with darts in it are one step for undo. The three misses on an empty visit are darts of their own.
function missSnapshots(state, darts) {
  if (darts.length === state.visit.length) return [];
  if (state.visit.length > 0) return [snapshot(state)];
  return darts.map((_, j) => (j === 0 ? snapshot(state) : snapshot(assemble(state.options, state.base, darts.slice(0, j), []).state)));
}

function passTurn(state) {
  if (state.over) return ignored({ ...state, held: false, final: true }, 'T-10');
  const o = state.options;
  const missing = VISIT_DARTS - state.visit.length;
  const padded = [...state.visit, ...fill(missing, MISS)];
  const { core, tagLists } = replay(o, state.base, padded);
  const history = pushed(state.history, ...missSnapshots(state, padded));
  const rules = ['T-14', ...(missing > 0 ? ['T-08'] : []), ...tagLists.slice(state.visit.length).flat()];
  core.log[core.turn].push(padded.map(({ n, m }) => ({ n, m })));
  const closed = closeVisit(o, core);
  return { ...assemble(o, closed.core, [], history).state, held: closed.core.over && state.visit.length > 0 && missing > 0, rules: [...rules, ...closed.tags] };
}

// Undo takes back the last dart or fix of the game, also one that `next` has closed. After the end of the game it changes nothing.
function undo(state) {
  const closed = state.over && !state.held && (state.visit.length === 0 || state.final);
  if (state.history.length === 0 || closed) return ignored(state, 'T-15');
  return { ...state.history[state.history.length - 1], history: state.history.slice(0, -1), rules: ['T-15'] };
}

function fix(state, event) {
  if (!Number.isInteger(event.i)) throw new Error('bad index');
  if (event.i < 1 || event.i > state.visit.length) return ignored(state, 'T-16');
  if (state.final) return ignored(state, 'T-16');
  const darts = state.visit.map((dart, k) => (k === event.i - 1 ? { n: event.n, m: event.m } : dart));
  const { state: next, tagLists } = assemble(state.options, state.base, darts, pushed(state.history, snapshot(state)));
  return { ...next, rules: ['T-16', ...tagLists.flat()] };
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
