// S1: fixed example games. The expected state after every input is written by hand in the example files, from the
// rule sheet, never produced by the page or the model. Each example is played on the page AND on the rule model.
// A rule number of the sheet that no example names is red; a rule an example names but the model never applies in it is red too.
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ladeModell, ausgenommeneFelder, MODELL_DIR } from './modelle.mjs';
import { ausText } from './darts.mjs';
import { beschreibung, bekannteAbweichungen } from './spiele.mjs';

const HIER = dirname(fileURLToPath(import.meta.url));

// Rule numbers from the first column of the sheet tables (one capital letter per game, a dash, a number).
export function blattRegeln(game, dir = MODELL_DIR) {
  const text = readFileSync(resolve(dir, 'rules', `${game}.md`), 'utf8');
  return [...text.matchAll(/^\| ([A-Z]-\d+) \|/gm)].map((m) => m[1]);
}

export function ladeBeispiele(game, dir = resolve(MODELL_DIR, 'examples')) {
  return JSON.parse(readFileSync(resolve(dir, `${game}.json`), 'utf8'));
}

// Stored best values: games in which a seat's best value is stored at the end of a game (a profile field of the page). The example gives
// the value stored before the game (bestVorher, per seat), the darts of one whole game and by hand what must be stored afterwards
// (erwartet.best, per seat) and whether the end band says "NEUER HIGHSCORE" (erwartet.neuerHighscore). Only the page is played, the
// model does not know profiles. The three cases of every game: stored value higher, lower and equal to the result.
export function ladeBestwertBeispiele(game, dir = resolve(HIER, 'bestwert')) {
  const datei = resolve(dir, `${game}.json`);
  return existsSync(datei) ? JSON.parse(readFileSync(datei, 'utf8')) : [];
}

// A game that is left before its end stores no best value: the stored value stays as it was (bw.abbruch, erwartet.best).
function abbruchUnterschied(bw, sicht) {
  sicht.abbrechen();
  const ist = sicht.bestwerte(), z = sicht.zustand(), fehler = [];
  if (z.over) fehler.push({ id: bw.id, schritt: bw.steps.length, seite: 'app', text: 'the game is over after leaving it' });
  if (JSON.stringify(ist) !== JSON.stringify(bw.erwartet.best)) fehler.push({ id: bw.id, schritt: bw.steps.length, tat: 'leave the game', seite: 'app', feld: 'stored best value', erwartet: bw.erwartet.best, ist });
  return fehler;
}

async function spieleBestwert(def, bw) {
  const adapter = await def.adapter();
  const sicht = adapter.neuesSpiel({ ...bw.options, bestVorher: bw.bestVorher }, () => 0.5);
  const fehler = sicht.pruefeAufbau(bw.options).map((text) => ({ id: bw.id, schritt: 0, seite: 'app', text: `set-up: ${text}` }));
  for (const s of bw.steps) { if (s === 'next') sicht.weiter(); else sicht.wurf(ausText(s)); }
  if (bw.abbruch) return [...fehler, ...abbruchUnterschied(bw, sicht)];
  if (sicht.zustand().endeWartet) sicht.weiter();
  const z = sicht.zustand();
  if (!z.over) fehler.push({ id: bw.id, schritt: bw.steps.length, seite: 'app', text: 'the game is not over after the darts of the example' });
  const e = sicht.ende(), ist = { best: e.best, neuerHighscore: /NEUER HIGHSCORE/.test(e.band) };
  const soll = { best: bw.erwartet.best, neuerHighscore: bw.erwartet.neuerHighscore ?? false };
  if (JSON.stringify(ist) !== JSON.stringify(soll)) fehler.push({ id: bw.id, schritt: bw.steps.length, tat: 'end of game', seite: 'app', feld: 'stored best value', erwartet: soll, ist });
  return fehler;
}

// Fills in what an example leaves out. A game without sparse notation keeps the example as written.
const vollerStart = (def, start) => (def.s1Start ? def.s1Start(start) : { ...start });
const ueberlagere = (def, vorher, expect) => (def.s1Ueber ? def.s1Ueber(vorher, expect) : { ...vorher, ...expect });

// flags: the known deviations that leave fields out of the comparison; benutzt collects the ones that really hid a difference.
function unterschiede(def, erwartet, ist, flags = [], benutzt = new Set()) {
  const lauf = !def.beendet(erwartet) && !def.beendet(ist);
  const ausnahmen = ausgenommeneFelder(def, flags, erwartet, ist);
  const liste = [];
  // A game with s1Genannt compares only the fields the example states so far (the start and every expect add to them).
  for (const f of def.s1Felder.filter((x) => !def.s1Genannt || x in erwartet)) {
    if (def.nurLaufend.includes(f) && !lauf) continue;
    if (JSON.stringify(erwartet[f]) === JSON.stringify(ist[f])) continue;
    if (ausnahmen.has(f)) benutzt.add(ausnahmen.get(f)); else liste.push({ feld: f, erwartet: erwartet[f], ist: ist[f] });
  }
  return liste;
}

const ereignis = (text) => (text === 'next' || text === 'ok' ? { type: text } : { type: 'dart', ...ausText(text) });
// "fix 2 T20": correction of dart 2 of the running visit; "fixopen 2 T20": the same, not confirmed yet (confirmed by "ok").
// A game with def.verdeckteKorrektur: its model takes every fix at once, so "fixopen" is a plain fix and "ok" is no model event.
const KORREKTUR = /^(fix|fixopen) (\d+) (\S+)$/;
const korrektur = (text) => { const m = KORREKTUR.exec(text); return m && { art: m[1], i: +m[2] - 1, dart: ausText(m[3]) }; };
// "undo": back to the state before the last dart or correction in x01, the last dart of the visit in cricket;
// a game whose model knows undo and fix itself (def.undo 'modell') passes the text on.
const UNDO = 'undo';

// The model state after one step. A correction replays the whole visit from its start: the model gets every dart again, also the ones after a win.
// besuch: { start, ereignisse, verlauf } of the running visit, kept up to date here. verlauf holds the states "undo" goes back to
// (null for a game without undo steps); a won leg drops them, as the page does.
function modellSchritt(modell, z, text, besuch) {
  if (text === UNDO) {
    if (!besuch.verlauf) throw new Error('undo is only defined for x01');
    const alt = besuch.verlauf.pop();
    if (!alt) return z;
    Object.assign(besuch, { start: alt.start, ereignisse: alt.ereignisse });
    return alt.z;
  }
  const k = korrektur(text);
  if (besuch.verlauf && (k || text !== 'next')) besuch.verlauf.push({ z, start: besuch.start, ereignisse: besuch.ereignisse.slice() });
  if (k) {
    besuch.ereignisse = besuch.ereignisse.map((e, n) => (n === k.i ? { type: 'dart', ...k.dart } : e));
    return besuch.ereignisse.reduce((zz, e) => modell.step(zz, e), besuch.start);
  }
  const e = ereignis(text), neu = modell.step(z, e);
  if (e.type !== 'next') { besuch.ereignisse.push(e); return neu; }
  besuch.start = neu; besuch.ereignisse = [];
  if (besuch.verlauf && z.legWinner != null) besuch.verlauf.length = 0;   // the page drops its undo steps when a leg is won
  return neu;
}

// The model event of one step of a game whose model has undo and fix itself.
function modellEreignis(def, text) {
  if (text === UNDO) return { type: 'undo' };
  const k = korrektur(text);
  return k ? { type: def.verdeckteKorrektur ? 'fix' : k.art, i: k.i + 1, ...k.dart } : ereignis(text);
}

// Plays one example on the model. Returns one state per step (after the start state at index 0) or a thrown error.
// A step marked "rejected" must make the model throw and leave its state as it was (the page is not asked, see the README).
function spieleModell(def, modell, bsp) {
  let z = modell.start(def.optionenS1(bsp.options));
  const zustaende = [def.flach(z)], regeln = [...z.rules];
  const besuch = { start: z, ereignisse: [], verlauf: def.undo === 'schritt' ? [] : null };
  for (const [i, s] of bsp.steps.entries()) {
    try {
      if (def.verdeckteKorrektur && s.do === 'ok') { zustaende.push(def.flach(z)); continue; }   // OK that closes a correction: the model took the fix at once
      if (def.undo === 'modell') {
        const e = modellEreignis(def, s.do);
        if (s.rejected) {
          let geworfen = false;
          try { modell.step(z, e); } catch { geworfen = true; }
          if (!geworfen) return { fehler: `step ${i + 1} (${s.do}): the model accepted an input marked rejected`, zustaende, regeln };
        } else { z = modell.step(z, e); regeln.push(...z.rules); }
      } else { z = modellSchritt(modell, z, s.do, besuch); regeln.push(...z.rules); }
    } catch (e) { return { fehler: `step ${i + 1} (${s.do}): ${e.message}`, zustaende, regeln }; }
    zustaende.push(def.flach(z));
  }
  return { zustaende, regeln };
}

async function spieleSeite(def, bsp) {
  const adapter = await def.adapter();
  const sicht = adapter.neuesSpiel(bsp.options, () => 0.5);
  const aufbau = sicht.pruefeAufbau(bsp.options);
  const zustaende = [sicht.zustand()];
  for (const s of bsp.steps) {
    if (s.rejected) { zustaende.push(zustaende[zustaende.length - 1]); continue; }   // not a dart the page can be given, or a dart the page ends the visit with
    const k = korrektur(s.do);
    if (k) { sicht.korrigiereOffen(k.i, k.dart); if (k.art !== 'fixopen') sicht.korrOk(); }
    else if (s.do === 'ok' && sicht.zustand().endeWartet) sicht.weiter();   // OK at the end question
    else if (s.do === 'ok') sicht.korrOk();
    else if (s.do === UNDO) sicht.zurueck();
    else if (s.do === 'next') { if (def.korrOkVorWeiter) sicht.korrOk(); sicht.weiter(); }   // the attempt games: OK of an open correction first, then the OK of the visit
    else sicht.wurf(ausText(s.do));
    // While the page is in a hidden correction mode it has decided nothing: that step is not compared (the model side is).
    zustaende.push(def.verdeckteKorrektur && sicht.korrOffen() ? null : sicht.zustand());
  }
  return { zustaende, aufbau };
}

// A known deviation is a state difference of the page from the sheet, listed exactly in bekannte-abweichungen.json:
// { finding, schritte: { "<step>": { "<field>": <value the page shows> } } }. Every difference of the page must be listed with
// the value the page shows, so a page that shows another value (or deviates in another place) is red; an entry that no longer
// shows its difference is red too. It stays visible in the report. An older entry { ab, finding, felder? } (still used by the
// games of other strands) counts every difference in `felder` from step `ab` on.
const gleichWert = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function trenneBekannte(fehler, eintraege = {}) {
  const rot = [], bekannt = [], gesehen = new Set();
  for (const f of fehler) {
    const e = eintraege.s1?.[f.id];
    const exakt = e?.schritte?.[f.schritt];
    const bekanntExakt = exakt && f.feld in exakt && gleichWert(exakt[f.feld], f.ist);
    const bekanntAlt = e && !e.schritte && f.schritt >= e.ab && (!e.felder || e.felder.includes(f.feld));
    if (f.seite === 'app' && (bekanntExakt || bekanntAlt)) { bekannt.push({ ...f, finding: e.finding }); gesehen.add(e.schritte ? `${f.id}@${f.schritt}.${f.feld}` : f.id); } else rot.push(f);
  }
  const veraltet = [];
  for (const [id, e] of Object.entries(eintraege.s1 || {})) {
    if (!e.schritte) { if (!gesehen.has(id)) veraltet.push(id); continue; }
    if (!e.finding) veraltet.push(`${id} (no finding)`);
    for (const [schritt, felder] of Object.entries(e.schritte)) for (const feld of Object.keys(felder)) if (!gesehen.has(`${id}@${schritt}.${feld}`)) veraltet.push(`${id}@${schritt}.${feld}`);
  }
  return { rot, bekannt, veraltet };
}

const gedeckt = (regel, tags) => tags.some((t) => t === regel || t.startsWith(`${regel}/`));

// Runs all examples of a game. Returns failures as { id, schritt, seite, ... } plus rule coverage problems.
export async function s1(game, opt = {}) {
  const def = await beschreibung(game);
  const modell = await ladeModell(game, opt.modellDir);
  const beispiele = opt.beispiele || ladeBeispiele(game, opt.beispielDir);
  const blatt = opt.regeln || blattRegeln(game, opt.blattDir);
  const fehler = [], ohneBeispiel = [], nichtGetroffen = [];
  const bekanntSpiel = (opt.bekannt || bekannteAbweichungen())[game], flags = bekanntSpiel?.s2 || [], benutzt = new Set();
  let schritte = 0, nurModell = 0;
  for (const bsp of beispiele) {
    const m = spieleModell(def, modell, bsp);
    if (m.fehler) fehler.push({ id: bsp.id, schritt: 0, seite: 'model', text: m.fehler });
    for (const r of bsp.rules) if (!gedeckt(r, m.regeln)) nichtGetroffen.push({ id: bsp.id, regel: r });
    const seiten = [['model', m.zustaende]];
    if (bsp.nurModell) nurModell++;
    else {
      const a = await spieleSeite(def, bsp);
      if (a.aufbau.length) fehler.push({ id: bsp.id, schritt: 0, seite: 'app', text: `set-up: ${a.aufbau.join('; ')}` });
      seiten.push(['app', a.zustaende]);
    }
    let erwartet = vollerStart(def, bsp.start);
    for (let i = 0; i <= bsp.steps.length; i++) {
      if (i > 0) erwartet = ueberlagere(def, erwartet, bsp.steps[i - 1].expect);
      if (m.zustaende[i]) for (const f of def.s1Berechnet || []) erwartet = { ...erwartet, [f]: m.zustaende[i][f] };
      schritte++;
      for (const [seite, zustaende] of seiten) {
        if (!zustaende[i]) continue;
        for (const d of unterschiede(def, erwartet, zustaende[i], flags, benutzt)) fehler.push({ id: bsp.id, schritt: i, tat: i ? bsp.steps[i - 1].do : 'start', seite, ...d });
      }
    }
  }
  for (const bw of opt.bestwert || ladeBestwertBeispiele(game, opt.bestwertDir)) { fehler.push(...await spieleBestwert(def, bw)); schritte++; }
  const { rot, bekannt, veraltet } = trenneBekannte(fehler, bekanntSpiel);
  // A flag that leaves fields out (def.ausnahmen) but never hid a difference is out of date, like an example entry.
  veraltet.push(...flags.filter((f) => def.ausnahmen?.[f] && !def.ausnahmen[f].nurS2 && !benutzt.has(f)));
  const genannt = new Set(beispiele.flatMap((b) => b.rules));
  for (const r of blatt) if (!genannt.has(r)) ohneBeispiel.push(r);
  const probleme = [];
  if (beispiele.length === 0) probleme.push('0 examples');
  if (ohneBeispiel.length) probleme.push(`rule numbers without an example: ${ohneBeispiel.join(' ')}`);
  if (nichtGetroffen.length) probleme.push(`rules named but not applied by the model: ${nichtGetroffen.map((x) => `${x.id}:${x.regel}`).join(' ')}`);
  if (rot.length) probleme.push(`${rot.length} state difference(s)`);
  if (veraltet.length) probleme.push(`known deviations that no longer occur (remove them from bekannte-abweichungen.json): ${veraltet.join(' ')}`);
  return { game, beispiele: beispiele.length, schritte, nurModell, fehler: rot, bekannt, ohneBeispiel, nichtGetroffen, probleme, ok: probleme.length === 0 };
}

export { HIER };
