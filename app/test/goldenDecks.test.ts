import { expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { deckText, fixtureIndex, fixtureTags } from './helpers.js';

const store = { index: await fixtureIndex(), updatedAt: new Date('2026-01-01T00:00:00Z'), tags: await fixtureTags() };

const precon = deckText(["Atraxa, Praetors' Voice"], [
  'Sol Ring', 'Arcane Signet', 'Cultivate', "Kodama's Reach", 'Rampant Growth', 'Llanowar Elves', 'Birds of Paradise', 'Sakura-Tribe Elder',
  'Diabolic Intent', 'Swords to Plowshares', 'Path to Exile', 'Beast Within', 'Counterspell', 'Wrath of God', 'Settle the Wreckage',
  'Harmonize', 'Fact or Fiction', 'Time Warp', 'Craw Wurm', 'Krosan Colossus', 'Ancient Brontodon', 'Craterhoof Behemoth', 'Relentless Rats',
]);
const bracket3 = deckText(["Atraxa, Praetors' Voice"], [
  'Sol Ring', 'Arcane Signet', 'Cultivate', 'Rampant Growth', 'Llanowar Elves', 'Birds of Paradise', 'Sakura-Tribe Elder', 'Dark Ritual',
  'Rhystic Study', 'Smothering Tithe', 'Diabolic Intent', "Lim-Dûl's Vault", 'Infernal Tutor', 'Swords to Plowshares', 'Path to Exile',
  'Beast Within', 'Counterspell', 'Toxic Deluge', 'Mana Drain', 'Brainstorm', 'Mystic Remora', 'Harmonize', 'Impulse', 'Craw Wurm',
]);
const cedh = deckText(["Kraum, Ludevic's Opus", 'Tymna the Weaver'], [
  'Sol Ring', 'Mana Crypt', 'Mana Vault', 'Grim Monolith', 'Chrome Mox', 'Mox Diamond', 'Mox Opal', 'Mox Amber', 'Jeweled Lotus',
  'Lotus Petal', "Lion's Eye Diamond", 'Dark Ritual', 'Cabal Ritual', 'Rite of Flame', 'Simian Spirit Guide', 'Elvish Spirit Guide',
  'Ancient Tomb', 'Gemstone Caverns', 'Demonic Tutor', 'Vampiric Tutor', 'Mystical Tutor', 'Imperial Seal', 'Gamble', 'Enlightened Tutor',
  'Diabolic Intent', 'Infernal Tutor', 'Force of Will', 'Fierce Guardianship', 'Pact of Negation', 'Mana Drain', 'Counterspell',
  'Swords to Plowshares', 'Cyclonic Rift', 'Necropotence', 'Ad Nauseam', 'Rhystic Study', 'Mystic Remora', 'Brainstorm', 'Thassa\'s Oracle',
]);

it('orders precon < bracket-3 < cEDH on POWER and SPEED with brackets 2, 3, 4', async () => {
  const res = await buildApp(store).inject({ method: 'POST', url: '/api/analyze', payload: { decks: [precon, bracket3, cedh].map((text) => ({ source: { type: 'text', text } })) } });
  const body = res.json();
  expect(body).toMatchObject({ scoringVersion: 1, tagDataUpdatedAt: '2026-01-02T00:00:00.000Z' });
  const decks = body.decks.map((d: any) => ({ ...d.analysis, deck: d.deck }));
  const power = decks.map((d: any) => d.scores.power.score);
  const speed = decks.map((d: any) => d.scores.speed.score);
  expect(power[0]).toBeLessThan(power[1]);
  expect(power[1]).toBeLessThan(power[2]);
  expect(speed[0]).toBeLessThan(speed[1]);
  expect(speed[1]).toBeLessThan(speed[2]);
  expect(power[2] - power[0]).toBeGreaterThanOrEqual(4);
  expect(speed[2] - speed[0]).toBeGreaterThanOrEqual(4);
  expect(decks.map((d: any) => d.bracket.value)).toEqual([2, 3, 4]);
  for (const d of decks) {
    const names = new Set([...d.deck.commanders, ...d.deck.main].map((e: { name: string }) => e.name));
    for (const t of [...d.scores.power.terms, ...d.scores.speed.terms]) for (const c of t.cards) expect(names).toContain(c);
  }
});
