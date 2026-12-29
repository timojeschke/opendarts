// What the page of halveit must have recorded and shows, computed from the model state alone (see inhalt-t20.mjs).
// The page books a visit at its third dart and the model judges it there, `next` only passes the turn: a full visit counts.
import { hitKind } from '../regelmodell/halveit.mjs';

const DREI = 3;

// One seat: the visits it has booked as { target, darts } and the darts of its open visit.
function besetzung(z, seat) {
  const voll = z.turn === seat && z.visit.length === DREI ? [z.visit] : [];
  const gebucht = [...z.log[seat], ...voll].map((darts, j) => ({ ziel: z.targets[j], darts }));
  const offen = z.turn === seat && z.visit.length < DREI ? [{ ziel: z.targets[z.log[seat].length], darts: z.visit }] : [];
  return { gebucht, alle: [...gebucht, ...offen] };
}

const treffer = (ziel, darts) => darts.filter((d) => hitKind(d, ziel) !== null);

export function inhaltSoll(z) {
  return z.points.map((_, seat) => {
    const { gebucht, alle } = besetzung(z, seat);
    const runden = gebucht.map(({ ziel, darts }) => { const t = treffer(ziel, darts); return { p: t.reduce((a, d) => a + d.n * d.m, 0), h: t.length ? 0 : 1 }; });
    return {
      darts: alle.reduce((a, v) => a + v.darts.length, 0), treffer: alle.reduce((a, v) => a + treffer(v.ziel, v.darts).length, 0),
      halb: runden.filter((r) => r.h).length, beste: Math.max(0, ...runden.filter((r) => !r.h).map((r) => r.p)), runden,
      aufn: runden.map((r) => [r.p, r.h]),
      wuerfe: alle.flatMap(({ ziel, darts }) => darts.map((d) => [hitKind(d, ziel) === null ? 0 : d.n * d.m, hitKind(d, ziel) === null ? 0 : 1])),
    };
  });
}

// ---- the end screen ----
export function endeSoll(z) {
  const inhalt = inhaltSoll(z), n = z.points.length, name = (seat) => `P${seat + 1}`;
  const werte = (seat) => ({ punkte: `${z.points[seat]} PUNKTE`, treffer: `${inhalt[seat].treffer} TREFFER`, halb: `${inhalt[seat].halb}\u00d7 HALBIERT` });
  const erst = z.ranking[0], w = werte(erst);
  const titel = n > 1 ? (z.winner === null ? 'Gleichstand.' : `Sieg. ${name(erst)}`) : `${z.points[erst]} Punkte.`;
  return {
    band: `${titel} ${name(erst)} \u00b7 ${w.treffer} \u00b7 ${w.halb}`,
    rang: n > 1 ? z.ranking.map((seat) => { const x = werte(seat); return [seat, x.punkte, x.treffer, x.halb]; }) : [],
    tabs: inhalt.map((i, seat) => ({
      PUNKTE: String(z.points[seat]), TREFFER: String(i.treffer), DARTS: String(i.darts), HALBIERT: String(i.halb),
      'BESTE RUNDE': String(i.beste), BESTWERT: String(z.points[seat]),
    })),
    best: z.points.slice(),
  };
}
