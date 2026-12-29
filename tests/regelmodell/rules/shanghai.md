# shanghai: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [SH] = https://dartcounter.net/games/shanghai (one number per round, only that number scores, a single, a double and a treble of it in one visit is a Shanghai). [House] = own rule of this project. [App] = taken over from what the app does after the game is decided; it is not an independent rule and is to be decided row by row.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players; seat 0 throws first in every round. A round is one visit of every seat. Round `r` has the target number `r`, counted from 1. `rounds` is the option "rounds".

| Rule | Text | Source |
|---|---|---|
| G-01 | The game has `rounds` rounds. In round `r` the target is the number `r`. | [SH] |
| G-02 | Every seat starts with 0 points. | [SH] |
| G-03 | A dart scores only if its `n` is the target number `r`: it adds `n * m` points (a single `r`, a double `2r`, a treble `3r`). A dart on any other number, the bull and a miss score 0. | [SH] |
| G-04 | A visit has three darts. It is over after the third dart; a further dart is rejected until `next` passes the turn. Every seat throws one visit per round. | [SH] |
| G-05 | With the option "Shanghai wins" on, a seat that has a single, a double and a treble of the target number `r` among the darts of one visit has a Shanghai. The order of the three darts does not matter. A Shanghai needs three darts of the same visit; hits of an earlier visit do not count. | [SH], instant win: [House] |
| G-06 | With "Shanghai wins" on, the seat with a Shanghai is the winner at the dart that completes it, in the middle of a visit and even if another seat has more points. The game is over at that dart. A single seat that makes a Shanghai also ends the game; its result is its points. With "Shanghai wins" off a Shanghai has no special effect. | [House] |
| G-07 | `next` with fewer than three darts in the running visit counts the missing darts as misses (0 points). `next` with no dart counts three misses. Then the turn passes. The missing darts count as thrown darts of the seat (`dartsThrown`, every dart of the seat, also the ones the fill adds). | [House] |
| G-08 | Passing the turn: the next seat throws, after the last seat comes seat 0 and the round counter grows by 1. With one player the same player throws and the round counter grows by 1 after each visit. | [House] |
| G-09 | Without a Shanghai the game is over when `next` closes the visit of the last seat in round `rounds`. The round counter then stays at `rounds`. No dart counts after that. | [House] |
| G-10 | At the end of G-09 the seat with the most points wins. With two or more seats, if more than one seat has the highest total, the game is a draw and there is no winner. This also holds when every total is 0. With one seat there is no winner; the result is the points. | [SH], draw: [House] |
| G-11 | The ranking is not defined. Only the winner or the draw is. | [House] |
| G-12 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo` and `fix i d`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| G-13 | `undo` takes back the last dart or the last `fix` of the running visit. The state is then exactly the state before that dart or `fix`, with every derived value (visit, attempt or round result, winner, counters) as it was. The running visit is the visit of the player on turn since the last `next`. With no dart in the running visit `undo` changes nothing. A visit that `next` has closed cannot be taken back. Once the game is over, `undo` changes nothing. If the state it brings back holds a `fix` that finished the game, that `fix` is decided as `ok` decides it: the darts that did not count leave the visit. | [House] [App] |
| G-14 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) does not count: it changes nothing and is held in the visit until `ok`. If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. `fix` never changes whose turn it is. Once the game is over, `fix` changes nothing. `fixopen i d` is a `fix` that is not confirmed yet: the game is not decided while it is open (no winner), the visit shows the held darts too, and a further `fixopen` may replace any dart of the visit, a held one as well; all darts are then judged again from the first. `ok` confirms: the held darts leave the visit and the game is decided. `fix i d` is `fixopen i d` followed by `ok`. While a fix is open only `fixopen`, `ok` and `undo` are accepted; `undo` then takes back the last `fixopen` and the correction stays open until `ok`. | [House] [App] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| rounds | 7, 20 (the rounds 1 to 7 or 1 to 20) | 7 | assets/seite-shanghai.js:236 |
| Shanghai wins | 0, 1 | 1 | assets/seite-shanghai.js:237 |
| seats | 1 to 8 | 1 | assets/seite-shanghai.js:516 |

There is no mode switch: all seats play against each other. Bots are only seats for this sheet.

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `points` | integer, per seat | 0 | always |
| `round` (`r`) | integer 1 to `rounds` | 1 | always |
| `target` | the number `r` | 1 | always |
| `visit` | list of 0 to 3 darts | empty | always |
| `shanghai` | boolean, per seat: a Shanghai has been made | false | always |
| `turn` | seat 0 to seats - 1 | 0 | until the game is over |
| `over` | boolean | false | always |
| `winner` | seat or none; none for a draw and for one seat without Shanghai | none | from the end of the game |
