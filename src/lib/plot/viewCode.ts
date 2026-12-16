// Python for a pinned view: sclab's own view code (sclab.dataset.plotter._views.view_code, the "Code" of a view card in
// the notebook), written here for 2D scatters because that module needs ipywidgets and plotly, which Pyodide lacks.
// It draws the view with plotly express from `adata`; as sclab's, no "Emphasize values" sizes and no selection.
// 1D views (the app's own, web.dist): a histogram, violins (Split by: split violins for 2 values, else dodged) or
// strips (with their Color by; a number or a gene: a scatter jittered as the app jitters the strips).
import type { DatasetSummary, ViewSpec } from '../backend';
import { defaultLayer, nValues } from '../state/genes';
import { axisIndex, embeddings, stripColorOf, varName, varParts, type DistSpec } from '../state/plots.svelte';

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

/** `adata[:, gene]` in `layer` (null: the default layer) summed to one value per cell. */
function geneExpr(gene: string, layer: string | null, summary: DatasetSummary | null): Name {
  const l = layer ?? defaultLayer(summary);
  const X = l === 'X' ? 'X' : `layers[${literal(l)}]`;
  return new Name(`np.asarray(adata[:, ${literal(gene)}].${X}.sum(axis=1)).ravel()`);
}

/** A 1D view (web.dist) as code: the frame's lines, the plotly express call and its keywords, the lines after it. */
function distParts(spec: ViewSpec, d: DistSpec, summary: DatasetSummary | null): { lines: string[]; func: string; kw: [string, unknown][]; after: string[] } {
  const key = String(spec.controls.data_key);
  const width = embeddings(summary).find((o) => o.key === key)?.width ?? 0;
  const p = varParts(d.v);
  const name = varName(key, d.v, width || Infinity) || 'value';
  const lines: string[] = [];
  if (p?.t === 'obs') lines.push(`df = adata.obs[[${literal(p.name)}]].copy()`);
  else {
    const vals = p?.t === 'gene' ? geneExpr(p.name, d.layer, summary) : new Name(`adata.obsm[${literal(key)}][:, ${axisIndex(key, p?.name ?? '', width || Infinity)}]`);
    lines.push('df = ' + call('pd.DataFrame', [{ [name]: vals }], [['index', new Name('adata.obs_names')]]));
  }
  const scale = p?.t === 'comp' ? 'linear' : (d.scale ?? 'linear');
  // Log (x+1): plotly has no such axis, the values are plotted as log10(1 + x)
  if (scale === 'log1p') lines.push(`df[${literal(name)}] = np.log10(1 + df[${literal(name)}])`);
  const col = (c: string) => lines.push(`df[${literal(c)}] = adata.obs[${literal(c)}]`);
  const kw: [string, unknown][] = [];
  let func = 'px.histogram';
  const after: string[] = [];
  if (!d.group) {
    kw.push(['x', name]);
    if (d.bins !== 'auto') kw.push(['nbins', Number(d.bins)]);
    if (d.hist === 'density') kw.push(['histnorm', 'probability density']);
    if (scale === 'log') kw.push(['log_x', true]);
  } else {
    if (d.group !== name) col(d.group);
    kw.push(['x', d.group], ['y', name]);
    if (d.gkind === 'violin') {
      func = 'px.violin';
      if (d.split) {
        col(d.split);
        kw.push(['color', d.split]);
        // two values: split violins, the first value left
        if (nValues(summary, d.split) === 2) after.push('for trace, side in zip(fig.data, ["negative", "positive"]):', '    trace.side = side', 'fig.update_layout(violinmode="overlay")');
      }
      kw.push(['box', true]);
    } else {
      func = 'px.strip';
      const by = stripColorOf(d);
      if (by === 'group') kw.push(['color', d.group]);
      else if (by !== 'none') {
        const gene = by.startsWith('gene:') ? by.slice(5) : '';
        const c = by.slice(by.indexOf(':') + 1);
        if (gene) lines.push(`df[${literal(gene)}] = ${geneExpr(gene, d.color_layer ?? null, summary).text}`);
        else if (c !== d.group && c !== name) col(c);
        const numeric = !!gene || summary?.obs.find((o) => o.name === c)?.kind === 'numeric';
        // plotly's strip takes categories only: a number colors a scatter, its x the group's code plus a uniform jitter
        // (fixed seed) over the app's strip width (±0.31 of a group), the groups named on the axis
        if (numeric) {
          func = 'px.scatter';
          const xj = [name, c, d.group].includes('x') ? 'x_jitter' : 'x';
          // the groups with cells, in category order (as the app places them)
          lines.push(
            `df = df.dropna(subset=${literal([name, d.group])})`,
            `groups = pd.Categorical(df[${literal(d.group)}]).remove_unused_categories()`,
            'rng = np.random.default_rng(0)',
            `df[${literal(xj)}] = groups.codes + rng.uniform(-0.31, 0.31, len(df))`,
          );
          kw[0] = ['x', xj];
          kw.push(['color', c], ['color_continuous_scale', d.colormap ?? (gene ? 'Oryel' : 'viridis')], ['hover_data', [d.group]]);
          after.push(
            call('fig.update_xaxes', [], [
              ['tickvals', new Name('list(range(len(groups.categories)))')],
              ['ticktext', new Name('list(groups.categories)')],
              ['title_text', d.group],
            ]),
          );
        } else kw.push(['color', c]);
      }
    }
    if (scale === 'log') kw.push(['log_y', true]);
  }
  return { lines, func, kw, after };
}

export function viewCode(spec: ViewSpec, summary: DatasetSummary | null): string {
  if (spec.controls.n_dimensions === '1D' && spec.web?.dist) return distCode(spec, spec.web.dist as DistSpec, summary);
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

/** Python for a 1D view: the values (and the group, Split by and color columns) in a frame, then the figure. */
function distCode(spec: ViewSpec, d: DistSpec, summary: DatasetSummary | null): string {
  const { lines, func, kw, after } = distParts(spec, d, summary);
  const c = spec.controls as Record<string, any>;
  kw.push(['title', String(c.data_key)], ['template', 'simple_white']);
  const [w, h] = spec.web?.size ?? [c.plot_width || 0, c.plot_height || 600];
  kw.push(['height', Math.round(h)]);
  if (w) kw.push(['width', Math.round(w)]);
  lines.push('fig = ' + call(func, [new Name('df')], kw));
  lines.push(...after);
  lines.push('fig');
  const code = lines.join('\n');
  const header = [`# ${spec.name}: the pinned view, drawn with plotly express`, "# adata: this dataset's AnnData"];
  if (/\bnp\./.test(code)) header.push('import numpy as np');
  if (/\bpd\./.test(code)) header.push('import pandas as pd');
  header.push('import plotly.express as px');
  return `${header.join('\n')}\n\n${code}\n`;
}
