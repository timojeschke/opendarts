// Whole tournaments of every size on four to six boards (two files so that they run side by side).
import test from 'node:test';
import { playAllSizes } from './tournament-random.mjs';

test('random tournaments keep the rules and always end', () => playAllSizes([4, 5, 6]));
