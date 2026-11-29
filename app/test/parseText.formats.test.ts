import { describe, expect, it } from 'vitest';
import { parseText } from '../src/decks/parseText.js';

const names = (lines: { name: string }[]) => lines.map((l) => l.name);

describe('parseText with real export formats', () => {
  it('infers the commander from a Moxfield export with set codes and foil markers', () => {
    const parsed = parseText('1 Sol Ring (C21) 263 *F*\n1 Rhystic Study (PCY) 45\n30 Forest (UST) 216\n\n1 Atraxa, Praetors\' Voice (C16) 28 *F*\n');
    expect(parsed.commanders).toEqual([{ name: "Atraxa, Praetors' Voice", quantity: 1 }]);
    expect(names(parsed.main)).toEqual(['Sol Ring', 'Rhystic Study', 'Forest']);
  });

  it('infers partner commanders from an MTGO export whose sideboard holds two cards', () => {
    const parsed = parseText('1 Sol Ring\n1 Counterspell\n\n1 Kraum, Ludevic\'s Opus\n1 Tymna the Weaver');
    expect(names(parsed.commanders)).toEqual(["Kraum, Ludevic's Opus", 'Tymna the Weaver']);
  });

  it('reads an Arena export with Commander, Deck, Sideboard, and Companion sections', () => {
    const parsed = parseText(
      'Commander\n1 Atraxa, Praetors\' Voice (C16) 28\n\nCompanion\n1 Lurrus of the Dream-Den (IKO) 226\n\nDeck\n1 Sol Ring (C21) 263\n37 Forest (ELD) 266\n\nSideboard\n2 Counterspell (MH2) 267',
    );
    expect(names(parsed.commanders)).toEqual(["Atraxa, Praetors' Voice"]);
    expect(parsed.main).toEqual([
      { name: 'Sol Ring', quantity: 1 },
      { name: 'Forest', quantity: 37 },
    ]);
    expect(parsed.ignoredCount).toBe(3);
  });

  it('reads an Archidekt export with categories, labels, and a Commander category', () => {
    const parsed = parseText(
      '1x Atraxa, Praetors\' Voice (c16) 28 [Commander{top}]\n1x Sol Ring (c21) 263 [Ramp,Artifact] ^Have,#37d67a^\n1x Fire // Ice (mh2) 290 *F* [Removal]\n10x Forest (eld) 266 [Land]',
    );
    expect(names(parsed.commanders)).toEqual(["Atraxa, Praetors' Voice"]);
    expect(parsed.main).toEqual([
      { name: 'Sol Ring', quantity: 1 },
      { name: 'Fire // Ice', quantity: 1 },
      { name: 'Forest', quantity: 10 },
    ]);
  });

  it('keeps a Commander category card out of the commanders when it sits in an ignored section', () => {
    const parsed = parseText('Commander\n1 Tymna the Weaver\nMaybeboard\n1x Atraxa, Praetors\' Voice [Commander{top}]');
    expect(names(parsed.commanders)).toEqual(['Tymna the Weaver']);
    expect(parsed.ignoredCount).toBe(1);
  });

  it('skips the Arena About header and its Name line', () => {
    const parsed = parseText('About\nName My Deck\n\nCommander\n1 Atraxa, Praetors\' Voice (C16) 28\n\nDeck\n1 Sol Ring (C21) 263');
    expect(names(parsed.commanders)).toEqual(["Atraxa, Praetors' Voice"]);
    expect(names(parsed.main)).toEqual(['Sol Ring']);
    expect(parsed.ignoredCount).toBe(0);
  });

  it.each(['[Maybeboard{noDeck}{noPrice}]', '[Sideboard]', '[Ramp{noDeck}]', '[Commander{top},Maybeboard]', '[Removal,Considering{NODECK}]'])(
    'excludes an Archidekt card with %s',
    (bracket) => {
      const parsed = parseText(`1x Atraxa, Praetors' Voice [Commander{top}]\n1x Sol Ring ${bracket}\n2x Island [Land]`);
      expect(names(parsed.commanders)).toEqual(["Atraxa, Praetors' Voice"]);
      expect(names(parsed.main)).toEqual(['Island']);
      expect(parsed.ignoredCount).toBe(1);
    },
  );

  it.each(['[Commander]', '[commander{top}]', '[Ramp, Commander{top}{noPrice}]'])('marks a commander for the %s category', (bracket) => {
    expect(names(parseText(`1x Tymna the Weaver ${bracket}\n1x Sol Ring`).commanders)).toEqual(['Tymna the Weaver']);
  });

  it.each(['[Commander Synergy]', '[Ramp,Commanders]', '[Anti-Commander]'])('does not mark a commander for the %s category', (bracket) => {
    const parsed = parseText(`1x Sol Ring ${bracket}\n1x Island`);
    expect(parsed.commanders).toEqual([]);
    expect(names(parsed.main)).toEqual(['Sol Ring', 'Island']);
  });

  it.each(['Sideboard', 'SIDEBOARD:', '// Sideboard', 'Maybeboard (3)', 'considering', 'Tokens', 'Companion:'])('ignores cards under the %s header', (header) => {
    const parsed = parseText(`1 Sol Ring\n${header}\n1 Island\n2 Forest`);
    expect(names(parsed.main)).toEqual(['Sol Ring']);
    expect(parsed.ignoredCount).toBe(3);
  });

  it.each(['MAINBOARD', 'Main Deck:', 'Creature (12)', 'Artifacts', 'Enchantment:', 'Planeswalkers (2)', 'Land (36)', 'Sorceries'])('treats %s as a main header', (header) => {
    const parsed = parseText(`Sideboard\n1 Island\n${header}\n1 Sol Ring`);
    expect(names(parsed.main)).toEqual(['Sol Ring']);
  });

  it('does not infer a commander when the last block is a sideboard', () => {
    const parsed = parseText('1 Sol Ring\n\nSideboard\n1 Atraxa, Praetors\' Voice');
    expect(parsed.commanders).toEqual([]);
    expect(parsed.ignoredCount).toBe(1);
  });

  it('ignores trailing blank lines, whitespace-only lines, and comments when finding the last block', () => {
    const parsed = parseText('1 Sol Ring\n1 Island\n \t \n# commander below\n1 Atraxa, Praetors\' Voice\n\n\n  \n');
    expect(names(parsed.commanders)).toEqual(["Atraxa, Praetors' Voice"]);
    expect(names(parsed.main)).toEqual(['Sol Ring', 'Island']);
  });

  it('does not infer commanders when a header already set one', () => {
    const parsed = parseText('Commander\n1 Tymna the Weaver\n\nDeck\n1 Sol Ring\n\n1 Counterspell');
    expect(names(parsed.commanders)).toEqual(['Tymna the Weaver']);
    expect(names(parsed.main)).toEqual(['Sol Ring', 'Counterspell']);
  });
});

describe('parseText quantities', () => {
  it.each([
    ['99 Forest', 99],
    ['01 Sol Ring', 1],
    ['1X Sol Ring', 1],
    ['4 x Forest', 4],
    ['2\tForest', 2],
  ])('reads %s as quantity %i', (line, quantity) => {
    expect(parseText(line).main[0].quantity).toBe(quantity);
  });

  it.each(['0x Sol Ring', '100 Forest', '999 Forest'])('flags %s as a bad quantity', (line) => {
    const parsed = parseText(`1 Sol Ring\n${line}`);
    expect(parsed.badQuantityLines).toEqual([2]);
    expect(names(parsed.main)).toEqual(['Sol Ring']);
  });

  it('keeps a card name that starts with digits when a quantity is given', () => {
    expect(parseText('1 1996 World Champion').main).toEqual([{ name: '1996 World Champion', quantity: 1 }]);
  });

  it('does not take a name starting with X for the x of a quantity', () => {
    expect(parseText('1 Xenagos, God of Revels').main).toEqual([{ name: 'Xenagos, God of Revels', quantity: 1 }]);
  });

  it('counts line numbers across CRLF and blank lines for bad quantities', () => {
    expect(parseText('Commander\r\n1 Atraxa\r\n\r\nDeck\r\n0 Sol Ring').badQuantityLines).toEqual([5]);
  });
});

describe('parseText whitespace and unicode', () => {
  it('handles a byte order mark before the first line', () => {
    expect(parseText('﻿Commander\n1 Atraxa, Praetors\' Voice').commanders).toEqual([{ name: "Atraxa, Praetors' Voice", quantity: 1 }]);
  });

  it('handles non-breaking spaces around the quantity', () => {
    expect(parseText('1 Sol Ring ').main).toEqual([{ name: 'Sol Ring', quantity: 1 }]);
  });

  it('merges duplicates written with different annotations, case, and accents', () => {
    const parsed = parseText("1 Sol Ring (C21) 263\n1 sol ring *F*\n1 Lim-Dûl's Vault\n1 Lim-Dul’s Vault\n1 Fire/Ice\n1 Fire // Ice (MH2) 290");
    expect(parsed.main).toEqual([
      { name: 'Sol Ring', quantity: 2 },
      { name: "Lim-Dûl's Vault", quantity: 2 },
      { name: 'Fire/Ice', quantity: 2 },
    ]);
  });

  it('does not merge the same card across the commander and main sections', () => {
    const parsed = parseText('Commander\n1 Tymna the Weaver\nDeck\n1 Tymna the Weaver');
    expect(parsed.commanders).toEqual([{ name: 'Tymna the Weaver', quantity: 1 }]);
    expect(parsed.main).toEqual([{ name: 'Tymna the Weaver', quantity: 1 }]);
  });

  // BUG: `.` in CARD_LINE does not match \r or U+2028, so the match is null and parseText throws.
  it.each([
    ['a bare CR (classic Mac line endings)', '1 Sol Ring\r1 Island'],
    ['a Unicode line separator', '1 Sol Ring 1 Island'],
  ])('BUG: does not throw on %s inside the text', (_label, text) => {
    expect(() => parseText(text)).not.toThrow();
  });
});
