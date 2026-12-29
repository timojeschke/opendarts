// History "LETZTE AUFNAHMEN" (kiosk 1280x1024): The list has a fixed height for two lines from the start.
// Otherwise everything above shifts up by one line as soon as the second line is filled (measured: 54 px).
// Measured in the browser: 0, 1, 12, 24, 60 turns at 1280x1024, 1920x1080, 1024x768, 390x844 give 0 px shift.
import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlDateien, lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = htmlDateien().filter((n) => lies(n).includes('id="hist"'));

test('es gibt Seiten mit Verlauf', opt, () => assert.ok(SEITEN.length >= 10, SEITEN.join(',')));

for (const seite of SEITEN) {
  test(`${seite}: Verlaufsliste hat feste Höhe für zwei Zeilen`, opt, () => {
    const css = lies(seite).match(/\n\.reihe\{([^}]*)\}/);
    assert.ok(css, '.reihe fehlt');
    assert.match(css[1], /(^|;)height:58px(;|$)/, 'feste Höhe fehlt (max-height lässt die Liste wachsen)');
    assert.doesNotMatch(css[1], /max-height/);
    assert.match(css[1], /overflow:hidden/);
    assert.match(css[1], /align-content:flex-start/, 'Zeilen sollen oben beginnen, nicht gestreckt werden');
  });
}
