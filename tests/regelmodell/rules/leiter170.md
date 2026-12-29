# leiter170: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: no external source found; every rule is [House] = own rule of this project.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players; seat 0 throws first. A rung is a checkout target `Z`. An attempt is one try to check the current rung. A visit is the darts one player throws in a row, at most three. For an attempt, `R` is the remaining score and `D` the darts used. A bogey is a number from 2 to 170 that cannot be finished with three darts: `MIN(r)` (rule L-12) is more than 3. The bogeys are 159, 162, 163, 165, 166, 168 and 169.

| Rule | Text | Source |
|---|---|---|
| L-01 | The players climb a ladder of checkouts. A check on a rung moves the player up. A check on the top rung finishes the ladder. | [House] |
| L-02 | The rungs are the whole numbers from `from` to `to` (2 to 170, `from` at most `to`). With the option "only checkable" on, bogeys are skipped on every move, also at the edges: the first rung is the smallest number from `from` on that is not a bogey, the last rung is the largest number up to `to` that is not a bogey, and the ladder never leaves them. A game needs at least one rung that is not skipped; otherwise it does not start. Without the option the first rung is `from` and the last rung is `to`. | [House] |
| L-03 | The first rung of a player is the first rung of L-02. | [House] |
| L-04 | An attempt starts with `R` = the rung, `D` = 0, an empty visit. A dart is worth `n * m`; a miss is worth 0; a dart that bounces out counts as thrown and is a miss. | [House] |
| L-05 | Check: a dart brings `R` to exactly 0 and the dart is a double (`m` 2). The bullseye is a double. A single or a treble never checks. | [House] |
| L-06 | Bust: a dart that is not a check leaves `R` below 2: below 0, exactly 0 without a double, or exactly 1. After a bust `R` is the value at the start of the visit, the visit is over, and `D` is the value at the start of the visit plus 3. | [House] |
| L-07 | A visit has at most three darts. It is over when it holds three darts, after a bust, and after the end of the attempt. A dart is rejected while the visit is over. Every thrown dart adds 1 to `D`. | [House] |
| L-08 | The attempt has a limit `L` of darts: the option "darts", 3 to 30 in steps of 3, default 9. | [House] |
| L-09 | After every dart, a check ends the attempt as a success. If there is no check, the attempt ends as a failure when `D` is at least `L`, or when `R` can no longer be checked in the darts that are left: `R` is below 2 or above 170, or `MIN(R)` is more than `L - D`. A check wins even if it is the last dart. | [House] |
| L-10 | When the attempt has ended its result (check or failure) stands and the visit is over. Nothing else changes until `next`. | [House] |
| L-11 | `next` with no dart in the running visit throws three misses, one after the other, each judged like a dart (L-09 can end the attempt before the third). `next` with one or two darts counts the missing darts as misses at once: `D` grows by 3 minus the number of darts in the visit, `R` stays, then L-09 is applied. If the attempt goes on, or the visit was full or ended by a bust, the turn passes (L-17 together, L-20 against). `next` after the end of an attempt starts the next attempt (L-17 together, L-21 against). | [House] |
| L-12 | `MIN(r)` is the fewest darts that bring the remaining score `r` (2 to 170) to 0 with a double on the last dart. `MIN(r)` is 1 if `r` is even and at most 40, or `r` is 50. Otherwise it is the smallest `1 + MIN(r - w)` over all dart values `w` with `r - w` at least 2, where `w` is `n * m` of any dart (1 to 20 with ring 1 to 3, 25 and 50). `MIN` is 4 for the seven bogeys, 3 for 99, 102, 103, 105, 106, 108, 109, every number from 111 to 158, and 160, 161, 164, 167, 170; 1 for the even numbers 2 to 40 and for 50; 2 for every other number from 2 to 170. | [House] |
| L-13 | After a success on rung `z` the next rung is found like this. Start with `n` = the smaller of the last rung (L-02) and `z + plus`. With "only checkable" on, while `n` is a bogey and below the last rung, add 1. The option "plus" is 1, 5 or 10, default 1. | [House] |
| L-14 | After a failure on rung `z` the next rung depends on the option "fail" (default "stay"). "stay": `z`. "minus": start with `n` = the larger of the first rung (L-02) and `z - 1`; with "only checkable" on, while `n` is a bogey and above the first rung, subtract 1. "start": the first rung of L-03. | [House] |
| L-15 | A success on a rung that is at least the last rung (L-02) finishes the ladder of that player (L-16, L-21). The `highest` rung of a player is the largest rung that player has checked, 0 before the first check. | [House] |
| L-16 | The option "mode" is "together" (default) or "against". With one player only "together" can be chosen; the start rejects "against" with one player. "against" needs at least 2 seats. At most 8 seats play. | [House] |
| L-17 | Together: all players share one rung and one attempt. After every visit that does not end the attempt the turn passes to the next seat (after the last seat comes seat 0; with one player the same player throws). When an attempt ends, `D` is added to the total darts of the game and, unless the ladder is finished, the new attempt is on the rung of L-13 or L-14, with `R` = the rung, `D` = 0 and an empty visit. The next seat throws, also when the attempt ended in the middle of a visit. | [House] |
| L-18 | Together: when the check of L-15 happens, the game is over at once. There is no winner and no ranking. The result is the total darts of the game, the `D` of the last attempt included. | [House] |
| L-19 | Against: every seat has its own rung and its own running attempt (`R`, `D`, start of visit). A seat is done when it has checked a rung that is at least the last rung (L-02). A done seat does not throw again. | [House] |
| L-20 | Against: the turn passes after every visit, also one that does not end the attempt. Start at the seat after the thrower and go on seat by seat, with seat 0 after the last seat, to the first seat that is not done. If the walk comes to the thrower again, the thrower throws on. The walk has "passed the start" if seat 0 was reached during it, the end point included. Every time the walk has passed the start, the round counter grows by 1. | [House] |
| L-21 | Against: when an attempt ends, `D` is added to the total darts of that seat and the seat gets a new attempt on the rung of L-13 or L-14 (done seats keep their rung). The new attempt of a seat is created at once; the seat throws it when its turn comes. | [House] |
| L-22 | Against: the game is over when all seats are done, or when the walk of L-20 has passed the start and at least one seat is done. So after a seat is done, the seats that come later in the order still throw until the order has passed seat 0. This is checked after every visit and after every attempt end. | [House] |
| L-23 | Against: the ranking puts first the seats that are done; among done seats fewer total darts is better. Then, in this order, a higher `highest` rung, a higher current rung, fewer total darts. If all of these are equal, the lower seat number is better. | [House] |
| L-24 | Against: with at least two seats the first seat of the ranking is the winner. A tie is not announced: seat order decides (L-23). | [House] |
| L-25 | After the game is over no dart counts and every input is ignored. | [House] |
| L-26 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo` and `fix i d`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| L-27 | `undo` takes back the last dart, the last `fix` or the filling of the last `next` (the missing darts of a visit). The state is then exactly the state before that input, with every derived value (visit, attempt or round result, winner, counters, player on turn) as it was. This goes back over a visit that `next` has closed: that visit is open again. The end of an attempt empties the list: the `next` that follows it starts the new attempt and nothing before it can be taken back. While the question after a dart or a `fix` is open (the attempt has ended or the visit is a bust) `undo` changes nothing; a `fix` is the way to correct it. The filling of a `next` that ended the attempt can still be taken back until the following `fix` or `next`. With nothing to take back `undo` changes nothing. | [House] While a correction is open, `undo` takes back exactly that last `fix`, whatever question the corrected visit asks; the correction stays open until its OK (`korrOk`, which changes no rule state), and a dart is not accepted before that OK. |
| L-28 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) is dropped. If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. The visit in which an attempt ended stays the running visit until the following `next`, so it can still be fixed. `fix` never changes whose turn it is. | [House] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| `from` | whole number 2 to 170, at most `to` | 61 | assets/seite-leiter170.js:30; leiter170.html:688-716 |
| `to` | whole number 2 to 170, at least `from` | 170 | assets/seite-leiter170.js:30 |
| only checkable | 0, 1 | 1 | assets/seite-leiter170.js:30, bogey test :65 |
| darts (`L`) | 3 to 30 in steps of 3 | 9 | assets/seite-leiter170.js:30 |
| plus | 1, 5, 10 | 1 | assets/seite-leiter170.js:30 |
| fail | `stay` (the code calls it `bleib`), `minus`, `start` | `stay` | assets/seite-leiter170.js:30, :66-67 |
| mode | together, against | together | assets/seite-leiter170.js:30 |
| seats | 1 to 8; "against" needs 2 or more | 1 | leiter170.html:713 (check "at most 8", "at least 2 for against"); seite-leiter170.js:737 |

The code also stores a value `runden` (assets/seite-leiter170.js:30) that no rule reads. It is not an option of this sheet.
Bots are only seats for this sheet; they are added only in the mode "against".

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `rung` | together: one integer; against: one integer per seat | L-03 | always |
| `remaining` (`R`) | integer 0 to 170; per seat in "against" | the rung | always |
| `dartsUsed` (`D`) | integer 0 to `L`; per seat in "against" | 0 | always |
| `visit` | list of 0 to 3 darts | empty | always |
| `visitStart` | integer, `R` at the start of the running visit | the rung | always |
| `bust` | boolean, the running visit ended with a bust | false | always |
| `attemptResult` | none, check or failure | none | until `next`; in "against" for the thrower only |
| `turn` | seat 0 to seats - 1 | 0 | until the game is over |
| `highest` | integer, per seat in "against", one value in "together" | 0 | always |
| `totalDarts` | integer, one value in "together", per seat in "against"; sum of `D` of ended attempts | 0 | always |
| `done` | boolean per seat, "against" only | false | "against" only |
| `round` | integer, "against" only | 1 | "against" only |
| `over` | boolean | false | always |
| `ranking` | list of seats, "against" only | not defined | from the end of the game |
| `winner` | seat or none, "against" with 2 or more seats only | none | from the end of the game |
