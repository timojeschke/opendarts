// Runs one shard of the gate tests (the rule models and this folder) for CI:  node tests/spiele-gate/ci-teil.mjs <shard>/<shards>
// node --test-shard deals the files out by their position in the sorted list, so a new file can move two slow ones into the same shard. Here the
// slow files are dealt out first, in the order below (with three shards, file n and file n+3 share a shard), then all other files in turn.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ORDNER = ['tests/regelmodell', 'tests/spiele-gate'];
const LANGSAM = ['gate', 'band-seite', 'versuch', 'teile-pruefen', 'speicher', 's8-behobene-fehler'].map((n) => `tests/spiele-gate/${n}.test.mjs`);

const [teil, teile] = String(process.argv[2]).split('/').map(Number);
if (!(Number.isInteger(teil) && Number.isInteger(teile) && teil >= 1 && teil <= teile)) throw new Error('usage: ci-teil.mjs <shard>/<shards>');
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const fehlt = LANGSAM.filter((f) => !existsSync(f));
if (fehlt.length) throw new Error(`listed as slow but missing: ${fehlt.join(', ')}`);
const andere = ORDNER.flatMap((o) => readdirSync(o).filter((n) => n.endsWith('.test.mjs')).map((n) => `${o}/${n}`)).filter((f) => !LANGSAM.includes(f)).sort();
const dateien = [...LANGSAM, ...andere].filter((_, i) => i % teile === teil - 1);
// Without a file node would search the whole repository for tests.
if (!dateien.length) throw new Error(`no test file for shard ${teil} of ${teile}`);

const lauf = spawn(process.execPath, ['--test', ...dateien], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => lauf.kill(signal));
lauf.once('exit', (code) => { process.exitCode = code ?? 1; });
