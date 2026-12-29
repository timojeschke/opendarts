// Page adapter for bobs27.html. The state it returns has the names of the model state.
// The page has one lane per seat (SP); its game ends only after OK (spielVorbei), the model's at the last settlement.
import { grundFehler, spielEndeZaehler, bandSieger, endeBild } from './seite-neu.mjs';
import { ladeSpuren, rangSicht, eingaben } from './seite-spuren.mjs';
import { wurfListen } from './statistik.mjs';
import { inhaltSpuren } from './seite-rahmen.mjs';

const AUS = { below: 'unter', zero: 'null' };
const STANDARD = { bull: 1, outAt: 'below' };
const kopie = (d) => ({ n: d.n, m: d.m });

export function neuesSpiel(opt, next) {
  const o = { ...STANDARD, ...opt };
  const seite = ladeSpuren({ datei: 'bobs27.html', ablage: 'tjbobs27.v1', einstAblage: 'tjbobs27.einst', einst: { bull: o.bull, aus: AUS[o.outAt] }, spieler: opt.players ?? 1, next,
    profilZusatz: (opt.bestVorher ?? []).map((v) => ({ high: v })) });
  const T = seite.T;
  const ein = eingaben(seite, { wartet: () => T.endeWartet, aufnahme: () => T.G.aufnahme.map(kopie) });
  return {
    // The seat 0 plays as a bot from now on (the gate throws its darts itself, the page only decides what happens at its end).
    bot: (an) => { T.runde[0].bot = an; },
    ziehungen: () => null,
    pruefeAufbau(opts) {
      const e = { ...STANDARD, ...opts }, fehler = grundFehler(T, opts.players ?? 1);
      if (+T.EINST.bull !== e.bull) fehler.push(`bull: wanted ${e.bull}, page has ${T.EINST.bull}`);
      if (T.EINST.aus !== AUS[e.outAt]) fehler.push(`outAt: wanted ${AUS[e.outAt]}, page has ${T.EINST.aus}`);
      if (T.FOLGE.length !== (e.bull ? 21 : 20)) fehler.push(`targets: ${T.FOLGE.length}`);
      return fehler;
    },
    zustand() {
      const lane = T.SP[T.dranIdx], { ranking, winner } = rangSicht(T);
      return {
        score: T.SP.map((s) => s.score), position: T.SP.map((s) => s.pos), target: T.spurZu(lane) ? null : T.zielVon(lane), visit: T.G.aufnahme.map(kopie),
        out: T.SP.map((s) => s.raus), finished: T.SP.map((s) => s.fertig), turn: T.dranIdx, round: T.rundeNr, over: T.spielVorbei,
        ranking, winner: T.runde.length > 1 ? winner : null, endeWartet: T.endeWartet, eingabe: ein.letzte().eingabe, aufnahmeVorher: ein.letzte().aufnahmeVorher,
      };
    },
    band: bandSieger(seite),
    ende: () => endeBild(seite, (p) => p.high ?? 0),
    inhalt: () => inhaltSpuren(T, (x) => [x.z, x.ok ? 1 : 0, x.d, x.hits, x.delta, x.wer]),
    spielEndeAnzahl: spielEndeZaehler(seite),
    statistik: () => ({ wuerfe: wurfListen(T.sitzung().wuerfe, T.runde.map((p) => p.name)), darts: T.SP.map((s) => s.darts), punkte: T.SP.map((s) => s.score) }),
    ...ein,
  };
}
