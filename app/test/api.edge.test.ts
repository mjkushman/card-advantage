import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { CardStore } from '../src/cards/scryfallBulk.js';
import { deckText, fixtureIndex, fixtureTags } from './helpers.js';

const ready: CardStore = { index: await fixtureIndex(), updatedAt: new Date('2026-01-01T00:00:00Z'), tags: await fixtureTags() };
const text = (t: string) => ({ source: { type: 'text', text: t } });
const post = (payload: unknown) => buildApp(ready).inject({ method: 'POST', url: '/api/analyze', payload: payload as object });
const postRaw = (body: string, contentType: string) =>
  buildApp(ready).inject({ method: 'POST', url: '/api/analyze', payload: body, headers: { 'content-type': contentType } });
const VALID = deckText(["Atraxa, Praetors' Voice"], ['Sol Ring']);

describe('POST /api/analyze request handling', () => {
  it.each([
    ['malformed JSON', '{"decks": [', 'application/json'],
    ['an empty JSON body', '', 'application/json'],
    ['a JSON null body', 'null', 'application/json'],
    ['a plain-text body', VALID, 'text/plain'],
    ['a prototype-poisoning key', '{"decks":[{"source":{"type":"text","text":""}}],"__proto__":{"x":1}}', 'application/json'],
  ])('rejects %s with 400 BAD_REQUEST', async (_label, body, contentType) => {
    const res = await postRaw(body, contentType);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'BAD_REQUEST', message: expect.any(String) });
  });

  it('rejects a request with no body', async () => {
    const res = await buildApp(ready).inject({ method: 'POST', url: '/api/analyze' });
    expect(res.statusCode).toBe(400);
  });

  it.each([
    ['an extra top-level property', { decks: [text(VALID)], extra: true }],
    ['decks as an object', { decks: text(VALID) }],
    ['a missing decks property', {}],
    ['a name over 80 characters', { decks: [{ name: 'x'.repeat(81), ...text(VALID) }] }],
    ['a missing text', { decks: [{ source: { type: 'text' } }] }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await post(body);
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('BAD_REQUEST');
  });

  // BUG: Fastify's default Ajv coerceTypes turns null/numbers into strings, so these pass the schema.
  it.each([
    ['a null text', { decks: [{ source: { type: 'text', text: null } }] }],
    ['a numeric text', { decks: [{ source: { type: 'text', text: 123 } }] }],
    ['a numeric name', { decks: [{ name: 5, ...text(VALID) }] }],
  ])('BUG: rejects %s with 400', async (_label, body) => {
    expect((await post(body)).statusCode).toBe(400);
  });

  it('accepts a name of exactly 80 characters and returns it', async () => {
    const res = await post({ decks: [{ name: 'x'.repeat(80), ...text(VALID) }] });
    expect(res.statusCode).toBe(200);
    expect(res.json().decks[0].name).toBe('x'.repeat(80));
  });

  it('accepts exactly 4 decks and returns them in order', async () => {
    const res = await post({ decks: [text(VALID), text(''), text(VALID), { name: 'Last', ...text('1 Sol Ring') }] });
    expect(res.statusCode).toBe(200);
    expect(res.json().decks.map((d: { index: number; status: string }) => [d.index, d.status])).toEqual([
      [0, 'ok'],
      [1, 'error'],
      [2, 'ok'],
      [3, 'error'],
    ]);
  });

  it('accepts 4 decks at the 20,000 character limit under the body limit', async () => {
    const deck = VALID + ' '.repeat(20_000 - VALID.length);
    const res = await post({ decks: Array(4).fill(text(deck)) });
    expect(res.statusCode).toBe(200);
    expect(res.json().decks.every((d: { status: string }) => d.status === 'ok')).toBe(true);
  });

  it('returns TEXT_TOO_LONG for one oversized deck without affecting the others', async () => {
    const res = await post({ decks: [text('x'.repeat(20_001)), text(VALID)] });
    expect(res.statusCode).toBe(200);
    const [tooLong, ok] = res.json().decks;
    expect(tooLong.errors.map((e: { code: string }) => e.code)).toEqual(['TEXT_TOO_LONG']);
    expect(ok.status).toBe('ok');
  });

  it('labels 413 responses PAYLOAD_TOO_LARGE', async () => {
    const res = await post({ decks: [text('x'.repeat(129 * 1024))] });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ error: 'PAYLOAD_TOO_LARGE' });
  });

  it('handles CRLF deck text the same as LF', async () => {
    const res = await post({ decks: [text(VALID.replace(/\n/g, '\r\n'))] });
    expect(res.json().decks[0]).toMatchObject({ status: 'ok', name: "Atraxa, Praetors' Voice", deck: { cardCount: 100 } });
  });

  // BUG: parseText throws on a lone \r inside the text, which surfaces as a 500.
  it('BUG: does not return 500 for deck text with classic Mac CR line endings', async () => {
    const res = await post({ decks: [text(VALID.replace(/\n/g, '\r'))] });
    expect(res.statusCode).toBe(200);
  });

  it('isolates an unexpected exception to the deck that caused it', async () => {
    const index = new Map(ready.index!);
    index.get = (key) => {
      if (key === 'sol ring') throw new Error('boom');
      return Map.prototype.get.call(ready.index, key);
    };
    const res = await buildApp({ ...ready, index }).inject({
      method: 'POST',
      url: '/api/analyze',
      payload: { decks: [text(VALID), text(deckText(["Atraxa, Praetors' Voice"], []))] },
    });
    expect(res.statusCode).toBe(200);
    const [bad, good] = res.json().decks;
    expect(bad).toEqual({ index: 0, name: 'Deck 1', status: 'error', errors: [{ code: 'INTERNAL_ERROR', message: expect.any(String) }], warnings: [] });
    expect(good.status).toBe('ok');
  });
});
