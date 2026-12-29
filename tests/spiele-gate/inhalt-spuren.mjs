// What the pages of bobs27 and doppelrunde must have recorded, computed from the model state alone (see inhalt-t20.mjs).
// The model keeps one list of all darts in throw order (`log`); the lanes, the per-player throw lists and the history are read from it.

export const trifft = (d) => d.n === d.ziel && d.m === 2;
export const wurfZeile = (d) => [d.ziel, trifft(d) ? 1 : 0, d.n, d.m];

// The darts of one lane: a seat's own in "against", all seats' in "together".
export const bahn = (z, lane, gegen) => z.log.filter((d) => !gegen || d.seat === lane);

// bobs27: the darts of one lane in groups of three, one group per settled double.
export function bobsGruppen(darts) {
  const gruppen = [];
  for (let i = 0; i + 3 <= darts.length; i += 3) gruppen.push(darts.slice(i, i + 3));
  return gruppen;
}

// doppelrunde: the darts of one lane grouped per double; a group is settled by a hit or when the limit of darts is reached.
export function doppelGruppen(darts, limit) {
  const gruppen = [];
  for (const d of darts) {
    const letzte = gruppen[gruppen.length - 1];
    if (letzte && !letzte.fertig) letzte.darts.push(d); else gruppen.push({ darts: [d], fertig: false });
    const g = gruppen[gruppen.length - 1];
    g.fertig = trifft(d) || (limit > 0 && g.darts.length >= limit);
  }
  return gruppen.map((g) => ({ ...g, ziel: g.darts[0].ziel }));
}

// The history list of the page, newest first: one row per settled double, in the order the doubles were settled.
// `zeile(rows)` builds a row from { ziel, treffer, wuerfe, seat, delta }; `settled(counted)` says when a dart settles its double.
export function verlaufSoll(z, gegen, zeile, settled) {
  const offen = new Map(), rows = [];
  for (const d of z.log) {
    const lane = gegen ? d.seat : 0, cur = offen.get(lane) ?? { ziel: d.ziel, darts: [] };
    cur.darts.push(d);
    if (settled(cur.darts)) { offen.delete(lane); rows.push(zeile({ ziel: cur.ziel, treffer: cur.darts.filter(trifft).length, wuerfe: cur.darts.length, seat: d.seat })); }
    else offen.set(lane, cur);
  }
  return rows.reverse();
}

// What both pages record per player, lane and history row; `erg` lists the result of every settled double.
export function inhaltSpurenSoll(z, { gegen, gruppen, ergVon, verlauf }) {
  const seats = z.score ? z.score.length : z.options.players, lanes = gegen ? seats : 1;
  return {
    spieler: Array.from({ length: seats }, (_, seat) => ({ wuerfe: z.log.filter((d) => d.seat === seat).map(wurfZeile) })),
    bahnen: Array.from({ length: lanes }, (_, lane) => {
      const darts = bahn(z, lane, gegen);
      return { darts: darts.length, hits: darts.filter(trifft).length, erg: gruppen(darts).filter((g) => g.fertig !== false).map(ergVon) };
    }),
    verlauf,
  };
}
