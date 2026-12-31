// Players leaving early and coming late.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tournament, plain, create, beat, play, start, order, matchesOf, pairs } from './tournament-helper.mjs';

const own = (state, id) => matchesOf(state, 'league').filter((m) => m.players.includes(id));
const flags = (state, id) => own(state, id).map((m) => [m.void, m.walkover, m.status]);

test('leaving after at least half of the league matches keeps them and hands the rest to the opponents', () => {
  for (const [count, done] of [[4, 2], [5, 2]]) {
    const results = [['p1', 'p2'], ['p1', 'p3'], ['p1', 'p4']].slice(0, done);
    const state = Tournament.leave(play(create(count), results), 'p1', 5);
    assert.ok(own(state, 'p1').every((m) => !m.void && m.status === 'done'), count + ' players');
    const forfeited = own(state, 'p1').filter((m) => m.walkover);
    assert.equal(forfeited.length, count - 1 - done);
    assert.ok(forfeited.every((m) => m.legs[m.players.indexOf('p1')] === 0 && m.legs.includes(2)));
    const table = plain(Tournament.table(state));
    assert.equal(table.slice(-1)[0].id, 'p1');
    assert.equal(table.slice(-1)[0].decidedBy, 'left');
    assert.equal(table.find((r) => r.id === 'p2').points, 0, 'the lost match stays lost');
  }
});

test('leaving before half of the league matches voids all of them', () => {
  for (const count of [4, 5]) {
    const state = Tournament.leave(play(create(count), [['p1', 'p2']]), 'p1', 5);
    assert.ok(own(state, 'p1').every((m) => m.void && m.status === 'done' && !m.walkover), count + ' players');
    assert.equal(own(state, 'p1').length, count - 1, 'they stay in the state');
    const rows = plain(Tournament.table(state));
    assert.equal(rows.slice(-1)[0].id, 'p1');
    assert.ok(rows.every((r) => r.points === 0 && r.played === 0 && r.legsAgainst === 0));
  }
});

test('the running match of a leaving player ends without contest and frees board and writer', () => {
  const running = start(start(create(5, { boards: 2 }), 'p1', 'p2', 0, 'p5'), 'p3', 'p4', 0, null);
  const state = Tournament.leave(play(running, []), 'p1', 7);
  assert.equal(matchesOf(state, 'league').filter((m) => m.status === 'running').length, 1);
  assert.deepEqual(flags(state, 'p1')[0], [true, false, 'done']);
  assert.ok(plain(Tournament.nextMatches(state)).some((p) => p.board === 1));
  const half = start(play(create(4), [['p1', 'p2'], ['p1', 'p3']]), 'p1', 'p4', 0, 'p2');
  const ended = own(Tournament.leave(half, 'p1', 7), 'p1').find((m) => m.players.includes('p4'));
  assert.deepEqual([ended.status, ended.walkover, ended.legs[ended.players.indexOf('p4')]], ['done', true, 2]);
});

test('a running bracket match or deciding leg of a leaving player goes to the opponent', () => {
  const bracket = start(create(4, { format: 'knockout' }), 'p1', 'p4');
  const deciding = start(play(create(3), [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1']]), 'p1', 'p2');
  for (const [before, legs] of [[bracket, [0, 2]], [deciding, [0, 1]]]) {
    const { id } = before.matches.find((m) => m.status === 'running');
    const match = Tournament.leave(before, 'p1', 9).matches.find((m) => m.id === id);
    assert.deepEqual(plain([match.status, match.walkover, match.legs]), ['done', true, legs], id);
  }
});

test('a leaving writer gives up the pen and the match goes on', () => {
  const running = start(create(5), 'p1', 'p2', 0, 'p5');
  const match = Tournament.leave(running, 'p5', 3).matches.find((m) => m.status === 'running');
  assert.equal(match.writer, null);
});

test('leaving is refused for unknown players, twice, for the last one and after the end', () => {
  const state = Tournament.leave(create(3), 'p1', 0);
  assert.throws(() => Tournament.leave(state, 'p9', 0), /Unknown player/);
  assert.throws(() => Tournament.leave(state, 'p1', 0), /already left/);
  assert.throws(() => Tournament.leave(Tournament.leave(create(4), 'p1', 0), 'p1', 0), /already left/);
  assert.throws(() => Tournament.leave(state, 'p2', NaN), /time/);
  assert.throws(() => Tournament.leave(play(create(2), [['p1', 'p2']]), 'p2', 0), /over/);
  const alone = Tournament.leave(create(3, { format: 'knockout' }), 'p1', 0);
  assert.throws(() => Tournament.leave(Tournament.leave(alone, 'p2', 0), 'p3', 0), /over|last player/);
  assert.throws(() => Tournament.leave(Tournament.leave(create(2), 'p1', 0), 'p2', 0), /over|last player/);
});

test('in the knockout the opponent goes on, also when not known yet', () => {
  const state = Tournament.leave(create(4, { format: 'knockout' }), 'p1', 0);
  assert.deepEqual(pairs(matchesOf(state, 'knockout'))[2], ['p4', null]);
  const waiting = Tournament.leave(play(create(4, { format: 'knockout' }), [['p1', 'p4']]), 'p1', 0);
  assert.equal(matchesOf(waiting, 'knockout')[2].status, 'open');
  const decided = beat(waiting, 'p2', 'p3');
  const final = matchesOf(decided, 'knockout')[2];
  assert.deepEqual([final.status, final.walkover, final.legs], ['done', true, [0, 2]]);
  assert.deepEqual(plain(Tournament.standings(decided))[0], { place: 1, players: ['p2'] });
});

test('before the knockout has started the next player of the table moves up', () => {
  const results = [['p1', 'p2'], ['p1', 'p3'], ['p2', 'p3']];
  const league = play(create(3, { format: 'league-knockout', cut: 2 }), results);
  const state = Tournament.leave(league, 'p2', 0);
  assert.deepEqual(matchesOf(state, 'knockout')[0].players, ['p1', 'p3']);
  assert.deepEqual(order(state), ['p1', 'p3', 'p2']);
});

test('once the knockout has started the league table stays and only the bracket changes', () => {
  const results = [['p1', 'p2'], ['p1', 'p3'], ['p1', 'p4'], ['p2', 'p3'], ['p2', 'p4'], ['p3', 'p4']];
  const league = play(create(4, { format: 'league-knockout', cut: 4 }), results);
  const begun = start(league, 'p1', 'p4');
  const state = Tournament.leave(begun, 'p2', 0);
  assert.deepEqual(order(state), ['p1', 'p2', 'p3', 'p4']);
  assert.deepEqual(matchesOf(state, 'knockout').map((m) => m.players)[2], [null, 'p3']);
  assert.ok(matchesOf(state, 'league').every((m) => !m.void));
});

test('a late player gets a match against everybody still there, after the existing ones', () => {
  const before = play(Tournament.leave(create(4), 'p4', 0), [['p1', 'p2']]);
  const state = Tournament.join(before, 'Late');
  assert.deepEqual(plain(state.matches).slice(0, before.matches.length), plain(before.matches));
  assert.deepEqual(pairs(plain(state.matches).slice(before.matches.length)), [['p1', 'p5'], ['p2', 'p5'], ['p3', 'p5']]);
  assert.throws(() => Tournament.join(before, ''), /name/);
  assert.throws(() => Tournament.join(create(32), 'One too many'), /full/);
});

test('joining the league is over once a deciding leg or the knockout has started', () => {
  const level = play(create(3), [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1']]);
  const joined = Tournament.join(level, 'Late');
  assert.equal(matchesOf(joined, 'decider').length, 0, 'unstarted deciding legs are dropped');
  const [a, b] = level.matches.find((m) => m.stage === 'decider').players;
  assert.throws(() => Tournament.join(start(level, a, b), 'Late'), /deciding leg/);
  const league = play(create(2, { format: 'league-knockout', cut: 2 }), [['p1', 'p2']]);
  assert.equal(matchesOf(Tournament.join(league, 'Late'), 'knockout').length, 0);
  assert.throws(() => Tournament.join(start(league, 'p1', 'p2'), 'Late'), /knockout/);
});

test('a late player takes a free bye of a bracket, the lowest seeded one first', () => {
  const state = Tournament.join(create(6, { format: 'knockout' }), 'Late');
  assert.deepEqual(pairs(matchesOf(state, 'knockout')).slice(0, 4), [['p1', null], ['p4', 'p5'], ['p2', 'p7'], ['p3', 'p6']]);
  const bye = matchesOf(state, 'knockout')[2];
  assert.deepEqual([bye.status, bye.walkover], ['open', false]);
  assert.deepEqual(matchesOf(state, 'knockout').find((m) => m.id === 'k2-2').players, [null, null]);
});

test('joining a bracket is refused with the reason', () => {
  assert.throws(() => Tournament.join(create(4, { format: 'knockout' }), 'Late'), /no free bye/);
  const state = create(3, { format: 'knockout' });
  assert.ok(Tournament.join(play(state, [['p2', 'p3']]), 'Late'), 'the next match of the bye has not started');
  const begun = start(play(state, [['p2', 'p3']]), 'p1', 'p2');
  assert.throws(() => Tournament.join(begun, 'Late'), /already started/);
});

test('a started match further down also blocks the bye above it', () => {
  // p4 and p5 are gone, so p1 reaches the final without a throw and the final starts
  const five = Tournament.leave(Tournament.leave(create(5, { format: 'knockout' }), 'p4', 0), 'p5', 0);
  const final = start(play(five, [['p2', 'p3']]), 'p1', 'p2');
  assert.throws(() => Tournament.join(final, 'Late'), /already started/);
});

test('a deciding round that is no longer needed keeps its played leg and the state stays readable', () => {
  // Five players all level; without p5 the other four are ordered by their league matches
  const results = [1, 2, 3, 4, 5].flatMap((i) => [1, 2].map((step) => ['p' + i, 'p' + ((i - 1 + step) % 5 + 1)]));
  const state = Tournament.leave(play(play(create(5), results), [['p1', 'p2']]), 'p5', 0);
  assert.equal(matchesOf(state, 'decider').length, 1);
  assert.equal(Tournament.isOver(state), true);
  assert.deepEqual(plain(Tournament.restore(JSON.stringify(state))), plain(state));
});

test('a deciding round that was cut short does not count when the same players are level again', () => {
  // p1 and p2 are clear, p3, p4 and p5 circle each other across the cut; one of their deciding legs is played
  const results = [...[2, 3, 4, 5, 6, 7].map((i) => ['p1', 'p' + i]), ...[3, 4, 5, 6, 7].map((i) => ['p2', 'p' + i]),
    ['p3', 'p4'], ['p4', 'p5'], ['p5', 'p3'], ...['p3', 'p4', 'p5'].flatMap((id) => [[id, 'p6'], [id, 'p7']]), ['p6', 'p7']];
  const level = play(play(create(7, { format: 'league-knockout', cut: 4 }), results), [['p3', 'p4']]);
  const inside = Tournament.leave(level, 'p1', 0);
  assert.equal(matchesOf(inside, 'knockout').length, 3, 'all three are through, nothing to decide');
  const top = Tournament.leave(inside, 'p2', 0);
  assert.equal(matchesOf(top, 'decider').filter((m) => m.status === 'open').length, 3, 'a full new round');
  assert.equal(matchesOf(top, 'knockout').length, 0);
});

test('a title won by walkover stays when the winner leaves afterwards', () => {
  // p1 waits in the final and leaves, so p2 is champion at once; the third place match is still open
  let state = create(4, { format: 'knockout', thirdPlace: true });
  state = beat(beat(state, 'p1', 'p4'), 'p2', 'p3');
  state = Tournament.leave(Tournament.leave(state, 'p1', 0), 'p2', 0);
  assert.deepEqual(plain(Tournament.standings(state)).slice(0, 1), [{ place: 1, players: ['p2'] }]);
  const final = matchesOf(state, 'knockout').find((m) => m.id === 'k2-1');
  assert.deepEqual([final.walkover, final.legs], [true, [0, 2]]);
  assert.deepEqual(plain(Tournament.restore(JSON.stringify(state))), plain(state));
});

test('who leaves after a bye stays its winner and loses the final without a throw', () => {
  const state = play(Tournament.leave(create(3, { format: 'knockout' }), 'p1', 0), [['p2', 'p3']]);
  assert.deepEqual(plain(Tournament.standings(state)),
    [{ place: 1, players: ['p2'] }, { place: 2, players: ['p1'] }, { place: 3, players: ['p3'] }]);
  assert.equal(plain(Tournament.bracket(state)).rounds[0][0].winner, 'p1');
  assert.deepEqual(plain(Tournament.restore(JSON.stringify(state))), plain(state));
});

test('who leaves after a bye loses the semi final without a throw', () => {
  const state = play(Tournament.leave(create(5, { format: 'knockout' }), 'p1', 0), [['p4', 'p5']]);
  const [semi] = matchesOf(state, 'knockout').filter((m) => m.id === 'k2-1');
  assert.deepEqual([semi.players, semi.walkover, semi.legs], [['p1', 'p4'], true, [0, 2]]);
  const done = play(state, [['p2', 'p3'], ['p4', 'p2']]);
  assert.deepEqual(plain(Tournament.standings(done))[2], { place: 3, players: ['p1', 'p3'] });
  assert.deepEqual(plain(Tournament.restore(JSON.stringify(done))), plain(done));
});

test('who leaves a bracket drawn from a league after a bye is second', () => {
  const results = [['p1', 'p2'], ['p1', 'p3'], ['p1', 'p4'], ['p2', 'p3'], ['p2', 'p4'], ['p3', 'p4']];
  let state = play(create(4, { format: 'league-knockout', cut: 4 }), results);
  state = start(Tournament.leave(state, 'p4', 0), 'p2', 'p3');
  state = beat(Tournament.leave(state, 'p1', 0), 'p2', 'p3');
  assert.deepEqual(plain(Tournament.standings(state)).slice(0, 2), [{ place: 1, players: ['p2'] }, { place: 2, players: ['p1'] }]);
  assert.deepEqual(plain(Tournament.restore(JSON.stringify(state))), plain(state));
});

test('who leaves before the bracket is drawn is not in it', () => {
  const results = [['p1', 'p2'], ['p1', 'p3'], ['p1', 'p4'], ['p2', 'p3'], ['p2', 'p4'], ['p3', 'p4']];
  const state = Tournament.leave(play(create(4, { format: 'league-knockout', cut: 4 }), results), 'p1', 0);
  assert.deepEqual(pairs(matchesOf(state, 'knockout')), [['p2', null], ['p3', 'p4'], ['p2', null]]);
});

test('two who leave one after the other do not count towards each other\'s half', () => {
  // p2 has finished 1 of 4 matches; without the void match against p1 that is 1 of 3
  const state = Tournament.leave(Tournament.leave(play(create(5), [['p2', 'p3']]), 'p1', 0), 'p2', 0);
  assert.ok(own(state, 'p2').every((m) => m.void));
  // p2 has finished 2 matches against the three who are left after p1: at least half, so they stay
  const kept = Tournament.leave(Tournament.leave(play(create(5), [['p2', 'p3'], ['p2', 'p4']]), 'p1', 0), 'p2', 0);
  assert.deepEqual(own(kept, 'p2').filter((m) => !m.void).map((m) => m.status), ['done', 'done', 'done']);
});

test('open deciding legs of a leaving player disappear', () => {
  const level = play(create(3), [['p1', 'p2'], ['p2', 'p3'], ['p3', 'p1']]);
  const state = Tournament.leave(level, 'p1', 0);
  assert.equal(matchesOf(state, 'decider').length, 0, 'p2 had beaten p3');
  assert.equal(Tournament.isOver(state), true);
});

test('a finished tournament takes nobody any more', () => {
  const alone = Tournament.leave(Tournament.leave(create(3, { format: 'knockout' }), 'p2', 0), 'p3', 0);
  assert.equal(Tournament.isOver(alone), true);
  assert.throws(() => Tournament.join(alone, 'Late'), /Too late to join: the tournament is over/);
  assert.throws(() => Tournament.join(play(create(2), [['p1', 'p2']]), 'Late'), /over/);
});

test('a final between two who have left names no champion', () => {
  // p3 leaves after its semi final, then p1 as a finalist; the correction puts p3 into that final
  let state = play(create(4, { format: 'knockout' }), [['p1', 'p4'], ['p2', 'p3']]);
  state = Tournament.leave(Tournament.leave(state, 'p3', 0), 'p1', 0);
  state = Tournament.correct(state, 'k1-2', [0, 2]);
  assert.deepEqual(plain(Tournament.standings(state)).map((p) => p.place), [3]);
  assert.deepEqual(plain(Tournament.restore(JSON.stringify(state))), plain(state));
});
