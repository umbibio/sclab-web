// Entry for scripts/test-scale.mjs: axis scales, ticks, the hover index, selections on scaled axes, the Genes
// expression scale and view persistence, bundled for node.
export { fwd, inv, transform, droppedCells, finiteRange, fmtAxis, fmtCell, scaleOf, SCALES } from '../src/lib/plot/scale';
export { droppedNote, colorNaNote, footNotes, binTip, groupReadout, scaleSuffix, SCALE_LABEL } from '../src/lib/plot/scaleText';
export { textBox, covered } from '../src/lib/plot/labelBoxes';
export { drawTicks } from '../src/lib/plot/axes';
export { axisTicks, viewTicks } from '../src/lib/plot/ticks';
export { buildGrid, pick } from '../src/lib/plot/render';
export { drawnToData, outlineOn, cellsInShape, inBox, inPolygon, toFilterParams, formOf } from '../src/lib/plot/select';
export { encode } from '../src/lib/plot/encode';
export { rangeText, rangeLabel, histogram } from '../src/lib/plot/dist1d';
export { binAt, slotAt, drawDist } from '../src/lib/plot/dist1dDraw';
export { distModel } from '../src/lib/plot/dist1dDraw';
export { scaleModel, yScale, geometry, tipOf, drawAxis } from '../src/lib/plot/genesDraw';
export { OPTS_DEF } from '../src/lib/state/genes';
export { controlsOf, specOf, stateKey, sameState, genesFigOf } from '../src/lib/state/views.svelte';
export { freshControls, distOf, scaleOfDist, distWithScale, withScales, plots } from '../src/lib/state/plots.svelte';
export { coordsRequest, distRequest } from '../src/lib/state/plotData.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { stripColor, stripRows, colorRowOf } from '../src/lib/plot/stripColor';
export { pointAt, pointXY, stripPoints } from '../src/lib/plot/dist1dDraw';
export { stripColorOf, stripColorOptions, stripColorNumeric, MAIN } from '../src/lib/state/plots.svelte';
export { stripColorRequest } from '../src/lib/state/plotData.svelte';
export { unitAt } from '../src/lib/plot/dist1dDraw';
export { splitOptions } from '../src/lib/state/plots.svelte';
export { catPick, pickTip } from '../src/lib/plot/select';
export { selection } from '../src/lib/state/selection.svelte';
export { drawCat } from '../src/lib/plot/genesDraw';
export { viewCode } from '../src/lib/plot/viewCode';
