# 001 — App skeleton, card data, and paste-text import

## Goal
Stand up the `app` service and deliver the first piece of the core experience. A user POSTs 1–4 pasted Commander decklists and gets back, for each deck, the resolved deck, validation errors and warnings, and basic stats (Game Changers, mana curve, average CMC) in well under a second. Everything later builds on this API.

## Out of scope
- UI, which is slice 5.
- URL imports, which are slice 6.
- Tag-based categories, POWER, SPEED, and bracket, which is slice 3.
- Combos, which is slice 4.
- forge-service and simulation.
- Persistence beyond the card-data cache file.
- Periodic refresh while the app is running. Data refreshes only at startup.

## Behavior

### Project and runtime
1. `app/` is a Node 22 TypeScript (ESM, `strict`) project.
   - Runtime dependency: `fastify`. It provides routing, JSON-schema validation, body limits, and `inject()` for tests without a network.
   - Dev dependencies: `typescript`, `vitest`, `@types/node`. No others.
   - Scripts: `build` (tsc to `dist/`), `start` (`node dist/server.js`), `test` (vitest, no network), `typecheck` (`tsc --noEmit` over `src/` **and** `test/`).
2. `app/Dockerfile` is multi-stage, based on `node:22-slim`.
   - It runs `npm ci`, builds, and copies only `dist/`, `package*.json`, and production dependencies into the final stage.
   - It runs as the non-root `node` user and exposes 3000.
3. `docker-compose.yml` at the repo root defines the `app` service, with:
   - build `./app`
   - ports `127.0.0.1:3000:3000`
   - named volume `card-data` mounted at `/data/cards`
   - `CARD_DATA_DIR=/data/cards`
   - a healthcheck on `GET /api/health`
   - `restart: unless-stopped`
4. Configuration is read once from the environment:

   | Variable | Default |
   |---|---|
   | `PORT` | 3000 |
   | `HOST` | `0.0.0.0` in Docker, otherwise `127.0.0.1` |
   | `CARD_DATA_DIR` | `./data/cards` (gitignored) |
   | `CARD_DATA_MAX_AGE_HOURS` | 24 |

   Invalid values, such as a non-numeric port, fail startup with a clear message.
5. `.github/workflows/ci.yml` runs `npm ci`, `npm run typecheck`, and `npm test` in `app/` on push and PR. The workflow has no secrets and makes no network calls beyond npm.

### Card data (`app/src/cards/`)
6. On startup the server begins listening **immediately** and loads card data in the background.
7. Cache logic:
   - If `${CARD_DATA_DIR}/oracle-cards.jsonl.gz` exists and its mtime is younger than `CARD_DATA_MAX_AGE_HOURS`, load it.
   - Otherwise:
     1. `GET https://api.scryfall.com/bulk-data/oracle-cards`.
     2. Download its `jsonl_download_uri`.
     3. Write it to a temp file in the same dir, then `rename` it over the cache file. A failed or partial download never replaces a good cache.
        - Before the rename, the temp file must parse fully and yield at least a minimum number of oracle cards (default 20,000; injectable loader option so tests can lower it). Fewer means corrupt: the temp file is deleted and the existing cache, if any, is kept and loaded.
     4. Load it.
   - Every Scryfall request sends `User-Agent: CardAdvantage/0.1` (no personal data) and `Accept: application/json` (bulk metadata) or `*/*` (file). Timeouts are 30 s for metadata and 300 s for the file.
8. Loading streams the gzipped JSONL line by line (`node:zlib` plus `node:readline`). It never holds the whole file as one string. For each card it keeps only:

   ```
   name, oracle_id, cmc, type_line (front face: card_faces[0].type_line when present),
   mana_cost, color_identity, game_changer (default false), legal_commander (legalities.commander),
   produced_mana, oracle_text (front + back faces joined), layout, face names
   ```
   - Skip `layout` ∈ {token, double_faced_token, emblem, art_series, vanguard, scheme, planar}.
9. **Name index.** Each card is indexed under its normalized full name and, if it has faces, under each normalized face name.
   - Normalization:
     - NFKD, then strip combining marks.
     - `æ`/`Æ` becomes `ae`.
     - Curly quotes and apostrophes become straight.
     - Lowercase and collapse whitespace.
     - Any of `" // "`, `"//"`, or `" / "` becomes `" // "`.
   - On collision, prefer the card whose `legal_commander` ≠ `not_legal`, then the first one seen.
   - Lookup is exact on the normalized name, with no fuzzy matching.
10. **Failure handling.**
    - If the download fails and a stale cache exists, load the stale cache and log a warning.
    - If there's no cache and the download fails, card data stays "not ready" and retries with backoff: 1 min, 5 min, then every 15 min.
    - A corrupt cache (gzip or JSON error) is deleted, then treated as missing.

### Paste-text parser (`app/src/decks/parseText.ts`)
11. The input is one deck's text. Split lines on CRLF, LF, lone CR, U+2028, and U+2029, then trim each. Any line, however malformed, is handled without throwing (at worst it becomes an unknown card name). Blank lines end a **block**, which is used only for commander inference.
12. **Header lines** set the current section. A header is a line that matches, case-insensitively, an optional leading `//`, a word or phrase from the table below, an optional `(n)`, and an optional trailing `:`.

    | Header words | Section |
    |---|---|
    | commander, commanders | commander |
    | deck, main, mainboard, main deck, creature(s), instant(s), sorcery, sorceries, artifact(s), enchantment(s), planeswalker(s), land(s), battle(s), spells, other | main (default) |
    | sideboard, maybeboard, maybe, considering, tokens, companion, about | ignored |

    `About` is the MTG Arena metadata header; a `Name <deck name>` line under it is metadata, not a card, and is not counted in `ignoredCount`.

    Cards in ignored sections are not part of the deck. The response carries one warning per deck noting how many cards were ignored.
13. Lines starting with `#`, and `//` lines that aren't headers, are comments.
14. **Card lines.** An optional quantity in the forms `N`, `Nx`, or `N x` (1–99), then the name. A line with no quantity means 1.
    - Strip these trailing annotations in any order:
      - set/collector `(ABC) 123` or `(ABC)`
      - foil markers `*F*`, `*E*`
      - Archidekt categories `[...]` (may hold several comma-separated categories, each optionally followed by `{...}` flags, e.g. `[Commander{top},Ramp]`)
      - Archidekt labels `^...^`
    - A `*CMDR*` marker, or a bracket category that is exactly `Commander` (case-insensitive, optional `{...}` flags), puts the card in the commander section. `[Commander Synergy]` does not.
    - A bracket containing `{noDeck}` (case-insensitive) anywhere, or a category exactly `Maybeboard` or `Sideboard`, excludes the card like an ignored section (counted in `ignoredCount`). This overrides the commander rule.
15. Duplicate names (after normalization) in the same section are merged by summing quantities.
16. **Commander inference.** If no card ended up in the commander section, check the last block. If it has 1–2 card lines, each with quantity 1, and there were at least 2 blocks, those cards become the commanders. This is the Moxfield/MTGO convention.
17. Output: `{commanders: [{name, quantity}], main: [{name, quantity}], ignoredCount}`, using names as written after annotation stripping.

### Validation and resolution (`app/src/decks/validate.ts`)
18. Resolve every name through the index. Unresolved names are collected and excluded from stats.
19. **Errors** make the deck `status: "error"`, with no `deck` or `analysis` in the response. Other decks are still processed. An unexpected exception while processing one deck never affects the other decks' results.

    | Code | Condition |
    |---|---|
    | `EMPTY_DECK` | No card lines |
    | `NO_COMMANDER` | Message: "No commander found. Add a line `Commander` above your commander, then the card." |
    | `TOO_MANY_COMMANDERS` | More than 2 |
    | `WRONG_DECK_SIZE` | Total quantity, commanders plus main **including unresolved cards**, ≠ 100. The message states the actual count. |
    | `TEXT_TOO_LONG` | More than 20,000 characters |
    | `TOO_MANY_LINES` | More than 400 non-empty lines |
    | `BAD_QUANTITY` | 0 or more than 99 on a card line. The message gives the line number. |

20. **Warnings** never block analysis. Each has `{code, message, cards?: string[]}`.

    | Code | Condition |
    |---|---|
    | `UNKNOWN_CARDS` | Lists the names as written |
    | `NOT_SINGLETON` | Total copies of one resolved card (by `oracle_id`, summed across sections and differently-written names) above 1, except basic lands (type line contains "Basic") and cards whose oracle text contains "A deck can have any number of cards named" or "A deck can have up to" |
    | `OUTSIDE_COLOR_IDENTITY` | Card color identity isn't a subset of the union of the commanders' identities |
    | `BANNED` | `legal_commander === "banned"` |
    | `INVALID_COMMANDER` | The commander's front type line isn't (Legendary and Creature) and its oracle text doesn't contain "can be your commander", and its type line doesn't contain "Background" |
    | `IGNORED_SECTIONS` | From item 12 |

    Partner and background pairing rules aren't checked in this slice.

### Basic analysis (`app/src/analysis/basicStats.ts`)
21. All counts are quantity-weighted, include commanders, and exclude unresolved cards. A land is a card whose front type line contains "Land".
    - `gameChangers: {count, cards: string[]}`: canonical Scryfall names, sorted.
    - `manaCurve: {"0".."6", "7+"}`: nonland copies by `cmc`, with every key present.
    - `averageCmc`: mean nonland `cmc`, rounded to 2 dp, or `null` if there are no nonlands.
    - `landCount`, `nonlandCount`.

### API (`app/src/api/`, logic in `analyzeDecks(input, cardIndex)`)
22. `GET /api/health` returns `200 {status:"ok", cardData:{ready:true, updatedAt}}` once data is loaded, otherwise `503 {status:"starting", cardData:{ready:false, updatedAt:null}}`. `updatedAt` is the cache file mtime in ISO format.
23. `POST /api/analyze`:
    - Body limit is 128 KB; larger bodies get 413.
    - Schema: `{decks: [{name?: string 1–80 chars, source: {type: "text", text: string}}]}` with 1–4 items. Unknown properties are rejected. Types are not coerced: `null`, numbers, or other wrong types where a string/object/array is expected are violations. Schema violations get 400 `{error:"BAD_REQUEST", message}`.
    - If card data isn't ready: 503 `{error:"CARD_DATA_UNAVAILABLE", message:"Card data is still loading. Try again shortly."}` with `Retry-After: 10`.
    - Otherwise: 200
      ```
      { cardDataUpdatedAt,
        decks: [ { index, name, status: "ok"|"error", errors: [...], warnings: [...],
                   deck?: { commanders: [CardEntry], main: [CardEntry], cardCount, colorIdentity: string[] },
                   analysis?: { gameChangers, manaCurve, averageCmc, landCount, nonlandCount } } ] }
      ```
      - `CardEntry` is `{name (canonical), quantity, cmc, typeLine, gameChanger}`.
      - `cardCount` is the total quantity counted for the size rule (commanders plus main, unresolved names included). Stats are over resolved cards only.
      - `colorIdentity` is the commanders' union in WUBRG order.
      - The deck `name` is the provided name, otherwise the commander names joined with `" & "`, otherwise `"Deck {index+1}"`.
      - `index` is the 0-based input position, and results keep input order.
24. Unexpected server errors return 500 `{error:"INTERNAL"}` with no stack trace in the response, logged server-side. Logs never include full deck text.

## Edge cases and errors
- CRLF, lone CR, U+2028, and U+2029 line breaks, tabs, and trailing spaces are handled the same as LF.
- `Sol Ring` ×1 plus `sol ring` ×1 (or a curly/straight-apostrophe pair of the same card) triggers `NOT_SINGLETON` once for that card.
- An Arena export with `About` / `Name My Deck` produces no card or unknown-card entry for `My Deck`.
- `1 X [Commander{top}]` is a commander; `1 X [Commander Synergy,Ramp]` is main; `1 X [Ramp{noDeck}]` and `1 X [Maybeboard]` are ignored.
- A Background as second commander gets no `INVALID_COMMANDER`.
- `{"decks":[{"source":{"type":"text","text":null}}]}`, `text: 123`, or `name: 5` returns 400.
- A bulk file that parses but has fewer than the minimum card count never replaces the cache.
- `1x Sol Ring`, `1 x Sol Ring`, `Sol Ring`, and `1 Sol Ring (C21) 263 *F* [Ramp]` all resolve to Sol Ring ×1.
- `Lim-Dul's Vault`, `Aether Vial`, and `Fire/Ice` resolve, as do a front face alone (`Delver of Secrets`) and a full DFC name.
- `Commander (1)`, `COMMANDER:`, and `//Commander` are all headers.
- Moxfield-style text (commander alone in the last block, no header) infers the commander. If the last block has 3 or more cards, the deck gets `NO_COMMANDER`.
- `Sideboard` or `Maybeboard` cards are excluded from the 100 count, and an `IGNORED_SECTIONS` warning is returned.
- 99 main + 1 commander with 1 unknown name is `status: ok` with `UNKNOWN_CARDS`. Stats cover 99 cards.
- 30 Relentless Rats doesn't trigger `NOT_SINGLETON`. 2 Sol Rings does. 40 Forests doesn't.
- A partner pair (2 commanders) makes the color identity their union.
- 0 decks or 5 decks returns 400. A deck with empty `text` gets `EMPTY_DECK`.
- One valid deck and one invalid deck returns 200 with mixed statuses.
- Scryfall unreachable on first start makes health return 503 and analyze return 503. After a later successful retry, both work without a restart.
- Interrupting the download mid-file leaves the previous cache intact.
- A request during the background refresh uses the previously loaded index. There's no partial index, because the swap happens only after a full load.

## Touch points
New files only (greenfield):
- `app/package.json`, `app/package-lock.json`, `app/tsconfig.json`, `app/Dockerfile`, `app/.dockerignore`
- `app/src/server.ts`, `app/src/config.ts`
- `app/src/cards/{scryfallBulk.ts, cardIndex.ts, normalizeName.ts}`
- `app/src/decks/{parseText.ts, validate.ts}`
- `app/src/analysis/basicStats.ts`
- `app/src/api/{health.ts, analyze.ts}`, `app/src/analyzeDecks.ts`
- `docker-compose.yml`, `.github/workflows/ci.yml`
- Add `app/data/`, `node_modules/`, and `dist/` to the root `.gitignore`. The file already exists and is untracked.

Design for later slices without building them:
- `source` is a discriminated union, so slice 6 adds types.
- `analyzeDecks` is HTTP-free, so it's reusable by MCP.
- The card index is a plain object with an injectable loader. Tests load a fixture file.

If this exceeds about 400 changed lines excluding tests and fixtures, split it into **1a** (items 1–10 plus 22) and **1b** (items 11–21 plus 23–24).

## UI
None in this slice.

## Test plan
All tests run offline with vitest. The fixture is `app/test/fixtures/oracle-cards.sample.jsonl.gz`: about 40 real Scryfall oracle-card lines, copied verbatim from the bulk file. It must include:
- Sol Ring, Demonic Tutor, Rhystic Study (GC), Cyclonic Rift (GC)
- Forest, Island, Relentless Rats
- Delver of Secrets (transform), Fire // Ice (split), Valakut Awakening // Valakut Stoneforge (MDFC)
- Lim-Dûl's Vault, Æther Vial
- Atraxa, Praetors' Voice; Kraum + Tymna (partners); a card that "can be your commander"; a non-legendary creature
- a banned card (for example Mana Crypt or Dockside Extortionist)
- one token-layout line

Build the 100-card deck fixtures by padding with basic lands.

| Area | Cases | Maps to |
|---|---|---|
| normalizeName | diacritics, æ, curly apostrophe, case, `/` vs `//` | 9 |
| cardIndex | token skipped; face-name lookup; full-name lookup; collision preference | 8, 9 |
| scryfallBulk | fresh cache isn't re-downloaded; stale cache triggers download (local `node:http` server stands in for Scryfall; base URL injectable); failed download keeps old cache and loads it; partial download never replaces cache; corrupt cache is deleted and re-fetched; required headers sent; parsed file below minimum card count (lowered in test) is rejected and old cache kept | 7, 10 |
| parseText | each quantity form; annotations stripped; every header variant; ignored sections counted; comments; CRLF, lone CR, U+2028, U+2029; malformed/garbage lines never throw; merge duplicates; `*CMDR*`; bracket `Commander`, `Commander{top}`, multi-category, `[Commander Synergy]` not commander; `{noDeck}`, `[Maybeboard]`, `[Sideboard]` excluded and counted; Arena `About`/`Name` not a card; last-block inference (1, 2, 3 cards; single block) | 11–17 |
| validate | each error code; each warning code; singleton exceptions (basics, Rats); `NOT_SINGLETON` combines differently-written names of one card; Background commander not `INVALID_COMMANDER`; partner identity union; unknown cards count toward 100 but are excluded from stats | 18–20 |
| basicStats | GC list sorted; curve buckets incl. 7+ and 0; MDFC counted nonland; avg CMC 2 dp; all-land edge case gives `averageCmc: null` | 21 |
| API (`fastify.inject`) | health 503 then 200; analyze 400 (0 decks, 5 decks, extra property, missing source, `null`/number for string fields); `cardCount` includes unknown names while stats exclude them; a deck that throws internally doesn't affect sibling decks; 413 over 128 KB; 503 while not ready with `Retry-After`; mixed valid/invalid decks; default naming (provided, commander, "Deck N"); input order preserved; 500 hides internals | 22–24 |
| typecheck | `npm run typecheck` fails on a type error in a test file | 1 |
| Manual smoke (tester) | `docker compose up --build`; after the first start, `curl localhost:3000/api/health` reaches 200 within about 2 min; POST a real 100-card list and get the expected GC count; restart and confirm no re-download (logs) | 2–7 |

## Known accepted limitations
- Card names starting with digits (e.g. `1996 World Champion`) need an explicit quantity (`1 1996 World Champion`).
- MTGO exports with commander and companion together in the sideboard block infer both as commanders.
- A commander placed under a `SIDEBOARD:` header is ignored, giving `NO_COMMANDER`.

## Open questions
- Resolved: decks that aren't 100 cards are a hard error (`WRONG_DECK_SIZE`).
- Should unresolved card names count toward the 100? The current default says yes, so a typo doesn't also trigger a size error.
