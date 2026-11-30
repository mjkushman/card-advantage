import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildTagIndex, loadTagFile } from '../src/cards/tagIndex.js';
import { keys, tag } from './helpers.js';

describe('buildTagIndex edge cases', () => {
  it('terminates on a tag that lists itself as a child', () => {
    const { index } = buildTagIndex([tag('loop', ['loop'], ['a'])], { k: { include: ['loop'] } });
    expect(keys(index, 'a')).toEqual(['k']);
  });

  it('terminates on a two-tag cycle and reaches both tags from either root', () => {
    const tags = [tag('x', ['y'], ['in-x']), tag('y', ['x'], ['in-y'])];
    const { index } = buildTagIndex(tags, { fromX: { include: ['x'] }, fromY: { include: ['y'] } });
    expect(keys(index, 'in-x')).toEqual(['fromX', 'fromY']);
    expect(keys(index, 'in-y')).toEqual(['fromX', 'fromY']);
  });

  it('ignores child ids that are not in the file', () => {
    const { index, missingSlugs } = buildTagIndex([tag('root', ['ghost'], ['a'])], { k: { include: ['root'] } });
    expect(keys(index, 'a')).toEqual(['k']);
    expect(missingSlugs).toEqual([]);
  });

  it('adds nothing for a key whose include is also excluded', () => {
    const { index } = buildTagIndex([tag('root', ['child'], ['a']), tag('child', [], ['b'])], { k: { include: ['root'], exclude: ['root'] } });
    expect(index.size).toBe(0);
  });

  it('excludes a tag reached through an excluded parent even when it also has an included parent', () => {
    const tags = [tag('root', ['shared', 'bad'], []), tag('bad', ['shared'], []), tag('shared', [], ['a'])];
    const { index } = buildTagIndex(tags, { k: { include: ['root'], exclude: ['bad'] } });
    expect(index.has('a')).toBe(false);
  });

  it('reports a missing exclude slug and still builds the include set', () => {
    const { index, missingSlugs } = buildTagIndex([tag('root', [], ['a'])], { k: { include: ['root'], exclude: ['gone'] } });
    expect(keys(index, 'a')).toEqual(['k']);
    expect(missingSlugs).toEqual(['gone']);
  });

  it('lists a slug missing from several keys only once', () => {
    const { missingSlugs } = buildTagIndex([], { a: { include: ['gone'] }, b: { include: ['gone', 'also-gone'] } });
    expect(missingSlugs.sort()).toEqual(['also-gone', 'gone']);
  });

  it('prefers a tag whose slug matches over another tag that has it as an alias', () => {
    const tags = [tag('other', [], ['via-alias'], ['draw']), tag('draw', [], ['via-slug'])];
    const { index } = buildTagIndex(tags, { k: { include: ['draw'] } });
    expect(keys(index, 'via-slug')).toEqual(['k']);
    expect(index.has('via-alias')).toBe(false);
  });

  it('builds an empty index from an empty tag list and reports every slug missing', () => {
    const { index, missingSlugs } = buildTagIndex([], { k: { include: ['a'], exclude: ['b'] } });
    expect(index.size).toBe(0);
    expect(missingSlugs.sort()).toEqual(['a', 'b']);
  });

  it('keeps an oracle id tagged by two descendants of one root in that key once', () => {
    const tags = [tag('root', ['left', 'right'], []), tag('left', [], ['a']), tag('right', [], ['a'])];
    const { index } = buildTagIndex(tags, { k: { include: ['root'] } });
    expect(keys(index, 'a')).toEqual(['k']);
  });
});

describe('includeExact edge cases', () => {
  const tags = [tag('impulse', ['impulse-creature'], ['impulse-own']), tag('impulse-creature', [], ['company'])];
  const members = (roots: Parameters<typeof buildTagIndex>[1], from = tags) => [...buildTagIndex(from, roots).index.keys()].sort();

  it('drops an includeExact tag that is also excluded', () => {
    expect(members({ k: { include: [], includeExact: ['impulse'], exclude: ['impulse'] } })).toEqual([]);
  });

  it('drops an includeExact tag that is a descendant of an excluded root', () => {
    expect(members({ k: { include: [], includeExact: ['impulse'], exclude: ['parent'] } }, [...tags, tag('parent', ['impulse'])])).toEqual([]);
  });

  it('resolves an includeExact slug through an alias, still without descendants', () => {
    const aliased = [tag('impulse', ['impulse-creature'], ['impulse-own'], ['old-impulse']), tags[1]];
    const { index, missingSlugs } = buildTagIndex(aliased, { k: { include: [], includeExact: ['old-impulse'] } });
    expect([...index.keys()]).toEqual(['impulse-own']);
    expect(missingSlugs).toEqual([]);
  });

  it('keeps an includeExact tag out of other keys', () => {
    const { index } = buildTagIndex(tags, { a: { include: [], includeExact: ['impulse'] }, b: { include: ['impulse-creature'] } });
    expect(keys(index, 'impulse-own')).toEqual(['a']);
    expect(keys(index, 'company')).toEqual(['b']);
  });
});

describe('loadTagFile', () => {
  it('defaults missing aliases, child_ids and taggings to empty lists', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tags-'));
    const path = join(dir, 'tags.jsonl.gz');
    const lines = [
      { id: '1', slug: 'bare' },
      { id: '2', slug: 'full', aliases: ['f'], child_ids: ['1'], taggings: [{ oracle_id: 'o1', weight: 'median' }] },
    ];
    writeFileSync(path, gzipSync(lines.map((l) => JSON.stringify(l)).join('\n') + '\n'));
    expect(await loadTagFile(path)).toEqual([
      { id: '1', slug: 'bare', aliases: [], childIds: [], oracleIds: [] },
      { id: '2', slug: 'full', aliases: ['f'], childIds: ['1'], oracleIds: ['o1'] },
    ]);
  });
});
