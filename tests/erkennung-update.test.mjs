// Update notice of the detection: chip in the header, card on first appearance.
// Tested with the real assets/erkennung.js: state mapping of /api/info (api, update), MIN_API, whitelist and version check,
// the texts (German and English), safe output (textContent only) and the memory per state and version in localStorage.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import http from 'node:http';
import net from 'node:net';
import { lies } from './hilfe.mjs';
import { enWoerterbuch } from './sprache-quelle.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const NAME = 'OpenDarts Erkennung';
const roh = (o) => JSON.parse(JSON.stringify(o));
const info = (api, update) => ({ name: NAME, version: '0.2.0', connected: true, api, ...(update === undefined ? {} : { update }) });

// Small DOM: enough for the chip (elements with children, attributes, listeners, textContent).
function dom() {
  const hoerer = {};
  const neu = (tag) => {
    const e = { tag, children: [], attrs: {}, listeners: {}, className: '', hidden: false, parentNode: null, _text: '',
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }, set textContent(v) { this._text = String(v); this.children = []; },
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      insertBefore(c, ref) { c.parentNode = this; this.children.splice(this.children.indexOf(ref), 0, c); return c; },
      remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; },
      addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }, click() { (this.listeners.click || []).forEach((f) => f({ target: this })); },
      contains(x) { return x === this || this.children.some((c) => c.contains(x)); }, matches() { return false; } };
    return e;
  };
  const body = neu('body'), head = neu('head'), kopf = neu('header'), einst = neu('button');
  einst.id = 'btnEinst'; kopf.appendChild(einst); body.appendChild(kopf);
  const alle = (e) => [e, ...e.children.flatMap(alle)];
  const doc = { body, head, hidden: false, activeElement: null, createElement: neu, createElementNS: (_, t) => neu(t),
    getElementById: (id) => alle(body).concat(alle(head)).find((e) => e.id === id) || null,
    addEventListener: (t, f) => { (hoerer[t] ||= []).push(f); } };
  return { doc, body, kopf, alle, hoerer, finde: (kl) => alle(body).filter((e) => (e.className || '').split(' ').includes(kl)) };
}

// OpenDarts stub: /api/info answers with the object in "antwort.info"
async function stub(antwort) {
  const server = http.createServer((q, a) => { a.setHeader('Access-Control-Allow-Origin', '*'); a.setHeader('Content-Type', 'application/json'); a.end(q.url === '/api/info' ? JSON.stringify(antwort.info) : '{}'); });
  const port = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  return { port, stop: () => new Promise((ok) => { server.close(ok); server.closeAllConnections?.(); }) };
}

function lade({ sprache = null, speicher = {}, od = 'localhost:3200' } = {}) {
  const d = dom(), ls = { 'tjdarts.erkennung': JSON.stringify({ modus: 'auto', od }), ...speicher }, zeitgeber = [];
  const ctx = { localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } }, document: d.doc,
    fetch, AbortController, setTimeout: (f, ms) => { zeitgeber.push({ f, ms }); return zeitgeber.length; }, clearTimeout() {}, setInterval: () => 1, JSON, Promise, Date, Number, Array };
  if (sprache) ctx.Sprache = sprache;
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(lies('assets/erkennung.js'), ctx, { filename: 'assets/erkennung.js' });
  return { ERK: ctx.ERK, ls, d, zeitgeber, ctx };
}
const chipTexte = (d) => d.finde('uh-lb').map((e) => e.textContent);
const start = async (t, antwort, o = {}) => {
  const s = await stub({ info: antwort }); t.after(s.stop);
  const l = lade({ ...o, od: `127.0.0.1:${s.port}` }); await l.ERK.updatePruefen(); return l;
};

test('erkennung.js: MIN_API ist 1', opt, () => { assert.equal(lade().ERK.MIN_API, 1); });

test('Update: Zustand aus /api/info (Status-Whitelist, aktuell = kein Chip)', opt, () => {
  const { ERK } = lade();
  const z = (u, api = 1) => roh(ERK.updateZustand(info(api, u)));
  assert.deepEqual(z({ status: 'bereit', version: '0.3.0' }), { art: 'bereit', version: '0.3.0' });
  assert.deepEqual(z({ status: 'verfuegbar', version: '1.2.3.4' }), { art: 'verfuegbar', version: '1.2.3.4' });
  assert.deepEqual(z({ status: 'installer_noetig', version: '0.3' }), { art: 'installer_noetig', version: '0.3' });
  assert.deepEqual(z({ status: 'fehler', version: '' }), { art: 'fehler', version: '' });
  assert.deepEqual(z({ status: 'fehler' }), { art: 'fehler', version: '' });
  assert.equal(z({ status: 'aktuell', version: '0.2.0' }), null);
  for (const s of ['BEREIT', 'bereit ', 'ready', '', 'constructor', '__proto__', 1, null, ['bereit'], {}]) assert.equal(z({ status: s, version: '0.3.0' }), null, String(s));
  assert.equal(z(undefined), null); assert.equal(z(null), null); assert.equal(z('bereit'), null); assert.equal(z(['bereit']), null);
});

test('Update: Version wird geprüft, ohne gültige Version kein Chip für Zustände, die sie nennen', opt, () => {
  const { ERK } = lade();
  for (const v of ['0.3.0', '1.2', '12.34.56.78', '9999.9999.9999.9999']) assert.equal(ERK.versionOk(v), true, v);
  for (const v of ['', '1', '1.', '.1', '1.2.3.4.5', '12345.1', '1.2 ', ' 1.2', '1.2\n', '1.2-beta', '<img src=x onerror=alert(1)>', '1.2<script>', 'v1.2', 1.2, null, undefined, ['1.2']]) assert.equal(ERK.versionOk(v), false, String(v));
  for (const s of ['bereit', 'verfuegbar', 'installer_noetig']) assert.equal(ERK.updateZustand(info(1, { status: s, version: '<b>1.0</b>' })), null, s);
  assert.equal(roh(ERK.updateZustand(info(1, { status: 'fehler', version: '<b>1.0</b>' }))).version, '');
});

test('Update: api unter MIN_API oder fehlend ergibt "alt", auch bei aktuell', opt, () => {
  const { ERK } = lade();
  for (const api of [0, -1, undefined, null, '1', 1.5, NaN, true, [1]]) assert.deepEqual(roh(ERK.updateZustand(info(api, { status: 'aktuell', version: '0.2.0' }))), { art: 'alt', version: '' }, String(api));
  assert.deepEqual(roh(ERK.updateZustand(info(0, { status: 'bereit', version: '0.3.0' }))), { art: 'alt', version: '' });
  for (const api of [1, 2, 7]) assert.equal(ERK.updateZustand(info(api, { status: 'aktuell', version: '0.2.0' })), null);
  assert.equal(ERK.updateZustand({ name: 'etwas anderes', api: 0 }), null, 'fremder Dienst: nichts anzeigen');
  assert.equal(ERK.updateZustand({ api: 0 }), null);
});

test('Update: German texts', opt, () => {
  const { ERK } = lade();
  const t = (art, version = '0.3.0') => roh(ERK.updateTexte({ art, version }));
  assert.deepEqual(t('bereit'), { chip: 'Update bereit', text: 'Neue Erkennung 0.3.0 ist bereit. Sie startet automatisch, wenn 10 Minuten nicht geworfen wird.', anleitung: false });
  assert.deepEqual(t('installer_noetig'), { chip: 'Installer nötig', text: 'Für die neue Erkennung 0.3.0 ist ein neues Installationspaket nötig.', anleitung: true });
  assert.deepEqual(t('fehler'), { chip: 'Update-Fehler', text: 'Update der Erkennung fehlgeschlagen. Die bisherige Version läuft weiter.', anleitung: false });
  assert.deepEqual(t('verfuegbar'), { chip: 'Update lädt', text: 'Neue Erkennung 0.3.0 wird geladen.', anleitung: false });
  assert.deepEqual(t('alt', ''), { chip: 'Erkennung zu alt', text: 'Die Erkennung ist zu alt für diese App.', anleitung: true });
});

test('Update: englische Texte stehen im Wörterbuch, kein Schlüssel ohne Übersetzung', opt, () => {
  const en = enWoerterbuch();
  const alle = ['bereit', 'installer_noetig', 'fehler', 'verfuegbar', 'alt'];
  const { ERK } = lade({ sprache: { aktuell: 'en', t: (k, w) => { const v = en[k]; assert.ok(v, 'EN fehlt: ' + k); return w ? v.replace(/\{(\w+)\}/g, (g, n) => w[n] ?? g) : v; } } });
  for (const art of alle) { const t = ERK.updateTexte({ art, version: '0.3.0' }); assert.ok(!/[äöüÄÖÜ]|Erkennung/.test(t.chip + t.text), `${art}: ${t.chip} / ${t.text}`); }
  assert.equal(roh(ERK.updateTexte({ art: 'bereit', version: '0.3.0' })).chip, 'Update ready');
});

test('Update: Chip und Karte werden gebaut, Karte öffnet einmal, Vermerk je Zustand und Version', opt, async (t) => {
  const l = await start(t, info(1, { status: 'bereit', version: '0.3.0' }));
  const chip = l.d.finde('uh-c-chip')[0], karte = l.d.finde('uh-c-pan')[0];
  assert.ok(chip && karte); assert.equal(chip.parentNode, l.d.kopf); assert.equal(l.d.kopf.children.indexOf(chip), l.d.kopf.children.length - 2, 'Chip direkt vor dem Einstellungsknopf');
  assert.deepEqual(chipTexte(l.d), ['Update bereit']); assert.equal(chip.getAttribute('aria-label'), 'Update bereit');
  assert.equal(karte.hidden, false, 'beim ersten Mal offen'); assert.equal(chip.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(JSON.parse(l.ls['tjdarts.erkennung.update']), ['bereit:0.3.0']);
  assert.equal(l.zeitgeber.at(-1).ms, 9000, 'schließt von selbst');
  l.zeitgeber.at(-1).f(); assert.equal(karte.hidden, true);
  chip.click(); assert.equal(karte.hidden, false, 'Tippen öffnet'); chip.click(); assert.equal(karte.hidden, true, 'Tippen schließt');
  // Same state again: no new build, card stays closed
  await l.ERK.updatePruefen(); assert.equal(l.d.finde('uh-c-pan')[0], karte);
});

test('Update: gleicher Zustand und Version öffnet die Karte nicht noch einmal, neue Version schon', opt, async (t) => {
  const l1 = await start(t, info(1, { status: 'bereit', version: '0.3.0' }), { speicher: { 'tjdarts.erkennung.update': JSON.stringify(['bereit:0.3.0']) } });
  assert.equal(l1.d.finde('uh-c-pan')[0].hidden, true, 'schon gesehen: Chip ja, Karte zu');
  assert.equal(l1.d.finde('uh-c-chip').length, 1);
  const l2 = await start(t, info(1, { status: 'bereit', version: '0.4.0' }), { speicher: { 'tjdarts.erkennung.update': JSON.stringify(['bereit:0.3.0']) } });
  assert.equal(l2.d.finde('uh-c-pan')[0].hidden, false, 'neue Version: Karte offen');
  assert.deepEqual(JSON.parse(l2.ls['tjdarts.erkennung.update']), ['bereit:0.3.0', 'bereit:0.4.0']);
  const l3 = await start(t, info(1, { status: 'fehler' }), { speicher: { 'tjdarts.erkennung.update': JSON.stringify(['bereit:0.3.0']) } });
  assert.equal(l3.d.finde('uh-c-pan')[0].hidden, false, 'anderer Zustand: Karte offen');
});

test('Update: Schließen-Knopf merkt den Zustand, "alt" hat keinen', opt, async (t) => {
  const l = await start(t, info(1, { status: 'installer_noetig', version: '0.3.0' }));
  const x = l.d.finde('uh-x')[0]; assert.ok(x); x.click();
  assert.equal(l.d.finde('uh-c-pan')[0].hidden, true);
  assert.ok(JSON.parse(l.ls['tjdarts.erkennung.update']).includes('installer_noetig:0.3.0'));
  const a = await start(t, info(0));
  assert.equal(a.d.finde('uh-x').length, 0, 'alt: kein Schließen-Knopf'); assert.deepEqual(chipTexte(a.d), ['Erkennung zu alt']);
  const link = a.d.finde('uh-kn')[0]; assert.equal(link.textContent, 'Anleitung'); assert.equal(link.tag, 'a'); assert.equal(link.href, 'https://opendarts.eu/downloads/'); assert.equal(link.rel, 'noopener');
});

test('Update: aktuell und kein Dienst ergeben keinen Chip, Chip verschwindet wieder', opt, async (t) => {
  const antwort = { info: info(1, { status: 'bereit', version: '0.3.0' }) };
  const s = await stub(antwort); t.after(s.stop);
  const l = lade({ od: `127.0.0.1:${s.port}` });
  await l.ERK.updatePruefen(); assert.equal(l.d.finde('uh-c-chip').length, 1);
  antwort.info = info(1, { status: 'aktuell', version: '0.3.0' });
  await l.ERK.updatePruefen(); assert.equal(l.d.finde('uh-c-chip').length, 0); assert.equal(l.d.finde('uh-c-pan').length, 0);
  antwort.info = info(1, { status: 'fehler' }); await l.ERK.updatePruefen(); assert.equal(l.d.finde('uh-c-chip').length, 1);
  await s.stop(); await l.ERK.updatePruefen(); assert.equal(l.d.finde('uh-c-chip').length, 0, 'Dienst weg: kein Chip');
});

test('Update: Modus Externe Erkennung fragt den Dienst nicht und zeigt nichts', opt, async (t) => {
  const s = await stub({ info: info(0) }); t.after(s.stop);
  const l = lade({ speicher: { 'tjdarts.erkennung': JSON.stringify({ modus: 'bm', od: `127.0.0.1:${s.port}` }) } });
  await l.ERK.updatePruefen(); assert.equal(l.d.finde('uh-c-chip').length, 0);
});

test('Update: Felder des Dienstes landen nur als Text, nie als Markup', opt, async (t) => {
  const l = await start(t, { name: NAME, api: 1, update: { status: 'bereit', version: '1.2.3', zusatz: '<img src=x onerror=alert(1)>' }, version: '<script>x</script>' });
  const alleTexte = l.d.alle(l.d.body).map((e) => e.textContent).join('|');
  assert.ok(!/<|onerror/.test(alleTexte));
  const quelle = lies('assets/erkennung.js'); const block = quelle.slice(quelle.indexOf('// ---------- Update notice'), quelle.indexOf('// opt: { zustand'));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(block), 'Update-Block ohne innerHTML');
});

test('Update: CSS - Bewegungskurve, Hover 150-280 ms, Öffnen höchstens 450 ms, reduzierte Bewegung, Chip nur Symbol unter 1000 px', opt, () => {
  const q = lies('assets/erkennung.js'); const css = q.slice(q.indexOf('const UPDATE_CSS'), q.indexOf('function svgIcon'));
  assert.ok(css.includes('cubic-bezier(.22,1,.36,1)'));
  for (const m of css.matchAll(/transition:[^;]*?\.(\d+)s/g)) assert.ok(+('0.' + m[1]) * 1000 >= 150 && +('0.' + m[1]) * 1000 <= 280, m[0]);
  for (const m of css.matchAll(/animation:uh-ein \.(\d+)s/g)) assert.ok(+('0.' + m[1]) * 1000 <= 450, m[0]);
  assert.ok(css.includes('prefers-reduced-motion:reduce') && css.includes('animation:none!important'));
  assert.ok(css.includes('@media (max-width:1000px){.uh-c-chip .uh-lb{display:none}'));
});

test('Update: erkennung.js hält die Seiten ohne Anzeige-Umgebung am Laufen (kein createElement: kein Aufruf)', opt, () => {
  const l = lade(); assert.equal(typeof l.ERK.updatePruefen, 'function');
});

test('Update: Tippen daneben schließt die von selbst geöffnete Karte nicht, die von Hand geöffnete schon', opt, async (t) => {
  const l = await start(t, info(1, { status: 'bereit', version: '0.3.0' }));
  const karte = l.d.finde('uh-c-pan')[0], chip = l.d.finde('uh-c-chip')[0], daneben = () => l.d.hoerer.click.forEach((f) => f({ target: l.d.kopf }));
  assert.equal(karte.hidden, false); daneben(); assert.equal(karte.hidden, false, 'automatisch offen: bleibt (der Spielstart ist ein Tippen)');
  chip.click(); chip.click(); assert.equal(karte.hidden, false); daneben(); assert.equal(karte.hidden, true, 'von Hand offen: Tippen daneben schließt');
  chip.click(); l.d.hoerer.keydown.forEach((f) => f({ key: 'Escape' })); assert.equal(karte.hidden, true, 'Escape schließt');
});
