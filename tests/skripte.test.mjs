// JS-Syntaxprüfung: jedes Inline-Skript wird mit `node --check` übersetzt, nichts wird ausgeführt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { htmlDateien, inlineSkripte, lies } from './hilfe.mjs';

for (const datei of htmlDateien()) {
  inlineSkripte(lies(datei)).forEach(({ code, zeile }, i) => {
    test(`${datei}: Skript ${i + 1} (ab Zeile ${zeile}) ist syntaktisch gültig`, () => {
      const ordner = mkdtempSync(join(tmpdir(), 'darts-'));
      try {
        const ziel = join(ordner, 'skript.js');
        writeFileSync(ziel, code);
        const r = spawnSync(process.execPath, ['--check', ziel], { encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
      } finally {
        rmSync(ordner, { recursive: true, force: true });
      }
    });
  });
}
