// Profile: window for picture and name, against the real page script (wrong type, size limit, broken network, double click,
// profile not loaded, late answers).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, funktion, lies } from './hilfe.mjs';
import { SpracheDe as Sprache } from './sprache-de.mjs';

const skripte = inlineSkripte(lies('profil.html')).map((s) => s.code);
const skript = skripte.find((c) => c.includes('function profilOeffnen'));
const zuEcht = funktion(skripte.find((c) => c.includes('function zu(id)')), 'zu');   // the real closing of a window
const block = skript.slice(skript.indexOf('// ---------- Profile header'), skript.indexOf('// ---------- Players on the PC'));
const fluss = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const MB15 = 15 * 1024 * 1024;

// loaded: the header already holds the profile. load: the answer of GET ich/profil. manual: files and pictures answer only when the test says so.
function baue({ profil = {}, hochladen = async () => ({}), loaded = true, load = null, manual = false, session = { konto: 'anna', geraet: true } } = {}) {
  const el = {};
  const zu = [];
  const $ = (id) => (el[id] ||= {
    value: '', textContent: '', disabled: false, classList: { toggle() {}, add() {}, remove: () => zu.push(id) }, addEventListener() {}, click() {},
    getContext: () => ({ clearRect() {}, fillRect() {}, drawImage() {}, fillText() {} }), width: 220, height: 220,
  });
  const aufrufe = [], gelesen = [], leser = [], bilder = [], geschnitten = [];
  class Bild { set src(v) { this.adresse = v; this.naturalWidth = 400; this.naturalHeight = 300; bilder.push(this); if (!manual) Promise.resolve().then(() => this.onload && this.onload()); } }
  class Leser { readAsDataURL(f) { gelesen.push(f); leser.push(this); this.result = 'data:' + (f.name || f.type); if (!manual) Promise.resolve().then(() => this.onload()); } }
  const ctx = {
    $, Sprache, Math, Object, Error, Promise, String, Image: Bild, FileReader: Leser, ICH: { konto: 'anna', geraet: true },
    Konto: {
      meinProfil: async () => (load ? load() : { konto: 'anna', ...profil }), avatar() {},
      bildZuschneiden: async (img) => { geschnitten.push(img.adresse); return { size: 1 }; },
      bildHochladen: async (b) => { aufrufe.push('upload'); return hochladen(b); },
      bildLoeschen: async () => aufrufe.push('delete'),
      meinProfilSpeichern: async (p) => aufrufe.push('save:' + p.spitzname),
      ich: async () => session, initialen: () => 'TS',
    },
    offen() {}, document: { getElementById: $ }, loLaeuft: false, wertSetzen: (id, t) => { $(id).textContent = t; },
    PROFIL_START: { name: 'anna', ...profil }, getComputedStyle: () => ({ getPropertyValue: () => '' }),
  };
  vm.createContext(ctx);
  vm.runInContext(zuEcht, ctx, { filename: 'seite-profil-basis.js' });
  vm.runInContext(loaded ? `${block}\nPROFIL=PROFIL_START;` : block, ctx, { filename: 'seite-profil-einstellungen.js' });
  const oeffnen = async () => { $('rowProfil').onclick(); await fluss(); };
  if (loaded) $('rowProfil').onclick();
  const starten = async () => { await vm.runInContext('kopfZeigen()', ctx); await oeffnen(); };   // page start, then the click on the row
  const waehle = async (type, size, name) => { $('zDatei').onchange({ target: { files: [{ type, size, name }], value: 'x' } }); await fluss(); };
  // A chosen file has been read and decoded (manual mode): reader first, then the picture it produced
  const fertig = async (l) => { l.onload(); bilder[bilder.length - 1].onload(); await fluss(); };
  const speichern = () => $('fProfil').onsubmit({ preventDefault() {} });
  return { el, $, aufrufe, gelesen, zu, leser, bilder, geschnitten, oeffnen, starten, waehle, fertig, speichern, schliessen: () => vm.runInContext("zu('dlgProfil')", ctx) };
}

test('wrong file type: message, the file is not read', async () => {
  const t = baue();
  await t.waehle('image/gif', 10);
  assert.equal(t.el.mProfil.textContent, 'Bitte ein PNG-, JPEG- oder WebP-Bild wählen.');
  assert.equal(t.gelesen.length, 0);
});

test('size limit: exactly 15 MB is read, one byte more is refused', async () => {
  const gross = baue();
  await gross.waehle('image/png', MB15 + 1);
  assert.equal(gross.el.mProfil.textContent, 'Das Bild ist zu groß.');
  assert.equal(gross.gelesen.length, 0);
  const passt = baue();
  await passt.waehle('image/png', MB15);
  assert.equal(passt.gelesen.length, 1);
  assert.equal(passt.el.mProfil.textContent, '');
  assert.equal(passt.el.zWeg.disabled, false);
});

test('network gone while saving: message, the window stays open and the button works again', async () => {
  const t = baue({ hochladen: async () => { throw Object.assign(new Error('netz'), { code: 0 }); } });
  await t.waehle('image/jpeg', 1000);
  await t.speichern();
  assert.equal(t.el.mProfil.textContent, 'Keine Verbindung. Bitte später noch einmal.');
  assert.deepEqual(t.zu, []);
  assert.equal(t.el.prOk.disabled, false);
  assert.equal(t.el.prOk.textContent, 'SPEICHERN');
});

test('double click: one upload, the button is locked while saving', async () => {
  let frei;
  const t = baue({ hochladen: () => new Promise((r) => { frei = r; }) });
  await t.waehle('image/webp', 1000);
  const eins = t.speichern(), zwei = t.speichern();
  await fluss();
  assert.equal(t.el.prOk.disabled, true);
  assert.equal(t.el.prOk.textContent, 'SPEICHERT …');
  frei({}); await eins; await zwei;
  assert.equal(t.aufrufe.filter((a) => a === 'upload').length, 1);
  assert.deepEqual(t.zu, ['dlgProfil']);
});

test('removing the stored picture deletes it, name fields are saved along', async () => {
  const t = baue({ profil: { bild: '/api/bild/anna?v=1234abcd', spitzname: 'Annie' } });
  await fluss();
  t.el.zWeg.onclick();
  await t.speichern();
  assert.deepEqual(t.aufrufe, ['delete', 'save:Annie']);
});

const netzWeg = () => { throw Object.assign(new Error('netz'), { code: 0 }); };
const namen = { voller_name: 'Anna Sample', spitzname: 'Annie', anzeigename: 'Anna S' };
const LOCKED = ['prVoll', 'prSpitz', 'prAnz', 'prOk', 'zWahl', 'zWeg'];
const gesperrt = (t) => LOCKED.filter((id) => t.el[id].disabled);

test('profile not loadable: the window opens locked with a message and saves nothing', async () => {
  const t = baue({ loaded: false, load: netzWeg });
  await t.starten();
  assert.equal(t.el.pSpitz.textContent, 'anna', 'the header shows the account name instead');
  assert.equal(t.el.mProfil.textContent, 'Daten konnten nicht geladen werden.');
  assert.deepEqual(gesperrt(t), LOCKED);
  await t.speichern();
  await t.waehle('image/png', 10);
  assert.equal(t.gelesen.length, 0);
  assert.deepEqual(t.aufrufe, []);
});

test('profile loaded when the window opens: locked while it loads, then the stored names are saved', async () => {
  let frei, antwort = new Promise((r) => { frei = r; });
  const t = baue({ loaded: false, load: () => antwort });
  await t.oeffnen();
  assert.equal(t.$('mProfil').textContent, 'Lädt ...');
  assert.deepEqual(gesperrt(t), LOCKED);
  await t.speichern();
  assert.deepEqual(t.aufrufe, []);
  frei({ konto: 'anna', ...namen }); await fluss();
  assert.equal(t.el.prVoll.value, 'Anna Sample');
  assert.equal(t.el.prOk.disabled, false);
  assert.equal(t.el.prVoll.disabled, false);
  assert.equal(t.el.mProfil.textContent, '');
  await t.speichern();
  assert.deepEqual(t.aufrufe, ['save:Annie']);
});

test('saved but the reload fails: the next window is locked until the profile can be loaded again', async () => {
  let weg = false;
  const t = baue({ load: () => (weg ? netzWeg() : { konto: 'anna', ...namen }), profil: namen });
  weg = true;
  await t.speichern();
  await t.oeffnen();
  assert.deepEqual(gesperrt(t), LOCKED);
  assert.equal(t.el.mProfil.textContent, 'Daten konnten nicht geladen werden.');
  await t.speichern();
  assert.equal(t.aufrufe.filter((a) => a.startsWith('save:')).length, 1);
  weg = false;
  await t.oeffnen();
  assert.equal(t.el.prSpitz.value, 'Annie');
  assert.equal(t.el.prOk.disabled, false);
});

test('a late answer for an earlier opening does not touch the current window', async () => {
  const offene = [];
  const t = baue({ loaded: false, load: () => new Promise((ok, nein) => offene.push({ ok, nein })) });
  await t.oeffnen();
  await t.oeffnen();
  assert.equal(offene.length, 2, 'each opening asks the server again');
  offene[1].ok({ konto: 'anna', ...namen }); await fluss();
  offene[0].nein(Object.assign(new Error('netz'), { code: 0 })); await fluss();
  assert.equal(t.el.mProfil.textContent, '');
  assert.equal(t.el.prVoll.value, 'Anna Sample');
});

test('save is locked until the chosen file is read and decoded', async () => {
  const t = baue({ manual: true });
  await t.waehle('image/png', 10);
  assert.equal(t.el.prOk.disabled, true);
  await t.speichern();
  assert.deepEqual(t.aufrufe, [], 'the picture must not get lost silently');
  t.leser[0].onload(); await fluss();
  assert.equal(t.el.prOk.disabled, true, 'read, not decoded yet');
  t.bilder[0].onload(); await fluss();
  assert.equal(t.el.prOk.disabled, false);
  await t.speichern();
  assert.equal(t.aufrufe[0], 'upload');
});

test('a file that cannot be read or decoded releases the lock', async () => {
  const lesen = baue({ manual: true });
  await lesen.waehle('image/png', 10);
  assert.equal(lesen.$('prOk').disabled, true);
  lesen.leser[0].onerror();
  assert.equal(lesen.$('prOk').disabled, false);
  const dekodieren = baue({ manual: true });
  await dekodieren.waehle('image/png', 10);
  dekodieren.leser[0].onload(); dekodieren.bilder[0].onerror();
  assert.equal(dekodieren.$('prOk').disabled, false);
  assert.equal(dekodieren.$('mProfil').textContent, 'Das Bild konnte nicht gelesen werden.');
});

test('a second file replaces the first one, the late first answer is dropped', async () => {
  const t = baue({ manual: true });
  await t.waehle('image/png', 10, 'first');
  await t.waehle('image/png', 10, 'second');
  await t.fertig(t.leser[1]);
  t.leser[0].onload(); t.bilder[t.bilder.length - 1].onload(); t.leser[0].onerror(); await fluss();
  assert.equal(t.el.mProfil.textContent, '');
  await t.speichern();
  assert.deepEqual(t.geschnitten, ['data:second']);
});

test('a refused second file or ENTFERNEN during the read drops the first one and releases the lock', async () => {
  for (const abbruch of [(t) => t.waehle('image/gif', 10), async (t) => t.el.zWeg.onclick()]) {
    const t = baue({ manual: true, profil: { bild: '/api/bild/anna?v=1234abcd' } });
    await t.waehle('image/png', 10);
    await abbruch(t);
    assert.equal(t.el.prOk.disabled, false);
    t.leser[0].onload(); t.bilder[t.bilder.length - 1].onload(); await fluss();
    await t.speichern();
    assert.equal(t.aufrufe.includes('upload'), false);
  }
});

test('closing the window drops a file that is still being read', async () => {
  const t = baue({ manual: true });
  await t.waehle('image/png', 10);
  t.schliessen();
  t.leser[0].onload(); t.bilder[0].onload(); await fluss();
  await t.speichern();
  assert.equal(t.aufrufe.includes('upload'), false);
});

test('reopening during a read: save is free again and the old file never arrives', async () => {
  const t = baue({ manual: true });
  await t.waehle('image/png', 10);
  await t.oeffnen();
  assert.equal(t.el.prOk.disabled, false);
  t.leser[0].onload(); t.bilder[0].onload(); await fluss();
  await t.speichern();
  assert.equal(t.aufrufe.includes('upload'), false);
});

test('a stored picture that fails late for an earlier opening leaves the current window alone', async () => {
  const t = baue({ manual: true, profil: { bild: '/api/bild/anna?v=1234abcd' } });
  await t.oeffnen();
  t.bilder[1].onload();
  t.bilder[0].onerror();
  assert.equal(t.el.mProfil.textContent, '');
});

test('names typed before SPEICHERN are sent even when the window is reopened during the upload', async () => {
  let uploaded;
  const t = baue({ profil: { spitzname: 'Old' }, hochladen: () => new Promise((ok) => { uploaded = ok; }) });
  t.$('prSpitz').value = 'New';
  await t.waehle('image/png', 10);
  const saving = t.speichern(); await fluss();
  t.schliessen(); await t.oeffnen();
  assert.equal(t.el.prSpitz.value, 'Old', 'the reopened window shows the stored name again');
  uploaded({}); await saving;
  assert.deepEqual(t.aufrufe, ['upload', 'save:New']);
});

test('a profile answer from before the save does not bring the old names back', async () => {
  const answers = [];
  const t = baue({ loaded: false, load: () => new Promise((ok) => answers.push(ok)) });
  const start = t.starten();          // the request of the page start hangs
  await t.oeffnen();
  answers[1]({ konto: 'anna', spitzname: 'Old' }); await fluss();
  t.$('prSpitz').value = 'New';
  const saving = t.speichern(); await fluss();
  answers[2]({ konto: 'anna', spitzname: 'New' }); await saving;
  answers[0]({ konto: 'anna', spitzname: 'Old' }); await start;
  assert.equal(t.el.pSpitz.textContent, 'New');
  assert.equal(t.el.prSpitz.value, 'New');
});

test('saved, but the session answer is empty: no error, and the window opens again', async () => {
  const t = baue({ profil: { spitzname: 'Old' }, session: null });
  await t.speichern();
  assert.equal(t.el.mProfil.textContent, '');
  assert.equal(t.zu.includes('dlgProfil'), true);
  await t.oeffnen();
  assert.equal(t.el.prSpitz.value, 'Old');
});

test('the message stands in the bar that stays in view, and a focused field stops above that bar', () => {
  const page = lies('profil.html');
  const form = page.slice(page.indexOf('id="fProfil"'), page.indexOf('</form>', page.indexOf('id="fProfil"')));
  const bar = form.slice(form.indexOf('<div class="leiste">'));
  assert.ok(form.includes('<div class="leiste">'));
  for (const id of ['mProfil', 'zWeg', 'prOk']) assert.ok(bar.includes(`id="${id}"`), id);
  assert.match(page, /#dlgProfil \.leiste\{position:sticky;bottom:0;/);
  assert.match(page, /#dlgProfil \.dialog\{scroll-padding-bottom:150px\}/);
});
