import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { CardIndex } from '../src/cards/cardIndex.js';
import type { CardStore } from '../src/cards/scryfallBulk.js';
import { deckText, fixtureIndex } from './helpers.js';

const index = await fixtureIndex();
const updatedAt = new Date('2026-01-01T00:00:00Z');
const text = (t: string) => ({ source: { type: 'text', text: t } });
const analyze = (store: CardStore, payload: unknown) => buildApp(store).inject({ method: 'POST', url: '/api/analyze', payload: payload as object });

describe('GET /api/health', () => {
  it('returns 503 until card data loads, then 200', async () => {
    const store: CardStore = {};
    const app = buildApp(store);
    const starting = await app.inject('/api/health');
    expect(starting.statusCode).toBe(503);
    expect(starting.json()).toEqual({ status: 'starting', cardData: { ready: false, updatedAt: null } });
    Object.assign(store, { index, updatedAt });
    const ready = await app.inject('/api/health');
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ok', cardData: { ready: true, updatedAt: '2026-01-01T00:00:00.000Z' } });
  });
});

describe('POST /api/analyze', () => {
  const ready: CardStore = { index, updatedAt };

  it.each([
    ['0 decks', { decks: [] }],
    ['5 decks', { decks: Array(5).fill(text('Sol Ring')) }],
    ['an extra property', { decks: [{ ...text('Sol Ring'), extra: 1 }] }],
    ['an extra source property', { decks: [{ source: { type: 'text', text: '', url: 'x' } }] }],
    ['a missing source', { decks: [{ name: 'x' }] }],
    ['an unknown source type', { decks: [{ source: { type: 'url', text: '' } }] }],
    ['an empty name', { decks: [{ name: '', ...text('') }] }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await analyze(ready, body);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'BAD_REQUEST', message: expect.any(String) });
  });

  it('rejects bodies over 128 KB with 413', async () => {
    const res = await analyze(ready, { decks: [text('x'.repeat(130 * 1024))] });
    expect(res.statusCode).toBe(413);
  });

  it('returns 503 with Retry-After while card data is loading', async () => {
    const res = await analyze({}, { decks: [text('Sol Ring')] });
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('10');
    expect(res.json()).toEqual({ error: 'CARD_DATA_UNAVAILABLE', message: 'Card data is still loading. Try again shortly.' });
  });

  it('analyzes mixed valid and invalid decks in input order with default names', async () => {
    const res = await analyze(ready, {
      decks: [
        { name: 'Mine', ...text(deckText(["Atraxa, Praetors' Voice"], ['Sol Ring', 'Rhystic Study'])) },
        text(''),
        text(deckText(["Kraum, Ludevic's Opus", 'Tymna the Weaver'], ['Cyclonic Rift'])),
      ],
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.cardDataUpdatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(body.decks.map((d: { index: number; name: string; status: string }) => [d.index, d.name, d.status])).toEqual([
      [0, 'Mine', 'ok'],
      [1, 'Deck 2', 'error'],
      [2, "Kraum, Ludevic's Opus & Tymna the Weaver", 'ok'],
    ]);
    expect(body.decks[1]).not.toHaveProperty('deck');
    expect(body.decks[1]).not.toHaveProperty('analysis');
    expect(body.decks[1].errors[0].code).toBe('EMPTY_DECK');
    expect(body.decks[0].deck).toMatchObject({
      commanders: [{ name: "Atraxa, Praetors' Voice", quantity: 1, cmc: 4, typeLine: expect.stringContaining('Legendary'), gameChanger: false }],
      cardCount: 100,
      colorIdentity: ['W', 'U', 'B', 'G'],
    });
    expect(body.decks[0].analysis).toMatchObject({ gameChangers: { count: 1, cards: ['Rhystic Study'] }, landCount: 97, nonlandCount: 3 });
  });

  it('reports unexpected errors per deck without internals', async () => {
    const broken = { get: () => { throw new Error('secret detail'); } } as unknown as CardIndex;
    const res = await analyze({ index: broken, updatedAt }, { decks: [text('Sol Ring')] });
    expect(res.statusCode).toBe(200);
    expect(res.json().decks[0].errors).toEqual([{ code: 'INTERNAL_ERROR', message: expect.any(String) }]);
    expect(res.body).not.toContain('secret detail');
  });
});
