// What S2 does at the end of a game, before the inputs that must change nothing: the page may still wait for OK there, so answer it,
// or take the end back with undo or a correction and play on. A page that never ends on OK, or that keeps its end question after
// an undo or a correction, is only found by these inputs. The tags show that every kind happened often enough.
export const TAG_ENDE_OK = 'end/ok';
export const TAG_ENDE_UNDO = 'end/undo';
export const TAG_ENDE_KORREKTUR = 'end/fix';

export const ENDE_AKTIONEN = {
  endeAktionen: true,
  endeZuege: true,   // S2 plays inputs at the end
  partieTags: [TAG_ENDE_OK, TAG_ENDE_UNDO, TAG_ENDE_KORREKTUR],
};

// Games whose finished visit is empty at the end: there is no dart to correct, so the tag could never be counted.
export const ENDE_AKTIONEN_OHNE_KORREKTUR = {
  endeAktionen: true,
  endeZuege: true,   // S2 plays inputs at the end
  partieTags: [TAG_ENDE_OK, TAG_ENDE_UNDO],
};
