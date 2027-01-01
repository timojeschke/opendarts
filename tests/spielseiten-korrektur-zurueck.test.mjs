// BACK right after a correction takes the correction back (as UNDO of x01 does), one step per input: darts and corrections in the order they were made.
// The throw list (TW or WUERFE, the statistics), the counters and the state of the visit follow every step; a game saved in between keeps the steps.
// A correction that ends the visit or the game: the later darts do not count, they stay in the visit until OK (atc, killer, as cricket does); BACK and a second correction bring them back.
// The real page code runs in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { A, B, C, D, nm, start, wuerfe, bild, wirf, korrigiere } from './spielseiten-korrektur-hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const PAGES = ['atc', 'killer', 'shanghai', 'baseball', 'cricket'];

for (const page of PAGES) {
  test(`${page}: BACK right after a correction takes the correction back, then the darts one by one`, opt, () => {
    const { s, T } = start(page);
    wirf(T, A, B);
    const vorKorrektur = bild(T);
    korrigiere(s, T, 0, C);
    assert.deepEqual(nm(T.G.aufnahme), nm([C, B]));
    s.klick('btnUndo');
    assert.equal(bild(T), vorKorrektur, 'the visit is as before the correction, with both darts');
    s.klick('btnUndo');
    assert.deepEqual(nm(T.G.aufnahme), nm([A]), 'the next BACK takes the last dart');
    assert.equal(wuerfe(T), 1);
    s.klick('btnUndo');
    assert.equal(T.G.aufnahme.length, 0);
    assert.equal(wuerfe(T), 0);
  });

  test(`${page}: a dart after a correction goes back first, then the correction, then the dart before it`, opt, () => {
    const { s, T } = start(page);
    wirf(T, A);
    const vorKorrektur = bild(T);
    korrigiere(s, T, 0, C);
    wirf(T, B);
    assert.deepEqual(nm(T.G.aufnahme), nm([C, B]));
    s.klick('btnUndo');
    assert.deepEqual(nm(T.G.aufnahme), nm([C]), 'the dart goes back, the correction stays');
    s.klick('btnUndo');
    assert.equal(bild(T), vorKorrektur, 'now the correction goes back');
    s.klick('btnUndo');
    assert.equal(T.G.aufnahme.length, 0);
    assert.equal(wuerfe(T), 0);
  });

  test(`${page}: several corrections go back step by step`, opt, () => {
    const { s, T } = start(page);
    wirf(T, A, B, C);
    const v0 = bild(T);
    korrigiere(s, T, 0, D);
    const v1 = bild(T);
    korrigiere(s, T, 2, A);
    assert.deepEqual(nm(T.G.aufnahme), nm([D, B, A]));
    s.klick('btnUndo');
    assert.equal(bild(T), v1);
    s.klick('btnUndo');
    assert.equal(bild(T), v0);
  });

  test(`${page}: BACK without a correction still takes back the last dart`, opt, () => {
    const { s, T } = start(page);
    wirf(T, A, B);
    s.klick('btnUndo');
    assert.deepEqual(nm(T.G.aufnahme), nm([A]));
    assert.equal(wuerfe(T), 1);
  });

  test(`${page}: the steps survive a reload of the page`, opt, () => {
    const a = start(page);
    wirf(a.T, A, B);
    const vorKorrektur = bild(a.T);
    korrigiere(a.s, a.T, 0, C);
    if (a.T.TW) assert.deepEqual(nm(a.T.TW.slice(-2)), nm([C, B]), 'the throw list holds the corrected dart');
    const b = start(page, { speicher: a.s.ls, ohneStart: true });
    assert.equal(b.T.spielLaeuft, true, 'the game runs again after the reload');
    assert.deepEqual(nm(b.T.G.aufnahme), nm([C, B]));
    assert.equal(b.T.G.rueck.length, a.T.G.rueck.length, 'the saved steps come back with the game');
    if (b.T.TW) assert.deepEqual(nm(b.T.TW.slice(-2)), nm([C, B]), 'the throw list of the visit holds the corrected darts');
    b.s.klick('btnUndo');
    assert.equal(bild(b.T), vorKorrektur, 'BACK after the reload takes the correction back');
    if (b.T.TW) assert.deepEqual(nm(b.T.TW.slice(-2)), nm([A, B]), 'the throw list holds the old darts again');
  });

  test(`${page}: BACK after a correction in a bot visit stops the bot`, opt, () => {
    const { s, T } = start(page);
    T.dranIdx = T.runde.length - 1;   // the bot (the last seat) throws; its darts come in as in a bot turn
    [A, B].forEach((f) => T.dart({ ...f }, true));   // the bot's own darts
    T.korrigieren(0, { ...C });
    s.klick('btnNext');
    const nachKorrektur = bild(T);
    s.klick('btnUndo');
    assert.notEqual(bild(T), nachKorrektur);
    assert.deepEqual(nm(T.G.aufnahme), nm([A, B]));
    assert.equal(T.botHalt, true, 'the bot waits for OK');
  });
}

// A correction that ends the visit or the game: the later darts of the visit do not count (statistics, counter) and leave the visit at OK; before OK they stay.
test('atc: a correction that finishes the game: the later darts do not count and leave at OK, BACK brings them back', opt, () => {
  const { s, T } = start('atc');
  const letzte = T.GS.folge.length - 1;
  T.runde[0].s.pos = letzte;   // the seat stands on the last target
  const bull = { n: T.GS.folge[letzte], m: T.GS.folge[letzte] === 25 ? 2 : 1, x: 0, y: 0 };
  const dartsVorher = T.runde[0].s.darts, wuerfeVorher = wuerfe(T);
  wirf(T, { n: 0, m: 0 }, { n: 0, m: 0 }, { n: 0, m: 0 });
  const vorKorrektur = bild(T);
  T.korrigieren(0, bull);
  assert.equal(T.G.aufnahme.length, 3, 'the two later darts stay in the visit until OK');
  assert.equal(T.runde[0].s.darts, dartsVorher + 1);
  assert.equal(wuerfe(T), wuerfeVorher + 1, 'the throw list holds the finishing dart only');
  s.klick('btnNext');   // OK of the correction
  assert.equal(T.sieger, null, 'the winning dart asks');
  assert.equal(T.G.aufnahme.length, 3, 'the later darts stay until the game is decided');
  s.klick('btnNext');
  assert.ok(T.sieger, 'OK ends the game');
  assert.equal(T.G.aufnahme.length, 1);
  assert.equal(T.runde[0].s.darts, dartsVorher + 1);
  assert.equal(wuerfe(T), wuerfeVorher + 1);

  const zurueck = start('atc');
  zurueck.T.runde[0].s.pos = letzte;
  wirf(zurueck.T, { n: 0, m: 0 }, { n: 0, m: 0 }, { n: 0, m: 0 });
  zurueck.T.korrigieren(0, bull);
  zurueck.s.klick('btnUndo');
  assert.equal(bild(zurueck.T), vorKorrektur, 'BACK before OK: three darts, counters and throw list as before');
  assert.equal(zurueck.T.runde[0].s.darts, dartsVorher + 3);
  zurueck.s.klick('btnNext');
  assert.equal(zurueck.T.sieger, null, 'the game goes on');
});

test('atc: a correction that takes the finish away lets the visit go on with its darts', opt, () => {
  const { s, T } = start('atc');
  const letzte = T.GS.folge.length - 1;
  T.runde[0].s.pos = letzte;
  const ziel = { n: T.GS.folge[letzte], m: T.GS.folge[letzte] === 25 ? 2 : 1, x: 0, y: 0 };
  wirf(T, { n: 0, m: 0 }, ziel);
  s.klick('btnNext');   // OK
  assert.ok(T.sieger, 'the second dart finished');
  const frei = start('atc');
  frei.T.runde[0].s.pos = letzte;
  wirf(frei.T, { n: 0, m: 0 }, { n: 0, m: 0 });
  frei.T.korrigieren(1, ziel);
  frei.s.klick('btnNext');   // OK of the correction
  frei.s.klick('btnNext');   // OK of the winning dart
  assert.ok(frei.T.sieger, 'the corrected second dart finishes');
  assert.equal(frei.T.G.aufnahme.length, 2);
});

// Three seats: the thrower puts itself out with a corrected first dart, so the visit ends there.
test('killer: a correction that puts the thrower out: the later darts do not count and leave at OK, BACK brings them back', opt, () => {
  const bau = () => {
    const x = start('killer', { bots: 2 });
    const p = x.T.runde[0];
    Object.assign(p, { zahl: 17, killer: true, leben: 1, treffer: 3 });
    x.T.runde[1].zahl = 3; x.T.runde[2].zahl = 4;
    return x;
  };
  const { s, T } = bau();
  const wuerfeVorher = wuerfe(T);
  wirf(T, { n: 0, m: 0 }, { n: 0, m: 0 }, { n: 0, m: 0 });
  const vorKorrektur = bild(T);
  T.korrigieren(0, { n: 17, m: 1, x: 0, y: 0 });
  assert.equal(T.runde[0].raus, true, 'the thrower is out');
  assert.equal(T.G.aufnahme.length, 3, 'the later darts stay in the visit until OK');
  assert.equal(wuerfe(T), wuerfeVorher + 3);
  assert.equal(T.runde[0].st.darts, 1, 'only the dart that counted is in the statistics');
  s.klick('btnNext');
  s.timer.filter((x) => !x.aus).forEach((x) => x.f());   // the visit of a thrower who is out ends after a short pause
  assert.equal(wuerfe(T), wuerfeVorher + 1, 'the visit ended: the darts that did not count left the throw list');

  const zurueck = bau();
  wirf(zurueck.T, { n: 0, m: 0 }, { n: 0, m: 0 }, { n: 0, m: 0 });
  zurueck.T.korrigieren(0, { n: 17, m: 1, x: 0, y: 0 });
  zurueck.s.klick('btnUndo');
  assert.equal(bild(zurueck.T), vorKorrektur, 'BACK before OK: three darts, lives, counters and throw list as before');
  assert.equal(zurueck.T.runde[0].raus, false);
  assert.equal(zurueck.T.runde[0].st.darts, 3);
});

test('killer: a correction that wins the game for another seat: the third dart does not count and leaves at OK', opt, () => {
  const { s, T } = start('killer', { bots: 0 });   // two seats, no bot
  Object.assign(T.runde[0], { zahl: 17, killer: true, leben: 1, treffer: 3 });
  T.runde[1].zahl = 3;
  const wuerfeVorher = wuerfe(T);
  wirf(T, { n: 0, m: 0 }, { n: 0, m: 0 }, { n: 0, m: 0 });
  T.korrigieren(1, { n: 17, m: 1, x: 0, y: 0 });
  assert.equal(T.G.aufnahme.length, 3, 'the third dart stays until OK');
  s.klick('btnNext');   // OK of the correction
  assert.equal(T.sieger, null, 'the winning dart asks');
  s.klick('btnNext');
  assert.ok(T.sieger, 'only the bot is left');
  assert.equal(T.G.aufnahme.length, 2, 'OK drops the third dart');
  assert.equal(wuerfe(T), wuerfeVorher + 2);
  assert.equal(T.runde[0].st.darts, 2);
});

// Two corrections before OK: the first one may end the visit, the second one takes that away. The darts of the visit are real (the board
// still holds them), so none of them may be lost: the result is the same as with the second correction alone.
for (const page of PAGES) {
  test(`${page}: correcting the same dart twice before OK keeps the other darts`, opt, () => {
    const { T, s } = start(page);
    wirf(T, A, B, C);
    T.korrigieren(0, { ...D });
    T.korrigieren(0, { ...A });
    const direkt = start(page);
    wirf(direkt.T, A, B, C);
    direkt.T.korrigieren(0, { ...A });
    assert.deepEqual(nm(T.G.aufnahme), nm([A, B, C]));
    assert.equal(bild(T), bild(direkt.T));
    s.klick('btnNext');
    assert.equal(T.G.aufnahme.length, 3);
  });
}

test('atc: a finishing correction taken back by a second correction keeps the later darts', opt, () => {
  const bau = () => {
    const x = start('atc');
    x.T.runde[0].s.pos = x.T.GS.folge.length - 1;   // the seat stands on the last target
    return x;
  };
  const letzte = bau().T.GS.folge.length - 1;
  const ziel = { n: bau().T.GS.folge[letzte], m: 1, x: 0, y: 0 };
  const { s, T } = bau();
  wirf(T, A, B, C);
  T.korrigieren(0, { ...ziel });
  assert.equal(T.runde[0].s.darts, 1, 'the later darts do not count while the finish stands');
  T.korrigieren(0, { ...A });
  const direkt = bau();
  wirf(direkt.T, A, B, C);
  assert.equal(bild(T), bild(direkt.T), 'as if the finishing correction never happened');
  assert.equal(T.runde[0].s.darts, direkt.T.runde[0].s.darts);
  s.klick('btnNext');
  s.klick('btnNext');
  assert.equal(T.sieger, null, 'the game goes on');
  assert.equal(T.G.aufnahme.length, 0, 'the visit is over, the next seat is up');
});

test('atc: the camera gets the real darts of the visit after a finishing correction was taken back', opt, () => {
  const { s, T } = start('atc');
  const letzte = T.GS.folge.length - 1;
  T.runde[0].s.pos = letzte;
  const gemeldet = [];
  s.fenster.TD = { ende: (sitz, darts) => gemeldet.push(nm(darts)), sieg() {} };
  wirf(T, A, B, C);
  T.korrigieren(0, { n: T.GS.folge[letzte], m: 1, x: 0, y: 0 });
  T.korrigieren(0, { ...A });
  s.klick('btnNext');
  s.klick('btnNext');
  assert.deepEqual(gemeldet, [nm([A, B, C])], 'darts that really stuck are reported with their values, not as misses');
});

test('atc: BACK that brings a finishing correction back decides the game as OK would', opt, () => {
  const { s, T } = start('atc');
  T.runde[0].s.pos = T.GS.folge.length - 1;
  const ziel = { n: T.GS.folge[T.GS.folge.length - 1], m: 1, x: 0, y: 0 };
  wirf(T, A, B, C);
  T.korrigieren(0, { ...ziel });
  T.korrigieren(0, { ...A });
  s.klick('btnNext');
  assert.equal(T.sieger, null, 'the finish is gone after the second correction');
  s.klick('btnUndo');
  assert.equal(T.sieger, null, 'back to the finishing correction: the question is asked');
  s.klick('btnNext');
  assert.ok(T.sieger, 'back to the finishing correction: the game is won');
  assert.equal(T.G.aufnahme.length, 1, 'the darts that did not count left the visit');
});

test('killer: a correction that put the thrower out and was taken back keeps the later darts and the lives', opt, () => {
  const bau = () => {
    const x = start('killer', { bots: 2 });
    Object.assign(x.T.runde[0], { zahl: 17, killer: true, leben: 1, treffer: 3 });
    x.T.runde[1].zahl = 3; x.T.runde[2].zahl = 4;
    return x;
  };
  const { T } = bau();
  const darts = [{ n: 3, m: 1, x: 0, y: 0 }, { n: 0, m: 0 }, { n: 0, m: 0 }];
  wirf(T, ...darts);
  T.korrigieren(0, { n: 17, m: 1, x: 0, y: 0 });
  assert.equal(T.runde[0].raus, true);
  T.korrigieren(0, { ...darts[0] });
  const direkt = bau();
  wirf(direkt.T, ...darts);
  assert.equal(bild(T), bild(direkt.T));
  assert.equal(T.runde[0].raus, false);
  assert.deepEqual(Array.from(T.runde, (p) => p.leben), Array.from(direkt.T.runde, (p) => p.leben), 'the lives of the opponents count all three darts');
});
