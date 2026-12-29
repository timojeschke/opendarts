// Checks the built version (scripts/build.mjs) against the source. Without dist/ it is skipped,
// so that `node --test tests/*.test.mjs` keeps working on the repo alone. Folder via DARTS_DIST (default: dist).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPO, inlineSkripte } from './hilfe.mjs';
import { enWoerterbuch } from './sprache-quelle.mjs';

const DIST = resolve(REPO, process.env.DARTS_DIST || 'dist');
const da = existsSync(join(DIST, 'index.html'));
const opt = { skip: da ? false : 'dist/ nicht gebaut (node scripts/build.mjs)' };

const htmlQuelle = () => readdirSync(REPO).filter((n) => n.endsWith('.html')).sort();
const lies = (wurzel, n) => readFileSync(join(wurzel, n), 'utf8');
const skripte = (html) => inlineSkripte(html).map((s) => s.code).join('\n;\n');

// Top-level declarations of the source (at line start, not indented)
function topLevel(code) {
  const namen = new Set();
  for (const m of code.matchAll(/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm)) namen.add(m[1]);
  for (const m of code.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/gm)) namen.add(m[1]);
  return namen;
}
// Present in the built code as a global function or variable?
function vorhanden(code, name) {
  const n = name.replace(/\$/g, '\\$');
  return new RegExp(`(?:^|[;{}\\s,])function\\s*\\*?\\s*${n}\\s*\\(`).test(code)
    || new RegExp(`(?:^|[;{}\\s,]|const |let |var )${n}\\s*=[^=]`).test(code);
}

test('dist: gleiche Dateien wie die Quelle, nichts Internes', opt, () => {
  const fehlt = htmlQuelle().filter((n) => !existsSync(join(DIST, n)));
  assert.deepEqual(fehlt, [], 'HTML-Seiten fehlen in dist');
  for (const verboten of ['api', 'tests', 'scripts', 'node_modules', '.github', 'entwuerfe']) {
    assert.ok(!existsSync(join(DIST, verboten)), `${verboten}/ darf nicht in dist`);
  }
  const alle = [];
  const lauf = (o) => { for (const n of readdirSync(o)) { const p = join(o, n); if (statSync(p).isDirectory()) lauf(p); else alle.push(p); } };
  lauf(DIST);
  for (const p of alle) {
    assert.ok(!/\.(map|py|md|mjs|db)$/i.test(p), `nicht erlaubt in dist: ${p}`);
    if (/\.(html|js|css)$/i.test(p)) assert.ok(!/sourceMappingURL/.test(readFileSync(p, 'utf8')), `Source-Map-Verweis: ${p}`);
  }
});

for (const datei of htmlQuelle()) {
  test(`dist/${datei}: Top-Level-Namen und Handler bleiben erhalten`, opt, () => {
    const quelle = lies(REPO, datei), gebaut = lies(DIST, datei);
    const qs = skripte(quelle), gs = skripte(gebaut);
    const fehlend = [...topLevel(qs)].filter((n) => !vorhanden(gs, n));
    assert.deepEqual(fehlend, [], 'Top-Level-Namen umbenannt oder verloren');
    // Inline handlers (onclick="name(...)") must point to global functions
    const handler = [...gebaut.matchAll(/\son[a-z]+="\s*([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]);
    const ohne = handler.filter((n) => !vorhanden(gs, n) && !['window', 'document', 'history', 'location'].includes(n));
    assert.deepEqual([...new Set(ohne)], [], 'Handler ohne globale Funktion');
    // Externe Skripte bleiben eingebunden
    const src = (h) => [...h.matchAll(/<script\s[^>]*src="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(src(gebaut), src(quelle), 'eingebundene Skripte geändert');
    assert.ok(gebaut.length < quelle.length, 'nicht kleiner geworden');
  });
}

test('dist/assets: globale Schnittstellen der Skripte bleiben (window.Konto, window.EFX)', opt, () => {
  const ordner = join(REPO, 'assets');
  for (const n of readdirSync(ordner).filter((x) => x.endsWith('.js'))) {
    const q = readFileSync(join(ordner, n), 'utf8'), g = readFileSync(join(DIST, 'assets', n), 'utf8');
    for (const m of q.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)) {
      assert.match(g, new RegExp(`window\\.${m[1]}\\s*=`), `${n}: window.${m[1]} fehlt`);
    }
    if (q.length > 500) assert.ok(g.length < q.length, `${n}: nicht kleiner geworden`);
  }
});

test('dist/assets: sprache.js und sprache-en.js liegen minifiziert vor, das Wörterbuch bleibt gleich', opt, () => {
  for (const n of ['sprache.js', 'sprache-en.js']) {
    assert.ok(existsSync(join(DIST, 'assets', n)), `${n} fehlt in dist`);
    assert.ok(readFileSync(join(DIST, 'assets', n), 'utf8').length < readFileSync(join(REPO, 'assets', n), 'utf8').length, `${n} nicht minifiziert`);
  }
  assert.deepEqual(enWoerterbuch(DIST), enWoerterbuch(REPO));
});

test('dist: 121.html und 61.html bleiben identisch', opt, () => {
  const seite = (h) => h.replace(/assets\/seite-(121|61)\.js/g, 'assets/seite-X.js');
  assert.equal(seite(lies(DIST, '121.html')), seite(lies(DIST, '61.html')));
});
