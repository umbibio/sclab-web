// What a click in a result view does to the plot. From History & tables, a plain click also goes to Analyze (LayoutB).
import { plots } from '../../state/plots.svelte';
import { ui } from '../../state/ui.svelte';

export type Origin = 'inspector' | 'data';

/** Click on an entity cell by its column's type. Gene: color the main plot by it; Cmd/Ctrl+click opens a plot tab. */
export function pickEntity(type: string, value: string, newTab: boolean, from: Origin) {
  if (type !== 'gene') return;
  plots.pickGene(value, newTab);
  if (from === 'data' && !newTab) ui.section = 'analyze';
}

/** Expand a result's figure into a plot tab. */
export function expandFigure(key: string, group: string, identity: string | null, from: Origin) {
  plots.openVolcano(key, group, identity);
  if (from === 'data') ui.section = 'analyze';
}
