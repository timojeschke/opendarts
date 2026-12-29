// Independent rule model for x01. Pure functions: state + event -> new state.
// Each dart is judged by replaying the whole visit from the state at the start
// of the visit, so a bust can simply fall back to that start state.

const STARTS = [170, 301, 501, 701, 1001];
const OUTS = ['double', 'master', 'single'];
const INS = ['straight', 'double'];

export const RULE_TAGS = [
  'X-01', 'X-02', 'X-03/seat', 'X-03/wrap', 'X-03/early', 'X-04', 'X-05',
  'X-06/open', 'X-06/closed', 'X-07', 'X-08/double', 'X-08/treble', 'X-09',
  'X-10', 'X-11', 'X-12/double', 'X-12/master', 'X-12/single',
  'X-13', 'X-13/opened', 'X-14', 'X-15', 'X-16/set', 'X-16/match',
  'X-17', 'X-18', 'X-19',
];

const clone = (value) => JSON.parse(JSON.stringify(value));
const zeros = (n) => Array(n).fill(0);

// The sheet allows a miss only as 0/0 and the bull only with rings 1 and 2.
function isValidDart(n, m) {
  if (!Number.isInteger(n) || !Number.isInteger(m)) return false;
  if (n === 0) return m === 0;
  if (n === 25) return m === 1 || m === 2;
  return n >= 1 && n <= 20 && m >= 1 && m <= 3;
}

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  const players = Array.isArray(options.players) ? options.players.length : options.players;
  const sets = options.sets === undefined ? 0 : options.sets;
  const first = options.first === undefined ? 0 : options.first;
  if (!Number.isInteger(players) || players < 1) throw new Error('bad players');
  if (!STARTS.includes(options.start)) throw new Error('bad start');
  if (!OUTS.includes(options.out)) throw new Error('bad out');
  if (!INS.includes(options.in)) throw new Error('bad in');
  if (!Number.isInteger(options.legs) || options.legs < 1) throw new Error('bad legs');
  if (!Number.isInteger(sets) || sets < 0) throw new Error('bad sets');
  if (!Number.isInteger(first) || first < 0 || first >= players) throw new Error('bad first');
  return { players, start: options.start, out: options.out, in: options.in, legs: options.legs, sets, first };
}

function snapshot(state) {
  return { remaining: state.remaining[state.turn], opened: state.opened[state.turn] };
}

function clearVisit(state) {
  state.darts = 0;
  state.visit = [];
  state.bust = false;
  state.visitOver = false;
  state.visitStart = snapshot(state);
}

function beginLeg(state) {
  const o = state.options;
  state.remaining = Array(o.players).fill(o.start);
  state.opened = Array(o.players).fill(o.in === 'straight');
  state.legWinner = null;
  state.turn = state.legStarter;
  clearVisit(state);
}

export function start(options) {
  const o = readOptions(options);
  const state = {
    options: o,
    remaining: [], opened: [],
    legs: zeros(o.players), sets: zeros(o.players),
    turn: o.first, legStarter: o.first, setStarter: o.first,
    darts: 0, visit: [], visitStart: null,
    bust: false, visitOver: false, legWinner: null, winner: null,
    rules: ['X-01'],
  };
  beginLeg(state);
  return state;
}

// Judges the remaining score after a scoring dart: 'win', 'bust' or 'go'.
function judge(out, left, ring, tags) {
  if (left < 0) { tags.push('X-10'); return 'bust'; }
  if (left === 0) return judgeFinish(out, ring, tags);
  if (left === 1) {
    tags.push('X-12/' + out);
    return out === 'single' ? 'go' : 'bust';
  }
  return 'go';
}

function judgeFinish(out, ring, tags) {
  if (out === 'single') { tags.push('X-09'); return 'win'; }
  if (out === 'double' && ring === 2) { tags.push('X-07'); return 'win'; }
  if (out === 'master' && ring === 2) { tags.push('X-08/double'); return 'win'; }
  if (out === 'master' && ring === 3) { tags.push('X-08/treble'); return 'win'; }
  tags.push('X-11');
  return 'bust';
}

// Falling back to the visit start also undoes an opening double of this visit.
function bustResult(begin, openedNow, tags) {
  tags.push('X-13');
  if (!begin.opened && openedNow) tags.push('X-13/opened');
  return { remaining: begin.remaining, opened: begin.opened, bust: true, won: false, tags };
}

function applyDart(opts, begin, cur, dart) {
  const tags = [];
  const value = dart.n * dart.m;
  const unchanged = { remaining: cur.remaining, opened: cur.opened, bust: false, won: false, tags };
  if (value === 0) { tags.push('X-04'); return unchanged; }
  let opened = cur.opened;
  if (!opened) {
    if (dart.m !== 2) { tags.push('X-06/closed'); return unchanged; }
    opened = true;
    tags.push('X-06/open');
  } else if (opts.in === 'straight') {
    tags.push('X-05');
  }
  tags.push('X-02');
  const left = cur.remaining - value;
  const verdict = judge(opts.out, left, dart.m, tags);
  if (verdict === 'bust') return bustResult(begin, opened, tags);
  if (verdict === 'win') tags.push('X-14');
  return { remaining: left, opened, bust: false, won: verdict === 'win', tags };
}

function replay(opts, begin, darts) {
  let cur = { remaining: begin.remaining, opened: begin.opened };
  let result = null;
  for (const dart of darts) {
    result = applyDart(opts, begin, cur, dart);
    cur = { remaining: result.remaining, opened: result.opened };
  }
  return result;
}

// Only the dart that wins the match is counted in legs/sets at once.
function settleWin(state, tags) {
  const p = state.turn;
  const o = state.options;
  state.legWinner = p;
  const legsAfter = state.legs[p] + 1;
  if (o.sets === 0) {
    if (legsAfter < o.legs) return;
    state.legs[p] = legsAfter;
    state.winner = p;
    tags.push('X-15');
    return;
  }
  if (legsAfter >= o.legs && state.sets[p] + 1 >= o.sets) {
    state.legs = zeros(o.players);
    state.sets[p] += 1;
    state.winner = p;
    tags.push('X-16/match');
  }
}

function throwDart(state, dart) {
  const s = clone(state);
  const p = s.turn;
  s.visit.push({ n: dart.n, m: dart.m });
  const r = replay(s.options, s.visitStart, s.visit);
  s.darts = s.visit.length;
  s.remaining[p] = r.remaining;
  s.opened[p] = r.opened;
  s.bust = r.bust;
  s.visitOver = r.bust || r.won || s.darts === 3;
  if (r.won) settleWin(s, r.tags);
  s.rules = r.tags;
  return s;
}

function finishLeg(s) {
  const o = s.options;
  const w = s.legWinner;
  s.legs[w] += 1;
  if (o.sets > 0 && s.legs[w] >= o.legs) {
    s.sets[w] += 1;
    s.legs = zeros(o.players);
    s.setStarter = (s.setStarter + 1) % o.players;
    s.legStarter = s.setStarter;
    s.rules = ['X-16/set', 'X-18'];
  } else {
    s.legStarter = (s.legStarter + 1) % o.players;
    s.rules = ['X-17'];
  }
  beginLeg(s);
  return s;
}

function passThrow(s) {
  const players = s.options.players;
  const rules = [];
  if (s.darts < 3 && !s.bust && !s.visitOver) rules.push('X-03/early');
  rules.push(s.turn === players - 1 ? 'X-03/wrap' : 'X-03/seat');
  s.turn = (s.turn + 1) % players;
  clearVisit(s);
  s.rules = rules;
  return s;
}

export function step(state, event) {
  if (!event || typeof event !== 'object') throw new Error('bad event');
  if (event.type === 'dart') {
    if (!isValidDart(event.n, event.m)) throw new Error('bad dart');
  } else if (event.type !== 'next') {
    throw new Error('bad event type');
  }
  if (state.winner !== null) {
    const s = clone(state);
    s.rules = ['X-19'];
    return s;
  }
  if (event.type === 'dart') {
    if (state.visitOver) throw new Error('visit is over');
    return throwDart(state, event);
  }
  const s = clone(state);
  return s.legWinner !== null ? finishLeg(s) : passThrow(s);
}
