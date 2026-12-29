// Shared part of the description of a game whose model knows undo and fix itself and whose flat state is the model state
// reduced to the compared fields. The names of the fields are the names of the model state.
const VISIT_DARTS = 3;

// felder: the fields compared in S1 and S2 (the examples state them), nurLaufend: fields that are only defined while the game runs.
// berechnet: fields the model state does not hold but the page shows, as functions of the model state. The examples do not name them:
// S1 takes the value from the model at every step and holds both sides to it.
// immer: fields of the model state that S1 holds both sides to in the same way (session counters and the list of throws), also when the
// example does not name them.
export function modellSpiel(game, felder, nurLaufend = [], berechnet = {}, immer = []) {
  const alle = [...felder, ...Object.keys(berechnet)];
  return {
    game,
    adapter: () => import(`./seite-${game}.mjs`),
    felder: alle, s1Felder: alle, s1Genannt: true, s1Berechnet: [...Object.keys(berechnet), ...immer], nurLaufend,
    beendet: (s) => s.over === true,
    flach: (s) => Object.fromEntries([...felder.map((k) => [k, s[k]]), ...Object.entries(berechnet).map(([k, f]) => [k, f(s)])]),
    undo: 'modell',
    endeAktionen: true,
    bandSoll: (z) => z.winner ?? null,
    aufnahmeDarts: (z) => z.visit.length,
    aufnahmeEnde: (z) => z.over || z.visit.length === VISIT_DARTS,
    optionenS1: (opt) => ({ ...opt }),
    optionen: (cfg) => ({ ...cfg }),
  };
}
