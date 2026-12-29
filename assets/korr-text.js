// SPDX-License-Identifier: AGPL-3.0-or-later
// Correction hint texts for the board overlay, translated once per page load.
// They live in CSS custom properties because the overlay shows them via `content: var(...)`.
if (window.Sprache) {
  const stil = document.documentElement.style;
  stil.setProperty('--korr-text',JSON.stringify(Sprache.t('AUF DER SCHEIBE TIPPEN')));
  stil.setProperty('--korr-text-kurz',JSON.stringify(Sprache.t('NEU TIPPEN')));
  stil.setProperty('--korr-hint',JSON.stringify(Sprache.t('DART ANTIPPEN ODER OK')));
}
