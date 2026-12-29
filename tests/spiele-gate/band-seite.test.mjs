// The end band check in the six games of this branch: every game states its winner for the band,
// and the planted error "the last seat is shown as the winner" is found.
import test from 'node:test';
import assert from 'node:assert/strict';
import { beschreibung } from './spiele.mjs';
import { bandUnterschied } from './ende-pruefung.mjs';
import { bandSieger, bandSiegerX01 } from './band-seite.mjs';
import { s8 } from './s8-fehler.mjs';
import { FEHLER_X01 } from './fehler-x01.mjs';
import { FEHLER_CRICKET } from './fehler-cricket.mjs';
import { FEHLER_ATC } from './fehler-atc.mjs';
import { FEHLER_KILLER } from './fehler-killer.mjs';
import { FEHLER_SHANGHAI } from './fehler-shanghai.mjs';
import { FEHLER_BASEBALL } from './fehler-baseball.mjs';

const SPIELE = { x01: FEHLER_X01, cricket: FEHLER_CRICKET, atc: FEHLER_ATC, killer: FEHLER_KILLER, shanghai: FEHLER_SHANGHAI, baseball: FEHLER_BASEBALL };

test('band: every game states the winner of the band, and without it the gate is red', async () => {
  for (const game of Object.keys(SPIELE)) {
    const def = await beschreibung(game);
    assert.equal(def.endeAktionen, true, `${game}: endeAktionen`);
    assert.equal(typeof def.bandSoll, 'function', `${game}: bandSoll`);
    assert.equal(def.bandSoll({ winner: 1 }), 1);
    assert.equal(def.bandSoll({ winner: null }), null);
    const sicht = { band: () => 0 };
    assert.equal(bandUnterschied(def, sicht, { winner: 0 }), null);
    assert.deepEqual(bandUnterschied(def, sicht, { winner: 1 }), { feld: 'band', a: 0, b: 1 });
    const ohne = { ...def, bandSoll: undefined };
    assert.equal(bandUnterschied(ohne, sicht, { winner: 0 })?.feld, 'bandSoll', `${game}: a missing bandSoll must be a deviation`);
  }
});

test('band: an end display that is missing after the end is null, so it differs from the winner', () => {
  const runde = [{ name: 'P1' }, { name: 'P2' }];
  const seite = (T, html, text) => ({ T, timer: [], eigenschaften: { ergBand: { innerHTML: html } }, elemente: { stTitel: { children: [{}, { textContent: text }] } } });
  assert.equal(bandSieger(seite({ sieger: runde[1], runde }, '', ''))(), null);
  assert.equal(bandSiegerX01(seite({ spielVorbei: true, matchSieger: runde[1], runde }, '', ''))(), null);
  assert.equal(bandSieger(seite({ sieger: runde[1], runde }, '<span>Sieg. P2</span>', ''))(), 1);
  assert.equal(bandSieger(seite({ sieger: null, runde }, '', ''))(), undefined, 'the game runs');
  assert.equal(bandSieger(seite({ sieger: runde[0], runde: [runde[0]] }, '', ''))(), undefined, 'single player');
  assert.equal(bandSiegerX01(seite({ spielVorbei: true, matchSieger: runde[0], runde: [runde[0]] }, '', ''))(), undefined);
});

test('band: the planted error "the last seat is shown as the winner" is found in every game', async () => {
  for (const [game, liste] of Object.entries(SPIELE)) {
    const fehler = liste.find((f) => f.id === `${game}-letzter-als-sieger`);
    assert.ok(fehler, `${game}: planted error missing`);
    const r = await s8(game, { partien: 40, seed: 424242, jobs: 2, liste: [fehler] });
    assert.equal(r.ergebnisse[0].gefunden, true, `${game}: ${r.probleme.join('; ')}`);
  }
});
