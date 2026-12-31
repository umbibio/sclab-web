// The Files library (Settings → Files, the file field of steps): files steps can use, kept by this browser (OPFS
// sclab-files/<sha256>/, storage/library.ts) or on a kernel's server (<root>/.sclab/files/<sha256>/, sclab_web/files.py).
//
// History convention (docs: here and sclab_web/files.py). sclab records a step's params as they were set (only its
// schema's params, so a sibling param would be dropped), and its Attach Metadata reads `path` as a file path. A library
// file therefore goes to a step as a content-addressed path that names both its fingerprint and its name:
//     <files root>/<sha256>/<name>        browser: /files/<sha256>/<name> (Pyodide's FS, mounted on demand)
//                                         kernel:  <root>/.sclab/files/<sha256>/<name>
// so the History entry records {name, sha256} inside the path. `libRef` reads them back. Each backend maps any such path
// to its own copy by sha256 (a rename or a backend move never breaks a replay), then by name (status "changed": same
// name, another fingerprint), else "missing". The generated code reads the plain file name, with the sha256 in a
// comment (files.code_names), so a notebook next to the file works.
//
// Strings: the designer's spec and review (Files, 2026-12-15) unless marked "invented".
import { fmtCount, fmtSize, GB, KB, MB, sizePair } from './nb';
import { ORG_TEXT } from './organisms';
import { DESC_COLS } from './state/geneLabels';

/** `gene_table`: reserved (a gene info table, from a GTF/GFF; spec 2026-12-17): its label and icon exist, no step
 *  takes it yet and Add file doesn't offer it. */
export type FileKind = 'table' | 'markers' | 'gene_sets' | 'model' | 'reference' | 'gene_table' | 'other';

export const FILE_KINDS: FileKind[] = ['markers', 'gene_sets', 'table', 'model', 'reference', 'other'];

/** The server files a step's field of each kind can pick (the others listed greyed out, as Browse does for tables).
 *  A .zarr store is a folder: the library holds files, so only a single-file .zarr is taken. */
export const KIND_FILES: Record<FileKind, RegExp> = {
  markers: /\.(csv|tsv|txt|gz|xlsx)$/i,
  table: /\.(csv|tsv|txt|gz|xlsx)$/i,
  gene_sets: /\.gmt$/i,
  model: /\.(pkl|pt)$/i,
  reference: /\.(h5ad|zarr)$/i,
  gene_table: /\.(csv|tsv|txt|gz|xlsx|gtf|gff3?)$/i,
  other: /./,
};
/** Settings → Add server file…: any file */
export const anyFile = (_name: string): boolean => true;
export const kindAccepts = (kind: FileKind | FileKind[]) => (name: string): boolean =>
  (Array.isArray(kind) ? kind : [kind]).some((k) => KIND_FILES[k].test(name) || (k === 'reference' && isPluginDataset(name.toLowerCase())));
/** The kind a file gets from a field that takes `kinds` (scType's Markers: Marker table or Gene sets): its detected kind
 *  when the field takes it, else the field's first. */
export function kindFor(kinds: FileKind[], name: string, head = ''): FileKind {
  const k = detectKind(name, head);
  return kinds.includes(k) ? k : kinds[0];
}

/** The field of a File param (sclab dev74 `schema.File`: `accept`, the suffixes it takes, e.g. [".csv", ".csv.gz"];
 *  `kind`, a free hint such as "table", "markers", "h5ad"), for any step, a plugin's too:
 *  - `kinds`: the Files kinds its picker lists: the hint's ("h5ad" a Reference dataset; an unknown hint, or none: the
 *    kinds of the suffixes it takes), plus Gene sets when it takes .gmt (scType's Markers);
 *  - `accept`: the upload's accept attribute (".csv.gz" offered as ".gz" too: a browser matches the last suffix);
 *  - `takes`: the files it takes, by `accept` (none given: by its kinds), in its picker and its file dialog. */
export interface FileParamField {
  kinds: FileKind[];
  accept: string;
  takes: (name: string) => boolean;
}
const KIND_HINT: Record<string, FileKind> = {
  table: 'table',
  markers: 'markers',
  gene_sets: 'gene_sets',
  gmt: 'gene_sets',
  model: 'model',
  reference: 'reference',
  h5ad: 'reference',
  dataset: 'reference',
  gene_table: 'gene_table',
  genes: 'gene_table',
  annotation: 'gene_table', // sclab's Attach Gene Info: a GFF / GTF or a gene table
};
export function fileParamField(p: { kind?: unknown; accept?: unknown; [field: string]: unknown }): FileParamField {
  const suffixes = (Array.isArray(p.accept) ? p.accept : []).filter((x): x is string => typeof x === 'string' && x.startsWith('.')).map((x) => x.toLowerCase());
  const hint = typeof p.kind === 'string' ? KIND_HINT[p.kind.toLowerCase()] : undefined;
  const bySuffix = [...new Set(suffixes.map((x) => detectKind(`file${x.replace(/\.gz$/, '')}`)))];
  const kinds: FileKind[] = hint ? [hint] : bySuffix.filter((k) => k !== 'other');
  if (suffixes.some((x) => /^\.(gmt|gmx)(\.gz)?$/.test(x)) && !kinds.includes('gene_sets')) kinds.push('gene_sets');
  if (!kinds.length) kinds.push('other');
  const accept = [...new Set(suffixes.flatMap((x) => (x.split('.').length > 2 ? [x, `.${x.split('.').pop()}`] : [x])))].join(',');
  const takes = suffixes.length ? (name: string) => suffixes.some((x) => name.toLowerCase().endsWith(x)) : kindAccepts(kinds);
  return { kinds, accept, takes };
}

/** The Kind column and select ("other" shows only where a file has it). */
export const KIND_LABEL: Record<FileKind, string> = {
  markers: 'Marker table',
  gene_sets: 'Gene sets',
  table: 'Cell table',
  model: 'Model',
  reference: 'Reference dataset',
  gene_table: 'Gene table',
  other: 'Other',
};

/** One step that used a library file (recorded after its run: files.use). */
export interface FileUse {
  /** the dataset's name */
  dataset: string;
  /** the step (sclab's name) and its workflow slot, if any */
  step: string;
  slot?: string | null;
  /** its label as History shows it */
  label: string;
}

/** A file of the library. `path`: where this backend's Python reads it (the step's param). */
export interface LibraryFile {
  name: string;
  kind: FileKind;
  size: number;
  sha256: string;
  /** ISO time */
  added: string;
  used_by: FileUse[];
  path: string;
  /** organism tags the user set (Organisms…, a confirmed suggestion); [] means none (no suggestion shown); absent:
   *  never set (the guess, organisms.ts, is shown as a suggestion) */
  organisms?: string[] | null;
  /** what it was made from or where it came from (docs/contracts/gene-info.md): absent for an ordinary upload */
  meta?: FileMeta;
}

/** A file's meta (files.set_meta). `source`: a gene table made from a GFF / GTF (Make gene table: the file's name and
 *  fingerprint, the options). `hosted`: a hosted gene table (Add gene info: its catalog entry's name, license, citation),
 *  shown like a built-in resource's. */
export interface FileMeta {
  source?: { name: string; sha256: string | null; feature: string; id_from: string; columns: string[]; location: boolean };
  hosted?: { id: string; name: string; source: string; release: string; genome: string; organism: string; license: string; citation: string; url: string };
  /** a gene info file of Attach gene info (specs gene-aliases.md §2): its role, the registry genome it was dropped on
   *  or downloaded for, its release ("PlasmoDB 72", '' none) and hosted stem ('' none) */
  gene_info?: { role: 'gene_info' | 'aliases'; genome: string; release: string; stem: string };
  /** the Files page's Notes ("What this file is for"); absent: none */
  notes?: string;
}

/** files.read_preview */
export type FilePreview =
  | { kind: 'table'; columns: string[]; rows: string[][]; n_rows: number | null; n_cols: number }
  | { kind: 'gene_sets'; n_sets: number; median_genes: number; names: string[] }
  | { kind: 'none' };

export type ResolveStatus = 'ok' | 'missing' | 'changed';

/** A library path's fingerprint and name: `<anything>/files/<sha256>/<name>`; null for any other path. */
export function libRef(path: unknown): { sha256: string; name: string } | null {
  if (typeof path !== 'string') return null;
  const m = /(?:^|\/)files\/([0-9a-f]{64})\/([^/]+)$/.exec(path);
  return m ? { sha256: m[1], name: m[2] } : null;
}

/** Where the browser's Python reads a library file. */
export const PYODIDE_FILES = '/files';
export const pyodidePath = (sha256: string, name: string) => `${PYODIDE_FILES}/${sha256}/${name}`;

/** Library refs anywhere in `v` (a step's params, a History entry). */
export function refsIn(v: unknown, out: { sha256: string; name: string }[] = []): { sha256: string; name: string }[] {
  if (typeof v === 'string') {
    const r = libRef(v);
    if (r && !out.some((o) => o.sha256 === r.sha256)) out.push(r);
  } else if (Array.isArray(v)) for (const x of v) refsIn(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) refsIn(x, out);
  return out;
}

/** `v` with every library path replaced by `map(ref)` (undefined: kept). */
export function mapRefs(v: unknown, map: (r: { sha256: string; name: string }, path: string) => string | undefined): unknown {
  if (typeof v === 'string') {
    const r = libRef(v);
    return r ? (map(r, v) ?? v) : v;
  }
  if (Array.isArray(v)) return v.map((x) => mapRefs(x, map));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapRefs(x, map)]));
  return v;
}

/** "3f2a…9c1d" */
/** A piece of a History row's params: `mono` code, `muted` secondary, `title` its tooltip. */
export interface Segment {
  text: string;
  mono?: boolean;
  muted?: boolean;
  title?: string;
  /** a line break in the History cell (`text`: what plain text joins the lines with) */
  br?: boolean;
}
export const segmentsText = (parts: Segment[]) => parts.map((x) => x.text).join('');

/** A file as History names it: its name and full fingerprint (a History params value). */
export class HistoryFile {
  constructor(
    readonly name: string,
    readonly sha256: string,
  ) {}
}
/** "meta.csv · 3f2a9c1d" in parts: the name in monospace, the fingerprint muted with the full sha256 as its tooltip. */
export const fileSegments = (f: HistoryFile): Segment[] => [
  { text: f.name, mono: true },
  { text: ' · ' },
  { text: f.sha256.slice(0, 8), mono: true, muted: true, title: FILES_TEXT.historyShaTip(f.sha256) },
];

/** A History param that names a resource (sclab dev76 `<prefix>_resource`: a file a plugin offers, fetched into
 *  sclab's cache): its name and the param's prefix ("markers"). */
export class HistoryResource {
  constructor(
    readonly name: string,
    readonly prefix: string,
  ) {}
}
/** "markers = ScTypeDB full (built-in)" in parts (docs/contracts/sclab-dev76-ui.md §4): the prefix, the name, the tag muted. */
export const resourceSegments = (r: HistoryResource): Segment[] => [
  { text: `${r.prefix} = ` },
  { text: r.name },
  { text: ` ${FILES_TEXT.builtInTag}`, muted: true },
];

/** "1.2 of 3.4 MB": sizePair with one decimal while the total is under 10 of its unit (a resource of a few MB). */
export function dlPair(done: number, total: number): string {
  const [u, d] = total >= GB ? ['GB', GB] : total >= MB ? ['MB', MB] : ['KB', KB];
  if (total / d >= 10) return sizePair(done, total);
  const f = (n: number) => (n / d).toFixed(1);
  return `${f(done)} of ${f(total)}\u00a0${u}`;
}

/** A resource's size in its picker row, "3.4 MB": one decimal while under 10 of its unit (as dlPair). */
export function resourceSize(bytes: number): string {
  const [u, d] = bytes >= GB ? ['GB', GB] : bytes >= MB ? ['MB', MB] : ['KB', KB];
  const v = bytes / d;
  return `${v < 10 ? v.toFixed(1) : Math.round(v)}\u00a0${u}`;
}

export const shortSha = (sha: string) => `${sha.slice(0, 4)}…${sha.slice(-4)}`;
/** History's 8 characters */
export const sha8 = (sha: string) => sha.slice(0, 8);

const TABLE_RE = /\.(csv|tsv|txt)(\.gz)?$|\.xlsx$/i;
/** Table suffixes sclab reads besides its own (sclab dev76: plugins' `register_reader(..., kind="table")`; env.info
 *  `readers.table`), set at boot (setTableSuffixes): a library file of one is a table too. */
let pluginTables: string[] = [];
/** The table suffixes sclab reads (env.info `readers.table`, sclab's own first): those not TABLE_RE's count as tables. */
export function setTableSuffixes(suffixes: readonly string[] | null | undefined) {
  pluginTables = (suffixes ?? []).map((x) => x.toLowerCase()).filter((x) => x.startsWith('.') && !TABLE_RE.test(`f${x}`));
}
const isTable = (n: string) => TABLE_RE.test(n) || pluginTables.some((x) => n.endsWith(x));
/** Dataset suffixes plugins read (sclab dev77 `register_reader`, kind "adata": env.info `readers.adata` past sclab's
 *  own), set at boot (setDatasetSuffixes): a library file of one is a Reference dataset, as a .h5ad. */
let pluginDatasets: string[] = [];
export function setDatasetSuffixes(suffixes: readonly string[] | null | undefined) {
  pluginDatasets = (suffixes ?? []).map((x) => x.toLowerCase()).filter((x) => x.startsWith('.') && !/^\.(h5|h5ad|zarr)$/.test(x));
}
const isPluginDataset = (n: string) => pluginDatasets.some((x) => n.endsWith(x));

/** The kind a new file probably is, by its name and first line: .gmt gene sets; .h5ad/.zarr/.loom (or a plugin's dataset
 *  type) a reference; model
 *  files; a table naming markers (by name, or a gene column beside a cell type column) a marker table; else a cell table. */
export function detectKind(name: string, head = ''): FileKind {
  const n = name.toLowerCase();
  if (/\.gmt$|\.gmx$/.test(n)) return 'gene_sets';
  if (/\.(h5ad|zarr|loom|h5)$/.test(n) || isPluginDataset(n)) return 'reference';
  if (/\.(pkl|pickle|pt|pth|ckpt|joblib|model|onnx|bin)$/.test(n)) return 'model';
  if (isTable(n)) {
    if (/marker/.test(n)) return 'markers';
    const cols = (head.split(/\r?\n/)[0] ?? '').toLowerCase().split(/[,\t]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    const gene = cols.some((c) => /^(gene|genes|gene_?symbol|marker|markers|symbol)s?$/.test(c));
    const type = cols.some((c) => /^(cell_?type|celltype|type|cluster|tissue_?type)$/.test(c));
    return gene && type ? 'markers' : 'table';
  }
  return 'other';
}

/** A short preview of a file's first bytes (the Add file dialog): a table's first rows × columns, a .gmt's first sets.
 *  `complete`: the text is the whole file (row and set counts are exact). */
/** A table's Description column (docs/contracts/gene-names.md's description columns, any case): the first header
 *  that is one, in DESC_COLS' order; -1 for none. */
export function descColumn(columns: readonly string[]): number {
  const low = columns.map((c) => String(c).toLowerCase());
  for (const d of DESC_COLS) {
    const i = low.indexOf(d);
    if (i >= 0) return i;
  }
  return -1;
}

/** The columns a table preview shows (files.preview_path's too): the first `max`, but a Description column always and
 *  last (one line, cut, its text in a tooltip: PreviewView). */
export function previewColumns(columns: readonly string[], max = 6): number[] {
  const d = descColumn(columns);
  const all = columns.map((_, i) => i);
  return d < 0 ? all.slice(0, max) : [...all.filter((i) => i !== d).slice(0, max - 1), d];
}

export function textPreview(name: string, text: string, complete: boolean): FilePreview {
  const n = name.toLowerCase().replace(/\.gz$/, '');
  const lines = text.split(/\r?\n/);
  if (!complete) lines.pop(); // the last line may be cut
  const rows = lines.filter((l) => l.trim());
  if (/\.(gmt|gmx)$/.test(n)) {
    const sets = rows.map((l) => l.split('\t'));
    const sizes = sets.map((s) => s.slice(2).filter((g) => g.trim()).length).sort((a, b) => a - b);
    return { kind: 'gene_sets', n_sets: sets.length, median_genes: sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0, names: sets.slice(0, 3).map((s) => s[0]) };
  }
  if (/\.(csv|tsv|txt)$/.test(n)) {
    const sep = n.endsWith('.csv') ? ',' : '\t';
    const cells = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    const head = rows.length ? cells(rows[0]) : [];
    const at = previewColumns(head);
    return { kind: 'table', columns: at.map((i) => head[i]), rows: rows.slice(1, 6).map((r) => ((c) => at.map((i) => c[i] ?? ''))(cells(r))), n_rows: complete ? Math.max(0, rows.length - 1) : null, n_cols: head.length };
  }
  return { kind: 'none' };
}

/** The strings of Files (spec 2026-12-15; "invented" where the spec gave none). */
export const FILES_TEXT = {
  section: 'Files',
  introBrowser: 'Files steps can use · kept in this browser',
  introKernel: (dir: string) => `Files steps can use · kept in ${dir} on the server`,
  usage: (n: number, bytes: number) => `${fmtCount(n, 'file')} · ${fmtSize(bytes)}`,
  upload: 'Upload…',
  addServer: 'Add server file…',
  filter: 'Filter files',
  allKinds: 'All kinds',
  colName: 'Name',
  colKind: 'Kind',
  colSize: 'Size',
  colAdded: 'Added',
  colUsed: 'Used by',
  notUsed: 'Not used',
  rename: 'Rename',
  download: 'Download',
  delete: 'Delete',
  rowMenu: 'File actions', // the ⋯ button's accessible name
  shaTip: (sha: string) => `Fingerprint ${shortSha(sha)}`,
  /** a History row's fingerprint (the full sha256) */
  historyShaTip: (sha: string) => `Fingerprint ${sha}`,
  nameRequired: 'Name required',
  nameUsed: 'Name already used',
  deleted: (name: string) => `Deleted ${name}`,
  undo: 'Undo',
  confirmTitle: (name: string) => `Delete ${name}?`,
  confirmLine: (steps: number) => `Used by ${fmtCount(steps, 'step')} in History · replay will report it missing`,
  cancel: 'Cancel',
  empty: 'No files yet · upload one here or from a step',
  addTitle: 'Add file',
  addName: 'Name',
  addKind: 'Kind',
  add: 'Add',
  already: (name: string) => `Already in Files as ${name}`,
  /** Add file, the name of another file typed back: amber, the Add button a danger "Replace" */
  replaces: (name: string, steps: number) => `Replaces ${name}${steps ? ` · ${fmtCount(steps, 'step')} will show it changed` : ''}`,
  replace: 'Replace',
  /** Add file, the file's own name taken by other contents: muted, under the free name prefilled */
  differs: (name: string) => `A different ${name} exists`,
  /** the server file dialog from a step's field or Settings (TableDialog's title and button) */
  serverTitle: 'Choose a file',
  useFile: 'Use file', // invented
  noneOfKind: 'No files of this kind in this folder', // invented (a field's server dialog, nothing it can pick)
  fieldValue: (name: string, size: number) => `${name} · ${fmtSize(size)}`,
  choose: 'Choose a file',
  serverFile: 'Server file…',
  otherSource: 'URL or S3…', // the browser's way to the table dialog's URL and S3 sources
  manage: 'Show in Files',
  preview: 'Preview', // the disclosure's label
  tableSize: (rows: number, cols: number) => `${fmtCount(rows, 'row')} · ${fmtCount(cols, 'column')}`,
  geneSets: (n: number, median: number) => `${fmtCount(n, 'gene set')} · median ${fmtCount(median, 'gene')}`,
  missing: (name: string) => `${name} · missing`,
  missingNext: 'Upload it again or choose another',
  changed: (name: string) => `${name} · changed since this step ran`,
  useCurrent: 'Use current',
  chooseAnother: 'Choose another',
  replayStopped: (label: string, name: string, status: 'changed' | 'missing') => `Replay stopped at ${label} · ${name} ${status}`,
  /** sclab's replay refusal of a step's file (fileRefusal); sclab can't tell missing from changed */
  fileRefused: (what: string, name: string) => `${what} ${name} is missing or changed · choose it again`, // invented
  /** a replay stopped by it (a toast) */
  replayRefused: (label: string, why: string) => `Replay stopped at ${label} · ${why}`, // invented
  /** sclab dev76 resources (docs/contracts/sclab-dev76-ui.md §4) */
  builtIn: 'Built-in',
  builtInTag: '(built-in)',
  downloaded: 'Downloaded',
  license: (l: string) => `License: ${l}`,
  /** "Downloading ScTypeDB full · 1.2 of 3.4 MB" (dlPair; without a total, the bytes so far) */
  downloading: (name: string, done: number, total: number | null) => `Downloading ${name} · ${total ? dlPair(done, total) : fmtSize(done)}`,
  cantDownload: (name: string, detail: string) => `Can't download ${name} · ${detail}`,
  retry: 'Retry',
  moving: (n: number, bytes: number) => `Moving ${fmtCount(n, 'file')} · ${fmtSize(bytes)}`,
  cantAdd: (name: string, why: string) => `Can't add ${name} · ${why}`,
  cantDo: (what: string, why: string) => `Can't ${what} · ${why}`, // "Can't delete markers.csv · …"
};

/** "340 of 1,200 MB" (a copy's progress: MB with thousands separators from 1 MB; KB below). */
export function mbPair(done: number, total: number): string {
  const [u, d] = total >= MB ? ['MB', MB] : ['KB', KB];
  const f = (n: number) => Math.round(n / d).toLocaleString('en-US');
  return `${f(done)} of ${f(total)}\u00a0${u}`;
}

/** The Files page's copies, the picker's hidden count and Settings › Storage (spec 2026-12-17; "invented" where the spec gave none). */
export const PANEL_TEXT = {
  /** "Uploading markers.csv · 340 of 1,200 MB"; the other way "Downloading …" (invented) */
  progress: (to: 'browser' | 'server', name: string, done: number, total: number) => `${to === 'server' ? 'Uploading' : 'Downloading'} ${name}${total ? ` · ${mbPair(done, total)}` : ''}`,
  copied: (name: string, to: 'browser' | 'server') => `Copied ${name} to ${to === 'server' ? 'server' : 'this browser'}`, // "to this browser": invented
  cantCopy: (name: string, detail: string) => `Can't copy ${name} · ${detail}`,
  retry: 'Retry',
  cancelCopy: (name: string) => `Cancel copy of ${name}`, // invented (the ×'s accessible name)
  dismiss: 'Dismiss', // invented (an error row's ×)
  hidden: (n: number) => `${n} hidden`,
  hide: (n: number) => `Hide ${n}`,
  clearTitle: 'Clear browser files?', // invented
  clear: 'Clear browser files',
  storageHead: 'Browser files', // invented (Settings › Storage)
  noFiles: 'No files', // invented (Settings › Storage, an empty library)
  cleared: (n: number) => `Cleared ${fmtCount(n, 'file')}`, // invented
};

/** "Dec 15, 2026" */
export const fmtAdded = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

/** "markers (2).csv" when "markers.csv" is taken. */
export function freeName(name: string, taken: { name: string }[]): string {
  const ext = /(\.(csv|tsv|txt)\.gz|\.[^.]+)$/i.exec(name)?.[0] ?? '';
  const stem = name.slice(0, name.length - ext.length);
  let n = 1;
  let out = name;
  // in any case: "Markers.csv" takes "markers.csv" (an OS that ignores case would open the other)
  const key = (x: string) => x.normalize('NFC').toLowerCase();
  while (taken.some((t) => key(t.name) === key(out))) out = `${stem} (${++n})${ext}`;
  return out;
}

/** sclab's refusal to replay a step whose file is missing or changed (sclab dev74 `schema.File`: "<what> '<name>' is
 *  missing or changed (sha256 differs)", e.g. a line of "Cannot replay the loaded history here, nothing was
 *  applied:\nstep 1 (Attach Metadata): File 'meta.csv' is …") in the app's words: "Markers file x.csv is missing or
 *  changed · choose it again"; null for any other error. */
export function fileRefusal(message: string | null | undefined): string | null {
  const m = /(?:^|: )([^'\n:]+?) '([^\n]+)' is missing or changed \(sha256 differs\)/m.exec(message ?? '');
  return m ? FILES_TEXT.fileRefused(m[1], m[2]) : null;
}

/** sclab dev113's refusal of an Attach gene info entry whose alias table (its provenance record) can't be read or
 *  changed ("The gene alias table '/files/…/PlasmoDB-72_Pfalciparum3D7_GeneAliases.txt' (1204 rows) cannot be read:
 *  …", "… changed: sha …, recorded …") in the replay family's words (specs gene-aliases.md §6): "<file> missing",
 *  "<file> changed"; null for any other error. */
export function aliasRefusal(message: string | null | undefined): string | null {
  const m = /The gene alias table (['"])(.+?)\1 \(\d+ rows\) (cannot be read|changed)/.exec(message ?? '');
  if (!m) return null;
  const src = m[2];
  const name = src.slice(Math.max(src.lastIndexOf('/'), src.lastIndexOf('\\')) + 1) || src;
  return `${name} ${m[3] === 'changed' ? 'changed' : 'missing'}`;
}

const REPLAY_REFUSED = 'Cannot replay the loaded history here, nothing was applied:';

/** sclab's refusal to replay an entry, before anything was applied ("Cannot replay the loaded history here, nothing was
 *  applied:\nstep 1 (Gene set scores): The gene table of 'builtin:GRCh38' (62700 rows, sha256:…) was recorded without
 *  its source: …"): the reason as sclab gives it (a file's: fileRefusal's words); null for any other error. */
export function replayRefusal(message: string | null | undefined): string | null {
  const file = fileRefusal(message) ?? aliasRefusal(message);
  if (file) return file;
  const text = message ?? '';
  const at = text.indexOf(REPLAY_REFUSED);
  if (at < 0) return null;
  const line = text.slice(at + REPLAY_REFUSED.length).split('\n').find((l) => l.trim()) ?? '';
  return line.replace(/^step \d+ \([^)]*\): /, '').trim() || null;
}
