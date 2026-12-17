// The viewer's words: the designer's spec (url-args-viewer-ui.md §3–4) verbatim, the rest invented in the house style
// (docs/contracts/wording.md; listed in docs/contracts/viewer.md). No imports: src/main.ts shows some before the app loads.
import type { ViewerDataset } from './config';

const int = (n: number) => n.toLocaleString('en-US');

/** The words (designer's spec §3–4 verbatim; the rest in the house style, docs/contracts/viewer.md). */
export const VIEWER_TEXT = {
  about: 'About',
  aboutDataset: 'About this dataset',
  copyCitation: 'Copy citation',
  citationCopied: 'Citation copied',
  data: 'Data',
  figures: 'Figures',
  madeWith: (v: string) => `Made with sclab · v${v}`,
  openFull: 'Open full view ↗',
  controls: 'Controls',
  ownTab: 'Open in its own tab',
  // invented (house style)
  shape: (d: Pick<ViewerDataset, 'cells' | 'genes'>) => `${int(d.cells)} × ${int(d.genes)}`,
  code: 'Code',
  theme: 'Theme',
  dataset: 'Dataset',
  close: 'Close',
  retry: 'Retry',
  collapse: 'Collapse panel',
  expand: 'Expand panel',
  noDataset: (id: string) => `No dataset named ${id}`,
  cantOpen: (title: string, detail: string) => `Can't open ${title} · ${detail}`,
  cantCopy: "Can't copy · clipboard blocked",
  badConfig: (detail: string) => `Can't read viewer.json · ${detail}`,
  framedApp: "Can't run inside another page",
  framedViewer: "Can't be embedded on this site",
  reading: 'Reading dataset',
};
