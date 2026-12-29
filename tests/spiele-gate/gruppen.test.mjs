import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { ciGruppen, spieleDerGruppe, spieleDesLaufs, zuVieleLangsame } from './gruppen.mjs';
import { abdeckung, alleSpiele } from './spiele.mjs';
import { WURZEL } from './kopie.mjs';

const BEREIT = ['a', 'b', 'c'];

test('the CI groups together check every ready game exactly once', () => {
  const gruppen = ciGruppen(), bereit = Object.keys(abdeckung()), alle = alleSpiele();
  const geprueft = gruppen.flatMap((_, i) => spieleDesLaufs({ spiel: null, gruppe: `${i + 1}/${gruppen.length}` }, { alle, bereit, gruppen }));
  assert.deepEqual(geprueft.sort(), bereit.sort());
});

for (const [fall, angabe, gruppen, meldung] of [
  ['a ready game in no group', '1/2', [['a'], ['b']], /missing \[c\]/],
  ['a game that is not ready', '1/2', [['a', 'b'], ['c', 'd']], /not ready \[d\]/],
  ['a game in two groups', '1/2', [['a', 'b'], ['b', 'c']], /twice \[b\]/],
  ['fewer jobs than groups', '1/1', [['a', 'b'], ['c']], /1 jobs for 2 groups/],
  ['more jobs than groups', '3/3', [['a', 'b'], ['c']], /3 jobs for 2 groups/],
  ['group zero', '0/2', [['a', 'b'], ['c']], /no group 0 of 2/],
  ['a group above the last one', '3/2', [['a', 'b'], ['c']], /no group 3 of 2/],
  ['a group without games', '2/2', [['a', 'b', 'c'], []], /group 2 has no games/],
  ['no number', '', [['a', 'b'], ['c']], /needs K\/N/],
]) {
  test(`${fall} stops the run`, () => assert.throws(() => spieleDerGruppe(angabe, gruppen, BEREIT), meldung));
}

for (const [fall, lauf] of [['of a group', { spiel: null, gruppe: '1/2' }], ['asked by name', { spiel: 'b', gruppe: null }]]) {
  test(`a game ${fall} that the menu does not know stops the run`, () => {
    assert.throws(() => spieleDesLaufs(lauf, { alle: ['a', 'c'], bereit: BEREIT, gruppen: [['a', 'b'], ['c']] }), /unknown game b/);
  });
}

test('a run plays the one asked game, or every game when none is asked', () => {
  const auswahl = { alle: ['a', 'b', 'c', 'd'], bereit: BEREIT, gruppen: [['a', 'b'], ['c']] };
  assert.deepEqual(spieleDesLaufs({ spiel: 'd', gruppe: null }, auswahl), ['d']);
  assert.deepEqual(spieleDesLaufs({ spiel: null, gruppe: null }, auswahl), auswahl.alle);
});

test('the command refuses a group that does not cover the whole gate of its games', () => {
  const anzahl = ciGruppen().length;
  for (const args of [[], ['--only-ready', '--game', 'x01'], ['--only-ready', '--stages', 'S1']]) {
    const lauf = spawnSync(process.execPath, [resolve(WURZEL, 'tests/spiele-gate/gate.mjs'), '--small', '--group', `1/${anzahl}`, ...args], { encoding: 'utf8', cwd: WURZEL });
    assert.equal(lauf.status, 1, args.join(' '));
    assert.match(lauf.stderr, /gate error: /, args.join(' '));
  }
});

test('no CI group holds more than two of the slow games', () => {
  assert.deepEqual(zuVieleLangsame(ciGruppen()), []);
});

test('three slow games in one group are named', () => {
  assert.deepEqual(zuVieleLangsame([['x01'], ['121', '61', 'random'], ['cricket', 'atc']]), [{ gruppe: 2, anzahl: 3 }]);
  assert.deepEqual(zuVieleLangsame([['x01', 'random'], ['121', '61'], ['leiter170']]), []);
});
