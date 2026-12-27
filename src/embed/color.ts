// The reader's columns and genes as the app's plot colors (PlotColor, encode.ts): categories with a missing code at the
// type's top value and counts; numbers with their finite range and NaN count. Pure.
import type { PlotColor } from '../lib/backend';
import type { Column } from '../../packages/anndata-zarr/src/index';

/** A column (or a gene's values) as a plot color. */
export function toPlotColor(c: Column, name: string, gene = false): PlotColor {
  if (c.kind === 'number') return numberColor(c.values, name, gene);
  const k = c.categories.length;
  const wide = k >= 255;
  const codes = wide ? new Uint16Array(c.codes.length) : new Uint8Array(c.codes.length);
  const na = wide ? 65535 : 255;
  const counts = new Array<number>(k).fill(0);
  let nNa = 0;
  for (let i = 0; i < c.codes.length; i++) {
    const v = c.codes[i];
    if (v < 0 || v >= k) {
      codes[i] = na;
      nNa++;
    } else {
      codes[i] = v;
      counts[v]++;
    }
  }
  return { kind: 'categorical', codes, categories: c.categories, counts, na_code: na, n_na: nNa, column: name };
}

export function numberColor(values: Float32Array, name: string, gene = false): PlotColor {
  let lo = Infinity;
  let hi = -Infinity;
  let nan = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isNaN(v)) nan++;
    else {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return { kind: 'numeric', values, range: lo <= hi ? [lo, hi] : null, n_nan: nan, ...(gene ? { gene: name } : { column: name }) };
}
