import type { Card, CardIndex } from '../cards/cardIndex.js';
import { normalizeName } from '../cards/normalizeName.js';
import { LINE_BREAK, parseText, type DeckLine } from './parseText.js';

export interface Issue { code: string; message: string; cards?: string[] }
export interface ResolvedEntry { card: Card; quantity: number }
export interface ValidatedDeck {
  errors: Issue[];
  warnings: Issue[];
  commanders: ResolvedEntry[];
  main: ResolvedEntry[];
  colorIdentity: string[];
  cardCount: number;
}

const SINGLETON_EXEMPT = /A deck can have any number of cards named|A deck can have up to/;
const total = (lines: { quantity: number }[]) => lines.reduce((sum, l) => sum + l.quantity, 0);

export function validateDeck(text: string, index: CardIndex): ValidatedDeck {
  const empty = { warnings: [], commanders: [], main: [], colorIdentity: [], cardCount: 0 };
  if (text.length > 20_000) {
    return { ...empty, errors: [{ code: 'TEXT_TOO_LONG', message: `Deck text is ${text.length} characters; the limit is 20,000.` }] };
  }
  const lineCount = text.split(LINE_BREAK).filter((l) => l.trim()).length;
  if (lineCount > 400) {
    return { ...empty, errors: [{ code: 'TOO_MANY_LINES', message: `Deck text has ${lineCount} lines; the limit is 400.` }] };
  }

  const parsed = parseText(text);
  const errors: Issue[] = parsed.badQuantityLines.map((line) => ({
    code: 'BAD_QUANTITY',
    message: `Line ${line}: quantity must be between 1 and 99.`,
  }));
  const unknown: string[] = [];
  const resolve = (lines: DeckLine[]) =>
    lines.flatMap(({ name, quantity }) => {
      const card = index.get(normalizeName(name));
      if (!card) unknown.push(name);
      return card ? [{ card, quantity }] : [];
    });
  const commanders = resolve(parsed.commanders);
  const main = resolve(parsed.main);
  const all = [...commanders, ...main];
  const colorIdentity = [...'WUBRG'].filter((c) => commanders.some((e) => e.card.colorIdentity.includes(c)));

  const commanderCount = total(parsed.commanders);
  const cardCount = commanderCount + total(parsed.main);
  if (cardCount === 0) {
    errors.push({ code: 'EMPTY_DECK', message: 'No cards found in the deck text.' });
  } else {
    if (commanderCount === 0) {
      errors.push({ code: 'NO_COMMANDER', message: 'No commander found. Add a line `Commander` above your commander, then the card.' });
    }
    if (commanderCount > 2) {
      errors.push({ code: 'TOO_MANY_COMMANDERS', message: `Found ${commanderCount} commanders; the most allowed is 2.` });
    }
    if (cardCount !== 100) {
      errors.push({ code: 'WRONG_DECK_SIZE', message: `A Commander deck must have exactly 100 cards; this one has ${cardCount}.` });
    }
  }

  const warnings: Issue[] = [];
  const warn = (code: string, message: string, cards: string[]) => {
    if (cards.length) warnings.push({ code, message, cards });
  };
  warn('UNKNOWN_CARDS', 'Some card names were not recognized and are left out of the analysis.', unknown);
  const copies = new Map<string, ResolvedEntry>();
  for (const { card, quantity } of all) copies.set(card.oracleId, { card, quantity: quantity + (copies.get(card.oracleId)?.quantity ?? 0) });
  warn(
    'NOT_SINGLETON',
    'Commander decks allow only one copy of each card except basic lands.',
    [...copies.values()].filter(({ card, quantity }) => quantity > 1 && !card.typeLine.includes('Basic') && !SINGLETON_EXEMPT.test(card.oracleText)).map((e) => e.card.name),
  );
  if (commanders.length) {
    warn(
      'OUTSIDE_COLOR_IDENTITY',
      "Some cards are outside your commanders' color identity.",
      main.filter((e) => !e.card.colorIdentity.every((c) => colorIdentity.includes(c))).map((e) => e.card.name),
    );
  }
  warn('BANNED', 'Some cards are banned in Commander.', all.filter((e) => e.card.legalCommander === 'banned').map((e) => e.card.name));
  warn(
    'INVALID_COMMANDER',
    'Some commanders are not legendary creatures and cannot be your commander.',
    commanders
      .filter(
        ({ card }) =>
          !(/Legendary/.test(card.typeLine) && /Creature/.test(card.typeLine)) &&
          !card.typeLine.includes('Background') &&
          !card.oracleText.includes('can be your commander'),
      )
      .map((e) => e.card.name),
  );
  if (parsed.ignoredCount) {
    warnings.push({ code: 'IGNORED_SECTIONS', message: `${parsed.ignoredCount} cards in sideboard, maybeboard, or similar sections were ignored.` });
  }

  return { errors, warnings, commanders, main, colorIdentity, cardCount };
}
