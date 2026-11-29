import { normalizeName } from '../cards/normalizeName.js';

export interface DeckLine { name: string; quantity: number }
export interface ParsedDeck { commanders: DeckLine[]; main: DeckLine[]; ignoredCount: number; badQuantityLines: number[] }

export const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/;

type Section = 'commander' | 'main' | 'ignored' | 'about';

const HEADER =
  /^(?:\/\/\s*)?(commanders?|deck|main|mainboard|main deck|creatures?|instants?|sorcery|sorceries|artifacts?|enchantments?|planeswalkers?|lands?|battles?|spells|other|sideboard|maybeboard|maybe|considering|tokens|companion|about)\s*(?:\(\d+\))?\s*:?$/i;
const IGNORED = /^(sideboard|maybeboard|maybe|considering|tokens|companion)$/i;
const CARD_LINE = /^(?:(\d+)\s*x?\s+)?(.+)$/is;
const ANNOTATIONS = /(?:\s*(?:\([a-z0-9]+\)(?:\s+\S+)?|\*[a-z]+\*|\[[^\]]*\]|\^[^^]*\^))+$/i;
const COMMANDER_CATEGORY = /^commander(?:\{[^}]*\})*$/i;
const EXCLUDED_CATEGORY = /^(?:maybeboard|sideboard)(?:\{[^}]*\})*$/i;

export function parseText(text: string): ParsedDeck {
  const entries: (DeckLine & { section: Section; block: number })[] = [];
  const badQuantityLines: number[] = [];
  let section: Section = 'main';
  let block = 0;

  text.split(LINE_BREAK).forEach((rawLine, i) => {
    const line = rawLine.trim();
    if (!line) {
      if (entries.at(-1)?.block === block) block++;
      return;
    }
    const header = line.match(HEADER);
    if (header) {
      section = /^commanders?$/i.test(header[1]) ? 'commander' : /^about$/i.test(header[1]) ? 'about' : IGNORED.test(header[1]) ? 'ignored' : 'main';
      return;
    }
    if (line.startsWith('#') || line.startsWith('//')) return;
    if (section === 'about' && /^name\s/i.test(line)) return;

    const [, qty, rest] = line.match(CARD_LINE)!;
    const quantity = qty === undefined ? 1 : Number(qty);
    if (quantity < 1 || quantity > 99) {
      badQuantityLines.push(i + 1);
      return;
    }
    const name = rest.replace(ANNOTATIONS, '').trim();
    const bracket = rest.match(/\[([^\]]*)\]/)?.[1] ?? '';
    const categories = bracket.split(',').map((c) => c.trim());
    const cardSection =
      section === 'ignored' || section === 'about' || /\{nodeck\}/i.test(bracket) || categories.some((c) => EXCLUDED_CATEGORY.test(c))
        ? 'ignored'
        : /\*cmdr\*/i.test(rest) || categories.some((c) => COMMANDER_CATEGORY.test(c))
          ? 'commander'
          : section;
    if (name) entries.push({ name, quantity, section: cardSection, block });
  });

  // Moxfield/MTGO exports put the commander alone in a final block with no header.
  const lastBlock = entries.at(-1)?.block ?? 0;
  if (lastBlock > 0 && !entries.some((e) => e.section === 'commander')) {
    const last = entries.filter((e) => e.block === lastBlock);
    if (last.length <= 2 && last.every((e) => e.quantity === 1 && e.section === 'main')) {
      for (const e of last) e.section = 'commander';
    }
  }

  const merge = (wanted: Section) => {
    const merged = new Map<string, DeckLine>();
    for (const { name, quantity, section: s } of entries) {
      if (s !== wanted) continue;
      const key = normalizeName(name);
      const existing = merged.get(key);
      if (existing) existing.quantity += quantity;
      else merged.set(key, { name, quantity });
    }
    return [...merged.values()];
  };

  return {
    commanders: merge('commander'),
    main: merge('main'),
    ignoredCount: entries.filter((e) => e.section === 'ignored').reduce((sum, e) => sum + e.quantity, 0),
    badQuantityLines,
  };
}
