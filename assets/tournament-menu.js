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

  function remove() {
    if (!Store.clear()) return false;
    try { localStorage.removeItem('od-spiel-v1-x01-tournament') } catch (e) { console.warn('Tournament: stored game not removed', e) }
    return true;
  }
  // Only the tournament the question was about is removed
  function endTournament() {
    if (!unchanged()) return giveUp();
    if (!remove()) return say(Sprache.t('Speichern nicht möglich. Speicher voll oder gesperrt.'));
    close();
    changed();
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
    confirm(Sprache.t('Neues Turnier'), Sprache.t('Das beendete Turnier und alle Ergebnisse werden gelöscht.'),
      Sprache.t('NEUES TURNIER'), endTournament);
    Dialog.oeffnen(overlay);
  }

  function open(onchange, cup) {
    prepare(onchange, cup);
    show(Sprache.t('Menü'),
      choice(Sprache.t('ERGEBNIS KORRIGIEREN'), correctList),
      choice(Sprache.t('SPIELER GEHT'), leaveList),
      choice(Sprache.t('SPIELER KOMMT DAZU'), joinForm),
      choice(Sprache.t('TURNIER BEENDEN'), () => confirm(Sprache.t('Turnier beenden'),
        Sprache.t('Das Turnier und alle Ergebnisse werden gelöscht.'), Sprache.t('TURNIER BEENDEN'), endTournament)));
    Dialog.oeffnen(overlay);
  }

  window.TournamentMenu = { open, newTournament };
})();
