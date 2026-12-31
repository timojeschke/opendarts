// SPDX-License-Identifier: AGPL-3.0-or-later
/* /turnier without a tournament: the players, the game type behind one line, start. Every entry is stored
   at once and survives a reload. Names and the title only ever as text. */
(() => {
  'use strict';
  const Store = TournamentStore, { LIMITS, FORMATS, CUTS, isName, isInt } = Tournament.core;
  const SLOT = 'od-tournament-draft-v1', GAME_SLOT = 'od-spiel-v1-x01-tournament';
  const WIDE = '(min-width:1000px) and (min-height:900px)', POINTS = '501';
  const DEFAULTS = { names: [], title: '', format: 'league', legsToWin: 2, cut: 4, thirdPlace: false, boards: 1 };
  const formatName = (format) =>
    ({ league: Sprache.t('Liga'), knockout: Sprache.t('K.-o.'), 'league-knockout': Sprache.t('Liga + K.-o.') })[format];

  const unreadableNotice = () => Sprache.t('Das gespeicherte Turnier ist nicht lesbar. Beim Start wird es ersetzt.');

  let draft = DEFAULTS, view = null, overlay = null;
  let sheetAlert = null;   // the message line of the game type while it is open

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
      cut: CUTS.includes(from.cut) ? from.cut : DEFAULTS.cut,
      thirdPlace: from.thirdPlace === true,
      boards: number(from.boards, LIMITS.maxBoards, DEFAULTS.boards),
    };
  }

  function read() {
    try { return clean(JSON.parse(localStorage.getItem(SLOT))) } catch (e) { warn(e); return clean(null) }
  }
  function change(patch) {
    draft = { ...draft, ...patch };
    try {
      localStorage.setItem(SLOT, JSON.stringify(draft));
      if (sheetAlert) sheetAlert.textContent = '';
    } catch (e) { warn(e); say(Sprache.t('Speichern nicht möglich. Speicher voll oder gesperrt.')) }
  }

  // Cuts the number of players allows; with too few players to start, the smallest one stands for all
  const cutsFor = (players) => CUTS.filter((cut) => cut === CUTS[0] || cut <= players);
  const cutOf = (d) => (cutsFor(d.names.length).includes(d.cut) ? d.cut : cutsFor(d.names.length).pop());
  // A match for place 3 is only thrown with two semi-finals that both have a loser
  const thirdPossible = (d) => d.format !== 'league' && (d.format === 'knockout' ? d.names.length : cutOf(d)) >= 4;

  function options(d) {
    return { names: d.names, format: d.format, legsToWin: d.legsToWin, cut: cutOf(d),
      thirdPlace: thirdPossible(d) && d.thirdPlace, boards: d.boards };
  }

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
    return [formatName(draft.format), POINTS, Sprache.t('{n} LEGS ZUM SIEG', { n: draft.legsToWin })].join(' · ');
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
    change({ names: draft.names.filter((other) => other !== name) });
    update();
    const next = view.names.querySelectorAll('button');
    (next[Math.min(at, next.length - 1)] || view.input).focus();
  }

  function chip(name) {
    const cross = button('cup-remove', '×', () => remove(name));
    cross.setAttribute('aria-label', Sprache.t('{name} entfernen', { name }));
    return node('div', 'cup-chip', node('span', '', name), cross);
  }

  // Redraws what follows from the draft; the input keeps its text and focus
  function update() {
    view.names.replaceChildren(...draft.names.map(chip));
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
    change({ names: draft.names.concat(name) });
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
    view.done();
  }

  // On the board the line stands beside the players, otherwise in the bar so that a long list never hides it
  function place() {
    if (!view) return;
    const wide = matchMedia(WIDE).matches;
    if (wide !== view.wide) {
      view.wide = wide;
      if (wide) view.columns.append(view.short); else view.foot.prepend(view.short);
    }
    fade();
  }

  function show(main, done) {
    draft = read();
    const input = node('input', 'cup-input');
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
    const columns = node('div', 'cup-columns', node('div', 'cup-players', form, alert, names));
    const scroll = node('div', 'cup-scroll', node('div', 'cup-middle', node('h1', '', Sprache.t('TURNIER ANLEGEN')), columns));
    const line = node('p', 'cup-summary');
    const short = node('div', 'cup-short', line, button('cup-change', Sprache.t('ÄNDERN'), settings));
    const count = node('p', 'cup-count');
    count.setAttribute('aria-live', 'polite');
    count.setAttribute('aria-atomic', 'true');
    const go = button('cup-go', Sprache.t('TURNIER STARTEN'), start);
    const foot = node('div', 'cup-foot', count, go);
    const notice = Store.unreadable() ? unreadableNotice() : '';
    view = { main, done, input, alert, notice, names, columns, scroll, summary: line, short, count, start: go, foot, wide: null };
    main.replaceChildren(scroll, foot);
    say('');
    update();
    place();
  }

  // ---------- The game type ----------

  function field(label, control, className) {
    return node('div', 'cup-field' + (className ? ' ' + className : ''), node('span', 'k', label), control);
  }

  function choices(sheet, key, label, entries, current, patch) {
    const group = node('div', 'cup-seg', ...entries.map(([value, text]) => {
      const el = button('', text, () => set(sheet, patch(value), key + value));
      el.setAttribute('aria-pressed', String(value === current));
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
      field(Sprache.t('Legs zum Sieg'), stepper(sheet, 'legsToWin', draft.legsToWin, LIMITS.maxLegs,
        Sprache.t('Weniger Legs'), Sprache.t('Mehr Legs'))),
    ];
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
    rows.push(field(Sprache.t('Spiel'), node('b', 'cup-fixed', POINTS)));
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
    input.placeholder = Sprache.t('freiwillig');
    input.setAttribute('aria-label', Sprache.t('Turniername'));
    input.oninput = () => {
      const typed = printable(input.value);
      if (typed !== input.value) input.value = typed;
      change({ title: tidy(typed) });
    };
    return field(Sprache.t('Turniername'), input, 'wide');
  }

  function settings() {
    overlay = node('div', 'schleier');
    overlay.id = 'cupDialog';
    overlay.setAttribute('data-t-aus', '');
    const close = () => { sheetAlert = null; Dialog.schliessen(overlay, { entfernen: true }) };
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

  window.TournamentSetup = { show, place, tidy, sameName };
})();
