import { describe, expect, it } from 'vitest';
import { validateDeck } from '../src/decks/validate.js';
import { deckText, fixtureIndex } from './helpers.js';

const index = await fixtureIndex();
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);
const validate = (text: string) => validateDeck(text, index);
const ATRAXA = "Atraxa, Praetors' Voice";

describe('validateDeck errors', () => {
  it('accepts a legal 100-card deck', () => {
    const result = validate(deckText([ATRAXA], ['Sol Ring']));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it.each([
    ['EMPTY_DECK', ''],
    ['EMPTY_DECK', '# just a comment'],
    ['NO_COMMANDER', '99 Forest\n1 Sol Ring'],
    ['TOO_MANY_COMMANDERS', deckText([ATRAXA, 'Kraum, Ludevic\'s Opus', 'Tymna the Weaver'], [])],
    ['WRONG_DECK_SIZE', deckText([ATRAXA], ['Sol Ring']).replace('98 Plains', '97 Plains')],
    ['TEXT_TOO_LONG', 'x'.repeat(20_001)],
    ['TOO_MANY_LINES', 'Forest\n'.repeat(401)],
  ])('%s', (code, text) => expect(codes(validate(text).errors)).toContain(code));

  it('reports BAD_QUANTITY with the line number', () => {
    const { errors } = validate(deckText([ATRAXA], ['0 Sol Ring']));
    expect(errors.find((e) => e.code === 'BAD_QUANTITY')?.message).toContain('Line 5');
  });

  it('states the actual count in WRONG_DECK_SIZE', () => {
    expect(validate('Commander\nAtraxa, Praetors\' Voice\nDeck\n5 Forest').errors[0].message).toContain('has 6');
  });

  it('counts unknown cards toward 100 but leaves them out of the resolved deck', () => {
    const result = validate(deckText([ATRAXA], ['Not A Real Card']));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'UNKNOWN_CARDS', cards: ['Not A Real Card'] })]);
    expect([...result.commanders, ...result.main].reduce((s, e) => s + e.quantity, 0)).toBe(99);
  });
});

describe('validateDeck warnings', () => {
  const warning = (text: string, code: string) => validate(text).warnings.find((w) => w.code === code)?.cards;

  it('flags non-singleton cards except basics and any-number cards', () => {
    expect(warning(deckText([ATRAXA], ['2 Sol Ring']).replace('98 Plains', '97 Plains'), 'NOT_SINGLETON')).toEqual(['Sol Ring']);
    expect(warning(deckText(['Tymna the Weaver'], ['30 Relentless Rats', '20 Persistent Petitioners', '7 Seven Dwarves']).replace('96 Plains', '42 Plains'), 'NOT_SINGLETON')).toBeUndefined();
  });

  it('flags cards outside the commander color identity, using the partner union', () => {
    expect(warning(deckText(['Tymna the Weaver'], ['Lightning Bolt', 'Counterspell']), 'OUTSIDE_COLOR_IDENTITY')).toEqual(['Lightning Bolt', 'Counterspell']);
    const partners = validate(deckText(['Kraum, Ludevic\'s Opus', 'Tymna the Weaver'], ['Lightning Bolt', 'Counterspell']));
    expect(partners.colorIdentity).toEqual(['W', 'U', 'B', 'R']);
    expect(codes(partners.warnings)).not.toContain('OUTSIDE_COLOR_IDENTITY');
  });

  it('flags banned cards', () => {
    expect(warning(deckText([ATRAXA], ['Mana Crypt']), 'BANNED')).toEqual(['Mana Crypt']);
  });

  it('flags commanders that cannot be commanders', () => {
    expect(warning(deckText(['Llanowar Elves'], []), 'INVALID_COMMANDER')).toEqual(['Llanowar Elves']);
    expect(warning(deckText(['Teferi, Temporal Archmage'], []), 'INVALID_COMMANDER')).toBeUndefined();
  });

  it('notes ignored sections', () => {
    expect(codes(validate(deckText([ATRAXA], [], 'Sideboard\n3 Island')).warnings)).toEqual(['IGNORED_SECTIONS']);
  });
});
