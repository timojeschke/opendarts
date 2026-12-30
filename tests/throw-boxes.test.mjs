// The three throw boxes under the score show a large number with its value beside it. The sizes stand once, in
// assets/vollbild.css, and must outrank what the pages and the phone input set for the same boxes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const PAGES = 'x01 cricket killer atc shanghai baseball halveit 100darts t20 61 121 random doppelrunde leiter170 bobs27'.split(' ');
const css = () => lies('assets/vollbild.css');

function block(query) {
  const all = css(), from = all.indexOf(`@media ${query}{\n  body main.feld`);
  assert.ok(from >= 0, `block ${query} is missing`);
  return all.slice(from, all.indexOf('\n}\n', from) + 3);
}

test('the shared rule reaches the throw boxes of every game page', () => {
  assert.match(block('(min-height:521px)'), /body main\.feld \.wuerfe \.wurf/);
  for (const page of PAGES) {
    const html = lies(`${page}.html`);
    assert.match(html, /<main class="feld[" ]/, page);
    assert.match(html, /class="wuerfe"[^>]*>\s*<div class="wurf"><b><\/b><small><\/small><\/div>/, page);
    assert.match(html, /href="assets\/vollbild\.css"/, page);
  }
});

test('number fills the box and its value stands beside it', () => {
  const rules = block('(min-height:521px)');
  assert.match(rules, /\.wurf:not\(\.korr\)\{flex-direction:row;column-gap:clamp\(5px,\.9vw,14px\)\}/);
  assert.match(rules, /\.wurf:not\(\.korr\) b\{font-size:min\(clamp\(40px,6\.2dvh,68px\),33cqw\);line-height:\.95;letter-spacing:0\}/);
  assert.match(rules, /\.wurf:not\(\.korr\) small\{font-size:clamp\(14px,2\.1dvh,24px\);line-height:1\.1;min-height:0\}/);
});

test('a box in correction keeps its column with the hint above the struck number', () => {
  const rules = block('(min-height:521px)').split('\n').filter((line) => /flex-direction|font-size/.test(line));
  assert.equal(rules.length, 3);
  for (const rule of rules) assert.match(rule, /\.wurf:not\(\.korr\)/, rule);
});

test('the box grows only where the screen has spare height', () => {
  assert.match(block('(min-height:700px)'), /body main\.feld \.wuerfe \.wurf\{height:clamp\(52px,7\.6dvh,86px\)\}/);
  assert.doesNotMatch(block('(min-height:521px)'), /[{;]height:/);
});

test('cricket on a phone keeps a lower box, so the number keys stay large enough', () => {
  const rules = block('(min-height:700px) and (max-width:699px) and (max-aspect-ratio:4/5)');
  assert.match(rules, /body main\.feld:has\(\.ck-tafel\) \.wuerfe \.wurf\{height:clamp\(50px,7\.2dvh,72px\)\}/);
});

test('in the lowest boxes the number gets smaller, so it keeps its distance to the edge', () => {
  const low = '(min-height:521px) and (max-height:650px)';
  assert.match(block(low), /\.wurf:not\(\.korr\) b\{font-size:min\(36px,33cqw\)\}/);
  assert.ok(css().indexOf(`@media ${low}{`) > css().indexOf('clamp(40px,6.2dvh,68px)'), 'the smaller number must come last');
});
