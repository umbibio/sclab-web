// Entry for scripts/test-dev42-fixes.mjs: the stores and the components the 0.1.0-dev.42 browser check's fixes touch,
// bundled for node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { plots, MAIN, freshControls, distOf } from '../src/lib/state/plots.svelte';
export { distRequest } from '../src/lib/state/plotData.svelte';
export { splitLimit } from '../src/lib/state/genes';
export { default as PlotControls } from '../src/lib/ui/plot/PlotControls.svelte';
export { default as GenesPlot } from '../src/lib/ui/plot/GenesPlot.svelte';
export { default as HistoryTab } from '../src/lib/ui/history/HistoryTab.svelte';
export { drawVolcano, volcanoLeft, volcanoRange } from '../src/lib/plot/volcanoFigure';
export { KINDS, fmtCell } from '../src/lib/state/resultKinds';
