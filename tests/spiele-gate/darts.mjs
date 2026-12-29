// Dart helpers shared by the dart pickers. A dart is { n, m }: n 1..20 or 25 (bull) or 0 (miss), m the ring.
export const MISS = { n: 0, m: 0 };
export const wert = (d) => d.n * d.m;

// Every dart that exists on the board.
const ALLE_DARTS = (() => {
  const liste = [];
  for (let n = 1; n <= 20; n++) for (let m = 1; m <= 3; m++) liste.push({ n, m });
  liste.push({ n: 25, m: 1 }, { n: 25, m: 2 });
  return liste;
})();

// A dart worth exactly v with one of the given rings, or null.
export function dartMitWert(v, ringe) {
  for (const m of ringe) {
    if (v % m === 0 && v / m >= 1 && v / m <= 20) return { n: v / m, m };
    if (m === 1 && v === 25) return { n: 25, m: 1 };
    if (m === 2 && v === 50) return { n: 25, m: 2 };
  }
  return null;
}

export const alleDarts = () => ALLE_DARTS.map((d) => ({ n: d.n, m: d.m }));
export const zufallsDart = (next) => ALLE_DARTS[Math.floor(next() * ALLE_DARTS.length)];
export const kurz = (d) => (d.n === 0 ? 'M' : d.n === 25 ? (d.m === 2 ? '50' : '25') : `${'SDT'[d.m - 1]}${d.n}`);
// Text form used in the example files: S20, D20, T20, M, and the bull as 25/50 (x01, cricket) or SB/DB (the other games).
export function ausText(text) {
  if (text === 'M') return { ...MISS };
  if (text === '25' || text === 'SB') return { n: 25, m: 1 };
  if (text === '50' || text === 'DB') return { n: 25, m: 2 };
  const t = /^([SDT])(\d{1,2})$/.exec(text);
  if (!t) throw new Error(`bad dart text ${text}`);
  return { n: +t[2], m: 'SDT'.indexOf(t[1]) + 1 };
}
