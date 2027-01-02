// The draw before the start: shuffling with a given source of chance and the pairings of the first round.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tournament, NAMES, plain } from './tournament-helper.mjs';

// A source of chance that gives the numbers which make Math.floor(random() * n) pick these indices
function picks(indices, sizes) {
  let at = 0;
  return () => (indices[at] + 0.5) / sizes[at++];
}

test('every sequence of picks gives another order, so all orders are equally likely', () => {
  const orders = [];
  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < 3; b++) {
      for (let c = 0; c < 2; c++) orders.push(plain(Tournament.shuffle(['a', 'b', 'c', 'd'], picks([a, b, c], [4, 3, 2]))).join(''));
    }
  }
  assert.equal(orders.length, 24);
  assert.equal(new Set(orders).size, 24);
});

test('shuffling leaves the given list as it was and takes the ends of the range of chance', () => {
  const names = ['a', 'b', 'c'];
  assert.deepEqual(plain(Tournament.shuffle(names, () => 0)), ['b', 'c', 'a']);
  assert.deepEqual(plain(Tournament.shuffle(names, () => 0.999999999)), ['a', 'b', 'c']);
  assert.deepEqual(names, ['a', 'b', 'c']);
  assert.deepEqual(plain(Tournament.shuffle([], () => 0)), []);
});

const drawn = (count, format, cut) => plain(Tournament.firstRound({ names: NAMES(count), format, legsToWin: 2, cut }));
const n = (number) => (number === null ? null : 'Player ' + number);
const pairsOf = (...list) => list.map((pair) => pair.map(n));

test('the first round of a bracket names its byes', () => {
  assert.deepEqual(drawn(5, 'knockout'), pairsOf([1, null], [4, 5], [2, null], [3, null]));
  assert.deepEqual(drawn(2, 'knockout'), pairsOf([1, 2]));
});

test('the first league round names whoever sits out, in both league formats', () => {
  for (const format of ['league', 'league-knockout']) {
    assert.deepEqual(drawn(4, format, 2), pairsOf([1, 4], [2, 3]), format);
    assert.deepEqual(drawn(5, format, 2), pairsOf([2, 5], [3, 4], [1, null]), format);
    assert.deepEqual(drawn(2, format, 2), pairsOf([1, 2]), format);
    assert.deepEqual(drawn(3, format, 2), pairsOf([2, 3], [1, null]), format);
  }
});

test('the pairings are those of the tournament created from the same list, for every size and format', () => {
  for (const format of ['league', 'knockout', 'league-knockout']) {
    for (let count = 2; count <= 32; count++) {
      const options = { names: NAMES(count), format, legsToWin: 2, cut: 2 };
      const state = Tournament.create(options);
      const name = (id) => state.players.find((p) => p.id === id).name;
      const first = state.matches.filter((m) => format !== 'knockout' || m.round === 1);
      const expected = (format === 'knockout' ? first : first.slice(0, Math.floor(count / 2)))
        .map((m) => m.players.map((id) => (id === null ? null : name(id))));
      const got = plain(Tournament.firstRound(options));
      assert.deepEqual(got.slice(0, expected.length), plain(expected), format + ' ' + count);
      // Everybody is named exactly once
      assert.deepEqual(got.flat().filter(Boolean).sort(), NAMES(count).sort(), format + ' ' + count);
      assert.equal(new Set(first.slice(0, expected.length).flatMap((m) => m.players).filter(Boolean)).size,
        expected.flat().filter(Boolean).length, 'nobody twice in the first round');
    }
  }
});

test('options the tournament would refuse are refused by the draw as well', () => {
  assert.throws(() => Tournament.firstRound({ names: ['a'], format: 'league', legsToWin: 2 }), /needs 2 to 32/);
});
