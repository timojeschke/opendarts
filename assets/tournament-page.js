// SPDX-License-Identifier: AGPL-3.0-or-later
/* /turnier: the running tournament on one device. Draws from the stored state; names only ever as text.
   Without a tournament tournament-setup.js takes over; the dialogs of the menu button are in
   tournament-menu.js, the picture of the finished tournament in tournament-winner.js. */
(() => {
  'use strict';
  const View = TournamentView, Store = TournamentStore, Winner = TournamentWinner;
  const main = document.getElementById('cup'), menuButton = document.getElementById('cupMenu');
  // How many table rows fit, and how many of them are the top of the table (sizes as in tournament-page.css)
  const SIZES = [['(min-width:1000px) and (min-height:900px)', { max: 7, top: 6 }], ['(max-width:599px)', { max: 6, top: 5 }]];
  const ui = { tab: 0, all: false, error: '' };
  let running = false;   // a tournament is being played: the screen stays on
  let shown = null;      // the tournament on the page, so that the menu removes no other one

  function node(tag, className, ...children) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.append(...children.filter((c) => c !== null && c !== undefined && c !== ''));
    return el;
  }
  function button(className, label, onclick) {
    const el = node('button', className, label);
    el.type = 'button';
    el.onclick = onclick;
    return el;
  }
  // A closing number stays with its word ("place 3")
  const label = (text) => node('div', 'k', text.replace(/ (?=\d+$)/, '\u00a0'));

  function open(matchId) {
    location.href = Store.address('x01', '?turnier=' + encodeURIComponent(matchId));   // nosemgrep: javascript.browser.security.js-open-redirect-from-function -- fixed path of this app, the match id is only an encoded query value
  }

  function startMatch() {
    const cup = Store.load();
    const proposal = cup && Tournament.nextMatches(cup.state)[0];
    if (!proposal) return render();
    const state = Tournament.start(cup.state, proposal, Date.now());
    if (Store.save({ ...cup, state })) return open(proposal.matchId);
    ui.error = Sprache.t('Speichern nicht möglich. Speicher voll oder gesperrt.');
    render();
  }

  const startButton = (card) => card.running
    ? button('cup-go', Sprache.t('WEITERSPIELEN'), () => open(card.matchId))
    : button('cup-go', Sprache.t('SPIEL STARTEN'), startMatch);

  // Names side by side, on two lines when they are long; each one ends in an ellipsis on its own.
  // A dash stays behind the first name, so that no line starts with it.
  function pairLine(parts, separator) {
    return node('div', 'cup-line', ...parts.map((part, i) => (separator === '–'
      ? node('b', 'cup-part', node('span', 'cup-fit', part), i < parts.length - 1 ? node('i', '', separator) : null)
      : node('b', 'cup-fit', i ? node('i', '', separator + ' ') : null, part))));
  }
  function info(title, parts) {
    return parts ? node('div', '', label(title), pairLine(parts, '–')) : null;
  }

  function nextCard(card) {
    const [first, second] = card.names;
    return node('section', 'cup-card', label(card.title),
      node('div', 'cup-pair', node('div', 'cup-name', first), node('div', 'cup-against', Sprache.t('gegen')), node('div', 'cup-name', second)),
      startButton(card),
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

  // ---------- Tables ----------

  function row(cells, tag = 'td') {
    return node('tr', '', ...cells.map(([className, text]) => node(tag, className, ...[].concat(text))));
  }
  function grid(head, rows) {
    return node('table', 'cup-table', node('thead', '', row(head, 'th')), node('tbody', '', ...rows));
  }

  function tableTab(state, card) {
    const size = (SIZES.find(([query]) => matchMedia(query).matches) || [null, { max: 8, top: 6 }])[1];
    const all = View.table(state), current = card ? state.matches.find((m) => m.id === card.matchId).players : [];
    const shown = ui.all ? { rows: all, cut: false } : View.shownRows(all, size.max, size.top, current);
    const rows = shown.rows.map((r) => row([['pz' + (r.place < 4 && !r.left ? ' top' : ''), String(r.place)],
      ['nm', [node('span', 'cup-fit', r.name), r.left ? node('span', 'cup-gone', Sprache.t('gegangen')) : null]], ['ne', r.diff], ['pt', r.points]]));
    const table = grid([['pz', ''], ['nm', Sprache.t('Name')], ['ne', Sprache.t('Diff.')], ['pt', Sprache.t('Punkte')]], rows);
    if (!shown.cut) return [table];
    return [table, button('cup-all', Sprache.t('Alle {n} ansehen', { n: all.length }), () => { ui.all = true; render() })];
  }

  function gamesTab(state) {
    return View.gameGroups(state).map((group) => node('div', 'cup-group', label(group.title), ...group.rows.map((game) =>
      node('div', 'cup-game' + (game.running ? ' now' : ''), pairLine(game.names, '–'), node('b', '', game.result)))));
  }

  function statisticsTab(cup) {
    const { rows, hasMax } = View.statistics(cup);
    const columns = (name, high, max) => [['nm', name], ['ne', high]].concat(hasMax ? [['pt', max]] : []);
    return [grid(columns(Sprache.t('Name'), Sprache.t('Finish'), Sprache.t('180er')), rows.map((r) => row(columns(r.name, r.high, r.max180))))];
  }

  // ---------- Bracket ----------

  function matchBox(match) {
    return node('div', 'cup-match' + (match.current ? ' now' : ''), ...match.sides.map((s) =>
      node('div', s.isWinner || (match.current && match.open) ? 'win' : '', node('span', 'cup-fit', s.name),
        node('b', '', s.legs === null ? '' : String(s.legs)))));
  }

  function roundTab(state, card) {
    const tree = View.bracket(state, card && card.matchId);
    const shown = tree.rounds.slice(tree.current, tree.current + 2);
    if (tree.third && tree.current + 2 >= tree.rounds.length) shown.push(tree.third);
    return [node('div', 'cup-rounds', ...shown.map((round) => node('div', '', label(round.title), ...round.matches.map(matchBox))))];
  }

  function treeTab(state, card) {
    const tree = View.bracket(state, card && card.matchId);
    const columns = tree.rounds.map((round) => node('div', 'cup-column', label(round.title),
      ...round.matches.map((m) => node('div', 'cup-slot', matchBox(m)))));
    columns[columns.length - 1].classList.add('last');
    // Fixed places: the third-place box would otherwise push a column into a new row.
    columns.forEach((column, i) => { column.style.gridColumn = String(i + 1); });
    const third = tree.third && node('div', 'cup-third', label(tree.third.title), matchBox(tree.third.matches[0]));
    const el = node('div', 'cup-tree', ...columns, third);
    el.style.setProperty('--columns', String(columns.length));
    return [el];
  }

  // ---------- Page ----------

  function tabsFor(cup, card) {
    const { state } = cup;
    const last = [Sprache.t('STATISTIK'), () => statisticsTab(cup)];
    if (state.matches.some((m) => m.stage === 'knockout')) {
      return [[Sprache.t('RUNDE'), () => roundTab(state, card)], [Sprache.t('BAUM'), () => treeTab(state, card), true], last];
    }
    return [[Sprache.t('TABELLE'), () => tableTab(state, card)], [Sprache.t('SPIELE'), () => gamesTab(state)], last];
  }

  function tabBar(tabs) {
    const bar = node('nav', 'cup-tabs', ...tabs.map(([name], i) => {
      const el = button(i === ui.tab ? 'on' : '', name, () => { clearError(); ui.tab = i; ui.all = false; render() });
      el.setAttribute('role', 'tab');
      el.setAttribute('aria-selected', String(i === ui.tab));
      return el;
    }));
    bar.setAttribute('role', 'tablist');
    return bar;
  }

  // Under a full-width view: the next match in one line with its button
  function bar(card) {
    if (!card) return null;
    return node('section', 'cup-bar', node('div', '', label(card.running ? Sprache.t('Läuft gerade') : Sprache.t('Nächstes Spiel')),
      pairLine(card.names, Sprache.t('gegen'))), startButton(card));
  }

  // Long names get smaller; what still does not fit at the smallest size ends in an ellipsis (CSS)
  function fit() {
    for (const el of main.querySelectorAll('.cup-name,.cup-fit')) {
      el.style.fontSize = '';
      const floor = parseFloat(getComputedStyle(el).getPropertyValue('--floor'));
      let size = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollWidth > el.clientWidth && size > floor) el.style.fontSize = (size -= 2) + 'px';
    }
  }

  // Another tournament starts at the first tab again; error: why the menu changed nothing
  function restart(error = '') {
    Object.assign(ui, { tab: 0, all: false, error });
    render();
    if (error) main.scrollTop = 0;
  }

  function render() {
    const cup = shown = Store.load();
    menuButton.hidden = !cup;
    running = !!cup && !Tournament.isOver(cup.state);
    if (!cup) {
      main.dataset.view = 'setup';
      return TournamentSetup.show(main, restart);
    }
    main.classList.remove('crowded');
    const { state } = cup, over = !running, card = over ? null : View.card(state);
    const tabs = tabsFor(cup, card);
    const [, content, wide] = tabs[ui.tab] || tabs[0];
    const full = !!wide || ui.all;
    const top = over ? endCard(cup) : card ? nextCard(card) : waitingCard();
    const body = node('div', 'cup-content' + (state.players.length > 6 ? ' many' : ''), ...content());
    const alert = ui.error ? node('p', 'cup-alert', ui.error) : null;
    if (alert) alert.setAttribute('role', 'alert');
    main.dataset.view = full ? 'full' : 'split';
    const parts = full ? [tabBar(tabs), body, over ? top : bar(card)] : [top, node('section', 'cup-side', tabBar(tabs), body)];
    main.replaceChildren(...[alert].concat(parts).filter(Boolean));
    fit();
  }

  // A write of another tab: the setup is only replaced by a tournament, a half typed name stays
  function storageChanged({ key }) {
    if (key !== null && key !== Store.SLOT) return;
    if (main.dataset.view === 'setup' && !Store.load()) return;
    clearError();
    render();
  }

  menuButton.onclick = () => { clearError(); TournamentMenu.open(restart, shown) };
  // Back from a match (history cache), a change in another tab, another size
  window.addEventListener('pageshow', (e) => { if (!e.persisted) return; clearError(); render() });
  window.addEventListener('storage', storageChanged);
  // The setup is not rebuilt: the on-screen keyboard resizes the window while a name is typed
  window.addEventListener('resize', () => (main.dataset.view === 'setup' ? TournamentSetup.place() : render()));
  if (document.fonts) document.fonts.ready.then(fit);
  // Installed web app on iOS and iPadOS: class for the spacing below the status bar (tournament-page.css)
  if (typeof navigator !== 'undefined' && navigator.standalone === true) document.documentElement.classList.add('web-app');
  if (window.ScreenWake) ScreenWake.start(() => ({ laeuft: running, wuerfe: '' }));
  render();
})();
