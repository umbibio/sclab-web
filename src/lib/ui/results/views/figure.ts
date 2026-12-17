// A plotly figure view (docs/contracts/sclab-dev76-ui.md §3): full width of the pane, the figure's layout height else
// FIGURE_HEIGHT; the app's font and background, the figure's own colors; the mode bar reduced to Download PNG and SVG.
// plotly.js loads on the first figure shown (a chunk of its own, never in the app's first bundle).
import type { ResultView } from '../../../backend';

export type FigureView = Extract<ResultView, { type: 'figure' }>;

/** Height of a figure whose layout gives none (px). */
export const FIGURE_HEIGHT = 420;

/** The strings the figure adds ("invented": the spec named the buttons, not their text). */
export const FIGURE_TEXT = {
  png: 'Download PNG',
  svg: 'Download SVG',
  cantShow: (why: string) => `Can't show the figure · ${why}`,
};

/** What the figure takes from the app: its font and ink (CSS variables of the page). */
export interface FigureTheme {
  font: string;
  ink: string;
}

export function figureTheme(el: Element): FigureTheme {
  const css = getComputedStyle(el);
  return { font: css.fontFamily, ink: css.getPropertyValue('--sc-ink').trim() || css.color };
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

/** The figure's height: its layout's, else FIGURE_HEIGHT. */
export function figureHeight(fig: FigureView['figure']): number {
  const h = obj(fig.layout).height;
  return typeof h === 'number' && Number.isFinite(h) && h > 0 ? h : FIGURE_HEIGHT;
}

/** The layout plotly draws: the figure's own, with the pane's width (no fixed width, autosize), its height, the app's
 *  font (family and color) and a clear background (paper and plot area; the template's included), so the pane shows
 *  through. Trace and colorway colors stay the figure's. */
export function figureLayout(fig: FigureView['figure'], theme: FigureTheme): Obj {
  const layout = { ...obj(fig.layout) };
  delete layout.width;
  const tpl = obj(layout.template);
  const clear = 'rgba(0,0,0,0)';
  return {
    ...layout,
    autosize: true,
    height: figureHeight(fig),
    font: { ...obj(layout.font), family: theme.font, color: theme.ink },
    paper_bgcolor: clear,
    plot_bgcolor: clear,
    ...(layout.template ? { template: { ...tpl, layout: { ...obj(tpl.layout), paper_bgcolor: clear, plot_bgcolor: clear } } } : {}),
  };
}

/** The file name a figure's image downloads as (no extension: plotly adds it). */
export const imageName = (title: string | null | undefined, label = 'figure') => (title || label).replace(/[\\/:*?"<>|]/g, '_').trim() || 'figure';

/** The part of plotly.js the view uses. */
export interface PlotlyLike {
  newPlot(el: HTMLElement, data: unknown[], layout: Obj, config: Obj): Promise<unknown>;
  react(el: HTMLElement, data: unknown[], layout: Obj, config: Obj): Promise<unknown>;
  purge(el: HTMLElement): void;
  downloadImage(el: HTMLElement, opts: { format: 'png' | 'svg'; filename: string; width?: number; height?: number }): Promise<unknown>;
  Plots: { resize(el: HTMLElement): unknown };
  Icons: Record<string, unknown>;
}

/** The plotly config: responsive, no logo, the mode bar reduced to Download PNG and Download SVG. */
export function figureConfig(Plotly: Pick<PlotlyLike, 'downloadImage' | 'Icons'>, filename: string): Obj {
  const button = (format: 'png' | 'svg') => ({
    name: format === 'png' ? FIGURE_TEXT.png : FIGURE_TEXT.svg,
    title: format === 'png' ? FIGURE_TEXT.png : FIGURE_TEXT.svg,
    icon: Plotly.Icons.camera,
    click: (gd: HTMLElement) => void Plotly.downloadImage(gd, { format, filename }),
  });
  return {
    responsive: true,
    displaylogo: false,
    displayModeBar: 'hover',
    modeBarButtons: [[button('png'), button('svg')]],
  };
}

let loading: Promise<PlotlyLike> | null = null;

/** plotly.js, loaded once on first use (its own chunk). */
export function loadPlotly(): Promise<PlotlyLike> {
  loading ??= import('plotly.js-dist-min').then((m) => ((m as { default?: unknown }).default ?? m) as PlotlyLike);
  loading.catch(() => (loading = null));
  return loading;
}
