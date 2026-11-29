# 003 — Card categories, POWER/SPEED scores, and estimated bracket

## Goal
For each valid deck, `POST /api/analyze` also returns tag-based card categories, POWER and SPEED scores (0–10, scoring version 1), a per-term breakdown that names the cards behind every term, and an estimated WotC bracket with reasons. This is everything slice 5's "why this score" view needs. It builds on spec 001 and implements the heuristics in 000 (with the corrections in "Deviations from 000" below).

## Out of scope
- Commander Spellbook combos (slice 4). This slice leaves a seam and builds no client.
- UI (slice 5). The response carries stable keys; human labels are the UI's job.
- Calibrating the weights, tag weights (`median`/`strong`/`very_strong` are all treated alike), and per-card overrides beyond the three curated lists in item 7 (fast mana, mass land denial, category overrides). Overrides only remove; there is no per-card "add to category" mechanism.
- Fixing name resolution (exact name vs. another card's face name). That's a separate PR; see "Dependencies".
- Refreshing data while the app runs. Data refreshes at startup only, as in 001.
- Bracket 1 and 5. They depend on intent, so the bracket is never inferred to be 1 or 5.

## Verified facts (checked 2026-11-28 with curl)
- `GET https://api.scryfall.com/bulk-data/oracle-tags` returns `{type:"oracle_tags", jsonl_download_uri:"https://data.scryfall.io/oracle-tags/oracle-tags-<ts>.jsonl.gz", compressed_size: 6137593, ...}`. That's the same metadata shape as `oracle-cards`.
- The file has 4,611 lines, one tag per line: `{object:"tag", id, slug, label, type:"oracle", description, parent_ids[], child_ids[], aliases[], taggings:[{oracle_id, weight}]}`. In total there are 241,549 taggings. The longest line is about 660 KB, which `readline` handles.
- The hierarchy is a DAG: 715 tags have more than one parent (for example `tutor-land-to-battlefield` sits under both `tutor-land` and `tutor-to-battlefield`). Descendant traversal therefore needs a visited set.
- Every slug used below exists today. `counter` is an alias of `counterspell`.

### Deviations from 000 (accepted 2026-11-28 and folded into 000)
1. **Tutor exclusion works on tags, not cards.** Almost every real tutor also carries a `tutor-to-*` tag: Demonic Tutor has `tutor-card` + `tutor-to-hand`, and Vampiric Tutor has `tutor-card` + `tutor-to-top`. Excluding *cards* tagged in descendants(`tutor-to`) would drop every tutor. The correct rule is that a card is a tutor if it has at least one tag in D(`tutor`) \ (D(`tutor-land`) ∪ D(`tutor-to`)). Checked against real data:
   - Counted: Demonic, Vampiric, Mystical, Worldly, Enlightened, Imperial Seal, Gamble, Diabolic Intent, Survival of the Fittest, Green Sun's Zenith.
   - Not counted: Cultivate, Rampant Growth, Fabled Passage, Evolving Wilds, Path to Exile, Sakura-Tribe Elder.
2. **Card draw adds `life-for-cards` and `impulsive-draw` to `draw`.** With `draw` alone, Necropotence and Ad Nauseam wouldn't count as card draw.
3. **`counterspells` is a new reported category.** It's a subset of interaction, and it isn't scored separately.

## Behavior

### A. Bulk-data machinery (slice 3a, refactor only)
1. Generalize `app/src/cards/scryfallBulk.ts` so one code path handles any Scryfall bulk type. The parameters are:
   - the bulk type path segment (`oracle-cards` or `oracle-tags`)
   - the cache file name
   - a streaming parser (`path → Promise<T>`)
   - a plausibility check (`T → void`, which throws when the data is implausible)

   The fetch, headers, timeouts, temp-file-then-rename, stale-cache fallback, corrupt-cache deletion, and the 1/5/15-minute retry loop are shared. `loadCardData` and `startCardData` keep their current signatures and behavior. **Every slice-1 test passes unchanged.**

### B. Tag data (slice 3b)
2. At startup, tag data loads in the background in parallel with card data, through the machinery from item 1, with these settings:
   - endpoint `/bulk-data/oracle-tags`
   - cache `${CARD_DATA_DIR}/oracle-tags.jsonl.gz`
   - the same `CARD_DATA_MAX_AGE_HOURS`, headers, and timeouts
   - its own independent retry loop

   A tag failure never deletes or blocks the card cache, and a card failure never affects the tag cache.
3. **Plausibility check.** A downloaded tag file must parse fully and contain at least `minTags` tags (default 1,000; injectable so tests can lower it). Otherwise it's rejected and the old cache is kept, exactly as with cards.
4. **Category roots config.** `app/src/analysis/data/tag-categories.json` is the only place slugs live:
   ```json
   {
     "tutors":         { "include": ["tutor"],
                         "exclude": ["tutor-land", "tutor-to", "tutors-by-name", "tutor-from-opponent"] },
     "rampTags":       { "include": ["ramp"] },
     "interaction":    { "include": ["removal", "counterspell"] },
     "counterspells":  { "include": ["counterspell"] },
     "boardWipes":     { "include": ["sweeper"] },
     "cardDraw":       { "include": ["draw", "life-for-cards", "impulsive-draw", "fact-or-fiction"],
                         "includeExact": ["impulse"] },
     "extraTurns":     { "include": ["extra-turn"] }
   }
   ```
   - There is no `massLandDenial` tag key any more; that category comes from a curated name list (item 7).
   - Each key has `include` (required), and optional `includeExact` and `exclude`, all arrays of slug strings. Any other field, or a non-array value, is a startup error, caught by a unit test.
   - `includeExact` adds a tag **without** its descendants. `cardDraw` uses it so `impulse` adds only its own 66 cards (Impulse, Anticipate, Sea Gate Oracle, Expressive Iteration, …), not the 545 cards in D(`impulse`), which include Collected Company and type-restricted "look at the top N, take a creature" cards. A child tag Scryfall adds under `impulse` later doesn't leak in.
   - A config slug resolves to a tag by `slug`, or failing that by a matching entry in `aliases`. Missing `includeExact` slugs are handled like any other (item 6).
   - The tag set for a key is (D(include) ∪ includeExact) \ D(exclude), where D(x) is x plus everything reachable through `child_ids` (cycle-safe).
   - A card belongs to the key if its `oracle_id` is tagged with any tag in that set.
5. **Tag index.** Loading builds `Map<oracleId, Set<categoryKey>>` for the config keys only. Nothing else from the file is kept after load.
6. **Missing slugs.** A config slug that resolves to no tag doesn't fail the load. It's logged as a warning and listed in `missingSlugs` (item 8). The affected category then simply matches fewer cards.
7. **Curated name lists.** All live in `app/src/analysis/data/`, hold full canonical Scryfall names (split cards as `"Boom // Bust"`), and match by `normalizeName(card.name)` equality.
   - **`fast-mana.json`**: an array of exactly the 18 names in 000.
   - **`mass-land-denial.json`**: an array of names (the list under "Mass land denial list" below). It replaces the `mass-land-denial` tag, which tags 109 cards including Liliana of the Veil, Liliana, Dreadhorde General, Ajani Vengeant, Dovin Baan, and Gideon, Champion of Justice. Any one of those would wrongly set a Bracket 4 floor.
   - **`category-overrides.json`**: `{ "<categoryKey>": { "exclude": [names] } }`. It removes the named cards from that category after every other rule has run (item 9), for cases where the tags are wrong and no slug can be excluded without losing good cards. The initial content is:
     ```json
     { "ramp": { "exclude": ["Path to Exile", "Settle the Wreckage"] } }
     ```
     Both cards reach ramp only through `ramp > land-ramp` / `multi-land-ramp`, where they give an *opponent* lands. Excluding those slugs would also drop Cultivate and Kodama's Reach. Keys must be category keys from item 9. An unknown key or a non-array `exclude` is a startup error, caught by a unit test, not a runtime warning.

   **Mass land denial list.** This list is grounded in WotC's Commander Brackets definition (magic.wizards.com, "Introducing Commander Brackets"): *"These cards regularly destroy, exile, and bounce other lands, keep lands tapped, or change what mana is produced by four or more lands per player without replacing them. Examples in this category are Armageddon, Ruination, Sunder, Winter Orb, and Blood Moon."* Every name below was checked to exist in the 2026-11-28 oracle-cards file.
   The list has 53 names:
   - **Core (41):** Armageddon, Ravages of War, Catastrophe, Decree of Annihilation, Jokulhaups, Obliterate, Devastation, Apocalypse, Worldfire, Ruination, Sunder, Worldpurge, Wildfire, Destructive Force, Burning of Xinye, Impending Disaster, Cataclysm, Global Ruin, Keldon Firebombers, Razia's Purification, Boom // Bust, Death Cloud, Tectonic Break, Thoughts of Ruin, Devastating Dreams, Epicenter, Desolation Angel, Myojin of Infinite Rage, Realm Razer, Dimensional Breach, Mana Vortex, Winter Orb, Static Orb, Rising Waters, "Hokori, Dust Drinker", Stasis, Blood Moon, Magus of the Moon, Upheaval, Balance, Limited Resources. The last three are banned in Commander (Upheaval, Balance, Limited Resources) and are included for the same reason banned fast mana counts.
   - **Also full members (12, accepted 2026-11-29):** Back to Basics, Winter Moon, Harbinger of the Seas, Contamination, Infernal Darkness, Fall of the Thran, Planetary Annihilation, Bend or Break, Magus of the Balance, Restore Balance, Worldslayer, "Zhao, the Moon Slayer". These keep nonbasics tapped, are Blood Moon variants, change what every land produces, or destroy most lands.
   - **Deliberately not listed:**
     - planeswalker ultimates (Ajani Vengeant, Liliana, Dreadhorde General, Dovin Baan)
     - effects that replace the lands they remove (Wave of Vitriol, From the Ashes, Natural Balance)
     - temporary or partial lockdown (Tangle Wire, Storage Matrix)
     - hosers for a single basic type (Acid Rain, Choke, Curse of Marit Lage)
     - Wake of Destruction, Cleansing, Hall of Gemstone, Bearer of the Heavens
     - Vorinclex, Voice of Hunger, which is already a Game Changer, and which WotC says "doesn't fully fit" MLD
8. **Readiness.**
   - **Health.** `GET /api/health` returns 200 only when both card and tag data are loaded:
     `{status:"ok", cardData:{ready, updatedAt}, tagData:{ready, updatedAt, missingSlugs: string[]}}`
     Otherwise it returns 503 with the same shape, `status:"starting"`, and the not-ready parts as `ready:false, updatedAt:null` (`missingSlugs: []` when tags aren't loaded).
   - **Analyze.** `POST /api/analyze` returns the existing `503 CARD_DATA_UNAVAILABLE` (`Retry-After: 10`) until both are loaded.
   - **200 response.** A ready 200 adds a top-level `tagDataUpdatedAt` (ISO string, the tag cache file's mtime).

### C. Categories (slice 3b)
9. For each `status:"ok"` deck, `analysis.categories` contains these keys. Each value is `{count, cards}`:
   - `count`: quantity-weighted, includes commanders, unresolved cards excluded.
   - `cards`: unique canonical names, sorted.

   | Key | Rule |
   |---|---|
   | `tutors` | tag key `tutors` |
   | `ramp` | front type line has no "Land", **and** (tag key `rampTags` **or** (`producedMana` non-empty **and** no face is a Land)) |
   | `fastMana` | name is in the fast-mana list (lands included, e.g. Ancient Tomb) |
   | `interaction` | tag key `interaction` |
   | `counterspells` | tag key `counterspells` |
   | `boardWipes` | tag key `boardWipes` |
   | `cardDraw` | tag key `cardDraw` |
   | `extraTurns` | tag key `extraTurns` |
   | `massLandDenial` | name is in `mass-land-denial.json` |

   - **Land faces and ramp.** For a card with a land face, Scryfall's top-level `produced_mana` comes from the land face. That covers modal spell//land MDFCs like Fell the Profane, Shatterskull Smashing, and Agadeem's Awakening, and transform cards like Growing Rites of Itlimoc. `Card` therefore gains `hasLandFace: boolean`, which is true when any `card_faces[].type_line` contains "Land". `toCard` sets it, and it's false for single-faced cards.
     - Real-data effect: 49 legal MDFCs leave `ramp`.
     - Tangled Florahedron and all 32 transform cards stay, because they're tagged `ramp`.
   - **Overrides run last.** After all the rules above, a card listed under a key in `category-overrides.json` is removed from that category, whatever put it there.
   - A card can sit in several categories, and counts fully in each. For example, Sol Ring is both `ramp` and `fastMana`, and Cyclonic Rift is both `interaction` and `boardWipes`.
   - Lands can be in any category except `ramp`.
   - The existing `analysis.gameChangers` stays where it is and isn't duplicated.

### D. Scores (slice 3c)
10. Scoring is a pure function `scoreDeck(inputs) → {power, speed}` over the inputs `averageCmc`, the category counts and cards, `gameChangers`, and `combos`. It has no I/O, so the formulas are deterministic and unit-testable. `clamp01(x) = min(max(x,0),1)`.

    **SPEED** (max 10):
    | key | points | max |
    |---|---|---|
    | `curve` | `averageCmc == null ? 0 : clamp01((4.2 − averageCmc) / 2.2) × 4` | 4 |
    | `fastMana` | `min(fastMana.count, 6) / 6 × 3` | 3 |
    | `ramp` | `min(ramp.count, 15) / 15 × 2` | 2 |
    | `tutors` | `min(tutors.count, 6) / 6 × 1` | 1 |

    **POWER** (max 10; max 8 while combos are unchecked):
    | key | points | max |
    |---|---|---|
    | `gameChangers` | `min(gameChangers.count, 8) / 8 × 3.5` | 3.5 |
    | `tutors` | `min(tutors.count, 8) / 8 × 2` | 2 |
    | `interaction` | `min(interaction.count, 20) / 20 × 1.5` | 1.5 |
    | `cardDraw` | `min(cardDraw.count, 15) / 15 × 1` | 1 |
    | `combos` | `min(twoCardCombos, 3) / 3 × 2`. Always 0 in this slice, `status:"not_checked"` | 2 |

11. Each axis is returned as `{score, terms: Term[]}`. Terms appear in the table order above.
    - `score` is the sum of the **unrounded** points, rounded to 1 dp.
    - Each term is:
      ```
      Term = { key, points, maxPoints, input, cap, cards: string[], status: "ok" | "not_checked" }
      ```
      - `points`: rounded to 2 dp.
      - `input`: the raw count (or `averageCmc` for `curve`, which may be `null`).
      - `cap`: the count at which the term maxes out; for `curve` it's `2.0`, the average at which it maxes.
      - `cards`: the category's `cards` list. For `curve` it's `[]`, because the UI shows `manaCurve` instead.
    - These keys sit under `analysis.scores = {power, speed}`. The 200 response gains top-level `scoringVersion: 1`.
12. **Combo seam.** `scoreDeck` takes `combos: {status:"not_checked"} | {status:"ok", twoCardCombos: number, cards: string[]}`. This slice always passes `not_checked`, which gives `points: 0`, `input: null`, `cards: []`, `status:"not_checked"`. Slice 4 supplies the `ok` variant without changing the formula.

### E. Estimated bracket (slice 3c)
13. `analysis.bracket = {value: 2|3|4, reasons: Reason[], notChecked: string[]}`, where `Reason = {code, floor, message, cards}`.
    - `value` is the highest floor among the triggers, or 2 if nothing triggers.
    - All triggers are listed, including any below `value`. They're sorted by `floor` descending, then by `code`.

    | code | Trigger | floor |
    |---|---|---|
    | `GAME_CHANGERS` | `gameChangers.count > 3` | 4 |
    | `GAME_CHANGERS` | `1 ≤ gameChangers.count ≤ 3` | 3 |
    | `MASS_LAND_DENIAL` | `massLandDenial.count ≥ 1` (the curated list from item 7, not a tag) | 4 |
    | `EXTRA_TURNS` | `extraTurns.count ≥ 2` (a proxy for chaining extra turns) | 3 |
    | `TWO_CARD_COMBOS` | slice 4 only | 4 |

    - Messages state the count and the rule, for example "5 Game Changers: more than 3 means Bracket 4."
    - `cards` comes from the matching category.
14. **Before slice 4**, `notChecked` is `["combos"]`, and no combo reason is ever produced. The value is a floor computed without combos, so a deck with a 2-card combo may read 2 or 3 until slice 4 lands. Slice 4 removes `"combos"` from `notChecked` when Spellbook answers.

### Response shape after slice 3 (additions only)
```
{ cardDataUpdatedAt, tagDataUpdatedAt, scoringVersion: 1,
  decks: [ { ...,
    analysis?: { gameChangers, manaCurve, averageCmc, landCount, nonlandCount,
                 categories: { tutors, ramp, fastMana, interaction, counterspells, boardWipes,
                               cardDraw, extraTurns, massLandDenial },          // each {count, cards}
                 scores: { power: {score, terms}, speed: {score, terms} },
                 bracket: { value, reasons, notChecked } } } ] }
```
Error decks are unchanged: they have no `analysis`.

## Edge cases and errors
- **All-land deck** (`averageCmc: null`): curve points 0, every category 0, SPEED 0.0, POWER 0.0, bracket 2 with no reasons.
- **A card with no tags**, or no `oracleId` (for example a reversible card with no top-level `oracle_id`) is in no tag category. It can still be `ramp` through `producedMana`, and `fastMana` by name.
- **Duplicates** (2× Demonic Tutor, already flagged `NOT_SINGLETON`): tutors count 2, listed once.
- **Counts above a cap** score the term's max points, and `input` still shows the true count.
- **A commander in a category counts**, for example a commander tagged `draw`.
- **Cultivate / Rampant Growth**: `ramp` yes, `tutors` no.
- **Path to Exile / Settle the Wreckage**: `interaction` yes. `ramp` no, because of `category-overrides.json`, even though they carry ramp tags. `tutors` no.
- **Modal spell//land** (Shatterskull Smashing, Fell the Profane): `ramp` no, even though `producedMana` is non-empty. **Tangled Florahedron** (creature//land, tagged `ramp`): `ramp` yes. A **land//land MDFC** or **Dryad Arbor**: `ramp` no (front face is a Land).
- **Armageddon**: it's `massLandDenial`, and also `boardWipes` and `interaction` (it's tagged `sweeper`). Accepted.
- **Liliana of the Veil, Liliana, Dreadhorde General, Ajani Vengeant**: not `massLandDenial`, so they set no Bracket 4 floor.
- **Squadron Hawk, Opposition Agent** (only `tutors-by-name` / `tutor-from-opponent` tags): not `tutors`. **Bribery** (via `tutor-creature`) and **Infernal Tutor** (via `tutor-copy`) still are.
- **Fact or Fiction, Impulse**: `cardDraw`. **Collected Company**: not `cardDraw`, because `impulse` is in `includeExact`, so its child tags aren't included.
- **A curated-list name that doesn't resolve** in the real card file at runtime does nothing. It isn't an error, because the lists are checked against the fixture in tests.
- **Mana Drain**: it counts as `interaction`, `counterspells`, and `ramp` (via `producedMana`). Accepted.
- **Fast-mana cards that are banned** (Mana Crypt, Jeweled Lotus) still count. The existing `BANNED` warning covers them.
- **Tag hierarchy edge cases:** a cycle in `child_ids` terminates. A tag with two parents is counted once. A config slug that matches only an alias resolves.
- **Exclude semantics:** a card with both an included tag (`tutor-card`) and an excluded tag (`tutor-to-hand`) **is** a tutor. A card whose only tutor tags are excluded ones is not.
- **Tag download problems:**
  - A failed download with a stale tag cache loads the stale cache and logs a warning.
  - A corrupt tag cache is deleted and re-fetched.
  - A download under `minTags` never replaces the cache.
  - With no tag cache and Scryfall down, health and analyze stay 503 and retry. They recover without a restart.
- **A config slug missing upstream:** load succeeds, a warning is logged, `tagData.missingSlugs` lists the slug, and that category undercounts.
- **Exactly 3 Game Changers** gives floor 3. **4** gives floor 4. **1 extra-turn card** triggers nothing; **2** gives floor 3.

## Touch points
- **3a:** `app/src/cards/scryfallBulk.ts` (refactor). Callers that must keep working: `app/src/server.ts`, `app/test/scryfallBulk.test.ts`, `app/test/cardDataRetry.test.ts`.
- **3b:**
  - New: `app/src/cards/tagIndex.ts` (stream-parse, resolve roots, build the index), `app/src/analysis/categories.ts`, `app/src/analysis/data/tag-categories.json`, `app/src/analysis/data/fast-mana.json`, `app/src/analysis/data/mass-land-denial.json`, `app/src/analysis/data/category-overrides.json`.
  - Changed: `app/src/cards/cardIndex.ts` (`Card.hasLandFace`, set in `toCard`; tests that build or compare `Card` objects get the field). `CardStore` gains tag data. `server.ts` starts both loaders. `api/health.ts` and `api/analyze.ts` change readiness and response fields. `analyzeDecks.ts` takes the tag index and adds `categories`.
  - Reuse `normalizeName`, `ResolvedEntry`, and the land rule from `basicStats.ts`.
  - The JSON data files must load from the built `dist/` in the Docker image; the coder's choice of mechanism is fine as long as the smoke test passes.
- **3c:**
  - New: `app/src/analysis/scoring.ts` (`scoreDeck`, plus a `SCORING_VERSION = 1` constant) and `app/src/analysis/bracket.ts`.
  - Changed: `analyzeDecks.ts` and `api/analyze.ts` (`scoringVersion`).
- **Callers to keep working:** the slice-1 API tests that assert exact `analysis` or health bodies get updated for the new fields. Nothing else changes for them.
- **MCP readiness:** `analyzeDecks` stays HTTP-free and takes `{cards, tags}` as plain data.
- **Dependencies:** name resolution is being fixed in a separate PR, not part of 3b. The new rules are:
  - An exact full card name beats a face name of another card.
  - If the exact-name card isn't legal in Commander and a face-name card is, the legal card wins (for example "Chaos" vs. "Chaos, Armed").

  The curated-list "every name resolves" tests resolve through the card index, so they rely on this. If 3b merges first, a list name that collides with another card's face name could resolve to the wrong card. None of today's list names are known to collide, and the tests catch it if one does.

## UI
None in this slice. Slice 5 renders `categories`, `scores.*.terms` (`points` / `maxPoints`, `cards`), and `bracket.reasons`, and shows "Combos not checked" when `status:"not_checked"` or `notChecked` includes `"combos"`. The designer should review those patterns then, against `docs/design.md`.

## Test plan
All tests run offline with vitest.

**Fixtures**
- Extend `app/test/fixtures/oracle-cards.sample.jsonl.gz` with real, verbatim card lines for:
  - all 18 fast-mana names
  - tutors: Vampiric, Mystical, Worldly, Enlightened Tutor, Imperial Seal, Gamble, Diabolic Intent
  - interaction: Counterspell, Force of Will, Fierce Guardianship, Pact of Negation, Mana Drain, Swords to Plowshares, Path to Exile, Beast Within, Chaos Warp
  - board wipes: Wrath of God, Toxic Deluge
  - card draw: Mystic Remora, Necropotence, Ad Nauseam, Brainstorm, Harmonize
  - ramp: Arcane Signet, Cultivate, Kodama's Reach, Rampant Growth, Llanowar Elves, Birds of Paradise
  - land tutors that must not count: Fabled Passage, Evolving Wilds
  - extra turns: Time Warp, Nexus of Fate
  - mass land denial: every name in `mass-land-denial.json` (needed for the "every name resolves" test)
  - not MLD: Liliana of the Veil, Liliana, Dreadhorde General, Ajani Vengeant
  - modal spell//land: Shatterskull Smashing, Fell the Profane, Tangled Florahedron
  - overrides: Settle the Wreckage (Path to Exile is already listed)
  - tutor edges: Squadron Hawk, Opposition Agent, Bribery, Infernal Tutor
  - card draw: Fact or Fiction, Impulse, Anticipate; not card draw: Collected Company
  - a few vanilla 5–7 MV creatures to raise the precon curve
- New `app/test/fixtures/oracle-tags.sample.jsonl.gz`, built from the real file:
  - every tag in D(any configured root), with `taggings` filtered to the fixture's oracle_ids
  - one unrelated tag
  - every other field verbatim
- Small synthetic tag files built inline for the hierarchy tests.

| Area | Cases | Maps to |
|---|---|---|
| 3a refactor | all existing `scryfallBulk` / `cardDataRetry` tests pass unmodified | 1 |
| tag loading | fresh cache not re-downloaded; stale cache triggers download from `/bulk-data/oracle-tags` with the required headers; failed download keeps and loads the old cache; truncated download never replaces the cache; corrupt cache deleted and re-fetched; under-`minTags` file rejected; card and tag retries independent (tags fail, cards succeed → health 503 with `cardData.ready:true, tagData.ready:false`, then 200 after a tag retry) | 2, 3, 8 |
| tag index | descendants through multiple levels; cycle terminates; multi-parent tag counted once; alias resolution; missing slug → `missingSlugs` + warning; exclude is tag-level (included + excluded tag ⇒ member; only excluded tags ⇒ not member); unrelated tags ignored; `includeExact` (synthetic): a card tagged only with the exact tag is a member, a card tagged only with a child of it is not, and adding a new child tag to the parent doesn't change membership; an unknown config field or non-array value is rejected | 4–6 |
| categories (real fixture) | Demonic/Vampiric/Mystical/Gamble are tutors; Cultivate, Rampant Growth, Fabled Passage, Evolving Wilds, Path are not; Sol Ring is ramp and fast mana; Command Tower/Forest are not ramp (lands); Ancient Tomb is fast mana; Wrath, Toxic Deluge, Cyclonic Rift are board wipes and interaction; Counterspell is in counterspells and interaction; Necropotence and Ad Nauseam are card draw; Time Warp is extra turns; quantity weighting; commanders included; unresolved excluded; `cards` sorted and unique | 7, 9 |
| 3b tag and list corrections (real fixture) | Squadron Hawk and Opposition Agent not tutors, Bribery and Infernal Tutor are; Fact or Fiction, Impulse, and Anticipate are card draw, Collected Company is not; the number of fixture cards in `cardDraw` only through `impulse` equals the number of fixture cards tagged `impulse` itself; Shatterskull Smashing and Fell the Profane are not ramp, Tangled Florahedron is; Path to Exile and Settle the Wreckage are interaction but not ramp; Armageddon, Blood Moon, Back to Basics, Harbinger of the Seas, and Upheaval are mass land denial; `mass-land-denial.json` has exactly 53 names; Liliana of the Veil, Liliana, Dreadhorde General, and Ajani Vengeant are not | 4, 7, 9 |
| curated lists | every name in fast-mana.json, mass-land-denial.json, and category-overrides.json resolves in the fixture index to a card with that exact canonical name; every category-overrides.json key is a category key and every `exclude` is an array; no duplicate names within a list | 7 |
| land face (unit, `toCard`) | `hasLandFace` true for a modal spell//land and a transform card with a land back, false for a single-faced card; a synthetic non-land card with `producedMana` and `hasLandFace:true` and no ramp tag is not ramp; the same card with a `rampTags` tag is ramp | 9 |
| overrides (unit) | an override removes a card that a tag would otherwise put in the category; it doesn't touch other categories (Path stays `interaction`) | 7, 9 |
| scoreDeck (pure, exact) | precon anchor: avg 3.4, 0 GC, 2 tutors, 1 fast, 8 ramp, 10 interaction, 10 draw → SPEED **3.4**, POWER **1.9**; max anchor: avg ≤ 2.0, counts at or above every cap → SPEED **10.0**, POWER **8.0** with combos `not_checked`, and **10.0** with `{status:"ok", twoCardCombos:3}`; `averageCmc` null → curve 0; avg 4.2 or higher → curve 0; points rounded to 2 dp but score taken from the unrounded sum; term order, `maxPoints`, `cap`, and `input` show the true count above the cap | 10–12 |
| bracket | 0 GC → 2, no reasons; 3 GC → 3; 4 GC → 4; 1 MLD → 4; 1 extra turn → 2; 2 extra turns → 3; GC=2 plus MLD → 4 with both reasons, sorted by floor descending; `notChecked` is `["combos"]`; no `TWO_CARD_COMBOS` reason is ever produced | 13, 14 |
| golden decks (API, `fastify.inject`) | three 100-card decks from the fixture, padded with basics: **precon-like** (0 GC, about 8 ramp, 1–2 tutors, 6–10 interaction, high curve), **bracket-3-like** (2 GC, moderate everything), **cEDH-like** (8+ GC, all fast mana, 7+ tutors, free counters, low curve). Assert ordering **cEDH > bracket-3 > precon** on both POWER and SPEED; cEDH − precon ≥ 4.0 on both axes; brackets 2, 3, and 4 respectively; `scoringVersion: 1` and `tagDataUpdatedAt` present; every term's `cards` is a subset of the deck | all |
| API shape | error decks have no `analysis`; 503 until both data sets are ready; health body shape in both states | 8, 11 |
| manual smoke (tester) | `docker compose up --build`: both bulk files appear in the volume, health reaches 200, a real decklist returns categories, scores, and bracket; after a restart, logs show no re-download | 2, 8 |

## Slices
1. **3a — Generic bulk loader (refactor only).** Item 1. No behavior change, existing tests unchanged. About 60 lines.
2. **3b — Tag data and categories.** Items 2–9: tag download and cache, tag index, config files, health/analyze readiness, `analysis.categories`, and `tagDataUpdatedAt`.
   - It was about 460 changed lines before the 2026-11-29 corrections. Those add about 10 lines of code (`hasLandFace`, `includeExact`, the ramp condition, the MLD name check, and applying overrides) and about 70 lines of JSON data, plus tests.
   - It goes over the 400-line guideline mainly through data and tests, which is accepted for this slice. The fixture `.gz` files are binary and don't count toward the line budget.
3. **3c — Scores and bracket.** Items 10–14: `scoreDeck`, `bracket`, `scoringVersion`, golden-deck tests. Estimated at about 150 non-test lines.

Each sub-slice is its own PR based on `main`, with no stacking. 3b starts only after 3a has merged, and 3c only after 3b.

## Decisions (accepted 2026-11-28)
1. **POWER stays capped at 8.0 until slice 4.** No rescale. The combo term shows "not checked" (items 10–12, 14).
2. **`scoringVersion` stays 1** when slice 4 fills the combo term. The formula doesn't change, and the term's `status` tells clients which case they're seeing.
3. **Analysis waits for tag data.** Health and analyze return 503 until card and tag data are both loaded (item 8).
4. **The tag-level tutor exclusion, the `life-for-cards` and `impulsive-draw` card-draw roots, and the `counterspells` category** (reported inside interaction, not scored separately) are accepted, and 000 has been updated to match.

## Decisions (accepted 2026-11-29, after a real-data run of 3b against the 2026-11-28 bulk files)
1. **Tutors exclude `tutors-by-name` and `tutor-from-opponent`.** This removes 104 weak or narrow cards (Squadron Hawk, Opposition Agent, …) and loses no real tutor. Bribery stays via `tutor-creature`, and Infernal Tutor via `tutor-copy`.
2. **Card draw includes `fact-or-fiction` and `impulse`.** This adds Fact or Fiction, Sea Gate Oracle, Expressive Iteration, Impulse, Anticipate, and similar cards.
3. **Cards with a land face count as ramp only via `rampTags`, never via `producedMana`** (item 9). Scryfall's top-level `produced_mana` comes from the land face.
4. **`category-overrides.json`** removes specific cards from specific categories where the tags are wrong. It starts with Path to Exile and Settle the Wreckage removed from `ramp` (item 7).
5. **Mass land denial is a curated name list** (`mass-land-denial.json`), not the `mass-land-denial` tag (items 7 and 9). 3c's `MASS_LAND_DENIAL` bracket trigger reads this list.
6. **Name resolution** (exact name beats another card's face name, and legal beats not-legal) ships in its own PR. It's a dependency, not part of 3b (see "Dependencies").
7. **`impulse` is included without its descendants**, through a new `includeExact` config list (item 4), rather than by excluding its 19 direct children by name. Only its own 66 cards count.
8. **All 12 formerly borderline MLD cards are full members** of `mass-land-denial.json`, for 53 names in total (item 7).
9. **Banned MLD cards** (Upheaval, Balance, Limited Resources) stay in the list, matching how banned fast mana is treated.

Spec 000's heuristics table has been updated to match these decisions.

## Open questions
None.
