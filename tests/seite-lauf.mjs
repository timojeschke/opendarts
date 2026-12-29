// Loads the real script of 61.html/121.html into a VM with a dummy DOM so that flows (throws, pulling, attempt change) run.
// Node built-ins only. Elements are proxies: unknown properties are callable and again return a dummy.
import vm from 'node:vm';
import { lies, inlineSkripte } from './hilfe.mjs';
import { SpracheDe } from './sprache-de.mjs';

export function element(speicher = {}) {
  const klassen = new Set();
  const basis = function () {};
  const p = new Proxy(basis, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k in speicher) return speicher[k];
      if (k === 'classList') return { add: (...a) => a.forEach((x) => klassen.add(x)), remove: (...a) => a.forEach((x) => klassen.delete(x)), contains: (x) => klassen.has(x), toggle: (x, an) => { (an === undefined ? !klassen.has(x) : an) ? klassen.add(x) : klassen.delete(x); } };
      if (k === 'style') return { setProperty() {} };
      if (k === 'dataset') return {};
      if (['hidden', 'disabled', 'checked'].includes(k)) return false;
      if (['textContent', 'innerHTML', 'value', 'id', 'className'].includes(k)) return '';
      if (['offsetWidth', 'offsetHeight', 'length'].includes(k)) return 0;
      if (k === 'querySelectorAll') return () => [];
      if (k === 'querySelector' || k === 'closest' || k === 'parentNode') return () => element();
      return element();
    },
    set(_, k, v) { speicher[k] = v; return true; },
    apply() { return element(); },
  });
  return p;
}

// opt: { pfad:'/61', suche:'', speicher:{...localStorage}, datei:'61.html', vorher: (fenster) => {} }
// ende: own text for the names handed out as T (pages other than 61/121); elemente: preset dummies per id
// fenster: additional properties in the page window (e.g. a CALLER dummy that counts every sage())
export function ladeSeite({ datei = '61.html', pfad = '/61', suche = '', speicher = {}, mitKonto = true, ende: eigenesEnde = null, elemente: vorbelegt = {}, vorher = null, fenster: extra = {} } = {}) {
  const html = lies(datei);
  const ls = { ...speicher };
  // The statistics are hidden at start (hidden), otherwise the guard "statistics open" would stop every throw
  const elemente = { stat: element({ hidden: true }), ...vorbelegt };
  const lauscher = {};   // document.addEventListener(typ, fn): for key presses in the test (taste)
  const eigenschaften = {};   // Eigenschaften je Element (onclick usw.): klick(id)
  const timer = [];
  const fenster = {
    addEventListener() {}, removeEventListener() {}, localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } },
  };
  const docBasis = { readyState: 'complete', addEventListener(typ, fn) { (lauscher[typ] ||= []).push(fn); }, body: element(), head: element(), documentElement: element(),
    getElementById: (id) => (elemente[id] ||= element((eigenschaften[id] = {}))), querySelector: () => element(), querySelectorAll: () => [], createElement: () => element(), createTextNode: () => element() };
  const doc = new Proxy(docBasis, { get: (o, k) => (k in o ? o[k] : (...a) => element()) });
  const ctx = {
    window: fenster, document: doc, Sprache: SpracheDe, location: { protocol: 'https:', pathname: pfad, search: suche, href: '' }, localStorage: fenster.localStorage,
    URLSearchParams, console, Math, JSON, Date, Promise, Number, String, Array, Object, Set, Map, Symbol, Infinity, NaN, parseInt, parseFloat, isFinite, isNaN,
    crypto: {}, navigator: { userAgent: 'test', maxTouchPoints: 0 }, matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame: () => 0,
    setTimeout: (f, ms) => { timer.push({ f, ms }); return timer.length; }, clearTimeout(id) { if (timer[id - 1]) timer[id - 1].aus = true; }, setInterval: () => 0, clearInterval() {},
    fetch: async () => ({ ok: false, status: 404, json: async () => ({}), headers: { get: () => '' } }), AbortController: class { signal = {}; abort() {} },
    performance: { getEntriesByType: () => [{ type: 'reload' }], now: () => 0 },   // how the page was opened; tests that open it anew say 'navigate' via fenster
    WebSocket: class { close() {} }, speechSynthesis: undefined, innerWidth: 1280, innerHeight: 720, getComputedStyle: () => ({ getPropertyValue: () => '' }),
    MutationObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} }, Element: { prototype: {} }, HTMLElement: { prototype: {} }, AudioContext: undefined, webkitAudioContext: undefined, Audio: class { play() { return Promise.resolve(); } }, Image: class {}, Event: class {}, CustomEvent: class {},
  };
  fenster.window = fenster;
  Object.assign(ctx, extra);
  for (const k of Object.keys(ctx)) fenster[k] = ctx[k];
  fenster.window = fenster;
  vm.createContext(fenster);
  if (mitKonto) vm.runInContext(lies('assets/konto.js'), fenster, { filename: 'assets/konto.js' });
  else fenster.Konto = new Proxy({}, { get: (_, k) => (k === 'aktiv' ? false : (...a) => (k === 'ich' || k === 'profil' ? Promise.resolve(null) : undefined)) });
  fenster.EFX = undefined;
  if (vorher) vorher(fenster);   // e.g. load further scripts (assets/erkennung.js) before the page script
  const code = inlineSkripte(html).map((s) => s.code).join('\n');
  // Top-level let/const are not reachable via fenster in the script scope: hand out the needed names at the end.
  const ende = `\n;globalThis.__T={ get G(){return G}, set G(v){G=v}, get EINST(){return EINST}, dart, spiel, dartsMax, nochMoeglich, bmZustand, bmUebernehmen, frageOk, aufnahmeEnde, ergebnis, korrigieren, get gesperrt(){return gesperrt}, set kamWuerfe(v){kamWuerfe=v}, get kamWuerfe(){return kamWuerfe}, get wartenAufZiehen(){return wartenAufZiehen}, set wartenAufZiehen(v){wartenAufZiehen=v}, MIN_DARTS, feldAusBM, kameraAktiv, get boardDa(){return boardDa}, set boardDa(v){boardDa=v}, get runde(){return runde}, set runde(v){runde=v}, teamCp, sitzung };`;
  vm.runInContext(code + (eigenesEnde || ende), fenster, { filename: datei });
  // Key press as in the browser: all keydown listeners of the page, target is the page body
  const taste = (key) => { const e = { key, target: { tagName: 'BODY' }, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }; for (const fn of lauscher.keydown || []) fn(e); };
  // Click on a button whose onclick the page has set (btnMiss, btnNext, btnUndo)
  const klick = (id) => { const f = eigenschaften[id] && eigenschaften[id].onclick; if (typeof f === 'function') f({ target: element(), clientX: 0, clientY: 0 }); return typeof f === 'function'; };
  return { T: fenster.__T, ls, timer, fenster, elemente, taste, klick, eigenschaften };
}
