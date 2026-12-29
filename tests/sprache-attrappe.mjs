// Small DOM dummy for the language tests (Node built-ins only): nodes, attributes, innerHTML and MutationObserver.
// The parser understands only what the tests need: tags with attributes in quotes, text, empty elements (input, br, img).
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './hilfe.mjs';

const LEER = new Set(['INPUT', 'BR', 'IMG']);
const beobachter = new Set();

function melde(eintrag) {
  for (const b of beobachter) if (b.wurzel.contains(eintrag.target)) { b.liste.push(eintrag); b._plane(); }
}

class Text {
  constructor(text) { this.nodeType = 3; this.parentNode = null; this._wert = text; }
  get nodeValue() { return this._wert; }
  set nodeValue(v) { this._wert = v; melde({ type: 'characterData', target: this }); }
}

class Element {
  constructor(tag) {
    this.nodeType = 1; this.tagName = tag.toUpperCase(); this.parentNode = null; this.childNodes = []; this._attr = new Map(); this.hidden = false; this.lang = '';
    this.dataset = {}; this.style = {};
    const el = this;
    this.classList = {
      _liste: () => el.className.split(/\s+/).filter(Boolean),
      contains: (k) => el.classList._liste().includes(k),
      add: (...k) => { el.className = [...new Set([...el.classList._liste(), ...k])].join(' '); },
      remove: (...k) => { el.className = el.classList._liste().filter((x) => !k.includes(x)).join(' '); },
      toggle: (k, an) => { const hat = el.classList.contains(k); if (an ?? !hat) el.classList.add(k); else el.classList.remove(k); },
    };
  }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this._attr.set('class', String(v)); }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this._attr.set('id', String(v)); }
  get firstChild() { return this.childNodes[0] || null; }
  get parentElement() { return this.parentNode; }
  removeAttribute(n) { this._attr.delete(n); }
  append(...teile) { teile.forEach((k) => this.appendChild(typeof k === 'string' ? new Text(k) : k)); }
  replaceChildren(...teile) { this.childNodes = []; this.append(...teile); }
  focus() {}
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((k) => k !== this); }
  closest() { return null; }
  addEventListener() {}
  removeEventListener() {}
  // Only simple selectors (.class, #id, tag, comma separated), enough for the script tests
  passt(sel) { return sel.split(',').some((x) => { x = x.trim(); return x.startsWith('.') ? this.classList.contains(x.slice(1)) : x.startsWith('#') ? this.getAttribute('id') === x.slice(1) : this.tagName === x.toUpperCase(); }); }
  querySelectorAll(sel) { const r = []; const gehe = (n) => n.childNodes.forEach((k) => { if (k.nodeType === 1) { if (k.passt(sel)) r.push(k); gehe(k); } }); gehe(this); return r; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  set textContent(v) { this.childNodes = []; const t = new Text(String(v)); t.parentNode = this; this.childNodes.push(t); melde({ type: 'childList', target: this, addedNodes: [t] }); }
  getAttribute(n) { return this._attr.has(n) ? this._attr.get(n) : null; }
  hasAttribute(n) { return this._attr.has(n); }
  setAttribute(n, v) { this._attr.set(n, String(v)); melde({ type: 'attributes', target: this, attributeName: n }); }
  contains(k) { for (let n = k; n; n = n.parentNode) if (n === this) return true; return false; }
  appendChild(k) {
    k.parentNode = this; this.childNodes.push(k);
    melde({ type: 'childList', target: this, addedNodes: [k] });
    return k;
  }
  set innerHTML(html) {
    this.childNodes = [];
    const neu = parse(html);
    neu.forEach((k) => { k.parentNode = this; this.childNodes.push(k); });
    melde({ type: 'childList', target: this, addedNodes: neu });
  }
  get textContent() { return this.childNodes.map((k) => (k.nodeType === 3 ? k.nodeValue : k.textContent)).join(''); }
  getElementById(id) { return this.getAttribute('id') === id ? this : this.childNodes.map((k) => k.nodeType === 1 && k.getElementById(id)).find(Boolean) || null; }
}

function parse(html) {
  const wurzel = new Element('div'), stapel = [wurzel];
  for (const m of html.matchAll(/<(\/?)([a-z0-9]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi)) {
    const oben = stapel[stapel.length - 1];
    if (m[4] !== undefined) { const t = new Text(m[4]); t.parentNode = oben; oben.childNodes.push(t); continue; }
    if (m[1]) { stapel.pop(); continue; }
    const el = new Element(m[2]);
    for (const a of m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) el._attr.set(a[1], a[2] ?? '');
    el.parentNode = oben; oben.childNodes.push(el);
    if (!LEER.has(el.tagName)) stapel.push(el);
  }
  return wurzel.childNodes.map((k) => { k.parentNode = null; return k; });
}

class MutationObserver {
  constructor(fn) { this.fn = fn; this.liste = []; this.geplant = false; }
  observe(wurzel) { this.wurzel = wurzel; beobachter.add(this); }
  takeRecords() { const l = this.liste; this.liste = []; return l; }
  _plane() {
    // As in the browser: callback as a microtask after the changes; lists cleared empty call nothing.
    if (this.geplant) return;
    this.geplant = true;
    queueMicrotask(() => { this.geplant = false; const l = this.takeRecords(); if (l.length) this.fn(l, this); });
  }
  disconnect() { beobachter.delete(this); }
}

// opt: { sprachen: ['de-AT'], gespeichert: 'en'|'xx'|null, speicherWirft: false, readyState: 'loading' }
export function seite(opt = {}) {
  const html = new Element('html'), head = new Element('head'), body = new Element('body');
  html.appendChild(head); html.appendChild(body);
  const lauscher = {}, timer = [], ls = { 'tjdarts.sprache': opt.gespeichert ?? null };
  const reload = { n: 0 };
  const localStorage = {
    getItem: (k) => { if (opt.speicherWirft) throw new Error('SecurityError'); return ls[k] ?? null; },
    setItem: (k, v) => { if (opt.speicherWirft) throw new Error('SecurityError'); ls[k] = String(v); },
    removeItem: (k) => { delete ls[k]; },
  };
  const ctx = {
    document: { documentElement: html, querySelectorAll: (selector) => html.querySelectorAll(selector), body, head, createElement: (t) => new Element(t), createElementNS: (ns, t) => new Element(t), getElementById: (id) => html.getElementById(id),
      addEventListener: (t, f) => (lauscher[t] ||= []).push(f), removeEventListener() {}, readyState: opt.readyState || 'loading', activeElement: null, contains: (k) => html.contains(k) },
    navigator: { languages: opt.sprachen || ['en-US'], language: (opt.sprachen || ['en-US'])[0] },
    localStorage, location: { reload: () => { reload.n++; }, origin: 'https://darts.test', host: 'darts.test', protocol: 'https:' },
    setInterval: () => 1, clearInterval() {}, clearTimeout() {}, AbortController,
    setTimeout: (f, ms) => { timer.push({ f, ms }); return timer.length; },
    MutationObserver, Intl, Date, Object, Array, WeakMap, String, Number, console,
  };
  ctx.Dialog = { oeffnen() {}, schliessen() {} };   // assets/dialog-baustein.js is not loaded in this fake page
  ctx.window = ctx;
  vm.createContext(ctx);
  const laden = (datei) => vm.runInContext(readFileSync(join(REPO, 'assets', datei), 'utf8'), ctx);
  return {
    ctx, html, body, laden, ls, reload, timer,
    sprache: () => ctx.window.Sprache,
    domGeladen: () => (lauscher.DOMContentLoaded || []).forEach((f) => f()),
    mikro: async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); },
    html_: (s) => { body.innerHTML = s; return body; },
  };
}
