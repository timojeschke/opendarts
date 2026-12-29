// Bot halt on every page with bots: ZURÜCK during a bot turn stops the bot, the band BOT PAUSIERT stays,
// a correction in the bot turn halts it too, and the bot only goes on after OK (button), a tap on the band or Enter.
// A halted bot stays halted after a reload (assets/spielstand.js stores the halt flag).
// Closing the statistics or the start window brings the pause band back, and a new game starts without the halt of the previous one.
// The real page code runs in the stub-DOM harness (tests/seite-lauf.mjs). Timers and the 200 ms bot tick are driven by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const PAGES = ['x01', '100darts', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20'];
const SPIELSTAND_JS = lies('assets/spielstand.js');
const ENDE = `\n;globalThis.__T={ dart, zurueck, aufnahmeEnde, P, korrStart, korrOk, korrigieren, statistikZeigen, get korrOffen(){return korrOffen},
  endeFragen: typeof endeFragen==='function'?endeFragen:null, waitForPull: typeof anwurfBand==='function'?()=>{ anwurfWartet=true; wartenAufZiehen=true }:null,
  spiel: typeof spiel==='function'?spiel:null, get BOTS(){return BOTS}, get EINST(){return EINST}, get D(){return D},
  get spielLaeuft(){return spielLaeuft}, get botHalt(){return botHalt}, set botNaechste(v){ if(typeof botNaechste!=='undefined') botNaechste=v },
  get n(){ return (typeof spiel==='function'?spiel():G).aufnahme.length } };`;
const WUERFE = [{ n: 1, m: 1, x: 10, y: -90 }, { n: 5, m: 1, x: -30, y: -80 }, { n: 20, m: 1, x: 2, y: -130 }];

// The bot throws the same darts in every run: with real chance its second dart now and then ends the visit, and ZURÜCK then waits for that question
const FIXED_DICE = 'let dice = 7; Math.random = () => (dice = (dice * 16807) % 2147483647) / 2147483647;';
function load(page, speicher = {}) {
  const timer = [], takt = []; let id = 0;
  const band = {};
  // Enter calls btnNext.click() on some pages: the stub button forwards the click to the onclick the page set
  const next = {}; next.click = () => next.onclick();
  const s = ladeSeite({ datei: page + '.html', pfad: '/' + page, speicher, ende: ENDE, elemente: { stat: element({ hidden: true }), ergBand: element(band), btnNext: element(next) },
    fenster: { setTimeout: (f) => { timer.push({ id: ++id, f }); return id; }, clearTimeout: (i) => { const k = timer.findIndex((t) => t.id === i); if (k >= 0) timer.splice(k, 1); },
      setInterval: (f) => { takt.push(f); return 0; } },
    vorher: (f) => { vm.runInContext(FIXED_DICE, f); vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }); } });
  // One step of time: the timers queued so far run once, then every bot tick (the 200 ms interval of the x01-style pages)
  const lauf = (n = 1) => { for (let i = 0; i < n; i++) { s.T.botNaechste = 0; timer.splice(0).forEach((t) => t.f()); takt.forEach((f) => f()); } };
  return { ...s, lauf, band, next };
}
// Human throws a full visit, then the bot is on turn and has thrown exactly one dart
function botMitEinemDart(page, speicher) {
  const s = load(page, speicher), T = s.T;
  if (['zusammen', 'gegen'].includes(T.EINST.modus)) T.EINST.modus = 'gegen';
  s.elemente.sBot.onclick(); s.elemente.sLos.onclick();
  if (T.AUSLOS !== undefined) T.AUSLOS = null;
  for (let i = 0; i < 4 && !T.P().bot; i++) { WUERFE.forEach((f) => T.dart({ ...f })); T.aufnahmeEnde(true); }   // humans first, the bot is the last player
  assert.ok(T.P().bot, 'the bot is on turn');
  for (let i = 0; i < 12 && T.n < 1; i++) s.lauf();
  assert.equal(T.n, 1, 'the bot threw one dart');
  return s;
}
// A band taken down keeps its content: it is on screen only while #erg has 'an' and not yet 'raus'
const bandUp = (s) => { const c = s.fenster.document.getElementById('erg').classList; return c.contains('an') && !c.contains('raus'); };
const pauseBandUp = (s) => bandUp(s) && /BOT PAUSIERT/.test(s.band.innerHTML);
const haelt = (s) => { assert.equal(s.T.botHalt, true, 'bot halted'); assert.ok(bandUp(s), 'a band is up'); assert.match(s.band.className, /\bpause\b/, 'band BOT PAUSIERT'); assert.match(s.band.innerHTML, /BOT PAUSIERT/); };
const steht = (s, n) => { s.lauf(12); assert.equal(s.T.n, n, 'the bot does not go on by itself'); assert.equal(s.T.botHalt, true); };

// The two ways that take the pause band down and come back to the running game
const statisticsAndBack = (s) => { s.T.statistikZeigen(); s.klick('stWeiter'); };
const startWindowAndBack = (s) => { s.T.statistikZeigen(); s.klick('stNeu'); s.klick('setupZu'); };
const WINDOWS = [['the statistics', statisticsAndBack], ['the start window', startWindowAndBack]];
// NEW GAME where only bots play: a second bot joins and every human leaves, so a bot begins
function newGameBotBegins(s, behindTheWindow = () => {}) {
  s.T.statistikZeigen(); s.klick('stNeu');
  behindTheWindow();
  s.elemente.sBot.onclick();
  for (let i = 0; i < 4; i++) {
    const row = { dataset: { ichweg: String(i) } };
    s.eigenschaften.sListe.onclick({ target: { closest: () => row } });
  }
  s.elemente.sLos.onclick();
}

for (const page of PAGES) {
  test(`${page}: a new game after a halt: the beginning bot throws, no pause band`, opt, () => {
    const s = botMitEinemDart(page);
    s.klick('btnUndo'); haelt(s);
    newGameBotBegins(s);
    assert.ok(s.T.P().bot, 'a bot begins');
    for (let i = 0; i < 12 && s.T.n < 1; i++) s.lauf();
    assert.equal(s.T.n, 1, 'the bot throws');
    assert.equal(s.T.botHalt, false);
    assert.ok(!pauseBandUp(s), 'no pause band');
  });

  test(`${page}: a pause band that came up behind the start window does not stand over the new game`, opt, () => {
    const s = botMitEinemDart(page);
    for (let i = 0; i < 12 && s.T.n < 2; i++) s.lauf();
    s.klick('btnUndo'); haelt(s);
    s.T.korrStart(null);
    newGameBotBegins(s, () => { s.T.korrOk(); haelt(s); });   // the camera reports the pull while the window is open
    assert.ok(!pauseBandUp(s), 'no pause band');
  });

  for (const [name, andBack] of WINDOWS) {
    test(`${page}: back from ${name} the pause band stands again and OK lets the bot go on`, opt, () => {
      const s = botMitEinemDart(page);
      s.klick('btnUndo'); haelt(s);
      andBack(s);
      haelt(s); steht(s, 0);
      s.next.onclick();
      for (let i = 0; i < 12 && s.T.n < 1; i++) s.lauf();
      assert.equal(s.T.n, 1, 'the bot throws again');
    });

    test(`${page}: back from ${name} without a halt there is no pause band`, opt, () => {
      const s = botMitEinemDart(page);
      andBack(s);
      assert.equal(s.T.botHalt, false, 'nothing halts the bot');
      assert.ok(!pauseBandUp(s), 'no pause band');
      for (let i = 0; i < 12 && s.T.n < 2; i++) s.lauf();
      assert.equal(s.T.n, 2, 'the bot goes on by itself');
    });
  }

  test(`${page}: back from the statistics an open correction has no pause band until OK`, opt, () => {
    const s = botMitEinemDart(page);
    for (let i = 0; i < 12 && s.T.n < 2; i++) s.lauf();
    s.klick('btnUndo'); haelt(s);
    s.T.korrStart(null);
    statisticsAndBack(s);
    assert.equal(s.T.korrOffen, true, 'the correction stays open');
    assert.ok(!pauseBandUp(s), 'the darts stay free to tap');
    s.T.korrOk();
    haelt(s);
  });

  test(`${page}: ZURÜCK in the bot turn halts the bot, the band stays, no dart without OK`, opt, () => {
    const s = botMitEinemDart(page);
    assert.ok(s.klick('btnUndo'), 'UNDO button works');
    assert.equal(s.T.n, 0, 'the last bot dart is rewound');
    haelt(s); steht(s, 0);
  });

  test(`${page}: a correction in the bot turn halts the bot, OK does not start it again`, opt, () => {
    const s = botMitEinemDart(page);
    s.T.korrStart(null); s.T.korrOk();
    haelt(s); steht(s, 1);
  });

  for (const [weg, los] of [['OK button', (s) => s.next.onclick()], ['tap on the band', (s) => s.klick('erg')], ['Enter', (s) => s.taste('Enter')]]) {
    test(`${page}: ${weg} resumes the halted bot`, opt, () => {
      const s = botMitEinemDart(page);
      s.klick('btnUndo'); haelt(s);
      los(s);
      assert.equal(s.T.botHalt, false, 'halt lifted');
      for (let i = 0; i < 12 && s.T.n < 1 && s.T.P().bot; i++) s.lauf();
      assert.ok(s.T.n >= 1 || !s.T.P().bot, 'the bot throws again');
    });
  }

  test(`${page}: a halted bot stays halted after a reload`, opt, () => {
    const a = botMitEinemDart(page);
    a.klick('btnUndo'); haelt(a);
    const b = load(page, a.ls);
    assert.equal(b.T.spielLaeuft, true, 'the game runs again');
    assert.ok(b.T.P().bot, 'the bot is still on turn');
    haelt(b); steht(b, 0);
  });
}

// A check or bust question, the end band of the game and the band of the bull-off winner go before the pause band
for (const page of ['x01', 'random', 'leiter170']) {
  test(`${page}: back from the statistics the bust question of the halted bot goes before the pause band`, opt, () => {
    const s = botMitEinemDart(page);
    const visit = s.T.spiel(), [first] = visit.aufnahme;
    Object.assign(visit, { startRest: 40, rest: 40 - first.n * first.m, drin: true, startDrin: true });
    s.T.korrigieren(0, { n: 20, m: 3, x: 0, y: -100 });
    s.T.korrOk();
    assert.match(s.band.className, /\bbust\b/, 'the question is asked');
    statisticsAndBack(s);
    assert.ok(bandUp(s), 'a band is up');
    assert.match(s.band.className, /\bbust\b/, 'the question stands, not the pause band');
  });
}

for (const page of ['bobs27', 'doppelrunde']) {
  test(`${page}: back from the statistics the waiting end of the game goes before the pause band`, opt, () => {
    const s = botMitEinemDart(page);
    s.klick('btnUndo'); haelt(s);
    s.T.endeFragen(true);
    statisticsAndBack(s);
    assert.ok(bandUp(s), 'a band is up');
    assert.ok(!pauseBandUp(s), 'the end band stands, not the pause band');
  });
}

test('x01: back from the statistics the band of the player who begins goes before the pause band', opt, () => {
  const s = botMitEinemDart('x01');
  s.klick('btnUndo'); haelt(s);
  s.T.waitForPull();
  statisticsAndBack(s);
  assert.ok(bandUp(s), 'a band is up');
  assert.match(s.band.className, /\bset\b/, 'the band of the player who begins stands');
});
