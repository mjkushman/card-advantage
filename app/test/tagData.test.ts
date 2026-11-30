import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadTagData } from '../src/cards/scryfallBulk.js';
import { TAG_FIXTURE } from './helpers.js';

const fixture = await readFile(TAG_FIXTURE);
const smallCache = gzipSync(JSON.stringify({ id: 'x', slug: 'tutor', aliases: [], child_ids: [], taggings: [{ oracle_id: 'only' }] }) + '\n');
const requests: { url: string; headers: IncomingHttpHeaders }[] = [];
let fail = false;
const server = createServer((req, res) => {
  requests.push({ url: req.url!, headers: req.headers });
  if (fail) return res.writeHead(500).end();
  if (req.url === '/bulk-data/oracle-tags') {
    const { port } = server.address() as AddressInfo;
    return res.end(JSON.stringify({ jsonl_download_uri: `http://127.0.0.1:${port}/tags.jsonl.gz` }));
  }
  res.end(fixture);
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
afterAll(() => server.close());

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
let file: string;
const load = (minTags = 0) =>
  loadTagData({ dir: join(file, '..'), maxAgeHours: 24, log, minTags, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
const writeCache = async (ageHours: number, data = smallCache) => {
  await writeFile(file, data);
  const time = new Date(Date.now() - ageHours * 3_600_000);
  await utimes(file, time, time);
};

beforeEach(async () => {
  file = join(await mkdtemp(join(tmpdir(), 'tag-data-')), 'oracle-tags.jsonl.gz');
  fail = false;
  requests.length = 0;
  vi.clearAllMocks();
});

describe('loadTagData', () => {
  it('uses a fresh cache without downloading, and warns about missing slugs', async () => {
    await writeCache(0);
    const { index, missingSlugs } = await load();
    expect([...index.get('only')!]).toEqual(['tutors']);
    expect(missingSlugs).toContain('sweeper');
    expect(log.warn).toHaveBeenCalledWith({ missingSlugs }, expect.any(String));
    expect(requests).toHaveLength(0);
  });

  it('downloads oracle-tags when the cache is stale, sending the required headers', async () => {
    await writeCache(25);
    const { index, missingSlugs } = await load();
    expect(index.size).toBeGreaterThan(10);
    expect(missingSlugs).toEqual([]);
    expect(await readFile(file)).toEqual(fixture);
    expect(requests.map((r) => [r.url, r.headers['user-agent'], r.headers.accept])).toEqual([
      ['/bulk-data/oracle-tags', 'CardAdvantage/0.1', 'application/json'],
      ['/tags.jsonl.gz', 'CardAdvantage/0.1', '*/*'],
    ]);
  });

  it('keeps the cache when the download has fewer tags than the minimum', async () => {
    await writeCache(25);
    const { index } = await load(1_000);
    expect(index.has('only')).toBe(true);
    expect(await readFile(file)).toEqual(smallCache);
  });

  it('keeps and loads the stale cache when the download fails', async () => {
    fail = true;
    await writeCache(25);
    const { index } = await load();
    expect(index.has('only')).toBe(true);
    expect(await readFile(file)).toEqual(smallCache);
    expect(log.warn).toHaveBeenCalled();
  });

  it('deletes a corrupt cache and downloads again', async () => {
    await writeCache(0, Buffer.from('not gzip'));
    const { index } = await load();
    expect(index.size).toBeGreaterThan(10);
    expect(requests).toHaveLength(2);
  });
});
