import { describe, expect, it } from 'vitest';
import { addToIndex, toCard, type CardIndex } from '../src/cards/cardIndex.js';

const rampantGrowth = {
  name: 'Rampant Growth',
  oracle_id: '8539f295-5d58-4436-a73a-b9277c4c7795',
  layout: 'normal',
  type_line: 'Sorcery',
  cmc: 2,
  legalities: { commander: 'legal' },
};
const studiousFirstYear = {
  name: 'Studious First-Year // Rampant Growth',
  oracle_id: '58b0c737-0a84-4f9a-b3b7-300c5de43874',
  layout: 'prepare',
  cmc: 1,
  legalities: { commander: 'legal' },
  card_faces: [
    { name: 'Studious First-Year', type_line: 'Creature — Bear Wizard' },
    { name: 'Rampant Growth', type_line: 'Sorcery' },
  ],
};
const ancestralRecall = { name: 'Ancestral Recall', oracle_id: 'recall', layout: 'normal', type_line: 'Instant', legalities: { commander: 'banned' } };
const emeritus = {
  name: 'Emeritus of Ideation // Ancestral Recall',
  oracle_id: 'emeritus',
  layout: 'prepare',
  legalities: { commander: 'legal' },
  card_faces: [{ name: 'Emeritus of Ideation' }, { name: 'Ancestral Recall' }],
};

const chaos = { name: 'Chaos', oracle_id: 'chaos', layout: 'normal', type_line: 'Instant', legalities: { commander: 'not_legal' } };
const orderChaos = {
  name: 'Order // Chaos',
  oracle_id: 'order-chaos',
  layout: 'split',
  legalities: { commander: 'legal' },
  card_faces: [{ name: 'Order' }, { name: 'Chaos' }],
};

const build = (...raws: object[]) => {
  const index: CardIndex = new Map();
  for (const raw of raws) addToIndex(index, toCard(raw)!);
  return index;
};

describe('cardIndex name collisions between a full name and another card face', () => {
  it('resolves the full name to the exact card when it is seen first', () => {
    const index = build(rampantGrowth, studiousFirstYear);
    expect(index.get('rampant growth')?.name).toBe('Rampant Growth');
    expect(index.get('studious first-year')?.name).toBe('Studious First-Year // Rampant Growth');
  });

  it('resolves the full name to the exact card when another card with that face is seen first', () => {
    const index = build(studiousFirstYear, rampantGrowth);
    expect(index.get('rampant growth')?.name).toBe('Rampant Growth');
  });

  it('resolves a banned full-name card over a legal card seen earlier that only shares a face name', () => {
    const index = build(emeritus, ancestralRecall);
    expect(index.get('ancestral recall')).toMatchObject({ name: 'Ancestral Recall', legalCommander: 'banned' });
  });

  it('still resolves the face name to the multi-face card when no card has that full name', () => {
    const index = build(studiousFirstYear);
    expect(index.get('rampant growth')?.name).toBe('Studious First-Year // Rampant Growth');
  });

  it('resolves a banned full-name card over a legal face-name card seen later', () => {
    const index = build(ancestralRecall, emeritus);
    expect(index.get('ancestral recall')).toMatchObject({ name: 'Ancestral Recall', legalCommander: 'banned' });
    expect(index.get('emeritus of ideation')?.name).toBe('Emeritus of Ideation // Ancestral Recall');
  });

  it.each([
    ['exact card first', [chaos, orderChaos]],
    ['face card first', [orderChaos, chaos]],
  ])('prefers a legal face-name card over a not_legal exact-name card (%s)', (_, raws) => {
    const index = build(...raws);
    expect(index.get('chaos')?.name).toBe('Order // Chaos');
    expect(index.get('order')?.name).toBe('Order // Chaos');
  });

  it('resolves a face name when no card has that full name, alongside an unrelated exact card', () => {
    const index = build(rampantGrowth, studiousFirstYear);
    expect(index.get('studious first-year')?.name).toBe('Studious First-Year // Rampant Growth');
    expect(index.get('studious first-year // rampant growth')?.name).toBe('Studious First-Year // Rampant Growth');
  });
});
