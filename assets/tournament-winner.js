// SPDX-License-Identifier: AGPL-3.0-or-later
/* The winner picture of a finished tournament: a podium, the highest finish and the most 180s, drawn on a
   canvas in the browser. Nothing is sent anywhere; sharing goes through the share sheet of the device. */
(() => {
  'use strict';
  const View = TournamentView;
  const WIDTH = 1080, HEIGHT = 1350, TOP = 56, SIDE = 64, BOTTOM = 44, INNER = WIDTH - 2 * SIDE;
  const FAMILY = '"Barlow Condensed", "Archivo Narrow", sans-serif', LINE = 1.2, SMALLEST = 24, MAX_NAMES = 3;
  const WHITE = '#f3f2ee', GREY = '#b9b8b2', RED = '#e3242b', LIGHT_RED = '#ff6166';
  // Podium from left to right: place, height of the block, its colour, the number on it
  const STEPS = [
    { place: 2, height: 270, fill: '#1d2025', ink: GREY, number: 150 },
    { place: 1, height: 400, fill: '#2a2e35', ink: LIGHT_RED, number: 230 },
    { place: 3, height: 190, fill: '#1d2025', ink: GREY, number: 150 },
  ];
  const COLUMN_GAP = 16, NAME_GAP = 18, NAME_SIZE = 80, STACKED_SIZE = 56, FIGURE_GAP = 24;

  // The players who share the best value of a column of the statistics, or null while nobody has one
  function best(rows, key) {
    const value = Math.max(0, ...rows.map((row) => Number(row[key]) || 0));
    return value ? { value, names: rows.filter((row) => Number(row[key]) === value).map((row) => row.name) } : null;
  }

  // What the picture shows; now stands in when no match was ever thrown
  function data(cup, now) {
    const places = View.places(cup.state);
    const names = (place) => (places.find((p) => p.place === place) || {}).names || null;
    const { rows } = View.statistics(cup);
    const ended = cup.state.matches.map((m) => m.endedAt).filter((at) => at > 0);
    return {
      title: cup.title || Sprache.t('TURNIER'), endedAt: ended.length ? Math.max(...ended) : now,
      podium: STEPS.map((step) => ({ ...step, names: names(step.place) })).filter((step) => step.place === 1 || step.names),
      finish: best(rows, 'high'), max180: best(rows, 'max180'),
    };
  }

  // More names than fit under each other end in "+ n more"
  function lines(names) {
    if (!names) return ['–'];
    if (names.length <= MAX_NAMES) return names;
    return names.slice(0, MAX_NAMES - 1).concat(Sprache.t('+ {n} weitere', { n: names.length - MAX_NAMES + 1 }));
  }

  const upper = (text) => text.toLocaleUpperCase('de');

  function pen(ctx) {
    const font = (size, spacing) => {
      ctx.font = '400 ' + size + 'px ' + FAMILY;
      ctx.letterSpacing = (spacing || 0) * size + 'px';
    };
    // Largest size up to max at which the text fits the width
    const sizeFor = (text, max, width) => {
      let size = max;
      for (font(size); size > SMALLEST && ctx.measureText(text).width > width; font(size)) size -= 1;
      return size;
    };
    // One line of text centred on x in a line box that starts at top; too long even now: ellipsis
    const write = (text, x, top, style) => {
      const { size, color, spacing, width = INNER, height = size * LINE } = style;
      font(size, spacing);
      let shown = text;
      for (let chars = [...text]; chars.length > 1 && ctx.measureText(shown).width > width;) {
        chars = chars.slice(0, -1);
        shown = chars.join('') + '…';
      }
      const box = ctx.measureText(shown);
      const above = box.fontBoundingBoxAscent || size * .8, below = box.fontBoundingBoxDescent || size * .2;
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(shown, x, top + (height - above - below) / 2 + above);
    };
    return { font, sizeFor, write };
  }

  function background(ctx) {
    const rx = WIDTH * 1.2, squash = HEIGHT * .7 / rx, cy = -HEIGHT * .1;
    ctx.fillStyle = '#0c0d0f';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.save();
    ctx.translate(WIDTH / 2, cy);
    ctx.scale(1, squash);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    glow.addColorStop(0, '#1a1d22');
    glow.addColorStop(.6, '#0c0d0f');
    ctx.fillStyle = glow;
    ctx.fillRect(-WIDTH / 2, -cy / squash, WIDTH, HEIGHT / squash);
    ctx.restore();
  }

  // The wordmark, centred: logo if it loaded, "OPEN" white and "DARTS" red
  function brand(ctx, tools, logo, top) {
    const size = 52, mark = 48, gap = 16;
    tools.font(size);
    const open = ctx.measureText('OPEN').width, darts = ctx.measureText('DARTS').width;
    let x = (WIDTH - open - darts - (logo ? mark + gap : 0)) / 2;
    if (logo) {
      ctx.drawImage(logo, x, top + (size * LINE - mark) / 2, mark, mark);
      x += mark + gap;
    }
    tools.write('OPEN', x + open / 2, top, { size, color: WHITE });
    tools.write('DARTS', x + open + darts / 2, top, { size, color: RED });
  }

  function header(ctx, tools, picture, logo) {
    brand(ctx, tools, logo, TOP);
    let top = TOP + 52 * LINE + 22;
    const date = Sprache.datum(picture.endedAt, { day: '2-digit', month: '2-digit', year: 'numeric' });
    const size = 40, spacing = .08, suffix = ' · ' + date;
    tools.font(size, spacing);
    // A long title gives way, the date stays whole
    const room = INNER - ctx.measureText(suffix).width;
    let title = upper(picture.title);
    for (let chars = [...title]; chars.length > 1 && ctx.measureText(title).width > room;) {
      chars = chars.slice(0, -1);
      title = chars.join('') + '…';
    }
    tools.write(title + suffix, WIDTH / 2, top, { size, spacing, color: GREY });
    top += size * LINE + 22;
    tools.write(Sprache.t('SIEGEREHRUNG'), WIDTH / 2, top, { size: 56, spacing: .14, color: LIGHT_RED });
    return top + 56 * LINE;
  }

  // Sizes of the podium: one size for all names, set by the longest
  function podium(tools, steps) {
    const width = (INNER - 2 * COLUMN_GAP) / 3;
    const columns = steps.map((step) => ({ ...step, lines: lines(step.names).map(upper) }));
    const size = Math.min(...columns.flatMap((c) => c.lines.map((line) =>
      tools.sizeFor(line, c.lines.length > 1 ? STACKED_SIZE : NAME_SIZE, width))));
    const height = Math.max(...columns.map((c) => c.lines.length * size * LINE + NAME_GAP + c.height));
    const draw = (ctx, top) => {
      for (const column of columns) {
        const slot = STEPS.findIndex((s) => s.place === column.place);
        const left = SIDE + slot * (width + COLUMN_GAP), middle = left + width / 2, block = top + height - column.height;
        column.lines.forEach((line, i) => tools.write(line, middle,
          block - NAME_GAP - (column.lines.length - i) * size * LINE, { size, color: WHITE, width }));
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,.8)';
        ctx.shadowBlur = 30;
        ctx.shadowOffsetY = 18;
        ctx.fillStyle = column.fill;
        ctx.fillRect(left, block, width, column.height);
        ctx.restore();
        tools.write(String(column.place), middle, block, { size: column.number, color: column.ink, height: column.height });
      }
    };
    return { height, draw };
  }

  function figures(tools, picture) {
    const shown = [[Sprache.t('HÖCHSTES FINISH'), picture.finish], [Sprache.t('MEISTE 180ER'), picture.max180]]
      .filter(([, figure]) => figure).map(([label, figure]) => [label, figure.value, lines(figure.names).map(upper)]);
    if (!shown.length) return null;
    const width = (INNER - FIGURE_GAP) / 2;
    const label = 34 * LINE, value = 130 * .95, name = 44 * LINE, gap = 8;
    const height = label + gap + value + gap + Math.max(...shown.map(([, , names]) => names.length)) * name;
    const draw = (ctx, top) => shown.forEach(([text, number, names], i) => {
      // A single figure stands in the middle
      const middle = shown.length === 1 ? WIDTH / 2 : SIDE + i * (width + FIGURE_GAP) + width / 2;
      tools.write(text, middle, top, { size: 34, spacing: .06, color: GREY, width });
      tools.write(String(number), middle, top + label + gap, { size: 130, color: LIGHT_RED, width, height: value });
      names.forEach((line, n) => tools.write(line, middle, top + label + value + 2 * gap + n * name,
        { size: tools.sizeFor(line, 44, width), color: WHITE, width, height: name }));
    });
    return { height, draw };
  }

  function paint(ctx, picture, logo) {
    const tools = pen(ctx);
    background(ctx);
    const headerEnd = header(ctx, tools, picture, logo);
    const url = 40 * LINE, footTop = HEIGHT - BOTTOM - url;
    const blocks = [podium(tools, picture.podium), figures(tools, picture)].filter(Boolean);
    // The space that is left is shared equally between the blocks, as in a column with space-between
    const gap = Math.max(0, (footTop - headerEnd - blocks.reduce((sum, b) => sum + b.height, 0)) / (blocks.length + 1));
    let top = headerEnd;
    for (const block of blocks) {
      block.draw(ctx, top + gap);
      top += gap + block.height;
    }
    tools.write('OPENDARTS.EU', WIDTH / 2, footTop, { size: 40, spacing: .14, color: WHITE });
  }

  // The logo is decoration: without it the picture still comes. Opened from disk it would taint the canvas.
  function loadLogo() {
    if (location.protocol === 'file:') return Promise.resolve(null);
    return new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = 'assets/favicon.svg';
    });
  }

  // Without the font the picture is drawn in the fallback one; every text is measured before it is placed
  function loadFont() {
    return document.fonts.load('400 80px "Barlow Condensed"')
      .catch((e) => console.warn('TournamentWinner: font not loaded (' + ((e && e.name) || 'error') + ')'));
  }

  async function render(cup) {
    const [logo] = await Promise.all([loadLogo(), loadFont()]);
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const picture = data(cup, Date.now());
    paint(canvas.getContext('2d'), picture, logo);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The winner picture could not be encoded');
    const day = new Date(picture.endedAt);
    const stamp = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    return { blob, name: 'turnier-' + stamp + '.png' };
  }

  let made = null, busy = false;
  // Drawn once per state, ahead of the tap: the share sheet only opens shortly after a tap
  function prepare(cup) {
    const key = JSON.stringify(cup);
    if (!made || made.key !== key) {
      made = { key, picture: render(cup) };
      made.picture.catch(() => { made = null });
    }
    return made.picture;
  }

  const asFile = (blob, name) => new File([blob], name, { type: 'image/png' });
  function canShare() {
    try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [asFile('', 'test.png')] })) }
    catch (e) { return false }
  }

  // The content policy of the pages knows data: addresses, not blob: ones
  const asAddress = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  async function save(blob, name) {
    const link = document.createElement('a');
    link.href = await asAddress(blob);
    link.download = name;
    link.click();
  }

  // Share sheet where the device has one for files, else a download. Closing the sheet is not an error.
  async function share(cup) {
    if (busy) return;
    busy = true;
    try {
      const { blob, name } = await prepare(cup);
      if (!canShare()) return await save(blob, name);
      try { await navigator.share({ files: [asFile(blob, name)] }) }
      catch (e) {
        if (e && e.name === 'AbortError') return;
        console.warn('TournamentWinner: sharing failed, saving instead (' + ((e && e.name) || 'error') + ')');
        await save(blob, name);
      }
    } finally { busy = false }
  }

  window.TournamentWinner = { data, paint, prepare, share, canShare };
})();
