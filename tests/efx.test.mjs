// Effekte (Bust-Splitter, 180): Skript vorhanden und in allen Spielen mit Bust- oder 180-Band eingehängt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { WURZEL, htmlDateien, lies } from './hilfe.mjs';

test('assets/efx.js existiert und stellt EFX.band bereit', () => {
  assert.ok(existsSync(join(WURZEL, 'assets', 'efx.js')));
  const js = lies('assets/efx.js');
  assert.match(js, /window\.EFX = \{ band,/);
  assert.match(js, /prefers-reduced-motion/);
});

test('Spiele mit Bust- oder 180-Band binden efx.js ein und rufen EFX.band in meldung()', () => {
  for (const name of htmlDateien()) {
    const html = lies(name);
    // Nur Spiele, die selbst ein 180-Band zeigen (summe===180?'maxi'…) oder ein Bust-Band; der allgemeine Score-Band-Haken zählt nicht
    const braucht = /180\?'maxi'/.test(html) || /<span>Bust\.<\/span>/.test(html);
    if (!braucht) continue;
    assert.match(html, /<script src="assets\/efx\.js"><\/script>/, `${name}: Skript fehlt`);
    assert.match(html, /if\(window\.EFX\) EFX\.band\(art,b,titel\);/, `${name}: Aufruf fehlt`);
  }
});
