// Two checks at the end of a game that every game can use, taken from what the page shows and does:
//   band         the name the end band names must be the place the model puts first (def.bandSoll(modelState); the page adapter
//                gives sicht.band(), or undefined while there is no end band to show: then nothing is compared; a band that is
//                missing after the end is null and so a difference)
//   spielEnde    the end routine of the page (sicht.spielEndeAnzahl()) runs exactly once when the game is over and not before
// A game with end actions must state both sides (def.bandSoll and sicht.band): without them the band is not checked at all, so the gate is red.
export function bandUnterschied(def, sicht, zustand) {
  if (def.endeAktionen && typeof def.bandSoll !== 'function') return { feld: 'bandSoll', a: 'missing in the description of the game', b: 'required' };
  if (def.endeAktionen && typeof sicht.band !== 'function') return { feld: 'band', a: 'the page adapter gives no sicht.band()', b: 'required' };
  if (typeof def.bandSoll !== 'function' || typeof sicht.band !== 'function') return null;
  const ist = sicht.band();
  if (ist === undefined) return null;
  const soll = def.bandSoll(zustand);
  return JSON.stringify(ist) === JSON.stringify(soll) ? null : { feld: 'band', a: ist, b: soll };
}

export function spielEndeUnterschied(sicht, ist) {
  if (typeof sicht.spielEndeAnzahl !== 'function') return null;
  const anzahl = sicht.spielEndeAnzahl(), soll = ist.over ? 1 : 0;
  return anzahl === soll ? null : { feld: 'spielEnde', a: anzahl, b: soll };
}

export function endeUnterschied(def, sicht, ist, zustand) {
  return bandUnterschied(def, sicht, zustand) || spielEndeUnterschied(sicht, ist);
}
