// "Game shot!" is announced once for every check the page books. Single fixed sequences are not enough (a sequence can end with no
// call at all), so this test also plays many short random sequences of miss, correction to a check or a miss, the KORRIGIEREN button of the
// check question, BACK, OK and reload; a correction may replace any dart of the visit. By the rule of the game a check is given up once its
// dart is gone (BACK), a correction without it is confirmed, or another dart is thrown after BACK took back the correction that made it (BACK
// over that dart takes this back). It is also over when the visit ends or a reload leads into a state without it; BACK over that end makes
// it valid again, except in x01, where the call is due again. The call of a check given up does not count
// for the booked one; every booked check needs exactly one call that does.
// A reload from a state saved without the flag "gs" (an older version) cannot know whether the call was made and asks quietly, so such an
// attempt may stay silent but never call twice. The real page code runs in the stub DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';
import { rng } from './spiele-gate/zufall.mjs';
import * as a121 from './spiele-gate/seite-121.mjs';
import * as leiter from './spiele-gate/seite-leiter170.mjs';
import * as zufall from './spiele-gate/seite-random.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ get G(){return G}, dart, korrigieren, spiel, sitzung, get gesperrt(){return gesperrt}, get korrOffen(){return korrOffen}, frageKorr, get dran(){return dranIdx},
  get LEGLOG(){return typeof LEGLOG==='undefined'?null:LEGLOG}, get legAufn(){return typeof LEGLOG==='undefined'?0:pStat(P()).legAufn} };`;
const SPIELSTAND_JS = lies('assets/spielstand.js');
const MISS = { n: 0, m: 0, x: 0, y: -100 }, D20 = { n: 20, m: 2, x: 0, y: -100 };
const ZIEL = 40;   // the target of every attempt: D20 checks it
const SEITEN = ['121', '61', 'leiter170', 'random', 'x01'];
// x01 keeps its settings; enough legs so that no sequence ends the match.
const x01Einst = (spieler) => ({ 'tjx01.v1': JSON.stringify({ mit: spieler.map((_, i) => i), profile: spieler.map((name) => ({ name })),
  einst: { start: 170, out: 'double', inn: 'straight', legs: 50, sets: 0, setsWahl: 3, anwurf: 'reihe', bullRegel: 'pdc', botTempo: 1 } }) });

function lade(seite, speicher = {}) {
  const s = ladeSeite({
    datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) }, speicher,
    vorher: (f) => { vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }); },
  });
  s.gesagt = 0;
  s.fenster.CALLER = { sage: (text) => { if (String(text).startsWith('Game shot')) s.gesagt += 1; } };
  return s;
}
const aufZiel = (s) => { const g = s.T.G; g.rest = g.startRest = g.ziel = ZIEL; };

// A page that starts a game and keeps the target at ZIEL; reload() loads the stored game again into a new page.
function spielStart(seite, spieler = ['P1']) {
  const s = lade(seite, seite === 'x01' ? x01Einst(spieler) : {});
  s.elemente.sLos.onclick();
  aufZiel(s);
  return s;
}

const druckeOk = (s) => s.elemente.btnNext.onclick();
const druckeZurueck = (s) => s.elemente.btnUndo.onclick();
const darfKorrigieren = (s) => s.T.spiel().aufnahme.length > 0 && !(s.T.spiel().offen && s.T.gesperrt);
// Corrects any dart of the running visit and returns its index.
function korrigiereEinen(s, wuerfel, f) {
  const i = Math.floor(wuerfel() * s.T.spiel().aufnahme.length);
  s.T.korrigieren(i, { ...f });
  return i;
}
const AKTIONEN = [
  ['miss', (s) => !s.T.gesperrt && !s.T.korrOffen && !s.T.spiel().offen && s.T.spiel().aufnahme.length < 2, (s) => s.T.dart({ ...MISS })],
  ['korrCheck', darfKorrigieren, (s, wuerfel) => korrigiereEinen(s, wuerfel, D20)],
  ['korrMiss', darfKorrigieren, (s, wuerfel) => korrigiereEinen(s, wuerfel, MISS)],
  ['korrKnopf', (s) => !!s.T.spiel().offen && s.T.gesperrt, (s) => s.T.frageKorr()],
  ['zurueck', () => true, druckeZurueck],
  ['ok', (s) => s.T.spiel().offen || s.T.korrOffen || s.T.spiel().aufnahme.length > 0, druckeOk],
  ['neuladen', () => true, null],
  ['neuladenAlt', () => true, null],
];

// How often each action is drawn: the checks come through a correction followed by OK, so these are drawn most.
const GEWICHT = { miss: 3, korrCheck: 5, korrMiss: 3, korrKnopf: 8, zurueck: 3, ok: 6, neuladen: 1, neuladenAlt: 1 };
// Draws one of the actions the page allows now, by weight.
function ziehe(s, wuerfel) {
  const erlaubte = AKTIONEN.filter(([, erlaubt]) => erlaubt(s)).flatMap((a) => Array(GEWICHT[a[0]]).fill(a));
  return erlaubte[Math.floor(wuerfel() * erlaubte.length)];
}
// The visit that is running: x01 counts visits per leg, the other pages keep a list of them.
const besuch = (s) => (s.T.LEGLOG ? `${s.T.LEGLOG.length}:${s.T.dran}:${s.T.legAufn}` : `${s.T.dran}:${(s.T.spiel().liste || []).length}`);
// Attempts decided and checks booked so far; in x01 every booked check wins a leg.
const gebuchte = (s) => (s.T.LEGLOG ? { versuche: s.T.LEGLOG.length, checks: s.T.LEGLOG.length } : s.T.sitzung());

// The stored game as an older version wrote it: the undo states without the flag "gs".
const ohneMerker = (ls) => Object.fromEntries(Object.entries(ls).map(([k, v]) => {
  const stand = JSON.parse(v);
  if (!stand?.state?.undo) return [k, v];
  const undo = stand.state.undo.map((u) => { const { gs, ...rest } = JSON.parse(u); return JSON.stringify(rest); });
  return [k, JSON.stringify({ ...stand, state: { ...stand.state, undo } })];
}));

// Plays one sequence; returns the log of the actions, the number of checks it booked and the first fault, if any.
function spieleFolge(seite, anfang, schritte, wuerfel) {
  let s = spielStart(seite);
  const log = [];
  // Calls up to "vorbei" belong to booked attempts or to checks given up; "davor" is the mark before the last give-up (BACK can revoke it).
  let vorbei = 0, davor = 0, versuche = 0, checks = 0, alterStand = false, checkDart = 0;   // the number of the dart of the last call
  const aufgeben = () => { if (vorbei < s.gesagt) { davor = vorbei; vorbei = s.gesagt; } };
  const vorWurf = [];   // vorbei before the throw of dart n, valid again when BACK takes that dart out
  const vorEnde = {};   // vorbei before a visit ended, by the visit that followed
  for (let schritt = 0; schritt < schritte; schritt++) {
    const [name, , tu] = schritt < anfang.length ? AKTIONEN.find((a) => a[0] === anfang[schritt]) : ziehe(s, wuerfel);
    log.push(name);
    const vorher = besuch(s), bestaetigt = name === 'ok' && s.T.korrOffen, darts = s.T.spiel().aufnahme.length;
    if (name === 'neuladen' || name === 'neuladenAlt') {
      const gesagt = s.gesagt;
      if (name === 'neuladenAlt') alterStand = true;
      s = lade(seite, name === 'neuladenAlt' ? ohneMerker(s.ls) : s.ls); s.gesagt = gesagt;
      if (s.T.spiel().rest !== 0) aufgeben();
      continue;
    }
    const gesagtVorher = s.gesagt;
    const index = tu(s, wuerfel);
    if (name.startsWith('korr') && name !== 'korrKnopf') log[log.length - 1] += `@${index}`;
    if (s.gesagt > gesagtVorher) checkDart = s.T.spiel().aufnahme.length;
    const st = gebuchte(s);
    const dartWeg = name === 'zurueck' && s.T.spiel().aufnahme.length < checkDart;
    if (st.versuche > versuche) {
      if (st.checks > checks) {
        const anzahl = s.gesagt - vorbei;
        if (anzahl > 1 || (anzahl < 1 && !alterStand)) return { log, gebucht: checks, fehler: `a booked check was announced ${anzahl} times` };
      }
      vorbei = davor = s.gesagt; alterStand = false;
      if (!s.T.spiel().offen) aufZiel(s);
    } else if (name === 'zurueck' && s.T.spiel().offen?.art === 'check') {
      if (vorbei === s.gesagt) vorbei = davor;   // the check given up is asked again (quietly), its call counts again
    } else if (name === 'miss') {
      vorWurf[darts + 1] = vorbei; aufgeben();   // a dart is only thrown while no check stands
    } else if (name === 'zurueck' && !dartWeg && besuch(s) === vorher && s.T.spiel().aufnahme.length === darts - 1 && darts in vorWurf) {
      vorbei = vorWurf[darts];
    } else if (name === 'zurueck' && !s.T.LEGLOG && !dartWeg && besuch(s) !== vorher && vorher in vorEnde) {
      vorbei = vorEnde[vorher];
    } else if (name !== 'zurueck' && besuch(s) !== vorher) {
      vorEnde[besuch(s)] = vorbei; aufgeben();
      if (s.T.LEGLOG) davor = vorbei;   // x01: a visit that ended gives its check up for good
    } else if (dartWeg || besuch(s) !== vorher || (bestaetigt && s.T.spiel().rest !== 0)) aufgeben();
    versuche = st.versuche; checks = st.checks;
  }
  return { log, gebucht: checks };
}

// Fixed sequences with a check taken back: the call of the withdrawn check does not silence the next one, and BACK over several corrections
// does not call a second time.
const korrigiere = (f, i = 0) => (s) => s.T.korrigieren(i, { ...f });
const wurf = (f) => (s) => s.T.dart({ ...f });
const knopf = (s) => s.T.frageKorr();
const FESTE = {
  'check, correction to a miss, OK, the visit goes on, a later dart corrected to a check': {
    ansagen: 2, schritte: [wurf(D20), knopf, korrigiere(MISS), druckeOk, wurf(MISS), wurf(MISS), druckeOk, wurf(MISS), korrigiere(D20), druckeOk, druckeOk],
  },
  'check, correction to a miss, OK, the same visit corrected to a check again': {
    ansagen: 2, schritte: [wurf(D20), knopf, korrigiere(MISS), druckeOk, korrigiere(D20), druckeOk, druckeOk],
  },
  'check, correction to a miss, OK, BACK, OK': {
    ansagen: 1, schritte: [wurf(D20), knopf, korrigiere(MISS), druckeOk, druckeZurueck, druckeOk],
  },
  'check, BACK removes the dart, the next visit is corrected to a check': {
    ansagen: 2, schritte: [wurf(D20), knopf, druckeZurueck, wurf(MISS), wurf(MISS), wurf(MISS), druckeOk, wurf(MISS), korrigiere(D20), druckeOk, druckeOk],
  },
  'check, BACK removes the dart, the same visit is corrected to a check': {
    ansagen: 2, schritte: [wurf(D20), knopf, druckeZurueck, wurf(MISS), korrigiere(D20), druckeOk, druckeOk],
  },
  'check, BACK takes back the correction, a new dart is corrected to a check': {
    ansagen: 2, schritte: [wurf(MISS), korrigiere(D20), druckeOk, knopf, druckeZurueck, wurf(MISS), korrigiere(D20, 1), druckeOk, druckeOk],
  },
  // Decided: without a new dart it is still the same check, so it is not called again.
  'check, BACK takes back the correction, the same dart is corrected to a check again': {
    ansagen: 1, schritte: [wurf(MISS), korrigiere(D20), druckeOk, knopf, druckeZurueck, korrigiere(D20), druckeOk, druckeOk],
  },
  'several corrections, OK, KORRIGIEREN, BACK, BACK, OK': {
    ansagen: 1, schritte: [wurf(MISS), korrigiere(D20), korrigiere(MISS), korrigiere(D20), druckeOk, knopf, druckeZurueck, druckeZurueck, druckeOk, druckeOk],
  },
};
for (const seite of SEITEN) {
  for (const [name, { ansagen, schritte }] of Object.entries(FESTE)) {
    test(`${seite}: ${name}: ${ansagen} call(s), 1 booked check`, opt, () => {
      const s = spielStart(seite);
      schritte.forEach((tu) => tu(s));
      assert.equal(gebuchte(s).checks, 1, 'one check booked');
      assert.equal(s.gesagt, ansagen);
    });
  }

  test(`${seite}: a new game forgets the call of an abandoned check`, opt, () => {
    const s = spielStart(seite);
    s.T.dart({ ...D20 }); s.T.frageKorr();
    s.elemente.sLos.onclick(); aufZiel(s);
    s.T.dart({ ...MISS }); s.T.korrigieren(0, { ...D20 }); druckeOk(s);
    assert.equal(s.gesagt, 2);
  });
}

// Two players against: the call belongs to the visit of one player, also when BACK leads over the change of player.
const GEGEN_ZWEI = {
  121: { adapter: a121, cfg: { players: 2 } },
  leiter170: { adapter: leiter, cfg: { mode: 'against', players: 2, from: 40, to: 40, onlyCheckable: 0, darts: 12, plus: 1, fail: 'stay' } },
  random: { adapter: zufall, cfg: { mode: 'against', players: 2, from: 40, to: 40, onlyCheckable: 0, darts: 12, rounds: 5 } },
};
for (const [seite, k] of Object.entries(GEGEN_ZWEI)) {
  test(`${seite}, two players: BACK from the second player's check into the first player's visit, correction to a check: called again`, opt, () => {
    const s = k.adapter.neuesSpiel(k.cfg, rng(1));
    const T = s.seite.T;
    let gesagt = 0;
    s.seite.fenster.CALLER = { sage: (text) => { if (String(text).startsWith('Game shot')) gesagt += 1; } };
    const stelleZiel = () => { T.spiel().rest = T.spiel().startRest = ZIEL; };
    stelleZiel(); s.wurf({ ...MISS }); s.weiter(); stelleZiel();   // player 1 ends the visit, player 2 is up
    s.wurf({ ...D20 });
    assert.equal(gesagt, 1, 'the check of player 2');
    s.seite.T.frageKorr(); s.zurueck(); s.zurueck();   // takes out the dart of player 2, then reopens the visit of player 1
    s.korrigiereOffen(0, { ...D20 }); s.weiter();
    assert.equal(T.spiel().rest, 0, 'the check of player 1 stands');
    assert.equal(gesagt, 2, 'the check of player 1 is called');
  });
}

test('x01, two players: BACK from the second player\'s check into the first player\'s visit, correction to a check: called again', opt, () => {
  const s = spielStart('x01', ['P1', 'P2']);
  s.T.dart({ ...MISS }); s.T.dart({ ...MISS }); druckeOk(s); aufZiel(s);   // player 1 ends the visit, player 2 is up
  s.T.dart({ ...D20 });
  assert.equal(s.gesagt, 1, 'the check of player 2');
  s.T.frageKorr(); druckeZurueck(s); druckeZurueck(s);   // takes out the dart of player 2, then the last one of player 1
  s.T.korrigieren(0, { ...D20 }); druckeOk(s);
  assert.equal(s.T.spiel().rest, 0, 'the check of player 1 stands');
  assert.equal(s.gesagt, 2, 'the check of player 1 is called');
});

// A state saved without the flag holds a check as called: BACK to it stays quiet.
for (const seite of SEITEN) {
  test(`${seite}: check taken back, reload from a save without the flag, BACK to the check, OK: not called again`, opt, () => {
    let s = spielStart(seite);
    [wurf(D20), knopf, korrigiere(MISS), druckeOk].forEach((tu) => tu(s));
    const gesagt = s.gesagt;
    s = lade(seite, ohneMerker(s.ls)); s.gesagt = gesagt;
    druckeZurueck(s);
    assert.equal(s.T.spiel().offen?.art, 'check', 'the check is asked again');
    druckeOk(s);
    assert.equal(gebuchte(s).checks, 1, 'one check booked');
    assert.equal(s.gesagt, 1);
  });
}

const ANFAENGE = [[], ['miss', 'korrCheck', 'ok'], ['miss', 'korrCheck', 'ok', 'korrKnopf', 'zurueck']];
for (const seite of SEITEN) {
  test(`${seite}: every booked check is announced exactly once in 300 random sequences of 18 steps`, opt, async () => {
    const wuerfel = rng(20261225), probleme = [];
    let gebucht = 0;
    for (let i = 0; i < 300 && probleme.length < 3; i++) {
      if (i % 20 === 0) await new Promise(setImmediate);   // lets node free the pages of the sequences played before
      // Taking a check back matters where one was announced: two of three sequences start there, at the open question or after its correction
      // was taken back.
      const r = spieleFolge(seite, ANFAENGE[i % ANFAENGE.length], 18, wuerfel);
      gebucht += r.gebucht;
      if (r.fehler) probleme.push(`${r.fehler}: ${r.log.join(' ')}`);
    }
    assert.deepEqual(probleme, []);
    assert.ok(gebucht >= 60, `the sequences must book checks, they booked ${gebucht}`);
  });
}
