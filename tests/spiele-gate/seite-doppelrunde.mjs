// Page adapter for doppelrunde.html. The state it returns has the names of the model state.
// "against": one lane per seat, "together": one lane for all (the model gives single values then).
// The page draws the random order itself; ziehungen() hands it to the model as the option "targets".
import { grundFehler, spielEndeZaehler, bandSieger, endeBild } from './seite-neu.mjs';
import { ladeSpuren, rangSicht, eingaben } from './seite-spuren.mjs';
import { wurfListen } from './statistik.mjs';
import { inhaltSpuren } from './seite-rahmen.mjs';

const FOLGE = { row: 'reihe', popular: 'beliebt', random: 'zufall' };
const MODUS = { together: 'zusammen', against: 'gegen' };
const STANDARD = { order: 'row', dartsPerDouble: 9, bull: 1, mode: 'together' };
const ZAHLEN = 20;
const BULL = 25;
const kopie = (d) => ({ n: d.n, m: d.m });

// The row list the page shuffles: 1 to 20 and the bull when it is on.
const reihe = (bull) => [...Array.from({ length: ZAHLEN }, (_, i) => i + 1), ...(bull ? [BULL] : [])];

export function neuesSpiel(opt, next) {
  const o = { ...STANDARD, ...opt };
  const einst = { folge: FOLGE[o.order], darts: o.dartsPerDouble, bull: o.bull, modus: MODUS[o.mode] };
  const seite = ladeSpuren({
    datei: 'doppelrunde.html', ablage: 'tjdoppel.v1', einstAblage: 'tjdoppel.einst', einst, spieler: opt.players ?? 1, next,
    ziel: o.order === 'random' ? opt.targets : null, start: reihe(o.bull),
    profilZusatz: (opt.bestVorher ?? []).map((v) => ({ bestQ: v })),
  });
  const T = seite.T;
  const ein = eingaben(seite, { wartet: () => T.endeWartet, aufnahme: () => T.G.aufnahme.map(kopie) });
  return {
    // The seat 0 plays as a bot from now on (the gate throws its darts itself, the page only decides what happens at its end).
    bot: (an) => { T.runde[0].bot = an; },
    ziehungen: () => T.FOLGE.slice(),
    pruefeAufbau(opts) {
      const e = { ...STANDARD, ...opts }, fehler = grundFehler(T, opts.players ?? 1);
      for (const [k, v] of Object.entries({ folge: FOLGE[e.order], darts: e.dartsPerDouble, bull: e.bull, modus: MODUS[e.mode] })) {
        if (String(T.EINST[k]) !== String(v)) fehler.push(`${k}: wanted ${v}, page has ${T.EINST[k]}`);
      }
      if (opts.targets && opts.order === 'random' && T.FOLGE.join() !== opts.targets.join()) fehler.push(`targets: wanted ${opts.targets.join()}, page has ${T.FOLGE.join()}`);
      return fehler;
    },
    zustand() {
      const gegen = T.gegenModus(), lane = T.spur(), { ranking, winner } = rangSicht(T), sp = (feld) => (gegen ? T.SP.map((s) => s[feld]) : T.SP[0][feld]);
      return {
        targets: T.FOLGE.slice(), position: sp('pos'), target: T.spurZu(lane) ? null : T.zielVon(lane), dartsOnTarget: sp('zielDarts'), hits: sp('hits'), darts: sp('darts'),
        visit: T.G.aufnahme.map(kopie), turn: T.dranIdx, round: T.rundeNr, over: T.spielVorbei,
        ranking: gegen ? ranking : null, winner: gegen && T.runde.length > 1 ? winner : null, endeWartet: T.endeWartet, eingabe: ein.letzte().eingabe, aufnahmeVorher: ein.letzte().aufnahmeVorher,
      };
    },
    band: bandSieger(seite),
    ende: () => endeBild(seite, (p) => p.bestQ ?? 0),
    inhalt: () => inhaltSpuren(T, (x) => [x.z, x.ok ? 1 : 0, x.d, x.wer]),
    spielEndeAnzahl: spielEndeZaehler(seite),
    statistik: () => ({ wuerfe: wurfListen(T.sitzung().wuerfe, T.runde.map((p) => p.name)), darts: T.SP.map((s) => s.darts) }),
    ...ein,
  };
}
