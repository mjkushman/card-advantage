import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { startCardData, type CardStore } from '../src/cards/scryfallBulk.js';
import { FIXTURE } from './helpers.js';

const fixture = await readFile(FIXTURE);
let scryfallUp = false;
const server = createServer((req, res) => {
  if (!scryfallUp) return res.writeHead(503).end();
  if (req.url === '/bulk-data/oracle-cards') {
    const { port } = server.address() as AddressInfo;
    return res.end(JSON.stringify({ jsonl_download_uri: `http://127.0.0.1:${port}/file.jsonl.gz` }));
  }
  res.end(fixture);
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
afterAll(() => server.close());
afterEach(() => vi.restoreAllMocks());

it('retries after 1, 5, then every 15 minutes, and serves requests once a retry succeeds', async () => {
  const realSetTimeout = globalThis.setTimeout;
  const retries: { run: () => void; delay: number }[] = [];
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, delay?: number) => {
    if (delay !== undefined && delay >= 60_000) {
      retries.push({ run: fn, delay });
      return 0 as unknown as NodeJS.Timeout;
    }
    return realSetTimeout(fn, delay);
  }) as typeof setTimeout);

  const store: CardStore = {};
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
