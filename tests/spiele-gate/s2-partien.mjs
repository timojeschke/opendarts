// S2: random games, page against rule model, compared after every input.
// Part of the games is steered: a mode raises the odds of rare situations, and undo and correction happen at random places.
import v8 from 'node:v8';
import vm from 'node:vm';
import { Partie } from './partie.mjs';
import { rng, gameSeed, chance } from './zufall.mjs';
import { ladeModell } from './modelle.mjs';
import { beschreibung, bekannteAbweichungen, SPIELE_MIT_BESCHREIBUNG } from './spiele.mjs';
import { zufallsDart, alleDarts, MISS } from './darts.mjs';
import { TAG_ENDE_OK, TAG_ENDE_UNDO, TAG_ENDE_KORREKTUR } from './ende-aktionen.mjs';

// Every game loads its own page in a vm context. V8 collects such contexts late and does not count their native memory,
// so a long run would grow with the number of games. A full collection every few games keeps the memory flat.
const GC_ALLE = 5;
v8.setFlagsFromString('--expose-gc');
const speicherFreigeben = vm.runInNewContext('gc');

const DART_MAX = 20000;      // a game that needs more darts than this does not end
const P_FRUEH_WEITER = 0.04;  // OK before the third dart
const P_LEERE_AUFNAHME = 0.01; // OK on an empty visit (books the missing darts)
const P_KORREKTUR_ZIEL = 0.5;  // share of the corrections that aim at the situation of def.korrekturZiel
// Share of steered games the gate demands (part of the games must be steered to the rare states).
export const GESTEUERT_MINDESTANTEIL = 0.4;
const P_UNDO = 0.04, P_KORREKTUR = 0.04;   // per input, steered games only
const P_WURF_BEI_FRAGE = 0.15;   // a dart while the question of a finished attempt is open: the page refuses it
const P_KORR_OK = 0.3;   // OK of an open correction: the other inputs (another correction, undo, a dart, OK of the visit) can come before it
const GESTEUERT_ANTEIL = 0.5;
// In correction mode: up to MAX_KORREKTUREN corrections before OK, UNDO (takes back only the last one), then OK.
const P_NOCH_KORREKTUR = 0.35, P_KORR_UNDO = 0.3, MAX_KORREKTUREN = 3;
const P_UNDO_NACH_OK = 0.4;   // right after OK of a correction: UNDO (it must not judge the visit a second time)
const P_ENDE_AKTION = 0.7, P_ENDE_OK = 0.4, P_ENDE_UNDO = 0.7;   // at the end: some input first (of those: OK, undo, else a correction), at most MAX_ENDE_RUNDEN times
const MAX_ENDE_RUNDEN = 3;
const P_ENDE_DANN_OK = 0.5;   // after an undo or a correction at the end: OK at once, before any further dart

// Games with an S2 run: every game that has a description file.
export const SPIELE_MIT_S2 = SPIELE_MIT_BESCHREIBUNG;

// Three of four games are steered (the gate demands at least 40 %); the modes follow in turn, so every slot gets the same share.
// A game with many rare endings can ask for more (def.freiNenner: every n-th game is free, default 4).
const FREI_NENNER = 4;
const FORTSCHRITT_ALLE = 1000;   // a long run reports every so many games (opt.fortschritt), so a stall can be told from slow progress
const nennerVon = (def) => def.freiNenner || FREI_NENNER;
const istGesteuert = (def, g) => g % nennerVon(def) !== 0;
const steuerNr = (def, g) => g - Math.ceil(g / nennerVon(def));   // number of steered games before game g
function modusFuer(def, g) {
  if (!istGesteuert(def, g)) return { modus: 'frei', planNr: 0 };
  const k = steuerNr(def, g), n = def.modi.length, modus = def.modi[k % n];
  const planNr = Math.floor(k / n) * def.modi.filter((m) => m === 'plan').length + def.modi.slice(0, (k % n) + 1).filter((m) => m === 'plan').length - 1;
  return { modus, planNr };
}

const P_HALTE_SUCHE = 0.5;    // per input of a steered game whose page keeps darts until OK
const P_ZURUECK_DANACH = 0.5;  // of the finishing corrections: take it back again (a miss at the same dart), OK, then BACK to the finish
const P_DAZWISCHEN = 0.3;     // of the steps after the first correction: BACK instead of a further correction
const P_DREI = 0.3;           // of the open corrections: a third step    // of the double corrections: BACK between the two
const P_MATCH_KORR = 0.6;     // of the darts that decide the match: KORRIGIEREN on the question instead of OK
const ANTEIL_ZWEIMAL = 0.5;   // of the corrections in a game whose page keeps darts until OK: correct twice before OK
// A correction of a dart of the visit (the last one too) that ends the visit early, decides the game or puts the seat out, found by asking the model.
function sucheHaltende(partie, next, darts) {
  const kandidaten = alleDarts(), start = Math.floor(next() * kandidaten.length), reihe = [...kandidaten.slice(start), ...kandidaten.slice(0, start)];
  for (let i = 0; i < darts; i++) {
    const dart = partie.findeHaltendeKorrektur(i, reihe);
    if (dart) return { i, dart };
  }
  return null;
}
// The second correction is drawn from the visit as it is shown while the first is open (its size is known only then): the same dart again or another one, held darts included.
// What follows the first open correction: one or two more steps, each a further correction or BACK (only while one is open to take back).
function folgeSchritte(next, erste) {
  const schritte = [];
  let offen = 1;
  for (let k = chance(next, P_DREI) ? 2 : 1; k > 0; k--) {
    if (offen > 0 && chance(next, P_DAZWISCHEN)) { schritte.push('zurueck'); offen--; } else { schritte.push(zweiteKorrektur(next, erste)); offen++; }
  }
  return schritte;
}
function zweiteKorrektur(next, erste) {
  const nochmal = chance(next, 0.4), a = next(), miss = chance(next, 0.3), b = next();
  return (n) => ({ i: nochmal ? erste : Math.floor(a * n), dart: miss ? { ...MISS } : zufallsDart(() => b) });
}

function wahlAktion(partie, def, ctx) {
  const { next, gesteuert, modus, vermeide } = ctx, z = partie.zustand, darts = def.aufnahmeDarts(z);
  // The page is in a hidden correction mode (a correction waits for OK): more corrections, UNDO that takes back the last one, or OK.
  if (partie.korrModus()) return offeneAktion(partie, def, next);
  partie.folge ??= [];
  if (partie.folge.length) return partie.folge.shift();
  // After a seat put itself out the page holds its visit for a pause and refuses undo and fix in it (known deviation pausenSperre).
  const pause = vermeide.has('pausenSperre') && def.haltePause(z);
  if (partie.korrOffen && chance(next, P_KORR_OK)) return { art: 'korrOk' };
  // The plan and the all-miss tie games stay exactly as scripted: an undo or a correction would break the situation they aim at.
  const mitUndo = gesteuert && modus !== 'plan' && modus !== 'gleich' && !pause;
  // Inputs a known deviation (bekannte-abweichungen.json) makes useless are not sent: undo after a correction, a correction that drops darts.
  if (mitUndo && partie.kannZurueck() && !(vermeide.has('undoNachKorrektur') && partie.korrekturInAufnahme) && chance(next, P_UNDO)) return { art: 'undo' };
  // A correction that ends the visit is rare by chance (a finish, a seat put out): where one exists it is sometimes taken, twice before OK.
  const folgt = def.offeneKorrektur && !def.verdeckteKorrektur;   // a mode in which every step is compared
  if (mitUndo && folgt && darts >= 1 && !partie.fertig && chance(next, P_HALTE_SUCHE)) {
    const treffer = sucheHaltende(partie, next, darts);
    if (treffer && chance(next, P_ZURUECK_DANACH)) return { art: 'korr2', ...treffer, schritte: [() => ({ i: treffer.i, dart: { ...MISS } })], zurueckDanach: true };
    if (treffer) return { art: 'korr2', ...treffer, schritte: folgeSchritte(next, treffer.i) };
  }
  if (mitUndo && darts > 0 && !partie.fertig && chance(next, P_KORREKTUR)) {
    let i = Math.floor(next() * darts), dart = chance(next, 0.3) ? { ...MISS } : zufallsDart(next);
    // A game may name a situation a random dart rarely makes (def.korrekturZiel): then half of the corrections aim at it.
    const ziel = def.korrekturZiel && chance(next, P_KORREKTUR_ZIEL) ? def.korrekturZiel(z) : null;
    if (ziel) ({ i, dart } = ziel);
    if (folgt && chance(next, ANTEIL_ZWEIMAL)) return { art: 'korr2', i, dart, schritte: folgeSchritte(next, i) };
    if (!(vermeide.has('korrekturKuerzt') && partie.kuerztKorrektur(i, dart))) {
      if (!def.verdeckteKorrektur) return { art: 'korr', i, dart };
      partie.korrZahl = 1;
      return { art: 'korrOffen', i, dart };
    }
  }
  // The plan "correction" corrects once, after the visit is complete (the visit is over then, so this comes before OK).
  const geplant = modus === 'plan' && def.korrektur && !partie.planKorrigiert && def.korrektur(ctx.cfg.plan, z);
  if (geplant) { partie.planKorrigiert = true; return { art: 'korr', ...geplant }; }
  if (partie.frageOffen && chance(next, P_WURF_BEI_FRAGE)) return { art: 'frageWurf', dart: zufallsDart(next) };
  if (def.aufnahmeEnde(z)) return { art: 'weiter' };
  if (darts > 0 && modus !== 'plan' && !vermeide.has('fruehWeiter') && chance(next, P_FRUEH_WEITER)) return { art: 'weiter' };
  if (darts === 0 && modus !== 'plan' && chance(next, P_LEERE_AUFNAHME)) return { art: 'weiter' };
  const dart = def.lenker({ ...ctx, z });
  if (dart === null) return { art: 'weiter' };
  if (mitUndo && def.matchKorrektur && partie.entscheidet(dart) && chance(next, P_MATCH_KORR)) return matchKorrektur(next, dart, darts + 1);
  return { art: 'wurf', dart };
}

// Mostly the winning dart itself is corrected, else any dart of the visit; a miss often takes the win back.
function matchKorrektur(next, dart, darts) {
  const i = chance(next, 0.6) ? darts - 1 : Math.floor(next() * darts);
  const erste = { i, dart: chance(next, 0.4) ? { ...MISS } : zufallsDart(next) };
  return { art: 'matchKorr', dart, erste, schritte: chance(next, ANTEIL_ZWEIMAL) ? folgeSchritte(next, i) : [] };
}

function offeneAktion(partie, def, next) {
  const w = next(), darts = def.aufnahmeDarts(partie.zustand);
  if (w < P_NOCH_KORREKTUR && partie.korrZahl < MAX_KORREKTUREN && darts > 0) {
    partie.korrZahl++;
    return { art: 'korrOffen', i: Math.floor(next() * darts), dart: chance(next, 0.3) ? { ...MISS } : zufallsDart(next) };
  }
  if (w < P_NOCH_KORREKTUR + P_KORR_UNDO) return { art: 'undo' };
  if (chance(next, P_UNDO_NACH_OK)) partie.folge = [{ art: 'undo' }];
  return { art: 'korrOk' };
}

function fuehre(partie, a) {
  if (a.art === 'korrOffen') return partie.korrigiereOffen(a.i, a.dart);
  if (a.art === 'korrOk') return partie.korrOk();
  if (a.art === 'undo') return partie.zurueck();
  if (a.art === 'korr') return partie.def.zufallKorrOffen ? partie.korrigiereOffen(a.i, a.dart) : partie.korrigiere(a.i, a.dart);
  if (a.art === 'frageWurf') return partie.wurfBeiFrage(a.dart);
  if (a.art === 'korr2') {
    const diff = partie.korrigiereFolge({ i: a.i, dart: a.dart }, a.schritte);
    return diff || (a.zurueckDanach && partie.kannZurueck() ? partie.zurueck() : null);
  }
  if (a.art === 'matchKorr') return partie.wurfMitKorrektur(a.dart, a.erste, a.schritte);
  if (a.art === 'weiter') return partie.weiter();
  return partie.wurf(a.dart);
}

// At the end of the game: OK, undo or a correction of the last visit. Undo and a correction may reopen the game, then it is played on.
function endeAktion(partie, next) {
  const w = next(), darts = partie.def.aufnahmeDarts(partie.zustand);
  if (w < P_ENDE_OK) { partie.zaehle([TAG_ENDE_OK]); return { art: 'weiter' }; }
  if (w < P_ENDE_UNDO || darts === 0) { partie.zaehle([TAG_ENDE_UNDO]); return { art: 'undo' }; }
  partie.zaehle([TAG_ENDE_KORREKTUR]);
  const korr = { i: Math.floor(next() * darts), dart: chance(next, 0.3) ? { ...MISS } : zufallsDart(next) };
  return partie.def.verdeckteKorrektur ? { art: 'korrOffen', ...korr } : { art: 'korr', ...korr };
}

// Plays the correction mode on until the page has left it (more corrections, UNDO, OK).
function korrModusBeenden(partie, next) {
  for (let n = 0; partie.korrModus(); n++) {
    if (n > 20) throw new Error('correction mode does not end');
    const diff = fuehre(partie, offeneAktion(partie, partie.def, next));
    if (diff) return diff;
  }
  return null;
}

function nachspiel(partie, next) {
  // A page that applies the end of an attempt only at OK has not yet shown the end of the game: press OK first, every field is compared again.
  if (partie.aufgeschoben) { const diff = partie.weiter(); if (diff) return diff; }
  if (!chance(next, 0.6)) return null;
  for (let i = 1 + Math.floor(next() * 3); i > 0; i--) {
    const diff = partie.wurfNachEnde(zufallsDart(next));
    if (diff) return diff;
  }
  return chance(next, 0.5) ? partie.weiter() : null;
}

// The full reproduction of one finding: who played what, and every input in order.
function bericht(kopf, partie, art, extra) {
  return { ...kopf, art, eingaben: partie.protokoll.join(' '), ...extra };
}

async function spieleEine({ game, def, adapter, modell, seed, g, tags, zaehler, vermeide }) {
  const gs = gameSeed(seed, game, g), next = rng(gs), seiteNext = rng(gs ^ 0x9e3779b9);
  const { modus, planNr } = modusFuer(def, g), gesteuert = istGesteuert(def, g);
  const cfg = def.konfig(g, next, modus, planNr);
  const sicht = adapter.neuesSpiel(cfg, seiteNext);
  const kopf = { game, seed, partie: g, cfg, modus };
  // The dummy DOM accepts every setting, so first prove that players and variant really arrived in the page.
  const aufbau = sicht.pruefeAufbau(cfg);
  if (aufbau.length) return { cfg, modus, gesteuert, darts: 0, fund: bericht(kopf, { protokoll: [] }, 'aufbau', { grund: aufbau.join('; ') }) };
  // def.optionen may read what the page drew by chance (order, numbers) and hand it to the model as an option.
  const partie = new Partie({ def, modell, sicht, optionen: def.optionen(cfg, sicht), tagZaehler: tags, bekannt: [...vermeide] });
  // Known deviation "aufschub": while the model says so (def.aufgeschoben) the page has not yet applied the end of an attempt.
  if (vermeide.has('aufschub')) partie.aufgeschoben = def.aufgeschoben;
  // Known deviation "korrNachSpielEnde": a correction that ends the game stays open on the page, a second one is still taken; the sheet ignores it (L-25). Only the second correction is avoided; BACK is sent and compared.
  partie.ohneKorrekturNachEnde = vermeide.has('korrNachSpielEnde');
  const start = partie.vergleich();
  if (start) return { cfg, modus, gesteuert, darts: 0, fund: bericht(kopf, partie, 'start', { unterschied: start }) };
  let darts = 0;
  for (let runde = 0; ; runde++) {
    while (!partie.fertig || partie.korrModus()) {
      if (darts++ > DART_MAX) return { cfg, modus, gesteuert, darts, fund: bericht(kopf, partie, 'kein Ende', { modell: def.flach(partie.zustand) }) };
      const a = wahlAktion(partie, def, { cfg, next, modus, darts, gesteuert, vermeide });
      const diff = fuehre(partie, a);
      if (diff) return { cfg, modus, gesteuert, darts, fund: bericht(kopf, partie, 'abweichung', { unterschied: diff, app: sicht.zustand(), modell: def.flach(partie.zustand), schritt: a.art }) };
    }
    if (!def.endeZuege || runde >= MAX_ENDE_RUNDEN || !chance(next, P_ENDE_AKTION)) break;
    const a = endeAktion(partie, next);
    if (a.art === 'korrOffen') partie.korrZahl = 1;
    const diff = fuehre(partie, a) || korrModusBeenden(partie, next);
    if (diff) return { cfg, modus, gesteuert, darts, fund: bericht(kopf, partie, 'abweichung', { unterschied: diff, app: sicht.zustand(), modell: def.flach(partie.zustand), schritt: `${a.art} am Ende` }) };
    if (a.art === 'weiter') break;   // OK answered the end question: the game stays over
    if (chance(next, P_ENDE_DANN_OK)) {
      const danach = fuehre(partie, { art: 'weiter' });
      if (danach) return { cfg, modus, gesteuert, darts, fund: bericht(kopf, partie, 'abweichung', { unterschied: danach, app: sicht.zustand(), modell: def.flach(partie.zustand), schritt: `weiter nach ${a.art} am Ende` }) };
    }
  }
  // After the end no input counts (X-19, C-16): throw a few more darts and press OK, nothing may change.
  const nach = def.ohneNachspiel ? null : nachspiel(partie, next);
  if (nach) return { cfg, modus, gesteuert, darts, fund: bericht(kopf, partie, 'abweichung', { unterschied: nach, app: sicht.zustand(), modell: def.flach(partie.zustand), schritt: 'nach dem Ende' }) };
  const bild = partie.endeBild();
  if (bild) return { cfg, modus, gesteuert, darts, fund: bericht(kopf, partie, 'abweichung', { unterschied: bild, app: sicht.zustand(), modell: def.flach(partie.zustand), schritt: 'end screen' }) };
  zaehler.enden++;
  return { cfg, modus, gesteuert, darts, fund: null };
}

function abdeckungFehlt(def, gesehen) {
  const fehlt = [];
  for (const [feld, werte] of Object.entries(def.abdeckung)) {
    for (const w of werte) if (!gesehen[feld].has(w)) fehlt.push(`${feld}=${w}`);
  }
  return fehlt;
}

// The reasons a run is red. streng false (planted-error runs) keeps only the deviations: the size checks belong to the real run.
function sammleProbleme({ opt, gespielt, gesteuert, funde, zuWenig, fehlt }) {
  const brauchtGesteuert = Math.ceil((opt.n - (opt.von || 0)) * GESTEUERT_MINDESTANTEIL);
  const probleme = [];
  if (gespielt === 0) probleme.push('0 games played');
  if (funde.some((f) => f.art === 'kein Ende')) probleme.push('a game did not end');
  if (opt.streng !== false) {
    if (gesteuert < brauchtGesteuert) probleme.push(`only ${gesteuert} steered games, ${brauchtGesteuert} needed`);
    if (zuWenig.length) probleme.push(`rule tags below ${opt.mindestTag} hits: ${zuWenig.map((x) => `${x.tag}=${x.treffer}`).join(' ')}`);
    if (fehlt.length) probleme.push(`settings never played: ${fehlt.join(' ')}`);
  }
  if (funde.length) probleme.push(`${funde.length} deviation(s)`);
  return probleme;
}

// The rule tags S2 has to see in one game: those of the model and the tags of the games themselves.
export async function sollTags(game, modellDir) {
  const def = await beschreibung(game), modell = await ladeModell(game, modellDir);
  return [...modell.tags, ...(def.partieTags || [])];
}

// Plays games number von (default 0) up to n-1 of one game; a game depends only on seed and its number, so von replays one case.
// opt: { n, von, seed, modellDir, mindestTag, ohneTreffer, streng }.
export async function s2(game, opt) {
  const def = await beschreibung(game);
  const adapter = await def.adapter();
  const modell = await ladeModell(game, opt.modellDir);
  const vermeide = new Set((opt.bekannt || bekannteAbweichungen())[game]?.s2 || []);
  const tags = new Map(), zaehler = { enden: 0 };
  const gesehen = Object.fromEntries(Object.keys(def.abdeckung).map((k) => [k, new Set()]));
  const funde = [];
  let gespielt = 0, gesteuert = 0, dartsGesamt = 0;
  const t0 = performance.now();
  for (let g = opt.von || 0; g < opt.n; g++) {
    const r = await spieleEine({ game, def, adapter, modell, seed: opt.seed, g, tags, zaehler, vermeide });
    if (g % GC_ALLE === GC_ALLE - 1) speicherFreigeben();
    gespielt++; if (r.gesteuert) gesteuert++; dartsGesamt += r.darts;
    if (opt.fortschritt && (g + 1) % (opt.fortschrittAlle || FORTSCHRITT_ALLE) === 0) opt.fortschritt(g + 1, Math.round(performance.now() - t0));
    for (const k of Object.keys(gesehen)) gesehen[k].add(r.cfg[k]);
    if (r.fund) funde.push(r.fund);
  }
  const ohne = opt.ohneTreffer || {};
  const zuWenig = [...modell.tags, ...(def.partieTags || [])].filter((t) => !(t in ohne) && (tags.get(t) || 0) < opt.mindestTag).map((t) => ({ tag: t, treffer: tags.get(t) || 0 }));
  const fehlt = abdeckungFehlt(def, gesehen);
  const probleme = sammleProbleme({ opt, gespielt, gesteuert, funde, zuWenig, fehlt });
  return {
    game, seed: opt.seed, n: opt.n, gespielt, gesteuert, darts: dartsGesamt, ms: Math.round(performance.now() - t0),
    enden: zaehler.enden, tags: Object.fromEntries(tags), zuWenig, fehlt, funde, probleme, ok: probleme.length === 0,
  };
}
