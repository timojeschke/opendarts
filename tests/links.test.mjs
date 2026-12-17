// Tote interne Links und Assets: jedes lokale href/src muss als Datei im Repo liegen.
// Bekannte Lücken stehen mit Begründung in tests/bekannte-luecken.txt; neue Lücken lassen den Test rot werden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, WURZEL, htmlDateien, lies } from './hilfe.mjs';

function bekannteLuecken() {
  const datei = join(REPO, 'tests', 'bekannte-luecken.txt');
  if (!existsSync(datei)) return new Set();
  return new Set(readFileSync(datei, 'utf8').split('\n')
    .map((z) => z.replace(/#.*/, '').trim()).filter(Boolean));
}

function lokalesZiel(wert) {
  if (!wert || /^(#|[a-z][a-z0-9+.-]*:|\/\/)/i.test(wert)) return null; // Anker, http:, mailto:, data: ...
  const pfad = wert.split(/[?#]/)[0];
  if (pfad === '' || pfad === './' || pfad === '/') return 'index.html';
  return pfad.replace(/^\.?\//, '').replace(/^(checkout|scoring|party)\//, ''); // /checkout/random -> random.html (nginx)
}

function verweise(html) {
  const ohneSkripte = html.replace(/<(script|style)(\s[^>]*)?>[\s\S]*?<\/\1>/gi, '');
  return [...ohneSkripte.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((m) => m[1]);
}

const luecken = bekannteLuecken();

for (const datei of htmlDateien()) {
  test(`${datei}: interne Links und Assets vorhanden`, () => {
    const fehlend = verweise(lies(datei))
      .map(lokalesZiel).filter(Boolean)
      .filter((ziel) => !existsSync(join(WURZEL, ziel)) && !existsSync(join(WURZEL, `${ziel}.html`))) // saubere Adressen: /121 -> 121.html (nginx try_files)
      .filter((ziel) => !luecken.has(ziel));
    assert.deepEqual([...new Set(fehlend)], []);
  });
}

test('bekannte Lücken sind noch echte Lücken (Eintrag entfernen, sobald die Datei da ist)', () => {
  const erledigt = [...luecken].filter((ziel) => existsSync(join(WURZEL, ziel)));
  assert.deepEqual(erledigt, []);
});
