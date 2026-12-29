// Independent rule model for random. Pure functions: state + event -> new state.
// A visit is judged by replaying its darts from the snapshot taken at its start,
// so undo and fix only replay a changed list of darts.

const MIN_NUMBER = 2;
const MAX_NUMBER = 170;
const MAX_SEATS = 8;
const MISS = { n: 0, m: 0 };

export const RULE_TAGS = [
  'R-01', 'R-02', 'R-03', 'R-04', 'R-05/double', 'R-05/bullseye',
  'R-06/below', 'R-06/zero', 'R-06/one', 'R-07', 'R-08',
  'R-09/check', 'R-09/last', 'R-09/limit', 'R-09/unreachable',
  'R-10', 'R-11', 'R-12/misses', 'R-12/fill', 'R-12/pass', 'R-13',
  'R-14', 'R-15/over', 'R-15/goes', 'R-15/endless', 'R-16', 'R-17',
  'R-18/round', 'R-18/seat', 'R-19', 'R-20', 'R-21', 'R-22', 'R-23',
  'R-24', 'R-25', 'R-26',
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
  if (r < MIN_NUMBER || r > MAX_NUMBER) return Infinity;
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

const isNumber = (v) => Number.isInteger(v) && v >= MIN_NUMBER && v <= MAX_NUMBER;
const isDartLimit = (v) => Number.isInteger(v) && v >= 3 && v <= 30 && v % 3 === 0;
const isRoundLimit = (v) => v === 0 || (Number.isInteger(v) && v >= 5 && v <= 50 && v % 5 === 0);
const isAllowed = (o, n) => isNumber(n) && n >= o.from && n <= o.to && !(o.onlyCheckable && MIN_FOUR.includes(n));

function allowedCount(o) {
  let count = 0;
  for (let n = o.from; n <= o.to; n += 1) if (isAllowed(o, n)) count += 1;
  return count;
}

function checkDraws(o) {
  if (!Array.isArray(o.draws) || o.draws.length === 0) throw new Error('draws missing');
  o.draws.forEach((n, k) => {
    if (!isAllowed(o, n)) throw new Error('drawn number not allowed');
    if (k > 0 && allowedCount(o) > 1 && n === o.draws[k - 1]) throw new Error('same number drawn twice');
  });
}

function withDefaults(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  return {
    players: options.players ?? 1,
    from: options.from ?? 61,
    to: options.to ?? 170,
    onlyCheckable: options.onlyCheckable ?? 1,
    darts: options.darts ?? 30,
    rounds: options.rounds ?? 10,
    mode: options.mode ?? 'against',
    draws: options.draws,
  };
}

function assertValid(o) {
  if (!Number.isInteger(o.players) || o.players < 1 || o.players > MAX_SEATS) throw new Error('bad players');
  if (!isNumber(o.from) || !isNumber(o.to) || o.from > o.to) throw new Error('bad from or to');
  if (o.onlyCheckable !== 0 && o.onlyCheckable !== 1) throw new Error('bad onlyCheckable');
  if (!isDartLimit(o.darts)) throw new Error('bad darts');
  if (!isRoundLimit(o.rounds)) throw new Error('bad rounds');
  if (o.mode !== 'together' && o.mode !== 'against') throw new Error('bad mode');
  if (allowedCount(o) === 0) throw new Error('no allowed number');
  checkDraws(o);
}

function readOptions(options) {
  const o = withDefaults(options);
  assertValid(o);
  if (o.mode === 'against' && o.players < 2) throw new Error('against needs at least 2 seats');
  return o;
}

const isAgainst = (s) => s.options.mode === 'against';
// The quantities of the seat on turn: one value together, one per seat against.
const get = (s, key) => (isAgainst(s) ? s[key][s.turn] : s[key]);
const put = (s, key, value) => {
  if (isAgainst(s)) s[key][s.turn] = value;
  else s[key] = value;
};

// Opens a visit for the seat on turn and keeps a snapshot of the state for replays.
function openVisit(s) {
  s.visit = [];
  s.bust = false;
  s.visitStart = get(s, 'remaining');
  const trail = s.trail;
  s.begin = null;
  s.trail = [];
  s.begin = clone(s);
  s.trail = trail;   // the trail goes on over a visit that next has closed (the end of an attempt empties it)
}

export function start(options) {
  const o = readOptions(options);
  const target = o.draws[0];
  const together = o.mode === 'together';
  const perSeat = (value) => (together ? value : Array(o.players).fill(value));
  const s = {
    options: o, drawn: 1,
    target, remaining: perSeat(target), dartsUsed: perSeat(0),
    visit: [], visitStart: target, bust: false, attemptResult: perSeat(null),
    attempts: 0, thrown: [], history: [], streak: 0, bestStreak: 0,
    open: together ? null : Array(o.players).fill(true),
    turn: 0, starter: together ? null : 0, round: 1,
    checks: perSeat(0), dartsChecks: perSeat(0),
    over: false, ranking: null, winner: null,
    begin: null, trail: [], rules: ['R-01', 'R-02', 'R-03', 'R-13'],
  };
  if (!together) s.rules.push('R-16');
  openVisit(s);
  return s;
}

const visitOver = (s) => s.over || s.bust || get(s, 'attemptResult') !== null || s.visit.length === 3;

// Takes the next drawn number as the target; throws when the list of draws is used up.
function drawNumber(s, tags) {
  if (s.drawn >= s.options.draws.length) throw new Error('no drawn number left');
  s.target = s.options.draws[s.drawn];
  s.drawn += 1;
  tags.push('R-03');
}

function recordCheck(s, dart, tags) {
  put(s, 'remaining', 0);
  put(s, 'attemptResult', 'check');
  s.thrown[s.thrown.length - 1].check = true;
  tags.push(dart.n === 25 ? 'R-05/bullseye' : 'R-05/double', 'R-09/check');
  if (get(s, 'dartsUsed') >= s.options.darts) tags.push('R-09/last');
}

function recordBust(s, left, tags) {
  tags.push(left < 0 ? 'R-06/below' : left === 0 ? 'R-06/zero' : 'R-06/one');
  put(s, 'remaining', s.visitStart);
  const usedAtStart = isAgainst(s) ? s.begin.dartsUsed[s.turn] : s.begin.dartsUsed;
  put(s, 'dartsUsed', usedAtStart + 3);
  s.bust = true;
}

// Ends the attempt as a failure when the limit is reached or the rest cannot be checked any more.
function judgeFailure(s, tags) {
  tags.push('R-11');
  const used = get(s, 'dartsUsed');
  if (used >= s.options.darts) {
    put(s, 'attemptResult', 'failure');
    tags.push('R-09/limit');
  } else if (minDarts(get(s, 'remaining')) > s.options.darts - used) {
    put(s, 'attemptResult', 'failure');
    tags.push('R-09/unreachable');
  }
}

function addCheck(s, tags) {
  put(s, 'checks', get(s, 'checks') + 1);
  put(s, 'dartsChecks', get(s, 'dartsChecks') + get(s, 'dartsUsed'));
  tags.push('R-19');
}

// Together: the round counter grows with every attempt; the rounds option may end the game (R-15).
function endTogether(s, tags) {
  tags.push('R-14');
  if (s.attemptResult === 'check') addCheck(s, tags);
  s.round += 1;
  const limit = s.options.rounds;
  if (limit === 0) {
    tags.push('R-15/endless');
  } else if (s.round > limit) {
    s.over = true;
    s.turn = null;
    s.target = null;
    s.round = null;
    tags.push('R-15/over');
  } else {
    tags.push('R-15/goes');
  }
}

// Against: a check ends the round at once and loses the open attempts of the others (R-18).
function endAgainst(s, tags) {
  s.open[s.turn] = false;
  if (s.attemptResult[s.turn] === 'failure') {
    tags.push('R-18/seat');
    return;
  }
  addCheck(s, tags);
  tags.push('R-18/round');
  s.open.forEach((isOpen, seat) => {
    if (!isOpen) return;
    s.open[seat] = false;
    s.attemptResult[seat] = 'failure';
  });
}

function endAttempt(s, tags) {
  tags.push('R-10');
  s.attempts += 1;
  // The session list of attempts (newest first) and the streak of checks in a row, read by the statistics of the page.
  s.history.unshift({ target: s.target, ok: get(s, 'attemptResult') === 'check', darts: get(s, 'dartsUsed') });
  s.streak = get(s, 'attemptResult') === 'check' ? s.streak + 1 : 0;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  if (isAgainst(s)) endAgainst(s, tags);
  else endTogether(s, tags);
}

function judgeDart(s, dart, tags) {
  const left = get(s, 'remaining') - dart.n * dart.m;
  s.visit.push({ n: dart.n, m: dart.m });
  s.thrown.push({ n: dart.n, m: dart.m, seat: s.turn, remaining: get(s, 'remaining'), check: false });
  put(s, 'dartsUsed', get(s, 'dartsUsed') + 1);
  tags.push('R-04', 'R-08');
  if (left === 0 && dart.m === 2) {
    recordCheck(s, dart, tags);
  } else {
    if (left < MIN_NUMBER) recordBust(s, left, tags);
    else put(s, 'remaining', left);
    judgeFailure(s, tags);
  }
  if (get(s, 'attemptResult') !== null) endAttempt(s, tags);
  if (visitOver(s)) tags.push('R-07');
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
  const tags = ['R-24'];
  s.trail.push(snapshot(s));
  const r = replay(s, [...s.visit, dart], tags);
  r.rules = tags;
  return r;
}

// The page blocks undo while the question after a dart or a fix is open (the attempt has ended or the visit is a bust).
// The filling of a next that ended the attempt can still be taken back.
function questionOpen(s) {
  return !s.filled && (s.bust || get(s, 'attemptResult') !== null);
}

function undo(s) {
  // While a correction is open the page takes back exactly that correction, whatever question the corrected visit asks; the mode stays open.
  if (s.trail.length === 0 || (questionOpen(s) && !s.corr)) {
    s.rules = ['R-25'];
    return s;
  }
  const r = { ...s.trail.pop(), trail: s.trail };
  // A restored question locks the page again (a second undo does nothing), unless that state was itself inside the open correction.
  r.corr = !!s.corr && (!questionOpen(r) || !!r.corr);
  r.rules = ['R-25'];
  return r;
}

function fix(s, event) {
  const inRange = s.begin !== null && event.i >= 1 && event.i <= s.visit.length;
  if (!inRange) {
    s.rules = ['R-26'];
    return s;
  }
  const tags = ['R-26'];
  const darts = s.visit.map((d, k) => (k === event.i - 1 ? { n: event.n, m: event.m } : d));
  s.trail.push(snapshot(s));
  const r = replay(s, darts, tags);
  r.corr = true;   // the correction stays open until its OK
  r.rules = tags;
  return r;
}

// Against: the first seat after the thrower, seat 0 after the last, whose attempt is open (R-17).
function nextOpenSeat(s) {
  const seats = s.options.players;
  for (let k = 1; k <= seats; k += 1) {
    const seat = (s.turn + k) % seats;
    if (s.open[seat]) return seat;
  }
  return null;
}

// The ranking of the seats: more checks, then fewer darts for the checks, then the lower seat (R-21).
function rankSeats(s) {
  const seats = s.checks.map((_, i) => i);
  return seats.sort((a, b) => (s.checks[b] - s.checks[a]) || (s.dartsChecks[a] - s.dartsChecks[b]) || (a - b));
}

function finishGame(s, tags) {
  s.over = true;
  s.turn = null;
  s.target = null;
  s.round = null;
  s.ranking = rankSeats(s);
  s.winner = s.ranking[0];
  s.attemptResult = s.attemptResult.map(() => null);
  s.visit = [];
  s.bust = false;
  s.begin = null;
  s.trail = [];
  tags.push('R-21', 'R-22', 'R-15/over');
}

// Against: no attempt is open any more, so the round is over (R-20); the next round has a new number and starter.
function endRound(s, tags) {
  tags.push('R-20');
  s.round += 1;
  if (s.options.rounds > 0 && s.round > s.options.rounds) return finishGame(s, tags);
  drawNumber(s, tags);
  const seats = s.options.players;
  s.remaining = Array(seats).fill(s.target);
  s.dartsUsed = Array(seats).fill(0);
  s.attemptResult = Array(seats).fill(null);
  s.open = Array(seats).fill(true);
  s.starter = (s.starter + 1) % seats;
  s.turn = s.starter;
  tags.push('R-16');
  return openVisit(s);
}

function passTurn(s, tags) {
  if (isAgainst(s)) {
    const seat = nextOpenSeat(s);
    tags.push('R-17');
    if (seat === null) endRound(s, tags);
    else {
      s.turn = seat;
      openVisit(s);
    }
  } else {
    s.turn = (s.turn + 1) % s.options.players;
    tags.push('R-14');
    openVisit(s);
  }
  s.rules = tags;
  return s;
}

// Together: the next attempt has the next drawn number (R-14); against: the next turn or round (R-17, R-20).
function startNextAttempt(s, tags) {
  if (!isAgainst(s)) {
    drawNumber(s, tags);
    s.remaining = s.target;
    s.dartsUsed = 0;
    s.attemptResult = null;
  }
  return passTurn(s, tags);
}

// The end of an attempt closes the visit: undo and fix have nothing to act on any more.
function closeVisit(s, tags) {
  if (get(s, 'attemptResult') === null) return passTurn(s, tags);
  s.rules = tags;
  return s;
}

function next(s) {
  const tags = ['R-24'];
  s.filled = false;
  const count = s.visit.length;
  if (get(s, 'attemptResult') !== null) {
    s.trail = [];
    return startNextAttempt(s, tags);
  }
  if (s.bust || count === 3) {
    tags.push('R-12/pass');
    return passTurn(s, tags);
  }
  if (count === 0) {
    tags.push('R-12/misses');
    for (let k = 0; k < 3 && !visitOver(s); k += 1) {
      s.trail.push(snapshot(s));
      judgeDart(s, MISS, tags);
    }
    return closeVisit(s, tags);
  } else {
    tags.push('R-12/fill');
    s.trail.push(snapshot(s));
    put(s, 'dartsUsed', get(s, 'dartsUsed') + 3 - count);
    judgeFailure(s, tags);
    if (get(s, 'attemptResult') !== null) endAttempt(s, tags);
  }
  s.filled = get(s, 'attemptResult') !== null;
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
  } else if (event.type === 'fixopen') {
    if (!isValidDart(event.n, event.m) || !Number.isInteger(event.i)) throw new Error('bad fix');
  } else if (event.type !== 'next' && event.type !== 'undo' && event.type !== 'ok') {
    throw new Error('bad event type');
  }
  if (s.over) {
    s.rules = ['R-23'];
    return s;
  }
  if (event.type === 'dart') {
    if (visitOver(s)) throw new Error('visit is over');
    s.corr = false;
    return throwDart(s, event);
  }
  if (event.type === 'next') { s.corr = false; return next(s); }
  if (event.type === 'undo') return undo(s);
  // The OK that closes the correction mode is a button of the page; it changes no rule state.
  if (event.type === 'ok') { s.corr = false; s.rules = []; return s; }
  return fix(s, event);
}
