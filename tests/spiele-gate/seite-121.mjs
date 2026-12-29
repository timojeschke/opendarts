// Page adapter for 121.html (121 checkout), and for the mode 61 of the same page script (see seite-61.mjs).
// The state it returns has the names of the model state.
import { seededGlobals } from './zufall.mjs';
import { ENDE_GRUND, ladeVersuchsseite, eingabenVersuch, ergebnisAusFrage, frageOffen, kopie, sitzungsWerte } from './seite-versuch.mjs';

const ENDE = `${ENDE_GRUND}, get MODUS(){return MODUS}, teamCp, teamHigh`;
const STANDARD = {
  121: { players: 1, darts: 9, fail: 'minus', plus: 1 },
  61: { players: 1, darts: 6, dartsHigh: 9, plus: 10 },
};
// The page has one script for both: 61.html differs from 121.html in nothing but the address (the mode comes from the path).
const SEITE = { 121: { datei: '121.html', pfad: '/121', ablage: 'tj121.v1' }, 61: { datei: '61.html', pfad: '/61', ablage: 'tj61.v1' } };
const EINST = { 121: (o) => ({ darts: o.darts, fail: o.fail, plus: o.plus }), 61: (o) => ({ darts: o.darts, dartsHoch: o.dartsHigh, plus: o.plus }) };

// modus: 121 or 61; opt: model options of that game.
export function neuesSpielImModus(modus, opt, next) {
  const o = { ...STANDARD[modus], ...opt };
  const seite = ladeVersuchsseite({
    ...SEITE[modus], profil: { high: 0 }, spieler: o.players, ende: ENDE, fenster: seededGlobals(next),
    vorStart: (T) => Object.assign(T.EINST, EINST[modus](o)),
  });
  const T = seite.T;
  return {
    seite,   // the loaded page: tests reach its dummy elements
    ziehungen: () => null,
    pruefeAufbau(opts) {
      const e = { ...STANDARD[modus], ...opts }, fehler = [];
      for (const [k, v] of Object.entries(EINST[modus](e))) if (String(T.EINST[k]) !== String(v)) fehler.push(`${k}: wanted ${v}, page has ${T.EINST[k]}`);
      if (T.runde.length !== e.players) fehler.push(`players: wanted ${e.players}, page has ${T.runde.length}`);
      if (!T.spielLaeuft) fehler.push('game not running');
      if (T.dranIdx !== 0) fehler.push('seat 0 does not start');
      if (T.MODUS !== String(modus)) fehler.push(`mode: wanted ${modus}, page has ${T.MODUS}`);
      return fehler;
    },
    zustand() {
      const g = T.spiel();
      const z = {
        target: g.ziel, remaining: g.rest, dartsUsed: g.benutzt, visit: g.aufnahme.map(kopie), visitStart: g.startRest, bust: g.bust,
        attemptResult: ergebnisAusFrage(g), asked: frageOffen(T, g), ...sitzungsWerte(T), turn: T.dranIdx, highest: T.teamHigh(),
      };
      // 61 has no protected value.
      return modus === 121 ? { ...z, protected: T.teamCp() } : z;
    },
    ...eingabenVersuch(seite),
  };
}

export const neuesSpiel = (opt, next) => neuesSpielImModus(121, opt, next);
