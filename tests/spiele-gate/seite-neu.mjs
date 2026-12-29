// Parts the page adapters of atc, killer, shanghai and baseball share. These four pages have the same frame
// (profiles in localStorage, start button sLos, buttons btnNext / btnUndo, globals dart / zurueck / korrigieren).
import { ladeSeite, element } from '../seite-lauf.mjs';
import { kennzahlenAus, zeilenAus, ohneTags } from './ende-bild.mjs';

export const kopie = (d) => ({ n: d.n, m: d.m });

// The globals every one of the four pages needs; a page adds its own getters.
export const ENDE_GRUND = 'get runde(){return runde}, get dranIdx(){return dranIdx}, get sieger(){return sieger}, get G(){return G}, get gesperrt(){return gesperrt}, get EINST(){return EINST}, get spielLaeuft(){return spielLaeuft}, get korrOffen(){return korrOffen}, dart, zurueck, korrigieren';

// Loads the page with `spieler` profiles and the settings in localStorage, runs vorStart(seite), presses the start button.
// The options are listed in the signature.
// vorher: loads further scripts before the page script (e.g. the game save); speicherZusatz: more localStorage entries (a stored game),
// ohneStart: do not press the start button (the page restores the stored game itself).
// profilZusatz: per seat more fields of the stored profile (a best value that was stored before the game).
export function ladeUndStarte({ datei, ablage, einst, ende, spieler, fenster, vorStart = null, einstAblage, vorher = null, speicherZusatz = {}, ohneStart = false, profilZusatz = [] }) {
  const namen = Array.from({ length: spieler }, (_, i) => `P${i + 1}`);
  const seite = ladeSeite({
    datei, pfad: `/${datei.replace('.html', '')}`, ende: `;globalThis.__T={ ${ende} };`, elemente: { stat: element({ hidden: true }) },
    speicher: {
      [ablage]: JSON.stringify({ mit: namen.map((_, i) => i), profile: namen.map((name, i) => ({ name, siege: 0, ...profilZusatz[i] })) }),
      [einstAblage]: JSON.stringify(einst),
      ...speicherZusatz,
    },
    fenster, vorher,
  });
  if (vorStart) vorStart(seite);
  if (!ohneStart && !seite.klick('sLos')) throw new Error('start button handler missing');
  return seite;
}

// The input side every page adapter has: one dart, OK, undo, correction (a correction stays open until its own OK, korrOk).
// sicht (optional, for pages with an end question): wartet() says the page waits for OK at the end, aufnahme() is the visit on display.
// letzte() tells the adapter what the last input was: 'ok' (OK), 'bestaetigt' (OK while the page waited at its end question, the game must be over now),
// 'wurf', 'undo', 'korr' or 'korrok' (the OK of a correction), and the visit that was on display before that input.
export function eingaben(seite, sicht = {}) {
  const T = seite.T;
  const taste = (id) => { if (!seite.klick(id)) throw new Error(`no click handler on ${id}`); };
  const spur = { eingabe: null, aufnahmeVorher: [] };
  const merke = (eingabe) => { spur.aufnahmeVorher = sicht.aufnahme ? sicht.aufnahme() : []; spur.eingabe = eingabe; };
  return {
    wurf(d) { merke('wurf'); T.dart(kopie(d)); },
    weiter() {
      merke(sicht.wartet && sicht.wartet() ? 'bestaetigt' : 'ok');
      taste('btnNext');
    },
    zurueck() { merke('undo'); taste('btnUndo'); },
    // A correction left open (the page keeps the later darts until OK) and the OK that confirms it: one input each, as a player presses them.
    // OK closes the correction mode; a correction the page refused (no such dart, game over) leaves nothing to close.
    korrigiereOffen(i, d) { merke('korr'); T.korrigieren(i, kopie(d)); },
    korrOk() { if (T.korrOffen) { merke('korrok'); taste('btnNext'); } },
    korrOffen: () => !!T.korrOffen,
    letzte: () => ({ ...spur }),
  };
}

// Players, start and the "game running" check every adapter makes.
export function grundFehler(T, spieler) {
  const fehler = [];
  if (T.runde.length !== spieler) fehler.push(`players: wanted ${spieler}, page has ${T.runde.length}`);
  if (!T.spielLaeuft) fehler.push('game not running');
  if (T.dranIdx !== 0) fehler.push('seat 0 does not start');
  return fehler;
}

// The seat that won, as the model counts it: null while the game runs or when nobody won.
export const siegPlatz = (T) => (T.sieger && T.runde.includes(T.sieger) ? T.runde.indexOf(T.sieger) : null);

// How often the page ran its end routine (spielEnde, counted by the wrapper the page's `ende` string installs). The routine is
// scheduled with a timer: once the game is over the timers pending at that moment run, once.
const laufeTimer = (seite) => {
  const n = seite.timer.length;
  for (let i = 0; i < n; i++) { const t = seite.timer[i]; if (!t.aus) { t.aus = true; t.f(); } }
};

// What the end screen of a page of the frame shows (see ende-bild.mjs): the end band, the standings board and the key figures of the
// statistics tab of every seat, the seats named by their index. Runs the end timers first and opens the statistics screen, so it is
// the last thing a test does with a game.
export function endeBild(seite, bestVon = (p) => p.best?.[seite.T.SPIEL.bestKey()] ?? null) {
  const T = seite.T, lesen = (id) => String(seite.eigenschaften[id]?.innerHTML ?? '');
  laufeTimer(seite);
  const band = ohneTags(lesen('ergBand'));
  T.statistikZeigen();
  const platz = (name) => T.runde.findIndex((p) => p.name === name);
  const tabs = T.runde.map((p) => { T.statTabZeigen(p.name); return kennzahlenAus(lesen('stHero') + lesen('stZahlen')); });
  T.statTabZeigen('');
  const rang = zeilenAus(lesen('stRang')).map(([, name, ...zellen]) => [platz(name), ...zellen])   // the first cell is the place number;
  return { band, rang, tabs, best: T.runde.map((p) => bestVon(p)) };
}

export function spielEndeZaehler(seite) {
  return () => {
    if (seite.T.spielVorbei) laufeTimer(seite);
    return seite.fenster.__spielEnde || 0;
  };
}

// The place the end band names: its index among the seats, null when it names nobody; undefined while the page shows no end band
// (neither the end question nor, once the game is over and its timers have run, the band of the end routine).
export function bandSieger(seite) {
  return () => {
    if (seite.T.spielVorbei) laufeTimer(seite);
    if (!seite.T.endeWartet && !seite.T.spielVorbei) return undefined;
    const html = String(seite.eigenschaften.ergBand?.innerHTML ?? '');
    const name = /Sieg\. ([^<]+)</.exec(html)?.[1];
    const i = name === undefined ? -1 : seite.T.runde.findIndex((p) => p.name === name);
    return i < 0 ? null : i;
  };
}
