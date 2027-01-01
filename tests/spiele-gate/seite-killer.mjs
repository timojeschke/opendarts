// Page adapter for killer.html. The state it returns has the names of the model state.
// The numbers of the seats are input: the adapter sets them (S1: the draws of the example) or lets the page draw them (S2).
// How the page gives out numbers by throwing (numbers "throw") is not a rule of the sheet and is not played here.
import { seededGlobals } from './zufall.mjs';
import { ENDE_GRUND, ladeUndStarte, eingaben, grundFehler, siegPlatz } from './seite-neu.mjs';
import { bandSieger } from './band-seite.mjs';
import { wurfListen } from './statistik.mjs';

const ENDE = `${ENDE_GRUND}, get ZAHL(){return ZAHL}, get botLaeuft(){return botLaeuft}, get TW(){return TW}, get SIEGWARTET(){return SIEGWARTET}`;
const MODUS = { collect: 'sammeln', double: 'doppel' };
const ZAHLEN = { random: 'zufall', choose: 'waehlen', throw: 'waehlen' };
const OUT_PAUSE_MS = 1400;   // the page ends the visit of a seat that put itself out after this pause
const STANDARD = { lives: 3, mode: 'collect', ownNumber: 1, numbers: 'random', players: 2 };

export function neuesSpiel(opt, next) {
  const o = { ...STANDARD, ...opt };
  const einst = { leben: o.lives, modus: MODUS[o.mode], eigen: o.ownNumber, zahlen: ZAHLEN[o.numbers] };
  const seite = ladeUndStarte({
    datei: 'killer.html', ablage: 'tjkiller.v1', einstAblage: 'tjkiller.einst', einst, ende: ENDE, spieler: o.players, fenster: seededGlobals(next),
    vorStart(s) {
      const zahl = s.T.ZAHL;
      if (o.draws) o.draws.forEach((n, i) => { zahl[`p${i}`] = n; });
      else s.klick('sLosen');   // the page draws the numbers by chance
    },
  });
  const T = seite.T, ein = eingaben(seite, { wartet: () => !!T.SIEGWARTET });
  // A seat that puts itself out ends its visit by a timer; the model ends it with "next". The pause is skipped here.
  const endePause = () => {
    const t = seite.timer.find((x) => x.ms === OUT_PAUSE_MS && !x.aus && !x.gelaufen);
    if (!t) return false;
    t.gelaufen = true; t.f();
    return true;
  };
  return {
    ziehungen: () => T.runde.map((p) => p.zahl),
    pruefeAufbau(opts) {
      const e = { ...STANDARD, ...opts }, fehler = grundFehler(T, e.players);
      if (+T.EINST.leben !== e.lives) fehler.push(`lives: wanted ${e.lives}, page has ${T.EINST.leben}`);
      if (T.EINST.modus !== MODUS[e.mode]) fehler.push(`mode: wanted ${MODUS[e.mode]}, page has ${T.EINST.modus}`);
      if (+T.EINST.eigen !== e.ownNumber) fehler.push(`ownNumber: wanted ${e.ownNumber}, page has ${T.EINST.eigen}`);
      if (new Set(T.runde.map((p) => p.zahl)).size !== e.players) fehler.push('numbers are not different');
      if (e.draws && T.runde.map((p) => p.zahl).join() !== e.draws.join()) fehler.push(`draws: wanted ${e.draws.join()}, page has ${T.runde.map((p) => p.zahl).join()}`);
      return fehler;
    },
    band: bandSieger(seite),
    // While the page asks at the end, darts behind the winning one are still listed; the OK drops them (as they leave the visit).
    statistik: () => {
      const dahinter = T.SIEGWARTET ? T.G.aufnahme.length - (T.G.wirksam ?? T.G.aufnahme.length) : 0;
      return { wuerfe: wurfListen(T.TW.slice(0, T.TW.length - dahinter), T.runde.map((p) => p.name)) };
    },
    zustand() {
      return {
        number: T.runde.map((p) => p.zahl), lives: T.runde.map((p) => p.leben), hits: T.runde.map((p) => p.treffer), killer: T.runde.map((p) => p.killer),
        dartsThrown: T.runde.map((p) => p.st.darts), out: T.runde.map((p) => p.raus), visit: T.G.aufnahme.map((d) => ({ n: d.n, m: d.m })), turn: T.dranIdx, over: !!T.sieger, endeWartet: !!T.SIEGWARTET, eingabe: ein.letzte().eingabe, winner: siegPlatz(T),
      };
    },
    ...ein,
    weiter() { if (!endePause()) ein.weiter(); },
  };
}
