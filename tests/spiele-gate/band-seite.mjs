// What the end display of a page names as the winner, for the check of ende-pruefung.mjs (sicht.band()):
// the index of the seat, null when it names nobody or when the end display the game has to show is missing (a game of two or more
// seats that is over), undefined while there is nothing to show: the game runs, or a single player plays.

// The end band is put up by a timer after the win; once the game is over the timers pending at that moment run, once.
function laufeTimer(seite) {
  const n = seite.timer.length;
  for (let i = 0; i < n; i++) { const t = seite.timer[i]; if (!t.aus) { t.aus = true; t.f(); } }
}

// Games with the band "Sieg. <name>" in #ergBand once T.sieger is set. A solo band names nobody (undefined: nothing to compare).
// Shanghai wins at once with "Shanghai." and the name in capitals in the small line.
export function bandSieger(seite) {
  return () => {
    const T = seite.T;
    if (!T.sieger || T.runde.length === 1) return undefined;
    laufeTimer(seite);
    const html = String(seite.eigenschaften.ergBand?.innerHTML ?? '');
    const name = /Sieg\. ([^<]+)</.exec(html)?.[1];
    const gross = /Shanghai\.<\/span>.*<small>(.+?) {2}·/.exec(html)?.[1];
    const i = name !== undefined ? T.runde.findIndex((p) => p.name === name)
      : gross !== undefined ? T.runde.findIndex((p) => p.name.toUpperCase() === gross) : -1;
    return i < 0 ? null : i;
  };
}

// x01 names the winner in the heading of the result display (#stTitel: "Sieg." and "<name>.").
export function bandSiegerX01(seite) {
  return () => {
    const T = seite.T;
    if (!T.spielVorbei || T.runde.length === 1) return undefined;
    const kinder = seite.elemente.stTitel?.children;
    const text = String(kinder?.[1]?.textContent ?? '');
    const i = T.runde.findIndex((p) => `${p.name}.` === text);
    return i < 0 ? null : i;
  };
}
