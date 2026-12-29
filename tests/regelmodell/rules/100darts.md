# 100darts: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [SC] = https://dartcounter.net/games/score-training (the idea of throwing a fixed number of darts and comparing the total; the rest is not taken from it). Every other rule is [House] = own rule of this project.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players; seat 0 throws first. `count` is the option "darts": the number of darts every seat throws in total. A visit has at most three darts.

| Rule | Text | Source |
|---|---|---|
| P-01 | Every seat throws exactly `count` darts. The game is a total of points. | [SC], idea only |
| P-02 | A dart is worth `n * m`. The outer bull is worth 25, the bullseye 50, a miss 0. The value is added to the points of the seat. Every dart adds 1 to the darts of the seat. | [House] |
| P-03 | The option "target" is T20, T19, B or free. A dart is in the target if it is a treble of 20 (T20), a treble of 19 (T19) or any bull (B, outer or bullseye). With "free" no dart is in the target. A dart in the target adds 1 to `inTarget` of the seat. The target does not change the points. | [House] |
| P-04 | The limit of a visit is the smaller of 3 and the darts the seat still has to throw (`count` minus its darts at the start of the visit); it is at least 1. The visit is over when it holds that many darts. A further dart is rejected until `next` passes the turn. So the last visit of a seat may have fewer than 3 darts and the total is exactly `count`. | [House] |
| P-05 | `next` with fewer darts in the running visit than its limit counts the missing darts as misses (0 points, 1 dart each, not in the target). `next` with no dart does the same for the whole limit. Then the turn passes. | [House] |
| P-06 | Passing the turn: the next seat throws, after the last seat comes seat 0. With one player the same player throws. A seat that has thrown `count` darts is skipped. | [House] |
| P-07 | The game is over when `next` closes the last visit of the last seat: every seat has thrown `count` darts. No dart counts after that. | [House] |
| P-08 | The ranking is by points, more is better; then by `inTarget`, more is better. If both are equal the lower seat number is better. | [House] |
| P-09 | Mode "against" with at least two seats: the first seat of the ranking is the winner, unless the first and the second seat of the ranking have equal points and equal `inTarget`; then the game is a draw and there is no winner. Mode "together" and one seat: there is a ranking but no winner. Averages and counts of 90+, 130+ and 170+ visits are statistics only and change no rule. | [House] |
| P-10 | The option "mode" is "together" (default) or "against". "against" needs at least 2 seats. At most 8 seats play. | [House] |
| P-11 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo` and `fix i d`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| P-12 | `undo` takes back the last dart or the last `fix` of the game, also when `next` has closed the visit since. The state is then exactly the state before that dart or `fix`, with every derived value (visit, attempt or round result, winner, round counter, counters) as it was, and the player who threw that dart is on turn again. This reaches back over several visits and players up to the start of the game, but never further than the last 80 darts and `fix` inputs; one more `undo` changes nothing. `next` is no step of its own: the misses it adds to a visit that has at least one dart are taken back by one `undo` together; the misses it throws on an empty visit are darts like any other and `undo` takes them back one by one, the last one first. With nothing to take back, and when the game is over and `next` has closed its last visit, `undo` changes nothing. | [House] |
| P-13 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) is dropped. If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. `fix` never changes whose turn it is. | [House] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| darts (`count`) | 10 to 300 in steps of 10 | 100 | assets/seite-100darts.js:22-23 |
| target | T20, T19, B, free (the code calls it `frei`) | T20 | assets/seite-100darts.js:22-23, :30 |
| mode | together, against | together | assets/seite-100darts.js:22-23 |
| seats | 1 to 8; "against" needs 2 or more | 1 | assets/seite-100darts.js:646 |

Bots are only seats for this sheet.

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `points` | integer, per seat | 0 | always |
| `darts` | integer 0 to `count`, per seat | 0 | always |
| `inTarget` | integer, per seat | 0 | always |
| `visit` | list of 0 to 3 darts | empty | always |
| `turn` | seat 0 to seats - 1 | 0 | until the game is over |
| `over` | boolean | false | always |
| `ranking` | list of seats | not defined | from the end of the game |
| `winner` | seat or none | none | from the end of the game, "against" with 2 or more seats only |
