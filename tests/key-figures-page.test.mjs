// Admin key figures: the page script runs against a small stub DOM; the only faked boundary is the API answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { liesRoh } from './hilfe.mjs';

const settle = () => new Promise(setImmediate);

function node(tag = 'div') {
  const attrs = {}, classes = new Set();
  return { tag, hidden: false, textContent: '', style: {}, dataset: {}, children: [], className: '',
    classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); } },
    setAttribute: (name, value) => { attrs[name] = String(value); }, removeAttribute: (name) => { delete attrs[name]; }, attr: (name) => attrs[name],
    append(...kids) { this.children.push(...kids); }, replaceChildren(...kids) { this.children = kids; } };
}

const ANSWER = { seit: '2026-01-05', spiele: { anzahl: 24, vorher: 19 }, darts: { anzahl: 1284, vorher: 1010 }, online: { anzahl: 4, vorher: 3 },
  nutzer: { anzahl: 5, neu: 0 }, einheit: 'tag', verlauf: [{ ab: '2026-01-05', anzahl: 12 }, { ab: '2026-01-06', anzahl: 24 }], modi: [{ spiel: 'x01', modus: '501', anzahl: 24 }] };

async function page({ answer = async () => ANSWER, account = { admin: true }, outage = null } = {}) {
  const ids = {}, cards = {}, asked = [], errors = [], went = [];
  const $ = (id) => (ids[id] ??= node());
  for (const id of ['bereich', 'kein', 'zahlen', 'fehler']) $(id).hidden = true;
  const buttons = ['heute', '7', '30', 'alles'].map((z) => Object.assign(node('button'), { dataset: { z } }));
  const card = (name) => (cards[name] ??= { b: node('b'), small: node('small') });
  const document = { getElementById: $, createElement: node, querySelectorAll: () => buttons,
    querySelector: (selector) => ({ querySelector: (part) => card(selector.match(/"(\w+)"/)[1])[part] }) };
  const Sprache = { t: (text, values = {}) => Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), text),
    zahl: (n, options) => n.toLocaleString('de-DE', options), datum: (day, options) => day.toLocaleDateString('de-DE', options) };
  const Konto = { ich: async () => account, ichFehler: () => outage, loginLink: () => '/login', abmelden: async () => { went.push('logged out'); },
    verwaltung: { zahlen: (period) => { asked.push(period); return answer(period); } } };
  const Zustand = { fehler: (box, options) => errors.push(options) };
  const location = { replace: (target) => went.push(target), reload: () => went.push('reload') };
  vm.runInNewContext(liesRoh('assets/spielnamen.js') + '\n' + liesRoh('assets/seite-verwaltung.js'), { document, Sprache, Konto, Zustand, location });
  await settle();
  const choose = async (z) => { const button = buttons.find((x) => x.dataset.z === z); $('zeitraum').onclick({ target: { closest: () => button } }); await settle(); };
  const texts = () => Object.fromEntries(Object.entries(cards).map(([name, c]) => [name, [c.b.textContent, c.small.textContent]]));
  const modes = () => $('modi').children.map((row) => row.children.map((cell) => cell.textContent).filter(Boolean));
  return { $, buttons, texts, modes, choose, asked, errors, went };
}

test('today: four figures compare with yesterday, the last bar is marked and full height', async () => {
  const p = await page();
  assert.deepEqual(p.asked, ['heute']);
  assert.deepEqual(p.texts(), { spiele: ['24', 'gestern 19'], darts: ['1.284', 'gestern 1.010'], online: ['4', 'gestern 3'], nutzer: ['5', '0 neu heute'] });
  assert.deepEqual(p.$('verlauf').children.map((bar) => [bar.className, bar.style.height, bar.title]), [['', '50%', '05.01.2026: 12'], ['jetzt', '100%', '06.01.2026: 24']]);
  assert.deepEqual([p.$('zahlen').hidden, p.$('laedt').hidden, p.$('fehler').hidden], [false, true, true]);
});

test('all time: no comparison but the first day, online as daily average, the chart counts months', async () => {
  const p = await page({ answer: async (z) => (z === 'alles' ? { ...ANSWER, spiele: { anzahl: 90, vorher: null }, darts: { anzahl: 900, vorher: null }, online: { anzahl: 5, schnitt: 2.5 }, nutzer: { anzahl: 5, neu: null }, einheit: 'monat' } : ANSWER) });
  assert.equal(p.$('onlineTitel').textContent, 'NUTZER ONLINE');
  await p.choose('alles');
  assert.equal(p.$('onlineTitel').textContent, 'NUTZER AKTIV', 'a longer period counts who was there, not who is online');
  assert.deepEqual(p.texts(), { spiele: ['90', 'seit 05.01.2026'], darts: ['900', 'seit 05.01.2026'], online: ['5', 'im Schnitt 2,5 am Tag'], nutzer: ['5', 'alle aktiven Konten'] });
  assert.equal(p.$('verlaufTitel').textContent, 'MATCHES PRO MONAT');
  assert.equal(p.$('verlaufBis').textContent, 'dieser Monat');
  assert.deepEqual(p.buttons.map((b) => b.attr('aria-pressed')), ['false', 'false', 'false', 'true']);
});

test('more than six modes: the rest is one row, nothing gets lost; x01 shows its start score', async () => {
  const modi = [['x01', '501'], ['x01', '301'], ['x01', ''], ['cricket', 'a'], ['121', ''], ['atc', ''], ['killer', ''], ['t20', '']].map(([spiel, modus], i) => ({ spiel, modus, anzahl: 20 - i }));
  const p = await page({ answer: async () => ({ ...ANSWER, modi }) });
  assert.deepEqual(p.modes(), [['501', '20'], ['301', '19'], ['Match X01', '18'], ['Cricket', '17'], ['121 Checkout', '16'], ['Around the Clock', '15'], ['Weitere', '27']]);
});

test('empty day: zero bars stay finite, the mode card says that nothing was played', async () => {
  const p = await page({ answer: async () => ({ ...ANSWER, seit: null, verlauf: [{ ab: '2026-01-05', anzahl: 0 }, { ab: '2026-01-06', anzahl: 0 }], modi: [] }) });
  assert.deepEqual(p.$('verlauf').children.map((bar) => bar.style.height), ['0%', '0%']);
  assert.equal(p.$('modi').children[0].textContent, 'Im Zeitraum wurde nichts gespielt.');
});

test('a slow answer for the old period never replaces the newer choice', async () => {
  const open = {};
  const p = await page({ answer: (z) => new Promise((resolve) => { open[z] = (n) => resolve({ ...ANSWER, spiele: { anzahl: n, vorher: 0 } }); }) });
  await p.choose('7');
  open['7'](77); await settle();
  open.heute(1); await settle();
  assert.deepEqual(p.texts().spiele, ['77', '7 Tage davor: 0']);
  assert.equal(p.$('zahlen').attr('aria-busy'), undefined);
});

test('failed request: error card instead of old figures, the retry loads the chosen period', async () => {
  let down = true;
  const p = await page({ answer: async () => { if (down) throw Object.assign(new Error('netz'), { code: 0 }); return ANSWER; } });
  assert.deepEqual([p.$('zahlen').hidden, p.$('fehler').hidden, p.errors[0].code], [true, false, 0]);
  down = false;
  await p.errors[0].erneut();
  assert.deepEqual([p.$('zahlen').hidden, p.$('fehler').hidden, p.asked], [false, true, ['heute', 'heute']]);
});

test('who may see it: players get the hint, guests the login, an outage no redirect; none of them asks for figures', async () => {
  const player = await page({ account: { admin: false } });
  assert.deepEqual([player.$('kein').hidden, player.$('bereich').hidden, player.asked], [false, true, []]);
  const guest = await page({ account: null });
  assert.deepEqual([guest.went, guest.asked], [['/login'], []]);
  const outage = await page({ account: null, outage: 0 });
  assert.deepEqual([outage.went, outage.errors.length, outage.asked], [[], 1, []]);
});

test('log out ends the session first and then opens the login', async () => {
  const p = await page();
  await p.$('bAb').onclick();
  assert.deepEqual(p.went, ['logged out', '/login']);
});
