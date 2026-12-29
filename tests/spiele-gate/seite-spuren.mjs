// Parts the page adapters of bobs27 and doppelrunde share: both pages keep one lane per seat (SP) and a list of doubles (FOLGE),
// and the game ends only after the player confirms with OK (known deviation, see bekannte-abweichungen.json).
import { ladeUndStarte, eingaben } from './seite-neu.mjs';
import { mischZahlen } from './mischung.mjs';
import { seededGlobals } from './zufall.mjs';

// The last entry wraps spielEnde of the page once, so that the gate can count how often the end routine runs (`spielEndeZaehler`).
export const ENDE_SPUREN = 'get runde(){return runde}, get dranIdx(){return dranIdx}, get rundeNr(){return rundeNr}, get spielVorbei(){return spielVorbei}, get endeWartet(){return endeWartet}, '
  + 'get G(){return G}, get SP(){return SP}, get FOLGE(){return FOLGE}, get gesperrt(){return gesperrt}, get EINST(){return EINST}, get spielLaeuft(){return spielLaeuft}, '
  + 'get korrOffen(){return korrOffen}, dart, zurueck, korrigieren, rangfolge, zielVon, spurZu, spur, gegenModus, alleZu, sitzung, statistikZeigen, statTabZeigen'
  + ', __zaehle: (() => { const alt = spielEnde; spielEnde = function (...a) { globalThis.__spielEnde = (globalThis.__spielEnde || 0) + 1; return alt.apply(this, a); }; return 1; })()';

// Loads the page; a given list of doubles (`ziel`, the model option "targets") is steered into the page's shuffle.
export function ladeSpuren({ datei, ablage, einstAblage, einst, spieler, next, ziel, start, vorher, speicherZusatz, ohneStart, profilZusatz }) {
  let gelenkt = null;
  const zufall = () => (gelenkt && gelenkt.length ? gelenkt.shift() : next());
  const seite = ladeUndStarte({
    datei, ablage, einstAblage, einst, ende: ENDE_SPUREN, spieler, fenster: seededGlobals(zufall), vorher, speicherZusatz, ohneStart, profilZusatz,
    vorStart() { if (ziel) gelenkt = mischZahlen(start, ziel); },
  });
  gelenkt = null;
  return seite;
}

// The seat that is first in the page's ranking, and the whole ranking as seats; null until the game is over.
export function rangSicht(T) {
  if (!T.spielVorbei) return { ranking: null, winner: null };
  const ranking = T.rangfolge().map((p) => T.runde.indexOf(p));
  return { ranking, winner: ranking[0] };
}

export { eingaben };
