// The main plot and the workflow's plot defaults (HANDOFF "Workflows": `[plot]` and a slot's `plot`; no notice).
// Pure. Of sclab's plot controls (workflows.PLOT_KEYS) the app applies the two the rule is about: `data_key` (an obsm
// key, or "metadata") and `color` (an obs column). A value the open data lacks is ignored (the next layer decides).
//
// After a step, per control (data, color), the first that names a usable value wins:
//   1. the run's `plot`           (sclab dev75 step.run / step.action `plot`: what the step asked for, then its slot's
//                                  `plot`, merged by sclab; overrides the built-in rule; after a run it stops after a
//                                  hand edit, after an action (a button the user pressed for that plot) it never does)
//   2. the built-in rule          (stepPlot.ts: new embedding after PCA / UMAP, leiden after Cluster; always applies)
//   3. the workflow's `[plot]`    (only when this step made its value usable: the embedding key or obs column exists now
//                                  and did not before the run; stops after a hand edit)
// A step with no slot plot, no built-in rule and nothing newly usable leaves the plot as it is.
//
// At dataset open and on a workflow switch (`openPlot`) the workflow's `[plot]` applies as far as the data has the values.
// "Hand edit": the user changed the main plot's data or color by hand (plots.handEdited): the workflow's specs stop.

import { stepColor, stepEmbedding } from './stepPlot';

export type PlotSpec = Record<string, unknown> | null | undefined;

/** Where a choice came from: `workflow` ones are the quiet default (nothing to do when the plot already shows it). */
export type Choice = { value: string; from: 'step' | 'builtin' | 'workflow' } | null;

export interface StepPlotIn {
  step: string;
  params: Record<string, unknown> | null | undefined;
  /** plottable embedding keys before / after the run */
  before: string[];
  now: string[];
  /** obs columns the plot can color by, before / after the run */
  columnsBefore: string[];
  columns: string[];
  /** the workflow's `[plot]`, and the plot the run asked for (StepResult.plot: the step's requests and its slot's
   *  `plot`; null: none) */
  workflow: PlotSpec;
  requested: PlotSpec;
  /** the user changed the main plot's data or color by hand: the workflow's plot specs no longer apply */
  handEdited: boolean;
}

const text = (spec: PlotSpec, key: string): string | null => (typeof spec?.[key] === 'string' && spec[key] ? (spec[key] as string) : null);

/** The key in `keys` that `want` names (any case), else null. */
const find = (keys: string[], want: string | null) => (want ? keys.find((k) => k.toLowerCase() === want.toLowerCase()) ?? null : null);

const has = (keys: string[], k: string) => keys.some((x) => x.toLowerCase() === k.toLowerCase());

/** The data and color the main plot takes after a step. */
export function stepPlot(i: StepPlotIn): { data: Choice; color: Choice } {
  const spec = (s: PlotSpec) => (i.handEdited ? null : s);
  const data = [...i.now, 'metadata'];
  const dataOf = (s: PlotSpec) => find(data, text(spec(s), 'data_key'));
  const colorOf = (s: PlotSpec) => find(i.columns, text(spec(s), 'color'));
  // the workflow's value counts when this step made it usable (present now, absent before the run)
  const newData = (v: string | null) => (v && v !== 'metadata' && !has(i.before, v) ? v : null); // metadata always exists
  const newColor = (v: string | null) => (v && !has(i.columnsBefore, v) ? v : null);
  const pick = (own: string | null, builtin: string | null, wf: string | null): Choice =>
    own ? { value: own, from: 'step' } : builtin ? { value: builtin, from: 'builtin' } : wf ? { value: wf, from: 'workflow' } : null;
  return {
    data: pick(dataOf(i.requested), stepEmbedding(i.step, i.params, i.before, i.now), newData(dataOf(i.workflow))),
    color: pick(colorOf(i.requested), stepColor(i.step, i.params, i.columns), newColor(colorOf(i.workflow))),
  };
}

/** The workflow's `[plot]` at dataset open or on a workflow switch: the data and the color it names, where the data has
 *  them (an embedding key or "metadata"; an obs column). */
export function openPlot(spec: PlotSpec, embeddingKeys: string[], columns: string[]): { data: string | null; color: string | null } {
  return { data: find([...embeddingKeys, 'metadata'], text(spec, 'data_key')), color: find(columns, text(spec, 'color')) };
}

/** The rest of the controls a run asked for (StepResult.plot), on the data the plot shows after it (`dataKey`):
 *  `axes` (selected_axes_1..3 that name usable axes: numeric obs columns on "metadata", components of the embedding;
 *  three distinct components make it 3D), their `scales` (log_axes_1 / 2 on metadata), `violin` (metadata with a
 *  categorical and a numeric column, e.g. scBAMqc's rank_bin and mean_clip_frac: the 1D plot of the numeric one
 *  grouped by the other, as violins), `dims` (n_dimensions "2D" / "3D", when no axes decide it) and the marker
 *  settings. Axes are ignored when the plot named data the plot cannot show. Null: nothing to apply. */
export interface RequestedIn {
  dataKey: string;
  /** numeric obs columns; categorical ones (the 1D plot's Group by columns) */
  numeric: string[];
  groups: string[];
  /** whether `a` is a component of the embedding `dataKey` */
  axisOk: (a: string) => boolean;
}
export interface RequestedControls {
  axes?: [string, string] | [string, string, string];
  scales?: ['linear' | 'log', 'linear' | 'log'];
  violin?: { v: string; group: string };
  dims?: '2D' | '3D';
  marker_size?: number;
  marker_opacity?: number;
  emphasize_values?: boolean;
  aspect_equal?: boolean;
  enable_hover_info?: boolean;
}

export function requestedControls(spec: PlotSpec, i: RequestedIn): RequestedControls | null {
  if (!spec) return null;
  const out: RequestedControls = {};
  const num = (k: string, lo: number, hi: number) => {
    const v = spec[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi) (out as Record<string, unknown>)[k] = v;
  };
  num('marker_size', 0.1, 5);
  num('marker_opacity', 0, 1);
  for (const k of ['emphasize_values', 'aspect_equal', 'enable_hover_info'] as const) if (typeof spec[k] === 'boolean') out[k] = spec[k] as boolean;
  const want = text(spec, 'data_key');
  const onData = !want || want.toLowerCase() === i.dataKey.toLowerCase();
  const [a1, a2, a3] = ['selected_axes_1', 'selected_axes_2', 'selected_axes_3'].map((k) => text(spec, k));
  if (onData && i.dataKey === 'metadata') {
    const n1 = find(i.numeric, a1);
    const n2 = find(i.numeric, a2);
    const g1 = find(i.groups, a1);
    const g2 = find(i.groups, a2);
    const scale = (k: string) => (spec[k] === true ? 'log' : 'linear') as 'linear' | 'log';
    if (n1 && n2) {
      out.axes = [n1, n2];
      out.scales = [scale('log_axes_1'), scale('log_axes_2')];
    } else if ((g1 && n2) || (n1 && g2)) out.violin = g1 && n2 ? { v: `obs:${n2}`, group: g1 } : { v: `obs:${n1}`, group: g2! };
  } else if (onData && i.dataKey) {
    const ok = [a1, a2, a3].map((a) => (a && i.axisOk(a) ? a : null));
    if (ok[0] && ok[1] && ok[2] && new Set(ok).size === 3) out.axes = [ok[0], ok[1], ok[2]];
    else if (ok[0] && ok[1] && ok[0] !== ok[1]) out.axes = [ok[0], ok[1]];
  }
  const d = spec.n_dimensions;
  if (!out.axes && !out.violin && (d === '2D' || d === '3D')) out.dims = d;
  return Object.keys(out).length ? out : null;
}
