# halveit: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [HI] = https://en.wikipedia.org/wiki/Halve_it and https://dartcounter.net/games/halve-it (one visit per target, hits add their value, a visit without a hit halves the total; the sources differ on the rounding and on the target list). [House] = own rule of this project.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players; seat 0 throws first in every round. A round is one visit of every seat. Round `r` has the target `T[r]`, counted from 1.

| Rule | Text | Source |
|---|---|---|
| H-01 | The target list `T` has 8 entries, one per round. With the option "list" on "standard": 20, 16, D, 17, 18, T, 19, B. With "random": five different numbers from 1 to 20, a D and a T, each once, at any places among the first seven entries, and B as the last entry. The random list is input; the model checks only that it has this shape. | [HI], the lists: [House] |
| H-02 | Every seat starts with the points of the option "start": 40 or 0. | [HI], 0: [House] |
| H-03 | A dart hits the target of the round as follows. Number target: a dart with `n` equal to the number, in any ring. D: any dart with `m` 2, the bullseye included. T: any dart with `m` 3. B: any dart with `n` 25, the outer bull and the bullseye. A miss never hits. | [House] |
| H-04 | A hit adds `n * m` to the points of the seat at once (bullseye 50, outer bull 25). A dart that does not hit adds nothing. | [HI] |
| H-05 | A visit has three darts. It is over after the third dart; a further dart is rejected until `next` passes the turn. Every seat throws one visit per round. | [HI] |
| H-06 | When the visit has three darts (or is filled by `next`, H-07), the visit is judged once: if no dart of it hit the target, the points of the seat are halved and rounded down (`floor(points / 2)`), and the seat's count of halvings grows by 1. This also counts when the points are 0. If at least one dart hit, nothing is subtracted. | [HI], rounding down: [House] |
| H-07 | `next` with fewer than three darts in the running visit counts the missing darts as misses and judges the visit at once as in H-06. `next` with no dart does the same with three misses, so the visit has no hit and the points are halved. Then the turn passes. | [House] |
| H-08 | Passing the turn: the next seat throws, after the last seat comes seat 0 and the round counter grows by 1. With one player the same player throws. | [House] |
| H-09 | The game is over when `next` closes the visit of the last seat in round 8 (with one seat: the visit of round 8). The round counter then stays at 8. No dart counts after that. | [House] |
| H-10 | The ranking is by points, more is better; then by the count of halvings, fewer is better. If both are equal the lower seat number is better. | [HI], the rest: [House] |
| H-11 | With at least two seats the first seat of the ranking is the winner, unless the first and the second seat of the ranking have equal points and an equal count of halvings. In that case the game is a draw and there is no winner. With one seat there is no winner; the result is the points. | [House] |
| H-12 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo` and `fix i d`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| H-13 | `undo` takes back the last dart or the last `fix` of the game, also when `next` has closed the visit since. The state is then exactly the state before that dart or `fix`, with every derived value (visit, attempt or round result, winner, round counter, counters) as it was, and the player who threw that dart is on turn again. This reaches back over several visits and players up to the start of the game, but never further than the last 80 darts and `fix` inputs; one more `undo` changes nothing. `next` is no step of its own: the misses it adds to a visit that has at least one dart are taken back by one `undo` together; the misses it throws on an empty visit are darts like any other and `undo` takes them back one by one, the last one first. With nothing to take back, and when the game is over and `next` has closed its last visit, `undo` changes nothing. | [House] |
| H-14 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) is dropped. If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. `fix` never changes whose turn it is. | [House] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| list | `standard`, `random` (the code calls it `zufall`) | `standard` | assets/seite-halveit.js:22-24, :33-34; halveit.html:708 |
| start | 40, 0 | 40 | assets/seite-halveit.js:22-23; halveit.html:713 |
| seats | 1 to 8 | 1 | assets/seite-halveit.js:647 |

There is no mode switch (assets/seite-halveit.js:21, `MIT_MODUS` is false). With two or more seats the game is always against each other. Bots are only seats for this sheet.

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `targets` (`T`) | list of 8 entries (number 1 to 20, D, T or B) | by H-01 | always |
| `points` | integer 0 or more, per seat | 40 or 0 | always |
| `halvings` | integer, per seat | 0 | always |
| `visit` | list of 0 to 3 darts | empty | always |
| `round` | integer 1 to 8 | 1 | always |
| `target` | entry `T[round]` | `T[1]` | always |
| `turn` | seat 0 to seats - 1 | 0 | until the game is over |
| `over` | boolean | false | always |
| `ranking` | list of seats | not defined | from the end of the game |
| `winner` | seat or none; none for a draw and for one seat | none | from the end of the game |
