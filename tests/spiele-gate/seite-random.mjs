// Page adapter for random.html. The state it returns has the names of the model state: plain values together, one value per seat against.
// The page draws its numbers with Math.random inside zufall(); the adapter feeds exactly that call from a list of draws and gives
// the list to the model as the option "draws". Every other Math.random call of the page (animations) keeps the seeded stream.
import { seededGlobals } from './zufall.mjs';
import { ENDE_GRUND, ENDE_ZAEHLER, spielEndeZaehler, bandSieger, ladeVersuchsseite, eingabenVersuch, ergebnisAusFrage, frageOffen, kopie, sitzungsWerte } from './seite-versuch.mjs';

const ENDE = `${ENDE_GRUND}, get GR(){return GR}, get rundeNr(){return rundeNr}, get rundeStart(){return rundeStart}, get spielVorbei(){return spielVorbei}, pStat, rangfolge${ENDE_ZAEHLER}`;
const STANDARD = { players: 1, from: 61, to: 170, onlyCheckable: 1, darts: 30, rounds: 10, mode: 'against' };
const MODUS = { together: 'zusammen', against: 'gegen' };
const MIN_FOUR = [159, 162, 163, 165, 166, 168, 169];
const ZIEHUNGEN = 400;   // more than any game takes: one number per attempt or round
const IN_ZUFALL = /\bat zufall \(/;
const WIEDERHOLUNG = 0.5;   // chance that the page is first offered the number it drew before

// The settings as the page stores them (v: 3 and modusV: 3 make it take darts and mode from the store).
const einstellungen = (o) => ({ v: 3, modusV: 3, von: o.from, bis: o.to, nurCheck: o.onlyCheckable, darts: o.darts, runden: o.rounds, modus: MODUS[o.mode] });

// The numbers the setting allows: the list the page builds.
function erlaubteZahlen(o) {
  const erlaubt = [];
  for (let n = o.from; n <= o.to; n += 1) if (!(o.onlyCheckable && MIN_FOUR.includes(n))) erlaubt.push(n);
  return erlaubt;
}

// A list of draws without the same number twice in a row.
function erzeugeZiehungen(erlaubt, next) {
  const liste = [];
  while (liste.length < ZIEHUNGEN) {
    const n = erlaubt[Math.floor(next() * erlaubt.length)];
    if (erlaubt.length === 1 || n !== liste[liste.length - 1]) liste.push(n);
  }
  return liste;
}

export function neuesSpiel(opt, next) {
  const o = { ...STANDARD, ...opt };
  const erlaubt = erlaubteZahlen(o), ziehungen = o.draws ?? erzeugeZiehungen(erlaubt, next);
  const offen = ziehungen.slice();
  // The page's own draw: the next number of the list, as the random value that picks it from the page's list of numbers.
  let laeuft = false;   // the page draws a number of its own while it loads: only the draws after that go to the list
  // Sometimes the page is first offered the number it has just drawn: it has to draw again (rule R-03), then it gets the next number of the list.
  // The examples pass a constant 0.5 and so always get the repeat; random games get it about every second time.
  let letzte = null, wiederholt = false;
  const zufall = () => {
    if (!laeuft || !offen.length || !IN_ZUFALL.test(new Error().stack)) return next();
    const mitte = (zahl) => (erlaubt.indexOf(zahl) + 0.5) / erlaubt.length;
    if (erlaubt.length > 1 && letzte !== null && !wiederholt && next() <= WIEDERHOLUNG) {
      wiederholt = true;
      return mitte(letzte);
    }
    wiederholt = false;
    letzte = offen.shift();
    return mitte(letzte);
  };
  const seite = ladeVersuchsseite({
    datei: 'random.html', pfad: '/random', ablage: 'tjrandom.v1', profil: { bestQ: 0, bestSerie: 0 }, spieler: o.players, ende: ENDE, fenster: seededGlobals(zufall), vorStart: () => { laeuft = true; },
    speicher: { 'tjrandom.einst': JSON.stringify(einstellungen(o)) },
  });
  const T = seite.T;
  const gegen = o.mode === 'against';
  // The result of the attempt of one game: the open question, or what the finished attempt shows.
  const ergebnis = (g) => (g.offen ? ergebnisAusFrage(g) : g.fertig ? (g.rest === 0 ? 'check' : 'failure') : null);
  return {
    seite,   // the loaded page: tests reach its dummy elements
    ziehungen: () => ziehungen,
    pruefeAufbau(opts) {
      const e = { ...STANDARD, ...opts }, fehler = [];
      for (const [k, v] of Object.entries(einstellungen(e))) if (['von', 'bis', 'nurCheck', 'darts', 'runden', 'modus'].includes(k) && String(T.EINST[k]) !== String(v)) fehler.push(`${k}: wanted ${v}, page has ${T.EINST[k]}`);
      if (T.runde.length !== e.players) fehler.push(`players: wanted ${e.players}, page has ${T.runde.length}`);
      if (!T.spielLaeuft) fehler.push('game not running');
      if (T.dranIdx !== 0) fehler.push('seat 0 does not start');
      if (gegen && !T.GR) fehler.push('against: the page has no game per seat');
      if (T.spiel().ziel !== ziehungen[0]) fehler.push(`first number: wanted ${ziehungen[0]}, page has ${T.spiel().ziel}`);
      return fehler;
    },
    zustand() {
      const g = T.spiel(), vorbei = !!T.spielVorbei;
      const gemein = { target: g.ziel, visit: g.aufnahme.map(kopie), visitStart: g.startRest, bust: g.bust, asked: frageOffen(T, g), ...sitzungsWerte(T, false), turn: vorbei ? null : T.dranIdx, over: vorbei };
      if (!gegen) {
        const st = T.sitzung();
        return {
          ...gemein, remaining: g.rest, dartsUsed: g.benutzt, attemptResult: ergebnis(g), open: null, starter: null, round: T.rundeNr,
          checks: st.checks, dartsChecks: st.dartsChecks, ranking: null, winner: null,
        };
      }
      const platz = vorbei ? T.rangfolge().map((p) => T.runde.indexOf(p)) : null;
      return {
        ...gemein, remaining: T.GR.map((x) => x.rest), dartsUsed: T.GR.map((x) => x.benutzt), attemptResult: T.GR.map(ergebnis), open: T.GR.map((x) => !x.fertig),
        starter: T.rundeStart, round: T.rundeNr, checks: T.runde.map((p) => T.pStat(p).checks), dartsChecks: T.runde.map((p) => T.pStat(p).dartsChecks),
        ranking: platz, winner: platz ? platz[0] : null,
      };
    },
    spielEndeAnzahl: spielEndeZaehler(seite),
    band: bandSieger(seite),
    ...eingabenVersuch(seite),
  };
}
