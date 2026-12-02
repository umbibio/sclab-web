// What a click in a result view does to the plot. From History & tables, a plain click also goes to Analyze (LayoutB).
import { plots } from '../../state/plots.svelte';
import { toasts } from '../../state/toasts.svelte';
import { ui } from '../../state/ui.svelte';

export type Origin = 'inspector' | 'data';

/** Click on an entity cell by its column's type: a gene, or an obs column ("obs", the value is the column's name). The
 *  cell plot in view takes the color (plots.pick); Cmd/Ctrl+click opens a plot tab in the background. */
export function pickEntity(type: string, value: string, newTab: boolean, from: Origin) {
  let tab;
  if (type === 'gene') tab = plots.pickGene(value, newTab);
  else if (type === 'obs') tab = plots.pickColumn(value, newTab);
  else return;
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
}

/** Expand a result's figure into a plot tab. */
export function expandFigure(key: string, group: string, identity: string | null, from: Origin) {
  plots.openVolcano(key, group, identity);
  if (from === 'data') ui.section = 'analyze';
}
