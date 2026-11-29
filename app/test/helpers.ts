import { fileURLToPath } from 'node:url';
import { loadCardFile } from '../src/cards/cardIndex.js';

export const FIXTURE = fileURLToPath(new URL('./fixtures/oracle-cards.sample.jsonl.gz', import.meta.url));
export const fixtureIndex = () => loadCardFile(FIXTURE);

export function deckText(commanders: string[], main: string[], extra = ''): string {
  const plains = 100 - commanders.length - main.length;
  return ['Commander', ...commanders, '', 'Deck', ...main, `${plains} Plains`, extra].join('\n');
}
