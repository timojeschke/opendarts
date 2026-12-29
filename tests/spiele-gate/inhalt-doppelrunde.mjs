// What the page of doppelrunde must have recorded and shows, computed from the model state alone (see inhalt-spuren.mjs).
import { doppelGruppen, inhaltSpurenSoll, trifft, verlaufSoll } from './inhalt-spuren.mjs';

export function inhaltSoll(z) {
  const gegen = z.options.mode === 'against', limit = z.options.dartsPerDouble;
  const settled = (darts) => trifft(darts[darts.length - 1]) || (limit > 0 && darts.length >= limit);
  const verlauf = verlaufSoll(z, gegen, ({ ziel, treffer, wuerfe, seat }) => [ziel, treffer > 0 ? 1 : 0, wuerfe, `P${seat + 1}`], settled);
  return inhaltSpurenSoll(z, {
    gegen, verlauf,
    gruppen: (darts) => doppelGruppen(darts, limit),
    ergVon: (g) => (trifft(g.darts[g.darts.length - 1]) ? 1 : 0),
  });
}

// ---- the end screen: the stored best values and the standings board (only shown when several seats play against each other) ----
const QUOTE = 100;

export function endeSoll(z) {
  const inh = inhaltSoll(z), gegen = z.options.mode === 'against', n = z.options.players;
  const bahn = (seat) => inh.bahnen[gegen ? seat : 0];
  const quote = (seat) => (bahn(seat).darts ? Math.round((bahn(seat).hits / bahn(seat).darts) * QUOTE) : 0);
  return {
    best: Array.from({ length: n }, (_, seat) => quote(seat)),
    rang: gegen && n > 1 ? z.ranking.map((seat) => [seat, `${bahn(seat).hits} TREFFER`, `${bahn(seat).darts} DARTS`, `${quote(seat)} %`]) : [],
  };
}
