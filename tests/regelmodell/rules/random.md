# random: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [DC] = https://dartcounter.net/games/random-checkout-game (a related format with random checkout targets and dart limits; no single canonical rule exists). Every other rule is [House] = own rule of this project.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players. A target `Z` is a number to check. An attempt is one try to check a target. A visit is the darts one player throws in a row, at most three. For an attempt, `R` is the remaining score and `D` the darts used. A bogey is a number from 2 to 170 that cannot be finished with three darts: `MIN(r)` (rule R-11) is more than 3. The bogeys are 159, 162, 163, 165, 166, 168 and 169. The drawn numbers are input: the model is told each number and checks only that it is allowed (R-03).

| Rule | Text | Source |
|---|---|---|
| R-01 | The players check numbers that are drawn at random. A round or an attempt has one number. | [DC], related only |
| R-02 | The allowed numbers are the whole numbers from `from` to `to` (2 to 170, `from` at most `to`). With the option "only checkable" on, bogeys are not allowed. A game needs at least one allowed number; otherwise it does not start. | [House] |
| R-03 | The number for each attempt (together) or each round (against) is drawn and given to the model as input before the first dart. It must be an allowed number. If more than one number is allowed, the drawn number is not the number of the attempt or round before. | [House] |
| R-04 | An attempt starts with `R` = the number, `D` = 0, an empty visit. A dart is worth `n * m`; a miss is worth 0; a dart that bounces out counts as thrown and is a miss. | [House] |
| R-05 | Check: a dart brings `R` to exactly 0 and the dart is a double (`m` 2). The bullseye is a double. A single or a treble never checks. | [House] |
| R-06 | Bust: a dart that is not a check leaves `R` below 2: below 0, exactly 0 without a double, or exactly 1. After a bust `R` is the value at the start of the visit, the visit is over, and `D` is the value at the start of the visit plus 3. | [House] |
| R-07 | A visit has at most three darts. It is over when it holds three darts, after a bust, and after the end of the attempt. A dart is rejected while the visit is over. Every thrown dart adds 1 to `D`. | [House] |
| R-08 | The attempt has a limit `L` of darts: the option "darts", 3 to 30 in steps of 3, default 30. | [House] |
| R-09 | After every dart, a check ends the attempt as a success. If there is no check, the attempt ends as a failure when `D` is at least `L`, or when `R` can no longer be checked in the darts that are left: `R` is below 2 or above 170, or `MIN(R)` is more than `L - D`. A check wins even if it is the last dart. | [House] |
| R-10 | When the attempt has ended its result (check or failure) stands and the visit is over. Nothing else changes until `next`. | [House] |
| R-11 | `MIN(r)` is the fewest darts that bring the remaining score `r` (2 to 170) to 0 with a double on the last dart. `MIN(r)` is 1 if `r` is even and at most 40, or `r` is 50. Otherwise it is the smallest `1 + MIN(r - w)` over all dart values `w` with `r - w` at least 2, where `w` is `n * m` of any dart (1 to 20 with ring 1 to 3, 25 and 50). `MIN` is 4 for the seven bogeys, 3 for 99, 102, 103, 105, 106, 108, 109, every number from 111 to 158, and 160, 161, 164, 167, 170; 1 for the even numbers 2 to 40 and for 50; 2 for every other number from 2 to 170. | [House] |
| R-12 | `next` with no dart in the running visit throws three misses, one after the other, each judged like a dart (R-09 can end the attempt before the third). `next` with one or two darts counts the missing darts as misses at once: `D` grows by 3 minus the number of darts in the visit, `R` stays, then R-09 is applied. If the attempt goes on, or the visit was full or ended by a bust, the turn passes (R-14 together, R-17 against). `next` after the end of an attempt starts the next attempt (R-14 together) or the next turn (R-17 against). | [House] |
| R-13 | The option "mode" is "against" (default) or "together". With one player only "together" can be chosen; the start rejects "against" with one player. "against" needs at least 2 seats. At most 8 seats play. | [House] |
| R-14 | Together: all seats share one attempt. After every visit that does not end the attempt the turn passes to the next seat (after the last seat comes seat 0; with one player the same player throws). When an attempt ends (check or failure) the round counter grows by 1, a check adds 1 to `checks` and its `D` to `dartsChecks`, and the next attempt starts with the next drawn number, `R` = number, `D` = 0, an empty visit. The next seat throws, also when the attempt ended in the middle of a visit. | [House] |
| R-15 | Together: the game is over when the option "rounds" is more than 0 and the round counter is more than "rounds" after an attempt ended. With "rounds" 0 the game never ends. There is no winner and no ranking; the result is `checks` and `dartsChecks`. | [House] |
| R-16 | Against: every round has one number for all seats. Every seat has its own attempt on it (`R`, `D`, start of visit). Round 1 starts with seat 0. Every later round starts with the seat after the starter of the round before (after the last seat comes seat 0). | [House] |
| R-17 | Against: the turn goes to the first seat after the thrower, with seat 0 after the last seat, whose attempt has not ended in this round. This happens after every visit and after every attempt end. If no other seat has an open attempt after a visit that did not end the attempt, the same seat throws on in a new visit. | [House] |
| R-18 | Against: a check ends the round at once. The attempts of all other seats that are still open are lost. They end without a check. A failure ends only the attempt of that seat. A seat whose attempt has ended does not throw for the rest of the round. | [House] |
| R-19 | Against: a check adds 1 to `checks` and its `D` to `dartsChecks` of that seat. | [House] |
| R-20 | Against: when no attempt is open the round is over: the round counter grows by 1, the next number is drawn, every seat gets a new attempt (`R` = number, `D` = 0), and the starter moves on as in R-16. The game is over at that point if the option "rounds" is more than 0 and the round counter is now more than "rounds". With "rounds" 0 the game never ends. | [House] |
| R-21 | Against: the ranking is by `checks`, more is better; then by `dartsChecks`, fewer is better. If both are equal the lower seat number is better. | [House] |
| R-22 | Against: with at least two seats the first seat of the ranking is the winner. Equal `checks` and `dartsChecks` are not announced as a tie: the seat order decides (R-21). | [House] |
| R-23 | After the game is over no dart counts and every input is ignored. | [House] |
| R-24 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo` and `fix i d`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| R-25 | `undo` takes back the last dart, the last `fix` or the filling of the last `next` (the missing darts of a visit). The state is then exactly the state before that input, with every derived value (visit, attempt or round result, winner, counters, player on turn) as it was. This goes back over a visit that `next` has closed: that visit is open again. The end of an attempt empties the list: the `next` that follows it starts the new attempt and nothing before it can be taken back. While the question after a dart or a `fix` is open (the attempt has ended or the visit is a bust) `undo` changes nothing; a `fix` is the way to correct it. The filling of a `next` that ended the attempt can still be taken back until the following `fix` or `next`. With nothing to take back `undo` changes nothing. | [House] While a correction is open, `undo` takes back exactly that last `fix`, whatever question the corrected visit asks; the correction stays open until its OK (`korrOk`, which changes no rule state), and a dart is not accepted before that OK. |
| R-26 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) is dropped. If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. The visit in which an attempt ended stays the running visit until the following `next`, so it can still be fixed. `fix` never changes whose turn it is. | [House] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| `from` | whole number 2 to 170, at most `to` | 61 | assets/seite-random.js:30; random.html:703-728 |
| `to` | whole number 2 to 170, at least `from` | 170 | assets/seite-random.js:30 |
| only checkable | 0, 1 | 1 | assets/seite-random.js:30 |
| darts (`L`) | 3 to 30 in steps of 3 | 30 | assets/seite-random.js:30 |
| rounds | 0 (no end) or 5 to 50 in steps of 5 | 10 | assets/seite-random.js:30 |
| mode | against, together | against | assets/seite-random.js:30, :817 |
| seats | 1 to 8; "against" needs 2 or more | 1 | assets/seite-random.js:792 |

Bots are only seats for this sheet; they are added only in the mode "against" (assets/seite-random.js:817).

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `target` (`Z`) | integer 2 to 170; one value per round or attempt | the first drawn number | until the game is over |
| `remaining` (`R`) | integer 0 to 170; per seat in "against" | `Z` | always |
| `dartsUsed` (`D`) | integer 0 to `L`; per seat in "against" | 0 | always |
| `visit` | list of 0 to 3 darts | empty | always |
| `visitStart` | integer, `R` at the start of the running visit | `Z` | always |
| `bust` | boolean, the running visit ended with a bust | false | always |
| `attemptResult` | none, check or failure | none | until `next`; in "against" per seat, set until the round ends |
| `open` | boolean per seat, "against" only: the attempt of the seat has not ended in this round | true | "against" only |
| `turn` | seat 0 to seats - 1 | 0 | until the game is over |
| `starter` | seat, "against" only | 0 | "against" only |
| `round` | integer, counts attempts in "together" and rounds in "against" | 1 | until the game is over |
| `checks` | integer, one value in "together", per seat in "against" | 0 | always |
| `dartsChecks` | integer, same as `checks`; sum of `D` of the checks | 0 | always |
| `over` | boolean | false | always |
| `ranking` | list of seats, "against" only | not defined | from the end of the game |
| `winner` | seat or none, "against" with 2 or more seats only | none | from the end of the game |
