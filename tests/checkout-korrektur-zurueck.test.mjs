// 121, 61, leiter170 and random: a checkout is corrected into a bust and confirmed, then UNDO brings the checkout back.
// OK must count the check exactly once (attempts and checks of the session), like a game without the correction.
// Real page code in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, frageOk, frageKorr, korrigieren, zurueck, spiel, sitzung, get dranIdx(){return dranIdx} };`;
const T20 = { n: 20, m: 3 };
// Per page: the darts of a checkout, the dart that is corrected, and a fixed first target (random draws it from Math.random)
const SEITEN = {
  '121': { darts: [[20, 3], [11, 1], [25, 2]], korrIdx: 1 },   // 121 = T20 + S11 + bull; T20 for S11 leaves 1
  '61': { darts: [[11, 1], [25, 2]], korrIdx: 0 },             // 61 = S11 + bull; T20 for S11 overshoots
  leiter170: { darts: [[11, 1], [25, 2]], korrIdx: 0 },        // starts on 61
  random: { darts: [[7, 3], [25, 2]], korrIdx: 0, ziel: 71 },  // T7 + bull
};

function lade(seite) {
  const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: ENDE, elemente: { stat: element({ hidden: true }) },
    fenster: { CALLER: { sage() {}, einbauen() {} }, Math: Object.assign(Object.create(Math), { random: () => 0.1 }) } });
  assert.ok(s.klick('sLos'));
  return s;
}
const checkout = (T, { darts }) => darts.forEach(([n, m]) => T.dart({ n, m }));

for (const [seite, cfg] of Object.entries(SEITEN)) {
  test(`${seite}: UNDO after a checkout was corrected into a bust brings the checkout back, OK counts it once`, opt, () => {
    const { T, klick } = lade(seite);
    if (cfg.ziel) assert.equal(T.spiel().ziel, cfg.ziel, 'fixed first target');
    checkout(T, cfg);
    assert.equal(T.spiel().offen.art, 'check');
    T.frageKorr(); T.korrigieren(cfg.korrIdx, T20); klick('btnNext');
    assert.equal(T.spiel().offen.art, 'bust', 'the corrected visit is a bust');
    T.frageOk();
    T.zurueck();
    assert.equal(T.spiel().offen?.art, 'check', 'the checkout question is open again');
    klick('btnNext');
    assert.equal(T.sitzung().checks, 1, 'the check is counted once');
    assert.equal(T.sitzung().versuche, 1, 'one attempt');
  });
}
