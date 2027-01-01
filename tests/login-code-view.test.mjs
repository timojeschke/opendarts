// login.html: the view for the mail code takes the code and the new password, also after a reload, and it can request the next code itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liesRoh } from './hilfe.mjs';
import { ACCOUNT, follow, openLogin, register, submit } from './login-page.mjs';

const sent = (page, kind) => page.calls.filter(([name]) => name === kind);

// Types code and password into the code view and sends it.
async function createAccount(page, { password = ACCOUNT.phrase, code = '123456' } = {}) {
  page.byId('cCode').value = code;
  page.byId('cPw').value = password;
  await page.byId('fCode').onsubmit(submit);
}
const passwordState = (page) => [page.byId('cPw').value, page.byId('cPw').type, page.byId('cPwShow').getAttribute('aria-pressed'), page.byId('cPwShow').textContent];
const HIDDEN_AND_EMPTY = ['', 'password', 'false', 'ANZEIGEN'];

test('after a reload the code view stays, its mail field empty, editable and focused, without a message', () => {
  const page = openLogin('#code');
  assert.equal(page.byId('fCode').hidden, false);
  assert.equal(page.byId('fReg').hidden, true);
  assert.equal(page.byId('cMail').value, '');
  assert.equal(page.byId('cMail').readOnly, false);
  assert.equal(page.focused, 'cMail');
  assert.equal(page.byId('mCode').textContent + page.byId('mReg').textContent, '');
});

test('after a reload mail, code and password create the account, without a name in the request', async () => {
  const page = openLogin('#code');
  page.byId('cMail').value = ` ${ACCOUNT.mail} `;
  await createAccount(page);
  assert.deepEqual(sent(page, 'confirm'), [['confirm', ACCOUNT.mail, '123456', undefined, ACCOUNT.phrase]]);
  assert.equal(sent(page, 'left').length, 1);
});

test('the request for a code carries name and mail only', async () => {
  const page = openLogin('#registrieren');
  await register(page);
  assert.deepEqual(sent(page, 'register'), [['register', { name: ACCOUNT.person, mail: ACCOUNT.mail, zusatzinfo: '' }]]);
});

for (const [name, input, field, message] of [
  ['a mail address that is none', { mail: 'nobody' }, 'cMail', /gültige Mail-Adresse/],
  ['a code that is too short', { code: '12345' }, 'cCode', /6 Ziffern/],
  ['a password of 7 characters', { password: '1234567' }, 'cPw', /mindestens 8 Zeichen/],
]) {
  test(`${name} is reported at its field and nothing is sent`, async () => {
    const page = openLogin('#code'), { mail = ACCOUNT.mail } = input;
    page.byId('cMail').value = mail;
    await createAccount(page, input);
    assert.equal(page.byId('fCode').hidden, false);
    assert.deepEqual(sent(page, 'confirm'), []);
    assert.match(page.byId('mCode').textContent, message);
    assert.equal(page.byId(field).getAttribute('aria-invalid'), 'true');
    assert.equal(page.focused, field);
  });
}

test('a password of exactly 8 characters is sent', async () => {
  const page = openLogin('#registrieren');
  await register(page);
  await createAccount(page, { password: '12345678' });
  assert.equal(sent(page, 'confirm')[0][4], '12345678');
});

test('the button beside the password shows and hides it and says which it will do', async () => {
  const page = openLogin('#registrieren'), toggle = page.byId('cPwShow');
  await register(page);
  page.byId('cPw').value = ACCOUNT.phrase;
  toggle.onclick();
  assert.deepEqual(passwordState(page), [ACCOUNT.phrase, 'text', 'true', 'VERBERGEN']);
  toggle.onclick();
  assert.deepEqual(passwordState(page), [ACCOUNT.phrase, 'password', 'false', 'ANZEIGEN']);
});

for (const [name, leave] of [
  ['changing the details', (page) => follow(page, 'registrieren')],
  ['another view and back', async (page) => { await follow(page, 'anmelden'); await follow(page, 'code'); }],
  ['a created account', (page) => page.byId('fCode').onsubmit(submit)],
]) {
  test(`after ${name} the password field is empty and hidden again`, async () => {
    const page = openLogin('#registrieren');
    await register(page);
    page.byId('cCode').value = '123456';
    page.byId('cPw').value = ACCOUNT.phrase;
    page.byId('cPwShow').onclick();
    await leave(page);
    assert.deepEqual(passwordState(page), HIDDEN_AND_EMPTY);
  });
}

test('a refused code shows the words of the server and keeps the typed password', async () => {
  const page = openLogin('#registrieren');
  await register(page);
  page.refuse = { code: 400, message: 'wrong code' };
  await createAccount(page);
  assert.equal(page.byId('mCode').textContent, 'wrong code');
  assert.equal(page.byId('cPw').value, ACCOUNT.phrase);
});

test('after a taken name the way back leads to the first step, and the next sign-up sends the new name', async () => {
  const page = openLogin('#registrieren');
  await register(page);
  page.refuse = { code: 409, message: 'name taken' };
  await createAccount(page);
  assert.equal(page.byId('mCode').textContent, 'name taken');
  assert.match(liesRoh('login.html'), /<a href="#registrieren">Angaben ändern<\/a>/);
  page.refuse = null;
  await follow(page, 'registrieren');
  assert.equal(page.byId('fReg').hidden, false);
  page.byId('rName').value = 'Erika Other';
  await page.byId('fReg').onsubmit(submit);
  assert.equal(sent(page, 'register')[1][1].name, 'Erika Other');
});

for (const [name, typed, expected] of [['takes a typed mail address along', ACCOUNT.mail, ACCOUNT.mail], ['keeps what the first step already holds', '', 'earlier@example.org']]) {
  test(`requesting again without known details leads to the first step, without a request or an error, and ${name}`, async () => {
    const page = openLogin('#code');
    page.byId('rMail').value = 'earlier@example.org';
    page.byId('cMail').value = typed;
    await page.byId('cAgain').onclick();
    assert.equal(page.byId('fReg').hidden, false);
    assert.equal(page.byId('rMail').value, expected);
    assert.equal(page.byId('mReg').textContent + page.byId('mCode').textContent, '');
    assert.deepEqual(sent(page, 'register'), []);
  });
}

test('neither the sign-up nor the account writes anything into the storage of the browser', async () => {
  const page = openLogin('#registrieren');
  await register(page);
  await createAccount(page);
  assert.deepEqual(sent(page, 'stored'), []);
  assert.equal(page.location.hash, '#code');
});

test('the code view offers the password manager mail, code and new password, and the button sends no form', () => {
  const html = liesRoh('login.html'), form = html.slice(html.indexOf('<form id="fCode"'), html.indexOf('<form id="fVergessen"'));
  assert.match(form, /method="post"/);
  for (const [id, token] of [['cMail', 'username'], ['cCode', 'one-time-code'], ['cPw', 'new-password']]) assert.match(form, new RegExp(`id="${id}"[^>]*autocomplete="${token}"`));
  assert.match(form, /<button type="button" id="cPwShow" aria-controls="cPw" aria-pressed="false">/);
  assert.equal(form.split('type="password"').length, 2);
});

test('a sent sign-up opens its code view with the title, even from an address that already says code', async () => {
  for (const address of ['#registrieren', '#code']) {
    const page = openLogin(address);
    await register(page);
    assert.equal(page.byId('fCode').hidden, false, address);
    assert.equal(page.byId('reiter').hidden, true, address);
    assert.equal(page.byId('cMail').value, ACCOUNT.mail, address);
    assert.equal(page.byId('cMail').readOnly, true, address);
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
  await createAccount(page);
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
