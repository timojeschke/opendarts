// Phone input B (assets/eingabe-pad.js + assets/eingabe-pad.css): inclusion on all 15 game pages, the field value of every
// pad key against the rules of the board, the English labels, the motion rules and the behaviour in the real browser (tabs, pad, action bar).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { funktion, lies, liesRoh, REPO } from './hilfe.mjs';
import { ohneErgebnis } from './lauf-ursache.mjs';

const SEITEN = 'x01 cricket killer atc shanghai baseball halveit 100darts t20 61 121 random doppelrunde leiter170 bobs27'.split(' ');
const SKRIPT = (s) => (s === '61' ? '121' : s);   // 61.html uses the page script of 121

// pad module in an empty page: it only exposes its pure part (no main.feld, so no DOM is built)
function ladePad() {
  const fenster = { document: { querySelector: () => null, getElementById: () => null } };
  vm.runInNewContext(liesRoh('assets/eingabe-pad.js'), { window: fenster, document: fenster.document });
  return fenster.EingabePad;
}
// geometry and board rules of a page script
function geometrie(seite) {
  const code = liesRoh(`assets/seite-${SKRIPT(seite)}.js`);
  const zeile = (re) => { const m = re.exec(code); assert.ok(m, `${seite}: ${re} fehlt`); return m[0]; };
  const quelle = [zeile(/const ORDER=\[[^\]]*\];?/), zeile(/const R=\{[^}]*\};?/), funktion(code, 'pol'), funktion(code, 'feldAusMm')].join('\n') +
    '\n({ ORDER, R, pol, feldAusMm })';
  return vm.runInNewContext(quelle);
}

for (const s of SEITEN) {
  test(`${s}.html bindet das Eingabe-Modul ein, die Scheibe zeigt den engeren Ausschnitt`, () => {
    const h = lies(`${s}.html`), kopf = h.slice(0, h.indexOf('</head>'));
    assert.match(kopf, /<script src="assets\/eingabe-pad\.js" defer><\/script>/);
    assert.match(kopf, /<link rel="stylesheet" href="assets\/eingabe-pad\.css">/);
    assert.ok(kopf.indexOf('assets/vollbild.css') < kopf.indexOf('assets/eingabe-pad.css'), 'eingabe-pad.css nach vollbild.css');
    assert.ok(kopf.indexOf('assets/band-platz.js') < kopf.indexOf('assets/eingabe-pad.js'));
    assert.match(h, /<svg id="board" viewBox="-222 -222 444 444"/);
  });
}

// pad key -> field value, plus the board point the pad aimed at (recorded through a feldAusMm wrapper)
function taste(pad, geo, key, mult) {
  let ziel = null;
  const f = pad.feldFuer(key, mult, { ...geo, feldAusMm: (x, y) => { ziel = [x, y]; return geo.feldAusMm(x, y) } });
  return { f, ziel };
}

test('Pad-Tasten ergeben auf jeder Seite dasselbe Feld wie ein Klick auf die Feldmitte (S/D/T 1-20, 25, BULL)', () => {
  const pad = ladePad();
  for (const s of SEITEN) {
    const geo = geometrie(s);
    for (let n = 1; n <= 20; n++) for (const m of [1, 2, 3]) {
      const { f, ziel } = taste(pad, geo, n, m);
      assert.deepEqual({ n: f.n, m: f.m }, { n, m }, `${s}: ${n} x${m}`);
      const klick = geo.feldAusMm(ziel[0], ziel[1]);
      assert.deepEqual({ n: klick.n, m: klick.m }, { n, m }, `${s}: Klick auf Feldmitte ${n} x${m}`);
    }
    for (const [key, mult, m] of [[25, 1, 1], [25, 2, 2], [50, 1, 2], [50, 2, 2]]) {
      const { f, ziel } = taste(pad, geo, key, mult);
      assert.deepEqual({ n: f.n, m: f.m }, { n: 25, m }, `${s}: Taste ${key} x${mult}`);
      assert.deepEqual({ n: geo.feldAusMm(...ziel).n, m: geo.feldAusMm(...ziel).m }, { n: 25, m }, `${s}: Klick ${key} x${mult}`);
    }
  }
});

test('Ein Pad-Dart hat keine Position: x und y sind null, auf jeder Seite, für jede Taste', () => {
  const pad = ladePad();
  for (const s of SEITEN) {
    const geo = geometrie(s);
    for (const [key, mult] of [[1, 1], [20, 3], [16, 2], [25, 1], [25, 2], [50, 1]]) {
      const f = pad.feldFuer(key, mult, geo);
      assert.equal(f.x, null, `${s}: ${key} x${mult} x`);
      assert.equal(f.y, null, `${s}: ${key} x${mult} y`);
    }
  }
});

test('Seitenskripte erfinden für Darts mit x = null keine Koordinate und lassen sie aus Pins und Heatmap', () => {
  for (const s of new Set(SEITEN.map(SKRIPT))) {
    const code = liesRoh(`assets/seite-${s}.js`);
    assert.doesNotMatch(code, /if\(f\.x==null\)\{ const\[x,y\]=mmAusFeld/, `${s}: null gilt als Position ohne Wert, nicht als fehlende`);
    assert.match(code, /const neu=i===neuerDart; if\(f\.x==null\) return;/, `${s}: Pin nur mit Position`);
    if (/createRadialGradient/.test(code)) assert.match(code, /w\.filter\(x=>Number\.isFinite\(x\.x\)&&Number\.isFinite\(x\.y\)\)\.forEach/, `${s}: Heatmap nur mit Position`);
  }
});

test('TRIPLE sperrt 25 und BULL, DOUBLE + 25 ist das Bull', () => {
  const pad = ladePad(), geo = geometrie('x01');
  assert.equal(pad.feldFuer(25, 3, geo), null);
  assert.equal(pad.feldFuer(50, 3, geo), null);
  assert.equal(pad.feldFuer(25, 2, geo).m, pad.feldFuer(50, 1, geo).m);
});

test('alle 15 Seiten teilen Radien und Reihenfolge, damit eine Rechnung für alle gilt', () => {
  const ref = JSON.stringify(geometrie('x01').R) + JSON.stringify(geometrie('x01').ORDER);
  for (const s of SEITEN) assert.equal(JSON.stringify(geometrie(s).R) + JSON.stringify(geometrie(s).ORDER), ref, s);
});

test('Verhalten im Browser (x01, cricket, atc): Reiter, Pad gegen Scheibe, Leiste, Maße, Überlauf', { timeout: 900000 }, (t) => {
  if (spawnSync('python3', ['-c', 'import playwright'], { encoding: 'utf8' }).status !== 0) return t.skip('Python-Playwright fehlt');
  const r = spawnSync('python3', [join(REPO, 'tests', 'e2e_eingabe_pad.py')], { encoding: 'utf8', timeout: 880000, maxBuffer: 1 << 26, env: { ...process.env, PAD_SEITEN: 'x01,cricket,atc' } });
  const zeile = (r.stdout || '').trim().split('\n').pop();
  let j; try { j = JSON.parse(zeile) } catch (e) { assert.fail(ohneErgebnis(r)) }
  assert.deepEqual(j.befunde, []);
});
