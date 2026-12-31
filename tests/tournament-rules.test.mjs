// Formats, league pairing, the table, deciding legs, the bracket and results. Expected tables are worked out by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tournament, plain, create, beat, play, start, find, order, column, matchesOf, pairs, NAMES } from './tournament-helper.mjs';

// Five players: p1 beats everybody, p5 loses everything, p2 > p3 > p4 > p2 is a level circle
const CIRCLE_BELOW_THE_TOP = [['p1', 'p2'], ['p1', 'p3'], ['p1', 'p4'], ['p1', 'p5'], ['p2', 'p3'], ['p3', 'p4'],
  ['p4', 'p2'], ['p2', 'p5'], ['p3', 'p5'], ['p4', 'p5']];
// Three players, all level on points, head-to-head and leg difference
const LEVEL_CIRCLE = [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1']];
// Five players who each beat the next two: everything level
const FIVE_LEVEL = [1, 2, 3, 4, 5].flatMap((i) => [1, 2].map((step) => ['p' + i, 'p' + ((i - 1 + step) % 5 + 1)]));

test('tournament options outside the limits are rejected with a message', () => {
  const good = { names: NAMES(4), format: 'league', legsToWin: 2 };
  const bad = [[{ names: NAMES(1) }, /2 to 32 players/], [{ names: NAMES(33) }, /2 to 32 players/],
    [{ format: 'double-knockout' }, /Unknown format/], [{ legsToWin: 0 }, /Legs to win/], [{ legsToWin: 12 }, /Legs to win/],
    [{ names: ['A', ''] }, /name/], [{ names: ['A', '   '] }, /name/], [{ names: ['A', 'x'.repeat(41)] }, /name/],
    [{ boards: 0 }, /boards/], [{ boards: 17 }, /boards/], [{ minutesPerLeg: 0 }, /Minutes/], [{ minutesPerLeg: '4' }, /Minutes/],
    [{ format: 'league-knockout', cut: 3 }, /cut/], [{ format: 'league-knockout', cut: 8 }, /cut/]];
  for (const [change, message] of bad) assert.throws(() => Tournament.create({ ...good, ...change }), message);
  for (const change of [{ names: NAMES(2) }, { names: NAMES(32) }, { legsToWin: 11 }, { names: ['A', 'x'.repeat(40)] },
    { boards: 16 }, { format: 'league-knockout', cut: 4 }]) {
    assert.ok(Tournament.create({ ...good, ...change }), JSON.stringify(change));
  }
});

test('a league pairs everybody with everybody exactly once', () => {
  for (const count of [2, 3, 4, 7, 32]) {
    const matches = matchesOf(create(count), 'league');
    assert.equal(matches.length, count * (count - 1) / 2);
    assert.equal(new Set(matches.map((m) => m.players.slice().sort().join())).size, matches.length);
    assert.ok(matches.every((m) => m.players[0] !== m.players[1]));
  }
});

test('a win is one point and the table follows the points', () => {
  const state = play(create(4), [['p4', 'p1'], ['p4', 'p2'], ['p4', 'p3'], ['p3', 'p1'], ['p3', 'p2'], ['p2', 'p1', 1]]);
  assert.deepEqual(order(state), ['p4', 'p3', 'p2', 'p1']);
  assert.deepEqual(column(state, 'points'), [3, 2, 1, 0]);
  assert.deepEqual(column(state, 'legDifference'), [6, 2, -3, -5]);
  assert.deepEqual(column(state, 'decidedBy'), ['points', 'points', 'points', 'points']);
  assert.throws(() => beat(create(2), 'p1', 'p2', 2), /Invalid result/, 'there is no draw');
});

test('head-to-head beats a better leg difference', () => {
  // p1 and p2 have two wins each (p2 won their match), p3 and p4 one each (p3 won their match)
  const state = play(create(4), [['p1', 'p3'], ['p1', 'p4'], ['p2', 'p1', 1], ['p2', 'p3', 1], ['p4', 'p2', 1], ['p3', 'p4', 1]]);
  assert.deepEqual(order(state), ['p2', 'p1', 'p3', 'p4']);
  assert.deepEqual(column(state, 'legDifference'), [1, 3, -2, -2]);
  assert.deepEqual(column(state, 'decidedBy'), Array(4).fill('head-to-head'));
});

test('head-to-head only counts when all level players have met', () => {
  const state = play(create(4), [['p1', 'p3'], ['p2', 'p4', 1]]);
  assert.deepEqual(order(state), ['p1', 'p2', 'p4', 'p3']);
  assert.deepEqual(column(state, 'decidedBy'), Array(4).fill('leg-difference'));
});

test('head-to-head is skipped while one pair of the level players has not met', () => {
  // p1, p2 and p3 have one win each, only p1 and p2 have met: p3 leads on legs, then p1 and p2 go back to their match
  const state = play(create(6), [['p1', 'p2', 1], ['p3', 'p4'], ['p2', 'p5']]);
  assert.deepEqual(order(state).slice(0, 3), ['p3', 'p1', 'p2']);
  assert.deepEqual(column(state, 'decidedBy').slice(0, 3), ['leg-difference', 'head-to-head', 'head-to-head']);
});

test('leg difference settles a circle of three', () => {
  const state = play(create(3), [['p1', 'p2', 0], ['p2', 'p3', 1], ['p3', 'p1', 1]]);
  assert.deepEqual(order(state), ['p1', 'p3', 'p2']);
  assert.deepEqual(column(state, 'legDifference'), [1, 0, -1]);
  assert.deepEqual(column(state, 'decidedBy'), Array(3).fill('leg-difference'));
});

test('a group that is split only partly starts again at head-to-head', () => {
  // Differences: p1 +1 (3:1, 2:3), p2 +1 (1:3, 3:0), p3 -2: p1 and p2 stay level and p1 won their match
  const state = play(create(3, { legsToWin: 3 }), [['p1', 'p2', 1], ['p2', 'p3', 0], ['p3', 'p1', 2]]);
  assert.deepEqual(order(state), ['p1', 'p2', 'p3']);
  assert.deepEqual(column(state, 'decidedBy'), ['head-to-head', 'head-to-head', 'leg-difference']);
});

test('deciding legs appear only after the last league match', () => {
  assert.equal(matchesOf(create(3), 'decider').length, 0, 'everybody is level before the first match');
  const state = play(create(3), LEVEL_CIRCLE.slice(0, 2));
  assert.equal(matchesOf(state, 'decider').length, 0);
  const deciders = matchesOf(beat(state, 'p3', 'p1'), 'decider');
  assert.equal(deciders.length, 3);
  assert.ok(deciders.every((m) => m.legsToWin === 1 && m.status === 'open'));
  assert.equal(new Set(deciders.map((m) => m.players.slice().sort().join())).size, 3);
});

test('a level place that does not count is shared', () => {
  const state = play(create(5), CIRCLE_BELOW_THE_TOP);
  assert.equal(matchesOf(state, 'decider').length, 0);
  assert.deepEqual(column(state, 'place'), [1, 2, 2, 2, 5]);
  assert.deepEqual(column(state, 'decidedBy'), ['points', 'shared', 'shared', 'shared', 'points']);
  assert.equal(Tournament.isOver(state), true);
});

test('the knockout cut makes a level place count only when it runs through the group', () => {
  for (const [cut, deciders] of [[2, 3], [4, 0]]) {
    const state = play(create(5, { format: 'league-knockout', cut }), CIRCLE_BELOW_THE_TOP);
    assert.equal(matchesOf(state, 'decider').length, deciders, 'cut ' + cut);
    assert.equal(matchesOf(state, 'knockout').length, deciders ? 0 : 3, 'cut ' + cut);
  }
});

test('deciding legs order the group without touching points or leg difference', () => {
  const level = play(create(3), LEVEL_CIRCLE);
  const state = play(level, [['p2', 'p1'], ['p2', 'p3'], ['p3', 'p1']]);
  assert.deepEqual(order(state), ['p2', 'p3', 'p1']);
  assert.deepEqual(column(state, 'decidedBy'), Array(3).fill('decider'));
  assert.deepEqual(column(state, 'points'), [1, 1, 1]);
  assert.deepEqual(column(state, 'legDifference'), [0, 0, 0]);
  assert.equal(matchesOf(state, 'decider').length, 3, 'no further round');
});

test('a still level group plays another round', () => {
  const state = play(play(create(3), LEVEL_CIRCLE), LEVEL_CIRCLE);
  const deciders = matchesOf(state, 'decider');
  assert.equal(deciders.length, 6);
  assert.equal(deciders.filter((m) => m.status === 'open').length, 3);
  assert.equal(Tournament.isOver(state), false);
  assert.deepEqual(order(play(state, [['p1', 'p2'], ['p1', 'p3'], ['p2', 'p3']])), ['p1', 'p2', 'p3']);
});

test('a pair left level by the deciding legs goes back to head-to-head, not to the deciding leg', () => {
  // p2 and p3 both get two deciding wins; p3 won that leg, p2 had won their league match
  const state = play(play(create(5), FIVE_LEVEL), [['p1', 'p2'], ['p1', 'p3'], ['p1', 'p4'], ['p1', 'p5'],
    ['p3', 'p2'], ['p2', 'p4'], ['p2', 'p5'], ['p3', 'p4'], ['p5', 'p3'], ['p4', 'p5']]);
  assert.deepEqual(order(state), ['p1', 'p2', 'p3', 'p4', 'p5']);
  assert.deepEqual(column(state, 'decidedBy'), ['decider', ...Array(4).fill('head-to-head')]);
  assert.equal(matchesOf(state, 'decider').length, 10);
});

test('three left level by the deciding legs play a round of their own', () => {
  // p1, p2 and p4 circle each other in the league and in the deciding legs, all three beat p3 and p5
  const state = play(play(create(5), FIVE_LEVEL), [['p1', 'p2'], ['p2', 'p4'], ['p4', 'p1'], ['p1', 'p3'], ['p1', 'p5'],
    ['p2', 'p3'], ['p2', 'p5'], ['p4', 'p3'], ['p4', 'p5'], ['p3', 'p5']]);
  const open = matchesOf(state, 'decider').filter((m) => m.status === 'open');
  assert.deepEqual(open.map((m) => m.players.slice().sort().join()).sort(), ['p1,p2', 'p1,p4', 'p2,p4']);
  assert.deepEqual(column(state, 'place'), [1, 1, 1, 4, 5]);
});

test('the bracket seeds first against last and gives byes to the best seeds', () => {
  const first = (count, options) => pairs(matchesOf(create(count, { format: 'knockout', ...options }), 'knockout')
    .filter((m) => m.round === 1));
  assert.deepEqual(first(8), [['p1', 'p8'], ['p4', 'p5'], ['p2', 'p7'], ['p3', 'p6']]);
  assert.deepEqual(first(6), [['p1', null], ['p4', 'p5'], ['p2', null], ['p3', 'p6']]);
  assert.deepEqual(first(2), [['p1', 'p2']]);
  for (let count = 3; count <= 32; count++) {
    const matches = first(count);
    const half = (id) => matches.findIndex((m) => m.includes(id)) < matches.length / 2;
    const byes = matches.filter((m) => m[1] === null).map((m) => Number(m[0].slice(1))).sort((a, b) => a - b);
    const size = 2 * matches.length;
    assert.ok(size >= count && size / 2 < count, 'next power of two for ' + count);
    assert.deepEqual(byes, Array.from({ length: size - count }, (_, i) => i + 1), 'byes for ' + count);
    assert.notEqual(half('p1'), half('p2'), 'seeds 1 and 2 meet only in the final, ' + count);
  }
});

test('a bye moves its player on without a result', () => {
  const state = create(3, { format: 'knockout' });
  const [bye, , final] = matchesOf(state, 'knockout');
  assert.deepEqual([bye.status, bye.walkover, bye.legs], ['done', true, null]);
  assert.deepEqual(final.players, ['p1', null]);
});

test('the match for third place exists only when asked for', () => {
  const semis = [['p1', 'p4'], ['p2', 'p3']];
  const without = play(create(4, { format: 'knockout' }), semis);
  assert.equal(matchesOf(without, 'knockout').length, 3);
  const wanted = play(create(4, { format: 'knockout', thirdPlace: true }), semis);
  assert.deepEqual(matchesOf(wanted, 'knockout').find((m) => m.third).players, ['p4', 'p3']);
  assert.equal(matchesOf(create(2, { format: 'knockout', thirdPlace: true }), 'knockout').length, 1);
});

test('after the league the table seeds the bracket', () => {
  const results = [['p4', 'p1'], ['p4', 'p2'], ['p4', 'p3'], ['p3', 'p1'], ['p3', 'p2'], ['p2', 'p1']];
  const before = play(create(4, { format: 'league-knockout', cut: 4 }), results.slice(0, 5));
  assert.equal(matchesOf(before, 'knockout').length, 0);
  const state = play(before, results.slice(5));
  assert.deepEqual(pairs(matchesOf(state, 'knockout')), [['p4', 'p1'], ['p3', 'p2'], [null, null]]);
});

test('starting needs a free board, free players and an existing match', () => {
  const state = start(create(4, { boards: 2 }), 'p1', 'p4', 0, 'p2');
  const other = find(state, 'p3', 'p4').id;
  const free = find(create(5, { boards: 2 }), 'p2', 'p3').id;
  const cases = [[{ matchId: 'l99', board: 2 }, /Unknown match/], [{ matchId: other, board: 2 }, /busy/],
    [{ matchId: find(state, 'p2', 'p3').id, board: 2 }, /busy/]];
  for (const [choice, message] of cases) assert.throws(() => Tournament.start(state, choice, 1), message);
  const five = start(create(5, { boards: 2 }), 'p1', 'p4', 0, 'p5');
  assert.throws(() => Tournament.start(five, { matchId: free, board: 1 }, 1), /occupied/);
  assert.throws(() => Tournament.start(five, { matchId: free, board: 3 }, 1), /no such board/);
  assert.throws(() => Tournament.start(five, { matchId: free, board: 2, writer: 'p2' }, 1), /writer/i);
  assert.throws(() => Tournament.start(five, { matchId: free, board: 2, writer: 'p5' }, 1), /writer/i);
  assert.throws(() => Tournament.start(five, { matchId: free, board: 2, writer: 'p9' }, 1), /writer/i);
  assert.throws(() => Tournament.start(five, { matchId: free, board: 2 }, -1), /time/);
  assert.ok(Tournament.start(five, { matchId: free, board: 2, writer: null }, 1));
});

test('only a running match takes a result and only a valid one', () => {
  const open = create(2, { legsToWin: 3 });
  assert.throws(() => Tournament.finish(open, 'l1', [3, 0], 1), /running/);
  const running = start(open, 'p1', 'p2');
  for (const legs of [[3, 3], [2, 1], [4, 0], [3, -1], [3, 1.5], [3], [3, 1, 0], '30', null]) {
    assert.throws(() => Tournament.finish(running, 'l1', legs, 1), /Invalid result/, JSON.stringify(legs));
  }
  assert.throws(() => Tournament.finish(running, 'l1', [3, 0], NaN), /time/);
  assert.deepEqual(plain(Tournament.finish(running, 'l1', [1, 3], 1).matches[0].legs), [1, 3]);
  const deciding = play(create(3), LEVEL_CIRCLE);
  const decider = deciding.matches.find((m) => m.stage === 'decider');
  const [a, b] = decider.players;
  assert.throws(() => Tournament.finish(start(deciding, a, b), decider.id, [2, 0], 1), /Invalid result/);
});

test('a league result can be corrected until a deciding leg has started', () => {
  const level = play(create(3), LEVEL_CIRCLE);
  const lost = level.matches.find((m) => m.stage === 'league' && m.players.includes('p1') && m.players.includes('p2'));
  const corrected = Tournament.correct(level, lost.id, lost.legs.slice().reverse());
  assert.equal(matchesOf(corrected, 'decider').length, 0, 'the circle is gone');
  assert.equal(order(corrected)[0], 'p2');
  const [a, b] = level.matches.find((m) => m.stage === 'decider').players;
  assert.throws(() => Tournament.correct(start(level, a, b), lost.id, [2, 1]), /Too late/);
  assert.throws(() => Tournament.correct(level, lost.id, [2, 2]), /Invalid result/);
  assert.throws(() => Tournament.correct(create(3), 'l1', [2, 0]), /played match/);
});

test('a league result can be corrected until the bracket has started', () => {
  const league = play(create(3, { format: 'league-knockout', cut: 2 }), [['p1', 'p2'], ['p1', 'p3'], ['p2', 'p3']]);
  assert.deepEqual(matchesOf(league, 'knockout')[0].players, ['p1', 'p2']);
  const match = league.matches.find((m) => m.players.includes('p2') && m.players.includes('p3'));
  const swapped = match.legs.slice().reverse();
  assert.deepEqual(matchesOf(Tournament.correct(league, match.id, swapped), 'knockout')[0].players, ['p1', 'p3']);
  assert.throws(() => Tournament.correct(start(league, 'p1', 'p2'), match.id, swapped), /Too late/);
});

test('a bracket result can be corrected until a match below it has started', () => {
  const semis = play(create(4, { format: 'knockout', thirdPlace: true }), [['p1', 'p4'], ['p2', 'p3']]);
  const corrected = Tournament.correct(semis, 'k1-1', [0, 2]);
  assert.deepEqual(matchesOf(corrected, 'knockout').map((m) => m.players).slice(2), [['p4', 'p2'], ['p1', 'p3']]);
  for (const below of [['p1', 'p2'], ['p4', 'p3']]) {
    assert.throws(() => Tournament.correct(start(semis, ...below), 'k1-1', [0, 2]), /Too late/, below.join());
  }
  const finalOnly = start(semis, 'p1', 'p2');
  assert.throws(() => Tournament.correct(finalOnly, 'k1-2', [0, 2]), /Too late/);
});

test('a deciding leg can be corrected until a later round has started', () => {
  const twice = play(play(create(3), LEVEL_CIRCLE), LEVEL_CIRCLE);
  const [first] = matchesOf(twice, 'decider');
  const swapped = first.legs.slice().reverse();
  const corrected = Tournament.correct(twice, first.id, swapped);
  assert.equal(matchesOf(corrected, 'decider').length, 3, 'the second round is not needed any more');
  const open = matchesOf(twice, 'decider').find((m) => m.status === 'open');
  assert.throws(() => Tournament.correct(start(twice, ...open.players), first.id, swapped), /Too late/);
});

test('a deciding leg of one group is not held back by a later round of another group', () => {
  // p1, p2 and p3 circle each other for place 1, p4, p5 and p6 across the cut of 4
  const beats = [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1'], ['p4', 'p5'], ['p5', 'p6'], ['p6', 'p4'],
    ...['p1', 'p2', 'p3'].flatMap((a) => ['p4', 'p5', 'p6'].map((b) => [a, b]))];
  let state = play(create(6, { format: 'league-knockout', cut: 4 }), beats);
  state = play(state, [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1'], ['p4', 'p5'], ['p5', 'p6'], ['p6', 'p4']]);
  const [next] = state.matches.filter((m) => m.stage === 'decider' && m.status === 'open' && m.players.includes('p4'));
  state = start(state, ...next.players);
  const first = state.matches.find((m) => m.stage === 'decider' && m.status === 'done' && m.players.includes('p1'));
  assert.ok(Tournament.correct(state, first.id, first.legs.slice().reverse()));
});

test('a tournament that has used up its numbers records nothing more', () => {
  const state = plain(create(2));
  state.seq = 1e9;
  assert.throws(() => start(state, 'p1', 'p2'), /cannot record anything more/);
});

test('names with control or direction characters are refused', () => {
  const refused = ['A\nB', 'A\tB', 'A\u0000', 'A\u007f', 'A\u0085', 'A\u2028B', 'A\u2029B', 'A\u202eB', 'A\u200fB', 'A\u2066B'];
  for (const name of refused) {
    assert.throws(() => Tournament.create({ names: ['X', name], format: 'league', legsToWin: 1 }), /name/, JSON.stringify(name));
    assert.throws(() => Tournament.join(create(2), name), /name/, JSON.stringify(name));
  }
  for (const name of ['Jörg Müller-Lüdenscheidt', 'Zoë', 'René', "O'Neill", 'Anne-Marie', 'Łukasz']) {
    assert.ok(Tournament.join(create(2), name), name);
  }
});
