// login.html: decoy field for bots (inconspicuous name, not hidden via inline style), versioned script call, captcha preparation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'login.html'), 'utf8');

test('beide Formulare haben ein verstecktes Köderfeld mit unauffälligem Namen', () => {
  const felder = [...html.matchAll(/<div class="falle"[^>]*>.*?<\/div>/g)].map((m) => m[0]);
  assert.equal(felder.length, 2);
  for (const f of felder) {
    assert.match(f, /aria-hidden="true"/);
    assert.match(f, /tabindex="-1"/);
    assert.match(f, /autocomplete="off"/);
    assert.match(f, /name="zusatzinfo"/);
    assert.match(f, /data-lpignore="true"/);   // Passwortmanager (LastPass, 1Password, Bitwarden) lassen es aus
    assert.match(f, /data-1p-ignore/);
    assert.match(f, /data-bwignore/);
    assert.doesNotMatch(f, /style=/);   // CSP: no inline style
    assert.doesNotMatch(f, /name="(homepage|url|website|mail|email|phone|name)"/i);
  }
  assert.match(html, /\.falle\{[^}]*left:-10000px/);
  assert.doesNotMatch(html, /\.falle\{[^}]*display:\s*none/);   // some bots would skip display:none
});

test('konto.js wird mit Versionsparameter geladen (kein alter Client am neuen Server)', () => {
  assert.match(html, /<script src="\/assets\/konto\.js\?v=\d+"><\/script>/);
});

test('Registrierung und Passwort vergessen holen das Captcha beim Anzeigen', () => {
  const seite = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'seite-login.js'), 'utf8');   // page script, moved out of login.html for the CSP
  assert.match(seite, /name==='registrieren'\|\|name==='vergessen'\)\s*Konto\.captchaVorbereiten\(\)/);
});
