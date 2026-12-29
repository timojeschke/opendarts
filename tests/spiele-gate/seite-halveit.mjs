// Page adapter for halveit.html. The state it returns has the names of the model state.
// The page draws the random list itself; in S1 the given list is steered into its draw, in S2 ziehungen() hands it to the model.
import { grundFehler, spielEndeZaehler, bandSieger, endeBild } from './seite-neu.mjs';
import { ENDE_RAHMEN, ladeRahmen, ranglisteRahmen, statVon, aufnahmeVon, eingaben, inhaltRahmen, statistikRahmen } from './seite-rahmen.mjs';
import { halveitZahlen } from './mischung.mjs';

const LISTE = { standard: 'standard', random: 'zufall' };
const STANDARD = { list: 'standard', start: 40 };
const ENDE = `${ENDE_RAHMEN}, get ZIELE(){return ZIELE}, aktZiel`;

export function neuesSpiel(opt, next) {
  const o = { ...STANDARD, ...opt };
  const gelenkt = o.list === 'random' && opt.targets ? halveitZahlen(opt.targets) : [];
  const seite = ladeRahmen({ datei: 'halveit.html', ablage: 'tjhalveit.v1', einst: { liste: LISTE[o.list], start: o.start }, spieler: opt.players ?? 1, next, gelenkt, ende: ENDE,
    profilZusatz: (opt.bestVorher ?? []).map((v) => ({ best: { [`${LISTE[o.list]}_${o.start}`]: v } })) });
  const T = seite.T;
  return {
    ziehungen: () => T.ZIELE.slice(),
    pruefeAufbau(opts) {
      const e = { ...STANDARD, ...opts }, fehler = grundFehler(T, opts.players ?? 1);
      if (T.EINST.liste !== LISTE[e.list]) fehler.push(`list: wanted ${LISTE[e.list]}, page has ${T.EINST.liste}`);
      if (+T.EINST.start !== e.start) fehler.push(`start: wanted ${e.start}, page has ${T.EINST.start}`);
      if (opts.targets && opts.list === 'random' && T.ZIELE.join() !== opts.targets.join()) fehler.push(`targets: wanted ${opts.targets.join()}, page has ${T.ZIELE.join()}`);
      return fehler;
    },
    zustand() {
      const { ranking, winner } = ranglisteRahmen(T);
      return {
        targets: T.ZIELE.slice(), points: statVon(T, 'pkt'), halvings: statVon(T, 'halb'), visit: aufnahmeVon(T), round: T.rundeNr, target: T.aktZiel(),
        turn: T.dranIdx, over: T.spielVorbei, ranking, winner,
      };
    },
    spielEndeAnzahl: spielEndeZaehler(seite),
    band: bandSieger(seite),
    ende: () => endeBild(seite),
    inhalt: () => inhaltRahmen(T, { zaehler: ['darts', 'treffer', 'halb', 'beste', 'runden'], aufn: (x) => [x.summe, x.h ? 1 : 0], wurf: (x) => [x.w, x.t] }),
    statistik: () => { const { runde, ...rest } = statistikRahmen(T); return rest; },
    ...eingaben(seite),
  };
}
