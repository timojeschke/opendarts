// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: kleiner ZIP-Leser für eigene Caller (assets/caller-eigen.js). Keine Abhängigkeit; Entpacken nur mit DecompressionStream('deflate-raw').
   CALLER_ZIP.oeffnen(bytes, grenzen) liest das zentrale Verzeichnis und liefert je Eintrag { name (der Pfad im ZIP, nur als Text), groesse, lesen() }.
   Pfade dienen nie als Dateipfad, nur als Text für die Zuordnung (kein Zip-Slip). Grenzen: maxEintraege, maxDatei, maxGesamt (entpackte Summe aller gelesenen Einträge).
   Alles, was nicht passt (ZIP64, verschlüsselt, andere Kompression, zu groß, falsche Prüfsumme), wirft einen ZipFehler mit code; es wird nichts ausgeführt oder nachgeladen. */
(() => {
  'use strict';
  const EOCD = 0x06054b50, ZENTRAL = 0x02014b50, LOKAL = 0x04034b50, EOCD_MIN = 22, EOCD_SUCHE = EOCD_MIN + 0xffff;

  class ZipFehler extends Error { constructor(code) { super(code); this.code = code } }

  const TABELLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
    return t;
  })();
  function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABELLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

  function endeSuchen(v) {
    const von = Math.max(0, v.byteLength - EOCD_SUCHE);
    for (let i = v.byteLength - EOCD_MIN; i >= von; i--) if (v.getUint32(i, true) === EOCD) return i;
    throw new ZipFehler('kein-zip');
  }

  // Gibt die Einträge des zentralen Verzeichnisses zurück; prüft jede Länge gegen die Dateigröße
  function verzeichnis(bytes, maxEintraege) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (v.byteLength < EOCD_MIN) throw new ZipFehler('kein-zip');
    const e = endeSuchen(v);
    const platte = v.getUint16(e + 4, true), platteZ = v.getUint16(e + 6, true), anzahl = v.getUint16(e + 10, true);
    const groesse = v.getUint32(e + 12, true), start = v.getUint32(e + 16, true);
    if (anzahl === 0xffff || groesse === 0xffffffff || start === 0xffffffff) throw new ZipFehler('zip64');
    if (platte !== 0 || platteZ !== 0) throw new ZipFehler('kein-zip');
    if (anzahl > maxEintraege) throw new ZipFehler('zu-viele');
    if (start + groesse > e) throw new ZipFehler('kaputt');
    const eintraege = [], dec = new TextDecoder('utf-8');
    let p = start;
    for (let i = 0; i < anzahl; i++) {
      if (p + 46 > e || v.getUint32(p, true) !== ZENTRAL) throw new ZipFehler('kaputt');
      const n = v.getUint16(p + 28, true), x = v.getUint16(p + 30, true), k = v.getUint16(p + 32, true);
      if (p + 46 + n + x + k > e) throw new ZipFehler('kaputt');
      eintraege.push({
        pfad: dec.decode(bytes.subarray(p + 46, p + 46 + n)), flags: v.getUint16(p + 8, true), methode: v.getUint16(p + 10, true),
        crc: v.getUint32(p + 16, true), komp: v.getUint32(p + 20, true), groesse: v.getUint32(p + 24, true), offset: v.getUint32(p + 42, true),
      });
      p += 46 + n + x + k;
    }
    return eintraege;
  }

  // Entpackt höchstens `grenze` Bytes; mehr bricht ab (Zip-Bombe), ohne den Rest zu berechnen
  async function inflate(roh, grenze) {
    const leser = new Blob([roh]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const teile = []; let n = 0;
    try {
      for (;;) {
        const { done, value } = await leser.read();
        if (done) break;
        n += value.length;
        if (n > grenze) { await leser.cancel().catch(() => {}); throw new ZipFehler('zu-gross') }
        teile.push(value);
      }
    } catch (e) { throw e instanceof ZipFehler ? e : new ZipFehler('kaputt') }
    const aus = new Uint8Array(n); let o = 0;
    for (const t of teile) { aus.set(t, o); o += t.length }
    return aus;
  }

  async function auspacken(bytes, e, rest, maxDatei) {
    if (e.flags & 1) throw new ZipFehler('verschluesselt');
    if (e.methode !== 0 && e.methode !== 8) throw new ZipFehler('methode');
    if (e.komp === 0xffffffff || e.groesse === 0xffffffff) throw new ZipFehler('zip64');
    if (e.groesse > maxDatei) throw new ZipFehler('zu-gross');
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (e.offset + 30 > bytes.length || v.getUint32(e.offset, true) !== LOKAL) throw new ZipFehler('kaputt');
    const von = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
    if (von + e.komp > bytes.length) throw new ZipFehler('kaputt');
    const roh = bytes.subarray(von, von + e.komp), grenze = Math.min(maxDatei, rest.n);
    let aus;
    if (e.methode === 0) {
      if (e.komp !== e.groesse) throw new ZipFehler('kaputt');
      if (e.komp > grenze) throw new ZipFehler(rest.n < maxDatei ? 'zu-gesamt' : 'zu-gross');
      aus = roh.slice();
    } else {
      try { aus = await inflate(roh, grenze) } catch (f) { throw f.code === 'zu-gross' && rest.n < maxDatei ? new ZipFehler('zu-gesamt') : f }
    }
    rest.n -= aus.length;
    if (aus.length !== e.groesse || crc32(aus) !== e.crc) throw new ZipFehler('kaputt');
    return aus;
  }

  function oeffnen(bytes, { maxEintraege = 400, maxDatei = 2 * 1024 * 1024, maxGesamt = 60 * 1024 * 1024 } = {}) {
    if (typeof DecompressionStream !== 'function') throw new ZipFehler('kein-browser');
    const rest = { n: maxGesamt };
    return verzeichnis(bytes, maxEintraege)
      .filter((e) => !e.pfad.endsWith('/'))
      .map((e) => ({ name: e.pfad, groesse: e.groesse, lesen: () => auspacken(bytes, e, rest, maxDatei) }));
  }

  (typeof window === 'object' ? window : globalThis).CALLER_ZIP = { oeffnen, ZipFehler, crc32 };
})();
