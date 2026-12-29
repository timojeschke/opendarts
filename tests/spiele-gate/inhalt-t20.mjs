// What the page of t20 must have recorded, computed from the model state alone: per seat the counters, the visit list and the throw list.
// The page books a visit at its third dart (it is in the list before `next`), the model closes it with `next`: a full visit counts.
import { worth } from '../regelmodell/t20.mjs';

const DREI = 3;

export function inhaltSoll(z) {
  const o = z.options, roh = { ...o, minus: 1 };   // the kind of a dart does not depend on the option minus, its points do
  return z.points.map((_, seat) => {
    const voll = z.turn === seat && z.visit.length === DREI ? [z.visit] : [];
    const gebucht = [...z.log[seat], ...voll];
    const offen = z.turn === seat && z.visit.length < DREI ? z.visit : [];
    const darts = [...gebucht.flat(), ...offen];
    const art = darts.map((d) => worth(roh, d).k);
    const summen = gebucht.map((visit) => visit.reduce((a, d) => a + worth(o, d).k, 0));
    let serie = 0, beste = 0;
    for (const k of art) { serie = k === 3 ? serie + 1 : 0; beste = Math.max(beste, serie); }
    return {
      darts: darts.length, voll: art.filter((k) => k === 3).length, seg: art.filter((k) => k === 1).length,
      nach: art.filter((k) => k === 0).length, weg: art.filter((k) => k < 0).length, besteSerie: beste,
      dreier: gebucht.filter((visit) => visit.length === DREI && visit.every((d) => worth(o, d).k === 3)).length,
      beste: summen.length ? Math.max(...summen) : null,
      aufn: summen, wuerfe: art,
    };
  });
}

// ---- the end screen ----
const vz = (n) => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : '0');
const quote = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const WORT = { T20: 'TRIPLE', T19: 'TRIPLE', T18: 'TRIPLE', B: 'BULL', D: 'DOPPEL' };
const ZIEL = { T20: 'T20', T19: 'T19', T18: 'T18', B: 'BULL', D: 'D-RING' };

export function endeSoll(z) {
  const o = z.options, wort = WORT[o.target], inhalt = inhaltSoll(z), n = z.points.length;
  const werte = (seat) => {
    const i = inhalt[seat], pkt = z.points[seat];
    return { punkte: `${vz(pkt)} PUNKTE`, quote: `${quote(i.voll, i.darts)} % ${wort}`, serie: `SERIE ${i.besteSerie}` };
  };
  const erst = z.ranking[0], w = werte(erst);
  const text = `${w.punkte} \u00b7 ${w.quote} \u00b7 BESTE ${w.serie}`;
  const band = n > 1 && o.mode === 'together' ? `Geschafft. ${o.visits} AUFNAHMEN AUF ${ZIEL[o.target]} \u00b7 ${n} SPIELER`
    : n > 1 ? `${z.winner === null ? 'Gleichstand.' : `Sieg. P${erst + 1}`} ${text}` : `${vz(z.points[0])} Punkte. ${text}`;
  return {
    band,
    rang: n > 1 ? z.ranking.map((seat) => { const x = werte(seat); return [seat, x.punkte, x.quote, x.serie]; }) : [],
    tabs: inhalt.map((i, seat) => ({
      PUNKTE: vz(z.points[seat]), 'BESTE SERIE': String(i.besteSerie), 'BESTE AUFNAHME': i.aufn.length ? vz(Math.max(...i.aufn)) : '0',
      DARTS: String(i.darts), BESTWERT: vz(z.points[seat]), [`DREI ${wort}`]: String(i.dreier),
    })),
    best: z.points.slice(),
  };
}
