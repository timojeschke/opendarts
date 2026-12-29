// Counter-checks of the gate for the four games that open a question after the end of an attempt (121, 61, leiter170, random).
// Real model copies with one fault and the real known-deviation list with one entry removed, never mocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { s1 } from './s1-beispiele.mjs';
import { s2 } from './s2-partien.mjs';
import { bekannteAbweichungen } from './spiele.mjs';
import { FEHLER_121 } from './fehler-121.mjs';
import { FEHLER_61 } from './fehler-61.mjs';
import { FEHLER_LEITER170 } from './fehler-leiter170.mjs';
import { FEHLER_RANDOM } from './fehler-random.mjs';
import { MODELL_DIR } from './modelle.mjs';
import { WURZEL } from './kopie.mjs';

const SPIELE = ['121', '61', 'leiter170', 'random'];
const FEHLER = { 121: FEHLER_121, 61: FEHLER_61, leiter170: FEHLER_LEITER170, random: FEHLER_RANDOM };
// One fault per model: a single or a treble that reaches zero checks.
const KAPUTT = ['if (left === 0 && dart.m === 2) {', 'if (left === 0) {'];

const aufraeumen = [];
test.after(() => { for (const d of aufraeumen) rmSync(d, { recursive: true, force: true }); });

function kaputtesModell(game) {
  const d = mkdtempSync(join(tmpdir(), 'gate-versuch-'));
  aufraeumen.push(d);
  cpSync(MODELL_DIR, d, { recursive: true });
  const text = readFileSync(join(d, `${game}.mjs`), 'utf8');
  assert.equal(text.split(KAPUTT[0]).length - 1, 1, 'search text must occur exactly once');
  writeFileSync(join(d, `${game}.mjs`), text.replace(KAPUTT[0], KAPUTT[1]));
  return d;
}

for (const game of SPIELE) {
  test(`${game}: S1 is green, the known deviations are shown and each has a text`, async () => {
    const r = await s1(game);
    assert.deepEqual(r.probleme, []);
    const bekannt = bekannteAbweichungen()[game];
    assert.deepEqual([...new Set(r.bekannt.map((f) => f.id))].sort(), Object.keys(bekannt.s1).sort());
    assert.ok(r.bekannt.every((f) => f.seite === 'app'), 'a known deviation is on the page side only');
    for (const e of Object.values(bekannt.s1)) for (const f of [e.finding].flat()) assert.ok(bekannt.findings[f], `finding ${f} has a text`);
  });

  test(`${game}: S1 counter-check: a model with an error is red`, async () => {
    const r = await s1(game, { modellDir: kaputtesModell(game) });
    assert.equal(r.ok, false);
    assert.ok(r.fehler.some((f) => f.seite === 'model'));
  });

  test(`${game}: S2 plays 40 games green and a model with an error turns it red`, async () => {
    const gruen = await s2(game, { n: 40, seed: 11, mindestTag: 0, streng: false });
    assert.deepEqual(gruen.funde, []);
    const rot = await s2(game, { n: 40, seed: 11, mindestTag: 0, streng: false, modellDir: kaputtesModell(game) });
    assert.equal(rot.ok, false);
    assert.ok(rot.funde.some((f) => f.art === 'abweichung'));
  });

  test(`${game}: S2 counter-check: without the avoidance flags the known deviations show up`, async () => {
    const bekannt = bekannteAbweichungen()[game];
    const r = await s2(game, { n: 60, seed: 424242, mindestTag: 0, streng: false, bekannt: { [game]: { ...bekannt, s2: [] } } });
    assert.equal(r.ok, false);
    assert.ok(r.funde.some((f) => f.art === 'abweichung'));
  });

  test(`${game}: every planted error occurs exactly once in its page script and there are at least 8`, () => {
    const liste = FEHLER[game];
    assert.ok(liste.length >= 8, `${game} needs 8 planted errors`);
    for (const f of liste) {
      const text = readFileSync(resolve(WURZEL, f.datei), 'utf8');
      assert.equal(text.split(f.suche).length - 1, 1, `${f.id}: search text must occur exactly once`);
      assert.notEqual(f.suche, f.ersatz, `${f.id}: replacement equals the original`);
    }
    assert.equal(new Set(liste.map((f) => f.id)).size, liste.length);
  });
}
