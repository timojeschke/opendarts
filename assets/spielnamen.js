// SPDX-License-Identifier: AGPL-3.0-or-later
"use strict";
/* Display names of the games by their key in the API (translated). Load after sprache.js and sprache-en.js. */
const SPIELE = { x01: Sprache.t('Match X01'), random: Sprache.t('Random Checkout'), '121': Sprache.t('121 Checkout'), '61': Sprache.t('61 Checkout'), leiter170: Sprache.t('170-Leiter'), bobs27: Sprache.t('Bob’s 27'), doppelrunde: Sprache.t('Doppel-Runde'),
  '100darts': Sprache.t('100 Darts'), t20: Sprache.t('T20-Training'), halveit: Sprache.t('Halve-It'), killer: Sprache.t('Killer'), cricket: Sprache.t('Cricket'), atc: Sprache.t('Around the Clock'), shanghai: Sprache.t('Shanghai'), baseball: Sprache.t('Baseball') };
const spielName = s => SPIELE[s] || String(s || '').toUpperCase();
