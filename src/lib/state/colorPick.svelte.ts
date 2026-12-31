// The plot's Color column picker (specs/control-shortcuts.md; the list: plot/colorPick.ts): open from the plot bar's
// Color button or the "C" key, on the plot in view (the main plot or a colored tab) while it is a 2D or 3D cell plot.
// A choice colors that plot as Inspector › Plot › Color › Column does (plots.update({ color, gene: null })); the gene
// search row hands its text to the gene search. Focus goes back to where it was before (or to the Color button).
import type { DatasetSummary } from '../backend/protocol';
import { pickChoice, pickList, pickSaid, type PickColumn, type PickCurrent, type PickRow } from '../plot/colorPick';
import { dataset } from './dataset.svelte';
import { scoreColumns } from './geneSetSteps.svelte';
import { geneSearch } from './geneSearch.svelte';
import { nValues } from './genes';
import { colorColumns, dimsOf, plots, type PlotControls } from './plots.svelte';

/** The plot in view has a Color: a 2D or 3D cell plot (not 1D, a Genes tab, a figure or table tab). */
export const plotColorable = (c: PlotControls | null, s: DatasetSummary | null): boolean => !!c && !!s && dimsOf(c, s) !== '1D';

/** The columns in the Column select's order: the obs columns (and the color shown, if it is gone), Gene Set Scores'
 *  columns last with their labels. */
export function pickColumns(s: DatasetSummary | null, color: string | null): PickColumn[] {
  const base = colorColumns(s);
  const names = color && !base.includes(color) ? [...base, color] : base;
  const sets = scoreColumns().filter((g) => names.includes(g.col));
  const label = new Map(sets.map((g) => [g.col, g.label]));
  const col = (name: string): PickColumn => {
    const k = s?.obs.find((o) => o.name === name)?.kind;
    return { name, t: k === 'numeric' ? 'num' : k === 'bool' ? 'bool' : 'cat', n: nValues(s, name), ...(label.has(name) ? { label: label.get(name) } : {}) };
  };
  return [...names.filter((n) => !label.has(n)).map(col), ...sets.map((g) => col(g.col))];
}

class ColorPick {
  open = $state(false);
  q = $state('');
  /** the highlighted row */
  at = $state(0);
  /** the polite live region after a choice ("Colored by leiden", "Color removed") */
  said = $state('');
  /** focus before the picker opened (restored when it closes with no gene hand-over) */
  private from: { focus?: () => void } | null = null;

  /** the plot's controls (the plot in view) */
  get controls(): PlotControls | null {
    return plots.shownControls;
  }
  /** the plot's current row: its column, None, or none of them while a gene colors it */
  get current(): PickCurrent {
    const c = this.controls;
    return c?.gene ? undefined : (c?.color ?? null);
  }
  get columns(): PickColumn[] {
    return pickColumns(dataset.summary, this.controls?.color ?? null);
  }
  get list() {
    return pickList(this.columns, this.q, this.current);
  }

  /** Open with the search empty, the highlight on the current column; `from`: where focus goes back to. */
  show(from: { focus?: () => void } | null) {
    this.from = from;
    this.q = '';
    this.said = '';
    this.at = pickList(this.columns, '', this.current).start;
    this.open = true;
  }

  /** Typing: the highlight goes to the first row. */
  type(q: string) {
    this.q = q;
    this.at = 0;
  }

  /** Close with no change; `refocus`: focus goes back to where it was. */
  close(refocus = true) {
    if (!this.open) return;
    this.open = false;
    const f = this.from;
    this.from = null;
    if (refocus) f?.focus?.();
  }

  /** Choose a row (Enter or a click). */
  choose(r: PickRow) {
    const ch = pickChoice(r, this.current);
    if (ch.do === 'genes') {
      this.close(false);
      geneSearch.ask(ch.q);
      return;
    }
    if (ch.do === 'color') {
      plots.update({ color: ch.column, gene: null });
      this.said = pickSaid(ch.column);
    }
    this.close(true);
  }
}

export const colorPick = new ColorPick();
