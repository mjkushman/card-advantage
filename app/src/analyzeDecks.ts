import { basicStats } from './analysis/basicStats.js';
import { estimateBracket } from './analysis/bracket.js';
import { categories } from './analysis/categories.js';
import { scoreDeck } from './analysis/scoring.js';
import type { CardIndex } from './cards/cardIndex.js';
import type { TagIndex } from './cards/tagIndex.js';
import { validateDeck, type ResolvedEntry } from './decks/validate.js';

export interface AnalyzeInput {
  decks: { name?: string; source: { type: 'text'; text: string } }[];
}

const toEntry = ({ card, quantity }: ResolvedEntry) => ({
  name: card.name,
  quantity,
  cmc: card.cmc,
  typeLine: card.typeLine,
  gameChanger: card.gameChanger,
});

export function analyzeDecks(input: AnalyzeInput, { cards, tags }: { cards: CardIndex; tags: TagIndex }, log: { error: (obj: object, msg: string) => void }) {
  return input.decks.map((deck, i): ReturnType<typeof analyzeDeck> => {
    try {
      return analyzeDeck(deck, i, cards, tags);
    } catch (err) {
      log.error({ err, deckIndex: i }, 'Deck analysis failed');
      const errors = [{ code: 'INTERNAL_ERROR', message: 'Something went wrong analyzing this deck.' }];
      return { index: i, name: deck.name ?? `Deck ${i + 1}`, status: 'error' as const, errors, warnings: [] };
    }
  });
}

function analyzeDeck(deck: AnalyzeInput['decks'][number], i: number, cards: CardIndex, tags: TagIndex) {
  const { errors, warnings, commanders, main, colorIdentity, cardCount } = validateDeck(deck.source.text, cards);
  const name = deck.name ?? (commanders.map((e) => e.card.name).join(' & ') || `Deck ${i + 1}`);
  if (errors.length) return { index: i, name, status: 'error' as const, errors, warnings };
  const all = [...commanders, ...main];
  const stats = basicStats(all);
  const inputs = { ...stats, categories: categories(all, tags), combos: { status: 'not_checked' as const } };
  return {
    index: i,
    name,
    status: 'ok' as const,
    errors,
    warnings,
    deck: {
      commanders: commanders.map(toEntry),
      main: main.map(toEntry),
      cardCount,
      colorIdentity,
    },
    analysis: { ...stats, categories: inputs.categories, scores: scoreDeck(inputs), bracket: estimateBracket(inputs) },
  };
}
