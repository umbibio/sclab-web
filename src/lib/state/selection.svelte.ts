// The current cell selection (LayoutB selection chip, design-tokens §6.8): ONE selection, made on the plot by lasso,
// box or a 1D range. A plain drag replaces it, Shift+drag adds a shape, Alt+drag subtracts one. It holds the cells (a
// mask over the obs order) and the shapes that made it, in sclab's filter_rows format, so Keep/Drop can later pass a
// single shape as code and anything else as a stored mask (toFilterParams). `filters` is where filters (ANDed with the
// shape) go once the Select tab exists; empty for now.
// The selection belongs to the cells it was made on: a dataset switch or a step that changes n_obs (QC, subsample, a
// replay to another shape) clears it.
import { untrack } from 'svelte';
import { combine, countMask, type SelOp, type SelShape, type Selection } from '../plot/select';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';

export { modeOf, summaryOf, toFilterParams, type RangeShape, type SclabFilter, type SclabShape, type SelShape, type Selection } from '../plot/select';

/** The cells a selection belongs to: the current dataset and its number of cells. */
function cellsKey(): string {
  const s = dataset.summary;
  return s ? `${datasets.currentId ?? ''}|${s.n_obs}` : '';
}

class SelectionStore {
  private sel = $state.raw<Selection | null>(null);

  /** The selection, if it belongs to the cells shown now. */
  get current(): Selection | null {
    const s = this.sel;
    return s && s.key === cellsKey() && s.total === dataset.summary?.n_obs ? s : null;
  }

  /** Apply a shape's cells (`cells`: its mask over all cells) to the selection: replace, add or subtract. A selection
   *  left with no cells is cleared. */
  apply(shape: SelShape, cells: Uint8Array) {
    const key = cellsKey();
    const total = dataset.summary?.n_obs ?? 0;
    if (!key || cells.length !== total) return;
    const cur = this.current;
    const op: SelOp = cur ? shape.op : shape.op === 'sub' ? 'sub' : 'set';
    if (!cur && op === 'sub') return;
    const mask = combine(cur?.mask ?? null, cells, op);
    const count = countMask(mask);
    if (!count) {
      this.sel = null;
      return;
    }
    const s = { ...shape, op };
    this.sel = { key, total, mask, count, shapes: op === 'set' ? [s] : [...(cur?.shapes ?? []), s], filters: cur && op !== 'set' ? cur.filters : {} };
  }

  clear() {
    this.sel = null;
  }

  /** a selection on other cells goes (dataset switch, n_obs changed) */
  drop(key: string) {
    if (this.sel && this.sel.key !== key) this.sel = null;
  }
}

export const selection = new SelectionStore();

$effect.root(() => {
  $effect(() => {
    const k = cellsKey();
    untrack(() => selection.drop(k));
  });
});
