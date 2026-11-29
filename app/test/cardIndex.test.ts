import { describe, expect, it } from 'vitest';
import { addToIndex, toCard, type CardIndex } from '../src/cards/cardIndex.js';
import { fixtureIndex } from './helpers.js';

describe('cardIndex', async () => {
  const index = await fixtureIndex();

  it('skips tokens', () => {
    expect(index.get('treasure')).toBeUndefined();
    expect(index.get('ornithopter')?.layout).toBe('normal');
  });

  it('looks up full names and face names', () => {
    expect(index.get('delver of secrets // insectile aberration')?.name).toBe('Delver of Secrets // Insectile Aberration');
    expect(index.get('delver of secrets')?.name).toBe('Delver of Secrets // Insectile Aberration');
    expect(index.get('ice')?.name).toBe('Fire // Ice');
    expect(index.get('valakut stoneforge')?.name).toBe('Valakut Awakening // Valakut Stoneforge');
  });

  it('keeps only the needed fields, using the front face type line', () => {
    const valakut = index.get('valakut awakening')!;
    expect(valakut.typeLine).toBe('Instant');
    expect(valakut.faceNames).toEqual(['Valakut Awakening', 'Valakut Stoneforge']);
    expect(valakut.oracleText).toContain('\n');
    expect(index.get('rhystic study')).toMatchObject({ gameChanger: true, legalCommander: 'legal', cmc: 3 });
    expect(index.get('sol ring')).toMatchObject({ gameChanger: false, colorIdentity: [] });
    expect(index.get('mana crypt')?.legalCommander).toBe('banned');
  });

  it('prefers a Commander-legal card on name collision, then the first seen', () => {
    const idx: CardIndex = new Map();
    const raw = (oracle_id: string, commander: string) => ({ name: 'Dup', oracle_id, layout: 'normal', legalities: { commander } });
    addToIndex(idx, toCard(raw('a', 'not_legal'))!);
    addToIndex(idx, toCard(raw('b', 'legal'))!);
    addToIndex(idx, toCard(raw('c', 'legal'))!);
    expect(idx.get('dup')?.oracleId).toBe('b');
  });
});
