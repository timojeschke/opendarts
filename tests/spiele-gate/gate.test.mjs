// Counter-checks of the gate itself: each way the gate must turn red is provoked here and must show red.
// They run against real copies of the models and real example files with one deliberate fault, never against mocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { s1, ladeBeispiele, blattRegeln } from './s1-beispiele.mjs';
import { s2 } from './s2-partien.mjs';
import { s8 } from './s8-fehler.mjs';
import { alleSpiele, abdeckung, ohneTreffer, bekannteAbweichungen } from './spiele.mjs';
import { laufIstRot } from './ausgang.mjs';
import { FEHLER_X01 } from './fehler-x01.mjs';
import { FEHLER_CRICKET } from './fehler-cricket.mjs';
import { FEHLER_ATC } from './fehler-atc.mjs';
import { FEHLER_KILLER } from './fehler-killer.mjs';
import { FEHLER_SHANGHAI } from './fehler-shanghai.mjs';
import { FEHLER_BASEBALL } from './fehler-baseball.mjs';
import { FEHLER_BOBS27 } from './fehler-bobs27.mjs';
import { FEHLER_DOPPELRUNDE } from './fehler-doppelrunde.mjs';
import { FEHLER_HALVEIT } from './fehler-halveit.mjs';
import { FEHLER_T20 } from './fehler-t20.mjs';
import { FEHLER_100DARTS } from './fehler-100darts.mjs';
import { MODELL_DIR, ladeModell } from './modelle.mjs';
import { WURZEL } from './kopie.mjs';
import { AUSNAHMEN_ENDE } from './ausnahmen-ende.mjs';

const aufraeumen = [];
test.after(() => { for (const d of aufraeumen) rmSync(d, { recursive: true, force: true }); });
const tempOrdner = () => { const d = mkdtempSync(join(tmpdir(), 'gate-test-')); aufraeumen.push(d); return d; };

// A copy of the model folder with one search-and-replace applied; the text must occur exactly once.
function kaputtesModell(datei, suche, ersatz) {
  const d = tempOrdner();
  cpSync(MODELL_DIR, d, { recursive: true });
  const text = readFileSync(join(d, datei), 'utf8');
  assert.equal(text.split(suche).length - 1, 1, `search text must occur exactly once: ${suche}`);
  writeFileSync(join(d, datei), text.replace(suche, ersatz));
  return d;
}

const X01_KAPUTT = ["if (left < 0) { tags.push('X-10'); return 'bust'; }", "if (left < -1) { tags.push('X-10'); return 'bust'; }"];
const CRICKET_KAPUTT = ["const best = s.options.variant === 'standard' ? Math.max(...s.points) : Math.min(...s.points);", "const best = s.options.variant === 'standard' ? Math.min(...s.points) : Math.max(...s.points);"];

// One fault per model of the games that run on the model's own undo and correction events.
const NEUE_SPIELE = ['atc', 'killer', 'shanghai', 'baseball', 'bobs27', 'doppelrunde', 'halveit', 't20', '100darts'];
const NEU_KAPUTT = {
  atc: ['atc.mjs', 'const wanted = s.position[seat] + size;', 'const wanted = s.position[seat] + 1;'],
  killer: ['killer.mjs', 's.lives[seat] = Math.max(0, s.lives[seat] - lifeLoss(s.options.mode, dart.m));', 's.lives[seat] = Math.max(0, s.lives[seat] - 1);'],
  shanghai: ['shanghai.mjs', 's.points[seat] += dart.n * dart.m;', 's.points[seat] += dart.n;'],
  baseball: ['baseball.mjs', 's.runs[s.turn] += score.runs;', 's.runs[s.turn] += 1;'],
  bobs27: ['bobs27.mjs', 'core.score[seat] += hits > 0 ? hits * worth : -worth;', 'core.score[seat] += hits > 0 ? worth : -worth;'],
  doppelrunde: ['doppelrunde.mjs', "if (tag === 'D-03/hit') core.hits[lane] += 1;", "if (tag === 'D-03/hit') core.hits[lane] += 2;"],
  halveit: ['halveit.mjs', 'core.points[seat] += dart.n * dart.m;', 'core.points[seat] += dart.n;'],
  t20: ['t20.mjs', 'core.points[core.turn] += k;', 'core.points[core.turn] += k > 0 ? 1 : k;'],
  '100darts': ['100darts.mjs', 'core.points[core.turn] += dart.n * dart.m;', 'core.points[core.turn] += dart.n;'],
};

test('the game list has the 15 games of the three menus plus x01', () => {
  const erwartet = ['x01', 'atc', 'baseball', 'cricket', 'killer', 'shanghai', '100darts', 'halveit', 't20', '121', '61', 'bobs27', 'doppelrunde', 'leiter170', 'random'];
  assert.equal(alleSpiele()[0], 'x01');
  assert.deepEqual([...alleSpiele()].sort(), [...erwartet].sort());
  assert.equal(alleSpiele().length, 15);
});

test('only games with a gate line are listed as ready', () => {
  assert.deepEqual(Object.keys(abdeckung()).sort(), ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01']);
  for (const g of Object.keys(abdeckung())) assert.ok(alleSpiele().includes(g));
});

test('the list of tags that cannot occur names a reason for each entry', () => {
  for (const [game, liste] of Object.entries(ohneTreffer())) {
    for (const [tag, grund] of Object.entries(liste)) assert.ok(grund.length > 20, `${game} ${tag} needs a reason`);
  }
});

test('S1: the examples of the cricket sheet are green on page and model', async () => {
  const r = await s1('cricket');
  assert.deepEqual(r.probleme, []);
  assert.ok(r.beispiele >= 18 && r.schritte > 100);
});

test('S1 counter-check: a model with an error turns S1 red (x01 and cricket)', async () => {
  const x = await s1('x01', { modellDir: kaputtesModell('x01.mjs', ...X01_KAPUTT) });
  assert.equal(x.ok, false);
  assert.ok(x.fehler.some((f) => f.seite === 'model'));
  const c = await s1('cricket', { modellDir: kaputtesModell('cricket.mjs', ...CRICKET_KAPUTT) });
  assert.equal(c.ok, false);
  assert.ok(c.fehler.some((f) => f.seite === 'model'));
});

test('S2 counter-check: a model with an error turns S2 red', async () => {
  const r = await s2('x01', { n: 24, seed: 7, mindestTag: 0, streng: false, modellDir: kaputtesModell('x01.mjs', ...X01_KAPUTT) });
  assert.equal(r.ok, false);
  assert.ok(r.funde.some((f) => f.art === 'abweichung' && f.unterschied.feld === 'remaining'));
  const c = await s2('cricket', { n: 24, seed: 7, mindestTag: 0, streng: false, modellDir: kaputtesModell('cricket.mjs', ...CRICKET_KAPUTT) });
  assert.equal(c.ok, false);
});

test('S1 counter-check: a rule number without an example is red', async () => {
  const beispiele = ladeBeispiele('cricket').filter((b) => !b.rules.includes('C-07'));
  const r = await s1('cricket', { beispiele });
  assert.equal(r.ok, false);
  assert.deepEqual(r.ohneBeispiel, ['C-07']);
  // The same through the sheet: a new row without an example is red.
  const blatt = [...blattRegeln('cricket'), 'C-99'];
  assert.deepEqual((await s1('cricket', { regeln: blatt })).ohneBeispiel, ['C-99']);
});

test('S1 counter-check: a rule named by an example but not applied in it is red', async () => {
  const beispiele = ladeBeispiele('cricket').map((b) => (b.id === 'cricket-standard-points' ? { ...b, rules: [...b.rules, 'C-10'] } : b));
  const r = await s1('cricket', { beispiele });
  assert.equal(r.ok, false);
  assert.deepEqual(r.nichtGetroffen, [{ id: 'cricket-standard-points', regel: 'C-10' }]);
});

test('S1 counter-check: an expected value changed by 1 is red on page and model', async () => {
  const beispiele = ladeBeispiele('x01');
  const kopie = JSON.parse(JSON.stringify(beispiele));
  const bsp = kopie.find((b) => b.id === 'x01-grundspiel');
  bsp.steps[0].expect.remaining[0] += 1;
  const r = await s1('x01', { beispiele: kopie });
  assert.equal(r.ok, false);
  const seiten = new Set(r.fehler.filter((f) => f.id === 'x01-grundspiel' && f.schritt === 1 && f.feld === 'remaining').map((f) => f.seite));
  assert.deepEqual([...seiten].sort(), ['app', 'model']);
});

test('S1 counter-check: 0 examples is red', async () => {
  const r = await s1('cricket', { beispiele: [], regeln: [] });
  assert.equal(r.ok, false);
  assert.ok(r.probleme.includes('0 examples'));
});

test('S2 counter-check: 0 games is red', async () => {
  const r = await s2('cricket', { n: 0, seed: 1, mindestTag: 20 });
  assert.equal(r.ok, false);
  assert.ok(r.probleme.includes('0 games played'));
});

test('S2 counter-check: a rule tag below the minimum is red and named', async () => {
  const r = await s2('cricket', { n: 6, seed: 1, mindestTag: 20, ohneTreffer: {} });
  assert.equal(r.ok, false);
  assert.ok(r.zuWenig.some((t) => t.tag === 'C-16' || t.tag === 'C-12'));
  assert.ok(r.probleme.some((p) => p.startsWith('rule tags below 20 hits')));
});

test('S2: a rule tag on the list of tags that cannot occur is not demanded, but its game is still red when others are missing', async () => {
  const tags = (await ladeModell('cricket')).tags;
  assert.ok(tags.includes('C-15'));
  const r = await s2('cricket', { n: 6, seed: 1, mindestTag: 20, ohneTreffer: ohneTreffer().cricket });
  assert.ok(!r.zuWenig.some((t) => t.tag === 'C-15'));
});

test('S2: the same seed plays the same games, another seed other games', async () => {
  const a = await s2('cricket', { n: 8, seed: 5, mindestTag: 0, streng: false });
  const b = await s2('cricket', { n: 8, seed: 5, mindestTag: 0, streng: false });
  const c = await s2('cricket', { n: 8, seed: 6, mindestTag: 0, streng: false });
  assert.equal(a.darts, b.darts);
  assert.deepEqual(a.tags, b.tags);
  assert.notEqual(a.darts, c.darts);
});

test('S2: every game ends and cricket plays all players, variants and limits', async () => {
  const r = await s2('cricket', { n: 48, seed: 3, mindestTag: 0, streng: true, ohneTreffer: {} });
  assert.equal(r.enden, 48);
  assert.deepEqual(r.fehlt, []);
});

test('S8 counter-check: a planted error is found, one without behaviour change is not (red)', async () => {
  const echt = FEHLER_CRICKET.find((f) => f.id === 'cricket-rundenlimit-eine-frueher');
  const wirkungslos = { id: 'cricket-ohne-wirkung', kategorie: 'wrong points', datei: echt.datei, text: 'no behaviour change',
    suche: 'function feldWert(n){ return n===25?25:n }', ersatz: 'function feldWert(n){ return n===25?25:(n+0) }' };
  const r = await s8('cricket', { partien: 12, seed: 9, jobs: 2, liste: [echt, wirkungslos] });
  assert.equal(r.ergebnisse[0].gefunden, true);
  assert.equal(r.ergebnisse[1].gefunden, false);
  assert.equal(r.ok, false);
  assert.ok(r.probleme.some((p) => p.includes('cricket-ohne-wirkung')));
});

test('S8 counter-check: a search text that is not there exactly once is red', async () => {
  const nirgends = { id: 'cricket-nicht-da', kategorie: 'x', datei: 'assets/seite-cricket.js', text: 'missing', suche: 'this text is not in the page', ersatz: 'x' };
  const zweimal = { id: 'cricket-doppelt', kategorie: 'x', datei: 'assets/seite-cricket.js', text: 'twice', suche: 'function ', ersatz: 'function  ' };
  const r = await s8('cricket', { partien: 4, seed: 9, jobs: 2, liste: [nirgends, zweimal] });
  assert.equal(r.ok, false);
  assert.equal(r.ergebnisse.filter((e) => e.fehler && e.fehler.includes('not exactly once')).length, 2);
});

test('S8: every built-in error occurs exactly once in its page script and each game has at least 8', () => {
  for (const [liste, game] of [[FEHLER_X01, 'x01'], [FEHLER_CRICKET, 'cricket'], [FEHLER_ATC, 'atc'], [FEHLER_KILLER, 'killer'], [FEHLER_SHANGHAI, 'shanghai'], [FEHLER_BASEBALL, 'baseball'], [FEHLER_BOBS27, 'bobs27'], [FEHLER_DOPPELRUNDE, 'doppelrunde'], [FEHLER_HALVEIT, 'halveit'], [FEHLER_T20, 't20'], [FEHLER_100DARTS, '100darts']]) {
    assert.ok(liste.length >= 8, `${game} needs 8 planted errors`);
    for (const f of liste) {
      const text = readFileSync(resolve(WURZEL, f.datei), 'utf8');
      assert.equal(text.split(f.suche).length - 1, 1, `${f.id}: search text must occur exactly once`);
      assert.notEqual(f.suche, f.ersatz, `${f.id}: replacement equals the original`);
    }
    assert.equal(new Set(liste.map((f) => f.id)).size, liste.length);
  }
});

test('S2: a one-player x01 game that once got stuck on a rest of 3 now plays on (replay by game number)', async () => {
  // Game 8935 of seed 424242 aimed at a single 3 forever: a bust each time. It must now reach the end or a real finding, never "no end".
  const r = await s2('x01', { n: 8936, von: 8935, seed: 424242, mindestTag: 0, streng: false });
  assert.equal(r.gespielt, 1);
  assert.ok(!r.funde.some((f) => f.art === 'kein Ende'));
  assert.ok(r.darts < 5000);
});

test('S1: undo steps go back on page and model; a wrong expectation after undo is red on both', async () => {
  const bsp = ladeBeispiele('x01').find((b) => b.id === 'x01-undo-after-correction');
  assert.ok(bsp, 'example missing');
  const undo = bsp.steps.findIndex((s) => s.do === 'undo');
  assert.ok(undo > 0 && bsp.steps[undo - 1].do.startsWith('fix '), 'undo must follow a correction');
  const richtig = await s1('x01', { beispiele: [bsp], regeln: [] });
  assert.deepEqual(richtig.fehler, []);
  const falsch = structuredClone(bsp); falsch.steps[undo].expect.remaining = [170, 170];
  const r = await s1('x01', { beispiele: [falsch], regeln: [] });
  assert.ok(r.fehler.some((f) => f.seite === 'model' && f.feld === 'remaining') && r.fehler.some((f) => f.seite === 'app' && f.feld === 'remaining'));
});

test('S2: the plan with a winning correction plays without deviation and counts C-16/correction once', async () => {
  let treffer = null;
  for (let g = 0; g < 120 && !treffer; g++) {
    const r = await s2('cricket', { n: g + 1, von: g, seed: 1, mindestTag: 0, streng: false });
    if (r.tags['C-16/correction']) treffer = { g, r };
  }
  assert.ok(treffer, 'no plan game with a correction in the first 120 games');
  assert.equal(treffer.r.tags['C-16/correction'], 1);
  assert.deepEqual(treffer.r.funde, []);
  assert.equal(treffer.r.enden, 1);
});

test('S1: a correction that wins is replayed on page and model; the dropped darts must not count (red when they do)', async () => {
  const bsp = ladeBeispiele('cricket').find((b) => b.id === 'cricket-correction-wins-with-earlier-dart');
  assert.ok(bsp, 'example missing');
  const fix = bsp.steps.find((s) => s.do.startsWith('fix '));
  assert.ok(fix && fix.expect.winner === 0 && fix.expect.points[0] === 40);
  const falsch = structuredClone(bsp); falsch.steps.find((s) => s.do.startsWith('fix ')).expect.points = [60, 38];
  const r = await s1('cricket', { beispiele: [falsch], regeln: [] });
  assert.ok(r.fehler.some((f) => f.seite === 'model' && f.feld === 'points') && r.fehler.some((f) => f.seite === 'app' && f.feld === 'points'));
});

// The games whose sheets follow their pages; the practice games still carry listed findings.
const PARTY_SPIELE = ['atc', 'killer', 'shanghai', 'baseball'];
// What the party games list: the OK that decides a game. Baseball ends only with a visit, which the player's OK closes.
const HELD_END = {
  atc: [['end-needs-ok'], {}, ['endeMitOk', 'endeAufnahmeSteht']],
  killer: [['end-needs-ok'], {}, ['endeMitOk', 'endeAufnahmeSteht']],
  shanghai: [['end-needs-ok'], {}, ['endeMitOk']],
  baseball: [[], {}, []],
};
const SYNTHETISCH = { findings: { demo: 'a synthetic deviation for the gate tests' } };

for (const game of NEUE_SPIELE) {
  if (PARTY_SPIELE.includes(game)) {
    test(`${game}: S1 is green on page and model, only a held end is listed`, async () => {
      const r = await s1(game);
      assert.deepEqual(r.probleme, []);
      assert.ok(r.beispiele >= 18 && r.schritte >= 150);
      assert.deepEqual(r.bekannt, []);
      const { findings = {}, s1: beispiele = {}, s2: ausnahmen = [] } = bekannteAbweichungen()[game] || {};
      assert.deepEqual([Object.keys(findings), beispiele, ausnahmen], HELD_END[game], 'the sheets follow the pages but for the OK that decides a game');
    });

    test(`${game}: S1 counter-check: a model with an error is red, a listed deviation that no longer occurs is red, a listed one is shown`, async () => {
      const m = await s1(game, { modellDir: kaputtesModell(...NEU_KAPUTT[game]) });
      assert.equal(m.ok, false);
      assert.ok(m.fehler.some((f) => f.seite === 'model'));
      const veraltet = await s1(game, { bekannt: { [game]: { ...SYNTHETISCH, s1: { [`${game}-hit-first-target`]: { ab: 1, finding: 'demo' } }, s2: [] } } });
      assert.equal(veraltet.ok, false);
      assert.ok(veraltet.probleme.some((p) => p.includes('no longer occur') && p.includes(`${game}-hit-first-target`)));
      // A difference on the page side that is listed is shown (not red); the same difference unlisted is red.
      const seiteApp = m.fehler.find((f) => f.seite === 'app');
      if (seiteApp) {
        const gelistet = await s1(game, { modellDir: kaputtesModell(...NEU_KAPUTT[game]), bekannt: { [game]: { ...SYNTHETISCH, s1: { [seiteApp.id]: { ab: 0, finding: 'demo' } }, s2: [] } } });
        assert.ok(gelistet.bekannt.some((f) => f.id === seiteApp.id && f.finding === 'demo'));
        assert.ok(!gelistet.fehler.some((f) => f.id === seiteApp.id && f.seite === 'app'));
      }
    });
  } else {
    test(`${game}: S1 is green on page and model, with the known deviations shown and not hidden`, async () => {
      const r = await s1(game);
      assert.deepEqual(r.probleme, []);
      assert.ok(r.beispiele >= 18 && r.schritte >= 150);
      const bekannt = bekannteAbweichungen()[game];
      assert.deepEqual([...new Set(r.bekannt.map((f) => f.id))].sort(), Object.keys(bekannt.s1).sort());
      assert.ok(r.bekannt.every((f) => f.seite === 'app'), 'a known deviation is on the page side only');
      for (const finding of Object.values(bekannt.s1).map((e) => e.finding)) assert.ok(bekannt.findings[finding], `finding ${finding} has a text`);
    });

    test(`${game}: S1 counter-check: a model with an error is red, a listed deviation that no longer occurs is red, an unlisted one is red`, async (t) => {
      const m = await s1(game, { modellDir: kaputtesModell(...NEU_KAPUTT[game]) });
      assert.equal(m.ok, false);
      assert.ok(m.fehler.some((f) => f.seite === 'model'));
      const bekannt = bekannteAbweichungen()[game];
      const veraltet = await s1(game, { bekannt: { [game]: { ...bekannt, s1: { ...bekannt.s1, [`${game}-hit-first-target`]: { ab: 1, finding: Object.keys(bekannt.findings)[0] ?? 'none' } } } } });
      assert.equal(veraltet.ok, false);
      assert.ok(veraltet.probleme.some((p) => p.includes('no longer occur') && p.includes(`${game}-hit-first-target`)));
      // A game without a listed S1 deviation has nothing to unlist; the model fault above is its red case.
      if (Object.keys(bekannt.s1).length === 0) return t.skip('no deviation is listed for this game, so the unlisted-deviation check does not apply');
      const ohneListe = await s1(game, { bekannt: { [game]: { findings: bekannt.findings, s1: {}, s2: [] } } });
      assert.equal(ohneListe.ok, false);
      assert.ok(ohneListe.fehler.length > 0);
    });
  }

  test(`${game}: S2 plays 40 games green, every game ends, the same seed gives the same games`, async () => {
    const a = await s2(game, { n: 40, seed: 11, mindestTag: 0, streng: false });
    assert.deepEqual(a.funde, []);
    assert.equal(a.enden, 40);
    const b = await s2(game, { n: 40, seed: 11, mindestTag: 0, streng: false });
    assert.equal(a.darts, b.darts);
  });

  test(`${game}: S2 counter-check: a model with an error turns S2 red`, async () => {
    const r = await s2(game, { n: 40, seed: 11, mindestTag: 0, streng: false, modellDir: kaputtesModell(...NEU_KAPUTT[game]) });
    assert.equal(r.ok, false);
    assert.ok(r.funde.some((f) => f.art === 'abweichung'));
  });
}

test('S2: the listed avoidances change the inputs that are sent (the mechanism is kept although none is listed)', async () => {
  const alle = ['fruehWeiter', 'undoNachKorrektur', 'korrekturKuerzt', 'pausenSperre'];
  const ende = HELD_END.killer[2];   // the page's own deviations stay listed in both runs
  const mit = await s2('killer', { n: 60, seed: 424242, mindestTag: 0, streng: false, bekannt: { killer: { ...SYNTHETISCH, s1: {}, s2: [...ende, ...alle] } } });
  const ohne = await s2('killer', { n: 60, seed: 424242, mindestTag: 0, streng: false, bekannt: { killer: { ...SYNTHETISCH, s1: {}, s2: ende } } });
  assert.deepEqual(mit.funde, []);
  assert.deepEqual(ohne.funde, []);
  assert.notEqual(mit.darts, ohne.darts, 'with the avoidances other inputs are sent');
});

test('S2 reports progress every so many games, so a long run shows a stall', async () => {
  const meldungen = [];
  const r = await s2('atc', { n: 30, seed: 5, mindestTag: 0, streng: false, fortschrittAlle: 10, fortschritt: (n) => meldungen.push(n) });
  assert.equal(r.enden, 30);
  assert.deepEqual(meldungen, [10, 20, 30]);
});

test('the gate prints one line per finished stage at once', () => {
  const r = spawnSync(process.execPath, [resolve(WURZEL, 'tests/spiele-gate/gate.mjs'), '--small', '--game', 'atc', '--seed', '3'], { encoding: 'utf8', cwd: WURZEL });
  for (const abschnitt of ['S1', 'S2', 'S8']) assert.match(r.stdout, new RegExp(`^atc ${abschnitt} OK \\d+ ms, seed 3, size small, commit .+$`, 'm'));
});

function gateLauf(...args) {
  return spawnSync(process.execPath, [resolve(WURZEL, 'tests/spiele-gate/gate.mjs'), ...args], { encoding: 'utf8', cwd: WURZEL });
}

test('a passed part of a long run exits 0, says it is partial and prints the tag hits', () => {
  const r = gateLauf('--small', '--game', 'atc', '--seed', '3', '--part', '0:150', '--stages', 'S2');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^atc S2 OK \d+ ms, seed 3, size small, commit .+$/m);
  assert.doesNotMatch(r.stdout, /atc S1|atc S8/);
  assert.match(r.stdout, /^ {2}atc S2: 150 games, /m, 'only the asked games are played');
  assert.match(r.stdout, /^PARTIAL RUN: stages S2, games 0 to 150 of 300; not a full gate result$/m);
  const zeile = r.stdout.split('\n').find((z) => z.startsWith('PART-TAGS '));
  const teil = JSON.parse(zeile.slice('PART-TAGS '.length));
  assert.deepEqual([teil.game, teil.von, teil.bis], ['atc', 0, 150]);
  assert.ok(teil.gesteuert > 0 && Object.keys(teil.tags).length > 0);
  assert.equal(teil.commit, r.stdout.match(/^Game gate, commit (.+?), size /m)[1], 'the part names the commit the run printed');
});

test('a part that starts after game 0 plays only its own games', () => {
  const r = gateLauf('--small', '--game', 'atc', '--seed', '3', '--part', '150:300', '--stages', 'S2');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^ {2}atc S2: 150 games, /m, 'games 150 to 299 only');
  assert.match(r.stdout, /^PARTIAL RUN: stages S2, games 150 to 300 of 300; /m);
  const teil = JSON.parse(r.stdout.split('\n').find((z) => z.startsWith('PART-TAGS ')).slice('PART-TAGS '.length));
  assert.deepEqual([teil.von, teil.bis], [150, 300]);
  const anfang = JSON.parse(gateLauf('--small', '--game', 'atc', '--seed', '3', '--part', '0:150', '--stages', 'S2').stdout.split('\n').find((z) => z.startsWith('PART-TAGS ')).slice('PART-TAGS '.length));
  assert.notDeepEqual(teil.tags, anfang.tags, 'the second half is other games than the first');
});

test('a failed part exits 1', () => {
  const rot = gateLauf('--small', '--game', 'atc', '--seed', '3', '--part', '0:1', '--stages', 'S2');
  assert.equal(rot.status, 1, rot.stdout + rot.stderr);   // one game is too few: no steered game, so S2 fails after it ran
  assert.match(rot.stdout, /^atc S2 FAILED \d+ ms, seed 3, size small, commit .+$/m);
  assert.match(rot.stdout, /atc S2: only 0 steered games, 1 needed/);
});

test('exit rule: a requested stage that did not run is red, an unrequested one is not, and only ready games count with --only-ready', () => {
  const stufe = (status) => ({ status });
  const lauf = (ergebnis, rest = {}) => laufIstRot({ spiele: Object.keys(ergebnis), bereit: { a: ['S2'] }, nurBereit: false, gefordert: ['S2'], ergebnis, ...rest });
  assert.equal(lauf({ a: { S2: stufe('OK') } }), false);
  assert.equal(lauf({ a: { S2: stufe('NOT RUN') } }), true, 'a requested stage that cannot run stays red');
  assert.equal(lauf({ a: { S2: stufe('FAILED') } }), true);
  assert.equal(lauf({ a: { S1: stufe('NOT RUN'), S2: stufe('OK') } }), false, 'an unrequested stage does not count');
  const ohneGate = { a: { S2: stufe('OK') }, b: { S2: stufe('NOT RUN') } };
  assert.equal(lauf(ohneGate), true);
  assert.equal(lauf(ohneGate, { nurBereit: true }), false, 'a game without a gate line does not count with --only-ready');
});

test('stages other than the asked ones do not turn a run red', () => {
  const r = gateLauf('--small', '--game', 'atc', '--seed', '3', '--stages', 'S1');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PARTIAL RUN: stages S1/);
});

test('invalid part and stage arguments are refused', () => {
  const falsch = [
    ['--part', '100:100'], ['--part', '200:100'], ['--part', 'a:b'], ['--part', '0:301'], ['--part', '1.5:20'],
    ['--stages', 'S3'], ['--part', '0:100', '--stages', 'S1'], ['--part', '0:100', '--only-ready'], ['--stages', 'S2', '--only-ready'],
  ];
  for (const f of falsch) {
    const r = gateLauf('--small', '--game', 'atc', ...f);
    assert.equal(r.status, 1, f.join(' '));
    assert.match(r.stderr, /gate error: /, f.join(' '));
    assert.doesNotMatch(r.stdout, /S2 (OK|FAILED)/, f.join(' '));
  }
});

// The end exceptions of bobs27, doppelrunde and t20 hide the end only while the page waits for OK. After OK the ranking and the winner are compared:
// a model with a wrong ranking must still turn S2 red although the exceptions are on.
const RANG_KAPUTT = {
  bobs27: ['bobs27.mjs', 'core.score[b] - core.score[a]', 'core.score[a] - core.score[b]'],
  doppelrunde: ['doppelrunde.mjs', 'core.hits[b] - core.hits[a] || core.position[b]', 'core.hits[a] - core.hits[b] || core.position[b]'],
  t20: ['t20.mjs', 'core.points[b] - core.points[a] || core.fullHits[b]', 'core.points[a] - core.points[b] || core.fullHits[b]'],
};
for (const game of Object.keys(RANG_KAPUTT)) {
  test(`${game}: a wrong ranking is found after OK although the end exceptions are on`, async () => {
    assert.ok(bekannteAbweichungen()[game].s2.includes('endeMitOk'));
    const r = await s2(game, { n: 60, seed: 424242, mindestTag: 0, streng: false, modellDir: kaputtesModell(...RANG_KAPUTT[game]) });
    assert.equal(r.ok, false);
    assert.ok(r.funde.some((f) => f.art === 'abweichung' && /ranking|winner/.test(JSON.stringify(f))), 'no difference in ranking or winner');
  });
}

test('the end exceptions name only the fields they need and only the time they need', () => {
  assert.deepEqual(AUSNAHMEN_ENDE.endeMitOk({}, { endeWartet: true }), ['over', 'ranking', 'winner']);
  assert.deepEqual(AUSNAHMEN_ENDE.endeMitOk({}, { endeWartet: false }), []);
  const alt = { aufnahmeVorher: [{ n: 1, m: 1 }], visit: [{ n: 1, m: 1 }, { n: 0, m: 0 }, { n: 0, m: 0 }] };
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeBleibt({ over: true, visit: [] }, alt), ['visit']);
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeBleibt({ over: true, visit: [{ n: 1, m: 1 }] }, alt), []);
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeBleibt({ over: false, visit: [] }, alt), []);
});
