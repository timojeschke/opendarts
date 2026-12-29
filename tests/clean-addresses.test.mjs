// The web server delivers every page without a file ending; no page may link to an address ending in .html.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { lies } from './hilfe.mjs';

const PAGES = [...readdirSync(new URL('..', import.meta.url)).filter((f) => f.endsWith('.html'))];
const linksToFiles = (html) => [...html.matchAll(/\s(?:href|action)\s*=\s*["']([^"']*\.html(?:[?#][^"']*)?)["']/gi)].map((hit) => hit[1]);

test('no page links to an address ending in .html', () => {
  assert.ok(PAGES.length >= 18, `only ${PAGES.length} pages found`);
  assert.deepEqual(PAGES.flatMap((page) => linksToFiles(lies(page)).map((link) => `${page}: ${link}`)), []);
});
