// SPDX-License-Identifier: AGPL-3.0-or-later
/* The state of a running game, so it is not lost when the page closes or reloads. A reload (F5) goes straight back
   into the game; opening the page again asks first: continue the stored game or start a new one.
   Shared by all 15 game pages. Each page stores its state under od-spiel-v1-<page> together with a
   fingerprint (game-defining settings plus the human players); when settings or players changed,
   the stored state is discarded instead of restored. Match end and leaving the game delete the
   state; an accepted online match keeps it. Stored data is untrusted: corrupt JSON, a wrong version, a wrong fingerprint or a state of the wrong
   shape is discarded, never thrown. localStorage failures (quota, private mode) are caught: the game keeps
   running without saving, the cause goes to the console once. Online matches (?online=) are driven by the
   server and demo previews (?demo=) store nothing: the pages skip this module there.
   A game also remembers the account that was signed in when it began (owner()), over a reload too, so that
   konto.js reports it for that player even if another one has signed in meanwhile. */
(() => {
  'use strict';
  const PREFIX = 'od-spiel-v1-';
  let warned = false;
  const warn = (e) => { if (warned) return; warned = true; try { console.warn('GameSave: running game will not survive a reload (' + ((e && e.name) || 'storage error') + ')') } catch (_) {} };
  const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  // Shape letters: n number (finite), s string, b boolean, o object, a array; a trailing ? makes the key optional
  const TYPES = { n: (x) => typeof x === 'number' && isFinite(x), s: (x) => typeof x === 'string', b: (x) => typeof x === 'boolean', o: plain, a: Array.isArray };
  function matches(state, shape) {
    if (!plain(state)) return false;
    return Object.keys(shape || {}).every((k) => {
      const spec = String(shape[k]), optional = spec.endsWith('?'), test = TYPES[spec.replace('?', '')], v = state[k];
      if (v === undefined || v === null) return optional;
      return !!test && test(v);
    });
  }
  // Restored values reach innerHTML on several pages; a state with markup characters in any string is discarded
  const MAX_DEPTH = 12;
  function markupFree(x, depth) {
    if (depth > MAX_DEPTH) return false;
    if (typeof x === 'string') return !/[<>]/.test(x);
    if (x === null || typeof x !== 'object') return true;
    return Object.keys(x).every((k) => markupFree(x[k], depth + 1));
  }
  /* The account the running game belongs to; null: none was known when it began, the report decides then.
     Held in the page, not read back from storage: a second tab may overwrite the stored state with its own game. */
  let owner = null, ownerKnown = false;
  const ownerOf = (x) => plain(x) && typeof x.konto === 'string' ? { konto: x.konto, anzeigename: String(x.anzeigename || '') } : null;
  const signedIn = () => { try { return ownerOf(window.Konto && window.Konto.ichZwischen()) } catch (e) { return null } };
  const setOwner = (x) => { owner = ownerOf(x); ownerKnown = true };
  /* A new game begins with the start button, heard before the page's own handler clears and saves. Not with clear(): pages
     also clear when a game is won, and that game goes on if the winning dart is corrected. */
  if (typeof document !== 'undefined' && document.addEventListener)
    document.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('#sLos')) ownerKnown = false }, true);
  function write(page, fingerprint, state) {
    if (!ownerKnown) setOwner(signedIn());
    try { localStorage.setItem(PREFIX + page, JSON.stringify({ v: 1, fp: fingerprint, saved: Date.now(), owner, state })) }
    catch (e) { warn(e) }
  }
  function clear(page) {
    try { localStorage.removeItem(PREFIX + page) } catch (e) { warn(e) }
  }
  function readEntry(page, fingerprint, shape) {
    let raw = null;
    try { raw = localStorage.getItem(PREFIX + page) } catch (e) { warn(e); return null }
    if (raw == null) return null;
    let entry = null;
    try { entry = JSON.parse(raw) } catch (e) { clear(page); return null }
    if (!plain(entry) || entry.v !== 1 || typeof entry.fp !== 'string') { clear(page); return null }
    if (!fingerprint || entry.fp !== fingerprint) { clear(page); return null }   // settings or players changed: discard
    if (!matches(entry.state, shape) || !markupFree(entry.state, 0)) { clear(page); return null }
    return entry;
  }
  // For a page that loads or begins its game at once, without the question (tournament match)
  function read(page, fingerprint, shape) {
    const entry = readEntry(page, fingerprint, shape);
    setOwner(entry ? entry.owner : signedIn());
    return entry && entry.state;
  }
  // A setting a page no longer has is taken out of the fingerprint of a stored game, so the game is not discarded as changed
  function dropSetting(page, key) {
    try {
      const entry = JSON.parse(localStorage.getItem(PREFIX + page) || 'null');
      const fp = entry && typeof entry.fp === 'string' ? JSON.parse(entry.fp) : null;
      if (!fp || !Array.isArray(fp.e) || !fp.e.some(([k]) => k === key)) return;
      localStorage.setItem(PREFIX + page, JSON.stringify({ ...entry, fp: JSON.stringify({ ...fp, e: fp.e.filter(([k]) => k !== key) }) }));
    } catch (e) { warn(e) }   // damaged entry: reading it discards it
  }
  // Save function for a page: writes only while a game is running, deletes the state once the match is over
  // (over() is optional) and never throws into the game
  function saver(page, fingerprint, running, state, over) {
    return () => { try { if (over && over()) clear(page); else if (running()) write(page, fingerprint(), state()) } catch (e) { warn(e) } };
  }
  // A restore that fails halfway leaves the page in an unknown state: discard the save and reload once
  function restoreOrReload(page, entry, restore) {
    setOwner(entry.owner);
    try { restore(entry.state); return true }
    catch (e) {
      clear(page); warn(e);
      try { if (typeof location.reload === 'function') location.reload() } catch (_) {}
      return false;
    }
  }
  const isReload = () => { const nav = performance.getEntriesByType('navigation')[0]; return !!nav && nav.type === 'reload' };
  /* At page load. game = { restore(state), tiles(state), forget() }:
     tiles returns up to three [label, value] pairs for the question, forget (optional) drops what else a new game would continue. */
  function resume(page, fingerprint, shape, game) {
    let atLoad = '', entry = null;
    try { atLoad = fingerprint(); entry = readEntry(page, atLoad, shape) } catch (e) { clear(page); return false }
    if (!entry) return false;
    if (isReload()) return restoreOrReload(page, entry, game.restore);
    const answers = {
      // Read again: the game may have gone on or ended in another tab while the question was open.
      // With the fingerprint from page load: account settings that arrive meanwhile must not discard the game
      resume: () => { const latest = readEntry(page, atLoad, shape); if (latest) restoreOrReload(page, latest, game.restore) },
      startNew: () => { clear(page); if (game.forget) game.forget() },
    };
    try { ask(entry, game, answers) } catch (e) { clear(page); warn(e) }   // damaged player data: nothing is on the page yet
    return false;
  }

  // ---------- The question "continue or new game" ----------
  let asking = false;
  const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
  // "12 minutes ago" in the language of the page; null when the stored time makes no sense
  function ago(saved) {
    const ms = Date.now() - saved;
    if (typeof saved !== 'number' || !(ms >= 0)) return null;
    if (ms < MINUTE) return Sprache.t('gerade eben');
    const [size, unit] = ms < HOUR ? [MINUTE, 'minute'] : ms < DAY ? [HOUR, 'hour'] : [DAY, 'day'];
    return new Intl.RelativeTimeFormat(Sprache.aktuell).format(-Math.floor(ms / size), unit);
  }
  // Name of the player to throw; null for a single player. Bots stand in the state, on some pages all players do
  function nameToThrow({ fp, state }) {
    const names = state.spieler ? state.spieler.map((p) => p.name) : JSON.parse(fp).p.concat((state.bots || []).map((b) => b.name));
    return names.length > 1 && names[state.dran] ? String(names[state.dran]) : null;
  }
  function questionText(entry) {
    const when = ago(entry.saved), name = nameToThrow(entry);
    return [when ? Sprache.t('Du hast hier noch ein Spiel offen, zuletzt gespielt {text}.', { text: when }) : Sprache.t('Du hast hier noch ein Spiel offen.'),
      name && Sprache.t('Am Zug: {name}.', { name })].filter(Boolean).join(' ');
  }
  function node(tag, className, ...children) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.append(...children);
    return el;
  }
  const shown = (value) => value !== undefined && value !== null && value !== '';
  function tileRow(entry, game) {
    let tiles = [];
    try { tiles = game.tiles(entry.state).filter(([, value]) => shown(value)) } catch (e) { warn(e) }   // the question works without the values
    return tiles.length ? [node('div', 'wf-stand', ...tiles.map(([label, value]) => node('div', '', node('small', '', Sprache.t(label)), node('b', '', String(value)))))] : [];
  }
  // The dialog with the title of the start screen, the stored values and the two answers
  function questionBox(entry, game, buttons) {
    const title = node('h2', '', ...Array.from(document.getElementById('setupTitel').childNodes, (n) => n.cloneNode(true)));
    title.id = 'wfTitel';
    const box = node('div', 'dialog klein', node('div', 'titel kurz', title),
      node('div', 'inhalt', node('p', 'wf-text', questionText(entry)), ...tileRow(entry, game), ...buttons));
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-labelledby', title.id);
    return box;
  }
  /* Lies over the start screen, which stays open underneath: the page then takes no throws and starts no bot.
     The class on <html> hides it, so it does not shine through. */
  function ask(entry, game, answers) {
    const go = node('button', 'los', node('span', '', Sprache.t('WEITERSPIELEN'))), fresh = node('button', 'wf-leise', Sprache.t('NEUES SPIEL'));
    go.type = fresh.type = 'button';
    go.setAttribute('autofocus', '');
    const overlay = node('div', 'schleier an', questionBox(entry, game, [go, fresh]));
    overlay.id = 'wfDlg';
    // Esc would reach the start screen underneath and leave the page
    const holdEscape = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation() } };
    const close = (answer) => () => {
      document.removeEventListener('keydown', holdEscape, true);
      document.documentElement.classList.remove('spiel-frage');
      asking = false;
      overlay.remove();
      answer();
    };
    go.onclick = close(answers.resume);
    fresh.onclick = close(answers.startNew);
    document.addEventListener('keydown', holdEscape, true);
    document.documentElement.classList.add('spiel-frage');
    asking = true;
    document.body.append(overlay);
  }
  // Leaving the game on purpose (leave dialog, link to another page) deletes the state; forget (optional) as in resume.
  // Not while the question waits for its answer, and not for the login, which comes back to this page
  function clearOnLeave(page, forget) {
    const drop = () => { if (asking) return; clear(page); if (forget) forget() };
    const ja = document.getElementById('verlJa');
    if (ja) { const alt = ja.onclick; ja.onclick = function () { drop(); return alt && alt.apply(this, arguments) } }
    const frei = window.verlassenFrei;
    if (typeof frei === 'function') {
      window.verlassenFrei = function () { drop(); return frei.apply(this, arguments) };
      window.leaveKeepingGame = frei;   // for an accepted online match: leaves without the question, the game stays stored
    }
    // Bubble phase: links whose handler took over (leave dialog, setup link) call preventDefault and are handled above
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || !e.target || !e.target.closest) return;
      const a = e.target.closest('a[href]');
      const href = a && a.getAttribute('href');
      if (a && !a.target && href && !/^(#|javascript:|\/login\b)/i.test(href)) drop();
    });
  }
  // Settings that define the running game: copy only listed keys with plain values (string, number, boolean)
  function pick(src, keys) {
    const out = {};
    if (!plain(src)) return out;
    keys.forEach((k) => { const v = src[k]; if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && isFinite(v))) out[k] = v; });
    return out;
  }
  window.GameSave = { write, read, clear, saver, resume, clearOnLeave, dropSetting, matches, pick, owner: () => owner };
})();
