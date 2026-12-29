// The login page shows the server's own words when too many wrong codes were entered (429), in both forms that take a code.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';

const MESSAGE = 'Zu viele falsche Codes. Bitte in 15 Minuten erneut versuchen.';

// konto.js against a server that answers every request with 429, plus the message function of the login page.
function loginPage() {
  const answer = { ok: false, status: 429, type: 'basic', headers: { get: (n) => (n === 'content-type' ? 'application/json' : '900') },
    json: async () => ({ fehler: MESSAGE }) };
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const window = { addEventListener() {}, localStorage: storage };
  const context = { window, localStorage: storage, location: { protocol: 'https:', pathname: '/login', search: '' },
    document: { readyState: 'complete', addEventListener() {} }, crypto: {}, console, setTimeout: () => 0, clearTimeout() {},
    fetch: async () => answer, Sprache: { t: (text) => text } };
  vm.createContext(context);
  vm.runInContext(lies('assets/konto.js'), context, { filename: 'assets/konto.js' });
  const source = lies('assets/seite-login.js');
  const start = source.indexOf('const fehlerText=');
  const end = source.indexOf('async function sende(', start);
  assert.ok(start >= 0 && end > start, 'message function found');
  vm.runInContext(`${source.slice(start, end).replace('const fehlerText=', 'var fehlerText=')}`, context);
  return { account: window.Konto, fehlerText: context.fehlerText };
}

const FORMS = [
  ['registration code', (account) => account.registrierungBestaetigen('a@example.org', '123456', 'name', 'secret-word')],
  ['new password', (account) => account.passwortNeu('a@example.org', '123456', 'secret-word')],
];
for (const [label, send] of FORMS) {
  test(`429 for the ${label} shows the text of the server`, async () => {
    const page = loginPage();
    const error = await send(page.account).then(() => assert.fail('must reject'), (x) => x);
    assert.equal(error.code, 429);
    assert.equal(page.fehlerText(error), MESSAGE);
  });
}
