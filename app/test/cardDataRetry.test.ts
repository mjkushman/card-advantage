import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { startCardData, startTagData, type CardStore } from '../src/cards/scryfallBulk.js';
import { FIXTURE, TAG_FIXTURE, fixtureTags } from './helpers.js';

const files = { 'oracle-cards': await readFile(FIXTURE), 'oracle-tags': await readFile(TAG_FIXTURE) };
let scryfallUp = false;
let tagsUp = true;
const server = createServer((req, res) => {
  const type = req.url!.split('/').pop()!.replace('.jsonl.gz', '') as keyof typeof files;
  if (!scryfallUp || (type === 'oracle-tags' && !tagsUp)) return res.writeHead(503).end();
  if (req.url!.startsWith('/bulk-data/')) {
    const { port } = server.address() as AddressInfo;
    return res.end(JSON.stringify({ jsonl_download_uri: `http://127.0.0.1:${port}/${type}.jsonl.gz` }));
  }
  res.end(files[type]);
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
afterAll(() => server.close());
afterEach(() => vi.restoreAllMocks());

function captureRetries() {
  const realSetTimeout = globalThis.setTimeout;
  const retries: { run: () => void; delay: number }[] = [];
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, delay?: number) => {
    if (delay !== undefined && delay >= 60_000) {
      retries.push({ run: fn, delay });
      return 0 as unknown as NodeJS.Timeout;
    }
    return realSetTimeout(fn, delay);
  }) as typeof setTimeout);
  return retries;
}

it('retries after 1, 5, then every 15 minutes, and serves requests once a retry succeeds', async () => {
  const retries = captureRetries();
  const store: CardStore = { tags: await fixtureTags() };
  const app = buildApp(store);
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const dir = await mkdtemp(join(tmpdir(), 'card-retry-'));
  startCardData(store, { dir, maxAgeHours: 24, log, minCards: 0, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });

  for (let attempt = 1; attempt <= 4; attempt++) {
    await vi.waitFor(() => expect(retries).toHaveLength(attempt));
    if (attempt < 4) retries[attempt - 1].run();
  }
  expect(retries.map((r) => r.delay)).toEqual([60_000, 300_000, 900_000, 900_000]);
  expect((await app.inject('/api/health')).statusCode).toBe(503);

  scryfallUp = true;
  retries[3].run();
  await vi.waitFor(() => expect(store.index).toBeDefined());
  expect((await app.inject('/api/health')).statusCode).toBe(200);
  const analyze = await app.inject({ method: 'POST', url: '/api/analyze', payload: { decks: [{ source: { type: 'text', text: '1 Sol Ring' } }] } });
  expect(analyze.statusCode).toBe(200);
  expect(retries).toHaveLength(4);
});

it('retries tag data independently of card data', async () => {
  const retries = captureRetries();
  scryfallUp = true;
  tagsUp = false;
  const store: CardStore = {};
  const app = buildApp(store);
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const options = { dir: await mkdtemp(join(tmpdir(), 'tag-retry-')), maxAgeHours: 24, log, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  startCardData(store, { ...options, minCards: 0 });
  startTagData(store, { ...options, minTags: 0 });

  await vi.waitFor(() => {
    expect(store.index).toBeDefined();
    expect(retries).toHaveLength(1);
  });
  const health = await app.inject('/api/health');
  expect(health.statusCode).toBe(503);
  expect(health.json()).toMatchObject({ cardData: { ready: true }, tagData: { ready: false } });

  tagsUp = true;
  retries[0].run();
  await vi.waitFor(() => expect(store.tags).toBeDefined());
  expect((await app.inject('/api/health')).statusCode).toBe(200);
});
