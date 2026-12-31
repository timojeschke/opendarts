// Reading a stored or received state: untrusted input gives the state back or null, never an error.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tournament, plain, create, beat, play, start, find } from './tournament-helper.mjs';

const json = (state) => JSON.stringify(state);
// A league with one played and one running match, a bracket with a running match, and open deciding legs
const league = () => start(beat(create(5, { boards: 2 }), 'p1', 'p2', 1, 1000, 5), 'p3', 'p4', 2000, 'p5');
const knockout = () => start(play(create(5, { format: 'knockout', thirdPlace: true }), [['p4', 'p5']]), 'p1', 'p4', 0, 'p5');
const level = () => play(create(3), [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1']]);
const combined = () => play(create(3, { format: 'league-knockout', cut: 2 }), [['p1', 'p2'], ['p1', 'p3'], ['p2', 'p3']]);

test('every kind of state comes back unchanged', () => {
  for (const build of [duel, played, league, knockout, level, combined]) {
    const state = build();
    assert.deepEqual(plain(Tournament.restore(json(state))), plain(state), build.name);
  }
});

test('anything that is not a JSON text of a state gives null', () => {
  const huge = json(league()) + ' '.repeat(2000000);
  for (const input of [undefined, null, 5, {}, '', '{', 'null', '[]', '"x"', '{"v":1}', huge]) {
    assert.equal(Tournament.restore(input), null, String(input).slice(0, 20));
  }
});

const running = (s) => s.matches.filter((m) => m.status === 'running');
const done = (s) => s.matches.find((m) => m.status === 'done');
const open = (s) => s.matches.find((m) => m.status === 'open');
// A final that is running: nothing else checks who plays in it
const duel = () => start(create(2, { format: 'knockout' }), 'p1', 'p2');
// The same final, played
const played = () => beat(create(2, { format: 'knockout' }), 'p1', 'p2');
const BROKEN = {
  played: [(s) => { s.matches[0].players = ['p1', 'p1'] }],
  duel: [(s) => { s.matches[0].players = ['p9', 'p2'] }],
  league: [(s) => { s.v = 2 }, (s) => { s.format = 'cup' }, (s) => { s.legsToWin = 0 }, (s) => { s.boards = 17 },
    (s) => { s.cut = 2 }, (s) => { s.thirdPlace = true }, (s) => { s.minutesPerLeg = 0 }, (s) => { s.seq = -1 },
    (s) => { s.extra = 1 }, (s) => { delete s.seq }, (s) => { s.players = {} }, (s) => { s.players[1].id = 'p9' },
    (s) => { s.players[0].name = '' }, (s) => { s.players[0].name = 'x'.repeat(41) }, (s) => { s.players[0].left = 'yes' },
    (s) => { s.players[0].extra = 1 }, (s) => { s.matches = null }, (s) => { s.matches.push(null) },
    (s) => { open(s).stage = 'cup' }, (s) => { open(s).extra = 1 }, (s) => { open(s).players[0] = 'p9' },
    (s) => { open(s).players = [open(s).players[0], open(s).players[0]] }, (s) => { open(s).players[0] = null },
    (s) => { open(s).writer = 'p9' }, (s) => { open(s).writer = open(s).players[0] }, (s) => { open(s).board = 1 },
    (s) => { open(s).legs = [2, 0] }, (s) => { open(s).legsToWin = 3 }, (s) => { open(s).id = 'x' },
    (s) => { open(s).walkover = 'no' }, (s) => { done(s).legs = [2, 2] }, (s) => { done(s).legs = null },
    (s) => { done(s).startedAt = -5 }, (s) => { done(s).startSeq = s.seq + 1 }, (s) => { running(s)[0].board = 17 },
    (s) => { running(s)[0].board = null }, (s) => { running(s)[0].writer = null; running(s)[0].startSeq = null },
    (s) => { open(s).void = true }, (s) => { done(s).void = true }, (s) => { open(s).walkover = true },
    (s) => { done(s).startSeq = null }, (s) => { s.players[2].left = 'league' }, (s) => { s.players[4].left = 'league' },
    (s) => { s.players[0].left = 'knockout' },
    (s) => { s.matches.push({ ...done(s), id: 'l99' }) }, (s) => { open(s).id = done(s).id },
    (s) => { Object.assign(open(s), { status: 'running', board: running(s)[0].board, startSeq: 1, startedAt: 0 }) },
    (s) => { const busy = s.matches.find((m) => m.status === 'open' && m.players.includes('p5'));
      Object.assign(busy, { status: 'running', board: 2, startSeq: 1, startedAt: 0 }) }],
  knockout: [(s) => { s.matches.pop() }, (s) => { s.matches = [] }, (s) => { done(s).slot = 9 },
    (s) => { s.matches.find((m) => m.id === 'k2-1').players = ['p2', 'p3'] },
    (s) => { s.matches.find((m) => m.id === 'k2-1').players = ['p1', 'p5'] },
    (s) => { s.matches.find((m) => m.id === 'k2-2').players = ['p3', null] },
    (s) => { s.players[0].left = 'league' }, (s) => { s.format = 'league'; s.thirdPlace = false },
    (s) => { s.matches.push({ ...create(2).matches[0], status: 'open' }) }],
  level: [(s) => { s.matches.pop() }, (s) => { s.matches.splice(0, 1) }, (s) => { s.matches.slice(-1)[0].tied = ['p1', 'p1'] }, (s) => { s.matches.slice(-1)[0].tied = 'p1' },
    (s) => { s.matches.slice(-1)[0].round = 'one' },
    (s) => { s.matches.slice(-1)[0].id = 'x' }],
  combined: [(s) => { s.matches.pop() }, (s) => { s.matches.slice(-1)[0].players.reverse() }, (s) => { s.cut = 3 }, (s) => { s.cut = 8 }],
};
const BASES = { duel, played, league, knockout, level, combined };

test('a state with a broken value, form or reference gives null', () => {
  for (const [base, changes] of Object.entries(BROKEN)) {
    for (const change of changes) {
      const state = plain(BASES[base]());
      change(state);
      assert.equal(Tournament.restore(json(state)), null, base + ': ' + change);
    }
  }
});

test('keys that reach for the prototype are refused', () => {
  const text = json(league());
  for (const at of ['{"v":1,', '{"id":"p1",', '{"id":"' + find(league(), 'p1', 'p5').id + '",']) {
    assert.ok(text.includes(at), at);
    assert.equal(Tournament.restore(text.replace(at, at + '"__proto__":{"admin":true},')), null, at);
  }
  assert.equal(Tournament.restore(text.replace('"stage":"league"', '"stage":"__proto__"')), null);
  assert.equal({}.admin, undefined);
});

// States the kernel cannot produce, each as a change to one it did produce
const drawn = () => beat(create(4), 'p1', 'p2', 0, 1000, 2000);
const twice = () => beat(drawn(), 'p1', 'p3', 0, 1000, 2000);
const four = () => create(4, { format: 'knockout' });
const before = () => create(4, { format: 'league-knockout', cut: 2 });
const through = () => play(before(), [['p1', 'p2'], ['p1', 'p3'], ['p1', 'p4'], ['p2', 'p3'], ['p2', 'p4'], ['p3', 'p4']]);
const begun = () => start(through(), 'p1', 'p2');
const third = () => start(play(create(4, { format: 'knockout', thirdPlace: true }), [['p1', 'p4'], ['p2', 'p3']]), 'p4', 'p3');
const gone = () => Tournament.leave(create(4), 'p1', 0);
const byes = () => create(3, { format: 'knockout', thirdPlace: true });
const reopen = (m) => Object.assign(m, { status: 'open', legs: null, board: null, startSeq: null, endSeq: null,
  startedAt: null, endedAt: null });
const thrown = (m, startSeq) => Object.assign(m, { status: 'done', legs: [2, 0], board: 1, startSeq, endSeq: startSeq + 1,
  startedAt: 0, endedAt: 0 });
const deciding = (s) => s.matches.filter((m) => m.stage === 'decider');
const IMPOSSIBLE = [
  ['a leaver with open league matches', drawn, (s) => { s.players[0].left = 'league' }],
  ['left in the knockout before it began', before, (s) => { s.players[0].left = 'knockout' }],
  ['everybody gone', gone, (s) => { s.players.forEach((p) => { p.left = 'league' }); s.matches.forEach((m) => {
    Object.assign(m, { status: 'done', void: true }) }) }],
  ['a player twice in round 1', four, (s) => { s.matches[1].players = ['p1', 'p3'] }],
  ['players missing from the bracket', four, (s) => { Object.assign(s.matches[1], { players: [null, null], status: 'done',
    walkover: true }) }],
  ['a bracket for two with four players', four, (s) => { s.matches = [s.matches[0]] }],
  ['swapped seeding', four, (s) => { s.matches[0].players = ['p1', 'p2']; s.matches[1].players = ['p3', 'p4'] }],
  ['a begun bracket with the wrong players', begun, (s) => { s.matches.find((m) => m.id === 'k1-1').players = ['p3', 'p4'] }],
  ['a begun bracket while the league is open', begun, (s) => { reopen(s.matches[0]) }],
  ['a begun bracket while a tie is not decided', () => play(create(3, { format: 'league-knockout', cut: 2 }),
    [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1']]), (s) => {
    s.matches = s.matches.filter((m) => m.stage === 'league');
    s.matches.push({ ...create(2, { format: 'knockout' }).matches[0], legsToWin: 2, status: 'running', board: 1,
      startedAt: 0, startSeq: ++s.seq });
  }],
  ['a walkover although nobody left', drawn, (s) => { Object.assign(s.matches[1], { status: 'done', walkover: true,
    legs: [2, 0] }) }],
  ['a walkover without legs in the league', gone, (s) => {
    Object.assign(s.matches.find((m) => m.void), { void: false, walkover: true }) }],
  ['a played match without times', drawn, (s) => { Object.assign(done(s), { startedAt: null, endedAt: null,
    endSeq: null, board: null }) }],
  ['a played match without a board', drawn, (s) => { done(s).board = null }],
  ['a played match without a start time', drawn, (s) => { done(s).startedAt = null }],
  ['a played match without an end time', drawn, (s) => { done(s).endedAt = null }],
  ['a played match without an end number', drawn, (s) => { done(s).endSeq = null }],
  ['a played match that never started', drawn, (s) => { reopen(done(s)); Object.assign(s.matches.find(
    (m) => m.startSeq === null), { status: 'done', legs: [2, 0] }) }],
  ['an end before the start', drawn, (s) => { done(s).endedAt = 500 }],
  ['an end number before the start number', drawn, (s) => { const m = done(s); [m.startSeq, m.endSeq] = [m.endSeq, m.startSeq] }],
  ['the same numbers in two matches', twice, (s) => { s.matches.filter((m) => m.status === 'done')
    .forEach((m) => Object.assign(m, { startSeq: 1, endSeq: 2 })) }],
  ['a running match with an end time', league, (s) => { running(s)[0].endedAt = 3000 }],
  ['a running match with an end number', league, (s) => { s.seq += 1; running(s)[0].endSeq = s.seq }],
  ['a started match with an empty seat', byes, (s) => { s.seq = 2; thrown(s.matches[0], 1);
    s.matches[0].walkover = false }],
  ['an unknown status', drawn, (s) => { open(s).status = 'paused' }],
  ['a writer on an open match', drawn, (s) => { const m = open(s);
    m.writer = s.players.find((p) => !m.players.includes(p.id)).id }],
  ['times on an open match', drawn, (s) => { Object.assign(open(s), { startedAt: 5, endedAt: 1 }) }],
  ['times beyond the calendar', twice, (s) => { s.matches.filter((m) => m.status === 'done')
    .forEach((m) => Object.assign(m, { startedAt: 0, endedAt: 1.7e308 })) }],
  ['a sequence number at the end of the numbers', drawn, (s) => { s.seq = Number.MAX_SAFE_INTEGER }],
  ['a league match numbered out of turn', drawn, (s) => { s.matches[0].id = 'l8' }],
  ['a deciding round numbered later than anything', level, (s) => { deciding(s).forEach((m, i) => {
    Object.assign(m, { round: s.seq + 7, id: 'd' + (s.seq + 7) + '-' + (i + 1) }) }) }],
  ['a deciding leg whose name has another round', level, (s) => { deciding(s)[0].id = 'd1-1' }],
  ['a deciding leg in the wrong place of its round', level, (s) => { deciding(s)[0].players.reverse() }],
  ['a deciding leg played before its round was made', () => {
    const state = level();
    const [a, b] = deciding(state)[0].players;
    return beat(state, a, b);
  }, (s) => { const [first, leg] = [s.matches[0], deciding(s)[0]];
    [first.startSeq, first.endSeq, leg.startSeq, leg.endSeq] = [leg.startSeq, leg.endSeq, first.startSeq, first.endSeq] }],
  ['a level player who does not exist', () => {
    const state = level();
    const [a, b] = deciding(state)[0].players;
    return beat(state, a, b);
  }, (s) => { deciding(s)[0].tied.push(null) }],
  ['a walkover without legs between two league players who left', () => ['p1', 'p2']
    .reduce((s, id) => Tournament.leave(s, id, 0), create(4)), (s) => {
    Object.assign(s.matches.find((m) => m.players.join() === 'p1,p2'), { void: false, walkover: true }) }],
  ['a loser coming out of a bye that was thrown on', () => beat(byes(), 'p2', 'p3'), (s) => { s.seq += 1;
    Object.assign(s.matches.find((m) => m.third), { players: ['p1', 'p3'], status: 'running', walkover: false,
      board: 1, startedAt: 0, startSeq: s.seq }) }],
  ['one player in the place of another in round 1', () => Tournament.join(byes(), 'Late'), (s) => {
    s.matches[0].players = ['p1', 'p2'] }],
  ['a player left out of the bracket', byes, (s) => { s.players.push({ id: 'p4', name: 'Late', left: null }) }],
  ['left in the knockout before the league is through', () => play(before(), [['p1', 'p2'], ['p1', 'p3'],
    ['p1', 'p4']]), (s) => { s.players[0].left = 'knockout' }],
  ['a played deciding leg while the league is open', drawn, (s) => { s.seq = 9; s.matches.push({ ...level().matches.at(-1),
    ...thrown({}, 8), legs: [1, 0], id: 'd7-1', round: 7, tied: ['p1', 'p2'], players: ['p1', 'p2'] }) }],
  ['a void match without anybody who left the league', drawn, (s) => { Object.assign(open(s), { status: 'done', void: true }) }],
  ['a loser coming out of a bye', byes, (s) => { s.seq = 1; Object.assign(s.matches.find((m) => m.third),
    { players: ['p1', 'p2'], status: 'running', board: 1, startedAt: 0, startSeq: 1 }) }],
  ['a third place flag that is text', third, (s) => { s.matches.find((m) => m.id === 'k1-1').third = 'false' }],
  ['a name with a line break', drawn, (s) => { s.players[0].name = 'A\nB' }],
  ['a name that turns the writing direction', drawn, (s) => { s.players[0].name = 'A\u202eB' }],
  ['a used up state with a deciding round still to make', level, (s) => { s.seq = 1e9;
    s.matches = s.matches.filter((m) => m.stage === 'league') }],
];

for (const [name, build, change] of IMPOSSIBLE) {
  test('restore refuses ' + name, () => {
    const state = plain(build());
    assert.ok(Tournament.restore(json(state)), 'the unchanged state is accepted');
    change(state);
    assert.equal(Tournament.restore(json(state)), null);
  });
}

test('the states behind those changes come back unchanged, also after players left', () => {
  const builds = [drawn, twice, four, before, through, begun, third, gone, byes,
    () => Tournament.leave(begun(), 'p2', 0), () => Tournament.leave(byes(), 'p1', 0)];
  for (const build of builds) {
    const state = build();
    assert.deepEqual(plain(Tournament.restore(json(state))), plain(state), build.toString());
  }
});
