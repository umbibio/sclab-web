# Changelog

User-facing changes in each sclab-web release. Versions follow npm semver (`X.Y.Z-dev.N` while in development).

Entries are grouped as Added, Changed, Fixed and Security. **Results may change** lists anything that can make a replayed History give different numbers than before. Read it before rerunning an old analysis.

Releases before 0.1.0-dev.65: see the git tags (`v*`).

## Unreleased

### Results may change
- Periodic genes: the cosinor fit uses the true bin centres, not centres rounded to 2 decimals.
- Periodic genes: Peak time is the peak of the whole fitted curve. It differs from the first harmonic's only with 2 or more harmonics.
- Periodic genes, periodogram (replayed History): a rounding error can no longer leave every gene uncalled.

### Added
- Periodic genes step: cosinor fits along a periodic pseudotime, with Profile, Peak times and gene tags you can use wherever genes are chosen.
- PCA tools: component variance, loadings, column associations and enrichment per pole.
- PC subsets: save sets of components and use them in Neighbors, Integration and Guided Pseudotime.
- Folder storage: keep datasets, files and restore points in a folder you choose, and move them in and out of the browser. Conflicting files are never overwritten.
- `?open` links can set roles, basis, color and title.
- Zarr stores open by link, from the URL tab or from a local folder, whatever their address ends in.
- 3D embeddings in embeds, with a 2D | 3D switch.
- Viewer mode (first pass): Zarr datasets draw from the first paint, and Python starts only when needed.
- All · None buttons and an "n of m" count on longer checkbox groups.
- Integration's Genes offers periodic genes and other gene tags.
- Periodic genes History written by sclab replays here, and the other way round.

### Changed
- Uses sclab 0.5.0.dev108; kernel backends need that version or newer.
- Links to Hugging Face, figshare, Zenodo and GitHub now follow redirects, in `?open` and in embed and viewer links. The final address must be https and not blocked, and it is never shown or recorded. Links to other hosts still refuse redirects.
- Files dropped into a storage folder by hand show "Added to <folder> outside sclab". This stays across moves, copies and reloads.
- Embeds on phones no longer show "Open on a computer" when no viewer is set.

### Fixed
- The link dialog no longer shifts when its scrollbar appears.
- Periodic genes says "Some bins have fewer than 30 cells" when only some are short, not "No bin has 30 cells".

### Security
- Spreadsheet-facing exports and copies (CSV, TSV, Excel, Copy genes) put an apostrophe before text cells that could run as formulas. A cell gets one when it is longer than 12 characters, starts with = + - @, a tab or a carriage return, and is not a number. Short labels such as `+/+` or `-/-` are unchanged.
- Link requests send no cookies or referrer. Blocked hosts are refused before any request is made.
