// Known deviations of bobs27, doppelrunde and t20 at the end of the game. Each one is tied to something the page shows and ends with it.
// endeMitOk: the page ends the game only after OK (or another dart). While it waits at the end question it is not over and has no
//   ranking and no winner; the sheet has the game over at the last dart. Once OK answered the question (input 'bestaetigt') nothing is
//   left out: the game must be over then, with ranking and winner.
// endeAufnahmeSteht: a correction that makes an earlier dart the winning one leaves the darts behind it in the visit until that OK
//   (a second correction can take the win away again); the sheet drops them at once. Only extra darts after the sheet's visit.
// endeAufnahmeBleibt: OK on an open visit that ends the game leaves the visit on display; the sheet empties it with the OK.
//   (Only the page states carry aufnahmeVorher; the model side of S1 never gets an exception.) Left out is only the visit that was on display before, filled up with misses; any other darts there are a deviation.
const istFehlwurf = (d) => d.n === 0 && d.m === 0;
const MAX_AUFNAHME = 3;

export const istAlteAufnahme = (ist) => ist.visit.length <= MAX_AUFNAHME
  && ist.aufnahmeVorher.every((d, i) => ist.visit[i] && ist.visit[i].n === d.n && ist.visit[i].m === d.m)
  && ist.visit.slice(ist.aufnahmeVorher.length).every(istFehlwurf);

export const AUSNAHMEN_ENDE = {
  endeMitOk: (soll, ist) => (ist.endeWartet && ist.eingabe !== 'bestaetigt' ? ['over', 'ranking', 'winner'] : []),
  endeAufnahmeSteht: (soll, ist) => (soll.over && ist.endeWartet && soll.visit && ist.visit.length > soll.visit.length
    && soll.visit.every((d, i) => ist.visit[i].n === d.n && ist.visit[i].m === d.m) ? ['visit'] : []),
  endeAufnahmeBleibt: (soll, ist) => (soll.over && soll.visit.length === 0 && ist.aufnahmeVorher && istAlteAufnahme(ist) ? ['visit'] : []),
};
