#!/usr/bin/env node
// The game gate: node tests/spiele-gate/gate.mjs --small|--large [--game x01] [--seed N] [--only-ready] [--group K/N] [--part A:B] [--stages S1,S2,S8]
// --part and --stages split a long run into jobs: S2 plays only the games A to B (the minimum of tag hits is scaled to the share), the other stages are skipped.
// Gates per game: S1 fixed example games, S2 random games against the rule model, S8 planted errors.
// Exit code 0 only when every asked gate is OK (all three without --stages). NOT RUN counts as failed (with --only-ready only games with a gate line count).
import { execFileSync } from 'node:child_process';
import { alleSpiele, abdeckung, ohneTreffer, beschreibung } from './spiele.mjs';
import { laufIstRot } from './ausgang.mjs';
import { mitBilanz, hatStatistik, statistikLage, statistikText } from './statistik.mjs';
import { ladeModell } from './modelle.mjs';
import { s1 } from './s1-beispiele.mjs';
import { ciGruppen, spieleDesLaufs } from './gruppen.mjs';
import { s2, SPIELE_MIT_S2 } from './s2-partien.mjs';
import { s8 } from './s8-fehler.mjs';
import { WURZEL } from './kopie.mjs';
import { GROESSEN } from './groessen.mjs';
import { sigS1, sigS2, tabelle, fundeText, s1Text, s2Text, s8Text } from './bericht.mjs';

const STANDARD_SEED = 424242;
const S8_PARTIEN = 40;   // games per planted error: the planted errors need only a short S2 run, S1 catches most of them

function leseArgumente(argv) {
  const a = { groesse: null, spiel: null, gruppe: null, seed: STANDARD_SEED, nurBereit: false, kind: false, partien: null, jobs: 2, von: 0, bis: null, abschnitte: null };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--small') a.groesse = 'small';
    else if (t === '--large') a.groesse = 'large';
    else if (t === '--game') a.spiel = argv[++i];
    else if (t === '--group') a.gruppe = argv[++i] ?? '';   // K/N: the games of one CI job
    else if (t === '--seed') a.seed = Number(argv[++i]);
    else if (t === '--only-ready') a.nurBereit = true;
    else if (t === '--kind') a.kind = true;
    else if (t === '--partien') a.partien = Number(argv[++i]);
    else if (t === '--jobs') a.jobs = Number(argv[++i]);
    else if (t === '--part') [a.von, a.bis] = argv[++i].split(':').map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));   // S2 games from:to of a long run, run as separate jobs
    else if (t === '--stages') a.abschnitte = argv[++i].split(',');
    else throw new Error(`unknown argument ${t}`);
  }
  if (!Number.isInteger(a.seed)) throw new Error('--seed needs a whole number');
  if (a.gruppe !== null && (!a.nurBereit || a.spiel)) throw new Error('--group needs --only-ready and does not combine with --game');
  if (!a.kind && !a.groesse) throw new Error('give --small or --large');
  return a;
}

const STUFEN = ['S1', 'S2', 'S8'];

// A part of a run is never a full gate result: the arguments are checked and CI (--only-ready) refuses them.
function pruefeTeil(a, gr) {
  const teilLauf = a.bis !== null || a.abschnitte !== null;
  if (teilLauf && a.nurBereit) throw new Error('--part and --stages cannot be used with --only-ready: CI must check the whole gate');
  if (a.abschnitte && (!a.abschnitte.length || a.abschnitte.some((s) => !STUFEN.includes(s)))) throw new Error(`--stages takes ${STUFEN.join(',')}`);
  if (a.bis === null) return;
  if (![a.von, a.bis].every(Number.isInteger) || a.von < 0 || a.von >= a.bis || a.bis > gr.partien) throw new Error(`--part needs whole numbers A:B with 0 <= A < B <= ${gr.partien}`);
  if (a.abschnitte && a.abschnitte.some((s) => s !== 'S2')) throw new Error('--part covers stage S2 only');
  a.abschnitte = ['S2'];
}

function commit() {
  if (process.env.GATE_COMMIT) return process.env.GATE_COMMIT;
  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: WURZEL, encoding: 'utf8' }).trim();
    const schmutzig = execFileSync('git', ['status', '--porcelain'], { cwd: WURZEL, encoding: 'utf8' }).trim() !== '';
    return schmutzig ? `${sha}+uncommitted changes` : sha;
  } catch { return 'unknown (no git)'; }
}

// Child mode of S8: S1 and S2 only, failure signatures as JSON on stdout.
async function kindLauf(a) {
  const game = a.spiel;
  const r1 = await s1(game);
  const r2 = await s2(game, { n: a.partien, seed: a.seed, mindestTag: 0, streng: false });
  process.stdout.write(JSON.stringify({ s1: { ok: r1.ok, sigs: sigS1(r1) }, s2: { ok: r2.ok, sigs: sigS2(r2) } }));
}

const status = (ok) => (ok ? 'OK' : 'FAILED');

// What ties a line to its run: teile-pruefen.mjs compares it between the header, the stage lines and the parts.
const kennungText = (a) => `seed ${a.seed}, size ${a.groesse}, commit ${commit()}`;

// One line per finished stage, at once: a long run shows progress instead of a silent head line.
async function abschnitt(game, name, kennung, lauf) {
  const t0 = performance.now(), r = await lauf();
  console.log(`${game} ${name} ${status(r.ok)} ${Math.round(performance.now() - t0)} ms, ${kennung}`);
  return r;
}

// The statistics check of S2 covers these fields; what it leaves out is named with its reason, never skipped silently.
async function statistikZeile(game) {
  const def = await beschreibung(game), roh = hatStatistik(def) ? await ladeModell(game) : null;
  const modell = def.bilanz ? mitBilanz(roh, def.bilanz) : roh;
  return statistikText(game, statistikLage(def, () => modell.start(def.optionenS1(def.statistikOptionen ?? {}))));
}

async function spielLauf(game, gatesAlle, a, gr) {
  const kennung = kennungText(a);
  const gates = a.abschnitte ? gatesAlle.filter((s) => a.abschnitte.includes(s)) : gatesAlle;
  const aus = { S1: { status: 'NOT RUN' }, S2: { status: 'NOT RUN' }, S8: { status: 'NOT RUN' }, text: [] };
  if (gates.includes('S1')) { const r = await abschnitt(game, 'S1', kennung, () => s1(game)); aus.S1 = { status: status(r.ok) }; if (!r.ok) aus.text.push(s1Text(game, r)); }
  if (gates.includes('S2') && SPIELE_MIT_S2.includes(game)) {
    const bis = a.bis ?? gr.partien, anteil = (bis - a.von) / gr.partien;
    const fortschritt = (n, ms) => console.error(`${game} S2 ${n}/${bis} games, ${ms} ms`);
    const r = await abschnitt(game, 'S2', kennung, () => s2(game, { von: a.von, n: bis, seed: a.seed, mindestTag: Math.floor(gr.mindestTag * anteil), ohneTreffer: ohneTreffer()[game], fortschritt }));
    aus.S2 = { status: status(r.ok) };
    aus.text.push(s2Text(game, r));
    aus.text.push(await statistikZeile(game));
    if (r.funde.length) aus.text.push(fundeText(game, r.funde));
    aus.s2 = { tags: r.tags, zuWenig: r.zuWenig };
    if (a.bis !== null) aus.teil = { game, seed: a.seed, size: a.groesse, commit: commit(), status: status(r.ok), von: a.von, bis, gesteuert: r.gesteuert, tags: r.tags };
  }
  if (gates.includes('S8')) {
    const r = await abschnitt(game, 'S8', kennung, () => s8(game, { partien: S8_PARTIEN, seed: a.seed, jobs: a.jobs }));
    aus.S8 = { status: status(r.ok) };
    aus.text.push(s8Text(game, r));
  }
  return aus;
}

async function haupt() {
  const argv = process.argv.slice(2);
  const a = leseArgumente(argv);
  if (a.kind) return kindLauf(a);
  const gr = GROESSEN[a.groesse];
  pruefeTeil(a, gr);
  const alle = alleSpiele();
  const bereit = abdeckung();
  const spiele = spieleDesLaufs(a, { alle, bereit: Object.keys(bereit), gruppen: ciGruppen() });
  console.log(`Game gate, commit ${commit()}, size ${a.groesse} (${gr.partien} games per game in S2, ${S8_PARTIEN} per planted error in S8), seed ${a.seed}`);
  if (a.abschnitte) console.log(`PARTIAL RUN: stages ${a.abschnitte.join(',')}${a.bis === null ? '' : `, games ${a.von} to ${a.bis} of ${gr.partien}`}; not a full gate result`);
  const ergebnis = {}, details = [];
  for (const g of spiele) {
    const gates = (bereit[g] || []);
    ergebnis[g] = await spielLauf(g, gates, a, gr);
    details.push(...ergebnis[g].text);
  }
  console.log(`\n${tabelle(spiele, ergebnis)}\n`);
  if (details.length) console.log(details.join('\n'));
  for (const g of spiele) if (ergebnis[g].teil) console.log(`PART-TAGS ${JSON.stringify(ergebnis[g].teil)}`);   // one line per part: the sum over all parts is the gate's tag count
  console.log(`Game gate done, ${kennungText(a)}`);   // the last line of a run: a log without it broke off
  process.exitCode = laufIstRot({ spiele, bereit, nurBereit: a.nurBereit, ergebnis, gefordert: a.abschnitte || STUFEN }) ? 1 : 0;
}

haupt().catch((e) => { console.error(`gate error: ${e.message}`); process.exitCode = 1; });
