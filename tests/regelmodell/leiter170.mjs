// Independent rule model for leiter170. Pure functions: state + event -> new state.
// A visit is judged by replaying its darts from the snapshot taken at its start,
// so undo and fix only replay a changed list of darts.

const PLUS_VALUES = [1, 5, 10];
const FAIL_VALUES = ['stay', 'minus', 'start'];
const MIN_RUNG = 2;
const MAX_RUNG = 170;
const MAX_SEATS = 8;
const MISS = { n: 0, m: 0 };

export const RULE_TAGS = [
  'L-01', 'L-02', 'L-03',
  'L-04', 'L-05/double', 'L-05/bullseye', 'L-06/below', 'L-06/zero', 'L-06/one',
  'L-07', 'L-08', 'L-09/check', 'L-09/last', 'L-09/limit', 'L-09/unreachable',
  'L-10', 'L-11/misses', 'L-11/fill', 'L-11/pass', 'L-12',
  'L-13/step', 'L-13/bogey', 'L-14/stay', 'L-14/minus', 'L-14/bogey', 'L-14/start',
  'L-15/highest', 'L-15/finish', 'L-16', 'L-17', 'L-18',
  'L-19', 'L-20', 'L-21', 'L-22', 'L-23', 'L-24', 'L-25',
  'L-26', 'L-27', 'L-28',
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
  if (r < MIN_RUNG || r > MAX_RUNG) return Infinity;
  if (MIN_FOUR.includes(r)) return 4;
  if (MIN_THREE.includes(r) || (r >= 111 && r <= 158)) return 3;
  if ((r % 2 === 0 && r <= 40) || r === 50) return 1;
  return 2;
}

const isBogey = (r) => MIN_FOUR.includes(r);

function isValidDart(n, m) {
  if (!Number.isInteger(n) || !Number.isInteger(m)) return false;
  if (n === 0) return m === 0;
  if (n === 25) return m === 1 || m === 2;
  return n >= 1 && n <= 20 && m >= 1 && m <= 3;
}

const isRung = (v) => Number.isInteger(v) && v >= MIN_RUNG && v <= MAX_RUNG;
const isDartLimit = (v) => Number.isInteger(v) && v >= 3 && v <= 30 && v % 3 === 0;

// Last rung of the ladder (L-02): `to`, with "only checkable" the largest number at most `to` that is no bogey.
function lastRung(o) {
  let rung = o.to;
  if (o.onlyCheckable) while (isBogey(rung) && rung > o.from) rung -= 1;
  return rung;
}

// First rung of a seat (L-03); null when every rung is skipped (L-02).
function firstRung(o) {
  let rung = o.from;
  if (!o.onlyCheckable) return rung;
  while (isBogey(rung) && rung < o.to) rung += 1;
  return isBogey(rung) ? null : rung;
}

function withDefaults(options) {
  if (!options || typeof options !== 'object') throw new Error('options missing');
  return {
    players: options.players ?? 1,
    from: options.from ?? 61,
    to: options.to ?? 170,
    onlyCheckable: options.onlyCheckable ?? 1,
    darts: options.darts ?? 9,
    plus: options.plus ?? 1,
    fail: options.fail ?? 'stay',
    mode: options.mode ?? 'together',
    // The best values the profiles of the seats hold before the game: { best: [rung per seat], bestDarts: [darts per seat] }. No rule
    // reads them; only the values kept at the end of the game depend on them.
    presets: options.presets ?? null,
  };
}

function assertValid(o) {
  if (!Number.isInteger(o.players) || o.players < 1 || o.players > MAX_SEATS) throw new Error('bad players');
  if (!isRung(o.from) || !isRung(o.to) || o.from > o.to) throw new Error('bad from or to');
  if (o.onlyCheckable !== 0 && o.onlyCheckable !== 1) throw new Error('bad onlyCheckable');
  if (!isDartLimit(o.darts)) throw new Error('bad darts');
  if (!PLUS_VALUES.includes(o.plus)) throw new Error('bad plus');
  if (!FAIL_VALUES.includes(o.fail)) throw new Error('bad fail');
  if (o.mode !== 'together' && o.mode !== 'against') throw new Error('bad mode');
  if (firstRung(o) === null) throw new Error('no rung left');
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
  const first = firstRung(o);
  const seats = o.mode === 'against' ? o.players : 1;
  const perSeat = (value) => (o.mode === 'against' ? Array(seats).fill(value) : value);
  const s = {
    options: o,
    rung: perSeat(first), remaining: perSeat(first), dartsUsed: perSeat(0),
    visit: [], visitStart: first, bust: false, attemptResult: null,
    attempts: 0, checks: 0, thrown: [], history: [], streak: 0, bestStreak: 0,
    seatAttempts: Array(o.players).fill(0), seatChecks: Array(o.players).fill(0),
    finishDarts: o.mode === 'against' ? Array(seats).fill(null) : null,
    turn: 0, highest: perSeat(0), totalDarts: perSeat(0),
    done: o.mode === 'against' ? Array(seats).fill(false) : null,
    round: o.mode === 'against' ? 1 : null,
    over: false, ranking: null, winner: null,
    begin: null, trail: [], rules: ['L-01', 'L-02', 'L-03', 'L-16'],
  };
  if (o.mode === 'against') s.rules.push('L-19');
  openVisit(s);
  return s;
}

const visitOver = (s) => s.bust || s.attemptResult !== null || s.visit.length === 3 || s.over;

// Next rung after a success on rung z (L-13). The ladder ends on its last rung (L-02): a bogey at the top is never a rung.
function rungAfterSuccess(o, z) {
  const top = lastRung(o);
  let n = Math.min(top, z + o.plus);
  if (!o.onlyCheckable) return { rung: n, tag: 'L-13/step' };
  while (isBogey(n) && n < top) n += 1;
  return { rung: n, tag: top < o.to && z + o.plus > top ? 'L-13/bogey' : 'L-13/step' };
}

// Next rung after a failure on rung z (L-14). With "only checkable" the ladder never goes below its first rung.
function rungAfterFailure(o, z) {
  if (o.fail === 'stay') return { rung: z, tag: 'L-14/stay' };
  const bottom = firstRung(o);
  if (o.fail === 'start') return { rung: bottom, tag: 'L-14/start' };
  let n = Math.max(bottom, z - 1);
  if (o.onlyCheckable) while (isBogey(n) && n > bottom) n -= 1;
  return { rung: n, tag: bottom > o.from && z - 1 < bottom ? 'L-14/bogey' : 'L-14/minus' };
}

function recordCheck(s, dart, tags) {
  put(s, 'remaining', 0);
  s.attemptResult = 'check';
  s.thrown[s.thrown.length - 1].check = true;
  tags.push(dart.n === 25 ? 'L-05/bullseye' : 'L-05/double', 'L-09/check', 'L-15/highest');
  if (get(s, 'dartsUsed') >= s.options.darts) tags.push('L-09/last');
  put(s, 'highest', Math.max(get(s, 'highest'), get(s, 'rung')));
}

function recordBust(s, left, tags) {
  tags.push(left < 0 ? 'L-06/below' : left === 0 ? 'L-06/zero' : 'L-06/one');
  put(s, 'remaining', s.visitStart);
  const usedAtStart = isAgainst(s) ? s.begin.dartsUsed[s.turn] : s.begin.dartsUsed;
  put(s, 'dartsUsed', usedAtStart + 3);
  s.bust = true;
}

// Ends the attempt as a failure when the limit is reached or the rest cannot be checked any more.
function judgeFailure(s, tags) {
  tags.push('L-12');
  const used = get(s, 'dartsUsed');
  if (used >= s.options.darts) {
    s.attemptResult = 'failure';
    tags.push('L-09/limit');
  } else if (minDarts(get(s, 'remaining')) > s.options.darts - used) {
    s.attemptResult = 'failure';
    tags.push('L-09/unreachable');
  }
}

// The seats in the order of the ranking (L-23); the first one is the winner (L-24).
function rankSeats(s) {
  const key = (i) => [
    s.done[i] ? 0 : 1, s.done[i] ? s.totalDarts[i] : 0,
    -s.highest[i], -s.rung[i], s.totalDarts[i], i,
  ];
  const before = (a, b) => {
    const ka = key(a);
    const kb = key(b);
    const at = ka.findIndex((v, k) => v !== kb[k]);
    return ka[at] - kb[at];
  };
  return s.done.map((_, i) => i).sort(before);
}

function finishAgainst(s, tags) {
  s.over = true;
  s.turn = null;
  s.ranking = rankSeats(s);
  s.winner = s.ranking[0];
  tags.push('L-22', 'L-23', 'L-24');
}

// Together: the ladder ends at once with a check on the top rung (L-18).
function endTogether(s, tags) {
  tags.push('L-17');
  if (s.attemptResult === 'check' && s.rung >= lastRung(s.options)) {
    s.over = true;
    s.turn = null;
    s.finishDarts = s.totalDarts;
    tags.push('L-15/finish', 'L-18');
  }
}

// Against: the seat gets its new attempt at once (L-21); a finished ladder makes it done (L-19).
function endAgainst(s, tags) {
  const rung = get(s, 'rung');
  tags.push('L-21');
  if (s.attemptResult === 'check' && rung >= lastRung(s.options)) {
    s.done[s.turn] = true;
    s.finishDarts[s.turn] = s.totalDarts[s.turn];
    tags.push('L-15/finish', 'L-19');
  } else {
    const found = s.attemptResult === 'check' ? rungAfterSuccess(s.options, rung) : rungAfterFailure(s.options, rung);
    put(s, 'rung', found.rung);
    tags.push(found.tag);
  }
  put(s, 'remaining', get(s, 'rung'));
  put(s, 'dartsUsed', 0);
  if (s.done.every(Boolean)) finishAgainst(s, tags);
}

function endAttempt(s, tags) {
  tags.push('L-10');
  put(s, 'totalDarts', get(s, 'totalDarts') + get(s, 'dartsUsed'));
  s.attempts += 1;
  s.seatAttempts[s.turn] += 1;
  if (s.attemptResult === 'check') { s.checks += 1; s.seatChecks[s.turn] += 1; }
  // The session list of attempts (newest first) and the streak of checks in a row, read by the statistics of the page.
  s.history.unshift({ target: get(s, 'rung'), ok: s.attemptResult === 'check', darts: get(s, 'dartsUsed') });
  s.streak = s.attemptResult === 'check' ? s.streak + 1 : 0;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  if (isAgainst(s)) endAgainst(s, tags);
  else endTogether(s, tags);
}

function judgeDart(s, dart, tags) {
  const left = get(s, 'remaining') - dart.n * dart.m;
  s.visit.push({ n: dart.n, m: dart.m });
  s.thrown.push({ n: dart.n, m: dart.m, seat: s.turn, remaining: get(s, 'remaining'), check: false });
  put(s, 'dartsUsed', get(s, 'dartsUsed') + 1);
  tags.push('L-04', 'L-08');
  if (left === 0 && dart.m === 2) {
    recordCheck(s, dart, tags);
  } else {
    if (left < MIN_RUNG) recordBust(s, left, tags);
    else put(s, 'remaining', left);
    judgeFailure(s, tags);
  }
  if (s.attemptResult !== null) endAttempt(s, tags);
  if (visitOver(s)) tags.push('L-07');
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
  const tags = ['L-26'];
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
    s.rules = ['L-27'];
    return s;
  }
  const r = { ...s.trail.pop(), trail: s.trail };
  // A restored question locks the page again (a second undo does nothing), unless that state was itself inside the open correction.
  r.corr = !!s.corr && (!questionOpen(r) || !!r.corr);
  r.rules = ['L-27'];
  return r;
}

function fix(s, event) {
  const inRange = s.begin !== null && event.i >= 1 && event.i <= s.visit.length;
  if (!inRange) {
    s.rules = ['L-28'];
    return s;
  }
  const tags = ['L-28'];
  const darts = s.visit.map((d, k) => (k === event.i - 1 ? { n: event.n, m: event.m } : d));
  s.trail.push(snapshot(s));
  const r = replay(s, darts, tags);
  r.corr = true;   // the correction stays open until its OK
  r.rules = tags;
  return r;
}

// Against: the seat after the thrower that is not done; the round grows when seat 0 is reached (L-20).
function walk(s, tags) {
  const seats = s.options.players;
  let passed = false;
  let seat = s.turn;
  for (let k = 1; k <= seats; k += 1) {
    seat = (s.turn + k) % seats;
    if (seat === 0) passed = true;
    if (!s.done[seat]) break;
  }
  s.turn = seat;
  tags.push('L-20');
  if (passed) s.round += 1;
  if (passed && s.done.some(Boolean)) finishAgainst(s, tags);
}

function passTurn(s, tags) {
  if (isAgainst(s)) walk(s, tags);
  else {
    s.turn = (s.turn + 1) % s.options.players;
    tags.push('L-17');
  }
  s.attemptResult = null;
  if (s.over) {
    s.visit = [];
    s.bust = false;
    s.begin = null;
    s.trail = [];
  } else {
    openVisit(s);
  }
  s.rules = tags;
  return s;
}

// Together: the new attempt starts at next on the rung of L-13 or L-14 (L-17).
function startNextAttempt(s, tags) {
  if (isAgainst(s)) return passTurn(s, tags);
  const found = s.attemptResult === 'check' ? rungAfterSuccess(s.options, s.rung) : rungAfterFailure(s.options, s.rung);
  tags.push(found.tag, 'L-17');
  s.rung = found.rung;
  s.remaining = found.rung;
  s.dartsUsed = 0;
  return passTurn(s, tags);
}

// The end of an attempt by next closes the visit: undo has nothing to go back to, fix still acts until the following next.
function closeVisit(s, tags) {
  if (s.attemptResult === null) return passTurn(s, tags);
  s.rules = tags;
  return s;
}

function next(s) {
  const tags = ['L-26'];
  s.filled = false;
  const count = s.visit.length;
  if (s.attemptResult !== null) {
    s.trail = [];
    return startNextAttempt(s, tags);
  }
  if (s.bust || count === 3) {
    tags.push('L-11/pass');
    return passTurn(s, tags);
  }
  if (count === 0) {
    tags.push('L-11/misses');
    for (let k = 0; k < 3 && !visitOver(s); k += 1) {
      s.trail.push(snapshot(s));
      judgeDart(s, MISS, tags);
    }
    return closeVisit(s, tags);
  } else {
    tags.push('L-11/fill');
    s.trail.push(snapshot(s));
    put(s, 'dartsUsed', get(s, 'dartsUsed') + 3 - count);
    judgeFailure(s, tags);
    if (s.attemptResult !== null) endAttempt(s, tags);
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
  } else if (event.type === 'fixopen') {
    if (!isValidDart(event.n, event.m) || !Number.isInteger(event.i)) throw new Error('bad fix');
  } else if (event.type !== 'next' && event.type !== 'undo' && event.type !== 'ok') {
    throw new Error('bad event type');
  }
  if (s.over) {
    s.rules = ['L-25'];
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
