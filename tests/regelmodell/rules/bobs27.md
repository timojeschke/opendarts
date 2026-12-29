# bobs27: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [B27] = https://dartcounter.net/games/bobs-27 and https://dartcounter.net/games/doubles-training (target order D1 to D20 and the bull, start 27, three darts per target, each hit adds the value of the double, three misses subtract it). [House] = own rule of this project.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players; seat 0 throws first. Every seat plays its own lane: its own score and its own position in the list of targets. A target is a double with a number `t` and a value `w`. A lane is closed when its seat is out or finished.

| Rule | Text | Source |
|---|---|---|
| B-01 | The targets are, in this order, the doubles D1, D2, up to D20, and then, with the option "bull" on, the bullseye. The bull target has the number 25. | [B27], bull on by default: [House] |
| B-02 | The value `w` of a target is `2 * t` for the numbers 1 to 20 (D6 has 12) and 50 for the bull. | [B27] |
| B-03 | Every seat starts with the score 27 and the first target D1. | [B27] |
| B-04 | A visit is always three darts at the current target of the seat that throws. A dart is a hit if it is a double of the target number (`n` is `t` and `m` is 2). On the bull target only the bullseye is a hit; the outer bull is not. A single or a treble of the number, any other dart and a miss are not hits. The visit is over after the third dart; a further dart is rejected until `next` passes the turn. | [B27] |
| B-05 | After the third dart of the visit the visit is settled at once. If at least one dart hit, the score grows by the number of hits times `w`. If no dart hit, the score falls by `w`. The seat then moves on to the next target. A hit does not move the seat on before the third dart. | [B27] |
| B-06 | After the settlement the seat is out if its score is below 0. With the option "out at" set to "zero" the seat is out if its score is 0 or below. A seat that is not out and has settled the last target is finished. | [B27], "zero": [House] |
| B-07 | An out or finished lane is closed. A closed seat does not throw again. The score of an out seat stays as it was after the settlement that put it out. | [House] |
| B-08 | `next` with fewer than three darts in the running visit counts the missing darts as misses, then the visit is settled as in B-05. `next` with no dart throws three misses. The settlement of a visit with three darts happens at the third dart; `next` then only passes the turn. | [House] |
| B-09 | After a visit the turn goes to the first seat after the thrower, with seat 0 after the last seat, whose lane is not closed. If that is the thrower again, the thrower throws on. With one player the same player always throws. | [House] |
| B-10 | The round counter starts at 1. With two or more seats it grows by 1 every time the move of B-09 goes to the same seat or to a lower seat number than the thrower. | [House] |
| B-11 | The game is over at the settlement after which every lane is closed. No dart counts after that. | [House] |
| B-12 | The ranking puts seats that are not out before seats that are out. Then a higher score is better, then more settled targets. If all are equal the lower seat number is better. | [House] |
| B-13 | With at least two seats the first seat of the ranking is the winner. Equal values are not announced as a tie; the seat order decides (B-12). With one player there is no winner; the result is the score. | [House] |
| B-14 | The score is at most 1437 with the bull and 1287 without (three hits on every target, from 27). | [B27] |
| B-15 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo` and `fix i d`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| B-16 | `undo` takes back the last dart or the last `fix` of the game, also when `next` has closed the visit since. The state is then exactly the state before that dart or `fix`, with every derived value (visit, attempt or round result, winner, round counter, counters) as it was, and the player who threw that dart is on turn again. This reaches back over several visits and players up to the start of the game, but never further than the last 60 darts and `fix` inputs; one more `undo` changes nothing. `next` is no step of its own: the misses it adds to a visit that has at least one dart are taken back by one `undo` together; the misses it throws on an empty visit are darts like any other and `undo` takes them back one by one, the last one first. With nothing to take back, and when the game is over and `next` has closed its last visit, `undo` changes nothing. One exception: a `next` that fills the last visit, which has at least one dart, with misses and so ends the game is not final yet. `undo` takes those misses back as above and the game is open again; only a further `next` or a dart makes the end final. The same holds when the last dart ended the game with a full visit: `undo` works until a `next` or a dart answers the end. | [House] |
| B-17 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) is dropped. If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. `fix` never changes whose turn it is. | [House] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| bull | 0, 1 | 1 | assets/seite-bobs27.js:30; bobs27.html:699 |
| out at | `below` (score below 0; the code calls it `unter`), `zero` (score 0 or below; the code calls it `null`) | `below` | assets/seite-bobs27.js:30; bobs27.html:703 |
| seats | 1 to 8 | 1 | assets/seite-bobs27.js:48 and :678 |

The mode is fixed to "against each other": the code reads `modus` from a value that no button changes (assets/seite-bobs27.js:30, :153), so the branch for "together" is not reachable and is not part of this sheet. Bots are only seats for this sheet.

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `score` | integer, per seat | 27 | always |
| `position` | integer, per seat: the number of settled targets, 0 to the number of targets | 0 | always |
| `target` | number of the current target of the seat on turn | 1 | until the lane of the seat is closed |
| `visit` | list of 0 to 3 darts | empty | always |
| `out` | boolean, per seat | false | always |
| `finished` | boolean, per seat | false | always |
| `turn` | seat 0 to seats - 1 | 0 | until the game is over |
| `round` | integer | 1 | always |
| `over` | boolean | false | always |
| `ranking` | list of seats | not defined | from the end of the game |
| `winner` | seat or none, with 2 or more seats only | none | from the end of the game |
