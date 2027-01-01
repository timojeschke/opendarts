// Runs assets/seite-login.js against a small DOM, for the tests of login.html.
import vm from 'node:vm';
import { liesRoh } from './hilfe.mjs';

export const submit = { preventDefault() {} };
export const ACCOUNT = { person: 'Erika Beispiel', mail: 'erika@example.org', phrase: 'eight-or-more' };

// Runs the page script against a small DOM. `address` is the part after /login.
export function openLogin(address) {
  const elements = {}, calls = [], listeners = {}, clock = { now: 0, tick: null };
  let written = '';
  const url = new URL('/login' + address, 'http://localhost');
  const element = (id) => {
    const classes = new Set(), attributes = {};
    return { id, hidden: false, value: '', textContent: '', innerHTML: '', dataset: {}, children: [],
      classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name),
        toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
      getAttribute: (name) => attributes[name] ?? null, setAttribute(name, text) { attributes[name] = text; }, removeAttribute(name) { delete attributes[name]; },
      focus() { page.focused = id; }, addEventListener() {}, append() {}, closest: () => element('row'), querySelector: () => element('part'), querySelectorAll() { return this.children; } };
  };
  const byId = (id) => (elements[id] ||= element(id));
  byId('reiter').children = ['#anmelden', '#registrieren'].map((hash) => Object.assign(element(hash), { hash }));
  byId('sprachen').children = ['de', 'en'].map((code) => Object.assign(element(code), { dataset: { sprache: code } }));
  const location = { get hash() { return url.hash; }, set hash(view) { url.hash = view; queueMicrotask(() => listeners.hashchange?.()); }, get search() { return url.search; }, pathname: url.pathname, replace(target) { calls.push(['left', target]); } };
  const history = { pushState(state, title, target) { url.hash = target; }, replaceState(state, title, target) { const next = new URL(target, url); url.search = next.search; url.hash = next.hash; written = target.slice(url.pathname.length); } };
  const context = { document: { getElementById: byId, createElement: element, addEventListener() {} }, location, history, URLSearchParams, console, setTimeout() {}, requestAnimationFrame() {},
    Date: class extends Date { static now() { return clock.now; } }, setInterval(run) { clock.tick = run; return 1; }, clearInterval() { clock.tick = null; },
    sessionStorage: { getItem: () => null, setItem: (key, text) => calls.push(['stored', key, text]), removeItem() {} }, localStorage: { getItem: () => null, setItem: (key, text) => calls.push(['stored', key, text]) },
    addEventListener: (name, run) => { listeners[name] = run; },
    Konto: { ich: async () => null, sicheresZiel: (target) => target, captchaVorbereiten() {}, registrieren: async (entry) => { calls.push(['register', { ...entry }]); if (page.refuse) throw page.refuse; },
      registrierungBestaetigen: async (...entry) => { calls.push(['confirm', ...entry]); if (page.refuse) throw page.refuse; }, einladungPruefen: async () => ({}), spracheSpeichern: (code) => calls.push(['account', code]) },
    Sprache: { aktuell: 'de', t: (text, values = {}) => text.replace(/\{(\w+)\}/g, (_, name) => values[name]), setze: (code) => calls.push(['reload', code, written]) } };
  context.window = context;
  const page = { byId, calls, location, refuse: null, focused: null, choose: (code) => byId('sprachen').children.find((button) => button.dataset.sprache === code).onclick(),
    pass(seconds) { clock.now += seconds * 1000; clock.tick?.(); } };
  vm.runInNewContext(liesRoh('assets/seite-login.js'), context);
  return page;
}

// Follows a link to a view. As in a browser the page hears of the new address only after the running code has ended.
export async function follow(page, view) {
  page.location.hash = view;
  await Promise.resolve();
}

// Fills in the sign-up form and requests the code.
export async function register(page, mail = ACCOUNT.mail) {
  await follow(page, 'registrieren');
  page.byId('rName').value = ACCOUNT.person;
  page.byId('rMail').value = mail;
  await page.byId('fReg').onsubmit(submit);
}
