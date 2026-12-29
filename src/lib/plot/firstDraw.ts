// A plot's points were drawn (Scatter, the 1D plot): the viewer tier starts Python at low priority after the first one
// (viewer/python.svelte.ts START_AFTER_FIRST_PLOT, SPEC §3.10). A plot's read failed (CellPlot): the viewer's loading
// line gives way to the plot's own error. No listener: nothing happens.
type Fn = () => void;
const fns = new Set<Fn>();
const failFns = new Set<Fn>();

export const plotDrawn = {
  /** Called by a plot after it drew its points. */
  mark() {
    for (const fn of [...fns]) fn();
  },
  on(fn: Fn): () => void {
    fns.add(fn);
    return () => fns.delete(fn);
  },
  /** Called by a plot whose data couldn't be read (it shows the error). */
  fail() {
    for (const fn of [...failFns]) fn();
  },
  onFail(fn: Fn): () => void {
    failFns.add(fn);
    return () => failFns.delete(fn);
  },
};
