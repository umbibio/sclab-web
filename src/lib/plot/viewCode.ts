// Python for a pinned view: sclab's own view code (sclab.dataset.plotter._views.view_code, the "Code" of a view card in
// the notebook), written here for 2D scatters because that module needs ipywidgets and plotly, which Pyodide lacks.
// It draws the view with plotly express from `adata`; as sclab's, no "Emphasize values" sizes and no selection.
import type { DatasetSummary, ViewSpec } from '../backend';
import { axisIndex, embeddings } from '../state/plots.svelte';

/** sclab's codegen line limit (_codegen.MAX_LINE) */
const MAX_LINE = 88;

class Name {
  constructor(readonly text: string) {}
}

/** Python source of a JSON-type value (sclab _codegen.literal). */
function literal(v: unknown): string {
  if (v instanceof Name) return v.text;
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (v === null || v === undefined) return 'None';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6)));
  if (Array.isArray(v)) return `[${v.map(literal).join(', ')}]`;
  return `{${Object.entries(v as Record<string, unknown>)
    .map(([k, x]) => `${JSON.stringify(k)}: ${literal(x)}`)
    .join(', ')}}`;
}

/** `func(arg, key=value)`, one argument per line if long (sclab _codegen.call). */
function call(func: string, args: unknown[], kwargs: [string, unknown][]): string {
  const parts = [...args.map(literal), ...kwargs.map(([k, v]) => `${k}=${literal(v)}`)];
  const line = `${func}(${parts.join(', ')})`;
  if (line.length <= MAX_LINE) return line;
  return [`${func}(`, ...parts.map((p) => `    ${p},`), ')'].join('\n');
}

export function viewCode(spec: ViewSpec, summary: DatasetSummary | null): string {
  const c = spec.controls as Record<string, any>;
  const gene = spec.source === 'gene' ? spec.gene : undefined;
  const key = String(c.data_key);
  const axes = [String(c.selected_axes_1 ?? ''), String(c.selected_axes_2 ?? '')];
  const colorby: string | null = gene ? gene.gene : (c.color ?? null);
  const lines: string[] = [];
  if (key === 'metadata') lines.push(`df = adata.obs[${literal(axes)}].copy()`);
  else {
    const width = embeddings(summary).find((o) => o.key === key)?.width ?? 0;
    const at = axes.map((a) => axisIndex(key, a, width || Infinity));
    const rows = new Name(`adata.obsm[${literal(key)}][:, ${literal(at)}]`);
    lines.push('df = ' + call('pd.DataFrame', [rows], [['index', new Name('adata.obs_names')], ['columns', axes]]));
  }
  if (gene) {
    const X = gene.layer === 'X' ? 'X' : `layers[${literal(gene.layer)}]`;
    lines.push(`df[${literal(colorby)}] = np.asarray(adata[:, ${literal(colorby)}].${X}.sum(axis=1)).ravel()`);
  } else if (colorby && !axes.includes(colorby)) lines.push(`df[${literal(colorby)}] = adata.obs[${literal(colorby)}]`);

  const kw: [string, unknown][] = [
    ['x', axes[0]],
    ['y', axes[1]],
  ];
  if (colorby) {
    kw.push(['color', colorby]);
    const numeric = summary?.obs.find((o) => o.name === colorby)?.kind === 'numeric';
    if (gene) kw.push(['color_continuous_scale', gene.colorscale ?? 'Oryel']);
    else if (numeric) kw.push(['color_continuous_scale', spec.web?.colorscale ?? 'viridis']);
  }
  if (c.log_axes_1) kw.push(['log_x', true]);
  if (c.log_axes_2) kw.push(['log_y', true]);
  // Log (x+1) (web.scales): plotly has no such axis, the column is plotted as log10(1 + x)
  const sc = spec.web?.scales;
  if (key === 'metadata') for (const [k, a] of [[sc?.x, axes[0]], [sc?.y, axes[1]]] as const) if (k === 'log1p' && a) lines.push(`df[${literal(a)}] = np.log10(1 + df[${literal(a)}])`);
  if (typeof c.marker_opacity === 'number' && c.marker_opacity < 1) kw.push(['opacity', c.marker_opacity]);
  kw.push(['render_mode', 'webgl'], ['title', key], ['template', 'simple_white']);
  const [w, h] = spec.web?.size ?? [c.plot_width || 0, c.plot_height || 600];
  kw.push(['height', Math.round(h)]);
  if (w) kw.push(['width', Math.round(w)]);
  lines.push('fig = ' + call('px.scatter', [new Name('df')], kw));
  const px = Math.round((spec.settings?.marker_px ?? 8) * 100) / 100;
  lines.push(`fig.update_traces(marker_size=${literal(px)})`);
  if (c.aspect_equal) lines.push('fig.update_yaxes(scaleanchor="x", scaleratio=1)');
  const r = spec.ranges;
  if (r && (r.x || r.y)) {
    const zoom: [string, unknown][] = [];
    if (r.x) zoom.push(['xaxis_range', r.x]);
    if (r.y) zoom.push(['yaxis_range', r.y]);
    lines.push(call('fig.update_layout', [], zoom));
  }
  lines.push('fig');
  const code = lines.join('\n');
  const header = [`# ${spec.name}: the pinned view, drawn with plotly express`, "# adata: this dataset's AnnData"];
  if (/\bnp\./.test(code)) header.push('import numpy as np');
  if (/\bpd\./.test(code)) header.push('import pandas as pd');
  header.push('import plotly.express as px');
  return `${header.join('\n')}\n\n${code}\n`;
}
