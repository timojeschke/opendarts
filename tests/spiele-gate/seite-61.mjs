// Page adapter for 61.html: the same page script as 121, in the mode 61 (the address decides, see seite-121.mjs).
import { neuesSpielImModus } from './seite-121.mjs';

export const neuesSpiel = (opt, next) => neuesSpielImModus(61, opt, next);
