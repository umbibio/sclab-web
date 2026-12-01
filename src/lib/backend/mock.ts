// MockBackend: no Python. Fakes boot phases, a dataset and step panels shaped exactly like the
// real protocol, so UI work doesn't wait 30-70 s for Pyodide. Select with ?backend=mock.
import type { Backend, CallOptions } from './backend';
import {
  BackendError,
  type BackendEvent,
  type DatasetSummary,
  type EnvInfo,
  type Method,
  type PanelState,
  type ParamsOf,
  type ResultOf,
  type StepSchema,
} from './protocol';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GB = 2 ** 30;

const ENV: EnvInfo = { sclab: '0.5.0.dev (mock)', python: '3.13.2', pyodide: '314.0.7' };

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

const P = (o: Partial<StepSchema['params'][number]> & { type: StepSchema['params'][number]['type']; name: string; label: string }) => ({
  help: '',
  visible: true,
  enabled: true,
  omit_hidden: false,
  default: null,
  ...o,
});

export const MOCK_STEPS: StepSchema[] = [
  { name: 'QC', label: 'QC', short_label: 'QC', pipeline: true, order: 10, background: false, run_label: 'Run', actions: [],
    params: [
      P({ type: 'Choice', name: 'layer', label: 'Layer', default: { source: 'CountsLayer' } }),
      P({ type: 'Int', name: 'min_counts', label: 'Min counts', default: 500, min: 0 }),
      P({ type: 'Int', name: 'min_genes', label: 'Min genes', default: 200, min: 0 }),
      P({ type: 'Int', name: 'min_cells', label: 'Min cells', default: 3, min: 0 }),
    ] },
  { name: 'Preprocess', label: 'Preprocess', short_label: 'Preprocess', pipeline: true, order: 20, background: false, run_label: 'Run', actions: [],
    params: [P({ type: 'Int', name: 'n_top_genes', label: 'N top genes', default: 2000, min: 100 })] },
  { name: 'PCA', label: 'PCA', short_label: 'PCA', pipeline: true, order: 30, background: false, run_label: 'Run', actions: [],
    params: [P({ type: 'Int', name: 'n_comps', label: 'N components', default: 30, min: 2, max: 100 })] },
  { name: 'Integration', label: 'Integration', short_label: 'Integration', pipeline: true, order: 35, background: false, run_label: 'Run', actions: [], params: [] },
  { name: 'Neighbors', label: 'Neighbors', short_label: 'Neighbors', pipeline: true, order: 40, background: false, run_label: 'Run', actions: [],
    params: [P({ type: 'Int', name: 'n_neighbors', label: 'N neighbors', default: 20, min: 2 })] },
  { name: 'UMAP', label: 'UMAP', short_label: 'UMAP', pipeline: true, order: 50, background: false, run_label: 'Run', actions: [], params: [] },
  { name: 'Cluster', label: 'Cluster', short_label: 'Cluster', pipeline: true, order: 60, background: false, run_label: 'Run', actions: [],
    params: [P({ type: 'Float', name: 'resolution', label: 'Resolution', default: 1.0, min: 0.05, max: 5, step: 0.05 })] },
  { name: 'Doublet Detection', label: 'Doublet Detection', short_label: 'Doublets', pipeline: false, order: 70, background: false, run_label: 'Run', actions: [],
    params: [P({ type: 'Choice', name: 'method', label: 'Method', default: 'scrublet', options: ['scrublet', 'scDblFinder'] })] },
];

function mockPanel(step: StepSchema, values: Record<string, unknown> = {}): PanelState {
  const params: PanelState['params'] = {};
  for (const p of step.params) {
    let options: [string, unknown][] | undefined;
    let value = values[p.name] ?? p.default;
    if (p.name === 'layer') {
      options = [['X', null], ...MOCK_SUMMARY.layers.map((l): [string, unknown] => [l, l])];
      if (typeof value === 'object' && value !== null) value = 'counts';
    } else if (Array.isArray(p.options)) {
      options = (p.options as string[]).map((o): [string, unknown] => [o, o]);
    }
    params[p.name] = { value, visible: true, enabled: true, ...(options && { options }),
      ...(typeof p.min === 'number' && { min: p.min }), ...(typeof p.max === 'number' && { max: p.max }) };
  }
  const reason = step.name === 'Doublet Detection' && values.method === 'scDblFinder' ? 'Needs R (not available in the browser)' : null;
  return { params, reason, warning: null, error: null, tool: null, running: false, actions: {} };
}

export class MockBackend implements Backend {
  readonly kind = 'mock' as const;
  readonly label = 'Mock';
  readonly canInterrupt = true;
  private listeners = new Set<(e: BackendEvent) => void>();
  private cancelled = false;
  private used = 0.4 * GB;
  private name = MOCK_SUMMARY.name;

  subscribe(fn: (e: BackendEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(e: BackendEvent) {
    for (const fn of this.listeners) fn(e);
  }
  private memory() {
    this.emit({ type: 'memory', used: this.used, limit: 4 * GB });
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

  async stop(onEvent: (e: BackendEvent) => void) {
    this.cancelled = true;
    return this.boot(onEvent);
  }

  cancel() {
    this.cancelled = true;
  }

  private async work(ms: number, label: string, opts?: CallOptions) {
    this.cancelled = false;
    const steps = 20;
    for (let i = 0; i < steps; i++) {
      if (this.cancelled) throw new BackendError({ type: 'Cancelled', message: 'Cancelled' });
      opts?.onEvent?.({ type: 'progress', label, done: i, total: steps });
      if (i % 5 === 0) opts?.onEvent?.({ type: 'log', stream: 'stdout', text: `${label}: chunk ${i + 1}/${steps}` });
      await sleep(ms / steps);
    }
  }

  async call<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions): Promise<ResultOf<M>> {
    const p = params as Record<string, any>;
    let result: unknown;
    switch (method) {
      case 'env.info':
        result = ENV;
        break;
      case 'dataset.open': {
        await this.work(800, 'Reading file', opts);
        const src = p.source;
        const name = src.kind === 'file' ? src.file.name : (src.name ?? src.url.split('/').pop());
        this.used = 1.6 * GB;
        this.name = name;
        result = { ...MOCK_SUMMARY, name };
        break;
      }
      case 'dataset.summary':
        result = { ...MOCK_SUMMARY, name: this.name };
        break;
      case 'steps.list':
        result = MOCK_STEPS;
        break;
      case 'step.panel_state': {
        const step = MOCK_STEPS.find((s) => s.name === p.step);
        if (!step) throw new BackendError({ type: 'KeyError', message: `Unknown step: ${p.step}` });
        result = mockPanel(step, p.params);
        break;
      }
      case 'step.run':
        await this.work(4000, `Running ${p.step}`, opts);
        MOCK_SUMMARY.history.push({ step: p.step, params: p.params, status: 'success' });
        result = { ...MOCK_SUMMARY, name: this.name };
        break;
      case 'debug.sleep':
        await this.work(p.seconds * 1000, 'Sleeping', opts);
        result = { slept: p.seconds };
        break;
      default:
        throw new BackendError({ type: 'NotImplementedError', message: `Unknown method ${method}` });
    }
    this.memory();
    return result as ResultOf<M>;
  }
}
