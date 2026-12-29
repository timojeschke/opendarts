// The 64 px below the status bar belong to the installed web app on iOS and iPadOS only.
// A desktop app window also reports display-mode standalone, but nothing covers its top edge.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';
import { statusBarRuleFaults } from './status-bar-rule.mjs';

function classesAfterLoad(navigator) {
  const classes = [];
  const window = { addEventListener() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const context = {
    window, navigator, localStorage: window.localStorage, location: { protocol: 'https:', pathname: '/', search: '' }, console,
    document: { readyState: 'loading', addEventListener() {}, querySelector: () => null, documentElement: { classList: { add: (name) => classes.push(name) } } },
    matchMedia: (query) => ({ matches: query.includes('display-mode:standalone'), addEventListener() {} }),
    setTimeout: () => 0, clearTimeout() {}, crypto: {}, fetch: async () => ({ ok: false, status: 404 }),
  };
  vm.runInNewContext(lies('assets/konto.js'), context, { filename: 'assets/konto.js' });
  return classes;
}

test('a desktop app window does not count as the installed web app', () => {
  assert.deepEqual(classesAfterLoad({}), []);
});

test('the installed web app on iOS gets its class', () => {
  assert.deepEqual(classesAfterLoad({ standalone: true }), ['web-app']);
});

for (const file of ['assets/start.css', 'assets/konto.css']) {
  test(`${file} reserves the status bar in standalone mode on iOS only`, () => {
    assert.deepEqual(statusBarRuleFaults(lies(file)), []);
  });
}
