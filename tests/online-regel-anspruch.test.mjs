// The online dialogs state the set-starter rule this page plays, on the invitation and on the acceptance.
// The server only uses the new rule when both sides state it. This release still states 1, so that no match with rule 2 exists
// if a server is set back to an API version that does not know the rule column. An accepted match keeps the local game. Real assets/online.js in a VM with a recording fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };

function laden(antworten, bereit = 'loading') {
  const aufrufe = [], angeklickt = {}, geplant = [];
  const knopf = (klasse) => { const e = element(); angeklickt[klasse] = e; return e; };
  const dlg = element({ querySelector: (sel) => knopf(sel) });
  const fenster = { Sprache: undefined, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const ctx = {
    window: fenster, location: { protocol: 'https:' }, Intl, JSON, Promise, Date, Math, String, Object, Array, URLSearchParams, AbortController,
    setTimeout: (f) => { geplant.push(f); return 0; }, setInterval: () => 0, clearTimeout() {}, clearInterval() {},
    document: { readyState: bereit, hidden: false, createElement: () => dlg, head: element(), body: element(), addEventListener() {}, getElementById: () => dlg, querySelector: () => dlg },
    fetch: async (url, init) => { aufrufe.push({ url, body: init.body ? JSON.parse(init.body) : undefined }); const a = antworten.shift();
      if (!a) return new Promise(() => {}); return { ok: true, status: 200, json: async () => a }; },
  };
  fenster.addEventListener = () => {};
  fenster.Dialog = { oeffnen() {}, schliessen() {} };
  Object.assign(fenster, ctx);
  vm.createContext(fenster);
  vm.runInContext(lies('assets/online.js'), fenster, { filename: 'assets/online.js' });
  return { aufrufe, geplant, angeklickt, fenster, Online: fenster.Online };
}

test('online: the invitation states rule version 1, so a fallback of the API finds no match with rule 2', opt, async () => {
  const { aufrufe, Online } = laden([{ id: 'm1', einstellungen: { start: 501, out: 'double', inn: 'straight', legs: 2, sets: 3 }, ereignis_nr: 0 }]);
  Online.einladen('konto', 'Name', { start: 501, out: 'double', inn: 'straight', legs: 2, sets: 3 });
  await new Promise((r) => setImmediate(r));
  assert.equal(aufrufe[0].url, '/api/online/einladen');
  assert.equal(aufrufe[0].body.regel, 1);
});

test('online: the acceptance states rule version 1, so a fallback of the API finds no match with rule 2', opt, async () => {
  const eingehend = { id: 'm2', von: { anzeigename: 'Name' }, einstellungen: { start: 501, out: 'double', inn: 'straight', legs: 2, sets: 3 } };
  const { aufrufe, geplant, angeklickt } = laden([{ eingehend: [eingehend] }, {}], 'complete');
  geplant[0]();   // the first poll of the incoming invitations
  await new Promise((r) => setImmediate(r));
  assert.equal(aufrufe[0].url, '/api/online/offen');
  angeklickt['.o-ja'].onclick();
  await new Promise((r) => setImmediate(r));
  assert.equal(aufrufe[1].url, '/api/online/m2/annehmen');
  assert.equal(aufrufe[1].body.regel, 1);
});

async function accept(leave) {
  const incoming = { id: 'm2', von: { anzeigename: 'Name' }, einstellungen: { start: 501, out: 'double', inn: 'straight', legs: 2, sets: 3 } };
  const { geplant, angeklickt, fenster } = laden([{ eingehend: [incoming] }, {}], 'complete');
  Object.assign(fenster, leave);
  geplant[0]();
  await new Promise((r) => setImmediate(r));
  angeklickt['.o-ja'].onclick();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  return fenster.location.href;
}

test('online: accepting during a local game leaves the page without deleting that game', opt, async () => {
  const left = [];
  const href = await accept({ leaveKeepingGame: () => left.push('kept'), verlassenFrei: () => left.push('deleted') });
  assert.deepEqual(left, ['kept']);
  assert.equal(href, '/x01?online=m2');
});

test('online: accepting on a page without stored games leaves without the question', opt, async () => {
  const left = [];
  const href = await accept({ verlassenFrei: () => left.push('left') });
  assert.deepEqual(left, ['left']);
  assert.equal(href, '/x01?online=m2');
});
