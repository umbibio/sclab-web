// Entry for scripts/test-genes-svg.mjs: the Genes figure's SVG writer and the mock backend, bundled for node.
export { MockBackend } from '../src/lib/backend/mock';
export { catModel, numModel, geometry, AXIS_W } from '../src/lib/plot/genesDraw';
export { genesSvg, genesRequest } from '../src/lib/plot/genesFigure';
export { OPTS_DEF } from '../src/lib/state/genes';
export { SvgCanvas } from '../src/lib/plot/svgCanvas';
