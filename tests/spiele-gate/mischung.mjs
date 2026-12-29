// Random numbers that make a draw or shuffle of a page end in a list the rule model gets as an input option.
// The page draws by chance; a fixed example needs the same list on the page and on the model.

// Fisher-Yates from the back (the page's own shuffle: j = floor(r * (i + 1))) of the list `start`, ending in `ziel`.
export function mischZahlen(start, ziel) {
  const a = start.slice(), r = [];
  for (let i = a.length - 1; i > 0; i--) {
    const j = a.indexOf(ziel[i]);
    r.push((j + 0.5) / (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return r;
}

const ZAHL_BEREICH = 20;
const HALBIERT_ZAHLEN = 5;

// The random list of halveit: five different numbers (1 + floor(r * 20)), then a D and a T are put in (floor(r * (length + 1))),
// the bull comes last. Numbers in the order they come out, then the place of the D, then the place of the T.
export function halveitZahlen(liste) {
  const ersteSieben = liste.slice(0, -1);
  const ohneT = ersteSieben.filter((x) => x !== 'T');
  const zahlen = ohneT.filter((x) => x !== 'D');
  if (zahlen.length !== HALBIERT_ZAHLEN) throw new Error('halveit list needs five numbers, a D and a T');
  return [
    ...zahlen.map((n) => (n - 1 + 0.5) / ZAHL_BEREICH),
    (ohneT.indexOf('D') + 0.5) / (HALBIERT_ZAHLEN + 1),
    (ersteSieben.indexOf('T') + 0.5) / (HALBIERT_ZAHLEN + 2),
  ];
}
