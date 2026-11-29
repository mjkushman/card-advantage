import type { ResolvedEntry } from '../decks/validate.js';

export function basicStats(entries: ResolvedEntry[]) {
  const manaCurve: Record<string, number> = { '0': 0, '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0, '7+': 0 };
  const gameChangers = new Set<string>();
  let gameChangerCount = 0;
  let landCount = 0;
  let nonlandCount = 0;
  let cmcTotal = 0;

  for (const { card, quantity } of entries) {
    if (card.gameChanger) {
      gameChangers.add(card.name);
      gameChangerCount += quantity;
    }
    if (card.typeLine.includes('Land')) {
      landCount += quantity;
      continue;
    }
    nonlandCount += quantity;
    cmcTotal += card.cmc * quantity;
    manaCurve[card.cmc >= 7 ? '7+' : String(Math.floor(card.cmc))] += quantity;
  }

  return {
    gameChangers: { count: gameChangerCount, cards: [...gameChangers].sort() },
    manaCurve,
    averageCmc: nonlandCount ? Math.round((cmcTotal / nonlandCount) * 100) / 100 : null,
    landCount,
    nonlandCount,
  };
}
