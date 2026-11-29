import { describe, expect, it } from 'vitest';
import { categories, checkOverrides } from '../src/analysis/categories.js';
import massLandDenial from '../src/analysis/data/mass-land-denial.json' with { type: 'json' };
import tagCategories from '../src/analysis/data/tag-categories.json' with { type: 'json' };
import { buildApp } from '../src/app.js';
import { toCard } from '../src/cards/cardIndex.js';
import type { CardStore } from '../src/cards/scryfallBulk.js';
import { buildTagIndex, checkCategoryRoots, loadTagFile, type Tag } from '../src/cards/tagIndex.js';
import { deckText, fixtureIndex, fixtureTags, TAG_FIXTURE } from './helpers.js';

const tag = (slug: string, childIds: string[] = [], oracleIds: string[] = [], aliases: string[] = []): Tag => ({ id: slug, slug, aliases, childIds, oracleIds });
const members = (tags: Tag[], roots: Parameters<typeof buildTagIndex>[1]) => [...buildTagIndex(tags, roots).index.keys()].sort();
const card = (raw: object) => toCard({ name: 'Test Card', oracle_id: 'test-oracle', layout: 'normal', type_line: 'Artifact', ...raw })!;
const rampTagged = new Map([['test-oracle', new Set(['rampTags'])]]);
const faces = (...typeLines: (string | undefined)[]) => typeLines.map((type_line, i) => ({ name: `Face ${i}`, type_line }));

describe('includeExact', () => {
  const tags = [tag('impulse', ['impulse-creature'], ['impulse-own']), tag('impulse-creature', [], ['company'])];

  it('drops an includeExact tag that is also excluded', () => {
    expect(members(tags, { k: { include: [], includeExact: ['impulse'], exclude: ['impulse'] } })).toEqual([]);
  });

  it('drops an includeExact tag that is a descendant of an excluded root', () => {
    const withParent = [...tags, tag('parent', ['impulse'], [])];
    expect(members(withParent, { k: { include: [], includeExact: ['impulse'], exclude: ['parent'] } })).toEqual([]);
  });

  it('resolves an includeExact slug through an alias, still without descendants', () => {
    const aliased = [tag('impulse', ['impulse-creature'], ['impulse-own'], ['old-impulse']), tags[1]];
    const { index, missingSlugs } = buildTagIndex(aliased, { k: { include: [], includeExact: ['old-impulse'] } });
    expect([...index.keys()]).toEqual(['impulse-own']);
    expect(missingSlugs).toEqual([]);
  });

  it('still includes descendants when the same tag is also in include', () => {
    expect(members(tags, { k: { include: ['impulse'], includeExact: ['impulse'] } })).toEqual(['company', 'impulse-own']);
  });

  it('keeps an includeExact tag out of other keys', () => {
    const { index } = buildTagIndex(tags, { a: { include: [], includeExact: ['impulse'] }, b: { include: ['impulse-creature'] } });
    expect([...index.get('impulse-own')!]).toEqual(['a']);
    expect([...index.get('company')!]).toEqual(['b']);
  });

  it('reports a missing includeExact slug once across keys', () => {
    const { missingSlugs } = buildTagIndex(tags, { a: { include: ['nope'], includeExact: ['nope'] }, b: { include: [], includeExact: ['nope'] } });
    expect(missingSlugs).toEqual(['nope']);
  });

  it('adds exactly the fixture cards tagged impulse itself to cardDraw', async () => {
    const raw = await loadTagFile(TAG_FIXTURE);
    const impulse = raw.find((t) => t.slug === 'impulse')!;
    const { includeExact: _, ...withoutExact } = tagCategories.cardDraw;
    const before = new Set(members(raw, { cardDraw: withoutExact }));
    const after = members(raw, { cardDraw: tagCategories.cardDraw });
    expect(after).toEqual([...new Set([...before, ...impulse.oracleIds])].sort());
  });
});

describe('checkCategoryRoots edge cases', () => {
  it.each([
    [{ k: null }, /"k" needs an include array/],
    [{ k: { include: null } }, /k\.include/],
    [{ k: { include: ['a'], exclude: ['b', 7] } }, /k\.exclude/],
    [{ k: { include: ['a'], includeExact: [null] } }, /k\.includeExact/],
  ])('rejects %j with a message naming the field', (config, error) => {
    expect(() => checkCategoryRoots(config)).toThrow(error);
  });

  it('accepts empty lists for every field', () => {
    const config = { k: { include: [], includeExact: [], exclude: [] } };
    expect(checkCategoryRoots(config)).toBe(config);
  });
});

describe('checkOverrides edge cases', () => {
  it.each([[{ ramp: null }], [{ ramp: {} }], [{ ramp: { exclude: null } }]])('rejects %j', (config) => {
    expect(() => checkOverrides(config)).toThrow(/"ramp.exclude" must be an array/);
  });

  it('accepts an empty config', () => {
    expect(checkOverrides({})).toEqual({});
  });
});

describe('land faces and ramp', () => {
  it('never puts a single-faced land creature in ramp, even with produced mana and the ramp tag', () => {
    const arbor = card({ type_line: 'Land Creature — Forest Dryad', produced_mana: ['G'] });
    expect(arbor.hasLandFace).toBe(false);
    expect(categories([{ card: arbor, quantity: 1 }], rampTagged).ramp.count).toBe(0);
  });

  it('never puts a transform card with a land front in ramp', () => {
    const abbey = card({ layout: 'transform', card_faces: faces('Land', 'Legendary Creature — Avatar'), produced_mana: ['C'] });
    expect(abbey.hasLandFace).toBe(true);
    expect(categories([{ card: abbey, quantity: 1 }], rampTagged).ramp.count).toBe(0);
  });

  it('keeps an adventure card with a land front out of ramp', () => {
    const town = card({ layout: 'adventure', card_faces: faces('Land — Town', 'Instant — Adventure'), produced_mana: ['R'] });
    expect(town.hasLandFace).toBe(true);
    expect(categories([{ card: town, quantity: 1 }], new Map()).ramp.count).toBe(0);
  });

  it('treats a card whose faces lack type lines as having no land face', () => {
    expect(card({ card_faces: faces(undefined, undefined), produced_mana: ['C'] }).hasLandFace).toBe(false);
  });

  it('keeps a nonland adventure card with produced mana in ramp', () => {
    const adventure = card({ layout: 'adventure', card_faces: faces('Creature — Elf', 'Sorcery — Adventure'), produced_mana: ['G'] });
    expect(adventure.hasLandFace).toBe(false);
    expect(categories([{ card: adventure, quantity: 1 }], new Map()).ramp.count).toBe(1);
  });

  it('keeps a real transform ramp card with a land back in ramp through its tag', async () => {
    const index = await fixtureIndex();
    const { index: tags } = await fixtureTags();
    const rites = index.get('growing rites of itlimoc')!;
    expect(rites.hasLandFace).toBe(true);
    expect(categories([{ card: rites, quantity: 1 }], tags).ramp.cards).toEqual([rites.name]);
  });
});

describe('curated names through the analyze endpoint', async () => {
  const store: CardStore = { index: await fixtureIndex(), updatedAt: new Date('2026-01-01T00:00:00Z'), tags: await fixtureTags() };
  const analyze = async (main: string[]) => {
    const res = await buildApp(store).inject({ method: 'POST', url: '/api/analyze', payload: { decks: [{ source: { type: 'text', text: deckText(["Atraxa, Praetors' Voice"], main) } }] } });
    expect(res.statusCode).toBe(200);
    return res.json().decks[0].analysis.categories;
  };

  it.each(['Boom // Bust', 'Boom/Bust', 'boom // bust', 'Boom', 'Bust'])('counts split mass land denial written as %s', async (written) => {
    expect((await analyze([written])).massLandDenial).toEqual({ count: 1, cards: ['Boom // Bust'] });
  });

  it.each(['Upheaval', 'Back to Basics', 'Balance', 'Limited Resources'])('counts %s as mass land denial', async (name) => {
    expect((await analyze([name])).massLandDenial.cards).toEqual([name]);
  });

  it('applies the ramp override to Path to Exile written in any case', async () => {
    const result = await analyze(['PATH TO EXILE', 'settle the wreckage']);
    expect(result.ramp).toEqual({ count: 0, cards: [] });
    expect(result.interaction.cards).toEqual(['Path to Exile', 'Settle the Wreckage']);
  });

  it('lists exactly 53 mass land denial names', () => {
    expect(massLandDenial).toHaveLength(53);
  });
});
