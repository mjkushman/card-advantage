# Card Advantage design guide

The app answers one question: "Are these decks at a similar power level?" Every screen should make that comparison quick to read.

## Principles

1. **Comparison first.** Decks sit side by side and use the same layout, order, and units, so differences stand out.
2. **Show the why.** Every score links to the cards that produced it. A number with no explanation is a bug.
3. **Quiet chrome.** Neutral surfaces, one accent color, and deck colors only where they identify a deck. No gradients, no decorative shadows, no animation that doesn't explain a change of state.
4. **Never color alone.** Each deck has a color, a shape, and a label. Each status has an icon or text as well as a color.
5. **Accessible by default.** WCAG 2.2 AA, keyboard first, light and dark themes.

## Tokens

Tokens are CSS custom properties defined once in `src/styles/tokens.css` (the only file allowed to contain raw color, size, or font values). Components use `var(--token)` only. If you need a value that isn't here, add a token and update this guide. Don't hard-code it.

Theme follows `prefers-color-scheme`. A `[data-theme="light|dark"]` attribute on `<html>` overrides it.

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
| `--color-on-accent` | `#FFFFFF` | `#16181D` | Text on accent (6.5:1 / 7.1:1) |
| `--color-danger` | `#C62828` (5.6:1) | `#FF8A80` (7.8:1) | Validation and job errors |
| `--color-success` | `#1F6F43` (6.2:1) | `#6FCF97` (9.3:1) | Job done |
| `--color-danger-bg` | `#FDECEC` | `#3A1F1F` | Error banner background (text stays `--color-text`) |

#### Deck palette (categorical, max 4)

This is the Okabe-Ito colorblind-safe set. Light-theme values are darkened so each one has at least 3:1 contrast as a graphic and 4.5:1 as text on a surface. Deck N always uses color N, shape N, and label "Deck N" (or the deck's name) everywhere: input card, table header, chart point, and legend.

| Token | Light | Dark | Hue | Shape |
|---|---|---|---|---|
| `--color-deck-1` | `#0072B2` (5.2:1) | `#56B4E9` (7.7:1) | Blue | Circle ● |
| `--color-deck-2` | `#B35000` (5.2:1) | `#E69F00` (7.9:1) | Orange | Square ■ |
| `--color-deck-3` | `#00785A` (5.5:1) | `#3DBE95` (7.6:1) | Green | Triangle ▲ |
| `--color-deck-4` | `#A8508A` (5.0:1) | `#E8A0C8` (8.7:1) | Pink | Diamond ◆ |

Deck colors are for identity markers only: points, legend swatches, and a 4px left border on deck cards. Never use them for large fills or as a status color.

### Typography

| Token | Value |
|---|---|
| `--font-sans` | `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` |
| `--font-mono` | `ui-monospace, "SF Mono", Menlo, Consolas, monospace` (pasted decklists, card counts) |
| `--text-sm` | `0.875rem` / line-height `1.4`: helper text, axis ticks, table footnotes |
| `--text-md` | `1rem` / `1.5`: body, inputs, table cells |
| `--text-lg` | `1.25rem` / `1.4`: card and section titles |
| `--text-xl` | `1.75rem` / `1.25`: page title (one per page) |
| `--weight-regular` | `400` |
| `--weight-semibold` | `600`: titles, table headers, key numbers |

Use `font-variant-numeric: tabular-nums` on all stats so the columns line up. Use rem units so text respects the user's font size. Don't set text smaller than `--text-sm`.

### Spacing

Use a 4px base. Only these steps are allowed.

| `--space-1` | `--space-2` | `--space-3` | `--space-4` | `--space-6` | `--space-8` |
|---|---|---|---|---|---|
| 4px | 8px | 12px | 16px | 24px | 32px |

- Inside a card: `--space-4` padding (`--space-6` from 768px up).
- Between related controls: `--space-2`. Between groups: `--space-4`. Between page sections: `--space-8`.
- Page max width is `72rem`, with `--space-4` side padding.

### Radius, elevation, motion

| Token | Value | Use |
|---|---|---|
| `--radius-sm` | `4px` | Inputs, buttons, tags |
| `--radius-md` | `8px` | Cards, panels, banners |
| `--shadow-1` | `0 1px 2px rgb(0 0 0 / 0.08)` (dark: `none`, use the border) | Cards only |
| `--focus-ring` | `2px solid var(--color-accent)`, `outline-offset: 2px` | All focusable elements |
| `--duration-fast` | `150ms` | Hover/press color changes, toggle |
| `--duration-progress` | `300ms` | Progress bar width |

Use one elevation level only: cards sit on the page, and nothing floats over them except the browser's native `<dialog>`. Under `@media (prefers-reduced-motion: reduce)`, set both durations to `0ms` and stop the spinner (show its static icon and keep the text).

### Breakpoints

Design mobile first, from 320px wide with no horizontal scroll.

- `< 768px`: one column. Deck cards stack. The stats table scrolls inside its own container (`overflow-x: auto`, first column sticky), never the page.
- `≥ 768px`: deck inputs in a 2-column grid. Chart and stats table side by side from `1024px`.

## Components

### Primary CTA (button)

- Min height `44px`, padding `--space-2` `--space-4`, `--radius-sm`, `--weight-semibold`, `--color-accent` background, `--color-on-accent` text.
- Use one primary button per section: "Analyze" in the input section and "Simulate games" in the results section. Other actions are secondary: transparent background, `--color-border-strong` border, `--color-text`.
- Hover: 10% darker in light theme, 10% lighter in dark theme (define as `--color-accent-hover`). Focus: `--focus-ring`.
- Disabled: native `disabled` attribute, 50% opacity, `cursor: not-allowed`, with a reason shown in adjacent helper text (for example "Add at least one deck"). While busy: keep the button width, swap the label ("Simulating…"), set `aria-disabled="true"`, and don't remove it from the tab order.

### Deck input card

- A `--color-surface` card with `--radius-md` and `--shadow-1`. The header shows the deck marker (shape in deck color), "Deck N", and a secondary "Remove" icon button (44px target, `aria-label="Remove deck N"`).
- **Source toggle:** a segmented control built from two radio inputs in a `<fieldset>` with `<legend class="visually-hidden">Deck source</legend>`, labeled "URL" and "Paste list". Arrow keys move between them (native radio behavior). The selected segment uses the accent border and text, and the unselected one is muted.
- **URL mode:** `<input type="url">` with a visible `<label>` ("Archidekt or Moxfield URL") and placeholder `https://archidekt.com/decks/…`.
- **Paste mode:** a `<textarea>` in `--font-mono`, 8 rows, resizable vertically, with helper text "One card per line, e.g. `1 Sol Ring`".
- **Validation error:** shown on blur or submit, never while the user is typing. The field border changes to `--color-danger` and an error message appears below with a ⚠ icon and the text in `--color-danger`, connected through `aria-describedby`. The field gets `aria-invalid="true"`. The message says what to do, for example "Use an Archidekt or Moxfield deck URL." On submit, focus moves to the first invalid field.
- "+ Add deck" is a secondary button shown after the last card. Hide it at 4 decks and show the muted text "Up to 4 decks".

### Stats table

- Use a real `<table>` with a `<caption>` ("Deck comparison"). Each deck is a column (`<th scope="col">` with the deck marker and name) and each metric is a row (`<th scope="row">`), so decks compare across a single row.
- Row order: Estimated bracket, Power score, Speed score, Game Changers, Tutors, Fast mana, Interaction, Ramp, Mana curve.
- Numbers are right-aligned and use `tabular-nums`. Scores show their scale ("7.2 / 10").
- **Drivers:** each count or score cell is a `<details>` element whose `<summary>` is the number. Expanding it lists the contributing cards (`--text-sm`, one per line). Don't use hover-only tooltips.
- **Mana curve:** a small inline bar chart (CMC 0–7+) using the deck color. Give it `role="img"` and an `aria-label` with the counts ("Mana curve: 1 drop 8, 2 drop 12, …").
- Zebra striping isn't used. Separate rows with `--color-border`.

### Scatter plot (speed vs power)

- Render as inline SVG in a `<figure>` with a `<figcaption>` ("Speed vs power. Up and right is stronger."). Keep the plot area square, with a max of `32rem`, scaling down to the container width.
- **Axes:** x = Speed, y = Power, both 0–10 with ticks every 2. Draw axis lines in `--color-border-strong` and gridlines in `--color-border`. Axis titles use `--text-sm` semibold, and ticks use `--text-sm` muted.
- **Points:** use the deck's shape (circle, square, triangle, diamond) at about 14px, filled with the deck color, with a 2px `--color-surface` outline so overlapping points stay separate. A direct text label ("Deck 2") sits next to each point. If labels collide, offset them and draw a 1px leader line.
- **Legend:** an HTML list below the chart (not inside the SVG), showing the shape and color swatch plus the deck name and "(speed 6.1, power 7.4)".
- **Text alternative:** give the SVG `role="img"` and an `aria-label` summary. A "Show data table" `<details>` below the chart contains a `<table>` with the columns Deck, Speed, and Power. The stats table also contains these values.
- Hover/focus tooltips are optional. If added, points must be focusable and the tooltip must also appear on focus.

### Simulation job states

Show these in a status panel under the "Simulate games" button. Wrap the changing text in `role="status"` (`aria-live="polite"`). Don't announce every percent; announce state changes plus every 25%.

| State | Display |
|---|---|
| Idle | Button enabled. Muted helper text: "Runs many games. This can take a few minutes." |
| Running | Button shows "Simulating…" (`aria-disabled`). Native `<progress>` with a visible label "Simulating games: 412 / 1000" (if the total isn't known, show an indeterminate `<progress>` and "Starting…"). Secondary "Cancel" button, if the API supports it. Earlier results stay visible but muted, with the label "Previous run". |
| Done | ✓ icon and `--color-success` text: "Simulation complete". Results table with the columns Deck, Win rate (%), and Avg. win turn, sorted by deck number rather than by win rate so the columns match the other views. The button label becomes "Run again". |
| Error | An error banner with `--color-danger-bg`, a 4px `--color-danger` left border, a ⚠ icon, a plain-language message, and a "Try again" button. Keep the last good results if there are any. |

### Empty, loading, error (page level)

- **Empty:** shown when there are no decks yet. Use one muted sentence plus the input card for Deck 1, already open: "Add 1–4 decklists to compare their power level." No illustrations.
- **Loading (deck fetch/analysis):** a skeleton in the stats table (`--color-border` blocks the size of the real content, no shimmer) plus "Loading Deck 2…" in a `role="status"` region. A single deck's loading state appears only on that deck's card and column, and doesn't block the others.
- **Error:** the same banner pattern as the job error, scoped to where the failure happened: a deck fetch failure appears on that deck card ("Couldn't load this deck. Check that it's public.") with a Retry button. Never use a blank screen or a raw error string.

## Accessibility checklist

- Contrast: text 4.5:1, large text and non-text UI (borders, chart marks, focus ring) 3:1. The tokens above already meet this, so only pair them as documented.
- Keyboard: everything works with Tab, Shift+Tab, Enter, Space, and arrow keys (radios), in visual order. No positive `tabindex`.
- Focus: `:focus-visible` uses `--focus-ring` on every interactive element. Never remove outlines without a replacement.
- Labels: every input has a visible `<label>`. Icon-only buttons have an `aria-label`. One `<h1>`, and sections use `<h2>`.
- Use the native elements (`<button>`, `<table>`, `<details>`, `<progress>`, `<fieldset>`) before ARIA.
- Deck identity uses color plus shape plus text, and status uses color plus icon plus text.
- Hit targets are at least 44×44px. Respect `prefers-reduced-motion`. The page zooms to 200% without horizontal scrolling.

## Do / don't

- **Do** `padding: var(--space-4)`. **Don't** `padding: 15px`.
- **Do** label chart points "Deck 3" next to the triangle. **Don't** rely on "the green one".
- **Do** let users expand a score to see "Tutors: Demonic Tutor, Vampiric Tutor". **Don't** show a bare "Tutors: 2".
- **Do** use `--color-deck-N` for deck markers. **Don't** use deck colors for buttons, errors, or backgrounds.
- **Do** keep stale results visible and marked during a re-run. **Don't** clear the screen while a job runs.
