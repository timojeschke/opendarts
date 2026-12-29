// What the page of bobs27 must have recorded and shows, computed from the model state alone (see inhalt-spuren.mjs).
import { worthOf } from '../regelmodell/bobs27.mjs';
import { bobsGruppen, inhaltSpurenSoll, verlaufSoll } from './inhalt-spuren.mjs';

const DREI = 3, HOECHST = 1437, QUOTE = 100;   // the highest score the page stores
const delta = (ziel, treffer) => (treffer > 0 ? treffer * worthOf(ziel) : -worthOf(ziel));

export function inhaltSoll(z) {
  const verlauf = verlaufSoll(z, true, ({ ziel, treffer, seat }) => [ziel, treffer > 0 ? 1 : 0, DREI, treffer, delta(ziel, treffer), `P${seat + 1}`], (darts) => darts.length === DREI);
  return inhaltSpurenSoll(z, {
    gegen: true, verlauf, gruppen: bobsGruppen,
    ergVon: (g) => g.filter((d) => d.n === d.ziel && d.m === 2).length,
  });
}

// ---- the end screen: the stored best values and the standings board (only shown when several seats play) ----
export function endeSoll(z) {
  const inh = inhaltSoll(z), n = z.score.length;
  const darts = (seat) => inh.bahnen[seat].darts, treffer = (seat) => inh.bahnen[seat].hits;
  const quote = (seat) => (darts(seat) ? Math.round((treffer(seat) / darts(seat)) * QUOTE) : 0);
  return {
    best: z.score.map((punkte, seat) => (!z.out[seat] && punkte > 0 ? Math.min(HOECHST, punkte) : 0)),
    rang: n > 1 ? z.ranking.map((seat) => [seat, z.out[seat] ? `RAUS, ${z.score[seat]}` : `${z.score[seat]} PUNKTE`, `${darts(seat)} DARTS`, `${quote(seat)} %`]) : [],
  };
}
