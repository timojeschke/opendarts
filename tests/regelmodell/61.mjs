// Independent rule model for 61. Pure functions: state + event -> new state.
// A visit is judged by replaying its darts from the snapshot taken at its start,
// so undo and fix only replay a changed list of darts.

const PLUS_VALUES = [1, 5, 10];
const FIRST_TARGET = 61;
const MAX_TARGET = 170;
const MIN_TARGET = 2;
const HIGH_TARGET = 121;
const MISS = { n: 0, m: 0 };

export const RULE_TAGS = [
  'S-01', 'S-02', 'S-03',
  'S-04/double', 'S-04/bullseye',
  'S-05/below', 'S-05/zero', 'S-05/one', 'S-06',
  'S-07', 'S-08/low', 'S-08/high',
  'S-09/check', 'S-09/last', 'S-09/limit', 'S-09/unreachable',
  'S-10', 'S-11', 'S-12', 'S-13', 'S-14', 'S-15', 'S-16', 'S-17',
  'S-18/step', 'S-18/floor', 'S-19',
  'S-20/dart', 'S-20/next', 'S-21', 'S-22',
];

const clone = (value) => JSON.parse(JSON.stringify(value));
// The state before an input, kept for undo. Undo gives it back as it was, also over a visit that next has closed.
const snapshot = (s) => { const { trail, rules, ...rest } = s; return { ...clone({ ...rest, begin: null }), begin: s.begin }; };
// The start of the visit and the entries of the trail never change once stored, so all states share them: copying them made long games slow.
const copyState = (s) => ({ ...clone({ ...s, begin: null, trail: null }), begin: s.begin, trail: s.trail.slice() });

const MIN_FOUR = [159, 162, 163, 165, 166, 168, 169];
const MIN_THREE = [99, 102, 103, 105, 106, 108, 109, 160, 161, 164, 167, 170];

// Fewest darts that check r (2 to 170); Infinity when r cannot be checked at all.
function minDarts(r) {
  if (r < 2 || r > MAX_TARGET) return Infinity;
  if (MIN_FOUR.includes(r)) return 4;
  if (MIN_THREE.includes(r) || (r >= 111 && r <= 158)) return 3;
  if ((r % 2 === 0 && r <= 40) || r === 50) return 1;
  return 2;
}

function isValidDart(n, m) {
  if (!Number.isInteger(n) || !Number.isInteger(m)) return false;
  if (n === 0) return m === 0;
  if (n === 25) return m === 1 || m === 2;
  return n >= 1 && n <= 20 && m >= 1 && m <= 3;
}

const isDartLimit = (v) => Number.isInteger(v) && v >= 3 && v <= 30 && v % 3 === 0;

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  const o = {
    players: options.players ?? 1,
    darts: options.darts ?? 6,
    dartsHigh: options.dartsHigh ?? 9,
    plus: options.plus ?? 10,
  };
  if (!Number.isInteger(o.players) || o.players < 1) throw new Error('bad players');
  if (!isDartLimit(o.darts)) throw new Error('bad darts');
  if (!isDartLimit(o.dartsHigh)) throw new Error('bad dartsHigh');
  if (!PLUS_VALUES.includes(o.plus)) throw new Error('bad plus');
  return o;
}

// Opens a visit for the player on turn and keeps a snapshot of the state for replays.
function openVisit(s) {
  s.visit = [];
  s.bust = false;
  s.visitStart = s.remaining;
  const trail = s.trail;
  s.begin = null;
  s.trail = [];
  s.begin = clone(s);
  s.trail = trail;   // the trail goes on over a visit that next has closed (the end of an attempt empties it)
}

export function start(options) {
  const o = readOptions(options);
  const s = {
    options: o,
    target: FIRST_TARGET, remaining: FIRST_TARGET, dartsUsed: 0,
    visit: [], visitStart: FIRST_TARGET, bust: false, attemptResult: null,
    attempts: 0, checks: 0, thrown: [], history: [], streak: 0, bestStreak: 0,
    turn: 0, highest: 0,
    begin: null, trail: [], rules: ['S-01', 'S-02'],
  };
  openVisit(s);
  return s;
}

// The limit of darts depends on the target of the running attempt.
const limitOf = (s) => (s.target >= HIGH_TARGET ? s.options.dartsHigh : s.options.darts);
const visitOver = (s) => s.bust || s.attemptResult !== null || s.visit.length === 3;
const successTarget = (s) => Math.min(MAX_TARGET, s.target + s.options.plus);

function recordCheck(s, dart, tags) {
  s.remaining = 0;
  s.attemptResult = 'check';
  s.thrown[s.thrown.length - 1].check = true;
  tags.push(dart.n === 25 ? 'S-04/bullseye' : 'S-04/double', 'S-09/check', 'S-19');
  if (s.dartsUsed >= limitOf(s)) tags.push('S-09/last');
  s.highest = Math.max(s.highest, s.target);
}

function recordBust(s, left, tags) {
  tags.push(left < 0 ? 'S-05/below' : left === 0 ? 'S-05/zero' : 'S-05/one', 'S-06');
  s.remaining = s.visitStart;
  s.dartsUsed = s.begin.dartsUsed + 3;
  s.bust = true;
}

// Ends the attempt as a failure when the limit is reached or the rest cannot be checked any more.
function judgeFailure(s, tags) {
  tags.push('S-10');
  if (s.dartsUsed >= limitOf(s)) {
    s.attemptResult = 'failure';
    tags.push('S-09/limit');
  } else if (minDarts(s.remaining) > limitOf(s) - s.dartsUsed) {
    s.attemptResult = 'failure';
    tags.push('S-09/unreachable');
  }
}

function judgeDart(s, dart, tags) {
  const left = s.remaining - dart.n * dart.m;
  s.visit.push({ n: dart.n, m: dart.m });
  s.thrown.push({ n: dart.n, m: dart.m, seat: s.turn, remaining: s.remaining, check: false });
  s.dartsUsed += 1;
  tags.push('S-03', s.target >= HIGH_TARGET ? 'S-08/high' : 'S-08/low');
  if (left === 0 && dart.m === 2) {
    recordCheck(s, dart, tags);
  } else {
    if (left < 2) recordBust(s, left, tags);
    else s.remaining = left;
    judgeFailure(s, tags);
  }
  if (s.attemptResult !== null) tags.push('S-11');
  if (visitOver(s)) tags.push('S-07');
}

// Replays the given darts from the snapshot at the visit start; darts that no longer fit are dropped.
function replay(s, darts, tags) {
  const r = clone(s.begin);
  r.begin = s.begin;
  r.trail = s.trail;
  for (const dart of darts) {
    if (visitOver(r)) break;
    judgeDart(r, dart, tags);
  }
  return r;
}

function throwDart(s, dart) {
  const tags = ['S-20/dart'];
  s.trail.push(snapshot(s));
  const r = replay(s, [...s.visit, dart], tags);
  r.rules = tags;
  return r;
}

// The page blocks undo while the question after a dart or a fix is open (the attempt has ended or the visit is a bust).
// The filling of a next that ended the attempt can still be taken back.
function questionOpen(s) {
  return !s.filled && (s.bust || s.attemptResult !== null);
}

function undo(s) {
  // While a correction is open the page takes back exactly that correction, whatever question the corrected visit asks; the mode stays open.
  if (s.trail.length === 0 || (questionOpen(s) && !s.corr)) {
    s.rules = ['S-21'];
    return s;
  }
  const r = { ...s.trail.pop(), trail: s.trail };
  // A restored question locks the page again (a second undo does nothing), unless that state was itself inside the open correction.
  r.corr = !!s.corr && (!questionOpen(r) || !!r.corr);
  r.rules = ['S-21'];
  return r;
}

function fix(s, event) {
  const inRange = s.begin !== null && event.i >= 1 && event.i <= s.visit.length;
  if (!inRange) {
    s.rules = ['S-22'];
    return s;
  }
  const tags = ['S-22'];
  const darts = s.visit.map((d, k) => (k === event.i - 1 ? { n: event.n, m: event.m } : d));
  s.trail.push(snapshot(s));
  const r = replay(s, darts, tags);
  r.corr = true;   // the correction stays open until its OK
  r.rules = tags;
  return r;
}

function passTurn(s, tags) {
  tags.push('S-15');
  s.turn = (s.turn + 1) % s.options.players;
  openVisit(s);
  s.rules = tags;
  return s;
}

// next closed the visit of this seat. If it ended the attempt, the visit stays the running visit until the following next (the page holds the question); undo has nothing to go back to.
function closeVisit(s, tags) {
  if (s.attemptResult === null) return passTurn(s, tags);
  s.rules = tags;
  return s;
}

function startNextAttempt(s, tags) {
  s.attempts += 1;
  if (s.attemptResult === 'check') s.checks += 1;
  // The session list of attempts (newest first) and the streak of checks in a row, read by the statistics of the page.
  s.history.unshift({ target: s.target, ok: s.attemptResult === 'check', darts: s.dartsUsed });
  s.streak = s.attemptResult === 'check' ? s.streak + 1 : 0;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  if (s.attemptResult === 'check') {
    s.target = successTarget(s);
    tags.push('S-17');
  } else {
    tags.push(s.target <= MIN_TARGET ? 'S-18/floor' : 'S-18/step');
    s.target = Math.max(MIN_TARGET, s.target - 1);
  }
  tags.push('S-16');
  s.remaining = s.target;
  s.dartsUsed = 0;
  s.attemptResult = null;
  s.turn = (s.turn + 1) % s.options.players;
  openVisit(s);
  s.rules = tags;
  return s;
}

function next(s) {
  const tags = ['S-20/next'];
  s.filled = false;
  const count = s.visit.length;
  if (s.attemptResult !== null) {
    s.trail = [];
    return startNextAttempt(s, tags);
  }
  if (s.bust || count === 3) {
    tags.push('S-14');
    return passTurn(s, tags);
  }
  if (count === 0) {
    tags.push('S-12');
    for (let k = 0; k < 3 && !visitOver(s); k += 1) {
      s.trail.push(snapshot(s));
      judgeDart(s, MISS, tags);
    }
    return closeVisit(s, tags);
  } else {
    tags.push('S-13');
    s.trail.push(snapshot(s));
    s.dartsUsed += 3 - count;
    judgeFailure(s, tags);
  }
  s.filled = s.attemptResult !== null;
  return closeVisit(s, tags);
}

export function step(state, event) {
  if (!event || typeof event !== 'object') throw new Error('bad event');
  // 'fix' is the correction with its OK at once; 'fixopen' leaves the correction open until the event 'ok' (a button of the page).
  if (event.type === 'fix') {
    const offen = step(state, { ...event, type: 'fixopen' });
    return { ...step(offen, { type: 'ok' }), rules: offen.rules };
  }
  const s = copyState(state);
  if (event.type === 'dart') {
    if (!isValidDart(event.n, event.m)) throw new Error('bad dart');
    if (visitOver(s)) throw new Error('visit is over');
    s.corr = false;
    return throwDart(s, event);
  }
  if (event.type === 'next') { s.corr = false; return next(s); }
  if (event.type === 'undo') return undo(s);
  // The OK that closes the correction mode is a button of the page; it changes no rule state.
  if (event.type === 'ok') { s.corr = false; s.rules = []; return s; }
  if (event.type === 'fixopen') {
    if (!isValidDart(event.n, event.m) || !Number.isInteger(event.i)) throw new Error('bad fix');
    return fix(s, event);
  }
  throw new Error('bad event type');
}
