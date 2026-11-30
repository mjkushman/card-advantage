import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { normalizeName } from './normalizeName.js';

export interface Card {
  name: string;
  oracleId: string;
  cmc: number;
  typeLine: string;
  manaCost: string;
  colorIdentity: string[];
  gameChanger: boolean;
  legalCommander: string;
  producedMana: string[];
  oracleText: string;
  layout: string;
  faceNames: string[];
  hasLandFace: boolean;
}

export type CardIndex = Map<string, Card>;

interface ScryfallFace { name: string; type_line?: string; mana_cost?: string; oracle_text?: string }

const SKIPPED_LAYOUTS = new Set(['token', 'double_faced_token', 'emblem', 'art_series', 'vanguard', 'scheme', 'planar']);

export function toCard(raw: any): Card | undefined {
  if (SKIPPED_LAYOUTS.has(raw.layout)) return undefined;
  const faces: ScryfallFace[] = raw.card_faces ?? [];
  return {
    name: raw.name,
    oracleId: raw.oracle_id,
    cmc: raw.cmc ?? 0,
    typeLine: faces[0]?.type_line ?? raw.type_line ?? '',
    manaCost: raw.mana_cost ?? faces[0]?.mana_cost ?? '',
    colorIdentity: raw.color_identity ?? [],
    gameChanger: raw.game_changer ?? false,
    legalCommander: raw.legalities?.commander ?? 'not_legal',
    producedMana: raw.produced_mana ?? [],
    oracleText: faces.length ? faces.map((f) => f.oracle_text ?? '').join('\n') : raw.oracle_text ?? '',
    layout: raw.layout,
    faceNames: faces.map((f) => f.name),
    hasLandFace: faces.some((f) => f.type_line?.includes('Land') ?? false),
  };
}

// Commander-playable beats not_legal, then an exact full name beats another card's face name; ties keep the first seen.
const rank = (card: Card, key: string) =>
  (card.legalCommander !== 'not_legal' ? 2 : 0) + (normalizeName(card.name) === key ? 1 : 0);

export function addToIndex(index: CardIndex, card: Card): void {
  for (const key of new Set([card.name, ...card.faceNames].map(normalizeName))) {
    const existing = index.get(key);
    if (!existing || rank(card, key) > rank(existing, key)) index.set(key, card);
  }
}

export async function* readJsonl(path: string): AsyncGenerator<any> {
  const lines = createInterface({ input: pipeline(createReadStream(path), createGunzip(), () => {}), crlfDelay: Infinity });
  for await (const line of lines) if (line.trim()) yield JSON.parse(line);
}

export async function loadCardFile(path: string): Promise<CardIndex> {
  const index: CardIndex = new Map();
  for await (const raw of readJsonl(path)) {
    const card = toCard(raw);
    if (card) addToIndex(index, card);
  }
  return index;
}
