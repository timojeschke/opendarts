// SPDX-License-Identifier: AGPL-3.0-or-later
/* The menu of the tournament page: correct a result, a player leaves or joins, end the tournament.
   One dialog whose content changes; every change goes through the kernel and is stored at once. */
(() => {
  'use strict';
  const Store = TournamentStore;
  // What the kernel refuses, as a sentence for the reader; the first pattern that fits
  const SENTENCES = [
    [/knockout stage has started/, () => Sprache.t('Zu spät: Die K.-o.-Runde läuft schon.')],
    [/deciding leg has started/, () => Sprache.t('Zu spät: Ein Entscheidungsleg läuft schon.')],
    [/no free bye/, () => Sprache.t('Im Baum ist kein Platz mehr frei.')],
    [/after every free bye/, () => Sprache.t('Zu spät: Die nächsten Spiele laufen schon.')],
    [/tournament is over/i, () => Sprache.t('Das Turnier ist schon beendet.')],
    [/tournament is full/, () => Sprache.t('Das Turnier ist voll.')],
    [/player name/, () => Sprache.t('Bitte einen Namen mit 1 bis 40 Zeichen eingeben.')],
    [/already left/, () => Sprache.t('Dieser Spieler ist schon gegangen.')],
    [/last player/, () => Sprache.t('Der letzte Spieler kann nicht gehen.')],
    [/match that depends/, () => Sprache.t('Zu spät: Ein Spiel, das davon abhängt, hat schon begonnen.')],
    [/played match can be corrected/, () => Sprache.t('Nur gespielte Ergebnisse lassen sich korrigieren.')],
    [/by hand is only for a match/, () => Sprache.t('Von Hand geht das nur bei einem Spiel, das noch nicht gestartet ist.')],
    [/busy on another board/, () => Sprache.t('Ein Spieler dieses Spiels ist gerade an einem anderen Board.')],
    [/Invalid result/, () => Sprache.t('Genau ein Spieler muss die Legs zum Sieg erreichen.')],
    [/Unknown match/, () => Sprache.t('Dieses Spiel gibt es nicht mehr.')],
  ];
  const sentence = (e) => (SENTENCES.find(([pattern]) => pattern.test(e.message)) || [null, () => Sprache.t('Das geht gerade nicht.')])[1]();

  let overlay = null, changed = () => {}, asked = null;   // the tournament on the page when the dialog opened

  function node(tag, className, ...children) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.append(...children.filter(Boolean));
    return el;
  }
  function button(className, label, onclick) {
    const el = node('button', className, label);
    el.type = 'button';
    el.onclick = onclick;
    return el;
  }
  const choice = (label, onclick) => button('wf-leise', label, onclick);
  const close = () => Dialog.schliessen(overlay, { entfernen: true });

  function show(title, ...content) {
    const heading = node('h2', '', title);
    heading.id = 'cupDialogTitle';
    const cross = button('zu', '×', close);
    cross.setAttribute('aria-label', Sprache.t('Schließen'));
    const message = node('p', 'cup-message');
    message.setAttribute('role', 'alert');
    const box = node('div', 'dialog klein', node('div', 'titel kurz', heading, cross), node('div', 'inhalt', message, ...content));
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-labelledby', heading.id);
    overlay.replaceChildren(box);
    // A new step in an open dialog: the focus goes to its first field or button
    const first = overlay.classList.contains('an') && box.querySelector('.inhalt input,.inhalt button');
    if (first) first.focus({ preventScroll: true });
  }
  const say = (text) => { overlay.querySelector('.cup-message').textContent = text };

  // Another tab may have replaced or changed the tournament meanwhile, and its ids repeat in every tournament
  const unchanged = () => JSON.stringify(Store.load()) === JSON.stringify(asked);

  // The page shows what is stored now; without a tournament that is the setup, which needs no sentence
  function giveUp() {
    close();
    changed(Store.load() ? Sprache.t('Das Turnier wurde in einem anderen Tab geändert. Hier wurde nichts gespeichert.') : '');
  }

  // change(state) returns the new state; a refusal or a failed save stays in the dialog as a sentence
  function apply(change) {
    if (!unchanged()) return giveUp();
    let state;
    try { state = change(asked.state) } catch (e) { return say(sentence(e)) }
    if (!Store.save({ ...asked, state })) return say(Sprache.t('Speichern nicht möglich. Speicher voll oder gesperrt.'));
    close();
    changed();
  }

  const names = (state, match) => match.players.map((id) => state.players.find((p) => p.id === id).name);

  function correctList() {
    const { state } = asked;
    const played = state.matches.filter((m) => m.status === 'done' && !m.walkover && !m.void).reverse();
    show(Sprache.t('Ergebnis korrigieren'), ...(played.length ? played.map((match) => {
      const [a, b] = names(state, match);
      return choice(`${a} ${match.legs[0]} : ${match.legs[1]} ${b}`, () => correctResult(match.id));
    }) : [node('p', 'wf-text', Sprache.t('Noch kein gespieltes Ergebnis.'))]));
  }

  function correctResult(matchId) {
    const { state } = asked;
    const match = state.matches.find((m) => m.id === matchId);
    const [a, b] = names(state, match);
    const all = Array.from({ length: match.legsToWin }, (_, lost) => [[match.legsToWin, lost], [lost, match.legsToWin]]).flat();
    all.sort((x, y) => y[0] - x[0] || x[1] - y[1]);
    show(Sprache.t('Ergebnis korrigieren'), node('p', 'wf-text', `${a} – ${b}`),
      node('div', 'cup-results', ...all.map((legs) => choice(`${legs[0]} : ${legs[1]}`, () => apply((s) => Tournament.correct(s, matchId, legs))))));
  }

  /* A result thrown without the app: one counter per player, from 0 up to the legs the match goes to.
     Only one of the two can get there, and only then it can be saved. */
  function handSheet(matchId) {
    const { state } = asked;
    const match = state.matches.find((x) => x.id === matchId);
    const goal = match.legsToWin, legs = [0, 0];
    const save = button('los', Sprache.t('EINTRAGEN'), () => apply((s) => Tournament.enterResult(s, matchId, legs)));
    const counters = names(state, match).map((name, side) => {
      const value = node('b');
      const step = (by, sign, label) => {
        const el = button('', sign, () => {
          legs[side] += by;
          draw();
          // A step that reached its end is disabled: the focus moves to the opposite one
          if (el.disabled) (by > 0 ? less : more).focus({ preventScroll: true });
        });
        el.setAttribute('aria-label', label);
        return el;
      };
      const less = step(-1, '−', Sprache.t('{name}: ein Leg weniger', { name })),
        more = step(1, '+', Sprache.t('{name}: ein Leg mehr', { name }));
      const row = node('div', 'cup-hand-row', node('span', '', name), node('div', 'cup-legs', less, value, more));
      return { side, value, less, more, row };
    });
    function draw() {
      for (const { side, value, less, more } of counters) {
        value.textContent = String(legs[side]);
        value.className = legs[side] === goal ? 'cup-goal' : '';
        less.disabled = legs[side] === 0;
        more.disabled = legs[side] === goal || (legs[side] === goal - 1 && legs[1 - side] === goal);
      }
      save.disabled = !legs.includes(goal);
    }
    draw();
    show(Sprache.t('Ergebnis eintragen'), node('p', 'cup-hand-goal', Sprache.t('Legs · erster auf {n}', { n: goal })),
      node('div', 'cup-hand-rows', ...counters.map((c) => c.row)), save);
  }

  function leaveList() {
    const { state } = asked;
    show(Sprache.t('Spieler geht'), ...state.players.filter((p) => p.left === null).map((player) => choice(player.name, () =>
      confirm(Sprache.t('Spieler geht'), Sprache.t('{name} verlässt das Turnier. Das lässt sich nicht zurücknehmen.', { name: player.name }),
        Sprache.t('SPIELER GEHT'), () => apply((s) => Tournament.leave(s, player.id, Date.now()))))));
  }

  function joinForm() {
    const input = node('input', 'cup-input');
    input.type = 'text';
    input.maxLength = 40;
    input.setAttribute('aria-label', Sprache.t('Name des Spielers'));
    input.placeholder = Sprache.t('Name des Spielers');
    const form = node('form', '', input, node('button', 'los', Sprache.t('HINZUFÜGEN')));
    form.onsubmit = (e) => {
      e.preventDefault();
      const name = TournamentSetup.tidy(input.value);
      if (asked.state.players.some((p) => TournamentSetup.sameName(p.name, name))) return say(Sprache.t('Diesen Namen gibt es schon.'));
      apply((s) => Tournament.join(s, name));
    };
    show(Sprache.t('Spieler kommt dazu'), form);
  }

  function confirm(title, text, yes, onyes) {
    show(title, node('p', 'wf-text', text), button('los', yes, onyes), choice(Sprache.t('ABBRECHEN'), close));
  }

  // { removed, archived, unfiled } as the store says it
  function remove(anyway) {
    const gone = Store.retire(anyway);
    if (!gone.removed) return gone;
    try { localStorage.removeItem('od-spiel-v1-x01-tournament') } catch (e) { console.warn('Tournament: stored game not removed', e) }
    return gone;
  }
  // The tournament cannot be filed: it goes only after a second yes. The focus starts on the way out
  function confirmLoss(title) {
    confirm(title, Sprache.t('Das Turnier lässt sich nicht unter FRÜHERE ablegen, der Speicher ist voll. Beim Beenden wird es gelöscht.'),
      Sprache.t('TURNIER LÖSCHEN'), () => endTournament(title, true));
    overlay.querySelector('.wf-leise').focus({ preventScroll: true });
  }

  // Only the tournament the question was about is removed
  function endTournament(title, anyway = false) {
    if (!unchanged()) return giveUp();
    const keeping = Store.keeps(asked);
    const { removed, archived, unfiled } = remove(anyway);
    if (unfiled) return confirmLoss(title);
    if (!removed) return say(Sprache.t('Speichern nicht möglich. Speicher voll oder gesperrt.'));
    close();
    const lost = keeping && !archived && !anyway;
    changed(lost ? Sprache.t('Das Turnier ließ sich nicht unter FRÜHERE ablegen. Es ist gelöscht.') : '');
  }

  // The page under an open question changed with the address: the question goes
  function dismiss() {
    if (overlay) close();
  }

  function prepare(onchange, cup) {
    changed = onchange;
    asked = cup;
    overlay = node('div', 'schleier');
    overlay.id = 'cupDialog';
    overlay.setAttribute('data-t-aus', '');
  }

  // After the last match: the finished tournament only goes after a question
  function newTournament(onchange, cup) {
    prepare(onchange, cup);
    // Without a played match nothing is archived
    const title = Sprache.t('Neues Turnier');
    confirm(title, Store.keeps(cup) ? Sprache.t('Das beendete Turnier steht danach unter FRÜHERE.')
      : Sprache.t('Das beendete Turnier und alle Ergebnisse werden gelöscht.'),
      Sprache.t('NEUES TURNIER'), () => endTournament(title));
    Dialog.oeffnen(overlay);
  }

  // Only this entry, and only after a question
  function removeEarlier(entry, done) {
    prepare(done);
    // The ids of the archive are used again: the time tells this entry from a newer one with the same id
    const stored = () => Store.archived().some((x) => x.id === entry.id && x.savedAt === entry.savedAt);
    confirm(Sprache.t('Turnier löschen'), Sprache.t('Dieses Turnier wird gelöscht. Das lässt sich nicht zurücknehmen.'),
      Sprache.t('TURNIER LÖSCHEN'), () => {
        if (stored() && !Store.removeArchived(entry.id)) return say(Sprache.t('Löschen nicht möglich. Speicher voll oder gesperrt.'));
        close();
        done();
      });
    Dialog.oeffnen(overlay);
  }

  // cup is the tournament on the page, matchId the match its card shows
  function enterResult(onchange, cup, matchId) {
    prepare(onchange, cup);
    handSheet(matchId);
    Dialog.oeffnen(overlay);
  }

  function open(onchange, cup) {
    prepare(onchange, cup);
    show(Sprache.t('Menü'),
      choice(Sprache.t('ERGEBNIS KORRIGIEREN'), correctList),
      choice(Sprache.t('SPIELER GEHT'), leaveList),
      choice(Sprache.t('SPIELER KOMMT DAZU'), joinForm),
      choice(Sprache.t('TURNIER BEENDEN'), () => {
        const title = Sprache.t('Turnier beenden');
        confirm(title, Store.keeps(cup) ? Sprache.t('Das Turnier steht danach unter FRÜHERE.')
          : Sprache.t('Das Turnier und alle Ergebnisse werden gelöscht.'), Sprache.t('TURNIER BEENDEN'), () => endTournament(title));
      }));
    Dialog.oeffnen(overlay);
  }

  window.TournamentMenu = { open, newTournament, enterResult, removeEarlier, dismiss };
})();
