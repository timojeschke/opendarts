// SPDX-License-Identifier: AGPL-3.0-or-later
/* The earlier tournaments of this browser, as the tab beside the setup lists them. Names only ever as text. */
(() => {
  'use strict';
  const Store = TournamentStore, View = TournamentView, Winner = TournamentWinner;
  const { node, button, label, tabsFor, tabBar, fit } = TournamentPanels;
  // The address says what is open, so that reload and the back button keep it: #earlier is the list
  const LIST = '#earlier', ONE = /^#earlier-(\d+)$/;
  const ui = { tab: 0, error: '' };
  let last = 0;   // the tournament just left: its row takes the focus

  const address = (hash) => location.pathname + location.search + hash;
  const listed = () => location.hash === LIST || ONE.test(location.hash);
  // The tab of the setup that is open, for a reload
  const remember = (list) => history.replaceState(null, '', address(list ? LIST : ''));

  // The entry the address names, or null; one that is gone leaves the list
  function opened() {
    const found = ONE.exec(location.hash);
    if (!found) return null;
    const entry = Store.archived().find((x) => x.id === Number(found[1]));
    if (!entry) remember(true);
    return entry || null;
  }

  function open(id, redraw) {
    Object.assign(ui, { tab: 0, error: '' });
    history.pushState({ fromList: true }, '', address('#earlier-' + id));
    redraw();
  }
  function close(redraw) {
    // Back where it was opened from; after a direct call of the address there is nothing to go back to
    if (history.state && history.state.fromList) return history.back();
    remember(true);
    redraw();
  }

  // The kernel names place 1 only once it is decided: the leader of a tournament ended early is no winner
  function winnerOf(state) {
    const [first] = View.places(state);
    return first.names && first.names.join(' · ');
  }

  // Date and number of players; an entry without a readable time has no date
  function when(entry) {
    return [entry.savedAt ? Sprache.datum(entry.savedAt, { day: '2-digit', month: '2-digit', year: 'numeric' }) : null,
      Sprache.t('{n} Spieler', { n: entry.state.players.length })].filter(Boolean).join(' · ');
  }

  function row(entry, redraw) {
    const winner = winnerOf(entry.state);
    const el = button('cup-old-row', '', () => open(entry.id, redraw)), more = node('i', 'cup-old-more', '›');
    more.setAttribute('aria-hidden', 'true');
    el.append(node('span', '', node('span', 'cup-old-kind', View.formatName(entry.state.format)), node('span', 'cup-old-meta', when(entry))),
      winner ? node('span', 'cup-old-winner', node('small', '', Sprache.t('Sieger')), node('span', '', winner)) : '',
      more);
    el.dataset.id = String(entry.id);
    return el;
  }

  // Newest first, or the sentence that there is none yet
  function list(redraw) {
    const entries = Store.archived();
    if (!entries.length) return node('p', 'cup-old-none', Sprache.t('Noch keine früheren Turniere.'));
    return node('div', 'cup-old', ...entries.map((entry) => row(entry, redraw)));
  }

  function refocus(root) {
    const el = [...root.querySelectorAll('.cup-old-row')].find((x) => x.dataset.id === String(last));
    last = 0;
    if (el) el.focus({ preventScroll: true });
  }

  // ---------- One earlier tournament, to look at only ----------

  function head(entry) {
    const { state } = entry, winner = winnerOf(state);
    const rules = [View.formatName(state.format), String(Tournament.core.startOf(state)),
      state.out === 'single' ? 'Single Out' : null].filter(Boolean).join(' · ');
    const date = entry.savedAt ? Sprache.datum(entry.savedAt, { day: '2-digit', month: '2-digit', year: 'numeric' }) : null;
    return node('header', 'cup-old-head', node('h1', 'cup-old-title', rules), date ? node('p', 'cup-old-date', date) : null,
      winner ? node('div', 'cup-old-champion', label(Sprache.t('Sieger')), node('b', '', winner)) : null);
  }

  // The picture only with a winner; a failure is told under the button. redraw follows the address: it may have changed meanwhile
  function shareButton(entry, redraw) {
    if (!winnerOf(entry.state)) return null;
    Winner.prepare(entry).catch(() => {});
    return button('cup-quiet cup-old-share', Winner.canShare() ? Sprache.t('SIEGER-BILD TEILEN') : Sprache.t('SIEGER-BILD SPEICHERN'), () => {
      ui.error = '';
      return Winner.share(entry).catch((e) => {
        console.warn('Tournament: the winner picture could not be made', e);
        ui.error = Sprache.t('Das Sieger-Bild konnte nicht erstellt werden.');
        redraw();
      });
    });
  }

  function show(main, entry, redraw) {
    const fresh = main.dataset.view !== 'old';
    last = entry.id;
    main.dataset.view = 'old';
    main.classList.remove('crowded');
    const again = () => show(main, entry, redraw);
    const tabs = tabsFor(entry, null, true);
    const [, content] = tabs[ui.tab] || tabs[0];
    const back = button('cup-quiet cup-old-back', Sprache.t('‹ Frühere'), () => close(redraw));
    const alert = ui.error ? node('p', 'cup-alert', ui.error) : null;
    if (alert) alert.setAttribute('role', 'alert');
    const remove = button('cup-old-delete', Sprache.t('Turnier löschen'),
      () => TournamentMenu.removeEarlier(entry, () => { last = 0; close(redraw) }));
    main.replaceChildren(...[back, head(entry), tabBar(tabs, ui.tab, (i) => { ui.tab = i; ui.error = ''; again() }),
      node('div', 'cup-content' + (entry.state.players.length > 6 ? ' many' : ''), ...content()),
      shareButton(entry, redraw), alert, remove].filter(Boolean));
    fit(main);
    if (fresh) { main.scrollTop = 0; back.focus({ preventScroll: true }) }
  }

  window.TournamentEarlier = { list, listed, remember, refocus, opened, show };
})();
