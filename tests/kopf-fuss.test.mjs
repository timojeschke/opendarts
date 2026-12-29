// Header and footer come from one source (scripts/kopf-fuss.mjs). Pages only carry the generated blocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAGES, ROOT, SOURCE_URL, erzeuge, headerBlock, footerBlock } from '../scripts/kopf-fuss.mjs';
import { htmlDateien } from './hilfe.mjs';

// Pages that deliberately have no shared header (own layout): the list must stay explicit.
const OHNE_KOPF = ['login.html'];
const alle = htmlDateien();

test('every page is either configured or on the explicit no-header list', () => {
  const unbekannt = alle.filter((s) => !PAGES[s] && !OHNE_KOPF.includes(s));
  assert.deepEqual(unbekannt, [], 'page without entry in PAGES of scripts/kopf-fuss.mjs');
  assert.deepEqual(Object.keys(PAGES).filter((s) => !alle.includes(s)), [], 'PAGES entry without a page');
});

for (const seite of alle) {
  test(`${seite}: header and footer match the single source`, () => {
    const text = readFileSync(join(ROOT, seite), 'utf8');
    if (!PAGES[seite]) {
      assert.ok(!/<header class="kopfleiste"/.test(text) && !/<footer>OPENDARTS/.test(text), 'hand-written header/footer on a page without config');
      return;
    }
    assert.equal(text, erzeuge(seite, text), 'header/footer differ: run node scripts/kopf-fuss.mjs');
    // exactly one header block, wrapped in the generated markers; no markup outside it
    const kopf = headerBlock(seite);
    assert.equal(text.split(kopf).length, 2, 'generated header missing or duplicated');
    assert.equal((text.match(/<header\b/g) || []).length, 1, 'extra <header> outside the single source');
    const fuss = footerBlock();
    if (PAGES[seite].fuss) assert.equal(text.split(fuss).length, 2, 'generated footer missing or duplicated');
    assert.equal((text.match(/<footer\b/g) || []).length, PAGES[seite].fuss ? 1 : 0, 'footer outside the single source');
  });
}

test('the footer and the login page carry the address that the build replaces by the exact commit', () => {
  for (const text of [footerBlock(), readFileSync(join(ROOT, 'login.html'), 'utf8')]) assert.equal(text.split(`href="${SOURCE_URL}"`).length, 2);
});
