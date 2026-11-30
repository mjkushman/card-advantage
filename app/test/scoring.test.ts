import { describe, expect, it } from 'vitest';
import { estimateBracket } from '../src/analysis/bracket.js';
import type { categories } from '../src/analysis/categories.js';
import { scoreDeck, type Combos } from '../src/analysis/scoring.js';

type Categories = ReturnType<typeof categories>;
const cat = (count: number) => ({ count, cards: count ? ['X'] : [] });
const cats = (counts: Partial<Record<keyof Categories, number>> = {}) =>
  Object.fromEntries(
    ['tutors', 'ramp', 'fastMana', 'interaction', 'counterspells', 'boardWipes', 'cardDraw', 'extraTurns', 'massLandDenial'].map((k) => [k, cat(counts[k as keyof Categories] ?? 0)]),
  ) as Categories;
const score = (averageCmc: number | null, gc: number, counts: Parameters<typeof cats>[0], combos: Combos = { status: 'not_checked' }) =>
  scoreDeck({ averageCmc, gameChangers: cat(gc), categories: cats(counts), combos });

describe('scoreDeck', () => {
  it('scores the precon anchor at SPEED 3.4 and POWER 1.9', () => {
    const { speed, power } = score(3.4, 0, { tutors: 2, fastMana: 1, ramp: 8, interaction: 10, cardDraw: 10 });
    expect(speed.score).toBe(3.4);
    expect(power.score).toBe(1.9);
    expect(speed.terms.map((t) => [t.key, t.points])).toEqual([['curve', 1.45], ['fastMana', 0.5], ['ramp', 1.07], ['tutors', 0.33]]);
    expect(power.terms.map((t) => [t.key, t.points])).toEqual([['gameChangers', 0], ['tutors', 0.5], ['interaction', 0.75], ['cardDraw', 0.67], ['combos', 0]]);
  });

  it('scores a deck at every cap SPEED 10.0 and POWER 8.0, or 10.0 with 3 combos', () => {
    const counts = { tutors: 9, fastMana: 18, ramp: 30, interaction: 25, cardDraw: 15 };
    const { speed, power } = score(1.5, 12, counts);
    expect(speed.score).toBe(10);
    expect(power.score).toBe(8);
    expect(power.terms.at(-1)).toEqual({ key: 'combos', points: 0, maxPoints: 2, input: null, cap: 3, cards: [], status: 'not_checked' });
    expect(power.terms[0]).toEqual({ key: 'gameChangers', points: 3.5, maxPoints: 3.5, input: 12, cap: 8, cards: ['X'], status: 'ok' });
    expect(speed.terms[0]).toEqual({ key: 'curve', points: 4, maxPoints: 4, input: 1.5, cap: 2, cards: [], status: 'ok' });
    expect(score(2, 12, counts, { status: 'ok', twoCardCombos: 3, cards: ['A', 'B'] }).power).toMatchObject({
      score: 10,
      terms: expect.arrayContaining([{ key: 'combos', points: 2, maxPoints: 2, input: 3, cap: 3, cards: ['A', 'B'], status: 'ok' }]),
    });
  });

  it.each([[null], [4.2], [6]])('gives curve 0 for averageCmc %s', (avg) => {
    expect(score(avg, 0, {}).speed).toMatchObject({ score: 0, terms: [{ key: 'curve', points: 0, input: avg }, {}, {}, {}] });
  });

  it('takes the score from the unrounded sum', () => {
    const { power } = score(null, 0, { interaction: 1, cardDraw: 1 });
    expect(power.terms.map((t) => t.points)).toEqual([0, 0, 0.08, 0.07, 0]);
    expect(power.score).toBe(0.1);
  });
});

describe('estimateBracket', () => {
  const bracket = (gc: number, counts: Parameters<typeof cats>[0] = {}) => estimateBracket({ gameChangers: cat(gc), categories: cats(counts) });

  it.each([
    [0, {}, 2, []],
    [3, {}, 3, ['GAME_CHANGERS']],
    [4, {}, 4, ['GAME_CHANGERS']],
    [0, { massLandDenial: 1 }, 4, ['MASS_LAND_DENIAL']],
    [0, { extraTurns: 1 }, 2, []],
    [0, { extraTurns: 2 }, 3, ['EXTRA_TURNS']],
    [2, { massLandDenial: 1 }, 4, ['MASS_LAND_DENIAL', 'GAME_CHANGERS']],
    [5, { extraTurns: 2, massLandDenial: 2 }, 4, ['GAME_CHANGERS', 'MASS_LAND_DENIAL', 'EXTRA_TURNS']],
  ])('%i GC with %j gives bracket %i', (gc, counts, value, codes) => {
    const result = bracket(gc, counts);
    expect(result.value).toBe(value);
    expect(result.reasons.map((r) => r.code)).toEqual(codes);
    expect(result.notChecked).toEqual(['combos']);
  });

  it('states the count and rule and lists the cards', () => {
    expect(bracket(5).reasons).toEqual([{ code: 'GAME_CHANGERS', floor: 4, message: '5 Game Changers: more than 3 means Bracket 4.', cards: ['X'] }]);
    expect(bracket(1).reasons[0].message).toBe('1 Game Changer: 1 to 3 means at least Bracket 3.');
  });
});
