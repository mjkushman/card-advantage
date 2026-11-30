import { readJsonl } from './cardIndex.js';

export interface Tag { id: string; slug: string; aliases: string[]; childIds: string[]; oracleIds: string[] }
export type TagIndex = Map<string, Set<string>>;
export type CategoryRoots = Record<string, { include: string[]; includeExact?: string[]; exclude?: string[] }>;
const FIELDS = ['include', 'includeExact', 'exclude'];

export function checkCategoryRoots(config: object): CategoryRoots {
  for (const [key, roots] of Object.entries(config)) {
    const fields = Object.entries(Object(roots));
    const bad = fields.find(([field, slugs]) => !FIELDS.includes(field) || !Array.isArray(slugs) || slugs.some((s) => typeof s !== 'string'));
    if (bad) throw new Error(`tag-categories.json: "${key}.${bad[0]}" must be one of ${FIELDS.join(', ')} with an array of slug strings`);
    if (!Array.isArray(roots?.include)) throw new Error(`tag-categories.json: "${key}" needs an include array`);
  }
  return config as CategoryRoots;
}

export async function loadTagFile(path: string): Promise<Tag[]> {
  const tags: Tag[] = [];
  for await (const raw of readJsonl(path)) {
    tags.push({
      id: raw.id,
      slug: raw.slug,
      aliases: raw.aliases ?? [],
      childIds: raw.child_ids ?? [],
      oracleIds: (raw.taggings ?? []).map((t: { oracle_id: string }) => t.oracle_id),
    });
  }
  return tags;
}

export function buildTagIndex(tags: Tag[], roots: CategoryRoots): { index: TagIndex; missingSlugs: string[] } {
  const byId = new Map(tags.map((t) => [t.id, t]));
  const bySlug = new Map(tags.flatMap((t) => t.aliases.map((a) => [a, t] as const)));
  for (const t of tags) bySlug.set(t.slug, t);
  const missing = new Set<string>();

  const resolve = (slugs: string[]) => slugs.flatMap((slug) => {
    const tag = bySlug.get(slug);
    if (!tag) missing.add(slug);
    return tag ? [tag] : [];
  });

  const descendants = (slugs: string[]) => {
    const seen = new Set<Tag>();
    const stack = resolve(slugs);
    while (stack.length) {
      const tag = stack.pop()!;
      if (seen.has(tag)) continue;
      seen.add(tag);
      for (const id of tag.childIds) if (byId.has(id)) stack.push(byId.get(id)!);
    }
    return seen;
  };

  const index: TagIndex = new Map();
  for (const [key, { include, includeExact = [], exclude = [] }] of Object.entries(roots)) {
    const excluded = descendants(exclude);
    for (const tag of new Set([...descendants(include), ...resolve(includeExact)])) {
      if (excluded.has(tag)) continue;
      for (const oracleId of tag.oracleIds) {
        if (!index.has(oracleId)) index.set(oracleId, new Set());
        index.get(oracleId)!.add(key);
      }
    }
  }
  return { index, missingSlugs: [...missing] };
}
