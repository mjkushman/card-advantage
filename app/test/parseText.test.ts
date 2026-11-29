import { describe, expect, it } from 'vitest';
import { parseText } from '../src/decks/parseText.js';

describe('parseText', () => {
  it.each(['1x Sol Ring', '1 x Sol Ring', 'Sol Ring', '1 Sol Ring (C21) 263 *F* [Ramp]', '1 Sol Ring [Ramp] ^Have,#37d67a^ (C21)', '1 Sol Ring *E*'])(
    'parses %s',
    (line) => expect(parseText(line).main).toEqual([{ name: 'Sol Ring', quantity: 1 }]),
  );

  it('parses quantities', () => {
    expect(parseText('30 Relentless Rats\n2x Island\n3 X Forest').main).toEqual([
      { name: 'Relentless Rats', quantity: 30 },
      { name: 'Island', quantity: 2 },
      { name: 'Forest', quantity: 3 },
    ]);
  });

  it('reports bad quantities with line numbers', () => {
    expect(parseText('1 Sol Ring\n0 Island\n100 Forest').badQuantityLines).toEqual([2, 3]);
  });

  it.each(['Commander', 'Commander (1)', 'COMMANDER:', '//Commander', '// Commanders (2):', 'commanders'])('treats %s as a commander header', (header) => {
    expect(parseText(`${header}\nAtraxa, Praetors' Voice\nDeck\n1 Sol Ring`)).toMatchObject({
      commanders: [{ name: "Atraxa, Praetors' Voice", quantity: 1 }],
      main: [{ name: 'Sol Ring', quantity: 1 }],
    });
  });

  it.each(['Deck', 'Main deck', 'Creatures (12)', 'Instants:', 'Sorcery', 'Lands', 'Battle', 'Spells', 'Other'])('treats %s as a main header', (header) => {
    expect(parseText(`Commander\nTymna the Weaver\n${header}\nSol Ring`).main).toEqual([{ name: 'Sol Ring', quantity: 1 }]);
  });

  it('counts cards in ignored sections', () => {
    const parsed = parseText('1 Sol Ring\nSideboard\n2 Island\nMaybeboard:\n1 Forest\nTokens\n1 Treasure\nDeck\n1 Counterspell');
    expect(parsed.ignoredCount).toBe(4);
    expect(parsed.main.map((c) => c.name)).toEqual(['Sol Ring', 'Counterspell']);
  });

  it('skips comments and handles CRLF, tabs, and trailing spaces', () => {
    expect(parseText('# comment\r\n// a note\r\n\t1 Sol Ring  \r\n1\tIsland\r\n').main).toEqual([
      { name: 'Sol Ring', quantity: 1 },
      { name: 'Island', quantity: 1 },
    ]);
  });

  it('merges duplicates within a section', () => {
    expect(parseText('2 Forest\nsol ring\n3 Forest\n1 Sol Ring').main).toEqual([
      { name: 'Forest', quantity: 5 },
      { name: 'sol ring', quantity: 2 },
    ]);
  });

  it('puts *CMDR* and Commander categories in the commander section', () => {
    expect(parseText('1 Atraxa, Praetors\' Voice *CMDR*\n1 Kraum, Ludevic\'s Opus [Commander{top}]\n1 Sol Ring').commanders.map((c) => c.name)).toEqual([
      "Atraxa, Praetors' Voice",
      "Kraum, Ludevic's Opus",
    ]);
  });

  it.each([
    [1, ['Atraxa']],
    [2, ['Kraum', 'Tymna']],
    [3, []],
  ])('infers commanders from a last block of %i cards', (_n, last) => {
    const lastBlock = last.length ? last : ['Kraum', 'Tymna', 'Atraxa'];
    const parsed = parseText(`1 Sol Ring\n1 Island\n\n${lastBlock.map((n) => `1 ${n}`).join('\n')}\n`);
    expect(parsed.commanders.map((c) => c.name)).toEqual(last);
  });

  it('does not infer commanders from a single block or a multi-copy line', () => {
    expect(parseText('1 Sol Ring\n1 Atraxa').commanders).toEqual([]);
    expect(parseText('1 Sol Ring\n\n2 Atraxa').commanders).toEqual([]);
  });
});
