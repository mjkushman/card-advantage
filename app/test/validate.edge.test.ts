import { describe, expect, it } from 'vitest';
import { analyzeDecks } from '../src/analyzeDecks.js';
import { addToIndex, toCard } from '../src/cards/cardIndex.js';
import { validateDeck } from '../src/decks/validate.js';
import { deckText, fixtureIndex } from './helpers.js';

const index = await fixtureIndex();
const extraCards = [
  {
    name: 'Bonecrusher Giant // Stomp',
    oracle_id: 'test-bonecrusher',
    layout: 'adventure',
    cmc: 3,
    type_line: 'Creature — Giant // Instant — Adventure',
    color_identity: ['R'],
    legalities: { commander: 'legal' },
    card_faces: [
      { name: 'Bonecrusher Giant', type_line: 'Creature — Giant', mana_cost: '{2}{R}', oracle_text: 'Whenever Bonecrusher Giant becomes the target of a spell, Bonecrusher Giant deals 2 damage to that spell\'s controller.' },
      { name: 'Stomp', type_line: 'Instant — Adventure', mana_cost: '{1}{R}', oracle_text: 'Damage can\'t be prevented this turn. Stomp deals 2 damage to any target.' },
    ],
  },
  {
    name: 'Wilson, Refined Grizzly',
    oracle_id: 'test-wilson',
    layout: 'normal',
    cmc: 2,
    type_line: 'Legendary Creature — Bear Warrior',
    oracle_text: 'Choose a Background (You can have a Background as a second commander.)\nTrample, ward {2}',
    color_identity: ['G'],
    legalities: { commander: 'legal' },
  },
  {
    name: 'Raised by Giants',
    oracle_id: 'test-raised',
    layout: 'normal',
    cmc: 6,
    type_line: 'Legendary Enchantment — Background',
    oracle_text: 'Commander creatures you own have base power and toughness 10/10 and are Giants in addition to their other types.',
    color_identity: ['G'],
    legalities: { commander: 'legal' },
  },
];
for (const raw of extraCards) addToIndex(index, toCard(raw)!);

const ATRAXA = "Atraxa, Praetors' Voice";
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);
const validate = (text: string) => validateDeck(text, index);
const analyzeOne = (text: string) => analyzeDecks({ decks: [{ source: { type: 'text', text } }] }, { cards: index, tags: new Map() }, console)[0];

describe('deck size boundaries', () => {
  it('accepts exactly 100 cards', () => {
    expect(validate(`Commander\n1 ${ATRAXA}\nDeck\n99 Forest`).errors).toEqual([]);
  });

  it.each([
    ['98 Forest', 99],
    ['99 Forest\n1 Sol Ring', 101],
  ])('rejects %s plus a commander as %i cards', (main, count) => {
    const { errors } = validate(`Commander\n1 ${ATRAXA}\nDeck\n${main}`);
    expect(errors).toEqual([expect.objectContaining({ code: 'WRONG_DECK_SIZE', message: expect.stringContaining(`has ${count}`) })]);
  });

  it('excludes sideboard and companion cards from the 100', () => {
    const result = validate(`Commander\n1 ${ATRAXA}\n\nCompanion\n1 Lurrus of the Dream-Den\n\nDeck\n99 Forest\n\nSideboard\n1 Sol Ring`);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'IGNORED_SECTIONS', message: expect.stringContaining('2 cards') })]);
  });

  it('accepts basic lands split across lines in large quantities without a singleton warning', () => {
    const result = validate(`Commander\n1 ${ATRAXA}\nDeck\n50 Forest\n40 Island\n9 forest`);
    expect(result.errors).toEqual([]);
    expect(result.main).toEqual([
      { card: expect.objectContaining({ name: 'Forest' }), quantity: 59 },
      { card: expect.objectContaining({ name: 'Island' }), quantity: 40 },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('flags a non-basic listed on two lines as not singleton', () => {
    const { warnings } = validate(`Commander\n1 ${ATRAXA}\nDeck\n1 Sol Ring\n1 Sol Ring (C21) 263\n97 Forest`);
    expect(warnings).toEqual([expect.objectContaining({ code: 'NOT_SINGLETON', cards: ['Sol Ring'] })]);
  });

  // BUG: duplicate merging is by written name, so a front-face name and the full DFC name are never summed.
  it('BUG: flags the same card listed by face name and by full name as not singleton', () => {
    const { warnings } = validate(`Commander\n1 ${ATRAXA}\nDeck\n1 Delver of Secrets\n1 Delver of Secrets // Insectile Aberration\n97 Forest`);
    expect(codes(warnings)).toContain('NOT_SINGLETON');
  });
});

describe('text limits', () => {
  it('accepts exactly 20,000 characters', () => {
    const text = deckText([ATRAXA], []);
    expect(codes(validate(text + ' '.repeat(20_000 - text.length)).errors)).not.toContain('TEXT_TOO_LONG');
  });

  it('rejects 20,001 characters with the count in the message', () => {
    const text = deckText([ATRAXA], []);
    const { errors } = validate(text + ' '.repeat(20_001 - text.length));
    expect(errors).toEqual([expect.objectContaining({ code: 'TEXT_TOO_LONG', message: expect.stringContaining('20001') })]);
  });

  it('accepts exactly 400 non-empty lines and does not count blank lines', () => {
    const text = `Commander\n1 ${ATRAXA}\nDeck\n${'# note\n\n'.repeat(396)}99 Forest`;
    expect(codes(validate(text).errors)).toEqual([]);
  });

  it('rejects 401 non-empty lines', () => {
    const text = `Commander\n1 ${ATRAXA}\nDeck\n${'# note\n'.repeat(397)}99 Forest`;
    expect(codes(validate(text).errors)).toEqual(['TOO_MANY_LINES']);
  });

  it('treats whitespace-only text as an empty deck', () => {
    expect(codes(validate(' \r\n\t\n  ').errors)).toEqual(['EMPTY_DECK']);
  });

  it('treats a deck with only headers and ignored cards as empty', () => {
    expect(codes(validate('Commander\nDeck\nSideboard\n1 Sol Ring').errors)).toEqual(['EMPTY_DECK']);
  });
});

describe('commanders', () => {
  it('reports NO_COMMANDER for a 100-card list whose last block has three cards', () => {
    const text = `97 Forest\n\n1 ${ATRAXA}\n1 Tymna the Weaver\n1 Sol Ring`;
    expect(codes(validate(text).errors)).toEqual(['NO_COMMANDER']);
  });

  it('counts a commander quantity of 3 as too many commanders', () => {
    expect(codes(validate(`Commander\n3 ${ATRAXA}\nDeck\n97 Forest`).errors)).toEqual(['TOO_MANY_COMMANDERS']);
  });

  it('does not flag every card outside identity when the commander name is unknown', () => {
    const result = analyzeOne('Commander\n1 Atraxa Praetor Voice\nDeck\n1 Lightning Bolt\n98 Forest');
    expect(result.status).toBe('ok');
    expect(result.name).toBe('Deck 1');
    expect(codes(result.warnings)).toEqual(['UNKNOWN_CARDS']);
  });

  it('uses the union identity for a creature plus Background pair', () => {
    const result = validate('Commander\n1 Wilson, Refined Grizzly\n1 Raised by Giants\nDeck\n98 Forest');
    expect(result.errors).toEqual([]);
    expect(result.colorIdentity).toEqual(['G']);
  });

  it('does not flag a Background as an invalid commander', () => {
    const { warnings } = validate('Commander\n1 Wilson, Refined Grizzly\n1 Raised by Giants\nDeck\n98 Forest');
    expect(codes(warnings)).not.toContain('INVALID_COMMANDER');
  });

  it('reports cardCount including an unknown card, matching the size rule', () => {
    const result = analyzeOne(`Commander\n1 ${ATRAXA}\nDeck\n1 Not A Real Card\n98 Forest`);
    expect(result.status).toBe('ok');
    expect(result.deck?.cardCount).toBe(100);
    expect(result.analysis?.landCount).toBe(98);
  });

  it('accepts a partner pair inferred from a Moxfield-style last block, with the union identity', () => {
    const result = analyzeOne("1 Lightning Bolt\n1 Counterspell\n96 Plains\n\n1 Kraum, Ludevic's Opus\n1 Tymna the Weaver");
    expect(result.status).toBe('ok');
    expect(result.name).toBe("Kraum, Ludevic's Opus & Tymna the Weaver");
    expect(result.deck?.colorIdentity).toEqual(['W', 'U', 'B', 'R']);
    expect(result.warnings).toEqual([]);
  });
});

describe('multi-face cards', () => {
  it.each([
    ['Bonecrusher Giant', 'Bonecrusher Giant // Stomp'],
    ['Stomp', 'Bonecrusher Giant // Stomp'],
    ['Fire/Ice', 'Fire // Ice'],
    ['Ice', 'Fire // Ice'],
    ['Valakut Awakening // Valakut Stoneforge', 'Valakut Awakening // Valakut Stoneforge'],
    ['Lim-Dul’s Vault', "Lim-Dûl's Vault"],
    ['AEther Vial', 'Aether Vial'],
  ])('resolves %s to %s', (written, canonical) => {
    const result = analyzeOne(`Commander\n1 Kraum, Ludevic's Opus\n1 Tymna the Weaver\nDeck\n1 ${written}\n97 Island`);
    expect(result.status).toBe('ok');
    expect(result.deck?.main.map((e) => e.name)).toContain(canonical);
    expect(codes(result.warnings)).not.toContain('UNKNOWN_CARDS');
  });

  it('counts an adventure creature by its combined cmc and as a nonland', () => {
    const result = analyzeOne(`Commander\n1 Kraum, Ludevic's Opus\n1 Tymna the Weaver\nDeck\n1 Bonecrusher Giant\n97 Mountain`);
    expect(result.analysis).toMatchObject({ landCount: 97, nonlandCount: 3 });
    expect(result.deck?.main[0]).toMatchObject({ cmc: 3, typeLine: 'Creature — Giant' });
  });
});

describe('unknown cards', () => {
  it('returns ok with stats over the 99 resolved cards when one of 100 is unknown', () => {
    const result = analyzeOne(`Commander\n1 ${ATRAXA}\nDeck\n1 Sol Rnig\n98 Forest`);
    expect(result.status).toBe('ok');
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'UNKNOWN_CARDS', cards: ['Sol Rnig'] })]);
    expect(result.analysis!.landCount + result.analysis!.nonlandCount).toBe(99);
  });

  it('lists unknown names as written, with annotations stripped', () => {
    const { warnings } = validate(`Commander\n1 ${ATRAXA}\nDeck\n1 Not A Card (XYZ) 12 *F* [Ramp]\n98 Forest`);
    expect(warnings).toEqual([expect.objectContaining({ code: 'UNKNOWN_CARDS', cards: ['Not A Card'] })]);
  });
});
