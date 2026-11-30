import type { categories } from './categories.js';

export const SCORING_VERSION = 1;

type Category = { count: number; cards: string[] };
type Term = { key: string; points: number; maxPoints: number; input: number | null; cap: number; cards: string[]; status: 'ok' | 'not_checked' };
export type Combos = { status: 'not_checked' } | { status: 'ok'; twoCardCombos: number; cards: string[] };
export interface ScoringInputs {
  averageCmc: number | null;
  categories: ReturnType<typeof categories>;
  gameChangers: Category;
  combos: Combos;
}

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
// toPrecision drops float noise so exact halves round up
const round = (x: number, dp: number) => Math.round(Number((x * 10 ** dp).toPrecision(12))) / 10 ** dp;

const term = (key: string, { count, cards }: Category, cap: number, maxPoints: number): Term =>
  ({ key, points: (Math.min(count, cap) / cap) * maxPoints, maxPoints, input: count, cap, cards, status: 'ok' });

const axis = (terms: Term[]) => ({
  score: round(terms.reduce((sum, t) => sum + t.points, 0), 1),
  terms: terms.map((t) => ({ ...t, points: round(t.points, 2) })),
});

export function scoreDeck({ averageCmc, categories: c, gameChangers, combos }: ScoringInputs) {
  const curvePoints = averageCmc == null ? 0 : clamp01((4.2 - averageCmc) / 2.2) * 4;
  const curve: Term = { key: 'curve', points: curvePoints, maxPoints: 4, input: averageCmc, cap: 2.0, cards: [], status: 'ok' };
  const comboTerm: Term = combos.status === 'ok'
    ? term('combos', { count: combos.twoCardCombos, cards: combos.cards }, 3, 2)
    : { key: 'combos', points: 0, maxPoints: 2, input: null, cap: 3, cards: [], status: 'not_checked' };
  return {
    power: axis([
      term('gameChangers', gameChangers, 8, 3.5),
      term('tutors', c.tutors, 8, 2),
      term('interaction', c.interaction, 20, 1.5),
      term('cardDraw', c.cardDraw, 15, 1),
      comboTerm,
    ]),
    speed: axis([curve, term('fastMana', c.fastMana, 6, 3), term('ramp', c.ramp, 15, 2), term('tutors', c.tutors, 6, 1)]),
  };
}
