// Signatures of failures (for comparing a planted-error run with the baseline) and the text output of a gate run.

// One string per failure. Equal strings mean "the same failure at the same place".
export const sigS1 = (r) => [
  ...[...r.fehler, ...r.bekannt].map((f) => `${f.id}#${f.schritt}:${f.seite}:${f.feld || 'text'}`),
  ...r.ohneBeispiel.map((x) => `no-example:${x}`), ...r.nichtGetroffen.map((x) => `not-applied:${x.id}:${x.regel}`),
];
export const sigS2 = (r) => r.funde.map((f) => `${f.partie}#${f.eingaben.split(' ').length}:${f.art}:${f.unterschied ? f.unterschied.feld : f.grund || ''}`);

const zeile = (text, breite) => String(text).padEnd(breite);

// The gate table: one row per game, one column per gate.
export function tabelle(spiele, ergebnis) {
  const kopf = ['game', 'S1 examples', 'S2 games', 'S8 errors'];
  const zeilen = spiele.map((g) => [g, ...['S1', 'S2', 'S8'].map((s) => ergebnis[g]?.[s]?.status || 'NOT RUN')]);
  const breiten = kopf.map((k, i) => Math.max(k.length, ...zeilen.map((z) => z[i].length)));
  return [kopf, ...zeilen].map((z) => z.map((t, i) => zeile(t, breiten[i])).join('  ').trimEnd()).join('\n');
}

const schneide = (text, n) => (text.length > n ? `${text.slice(0, n)} ...` : text);

// Deviations grouped by field and rule tags; each group shows its first case as a full reproduction.
export function fundeText(game, funde) {
  const gruppen = new Map();
  for (const f of funde) {
    const schluessel = `${f.art}|${f.unterschied ? f.unterschied.feld : ''}|${(f.unterschied?.regeln || []).join(',')}`;
    if (!gruppen.has(schluessel)) gruppen.set(schluessel, []);
    gruppen.get(schluessel).push(f);
  }
  const aus = [];
  for (const [schluessel, liste] of gruppen) {
    const f = liste[0];
    aus.push(`  ${game} deviation group ${schluessel}: ${liste.length} game(s)`);
    aus.push(`    reproduce: seed ${f.seed}, game index ${f.partie}, config ${JSON.stringify(f.cfg)}, mode ${f.modus}`);
    aus.push(`    inputs: ${schneide(f.eingaben, 900)}`);
    if (f.unterschied) aus.push(`    field ${f.unterschied.feld}: page ${JSON.stringify(f.unterschied.a)} model ${JSON.stringify(f.unterschied.b)} rule tags ${JSON.stringify(f.unterschied.regeln)}`);
    if (f.grund) aus.push(`    reason: ${f.grund}`);
    if (f.app) aus.push(`    page state: ${JSON.stringify(f.app)}`);
    if (f.modell) aus.push(`    model state: ${JSON.stringify(f.modell)}`);
  }
  return aus.join('\n');
}

export function s1Text(game, r) {
  const aus = [];
  for (const p of r.probleme) aus.push(`  ${game} S1: ${p}`);
  const gesehen = new Set();
  if (r.bekannt.length) aus.push(`  ${game} S1: ${r.bekannt.length} known difference(s) in ${new Set(r.bekannt.map((f) => f.id)).size} example(s), findings ${[...new Set(r.bekannt.flatMap((f) => [f.finding].flat()))].join(' ')} (bekannte-abweichungen.json)`);
  for (const f of r.fehler) {
    const k = `${f.id}|${f.seite}|${f.feld}`;
    if (gesehen.has(k)) continue;
    gesehen.add(k);
    aus.push(`    ${f.id} step ${f.schritt} (${f.tat || ''}) on ${f.seite}: ${f.feld || ''} expected ${JSON.stringify(f.erwartet)} got ${JSON.stringify(f.ist)} ${f.text || ''}`.trimEnd());
  }
  return aus.join('\n');
}

export function s2Text(game, r) {
  const aus = [`  ${game} S2: ${r.gespielt} games, ${r.gesteuert} steered, ${r.darts} inputs, ${r.ms} ms, seed ${r.seed}`];
  // The four rarest rule tags, so a run that passes only just is visible.
  const selten = Object.entries(r.tags).sort((a, b) => a[1] - b[1]).slice(0, 4).map(([t, n]) => `${t}=${n}`).join(' ');
  aus.push(`  ${game} S2: rarest rule tags: ${selten}`);
  for (const p of r.probleme) aus.push(`  ${game} S2: ${p}`);
  return aus.join('\n');
}

export function s8Text(game, r) {
  const aus = [`  ${game} S8: ${r.ergebnisse.length} planted errors, ${r.ms} ms${r.basisRot ? ', baseline red (compared by failure signature)' : ''}`];
  for (const e of r.ergebnisse) aus.push(`    ${zeile(e.id, 36)} ${zeile(e.kategorie, 18)} ${e.gefunden ? `found by ${e.durch.join('+')}` : 'NOT FOUND'} (${e.ms} ms)`);
  for (const k of r.ohneFehler) aus.push(`    no error for category "${k.kategorie}": ${k.grund}`);
  for (const p of r.probleme) aus.push(`  ${game} S8: ${p}`);
  return aus.join('\n');
}
