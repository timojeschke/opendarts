// Page adapter for baseball.html. The state it returns has the names of the model state.
// Solo: the page also sets a winner for a finished solo game (runs only); the sheet has none, so a solo game has no winner here.
import { seededGlobals } from './zufall.mjs';
import { ENDE_GRUND, ladeUndStarte, eingaben, grundFehler, siegPlatz } from './seite-neu.mjs';
import { bandSieger } from './band-seite.mjs';

const ENDE = `${ENDE_GRUND}, get GS(){return GS}, get WUERFE(){return WUERFE}, get SIEGWARTET(){return SIEGWARTET}`;
const EXTRA = { bull: 'bull', ten: '10' };   // the model says "ten", the page stores "10"
const STANDARD = { innings: 9, bull: 0, extra: 'bull' };
const ZIEL_EXTRA = { bull: 25, ten: 10 };

export function neuesSpiel(opt, next) {
  const o = { ...STANDARD, ...opt };
  const seite = ladeUndStarte({
    datei: 'baseball.html', ablage: 'tjbaseball.v1', einstAblage: 'tjbaseball.v1.einst', einst: { innings: o.innings, bull: o.bull, extra: EXTRA[o.extra] },
    ende: ENDE, spieler: opt.players ?? 1, fenster: seededGlobals(next),
  });
  const T = seite.T, ein = eingaben(seite, { wartet: () => !!T.SIEGWARTET });
  const ziel = () => (T.GS.inning <= o.innings ? T.GS.inning : ZIEL_EXTRA[o.extra]);
  return {
    ziehungen: () => null,
    pruefeAufbau(opts) {
      const e = { ...STANDARD, ...opts }, fehler = grundFehler(T, opts.players ?? 1);
      if (+T.EINST.innings !== e.innings) fehler.push(`innings: wanted ${e.innings}, page has ${T.EINST.innings}`);
      if (+T.EINST.bull !== e.bull) fehler.push(`bull: wanted ${e.bull}, page has ${T.EINST.bull}`);
      if (String(T.EINST.extra) !== EXTRA[e.extra]) fehler.push(`extra: wanted ${EXTRA[e.extra]}, page has ${T.EINST.extra}`);
      return fehler;
    },
    band: bandSieger(seite),
    zustand() {
      return {
        runs: T.runde.map((p) => p.s.total), inning: T.GS.inning, target: ziel(), visit: T.G.aufnahme.map((d) => ({ n: d.n, m: d.m })),
        dartsThrown: T.runde.map((p) => T.WUERFE.filter((w) => w.wer === p.key).length),   // the throw list holds every dart, the fill misses included
        out: T.runde.map((p) => !!p.aus), turn: T.dranIdx, over: !!T.sieger, endeWartet: !!T.SIEGWARTET, eingabe: ein.letzte().eingabe, winner: T.runde.length === 1 ? null : siegPlatz(T),
      };
    },
    ...ein,
  };
}
