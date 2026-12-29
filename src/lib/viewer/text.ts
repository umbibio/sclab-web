// The viewer's words: the designer's spec (url-args-viewer-ui.md §3–4) verbatim, the rest invented in the house style
// (docs/contracts/wording.md; listed in docs/contracts/viewer.md). No imports: src/main.ts shows some before the app loads.
import type { ViewerDataset } from './config';

const int = (n: number) => n.toLocaleString('en-US');
const NB = '\u00a0';
/** "1:23" (minutes and seconds) */
export const clockText = (secs: number) => {
  const s = Math.max(0, Math.floor(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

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

  // the viewer tier (sclab-web-mockups/embed-viewer/SPEC.md §3.1, §3.3, §3.4, §3.10), verbatim
  dataFrom: (host: string) => `Data from ${host}`,
  /** invented: "Open this dataset?" canceled */
  notOpened: 'Not opened',
  blockedHost: (host: string) => `Can't show data from ${host} · this host is blocked`,
  unsupported: 'Unsupported file type · use Zarr or .h5ad',
  tooLargeFile: (size: string, cap: string) => `Too large for the viewer · ${size} · limit ${cap}`,
  /** the plot area until the first plot draws (the embed's loading state, SPEC §2.6) */
  loading: (host: string) => `Loading · ${host}`,
  stillLoading: (host: string) => `Still loading · ${host} is slow`,
  // Python loads later (§3.10)
  startingPy: 'Starting Python…',
  startingPct: (pct: number) => `Starting Python · ${Math.round(pct)}%`,
  waitingPy: 'Waiting for Python',
  pyFirst: ` · Python starts first, about 20${NB}s`,
  pyFailed: "Python didn't start",
  needsPy: "Needs Python · it didn't start",
  // Temporary analyses (§3.2, §3.3)
  analyze: 'Analyze',
  temporary: 'Temporary',
  temporaryTip: 'Temporary · not saved · gone when this page closes',
  stayInPage: 'Results stay in this page · never saved',
  de: 'DE',
  score: 'Gene list score',
  compare: 'Compare',
  selVsRest: 'Selection vs rest',
  groups: 'Groups',
  groupBy: 'Group by',
  group: 'Group',
  allGroups: 'All groups',
  reference: 'Reference',
  rest: 'Rest',
  method: 'Method',
  layer: 'Layer',
  /** invented: the Layer field's first choice (Python's default layer, as a gene is colored) */
  defaultLayer: 'Default',
  genes: 'Genes',
  name: 'Name',
  run: 'Run',
  selection: (n: number) => `Selection · ${int(n)} cells`,
  genesPlaceholder: 'Paste genes · one per line or comma-separated',
  genesFound: (found: number, asked: number, missing: string[]) => `${found} of ${asked} genes found${missing.length ? ` · not found: ${missing.join(', ')}` : ''}`,
  scoreName: (n: number) => `Score ${n}`,
  under5: `Under 5${NB}s`,
  aboutSecs: (text: string) => `About ${text} · in the browser`,
  longRun: " · can't be stopped, only closed",
  selectFirst: 'Select cells first',
  chooseGroup: 'Choose a group',
  pasteFirst: 'Paste genes first',
  noGenesFound: 'No genes found in this dataset',
  // SPEC §3.3 ends it "· Open in sclab": that button comes with pass 2 (no interim string in the SPEC)
  tooLargeAnalyze: 'Too large to analyze in the browser',
  // the stored-results browser (§3.5): empty, and the temporary group
  noStoredResults: 'No stored results in this dataset',
  analyzeRuns: 'Analyze runs a temporary DE or gene list score',
  temporaryGroup: (n: number) => `Temporary · ${n}`,
  scoreRow: (found: number, asked: number) => `Gene list score · ${found} of ${asked} genes`,
  // entry points (§3.3)
  deVsRest: 'DE vs rest',
  // signed addresses (§3.12)
  signed: 'signed',
  cantLinkSigned: "Can't link · signed address",
  cantEmbedSigned: "Can't embed · signed address",
  isRunning: (name: string) => `${name} is running`,
  deSelName: 'DE · selection vs rest',
  deGroupName: (col: string, group: string, ref: string) => `DE · ${col} · ${group} vs ${ref === 'rest' ? 'rest' : ref}`,
  deAllName: (col: string, n: number, ref: string) => `DE · ${col} · ${n} groups vs ${ref === 'rest' ? 'rest' : ref}`,
  settingsLine: (cells: number, method: string, layer: string) => `${int(cells)} cells vs rest · ${method} · ${layer}`,
  finished: (name: string) => `${name} finished`,
  viewResults: 'View results',
  scoreAdded: (name: string) => `${name} added · temporary`,
  failed: (line: string) => `Failed · ${line}`,
  details: 'Details',
  // Closing during a long one (§3.4)
  runningFor: (secs: number) => `Running · ${clockText(secs)}`,
  cantStop: "Can't be stopped in the viewer · Close ends it and restarts Python",
  plotsWait: 'Plots that need new data wait until it ends',
  waitingFor: (name: string) => `Waiting for ${name}`,
  jobChip: (kind: string, secs: number) => `${kind} · ${clockText(secs)}`,
  closeTitle: 'Close this analysis?',
  closeBody: (name: string) => `${name} is still running · closing ends it and restarts Python`,
  closeKept: 'Open tabs, pins and finished temporary results stay',
  /** the spec's alternative line (§3.4): finished DE tables live in Python, so a restart loses them */
  closeLost: 'Open tabs and pins stay · other temporary results are lost',
  keepRunning: 'Keep running',
  closeRestart: 'Close and restart',
  stopped: (name: string) => `Stopped · ${name}`,
};
