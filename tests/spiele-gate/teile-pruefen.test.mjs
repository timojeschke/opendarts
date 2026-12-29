// The check of the parts of a long run: real parts and stage lines of one game from the gate, then each way the sum can be wrong.
// A bad part is a real one: a part of one game that fails S2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { teileAusText, stufenAusText, pruefeTeile, pruefeLog, sollAusRepo } from './teile-pruefen.mjs';
import { GROESSEN } from './groessen.mjs';
import { WURZEL } from './kopie.mjs';

const KLEIN = { name: 'small', ...GROESSEN.small };
const gate = (...args) => spawnSync(process.execPath, [resolve(WURZEL, 'tests/spiele-gate/gate.mjs'), '--small', '--game', 'atc', '--seed', '3', ...args],
  { encoding: 'utf8', cwd: WURZEL, env: { ...process.env, GATE_COMMIT: 'abc1234' } });
const teil = (von, bis, status = 0) => {
  const r = gate('--part', `${von}:${bis}`, '--stages', 'S2');
  assert.equal(r.status, status, r.stdout + r.stderr);
  return { text: r.stdout, teile: teileAusText(r.stdout) };
};
// Played once for all tests: two good halves, a part that fails, and the stages S1 and S8 of the game.
const halb1 = teil(0, 150), halb2 = teil(150, 300), rot = teil(0, 1, 1);
const einzel = gate('--stages', 'S1,S8');
assert.equal(einzel.status, 0, einzel.stdout);
const STUFEN = stufenAusText(einzel.stdout);
const VOLL = await sollAusRepo();
const SOLL = { atc: VOLL.atc };

const gut = () => [...halb1.teile, ...halb2.teile].map((t) => structuredClone(t));
const probleme = (teile, stufen = STUFEN, soll = SOLL, groesse = KLEIN) => pruefeTeile(teile, stufen, groesse, soll).join('\n');

test('the expected games and rule tags come from the repo', () => {
  assert.deepEqual(Object.keys(VOLL).sort(), ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01']);
  assert.ok(VOLL.atc.tags.includes('A-04/end'), 'the tag list is the one of the model');
  assert.equal(gut()[0].status, 'OK');
  assert.equal(rot.teile[0].status, 'FAILED', 'a part that failed says so in its line');
  assert.deepEqual(STUFEN.map((z) => z.stufe).sort(), ['S1', 'S8']);
});

test('two real halves with S1 and S8 add up', () => {
  assert.equal(probleme(gut()), '');
});

test('a part that failed, a missing status and a failed stage line are named', () => {
  const [, b] = gut();
  assert.match(probleme([rot.teile[0], b]), /atc: part 0 to 1 has status FAILED, not OK/);
  const ohne = gut(); delete ohne[0].status;
  assert.match(probleme(ohne), /has status missing, not OK/);
  assert.match(probleme(gut(), [...STUFEN, { game: 'atc', stufe: 'S8', status: 'FAILED' }]), /atc: stage S8 is FAILED in the logs/);
});

test('a missing game, a missing stage and parts of a game nobody expects are named', () => {
  assert.match(probleme(gut(), STUFEN, VOLL), /killer: no part: the game has no S2 part in the logs/);
  assert.match(probleme(gut(), STUFEN, VOLL), /killer: stage S1 has no OK line in the logs/);
  assert.match(probleme(gut(), STUFEN.filter((z) => z.stufe !== 'S1')), /atc: stage S1 has no OK line/);
  assert.match(probleme(gut().map((t) => ({ ...t, game: 'cricket' })), STUFEN, SOLL), /cricket: a part of a game the gate does not play in S2/);
  assert.match(probleme([]), /atc: no part/);
});

test('a gap, an overlap and parts that stop early or reach too far are named', () => {
  const [a, b] = gut();
  assert.match(probleme([a]), /gap: games 150 to 300 are in no part/);
  assert.match(probleme([b]), /gap: games 0 to 150 are in no part/);
  assert.match(probleme([a, { ...b, von: 100 }]), /overlap: games 100 to 150/);
  assert.match(probleme([a, { ...b, bis: 400 }]), /parts reach game 400/);
  for (const feld of ['von', 'bis']) {
    const ohne = { ...b }; delete ohne[feld];
    assert.match(probleme([a, ohne]), /a part has no valid range/, `without ${feld}`);
  }
  assert.match(probleme([a, b, { ...b, von: 200, bis: 200 }]), /a part has no valid range/);
});

test('a different seed or commit, also between games, and an empty or unclean commit are named', () => {
  const [a, b] = gut();
  assert.match(probleme([a, { ...b, seed: 4 }]), /seed differs/);
  assert.match(probleme([a, { ...b, commit: 'def5678' }]), /commit differs/);
  for (const [feld, wert] of [['seed', 4], ['commit', 'def5678'], ['size', 'large']]) {
    assert.match(probleme(gut(), STUFEN.map((z) => ({ ...z, [feld]: wert }))), new RegExp(`${feld} differs`), `stage lines with another ${feld}`);
  }
  assert.match(probleme(gut().map((t) => ({ ...t, size: 'large' })), STUFEN.map((z) => ({ ...z, size: 'large' }))), /not of size small/);
  assert.match(probleme(gut().map(({ size, ...t }) => t)), /not of size small/);
  const zweitesSpiel = gut().map((t) => ({ ...t, game: 'killer', commit: 'def5678' }));
  const soll = { atc: VOLL.atc, killer: VOLL.atc };
  assert.match(probleme([a, b, ...zweitesSpiel], [...STUFEN, ...STUFEN.map((z) => ({ ...z, game: 'killer' }))], soll), /commit differs between the parts and stage lines: abc1234, def5678/);
  for (const commit of ['', '  ', undefined, 'unknown (no git)', 'abc1234+uncommitted changes']) {
    const teile = gut().map((t) => ({ ...t, commit })); if (commit === undefined) teile.forEach((t) => delete t.commit);
    assert.match(probleme(teile), /no clean commit/, `commit ${JSON.stringify(commit)}`);
  }
});

test('one rule tag, no tags at all, a tag below the minimum and too few steered games are named', () => {
  const [a, b] = gut();
  const nurEins = [{ ...a, tags: { 'A-04/end': 100000 } }, { ...b, tags: {} }];
  const text = probleme(nurEins);
  assert.match(text, /rule tags below 20 hits in the sum: /);
  assert.ok(VOLL.atc.tags.filter((t) => t !== 'A-04/end' && !(t in VOLL.atc.ohneTreffer)).every((t) => text.includes(`${t}=0`)), 'every tag the parts lack is listed with 0');
  assert.match(probleme([{ ...a, tags: {} }, { ...b, tags: {} }]), /rule tags below 20 hits/);
  assert.match(probleme(gut(), STUFEN, SOLL, { ...KLEIN, mindestTag: 100000 }), /rule tags below 100000 hits in the sum: /);
  assert.match(probleme([a, { ...b, gesteuert: 0 }]), /only \d+ steered games in the sum, 120 needed/);
});

test('a log that broke off, mixes runs or lacks its header is named', () => {
  const log = (text) => pruefeLog('a.log', text).join('\n');
  assert.equal(log(halb1.text), '');
  assert.equal(log(halb1.text + einzel.stdout), '', 'two complete runs in one file');
  const ende = halb1.text.trimEnd().split('\n').at(-1);
  assert.match(ende, /^Game gate done, seed 3, size small, commit abc1234$/);
  assert.match(log(halb1.text.replace(ende, '')), /broke off/);
  assert.match(log(halb1.text.split('\n').slice(1).join('\n')), /no header line/);
  assert.match(log(halb1.text.replace(/^atc S2 OK .*$/m, (z) => z.replace('seed 3', 'seed 4'))), /does not match the header/);
  assert.match(log(einzel.stdout.replace(/^atc S8 .*$/m, 'atc S8 OK 5 ms, seed 3, size large, commit abc1234')), /does not match the header/);
  for (const absturz of ['gate error: out of luck', 'exit 1', 'exit 134', 'FATAL ERROR: Reached heap limit Allocation failed']) {
    assert.match(log(`${halb1.text}${absturz}\n`), /ends in an error/, absturz);
  }
  assert.equal(log(`${halb1.text}exit 0\n`), '');
});

test('the command exits 1 for logs that miss games and prints what is missing', () => {
  const d = mkdtempSync(join(tmpdir(), 'teile-test-'));
  try {
    const f = join(d, 'a.log');
    writeFileSync(f, halb1.text + halb2.text + einzel.stdout);
    const lauf = spawnSync(process.execPath, [resolve(WURZEL, 'tests/spiele-gate/teile-pruefen.mjs'), '--size', 'small', f], { encoding: 'utf8', cwd: WURZEL });
    assert.equal(lauf.status, 1, lauf.stdout + lauf.stderr);
    assert.match(lauf.stdout, /killer: no part/);
    assert.doesNotMatch(lauf.stdout, /atc: /, 'the game that is complete has no problem');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
