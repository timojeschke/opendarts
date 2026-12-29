// Built-in errors for S8 (121): the shared ones (fehler-versuch.mjs) and those of the protected value.
import { DATEI, gemeinsameFehler } from './fehler-versuch.mjs';

export const FEHLER_121 = [
  ...gemeinsameFehler('121'),
  { id: '121-protected-slow', kategorie: 'protected value', datei: DATEI,
    suche: 'if(VOR.cp&&ok&&s.benutzt<=3&&', ersatz: 'if(VOR.cp&&ok&&s.benutzt<=4&&',
    text: 'a check with four darts raises the protected value' },
  { id: '121-protected-at-170', kategorie: 'protected value', datei: DATEI,
    suche: '&&s.ziel<170&&cpZiel>teamCp()', ersatz: '&&s.ziel<=170&&cpZiel>teamCp()',
    text: 'a check at 170 raises the protected value' },
  { id: '121-cp-at-170', kategorie: 'target', datei: DATEI,
    suche: 'let naechstes=ok?Math.min(170,s.ziel+E().plus):(', ersatz: "let naechstes=ok?(s.ziel>=170&&fail==='cp'?teamCp():Math.min(170,s.ziel+E().plus)):(",
    text: 'a check at 170 with the failure mode cp falls back to the protected value' },
  { id: '121-fail-below-protected', kategorie: 'protected value', datei: DATEI,
    suche: 'Math.max(VOR.min,VOR.cp?teamCp():0,s.ziel-E().minus)', ersatz: 'Math.max(VOR.min,s.ziel-E().minus)',
    text: 'a failure may fall below the protected value' },
  { id: '121-fail-cp-minus', kategorie: 'protected value', datei: DATEI,
    suche: ":fail==='minus'?Math.max(", ersatz: ":fail==='cp'?Math.max(",
    text: 'the failure mode cp steps down by one' },
];

export const KEINE_FEHLER_121 = [];
