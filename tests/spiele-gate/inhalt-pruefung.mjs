// The content the page recorded against values the gate computes from the model alone (the model state carries the closed visits).
// A game description gives def.inhaltSoll(modelState) => one plain object per seat, the page adapter gives sicht.inhalt() => the same
// shape read from the data of the page (the counters per seat, the visit list and the throw list of the session). The core compares
// them after every input of S2 and names the first differing value. What the page shows on its end screen is compared once at the
// end of the game (def.endeSoll(modelState) against sicht.ende(), see ende-bild.mjs).
import { SpracheDe } from '../sprache-de.mjs';

const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const abbilden = (wert, f) => {
  if (typeof wert === 'string') return f(wert);
  if (Array.isArray(wert)) return wert.map((x) => abbilden(x, f));
  if (wert !== null && typeof wert === 'object') return Object.fromEntries(Object.entries(wert).map(([k, v]) => [k, abbilden(v, f)]));
  return wert;
};
const ohneFest = (text) => text.replaceAll('\u00a0', ' ');

// The singular rule of the page (assets/sprache.js: "1 PUNKTE" shows as "1 PUNKT") is the product's wording, not a game rule: the expected
// texts go through the same function, so that the comparison is about the numbers and not about the grammar. The no-break space that
// the function puts before "%" is not content: the page sets it only in texts that pass through Sprache.t, so both sides lose it.
export const wortlaut = (wert, einzahl = SpracheDe.einzahl) => abbilden(wert, (t) => ohneFest(einzahl(t)));
export const leerzeichen = (wert) => abbilden(wert, ohneFest);

// First differing path of two plain values, or null.
// nurSoll: values of the page that the model side does not name are not compared (the end screen shows more than the game states).
export function ersterPfad(ist, soll, pfad = '', nurSoll = false) {
  if (gleich(ist, soll)) return null;
  const beide = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  if (beide(ist) && beide(soll)) {
    for (const k of new Set([...(nurSoll ? [] : Object.keys(ist)), ...Object.keys(soll)])) {
      const r = ersterPfad(ist[k], soll[k], `${pfad}.${k}`, nurSoll);
      if (r) return r;
    }
    if (nurSoll) return null;
  }
  if (Array.isArray(ist) && Array.isArray(soll)) {
    for (let i = 0; i < Math.max(ist.length, soll.length); i++) {
      const r = ersterPfad(ist[i], soll[i], `${pfad}[${i}]`, nurSoll);
      if (r) return r;
    }
    if (nurSoll) return null;
  }
  return { pfad, a: ist, b: soll };
}

export const hatInhalt = (def) => typeof def.inhaltSoll === 'function';

// The difference after one input, null when the game supplies no content or page and model agree.
export function inhaltUnterschied(def, sicht, zustand) {
  if (!hatInhalt(def)) return null;
  if (typeof sicht.inhalt !== 'function') return { feld: 'inhalt', a: 'the page adapter gives no sicht.inhalt()', b: 'required' };
  const r = ersterPfad(leerzeichen(sicht.inhalt()), wortlaut(def.inhaltSoll(zustand)));
  return r && { feld: `inhalt${r.pfad}`, a: r.a, b: r.b };
}
