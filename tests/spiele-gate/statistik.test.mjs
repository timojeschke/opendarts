// The statistics check: comparison, ledger of the model and the coverage every game description states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ladeSeite, element } from '../seite-lauf.mjs';
import { beschreibung, SPIELE_MIT_BESCHREIBUNG } from './spiele.mjs';
import { ladeModell } from './modelle.mjs';
import {
  mitBilanz, hatStatistik, statistikLage, statistikText, statistikUnterschied, statistikVergleich, wurfListen, STATISTIK_FELDER, OHNE_STATISTIK, SEITEN_FELDER,
} from './statistik.mjs';

const seite = (werte) => ({ statistik: () => werte });
const def = { statistikSoll: (z) => z };
const GLEICH = { wuerfe: [['20x3'], ['5x1', '0x0']], darts: [3, 2], punkte: [60, 5], aufnahmen: [1, 1], runde: 4, siege: [1, 0] };
const daneben = (wert, delta) => (Array.isArray(wert) ? wert.map((v, i) => (i === 1 ? daneben(v, delta) : v))
  : typeof wert === 'string' ? (delta > 0 ? `${wert}0` : wert.slice(1)) : wert + delta);

test('equal values are no difference, a game without values is not compared', () => {
  const werte = { wuerfe: [['20x3'], []], darts: [3, 0], punkte: [60, 0] };
  assert.equal(statistikUnterschied(def, seite(werte), werte), null);
  assert.equal(statistikUnterschied({}, seite(werte), werte), null);
});

test('the first differing seat is named, of a long list only the part around the difference', () => {
  assert.deepEqual(statistikVergleich({ darts: [3, 1] }, { darts: [3, 3] }), { feld: 'statistik.darts[1]', a: 1, b: 3 });
  const lang = Array.from({ length: 100 }, () => '1x1');
  const diff = statistikVergleich({ wuerfe: [[...lang, '20x2']] }, { wuerfe: [lang] });
  assert.equal(diff.feld, 'statistik.wuerfe[0]');
  assert.deepEqual(diff.a, { entries: 101, from: 97, part: ['1x1', '1x1', '1x1', '20x2'] });
  assert.deepEqual(diff.b, { entries: 100, from: 97, part: ['1x1', '1x1', '1x1'] });
});

test('a field only one side gives and a missing seat are differences', () => {
  assert.equal(statistikVergleich({ darts: [3] }, {}).feld, 'statistik.darts');
  assert.equal(statistikVergleich({}, { darts: [3] }).feld, 'statistik.darts');
  assert.equal(statistikVergleich({ darts: [3] }, { darts: [3, 0] }).feld, 'statistik.darts[1]');
  assert.equal(statistikUnterschied(def, {}, { darts: [3] }).feld, 'statistik.darts', 'an adapter without statistik() is red');
});

test('every game compares values or names why not, and every field left out has a reason', async () => {
  for (const game of SPIELE_MIT_BESCHREIBUNG) {
    const d = await beschreibung(game), roh = hatStatistik(d) ? await ladeModell(game) : null;
    const modell = d.bilanz ? mitBilanz(roh, d.bilanz) : roh;
    const lage = statistikLage(d, () => modell.start(d.optionenS1(d.statistikOptionen ?? {})));
    assert.deepEqual(lage.probleme, [], statistikText(game, lage));
  }
});

async function spiele(game, optionen, ereignisse) {
  const d = await beschreibung(game), modell = mitBilanz(await ladeModell(game), d.bilanz);
  return d.statistikSoll(ereignisse.reduce((z, e) => modell.step(z, e), modell.start(optionen)));
}
const dart = (n, m) => ({ type: 'dart', n, m });
const NEXT = { type: 'next' };

test('x01 ledger: a bust books three darts and no points, the match-winning visit the darts thrown', async () => {
  const opt = { start: 170, out: 'double', in: 'straight', legs: 1, players: 2 };
  const bust = await spiele('x01', opt, [dart(20, 3), dart(20, 3), dart(20, 1), NEXT, NEXT, dart(20, 3), NEXT]);
  assert.deepEqual([bust.darts, bust.punkte], [[6, 3], [140, 0]]);
  assert.deepEqual(bust.wuerfe, [['20x3', '20x3', '20x1', '20x3'], []]);
  const sieg = await spiele('x01', opt, [dart(20, 3), dart(20, 3), dart(5, 2), NEXT, NEXT, dart(20, 2)]);
  assert.deepEqual([sieg.darts, sieg.punkte, sieg.wuerfe[0].length], [[4, 3], [170, 0], 4]);
});

test('killer and cricket ledger: a short visit is filled with misses', async () => {
  const killer = await spiele('killer', { players: 2, draws: [1, 2] }, [dart(5, 1), NEXT]);
  assert.deepEqual(killer.wuerfe, [['5x1', '0x0', '0x0'], []]);
  const cricket = await spiele('cricket', { players: 2, variant: 'standard' }, [dart(20, 1), NEXT, dart(19, 1)]);
  assert.deepEqual(cricket.wuerfe, [['20x1', '0x0', '0x0'], ['19x1']]);
});

test('each field is compared at its edge: one more or one less is found', () => {
  for (const feld of STATISTIK_FELDER) {
    for (const delta of [-1, 1]) {
      const d = statistikVergleich({ ...GLEICH, [feld]: daneben(GLEICH[feld], delta) }, { ...GLEICH });
      assert.equal(d?.feld, feld === 'runde' ? 'statistik.runde' : `statistik.${feld}[1]`);
      assert.notDeepEqual(d.a, d.b);
    }
  }
});

test('a field only the model gives, or only the page gives, is a deviation (single values)', () => {
  assert.equal(statistikVergleich({ wuerfe: 3 }, { wuerfe: 3, darts: 3 })?.feld, 'statistik.darts');
  assert.equal(statistikVergleich({ wuerfe: 3, darts: 3 }, { wuerfe: 3 })?.feld, 'statistik.darts');
  assert.equal(statistikVergleich(undefined, { wuerfe: 0 })?.feld, 'statistik.wuerfe');
});

test('a game without values compares nothing and is not a failure of the step', () => {
  assert.equal(statistikUnterschied({ game: 'x' }, { statistik: () => ({ wuerfe: 9 }) }, {}), null);
});

test('a page that lacks the adapter function is a deviation when the game supplies model values', () => {
  const def = { game: 'x', statistikSoll: () => ({ wuerfe: 0 }), ohneStatistik: { darts: 'r', punkte: 'r', aufnahmen: 'r', runde: 'r', siege: 'r' } };
  assert.equal(statistikUnterschied(def, {}, {})?.feld, 'statistik.wuerfe');
});

test('a field neither compared nor explained is named as a problem; an explained one is listed with its reason', () => {
  const offen = statistikLage({ game: 'x', statistikSoll: () => ({ wuerfe: 0 }) }, () => ({}));
  assert.deepEqual(offen.probleme.length, 5);
  const def = { game: 'x', statistikSoll: () => ({ wuerfe: 0 }), ohneStatistik: { darts: 'the page does not count darts', punkte: 'no points', aufnahmen: 'no visit list', runde: 'in the state', siege: 'no wins in this game' } };
  const lage = statistikLage(def, () => ({}));
  assert.deepEqual(lage.probleme, []);
  assert.match(statistikText('x', lage), /compared wuerfe; not compared: darts \(the page does not count darts\); punkte \(no points\); aufnahmen \(no visit list\); runde \(in the state\); siege \(no wins in this game\)/);
});

test('a field that is compared and also listed as left out is a problem', () => {
  const lage = statistikLage({ game: 'x', statistikSoll: () => ({ wuerfe: 0, darts: 0 }), ohneStatistik: { darts: 'r', punkte: 'r', aufnahmen: 'r', runde: 'r', siege: 'r' } }, () => ({}));
  assert.equal(lage.probleme.length, 1);
});

test('an entry of the session under a name no seat has is a difference, not dropped', () => {
  const liste = [{ wer: 'P1', n: 20, m: 3 }, { wer: '?', n: 1, m: 1 }];
  assert.deepEqual(wurfListen(liste.slice(0, 1), ['P1']), [['20x3']]);
  assert.deepEqual(wurfListen(liste, ['P1']), [['20x3'], ['1x1']]);
  assert.equal(statistikVergleich({ wuerfe: wurfListen(liste, ['P1']) }, { wuerfe: [['20x3']] }).feld, 'statistik.wuerfe[1]');
});

test('a game listed in OHNE_STATISTIK supplies no values, and a game without values is listed', async () => {
  for (const game of SPIELE_MIT_BESCHREIBUNG) {
    const d = await beschreibung(game);
    assert.equal(OHNE_STATISTIK[game] === undefined, hatStatistik(d), game);
  }
});

// What the real x01 page keeps after a leg with a corrected dart, as 'player:f9Punkte', 'throw:rest', 'leglog:co'.
function x01Felder() {
  const stored = { mit: [0], profile: [{ name: 'P1' }], einst: { start: 170, out: 'double', inn: 'straight', legs: 2, sets: 0 } };
  const ende = '\n;globalThis.__T={ dart, frageOk, frageKorr, korrigieren, korrOk, pStat, sitzung, get runde(){return runde}, get LEGLOG(){return LEGLOG} };';
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende, speicher: { 'tjx01.v1': JSON.stringify(stored) }, elemente: { stat: element({ hidden: true }) } });
  assert.ok(s.klick('sLos'));
  for (const [n, m] of [[20, 3], [20, 3], [25, 2]]) s.T.dart({ n, m });
  s.T.frageKorr();
  s.T.korrigieren(0, { n: 20, m: 3 });
  s.T.korrOk();
  s.T.frageOk();
  assert.equal(s.T.LEGLOG.length, 1, 'the leg is booked');
  const felder = (art, eintraege) => [...new Set(eintraege.flatMap((e) => Object.keys(e)))].map((k) => `${art}:${k}`);
  return [...felder('player', [s.T.pStat(s.T.runde[0])]), ...felder('throw', s.T.sitzung().wuerfe), ...felder('leglog', s.T.LEGLOG)];
}

test('x01: every value the page keeps is compared or listed with its reason and page test, in the gate output and the README', async () => {
  const { verglichen, ohne } = SEITEN_FELDER.x01, gelistet = ohne.flatMap((g) => g.felder);
  assert.deepEqual([...verglichen, ...gelistet].sort(), x01Felder().sort(), 'the list and the page name the same values');
  const d = await beschreibung('x01'), modell = mitBilanz(await ladeModell('x01'), d.bilanz);
  const ausgabe = statistikText('x01', statistikLage(d, () => modell.start(d.optionenS1(d.statistikOptionen))));
  const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
  for (const { felder, grund, test: datei } of ohne) {
    assert.ok(grund, `${felder} has a reason`);
    if (datei) assert.ok(existsSync(fileURLToPath(new URL(`../../${datei}`, import.meta.url))), `${datei} exists`);
    const zeile = readme.split('\n').find((z) => z.startsWith('|') && z.includes(`\`${felder[0]}\``)) || '';
    for (const feld of felder) assert.ok(zeile.includes(`\`${feld}\``) && ausgabe.includes(feld), `${feld} is in the README row and the gate output`);
    for (const text of [grund, datei || 'no page test']) assert.ok(zeile.includes(text) && ausgabe.includes(text), `${text} is in the README row and the gate output`);
  }
  assert.equal(readme.split('\n').filter((z) => /^\| `(player|throw|leglog):/.test(z)).length, ohne.length, 'the README has no extra row');
});
