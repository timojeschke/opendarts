// Planted errors for korrektur-nach-spielende.test.mjs: each one is built into a copy of the page and must turn the tests of that page red.
// Both errors act only on a correction that comes after another correction which ended the visit with a check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { legeKopieAn, raeume } from './spiele-gate/kopie.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
// The test runner marks its children with this variable; a nested run must start as a runner of its own.
const { NODE_TEST_CONTEXT: _kontext, ...UMGEBUNG } = process.env;
const DATEI = 'korrektur-nach-spielende.test.mjs';
const REST_START = 's.benutzt-=(s.bust||gefuellt?3:s.aufnahme.length); s.rest=s.startRest;';
const BREAK_CHECK = 'if(neu===0&&istDoppel(d)){ s.rest=0; break }';

const FEHLER = {
  'a correction starts from the score the earlier correction left (0 after a check) and not from the start of the visit':
    { suche: REST_START, ersatz: 's.benutzt-=(s.bust||gefuellt?3:s.aufnahme.length); s.rest=(s.rest===0?0:s.startRest);' },
  'a dart after the check of the visit is not dropped':
    { suche: BREAK_CHECK, ersatz: 'if(neu===0&&istDoppel(d)){ s.rest=0 }' },
};
const SEITEN = { leiter170: 'assets/seite-leiter170.js', random: 'assets/seite-random.js' };

for (const [seite, datei] of Object.entries(SEITEN)) {
  for (const [name, edit] of Object.entries(FEHLER)) {
    test(`${seite}: planted error "${name}" turns the tests of the second correction red`, opt, () => {
      const ordner = legeKopieAn([{ datei, suche: edit.suche, ersatz: edit.ersatz }]);
      try {
        copyFileSync(new URL(`./${DATEI}`, import.meta.url), join(ordner, 'tests', DATEI));
        const lauf = spawnSync(process.execPath, ['--test', '--test-reporter=tap', join('tests', DATEI)], { cwd: ordner, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: UMGEBUNG });
        const rot = [...lauf.stdout.matchAll(/^not ok \d+ - (\S+):/gm)].map((m) => m[1]);
        assert.notEqual(lauf.status, 0, 'the tests must fail with the planted error');
        assert.ok(rot.includes(seite), `a test of ${seite} must be red, red were: ${rot.join(', ') || 'none'}`);
        assert.ok(!rot.some((r) => r !== seite), `the other page must stay green, red were: ${rot.join(', ')}`);
      } finally { raeume(ordner); }
    });
  }
}
