// The tournament page in a vm with just enough of a DOM: the real kernel and scripts, a fake localStorage.
import assert from 'node:assert/strict';
import { fakeStorage, loadWindow, plain } from './tournament-page-helper.mjs';

export const SCRIPTS = ['store', 'view', 'menu', 'setup', 'winner', 'page'].map((f) => 'assets/tournament-' + f + '.js');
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
  append(...nodes) { this.nodes.push(...this.adopt(nodes)); }
  prepend(...nodes) { this.nodes.unshift(...this.adopt(nodes)); }
  replaceChildren(...nodes) { this.nodes = []; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  focus() { Node.focused = this; }
  all(test) { return this.nodes.filter((n) => typeof n !== 'string').flatMap((n) => (test(n) ? [n] : []).concat(n.all(test))); }
  // Selectors as used by the scripts and tests: ".a", "tag" and lists of them
  querySelectorAll(selector) {
    const parts = selector.split(',').map((s) => s.trim().split(' ').pop());
    return this.all((n) => parts.some((p) => (p[0] === '.' ? n.classList.contains(p.slice(1)) : n.tagName === p)));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

/* state/stats/title: a stored tournament; wide: the board layout applies; extra: further globals of the page
   (navigator members under extra.navigator). */
export function open({ state, stats = {}, title, storage = fakeStorage(), standalone, wide = false, extra = {} } = {}) {
  const main = new Node('main'), menu = new Node('button'), body = new Node('body');
  if (state) storage.data[SLOT] = JSON.stringify({ state, stats, title });
  const location = { protocol: 'https:', href: '' };
  const root = new Node('html');
  const size = { wide }, listeners = {}, made = [];
  const createElement = (tag) => {
    const el = new Node(tag);
    made.push(el);
    return extra.element ? extra.element(el) || el : el;
  };
  const window = loadWindow(SCRIPTS.slice(0, 1), { storage, extra: { location } });
  const globals = {
    ...extra,
    location, navigator: { standalone, ...extra.navigator },
    document: { documentElement: root, createElement, getElementById: (id) => ({ cup: main, cupMenu: menu }[id]),
      fonts: extra.fonts || { load: async () => [], ready: new Promise(() => {}) } },
    matchMedia: () => ({ matches: size.wide }), getComputedStyle: () => ({ getPropertyValue: () => '', fontSize: '' }),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    Dialog: { oeffnen: (overlay) => body.append(overlay), schliessen: (overlay) => { body.nodes = body.nodes.filter((n) => n !== overlay); } },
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
    main, menu, body, root, location, storage, listeners, made, size, window: page, Tournament: page.Tournament,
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
