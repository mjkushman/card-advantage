import { describe, expect, it } from 'vitest';
import { estimateBracket } from '../src/analysis/bracket.js';
import type { categories } from '../src/analysis/categories.js';
import { scoreDeck, type Combos } from '../src/analysis/scoring.js';
import { buildApp } from '../src/app.js';
import type { CardStore } from '../src/cards/scryfallBulk.js';
import { deckText, fixtureIndex, fixtureTags } from './helpers.js';

type Categories = ReturnType<typeof categories>;
const KEYS = ['tutors', 'ramp', 'fastMana', 'interaction', 'counterspells', 'boardWipes', 'cardDraw', 'extraTurns', 'massLandDenial'] as const;
const cat = (count: number, name = 'X') => ({ count, cards: count ? [name] : [] });
const cats = (counts: Partial<Record<keyof Categories, number>> = {}) =>
  Object.fromEntries(KEYS.map((k) => [k, cat(counts[k] ?? 0, k)])) as Categories;
const score = (averageCmc: number | null, gc: number, counts: Parameters<typeof cats>[0], combos: Combos = { status: 'not_checked' }) =>
  scoreDeck({ averageCmc, gameChangers: cat(gc, 'GC'), categories: cats(counts), combos });
const points = (terms: { key: string; points: number }[], key: string) => terms.find((t) => t.key === key)!.points;

describe('scoreDeck term boundaries', () => {
  it.each([
    ['fastMana', 'speed', 6, 3],
    ['ramp', 'speed', 15, 2],
    ['tutors', 'speed', 6, 1],
    ['gameChangers', 'power', 8, 3.5],
    ['tutors', 'power', 8, 2],
    ['interaction', 'power', 20, 1.5],
    ['cardDraw', 'power', 15, 1],
  ] as const)('%s on %s reaches its max exactly at the cap of %i and not one below', (key, axis, cap, max) => {
    const at = (n: number) => points(score(null, key === 'gameChangers' ? n : 0, key === 'gameChangers' ? {} : { [key]: n })[axis].terms, key);
    expect(at(cap)).toBe(max);
    expect(at(cap + 1)).toBe(max);
    expect(at(cap - 1)).toBeLessThan(max);
  });

  it.each([
    [0, 4],
    [2.0, 4],
    [3.1, 2],
    [4.19, 0.02],
    [-1, 4],
  ])('gives curve points for averageCmc %s as %s', (avg, expected) => {
    expect(points(score(avg, 0, {}).speed.terms, 'curve')).toBe(expected);
  });

  it('uses the same tutor cards on both axes with different caps', () => {
    const { power, speed } = score(null, 0, { tutors: 6 });
    expect(power.terms[1]).toMatchObject({ key: 'tutors', points: 1.5, cap: 8, input: 6, cards: ['tutors'] });
    expect(speed.terms[3]).toMatchObject({ key: 'tutors', points: 1, cap: 6, input: 6, cards: ['tutors'] });
  });

  it('passes each category cards list through to its term', () => {
    const { power, speed } = score(3, 2, { tutors: 1, ramp: 1, fastMana: 1, interaction: 1, cardDraw: 1 });
    expect(power.terms.map((t) => [t.key, t.cards])).toEqual([['gameChangers', ['GC']], ['tutors', ['tutors']], ['interaction', ['interaction']], ['cardDraw', ['cardDraw']], ['combos', []]]);
    expect(speed.terms.map((t) => [t.key, t.cards])).toEqual([['curve', []], ['fastMana', ['fastMana']], ['ramp', ['ramp']], ['tutors', ['tutors']]]);
  });

  it('scores zero for an all-land deck with no categories', () => {
    const { power, speed } = score(null, 0, {});
    expect([power.score, speed.score]).toEqual([0, 0]);
    expect(estimateBracket({ gameChangers: cat(0), categories: cats() })).toEqual({ value: 2, reasons: [], notChecked: ['combos'] });
  });

  it.each([
    [0, 0],
    [1, 0.67],
    [5, 2],
  ])('scores %i checked two-card combos as %s points with the true count as input', (n, expected) => {
    const { power } = score(null, 0, {}, { status: 'ok', twoCardCombos: n, cards: n ? ['A', 'B'] : [] });
    expect(power.terms[4]).toMatchObject({ key: 'combos', points: expected, input: n, cap: 3, status: 'ok' });
  });

  it('never lets POWER exceed 8.0 while combos are not checked', () => {
    expect(score(0, 99, { tutors: 99, interaction: 99, cardDraw: 99 }).power.score).toBe(8);
  });

  it('rounds an exact 1.05 POWER half up to 1.1 like other halves (14 interaction)', () => {
    expect(score(null, 0, { interaction: 10 }).power.score).toBe(0.8);
    expect(score(null, 0, { interaction: 14 }).power.score).toBe(1.1);
  });

  it('rounds an exact 0.65 POWER half up to 0.7 (6 interaction, 3 card draw)', () => {
    expect(score(null, 0, { interaction: 6, cardDraw: 3 }).power.score).toBe(0.7);
  });

  it('rounds an exact 0.225 term half up to 0.23 like 0.075 to 0.08 (3 interaction)', () => {
    expect(points(score(null, 0, { interaction: 1 }).power.terms, 'interaction')).toBe(0.08);
    expect(points(score(null, 0, { interaction: 3 }).power.terms, 'interaction')).toBe(0.23);
  });
});

describe('estimateBracket reasons', () => {
  const bracket = (gc: number, counts: Parameters<typeof cats>[0] = {}) => estimateBracket({ gameChangers: cat(gc, 'GC'), categories: cats(counts) });

  it('sorts reasons with the same floor by code', () => {
    expect(bracket(2, { extraTurns: 3 }).reasons.map((r) => [r.code, r.floor])).toEqual([['EXTRA_TURNS', 3], ['GAME_CHANGERS', 3]]);
  });

  it('lists a lower floor after a higher one and still takes the highest', () => {
    const result = bracket(0, { extraTurns: 2, massLandDenial: 1 });
    expect(result.value).toBe(4);
    expect(result.reasons.map((r) => [r.code, r.floor])).toEqual([['MASS_LAND_DENIAL', 4], ['EXTRA_TURNS', 3]]);
  });

  it('states the count and the rule in every message and takes cards from the matching category', () => {
    expect(bracket(3, { massLandDenial: 2, extraTurns: 2 }).reasons).toEqual([
      { code: 'MASS_LAND_DENIAL', floor: 4, message: '2 mass land denial cards: any means Bracket 4.', cards: ['massLandDenial'] },
      { code: 'EXTRA_TURNS', floor: 3, message: '2 extra-turn cards: 2 or more means at least Bracket 3.', cards: ['extraTurns'] },
      { code: 'GAME_CHANGERS', floor: 3, message: '3 Game Changers: 1 to 3 means at least Bracket 3.', cards: ['GC'] },
    ]);
    expect(bracket(0, { massLandDenial: 1 }).reasons[0].message).toBe('1 mass land denial card: any means Bracket 4.');
  });

  it('never produces a combo reason', () => {
    const codes = bracket(9, { massLandDenial: 9, extraTurns: 9 }).reasons.map((r) => r.code);
    expect(codes).not.toContain('TWO_CARD_COMBOS');
  });
});

describe('scores and bracket in the analyze response', async () => {
  const store: CardStore = { index: await fixtureIndex(), updatedAt: new Date('2026-01-01T00:00:00Z'), tags: await fixtureTags() };
  const analyze = async (...texts: string[]) => {
    const res = await buildApp(store).inject({ method: 'POST', url: '/api/analyze', payload: { decks: texts.map((text) => ({ source: { type: 'text', text } })) } });
    expect(res.statusCode).toBe(200);
    return res.json();
  };

  it('returns every scoring field for an ok deck and none for an error deck', async () => {
    const body = await analyze(deckText(["Atraxa, Praetors' Voice"], ['Sol Ring', 'Demonic Tutor']), 'Sol Ring');
    expect(body.scoringVersion).toBe(1);
    expect(typeof body.tagDataUpdatedAt).toBe('string');
    const [ok, bad] = body.decks;
    expect(ok.status).toBe('ok');
    expect(Object.keys(ok.analysis).sort()).toEqual(['averageCmc', 'bracket', 'categories', 'gameChangers', 'landCount', 'manaCurve', 'nonlandCount', 'scores'].sort());
    expect(ok.analysis.scores.power.terms.map((t: { key: string }) => t.key)).toEqual(['gameChangers', 'tutors', 'interaction', 'cardDraw', 'combos']);
    expect(ok.analysis.scores.speed.terms.map((t: { key: string }) => t.key)).toEqual(['curve', 'fastMana', 'ramp', 'tutors']);
    for (const t of [...ok.analysis.scores.power.terms, ...ok.analysis.scores.speed.terms]) {
      expect(Object.keys(t).sort()).toEqual(['cap', 'cards', 'input', 'key', 'maxPoints', 'points', 'status']);
    }
    expect(ok.analysis.bracket).toMatchObject({ value: 3, notChecked: ['combos'] });
    expect(bad.status).toBe('error');
    expect(bad.analysis).toBeUndefined();
  });

  it('feeds the response averageCmc and categories into the terms', async () => {
    const { analysis } = (await analyze(deckText(["Atraxa, Praetors' Voice"], ['Sol Ring', 'Cultivate', 'Demonic Tutor', 'Swords to Plowshares', 'Harmonize']))).decks[0];
    const [curve, fastMana, ramp, tutors] = analysis.scores.speed.terms;
    expect(curve).toMatchObject({ input: analysis.averageCmc, cards: [] });
    expect(fastMana).toMatchObject({ input: analysis.categories.fastMana.count, cards: analysis.categories.fastMana.cards });
    expect(ramp).toMatchObject({ input: analysis.categories.ramp.count, cards: analysis.categories.ramp.cards });
    expect(tutors).toMatchObject({ input: analysis.categories.tutors.count, cards: analysis.categories.tutors.cards });
    expect(analysis.scores.power.terms[0]).toMatchObject({ input: analysis.gameChangers.count, cards: analysis.gameChangers.cards });
  });

  it('counts both partner commanders in the terms behind POWER', async () => {
    const { analysis } = (await analyze(deckText(["Kraum, Ludevic's Opus", 'Tymna the Weaver'], []))).decks[0];
    const draw = analysis.scores.power.terms.find((t: { key: string }) => t.key === 'cardDraw');
    expect(draw.cards).toEqual(expect.arrayContaining(['Tymna the Weaver']));
    expect(draw.input).toBe(analysis.categories.cardDraw.count);
  });

  it('weights a duplicate tutor by quantity in the term and lists it once', async () => {
    const text = deckText(["Atraxa, Praetors' Voice"], ['2 Demonic Tutor']).replace('98 Plains', '97 Plains');
    const { analysis } = (await analyze(text)).decks[0];
    expect(analysis.scores.power.terms[1]).toMatchObject({ key: 'tutors', input: 2, points: 0.5, cards: ['Demonic Tutor'] });
    expect(analysis.bracket.reasons[0]).toMatchObject({ code: 'GAME_CHANGERS', message: '2 Game Changers: 1 to 3 means at least Bracket 3.', cards: ['Demonic Tutor'] });
  });

  it('keeps unknown cards out of every term', async () => {
    const { decks } = await analyze(deckText(["Atraxa, Praetors' Voice"], ['Not A Real Card', 'Demonic Tutor']));
    const cards = [...decks[0].analysis.scores.power.terms, ...decks[0].analysis.scores.speed.terms].flatMap((t: { cards: string[] }) => t.cards);
    expect(cards).not.toContain('Not A Real Card');
  });

  it('sets a Bracket 4 floor from a mass land denial commander', async () => {
    const { analysis } = (await analyze(deckText(['Hokori, Dust Drinker'], []))).decks[0];
    expect(analysis.bracket.value).toBe(4);
    expect(analysis.bracket.reasons).toEqual([{ code: 'MASS_LAND_DENIAL', floor: 4, message: '1 mass land denial card: any means Bracket 4.', cards: ['Hokori, Dust Drinker'] }]);
  });

  it('sets no floor for Liliana of the Veil, Liliana, Dreadhorde General, or Ajani Vengeant', async () => {
    const { analysis } = (await analyze(deckText(["Atraxa, Praetors' Voice"], ['Liliana of the Veil', 'Liliana, Dreadhorde General', 'Ajani Vengeant']))).decks[0];
    expect(analysis.bracket).toEqual({ value: 2, reasons: [], notChecked: ['combos'] });
  });

  it('gives Bracket 3 for two extra-turn cards and 2 for one', async () => {
    const one = (await analyze(deckText(["Atraxa, Praetors' Voice"], ['Time Warp']))).decks[0].analysis.bracket;
    const two = (await analyze(deckText(["Atraxa, Praetors' Voice"], ['Time Warp', 'Nexus of Fate']))).decks[0].analysis.bracket;
    expect(one.value).toBe(2);
    expect(two.value).toBe(3);
    expect(two.reasons[0].cards).toEqual(['Nexus of Fate', 'Time Warp']);
  });
});
