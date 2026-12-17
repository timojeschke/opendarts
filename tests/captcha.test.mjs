// assets/konto.js: Captcha-Löser (Proof-of-Work, ALTCHA-Prinzip) und die Aufrufe für Registrierung und Passwort vergessen.
// Läuft ohne Browser und ohne Netz: fetch ist ersetzt, SHA-256 kommt aus Node (webcrypto).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash, webcrypto } from 'node:crypto';
import { lies } from './hilfe.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');

function lade({ protokoll = 'https:', kryptoSubtle = webcrypto.subtle, antworten = [], setTimeout: st = (f) => { f(); return 0; } } = {}) {
  const ls = {};
  const aufrufe = [];
  const fenster = {
    addEventListener() {}, localStorage: {
      getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; },
    },
  };
  const ctx = {
    window: fenster, location: { protocol: protokoll, pathname: '/login', search: '' }, localStorage: fenster.localStorage,
    document: { readyState: 'loading', addEventListener() {} }, crypto: { subtle: kryptoSubtle }, console, setTimeout: st, clearTimeout() {},
    TextEncoder, URLSearchParams,
    fetch: async (url, init) => {
      aufrufe.push({ url: String(url), methode: init.method, body: init.body ? JSON.parse(init.body) : undefined });
      const a = antworten.shift() || { status: 404, json: {} };
      return { ok: a.status < 400, status: a.status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => a.json };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  return { Konto: fenster.Konto, aufrufe };
}

function aufgabe(zahl, max = 3000, salz = 'ab12cd34ef56ab12cd34ef56') {
  return { algorithmus: 'SHA-256', salz, expires: 4102444800, challenge: sha(`${salz}|${zahl}`), max, signatur: 'f'.repeat(64) };
}

test('Löser findet die Zahl (Anfang, Mitte, Ende, Häppchengrenze)', async () => {
  const { Konto } = lade();
  for (const zahl of [0, 1, 499, 500, 1234, 2999, 3000]) {
    assert.equal(await Konto.captchaLoesen(aufgabe(zahl)), zahl, `Zahl ${zahl}`);
  }
});

test('Löser gibt Fortschritt zwischen 0 und 1 zurück und endet vor dem Maximum nicht zu früh', async () => {
  const { Konto } = lade();
  const werte = [];
  assert.equal(await Konto.captchaLoesen(aufgabe(2000), (p) => werte.push(p)), 2000);
  assert.ok(werte.length >= 3);
  assert.ok(werte.every((p) => p > 0 && p <= 1));
  assert.deepEqual(werte, [...werte].sort((a, b) => a - b));
});

test('Löser meldet einen Fehler, wenn es keine Lösung gibt', async () => {
  const { Konto } = lade();
  const a = aufgabe(10, 1000);
  a.challenge = sha('nichts');
  await assert.rejects(() => Konto.captchaLoesen(a), (e) => e.code === 0);
});

test('Löser lehnt fremde Algorithmen und kaputte Aufgaben ab', async () => {
  const { Konto } = lade();
  await assert.rejects(() => Konto.captchaLoesen({ ...aufgabe(1), algorithmus: 'MD5' }), (e) => e.code === 0);
  await assert.rejects(() => Konto.captchaLoesen({ ...aufgabe(1), max: -1 }), (e) => e.code === 0);
  await assert.rejects(() => Konto.captchaLoesen({ ...aufgabe(1), max: 'viel' }), (e) => e.code === 0);
  await assert.rejects(() => Konto.captchaLoesen(null), (e) => e.code === 0);
});

test('Ohne SubtleCrypto (unsicherer Kontext) kommt ein klarer Fehler statt einer Endlosschleife', async () => {
  const { Konto } = lade({ kryptoSubtle: null });
  await assert.rejects(() => Konto.captchaLoesen(aufgabe(5)), (e) => e.code === 0 && e.message === 'kein-crypto');
});

test('Mit Standardwert des Servers (60000) rechnet der Löser in vertretbarer Zeit', async () => {
  const { Konto } = lade();
  const t0 = Date.now();
  assert.equal(await Konto.captchaLoesen(aufgabe(59999, 60000)), 59999);
  assert.ok(Date.now() - t0 < 20000, 'Schlimmster Fall unter 20 s auf dem Testrechner');
});

test('registrieren: holt ein Captcha, löst es und sendet es mit', async () => {
  const c = aufgabe(777);
  const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: c }, { status: 200, json: { ok: true } }] });
  const r = await Konto.registrieren({ name: 'Max Muster', mail: 'max@beispiel.test', passwort: 'geheimes-passwort-1' });
  assert.deepEqual(r, { ok: true });
  assert.equal(aufrufe[0].url, '/api/captcha');
  assert.equal(aufrufe[0].methode, 'GET');
  assert.equal(aufrufe[1].url, '/api/registrieren');
  assert.equal(aufrufe[1].methode, 'POST');
  assert.deepEqual(aufrufe[1].body, { name: 'Max Muster', mail: 'max@beispiel.test', passwort: 'geheimes-passwort-1', zusatzinfo: '', captcha: { ...c, zahl: 777 } });
});

test('passwortVergessen: Captcha wird mitgeschickt', async () => {
  const c = aufgabe(42);
  const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: c }, { status: 200, json: { ok: true } }] });
  await Konto.passwortVergessen('lena');
  assert.equal(aufrufe[1].url, '/api/passwort-vergessen');
  assert.deepEqual(aufrufe[1].body, { kennung: 'lena', zusatzinfo: '', captcha: { ...c, zahl: 42 } });
});

test('Honeypot-Feld wird unverändert mitgesendet', async () => {
  const c = aufgabe(5);
  const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: c }, { status: 200, json: { ok: true } }, { status: 200, json: c }, { status: 200, json: { ok: true } }] });
  await Konto.registrieren({ name: 'Max Muster', mail: 'max@beispiel.test', passwort: 'geheimes-passwort-1', zusatzinfo: 'http://spam.example' });
  assert.equal(aufrufe[1].body.zusatzinfo, 'http://spam.example');
  await Konto.passwortVergessen('lena', null, 'x');
  assert.equal(aufrufe[3].body.zusatzinfo, 'x');
});

test('Captcha: der Client wartet die vom Server genannte Mindestzeit ab', async () => {
  const c = { ...aufgabe(9), warten: 3000 };
  const frist = [];
  const { Konto } = lade({ antworten: [{ status: 200, json: c }, { status: 200, json: { ok: true } }], setTimeout: (f, ms) => { frist.push(ms); f(); return 0; } });
  await Konto.passwortVergessen('lena');
  assert.ok(frist.some((ms) => ms > 0 && ms <= 3000), JSON.stringify(frist));
});

test('Code bestätigen und neues Passwort setzen: richtige Pfade und Felder', async () => {
  const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: { konto: 'max.muster' } }, { status: 200, json: { ok: true } }] });
  await Konto.registrierungBestaetigen('max@beispiel.test', '123456', 'Max Muster', 'geheimes-pw-1');
  await Konto.passwortNeu('max@beispiel.test', '654321', 'neues-passwort-2');
  assert.equal(aufrufe[0].url, '/api/registrieren/bestaetigen');
  assert.deepEqual(aufrufe[0].body, { mail: 'max@beispiel.test', code: '123456', name: 'Max Muster', passwort: 'geheimes-pw-1' });
  assert.equal(aufrufe[1].url, '/api/passwort-neu');
  assert.deepEqual(aufrufe[1].body, { mail: 'max@beispiel.test', code: '654321', passwort: 'neues-passwort-2' });
});

test('Serverfehler erreichen die Seite mit Code und Text', async () => {
  const { Konto } = lade({ antworten: [{ status: 200, json: aufgabe(3) }, { status: 409, json: { fehler: 'Diesen Namen gibt es schon.' } }] });
  await assert.rejects(() => Konto.registrieren({ name: 'A B', mail: 'a@b.test', passwort: 'x'.repeat(8) }),
    (e) => e.code === 409 && e.message === 'Diesen Namen gibt es schon.');
});

test('Ohne Server (file://) bleibt alles still: Fehler 0, keine Anfrage', async () => {
  const { Konto, aufrufe } = lade({ protokoll: 'file:' });
  await assert.rejects(() => Konto.passwortVergessen('lena'), (e) => e.code === 0);
  assert.equal(aufrufe.length, 0);
});

test('Captcha vorbereiten: registrieren nimmt das vorbereitete, ohne neuen Abruf', async () => {
  const c = aufgabe(11);
  const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: c }, { status: 200, json: { ok: true } }] });
  Konto.captchaVorbereiten();
  Konto.captchaVorbereiten();   // zweiter Aufruf holt kein zweites
  await new Promise((f) => setTimeout(f, 50));
  await Konto.registrieren({ name: 'Max Muster', mail: 'max@beispiel.test', passwort: 'geheimes-passwort-1' });
  assert.deepEqual(aufrufe.map((a) => a.url), ['/api/captcha', '/api/registrieren']);
  assert.deepEqual(aufrufe[1].body.captcha, { ...c, zahl: 11 });
});

test('Captcha vorbereiten: wird nur einmal verwendet, danach kommt ein frisches', async () => {
  const c1 = aufgabe(3), c2 = aufgabe(4, 3000, 'cd34ef56ab12cd34ef56ab12');
  const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: c1 }, { status: 200, json: { ok: true } }, { status: 200, json: c2 }, { status: 200, json: { ok: true } }] });
  Konto.captchaVorbereiten();
  await Konto.passwortVergessen('lena');
  await Konto.passwortVergessen('lena');
  assert.deepEqual(aufrufe.map((a) => a.url), ['/api/captcha', '/api/passwort-vergessen', '/api/captcha', '/api/passwort-vergessen']);
  assert.equal(aufrufe[3].body.captcha.zahl, 4);
});

test('Captcha vorbereiten: scheitert das Vorbereiten, holt der Absender ein frisches', async () => {
  const c = aufgabe(6);
  const { Konto, aufrufe } = lade({ antworten: [{ status: 429, json: { fehler: 'zu viele' } }, { status: 200, json: c }, { status: 200, json: { ok: true } }] });
  Konto.captchaVorbereiten();
  const r = await Konto.passwortVergessen('lena');
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(aufrufe.map((a) => a.url), ['/api/captcha', '/api/captcha', '/api/passwort-vergessen']);
});

// N-E: Läuft das Captcha ab oder ist es ungültig (400), holt der Client einmal still ein neues und sendet erneut.
const captchaFehler = { status: 400, json: { fehler: 'Captcha ungültig oder abgelaufen. Bitte die Seite neu laden.' } };

test('Captcha ungültig (400): registrieren holt einmal still ein neues und sendet erneut', async () => {
  const c1 = aufgabe(3), c2 = aufgabe(4, 3000, 'cd34ef56ab12cd34ef56ab12');
  const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: c1 }, captchaFehler, { status: 200, json: c2 }, { status: 200, json: { ok: true } }] });
  const r = await Konto.registrieren({ name: 'Max Muster', mail: 'max@beispiel.test', passwort: 'geheimes-passwort-1' });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(aufrufe.map((a) => a.url), ['/api/captcha', '/api/registrieren', '/api/captcha', '/api/registrieren']);
  assert.equal(aufrufe[1].body.captcha.zahl, 3);
  assert.equal(aufrufe[3].body.captcha.zahl, 4, 'der zweite Versuch trägt das neue Captcha');
  assert.equal(aufrufe[3].body.mail, 'max@beispiel.test');
});

test('Captcha ungültig (400): passwortVergessen ebenso, mit vorbereitetem Captcha', async () => {
  const c1 = aufgabe(3), c2 = aufgabe(4, 3000, 'cd34ef56ab12cd34ef56ab12');
  const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: c1 }, captchaFehler, { status: 200, json: c2 }, { status: 200, json: { ok: true } }] });
  Konto.captchaVorbereiten();
  assert.deepEqual(await Konto.passwortVergessen('lena'), { ok: true });
  assert.deepEqual(aufrufe.map((a) => a.url), ['/api/captcha', '/api/passwort-vergessen', '/api/captcha', '/api/passwort-vergessen']);
  assert.equal(aufrufe[3].body.captcha.zahl, 4);
});

test('Captcha ungültig (400): nur ein zweiter Versuch, dann erreicht der Fehler die Seite', async () => {
  const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: aufgabe(3) }, captchaFehler, { status: 200, json: aufgabe(4) }, captchaFehler, { status: 200, json: aufgabe(5) }] });
  await assert.rejects(Konto.registrieren({ name: 'Max Muster', mail: 'max@beispiel.test', passwort: 'geheimes-passwort-1' }), (e) => e.code === 400 && /Captcha/.test(e.message));
  assert.equal(aufrufe.filter((a) => a.url === '/api/registrieren').length, 2);
});

test('Andere Fehler (400 anderer Art, 429, 409) werden nicht wiederholt', async () => {
  for (const status of [400, 409, 429]) {
    const { Konto, aufrufe } = lade({ antworten: [{ status: 200, json: aufgabe(3) }, { status, json: { fehler: 'Diesen Namen gibt es schon.' } }, { status: 200, json: aufgabe(4) }] });
    await assert.rejects(Konto.registrieren({ name: 'Max Muster', mail: 'max@beispiel.test', passwort: 'geheimes-passwort-1' }), (e) => e.code === status, String(status));
    assert.equal(aufrufe.length, 2, `Status ${status}: kein zweiter Abruf`);
  }
});
