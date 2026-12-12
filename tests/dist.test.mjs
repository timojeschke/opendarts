// Prüft die gebaute Fassung (scripts/build.mjs) gegen die Quelle. Ohne dist/ wird übersprungen,
// damit `node --test tests/*.test.mjs` auf dem Repo allein weiter läuft. Ordner per DARTS_DIST (Standard: dist).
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

// Top-Level-Deklarationen der Quelle (am Zeilenanfang, nicht eingerückt)
function topLevel(code) {
  const namen = new Set();
  for (const m of code.matchAll(/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm)) namen.add(m[1]);
  for (const m of code.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/gm)) namen.add(m[1]);
  return namen;
}
// Im gebauten Code als globale Funktion oder Variable vorhanden?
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
    // Inline-Handler (onclick="name(...)") müssen auf globale Funktionen zeigen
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
    assert.ok(g.length < q.length, `${n}: nicht kleiner geworden`);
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
  assert.equal(lies(DIST, '121.html'), lies(DIST, '61.html'));
});
