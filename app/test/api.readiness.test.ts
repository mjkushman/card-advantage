import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { CardStore } from '../src/cards/scryfallBulk.js';
import { deckText, fixtureIndex, fixtureTags } from './helpers.js';

const index = await fixtureIndex();
const tags = await fixtureTags();
const updatedAt = new Date('2026-01-01T00:00:00Z');

describe('readiness with only one data set loaded', () => {
  it('reports health 503 with tag data ready and card data not ready', async () => {
    const res = await buildApp({ tags: { ...tags, missingSlugs: ['gone'] } }).inject('/api/health');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'starting',
      cardData: { ready: false, updatedAt: null },
      tagData: { ready: true, updatedAt: '2026-01-02T00:00:00.000Z', missingSlugs: ['gone'] },
    });
  });

  it('reports health 503 with card data ready and empty missingSlugs while tags load', async () => {
    const res = await buildApp({ index, updatedAt }).inject('/api/health');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'starting',
      cardData: { ready: true, updatedAt: '2026-01-01T00:00:00.000Z' },
      tagData: { ready: false, updatedAt: null, missingSlugs: [] },
    });
  });

  it('starts analyzing once tag data arrives on the same running app', async () => {
    const store: CardStore = { index, updatedAt };
    const app = buildApp(store);
    const payload = { decks: [{ source: { type: 'text', text: deckText(['Tymna the Weaver'], ['Sol Ring']) } }] };
    expect((await app.inject({ method: 'POST', url: '/api/analyze', payload })).statusCode).toBe(503);
    store.tags = tags;
    const res = await app.inject({ method: 'POST', url: '/api/analyze', payload });
    expect(res.statusCode).toBe(200);
    expect(res.json().tagDataUpdatedAt).toBe('2026-01-02T00:00:00.000Z');
    expect(res.json().decks[0].analysis.categories.fastMana.cards).toEqual(['Sol Ring']);
  });

  it('still analyzes when some config slugs are missing upstream', async () => {
    const res = await buildApp({ index, updatedAt, tags: { ...tags, missingSlugs: ['tutor'] } }).inject({
      method: 'POST',
      url: '/api/analyze',
      payload: { decks: [{ source: { type: 'text', text: deckText(['Tymna the Weaver'], []) } }] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().decks[0].status).toBe('ok');
  });
});
