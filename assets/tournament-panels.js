// SPDX-License-Identifier: AGPL-3.0-or-later
/* What the page of a tournament is made of: tables, games, bracket and their tabs. Used for the running
   tournament (tournament-page.js) and for an earlier one (tournament-earlier.js). Names only ever as text. */
(() => {
  'use strict';
  const View = TournamentView;
  // How many table rows fit, and how many of them are the top of the table (sizes as in tournament-page.css)
  const SIZES = [['(min-width:1000px) and (min-height:900px)', { max: 7, top: 6 }], ['(max-width:599px)', { max: 6, top: 5 }]];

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

  // Names side by side, on two lines when they are long; each one ends in an ellipsis on its own.
  // A dash stays behind the first name, so that no line starts with it.
  function pairLine(parts, separator) {
    return node('div', 'cup-line', ...parts.map((part, i) => (separator === '–'
      ? node('b', 'cup-part', node('span', 'cup-fit', part), i < parts.length - 1 ? node('i', '', separator) : null)
      : node('b', 'cup-fit', i ? node('i', '', separator + ' ') : null, part))));
  }

  // ---------- Tables ----------

  function row(cells, tag = 'td') {
    return node('tr', '', ...cells.map(([className, text]) => node(tag, className, ...[].concat(text))));
  }
  function grid(head, rows) {
    return node('table', 'cup-table', node('thead', '', row(head, 'th')), node('tbody', '', ...rows));
  }

  // all: every row; showAll: what the "see all" button does
  function tableTab(state, card, all, showAll) {
    const size = (SIZES.find(([query]) => matchMedia(query).matches) || [null, { max: 8, top: 6 }])[1];
    const list = View.table(state), current = card ? state.matches.find((m) => m.id === card.matchId).players : [];
    const shown = all ? { rows: list, cut: false } : View.shownRows(list, size.max, size.top, current);
    const rows = shown.rows.map((r) => row([['pz' + (r.place < 4 && !r.left ? ' top' : ''), String(r.place)],
      ['nm', [node('span', 'cup-fit', r.name), r.left ? node('span', 'cup-gone', Sprache.t('gegangen')) : null]], ['ne', r.diff], ['pt', r.points]]));
    const table = grid([['pz', ''], ['nm', Sprache.t('Name')], ['ne', Sprache.t('Diff.')], ['pt', Sprache.t('Punkte')]], rows);
    if (!shown.cut) return [table];
    return [table, button('cup-all', Sprache.t('Alle {n} ansehen', { n: list.length }), showAll)];
  }

  function gamesTab(state) {
    return View.gameGroups(state).map((group) => node('div', 'cup-group', label(group.title), ...group.rows.map((game) =>
      node('div', 'cup-game' + (game.running ? ' now' : ''), pairLine(game.names, '–'),
        node('b', '', game.result, game.byHand ? node('span', 'cup-byhand', Sprache.t('von Hand')) : null)))));
  }

  function statisticsTab(cup) {
    const { rows, hasMax } = View.statistics(cup);
    const columns = (name, high, max) => [['nm', name], ['ne', high]].concat(hasMax ? [['pt', max]] : []);
    return [grid(columns(Sprache.t('Name'), Sprache.t('Finish'), Sprache.t('180er')), rows.map((r) => row(columns(node('span', 'cup-fit', r.name), r.high, r.max180))))];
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

  // The tabs of a tournament: [name, content, full width]
  function tabsFor(cup, card, all, showAll) {
    const { state } = cup;
    const last = [Sprache.t('STATISTIK'), () => statisticsTab(cup)];
    if (state.matches.some((m) => m.stage === 'knockout')) {
      return [[Sprache.t('RUNDE'), () => roundTab(state, card)], [Sprache.t('BAUM'), () => treeTab(state, card), true], last];
    }
    return [[Sprache.t('TABELLE'), () => tableTab(state, card, all, showAll)], [Sprache.t('SPIELE'), () => gamesTab(state)], last];
  }

  function tabBar(tabs, current, pick) {
    const bar = node('nav', 'cup-tabs', ...tabs.map(([name], i) => {
      const el = button(i === current ? 'on' : '', name, () => pick(i));
      el.setAttribute('role', 'tab');
      el.setAttribute('aria-selected', String(i === current));
      return el;
    }));
    bar.setAttribute('role', 'tablist');
    return bar;
  }

  // Long names get smaller; what still does not fit at the smallest size breaks into a second line
  function fit(main) {
    for (const el of main.querySelectorAll('.cup-name,.cup-fit')) {
      el.style.fontSize = '';
      el.classList.remove('cup-wrap');
      const floor = parseFloat(getComputedStyle(el).getPropertyValue('--floor'));
      let size = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollWidth > el.clientWidth && size > floor) el.style.fontSize = (size -= 2) + 'px';
      if (el.scrollWidth > el.clientWidth) el.classList.add('cup-wrap');
    }
  }

  window.TournamentPanels = { node, button, label, pairLine, tabsFor, tabBar, fit };
})();
