# Card Advantage design guide

The app answers one question: "Are these decks at a similar power level?" Every screen should make that comparison quick to read.

## Principles

1. **Comparison first.** Decks sit side by side and use the same layout, order, and units, so differences stand out.
2. **Show the why.** Every score links to the cards that produced it. A number with no explanation is a bug.
3. **Quiet chrome.** Neutral surfaces, one accent color, and deck colors only where they identify a deck. No gradients, no decorative shadows, no animation that doesn't explain a change of state.
4. **Never color alone.** Each deck has a color, a shape, and a label. Each status has an icon or text as well as a color.
5. **Accessible by default.** WCAG 2.2 AA, keyboard first, light and dark themes.

## Tokens

Tokens are CSS custom properties defined once in `app/public/tokens.css`. It's the only file allowed to contain raw color, size, or font values, and it loads before any other stylesheet. Components use `var(--token)` only. If you need a value that isn't here, add a token and update this guide. Don't hard-code it.

Allowed exceptions in other stylesheets: `0`, percentages, unitless multipliers, the breakpoint widths inside `@media` (`480px`, `768px`, `1024px`), because custom properties don't work in media queries, and `1px` width/height inside the `.visually-hidden` utility. SVG geometry (viewBox, positions, bar heights, corner `rx`) is set as attributes from named constants in the rendering modules, since the CSP forbids `style` attributes; SVG colors and fonts still come only from token-backed CSS classes.

### Theme

- Theme follows the OS. `tokens.css` sets `color-scheme: light dark` on `:root` and defines each themed token once as `light-dark(<light>, <dark>)`, using the Light and Dark columns below. There are no separate dark blocks or `prefers-color-scheme` queries.
- A `[data-theme="light"]` or `[data-theme="dark"]` attribute on `<html>` overrides the OS by setting `color-scheme: light` or `color-scheme: dark`. It never redefines tokens.
- `index.html` includes `<meta name="color-scheme" content="light dark">` so native controls, scrollbars, and the pre-CSS page background match the theme.

### Color

Contrast ratios below were measured against `--color-bg` / `--color-surface`.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-bg` | `#F7F7F8` | `#16181D` | Page background |
| `--color-surface` | `#FFFFFF` | `#1F2229` | Cards, table, chart panel |
| `--color-text` | `#1A1D23` (16.9:1) | `#E6E8EC` (14.5:1) | Body text |
| `--color-text-muted` | `#5B6170` (6.2:1) | `#A3A9B5` (7.5:1) | Secondary text, axis labels, helper text |
| `--color-border` | `#DADDE3` | `#2E323B` | Decorative dividers only |
| `--color-border-strong` | `#7D8390` (3.8:1) | `#6B7280` (3.7:1) | Input borders, chart axes (non-text items need 3:1) |
| `--color-accent` | `#2457C5` (6.5:1) | `#7AA2FF` (7.1:1) | Primary button, links, focus ring |
| `--color-accent-hover` | `#204EB1` | `#87ABFF` | Primary button hover (10% darker / lighter) |
| `--color-on-accent` | `#FFFFFF` | `#16181D` | Text on accent (6.5:1 / 7.1:1) |
| `--color-danger` | `#C62828` (5.6:1) | `#FF8A80` (7.8:1) | Validation and job errors |
| `--color-success` | `#1F6F43` (6.2:1) | `#6FCF97` (9.3:1) | Job done |
| `--color-danger-bg` | `#FDECEC` | `#3A1F1F` | Error banner background (text stays `--color-text`) |

#### Deck palette (categorical, max 4)

This is the Okabe-Ito colorblind-safe set. Light-theme values are darkened so each one has at least 3:1 contrast as a graphic and 4.5:1 as text on a surface. Deck N always uses color N, shape N, and label "Deck N" everywhere: input card, result card, summary table row, chart point, and legend.

| Token | Light | Dark | Hue | Shape |
|---|---|---|---|---|
| `--color-deck-1` | `#0072B2` (5.2:1) | `#56B4E9` (7.7:1) | Blue | Circle ● |
| `--color-deck-2` | `#B35000` (5.2:1) | `#E69F00` (7.9:1) | Orange | Square ■ |
| `--color-deck-3` | `#00785A` (5.5:1) | `#3DBE95` (7.6:1) | Green | Triangle ▲ |
| `--color-deck-4` | `#A8508A` (5.0:1) | `#E8A0C8` (8.7:1) | Pink | Diamond ◆ |

Deck colors are for identity markers only: points, legend swatches, mana-curve bars, and a `--border-width-thick` left border on deck cards. Never use them for large fills or as a status color.

### Typography

| Token | Value |
|---|---|
| `--font-sans` | `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` |
| `--font-mono` | `ui-monospace, "SF Mono", Menlo, Consolas, monospace` (pasted decklists, card counts) |
| `--text-sm` / `--leading-sm` | `0.875rem` / `1.4`: helper text, axis ticks, card lists, footnotes |
| `--text-md` / `--leading-md` | `1rem` / `1.5`: body, inputs, table cells |
| `--text-lg` / `--leading-lg` | `1.25rem` / `1.4`: card and section titles |
| `--text-xl` / `--leading-xl` | `1.75rem` / `1.25`: page title (one per page) |
| `--weight-regular` | `400` |
| `--weight-semibold` | `600`: titles, table headers, key numbers |

Use `font-variant-numeric: tabular-nums` on all stats so the columns line up. Use rem units so text respects the user's font size. Don't set text smaller than `--text-sm`.

- **Headline style (`.headline`):** the Bracket, Power, and Speed `<h4>`s in a deck result card share the `.headline` class: `--text-lg` / `--leading-lg`, `--weight-semibold`, `tabular-nums`.
- **Inline `code`:** `--font-mono` at the inherited size (`font-size: inherit`, never below `--text-sm`). No background or border.
- **Long user text** (card names, commander names, error and warning messages) wraps with `overflow-wrap: anywhere` inside cards, so a long unbroken string never widens the card or the page.

### Spacing

Use a 4px base. Only these steps are allowed.

| `--space-1` | `--space-2` | `--space-3` | `--space-4` | `--space-6` | `--space-8` |
|---|---|---|---|---|---|
| 4px | 8px | 12px | 16px | 24px | 32px |

- Inside a card: `--space-4` padding (`--space-6` from 768px up).
- Between related controls: `--space-2`. Between groups: `--space-4`. Between page sections: `--space-8`.
- Page max width is `--size-page-max`, with `--space-4` side padding.

### Sizes, borders, radius, elevation, motion

| Token | Value | Use |
|---|---|---|
| `--size-page-max` | `72rem` | Page content width |
| `--size-chart-max` | `32rem` | Scatter plot max width |
| `--size-list-column` | `12rem` | Column width for card lists past 10 cards |
| `--size-target` | `44px` | Min height (and width) of buttons and `<summary>` targets |
| `--border-width` | `1px` | Card and panel borders, dividers, input and tag borders, leader lines |
| `--border-width-thick` | `4px` | Deck-card left border, notice and banner left border |
| `--opacity-disabled` | `0.5` | Natively disabled buttons only |
| `--radius-sm` | `4px` | Inputs, buttons, tags |
| `--radius-md` | `8px` | Cards, panels, banners (not notices) |
| `--shadow-1` | `0 1px 2px light-dark(rgb(0 0 0 / 0.08), transparent)` (dark: transparent, the card border carries the edge) | Cards only |
| `--focus-ring` / `--focus-offset` | `2px solid var(--color-accent)` / `2px` | `outline` and `outline-offset` on all focusable elements |
| `--duration-fast` | `150ms` | Hover/press color changes, toggle |
| `--duration-progress` | `300ms` | Progress bar width |

Every card and panel (input card, result card, chart panel) has a `--border-width` `--color-border` border on all sides in both themes; deck cards then override the left side with their deck-color `--border-width-thick` border. Use one elevation level only: cards sit on the page, and nothing floats over them except the browser's native `<dialog>`. Under `@media (prefers-reduced-motion: reduce)`, set both durations to `0ms` and stop the spinner (show its static icon and keep the text).

### Breakpoints

Design mobile first, from 320px wide with no horizontal scroll.

- `< 768px`: one column. Deck cards stack. Tables scroll inside their own container (`overflow-x: auto`, first column sticky), never the page.
- `≥ 768px`: deck inputs and deck result cards in a 2-column grid (never more, so breakdown tables stay readable). Chart and summary table side by side from `1024px`.

## Components

### Primary CTA (button)

- Min height `--size-target`, padding `--space-2` `--space-4`, `--radius-sm`, `--weight-semibold`, `--color-accent` background, `--color-on-accent` text.
- Use one primary button per section: "Analyze" in the input section (and, once simulation exists, "Simulate games" in the results section; don't show it before then). Other actions are secondary: transparent background, `--color-border-strong` border, `--color-text`.
- Hover: `--color-accent-hover`. Focus: `--focus-ring`.
- Disabled: native `disabled` attribute, `--opacity-disabled`, `cursor: not-allowed`, with a reason shown in adjacent helper text. While busy: keep the button width, swap the label ("Analyzing…"), set `aria-disabled="true"`, and don't remove it from the tab order.

### Deck input card

- The page always shows four fixed input cards, Deck 1 to Deck 4. There's no "Add deck" or "Remove". The box number is the deck's identity everywhere (color, shape, label), even if earlier boxes are left blank.
- A `--color-surface` card with `--radius-md`, `--shadow-1`, the `--color-border` card border, and the deck-color `--border-width-thick` left border. The header shows the deck marker (shape in deck color, `aria-hidden`) and "Deck N".
- **Source toggle (future, with URL import):** a segmented control built from two radio inputs in a `<fieldset>` with `<legend class="visually-hidden">Deck source</legend>`, labeled "URL" and "Paste list". Arrow keys move between them (native radio behavior). The selected segment uses the accent border and text, and the unselected one is muted.
- **URL mode:** `<input type="url">` with a visible `<label>` ("Archidekt or Moxfield URL") and placeholder `https://archidekt.com/decks/…`.
- **Paste mode** (the only mode until URL import exists): a `<textarea>` with a visible `<label>` ("Deck N decklist"), in `--font-mono`, 8 rows, resizable vertically, with helper text "One card per line, e.g. `1 Sol Ring`".
- **Validation error:** shown on submit (and on blur for URL fields), never while the user is typing. The field border changes to `--color-danger` (style it from `[aria-invalid="true"]`) and an error message appears with a ⚠ icon and the text in `--color-danger`. The field gets `aria-invalid="true"`, and the message id is added to its `aria-describedby` alongside the helper id, not in place of it. The message says what to do, for example "Paste at least one decklist." On submit, focus moves to the first invalid field.

### Results layout

Order: scatter plot, then summary table (side by side from 1024px; together they're the at-a-glance answer), then one deck result card per analyzed box, in box order. There's no separate full comparison table: per-deck detail (categories, curve, card lists) lives in the deck result cards. Every deck card uses the same section order, so the same thing sits in the same place across decks.

### Summary table

- A real `<table>` with `<caption>` "Deck comparison". One row per deck (`<th scope="row">` with marker and "Deck N"); columns Bracket, Power, Speed, Game Changers. It doubles as the chart's text alternative.
- Numbers right-aligned, `tabular-nums`, scores with their scale ("7.2 / 10"). An error deck's row shows "Couldn't analyze" spanning the value columns, in `--color-danger` with ⚠.
- No zebra striping. Separate rows with `--color-border`.

### Deck result card

Same card styling as the input card (card border, deck-color `--border-width-thick` left border, marker, "Deck N").

**Heading levels:** the card is an `<article aria-labelledby="…">` pointing at its title. The title "Deck N" is the card's `<h3>` (results sit under the Results `<h2>`). Every section heading inside the card is an `<h4>`: "Couldn't analyze", "Warnings", "Bracket N", "Power …", "Speed …", and later "Game Changers", "Categories", "Mana curve". Never skip a level and never use a bare bold paragraph as a heading.

Sections, in order, each after the header with an `<h4>`:

1. **Header:** marker and "Deck N" as the card's `<h3>` title (the deck's own name isn't shown), commander name(s) (partners joined with " + "), and color identity as letter tags (`W U B R G`, or `C` for colorless) in `--font-mono`, `--radius-sm`, `--color-border-strong` border, each with a visually hidden full name ("White"). Don't color the tags with mana colors: they'd compete with the deck palette.
2. **Warnings** (if any, `<h4>` "Warnings"): each a notice (see Notice below) with an ⓘ icon (`aria-hidden`) and the message in `--color-text`. If a warning has `cards`, list them in a collapsed `<details>`. Warnings never hide results.
3. **Bracket:** the section's `<h4>` is "Bracket {value}" (for example "Bracket 3") in the headline style, with the muted label "Estimated minimum" beneath it. If `notChecked` includes `combos`, add the muted line "Combos not checked, so this could be higher." That is the only not-checked note shown here; never show raw `notChecked` keys to users. Below it, the reasons as a list (message, then cards in `--text-sm`), or "No Bracket 3 or 4 triggers found." when there are none. No status color: a high bracket isn't an error.
4. **Power** and **Speed:** see Score breakdown.
5. **Game Changers:** the count, with names in a collapsed list (see Card lists).
6. **Categories:** a two-column list (`<dl>` or table) in this fixed order: Tutors, Ramp, Fast mana, Interaction, Counterspells, Board wipes, Card draw, Extra turns, Mass land denial. Indent Counterspells and Board wipes by `--space-4` with the muted prefix "of which" since they're subsets of Interaction. Counts right-aligned. A count of 0 is plain text, not expandable.
7. **Mana curve:** an inline SVG bar chart (buckets 0–7+), bars filled with the deck color through the `deck-N` class, scaled to the deck's largest bucket, with the count above each bar and the bucket below (`--color-text`). Under it: "Avg. mana value 2.84 · 36 lands" ("—" for no average). Give it `role="img"` and an `aria-label` with the counts ("Mana curve: 0 drop 2, 1 drop 8, …").

**Error deck:** the card shows, in order:

1. The header (marker and "Deck N" only).
2. The error banner pattern with the `<h4>` "Couldn't analyze" (one ⚠, `aria-hidden`, in the heading only), listing every error message as plain list items (no per-item icon), each with its `cards` collapsed if present.
3. Its warnings, if any, in the Warnings section as above. They often explain the error (an `UNKNOWN_CARDS` warning explains a `WRONG_DECK_SIZE` error), so they stay.

Everything else (bracket, scores, Game Changers, categories, curve) is replaced by the banner. No placeholders.

### Notice

The neutral pattern for warnings: a `--border-width-thick` `--color-border-strong` left border and `--space-3` left padding. No background, no radius, no other borders. Text in `--color-text`, icon ⓘ (`aria-hidden`). Stack notices with `--space-2` between them. It is deliberately quieter than the error banner.

### Score breakdown

Show each score as an `<h4>` heading line ("Power 5.4 / 10", always one decimal, in the headline style) followed by a compact `<table>` with one row per term, in API order, named by that `<h4>` through `aria-labelledby` (give each heading a unique id, e.g. `deck-2-power`) and with `<th scope="col">` headers Term, Points, Count, Cards. Use a table, not a stack of labeled bars, so the numbers align.

| Column | Content |
|---|---|
| Term | Label ("Game Changers", "Curve") as `<th scope="row">` |
| Points | Bar plus "2.6 / 3.5". Bar: an `aria-hidden` inline SVG (two `<rect>`s, 6 units tall, `rx` matching `--radius-sm`), track class using `--color-border`, fill class using `--color-text-muted`, fill width = min(points / maxPoints, 1). The text carries the value. |
| Count | Raw input versus cap, muted: "5 of 8". Above the cap, show the true count with a full bar: "11 of 8". Curve: "avg 2.84, full at 2.0" (or "—" if there's no average). |
| Cards | A `<details>` whose summary is the card count, collapsed. Empty for Curve. |

- **Not checked term** (`status: "not_checked"`): the Points cell shows an empty track with a dashed `--color-border-strong` stroke (CSS `stroke-dasharray` on a class) and the text "Not checked" (muted, no number), Count and Cards are "—". When the `combos` term is not checked, add the muted note "Combos not checked: up to 2 more points." under the Power heading. Never show a not-checked term as "0 / 2", which reads as a measured zero.
- Under 480px, drop the Count column into a second muted line under the term label rather than scrolling.

### Card lists

- Any list of cards is collapsed by default in a `<details>` whose `<summary>` gives the count, pluralized correctly ("1 card", "12 cards"). Summary is at least `--size-target` high, including inside table cells (the row grows to fit; that's accepted). An empty list renders nothing.
- Expanded: one card per line, `--text-sm`, sorted as the API returns them. Past 10 cards, use `columns: var(--size-list-column)` so the list flows into columns instead of growing tall.
- Never truncate a list or show "and 4 more" without a way to see them.

### Scatter plot (speed vs power)

- Render as inline SVG in a `<figure>` with a `<figcaption>` ("Speed vs power. Up and right is stronger."). Keep the plot area square, with a max of `--size-chart-max`, scaling down to the container width.
- **Axes:** x = Speed, y = Power, both 0–10 with ticks every 2. Draw axis lines in `--color-border-strong` and gridlines in `--color-border`. Axis titles use `--text-sm` semibold, and ticks use `--text-sm` muted.
- **Points:** use the deck's shape (circle, square, triangle, diamond) at about 14 user units, filled with the deck color, with a 2-unit `--color-surface` stroke so a point drawn on top of another keeps its edge visible. Draw in deck order 1→4. **Points always sit at their exact values. Never nudge, jitter, or spread them apart**, even when they coincide.
- **Labels:** a text label ("Deck 2", `--text-sm`, `--color-text`) sits right of each point, or left when the point is in the right 20% of the plot. Labels collide when their points are within 1.0 on x and 0.6 on y (plot units). Colliding labels stack vertically in deck order at fixed steps from the group's position, and each label that moved gets a 1px `--color-border-strong` leader line to its point.
- **Overlap note:** points within 0.2 on both axes form an overlap group, since the later shape hides the earlier one. Each group gets a visible muted `--text-sm` line under the chart, for example "Deck 1 and Deck 3 overlap (speed 4.1, power 3.0)." The same sentence goes in the SVG's `aria-label`.
- **Geometry constants** (viewBox size, margins, marker size, label steps, collision and overlap thresholds) are SVG user units and live as named constants in `chart.js`, not tokens: they aren't CSS values and the CSP forbids `style` attributes in the SVG. Colors and fonts still come only from CSS classes that use tokens. Keep the thresholds above in sync with this guide.
- **Legend:** an HTML list below the chart (not inside the SVG), in deck order, showing the shape and color swatch plus "Deck N" and "(speed 6.1, power 7.4)".
- **Error decks** have no point. They stay in the legend, in place, with an outlined (unfilled) shape and the muted text "Deck 3: not plotted (couldn't analyze)". If no deck has a point, the chart panel shows only "No decks to plot. Fix the errors in the decks below." (no SVG).
- **Text alternative:** give the SVG `role="img"` and an `aria-label` summary ("Speed vs power chart. Deck 1: speed 6.1, power 7.4. Deck 2: …"), plus any overlap sentences and "Deck 3 is not plotted because it couldn't be analyzed." SVG children are `aria-hidden`. The summary table holds the same values, so no extra data table is needed.
- Hover/focus tooltips are optional. If added, points must be focusable and the tooltip must also appear on focus.

### Simulation job states (future)

Not part of the page until simulation exists. Show these in a status panel under the "Simulate games" button. Wrap the changing text in `role="status"` (`aria-live="polite"`). Don't announce every percent; announce state changes plus every 25%.

| State | Display |
|---|---|
| Idle | Button enabled. Muted helper text: "Runs many games. This can take a few minutes." |
| Running | Button shows "Simulating…" (`aria-disabled`). Native `<progress>` with a visible label "Simulating games: 412 / 1000" (if the total isn't known, show an indeterminate `<progress>` and "Starting…"). Secondary "Cancel" button, if the API supports it. Earlier results stay visible as stale results (see Loading below), labeled "Previous results". |
| Done | ✓ icon and `--color-success` text: "Simulation complete". Results table with the columns Deck, Win rate (%), and Avg. win turn, sorted by deck number rather than by win rate so the columns match the other views. The button label becomes "Run again". |
| Error | An error banner with `--color-danger-bg`, a `--border-width-thick` `--color-danger` left border, a ⚠ icon, a plain-language message, and a "Try again" button. Keep the last good results if there are any. |

### Empty, loading, error (page level)

- **Empty:** one muted sentence under the page title, above the four input cards: "Add 1–4 decklists to compare their power level." It stays as standing instructions; the Results section is hidden until the first submit. No illustrations.
- **Loading (deck fetch/analysis):** "Analyzing decks…" in a `role="status"` region, and the "Analyze" button busy-state rules above.
  - **First run** (no results yet): a skeleton in the result area (`--color-border` blocks roughly the size of the real content, no shimmer).
  - **Re-run:** no skeleton. The previous results stay visible as stale results: a muted "Previous results" label directly under the Results `<h2>`, and `aria-busy="true"` on the results region. "Muted" means the label only: don't lower the opacity or color of the results, which would drop text below 4.5:1.
  - **Success:** results are replaced, the label and `aria-busy` are removed, the status reads "Analysis complete.", and focus moves to the Results `<h2>`.
- **Error:** the error banner pattern (`--color-danger-bg`, `--border-width-thick` `--color-danger` left border, ⚠ icon, plain-language message in `--color-text`, secondary "Try again"), scoped to where the failure happened. A failed request shows it inside the Results section, directly under the Results `<h2>` and before the results body (skeleton or previous results), with `tabindex="-1"` and focus moved to it; earlier results stay, and the "Previous results" label and `aria-busy` are removed. A deck fetch failure (with URL import) appears on that deck card ("Couldn't load this deck. Check that it's public.") with a Retry button. Never use a blank screen or a raw error string.

## Accessibility checklist

- Contrast: text 4.5:1, large text and non-text UI (borders, chart marks, focus ring) 3:1. The tokens above already meet this, so only pair them as documented.
- Keyboard: everything works with Tab, Shift+Tab, Enter, Space, and arrow keys (radios), in visual order. No positive `tabindex`.
- Focus: `:focus-visible` uses `--focus-ring` on every interactive element. Never remove outlines without a replacement.
- Labels: every input has a visible `<label>`. Icon-only buttons have an `aria-label`. One `<h1>`, page sections use `<h2>`, deck cards use `<h3>`, and sections inside a card use `<h4>`.
- Use the native elements (`<button>`, `<table>`, `<details>`, `<progress>`, `<fieldset>`) before ARIA.
- Deck identity uses color plus shape plus text, and status uses color plus icon plus text.
- Hit targets are at least `--size-target` (44×44px). Respect `prefers-reduced-motion`. The page zooms to 200% without horizontal scrolling.

## Do / don't

- **Do** `padding: var(--space-4)`. **Don't** `padding: 15px`.
- **Do** label chart points "Deck 3" next to the triangle. **Don't** rely on "the green one".
- **Do** let users expand a score to see "Tutors: Demonic Tutor, Vampiric Tutor". **Don't** show a bare "Tutors: 2".
- **Do** use `--color-deck-N` for deck markers. **Don't** use deck colors for buttons, errors, or backgrounds.
- **Do** keep stale results visible and labeled "Previous results" during a re-run. **Don't** clear the screen while a job runs, or fade results with opacity.
