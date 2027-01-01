// Backend protocol: the request/response/event messages the app exchanges with a Python
// backend. The same shapes travel over postMessage (Pyodide worker) and, later, a Jupyter
// kernel comm. Every Python-side method is dispatched by src/py/sclab_web/rpc.py.
import type { CopyMeta, CopySource } from '../storage/copies';
import type { S3Location } from '../storage/s3';
import type { S3Auth } from '../storage/s3auth';
import type { FileKind, FileMeta, FilePreview, FileUse, LibraryFile } from '../files';
import type { PrefixRow } from '../splitGenomes';

export type { FileKind, FileMeta, FilePreview, FileUse, LibraryFile } from '../files';

// ---------- data shapes ----------

export type ObsKind = 'categorical' | 'numeric' | 'bool' | 'text';

export interface ObsColumn {
  name: string;
  kind: ObsKind;
  dtype: string;
  /** categorical only */
  n_categories?: number;
}

/** `obs.describe`: an obs column as the Add filter list shows it. */
export interface ObsDescribed {
  name: string;
  kind: ObsKind;
  /** categorical, bool, text: distinct values */
  n_values?: number;
  /** numeric: finite min and max */
  range?: [number, number] | null;
}

export interface ObsmEntry {
  key: string;
  width: number;
}

/** One entry of uns["sclab"]["history"] (sclab.dataset.processor._history). */
export interface HistoryEntry {
  step: string;
  params: Record<string, unknown>;
  status?: 'success' | 'failed' | 'cancelled';
  error?: string | null;
  /** ISO 8601 */
  time?: string | null;
  shape_before?: [number, number] | null;
  shape_after?: [number, number] | null;
  /** workflow slot id it ran from, when not the step's first slot (sclab >= dev25) */
  slot?: string;
  /** that slot's label when it ran (newer sclab; else looked up in the workflow) */
  slot_label?: string;
  /** the names of the alt-preset UMAPs the params name, as they read when it ran (app side, sclab_web.citations) */
  names?: Record<string, string>;
}

/** A Cell column Start over offers to keep: the user's own ("yours": labels, attached metadata, edited columns) or a
 *  step's ("steps": leiden, scores, doublet calls). */
export interface StartOverColumn {
  name: string;
  group: 'yours' | 'steps';
}

/** One History run that recorded a reference (sclab_web.citations): `index` its History index, or null for a merged
 *  dataset's parent's run (`parent` names the parent); `option` what distinguishes the run (HVG methods, a flavor). */
export interface CitationUse {
  /** the viewer tier: a temporary analysis' use (`step` is its name) */
  temporary?: boolean;
  index: number | null;
  parent: string | null;
  step: string;
  slot?: string | null;
  slot_label?: string | null;
  option: string | null;
}

/** A reference as sclab renders it (sclab.citation), with the runs that used it. */
export interface CitationRef {
  key: string;
  kind: 'article' | 'preprint' | 'software' | string;
  text: string;
  bibtex: string;
  ris: string;
  doi: string | null;
  url: string | null;
  /** null: a data reference whose citation names no year */
  year: number | null;
  title: string;
  /** the first author's family name */
  authors_short: string;
}

export interface CitationEntry extends CitationRef {
  /** "methods" (articles, preprints), "software" (kind software, plus sclab, anndata and scanpy) or "data" (an example
   *  dataset's reference, kind "dataset") */
  section: 'methods' | 'software' | 'data';
  used_by: CitationUse[];
  /** recorded before the app noted which step used it (an older file): listed with no step */
  legacy: boolean;
}

export interface CitationList {
  /** Methods (first use in History), then Software (sclab, anndata, scanpy, then A–Z) */
  entries: CitationEntry[];
  count: number;
  /** distinct runs that recorded a listed reference */
  steps: number;
}

/** A time column and its record (periodic.time_records). */
export interface TimeRecord {
  column: string;
  t_range: [number, number];
  periodic: boolean;
  /** real time's unit ("%", "min", "h", "days"), null for a pseudotime */
  t_units: string | null;
}

/** A true/false var column and the genes it tags. */
export interface GeneTag {
  column: string;
  n: number;
}

export interface DatasetSummary {
  name: string;
  n_obs: number;
  n_vars: number;
  x_dtype: string;
  x_sparse: boolean;
  /** What X holds, e.g. "counts_log1p_scale" (sclab.utils.x_name); null when unknown. */
  x_name: string | null;
  obs: ObsColumn[];
  var_columns: string[];
  /** the obs columns with a time record (uns[column] with t_range), oldest to newest: the Time fields */
  times?: TimeRecord[];
  /** the true/false var columns and how many genes each tags: the Genes choices */
  gene_tags?: GeneTag[];
  /** the saved PC subsets (docs/contracts/pca-tools.md) */
  pc_subsets?: PcSubset[];
  /** the representation the neighbors graph was built from; null: no graph */
  graph_rep?: string | null;
  layers: string[];
  obsm: ObsmEntry[];
  obsp: string[];
  uns_keys: string[];
  /** the dataset info field `default_embedding` (top-level uns, a CELLxGENE field): the obsm key shown first, when it is
   *  a non-empty string (plots.autoDataKey checks it names an embedding of 2 or more components) */
  default_embedding?: string;
  history: HistoryEntry[];
  /** opened lazily (a Zarr through `dataset.view`, sclab's lazy Session): everything read but X and the layers (view
   *  only until `dataset.load`); absent or false for a dataset read whole */
  lazy?: boolean;
  /** lazy only: what X and the layers take loaded (sclab's bytes_to_load and the int32 index upcast; `dataset.load`'s
   *  progress total) */
  load_bytes?: number;
  /** a Jupyter kernel: the dataset's id among the datasets in its memory (`dataset.live`); absent in the browser */
  live_id?: string | null;
  /** an open with `activate: false`: the new slot's size in memory (what `dataset.live` lists) */
  bytes?: number;
  /** notices about the file the backend opened (or loaded: a lazy one), shown as warnings: "Set layer roles first" when
   *  a file with no X opened view only without a choice (no size check: a Zarr, a restore, a backend move). Absent when
   *  there are none; the summary carries them for as long as the data does. */
  open_warnings?: string[];
  /** The layer roles recorded on the dataset (the size check's Layer roles, or the step Layer roles / Transform layer
   *  after): absent when none were set (a file with X and nothing chosen, as before). */
  expression?: ExpressionNote;
  /** View only until the layer roles name a matrix to analyze (Decide later; or no X and nothing chosen): every step but
   *  Layer roles says "Set layer roles first"; plots, obs, embeddings and tables work. Not `lazy` (nothing to Load). */
  roles_pending?: boolean;
  /** sclab dev76 `dataset.counts_warning`: the counts layer is used as is (chosen, or stored with the data) but doesn't
   *  look like raw counts; null when it does or there is none; absent before dev76 */
  counts_warning?: CountsWarning | null;
  /** an example dataset of the deploy (`dataset.example`, kept in its uns): the Example tag and its credit; absent for
   *  any other dataset */
  example?: ExampleMark;
  /** Gene Set Scores' columns still in obs: column → the set, genome or extra id it scores (sclab's map in
   *  uns["sclab"]["gene_set_scores"]: "gene_set:Mitochondrial", "builtin:GRCh38", "extra:GFP", "GO:0006412"); absent
   *  when none. Labels ("% Mitochondrial") are the app's (src/lib/geneSetScores.ts). */
  gene_set_columns?: Record<string, string>;
}

/** The example dataset a dataset is (demo/demo.json's fields, src/lib/examples.ts), as `dataset.example` marked it. */
export interface ExampleMark {
  id: string;
  name: string;
  source: string;
  source_url: string;
  license: string;
  license_url: string;
  citation: string;
}

/** sclab dev76's counts caveat in the app's words (rpc counts_note): `text` "Layer counts doesn't look like raw counts ·
 *  not whole numbers", `layer` (monospace in the UI) and `reason` ("not whole numbers", "negative values"). */
export interface CountsWarning {
  layer: string;
  reason: string;
  text: string;
}

/** What a matrix of a file holds, from a sample of its rows (`dataset.inspect`'s `expression`). `counts`: non-negative
 *  integers; `lognorm_reversible`: log1p of counts scaled per cell, which expm1 and the cell's smallest value turn back
 *  into whole numbers; `lognorm`: non-negative, non-integer, expm1 row sums near-constant, not reversible; `other`:
 *  negatives (scaled) or anything else. */
export type MatrixKind = 'counts' | 'lognorm_reversible' | 'lognorm' | 'other';

/** A matrix's role: Raw counts, Log-normalized, Scaled, Ignore. */
export type LayerRole = 'counts' | 'lognorm' | 'scaled' | 'ignore';

/** {matrix name ("X": the file's X): role} */
export type LayerRoles = Record<string, LayerRole>;

/** The viewer tier's Layers: each matrix's detected kind (a sample of rows), the roles recorded on the dataset and those
 *  inferred (`suggested`), the layer genes are read from by default (`unscaled`), the layer X is a reference to
 *  (`x_ref`: X then has no row of its own), and why there is no matrix at all (`no_matrix`, sclab's words). */
export interface ViewerLayerFacts {
  layers: { name: string; kind: 'counts' | 'lognorm' | 'lognorm_reversible' | 'other'; negative?: boolean; raw?: boolean; hint?: 'name' | 'content' }[];
  has_x: boolean;
  x_ref: string | null;
  roles: LayerRoles;
  suggested: LayerRoles;
  unscaled: string;
  no_matrix: string | null;
  /** view only: the matrices Python reads a gene of without loading */
  by_gene?: string[];
}

export interface LayerKind {
  /** the layer's name; "X" for the file's X (listed first when the file has one) */
  name: string;
  kind: MatrixKind;
  /** "Integer counts", "Log-normalized · reversible", "Log-normalized", "Scaled or other" */
  label: string;
  /** other: negative values seen (the content of a Scaled matrix) */
  negative?: boolean;
  /** adata.raw (its genes are X's): the row "raw" (another name when a layer has it); a role makes it a layer */
  raw?: boolean;
  /** the role was inferred: "name" (its name and content agree), "content" (X alone); the "Suggested" tag */
  hint?: 'name' | 'content';
  /** its name hints a role its content doesn't fit: the amber Detected text ("Named counts · not whole numbers") */
  conflict?: string;
  /** lognorm_reversible: the fraction of the sampled cells that invert exactly (0..1) */
  reversible_fraction?: number;
  /** lognorm kinds: the expm1 row sum the cells were scaled to (e.g. 10000); null when it varies */
  target_sum?: number | null;
  /** lognorm_reversible: cells that invert exactly, of `n_cells` (all cells read when small enough; else from the
   *  sample, `exact_estimated`) */
  n_exact?: number;
  n_cells?: number;
  exact_estimated?: boolean;
}

/** `dataset.inspect`'s facts of an .h5ad or a local .zarr: X and each layer's kind, and the size check's Layer roles
 *  with the suggested roles and Analyze with. */
export interface ExpressionInfo {
  has_x: boolean;
  /** saved by sclab or sclab-web (a step history or recorded roles): no section */
  from_sclab: boolean;
  /** X first (when present), then the layers in the file's order */
  layers: LayerKind[];
  /** the section shows: not saved by sclab, and more than one matrix, or X isn't integer counts (or there is no X) */
  show: boolean;
  /** inferred cautiously, the confident ones only (rpc infer_roles): X alone from its content; otherwise a layer whose
   *  name and content agree, alone in its role. The others are absent: unset ("Choose a role", ignored) */
  roles: LayerRoles;
  /** Analyze with by default: the Log-normalized matrix (X first), else the Raw counts one; null: Decide later */
  analyze: string | null;
  /** adata.raw with genes other than X's: shown muted, not usable */
  raw_other?: RawOther;
}

/** adata.raw whose genes differ from X's. */
export interface RawOther {
  name: string;
  n_vars: number;
}

/** A row of the roles table: a matrix, its detected kind, and (its role not recorded) the inference's tag or conflict. */
export type RoleMatrix = Pick<LayerKind, 'name' | 'kind' | 'label' | 'raw' | 'hint' | 'conflict'>;

/** The layer roles a dataset carries (uns["sclab"], it travels with a snapshot or an export). */
export interface ExpressionNote {
  /** by the data's names now (the file's X, kept when a layer is analyzed: "X_file") */
  roles: LayerRoles;
  /** the matrix X is ("X": the file's own); null: view only */
  analyze: string | null;
  /** the Raw counts layer steps use; null: none (steps that need counts say so) */
  counts_layer: string | null;
  pending: boolean;
  /** as History shows it: "analyze with logcounts · raw counts: counts" */
  text: string;
  /** the choice made at open, kept when the steps change the roles later: the History load row shows its `text`, a
   *  reopen of the source (Stop, the switcher) sends it again. Absent when nothing was chosen at open. */
  open?: { roles: LayerRoles; analyze: string | null; text: string };
}

/** One dataset in a Jupyter kernel's memory (`dataset.live`): its id, name, size in memory (a Zarr in view only: what
 *  loading reads). */
export interface LiveDataset {
  id: string;
  name: string;
  bytes: number;
  lazy: boolean;
  /** a kernel (sclab_web.kernel): its shape, History entries that changed the data (`done`), the History length when it
   *  came into memory (`base_hist`, -1: a merge or unknown) and at the app's last export (`saved_hist`), and whether
   *  steps ran since (`unsaved`): what a reattached tab adopts */
  n_obs?: number;
  n_vars?: number;
  done?: number;
  base_hist?: number;
  saved_hist?: number | null;
  unsaved?: boolean;
}

/** add_column's dtype names (sclab): category, bool (nullable boolean), int (Int64), float, string. */
export type ColDtype = 'category' | 'bool' | 'int' | 'float' | 'string';

/** One column of `columns.list`. */
export interface ColumnInfo {
  name: string;
  dtype: ColDtype;
  /** categorical: ordered */
  ordered: boolean;
  /** categorical: number of categories */
  n_categories?: number;
  /** int or float: distinct non-missing values (Make categorical asks first above 200) */
  n_distinct?: number;
  /** int or float: whole numbers, 50 or fewer distinct values (sclab dev86 `looks_categorical`; the panel's "looks like categories") */
  looks_categorical?: boolean;
}

/** Export table (table.export_info): `rows` in the table, `shown` of them for its search; cells: `merged` when the history starts with sclab's merge entry; `label` its label
 *  column (null when not merged); `samples` the label's values with their cells, `shown` of them found by the search (the merge's order; merged only);
 *  `original` whether each sample's own barcodes can be recovered (the merge's "-<sample>" suffix on every cell);
 *  `columns` the obs columns; `name` the dataset's name. */
export interface TableExportInfo {
  merged: boolean;
  label: string | null;
  samples: { value: string; n: number; shown: number }[];
  original: boolean;
  columns: string[];
  name: string;
  rows: number;
  shown: number;
}

export interface ColumnList {
  axis: 'obs' | 'var';
  columns: ColumnInfo[];
  /** rows of the frame (cells or genes) */
  total: number;
  batch_key: string | null;
  support: { drop_columns: boolean; add_column: boolean; set_categories: boolean; to_categorical: boolean; drop_embeddings: boolean };
}

export interface ColumnCategories {
  categories: { name: string; n: number }[];
  ordered: boolean;
  /** rows without a category */
  n_missing: number;
}

export interface EnvInfo {
  sclab: string;
  python: string;
  pyodide: string | null;
  /** kernel backend: the bytes the kernel may use (its cgroup limit, else the host's memory), the size checks' limit;
   *  absent in Pyodide (WebAssembly's 4 GB) */
  memory_limit?: number | null;
  /** kernel backend: what memory_limit is: the cgroup's limit, or the host's memory (shared with other programs) */
  memory_source?: 'cgroup' | 'host' | null;
  /** sclab's expression_by_group takes `split_by` (sclab 0.5.0.dev62): the Genes tab's Split by; absent: no */
  genes_split?: boolean;
  /** third-party plugins (`sclab_web.plugins` entry points, docs/contracts/plugins.md), loaded or not; absent: an older
   *  sclab-web */
  plugins?: PluginInfo[];
  /** sclab dev76: the file suffixes sclab reads, its own then the plugins' registered readers (`adata`: datasets, not
   *  mtx folders; `table`: obs/var tables, what a File param's "table" accepts); absent or null: an older sclab.
   *  `labels` (sclab dev77): each plugin dataset type's name, "Loom .loom · sclab_loom" (the size check's Format) */
  readers?: { adata: string[]; table: string[]; labels?: Record<string, string> } | null;
  /** kernel backend: false when the server's admin turned custom installs off (SCLAB_WEB_NO_CUSTOM_INSTALLS) */
  custom_installs?: boolean;
}

/** A plugin: a distribution whose `sclab_web.plugins` entry point registers steps with sclab (sclab_web.plugins). */
export interface PluginInfo {
  /** the entry point's name */
  name: string;
  /** its distribution and version (null when unknown) */
  package: string | null;
  version: string | null;
  /** the steps it added; [] when it failed */
  steps: { name: string; title: string; category: string }[];
  /** why it was not loaded ("ImportError: ..."), else null */
  error: string | null;
  /** the pip names its steps miss (a step unavailable for a missing package; packages.list checks on every call, env.info
   *  at boot): Settings → Packages lists them with the command to install. Absent: none, or an older sclab-web */
  needs?: string[];
  /** installed with `pip install -e` (a folder its author edits); absent: an older sclab-web */
  editable?: boolean;
}

/** A plugin's step as plugins.reload names it: `description` is its key in History, `plugin` the entry point's name. */
export interface PluginStepRef {
  name: string;
  title: string;
  category: string;
  description: string;
  plugin: string;
  package: string | null;
}

/** plugins.reload's answer (kernel). */
export interface PluginReload {
  /** as env.info's `plugins` */
  plugins: PluginInfo[];
  n_plugins: number;
  /** the steps of all plugins */
  n_steps: number;
  n_failed: number;
  failed: { name: string; package: string | null; error: string }[];
  steps_added: PluginStepRef[];
  steps_removed: PluginStepRef[];
  /** still there, with another schema, version or source */
  steps_changed: PluginStepRef[];
  /** as env.info's */
  readers: EnvInfo['readers'];
}

/** What a custom install installed. `entry_points` []: no plugin in it. */
export interface InstalledDist {
  name: string;
  version: string;
  editable: boolean;
  /** its `sclab_web.plugins` entry points */
  entry_points: string[];
  steps: number;
  /** why its plugin failed to load, else null */
  error: string | null;
}

export interface PackageVersion {
  name: string;
  /** installed version, else the bundle's; null when unknown */
  version: string | null;
}

/** An on-demand feature of the bundle (manifest.json `optional`), see `packages.list`. */
export interface PackageFeature {
  /** key for packages.install ("scrublet") */
  feature: string;
  /** what it downloads: its packages and what they pull in beyond the core */
  packages: PackageVersion[];
  /** extra download */
  bytes: number;
  installed: boolean;
  /** kernel: the app installs it with the environment's manager (false: R's bridge; its command to copy only) */
  installable?: boolean;
  /** steps that need it (sclab's own word while unavailable, else a fallback); [] when none is known */
  used_by: { step: string; title: string }[];
}

/** Why an install into a kernel's environment can't run from the app (sclab_web.pkginstall): a system Python (PEP 668),
 *  an environment this user can't write (with, or without, pip's user site as the way out), no manager found; custom
 *  installs turned off by the admin ('disabled'), a form pixi can't install ('unsupported', see `reason`). */
export type InstallRefusal = 'external' | 'readonly' | 'readonly-user' | 'none' | 'disabled' | 'unsupported';

/** packages.plan / packages.install: one of sclab's features, or (kernel only) one requirement of the user's: a PEP 508
 *  spec, a git+https:// URL, a wheel or source archive https URL, or a local path (`-e ./folder`: editable). */
export type InstallParams = { upgrade?: boolean; user?: boolean } & ({ feature: string; packages?: never } | { packages: [string]; feature?: never });

/** packages.plan (kernel): the command an install runs, where it installs, or why it can't. */
export interface InstallPlan {
  feature: string | null;
  /** a requirement the user typed (not one of sclab's features): the confirm warns */
  custom?: boolean;
  /** can run (Install); false: `refusal` says why, `command` is still the one to copy */
  ok: boolean;
  /** PEP 508 requirements it installs */
  packages: string[];
  /** the environment's manager (hello's package_manager kind) */
  kind: 'uv' | 'conda' | 'pixi' | 'pip' | 'none';
  /** what runs: the manager, or 'user' (pip --user); null when refused */
  route: 'uv' | 'conda' | 'pixi' | 'pip' | 'user' | null;
  refusal: InstallRefusal | null;
  /** the manager detection's reason (kind 'none'); why, for 'disabled' and 'unsupported' */
  reason?: string | null;
  /** the exact command, as a shell line to copy ("uv pip install --python ~/.venv/bin/python scrublet") */
  command: string;
  /** the manager's command name for the progress line ("uv pip install") */
  tool: string;
  /** where it installs: a path (relative to the server root, or ~/…) and how ("uv", "conda, with pip", "pip --user") */
  target: { path: string; how: string };
  /** pixi: the manifest it edits and its project folder (~/…) */
  manifest?: string | null;
  project?: string | null;
  /** refusal 'readonly-user': the install for this user instead (packages.install with `user: true`) */
  user?: { command: string; target: { path: string; how: string }; tool: string } | null;
}

/** packages.install's answer. The Pyodide worker answers `{feature, installed}` only. */
export interface InstallResult {
  /** null: a custom install */
  feature: string | null;
  installed: true;
  custom?: boolean;
  /** custom: the installed distribution; null when it can't be told which one it was */
  dist?: InstalledDist | null;
  /** custom: the plugin reload after the install; null when the reload itself failed */
  reload?: PluginReload | null;
  /** kernel: the feature's own package's (custom: the distribution's) version now */
  version?: string | null;
  packages?: string[];
  route?: InstallPlan['route'];
  command?: string;
  /** distributions the install changed: name -> version */
  changed?: Record<string, string>;
  /** kernel: changed distributions the kernel had imported already: they take effect after a kernel restart */
  restart?: string[];
  seconds?: number;
}

export interface PackageList extends EnvInfo {
  /** the always-loaded packages: the bundle's and what they depend on */
  core: PackageVersion[];
  features: PackageFeature[];
}

/** Step parameter schema, see docs/contracts/step-schema.md. */
export type SourceRef = { source: string };

export interface ParamSchema {
  /** 'Data': a value the UI builds itself, not a form field (Guided Pseudotime's `guide`, the path drawn on the plot).
   *  'File' (sclab dev74 schema.File): a file's path, or null; `accept` (suffixes, e.g. [".csv", ".csv.gz"]), `kind` (a
   *  free hint: "table", "markers", ...), `record_as`, `what` (the replay refusal's word for it): the Files picker
   *  (StepPanel, fileParamField). A run records `<prefix>_file`, `_sha256`, `_size` (prefix: record_as, else the name
   *  minus "_path"). */
  type: 'Int' | 'Float' | 'Bool' | 'Text' | 'Choice' | 'IntRange' | 'Data' | 'File';
  name: string;
  label: string;
  help: string;
  visible: boolean | SourceRef;
  enabled: boolean | SourceRef;
  omit_hidden: boolean;
  default: unknown;
  [field: string]: unknown;
}

/** A file a plugin offers for a File param of its kind (sclab dev76 `sclab.resources`; `resources` of the param's schema
 *  and panel state): fetched with `resources.get`, whose `path` is then the param's value. `cached`: downloaded already
 *  (rpc). */
export interface ResourceChoice {
  name: string;
  description: string;
  /** bytes, null when the plugin didn't say */
  size: number | null;
  license: string | null;
  /** a citation key (cited when a run uses the file) or a free text */
  citation: string | null;
  cached: boolean;
}

/** A registered resource in full (`resources.list` / `resources.info`). */
export interface ResourceInfo extends Omit<ResourceChoice, 'cached'> {
  url: string;
  sha256: string;
  filename: string;
  kind: string | null;
  plugin: string | null;
  cached: boolean;
}

/** One view of a step's results (sclab dev76 `Session.result_views`): a table (at most `max_rows` rows; `total_rows` all
 *  of them), a plotly figure, markdown text or a group of views. NaN and infinities are null. */
export type ResultView =
  | { type: 'table'; title: string | null; columns: string[]; rows: unknown[][]; total_rows: number; download_name: string | null }
  | { type: 'figure'; title: string | null; figure: { data?: unknown[]; layout?: Record<string, unknown>; [k: string]: unknown } }
  | { type: 'markdown'; text: string }
  | { type: 'group'; title: string | null; views: ResultView[] };

/** A result's view with where it comes from (`results.views`). */
export interface ResultViewEntry {
  /** the step's description ("Plug A") */
  step: string;
  /** the result's id (sclab's results registry): with `viewer`, what `results.table` takes */
  result: string;
  /** its History entry (the index in the summary's `history`) */
  entry_index: number;
  /** the viewer's name */
  viewer: string;
  /** what the Results tab lists it by */
  label: string;
  /** the plugin that registered the viewer (null: sclab's own, or registered from a notebook) */
  plugin: string | null;
  view: ResultView;
}

/** A plot preset that applies to the data now (sclab dev76 `Session.plot_presets`): `plot` the plot controls, as a
 *  workflow slot's `plot`, applied as a run's (state/plotPresets). */
export interface PlotPreset {
  name: string;
  label: string;
  plot: Record<string, unknown>;
  when: string | null;
  plugin: string | null;
}

export interface ActionSchema {
  type: 'Action';
  name: string;
  label: string;
  help: string;
  enabled: boolean | SourceRef;
  tooltip: string;
  style: 'danger' | 'info' | '';
}

export type StepCategory = 'pipeline' | 'processing' | 'analysis' | 'annotation' | (string & {});

/** Entity type of a result column: "gene" cells are clickable (color the plot by that gene). */
export type ColumnKind = 'gene' | 'number' | 'text';

/** A result in the open dataset (web-side registry until sclab's lands; kinds: "de", "sctype"). */
export interface ResultInfo {
  /** uns key (scType: the label column, or "obs:<column>" when a DE result has that key) */
  key: string;
  /** "sctype": the cell types of a scType label column (no contrasts, identities or cut-off; rows: cell_type, cells,
   *  median_score with saved scores) */
  kind: 'de' | 'sctype' | 'enrichment' | 'periodic_genes' | 'pca';
  /** the name given to the run ("wt vs ko", " · 2" when repeated), else "DE · leiden · wilcoxon" */
  name: string;
  /** resolved params (method, group_key, condition_group, reference_group, layer, ...) */
  params: Record<string, unknown>;
  /** index of the history entry that wrote it, when known */
  history_id: number | null;
  /** ISO end time of that history entry, when known */
  time: string | null;
  /** every contrast, in params order: "3_vs_rest", "B_vs_A" (skipped ones included) */
  groups: string[];
  /** contrasts the params asked for but the table lacks (pseudobulk: too few cells); reason null when unknown, "cells" or
   *  "samples" for a viewer pseudobulk run (under 30 cells, under 2 samples per side) */
  skipped: { group: string; reason: string | null }[];
  /** a viewer pseudobulk run: samples per side of each tested contrast, [condition, reference] */
  samples?: Record<string, [number, number]>;
  /** cell identities when the DE ran per identity, else [] */
  identities: string[];
  n_rows: number;
  /** table columns (contrast and cell_identity left out) */
  /** the viewer tier's temporary result (SPEC §3.2): kept in this page only */
  temporary?: boolean;
  /** "category": a value of the result's label column (scType's cell types): a click selects its cells */
  columns: { name: string; kind: ColumnKind | 'category' }[];
  /** the dot plot's Rows choice by obs column, as saved in the dataset (`result.dot_rows`); no entry: all groups */
  dot_rows?: Record<string, DotRows>;
  /** kind "periodic_genes" (groups "periodic" and "all"; uns["periodic_genes"]) */
  periodic?: PeriodicInfo;
  /** kind "enrichment" (sclab's Enrichment step: uns["enrichment[_<name>]"], sclab.tools.enrichment's table) */
  enrichment?: EnrichmentInfo;
}

/** A saved PC subset (docs/contracts/pca-tools.md): `obsm[key]` holds those columns of X_pca. */
export interface PcSubset {
  key: string;
  /** 1-based, sorted */
  pcs: number[];
  /** PCA ran again since: not those columns of X_pca any more */
  stale: boolean;
  /** the steps whose last run read it (it can't be deleted then) */
  used_by: string[];
}

/** `pca.summary`: the PC list and the columns grid. */
export interface PcaSummary {
  /** the number of components */
  n: number;
  /** explained variance ratio per component; null without one */
  ratio: (number | null)[] | null;
  /** there are loadings (`pca.loadings` answers) */
  loadings: boolean;
  /** per obs column: Pearson's r (numeric) or R² (categorical) per component */
  columns: { key: string; kind: 'numeric' | 'categorical'; values: (number | null)[] }[];
  /** obs columns without a number (constant, all missing, too many levels) */
  left_out: string[];
}

/** `pca.loadings`: `[gene, loading]`, strongest first. */
export interface PcaLoadings {
  plus: [string, number][];
  minus: [string, number][];
}

/** `pca.enrichment`: the newest enrichment of a component's top genes since the last PCA. */
export interface PcaEnrichment {
  /** uns key of the table (an Enrichment result) */
  key: string;
  history_id: number;
  /** "+" then "-"; `tested`: the pole had genes to test; `n` significant terms, `terms` the lowest q of them */
  poles: { sign: '+' | '-'; tested: boolean; n: number; terms: { set_id: string; set_name: string; q: number | null; genes: string[] }[] }[];
}

/** The Periodic genes result (docs/contracts/periodic-genes.md). */
export interface PeriodicInfo {
  time_key: string;
  t_range: [number, number];
  t_units: string | null;
  n_periodic: number;
  n_genes: number;
  /** Bins as run, and those dropped for holding under 30 cells */
  bins: number;
  dropped: number;
  /** the time was fitted again since this run */
  stale: boolean;
}

/** `periodic.profile`: a gene's binned values at the bin centers and its fit over one cycle. */
export interface PeriodicProfile {
  gene: string;
  t_range: [number, number];
  times: number[];
  values: number[];
  fit_times: number[];
  fit: number[];
  /** the full curve's peak (the first harmonic's for a result from before sclab dev107) */
  peak_time: number | null;
  /** the curve's value there, with Harmonics above 1; else null */
  peak_value: number | null;
  amplitude: number | null;
  padj: number | null;
}

/** `periodic.peaks`: the shown genes' peak times, in equal bins over one cycle. */
export interface PeriodicPeaks {
  t_range: [number, number];
  counts: number[];
}

/** An Enrichment result (docs/contracts/enrichment.md). `params` holds the run's params (History's, collections and
 *  gene lists left out: `collections` here, `lists`). */
export interface EnrichmentInfo {
  method: 'ora' | 'gsea';
  /** the significance threshold (q_global below it) */
  alpha: number;
  /** rows of the table */
  n_tests: number;
  /** rows with `significant` */
  n_sig: number;
  /** the lists in table order: `id` = list, or "list|direction" for a DE list of ORA ("2_vs_rest|up"); `list` the
   *  table's list (a contrast, "<identity>: <contrast>", or a gene list's name); direction "up" / "down" / null */
  lists: { id: string; list: string; direction: 'up' | 'down' | null }[];
  /** the collections tested, in the run's order: `short` "GO BP" for a GO collection (its namespace), else its name;
   *  `component` the genome id (null unknown) */
  collections: { id: string; name: string; short: string; component: string | null }[];
  /** some set is a GO term ("GO:…"): Leaf terms only applies */
  has_go: boolean;
  /** the DE result tested (its uns key) and its group column; null for gene lists */
  de: { key: string; group_key: string | null } | null;
}

/** A row of an Enrichment result's view (`enrichment.view`). Counts and scores null when NA. */
export interface EnrichmentRow {
  /** EnrichmentInfo.lists[].id */
  list: string;
  /** EnrichmentInfo.collections[].id */
  collection: string;
  set_id: string;
  set_name: string;
  /** ORA: genes of the list in the set, and the set's size (within the background) */
  k: number | null;
  K: number | null;
  /** GSEA: the set's size in the ranking, and its leading edge's length */
  size: number | null;
  n_le: number | null;
  odds_ratio: number | null;
  NES: number | null;
  q: number | null;
  q_global: number | null;
  significant: boolean;
  /** null: not a GO term, or no ontology */
  leaf: boolean | null;
  /** ORA: the genes found; GSEA: [] */
  genes: string[];
  /** GSEA: the leading edge; ORA: [] */
  leading_edge: string[];
}

/** A cell of the Dots plot: genes found (GSEA: leading edge length), q, significant; null: not tested in that list. */
export type EnrichmentDot = { k: number; q: number; significant: boolean } | null;

/** `enrichment.view`: one filtered, sorted page and the plot's numbers. The plot follows every filter but
 *  Significant only. */
export interface EnrichmentView {
  /** rows after every filter */
  total: number;
  /** rows after the filters but Significant only */
  base: number;
  rows: EnrichmentRow[];
  /** Dots: the top 20 terms by their best q over the base rows (one per collection and set), × the lists shown */
  dots: { lists: string[]; terms: { collection: string; set_id: string; set_name: string }[]; cells: EnrichmentDot[][] };
  /** Bars: per list shown, its 8 base rows with the lowest q */
  bars: { list: string; rows: { collection: string; set_id: string; set_name: string; q: number; significant: boolean }[] }[];
  /** the largest −log10 q of the base rows, rounded up (at least 1); the largest dot count (at least 1) */
  q_max: number;
  k_max: number;
}

/** `qc.filter_stats`: a QC filter card's numbers for a gene set column. */
export interface QcFilterStat {
  column: string;
  /** in obs and numeric */
  present: boolean;
  /** the violin's axis end: a round number at or above the column's largest value */
  top: number;
  /** 40 counts of the values from 0 to `top` (NaN left out) */
  bins: number[];
  /** cells the ≤ value removes (above it, or NaN); null without a value */
  over: number | null;
}

/** Which groups a dot plot shows as rows, when not all: the tested groups and the reference, or a list. */
export type DotRows = { mode: 'compared' } | { mode: 'custom'; groups: string[] };

/** Dot plot numbers of a DE result (`result.dotplot`, sclab.tools.group_summary). */
export interface DotPlotData {
  /** in plot order; a gene repeats across bands */
  genes: string[];
  /** blocks of genes by contrast ("3" for 3_vs_rest) when grouped by the result's own column, else null */
  bands: { label: string; start: number; end: number }[] | null;
  groupby: string;
  /** groups with cells, in category order */
  groups: string[];
  n_cells: number[];
  /** genes x groups, row-major, float32 */
  mean: Float32Array;
  /** fraction of the group's cells with a nonzero value, likewise */
  fraction: Float32Array;
  /** the layer read ("X" for X) */
  layer: string;
  /** "layer": the layer's values; "log2cpm": log2-CPM of the counts layer (pseudobulk methods) */
  values: 'layer' | 'log2cpm';
  /** custom genes not in the data */
  missing: string[];
  /** top genes: contrasts where fewer than `wanted` pass the adj. p cut-off although more would without it */
  short?: { label: string; found: number; wanted: number }[];
}

export interface ResultTable {
  columns: string[];
  /** rows in `columns` order; null for NaN */
  rows: (string | number | null)[][];
  /** rows matching the query in this group */
  total: number;
  offset: number;
}

/** A column of an obs/var table. The first is the index (cell barcode, or the gene name with kind "gene"); `dtype` is
 *  pandas' ("index" for the first). */
export interface FrameColumn {
  name: string;
  kind: ColumnKind;
  dtype: string;
}

/** A page of adata.obs or adata.var. Bools come as "True"/"False", categories as text, NaN as null. */
export interface FrameTable {
  columns: FrameColumn[];
  /** rows in `columns` order */
  rows: (string | number | null)[][];
  /** rows matching the query */
  total: number;
  /** first row of the page (moved back to the last page when the data shrank under it) */
  offset: number;
}

/** `var.label_info` (gene labels: the rules are geneLabels.ts'). */
export interface VarLabelInfo {
  n: number;
  sample: string[];
  columns: { name: string; filled: number; differs: number }[];
  saved: { names?: string | null; descs?: string | null } | null;
  /** sclab's `gene_id_kind` of the var_names (sclab 0.5.0.dev79; absent in the mock and with older sclab: the app
   *  classifies `sample` itself, geneLabels.ts). `pattern`: "Ensembl", "locus tags", ... for ids. */
  id_kind?: { kind: 'ensembl' | 'id' | 'symbol' | 'mixed'; share: number; pattern: string | null };
}

/** `var.labels`: parallel to `ids` (the var_names). The `id_*` fields (specs gene-aliases.md §4): null without a
 *  `gene_id_status` var column (Attach gene info with an alias table); absent from readers that don't send them (the
 *  viewer's JS reader). */
export interface VarLabels {
  ids: string[];
  names: (string | null)[] | null;
  alt: (string | null)[] | null;
  descriptions: { codes: number[]; values: string[] } | null;
  /** per gene: gene_id_status (null: outside every run's genes) */
  id_status?: ('same' | 'renamed' | 'ambiguous' | 'unknown' | null)[] | null;
  /** per gene: the current id of a renamed gene, else null */
  id_current?: (string | null)[] | null;
  /** per gene: an ambiguous gene's candidate ids (its "now one of A, B" description), else null */
  id_targets?: (string[] | null)[] | null;
  /** per gene: the release its gene info came from ("PlasmoDB 72", else the file name), from History; code -1 none */
  id_release?: { codes: number[]; values: string[] } | null;
}

/** Search (case-insensitive substring of the index or of a shown text/categorical column), sort (a shown column or
 *  the index; missing values last) and page of an obs/var table. `columns`: the ones to show after the index (all
 *  when null; unknown names are skipped). */
export interface FrameQuery {
  offset?: number;
  limit?: number;
  sort?: string | null;
  desc?: boolean;
  query?: string | null;
  columns?: string[] | null;
  /** var.table: only the genes a gene tag (a true/false var column) marks */
  tag?: string | null;
  /** var.table: only the genes of that gene_id_status (the Genes filter's Renamed / Ambiguous / Unknown IDs) */
  status?: 'renamed' | 'ambiguous' | 'unknown' | null;
}

/** A feature the app downloads on demand (manifest.json `optional`). */
export interface InstallOffer {
  /** feature key for packages.install ("scrublet") */
  feature: string;
  /** what to name it in the UI ("scrublet") */
  label: string;
  /** extra download */
  bytes: number;
}

export interface WorkflowSlot {
  id: string;
  /** position in the workflow */
  index: number;
  label: string;
  /** condition such as "has_batches", or null */
  when: string | null;
  /** whether `when` holds for the open data */
  active: boolean;
  defaults: Record<string, unknown>;
  /** the slot's `plot` table (plot controls applied to the main plot after it runs, workflowPlot.ts); absent: none */
  plot?: Record<string, unknown>;
}

/** A workflow slot as in the TOML file (sclab Slot.to_dict: unset optional fields left out). */
export interface DraftSlot {
  step: string;
  id?: string;
  label?: string;
  when?: string;
  defaults?: Record<string, unknown>;
  plot?: Record<string, unknown>;
}

/** A workflow as plain data (sclab Workflow.to_dict), edited on the Workflows page. */
export interface WorkflowDraft {
  sclab_workflow?: number;
  name: string;
  description?: string;
  plot?: Record<string, unknown>;
  steps: DraftSlot[];
}

/** A validate() problem: `slot` index (null: the workflow's own fields), `field` ("name", "label", "defaults.n_pcs"). */
export interface WorkflowIssue {
  slot: number | null;
  field: string;
  level: 'error' | 'warning';
  message: string;
}

export interface CheckedDraft {
  draft: WorkflowDraft;
  issues: WorkflowIssue[];
  toml: string;
}

/** Editor edits (rpc workflow.edit); slots by index or id. */
export type DraftOp =
  | { op: 'add'; step: string; index?: number }
  | { op: 'duplicate'; slot: number | string }
  | { op: 'remove'; slot: number | string }
  | { op: 'move'; slot: number | string; index: number }
  | { op: 'set'; slot: number | string; fields: Partial<Record<'label' | 'when' | 'defaults' | 'plot', unknown>> }
  | { op: 'meta'; name?: string; description?: string };

/** Defaults form extras per param: `follows` the dataset when unset (data Source default or options); `free`: typed as
 *  text (data options, or none to offer here); `options`: a list the step computes (installed methods); `default`: the
 *  step's own default (null when it follows the dataset); `suggest`: this dataset's values of data options. */
export interface FormParam {
  name: string;
  follows: boolean;
  free: boolean;
  options: [string, unknown][] | null;
  default: unknown;
  suggest: string[];
}

/** A workflow (sclab.workflows): a TOML template of the step row. */
export interface WorkflowInfo {
  /** built-in key ("standard"), null for an imported one */
  key: string | null;
  /** a plugin's workflow (sclab dev75 `sclab.workflows.register`): the plugin's package ("scbamqc"); null or absent:
   *  sclab's own, or an imported one */
  plugin?: string | null;
  name: string;
  description: string;
  /** slots whose condition holds on the open data (picker "N steps") */
  n_steps: number;
  /** the workflow as TOML (sclab's to_toml) */
  toml: string;
  /** its `[plot]` table (the default plot state, workflowPlot.ts); absent: none */
  plot?: Record<string, unknown>;
}

/** A Keep / Drop slot's filtered column as its panel edits it (sclab dev75 `filter_slot_state`'s `columns`). The edit
 *  goes back as step.panel_state `{filters: {<every column>: {op: value}}}` with the slot; `unset: ["filters"]` resets. */
export interface KeepDropColumn {
  column: string;
  op: 'isin' | 'not_in' | 'between' | 'ge' | 'le' | 'isna' | 'notna';
  /** the current value: the values (isin, not_in), [lo, hi] (between), the bound (ge, le) or true (isna, notna:
   *  nothing to edit) */
  value: unknown;
  /** an isin that selects the missing values too (absent otherwise): an edit sends it back, or sclab drops it */
  na?: boolean;
  /** the slot's (the workflow's), null if it has none */
  default: unknown;
  /** isin / not_in: the column's values to pick from ([true, false] for a bool column); null: more than 100 (no
   *  control: the value read-only) or the column not there yet */
  options?: unknown[] | null;
  /** between / ge / le: the column's range; null when not numeric or not there yet */
  min?: number | null;
  max?: number | null;
}

/** One dataset info field (sclab.dataset_info.fields(), docs/contracts/dataset-info.md): its name and place (an obs / var
 *  column, a top-level uns key, or a key of sclab's own record), CELLxGENE 7.1.0's role for it, and what it allows. */
export interface InfoField {
  name: string;
  location: 'obs' | 'var' | 'uns' | 'sclab';
  label: string;
  help: string;
  type: string;
  /** the ontology term prefixes allowed ("CVCL": a Cellosaurus CVCL_xxxx) */
  ontology: string[];
  /** other values allowed ("unknown", "na") */
  special: string[];
  /** the only values allowed */
  values: unknown[];
  /** terms joined by " || " (sorted) */
  multi: boolean;
  cellxgene: 'required' | 'optional' | 'added' | null;
  /** the term id field this field is the label of */
  label_of: string | null;
}

/** sclab.dataset_info.check() / cellxgene_check() item */
export interface InfoCheck {
  field: string;
  location: string;
  status: 'present' | 'missing' | 'partial' | 'invalid';
  message: string;
}

/** A Samples row's value of a field column: one value, `{mixed, missing}` when the cells of the row don't share one
 *  (values, cells without), null when none has one. */
export type SampleValue = string | number | boolean | null | { mixed: number; missing: number };

/** The Samples tab's rows (dataset_info.samples): each row's key (as sclab's mappings match it) and cell count. */
export interface InfoSamples {
  by: string;
  rows: { key: string; n: number }[];
  /** cells without a row value */
  missing: number;
  values: Record<string, SampleValue[]>;
}

/** A suggested genome (guess_genomes), with what it came from ("ENSG prefix", "var['genome']") */
export interface InfoSuggestGenome {
  assembly: string;
  annotation: string | null;
  organism: string | null;
  evidence: string | null;
  /** with a registry: the genome entry's id (sclab.genomes) */
  id?: string | null;
  /** the registry genome's NCBI assembly accession, when the assembly is its name or alias */
  accession?: string;
}

/** A gene ID pattern as sclab.genomes takes it (`prefix` or `regex`, an optional `label`). */
export type GenomePatternWire = { prefix?: string; regex?: string; label?: string };

/** sclab.genomes' Registry.to_dict() (format v2): normalized entries (every key of their section, `source_kind`
 *  "preset" | "user", strains with organism_name, genomes with organism_name / taxon_id / strain_name / strain_taxon_id,
 *  annotations with genome_name / organism_id / taxon_id / accession), users' first. */
export type GenomeRegistryWire = {
  version: 2;
  organisms: Record<string, unknown>[];
  strains: Record<string, unknown>[];
  genomes: Record<string, unknown>[];
  annotations: Record<string, unknown>[];
  /** the reference library (sclab 0.5.0.dev92+; none built in): with organisms, strains, accessions, source_kind */
  references?: Record<string, unknown>[];
};

/** guess_genomes' record (with a registry: `genome_id`). */
export interface GenomeGuessWire {
  organism: string | null;
  genome: string | null;
  evidence: string;
  confidence: 'high' | 'medium' | 'low';
  genome_id?: string | null;
}

/** The Genomes page's document (sclab.genomes' format plus the app's `modified` per entry and `deleted` tombstones,
 *  id -> ms since the epoch). */
export type GenomesFileWire = {
  version: 2;
  organisms: Record<string, unknown>[];
  strains: Record<string, unknown>[];
  genomes: Record<string, unknown>[];
  annotations: Record<string, unknown>[];
  references?: Record<string, unknown>[];
  deleted?: Record<string, number>;
};

/** assign_summary's row: a reference component's genes in the open dataset (`component` null: genes of none). */
export interface AssignSummaryRow {
  component: string | null;
  kind: 'genome' | 'extra' | null;
  n_genes: number;
  fraction: number;
  /** by the component's gene table, its ID patterns, an extra's list; null for the genes of none (sclab dev96) */
  method: 'table' | 'pattern' | 'list' | null;
  /** the gene table's size, else null */
  n_table: number | null;
  /** of its genes, those another component's table also has */
  ambiguous: number;
}

/** sclab.gene_sets' JSON (a set or a collection): see src/lib/references.ts. */
export type GeneSetWire = Record<string, unknown>;

/** dataset_info.get: sclab's Session.dataset_info() and the editor's extras. */
export interface DatasetInfoData {
  /** sclab.dataset_info.read(): the fields present; a column that is not one value reads as a summary */
  info: Record<string, unknown>;
  checklist: InfoCheck[];
  cellxgene: InfoCheck[];
  fields: InfoField[];
  suggested: Record<string, unknown>;
  suggest: { genomes: InfoSuggestGenome[]; organism: { id: string; label: string | null; evidence: string | null } | null };
  /** the cell columns a Samples row can be */
  row_columns: string[];
  /** the row column (asked for, else sample_id, then batch; null: none) */
  by: string | null;
  samples: InfoSamples | null;
}

export interface StepSchema {
  /** protocol key ("qc") */
  name: string;
  /** sclab's key in history and codegen ("QC") */
  description: string;
  label: string;
  short_label: string;
  category: StepCategory;
  hidden: boolean;
  /** can run in this environment; when false, `unavailable` says why (e.g. "Notebook only…") */
  available: boolean;
  unavailable: string | null;
  /** Unavailable now, but the app can install what it needs (`packages.install`): show the
   *  step normally, Run reads "Install and run". null otherwise. */
  install: InstallOffer | null;
  /** The active workflow's slots for this step (sclab >= dev25), in workflow order; [] when the
   *  workflow doesn't list it. A step listed twice has two slots, each with its own values. */
  slots?: WorkflowSlot[];
  /** Hidden steps shown inside this step's panel (rpc): Doublet Detection's `combine_doublets` ("Combine calls"). Not
   *  steps of the row; `step.panel_state` / `step.run` take their names. */
  sub?: StepSchema[];
  pipeline: boolean;
  order: number;
  background: boolean;
  run_label: string;
  params: ParamSchema[];
  actions: ActionSchema[];
}

export interface ParamState {
  value: unknown;
  visible: boolean;
  enabled: boolean;
  /** [label, value] pairs */
  options?: [string, unknown][];
  min?: number;
  max?: number;
  /** the label now, for a param whose schema label is computed ({source: "dynamic"}, e.g. DE's "Override layer (X)") */
  label?: string;
  /** sclab dev32: the value sent for it is not offered ("Reference 'B' not found"); the value is then null (a choice) or
   *  the default (a text with options), and the panel's `reason` is the first such reason, which blocks the run */
  reason?: string;
  /** a File param (sclab dev76): the files plugins offer for it (ResourceChoice) */
  resources?: ResourceChoice[];
}

/** "Match on" (rpc, a step with `gene_key`; sclab dev121): whether the step holds a column (else it follows sclab's
 *  default, the form's "Auto"), the column Auto resolves to (null: the var_names, or nothing listed), the genes listed
 *  (0: none yet) and, per option column (null: the var_names), how many of them it matches. */
export interface MatchOn {
  set: boolean;
  auto: string | null;
  total: number;
  counts: [string | null, number][];
}

/** Gene Set Scores with "Score each genome": what a run will skip as empty (sclab dev126). A genome none of whose sets
 *  would get a column (without sets: whose "%" wouldn't): `total` its sets' genes, else its gene table's size, else
 *  null; `sets`: their ids; `column`: its "%" column too. `partial`: else one entry per skipped set (and one with no
 *  sets for a skipped "%") */
export interface GenomeSkip {
  genome: string;
  total: number | null;
  sets: string[];
  column: boolean;
  partial?: boolean;
}

export interface PanelState {
  match_on?: MatchOn;
  genome_skips?: GenomeSkip[];
  /** Score each genome without a gene table and no gene in any genome: no "%" column can be written */
  genome_no_tables?: boolean;
  /** a gene list step's run would find none of its genes: Run is off with this as its tooltip (also `reason`, when
   *  nothing else blocks) */
  no_match?: string;
  params: Record<string, ParamState>;
  /** can't run in this environment (missing package, notebook-only): grey chip, banner */
  unavailable: string | null;
  /** blocked by current inputs (e.g. "Needs PCA"): Run disabled, one line under Run */
  reason: string | null;
  /** Periodic genes: the cells of the smallest of the chosen time's bins, and the bins under 30 (rpc); null while the
   *  time or Bins is unusable */
  periodic?: { bins: number; smallest: number; under: number } | null;
  /** sclab's warning (the step's own, then the counts caveat's text in the app's words, joined by "; ") */
  warning: string | null;
  /** sclab dev76: the step reads the counts layer, which doesn't look like raw counts (rpc); null otherwise */
  counts_warning?: CountsWarning | null;
  /** the reason (or a param's) is that the step needs R while R methods are off (rpc R_OFF / R_NONE): the UI links
   *  Settings › Backend when R can be turned on (rMethods.available) */
  r_off?: boolean;
  error: string | null;
  tool: string | null;
  running: boolean;
  actions: Record<string, { enabled: boolean; tooltip: string }>;
  /** sclab's estimate (dev26+) for a run with these values: peak memory above the current heap and a rough
   *  single-threaded time; both null for a step without a model. null while the step can't run; absent before dev26.
   *  The time of DE's cell-level tests is rpc's own (_de_seconds). */
  estimate?: StepResources | null;
  /** distributions the current params need that aren't installed (dev27+, e.g. ["pydeseq2"] for DE's
   *  pseudobulk_deseq2), [] otherwise */
  needs?: string[];
  /** the app can install them on demand (a bundled feature): Run reads "Install and run" */
  install?: InstallOffer | null;
  /** a Zarr in view only: sclab's `reason` says the step needs X loaded first ("Load the data into memory first", sclab
   *  dev31 lazy Session); false for the steps that run on the lazy data (Neighbors, UMAP, Cluster, ...) */
  needs_load?: boolean;
  /** the step queue's promises: where a run with these values would write, from sclab's Step.outputs (dev79; records
   *  without a `kind` are other writes, e.g. {X: "X"}); [] for a step that declares none or not known yet */
  outputs?: StepOutput[];
  /** where it reads, from sclab's Step.inputs (slot "X": it reads X); [] unknown (a plugin's), not "reads nothing" */
  inputs?: StepOutput[];
  /** Guided Pseudotime (sclab dev45+): the last run's Principal curve, Closed (null after another Order) */
  loop_fit?: LoopFit | null;
  /** Guided Pseudotime (sclab dev47+): the last Order's Principal curve, Open (null after another Order); dev49: of a
   *  run or a preview_order, as loop_fit */
  path_fit?: PathFit | null;
  /** Guided Pseudotime (sclab dev49): the last Order's Polar curve, of a run or a preview_order (null after another) */
  polar_fit?: PolarFit | null;
  /** Guided Pseudotime (sclab dev49): the last preview_fits (null after a run or a preview_order) */
  fit_preview?: FitPreview | null;
  /** Guided Pseudotime (rpc): the panel's Cells selection against obs["drawn_path"] (the last Order): cells with an
   *  order, and cells without one ("too far from the curve"), and `fit`: selected cells in Principal curve's category
   *  fit subset (absent without one); absent without obs["drawn_path"] */
  order_counts?: { ordered: number; too_far: number; fit?: number };
  /** A Keep / Drop slot (sclab dev70, `filter_rows` with `slot`): the button's label ("Keep", "Drop" with drop), the
   *  cells its filters select in the current data, the cells a run leaves, the cells now and sclab's "71 of 300 cells" */
  run_label?: string;
  selected?: number;
  kept?: number;
  n_obs?: number;
  count?: string;
  /** A Keep / Drop slot (sclab dev75): a control per filtered column, to edit its values (KeepDropColumn) */
  columns?: KeepDropColumn[];
  /** Preprocess (rpc): the values of sclab's batch key (processor.batch_values; 0 without one); "Group by" shows only
   *  above 1 */
  n_batches?: number;
  /** UMAP (rpc): the neighbors of the graph in the data (uns["neighbors"]["params"]); absent without one */
  n_neighbors?: number;
  /** QC (rpc): the cells its filters would keep (null: unknown, view only); at 0 `reason` is "No cells left · loosen
   *  the filters" (QC_NO_CELLS) and step.run refuses the run */
  qc_kept?: number | null;
  /** Combine calls (rpc, `combine_doublets`): cells called doublet now (Drop doublets' count) */
  n_doublets?: number;
  /** Combine calls (rpc): the rule and methods of the last combine (sclab's uns["doublet"]["params"]), null before one */
  combined?: { rule: string; methods: string[] } | null;
  /** Layer roles (rpc, `set_layer_roles`): each matrix with its detected kind (`negative`: it has negative values);
   *  `pending`: the dataset is view only; `has_x`; `recorded`: roles are recorded for it (a link's are not used) */
  layer_roles?: { matrices: (RoleMatrix & { negative?: boolean })[]; pending: boolean; raw_other?: RawOther; has_x?: boolean; recorded?: boolean };
  /** Transform layer (rpc, `transform_layer`): the note under Rebuild counts ("6,558 of 8,057 cells exact · the rest
   *  rounded"), the amber "Source isn't raw counts", "Adds about 320 MB", and why Rebuild counts is off for the source
   *  ("Needs a reversible log-normalized layer"; null: it isn't) */
  transform?: { exact_note: string | null; source_note: string | null; adds: string | null; rebuild_reason: string | null };
  /** scType (rpc _adapt_sctype): the markers file's summary ("Long table · 412 markers · 18 cell types"), its gene match
   *  ("396 of 412 marker genes found"; `match_low` under half: amber), why it can't be read, "Overwrites sctype", and
   *  what Annotate by can use (categorical columns, the first or leiden; a neighbors graph) */
  sctype?: {
    summary?: string;
    match?: string;
    match_low?: boolean;
    unreadable?: string;
    overwrites?: string;
    has_clusters?: boolean;
    default_cluster?: string | null;
    has_neighbors?: boolean;
  };
  /** Attach gene info (sclab_web.gene_info, docs/contracts/gene-info.md): the table's size, the match of its ID column
   *  (`matched` of `total` genes; null until an ID column is chosen), the table columns `var` already has, the first 5
   *  matched genes with the chosen columns; `error`: the table can't be read (the reason says "Can't read …") */
  gene_info?: GeneInfoPanel | null;
}

/** Attach gene info's panel extras (rpc gene_info.panel). */
export interface GeneInfoPanel {
  name?: string;
  n_rows?: number;
  n_columns?: number;
  total?: number;
  matched?: number | null;
  exists?: string[];
  preview?: { columns: string[]; rows: string[][] } | null;
  error?: string;
}

/** gene_table.scan: a GFF3 / GTF file's feature types and, per type, its attributes (filled share, first value). */
export interface GeneTableScan {
  name: string;
  size: number;
  format: 'gff3' | 'gtf';
  features: { type: string; count: number }[];
  default_feature: string;
  attributes: Record<string, { key: string; filled: number; sample: string }[]>;
  id_default: Record<string, string | null>;
  /** per feature type, its normalized Description (null: no row has one); absent from an older backend */
  description?: Record<string, GeneTableDescription | null>;
}

/** Make gene table's one Description row, whatever the source: `filled` the share of rows with one, `source` where most
 *  came from ("description", "gene_description", or sclab's "product (mRNA)"; null when it can't tell), `keys` the raw
 *  attributes that feed it (Columns doesn't list them again). A table writes it as `description`, last. */
export interface GeneTableDescription {
  filled: number;
  sample: string;
  source: string | null;
  keys: string[];
}

/** gene_table.preview: the table's first rows; `repeats`: rows whose ID came before (the first kept). */
export interface GeneTablePreview {
  header: string[];
  rows: string[][];
  n_rows: number;
  repeats: number;
  no_id: number;
}

/** The options of Make gene table (gene_table.preview / make). */
export interface GeneTableOptions {
  path: string;
  feature: string;
  id_from: string;
  columns?: string[];
  location?: boolean;
}

/** sclab's panel_state `polar_fit`: Polar's closed curve around the cells' mean in its 2 columns. Order 0 is along
 *  `zero_angle` from the centre and grows counterclockwise. `too_far` (rpc) as LoopFit's. */
export interface PolarFit {
  rep: string;
  /** its 2 columns of `rep` */
  columns: [number, number];
  centre: [number, number];
  /** 256 x 2, closed (vertex i at order i / 256) */
  curve: number[][];
  zero_angle: [number, number];
  direction: string;
  too_far?: number;
}

/** sclab's panel_state `fit_preview` (preview_fits): each column of `rep` fitted along the current order. */
export interface FitPreview {
  rep: string;
  /** "Dim 1", ... (every column of `rep`) */
  columns: string[];
  /** 101 positions from 0 to 1 */
  t: number[];
  /** 101 x columns: the fitted curves at `t` */
  curves: number[][];
  /** per column, relative to the best (1.0) */
  snr: number[];
  /** Fit's SNR at preview time (`kept` is snr >= it) */
  min_snr: number;
  kept: boolean[];
}

/** `pseudotime.fit_dots`: Preview fits' dots, the first `m` columns of `rep` against the order (obs["drawn_path"]) for
 *  at most 1,500 cells of the Cells selection with an order (the same cells in every column). */
export interface FitDots {
  rep: string;
  /** cells with an order, and how many are drawn */
  n_cells: number;
  shown: number;
  m: number;
  /** the order is of a closed path (it wraps) */
  periodic: boolean;
  /** each drawn cell's order (0-1), float32 */
  t: Float32Array;
  /** shown x m, row-major, float32 */
  values: Float32Array;
}

/** sclab's panel_state `loop_fit`: the closed curve of a Principal curve run. Positions are of `rep`'s columns;
 *  values rounded to 4 significant digits. `too_far` (rpc): cells of the panel's Cells selection without an order. */
export interface LoopFit {
  rep: string;
  /** the curve's columns: the searched order_dims */
  columns: number[];
  /** the loop's plane, 2 columns of `columns` */
  plane: [number, number];
  /** the refits' columns, among `columns` */
  dims: number[];
  centre: number[];
  axes: number[][];
  /** 256 x columns, closed (vertex i at order i / 256) */
  curve: number[][];
  /** ring score of the plane */
  hole: number;
  n_holes: number;
  too_far?: number;
}

/** sclab's panel_state `path_fit`: the open curve of a Principal curve run (Shape Open), from start to end. `flipped`
 *  (rpc): the curve reversed for the panel's current Start at (it sets the direction only, a run would flip it so). */
export interface PathFit {
  rep: string;
  columns: number[];
  dims: number[];
  /** 256 x columns, start to end (vertex i at order i / 255) */
  curve: number[][];
  init: unknown;
  too_far?: number;
  flipped?: boolean;
}

/** One record of sclab's Step.outputs or Step.inputs: where (slot → name or names: {obsm: "X_pca"}, {X: "X"}), and for
 *  a result its kind and title; no kind: other data the step writes. */
export interface StepOutput {
  kind?: string;
  location: Record<string, string | string[]>;
  title?: string;
}

export interface StepResources {
  memory_bytes: number | null;
  seconds_hint: number | null;
  /** the model in words ("~ 0.9 GB: X 38k×20k, 120M nnz"), "no model" without one */
  basis: string;
}

/** One slot of `estimate.pipeline`: sclab's estimate for the slot's values. */
export interface PipelineStepEstimate extends StepResources {
  step: string;
  /** workflow slot id; null without a workflow */
  slot: string | null;
  label: string;
  /** estimated on a planned input (UMAP and Cluster before Neighbors: a graph of cells x n_neighbors x 1.5 edges) */
  projected: boolean;
}

/** `estimate.pipeline`: peak memory of the workflow's slots still to run after `after` (size check after QC). */
export interface PipelineEstimate {
  after: string;
  n_obs: number;
  steps: PipelineStepEstimate[];
  /** the heap the host sent (memory in use now) */
  heap_bytes: number | null;
  /** the largest step extra, null when no remaining step has a model */
  peak_extra_bytes: number | null;
  /** label of the step with that peak */
  peak_step: string | null;
  /** heap_bytes + peak_extra_bytes; null when either is unknown */
  peak_bytes: number | null;
}

/** `estimate.shape`: Preprocess on a dataset of a given shape, without and with "Keep only HVGs" (size check before opening). */
export interface ShapeEstimate {
  /** Preprocess's extra peak memory (sclab's estimate); null without a model */
  memory_bytes: number | null;
  /** the same with subset_hvg on; null without a model, equal to memory_bytes when sclab has no subset_hvg */
  hvg_memory_bytes: number | null;
  /** N top genes per method (sclab's default when none is set), at most the gene count; null if unknown */
  n_top_genes: number | null;
  /** HVG methods Preprocess starts with: 1 keeps about `n_top_genes`, several keep at least that (their union); null if unknown */
  n_methods?: number | null;
  basis: string;
  hvg_basis: string;
}

export interface SnapshotStatus {
  /** OPFS with sync access handles in this worker (false on WebKit, see the browser spike) */
  available: boolean;
  quota_bytes: number | null;
  usage_bytes: number | null;
  reason: string | null;
}

export interface SnapshotInfo {
  id: string;
  bytes: number;
  /** a dataset copy in the folder on this computer (snapshot.list; absent: browser storage) */
  place?: 'folder';
  /** seconds: Python write + OPFS copy */
  seconds?: number;
}

/** Where a snapshot lives (OPFS): restore points (only the latest is kept) or the copies of datasets left by a switch. */
export type SnapshotDir = 'restore' | 'datasets';
/** Where a dataset copy is (storage/place.ts): its entry says; a call without it finds it (the folder first). A call
 *  that names the folder never falls back to browser storage. */
export type CopyPlace = 'browser' | 'folder';

/** memory.report (Settings › Memory): what holds memory and what can be freed. Bytes; null when unknown. */
export interface MemoryReport {
  /** in use now: the browser's allocated wasm bytes (the worker's measure, else the wasm size: `estimate`), a kernel's
   *  process RSS (else the sum of the parts: `estimate`) */
  used: number | null;
  /** the browser's 4 GB, a kernel's cgroup / spawner limit or the host's memory; null when unknown */
  limit: number | null;
  /** a kernel's limit: its own ("cgroup") or the machine's, shared ("host") */
  source: 'cgroup' | 'host' | null;
  /** `used` is not measured */
  estimate: boolean;
  environment: 'browser' | 'kernel';
  /** the datasets in memory (`id` as dataset.live gives it); `active`: the open one */
  datasets: { id: string; name: string | null; bytes: number | null; active: boolean; lazy: boolean }[];
  /** restore points: in this process's files and (the browser) browser storage; `storage`: the bytes of those in
   *  browser storage, not in memory */
  restore: { count: number; bytes: number; storage?: number; items: { id: string; bytes: number; mtime: number; where?: 'memory' | 'storage' }[] };
  caches: { bytes: number | null };
}

/** A merge input (merge.preview, merge.create): `key` "current" is the open dataset, a live id (`dataset.live`) a
 *  dataset in a kernel's memory, read where it is; the others were read by merge.stage; `value` is its cells' value in the label column; `name` the dataset's name (rows and messages). */
export interface MergeInput {
  key: string;
  value: string;
  name: string;
}

/** One input of a merge preview (sclab merge_preview). Medians over the genes kept; with equalize_depth, the medians
 *  expected after thinning (depth ratio 1). */
export interface MergeRow {
  key: string;
  name: string;
  value: string;
  n_obs: number;
  n_vars: number;
  /** sclab's label for the gene names: "Ensembl IDs", "IDs (locus tags)", "Symbols", "Mixed IDs and symbols" */
  id_kind: string;
  genes_dropped: number;
  genes_filled: number;
  /** "Integer", "Not integer" or "Missing" */
  counts: string;
  median_counts: number | null;
  median_genes: number | null;
  depth_ratio: number | null;
  /** the input has the label column already: its values are replaced */
  label_replaced: boolean;
}

export interface MergePreview {
  n_obs: number;
  n_vars: number;
  shared_genes: number;
  union_genes: number;
  join: 'inner' | 'outer';
  label: string;
  equalize_depth: boolean;
  /** the lowest median counts per cell (what Equalize depth thins to) */
  min_median_counts: number;
  max_depth_ratio: number;
  datasets: MergeRow[];
  /** obs columns only some inputs have -> the label values of those that have them, in input order; {} when none.
   *  Both joins keep them (NA for the other inputs' cells) */
  columns_partial: Record<string, string[]>;
  /** block Create */
  errors: string[];
  warnings: string[];
}

export interface StepResult {
  summary: DatasetSummary;
  /** the toast after the run, for a step that says more than "<label> done" (scType: "Labeled 8,057 cells · 14 cell
   *  types · 312 Unknown") */
  done?: string;
  /** null when the run recorded none (a preview action: Guided Pseudotime's preview_order, preview_fits; a plot-only
   *  action) */
  entry: (HistoryEntry & { versions?: Record<string, string | null> }) | null;
  /** the plot the run asked for (sclab dev75: the step's requests, then its slot's `plot`; sclab's PLOT_KEYS, as a
   *  slot's `plot`); null or absent: none */
  plot?: Record<string, unknown> | null;
  /** Attach Metadata to the cells: the obs columns it added that look like categories (sclab dev86 `looks_categorical`),
   *  for the hint "cluster looks like categories · Make categorical"; absent: none (or an older sclab) */
  looks_categorical?: string[];
}

/** Point positions of a scatter (`plot.coords`): one per cell, float32, NaN for missing. */
export interface PlotCoords {
  n: number;
  x: Float32Array;
  y: Float32Array;
  /** finite min and max; null when every value is missing */
  x_range: [number, number] | null;
  y_range: [number, number] | null;
  /** the third axis (3D, when `z` was asked for) */
  z?: Float32Array;
  z_range?: [number, number] | null;
}

/** `debug.umap_grid` params: lists of values; `init` 'spectral' or 'pca'; `n_epochs` null: auto (500 up to 10,000 cells,
 *  else 200); `seed`: the layout's random_state and the subsample's; `max_cells` null: all cells. */
export interface UmapGridParams {
  use_rep: string;
  n_neighbors: number[];
  min_dist: number[];
  spread: number[];
  init?: 'spectral' | 'pca';
  n_epochs?: number | null;
  seed?: number;
  max_cells?: number | null;
}

/** One layout of `debug.umap_grid`: its values, umap's a and b, the seconds of its layout and of its graph. */
export interface UmapGridPanel {
  n_neighbors: number;
  min_dist: number;
  spread: number;
  a: number;
  b: number;
  seconds: number;
  graph_seconds: number;
}

/** `debug.umap_grid` result. `coords`: float32, panels × n × 2 (x, y per cell) in the order of `panels`; `cells`: with a
 *  cell cap, the rows of the subsample (uint32, sorted), absent otherwise. `neighbors_params`: what the Neighbors step's
 *  Run takes for these graphs (n_neighbors aside); `umap_step`: the values the UMAP step always runs with. */
export interface UmapGrid {
  n: number;
  n_obs: number;
  use_rep: string;
  init: 'spectral' | 'pca';
  n_epochs: number;
  n_epochs_auto: boolean;
  seed: number;
  neighbors: { dims: [number, number]; metric: string; batch_key: string | null };
  neighbors_params: Record<string, unknown>;
  umap_step: { min_dist: number; spread: number; init: string; n_epochs: number | null; seed: number };
  panels: UmapGridPanel[];
  seconds: number;
  coords: Float32Array;
  cells?: Uint32Array;
}

/** Per-cell colors (`plot.color`): numbers (an obs column, or a gene in a layer) or category codes. */
export type PlotColor =
  | {
      kind: 'numeric';
      /** float32, NaN for missing */
      values: Float32Array;
      range: [number, number] | null;
      n_nan: number;
      column?: string;
      gene?: string;
      /** the layer read ("X" for X) and its caption name (X: what it holds, e.g. "counts_log1p_scale") */
      layer?: string;
      layer_label?: string;
    }
  | {
      kind: 'categorical';
      /** category index per cell; `na_code` (the type's top value) for missing */
      codes: Uint8Array | Uint16Array;
      categories: string[];
      counts: number[];
      na_code: number;
      n_na: number;
      column: string;
    };

/** A Genes plot tab's selection of cells: "all", or the Select tab's selection as a recorded selection (the filters and
 *  one shape as code, or a stored mask; Guided Pseudotime's `cells_selection` format). */
export type GenesCells = { cells?: 'all' } | { cells: 'selection'; selection: Record<string, unknown> };

/** Why a Genes plot has nothing to draw: the tab shows `message` with `why` under it (not an error). `gene`: the gene is not
 *  in the data (`hvg_only`: the data was reduced to its HVGs); `layer`, `column`: not there; `not_categorical` (groupby) /
 *  `not_numeric` (X): the column is the wrong kind; `no_cells`: no cell with a value in the chosen cells. */
export interface GenesMiss {
  state: 'miss';
  /** `fit`: sclab refused the trend's fit (genes.trend: LOESS with a period, a period that is not above 0); a spline that finds no grid (too few distinct x or gaps) is no miss: `fit_note` */
  reason: 'gene' | 'layer' | 'column' | 'not_categorical' | 'not_numeric' | 'no_cells' | 'fit';
  /** the title: "CD3E not in the data", "layer 'x' missing", "No cells", "LOESS is not periodic" */
  message: string;
  /** the line under it, when there is one: "the data holds the 2,000 HVGs only", "4,210 cells without dpt_pseudotime" */
  why: string | null;
  gene?: string;
  groupby?: string;
  x_key?: string;
  layer?: string;
  layer_label?: string;
  hvg_only?: boolean;
  n_cells?: number;
  n_dropped?: number;
}

/** One group of `genes.by_group` (sclab expression_by_group, plus the 5-95% whiskers). */
export interface GenesGroup {
  /** the group's label (a bool: "True" / "False") */
  group: string;
  /** index in `categories`: the palette slot is `cat % 20` (--sc-cat-*), as the cell plot colors it */
  cat: number;
  n: number;
  n_expressing: number;
  /** 0-100 */
  pct_expressing: number;
  /** 0-1: the share of cells not in the violin */
  zero_fraction: number;
  /** over all the group's cells, zeros included */
  mean: number;
  median: number;
  q1: number;
  q3: number;
  /** Tukey's whiskers (1.5 IQR) and the 5th and 95th percentiles: the same cells */
  whisker_low: number;
  whisker_high: number;
  p5: number;
  p95: number;
  /** the extremes of the cells (sclab 0.5.0.dev62; computed by sclab_web before) */
  min?: number;
  max?: number;
  /** with `split_by`: the Split by value and its index in the column's categories (the palette slot) */
  split?: string;
  split_cat?: number;
}

/** `genes.by_group` result (the numbers of the violins). Buffers: `grid` (float32, n_grid: the shared value axis, from the
 *  lowest to the highest value of the cells), `density` (float32, groups x n_grid row-major: the violin of the expressing
 *  cells, its integral over `grid` the group's expressing fraction), and with points `points_group` (uint16: index into
 *  `groups`), `points_cell` (uint32: position in adata), `points_value` (float32). */
export interface GenesByGroup {
  state: 'ok';
  gene: string;
  groupby: string;
  /** the layer read ("X" for X) and its caption name */
  layer: string;
  layer_label: string;
  cells: 'all' | 'selection';
  /** every category of `groupby` in order, empty ones too (plot.color's order: palette slot = index % 20) */
  categories: string[];
  /** the groups with cells, in category order; with `split_by` one entry per (group, split) pair with cells, in group
   *  then split order */
  groups: GenesGroup[];
  /** the Split by column (null: none), its values with cells in category order, and sclab's colors for them (null:
   *  none, the app's palette by `split_cat`) */
  split_by?: string | null;
  splits?: string[] | null;
  split_colors?: string[] | null;
  /** the violins' shared kernel bandwidth; null when fewer than 2 cells express the gene */
  bandwidth: number | null;
  expr_threshold: number;
  /** cells used; `n_cells`: cells in the chosen cells; `n_dropped`: of those, cells without a group */
  n: number;
  n_cells: number;
  n_dropped: number;
  value_range: [number, number];
  n_grid: number;
  /** the sample's size and its cells per group; null without `n_points` */
  points: { n: number; per_group: number } | null;
  /** Python of the view (the sclab call and a plotly figure) */
  code: string;
  seconds: number;
  grid: Float32Array;
  density: Float32Array;
  points_group?: Uint16Array;
  points_cell?: Uint32Array;
  points_value?: Float32Array;
}

/** Per-bin numbers of `genes.trend`, one entry per non-empty bin in x order (sclab expression_trend); null: NaN (one cell). */
export interface GenesBins {
  left: number[];
  right: number[];
  center: number[];
  n: number[];
  mean: number[];
  sd: (number | null)[];
  sem: (number | null)[];
  q1: number[];
  median: number[];
  q3: number[];
  /** 0-100 */
  pct_expressing: number[];
}

/** `genes.trend` result. Buffers: `points_x`, `points_y` (float32, a sample of the cells), `hist_counts` (uint32, nx x ny,
 *  `hist_counts[i * ny + j]`: x bin i, y bin j; counts of all the cells used). */
export interface GenesTrend {
  state: 'ok';
  gene: string;
  x_key: string;
  layer: string;
  layer_label: string;
  cells: 'all' | 'selection';
  /** cells used (finite x); `n_cells`: cells in the chosen cells; `n_dropped`: of those, cells with NaN or infinite x */
  n: number;
  n_cells: number;
  n_dropped: number;
  binning: 'quantile' | 'width';
  expr_threshold: number;
  bins: GenesBins;
  /** The fit at `n_grid` x values (LOESS: lo / hi the band, null when fewer than 3 cells; y, lo and hi are null where
   *  sclab's fit is undefined: a gap between a few tied x values. Spline: lo / hi a bootstrap band, null when no window
   *  has 2 cells; also `roughness`, `grid_size` and `lam`, on x rescaled to [0, 1]); null without `fit` or under 50 cells */
  fit: {
    x: number[];
    y: (number | null)[];
    lo: (number | null)[];
    hi: (number | null)[];
    roughness?: number;
    grid_size?: number;
    lam?: number;
  } | null;
  /** why `fit` is null though asked for: "Fit needs 50+ cells", "No spline fit · too few distinct x values, or gaps · use LOESS" */
  fit_note: string | null;
  /** x is cyclic with this period (x modulo it; bins, fit, points, histogram and `x_range` over [0, period]); null: not */
  period: number | null;
  x_range: [number, number];
  y_range: [number, number];
  points: { n: number } | null;
  /** the 2D histogram's grid; `x_log`: x edges log-spaced (count columns) */
  hist: { nx: number; ny: number; x_edges: number[]; y_edges: number[]; max: number; x_log: boolean } | null;
  code: string;
  seconds: number;
  points_x?: Float32Array;
  points_y?: Float32Array;
  hist_counts?: Uint32Array;
}

/** A pinned view as sclab stores it in `uns["sclab"]["views"]` (sclab.dataset.plotter._views, spec version 3), so views
 *  round-trip with the notebook. Keys the app doesn't use are kept as they are. */
export interface ViewSpec {
  v: number;
  id: string;
  name: string;
  /** ISO 8601 */
  created?: string;
  /** "controls": the plot controls; "gene": colored by `gene` (sclab's Gene Expression plots); "genes": the app's Genes
   *  tab (`genes`; stored beside sclab's list, uns["sclab"]["genes_views"], since sclab's reader keeps the other two) */
  source: 'controls' | 'gene' | 'genes';
  /** sclab's PlotterControls values (data_key, n_dimensions, selected_axes_1…, color, marker_size, …) */
  controls: Record<string, unknown>;
  /** the zoom: plotly axis ranges (log10 units on log axes), or a 3D camera; null: the whole data */
  ranges?: { x?: [number, number] | null; y?: [number, number] | null; camera?: unknown } | null;
  dragmode?: string | null;
  /** what drew it ("plotly"; "jscatter": no zoom synced back; "sclab-web") */
  backend?: string;
  /** sclab: the steps that changed the data when pinned (views.save fills it from web.history_success) */
  history_hash?: string;
  n_obs?: number;
  settings?: { min_size?: number; marker_px?: number };
  gene?: { gene: string; layer: string; colorscale: string | null };
  /** a Genes view: the tab's gene, layer (null: the default), X, Split by and display options (GenesOpts) */
  genes?: { gene: string; layer: string | null; x: string; split: string; o: Record<string, unknown> };
  /** the app's own fields */
  web?: {
    /** successful history entries when pinned; null: pinned on other data (no prefix of the history matches) */
    history_success?: number | null;
    /** figure size on screen, CSS px */
    size?: [number, number];
    /** color scale of numeric obs columns (null: viridis) */
    colorscale?: string | null;
    /** 1D: the plot's settings (variable, histogram or density, bins, group column, violin or strip; strips: the
     *  Color by, a gene color's layer, its colormap and color scale; violins: the Split by) */
    dist?: {
      v: string;
      layer: string | null;
      hist: 'hist' | 'density';
      bins: string;
      group: string | null;
      gkind: 'violin' | 'strip';
      scale?: string | null;
      color?: string;
      color_layer?: string | null;
      colormap?: string | null;
      color_scale?: string | null;
      /** violins: Split by (a categorical column) */
      split?: string | null;
    };
    /** the scales of the metadata axes and of a numeric color ("linear", "log", "log1p"); missing on older views */
    scales?: { x?: string; y?: string; color?: string };
    /** a categorical color's names on the plot (Plot tab "Labels on plot"); missing on older views: off */
    labels?: boolean;
    /** a gene color draws high values on top ("Draw high values on top"); missing on older views: on */
    high_on_top?: boolean;
    /** 3D: the camera (yaw, pitch, distance, target in the plot's normalized units) */
    camera?: { yaw: number; pitch: number; dist: number; target: [number, number, number] };
  };
  [key: string]: unknown;
}

/** Guided Pseudotime's `guide` param (sclab.tools.cellflow.drawn_path's arguments): SVG path data in the plot's
 *  coordinates ("M x,y L x,y ..."; strokes concatenated), or "auto" (a closed path fitted around the cells), drawn on
 *  columns `dims` of obsm[`basis`]. */
export interface PseudotimeGuide {
  path: string;
  basis: string;
  dims: [number, number];
}

/** `pseudotime.signal`: each component of `use_rep` (the first 16) along the drawn path, with the curve the fit draws
 *  through it (as the notebook's Plot signal). Cells far from the path are left out; at most `shown` cells. */
export interface PseudotimeSignal {
  use_rep: string;
  /** the path is closed: the fit is periodic */
  periodic: boolean;
  min_snr: number;
  /** cells near the path, and how many of them are drawn */
  n_cells: number;
  shown: number;
  /** each shown cell's position along the path (0–1) */
  t: number[];
  /** curve positions (0–1) */
  t_curve: number[];
  dims: { name: string; snr: number; values: number[]; curve: number[] }[];
}

/** `pseudotime.curve`: the fitted path (obsm["<key>_path"]) through the cells in pseudotime order, at most 512 points,
 *  every component of `use_rep`. */
export interface PseudotimeCurve {
  key: string;
  use_rep: string;
  periodic: boolean;
  /** points x components */
  points: number[][];
}

/** `pseudotime.estimate_start`: log1p total counts per cell along a periodic pseudotime as computed (a start a run
 *  applied undone), the smoothed curve, and the steepest drop sclab finds there (sclab.tools.cellflow.estimate_start). */
export interface PseudotimeStart {
  key: string;
  smoothing: number;
  /** cells with a pseudotime, and how many of them are drawn */
  n_cells: number;
  shown: number;
  /** each shown cell's pseudotime (0–1) and log1p total counts */
  t: number[];
  y: number[];
  /** the smoothed curve: 201 positions (0–1) and its values */
  t_curve: number[];
  curve: number[];
  /** the drop on this axis */
  position: number;
  /** apply_start's arguments for it: where 0 goes (on the reversed axis if `flip`), and the direction reversed */
  offset: number;
  flip: boolean;
  confidence: number;
  low_confidence: boolean;
}

// ---------- methods ----------

/** Where a dataset comes from. `file` is read by the backend's host side (JS) into its FS. `dir`: a local folder (a
 *  .zarr store), its files by path inside it ("X/zarr.json"); the host mounts it read-only, nothing is copied. A .zarr
 *  `url` is read in place, piece by piece, not downloaded; so is one with `format: 'zarr'`, a Zarr store whatever its
 *  name (a check found one at the address: the URL tab's, `?open`'s), read with sclab's `format="zarr"`. `s3` (url, mtx): the S3 folder it was picked in, kept by the app
 *  (the table browser starts there); never sent to the backend. `linked`: the URL came in a link (`?open`), so a kernel reads
 *  it without `trusted` (public addresses only). `viewer`: the viewer tier's dataset by address (viewer/fetchGuard.ts):
 *  the worker reads it with redirects only from a listed host (`blocked`: the deploy's hosts, for the final address),
 *  no cookies or referrer and a cap on each response (`maxBytes`: an .h5ad's whole
 *  download, at most H5AD_MAX_BYTES); a Zarr's `query` (a signature) is added to each request, never given to Python. */
export type DatasetSource =
  | { kind: 'url'; url: string; name?: string; s3?: S3Location; linked?: boolean; format?: 'zarr'; viewer?: { query?: string; maxBytes?: number; meta?: { format: 2 | 3; root: string } | null; blocked?: readonly string[] } }
  | { kind: 'file'; file: File; local?: LocalSourceRef }
  | { kind: 'dir'; name: string; files: { path: string; file: File }[]; local?: LocalSourceRef }
  | { kind: 'mtx'; name: string; where?: string; s3?: S3Location; files: MtxSourceFile[]; local?: LocalSourceRef }
  | ServerSource;

/** A dataset picked in a folder added on the Open page's This computer tab (storage/localFolders.ts): the folder's id
 *  and the plain names down to it (a 10x mtx set: its folder and its files by role), kept by the app as the entry's
 *  local reference (never synced, never exported; the backend ignores it). `where`: "<folder>/<path>/", its Source
 *  line (not kept). */
export interface LocalSourceRef {
  folder: string;
  path: string[];
  roles?: { matrix: string; features: string; barcodes: string };
  where: string;
}

/** A file or .zarr folder on the Jupyter server (Server files, kernel mode): its contents path, read in place by the
 *  kernel (`dataset.stage` copies nothing). `where`: "localhost:8888/data/" (the size check's Source line). */
export interface ServerSource {
  kind: 'server';
  path: string;
  name: string;
  where: string;
  /** bytes from the listing (null: a folder) */
  bytes: number | null;
}

/** Where a dataset moved between backends came from: what the generated code reads, the cap it was read with and
 *  `source_format` ('zarr': a Zarr store, whose name may lack .zarr; the generated code then reads it with
 *  `format="zarr"`). */
export interface DatasetOrigin {
  source: string | null;
  max_barcodes: number | null;
  source_format?: 'zarr' | null;
}

/** One file of a 10x mtx folder, under the standard name sclab reads (`matrix.mtx.gz`, `features.tsv.gz`, `genes.tsv`,
 *  ...), whatever it was called where it came from. The host puts the files into one folder (`dataset.stage`): a `file`
 *  is read from disk, a `url` is downloaded. `bytes` (when known) gives the download its total. `where` of the source:
 *  the size check's Source line ("s3.example.org/bucket/dir/"); none for a local folder. */
export interface MtxSourceFile {
  name: string;
  file?: File;
  url?: string;
  bytes?: number;
}

/** A file the backend holds in its file system, ready to inspect or open. `format: 'zarr'`: a Zarr store whatever its
 *  name (a URL read in place); passed on to dataset.inspect, dataset.open, dataset.view, dataset.start_over and
 *  merge.add_input, which read it with sclab's `format="zarr"`. */
export interface StagedFile {
  path: string;
  name: string;
  bytes: number;
  format?: 'zarr';
}

/** A table on a kernel (`table.server_file`, `table.adopt`): `path` is the absolute path the kernel opens (the step's
 *  `path`, recorded in the History's code), `rel` the same under the Jupyter root ("data/meta.csv"). */
export interface StagedTable extends StagedFile {
  rel: string;
}

/** A lineage record as sclab keeps it (`uns["sclab"]["lineage"]`, schema "sclab.lineage/1"): src/lib/lineage.ts reads it. */
export type LineageWire = Record<string, unknown>;

/** table.columns: the column picker's view of a cell table. */
export interface TableColumns {
  name: string;
  on: string;
  n_rows: number;
  /** cells with a row in the table, of `total` */
  matched: number;
  total: number;
  columns: { name: string; type: 'category' | 'number' | 'text'; samples: string[]; in_dataset: boolean; differs: boolean }[];
}

/** A metadata table as Attach Metadata previews it (`table.preview`). */
export interface TablePreview {
  /** file name */
  name: string;
  columns: string[];
  n_rows: number;
  /** the key column: as asked, else the one matching the most cells (genes), else the first */
  on: string;
  noun: 'cells' | 'genes';
  /** cells (genes) in the dataset */
  total: number;
  /** of them with a row in the table; null with a `problem` */
  matched: number | null;
  /** why the table can't be matched on `on` (a key twice) */
  problem: string | null;
}

/** Cheap facts about a staged file, read from its headers without loading the matrix. */
export interface MatrixInfo {
  name: string;
  /** non-zeros (n_obs * n_vars for a dense matrix) */
  nnz: number;
  dtype: string;
  sparse: boolean;
}

export interface DatasetInfo {
  /** 'plugin': a file type a plugin's reader reads (sclab dev77 register_reader): read in full by sclab's read_adata */
  format: 'h5ad' | '10x-h5' | 'zarr' | 'mtx' | 'plugin' | 'other';
  /** e.g. "AnnData .h5ad, gzip" */
  format_label: string;
  bytes: number;
  /** cells (barcodes for a raw 10x .h5); null when unknown without loading */
  n_obs: number | null;
  n_vars: number | null;
  /** X, then layers */
  matrices: MatrixInfo[];
  obsm: string[];
  /** true when sclab's read_adata accepts max_barcodes for this file */
  can_cap_barcodes: boolean;
  /** zarr: what X and the layers would take loaded (`dataset.load`; the summary's `load_bytes`) */
  load_bytes?: number;
  /** zarr: a gene's values read without loading: the store has X/csc (sclab.io.write_web_zarr), or X is itself
   *  column-major (sclab dev101's x="csc" preview); false for an x="none" preview (no X) */
  gene_columns?: boolean;
  /** mtx folder: the file names it still lacks to be read ([] = readable; sclab.io.mtx_missing) */
  missing?: string[];
  /** mtx folder: why it can't be read as one dataset (several prefixes) */
  problem?: string;
  /** 10x .h5: the file's genomes in file order (sclab's peek_shape; absent when it names none); format_label lists them
   *  past one ("10x Genomics .h5 · 2 genomes · hg19, mm10") */
  genomes?: string[];
  /** .h5ad, local .zarr: what X and the layers hold, for the size check's Layer roles */
  expression?: ExpressionInfo;
}

/** The layer roles an open sends (`dataset.open`, `dataset.view` for its later load, `dataset.load`): omitted, the
 *  recorded ones, else none (no X: view only). `analyze` null: Decide later (view only). */
export interface ExpressionChoice {
  roles?: LayerRoles;
  analyze?: string | null;
}

export interface Methods {
  'env.info': { params: Record<string, never>; result: EnvInfo };
  /** Copy a source into the backend's file system (no Python). */
  'dataset.stage': { params: { source: DatasetSource }; result: StagedFile };
  'dataset.inspect': { params: { path: string; format?: 'zarr' }; result: DatasetInfo };
  /** Open a staged file, or stage + open a source in one call. */
  'dataset.open': {
    /** `workflow`: a built-in's key or TOML text: the one chosen in the app. The host always sends it, so a workflow stored
     *  in the file (sclab still writes uns["sclab"]["workflow"]) never wins; omitted: the file's own, else Standard */
    params: ({ staged: StagedFile } | { source: DatasetSource }) & {
      max_barcodes?: number | null;
      workflow?: string | null;
      origin?: DatasetOrigin | null;
      /** a Jupyter kernel: the read replaces the active dataset (a reopen: Restore, Reopen) instead of being added to
       *  the datasets in memory; ignored in the browser (one dataset at a time) */
      replace?: boolean;
      /** a Jupyter kernel: `false` adds the dataset to those in memory but keeps the active one active (Undo of a Remove
       *  restores a row in the background); the summary then is the new dataset's, with its `live_id` and `bytes` */
      activate?: boolean;
    } & ExpressionChoice;
    result: DatasetSummary;
  };
  /** Kernel only: the datasets in memory and the active one (the one every other method acts on). */
  'dataset.live': { params: Record<string, never>; result: { active: string | null; datasets: LiveDataset[] } };
  /** Kernel only: make live dataset `id` the active one, at once (the one left stays in memory as it is). `workflow`:
   *  the one chosen in the app, set if it differs. LookupError when it is no longer in memory. */
  'dataset.activate': { params: { id: string; workflow?: string | null }; result: DatasetSummary };
  /** Kernel only: free live datasets (unknown ids skipped; the active one: then none is active). `bytes`: freed. */
  'dataset.unload': { params: { ids: string[] }; result: { unloaded: string[]; bytes: number } };
  /** Kernel only (several datasets in memory): a deep copy of live dataset `id` (none: the active one) as a new live
   *  dataset named `name`, with the History it carries; the active one stays active. */
  'dataset.duplicate': { params: { name: string; id?: string | null; workflow?: string | null }; result: { id: string; name: string; bytes: number } };
  /** Settings › Memory: what holds memory (MemoryReport). Works without a dataset. */
  'memory.report': { params: Record<string, never>; result: MemoryReport };
  /** Drop the restore points but the newest (`keep_latest` false: all). `freed`: bytes. */
  'memory.drop_restore_points': { params: { keep_latest?: boolean }; result: { dropped: number; freed: number } };
  /** Free the caches of the open dataset (per-cell totals, a searched table's index, a parsed metadata table). */
  'memory.clear_caches': { params: Record<string, never>; result: { freed: number } };
  /** kernel only: the app exported the active dataset (its "Saved"); another tab's Running kernels reads it as saved */
  'dataset.mark_saved': { params: Record<string, never>; result: Record<string, never> };
  /** The open dataset's name, what the generated code reads (`source`; null for a merge) and its barcode cap: carried
   *  to the other backend when the dataset moves there (`dataset.open`'s `origin`). */
  'dataset.origin': { params: Record<string, never>; result: DatasetOrigin & { name: string } };
  /** Kernel only (backend switch): the open dataset as a temporary gzip .h5ad under the server root (a lazy Zarr is
   *  loaded first), for the browser to download (`dataset.read_file`). `path`: its contents path. */
  'dataset.save_temp': { params: Record<string, never>; result: DatasetOrigin & { path: string; bytes: number; name: string; seconds: number } };
  /** Kernel only (`dataset.stage` of a server source): a file or folder on the server as a staged file, nothing
   *  copied; FileNotFoundError when it isn't there. */
  'dataset.server_file': { params: { path: string }; result: StagedFile };
  /** Kernel only (`dataset.stage` of a URL): the kernel downloads it to a temp file (progress "Downloading" in bytes);
   *  a .zarr URL (or one sent with `format: 'zarr'`) is read in place. `trusted` (here, dataset.fetch_files and
   *  source.probe): the user typed or picked the URL in the app, so it may name a private address; without it only
   *  public addresses are read, redirects included. Never set it for a URL that came in a link. `browser` false: the
   *  page has no Python in this browser, so a refused .zarr link doesn't offer it. */
  'dataset.fetch_url': { params: { url: string; name?: string | null; key?: string | null; trusted?: boolean; format?: 'zarr'; browser?: false }; result: StagedFile };
  /** Kernel only (`dataset.stage` of a 10x mtx folder of URLs): each file downloaded into one temp folder under the name
   *  sclab reads (progress "Downloading" over all files). URLs (here and in dataset.fetch_url) may be presigned (S3 with
   *  credentials kept in this browser): an expired one fails with type 'LinkExpired' and keeps what was downloaded for
   *  the next call with the same `key` (a hex id chosen by the browser). 'Unreachable': no answer from the host. */
  'dataset.fetch_files': { params: { files: { name: string; url: string; bytes?: number }[]; name: string; key?: string | null; trusted?: boolean }; result: StagedFile };
  /** Kernel only (Save to S3): PUT the temp file `path` to a presigned URL, or parts of it to presigned UploadPart URLs
   *  of a multipart upload the browser started (part n = bytes (n-1)·part_size on). Progress 'Uploading' (`base` + sent,
   *  of `total`). A refused or failed PUT is not thrown: `failed` says why (kind 'expired': the link ran out, the browser
   *  signs again; 'network': no answer after retries; 'refused': status and S3 code), after the parts done. */
  's3.put_object': { params: { path: string; url: string; content_type?: string; base?: number; total?: number }; result: { etag?: string | null; failed?: KernelPutFailure } };
  's3.put_parts': {
    params: { path: string; part_size: number; parts: { n: number; url: string }[]; base?: number; total?: number };
    result: { parts: { n: number; etag: string | null }[]; failed: (KernelPutFailure & { n: number }) | null };
  };
  /** Kernel only: up to `length` bytes (at most 64 MB) of a file under the server root from `offset`, as the binary
   *  buffer `data` (absent when none are left): how the browser downloads a file from the server (the backend switch),
   *  through the comm rather than Jupyter's files/ (which a cross-origin page could only reach with the token in its
   *  URL). `size`: the file's size. */
  'dataset.read_file': { params: { path: string; offset: number; length: number }; result: { size: number; offset: number; n: number; data?: Uint8Array } };
  /** Kernel only: delete a temp file (a contents path in the temp folder) once the other side has it. */
  'dataset.drop_temp': { params: { path: string }; result: { deleted: boolean } };
  /** Kernel only (Export · Server files): write the open dataset to `path`, a contents path under the server root ending
   *  in `.h5ad` (gzip) or `.zarr` (a web .zarr folder, as Save to S3); the folder is made if needed. The write takes the
   *  name only when complete (a failed or canceled one leaves the old file). FileExistsError when the name is taken and
   *  `replace` is false; ValueError outside the root; PermissionError for a read-only folder; DiskFull. */
  'dataset.save_server': { params: { path: string; fmt: 'h5ad' | 'zarr'; replace?: boolean }; result: { path: string; bytes: number; seconds: number } };
  /** Kernel only (result.xlsx with a kernel): the result as .xlsx in a temp file for the browser to download. */
  'result.xlsx_temp': { params: { key: string }; result: { path: string; bytes: number; filename: string } };
  /** Kernel only: can the kernel read this URL (HEAD, else a ranged GET; at most `timeout` s)? Never throws for a
   *  network error. */
  'source.probe': { params: { url: string; timeout?: number; trusted?: boolean }; result: { ok: boolean; status: number | null; bytes: number | null; reason: string } };
  /** The stored cell masks (`selection.store`) as positions: a replay in the other backend stores them again. */
  'selection.masks': { params: Record<string, never>; result: { masks: Record<string, number[]> } };
  'dataset.summary':{ params: Record<string, never>; result: DatasetSummary };
  /** Open a .zarr lazily (a staged folder, or a URL read in place; sclab's lazy Session): view only, summary `lazy:
   *  true`. Plots, obs/var tables, colors by obs column or gene and dot plots (from the store's gene-major copies of X
   *  and the layers that have one), views and results read; sclab refuses the steps that read X ("Load the data into
   *  memory first", panel_state `needs_load`) until `dataset.load`. `workflow`: as dataset.open. */
  'dataset.view': { params: ({ staged: StagedFile } | { source: DatasetSource }) & { workflow?: string | null; replace?: boolean; activate?: boolean; /** the viewer: a gene is also read from a dense matrix, by column */ dense_genes?: boolean } & ExpressionChoice; result: DatasetSummary };
  /** Load X and the layers of the lazily opened dataset in place: progress events "Loading dataset" (done/total bytes,
   *  total = `load_bytes`). Cancel leaves it view only, as it was. Views pinned meanwhile are kept. Then a compute
   *  session (`lazy: false`). */
  'dataset.load': { params: { workflow?: string | null } & ExpressionChoice; result: DatasetSummary };
  /** Steps in the active workflow's order (its slots' steps first); a step it names that isn't installed is a
   *  placeholder with `available: false`, `unavailable: "Not installed"`. */
  'steps.list': { params: Record<string, never>; result: StepSchema[] };
  /** Built-in workflows, the custom ones the app sent this Python session, the active one (null with no dataset open:
   *  the list works without one, so the app knows which workflows a backend has before it sends one). `missing`: the
   *  key the app sent for the open dataset that names no workflow here (a plugin's, not installed), the active one
   *  (Standard) standing in for it; null or absent otherwise. */
  'workflow.list': { params: Record<string, never>; result: { active: WorkflowInfo | null; builtin: WorkflowInfo[]; custom: WorkflowInfo[]; missing?: string | null } };
  /** Switch workflow: a built-in by `key`, or a workflow file's `toml` text (import). Values the user changed stay,
   *  untouched ones take the new defaults. ValueError (nothing changes) for a file that isn't a valid workflow. */
  'workflow.set': { params: { key?: string | null; toml?: string; keep?: boolean }; result: { workflow: WorkflowInfo | null; steps: StepSchema[]; warnings: string[] } };
  /** Save as workflow: the active workflow named `name`, with `values` ({slot id: {param: value}}, the values the user
   *  changed) as defaults; params whose options come from the data are left out. ValueError if it doesn't validate. */
  'workflow.export': { params: { name: string; values: Record<string, Record<string, unknown>> }; result: { toml: string } };
  /** Workflows page: a built-in (`key`) or a file's text (`toml`) as an editor draft. ValueError for text that is not a
   *  workflow. */
  'workflow.draft': { params: { key?: string; toml?: string }; result: CheckedDraft };
  /** Workflows page: apply edits to a draft with sclab's Workflow API (in order); the new draft, issues and TOML. */
  'workflow.edit': { params: { draft: WorkflowDraft; ops?: DraftOp[] }; result: CheckedDraft };
  /** Workflows page: the steps it offers that `steps.list` leaves out (Keep / Drop outside a workflow with such a slot).
   *  `all` (no dataset open in the app; Python with none does the same): every installed step, from sclab's registry,
   *  so the page has step labels and parameters before any data. */
  'workflow.extra': { params: { all?: boolean }; result: StepSchema[] };
  /** Workflows page: what the defaults form needs beyond the step's schema (read only). */
  'workflow.form': { params: { step: string }; result: { params: FormParam[] } };
  /** Remember a custom workflow for this Python session (`old_name`: renamed from); not made active. */
  'workflow.keep': { params: { toml: string; old_name?: string | null }; result: WorkflowInfo };
  /** Forget a custom workflow (deleted in the editor). */
  'workflow.forget': { params: { name: string }; result: { name: string } };
  /** `unset`: values the app dropped (sclab dev32 said they are no longer offered): sclab forgets them, so they follow
   *  their defaults again (a headless Session keeps every value it was sent). */
  /** Params may hold staged gene sets (`{"$staged": key}`, `gene_sets.stage`) in a list value (Enrichment's
   *  `collections`): sclab gets the staged items, the answer's values show the stubs as sent. */
  'step.panel_state': { params: { step: string; params?: Record<string, unknown>; slot?: string; unset?: string[] }; result: PanelState };
  /** Raises ValueError (input check) or RuntimeError (unavailable). The Columns panel's basic steps (scLab Dev, agreed
   *  2026-12-07; all on axis "obs" | "var", each one History entry): `drop_columns {axis, columns}`; `add_column {axis,
   *  column, dtype: ColDtype, value?, categories?, ordered?}` (categories and ordered for "category" only; value null:
   *  all missing; categories default to [value]); `set_categories {axis, column, categories, ordered, rename?}` (rename
   *  old → new first, then `categories` is the final order: new names added, names left out removed, their cells
   *  missing; rename applies all at once: a swap {a: b, b: a} is fine, a merge is not). A refusal is a ValueError raised
   *  before anything changes: nothing is recorded, no failed History entry (sclab 0.5.0.dev57; as filter_rows).
   *  `to_categorical {axis, column}` (sclab 0.5.0.dev86): a number column (int, float, nullable Int) becomes an unordered
   *  categorical of its values as text in numeric order, missing stays missing; ValueError for bool, categorical, text. */
  /** `qc_filters` (QC only, docs/contracts/enrichment.md): obs column → the largest value kept; after QC the run keeps
   *  the cells at or below each (filter_rows {filters: {column: {le: v}}}, its own History entry) and answers `done`
   *  "QC · N cells removed" (the cells the whole run removed). Staged gene sets as in step.panel_state. `done`: Gene
   *  Set Scores "Gene sets · 5 columns added · 2 replaced", Enrichment "Enrichment · 42 significant terms". */
  'step.run': { params: { step: string; params: Record<string, unknown>; slot?: string; qc_filters?: Record<string, number> }; result: StepResult };
  /** The Datasets page's Info editor (docs/contracts/dataset-info.md): sclab's Session.dataset_info() plus the Samples rows
   *  of `by` (else sample_id, then batch) with `columns`' values. Edits: step.run of `dataset_info` ({info}). */
  'dataset_info.get': { params: { by?: string | null; columns?: string[]; registry?: GenomesFileWire | null }; result: DatasetInfoData };
  /** The Samples tab's rows of row column `by`, `columns`' value per row ("mixed": not one value). ValueError: no such
   *  row column. */
  'dataset_info.samples': { params: { by: string; columns?: string[] }; result: InfoSamples };
  /** The open dataset's lineage record (sclab.lineage, docs/contracts/datasets-page.md; read_adata made it for a raw
   *  file: its sha256 and name): null when it has none. `refresh`: signed again first (sclab's refresh: a change of
   *  content appends to content_history; not in view only). */
  'lineage.read': { params: { refresh?: boolean }; result: { record: LineageWire | null } };
  /** An entry's record made the open dataset's (the data linked to another entry: a recognized file, a duplicate, a
   *  copy of an older app): validated by sclab (ValueError), stored, signed again unless view only. */
  'lineage.write': { params: { record: LineageWire }; result: { record: LineageWire } };
  /** Save under a new name: sclab's save_as (a new id, derived "processed" from the old one, `name` recorded). */
  'lineage.save_as': { params: { name?: string | null }; result: { record: LineageWire } };
  /** The Datasets page's column picker: library table `path` matched to the open dataset's cells on `on` (null: the
   *  column holding the most cell names); its other columns with a type tag, 2-3 sample values, `in_dataset` and
   *  `differs` (a cell column of that name with other values). ValueError with the reason when unreadable. */
  'table.columns': { params: { path: string; on?: string | null }; result: TableColumns };
  /** sclab dev50 Session.store_selection: an arbitrary selection ("as mask", positions in obs order) → its id for filter_rows / apply_label params.mask */
  'selection.store': { params: { indices: number[] }; result: { id: string } };
  /** sclab dev50 Session.selection_count: dry run of filter_rows (reason: "No cells left", "Load the data into memory first", a missing column) */
  'selection.count': {
    params: { filters?: Record<string, Record<string, unknown>> | null; shape?: Record<string, unknown> | null; mask?: string | null; not?: Record<string, unknown> | null; drop?: boolean };
    result: { selected: number; kept: number; reason: string | null };
  };
  'step.action': { params: { step: string; action: string; params?: Record<string, unknown> }; result: StepResult };
  /** Restore without a restore point: after reopening the source, replay these history
   *  entries (e.g. the summary's history up to the stopped step). */
  'session.replay': { params: { entries: HistoryEntry[] }; result: DatasetSummary };
  /** Start over's Cell columns (docs/contracts/start-over.md): the obs columns added or changed since History entry
   *  `since` (the History the file carried at open), each the user's ("yours") or a step's; `open_obs`: the obs columns
   *  at open, when known. */
  'start_over.columns': { params: { since: number; open_obs?: string[] | null }; result: { columns: StartOverColumn[] } };
  /** Start over: the source staged again (`path`) read beside the open dataset with the same barcode cap and layer roles,
   *  `keep`'s obs columns joined on by barcode, the History entry "Started over"; then it takes the open dataset's place
   *  (a kernel: the same id). A failure leaves the open dataset as it was. */
  'dataset.start_over': { params: { path: string; keep: string[]; max_barcodes?: number | null; workflow?: string | null; format?: 'zarr' } & ExpressionChoice; result: DatasetSummary };
  /** The open dataset's references for the Citations tab (sclab_web.citations). `hosted`: the Files library's hosted gene
   *  tables by file fingerprint (sha256), whose citation Data lists when Attach gene info read the file. */
  'citations.list': { params: { hosted?: Record<string, Record<string, string>> }; result: CitationList };
  /** Mark the open dataset as the deploy's example (kept in its uns: the summary's `example`, the Citations tab's Data
   *  reference); again replaces the mark. */
  'dataset.example': { params: ExampleMark; result: { example: ExampleMark } };
  /** sclab dev76 R methods (`sclab.settings.use_r`): get, or set with `use_r` (every open dataset's steps re-read it);
   *  `available`: this Python can have R (a kernel whose machine has R; never the browser). Turning it on where it isn't
   *  available fails (ValueError "Uses R · needs a Jupyter kernel with R"). A replay of an entry recorded with an R
   *  backend while R is off fails with type 'UsesR'. */
  'settings.r': { params: { use_r?: boolean }; result: { use_r: boolean; available: boolean } };
  /** sclab dev76 results viewers: every result's views in History order (`step`: only that step's; `max_rows`: rows per
   *  table, default 1000, null: all) */
  'results.views': { params: { step?: string | null; max_rows?: number | null }; result: ResultViewEntry[] };
  /** a table view in full ("Download all"): `path` its indexes into groups; csv (default): the text and the file name
   *  (the view's download name, with .csv); json: the table view with every row */
  'results.table': {
    params: { result: string; viewer: string; path?: number[]; format?: 'csv' | 'json' };
    result: { text: string; rows: number; filename: string } | Extract<ResultView, { type: 'table' }>;
  };
  /** sclab dev76 resources: the registered ones (of a File param's `kind`), each with `cached` */
  'resources.list': { params: { kind?: string | null }; result: ResourceInfo[] };
  /** one resource and where its file goes in sclab's cache (the Pyodide worker's own download) */
  'resources.info': { params: { name: string }; result: ResourceInfo & { path: string } };
  /** a resource's local file, downloaded into sclab's cache on first use (progress events "Downloading <name>", bytes):
   *  `path` the File param's value; `downloaded` false when it was cached. ValueError when its sha256 differs. In the
   *  browser the worker downloads it (fetch, every browser) and hands it over as `staged`. */
  'resources.get': { params: { name: string; staged?: string }; result: { name: string; path: string; bytes: number; downloaded: boolean } };
  /** sclab dev76 plot presets that apply to the open dataset now */
  'plot.presets': { params: Record<string, never>; result: PlotPreset[] };
  /** All of them as one string, in the tab's order, entries separated by a blank line. */
  'citations.export': { params: { format: 'bibtex' | 'ris' | 'text'; hosted?: Record<string, Record<string, string>> }; result: string };
  /** Download and load a feature's packages (progress events "Installing <feature>"), then
   *  rebuild the session so its steps become available: call steps.list again. Fails with
   *  type "InstallFailed" (offline, or the packages don't import). Stays installed until Stop. */
  'packages.install': { params: InstallParams; result: InstallResult };
  /** Kernel only: what packages.install with the same params would run in the kernel's environment, or why it can't
   *  (nothing runs). Fails with BadRequirement for a feature the app doesn't install. */
  'packages.plan': { params: InstallParams; result: InstallPlan };
  /** Kernel only: load the plugins again without restarting the kernel (docs/contracts/plugins.md). Fails with type
   *  'Busy' while a step or an install runs; in the browser 'KernelOnly'. Call steps.list again. */
  'plugins.reload': { params: Record<string, never>; result: PluginReload };
  /** The bundle for Settings: versions, the core packages and every on-demand feature with its install state. Works
   *  without a dataset (`used_by` is then sclab's per-feature step list or a fallback). */
  'packages.list': { params: Record<string, never>; result: PackageList };
  /** Results in the open dataset. */
  'results.list': { params: Record<string, never>; result: ResultInfo[] };
  /** The viewer tier's Layers (src/py/sclab_web/viewer_temp.py): what X, each layer and adata.raw hold, and the roles. */
  'viewer.layers': { params: Record<string, never>; result: ViewerLayerFacts };
  /** The viewer tier: load a pseudobulk method's packages from the bundle (the worker; the browser only). */
  'viewer.load_method': { params: { method: 'limma' | 'edger' | 'deseq2' }; result: Record<string, unknown> };
  /** The viewer tier's temporary DE (SPEC §3.3; src/py/sclab_web/viewer_temp.py): the selected cells (`indices`) vs the
   *  rest, or a group of `group_key` (`condition_group`: a group, several, or null for every group) vs `reference_group`
   *  ("rest" or a group). `method`: wilcoxon, t-test, or limma / edger / deseq2 (pseudobulk: raw counts `layer`,
   *  `sample_key`, and the contrasts the page left out in `not_tested`). A lazily opened store is loaded first. Kept in
   *  this page only; listed first by results.list (`temporary`). */
  'viewer.temp_de': {
    params: { name: string; method?: string; layer?: string | null; indices?: number[]; group_key?: string; condition_group?: string | string[] | null; reference_group?: string; sample_key?: string; not_tested?: { group: string; reason: string }[] };
    result: { key: string; name: string; n_cells: number; samples: Record<string, [number, number]>; not_tested: { group: string; reason: string | null }[] };
  };
  /** A temporary gene list score: buffer `values` (float32, one per cell), never added to the dataset. */
  'viewer.temp_score': { params: { genes: string[]; name: string; layer?: string | null }; result: { name: string; found: string[]; missing: string[]; n: number; values: Float32Array } };
  'viewer.temp_discard': { params: { key: string }; result: Record<string, never> };
  /** An Enrichment result's page (docs/contracts/enrichment.md): rows of `list` (EnrichmentInfo.lists id; null all) and
   *  `collection` (null all), `significant_only`, `leaf_only` (leaf true), `query` (set name or id, case-insensitive);
   *  sorted by `sort` ("term" set_name, "list", "genes" k or leading edge length, "effect" odds_ratio or NES, "q",
   *  "q_global"), ties by q, NA last; `offset`, `limit`. */
  'enrichment.view': {
    params: { key: string; significant_only?: boolean; leaf_only?: boolean; list?: string | null; collection?: string | null; query?: string; sort?: string; desc?: boolean; offset?: number; limit?: number };
    result: EnrichmentView;
  };
  /** The `n` significant rows with the lowest q per list (the inspector's Results tab), lists in EnrichmentInfo order. */
  'enrichment.top': { params: { key: string; n?: number }; result: { lists: { id: string; rows: { collection: string; set_id: string; set_name: string; q: number }[] }[] } };
  /** The table as stored (sclab's columns in order, genes and leading_edge ";"-joined, NA null), paged: Export TSV. */
  'enrichment.table': { params: { key: string; offset?: number; limit?: number }; result: { columns: string[]; rows: (string | number | boolean | null)[][]; total: number } };
  /** QC's gene set filter cards: per column its violin's bins and the cells above `max[column]`. */
  'qc.filter_stats': { params: { columns: string[]; max?: Record<string, number | null> }; result: { columns: QcFilterStat[] } };
  /** One group of a result, searched (gene substring, or the substring of its value in the var columns `label_cols`:
   *  symbols, descriptions), sorted and paged. */
  'result.table': {
    params: { key: string; group: string; identity?: string | null; offset?: number; limit?: number; sort?: string | null; desc?: boolean; query?: string | null; max_padj?: number | null; label_cols?: string[] | null; peak?: [number, number] | null };
    result: ResultTable;
  };
  /** Periodic genes: one gene's binned values and fit. */
  'periodic.profile': { params: { gene: string }; result: PeriodicProfile };
  /** Periodic genes: the shown genes' peak times. */
  'periodic.peaks': { params: { group: string; query?: string | null; label_cols?: string[] | null }; result: PeriodicPeaks };
  /** The genes a true/false var column tags. */
  'genes.tagged': { params: { column: string; key?: string | null }; result: { genes: string[] } };
  /** Volcano points for one group: logFC x -log10(adj. p); genes without either are left out. */
  'result.volcano': { params: { key: string; group: string; identity?: string | null; max_padj?: number | null }; result: { genes: string[]; logfc: number[]; neglog10_padj: number[]; y_kind: 'padj' | 'score'; off?: number[] } };
  /** Dot plot numbers: `genes` (custom), else the top `top` per contrast (logFC > 0, the method's order, only genes
   *  that pass `max_padj` when given: the result table's cut-off); groups of
   *  `groupby` (null: the result's group column); only the cells of `identity` when per identity. Typed arrays,
   *  transferred. LookupError "column 'x' missing". In view only from the store's gene-major copies; a pseudobulk
   *  result (log2-CPM) or a layer without a copy: RuntimeError "Load the data into memory first · ...". */
  'result.dotplot': {
    params: { key: string; identity?: string | null; groupby?: string | null; top?: number; genes?: string[] | null; max_padj?: number | null; layer?: string };
    result: DotPlotData;
  };
  /** Keep a DE result's dot plot Rows choice in the dataset (uns["sclab"]["dot_rows"]; no History entry); {}: all
   *  groups. `saved` false: no such DE result. */
  'result.dot_rows': { params: { key: string; rows: Record<string, DotRows> }; result: { saved: boolean } };
  'result.delete': { params: { key: string }; result: { deleted: string } };
  /** A page of adata.obs: the cell barcode ("cell"), then the columns. */
  'obs.table': { params: FrameQuery; result: FrameTable };
  /** Cells per value of an obs column, values as text (missing left out); Guided Pseudotime's Cells. LookupError
   *  "column 'x' missing". */
  'obs.value_counts': { params: { column: string }; result: { values: string[]; counts: number[] } };
  /** The Select tab's Add filter list: per obs column (obs order) its kind and distinct values (categorical, bool,
   *  text; missing left out) or finite range (numeric; null when none). */
  'obs.describe': { params: Record<string, never>; result: { columns: ObsDescribed[] } };
  /** The Columns panel of Cells and Genes (`axis` "obs" | "var"): per column its dtype (add_column's names), whether it is
   *  an ordered categorical and, for categoricals, the number of categories; `batch_key`: sclab's current obs batch key
   *  (blocked for drop_columns and set_categories); `support`: which of sclab's column steps this sclab has (drop_columns,
   *  add_column, set_categories, to_categorical: the app shows a missing one as unavailable); number columns carry `n_distinct`
   *  and `looks_categorical`. The index is not a column. */
  'columns.list': { params: { axis: 'obs' | 'var' }; result: ColumnList };
  /** The categories of one categorical column in order, each with its cells (genes) and the cells without one. KeyError
   *  for a missing column, ValueError for a column that is not categorical. */
  'columns.categories': { params: { axis: 'obs' | 'var'; column: string }; result: ColumnCategories };
  /** Per obsm key, the titles of the steps built on it (sclab dev123 `embedding_dependants`; the Drop embeddings dialog's
   *  warning). The drop itself is step.run `drop_embeddings {keys}`: recorded in History, ValueError before anything
   *  changes for an unknown key. */
  'embeddings.dependants': { params: { keys: string[] }; result: Record<string, string[]> };
  /** A page of adata.var: the gene name ("gene", kind "gene"), then the columns. */
  'var.table': { params: FrameQuery; result: FrameTable };
  /** Gene labels (docs/contracts/gene-names.md): a sample of var_names (at most 500, evenly spaced), each text var
   *  column's filled / differs shares, the saved "Names from" / "Descriptions from" choice (null: none saved). */
  'var.label_info': { params: Record<string, never>; result: VarLabelInfo };
  /** The label columns' values for every gene, in var order (descriptions factorized; null: not asked or missing). */
  'var.labels': { params: { names: string | null; descs: string | null; alt: string | null }; result: VarLabels };
  /** Keep the choice in the dataset's uns (`auto`: forget it). Display only: no History entry. */
  'var.label_save': { params: { names?: string | null; descs?: string | null; auto?: boolean }; result: { ok: true } };
  /** Export table (Cells or Genes; sclab_web.cells_export): what its dialog shows. `query` and `scope` (the table's visible
   *  columns, null: all) are the table's search, counted in `shown` (and per sample). */
  'table.export_info': { params: { table: 'obs' | 'var'; query: string | null; scope: string[] | null; tag?: string | null; status?: string | null }; result: TableExportInfo };
  /** Export table as CSV text: the index first (cells: "barcode", merged names, or `original`: each sample's own; ValueError
   *  when they weren't kept; genes: "gene"), then `columns`. `rows` "shown": the table's search (`query` looked up in
   *  `scope`), "all": every row; both in the table's sort. Cells of a merged dataset: only those of `samples` (null:
   *  all); with original barcodes and more than one sample the label column is added first if missing. */
  'table.export_csv': {
    params: {
      table: 'obs' | 'var';
      rows: 'shown' | 'all';
      query: string | null;
      sort: string | null;
      desc: boolean;
      scope: string[] | null;
      samples: string[] | null;
      columns: string[];
      barcodes: 'original' | 'merged';
      /** genes: the Genes table's gene tag filter (`rows` "shown") */
      tag?: string | null;
      /** genes: the Genes table's gene ID status filter (`rows` "shown") */
      status?: string | null;
    };
    result: { text: string; rows: number };
  };
  /** The whole result as an .xlsx workbook (sclab's excel_bytes: a sheet per contrast, then params). */
  'result.xlsx': { params: { key: string }; result: { filename: string; bytes: Uint8Array } };
  /** The open dataset with every result as .h5ad bytes (anndata write_h5ad, gzip); not for a Zarr in view only. A kernel
   *  answers a Blob instead (the file downloaded from the kernel in pieces: progress 'Writing', then 'Downloading'). */
  'dataset.export_h5ad': { params: Record<string, never>; result: { bytes: Uint8Array; blob?: undefined } | { blob: Blob; bytes?: undefined } };
  /** The script that reproduces the analysis (same as the notebook dashboard's). `names`: the library's current file names by sha256 (the worker sends them: library paths in the code become
   *  these plain names, src/lib/files.ts); a kernel uses its own library's. */
  'session.code': { params: { names?: Record<string, string> }; result: { code: string } };
  /** Kernel only (sclab_web.live): changes made outside the app not reported yet (History rows added). */
  'live.check': { params: Record<string, never>; result: { found: { id: string; name: string | null; changes: string }[] } };
  /** Kernel only: the notebook the app opened on this kernel (its file name, named in those History rows). */
  'live.notebook': { params: { name: string | null }; result: Record<string, never> };
  /** Size check after QC: sclab's estimate of each slot still to run after `after` (default "qc"), without running
   *  them; `heap_bytes`: memory in use now (the worker's allocated heap), so the peak = heap + the largest extra. */
  'estimate.pipeline': { params: { after?: string; heap_bytes?: number | null }; result: PipelineEstimate };
  /** Size check before opening: Preprocess's estimate on a shape (cells, genes, stored values of X; nothing is read),
   *  without and with "Keep only HVGs". sclab's own estimate on a shape-only AnnData. */
  'estimate.shape': { params: { n_obs: number; n_vars: number; nnz: number }; result: ShapeEstimate };
  /** Point positions: two columns of obsm[data_key] (x, y: 0-based positions), or two numeric obs columns (data_key
   *  "metadata", x, y: names); `z`: a third column of obsm[data_key] (3D). Typed arrays, transferred. LookupError
   *  "data 'X_umap' missing". */
  'plot.coords': { params: { data_key: string; x: number | string; y: number | string; z?: number | null; gene_y?: boolean; layer?: string | null }; result: PlotCoords };
  /** Colors: an obs column, or a gene in a layer (null: the log-normalized unscaled data, else X). LookupError
   *  "gene 'XIST' missing", "column 'x' missing", "layer 'x' missing"; in view only, a layer without a gene-major copy
   *  in the store: "Load the data into memory first · ...". */
  'plot.color': { params: { column?: string | null; gene?: string | null; layer?: string | null }; result: PlotColor };
  /** A Keep / Drop slot's preview (Show on plot): the cells its run would leave, 1 per cell in obs order (uint8,
   *  transferred), with their count; `slot` its id (none: the first). A column not there yet: sclab's KeyError. */
  'plot.keep_mask': { params: { slot?: string | null }; result: { mask: Uint8Array; kept: number; n_obs: number; id: string } };
  /** One gene by a categorical obs column, the numbers of the Genes tab's violins (sclab expression_by_group; whiskers both
   *  Tukey's and 5-95%). `layer` null: the log-normalized unscaled data (as plot.color), "X": X. `n_points` > 0: that many
   *  sampled cells in all, shared by the groups. A gene, layer or column that is not there is a `state: 'miss'` result,
   *  not an error; a stale selection (missing column or mask) raises. Typed arrays, transferred. */
  'genes.by_group': {
    params: {
      gene: string;
      groupby: string;
      layer?: string | null;
      n_points?: number;
      expr_threshold?: number;
      n_grid?: number;
      seed?: number;
      /** a second categorical column (sclab 0.5.0.dev62, env.info genes_split): dodged sub-groups */
      split_by?: string | null;
    } & GenesCells;
    result: GenesByGroup | GenesMiss;
  };
  /** One gene along a numeric obs column: bins, a LOESS or spline fit with its band, a sample of the cells and a 2D
   *  histogram (sclab expression_trend). `hist` [nx, ny] (null: none), `x_log`: log-spaced x bins of the histogram (count
   *  columns). Spline (sclab 0.5.0.dev61): `roughness` (default 1; higher, rougher), `seed` (its band's bootstrap and the
   *  sample); `period`: x cyclic (spline only). Suggested: spline + period for a cyclic pseudotime, spline for an open one,
   *  LOESS for raw skewed columns such as total_counts. Misses and errors as genes.by_group, plus reason `fit` when sclab
   *  refuses the fit; under 50 cells `fit` is null with a `fit_note`. Typed arrays, transferred. */
  'genes.trend': {
    params: {
      gene: string;
      x_key: string;
      layer?: string | null;
      bins?: number;
      binning?: 'quantile' | 'width';
      fit?: 'loess' | 'spline' | null;
      frac?: number;
      roughness?: number;
      period?: number | null;
      ci?: number;
      n_points?: number;
      hist?: [number, number] | null;
      x_log?: boolean;
      expr_threshold?: number;
      n_grid?: number;
      seed?: number;
    } & GenesCells;
    result: GenesTrend | GenesMiss;
  };
  /** The Python of a pinned Genes view (its Code): the call genes.by_group / genes.trend write for these params, all
   *  cells; nothing is computed. by_group: gene, groupby, layer, split_by, n_points (a strip); trend: gene, x_key,
   *  layer, bins, binning, fit, frac, roughness, seed, period. */
  'genes.code': { params: { kind: 'by_group' | 'trend'; params: Record<string, unknown> }; result: { code: string } };
  /** Pinned views stored in the dataset; a notebook view gets `web.history_success` from its history_hash. */
  'views.load': { params: Record<string, never>; result: { views: ViewSpec[] } };
  /** Store the pinned views in the dataset (uns["sclab"]["views"]); fills each view's history_hash. */
  'views.save': { params: { views: ViewSpec[] }; result: { saved: number } };
  /** Test hook: sleeps in Python (in short slices) so Cancel can be exercised. */
  'debug.sleep': { params: { seconds: number }; result: { slept: number } };
  /** The debug UMAP explorer (?debug=umap): a UMAP per (n_neighbors, min_dist, spread), in that nesting order, on copies
   *  (nothing written to the dataset). Graphs with sclab's Neighbors function and the Neighbors panel's dims, metric and
   *  batch grouping; layouts with sclab's UMAP port. Progress "UMAP grid" i of n; Cancel leaves nothing. Typed arrays. */
  'debug.umap_grid': { params: UmapGridParams; result: UmapGrid };
  /** Guided Pseudotime's Plot signal for the panel's values (nothing changes in the data). ValueError for a path sclab
   *  can't use. */
  'pseudotime.signal': {
    params: { use_rep: string; guide: PseudotimeGuide; residue_threshold?: number; roughness?: number; min_snr?: number; cells_key?: string | null; cells_values?: unknown[] | null; cells_selection?: Record<string, unknown> | null };
    result: PseudotimeSignal;
  };
  /** The fitted curve of the pseudotime in obs[`key`] (Plot fitted curve). LookupError when there is none. */
  'pseudotime.curve': { params: { key: string }; result: PseudotimeCurve };
  /** PCA's "Plot variance ratio": the explained variance ratio per component and its running total (adata.uns.pca).
   *  LookupError "Run PCA first" without it. */
  'pca.variance': { params: Record<string, never>; result: { ratio: number[]; cumulative: number[] } };
  /** The PCA view (docs/contracts/pca-tools.md): computed on demand, nothing written. LookupError "Run PCA first". */
  'pca.summary': { params: Record<string, never>; result: PcaSummary };
  'pca.loadings': { params: { pc: number; n?: number }; result: PcaLoadings };
  'pca.enrichment': { params: { pc: number }; result: PcaEnrichment | null };
  /** Guided Pseudotime's Start plot for the pseudotime in obs[`key`] and the panel's Smoothing (sclab's
   *  estimate_start; nothing changes in the data). null for an open path's pseudotime; LookupError when there is none;
   *  "Load the data into memory first" for a Zarr in view only without total_counts. */
  /** Preview fits' dots for the Cells selection (`cells_values` null: every category). LookupError "Preview the order
   *  first" without obs["drawn_path"]. */
  'pseudotime.fit_dots': { params: { use_rep: string; cells_key?: string | null; cells_values?: unknown[] | null; cells_selection?: Record<string, unknown> | null; max_dims?: number }; result: FitDots };
  /** sclab's closed check of a drawn path (ends within 5% of its length); "auto" is closed */
  'pseudotime.path_closed': { params: { path: string }; result: boolean };
  'pseudotime.estimate_start': { params: { key: string; smoothing?: number }; result: PseudotimeStart | null };
  /** Restore points (OPFS). status: is it usable here, and how much room is left. */
  'snapshot.status': { params: Record<string, never>; result: SnapshotStatus };
  /** Write the open dataset to OPFS as restore point `id` (e.g. "before-3-PCA"). Only the latest
   *  is kept: older restore points are deleted once this one is saved. */
  /** `meta` (dir "datasets"): what the copy's record says (storage/copies.ts; docs/contracts/browser-storage.md). */
  'snapshot.save': { params: { id: string; dir?: SnapshotDir; meta?: CopyMeta; place?: CopyPlace }; result: SnapshotInfo };
  /** Replace the open dataset with restore point `id`, with `workflow` (the one chosen in the app; see dataset.open). */
  /** A dataset's browser copy (dir "datasets") gives its own `name`, `source` (what the generated code reads; null for a
   *  merge), `source_format` ('zarr' for a Zarr store; a `source` without it: none) and `max_barcodes`; a restore point
   *  keeps the open dataset's. */
  'snapshot.restore': {
    params: { id: string; workflow?: string | null; dir?: SnapshotDir; place?: CopyPlace; name?: string; source?: string | null; source_format?: 'zarr' | null; max_barcodes?: number | null };
    result: DatasetSummary;
  };
  /** The open dataset's name (summaries, the export file name). */
  'dataset.close': { params: Record<string, never>; result: Record<string, never> };
  'dataset.rename': { params: { name: string }; result: DatasetSummary };
  'snapshot.list': { params: { dir?: SnapshotDir }; result: SnapshotInfo[] };
  /** Copy snapshot `from` (a dataset's browser copy) to `to` in the same folder (Duplicate of a dataset that isn't the
   *  open one). Browser only. */
  'snapshot.copy': { params: { from: string; to: string; dir?: SnapshotDir; meta?: CopyMeta; from_place?: CopyPlace; place?: CopyPlace }; result: SnapshotInfo };
  /** A dataset copy's record changed without its data: a rename, a new source; `meta` writes the record of a copy that has
   *  none (opened from storage). Browser only. */
  'snapshot.annotate': { params: { id: string; name?: string; source?: CopySource | null; meta?: CopyMeta; place?: CopyPlace }; result: Record<string, never> };
  /** Delete one restore point, or all with no id. A dataset copy: in `place` only; `record_only` (Remove from list): a
   *  file dropped in the folder by hand keeps its file (its record goes). */
  'snapshot.delete': { params: { id?: string; dir?: SnapshotDir; place?: CopyPlace; record_only?: boolean }; result: { deleted: number } };
  /** A snapshot (a dataset's browser copy) as a gzip-compressed .h5ad, like dataset.export_h5ad: Export… of a dataset
   *  kept in browser storage. Python recompresses the copy array by array (rpc snapshot.compress); interruptible. */
  'snapshot.export': { params: { id: string; dir?: SnapshotDir; place?: CopyPlace }; result: { bytes: Uint8Array } };
  /** Save to S3 (JS + Python): the open dataset (or a dataset's browser copy, `copy`; .h5ad only) written by Python into
   *  MEMFS as gzip .h5ad (dataset.export_h5ad) or a web .zarr folder (dataset.export_zarr), then uploaded by the worker
   *  from MEMFS in parts to `url`, a plain object URL (the worker's fetch signs it; no credential in the params). Progress:
   *  'Writing', then 'Uploading' with done / total bytes. A failure is a BackendError of type 'S3Upload' with `upload`;
   *  a resumable one keeps the file and the upload under `job` for s3.resume, until s3.discard. `replace`: an existing
   *  .zarr there is replaced (its old chunks are deleted after the upload). */
  's3.save': {
    params: { job: string; target: S3Target; fmt: 'h5ad' | 'zarr'; copy?: { id: string; dir?: SnapshotDir; place?: CopyPlace }; replace?: boolean; partSize?: number };
    result: { bytes: number; files: number };
  };
  /** Retry after "Network lost" or a reconnect: continues the kept upload from its last part. */
  's3.resume': { params: { job: string }; result: { bytes: number; files: number } };
  /** Dismiss a failed save: aborts the kept upload, deletes what it wrote, frees the MEMFS file. */
  's3.discard': { params: { job: string }; result: Record<string, never> };
  /** The open dataset's size in memory (a Zarr in view only: the bytes loading reads). */
  'dataset.bytes': { params: Record<string, never>; result: { bytes: number } };
  /** A merge input that is not the open dataset, read into Python (with the others, temporarily): from its browser copy
   *  (`snapshot`, an id in the datasets folder) or its `source` (with the barcode cap it was opened with). Progress
   *  "Reading <name>". Kept until merge.create or merge.release. */
  'merge.stage': {
    params: { key: string; name: string; snapshot?: string; snapshot_place?: CopyPlace; source?: DatasetSource; max_barcodes?: number | null };
    result: { key: string; n_obs: number; n_vars: number; bytes: number };
  };
  /** Python's half of merge.stage: read the input staged at `path` (the kernel backend calls it after staging). */
  'merge.add_input': { params: { key: string; path: string; max_barcodes?: number | null; format?: 'zarr' }; result: { key: string; n_obs: number; n_vars: number; bytes: number } };
  /** Free the merge inputs read so far, except `keep`. */
  'merge.release': { params: { keep?: string[] }; result: { released: number; kept: string[] } };
  /** What merge.create would make (sclab merge_preview): per input, the result's shape, errors and warnings.
   *  ValueError "Values must differ", "Values required", "Label column required"; LookupError "<name> not read". */
  'merge.preview': { params: { inputs: MergeInput[]; join: 'inner' | 'outer'; label: string; equalize_depth: boolean }; result: MergePreview };
  /** Merge the inputs into dataset `name` (sclab merge_datasets), the open one from now on: one "merge" History entry,
   *  the label column as its batch key; the inputs are freed (a kernel: the live inputs stay, the merge is added). Cancel leaves everything as it was.
   *  `lineage_ids`: each input's entry in the records, by its value (sclab dev97 merge_datasets' lineage_ids), recorded
   *  in its merge_input entry of the lineage record; ValueError for a malformed id. */
  'merge.create': {
    params: {
      inputs: MergeInput[];
      name: string;
      join: 'inner' | 'outer';
      label: string;
      equalize_depth: boolean;
      workflow?: string | null;
      lineage_ids?: Record<string, { id: string; content_signature?: string | null; name?: string | null }> | null;
    };
    result: DatasetSummary;
  };
  /** Free the table the Attach Metadata step parsed for its panel and run (sclab's AttachMetadata.clear_cache; the run does
   *  not free it): after a run when the panel isn't shown, or when another step takes over. The next panel refresh reads
   *  the table again. Also done on dataset.close and when a dataset opens. */
  'table.release': { params: Record<string, never>; result: Record<string, never> };
  /** Attach Metadata's table (JS only in the worker): a picked file, or one downloaded from `url`, written to
   *  `uploads/<name>` in the working directory; `path` is that relative path, the step's `path`. A download sends
   *  progress events "Downloading" (bytes); Cancel (`cancel`) aborts it. */
  'table.upload': { params: { file: Blob; name: string } | { url: string; name?: string }; result: StagedFile | StagedTable };
  /** Kernel only: a table picked in the server files (`path`: its contents path), read in place, nothing copied.
   *  ValueError when it leads outside the Jupyter root (every table call is checked: `..` and symlinks included). */
  'table.server_file': { params: { path: string }; result: StagedTable };
  /** Kernel only (table.upload's second half): a temp file the kernel holds (`path` in the temp folder) kept as
   *  `.sclab/uploads/<name>` under the root ("<name> (2)" when taken), so the History can replay it. */
  'table.adopt': { params: { path: string; name: string }; result: StagedTable };
  /** Attach Metadata's preview of a table matched on column `on` (null: the barcode-like column) to the cell (gene)
   *  names, or to obs (var) column `key`. ValueError with the reason when the table can't be read. A .csv/.tsv/.txt
   *  (.gz) is read by chunks: progress events "Reading table" (bytes of the file); Cancel interrupts it. */
  'table.preview': { params: { path: string; on?: string | null; key?: string | null; target?: string | null }; result: TablePreview };
  // ---- Make gene table (docs/contracts/gene-info.md §2; sclab_web.gene_info): a library GFF3 / GTF (on a kernel also a
  // server file's contents path). Progress "Reading" in bytes of the file. ValueError with the reason.
  /** `attributes` has the default feature's; another type's come with `feature` (a pass over the file each). */
  'gene_table.scan': { params: { path: string; feature?: string }; result: GeneTableScan };
  'gene_table.preview': { params: GeneTableOptions; result: GeneTablePreview };
  /** The whole table as TSV text; `name`: "<source>_genes.tsv". */
  'gene_table.make': { params: GeneTableOptions; result: { text: string; n_rows: number; repeats: number; header: string[]; name: string } };
  /** A dropped file's role read from its content (sclab_web.gene_info.sniff_file; specs gene-aliases.md §2): gene info
   *  (a GFF / GTF, a gene table) or aliases (VEuPathDB's _GeneAliases.txt, a long alias table); `n` genes or old ids;
   *  the file name's stem (source, release, genome; '' none); `error` "not gene info" or why it can't be read. */
  'gene_info.sniff': { params: { path: string; name?: string | null }; result: GeneInfoSniff };
  /** The genes per genome block by table membership (specs gene-aliases.md "Genes per genome"; sclab 0.5.0.dev114's
   *  `genome=`): per block, in order, the genes whose id (var_names, or `key`) is one of its gene info's current ids
   *  (a file `path`, or `gene_ids`) or an alias (a file `aliases`, or `alias_rows`), within `genes` (a boolean var
   *  column); the first block keeps a gene, a later one or another genome's tag (var gene_genome) counts it as a
   *  conflict. `none`: genes of no block, not tagged; `multi`: conflicts (`ids` the first 10). */
  'gene_info.members': { params: { blocks: GeneInfoMemberSource[]; key?: string | null }; result: GeneInfoMembers };
  /** Split genomes (docs/contracts/split-genomes.md; sclab.genomes.detect_prefixes, dev117; [] with an earlier sclab):
   *  the genome prefixes of the open dataset's gene IDs (and var's `genome` column), one row per prefix, then one for the
   *  genes without ('', the only row when there is nothing to split). `registry`: the user's entries; `reference`: the
   *  dataset's reference id. `name_column` (dev120): what a split would do about a name column, "gene_name" (it writes
   *  it) or "kept existing <column>"; null: nothing to split, or an earlier sclab. `id_column` (dev122): the var column
   *  a split would take gene_id from (null: the var_names); `n_id_fallback`: the genes whose ID would still come from
   *  their name. */
  'genomes.detect_prefixes': { params: { registry?: GenomesFileWire | null; reference?: string | null }; result: { rows: PrefixRow[]; name_column?: string | null; id_column?: string | null; n_id_fallback?: number } };
  /** A dropped file's match line: sclab's attach_gene_info dry run of gene info `path` with alias table `aliases` on
   *  `genome`'s genes (its tables'; null: all): matched (same + renamed with gene info), total, status_counts (null
   *  without aliases). */
  'gene_info.check': { params: { path: string; aliases?: string | null; genome?: string | null; key?: string | null; id_column?: string | null }; result: { matched: number; total: number; status_counts: Record<'same' | 'renamed' | 'ambiguous' | 'unknown', number> | null; error: string | null } };
  // ---- the Files library (src/lib/files.ts): the browser's in OPFS (worker), a kernel's under <root>/.sclab/files
  /** Every file, the newest first; `dir`: where they are kept ("browser", or the folder on the server, e.g.
   *  "data/.sclab/files"); `bytes`: their total size. */
  /** `place: 'browser'`: browser storage's library whichever place is active (Settings' "Browser files", what Clear
   *  browser files clears) */
  'files.list': { params: { place?: 'browser' }; result: { files: LibraryFile[]; dir: string; bytes: number } };
  /** Add a file of this browser, a URL (downloaded: progress "Downloading"), or a server file (kernel only: copied in).
   *  The same fingerprint already there: nothing added, `existing`; a file of that name with other contents is never
   *  replaced silently: the new one gets a free name ("markers (2).csv"), unless `replace` (then `replaced`). */
  'files.add': {
    params: ({ file: Blob; name: string } | { url: string; name?: string } | { server: string; name?: string }) & { kind: FileKind; replace?: boolean };
    result: { file: LibraryFile; existing: boolean; replaced: boolean };
  };
  /** Remove a file. Used by a History step: FileInUse unless `force`. Undo: files.restore. */
  'files.remove': { params: { sha256: string; force?: boolean }; result: { file: LibraryFile } };
  'files.restore': { params: { sha256: string }; result: { file: LibraryFile } };
  /** ValueError "Name required" or "Name already used". */
  'files.rename': { params: { sha256: string; name: string }; result: { file: LibraryFile } };
  /** A History entry's file here: by fingerprint (any name), then by name ("changed"), else "missing". */
  'files.resolve': { params: { name: string; sha256: string }; result: { status: 'ok' | 'missing' | 'changed'; path: string | null; file: LibraryFile | null } };
  /** A short preview: a table's first 5 rows × 6 columns and its size; a .gmt's set count, median size, first names. */
  'files.read_preview': { params: { sha256: string }; result: FilePreview };
  /** A file's bytes (Download, a backend move). */
  'files.read': { params: { sha256: string }; result: { file: LibraryFile; bytes: Uint8Array } };
  /** Kernel only (files.read's first half): the file and its contents path under the root. */
  'files.locate': { params: { sha256: string }; result: { file: LibraryFile; rel: string } };
  /** Record a step that used the file (Used by). */
  'files.use': { params: { sha256: string; use: FileUse }; result: Record<string, never> };
  /** A file's genome tags (organisms.ts; the field keeps its first name): a list ([] none), or null (never set: the guess shows). */
  'files.set_organisms': { params: { sha256: string; organisms: string[] | null }; result: { file: LibraryFile } };
  /** A file's meta (files.ts FileMeta: a gene table's source, a hosted table's license and citation); null removes it. */
  'files.set_meta': { params: { sha256: string; meta: FileMeta | null }; result: { file: LibraryFile } };
  /** A file's first bytes as text (at most 64 KB): the organism guess. */
  'files.head': { params: { sha256: string; bytes?: number }; result: { text: string } };
  /** Remove every file (Settings › Storage, "Clear browser files"); the browser's library only. */
  'files.clear': { params: Record<string, never>; result: { removed: number } };
  // ---- the server's files (kernel only; sclab_web/serverfiles.py): the Files panel's Server group. Paths are contents
  // paths under the root; listing and uploads go through the contents API (backend/kernel/contents.ts).
  /** Every folder and file under the root (hidden ones, the temp folder, the inside of a .zarr store left out; a store is
   *  one entry, `store`), with a sha256 up to 64 MB (cached); `truncated` past `max_files` (5,000). */
  'server_files.list': {
    params: { max_files?: number };
    result: {
      dirs: { path: string; name: string; modified: string }[];
      files: { path: string; name: string; size: number | null; modified: string; sha256: string | null; store: boolean }[];
      truncated: boolean;
    };
  };
  /** Genome tags of server files, by contents path (the sidecar <root>/.sclab/organisms.json). */
  'server_files.tags': { params: Record<string, never>; result: { tags: Record<string, string[]> } };
  /** Set a server file's tags (null: never set, the guess shows; [] none). */
  'server_files.set_tags': { params: { path: string; organisms: string[] | null }; result: Record<string, never> };
  /** Notes of server files, by contents path (the sidecar <root>/.sclab/notes.json). */
  'server_files.notes': { params: Record<string, never>; result: { notes: Record<string, string> } };
  /** Set a server file's notes ('' or null: none). */
  'server_files.set_notes': { params: { path: string; notes: string | null }; result: Record<string, never> };
  /** Move a file or folder into folder `dir` ('' the root): a name taken there gets a free one ("markers (2).csv");
   *  its tags follow. */
  'server_files.move': { params: { path: string; dir: string }; result: { path: string; name: string } };
  /** Rename in place: ValueError "Name required" or "Name already used"; its tags follow. */
  'server_files.rename': { params: { path: string; name: string }; result: { path: string; name: string } };
  /** Delete a file or folder: it waits in <root>/.sclab/trash for Undo (server_files.restore) until the next delete. */
  'server_files.remove': { params: { path: string }; result: { token: string } };
  'server_files.restore': { params: { token: string }; result: { path: string } };
  // ---- the Genomes page (docs/contracts/genomes.md; sclab_web/genomes.py over sclab.genomes). `doc`: the user's entries
  // (the app's document; `modified` and `deleted` ignored). saved/save are the kernel's file <root>/.sclab/genomes.json.
  /** Whether the backend's sclab has sclab.genomes (the mock: no; the app's JS fallbacks then). */
  'genomes.features': { params: Record<string, never>; result: { available: boolean } };
  /** sclab's built-in entries (presets().to_dict()). */
  'genomes.presets': { params: Record<string, never>; result: { registry: GenomeRegistryWire } };
  /** load(): the user's entries over the built-ins; entries sclab refuses left out, each with sclab's message. */
  'genomes.load': { params: { doc: GenomesFileWire }; result: { registry: GenomeRegistryWire; errors: { section: string; id: string; message: string }[] } };
  /** One entry's problems as sclab sees them: `error` (load's, the user's other entries kept), `patterns` (each ID
   *  pattern's, null fine). */
  'genomes.check': { params: { doc: GenomesFileWire; section: string; entry: Record<string, unknown> }; result: { error: string | null; patterns: (string | null)[] } };
  /** How many genes of the open dataset the ID patterns match (count_matches; `error`: a bad pattern). */
  'genomes.count': { params: { patterns: GenomePatternWire[] }; result: { available: boolean; matched?: number; total?: number; error?: string } };
  /** What an annotation file's head (text, already decompressed) says (sniff_annotation; `organism` a name, by the
   *  user's registry `doc`); `name` is the file's name. */
  'genomes.sniff': {
    params: { name: string; head: string; doc?: GenomesFileWire | null };
    result: { available: boolean; taxon_id?: string | null; build?: string | null; id_prefix?: string | null; source?: string | null; organism?: string | null };
  };
  /** guess_genomes with the user's registry: of a file's gene `ids` (a GTF/GFF's `header` items "genome-build",
   *  "genome-version", "species"), else of the open dataset. */
  'genomes.guess': { params: { doc: GenomesFileWire; ids?: string[]; header?: Record<string, string> }; result: { guesses: GenomeGuessWire[] } };
  /** The server's genomes file (empty document without one) and its path "<root name>/.sclab/genomes.json". */
  'genomes.saved': { params: Record<string, never>; result: { doc: GenomesFileWire; path: string } };
  /** Merge the document into the file per entry id (newer `modified` wins, a tie the incoming; `deleted` tombstones);
   *  a v1 document or file is migrated; ValueError "Not a genomes file · version …" for any other version. */
  'genomes.save': { params: { doc: GenomesFileWire }; result: { doc: GenomesFileWire } };
  /** assign_summary of the open dataset's genes for the user's reference `reference` (an id of `doc`'s references):
   *  one row per component (genomes, then extras), then the genes of none; `total` the dataset's genes. Without a
   *  dataset `available` false; `error` sclab's refusal. */
  'genomes.summary': { params: { doc: GenomesFileWire; reference: string; gene_tables?: Record<string, string[] | Record<string, (string | null)[]>> | null }; result: { available: boolean; rows?: AssignSummaryRow[]; total?: number; error?: string } };
  /** A construct's GTF / GFF3 gene ids (gtf_gene_ids of a Files `path` or of the file's `text`), in file order, once each. */
  'genomes.gene_ids': { params: { path?: string; text?: string }; result: { ids: string[] } };
  // ---- gene sets (sclab.gene_sets; the app stores them, in sclab's JSON)
  /** validate() of each set or collection: its message, null fine. */
  'gene_sets.validate': { params: { items: GeneSetWire[] }; result: { errors: (string | null)[] } };
  /** parse_gene_list: a pasted list's genes. */
  'gene_sets.parse': { params: { text: string }; result: { genes: string[] } };
  /** match: which `var_names` the list names (versions stripped both ways), the list's genes naming none. No
   *  `var_names`: the open dataset's. */
  'gene_sets.match': { params: { genes: string[]; var_names?: string[] | null; by_gene_id?: boolean; key?: string | null }; result: { matched: string[]; unmatched: string[]; key?: string } };
  /** Keep a gene set or collection in Python under `key` (the app's: id and a hash of the content), so step.panel_state
   *  and step.run take `{"$staged": key}` for it instead of its MBs on every edit. For this Python process only; an
   *  unknown key raises KeyError "Gene sets not staged · <key>". */
  'gene_sets.stage': { params: { key: string; item: GeneSetWire }; result: { key: string } };
  /** read_obo + read_gaf + go_collections of two Files paths (sclab's defaults): the collections BP, MF, CC (ids
   *  "go:BP:<gaf_name>"), their term counts, the annotated genes, the OBO's data-version. Progress "Reading <file>". */
  'gene_sets.go': {
    params: { gaf: string; obo: string; component?: string | null; gaf_name?: string | null; obo_name?: string | null };
    result: { collections: GeneSetWire[]; terms: Record<string, number>; genes: number; go_release: string | null };
  };
}

export type Method = keyof Methods;
export type ParamsOf<M extends Method> = Methods[M]['params'];
export type ResultOf<M extends Method> = Methods[M]['result'];

// ---------- events ----------

export type BootPhase = 'isolation' | 'download' | 'start' | 'ready';

export type BackendEvent =
  /** download phase: done/total are bytes from the network (total 0: nothing to download); cached: bytes read from this
   *  device's runtime cache (running: expected, ok: read) */
  | { type: 'boot'; phase: BootPhase; status: 'running' | 'ok' | 'skipped' | 'failed'; done?: number; total?: number; cached?: number; message?: string }
  | { type: 'progress'; label: string; done?: number; total?: number }
  | { type: 'log'; stream: 'stdout' | 'stderr'; text: string }
  /** used: the wasm memory size (grows, never shrinks); live: bytes allocated now (malloc), when the host can tell */
  | { type: 'memory'; used: number; limit: number; live?: number; source?: 'cgroup' | 'host' }
  /** kernel backend: the socket to the Jupyter server. reconnecting: attempt `attempt` of `of`; lost: gave up (pending
   *  calls rejected with type 'KernelLost'); restarted: the kernel restarted on its own (died) and has no data (pending
   *  calls rejected with type 'KernelRestarted'; `elsewhere`: another client restarted it, e.g. a notebook). cause (a JupyterHub server, lost): 'signedOut', the Hub no longer
   *  accepts this browser's login (sign in again; the kernel and its data are kept); 'stopped', the Hub stopped the
   *  server (culled, or stopped from the control panel): the kernel and its data are gone.
   *  moved: another tab took the kernel over (pending calls rejected with 'KernelMoved'; the kernel and its data are
   *  kept there). gone: the kernel no longer exists (shut down from another tab, culled after `idle` seconds, or from
   *  this tab's Running kernels: `self`); its data is gone */
  | {
      type: 'connection';
      state: 'connected' | 'reconnecting' | 'lost' | 'restarted' | 'moved' | 'gone';
      attempt?: number;
      of?: number;
      message?: string;
      cause?: LostCause;
      elsewhere?: boolean;
      reason?: 'elsewhere' | 'culled' | 'self' | 'unknown';
    }
  /** kernel backend, another client of the kernel (a notebook on it): `busy`, it runs code now; `waiting`, an app call
   *  waits for it (held until the kernel is free) */
  | { type: 'activity'; busy: boolean; waiting: boolean }
  /** kernel backend: code outside the app (a notebook's cell, `live.note`) changed live dataset `id`; its History has the
   *  row "Changed outside the app" now (sclab_web.live) */
  | { type: 'outside'; id: string; name: string | null; changes: string; note?: string };

/** Why a JupyterHub server's connection was lost (the 'connection' event's cause). */
export type LostCause = 'signedOut' | 'stopped';

// ---------- errors ----------

export interface BackendErrorInfo {
  /** Python exception type, or 'Cancelled' / 'Stopped' / 'BackendError' / 'S3Upload'; kernel backend: 'Unsupported' (a
   *  method that needs the browser's host side, not in kernel mode yet), 'KernelUnreachable', 'KernelOrigin' (the
   *  server answers, but not to this page's origin), 'KernelAuth' (under a JupyterHub: signed out), 'KernelServerStopped' (the
   *  JupyterHub server stopped),
   *  'KernelHTTPError', 'KernelLost', 'KernelRestarted', 'KernelTimeout', 'SclabMissing', 'SclabTooOld',
   *  'BootstrapFailed', 'CommClosed', 'KernelRefused' (another tab has the kernel); a link's download: 'LinkUnreachable'
   *  (its message the whole line, "Can't reach <host> · …") */
  type: string;
  message: string;
  traceback?: string;
  /** an s3.save that failed: why, how far it got, and whether s3.resume can continue it */
  upload?: S3UploadFailure;
}

/** Where Save to S3 writes: the bucket (as S3Location has it) and the object key (`results/pbmc.h5ad`, or the .zarr
 *  folder's key `results/pbmc.zarr`, no trailing slash). No credentials: the worker's fetch has them. */
export interface S3Target {
  endpoint: string;
  bucket: string;
  style: S3Location['style'];
  key: string;
}

/** Why an upload stopped (storage/s3upload.ts FailKind): `done` of `total` bytes sent; `resumable`: s3.resume continues it
 *  (network lost, expired credentials, an expired upload link of a kernel's upload), else nothing is left behind. */
export interface S3UploadFailure {
  kind: 'network' | 'denied' | 'quota' | 'expired' | 'link' | 'other';
  done: number;
  total: number;
  resumable: boolean;
  code?: string;
}

/** A kernel's PUT to a presigned URL that did not succeed (s3.put_object, s3.put_parts). */
export interface KernelPutFailure {
  status: number | null;
  code: string | null;
  kind: 'expired' | 'network' | 'refused';
}

/** gene_info.sniff's answer. */
/** A genome block's tables for gene_info.members: files (`path`, `aliases`) or a hosted release's ids, read in the
 *  browser (`gene_ids`, `alias_rows`). */
export interface GeneInfoMemberSource {
  genome: string;
  path?: string | null;
  aliases?: string | null;
  id_column?: string | null;
  genes?: string | null;
  gene_ids?: string[] | null;
  alias_rows?: { alias: string[]; gene_id: string[] } | null;
}

/** gene_info.members' answer: per block its genes (null: its tables can't be read, `error`) and conflicts. */
export interface GeneInfoMembers {
  blocks: { genome: string; n_genes: number | null; n_conflict: number; error: string | null }[];
  none: { n: number; ids: string[] };
  multi: { n: number; ids: string[] };
}

export interface GeneInfoSniff {
  role: 'gene_info' | 'aliases' | null;
  format: 'gff' | 'table' | 'long' | 'veupathdb' | null;
  n: number | null;
  source: string;
  release: string;
  genome: string;
  error: string | null;
}

export class BackendError extends Error {
  readonly type: string;
  readonly traceback?: string;
  readonly upload?: S3UploadFailure;
  constructor(info: BackendErrorInfo) {
    super(info.message);
    this.type = info.type;
    this.traceback = info.traceback;
    this.upload = info.upload;
  }
}

// ---------- wire format (worker <-> client) ----------

export type WireToWorker =
  | { kind: 'boot'; base: string; interruptBuffer?: SharedArrayBuffer }
  | { kind: 'request'; id: number; method: Method; params: unknown }
  /** abort the running packages.install's downloads (it rejects with type 'Cancelled') */
  | { kind: 'cancel-install' }
  /** the credentialed S3 buckets the worker's fetch signs requests to (never given to Python) */
  | { kind: 's3-auth'; list: S3Auth[] }
  /** abort the running s3.save upload (it rejects with type 'Cancelled', nothing written) */
  | { kind: 'cancel-upload' }
  /** abort the running table.upload download (it rejects with type 'Cancelled'); sent by Cancel with the interrupt */
  | { kind: 'cancel-table' }
  /** where stored data goes (storage/place.ts): the connected folder's sclab folder (access granted) and its name */
  | { kind: 'storage-root'; folder: FileSystemDirectoryHandle | null; active: 'browser' | 'folder'; name: string };

export type WireFromWorker =
  | { kind: 'response'; id: number; ok: true; result: unknown }
  | { kind: 'response'; id: number; ok: false; error: BackendErrorInfo }
  | { kind: 'booted'; env: EnvInfo }
  | { kind: 'boot-failed'; error: BackendErrorInfo }
  /** Pyodide failed fatally (it can't run anything any more): every call waiting fails (client.ts failAll) */
  | { kind: 'fatal' }
  | { kind: 'event'; id: number | null; event: BackendEvent };
