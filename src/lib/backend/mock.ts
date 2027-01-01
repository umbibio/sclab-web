// MockBackend: no Python. Fakes boot phases, a dataset and step panels shaped exactly like the
// real protocol, so UI work doesn't wait 30-70 s for Pyodide. Select with ?backend=mock.
import { makeRecord, type CopyRecord, type StoredCopies } from '../storage/copies';
import { Sha256, sha256File } from '../storage/sha256';
import type { Backend, CallOptions } from './backend';
import {
  BackendError,
  type BackendEvent,
  type ColumnKind,
  type DatasetSummary,
  type ExpressionInfo,
  type ExpressionNote,
  type EnvInfo,
  type PluginInfo,
  type PackageList,
  type PackageVersion,
  type FrameQuery,
  type FrameTable,
  type HistoryEntry,
  type KeepDropColumn,
  type Method,
  type InstallOffer,
  type PanelState,
  type StepOutput,
  type ParamsOf,
  type PipelineEstimate,
  type ResultInfo,
  type ResultOf,
  type StepSchema,
  type TablePreview,
  type CheckedDraft,
  type DraftOp,
  type DraftSlot,
  type WorkflowDraft,
  type WorkflowIssue,
  type ViewSpec,
} from './protocol';
import { BASELINE } from '../sizing';
import { libRef, pyodidePath, refsIn, textPreview, type FileKind } from '../files';
import { FileLibrary, LibraryError, memoryDir } from '../storage/library';
import { objectUrl } from '../storage/s3';
import type { S3Auth } from '../storage/s3auth';
import { bytesSource, discard, uploadObject, uploadTree, UploadError, type MultipartState, type TreeState } from '../storage/s3upload';
import { AUTO_FAILED, GP, GP_STEP, gpReason, MockPseudotime, pathClosed } from './mockPseudotime';
import { countMask, inBox, inPolygon } from '../plot/select';
import { parseEmbedColumn } from '../plot/embedRange';
import { byGroupCode, genesByGroup, genesTrend, trendCode } from './mockGenes';
import { QC_NO_CELLS } from '../state/qcGuard';
import { COLUMN_STEPS, looksCategorical, MockColumns, pyRepr, type Axis, type ColumnStep, type ColumnsHost } from './mockColumns';
import { mockDependants, mockEntryNames, mockUmapCoords, mockUmapPanel, mockUmapRecord, type UmapRun } from './mockUmap';
import { STEP_DROP_EMBEDDINGS } from '../state/columns';
import { mockCitationExport, mockCitations, mockParent, type MockCiteParent } from './mockCitations';
import { MockDev76 } from './mockDev76';
import { MockTableExport } from './mockTableExport';
import { MockDatasetInfo } from './mockDatasetInfo';
import * as ML from './mockLineage';
import { parseLineage, type LineageRecord } from '../lineage';
import { assignSummary, goCollections, gtfGeneIds, matchGenes, parseGeneList, readGaf, readObo, recordTables, tableProblem, validateGeneSet } from './mockGeneSets';
import { mockEnrichmentDelete, mockEnrichmentReset, mockEnrichmentResults, mockEnrichmentRun, mockEnrichmentTable, mockEnrichmentTop, mockEnrichmentView } from './mockEnrichment';
import { adaptEnrichment, filterStat, gsReason, gsRun, keptByFilters, MockStaged, pctValues } from './mockGeneSetSteps';
import { bestKey, genomeSkips, matchColumns, matchPanel, matchRun, noMatch } from './mockMatchOn';
import { MATCH_PARAM, MATCH_STEPS, MATCH_TEXT } from '../matchOn';
import { merge as mergeGenomes, PRESETS, readDoc as readGenomesDoc } from '../genomes';
import { genomeCodes } from '../geneInfoGenomes';
import { MIXED_HUMAN, MOCK_HOST_PARASITE, mixedHumanId, mockReference, urlMockGenes, urlMockPrefixes, type MockPrefixLayout } from './mockGeneSwitch';
import { detectPrefixes, splitPreview, prefixGenes, splitRun } from './mockSplitGenomes';
import { GENE_ID_COL, GENOME_COL, isSplit, SPLIT_STEP_TITLE, splitKind, suggestion, tagsGiven, type SplitParams } from '../splitGenomes';
import { attach as attachAliases, blobText, fileName as fileNameOf, membersOf, readGeneInfo as readGeneInfoMock, sniff as sniffGeneInfo } from './mockGeneAliases';
import { GENE_INFO_LABEL, GENE_INFO_LEGACY, GENE_INFO_STEP, GENE_INFO_TITLE, NO_MATCH, geneInfoDone, geneInfoPanel, geneInfoRun, gffMake, gffPreview, gffScan, legacyGeneInfo } from './mockGeneInfo';
import { geneIdLabels } from './mockGeneIdLabels';
import {
  defaultAnalyze,
  exactNote,
  keepAnalyze,
  NAME_CHARS,
  NAME_REQUIRED,
  NAME_USED,
  NEEDS_COUNTS,
  NEEDS_REVERSIBLE,
  ROLE_LABELS,
  ROLES_STEP,
  rolesText,
  SET_ROLES_FIRST,
  SOURCE_NOT_COUNTS,
  TRANSFORM_STEP,
} from '../state/expression';
import type { ExampleMark, GeneInfoMemberSource, LayerKind, LayerRole, LayerRoles } from './protocol';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GB = 2 ** 30;
/** calls after which a dataset is open (memory.report) */
const MEM_OPENS = new Set<string>(['dataset.open', 'dataset.view', 'snapshot.restore', 'merge.create', 'dataset.example', 'dataset.start_over']);

// genes_split: the mock's expression_by_group takes split_by, as sclab 0.5.0.dev62 (the Genes tab's Split by)
/** Plugins (sclab_web.plugins entry points): the example CellTypist one, loaded, and one that failed on import. */
const MOCK_PLUGINS: PluginInfo[] = [
  { name: 'celltypist', package: 'sclab-celltypist', version: '0.1.0', steps: [{ name: 'celltypist', title: 'CellTypist', category: 'Annotation' }], error: null },
  { name: 'scvi', package: 'sclab-scvi', version: '0.0.3', steps: [], error: "ModuleNotFoundError: No module named 'scvi'" },
];
// readers: sclab dev76's file suffixes, a plugin's table type after sclab's own; sclab dev77: a plugin's dataset type
const ENV: EnvInfo = {
  sclab: '0.5.0.dev (mock)', python: '3.13.2', pyodide: '314.0.7', genes_split: true, plugins: MOCK_PLUGINS,
  readers: {
    adata: ['.h5', '.h5ad', '.zarr', '.plugdata'],
    table: ['.csv', '.tsv', '.txt', '.xlsx', '.csv.gz', '.tsv.gz', '.txt.gz', '.plugtab'],
    labels: { '.plugdata': 'Plug data .plugdata · sclab_plugdata' },
  },
};

/** The bundle's core packages and on-demand features (a real manifest's shape; versions as of dev37). */
const pv = (name: string, version: string) => ({ name, version });
const MOCK_CORE: PackageVersion[] = [
  pv('sclab', '0.5.0.dev37'), pv('h5py', '3.13.0'), pv('zarr', '3.2.1'), pv('scikit-misc', '0.5.3'), pv('anndata', '0.13.4'),
  pv('numpy', '2.4.6'), pv('pandas', '3.0.2'), pv('scipy', '1.18.0'), pv('scikit-learn', '1.8.0'), pv('matplotlib', '3.10.8'),
];
const MOCK_FEATURES: { feature: string; bytes: number; packages: PackageVersion[]; used_by: { step: string; title: string }[] }[] = [
  { feature: 'scrublet', bytes: 12_637_394, packages: [pv('scikit-image', '0.26.0'), pv('scrublet', '0.2.3'), pv('imageio', '2.37.3'), pv('networkx', '3.6.1')],
    used_by: [{ step: 'doublet_detection', title: 'Doublet detection' }] },
  { feature: 'scDblFinder-py', bytes: 1_506_999, packages: [pv('pyscdblfinder', '0.3.2'), pv('igraph', '1.0.0')], used_by: [{ step: 'doublet_detection', title: 'Doublet detection' }] },
  { feature: 'pydeseq2', bytes: 740_819, packages: [pv('pydeseq2', '0.7.0'), pv('formulaic', '1.2.2')], used_by: [{ step: 'differential_expression', title: 'Differential expression' }] },
  { feature: 'openpyxl', bytes: 268_969, packages: [pv('openpyxl', '3.1.5'), pv('et-xmlfile', '2.0.0')], used_by: [{ step: 'attach_metadata', title: 'Attach metadata' }] },
  { feature: 'pylimma', bytes: 8_557_436, packages: [pv('pylimma', '0.3.0'), pv('statsmodels', '0.14.6'), pv('patsy', '1.0.2')], used_by: [{ step: 'differential_expression', title: 'Differential expression' }] },
  { feature: 'edgepython', bytes: 8_528_261, packages: [pv('edgepython', '0.5.1'), pv('statsmodels', '0.14.6'), pv('patsy', '1.0.2')], used_by: [{ step: 'differential_expression', title: 'Differential expression' }] },
];

/** QC's kept cells on the mock dataset (rpc qc_kept): each cell's total counts spread evenly up to 40,000 and its genes
 *  up to 6,000, independently; Max rank keeps the top ones. 0 with Min counts above 40,000 or Min genes above 6,000. */
export function mockQcKept(nObs: number, values: Record<string, unknown>): number {
  const num = (k: string) => (typeof values[k] === 'number' ? (values[k] as number) : 0);
  const share = (v: number, max: number) => Math.min(1, Math.max(0, 1 - v / max));
  const kept = Math.floor(nObs * share(num('min_counts'), 40_000) * share(num('min_genes'), 6_000));
  return num('max_rank') > 0 ? Math.min(kept, Math.max(0, Math.ceil(num('max_rank')) - 1)) : kept;
}

/** Cells of the mock dataset as opened (QC and Subsample change them, see `afterQc`). */
const MOCK_N_OBS = 18518;

export const MOCK_SUMMARY: DatasetSummary = {
  name: 'mock_pbmc.h5ad',
  n_obs: 18518,
  n_vars: 8799,
  x_dtype: 'float32',
  x_sparse: true,
  x_name: 'counts_log1p_scale',
  obs: [
    { name: 'total_counts', kind: 'numeric', dtype: 'float32' },
    { name: 'n_genes', kind: 'numeric', dtype: 'int32' },
    { name: 'barcode_rank', kind: 'numeric', dtype: 'int64' },
    { name: 'qc_score', kind: 'numeric', dtype: 'float64' },
    { name: 'leiden', kind: 'categorical', dtype: 'category', n_categories: 28 },
    { name: 'stage', kind: 'categorical', dtype: 'category', n_categories: 9 },
    { name: 'is_doublet', kind: 'bool', dtype: 'bool' },
  ],
  var_columns: ['gene_ids', 'highly_variable', 'means'],
  layers: ['counts', 'counts_log1p'],
  obsm: [
    { key: 'X_pca', width: 30 },
    { key: 'X_umap', width: 2 },
  ],
  obsp: ['connectivities', 'distances'],
  uns_keys: ['sclab', 'leiden'],
  history: [
    { step: 'QC', params: { min_counts: 500, min_genes: 200 } },
    { step: 'Preprocess', params: { n_top_genes: 2000 } },
    { step: 'PCA', params: { n_comps: 30 } },
  ],
};

/** the file's columns, restored on the next open after the column steps */
const BASE_OBS = JSON.parse(JSON.stringify(MOCK_SUMMARY.obs)) as typeof MOCK_SUMMARY.obs;
const BASE_VAR = [...MOCK_SUMMARY.var_columns];
/** the file's embeddings, restored on the next open after a UMAP's copies or Drop embeddings */
const BASE_OBSM = MOCK_SUMMARY.obsm.map((o) => ({ ...o }));
/** the file's History, a new dataset's in the kernel's live mode */
const BASE_HISTORY = JSON.parse(JSON.stringify(MOCK_SUMMARY.history)) as HistoryEntry[];

const STEP = (o: Partial<StepSchema> & Pick<StepSchema, 'name' | 'label' | 'order'>): StepSchema => ({
  description: o.label,
  short_label: o.label,
  category: o.order < 1000 ? (o.pipeline ? 'pipeline' : 'processing') : 'analysis',
  hidden: false,
  available: true,
  unavailable: null,
  pipeline: false,
  background: false,
  run_label: 'Run',
  params: [],
  actions: [],
  install: null,
  ...o,
});

const DE_COLS = ['gene', 'logFC', 'score', 'pval', 'padj', 'mean_cnd', 'mean_ref', 'pct_cnd', 'pct_ref'];
const MOCK_GENES = ['CD3E', 'CD8A', 'MS4A1', 'LYZ', 'NKG7', 'GNLY', 'CD14', 'FCGR3A', 'PPBP', 'IL7R', 'CCR7', 'S100A8', 'HBB', 'CST3', 'FCER1A'];
const cmpNull = (a: unknown, b: unknown) => (a == null ? 1 : b == null ? -1 : a < b ? -1 : a > b ? 1 : 0);

// ---------- synthetic obs / var (obs.table, var.table), shaped like MOCK_SUMMARY ----------

type Cell = string | number | null;
interface MockFrame {
  index: string[];
  cols: { name: string; kind: ColumnKind; dtype: string; values: Cell[]; /** categoricals sort by category order */ rank?: number[] }[];
}

const STAGES = ['E6.5', 'E7.0', 'E7.25', 'E7.5', 'E7.75', 'E8.0', 'E8.25', 'E8.5', 'mixed'];

function mockRandom(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

/** adata.obs: one row per cell, the columns MOCK_SUMMARY lists (values by dtype; a few NaN in qc_score). */
function mockObs(): MockFrame {
  const rnd = mockRandom(11);
  const n = MOCK_SUMMARY.n_obs;
  const index = Array.from({ length: n }, () => Array.from({ length: 16 }, () => 'ACGT'[Math.floor(rnd() * 4)]).join('') + '-1');
  const counts = Array.from({ length: n }, () => Math.round(500 + 30000 * rnd() ** 3));
  const order = counts.map((_, i) => i).sort((a, b) => counts[b] - counts[a]);
  const rankOf = new Array<number>(n);
  order.forEach((i, r) => (rankOf[i] = r + 1));
  const cols: MockFrame['cols'] = MOCK_SUMMARY.obs.map((c) => {
    const kind: ColumnKind = c.kind === 'numeric' ? 'number' : 'text';
    let values: Cell[];
    let rank: number[] | undefined;
    if (c.name === 'total_counts') values = counts;
    else if (c.name === 'barcode_rank') values = rankOf;
    else if (c.name === 'n_genes') values = counts.map((x) => Math.round(Math.min(x, 200 + x * (0.15 + 0.1 * rnd()))));
    else if (c.kind === 'categorical') {
      const cats = c.name === 'stage' ? STAGES : Array.from({ length: c.n_categories ?? 8 }, (_, k) => String(k));
      rank = Array.from({ length: n }, () => Math.floor(cats.length * rnd() ** 1.5));
      values = rank.map((k) => cats[k]);
    } else if (c.kind === 'bool') values = Array.from({ length: n }, () => (rnd() < 0.06 ? 'True' : 'False'));
    else if (c.kind === 'numeric') values = Array.from({ length: n }, () => (rnd() < 0.02 ? null : +(rnd() * 10).toFixed(3)));
    else values = Array.from({ length: n }, () => `s${Math.floor(rnd() * 4)}`);
    return { name: c.name, kind, dtype: c.dtype, values, rank };
  });
  return { index, cols };
}

/** Gene labels' layout (docs/contracts/gene-names.md; tests): `false` var_names are symbols with a gene_ids column (10x);
 *  `true` var_names are locus-tag ids with `symbol` and `description` columns (gene 15 repeats CD3E's symbol, every 7th
 *  from 20 has none, every 3rd from 16 has no description); ids with `names: false`: no symbol or description column
 *  (IDs without names: the gene info offer). Set before the dataset opens. */
export const mockGeneLayout = { ids: false, names: true, aliases: false, mixed: false, prefixes: null as MockPrefixLayout | null };
/** A synthetic GFF3 / GTF of the mock's genes (files.add of an annotation URL): one gene per var name, ID SYNG000001…,
 *  Name the var name, and the mock's descriptions where a gene has one (GFF3 description=, GTF gene_description: Make
 *  gene table's Description row). */
function mockAnnotation(names: readonly string[], gtf: boolean): string {
  const id = (i: number) => `SYNG${String(i + 1).padStart(6, '0')}`;
  const rows = names.map((n, i) => {
    const d = mockDescOf(i);
    return gtf
      ? `chr1\tmock\tgene\t${i * 100 + 1}\t${i * 100 + 90}\t.\t+\t.\tgene_id "${id(i)}"; gene_name "${n}";${d ? ` gene_description "${d}";` : ''}`
      : `chr1\tmock\tgene\t${i * 100 + 1}\t${i * 100 + 90}\t.\t+\t.\tID=${id(i)};Name=${n}${d ? `;description=${encodeURIComponent(d)}` : ''}`;
  });
  return `${gtf ? '#!genome-build mock' : '##gff-version 3'}\n${rows.join('\n')}\n`;
}
/** The id layout with an alias table (`aliases`, specs gene-aliases.md §4): every 10th gene from 3 renamed (current id
 *  TGME49_9xxxxx), every 20th from 7 ambiguous (no name; "now one of A, B"), every 20th from 17 unknown (no name, no
 *  description), the rest same. */
const mockStatusOf = (i: number): 'same' | 'renamed' | 'ambiguous' | 'unknown' => (i % 10 === 3 ? 'renamed' : i % 20 === 7 ? 'ambiguous' : i % 20 === 17 ? 'unknown' : 'same');
const mockCurrentOf = (i: number) => `TGME49_${900000 + i * 7}`;
const mockTargetsOf = (i: number) => [`TGME49_${800000 + i * 7}`, `TGME49_${800001 + i * 7}`];
const mockSymbolOf = (i: number) => (mockGeneLayout.aliases && (mockStatusOf(i) === 'ambiguous' || mockStatusOf(i) === 'unknown') ? null : i === 15 ? 'CD3E' : i >= 20 && i % 7 === 0 ? null : (MOCK_GENES[i] ?? `Gene${String(i).padStart(5, '0')}`));
const MOCK_DESCS = ['T-cell surface glycoprotein CD3 epsilon chain', 'T-cell surface glycoprotein CD8 alpha chain', 'membrane spanning 4-domains A1', 'lysozyme', 'natural killer cell granule protein 7'];
const mockPlainDescOf = (i: number) => (i < MOCK_DESCS.length ? MOCK_DESCS[i] : i >= 16 && i % 3 === 1 ? null : 'hypothetical protein');
/** sclab's notes with an alias table: " · now <id>" on a renamed gene's description, "now one of A, B" for an ambiguous one */
const mockDescOf = (i: number) => {
  const d = mockPlainDescOf(i);
  if (!mockGeneLayout.aliases) return d;
  const st = mockStatusOf(i);
  if (st === 'renamed') return d ? `${d} · now ${mockCurrentOf(i)}` : `now ${mockCurrentOf(i)}`;
  if (st === 'ambiguous') return `now one of ${mockTargetsOf(i).join(', ')}`;
  return st === 'unknown' ? null : d;
};
const MOCK_ID_COLS = ['symbol', 'description', 'highly_variable', 'means'];
const MOCK_SYMBOL_COLS = ['gene_ids', 'highly_variable', 'means'];
/** Switch the layout (and the summary's var columns). `aliases` (ids with names): gene_id_current, gene_id_status and
 *  gene_id_targets too, as Attach gene info with an alias table leaves them (sclab 0.5.0.dev114). */
export function setMockGeneLayout(ids: boolean, names = true, aliases = false, mixed = false) {
  mockGeneLayout.prefixes = null;
  mockGeneLayout.ids = ids;
  mockGeneLayout.names = names;
  mockGeneLayout.aliases = ids && names && aliases;
  mockGeneLayout.mixed = ids && mixed;
  MOCK_SUMMARY.var_columns = ids && !names ? MOCK_ID_COLS.filter((c) => c !== 'symbol' && c !== 'description') : [...(ids ? MOCK_ID_COLS : MOCK_SYMBOL_COLS)];
  if (mockGeneLayout.aliases) MOCK_SUMMARY.var_columns.push('gene_id_current', 'gene_id_status', 'gene_id_targets');
  BASE_VAR.splice(0, BASE_VAR.length, ...MOCK_SUMMARY.var_columns);
}

// the layout from the URL (?backend=mock&genes=ids|aliases|mixed|mixed-skip; mockGeneSwitch.ts)
{
  const g = urlMockGenes();
  if (g && g !== 'symbols' && g !== 'symbols-skip') setMockGeneLayout(true, true, g === 'aliases', g === 'mixed' || g === 'mixed-skip');
}

/** Split genomes' layouts (mockSplitGenomes.prefixGenes; null: back to the default): gene IDs with genome prefixes, the
 *  file's columns (`split`, `attached`: applied at open). */
export function setMockPrefixes(layout: MockPrefixLayout | null) {
  setMockGeneLayout(false);
  if (!layout) return;
  mockGeneLayout.prefixes = layout;
  MOCK_SUMMARY.var_columns = [...prefixGenes(layout.kind, 0).columns.map((c) => c.name), 'highly_variable', 'means'];
  BASE_VAR.splice(0, BASE_VAR.length, ...MOCK_SUMMARY.var_columns);
}
{
  const p = urlMockPrefixes();
  if (p) setMockPrefixes(p);
}

/** adata.var: one row per gene (the MOCK_GENES first), the columns MOCK_SUMMARY lists. */
function mockVar(): MockFrame {
  const rnd = mockRandom(23);
  const n = MOCK_SUMMARY.n_vars;
  const prefixed = mockGeneLayout.prefixes ? prefixGenes(mockGeneLayout.prefixes.kind, n) : null;
  const index = prefixed?.index ?? Array.from({ length: n }, (_, i) => (mockGeneLayout.mixed && i < MIXED_HUMAN ? mixedHumanId(i) : mockGeneLayout.ids ? `TGME49_${200000 + i * 7}` : (MOCK_GENES[i] ?? `Gene${String(i).padStart(5, '0')}`)));
  // the named genes are the well-expressed ones
  const means = Array.from({ length: n }, (_, i) => +(i < MOCK_GENES.length ? 1 + 3 * rnd() : 5 * rnd() ** 4).toFixed(4));
  const cols: MockFrame['cols'] = MOCK_SUMMARY.var_columns.map((name) => {
    const own = prefixed?.columns.find((c) => c.name === name);
    if (own) return { name, kind: 'text', dtype: name === GENOME_COL || name === 'genome' ? 'category' : 'object', values: own.values };
    if (name === 'gene_ids') return { name, kind: 'text', dtype: 'object', values: index.map((_, i) => `ENSG00000${String(100000 + i * 37).padStart(6, '0')}`) };
    if (name === 'highly_variable') return { name, kind: 'text', dtype: 'bool', values: means.map((m) => (m > 0.5 && rnd() < 0.5 ? 'True' : 'False')) };
    if (name === 'means') return { name, kind: 'number', dtype: 'float64', values: means };
    if (name === 'symbol') return { name, kind: 'text', dtype: 'object', values: index.map((_, i) => mockSymbolOf(i)) };
    if (name === 'description') return { name, kind: 'text', dtype: 'object', values: index.map((_, i) => mockDescOf(i)) };
    if (name === 'gene_id_status') return { name, kind: 'text', dtype: 'object', values: index.map((_, i) => mockStatusOf(i)) };
    if (name === 'gene_id_targets') return { name, kind: 'text', dtype: 'object', values: index.map((_, i) => (mockStatusOf(i) === 'renamed' ? mockCurrentOf(i) : mockStatusOf(i) === 'ambiguous' ? mockTargetsOf(i).join(';') : '')) };
    if (name === 'gene_id_current') return { name, kind: 'text', dtype: 'object', values: index.map((id, i) => (mockStatusOf(i) === 'same' ? id : mockStatusOf(i) === 'renamed' ? mockCurrentOf(i) : null)) };
    return { name, kind: 'number', dtype: 'float32', values: Array.from({ length: n }, () => +rnd().toFixed(3)) };
  });
  return { index, cols };
}

// ---------- synthetic plot data (plot.coords, plot.color), consistent with mockObs ----------
// A UMAP with one blob per leiden cluster, a PCA (30 components) of the same clusters, genes high in 1-3 clusters
// picked by the name's hash (as Plot.dc.html fakes expression).

interface MockPlot {
  n: number;
  cluster: Uint16Array;
  umap: [Float32Array, Float32Array];
  pca: Float32Array[];
}

function mockPlot(obs: MockFrame): MockPlot {
  const rnd = mockRandom(5);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const n = obs.index.length;
  const leiden = obs.cols.find((c) => c.name === 'leiden');
  const k = MOCK_SUMMARY.obs.find((c) => c.name === 'leiden')?.n_categories ?? 1;
  const cluster = Uint16Array.from(leiden?.rank ?? new Array(n).fill(0));
  // cluster centers on a golden-angle spiral, each with its own spread and tilt
  const centers = Array.from({ length: k }, (_, j) => {
    const r = 2.2 * Math.sqrt(j + 1);
    const a = j * 2.39996;
    return { x: r * Math.cos(a), y: r * Math.sin(a), sx: 0.5 + 0.7 * rnd(), sy: 0.4 + 0.6 * rnd(), t: rnd() * Math.PI, bend: (rnd() - 0.5) * 0.4 };
  });
  const ux = new Float32Array(n);
  const uy = new Float32Array(n);
  const pca = Array.from({ length: 30 }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    const c = centers[cluster[i] % k];
    const g1 = gauss() * c.sx;
    const g2 = gauss() * c.sy + c.bend * g1 * g1;
    ux[i] = c.x + g1 * Math.cos(c.t) - g2 * Math.sin(c.t);
    uy[i] = c.y + g1 * Math.sin(c.t) + g2 * Math.cos(c.t);
    for (let d = 0; d < 30; d++) {
      const base = d === 0 ? c.x * 3 : d === 1 ? c.y * 3 : d < 6 ? Math.sin(cluster[i] * (d + 1)) * 6 : 0;
      pca[d][i] = base + gauss() * (8 / (d + 2));
    }
  }
  return { n, cluster, umap: [ux, uy], pca };
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A gene's log-normalized expression per cell: high in 1-3 clusters chosen by its name, sparse elsewhere. */
function mockGene(p: MockPlot, gene: string): Float32Array {
  const h = hashStr(gene);
  const k = Math.max(...p.cluster) + 1;
  const hot = new Set(Array.from({ length: 1 + (h % 3) }, (_, j) => hashStr(`${gene}:${j}`) % k));
  const rnd = mockRandom(1 + (h % 2147483646));
  const top = 2.5 + 2.5 * rnd();
  const v = new Float32Array(p.n);
  for (let i = 0; i < p.n; i++) {
    const r = rnd();
    if (hot.has(p.cluster[i])) v[i] = r > 0.15 ? top * (0.35 + 0.65 * rnd()) : 0;
    else v[i] = r < 0.04 ? 0.3 + 0.7 * rnd() : 0;
  }
  return v;
}

const finiteRange = (v: Float32Array): [number, number] | null => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const a of v) {
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  return lo <= hi ? [lo, hi] : null;
};

/** The rows a table shows (positions): its search (the index and the shown text columns), in its sort. */
function frameRows(f: MockFrame, indexName: string, p: FrameQuery): { shown: MockFrame['cols']; rows: number[] } {
  const shown = p.columns ? f.cols.filter((c) => p.columns!.includes(c.name)) : f.cols;
  let rows = f.index.map((_, i) => i);
  const q = (p.query ?? '').trim().toLowerCase();
  if (q) {
    const text = shown.filter((c) => c.kind === 'text' && c.dtype !== 'bool');
    rows = rows.filter((i) => f.index[i].toLowerCase().includes(q) || text.some((c) => String(c.values[i] ?? '').toLowerCase().includes(q)));
  }
  // var.table's Genes filter: a gene tag (a true/false column) or a gene id status (gene_id_status)
  const tag = p.tag ? f.cols.find((c) => c.name === p.tag && c.dtype === 'bool') : undefined;
  if (tag) rows = rows.filter((i) => tag.values[i] === 'True');
  if (p.status) {
    const st = f.cols.find((c) => c.name === 'gene_id_status');
    rows = st ? rows.filter((i) => st.values[i] === p.status) : [];
  }
  const sc = p.sort === indexName ? { values: f.index as Cell[], rank: undefined } : shown.find((c) => c.name === p.sort);
  if (sc) {
    const key = (i: number) => (sc.rank ? sc.rank[i] : sc.values[i]);
    rows.sort((a, b) => {
      const x = key(a), y = key(b);
      if (x == null || y == null) return cmpNull(x, y);
      return cmpNull(x, y) * (p.desc ? -1 : 1);
    });
  }
  return { shown, rows };
}

/** The obs.table / var.table contract on a mock frame. */
function frameTable(f: MockFrame, indexName: string, indexKind: ColumnKind, p: FrameQuery): FrameTable {
  const { shown, rows } = frameRows(f, indexName, p);
  const limit = p.limit ?? 250;
  let off = Math.max(0, p.offset ?? 0);
  if (limit && off >= rows.length) off = Math.max(0, Math.floor((rows.length - 1) / limit) * limit);
  return {
    columns: [{ name: indexName, kind: indexKind, dtype: 'index' }, ...shown.map((c) => ({ name: c.name, kind: c.kind, dtype: c.dtype }))],
    // limit 0: every row
    rows: (limit ? rows.slice(off, off + limit) : rows).map((i) => [f.index[i], ...shown.map((c) => c.values[i])]),
    total: rows.length,
    offset: off,
  };
}

/** Gene Expression's color scales: some of sclab's static list (dev32: plotly's sequential scales and their _r, 132). */
const MOCK_COLORSCALES = ['Aggrnyl', 'Blues', 'Cividis', 'Inferno', 'Magma', 'Oryel', 'Oryel_r', 'Plasma', 'Reds', 'Sunset', 'Viridis', 'Viridis_r'];
/** sclab's reason for a step that reads X while a Zarr opened lazily is not loaded */
const LOAD_FIRST = 'Load the data into memory first';
/** The steps sclab runs on a Zarr not loaded yet (lazy_ok, dev31); the others give LOAD_FIRST. */
const LAZY_OK = new Set(['neighbors', 'umap', 'cluster', 'transfer_metadata', 'guided_pseudotime', 'attach_metadata', GENE_INFO_STEP, 'gene_expression', 'combine_doublets']);

/** Cells of the mock's files with no X or no counts layer (the designer's example: 6,505 of 8,057 exact). */
const EXPR_CELLS = 8_057;
const LOGCOUNTS_PARTIAL = { name: 'logcounts', kind: 'lognorm_reversible', label: 'Log-normalized · reversible', reversible_fraction: 0.807, target_sum: 10_000, n_exact: 6_505, n_cells: EXPR_CELLS } as const;
const LOGCOUNTS_EXACT = { ...LOGCOUNTS_PARTIAL, reversible_fraction: 1, n_exact: EXPR_CELLS } as const;
const SCALED = { name: 'scaled', kind: 'other', label: 'Scaled or other', negative: true } as const;
/** dataset.inspect's expression facts of the mock's files, by name: "nox" (no X: logcounts 6,505 of 8,057 exact, scaled),
 *  "noxraw" (no X: logcounts all exact, raw integer counts), "nocounts" (X log-normalized, not reversible; scaled),
 *  "unnamed" (no X: "lc" reversible, "c" integer counts: names that hint nothing), "linkroles" (X log-normalized,
 *  adata.raw integer counts, nothing prefilled: a CELLxGENE-style file), "rawother" (X log-normalized, a
 *  "counts" layer that isn't whole numbers, adata.raw with 18,000 other genes); any other file: none (it has X and
 *  counts). Roles and Analyze with as rpc infers them (infer_roles: names and content agree; X never, next to others). */
function mockExpression(name: string): ExpressionInfo | undefined {
  const base = { from_sclab: false, show: true };
  const named = <T extends object>(l: T) => ({ ...l, hint: 'name' as const });
  if (/noxraw/i.test(name))
    return { ...base, has_x: false, layers: [named(LOGCOUNTS_EXACT), named({ name: 'raw', kind: 'counts', label: 'Integer counts' } as const)], roles: { logcounts: 'lognorm', raw: 'counts' }, analyze: 'logcounts' };
  if (/nox/i.test(name))
    return { ...base, has_x: false, layers: [named(LOGCOUNTS_PARTIAL), named(SCALED)], roles: { logcounts: 'lognorm', scaled: 'scaled' }, analyze: 'logcounts' };
  if (/nocounts/i.test(name))
    return { ...base, has_x: true, layers: [{ name: 'X', kind: 'lognorm', label: 'Log-normalized', target_sum: 10_000 }, named(SCALED)], roles: { scaled: 'scaled' }, analyze: null };
  if (/unnamed/i.test(name))
    return { ...base, has_x: false, layers: [{ ...LOGCOUNTS_EXACT, name: 'lc' }, { name: 'c', kind: 'counts', label: 'Integer counts' }], roles: {}, analyze: null };
  if (/xonly/i.test(name))
    // X alone as raw counts (no Layer roles section): a link's roles that fit it still say so (state/urlArgs)
    return { from_sclab: false, show: false, has_x: true, layers: [{ name: 'X', kind: 'counts', label: 'Integer counts', hint: 'content' }], roles: { X: 'counts' }, analyze: 'X' };
  if (/linkroles/i.test(name))
    // a CELLxGENE-style file for ?open's roles (state/urlArgs): X log-normalized, adata.raw integer counts; no roles
    // prefilled here (rpc now suggests these two from content), so the link's roles do the work
    return { ...base, has_x: true, layers: [{ name: 'X', kind: 'lognorm', label: 'Log-normalized', target_sum: null }, { name: 'raw', kind: 'counts', label: 'Integer counts', raw: true }], roles: {}, analyze: null };
  if (/rawother/i.test(name))
    return {
      ...base,
      has_x: true,
      layers: [{ name: 'X', kind: 'lognorm', label: 'Log-normalized', target_sum: 10_000 }, { ...LOGCOUNTS_EXACT, name: 'counts', conflict: 'Named counts · not whole numbers' }],
      roles: {},
      analyze: null,
      raw_other: { name: 'raw', n_vars: 18_000 },
    };
  return undefined;
}
/** Any other mock file as the steps see it: X log-normalized, a counts layer. */
const PLAIN: ExpressionInfo = { has_x: true, from_sclab: true, show: false, layers: [{ name: 'X', kind: 'lognorm', label: 'Log-normalized' }, { name: 'counts', kind: 'counts', label: 'Integer counts' }], roles: { X: 'lognorm', counts: 'counts' }, analyze: 'X' };
const countsOf = (roles: LayerRoles) => Object.keys(roles).find((k) => roles[k] === 'counts') ?? null;
/** The note the backend records for roles and Analyze with on one of those files. */
function mockNote(roles: LayerRoles, analyze: string | null, open?: ExpressionNote['open']): ExpressionNote {
  const counts_layer = countsOf(roles);
  return { roles, analyze, counts_layer, pending: analyze === null, text: rolesText(analyze, counts_layer), ...(open ? { open } : {}) };
}
const LAYER_NAME = /^[A-Za-z0-9_-]+$/;
const OP_KIND: Record<string, Pick<LayerKind, 'kind' | 'label'>> = {
  rebuild: { kind: 'counts', label: 'Integer counts' },
  normalize: { kind: 'lognorm_reversible', label: 'Log-normalized · reversible' },
  scale: { kind: 'other', label: 'Scaled or other' },
};
/** The steps that need counts (a param defaulting to the counts layer): refused while Counts is None. */
const NEEDS_COUNTS_STEPS = new Set(['qc', 'preprocess', 'doublet_detection']);

const P = (o: Partial<StepSchema['params'][number]> & { type: StepSchema['params'][number]['type']; name: string; label: string }) => ({
  help: '',
  visible: true,
  enabled: true,
  omit_hidden: false,
  default: null,
  ...o,
});

/** sclab's detection methods (sclab.tools.doublet_detection DOUBLET_METHODS): the Doublet Detection flavors and Combine calls' methods */
const DOUBLET_METHODS = ['doubletdetection', 'scDblFinder', 'scrublet'] as const;
/** the Flavor dropdown's order (sclab's processor step METHODS, dev77): scrublet first, the default */
const DOUBLET_FLAVORS = ['scrublet', 'scDblFinder', 'doubletdetection'] as const;
const DOUBLET_RULES = ['any', 'majority', 'all'] as const;

/** sclab's hidden step `combine_doublets` ("Combine Doublet Calls"), shown in Doublet Detection's panel (`sub`) */
const COMBINE_STEP: StepSchema = {
  name: 'combine_doublets', description: 'Combine Doublet Calls', label: 'Combine doublet calls', short_label: 'Combine', category: 'processing', hidden: true,
  available: true, unavailable: null, install: null, pipeline: false, order: 1000, background: false, run_label: 'Combine', slots: [],
  params: [
    P({ type: 'Choice', name: 'rule', label: 'Rule', default: 'any', options: [...DOUBLET_RULES] }),
    P({ type: 'Choice', name: 'methods', label: 'Methods', multiple: true, options: { source: 'DoubletCalls' }, default: { source: 'DoubletCalls' } }),
  ],
  actions: [{ type: 'Action', name: 'drop_doublets', label: 'Drop doublets', style: 'danger', help: '', enabled: true, tooltip: '' }],
};

/** sclab's built-in filter_rows (Keep / Drop), listed by steps.list only while the workflow has a slot of it (sclab dev70):
 *  each slot is its own panel, its defaults the selection */
const KEEP_DROP_STEP: StepSchema = STEP({
  name: 'filter_rows', description: 'filter_rows', label: 'Keep / Drop', short_label: 'Keep / Drop', order: 1000, category: 'processing', run_label: 'Keep',
  params: [
    P({ type: 'Data', name: 'filters', label: 'Filters' }),
    P({ type: 'Data', name: 'shape', label: 'Shape' }),
    P({ type: 'Data', name: 'not', label: 'Not' }),
    P({ type: 'Bool', name: 'drop', label: 'Drop the selected cells instead of keeping them', default: false }),
  ],
});

export const MOCK_STEPS: StepSchema[] = [
  STEP({ name: 'qc', description: 'QC', label: 'QC', short_label: 'QC', pipeline: true, order: 10, background: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Choice', name: 'layer', label: 'Layer', options: { source: 'Layers' }, default: { source: 'CountsLayer' } }),
      P({ type: 'Int', name: 'min_counts', label: 'Min counts', default: 500, min: 0 }),
      P({ type: 'Int', name: 'min_genes', label: 'Min genes', default: 200, min: 0 }),
      P({ type: 'Int', name: 'min_cells', label: 'Min cells', default: 3, min: 0 }),
    ] }),
  STEP({ name: 'preprocess', description: 'Preprocess', label: 'Preprocess', short_label: 'Preprocess', pipeline: true, order: 20, background: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Choice', name: 'hvg_methods', label: 'HVG methods', multiple: true, default: ['seurat', 'seurat_v3_paper'], options: ['seurat', 'cell_ranger', 'seurat_v3', 'seurat_v3_paper'],
        help: 'Select none to skip highly variable genes' }),
      P({ type: 'Int', name: 'n_top_genes', label: 'N top genes', default: 2000, min: 100 }),
      // sclab's per-group HVGs and scaling (the panel shows it only with more than 1 batch: n_batches) and the
      // regress-out switches (behind "More options")
      P({ type: 'Choice', name: 'group_by', label: 'Group by', options: { source: 'ObsColumns' } }),
      P({ type: 'Bool', name: 'regress_total_counts', label: 'Regress out total counts', default: false }),
      P({ type: 'Bool', name: 'regress_n_genes', label: 'Regress out n genes', default: false }),
      // sclab dev28: drops the other genes (and their layers) before normalize/log/scale
      P({ type: 'Bool', name: 'subset_hvg', label: 'Keep only HVGs', default: false,
        help: 'Saves memory: the other genes are dropped from this session (differential expression and gene plots use only the kept genes)' }),
    ] }),
  STEP({ name: 'pca', description: 'PCA', label: 'PCA', short_label: 'PCA', pipeline: true, order: 30, background: false, run_label: 'Run', actions: [],
    params: [P({ type: 'Int', name: 'n_comps', label: 'N components', default: 30, min: 2, max: 100 })] }),
  STEP({ name: 'integration', description: 'Integration', label: 'Integration', short_label: 'Integration', pipeline: true, order: 35, background: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Choice', name: 'group_by', label: 'Group by', options: { source: 'ObsColumns' }, default: { source: 'BatchKey' } }),
      P({ type: 'Choice', name: 'flavor', label: 'Flavor', default: 'harmony', options: ['harmony', 'rpca', 'cca'] }),
    ] }),
  STEP({ name: 'neighbors', description: 'Neighbors', label: 'Neighbors', short_label: 'Neighbors', pipeline: true, order: 40, background: false, run_label: 'Run', actions: [],
    params: [
      // sclab's: an obsm key (X_pca once PCA ran), its dims bounded by that key's width (the step queue's re-check)
      P({ type: 'Choice', name: 'use_rep', label: 'Use representation', options: { source: 'ObsmKeys(prefer=None)' }, default: { source: "ObsmKeys(prefer='X_pca')" } }),
      P({ type: 'Int', name: 'n_neighbors', label: 'N neighbors', default: 20, min: 2 }),
      P({ type: 'IntRange', name: 'dims', label: 'Use dims', default: [1, 10], min: 1, max: { source: "ObsmWidth('use_rep')" } }),
      P({ type: 'Bool', name: 'group_by_batch', label: 'Group by batch', default: false }),
    ] }),
  STEP({ name: 'umap', description: 'UMAP', label: 'UMAP', short_label: 'UMAP', pipeline: true, order: 50, background: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Int', name: 'n_components', label: 'N components', default: 2, min: 2, max: 3 }), // the panel shows Dimensions (2D, 3D) instead
      // sclab dev123: the presets (the panel's Layout control)
      P({ type: 'Choice', name: 'preset', label: 'Layout', multiple: true, default: ['default'], options: ['tightest', 'tight', 'default', 'loose', 'loosest', 'custom'] }),
      P({ type: 'Bool', name: 'keep_alt_presets', label: 'Keep alt-preset UMAPs', default: false }),
      P({ type: 'Float', name: 'min_dist', label: 'Min. distance', default: 0.5, min: 0, help: 'How tightly points pack: smaller, tighter clusters' }),
      P({ type: 'Float', name: 'spread', label: 'Spread', default: 1.0, min: 0, help: 'Scale of the embedded points, with Min. distance' }),
      P({ type: 'Choice', name: 'init', label: 'Initialization', default: 'spectral', options: [['Spectral', 'spectral'], ['Random', 'random'], ['PCA', 'pca']] }),
      P({ type: 'Choice', name: 'n_epochs', label: 'Epochs', default: null, options: [['Auto', null], ['100', 100], ['200', 200], ['500', 500], ['1000', 1000]], help: 'Auto: 500 up to 10,000 cells, else 200' }),
      P({ type: 'Int', name: 'random_state', label: 'Random seed', default: 0 }),
      P({ type: 'Bool', name: 'zero_center', label: 'Zero center', default: false, visible: false }), // sclab hides it
    ] }),
  STEP({ name: 'cluster', description: 'Cluster', label: 'Cluster', short_label: 'Cluster', pipeline: true, order: 60, background: false, run_label: 'Run', actions: [],
    params: [P({ type: 'Float', name: 'resolution', label: 'Resolution', default: 1.0, min: 0.05, max: 5, step: 0.05 })] }),
  STEP({ name: 'transfer_metadata', description: 'Transfer metadata', label: 'Transfer metadata', short_label: 'Transfer', pipeline: true, order: 65, background: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Choice', name: 'group_key', label: 'Group key', options: { source: 'ObsColumns' }, default: { source: 'BatchKey' } }),
      P({ type: 'Choice', name: 'reference_batch', label: 'Reference batch', options: { source: 'ObsValues', param: 'group_key' } }),
    ] }),
  STEP({ name: 'doublet_detection', description: 'Doublet Detection', label: 'Doublet detection', category: 'processing', short_label: 'Doublets', pipeline: false, order: 70, background: false, run_label: 'Run', actions: [],
    // sclab's `flavor`: every detection method (DOUBLET_FLAVORS); Combine calls lists the same; the method's own options
    params: [
      P({ type: 'Choice', name: 'flavor', label: 'Flavor', default: 'scrublet', options: [...DOUBLET_FLAVORS] }),
      P({ type: 'Choice', name: 'backend', label: 'Backend', default: 'python', options: ['python'] }),
      P({ type: 'Int', name: 'n_iters', label: 'Iterations', default: 10, min: 1, max: 1000 }),
      P({ type: 'Bool', name: 'override_layer', label: 'Override layer', default: false }),
      P({ type: 'Choice', name: 'layer', label: 'Layer', options: { source: 'Layers' }, default: { source: 'CountsLayer' } }),
    ] }),
  STEP({ name: 'subsample_cells', description: 'Subsample Cells', label: 'Subsample cells', category: 'processing', short_label: 'Subsample', pipeline: false, order: 80, background: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Int', name: 'n', label: 'Number of cells', default: 20000, min: 1 }),
      P({ type: 'Choice', name: 'groupby', label: 'Stratify by', options: { source: 'ObsColumns' } }),
      P({ type: 'Int', name: 'random_state', label: 'Random seed', default: 0 }),
    ] }),
  // sclab-web's own steps (rpc expression.py): the matrices' roles and Analyze with; a new layer from one; options from
  // `adaptMock`
  STEP({ name: ROLES_STEP, description: ROLES_STEP, label: 'Layer roles', short_label: 'Roles', category: 'processing', order: 4, run_label: 'Apply',
    params: [
      P({ type: 'Data', name: 'roles', label: 'Roles', default: { source: 'dynamic' } }),
      P({ type: 'Choice', name: 'analyze', label: 'Analyze with', options: { source: 'dynamic' }, default: { source: 'dynamic' } }),
    ] }),
  STEP({ name: TRANSFORM_STEP, description: TRANSFORM_STEP, label: 'Transform layer', short_label: 'Transform', category: 'processing', order: 4, run_label: 'Create layer',
    params: [
      P({ type: 'Choice', name: 'source', label: 'Source', options: { source: 'dynamic' }, default: { source: 'dynamic' } }),
      P({ type: 'Choice', name: 'operation', label: 'Operation', options: { source: 'dynamic' }, default: { source: 'dynamic' } }),
      P({ type: 'Bool', name: 'keep_exact', label: 'Keep only the exact cells', default: false }),
      P({ type: 'Float', name: 'target_sum', label: 'Target sum', default: 10_000 }),
      P({ type: 'Bool', name: 'zero_center', label: 'Zero center', default: true }),
      P({ type: 'Float', name: 'clip', label: 'Clip at', default: 10 }),
      P({ type: 'Text', name: 'new_name', label: 'New layer name', default: { source: 'dynamic' } }),
      P({ type: 'Choice', name: 'role', label: 'Role of the new layer', options: { source: 'dynamic' }, default: { source: 'dynamic' } }),
      P({ type: 'Bool', name: 'analyze', label: 'Analyze with this layer', default: false }),
    ] }),
  // sclab dev30: headless; their panels get app wording and options from rpc (see `adaptMock`)
  STEP({ name: 'attach_metadata', description: 'Attach Metadata', label: 'Attach metadata', short_label: 'Metadata', category: 'processing', order: 5, run_label: 'Attach metadata',
    params: [
      // sclab dev74: a File param (schema.File; empty: null)
      P({ type: 'File', name: 'path', label: 'Table', default: null, accept: ['.csv', '.tsv', '.txt', '.xlsx', '.csv.gz', '.tsv.gz', '.txt.gz'], kind: 'table', record_as: null, what: 'File' }),
      P({ type: 'Choice', name: 'target', label: 'Target', default: 'obs', options: ['obs', 'var'] }),
      P({ type: 'Choice', name: 'on', label: 'Table key', options: { source: 'dynamic' }, default: { source: 'dynamic' } }),
      P({ type: 'Choice', name: 'key', label: 'Dataset key', options: { source: 'dynamic' } }),
      P({ type: 'Choice', name: 'columns', label: 'Columns', multiple: true, options: { source: 'dynamic' }, default: { source: 'dynamic' } }),
      P({ type: 'Bool', name: 'overwrite', label: 'Overwrite', default: false }),
    ] }),
  // sclab's Attach Gene Info (docs/contracts/gene-info.md; sclab_web.gene_info words its panel): a gene table's columns attached to var
  STEP({ name: GENE_INFO_STEP, description: GENE_INFO_TITLE, label: GENE_INFO_LABEL, short_label: 'Gene info', category: 'processing', order: 6, run_label: GENE_INFO_LABEL,
    params: [
      P({ type: 'File', name: 'path', label: 'Annotation', default: null, accept: ['.gtf', '.gtf.gz', '.gff', '.gff.gz', '.gff3', '.gff3.gz', '.csv', '.tsv', '.txt', '.xlsx', '.csv.gz', '.tsv.gz', '.txt.gz'], kind: 'annotation', record_as: null, what: 'Annotation' }),
      P({ type: 'Choice', name: 'columns', label: 'Columns', multiple: true, options: { source: 'dynamic' }, default: { source: 'dynamic' } }),
      P({ type: 'Choice', name: 'key', label: 'Match on', options: { source: 'dynamic' }, default: null }),
      P({ type: 'Choice', name: 'id_column', label: 'ID column', options: { source: 'dynamic' }, default: null }),
      P({ type: 'Choice', name: 'on_conflict', label: 'If a column exists', options: ['error', 'replace', 'keep_both', 'skip'], default: 'error' }),
      // sclab dev113: an alias table, the release the data was aligned to; dev114: the genome (its genes tagged in
      // var gene_genome), before a boolean var column limiting the run
      P({ type: 'Text', name: 'aliases', label: 'Gene aliases', default: '' }),
      P({ type: 'Text', name: 'alignment_release', label: 'Aligned to release', default: '' }),
      P({ type: 'Text', name: 'genome', label: 'Genome', default: '' }),
      P({ type: 'Choice', name: 'genes', label: 'Genes', options: { source: 'dynamic' }, default: null }),
    ] }),
  STEP({ name: 'gene_expression', description: 'Gene Expression', label: 'Gene expression', short_label: 'Expression', order: 1000, run_label: 'Plot expression',
    params: [
      P({ type: 'Text', name: 'gene_input', label: 'Gene', default: '', placeholder: 'Type gene name' }),
      P({ type: 'Choice', name: 'layer', label: 'Layer', options: { source: 'dynamic' }, default: { source: 'dynamic' } }),
      P({ type: 'Choice', name: 'time_key', label: 'Horizontal axis', options: { source: 'dynamic' } }),
      // sclab dev32 lists plotly's 132 sequential scales (and their _r) statically; a few of them here
      P({ type: 'Choice', name: 'colorscale', label: 'Color scale', options: MOCK_COLORSCALES, default: 'Oryel' }),
    ] }),
  STEP({ name: 'differential_expression', description: 'Differential expression', label: 'Differential expression', short_label: 'DE', order: 1000, pipeline: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Choice', name: 'method', label: 'Method', default: 'wilcoxon', options: ['wilcoxon', 't-test', 'pseudobulk_deseq2'] }),
      P({ type: 'Choice', name: 'groupby', label: 'Group by', default: 'leiden', options: { source: 'ObsColumns' } }),
    ] }),
  // sclab 0.5.0.dev94's Gene Set Scores (dev97's params) and Enrichment (rpc steps.list: labels "Gene sets", "Enrichment"; mockGeneSetSteps.ts)
  STEP({ name: 'gene_set_scores', description: 'Gene set scores', label: 'Gene sets', short_label: 'Gene sets', category: 'processing', order: 15, pipeline: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Data', name: 'sets', label: 'Gene sets' }),
      P({ type: 'Choice', name: 'gene_key', label: 'Match on', help: MATCH_TEXT.help, options: { source: 'dynamic' } }),
      P({ type: 'Choice', name: 'layer', label: 'Layer', options: { source: 'Layers' }, default: { source: 'CountsLayer' } }),
      P({ type: 'Data', name: 'reference', label: 'Reference' }),
      P({ type: 'Data', name: 'registry', label: 'Genome registry' }),
      // dev96 / dev97: the components' gene tables and the files a replay reads them from (hidden: set by the app)
      P({ type: 'Data', name: 'gene_tables', label: 'Gene tables' }),
      P({ type: 'Data', name: 'gene_table_sources', label: 'Gene table sources' }),
    ] }),
  STEP({ name: 'enrichment', description: 'Gene-set enrichment', label: 'Enrichment', short_label: 'Enrichment', order: 1000, pipeline: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Choice', name: 'method', label: 'Method', default: 'ora', options: ['ora', 'gsea'] }),
      P({ type: 'Data', name: 'collections', label: 'Gene-set collections' }),
      P({ type: 'Data', name: 'gene_lists', label: 'Gene lists' }),
      P({ type: 'Choice', name: 'gene_key', label: 'Match on', help: MATCH_TEXT.help, options: { source: 'dynamic' } }),
      P({ type: 'Choice', name: 'de_key', label: 'DE result', omit_hidden: true }),
      P({ type: 'Choice', name: 'contrasts', label: 'Contrasts', multiple: true, default: [], omit_hidden: true }),
      P({ type: 'Choice', name: 'direction', label: 'Genes', default: 'both', options: ['both', 'up', 'down'], omit_hidden: true }),
      P({ type: 'Float', name: 'padj', label: 'Max padj', default: 0.05, omit_hidden: true }),
      P({ type: 'Float', name: 'logfc', label: 'Min |logFC|', default: 1.0, omit_hidden: true }),
      P({ type: 'Choice', name: 'alternative', label: 'Test', default: 'greater', options: ['greater', 'two-sided'], omit_hidden: true }),
      P({ type: 'Choice', name: 'rank_by', label: 'Rank by', default: 'signed_p', options: ['signed_p', 'logFC', 'score'], omit_hidden: true }),
      P({ type: 'Int', name: 'nperm', label: 'Permutations', default: 10000, omit_hidden: true }),
      P({ type: 'Int', name: 'seed', label: 'Seed', default: 0, omit_hidden: true }),
      P({ type: 'Int', name: 'min_size', label: 'Min set size', default: 3 }),
      P({ type: 'Int', name: 'max_size', label: 'Max set size', default: 0 }),
      P({ type: 'Float', name: 'alpha', label: 'q_global <', default: 0.05 }),
      P({ type: 'File', name: 'ontology_path', label: 'Ontology', accept: ['.obo', '.obo.gz'], kind: 'ontology' }),
      P({ type: 'Text', name: 'name', label: 'Name', default: '' }),
    ] }),
];
// Guided Pseudotime (sclab dev30: headless; mockPseudotime.ts)
MOCK_STEPS.push(GP_STEP);
// A plugin's step (examples/plugins/sclab-celltypist), as rpc lists it: its own category, its own sources
MOCK_STEPS.push(
  STEP({ name: 'celltypist', label: 'CellTypist', short_label: 'CellTypist', category: 'Annotation', order: 1000, background: true,
    params: [
      P({ type: 'Choice', name: 'model', label: 'Model', options: { source: 'CellTypistModels' }, default: { source: 'CellTypistDefaultModel' },
        help: "Downloaded on first use to celltypist's models folder" }),
      P({ type: 'Choice', name: 'layer', label: 'Layer', options: { source: 'CellTypistInputs' }, default: { source: 'CellTypistDefaultInput' },
        help: 'Counts, normalized to 10,000 per cell and log1p here, or a log1p layer like that' }),
      P({ type: 'Bool', name: 'majority_voting', label: 'Majority voting', default: false, help: 'Refine the labels by the most common one per cluster' }),
      P({ type: 'Choice', name: 'over_clustering', label: 'Clusters', options: { source: 'CellTypistClusters' }, default: null, enabled: { source: 'dynamic' },
        help: "Auto: CellTypist's own over-clustering" }),
      P({ type: 'Text', name: 'key_added', label: 'Column prefix', default: 'celltypist' }),
    ] }),
);
/** CellTypist's mock models: the downloaded one, others offered for download (the plugin's labels) */
const CT_MODELS: [string, unknown][] = [
  ['Immune_All_Low.pkl', 'Immune_All_Low.pkl'],
  ['Immune_All_High.pkl · downloads on first run', 'Immune_All_High.pkl'],
  ['Adult_Human_Skin.pkl · downloads on first run', 'Adult_Human_Skin.pkl'],
];
const CT_TYPES = ['B cells', 'CD4 T cells', 'CD8 T cells', 'NK cells', 'Classical monocytes', 'DC'];

/** The mock dataset as sclab's schema Sources see it: layers, categorical obs columns (with `&batches=1` a "batch"
 *  column too), a column's values. `values`: the panel's values (ObsValues follows its column param). */
const isSource = (x: unknown): x is { source: string; param?: string } => !!x && typeof x === 'object' && !Array.isArray(x) && 'source' in x;
function mockSource(src: { source: string; param?: string }, values: Record<string, unknown> = {}, batches = false): [string, unknown][] {
  const pairs = (xs: string[]) => xs.map((x): [string, unknown] => [x, x]);
  const columns = [...MOCK_SUMMARY.obs.filter((c) => c.kind === 'categorical').map((c) => c.name), ...(batches ? ['batch'] : [])];
  switch (src.source) {
    case 'Layers':
      return [['X', null], ...pairs(MOCK_SUMMARY.layers)];
    case 'ObsmKeys(prefer=None)':
      return pairs(MOCK_SUMMARY.obsm.map((o) => o.key));
    case 'ObsColumns':
      return pairs(columns);
    case 'ObsValues':
    case 'BatchValues': {
      // no batch column (without &batches=1): the stage column stands in, so the editor still has values to offer
      const col = src.source === 'BatchValues' ? (batches ? 'batch' : 'stage') : (values[src.param ?? ''] ?? (batches ? 'batch' : 'stage'));
      if (col === 'batch') return pairs(['pbmc_a', 'pbmc_b']);
      if (col === 'stage') return pairs(STAGES);
      if (col === 'leiden') return pairs(Array.from({ length: 28 }, (_, k) => String(k)));
      return [];
    }
    // the CellTypist plugin's sources
    case 'CellTypistModels':
      return CT_MODELS;
    case 'CellTypistInputs':
      return [['counts · normalized for this step', 'counts'], ...pairs(MOCK_SUMMARY.layers.filter((l) => l !== 'counts' && l.endsWith('log1p')))];
    case 'CellTypistClusters':
      return [['Auto', null], ...pairs(columns)];
    default:
      return [];
  }
}
/** A Source default on the mock dataset (CountsLayer: "counts"; BatchKey: the batch column, if any). */
function mockSourceDefault(src: { source: string }, batches = false): unknown {
  if (src.source === 'CountsLayer') return 'counts';
  if (src.source === 'BatchKey') return batches ? 'batch' : null;
  if (src.source === 'CellTypistDefaultModel') return 'Immune_All_Low.pkl';
  if (src.source === 'CellTypistDefaultInput') return 'counts';
  if (src.source === "ObsmKeys(prefer='X_pca')") return MOCK_SUMMARY.obsm.some((o) => o.key === 'X_pca') ? 'X_pca' : null;
  return null;
}

/** The step queue's promises and needs for the mock's steps: sclab's Step.outputs and Step.inputs (panel_state, dev79).
 *  Records without a kind are writes that are not results (Preprocess replaces X); a step the mock doesn't model
 *  (a plugin's) declares none: [] is unknown. */
function mockOutputs(step: string, panel: PanelState): { outputs: StepOutput[]; inputs: StepOutput[] } {
  const v = (k: string) => panel.params[k]?.value;
  const graphIn = [{ location: { obsp: ['connectivities'], uns: 'neighbors' } }];
  switch (step) {
    case 'qc':
      return { outputs: [{ kind: 'obs_columns', location: { obs: ['n_genes_by_counts', 'total_counts', 'n_genes', 'barcode_rank'] }, title: 'Cell QC metrics' }], inputs: [{ location: { layers: ['counts'] } }] };
    case 'preprocess':
      return { outputs: [{ location: { X: 'X', var: ['highly_variable'], uns: ['log1p', 'hvg'] } }], inputs: [{ location: { layers: ['counts'] } }] };
    case 'pca':
      return { outputs: [{ kind: 'embedding', location: { obsm: 'X_pca', varm: 'PCs', uns: 'pca' }, title: `PCA (${v('n_comps')} components)` }], inputs: [{ location: { X: 'X' } }] };
    case 'neighbors': {
      const rep = v('use_rep');
      return { outputs: [{ kind: 'graph', location: { obsp: ['connectivities', 'distances'], uns: 'neighbors' }, title: `Neighbor graph (${rep}, ${v('n_neighbors')} neighbors)` }], inputs: typeof rep === 'string' && rep ? [{ location: { obsm: rep } }] : [] };
    }
    case 'umap':
      return { outputs: [{ kind: 'embedding', location: { obsm: `X_${v('n_components') ?? 2}Dumap` }, title: `UMAP (${v('n_components') ?? 2}D)` }, { location: { uns: 'umap' } }], inputs: graphIn };
    case 'cluster':
      return { outputs: [{ kind: 'obs_columns', location: { obs: ['leiden'] }, title: `Leiden clusters (resolution ${v('resolution')})` }, { location: { uns: 'leiden' } }], inputs: graphIn };
    case 'doublet_detection':
      return { outputs: [{ kind: 'obs_columns', location: { obs: ['label', 'score', 'cluster'].map((k) => `${v('flavor')}_${k}`) }, title: `Doublet calls (${v('flavor')})` }], inputs: [] };
    default:
      return { outputs: [], inputs: [] };
  }
}

/** A panel. `defaults`: the workflow slot's; a value still at the previous default follows a new one, as in sclab
 *  (`memory` holds the last default per param of this slot's values). */
function mockPanel(
  step: StepSchema,
  values: Record<string, unknown> = {},
  defaults: Record<string, unknown> = {},
  memory: Map<string, unknown> = new Map(),
  batches = false,
): PanelState {
  const params: PanelState['params'] = {};
  for (const p of step.params) {
    let options: [string, unknown][] | undefined;
    const def = p.name in defaults ? defaults[p.name] : p.default;
    const prev = memory.has(p.name) ? memory.get(p.name) : p.default;
    memory.set(p.name, def);
    let value = values[p.name] === undefined || JSON.stringify(values[p.name]) === JSON.stringify(prev) ? def : values[p.name];
    value ??= p.default;
    if (isSource(value)) value = mockSourceDefault(value, batches);
    if (isSource(p.options)) {
      // ObsValues follows its column param (resolved above)
      options = mockSource(p.options, Object.fromEntries(Object.entries(params).map(([k, x]) => [k, x.value])), batches);
    } else if (Array.isArray(p.options)) {
      options = (p.options as unknown[]).map((o): [string, unknown] => (Array.isArray(o) ? [String(o[0]), o[1]] : [String(o), o]));
    }
    // sclab dev32: a value the caller set that is not offered becomes None and gives the param a reason, which blocks
    let unknown: string | undefined;
    const set = values[p.name];
    const dynamic = isSource(p.options) && p.options.source === 'dynamic'; // adaptMock lists those
    if (options && !dynamic && !p.multiple && set != null && !options.some(([, v]) => JSON.stringify(v) === JSON.stringify(set))) {
      unknown = `${p.label} '${String(set)}' not found`;
      value = null;
    }
    // an IntRange bounded by an obsm key's width (sclab's ObsmWidth): clamped to it
    let max = p.max;
    if (isSource(max) && max.source.startsWith('ObsmWidth')) {
      const of = /'([^']+)'/.exec(max.source)?.[1] ?? '';
      const key = params[of]?.value;
      max = MOCK_SUMMARY.obsm.find((o) => o.key === key)?.width ?? 30;
      if (Array.isArray(value)) value = value.map((v) => (typeof v === 'number' ? Math.min(v, max as number) : v));
    }
    params[p.name] = { value, visible: true, enabled: true, ...(options && { options }), ...(unknown && { reason: unknown }),
      ...(typeof p.min === 'number' && { min: p.min }), ...(typeof max === 'number' && { max }) };
  }
  // as rpc._label_options in the browser: a flavor the bundle can't install (scDblFinder runs in Python here)
  const unavailable = step.name === 'doublet_detection' && values.flavor === 'doubletdetection' ? 'doubletdetection · needs a Jupyter kernel' : null;
  // blocked by inputs: Neighbors before PCA ran
  let reason = step.name === 'neighbors' && !MOCK_SUMMARY.history.some((h) => h.step === 'PCA') ? 'Needs PCA' : null;
  let tool: string | null = null;
  if (step.name === 'celltypist') {
    // the plugin: Clusters only with majority voting; its own reasons
    params.over_clustering.enabled = params.majority_voting.value === true;
    tool = 'Python · celltypist.annotate';
    if (!String(params.key_added.value ?? '').trim()) reason = 'Column prefix required';
  }
  return { params, unavailable, reason, warning: null, error: null, tool, running: false, actions: {} };
}

// ---------- workflows (sclab.workflows, mock): built-ins, a custom one with repeated steps, a small TOML subset ----------

interface MockSlot {
  step: string;
  id?: string;
  label?: string;
  when?: string;
  defaults?: Record<string, unknown>;
  plot?: Record<string, unknown>;
}
interface MockWorkflow {
  key: string | null;
  /** a plugin's workflow (sclab dev75 Session.workflows()): the plugin's package */
  plugin?: string | null;
  name: string;
  description: string;
  /** the `[plot]` table */
  plot?: Record<string, unknown>;
  steps: MockSlot[];
}

const PIPE = (...names: string[]): MockSlot[] => names.map((step) => ({ step }));
const MOCK_BUILTIN: MockWorkflow[] = [
  { key: 'standard', name: 'Standard', description: 'QC to clustering; with batches, Seurat rPCA integration and metadata transfer',
    steps: [...PIPE('qc', 'preprocess', 'pca'), { step: 'integration', when: 'has_batches', defaults: { flavor: 'rpca' } },
      ...PIPE('neighbors', 'umap', 'cluster'), { step: 'transfer_metadata', when: 'has_batches' }] },
  { key: 'transfer_metadata', name: 'Transfer metadata', description: 'Map labels from a reference sample onto the other samples',
    steps: [...PIPE('qc', 'preprocess', 'pca'), { step: 'integration', when: 'has_batches', defaults: { flavor: 'cca' } },
      { step: 'neighbors', defaults: { group_by_batch: true } }, { step: 'transfer_metadata', when: 'has_batches' }] },
  // a plugin's (sclab dev75 sclab.workflows.register), listed after sclab's
  { key: 'droplet_qc', plugin: 'scbamqc', name: 'Droplet QC', description: 'QC, then keep the cells with enough counts',
    steps: [{ step: 'qc' }, { step: 'filter_rows', id: 'keep_counts', label: 'Keep cells with counts', defaults: { filters: { total_counts: { ge: 1000 } } } }] },
];
/** As if imported earlier: Neighbors and UMAP before and after integration (the second ones need batches: `&batches=1`). */
const MOCK_LAB: MockWorkflow = {
  key: null, name: 'Lab integration', description: 'Neighbors and UMAP before and after integration',
  steps: [...PIPE('qc', 'preprocess', 'pca'),
    { step: 'neighbors', id: 'neighbors_pca', label: 'Neighbors · PCA' },
    { step: 'umap', id: 'umap_pca', label: 'UMAP · PCA' },
    { step: 'integration', when: 'has_batches', defaults: { flavor: 'rpca' } },
    { step: 'neighbors', id: 'neighbors_int', label: 'Neighbors · integrated', when: 'has_batches', defaults: { n_neighbors: 30 } },
    { step: 'umap', id: 'umap_int', label: 'UMAP · integrated', when: 'has_batches' },
    { step: 'cluster', id: 'cluster_int', label: 'Cluster · integrated', when: 'has_batches', defaults: { resolution: 0.8 } }],
};

/** A param whose options come from the data (columns, layers, groups; sclab's _from_data): Save as workflow leaves its
 *  value out, the workflow editor types it as text with this dataset's values as suggestions. */
const fromData = (q: { options?: unknown; default?: unknown }) => isSource(q.options) || isSource(q.default);

/** Slot ids as sclab gives them: the slot's id, else the step's name, then "<step>_2", ... */
function slotIds(w: MockWorkflow): string[] {
  const taken = new Set(w.steps.filter((s) => s.id).map((s) => s.id!));
  return w.steps.map((s) => {
    if (s.id) return s.id;
    let n = 1;
    let id = s.step;
    while (taken.has(id)) id = `${s.step}_${++n}`;
    taken.add(id);
    return id;
  });
}

const tomlValue = (v: unknown): string =>
  typeof v === 'string' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(tomlValue).join(', ')}]` : typeof v === 'object' && v !== null
    ? `{ ${Object.entries(v).map(([k, x]) => `${/^[\w-]+$/.test(k) ? k : JSON.stringify(k)} = ${tomlValue(x)}`).join(', ')} }` : String(v);

function toToml(w: MockWorkflow): string {
  const lines = ['sclab_workflow = 1', `name = ${tomlValue(w.name)}`];
  if (w.description) lines.push(`description = ${tomlValue(w.description)}`);
  if (w.plot && Object.keys(w.plot).length) lines.push('', '[plot]', ...Object.entries(w.plot).map(([k, v]) => `${k} = ${tomlValue(v)}`));
  for (const s of w.steps) {
    lines.push('', '[[steps]]');
    for (const k of ['step', 'id', 'label', 'when', 'defaults', 'plot'] as const) if (s[k] !== undefined) lines.push(`${k} = ${tomlValue(s[k])}`);
  }
  return lines.join('\n') + '\n';
}

const valueError = (message: string) => new BackendError({ type: 'ValueError', message });

/** A params value with a list a saved h5ad's History summarized (sclab: {"__summary__": "list", "len", "sha256"}) in it. */
const hasSummary = (v: unknown): boolean => !!v && typeof v === 'object' && ((v as Record<string, unknown>).__summary__ === 'list' || Object.values(v).some(hasSummary));

/** The TOML subset workflow files use: key = "text" | number | true/false | { inline table }, [[steps]], [plot]. */
function parseToml(text: string): MockWorkflow {
  const top: Record<string, unknown> = {};
  const steps: Record<string, unknown>[] = [];
  const plot: Record<string, unknown> = {};
  let cur: Record<string, unknown> | null = top;
  const value = (raw: string): unknown => {
    const v = raw.trim();
    if (v.startsWith('{')) {
      const inner = v.replace(/^\{|\}$/g, '').trim();
      // the top-level commas only: nested tables and lists keep theirs
      const parts: string[] = [];
      let depth = 0;
      let str = false;
      let at = 0;
      for (let i = 0; i < inner.length; i++) {
        const ch = inner[i];
        if (ch === '"' && inner[i - 1] !== '\\') str = !str;
        else if (!str && (ch === '{' || ch === '[')) depth++;
        else if (!str && (ch === '}' || ch === ']')) depth--;
        else if (!str && !depth && ch === ',') {
          parts.push(inner.slice(at, i));
          at = i + 1;
        }
      }
      if (inner.slice(at).trim()) parts.push(inner.slice(at));
      // a key with a colon is quoted ("obsm:X_umap:0")
      return Object.fromEntries(parts.map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i).trim().replace(/^"(.*)"$/, '$1'), value(kv.slice(i + 1))]; }));
    }
    if (v === 'true' || v === 'false') return v === 'true';
    if (v.startsWith('[')) return JSON.parse(v);
    if (v.startsWith('"')) return JSON.parse(v);
    if (v !== '' && !Number.isNaN(Number(v))) return Number(v);
    throw valueError(`Not a valid TOML file: can't read ${v}`);
  };
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#[^"]*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    if (line === '[[steps]]') steps.push((cur = {}));
    else if (line === '[plot]') cur = plot;
    else {
      const m = /^([\w-]+)\s*=\s*(.+)$/.exec(line);
      if (!m) throw valueError(`Not a valid TOML file: ${line}`);
      if (cur) cur[m[1]] = value(m[2]);
    }
  }
  const unknown = Object.keys(top).filter((k) => !['sclab_workflow', 'name', 'description'].includes(k));
  if (unknown.length) throw valueError(`Unknown keys in workflow: ${unknown.map((k) => `'${k}'`).join(', ')}`);
  if (typeof top.name !== 'string' || !top.name.trim()) throw valueError(`Workflow has errors:\nname: A workflow needs a name`);
  steps.forEach((s, i) => {
    if (typeof s.step !== 'string') throw valueError(`Slot ${i}: a table with a 'step' key`);
  });
  return { key: null, name: top.name, description: String(top.description ?? ''), ...(Object.keys(plot).length ? { plot } : {}), steps: steps as unknown as MockSlot[] };
}

// ---------- workflow editor (mock): drafts as plain data, edits as sclab's Workflow API does them ----------

const draftOf = (w: MockWorkflow): WorkflowDraft => ({
  sclab_workflow: 1,
  name: w.name,
  ...(w.description ? { description: w.description } : {}),
  ...(w.plot ? { plot: { ...w.plot } } : {}),
  steps: w.steps.map((s) => JSON.parse(JSON.stringify(s)) as DraftSlot),
});
const asMock = (d: WorkflowDraft): MockWorkflow => ({ key: null, name: d.name, description: d.description ?? '', ...(d.plot ? { plot: d.plot } : {}), steps: d.steps as MockSlot[] });
const stepLabel = (step: string) => MOCK_STEPS.find((x) => x.name === step)?.label ?? (step === KEEP_DROP_STEP.name ? KEEP_DROP_STEP.label : step);

/** sclab's validate(), roughly: name, conditions, ids, params (type, range), unknown params and missing steps. */
function mockIssues(d: WorkflowDraft): WorkflowIssue[] {
  const out: WorkflowIssue[] = [];
  if (!d.name?.trim()) out.push({ slot: null, field: 'name', level: 'error', message: 'A workflow needs a name' });
  const ids = slotIds(asMock(d));
  d.steps.forEach((s, i) => {
    const err = (field: string, message: string, level: 'error' | 'warning' = 'error') => out.push({ slot: i, field, level, message });
    if (ids.filter((x) => x === ids[i]).length > 1) err('id', `Duplicate slot id '${ids[i]}'`);
    if (s.when && !['has_batches', 'has_counts'].includes(s.when)) err('when', `Unknown condition '${s.when}' (one of has_batches, has_counts)`);
    for (const k of Object.keys(s.plot ?? {})) if (!['data_key', 'color'].includes(k)) err(`plot.${k}`, `Unknown plot control '${k}' · ignored`, 'warning');
    const st = MOCK_STEPS.find((x) => x.name === s.step) ?? (s.step === KEEP_DROP_STEP.name ? KEEP_DROP_STEP : undefined);
    if (!st) return err('step', `Step '${s.step}' not installed`, 'warning');
    for (const [k, v] of Object.entries(s.defaults ?? {})) {
      const q = st.params.find((x) => x.name === k);
      if (!q) err(`defaults.${k}`, `Unknown param '${k}' of '${st.name}' · ignored`, 'warning');
      else if (q.type === 'Int' && !Number.isInteger(v)) err(`defaults.${k}`, 'Must be an integer');
      else if (q.type === 'Float' && typeof v !== 'number') err(`defaults.${k}`, 'Must be a number');
      else if (q.type === 'Bool' && typeof v !== 'boolean') err(`defaults.${k}`, 'Must be true or false');
      else if (typeof v === 'number' && typeof q.min === 'number' && v < q.min) err(`defaults.${k}`, `Must be at least ${q.min}`);
      else if (typeof v === 'number' && typeof q.max === 'number' && v > q.max) err(`defaults.${k}`, `Must be at most ${q.max}`);
    }
  });
  return out;
}
const mockChecked = (d: WorkflowDraft): CheckedDraft => ({ draft: d, issues: mockIssues(d), toml: toToml(asMock(d)) });

function nextLabel(d: WorkflowDraft, base: string) {
  const used = new Set(d.steps.map((s) => (s.label ?? stepLabel(s.step)).toLowerCase()));
  let n = 2;
  while (used.has(`${base} · ${n}`.toLowerCase())) n++;
  return `${base} · ${n}`;
}
function newId(d: WorkflowDraft, step: string) {
  const taken = new Set(slotIds(asMock(d)));
  let n = 1;
  let id = step;
  while (taken.has(id)) id = `${step}_${++n}`;
  return id;
}
function mockEdit(d0: WorkflowDraft, ops: DraftOp[]): WorkflowDraft {
  const d: WorkflowDraft = JSON.parse(JSON.stringify(d0));
  const at = (slot: number | string) => {
    const i = typeof slot === 'number' ? slot : slotIds(asMock(d)).indexOf(slot);
    if (i < 0 || i >= d.steps.length) throw new BackendError({ type: 'KeyError', message: `No slot ${JSON.stringify(slot)}` });
    return i;
  };
  for (const op of ops) {
    if (op.op === 'add') {
      const s: DraftSlot = { step: op.step, id: newId(d, op.step) };
      if (d.steps.some((x) => x.step === op.step)) s.label = nextLabel(d, stepLabel(op.step));
      d.steps.splice(op.index ?? d.steps.length, 0, s);
    } else if (op.op === 'duplicate') {
      const i = at(op.slot);
      const src = d.steps[i];
      const s: DraftSlot = { ...JSON.parse(JSON.stringify(src)), id: newId(d, src.step) };
      s.label = nextLabel(d, (src.label ?? stepLabel(src.step)).replace(/ · \d+$/, ''));
      d.steps.splice(i + 1, 0, s);
    } else if (op.op === 'remove') d.steps.splice(at(op.slot), 1);
    else if (op.op === 'move') {
      const [x] = d.steps.splice(at(op.slot), 1);
      d.steps.splice(op.index, 0, x);
    } else if (op.op === 'set') {
      const s = d.steps[at(op.slot)] as unknown as Record<string, unknown>;
      for (const [k, v] of Object.entries(op.fields)) {
        if (v == null || (typeof v === 'object' && !Object.keys(v as object).length) || v === '') delete s[k];
        else s[k] = v;
      }
    } else if (op.op === 'meta') {
      if (op.name !== undefined) d.name = op.name;
      if (op.description !== undefined) {
        if (op.description) d.description = op.description;
        else delete d.description;
      }
    }
  }
  return d;
}

/** Views stored in the mock file, as if pinned in the notebook: one pinned before PCA, colored by a gene the data lacks,
 *  drawn by jscatter (no zoom); one on an embedding the data lacks (Restore disabled). */
const MOCK_VIEWS = JSON.stringify([
  {
    v: 3, id: 'nb000001', name: 'Sex check', created: '2026-11-30T10:15:42+01:00', source: 'gene',
    controls: { data_key: 'X_pca', n_dimensions: '2D', selected_axes_1: 'X_PCA 1', selected_axes_2: 'X_PCA 2', log_axes_1: false, log_axes_2: false,
      color: 'stage', sizeby: null, marker_size: 1, marker_opacity: 1, aspect_equal: false, enable_hover_info: true, emphasize_values: true,
      plot_width: 0, plot_height: 600, plot_height_auto: true },
    ranges: null, dragmode: 'pan', backend: 'jscatter', history_hash: 'mock-before-pca', n_obs: 18518,
    settings: { marker_px: 4.1 }, gene: { gene: 'XIST', layer: 'counts_log1p', colorscale: 'Oryel' }, web: { history_success: 2 },
  },
  {
    v: 3, id: 'nb000002', name: 'Harmony test', created: '2026-11-30T11:02:10+01:00', source: 'controls',
    controls: { data_key: 'X_pca_harmony', n_dimensions: '2D', selected_axes_1: 'X_PCA_HARMONY 1', selected_axes_2: 'X_PCA_HARMONY 2', log_axes_1: false,
      log_axes_2: false, color: 'stage', sizeby: null, marker_size: 1, marker_opacity: 1, aspect_equal: false, enable_hover_info: true,
      emphasize_values: true, plot_width: 0, plot_height: 600, plot_height_auto: true },
    ranges: null, dragmode: 'pan', backend: 'plotly', history_hash: 'mock-pca', n_obs: 18518, settings: { marker_px: 4.1 }, web: { history_success: 3 },
  },
]);

/** The HVG methods Preprocess starts with (the schema's default): the size check's "Keeps N genes" or "N+" */
function defaultHvgMethods(): number {
  const d = MOCK_STEPS.find((s) => s.name === 'preprocess')?.params.find((q) => q.name === 'hvg_methods')?.default;
  return Array.isArray(d) ? d.length : 1;
}

export class MockBackend implements Backend {
  readonly kind = 'mock' as const;
  readonly label = 'Mock';
  readonly canInterrupt = true;
  private listeners = new Set<(e: BackendEvent) => void>();
  private cancelled = false;
  private used = 0.4 * GB;
  /** bytes allocated now (the worker's mallinfo measure): below `used`, which never shrinks */
  private live = 0.35 * GB;
  /** Subsample ran since the last QC run or open (estimate.pipeline: 1.4 GB) */
  private subsampled = false;
  /** Preprocess's "Keep only HVGs" as the last panel_state set it (sclab keeps the step's values): the pipeline peak halves */
  private hvgSubset = false;
  private name = MOCK_SUMMARY.name;
  private snaps = new Set<string>();
  /** dataset copies left by a switch (snapshot dir "datasets"): id -> what the dataset was */
  private dsSnaps = new Map<string, DatasetSummary>();
  /** and their records (storage/copies.ts) */
  private dsRecords = new Map<string, CopyRecord>();

  /** In place of this origin's storage: the copies above. */
  async storedCopies(): Promise<StoredCopies> {
    const copies = [...this.dsSnaps.keys()].map((id) => {
      const r = this.dsRecords.get(id);
      return { id, name: r?.name ?? null, n_obs: r?.n_obs ?? null, n_vars: r?.n_vars ?? null, bytes: r?.bytes ?? 0.4 * GB, saved_at: r?.saved_at ?? new Date().toISOString(), ...(r?.source ? { source: r.source } : {}) };
    });
    const persisted = (await globalThis.navigator?.storage?.persisted?.().catch(() => null)) ?? null;
    const usage = copies.reduce((a, c) => a + c.bytes, 0);
    // `?quota=low|full` (sessions' storage hints, docs/contracts/sessions.md): 1.8 GB or 0.1 GB left
    const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('quota') : null;
    return { copies, persisted, usage_bytes: usage, quota_bytes: q === 'low' ? usage + 1.8 * GB : q === 'full' ? usage + 0.1 * GB : 8 * GB };
  }
  /** merge inputs read so far (merge.stage), by key */
  private mergeIn = new Map<string, { n_obs: number; n_vars: number; name: string; lin?: LineageRecord | null }>();
  /** a merged dataset's parents' runs that recorded references (citations.list), empty for a dataset opened */
  private citeParents: MockCiteParent[] = [];
  /** after a merge: the mock's History entries from before it (the parent's) are not the merged dataset's */
  private citeFrom = 0;
  /** uns["sclab"]["views"]: a JSON string, as sclab stores it */
  private views = MOCK_VIEWS;
  /** uns["sclab"]["web_example"] (dataset.example): the example dataset the open one is; a file opened has none */
  private example: ExampleMark | null = null;
  /** tests: how long a step's run takes (ms; null: 4 s), and steps whose runs fail */
  runMs: number | null = null;
  failSteps = new Set<string>();
  /** tests: Doublet detection methods whose run fails (StepFailed), the others running */
  failFlavors = new Set<string>();
  /** tests: scDblFinder's Python backend (pyscdblfinder, igraph) is installed; false: it offers scDblFinder-py */
  detPy = true;

  /** Doublet detection's panel as rpc._label_options and sclab give it: the options its method shows, and whether the method
   *  can run here (scrublet and scDblFinder-py install on demand; doubletdetection needs a Jupyter kernel) */
  private detState(st: PanelState): PanelState {
    const flavor = String(st.params.flavor?.value);
    st.params.backend.visible = flavor === 'scDblFinder';
    st.params.n_iters.visible = flavor === 'doubletdetection';
    st.params.layer.enabled = st.params.override_layer.value === true;
    let install: InstallOffer | null = null;
    let unavailable: string | null = null;
    if (flavor === 'scrublet' && !this.installed.has('scrublet')) {
      install = { feature: 'scrublet', label: 'scrublet', bytes: 12_637_394 };
      unavailable = 'Needs scrublet';
    } else if (flavor === 'doubletdetection') unavailable = 'doubletdetection · needs a Jupyter kernel';
    else if (flavor === 'scDblFinder' && !this.detPy && !this.installed.has('scDblFinder-py')) {
      install = { feature: 'scDblFinder-py', label: 'scDblFinder-py', bytes: 1_506_999 };
      unavailable = 'Needs pyscdblfinder';
    }
    return { ...st, unavailable, install, reason: unavailable ?? st.reason, tool: { scrublet: 'Python · scrublet.Scrublet', doubletdetection: 'Python · doubletdetection.BoostClassifier', scDblFinder: 'Python · pyscdblfinder (scDblFinder port)' }[flavor] ?? null };
  }
  /** `?backend=mock&hang=1`: Cancel never lands (like Python stuck in native code), so the job card offers Stop */
  private hang = typeof location !== 'undefined' && new URLSearchParams(location.search).has('hang');
  /** `?backend=mock&xlsxfail=1`: result.xlsx fails after its delay */
  private xlsxFail = typeof location !== 'undefined' && new URLSearchParams(location.search).has('xlsxfail');
  /** `?backend=mock&loadfail=1`: dataset.load (a Zarr opened in view only) fails halfway */
  private loadFail = typeof location !== 'undefined' && new URLSearchParams(location.search).has('loadfail');
  /** a Zarr opened in view only (dataset.view), not loaded yet; and what dataset.load reads (the last inspect's) */
  private lazy = false;
  private lazyBytes = 1.8 * 1e9;

  private summary(): DatasetSummary {
    return this.dev76.summary({ ...MOCK_SUMMARY, name: this.name, lazy: this.lazy, ...(this.lazy ? { load_bytes: this.lazyBytes } : {}), ...this.exprSummary(), ...this.exampleSummary() });
  }
  /** sclab.dataset_info on the synthetic obs (mockDatasetInfo.ts): the Datasets page's Info editor */
  readonly dsInfo = new MockDatasetInfo({
    frame: () => (this.obsFrame ??= mockObs()),
    setObs: (name, values) => {
      const obs = (this.obsFrame ??= mockObs());
      obs.cols = obs.cols.filter((c) => c.name !== name);
      MOCK_SUMMARY.obs = MOCK_SUMMARY.obs.filter((c) => c.name !== name);
      if (!values) return;
      const cats = [...new Set(values.filter((v): v is string | number => v != null).map(String))].sort();
      const at = new Map(cats.map((c, k) => [c, k]));
      obs.cols.push({ name, kind: 'text', dtype: 'category', values, rank: values.map((v) => (v == null ? -1 : (at.get(String(v)) ?? -1))) });
      MOCK_SUMMARY.obs = [...MOCK_SUMMARY.obs, { name, kind: 'categorical', dtype: 'category', n_categories: cats.length }];
    },
    obsm: () => MOCK_SUMMARY.obsm.map((o) => o.key),
  });
  /** sclab dev76: R methods, the counts caveat, results viewers, resources, plot presets (mockDev76.ts) */
  readonly dev76 = new MockDev76({
    history: () => MOCK_SUMMARY.history,
    cancelled: () => this.cancelled,
    hasObsm: (key) => MOCK_SUMMARY.obsm.some((o) => o.key === key),
    table: (path, text) => void this.tables.set(path, text),
  });
  /** The open file's expression facts (mockExpression; layers made by Transform layer join them) and the roles
   *  recorded for it (null: none). `warn`: no X and nothing chosen (the toast). */
  private expr: { info: ExpressionInfo; note: ExpressionNote | null; warn: boolean } | null = null;
  /** The summary's example part (dataset.example's mark), absent when none. */
  private exampleSummary(): Partial<DatasetSummary> {
    return this.example ? { example: { ...this.example } } : {};
  }
  /** The summary's expression part: the note, view only until the roles are set, and the toast. */
  private exprSummary(): Partial<DatasetSummary> {
    const note = this.expr?.note;
    if (!note) return {};
    return { expression: note, ...(note.pending ? { roles_pending: true } : {}), ...(this.expr?.warn ? { open_warnings: [SET_ROLES_FIRST] } : {}) };
  }
  /** An open of `name` with the roles sent (absent: none chosen; no X: view only with the toast). */
  private openExpression(name: string, p: { roles?: LayerRoles; analyze?: string | null }) {
    const info = mockExpression(name);
    if (!info) {
      this.expr = null;
      return;
    }
    const at = { info: { ...info, layers: [...info.layers] }, warn: false };
    if (p.roles !== undefined || p.analyze !== undefined) {
      const roles = { ...(p.roles ?? info.roles) };
      const names = info.layers.map((l) => l.name);
      const analyze = p.analyze !== undefined ? p.analyze : defaultAnalyze(names, roles, info.has_x);
      const note = mockNote(roles, analyze);
      this.expr = { ...at, note: { ...note, open: { roles, analyze, text: note.text } } };
    } else if (Object.keys(info.roles).length && !(info.layers.length === 1 && info.layers[0].name === 'X') && (info.analyze ?? (info.has_x ? 'X' : null)) !== null) {
      // no dialog, nothing recorded: the confident roles (rpc plan; X alone: sclab's way, none)
      const roles = { ...info.roles };
      const analyze = info.analyze ?? 'X';
      const note = mockNote(roles, analyze);
      this.expr = { ...at, note: { ...note, open: { roles, analyze, text: note.text } } };
    } else if (info.has_x) this.expr = { ...at, note: null }; // sclab's way: X as it is
    else this.expr = { ...at, note: mockNote({ ...info.roles }, null), warn: true };
  }
  private rolesPending(): boolean {
    return !!this.expr?.note?.pending;
  }
  /** No Raw counts layer: the steps that need counts say so (rpc's reason, linked to the steps). */
  private noCounts(): boolean {
    return !!this.expr?.note && !this.expr.note.pending && !this.expr.note.counts_layer;
  }
  /** The matrices and their roles now (any other mock file: X log-normalized, a counts layer). */
  private matrices(): { info: ExpressionInfo; roles: LayerRoles } {
    const info = this.expr?.info ?? PLAIN;
    return { info, roles: { ...(this.expr?.note?.roles ?? info.roles) } };
  }
  /** What a test sets to see the CellTypist plugin's reasons: `missing` (celltypist not installed: its reason links to
   *  Settings → Packages, which lists the command), `reason` (a panel_state reason of its own). */
  pluginState: { missing?: boolean; reason?: string } = {};
  /** `?backend=mock&batches=1`: the data has a batch column (workflow slots with when = "has_batches" join the row) */
  private batches = typeof location !== 'undefined' && new URLSearchParams(location.search).get('batches') === '1';
  /** `?backend=mock&afterqc=near`: size check after QC (HANDOFF mock switch "After QC: fits | near limit"). fits
   *  (default): the rest of the pipeline peaks at about 1.6 GB, no notice. near: QC leaves 82,140 cells, peak about
   *  3.4 GB, so the notice shows on the QC panel and the next step's (and Doublet detection is over the limit).
   *  stillnear: as near, but Subsample leaves the peak at 3.1 GB, so the notice comes back with the new numbers. */
  private afterQc: 'fits' | 'near' | 'stillnear' = (() => {
    const v = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('afterqc') : null;
    return v === 'near' || v === 'stillnear' ? v : 'fits';
  })();
  private wf: MockWorkflow = MOCK_BUILTIN[0];
  /** Keep / Drop slots' edited values (sclab dev75: panel_state params kept per slot), by slot id */
  private kdEdits = new Map<string, Record<string, unknown>>();
  /** imported workflows (kept for the session), seeded with one that repeats steps */
  private custom: MockWorkflow[] = [MOCK_LAB];
  /** the last defaults per state key (a step's own values, or a further slot's) and param, see mockPanel */
  private panelMemory = new Map<string, Map<string, unknown>>();
  /** "Match on" values the gene list steps hold (sent, or a replayed entry's), by step or slot */
  private matchHeld = new Map<string, { value: string | null }>();

  private holds(when?: string) {
    return !when || (when === 'has_batches' ? this.batches : when === 'has_counts');
  }

  private wfInfo(w: MockWorkflow) {
    return { key: w.key, plugin: w.plugin ?? null, name: w.name, description: w.description, n_steps: w.steps.filter((s) => this.holds(s.when)).length, toml: toToml(w), plot: { ...(w.plot ?? {}) } };
  }

  /** The plot a run of `step` asked for (sclab dev75 StepResult.plot): its slot's `plot` (`slot`, else its first slot
   *  whose condition holds; Keep / Drop without a slot: none), null if empty. sclab also merges in what the step itself
   *  requests (QC's metadata view): the mock's steps request nothing. */
  private runPlot(step: string, slot?: string | null): Record<string, unknown> | null {
    const slots = this.slotsOf(step);
    const found = slot ? slots.find((x) => x.id === slot) : step === KEEP_DROP_STEP.name ? undefined : slots.find((x) => this.holds(x.s.when));
    const plot = found?.s.plot;
    return plot && Object.keys(plot).length ? { ...plot } : null;
  }

  /** The workflow's slots of a step (in order) with their ids. */
  private slotsOf(step: string) {
    const ids = slotIds(this.wf);
    return this.wf.steps.flatMap((s, index) => (s.step === step ? [{ s, id: ids[index], index }] : []));
  }

  /** `step`'s slots as steps.list carries them */
  private slotInfos(step: StepSchema) {
    return this.slotsOf(step.name).map(({ s, id, index }) => ({
      id, index, label: s.label ?? step.label, when: s.when ?? null, active: this.holds(s.when), defaults: { ...(s.defaults ?? {}) }, plot: { ...(s.plot ?? {}) },
    }));
  }

  private stepsList(): StepSchema[] {
    // Doublet detection needs scrublet, installed on demand (12 MB) unless already installed
    // (as sclab: the step is there whichever methods are installed; each method's panel says whether it can run)
    const known = MOCK_STEPS.map((st) => (st.name === 'doublet_detection' ? { ...st, sub: [{ ...COMBINE_STEP, slots: this.slotInfos(COMBINE_STEP) }] } : st));
    const keepDrop = this.slotsOf(KEEP_DROP_STEP.name).length ? [KEEP_DROP_STEP] : [];
    const missing = [...new Set(this.wf.steps.map((s) => s.step))]
      .filter((n) => !MOCK_STEPS.some((st) => st.name === n) && n !== KEEP_DROP_STEP.name)
      .map((n) => STEP({ name: n, label: n, short_label: n, order: 999, category: 'processing', available: false, unavailable: 'Not installed' }));
    const out = [...known, ...keepDrop, ...missing].map((st) => ({
      ...st,
      slots: this.slotInfos(st),
    }));
    return out.sort((a, b) => (a.slots[0]?.index ?? 1e9) - (b.slots[0]?.index ?? 1e9));
  }

  /** The key the host sent last that names no workflow here (rpc `_host_workflow`: Standard instead); workflow.list's
   *  `missing`. A test sets `mock.wfGone` to a built-in's key to see one of the mock's own go missing; in the browser,
   *  `?backend=mock&wfgone=droplet_qc` (a plugin's workflow chosen before, its plugin not in this backend). */
  private wfMissing: string | null = null;
  wfGone: string | null = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('wfgone') : null;

  /** The workflow the host sends on open and restore (a built-in's key or TOML; not added to the custom list). A key
   *  of no workflow here (a plugin's, picked where it is installed): Standard, the key noted as missing. */
  private useWorkflow(ref: string | null | undefined) {
    this.wfMissing = null;
    const key = ref && !/[\n=]/.test(ref) ? ref : null;
    if (key && (key === this.wfGone || !MOCK_BUILTIN.some((b) => b.key === key || b.name.toLowerCase() === key.toLowerCase()))) {
      this.wfMissing = key;
      ref = null;
    }
    if (ref) this.setWorkflow(/[\n=]/.test(ref) ? { toml: ref, keep: false } : { key: ref });
    else {
      this.wf = MOCK_BUILTIN[0];
      this.kdEdits.clear();
    }
  }

  /** `keep`: a TOML joins the custom workflows (not an edited built-in, nor when re-applied after a restore). */
  private setWorkflow(p: { key?: string | null; toml?: string; keep?: boolean }) {
    let w: MockWorkflow | undefined;
    if (p.toml != null) {
      w = parseToml(p.toml);
      const parsed = w;
      if (p.keep !== false && !MOCK_BUILTIN.some((b) => b.name === parsed.name))
        this.custom = [...this.custom.filter((c) => c.name !== parsed.name), parsed];
    } else {
      w = MOCK_BUILTIN.find((b) => b.key === p.key);
      if (!w) throw new BackendError({ type: 'KeyError', message: `No built-in workflow '${p.key}'` });
    }
    const warnings: string[] = [];
    for (const s of w.steps) {
      const st = MOCK_STEPS.find((x) => x.name === s.step) ?? (s.step === KEEP_DROP_STEP.name ? KEEP_DROP_STEP : undefined);
      if (!st) {
        warnings.push(`Step '${s.step}' not installed`);
        continue;
      }
      for (const k of Object.keys(s.defaults ?? {}))
        if (!st.params.some((q) => q.name === k)) warnings.push(`${s.label ?? st.label} · unknown param '${k}' of '${st.name}' · ignored`);
    }
    this.wf = w;
    this.kdEdits.clear(); // sclab's set_workflow forgets the Keep / Drop slots' edits
    return warnings;
  }
  /** tests: how long a gene_table.* call takes */
  gffMs = 30;
  /** features installed with packages.install (lost on Stop, like the Python process) */
  private installed = new Set<string>();
  /** DE results by uns key (web-side registry, kind "de") */
  private results = new Map<string, { info: ResultInfo; rows: Map<string, (string | number | null)[][]> }>();

  /** Attach Metadata's tables (table.upload), by path: their text */
  private tables = new Map<string, string>();
  /** local files staged (dataset.stage), by path; the content key read from the open file (its signature, mockLineage) */
  private stagedFiles = new Map<string, Blob>();
  private contentKey = '';
  /** the open dataset's lineage record (sclab's uns["sclab"]["lineage"]; mockLineage), and the browser copies' */
  private lin: LineageRecord | null = null;
  private dsLin = new Map<string, LineageRecord | null>();
  /** `?backend=mock&stored=7`: that many browser copies already in storage (the start page's Stored in this browser,
   *  the Datasets page's Stored section; docs/contracts/start-page.md), opened on the days before today */
  readonly seeded = this.seedCopies(typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('stored')) || 0 : 0);
  /** Reading a browser copy (snapshot.restore, dir datasets) fails halfway this many more times (tests; `?loadfail=1`:
   *  always) */
  restoreFails = 0;
  /** `?savefail=room|folder`: writing a browser copy fails for room or the folder's access */
  saveFail = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('savefail') : null;

  /** `n` browser copies with their records, as an earlier visit left them (synthetic names and shapes). */
  seedCopies(n: number): number {
    const names = ['pbmc-12k', 'lung-fibroblasts', 'bladder-atlas', 'retina-dev', 'gut-organoid', 'liver-sn', 'tcell-stim', 'kidney-podocytes', 'heart-atlas', 'skin-wound', 'brain-organoid', 'marrow-cd34'];
    const day = 86_400_000;
    const now = Date.now();
    for (let i = 0; i < Math.min(n, 48); i++) {
      const name = i < names.length ? names[i] : `dataset-${i + 1}`;
      const id = `ds-seed-${i + 1}`;
      const n_obs = MOCK_N_OBS - i * 1_237;
      const n_vars = MOCK_SUMMARY.n_vars - i * 211;
      const bytes = 120e6 + i * 85e6;
      this.dsSnaps.set(id, { ...MOCK_SUMMARY, name, n_obs, n_vars });
      this.dsLin.set(id, null);
      this.dsRecords.set(id, { ...makeRecord(id, { name, n_obs, n_vars, source: { kind: 'file', label: `${name}.h5ad` } }, bytes), saved_at: new Date(now - (i + 1) * day).toISOString() });
    }
    return Math.min(n, 48);
  }
  private content = (): ML.MockContent => ({ key: this.contentKey, n_obs: MOCK_SUMMARY.n_obs, n_vars: MOCK_SUMMARY.n_vars, history: MOCK_SUMMARY.history });

  /** read_adata's record of a raw file: its sha256 (a picked file's bytes; else the source's name), its name. `sign`
   *  false: a lazy open of a large file (sclab_web.lineage.sign_lazy), not signed until loaded and refreshed. */
  private async mintLoad(file: Blob | undefined, name: string, sign = true) {
    const sha = file ? await sha256File(file) : new Sha256().update(new TextEncoder().encode(name)).hex();
    this.lin = ML.onLoad(this.content(), { sha, name, size: file?.size ?? null }, sign);
  }

  private async readContentKey(file: Blob | undefined) {
    let head = '';
    try {
      head = file ? await file.slice(0, 200).text() : '';
    } catch {
      head = '';
    }
    const m = /^#mock-content:([^\n]*)/.exec(head);
    this.contentKey = m ? m[1].replace(/ raw$/, '') : '';
    // a keyed file holds its own History: none (raw) or the file's
    if (m) MOCK_SUMMARY.history.splice(0, MOCK_SUMMARY.history.length, ...(/ raw$/.test(m[1]) ? [] : (JSON.parse(JSON.stringify(BASE_HISTORY)) as HistoryEntry[])));
  }
  /** obs columns Attach Metadata added: their categories (dropped on open) */
  private attached = new Map<string, string[]>();

  /** A table as the mock reads it: header and rows (.csv by commas, .tsv/.txt by tabs). Throws the reason. */
  private readTable(path: string): { columns: string[]; rows: string[][] } {
    const text = this.tables.get(path);
    if (text === undefined) throw valueError('No such file or directory');
    if (!/\.(csv|tsv|txt)$/i.test(path)) throw valueError(/\.xlsx$/i.test(path) ? 'Needs openpyxl' : 'use a .csv, .tsv, .txt, .xlsx, .csv.gz, .tsv.gz, .txt.gz file');
    const sep = /\.csv$/i.test(path) ? ',' : '\t';
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) throw valueError('No columns to parse from file');
    const columns = lines[0].split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    return { columns, rows: lines.slice(1).map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''))) };
  }

  /** table.preview on the mock: the real header and row count; synthetic match counts (the barcode-like key column
   *  matches all cells but 44; a dataset key column matches all; another column with repeats can't be matched). */
  private preview(p: ParamsOf<'table.preview'>): TablePreview {
    const t = this.readTable(p.path);
    const target = p.target === 'var' ? 'var' : 'obs';
    const total = target === 'obs' ? MOCK_SUMMARY.n_obs : MOCK_SUMMARY.n_vars;
    const valueLike = (j: number) => t.rows.slice(0, 20).some((r) => /^[ACGT]{8,}(-\d+)?$/.test(r[j] ?? ''));
    const nameLike = (c: string) => /^(barcodes?|cell_?(id|barcode)s?|cells?|index|obs_names|gene_?(id|name)s?|genes?|var_names)$/i.test(c);
    const barcodeLike = (c: string, j: number) => valueLike(j) || nameLike(c);
    const guess = t.columns.find((_, j) => valueLike(j)) ?? t.columns.find(nameLike) ?? t.columns[0];
    const on = p.on && t.columns.includes(p.on) ? p.on : guess;
    const j = t.columns.indexOf(on);
    const vals = t.rows.map((r) => r[j] ?? '');
    const dup = [...new Set(vals.filter((v, i) => vals.indexOf(v) !== i))];
    const out = { name: p.path.split('/').pop() ?? p.path, columns: t.columns, n_rows: t.rows.length, on,
      noun: target === 'obs' ? 'cells' : 'genes', total } as const;
    if (dup.length)
      return { ...out, matched: null, problem: `${dup.length} keys appear more than once in table column '${on}': ${dup.slice(0, 5).map((d) => `'${d}'`).join(', ')}${dup.length > 5 ? ', ...' : ''}` };
    return { ...out, matched: p.key ? total : barcodeLike(on, j) ? Math.max(0, total - 44) : 0, problem: null };
  }

  /** The Attach Metadata and Gene Expression panels as rpc's _adapt_panel leaves them. */
  private adaptMock(step: string, panel: PanelState, values: Record<string, unknown> = {}): PanelState {
    const ps = panel.params;
    if (step === GP) {
      // sclab dev42's Cells: a text or categorical obs column (none: all cells) and its categories (sorted; not set:
      // all; a caller's list: those offered); Order's embedding: an obsm key (none: the path's)
      const cols = this.gpColumns();
      // the options are listed here: mockPanel's "not found" (from the schema's empty options) doesn't apply
      for (const k of ['cells_key', 'order_rep', 'order_fit_key', 'root_key']) if (ps[k]) delete ps[k].reason;
      const key = typeof values.cells_key === 'string' && values.cells_key ? values.cells_key : null;
      const col = key ? cols.find((c) => c.name === key) : undefined;
      ps.cells_key = { ...ps.cells_key, options: [['', null], ...cols.map((c): [string, unknown] => [c.name, c.name])], value: col ? key : null,
        ...(key && !col ? { reason: `Subset by '${key}' not found` } : {}) };
      const offered = col ? [...new Set(col.values.filter((v) => v != null).map(String))].sort() : [];
      const given = Array.isArray(values.cells_values) ? values.cells_values.map(String) : [];
      ps.cells_values = { ...ps.cells_values, options: offered.map((v): [string, unknown] => [v, v]),
        value: 'cells_values' in values ? offered.filter((v) => given.includes(v)) : offered };
      ps.order_rep = { ...ps.order_rep, options: [['', null], ...MOCK_SUMMARY.obsm.map((o): [string, unknown] => [o.key, o.key])],
        value: typeof values.order_rep === 'string' ? values.order_rep : null };
      ps.order_dims = { ...ps.order_dims, value: Array.isArray(values.order_dims) ? values.order_dims : null };
      // Principal curve's fit subset (unset: all categories) and Open's Start at (none by default)
      for (const prefix of ['order_fit', 'root']) {
        const fk = typeof values[`${prefix}_key`] === 'string' && values[`${prefix}_key`] ? (values[`${prefix}_key`] as string) : null;
        const fc = fk ? cols.find((c) => c.name === fk) : undefined;
        if (ps[`${prefix}_key`]) ps[`${prefix}_key`] = { ...ps[`${prefix}_key`], options: [['', null], ...cols.map((c): [string, unknown] => [c.name, c.name])], value: fk };
        const fo = fc ? [...new Set(fc.values.filter((v) => v != null).map(String))].sort() : [];
        const fg = Array.isArray(values[`${prefix}_values`]) ? (values[`${prefix}_values`] as unknown[]).map(String) : null;
        if (ps[`${prefix}_values`])
          ps[`${prefix}_values`] = { ...ps[`${prefix}_values`], options: fo.map((v): [string, unknown] => [v, v]), value: fg ? fo.filter((v) => fg.includes(v)) : prefix === 'root' ? [] : fo };
      }
      return panel;
    }
    if (step === 'gene_expression') {
      const layers: [string, unknown][] = [[`X (${MOCK_SUMMARY.x_name})`, 'X'], ...MOCK_SUMMARY.layers.map((l): [string, unknown] => [l, l])];
      // sclab dev32: X before Preprocess, then the log-normalized layer
      const pre = MOCK_SUMMARY.history.some((h) => h.step === 'Preprocess' && h.status !== 'failed');
      const lay = values.layer;
      const known = lay == null || layers.some(([, v]) => v === lay);
      ps.layer = { ...ps.layer, options: layers, value: known ? (lay ?? (pre ? 'counts_log1p' : 'X')) : null, ...(known ? {} : { reason: `Layer '${String(lay)}' not found` }) };
      const num = MOCK_SUMMARY.obs.filter((c) => c.kind === 'numeric').map((c): [string, unknown] => [c.name, c.name]);
      ps.time_key = { ...ps.time_key, options: [['(none)', null], ...num], value: values.time_key ?? null };
      const reason = ps.gene_input.value ? null : 'Choose a gene';
      return { ...panel, reason, tool: '' };
    }
    if (step === ROLES_STEP) return this.rolesPanel(panel, values);
    // view only until the layer roles are set (rpc's reason for every step but Layer roles)
    if (this.rolesPending()) return { ...panel, reason: SET_ROLES_FIRST };
    if (step === TRANSFORM_STEP) return this.transformPanel(panel, values);
    // the CellTypist plugin's reasons that depend on the environment or the data (set by a test: see pluginState)
    if (step === 'celltypist' && (this.pluginState.missing || this.pluginState.reason)) {
      return this.pluginState.missing
        ? { ...panel, unavailable: 'Needs celltypist · install it in Settings → Packages', needs: ['celltypist'] }
        : { ...panel, reason: this.pluginState.reason ?? null };
    }
    // the steps that need counts while there is no Raw counts layer (rpc's reason, after sclab's own)
    if (NEEDS_COUNTS_STEPS.has(step) && this.noCounts()) return { ...panel, reason: NEEDS_COUNTS };
    if (step === GENE_INFO_STEP) {
      // a GFF / GTF (sclab reads it with read_gene_annotation): its genes as a table (mockGeneAliases)
      const path = String(values.path ?? '');
      let text = this.tables.get(path);
      if (text !== undefined && /\.(gff3?|gtf)(\.gz)?$/i.test(path)) {
        try {
          const g = readGeneInfoMock(fileNameOf(path), text);
          text = [['gene_id', ...g.columns].join('\t'), ...[...g.rows.values()].map((r) => ['gene_id', ...g.columns].map((c) => r[c] ?? '').join('\t'))].join('\n');
          return geneInfoPanel(panel, { ...values, path: `${path}.tsv` }, text, this.vf());
        } catch {
          // as a table: its error
        }
      }
      return geneInfoPanel(panel, values, text, this.vf());
    }
    if (step !== 'attach_metadata') return panel;
    const path = String(values.path ?? '');
    const target = values.target === 'var' ? 'var' : 'obs';
    ps.target = { ...ps.target, options: [['cells (obs)', 'obs'], ['genes (var)', 'var']] };
    let t: { columns: string[] } | null = null;
    try {
      t = path ? this.readTable(path) : null;
    } catch {
      t = null;
    }
    const on = t && typeof values.on === 'string' && t.columns.includes(values.on) ? values.on : (t?.columns[0] ?? null);
    const others = (t?.columns ?? []).filter((c) => c !== on);
    const keys = target === 'obs' ? MOCK_SUMMARY.obs.filter((c) => c.kind !== 'numeric').map((c) => c.name) : ['gene_ids'];
    ps.on = { ...ps.on, label: 'Key column', options: [['', null], ...(t?.columns ?? []).map((c): [string, unknown] => [c, c])], value: on };
    ps.key = { ...ps.key, options: [[`${target}_names (index)`, null], ...keys.map((c): [string, unknown] => [c, c])], value: values.key ?? null };
    ps.columns = { ...ps.columns, options: others.map((c): [string, unknown] => [c, c]), value: Array.isArray(values.columns) ? values.columns.filter((c) => others.includes(String(c))) : others };
    let reason: string | null = null;
    if (!t) reason = 'Choose a table file';
    else if (on && this.preview({ path, on, key: (values.key as string) ?? null, target }).problem) reason = 'Choose another key column';
    else if (!(ps.columns.value as unknown[]).length) reason = "Choose the 'Columns' to add";
    return { ...panel, reason, tool: 'Python · sclab.preprocess.add_metadata' };
  }

  /** The Layer roles panel as rpc gives it: the roles (the recorded ones, or the caller's), Analyze with (X and the
   *  layers whose role qualifies; Decide later only while none does), the matrices with their kinds. */
  private rolesPanel(panel: PanelState, values: Record<string, unknown>): PanelState {
    const ps = panel.params;
    const { info, roles: cur } = this.matrices();
    const names = info.layers.map((l) => l.name);
    const roles = (values.roles && typeof values.roles === 'object' ? { ...(values.roles as LayerRoles) } : cur) as LayerRoles;
    const opts: [string, unknown][] = [
      ...(info.has_x ? [['X', 'X'] as [string, unknown]] : []),
      ...names.filter((n) => n !== 'X' && (roles[n] === 'counts' || roles[n] === 'lognorm')).map((n): [string, unknown] => [n, n]),
    ];
    if (!opts.length) opts.push(['Decide later', null]);
    const want = typeof values.analyze === 'string' ? values.analyze : (this.expr?.note?.analyze ?? null);
    const analyze = keepAnalyze(names, roles, info.has_x, want);
    ps.roles = { ...ps.roles, value: roles };
    ps.analyze = { ...ps.analyze, options: opts, value: analyze };
    delete ps.roles.reason;
    delete ps.analyze.reason;
    const counts = Object.keys(roles).filter((k) => roles[k] === 'counts');
    const reason = counts.length > 1 ? 'Only one matrix can be Raw counts' : null;
    const rec = this.expr?.note?.roles ?? {};
    const matrices = info.layers.map(({ name, kind, label, raw, hint, conflict, negative }) => ({
      name,
      kind,
      label,
      ...(raw ? { raw } : {}),
      ...(negative !== undefined ? { negative } : {}),
      ...(name in rec ? {} : { ...(hint ? { hint } : {}), ...(conflict ? { conflict } : {}) }),
    }));
    return { ...panel, reason, tool: 'Python · anndata', layer_roles: { matrices, pending: this.rolesPending(), has_x: info.has_x, recorded: !!this.expr?.note, ...(info.raw_other ? { raw_other: info.raw_other } : {}) } };
  }

  /** The Transform layer panel as rpc gives it: Source (each matrix with its role), Operation (Rebuild counts off unless
   *  the source is reversible), the options of the operation, the new name and role prefilled, the notes. */
  private transformPanel(panel: PanelState, values: Record<string, unknown>): PanelState {
    const ps = panel.params;
    const { info, roles } = this.matrices();
    const layers = info.layers;
    const sources = layers.filter((l) => !l.raw).map((l): [string, unknown] => [roles[l.name] ? `${l.name} · ${ROLE_LABELS[roles[l.name]]}` : l.name, l.name]);
    const src = layers.find((l) => l.name === values.source) ?? layers.find((l) => l.kind === 'lognorm_reversible') ?? layers[0];
    const reversible = src.kind === 'lognorm_reversible';
    const ops: [string, unknown][] = [['Rebuild counts', 'rebuild'], ['Normalize + log1p', 'normalize'], ['Scale', 'scale'], ['Copy', 'copy']];
    const want = typeof values.operation === 'string' ? values.operation : reversible ? 'rebuild' : roles[src.name] === 'counts' ? 'normalize' : 'copy';
    const op = want === 'rebuild' && !reversible ? 'copy' : want;
    const partial = op === 'rebuild' && src.n_exact != null && src.n_cells != null && src.n_exact < src.n_cells;
    const nameDefault = op === 'rebuild' ? 'counts' : op === 'normalize' ? 'lognorm' : op === 'scale' ? 'scaled' : `${src.name}_copy`;
    const name = typeof values.new_name === 'string' ? values.new_name : nameDefault;
    const roleDefault: LayerRole = op === 'rebuild' ? 'counts' : op === 'normalize' ? 'lognorm' : op === 'scale' ? 'scaled' : (roles[src.name] ?? 'ignore');
    const role = typeof values.role === 'string' ? (values.role as LayerRole) : roleDefault;
    ps.source = { ...ps.source, options: sources, value: src.name };
    ps.operation = { ...ps.operation, options: ops, value: op };
    ps.keep_exact = { ...ps.keep_exact, visible: partial, ...(partial ? { label: `Keep only the ${src.n_exact!.toLocaleString('en-US')} exact cells` } : {}) };
    ps.target_sum = { ...ps.target_sum, visible: op === 'normalize' };
    ps.zero_center = { ...ps.zero_center, visible: op === 'scale' };
    ps.clip = { ...ps.clip, visible: op === 'scale' };
    ps.new_name = { ...ps.new_name, value: name };
    ps.role = { ...ps.role, options: (Object.keys(ROLE_LABELS) as LayerRole[]).map((r): [string, unknown] => [ROLE_LABELS[r], r]), value: role };
    for (const k of ['source', 'operation', 'role']) delete ps[k].reason;
    const trimmed = name.trim();
    const reason = !trimmed ? NAME_REQUIRED : !LAYER_NAME.test(trimmed) ? NAME_CHARS : trimmed === 'X' || layers.some((l) => l.name === trimmed) ? NAME_USED : null;
    const transform = {
      exact_note: op === 'rebuild' && src.n_exact != null && src.n_cells != null ? exactNote(src.n_exact, src.n_cells) : null,
      source_note: op === 'normalize' && roles[src.name] !== 'counts' ? SOURCE_NOT_COUNTS : null,
      adds: 'Adds about 320\u00a0MB',
      rebuild_reason: reversible ? null : NEEDS_REVERSIBLE,
    };
    return { ...panel, reason, tool: 'Python · numpy', transform };
  }

  /** Layer roles' run: the new roles and Analyze with, recorded as rpc records them (the open choice kept). */
  private rolesRun(params: Record<string, unknown>): Record<string, unknown> {
    const { info } = this.matrices();
    const roles = { ...(params.roles as LayerRoles) };
    const analyze = typeof params.analyze === 'string' ? params.analyze : null;
    const note = mockNote(roles, analyze, this.expr?.note?.open);
    this.expr = { info, note, warn: false };
    return { roles, analyze, raw_counts: note.counts_layer, counts_from_x: false, x_kept: null };
  }

  /** Transform layer's run: the new layer joins the matrices with its role (one Raw counts: the other goes to Ignore),
   *  Analyze with this layer; recorded as rpc records it (a rebuild's exact cells). */
  private transformRun(params: Record<string, unknown>): Record<string, unknown> {
    const { info, roles } = this.matrices();
    const src = info.layers.find((l) => l.name === params.source)!;
    const op = String(params.operation);
    const name = String(params.new_name).trim();
    const kind = OP_KIND[op] ?? { kind: src.kind, label: src.label };
    const role = params.role as LayerRole;
    if (role === 'counts') for (const k of Object.keys(roles)) if (roles[k] === 'counts') roles[k] = 'ignore';
    roles[name] = role;
    const layers = [...info.layers, { name, ...kind }];
    const analyze = params.analyze === true ? name : (this.expr?.note?.analyze ?? 'X');
    const note = mockNote(roles, analyze, this.expr?.note?.open);
    this.expr = { info: { ...info, layers }, note, warn: false };
    const out: Record<string, unknown> = { ...params, new_name: name };
    if (op === 'rebuild' && src.n_exact != null) out.n_exact = src.n_exact;
    return out;
  }

  /** Attach Metadata's run on the mock: the table's columns join obs (a column of numbers as numbers, as pandas reads it;
   *  the rest as categories), the cells' values cycling the table's rows (44 cells without one). Returns the names added
   *  that look like categories (sclab's `looks_categorical`: StepResult.looks_categorical). */
  private attach(values: Record<string, unknown>): string[] {
    const t = this.readTable(String(values.path));
    if (values.target === 'var') return [];
    const obs = (this.obsFrame ??= mockObs());
    const looks: string[] = [];
    for (const name of (values.columns as string[]) ?? []) {
      const j = t.columns.indexOf(name);
      let col = name;
      for (let i = 1; !values.overwrite && MOCK_SUMMARY.obs.some((c) => c.name === col); i++) col = `${name}_${i}`;
      const cells = obs.index.map((_, i): Cell => (i < 44 || !t.rows.length ? null : (t.rows[i % t.rows.length][j] ?? null)));
      const given = cells.filter((v): v is string => v !== null && v !== '');
      if (given.length && given.every((v) => /^-?\d+(\.\d+)?$/.test(v))) {
        // numbers: int (whole) or float, "" missing
        const whole = given.every((v) => /^-?\d+$/.test(v));
        obs.cols = obs.cols.filter((c) => c.name !== col);
        obs.cols.push({ name: col, kind: 'number', dtype: whole ? 'Int64' : 'float64', values: cells.map((v) => (v === null || v === '' ? null : Number(v))) });
        MOCK_SUMMARY.obs = [...MOCK_SUMMARY.obs.filter((c) => c.name !== col), { name: col, kind: 'numeric', dtype: whole ? 'Int64' : 'float64' }];
        this.attached.set(col, []);
        if (looksCategorical([...new Set(given.map(Number))])) looks.push(col);
        continue;
      }
      const cats = [...new Set(cells.filter((v): v is string => v !== null && v !== ''))].sort();
      const at = new Map(cats.map((c, k) => [c, k]));
      obs.cols = obs.cols.filter((c) => c.name !== col);
      obs.cols.push({ name: col, kind: 'text', dtype: 'category', values: cells.map((v) => (v === '' ? null : v)), rank: cells.map((v) => (v === null ? -1 : (at.get(String(v)) ?? -1))) });
      MOCK_SUMMARY.obs = [...MOCK_SUMMARY.obs.filter((c) => c.name !== col), { name: col, kind: 'categorical', dtype: 'category', n_categories: cats.length }];
      this.attached.set(col, cats);
    }
    return looks;
  }

  /** Attach gene info's run (mockGeneInfo): the var columns written; the recorded params */
  private attachGeneInfo(values: Record<string, unknown>): Record<string, unknown> {
    const text = this.tables.get(String(values.path));
    if (text === undefined) throw valueError('No such file or directory');
    const v = this.vf();
    const path = String(values.path);
    if (values.aliases || values.genes || values.genome || /\.(gff3?|gtf)(\.gz)?$|\.genes\.tsv(\.gz)?$/i.test(path)) {
      // sclab dev114's attach_gene_info with aliases / genes / genome (mockGeneAliases)
      const prov = (values.provenance as { aliases?: { source?: string; n?: number } } | undefined)?.aliases;
      const at = values.aliases ? this.tables.get(String(values.aliases)) : null;
      if (values.aliases && at === undefined) {
        throw valueError(`The gene alias table '${prov?.source ?? String(values.aliases)}' (${prov?.n ?? 0} rows) cannot be read: FileNotFoundError: No such file or directory`);
      }
      let sum: Record<string, unknown>;
      try {
        sum = attachAliases(v as never, { name: fileNameOf(path), text }, at != null ? { name: fileNameOf(String(values.aliases)), text: at } : null, {
          genes: values.genes || null,
          genome: (values.genome as string | null | undefined) || null,
          key: (values.key as string | null | undefined) || null,
          byTag: tagsGiven(MOCK_SUMMARY.history),
          columns: values.columns as string[] | undefined,
          id_column: (values.id_column as string | null | undefined) ?? null,
          on_conflict: String(values.on_conflict ?? 'replace'),
          alignment_release: (values.alignment_release as string | null | undefined) ?? null,
          inplace: true,
        });
      } catch (e) {
        throw valueError(e instanceof Error ? e.message : String(e));
      }
      if (!sum.matched) {
        if (!values.genome) throw valueError(NO_MATCH);
        const skipped = Number(sum.n_conflict ?? 0);
        throw valueError(`No genes match the ids of ${fileNameOf(path)}: check 'Match on' and 'ID column'${skipped ? ` (${skipped.toLocaleString('en-US')} of its genes are tagged with another genome)` : ''}`);
      }
      MOCK_SUMMARY.var_columns = v.cols.map((c) => c.name);
      this.geneInfoDirty = true;
      const { n_tagged: _t, n_conflict: _c, n_selected: _s, selected_by: _b, ...rest } = sum; // sclab records them in the provenance only
      return { ...values, ...rest, strip_version: false };
    }
    const out = geneInfoRun(values, text, v as never);
    MOCK_SUMMARY.var_columns = v.cols.map((c) => c.name);
    this.geneInfoDirty = true;
    return out;
  }
  /** var columns Attach gene info added (dropped on open) */
  private geneInfoDirty = false;
  /** History holds a split's entries (dropped on open) */
  private splitDirty = false;

  /** genomes.detect_prefixes on the mock's var names (mockSplitGenomes) */
  private detectPrefixes(p: { registry?: unknown; reference?: string | null }) {
    const user = p.registry ? readGenomesDoc(p.registry) : null;
    const reg = user ? mergeGenomes(user, PRESETS) : PRESETS;
    const v = this.vf();
    const column = v.cols.find((c) => c.name === 'genome');
    const reference = user?.references?.find((r) => r.id === p.reference)?.components.map((c) => c.genome) ?? [];
    const rows = detectPrefixes(v.index.map(String), reg, column ? column.values.map((x) => (x == null ? null : String(x))) : null, reference);
    return { rows, ...(rows.length ? splitPreview(v as never, rows, reg, this.lastSplitParams()) : {}) };
  }

  private lastSplitParams() {
    return MOCK_SUMMARY.history.findLast((e) => isSplit(e.step) && (e.status ?? 'success') === 'success')?.params ?? null;
  }

  /** sclab.gene_sets.match_key: of a gene list, the column most of it matches; without one, var gene_id when it and
   *  gene_genome came with the file or a split */
  private matchKey(genes?: string[]): string | null {
    const split = !!splitKind(MOCK_SUMMARY);
    return genes ? bestKey(this.vf(), genes, split) : split ? GENE_ID_COL : null;
  }

  /** gene_sets.match: of `var_names` (a gene table's), else of the dataset's genes, on var[key], the step's "Match on"
   *  (absent: the column the list matches most; the names returned stay var_names) */
  private matchSets(p: { genes: string[]; var_names?: string[] | null; by_gene_id?: boolean; key?: string | null }) {
    if (p.var_names) return matchGenes(p.genes, p.var_names);
    const f = this.vf();
    const index = f.index.map(String);
    const chosen = p.by_gene_id === false ? null : p.key === undefined ? this.matchKey(p.genes) : p.key;
    const key = chosen && f.cols.some((c) => c.name === chosen) ? chosen : null;
    const ids = key ? f.cols.find((c) => c.name === key)!.values.map((x, i) => (x == null ? index[i] : String(x))) : index;
    const r = matchGenes(p.genes, ids);
    const hit = new Set(r.matched);
    return { matched: index.filter((_, i) => hit.has(ids[i])), unmatched: r.unmatched, ...(key ? { key } : {}) };
  }

  /** A gene list step's run: {gene_key, n_listed, n_matched}; ValueError when none of its genes is found */
  private matchStep(step: string, params: Record<string, unknown>, own: string) {
    const values = this.staged.resolve(params) ?? {};
    if (MATCH_PARAM in values) this.matchHeld.set(own, { value: values[MATCH_PARAM] as string | null });
    const r = matchRun(this.vf(), step, values, this.matchHeld.get(own), !!splitKind(MOCK_SUMMARY));
    const none = noMatch(this.vf(), step, values, r.key, 1 + matchColumns(this.vf()).length);
    if (none) throw valueError(none);
    return { gene_key: r.key, n_listed: r.n_listed, n_matched: r.n_matched };
  }

  /** the step split_genomes (mockSplitGenomes): var gene_id and gene_genome, and the History entry */
  private splitStep(params: SplitParams): HistoryEntry {
    const v = this.vf();
    let recorded: Record<string, unknown>;
    try {
      const user = params.registry ? readGenomesDoc(params.registry) : null;
      recorded = splitRun(v as never, params, user ? mergeGenomes(user, PRESETS) : PRESETS, this.lastSplitParams());
    } catch (e) {
      throw valueError(e instanceof Error ? e.message : String(e));
    }
    MOCK_SUMMARY.var_columns = v.cols.map((c) => c.name);
    this.geneInfoDirty = true;
    this.splitDirty = true;
    const shape: [number, number] = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
    const entry: HistoryEntry = { step: SPLIT_STEP_TITLE, params: recorded, status: 'success', time: new Date().toISOString(), shape_before: shape, shape_after: shape };
    MOCK_SUMMARY.history.push(entry);
    return entry;
  }

  /** prefixes=…&split=1&attached=1: the dataset as if split, with gene info attached (History) */
  private openPrefixes() {
    const layout = mockGeneLayout.prefixes;
    if (!layout) return;
    if (layout.split) {
      const rows = this.detectPrefixes({}).rows;
      const prefixes: Record<string, string | null> = {};
      for (const r of rows) {
        const named = suggestion(PRESETS, r)?.genome;
        if (named) prefixes[r.prefix] = genomeCodes(named)[0] || named.id;
        else if (r.prefix) prefixes[r.prefix] = null;
        else prefixes[''] = 'extra';
      }
      const column = rows.find((r) => r.column)?.column;
      if (rows.some((r) => r.needs_split)) this.splitStep({ prefixes, ...(column ? { genome_column: column } : {}) });
    }
    if (layout.attached) {
      const shape: [number, number] = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
      MOCK_SUMMARY.history.push({ step: GENE_INFO_TITLE, params: { genome: 'GRCh38', ...(layout.split ? { key: 'gene_id' } : {}) }, status: 'success', time: new Date().toISOString(), shape_before: shape, shape_after: shape });
      this.splitDirty = true;
    }
  }

  /** synthetic adata.obs / adata.var, built on first use */
  private obsFrame: MockFrame | null = null;
  /** gene_sets.stage (docs/contracts/enrichment.md) */
  private staged = new MockStaged();
  private varFrame: MockFrame | null = null;
  private varIds = false;
  private varNames = true;
  private varAliases = false;
  private varPrefixes: MockPrefixLayout | null = null;
  /** adata.var, built on first use (again after setMockGeneLayout switched the layout) */
  private vf(): MockFrame {
    if (!this.varFrame || this.varIds !== mockGeneLayout.ids || this.varNames !== mockGeneLayout.names || this.varAliases !== mockGeneLayout.aliases || this.varPrefixes !== mockGeneLayout.prefixes) {
      this.varFrame = mockVar();
      this.varIds = mockGeneLayout.ids;
      this.varNames = mockGeneLayout.names;
      this.varAliases = mockGeneLayout.aliases;
      this.varPrefixes = mockGeneLayout.prefixes;
    }
    return this.varFrame;
  }
  /** uns["sclab"]["gene_labels"] (var.label_save): the Genes table's Names from / Descriptions from; null: auto */
  private geneLabelChoice: { names: string | null; descs: string | null } | null = null;
  private plotFrame: MockPlot | null = null;
  private gp = new MockPseudotime();

  /** A synthetic DE result: 8 clusters vs rest, 2,000 genes each, deterministic. */
  /** the DE results (Enrichment's de_key), oldest first */
  private deList(): { key: string; group_key: string | null; groups: string[] }[] {
    return [...this.results.values()].filter((r) => r.info.kind === 'de').map((r) => ({ key: r.info.key, group_key: (r.info.params.group_key as string | undefined) ?? null, groups: r.info.groups }));
  }

  /** Gene Set Scores' run: its % columns in obs (gene_set_columns), the History params' `columns`, the toast */
  private geneSetScores(params: Record<string, unknown>, entry: HistoryEntry): string {
    const obs = (this.obsFrame ??= mockObs());
    // sclab dev126: empty genome columns are skipped, and one an earlier run wrote is removed
    const skips = genomeSkips(this.vf(), params, (entry.params?.gene_key ?? null) as string | null)?.skipped ?? [];
    const r = gsRun(params, new Set(MOCK_SUMMARY.obs.map((o) => o.name)), skips);
    const stored = { ...(MOCK_SUMMARY.gene_set_columns ?? {}) };
    const stale = new Set(r.empty.filter((c) => c in stored));
    for (const col of stale) delete stored[col];
    obs.cols = obs.cols.filter((c) => !stale.has(c.name));
    MOCK_SUMMARY.obs = MOCK_SUMMARY.obs.filter((c) => !stale.has(c.name));
    for (const col of Object.keys(r.columns)) {
      obs.cols = obs.cols.filter((c) => c.name !== col);
      obs.cols.push({ name: col, kind: 'number', dtype: 'float32', values: pctValues(obs.index.length, col) });
      MOCK_SUMMARY.obs = [...MOCK_SUMMARY.obs.filter((c) => c.name !== col), { name: col, kind: 'numeric', dtype: 'float32' }];
    }
    MOCK_SUMMARY.gene_set_columns = { ...stored, ...r.columns };
    this.framesDirty = true;
    // sclab dev97: the gene tables by reference ({source, n, sha}), gene_table_sources not recorded
    entry.params = { ...Object.fromEntries(Object.entries(recordTables(entry.params ?? {})).filter(([k]) => k !== 'registry')), columns: r.columns, skipped: r.skipped };
    return r.done;
  }

  /** QC's gene set filters after the QC run (rpc: filter_rows {column: {le: v}}, an entry of its own): the cells kept
   *  in the same share as the synthetic frame's; refused when none would be left; the toast counts the whole run's */
  private qcFilterRun(filters: Record<string, number>, nObs0: number): string {
    const obs = (this.obsFrame ??= mockObs());
    const cols = Object.fromEntries(obs.cols.filter((c) => c.name in filters).map((c) => [c.name, c.values as (number | null)[]]));
    const kept = keptByFilters(obs.index.length, cols, filters).filter(Boolean).length;
    if (!kept) throw valueError(QC_NO_CELLS);
    const before: [number, number] = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
    MOCK_SUMMARY.n_obs = Math.max(1, Math.round((MOCK_SUMMARY.n_obs * kept) / obs.index.length));
    const f = Object.fromEntries(Object.entries(filters).map(([c, v]) => [c, { le: v }]));
    MOCK_SUMMARY.history.push({ step: 'Filter rows', params: { filters: f }, status: 'success', time: new Date().toISOString(), shape_before: before, shape_after: [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars] });
    const n = nObs0 - MOCK_SUMMARY.n_obs;
    return `QC · ${n.toLocaleString('en-US')} ${n === 1 ? 'cell' : 'cells'} removed`;
  }

  private addDE(historyId: number, groupKey: string, name = '') {
    // like sclab: differential_expression[_<name>], numbered when taken; labelled with the name (rpc _de_label)
    const base = name ? `differential_expression_${name}` : 'differential_expression';
    const taken = [...this.results.keys()].filter((k) => k.startsWith(base)).length;
    const key = taken ? `${base}_${taken + 1}` : base;
    const label = (name || `DE · ${groupKey} · wilcoxon`) + (taken ? ` · ${taken + 1}` : '');
    const genes = mockGeneLayout.ids
      ? this.vf().index.slice(0, 2000)
      : Array.from({ length: 2000 }, (_, i) => MOCK_GENES[i % MOCK_GENES.length] + (i < MOCK_GENES.length ? '' : `-${Math.floor(i / MOCK_GENES.length)}`));
    const groups = Array.from({ length: 8 }, (_, g) => `${g}_vs_rest`);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const rows = new Map<string, (string | number | null)[][]>();
    // contrasts 2 and 5 are weak: fewer genes pass a strict adj. p (the dot plot's "3 of 5 genes pass" note)
    const weak: Record<number, number> = { 2: 0.25, 5: 0.2 };
    for (const [gi, g] of groups.entries()) {
      const list = genes.map((gene) => {
        const score = (rnd() - 0.5) * 30 * rnd() ** 3 * (weak[gi] ?? 1);
        const lfc = score / 4 + (rnd() - 0.5) * 0.5;
        const p = Math.min(1, Math.exp(-Math.abs(score) * 2.5) * (0.5 + rnd()));
        const pctC = rnd();
        return [gene, +lfc.toFixed(3), +score.toFixed(3), p, Math.min(1, p * 40), +(rnd() * 3).toFixed(3), +(rnd() * 3).toFixed(3), +pctC.toFixed(3), +(pctC * rnd()).toFixed(3)];
      });
      list.sort((a, b) => (b[2] as number) - (a[2] as number)); // by score, like cell-level methods
      rows.set(g, list);
    }
    const info: ResultInfo = {
      key, kind: 'de', name: label, history_id: historyId, time: new Date().toISOString(),
      params: { method: 'wilcoxon', group_key: groupKey, condition_group: groups.map((g) => g.split('_vs_')[0]), reference_group: 'rest', layer: 'counts_normt_log1p' },
      groups: [...groups, '8_vs_rest'], skipped: [{ group: '8_vs_rest', reason: 'too few cells' }], identities: [], n_rows: groups.length * genes.length,
      columns: DE_COLS.map((n) => ({ name: n, kind: n === 'gene' ? 'gene' : 'number' })),
    };
    this.results.set(key, { info, rows });
  }

  /** result.dotplot on the mock data: per group of an obs column, each gene's mean and fraction of nonzero cells from
   *  mockGene; a gene up in a contrast (logFC > 0) is raised in that contrast's group, so the top genes read as markers. */
  private dotplot(p: ParamsOf<'result.dotplot'>): ResultOf<'result.dotplot'> {
    const r = this.results.get(p.key);
    if (!r) throw new BackendError({ type: 'KeyError', message: `No result '${p.key}'` });
    const obs = (this.obsFrame ??= mockObs());
    const pl = (this.plotFrame ??= mockPlot(obs));
    const gcol = String(r.info.params.group_key ?? 'leiden');
    const groupby = p.groupby || gcol;
    const col = obs.cols.find((c) => c.name === groupby);
    const info = MOCK_SUMMARY.obs.find((c) => c.name === groupby);
    if (!col || !info) throw new BackendError({ type: 'LookupError', message: `column '${groupby}' missing` });
    const cats = this.attached.get(info.name) ?? this.catsOf.get(info.name) ?? (info.kind === 'bool' ? ['False', 'True'] : info.name === 'stage' ? STAGES : info.kind === 'categorical' ? Array.from({ length: info.n_categories ?? 0 }, (_, j) => String(j)) : [...new Set(col.values.map(String))].sort());
    const at = new Map(cats.map((c, j) => [c, j]));
    const code = Int32Array.from(col.values, (v) => (v === null ? -1 : (at.get(String(v)) ?? -1)));
    const size = cats.map(() => 0);
    for (const c of code) if (c >= 0) size[c]++;
    const used = cats.flatMap((_, j) => (size[j] ? [j] : []));

    let genes: string[] = [];
    let bands: ResultOf<'result.dotplot'>['bands'] = null;
    const missing: string[] = [];
    const short: { label: string; found: number; wanted: number }[] = [];
    if (p.genes) {
      const names = new Map<string, string>();
      for (const g of [...this.vf().index, ...(r.rows.values().next().value ?? []).map((x) => String(x[0]))]) names.set(g.toLowerCase(), g);
      for (const g of p.genes) {
        const hit = names.get(g.toLowerCase());
        if (!hit) missing.push(g);
        else if (!genes.includes(hit)) genes.push(hit);
      }
    } else {
      const blocks: { label: string; start: number; end: number }[] = [];
      const n = p.top ?? 3;
      for (const [c, rows] of r.rows) {
        // as result.table: only the genes that pass the cut-off (a null padj never does), in the table's order
        const up = rows.filter((x) => (x[1] as number) > 0);
        const picked = (p.max_padj != null ? up.filter((x) => x[4] != null && (x[4] as number) <= p.max_padj!) : up).slice(0, n).map((x) => String(x[0]));
        if (p.max_padj != null && picked.length < Math.min(n, up.length)) short.push({ label: c.split('_vs_')[0], found: picked.length, wanted: n });
        blocks.push({ label: c.split('_vs_')[0], start: genes.length, end: genes.length + picked.length });
        genes.push(...picked);
      }
      if (groupby === gcol) bands = blocks;
      else genes = [...new Set(genes)];
    }

    const ng = used.length;
    const mean = new Float32Array(genes.length * ng);
    const fraction = new Float32Array(genes.length * ng);
    const done = new Map<string, number>();
    genes.forEach((g, i) => {
      const prev = done.get(g);
      if (prev !== undefined) {
        mean.copyWithin(i * ng, prev * ng, prev * ng + ng);
        fraction.copyWithin(i * ng, prev * ng, prev * ng + ng);
        return;
      }
      done.set(g, i);
      const v = mockGene(pl, g);
      const sum = cats.map(() => 0);
      const nz = cats.map(() => 0);
      for (let k = 0; k < v.length; k++) {
        if (code[k] < 0) continue;
        sum[code[k]] += v[k];
        if (v[k] !== 0) nz[code[k]]++;
      }
      used.forEach((j, q) => {
        let m = sum[j] / size[j];
        let f = nz[j] / size[j];
        if (groupby === gcol) {
          // the result's own groups: low background, raised where the table says the gene is up
          const row = r.rows.get(`${cats[j]}_vs_rest`)?.find((x) => x[0] === g);
          const up = row ? Math.max(0, row[1] as number) : 0;
          m = 0.4 * m + 0.6 * up;
          f = Math.min(0.97, 0.3 * f + 0.2 * up);
        }
        mean[i * ng + q] = m;
        fraction[i * ng + q] = f;
      });
    });
    return {
      genes, bands, groupby, groups: used.map((j) => cats[j]), n_cells: used.map((j) => size[j]), mean, fraction,
      layer: String(r.info.params.layer ?? 'X'), values: String(r.info.params.method ?? '').startsWith('pseudobulk') ? 'log2cpm' : 'layer', missing, short,
    };
  }

  /** estimate.pipeline: the active slots after QC, Preprocess the peak. Peak about 1.6 GB (fits), 3.4 GB (near, 82,140
   *  cells), 1.4 GB after Subsample to 20,000 cells (3.1 GB with afterqc=stillnear) (HANDOFF mock values). */
  private pipelineEstimate(): PipelineEstimate {
    const n = MOCK_SUMMARY.n_obs;
    const big = this.afterQc !== 'fits' && n > MOCK_N_OBS;
    // Keep only HVGs: the peak about halves (3.4 -> 1.7 GB)
    const peak = (this.subsampled ? (this.afterQc === 'stillnear' ? 3.1 : 1.4) : big ? 3.4 : 1.6) * GB * (this.hvgSubset ? 0.5 : 1);
    const heap = this.live;
    const ids = slotIds(this.wf);
    const qc = this.wf.steps.findIndex((s) => s.step === 'qc');
    const share: Record<string, number> = { preprocess: 1, pca: 0.08, neighbors: 0.06, umap: 0.15, cluster: 0.2, integration: 0.5 };
    const steps = this.wf.steps
      .map((s, i) => ({ s, i }))
      .filter(({ s, i }) => i > qc && this.holds(s.when))
      .map(({ s, i }) => {
        const st = MOCK_STEPS.find((x) => x.name === s.step);
        const extra = share[s.step] != null ? Math.round((peak - heap) * share[s.step]) : null;
        return {
          step: s.step, slot: ids[i], label: s.label ?? st?.label ?? s.step, memory_bytes: extra, seconds_hint: extra == null ? null : Math.round(n / 2000),
          basis: extra == null ? 'no model' : `~ ${(extra / 1e9).toFixed(2)} GB: mock`, projected: s.step === 'umap' || s.step === 'cluster',
        };
      });
    const top = steps.reduce<(typeof steps)[number] | null>((a, b) => (b.memory_bytes != null && (!a || b.memory_bytes > a.memory_bytes!) ? b : a), null);
    return {
      after: 'qc', n_obs: n, steps, heap_bytes: heap,
      peak_extra_bytes: top?.memory_bytes ?? null, peak_step: top?.label ?? null, peak_bytes: top ? heap + top.memory_bytes! : null,
    };
  }

  /** Guided Pseudotime's Cells columns: the categorical and text obs columns (sclab's ObsColumns). */
  private gpColumns(): MockFrame['cols'] {
    const kinds = new Map(MOCK_SUMMARY.obs.map((o) => [o.name, o.kind]));
    return (this.obsFrame ??= mockObs()).cols.filter((c) => kinds.get(c.name) === 'categorical' || kinds.get(c.name) === 'text');
  }

  /** Cells' mask (cells_key one of cells_values, and the cells cells_selection picks; null: all cells). */
  private gpCells(params: { cells_key?: unknown; cells_values?: unknown; cells_selection?: unknown }): boolean[] | null {
    const key = typeof params.cells_key === 'string' && params.cells_key ? params.cells_key : null;
    const sel = this.gpSel(params.cells_selection);
    if (!key && !sel) return null;
    let mask: boolean[] | null = null;
    if (key) {
      const col = this.gpColumns().find((c) => c.name === key);
      if (!col) throw new BackendError({ type: 'LookupError', message: `Subset by '${key}' not found` });
      const keep = new Set(Array.isArray(params.cells_values) ? params.cells_values.map(String) : col.values.map(String));
      mask = col.values.map((v) => v != null && keep.has(String(v)));
    }
    if (sel) mask = Array.from(sel, (b, i) => !!b && (mask ? mask[i] : true));
    if (!mask!.some(Boolean)) throw valueError('No cells selected');
    return mask;
  }

  /** The cells a Guided Pseudotime selection param picks (sclab dev53's selection_mask; null: none given). */
  private gpSel(p: unknown): Uint8Array | null {
    if (!p || typeof p !== 'object') return null;
    const q = p as { filters?: Record<string, unknown>; shape?: unknown; mask?: unknown; not?: unknown };
    if (!(q.filters && Object.keys(q.filters).length) && !q.shape && !q.mask && q.not == null) return null;
    return this.selMask(q as never);
  }

  /** sclab's reasons about the Guided Pseudotime selections (Cells first, then Principal curve's fit subset): a
   *  missing column or selection, a stale mask, no cells, too few cells to fit (null: none). */
  private gpSelReason(panel: PanelState): { cells: string | null; fit: string | null } {
    const ps = panel.params;
    const val = (k: string) => ps[k]?.value;
    const why = (e: unknown) => (e instanceof BackendError ? e.message : String(e));
    let cells: boolean[] | null;
    try {
      cells = this.gpCells({ cells_key: val('cells_key'), cells_values: val('cells_values'), cells_selection: val('cells_selection') });
    } catch (e) {
      return { cells: why(e), fit: null };
    }
    const principal = val('order_method') === 'Auto' && val('order_auto') === 'Principal curve';
    if (!principal) return { cells: null, fit: null };
    let fit: Uint8Array | null;
    try {
      fit = this.gpSel(val('order_fit_selection'));
    } catch (e) {
      return { cells: null, fit: why(e) };
    }
    if (!fit) return { cells: null, fit: null };
    let n = 0;
    for (let i = 0; i < fit.length; i++) if (fit[i] && (!cells || cells[i])) n++;
    return { cells: null, fit: n < 10 ? `Principal curve needs 10+ cells in the fit subset (got ${n})` : null };
  }

  /** Guided Pseudotime's run: obs[key] (and key_path_residue) and obsm[key_path] in the mock dataset. */
  /** The open dataset's History for citations.list: a merged one's starts with its merge entry (the mock keeps the
   *  parent's entries in MOCK_SUMMARY.history; the runs after the merge follow them). */
  private citeHistory(): HistoryEntry[] {
    if (!this.citeParents.length) return MOCK_SUMMARY.history;
    return [{ step: 'merge', params: {} }, ...MOCK_SUMMARY.history.slice(this.citeFrom)];
  }

  private addPseudotime(params: Record<string, unknown>) {
    const pl = (this.plotFrame ??= mockPlot((this.obsFrame ??= mockObs())));
    const { key, t, width } = this.gp.run(pl, params, this.totalCounts(), this.gpCells(params));
    this.setObsNumbers(key, t);
    this.setObsNumbers(`${key}_path_residue`, t.map((v) => (Number.isFinite(v) ? Math.abs(Math.sin(v * 40)) * 0.3 : NaN)));
    if (!MOCK_SUMMARY.obsm.some((o) => o.key === `${key}_path`)) MOCK_SUMMARY.obsm.push({ key: `${key}_path`, width });
  }

  /** obs total_counts per cell (0 without it). */
  private totalCounts(): number[] {
    const obs = (this.obsFrame ??= mockObs());
    const col = obs.cols.find((c) => c.name === 'total_counts');
    return col ? col.values.map((v) => Number(v) || 0) : new Array(obs.index.length).fill(0);
  }

  /** A numeric obs column (NaN: missing), added or replaced. */
  private setObsNumbers(name: string, v: Float32Array) {
    const obs = (this.obsFrame ??= mockObs());
    const col = { name, kind: 'number' as const, dtype: 'float64', values: Array.from(v, (a) => (Number.isFinite(a) ? +a.toFixed(4) : null)) };
    const at = obs.cols.findIndex((c) => c.name === name);
    if (at >= 0) obs.cols[at] = col;
    else obs.cols.push(col);
    if (!MOCK_SUMMARY.obs.some((o) => o.name === name)) MOCK_SUMMARY.obs.push({ name, kind: 'numeric', dtype: 'float64' });
  }

  // ---------- selection (sclab filter_rows / apply_label, selection.count / selection.store) ----------

  /** stored masks (selection.store), by id */
  private masks = new Map<string, Uint8Array>();
  /** categories of columns Label changed or made (new ones are dropped on the next open, as the frames) */
  private catsOf = new Map<string, string[]>();
  private labelCols = new Set<string>();
  /** Keep / Drop or Label changed the synthetic frames: the next open builds them again */
  private framesDirty = false;

  // ---------- Doublet Detection's Combine calls (sclab's hidden step combine_doublets) ----------

  /** the methods with a `{method}_label` column, in the order they ran */
  private dblRan: string[] = [];
  /** the last combine's rule and methods (sclab: uns["doublet"]["params"]) */
  private dblCombined: { rule: string; methods: string[] } | null = null;

  private dblFrame() {
    return (this.obsFrame ??= mockObs());
  }

  /** An obs column of the synthetic frame, made or replaced (dropped again on the next open). */
  private dblColumn(name: string, info: { kind: 'categorical' | 'numeric'; dtype: string }, values: Cell[]) {
    const obs = this.dblFrame();
    const col = obs.cols.find((c) => c.name === name);
    if (col) col.values = values;
    else obs.cols.push({ name, kind: info.kind === 'numeric' ? 'number' : 'text', dtype: info.dtype, values });
    if (!MOCK_SUMMARY.obs.some((o) => o.name === name)) {
      MOCK_SUMMARY.obs = [...MOCK_SUMMARY.obs, info.kind === 'numeric' ? { name, kind: 'numeric', dtype: info.dtype } : { name, kind: 'categorical', dtype: info.dtype, n_categories: 2 }];
    }
    if (info.kind === 'categorical') this.catsOf.set(name, ['singlet', 'doublet']);
    this.labelCols.add(name);
    this.framesDirty = true;
  }

  /** The calls of a method: about 4% of the cells (another cells per method). */
  private dblCalls(method: string): Cell[] {
    const rnd = mockRandom(101 + DOUBLET_METHODS.indexOf(method as never));
    return this.dblFrame().index.map(() => (rnd() < 0.04 ? 'doublet' : 'singlet'));
  }

  /** A CellTypist run (the plugin): <prefix>_label (categorical), _conf (numeric), _majority with majority voting. */
  private celltypist(params: Record<string, unknown>): Record<string, unknown> {
    const key = String(params.key_added || 'celltypist');
    const rnd = mockRandom(211);
    const labels = this.dblFrame().index.map(() => CT_TYPES[Math.floor(rnd() * CT_TYPES.length)]);
    const cat = (name: string, values: Cell[]) => {
      this.dblColumn(name, { kind: 'categorical', dtype: 'category' }, values);
      this.catsOf.set(name, CT_TYPES);
      MOCK_SUMMARY.obs = MOCK_SUMMARY.obs.map((o) => (o.name === name ? { ...o, n_categories: CT_TYPES.length } : o));
    };
    cat(`${key}_label`, labels);
    this.dblColumn(`${key}_conf`, { kind: 'numeric', dtype: 'float64' }, labels.map(() => Math.round(rnd() * 1000) / 1000));
    if (params.majority_voting) cat(`${key}_majority`, labels);
    return params.majority_voting ? params : { ...params, over_clustering: null };
  }

  /** A detection run: its calls are in obs, and sclab combines after it (the current rule, every method run). */
  private detected(method: string) {
    if (!this.dblRan.includes(method)) this.dblRan.push(method);
    this.dblColumn(`${method}_label`, { kind: 'categorical', dtype: 'category' }, this.dblCalls(method));
    const methods = this.dblRan.filter((m) => !this.dblCombined || this.dblCombined.methods.includes(m) || m === method);
    this.combine(this.dblCombined?.rule ?? 'any', methods);
    const entry = this.combineEntry(this.dblCombined!);
    MOCK_SUMMARY.history.push(entry);
  }

  private combineEntry(c: { rule: string; methods: string[] }): HistoryEntry {
    const n: [number, number] = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
    return { step: COMBINE_STEP.description, params: { rule: c.rule, methods: c.methods }, status: 'success', shape_before: n, shape_after: n };
  }

  /** combine_doublets' columns: doublet_n_calls and doublet_label */
  private combine(rule: string, methods: string[]) {
    const cols = methods.map((m) => this.dblFrame().cols.find((c) => c.name === `${m}_label`)!.values);
    const n = this.dblFrame().index.length;
    const calls = Array.from({ length: n }, (_, i) => cols.filter((v) => v[i] === 'doublet').length);
    const yes = (k: number) => (rule === 'any' ? k >= 1 : rule === 'majority' ? 2 * k > methods.length : k === methods.length);
    this.dblColumn('doublet_n_calls', { kind: 'numeric', dtype: 'int64' }, calls);
    this.dblColumn('doublet_label', { kind: 'categorical', dtype: 'category' }, calls.map((k) => (yes(k) ? 'doublet' : 'singlet')));
    this.dblCombined = { rule, methods };
  }

  /** sclab's CombineDoublets.validate */
  private combineReason(methods: string[]): string | null {
    if (!this.dblRan.length) return 'Run a detection method first';
    if (!methods.length) return 'Choose at least one method';
    const missing = methods.filter((m) => !this.dblRan.includes(m));
    return missing.length ? `No doublet calls for ${missing.join(', ')}` : null;
  }

  /** panel_state of combine_doublets: the rule, the methods with calls (all selected unless the caller chose), Drop doublets
   *  and the rpc's `n_doublets` / `combined` */
  private combinePanel(q: Record<string, unknown>): PanelState {
    const ran = [...this.dblRan];
    const methods = Array.isArray(q.methods) ? (q.methods as string[]) : ran;
    const rule = typeof q.rule === 'string' ? q.rule : (this.dblCombined?.rule ?? 'any');
    const reason = this.combineReason(methods);
    const col = this.dblCombined ? this.dblFrame().cols.find((c) => c.name === 'doublet_label') : undefined;
    const n = col ? col.values.filter((v) => v === 'doublet').length : 0;
    const on = ran.length > 0;
    return {
      params: {
        rule: { value: rule, visible: true, enabled: on, options: DOUBLET_RULES.map((r): [string, unknown] => [r, r]) },
        methods: { value: methods, visible: true, enabled: on, options: ran.map((m): [string, unknown] => [m, m]) },
      },
      unavailable: null,
      reason,
      warning: null,
      error: null,
      tool: null,
      running: false,
      actions: { drop_doublets: { enabled: on && n > 0, tooltip: n ? `Remove the ${n} cells called doublet` : "No doublets: no 'doublet_label' column yet or no cell is called one" } },
      n_doublets: n,
      combined: this.dblCombined,
      needs: [],
      install: null,
    };
  }

  /** step.run combine_doublets */
  private async combineRun(q: Record<string, unknown>, opts?: CallOptions) {
    const rule = typeof q.rule === 'string' ? q.rule : 'any';
    const methods = Array.isArray(q.methods) ? (q.methods as string[]) : [...this.dblRan];
    const reason = this.combineReason(methods);
    if (reason) throw valueError(reason);
    if (!(DOUBLET_RULES as readonly string[]).includes(rule)) throw valueError(`Unknown rule: '${rule}', expected one of ${DOUBLET_RULES.join(', ')}`);
    await this.work(this.hang ? 20000 : 300, 'Running Combine doublet calls', opts);
    this.combine(rule, methods);
    const entry = this.combineEntry({ rule, methods });
    MOCK_SUMMARY.history.push(entry);
    return { summary: { ...MOCK_SUMMARY, name: this.name }, entry };
  }

  /** the next open: back to the file's cells and columns */
  private resetSelectionEdits() {
    this.dsInfo.reset();
    mockEnrichmentReset(); // another dataset: no Enrichment results
    // Gene Set Scores' columns (mockGeneSetSteps.ts)
    const gsc = MOCK_SUMMARY.gene_set_columns;
    if (gsc) {
      MOCK_SUMMARY.obs = MOCK_SUMMARY.obs.filter((c) => !(c.name in gsc));
      delete MOCK_SUMMARY.gene_set_columns;
      this.framesDirty = true;
    }
    // a split's (and prefixes=…) History entries
    if (this.splitDirty) {
      MOCK_SUMMARY.history.splice(0, MOCK_SUMMARY.history.length, ...(JSON.parse(JSON.stringify(BASE_HISTORY)) as HistoryEntry[]));
      this.splitDirty = false;
    }
    if (this.geneInfoDirty) {
      MOCK_SUMMARY.var_columns = [...BASE_VAR];
      this.varFrame = null;
      this.geneInfoDirty = false;
    }
    if (this.columns.dirty) {
      MOCK_SUMMARY.obs = JSON.parse(JSON.stringify(BASE_OBS));
      MOCK_SUMMARY.var_columns = [...BASE_VAR];
      this.varFrame = null;
      this.framesDirty = true;
    }
    this.columns.reset();
    if (this.obsmDirty) {
      MOCK_SUMMARY.obsm = BASE_OBSM.map((o) => ({ ...o }));
      this.obsmDirty = false;
    }
    if (this.framesDirty) {
      this.obsFrame = null;
      this.plotFrame = null;
    }
    MOCK_SUMMARY.obs = MOCK_SUMMARY.obs.filter((c) => !this.labelCols.has(c.name));
    this.labelCols.clear();
    this.catsOf.clear();
    this.dblRan = [];
    this.dblCombined = null;
    this.masks.clear();
    this.framesDirty = false;
  }

  /** genes.by_group / genes.trend on the synthetic data (mockGenes.ts: sclab's numbers on arrays). A gene, layer or column
   *  that is not there is a "miss" result, as the real backend answers. */
  private genes(method: 'genes.by_group' | 'genes.trend', p: any): unknown {
    const obs = (this.obsFrame ??= mockObs());
    const pl = (this.plotFrame ??= mockPlot(obs));
    const miss = (reason: string, message: string, why: string | null, extra: object = {}) => ({ state: 'miss', reason, message, why, ...extra });
    const byGroup = method === 'genes.by_group';
    const colName: string = byGroup ? p.groupby : p.x_key;
    const info = MOCK_SUMMARY.obs.find((o) => o.name === colName);
    const col = obs.cols.find((o) => o.name === colName);
    const key = byGroup ? { groupby: colName } : { x_key: colName };
    if (!info || !col) return miss('column', `column '${colName}' missing`, null, key);
    // Split by (sclab 0.5.0.dev62 split_by): a second categorical column
    const sName: string | null = byGroup && p.split_by ? p.split_by : null;
    const sInfo = sName ? MOCK_SUMMARY.obs.find((o) => o.name === sName) : null;
    const sCol = sName ? obs.cols.find((o) => o.name === sName) : null;
    if (sName && (!sInfo || !sCol)) return miss('column', `column '${sName}' missing`, null, { groupby: sName });
    if (sInfo && sInfo.kind === 'numeric') return miss('not_categorical', `'${sName}' is not categories`, `it holds ${sInfo.dtype.startsWith('int') ? 'integer' : 'floating'} values`, { groupby: sName });
    if (byGroup && info.kind === 'numeric') return miss('not_categorical', `'${colName}' is not categories`, `it holds ${info.dtype.startsWith('int') ? 'integer' : 'floating'} values`, key);
    if (!byGroup && info.kind !== 'numeric') return miss('not_numeric', `'${colName}' is not a number`, null, key);
    const layer: string = p.layer ?? 'counts_log1p';
    const label: string = layer === 'X' ? (MOCK_SUMMARY.x_name as string) : layer;
    if (!this.vf().index.includes(p.gene)) return miss('gene', `${p.gene} not in the data`, null, { gene: p.gene, layer, layer_label: label, hvg_only: false, ...key });
    if (layer !== 'X' && !MOCK_SUMMARY.layers.includes(layer)) return miss('layer', `layer '${layer}' missing`, null, { gene: p.gene, layer, layer_label: label, ...key });
    if (this.lazy && layer === 'counts') throw new BackendError({ type: 'LookupError', message: `${LOAD_FIRST} · counts can't be read in view only` });
    let v = mockGene(pl, p.gene);
    if (layer === 'counts') v = v.map((a) => Math.round(Math.expm1(a)));
    else if (layer === 'X') {
      const m = v.reduce((a, b) => a + b, 0) / v.length;
      const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1;
      v = v.map((a) => (a - m) / sd);
    }
    let keep: Uint8Array | null = null;
    if (p.cells === 'selection') {
      keep = this.gpSel(p.selection);
      if (!keep) throw valueError('No selection');
    }
    const selection = keep ? (p.selection as Record<string, unknown>) : null;
    const gene = { gene: p.gene, layer, layerLabel: label, values: v, keep, selection, exprThreshold: p.expr_threshold ?? 0, nGrid: p.n_grid, seed: p.seed };
    if (byGroup) {
      const cats = this.categoriesOf(info);
      const at = new Map(cats.map((c, j) => [c, j]));
      const codes = Int32Array.from(col.values, (a) => (a === null ? -1 : (at.get(String(a)) ?? -1)));
      let split: { splitBy: string; splitCodes: Int32Array; splitCategories: string[] } | null = null;
      if (sInfo && sCol) {
        const sc = this.categoriesOf(sInfo);
        const sAt = new Map(sc.map((c, j) => [c, j]));
        split = { splitBy: sInfo.name, splitCodes: Int32Array.from(sCol.values, (a) => (a === null ? -1 : (sAt.get(String(a)) ?? -1))), splitCategories: sc };
      }
      const r = genesByGroup({ ...gene, groupby: p.groupby, codes, categories: cats, nPoints: p.n_points ?? 0, ...(split ?? {}) });
      return r ?? miss('no_cells', 'No cells', null, { gene: p.gene, groupby: p.groupby, n_cells: keep ? keep.reduce((a, b) => a + b, 0) : obs.index.length });
    }
    const x = Float64Array.from(col.values, (a) => (a === null ? NaN : Number(a)));
    const r = genesTrend({ ...gene, xKey: p.x_key, x, bins: p.bins, binning: p.binning, fit: p.fit ?? null, frac: p.frac, roughness: p.roughness, period: p.period ?? null, ci: p.ci, nPoints: p.n_points ?? 2000, hist: p.hist ?? null, xLog: !!p.x_log });
    if (r) return r;
    const nCells = keep ? keep.reduce((a, b) => a + b, 0) : obs.index.length;
    return miss('no_cells', 'No cells', nCells ? `${nCells.toLocaleString('en-US')} cells without ${p.x_key}` : null, { gene: p.gene, x_key: p.x_key, n_cells: nCells, n_dropped: nCells });
  }

  /** an obs column's categories as plot.color codes them */
  private categoriesOf(info: { name: string; kind: string; n_categories?: number }): string[] {
    return (
      this.columns.cats.get(`obs:${info.name}`) ??
      this.attached.get(info.name) ??
      this.catsOf.get(info.name) ??
      (info.kind === 'bool' ? ['False', 'True'] : info.name === 'stage' ? STAGES : Array.from({ length: info.n_categories ?? 0 }, (_, j) => String(j)))
    );
  }

  /** a UMAP wrote a key, or Drop embeddings removed one: the next open restores the file's */
  private obsmDirty = false;

  /** An obsm key's synthetic coordinates, whether the dataset has it or not (embedCoords checks); null: none for it. */
  private coordsOf(key: string): Float32Array[] | null {
    const pl = (this.plotFrame ??= mockPlot((this.obsFrame ??= mockObs())));
    if (key === 'X_umap') return pl.umap;
    if (key === 'X_pca') return pl.pca;
    return (MOCK_SUMMARY.obsm.some((o) => o.key === key) ? mockUmapCoords(key, pl.umap, pl.pca[0]) : null) ?? this.gp.coords(key);
  }

  /** What a UMAP run writes: each preset's copy; the main UMAP where the file has none (the file's X_umap stands for
   *  the 2D one). */
  private umapKeys(runs: UmapRun[], n: number) {
    for (const r of runs) {
      if (MOCK_SUMMARY.obsm.some((o) => o.key === r.key || (r.key === 'X_2Dumap' && o.key === 'X_umap'))) continue;
      MOCK_SUMMARY.obsm = [...MOCK_SUMMARY.obsm, { key: r.key, width: n }];
      this.obsmDirty = true;
    }
  }

  /** UMAP's presets one at a time, each reported ("UMAP · tight · 2 of 3"), as rpc. */
  private async umapWork(runs: UmapRun[], ms: number, opts?: CallOptions) {
    this.cancelled = false;
    for (const [i, r] of runs.entries()) {
      opts?.onEvent?.({ type: 'progress', label: `UMAP · ${r.name}`, done: i + 1, total: runs.length });
      for (let t = 0; t < 5; t++) {
        if (this.cancelled) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
        await sleep(ms / runs.length / 5);
      }
    }
  }

  /** sclab's drop_embeddings: the obsm keys removed, one History entry; ValueError before anything changes. */
  private dropEmbeddings(keys: unknown): HistoryEntry {
    if (!Array.isArray(keys) || !keys.length || !keys.every((k) => typeof k === 'string')) throw valueError('keys must be a list of embedding names');
    const unknown = (keys as string[]).filter((k) => !MOCK_SUMMARY.obsm.some((o) => o.key === k));
    if (unknown.length) throw valueError(`unknown embeddings: ${pyRepr(unknown)}`);
    MOCK_SUMMARY.obsm = MOCK_SUMMARY.obsm.filter((o) => !(keys as string[]).includes(o.key));
    this.obsmDirty = true;
    const shape: [number, number] = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
    const entry: HistoryEntry = { step: 'drop_embeddings', params: { keys: [...(keys as string[])] }, status: 'success', time: new Date().toISOString(), shape_before: shape, shape_after: shape };
    MOCK_SUMMARY.history.push(entry);
    return entry;
  }

  /** An embedding's coordinates (one array per dimension); null when the dataset has no such key (the mock's obsm). */
  private embedCoords(key: string): Float32Array[] | null {
    if (!MOCK_SUMMARY.obsm.some((o) => o.key === key)) return null;
    return this.coordsOf(key);
  }

  /** sclab's selection_mask on the synthetic data: filters AND shape AND a stored mask AND NOT "not" (a selection of
   *  the same keys). KeyError for a missing column or selection; a mask of another length: MaskLengthError (a reason in
   *  selection.count); ValueError for an empty "not" or one with other keys. */
  private selMask(p: { filters?: Record<string, Record<string, unknown>> | null; shape?: Record<string, any> | null; mask?: unknown; not?: unknown }): Uint8Array {
    const obs = (this.obsFrame ??= mockObs());
    const pl = (this.plotFrame ??= mockPlot(obs));
    const n = obs.index.length;
    const m = new Uint8Array(n).fill(1);
    const lit = (v: unknown) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));
    for (const [name, f] of Object.entries(p.filters ?? {})) {
      const emb = parseEmbedColumn(name);
      if (emb) {
        // sclab's "obsm:<key>:<dim>": an embedding's coordinate takes between, ge or le
        if (!/^(between|ge|le)$/.test(Object.keys(f)[0] ?? '')) throw valueError(`Filter on '${name}': an embedding takes between, ge or le`);
        const co = this.embedCoords(emb.key);
        if (!co) throw new BackendError({ type: 'KeyError', message: `Embedding '${emb.key}' not found: run the earlier steps first` });
        if (emb.dim >= co.length) throw valueError(`filter '${name}': dim ${emb.dim} out of range, '${emb.key}' has ${co.length} dimensions (0 to ${co.length - 1})`);
        const c = co[emb.dim];
        const g = f as { between?: number[]; ge?: number; le?: number };
        const [a, b] = g.between ? g.between.map(Number) : g.ge != null ? [Number(g.ge), Infinity] : [-Infinity, Number(g.le)];
        for (let i = 0; i < n; i++) if (!(c[i] >= a && c[i] <= b)) m[i] = 0;
        continue;
      }
      const col = obs.cols.find((c) => c.name === name);
      if (!col) throw new BackendError({ type: 'KeyError', message: `column '${name}' not in adata.obs` });
      const v = col.values;
      let pass: (x: Cell) => boolean;
      if (Array.isArray(f.between)) {
        const [a, b] = f.between.map(Number);
        pass = (x) => x !== null && Number(x) >= a && Number(x) <= b;
      } else if (f.ge != null) pass = (x) => x !== null && Number(x) >= Number(f.ge);
      else if (f.le != null) pass = (x) => x !== null && Number(x) <= Number(f.le);
      else if (Array.isArray(f.isin)) {
        const on = new Set(f.isin.map(lit));
        pass = (x) => (x === null ? f.na === true : on.has(String(x)));
      } else if (Array.isArray(f.not_in)) {
        const off = new Set(f.not_in.map(lit));
        pass = (x) => x === null || !off.has(String(x));
      } else if (f.isna === true) pass = (x) => x === null;
      else if (f.notna === true) pass = (x) => x !== null;
      else throw valueError(`filter on '${name}': no op`);
      for (let i = 0; i < n; i++) if (m[i] && !pass(v[i])) m[i] = 0;
    }
    const sh = p.shape;
    if (sh) {
      let x: ArrayLike<number>;
      let y: ArrayLike<number>;
      if (sh.basis) {
        const e = this.coordsOf(sh.basis);
        if (!e) throw new BackendError({ type: 'KeyError', message: `'${sh.basis}' not in adata.obsm` });
        [x, y] = [e[sh.dims[0]], e[sh.dims[1]]];
      } else {
        const num = (name: string) => {
          const c = obs.cols.find((o) => o.name === name);
          if (!c) throw new BackendError({ type: 'KeyError', message: `column '${name}' not in adata.obs` });
          return Float32Array.from(c.values, (a) => (a === null ? NaN : Number(a)));
        };
        [x, y] = [num(sh.dims[0]), num(sh.dims[1])];
      }
      const s = sh.type === 'box' ? inBox(x, y, sh.x[0], sh.x[1], sh.y[0], sh.y[1]) : inPolygon(x, y, sh.polygon);
      for (let i = 0; i < n; i++) m[i] &= s[i];
    }
    if (p.mask) {
      const id = typeof p.mask === 'string' ? p.mask : String((p.mask as { id?: string }).id);
      const s = this.masks.get(id);
      if (!s) throw new BackendError({ type: 'KeyError', message: `selection '${id}' not in adata.uns['sclab']['selections']` });
      if (s.length !== n) throw new BackendError({ type: 'MaskLengthError', message: `mask was made on ${s.length} cells, data has ${n}` });
      for (let i = 0; i < n; i++) m[i] &= s[i];
    }
    if (p.not != null) {
      const inner = p.not as Record<string, unknown>;
      const full = (v: unknown) => !!v && (typeof v !== 'object' || Object.keys(v).length > 0);
      const keys = typeof inner === 'object' && !Array.isArray(inner) ? Object.keys(inner) : null;
      if (!keys || !keys.every((k) => ['filters', 'shape', 'mask', 'not'].includes(k)) || !Object.values(inner).some(full))
        throw valueError(`not: takes a selection (filters, shape, mask, not), not ${JSON.stringify(inner)}`);
      const s = this.selMask(inner as never);
      for (let i = 0; i < n; i++) m[i] &= s[i] ^ 1;
    }
    return m;
  }

  /** selection.count: the dry run (reasons: a missing column or selection, "Load the data into memory first", "No
   *  cells left"). */
  private selCount(p: ParamsOf<'selection.count'>): ResultOf<'selection.count'> {
    const n = (this.obsFrame ??= mockObs()).index.length;
    let m: Uint8Array;
    try {
      m = this.selMask(p as never);
    } catch (e) {
      if (e instanceof BackendError && (e.type === 'KeyError' || e.type === 'MaskLengthError' || e.type === 'ValueError')) return { selected: 0, kept: n, reason: e.message };
      throw e;
    }
    const selected = countMask(m);
    const kept = p.drop ? n - selected : selected;
    return { selected, kept, reason: this.lazy ? LOAD_FIRST : kept === 0 ? 'No cells left' : null };
  }

  /** A workflow's Keep / Drop slot (`id`; none: the first), as sclab's filter_slot_state: KeyError for an id the workflow
   *  doesn't have, ValueError for another step's slot. */
  private keepDropSlot(id?: string | null) {
    const slots = this.slotsOf(KEEP_DROP_STEP.name);
    if (!slots.length) throw valueError("No workflow slot of 'filter_rows' (Keep / Drop)");
    const sid = id ?? slots[0].id;
    const found = slots.find((x) => x.id === sid);
    if (found) return found;
    if (!slotIds(this.wf).includes(sid)) throw new BackendError({ type: 'KeyError', message: `No slot '${sid}'` });
    throw valueError(`Slot '${sid}' is not a slot of 'filter_rows'`);
  }

  /** A Keep / Drop slot's panel (sclab's filter_slot_state): its defaults as values, the count on the current data, a
   *  column not there yet as the reason. */
  private keepDropPanel(id?: string | null): PanelState & { id: string; label: string } {
    const { s, id: sid } = this.keepDropSlot(id);
    const d = { ...(s.defaults ?? {}), ...(this.kdEdits.get(sid) ?? {}) };
    const filters = (d.filters ?? null) as Record<string, Record<string, unknown>> | null;
    const shape = (d.shape ?? null) as Record<string, unknown> | null;
    const not = (d.not ?? null) as Record<string, unknown> | null;
    const drop = d.drop === true;
    const c = this.selCount({ filters, shape, not, drop } as never);
    const obs = (this.obsFrame ??= mockObs());
    const missing = Object.keys(filters ?? {}).find((k) => !parseEmbedColumn(k) && !obs.cols.some((col) => col.name === k));
    const n = obs.index.length;
    const ps = (value: unknown) => ({ value, visible: true, enabled: true });
    return {
      params: { filters: ps(filters), shape: ps(shape), not: ps(not), drop: ps(drop) },
      unavailable: null,
      reason: missing ? `Column '${missing}' not found: run the earlier steps first` : c.reason,
      warning: null,
      error: null,
      tool: null,
      running: false,
      actions: {},
      estimate: null,
      needs: [],
      install: null,
      id: sid,
      label: s.label ?? KEEP_DROP_STEP.label,
      run_label: drop ? 'Drop' : 'Keep',
      selected: c.selected,
      kept: c.kept,
      n_obs: n,
      count: `${c.selected.toLocaleString('en-US')} of ${n.toLocaleString('en-US')} cells`,
      columns: this.keepDropColumns(filters, ((s.defaults ?? {}).filters ?? {}) as Record<string, Record<string, unknown>>),
    };
  }

  /** sclab dev75 `_filter_controls`: a control per filtered column (isin / not_in: its values to pick, null above 100;
   *  between / ge / le: its range; isna / notna: nothing; dev111: an isin's `na`). */
  private keepDropColumns(filters: Record<string, Record<string, unknown>> | null, defaults: Record<string, Record<string, unknown>>): KeepDropColumn[] {
    const obs = (this.obsFrame ??= mockObs());
    const out: KeepDropColumn[] = [];
    for (const [column, f] of Object.entries(filters ?? {})) {
      const op = (['between', 'isin', 'not_in', 'ge', 'le', 'isna', 'notna'] as const).find((o) => o in (f ?? {}));
      if (!op) continue;
      const c: KeepDropColumn = { column, op, value: f[op], default: defaults[column]?.[op] ?? null, ...(op === 'isin' && f.na === true && { na: true }) };
      if (op === 'isna' || op === 'notna') {
        out.push(c);
        continue;
      }
      const emb = parseEmbedColumn(column);
      const col = obs.cols.find((x) => x.name === column);
      if (emb) {
        // an embedding's coordinate: its range, null while the embedding is missing
        const v = this.embedCoords(emb.key)?.[emb.dim];
        const r = v ? finiteRange(v) : null;
        c.min = r ? r[0] : null;
        c.max = r ? r[1] : null;
      } else if (op === 'isin' || op === 'not_in') {
        if (!col) c.options = null;
        else if (col.dtype === 'bool') c.options = [true, false];
        else if (col.rank) c.options = [...new Set(col.rank)].sort((a, b) => a - b).map((k) => col.values[col.rank!.indexOf(k)]);
        else {
          const u = [...new Set(col.values.filter((v) => v != null))];
          c.options = u.length <= 100 ? u.sort((a, b) => (a! < b! ? -1 : a! > b! ? 1 : 0)) : null;
        }
      } else {
        const nums = col && col.kind === 'number' ? (col.values.filter((v) => typeof v === 'number') as number[]) : [];
        c.min = nums.length ? Math.min(...nums) : null;
        c.max = nums.length ? Math.max(...nums) : null;
      }
      out.push(c);
    }
    return out;
  }

  /** Keep (or Drop) from a workflow's Keep / Drop slot: the selection controls' run, its entry with the slot and label. */
  private async keepDropRun(id: string, opts?: CallOptions) {
    const st = this.keepDropPanel(id);
    if (st.reason) throw valueError(st.reason);
    const v = (k: string) => st.params[k]?.value;
    const params: Record<string, unknown> = {};
    if (v('filters')) params.filters = v('filters');
    if (v('shape')) params.shape = v('shape');
    if (v('not')) params.not = v('not');
    params.n = st.selected;
    if (v('drop')) params.drop = true;
    const res = await this.selectionStep({ step: KEEP_DROP_STEP.name, params }, opts);
    Object.assign(res.entry, { slot: st.id, slot_label: st.label });
    return { ...res, summary: { ...res.summary, history: MOCK_SUMMARY.history } };
  }

  /** filter_rows (Keep / Drop: the frames keep only the cells left) and apply_label (a categorical or boolean column, or
   *  a new one), as sclab records them (shape_before / shape_after). */
  private async selectionStep(p: { step: string; params: Record<string, any> }, opts?: CallOptions) {
    const q = p.params ?? {};
    const n0 = MOCK_SUMMARY.n_obs;
    if (p.step === 'filter_rows') {
      const c = this.selCount({ filters: q.filters, shape: q.shape, mask: q.mask, not: q.not, drop: !!q.drop });
      if (c.reason) throw valueError(c.reason);
    }
    await this.work(this.hang ? 20000 : 600, p.step === 'filter_rows' ? 'Filtering cells' : 'Labelling cells', opts);
    const obs = (this.obsFrame ??= mockObs());
    const pl = (this.plotFrame ??= mockPlot(obs));
    const sel = this.selMask(q);
    if (p.step === 'filter_rows') {
      const keep = q.drop ? sel.map((b) => b ^ 1) : sel;
      const idx: number[] = [];
      keep.forEach((b, i) => b && idx.push(i));
      if (!idx.length) throw valueError('No cells left');
      const pick = <T>(a: ArrayLike<T>) => idx.map((i) => a[i]);
      obs.index = pick(obs.index);
      for (const col of obs.cols) {
        col.values = pick(col.values);
        if (col.rank) col.rank = pick(col.rank);
      }
      pl.n = idx.length;
      pl.cluster = Uint16Array.from(pick(pl.cluster));
      pl.umap = [Float32Array.from(pick(pl.umap[0])), Float32Array.from(pick(pl.umap[1]))];
      pl.pca = pl.pca.map((a) => Float32Array.from(pick(a)));
      MOCK_SUMMARY.n_obs = idx.length;
      this.live = Math.max(0.2 * GB, this.live * (idx.length / Math.max(1, n0)));
    } else {
      const name = String(q.column ?? '');
      const label = q.label;
      const info = MOCK_SUMMARY.obs.find((c) => c.name === name);
      let col = obs.cols.find((c) => c.name === name);
      if (info && info.kind !== 'categorical' && info.kind !== 'bool')
        throw valueError(`column '${name}' is ${info.dtype}: labels go into categorical or boolean columns, or a new column`);
      let value: Cell;
      if (info?.kind === 'bool') {
        if (typeof label === 'boolean') value = label ? 'True' : 'False';
        else if (label === '' || label == null) value = null;
        else throw valueError(`column '${name}' is boolean: label must be True, False or empty`);
      } else {
        value = label === '' || label == null ? null : String(label);
        const cats = info ? this.categoriesOf(info) : [];
        if (value !== null && !cats.includes(value)) cats.push(value);
        if (info) {
          this.catsOf.set(name, cats);
          if (this.columns.cats.has(`obs:${name}`)) this.columns.cats.set(`obs:${name}`, cats); // edited by set_categories
          info.n_categories = cats.length;
        } else {
          this.catsOf.set(name, value === null ? [] : [value]);
          this.labelCols.add(name);
          MOCK_SUMMARY.obs = [...MOCK_SUMMARY.obs, { name, kind: 'categorical', dtype: 'category', n_categories: value === null ? 0 : 1 }];
        }
      }
      if (!col) {
        col = { name, kind: 'text', dtype: 'category', values: new Array(obs.index.length).fill(null) };
        obs.cols.push(col);
      }
      for (let i = 0; i < sel.length; i++) if (sel[i]) col.values[i] = value;
    }
    this.framesDirty = true;
    const entry = { step: p.step, params: q, status: 'success' as const, shape_before: [n0, MOCK_SUMMARY.n_vars] as [number, number], shape_after: [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars] as [number, number] };
    MOCK_SUMMARY.history.push(entry);
    return { summary: { ...MOCK_SUMMARY, name: this.name }, entry };
  }

  // ---------- the column editor (sclab's drop_columns, add_column, set_categories; mockColumns.ts) ----------

  /** test hooks: `columns.supported` (a sclab without the steps), `batchKeyMock` (sclab's obs batch key) */
  readonly columns = new MockColumns();
  /** Export table (mockTableExport.ts); test hook `tableExport.force` */
  readonly tableExport = new MockTableExport();
  batchKeyMock: string | null | undefined = undefined;
  /** test hook: Preprocess's n_batches (undefined: from `&batches=1`) */
  nBatchesMock: number | undefined = undefined;

  private columnsHost(): ColumnsHost {
    const self = this;
    return {
      frame: (axis: Axis) => (axis === 'obs' ? (self.obsFrame ??= mockObs()) : self.vf()),
      get obs() {
        return MOCK_SUMMARY.obs;
      },
      set obs(v) {
        MOCK_SUMMARY.obs = v;
      },
      get varColumns() {
        return MOCK_SUMMARY.var_columns;
      },
      set varColumns(v) {
        MOCK_SUMMARY.var_columns = v;
      },
      obsCats: (name) => {
        const info = MOCK_SUMMARY.obs.find((o) => o.name === name);
        return info ? self.categoriesOf(info) : [];
      },
      batchKey: this.batchKeyMock !== undefined ? this.batchKeyMock : this.batches ? 'batch' : null,
    };
  }

  /** drop_columns, add_column and set_categories as sclab (0.5.0.dev57) runs them: a refusal is a ValueError that
   *  Session.run raises before anything changes, and records nothing (as filter_rows); a sclab without the step raises
   *  KeyError, as Session.run does. */
  private async columnStep(p: { step: ColumnStep; params: Record<string, any> }, opts?: CallOptions) {
    const q = p.params ?? {};
    if (!this.columns.supported[p.step]) throw new BackendError({ type: 'KeyError', message: `No step '${p.step}'; see Session.steps()` });
    await this.work(this.hang ? 20000 : 300, 'Editing columns', opts);
    const shape: [number, number] = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
    const entry: HistoryEntry = { step: p.step, params: q, status: 'success', shape_before: shape, shape_after: shape };
    try {
      this.columns.run(p.step, q, this.columnsHost());
    } catch (e) {
      throw valueError(e instanceof Error ? e.message : String(e)); // nothing recorded
    }
    this.framesDirty = true;
    MOCK_SUMMARY.history.push(entry);
    return { summary: { ...MOCK_SUMMARY, name: this.name }, entry };
  }

  /** obs.describe: per column its kind and distinct values or range. */
  private describeObs(): ResultOf<'obs.describe'> {
    const obs = (this.obsFrame ??= mockObs());
    return {
      columns: MOCK_SUMMARY.obs.map((info) => {
        const col = obs.cols.find((c) => c.name === info.name);
        if (info.kind === 'numeric') return { name: info.name, kind: info.kind, range: col ? finiteRange(Float32Array.from(col.values, (a) => (a === null ? NaN : Number(a)))) : null };
        if (info.kind === 'text') return { name: info.name, kind: info.kind, n_values: new Set((col?.values ?? []).filter((v) => v !== null)).size };
        return { name: info.name, kind: info.kind, n_values: this.categoriesOf(info).length };
      }),
    };
  }

  subscribe(fn: (e: BackendEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(e: BackendEvent) {
    for (const fn of this.listeners) fn(e);
  }
  private memory() {
    this.emit({ type: 'memory', used: this.used, limit: 4 * GB, live: this.live });
  }

  async boot(onEvent: (e: BackendEvent) => void): Promise<EnvInfo> {
    onEvent({ type: 'boot', phase: 'isolation', status: 'ok' });
    const total = 71 * 2 ** 20;
    for (let done = 0; done <= total; done += total / 10) {
      onEvent({ type: 'boot', phase: 'download', status: 'running', done, total });
      await sleep(80);
    }
    onEvent({ type: 'boot', phase: 'download', status: 'ok', done: total, total });
    onEvent({ type: 'boot', phase: 'start', status: 'running' });
    await sleep(1200);
    onEvent({ type: 'boot', phase: 'start', status: 'ok' });
    onEvent({ type: 'boot', phase: 'ready', status: 'ok' });
    this.memory();
    return ENV;
  }

  /** Another backend took over: nothing to free. */
  async dispose(): Promise<void> {
    this.listeners.clear();
  }

  async stop(onEvent: (e: BackendEvent) => void) {
    this.cancelled = true;
    this.installed.clear();
    this.panelMemory.clear();
    this.matchHeld.clear();
    return this.boot(onEvent);
  }

  cancel() {
    if (!this.hang) this.cancelled = true;
  }

  private installCancelled = false;

  cancelInstall() {
    this.installCancelled = true;
  }

  /** The page's global fetch signs S3 requests (s3conn.svelte.ts), so the mock's uploads use it as they are. */
  setS3Auth(_list: S3Auth[]) {}

  private uploadAbort: AbortController | null = null;
  private mockSaves = new Map<string, { url: string; fmt: 'h5ad' | 'zarr'; bytes: Uint8Array; resume: MultipartState | TreeState | null }>();

  cancelUpload() {
    this.uploadAbort?.abort();
  }

  /** s3.save in the mock: a real upload of synthetic bytes (24 MB, or a small .zarr-like folder) to the target, so the
   *  Export dialog and the job can be tried against scripts/fake-s3.mjs without Python. */
  private async mockUpload(job: string, opts?: CallOptions): Promise<{ bytes: number; files: number }> {
    const j = this.mockSaves.get(job)!;
    const ac = (this.uploadAbort = new AbortController());
    const total = j.bytes.byteLength;
    const o = { signal: ac.signal, onProgress: (done: number) => opts?.onEvent?.({ type: 'progress', label: 'Uploading', done, total }) };
    try {
      if (j.fmt === 'h5ad') await uploadObject(j.url, bytesSource(j.bytes), { ...o, contentType: 'application/x-hdf5' }, (j.resume as MultipartState | null) ?? null);
      else {
        const half = j.bytes.byteLength >> 1;
        const files = [
          { rel: 'zarr.json', src: bytesSource(new TextEncoder().encode('{"zarr_format":3,"node_type":"group"}')) },
          { rel: 'X/data/c/0', src: bytesSource(j.bytes.subarray(0, half)) },
          { rel: 'X/indices/c/0', src: bytesSource(j.bytes.subarray(half)) },
        ];
        await uploadTree(j.url, files, o, (j.resume as TreeState | null) ?? null);
      }
      this.mockSaves.delete(job);
      return { bytes: total, files: j.fmt === 'h5ad' ? 1 : 3 };
    } catch (e) {
      if (!(e instanceof UploadError)) throw e;
      if (e.kind === 'cancelled') {
        this.mockSaves.delete(job);
        throw new BackendError({ type: 'Cancelled', message: 'Upload canceled' });
      }
      const resumable = (e.kind === 'network' || e.kind === 'expired') && !!e.resume;
      if (resumable) j.resume = e.resume!;
      else this.mockSaves.delete(job);
      throw new BackendError({ type: 'S3Upload', message: e.message, upload: { kind: e.kind, done: e.done, total, resumable, ...(e.code ? { code: e.code } : {}) } });
    } finally {
      this.uploadAbort = null;
    }
  }

  /** debug.umap_grid as the rpc answers it: the mock's UMAP drawn tighter for a smaller min_dist and spread, looser for
   *  fewer neighbors; ~`?gridms` ms per layout (default 40); progress "UMAP grid" i of n; Cancel stops between layouts. */
  private async umapGrid(p: ParamsOf<'debug.umap_grid'>, opts?: CallOptions): Promise<ResultOf<'debug.umap_grid'>> {
    const ks = p.n_neighbors, mds = p.min_dist, sps = p.spread;
    if (!ks.length || !mds.length || !sps.length) throw new BackendError({ type: 'ValueError', message: 'give at least one value' });
    const total = ks.length * mds.length * sps.length;
    if (total > 64) throw new BackendError({ type: 'ValueError', message: `${total} combinations · at most 64` });
    if (!MOCK_SUMMARY.obsm.some((o) => o.key === p.use_rep)) throw new BackendError({ type: 'LookupError', message: `representation '${p.use_rep}' missing` });
    const pl = (this.plotFrame ??= mockPlot((this.obsFrame ??= mockObs())));
    const nAll = pl.n;
    let cells: Uint32Array | undefined;
    if (p.max_cells != null && p.max_cells < nAll) {
      const rnd = mockRandom(1 + (p.seed ?? 0));
      const idx = Array.from({ length: nAll }, (_, i) => i);
      for (let i = nAll - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [idx[i], idx[j]] = [idx[j], idx[i]];
      }
      cells = Uint32Array.from(idx.slice(0, p.max_cells).sort((a, b) => a - b));
    }
    const n = cells ? cells.length : nAll;
    const coords = new Float32Array(total * n * 2);
    const panels: ResultOf<'debug.umap_grid'>['panels'] = [];
    const ms = Number((typeof location !== 'undefined' && new URLSearchParams(location.search).get('gridms')) || 40);
    const [ux, uy] = pl.umap;
    this.cancelled = false;
    let i = 0;
    for (const k of ks) {
      for (const md of mds) {
        for (const sp of sps) {
          if (this.cancelled) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
          opts?.onEvent?.({ type: 'progress', label: 'UMAP grid', done: i, total });
          await sleep(ms);
          const f = (0.6 + md) * Math.sqrt(sp) * (1 + 5 / k);
          for (let j = 0; j < n; j++) {
            const c = cells ? cells[j] : j;
            coords[(i * n + j) * 2] = ux[c] * f;
            coords[(i * n + j) * 2 + 1] = uy[c] * f;
          }
          panels.push({ n_neighbors: k, min_dist: md, spread: sp, a: 1.58, b: 0.9, seconds: ms / 1000, graph_seconds: 0.01 });
          i++;
        }
      }
    }
    opts?.onEvent?.({ type: 'progress', label: 'UMAP grid', done: total, total });
    return {
      n,
      n_obs: nAll,
      use_rep: p.use_rep,
      init: p.init ?? 'spectral',
      n_epochs: p.n_epochs ?? (n <= 10000 ? 500 : 200),
      n_epochs_auto: p.n_epochs == null,
      seed: p.seed ?? 0,
      neighbors: { dims: [1, 10], metric: 'euclidean', batch_key: null },
      neighbors_params: { use_rep: p.use_rep, dims: [1, 10], metric: 'euclidean' },
      umap_step: { min_dist: 0.5, spread: 1, init: 'spectral', n_epochs: null, seed: 0 },
      panels,
      seconds: (total * ms) / 1000,
      coords,
      ...(cells ? { cells } : {}),
    };
  }

  private async work(ms: number, label: string, opts?: CallOptions) {
    this.cancelled = false;
    const steps = 20;
    for (let i = 0; i < steps; i++) {
      if (this.cancelled) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
      opts?.onEvent?.({ type: 'progress', label, done: i, total: steps });
      if (i % 5 === 0) opts?.onEvent?.({ type: 'log', stream: 'stdout', text: `${label}: chunk ${i + 1}/${steps}` });
      await sleep(ms / steps);
    }
  }

  // ---------------------------------------------------------------- a kernel's datasets in memory (liveMode)
  /** Act as a Jupyter kernel's Python does with several datasets (the kernel UI tests, behind fake-jupyter): opens and
   *  merges add a dataset (`live_id` in its summary), dataset.live / activate / unload, Close frees the active one. The
   *  mock's one dataset state (name, shape, History) is kept per id while another is active. */
  liveMode = false;
  /** size in memory per live id (dataset.live, dataset.bytes); 1.1 GB when not set */
  liveBytes = new Map<string, number>();
  private liveSeq = 0;
  private liveActive: string | null = null;
  private liveKept = new Map<string, { name: string; lazy: boolean; n_obs: number; n_vars: number; history: HistoryEntry[]; example?: ExampleMark | null; lin?: LineageRecord | null; key?: string }>();

  private liveStash() {
    if (this.liveActive == null) return;
    this.liveKept.set(this.liveActive, {
      name: this.name,
      lazy: this.lazy,
      n_obs: MOCK_SUMMARY.n_obs,
      n_vars: MOCK_SUMMARY.n_vars,
      history: JSON.parse(JSON.stringify(MOCK_SUMMARY.history)),
      example: this.example,
      lin: this.lin ? structuredClone(this.lin) : null,
      key: this.contentKey,
    });
  }

  private liveRestore(id: string) {
    const k = this.liveKept.get(id)!;
    this.name = k.name;
    this.lazy = k.lazy;
    MOCK_SUMMARY.n_obs = k.n_obs;
    MOCK_SUMMARY.n_vars = k.n_vars;
    MOCK_SUMMARY.history.splice(0, MOCK_SUMMARY.history.length, ...JSON.parse(JSON.stringify(k.history)));
    this.example = k.example ?? null;
    this.lin = k.lin ? structuredClone(k.lin) : null;
    this.contentKey = k.key ?? '';
    this.liveActive = id;
  }

  private liveSize = (id: string) => this.liveBytes.get(id) ?? 1.1e9;
  /** as sclab_web.kernel counts it: History that changed the data, unsaved since it came into memory (the mock keeps no
   *  base: what it holds now counts as clean) */
  private liveSaved(history: HistoryEntry[]) {
    const done = history.filter((e) => !e.status || e.status === 'success').length;
    return { done, base_hist: done, saved_hist: null, unsaved: false };
  }

  // ---------------------------------------------------------------- Settings › Memory (memory.*)
  /** a dataset is open (memory.report lists it) */
  private memOpen = false;
  /** what the caches hold (memory.report; Clear frees it) */
  memCaches: number | null = 0.1 * 1e9;
  /** the open dataset's size is unknown (memory.report: null) */
  memUnknown = false;
  /** memory.report's `used` is an estimate */
  memEstimate = false;
  /** restore points kept besides the latest (memory.report; Keep latest only drops them): [id, bytes] */
  memRestore: [string, number][] = [];

  private memoryReport() {
    const datasets = this.liveMode
      ? (this.liveStash(), [...this.liveKept.entries()].map(([id, k]) => ({ id, name: k.name, bytes: this.liveSize(id), active: id === this.liveActive, lazy: k.lazy })))
      : this.memOpen
        ? [{ id: 'mock-1', name: this.name, bytes: this.memUnknown ? null : this.lazy ? this.lazyBytes : 1.1e9, active: true, lazy: this.lazy }]
        : [];
    const items = [
      ...this.memRestore.map(([id, bytes], i) => ({ id, bytes, mtime: i, where: 'storage' as const })),
      ...[...this.snaps].map((id) => ({ id, bytes: 0.05e9, mtime: 1000, where: 'storage' as const })),
    ];
    const bytes = items.reduce((n, e) => n + e.bytes, 0);
    return {
      used: this.live,
      limit: 4 * GB,
      source: null,
      estimate: this.memEstimate,
      environment: this.liveMode ? ('kernel' as const) : ('browser' as const),
      datasets,
      restore: { count: items.length, bytes, storage: bytes, items },
      caches: { bytes: this.memOpen ? this.memCaches : 0 },
    };
  }

  async call<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions): Promise<ResultOf<M>> {
    if (method === 'memory.report') return this.memoryReport() as ResultOf<M>;
    if (method === 'memory.drop_restore_points') {
      const keep = (params as { keep_latest?: boolean }).keep_latest ?? true;
      const all = [...this.memRestore.map(([, b]) => b), ...[...this.snaps].map(() => 0.05e9)];
      const dropped = keep && all.length ? all.length - 1 : all.length;
      const freed = keep ? all.slice(0, -1).reduce((n, b) => n + b, 0) : all.reduce((n, b) => n + b, 0);
      if (keep && this.snaps.size === 0 && this.memRestore.length) this.memRestore = this.memRestore.slice(-1);
      else this.memRestore = [];
      if (!keep) this.snaps.clear();
      return { dropped, freed } as ResultOf<M>;
    }
    if (method === 'memory.clear_caches') {
      const freed = this.memOpen ? (this.memCaches ?? 0) : 0;
      this.memCaches = 0;
      this.live = Math.max(0.2 * GB, this.live - freed);
      this.emit({ type: 'memory', used: this.used, limit: 4 * GB, live: this.live });
      return { freed } as ResultOf<M>;
    }
    // the History entries a step adds get their embedding names (rpc's note)
    const at = MOCK_SUMMARY.history.length;
    const three = MOCK_SUMMARY.obsm.some((o) => o.key.startsWith('X_3Dumap'));
    const r = await this.callMem(method, params, opts);
    if (method === 'step.run') for (const e of MOCK_SUMMARY.history.slice(at)) mockEntryNames(e, three);
    if (method === 'dataset.close') this.memOpen = this.liveMode && this.liveKept.size > 0;
    else if (MEM_OPENS.has(method)) {
      this.memOpen = true;
      if (this.memCaches === 0) this.memCaches = 0.1e9; // a new dataset's caches fill again
    }
    return r;
  }

  private async callMem<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions): Promise<ResultOf<M>> {
    if (!this.liveMode) return this.callOne(method, params, opts);
    const p = params as Record<string, any>;
    const withId = (r: unknown) => ({ ...(r as DatasetSummary), live_id: this.liveActive });
    switch (method) {
      case 'dataset.live': {
        this.liveStash();
        const datasets = [...this.liveKept.entries()].map(([id, k]) => ({ id, name: k.name, bytes: this.liveSize(id), lazy: k.lazy, n_obs: k.n_obs, n_vars: k.n_vars, ...this.liveSaved(k.history) }));
        return { active: this.liveActive, datasets } as ResultOf<M>;
      }
      case 'dataset.activate': {
        if (!this.liveKept.has(p.id) && p.id !== this.liveActive) throw new BackendError({ type: 'LookupError', message: `${p.id} is not in memory` });
        this.liveStash();
        this.liveRestore(p.id);
        return withId(this.summary()) as ResultOf<M>;
      }
      case 'dataset.duplicate': {
        const from = (p.id as string | null | undefined) ?? this.liveActive;
        this.liveStash();
        const k = from ? this.liveKept.get(from) : undefined;
        if (!from || !k) throw new BackendError({ type: 'LookupError', message: `${from} is not in memory` });
        await this.work(600, 'Duplicating', opts);
        const id = `k${++this.liveSeq}`;
        this.liveKept.set(id, { ...JSON.parse(JSON.stringify(k)), name: p.name });
        if (this.liveBytes.has(from)) this.liveBytes.set(id, this.liveBytes.get(from)!);
        return { id, name: p.name, bytes: this.liveSize(id) } as ResultOf<M>;
      }
      case 'dataset.unload': {
        const gone: string[] = [];
        let bytes = 0;
        this.liveStash();
        for (const id of p.ids as string[]) {
          if (!this.liveKept.delete(id)) continue;
          gone.push(id);
          bytes += this.liveSize(id);
          if (id === this.liveActive) this.liveActive = null;
        }
        return { unloaded: gone, bytes } as ResultOf<M>;
      }
      case 'dataset.close': {
        if (this.liveActive) this.liveKept.delete(this.liveActive);
        this.liveActive = null;
        return this.callOne(method, params, opts);
      }
      case 'dataset.bytes':
        if (this.liveActive && !this.lazy) return { bytes: this.liveSize(this.liveActive) } as ResultOf<M>;
        return this.callOne(method, params, opts);
      case 'merge.preview':
      case 'merge.create': {
        // live inputs: their kept shapes, read where they are
        this.liveStash();
        for (const i of p.inputs as { key: string; name: string }[]) {
          const k = this.liveKept.get(i.key);
          if (k && i.key !== this.liveActive) this.mergeIn.set(i.key, { n_obs: k.n_obs, n_vars: k.n_vars, name: k.name, lin: k.lin ?? null });
        }
        const r = await this.callOne(method, params, opts);
        if (method === 'merge.preview') return r;
        this.liveActive = `k${++this.liveSeq}`;
        const m = r as DatasetSummary;
        MOCK_SUMMARY.n_obs = m.n_obs;
        MOCK_SUMMARY.n_vars = m.n_vars;
        MOCK_SUMMARY.history.splice(0, MOCK_SUMMARY.history.length, ...JSON.parse(JSON.stringify(m.history)));
        this.liveStash();
        return withId(r) as ResultOf<M>;
      }
      case 'dataset.open':
      case 'dataset.view': {
        const prev = this.liveActive;
        const replace = !!p.replace && prev != null;
        this.liveStash();
        let r: unknown;
        try {
          r = await this.callOne(method, params, opts);
        } catch (e) {
          if (prev) this.liveRestore(prev);
          throw e;
        }
        if (!replace) MOCK_SUMMARY.history.splice(0, MOCK_SUMMARY.history.length, ...JSON.parse(JSON.stringify(BASE_HISTORY)));
        this.liveActive = replace ? prev : `k${++this.liveSeq}`;
        this.liveStash();
        if (p.activate === false && !replace && prev != null) {
          // added in the background: the dataset that was active stays active, as it was
          const added = this.liveActive;
          const res = { ...(r as DatasetSummary), history: JSON.parse(JSON.stringify(MOCK_SUMMARY.history)), live_id: added, bytes: this.liveSize(added!) };
          this.liveRestore(prev);
          return res as ResultOf<M>;
        }
        return withId({ ...(r as DatasetSummary), history: JSON.parse(JSON.stringify(MOCK_SUMMARY.history)) }) as ResultOf<M>;
      }
      default: {
        const r = await this.callOne(method, params, opts);
        // every summary Python sends carries the active dataset's id
        if (r && typeof r === 'object' && 'n_obs' in r && 'history' in r) return withId(r) as ResultOf<M>;
        if (r && typeof r === 'object' && 'summary' in r && (r as { summary?: unknown }).summary) return { ...r, summary: withId((r as { summary: unknown }).summary) } as ResultOf<M>;
        return r;
      }
    }
  }

  /** The Files library (as the worker's, in memory; kept across Stop like OPFS). */
  readonly library = new FileLibrary(memoryDir(), pyodidePath);

  /** files.* on the mock: the library's answers, its errors as a backend's. */
  private async filesCall(method: string, p: Record<string, any>, opts?: CallOptions): Promise<unknown> {
    const l = this.library;
    try {
      switch (method) {
        case 'files.list':
          return { files: await l.list(), dir: 'browser', bytes: await l.bytes() };
        case 'files.add': {
          if ('server' in p) throw new LibraryError('Unsupported', 'Server files need a Jupyter kernel');
          await sleep(120);
          let data: Blob;
          let name: string;
          if ('file' in p) [data, name] = [p.file as Blob, p.name as string];
          else if (/\.(gff3?|gtf)(\.gz)?$/i.test(String(p.url).split(/[?#]/)[0])) {
            // a GFF / GTF URL (the Genomes assistant's Read): a synthetic annotation of the mock's genes, plain text
            name = p.name ?? String(p.url).split(/[?#]/)[0].split('/').pop()!.replace(/\.gz$/i, '');
            data = new Blob([mockAnnotation(this.vf().index, /\.gtf$/i.test(name))]);
            opts?.onEvent?.({ type: 'progress', label: 'Downloading', done: data.size, total: data.size });
          } else {
            // a URL: a synthetic table of the mock's barcodes, as table.upload's
            name = p.name ?? (String(p.url).split('/').pop() || 'annotations.csv');
            const obs = (this.obsFrame ??= mockObs());
            data = new Blob([['barcode,cell_type', ...obs.index.slice(44).map((b, i) => `${b},T${i % 5}`)].join('\n')]);
            opts?.onEvent?.({ type: 'progress', label: 'Downloading', done: data.size, total: data.size });
          }
          return await l.add({ data, name, kind: p.kind as FileKind, replace: !!p.replace });
        }
        case 'files.remove':
          return await l.remove(p.sha256, !!p.force);
        case 'files.restore':
          return await l.restore(p.sha256);
        case 'files.rename':
          return await l.rename(p.sha256, p.name);
        case 'files.resolve':
          return await l.resolve(p.name, p.sha256);
        case 'files.use':
          return await l.use(p.sha256, p.use);
        case 'files.set_organisms':
          return await l.setOrganisms(p.sha256, p.organisms ?? null);
        case 'files.set_meta':
          return await l.setMeta(p.sha256, p.meta ?? null);
        case 'files.head':
          return await l.head(p.sha256, p.bytes);
        case 'files.clear':
          return await l.clear();
        case 'files.read': {
          const { file, blob } = await l.blob(p.sha256);
          return { file, bytes: new Uint8Array(await blob.arrayBuffer()) };
        }
        case 'files.read_preview': {
          const { file, blob } = await l.blob(p.sha256);
          return textPreview(file.name, await blob.text(), true);
        }
      }
    } catch (e) {
      if (e instanceof LibraryError) throw new BackendError({ type: e.type, message: e.message });
      throw e;
    }
    throw new BackendError({ type: 'NotImplementedError', message: `Unknown method ${method}` });
  }

  /** A call naming library files: their text where the mock reads tables (by the path as given). */
  private async libTables(params: unknown) {
    for (const r of refsIn(params)) {
      const got = await this.library.resolve(r.name, r.sha256);
      if (got.status !== 'ok') {
        // gone from Files: what the mock read of it goes too (a replay then can't read it, as a kernel's)
        const drop = (v: unknown) => {
          if (typeof v === 'string' && libRef(v)?.sha256 === r.sha256) this.tables.delete(v);
          else if (v && typeof v === 'object') for (const x of Object.values(v)) drop(x);
        };
        drop(params);
        continue;
      }
      const text = await blobText((await this.library.blob(r.sha256)).blob);
      const walk = (v: unknown) => {
        if (typeof v === 'string' && libRef(v)?.sha256 === r.sha256) this.tables.set(v, text);
        else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
      };
      walk(params);
    }
  }

  private async callOne<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions): Promise<ResultOf<M>> {
    const p = params as Record<string, any>;
    let result: unknown;
    if (method.startsWith('files.')) return (await this.filesCall(method, p, opts)) as ResultOf<M>;
    if (method === 'table.preview' || method === 'step.panel_state' || method === 'step.run' || method === 'session.replay' || method.startsWith('gene_table.') || method.startsWith('gene_info.') || method === 'gene_sets.go' || method === 'genomes.gene_ids') await this.libTables(params);
    if (method === 'resources.get') this.cancelled = false;
    const d76 = await this.dev76.call(method, p, opts);
    if (d76) return d76.result as ResultOf<M>;
    switch (method) {
      case 'env.info':
        result = ENV;
        break;
      case 'dataset.stage': {
        const src = p.source;
        if (src.kind === 'dir') {
          // a local .zarr folder: mounted, not copied
          result = { path: `/zarr/${src.name}`, name: src.name, bytes: (src.files as { file: File }[]).reduce((s, f) => s + f.file.size, 0), format: 'zarr' };
          break;
        }
        if (src.kind === 'mtx') {
          // a 10x mtx folder: its files copied into one folder under the standard names
          await this.work(400, src.files.some((f: { url?: string }) => f.url) ? 'Downloading' : 'Reading files', opts);
          const name = String(src.name).replace(/\/+$/, '');
          result = { path: `/data/${name}`, name, bytes: (src.files as { file?: File; bytes?: number }[]).reduce((s, f) => s + (f.file?.size ?? f.bytes ?? 6e6), 0) };
          break;
        }
        if (src.kind === 'url' && (src.format === 'zarr' || /\.zarr\/?$/i.test(src.url))) {
          // read in place (a Zarr store whatever its name: format "zarr")
          const name = src.name ?? src.url.replace(/\/+$/, '').split('/').pop();
          result = { path: src.url, name, bytes: 0, format: 'zarr' };
          break;
        }
        await this.work(400, src.kind === 'url' ? 'Downloading' : 'Reading file', opts);
        const name = src.kind === 'file' ? src.file.name : (src.name ?? src.url.split('/').pop());
        if (src.kind === 'file') this.stagedFiles.set(`/data/${name}`, src.file);
        result = { path: `/data/${name}`, name, bytes: src.kind === 'file' ? src.file.size : 94_859_278 };
        break;
      }
      case 'dataset.inspect': {
        // name hints pick a size class: "raw"/".h5" -> raw 10x with many barcodes, "big" -> over the limit
        const name: string = p.path.replace(/\/+$/, '').split('/').pop();
        const nnz = (m: number) => Math.round(m * 1e6);
        if (/\.zarr$/i.test(name) || p.format === 'zarr') {
          // a Zarr opens in view only: "big" -> too large to load (1.2 M cells), else it fits (Load reads 1.8 GB)
          const big = /big/.test(name);
          const n_obs = big ? 1_200_000 : 120_000;
          const x = big ? nnz(1440) : Math.round((1.8 * GB) / 8); // fits: Load reads 1.8 GB
          this.lazyBytes = x * 8 + 4 * (n_obs + 1);
          result = { format: 'zarr', format_label: 'Zarr store (v3)', bytes: big ? 14.8e9 : 1.1e9, n_obs, n_vars: 36_601,
            matrices: [{ name: 'X', nnz: x, dtype: 'float32', sparse: true }], obsm: ['X_pca', 'X_umap'], can_cap_barcodes: false,
            // a store at an address: no matrix read (rpc: a request per sampled block), as rpc's _zarr_inspect
            load_bytes: this.lazyBytes, gene_columns: true, ...(mockExpression(name) && !/^https?:/i.test(p.path) ? { expression: mockExpression(name) } : {}) };
        } else if (/mtx/i.test(name) && !/\.(h5ad|h5)$/i.test(name)) {
          // a staged 10x mtx folder: shape from the headers, readable ("missing" empty)
          result = { format: 'mtx', format_label: '10x mtx folder', bytes: 24_000_000, n_obs: 9_000, n_vars: 33_538,
            matrices: [{ name: 'X', nnz: nnz(12), dtype: 'float32', sparse: true }], obsm: [], can_cap_barcodes: false, missing: [] };
        } else if (/\.plugdata$/i.test(name))
          // a plugin's dataset type (sclab dev77): its name from the reader, no shape before reading
          result = { format: 'plugin', format_label: 'Plug data .plugdata · sclab_plugdata', bytes: 2_400_000, n_obs: null, n_vars: null,
            matrices: [], obsm: [], can_cap_barcodes: false };
        else if (/\.h5$/.test(name))
          result = { format: '10x-h5', format_label: '10x Genomics .h5', bytes: 34_045_991, n_obs: 1_146_696, n_vars: 9857,
            matrices: [{ name: 'X', nnz: nnz(18.1), dtype: 'int32', sparse: true }], obsm: [], can_cap_barcodes: true };
        else if (/near|warm/.test(name)) {
          // may run out of memory: full-pipeline peak 3.8 GB ("near", 100,000 cells) or 3.4 GB ("warm", 48,210 cells)
          const near = /near/.test(name);
          result = { format: 'h5ad', format_label: 'AnnData .h5ad, gzip', bytes: 1.4 * 2 ** 30, n_obs: near ? 100_000 : 48_210, n_vars: near ? 33_538 : 31_053,
            matrices: [{ name: 'X', nnz: Math.round(((near ? 3.8 : 3.4) * GB - BASELINE) / 64), dtype: 'float32', sparse: true }], obsm: [], can_cap_barcodes: false };
        } else if (/big/.test(name))
          result = { format: 'h5ad', format_label: 'AnnData .h5ad, gzip', bytes: 3.1 * 2 ** 30, n_obs: 200_000, n_vars: 33_538,
            matrices: [{ name: 'X', nnz: nnz(420), dtype: 'float32', sparse: true }], obsm: [], can_cap_barcodes: false };
        else
          result = { format: 'h5ad', format_label: 'AnnData .h5ad, gzip', bytes: 94_859_278, n_obs: 18_518, n_vars: 8799,
            matrices: ['X', 'counts', 'counts_log1p'].map((n) => ({ name: n, nnz: nnz(8.5), dtype: 'float32', sparse: true })),
            obsm: ['X_2Dumap', 'X_3Dumap', 'X_pca'], can_cap_barcodes: false, ...(mockExpression(name) ? { expression: mockExpression(name) } : {}) };
        break;
      }
      case 'dataset.open': {
        await this.work(800, 'Reading file', opts);
        const src = p.source;
        const name = p.staged ? p.staged.name : src.kind === 'file' ? src.file.name : (src.name ?? src.url.split('/').pop());
        this.used = 1.6 * GB;
        this.live = 1.2 * GB;
        this.subsampled = false;
        this.hvgSubset = false;
        this.citeParents = [];
        this.citeFrom = 0;
        this.example = null;
        this.resetSelectionEdits();
        MOCK_SUMMARY.n_obs = MOCK_N_OBS;
        MOCK_SUMMARY.obs = MOCK_SUMMARY.obs.filter((c) => !this.attached.has(c.name));
        if (this.obsFrame) this.obsFrame.cols = this.obsFrame.cols.filter((c) => !this.attached.has(c.name));
        this.attached.clear();
        this.name = name;
        this.lazy = false;
        // the workflow chosen in the app (the host always sends it); none sent: Standard
        this.panelMemory.clear();
        this.matchHeld.clear();
        this.useWorkflow(p.workflow);
        // the mock's content key (its content signature, mockLineage): a first line "#mock-content:<key>[ raw]" of the
        // file; " raw": a file with no History. read_adata makes the file's lineage record
        const picked = p.source?.kind === 'file' ? p.source.file : p.staged ? this.stagedFiles.get(p.staged.path) : undefined;
        await this.readContentKey(picked);
        await this.mintLoad(picked, name);
        this.views = MOCK_VIEWS; // the file's views
        // a file with no X or no counts layer (mockExpression): the choice sent, else the backend's defaults (then the
        // old warning toast, for "nox")
        this.openExpression(name, p);
        // genes=mixed and the skip layouts (mockGeneSwitch): their reference set in the dataset's info
        {
          const ref = mockReference(urlMockGenes()) ?? (mockGeneLayout.mixed ? MOCK_HOST_PARASITE : null);
          if (ref) this.dsInfo.write({ reference: ref.id });
        }
        this.openPrefixes();
        result = { ...MOCK_SUMMARY, name, ...this.exprSummary() };
        break;
      }
      case 'dataset.view': {
        await this.work(600, 'Reading metadata', opts);
        const name = p.staged ? p.staged.name : (p.source.name ?? p.source.file?.name ?? 'dataset.zarr');
        this.used = 0.6 * GB; // obs, var, obsm, uns only
        this.live = 0.5 * GB;
        this.subsampled = false;
        this.hvgSubset = false;
        this.example = null;
        this.resetSelectionEdits();
        MOCK_SUMMARY.n_obs = MOCK_N_OBS;
        this.name = name;
        this.lazy = true;
        this.panelMemory.clear();
        this.matchHeld.clear();
        this.useWorkflow(p.workflow);
        this.views = MOCK_VIEWS;
        // the store's matrices (the step Layer roles reads them, as rpc's lazy panel), nothing recorded
        const info = mockExpression(name);
        this.expr = info ? { info: { ...info, layers: [...info.layers] }, note: null, warn: false } : null;
        // the store's content key: the staged file's (as dataset.open), else none
        const viewed = p.staged ? this.stagedFiles.get(p.staged.path) : p.source?.kind === 'file' ? p.source.file : undefined;
        if (viewed) await this.readContentKey(viewed);
        else this.contentKey = '';
        // a large store is not signed on open (lineage.sign_lazy: the load size stands for the store's)
        await this.mintLoad(undefined, name, this.lazyBytes < ML.SIGN_MAX_BYTES);
        result = this.summary();
        break;
      }
      case 'dataset.load': {
        // about 6 s, progress in bytes; `&loadfail=1` fails halfway, `&hang=1` never lands a Cancel
        if (!this.lazy) {
          result = this.summary();
          break;
        }
        this.cancelled = false;
        const total = this.lazyBytes;
        const n = 30;
        const ms = this.hang ? 20000 : 6000;
        for (let i = 0; i <= n; i++) {
          if (this.cancelled) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
          if (this.loadFail && i === n / 2)
            throw new BackendError({ type: 'OSError', message: 'connection reset while reading X/12.0', traceback: 'Traceback (mock)\nOSError: connection reset while reading X/12.0' });
          opts?.onEvent?.({ type: 'progress', label: 'Loading dataset', done: Math.round((total * i) / n), total });
          if (i < n) await sleep(ms / n);
        }
        this.lazy = false;
        this.used = 2.2 * GB;
        this.live = 2.0 * GB;
        if (p.workflow) this.useWorkflow(p.workflow);
        result = this.summary();
        break;
      }
      case 'dataset.summary':
        result = this.summary();
        break;
      case 'steps.list':
        result = this.stepsList().map((st) => this.dev76.schemaResources(st));
        break;
      case 'workflow.list':
        result = {
          active: this.wfInfo(this.wf),
          builtin: MOCK_BUILTIN.filter((w) => w.key !== this.wfGone).map((w) => this.wfInfo(w)),
          custom: this.custom.map((w) => this.wfInfo(w)),
          missing: this.wfMissing,
        };
        break;
      case 'workflow.set': {
        await sleep(300);
        const warnings = this.setWorkflow(p);
        this.wfMissing = null;
        result = { workflow: this.wfInfo(this.wf), steps: this.stepsList(), warnings };
        break;
      }
      case 'workflow.export': {
        // the user's changed values become the slots' defaults; values that come from the data are left out
        await sleep(150);
        const ids = slotIds(this.wf);
        const steps = this.wf.steps.map((s, i) => {
          const st = MOCK_STEPS.find((x) => x.name === s.step);
          const vals = Object.entries(p.values?.[ids[i]] ?? {}).filter(([k, v]) => {
            const q = st?.params.find((x) => x.name === k);
            return q && v != null && !fromData(q) && k !== MATCH_PARAM; // "Match on" names a var column: the data's
          });
          return vals.length ? { ...s, defaults: { ...(s.defaults ?? {}), ...Object.fromEntries(vals) } } : s;
        });
        result = { toml: toToml({ ...this.wf, key: null, name: p.name, steps }) };
        break;
      }
      case 'workflow.draft': {
        await sleep(60);
        const w = p.toml != null ? parseToml(p.toml) : MOCK_BUILTIN.find((b) => b.key === p.key);
        if (!w) throw new BackendError({ type: 'KeyError', message: `No built-in workflow '${p.key}'` });
        result = mockChecked(draftOf(w));
        break;
      }
      case 'workflow.edit':
        await sleep(40);
        if (!Array.isArray(p.draft?.steps) || p.draft.steps.some((s: DraftSlot) => typeof s?.step !== 'string'))
          throw new BackendError({ type: 'ValueError', message: "Slot 0: a table with a 'step' key" });
        result = mockChecked(mockEdit(p.draft, p.ops ?? []));
        break;
      case 'workflow.extra':
        // no dataset open in the app (`all`): every installed step, as rpc reads sclab's registry
        if (p?.all) result = [...MOCK_STEPS.filter((st) => !st.hidden), KEEP_DROP_STEP].map((st) => ({ ...st, slots: [] }));
        else result = this.slotsOf(KEEP_DROP_STEP.name).length ? [] : [{ ...KEEP_DROP_STEP, slots: [] }];
        break;
      case 'workflow.form': {
        // as rpc workflow.form: data options are typed (free) with this dataset's values as suggestions
        const st = MOCK_STEPS.find((x) => x.name === p.step);
        const panel = st ? mockPanel(st, {}, {}, new Map(), this.batches) : null;
        const cur = Object.fromEntries(Object.entries(panel?.params ?? {}).map(([k, x]) => [k, x.value]));
        result = {
          params: (st?.params ?? []).map((q) => {
            const free = isSource(q.options);
            const follows = fromData(q);
            const suggest = isSource(q.options)
              ? [...new Set(mockSource(q.options, cur, this.batches).map(([, v]) => v).filter((v): v is string => typeof v === 'string' && !!v))]
              : [];
            return { name: q.name, follows, free, options: null, default: follows ? null : q.default, suggest };
          }),
        };
        break;
      }
      case 'workflow.keep': {
        const w = parseToml(p.toml);
        this.custom = [...this.custom.filter((c) => c.name !== w.name && (!p.old_name || c.name !== p.old_name)), w];
        result = this.wfInfo(w);
        break;
      }
      case 'workflow.forget':
        this.custom = this.custom.filter((c) => c.name !== p.name);
        result = { name: p.name };
        break;
      case 'packages.install': {
        const total = MOCK_FEATURES.find((f) => f.feature === p.feature)?.bytes;
        if (!total) throw new BackendError({ type: 'InstallFailed', message: `${p.feature} is not in this build` });
        if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new BackendError({ type: 'InstallFailed', message: 'offline' });
        this.installCancelled = false;
        for (let i = 1; i <= 10; i++) {
          await sleep(150);
          if (this.installCancelled) throw new BackendError({ type: 'Cancelled', message: 'Install canceled' });
          opts?.onEvent?.({ type: 'progress', label: `Installing ${p.feature}`, done: (total * i) / 10, total });
        }
        this.installed.add(p.feature);
        result = { feature: p.feature, installed: true };
        break;
      }
      case 'packages.list':
        result = {
          ...ENV,
          plugins: MOCK_PLUGINS.map((p) => (p.name === 'celltypist' && this.pluginState.missing ? { ...p, needs: ['celltypist'] } : p)),
          core: MOCK_CORE,
          features: MOCK_FEATURES.map((f) => ({ ...f, installed: this.installed.has(f.feature) })),
        } satisfies PackageList;
        break;
      case 'step.panel_state': {
        if (p.step === KEEP_DROP_STEP.name) {
          // sclab dev75: the slot keeps its params (its edits); unset goes back to the slot's defaults
          const sid = this.keepDropSlot(p.slot).id;
          const held = { ...(this.kdEdits.get(sid) ?? {}) };
          for (const k of (p.unset as string[] | undefined) ?? []) delete held[k];
          Object.assign(held, p.params ?? {});
          this.kdEdits.set(sid, held);
          result = this.keepDropPanel(p.slot);
          break;
        }
        if (p.step === COMBINE_STEP.name) {
          result = this.combinePanel(p.params ?? {});
          break;
        }
        const step = MOCK_STEPS.find((s) => s.name === p.step);
        if (!step) throw new BackendError({ type: 'KeyError', message: `Unknown step: ${p.step}` });
        // the step's first slot keeps the step's own values, a further slot its own (as sclab)
        const slots = this.slotsOf(step.name);
        const slot = p.slot ? slots.find((x) => x.id === p.slot) : slots.find((x) => this.holds(x.s.when));
        if (p.slot && !slot) throw new BackendError({ type: 'ValueError', message: `Slot '${p.slot}' is not a slot of '${step.name}'` });
        const own = slot && slot.id !== slots[0].id ? `slot:${slot.id}` : step.name;
        if (!this.panelMemory.has(own)) this.panelMemory.set(own, new Map());
        const sent = p.params;
        p.params = this.staged.resolve(p.params);
        if (MATCH_STEPS.includes(step.name)) {
          if ((p.unset as string[] | undefined)?.includes(MATCH_PARAM)) this.matchHeld.delete(own);
          if (p.params && MATCH_PARAM in p.params) this.matchHeld.set(own, { value: p.params[MATCH_PARAM] as string | null });
        }
        const panel = this.adaptMock(step.name, mockPanel(step, p.params, slot?.s.defaults ?? {}, this.panelMemory.get(own), this.batches), p.params);
        if (step.name === 'umap') mockUmapPanel(panel, p.params ?? {}, MOCK_SUMMARY.obsp ?? [], MOCK_SUMMARY.history);
        if (step.name === 'gene_set_scores') panel.reason = gsReason(p.params ?? {}) ?? panel.reason;
        if (step.name === 'enrichment') adaptEnrichment(panel, p.params ?? {}, this.deList());
        if (MATCH_STEPS.includes(step.name)) matchPanel(this.vf(), step.name, panel, p.params ?? {}, this.matchHeld.get(own), !!splitKind(MOCK_SUMMARY));
        // staged stubs answer as sent
        for (const [k, v] of Object.entries(sent ?? {})) if (Array.isArray(v) && v.some((x) => x && typeof x === 'object' && '$staged' in x) && panel.params[k]) panel.params[k] = { ...panel.params[k], value: v };
        if (step.name === GP) {
          // the selections (sclab dev53): Cells before Order, the fit subset after the Order reasons
          const base = gpReason(panel, this.lazy, MOCK_SUMMARY.obs.some((o) => o.name === 'total_counts'));
          const sr = this.gpSelReason(panel);
          panel.reason = base === 'No cells selected' ? base : (sr.cells ?? base ?? sr.fit);
        }
        // sclab's order: X not loaded (a Zarr in view only, for the steps that read it), a value not offered, the step's
        const unknown = Object.values(panel.params).find((x) => x.reason)?.reason ?? null;
        const needsLoad = this.lazy && !LAZY_OK.has(step.name);
        panel.reason = needsLoad ? LOAD_FIRST : (unknown ?? panel.reason);
        panel.needs_load = needsLoad || panel.reason === LOAD_FIRST;
        if (own === 'preprocess') this.hvgSubset = panel.params.subset_hvg?.value === true;
        // rpc: QC's kept cells, and its reason when none would be left (after sclab's own)
        if (step.name === 'qc' && !this.lazy) {
          panel.qc_kept = mockQcKept(MOCK_SUMMARY.n_obs, Object.fromEntries(Object.entries(panel.params).map(([k, x]) => [k, x.value])));
          if (panel.qc_kept === 0 && !panel.reason) panel.reason = QC_NO_CELLS;
        }
        // rpc: the values of sclab's batch key ("Group by" shows above 1)
        if (step.name === 'preprocess') panel.n_batches = this.nBatchesMock ?? (this.batches ? mockSource({ source: 'BatchValues' }, {}, true).length : 0);
        // DE's pseudobulk_deseq2 needs pydeseq2, installed on demand (sclab dev27 panel_state "needs")
        const deseq = step.name === 'differential_expression' && panel.params.method?.value === 'pseudobulk_deseq2' && !this.installed.has('pydeseq2');
        Object.assign(panel, mockOutputs(step.name, panel));
        const state = deseq
          ? { ...panel, unavailable: panel.unavailable ?? 'Needs pydeseq2', needs: ['pydeseq2'], install: { feature: 'pydeseq2', label: 'pydeseq2', bytes: 740_819 } }
          : { ...panel, needs: [], install: null };
        result = this.dev76.panel(step.name, p.params, step.name === 'doublet_detection' ? this.detState(state) : state);
        break;
      }
      case 'step.run':
        // Edit Dataset Info (sclab's step, run by the Datasets page's Info editor): ValueError before anything changes
        if (p.step === 'dataset_info') {
          await sleep(40);
          const info = (p.params?.info ?? null) as Record<string, unknown> | null;
          if (!info || !Object.keys(info).length) throw valueError('Set the dataset info fields to save');
          this.dsInfo.write(info);
          const shape: [number, number] = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
          const entry: HistoryEntry = { step: 'Edit Dataset Info', params: { info: JSON.parse(JSON.stringify(info)) }, status: 'success', time: new Date().toISOString(), shape_before: shape, shape_after: shape };
          MOCK_SUMMARY.history.push(entry);
          result = { summary: this.summary(), entry, plot: null };
          break;
        }
        // the Columns panel's Embeddings (and UMAP's Kept copies): sclab's drop_embeddings
        if (p.step === STEP_DROP_EMBEDDINGS) {
          if (!this.columns.supported.drop_embeddings) throw new BackendError({ type: 'KeyError', message: `Unknown step: ${p.step}` });
          await this.work(300, 'Drop embeddings', opts);
          const entry = this.dropEmbeddings(p.params?.keys);
          result = { summary: this.summary(), entry, plot: null };
          break;
        }
        // the Columns panel's basic steps
        if ((COLUMN_STEPS as readonly string[]).includes(p.step)) {
          result = await this.columnStep(p as never, opts);
          break;
        }
        // a workflow's Keep / Drop slot (sclab dev70): its defaults, refused up front with the panel's reason
        if (p.step === KEEP_DROP_STEP.name && p.slot) {
          result = { ...(await this.keepDropRun(p.slot, opts)), plot: this.runPlot(p.step, p.slot) };
          break;
        }
        // Keep / Drop and Label: sclab's basic steps (not in the step list)
        if (p.step === 'filter_rows' || p.step === 'apply_label') {
          result = await this.selectionStep(p as never, opts);
          break;
        }
        // Combine calls: sclab's hidden step (it combines obs columns, so it runs on a Zarr not loaded)
        if (p.step === COMBINE_STEP.name) {
          result = { ...(await this.combineRun(p.params ?? {}, opts)), plot: this.runPlot(p.step, p.slot) };
          break;
        }
        // Split genomes (sclab's recorded step, not in the step list): gene columns only, so it runs on a Zarr not loaded
        if (isSplit(p.step)) {
          await this.work(600, 'Split genomes', opts);
          const entry = this.splitStep((p.params ?? {}) as SplitParams);
          result = { summary: this.summary(), entry, plot: null };
          break;
        }
        // sclab refuses the steps that read X while it is not loaded
        if (this.lazy && !LAZY_OK.has(p.step)) throw valueError(LOAD_FIRST);
        // rpc refuses every step but Layer roles until the roles are set, and the steps that need counts without them
        if (this.rolesPending() && p.step !== ROLES_STEP) throw valueError(SET_ROLES_FIRST);
        if (NEEDS_COUNTS_STEPS.has(p.step) && this.noCounts()) throw valueError(NEEDS_COUNTS);
        p.params = this.staged.resolve(p.params) ?? {};
        if (p.step === 'gene_set_scores') {
          const why = gsReason(p.params ?? {});
          if (why) throw valueError(why);
        }
        if (p.step === 'enrichment') {
          const panel = adaptEnrichment(mockPanel(MOCK_STEPS.find((s) => s.name === 'enrichment')!, p.params), p.params ?? {}, this.deList());
          if (panel.reason) throw valueError(panel.reason);
        }
        // UMAP (sclab dev123): validated first, then one run per preset
        let umap: ReturnType<typeof mockUmapRecord> | null = null;
        if (p.step === 'umap') {
          const st = MOCK_STEPS.find((s) => s.name === 'umap')!;
          const why = mockUmapPanel(mockPanel(st, p.params), p.params ?? {}, MOCK_SUMMARY.obsp ?? [], MOCK_SUMMARY.history).reason;
          if (why) throw valueError(why);
          umap = mockUmapRecord(p.params ?? {});
        }
        const nObs0 = MOCK_SUMMARY.n_obs;
        // rpc refuses QC filters that would leave no cells, before anything changes
        if (p.step === 'qc') {
          const qc = mockPanel(MOCK_STEPS.find((s) => s.name === 'qc')!, p.params);
          if (mockQcKept(MOCK_SUMMARY.n_obs, Object.fromEntries(Object.entries(qc.params).map(([k, x]) => [k, x.value]))) === 0) throw valueError(QC_NO_CELLS);
        }
        // Gene Expression (plot only), Attach Metadata and the layer steps are quick; sclab records their resolved values
        const quick = p.step === 'gene_expression' || p.step === 'attach_metadata' || p.step === GENE_INFO_STEP || p.step === ROLES_STEP || p.step === TRANSFORM_STEP;
        if (umap && umap.runs.length > 1) await this.umapWork(umap.runs, this.hang ? 20000 : (this.runMs ?? 4000), opts);
        else await this.work(this.hang ? 20000 : quick ? 300 : (this.runMs ?? 4000), `Running ${MOCK_STEPS.find((s) => s.name === p.step)?.label ?? p.step}`, opts);
        // tests: a step that fails (sclab records the failed run; rpc raises StepFailed)
        if (this.failSteps.has(p.step)) throw new BackendError({ type: 'StepFailed', message: `RuntimeError: ${p.step} failed (mock)` });
        if (p.step === 'doublet_detection') {
          const flavor = String(p.params?.flavor ?? 'scrublet');
          const why = this.detState(mockPanel(MOCK_STEPS.find((q) => q.name === p.step)!, { flavor })).unavailable;
          if (why) throw valueError(why);
          if (this.failFlavors.has(flavor)) throw new BackendError({ type: 'StepFailed', message: `RuntimeError: ${flavor} failed (mock)\nsecond line` });
        }
        if (p.step === 'pca') {
          const width = Number(p.params?.n_comps) || 30;
          const at = MOCK_SUMMARY.obsm.findIndex((o) => o.key === 'X_pca');
          if (at >= 0) MOCK_SUMMARY.obsm[at] = { key: 'X_pca', width };
          else MOCK_SUMMARY.obsm.push({ key: 'X_pca', width });
        }
        const first = this.slotsOf(p.step)[0]?.id;
        let params = p.params;
        let attachedLooks: string[] = [];
        if (quick || p.step === 'celltypist') {
          const st = MOCK_STEPS.find((s) => s.name === p.step)!;
          const panel = this.adaptMock(st.name, mockPanel(st, p.params), p.params);
          if (panel.reason) throw valueError(panel.reason);
          params = Object.fromEntries(Object.entries(panel.params).map(([k, v]) => [k, v.value]));
          if (p.step === 'attach_metadata') attachedLooks = this.attach(params);
          if (p.step === GENE_INFO_STEP) params = this.attachGeneInfo(params);
          if (p.step === ROLES_STEP) params = this.rolesRun(params);
          if (p.step === TRANSFORM_STEP) params = this.transformRun(params);
          // the plugin records its resolved params and whether it normalized the counts
          if (p.step === 'celltypist') params = { ...this.celltypist(params), normalize: params.layer === 'counts' };
        }
        params = this.dev76.recorded(p.step, params); // a resource's file: `path_resource` (sclab dev76)
        if (umap) {
          params = umap.params;
          this.umapKeys(umap.runs, Number(umap.params.n_components));
        }
        // sclab dev121: the column "Match on" resolves to, the genes listed and found; none found: refused, as rpc
        if (MATCH_STEPS.includes(p.step)) params = { ...params, ...this.matchStep(p.step, p.params ?? {}, p.slot && p.slot !== first ? `slot:${p.slot}` : p.step) };
        // sclab records the step's description ("QC") in the history
        const shapeBefore: [number, number] = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
        const entry: HistoryEntry = { step: MOCK_STEPS.find((s) => s.name === p.step)?.description ?? p.step, params, status: 'success' as const, time: new Date().toISOString(), shape_before: shapeBefore, ...(p.slot && p.slot !== first ? { slot: p.slot as string } : {}) };
        if (p.step === GP) {
          try {
            this.addPseudotime(p.params ?? {}); // raises (no history entry) for a path it can't use
          } catch (e) {
            // sclab records the failed run; rpc raises StepFailed with its error ("ValueError: ...")
            if (e instanceof BackendError && e.message === AUTO_FAILED) throw new BackendError({ type: 'StepFailed', message: `ValueError: ${AUTO_FAILED}` });
            throw e;
          }
        }
        MOCK_SUMMARY.history.push(entry);
        if (p.step === 'qc') this.subsampled = false;
        if (p.step === 'qc' && this.afterQc !== 'fits') {
          MOCK_SUMMARY.n_obs = 82_140;
          this.used = 2.6 * GB; // QC's own peak grew the wasm memory
          this.live = 2.0 * GB;
        }
        if (p.step === 'subsample_cells') {
          MOCK_SUMMARY.n_obs = Math.min(MOCK_SUMMARY.n_obs, Number(p.params?.n) || 20_000);
          this.live = Math.min(this.live, 1.0 * GB);
          this.subsampled = true;
        }
        if (p.step === 'differential_expression') this.addDE(MOCK_SUMMARY.history.length - 1, (p.params?.groupby as string) || 'leiden', String(p.params?.name ?? '').trim());
        let done: string | null = null;
        if (p.step === 'gene_set_scores') done = this.geneSetScores(p.params ?? {}, entry);
        if (p.step === 'enrichment') {
          const deKey = typeof p.params?.de_key === 'string' ? p.params.de_key : (this.deList().at(-1)?.key ?? null);
          const de = p.params?.gene_lists != null ? null : (this.deList().find((d) => d.key === deKey) ?? null);
          const r = mockEnrichmentRun(p.params ?? {}, de, MOCK_SUMMARY.history.length - 1);
          entry.params = { ...entry.params, key_added: r.key };
          done = r.nSig ? `Enrichment · ${r.nSig.toLocaleString('en-US')} significant ${r.nSig === 1 ? 'term' : 'terms'}` : 'Enrichment · no significant terms';
        }
        const qcf = (p as { qc_filters?: Record<string, number> }).qc_filters;
        if (p.step === 'qc' && qcf && Object.keys(qcf).length) done = this.qcFilterRun(qcf, nObs0);
        entry.shape_after = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
        if (p.step === 'doublet_detection') this.detected(String(p.params?.flavor ?? 'scrublet'));
        result = { summary: { ...MOCK_SUMMARY, name: this.name, ...this.exprSummary() }, entry, plot: this.runPlot(p.step, p.slot) };
        if (p.step === GENE_INFO_STEP && params) (result as { done?: string | null }).done = geneInfoDone(params);
        if (done) (result as { done?: string | null }).done = done;
        if (attachedLooks.length) (result as { looks_categorical?: string[] }).looks_categorical = attachedLooks;
        break;
      case 'results.list':
        result = [...[...this.results.values()].map((r) => r.info), ...mockEnrichmentResults()];
        break;
      case 'enrichment.view':
        result = mockEnrichmentView(p as ParamsOf<'enrichment.view'>);
        break;
      case 'enrichment.top':
        result = mockEnrichmentTop(p as ParamsOf<'enrichment.top'>);
        break;
      case 'enrichment.table':
        result = mockEnrichmentTable(p as ParamsOf<'enrichment.table'>);
        break;
      case 'result.dot_rows': {
        const r = this.results.get(p.key);
        if (r) r.info = { ...r.info, dot_rows: structuredClone(p.rows) };
        result = { saved: !!r };
        break;
      }
      case 'result.table': {
        const r = this.results.get(p.key);
        if (!r) throw new BackendError({ type: 'KeyError', message: `No result ${p.key}` });
        let rows = r.rows.get(p.group) ?? [];
        if (p.max_padj != null) rows = rows.filter((x) => x[4] != null && (x[4] as number) <= p.max_padj);
        if (p.query) {
          const q = String(p.query).toLowerCase();
          const f = this.vf();
          const also = new Set<string>();
          for (const c of p.label_cols ?? []) {
            const col = f.cols.find((k) => k.name === c);
            col?.values.forEach((v, i) => v != null && String(v).toLowerCase().includes(q) && also.add(f.index[i]));
          }
          rows = rows.filter((x) => String(x[0]).toLowerCase().includes(q) || also.has(String(x[0])));
        }
        const ci = DE_COLS.indexOf(p.sort);
        if (ci >= 0) rows = [...rows].sort((a, b) => cmpNull(a[ci], b[ci]) * (p.desc ? -1 : 1));
        const off = p.offset ?? 0;
        result = { columns: DE_COLS, rows: rows.slice(off, off + (p.limit ?? 250)), total: rows.length, offset: off };
        break;
      }
      case 'obs.table':
        await sleep(60);
        result = frameTable((this.obsFrame ??= mockObs()), 'cell', 'text', p);
        break;
      case 'columns.list':
        await sleep(30);
        result = this.columns.list(p.axis, this.columnsHost());
        break;
      case 'embeddings.dependants':
        await sleep(30);
        result = Object.fromEntries((p.keys as string[]).map((k) => [k, mockDependants(MOCK_SUMMARY.history, k)]));
        break;
      case 'columns.categories':
        await sleep(30);
        try {
          result = this.columns.categories(p.axis, p.column, this.columnsHost());
        } catch (e) {
          throw new BackendError({ type: /not categorical/.test((e as Error).message) ? 'ValueError' : 'KeyError', message: (e as Error).message });
        }
        break;
      case 'obs.describe':
        await sleep(30);
        result = this.describeObs();
        break;
      case 'plot.keep_mask': {
        await sleep(30);
        const st = this.keepDropPanel(p.slot);
        const v = (k: string) => st.params[k]?.value as never;
        const sel = this.selMask({ filters: v('filters'), shape: v('shape'), not: v('not') });
        const mask = v('drop') ? sel.map((b) => b ^ 1) : sel;
        result = { mask, kept: countMask(mask), n_obs: mask.length, id: st.id };
        break;
      }
      case 'selection.count':
        await sleep(30);
        result = this.selCount(p as ParamsOf<'selection.count'>);
        break;
      case 'dataset_info.get':
        await sleep(30);
        result = this.dsInfo.get(p.by ?? null, p.columns ?? []);
        break;
      case 'genomes.features':
        result = { available: false };
        break;
      case 'genomes.count':
      case 'genomes.sniff':
        result = { available: false };
        break;
      // the reference library and gene sets (mockGeneSets: the JS mirrors of sclab's functions)
      case 'genomes.summary': {
        await sleep(20);
        try {
          const reg = mergeGenomes(readGenomesDoc(p.doc));
          result = { available: true, rows: assignSummary(reg, String(p.reference), this.vf().index, p.gene_tables ?? null), total: this.vf().index.length };
        } catch (e) {
          result = { available: true, error: e instanceof Error ? e.message : String(e) };
        }
        break;
      }
      case 'genomes.gene_ids': {
        const text = typeof p.text === 'string' ? p.text : this.tables.get(String(p.path));
        if (text === undefined) throw valueError('No such file or directory');
        result = { ids: gtfGeneIds(text) };
        break;
      }
      case 'gene_sets.validate':
        result = { errors: (p.items as unknown[]).map((x) => validateGeneSet(x) || null) };
        break;
      case 'gene_sets.parse':
        result = { genes: parseGeneList(String(p.text ?? '')) };
        break;
      case 'gene_sets.match':
        result = this.matchSets(p as ParamsOf<'gene_sets.match'>);
        break;
      case 'gene_sets.stage':
        result = this.staged.stage(String(p.key), p.item);
        break;
      case 'qc.filter_stats': {
        const obs = (this.obsFrame ??= mockObs());
        result = {
          columns: (p.columns as string[]).map((c) => {
            const col = obs.cols.find((x) => x.name === c && x.kind === 'number');
            return filterStat(c, col ? (col.values as (number | null)[]) : null, (p.max as Record<string, number | null> | undefined)?.[c]);
          }),
        };
        break;
      }
      case 'gene_sets.go': {
        const gaf = this.tables.get(String(p.gaf));
        const obo = this.tables.get(String(p.obo));
        if (gaf === undefined || obo === undefined) throw valueError('No such file or directory');
        const gafName = p.gaf_name ?? String(p.gaf).split('/').pop();
        const oboName = p.obo_name ?? String(p.obo).split('/').pop();
        opts?.onEvent?.({ type: 'progress', label: `Reading ${oboName}`, done: 0, total: obo.length });
        await sleep(this.gffMs);
        const onto = readObo(obo);
        if (!onto.terms.size) throw valueError(`No GO terms in ${oboName}`);
        opts?.onEvent?.({ type: 'progress', label: `Reading ${oboName}`, done: obo.length, total: obo.length });
        opts?.onEvent?.({ type: 'progress', label: `Reading ${gafName}`, done: gaf.length, total: gaf.length });
        const ann = readGaf(gaf, onto);
        if (!ann.size) throw valueError(`No GO annotations in ${gafName}`);
        const collections = goCollections(ann, onto, p.component ?? null, gafName);
        result = { collections, terms: Object.fromEntries(collections.map((c) => [c.source.kind === 'gaf' ? c.source.namespace : '', c.sets.length])), genes: ann.size, go_release: onto.data_version };
        break;
      }
      // sclab.lineage (mockLineage): the open dataset's record; refresh signs it again (not in view only)
      case 'lineage.read':
        await sleep(10);
        if (this.lin && p.refresh && !this.lazy) this.lin = ML.refresh(this.lin, this.content());
        result = { record: this.lin ? structuredClone(this.lin) : null };
        break;
      case 'lineage.write': {
        await sleep(10);
        const rec = parseLineage(p.record);
        const bad = rec ? ML.validate(rec) : 'the record is not a JSON object';
        if (bad) throw valueError(`Not a lineage record · ${bad}`);
        this.lin = this.lazy ? structuredClone(rec!) : ML.refresh(structuredClone(rec!), this.content());
        result = { record: structuredClone(this.lin) };
        break;
      }
      case 'lineage.save_as':
        await sleep(10);
        this.lin = ML.saveAs(this.lin, this.content(), p.name ?? null);
        result = { record: structuredClone(this.lin) };
        break;
      case 'table.columns': {
        await sleep(20);
        const t = this.readTable(p.path);
        const pv = this.preview({ path: p.path, on: p.on ?? null, key: null, target: 'obs' });
        const j = t.columns.indexOf(pv.on);
        const have = new Set(MOCK_SUMMARY.obs.map((c) => c.name));
        result = {
          name: pv.name,
          on: pv.on,
          n_rows: pv.n_rows,
          matched: pv.matched ?? 0,
          total: pv.total,
          columns: t.columns
            .filter((_, k) => k !== j)
            .map((name) => {
              const k = t.columns.indexOf(name);
              const vals = t.rows.map((r) => r[k] ?? '').filter((v) => v !== '');
              const num = vals.length > 0 && vals.every((v) => /^-?\d+(\.\d+)?(e-?\d+)?$/i.test(v));
              const uniq = [...new Set(vals)];
              return { name, type: num ? 'number' : uniq.length <= Math.max(50, vals.length / 2) ? 'category' : 'text', samples: uniq.slice(0, 3), in_dataset: have.has(name), differs: have.has(name) && name !== 'sample_id' } as const;
            }),
        };
        break;
      }
      case 'dataset_info.samples':
        await sleep(20);
        result = this.dsInfo.samples(p.by, p.columns ?? []);
        break;
      case 'selection.store': {
        await sleep(30);
        const n = (this.obsFrame ??= mockObs()).index.length;
        const m = new Uint8Array(n);
        for (const i of p.indices as number[]) {
          if (!Number.isInteger(i) || i < 0 || i >= n) throw valueError(`index ${i} out of range for ${n} cells`);
          m[i] = 1;
        }
        const id = `sel${this.masks.size + 1}`;
        this.masks.set(id, m);
        result = { id };
        break;
      }
      case 'obs.value_counts': {
        await sleep(30);
        const col = (this.obsFrame ??= mockObs()).cols.find((c) => c.name === p.column);
        if (!col) throw new BackendError({ type: 'LookupError', message: `column '${p.column}' missing` });
        const n = new Map<string, number>();
        for (const v of col.values) if (v != null) n.set(String(v), (n.get(String(v)) ?? 0) + 1);
        result = { values: [...n.keys()], counts: [...n.values()] };
        break;
      }
      case 'var.table':
        await sleep(40);
        result = frameTable(this.vf(), 'gene', 'gene', p);
        break;
      // gene aliases (mockGeneAliases; sclab_web.gene_info sniff / genomes / check)
      case 'gene_info.sniff': {
        const text = this.tables.get(String(p.path));
        const name = p.name ?? fileNameOf(String(p.path));
        result = text === undefined ? { role: null, format: null, n: null, source: '', release: '', genome: '', error: 'No such file or directory' } : sniffGeneInfo(name, text);
        break;
      }
      case 'gene_info.members': {
        await sleep(10);
        const read = (path: string | null | undefined) => {
          if (!path) return null;
          const text = this.tables.get(String(path));
          if (text === undefined) throw new Error('No such file or directory');
          return { name: fileNameOf(String(path)), text };
        };
        const v = this.vf();
        const blocks = (p.blocks as GeneInfoMemberSource[]).map((b) => {
          try {
            return { genome: b.genome, gene: read(b.path), aliases: read(b.aliases), gene_ids: b.gene_ids ?? null, alias_rows: b.alias_rows ?? null, genes: b.genes ?? null, id_column: b.id_column ?? null };
          } catch {
            return { genome: b.genome, gene: { name: 'missing.tsv', text: '' } };
          }
        });
        result = membersOf(v as never, blocks, p.key ?? null);
        break;
      }
      case 'genomes.detect_prefixes':
        await sleep(10);
        result = this.detectPrefixes(p);
        break;
      case 'gene_info.check': {
        const text = this.tables.get(String(p.path));
        const at = p.aliases ? this.tables.get(String(p.aliases)) : null;
        if (text === undefined || at === undefined) {
          result = { matched: 0, total: 0, status_counts: null, error: 'No such file or directory' };
          break;
        }
        const v = this.vf();
        try {
          const s = attachAliases(v as never, { name: fileNameOf(String(p.path)), text }, at != null ? { name: fileNameOf(String(p.aliases)), text: at } : null, { genome: p.genome ?? null, id_column: p.id_column ?? null, key: p.key ?? null, byTag: tagsGiven(MOCK_SUMMARY.history), inplace: false });
          result = { matched: s.matched as number, total: s.total as number, status_counts: (s.status_counts as never) ?? null, error: null };
        } catch (e) {
          result = { matched: 0, total: 0, status_counts: null, error: e instanceof Error ? e.message : String(e) };
        }
        break;
      }
      // Make gene table (mockGeneInfo: plain-text GFF3 / GTF of the library)
      case 'gene_table.scan':
      case 'gene_table.preview':
      case 'gene_table.make': {
        const text = this.tables.get(String(p.path));
        const name = String(p.path).split('/').pop() ?? String(p.path);
        opts?.onEvent?.({ type: 'progress', label: 'Reading', done: 0, total: text?.length ?? 0 });
        await sleep(this.gffMs);
        try {
          if (text === undefined) throw new Error('No such file or directory');
          result = method === 'gene_table.scan' ? gffScan(name, text) : method === 'gene_table.preview' ? gffPreview(text, p as never) : gffMake(name, text, p as never);
        } catch (e) {
          throw valueError(e instanceof Error ? e.message : String(e));
        }
        opts?.onEvent?.({ type: 'progress', label: 'Reading', done: text.length, total: text.length });
        break;
      }
      case 'var.label_info': {
        await sleep(20);
        const f = this.vf();
        const n = f.index.length;
        const step = Math.max(1, Math.floor(n / 500));
        const columns = f.cols
          .filter((c) => c.kind === 'text' && c.dtype !== 'bool')
          .map((c) => {
            const has = c.values.filter((v) => v != null && v !== '').length;
            const differs = c.values.filter((v, i) => v != null && v !== '' && String(v) !== f.index[i]).length;
            return { name: c.name, filled: has / n, differs: differs / n };
          });
        result = { n, sample: f.index.filter((_, i) => i % step === 0).slice(0, 500), columns, saved: this.geneLabelChoice };
        break;
      }
      case 'var.labels': {
        await sleep(30);
        const f = this.vf();
        const col = (c: string | null) => {
          const x = c ? f.cols.find((k) => k.name === c && k.kind === 'text') : undefined;
          return x ? x.values.map((v) => (v == null || v === '' ? null : String(v))) : null;
        };
        const d = col(p.descs);
        let descriptions: { codes: number[]; values: string[] } | null = null;
        if (d) {
          const values: string[] = [];
          const at = new Map<string, number>();
          const codes = d.map((v) => {
            if (v == null) return -1;
            if (!at.has(v)) at.set(v, values.push(v) - 1);
            return at.get(v)!;
          });
          descriptions = { codes, values };
        }
        result = { ids: [...f.index], names: col(p.names), alt: col(p.alt), descriptions, ...geneIdLabels(f as never, MOCK_SUMMARY.history) };
        break;
      }
      case 'var.label_save':
        await sleep(10);
        this.geneLabelChoice = p.auto ? null : { names: p.names ?? null, descs: p.descs ?? null };
        result = { ok: true };
        break;
      case 'table.export_info': {
        await sleep(30);
        const obs = p.table === 'obs';
        const f = obs ? (this.obsFrame ??= mockObs()) : this.vf();
        const q = (p.query ?? '').trim();
        const filtered = !obs && (p.tag || p.status);
        const hit = q || filtered ? frameRows(f, obs ? 'cell' : 'gene', { query: q || null, columns: p.scope, tag: obs ? null : p.tag, status: obs ? null : (p.status as FrameQuery['status']) }).rows : null;
        result = this.tableExport.info(f, MOCK_SUMMARY.history, MOCK_SUMMARY.name ?? 'dataset', p.table, hit);
        break;
      }
      case 'table.export_csv':
        await sleep(100);
        try {
          const obs = p.table === 'obs';
          const f = obs ? (this.obsFrame ??= mockObs()) : this.vf();
          const q = p.rows === 'shown' ? (p.query ?? '').trim() : '';
          const shown = p.rows === 'shown' && !obs;
          const { rows } = frameRows(f, obs ? 'cell' : 'gene', { query: q || null, sort: p.sort, desc: p.desc, columns: p.scope, tag: shown ? p.tag : null, status: shown ? (p.status as FrameQuery['status']) : null });
          result = this.tableExport.csv(f, MOCK_SUMMARY.history, p as ParamsOf<'table.export_csv'>, rows);
        } catch (e) {
          throw new BackendError({ type: 'ValueError', message: (e as Error).message.replace(/^ValueError: /, '') });
        }
        break;
      case 'plot.coords': {
        await sleep(30);
        const obs = (this.obsFrame ??= mockObs());
        const pl = (this.plotFrame ??= mockPlot(obs));
        let x: Float32Array;
        let y: Float32Array;
        if (p.data_key === 'metadata') {
          const col = (name: string) => {
            const c = obs.cols.find((o) => o.name === name && o.kind === 'number');
            if (!c) throw new BackendError({ type: 'LookupError', message: `column '${name}' missing` });
            return Float32Array.from(c.values, (v) => (v === null ? NaN : Number(v)));
          };
          x = col(p.x);
          // the Gene Expression step's plot: a gene on y
          y = p.gene_y ? mockGene(pl, p.y) : col(p.y);
        } else {
          const m = this.coordsOf(p.data_key);
          if (!m) throw new BackendError({ type: 'LookupError', message: `data '${p.data_key}' missing` });
          x = m[p.x].slice();
          y = m[p.y].slice();
          if (p.z != null) {
            if (!m[p.z]) throw new BackendError({ type: 'ValueError', message: `data '${p.data_key}' has ${m.length} components` });
            const z = m[p.z].slice();
            result = { n: pl.n, x, y, x_range: finiteRange(x), y_range: finiteRange(y), z, z_range: finiteRange(z) };
            break;
          }
        }
        result = { n: pl.n, x, y, x_range: finiteRange(x), y_range: finiteRange(y) };
        break;
      }
      case 'plot.color': {
        await sleep(30);
        const obs = (this.obsFrame ??= mockObs());
        const pl = (this.plotFrame ??= mockPlot(obs));
        if (p.gene) {
          if (!this.vf().index.includes(p.gene)) throw new BackendError({ type: 'LookupError', message: `gene '${p.gene}' missing` });
          const layer = p.layer ?? 'counts_log1p';
          if (layer !== 'X' && !MOCK_SUMMARY.layers.includes(layer)) throw new BackendError({ type: 'LookupError', message: `layer '${layer}' missing` });
          // a Zarr in view only reads genes from X only (rpc: gene_values), as the real backend
          if (this.lazy && layer === 'counts') throw new BackendError({ type: 'LookupError', message: `${LOAD_FIRST} · counts can't be read in view only` });
          let v = mockGene(pl, p.gene);
          if (layer === 'counts') v = v.map((a) => Math.round(Math.expm1(a)));
          else if (layer === 'X') {
            const mean = v.reduce((a, b) => a + b, 0) / v.length;
            const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) || 1;
            v = v.map((a) => (a - mean) / sd);
          }
          result = { kind: 'numeric', values: v, range: finiteRange(v), n_nan: 0, gene: p.gene, layer, layer_label: layer === 'X' ? MOCK_SUMMARY.x_name : layer };
          break;
        }
        const col = obs.cols.find((o) => o.name === p.column);
        const info = MOCK_SUMMARY.obs.find((o) => o.name === p.column);
        if (!col || !info) throw new BackendError({ type: 'LookupError', message: `column '${p.column}' missing` });
        if (info.kind === 'numeric') {
          const v = Float32Array.from(col.values, (a) => (a === null ? NaN : Number(a)));
          result = { kind: 'numeric', values: v, range: finiteRange(v), n_nan: v.filter(Number.isNaN).length, column: p.column };
          break;
        }
        const categories = this.categoriesOf(info);
        const at = new Map(categories.map((c, j) => [c, j]));
        const codes = Uint8Array.from(col.values, (a) => (a === null ? 255 : (at.get(String(a)) ?? 255)));
        const counts = categories.map(() => 0);
        for (const c of codes) if (c !== 255) counts[c]++;
        result = { kind: 'categorical', codes, categories, counts, na_code: 255, n_na: codes.filter((c) => c === 255).length, column: p.column };
        break;
      }
      case 'table.release':
        result = {};
        break;
      case 'genes.by_group':
      case 'genes.trend': {
        await sleep(60);
        result = this.genes(method, p);
        break;
      }
      case 'genes.code': {
        // a pinned Genes view's Code (rpc genes.code): the calls genes.by_group / genes.trend write, all cells
        const q = p.params ?? {};
        const layer: string = q.layer ?? 'counts_log1p';
        const label: string = layer === 'X' ? (MOCK_SUMMARY.x_name as string) : layer;
        if (p.kind === 'by_group') result = { code: byGroupCode(q.gene, q.groupby, layer, label, null, q.split_by || null, q.expr_threshold ?? 0, q.n_points ?? 0) };
        else if (p.kind === 'trend')
          result = {
            code: trendCode(q.gene, q.x_key, layer, label, null, q.bins ?? 20, q.binning ?? 'quantile', q.fit ?? null, q.frac ?? 0.3, q.roughness ?? 1, q.seed ?? 0, q.period ?? null, q.ci ?? 0.95, q.expr_threshold ?? 0),
          };
        else throw new BackendError({ type: 'ValueError', message: `unknown kind '${p.kind}'` });
        break;
      }
      case 'result.volcano': {
        const rows = this.results.get(p.key)?.rows.get(p.group) ?? [];
        const ok = rows.filter((x) => x[1] != null && x[4] != null && (p.max_padj == null || (x[4] as number) <= p.max_padj));
        result = { genes: ok.map((x) => x[0]), logfc: ok.map((x) => x[1]), neglog10_padj: ok.map((x) => -Math.log10(Math.max(x[4] as number, 1e-300))), y_kind: 'padj' as const };
        break;
      }
      case 'result.dotplot':
        await sleep(150);
        result = this.dotplot(p as ParamsOf<'result.dotplot'>);
        break;
      case 'result.xlsx': {
        if (!this.results.has(p.key)) throw new BackendError({ type: 'KeyError', message: `No result '${p.key}'` });
        await this.work(this.hang ? 20000 : 5000, 'Writing Excel', opts);
        if (this.xlsxFail) throw new BackendError({ type: 'ValueError', message: 'Mock export failure\nsecond line', traceback: 'Traceback (mock)\nValueError: Mock export failure' });
        result = { filename: `${p.key}.xlsx`, bytes: new TextEncoder().encode('mock xlsx (not a real workbook)\n') };
        break;
      }
      case 's3.save': {
        opts?.onEvent?.({ type: 'progress', label: 'Writing' });
        await this.work(1500, 'Writing', opts);
        const bytes = new Uint8Array(24 * 2 ** 20);
        for (let i = 0; i < bytes.length; i += 4096) bytes[i] = (i >> 12) & 255;
        this.mockSaves.set(p.job, { url: objectUrl({ ...p.target, prefix: '' }, p.target.key), fmt: p.fmt, bytes, resume: null });
        result = await this.mockUpload(p.job, opts);
        break;
      }
      case 's3.resume':
        if (!this.mockSaves.has(p.job)) throw new BackendError({ type: 'S3Upload', message: 'Nothing to resume', upload: { kind: 'other', done: 0, total: 0, resumable: false } });
        result = await this.mockUpload(p.job, opts);
        break;
      case 's3.discard': {
        const j = this.mockSaves.get(p.job);
        if (j?.resume) await discard(j.url, j.resume);
        this.mockSaves.delete(p.job);
        result = {};
        break;
      }
      case 'dataset.export_h5ad':
        await this.work(this.hang ? 20000 : 3000, 'Writing .h5ad', opts);
        if (this.xlsxFail) throw new BackendError({ type: 'ValueError', message: 'Mock export failure\nsecond line', traceback: 'Traceback (mock)\nValueError: Mock export failure' });
        result = { bytes: new TextEncoder().encode('mock h5ad (not a real file)\n') };
        break;
      case 'result.delete':
        this.results.delete(p.key);
        mockEnrichmentDelete(p.key);
        result = { deleted: p.key };
        break;
      case 'snapshot.status':
        result = { available: true, quota_bytes: 8 * GB, usage_bytes: this.snaps.size * 0.35 * GB, reason: null };
        break;
      case 'snapshot.save':
        if (p.dir === 'datasets') {
          // as the real snapshot.write: no copy of data waiting for its layer roles
          if (this.rolesPending()) throw new BackendError({ type: 'RuntimeError', message: SET_ROLES_FIRST });
          await this.work(1200, 'Saving to browser storage', opts);
          // `?savefail=room|folder` (sessions' save errors): every copy fails so
          if (this.saveFail === 'room') throw new BackendError({ type: 'QuotaExceededError', message: 'not enough browser storage' });
          if (this.saveFail === 'folder') throw new BackendError({ type: 'NotSaved', message: 'folder not allowed' });
          this.dsSnaps.set(p.id, this.summary());
          this.dsLin.set(p.id, this.lin ? structuredClone(this.lin) : null);
          if (p.meta) this.dsRecords.set(p.id, makeRecord(p.id, p.meta, 0.4 * GB));
          else this.dsRecords.delete(p.id);
          result = { id: p.id, bytes: 0.4 * GB, seconds: 1.2 };
          break;
        }
        await this.work(1500, 'Saving restore point', opts);
        this.snaps.clear(); // only the latest is kept
        this.snaps.add(p.id);
        result = { id: p.id, bytes: 0.35 * GB, seconds: 1.5 };
        break;
      case 'snapshot.annotate': {
        const r = this.dsRecords.get(p.id) ?? (p.meta && this.dsSnaps.has(p.id) ? makeRecord(p.id, p.meta, 0.4 * GB) : undefined);
        if (r) this.dsRecords.set(p.id, { ...r, ...(p.name !== undefined ? { name: p.name } : {}), ...(p.source ? { source: p.source } : {}) });
        result = {};
        break;
      }
      case 'snapshot.copy': {
        const src = this.dsSnaps.get(p.from);
        if (!src) throw new BackendError({ type: 'NotFoundError', message: `No copy ${p.from}` });
        await this.work(600, 'Copying browser copy', opts);
        this.dsSnaps.set(p.to, JSON.parse(JSON.stringify(src)));
        this.dsLin.set(p.to, structuredClone(this.dsLin.get(p.from) ?? null));
        if (p.meta) this.dsRecords.set(p.to, makeRecord(p.to, p.meta, 0.4 * GB));
        result = { id: p.to, bytes: 0.4 * GB, seconds: 0.6 };
        break;
      }
      case 'snapshot.restore':
        if (p.dir === 'datasets') {
          const s = this.dsSnaps.get(p.id);
          if (!s) throw new BackendError({ type: 'NotFoundError', message: `No copy ${p.id}` });
          // `?backend=mock&hang=1`: a slow read (a row's "Loading · 40 of 120 MB" stays); `restoreFails`, `?loadfail=1`: fails halfway
          if (this.restoreFails > 0 || this.loadFail) {
            this.restoreFails--;
            await this.work(400, 'Reading browser copy', opts);
            throw new BackendError({ type: 'OSError', message: 'browser copy unreadable' });
          }
          await this.work(this.hang ? 20000 : 800, 'Reading browser copy', opts);
          this.name = p.name ?? s.name;
          this.lazy = false;
          this.example = s.example ?? null;
          // the copy carries its lineage record (read with the data)
          this.lin = structuredClone(this.dsLin.get(p.id) ?? null);
          this.useWorkflow(p.workflow);
          result = { ...s, name: this.name, lazy: false };
          break;
        }
        if (!this.snaps.has(p.id)) throw new BackendError({ type: 'NotFoundError', message: `No restore point ${p.id}` });
        await this.work(800, 'Reading restore point', opts);
        this.useWorkflow(p.workflow);
        result = { ...MOCK_SUMMARY, name: this.name };
        break;
      case 'snapshot.list':
        result = p.dir === 'datasets' ? [...this.dsSnaps.keys()].map((id) => ({ id, bytes: 0.4 * GB })) : [...this.snaps].map((id) => ({ id, bytes: 0.35 * GB }));
        break;
      case 'snapshot.export':
        if (!this.dsSnaps.has(p.id)) throw new BackendError({ type: 'NotFoundError', message: `No copy ${p.id}` });
        await this.work(this.hang ? 20000 : 3000, 'Writing .h5ad', opts);
        result = { bytes: new TextEncoder().encode('mock h5ad (not a real file)\n') };
        break;
      case 'dataset.close':
        this.used = 0.2 * GB;
        this.live = 0.2 * GB;
        this.mergeIn.clear();
        result = {};
        break;
      case 'dataset.rename':
        this.name = p.name;
        result = this.summary();
        break;
      case 'dataset.bytes':
        result = { bytes: this.lazy ? this.lazyBytes : Math.round(1.1 * GB) };
        break;
      case 'merge.stage':
        if (p.snapshot && !this.dsSnaps.has(p.snapshot)) throw new BackendError({ type: 'CopyLost', message: `No copy ${p.snapshot}` });
        opts?.onEvent?.({ type: 'progress', label: `Reading ${p.name}` });
        await this.work(900, `Reading ${p.name}`, opts);
        this.mergeIn.set(p.key, { n_obs: 4212, n_vars: 20_138, name: p.name });
        result = { key: p.key, n_obs: 4212, n_vars: 20_138, bytes: 0.4 * GB };
        break;
      case 'merge.release': {
        const keep = new Set<string>(p.keep ?? []);
        const gone = [...this.mergeIn.keys()].filter((k) => !keep.has(k));
        for (const k of gone) this.mergeIn.delete(k);
        result = { released: gone.length, kept: [...this.mergeIn.keys()] };
        break;
      }
      case 'merge.preview':
      case 'merge.create': {
        // `inputs`: the open dataset (MOCK_SUMMARY's shape) and inputs read by merge.stage (4,212 x 20,138 each)
        const ins = p.inputs as { key: string; value: string; name: string }[];
        const vals = ins.map((i) => String(i.value).trim());
        if (vals.some((v) => !v)) throw new BackendError({ type: 'ValueError', message: 'Values required' });
        if (new Set(vals).size < vals.length) throw new BackendError({ type: 'ValueError', message: 'Values must differ' });
        const shape = (i: { key: string; name: string }) => {
          if (i.key === 'current') return { n_obs: MOCK_SUMMARY.n_obs, n_vars: MOCK_SUMMARY.n_vars };
          const m = this.mergeIn.get(i.key);
          if (!m) throw new BackendError({ type: 'LookupError', message: `${i.name} not read` });
          return m;
        };
        const shapes = ins.map(shape);
        const shared = Math.round(Math.min(...shapes.map((x) => x.n_vars)) * 0.92);
        const union = Math.round(Math.max(...shapes.map((x) => x.n_vars)) * 1.04);
        const n_obs = shapes.reduce((a, x) => a + x.n_obs, 0);
        const n_vars = p.join === 'inner' ? shared : union;
        if (method === 'merge.create') {
          await this.work(3000, 'Merging', opts);
          // each input's record (a live one's; one read from its file: none, sclab signs it), before they are freed
          const before = this.content();
          const inLin = ins.map((i, k) => ({ value: vals[k], rec: i.key === 'current' ? this.lin : (this.mergeIn.get(i.key)?.lin ?? null), c: i.key === 'current' ? before : { ...before, key: i.key, history: [], ...shapes[k] } }));
          this.mergeIn.clear();
          this.citeParents = ins.map((i, k) => mockParent(vals[k], i.key === 'current' ? MOCK_SUMMARY.history : []));
          this.citeFrom = MOCK_SUMMARY.history.length;
          this.name = p.name;
          this.lazy = false;
          this.useWorkflow(p.workflow);
          const entry = { step: 'merge', status: 'success', error: null, time: new Date().toISOString(), shape_before: null, shape_after: [n_obs, n_vars],
            params: { parents: ins.map((i, k) => ({ name: vals[k], history_hash: '0', source: null })), join: p.join, label: p.label, keys: vals, index_unique: '-', counts_layer: 'counts', equalize_depth: !!p.equalize_depth, random_state: 0 } };
          this.contentKey = `merge:${vals.join(',')}`;
          try {
            this.lin = ML.merged(inLin, p.label, { key: this.contentKey, n_obs, n_vars, history: [entry as unknown as HistoryEntry] }, p.lineage_ids ?? null);
          } catch (e) {
            throw valueError((e as Error).message);
          }
          result = { ...MOCK_SUMMARY, name: p.name, n_obs, n_vars, history: [entry], obsm: [], layers: ['counts'],
            obs: [{ name: p.label, kind: 'categorical', dtype: 'category', n_categories: ins.length }] };
          break;
        }
        await sleep(300);
        const med = ins.map((_, k) => [2845, 6310, 4102][k % 3]);
        const low = Math.min(...med);
        const rows = ins.map((i, k) => ({ key: i.key, name: i.name, value: vals[k], ...shapes[k], id_kind: 'Symbols',
          genes_dropped: p.join === 'inner' ? shapes[k].n_vars - shared : 0, genes_filled: p.join === 'outer' ? union - shapes[k].n_vars : 0, counts: 'Integer',
          median_counts: p.equalize_depth ? low : med[k], median_genes: Math.round(([1120, 2246, 1580][k % 3] * (p.equalize_depth ? low / med[k] : 1))),
          depth_ratio: p.equalize_depth ? 1 : med[k] / low, label_replaced: i.key === 'current' && MOCK_SUMMARY.obs.some((o) => o.name === p.label) }));
        const maxR = Math.max(...med) / low;
        const warnings = [
          ...(!p.equalize_depth && maxR >= 2 ? [`Depth differs ${maxR.toFixed(1)}× · Equalize depth thins to ${low.toLocaleString('en-US')} median counts`] : []),
          ...rows.filter((r) => r.label_replaced).map((r) => `${r.name} already has '${p.label}' · values replaced`),
        ];
        result = { n_obs, n_vars, shared_genes: shared, union_genes: union, join: p.join, label: p.label, equalize_depth: !!p.equalize_depth,
          // a column only the first input has (the label column is replaced, never listed)
          min_median_counts: low, max_depth_ratio: maxR, datasets: rows, columns_partial: p.label === 'cell_type' ? {} : { cell_type: [vals[0]] }, errors: [], warnings };
        break;
      }
      case 'snapshot.delete': {
        if (p.dir === 'datasets') {
          const n = p.id ? Number(this.dsSnaps.delete(p.id)) : this.dsSnaps.size;
          if (!p.id) this.dsSnaps.clear();
          if (p.id) this.dsRecords.delete(p.id);
          else this.dsRecords.clear();
          result = { deleted: n };
          break;
        }
        const n = p.id ? Number(this.snaps.delete(p.id)) : this.snaps.size;
        if (!p.id) this.snaps.clear();
        result = { deleted: n };
        break;
      }
      case 'step.action':
        await this.work(1000, `${p.action}`, opts);
        result = { summary: { ...MOCK_SUMMARY, name: this.name }, entry: { step: MOCK_STEPS.find((s) => s.name === p.step)?.description ?? p.step, params: p.params ?? {}, status: 'success' }, plot: null };
        break;
      case 'session.replay': {
        // sclab refuses, before applying anything, an entry whose lists a saved h5ad summarized (more than 50 items:
        // {"__summary__": "list", "len", "sha256"}): displayed and compared, not replayed
        // and (dev97) a gene table recorded without its source
        const sum = (p.entries as { step: string; params?: Record<string, unknown> }[]).flatMap((e, i) => {
          const why = hasSummary(e.params) ? 'summarized params (from adata.uns) cannot be replayed' : tableProblem(e.params);
          return why ? [`step ${i + 1} (${e.step}): ${why}`] : [];
        });
        if (sum.length) throw valueError(`Cannot replay the loaded history here, nothing was applied:\n${sum.join('\n')}`);
        this.dev76.replayCheck(p.entries);
        for (const [i, e] of (p.entries as { step: string; params?: Record<string, unknown> }[]).entries()) {
          await this.work(600, `Replaying ${i + 1}/${p.entries.length} · ${e.step}`, opts);
          // Attach gene info writes its columns again (its recorded params)
          if (e.step === GENE_INFO_TITLE || e.step === GENE_INFO_LEGACY || e.step === GENE_INFO_STEP) this.attachGeneInfo(e.step === GENE_INFO_LEGACY ? legacyGeneInfo(e.params ?? {}) : { ...e.params });
          // Split genomes applies its recorded rows as they are (nothing detected again)
          // (recorded before id_column: from var_names, as sclab's replay_params)
          if (isSplit(e.step)) this.splitStep({ id_column: null, ...(e.params ?? {}) } as unknown as SplitParams);
          if (e.step === STEP_DROP_EMBEDDINGS) {
            const keys = ((e.params?.keys ?? []) as string[]).filter((k) => MOCK_SUMMARY.obsm.some((o) => o.key === k));
            if (keys.length) {
              MOCK_SUMMARY.obsm = MOCK_SUMMARY.obsm.filter((o) => !keys.includes(o.key));
              this.obsmDirty = true;
            }
          }
          if (e.step === 'UMAP' && e.params?.presets) this.umapKeys(e.params.presets as UmapRun[], Number(e.params.n_components) || 2);
          // Edit Dataset Info writes its fields again
          if (e.step === 'Edit Dataset Info') this.dsInfo.write((e.params?.info ?? {}) as Record<string, unknown>);
          // a gene list step's panel then holds the column its entry recorded
          const listStep = MATCH_STEPS.find((s) => s === e.step || MOCK_STEPS.find((x) => x.name === s)?.description === e.step);
          if (listStep) this.matchHeld.set(listStep, { value: (e.params?.gene_key ?? null) as string | null });
        }
        result = { ...MOCK_SUMMARY, name: this.name };
        break;
      }
      case 'start_over.columns': {
        // the file's columns stay out; what a step of the mock wrote is a step's, any other column the user's
        await sleep(60);
        const base = new Set(BASE_OBS.map((c) => c.name));
        const steps = new Set(['leiden', 'qc_score', 'is_doublet']);
        result = {
          columns: MOCK_SUMMARY.obs.filter((c) => !base.has(c.name) || steps.has(c.name)).map((c) => ({ name: c.name, group: base.has(c.name) ? 'steps' : 'yours' })),
        };
        break;
      }
      case 'dataset.start_over': {
        // the source read again beside the open dataset: its columns, the kept ones joined on, the file's History and
        // "Started over" after it; a failure changes nothing
        await this.work(800, 'Reading file', opts);
        const keep = (p.keep ?? []) as string[];
        const have = new Map(MOCK_SUMMARY.obs.map((c) => [c.name, c]));
        const gone = keep.find((c) => !have.has(c));
        if (gone) throw valueError(`No column '${gone}'`);
        const before: [number, number] = [MOCK_SUMMARY.n_obs, MOCK_SUMMARY.n_vars];
        const kept = keep.map((c) => have.get(c)!);
        MOCK_SUMMARY.obs = [...BASE_OBS.filter((c) => !keep.includes(c.name)).map((c) => ({ ...c })), ...kept];
        MOCK_SUMMARY.n_obs = MOCK_N_OBS;
        this.subsampled = false;
        this.hvgSubset = false;
        this.resetSelectionEdits();
        MOCK_SUMMARY.history = [...JSON.parse(JSON.stringify(BASE_HISTORY)) as HistoryEntry[], { step: 'Started over', params: { kept: [...keep], id: `so${Date.now() % 1e6}` }, status: 'success', time: new Date().toISOString(), shape_before: before, shape_after: [MOCK_N_OBS, MOCK_SUMMARY.n_vars] }];
        // the source read again: read_adata's new record
        await this.mintLoad(undefined, this.name);
        result = this.summary();
        break;
      }
      case 'estimate.shape': {
        // Preprocess on this shape: Keep only HVGs about halves the full-pipeline peak (3.8 -> 1.9 GB, 3.4 -> 1.7 GB)
        await sleep(120);
        const pipeline = BASELINE + 64 * Number(p.nnz);
        const memory = Math.round(0.9 * pipeline);
        result = {
          memory_bytes: memory, hvg_memory_bytes: Math.round(memory - pipeline / 2), n_top_genes: Math.min(2000, Number(p.n_vars)),
          n_methods: defaultHvgMethods(),
          basis: `~ ${(memory / 1e9).toFixed(2)} GB: mock`, hvg_basis: `~ ${((memory - pipeline / 2) / 1e9).toFixed(2)} GB: mock, keeping ≤4k HVGs (2000 assumed × 2 methods)`,
        };
        break;
      }
      case 'estimate.pipeline':
        await sleep(150);
        result = this.pipelineEstimate();
        break;
      case 'citations.list':
        await sleep(40);
        result = mockCitations(this.citeHistory(), this.citeParents, this.example);
        break;
      case 'citations.export':
        await sleep(40);
        result = mockCitationExport(this.citeHistory(), this.citeParents, p.format, this.example);
        break;
      case 'dataset.example': {
        // as sclab_web.citations.set_example: every field, non-empty; again replaces the mark
        const keys = ['id', 'name', 'source', 'source_url', 'license', 'license_url', 'citation'] as const;
        const missing = keys.filter((k) => typeof p[k] !== 'string' || !p[k].trim());
        if (missing.length) throw valueError(`example: missing ${missing.join(', ')}`);
        this.example = Object.fromEntries(keys.map((k) => [k, p[k].trim()])) as unknown as ExampleMark;
        result = { example: { ...this.example } };
        break;
      }
      case 'session.code':
        result = { code: '# Generated by sclab (mock)\nimport sclab.io\nimport sclab.preprocess\n\nadata = sclab.io.read_adata("data.h5ad")\n' };
        break;
      case 'views.load': {
        await sleep(20);
        const ok = MOCK_SUMMARY.history.filter((h) => !h.status || h.status === 'success').length;
        // a view without the app's pin point: the mock can't hash the history, so the latest
        const views = (JSON.parse(this.views) as ViewSpec[]).map((v) => (typeof v.web?.history_success === 'number' ? v : { ...v, web: { ...v.web, history_success: ok } }));
        result = { views };
        break;
      }
      case 'views.save': {
        const saved = (p.views as ViewSpec[]).filter((v) => v.source === 'controls' || v.source === 'gene' || v.source === 'genes');
        this.views = JSON.stringify(saved);
        result = { saved: saved.length };
        break;
      }
      case 'table.upload': {
        await sleep(150);
        let name: string;
        let text: string;
        if (p.file) {
          name = p.name;
          text = /\.gz$/i.test(name) ? await new Response((p.file as Blob).stream().pipeThrough(new DecompressionStream('gzip'))).text() : await (p.file as Blob).text();
          name = name.replace(/\.gz$/i, '');
        } else {
          // a URL: a synthetic table of the mock's barcodes (all cells but the first 44), as if downloaded
          name = p.name ?? (String(p.url).split('/').pop() || 'annotations.csv');
          const obs = (this.obsFrame ??= mockObs());
          const types = ['CD4 T', 'B', 'Monocyte', 'NK', 'CD8 T'];
          text = ['barcode,cell_type,donor', ...obs.index.slice(44).map((b, i) => `${b},${types[i % types.length]},D${1 + (i % 3)}`)].join('\n');
        }
        const path = `uploads/${name.replace(/[/\\]/g, '_')}`;
        this.tables.set(path, text);
        result = { path, name: path.slice('uploads/'.length), bytes: text.length };
        break;
      }
      case 'table.preview':
        await sleep(60);
        result = this.preview(p as ParamsOf<'table.preview'>);
        break;
      case 'debug.sleep':
        await this.work(p.seconds * 1000, 'Sleeping', opts);
        result = { slept: p.seconds };
        break;
      case 'debug.umap_grid':
        result = await this.umapGrid(p as ParamsOf<'debug.umap_grid'>, opts);
        break;
      case 'pseudotime.signal':
        await sleep(400);
        result = this.gp.signal((this.plotFrame ??= mockPlot((this.obsFrame ??= mockObs()))), p as ParamsOf<'pseudotime.signal'>, this.gpCells(p as ParamsOf<'pseudotime.signal'>));
        break;
      case 'pca.variance': {
        await sleep(40);
        const ratio = Array.from({ length: 50 }, (_, i) => 0.12 * Math.exp(-i / 6) + 0.004);
        const sum = ratio.reduce((a, b) => a + b, 0);
        const norm = ratio.map((r) => (r / sum) * 0.82);
        let run = 0;
        result = { ratio: norm, cumulative: norm.map((r) => (run += r)) };
        break;
      }
      case 'pseudotime.curve':
        await sleep(60);
        result = this.gp.curve(p.key);
        break;
      case 'pseudotime.path_closed':
        result = pathClosed({ path: (p as ParamsOf<'pseudotime.path_closed'>).path, basis: '', dims: [0, 1] });
        break;
      case 'pseudotime.estimate_start':
        await sleep(150);
        // rpc: the counts layer is summed without obs total_counts, which a Zarr in view only must load first
        if (this.lazy && !MOCK_SUMMARY.obs.some((o) => o.name === 'total_counts')) throw new BackendError({ type: 'RuntimeError', message: LOAD_FIRST });
        result = this.gp.estimateStart(p.key, p.smoothing ?? 1e-4, this.totalCounts());
        break;
      default:
        throw new BackendError({ type: 'NotImplementedError', message: `Unknown method ${method}` });
    }
    this.memory();
    return result as ResultOf<M>;
  }
}
