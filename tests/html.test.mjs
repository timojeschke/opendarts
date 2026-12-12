// Strukturprüfung jeder HTML-Seite: Pflichtkopf, eindeutige IDs, ausgewogene Tags.
import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlDateien, lies } from './hilfe.mjs';

const LEER = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

function ohneInhalte(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)(\s[^>]*)?>[\s\S]*?<\/\1>/gi, '<$1></$1>');
}

function tagFehler(html) {
  const stapel = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const [, schliessend, roh, rest] = m;
    const name = roh.toLowerCase();
    if (LEER.has(name) || rest.trimEnd().endsWith('/')) continue;
    if (!schliessend) { stapel.push(name); continue; }
    const oben = stapel.pop();
    if (oben !== name) return `</${name}> passt nicht zu <${oben ?? 'nichts'}> (Zeichen ${m.index})`;
  }
  return stapel.length ? `ungeschlossen: <${stapel.at(-1)}>` : '';
}

const dateien = htmlDateien();

test('mindestens index.html und 121.html liegen vor', () => {
  assert.ok(dateien.includes('index.html'));
  assert.ok(dateien.includes('121.html'));
});

for (const datei of dateien) {
  test(`${datei}: Pflichtkopf`, () => {
    const html = lies(datei);
    assert.match(html, /^\s*<!doctype html>/i, 'doctype fehlt');
    assert.match(html, /<html[^>]*\slang="de"/i, 'html lang="de" fehlt');
    assert.match(html, /<meta\s+charset="utf-8"/i, 'meta charset fehlt');
    assert.match(html, /<meta\s+name="viewport"/i, 'viewport fehlt');
    assert.match(html, /<title>[^<]+<\/title>/i, 'title fehlt oder leer');
  });

  test(`${datei}: IDs eindeutig`, () => {
    const ids = [...ohneInhalte(lies(datei)).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    const doppelt = ids.filter((id, i) => ids.indexOf(id) !== i);
    assert.deepEqual([...new Set(doppelt)], []);
  });

  test(`${datei}: Tags ausgewogen`, () => {
    assert.equal(tagFehler(ohneInhalte(lies(datei))), '');
  });
}
