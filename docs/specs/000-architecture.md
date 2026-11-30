# 000 — Card Advantage architecture

## Goal
Before a Commander game, players should be able to answer "Are we playing a similar power level?" They add 1–4 decklists and get instant, transparent static analysis: counts, an estimated bracket, and POWER and SPEED scores plotted on a scatter. An optional "Simulate games" action runs headless Forge AI-vs-AI games as an async job and reports win rates and win turns.

## Out of scope (now)
- User accounts, auth, and quotas. The simulation endpoints carry an auth seam (see API) but no implementation.
- MCP server. Analysis and simulation are plain service functions with no HTTP types, so a later MCP layer can wrap them.
- Remote hosting, persistence or a database, and job durability across restarts.
- Formats other than 100-card Commander.
- Forking, patching, or compiling against Forge.
- Calibrating the scores against real data. The v1 weights below are explicit guesses with a version number.
- Card images, prices, and deck editing.

## Environment facts (checked 2026-11-28)
- Host: macOS arm64, 16 GB RAM. Node v22.13.0 and npm 11.2.0 are installed. Docker 28.1.1 and Compose v2.35.1 are installed, but `docker info` returned nothing, so Docker Desktop was probably not running.
- **Java is not installed, and it doesn't need to be.** The repo contains **no Java code**. The only Java is Forge's own prebuilt jar and the JRE that runs it, both inside the `forge-service` image.

## Services

| Service | Language | Exposure | Responsibility |
|---|---|---|---|
| `app` | TypeScript, Node 22 | `127.0.0.1:3000` | Deck import (text, Archidekt; Moxfield URLs are detected and answered with paste instructions), Scryfall card data, static analysis and scoring, Commander Spellbook combos, the simulation job queue and result aggregation, the web UI, and later the MCP server. **All product logic lives here.** |
| `forge-service` | TypeScript, Node 22, `node:http`, zero runtime dependencies | Internal Docker network only, no published port | A thin process runner in the same image as Forge and a Java 21 JRE. It takes `.dck` texts and run parameters, runs the pinned Forge's headless `sim` CLI as a subprocess, and returns the raw output. It contains no MTG logic and no log parsing. |

### Why the adapter is this thin
The user maintains zero Java, and the runner should rarely need changes. Everything Forge-specific that might break on a Forge upgrade sits in **one TS module**, `app/src/forge/`. That covers writing `.dck` files, parsing Forge's text log into our typed results, and the contract tests. `forge-service` just "runs `sim` with these files and flags, with a timeout". The `app/src/forge/` module plus `forge-service` together form the single adapter boundary. Nothing outside `app/src/forge/` and `forge-service/` knows Forge exists.

`forge-service` is a separate Node package (`forge-service/package.json`) rather than part of `app`, so the large Forge image only rebuilds when the runner or the pin changes, and `app` never ships a JRE.

## Forge integration decision: CLI `sim` mode, not the embedded Java API

Research is against Forge `master` and release `forge-2.0.16` (2026-11-11).

- **Entry point:** `forge-gui-desktop` `forge.view.Main` with `args[0] == "sim"` calls `SimulateMatch.simulate`. The syntax is `sim -d <deck1.dck> … <deckN.dck> -D <deckDir> -n <games> -f Commander -c <clockSeconds> -s <seed> [-q]`.
  - With `-f Commander`, every `-d` deck becomes a player via `RegisteredPlayer.forCommander`. Passing 3–4 decks plays **one multiplayer free-for-all pod**.
  - Players are labeled `Ai(<slot>)-<deck name>`, where the slot is the `-d` order, starting at 1.
- **Headless:** since PR #11761 (2026-09, included in 2.0.15+), `sim` sets `java.awt.headless=true` itself, so no xvfb is needed. make-magic's notes still say "never set headless" and "use xvfb on Linux", but those apply to 2.0.13 and are obsolete for our pin. The spike confirmed it: no X server, xvfb, or extra packages on `node:22-bookworm-slim`, arm64.
- **Output:** text only, on stdout. Each game prints its log in chronological order, including lines like `Turn: Turn N (Ai(k)-…)`, then one of these:
  - `Game Result: Game N ended in <ms> ms. Ai(k)-<name> has won!`
  - `Game Result: Game N ended in a Draw! Took <ms> ms.`

  Known traps, confirmed on 2.0.16 by the spike (002 results, "Log traps"):
  - A missing deck prints `Could not load deck` and **exits 0** with no `Game Result`. Judge success by counting `Game Result` lines, never by the exit code.
  - A **malformed** deck doesn't fail to load. It loads as an empty deck, "plays" a game that ends at `Game Outcome: Turn 0` (after `kept a hand of 0 cards`), and prints a normal-looking `Game Result` with a bogus winner.
  - An **unknown or unsupported card** is silently dropped. The game plays with the remaining cards. The only signal is on stderr: `An unsupported card was requested: "<name>" from "<set>".`
  - A clocked-out game prints `Stopping slow match as draw` and then a fabricated "has won" `Game Result`. The marker is printed live, *before* that game's log burst, so a game is a **timeout** if the marker appears between the previous `Game Result` line and this one.
  - Each game also prints a `Game Outcome: … has won` twin line. Count only `^Game Result:` lines.
  - `-Xmx2g -XX:+DisableExplicitGC` is the JVM budget. No other flags or packages were needed.
  - The starting player is randomized by Forge, so the app doesn't rotate seat order.
  - `-s <seed>` exists and reproduced a single game exactly. `-q` drops the `Turn:` lines needed for the starting seat, so we don't pass it.

  The rule that turns these traps into user-facing behavior is **"Simulation deck gate"** below.
- **Runtime (measured by the spike on an M1 Pro, Docker Desktop):** card DB load about 5.5 s (median, 5.2–7.8 s); a 4-player pod about 25 s per game (mean), 55 s max, 6/6 decisive; 1v1 about 4 s per game; peak memory about 1.1 GB. A 6-game pod job took 2.6 min. **Caveat:** the spike decks were written from memory and land-heavy, so 2b re-measures per-game time with the real golden decks and records it in the 2b PR.
- **Distribution:** Forge is **not on Maven Central** (its `distributionManagement` points at a local file repo). Each GitHub release publishes `forge-installer-<v>.tar.bz2` (about 300 MB), which contains `forge-gui-desktop-<v>-jar-with-dependencies.jar` and `res/`. The GitHub release API exposes a `sha256:` digest for each asset. **The pin is that tarball, downloaded in the Dockerfile and checksum-verified.**
- **Requirements:** Forge targets Java 17 (`maven.compiler.release`). make-magic validated it on Temurin 21, so we use the Temurin 21 JRE (`eclipse-temurin:21-jre`), which is multi-arch and runs natively on arm64. The `forge-service` image is based on `node:22-bookworm-slim` with the JRE copied in from `eclipse-temurin:21-jre` (the pattern Temurin documents), so one image holds Node, the JRE, and Forge. Spec 002 has the details.
- **Telemetry:** Forge's `Main` always initializes Sentry crash reporting to a hard-coded DSN, and an empty `SENTRY_DSN` doesn't disable it. `forge-service` runs on an `internal: true` Docker network with no egress, which blocks it.

**Why CLI over the embedded API:**
- The CLI surface (`-d -D -n -f -c -s`) and the `Game Result` line have been stable for years.
- The embedded path would compile against unpublished internal classes such as `FModel.initialize`, `Match`, `RegisteredPlayer`, and `GamePlayerUtil`, which change in ordinary refactors. That would mean maintaining Java code and changing it on bumps, which this project rules out.
- Licensing: linking Forge's Java API would make our adapter a GPL derivative work. Running it as a separate program keeps us at arm's length.

The CLI has a cost: results arrive as text we must parse. That parser is TS, unit-tested against captured fixture logs, and covered by contract tests on every bump.

**make-magic (trippersham), worth borrowing:**
- Pinned tarball plus SHA-256 verification.
- The log gotchas listed above.
- JVM flags.
- An external kill budget of `120 s + games × clock`.
- A weekly upstream canary.
- Treating clockouts as non-decisive.

**make-magic, to avoid:**
- Its custom Java harness (`SimAIMatch`, compiled against Forge internals, so brittle and GPL-entangled). We write no Java at all.
- The worker pools, governors, and telemetry ontology. That is far beyond our scope.
- Its xvfb and headless workarounds, which are obsolete for 2.0.15+.

## Data sources
- **Scryfall.** Uses the bulk file `oracle_cards`, delivered as `jsonl_download_uri` (`.jsonl.gz`, about 25 MB), and from slice 3 the `oracle_tags` file (`.jsonl.gz`, about 6 MB, Tagger community tags).
  - Download each at most once per 24 h into a cache volume, never per request. This follows Scryfall's guidance to use bulk files and send a descriptive `User-Agent` plus `Accept` header.
  - The `game_changer` boolean on each card is the source for WotC's Game Changers list (53 cards today), so it updates with Scryfall.
- **Commander Spellbook** (slice 4). `POST https://backend.commanderspellbook.com/find-my-combos` with `{commanders:[{card}], main:[{card}]}` returns `results.included[]`. Each entry has `uses[].card.name`, `produces[].feature.name` (for example "Win the game" or "Infinite …"), and `bracketTag`.
  - Use it because combo detection can't be reasonably hand-rolled, and Spellbook is the maintained community database.
  - One call per deck, with responses cached in memory by a hash of the sorted card list.
  - On failure, analysis still returns with `combos: {status: "unavailable"}`.
- **Archidekt** (slice 6). `GET https://archidekt.com/api/decks/{id}/` returns JSON. Use `cards[].quantity`, `cards[].categories[]` (the "Commander" category marks commanders), and `cards[].card.oracleCard.name`. Exclude cards whose only categories have `includedInDeck: false` (for example Maybeboard). Private or missing decks return 404. Deck IDs come from `archidekt.com/decks/<id>/<slug>`.
- **Moxfield** (slice 6). **We never call Moxfield.** It has no public API and blocks automated access. A `{type:"moxfield", url}` source, or any URL source whose host is `moxfield.com` or `www.moxfield.com`, immediately returns the per-deck error `MOXFIELD_PASTE_REQUIRED`, with no network request, and the message: "Moxfield doesn't let other sites read decks. In Moxfield, open the deck, choose More → Export, copy the text list, and paste it here using Paste list." The same error is returned when a pasted-text source is a single line that is a Moxfield deck URL.

## Static analysis heuristics (scoring version 1)

All counts are quantity-weighted, include the commander(s), and exclude cards that couldn't be resolved. A card is a **land** if its front-face type line contains "Land", so a modal DFC with a spell front counts as a nonland. Each category returns `{count, cards: string[]}` so the UI can show which cards drove it.

| Category | Rule |
|---|---|
| Game Changers | Scryfall `game_changer === true` |
| Tutors | Has at least one tag in descendants(`tutor`) \ (descendants of `tutor-land`, `tutor-to`, `tutors-by-name`, `tutor-from-opponent`). The exclusion removes *tags* from the set, not cards: almost every real tutor also carries a `tutor-to-*` tag, so excluding cards would drop them all. Demonic and Vampiric Tutor count; Cultivate and Fabled Passage don't. |
| Ramp | Nonland, and either the card has a tag in descendants(`ramp`), or Scryfall `produced_mana` is non-empty and no face is a Land (top-level `produced_mana` comes from a land face, so cards with a land face only count via tags) |
| Fast mana | Name is in the curated list `app/src/analysis/data/fast-mana.json`. v1 list: Sol Ring, Mana Crypt, Mana Vault, Grim Monolith, Chrome Mox, Mox Diamond, Mox Opal, Mox Amber, Jeweled Lotus, Lotus Petal, Lion's Eye Diamond, Dark Ritual, Cabal Ritual, Rite of Flame, Simian Spirit Guide, Elvish Spirit Guide, Ancient Tomb, Gemstone Caverns. |
| Interaction | Has a tag in descendants(`removal`) ∪ descendants(`counterspell`) |
| Counterspells | Has a tag in descendants(`counterspell`). Reported only: a subset of interaction, not scored separately |
| Board wipes | Has a tag in descendants(`sweeper`), a subset of interaction |
| Card draw | Has a tag in descendants(`draw`) ∪ descendants(`life-for-cards`) ∪ descendants(`impulsive-draw`) ∪ descendants(`fact-or-fiction`), plus the tag `impulse` itself without its descendants, so Necropotence and Ad Nauseam count and Collected Company doesn't |
| Extra turns | Has the tag `extra-turn` |
| Mass land denial | Name is in the curated list `app/src/analysis/data/mass-land-denial.json` (53 names, grounded in WotC's definition), not the `mass-land-denial` tag, which includes planeswalker ultimates |
| 2-card combos (slice 4) | A Spellbook `included` combo with ≤2 `uses` whose `produces` includes "Win the game" or a feature starting with "Infinite" |
| Mana curve | Histogram of nonland mana values in buckets 0,1,2,3,4,5,6,7+, plus `averageCmc` (nonland, 2 dp) and `landCount` |

"descendants(x)" means x plus every tag reachable through `child_ids` in `oracle_tags` (the hierarchy is a DAG, so traversal is cycle-safe). The root slugs live in a single config file so tuning happens in one place. After every rule runs, `app/src/analysis/data/category-overrides.json` removes named cards from specific categories where the tags are wrong (for example Path to Exile from Ramp). Spec 003 is the detailed source for these rules.

**SPEED (0–10, one decimal).** How fast the deck develops and acts.
```
curve     = clamp((4.2 - averageCmc) / 2.2, 0, 1) * 4     # avg 2.0 → 4, avg ≥4.2 → 0
fastMana  = min(fastManaCount, 6) / 6 * 3
ramp      = min(rampCount, 15) / 15 * 2
tutors    = min(tutorCount, 6) / 6 * 1
SPEED     = curve + fastMana + ramp + tutors
```

**POWER (0–10, one decimal).** How strong and inevitable the deck is.
```
gameChangers = min(gcCount, 8) / 8 * 3.5
tutors       = min(tutorCount, 8) / 8 * 2
interaction  = min(interactionCount, 20) / 20 * 1.5
draw         = min(drawCount, 15) / 15 * 1
combos       = min(twoCardComboCount, 3) / 3 * 2      # 0 until slice 4; reported as "not checked"
POWER        = sum
```
Until slice 4, POWER is capped at 8.0 and is **not rescaled**. The UI shows "combos not checked". When slice 4 fills the combo term, `scoringVersion` stays 1, because the formula doesn't change and only an input becomes available.

**Sanity anchors.**

| Deck type | Power | Speed |
|---|---|---|
| Typical precon (0 GC, 2 tutors, 1 fast mana, 8 ramp, 10 interaction, 10 draw, avg 3.4) | about 1.9 | about 3.2 |
| Bracket-3 upgrade (3 GC) | about 4 | |
| cEDH | about 9+ | about 10 |

The response returns every term separately (`breakdown`) along with `scoringVersion: 1`.

**Estimated bracket** (WotC Commander Brackets). The deck list sets a floor, not a verdict. Intent can't be read from a list, so we never infer bracket 1 or 5.
- **Floor 4:** more than 3 Game Changers, any mass land denial, or any 2-card combo (slice 4).
- **Floor 3:** 1–3 Game Changers, or 2 or more extra-turn cards.
- **Floor 2** otherwise.
- The response includes `reasons[]` naming the cards behind each trigger.

## Public API (app)

Everything is JSON under `/api`, validated at the boundary with Fastify JSON schemas.
- `GET /api/health` returns `200 {status:"ok", cardData:{ready, updatedAt}}`, or 503 while the card data isn't ready. From slice 3 it also reports `tagData`, and both health and analyze return 503 until card **and** tag data are loaded, since scores without tags would be silently wrong (spec 003).
- `POST /api/analyze` takes `{decks:[{name?, source}]}` with 1–4 decks. `source` is `{type:"text", text}`, `{type:"archidekt", url}`, or `{type:"moxfield", url}` (both slice 6; Moxfield always returns `MOXFIELD_PASTE_REQUIRED`).
  - Returns `200 {cardDataUpdatedAt, scoringVersion, decks:[DeckResult]}`.
  - Errors are reported per deck and never fail the whole request. Full shape is in 001.
- `POST /api/simulations` (slice 8) takes `{decks:[…same as analyze…], games?}` (`games` default 6, 1–30) and returns `202 {id, status:"queued"}` with a `Location` header.
  - Returns 422 if fewer than 2 decks are submitted or **any** submitted deck fails the simulation deck gate (below), with the per-deck blockers in the body. The app never silently drops a deck from the pod.
  - Returns 503 with `Retry-After` if the queue is full.
- `GET /api/simulations/:id` returns `200 {id, status: queued|running|succeeded|failed, queuePosition?, progress?: {gamesCompleted, gamesRequested}, createdAt, startedAt?, finishedAt?, result?, error?}`, or 404. `progress` is present while running and updates as each `Game Result` line streams in.
  - `result` includes `{gamesRequested, gamesCompleted, timeouts, draws, forgeVersion, perDeck:[{index, name, wins, winRate, avgWinTurn}], avgGameTurns, avgGameMs}`.
  - `avgWinTurn` is the number of the winner's own turns at game end, averaged over that deck's wins.
- **Auth seam.** Both simulation routes run a `authorizeSimulation(request)` preHandler that allows everything today. Jobs store `ownerId: null` so per-user scoping can be added later without changing the routes. Job IDs are `crypto.randomUUID()`.
- **Job store.** In memory, FIFO, concurrency 1, at most 10 queued jobs. Finished jobs expire after 1 h. All jobs are lost on restart, which is documented.
- **MCP-readiness.** Route handlers only validate and translate. The work lives in `analyzeDecks(input)` and `simulations.create/get`, which take and return plain data.

## Simulation deck gate (slices 2b and 8)

Requirement: **Card Advantage rejects malformed decks before running Forge.** Forge itself won't (see the traps above), so the rule has three layers. Each one catches what the previous can't.

1. **App gate, before a job is queued (slice 8).** A deck is simulatable only if slice-1 validation gave it `status:"ok"` **and** it has no `UNKNOWN_CARDS` warning (zero unresolved names). Other warnings (`NOT_SINGLETON`, `BANNED`, `OUTSIDE_COLOR_IDENTITY`, `INVALID_COMMANDER`) don't block.
   - One pure function, `simulationBlockers(deckResult) → {code, message, cards?}[]` in `app/src/simulations/`, is the only place the rule lives. Codes: `DECK_INVALID` ("Fix the errors in this deck before simulating.") and `UNKNOWN_CARDS` ("Forge can't play cards we couldn't identify: <names>. Fix or remove them to simulate.").
   - From slice 8, each `DeckResult` from `/api/analyze` carries `simulationBlockers` (empty means eligible). Analysis is still shown for such decks with their warnings. Slice 9 disables "Simulate games" and shows each blocked deck's messages next to it.
   - `POST /api/simulations` re-runs the same validation server-side and returns 422 `{error:"DECKS_NOT_SIMULATABLE", decks:[{index, name, blockers}]}` if any deck is blocked. The client is never trusted.
2. **Forge-unsupported cards, at sim start (forge-service, slice 2b).** Scryfall can know cards Forge doesn't implement yet (for example a set released after the pin). We catch this with Forge's own resolution rather than a preflight:
   - `forge-service` watches stdout and stderr line by line for a fixed list of fatal markers: `An unsupported card was requested` and `Could not load deck`.
   - On the first marker it waits 1 s so all deck-load warnings arrive, then kills the process tree and ends the response with `aborted: {lines}` (matching lines, at most 100). These warnings print during deck load, so a bad job fails about 6 s in instead of after every game.
   - The app's parser turns this into the job error `FORGE_UNSUPPORTED_CARDS`, with the card names taken from `requested: "<name>"`, mapped to the deck(s) containing them. The message tells the user Forge can't simulate those cards yet. Analysis is unaffected.
   - **Why not a preflight against Forge's card list:** it would need a new endpoint or a shipped list in the Forge image, plus a Scryfall-to-Forge name mapping (DFC faces, accents, Alchemy and Un-cards) that could go wrong in either direction. Watching for Forge's own warning costs one job's ~6 s load, adds no mapping, and stays correct across Forge bumps. The marker strings sit in one constant, and contract tests cover them.
3. **Parser, as belt and braces (`parseSimLog`, slice 2b).** The job fails with a typed error and **no partial result** if any of these hold:
   - `Could not load deck` appears anywhere, or any game has `Game Outcome: Turn 0` or `kept a hand of 0 cards` → `DECK_LOAD_FAILED`. A Turn 0 game means a deck loaded empty, so its result is never counted.
   - `aborted` is set, or `An unsupported card was requested` appears in `stderrTail` → `FORGE_UNSUPPORTED_CARDS`.
   - The run hit the kill budget (`timedOut`) → `FORGE_TIMEOUT`.
   - The number of `^Game Result:` lines ≠ `games` → `GAME_COUNT_MISMATCH`.

   A game with the timeout marker (see traps) is parsed as `outcome:"timeout"` with no winner. It counts in `timeouts` and never in wins or win-turn averages.

## Internal API: app → forge-service (contract v1)

The base URL comes from `FORGE_URL` (default `http://forge-service:8080`).
- `GET /healthz` returns `200 {"status":"ok","forgeVersion":"2.0.16"}`. The version is read from the image at build time.
- `POST /v1/matches` runs one match and **streams** its output until the run ends. Request:
  ```
  { "decks": [ {"dck": "Forge .dck text ≤64KB"} ],  // 2–4; the deck name lives in the .dck [metadata]
    "games": 1–50, "gameClockSeconds": 30–900, "seed": integer (optional) }
  ```
  Behavior:
  1. Write the decks into a fresh temp dir as `deck1.dck…deckN.dck`.
  2. Spawn (no shell) `java -Xmx2g -XX:+DisableExplicitGC -jar <forge jar> sim -D <tmp> -d deck1.dck … deckN.dck -f Commander -n <games> -c <clock> [-s seed]` with cwd set to the Forge home and `HOME` set to a writable dir. The spike confirmed this form: bare file names with `-D`. Absolute `-d` paths without `-D` fail to load.
  3. Fail fast on the fatal markers described in the simulation deck gate (layer 2).
  4. Kill the whole process tree once `120 + games × clock + 60` seconds pass, or when the caller disconnects.
  5. Delete the temp dir in every case.

  Response 200, `Content-Type: application/x-ndjson`, one JSON object per line:
  ```
  {"type":"stdout","data":"<raw chunk>"}          // repeated as Forge writes; total capped at 32 MB
  {"type":"end","forgeVersion","exitCode","timedOut": bool,"aborted": null | {"lines": string[]},
   "durationMs","stdoutTruncated": bool,"stderrTail": string (last 64 KB)}   // always last
  ```
  The runner doesn't parse stdout. It only forwards it and watches for the fatal markers. The app reassembles stdout, counts `^Game Result:` lines for job progress, and parses the whole text once the `end` line arrives. A stream that closes without `end` is a failed run. Streaming replaces one-game-per-call progress, which would repeat the ~5.5 s load for every game (about 22% overhead per pod game).

  Errors (sent before any streaming starts):
  - 400: invalid body, with a reason.
  - 503: a run is already in progress (single-flight), returned with `Retry-After: 30`.
  - 500: the process couldn't be started.

  A Forge-level failure, such as a deck that won't load, is still a **200** stream. The TS parser decides what happened.
- **`app/src/forge/` (TS) owns:**
  - `toDck(deck)` writes `[metadata] Name=…`, `[Commander]`, and `[Main]` with `qty Name` lines, front-face names for DFCs.
  - `parseSimLog({stdout, stderrTail, aborted, timedOut}, playerCount, games)` returns per-game `{outcome: "win"|"draw"|"timeout", winnerSlot?, totalTurns, winnerTurns?, durationMs}`, or one typed error from the simulation deck gate (layer 3): `DECK_LOAD_FAILED`, `FORGE_UNSUPPORTED_CARDS` (with `cards`), `FORGE_TIMEOUT`, or `GAME_COUNT_MISMATCH`.
  - An HTTP client that uses `node:http` with no default timeout, since `fetch` (undici) has a 300 s default header timeout that long runs exceed. It reads the NDJSON stream, reports a progress callback per `Game Result` line, and applies the same kill budget as an overall deadline.

## Data flow
1. **Analyze.** Browser sends `POST /api/analyze`. The app resolves each source to text or a card list, parses, resolves names against the in-memory card index, validates, analyzes, scores, and (slice 4+) asks Spellbook for combos. The response comes back in well under 1 s, plus up to one Spellbook round-trip.
2. **Simulate.** Browser sends `POST /api/simulations`. The app re-validates and applies the simulation deck gate (422 on any blocked deck), then returns 202 with an id. The queue worker runs `toDck` on each deck, calls forge-service `POST /v1/matches`, updates `progress` as `Game Result` lines stream in, then runs `parseSimLog` and aggregation, and stores the result (or the typed error) on the job. The browser polls `GET /api/simulations/:id` every 3 s until the job is terminal.

## Forge upgrade safety
1. **Pin.** `forge-service/Dockerfile` has `ARG FORGE_VERSION=2.0.16` and `ARG FORGE_SHA256=feb1338c2f4a8c62e9289b6270caa7fcc38f2441d5ec4d7cff237c2c1a3b15d0`, the digest of `forge-installer-2.0.16.tar.bz2` from the GitHub API. The build downloads from `https://github.com/Card-Forge/forge/releases/download/forge-${V}/forge-installer-${V}.tar.bz2`, verifies with `sha256sum -c`, and extracts. The build fails on a checksum mismatch. These two lines are the only place the version lives.
2. **Boundary.** Our own contract v1, described above. Only `app/src/forge/` and `forge-service/` know about Forge.
3. **Contract tests** live in `app/test/contract/` and run with `npm run test:contract`, which requires `FORGE_URL`.
   - Golden decks are 4 committed plaintext lists in `app/test/contract/golden/`: a precon-level list in each of 4 color identities, using only long-printed cards.
   - Tests:
     - `/healthz` reports the version.
     - Each golden deck loads (no `DECK_LOAD_FAILED`).
     - A 2-deck match with `games=2, seed=42, clock=300` yields exactly 2 parsed games.
     - A 4-deck pod with `games=1` yields 1 parsed game.
     - Every game has a valid outcome, `winnerSlot` within 1..N, and `totalTurns ≥ 1`.
     - At least one game across the suite is decisive.
     - A golden deck with one card replaced by an invented name fails with `FORGE_UNSUPPORTED_CARDS` naming that card, well before the first game would finish.
     - A malformed `.dck` (sent directly to forge-service, bypassing `toDck`) fails with `DECK_LOAD_FAILED`, never a result.
   - Captured stdout from the pinned version is also committed as a parser fixture.
4. **Bump bot.** `.github/workflows/forge-bump.yml` runs weekly and on `workflow_dispatch`.
   1. Get the latest non-prerelease tag matching `^forge-\d+\.\d+\.\d+$` (this skips `daily-snapshots`).
   2. If it's newer than the pin, update both ARGs from the asset's `digest`.
   3. `docker compose build forge-service`, start it, and run the contract tests. The job times out after 60 min.
   4. **Only if they pass**, push the branch `bot/forge-<v>` and open a PR linking the release notes.
   5. On failure, the run is red and nothing is opened.

   This requires `contents: write` and `pull-requests: write`, plus the repo setting "Allow GitHub Actions to create pull requests". PRs opened with `GITHUB_TOKEN` don't trigger other workflows. That's acceptable, since the contract tests already ran in this job.

## Repo layout
```
docker-compose.yml
app/                 package.json, tsconfig.json, Dockerfile
  src/server.ts      Fastify bootstrap
  src/api/           route handlers (thin)
  src/cards/         Scryfall bulk download, card index, name normalization
  src/decks/         text parser, validation, (later) archidekt.ts and Moxfield URL detection
  src/analysis/      stats, categories, scoring, bracket, data/*.json
  src/combos/        Commander Spellbook client (slice 4)
  src/forge/         toDck, parseSimLog, forge client (the adapter boundary, TS side)
  src/simulations/   job queue + aggregation (slice 8)
  public/            static web UI (slice 5)
  test/              unit tests + fixtures; test/contract/ (needs forge-service)
forge-service/       Dockerfile, package.json, tsconfig.json (TS runner, no runtime deps)
  src/server.ts      node:http server: /healthz, /v1/matches
  src/runner.ts      temp dir, spawn java sim, kill budget, output capture
  src/config.ts      env config, read once at startup
  test/              runner tests with a fake process (no Forge needed)
  spike/             spike script, .dck decks, captured logs (spec 002)
.github/workflows/   ci.yml, forge-bump.yml
docs/specs/, docs/design.md
```

## Docker Compose layout
- `app`: built from `./app`, listening on `127.0.0.1:3000:3000`. It mounts the volume `card-data:/data/cards`, joins the networks `default` (egress for Scryfall, Spellbook, and Archidekt) and `forge-net`, and sets `FORGE_URL=http://forge-service:8080`.
- `forge-service` (from slice 2b): built from `./forge-service`, with **no published ports**. It joins only `forge-net` (`internal: true`, no egress), with `mem_limit: 3g` and a healthcheck on `/healthz`. The image contains Node 22, a Temurin 21 JRE, and Forge, and is about 1.2 GB (1.16 GB measured by the spike). It runs as the non-root `node` user. Docker Desktop needs at least 6 GB of memory.

## Licensing note (not legal advice)
- Forge is GPL-3.0. We run the **unmodified** release as a separate program over a CLI. Our TS runner only spawns it as a subprocess and never links Forge code, so the app and the runner aren't derivative works and can carry any license. The project's own license and repo visibility are still undecided.
- Anyone **distributing** the forge-service image, for example by pushing it to a public registry, distributes Forge binaries and the Temurin JRE (GPLv2 with Classpath Exception). GPL obligations then apply to those components: include their licenses and offer the corresponding source. Linking to the exact Forge release tag's source and the Temurin source is the usual practice. Building the image locally from the Dockerfile distributes nothing.
- Hosting as a network service doesn't trigger source obligations under GPLv3, since it isn't AGPL.
- Embedding Forge's Java API would likely pull the adapter under the GPL. That's another reason for the CLI.
- Card data comes from Scryfall, with attribution in the UI footer. The UI also carries a WotC Fan Content Policy notice: "Unofficial Fan Content…".

## Slices (each ≤ ~400 changed lines; tests may push slightly over)

**PR policy: one isolated PR per slice, always based on `main`. No stacked PRs.** A slice that depends on another starts only after that slice's PR has merged. Slices with no dependency between them (and no overlapping files) may be built in parallel, each in its own PR off `main`.

1. **App skeleton, card data, and text import** (spec 001). Covers compose with app only, CI, the Scryfall `oracle_cards` index, the paste-text parser, validation, and `POST /api/analyze` with Game Changers, curve, and avg CMC. If it runs long, split it into 1a (skeleton, card data, health) and 1b (import and analyze).
2. **Forge spike and forge-service.** This slice can run **in parallel with 1** because it touches only `forge-service/`.
   - **2a** (spec 002, PR #2): Dockerfile pinning 2.0.16 and the go/no-go spike. **Verdict: GO-POD** (results in `docs/specs/002-forge-spike-results.md`).
   - **2a.2** (spec 002 section D, two PRs in order): **2a.2a** the process runner module (`runner.ts`: temp dir, spawn, kill budget, fatal-marker fail-fast, output caps) plus the forge-service CI job; **2a.2b** the `node:http` server (`/healthz`, streaming `/v1/matches`, validation, single-flight, shutdown) and the Dockerfile runner stage. Both are tested with a fake process.
   - **2b** (after 1 and 2a.2 merge): compose wiring, `app/src/forge/` (`toDck`, `parseSimLog` with every layer-3 rule of the simulation deck gate, the NDJSON client), golden decks, contract tests, and a re-measurement of per-game time with the golden decks.
3. **Category analysis and scoring** (spec 003, sub-slices 3a → 3b → 3c, each merged before the next starts): `oracle_tags` ingest, the categories, POWER, SPEED, breakdown, and estimated bracket.
4. **Commander Spellbook combos:** the combo term in POWER and the bracket floor.
5. **Web UI:** 1–4 paste boxes, per-deck results with "cards that drove this score", and an accessible SVG scatter (x = speed, y = power) with a data-table equivalent, following `docs/design.md` (neutral palette and tokens as defined there).
6. **Archidekt URL import and Moxfield detection.** Archidekt is fetched. Moxfield URLs get `MOXFIELD_PASTE_REQUIRED` with no network call.
7. *(Folded into slice 6. The number is kept so later slice numbers stay stable.)*
8. **Simulation jobs API** (after 2b): queue, auth seam, aggregation, the 202/poll endpoints with `progress`, and layer 1 of the simulation deck gate (`simulationBlockers` on analyze results, 422 on create).
9. **Simulation UI:** the "Simulate games" button (disabled with per-deck reasons when any deck has blockers), status polling with progress, and the results table.
10. **Forge bump bot and contract-test CI job.**

**Future, not planned:** MCP server (wrapping `analyzeDecks` and simulations), accounts and gating of simulation behind `authorizeSimulation`, remote hosting and durable job storage, and score calibration.

## Risks
- **Commander sim runtime with real decks.** The spike measured about 25 s per pod game, but with land-heavy decks written from memory. Tuned decks may run slower. 2b re-measures with the golden decks. If the mean per-game time rises far enough that a 6-game job exceeds about 10 min, the defaults go back to the user.
- **Cards Forge doesn't implement.** Forge silently drops them (spike R7). Handled by the simulation deck gate, layer 2: the job fails fast and names the cards.
- **Tag drift.** Tagger tags are community-edited. Category unit tests pin expected cards, and failures surface on the daily data refresh only in production, not in tests, because tests use fixtures.

## Decisions (accepted 2026-11-28)
- `forge-service` is TypeScript/Node in the Forge image. The user maintains zero Java.
- Simulations run one 4-player Commander pod by default, with 6 games per job (max 30) and a 300 s clock per game. The kill budget is `120 + games × clock + 60` s. **Confirmed by the 002 spike (GO-POD).** The slowest game took 55 s, so the 300 s clock leaves more than 5× headroom.
- Job progress comes from streaming `Game Result` lines within one Forge call, not from one game per call.
- Card Advantage rejects malformed decks before running Forge, through the three-layer simulation deck gate.
- Slice 3: POWER stays capped at 8.0 until slice 4 (no rescale); `scoringVersion` stays 1 when slice 4 fills the combo term; analysis returns 503 until tag data is loaded; the tag-level tutor exclusion, the two card-draw roots, and the `counterspells` category are accepted (spec 003).
- PRs are isolated and based on `main`. No stacked PRs.
- Decks that aren't exactly 100 cards are rejected (`WRONG_DECK_SIZE`). Singleton, color identity, and banned cards are warnings.
- Moxfield is never called. Its URLs get paste instructions.
- No calibration decks yet, so score calibration stays future work.
- Design: the neutral look and palette in `docs/design.md`.
- A blocked deck means no simulation runs at all: `POST /api/simulations` refuses the whole request with 422 `DECKS_NOT_SIMULATABLE` and per-deck reasons. Dropping a deck would silently change the pod.
- A Turn 0 game fails the whole job (`DECK_LOAD_FAILED`). It means a deck loaded empty, so the other games are bogus too.
- No memory of Forge-rejected cards across jobs. The job already fails in about 6 s, and remembering would need state across restarts.

## Open questions
- Project license and repo visibility (affects only the distribution notes above).
