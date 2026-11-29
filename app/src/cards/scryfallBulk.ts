import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyBaseLogger } from 'fastify';
import { loadCardFile, type CardIndex } from './cardIndex.js';

export interface CardData { index: CardIndex; updatedAt: Date }
export type CardStore = Partial<CardData>;

export interface CardDataOptions {
  dir: string;
  maxAgeHours: number;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
  baseUrl?: string;
  minCards?: number;
}

const USER_AGENT = 'CardAdvantage/0.1';
const RETRY_DELAYS_MS = [60_000, 300_000, 900_000];

async function download(baseUrl: string, file: string, minCards: number): Promise<CardData> {
  const meta = await fetch(`${baseUrl}/bulk-data/oracle-cards`, {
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
    const index = await loadCardFile(tmp);
    const cards = new Set(index.values()).size;
    if (cards < minCards) throw new Error(`Scryfall bulk download has only ${cards} cards; expected at least ${minCards}`);
    await rename(tmp, file);
    return { index, updatedAt: (await stat(file)).mtime };
  } finally {
    await rm(tmp, { force: true });
  }
}

export async function loadCardData({ dir, maxAgeHours, log, baseUrl = 'https://api.scryfall.com', minCards = 20_000 }: CardDataOptions): Promise<CardData> {
  const file = join(dir, 'oracle-cards.jsonl.gz');
  const readCache = async () => {
    const { mtime } = await stat(file);
    try {
      return { index: await loadCardFile(file), updatedAt: mtime };
    } catch (err) {
      log.warn({ err }, 'Card data cache is corrupt; deleting it');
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
    return await download(baseUrl, file, minCards);
  } catch (err) {
    const stale = await readCache().catch(() => undefined);
    if (!stale) throw err;
    log.warn({ err }, 'Card data download failed; using stale cache');
    return stale;
  }
}

export function startCardData(store: CardStore, options: CardDataOptions): void {
  let attempt = 0;
  const run = async () => {
    try {
      Object.assign(store, await loadCardData(options));
      options.log.info({ names: store.index!.size, updatedAt: store.updatedAt }, 'Card data ready');
    } catch (err) {
      const delay = RETRY_DELAYS_MS[Math.min(attempt++, RETRY_DELAYS_MS.length - 1)];
      options.log.error({ err }, `Card data unavailable; retrying in ${delay / 60_000} min`);
      setTimeout(run, delay);
    }
  };
  void run();
}
