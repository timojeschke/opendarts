// S8: planted errors. Each error is a search-and-replace on a copy of the page script. The gate (S1 and S2) must turn red for it.
// An error is found when the set of failure signatures of its copy differs from the signatures of an unchanged copy.
// The real tree is green, so that is the same as "the gate turns red"; the baseline keeps the check meaningful for a tree that is not.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { legeKopieAn, raeume, WURZEL } from './kopie.mjs';
import { beschreibung } from './spiele.mjs';

const MINDEST_FEHLER = 8;
const KIND_ZEIT_MS = 15 * 60 * 1000;

const kinder = new Set();
function beendeKinder() { for (const k of kinder) { try { k.kill('SIGTERM'); } catch { /* already gone */ } } }
let signaleAngemeldet = false;
function meldeSignaleAn() {
  if (signaleAngemeldet) return;
  signaleAngemeldet = true;
  process.on('exit', beendeKinder);
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { beendeKinder(); process.exit(128 + (sig === 'SIGINT' ? 2 : 15)); });
}

// Runs the child gate of a copy and returns its JSON result.
function laufeKind(ordner, game, opt) {
  meldeSignaleAn();
  const args = [join(ordner, 'tests/spiele-gate/gate.mjs'), '--kind', '--game', game, '--partien', String(opt.partien), '--seed', String(opt.seed)];
  return new Promise((ok, fehler) => {
    const kind = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], cwd: ordner });
    kinder.add(kind);
    let aus = '', err = '';
    const frist = setTimeout(() => kind.kill('SIGTERM'), KIND_ZEIT_MS);
    kind.stdout.on('data', (d) => { aus += d; });
    kind.stderr.on('data', (d) => { err += d; });
    kind.on('close', (code) => {
      clearTimeout(frist); kinder.delete(kind);
      try { ok(JSON.parse(aus)); } catch { fehler(new Error(`child gate gave no result (exit ${code}): ${err.slice(0, 400)}`)); }
    });
  });
}

async function mitKopie(edits, game, opt) {
  const ordner = legeKopieAn([...(opt.vorEdits || []), ...edits]);
  try { return await laufeKind(ordner, game, opt); } finally { raeume(ordner); }
}

const unterschiedlich = (a, b) => a.size !== b.size || [...a].some((x) => !b.has(x));

// opt: { partien, seed, jobs, vorEdits, liste }. liste replaces the built-in errors (used by the counter-check tests).
export async function s8(game, opt) {
  const def = await beschreibung(game);
  const liste = opt.liste || def.fehler;
  const t0 = performance.now();
  const probleme = [];
  if (!opt.liste && liste.length < MINDEST_FEHLER) probleme.push(`only ${liste.length} built-in errors, ${MINDEST_FEHLER} needed`);
  const basis = await mitKopie([], game, opt);
  const basisS1 = new Set(basis.s1.sigs), basisS2 = new Set(basis.s2.sigs);
  const ergebnisse = new Array(liste.length);
  let naechster = 0;
  async function arbeiter() {
    for (;;) {
      const i = naechster++;
      if (i >= liste.length) return;
      const f = liste[i], t = performance.now();
      try {
        const r = await mitKopie([{ datei: f.datei, suche: f.suche, ersatz: f.ersatz }], game, opt);
        const s1 = new Set(r.s1.sigs), s2 = new Set(r.s2.sigs);
        const durch = [unterschiedlich(s1, basisS1) && 'S1', unterschiedlich(s2, basisS2) && 'S2'].filter(Boolean);
        ergebnisse[i] = { id: f.id, kategorie: f.kategorie, text: f.text, gefunden: durch.length > 0, durch, ms: Math.round(performance.now() - t) };
      } catch (e) {
        ergebnisse[i] = { id: f.id, kategorie: f.kategorie, text: f.text, gefunden: false, durch: [], fehler: e.message, ms: Math.round(performance.now() - t) };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, opt.jobs || 2) }, arbeiter));
  for (const e of ergebnisse) {
    if (e.fehler) probleme.push(`error ${e.id} could not run: ${e.fehler}`);
    else if (!e.gefunden) probleme.push(`error ${e.id} (${e.text}) was not found by any gate`);
  }
  return { game, ergebnisse, ohneFehler: def.keineFehler, basisRot: !basis.s1.ok || !basis.s2.ok, ms: Math.round(performance.now() - t0), probleme, ok: probleme.length === 0 };
}

export { WURZEL };
