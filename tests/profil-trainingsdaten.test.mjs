// Profile: training data (settings row, window with switch, counter, delete) against the real script from profil.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, funktion, lies, liesRoh } from './hilfe.mjs';
import { SpracheDe as Sprache } from './sprache-de.mjs';

const seite = lies('profil.html');
const skript = inlineSkripte(seite).find((s) => s.code.includes('function tdSchalten')).code;

class El {
  constructor() { this.text = ''; this.attr = {}; this.hidden = false; this.disabled = false; this.onclick = null; this.klassen = new Set(); this.fokus = 0; }
  set textContent(v) { this.text = String(v); }
  get textContent() { return this.text; }
  setAttribute(n, v) { this.attr[n] = String(v); }
  focus() { this.fokus++; }
  get classList() { return { toggle: (k, an) => { an ? this.klassen.add(k) : this.klassen.delete(k); }, add: (k) => this.klassen.add(k), remove: (k) => this.klassen.delete(k) }; }
}
const IDS = ['abTd', 'tdSchalter', 'tdStand', 'tdAnzahl', 'tdZaehler', 'tdLoeschen', 'mTd', 'mTdDlg', 'tdOk', 'tdAb', 'wTd', 'pBild', 'kopfBild', 'pSpitz', 'pSpitz2', 'pKonto', 'rowName'];
const fluss = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };

// frage: answer of the shared question (assets/td-frage.js, tested on its own): the API status after Yes or No, null when closed
function baue({ anfrage, ich = { konto: 'tom' }, profil = { konto: 'tom', anzeigename: 'Tom' }, frage = async () => null } = {}) {
  const el = Object.fromEntries(IDS.map((i) => [i, new El()]));
  const aufrufe = [], dialoge = [], fragen = [], widerrufe = [];
  const TDFrage = { oeffnen: (n) => { fragen.push(n); return frage(); }, widerrufen: (n) => widerrufe.push(n) };
  const Konto = {
    _anfrage: async (...a) => { aufrufe.push(JSON.parse(JSON.stringify(a))); return anfrage(...a); },
    meinProfil: async () => profil, avatar() {},
  };
  const ctx = { Konto, TDFrage, EL: el, aufrufe, dialoge, Number, Object, String, console, ICH: ich, Sprache };
  vm.createContext(ctx);
  const block = skript.slice(skript.indexOf('const TD_FASSUNG'), skript.indexOf('// ---------- Gekoppelte Geräte ('));
  const code = `const $=id=>EL[id];let PROFIL=null, kopfNr=0;
const offen=id=>dialoge.push('auf:'+id), zu=id=>dialoge.push('zu:'+id);
${block}
async ${funktion(skript, 'kopfZeigen')}
({tdLaden,kopfZeigen})`;
  return { el, aufrufe, dialoge, fragen, widerrufe, ...vm.runInContext(code, ctx, { filename: 'profil.html' }) };
}
const Fehler = (code) => Object.assign(new Error('x'), { code });

test('profil.html: Zeile öffnet ein Fenster mit Schalter (role=switch), Erklärtext wörtlich, Zähler und Löschknopf', () => {
  assert.match(seite, /<button type="button" class="zeile" id="abTd" hidden>/);
  assert.match(skript, /\$\('abTd'\)\.onclick=\(\)=>offen\('dlgTdInfo'\)/);
  const fenster = seite.indexOf('id="dlgTdInfo"');
  assert.ok(fenster > 0 && seite.indexOf('id="tdSchalter"') > fenster, 'the switch lives inside the window');
  assert.match(seite, /id="tdSchalter" role="switch" aria-checked="false"/);
  assert.ok(seite.includes('Bei deinen Würfen speichert die Seite die drei Kamerabilder des Boards und das Ergebnis. Damit trainieren wir eine eigene Dart-Erkennung. Auf den Bildern ist die Scheibe zu sehen, oft auch Hand, Arm oder der Raum davor. Steht jemand vor dem Board, ist auch diese Person zu sehen. Du kannst jederzeit widerrufen und alles löschen.'));
  assert.match(seite, /AUFNAHMEN GESPENDET/);
  assert.match(seite, /id="tdLoeschen" disabled>MEINE AUFNAHMEN LÖSCHEN/);
  assert.ok(seite.indexOf('id="rowStimme"') < seite.indexOf('id="abTd"'), 'Platz nach der Caller-Stimme');
  assert.match(seite, /\.schalter:focus-visible/, 'sichtbarer Fokus');
  assert.doesNotMatch(seite, /#abTd\s*\{[^}]*display|\.td-[a-z]+\s*\{[^}]*display:\s*none/, 'kein display, das hidden überschreibt');
});

test('Laden: AN mit Zähler in deutscher Schreibweise, Löschknopf aktiv', async () => {
  const { el, tdLaden, aufrufe } = baue({ anfrage: async () => ({ an: true, seit: 1, fassung: 2, anzahl: 1284 }) });
  await tdLaden();
  assert.deepEqual(aufrufe[0], ['GET', 'ich/trainingsdaten']);
  assert.equal(el.tdSchalter.attr['aria-checked'], 'true');
  assert.equal(el.tdStand.text, 'AN');
  assert.equal(el.wTd.text, 'An', 'value on the right of the row');
  assert.equal(el.tdAnzahl.text, '1.284');
  assert.equal(el.tdLoeschen.disabled, false);
});

test('Laden: AUS mit 0 Aufnahmen, Löschknopf gesperrt', async () => {
  const { el, tdLaden } = baue({ anfrage: async () => ({ an: false, seit: null, fassung: 2, anzahl: 0 }) });
  await tdLaden();
  assert.equal(el.tdSchalter.attr['aria-checked'], 'false');
  assert.equal(el.tdStand.text, 'AUS');
  assert.equal(el.wTd.text, 'Aus');
  assert.equal(el.tdAnzahl.text, '0');
  assert.equal(el.tdLoeschen.disabled, true);
});

test('Laden schlägt fehl: Meldung sichtbar', async () => {
  const { el, tdLaden } = baue({ anfrage: async () => { throw Fehler(500); } });
  await tdLaden();
  assert.match(el.mTd.text, /nicht geladen/);
});

test('Switch on: opens the shared question and moves only after its Yes', async () => {
  let antworte;
  const { el, tdLaden, aufrufe, fragen } = baue({ anfrage: async () => ({ an: false, anzahl: 3 }), frage: () => new Promise((r) => { antworte = r; }) });
  await tdLaden(); el.tdSchalter.onclick(); await fluss();
  assert.deepEqual(fragen, ['tom']);
  assert.equal(el.tdSchalter.attr['aria-checked'], 'false', 'not before the answer');
  assert.equal(el.tdStand.text, 'AUS');
  el.tdSchalter.onclick(); await fluss();
  assert.equal(fragen.length, 1, 'no second question while one is open');
  antworte({ an: true, anzahl: 4 }); await fluss();
  assert.equal(el.tdSchalter.attr['aria-checked'], 'true');
  assert.equal(el.tdStand.text, 'AN');
  assert.equal(el.tdAnzahl.text, '4');
  assert.equal(el.tdSchalter.disabled, false);
  assert.equal(el.tdSchalter.fokus, 1, 'focus returns to the switch');
  assert.equal(aufrufe.length, 1, 'the question sends the consent, not the profile');
});

test('Switch on, question closed or answered with No: the switch stays off', async () => {
  for (const antwort of [null, { an: false, anzahl: 5 }]) {
    const { el, tdLaden, aufrufe, fragen } = baue({ anfrage: async () => ({ an: false, anzahl: 5 }), frage: async () => antwort });
    await tdLaden(); el.tdSchalter.onclick(); await fluss();
    assert.deepEqual([fragen, aufrufe.filter(([m]) => m === 'PUT')], [['tom'], []], 'the switch asks and sends nothing itself');
    assert.equal(el.tdSchalter.attr['aria-checked'], 'false', JSON.stringify(antwort));
    assert.equal(el.tdSchalter.disabled, false);
  }
});

test('Switch off: immediately, without a question; the withdrawal counts as the answer', async () => {
  const { el, tdLaden, aufrufe, fragen, widerrufe } = baue({ anfrage: async (m, p, d) => (m === 'PUT' ? { an: d.an, anzahl: 3 } : { an: true, anzahl: 3 }) });
  await tdLaden(); el.tdSchalter.onclick(); await fluss();
  assert.deepEqual(aufrufe[1], ['PUT', 'ich/trainingsdaten', { an: false, fassung: 2, fuer_konto: 'tom' }]);
  assert.equal(el.tdStand.text, 'AUS');
  assert.deepEqual([fragen, widerrufe], [[], ['tom']]);
});

test('Switch off fails: switch goes back, message appears, nothing is recorded as withdrawn', async () => {
  for (const [code, muster] of [[500, /nicht geklappt/], [0, /nicht geklappt/], [429, /Zu viele/], [412, /^Inzwischen ist ein anderes Konto angemeldet\. Bitte lade die Seite neu\.$/]]) {
    const { el, tdLaden, widerrufe } = baue({ anfrage: async (m) => { if (m === 'PUT') throw Fehler(code); return { an: true, anzahl: 5 }; } });
    await tdLaden(); el.tdSchalter.onclick(); await fluss();
    assert.equal(el.tdSchalter.attr['aria-checked'], 'true', `Code ${code}`);
    assert.equal(el.tdStand.text, 'AN');
    assert.equal(el.tdAnzahl.text, '5');
    assert.match(el.mTd.text, muster);
    assert.equal(el.tdSchalter.disabled, false);
    assert.deepEqual(widerrufe, []);
  }
});

test('profil.html loads the question before the settings script', () => {
  const roh = liesRoh('profil.html');
  assert.ok(roh.indexOf('assets/td-frage.js') > 0 && roh.indexOf('assets/td-frage.js') < roh.indexOf('assets/seite-profil-einstellungen.js'));
});

test('Löschen: Knopf öffnet nur den Dialog, DELETE erst nach Bestätigung, danach Zähler 0', async () => {
  const { el, tdLaden, aufrufe, dialoge } = baue({ anfrage: async (m) => (m === 'DELETE' ? { geloescht: 7 } : { an: true, anzahl: 7 }) });
  await tdLaden(); el.tdLoeschen.onclick(); await fluss();
  assert.deepEqual(dialoge, ['auf:dlgTd']);
  assert.ok(!aufrufe.some((a) => a[0] === 'DELETE'), 'ohne Bestätigung kein DELETE');
  assert.equal(el.tdAb.fokus, 1, 'Fokus auf ABBRECHEN');
  el.tdOk.onclick(); await fluss();
  assert.deepEqual(aufrufe.at(-1), ['DELETE', 'ich/trainingsdaten', { fuer_konto: 'tom' }]);
  assert.equal(el.tdAnzahl.text, '0');
  assert.equal(el.tdLoeschen.disabled, true);
  assert.equal(el.tdSchalter.attr['aria-checked'], 'true', 'Schalter bleibt unberührt');
  assert.deepEqual(dialoge, ['auf:dlgTd', 'zu:dlgTd']);
});

test('Delete with another account signed in meanwhile (412): nothing changes and the dialog asks to reload', async () => {
  const { el, tdLaden, dialoge } = baue({ anfrage: async (m) => { if (m === 'DELETE') throw Fehler(412); return { an: true, anzahl: 7 }; } });
  await tdLaden(); el.tdLoeschen.onclick(); el.tdOk.onclick(); await fluss();
  assert.equal(el.tdAnzahl.text, '7');
  assert.equal(el.mTdDlg.text, 'Inzwischen ist ein anderes Konto angemeldet. Bitte lade die Seite neu.');
  assert.ok(!dialoge.includes('zu:dlgTd'));
});

test('Löschen schlägt fehl: Dialog bleibt offen, Zähler bleibt, Meldung im Dialog', async () => {
  const { el, tdLaden, dialoge } = baue({ anfrage: async (m) => { if (m === 'DELETE') throw Fehler(500); return { an: true, anzahl: 7 }; } });
  await tdLaden(); el.tdLoeschen.onclick(); el.tdOk.onclick(); await fluss();
  assert.equal(el.tdAnzahl.text, '7');
  assert.match(el.mTdDlg.text, /Löschen hat nicht geklappt/);
  assert.equal(el.tdOk.disabled, false);
  assert.ok(!dialoge.includes('zu:dlgTd'));
});

test('Eigene Anmeldung: Zeile sichtbar und Daten geladen; gekoppeltes Gerät: ausgeblendet, keine Anfrage', async () => {
  const eigen = baue({ anfrage: async () => ({ an: false, anzahl: 2 }) });
  eigen.el.abTd.hidden = true; await eigen.kopfZeigen(); await fluss();
  assert.equal(eigen.el.abTd.hidden, false);
  assert.equal(eigen.aufrufe.length, 1);
  const geraet = baue({ anfrage: async () => ({ an: true, anzahl: 9 }), ich: { konto: 'tom', geraet: true } });
  geraet.el.abTd.hidden = false; await geraet.kopfZeigen(); await fluss();
  assert.equal(geraet.el.abTd.hidden, true);
  assert.equal(geraet.aufrufe.length, 0);
});

test('Username row: only for a player signed in with the own login', async () => {
  const anfrage = async () => ({ an: false, anzahl: 0 });
  for (const [ich, hidden] of [[{ konto: 'tom' }, false], [{ konto: 'tom', geraet: true }, true], [{ konto: 'tom', admin: true }, true], [{ konto: 'tom', rolle: 'admin' }, true]]) {
    const { el, kopfZeigen } = baue({ anfrage, ich });
    el.rowName.hidden = !hidden;
    await kopfZeigen(); await fluss();
    assert.equal(el.rowName.hidden, hidden, JSON.stringify(ich));
  }
});
