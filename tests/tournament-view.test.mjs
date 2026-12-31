// What the tournament page shows (assets/tournament-view.js), computed from real kernel states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadWindow, plain } from './tournament-page-helper.mjs';

const window = loadWindow(['assets/tournament-view.js']);
const { Tournament, TournamentView: View } = window;
const NAMES = ['Alex', 'Robin', 'Sam', 'Kim', 'Toni', 'Nika', 'Jule', 'Mika'];

const create = (count, options = {}) => Tournament.create({ names: NAMES.slice(0, count), format: 'league', legsToWin: 1, ...options });
const nameOf = (state, id) => state.players.find((p) => p.id === id).name;

// Plays the next match of the schedule; the first of the two wins unless the winner is named
function playNext(state, winner) {
  const proposal = Tournament.nextMatches(state)[0];
  const running = Tournament.start(state, proposal, 0);
  const match = running.matches.find((m) => m.id === proposal.matchId);
  const side = winner && nameOf(state, match.players[1]) === winner ? 1 : 0;
  return Tournament.finish(running, match.id, side ? [0, 1] : [1, 0], 0);
}
function playAll(state) {
  let current = state;
  for (let i = 0; i < 100 && !Tournament.isOver(current); i++) current = playNext(current);
  return current;
}

test('the card names the next match, its number, the writer and what follows', () => {
  const state = create(4);
  const card = plain(View.card(state));
  const proposal = Tournament.nextMatches(state)[0];
  const match = state.matches.find((m) => m.id === proposal.matchId);
  assert.equal(card.title, 'Nächstes Spiel · Spiel 1 von 6');
  assert.equal(card.running, false);
  assert.deepEqual(card.names, plain(match.players.map((id) => nameOf(state, id))));
  assert.equal(card.writer, nameOf(state, proposal.writer));
  const after = playNext(state);
  const second = after.matches.find((m) => m.id === Tournament.nextMatches(after)[0].matchId);
  assert.deepEqual(card.then, plain(second.players.map((id) => nameOf(after, id))));
});

test('a started match is shown as running; with two players there is no writer and nothing follows', () => {
  const state = create(2);
  const running = Tournament.start(state, Tournament.nextMatches(state)[0], 0);
  const card = View.card(running);
  assert.equal(card.running, true);
  assert.equal(card.title, 'Läuft gerade · Letztes Spiel');
  assert.equal(card.writer, null);
  assert.equal(card.then, null);
  assert.equal(View.card(playAll(state)), null);
});

test('the table shows no points before the first throw and signed leg differences after it', () => {
  const state = create(3);
  assert.deepEqual(plain(View.table(state).map((r) => [r.diff, r.points])), [['–', '–'], ['–', '–'], ['–', '–']]);
  const played = plain(View.table(playNext(state)));
  assert.deepEqual(played.filter((r) => r.points !== '–').map((r) => r.diff).sort(), ['+1', '−1']);
});

test('a long table keeps the top and whoever is up next; at the limit everything is shown', () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({ id: 'p' + i }));
  assert.equal(View.shownRows(rows.slice(0, 8), 8, 6, []).cut, false);
  const cut = View.shownRows(rows, 8, 6, ['p8']);
  assert.equal(cut.cut, true);
  assert.deepEqual(plain(cut.rows.map((r) => r.id)), ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p8']);
});

test('statistics: the column of 180s only exists if one was thrown, players without a match show dashes', () => {
  const state = playNext(create(3));
  const match = state.matches.find((m) => m.status === 'done');
  const out = state.players.find((p) => !match.players.includes(p.id)).name;
  const none = View.statistics({ state, stats: { [match.id]: [{ high: 0, max180: 0 }, { high: 0, max180: 0 }] } });
  assert.equal(none.hasMax, false);
  const some = plain(View.statistics({ state, stats: { [match.id]: [{ high: 141, max180: 2 }, { high: 0, max180: 0 }] } }));
  assert.equal(some.hasMax, true);
  assert.deepEqual(some.rows[0], { name: nameOf(state, match.players[0]), high: '141', max180: '2' });
  assert.deepEqual(some.rows.find((r) => r.name === out), { name: out, high: '–', max180: '–' });
  assert.equal(some.rows.find((r) => r.name === nameOf(state, match.players[1])).max180, '0');
});

test('places are found by their number: without a second place the row stays and names nobody', () => {
  const done = playAll(create(3));
  const first = Tournament.standings(done).find((s) => s.place === 1);
  assert.deepEqual(plain(View.places(done)[0]), { place: 1, names: plain(first.players.map((id) => nameOf(done, id))) });
  const two = create(2);
  const alone = plain(View.places(Tournament.leave(two, two.players[0].id, 0)));
  assert.deepEqual(alone, [{ place: 1, names: [two.players[1].name] }, { place: 2, names: null }]);
});

test('the bracket of eight players has three rounds, a third place and open slots', () => {
  const state = create(8, { format: 'knockout', thirdPlace: true });
  const tree = plain(View.bracket(state, Tournament.nextMatches(state)[0].matchId));
  assert.deepEqual(tree.rounds.map((r) => [r.title, r.matches.length]), [['Viertelfinale', 4], ['Halbfinale', 2], ['Finale', 1]]);
  assert.equal(tree.current, 0);
  assert.equal(tree.third.title, 'Spiel um Platz 3');
  assert.deepEqual(tree.rounds[2].matches[0].sides.map((s) => s.name), ['offen', 'offen']);
  assert.equal(tree.rounds[0].matches.filter((m) => m.current).length, 1);
  assert.equal(View.card(state).title, 'Nächstes Spiel · Viertelfinale 1 von 4');
});

test('all matches are listed by group with their result', () => {
  const state = playAll(create(4, { format: 'league-knockout', cut: 2 }));
  const groups = plain(View.gameGroups(state));
  assert.deepEqual(groups.map((g) => [g.title, g.rows.length]), [['Liga', 6], ['Entscheidung', 3], ['Finale', 1]]);
  assert.ok(groups.every((g) => g.rows.every((r) => r.result === '1 : 0' || r.result === '0 : 1')));
});
