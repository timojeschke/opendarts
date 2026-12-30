// login.html: privacy and legal notice are reachable without an account, outside the forms so that every view shows them.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { liesRoh } from './hilfe.mjs';

const html = liesRoh('login.html');

const PAGES = [
  ['DATENSCHUTZ', 'https://opendarts.eu/datenschutz/', 'https://opendarts.eu/en/privacy/'],
  ['IMPRESSUM', 'https://opendarts.eu/impressum/', 'https://opendarts.eu/en/legal-notice/'],
];
function offersSourceCode(block, text) {
  const link = block.split('\n').find((line) => line.includes('href="https://github.com/timojeschke/opendarts"')) ?? '';
  for (const part of [' target="_blank"', ' rel="noopener"', ' aria-hidden="true"', text + '</a>']) assert.ok(link.includes(part), text + part);
}

function offersLegalPages(block) {
  for (const [text, de, en] of PAGES) {
    const link = block.split('\n').find((line) => line.toUpperCase().includes('>' + text + '<')) ?? '';
    for (const part of [' href="' + de + '"', ' data-href-en="' + en + '"', ' target="_blank"', ' rel="noopener"']) assert.ok(link.includes(part), text + part);
  }
}

test('every login view offers privacy and legal notice in both languages', () => {
  const start = html.indexOf('<nav class="nebenlinks rechtslinks"'), nav = html.slice(start, html.indexOf('</nav>', start));
  assert.ok(html.indexOf('rechtslinks" aria-label') > html.lastIndexOf('</form>'), 'the links sit outside the forms');
  offersLegalPages(nav);
  offersSourceCode(nav, 'Quellcode');
});

test('the profile offers the same legal links and the source code in its footer', () => {
  const profile = liesRoh('profil.html'), footer = profile.slice(profile.indexOf('<footer>'), profile.indexOf('</footer>'));
  offersLegalPages(footer);
  offersSourceCode(footer, 'QUELLCODE');
});

for (const [language, expected] of [['en', PAGES[0][2]], ['de', PAGES[0][1]]]) {
  test(`the ${language} page leads to the legal pages in its language`, () => {
    const link = { href: PAGES[0][1], dataset: { hrefEn: PAGES[0][2] } };
    const root = { nodeType: 1, childNodes: [], getAttribute: () => null, hasAttribute: () => false };
    const document = { documentElement: root, readyState: 'complete', querySelectorAll: (selector) => (selector === '[data-href-en]' ? [link] : []) };
    const window = { document, localStorage: { getItem: () => language }, navigator: { language }, location: { search: '' }, setTimeout() {}, SPRACHE_EN: {} };
    window.window = window;
    vm.runInNewContext(liesRoh('assets/sprache.js'), window);
    assert.equal(window.Sprache.aktuell, language);
    assert.equal(link.href, expected);
  });
}
