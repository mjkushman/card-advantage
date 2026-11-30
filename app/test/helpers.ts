import { fileURLToPath } from 'node:url';
import { estimateBracket } from '../src/analysis/bracket.js';
import type { categories } from '../src/analysis/categories.js';
import tagCategories from '../src/analysis/data/tag-categories.json' with { type: 'json' };
import { scoreDeck, type Combos } from '../src/analysis/scoring.js';
import { loadCardFile, toCard } from '../src/cards/cardIndex.js';
import { buildTagIndex, loadTagFile, type Tag } from '../src/cards/tagIndex.js';

export const FIXTURE = fileURLToPath(new URL('./fixtures/oracle-cards.sample.jsonl.gz', import.meta.url));
export const fixtureIndex = () => loadCardFile(FIXTURE);
export const TAG_FIXTURE = fileURLToPath(new URL('./fixtures/oracle-tags.sample.jsonl.gz', import.meta.url));
export const fixtureTags = async () => ({ ...buildTagIndex(await loadTagFile(TAG_FIXTURE), tagCategories), updatedAt: new Date('2026-01-02T00:00:00Z') });

export function deckText(commanders: string[], main: string[], extra = ''): string {
  const plains = 100 - commanders.length - main.length;
  return ['Commander', ...commanders, '', 'Deck', ...main, `${plains} Plains`, extra].join('\n');
}

export const tag = (slug: string, childIds: string[] = [], oracleIds: string[] = [], aliases: string[] = []): Tag => ({ id: slug, slug, aliases, childIds, oracleIds });
export const keys = (index: Map<string, Set<string>>, id: string) => [...(index.get(id) ?? [])].sort();
export const card = (raw: object) => toCard({ name: 'Test Card', oracle_id: 'test-oracle', layout: 'normal', type_line: 'Artifact', ...raw })!;

type Categories = ReturnType<typeof categories>;
const CATEGORY_KEYS = ['tutors', 'ramp', 'fastMana', 'interaction', 'counterspells', 'boardWipes', 'cardDraw', 'extraTurns', 'massLandDenial'] as const;
const cat = (count: number, name = 'X') => ({ count, cards: count ? [name] : [] });
const cats = (counts: Partial<Record<keyof Categories, number>> = {}) =>
  Object.fromEntries(CATEGORY_KEYS.map((k) => [k, cat(counts[k] ?? 0, k)])) as Categories;
export const score = (averageCmc: number | null, gc: number, counts: Parameters<typeof cats>[0], combos: Combos = { status: 'not_checked' }) =>
  scoreDeck({ averageCmc, gameChangers: cat(gc, 'GC'), categories: cats(counts), combos });
export const bracket = (gc: number, counts: Parameters<typeof cats>[0] = {}) => estimateBracket({ gameChangers: cat(gc, 'GC'), categories: cats(counts) });
