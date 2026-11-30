import { normalizeName } from '../cards/normalizeName.js';
import type { TagIndex } from '../cards/tagIndex.js';
import type { ResolvedEntry } from '../decks/validate.js';
import overrides from './data/category-overrides.json' with { type: 'json' };
import fastMana from './data/fast-mana.json' with { type: 'json' };
import massLandDenial from './data/mass-land-denial.json' with { type: 'json' };

const FAST_MANA = new Set(fastMana.map(normalizeName));
const MASS_LAND_DENIAL = new Set(massLandDenial.map(normalizeName));
const KEYS = ['tutors', 'ramp', 'fastMana', 'interaction', 'counterspells', 'boardWipes', 'cardDraw', 'extraTurns', 'massLandDenial'] as const;

export function checkOverrides(config: object): Record<string, { exclude: string[] }> {
  for (const [key, value] of Object.entries(config)) {
    if (!(KEYS as readonly string[]).includes(key)) throw new Error(`category-overrides.json: unknown category key "${key}"`);
    if (!Array.isArray(value?.exclude)) throw new Error(`category-overrides.json: "${key}.exclude" must be an array of names`);
  }
  return config as Record<string, { exclude: string[] }>;
}

const EXCLUDED = new Map(Object.entries(checkOverrides(overrides)).map(([key, { exclude }]) => [key, new Set(exclude.map(normalizeName))]));

export function categories(entries: ResolvedEntry[], tags: TagIndex) {
  const found = new Map(KEYS.map((key) => [key as string, { count: 0, cards: new Set<string>() }]));
  for (const { card, quantity } of entries) {
    const keys = new Set(tags.get(card.oracleId));
    const name = normalizeName(card.name);
    if (FAST_MANA.has(name)) keys.add('fastMana');
    if (MASS_LAND_DENIAL.has(name)) keys.add('massLandDenial');
    if (!card.typeLine.includes('Land') && (keys.has('rampTags') || (card.producedMana.length && !card.hasLandFace))) keys.add('ramp');
    for (const key of keys) {
      const category = found.get(key);
      if (!category || EXCLUDED.get(key)?.has(name)) continue;
      category.count += quantity;
      category.cards.add(card.name);
    }
  }
  return Object.fromEntries(KEYS.map((key) => {
    const { count, cards } = found.get(key)!;
    return [key, { count, cards: [...cards].sort() }];
  })) as Record<(typeof KEYS)[number], { count: number; cards: string[] }>;
}
