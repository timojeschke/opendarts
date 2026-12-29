// Independent rule model for 121. Pure functions: state + event -> new state.
// A visit is judged by replaying its darts from the snapshot taken at its start,
// so undo and fix only replay a changed list of darts.

const FAIL_MODES = ['minus', 'cp'];
const PLUS_VALUES = [1, 5, 10];
const FIRST_TARGET = 121;
const MAX_TARGET = 170;
const MISS = { n: 0, m: 0 };

export const RULE_TAGS = [
  'O-01', 'O-02', 'O-03',
  'O-04/double', 'O-04/bullseye',
  'O-05/below', 'O-05/zero', 'O-05/one', 'O-06',
  'O-07', 'O-08',
  'O-09/check', 'O-09/last', 'O-09/limit', 'O-09/unreachable',
  'O-10', 'O-11', 'O-12', 'O-13', 'O-14', 'O-15', 'O-16', 'O-17',
  'O-18/raise', 'O-18/kept', 'O-19/minus', 'O-19/cp', 'O-20',
  'O-21/dart', 'O-21/next', 'O-22', 'O-23',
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

function readOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  const o = {
    players: options.players ?? 1,
    darts: options.darts ?? 9,
    fail: options.fail ?? 'minus',
    plus: options.plus ?? 1,
  };
  if (!Number.isInteger(o.players) || o.players < 1) throw new Error('bad players');
  if (!Number.isInteger(o.darts) || o.darts < 3 || o.darts > 30 || o.darts % 3 !== 0) throw new Error('bad darts');
  if (!FAIL_MODES.includes(o.fail)) throw new Error('bad fail');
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
    turn: 0, protected: FIRST_TARGET, highest: 0,
    begin: null, trail: [], rules: ['O-01', 'O-02'],
  };
  openVisit(s);
  return s;
}

const visitOver = (s) => s.bust || s.attemptResult !== null || s.visit.length === 3;
const successTarget = (s) => Math.min(MAX_TARGET, s.target + s.options.plus);

function recordCheck(s, dart, tags) {
  s.remaining = 0;
  s.attemptResult = 'check';
  s.thrown[s.thrown.length - 1].check = true;
  tags.push(dart.n === 25 ? 'O-04/bullseye' : 'O-04/double', 'O-09/check', 'O-20');
  if (s.dartsUsed >= s.options.darts) tags.push('O-09/last');
  s.highest = Math.max(s.highest, s.target);
  if (s.dartsUsed <= 3 && s.target < MAX_TARGET) {
    s.protected = Math.max(s.protected, successTarget(s));
    tags.push('O-18/raise');
  } else {
    tags.push('O-18/kept');
  }
}

function recordBust(s, left, tags) {
  tags.push(left < 0 ? 'O-05/below' : left === 0 ? 'O-05/zero' : 'O-05/one', 'O-06');
  s.remaining = s.visitStart;
  s.dartsUsed = s.begin.dartsUsed + 3;
  s.bust = true;
}

// Ends the attempt as a failure when the limit is reached or the rest cannot be checked any more.
function judgeFailure(s, tags) {
  tags.push('O-10');
  if (s.dartsUsed >= s.options.darts) {
    s.attemptResult = 'failure';
    tags.push('O-09/limit');
  } else if (minDarts(s.remaining) > s.options.darts - s.dartsUsed) {
    s.attemptResult = 'failure';
    tags.push('O-09/unreachable');
  }
}

function judgeDart(s, dart, tags) {
  const left = s.remaining - dart.n * dart.m;
  s.visit.push({ n: dart.n, m: dart.m });
  s.thrown.push({ n: dart.n, m: dart.m, seat: s.turn, remaining: s.remaining, check: false });
  s.dartsUsed += 1;
  tags.push('O-03', 'O-08');
  if (left === 0 && dart.m === 2) {
    recordCheck(s, dart, tags);
  } else {
    if (left < 2) recordBust(s, left, tags);
    else s.remaining = left;
    judgeFailure(s, tags);
  }
  if (s.attemptResult !== null) tags.push('O-11');
  if (visitOver(s)) tags.push('O-07');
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
  const tags = ['O-21/dart'];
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
    s.rules = ['O-22'];
    return s;
  }
  const r = { ...s.trail.pop(), trail: s.trail };
  // A restored question locks the page again (a second undo does nothing), unless that state was itself inside the open correction.
  r.corr = !!s.corr && (!questionOpen(r) || !!r.corr);
  r.rules = ['O-22'];
  return r;
}

function fix(s, event) {
  const inRange = s.begin !== null && event.i >= 1 && event.i <= s.visit.length;
  if (!inRange) {
    s.rules = ['O-23'];
    return s;
  }
  const tags = ['O-23'];
  const darts = s.visit.map((d, k) => (k === event.i - 1 ? { n: event.n, m: event.m } : d));
  s.trail.push(snapshot(s));
  const r = replay(s, darts, tags);
  r.corr = true;   // the correction stays open until its OK
  r.rules = tags;
  return r;
}

function passTurn(s, tags) {
  tags.push('O-15');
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
    tags.push('O-17');
  } else if (s.options.fail === 'cp') {
    s.target = s.protected;
    tags.push('O-19/cp');
  } else {
    s.target = Math.max(s.protected, s.target - 1);
    tags.push('O-19/minus');
  }
  tags.push('O-16');
  s.remaining = s.target;
  s.dartsUsed = 0;
  s.attemptResult = null;
  s.turn = (s.turn + 1) % s.options.players;
  openVisit(s);
  s.rules = tags;
  return s;
}

function next(s) {
  const tags = ['O-21/next'];
  s.filled = false;
  const count = s.visit.length;
  if (s.attemptResult !== null) {
    s.trail = [];
    return startNextAttempt(s, tags);
  }
  if (s.bust || count === 3) {
    tags.push('O-14');
    return passTurn(s, tags);
  }
  if (count === 0) {
    tags.push('O-12');
    for (let k = 0; k < 3 && !visitOver(s); k += 1) {
      s.trail.push(snapshot(s));
      judgeDart(s, MISS, tags);
    }
    return closeVisit(s, tags);
  } else {
    tags.push('O-13');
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
