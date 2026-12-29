// Seeded random source and clock for the page VM.
// The pages call Math.random (dart position jitter, bots) and Date.now (session start), so every run would differ
// without this. The same seed gives the same game, which makes a red run reproducible from its printed seed.

// mulberry32: small, fast, good enough for test input.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One seed per (global seed, game name, game number): games do not depend on each other, so a single game can be replayed alone.
export function gameSeed(seed, name, index) {
  let h = 2166136261;
  for (const ch of `${name}:${seed}:${index}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

// Replacements for the VM globals. A fixed clock: nothing in a page may depend on elapsed time.
export function seededGlobals(next) {
  const fixed = 1_700_000_000_000;
  const SeededMath = Object.create(Math);
  SeededMath.random = next;
  class SeededDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(fixed); }
    static now() { return fixed; }
  }
  return { Math: SeededMath, Date: SeededDate };
}

export const pick = (next, list) => list[Math.floor(next() * list.length)];
export const chance = (next, p) => next() < p;
