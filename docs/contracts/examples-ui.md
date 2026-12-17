# Example datasets and `?demo=` (designer spec, 2026-12-17)

Strings are verbatim. Data comes from `demo/demo.json` at the deploy root (see scripts/build-demo.mjs, src/lib/examples.ts).

## 1. Picker section "Example datasets"
- Hairline rows (not cards), like the rest of the picker. Line 1: the name ("PBMC 3k") and, muted, "2,700 × 32,738 · 5 MB"
  (download size). Line 2, muted: "10x Genomics · CC BY 4.0". Secondary "Open" on the right; the whole row is clickable.
- One example: the same single row. Several: the same list; above 5, the first 5 and a "Show all" link.
- Opening shows the usual load progress. Download error: "Can't download PBMC 3k · <detail>" with "Retry".
- No demo.json (dev server, self-served kernel build): no section.

## 2. `?demo=<id>`
- Opens straight away (own small file; adds a dataset, open ones untouched). Toast "Opened example PBMC 3k".
- Unknown id: the picker opens scrolled to Example datasets, toast "No example named pbmc4k".
- No demo.json: the argument is ignored silently.
- The address bar is cleaned after reading, as with view links.

## 3. Credit
- Dataset header: small muted tag "Example". Its tooltip and About this dataset: "Source: 10x Genomics · License: CC BY 4.0",
  the citation below.
- The citation is added to the Citations tab automatically.

## 4. View links on an example
- A link copied on an example dataset is `?demo=pbmc3k#<view>`: opening it loads the example and applies the view.
- When the banner still shows (e.g. the example was closed), its button is "Open example" (primary) instead of "Open…".
