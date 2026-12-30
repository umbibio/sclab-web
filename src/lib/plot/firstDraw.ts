// A plot was drawn (Scatter, the 3D renderer gl3d, the 1D plot, the Genes plot): the viewer tier starts Python at low
// priority after the first one (viewer/python.svelte.ts START_AFTER_FIRST_PLOT, SPEC §3.10). A plot that shows a message
// instead (read failed, nothing to plot, no WebGL2): the viewer's loading line gives way to it, and Python starts all
// the same. No listener: nothing happens.
type Fn = () => void;
const fns = new Set<Fn>();
const failFns = new Set<Fn>();

export const plotDrawn = {
  /** Called by a plot after it drew. */
  mark() {
    for (const fn of [...fns]) fn();
  },
  on(fn: Fn): () => void {
    fns.add(fn);
    return () => fns.delete(fn);
  },
  /** Called by a plot that can't draw (it shows why). */
  fail() {
    for (const fn of [...failFns]) fn();
  },
  onFail(fn: Fn): () => void {
    failFns.add(fn);
    return () => failFns.delete(fn);
  },
};
