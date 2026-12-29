# Cricket: rules

This sheet decides. If the app or the rule model differs from it, the sheet is right until the sheet itself is changed.
Sources: [WP] = https://en.wikipedia.org/wiki/Cricket_(darts). [House] = own rule of this project. [App] = taken over from what the app does after the game is decided; it is not an independent rule and is to be decided row by row.

A dart is `{ n, m }`: `n` is 1 to 20, 25 for the bull, 0 for a miss; `m` is the ring 1, 2 or 3. The bull has only `m` 1 (outer) and 2 (bullseye). A miss is `{ n: 0, m: 0 }`.

| Rule | Text | Source |
|---|---|---|
| C-01 | The numbers in play are 15, 16, 17, 18, 19, 20 and 25 (bull). Every other dart changes nothing but counts as thrown. | [WP] |
| C-02 | Single is 1 mark, double 2, treble 3. Outer bull is 1 mark, bullseye 2. | [WP] |
| C-03 | A player has closed a number with 3 marks. A player never holds more than 3 marks on a number. | [WP] |
| C-04 | "standard": every mark beyond the third is worth the number (bull 25) for the thrower, as long as at least one opponent has not closed the number. | [WP] |
| C-05 | "cut": every mark beyond the third is worth the number (bull 25) for each opponent who has not closed it. The thrower gets nothing. | [WP] |
| C-06 | A number closed by all players is dead: more marks on it change nothing. | [WP] |
| C-07 | One dart can close a number and score with the marks that are left over. | [WP] |
| C-08 | A visit has at most three darts. Then the next player in seat order throws. A round is over when every player has had one visit. Player 1 starts. The missing darts count as thrown darts of the seat (`dartsThrown`, every dart of the seat, also the ones the fill adds). | [House] |
| C-09 | "standard": a player wins with all seven numbers closed and points at least equal to the points of every opponent. | [WP] |
| C-10 | "cut": a player wins with all seven numbers closed and points at most equal to the points of every opponent. | [WP] |
| C-11 | The win is checked after every dart. The winning dart ends the game at once. If a dart makes C-09 or C-10 true for a player who is not throwing, that player wins. If it is true for several players, the thrower wins, otherwise the first in seat order. | [House] |
| C-12 | Round limit 0 means no limit. With 15, 20 or 25 the game ends after that round if nobody has won. | [House] |
| C-13 | At the limit the most points win; in "cut" the fewest points win. | [House] |
| C-14 | At the limit with equal points the player with more marks in total wins, in both variants. With equal marks too, the first in seat order wins. | [House] |
| C-15 | With one player there is no opponent: extra marks never score, and the game is won with all seven numbers closed. | [House] |
| C-16 | After the win no dart counts. | [House] |

## Inputs of the page that the model does not know [App]

BACK, CORRECT and the fill are inputs of the page. The model only knows the darts and `next`; the gate replays them from the visit (engine mode `aufnahme`). They are taken over from what the app does today; they are not a new rule.

- BACK (ZURÜCK) takes back the last input of the running visit, a dart or a correction. The state is then the state before that input. With nothing to take back it changes nothing. A visit that `next` has closed cannot be taken back.
- CORRECT (KORRIGIEREN) replaces dart `i` of the running visit; the visit is then judged again from its first dart (C-16 drops darts after a win). OK confirms the correction. A second correction before OK may change any dart of the visit, also one that the first correction had made useless.
- Fill: OK with fewer than three darts counts the missing darts as misses (C-08). OK with no dart counts three misses.
