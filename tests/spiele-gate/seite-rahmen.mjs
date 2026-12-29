// Parts the page adapters of halveit, t20 and 100darts share: the three pages have one frame (SPIEL object, one stat record per seat,
// the visit is judged at the last dart and the seat changes with OK).
import { ladeUndStarte, eingaben } from './seite-neu.mjs';
import { seededGlobals } from './zufall.mjs';
import { wurfListen, jeName } from './statistik.mjs';

// The last entry wraps spielEnde of the page once, so that the gate can count how often the end routine runs (`spielEndeZaehler`).
export const ENDE_RAHMEN = 'get runde(){return runde}, get dranIdx(){return dranIdx}, get rundeNr(){return rundeNr}, get spielVorbei(){return spielVorbei}, '
  + 'get G(){return G}, get gesperrt(){return gesperrt}, get EINST(){return EINST}, get spielLaeuft(){return spielLaeuft}, get korrOffen(){return korrOffen}, '
  + 'get SPIEL(){return SPIEL}, pStat, rangfolge, gegeneinander, dart, zurueck, korrigieren, sitzung, statistikZeigen, statTabZeigen'
  + ', __zaehle: (() => { const alt = spielEnde; spielEnde = function (...a) { globalThis.__spielEnde = (globalThis.__spielEnde || 0) + 1; return alt.apply(this, a); }; return 1; })()';

const kopie = (d) => ({ n: d.n, m: d.m });

// Loads the page; `gelenkt` is a list of numbers the page's Math.random gives first (steers a draw the page makes at the start).
export function ladeRahmen({ datei, ablage, einst, spieler, next, ende = ENDE_RAHMEN, gelenkt = [], profilZusatz }) {
  const liste = gelenkt.slice();
  const zufall = () => (liste.length ? liste.shift() : next());
  return ladeUndStarte({ datei, ablage, einstAblage: `${ablage.replace(/\.v1$/, '')}.einst`, einst, ende, spieler, fenster: seededGlobals(zufall), profilZusatz });
}

// The seat order of the page's ranking and the winner: only after the game; a winner only where the page calls it a win (not a draw).
export function ranglisteRahmen(T) {
  if (!T.spielVorbei) return { ranking: null, winner: null };
  const platz = T.rangfolge(), ranking = platz.map((p) => T.runde.indexOf(p));
  const gleich = platz.length > 1 && T.SPIEL.vergleich(T.pStat(platz[0]), T.pStat(platz[1])) === 0;
  return { ranking, winner: T.gegeneinander() && !gleich ? ranking[0] : null };
}

export const statVon = (T, feld) => T.runde.map((p) => T.pStat(p)[feld]);
export const aufnahmeVon = (T) => T.G.aufnahme.map(kopie);

// What the page recorded per seat (see inhalt-pruefung.mjs): the counters of the seat, its entries in the visit list of the session
// and its entries in the throw list of the session, each reduced to the value the game lists (aufn(entry), wurf(entry)).
// The lists are told apart by the name of the seat, so every seat of a test game has its own name.
export function inhaltRahmen(T, { zaehler, aufn, wurf }) {
  const st = T.sitzung();
  return T.runde.map((p) => {
    const ps = T.pStat(p);
    return {
      ...Object.fromEntries(zaehler.map((f) => [f, ps[f]])),
      aufn: st.aufn.filter((x) => x.wer === p.name).map(aufn),
      wuerfe: st.wuerfe.filter((x) => x.wer === p.name).map(wurf),
    };
  });
}

// What the page booked for the session statistics (see statistik.mjs): per seat the throw list, darts, points and visits, plus the round.
export function statistikRahmen(T) {
  const st = T.sitzung(), namen = T.runde.map((p) => p.name);
  return {
    wuerfe: wurfListen(st.wuerfe, namen), darts: statVon(T, 'darts'), punkte: statVon(T, 'pkt'),
    aufnahmen: jeName(st.aufn, namen).map((l) => l.length), runde: T.rundeNr,
  };
}

// bobs27 and doppelrunde: the throw list per player, the lanes of the seats and the history list the page keeps.
export function inhaltSpuren(T, verlaufZeile) {
  const st = T.sitzung(), gegen = T.gegenModus();
  return {
    spieler: T.runde.map((p) => ({ wuerfe: st.wuerfe.filter((x) => x.wer === p.name).map((x) => [x.ziel, x.hit ? 1 : 0, x.n, x.m]) })),
    bahnen: (gegen ? T.runde.map((_, i) => T.SP[i]) : [T.SP[0]]).map((s) => ({ darts: s.darts, hits: s.hits, erg: [...s.erg] })),
    verlauf: st.verlauf.map(verlaufZeile),
  };
}
export { eingaben };
