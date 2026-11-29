import { describe, expect, it } from 'vitest';
import { basicStats } from '../src/analysis/basicStats.js';
import { fixtureIndex } from './helpers.js';

const index = await fixtureIndex();
const entries = (list: [string, number][]) => list.map(([name, quantity]) => ({ card: index.get(name)!, quantity }));

describe('basicStats', () => {
  it('computes game changers, curve, average CMC, and land counts', () => {
    const stats = basicStats(
      entries([
        ['rhystic study', 1],
        ['cyclonic rift', 1],
        ['demonic tutor', 1],
        ['ornithopter', 1],
        ['sol ring', 2],
        ['craterhoof behemoth', 1],
        ['valakut awakening', 1],
        ['lightning bolt', 1],
        ['forest', 10],
      ]),
    );
    expect(stats.gameChangers).toEqual({ count: 3, cards: ['Cyclonic Rift', 'Demonic Tutor', 'Rhystic Study'] });
    expect(stats.manaCurve).toEqual({ '0': 1, '1': 3, '2': 2, '3': 2, '4': 0, '5': 0, '6': 0, '7+': 1 });
    expect(stats.averageCmc).toBe(2.33);
    expect(stats.landCount).toBe(10);
    expect(stats.nonlandCount).toBe(9);
  });

  it('returns null average for an all-land deck', () => {
    expect(basicStats(entries([['forest', 100]]))).toMatchObject({ averageCmc: null, landCount: 100, nonlandCount: 0 });
  });
});
