// login.html: the view for the mail code belongs to a running sign-up, and it can request the next code itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT, openLogin, register, submit } from './login-page.mjs';

const sent = (page, kind) => page.calls.filter(([name]) => name === kind);

test('the code view without a running sign-up asks for the details and says why', () => {
  const page = openLogin('#code');
  assert.equal(page.byId('fCode').hidden, true);
  assert.equal(page.byId('fReg').hidden, false);
  assert.match(page.byId('mReg').textContent, /Neuladen/);
});

test('the sign-up form itself opens without that message', () => {
  assert.equal(openLogin('#registrieren').byId('mReg').textContent, '');
});

test('a sent sign-up opens its code view with the title, even from an address that already says code', async () => {
  for (const address of ['#registrieren', '#code']) {
    const page = openLogin(address);
    await register(page);
    assert.equal(page.byId('fCode').hidden, false, address);
    assert.equal(page.byId('reiter').hidden, true, address);
    assert.equal(page.byId('cMail').value, ACCOUNT.mail, address);
    assert.match(page.byId('mCode').textContent, /Code geschickt/, address);
  }
});

test('a refused sign-up stays in the form', async () => {
  const page = openLogin('#registrieren');
  page.refuse = { code: 429, message: 'later' };
  await register(page);
  assert.equal(page.byId('fReg').hidden, false);
  assert.equal(page.byId('mReg').textContent, 'later');
});

test('the code is confirmed with the details of the sign-up, also after the form was changed without sending it', async () => {
  const page = openLogin('#registrieren');
  await register(page);
  page.byId('rName').value = 'Somebody Else';
  page.byId('cCode').value = '123456';
  await page.byId('fCode').onsubmit(submit);
  assert.deepEqual(sent(page, 'confirm'), [['confirm', ACCOUNT.mail, '123456', ACCOUNT.person, ACCOUNT.phrase]]);
  assert.equal(sent(page, 'left').length, 1);
});

test('the next code can be requested after 60 seconds, not earlier, and the button counts down', async () => {
  const page = openLogin('#registrieren'), again = page.byId('cAgain');
  await register(page);
  assert.equal(again.disabled, true);
  assert.equal(again.textContent, 'Neu anfordern in 60 s');
  page.pass(59);
  assert.equal(again.disabled, true);
  assert.equal(again.textContent, 'Neu anfordern in 1 s');
  page.pass(1);
  assert.equal(again.disabled, false);
  assert.equal(again.textContent, 'Neu anfordern');
});

test('requesting again sends the same details, stays in the view, empties the old code and waits again', async () => {
  const page = openLogin('#registrieren'), again = page.byId('cAgain');
  await register(page);
  page.pass(60);
  page.byId('cCode').value = '111111';
  await again.onclick();
  const [first, second] = sent(page, 'register');
  assert.deepEqual(second, first);
  assert.equal(second[1].passwort, ACCOUNT.phrase);
  assert.equal(page.byId('fCode').hidden, false);
  assert.equal(page.byId('cCode').value, '');
  assert.match(page.byId('mCode').textContent, /neuer Code/);
  assert.equal(again.disabled, true);
});

test('a refused request shows the reason and can be repeated at once', async () => {
  const page = openLogin('#registrieren'), again = page.byId('cAgain');
  await register(page);
  page.pass(60);
  page.refuse = { code: 429, message: 'later' };
  await again.onclick();
  assert.equal(page.byId('mCode').textContent, 'later');
  assert.equal(again.disabled, false);
});

test('the third code within an hour is announced as the last one, and the button waits until the hour is over', async () => {
  const page = openLogin('#registrieren'), again = page.byId('cAgain');
  await register(page);
  page.pass(60);
  await again.onclick();
  page.pass(60);
  await again.onclick();
  assert.match(page.byId('mCode').textContent, /dritte Code/);
  assert.equal(again.disabled, true);
  assert.equal(again.textContent, 'Neu anfordern in 58 min');
  page.pass(58 * 60 - 1);
  assert.equal(again.disabled, true);
  page.pass(1);
  assert.equal(again.disabled, false);
});

test('a fourth request through the form promises no mail, a different address does get one', async () => {
  const page = openLogin('#registrieren');
  for (let sentBefore = 0; sentBefore < 3; sentBefore++) await register(page);
  await register(page);
  assert.match(page.byId('mCode').textContent, /Mehr als drei Codes pro Stunde schicken wir nicht/);
  assert.equal(page.byId('fCode').hidden, false);
  await register(page, 'other@example.org');
  assert.match(page.byId('mCode').textContent, /Code geschickt/);
});
