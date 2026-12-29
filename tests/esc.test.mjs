// Every page with its own esc() must mask all HTML special characters (also ') and cope with null.
import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlDateien, lies } from './hilfe.mjs';

const seiten = htmlDateien().filter((d) => /const esc=/.test(lies(d)));

test('mehrere Seiten definieren esc()', () => {
  assert.ok(seiten.length >= 15, `nur ${seiten.length} Seiten mit esc()`);
});

// Profile and admin page need no esc(): they never hand a string to the HTML parser. lies() holds the page together with its own
// page scripts; shared modules (which have legitimate sinks) are not part of it.
const SINK = /\.(innerHTML|outerHTML)\s*\+?=(?!=)|\[\s*['"`](innerHTML|outerHTML)['"`]\s*\]\s*\+?=(?!=)|insertAdjacentHTML|document\.write(ln)?\s*\(|HTMLUnsafe|createContextualFragment|DOMParser|srcdoc/;

test('the sink pattern finds every way into the HTML parser and leaves reading alone', () => {
  for (const code of ["a.innerHTML=x", 'a.outerHTML += x', "a['innerHTML']=x", 'a["outerHTML"] += x', "a.insertAdjacentHTML('beforeend',x)", 'document.write(x)',
    'document.writeln(x)', 'a.setHTMLUnsafe(x)', 'Document.parseHTMLUnsafe(x)', 'r.createContextualFragment(x)', 'new DOMParser()', '<iframe srcdoc="">']) assert.match(code, SINK);
  for (const code of ['a.textContent=x', "a.innerHTML===''", 'if(a.innerHTML==x)', "const s=a['innerHTML']"]) assert.doesNotMatch(code, SINK);
});

for (const [datei, seitenskript] of [['profil.html', 'function profilOeffnen'], ['verwaltung.html', 'verwaltung.zahlen']]) {
  test(`${datei} and its page scripts build their content without HTML sinks`, () => {
    const text = lies(datei);
    assert.ok(text.includes(seitenskript), 'the page scripts are part of the checked text');
    assert.doesNotMatch(text, SINK);
  });
}

for (const datei of seiten) {
  test(`${datei}: esc() maskiert & < > " ' und ist null-sicher`, () => {
    const m = /const esc=(.+?);\r?\n/.exec(lies(datei));
    assert.ok(m, 'definition not found');
    const esc = new Function(`return ${m[1]}`)();
    assert.equal(esc(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
    assert.equal(esc(`<img src=x onerror='a()'>`), '&lt;img src=x onerror=&#39;a()&#39;&gt;');
    assert.equal(esc(null), '');
    assert.equal(esc(undefined), '');
    assert.equal(esc(7), '7');
  });
}

for (const datei of ['assets/erkennung.js', 'assets/td-frage.js']) {
  test(`${datei}: h() masks & < > " '`, () => {
    const m = /const h = (.+?);\r?\n/.exec(lies(datei));
    assert.ok(m, 'definition not found');
    const h = new Function(`return ${m[1]}`)();
    assert.equal(h(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
    assert.equal(h(7), '7');
  });
}
