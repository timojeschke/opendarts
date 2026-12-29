// A long S2 run must not grow with the number of games: every game loads a page in its own vm context.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const S2 = fileURLToPath(new URL('./s2-partien.mjs', import.meta.url));
const WACHSTUM_MAX_MB = 1200;   // 61: with the collection 60 games grow by about 650 MB, without it by 1700 to 2800 MB
const skript = (game) => `
  import(${JSON.stringify(S2)}).then(async ({ s2 }) => {
    const start = process.memoryUsage().rss;
    const r = await s2('${game}', { n: 60, seed: 424242, mindestTag: 1 });
    console.log(JSON.stringify({ wachstumMB: Math.round((process.memoryUsage().rss - start) / 1e6), gespielt: r.gespielt }));
  });`;

// One game with a correction kept by the engine (x01), one practice game (bobs27) and one attempt game (61).
// x01: with the collection 60 games grow by about 650 MB, without it by 1700 to 2800 MB.
// bobs27: 60 games grow by about 70 MB with the collection; a leak per game grows it by hundreds.
for (const [game, wachstumMaxMB] of [['x01', 1200], ['bobs27', 400], ['61', WACHSTUM_MAX_MB]]) {
  test(`sixty games of ${game} keep the memory of the run bounded`, () => {
    const ausgabe = execFileSync(process.execPath, ['--input-type=module', '-e', skript(game)], { encoding: 'utf8' });
    const r = JSON.parse(ausgabe.trim().split('\n').pop());
    assert.equal(r.gespielt, 60);
    assert.ok(r.wachstumMB < wachstumMaxMB, `memory grew by ${r.wachstumMB} MB`);
  });
}
