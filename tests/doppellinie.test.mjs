// The pages to choose a game have no footer: the room belongs to the games. The legal links are on the login page and,
// at every window height, on the profile, which every selection page links in one tap from the start page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const SELECTION = ['index', 'scoring', 'checkout', 'party'];

test('the selection pages have a list and no footer', () => {
  for (const name of SELECTION) {
    const page = lies(`${name}.html`);
    assert.match(page, /<nav class="liste"/, name);
    assert.doesNotMatch(page, /<footer|legal-links/, name);
  }
});

test('the last entry of a list has no divider below it at any height', () => {
  assert.match(lies('assets/vollbild.css'), /\n\.app>main>\.liste>:last-child\{border-bottom:0\}/);
});

test('the profile has the legal links and no window height hides them', () => {
  assert.match(lies('profil.html'), /<nav class="legal-links"[\s\S]*\/datenschutz\/[\s\S]*\/impressum\/[\s\S]*github\.com/);
  assert.doesNotMatch(lies('assets/vollbild.css'), /footer[^{}]*\{[^}]*display:none/);
  assert.match(lies('index.html'), /<a class="profil-link"[^>]*href="\/profil"/);
});
