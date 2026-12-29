// Counts the undo inputs that go back into a visit `next` has closed: the visit is empty, the game runs and there is something to take back.
// Part of the description of the games whose model keeps an undo trail (`trail`) or history (`history`) (the sheet rule on undo).
export const TAG_UNDO_GESCHLOSSEN = 'undo/closed';

export const UNDO_GESCHLOSSEN = {
  undoTags: (z) => ((z.trail ?? z.history).length > 0 && z.visit.length === 0 && !z.over ? [TAG_UNDO_GESCHLOSSEN] : []),
  partieTags: [TAG_UNDO_GESCHLOSSEN],
};
