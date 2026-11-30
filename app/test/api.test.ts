import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { CardIndex } from '../src/cards/cardIndex.js';
import type { CardStore } from '../src/cards/scryfallBulk.js';
import { deckText, fixtureIndex, fixtureTags } from './helpers.js';

const index = await fixtureIndex();
const updatedAt = new Date('2026-01-01T00:00:00Z');
const tags = await fixtureTags();
const text = (t: string) => ({ source: { type: 'text', text: t } });
const analyze = (store: CardStore, payload: unknown) => buildApp(store).inject({ method: 'POST', url: '/api/analyze', payload: payload as object });

describe('GET /api/health', () => {
  it('returns 503 until both card and tag data load, then 200', async () => {
    const store: CardStore = {};
    const app = buildApp(store);
    const starting = await app.inject('/api/health');
    expect(starting.statusCode).toBe(503);
    expect(starting.json()).toEqual({
      status: 'starting',
      cardData: { ready: false, updatedAt: null },
      tagData: { ready: false, updatedAt: null, missingSlugs: [] },
    });
    Object.assign(store, { index, updatedAt });
    const cardsOnly = await app.inject('/api/health');
    expect(cardsOnly.statusCode).toBe(503);
    expect(cardsOnly.json()).toMatchObject({ status: 'starting', cardData: { ready: true }, tagData: { ready: false } });
    store.tags = { ...tags, missingSlugs: ['gone'] };
    const ready = await app.inject('/api/health');
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({
      status: 'ok',
      cardData: { ready: true, updatedAt: '2026-01-01T00:00:00.000Z' },
      tagData: { ready: true, updatedAt: '2026-01-02T00:00:00.000Z', missingSlugs: ['gone'] },
    });
  });

  it('returns 503 with tag data ready and card data not ready', async () => {
    const res = await buildApp({ tags }).inject('/api/health');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'starting',
      cardData: { ready: false, updatedAt: null },
      tagData: { ready: true, updatedAt: '2026-01-02T00:00:00.000Z', missingSlugs: [] },
    });
  });
});

describe('POST /api/analyze', () => {
  const ready: CardStore = { index, updatedAt, tags };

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

  it.each([['no data', {}], ['card data only', { index, updatedAt }], ['tag data only', { tags }]])('returns 503 with Retry-After with %s', async (_label, store) => {
    const res = await analyze(store, { decks: [text('Sol Ring')] });
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('10');
    expect(res.json()).toEqual({ error: 'CARD_DATA_UNAVAILABLE', message: 'Card data is still loading. Try again shortly.' });
  });

  it('starts analyzing once tag data arrives on the same running app', async () => {
    const store: CardStore = { index, updatedAt };
    const app = buildApp(store);
    const payload = { decks: [text(deckText(['Tymna the Weaver'], ['Sol Ring']))] };
    expect((await app.inject({ method: 'POST', url: '/api/analyze', payload })).statusCode).toBe(503);
    store.tags = tags;
    const res = await app.inject({ method: 'POST', url: '/api/analyze', payload });
    expect(res.statusCode).toBe(200);
    expect(res.json().decks[0].analysis.categories.fastMana.cards).toEqual(['Sol Ring']);
  });

  it('still analyzes when some config slugs are missing upstream', async () => {
    const res = await analyze({ index, updatedAt, tags: { ...tags, missingSlugs: ['tutor'] } }, { decks: [text(deckText(['Tymna the Weaver'], []))] });
    expect(res.statusCode).toBe(200);
    expect(res.json().decks[0].status).toBe('ok');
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
    expect(body.tagDataUpdatedAt).toBe('2026-01-02T00:00:00.000Z');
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
    expect(body.decks[0].analysis.categories).toEqual({
      tutors: { count: 0, cards: [] },
      ramp: { count: 1, cards: ['Sol Ring'] },
      fastMana: { count: 1, cards: ['Sol Ring'] },
      interaction: { count: 0, cards: [] },
      counterspells: { count: 0, cards: [] },
      boardWipes: { count: 0, cards: [] },
      cardDraw: { count: 1, cards: ['Rhystic Study'] },
      extraTurns: { count: 0, cards: [] },
      massLandDenial: { count: 0, cards: [] },
    });
  });

  it('reports unexpected errors per deck without internals', async () => {
    const broken = { get: () => { throw new Error('secret detail'); } } as unknown as CardIndex;
    const res = await analyze({ index: broken, updatedAt, tags }, { decks: [text('Sol Ring')] });
    expect(res.statusCode).toBe(200);
    expect(res.json().decks[0].errors).toEqual([{ code: 'INTERNAL_ERROR', message: expect.any(String) }]);
    expect(res.body).not.toContain('secret detail');
  });
});
