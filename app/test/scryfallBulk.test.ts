import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { copyFile, mkdtemp, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCardData } from '../src/cards/scryfallBulk.js';
import { FIXTURE } from './helpers.js';

const fixture = await readFile(FIXTURE);
const smallCache = gzipSync(JSON.stringify({ name: 'Only Card', oracle_id: 'x', layout: 'normal', legalities: { commander: 'legal' } }) + '\n');
let mode: 'ok' | 'fail' | 'truncated' | 'reset' = 'ok';
const requests: { url: string; headers: IncomingHttpHeaders }[] = [];

const server = createServer((req, res) => {
  requests.push({ url: req.url!, headers: req.headers });
  if (mode === 'fail') return res.writeHead(500).end();
  if (req.url === '/bulk-data/oracle-cards') {
    const { port } = server.address() as AddressInfo;
    return res.end(JSON.stringify({ jsonl_download_uri: `http://127.0.0.1:${port}/file.jsonl.gz` }));
  }
  if (mode === 'truncated') return res.end(fixture.subarray(0, fixture.length / 2));
  if (mode === 'reset') {
    res.writeHead(200, { 'Content-Length': fixture.length });
    return res.write(fixture.subarray(0, 1000), () => res.destroy());
  }
  res.end(fixture);
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
afterAll(() => server.close());

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
let dir: string;
let file: string;
const load = (minCards = 0) => loadCardData({ dir, maxAgeHours: 24, log, baseUrl, minCards });
const writeCache = async (data: Buffer, ageHours: number) => {
  await writeFile(file, data);
  const time = new Date(Date.now() - ageHours * 3_600_000);
  await utimes(file, time, time);
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'card-data-'));
  file = join(dir, 'oracle-cards.jsonl.gz');
  mode = 'ok';
  requests.length = 0;
  vi.clearAllMocks();
});

describe('loadCardData', () => {
  it('uses a fresh cache without downloading', async () => {
    await copyFile(FIXTURE, file);
    const { index } = await load();
    expect(index.get('sol ring')).toBeDefined();
    expect(requests).toHaveLength(0);
  });

  it('downloads when the cache is stale, sending the required headers', async () => {
    await writeCache(smallCache, 25);
    const { index, updatedAt } = await load();
    expect(index.get('sol ring')).toBeDefined();
    expect(Date.now() - updatedAt.getTime()).toBeLessThan(60_000);
    expect(await readFile(file)).toEqual(fixture);
    expect(requests.map((r) => [r.url, r.headers['user-agent'], r.headers.accept])).toEqual([
      ['/bulk-data/oracle-cards', 'CardAdvantage/0.1', 'application/json'],
      ['/file.jsonl.gz', 'CardAdvantage/0.1', '*/*'],
    ]);
  });

  it.each(['fail', 'truncated', 'reset'] as const)('keeps and loads the stale cache when the download is %s', async (m) => {
    mode = m;
    await writeCache(smallCache, 25);
    const { index } = await load();
    expect(index.get('only card')).toBeDefined();
    expect(await readFile(file)).toEqual(smallCache);
    expect(await readdir(dir)).toEqual(['oracle-cards.jsonl.gz']);
    expect(log.warn).toHaveBeenCalled();
  });

  it('deletes a corrupt cache and downloads again', async () => {
    await writeCache(Buffer.from('not gzip'), 0);
    const { index } = await load();
    expect(index.get('sol ring')).toBeDefined();
    expect(requests).toHaveLength(2);
  });

  it('keeps the cache when the download has fewer cards than the minimum', async () => {
    await writeCache(smallCache, 25);
    const { index } = await load(1_000);
    expect(index.get('only card')).toBeDefined();
    expect(await readFile(file)).toEqual(smallCache);
    expect(await readdir(dir)).toEqual(['oracle-cards.jsonl.gz']);
  });

  it('fails when there is no cache and the download has fewer cards than the minimum', async () => {
    await expect(load(1_000)).rejects.toThrow('expected at least 1000');
    expect(await readdir(dir)).toEqual([]);
  });

  it('fails when there is no cache and the download fails', async () => {
    mode = 'fail';
    await expect(load()).rejects.toThrow('HTTP 500');
    expect(await readdir(dir)).toEqual([]);
  });
});
