# Styles: tokens and the style lint

`npm run test:css-style` reads the `<style>` blocks of every .svelte file under src/ and every src/**/*.css, except `src/styles/tokens.css` (where the values are defined). `npm run test:css-vars` checks that the tokens used exist.

## Use tokens

| What | Use |
| --- | --- |
| Colours, also in shadows | the semantic `--sc-*` colours (`--sc-ink`, `--sc-muted`, `--sc-surface`, `--sc-line`, `--sc-accent`, ...); `transparent`, `currentColor` and `inherit` are fine |
| Shadows | `--sc-shadow-1`, `-2`, `-3` |
| Font size | `--sc-fs-sm` (12), `--sc-fs-md` (14), `--sc-fs-lg` (16); no `xl`, `2xl` or px |
| Radius | `--sc-r-xs` (2), `--sc-r-sm` (4), `-md`, `-lg`, `-xl`, `--sc-r-full` (pill); no 3 px (use `--sc-r-sm`); `0` and percentages are fine |
| margin, padding, gap, inset | `--sc-s-half` (2), `--sc-s-1` (4), `--sc-s-1-5` (6), `--sc-s-2` ... `--sc-s-12` (8 to 48 px); no other half steps; `0`, `±1px` (hairline offsets against borders) and a `calc()` with a token are fine |
| Column widths | `--sc-w-col-sm` (72: numbers, counts, short dates), `--sc-w-col-md` (96: sizes, dates with time) |

Tags and badges are 12 px (`--sc-fs-sm`); lighten the weight rather than shrink the size.

A fallback inside `var(--sc-x, ...)` is not checked.

No unscoped styles:

- In a component, `:global(.x)` or `:global(svg)` needs a local part: `.wrap :global(svg)`.
- In a global CSS file, a class selector can't start with a one-word class (`.field`, `.bar`, `.row`); give it a prefix (`.sc-row`) or a hyphenated name.

## Tabular figures

Inter's tabular figures also widen the hyphen and some punctuation ("per - cell"), so they go only on what holds numbers that must line up or keep their width while changing: number cells of tables, counts, sizes, times, the memory meter, progress and percent readouts, slider values, HTML axis labels.

- Add the class `sc-num` (src/styles/base.css). Number inputs (`type="number"`, `inputmode="numeric"` or `"decimal"`) get it without the class.
- Not on a container that also holds names or prose (a page, a dialog, a table, a row, a tooltip). Put it on the number's own element; wrap the number in a `span` when it shares one with text.

The lint fails on `tabular-nums` (or the `tnum` feature) on `body`, `html`, `:root`, `*`, `#app` or the generic `.field` rule, in any file, `tokens.css` included. The allowlist does not apply to it.

## Allowlist

`scripts/css-style-allow.json` holds the exceptions. An entry matches by file, selector, property and value, never by line number:

```json
{"file":"src/lib/ui/x/Y.svelte","selector":".tag","property":"padding","value":"0 6px","reason":"matches the plot's own tick labels"}
```

- `selector` is the one the lint prints, `value` the whole declared value. For an unscoped selector, `property` is `global` or `generic-class`.
- `pattern` (a regular expression tested against the source line) can replace `selector`.
- `reason` is required.

Entries reading "baseline 2026-12-24 · to fix" are the violations that predate the lint; remove them as they are fixed. After fixing some, `node scripts/test-css-style.mjs --write-baseline` drops the entries that match nothing. It also adds every unlisted violation as baseline, so run the lint first and see that it passes.

Every run writes the count per file to `$TMPDIR/css-style-summary.txt`.
