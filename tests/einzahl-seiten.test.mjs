// A count next to a plural noun is built through Sprache.t(..., { n }) or Sprache.einzahl(): never by plain concatenation,
// or a count of one reads "1 RUNS" (assets/sprache.js turns it into "1 RUN").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const NOUNS = 'Runs?|RUNS?|DARTS|Darts|PUNKTE|Punkte|ZIELE|Ziele|RUNDEN|Runden|INNINGS|Innings|AUFNAHMEN|Aufnahmen|LEGS|SETS|VERSUCHE|WÜRFE|DOPPELN';
// ${count} NOUN inside a template, or count+' NOUN' in a string concatenation
const RAW = new RegExp('(\\$\\{[^}\'"`]+\\}|[\\w.)\\]]\\s*\\+\\s*[\'"`])\\s*(' + NOUNS + ')(?![A-Za-zÄÖÜäöüß])', 'g');
const GESPEICHERT = /Konto\.melde\(/;
const WRAPPERS = /Sprache\.(t|einzahl)\(/g;

function raw(zeile) {
  const funde = [];
  for (const m of zeile.matchAll(RAW)) {
    // inside an open Sprache.t( / Sprache.einzahl( call: the last wrapper before the match has no closing ")" after it
    const davor = zeile.slice(0, m.index);
    const letzte = [...davor.matchAll(WRAPPERS)].pop();
    const offen = letzte && !/\)/.test(davor.slice(letzte.index + letzte[0].length).replace(/\([^()]*\)/g, ''));
    if (!offen) funde.push(m[0]);
  }
  return funde;
}

test('the scan sees a plain count + plural noun and lets the wrapped forms pass', () => {
  assert.ok(raw('return `${s.s.total} Runs.`').length);
  assert.ok(raw("text: sieger.s.total+' RUNS'").length);
  assert.ok(raw('x=`${E().innings} INNINGS`').length);
  assert.equal(raw("Sprache.einzahl(y.darts+' DARTS')").length, 0);
  assert.equal(raw("Sprache.t('{n} DARTS',{n:y.darts})").length, 0);
  assert.equal(raw("Sprache.t('{n} DARTS',{n:y.darts})+'  ·  '+${k} DARTS").length, 1);
});

test('no game page builds "<count> <plural noun>" outside Sprache.t / Sprache.einzahl', () => {
  const funde = [];
  for (const datei of readdirSync(ASSETS).filter((f) => /^seite-.*\.js$/.test(f))) {
    readFileSync(join(ASSETS, datei), 'utf8').split('\n').forEach((zeile, i) => {
      if (GESPEICHERT.test(zeile)) return;   // the value goes into the account record as it is; the profile page words it when it shows it
      for (const f of raw(zeile)) funde.push(`${datei}:${i + 1}  ${f}`);
    });
  }
  assert.deepEqual(funde, []);
});
