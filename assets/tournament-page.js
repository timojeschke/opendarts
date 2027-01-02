// SPDX-License-Identifier: AGPL-3.0-or-later
/* /turnier: the running tournament on one device. Draws from the stored state; names only ever as text.
   Without a tournament tournament-setup.js takes over; the dialogs of the menu button are in
   tournament-menu.js, the picture of the finished tournament in tournament-winner.js. */
(() => {
  'use strict';
  const View = TournamentView, Store = TournamentStore, Winner = TournamentWinner, Earlier = TournamentEarlier;
  const { node, button, label, pairLine, tabsFor, tabBar, fit } = TournamentPanels;
  const main = document.getElementById('cup'), menuButton = document.getElementById('cupMenu');
  const ui = { tab: 0, all: false, error: '' };
  let running = false;   // a tournament is being played: the screen stays on
  let shown = null;      // the tournament on the page, so that the menu removes no other one
  // A change of page that has not happened after this long was stopped: by the user, or answered without a page
  const LEAVE_MS = 3000;
  let leaving = null;    // timer while a match is being opened, the page is still on the screen
  // Two clicks closer than this in time and place are one double click
  const DOUBLE_MS = 500, DOUBLE_PX = 32;
  let tap = null;        // the last click of a pointer

  function open(matchId) {
    location.href = Store.address('x01', '?turnier=' + encodeURIComponent(matchId));   // nosemgrep: javascript.browser.security.js-open-redirect-from-function -- fixed path of this app, the match id is only an encoded query value
  }

  function startMatch() {
    // With two boards a second tap would start the next match while the first one opens
    if (leaving !== null) return;
    const cup = Store.load();
    const proposal = cup && Tournament.nextMatches(cup.state)[0];
    if (!proposal) return render();
    const state = Tournament.start(cup.state, proposal, Date.now());
    if (Store.save({ ...cup, state })) {
      leaving = setTimeout(stayed, LEAVE_MS);
      return open(proposal.matchId);
    }
    ui.error = Sprache.t('Speichern nicht möglich. Speicher voll oder gesperrt.');
    render();
  }

  // Drawn anew the card offers to go on with the match that runs, so that no second one is started
  function stayed() {
    leaving = null;
    clearError();
    render();
  }

  const startButton = (card) => card.running
    ? button('cup-go', Sprache.t('WEITERSPIELEN'), () => open(card.matchId))
    : button('cup-go', Sprache.t('SPIEL STARTEN'), startMatch);

  // Only a match nobody has started takes a result by hand; the button is drawn under the start button
  function handButton(card) {
    if (card.running) return null;
    return button('cup-quiet cup-hand', Sprache.t('ERGEBNIS EINTRAGEN'), () => {
      clearError();
      TournamentMenu.enterResult(afterHandResult, shown, card.matchId);
    });
  }
  function info(title, parts) {
    return parts ? node('div', '', label(title), pairLine(parts, '–')) : null;
  }

  function nextCard(card) {
    const [first, second] = card.names;
    return node('section', 'cup-card', label(card.title),
      node('div', 'cup-pair', node('div', 'cup-name', first), node('div', 'cup-against', Sprache.t('gegen')), node('div', 'cup-name', second)),
      startButton(card), handButton(card),
      node('div', 'cup-info', info(Sprache.t('Schreiber'), card.writer && [card.writer]), info(Sprache.t('Danach'), card.then)));
  }

  // The sentence at the top belongs to the last tap: the next one, or a change from outside, takes it away
  function clearError() {
    ui.error = '';
    for (const old of main.querySelectorAll('.cup-alert')) old.textContent = '';
  }

  function shareFailed(e) {
    console.warn('Tournament: the winner picture could not be made', e);
    ui.error = Sprache.t('Das Sieger-Bild konnte nicht erstellt werden.');
    render();
  }

  function endCard(cup) {
    const lines = View.places(cup.state).map(({ place, names }) => node('div', 'cup-place',
      label(Sprache.t('{n}. Platz', { n: place })), node('div', 'cup-name', names ? names.join(' · ') : Sprache.t('Kein Platz {n}', { n: place }))));
    // Drawn ahead of the tap; a failure is reported by the button
    Winner.prepare(cup).catch(() => {});
    const share = button('cup-go', Winner.canShare() ? Sprache.t('SIEGER-BILD TEILEN') : Sprache.t('SIEGER-BILD SPEICHERN'),
      () => {
        clearError();
        return Winner.share(cup).catch(shareFailed);
      });
    const again = button('cup-again', Sprache.t('NEUES TURNIER'), () => TournamentMenu.newTournament(restart, cup));
    return node('section', 'cup-card', label(Sprache.t('Turnier beendet')), ...lines, share, again);
  }

  function waitingCard() {
    return node('section', 'cup-card', node('p', '', Sprache.t('Gerade kann kein Spiel starten.')));
  }

  // ---------- Page ----------

  // Under a full-width view: the next match in one line with its button
  function bar(card) {
    if (!card) return null;
    return node('section', 'cup-bar', node('div', '', label(card.running ? Sprache.t('Läuft gerade') : Sprache.t('Nächstes Spiel')),
      pairLine(card.names, Sprache.t('gegen'))), startButton(card));
  }

  // Another tournament starts at the first tab again; error: why the menu changed nothing
  function restart(error = '') {
    Object.assign(ui, { tab: 0, all: false, error });
    render();
    if (ui.error) main.scrollTop = 0;
  }

  // The tab stays, so the result is seen where it was; the focus goes on to the next match
  function afterHandResult(error = '') {
    ui.error = error;
    render();
    const next = main.querySelector('.cup-hand') || main.querySelector('.cup-go');
    if (next) next.focus({ preventScroll: true });
  }

  // Earlier tournaments that had to make room are named once, behind what else there is to say
  function sayDropped() {
    const count = Store.takeDropped();
    if (!count) return;
    const text = count === 1 ? Sprache.t('Kein Platz mehr: Das älteste Turnier unter FRÜHERE wurde entfernt.')
      : Sprache.t('Kein Platz mehr: Die {n} ältesten Turniere unter FRÜHERE wurden entfernt.', { n: count });
    ui.error = [ui.error, text].filter(Boolean).join(' ');
  }

  function render() {
    const cup = shown = Store.load();
    // Only where the sentence can be seen: the list of earlier tournaments has no line for it
    if (cup || !Earlier.listed()) sayDropped();
    menuButton.hidden = !cup;
    // An anchor of the earlier tournaments would outlive this one and hide what is said after it
    if (cup && Earlier.listed()) Earlier.remember(false);
    running = !!cup && !Tournament.isOver(cup.state);
    const entry = cup ? null : Earlier.opened();
    // The game type belongs to the setup: it does not stay above another view
    if (cup || entry) TournamentSetup.dismiss();
    if (!cup) {
      if (entry) return Earlier.show(main, entry, restart);
      main.dataset.view = 'setup';
      return TournamentSetup.show(main, restart, ui.error);
    }
    main.classList.remove('crowded');
    const { state } = cup, over = !running, card = over ? null : View.card(state);
    const tabs = tabsFor(cup, card, ui.all, () => { ui.all = true; render() });
    const pick = (i) => { clearError(); ui.tab = i; ui.all = false; render() };
    const nav = () => tabBar(tabs, ui.tab, pick);
    const [, content, wide] = tabs[ui.tab] || tabs[0];
    const full = !!wide || ui.all;
    const top = over ? endCard(cup) : card ? nextCard(card) : waitingCard();
    const body = node('div', 'cup-content' + (state.players.length > 6 ? ' many' : ''), ...content());
    const alert = ui.error ? node('p', 'cup-alert', ui.error) : null;
    if (alert) alert.setAttribute('role', 'alert');
    main.dataset.view = full ? 'full' : 'split';
    const parts = full ? [nav(), body, over ? top : bar(card)] : [top, node('section', 'cup-side', nav(), body)];
    main.replaceChildren(...[alert].concat(parts).filter(Boolean));
    fit(main);
  }

  // A write of another tab: the setup is only replaced by a tournament, a half typed name stays
  function storageChanged({ key }) {
    if (key === Store.ARCHIVE && main.dataset.view === 'setup') return TournamentSetup.refresh();
    if (key === Store.ARCHIVE && main.dataset.view === 'old') return render();
    if (key !== null && key !== Store.SLOT) return;
    if ((main.dataset.view === 'setup' || main.dataset.view === 'old') && !Store.load()) return;
    clearError();
    render();
  }

  // Closed, replaced or covered by a dialog: what was clicked there is out of reach now
  const gone = (el) => !el.isConnected || !el.getClientRects().length || !!el.closest('[inert],.schleier:not(.an)');

  /* The second half of a double click must not reach what came up under the pointer. Keys are not meant;
     controls marked to repeat are drawn anew by each step and take one click after the other. */
  function guardDoubleClick(e) {
    if (!e.detail) return;
    const target = e.target.closest('button') || e.target, before = tap;
    const repeats = (el) => !!el.dataset.repeat;
    if (before && e.timeStamp - before.time < DOUBLE_MS && Math.hypot(e.clientX - before.x, e.clientY - before.y) < DOUBLE_PX
      && gone(before.target) && !(repeats(before.target) && repeats(target))) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    tap = { target, time: e.timeStamp, x: e.clientX, y: e.clientY };
  }
  window.addEventListener('click', guardDoubleClick, true);

  menuButton.onclick = () => { clearError(); TournamentMenu.open(restart, shown) };
  // Back from a match (history cache), a change in another tab, another size
  window.addEventListener('pageshow', (e) => { if (!e.persisted) return; clearTimeout(leaving); stayed() });
  window.addEventListener('storage', storageChanged);
  // Back and forward between the list and an earlier tournament
  window.addEventListener('popstate', () => { TournamentMenu.dismiss(); TournamentSetup.dismiss(); clearError(); render() });
  // The setup is not rebuilt: the on-screen keyboard resizes the window while a name is typed
  window.addEventListener('resize', () => (main.dataset.view === 'setup' ? TournamentSetup.place() : render()));
  // Again once the web font is there: the first render measures with the fallback font
  if (document.fonts) {
    document.fonts.ready.then(() => fit(main));
    document.fonts.addEventListener('loadingdone', () => fit(main));
  }
  // Installed web app on iOS and iPadOS: class for the spacing below the status bar (tournament-page.css)
  if (typeof navigator !== 'undefined' && navigator.standalone === true) document.documentElement.classList.add('web-app');
  if (window.ScreenWake) ScreenWake.start(() => ({ laeuft: running, wuerfe: '' }));
  render();
})();
