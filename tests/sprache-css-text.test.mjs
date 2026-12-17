// CSS-Inhalte (content:"…") mit Text lassen sich nicht übersetzen. Text kommt über Variablen, die die Seite per Sprache.t setzt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { htmlDateien, lies, REPO } from './hilfe.mjs';
import { join } from 'node:path';

const quellen = () => [...htmlDateien(), ...readdirSync(join(REPO, 'assets')).filter((n) => n.endsWith('.css')).map((n) => `assets/${n}`)];

test('CSS: kein content:"…" mit Buchstaben (Text gehört in eine Variable mit Sprache.t)', () => {
  const treffer = [];
  for (const d of quellen()) {
    for (const m of lies(d).matchAll(/content:\s*"([^"]*)"/g)) if (/\p{L}{2}/u.test(m[1])) treffer.push(`${d}: ${m[1]}`);
  }
  assert.deepEqual(treffer, []);
});

test('Korrekturmodus: jede Seite mit .wurf.korr setzt beide Text-Variablen per Sprache.t', () => {
  const css = lies('assets/vollbild.css');
  assert.match(css, /content:var\(--korr-text-kurz,/);
  const seiten = htmlDateien().filter((d) => lies(d).includes('.wurf.korr::before'));
  assert.ok(seiten.length >= 15, `Seiten: ${seiten}`);
  for (const d of seiten) {
    const html = lies(d);
    assert.match(html, /content:var\(--korr-text,/, d);
    assert.match(html, /setProperty\('--korr-text',JSON\.stringify\(Sprache\.t\('AUF DER SCHEIBE TIPPEN'\)\)\)/, d);
    assert.match(html, /setProperty\('--korr-text-kurz',JSON\.stringify\(Sprache\.t\('NEU TIPPEN'\)\)\)/, d);
  }
});
