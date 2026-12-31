// Boards, scorers, the time estimate and the views (bracket, up next, final places).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tournament, plain, create, beat, play, start, find } from './tournament-helper.mjs';

const MIN = 60000;
const next = (state) => plain(Tournament.nextMatches(state));
const people = (proposals) => proposals.flatMap((p) => p.players);
const places = (state) => plain(Tournament.standings(state));
// Start and finish one match with a chosen scorer
function scored(state, a, b, writer) {
  return beat(start(state, a, b, 0, writer), a, b);
}

test('each free board gets its own players', () => {
  const state = create(4, { boards: 2 });
  assert.deepEqual(next(state).map((p) => p.board), [1, 2]);
  assert.equal(new Set(people(next(state))).size, 4);
  assert.deepEqual(next(create(3, { boards: 2 })).map((p) => p.board), [1], 'a board stays empty without a match');
});

test('nobody who plays or keeps score is given another board', () => {
  const state = start(create(5, { boards: 3 }), 'p1', 'p2', 0, 'p3');
  const proposals = next(state);
  assert.deepEqual(proposals.map((p) => p.board), [2]);
  assert.deepEqual(proposals[0].players.slice().sort(), ['p4', 'p5']);
  assert.equal(proposals[0].writer, null);
});

test('who has just played waits while another match can be played', () => {
  assert.deepEqual(next(beat(create(4), 'p1', 'p2'))[0].players.slice().sort(), ['p3', 'p4']);
  assert.equal(next(beat(create(3), 'p1', 'p2')).length, 1, 'without another match the board is used');
  const twoBoards = start(start(create(6, { boards: 2 }), 'p1', 'p2'), 'p3', 'p4');
  assert.deepEqual(next(beat(twoBoards, 'p1', 'p2'))[0].players.slice().sort(), ['p5', 'p6']);
});

test('a long rest does not put somebody on who has just played', () => {
  // p1 and p2 have just played; p2 against p3 would include the longer rest of p3
  const state = play(create(5), [['p3', 'p4'], ['p5', 'p3'], ['p1', 'p5'], ['p1', 'p4'], ['p1', 'p2']]);
  assert.deepEqual(next(state)[0].players, ['p4', 'p5']);
});

test('the longest rest goes first', () => {
  const state = play(create(8), [['p1', 'p2'], ['p3', 'p4'], ['p5', 'p6'], ['p7', 'p8']]);
  const [a, b] = next(state)[0].players.slice().sort();
  assert.ok(['p1', 'p2'].includes(a) && ['p3', 'p4'].includes(b), a + ' - ' + b);
});

test('the scorer is whoever has kept score least, in start order', () => {
  const state = scored(create(5), 'p1', 'p2', 'p5');
  const [proposal] = next(state);
  assert.ok(!proposal.players.includes('p1') && !proposal.players.includes('p2'));
  assert.equal(proposal.writer, 'p1');
});

test('a scorer who has had a turn waits behind those who had none', () => {
  const [proposal] = next(scored(create(5), 'p4', 'p5', 'p1'));
  const free = ['p2', 'p3', 'p4', 'p5'].filter((id) => !proposal.players.includes(id));
  assert.ok(!proposal.players.includes('p1'), 'p1 is free and first in the start order');
  assert.equal(proposal.writer, free[0]);
});

test('with equally many turns the scorer who wrote longest ago is next', () => {
  let state = create(4);
  for (const [a, b, writer] of [['p1', 'p2', 'p3'], ['p3', 'p4', 'p2'], ['p1', 'p3', 'p4'], ['p2', 'p4', 'p1']]) {
    state = scored(state, a, b, writer);
  }
  const [proposal] = next(state);
  assert.deepEqual(proposal.players, ['p1', 'p4']);
  assert.equal(proposal.writer, 'p3');
});

test('two players play without a scorer', () => {
  const [proposal] = next(create(2));
  assert.equal(proposal.writer, null);
  assert.ok(Tournament.start(create(2), proposal, 0));
});

test('boards can change while a match runs', () => {
  const state = Tournament.start(create(4, { boards: 2 }), { matchId: find(create(4), 'p2', 'p3').id, board: 2 }, 0);
  const fewer = Tournament.setBoards(state, 1);
  assert.equal(fewer.matches.find((m) => m.status === 'running').board, 2);
  assert.deepEqual(next(fewer).map((p) => p.board), [1]);
  assert.deepEqual(next(Tournament.setBoards(state, 3)).map((p) => p.board), [1]);
  for (const boards of [0, 17, 1.5]) assert.throws(() => Tournament.setBoards(state, boards), /boards/);
});

test('up next names the match, the opponent and how many come first', () => {
  const state = create(4);
  assert.deepEqual(plain(Tournament.upNext(state, 'p1')), { matchId: find(state, 'p1', 'p4').id, opponent: 'p4', ahead: 0, board: 1 });
  assert.deepEqual(plain(Tournament.upNext(state, 'p3')), { matchId: find(state, 'p2', 'p3').id, opponent: 'p2', ahead: 1, board: null });
  const running = start(state, 'p1', 'p4');
  assert.equal(Tournament.upNext(running, 'p2').ahead, 0);
  const after = Tournament.upNext(running, 'p1');
  assert.deepEqual([after.ahead, after.board, ['p2', 'p3'].includes(after.opponent)], [1, null, true]);
  assert.equal(Tournament.upNext(state, 'p9'), null);
  assert.equal(Tournament.upNext(Tournament.leave(state, 'p1', 0), 'p1'), null);
  assert.equal(Tournament.upNext(play(create(2), [['p1', 'p2']]), 'p1'), null);
});

test('up next names the match it waits for while the opponent is not known', () => {
  const state = beat(create(8, { format: 'knockout' }), 'p1', 'p8');
  const waiting = { matchId: 'k2-1', opponent: null, ahead: null, board: null, waitingFor: { winnerOf: 'k1-2' } };
  assert.deepEqual(plain(Tournament.upNext(state, 'p1')), waiting);
  assert.equal(Tournament.upNext(state, 'p8'), null);
});

test('up next for third place waits for the loser of the other semi final', () => {
  const state = play(create(4, { format: 'knockout', thirdPlace: true }), [['p1', 'p4']]);
  assert.deepEqual(plain(Tournament.upNext(state, 'p4').waitingFor), { loserOf: 'k1-2' });
  const decided = beat(state, 'p2', 'p3');
  assert.deepEqual([Tournament.upNext(decided, 'p4').opponent, typeof Tournament.upNext(decided, 'p4').ahead], ['p3', 'number']);
});

test('before the first finished match the estimate uses the assumed leg time', () => {
  // first to 2 legs: 2.5 legs expected, 10 minutes per match, 6 matches, 3 per player
  for (const [boards, minutes] of [[1, 60], [2, 30], [6, 30]]) {
    assert.equal(Tournament.estimate(create(4, { boards }), 0), minutes * MIN, boards + ' boards');
  }
  assert.equal(Tournament.estimate(create(2, { minutesPerLeg: 2 }), 0), 5 * MIN);
  assert.throws(() => Tournament.estimate(create(2), NaN), /time/);
});

test('finished matches set the duration, walkovers do not', () => {
  const one = beat(create(4), 'p1', 'p2', 0, 0, 6);
  assert.equal(Tournament.estimate(one, 0), 30 * MIN);
  const two = beat(one, 'p1', 'p3', 0, 0, 6);
  const gone = Tournament.leave(start(two, 'p1', 'p4', 0), 'p1', 60 * MIN);
  assert.equal(Tournament.estimate(gone, 60 * MIN), 18 * MIN);
  const early = Tournament.leave(start(one, 'p1', 'p3', 0), 'p1', 60 * MIN);
  assert.equal(Tournament.estimate(early, 60 * MIN), 18 * MIN, 'a void match that was cut off does not count');
});

test('a running match counts with what is left of it, never less than nothing', () => {
  const state = start(create(4), 'p1', 'p4', 10 * MIN);
  for (const [now, minutes] of [[14 * MIN, 56], [35 * MIN, 50], [0, 60]]) {
    assert.equal(Tournament.estimate(state, now), minutes * MIN, 'at ' + now / MIN);
  }
});

test('the estimate covers the bracket, round after round', () => {
  const cases = [[4, { format: 'knockout', boards: 16 }, 20], [8, { format: 'knockout', boards: 16 }, 30],
    [8, { format: 'knockout' }, 70], [8, { format: 'knockout', thirdPlace: true }, 80],
    [4, { format: 'league-knockout', cut: 4, boards: 16 }, 50], [4, { format: 'league-knockout', cut: 2, boards: 16 }, 40]];
  for (const [count, options, minutes] of cases) {
    assert.equal(Tournament.estimate(create(count, options), 0), minutes * MIN, JSON.stringify(options));
  }
  const walkover = Tournament.leave(create(4, { format: 'knockout' }), 'p1', 0);
  assert.equal(Tournament.estimate(walkover, 0), 20 * MIN);
  const waiting = Tournament.leave(beat(create(4, { format: 'knockout' }), 'p1', 'p4', 0, 0, 10), 'p1', 0);
  assert.equal(Tournament.estimate(waiting, 0), 10 * MIN);
  assert.equal(Tournament.estimate(play(create(2), [['p1', 'p2']]), 0), 0);
});

test('the bracket shows seeds and open places as data before the league is done', () => {
  const { rounds, third } = plain(Tournament.bracket(create(5, { format: 'league-knockout', cut: 4, thirdPlace: true })));
  assert.deepEqual(rounds[0].map((m) => m.sides), [[{ seed: 1 }, { seed: 4 }], [{ seed: 2 }, { seed: 3 }]]);
  assert.deepEqual(rounds[1][0].sides, [{ winnerOf: 'k1-1' }, { winnerOf: 'k1-2' }]);
  assert.deepEqual(third.sides, [{ loserOf: 'k1-1' }, { loserOf: 'k1-2' }]);
  assert.deepEqual(plain(Tournament.bracket(create(3))), { rounds: [], third: null });
});

test('the bracket shows players, byes and winners', () => {
  const state = beat(create(3, { format: 'knockout' }), 'p2', 'p3', 1);
  const { rounds } = plain(Tournament.bracket(state));
  assert.deepEqual(rounds[0][0].sides, [{ player: 'p1' }, { bye: true }]);
  assert.deepEqual([rounds[0][1].winner, rounds[0][1].legs], ['p2', [2, 1]]);
  assert.deepEqual(rounds[1][0].sides, [{ player: 'p1' }, { player: 'p2' }]);
});

test('final places appear as soon as they are settled', () => {
  let state = create(4, { format: 'knockout', thirdPlace: true });
  state = play(state, [['p1', 'p4'], ['p2', 'p3']]);
  assert.deepEqual(places(state), []);
  state = beat(state, 'p2', 'p1');
  assert.deepEqual(places(state), [{ place: 1, players: ['p2'] }, { place: 2, players: ['p1'] }]);
  state = beat(state, 'p3', 'p4');
  assert.deepEqual(places(state)[2], { place: 3, players: ['p3'] });
  const shared = play(create(4, { format: 'knockout' }), [['p1', 'p4'], ['p2', 'p3']]);
  assert.deepEqual(places(shared), [{ place: 3, players: ['p4', 'p3'] }]);
});

test('league places wait for the last match and for deciding legs', () => {
  assert.deepEqual(places(beat(create(3), 'p1', 'p2')), []);
  const level = play(create(3), [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1']]);
  assert.deepEqual(places(level), []);
  const decided = play(level, [['p1', 'p2'], ['p1', 'p3'], ['p2', 'p3']]);
  assert.deepEqual(places(decided).map((p) => p.players), [['p1'], ['p2'], ['p3']]);
  const knockout = play(create(2, { format: 'league-knockout', cut: 2 }), [['p1', 'p2']]);
  assert.deepEqual(places(knockout), [], 'after a league the bracket decides the places');
  const alone = Tournament.leave(create(2, { format: 'league-knockout', cut: 2 }), 'p1', 0);
  assert.deepEqual(places(alone), [{ place: 1, players: ['p2'] }]);
});

// The largest number of matches among open pairs without a player in common, tried out
function largest(pairs) {
  if (!pairs.length) return 0;
  const [[a, b], ...rest] = pairs;
  const apart = rest.filter((pair) => !pair.includes(a) && !pair.includes(b));
  return Math.max(1 + largest(apart), largest(rest));
}
const openPairs = (state) => plain(state.matches).filter((m) => m.status === 'open').map((m) => m.players);

test('as many boards as possible are filled, also when the most urgent match alone would block two', () => {
  const state = play(create(6, { boards: 3 }), [['p1', 'p6'], ['p2', 'p5'], ['p3', 'p4']]);
  assert.equal(next(state).length, 3);
});

test('with equally many matches the most urgent ones are proposed', () => {
  // p1 and p2 have just played; both boards can be filled with or without them resting
  const state = play(create(6, { boards: 2 }), [['p3', 'p4'], ['p5', 'p6'], ['p1', 'p2']]);
  const proposals = next(state);
  assert.equal(proposals.length, 2);
  assert.ok(proposals.flatMap((p) => p.players).filter((id) => ['p1', 'p2'].includes(id)).length === 0);
});

test('the number of filled boards is the largest one there is, also around odd cycles', () => {
  let seed = 1;
  const chance = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 };
  for (let run = 0; run < 120; run++) {
    const count = 6 + run % 7;
    let state = create(count, { boards: 16, legsToWin: 1 });
    const keep = 0.1 + chance() * 0.4;
    for (const { players: [a, b] } of plain(state.matches)) {
      if (chance() > keep) state = beat(state, a, b);
    }
    assert.equal(next(state).length, largest(openPairs(state)), 'run ' + run);
  }
});

test('a selection that only shows after going round an odd cycle is found', () => {
  const state = play(create(9, { boards: 16, legsToWin: 1 }), [['p2', 'p9'], ['p8', 'p3'], ['p7', 'p4'],
    ['p1', 'p9'], ['p6', 'p3'], ['p5', 'p4'], ['p8', 'p1'], ['p7', 'p1'], ['p8', 'p6'], ['p3', 'p2'], ['p1', 'p6'],
    ['p7', 'p5'], ['p9', 'p3'], ['p1', 'p5'], ['p6', 'p4'], ['p3', 'p7'], ['p2', 'p8'], ['p5', 'p3'], ['p2', 'p6'],
    ['p8', 'p9'], ['p3', 'p1'], ['p2', 'p4'], ['p1', 'p2'], ['p5', 'p8']]);
  assert.equal(next(state).length, largest(openPairs(state)));
});

test('rest counts from whoever of the two has waited longer', () => {
  // p2 and p5 (one of them rested very long) go before p4 and p6 (both rested half as long)
  const state = play(create(6), [['p4', 'p2'], ['p6', 'p2'], ['p1', 'p4'], ['p5', 'p6'], ['p1', 'p5'], ['p1', 'p3']]);
  assert.deepEqual(next(state)[0].players.slice().sort(), ['p2', 'p5']);
});

test('a deciding leg takes the share of one leg', () => {
  // first to 5: 7 legs expected per match; three deciding legs after league matches of 40 minutes each
  let state = create(3, { legsToWin: 5 });
  for (const [a, b] of [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1']]) state = beat(state, a, b, 0, 0, 40);
  assert.equal(Tournament.estimate(state, 0), Math.round(3 * 40 * MIN / 7));
  const one = beat(state, 'p1', 'p2', 0, 0, 2);
  assert.equal(Tournament.estimate(one, 0), Math.round(2 * 40 * MIN / 7), 'a played leg is not a match duration');
  const running = start(state, 'p1', 'p2', 0);
  assert.equal(Tournament.estimate(running, 3 * MIN), Math.round(3 * 40 * MIN / 7 - 3 * MIN));
  assert.equal(Tournament.estimate(play(create(3), [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1']]), 0), 12 * MIN);
});

test('matches that nobody will ever throw take no time', () => {
  const gone = (count, ids, options) => ids.reduce((s, id) => Tournament.leave(s, id, 0),
    create(count, { format: 'knockout', ...options }));
  // 5 players without p2 and p3: one match of round 1, one semi final, the final
  assert.equal(Tournament.estimate(gone(5, ['p2', 'p3']), 0), 20 * MIN);
  // 8 players, both of one quarter final gone: its semi final has no loser, so third place is never thrown
  assert.equal(Tournament.estimate(gone(8, ['p1', 'p8'], { thirdPlace: true }), 0), 50 * MIN);
  // 3 players with a match for third place: it only ever has the loser of one semi final
  assert.equal(Tournament.estimate(create(3, { format: 'knockout', thirdPlace: true }), 0), 20 * MIN);
  // 4 players without p1: the other semi final is thrown, its winner is champion, its loser has nobody left
  assert.equal(Tournament.estimate(gone(4, ['p1'], { thirdPlace: true }), 0), 20 * MIN);
  assert.equal(Tournament.estimate(gone(4, ['p1', 'p2'], { thirdPlace: true }), 0), 10 * MIN);
});

test('an end before the start keeps the result and counts as the start', () => {
  const state = Tournament.finish(start(create(2), 'p1', 'p2', 5 * MIN), 'l1', [2, 0], MIN);
  assert.deepEqual(plain([state.matches[0].status, state.matches[0].legs, state.matches[0].endedAt]), ['done', [2, 0], 5 * MIN]);
  assert.deepEqual(plain(Tournament.restore(JSON.stringify(state))), plain(state));
  const left = Tournament.leave(start(create(2), 'p1', 'p2', 5 * MIN), 'p1', MIN);
  assert.equal(left.matches[0].endedAt, 5 * MIN);
});

test('times beyond the calendar are refused', () => {
  assert.throws(() => start(create(2), 'p1', 'p2', 8.64e15 + 2), /time/);
  assert.ok(start(create(2), 'p1', 'p2', 8.64e15));
});
