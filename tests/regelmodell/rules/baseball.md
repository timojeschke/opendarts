# baseball: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [BB] = https://cyberdarts.com/basics/dartsgames_baseball.html (innings 1 to 9, the number of the inning is the target, every single counts 1 run, every double 2, every treble 3; extra innings on a tie). [House] = own rule of this project. [App] = taken over from what the app does after the game is decided; it is not an independent rule and is to be decided row by row.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

Terms. Seats are numbered from 0 in the order of the players; seat 0 throws first in every inning. An inning is one visit of every seat that is still in the game. `innings` is the option "innings". A seat that is out has lost a tie in an extra inning and does not throw any more.

| Rule | Text | Source |
|---|---|---|
| I-01 | In inning `i` from 1 to `innings` the target is the number `i`. After inning `innings` come extra innings, if the game is not decided (I-09). The target of every extra inning is the bull (25) with the option "extra" on "bull" and the number 10 with "extra" on "ten". | [BB], extra target: [House] |
| I-02 | Every seat starts with 0 runs. | [BB] |
| I-03 | A dart on the target number scores runs by its ring: single 1, double 2, treble 3. On the bull target the outer bull scores 1 and the bullseye 2. A dart on any other number and a miss score 0. | [BB] |
| I-04 | With the option "bull" on, a dart on the bull (outer or bullseye) scores 1 run when the target is not the bull. This holds in every inning whose target is a number, extra innings on 10 included. | [House] |
| I-05 | A visit has three darts. It is over after the third dart; a further dart is rejected until `next` passes the turn. Every seat that is in the game throws one visit per inning. | [BB] |
| I-06 | `next` with fewer than three darts in the running visit counts the missing darts as misses (0 runs). `next` with no dart counts three misses. Then the turn passes. The missing darts count as thrown darts of the seat (`dartsThrown`, every dart of the seat, also the ones the fill adds). | [House] |
| I-07 | Passing the turn: the next seat that is in the game throws. After the last seat the inning is over and the first seat that is in the game throws, see I-08. With one player the same player throws after each visit and each visit closes an inning. | [House] |
| I-08 | When an inning is over (`next` closes the visit of the last seat that is in the game) and the inning number is less than `innings`, the inning number grows by 1 and the new target applies. | [BB] |
| I-09 | When the inning that is over is `innings` or an extra inning, the leaders are the seats in the game with the highest total of runs. If there is one leader, or only one seat plays at all, the game is over and that seat wins. Otherwise the seats that are not leaders are out (they keep their runs), the inning number grows by 1 and an extra inning with only the leaders starts. This repeats until one leader remains. | [BB], elimination: [House] |
| I-10 | The winner is the seat with the highest total among the seats that are in the game when the game ends. There is no draw. With one seat there is no winner; the result is the runs. | [BB] |
| I-11 | The ranking is not defined. Only the winner is. | [House] |
| I-12 | The inputs are `dart` (one dart `{ n, m }` as described above), `next`, `undo` and `fix i d`. Any other input is rejected and changes nothing. A `dart` while the running visit is over is rejected too. | [House] |
| I-13 | `undo` takes back the last dart or the last `fix` of the running visit. The state is then exactly the state before that dart or `fix`, with every derived value (visit, attempt or round result, winner, counters) as it was. The running visit is the visit of the player on turn since the last `next`. With no dart in the running visit `undo` changes nothing. A visit that `next` has closed cannot be taken back. Once the game is over, `undo` changes nothing. | [House] [App] |
| I-14 | `fix i d` replaces dart number `i` (counted from 1) of the running visit by the dart `d`. The state is then as if `d` had been thrown at that place and all later darts of the visit had been thrown after it, each judged again in the same order by the rules of this sheet. A later dart that cannot exist any more (the visit is now over earlier) is dropped. If a dart that ended something (bust, attempt, round or game) no longer does, play goes on in that visit. `fix` with `i` outside 1 to the number of darts of the running visit changes nothing. `fix` never changes whose turn it is. Once the game is over, `fix` changes nothing. | [House] [App] |

## Options

| Option | Allowed values | Default | Code |
|---|---|---|---|
| innings | 9, 3 | 9 | assets/seite-baseball.js:236 |
| bull (one run for a bull) | 0, 1 | 0 | assets/seite-baseball.js:237 |
| extra (target of extra innings) | `bull`, `ten` (the code calls it `10`) | `bull` | assets/seite-baseball.js:238 |
| seats | 1 to 8 | 1 | assets/seite-baseball.js:517 |

There is no mode switch: all seats play against each other. Bots are only seats for this sheet.

## State

| Quantity | Type | Start | Defined |
|---|---|---|---|
| `runs` | integer, per seat: the total | 0 | always |
| `inning` | integer 1 or more | 1 | always |
| `target` | number 1 to `innings`, 25 or 10 | 1 | always |
| `visit` | list of 0 to 3 darts | empty | always |
| `out` | boolean, per seat | false | always |
| `turn` | seat 0 to seats - 1 | 0 | until the game is over |
| `over` | boolean | false | always |
| `winner` | seat or none; none for one seat | none | from the end of the game |
