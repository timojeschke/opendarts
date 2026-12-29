// login.html: After "Passwort vergessen" the page signs in directly with the new password and gives the password manager a user field.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies, inlineSkripte } from './hilfe.mjs';
import { SpracheDe as Sprache } from './sprache-de.mjs';

function lade({ reset = async () => ({ konto: 'tom' }), anmelden = async () => ({}), speichern } = {}) {
  const el = {}, aufrufe = [], wege = [];
  const element = (id) => ({
    id, value: '', hidden: false, disabled: false, textContent: '', innerHTML: '', _a: {}, classList: { toggle() {}, add() {}, remove() {} },
    getAttribute(k) { return this._a[k] ?? null; }, setAttribute(k, v) { this._a[k] = v; }, focus() {}, addEventListener() {}, append() {}, removeAttribute() {}, closest: () => ({ querySelectorAll: () => [] }), querySelector: () => element('x'), querySelectorAll: () => [],
  });
  const doc = { getElementById: (id) => (el[id] ||= element(id)), createElement: () => element('neu'), addEventListener() {} };
  const hash = { v: '' };
  const loc = { search: '', pathname: '/login', replace: (u) => wege.push(u), get hash() { return hash.v ? '#' + hash.v : ''; }, set hash(v) { hash.v = v; } };
  const Konto = {
    sicheresZiel: (z) => z, ich: async () => null,
    passwortVergessen: async () => ({}),
    passwortNeu: async (...a) => { aufrufe.push(['passwortNeu', ...a]); return reset(...a); },
    anmelden: async (...a) => { aufrufe.push(['anmelden', ...a]); return anmelden(...a); },
  };
  const extra = speichern ? { PasswordCredential: class { constructor(d) { Object.assign(this, d); } }, navigator: { credentials: { store: async (c) => { aufrufe.push(['store', c.id, c.password]); return speichern(c); } } } } : {};
  const ctx = { ...extra, document: doc, location: loc, history: { replaceState() {}, pushState(state, title, target) { hash.v = target.slice(1); } }, URLSearchParams, Konto, Sprache, window: { addEventListener() {}, ...(speichern ? { PasswordCredential: extra.PasswordCredential } : {}) }, Promise, console, setTimeout: () => 0 };
  vm.createContext(ctx);
  vm.runInContext(inlineSkripte(lies('login.html')).map((s) => s.code).join('\n'), ctx, { filename: 'login.html' });
  for (const id of ['nMail', 'nCode', 'nPw1', 'nPw2', 'bleiben', 'fPwNeu', 'fLogin', 'benutzer', 'mLogin', 'mPwNeu', 'nBenutzer']) doc.getElementById(id);
  return { el, aufrufe, wege, loc };
}

async function absenden(t, { mail = 'a@b.test', code = '123456', pw = 'GeheimNeu1', pw2 = pw, bleiben = null } = {}) {
  t.el.nMail.value = mail; t.el.nCode.value = code; t.el.nPw1.value = pw; t.el.nPw2.value = pw2;
  if (bleiben) t.el.bleiben.setAttribute('aria-checked', bleiben);
  await t.el.fPwNeu.onsubmit({ preventDefault() {} });
}

test('Reset ok: sofort mit Konto und neuem Passwort anmelden, dann weiter', async () => {
  const t = lade();
  await absenden(t, { bleiben: 'true' });
  assert.deepEqual(t.aufrufe, [['passwortNeu', 'a@b.test', '123456', 'GeheimNeu1'], ['anmelden', 'tom', 'GeheimNeu1', true]]);
  assert.deepEqual(t.wege, ['/']);
  assert.equal(t.el.nPw1.value, '', 'Passwortfeld geleert');
  assert.equal(t.el.nBenutzer.value, 'tom');
});

for (const [code, text] of [[401, /Passwort geändert\. Bitte melde dich neu an\./], [429, /Zu viele Versuche/]]) {
  test(`Reset ok, Anmeldung scheitert (${code}): Login-Ansicht, Benutzer vorbelegt, Meldung`, async () => {
    const t = lade({ anmelden: async () => { throw Object.assign(new Error('x'), { code }); } });
    await absenden(t);
    assert.deepEqual(t.wege, []);
    assert.equal(t.el.fLogin.hidden, false);
    assert.equal(t.el.fPwNeu.hidden, true);
    assert.equal(t.el.benutzer.value, 'tom');
    assert.match(t.el.mLogin.textContent, text);
    assert.equal(t.el.nPw1.value, '');
  });
}

test('Reset scheitert: kein anmelden-Aufruf', async () => {
  const t = lade({ reset: async () => { throw Object.assign(new Error('Code falsch'), { code: 400 }); } });
  await absenden(t);
  assert.deepEqual(t.aufrufe.map((a) => a[0]), ['passwortNeu']);
  assert.deepEqual(t.wege, []);
  assert.match(t.el.mPwNeu.textContent, /Code falsch/);
});

test('Reset ok: Chrome-Passwortspeicher bekommt Konto und neues Passwort (nach der Anmeldung, vor dem Weiterleiten)', async () => {
  const t = lade({ speichern: async () => {} });
  await absenden(t);
  assert.deepEqual(t.aufrufe.map((a) => a[0]), ['passwortNeu', 'anmelden', 'store']);
  assert.deepEqual(t.aufrufe[2], ['store', 'tom', 'GeheimNeu1']);
  assert.deepEqual(t.wege, ['/']);
});

test('Passwortspeicher wirft: Anmeldung und Weiterleitung laufen trotzdem', async () => {
  const t = lade({ speichern: async () => { throw new Error('nicht erlaubt'); } });
  await absenden(t);
  assert.deepEqual(t.wege, ['/']);
});

test('Anmeldung scheitert: nichts im Passwortspeicher ablegen', async () => {
  const t = lade({ speichern: async () => {}, anmelden: async () => { throw Object.assign(new Error('x'), { code: 401 }); } });
  await absenden(t);
  assert.ok(!t.aufrufe.some((a) => a[0] === 'store'));
});

test('Formular #fPwNeu hat Benutzerfeld autocomplete=username, Passwortfelder new-password, Formular nicht auf off', () => {
  const html = lies('login.html');
  const form = /<form id="fPwNeu"[^>]*>[\s\S]*?<\/form>/.exec(html)[0];
  assert.match(form, /<form id="fPwNeu" autocomplete="on"/);
  assert.match(form, /<input id="nBenutzer"[^>]*autocomplete="username"/);
  assert.match(form, /<input id="nPw1" type="password" autocomplete="new-password"/);
  assert.match(form, /<input id="nPw2" type="password" autocomplete="new-password"/);
  assert.match(form, /id="nCode"[^>]*autocomplete="one-time-code"/);
});
