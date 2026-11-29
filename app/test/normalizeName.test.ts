import { describe, expect, it } from 'vitest';
import { normalizeName } from '../src/cards/normalizeName.js';

describe('normalizeName', () => {
  it.each([
    ['Lim-Dûl\'s Vault', "lim-dul's vault"],
    ['Æther Vial', 'aether vial'],
    ['æther vial', 'aether vial'],
    ['Thassa’s Oracle', "thassa's oracle"],
    ['  SOL   ring ', 'sol ring'],
    ['Fire/Ice', 'fire // ice'],
    ['Fire / Ice', 'fire // ice'],
    ['Fire//Ice', 'fire // ice'],
    ['Fire // Ice', 'fire // ice'],
  ])('%s -> %s', (input, expected) => expect(normalizeName(input)).toBe(expected));
});
