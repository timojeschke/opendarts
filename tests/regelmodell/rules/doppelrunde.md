# doppelrunde: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [DT] = https://dartcounter.net/games/doubles-training (a related practice game that keeps throwing at one double until it is hit; it has no dart limit per double). Every other rule is [House] = own rule of this project.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players; seat 0 throws first. A lane is the progress through the list of doubles: `position` (the number of doubles that are done), `hits`, `darts`, and `dartsOnTarget`. In "against" every seat has its own lane. In "together" all seats share one lane. The list of doubles is the target list. A lane is finished when its position is the length of the target list.

| Rule | Text | Source |
|---|---|---|
| D-01 | The players throw at the doubles of the target list, one after the other. | [DT], related only |
| D-02 | The option "order" decides the target list. "row": D1, D2, up to D20, then the bullseye if the option "bull" is on (21 entries, otherwise 20). "popular": 20, 16, 8, 18, 12, 10, 25, 4, 14, 6, 2, 9, 19, 17, 15, 13, 11, 7, 5, 3, 1, with the entry 25 left out when "bull" is off. "random": every entry of the "row" list once in a random order; the order is input, the model checks only that it is a permutation of the "row" list. | [House] |
| D-03 | The target number 25 is the bullseye. A dart is a hit if it is a double of the current target number (`n` is the number and `m` is 2). On the bull target only the bullseye hits; the outer bull is not a hit. A single or a treble of the number, any other dart and a miss are not hits. | [House] |
| D-04 | Every lane starts with `position` 0, `hits` 0, `darts` 0, `dartsOnTarget` 0. The current target of a lane is the entry of the target list at its position. | [House] |
| D-05 | Every dart of a seat that is not finished adds 1 to `darts` and 1 to `dartsOnTarget` of the lane. A hit also adds 1 to `hits`. | [House] |
| D-06 | After a dart, if it hit, or if the option "darts per double" is more than 0 and `dartsOnTarget` has reached it, the lane moves on: `position` grows by 1 and `dartsOnTarget` is 0 again. This is checked after every dart, so the rest of a visit goes on at the next double. | [House] |
| D-07 | The option "darts per double" is 0 (throw until the double is hit) or 3 to 30 in steps of 3, default 9. | [House] |
| D-08 | When `position` has reached the length of the target list the lane is finished. A finished seat throws no more darts. | [House] |
| D-09 | A visit has at most three darts. It is over when it holds three darts and when the lane of the thrower is finished. A dart is rejected while the visit is over. | [House] |
| D-10 | `next` with fewer than three darts in the running visit counts the missing darts as misses, one after the other, each judged by D-05 and D-06. The misses stop as soon as the lane is finished. `next` with no dart throws three misses in this way. Then the turn passes (D-11). `next` with a visit that is over passes the turn. | [House] |
| D-11 | Against: after a visit the turn goes to the first seat after the thrower, with seat 0 after the last seat, whose lane is not finished. If that is the thrower again, the thrower throws on. Together: after a visit the turn goes to the next seat, with seat 0 after the last seat; with one player the same player throws. | [House] |
| D-12 | The round counter starts at 1. With two or more seats it grows by 1 every time the move of D-11 goes to the same seat or to a lower seat number than the thrower. | [House] |
| D-13 | The game is over at the dart after which the lane is finished (together) or every lane is finished (against). No dart counts after that. | [House] |
| D-14 | Against: the ranking is by `hits`, more is better; then by `position`, further is better; then by `darts`, fewer is better. If all are equal the lower seat number is better. | [House] |
| D-15 | Against: with at least two seats the first seat of the ranking is the winner. Equal values are not announced as a tie; the seat order decides (D-14). Together, and with one player, there is no winner and no ranking; the result is `hits` and `darts` of the lane. | [House] |
| D-16 | The option "mode" is "together" (default) or "against". With one player only "together" can be chosen; the start rejects "against" with one player. "against" needs at least 2 seats. At most 8 seats play. | [House] |
| D-17 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo` and `fix i d`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| D-18 | `undo` takes back the last dart or the last `fix` of the game, also when `next` has closed the visit since. The state is then exactly the state before that dart or `fix`, with every derived value (visit, attempt or round result, winner, round counter, counters) as it was, and the player who threw that dart is on turn again. This reaches back over several visits and players up to the start of the game, but never further than the last 60 darts and `fix` inputs; one more `undo` changes nothing. `next` is no step of its own: the misses it adds to a visit that has at least one dart are taken back by one `undo` together; the misses it throws on an empty visit are darts like any other and `undo` takes them back one by one, the last one first. With nothing to take back, and when the game is over and `next` has closed its last visit, `undo` changes nothing. One exception: a `next` that fills the last visit, which has at least one dart, with misses and so ends the game is not final yet. `undo` takes those misses back as above and the game is open again; only a further `next` or a dart makes the end final. The same holds when the last dart ended the game with a full visit: `undo` works until a `next` or a dart answers the end. | [House] |
| D-19 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) is dropped. If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. `fix` never changes whose turn it is. | [House] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| order | `row`, `popular`, `random` (the code calls them `reihe`, `beliebt`, `zufall`) | `row` | assets/seite-doppelrunde.js:30, :65-66; doppelrunde.html:709 |
| darts per double | 0 (until hit), 3 to 30 in steps of 3 | 9 | assets/seite-doppelrunde.js:30; doppelrunde.html:713-714 |
| bull | 0, 1 | 1 | assets/seite-doppelrunde.js:30; doppelrunde.html:718 |
| mode | together, against | together | assets/seite-doppelrunde.js:30; doppelrunde.html:699 |
| seats | 1 to 8; "against" needs 2 or more | 1 | doppelrunde.html setup check (like bobs27) |

Bots are only seats for this sheet; they are added only in the mode "against".

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `targets` | list of target numbers | by D-02 | always |
| `position` | integer 0 to the length of `targets`; per seat in "against", one value in "together" | 0 | always |
| `target` | number of the current target of the lane of the thrower | first entry | until the lane is finished |
| `dartsOnTarget` | integer 0 up to the limit; per lane | 0 | always |
| `hits` | integer; per lane | 0 | always |
| `darts` | integer; per lane | 0 | always |
| `visit` | list of 0 to 3 darts | empty | always |
| `turn` | seat 0 to seats - 1 | 0 | until the game is over |
| `round` | integer | 1 | always |
| `over` | boolean | false | always |
| `ranking` | list of seats, "against" only | not defined | from the end of the game |
| `winner` | seat or none, "against" with 2 or more seats only | none | from the end of the game |
