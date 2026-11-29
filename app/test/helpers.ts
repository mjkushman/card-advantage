import { fileURLToPath } from 'node:url';
import tagCategories from '../src/analysis/data/tag-categories.json' with { type: 'json' };
import { loadCardFile } from '../src/cards/cardIndex.js';
import { buildTagIndex, loadTagFile } from '../src/cards/tagIndex.js';

export const FIXTURE = fileURLToPath(new URL('./fixtures/oracle-cards.sample.jsonl.gz', import.meta.url));
export const fixtureIndex = () => loadCardFile(FIXTURE);
export const TAG_FIXTURE = fileURLToPath(new URL('./fixtures/oracle-tags.sample.jsonl.gz', import.meta.url));
export const fixtureTags = async () => ({ ...buildTagIndex(await loadTagFile(TAG_FIXTURE), tagCategories), updatedAt: new Date('2026-01-02T00:00:00Z') });

export function deckText(commanders: string[], main: string[], extra = ''): string {
  const plains = 100 - commanders.length - main.length;
  return ['Commander', ...commanders, '', 'Deck', ...main, `${plains} Plains`, extra].join('\n');
}
