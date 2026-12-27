// The Datasets and Files pages (docs/contracts/datasets-files-pages.md): their words, the Datasets page's Saved column
// and Duplicate's memory check, and the Files page's model: kind names, the filter field and chips, Group by, sorting,
// the "Used by" summary, the rows a virtualized table draws. Pure: no Svelte, no backend (scripts/test-pages.mjs).
//
// Strings: the designer's spec (verbatim) unless marked "invented".
import { purposeOf, VIEW_TEXT, type FileItem, type Location, type UseRecord } from './filesView';
import { shortSha, type FileKind } from './files';
import { MEM_WARN, sizeText, usageText } from './memory';
import { fmtAgo, fmtCount, fmtSize } from './nb';
import { ORG_TEXT, ORGANISM_IDS, ORGANISMS, organismOf, PRESET_GENOMES } from './organisms';
import { findGenome, organismById, tagId, tagLabel, tagOrganism, type Registry } from './genomes';

/** A tag's organism. With `reg`: its registry genome's (an id, or plain text naming a genome: "mm10"), else the user's
 *  free-text choice; other plain text (a deleted entry's name) has none. Without: the rules' or the user's choice. */
function orgOfTag(t: string, orgMap: Readonly<Record<string, string>>, reg?: Registry): string | null {
  if (!reg) return organismOf(t, orgMap);
  const o = tagOrganism(t, reg) ?? findGenome(reg, t)?.organism_name;
  if (o) return o;
  const k = orgMap[t];
  return k ? (organismById(reg, ORGANISM_IDS[k] ?? '')?.name ?? k) : null;
}
const label = (t: string, reg?: Registry) => (reg ? tagLabel(t, reg) : t);

// ---------------------------------------------------------------- navigation

export const NAV_TEXT = {
  analyze: 'Analyze',
  datasets: 'Datasets',
  files: 'Files',
  genomes: 'Genomes',
  data: 'History & tables',
  workflows: 'Workflows',
  settings: 'Settings',
};

// ---------------------------------------------------------------- Datasets page

export const DS_TEXT = {
  title: 'Datasets',
  memorySettings: 'Memory settings',
  /** the accent tag on the current row */
  open: 'Open',
  colName: 'Name',
  colShape: 'Cells × genes',
  colMemory: 'Memory',
  colGenome: 'Genome',
  colSteps: 'Steps',
  colRestore: 'Restore points',
  colSaved: 'Saved',
  colLocation: 'Location',
  unsaved: 'Unsaved changes',
  never: 'Never',
  fingerprint: (sha: string) => `Fingerprint ${shortSha(sha)}`,
  opened: (when: string) => `Opened ${when}`, // invented ("Opened time")
  openHistory: 'Open History',
  noHistory: 'No steps yet', // invented (the details panel, an empty History)
  // the details panel's sections (docs/contracts/dataset-switcher.md, selected-state redesign)
  noTitle: 'No title',
  recentSteps: 'Recent steps',
  source: 'Source',
  editGenome: 'Edit', // the Genome section's link
  notLoaded: 'Not loaded', // the status line of a Not loaded dataset
  savedAgo: (ago: string) => `Saved ${ago.charAt(0).toLowerCase()}${ago.slice(1)}`, // "Saved 2 h ago"
  neverSaved: 'Never saved', // invented (the status line, nothing exported yet)
  /** the bulk summary: "2 datasets · 2.1 GB" (no size when none is in memory) */
  bulkSummary: (n: number, bytes: number | null) => `${n} datasets${bytes ? ` · ${sizeText(bytes)}` : ''}`,
  // the actions (details panel and ⋯)
  actOpen: 'Open',
  actRename: 'Rename',
  actSave: 'Save…',
  actExport: 'Export…',
  actDuplicate: 'Duplicate',
  actStartOver: 'Start over…',
  // docs/contracts/dataset-switcher.md §2
  actLoadOpen: 'Load and open',
  actLoad: 'Load',
  actUnload: 'Unload',
  actRemove: 'Remove',
  loadFirst: 'Load it first',
  selected: (n: number) => `${n} selected`,
  merge: 'Merge datasets…',
  mergeTwo: 'Select 2 or more',
  clearSelection: 'Clear selection',
  selectAll: 'Select all', // invented (the header checkbox; as the Files page's)
  select: (name: string) => `Select ${name}`, // invented (a row's checkbox; as the Files page's)
  rowMenu: (name: string) => `Actions for ${name}`, // invented (the ⋯ button's accessible name)
  copyName: (name: string) => `${name} copy`,
  /** "Duplicate pbmc-12k? · uses about 1.4 GB · 3.5 of 4.0 GB after" */
  dupConfirm: (name: string, bytes: number, after: number, limit: number) => `Duplicate ${name}? · uses about ${sizeText(bytes)} · ${usageText(after, limit)} after`,
  duplicated: (name: string) => `Duplicated as ${name}`,
  duplicating: (name: string) => `Duplicating ${name}`, // invented (the job line)
  cantDuplicate: (name: string, why: string) => `Can't duplicate ${name} · ${why}`, // invented
  cancel: 'Cancel',
  empty: 'No datasets open',
  openBtn: 'Open…',
  inBrowser: 'In this browser', // invented (the Location icon's tooltip; as the Files panel's)
  inKernel: 'In the kernel', // invented (the Location icon's tooltip)
  notInMemory: 'Not in memory', // invented (the Memory cell of a dataset in browser storage or not loaded)
  /** Duplicate off: the reasons (invented) */
  dupNotLoaded: 'Load into memory first',
  dupViewOnly: 'View only · load the data first',
  openFirst: 'Open it first', // invented (Start over… of a dataset that isn't the open one)
  alreadyOpen: 'Already open', // invented (Open on the current row)
};

/** The Saved column: "2 h ago" (exported then), amber "Unsaved changes" (changed since), or "Never". */
export function savedState(edit: '' | 'Modified' | 'Saved', savedAt: number | null | undefined, now: number): { text: string; warn: boolean } {
  if (edit === 'Modified') return { text: DS_TEXT.unsaved, warn: true };
  if (savedAt != null) return { text: fmtAgo(now - savedAt), warn: false };
  return { text: DS_TEXT.never, warn: false };
}

/** Duplicate's memory check: the memory in use after it (`used` + `bytes`), and whether that goes over 80 % of the limit
 *  (then it asks first). Unknown use or limit: no ask. */
export function duplicateCheck(used: number | null | undefined, limit: number | null | undefined, bytes: number): { ask: boolean; after: number | null } {
  if (used == null || !limit || limit <= 0) return { ask: false, after: null };
  const after = used + Math.max(0, bytes);
  return { ask: after / limit > MEM_WARN, after };
}

/** "pbmc-12k copy", then "pbmc-12k copy (2)", … (case-insensitive against the names in use). */
export function copyName(name: string, taken: readonly string[]): string {
  const used = (n: string) => taken.some((t) => t.toLowerCase() === n.toLowerCase());
  const base = DS_TEXT.copyName(name);
  if (!used(base)) return base;
  for (let i = 2; ; i++) if (!used(`${base} (${i})`)) return `${base} (${i})`;
}

// ---------------------------------------------------------------- Files page: kinds

export type PageKind = 'dataset' | 'mtx' | 'annotation' | 'table' | 'gene_table' | 'gene_set' | 'markers' | 'model' | 'workflow' | 'other';

export const PAGE_KINDS: PageKind[] = ['dataset', 'mtx', 'annotation', 'table', 'gene_table', 'gene_set', 'markers', 'model', 'workflow', 'other'];

export const KIND_NAMES: Record<PageKind, string> = {
  dataset: 'Dataset (.h5ad)',
  mtx: '10x matrix',
  annotation: 'Gene annotation (GFF/GTF)',
  table: 'Table',
  gene_table: 'Gene table',
  gene_set: 'Gene set',
  markers: 'Markers',
  model: 'Model',
  workflow: 'Workflow',
  other: 'Other',
};

/** A file's kind on the Files page: by its name first (a GFF / GTF, a 10x matrix, a workflow), else its library kind. */
export function pageKind(name: string, kind: FileKind): PageKind {
  const n = name.toLowerCase();
  if (/\.(gff3?|gtf)(\.gz)?$/.test(n)) return 'annotation';
  if (/\.mtx(\.gz)?$/.test(n) || /(^|[/_-])(barcodes|features)\.tsv(\.gz)?$/.test(n) || /\.h5$/.test(n)) return 'mtx';
  if (/\.toml$/.test(n)) return 'workflow';
  switch (kind) {
    case 'reference':
      return 'dataset';
    case 'table':
      return 'table';
    case 'gene_table':
      return 'gene_table';
    case 'gene_sets':
      return 'gene_set';
    case 'markers':
      return 'markers';
    case 'model':
      return 'model';
    default:
      return 'other';
  }
}

// ---------------------------------------------------------------- Files page: what a row shows

/** A Files page row's file: the Files panel's item and what the page adds. */
export interface PageItem {
  it: FileItem;
  kind: PageKind;
  /** the file's notes ('' none) */
  notes: string;
  /** ISO time: the latest of its copies' (a library file's added, a server file's modified) */
  modified: string;
  /** the organisms of its genome tags (read-only, derived) */
  organisms: string[];
  /** a gene table's source file name ('' none) */
  madeFrom: string;
  /** a resource's license ('' none) */
  license: string;
}

export function pageItem(it: FileItem, notes = '', orgMap: Readonly<Record<string, string>> = {}, reg?: Registry): PageItem {
  const times = [it.browser?.added ?? '', it.server?.modified ?? ''].filter((t) => !Number.isNaN(Date.parse(t)));
  const modified = times.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? '';
  const organisms = [...new Set(it.tags.map((t) => orgOfTag(t, orgMap, reg)).filter((o): o is string => !!o))];
  const meta = it.browser?.meta;
  return { it, kind: pageKind(it.name, it.kind), notes, modified, organisms, madeFrom: meta?.source?.name ?? '', license: meta?.hosted?.license ?? '' };
}

/** "Attach Metadata +1" (its latest use, then how many others); '' when never used. */
export function usedBySummary(used: readonly UseRecord[]): string {
  if (!used.length) return '';
  const last = used[used.length - 1].label;
  return used.length > 1 ? `${last} +${used.length - 1}` : last;
}

/** "Dec 15, 2026" ('' unknown) */
export function fmtModified(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** The middle-truncated name: the start (cut with an ellipsis by CSS) and the end kept whole (the extension and 4
 *  characters before it): "mouse_markers_for_clus" + "ters.csv". */
export function splitName(name: string): [string, string] {
  const ext = /(\.(csv|tsv|txt|gff3?|gtf|mtx)\.gz|\.[^.]{1,8})$/i.exec(name)?.[0] ?? '';
  const keep = Math.min(name.length, ext.length + 4);
  return [name.slice(0, name.length - keep), name.slice(name.length - keep)];
}

// ---------------------------------------------------------------- Files page: filters

export type ChipKey = 'genome' | 'kind' | 'location' | 'usedBy';
export const CHIPS: ChipKey[] = ['genome', 'kind', 'location', 'usedBy'];

export interface PageFilters {
  /** the filter field: name, notes, tags */
  text: string;
  genome: string | null;
  kind: PageKind | null;
  location: Location | null;
  usedBy: string | null;
}

export const NO_FILTERS: PageFilters = { text: '', genome: null, kind: null, location: null, usedBy: null };

export const FP_TEXT = {
  title: 'Files',
  filter: 'Filter files',
  groupBy: 'Group by',
  chip: { genome: 'Genome', kind: 'Kind', location: 'Location', usedBy: 'Used by' } as Record<ChipKey, string>,
  /** an active chip: "Genome: ME49" (its × clears it) */
  chipOn: (k: ChipKey, value: string) => `${FP_TEXT.chip[k]}: ${value}`,
  clearChip: (k: ChipKey) => `Clear ${FP_TEXT.chip[k]}`, // invented (the ×'s accessible name)
  any: 'Any', // invented (a chip menu's first item: no filter)
  notUsed: 'Not used', // as Files' FILES_TEXT.notUsed
  add: 'Add files',
  toBrowser: 'To this browser',
  toServer: 'To server',
  groupLabels: { purpose: "What it's for", kind: 'Kind', genome: 'Genome', organism: 'Organism', step: 'Step', location: 'Location', none: 'None' } as Record<PageGroupBy, string>,
  // the table
  colName: 'Name',
  colKind: 'Kind',
  colGenome: 'Genome',
  colSize: 'Size',
  colLocation: 'Location',
  colUsedBy: 'Used by',
  colModified: 'Modified',
  colOrganism: 'Organism',
  colMadeFrom: 'Made from',
  colLicense: 'License',
  colFingerprint: 'Fingerprint',
  colNotes: 'Notes',
  columns: 'Columns', // invented (the column menu's button)
  selectAll: 'Select all', // invented (the header checkbox)
  select: (name: string) => `Select ${name}`, // invented (a row's checkbox)
  expand: (label: string) => `Expand ${label}`, // invented (aria)
  collapse: (label: string) => `Collapse ${label}`, // invented (aria)
  // bulk
  selected: (n: number) => `${n} selected`,
  setGenome: 'Set genome…',
  copyToServer: 'Copy to server',
  copyToBrowser: 'Copy to this browser',
  download: 'Download',
  delete: 'Delete',
  clearSelection: 'Clear selection',
  deleteTitle: (n: number) => `Delete ${fmtCount(n, 'file')}?`,
  /** "they're removed from this browser and the server" (only the locations involved) */
  deleteLine: (locs: readonly Location[]) => `they're removed from ${locs.map((l) => (l === 'server' ? 'the server' : 'this browser')).join(' and ')}`,
  deleteConfirm: (n: number, locs: readonly Location[]) => `${FP_TEXT.deleteTitle(n)} · ${FP_TEXT.deleteLine(locs)}`,
  /** the delete's toast (Undo, 8 s): "Deleted markers.csv", "Deleted 3 files" */
  deleted: (n: number, name?: string) => (n === 1 && name ? `Deleted ${name}` : `Deleted ${fmtCount(n, 'file')}`),
  undo: 'Undo',
  // details
  kind: 'Kind',
  genome: 'Genome', // the chips editor's label
  organism: 'Organism',
  notes: 'Notes',
  notesPlaceholder: 'What this file is for',
  madeFrom: (name: string) => `Made from ${name} · Make gene table`,
  license: (l: string) => `License: ${l}`,
  citation: 'Citation', // invented (label)
  fingerprint: (sha: string) => `Fingerprint ${shortSha(sha)}`,
  locations: 'Locations', // invented (label)
  folder: 'Folder', // invented (a server file's folder, in the details: moves it)
  usedBy: 'Used by',
  notUsedYet: 'Not used', // as Files
  makeTable: 'Make gene table…',
  useAttach: 'Use in Attach Metadata',
  useGeneInfo: 'Use in Attach gene info',
  openDatasetFirst: 'Open a dataset first', // Use in … with no dataset (HANDOFF "Start page reaches stored data")
  noStep: 'No such step here', // invented (Use in … without the step)
  rename: 'Rename', // invented (the name's in-place field)
  nFiles: (n: number) => fmtCount(n, 'file'),
  totalSize: (bytes: number) => fmtSize(bytes),
  // empty states
  empty: 'No files yet · drop them here or use Add files',
  noMatch: 'No files match',
  clearFilters: 'Clear filters',
  // the drop's ask with a server
  dropAsk: (n: number) => `Add ${fmtCount(n, 'file')}`, // invented (title)
  browser: VIEW_TEXT.browser,
  server: VIEW_TEXT.server,
  onBrowser: VIEW_TEXT.onBrowser,
  onServer: VIEW_TEXT.onServer,
};

/** A file passes the filter field and every active chip. The field: any word of it in the name, notes or tags
 *  (case-insensitive). */
export function matches(p: PageItem, f: PageFilters, reg?: Registry): boolean {
  const q = f.text.trim().toLowerCase();
  if (q) {
    const hay = [p.it.name, p.notes, ...p.it.tags, ...p.it.tags.map((t) => label(t, reg))].join('\n').toLowerCase();
    if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (f.genome != null && (f.genome === ORG_TEXT.untagged ? p.it.tags.length > 0 : !p.it.tags.includes(reg ? tagId(f.genome, reg) : f.genome))) return false;
  if (f.kind != null && p.kind !== f.kind) return false;
  if (f.location != null && !p.it.locations.includes(f.location)) return false;
  if (f.usedBy != null && (f.usedBy === FP_TEXT.notUsed ? p.it.used.length > 0 : !p.it.used.some((u) => u.label === f.usedBy))) return false;
  return true;
}

export const anyFilter = (f: PageFilters): boolean => !!f.text.trim() || CHIPS.some((k) => f[k] != null);

/** The values a chip's menu offers (from the files there are): genomes (presets first, "No genome" last), kinds in
 *  order, locations, the steps that used a file ("Not used" last). */
export function chipOptions(items: readonly PageItem[], k: ChipKey, reg?: Registry): string[] {
  switch (k) {
    case 'genome': {
      const tags = [...new Set(items.flatMap((p) => p.it.tags))];
      // the registry's built-ins in order, else the presets'; then the rest by name
      const order = reg ? reg.genomes.filter((g) => g.id.startsWith('builtin:') && !g.organism_level).map((g) => g.id) : [...PRESET_GENOMES];
      const rank = (t: string) => (order.includes(t) ? order.indexOf(t) : order.length);
      tags.sort((a, b) => rank(a) - rank(b) || label(a, reg).localeCompare(label(b, reg)));
      return items.some((p) => !p.it.tags.length) ? [...tags, ORG_TEXT.untagged] : tags;
    }
    case 'kind':
      return PAGE_KINDS.filter((x) => items.some((p) => p.kind === x));
    case 'location':
      return (['browser', 'server'] as Location[]).filter((l) => items.some((p) => p.it.locations.includes(l)));
    case 'usedBy': {
      const labels = [...new Set(items.flatMap((p) => p.it.used.map((u) => u.label)))].sort((a, b) => a.localeCompare(b));
      return items.some((p) => !p.it.used.length) ? [...labels, FP_TEXT.notUsed] : labels;
    }
  }
}

/** A chip value as shown: a kind's name, a location's ("This browser", "Server"), else as it is. */
export function chipValueText(k: ChipKey, v: string, reg?: Registry): string {
  if (k === 'kind') return KIND_NAMES[v as PageKind] ?? v;
  if (k === 'location') return v === 'server' ? FP_TEXT.server : FP_TEXT.browser;
  if (k === 'genome') return label(v, reg);
  return v;
}

// ---------------------------------------------------------------- Files page: grouping

export type PageGroupBy = 'purpose' | 'kind' | 'genome' | 'organism' | 'step' | 'location' | 'none';
export const PAGE_GROUP_BYS: PageGroupBy[] = ['purpose', 'kind', 'genome', 'organism', 'step', 'location', 'none'];
export const DEFAULT_PAGE_GROUP: PageGroupBy = 'purpose';

export interface PageGroup {
  id: string;
  label: string;
  items: PageItem[];
}

const PURPOSES: [string, string][] = [
  ['cells', VIEW_TEXT.purpose.cells],
  ['sets', VIEW_TEXT.purpose.sets],
  ['reference', VIEW_TEXT.purpose.reference],
  ['models', VIEW_TEXT.purpose.models],
  ['geneinfo', VIEW_TEXT.purpose.geneinfo],
  ['other', VIEW_TEXT.purpose.other],
];

/** The groups (empty ones left out); a file in several genomes, organisms, steps or locations shows in each. None: one
 *  group, id "all". */
export function groupItems(items: readonly PageItem[], by: PageGroupBy, orgMap: Readonly<Record<string, string>> = {}, steps: readonly { name: string; label: string }[] = [], reg?: Registry): PageGroup[] {
  const nonEmpty = (gs: PageGroup[]) => gs.filter((g) => g.items.length > 0);
  switch (by) {
    case 'purpose':
      return nonEmpty(PURPOSES.map(([id, label]) => ({ id, label, items: items.filter((p) => purposeOf(p.it.kind) === id) })));
    case 'kind':
      return nonEmpty(PAGE_KINDS.map((k) => ({ id: `kind:${k}`, label: KIND_NAMES[k], items: items.filter((p) => p.kind === k) })));
    case 'genome': {
      const tags = chipOptions(items, 'genome', reg).filter((t) => t !== ORG_TEXT.untagged);
      return nonEmpty([...tags.map((t) => ({ id: `genome:${t}`, label: label(t, reg), items: items.filter((p) => p.it.tags.includes(t)) })), { id: 'untagged', label: ORG_TEXT.untagged, items: items.filter((p) => !p.it.tags.length) }]);
    }
    case 'organism': {
      const orgOf = (t: string) => orgOfTag(t, orgMap, reg) ?? ORG_TEXT.otherOrganism;
      const labels = [...new Set(items.flatMap((p) => p.it.tags.map(orgOf)))];
      const known = reg ? reg.organisms.filter((o) => o.id.startsWith('builtin:')).map((o) => o.name) : [...ORGANISMS];
      const rank = (l: string) => (l === ORG_TEXT.otherOrganism ? known.length + 1 : known.includes(l) ? known.indexOf(l) : known.length);
      labels.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      return nonEmpty([...labels.map((l) => ({ id: `org:${l}`, label: l, items: items.filter((p) => p.it.tags.some((t) => orgOf(t) === l)) })), { id: 'untagged', label: ORG_TEXT.untagged, items: items.filter((p) => !p.it.tags.length) }]);
    }
    case 'step': {
      const order: { name: string; label: string }[] = [...steps];
      for (const p of items) for (const s of p.it.steps) if (!order.some((x) => x.name === s.name)) order.push(s);
      return nonEmpty([
        ...order.map((s) => ({ id: `step:${s.name}`, label: s.label, items: items.filter((p) => p.it.steps.some((x) => x.name === s.name)) })),
        { id: 'nostep', label: VIEW_TEXT.noStep, items: items.filter((p) => !p.it.steps.length) },
      ]);
    }
    case 'location':
      return nonEmpty([
        { id: 'browser', label: FP_TEXT.browser, items: items.filter((p) => p.it.locations.includes('browser')) },
        { id: 'server', label: FP_TEXT.server, items: items.filter((p) => p.it.locations.includes('server')) },
      ]);
    default:
      return [{ id: 'all', label: '', items: [...items] }];
  }
}

// ---------------------------------------------------------------- Files page: sorting

export type SortKey = 'name' | 'kind' | 'genome' | 'size' | 'location' | 'used' | 'modified' | 'organism' | 'madeFrom' | 'license' | 'fingerprint' | 'notes';
export interface Sort {
  key: SortKey;
  desc: boolean;
}
export const DEFAULT_SORT: Sort = { key: 'name', desc: false };

/** The column menu's extra columns, in order. */
export type ExtraCol = 'organism' | 'madeFrom' | 'license' | 'fingerprint' | 'notes';
export const EXTRA_COLS: ExtraCol[] = ['organism', 'madeFrom', 'license', 'fingerprint', 'notes'];
export const EXTRA_LABEL: Record<ExtraCol, string> = {
  organism: FP_TEXT.colOrganism,
  madeFrom: FP_TEXT.colMadeFrom,
  license: FP_TEXT.colLicense,
  fingerprint: FP_TEXT.colFingerprint,
  notes: FP_TEXT.colNotes,
};

const text = (s: string) => s.toLowerCase();

/** A row's sort value: text or a number; null sorts last whichever way. */
function sortValue(p: PageItem, k: SortKey, reg?: Registry): string | number | null {
  switch (k) {
    case 'name':
      return text(p.it.name);
    case 'kind':
      return PAGE_KINDS.indexOf(p.kind);
    case 'genome':
      return p.it.tags.length ? text(p.it.tags.map((t) => label(t, reg)).join(',')) : null;
    case 'size':
      return p.it.size;
    case 'location':
      // this browser, both, the server
      return p.it.locations.length === 2 ? 1 : p.it.locations[0] === 'browser' ? 0 : 2;
    case 'used':
      return p.it.used.length ? text(usedBySummary(p.it.used)) : null;
    case 'modified': {
      const t = Date.parse(p.modified);
      return Number.isNaN(t) ? null : t;
    }
    case 'organism':
      return p.organisms.length ? text(p.organisms.join(',')) : null;
    case 'madeFrom':
      return p.madeFrom ? text(p.madeFrom) : null;
    case 'license':
      return p.license ? text(p.license) : null;
    case 'fingerprint':
      return p.it.sha256 ?? null;
    case 'notes':
      return p.notes ? text(p.notes) : null;
  }
}

/** Sorted by `s` (empty values last either way), ties by name. */
export function sortItems(items: readonly PageItem[], s: Sort, reg?: Registry): PageItem[] {
  const byName = (a: PageItem, b: PageItem) => a.it.name.localeCompare(b.it.name, undefined, { sensitivity: 'base' }) || a.it.key.localeCompare(b.it.key);
  return [...items].sort((a, b) => {
    const x = sortValue(a, s.key, reg);
    const y = sortValue(b, s.key, reg);
    if (x == null || y == null) return x == null && y == null ? byName(a, b) : x == null ? 1 : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return (s.desc ? -c : c) || byName(a, b);
  });
}

/** Clicking a column header: sorted by it, a second click the other way. */
export const nextSort = (s: Sort, key: SortKey): Sort => (s.key === key ? { key, desc: !s.desc } : { key, desc: key === 'size' || key === 'modified' });

// ---------------------------------------------------------------- Files page: the rows

export type PageRow = { type: 'group'; id: string; group: string; label: string; count: number; collapsed: boolean } | { type: 'file'; id: string; group: string; p: PageItem };

/** What the table draws, in order: each group's header row (with its count; not for None), then its files unless
 *  collapsed. Filtered and sorted first. */
export function pageRows(
  items: readonly PageItem[],
  o: { filters: PageFilters; groupBy: PageGroupBy; sort: Sort; collapsed?: readonly string[]; orgMap?: Readonly<Record<string, string>>; steps?: readonly { name: string; label: string }[]; reg?: Registry },
): PageRow[] {
  const pass = sortItems(
    items.filter((p) => matches(p, o.filters, o.reg)),
    o.sort,
    o.reg,
  );
  const groups = groupItems(pass, o.groupBy, o.orgMap, o.steps, o.reg);
  const shut = new Set(o.collapsed ?? []);
  const rows: PageRow[] = [];
  for (const g of groups) {
    const collapsed = o.groupBy !== 'none' && shut.has(g.id);
    if (o.groupBy !== 'none') rows.push({ type: 'group', id: `g:${g.id}`, group: g.id, label: g.label, count: g.items.length, collapsed });
    if (!collapsed) for (const p of g.items) rows.push({ type: 'file', id: `${g.id}|${p.it.key}`, group: g.id, p });
  }
  return rows;
}

/** The rows a virtualized list draws: from `start` to `end` (exclusive), with the space above and below them. Rows are
 *  `rowH` px; `overscan` more on each side. */
export function windowRows(total: number, rowH: number, scrollTop: number, viewH: number, overscan = 8): { start: number; end: number; padTop: number; padBottom: number } {
  const first = Math.floor(Math.max(0, scrollTop) / rowH);
  const n = Math.ceil(Math.max(0, viewH) / rowH) + 1;
  const start = Math.max(0, Math.min(total, first - overscan));
  const end = Math.max(start, Math.min(total, first + n + overscan));
  return { start, end, padTop: start * rowH, padBottom: (total - end) * rowH };
}
