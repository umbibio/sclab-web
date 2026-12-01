// Backend protocol: the request/response/event messages the app exchanges with a Python
// backend. The same shapes travel over postMessage (Pyodide worker) and, later, a Jupyter
// kernel comm. Every Python-side method is dispatched by src/py/sclab_web/rpc.py.

// ---------- data shapes ----------

export type ObsKind = 'categorical' | 'numeric' | 'bool' | 'text';

export interface ObsColumn {
  name: string;
  kind: ObsKind;
  dtype: string;
  /** categorical only */
  n_categories?: number;
}

export interface ObsmEntry {
  key: string;
  width: number;
}

/** One entry of uns["sclab"]["history"] (sclab.dataset.processor._history). */
export interface HistoryEntry {
  step: string;
  params: Record<string, unknown>;
  status?: 'success' | 'failed';
  error?: string | null;
  /** ISO 8601 */
  time?: string | null;
  shape_before?: [number, number] | null;
  shape_after?: [number, number] | null;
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
  layers: string[];
  obsm: ObsmEntry[];
  obsp: string[];
  uns_keys: string[];
  history: HistoryEntry[];
}

export interface EnvInfo {
  sclab: string;
  python: string;
  pyodide: string | null;
}

/** Step parameter schema, see docs/contracts/step-schema.md. */
export type SourceRef = { source: string };

export interface ParamSchema {
  type: 'Int' | 'Float' | 'Bool' | 'Text' | 'Choice' | 'IntRange';
  name: string;
  label: string;
  help: string;
  visible: boolean | SourceRef;
  enabled: boolean | SourceRef;
  omit_hidden: boolean;
  default: unknown;
  [field: string]: unknown;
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

export interface StepSchema {
  name: string;
  label: string;
  short_label: string;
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
}

export interface PanelState {
  params: Record<string, ParamState>;
  reason: string | null;
  warning: string | null;
  error: string | null;
  tool: string | null;
  running: boolean;
  actions: Record<string, { enabled: boolean; tooltip: string }>;
}

// ---------- methods ----------

/** Where a dataset comes from. `file` is read by the backend's host side (JS) into its FS. */
export type DatasetSource =
  | { kind: 'url'; url: string; name?: string }
  | { kind: 'file'; file: File };

export interface Methods {
  'env.info': { params: Record<string, never>; result: EnvInfo };
  'dataset.open': { params: { source: DatasetSource }; result: DatasetSummary };
  'dataset.summary': { params: Record<string, never>; result: DatasetSummary };
  'steps.list': { params: Record<string, never>; result: StepSchema[] };
  'step.panel_state': { params: { step: string; params?: Record<string, unknown> }; result: PanelState };
  'step.run': { params: { step: string; params: Record<string, unknown> }; result: DatasetSummary };
  /** Test hook: sleeps in Python (in short slices) so Cancel can be exercised. */
  'debug.sleep': { params: { seconds: number }; result: { slept: number } };
}

export type Method = keyof Methods;
export type ParamsOf<M extends Method> = Methods[M]['params'];
export type ResultOf<M extends Method> = Methods[M]['result'];

// ---------- events ----------

export type BootPhase = 'isolation' | 'download' | 'start' | 'ready';

export type BackendEvent =
  | { type: 'boot'; phase: BootPhase; status: 'running' | 'ok' | 'skipped' | 'failed'; done?: number; total?: number; message?: string }
  | { type: 'progress'; label: string; done?: number; total?: number }
  | { type: 'log'; stream: 'stdout' | 'stderr'; text: string }
  | { type: 'memory'; used: number; limit: number };

// ---------- errors ----------

export interface BackendErrorInfo {
  /** Python exception type, or 'Cancelled' / 'Stopped' / 'BackendError' */
  type: string;
  message: string;
  traceback?: string;
}

export class BackendError extends Error {
  readonly type: string;
  readonly traceback?: string;
  constructor(info: BackendErrorInfo) {
    super(info.message);
    this.type = info.type;
    this.traceback = info.traceback;
  }
}

// ---------- wire format (worker <-> client) ----------

export type WireToWorker =
  | { kind: 'boot'; base: string; interruptBuffer?: SharedArrayBuffer }
  | { kind: 'request'; id: number; method: Method; params: unknown };

export type WireFromWorker =
  | { kind: 'response'; id: number; ok: true; result: unknown }
  | { kind: 'response'; id: number; ok: false; error: BackendErrorInfo }
  | { kind: 'booted'; env: EnvInfo }
  | { kind: 'boot-failed'; error: BackendErrorInfo }
  | { kind: 'event'; id: number | null; event: BackendEvent };
