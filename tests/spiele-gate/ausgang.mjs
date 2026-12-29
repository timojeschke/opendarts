// The exit rule of the gate in one place: a run is red when a game that counts has a requested stage that is not OK.
// NOT RUN is not OK, so a requested stage that cannot run stays red. With --only-ready only games with a gate line count.
export function laufIstRot({ spiele, bereit, nurBereit, ergebnis, gefordert }) {
  const gezaehlt = nurBereit ? spiele.filter((g) => bereit[g]) : spiele;
  return gezaehlt.some((g) => gefordert.some((s) => ergebnis[g][s].status !== 'OK'));
}
