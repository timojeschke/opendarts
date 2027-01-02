// SPDX-License-Identifier: AGPL-3.0-or-later
/* What the tournament page shows, read from the kernel state. No DOM here (tests/tournament-view.test.mjs). */
(() => {
  'use strict';
  // By number of matches in the round
  function roundTitle(size) {
    switch (size) {
      case 1: return Sprache.t('Finale');
      case 2: return Sprache.t('Halbfinale');
      case 4: return Sprache.t('Viertelfinale');
      case 8: return Sprache.t('Achtelfinale');
      default: return Sprache.t('Sechzehntelfinale');
    }
  }
  const DASH = '–';

  const formatName = (format) =>
    ({ league: Sprache.t('Liga'), knockout: Sprache.t('K.-o.'), 'league-knockout': Sprache.t('Liga + K.-o.') })[format];

  const playerName = (state, id) => state.players.find((p) => p.id === id).name;
  const knockout = (state) => state.matches.filter((m) => m.stage === 'knockout');
  const roundSize = (state, round) => knockout(state).filter((m) => m.round === round && !m.third).length;

  function roundName(state, match) {
    return match.third ? Sprache.t('Spiel um Platz 3') : roundTitle(roundSize(state, match.round));
  }

  // "Spiel 9 von 15", "Halbfinale 2 von 2", "Finale", "Entscheidungsleg"
  function matchLabel(state, match) {
    if (match.stage === 'decider') return Sprache.t('Entscheidungsleg');
    if (match.stage === 'knockout') {
      const size = match.third ? 1 : roundSize(state, match.round);
      return size === 1 ? roundName(state, match)
        : Sprache.t('{runde} {n} von {gesamt}', { runde: roundName(state, match), n: match.slot, gesamt: size });
    }
    // Matches decided without a throw do not count
    const thrown = state.matches.filter((m) => m.stage === 'league' && !m.void && !(m.status === 'done' && m.startSeq === null));
    const n = thrown.filter((m) => m.startSeq !== null).length + (match.status === 'open' ? 1 : 0);
    if (state.format === 'league' && n === thrown.length) return Sprache.t('Letztes Spiel');
    return Sprache.t('Spiel {n} von {gesamt}', { n, gesamt: thrown.length });
  }

  // The match after this one, if both possible results lead to it: two names, a round, or null
  function following(state, match, proposal) {
    try {
      const base = match.status === 'running' ? state : Tournament.start(state, proposal, 0);
      const nexts = [[match.legsToWin, 0], [0, match.legsToWin]].map((legs) => {
        const after = Tournament.finish(base, match.id, legs, 0);
        const first = Tournament.nextMatches(after)[0];
        return first && { after, match: after.matches.find((m) => m.id === first.matchId) };
      });
      if (!nexts[0] || !nexts[1]) return null;
      const [a, b] = nexts.map((n) => n.match);
      const known = (m) => m.players.every((id) => id !== null);
      if (known(a) && known(b) && a.players.join() === b.players.join()) {
        return a.players.map((id) => playerName(state, id));
      }
      return a.stage === 'knockout' && a.id === b.id ? [roundName(nexts[0].after, a)] : null;
    // Only a preview: a state the kernel cannot play ahead shows none
    } catch (e) { console.warn('Tournament: no preview of the next match', e); return null }
  }

  // The card: the running match, else the next one to start; null when there is none
  function card(state) {
    const running = state.matches.find((m) => m.status === 'running');
    const proposal = running ? null : Tournament.nextMatches(state)[0];
    const match = running || (proposal && state.matches.find((m) => m.id === proposal.matchId));
    if (!match) return null;
    const writer = running ? match.writer : proposal.writer;
    return {
      matchId: match.id, running: !!running, proposal: proposal || null,
      title: (running ? Sprache.t('Läuft gerade') : Sprache.t('Nächstes Spiel')) + ' · ' + matchLabel(state, match),
      names: match.players.map((id) => playerName(state, id)),
      writer: writer ? playerName(state, writer) : null,
      then: following(state, match, proposal),
    };
  }

  const signed = (value) => (value > 0 ? '+' + value : value < 0 ? '−' + -value : '0');
  function table(state) {
    return Tournament.table(state).map((row) => ({
      id: row.id, place: row.place, name: row.name, left: row.left,
      diff: row.played ? signed(row.legDifference) : DASH,
      points: row.played ? String(row.points) : DASH,
    }));
  }

  // A long table shows its top and whoever is up next; the rest is one tap away
  function shownRows(rows, max, top, current) {
    if (rows.length <= max) return { rows, cut: false };
    return { rows: rows.slice(0, top).concat(rows.slice(top).filter((r) => current.includes(r.id))), cut: true };
  }

  function result(match) {
    if (match.void) return Sprache.t('gestrichen');
    if (match.status !== 'done' || !match.legs) return DASH;
    return match.legs.join(' : ') + (match.walkover ? ' ' + Sprache.t('kampflos') : '');
  }

  // All matches in groups: league, deciding legs, knockout rounds
  function gameGroups(state) {
    const groups = [];
    const add = (title, match) => {
      let group = groups.find((g) => g.title === title);
      if (!group) groups.push(group = { title, rows: [] });
      group.rows.push({
        names: match.players.map((id) => (id === null ? Sprache.t('offen') : playerName(state, id))),
        result: result(match), running: match.status === 'running', byHand: Tournament.isByHand(match),
      });
    };
    for (const match of state.matches) {
      // A bye in the bracket is no game
      if (match.stage === 'knockout' && match.status === 'done' && match.startSeq === null && !match.legs) continue;
      if (match.stage === 'league') add(Sprache.t('Liga'), match);
      else if (match.stage === 'decider') add(Sprache.t('Entscheidung'), match);
      else add(roundName(state, match), match);
    }
    return groups;
  }

  // Highest finish and number of 180s per player; hasMax: somebody threw a 180
  function statistics(cup) {
    const { state, stats } = cup;
    const rows = state.players.map((player) => ({ id: player.id, name: player.name, high: 0, max180: 0, played: false }));
    for (const match of state.matches) {
      if (match.void || !stats[match.id]) continue;
      match.players.forEach((id, side) => {
        const row = rows.find((r) => r.id === id);
        row.played = true;
        row.high = Math.max(row.high, stats[match.id][side].high);
        row.max180 += stats[match.id][side].max180;
      });
    }
    rows.sort((a, b) => b.max180 - a.max180 || b.high - a.high);
    return {
      hasMax: rows.some((r) => r.max180 > 0),
      rows: rows.map((r) => ({ name: r.name, high: r.high ? String(r.high) : DASH, max180: r.played ? String(r.max180) : DASH })),
    };
  }

  // Places 1 to 3 by their number: 1 and 2 are named even when nobody holds them (the winner may have left)
  function places(state) {
    const settled = Tournament.standings(state);
    return [1, 2, 3].map((place) => {
      const entry = settled.find((s) => s.place === place);
      return { place, names: entry ? entry.players.map((id) => playerName(state, id)) : null };
    }).filter((p) => p.names || p.place < 3);
  }

  function side(state, view, index) {
    const who = view.sides[index];
    let name = Sprache.t('offen');
    if (who.player) name = playerName(state, who.player);
    else if (who.seed) name = Sprache.t('Platz {n}', { n: who.seed });
    else if (who.bye) name = Sprache.t('Freilos');
    return { name, legs: view.legs ? view.legs[index] : null, isWinner: view.winner !== null && view.winner === who.player };
  }

  /* The bracket with names. current: the round of the next open match, for the view that shows two rounds. */
  function bracket(state, currentId) {
    const { rounds, third } = Tournament.bracket(state);
    const view = (m) => ({ current: m.matchId === currentId, open: m.status !== 'done',
      sides: [0, 1].map((i) => side(state, m, i)) });
    const current = rounds.findIndex((round) => round.some((m) => m.status !== 'done'));
    return {
      current: current < 0 ? rounds.length - 1 : current,
      rounds: rounds.map((round) => ({ title: roundTitle(round.length), matches: round.map(view) })),
      third: third && { title: Sprache.t('Spiel um Platz 3'), matches: [view(third)] },
    };
  }

  window.TournamentView = { formatName, card, table, shownRows, gameGroups, statistics, places, bracket };
})();
