// Profile: window for pairing a device (large code, remaining time, expired, new code, network gone) against the real page script.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, lies } from './hilfe.mjs';
import { SpracheDe as Sprache } from './sprache-de.mjs';

const seite = lies('profil.html');
const skript = inlineSkripte(seite).map((s) => s.code).find((c) => c.includes('function kNeu'));
const block = skript.slice(skript.indexOf('// ---------- Gerät koppeln'), skript.indexOf('// ---------- Training data'));

function baue(koppelcode = async () => ({ code: '482915307', gueltig_s: 120 })) {
  const el = {};
  const $ = (id) => (el[id] ||= { textContent: '', disabled: false, klassen: new Set(), hoerer: {},
    get classList() { return { add: (k) => this.klassen.add(k), remove: (k) => this.klassen.delete(k), toggle: (k, an) => (an ? this.klassen.add(k) : this.klassen.delete(k)) }; },
    addEventListener(n, f) { this.hoerer[n] = f; } });
  let jetzt = 1_000_000, takt = null;
  const geholt = [], geladen = [];
  const ctx = {
    $, Sprache, Math, String, Date: { now: () => jetzt }, setInterval: (f) => { takt = f; return 1; }, clearInterval: () => { takt = null; },
    Konto: { koppelcode: async () => { geholt.push(1); return koppelcode(); } },
    location: { host: 'darts.example' }, offen() {}, geraeteLaden: () => geladen.push(1),
  };
  vm.createContext(ctx);
  vm.runInContext(block, ctx, { filename: 'seite-profil-einstellungen.js' });
  const fluss = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
  const vor = (s) => { jetzt += s * 1000; if (takt) takt(); };
  const oeffnen = async () => { $('rowGeraete').onclick(); await fluss(); };
  return { el, $, geholt, geladen, vor, oeffnen, fluss, laeuft: () => takt !== null };
}

test('three steps, the code in groups of three and the remaining time', async () => {
  assert.match(seite, /id="dlgKoppeln"[\s\S]*?Am PC am Board öffnen[\s\S]*?„Mit Handy-Code anmelden“ tippen[\s\S]*?Diesen Code eingeben/);
  const t = baue();
  await t.oeffnen();
  assert.equal(t.el.kAdresse.textContent, 'darts.example');
  assert.equal(t.el.kCode.textContent, '482 915 307');
  assert.equal(t.el.kZeit.textContent, 'noch 2:00 Minuten gültig');
  t.vor(99);
  assert.equal(t.el.kZeit.textContent, 'noch 0:21 Minuten gültig');
  assert.equal(t.el.kZeit.klassen.has('knapp'), false);
  t.vor(1);
  assert.equal(t.el.kZeit.klassen.has('knapp'), true, 'urgent from 20 seconds on');
});

test('expired: the code disappears, "new code" fetches another one', async () => {
  const t = baue();
  await t.oeffnen();
  t.vor(120);
  assert.equal(t.el.kCode.textContent, '––– ––– –––');
  assert.equal(t.el.kZeit.textContent, 'ABGELAUFEN. NEUEN CODE ERZEUGEN.');
  assert.equal(t.laeuft(), false);
  t.el.kNeu.onclick(); await t.fluss();
  assert.equal(t.geholt.length, 2);
  assert.equal(t.el.kCode.textContent, '482 915 307');
  assert.equal(t.el.kCode.klassen.has('aus'), false);
});

test('network gone: message, no code, the button works again', async () => {
  const t = baue(async () => { throw Object.assign(new Error('netz'), { code: 0 }); });
  await t.oeffnen();
  assert.equal(t.el.mKoppeln.textContent, 'Keine Verbindung. Bitte später noch einmal.');
  assert.equal(t.el.kCode.textContent, '––– ––– –––');
  assert.equal(t.el.kNeu.disabled, false);
  assert.equal(t.laeuft(), false);
});

test('closing stops the clock and counts the devices again', async () => {
  const t = baue();
  await t.oeffnen();
  const vorher = t.geladen.length;
  t.el.dlgKoppeln.hoerer.click({ target: t.el.dlgKoppeln });
  assert.equal(t.laeuft(), false);
  assert.equal(t.geladen.length, vorher + 1);
});

// Answers arrive only when the test releases them; closing is the click that Esc, the close button and the backdrop all produce
function spaet() {
  const offene = [];
  const t = baue(() => new Promise((ok, nein) => offene.push({ ok, nein })));
  const zumachen = () => t.el.dlgKoppeln.hoerer.click({ target: { closest: (s) => (s === '[data-zu]' ? {} : null) } });
  const code = (ziffern) => ({ code: ziffern, gueltig_s: 120 });
  return { ...t, offene, zumachen, code };
}

test('a late answer of an earlier request never replaces the newer code', async () => {
  const t = spaet();
  await t.oeffnen();
  t.zumachen();
  await t.oeffnen();
  t.offene[1].ok(t.code('222222222')); await t.fluss();
  t.offene[0].ok(t.code('111111111')); await t.fluss();
  assert.equal(t.el.kCode.textContent, '222 222 222');
});

test('an outdated answer or error neither shows anything nor frees the button early', async () => {
  for (const antworte of [(req, c) => req['ok'](c), (req) => req.nein(Object.assign(new Error('netz'), { code: 0 }))]) {
    const t = spaet();
    await t.oeffnen();
    t.zumachen();
    await t.oeffnen();
    antworte(t.offene[0], t.code('111111111')); await t.fluss();
    assert.equal(t.el.kNeu.disabled, true);
    assert.equal(t.el.kCode.textContent, '––– ––– –––');
    assert.equal(t.el.mKoppeln.textContent, '');
    assert.equal(t.laeuft(), false);
    t.offene[1].ok(t.code('222222222')); await t.fluss();
    assert.equal(t.el.kNeu.disabled, false);
  }
});

test('an answer after closing starts no clock', async () => {
  const t = spaet();
  await t.oeffnen();
  t.zumachen();
  t.offene[0].ok(t.code('111111111')); await t.fluss();
  assert.equal(t.laeuft(), false);
  assert.equal(t.el.kCode.textContent, '––– ––– –––');
});
