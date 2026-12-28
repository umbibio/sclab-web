// Entry for scripts/measure-embed.mjs: the reader and the pure parts of the embed's drawing, bundled for node.
export * from '../packages/anndata-zarr/src/index';
export { encode } from '../src/lib/plot/encode';
export { buildGrid } from '../src/lib/plot/render';
export { distModel } from '../src/lib/plot/dist1dDraw';
export { finiteRange } from '../src/lib/plot/scale';
export { toPlotColor, numberColor } from '../src/embed/color';
export { byGroup, trend, groupSummary } from '../src/embed/genes';
export { catModel, numModel } from '../src/lib/plot/genesDraw';
export { dotMatrix } from '../src/lib/plot/dotFigure';
