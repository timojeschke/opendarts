// Independent rule model for cricket. Pure functions: state + event -> new state.
// Marks are counted one by one, so closing a number and scoring with the
// left-over marks of the same dart falls out of the loop by itself.

const NUMBERS = [15, 16, 17, 18, 19, 20, 25];
const VARIANTS = ['standard', 'cut'];
const LIMITS = [0, 15, 20, 25];

export const RULE_TAGS = [
  'C-01', 'C-02/multi', 'C-03', 'C-04', 'C-05', 'C-06', 'C-07',
  'C-08/seat', 'C-08/round', 'C-08/early', 'C-09', 'C-10',
  'C-11', 'C-11/other', 'C-11/thrower', 'C-11/seat',
  'C-12', 'C-13', 'C-14/marks', 'C-14/seat', 'C-15', 'C-16',
];

const clone = (value) => JSON.parse(JSON.stringify(value));

function isValidDart(n, m) {
  if (!Number.isInteger(n) || !Number.isInteger(m)) return false;
  if (n === 0) return m === 0;
  if (n === 25) return m === 1 || m === 2;
  return n >= 1 && n <= 20 && m >= 1 && m <= 3;
}

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  const players = Array.isArray(options.players) ? options.players.length : options.players;
  const limit = options.limit === undefined ? 0 : options.limit;
  if (!Number.isInteger(players) || players < 1) throw new Error('bad players');
  if (!VARIANTS.includes(options.variant)) throw new Error('bad variant');
  if (!LIMITS.includes(limit)) throw new Error('bad limit');
  return { players, variant: options.variant, limit };
}

function emptyMarks() {
  const marks = {};
  for (const num of NUMBERS) marks[num] = 0;
  return marks;
}

export function start(options) {
  const o = readOptions(options);
  return {
    options: o,
    marks: Array.from({ length: o.players }, emptyMarks),
    points: Array(o.players).fill(0),
    dartsThrown: Array(o.players).fill(0),
    turn: 0, round: 1, darts: 0,
    visitOver: false, winner: null,
    rules: [],
  };
}

const closedByAll = (s, num) => s.marks.every((m) => m[num] >= 3);
const isOpen = (s, p, num) => s.marks[p][num] < 3;

// One mark beyond the third: decides who (if anyone) gets the number's value.
function scoreExtraMark(s, p, num, tags) {
  if (s.options.players === 1) { tags.push('C-15'); return false; }
  if (closedByAll(s, num)) { tags.push('C-06'); return false; }
  if (s.options.variant === 'standard') {
    const someoneOpen = s.marks.some((_, o) => o !== p && isOpen(s, o, num));
    if (!someoneOpen) return false;
    s.points[p] += num;
    tags.push('C-04');
    return true;
  }
  let scored = false;
  s.marks.forEach((_, o) => {
    if (o === p || !isOpen(s, o, num)) return;
    s.points[o] += num;
    scored = true;
  });
  if (scored) tags.push('C-05');
  return scored;
}

function applyMarks(s, p, dart, tags) {
  if (!NUMBERS.includes(dart.n)) { tags.push('C-01'); return; }
  if (dart.m > 1) tags.push('C-02/multi');
  let closedNow = false;
  let scored = false;
  for (let k = 0; k < dart.m; k += 1) {
    if (isOpen(s, p, dart.n)) {
      s.marks[p][dart.n] += 1;
      closedNow = closedNow || s.marks[p][dart.n] === 3;
    } else {
      tags.push('C-03');
      scored = scoreExtraMark(s, p, dart.n, tags) || scored;
    }
  }
  if (closedNow && scored) tags.push('C-07');
}

const allClosed = (s, p) => NUMBERS.every((num) => s.marks[p][num] >= 3);

function meetsPoints(s, p) {
  const others = s.points.filter((_, o) => o !== p);
  return s.options.variant === 'standard'
    ? others.every((pts) => s.points[p] >= pts)
    : others.every((pts) => s.points[p] <= pts);
}

// The win is checked for every player after every dart, not only the thrower.
function settleDartWin(s, thrower, tags) {
  const candidates = [];
  for (let p = 0; p < s.options.players; p += 1) {
    if (allClosed(s, p) && meetsPoints(s, p)) candidates.push(p);
  }
  if (candidates.length === 0) return;
  tags.push(s.options.variant === 'standard' ? 'C-09' : 'C-10', 'C-11');
  const throwerWins = candidates.includes(thrower);
  s.winner = throwerWins ? thrower : candidates[0];
  if (candidates.length === 1 && !throwerWins) tags.push('C-11/other');
  // C-11/thrower counts only when the seat order alone would pick someone else: otherwise both readings of the rule agree
  if (candidates.length > 1 && !throwerWins) tags.push('C-11/seat');
  if (candidates.length > 1 && throwerWins && thrower !== candidates[0]) tags.push('C-11/thrower');
  if (s.options.players === 1) tags.push('C-15');
  s.visitOver = true;
}

function throwDart(state, dart) {
  const s = clone(state);
  const tags = [];
  applyMarks(s, s.turn, dart, tags);
  s.darts += 1;
  s.dartsThrown[s.turn] += 1;
  if (s.darts === 3) s.visitOver = true;
  settleDartWin(s, s.turn, tags);
  s.rules = tags;
  return s;
}

const totalMarks = (s, p) => NUMBERS.reduce((sum, num) => sum + s.marks[p][num], 0);

function settleLimit(state) {
  const s = clone(state);
  const tags = ['C-12', 'C-13'];
  s.dartsThrown[s.turn] += 3 - s.darts;
  const seats = s.points.map((_, p) => p);
  const best = s.options.variant === 'standard' ? Math.max(...s.points) : Math.min(...s.points);
  let leaders = seats.filter((p) => s.points[p] === best);
  if (leaders.length > 1) {
    const mostMarks = Math.max(...leaders.map((p) => totalMarks(s, p)));
    leaders = leaders.filter((p) => totalMarks(s, p) === mostMarks);
    tags.push(leaders.length === 1 ? 'C-14/marks' : 'C-14/seat');
  }
  s.winner = leaders[0];
  s.visitOver = true;
  s.rules = tags;
  return s;
}

function passThrow(state) {
  const s = clone(state);
  const last = s.options.players - 1;
  const tags = [];
  if (s.darts < 3) tags.push('C-08/early');
  s.dartsThrown[s.turn] += 3 - s.darts;
  s.turn = s.turn === last ? 0 : s.turn + 1;
  if (s.turn === 0) { s.round += 1; tags.push('C-08/round'); } else tags.push('C-08/seat');
  s.darts = 0;
  s.visitOver = false;
  s.rules = tags;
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
    s.rules = ['C-16'];
    return s;
  }
  if (event.type === 'dart') {
    if (state.visitOver) throw new Error('visit is over');
    return throwDart(state, event);
  }
  const o = state.options;
  const endsGame = o.limit > 0 && state.turn === o.players - 1 && state.round === o.limit;
  return endsGame ? settleLimit(state) : passThrow(state);
}
