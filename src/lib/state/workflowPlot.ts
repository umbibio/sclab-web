// The main plot and the workflow's plot defaults (HANDOFF "Workflows": `[plot]` and a slot's `plot`; no notice).
// Pure. Of sclab's plot controls (workflows.PLOT_KEYS) the app applies the two the rule is about: `data_key` (an obsm
// key, or "metadata") and `color` (an obs column). A value the open data lacks is ignored (the next layer decides).
//
// After a step, per control (data, color), the first that names a usable value wins:
//   1. the step's own `plot`      (the slot's; overrides the built-in rule; stops after a hand edit)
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
  /** the workflow's `[plot]`, and the slot's `plot` (null when the step ran outside a slot) */
  workflow: PlotSpec;
  slot: PlotSpec;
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
    data: pick(dataOf(i.slot), stepEmbedding(i.step, i.params, i.before, i.now), newData(dataOf(i.workflow))),
    color: pick(colorOf(i.slot), stepColor(i.step, i.params, i.columns), newColor(colorOf(i.workflow))),
  };
}

/** The workflow's `[plot]` at dataset open or on a workflow switch: the data and the color it names, where the data has
 *  them (an embedding key or "metadata"; an obs column). */
export function openPlot(spec: PlotSpec, embeddingKeys: string[], columns: string[]): { data: string | null; color: string | null } {
  return { data: find([...embeddingKeys, 'metadata'], text(spec, 'data_key')), color: find(columns, text(spec, 'color')) };
}
