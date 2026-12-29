// The real x01 page with the real assets/online.js in the stub DOM, with a clock the test sets and a transport the test controls.
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

export const settle = () => new Promise(setImmediate);

// Timers that only run when the test lets the time pass. idle: resolves once nothing is on its way outside the page.
export function testClock(idle = async () => {}) {
  let now = 0, last = 0;
  const due = new Map();
  const quiet = async () => { for (let i = 0; i < 3; i++) { await settle(); await idle(); } };
  return {
    setTimeout: (f, ms) => { due.set(++last, { f, at: now + (ms || 0) }); return last; },
    clearTimeout: (id) => { due.delete(id); },
    get now() { return now; },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await quiet();
        let next = null;
        for (const [id, t] of due) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        due.delete(next[0]); now = next[1].at; next[1].f();
      }
      now = end;
      await quiet();
    },
  };
}

// fetch: the transport of the page. storage: its localStorage. random: its Math.random, for a run that repeats exactly. Returns the page plus join(), the text and the classes of the connection display.
export function onlinePage({ id, clock, fetch, storage = {}, end, random = Math.random }) {
  const load = [], display = {}, divs = [];
  const PageMath = Object.assign(Object.create(Math), { random });
  // the page reads the time of the test clock
  const PageDate = class extends Date { static now() { return clock.now; } };
  const page = ladeSeite({ datei: 'x01.html', pfad: '/x01', suche: `?online=${id}`, speicher: storage, ende: end,
    elemente: { stat: element({ hidden: true }) },
    fenster: { fetch, AbortController, Date: PageDate, Math: PageMath, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, CALLER: { sage() {}, einbauen() {} } },
    vorher: (f) => {
      vm.runInContext(lies('assets/online.js'), f, { filename: 'assets/online.js' });
      f.addEventListener = (type, fn) => { if (type === 'load') load.push(fn); };
      // the connection display is the only element whose span the page writes to
      const create = f.document.createElement;
      f.document.createElement = (tag) => {
        if (tag !== 'div') return create(tag);
        const div = element({ querySelector: () => element(display) });
        divs.push(div);
        return div;
      };
    } });
  return { ...page, connection: () => display.textContent, connectionClasses: () => divs.find((div) => div.id === 'onlStatus').className.split(' '), join: async () => { load.forEach((fn) => fn()); await clock.advance(0); } };
}
