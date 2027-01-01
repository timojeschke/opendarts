// login.html: tabs instead of a title for log in and sign up, and a language choice that survives the reload it causes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liesRoh } from './hilfe.mjs';
import { follow, openLogin, register } from './login-page.mjs';

const html = liesRoh('login.html');
const FRIEND_CODE = 'x'.repeat(32);

const currentTab = (page) => page.byId('reiter').children.filter((tab) => tab.getAttribute('aria-current') === 'page').map((tab) => tab.hash);

for (const [view, tab] of [['anmelden', '#anmelden'], ['registrieren', '#registrieren']]) {
  test(`view ${view} shows the tabs with its own tab as the current one and keeps the title for screen readers`, () => {
    const page = openLogin('#' + view);
    assert.equal(page.byId('reiter').hidden, false);
    assert.deepEqual(currentTab(page), [tab]);
    assert.ok(page.byId('titel').classList.contains('nur-vorlesen'));
  });
}

for (const view of ['koppeln', 'vergessen', 'neu']) {
  test(`view ${view} shows its title instead of the tabs`, async () => {
    const page = openLogin('#anmelden');
    await follow(page, view);
    assert.equal(page.byId('reiter').hidden, true);
    assert.equal(page.byId('titel').classList.contains('nur-vorlesen'), false);
  });
}

test('an invitation shows its title instead of the tabs', () => {
  const page = openLogin('#einladung=probe');
  assert.equal(page.byId('reiter').hidden, true);
  assert.equal(page.byId('titel').classList.contains('nur-vorlesen'), false);
});

for (const [name, address, view, expected] of [
  ['the plain login', '', null, '#'],
  ['the target after the login', '?rd=%2Fgast#registrieren', null, '?rd=%2Fgast#registrieren'],
  ['a guest code that stands alone in the address', '#c=123456789', null, '#c=123456789'],
  ['a guest code after a change of the view', '#c=123456789', 'registrieren', '#registrieren&c=123456789'],
  ['a friend invitation', '#freund=' + FRIEND_CODE, 'vergessen', '#vergessen&freund=' + FRIEND_CODE],
  ['an account invitation', '#einladung=a%26b', null, '#einladung=a%26b'],
]) {
  test(`changing the language keeps ${name}`, async () => {
    const page = openLogin(address);
    if (view) await follow(page, view);
    page.choose('en');
    assert.deepEqual(page.calls, [['account', 'en'], ['reload', 'en', expected]]);
    const reloaded = openLogin(expected);
    reloaded.choose('en');
    assert.equal(reloaded.calls[reloaded.calls.length - 1][2], expected, 'the reloaded page knows the same codes');
  });
}

test('the language in use is marked, and choosing it again does not reload', () => {
  const page = openLogin('');
  assert.deepEqual(page.byId('sprachen').children.map((button) => button.getAttribute('aria-pressed')), ['true', 'false']);
  page.choose('de');
  assert.deepEqual(page.calls, []);
});

test('the language choice is hidden while the code of a new account is entered: a reload would lose the typed data', async () => {
  const page = openLogin('#registrieren');
  assert.equal(page.byId('sprachen').hidden, false);
  await register(page);
  assert.equal(page.byId('sprachen').hidden, true);
  assert.equal(openLogin('#code').byId('sprachen').hidden, true);
});

test('the profile tells the same button name that the login shows', () => {
  const label = html.match(/id="zuKoppeln">.*<span>([^<]+)<\/span>/)[1];
  assert.ok(liesRoh('profil.html').toUpperCase().includes('„' + label + '“ TIPPEN'));
});
