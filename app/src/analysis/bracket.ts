import type { ScoringInputs } from './scoring.js';

type Reason = { code: string; floor: 3 | 4; message: string; cards: string[] };

export function estimateBracket({ gameChangers, categories: { massLandDenial, extraTurns } }: Pick<ScoringInputs, 'gameChangers' | 'categories'>) {
  const reasons: Reason[] = [];
  const gc = gameChangers.count;
  const gcLabel = `${gc} Game Changer${gc === 1 ? '' : 's'}`;
  if (gc > 3) reasons.push({ code: 'GAME_CHANGERS', floor: 4, message: `${gcLabel}: more than 3 means Bracket 4.`, cards: gameChangers.cards });
  else if (gc >= 1) reasons.push({ code: 'GAME_CHANGERS', floor: 3, message: `${gcLabel}: 1 to 3 means at least Bracket 3.`, cards: gameChangers.cards });
  if (massLandDenial.count >= 1) {
    const label = `${massLandDenial.count} mass land denial card${massLandDenial.count === 1 ? '' : 's'}`;
    reasons.push({ code: 'MASS_LAND_DENIAL', floor: 4, message: `${label}: any means Bracket 4.`, cards: massLandDenial.cards });
  }
  if (extraTurns.count >= 2) {
    reasons.push({ code: 'EXTRA_TURNS', floor: 3, message: `${extraTurns.count} extra-turn cards: 2 or more means at least Bracket 3.`, cards: extraTurns.cards });
  }
  reasons.sort((a, b) => b.floor - a.floor || a.code.localeCompare(b.code));
  return { value: Math.max(2, ...reasons.map((r) => r.floor)) as 2 | 3 | 4, reasons, notChecked: ['combos'] };
}
