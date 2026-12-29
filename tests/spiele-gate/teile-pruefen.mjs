#!/usr/bin/env node
// Checks that the parts of a long gate run add up to one gate run: node tests/spiele-gate/teile-pruefen.mjs [--size large] <log file>...
// The expected games and rule tags come from the repo (list of ready games, models), never from the logs: what the logs lack is a problem.
// Every part prints one PART-TAGS line (gate.mjs --part). The parts of one game must follow each other without a gap or an overlap,
// all be OK, and sum to the hits per tag and the share of steered games the whole gate demands. All games share one seed and one commit.
// The stages S1 and S8 must have run OK for every game and no stage line may be FAILED.
// Header, stage lines, parts and the last line of a run carry seed, size and commit: they must agree within a log and between the logs,
// and the size must be the one asked for. A log whose run has no last line, or with a crash message, broke off. Exit 1 on any problem.
import { readFileSync } from 'node:fs';
import { GROESSEN } from './groessen.mjs';
import { GESTEUERT_MINDESTANTEIL, SPIELE_MIT_S2, sollTags } from './s2-partien.mjs';
import { abdeckung, ohneTreffer } from './spiele.mjs';

const KENNUNG = 'PART-TAGS ';
const STUFEN_ZEILE = /^(\S+) (S[128]) (OK|FAILED) \d+ ms(?:, seed (\d+), size (\w+), commit (.+))?$/;
const KOPF_ZEILE = /^Game gate, commit (.+?), size (\w+) \(.*\), seed (\d+)$/;
const ENDE_ZEILE = /^Game gate done, seed (\d+), size (\w+), commit (.+)$/;
const ABBRUCH_ZEILE = /^(gate error: |exit [1-9]\d*$|FATAL ERROR|.*heap out of memory)/;
const STUFEN_AUSSER_TEILEN = ['S1', 'S8'];

export function teileAusText(text) {
  return text.split('\n').filter((z) => z.startsWith(KENNUNG)).map((z) => JSON.parse(z.slice(KENNUNG.length)));
}

export function stufenAusText(text) {
  return text.split('\n').map((z) => z.match(STUFEN_ZEILE)).filter(Boolean)
    .map((m) => ({ game: m[1], stufe: m[2], status: m[3], seed: m[4] && Number(m[4]), size: m[5], commit: m[6] }));
}

const kennung = (x) => `seed ${x.seed}, size ${x.size}, commit ${x.commit}`;

// Problems of one log file: every run in it has a header and a last line, and all its lines carry the values of its header.
export function pruefeLog(name, text) {
  const zeilen = text.split('\n'), probleme = [];
  const koepfe = zeilen.map((z) => z.match(KOPF_ZEILE)).filter(Boolean).map((m) => kennung({ commit: m[1], size: m[2], seed: m[3] }));
  const enden = zeilen.map((z) => z.match(ENDE_ZEILE)).filter(Boolean).map((m) => kennung({ seed: m[1], size: m[2], commit: m[3] }));
  if (!koepfe.length) probleme.push(`${name}: no header line of a gate run`);
  if (koepfe.join('\n') !== enden.join('\n')) probleme.push(`${name}: the run broke off or mixes runs: ${koepfe.length} header(s), ${enden.length} matching last line(s) expected`);
  for (const x of [...stufenAusText(text), ...teileAusText(text)]) {
    if (!koepfe.includes(kennung(x))) probleme.push(`${name}: a line of ${x.game} does not match the header of its log (${kennung(x)})`);
  }
  const abbruch = zeilen.find((z) => ABBRUCH_ZEILE.test(z));
  if (abbruch !== undefined) probleme.push(`${name}: the log ends in an error: ${abbruch}`);
  return probleme;
}

// The games and rule tags the whole gate has to see: games with S2 in the list of ready games.
export async function sollAusRepo() {
  const soll = {};
  for (const [game, stufen] of Object.entries(abdeckung())) {
    if (!stufen.includes('S2') || !SPIELE_MIT_S2.includes(game)) continue;
    soll[game] = { tags: await sollTags(game), ohneTreffer: ohneTreffer()[game] || {} };
  }
  return soll;
}

const leer = (wert) => typeof wert !== 'string' || wert.trim() === '';

function pruefeSpiel(game, liste, soll, groesse) {
  const probleme = [], kopf = (text) => probleme.push(`${game}: ${text}`);
  const teilen = [...liste].sort((a, b) => a.von - b.von || a.bis - b.bis);
  if (!teilen.length) { kopf('no part: the game has no S2 part in the logs'); return probleme; }
  for (const t of teilen) if (!Number.isInteger(t.von) || !Number.isInteger(t.bis) || t.von >= t.bis) kopf(`a part has no valid range (von ${t.von}, bis ${t.bis})`);
  for (const t of teilen) if (t.status !== 'OK') kopf(`part ${t.von} to ${t.bis} has status ${t.status === undefined ? 'missing' : t.status}, not OK`);
  let naechster = 0;
  for (const t of teilen) {
    if (t.von > naechster) kopf(`gap: games ${naechster} to ${t.von} are in no part`);
    if (t.von < naechster) kopf(`overlap: games ${t.von} to ${Math.min(naechster, t.bis)} are in two parts`);
    naechster = Math.max(naechster, t.bis);
  }
  if (naechster < groesse.partien) kopf(`gap: games ${naechster} to ${groesse.partien} are in no part`);
  if (naechster > groesse.partien) kopf(`parts reach game ${naechster}, the gate has ${groesse.partien}`);
  const summe = {};
  for (const t of teilen) for (const [tag, n] of Object.entries(t.tags || {})) summe[tag] = (summe[tag] || 0) + n;
  const zuWenig = soll.tags.filter((tag) => !(tag in soll.ohneTreffer) && (summe[tag] || 0) < groesse.mindestTag).map((tag) => `${tag}=${summe[tag] || 0}`);
  if (zuWenig.length) kopf(`rule tags below ${groesse.mindestTag} hits in the sum: ${zuWenig.join(' ')}`);
  const gesteuert = teilen.reduce((s, t) => s + (t.gesteuert || 0), 0), noetig = Math.ceil(groesse.partien * GESTEUERT_MINDESTANTEIL);
  if (gesteuert < noetig) kopf(`only ${gesteuert} steered games in the sum, ${noetig} needed`);
  return probleme;
}

// teile: parsed PART-TAGS objects; stufen: parsed stage lines; groesse: { name, partien, mindestTag };
// soll: { game: { tags: [rule tags], ohneTreffer: { tag: reason } } }, the games and tags that must be there.
export function pruefeTeile(teile, stufen, groesse, soll) {
  const probleme = [];
  for (const t of teile) if (!(t.game in soll)) probleme.push(`${t.game}: a part of a game the gate does not play in S2`);
  const zeilen = [...teile, ...stufen];
  for (const feld of ['seed', 'commit', 'size']) {
    const werte = [...new Set(zeilen.map((t) => t[feld]))];
    if (werte.length > 1) probleme.push(`${feld} differs between the parts and stage lines: ${werte.map(String).join(', ')}`);
  }
  if (zeilen.some((t) => t.size !== groesse.name)) probleme.push(`a part or stage line is not of size ${groesse.name}`);
  if (zeilen.some((t) => t.seed === undefined)) probleme.push('a part or stage line has no seed');
  if (zeilen.some((t) => leer(t.commit) || /^unknown|uncommitted/.test(t.commit))) probleme.push('a part or stage line has no clean commit (missing, empty, unknown or uncommitted)');
  for (const game of Object.keys(soll)) {
    probleme.push(...pruefeSpiel(game, teile.filter((t) => t.game === game), soll[game], groesse));
    for (const stufe of STUFEN_AUSSER_TEILEN) {
      if (!stufen.some((z) => z.game === game && z.stufe === stufe && z.status === 'OK')) probleme.push(`${game}: stage ${stufe} has no OK line in the logs`);
    }
  }
  for (const z of stufen.filter((x) => x.status !== 'OK')) probleme.push(`${z.game}: stage ${z.stufe} is ${z.status} in the logs`);
  return probleme;
}

async function main(argv) {
  const dateien = [];
  let groesse = 'large';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--size') groesse = argv[++i];
    else dateien.push(argv[i]);
  }
  if (!GROESSEN[groesse] || !dateien.length) { console.error('usage: teile-pruefen.mjs [--size small|large] <log file>...'); process.exit(2); }
  const texte = dateien.map((d) => readFileSync(d, 'utf8'));
  const teile = texte.flatMap(teileAusText), stufen = texte.flatMap(stufenAusText);
  const soll = await sollAusRepo();
  const probleme = [...texte.flatMap((text, i) => pruefeLog(dateien[i], text)), ...pruefeTeile(teile, stufen, { name: groesse, ...GROESSEN[groesse] }, soll)];
  console.log(probleme.length ? probleme.join('\n') : `parts OK: ${teile.length} parts of ${Object.keys(soll).length} games add up to a ${groesse} run`);
  process.exitCode = probleme.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main(process.argv.slice(2));
