# 005 — Web UI: paste, analyze, compare

## Goal
Give the user a first testable product: one page where they paste 1–4 Commander decklists, press Analyze, and see a speed-vs-power scatter plot, a summary table, and one deck result card per deck that explains each score with its cards. It follows `docs/design.md` and uses `POST /api/analyze` as it is on `origin/main` (slices 1, 3a, 3b, and 3c are merged).

## Out of scope
- URL import and the URL/Paste source toggle (slice 6). The deck input card shows only the paste textarea.
- Simulation UI, including any placeholder "Simulate games" button (slices 8/9; slice 9 adds it).
- Deck name inputs. The UI sends no `name` and ignores the response `name` (see B6).
- Add/remove deck buttons and the "Up to 4 decks" text. The page has four fixed deck boxes.
- A separate chart data table ("Show data table") and a full side-by-side deck-comparison table. The summary table is the chart's text alternative; categories and mana curve live in each deck result card.
- Moving, nudging, or jittering chart points.
- Persisting pasted text, a theme toggle (the CSS still honors `[data-theme]`), chart tooltips, mana symbols, card images, distance metrics.
- Frameworks, bundlers, `@fastify/static`, chart libraries, jsdom. **No new dependencies.**

## Decisions

**2026-11-29 (accepted by the user):**
1. **Chart overlap:** points are always drawn at their exact positions. Colliding labels stack with leader lines, and overlapping points get a visible overlap note plus screen-reader text (D17–D18). The designer's proposal to draw overlapping points side by side is rejected.
2. **Results layout follows `docs/design.md`:** scatter plot, then the summary table (also the chart's text alternative), then one deck result card per deck in the design guide's fixed section order. Names used here match the guide: summary table, deck result card, score breakdown, card lists.
3. **Four fixed deck boxes.** The box number is the deck's identity everywhere.
4. **Slice order:** 5a page, input, and summary-level results (shipped as 5a.1 page shell and 5a.2 input and summary-level results, to keep PRs under ~400 lines); 5b scatter plot and summary table; 5c score breakdowns, bracket reasons, Game Changers, categories, and mana curve.
5. **Power is shown "/ 10"** with the note "Combos not checked: up to 2 more points." No rescaling.
6. **Color identity** is shown as letter tags (W U B R G, or C) with visually hidden full names.
7. **No "Simulate games" placeholder** until slice 9.
8. **Frontend is plain JS with JSDoc**, type-checked by `tsc` with no build step (fallback in Touch points). Warnings use the design guide's neutral notice (ⓘ, `--color-border-strong` left border, `--space-3` left padding, no background or radius), with no new token.

**Technical decisions:**

| Topic | Decision | Why |
|---|---|---|
| Frontend | Plain browser ES modules (`.js`) with JSDoc types and `// @ts-check`, type-checked by the existing `tsc` (no emit). | The file you edit is the file served. Tests and Docker need no build step. Response types come from the server code. |
| Rendering | Pure functions return HTML strings through one auto-escaping `html` tagged template. Only `main.js` touches the DOM. | Testable in vitest's Node environment without jsdom. Escaping in one place is the XSS control. |
| Static serving | A small Fastify route module that lists `app/public/` once at startup and registers one exact `GET` route per `.html`/`.css`/`.js` file, plus `GET /`. | About 30 lines, no dependency, no path parameters, so no path traversal. |
| Chart and bars | Hand-built inline SVG from pure functions. Score bars and mana-curve bars are SVG too, because the CSP forbids `style=` attributes. | Small, testable as strings, CSP-safe. |
| Files | Flat in `app/public/`. `tokens.css` is the only file with raw visual values. | Flat routes and relative imports. |

## Behavior

### A. Serving and page shell (5a.1)
1. `app/src/api/web.ts` exports `webRoutes(app)`, registered in `buildApp`. It resolves `app/public/` from its own module URL (`../../public/`), so it works from `src/` under vitest and from `dist/` in production.
   - At registration it reads the directory listing once and registers `GET /<file>` for each `.html`, `.css`, or `.js` file, plus `GET /` for `index.html`. Other files and subfolders are never served.
   - Each response reads the file from disk (edits need no restart; new files do).
   - `Content-Type`: `text/html; charset=utf-8`, `text/css; charset=utf-8`, `text/javascript; charset=utf-8`.
   - Every static response sets `Cache-Control: no-cache` and `X-Content-Type-Options: nosniff`.
   - HTML responses also set `Content-Security-Policy: default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'` and `Referrer-Policy: no-referrer`. So the page has **no inline `<script>`, no `<style>`, and no `style="…"` attributes**, including in SVG.
   - HEAD works through Fastify's default HEAD routes. Unknown paths keep Fastify's default 404. `/api/*` is unchanged.
2. `app/public/index.html` contains:
   - `lang="en"`, a viewport meta tag, `<meta name="color-scheme" content="light dark">`, the title "Card Advantage", `tokens.css` then `app.css`, and `<script type="module" src="/main.js">`.
   - One `<h1>` "Card Advantage" and the muted empty-state sentence "Add 1–4 decklists to compare their power level."
   - A `<form novalidate>` under `<h2>Decks</h2>` with four deck input cards, "Deck 1" to "Deck 4", in a 2-column grid from 768px. Each card has a 1px `--color-border` border with the left side overridden by a 4px deck-color border; a header with the marker (● ■ ▲ ◆ in the deck color, `aria-hidden="true"`) and "Deck N"; a `<textarea>` in `--font-mono`, 8 rows, vertically resizable, no `name` attribute, with a visible `<label>` "Deck N decklist" and the helper "One card per line, e.g. `1 Sol Ring`" linked by `aria-describedby`.
   - One primary "Analyze" button and a form-level error slot.
   - A `role="status"` region, a results region (`<h2 tabindex="-1">Results</h2>`, hidden until the first submit), and a footer.
   - Footer text: "Card data from Scryfall. Card Advantage is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC."
3. `app/public/tokens.css` defines every token in `docs/design.md`. `:root` sets `color-scheme: light dark`, and each themed token is a single `light-dark(<light>, <dark>)` value (dark `--shadow-1` color is `transparent`). There are no separate dark blocks and no `prefers-color-scheme` queries. `[data-theme="light"]` and `[data-theme="dark"]` on `<html>` set only `color-scheme: light` / `color-scheme: dark`. It also includes `--color-accent-hover` and the reduced-motion durations. `app.css` uses only `var(--token)`, is mobile first, and includes a `.visually-hidden` utility (its `1px` width/height is an allowed literal).
4. `app/Dockerfile`'s final stage copies `public/` to `/app/public`.
4a. **5a.1 on its own:** the page loads with the four boxes, styles, and footer, and no console or CSP errors. `main.js` exists (so the module script doesn't 404) but wires nothing; pressing Analyze does the browser's default form submit back to `/`, which only reloads the page (textareas have no `name`, so nothing goes in the URL). 5a.2 replaces this with B5–B10.

### B. Input and submission (5a.2)
5. **Submit.** "Analyze" collects the boxes with non-whitespace text, in box order, and sends `POST /api/analyze` with `{decks:[{source:{type:"text", text}}]}`. Text is sent exactly as pasted.
6. **Slot mapping.** The UI keeps the submitted box numbers as `slots`. Response `decks[i]` belongs to box `slots[i]`. Everywhere in the results, a deck is "Deck {slot}" with color, shape, and class `deck-{slot}`. The response `name` is never shown.
7. **Client validation (submit only).** If every box is blank, nothing is sent. The form-level error shows ⚠ "Paste at least one decklist." in `--color-danger`; Deck 1's textarea gets `aria-invalid="true"` (border `--color-danger`) and the error's id added to its `aria-describedby` after the helper id; focus moves there. It clears on the next valid submit. All other validation is the server's (per-deck errors in the 200).
8. **Busy state.** While a request is in flight:
   - The button keeps its width, reads "Analyzing…", and has `aria-disabled="true"` while staying focusable. Further submits are ignored.
   - **State guard:** the pure `nextState(state, event)` in `state.js` decides every transition, and `main.js` only applies its result. `state` is `{busy: boolean, hasResults: boolean}`; `event` is `"submit"`, `"success"`, or `"failure"`. It returns `{state, send, view}`:
     - `submit` while not busy: `send: true`, `busy: true`, `view` `"skeleton"` if `!hasResults`, else `"previous"`.
     - `submit` while busy: `send: false`, state unchanged (this is what makes a double-click send one request).
     - `success`: `busy: false`, `hasResults: true`, `view: "results"`.
     - `failure`: `busy: false`, `hasResults` unchanged, `view: "results"` if `hasResults`, else `"empty"`.
     - "Try again" is a `submit` event.
   - The status region reads "Analyzing decks…".
   - First run (no previous results): the results area shows a skeleton, `--color-border` blocks roughly the size of the real content, with no shimmer.
   - Re-run: no skeleton. Previous results stay visible under a muted "Previous results" label directly below the Results `<h2>`, and the results region gets `aria-busy="true"`. The results themselves are not faded (no opacity or color change).
   - The request times out after 30 s (`AbortSignal.timeout`).
9. **Success (200).** Results are replaced, the "Previous results" label and `aria-busy` are removed, the status reads "Analysis complete.", and focus moves to the Results `<h2>`.
10. **Failures.** Previous results are kept (the skeleton, the "Previous results" label, and `aria-busy` are removed) and the status is cleared. A page-level error banner (⚠, `--color-danger-bg`, 4px `--color-danger` left border, `tabindex="-1"`) appears inside the Results section, directly under the Results `<h2>` and before the results body (skeleton or previous results), with a message and a secondary "Try again" button that resubmits. Focus moves to the banner. Messages come from the pure `failureMessage({status?, body?, error?})`:

    | Case | Message |
    |---|---|
    | 503 `CARD_DATA_UNAVAILABLE` | "Card data is still loading. Try again in a few seconds." |
    | 413 | "That's too much text. Each list can be up to 20,000 characters, and all lists together must stay under about 128 KB." |
    | 400 | "The app couldn't read this request. Reload the page and try again." |
    | other 4xx/5xx, non-JSON body, 200 without `decks`, or `decks.length !== slots.length` | "Something went wrong on the server. Try again." |
    | network error | "Couldn't reach Card Advantage. Check that the app is running, then try again." |
    | timeout | "The server took too long to answer. Try again." |

    Raw server strings and status codes are never shown.

### C. Deck result cards, summary level (5a.2)
11. Results show one deck result card per submitted deck, in slot order, one column below 768px and two from 768px. Each card is an `<article>` with `aria-labelledby` pointing at its title, the `<h3>` "Deck N". Every section heading inside the card is an `<h4>`. Cards use the input card styling (surface, `--radius-md`, `--shadow-1`, 1px `--color-border` border, 4px deck-color left border). Long user text (commander and card names, error and warning messages) wraps with `overflow-wrap: anywhere`, so it never widens the card or the page.
12. **Header** (every deck): marker plus "Deck N" as the card's `<h3>` title (the target of the article's `aria-labelledby`). For `ok` decks also the commander name(s) from `deck.commanders`, joined with " + ", and the color identity as letter tags in WUBRG order (`C` when empty), each tag `--font-mono`, `--radius-sm`, `--color-border-strong` border, no mana colors, with a `.visually-hidden` full name ("White", "Colorless").
13. **Error deck** (`status:"error"`): the header (marker and "Deck N" only), then the error banner pattern with the `<h4>` "Couldn't analyze" (one ⚠, `aria-hidden`, in the heading only). The banner lists each `errors[].message` as a plain list item with no icon per item, plus a card list (C16) for any error with `cards`. Then come the deck's warnings, if any, as in C14. Bracket, scores, and placeholders are not shown.
14. **Warnings** (any deck with warnings, including error decks, where they come after the banner): a "Warnings" `<h4>` section. Each warning is a notice: 4px `--color-border-strong` left border, `--space-3` left padding, no background, no radius, ⓘ (`aria-hidden`), and the message, plus a card list for `cards`. Neutral text color, no danger color. Warnings never hide results.
15. **Headline sections** (`ok`), in this order:
    - **Bracket:** the section's `<h4>` is "Bracket {value}" with the `.headline` class (`--text-lg`, semibold, `tabular-nums`), with the muted label "Estimated minimum" beneath it. If `notChecked` includes `"combos"`, add the muted line "Combos not checked, so this could be higher." That is the only not-checked note; raw `notChecked` keys are never shown. No status color.
    - **Power:** the `<h4>` heading line "Power 4.1 / 10" with the `.headline` class (always one decimal) and id `deck-{slot}-power`. If the `combos` term is `not_checked`, add the muted note "Combos not checked: up to 2 more points."
    - **Speed:** the `<h4>` heading line "Speed 3.2 / 10" with the `.headline` class and id `deck-{slot}-speed`.
16. **Card lists** (shared helper `cardList(cards)`, used from 5a.2 on): a `<details>` collapsed by default whose `<summary>` is "N card(s)" (44px target). Expanded: one card per line, `--text-sm`, API order; past 10 cards the list uses `columns: var(--size-list-column)`. Never truncated. An empty list renders nothing.

### D. Scatter plot and summary table (5b)
Layout: chart panel then summary table, side by side from 1024px, above the deck result cards.

17. **Chart panel:** `<figure>` with `<figcaption>` "Speed vs power. Up and right is stronger." and an inline SVG from the pure `renderChart(results)`, where results are `[{slot, status, speed?, power?}]`.
    - **Geometry:** square `viewBox`, `width="100%"`, CSS max width `var(--size-chart-max)`. Plot area maps 0–10 on both axes (x Speed, y Power, y up). Geometry numbers are named constants in `chart.js`; colors and fonts come from CSS classes only.
    - **Axes:** ticks and gridlines at 0, 2, 4, 6, 8, 10; axis lines `--color-border-strong`, gridlines `--color-border`, tick labels `--text-sm` muted, titles "Speed" and "Power" `--text-sm` semibold.
    - **Points:** slot shape (circle, square, triangle, diamond) at about 14px, class `deck-N` (fill `--color-deck-N`), 2px `--color-surface` stroke, drawn slot 1→4, at their exact positions. Values outside 0–10 are clamped to the edge (defensive).
    - **Labels:** "Deck N" right of the point, or left when the point is in the right 20% of the plot.
18. **Label collisions.** The pure `layoutLabels(points)` places labels. Two labels collide when their points are within 1.0 on x **and** 0.6 on y (plot units; constants tunable with the designer). Colliding labels stack vertically in slot order at fixed steps; each moved label gets a 1px `--color-border-strong` leader line to its point. Point coordinates are never changed.
19. **Overlap note.** Points within 0.2 on both axes form an overlap group. Each group gets a visible muted note under the chart, e.g. "Deck 1 and Deck 3 overlap (speed 4.1, power 3.0)." (three or more: "Deck 1, Deck 2, and Deck 4 overlap (…)."), with values from the lowest slot in the group.
20. **Legend:** an HTML list below the chart, in slot order, covering every submitted deck: `ok` decks show the filled marker, "Deck N", and "(speed 6.1, power 7.4)"; error decks show an outlined (unfilled) marker and the muted "Deck N: not plotted (couldn't analyze)".
21. **Chart text alternative:** the SVG has `role="img"` and an `aria-label` like "Speed vs power chart. Deck 1: speed 3.2, power 1.9. Deck 3: speed 6.0, power 7.4." followed by any overlap note text and "Deck 2 is not plotted because it couldn't be analyzed." SVG children are `aria-hidden`; points aren't focusable.
22. **No plottable deck:** the chart panel shows only "No decks to plot. Fix the errors in the decks below." with no `<svg>`. One `ok` deck plots one point.
23. **Summary table:** a `<table>` with `<caption>` "Deck comparison", one row per submitted deck in slot order (`<th scope="row">` with marker and "Deck N"), columns Bracket, Power, Speed, Game Changers.
    - Values: "3", "4.1 / 10", "3.2 / 10", and the `analysis.gameChangers.count` as a plain number. Right-aligned, `tabular-nums`, rows separated by `--color-border`, no zebra.
    - Error deck row: one cell spanning the four value columns, ⚠ "Couldn't analyze" in `--color-danger`.
    - Below 768px it scrolls in its own `overflow-x: auto` container with the first column sticky.

### E. Deck result card details (5c)
Adds sections to `ok` deck result cards, keeping this order: header, warnings, bracket, Power, Speed, Game Changers, categories, mana curve.

24. **Bracket reasons:** under the 5a.2 bracket lines, a list of `reasons[]`, each the `message` then a card list (`--text-sm`). With no reasons: "No Bracket 3 or 4 triggers found."
25. **Score breakdown** under each of the Power and Speed headings: a compact `<table>` with one row per `terms[]` entry in API order, named by its Power or Speed `<h4>` (`aria-labelledby` pointing at that heading's id from C15), with `<th scope="col">` headers Term, Points, Count, Cards.
    - **Term** (`<th scope="row">`): `gameChangers` "Game Changers", `tutors` "Tutors", `interaction` "Interaction", `cardDraw` "Card draw", `combos` "2-card combos", `curve` "Curve", `fastMana` "Fast mana", `ramp` "Ramp". Unknown keys show the key.
    - **Points:** an `aria-hidden` SVG bar (6px tall, `--radius-sm`, track `--color-border`, fill `--color-text-muted`, width `min(points / maxPoints, 1)`) plus the text "2.6 / 3.5" (both one decimal).
    - **Count** (muted): "5 of 8" from `input` and `cap`; above the cap the true count ("11 of 8") with a full bar. Curve: "avg 2.84, full at 2.0", or "—" when `input` is null.
    - **Cards:** the card list (C16) when `cards` is non-empty; empty for Curve and for terms with no cards.
    - **Not checked term** (`status:"not_checked"`): the Points cell shows an empty track with a dashed `--color-border-strong` outline and the muted text "Not checked" (no number); Count and Cards show "—". Never "0 / 2".
    - Under 480px the Count column moves to a second muted line under the term label instead of scrolling.
26. **Game Changers:** the `analysis.gameChangers.count` and its card list.
27. **Categories:** a two-column `<dl>` or table in this fixed order: Tutors, Ramp, Fast mana, Interaction, Counterspells, Board wipes, Card draw, Extra turns, Mass land denial (from `analysis.categories.*`). Counterspells and Board wipes are indented by `--space-4` with the muted prefix "of which". Counts right-aligned, `tabular-nums`. A count above 0 has a card list; 0 is plain text.
28. **Mana curve:** an inline SVG bar chart for buckets 0, 1, 2, 3, 4, 5, 6, 7+ with class `deck-N`, the count above each bar and the bucket below, bars scaled to the deck's largest bucket. `role="img"` and an `aria-label` like "Mana curve: 0 drop 1, 1 drop 8, 2 drop 12, 3 drop 10, 4 drop 7, 5 drop 4, 6 drop 2, 7+ drop 1". Under it: "Avg. mana value 2.84 · 36 lands" (from `averageCmc` and `landCount`; "—" for a null average). All-zero buckets draw no bars but keep labels, counts, and the aria-label.

## Edge cases and errors
- **XSS:** a pasted unknown card name such as `<img src=x onerror=alert(1)>` or `"><script>` appears as literal text in the warning card list. Every interpolated value passes through `html`, which escapes `& < > " '`; only `html` fragments are inserted unescaped. With the CSP, this is the security floor.
- **Whitespace-only boxes** count as blank; four blank boxes trigger B7.
- **Mixed results** (1 `ok`, 1 error): two cards (one an error card), two summary rows (one "Couldn't analyze"), one chart point, a filled and an outlined legend entry, and the not-plotted text in the aria-label.
- **`ok` deck with an `UNKNOWN_CARDS` warning:** scores plus the warning notice with its card list.
- **All-land deck:** `averageCmc` null, so the curve Count shows "—", the curve line reads "Avg. mana value — · N lands", and the mana-curve SVG has no bars.
- **Scores of 0.0 or 10.0** plot on the axis/edge and stay inside the SVG.
- **Identical scores for 2–4 decks:** points coincide exactly (later slots drawn on top, each with its surface outline), labels stack with leader lines, and the overlap note and aria-label name every deck in the group.
- **Count above cap** ("11 of 8"): full bar, true count.
- **Double-click on Analyze** sends one request (B8 state guard).
- **Edits during a slow request:** results reflect what was submitted; edits apply on the next Analyze.
- **Response with fewer or more `decks` than submitted:** generic server message.
- **One box over 20,000 characters:** the server's per-deck `TEXT_TOO_LONG` error on that card. Total body over 128 KB: the 413 message.
- **Path probing:** `GET /../package.json`, `/%2e%2e/package.json`, `/public/index.html`, `/main.ts`, `/.DS_Store`, `/nope.js` all return 404.
- **320px wide and 200% zoom:** no page-level horizontal scroll; only table containers scroll.

## Touch points
- **New (5a.1):** `app/src/api/web.ts`; `app/public/index.html`, `tokens.css`, `app.css` (base, layout, deck input cards, button, footer, `.visually-hidden`, and inline `code { font-family: var(--font-mono); font-size: inherit; }`, never below `--text-sm`, for the input-card helper), `main.js` (empty module); `app/tsconfig.web.json`.
- **Changed (5a.1):** `app/src/app.ts` registers `webRoutes`; `app/Dockerfile` copies `public`; `app/package.json` `typecheck` also runs `tsc -p tsconfig.web.json`; `app/tsconfig.test.json` gets `allowJs` (not `checkJs`) so TS tests can import `public/*.js`.
- **`app/tsconfig.web.json`:** `extends: "./tsconfig.json"` and keeps its `module`/`moduleResolution: NodeNext`, `resolveJsonModule`, and `types: ["node"]`, because the JSDoc `import('../src/analyzeDecks.js')` types pull `src/` (including JSON imports and Node-typed modules) into the program. It adds `rootDir: "."`, `lib: ["ES2023", "DOM"]`, `allowJs`, `checkJs`, `noEmit`, and includes `public/`. A failure caused by these settings is a config bug, not a reason for the fallback below.
- **New (5a.2):** `html.js` (`html` tag, `escapeHtml`), `format.js` (score text, color identity tags, `failureMessage`, request builder), `state.js` (`nextState`), `render.js` (deck result cards, card list, skeleton); `main.js` gets the DOM wiring; `app.css` gets result-card, banner, notice, card-list, tag, and skeleton styles (including `overflow-wrap: anywhere` on card text).
- **New (5b):** `chart.js` (`renderChart`, `layoutLabels`, overlap groups, legend); summary table in `render.js`. **5c** extends `render.js` and `format.js` (term labels and count text). Other file splits are fine as long as only `main.js` touches the DOM.
- **Types:** JSDoc types derive from the server, e.g. `ReturnType<typeof import('../src/analyzeDecks.js').analyzeDecks>[number]`, so drift fails `npm run typecheck` in CI. Pure modules don't reference DOM globals (vitest stays `node`).
- **Reuse:** `/api/analyze` unchanged (`analysis.scores.power|speed` with `terms[]`, `analysis.bracket.{value, reasons, notChecked}`, `analysis.gameChangers`, `analysis.categories`, `analysis.manaCurve`, `averageCmc`, `landCount`); `buildApp(store)` plus `inject()` with `fixtureIndex`, `fixtureTags`, `deckText` from `app/test/helpers.ts`.
- **Callers to keep working:** all of `/api/*` and every existing test.
- **Fallback:** if TypeScript 7's JSDoc support can't handle the `@typedef`/`import()` types, switch to TS sources in `app/web/` emitted by `tsc -p tsconfig.web.json` into gitignored `app/public/`, with a build before tests and in Docker. Raise it with the orchestrator before switching.

## UI
Follows `docs/design.md`: tokens, deck input card, primary CTA busy rules, results layout, summary table, deck result card, score breakdown, card lists, scatter plot, page-level empty/loading/error states, accessibility checklist, Breakpoints.

`docs/design.md` is the visual reference.

## Test plan
Vitest, Node environment, no jsdom. TS tests in `app/test/` import `../public/*.js`.

**5a.1 — server (`web.test.ts`, via `buildApp(store).inject`):**
- A1: `GET /` and `/index.html` return 200 `text/html; charset=utf-8` with CSP, `Referrer-Policy`, `nosniff`, `no-cache`. The `<head>` has `<meta name="color-scheme" content="light dark">`; the body has one `<h1>`, `tokens.css` before `app.css`, `<script type="module" src="/main.js">`, and no inline `<script>` body, `<style>`, or `style=`.
- A1: every `.css`/`.js` file in `public/` returns 200 with the right type and its on-disk body. `HEAD /` returns 200.
- A1/edge: each path-probing URL returns 404; `POST /` returns 404; `GET /api/health` and `POST /api/analyze` unchanged.
- A2: four textareas, each with `<label for>` and an `aria-describedby` helper; footer contains "Scryfall" and "Fan Content Policy".
- A3: `app.css` has no hex, `rgb(`, `hsl(`, `light-dark(`, or `px` literals outside `var()` fallbacks. The exceptions are `0`, percentages, unitless numbers, the `@media` breakpoints `480px`, `768px`, `1024px` (custom properties can't be used in media queries), and `1px` width/height inside the `.visually-hidden` rule. Inline `code` uses `font-family: var(--font-mono)` and `font-size: inherit`. `tokens.css` defines every token named in `docs/design.md`, sets `color-scheme: light dark` on `:root`, contains no `prefers-color-scheme` query, and its `[data-theme]` rules set only `color-scheme`.

**5a.2 — pure functions:**
- `html`/`escapeHtml`: escapes all five characters; nested fragments not double-escaped; arrays joined; `null`/`undefined` empty.
- B5/B6: request builder skips blank and whitespace-only boxes, keeps text verbatim, returns slots (boxes 1 and 3 give `[1,3]` and two decks).
- B7: all blank gives a validation error and no request.
- B10: `failureMessage` returns every table row, including a 200 without `decks` and a length mismatch.
- C12: slot 3 renders "Deck 3" and `deck-3` (not the response name); partners joined with " + "; identity `["W","U","G"]` renders tags W, U, G in order with hidden "White", "Blue", "Green"; empty identity renders `C` with "Colorless"; the card is an `<article>` whose `aria-labelledby` matches the id of its `<h3>` "Deck 3".
- C13: an error deck renders the header, an `<h4>` "Couldn't analyze" with exactly one ⚠, each error message as a list item with no per-item ⚠, a card list for errors with cards, any warnings after the banner, and no "Bracket", "Power", or "Speed" text.
- C14: warnings render under an `<h4>` "Warnings"; each warning renders the ⓘ notice and a card list with "N cards"; no danger class.
- C15: "Bracket 3", "Estimated minimum", and the combos line when `notChecked` has `"combos"` (absent otherwise); "Power 4.0 / 10" for 4; Power note present only when the combos term is `not_checked`; "Speed 3.2 / 10"; Bracket, Power, and Speed headings are `<h4>`s with the `.headline` class, and Power/Speed have ids `deck-{slot}-power` and `deck-{slot}-speed`.
- C16: card list is a closed `<details>` with "1 card"/"12 cards"; all 12 names present; the columns class only above 10; empty list renders nothing.
- B8: `nextState` covers every rule: first submit gives `send: true` and `"skeleton"`; submit with results gives `"previous"`; submit while busy gives `send: false` and an unchanged state; success sets `hasResults` and `"results"`; failure gives `"results"` with previous results and `"empty"` without. The skeleton render has no result cards; the "Previous results" label renders for the `"previous"` view.
- XSS edge case: the payload renders escaped in a warning card list.

**5b — chart and summary table:**
- D17: 0 and 10 map to plot edges, y inverted; out-of-range clamped; 6 ticks per axis; shape and `deck-N` class by slot; no `style=`.
- D18: `layoutLabels` keeps default placement for far points, flips left in the right 20%, stacks colliding labels in slot order with leader lines only on moved labels, and leaves point coordinates exactly equal to the input mapping.
- D19: overlap groups for 2, 3, and 4 identical points with exact note text; no note for points 0.3 apart.
- D20: legend in slot order; error deck shows the outlined marker class and "Deck 2: not plotted (couldn't analyze)".
- D21: aria-label lists every plotted deck, the overlap text, and the not-plotted decks.
- D22: zero `ok` decks give the message and no `<svg>`; one deck gives one point.
- D23: caption "Deck comparison"; one row per submitted deck in slot order with `<th scope="row">`; exact values; error row has one cell with `colspan="4"` and "Couldn't analyze".

**5c — deck result card details:**
- E24: reasons with card lists; the no-reasons text.
- E25: term labels and unknown-key fallback; "2.6 / 3.5" formatting; "5 of 8"; over-cap "11 of 8" with a full bar; curve "avg 2.84, full at 2.0" and "—" for null; not-checked row shows "Not checked", dashed-track class, "—" for Count and Cards, and no "0.0 / 2.0"; card list only when cards are non-empty; each breakdown table's `aria-labelledby` equals `deck-{slot}-power` or `deck-{slot}-speed`, the id of its Power or Speed `<h4>`.
- E26: Game Changers count and card list.
- E27: categories in exact order, "of which" on Counterspells and Board wipes only, 0 as plain text, above 0 as a card list.
- E28: exact curve aria-label; count and bucket labels; avg and land line, including "—"; all-zero deck has no bars.
- Section order in an `ok` card matches E's list.
- **Integration:** a real `/api/analyze` response (fixture index and tags, two `deckText` decks plus one invalid) run through the render functions gives two full cards, one error card, three summary rows, and two chart points.

**Manual browser checklist (each slice's PR description, items tagged for that slice; untagged items apply to every slice):** current Chrome or Firefox, plus Safari.
1. (5a.1) `npm run build && npm start`, open `http://127.0.0.1:3000/`; no console or CSP errors.
2. (5a.2) Paste a valid deck in box 1 and a 99-card deck in box 3, then Analyze. Deck 1 shows results; Deck 3 shows the error banner in its card; labels, colors, and shapes match the boxes everywhere (5b: summary row "Couldn't analyze", outlined legend entry).
3. (5a.2) First Analyze shows the skeleton and "Analyzing decks…"; a re-run shows the muted "Previous results" label with results at full contrast.
4. Keyboard only: Tab order follows visual order and the focus ring is visible everywhere (5a.1). Enter on Analyze submits, every card list opens with Enter/Space, and focus lands on Results after success and on the banner, directly under the Results heading, after failure (5a.2). Buttons and (5a.2) every card-list summary are at least 44px tall at 320px width.
5. VoiceOver: (5a.1) each textarea's label and helper are read; (5a.2) "Analyzing decks…" then "Analysis complete."; color tags read full names; (5b) the chart label is read and the summary table navigates by row and column; (5c) breakdown tables read Term with Points.
6. (5a.2) Stop the server and submit: the network message, previous results kept. Restart with an empty cache and submit: the 503 message.
7. (5b) Paste the same deck in two boxes: points coincide, labels stack with a leader line, the overlap note appears.
8. Light and dark themes (OS setting, and `data-theme` set in devtools) are readable; cards show their 1px border in both themes; native controls and scrollbars follow the theme.
9. At 320px and 200% zoom, no page horizontal scroll; a 200-character unbroken pasted card name wraps inside its card at 320px with no page scroll; (5c) under 480px the Count column moves under the term label.
10. Under reduced motion, nothing animates.
11. (5a.1) Docker (`docker compose up --build`): the page loads at `127.0.0.1:3000`.
12. (5a.2) Double-click Analyze: the Network tab shows one `POST /api/analyze`.

## Slices
Each sub-slice is one PR branched from up-to-date `origin/main` after the previous one merges, about 400 changed lines plus tests.
1. **5a.1: Page shell** (A1–A4a). Static route, `index.html`, `tokens.css`, base `app.css`, four fixed deck boxes, empty `main.js`, `tsconfig.web.json` and typecheck wiring, Dockerfile. On its own: the page loads with the four boxes in a browser and in Docker; Analyze isn't wired yet. Estimate: ~330 lines (web.ts 40, app.ts/Dockerfile/package.json/tsconfig.test.json 8, tsconfig.web.json 12, index.html 80, tokens.css 100, app.css 90; tests extra).
2. **5a.2: Submit and summary-level results** (B5–B10, C11–C16). Request builder, client validation, `nextState` busy guard, skeleton, "Previous results", failure banner and `failureMessage`, deck result cards with header (commanders, color tags), warnings, error banner, card list helper, and the Bracket, Power, and Speed headlines with their notes. On its own: paste decks and see Bracket, Power, and Speed per deck. Estimate: ~385 lines (html.js 20, format.js 70, state.js 25, render.js 120, main.js 80, app.css 70; tests extra). Boundary: 5a.2 adds `html.js`, `format.js`, `state.js`, and `render.js`, fills `main.js`, and touches 5a.1 files only by appending to `app.css`.
3. **5b: Scatter plot and summary table** (D17–D23). Chart, label layout, overlap note, legend, summary table, 1024px side-by-side layout. On its own: the at-a-glance comparison. Estimate: ~330 lines (chart.js 190, summary table 40, CSS 70, wiring 30).
4. **5c: Deck result card details** (E24–E28). Bracket reasons, score breakdown tables, Game Changers, categories, mana curve. Completes "show the why". Estimate: ~380 lines (breakdown 120, categories and Game Changers 50, mana curve 70, bracket reasons 25, CSS 115).

## Open questions
None. Former questions (deck boxes, slice order, JSDoc vs TS, warning styling, Simulate placeholder) are closed by the 2026-11-29 decisions. No dependencies are proposed; `@fastify/static`, chart libraries, and jsdom were considered and rejected.
