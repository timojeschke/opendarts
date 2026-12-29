// UNDO inside a bot visit brings back the check or bust question of a corrected visit. The bot must stay halted:
// the buttons of the question (CORRECT, OK) work for the human and the bot tick does not confirm the question.
// Real page code in the stub-DOM harness (tests/seite-lauf.mjs); timers and the bot tick are driven by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const PAGES = ['x01', 'leiter170', 'random'];
const SPIELSTAND_JS = lies('assets/spielstand.js');
const ENDE = `\n;globalThis.__T={ dart, zurueck, aufnahmeEnde, P, korrOk, korrigieren, frageStellen, frageKorr, spiel, get EINST(){return EINST},
  get botHalt(){return botHalt}, get korrIdx(){return korrIdx}, get gesperrt(){return gesperrt}, set botNaechste(v){ botNaechste=v } };`;
const WUERFE = [{ n: 1, m: 1, x: 10, y: -90 }, { n: 5, m: 1, x: -30, y: -80 }, { n: 20, m: 1, x: 2, y: -130 }];

function load(page) {
  const timer = [], takt = []; let id = 0;
  const next = {}; next.click = () => next.onclick();
  const s = ladeSeite({ datei: page + '.html', pfad: '/' + page, ende: ENDE, elemente: { stat: element({ hidden: true }), btnNext: element(next) },
    fenster: { setTimeout: (f) => { timer.push({ id: ++id, f }); return id; }, clearTimeout: (i) => { const k = timer.findIndex((t) => t.id === i); if (k >= 0) timer.splice(k, 1); },
      setInterval: (f) => { takt.push(f); return 0; } },
    vorher: (f) => vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }) });
  const lauf = (n = 1) => { for (let i = 0; i < n; i++) { s.T.botNaechste = 0; timer.splice(0).forEach((t) => t.f()); takt.forEach((f) => f()); } };
  const tippe = (id) => s.eigenschaften.erg.onclick({ target: { closest: () => ({ id }) } });
  return { ...s, lauf, tippe, next };
}
// The bot is on turn with one dart. A bust question stood open, was corrected and confirmed with OK; then UNDO brings the question back.
function botFrageZurueck(page) {
  const s = load(page), T = s.T;
  if (['zusammen', 'gegen'].includes(T.EINST.modus)) T.EINST.modus = 'gegen';
  s.elemente.sBot.onclick(); s.elemente.sLos.onclick();
  for (let i = 0; i < 4 && !T.P().bot; i++) { WUERFE.forEach((f) => T.dart({ ...f })); T.aufnahmeEnde(true); }
  for (let i = 0; i < 12 && T.spiel().aufnahme.length < 1; i++) s.lauf();
  assert.equal(T.spiel().aufnahme.length, 1, 'the bot threw one dart');
  T.frageStellen('bust', '', false);
  T.frageKorr();
  T.korrigieren(0, { n: 5, m: 1 }); T.korrOk();
  T.zurueck();
  assert.ok(T.spiel().offen, 'UNDO brought the question back');
  assert.equal(T.botHalt, true, 'the bot is halted');
  return s;
}

for (const page of PAGES) {
  test(`${page}: CORRECT on the question that UNDO brought back in a bot visit corrects, the bot does not confirm it`, opt, () => {
    const s = botFrageZurueck(page);
    s.tippe('fKorr');
    assert.ok(s.T.korrIdx >= 0, 'correction of the last dart is open');
    assert.equal(s.T.botHalt, true, 'the bot stays halted');
    s.lauf(12);
    assert.ok(s.T.spiel().offen, 'the bot did not confirm the question');
  });

  test(`${page}: OK on the question that UNDO brought back in a bot visit confirms it and lifts the halt`, opt, () => {
    const s = botFrageZurueck(page);
    s.tippe('fOk');
    assert.ok(!s.T.spiel().offen, 'question confirmed');
    assert.equal(s.T.botHalt, false);
  });

  test(`${page}: the bot tick does not confirm the question that UNDO brought back`, opt, () => {
    const s = botFrageZurueck(page);
    s.lauf(12);
    assert.ok(s.T.spiel().offen, 'question still open');
    assert.equal(s.T.botHalt, true);
  });

  test(`${page}: the OK button and Enter answer the question that UNDO brought back`, opt, () => {
    const a = botFrageZurueck(page);
    a.next.onclick();
    assert.ok(!a.T.spiel().offen, 'OK button confirms');
    const b = botFrageZurueck(page);
    b.taste('Enter');
    assert.ok(!b.T.spiel().offen, 'Enter confirms');
  });
}
