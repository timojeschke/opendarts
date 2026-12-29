// What the page shows when the game is over, against values computed from the model state alone (def.endeSoll(modelState) against
// sicht.ende(), both plain objects). The page adapter opens the statistics screen of the page and reads what it writes:
// the best values of the seats, the standings board, the key figures of every tab and the numbers of the end band.
import { ersterPfad, wortlaut, leerzeichen } from './inhalt-pruefung.mjs';

export const ohneTags = (html) => String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

// The pairs <small>label</small><b>value</b> of the key figure blocks of the statistics screen: label to text of the value.
export function kennzahlenAus(html) {
  const paare = {};
  for (const m of String(html).matchAll(/<small>([^<]*)<\/small><b[^>]*>(.*?)<\/b>/g)) paare[ohneTags(m[1])] = ohneTags(m[2]);
  return paare;
}

// The rows of the standings board: the cells of each row as text.
export function zeilenAus(html) {
  return [...String(html).matchAll(/<div class="rg-zeile[^"]*">(.*?)<\/div>/g)].map((m) => [...m[1].matchAll(/<(?:span|b)[^>]*>(.*?)<\/(?:span|b)>/g)].map((c) => ohneTags(c[1])));
}

export const hatEnde = (def) => typeof def.endeSoll === 'function';

// null when the game gives nothing for its end screen or page and model agree.
export function endeBildUnterschied(def, sicht, zustand) {
  if (!hatEnde(def)) return null;
  if (typeof sicht.ende !== 'function') return { feld: 'ende', a: 'the page adapter gives no sicht.ende()', b: 'required' };
  const r = ersterPfad(leerzeichen(sicht.ende()), wortlaut(def.endeSoll(zustand)), '', true);
  return r && { feld: `ende${r.pfad}`, a: r.a, b: r.b };
}
