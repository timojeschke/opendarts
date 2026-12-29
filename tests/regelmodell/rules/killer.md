# killer: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [KD] = https://dartcounter.net/games/killer and [KT] = https://darting.com/Darts-Rules/Killer (every player owns a number, becomes a killer by hitting it, then takes lives from the others; the last player alive wins). [House] = own rule of this project. [App] = taken over from what the app does after the game is decided; it is not an independent rule and is to be decided row by row.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players; seat 0 throws first. Every seat owns one number. The numbers of different seats are different. A seat is alive while its lives are more than 0 and out when they are 0. `lives` is the option "lives". The assignment of numbers is input: the model is told which number every seat owns and checks only that the numbers are different whole numbers from 1 to 20.

| Rule | Text | Source |
|---|---|---|
| K-01 | The game has 2 to 8 seats. Every seat starts with `lives` lives, 0 hits on its own number and is not a killer. | [KD], [KT] |
| K-02 | A dart on the bull (25) and a miss have no effect. They are thrown darts and nothing else. | [House] |
| K-03 | A seat that is not a killer and hits its own number counts the hit. With the option "mode" on "collect": the hits of the seat grow by `m` (single 1, double 2, treble 3) but never above `lives`; when its hits reach `lives` the seat is a killer. With "mode" on "double": only a double (`m` 2) makes the seat a killer at once; a single or a treble does nothing. A dart of a seat that is not a killer on any other number has no effect. | [KD], [KT], "collect": [House] |
| K-04 | The dart that makes a seat a killer has no other effect. A killer hits only with the next dart. | [House] |
| K-05 | A killer that hits the number of another seat that is alive takes lives from that seat: with "mode" on "collect" `m` lives (1, 2 or 3 by the ring); with "double" 1 life for a double and nothing for a single or a treble. Lives never go below 0. A dart on the number of a seat that is out has no effect. | [KD], [KT], rings: [House] |
| K-06 | A killer that hits its own number loses lives itself if the option "own number" is on: with "collect" `m` lives (1, 2 or 3 by the ring); with "double" 1 life for a double and nothing for a single or a treble. With "own number" off the dart has no effect. Lives never go below 0. | [House] |
| K-07 | A seat whose lives reach 0 is out at that dart. It keeps its number, but the number has no effect any more. A seat that is out does not throw again. | [KD], [KT] |
| K-08 | A visit has at most three darts. It is over after the third dart, after a dart that puts the thrower out, and when the game is over. A further dart is rejected until `next` passes the turn. | [House] |
| K-09 | `next` with fewer than three darts in the running visit counts the missing darts as misses (no effect). `next` with no dart counts three misses. `next` is also allowed with an empty visit when the thrower has just been put out. Then the turn passes. The missing darts count as thrown darts of the seat (`dartsThrown`, every dart of the seat, also the ones the fill adds). Not for a thrower who is out: his visit ends by itself and is not filled. | [House] |
| K-10 | Passing the turn: the next seat after the thrower that is alive throws, after the last seat comes seat 0. | [House] |
| K-11 | The game is over at the dart after which exactly one seat is alive. That seat is the winner, also in the middle of a visit. No dart counts after that. There is no draw and no ranking. | [KD], [KT] |
| K-12 | A dart changes the lives of at most one seat: another seat (K-05) or the thrower (K-06). The thrower may be put out by its own number; then the last other seat that is alive wins. | [House] |
| K-13 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo`, `fix i d`, `fixopen i d` and `ok`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| K-14 | `undo` takes back the last dart or the last `fix` of the running visit. The state is then exactly the state before that dart or `fix`, with every derived value (visit, attempt or round result, winner, counters) as it was. The running visit is the visit of the player on turn since the last `next`. With no dart in the running visit `undo` changes nothing. A visit that `next` has closed cannot be taken back. Once the game is over, `undo` changes nothing. If the state it brings back holds a `fix` that ended the visit, that `fix` is decided as `ok` decides it. The same holds while the thrower of the running visit has put himself out: the visit is held until `next`, and `undo` changes nothing. | [House] [App] |
| K-15 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) does not count: it changes nothing and is held in the visit until `ok` (until `next` where the thrower is out). If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. `fix` never changes whose turn it is. Once the game is over, `fix` changes nothing. The same holds while the thrower of the running visit has put himself out: the visit is held until `next`, and `fix` changes nothing. `fixopen i d` is a `fix` that is not confirmed yet: the game is not decided while it is open (no winner), the visit shows the held darts too, and a further `fixopen` may replace any dart of the visit, a held one as well; all darts are then judged again from the first. `ok` confirms: the game is decided. A decided game drops the held darts from the visit; while the thrower is only out they stay in the visit until `next`. `fix i d` is `fixopen i d` followed by `ok`. While a fix is open only `fixopen`, `ok` and `undo` are accepted; `undo` then takes back the last `fixopen` and the correction stays open until `ok`. | [House] [App] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| lives | whole number 1 to 10 | 3 | assets/seite-killer.js:234-236 |
| mode | `collect`, `double` (the code calls them `sammeln`, `doppel`) | `collect` | assets/seite-killer.js:234-236 |
| own number | 0, 1 | 1 | assets/seite-killer.js:234-236 |
| numbers | `random`, `choose`, `throw` (the code calls them `zufall`, `waehlen`, `werfen`); only how the numbers are given out, input for this sheet | `random` | assets/seite-killer.js:234-236, :388-427 |
| seats | 2 to 8 | 2 | assets/seite-killer.js:586 |

Bots are only seats for this sheet.

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `number` | integer 1 to 20, per seat | input | always |
| `lives` | integer 0 to the option, per seat | the option | always |
| `hits` | integer 0 to `lives` option, per seat; counts only in mode "collect" | 0 | until the seat is a killer |
| `killer` | boolean, per seat | false | always |
| `out` | boolean, per seat | false | always |
| `visit` | list of 0 to 3 darts | empty | always |
| `turn` | seat | 0 | until the game is over |
| `over` | boolean | false | always |
| `winner` | seat | none | from the end of the game |
