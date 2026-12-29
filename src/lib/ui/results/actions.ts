// What a click in a result view does to the plot. From History & tables, a plain click also goes to Analyze (LayoutB).
import { valsText, type CatsShape, type SelOp } from '../../plot/select';
import { plotData } from '../../state/plotData.svelte';
import { resultViews } from '../../state/resultViews.svelte';
import { results } from '../../state/results.svelte';
import { plots, type PlotTab } from '../../state/plots.svelte';
import { catLabel } from '../../plot/scaleText';
import { SCTYPE_UNKNOWN } from '../../state/sctype';
import { selection } from '../../state/selection.svelte';
import { toasts } from '../../state/toasts.svelte';
import { ui } from '../../state/ui.svelte';

export type Origin = 'inspector' | 'data';

/** Click on an entity cell by its column's type: a gene, or an obs column ("obs", the value is the column's name). The
 *  cell plot in view takes the color (plots.pick); Cmd/Ctrl+click opens a plot tab in the background. */
export function pickEntity(type: string, value: string, newTab: boolean, from: Origin): PlotTab | null {
  let tab;
  if (type === 'gene') tab = plots.pickGene(value, newTab, from !== 'data');
  else if (type === 'obs') tab = plots.pickColumn(value, newTab);
  else return null;
  if (from === 'data' && !newTab) ui.section = 'analyze';
  // from History & tables the plot isn't in view: say that a background tab opened ("Opened UMAP · CD3E" · Open)
  if (from === 'data' && tab) {
    const id = tab.id;
    toasts.push('info', `Opened ${plots.label(tab)}`, {
      label: 'Open',
      run: () => {
        plots.focus(id);
        ui.section = 'analyze';
      },
    });
  }
  return tab;
}

/** A click on a Periodic genes row: Profile draws its gene and the cell plot follows the click rule (colors by it);
 *  Cmd/Ctrl+click opens a Genes tab along the result's time ("SAG1 · along pseudotime"). */
export function pickPeriodicGene(key: string, time: string, gene: string, newTab: boolean, from: Origin) {
  if (!newTab) {
    results.setGene(key, gene);
    pickEntity('gene', gene, false, from);
    return;
  }
  const id = plots.openGenes({ gene, x: time }, true);
  if (from === 'data') {
    const tab = plots.tabs.find((t) => t.id === id);
    if (tab)
      toasts.push('info', `Opened ${plots.label(tab)}`, {
        label: 'Open',
        run: () => {
          plots.focus(id);
          ui.section = 'analyze';
        },
      });
  }
}

/** Click on a group label (dot plot): the cell plot takes the column's colors with the group highlighted (the legend's
 *  highlight); Cmd/Ctrl+click: a background tab. As pickEntity otherwise. */
export function pickGroup(column: string, group: string, newTab: boolean, from: Origin) {
  const tab = pickEntity('obs', column, newTab, from);
  plotData.color(plotData.dataId(), { column }).then(
    (c) => {
      const k = c.kind === 'categorical' ? c.categories.indexOf(group) : -1;
      if (k < 0) return;
      if (tab?.kind === 'color') tab.highlight = [k];
      else if (!newTab) {
        const cur = plots.active;
        if (cur?.kind === 'color' && cur.controls.color === column && !cur.controls.gene) cur.highlight = [k];
        else if (!cur && plots.mainControls.color === column && !plots.mainControls.gene) plots.mainHighlight = [k];
      }
    },
    () => {}, // the plot shows the error when it fetches the colors
  );
}

/** Click on a category of a result's label column (scType's cell types), as on a violin's label: its cells combined
 *  with the selection by `op` (the keys held, opOf). "Unknown" also takes the cells without a label (below the
 *  threshold): sclab's isin with na, or isna. From History & tables it goes to Analyze. Resolves to whether it
 *  applied. */
export async function selectCategory(column: string, value: string, op: SelOp, from: Origin): Promise<boolean> {
  const c = await plotData.color(plotData.dataId(), { column });
  if (c.kind !== 'categorical') return false;
  const k = c.categories.indexOf(value);
  const missing = value === SCTYPE_UNKNOWN && c.n_na > 0;
  const na = missing ? c.na_code : -1;
  if (k < 0 && !missing) return false;
  const cells = new Uint8Array(c.codes.length);
  for (let i = 0; i < cells.length; i++) if (c.codes[i] === k || c.codes[i] === na) cells[i] = 1;
  const values = k < 0 ? [] : [value];
  const text = valsText(column, values.map((v) => catLabel(v, c.n_na > 0)), missing);
  const shape: CatsShape = { type: 'cats', column, values, ...(missing && { missing }), text };
  const r = selection.apply({ op, shape, on: column, exact: true }, cells);
  if (from === 'data') ui.section = 'analyze';
  return !!r;
}

/** Expand a result's figure into a plot tab: the volcano of a group, or the dot plot of the result. */
export function expandFigure(fig: 'volcano' | 'dot' | 'profile' | 'peaks', key: string, group: string, identity: string | null, groupby: string, from: Origin) {
  if (fig === 'profile' || fig === 'peaks') plots.openPeriodic(fig, key);
  else if (fig === 'dot') plots.openDot(key, identity, groupby);
  else plots.openVolcano(key, group, identity);
  if (from === 'data') ui.section = 'analyze';
}

/** History & tables on the Results tab, showing the result `key`. */
export function openResult(key: string) {
  results.pick(key);
  ui.closeCatalog();
  ui.closePeek();
  ui.goto('data');
  ui.secTab = 'results';
}

/** "View results" (the step panel's done line) and a History row's "Results": History & tables on the Results tab,
 *  showing History entry `i`'s views. */
export function openViews(i: number) {
  resultViews.pick(i);
  ui.closeCatalog();
  ui.closePeek();
  ui.goto('data');
  ui.secTab = 'results';
}
