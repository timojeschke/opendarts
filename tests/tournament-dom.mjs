// The tournament page in a vm with just enough of a DOM: the real kernel and scripts, a fake localStorage.
import assert from 'node:assert/strict';
import { fakeStorage, loadWindow, plain } from './tournament-page-helper.mjs';

export const SCRIPTS = ['store', 'view', 'panels', 'menu', 'winner', 'earlier', 'setup', 'page'].map((f) => 'assets/tournament-' + f + '.js');
export const SLOT = 'od-tournament-v1';
export const DRAFT = 'od-tournament-draft-v1';

// A tree, classes, text, the handlers the scripts set
class Node {
  constructor(tagName) {
    Object.assign(this, { tagName, nodes: [], className: '', attributes: {}, dataset: {}, style: { setProperty() {} }, hidden: false, value: '', parent: null });
  }
  get classList() {
    const list = () => this.className.split(' ').filter(Boolean);
    const set = (c, on) => { this.className = list().filter((x) => x !== c).concat(on ? [c] : []).join(' '); };
    return { contains: (c) => list().includes(c), add: (c) => set(c, true), remove: (c) => set(c, false), toggle: (c, on) => set(c, on) };
  }
  get textContent() { return this.nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join(''); }
  set textContent(text) { this.nodes = [String(text)]; }
  adopt(nodes) {
    for (const n of nodes) {
      if (typeof n === 'string') continue;
      if (n.parent) n.parent.nodes = n.parent.nodes.filter((other) => other !== n);
      n.parent = this;
    }
    return nodes;
  }
  // Adopted first: that takes a child already here out of the list
  append(...nodes) { const added = this.adopt(nodes); this.nodes.push(...added); }
  prepend(...nodes) { const added = this.adopt(nodes); this.nodes.unshift(...added); }
  replaceChildren(...nodes) { this.nodes = []; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  focus() { Node.focused = this; }
  // On the screen: still a child of its parents, up to the page or the body
  get isConnected() {
    if (this.tagName === 'main' || this.tagName === 'body') return true;
    return !!this.parent && this.parent.nodes.includes(this) && this.parent.isConnected;
  }
  getClientRects() { return this.isConnected ? [{}] : []; }
  // The selectors the page asks for: "button", "[inert]" and an overlay that is not open, and lists of them
  matches(selector) {
    if (selector === '[inert]') return 'inert' in this.attributes;
    if (selector === '.schleier') return this.classList.contains('schleier');
    if (selector === '.schleier:not(.an)') return this.classList.contains('schleier') && !this.classList.contains('an');
    return this.tagName === selector;
  }
  closest(list) {
    if (list.split(',').some((selector) => this.matches(selector))) return this;
    return this.parent && this.parent.closest(list);
  }
  all(test) { return this.nodes.filter((n) => typeof n !== 'string').flatMap((n) => (test(n) ? [n] : []).concat(n.all(test))); }
  // Selectors as used by the scripts and tests: ".a", "tag" and lists of them
  querySelectorAll(selector) {
    const parts = selector.split(',').map((s) => s.trim().split(' ').pop());
    return this.all((n) => parts.some((p) => (p[0] === '.' ? n.classList.contains(p.slice(1)) : n.tagName === p)));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

// visit() is the address bar: a call of the hash from outside, reported like the back button
function fakeHistory(location, listeners) {
  const stack = [{ state: null, hash: location.hash }];
  let at = 0;
  const move = (to) => { at = to; location.hash = stack[at].hash; listeners.popstate(); };
  const entry = (state, url) => ({ state, hash: url.includes('#') ? url.slice(url.indexOf('#')) : '' });
  const history = {
    get state() { return stack[at].state; },
    get length() { return stack.length; },
    pushState(state, title, url) { stack.splice(++at, stack.length, entry(state, url)); location.hash = stack[at].hash; },
    replaceState(state, title, url) { stack[at] = entry(state, url); location.hash = stack[at].hash; },
    back() { if (at > 0) move(at - 1); },
    forward() { if (at < stack.length - 1) move(at + 1); },
  };
  const visit = (hash) => { stack.splice(++at, stack.length, { state: null, hash }); move(at); };
  return { history, visit };
}

/* state/stats/title: a stored tournament; wide: the board layout applies; extra: further globals of the page
   (navigator members under extra.navigator). */
export function open({ state, stats = {}, title, storage = fakeStorage(), standalone, wide = false, extra = {}, hash = '' } = {}) {
  const main = new Node('main'), menu = new Node('button'), body = new Node('body');
  if (state) storage.data[SLOT] = JSON.stringify({ state, stats, title });
  const location = { protocol: 'https:', href: '', pathname: '/turnier', search: '', hash };
  const root = new Node('html');
  const size = { wide }, listeners = {}, made = [];
  const { history, visit } = fakeHistory(location, listeners);
  const createElement = (tag) => {
    const el = new Node(tag);
    made.push(el);
    return extra.element ? extra.element(el) || el : el;
  };
  const window = loadWindow(SCRIPTS.slice(0, 1), { storage, extra: { location } });
  // Timers run only when a test lets the time pass
  const timers = new Map();
  let ticks = 0;
  const elapse = (ms) => {
    for (const [id, [delay, fire]] of [...timers]) if (delay <= ms && timers.delete(id)) fire();
  };
  const globals = {
    ...extra,
    setTimeout: (fn, ms) => { timers.set(++ticks, [ms, fn]); return ticks; },
    clearTimeout: (id) => { timers.delete(id); },
    location, history, navigator: { standalone, ...extra.navigator },
    document: { documentElement: root, createElement, getElementById: (id) => ({ cup: main, cupMenu: menu }[id]),
      fonts: extra.fonts || { load: async () => [], ready: new Promise(() => {}), addEventListener() {} } },
    matchMedia: () => ({ matches: size.wide }), getComputedStyle: () => ({ getPropertyValue: () => '', fontSize: '' }),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    Dialog: { oeffnen: (overlay) => { body.append(overlay); overlay.classList.add('an'); }, schliessen: (overlay) => { body.nodes = body.nodes.filter((n) => n !== overlay); } },
  };
  const page = loadWindow(SCRIPTS, { storage, extra: { ...globals, console: window.console } });
  const press = (from, label) => {
    const found = from.all((n) => n.tagName === 'button' && (n.textContent === label || n.attributes['aria-label'] === label))[0];
    assert.ok(found, 'button ' + label);
    assert.ok(!found.disabled, 'button is disabled: ' + label);
    return found.onclick();
  };
  const field = () => main.querySelector('.cup-input');
  return {
    main, menu, body, root, location, history, visit, elapse, timers, storage, listeners, made, size, window: page, Tournament: page.Tournament,
    pressButton: (label) => press(main, label),
    dialog: (label) => press(body, label),
    openMenu: () => menu.onclick(),
    message: () => body.querySelector('.cup-message').textContent,
    stored: () => JSON.parse(storage.data[SLOT]).state,
    saved: () => JSON.parse(storage.data[SLOT]),
    draft: () => JSON.parse(storage.data[DRAFT]),
    text: (selector) => main.querySelectorAll(selector).map((n) => n.textContent),
    buttons: (from = main) => from.querySelectorAll('button').map((n) => n.textContent),
    focused: () => Node.focused,
    field,
    // Types a name into the setup and presses Enter
    enter: (name) => {
      field().value = name;
      main.querySelector('form').onsubmit({ preventDefault() {} });
    },
  };
}

export const kernel = loadWindow([]).Tournament;
export const create = (names, options = {}) => plain(kernel.create({ names, format: 'league', legsToWin: 1, ...options }));

// Plays every match the kernel offers, the first player of the match winning, one minute each
export function playOut(state, from = 1000000) {
  let now = from, next = state;
  for (let proposal = kernel.nextMatches(next)[0]; proposal; proposal = kernel.nextMatches(next)[0]) {
    const match = next.matches.find((m) => m.id === proposal.matchId);
    next = kernel.start(next, proposal, now);
    next = kernel.finish(next, proposal.matchId, [match.legsToWin, 0], now += 60000);
  }
  return plain(next);
}
