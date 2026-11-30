import { describe, expect, it } from 'vitest';
import { categories } from '../src/analysis/categories.js';
import { buildApp } from '../src/app.js';
import type { CardStore } from '../src/cards/scryfallBulk.js';
import { card, deckText, fixtureIndex, fixtureTags } from './helpers.js';

const index = await fixtureIndex();
const tags = await fixtureTags();
const store: CardStore = { index, updatedAt: new Date('2026-01-01T00:00:00Z'), tags };
const analyze = async (text: string) => {
  const res = await buildApp(store).inject({ method: 'POST', url: '/api/analyze', payload: { decks: [{ source: { type: 'text', text } }] } });
  expect(res.statusCode).toBe(200);
  return res.json().decks[0];
};
const KEYS = ['tutors', 'ramp', 'fastMana', 'interaction', 'counterspells', 'boardWipes', 'cardDraw', 'extraTurns', 'massLandDenial'];

describe('categories in the analyze response', () => {
  it('counts commanders in their categories', async () => {
    const deck = await analyze(deckText(['Tymna the Weaver'], []));
    expect(deck.status).toBe('ok');
    expect(deck.analysis.categories.cardDraw).toEqual({ count: 1, cards: ['Tymna the Weaver'] });
  });

  it('weights a non-singleton card by quantity and lists it once', async () => {
    const deck = await analyze(deckText(["Atraxa, Praetors' Voice"], ['2 Demonic Tutor']).replace('98 Plains', '97 Plains'));
    expect(deck.status).toBe('ok');
    expect(deck.warnings.map((w: { code: string }) => w.code)).toContain('NOT_SINGLETON');
    expect(deck.analysis.categories.tutors).toEqual({ count: 2, cards: ['Demonic Tutor'] });
  });

  it('adds up the same card listed on separate lines and under a face name', async () => {
    const deck = await analyze(deckText(["Atraxa, Praetors' Voice"], ['Demonic Tutor', 'Demonic Tutor', 'Fire // Ice', 'Ice']));
    expect(deck.analysis.categories.tutors).toEqual({ count: 2, cards: ['Demonic Tutor'] });
  });

  it('counts a card fully in every category it belongs to', async () => {
    const deck = await analyze(deckText(["Atraxa, Praetors' Voice"], ['Cyclonic Rift', 'Mana Drain', 'Sol Ring']));
    const { interaction, boardWipes, counterspells, ramp, fastMana } = deck.analysis.categories;
    expect(interaction).toEqual({ count: 2, cards: ['Cyclonic Rift', 'Mana Drain'] });
    expect(boardWipes.cards).toContain('Cyclonic Rift');
    expect(counterspells.cards).toEqual(['Mana Drain']);
    expect(ramp.cards).toEqual(['Mana Drain', 'Sol Ring']);
    expect(fastMana.cards).toEqual(['Sol Ring']);
  });

  it('leaves unknown cards out of every category', async () => {
    const deck = await analyze(deckText(["Atraxa, Praetors' Voice"], ['Not A Real Card', 'Sol Ring']));
    expect(deck.status).toBe('ok');
    expect(deck.warnings).toContainEqual(expect.objectContaining({ code: 'UNKNOWN_CARDS', cards: ['Not A Real Card'] }));
    const listed = Object.values(deck.analysis.categories).flatMap((c) => (c as { cards: string[] }).cards);
    expect(listed).not.toContain('Not A Real Card');
    expect(deck.analysis.categories.ramp.count).toBe(1);
  });

  it('returns every category key with zero counts for a deck of only basics and a vanilla commander', async () => {
    const deck = await analyze(deckText(['Craw Wurm'], []));
    expect(Object.keys(deck.analysis.categories).sort()).toEqual([...KEYS].sort());
    for (const key of KEYS) expect(deck.analysis.categories[key]).toEqual({ count: 0, cards: [] });
  });

  it('counts a fast-mana land as fast mana but not ramp', async () => {
    const deck = await analyze(deckText(["Atraxa, Praetors' Voice"], ['Ancient Tomb', 'Gemstone Caverns']));
    expect(deck.analysis.categories.fastMana.cards).toEqual(['Ancient Tomb', 'Gemstone Caverns']);
    expect(deck.analysis.categories.ramp).toEqual({ count: 0, cards: [] });
  });
});

describe('categories rules on synthetic cards', () => {
  it('puts a nonland card with produced mana and no tags in ramp only', () => {
    const result = categories([{ card: card({ produced_mana: ['C'] }), quantity: 1 }], new Map());
    expect(result.ramp).toEqual({ count: 1, cards: ['Test Card'] });
    expect(Object.entries(result).filter(([, c]) => c.count).map(([k]) => k)).toEqual(['ramp']);
  });

  it('never puts a land in ramp, whether by produced mana or the ramp tag', () => {
    const land = card({ type_line: 'Land', produced_mana: ['G'] });
    const result = categories([{ card: land, quantity: 1 }], new Map([['test-oracle', new Set(['rampTags', 'cardDraw'])]]));
    expect(result.ramp.count).toBe(0);
    expect(result.cardDraw.count).toBe(1);
  });

  it('puts a card in ramp through the ramp tag without produced mana', () => {
    const result = categories([{ card: card({}), quantity: 1 }], new Map([['test-oracle', new Set(['rampTags'])]]));
    expect(result.ramp.count).toBe(1);
  });

  it('does not expose internal tag keys as categories', () => {
    const result = categories([{ card: card({}), quantity: 1 }], new Map([['test-oracle', new Set(['rampTags', 'unknownKey'])]]));
    expect(Object.keys(result).sort()).toEqual([...KEYS].sort());
  });

  it('puts a card with no oracle id in no tag category', () => {
    const result = categories([{ card: card({ oracle_id: undefined }), quantity: 1 }], new Map([['test-oracle', new Set(['tutors'])]]));
    expect(Object.values(result).every((c) => c.count === 0)).toBe(true);
  });

  it('matches fast-mana names regardless of case and punctuation normalization', () => {
    const result = categories([{ card: card({ name: "LION'S EYE DIAMOND" }), quantity: 3 }], new Map());
    expect(result.fastMana).toEqual({ count: 3, cards: ["LION'S EYE DIAMOND"] });
  });

  it('sorts category card names', () => {
    const result = categories(
      ['Zeta', 'Alpha', 'Beta'].map((name, i) => ({ card: card({ name, oracle_id: `o${i}`, produced_mana: ['C'] }), quantity: 1 })),
      new Map(),
    );
    expect(result.ramp.cards).toEqual(['Alpha', 'Beta', 'Zeta']);
  });

  it('marks a card with any land face, and keeps it out of ramp unless it has the ramp tag', () => {
    const faces = (front: string, back: string) => ({ card_faces: [{ name: 'A', type_line: front }, { name: 'B', type_line: back }], produced_mana: ['R'] });
    const modal = card(faces('Instant', 'Land'));
    expect(modal.hasLandFace).toBe(true);
    expect(card(faces('Legendary Enchantment', 'Legendary Land')).hasLandFace).toBe(true);
    expect(card(faces('Instant', 'Sorcery')).hasLandFace).toBe(false);
    expect(card({ produced_mana: ['C'] }).hasLandFace).toBe(false);
    expect(categories([{ card: modal, quantity: 1 }], new Map()).ramp.count).toBe(0);
    expect(categories([{ card: modal, quantity: 1 }], new Map([['test-oracle', new Set(['rampTags'])]])).ramp.count).toBe(1);
  });

  it('never puts a card with a land front face in ramp, even with the ramp tag', () => {
    const abbey = card({ layout: 'transform', card_faces: [{ name: 'A', type_line: 'Land' }, { name: 'B', type_line: 'Legendary Creature' }], produced_mana: ['C'] });
    expect(categories([{ card: abbey, quantity: 1 }], new Map([['test-oracle', new Set(['rampTags'])]])).ramp.count).toBe(0);
  });

  it('treats a card whose faces lack type lines as having no land face', () => {
    expect(card({ card_faces: [{ name: 'A' }, { name: 'B' }] }).hasLandFace).toBe(false);
  });

  it('applies category overrides last, leaving other categories alone', () => {
    const path = card({ name: 'Path to Exile', type_line: 'Instant' });
    const result = categories([{ card: path, quantity: 1 }], new Map([['test-oracle', new Set(['rampTags', 'interaction'])]]));
    expect(result.ramp.count).toBe(0);
    expect(result.interaction.count).toBe(1);
  });
});

