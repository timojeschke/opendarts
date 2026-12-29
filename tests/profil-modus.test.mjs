// Profile: one choice of game mode drives every request of the statistics tab (501 preselected), tabs remember themselves in the address.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, funktion, konstante, lies } from './hilfe.mjs';
import { SpracheDe as Sprache } from './sprache-de.mjs';

const seite = lies('profil.html');
const skripte = inlineSkripte(seite).map((s) => s.code);
const statistik = skripte.find((c) => c.includes('function kartenWerte'));
const reiter = skripte.find((c) => c.includes('function reiterZeigen'));
const fluss = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function baue({ ablage = {}, antwort } = {}) {
  const el = {};
  const $ = (id) => (el[id] ||= { hidden: false, textContent: '', value: '', setAttribute() {}, removeAttribute() {} });
  const speicher = new Map(Object.entries(ablage));
  const aufrufe = [], gezeigt = [], fehler = [];
  const ruf = (art) => async (p) => { const wahl = JSON.parse(JSON.stringify(p)); aufrufe.push([art, wahl]); return antwort ? antwort(art, wahl) : { gesamt: { spiele: 1 }, spiele: [] }; };
  const ctx = {
    $, Sprache, Date, JSON, Promise, Object, String,
    SPIELE: { x01: 'X01', cricket: 'Cricket', '121': '121', random: 'Random', t20: 'T20' }, spielName: (k) => String(k),
    localStorage: { getItem: (k) => (speicher.has(k) ? speicher.get(k) : null), setItem: (k, v) => speicher.set(k, String(v)) },
    Konto: { statistik: ruf('statistik'), spiele: ruf('spiele'), wuerfe: ruf('wuerfe'), loginLink: () => '/login' },
    Zustand: { fehler: (box, o) => fehler.push(o) },
    leerZeigen: () => gezeigt.push('leer'), statistikZeigen: (st) => gezeigt.push(st.marke || 'figures'), wahlZeigen() {},
  };
  vm.createContext(ctx);
  const kopf = statistik.slice(statistik.indexOf('const CHIPS='), statistik.indexOf('function modusName('));
  const code = `${kopf}
${statistik.includes('function lokalerTag(') ? funktion(statistik, 'lokalerTag') : ''}
${['grenzen', 'param', 'merken', 'erinnern', 'modusWaehlen'].map((n) => funktion(statistik, n)).join('\n')}
async ${funktion(statistik, 'laden')}
({ erinnern, laden, modusWaehlen, param, jetzt: () => modus })`;
  return { el, $, aufrufe, gezeigt, fehler, speicher, ...vm.runInContext(code, ctx, { filename: 'seite-profil-statistik.js' }) };
}
const arten = (aufrufe) => aufrufe.map((a) => a[0]).sort();

test('501 is preselected and sent as startwert with all three queries', async () => {
  assert.match(seite, /data-m="x01:501" aria-pressed="true"/);
  assert.equal([...seite.matchAll(/data-m="[^"]*" aria-pressed="true"/g)].length, 1);
  const t = baue();
  await t.laden();
  assert.deepEqual(arten(t.aufrufe), ['spiele', 'statistik', 'wuerfe']);
  for (const [art, p] of t.aufrufe) {
    assert.equal(p.startwert, '501', art);
    assert.equal(p.spiel, undefined, art);
  }
});

test('changing the mode changes the figures and the throws query alike', async () => {
  const t = baue();
  t.modusWaehlen('x01:301'); await fluss();
  assert.deepEqual(t.aufrufe.map((a) => a[1].startwert), ['301', '301', '301']);
  t.aufrufe.length = 0;
  t.modusWaehlen('cricket'); await fluss();
  for (const [art, p] of t.aufrufe) {
    assert.equal(p.spiel, 'cricket', art);
    assert.equal(p.startwert, undefined, art);
  }
  assert.equal(t.aufrufe.find((a) => a[0] === 'wuerfe')[1].limit, 20000);
  t.aufrufe.length = 0;
  t.modusWaehlen(''); await fluss();   // all games: neither parameter, and no throws because there is no mixed heatmap
  assert.deepEqual(arten(t.aufrufe), ['spiele', 'statistik']);
  for (const [, p] of t.aufrufe) assert.equal(p.spiel === undefined && p.startwert === undefined, true);
});

test('an "all games" choice stored by the old filter does not override 501, the new one is remembered', () => {
  const alt = baue({ ablage: { 'tjkonto.profilfilter': JSON.stringify({ zeitraum: 'alles', spiel: '' }) } });
  alt.erinnern();
  assert.equal(alt.jetzt(), 'x01:501');
  const erst = baue();
  erst.modusWaehlen('cricket');
  const dann = baue({ ablage: Object.fromEntries(erst.speicher) });
  dann.erinnern();
  assert.equal(dann.jetzt(), 'cricket');
  const kaputt = baue({ ablage: { 'tjkonto.statwahl': '{"modus":"<img>"}' } });
  kaputt.erinnern();
  assert.equal(kaputt.jetzt(), 'x01:501', 'unknown stored mode is ignored');
});

test('a slow answer for the previous mode never replaces the figures of the current one', async () => {
  let frei;
  const langsam = new Promise((r) => { frei = r; });
  const t = baue({ antwort: async (art, p) => { if (p.startwert === '501') await langsam; return { gesamt: { spiele: 1 }, marke: p.startwert }; } });
  const erster = t.laden();
  t.modusWaehlen('x01:301'); await fluss();
  frei(); await erster; await fluss();
  assert.deepEqual(t.gezeigt, ['301']);
});

test('no game in the mode shows the empty card, a failed load hides the figures of the previous choice', async () => {
  const leer = baue({ antwort: () => ({ gesamt: { spiele: 0 } }) });
  await leer.laden();
  assert.deepEqual(leer.gezeigt, ['leer']);
  assert.equal(leer.el.statInhalt.hidden, true);
  assert.equal(leer.el.statLeer.hidden, false);
  const weg = baue({ antwort: () => { throw Object.assign(new Error('net'), { code: 0 }); } });
  await weg.laden();
  assert.equal(weg.el.statInhalt.hidden, true);
  assert.equal(weg.el.statLeer.hidden, true);
  assert.equal(weg.fehler.length, 1);
  assert.equal(typeof weg.fehler[0].erneut, 'function');
});

test('tabs are read from the address, an invitation token is never taken for a tab', () => {
  const lese = vm.runInContext(`${konstante(reiter.replace(/(const reiterAusHash=[^\n]*?)\s*\/\/[^\n]*/, '$1'), 'reiterAusHash')}\nreiterAusHash`, vm.createContext({}));
  for (const name of ['statistik', 'abzeichen', 'freunde', 'einstellungen']) {
    assert.equal(lese('#' + name), name);
    assert.match(seite, new RegExp(`role="tab"[^>]*id="tab-${name}"|id="tab-${name}"[^>]*role="tab"`), name);
  }
  assert.equal(lese('#freund=' + 'a'.repeat(32)), '');
  assert.equal(lese('#freunde&x=1'), '');
  assert.equal(lese(''), '');
});

// MEHR LADEN against the real handler: answers of the games list can be held back
function mehrSeiten({ halte = () => false } = {}) {
  const el = {}, offsets = [], gezeigt = [], offene = [];
  const $ = (id) => (el[id] ||= { hidden: false, disabled: false, textContent: '', value: '', setAttribute() {}, removeAttribute() {} });
  const antwort = (art, p) => (art === 'spiele' ? { spiele: [p.offset || 0] } : { gesamt: { spiele: 1 } });
  const ruf = (art) => (p) => {
    if (art === 'spiele' && p.offset) offsets.push(p.offset);
    if (!halte(art, p)) return Promise.resolve(antwort(art, p));
    return new Promise((ok, nein) => offene.push({ ok: () => ok(antwort(art, p)), nein }));
  };
  const ctx = {
    $, Sprache, Date, JSON, Promise, Object, String, document: { getElementById: $ },
    SPIELE: { x01: 'X01' }, localStorage: { getItem: () => null, setItem() {} },
    Konto: { statistik: ruf('statistik'), spiele: ruf('spiele'), wuerfe: ruf('wuerfe') }, Zustand: { fehler() {} },
    leerZeigen() {}, wahlZeigen() {}, statistikZeigen: () => gezeigt.push('list'), spieleZeigen: (liste) => gezeigt.push(...liste),
  };
  vm.createContext(ctx);
  const code = `${statistik.slice(statistik.indexOf('const CHIPS='), statistik.indexOf('function modusName('))}
${statistik.includes('function lokalerTag(') ? funktion(statistik, 'lokalerTag') : ''}
${['grenzen', 'param', 'merken', 'modusWaehlen'].map((n) => funktion(statistik, n)).join('\n')}
async ${funktion(statistik, 'laden')}
${statistik.slice(statistik.indexOf("document.getElementById('mehr').onclick"), statistik.indexOf("document.getElementById('spiele').onclick"))}
({ laden, modusWaehlen })`;
  const t = vm.runInContext(code, ctx, { filename: 'seite-profil-statistik.js' });
  return { ...t, knopf: $('mehr'), mehr: () => $('mehr').onclick(), offsets, gezeigt, offene };
}

test('more games: a double click loads one page, the next click the page after it', async () => {
  const t = mehrSeiten({ halte: (art, p) => p.offset === 20 });
  await t.laden();
  const eins = t.mehr(), zwei = t.mehr();
  assert.equal(t.knopf.disabled, true);
  t.offene.forEach((o) => o['ok']()); await eins; await zwei;
  assert.equal(t.knopf.disabled, false);
  await t.mehr();
  assert.deepEqual(t.offsets, [20, 40]);
  assert.deepEqual(t.gezeigt, ['list', 20, 40]);
});

test('more games: a failed page is asked for again, none is skipped', async () => {
  const t = mehrSeiten({ halte: (art, p) => p.offset > 0 });
  await t.laden();
  const fehl = t.mehr();
  assert.equal(t.knopf.disabled, true);
  t.offene[0].nein(new Error('netz')); await fehl;
  assert.equal(t.knopf.disabled, false);
  const neu = t.mehr();
  t.offene[1].ok(); await neu;
  assert.deepEqual(t.offsets, [20, 20]);
});

test('more games while the mode changes: locked until the new list is there, then page two', async () => {
  let halten = false;
  const t = mehrSeiten({ halte: (art) => halten && art === 'spiele' });
  await t.laden();
  halten = true;
  const alt = t.mehr();
  t.modusWaehlen('cricket'); await fluss();
  assert.equal(t.knopf.disabled, true, 'the old list is still on screen');
  await Promise.race([t.mehr(), fluss()]);
  assert.equal(t.offsets.length, 1, 'no page for a list that is about to be replaced');
  t.offene[0].ok(); await alt;
  assert.equal(t.knopf.disabled, true, 'the outdated page does not unlock');
  t.offene[1].ok(); await fluss();
  assert.equal(t.knopf.disabled, false);
  halten = false;
  await t.mehr();
  assert.deepEqual(t.offsets, [20, 20]);
  assert.deepEqual(t.gezeigt, ['list', 'list', 20]);
});

test('the suggested period and the period filter use the local calendar day, not the UTC day', () => {
  const zone = process.env['TZ'];
  process.env['TZ'] = 'Europe/Berlin';
  try {
    class Half extends Date { constructor(...a) { super(...(a.length ? a : [2031, 2, 1, 0, 30])); } }   // just after midnight on the first of a month: still the month before in UTC
    const el = {};
    const ctx = { $: (id) => (el[id] ||= { value: '' }), Date: Half, String, Object, wahlZeigen() {}, merken() {}, laden() {} };
    vm.createContext(ctx);
    const tag = statistik.includes('function lokalerTag(') ? funktion(statistik, 'lokalerTag') : '';
    const t = vm.runInContext(`let zeitraum='30';\n${tag}\n${funktion(statistik, 'grenzen')}\n${funktion(statistik, 'zeitraumWaehlen')}\n({ grenzen, zeitraumWaehlen })`, ctx);
    t.zeitraumWaehlen('bereich');
    assert.deepEqual([el.dVon.value, el.dBis.value], ['2031-01-31', '2031-03-01']);
    t.zeitraumWaehlen('heute');
    assert.deepEqual({ ...t.grenzen() }, { von: '2031-03-01', bis: '2031-03-01' });
  } finally {
    if (zone === undefined) delete process.env['TZ']; else process.env['TZ'] = zone;
  }
});

test('heatmap and fields belong to one mode: hidden for all games, back for the next mode', () => {
  const el = {};
  const $ = (id) => (el[id] ||= { hidden: false, textContent: '' });
  const nothing = () => {};
  const ctx = vm.createContext({ $, Sprache, modus: '', spielKey: (m) => m, modusName: (m) => m || 'Alle Spiele', zahlenZeigen: nothing, heatmap: nothing, felderZeigen: nothing,
    baenderZeigen: nothing, aufnahmenCountdown: nothing, kurveZeigen: nothing, jeZeigen: nothing, spieleZeigen: nothing });
  vm.runInContext(funktion(statistik, 'statistikZeigen'), ctx);
  ctx.statistikZeigen({}, [], {});
  assert.deepEqual([el.jeModus.hidden, el.abJe.hidden], [true, false]);
  ctx.modus = 'cricket';
  ctx.statistikZeigen({}, [], {});
  assert.deepEqual([el.jeModus.hidden, el.abJe.hidden], [false, true]);
});

test('Escape closes an open menu even when a click on its edge took the focus away', () => {
  const listeners = { document: {}, panel: {} };
  const attrs = {}, panel = { hidden: true, children: [], textContent: '', append(b) { this.children.push(b); }, appendChild(b) { this.children.push(b); },
    get firstChild() { return this.children[0]; }, querySelector: () => null, contains: () => false, addEventListener: (type, run) => { listeners.panel[type] = run; } };
  let focused = 0;
  const button = { setAttribute: (name, value) => { attrs[name] = value; }, focus: () => { focused++; }, contains: () => false };
  const document = { activeElement: null, addEventListener: (type, run) => { listeners.document[type] = run; } };
  const ael = () => ({ setAttribute() {}, focus() {} });
  const menue = vm.runInNewContext(`(${funktion(statistik, 'menue')})`, { document, ael });
  menue(button, panel, () => [['a', 'A']], () => 'a', () => {});
  const escape = () => { let prevented = false; listeners.document.keydown?.({ key: 'Escape', preventDefault: () => { prevented = true; } }); return prevented; };
  assert.equal(escape(), false, 'a closed menu leaves Escape to the page');
  button.onclick();
  assert.equal(panel.hidden, false);
  assert.equal(escape(), true);
  assert.deepEqual([panel.hidden, attrs['aria-expanded'], focused], [true, 'false', 1]);
});
