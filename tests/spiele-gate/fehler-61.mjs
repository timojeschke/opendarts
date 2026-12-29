// Built-in errors for S8 (61): the shared ones (fehler-versuch.mjs) and those of the lowest target and the darts for high targets.
import { DATEI, gemeinsameFehler } from './fehler-versuch.mjs';

export const FEHLER_61 = [
  ...gemeinsameFehler('61'),
  { id: '61-floor-3', kategorie: 'lowest target', datei: DATEI,
    suche: "'61':{start:61,min:2,", ersatz: "'61':{start:61,min:3,",
    text: 'the target never falls below 3' },
  { id: '61-high-limit-boundary', kategorie: 'darts for high targets', datei: DATEI,
    suche: "MODUS==='61'&&z>=121?", ersatz: "MODUS==='61'&&z>121?",
    text: 'the target 121 plays the normal number of darts' },
  { id: '61-high-limit-swapped', kategorie: 'darts for high targets', datei: DATEI,
    suche: '?+E().dartsHoch:+E().darts', ersatz: '?+E().darts:+E().dartsHoch',
    text: 'the two dart limits are swapped' },
];

export const KEINE_FEHLER_61 = [];
