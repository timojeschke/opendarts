// Page adapter for t20.html. The state it returns has the names of the model state.
import { grundFehler, spielEndeZaehler, bandSieger, endeBild } from './seite-neu.mjs';
import { ladeRahmen, ranglisteRahmen, statVon, aufnahmeVon, eingaben, inhaltRahmen, statistikRahmen } from './seite-rahmen.mjs';

const MODUS = { together: 'zusammen', against: 'gegen' };
const STANDARD = { target: 'T20', visits: 10, minus: 1, mode: 'together' };

export function neuesSpiel(opt, next) {
  const o = { ...STANDARD, ...opt };
  const seite = ladeRahmen({ datei: 't20.html', ablage: 'tjt20.v1', einst: { ziel: o.target, aufn: o.visits, minus: o.minus, modus: MODUS[o.mode] }, spieler: opt.players ?? 1, next,
    profilZusatz: (opt.bestVorher ?? []).map((v) => ({ best: { [`${o.target}_${o.visits}_${o.minus}`]: v } })) });
  const T = seite.T;
  // The page has no flag for the held end: the last visit is judged and the game is not over yet.
  const haelt = () => !T.spielVorbei && T.G.fertig && T.SPIEL.vorbei();
  const ein = eingaben(seite, { wartet: haelt, aufnahme: () => aufnahmeVon(T) });
  return {
    ziehungen: () => null,
    pruefeAufbau(opts) {
      const e = { ...STANDARD, ...opts }, fehler = grundFehler(T, opts.players ?? 1);
      for (const [k, v] of Object.entries({ ziel: e.target, aufn: e.visits, minus: e.minus, modus: MODUS[e.mode] })) {
        if (String(T.EINST[k]) !== String(v)) fehler.push(`${k}: wanted ${v}, page has ${T.EINST[k]}`);
      }
      return fehler;
    },
    zustand() {
      const { ranking, winner } = ranglisteRahmen(T);
      return {
        points: statVon(T, 'pkt'), fullHits: statVon(T, 'voll'), visitsDone: statVon(T, 'aufn'), visit: aufnahmeVon(T),
        turn: T.dranIdx, over: T.spielVorbei, ranking, winner, endeWartet: haelt(), eingabe: ein.letzte().eingabe, aufnahmeVorher: ein.letzte().aufnahmeVorher,
      };
    },
    spielEndeAnzahl: spielEndeZaehler(seite),
    inhalt: () => inhaltRahmen(T, { zaehler: ['darts', 'voll', 'seg', 'nach', 'weg', 'besteSerie', 'dreier', 'beste'], aufn: (x) => x.summe, wurf: (x) => x.k }),
    band: bandSieger(seite),
    ende: () => endeBild(seite),
    statistik: () => statistikRahmen(T),
    ...ein,
  };
}
