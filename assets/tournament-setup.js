// SPDX-License-Identifier: AGPL-3.0-or-later
/* /turnier without a tournament: the players, the game type behind one line, start. Every entry is stored
   at once and survives a reload. Names and the title only ever as text. */
(() => {
  'use strict';
  const Store = TournamentStore, { LIMITS, FORMATS, CUTS, STARTS, OUTS, isName, isInt } = Tournament.core;
  const SLOT = 'od-tournament-draft-v1', GAME_SLOT = 'od-spiel-v1-x01-tournament';
  const WIDE = '(min-width:1000px) and (min-height:900px)';
  const DEFAULTS = { names: [], title: '', format: 'league', legsToWin: 2, cut: 4, thirdPlace: false, boards: 1, drawn: false,
    start: STARTS[0], out: OUTS[0], finalLegs: 0 };   // 0: the final is as long as the other matches
  const { formatName } = TournamentView;

  const unreadableNotice = () => Sprache.t('Das gespeicherte Turnier ist nicht lesbar. Beim Start wird es ersetzt.');

  const outName = (out) => ({ double: 'Double', single: 'Single' })[out];

  let draft = DEFAULTS, view = null, overlay = null;
  let sheetAlert = null;   // the message line of the game type while it is open
  let closeSheet = null;   // closes the game type while it is open
  let unstored = false;    // the browser refused the draft: the one in the page is the newer one

  const warn = (e) => console.warn('TournamentSetup: ' + ((e && e.name) || 'storage error'));
  const tidy = (text) => text.replace(/\s+/g, ' ').trim();
  // Upper case first, so that two spellings of one capital form count as one name
  const fold = (name) => name.normalize('NFC').toLocaleUpperCase('de').toLocaleLowerCase('de');
  const sameName = (a, b) => fold(a) === fold(b);
  // What the kernel takes in a name, character by character; white space becomes a plain space
  const printable = (text) => [...text.replace(/\s/g, ' ')].filter((c) => c === ' ' || isName(c)).join('');

  // Why a name cannot join the list, or '' when it can
  function refusal(name, names) {
    if (!name) return Sprache.t('Bitte einen Namen eingeben.');
    if ([...name].length > LIMITS.maxName) return Sprache.t('Der Name ist zu lang. Höchstens {n} Zeichen.', { n: LIMITS.maxName });
    if (!isName(name)) return Sprache.t('Dieser Name enthält Zeichen, die nicht gehen.');
    if (names.some((other) => sameName(other, name))) return Sprache.t('{name} steht schon in der Liste.', { name });
    if (names.length >= LIMITS.maxPlayers) return Sprache.t('Mehr als {n} Spieler gehen nicht.', { n: LIMITS.maxPlayers });
    return '';
  }

  // Whatever is stored, only values the setup itself can produce come back
  function clean(raw) {
    const from = raw && typeof raw === 'object' ? raw : {};
    const names = [].concat(from.names || []).reduce((list, entry) => {
      const name = typeof entry === 'string' ? tidy(entry) : '';
      return refusal(name, list) ? list : list.concat(name);
    }, []);
    const number = (value, max, fallback) => (isInt(value, 1, max) ? value : fallback);
    return {
      names, title: isName(from.title) ? from.title : '',
      format: FORMATS.includes(from.format) ? from.format : DEFAULTS.format,
      legsToWin: number(from.legsToWin, LIMITS.maxLegs, DEFAULTS.legsToWin),
      start: STARTS.includes(from.start) ? from.start : DEFAULTS.start,
      out: OUTS.includes(from.out) ? from.out : DEFAULTS.out,
      finalLegs: number(from.finalLegs, LIMITS.maxLegs, DEFAULTS.finalLegs),
      cut: CUTS.includes(from.cut) ? from.cut : DEFAULTS.cut,
      thirdPlace: from.thirdPlace === true,
      boards: number(from.boards, LIMITS.maxBoards, DEFAULTS.boards),
      // A list that lost a name on the way is no longer the one that was drawn
      drawn: from.drawn === true && names.length >= LIMITS.minPlayers && names.length === [].concat(from.names).length,
    };
  }

  function read() {
    try { return clean(JSON.parse(localStorage.getItem(SLOT))) } catch (e) { warn(e); return clean(null) }
  }
  function change(patch) {
    draft = { ...draft, ...patch };
    try {
      localStorage.setItem(SLOT, JSON.stringify(draft));
      unstored = false;
      if (sheetAlert) sheetAlert.textContent = '';
    } catch (e) { warn(e); unstored = true; say(Sprache.t('Speichern nicht möglich. Speicher voll oder gesperrt.')) }
  }

  // Cuts the number of players allows; with too few players to start, the smallest one stands for all
  const cutsFor = (players) => CUTS.filter((cut) => cut === CUTS[0] || cut <= players);
  const cutOf = (d) => (cutsFor(d.names.length).includes(d.cut) ? d.cut : cutsFor(d.names.length).pop());
  // A match for place 3 is only thrown with two semi-finals that both have a loser
  const thirdPossible = (d) => d.format !== 'league' && (d.format === 'knockout' ? d.names.length : cutOf(d)) >= 4;

  function options(d) {
    return { names: d.names, format: d.format, legsToWin: d.legsToWin, cut: cutOf(d),
      thirdPlace: thirdPossible(d) && d.thirdPlace, boards: d.boards, start: d.start, out: d.out, finalLegs: finalOf(d) };
  }
  const finalOf = (d) => d.finalLegs || d.legsToWin;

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
  // While the game type is open the page behind it is out of reach, so the sentence goes into the dialog.
  // With nothing else to say the line of the page keeps its notice.
  function say(text) {
    if (sheetAlert) { sheetAlert.textContent = text; return }
    const next = text || view.notice;
    if (view.alert.textContent !== next) view.alert.textContent = next;
  }

  // ---------- The page ----------

  function summary() {
    const final = finalOf(draft);
    return [formatName(draft.format), String(draft.start), draft.out === 'single' ? 'Single Out' : null,
      Sprache.t('{n} LEGS ZUM SIEG', { n: draft.legsToWin }),
      draft.format !== 'league' && final !== draft.legsToWin ? Sprache.t('FINALE {n}', { n: final }) : null,
    ].filter(Boolean).join(' · ');
  }

  function countLine() {
    const players = draft.names.length;
    if (players < LIMITS.minPlayers) return [Sprache.t('Mindestens {n} Spieler eintragen', { n: LIMITS.minPlayers })];
    const games = Tournament.gameCount(Tournament.create(options(draft)));
    // The figures stand out in the line; the split keeps them at the odd positions
    return Sprache.t('{n} SPIELER · {m} SPIELE', { n: players, m: games }).split(/(\d+)/)
      .map((part, i) => (i % 2 ? node('i', '', part) : part));
  }

  function remove(name) {
    const at = draft.names.indexOf(name);
    say('');
    change({ names: draft.names.filter((other) => other !== name), drawn: false });
    update();
    const next = view.names.querySelectorAll('button');
    (next[Math.min(at, next.length - 1)] || view.input).focus();
  }

  function chip(name, at) {
    const cross = button('cup-remove', '×', () => remove(name));
    cross.setAttribute('aria-label', Sprache.t('{name} entfernen', { name }));
    cross.dataset.repeat = 'name';   // the next name moves under the pointer and can go at once
    return node('div', 'cup-chip', draft.drawn ? node('i', 'cup-nums', String(at + 1)) : null, node('span', '', name), cross);
  }

  // The list in a new random order; the card below shows who it pairs first
  function drawOrder() {
    say('');
    change({ names: Tournament.shuffle(draft.names, Math.random), drawn: true });
    update();
  }

  // Computed from the draft on every change, so it is always the round the start will make
  function roundCard() {
    if (!draft.drawn) return [];
    const alone = draft.format === 'knockout' ? Sprache.t('Freilos') : Sprache.t('setzt aus');
    const pairs = Tournament.firstRound(options(draft)).map(([first, second]) => node('div', 'cup-round-pair',
      node('span', '', first), node('i', '', '–'), node('span', second === null ? 'cup-alone' : '', second ?? alone)));
    return [node('h2', 'cup-round-title', Sprache.t('Erste Runde · ausgelost')), ...pairs];
  }

  // Redraws what follows from the draft; the input keeps its text and focus
  function update() {
    view.names.replaceChildren(...draft.names.map(chip));
    view.draw.hidden = draft.names.length < LIMITS.minPlayers;
    view.draw.textContent = draft.drawn ? Sprache.t('NEU AUSLOSEN') : Sprache.t('AUSLOSEN');
    view.round.replaceChildren(...roundCard());
    view.summary.textContent = summary();
    // A live region: rewriting the same words would have them read out again
    const count = countLine();
    if (view.count.textContent !== count.map((part) => part.textContent ?? part).join('')) view.count.replaceChildren(...count);
    view.start.disabled = draft.names.length < LIMITS.minPlayers;
    view.main.classList.toggle('crowded', draft.names.length > 8);
    fade();
  }
  // A list that goes on below the bar fades out there
  function fade() {
    view.scroll.classList.remove('rolls');
    view.scroll.classList.toggle('rolls', view.scroll.scrollHeight > view.scroll.clientHeight + 1);
  }

  function add(event) {
    event.preventDefault();
    const name = tidy(view.input.value), why = refusal(name, draft.names);
    say(why);
    view.input.focus();
    if (why) return;
    view.input.value = '';
    change({ names: draft.names.concat(name), drawn: false });
    update();
    const last = view.names.querySelectorAll('.cup-chip');
    if (last.length && last[last.length - 1].scrollIntoView) last[last.length - 1].scrollIntoView({ block: 'nearest' });
  }

  // The start stays in reach below a long list, the line above it may be scrolled away
  function stopStart(text) {
    say(text);
    if (view.alert.scrollIntoView) view.alert.scrollIntoView({ block: 'nearest' });
  }

  function start() {
    if (draft.names.length < LIMITS.minPlayers) return;
    // Another tab may have started one meanwhile: it is shown, not overwritten
    if (Store.load()) return view.done();
    // One that became unreadable meanwhile is only replaced after the notice was on the screen
    if (Store.unreadable() && !view.notice) { view.notice = unreadableNotice(); return stopStart('') }
    const state = Tournament.create(options(draft));
    if (!Store.save({ state, stats: {}, title: draft.title })) return stopStart(Sprache.t('Speichern nicht möglich. Speicher voll oder gesperrt.'));
    // The stored running match of an earlier tournament has the same match ids
    try { localStorage.removeItem(GAME_SLOT); localStorage.removeItem(SLOT) } catch (e) { warn(e) }
    // The next setup starts afresh
    const { done } = view;
    view = null;
    unstored = false;
    done();
  }

  // On the board the line stands beside the players, otherwise in the bar so that a long list never hides it
  function place() {
    if (!view) return;
    const wide = matchMedia(WIDE).matches;
    if (wide !== view.wide) {
      view.wide = wide;
      if (wide) view.columns.append(view.short, view.round);
      else {
        view.foot.prepend(view.short);
        view.players.append(view.round);
      }
    }
    fade();
  }

  // The two tabs above the setup: a new tournament, or the earlier ones
  function tabs() {
    const bar = node('nav', 'cup-tabs cup-setup-tabs', ...[[false, Sprache.t('NEUES TURNIER')], [true, Sprache.t('FRÜHERE')]]
      .map(([earlier, name]) => {
        const el = button('', name, () => { say(''); TournamentEarlier.remember(earlier); choose(earlier) });
        el.setAttribute('role', 'tab');
        return el;
      }));
    bar.setAttribute('role', 'tablist');
    return bar;
  }
  // The setup stays as it is behind the list: a half typed name is still there afterwards
  function choose(earlier) {
    view.tabs.querySelectorAll('button').forEach((el, i) => {
      const on = (i === 1) === earlier;
      el.className = on ? 'on' : '';
      el.setAttribute('aria-selected', String(on));
    });
    view.middle.hidden = view.foot.hidden = earlier;
    view.earlier.hidden = !earlier;
    refresh();
    fade();
  }
  // Read again each time: another tab may have added or removed one
  function refresh() {
    if (view && !view.earlier.hidden) view.earlier.replaceChildren(TournamentEarlier.list(view.done));
  }

  // notice: what the page has to say about the tournament that just left; the next action takes it away
  function show(main, done, notice = '') {
    // What the browser did not take lasts in the page, and so does a half typed name
    if (!unstored) draft = read();
    const input = node('input', 'cup-input');
    input.value = view ? view.input.value : '';
    input.type = 'text';
    input.autocomplete = 'off';
    input.enterKeyHint = 'done';
    input.placeholder = Sprache.t('Name eingeben');
    input.setAttribute('aria-label', Sprache.t('Name eingeben'));
    const form = node('form', 'cup-new', input, node('button', 'cup-add', Sprache.t('DAZU')));
    form.onsubmit = add;
    const alert = node('p', 'cup-alert');
    alert.setAttribute('role', 'alert');
    const names = node('div', 'cup-names');
    const shuffle = button('cup-quiet cup-draw', '', drawOrder);
    const round = node('div', 'cup-round');
    round.setAttribute('aria-live', 'polite');
    const players = node('div', 'cup-players', form, alert, shuffle, names);
    const columns = node('div', 'cup-columns', players);
    // The tab says it; the heading stays for screen readers
    const middle = node('div', 'cup-middle', node('h1', 'cup-hidden', Sprache.t('TURNIER ANLEGEN')), columns);
    const earlier = node('div', 'cup-middle cup-earlier');
    const scroll = node('div', 'cup-scroll', middle, earlier);
    const line = node('p', 'cup-summary');
    const short = node('div', 'cup-short', line, button('cup-change', Sprache.t('ÄNDERN'), settings));
    const count = node('p', 'cup-count');
    count.setAttribute('aria-live', 'polite');
    count.setAttribute('aria-atomic', 'true');
    const go = button('cup-go', Sprache.t('TURNIER STARTEN'), start);
    const foot = node('div', 'cup-foot', count, go);
    const lasting = Store.unreadable() ? unreadableNotice() : '';
    view = { main, done, input, alert, notice: lasting, tabs: tabs(), middle, earlier, names, draw: shuffle, round, players, columns, scroll, summary: line, short, count, start: go, foot, wide: null };
    main.replaceChildren(view.tabs, scroll, foot);
    say(notice);
    update();
    place();
    choose(TournamentEarlier.listed());
    TournamentEarlier.refocus(view.earlier);
  }

  // ---------- The game type ----------

  function field(label, control, className) {
    return node('div', 'cup-field' + (className ? ' ' + className : ''), node('span', 'k', label), control);
  }

  function choices(sheet, key, label, entries, current, patch) {
    const group = node('div', 'cup-seg', ...entries.map(([value, text]) => {
      const el = button('', text, () => set(sheet, patch(value), key + value));
      el.setAttribute('aria-pressed', String(value === current));
      el.dataset.repeat = 'sheet';
      sheet.controls[key + value] = el;
      return el;
    }));
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    return group;
  }

  function stepper(sheet, key, value, max, lessLabel, moreLabel) {
    const step = (by, sign, label) => {
      const el = button('', sign, () => set(sheet, { [key]: value + by }, key + sign));
      el.setAttribute('aria-label', label);
      el.disabled = value + by < 1 || value + by > max;
      el.dataset.repeat = 'sheet';
      sheet.controls[key + sign] = el;
      return el;
    };
    return node('div', 'cup-step', step(-1, '−', lessLabel), node('b', '', String(value)), step(1, '+', moreLabel));
  }

  function draw(sheet) {
    sheet.controls = {};
    const players = draft.names.length;
    const rows = [
      field(Sprache.t('Format'), choices(sheet, 'format', Sprache.t('Format'), FORMATS.map((f) => [f, formatName(f)]),
        draft.format, (format) => ({ format })), 'wide'),
      field(Sprache.t('Punkte'), choices(sheet, 'start', Sprache.t('Punkte'), STARTS.map((n) => [n, String(n)]),
        draft.start, (start) => ({ start }))),
      field(Sprache.t('Out'), choices(sheet, 'out', Sprache.t('Out'), OUTS.map((o) => [o, outName(o)]), draft.out, (out) => ({ out }))),
      field(Sprache.t('Legs zum Sieg'), stepper(sheet, 'legsToWin', draft.legsToWin, LIMITS.maxLegs,
        Sprache.t('Weniger Legs'), Sprache.t('Mehr Legs'))),
    ];
    if (draft.format !== 'league') {
      rows.push(field(Sprache.t('Legs im Finale'), stepper(sheet, 'finalLegs', finalOf(draft), LIMITS.maxLegs,
        Sprache.t('Weniger Legs im Finale'), Sprache.t('Mehr Legs im Finale'))));
    }
    if (draft.format === 'league-knockout') {
      rows.push(field(Sprache.t('Kommen weiter'), choices(sheet, 'cut', Sprache.t('Kommen weiter'),
        cutsFor(players).map((cut) => [cut, String(cut)]), cutOf(draft), (cut) => ({ cut }))));
    }
    if (thirdPossible(draft)) {
      rows.push(field(Sprache.t('Spiel um Platz 3'), choices(sheet, 'third', Sprache.t('Spiel um Platz 3'),
        [[false, Sprache.t('Nein')], [true, Sprache.t('Ja')]], draft.thirdPlace, (thirdPlace) => ({ thirdPlace }))));
    }
    rows.push(field(Sprache.t('Boards'), stepper(sheet, 'boards', draft.boards, LIMITS.maxBoards,
      Sprache.t('Weniger Boards'), Sprache.t('Mehr Boards'))));
    sheet.values.replaceChildren(...rows);
  }

  function set(sheet, patch, key) {
    change(patch);
    draw(sheet);
    update();
    // A step that reached its end is disabled: the focus moves to the opposite one
    const target = sheet.controls[key];
    const other = target && target.disabled ? sheet.controls[key.slice(0, -1) + (key.endsWith('+') ? '−' : '+')] : target;
    if (other) other.focus({ preventScroll: true });
  }

  function titleField() {
    const input = node('input', 'cup-input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.maxLength = LIMITS.maxName;
    input.value = draft.title;
    input.placeholder = Sprache.t('Turniername (freiwillig)');
    input.setAttribute('aria-label', Sprache.t('Turniername'));
    input.oninput = () => {
      const typed = printable(input.value);
      if (typed !== input.value) input.value = typed;
      change({ title: tidy(typed) });
    };
    return input;
  }

  function settings() {
    overlay = node('div', 'schleier');
    overlay.id = 'cupDialog';
    overlay.setAttribute('data-t-aus', '');
    const close = () => { sheetAlert = closeSheet = null; Dialog.schliessen(overlay, { entfernen: true }) };
    closeSheet = close;
    const heading = node('h2', '', Sprache.t('Spielart'));
    heading.id = 'cupDialogTitle';
    const cross = button('zu', '×', close);
    cross.setAttribute('aria-label', Sprache.t('Schließen'));
    const sheet = { values: node('div', 'cup-values'), controls: {} };
    sheetAlert = node('p', 'cup-alert');
    sheetAlert.setAttribute('role', 'alert');
    const box = node('div', 'dialog cup-sheet', node('div', 'titel kurz', heading, cross),
      node('div', 'inhalt', sheetAlert, sheet.values, titleField(), button('wf-leise', Sprache.t('FERTIG'), close)));
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-labelledby', heading.id);
    overlay.append(box);
    draw(sheet);
    // Otherwise a mouse user starts in the optional name field at the bottom
    sheet.controls['format' + draft.format].autofocus = true;
    Dialog.oeffnen(overlay);
  }

  // The page under the open game type changed: it goes
  const dismiss = () => { if (closeSheet) closeSheet() };

  window.TournamentSetup = { show, place, refresh, dismiss, tidy, sameName };
})();
