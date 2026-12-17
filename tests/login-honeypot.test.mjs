// login.html: Köderfeld für Bots (unauffälliger Name, nicht per Inline-Style versteckt), versionierter Skript-Aufruf, Captcha-Vorbereitung.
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
    assert.doesNotMatch(f, /style=/);   // CSP: kein Inline-Style
    assert.doesNotMatch(f, /name="(homepage|url|website|mail|email|phone|name)"/i);
  }
  assert.match(html, /\.falle\{[^}]*left:-10000px/);
  assert.doesNotMatch(html, /\.falle\{[^}]*display:\s*none/);   // display:none würden manche Bots auslassen
});

test('konto.js wird mit Versionsparameter geladen (kein alter Client am neuen Server)', () => {
  assert.match(html, /<script src="\/assets\/konto\.js\?v=\d+"><\/script>/);
});

test('Registrierung und Passwort vergessen holen das Captcha beim Anzeigen', () => {
  assert.match(html, /name==='registrieren'\|\|name==='vergessen'\)\s*Konto\.captchaVorbereiten\(\)/);
});
