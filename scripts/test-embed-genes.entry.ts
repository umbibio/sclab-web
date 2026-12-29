// Entry for scripts/test-embed-genes.mjs (SSR build): the gene plots' numbers and the embed's reads.
export * from '../src/embed/genes';
export { TooMany, usedCount, overBounds, checkGroups, readGroups } from '../src/embed/bounds';
export { openDataset, Arrays, readFailure } from '../src/embed/session';
export { catModel, numModel, geometry, hitAt, tipOf } from '../src/lib/plot/genesDraw';
export { dotMatrix } from '../src/lib/plot/dotFigure';
export { AXIS_W, BAND_MAX_FRAC, LEVEL_MIN_CHARS, SPLIT_MIN_PX, genesPaint, genesLayout, genesHover, dotsData, dotsLayout, drawDots, dotsHover, dotRadius } from '../src/embed/draw';
export { dotTarget } from '../src/lib/plot/dotFigure';
