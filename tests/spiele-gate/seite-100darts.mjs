// Page adapter for 100darts.html. The state it returns has the names of the model state.
import { grundFehler, spielEndeZaehler, bandSieger, endeBild } from './seite-neu.mjs';
import { ladeRahmen, ranglisteRahmen, statVon, aufnahmeVon, eingaben, inhaltRahmen, statistikRahmen } from './seite-rahmen.mjs';

const MODUS = { together: 'zusammen', against: 'gegen' };
const ZIEL = { T20: 'T20', T19: 'T19', B: 'B', free: 'frei' };
const STANDARD = { darts: 100, target: 'T20', mode: 'together' };

export function neuesSpiel(opt, next) {
  const o = { ...STANDARD, ...opt };
  const seite = ladeRahmen({ datei: '100darts.html', ablage: 'tj100darts.v1', einst: { anzahl: o.darts, ziel: ZIEL[o.target], modus: MODUS[o.mode] }, spieler: opt.players ?? 1, next,
    profilZusatz: (opt.bestVorher ?? []).map((v) => ({ best: { [`${o.darts}_${ZIEL[o.target]}`]: v } })) });
  const T = seite.T;
  return {
    ziehungen: () => null,
    pruefeAufbau(opts) {
      const e = { ...STANDARD, ...opts }, fehler = grundFehler(T, opts.players ?? 1);
      for (const [k, v] of Object.entries({ anzahl: e.darts, ziel: ZIEL[e.target], modus: MODUS[e.mode] })) {
        if (String(T.EINST[k]) !== String(v)) fehler.push(`${k}: wanted ${v}, page has ${T.EINST[k]}`);
      }
      return fehler;
    },
    zustand() {
      const { ranking, winner } = ranglisteRahmen(T);
      return {
        points: statVon(T, 'pkt'), darts: statVon(T, 'darts'), inTarget: statVon(T, 'imZiel'), visit: aufnahmeVon(T),
        turn: T.dranIdx, over: T.spielVorbei, ranking, winner,
      };
    },
    spielEndeAnzahl: spielEndeZaehler(seite),
    band: bandSieger(seite),
    ende: () => endeBild(seite),
    // The player leaves the running game by the exit button: the page shows the statistics, the game does not end.
    abbrechen: () => { if (!seite.klick('eRaus')) throw new Error('no click handler on eRaus'); },
    bestwerte: () => T.runde.map((p) => p.best?.[T.SPIEL.bestKey()] ?? null),
    inhalt: () => inhaltRahmen(T, { zaehler: ['darts', 'pkt', 'b90', 'b130', 'b170', 'imZiel', 'beste'], aufn: (x) => x.summe, wurf: (x) => [x.w, x.t] }),
    statistik: () => statistikRahmen(T),
    ...eingaben(seite),
  };
}
