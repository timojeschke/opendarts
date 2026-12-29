// Enforced CSP (script-src 'self'): no page may carry inline script code or on*= attributes.
// A tiny bootstrap may stay inline only if its sha256 is listed in ERLAUBTE_HASHES (and in the server CSP).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), '..');
const ERLAUBTE_HASHES = new Set([]);   // base64 sha256 of allowed inline scripts; currently none

const seiten = [
  ...readdirSync(WURZEL).filter((n) => n.endsWith('.html')),
].sort();

// Strips comments, scripts and styles so attribute patterns only match real markup.
const markup = (h) => h.replace(/<\!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '');

test('pages are found', () => {
  assert.ok(seiten.length >= 23, `only ${seiten.length} pages`);
});

for (const seite of seiten) {
  const html = readFileSync(join(WURZEL, seite), 'utf8');
  test(`${seite}: no inline script code, only allowed hashes`, () => {
    for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script\s*>/gi)) {
      if (/\ssrc\s*=/i.test(m[1] || '')) continue;
      if (!m[2].trim()) continue;
      const hash = createHash('sha256').update(m[2]).digest('base64');
      assert.ok(ERLAUBTE_HASHES.has(hash), `inline script (sha256-${hash}) near line ${html.slice(0, m.index).split('\n').length}`);
    }
  });
  test(`${seite}: no on*= attributes and no javascript: URLs`, () => {
    const m = markup(html);
    assert.doesNotMatch(m, /<[a-z][^>]*\son[a-z]+\s*=/i, 'event handler attribute');
    assert.doesNotMatch(m, /(href|src|action|formaction)\s*=\s*["']?\s*javascript:/i, 'javascript: URL');
  });
}

test('assets/*.js: no inline handler attributes in markup strings, no eval or string timers', () => {
  const ordner = join(WURZEL, 'assets');
  for (const n of readdirSync(ordner).filter((x) => x.endsWith('.js'))) {
    const js = readFileSync(join(ordner, n), 'utf8');
    assert.doesNotMatch(js, /<[a-z][a-z0-9]*\s[^<>`]*\son[a-z]+\s*=\s*["'\\]/i, `${n}: on*= in markup string`);
    assert.doesNotMatch(js, /\beval\s*\(|new\s+Function\s*\(|set(Timeout|Interval)\s*\(\s*["'`]/, `${n}: eval or string timer`);
    assert.doesNotMatch(js, /createObjectURL/, `${n}: blob: URLs are blocked by img-src/media-src`);
  }
});
