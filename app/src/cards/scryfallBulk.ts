import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyBaseLogger } from 'fastify';
import rawTagCategories from '../analysis/data/tag-categories.json' with { type: 'json' };
import { loadCardFile, type CardIndex } from './cardIndex.js';
import { buildTagIndex, checkCategoryRoots, loadTagFile, type TagIndex } from './tagIndex.js';

const tagCategories = checkCategoryRoots(rawTagCategories);

export interface CardData { index: CardIndex; updatedAt: Date }
export interface TagData { index: TagIndex; updatedAt: Date; missingSlugs: string[] }
export type CardStore = Partial<CardData> & { tags?: TagData };

export interface BulkOptions {
  dir: string;
  maxAgeHours: number;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
  baseUrl?: string;
}

export interface CardDataOptions extends BulkOptions {
  minCards?: number;
}

export interface TagDataOptions extends BulkOptions {
  minTags?: number;
}

export interface BulkSpec<T> {
  label: string;
  type: string;
  fileName: string;
  parse: (path: string) => Promise<T>;
  check: (data: T) => void;
}

export interface Bulk<T> { data: T; updatedAt: Date }

const USER_AGENT = 'CardAdvantage/0.1';
const RETRY_DELAYS_MS = [60_000, 300_000, 900_000];

async function download<T>(baseUrl: string, file: string, spec: BulkSpec<T>): Promise<Bulk<T>> {
  const meta = await fetch(`${baseUrl}/bulk-data/${spec.type}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!meta.ok) throw new Error(`Scryfall bulk metadata returned HTTP ${meta.status}`);
  const { jsonl_download_uri: uri } = (await meta.json()) as { jsonl_download_uri?: string };
  if (!uri) throw new Error('Scryfall bulk metadata has no jsonl_download_uri');

  const res = await fetch(uri, { headers: { 'User-Agent': USER_AGENT, Accept: '*/*' }, signal: AbortSignal.timeout(300_000) });
  if (!res.ok || !res.body) throw new Error(`Scryfall bulk download returned HTTP ${res.status}`);
  const tmp = `${file}.tmp`;
  try {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
    // Load before rename so a truncated or corrupt download never replaces a good cache.
    const data = await spec.parse(tmp);
    spec.check(data);
    await rename(tmp, file);
    return { data, updatedAt: (await stat(file)).mtime };
  } finally {
    await rm(tmp, { force: true });
  }
}

export async function loadBulk<T>(spec: BulkSpec<T>, { dir, maxAgeHours, log, baseUrl = 'https://api.scryfall.com' }: BulkOptions): Promise<Bulk<T>> {
  const file = join(dir, spec.fileName);
  const readCache = async () => {
    const { mtime } = await stat(file);
    try {
      return { data: await spec.parse(file), updatedAt: mtime };
    } catch (err) {
      log.warn({ err }, `${spec.label} cache is corrupt; deleting it`);
      await rm(file, { force: true });
      throw err;
    }
  };

  const cached = await stat(file).catch(() => undefined);
  if (cached && Date.now() - cached.mtimeMs < maxAgeHours * 3_600_000) {
    const data = await readCache().catch(() => undefined);
    if (data) return data;
  }
  await mkdir(dir, { recursive: true });
  try {
    return await download(baseUrl, file, spec);
  } catch (err) {
    const stale = await readCache().catch(() => undefined);
    if (!stale) throw err;
    log.warn({ err }, `${spec.label} download failed; using stale cache`);
    return stale;
  }
}

export function retryForever(label: string, log: BulkOptions['log'], task: () => Promise<void>): void {
  let attempt = 0;
  const run = async () => {
    try {
      await task();
    } catch (err) {
      const delay = RETRY_DELAYS_MS[Math.min(attempt++, RETRY_DELAYS_MS.length - 1)];
      log.error({ err }, `${label} unavailable; retrying in ${delay / 60_000} min`);
      setTimeout(run, delay);
    }
  };
  void run();
}

export async function loadCardData({ minCards = 20_000, ...options }: CardDataOptions): Promise<CardData> {
  const { data: index, updatedAt } = await loadBulk({
    label: 'Card data',
    type: 'oracle-cards',
    fileName: 'oracle-cards.jsonl.gz',
    parse: loadCardFile,
    check: (index) => {
      const cards = new Set(index.values()).size;
      if (cards < minCards) throw new Error(`Scryfall bulk download has only ${cards} cards; expected at least ${minCards}`);
    },
  }, options);
  return { index, updatedAt };
}

export function startCardData(store: CardStore, options: CardDataOptions): void {
  retryForever('Card data', options.log, async () => {
    Object.assign(store, await loadCardData(options));
    options.log.info({ names: store.index!.size, updatedAt: store.updatedAt }, 'Card data ready');
  });
}

export async function loadTagData({ minTags = 1_000, ...options }: TagDataOptions): Promise<TagData> {
  const { data: tags, updatedAt } = await loadBulk({
    label: 'Tag data',
    type: 'oracle-tags',
    fileName: 'oracle-tags.jsonl.gz',
    parse: loadTagFile,
    check: (tags) => {
      if (tags.length < minTags) throw new Error(`Scryfall bulk download has only ${tags.length} tags; expected at least ${minTags}`);
    },
  }, options);
  const { index, missingSlugs } = buildTagIndex(tags, tagCategories);
  if (missingSlugs.length) options.log.warn({ missingSlugs }, 'Tag category slugs not found in tag data');
  return { index, updatedAt, missingSlugs };
}

export function startTagData(store: CardStore, options: TagDataOptions): void {
  retryForever('Tag data', options.log, async () => {
    store.tags = await loadTagData(options);
    options.log.info({ cards: store.tags.index.size, updatedAt: store.tags.updatedAt }, 'Tag data ready');
  });
}
