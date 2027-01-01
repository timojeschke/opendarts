// Page adapter for shanghai.html. The state it returns has the names of the model state.
// Solo: the page also sets a winner for a finished solo game (points only). The sheet has a winner only for a Shanghai, so the seat counts as winner when it has one.
import { seededGlobals } from './zufall.mjs';
import { ENDE_GRUND, ladeUndStarte, eingaben, grundFehler, siegPlatz } from './seite-neu.mjs';
import { bandSieger } from './band-seite.mjs';

const ENDE = `${ENDE_GRUND}, get GS(){return GS}, get WUERFE(){return WUERFE}, get SIEGWARTET(){return SIEGWARTET}`;
const RUNDEN_STANDARD = 7;

export function neuesSpiel(opt, next) {
  const einst = { runden: opt.rounds ?? RUNDEN_STANDARD, shanghai: opt.shanghaiWins ?? 1 };
  const seite = ladeUndStarte({ datei: 'shanghai.html', ablage: 'tjshanghai.v1', einstAblage: 'tjshanghai.v1.einst', einst, ende: ENDE, spieler: opt.players ?? 1, fenster: seededGlobals(next) });
  const T = seite.T, ein = eingaben(seite, { wartet: () => !!T.SIEGWARTET });
  return {
    ziehungen: () => null,
    pruefeAufbau(o) {
      const fehler = grundFehler(T, o.players ?? 1);
      if (+T.EINST.runden !== (o.rounds ?? RUNDEN_STANDARD)) fehler.push(`rounds: wanted ${o.rounds ?? RUNDEN_STANDARD}, page has ${T.EINST.runden}`);
      if (+T.EINST.shanghai !== (o.shanghaiWins ?? 1)) fehler.push(`shanghaiWins: wanted ${o.shanghaiWins ?? 1}, page has ${T.EINST.shanghai}`);
      return fehler;
    },
    band: bandSieger(seite),
    zustand() {
      const platz = siegPlatz(T), solo = T.runde.length === 1;
      return {
        points: T.runde.map((p) => p.s.punkte), round: T.GS.runde, target: T.GS.runde, visit: T.G.aufnahme.map((d) => ({ n: d.n, m: d.m })),
        dartsThrown: T.runde.map((p) => T.WUERFE.filter((w) => w.wer === p.key).length),   // the throw list holds every dart, the fill misses included
        shanghai: T.runde.map((p) => p.s.shanghai), turn: T.dranIdx, over: !!T.sieger, endeWartet: !!T.SIEGWARTET, eingabe: ein.letzte().eingabe,
        winner: solo && platz !== null && !T.runde[platz].s.shanghai ? null : platz,
      };
    },
    ...ein,
  };
}
