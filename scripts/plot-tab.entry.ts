// Entry for scripts/test-plot-tab.mjs (unit) and scripts/test-plot-tab-ui.mjs (mock UI): the Plot tab's sides and
// "More options" count, the category labels' placement and the figure export, with the stores and PlotControls,
// bundled for node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { plots, MAIN, freshControls, withScales } from '../src/lib/state/plots.svelte';
export { plotData, coordsRequest } from '../src/lib/state/plotData.svelte';
export { views, controlsOf, specOf, stateKey } from '../src/lib/state/views.svelte';
export { viewLinks } from '../src/lib/state/viewLinks.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { decodeFragment, encodeFragment } from '../src/lib/state/viewLink';
export { axesSideOf, colorSideOf, moreLabel, moreSetCount, PLOT_TAB_TEXT, withAxesSide, withColorSide } from '../src/lib/state/plotTab';
export { catMedians, dimmedCats, labelBoxes, labelsOff, LABELS_MAX, LABELS_TEXT, LABEL_BOX_H, nudges, placeLabels, svgLabels } from '../src/lib/plot/catLabels';
export { figureSvg } from '../src/lib/plot/exportFigure';
export { viewFigure } from '../src/lib/plot/viewFigure';
export { readTheme } from '../src/lib/plot/colormaps';
export { encode } from '../src/lib/plot/encode';
export { default as PlotControls } from '../src/lib/ui/plot/PlotControls.svelte';
