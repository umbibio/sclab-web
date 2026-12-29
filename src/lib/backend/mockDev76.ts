// The mock's sclab dev76 (the rpc in src/py/sclab_web/rpc.py): R methods (settings.r; an R entry refused on replay as
// UsesR), the counts layer's caveat, results viewers (a QC run's views), resources (one for Attach Metadata's Table,
// downloaded with progress) and plot presets. Switches for tests and the dev page: `?backend=mock&r=1` (a kernel with R),
// `floatcounts=1` (the counts layer isn't whole numbers), `resfail=1` (the download fails).
import { csvSafe } from '../csvSafe';
import type { CallOptions } from './backend';
import { BackendError } from './protocol';
import type { CountsWarning, DatasetSummary, HistoryEntry, PanelState, PlotPreset, ResourceInfo, ResultViewEntry } from './protocol';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const q = (k: string) => typeof location !== 'undefined' && new URLSearchParams(location.search).get(k) === '1';

/** rpc R_OFF / R_NONE */
export const MOCK_R_OFF = 'Uses R · turn on R methods in Settings › Backend';
export const MOCK_R_NONE = 'Uses R · needs a Jupyter kernel with R';
/** rpc counts_note of a float counts layer */
export const MOCK_COUNTS: CountsWarning = { layer: 'counts', reason: 'not whole numbers', text: "Layer counts doesn't look like raw counts · not whole numbers" };
/** the steps that read the counts layer */
const COUNTS_STEPS = new Set(['qc', 'preprocess', 'doublet_detection']);

export const MOCK_RESOURCE: Omit<ResourceInfo, 'cached'> = {
  name: 'example_metadata',
  description: 'Example cell metadata',
  size: 3_400_000,
  license: 'CC BY 4.0',
  citation: 'sclab',
  url: 'https://example.org/sclab/example_metadata.csv',
  sha256: 'a'.repeat(64),
  filename: 'example_metadata.csv',
  kind: 'table',
  plugin: 'mockplug',
};
const RESOURCE_PATH = `/home/pyodide/.cache/sclab/resources/${'a'.repeat(64)}/example_metadata.csv`;
/** the resource's file: a barcode column and a synthetic sample label */
const RESOURCE_TEXT = ['barcode,sample', ...Array.from({ length: 40 }, (_, i) => `${Array.from({ length: 8 }, (_, k) => 'ACGT'[(i >> (2 * k)) & 3]).join('')}-1,${i % 2 ? 'B' : 'A'}`)].join('\n') + '\n';

export const MOCK_PRESETS: PlotPreset[] = [
  { name: 'umap_clusters', label: 'UMAP by cluster', plot: { data_key: 'X_umap', color: 'leiden' }, when: 'obsm:X_umap', plugin: 'mockplug' },
  { name: 'qc_metrics', label: 'QC metrics', plot: { data_key: 'metadata', selected_axes_1: 'total_counts', selected_axes_2: 'n_genes' }, when: null, plugin: 'mockplug' },
];

/** The QC run's views: a group of a table (QC_ROWS rows, cut at max_rows), a figure and a note. */
export const QC_ROWS = 1500;
const qcRow = (i: number) => [`cell${i}`, 500 + ((i * 37) % 4000), 200 + ((i * 13) % 1500), i % 97 === 0 ? null : ((i * 7) % 100) / 10];
const QC_COLUMNS = ['cell', 'total_counts', 'n_genes_by_counts', 'pct_counts_mt'];

export class MockDev76 {
  /** sclab.settings.use_r in the mock's Python */
  useR = false;
  /** a kernel whose machine has R (`?r=1`; tests set it) */
  rAvailable = q('r');
  /** the counts layer isn't whole numbers (`?floatcounts=1`; tests set it) */
  floatCounts = q('floatcounts');
  /** the resource's download fails (`?resfail=1`; tests set it) */
  resFail = q('resfail');
  /** downloaded already */
  cached = false;
  /** the presets' plugin isn't installed: none apply */
  noPresets = false;

  constructor(private host: { history(): HistoryEntry[]; cancelled(): boolean; hasObsm(key: string): boolean; table?(path: string, text: string): void }) {}

  private rReason() {
    return this.rAvailable ? MOCK_R_OFF : MOCK_R_NONE;
  }

  /** The summary's caveat. */
  summary(s: DatasetSummary): DatasetSummary {
    return { ...s, counts_warning: this.floatCounts ? MOCK_COUNTS : null };
  }

  /** A panel as rpc adapts it: the R reason, the counts caveat, the File params' resources. */
  panel(step: string, values: Record<string, unknown> | undefined, panel: PanelState): PanelState {
    const out: PanelState = { ...panel, r_off: false, counts_warning: null };
    if (values?.backend === 'r' && !this.useR) {
      out.reason = this.rReason();
      out.r_off = true;
    }
    if (this.floatCounts && COUNTS_STEPS.has(step)) {
      out.counts_warning = MOCK_COUNTS;
      out.warning = [panel.warning, MOCK_COUNTS.text].filter(Boolean).join('; ');
    }
    if (step === 'attach_metadata' && out.params.path) {
      out.params = { ...out.params, path: { ...out.params.path, resources: [this.choice()] } };
    }
    return out;
  }

  private choice() {
    const { name, description, size, license, citation } = MOCK_RESOURCE;
    return { name, description, size, license, citation, cached: this.cached };
  }

  /** steps.list: Attach Metadata's Table offers the resource. */
  schemaResources<T extends { name: string; params: { name: string; [k: string]: unknown }[] }>(st: T): T {
    if (st.name !== 'attach_metadata') return st;
    return { ...st, params: st.params.map((p) => (p.name === 'path' ? { ...p, resources: [this.choice()] } : p)) };
  }

  /** A run's params: a resource's file records `<prefix>_resource` (Attach Metadata's `path`). */
  recorded(step: string, params: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
    if (step !== 'attach_metadata' || params?.path !== RESOURCE_PATH) return params;
    return { ...params, path_file: MOCK_RESOURCE.filename, path_sha256: MOCK_RESOURCE.sha256, path_size: MOCK_RESOURCE.size, path_resource: MOCK_RESOURCE.name };
  }

  /** session.replay: an entry recorded with an R backend while R is off is refused (rpc UsesR). */
  replayCheck(entries: { step: string; params?: Record<string, unknown> | null }[]) {
    const i = entries.findIndex((e) => e.params?.backend === 'r');
    if (i >= 0 && !this.useR) {
      throw new BackendError({ type: 'UsesR', message: `Cannot replay the loaded history here, nothing was applied:\nstep ${i + 1} (${entries[i].step}): ${this.rReason()}` });
    }
  }

  private views(maxRows: number | null): ResultViewEntry[] {
    const out: ResultViewEntry[] = [];
    this.host.history().forEach((e, i) => {
      if (e.step !== 'QC' || (e.status && e.status !== 'success')) return;
      const n = maxRows === null ? QC_ROWS : Math.min(maxRows, QC_ROWS);
      out.push({
        step: 'QC',
        result: `qc:${i}`,
        entry_index: i,
        viewer: 'qc_metrics',
        label: 'QC metrics',
        plugin: 'mockplug',
        view: {
          type: 'group',
          title: 'QC metrics',
          views: [
            { type: 'table', title: 'Per-cell metrics', columns: QC_COLUMNS, rows: Array.from({ length: n }, (_, k) => qcRow(k)), total_rows: QC_ROWS, download_name: 'qc_metrics' },
            { type: 'figure', title: 'Counts per cell', figure: { data: [{ type: 'histogram', x: Array.from({ length: 50 }, (_, k) => qcRow(k)[1]) }], layout: { height: 320 } } },
            { type: 'markdown', text: `**${QC_ROWS.toLocaleString('en-US')} cells** passed QC.` },
          ],
        },
      });
    });
    return out;
  }

  /** The dev76 methods; undefined for any other (the mock's switch answers it). */
  async call(method: string, p: Record<string, any>, opts?: CallOptions): Promise<{ result: unknown } | undefined> {
    switch (method) {
      case 'settings.r':
        if (p.use_r === true && !this.rAvailable) throw new BackendError({ type: 'ValueError', message: MOCK_R_NONE });
        if (typeof p.use_r === 'boolean') this.useR = p.use_r;
        return { result: { use_r: this.useR, available: this.rAvailable } };
      case 'results.views':
        return { result: this.views(p.max_rows === undefined ? 1000 : p.max_rows).filter((v) => !p.step || v.step === p.step) };
      case 'results.table': {
        const v = this.views(null).find((x) => x.result === p.result && x.viewer === p.viewer);
        const path: number[] = p.path ?? [];
        let view = v?.view;
        for (const i of path) view = view?.type === 'group' ? view.views[i] : undefined;
        if (!v || !view) throw new BackendError({ type: 'KeyError', message: `No view '${p.viewer}' of result '${p.result}'` });
        if (view.type !== 'table') throw new BackendError({ type: 'TypeError', message: `View '${p.viewer}' of result '${p.result}' is not a table` });
        if (p.format === 'json') return { result: view };
        const text = [view.columns, ...view.rows].map((r) => r.map((x) => (x === null ? '' : String(csvSafe(x)))).join(',')).join('\n') + '\n';
        return { result: { text, rows: view.rows.length, filename: `${view.download_name ?? 'table'}.csv` } };
      }
      case 'resources.list':
        return { result: !p.kind || p.kind === MOCK_RESOURCE.kind ? [{ ...MOCK_RESOURCE, cached: this.cached }] : [] };
      case 'resources.info':
        if (p.name !== MOCK_RESOURCE.name) throw new BackendError({ type: 'KeyError', message: `No resource '${p.name}'` });
        return { result: { ...MOCK_RESOURCE, cached: this.cached, path: RESOURCE_PATH } };
      case 'resources.get': {
        if (p.name !== MOCK_RESOURCE.name) throw new BackendError({ type: 'KeyError', message: `No resource '${p.name}'` });
        const downloaded = !this.cached;
        if (!this.cached) {
          const total = MOCK_RESOURCE.size!;
          for (let i = 1; i <= 10; i++) {
            if (this.host.cancelled()) throw new BackendError({ type: 'Cancelled', message: 'Download canceled' });
            opts?.onEvent?.({ type: 'progress', label: `Downloading ${p.name}`, done: Math.round((total * i) / 10), total });
            await sleep(30);
            if (this.resFail && i === 4) throw new BackendError({ type: 'OSError', message: `GET ${MOCK_RESOURCE.url}: HTTP 503` });
          }
          this.cached = true;
        }
        this.host.table?.(RESOURCE_PATH, RESOURCE_TEXT); // its content, for table.preview and a run
        return { result: { name: p.name, path: RESOURCE_PATH, bytes: MOCK_RESOURCE.size, downloaded } };
      }
      case 'plot.presets':
        return { result: this.noPresets ? [] : MOCK_PRESETS.filter((x) => !x.when || !x.when.startsWith('obsm:') || this.host.hasObsm(x.when.slice(5))) };
    }
    return undefined;
  }
}
