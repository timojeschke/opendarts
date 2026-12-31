// Loads the classic scripts of the tournament page into one vm realm, with the real kernel and a fake localStorage.
import vm from 'node:vm';
import { liesRoh } from './hilfe.mjs';
import { SpracheDe } from './sprache-de.mjs';

export const KERNEL = ['pairings', 'table', 'knockout', 'schedule', 'restore'].map((f) => 'assets/tournament-' + f + '.js')
  .concat('assets/tournament.js');

export function fakeStorage(entries = {}) {
  const data = { ...entries };
  const storage = {
    data, full: false, locked: false,
    getItem(key) { if (storage.locked) throw new Error('SecurityError'); return key in data ? data[key] : null; },
    setItem(key, value) { if (storage.full || storage.locked) throw new Error('QuotaExceededError'); data[key] = String(value); },
    removeItem(key) { if (storage.locked) throw new Error('SecurityError'); delete data[key]; },
  };
  return storage;
}

// A window with the kernel and the given scripts; extra: further globals (document, location, …)
export function loadWindow(scripts, { storage = fakeStorage(), extra = {} } = {}) {
  const window = { console: { warn() {} }, Sprache: SpracheDe, localStorage: storage, location: { protocol: 'https:' }, ...extra };
  window.window = window;
  vm.createContext(window);
  for (const file of KERNEL.concat(scripts)) vm.runInContext(liesRoh(file), window, { filename: file });
  return window;
}

// Values created in the vm realm, as plain values of this one
export const plain = (value) => JSON.parse(JSON.stringify(value));
