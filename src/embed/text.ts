// The embed's strings, verbatim from the build spec (sclab-web-mockups/embed-viewer/SPEC.md §4); the ones marked
// "invented" are not in it. A number and its unit are joined by a no-break space.
import { GROUP_LABELS_TEXT } from '../lib/plot/cutLabel';

const NB = '\u00a0';
/** the app's number formatting (clock.svelte.ts fmtInt): thousands separators */
const fmtInt = (n: number) => n.toLocaleString('en-US');

/** Words of a band, column names apart (shown in mono). */
export interface TextPart {
  t: string;
  mono?: boolean;
}

export const EMBED_TEXT = {
  // control row
  plotType: 'Plot type',
  plots: { embedding: 'Embedding', scatter: 'Scatter', hist: 'Histogram', density: 'Density', violin: 'Violin', violins: 'Violins by group', strip: 'Strip', trend: 'Trend', dots: 'Dot plot' },
  groups: { cells: 'Cells', dist: 'Distribution', genes: 'Genes' },
  fields: { color: 'Color', basis: 'Basis', x: 'X', y: 'Y', value: 'Value', gene: 'Gene', genes: 'Genes', group: 'Group by', split: 'Split by', fit: 'Fit', layer: 'Layer' },
  none: 'None',
  loess: 'LOESS',
  nGenes: (n: number) => `${n} genes`,
  searchAll: 'Search columns and genes',
  searchColumns: 'Search columns',
  searchGenes: 'Search genes',
  pickerColumns: 'Columns',
  pickerGenes: 'Genes',
  typeToSearch: (n: number) => `Type to search ${n.toLocaleString('en-US')} genes`,
  genesMax: (n: number) => `${n} genes at most`,
  noMatch: 'No match',
  splineLine: 'Spline fit · in the viewer',
  needsGeneCopy: 'Needs a gene-indexed copy',
  genesNeedCopy: 'Genes need a gene-indexed copy · the viewer has them',
  options: 'Options',
  more: 'More',
  legend: 'Legend',
  enlarge: 'Enlarge',
  close: 'Close',
  fullscreen: 'Fullscreen',
  exitFullscreen: 'Exit fullscreen',
  explore: 'Explore in viewer ↗',
  exploreIcon: 'Explore in viewer',
  resetZoom: 'Reset zoom',
  // 3D embeddings (SPEC §2.11)
  /** the 2D | 3D switch's accessible name; also its row in Options */
  dimensions: 'Dimensions',
  dims2: '2D',
  dims3: '3D',
  resetView: 'Reset view',
  twoFingersTurn: 'Use two fingers to turn the plot',
  no3d: "3D isn't available in this browser · showing 1 and 2",
  /** the end of a 3D plot's accessible name */
  label3d: ' · 3D',
  /** a histogram's and a density's y title (the mock's) */
  cellsAxis: 'Cells',
  // attribution row
  badge: 'sclab',
  dataFrom: 'Data from',
  meta: (title: string, cells: number, genes: number | null) => `${title} · ${cells.toLocaleString('en-US')}${genes === null ? ' cells' : ` × ${genes.toLocaleString('en-US')}`}`,
  phoneMeta: 'Open on a computer',
  // states
  loading: 'Loading ·',
  stillLoading: (host: string) => [`Still loading ·`, host, 'is slow'] as const,
  noSrc: ['No data address', 'Add src= with the https address of a Zarr store'],
  notHttps: 'Only https addresses can be shown',
  blocked: (host: string) => [`Can't show data from ${host}`, `This host is blocked on ${typeof location === 'undefined' ? 'this embed' : location.host}`],
  cantReach: (host: string) => `Can't reach ${host}`,
  unreachable: "No answer, or the host doesn't allow requests from other sites (CORS)",
  timeout: (s: number) => `No answer in ${s}${NB}s`,
  http: (status: number) => `The host answered HTTP ${status}`,
  notZarr: 'Not a Zarr store',
  notZarrWhy: 'The embed reads Zarr only · no zarr.json or .zmetadata at this address',
  notZarrH5ad: 'The embed reads Zarr only · .h5ad files open in the viewer',
  /** Zarr without consolidated metadata (its arrays can't be listed) */
  notConsolidated: 'Not readable here · the store has no consolidated metadata',
  notAnnData: ['Not an AnnData Zarr', 'This Zarr store has no cell and gene tables (obs, var)'],
  tooLarge: 'Too large to preview',
  tooLargeWhy: (n: number, cap: number) => `${n.toLocaleString('en-US')} cells · limit ${cap.toLocaleString('en-US')}`,
  noEmbedding: 'No embedding in the file',
  noEmbeddingWhy: 'Columns can still be plotted',
  geneCopy: ['Gene plots need a gene-indexed copy', 'This dataset is stored by cell and is too large to read one gene here'],
  /** the fetch-failed band: "Can't load <name> ·", the host, "didn't answer" */
  cantLoad: (name: string) => `Can't load ${name} ·`,
  didntAnswer: "didn't answer",
  /** invented: the band when the data itself is refused (a codec off the allowlist, a cap) */
  cantRead: (name: string) => `Can't load ${name} · not readable in the embed`,
  retry: 'Retry',
  dismiss: 'Dismiss',
  noGenes: 'No genes in this preview · the viewer has them',
  spline: 'Spline fit needs the viewer · showing LOESS',
  notIn: (names: string[]) => `Not in this dataset: ${names.join(', ')}`,
  ctrlZoom: 'Ctrl + scroll to zoom',
  cmdZoom: '⌘ + scroll to zoom',
  twoFingers: 'Use two fingers to move the plot',
  tooSmall: `Too small for a plot · 320 × 200${NB}px at least`,
  /** the dot plot legend's sizes (the app's) */
  pctExpressing: '% expressing',
  /** a gene plot without cells to draw (the app's Genes tab) */
  noCells: 'No cells',
  /** Mockups': the limit bands, column names apart (mono) */
  groupsMax: (col: string, n: number, cap: number): TextPart[] => [{ t: col, mono: true }, { t: ` has ${fmtInt(n)} groups · ${cap} at most` }],
  valuesMax: (col: string, n: number, cap: number): TextPart[] => [{ t: col, mono: true }, { t: ` has ${fmtInt(n)} values · ${cap} at most` }],
  combosMax: (col: string, split: string, n: number, cap: number): TextPart[] => [{ t: col, mono: true }, { t: ' × ' }, { t: split, mono: true }, { t: ` makes ${fmtInt(n)} groups · ${cap} at most` }],
  /** Mockups': a split with violins under SPLIT_MIN_PX wide, drawn unsplit */
  tooNarrow: (split: string) => `Too narrow to split by ${split} · enlarge or explore in viewer`,
  /** Mockups': Trend with fewer than MIN_FIT cells */
  fitFew: 'Fit needs 50 or more cells · showing bins only',
  /** invented: the plot's accessible name */
  plotLabel: (what: string) => `Plot · ${what}`,
  /** Mockups' (HANDOFF "Group labels …"): the plot's accessible description, the group names in full, 50 at most then
   *  "and 12 more" (the app's text: cutLabel.ts) */
  groupNames: GROUP_LABELS_TEXT.groups,
} as const;
