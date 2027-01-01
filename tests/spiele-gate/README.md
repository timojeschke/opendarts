# Game gate

Checks that the game pages play by the rule sheets in `tests/regelmodell/rules/`.

```
node tests/spiele-gate/gate.mjs --small|--large [--game x01] [--seed N] [--only-ready] [--group K/N]
```

| Gate | What it does |
|---|---|
| S1 | Fixed example games (`tests/regelmodell/examples/*.json`). The expected state after every dart is written by hand from the sheet; the step `fix 2 T20` corrects dart 2 of the running visit. The step `undo` goes back to the state before the last dart, correction or fill-in (x01 and the games whose model knows undo), also over a visit that `next` has closed; `fixopen 2 T20` leaves the correction open until the step `ok`; the example `x01-undo-after-correction` fixes the case that random games reach late (UNDO right after a correction of a finishing visit), so S8 sees that error at every seed. Each example is played on the page and on the model. A rule number without an example is red. |
| S2 | Random games, page against model, compared after every dart and change of player. Part of the games is steered to near-end states by real darts, with undo and correction (one game in four is free; cricket one in twelve, because its rare endings need more steered games). The steering corrects the last dart too and corrects one to three times before OK; OK is its own input (`korrOk`, the adapters never press it themselves), and BACK may come between two open corrections (it takes back exactly the last one) or right after OK. cricket and x01 keep the open correction in the engine (`partie.mjs`, `offen`). In 121, 61, leiter170 and random a correction also stays open at random (`zufallKorrOffen`): the page takes no dart then, OK or the next visit closes it, and the fields that wait for the end of the attempt are not compared while it is open (`korrOffenFelder`). x01 also presses KORRIGIEREN instead of OK on the check question that decides the match (`def.matchKorrektur`, tag `X-19/correction`). The compared state includes the winner named by the end display (`def.bandSoll`, `sicht.band()`, `ende-pruefung.mjs`; a game with `endeAktionen` and no `bandSoll` is red). Every rule tag must be hit often enough (`ohne-treffer.json` lists tags that cannot occur, with the reason). |
| S8 | Planted errors (`fehler-*.mjs`): each is a search-and-replace on a temporary copy of the page script (or of the rule model). A gate must turn red because of it, else S8 is red. Every fix of a rule deviation has its planted error that puts the old code back (set starter, UNDO after a correction, X-16, C-11, C-16). |

- The table shows one row per game and OK, FAILED or NOT RUN per gate. NOT RUN counts as failed. `--only-ready` limits the exit code to the games listed in `abdeckung.json`. CI adds `--group K/N` and runs one job per group in `ci-gruppen.json`: a new ready game belongs into a group there, otherwise every group stops with an error.
- The seed is always printed; `--seed` replays or varies the run. `--small` plays 300 games per game, `--large` 10,000.
- A deviation is a finding, not a test to relax. It is printed with seed, game index, configuration, all inputs, page state, model state and rule tags.
- Session statistics (`statistik.mjs`): after every input of S2 the gate also compares what the page books per seat, out of the fields `wuerfe`, `darts`, `punkte`, `aufnahmen`, `runde` and `siege`. The gate prints for every game what it compared and what it left out, with the reason; atc, baseball and shanghai are not compared yet. See the table below. The x01 page values the gate does not compare are listed below.
- While a correction is open, nothing is compared. A BACK that takes back the only open correction is compared at once; where that visit decides the x01 match, the page has to ask its question again instead.
- The models in `tests/regelmodell/*.mjs` must not import anything or touch the page code (`tests/regelmodell/unabhaengig.test.mjs`).
- Cricket plans (`plan-cricket.mjs`): scripted games for the rare endings of C-11 (thrower, other seat, seat order) and for C-16 (a correction that wins with an earlier dart; the later darts of the visit must not count). The tag `C-11/thrower` counts only when the seat order alone would pick another winner.

| Games | Compared | Left out, and what covers it instead |
|---|---|---|
| x01 | booked darts (`wuerfe`), `darts`, `punkte` | `aufnahmen`, `runde`: not booked by the ledger (page values: see below); `siege`: the winner is a compared state field |
| cricket, killer | throw list (`wuerfe`) | `darts`, `punkte`: compared as state fields (killer scores no points); `aufnahmen`, `runde`, `siege` as for x01 |
| t20, 100darts | `wuerfe`, `darts`, `punkte`, `aufnahmen`, `runde` | `siege`: the page keeps no win count |
| halveit | `wuerfe`, `darts`, `punkte`, `aufnahmen` | `runde`: state field, compared by `s2-partien.mjs`; `siege` as above |
| bobs27 | `wuerfe`, `darts`, `punkte` | `aufnahmen`: the history list is compared by `inhalt-pruefung.mjs`; `runde`: state field, compared there; `siege` as above |
| doppelrunde | `wuerfe`, `darts` | `punkte`: the game has none (hits and darts are state fields); the rest as for bobs27 |

The model side is a ledger next to the model state for x01, cricket and killer (`def.bilanz`), and the log of the model for the practice games, so BACK and corrections take it back.

## x01 page values the gate does not compare

The list lives in `statistik.mjs` (`SEITEN_FELDER`), the gate prints it after S2 and `statistik.test.mjs` keeps list, page and this table equal. `player` is kept per seat, `throw` is an entry of the throw list, `leglog` a row of the leg overview. Compared are `player:rest`, `player:drin`, `player:legs`, `player:sets` (game state), `player:darts`, `player:punkte`, `throw:n`, `throw:m` and `throw:wer`.

| Values | Why not compared | Page test |
|---|---|---|
| `player:f9Punkte`, `player:f9Darts`, `player:legAufn` | first 9 is no rule of the game | `tests/x01-match-statistics.test.mjs` |
| `player:b90`, `player:b130`, `player:b170` | classes of high visits are no rule of the game | `tests/x01-match-statistics.test.mjs` |
| `player:hochCo`, `player:besteLeg`, `player:legsGewonnen` | the ledger keeps no values per leg or match | `tests/x01-match-statistics.test.mjs` |
| `player:legDarts`, `leglog:darts` | the ledger does not count darts per leg | `tests/bestes-leg.test.mjs` |
| `player:aufnahmen` | the ledger keeps no history of visits | `tests/x01-match-statistics.test.mjs` |
| `leglog:set`, `leglog:leg`, `leglog:sieger`, `leglog:co` | the model keeps no leg overview | `tests/x01-match-statistics.test.mjs` |
| `throw:rest`, `throw:ia`, `throw:check` | of a throw only dart and thrower are compared | `tests/x01-booked-darts.test.mjs` |
| `throw:x`, `throw:y`, `throw:nah` | positions on the board are no rule of the game | `tests/x01-match-statistics.test.mjs` |
| `throw:fin`, `throw:leg`, `player:finDarts`, `player:checks` | written by the page, read by no view and no report | no page test |

## Long runs in parts

A large run of one game does not fit into one job. `--part A:B` plays only the games A to B of S2 (the least hits per tag scale with the share), `--stages S1,S8` runs only those stages. Both print `PARTIAL RUN: ...`: the result is no gate result by itself. `--part` and `--stages` do not combine with `--only-ready`, and `--part` is S2 only.

Every part prints one line `PART-TAGS {...}` with game, seed, size, commit, status (`OK` or `FAILED`), the games of the part, the number of steered games and the hits per tag. The commit comes from git (`+uncommitted changes` for a dirty tree), else from the variable `GATE_COMMIT`, else it reads `unknown (no git)`; the run does not stop in a folder without git. The parts add up to one gate run only if they follow each other from game 0 to the end, all are OK, and all games share one seed and one clean commit. Stage lines end with `seed N, size S, commit C`, and every run ends with `Game gate done, ...`:

```
node tests/spiele-gate/teile-pruefen.mjs [--size large] <log of a part or of the stages S1 and S8>...
```

The script reads the `PART-TAGS` lines and the stage lines of the logs. The expected games (those of the list of ready games with S2) and the expected rule tags (those of the models) come from the repo, not from the logs, so a missing game, a missing part or a tag that never occurred is red. It also reports a gap, an overlap, a part that is not OK, a different seed or commit (also between games), an empty or unclean commit, a sum per tag below the least hits of the size (large: 500; tags in `ohne-treffer.json` excepted), fewer steered games than the demanded share (large: 4,000), a stage S1 or S8 without an OK line, any stage line that is FAILED, a stage line or part of another seed, commit or size, a part without a valid range, and a log that has no header, broke off before its last line or ends in an error. Exit 1 on any problem. Its test plays two real halves, a real failing part and the stages S1 and S8 of atc and then breaks them one way at a time.

## Games

| Game | Files of the description | Page it plays |
|---|---|---|
| x01, cricket | `spiel-x01.mjs`, `spiel-cricket.mjs` (state kept by the gate, undo and correction by the engine) | `x01.html`, `cricket.html` |
| atc, killer, shanghai, baseball, bobs27, doppelrunde, halveit, t20, 100darts | `spiel-<game>.mjs` (the model carries undo, correction and the missing misses of `next` itself) | `<game>.html` |
| 121, 61, leiter170, random | `spiel-<game>.mjs`; shared: `seite-versuch.mjs` (page loading, input side), `versuch-spiel.mjs` and `fehler-versuch.mjs` (121 and 61), `lenker-121.mjs` (dart picker of all four) | `121.html`, `61.html` (the same script, the mode comes from the path), `leiter170.html`, `random.html` |

The adapters of the four games read what the page decides by chance and hand it to the model as an option: the order of the targets of atc (`draws`, steered by `mischZahlen` in `seite-atc.mjs`) and the numbers of killer. Killer "throw for numbers" (`numbers: throw`) is an input phase of the page and not a sheet rule; the adapter plays "choose" instead and `abdeckung` for killer lists `random` and `choose`.

The four pages of the second family open a question after the end of an attempt or a bust and apply the result only at OK. S2 knows this through the flag `aufschub`: while the page holds the question, the fields `def.aufgeschoben(modelState, pageState)` returns are not compared; after the OK that ends the game `nachspiel` presses OK once more and compares everything. The OK of a correction is an input of its own (`sicht.korrOk()`, `korrOffen()`; the adapters never press it by themselves): S2 plays one to three corrections before one OK, undo while a correction is open, then OK or the next dart. A model that knows the open correction sets `def.offeneKorrektur`; its events are `fixopen` (opens a correction) and `ok` (closes it), `fix` does both; `def.korrOffenFelder` names the fields the page has not applied yet while the correction is open. While the question of a finished attempt is open (`partie.frageOffen`, only games with `def.offeneKorrektur`) S2 sometimes throws a dart: where the model rejects it, the page is asked and must stay as it is (`wurfBeiFrage`). A game without the flag keeps the OK right after a correction in S1. `eingabenMax` stops endless games (121, 61, random with 0 rounds) after that many inputs. The flags `undoInFrage` and `korrekturKuerzt` (the second only for atc and killer) keep S2 from sending an undo or a fix that falls under a finding of the table below. `def.korrekturZiel(modelState)` lets a game aim half of its corrections at a situation a random dart rarely makes: the family uses `korrektur-eins.mjs`, a correction that leaves exactly one point (the border of a bust). Planted errors that change nothing the gate compares are not kept: `limit-off-by-one` (121, 61; the dart that reaches the limit asks the same question through the check "no check possible" a line later) and `round-count-early` (leiter170; the walk closes a round on seat 0 only when every other seat is done, and then the game has ended one round earlier). random: the page draws its numbers inside `zufall()`; `seite-random.mjs` answers exactly that call from a list (`ziehungen()`, given to the model as `draws`) and leaves every other `Math.random` call of the page alone.

The second family compares more than the sheet fields: the question state (`asked`: the page holds a question and refuses darts and undo), the session counters (`attempts`, `checks`) and the list of throws (`thrown`, values, not the count) of every step in S1 and S2, and for leiter170 the darts of a finished ladder (`finishDarts`), the number the end band shows (`bandDarts`) and the best darts kept in the profiles (`bestDarts`), the rung the profile keeps as best (`bestRung`) and the attempts and checks of every seat (`seatAttempts`, `seatChecks`). All four games also compare the list of attempts of the session (`history`: target, result and darts of every attempt, newest first, up to the limit of the page), the streak of checks and its best value (`streak`, `bestStreak`), and the check marks of the list of throws (`checkMarks`); each throw of the list carries the seat, the score before the dart and the dart. Profile values are compared against values set before the game (`presets` of leiter170: a better and a worse best rung and best darts), so a replaced or lost best value is red. Fields of the model state that S1 always holds both sides to are the fifth argument of `modellSpiel` (`immer`); fields the model derives from its state are `berechnet`. After the OK that ends the game of leiter170 and random, `def.endeGehalten(stateBeforeOk, state)` (`ende-anzeige.mjs`) says what the page may still show (known deviation `game-end-display`); every other value is a difference.

What the gate does not compare, and why:

| Value | Reason |
|---|---|
| `nah` of a dart (the number a miss was aimed at) | decoration of the statistics page, not a rule; the sheets do not know it |
| `x`, `y` of a throw (the place on the board) | the model has no board geometry; S1 and S2 take the place from the page picker |
| `ia` (place of the dart in its visit) | follows from the order of the list and the seat; a wrong order is red through the other values |
| `bestQ`, `bestSerie` (random profile), `high` (121 and 61 profile) | profile values of the statistics page that no sheet defines; the page tests of the statistics cover them |
| spoken announcements of the caller | only the page tests count them (`korrektur-*.test.mjs`, `zurueck-*.test.mjs`); the gate runs without a caller |
| `wer` in the list of visits of the statistics (`liste`) | the model keeps no list of visits; the thrower of every dart is compared through the throw list (`thrown`, seat from the name), so a wrong name in `liste` alone is not seen by S1 or S2; `tests/attempt-statistics-per-player.test.mjs` checks it with two players, also the name in the history |
| `dartsChecks` of 121, 61 and leiter170 | not a field of these models; `history` holds the darts of every attempt and is compared, random compares `dartsChecks` itself |
| per-seat attempts and checks of random | shown only in the statistics of the against mode; the sheet counts `checks` and `dartsChecks` per seat, which are compared; `tests/attempt-statistics-per-player.test.mjs` checks the rate of the ranking |

The second correction after a correction that ends the game of leiter170 or random is a known deviation (`game-end-display`): the page still takes it, the sheet (L-25, R-23) ignores it. S2 avoids the second correction (flag `korrNachSpielEnde`) but does send BACK after the correction that ended the game (the model takes the correction back as the page does); `tests/korrektur-nach-spielende.test.mjs` plays the second correction with values worked out from the sheets for one player and, for two players together and against (leiter170 and random), requires the state of a game in which the corrected visit was thrown directly; BACK after the ending correction is played for leiter170 with one player and with two players together and against, and for random with one player, `tests/korrektur-nach-spielende-fehler.test.mjs` builds two errors into a copy and the first file must turn red. 121 and 61 have no end of the game, so S2 sends the second correction there without the flag.

S1 takes the expectation of the fields that the model derives (the ones marked as computed, for example the check marks and the history) from the model state of the example. A wrong model and a wrong page that agree would pass. Against that, the test file for the session fields (next to the gate sources) holds values written by hand for the throw list, the list of attempts and the streak of 61 and leiter170, worked out from the sheets and played on the models, and the planted errors of S8 change the page only.

The five practice games (bobs27, doppelrunde, halveit, t20, 100darts) share `konfig-spieler.mjs` (seats: 1 to 8 first, then mostly small tables, because a page input costs far more than a model input), `lenker-zielen.mjs` (dart picker: aim, miss, other field) and for the last three `seite-rahmen.mjs` (page frame, ranking, statistics). bobs27 and doppelrunde run the same page code and share `seite-spuren.mjs`. The adapters of doppelrunde and halveit read the numbers the page draws (`mischung.mjs`). Modes of the pickers aim at the rare tags: `plan` (bobs27 top score), `aussen` (doppelrunde outer bull), `gleich` (draws: halveit, t20, 100darts need two seats). The small run takes about 10 s (halveit, doppelrunde) to 40 s (100darts) per game for S2; the cap of dart totals in `konfig-100darts.mjs` keeps it there.

Known deviations that hide only some fields (`def.ausnahmen[flag](model, page) => fields`): the flag is listed in `s2` of the game in `bekannte-abweichungen.json`, S1 and S2 leave those fields out of the comparison, and S1 turns red when a flag never hid a difference (unless the function is marked `nurS2`, for a deviation no example plays).

## Known deviations (`bekannte-abweichungen.json`)

The sheets are decided house rules. Where a page differs, the gate does not change the model and does not hide it in the adapter: the difference is a finding that stays in `bekannte-abweichungen.json` with the text and the place in the page code. S1 prints these as "known difference" and stays green only while each listed example still differs from the listed step on. An entry that no longer occurs turns S1 red, so a fixed page loses its entry. A difference that is not listed is red. S2 does not send the few inputs a listed finding makes useless (`s2` of the game: `fruehWeiter`, `undoNachKorrektur`, `korrekturKuerzt`, `pausenSperre`); the test `gate.test.mjs` shows that these avoidances change the inputs that are sent.

The party games list nothing: the sheets and the pages of atc, killer, shanghai and baseball agree. bobs27, doppelrunde and t20 still differ from their sheets at the end of the game (second table below); these findings are listed with their `s2` flags, so S1 and S2 leave out exactly these fields at exactly that time. The five findings of the party games were settled like this:

| Finding | Settled by |
|---|---|
| `next-fill` (A-07) | page: `next` with one or two darts fills the missing darts as misses, like the camera takeout (no hold, no extra OK) |
| `undo-after-fix` | page: `G.rueck` keeps the darts of the visit before every dart and correction, `undo` takes the last step back (saved with the game); cricket: the gate engine (`partie.mjs`, mode `aufnahme`) keeps a log stack per visit and its test follows |
| `fix-keeps-later-darts` (A-12, K-15) | page: a correction that ends the visit or the game does not cut it at once. The darts that did not count stay in the visit until OK (`G.wirksam`, `kuerzen` in atc and killer, as in cricket), so a second correction before OK can take the finish away again; the model knows `fixopen` and `ok` for that, S2 plays "correct twice before OK" |
| `undo-fix-after-win`, `undo-fix-during-pause` | sheet: once the game is over, `undo` and `fix` change nothing; in killer also while the thrower has put himself out (rows A-11/A-12, K-14/K-15, G-13/G-14, I-13/I-14) |

The pages have no online code, so undo after a correction is not checked online.

Still open, named one by one (121, 61, leiter170 and random; every value the page shows is listed per step in the file and compared exactly, `bekannte-genau.test.mjs`; another value, an unlisted step and a listed step that no longer differs are red):

| Finding | Games | Smallest example (options, inputs, expected, page) | Page code |
|---|---|---|---|
| `result-at-ok` (O-12, O-18, S-19, L-15, L-21, R-10, R-19) | 121, 61, leiter170, random | 121 options `players 1`, `darts 9`, `fail minus`, `plus 10`: target 121, `T20 T20 D20`; sheet: protected 122 and highest 121 at the dart, page: 121 and 0 until OK (`o121-check-double` step 3) | `ergebnis` after `frageOk` in each page |
| `game-end-display` (L-21, L-22, L-25, R-15, R-21, R-22, R-23) | leiter170, random | the last attempt ends the game and OK shows the end; the page keeps the last visit, the bust mark and the round, the sheet empties them | `ergebnis` |

Listed findings of the practice games:

| Finding | Games | Smallest example (options, inputs, sheet, page) | Page code |
|---|---|---|---|
| `end-needs-ok` (B-11, D-09, D-13, T-07) | bobs27, doppelrunde, t20 | bobs27 `players 1`, play every lane to the end; sheet: over at the last dart, page: not over, no ranking until `next` or another dart; a dart after it confirms the end and is not booked; undo and fix are then impossible, the model keeps this as its hidden `final` state (example `b27-dart-after-end`) | `endeFragen`, `endeOk`, `spielEndeBald` |
| `end-needs-ok` (A-11, K-15, Shanghai win) | atc, killer, shanghai | two seats, throw the winning dart; sheet: over at that dart, page: a green band asks; not over, no winner until OK, the takeout or Enter. UNDO and a correction still change the dart. A bot needs no OK. Baseball also asks, but only where the takeout closes the last visit; the player's own OK closes it and decides at once, so nothing is listed | `pruefeSieg`, `siegHalten`, `siegBestaetigen` |
| `end-keeps-visit` | bobs27, doppelrunde, t20 | `next` on an open visit that ends the game; sheet: visit empty, page: the three darts stay on display | `weiterKnopf`, `aufnahmeEnde` |
| `visits-done-early` (T-07) | t20 | the third dart of a visit; sheet: `visitsDone` rises with `next`, page: with the dart (equal after `next`) | `aufnahmeFertig` |

Settled for bobs27 without a deviation: the branch "together" of the page is dead code (the mode is always "against"); the tie of the ranking goes by seat order on page and sheet. Settled for all five: `next` with one or two darts books the missing misses like the sheet; undo directly after a fix goes back to the state before the fix (as the sheet); later darts after a fix that ends a lane are dropped by the page like the sheet, and undo brings them back (`d-fix-drops-and-reopens`). Undo of the five games (sheet rule on undo, examples `*-undo-across-seats`, `*-undo-empty-next`, `*-undo-depth`): it goes back over closed visits and seat changes down to the game start, at most 60 steps on bobs27 and doppelrunde and 80 on the others; the misses `next` adds to a visit with darts are one step, the three misses on an empty visit are three steps. OK on an empty visit throws misses only while the visit is open (fixed in `seite-100darts.js` and `seite-doppelrunde.js`, page tests `100darts-letzte-aufnahme.test.mjs` and `doppelrunde-leere-aufnahme.test.mjs`): a miss that ends the visit early (last dart of the seat, last lane of the seat) no longer lets the surplus misses start a visit of the next seat. The other pages cannot end a visit with a miss before its third dart (misses neither bust nor finish, their dart counts are multiples of three), so their loop of three stays. S2 counts the undo inputs into a closed visit as the tag `undo/closed` (`undo-geschlossen.mjs`).

A fourth dart in a visit is refused by the model and ends the visit on the page. The steps marked `rejected` in an example are therefore checked on the model only; S2 never sends a fourth dart.

Settled against the page (no difference, written down for the next game): an input after the end of the game is refused by both (S2 sends such inputs and compares); for shanghai with "Shanghai wins" off the field `shanghai` stays false on the page and in the model; the page also marks a finished solo game with a `sieger`, so the adapters report `winner` as the sheet says (shanghai: only with a Shanghai, baseball: none); in the extra innings of baseball `out` shows the seats that dropped out, as the sheet says.

## Connecting a new game

Only new files, plus one line each in `abdeckung.json`, `ohne-treffer.json` and the model list of `unabhaengig.test.mjs`. The lists of games, examples, models and tags are read from the folders.

1. `tests/regelmodell/<game>.mjs` (model), `tests/regelmodell/examples/<game>.json`, `tests/regelmodell/rules/<game>.md` come with the game; `unabhaengig.test.mjs` needs the new model name in its list, nothing else.
2. `tests/spiele-gate/seite-<game>.mjs`: the adapter. Load the page with `ladeUndStarte` of `seite-neu.mjs`, return the state with the field names of the model, `darts(...)` for one dart, `weiter()`, `zurueck()`, `korrigiereOffen(i, dart)` and `korrOk()` (the correction stays open until OK), `band()` (the winner the end display names, see `band-seite.mjs`). Read or steer what the page picks by chance and give it to the model in `optionen(cfg, sicht)` of the description.
3. `konfig-<game>.mjs` (set-ups; walk through every value of every setting first, then draw), `lenker-<game>.mjs` (dart picker with modes), `fehler-<game>.mjs` (at least 8 planted errors, each search text exactly once in `assets/seite-<game>.js`).
4. `spiel-<game>.mjs`: `export default { ...modellSpiel('<game>', [fields]), konfig, abdeckung, lenker, modi, fehler, keineFehler }`. The file name is what makes the game known. `modellSpiel` gives `endeAktionen` and `bandSoll`; a game without the model helper states both itself.
5. Entries in `abdeckung.json` (`["S1","S2","S8"]`) and `ohne-treffer.json` (`{}`; a tag only with a reason that the page cannot reach it), `bekannte-abweichungen.json` only for a finding that is reported.
6. Run `node tests/spiele-gate/gate.mjs --small --game <game>`; then `--large`.

## End of the practice games: what the gate checks and what it does not

- **End question.** The adapters of bobs27, doppelrunde, atc, killer, shanghai and baseball report the real page flag `endeWartet` and the input that was just given (`eingabe`). After OK on the end question the game must be over. `ende-aktionen.mjs` lists the inputs that S2 plays at the end (OK, undo, fix, a dart); t20, halveit and 100darts have no end question and no fix at the end, so they use the list without it. S2 plays these end inputs only for games with `def.endeZuege`. Examples `b27-undo-then-ok`, `b27-fix-then-ok`, `b27-fix-reopens-then-ok`, `d-undo-then-ok-last-lane` fix "undo or fix opens the game, the next OK must not end it".
- **Undo at the end follows the page.** The sheet rule for undo (depth 60 on bobs27 and doppelrunde, 80 on the others; the misses that `next` adds are one step) is taken from the behaviour of the pages today. S2 proves that the pages still behave like this. It does not prove that the behaviour is right. One place differs from a plain "undo takes back the last input": a `next` that fills the last visit, which has at least one dart, with misses and so ends the game is held (hidden state `held`); undo reopens that visit. A dart after the confirmed end is final (hidden state `final`): undo and fix are then ignored. Places: `passTurn` and `undo` in `bobs27.mjs`, `doppelrunde.mjs`, `t20.mjs` and the sentence "One exception" in their sheets. Example `t-undo-held-last-visit`.
- **Page fix.** On undo the end question is asked again when every lane is closed (`zurueck` in `seite-bobs27.js` and `seite-doppelrunde.js`); page test `ende-zurueck.test.mjs`.
- **Exceptions.** `endeMitOk` leaves out `over`, `ranking` and `winner` only while the page asks the end question. `endeAufnahmeBleibt` leaves out the visit only when it is the old own visit, filled up with misses (`ausnahmen-ende.test.mjs`). `endeAufnahmeSteht` (atc, killer) leaves out the visit only while the page asks and only for extra darts behind the sheet's visit (a correction made an earlier dart the winning one; OK drops them). `visitsDoneFrueh` (t20) leaves out `visitsDone` only while the visit is full and the page is one visit ahead for the seat at the oche. They act because the flags are listed in `bekannte-abweichungen.json`; a foreign error at the same moment stays red (`ausnahmen-ende.test.mjs`). Every exception has its planted error that must turn red: `ok-fragt-nochmal`, `undo-laesst-frage`, `undo-gesperrt`, `korrektur-laesst-frage`, `ende-fremde-darts`.
- **End band and end routine (`ende-pruefung.mjs`, core).** Where the page shows an end band with a name (bobs27, doppelrunde, several seats against each other), the name must be the first place of the model. `spielEnde` must run exactly once when the game is over and never before. The gate runs the pending timers of a finished game once to reach the band of the end routine. A reload is not simulated: while the end question or a correction is open nothing is saved, this is argued from the code only.
- **Correction mode (`korrOk`, `korrOffen`).** The adapters give OK after a correction as its own input. S2 plays one to three corrections in a row before one OK, an undo while a correction is open, and then OK or the next dart. Undo in an open correction takes back exactly the last correction (t20, halveit, 100darts: `korrektur-zurueck.test.mjs`). bobs27 and doppelrunde apply a correction at once and keep the mode open after undo; nothing is compared inside the mode (`def.verdeckteKorrektur`, set by all five practice games). Examples `*-open-fix-undo-ok-*` and `*-two-fixes-ok-undo-*`.
- **Band name is mandatory.** A game with end actions must give `bandSoll` in its description and `sicht.band` in its adapter; without them `ende-pruefung.mjs` is red. Planted errors `*-band-letzter` name the last place as the winner.
- **Reload.** `neuladen-ende.test.mjs` stores a finished game of bobs27 and doppelrunde and reloads the page: the end question appears again (`restore` ends with `if(alleZu()) endeFragen()`).
- **Content (`inhalt-pruefung.mjs`, `ende-bild.mjs`).** The models keep a log (`log`: closed visits per seat in t20, halveit, 100darts; every dart in throw order in bobs27 and doppelrunde). `inhalt-<game>.mjs` computes from the model state alone what the page must have recorded: counters per seat, the visit list, the throw list per player, the lanes, the history list. `inhaltSoll` is compared after every input, `endeSoll` on the end screen (band text, standings board, key figures of every tab, stored best values; bobs27 and doppelrunde: best values and standings board). Not compared: the key figure tabs and the end band texts of bobs27 and doppelrunde (the name of the winner is checked by `bandSoll`), the bar diagrams and the time of the session.

## Stored best values (S1)

The pages of bobs27 (`high`), doppelrunde (`bestQ`), t20, halveit and 100darts (`best` per setting) store a best value of a seat at the end of a game.
S2 always starts profiles without a stored value, so S1 carries fixed games with a stored value: `tests/spiele-gate/bestwert/<game>.json`.
Every game has three examples: the stored value is higher than the result (stays), lower (is replaced; bobs27 also shows "NEUER HIGHSCORE") and equal (stays).
The result of each game is worked out by hand in the `note` of the file, the model does not know profiles. Planted errors `<game>-bestwert-immer-ueberschrieben`
and `<game>-bestwert-umgekehrt` must be found by S1 (the seed does not matter).
Besides the three cases, 100darts has a fourth example that leaves a running game by the exit button: the stored value stays (planted error `100darts-bestwert-je-aufnahme`).

## Not compared (state of the gate, known gaps)

- The running score display: the big number and the player board are not compared with the model after every input in t20, halveit and 100darts (the end screen and the lists are).
- Permanent saving: only the reload of a finished game of bobs27 and doppelrunde is played (`neuladen-ende.test.mjs`); a game running at a reload, saved best values over several games and the storage of the settings are not compared.
- Bots: no bot throws in S1 or S2. A bot is only simulated in `zurueck-endefrage.test.mjs` (seat 0 turned into a bot at the moment of the undo).
- The closing view: in bobs27 and doppelrunde the key figure tabs, the band texts of the single player end (points plus 1, missing result band "Raus"/"Weiter") and a wrong player in the statistics tab are not compared; the bar diagrams and the time of the session are not either.
