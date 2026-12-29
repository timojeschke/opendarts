// What the page of 100darts must have recorded and shows, computed from the model state alone (see inhalt-t20.mjs).
// The page books a visit when it is full (its limit: three darts, fewer in the last visit); the model closes it with `next`.
import { isInTarget } from '../regelmodell/100darts.mjs';

const wert = (d) => d.n * d.m;
const summe = (visit) => visit.reduce((a, d) => a + wert(d), 0);

function besetzung(z, seat) {
  const voll = z.turn === seat && z.visitOver ? [z.visit] : [];
  const gebucht = [...z.log[seat], ...voll];
  const offen = z.turn === seat && !z.visitOver ? z.visit : [];
  return { gebucht, alle: [...gebucht.flat(), ...offen] };
}

export function inhaltSoll(z) {
  return z.points.map((_, seat) => {
    const { gebucht, alle } = besetzung(z, seat), summen = gebucht.map(summe);
    return {
      darts: alle.length, pkt: alle.reduce((a, d) => a + wert(d), 0),
      b90: summen.filter((s) => s >= 90 && s < 130).length, b130: summen.filter((s) => s >= 130 && s < 170).length, b170: summen.filter((s) => s >= 170).length,
      imZiel: alle.filter((d) => isInTarget(z.options, d)).length, beste: Math.max(0, ...summen),
      aufn: summen, wuerfe: alle.map((d) => [wert(d), isInTarget(z.options, d) ? 1 : 0]),
    };
  });
}

// ---- the end screen ----
const quote = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const avg = (pkt, darts) => `\u00d8 ${((darts > 0 ? Math.round((pkt / darts) * 300) / 100 : 0).toFixed(2)).replace('.', ',')}`;
const IN_RANGE = (summen, a, b) => summen.filter((s) => s >= a && s <= b).length;

export function endeSoll(z) {
  const o = z.options, inhalt = inhaltSoll(z), n = z.points.length, name = (seat) => `P${seat + 1}`;
  const erst = z.ranking[0], i = inhalt[erst];
  const text = `${i.pkt} PUNKTE \u00b7 AVERAGE ${avg(i.pkt, i.darts)} \u00b7 BESTE AUFNAHME ${i.beste}`;
  const titel = n > 1 ? (o.mode === 'together' ? 'Geschafft.' : z.winner === null ? 'Gleichstand.' : `Sieg. ${name(erst)}`) : `${i.pkt} Punkte.`;
  return {
    band: n > 1 && o.mode === 'together' ? `Geschafft. ${o.count} DARTS PRO SPIELER \u00b7 ${n} SPIELER` : `${titel} ${text}`,
    rang: n > 1 ? z.ranking.map((seat) => { const x = inhalt[seat]; return [seat, `${x.pkt} PUNKTE`, avg(x.pkt, x.darts), o.target === 'free' ? `${x.b170}\u00d7 170+` : `${quote(x.imZiel, x.darts)} % IM ZIEL`]; }) : [],
    tabs: inhalt.map((x) => ({
      PUNKTE: String(x.pkt), AVERAGE: avg(x.pkt, x.darts), 'BESTE AUFNAHME': String(x.beste), '90+': String(IN_RANGE(x.aufn, 90, 129)),
      '130+': String(IN_RANGE(x.aufn, 130, 169)), '170+': String(IN_RANGE(x.aufn, 170, 180)), AUFNAHMEN: String(x.aufn.length), BESTWERT: String(x.pkt),
    })),
    best: inhalt.map((x) => x.pkt),
  };
}
