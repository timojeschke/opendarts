// Whole tournaments of every size on one to three boards (two files so that they run side by side).
import test from 'node:test';
import { playAllSizes } from './tournament-random.mjs';

test('random tournaments keep the rules and always end', () => playAllSizes([1, 2, 3]));
