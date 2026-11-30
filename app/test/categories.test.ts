import { describe, expect, it } from 'vitest';
import { categories, checkOverrides } from '../src/analysis/categories.js';
import overrides from '../src/analysis/data/category-overrides.json' with { type: 'json' };
import fastMana from '../src/analysis/data/fast-mana.json' with { type: 'json' };
import massLandDenial from '../src/analysis/data/mass-land-denial.json' with { type: 'json' };
import { normalizeName } from '../src/cards/normalizeName.js';
import { fixtureIndex, fixtureTags } from './helpers.js';

const index = await fixtureIndex();
const { index: tags, missingSlugs } = await fixtureTags();
const of = (...names: string[]) => categories(names.map((name) => ({ card: index.get(normalizeName(name))!, quantity: 1 })), tags);
const member = (name: string) => Object.entries(of(name)).filter(([, c]) => c.count).map(([key]) => key).sort();

describe('categories with real tag data', () => {
  it('resolves every config slug', () => {
    expect(missingSlugs).toEqual([]);
  });

  it.each([
    ['fast-mana', fastMana],
    ['mass-land-denial', massLandDenial],
    ['category-overrides', Object.values(overrides).flatMap((o) => o.exclude)],
  ])('resolves every %s name to a card with exactly that name, without duplicates', (_, names) => {
    expect(names.filter((name) => index.get(normalizeName(name))?.name !== name)).toEqual([]);
    expect(new Set(names).size).toBe(names.length);
  });

  it('only overrides real category keys with an exclude array', () => {
    expect(checkOverrides(overrides)).toBe(overrides);
    expect(() => checkOverrides({ rampTags: { exclude: [] } })).toThrow(/unknown category key "rampTags"/);
    expect(() => checkOverrides({ ramp: { exclude: 'Path to Exile' } })).toThrow(/"ramp.exclude" must be an array/);
    expect(checkOverrides({})).toEqual({});
  });

  it.each([
    ['Demonic Tutor', ['tutors']],
    ['Vampiric Tutor', ['tutors']],
    ['Mystical Tutor', ['tutors']],
    ['Gamble', ['tutors']],
    ['Cultivate', ['ramp']],
    ['Rampant Growth', ['ramp']],
    ['Fabled Passage', []],
    ['Evolving Wilds', []],
    ['Sol Ring', ['fastMana', 'ramp']],
    ['Command Tower', []],
    ['Forest', []],
    ['Ancient Tomb', ['fastMana']],
    ['Counterspell', ['counterspells', 'interaction']],
    ['Necropotence', ['cardDraw']],
    ['Ad Nauseam', ['cardDraw']],
    ['Time Warp', ['extraTurns']],
  ])('%s is in %j', (name, expected) => {
    expect(member(name)).toEqual(expected);
  });

  it.each(['Wrath of God', 'Toxic Deluge', 'Cyclonic Rift'])('%s is a board wipe and interaction', (name) => {
    expect(member(name)).toEqual(expect.arrayContaining(['boardWipes', 'interaction']));
  });

  it.each([
    ['Path to Exile', ['interaction']],
    ['Settle the Wreckage', ['boardWipes', 'interaction']],
    ['Shatterskull Smashing', ['interaction']],
    ['Fell the Profane', ['interaction']],
    ['Tangled Florahedron', ['ramp']],
    ['Squadron Hawk', []],
    ['Opposition Agent', []],
    ['Bribery', ['tutors']],
    ['Infernal Tutor', ['tutors']],
    ['Fact or Fiction', ['cardDraw']],
    ['Impulse', ['cardDraw']],
    ['Anticipate', ['cardDraw']],
    ['Collected Company', []],
    ['Blood Moon', ['massLandDenial']],
    ['Harbinger of the Seas', ['massLandDenial']],
    ['Boom // Bust', ['boardWipes', 'interaction', 'massLandDenial']],
    ['Growing Rites of Itlimoc', ['ramp']],
  ])('%s is in %j', (name, expected) => {
    expect(member(name)).toEqual(expected);
  });

  it.each(['Liliana of the Veil', 'Liliana, Dreadhorde General', 'Ajani Vengeant'])('does not count %s as mass land denial despite its tag', (name) => {
    expect(member(name)).not.toContain('massLandDenial');
  });

  it('counts Armageddon as mass land denial', () => {
    expect(member('Armageddon')).toContain('massLandDenial');
  });

  it('lists exactly 53 mass land denial names', () => {
    expect(massLandDenial).toHaveLength(53);
  });

  it('weights by quantity and lists sorted unique names', () => {
    const result = categories([
      { card: index.get('vampiric tutor')!, quantity: 1 },
      { card: index.get('demonic tutor')!, quantity: 2 },
    ], tags);
    expect(result.tutors).toEqual({ count: 3, cards: ['Demonic Tutor', 'Vampiric Tutor'] });
  });
});
