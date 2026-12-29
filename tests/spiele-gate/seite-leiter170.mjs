// Page adapter for leiter170.html. The state it returns has the names of the model state: plain values together, one value per seat against.
import { seededGlobals } from './zufall.mjs';
import { ENDE_GRUND, ENDE_ZAEHLER, spielEndeZaehler, bandSieger, ladeVersuchsseite, eingabenVersuch, ergebnisAusFrage, frageOffen, kopie, sitzungsWerte, bandDarts, bandRung, laufeTimer } from './seite-versuch.mjs';

const ENDE = `${ENDE_GRUND}, get GR(){return GR}, get rundeNr(){return rundeNr}, get spielVorbei(){return spielVorbei}, pStat, rangfolge${ENDE_ZAEHLER}`;
const STANDARD = { players: 1, from: 61, to: 170, onlyCheckable: 1, darts: 9, plus: 1, fail: 'stay', mode: 'together' };
const FAIL = { stay: 'bleib', minus: 'minus', start: 'start' };   // the model says "stay", the page stores "bleib"
const MODUS = { together: 'zusammen', against: 'gegen' };

// The settings as the page stores them.
const einstellungen = (o) => ({ von: o.from, bis: o.to, nurCheck: o.onlyCheckable, darts: o.darts, plus: o.plus, fail: FAIL[o.fail], modus: MODUS[o.mode] });

export function neuesSpiel(opt, next) {
  const o = { ...STANDARD, ...opt };
  const seite = ladeVersuchsseite({
    datei: 'leiter170.html', pfad: '/leiter170', ablage: 'tjleiter.v1', profil: (i) => ({ best: o.presets?.best[i] ?? 0, bestDarts: o.presets?.bestDarts[i] ?? 0 }), spieler: o.players, ende: ENDE, fenster: seededGlobals(next),
    speicher: { 'tjleiter.einst': JSON.stringify(einstellungen(o)) },
  });
  const T = seite.T;
  const gegen = o.mode === 'against';
  return {
    seite,   // the loaded page: tests reach its dummy elements
    ziehungen: () => null,
    pruefeAufbau(opts) {
      const e = { ...STANDARD, ...opts }, fehler = [];
      for (const [k, v] of Object.entries(einstellungen(e))) if (String(T.EINST[k]) !== String(v)) fehler.push(`${k}: wanted ${v}, page has ${T.EINST[k]}`);
      if (T.runde.length !== e.players) fehler.push(`players: wanted ${e.players}, page has ${T.runde.length}`);
      if (!T.spielLaeuft) fehler.push('game not running');
      if (T.dranIdx !== 0) fehler.push('seat 0 does not start');
      if (gegen && !T.GR) fehler.push('against: the page has no attempt per seat');
      return fehler;
    },
    zustand() {
      const g = T.spiel(), vorbei = !!T.spielVorbei;
      if (vorbei) laufeTimer(seite);   // the end routine (best values, end band) runs with a timer
      const gemein = { visit: g.aufnahme.map(kopie), visitStart: g.startRest, bust: g.bust, attemptResult: ergebnisAusFrage(g), asked: frageOffen(T, g), ...sitzungsWerte(T), bandDarts: bandDarts(seite), bandRung: bandRung(seite), bestDarts: T.runde.map((p) => p.bestDarts || 0), bestRung: T.runde.map((p) => p.best || 0),
        seatAttempts: T.runde.map((p) => T.pStat(p).vers), seatChecks: T.runde.map((p) => T.pStat(p).checks), turn: vorbei ? null : T.dranIdx, over: vorbei };
      if (!gegen) {
        return {
          ...gemein, rung: g.ziel, remaining: g.rest, dartsUsed: g.benutzt, highest: T.sitzung().hoechste || 0,
          totalDarts: T.runde.reduce((a, p) => a + T.pStat(p).darts, 0), finishDarts: vorbei ? T.runde.reduce((a, p) => a + T.pStat(p).darts, 0) : null, done: null, round: null, ranking: null, winner: null,
        };
      }
      const platz = vorbei ? T.rangfolge().map((p) => T.runde.indexOf(p)) : null;
      return {
        ...gemein, rung: T.GR.map((x) => x.ziel), remaining: T.GR.map((x) => x.rest), dartsUsed: T.GR.map((x) => x.benutzt),
        highest: T.runde.map((p) => T.pStat(p).hoechste), totalDarts: T.runde.map((p) => T.pStat(p).darts), done: T.runde.map((p) => T.pStat(p).fertig), finishDarts: T.runde.map((p) => (T.pStat(p).fertig ? T.pStat(p).fertigDarts : null)),
        round: T.rundeNr, ranking: platz, winner: platz ? platz[0] : null,
      };
    },
    spielEndeAnzahl: spielEndeZaehler(seite),
    band: bandSieger(seite),
    ...eingabenVersuch(seite),
  };
}
