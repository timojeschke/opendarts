// Subtitle separator (assets/trenner.js): no "·" at the line edge in #pSub and #stUnter.
// The wrapping behaviour itself needs real rendering; browser measurement: 32 edge dots without, 0 with trenner.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlDateien, lies } from './hilfe.mjs';

test('Seiten mit „  ·  “-Untertiteln laden trenner.js einmal, und trenner.js beobachtet jeden dieser Untertitel', () => {
  const beobachtet = lies('assets/trenner.js').match(/IDS = \[([^\]]*)\]/)[1].match(/\w+/g);
  const seiten = htmlDateien()
    .map((n) => [n, [...lies(n).matchAll(/\$\('(\w+)'\)\.textContent=[^;]*  ·  /g)].map((m) => m[1])])
    .filter(([, ids]) => ids.length);
  assert.equal(seiten.length, 16, 'erwartet: ' + seiten.map(([n]) => n).join(', '));
  for (const [n, ids] of seiten) {
    assert.equal((lies(n).match(/<script src="assets\/trenner\.js"><\/script>/g) || []).length, 1, n);
    for (const id of ids) assert.ok(beobachtet.includes(id), `${n}: #${id} wird mit Trennern gefüllt, fehlt in trenner.js`);
  }
});
