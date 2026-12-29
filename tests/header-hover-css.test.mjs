// Two looks that only the style rules decide, so CI checks them without a browser:
// the lamp of the detection status is shown in the header, and the hover fill of a button fades in where it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const strip = file => lies(file).replace(/\/\*[\s\S]*?\*\//g, '');

// All style rules as {selector, decl}, including those inside @media blocks.
function rules(css) {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({
    selector: m[1].trim(),
    decl: Object.fromEntries(m[2].split(';').filter(d => d.includes(':')).map(d => {
      const i = d.indexOf(':');
      return [d.slice(0, i).trim(), d.slice(i + 1).trim()];
    })),
  }));
}

const header = strip('assets/vollbild.css');
const unconditional = header.replace(/@[^{}]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
const hides = (css, id) => rules(css)
  .some(r => r.selector.split(',').some(s => s.trim().endsWith(id)) &&
    (r.decl.display === 'none' || r.decl.visibility === 'hidden'));

test('header: the detection lamp is not hidden', () => {
  assert.equal(hides(header, '#kamLed'), false);
  assert.equal(hides(header, '.status i'), false);
});

test('header: the DATEN dot and its separator stay hidden', () => {
  assert.equal(hides(unconditional, '#kopfTd'), true);
  assert.equal(hides(unconditional, '#kopfTdTr'), true);
});

const buttons = rules(strip('assets/spiel-gemeinsam.css'));
const fills = buttons.filter(r => r.selector.endsWith('::before'));

test('button fill: at rest it is transparent, full size and fades with the hover timing', () => {
  const base = fills.filter(r => 'content' in r.decl);
  assert.equal(base.length, 1);
  assert.equal(base[0].decl.opacity, '0');
  assert.equal(base[0].decl.inset, '0');
  assert.match(base[0].decl.transition, /(^|,)opacity var\(--dauer-hover\) var\(--ease\)/);
});

test('button fill: no state moves or scales it in from a side', () => {
  const moving = ['transform', 'transform-origin', 'translate', 'scale', 'clip-path', 'left', 'right', 'width'];
  for (const r of fills) assert.deepEqual(Object.keys(r.decl).filter(k => moving.includes(k)), [], r.selector);
});

for (const state of [':hover::before', ':active::before']) {
  test(`button fill: ${state} makes it fully visible`, () => {
    const found = fills.filter(r => r.selector.endsWith(state));
    assert.ok(found.length > 0);
    for (const r of found) assert.equal(r.decl.opacity, '1', r.selector);
  });
}

test('buttons: a stand-alone button still lifts on hover', () => {
  assert.ok(buttons.some(r => r.selector.endsWith(':hover') && r.decl.transform === 'translateY(-2px)'));
});

test('buttons: a pressed button still drops back', () => {
  assert.ok(buttons.some(r => r.selector.endsWith(':active') && r.decl.transform === 'scale(.97)' && r.decl['box-shadow'] === 'none'));
});
