// Jede Seite mit eigenem esc() muss alle HTML-Sonderzeichen maskieren (auch ') und null vertragen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlDateien, lies } from './hilfe.mjs';

const seiten = htmlDateien().filter((d) => /const esc=/.test(lies(d)));

test('mehrere Seiten definieren esc()', () => {
  assert.ok(seiten.length >= 17, `nur ${seiten.length} Seiten mit esc()`);
});

for (const datei of seiten) {
  test(`${datei}: esc() maskiert & < > " ' und ist null-sicher`, () => {
    const m = /const esc=(.+?);\r?\n/.exec(lies(datei));
    assert.ok(m, 'Definition nicht lesbar');
    const esc = new Function(`return ${m[1]}`)();
    assert.equal(esc(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
    assert.equal(esc(`<img src=x onerror='a()'>`), '&lt;img src=x onerror=&#39;a()&#39;&gt;');
    assert.equal(esc(null), '');
    assert.equal(esc(undefined), '');
    assert.equal(esc(7), '7');
  });
}
