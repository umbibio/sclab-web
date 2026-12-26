# Gene IDs, symbols and descriptions

How genes are looked up and shown when a dataset has gene IDs, symbols and descriptions. Designer spec, strings verbatim.

## Lookup (gene search, Genes tab, shortcuts, marker pickers)

- Match on the id, then the name/symbol, then the description. A hit on a higher field always ranks above a lower one.
- Within a field, keep today's prefix-before-contains rule. Drop the 4-character minimum for ids only if that's cheap;
  otherwise keep it.
- Search over all genes on the Python side if the lists are big; check how the search works today.

## 1) Dropdown rows

- Line 1: the symbol in ink, then the id in monospace, muted: "SAG1  TGME49_233460".
- Line 2: the description, muted, one line, truncated, with the full text in a tooltip.
- The matched characters are bold in whichever field matched, description included. No extra label.
- No symbol: line 1 is the id in monospace ink.
- No description: a single line.

## 2) Gene chip, Genes tab title, plot title, colorbar, shortcut lead-in

- The symbol only. Tooltip: "SAG1 · TGME49_233460", plus the description on a second line.
- Figure exports use the symbol in titles. View code and stored state use the id, which is the stable key.
- History params show "SAG1 (TGME49_233460)" and store the id.

## 3) No symbol

The id in monospace, everywhere.

## 4) Non-unique symbols

A gene whose symbol isn't unique in the dataset always shows "SAG1 · TGME49_233460", in chips, titles and tables.
Unique symbols stay short.

## 5) Which columns

- Auto-detect:
  - names: symbol, gene_symbols, gene_symbol, gene_name, feature_name, gene_names, Name, name, gene (GFF-derived tables);
  - descriptions: description, gene_description, product.
- A column counts only if most of its values are filled and differ from the ids.
- The user can change it per dataset in the Genes table header (Data › Genes):
  "Names from: symbol ▾ · Descriptions from: description ▾". Both lists include "None (use IDs)".
- The choice is saved with the dataset (uns, as other web display state is saved; follow the existing pattern). It's
  display-only, so no History entry.
- If var_names are already symbols, nothing changes: no ID column, no doubled labels.

Gene tables made with Make gene table save their one normalized Description as `description`
(docs/contracts/gene-info.md, "Gene descriptions in gene tables"); Attach gene info puts it in var under that name, and
the rules here apply unchanged. A gene without one has no description: no second line, no "No description" text.

## 6) Tables (DE results, Genes summaries)

- The "Gene" column shows the symbol, following 3 and 4.
- When names come from a column, add an "ID" column right after it, in monospace and muted, which the user can hide in
  the column menu.
- "Description" is in the column menu, off by default, and always in the Gene cell's tooltip.
- CSV exports always include gene_id and symbol, plus description when one exists.

## Both layouts

The current `geneIdColumn()` treats a var column as the id when var_names are symbols (10x: var_names = symbols,
gene_ids = Ensembl). Handle both layouts:

- var_names = ids with a symbol column;
- var_names = symbols with an id column.

Model it as one "gene label" helper: `{id (the var_name key), symbol?, description?, altId?}`. The rules (ranking,
display, uniqueness, column detection) are pure functions with unit tests. Big datasets (60k genes) must stay fast:
send the label columns once per dataset, compactly, or search in Python.
