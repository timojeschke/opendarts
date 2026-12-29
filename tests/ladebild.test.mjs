// assets/ladebild.js: a game page shows itself once it is built and the board status is known, and in any case after a time limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { htmlDateien, lies, liesRoh } from './hilfe.mjs';

function load({ led = true } = {}) {
  const classes = new Set(), timers = [], frames = [], listeners = {}, observers = [];
  const lamp = led ? { known: false, hasAttribute: () => lamp.known } : null;
  const document = { documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } },
    head: { appendChild() {} }, createElement: () => ({}), getElementById: () => lamp,
    addEventListener: (name, f) => { listeners[name] = f; } };
  const ctx = { document, setTimeout: (f, ms) => timers.push({ f, ms }), requestAnimationFrame: (f) => frames.push(f),
    MutationObserver: class { constructor(f) { this.f = f; } observe() { observers.push(this.f); } disconnect() {} } };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/ladebild.js'), ctx, { filename: 'assets/ladebild.js' });
  const drawFrames = () => { while (frames.length) frames.shift()(); };
  return { hidden: () => classes.size > 0, timers, drawFrames,
    parsed: () => { listeners.DOMContentLoaded(); drawFrames(); },
    statusArrives: () => { lamp.known = true; observers.forEach((f) => f()); drawFrames(); } };
}

test('hidden while the page is built', () => {
  assert.equal(load().hidden(), true);
});

test('shown when the page is built and the board status is there', () => {
  const page = load();
  page.parsed();
  assert.equal(page.hidden(), true, 'status still unknown');
  page.statusArrives();
  assert.equal(page.hidden(), false);
});

test('a page without a board status shows as soon as it is built', () => {
  const page = load({ led: false });
  page.parsed();
  assert.equal(page.hidden(), false);
});

test('a board status that never arrives: shown after a short limit', () => {
  const page = load();
  page.parsed();
  const limit = page.timers.filter((t) => t.ms <= 1000);
  assert.equal(limit.length, 1);
  limit[0].f();
  assert.equal(page.hidden(), false);
});

test('a page that never finishes loading shows anyway', () => {
  const page = load();
  assert.equal(page.timers.length, 1);
  assert.ok(page.timers[0].ms <= 2000);
  page.timers[0].f();
  assert.equal(page.hidden(), false);
});

test('every page with a board status loads the script in its head', () => {
  const pages = htmlDateien().filter((name) => /id="?kamLed\b/.test(liesRoh(name)));
  assert.equal(pages.length, 15);
  for (const name of pages) {
    const head = liesRoh(name).split(/<body\b/)[0];
    assert.match(head, /<script src="?\/?assets\/ladebild\.js"?>/, name);
  }
});
