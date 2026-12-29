// One game played on the page and on the rule model at the same time.
// Every input goes to both sides; the flat states are compared after each input. The model never reads the page.
// How undo and correction are played depends on def.undo (see the description file of the game):
//   'schritt'  x01: the model has no undo; the engine replays the event list that held before the dart or correction.
//   'aufnahme' cricket: BACK takes back the last input of the running visit (a dart or a correction); the engine replays the event list that held before it.
//   'modell'   the model itself knows undo and fix events (and counts the misses of an empty visit), the engine only passes them on.
import { ersterUnterschied, ausgenommeneFelder } from './modelle.mjs';
import { kurz } from './darts.mjs';
import { endeUnterschied } from './ende-pruefung.mjs';
import { mitBilanz, statistikUnterschied } from './statistik.mjs';
import { inhaltUnterschied } from './inhalt-pruefung.mjs';
import { endeBildUnterschied } from './ende-bild.mjs';

const MISS = { n: 0, m: 0 };
const UNDO_TIEFE = 60;   // the x01 page keeps this many undo steps (UNDO.slice(-60))
const FIX_VON_1 = 1;      // model fix events count the darts of the visit from 1

const dartEreignis = (d) => ({ type: 'dart', n: d.n, m: d.m });
const NEXT = { type: 'next' };

export class Partie {
  // def: description of the game, modell: { start, step }, sicht: page adapter, optionen: model options
  constructor({ def, modell, sicht, optionen, tagZaehler = null, bekannt = [] }) {
    this.bekannt = bekannt;   // flags of the known deviations (bekannte-abweichungen.json, s2); def.ausnahmen says which fields they leave out
    this.def = def; this.modell = def.bilanz ? mitBilanz(modell, def.bilanz) : modell; this.sicht = sicht; this.optionen = optionen; this.tagZaehler = tagZaehler;
    this.zustand = this.modell.start(optionen);
    this.base = this.zustand;   // model state the event list starts from: the game start, in x01 the start of the running leg
    this.log = [];
    this.undoLogs = [];   // x01 only: the event lists before each dart and correction (what the page's UNDO snapshots hold)
    this.besuchLogs = [];  // cricket only: the same, for the running visit
    this.protokoll = [];  // every input in order, for the report of a deviation
    this.korrekturInAufnahme = false;   // a correction was made in the running visit
    this.endeBasis = null;              // the page state before the OK that ended the game (def.endeGehalten)
    this.ohneKorrekturNachEnde = false;  // known deviation "korrNachSpielEnde", see s2-partien.mjs
    this.aufgeschoben = null;           // def.aufgeschoben when the game has the known deviation "aufschub", see s2-partien.mjs
    this.offen = null;   // cricket only: the open correction { liste: the darts as the page shows them, held ones included, stapel: the lists before each correction }
    this.letzteRegeln = this.zustand.rules;
    this.zaehle(this.zustand.rules);
  }

  zaehle(tags) { if (this.tagZaehler) for (const t of tags) this.tagZaehler.set(t, (this.tagZaehler.get(t) || 0) + 1); }
  // A game without an end (121, 61) sets def.eingabenMax, a number or a function of the options: S2 stops it after that many inputs.
  get fertig() {
    const max = typeof this.def.eingabenMax === 'function' ? this.def.eingabenMax(this.optionen) : this.def.eingabenMax;
    return this.def.beendet(this.zustand) || (max > 0 && this.protokoll.length >= max);
  }
  // The visit's dart events: the model counts them.
  get aufnahme() { return this.log.slice(this.log.length - this.def.aufnahmeDarts(this.zustand)).map((e) => ({ n: e.n, m: e.m })); }

  schritt(ereignis) {
    this.zustand = this.modell.step(this.zustand, ereignis);
    this.letzteRegeln = this.zustand.rules;
    this.zaehle(this.zustand.rules);
    this.log.push(ereignis);
  }

  // null when page and model agree, otherwise the first differing field with both values
  vergleich() {
    const ist = this.sicht.zustand(), soll = this.def.flach(this.zustand);
    // Fields not compared now: those of a known deviation (def.ausnahmen), those the page settles only at OK (def.aufgeschoben) and those an open correction changes.
    const ausnahmen = ausgenommeneFelder(this.def, this.bekannt, soll, ist);
    const offeneKorrektur = this.korrOffen ? this.def.korrOffenFelder?.(this.zustand) ?? [] : [];
    for (const feld of [...(this.aufgeschoben ? this.aufgeschoben(this.zustand, ist) : []), ...offeneKorrektur]) ausnahmen.set(feld, feld);
    const diff = ersterUnterschied(this.def, ist, soll, ausnahmen)
      || this.endeGehalten(ist)
      || endeUnterschied(this.def, this.sicht, ist, this.zustand)
      || statistikUnterschied(this.def, this.sicht, this.zustand) || inhaltUnterschied(this.def, this.sicht, this.zustand);
    return diff && { ...diff, regeln: this.letzteRegeln };
  }

  // After the OK that ends the game the page still shows part of the last visit (known deviation game-end-display, the sheet empties it):
  // def.endeGehalten(before the OK, now) names what it may show; any other value is a difference.
  endeGehalten(app) {
    return this.endeBasis && app.over ? this.def.endeGehalten(this.endeBasis, app) : null;
  }

  // The end screen of the page against the model, once at the end of a game (it opens the statistics screen, so nothing may follow).
  endeBild() {
    if (this.sicht.zustand().endeWartet) { const offen = this.weiter(); if (offen) return offen; }   // the player presses OK at the end question
    const diff = endeBildUnterschied(this.def, this.sicht, this.zustand);
    return diff && { ...diff, regeln: this.letzteRegeln };
  }

  // The page is in a correction mode in which it has decided nothing yet (def.verdeckteKorrektur): nothing is compared inside it.
  korrModus() { return this.def.verdeckteKorrektur === true && this.sicht.korrOffen(); }

  wurf(d) {
    // The page takes no dart while a correction is open (only OK closes it): both sides stay as they are.
    if (this.korrOffen) { this.protokoll.push(`${kurz(d)}!`); this.sicht.wurf(d); return this.vergleich(); }
    this.protokoll.push(kurz(d));
    this.merkeUndo();
    this.schritt(dartEreignis(d));
    this.sicht.wurf(d);
    return this.vergleich();
  }

  // The question of a finished attempt (check, bust, not checked) is open in the model: the page takes no dart until OK.
  // Games that know the open correction only (def.offeneKorrektur); the model of such a game keeps the result until the next visit.
  get frageOffen() {
    if (!this.def.offeneKorrektur || this.fertig || this.korrOffen) return false;
    const r = this.def.flach(this.zustand).attemptResult;
    return r !== null && r !== undefined && !(Array.isArray(r) && r.every((v) => v === null));
  }

  // A dart while the question is open: the model rejects it, so the page is asked and must stay as it is. Where the model accepts it, it is a normal dart.
  wurfBeiFrage(d) {
    try { this.modell.step(this.zustand, dartEreignis(d)); } catch {
      this.protokoll.push(`${kurz(d)}?`);
      this.zaehle(['dart/question']);
      this.sicht.wurf(d);
      return this.vergleich();
    }
    return this.wurf(d);
  }

  // The dart would decide the match (def.matchKorrektur).
  entscheidet(d) { return !this.fertig && this.def.beendet(this.modell.step(this.zustand, dartEreignis(d))); }

  // The dart decides the match and the player presses KORRIGIEREN on the question instead of OK: corrections as usual, then OK.
  // Nothing is compared at the dart itself, the page has not decided yet; it has to ask the question.
  wurfMitKorrektur(d, erste, schritte) {
    this.protokoll.push(kurz(d), 'MATCH-KORR');
    this.merkeUndo();
    this.schritt(dartEreignis(d));
    this.sicht.wurf(d, true);
    const fehlt = this.matchFrageFehlt();
    if (fehlt) return fehlt;
    this.zaehle(this.def.partieTags);
    return this.korrigiereFolge(erste, schritte);
  }

  // The page has to show the question that decides the match (def.matchKorrektur).
  matchFrageFehlt() { return this.sicht.matchFrage() ? null : { feld: 'matchFrage', a: false, b: true, regeln: this.letzteRegeln }; }

  // A dart after the end of the game: where the model rejects it (a full visit) the page is not asked, both sides refuse and there is nothing to compare.
  wurfNachEnde(d) {
    try { this.modell.step(this.zustand, dartEreignis(d)); } catch { return null; }
    return this.wurf(d);
  }

  get korrOffen() { return !!this.sicht.korrOffen?.(); }

  // OK: on an empty visit the page books three misses first (its "visit done" button), so the model gets them too.
  weiter() {
    if (this.korrOffen) this.druckeKorrOk();   // the OK of a correction still open comes first
    this.protokoll.push('OK');
    this.korrekturInAufnahme = false;
    const legEnde = this.zustand.legWinner !== null && this.zustand.legWinner !== undefined;
    if (this.def.undo !== 'modell' && this.def.aufnahmeDarts(this.zustand) === 0) for (let i = 0; i < 3; i++) { this.merkeUndo(); this.schritt(dartEreignis(MISS)); }
    this.schritt(NEXT);
    this.besuchLogs = [];
    if (legEnde) { this.undoLogs = []; this.base = this.zustand; this.log = []; }   // the page drops its undo steps when a leg is won
    const vorher = this.def.endeGehalten ? this.sicht.zustand() : null;
    this.sicht.weiter();
    if (vorher && !vorher.over && this.sicht.zustand().over) this.endeBasis = vorher;
    return this.vergleich();
  }

  merkeUndo() {
    if (this.def.undo === 'aufnahme') { this.besuchLogs.push(this.log.slice()); return; }
    if (this.def.undo !== 'schritt') return;
    this.undoLogs.push(this.log.slice());
    if (this.undoLogs.length > UNDO_TIEFE) this.undoLogs.shift();
  }

  kannZurueck() {
    if (this.def.undo === 'modell') return true;   // the model decides; undo with nothing to take back must change nothing
    return (this.def.undo === 'schritt' ? this.undoLogs : this.besuchLogs).length > 0;
  }

  // Undo. x01: back to the state before the last dart or correction, also across a change of player.
  // cricket: the last input of the running visit. Without anything to undo the page must not change.
  zurueck() {
    this.protokoll.push('UNDO');
    if (this.def.undo === 'modell') { this.zaehle(this.def.undoTags?.(this.zustand) ?? []); this.schritt({ type: 'undo' }); }
    else if (this.kannZurueck()) this.neuAus((this.def.undo === 'schritt' ? this.undoLogs : this.besuchLogs).pop());
    this.sicht.zurueck();
    // In a hidden correction mode UNDO takes back the last correction; the mode stays open while an earlier one is still open.
    return this.korrModus() ? null : this.vergleich();
  }

  // Correction of dart i of the running visit. The model replays the visit; a dart after the end of the visit (bust, win) is dropped.
  // Would the correction drop later darts of the visit? Only for a game whose model corrects by itself (def.undo 'modell').
  kuerztKorrektur(i, d) {
    if (this.def.undo !== 'modell') return false;
    const danach = this.modell.step(this.zustand, { type: 'fix', i: i + FIX_VON_1, n: d.n, m: d.m });
    return danach.visit.length < this.zustand.visit.length;
  }

  korrigiere(i, d) {
    this.protokoll.push(`KORR${i + 1}:${kurz(d)}`);
    this.korrekturInAufnahme = true;
    if (this.def.undo === 'modell') {
      this.schritt({ type: 'fix', i: i + FIX_VON_1, n: d.n, m: d.m });
      this.sicht.korrigiereOffen(i, d);
      this.sicht.korrOk();
      return this.vergleich();
    }
    this.merkeUndo();
    const neueAufnahme = this.aufnahme.map((x, k) => (k === i ? { n: d.n, m: d.m } : x));
    const gespielt = this.spieleAufnahme(neueAufnahme);
    if (this.def.korrekturTags) this.zaehle(this.def.korrekturTags(this.zustand, gespielt, neueAufnahme.length));
    this.sicht.korrigiereOffen(i, d);
    this.sicht.korrOk();
    return this.vergleich();
  }

  // Replays the running visit with the given darts from its start (engine replay, def.undo 'aufnahme'); darts after the end of the visit or the game do not count. Returns how many counted.
  spieleAufnahme(liste) {
    this.neuAus(this.log.slice(0, this.log.length - this.def.aufnahmeDarts(this.zustand)));
    let gespielt = 0;
    for (const x of liste) {
      if (this.fertig || this.def.aufnahmeEnde(this.zustand)) break;
      this.schritt(dartEreignis(x));
      gespielt++;
    }
    return gespielt;
  }

  // The first dart of the list (or null) whose correction of dart i ends the visit early (later darts are held), decides the game or puts the seat out.
  // For the last dart of the visit only the last two can happen.
  findeHaltendeKorrektur(i, darts) {
    if (this.def.undo !== 'modell') return this.findeHaltendeAufnahme(i, darts);
    const vorher = this.zustand;
    return darts.find((d) => {
      const danach = this.modell.step(vorher, { type: 'fix', i: i + FIX_VON_1, n: d.n, m: d.m });
      return danach.visit.length < vorher.visit.length || (this.def.beendet(danach) && !this.def.beendet(vorher)) || JSON.stringify(danach.out) !== JSON.stringify(vorher.out);
    }) || null;
  }

  // The same question for a game the engine replays: the replay is tried on the model without touching the engine.
  findeHaltendeAufnahme(i, darts) {
    const vorher = this.zustand, liste = this.aufnahme;
    let start = this.base;
    for (const e of this.log.slice(0, this.log.length - liste.length)) start = this.modell.step(start, e);
    return darts.find((d) => {
      let z = start, gespielt = 0;
      for (const x of liste.map((y, k) => (k === i ? d : y))) {
        if (this.def.beendet(z) || this.def.aufnahmeEnde(z)) break;
        z = this.modell.step(z, dartEreignis(x));
        gespielt++;
      }
      return gespielt < liste.length || (this.def.beendet(z) && !this.def.beendet(vorher));
    }) || null;
  }

  // A correction that is not confirmed yet (def.offeneKorrektur: the page keeps the later darts of the visit until OK).
  korrigiereOffen(i, d) {
    this.protokoll.push(`KORR${i + 1}:${kurz(d)}`);
    this.korrekturInAufnahme = true;
    if (this.def.undo !== 'modell') {
      this.offen = this.offen || { liste: this.aufnahme, stapel: [] };
      this.merkeUndo();
      this.offen.stapel.push(this.offen.liste);
      this.offen.liste = this.offen.liste.map((x, k) => (k === i ? { n: d.n, m: d.m } : x));
      const gespielt = this.spieleAufnahme(this.offen.liste);
      if (this.def.undo === 'schritt') this.offen.liste = this.offen.liste.slice(0, gespielt);   // x01: darts after a check or bust leave the visit at once
      this.sicht.korrigiereOffen(i, d);
      return null;   // the page decides at OK: nothing is compared while the correction is open
    }
    this.schritt({ type: this.def.offeneKorrektur === 'fix' ? 'fix' : 'fixopen', i: i + FIX_VON_1, n: d.n, m: d.m });
    this.sicht.korrigiereOffen(i, d);
    return this.korrModus() ? null : this.vergleich();   // a correction the page refuses leaves no mode and is compared at once
  }

  // OK of an open correction, an input of its own: the page closes the correction mode, no rule changes. Without an open correction nothing happens.
  korrOk() {
    this.druckeKorrOk();
    return this.vergleich();
  }

  druckeKorrOk() {
    this.protokoll.push('KORR-OK');
    if (this.def.undo !== 'modell') {
      const o = this.offen;
      this.offen = null;
      if (o && this.def.korrekturTags) this.zaehle(this.def.korrekturTags(this.zustand, this.def.aufnahmeDarts(this.zustand), o.liste.length));
    } else if (this.def.offeneKorrektur !== 'fix') {
      this.schritt({ type: 'ok' });
    }
    this.sicht.korrOk();
  }

  // BACK while a correction is open: it takes that correction back, the correction mode stays open until OK.
  zurueckOffen() {
    this.protokoll.push('BACK-OFFEN');
    if (this.def.undo !== 'modell') {
      this.neuAus((this.def.undo === 'schritt' ? this.undoLogs : this.besuchLogs).pop());
      this.offen.liste = this.offen.stapel.pop();
      this.sicht.zurueck(true);
      if (this.offen.stapel.length) return null;
      // The only open correction is gone, the visit stands as before: page and model agree again.
      // A visit that decides the match waits for its question instead.
      return this.def.matchKorrektur && this.fertig ? this.matchFrageFehlt() : this.vergleich();
    }
    // The sheet ignores every input after the end of the game, the page keeps the correction that ended it open until OK: BACK takes it back (known deviation "korrNachSpielEnde").
    if (this.def.beendet(this.zustand)) this.neuAus(this.log.slice(0, -1));
    else this.schritt({ type: 'undo' });
    this.sicht.zurueck();
    return this.vergleich();
  }

  // The darts of the running visit as the page shows them while a correction is open (held darts included).
  get offeneDarts() { return this.offen ? this.offen.liste.length : this.def.aufnahmeDarts(this.zustand); }

  // One to three corrections before OK, BACK between them as the player does it, then OK.
  // schritte: 'zurueck' (BACK takes back exactly the last open correction) or a function giving { i, dart } from the number of darts the page shows while the corrections are open (held darts included).
  korrigiereFolge(erste, schritte) {
    let diff = this.korrigiereOffen(erste.i, erste.dart);
    for (const schritt of schritte) {
      if (diff) return diff;
      if (schritt === 'zurueck') { diff = this.zurueckOffen(); continue; }
      if (this.ohneKorrekturNachEnde && this.def.beendet(this.zustand)) break;   // a second correction after the one that ended the game: the sheet ignores it, the page takes it
      const naechste = schritt(this.offeneDarts);
      diff = this.korrigiereOffen(naechste.i, naechste.dart);
    }
    return diff || this.korrOk();
  }

  neuAus(ereignisse) {
    this.zustand = this.base; this.log = [];
    for (const e of ereignisse) { this.zustand = this.modell.step(this.zustand, e); this.log.push(e); }
    this.letzteRegeln = this.zustand.rules;
  }
}
