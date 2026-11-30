import { describe, expect, it } from 'vitest';
import tagCategories from '../src/analysis/data/tag-categories.json' with { type: 'json' };
import { buildTagIndex, checkCategoryRoots, loadTagFile } from '../src/cards/tagIndex.js';
import { keys, tag, TAG_FIXTURE } from './helpers.js';

const tags = [
  tag('tutor', ['tutor-card', 'tutor-to'], ['root-card']),
  tag('tutor-card', ['tutor-deep'], ['demonic', 'cultivate-like']),
  tag('tutor-deep', ['tutor', 'tutor-to-hand'], ['deep-card']),
  tag('tutor-to', ['tutor-to-hand'], []),
  tag('tutor-to-hand', [], ['demonic', 'only-excluded']),
  tag('counterspell', [], ['counter'], ['counter']),
  tag('unrelated', [], ['demonic', 'mill']),
];

describe('buildTagIndex', () => {
  const { index, missingSlugs } = buildTagIndex(tags, {
    tutors: { include: ['tutor'], exclude: ['tutor-to'] },
    counters: { include: ['counter'] },
    gone: { include: ['no-such-slug'] },
  });

  it('follows descendants through multiple levels and terminates on cycles', () => {
    expect(keys(index, 'root-card')).toEqual(['tutors']);
    expect(keys(index, 'deep-card')).toEqual(['tutors']);
  });

  it('excludes at the tag level, so a card with an included tag stays in', () => {
    expect(keys(index, 'demonic')).toEqual(['tutors']);
    expect(index.has('only-excluded')).toBe(false);
  });

  it('counts a tag with two parents once and ignores unrelated tags', () => {
    expect(index.has('mill')).toBe(false);
    expect([...index.keys()].sort()).toEqual(['counter', 'cultivate-like', 'deep-card', 'demonic', 'root-card']);
  });

  it('resolves a slug through aliases and reports missing slugs', () => {
    expect(keys(index, 'counter')).toEqual(['counters']);
    expect(missingSlugs).toEqual(['no-such-slug']);
  });

  it('includes an includeExact tag without its descendants, even if an include root reaches it', () => {
    const shallow = [tag('impulse', ['impulse-creature'], ['impulse-own']), tag('impulse-creature', [], ['company']), tag('draw', ['impulse'], ['draw-own'])];
    const build = (include: string[], tags = shallow) => buildTagIndex(tags, { cardDraw: { include, includeExact: ['impulse', 'nope'] } });
    expect([...build([]).index.keys()]).toEqual(['impulse-own']);
    expect(build([]).missingSlugs).toEqual(['nope']);
    const grown = [tag('impulse', ['impulse-creature', 'impulse-new'], ['impulse-own']), shallow[1], tag('impulse-new', [], ['new-own'])];
    expect([...build([], grown).index.keys()]).toEqual(['impulse-own']);
    expect([...build(['draw']).index.keys()].sort()).toEqual(['company', 'draw-own', 'impulse-own']);
  });

  it('adds exactly the fixture cards tagged impulse itself to cardDraw', async () => {
    const raw = await loadTagFile(TAG_FIXTURE);
    const impulse = raw.find((t) => t.slug === 'impulse')!;
    const { includeExact: _, ...withoutExact } = tagCategories.cardDraw;
    const members = (cardDraw: typeof withoutExact) => [...buildTagIndex(raw, { cardDraw }).index.keys()].sort();
    expect(members(tagCategories.cardDraw)).toEqual([...new Set([...members(withoutExact), ...impulse.oracleIds])].sort());
  });
});

describe('checkCategoryRoots', () => {
  it('accepts the shipped config', () => {
    expect(checkCategoryRoots(tagCategories)).toBe(tagCategories);
  });

  it('accepts empty lists for every field', () => {
    const config = { k: { include: [], includeExact: [], exclude: [] } };
    expect(checkCategoryRoots(config)).toBe(config);
  });

  it.each([
    [{ k: null }, /"k" needs an include array/],
    [{ k: { include: null } }, /k\.include/],
    [{ k: { include: ['a'], exclude: ['b', 7] } }, /k\.exclude/],
    [{ k: { include: ['a'], includeExact: [null] } }, /k\.includeExact/],
    [{ k: { include: ['a'], descendants: false } }, /k\.descendants/],
    [{ k: { include: ['a'], includeExact: 'b' } }, /k\.includeExact/],
    [{ k: { include: [{ slug: 'a' }] } }, /k\.include/],
    [{ k: { exclude: ['a'] } }, /"k" needs an include array/],
    [{ k: ['a'] }, /k\.0/],
  ])('rejects %j', (config, error) => {
    expect(() => checkCategoryRoots(config)).toThrow(error);
  });
});
