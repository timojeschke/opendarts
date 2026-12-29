// A throw-away copy of the parts of the repository the gate needs, with search-and-replace edits applied.
// Errors are always planted in a copy, never in the working folder. A search text that does not occur exactly once is an error.
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// What a gate run reads: the pages, their scripts and the test helpers. Nothing else is copied.
// One page per game that has a description file (spiel-<game>.mjs), so a new game needs no entry here.
const SPIELSEITEN = readdirSync(dirname(fileURLToPath(import.meta.url))).flatMap((f) => { const m = /^spiel-([\w-]+)\.mjs$/.exec(f); return m ? [`${m[1]}.html`] : []; });
const TEILE = [...SPIELSEITEN, 'party.html', 'scoring.html', 'checkout.html', 'assets', 'tests/hilfe.mjs', 'tests/seite-lauf.mjs', 'tests/sprache-de.mjs', 'tests/sprache-attrappe.mjs', 'tests/regelmodell', 'tests/spiele-gate'];

const offene = new Set();
let abgemeldet = false;
function raeumeAlle() { for (const d of offene) { try { rmSync(d, { recursive: true, force: true }); } catch { /* already gone */ } } offene.clear(); }
// Signals end the process without running exit handlers, so remove the copies before exiting.
function meldeAn() {
  if (abgemeldet) return;
  abgemeldet = true;
  process.on('exit', raeumeAlle);
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { raeumeAlle(); process.exit(128 + (sig === 'SIGINT' ? 2 : 15)); });
}

function zaehleVorkommen(text, suche) { return suche ? text.split(suche).length - 1 : 0; }

// edits: [{ datei, suche, ersatz }]. Returns the folder; the caller removes it with raeume().
export function legeKopieAn(edits = [], wurzel = WURZEL) {
  meldeAn();
  const ziel = mkdtempSync(join(tmpdir(), 'gate-kopie-'));
  offene.add(ziel);
  try {
    for (const teil of TEILE) {
      if (existsSync(resolve(wurzel, teil))) cpSync(resolve(wurzel, teil), resolve(ziel, teil), { recursive: true });
    }
    for (const e of edits) {
      const pfad = resolve(ziel, e.datei);
      const text = readFileSync(pfad, 'utf8');
      const n = zaehleVorkommen(text, e.suche);
      if (n !== 1) throw new Error(`search text found ${n} times, not exactly once, in ${e.datei}: ${e.suche.slice(0, 60)}`);
      writeFileSync(pfad, text.replace(e.suche, () => e.ersatz));
    }
  } catch (err) { raeume(ziel); throw err; }
  return ziel;
}

export function raeume(ziel) { rmSync(ziel, { recursive: true, force: true }); offene.delete(ziel); }
