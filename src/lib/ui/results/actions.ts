// What a click in a result view does to the plot. From History & tables, a plain click also goes to Analyze (LayoutB).
import { plotData } from '../../state/plotData.svelte';
import { plots, type PlotTab } from '../../state/plots.svelte';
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

/** Expand a result's figure into a plot tab: the volcano of a group, or the dot plot of the result. */
export function expandFigure(fig: 'volcano' | 'dot', key: string, group: string, identity: string | null, groupby: string, from: Origin) {
  if (fig === 'dot') plots.openDot(key, identity, groupby);
  else plots.openVolcano(key, group, identity);
  if (from === 'data') ui.section = 'analyze';
}
