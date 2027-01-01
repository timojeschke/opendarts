// Throw boxes on the pages whose boxes carry words: the word stands under the number, so a long word stays in its box.
// The other pages keep the number with its value beside it. The measured result is checked in a real browser below.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { REPO, lies, liesRoh } from './hilfe.mjs';

const WORD_PAGES = 'doppelrunde bobs27 killer shanghai cricket atc'.split(' ');
const VALUE_PAGES = 'x01 baseball halveit 100darts t20 61 121 random leiter170'.split(' ');

test('exactly the six pages with words mark their throw boxes', () => {
  for (const page of WORD_PAGES) assert.match(lies(`${page}.html`), /id="wuerfe" data-woerter>/, page);
  for (const page of VALUE_PAGES) assert.doesNotMatch(lies(`${page}.html`), /data-woerter/, page);
});

test('the shared style sets the word under the number, sized by the box', () => {
  const css = liesRoh('assets/vollbild.css');
  const marked = css.split('\n').filter((line) => line.includes('#wuerfe[data-woerter]'));
  // three equal columns: a wide word must not push its box wider than its neighbours
  assert.ok(marked.some((line) => line.includes('grid-template-columns:repeat(3,minmax(0,1fr))')));
  assert.ok(marked.some((line) => line.includes('flex-direction:column')));
  assert.ok(marked.some((line) => /small\{font-size:max\(10px,min\(27cqh,17cqw\)\)/.test(line)));
});

test('a killer word with a player name may wrap, the word KILLER and an empty box do not', () => {
  const page = liesRoh('assets/seite-killer.js');
  const from = page.indexOf('const evHaupt='), to = page.indexOf('\nfunction zeigen()', from);
  const evZeigen = runInNewContext(`${page.slice(from, to)};evZeigen`,
    { Sprache: { t: (key, values = {}) => key.replace('{name}', values.name) }, esc: (text) => text.replace(/&/g, '&amp;') });   // markup escaping must not reach plain text
  const box = () => { const names = new Set(); return { names, textContent: '', classList: { toggle: (name, on) => (on ? names.add(name) : names.delete(name)) } }; };
  const wer = { name: 'Alex' };
  const long = { name: 'W'.repeat(13) }, limit = { name: 'W'.repeat(12) };
  for (const [events, text, marks] of [[[{ art: 'treffer', wer, n: 2 }], 'ALEX −2', ['wurf-name']], [[{ art: 'treffer', wer: { name: 'A & B' }, n: 1 }], 'A & B −1', ['wurf-name']],
    [[{ art: 'raus', wer: { name: 'A & B' } }], 'A & B RAUS', ['wurf-name']], [[{ art: 'raus', wer }], 'ALEX RAUS', ['wurf-name']],
    [[{ art: 'raus', wer: limit }], `${limit.name} RAUS`, ['wurf-name']], [[{ art: 'raus', wer: long }], `${long.name} RAUS`, ['wurf-name', 'wurf-lang']],
    [[{ art: 'killer', wer: long }], 'KILLER', []], [[], '', []], [null, '', []]]) {
    const el = box();
    el.names.add('wurf-name').add('wurf-lang');
    evZeigen(el, events);
    assert.deepEqual([el.textContent, [...el.names].sort()], [text, [...marks].sort()], text);
  }
});

test('the killer page marks the names when it draws a visit and takes the marks off when it draws the numbers', () => {
  const page = liesRoh('assets/seite-killer.js');
  assert.ok(page.includes("evZeigen(w[i].querySelector('small'),f?G.ev[i]:null)"));
  const from = page.indexOf('function zeigenAuslos()'), to = page.indexOf("$('zielLbl')", from);
  assert.ok(page.slice(from, to).includes("querySelector('small').classList.remove('wurf-name','wurf-lang')"));
});

// Runs the Python browser check and expects no findings (skipped without its module, so in CI)
for (const browser of ['chromium', 'webkit']) {
  test(`real browser (${browser}): no number and no word leaves its throw box on any of the 15 game pages`, { timeout: 900000 }, (t) => {
    if (spawnSync('python3', ['-c', 'import playwright']).status !== 0) return t.skip('Python module missing: playwright');
    const run = spawnSync('python3', [join(REPO, 'tests', 'e2e_throw_boxes.py'), REPO, '--browser', browser],
      { encoding: 'utf8', timeout: 880000, maxBuffer: 1 << 26 });
    let report;
    try { report = JSON.parse(run.stdout.trim().split('\n').pop()); } catch { assert.fail('no output: ' + (run.stderr || '').slice(-800)); }
    assert.deepEqual(report.befunde.slice(0, 20), []);
  });
}
