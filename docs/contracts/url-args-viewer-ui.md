# ?open, ?server, Preview features, published viewer, embed (designer spec, 2026-12-17)

Strings verbatim. Example hosts are placeholders.

## 1a. `?open=<https URL>`
- Dialog "Open this dataset?" with three lines: the file name in monospace ("atlas.h5ad"); "1.2 GB" (or "Size unknown"
  when the server doesn't say); "From data.example.org" with the full host in monospace (subdomains and port included),
  the full address in its tooltip.
- Buttons Cancel / Open (primary). Too big for the browser: the existing size check takes over.
- Refusals (no Open; Close only): "Only https addresses can be opened" · "Unsupported file type · use .h5ad, 10x .h5" ·
  "Can't reach data.example.org · <detail>".
- A `#view` fragment applies after it loads. Address bar cleaned.

## 1b. `?server=<address>`
- Listed host (local, or in the deploy's list): open the Kernel connect panel with the address filled in and the focus in
  the token field; its hint "Paste the token or the whole line the server printed".
- Other host: first "Connect to this server?" · "dev.example.org isn't on this site's list · it would receive your data
  and files" (host in monospace); buttons Cancel / Continue, both secondary on purpose; then the same prefilled panel.
- Non-local http: "Use an https address for remote servers", Close only.
- The token never travels in a link.

## 2. Settings › Preview features
- Section intro (muted): "Not released yet · they can change or go away, and work made with them may not open in later
  versions".
- Rows: name, muted one-line description, switch on the right; an inline "Reload to apply" link when the switch needs it.
- Wherever a preview feature shows (panel header, History rows, picker entries): a small outline tag "Preview", tooltip
  "Preview feature · can change".
- Empty: "No preview features in this version".

## 3. Published dataset viewer (Layout B, editing removed)
- Top bar: dataset name (switcher if several); right: short citation as a link ("Smith et al. 2027 · Cell"), "About";
  theme toggle.
- Left column (~280 px, collapsible) replaces the pipeline: "About this dataset" — title, cells × genes, short description
  (markdown from config); full citation with DOI link and "Copy citation" (toast "Citation copied"); "Data" (download and
  repository links from config); "Figures" (curated views from config, e.g. "Figure 2A · UMAP by cell type"; click opens
  it in a new plot tab).
- Main: plot tabs (2D, 1D, 3D, Genes) with gene search and shortcuts. Inspector: plot controls and Select only.
- Kept: plots and Genes; selection and modifiers; Copy link and view links; Pin to Views (this browser only); figure
  export (PNG/SVG); Code (read-only, loading from the data download URL); Results (read-only) if present.
- Removed: steps and workflow catalog, History, Keep/Drop and Drop selected, column editor, Layer roles, Files, kernel and
  S3, Open and Save, Settings except theme and About.
- Left column footer (muted): "Made with sclab · v1.0.0" linking to the sclab site.
- Loading: the Boot screen with the dataset title.

## 4. Embed (`?embed=1`, the viewer's compact mode)
- Allowed only in listed sites (CSP frame-ancestors from deploy config). The full app is never embeddable.
- No top bar or left column: a compact header row with the dataset name and "Open full view ↗" (new tab, carries the view).
- One plot tab, no tab strip; inspector collapsed behind a "Controls" button. Selection and hover work; Copy link copies
  the full-view link.
