# atc: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [AC] = https://dartcounter.net/games/around-the-clock (the numbers 1 to 20 and the bull, in order, one after the other). [House] = own rule of this project. [App] = taken over from what the app does after the game is decided; it is not an independent rule and is to be decided row by row.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players; seat 0 throws first. Every seat has its own position in the target list. A visit has three darts.

| Rule | Text | Source |
|---|---|---|
| A-01 | The target list is the numbers 1 to 20 in the order of the option "order", followed by the bull (25) if the option "bull" is on. "up": 1 to 20. "down": 20 to 1. "random": the numbers 1 to 20 in a random order, the bull last. The random order is input; the model checks only that it is a permutation of 1 to 20. | [AC], the orders: [House] |
| A-02 | Every seat starts at position 0, the first entry of the list, with 0 darts. The current target of a seat is the entry at its position. | [AC] |
| A-03 | Every dart of a seat adds 1 to its darts. A dart counts for the target if its `n` is the target number and the option "field" allows its ring. "all": any ring (on the bull the outer bull and the bullseye). "double": `m` 2 (on the bull the bullseye). "treble": `m` 3 (on the bull the bullseye, because the bull has no treble). A dart on another number, a miss, and a dart of a ring that is not allowed do not count and leave the position. | [House] |
| A-04 | A counting dart moves the position by 1. With the option "jump" on, "field" on "all", and a target that is not the bull, a double moves the position by 2 and a treble by 3. A move never goes beyond the end of the list. If the list ends with the bull and the target is not the bull, the move stops before the bull, so the bull is never skipped. | [House] |
| A-05 | A seat is finished at the dart that moves its position to the end of the list. The game is over at that dart, in the middle of a visit if needed. The seat that finished is the winner. The other seats do not play on; their positions stay. No dart counts after that. | [House] |
| A-06 | A visit has at most three darts. It is over after the third dart; a further dart is rejected until `next` passes the turn. | [House] |
| A-07 | `next` with fewer than three darts in the running visit counts the missing darts as misses (each adds 1 to the darts of the seat). `next` with no dart counts three misses. Then the turn passes. | [House] |
| A-08 | Passing the turn: the next seat throws, after the last seat comes seat 0. With one player the same player throws. Nobody is out. | [House] |
| A-09 | There is no draw. With one player the player finishes alone; the result is the number of darts. With two or more seats the winner is the seat of A-05; the ranking of the other seats is not defined. | [House] |
| A-10 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo`, `fix i d`, `fixopen i d` and `ok`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| A-11 | `undo` takes back the last dart or the last `fix` of the running visit. The state is then exactly the state before that dart or `fix`, with every derived value (visit, attempt or round result, winner, counters) as it was. The running visit is the visit of the player on turn since the last `next`. With no dart in the running visit `undo` changes nothing. A visit that `next` has closed cannot be taken back. Once the game is over, `undo` changes nothing. If the state it brings back holds a `fix` that finished the game, that `fix` is decided as `ok` decides it: the darts that did not count leave the visit. | [House] [App] |
| A-12 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) does not count: it changes nothing and is held in the visit until `ok`. If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. `fix` never changes whose turn it is. Once the game is over, `fix` changes nothing. `fixopen i d` is a `fix` that is not confirmed yet: the game is not decided while it is open (no winner), the visit shows the held darts too, and a further `fixopen` may replace any dart of the visit, a held one as well; all darts are then judged again from the first. `ok` confirms: the held darts leave the visit and the game is decided. `fix i d` is `fixopen i d` followed by `ok`. While a fix is open only `fixopen`, `ok` and `undo` are accepted; `undo` then takes back the last `fixopen` and the correction stays open until `ok`. | [House] [App] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| order | `up`, `down`, `random` (the code calls them `auf`, `ab`, `zufall`) | `up` | assets/seite-atc.js:236-239, :556-558 |
| bull | 0, 1 | 1 | assets/seite-atc.js:236-239 |
| field | `all`, `double`, `treble` (the code calls them `alle`, `doppel`, `triple`) | `all` | assets/seite-atc.js:236-239, :560 |
| jump | 0, 1; only has an effect with field "all" | 1 | assets/seite-atc.js:236-239, :562-564 |
| seats | 1 to 8 | 1 | assets/seite-atc.js:511 |

There is no mode switch: all seats play against each other.

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `targets` | list of target numbers | by A-01 | always |
| `position` | integer 0 to the length of `targets`, per seat | 0 | always |
| `target` | entry of `targets` at the position of the seat on turn | first entry | until the game is over |
| `darts` | integer, per seat | 0 | always |
| `visit` | list of 0 to 3 darts | empty | always |
| `turn` | seat 0 to seats - 1 | 0 | until the game is over |
| `over` | boolean | false | always |
| `winner` | seat or none | none | from the end of the game |
